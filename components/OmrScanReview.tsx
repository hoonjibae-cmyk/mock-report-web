"use client";

import { isListeningAbsentCandidate } from "@/lib/listening";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import AcademyLogo from "@/components/AcademyLogo";
import ScanFilterBar from "@/components/ScanFilterBar";
import ScanPreview from "@/components/ScanPreview";
import UploaderScopeBar from "@/components/UploaderScopeBar";
import { useOmrWarmup } from "@/components/useOmrWarmup";
import { PDF_PAGE_LIMIT, countPdfPages, pdfSplitWarning, type PickedPdf } from "@/lib/pdf-pages";
import { compactMark, isMultiAnswer, toChoices, type MarkValue } from "@/lib/omr-answers";
import { EXAM_TYPE_LABELS, type OmrExam } from "@/lib/omr-types";
import type { OmrScan } from "@/lib/omr-scans";
import { isNewStudentScan } from "@/lib/placement-policy";
import { describeSkipped, idRange, planConfirm, runPool } from "@/lib/scan-bulk";
import { matchesScanQuery, onDay, summarizeScanDays } from "@/lib/scan-filter";
import {
  defaultUploaderScope,
  inScope,
  scopeKeyOf,
  summarizeUploaders,
  uploaderDisplayName,
  type UploaderScope,
} from "@/lib/uploaders";

interface Props {
  exam: OmrExam | null;
  initialScans: OmrScan[];
  setupError: string;
  canEdit: boolean;
  /** 로그인한 사람의 계정 ID — '내가 올린 답안지' 범위의 기준 */
  me: string;
  /** 계정 ID → 표시 이름 */
  uploaderNames: Record<string, string>;
  /**
   * 수험번호(또는 학생 열쇠) → 학생 이름. 이미 만든 성적표와 학생 관리 프로그램에서 가져온다.
   * 목록에서 이름으로 찾기 위한 것이라 없어도 화면은 그대로 돈다.
   */
  studentNames?: Record<string, string>;
}

interface Draft {
  studentId: string;
  /** 값은 보기 하나(숫자) 또는 여러 개(배열) — '모두 고르기' 문항 대응 */
  answers: Record<string, MarkValue>;
}

