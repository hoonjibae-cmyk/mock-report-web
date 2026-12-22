import {getSupabaseAdmin} from "@/lib/supabase-admin";
import {pendingPdfs} from "@/lib/recoverable-scans";
import { NextResponse } from "next/server";
import { authorizeApi } from "@/lib/api-auth";
import { compactMark, toChoices, type MarkValue } from "@/lib/omr-answers";
import { readScans, ReaderLimitedError } from "@/lib/omr-api";
import { sheetSpecFor } from "@/lib/omr-exams";
import { getVisibleExam } from "@/lib/exam-access";
import { essayCountOf } from "@/lib/omr-scoring";
import { enrollmentOf } from "@/lib/placement-policy";
import { idCandidateQuery, resolveStudentId } from "@/lib/id-resolve";
import { contentHashOf, hashTag, pageHash } from "@/lib/scan-identity";
import { lookupStudents } from "@/lib/student-directory";
import {
  SCAN_BUCKET,
  downloadScanFile,
  listScans,
  upsertScans,
  uploadEssayCrop,
  uploadScanFile,
  uploadScanPreview,
  type UpsertScanInput,
} from "@/lib/omr-scans";

export const runtime = "nodejs";
export const maxDuration = 300;

const MAX_FILES = 60;
const MAX_IMAGE_BYTES = 15 * 1024 * 1024; // 이미지 장당 15MB
const MAX_PDF_BYTES = 60 * 1024 * 1024; // PDF는 여러 장이 들어가므로 60MB

function isPdf(file: { name: string; type?: string }): boolean {
  return file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
}

function contentTypeFor(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".png")) return "image/png";
  return "image/jpeg";
}

/** PDF 페이지 결과("스캔.pdf#p3")를 업로드 원본 파일명("스캔.pdf")으로 되돌린다 */
function baseFilename(name: string): string {
  return name.replace(/#p\d+$/, "");
}

/**
 * 수험번호 마지막 자리를 학생 명부로 정한다(lib/id-resolve).
 *
 * '2651?'(마지막 자리를 못 읽음), 흐린 자국을 무시하고 읽은 '2651', 마지막 자리를
 * 흐리게 읽은 '46140' 모두 — 앞자리 그대로와 뒤에 0~9를 붙인 번호 중 누가 명부에
 * 있는지로 정한다. 한 번의 조회로 끝내고, 연동이 없거나 응답이 없으면 그대로
 * 둔다. 그러면 지금까지처럼 검수 화면에서 사람이 본다.
 */
async function resolveTrailingIds(rows: UpsertScanInput[]): Promise<void> {
  // 신규생(반배치고사) 답안지는 빼고 — 그 칸은 전화번호 뒤 4자리라 명부와 맞출 것이 아니다.
  // 형제가 재원 중이면 번호가 같아, 명부가 '그 번호 학생이 있다'며 형제(재원생)의 번호로 정해 버린다.
  const queries = rows.map((row) =>
    enrollmentOf(row.enrollment) === "신규생" ? null : idCandidateQuery(row.studentId, row.studentIdQr, row.reviewFlags),
  );
  const keys = [...new Set(queries.flatMap((query) => (query ? query.candidates : [])))];
  if (keys.length === 0) return;
  const directory = await lookupStudents(keys);
  if (!directory.configured || directory.error) return;
  const known = new Set(directory.students.keys());
  rows.forEach((row, i) => {
    if (!queries[i]) return;
    const resolved = resolveStudentId(
      {
        studentId: row.studentId ?? null,
        studentIdQr: row.studentIdQr ?? null,
        reviewFlags: row.reviewFlags ?? [],
        readConfidence: row.readConfidence ?? null,
        enrollment: row.enrollment ?? null,
      },
      known,
    );
    if (resolved) Object.assign(row, resolved);
  });
}

/** 표기된 문항 수 */
function markedCount(answers: Record<string, MarkValue> | undefined): number {
  if (!answers) return 0;
  return Object.values(answers).filter((v) => toChoices(v).length > 0).length;
}

/**
 * 답안지와 시험 설정이 실제로 호환되는지 판정한다.
 *
 * 기준은 시험 ID가 아니라 **레이아웃 지문**이다. 배치를 결정하는 값(문항 수·보기 수·
 * 수험번호 자리수·열당 문항 수·스타일·서술형 수)이 같으면 시험이 달라도 판독이
 * 정확하고, 같은 시험이라도 설정을 바꿔 다시 뽑았다면 배치가 달라 판독이 무너진다.
 * 지문이 없는 구형 답안지는 표기율로만 판단한다.
 */
function readFailureReason(
  result: {
    exam_id: string | null;
    sheet_layout?: string | null;
    expected_layout?: string | null;
    answers: Record<string, MarkValue>;
  },
  numQuestions: number,
): string | null {
  const sheet = (result.sheet_layout ?? "").trim();
  const expected = (result.expected_layout ?? "").trim();

  // 지문이 둘 다 있고 다르면, 배치가 달라 판독을 신뢰할 수 없다.
  if (sheet && expected && sheet !== expected) {
    return "이 답안지는 지금 시험과 다른 배치로 출력된 것입니다. 설정(문항 수·보기 수·서술형 문항 수 등)이 달라졌거나, 프로그램의 답안지 배치가 갱신된 뒤 출력한 답안지입니다. 이 시험의 답안지를 새로 출력해 사용해 주세요.";
  }

  const marked = markedCount(result.answers);
  // 배치가 같은데도 거의 못 읽었다면 스캔 품질 문제다(답을 적게 쓴 학생과 구분하기 위해 임계는 낮게).
  if (numQuestions >= 10 && marked < numQuestions * 0.3) {
    return `표기를 ${marked}/${numQuestions}문항만 읽었습니다. 답안지가 접히거나 잘리지 않았는지, 네 모서리의 검은 사각형이 온전한지 확인해 주세요.`;
  }
  return null;
}

/**
 * 판독된 답안을 {"1": 3, "2": [2,4], ...} 형태로 정규화한다.
 *
 * OMR API의 `selections`(칠해진 보기 전부)를 우선 쓴다 — '모두 고르기' 문항에서
 * 학생이 여러 개를 칠한 경우가 그대로 보존된다. 구버전 API 응답이면 단일
 * 선택값(`answers`)으로 대체한다.
 */
function normalizeAnswers(
  answers: Record<string, number | null> | undefined,
  selections: Record<string, number[]> | undefined,
  total: number,
) {
  const out: Record<string, MarkValue> = {};
  for (let q = 1; q <= total; q += 1) {
    const key = String(q);
    const picked = selections?.[key];
    out[key] = picked ? compactMark(picked) : compactMark(toChoices(answers?.[key] ?? null));
  }
  return out;
}

/** 시험의 판독 결과 목록 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi("viewReports");
  if (auth.response) return auth.response;
  const { id } = await context.params;

  try {
    const exam = await getVisibleExam(id);
    if (!exam) return NextResponse.json({ error: "시험을 찾을 수 없습니다." }, { status: 404 });
    return NextResponse.json({ ok: true, scans: await listScans(id) });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "판독 목록 오류" },
      { status: 500 },
    );
  }
}

/** 스캔 이미지 업로드 → 원본 보관 → OMR API 판독 → 결과 저장 */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const auth = await authorizeApi("createReports");
  if (auth.response) return auth.response;
  const { id } = await context.params;

  try {
    const exam = await getVisibleExam(id);
    if (!exam) return NextResponse.json({ error: "시험을 찾을 수 없습니다." }, { status: 404 });

    const form = await request.formData();
    const direct = form.getAll("files").filter((entry): entry is File => entry instanceof File);

    // 큰 파일은 브라우저가 Storage에 직접 올리고 경로만 전달한다(Vercel 4.5MB 우회).
    let storagePaths: Array<{ path: string; filename: string }> = [];
    const rawPaths = form.get("storagePaths");
    if (typeof rawPaths === "string" && rawPaths.trim()) {
      try {
        const parsed = JSON.parse(rawPaths);
        if (Array.isArray(parsed)) {
          storagePaths = parsed
            .filter((entry) => entry && typeof entry.path === "string" && typeof entry.filename === "string")
            .slice(0, MAX_FILES);
        }
      } catch {
        return NextResponse.json({ error: "업로드 정보를 읽지 못했습니다." }, { status: 400 });
      }
    }

    const recovery=form.get("recoverPdf");
    if(typeof recovery==="string"){
      const {data,error}=await getSupabaseAdmin().storage.from(SCAN_BUCKET).list(id,{
        limit:1000,sortBy:{column:"updated_at",order:"desc"}
      });
      if(error)throw Error("보관함을 확인하지 못했습니다.");
      const pending=pendingPdfs(id,data??[],await listScans(id));
      if(!recovery)return NextResponse.json({pending});
      if(!pending.includes(recovery)||direct.length||storagePaths.length)
        return NextResponse.json({error:"이미 처리했거나 복구 대상이 아닙니다. 목록을 다시 확인해 주세요."},{status:409});
      storagePaths=[{path:id+"/"+recovery,filename:recovery.slice(11)}];
    }
    const files: File[] = [...direct];
    // 파일 내용의 해시 — 답안지 행의 열쇠이자 보관함 경로의 꼬리표. 파일명은 스캐너가
    // 사람이 달라도 같은 이름을 붙이므로 열쇠가 될 수 없다.
    const fileHashes = new Map<string, string>();
    // 이미 Storage에 있는 파일은 서버가 내려받아 판독에 함께 넘긴다.
    const preUploaded = new Map<string, string>();
    for (const entry of storagePaths) {
      const buffer = await downloadScanFile(entry.path);
      if (!buffer) {
        return NextResponse.json(
          { error: `'${entry.filename}' 파일을 보관함에서 읽지 못했습니다. 다시 업로드해 주세요.` },
          { status: 400 },
        );
      }
      if(recovery && hashTag(contentHashOf(buffer))!==String(recovery).slice(0,10))
        throw Error("보관된 PDF의 내용이 변경되었습니다.");
      files.push(
        new File([new Uint8Array(buffer)], entry.filename, { type: contentTypeFor(entry.filename) }),
      );
      preUploaded.set(entry.filename, entry.path);
      fileHashes.set(entry.filename, contentHashOf(buffer));
    }

    if (files.length === 0) {
      return NextResponse.json({ error: "업로드할 스캔 이미지를 선택해 주세요." }, { status: 400 });
    }
    if (files.length > MAX_FILES) {
      return NextResponse.json(
        { error: `한 번에 최대 ${MAX_FILES}장까지 올릴 수 있습니다.` },
        { status: 400 },
      );
    }
    const tooBig = direct.find(
      (file) => file.size > (isPdf(file) ? MAX_PDF_BYTES : MAX_IMAGE_BYTES),
    );
    if (tooBig) {
      return NextResponse.json(
        {
          error: `'${tooBig.name}' 파일이 너무 큽니다(이미지 15MB · PDF 60MB 이하).`,
        },
        { status: 400 },
      );
    }

    // 원본 보관 — 버킷이 없으면 경로 없이 진행(판독은 계속)
    const paths = new Map<string, string | null>(preUploaded);
    for (const file of direct) {
      const bytes = await file.arrayBuffer();
      const hash = contentHashOf(bytes);
      fileHashes.set(file.name, hash);
      const path = await uploadScanFile(
        id,
        file.name,
        bytes,
        file.type || contentTypeFor(file.name),
        hashTag(hash),
      );
      paths.set(file.name, path);
    }

    /** 판독 결과 한 줄(PDF는 쪽)의 내용 해시 — 행의 열쇠 */
    const hashFor = (resultName: string): string => {
      const base = fileHashes.get(baseFilename(resultName)) ?? fileHashes.get(resultName);
      // 올린 파일에서 못 찾는 일은 없어야 하지만, 혹시 그래도 이름으로라도 일관되게 정한다
      return pageHash(base ?? contentHashOf(new TextEncoder().encode(resultName)), resultName);
    };

    const essayCount = essayCountOf(exam);
    const read = await readScans(sheetSpecFor(exam), files, { essayCrops: essayCount > 0 });

    // 검수 화면에서 띄울 미리보기를 보관한다(장당 100KB 안팎).
    // 실패해도 판독 결과는 그대로 저장한다.
    const previewPaths = new Map<string, string>();
    await Promise.all(
      read.results.map(async (result) => {
        if (!result.preview_jpeg_base64) return;
        const stored = await uploadScanPreview(
          id,
          result.filename,
          Buffer.from(result.preview_jpeg_base64, "base64"),
          hashTag(hashFor(result.filename)),
        );
        if (stored) previewPaths.set(result.filename, stored);
      }),
    );

    // 주관식 답안 칸 이미지를 보관한다. 나중에 전사하고, 채점 화면에서
    // 전사 결과 옆에 나란히 띄워 사람이 대조할 수 있게 한다.
    const essayCropPaths = new Map<string, Record<string, string>>();
    if (essayCount > 0) {
      await Promise.all(
        read.results.map(async (result) => {
          const crops = result.essay_crops_base64;
          if (!crops) return;
          const stored: Record<string, string> = {};
          const tag = hashTag(hashFor(result.filename));
          for (const [no, base64] of Object.entries(crops)) {
            const path = await uploadEssayCrop(
              id, result.filename, Number(no), Buffer.from(base64, "base64"), tag,
            );
            if (path) stored[no] = path;
          }
          if (Object.keys(stored).length > 0) essayCropPaths.set(result.filename, stored);
        }),
      );
    }

    let failedReadCount = 0;
    const rows: UpsertScanInput[] = read.results.map((result) => {
      const answers = normalizeAnswers(result.answers, result.selections, exam.numQuestions);
      const reason = readFailureReason(
        {
          exam_id: result.exam_id ?? null,
          sheet_layout: result.sheet_layout ?? null,
          expected_layout: result.expected_layout ?? null,
          answers,
        },
        exam.numQuestions,
      );
      if (reason) failedReadCount += 1;
      return {
        examId: id,
        filename: result.filename,
        contentHash: hashFor(result.filename),
        uploadedBy: auth.user.username,
        // PDF 페이지 결과는 원본 PDF의 저장 경로를 공유한다
        scanPath: paths.get(result.filename) ?? paths.get(baseFilename(result.filename)) ?? null,
        previewPath: previewPaths.get(result.filename) ?? null,
        preferredSchedule: result.preferred_schedule ?? null,
        // 반배치고사 재원 구분 — '신규생'이면 아래 studentId는 수험번호가 아니라 전화번호 뒤 4자리다
        enrollment: enrollmentOf(result.enrollment),
        studentId: result.student_id ?? result.student_id_qr ?? result.student_id_bubbles ?? null,
        studentIdQr: result.student_id_qr ?? null,
        studentIdBubbles: result.student_id_bubbles ?? null,
        answers,
        reviewFlags: result.review_flags ?? [],
        // 구버전 판독 API는 확신 정보를 주지 않는다. 그럴 땐 null로 두어
        // 자동 통과 대상에서 빠지게 한다 — 모르면 사람이 본다.
        readConfidence: result.uncertain_questions
          ? {
              uncertain: result.uncertain_questions,
              multiMarked: result.multi_marked_questions ?? [],
              idUncertain: Boolean(result.id_uncertain),
              idConflict: Boolean(result.id_conflict),
            }
          : null,
        essayCrops: essayCropPaths.get(result.filename) ?? {},
        status: "pending",
        readError: reason,
      };
    });

    // 판독 자체가 실패한 파일도 검수 화면에 남겨 다시 올릴 수 있게 한다.
    for (const problem of read.problems ?? []) {
      rows.push({
        examId: id,
        filename: problem.filename,
        contentHash: hashFor(problem.filename),
        uploadedBy: auth.user.username,
        scanPath: paths.get(problem.filename) ?? paths.get(baseFilename(problem.filename)) ?? null,
        answers: normalizeAnswers(undefined, undefined, exam.numQuestions),
        reviewFlags: [],
        status: "pending",
        readError: problem.error,
      });
    }

    // 판독은 됐는데 손글씨 칸 이미지를 다 저장하지 못한 답안지 — 이대로 두면 손글씨를
    // 읽을 수 없고, 채점 화면에서 '이미지 없음'으로 따로 남는다. 조용히 넘기지 않고 알린다.
    const essayImageMissing =
      essayCount > 0
        ? read.results
            .filter((result) => Object.keys(essayCropPaths.get(result.filename) ?? {}).length < essayCount)
            .map((result) => result.filename)
        : [];
    const previewMissing = read.results.filter(
      (result) => result.preview_jpeg_base64 && !previewPaths.has(result.filename),
    ).length;
    if (essayImageMissing.length > 0 || previewMissing > 0) {
      console.error(
        `보관함 저장 실패 — 손글씨 칸 이미지 ${essayImageMissing.length}장, 미리보기 ${previewMissing}장`,
        essayImageMissing.slice(0, 5),
      );
    }

    await resolveTrailingIds(rows);
    if(recovery && (!read.results.length||read.problems?.length))throw Error("PDF 일부를 읽지 못해 저장하지 않았습니다. 원본을 확인해 주세요.");
    await upsertScans(rows,Boolean(recovery));
    const scans = await listScans(id);
    const storageSkipped = [...paths.values()].every((path) => path === null);

    return NextResponse.json({
      ok: true,
      scans,
      read: read.results.length,
      failed: read.problems?.length ?? 0,
      lowConfidence: failedReadCount,
      storageSkipped,
      essayImageMissing: essayImageMissing.length,
      essayImageMissingFiles: essayImageMissing.slice(0, 5),
      previewMissing,
    });
  } catch (error) {
    if (error instanceof ReaderLimitedError) {
      const headers = new Headers({ "X-OMR-Retry": "read", "Cache-Control": "no-store" });
      if (error.retryAfter) headers.set("Retry-After", String(error.retryAfter));
      return NextResponse.json({ error: error.message }, { status: 429, headers });
    }
    console.error(error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "스캔 판독 오류" },
      { status: 500 },
    );
  }
}