/** 같은 파일을 가리키는 이름 — 목록 key와 쪽수 표를 같은 기준으로 맞춘다 */
function fileKey(file: File): string {
  return `${file.name}:${file.size}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

/** 판독기가 남긴 검수 대상 문항 번호 */
function flaggedQuestions(scan: OmrScan): Set<number> {
  const out = new Set<number>();
  for (const flag of scan.reviewFlags ?? []) {
    if (flag && flag.type === "question" && typeof flag.no === "number") out.add(flag.no);
  }
  return out;
}

function hasIdFlag(scan: OmrScan): boolean {
  return (scan.reviewFlags ?? []).some((flag) => flag && flag.type === "id");
}

/**
 * 수험번호를 어떻게 정리했는지 — 막는 사유는 아니지만 선생님이 알아야 한다.
 *   id_trailing   판독기가 뒤쪽 빈 칸의 흐린 자국을 마킹으로 보지 않았다
 *   id_resolved   마지막 자리를 학생 명부에 맞춰 정했다
 *   id_confirmed  마지막 자리가 흐렸지만 명부에 그 번호 학생만 있어 그대로 확정했다
 */
function idNotes(scan: OmrScan): string[] {
  const out: string[] = [];
  // 신규생의 수험번호 칸은 전화번호 뒤 4자리 — 명부로 푼 기록은 형제(재원생) 번호와의 우연한 일치라 적지 않는다
  const newcomer = isNewStudentScan(scan);
  for (const flag of scan.reviewFlags ?? []) {
    if (!flag) continue;
    if (newcomer && (flag.type === "id_resolved" || flag.type === "id_confirmed")) continue;
    if (flag.type === "id_trailing" && typeof flag.col === "number") {
      out.push(
        `${flag.col + 1}번째 칸에 흐린 자국(${String(flag.candidate ?? "?")})이 있었지만 마킹으로 보지 않았습니다.`,
      );
    } else if (flag.type === "id_resolved") {
      out.push(
        `수험번호 ${String(flag.from ?? "")} → 학생 명부에 ${String(flag.to ?? "")} 학생만 있어 그 번호로 정했습니다.`,
      );
    } else if (flag.type === "id_confirmed") {
      out.push(`마지막 자리 마킹이 흐렸지만 학생 명부에 ${String(flag.id ?? "")} 학생만 있어 그대로 확정했습니다.`);
    }
  }
  return out;
}

/**
 * 한 번에 보낼 묶음 크기. 60장을 한 요청에 넣으면 판독에 1~2분이 걸리고, 그
 * 사이 연결이 끊기면 처음부터 다시 해야 한다. 나눠 보내면 끊겨도 그 묶음만
 * 다시 하면 되고 진행 상황도 보인다.
 */
const UPLOAD_BATCH = 20;

/** Vercel 서버리스 함수 요청 본문 제한(4.5MB)에 여유를 둔 값 */
const DIRECT_BODY_LIMIT = 3.5 * 1024 * 1024;

/** 파일 목록을 묶음으로 나눈다(장수 상한 + 본문 용량 상한). */
function chunkForUpload(files: File[]): File[][] {
  const batches: File[][] = [];
  let current: File[] = [];
  let bytes = 0;
  for (const file of files) {
    // 큰 파일은 보관함을 거치므로 본문 용량에 잡히지 않는다
    const counted = file.size > DIRECT_BODY_LIMIT ? 0 : file.size;
    const wouldOverflow =
      current.length >= UPLOAD_BATCH || (counted > 0 && bytes + counted > DIRECT_BODY_LIMIT);
    if (current.length > 0 && wouldOverflow) {
      batches.push(current);
      current = [];
      bytes = 0;
    }
    current.push(file);
    bytes += counted;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

/** 여러 장이 들어 있을 법한 PDF인지 — 안내 문구를 바꾸는 용도 */
function looksLikeMultiPagePdf(files: File[]): boolean {
  return files.some(
    (f) => (f.type === "application/pdf" || /\.pdf$/i.test(f.name)) && f.size > 2 * 1024 * 1024,
  );
}

/** 서버가 판정한 '사람이 봐야 하는 이유' */
interface ReviewReason {
  code: string;
  label: string;
  questions?: number[];
}

interface ReviewSummary {
  total: number;
  reviewed: number;
  autoReady: number;
  needsPerson: Array<{ id: string; filename: string; reasons: ReviewReason[] }>;
  directoryUsed: boolean;
}

export default function OmrScanReview({
  exam,
  initialScans,
  setupError,
  canEdit,
  me,
  uploaderNames,
  studentNames = {},
}: Props) {
  // 이 화면에서 답안지를 뽑고 스캔을 올린다. 들어온 김에 판독 서버를 깨워 둔다.
  const reader = useOmrWarmup(Boolean(exam) && canEdit);
  const waiting = ["checking", "starting", "waiting"].includes(reader.status.phase);

  const [scans, setScans] = useState<OmrScan[]>(initialScans);
  // 올린 사람 범위 — 여러 직원이 나눠 올린 시험에서는 내가 올린 답안지를 먼저 본다
  const [scope, setScope] = useState<UploaderScope>(() => defaultUploaderScope(initialScans, me));
  const uploaders = useMemo(() => summarizeUploaders(scans, uploaderNames, me), [scans, uploaderNames, me]);
  // 범위가 둘 이상일 때만 누가 올렸는지 줄마다 적는다
  const showUploader = uploaders.length > 1;
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pendingPdfs,setPendingPdfs]=useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState(setupError);
  const [message, setMessage] = useState("");
  // 파일 입력의 FileList 대신 직접 들고 있어야 드래그 앤 드롭·개별 삭제가 된다
  const [picked, setPicked] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  // 고른 PDF의 쪽수 — 파일을 읽어야 알 수 있어 비동기로 채운다
  const [pdfPages, setPdfPages] = useState<Record<string, number | null>>({});

  const total = exam?.numQuestions ?? 0;
  const choices = exam?.numChoices ?? 5;
  // 주관식 문항 수 — 검수 다음에 어디로 가야 하는지가 이 값으로 갈린다
  const essayCount =
    typeof exam?.omrConfig?.essay_count === "number" ? exam.omrConfig.essay_count : 0;
  // 답안지 한 열에 담기는 문항 수. 답안지를 만들 때 정한 값을 그대로 쓴다 —
  // 화면과 종이의 열이 어긋나면 나란히 놓고 대조할 수 없다. 값이 없으면
  // 답안지 생성기의 기본값(20)을 따른다.
  const perColumn = Math.max(
    1,
    Math.min(total || 1, Number(exam?.omrConfig?.per_column) || 20),
  );

  // 고른 PDF의 쪽수를 미리 센다. 60장이 한 파일에 들어 있으면 나눠 보낼 수
  // 없어 판독 도중 시간이 초과되는데, 그때는 올린 것이 통째로 사라진다.
  // 누르기 전에 알려주려면 여기서 파일을 열어 보는 수밖에 없다.
  useEffect(() => {
    let alive = true;
    const pdfs = picked.filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
    if (pdfs.length === 0) {
      setPdfPages({});
      return;
    }
    (async () => {
      const counted: Record<string, number | null> = {};
      for (const file of pdfs) {
        try {
          counted[fileKey(file)] = countPdfPages(new Uint8Array(await file.arrayBuffer()));
        } catch {
          // 못 읽으면 '모름'으로 둔다 — 크기로 판단하게 된다
          counted[fileKey(file)] = null;
        }
      }
      if (alive) setPdfPages(counted);
    })();
    return () => {
      alive = false;
    };
  }, [picked]);

  const pdfWarning = useMemo(() => {
    const pdfs: PickedPdf[] = picked
      .filter((f) => /\.pdf$/i.test(f.name) || f.type === "application/pdf")
      .map((f) => ({
        name: f.name,
        size: f.size,
        pages: fileKey(f) in pdfPages ? pdfPages[fileKey(f)] : null,
      }));
    return pdfSplitWarning(pdfs);
  }, [picked, pdfPages]);

  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const [approving, setApproving] = useState(false);
  // 여러 장 선택 — 체크한 답안지 ID. 보이는 목록이 바뀌면(필터·삭제) 안 보이는 것은 선택에서 뺀다.
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  // Shift+클릭 범위 선택의 기준점(마지막으로 체크한 답안지)
  const [lastPicked, setLastPicked] = useState<string | null>(null);
  // 일괄 처리 진행 상황 — null이면 쉬는 중
  const [bulk, setBulk] = useState<{ label: string; done: number; total: number } | null>(null);

  // 범위 안의 답안지 — 검수 숫자·목록·일괄 처리는 모두 이 안에서 돈다
  const scopedScans = useMemo(() => scans.filter((scan) => inScope(scan, scope)), [scans, scope]);
  const pendingCount = useMemo(
    () => scopedScans.filter((scan) => scan.status !== "reviewed").length,
    [scopedScans],
  );

  /**
   * 자동 통과 판정은 서버에서 받아 온다. 학생 명부 대조와 수험번호 중복 검사는
   * 답안지 한 장만 봐서는 알 수 없어서, 화면에서 흉내 낼 수 없다. 범위를 보내면
   * 서버가 시험 전체로 판정한 뒤 범위 안의 것만 돌려준다.
   */
  const loadSummary = useCallback(async () => {
    if (!exam?.id) return;
    try {
      const res = await fetch(
        `/api/admin/omr/exams/${exam.id}/scans/review?uploader=${encodeURIComponent(scope ?? "all")}`,
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) setSummary(data as ReviewSummary);
    } catch {
      // 요약을 못 받아도 검수 자체는 그대로 할 수 있으므로 조용히 넘어간다
    }
  }, [exam?.id, scope]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary, scans]);

  /** {스캔ID: 사람이 봐야 하는 이유} */
  const reasonsById = useMemo(() => {
    const map = new Map<string, ReviewReason[]>();
    for (const entry of summary?.needsPerson ?? []) map.set(entry.id, entry.reasons);
    return map;
  }, [summary]);

  // 찾기 — 이름·수험번호 검색어와 올린 날짜. 100장 넘는 시험에서 한 학생을 바로 찾는다.
  const [query, setQuery] = useState("");
  const [day, setDay] = useState<string | null>(null);
  const days = useMemo(() => summarizeScanDays(scopedScans), [scopedScans]);
  // 범위를 바꿔 그 날짜가 사라지면 날짜 조건도 푼다 — 빈 목록 앞에서 왜 비었는지 헤매지 않게
  useEffect(() => {
    if (day !== null && !days.some((entry) => entry.key === day)) setDay(null);
  }, [day, days]);

  /**
   * 이 답안지의 학생 이름 — 고치는 중인 수험번호를 따라간다. 모르면 빈 문자열.
   * 신규생은 수험번호 칸이 전화번호 뒤 4자리라 번호로 이름을 찾지 않는다 — 번호가 같은 형제(재원생)의
   * 이름이 붙는다. 성적표 화면에서 맞춘 열쇠가 있을 때만 그 이름을 적는다.
   */
  const nameOf = useCallback(
    (scan: OmrScan) => {
      const key = (scan.studentKey ?? "").trim();
      if (isNewStudentScan(scan)) return (key && studentNames[key]) || "";
      const id = drafts[scan.id]?.studentId ?? scan.studentId ?? "";
      return studentNames[key] ?? studentNames[id] ?? "";
    },
    [drafts, studentNames],
  );

  const visibleScans = useMemo(
    () =>
      scopedScans.filter(
        (scan) =>
          (!onlyFlagged || reasonsById.has(scan.id)) &&
          onDay(scan, day) &&
          matchesScanQuery(
            { name: nameOf(scan), studentId: drafts[scan.id]?.studentId ?? scan.studentId, filename: scan.filename },
            query,
          ),
      ),
    [scopedScans, onlyFlagged, reasonsById, day, query, nameOf, drafts],
  );
  const visibleIds = useMemo(() => visibleScans.map((scan) => scan.id), [visibleScans]);
  const filtering = query.trim() !== "" || day !== null;

  // 안 보이는 답안지는 선택에서 뺀다 — '확인 필요만 보기'로 좁힌 뒤 일괄 처리가
  // 숨은 장까지 건드리면 안 된다. 삭제된 장도 여기서 빠진다.
  useEffect(() => {
    setSelected((prev) => {
      const visible = new Set(visibleIds);
      const next = new Set([...prev].filter((id) => visible.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [visibleIds]);

  const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));
  const selectedScans = useMemo(
    () => visibleScans.filter((scan) => selected.has(scan.id)),
    [visibleScans, selected],
  );

  function toggleSelect(scan: OmrScan, on: boolean, shiftKey: boolean) {
    const ids = shiftKey ? idRange(visibleIds, lastPicked, scan.id) : [scan.id];
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
    setLastPicked(scan.id);
  }

  function selectAll(on: boolean) {
    setSelected(on ? new Set(visibleIds) : new Set());
  }

  /** 판독기가 확신한 답안지를 한 번에 확인 처리 */
  async function approveAuto() {
    if (!exam?.id) return;
    setApproving(true);
    setError("");
    setMessage("");
    try {
      // 자동 확인도 지금 보는 범위 안에서만 — 남이 올린 답안지를 대신 넘기지 않는다
      const res = await fetch(`/api/admin/omr/exams/${exam.id}/scans/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ uploader: scope ?? "all" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "자동 확인에 실패했습니다.");
      if (data.scans) setScans(data.scans);
      setMessage(
        data.approved > 0
          ? `${data.approved}장 자동 확인 완료.${data.remaining ? ` 남은 ${data.remaining}장은 직접 확인해 주세요.` : " 모두 확인되었습니다."}`
          : (data.message ?? "자동으로 확인할 수 있는 답안지가 없습니다."),
      );
      if (data.remaining > 0) setOnlyFlagged(true);
      await loadSummary();
    } catch (err) {
      setError(err instanceof Error ? err.message : "자동 확인 중 오류가 발생했습니다.");
    } finally {
      setApproving(false);
    }
  }

  function draftFor(scan: OmrScan): Draft {
    return drafts[scan.id] ?? { studentId: scan.studentId ?? "", answers: scan.answers ?? {} };
  }

  function setDraft(scan: OmrScan, patch: Partial<Draft>) {
    setDrafts((prev) => ({ ...prev, [scan.id]: { ...draftFor(scan), ...patch } }));
  }

  function markedCount(draft: Draft): number {
    let count = 0;
    for (let q = 1; q <= total; q += 1) {
      if (toChoices(draft.answers[String(q)]).length > 0) count += 1;
    }
    return count;
  }

  /** 이미지·PDF만 추리고, 같은 파일을 두 번 담지 않는다 */
  function addFiles(incoming: FileList | File[] | null) {
    const list = Array.from(incoming ?? []).filter(
      (f) => f.type.startsWith("image/") || f.type === "application/pdf" || /\.pdf$/i.test(f.name),
    );
    if (list.length === 0) return;
    setError("");
    setPicked((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}:${f.size}`));
      return [...prev, ...list.filter((f) => !seen.has(`${f.name}:${f.size}`))];
    });
  }

  interface BatchResult {
    scans?: OmrScan[];
    read?: number;
    failed?: number;
    lowConfidence?: number;
    storageSkipped?: boolean;
    /** 손글씨 칸 이미지를 다 저장하지 못한 답안지 수 */
    essayImageMissing?: number;
    essayImageMissingFiles?: string[];
    /** 미리보기를 저장하지 못한 답안지 수 */
    previewMissing?: number;
  }

  /** 묶음 하나를 올리고 판독한다. 큰 파일은 보관함을 거쳐 본문 제한을 피한다. */
  async function uploadBatch(
    files: File[],
    onStage: (stage: string) => void,
  ): Promise<BatchResult> {
    onStage("판독 서버 준비 확인 중");
    await reader.ready();
    const big = files.filter((f) => f.size > DIRECT_BODY_LIMIT);
    const small = files.filter((f) => f.size <= DIRECT_BODY_LIMIT);

    const storagePaths: Array<{ path: string; filename: string }> = [];
    if (big.length > 0) {
      onStage(`큰 파일 ${big.length}개를 보관함으로 올리는 중`);
      const urlRes = await fetch(`/api/admin/omr/exams/${exam?.id}/scans/upload-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filenames: big.map((f) => f.name) }),
      });
      const urlData = await urlRes.json().catch(() => ({}));
      if (!urlRes.ok) throw new Error(urlData.error || "업로드 준비에 실패했습니다.");

      const uploads: Array<{ filename: string; path: string; signedUrl: string }> =
        urlData.uploads ?? [];
      for (const file of big) {
        const target = uploads.find((u) => u.filename === file.name);
        if (!target) throw new Error(`'${file.name}' 업로드 주소를 받지 못했습니다.`);
        const put = await fetch(target.signedUrl, {
          method: "PUT",
          headers: { "Content-Type": file.type || "application/octet-stream" },
          body: file,
        });
        if (!put.ok) {
          throw new Error(`'${file.name}' 업로드에 실패했습니다. 파일 크기와 연결을 확인해 주세요.`);
        }
        storagePaths.push({ path: target.path, filename: file.name });
      }
    }

    onStage("판독 중");
    const form = new FormData();
    for (const file of small) form.append("files", file);
    if (storagePaths.length > 0) form.append("storagePaths", JSON.stringify(storagePaths));
    const res = await reader.submit(() => fetch(`/api/admin/omr/exams/${exam?.id}/scans`, {
      method: "POST",
      body: form,
    }));
    if (res.status === 413) {
      throw new Error(
        "파일이 너무 커서 서버가 받지 못했습니다. 스캔 해상도를 낮추거나 파일을 나눠 올려 주세요.",
      );
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "판독하지 못했습니다.");
    return data as BatchResult;
  }

  async function recoverPdf(name=""){
    if(!exam||uploading)return;
    setUploading(true);setError("");setMessage(name?"보관된 PDF 판독 중…":"보관함 확인 중…");
    try{
      const body=new FormData();
      body.set("recoverPdf",name);
      const send=()=>fetch(`/api/admin/omr/exams/${exam.id}/scans`,{method:"POST",body});
      const res=name ? await reader.submit(send) : await send();
      const data=await res.json();
      if(!res.ok)throw Error(data.error||"보관함 확인 실패");
      if(!name){
        setPendingPdfs(data.pending);
        setMessage(`최근 24시간 동안 저장된 미판독 PDF ${data.pending.length}개 · 업로드 1분 후부터 조회됩니다.`);
      }else{
        setScans(data.scans);
        setPendingPdfs(prev=>prev.filter(f=>f!==name));
        setMessage(`보관함에서 ${data.read}장 판독 완료 · 검수 화면에서 확인해 주세요.`);
      }
    }catch(e){setMessage("");setError(e instanceof Error?e.message:"복구 실패");}
    finally{setUploading(false);}
  }

  async function upload() {
    if (picked.length === 0) {
      setError("업로드할 스캔 이미지를 선택해 주세요.");
      return;
    }
    setUploading(true);
    setError("");
    setMessage("");
    try {
      // 여러 장을 한 요청에 몰아 보내면 중간에 끊겼을 때 전부 다시 올려야 한다.
      // 묶음으로 나눠 보내면 끊겨도 그 묶음만 다시 하면 되고, 진행 상황도 보인다.
      // (60장이 한 PDF에 들어 있으면 파일이 1개라 나눌 수 없다 — 아래에서 안내한다)
      const batches = chunkForUpload(picked);
      const totalFiles = picked.length;
      let done = 0;
      let latest: { scans?: OmrScan[] } = {};
      const tally = {
        read: 0,
        failed: 0,
        lowConfidence: 0,
        storageSkipped: true,
        essayImageMissing: 0,
        essayImageMissingFiles: [] as string[],
        previewMissing: 0,
      };

      for (const [index, batch] of batches.entries()) {
        const where = batches.length > 1 ? ` (${index + 1}/${batches.length}묶음)` : "";
        const data = await uploadBatch(batch, (stage) => {
          setMessage(
            `${stage}${where} — ${done}/${totalFiles}개 완료` +
              (looksLikeMultiPagePdf(batch) ? " · 여러 장이 든 PDF는 1~2분 걸릴 수 있습니다" : ""),
          );
        });
        latest = data;
        tally.read += data.read ?? 0;
        tally.failed += data.failed ?? 0;
        tally.lowConfidence += data.lowConfidence ?? 0;
        if (!data.storageSkipped) tally.storageSkipped = false;
        tally.essayImageMissing += data.essayImageMissing ?? 0;
        tally.essayImageMissingFiles.push(...(data.essayImageMissingFiles ?? []));
        tally.previewMissing += data.previewMissing ?? 0;
        done += batch.length;
        // A later failure must not resubmit the completed batches.
        setScans(data.scans ?? []);
        setPicked(prev => prev.filter(file => !batch.includes(file)));
      }

      setScans(latest.scans ?? []);
      // 전체를 보던 중 내 답안지가 처음 들어왔으면 그것부터 본다 — 올린 사람이 바로 검수하는 흐름
      if (scope === null) setScope(defaultUploaderScope(latest.scans ?? [], me));
      setDrafts({});
      setPicked([]);
      if (fileRef.current) fileRef.current.value = "";
      const parts = [`${tally.read}장 판독 완료`];
      if (tally.failed) parts.push(`${tally.failed}장 실패`);
      if (tally.lowConfidence) parts.push(`${tally.lowConfidence}장 판독 확인 필요`);
      if (tally.storageSkipped) parts.push("원본을 보관하지 못했습니다(보관함 확인 필요)");
      if (tally.previewMissing && !tally.essayImageMissing) parts.push(`${tally.previewMissing}장 미리보기 저장 실패`);
      setMessage(parts.join(" · "));
      // 손글씨 칸 이미지가 없으면 서술형을 읽을 수 없다 — 지나치기 쉬운 회색 글 대신 오류로 알린다
      if (tally.essayImageMissing > 0) {
        const files = tally.essayImageMissingFiles.slice(0, 3).join(", ");
        setError(
          `${tally.essayImageMissing}장은 손글씨 칸 이미지를 저장하지 못해 서술형을 읽을 수 없습니다` +
            (files ? ` (${files}${tally.essayImageMissing > 3 ? " 외" : ""})` : "") +
            ". 같은 파일을 한 번 더 올리면 그 답안지가 갱신되며 다시 저장합니다. 계속되면 알려 주세요.",
        );
      }
      await loadSummary();
    } catch (err) {
      setMessage("");
      setError(err instanceof Error ? err.message : "판독 중 오류가 발생했습니다.");
    } finally {
      setUploading(false);
    }
  }

  async function save(scan: OmrScan, status: "pending" | "reviewed") {
    const draft = draftFor(scan);
    setBusy(scan.id);
    setError("");
    setMessage("");
    try {
      const res = await fetch(`/api/admin/omr/scans/${scan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId: draft.studentId, answers: draft.answers, status }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "저장하지 못했습니다.");
      setScans((prev) => prev.map((row) => (row.id === scan.id ? data.scan : row)));
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[scan.id];
        return next;
      });
      setMessage(status === "reviewed" ? "검수 확인 저장됨" : "임시 저장됨");
    } catch (err) {
      setError(err instanceof Error ? err.message : "저장 중 오류가 발생했습니다.");
    } finally {
      setBusy(null);
    }
  }

  async function remove(scan: OmrScan) {
    if (!window.confirm(`'${scan.filename}' 판독 결과를 삭제할까요?`)) return;
    setBusy(scan.id);
    setError("");
    try {
      const res = await fetch(`/api/admin/omr/scans/${scan.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "삭제하지 못했습니다.");
      setScans((prev) => prev.filter((row) => row.id !== scan.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "삭제 중 오류가 발생했습니다.");
    } finally {
      setBusy(null);
    }
  }

  /** 일괄 처리 뒤 — 끝난 장은 선택·초안에서 빼고, 실패는 한 줄로 알린다 */
  function finishBulk(doneIds: Iterable<string>, label: string, note: string, failures: string[]) {
    const done = new Set(doneIds);
    setDrafts((prev) => {
      const next = { ...prev };
      for (const id of done) delete next[id];
      return next;
    });
    // 실패한 장은 선택에 남겨 두어 바로 다시 시도할 수 있게 한다
    setSelected((prev) => new Set([...prev].filter((id) => !done.has(id))));
    setBulk(null);
    setMessage(`${done.size}장 ${label}.${note ? ` ${note}` : ""}`);
    if (failures.length > 0) {
      setError(
        `${failures.length}장은 처리하지 못했습니다 — ${failures[0]}${failures.length > 1 ? ` 외 ${failures.length - 1}장` : ""}`,
      );
    }
  }

  /**
   * 선택한 답안지를 한 번에 검수 확인(또는 검수 대기로 되돌리기).
   *
   * 화면에서 고친 장은 고친 수험번호·답안을 함께 저장하고, 손대지 않은 장은 상태만
   * 바꾼다. 세 장씩 동시에 보내고 한 장이 실패해도 나머지는 계속 간다.
   */
  async function bulkStatus(status: "reviewed" | "pending") {
    if (!canEdit || selectedScans.length === 0 || bulk) return;
    let targets = selectedScans;
    let note = "";
    const label = status === "reviewed" ? "검수 확인" : "검수 대기로 되돌림";
    if (status === "reviewed") {
      const plan = planConfirm(selectedScans, drafts);
      targets = plan.targets;
      note = describeSkipped(plan.skipped);
    } else {
      targets = selectedScans.filter((scan) => scan.status === "reviewed");
    }
    if (targets.length === 0) {
      setMessage(`처리할 답안지가 없습니다.${note ? ` ${note}` : ""}`);
      return;
    }
    setBulk({ label, done: 0, total: targets.length });
    setError("");
    setMessage("");
    const updated = new Map<string, OmrScan>();
    const failures: string[] = [];
    await runPool(targets, 3, async (scan) => {
      const draft = drafts[scan.id];
      const body = draft ? { studentId: draft.studentId, answers: draft.answers, status } : { status };
      try {
        const res = await fetch(`/api/admin/omr/scans/${scan.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.scan) throw new Error(data.error || "저장하지 못했습니다.");
        updated.set(scan.id, data.scan as OmrScan);
      } catch (err) {
        failures.push(`${scan.filename}: ${err instanceof Error ? err.message : "오류"}`);
      } finally {
        setBulk((prev) => (prev ? { ...prev, done: prev.done + 1 } : prev));
      }
    });
    setScans((prev) => prev.map((row) => updated.get(row.id) ?? row));
    finishBulk(updated.keys(), label, note, failures);
  }

  /** 선택한 답안지의 판독 결과를 한 번에 삭제 */
  async function bulkDelete() {
    if (!canEdit || selectedScans.length === 0 || bulk) return;
    if (!window.confirm(`선택한 ${selectedScans.length}장의 판독 결과를 삭제할까요? 되돌릴 수 없습니다.`)) return;
    const targets = selectedScans;
    setBulk({ label: "삭제", done: 0, total: targets.length });
    setError("");
    setMessage("");
    const removed = new Set<string>();
    const failures: string[] = [];
    await runPool(targets, 3, async (scan) => {
      try {
        const res = await fetch(`/api/admin/omr/scans/${scan.id}`, { method: "DELETE" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "삭제하지 못했습니다.");
        removed.add(scan.id);
      } catch (err) {
        failures.push(`${scan.filename}: ${err instanceof Error ? err.message : "오류"}`);
      } finally {
        setBulk((prev) => (prev ? { ...prev, done: prev.done + 1 } : prev));
      }
    });
    setScans((prev) => prev.filter((row) => !removed.has(row.id)));
    finishBulk(removed, "삭제", "", failures);
  }

  if (!exam) {
    return (
      <div className="admin-shell">
        <header className="admin-header">
          <div className="brand-lockup">
            <AcademyLogo size="large" href="/admin" />
            <div>
              <strong>스캔 판독 · 검수</strong>
              <span>목동유쌤영어학원</span>
            </div>
          </div>
          <Link className="button ghost" href="/admin/omr">← 시험 목록</Link>
        </header>
        <p className="form-error block">{error || "시험을 불러오지 못했습니다."}</p>
      </div>
    );
  }

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <div className="brand-lockup">
          <AcademyLogo size="large" href="/admin" />
          <div>
            <strong>스캔 판독 · 검수</strong>
            <span>
              {EXAM_TYPE_LABELS[exam.examType]} · {exam.title}
            </span>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <Link className="button ghost" href="/admin/omr">← 시험 목록</Link>
          <Link className="button secondary" href={`/admin/omr/${exam.id}/key`}>
            정답 입력
          </Link>
          {/*
            주관식이 있는 시험은 채점을 건너뛸 수 없다. 안 하고 성적표를 만들면
            주관식이 조용히 0점으로 들어간다. 그래서 다음 단계로 성적표가 아니라
            주관식 채점을 안내한다.
          */}
          {essayCount > 0 ? (
            <Link className="button secondary" href={`/admin/omr/${exam.id}/essay`}>
              주관식 채점 →
            </Link>
          ) : (
            <Link className="button secondary" href={`/admin/omr/${exam.id}/reports`}>
              {exam.examType === 'placement' ? '반배정 요청 →' : '성적표 생성 →'}
            </Link>
          )}
          <Link className="button secondary" href={`/admin/omr/${exam.id}/summary`}>결과 요약</Link>
          <a
            className="button secondary"
            href={`/api/admin/omr/exams/${exam.id}/sheet`}
            target="_blank"
            rel="noreferrer"
          >
            답안지 PDF
          </a>
        </div>
      </header>

      {error ? <p className="form-error block">{error}</p> : null}
      {message ? <p className="subtle">{message}</p> : null}

      {canEdit ? (
        <div className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">STEP 1</p>
              <h2>스캔 업로드</h2>
              <p className="subtle">
                답안지를 스캔한 이미지나 PDF를 올리면 바로 판독합니다.
              </p>
            </div>
          </div>

          <div style={{margin:"0 0 14px",padding:"12px 16px",borderRadius:10,
            background:reader.status.phase==="ready"?"#edf8f2":reader.status.phase==="failed"?"#fff1ed":"#eef4fb",
            color:reader.status.phase==="ready"?"#155d44":reader.status.phase==="failed"?"#933721":"#20446e"}}>
            <strong role="status">{reader.status.message}</strong>
            {reader.seconds>0 && <span> · {reader.seconds}초 남음</span>}
            {uploading && waiting && <div>서버가 준비되면 자동으로 진행합니다. 이 화면을 열어 두세요.</div>}
            {!uploading && !waiting && reader.status.phase!=="ready" &&
              <button type="button" className="button tiny secondary" style={{marginLeft:12}}
                disabled={reader.seconds>0} onClick={()=>{setError("");reader.retry();}}>연결 다시 확인</button>}
          </div>
          <button className="button secondary" type="button" disabled={uploading} onClick={()=>recoverPdf()}>미판독 PDF 찾기</button>
          {pendingPdfs.map(file=><p key={file}>{file.slice(11)} <button type="button" className="button secondary" disabled={uploading} onClick={()=>recoverPdf(file)}>보관본 판독</button></p>)}
          <div
            className={`dropzone${dragOver ? " over" : ""}${uploading ? " busy" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              if (!uploading) setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (!uploading) addFiles(e.dataTransfer.files);
            }}
            onClick={() => {
              if (!uploading) fileRef.current?.click();
            }}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileRef.current?.click();
              }
            }}
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/*,.pdf,application/pdf"
              multiple
              disabled={uploading}
              style={{ display: "none" }}
              onChange={(e) => addFiles(e.target.files)}
            />
            <strong>파일을 끌어다 놓거나 클릭해서 선택</strong>
            <span>JPG · PNG · PDF · 여러 장 한 번에</span>
          </div>

          <ul className="dropzone-notes">
            {/* 스캔하러 가기 전에 정해야 하는 값이라 맨 앞에 둔다 */}
            <li className="scan-spec">
              <strong>
                권장 스캔 설정 — <b>흑백</b> · 해상도 <b>200dpi</b> · PDF는 {PDF_PAGE_LIMIT}쪽 이하
              </strong>
              판독기는 동그라미가 칠해졌는지만 봅니다. 컬러로 뜨면 파일만 서너 배 커지고
              판독은 더 느려집니다. 300dpi도 정확도는 같은데 <b>시간은 두 배</b>가 됩니다(30명
              기준 약 2분 → 4분). 여러 장이 한 PDF에 들어 있으면 나눠 보낼 수 없어 판독 도중
              끊길 수 있습니다(낱장 이미지는 쪽수 제한 없음).
            </li>
            <li>여러 장을 하나로 스캔한 PDF는 페이지마다 답안지 1장으로 자동 분리됩니다.</li>
            <li>큰 파일은 보관함으로 직접 올라가므로 용량 제한 없이 처리됩니다.</li>
            <li>
              올린 답안지에는 <b>올린 사람</b>이 기록됩니다. 여러 분이 나눠 올리면 아래 검수와 주관식
              채점에서 <b>내가 올린 답안지</b>만 먼저 볼 수 있습니다. 같은 파일을 다시 올리면 그 답안지가
              갱신되고, 이름만 같은 다른 파일은 새 답안지로 들어갑니다.
            </li>
            <li>원본 스캔은 7일간 보관 후 자동 삭제됩니다.</li>
          </ul>

          {picked.length > 0 ? (
            <div className="picked-files">
              <div className="picked-files-head">
                <strong>
                  선택한 파일 {picked.length}개 · {formatBytes(picked.reduce((sum, f) => sum + f.size, 0))}
                </strong>
                <button
                  className="button tiny ghost"
                  type="button"
                  disabled={uploading}
                  onClick={() => {
                    setPicked([]);
                    if (fileRef.current) fileRef.current.value = "";
                  }}
                >
                  전체 지우기
                </button>
              </div>
              <ul>
                {picked.map((file) => (
                  <li key={fileKey(file)}>
                    <span className="name" title={file.name}>{file.name}</span>
                    <span className="size">
                      {typeof pdfPages[fileKey(file)] === "number"
                        ? `${pdfPages[fileKey(file)]}쪽 · `
                        : ""}
                      {formatBytes(file.size)}
                    </span>
                    <button
                      type="button"
                      aria-label={`${file.name} 빼기`}
                      disabled={uploading}
                      onClick={() =>
                        setPicked((prev) =>
                          prev.filter((f) => !(f.name === file.name && f.size === file.size)),
                        )
                      }
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {pdfWarning ? (
            <p className="pdf-split-warning" role="alert">
              <strong>나눠 올려 주세요</strong>
              {pdfWarning}
            </p>
          ) : null}

          <button
            className="button primary"
            style={{ marginTop: 14 }}
            onClick={upload}
            disabled={uploading || picked.length === 0 || (reader.status.phase==="failed" && reader.seconds>0)}
          >
            {uploading
              ? (waiting ? "서버 준비 대기 중…" : "처리 중…")
              : picked.length > 0
                ? `${picked.length}장 업로드 · 판독`
                : "업로드 · 판독"}
          </button>
        </div>
      ) : null}

      <div className="panel">
        <div className="section-heading">
          <div>
            <p className="eyebrow">STEP 2</p>
            <h2>검수</h2>
            <p className="subtle">
              {scope === null
                ? `총 ${scans.length}장 · 검수 필요 ${pendingCount}장.`
                : `이 범위 ${scopedScans.length}장 · 검수 필요 ${pendingCount}장 (시험 전체 ${scans.length}장).`}{" "}
              판독기가 확신하지 못한 답안지만 사람이 확인하면 됩니다.
            </p>
          </div>
        </div>

        {/* 여러 사람이 나눠 올린 시험 — 내가 올린 답안지부터 검수한다 */}
        <UploaderScopeBar
          uploaders={uploaders}
          scope={scope}
          onChange={(next) => {
            setScope(next);
            setSelected(new Set());
          }}
          describe={(u) => `검수 ${u.reviewed}/${u.total}장`}
          note={
            scope === null
              ? "모든 답안지를 함께 봅니다. 성적표는 범위와 상관없이 검수를 마친 모든 답안지로 만듭니다."
              : "이 범위의 답안지만 보입니다. 일괄 처리와 자동 확인도 이 범위 안에서만 돕니다."
          }
        />

        {/* 찾기 — 이름·수험번호로 검색하고 올린 날짜로 좁힌다. 일괄 선택은 보이는 장만 고른다 */}
        <ScanFilterBar
          query={query}
          onQuery={setQuery}
          days={days}
          day={day}
          onDay={setDay}
          total={scopedScans.length}
          shown={visibleScans.length}
          note={
            days.length > 1
              ? "날짜는 답안지를 올린 날(대개 응시일)입니다. 따로 와서 본 학생은 그날 올린 묶음에서 찾으세요. 검색·날짜로 좁히면 '전체 선택'과 일괄 처리도 보이는 장만 대상입니다."
              : "이름은 학생 관리 프로그램과 이미 만든 성적표에서 가져옵니다. 검색으로 좁히면 '전체 선택'과 일괄 처리도 보이는 장만 대상입니다."
          }
        />

        {summary && pendingCount > 0 ? (
          <div className="review-summary">
            <div className="review-counts">
              <span>
                총 <strong>{summary.total}</strong>장
              </span>
              <span className="ok">
                검수 완료 <strong>{summary.reviewed}</strong>장
              </span>
              <span className="auto">
                자동 확인 가능 <strong>{summary.autoReady}</strong>장
              </span>
              <span className={summary.needsPerson.length > 0 ? "need" : ""}>
                확인 필요 <strong>{summary.needsPerson.length}</strong>장
              </span>
            </div>

            <div className="review-actions">
              {summary.needsPerson.length > 0 ? (
                <label className="review-toggle">
                  <input
                    type="checkbox"
                    checked={onlyFlagged}
                    onChange={(e) => setOnlyFlagged(e.target.checked)}
                  />
                  확인 필요만 보기
                </label>
              ) : null}
              {canEdit && summary.autoReady > 0 ? (
                <button className="button primary" disabled={approving} onClick={approveAuto}>
                  {approving ? "확인 중…" : `${summary.autoReady}장 자동 확인`}
                </button>
              ) : null}
            </div>

            <p className="review-note">
              자동 확인은 <strong>판독기가 확신한 답안지만</strong> 대상입니다 — 표기가 흐리거나
              경계에 걸린 문항, 수험번호가 이상하거나 다른 답안지와 겹치는 경우는 제외됩니다.
              {summary.directoryUsed
                ? " 학생 명부에 없는 수험번호도 걸러냅니다."
                : " (학생 정보 연동을 켜면 명부에 없는 수험번호도 걸러냅니다.)"}
            </p>
          </div>
        ) : null}

        {scans.length === 0 ? (
          <p className="subtle">아직 업로드한 스캔이 없습니다.</p>
        ) : scopedScans.length === 0 ? (
          <p className="subtle">
            이 범위에는 답안지가 없습니다.{" "}
            <button className="button tiny ghost" onClick={() => setScope(null)}>
              전체 보기
            </button>
          </p>
        ) : visibleScans.length === 0 ? (
          <p className="subtle">
            {filtering ? (
              <>
                {query.trim() ? `‘${query.trim()}’에 맞는 답안지가 없습니다.` : "그날 올린 답안지가 없습니다."}
                {onlyFlagged ? " (확인 필요만 보는 중)" : ""}{" "}
                {query.trim() ? (
                  <button className="button tiny ghost" onClick={() => setQuery("")}>
                    검색 지우기
                  </button>
                ) : null}{" "}
                {day !== null ? (
                  <button className="button tiny ghost" onClick={() => setDay(null)}>
                    날짜 전체
                  </button>
                ) : null}
              </>
            ) : (
              <>
                확인이 필요한 답안지가 없습니다.{" "}
                <button className="button tiny ghost" onClick={() => setOnlyFlagged(false)}>
                  전체 보기
                </button>
              </>
            )}
          </p>
        ) : (
          <>
          {canEdit ? (
            /* 여러 장 선택 → 한 번에 검수 확인·대기로·삭제. 표 머리의 체크박스가 보이는 장 전부를 고른다 */
            <div className={`bulk-bar${selected.size > 0 ? " on" : ""}`} role="toolbar" aria-label="선택한 답안지 일괄 처리">
              <span className="bulk-count">
                {selected.size > 0 ? (
                  <>
                    <strong>{selected.size}</strong>장 선택
                    {onlyFlagged ? " · 확인 필요만 보는 중" : ""}
                  </>
                ) : (
                  "각 줄의 체크박스로 여러 장을 고른 뒤 한 번에 처리합니다. Shift를 누른 채 클릭하면 범위로 골라집니다."
                )}
              </span>
              {bulk ? (
                <span className="bulk-progress">
                  {bulk.label} 중… {bulk.done}/{bulk.total}
                </span>
              ) : null}
              <div className="bulk-actions">
                <button
                  className="button small primary"
                  disabled={selected.size === 0 || Boolean(bulk)}
                  onClick={() => void bulkStatus("reviewed")}
                  title="판독에 실패했거나 수험번호가 없는 장, 이미 검수 완료인 장은 건너뜁니다"
                >
                  선택 검수 확인
                </button>
                <button
                  className="button small ghost"
                  disabled={selected.size === 0 || Boolean(bulk)}
                  onClick={() => void bulkStatus("pending")}
                  title="검수 완료한 장을 다시 검수 대기로 되돌립니다"
                >
                  검수 대기로
                </button>
                <button
                  className="button small danger"
                  disabled={selected.size === 0 || Boolean(bulk)}
                  onClick={() => void bulkDelete()}
                >
                  선택 삭제
                </button>
                {selected.size > 0 ? (
                  <button className="button small ghost" disabled={Boolean(bulk)} onClick={() => selectAll(false)}>
                    선택 해제
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          <div className="table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  {canEdit ? (
                    <th className="check-col">
                      <input
                        type="checkbox"
                        aria-label={`보이는 답안지 ${visibleIds.length}장 전체 선택`}
                        title={`보이는 ${visibleIds.length}장 전체 선택`}
                        checked={allSelected}
                        disabled={Boolean(bulk)}
                        ref={(el) => {
                          if (el) el.indeterminate = !allSelected && selected.size > 0;
                        }}
                        onChange={(e) => selectAll(e.target.checked)}
                      />
                    </th>
                  ) : null}
                  <th>파일</th>
                  <th>수험번호</th>
                  <th>표기</th>
                  <th>상태</th>
                  <th>작업</th>
                </tr>
              </thead>
              <tbody>
                {visibleScans.map((scan) => {
                  const draft = draftFor(scan);
                  const flags = flaggedQuestions(scan);
                  const marked = markedCount(draft);
                  const idFlag = hasIdFlag(scan) || !draft.studentId;
                  const dirty = Boolean(drafts[scan.id]);
                  const isOpen = expanded === scan.id;
                  const reasons = reasonsById.get(scan.id) ?? [];
                  const notes = idNotes(scan);

                  return (
                    <tr key={scan.id} className={selected.has(scan.id) ? "is-selected" : undefined}>
                      <td colSpan={canEdit ? 6 : 5} style={{ padding: 0 }}>
                        <div style={{ padding: "12px 14px" }}>
                          <div
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              gap: 12,
                              alignItems: "center",
                            }}
                          >
                            {canEdit ? (
                              <input
                                type="checkbox"
                                className="row-check"
                                aria-label={`${scan.filename} 선택`}
                                checked={selected.has(scan.id)}
                                disabled={Boolean(bulk)}
                                // Shift 여부는 click에서만 알 수 있다 — change는 비워 둔다(제어 입력 경고 방지)
                                onClick={(e) => toggleSelect(scan, !selected.has(scan.id), e.shiftKey)}
                                onChange={() => undefined}
                              />
                            ) : null}
                            <strong style={{ minWidth: 160 }}>{scan.filename}</strong>

                            <label style={{ margin: 0 }}>
                              <span style={{ fontSize: 12 }}>수험번호</span>
                              <input
                                value={draft.studentId}
                                inputMode="numeric"
                                disabled={!canEdit}
                                style={{
                                  width: 120,
                                  borderColor: idFlag ? "#c0392b" : undefined,
                                }}
                                onChange={(e) =>
                                  setDraft(scan, { studentId: e.target.value.replace(/\D/g, "") })
                                }
                              />
                            </label>
                            {/* 이름 — 수험번호만으로는 누구 답안지인지 한눈에 안 보인다 */}
                            {nameOf(scan) ? (
                              <span className="scan-student-name" title="학생 관리 프로그램 또는 이미 만든 성적표의 이름">
                                {nameOf(scan)}
                              </span>
                            ) : null}
                            {/* 반배치고사 — 답안지 '재원 구분' 칸. 신규생이면 위 칸은 전화번호 뒤 4자리이거나 아카에 만들어 둔 수험번호다 */}
                            {exam?.examType === "placement" && scan.enrollment ? (
                              <span
                                className={`status-chip ${scan.enrollment === "신규생" ? "inactive" : "active"}`}
                                title={
                                  scan.enrollment === "신규생"
                                    ? "답안지 '재원 구분'에 신규생으로 표기 — 수험번호 칸에는 전화번호 뒤 4자리 또는 아카에 만들어 둔 수험번호(4~5자리)를 썼습니다. 성적표 화면에서 학생 관리 프로그램의 학생과 맞춥니다."
                                    : "답안지 '재원 구분'에 재원생으로 표기"
                                }
                              >
                                {scan.enrollment === "신규생"
                                  ? `신규생 · ${(scan.studentId ?? "").trim().length === 5 ? "수험번호 5자리" : "전화 뒤 4자리 또는 수험번호"}`
                                  : "재원생"}
                              </span>
                            ) : null}

                            <span className="subtle">
                              표기 {marked}/{total}
                            </span>
                            {showUploader ? (
                              <span className="subtle" title="이 답안지를 올린 사람">
                                올린 사람: {uploaderDisplayName(scopeKeyOf(scan), uploaderNames, me)}
                              </span>
                            ) : null}
                            {/* 서술형 손글씨 칸 이미지가 저장되지 않은 답안지 — 이대로면 손글씨를 읽을 수 없다 */}
                            {essayCount > 0 && !scan.readError && Object.keys(scan.essayCrops ?? {}).length < essayCount ? (
                              <span
                                className="status-chip danger"
                                title={
                                  scan.scanPath
                                    ? "서술형 손글씨 칸 이미지가 저장되지 않았지만 원본 스캔은 보관되어 있습니다. 검수 확인 뒤 주관식 채점에서 '손글씨 읽기'를 누르면 원본에서 칸 이미지를 다시 만들어 읽습니다(다시 올릴 필요 없음)."
                                    : scan.contentHash
                                      ? "서술형 손글씨 칸 이미지와 원본 스캔이 모두 저장되지 않아 손글씨를 읽을 수 없습니다. 같은 스캔 파일을 다시 올리면 이 답안지가 갱신되며 이미지가 저장됩니다(검수 확인을 다시 해야 합니다)."
                                      : "서술형 손글씨 칸 이미지와 원본 스캔이 모두 저장되지 않아 손글씨를 읽을 수 없습니다. 예전에 올린 답안지라 다시 올리면 새 줄로 들어가니, 이 줄을 삭제한 뒤 같은 파일을 다시 올려 주세요."
                                }
                              >
                                {scan.scanPath ? "손글씨 이미지 없음 · 원본 있음" : "손글씨 이미지 없음 · 원본 없음"}
                              </span>
                            ) : null}
                            {isListeningAbsentCandidate(exam, scan) ? (
                              <span
                                className="status-chip inactive"
                                title="듣기 문항 마킹이 거의 없습니다 — 성적표 생성 화면에서 듣기 미응시 여부를 정합니다"
                              >
                                듣기 미응시?
                              </span>
                            ) : null}

                            {scan.readError ? (
                              <span className="status-chip danger">
                                {scan.readError.includes("다른 설정")
                                  ? "설정 다름"
                                  : scan.readError.includes("만 읽었습니다")
                                    ? "판독 확인 필요"
                                    : "판독 실패"}
                              </span>
                            ) : scan.status === "reviewed" && !dirty ? (
                              <span className="status-chip active">
                                {scan.reviewedBy === "auto" ? "자동 확인" : "검수 완료"}
                              </span>
                            ) : reasons.length > 0 ? (
                              <span className="status-chip danger">확인 필요</span>
                            ) : summary ? (
                              <span className="status-chip auto-ready">자동 확인 가능</span>
                            ) : flags.size > 0 || idFlag ? (
                              <span className="status-chip danger">
                                확인 필요{flags.size > 0 ? ` · ${flags.size}문항` : ""}
                              </span>
                            ) : (
                              <span className="status-chip">검수 대기</span>
                            )}

                            <div className="link-actions" style={{ marginLeft: "auto" }}>
                              <button
                                className="button tiny ghost"
                                onClick={() => setExpanded(isOpen ? null : scan.id)}
                              >
                                {isOpen ? "답안 닫기" : "답안 보기"}
                              </button>
                              {canEdit ? (
                                <>
                                  <button
                                    className="button tiny primary"
                                    disabled={busy === scan.id || Boolean(bulk)}
                                    onClick={() => save(scan, "reviewed")}
                                  >
                                    검수 확인
                                  </button>
                                  <button
                                    className="button tiny danger"
                                    disabled={busy === scan.id || Boolean(bulk)}
                                    onClick={() => remove(scan)}
                                  >
                                    삭제
                                  </button>
                                </>
                              ) : null}
                            </div>
                          </div>

                          {scan.readError ? (
                            <p className="form-error" style={{ marginTop: 8 }}>
                              {scan.readError}
                            </p>
                          ) : reasons.length > 0 ? (
                            /* 왜 사람이 봐야 하는지를 그 자리에서 알려 준다 */
                            <ul className="review-reasons">
                              {reasons.map((reason, i) => (
                                <li key={`${reason.code}-${i}`}>
                                  {reason.label}
                                  {reason.questions?.length ? (
                                    <button
                                      className="reason-jump"
                                      onClick={() => setExpanded(scan.id)}
                                    >
                                      {reason.questions.slice(0, 12).join(", ")}번
                                      {reason.questions.length > 12 ? " 외" : ""}
                                    </button>
                                  ) : null}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                          {notes.length > 0 ? (
                            <ul className="review-notes">
                              {notes.map((note, i) => (
                                <li key={i}>{note}</li>
                              ))}
                            </ul>
                          ) : null}

                          {isOpen ? (
                            <div className="review-split">
                              {/* 스캔 이미지는 펼친 답안지 한 장만 불러온다 */}
                              <ScanPreview scanId={scan.id} />
                              {/*
                                답안지와 같은 순서로 늘어놓는다. 답안지는 한 열을
                                위에서 아래로 채우고 다음 열로 넘어가는데(1~15,
                                16~30), 화면이 왼쪽에서 오른쪽으로 흐르면 눈이
                                번호를 좇느라 대조가 되지 않는다.

                                열당 문항 수는 시험을 만들 때 정한 값(per_column)
                                이고 답안지도 그 값으로 열을 나눈다. 좁은 화면에서는
                                답안지를 나란히 놓고 볼 일이 없으므로 CSS에서 원래
                                흐름으로 되돌린다.
                              */}
                              <div
                                className="review-answers"
                                style={{
                                  ["--answer-rows" as string]: perColumn,
                                  ["--answer-col-w" as string]: `${64 + choices * 26}px`,
                                }}
                              >
                              {Array.from({ length: total }, (_, i) => i + 1).map((q) => {
                                const picked = toChoices(draft.answers[String(q)]);
                                // 정답이 둘 이상인 문항은 학생도 여러 개 표기하는 게 정상이다.
                                const expectMulti = isMultiAnswer(exam?.answerKey?.[String(q)]);
                                const needsCheck = flags.has(q) || picked.length === 0;
                                return (
                                  <div
                                    key={q}
                                    style={{
                                      margin: 0,
                                      display: "flex",
                                      alignItems: "center",
                                      gap: 5,
                                      padding: "4px 6px",
                                      borderRadius: 6,
                                      background: needsCheck ? "#fdecea" : "transparent",
                                      border: expectMulti ? "1px solid #a9d3b8" : "1px solid transparent",
                                    }}
                                    title={
                                      expectMulti
                                        ? `${q}번 — '모두 고르기' 문항입니다. 학생이 칠한 보기를 모두 선택하세요.`
                                        : `${q}번`
                                    }
                                  >
                                    <span
                                      style={{
                                        fontSize: 12,
                                        fontWeight: 700,
                                        minWidth: 22,
                                        textAlign: "right",
                                      }}
                                    >
                                      {q}
                                    </span>
                                    <div style={{ display: "flex", gap: 3 }}>
                                      {Array.from({ length: choices }, (_, c) => c + 1).map((c) => {
                                        const on = picked.includes(c);
                                        return (
                                          <button
                                            key={c}
                                            type="button"
                                            disabled={!canEdit}
                                            // 누를 때마다 켜고 끈다 — 여러 개를 켜면 복수 표기로 저장된다.
                                            onClick={() =>
                                              setDraft(scan, {
                                                answers: {
                                                  ...draft.answers,
                                                  [String(q)]: compactMark(
                                                    on
                                                      ? picked.filter((v) => v !== c)
                                                      : [...picked, c],
                                                  ),
                                                },
                                              })
                                            }
                                            style={{
                                              width: 22,
                                              height: 22,
                                              flex: "0 0 auto",
                                              borderRadius: "50%",
                                              border: on ? "2px solid #183c73" : "1px solid #c3cad4",
                                              background: on ? "#183c73" : "white",
                                              color: on ? "white" : "#6b7480",
                                              fontSize: 11,
                                              fontWeight: 700,
                                              lineHeight: 1,
                                              padding: 0,
                                              cursor: canEdit ? "pointer" : "default",
                                            }}
                                          >
                                            {c}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                );
                              })}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>
    </div>
  );
}
