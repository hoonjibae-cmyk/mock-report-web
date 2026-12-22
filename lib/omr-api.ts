import { retrySeconds } from "./omr-reader-gate";
// Python OMR API(무상태) 클라이언트.
// 환경변수: OMR_API_URL(예: https://omr-api-xxxx.onrender.com), OMR_API_KEY

import type { OmrSheetSpec } from "@/lib/omr-types";

/** 설정 누락은 사용자가 직접 고칠 수 있으므로, 코드 오류와 구분해 안내한다. */
export class ReaderLimitedError extends Error {
  readonly retryAfter: number;
  constructor(after: string | null) {
    super("판독 서버 요청 제한(429). 잠시 후 다시 시도해 주세요.");
    this.retryAfter = retrySeconds(after);
  }
}

export class OmrApiNotConfiguredError extends Error {
  constructor() {
    super(
      "OMR 판독 서비스 주소(OMR_API_URL)가 이 배포 환경에 설정되어 있지 않습니다. " +
        "Vercel → Settings → Environment Variables 에서 OMR_API_URL(그리고 OMR_API_KEY)을 " +
        "Production · Preview · Development 세 곳 모두에 추가한 뒤 다시 배포해 주세요.",
    );
    this.name = "OmrApiNotConfiguredError";
  }
}

function apiBase(): string {
  const url = process.env.OMR_API_URL;
  if (!url) throw new OmrApiNotConfiguredError();
  return url.replace(/\/$/, "");
}

function apiHeaders(json = true): Record<string, string> {
  const headers: Record<string, string> = {};
  if (json) headers["Content-Type"] = "application/json";
  const key = process.env.OMR_API_KEY;
  if (key) headers["X-API-Key"] = key;
  return headers;
}

export interface GenerateSheetResult {
  template: unknown;
  pdf_base64: string;
  filename: string;
  preview_png_base64?: string;
}

/**
 * OMR 서비스가 돌려준 오류에서 사람이 읽을 문장만 뽑는다.
 * FastAPI는 {"detail": "..."} 형태로 안내문을 주므로 그것을 그대로 쓰고,
 * 아니면 원문을 짧게 잘라 붙인다.
 */
async function apiErrorMessage(res: Response, fallback: string): Promise<string> {
  const body = await res.text().catch(() => "");
  try {
    const parsed = JSON.parse(body) as { detail?: unknown };
    if (typeof parsed.detail === "string" && parsed.detail.trim()) return parsed.detail;
  } catch {
    // JSON이 아니면 아래에서 원문을 쓴다
  }
  return `${fallback} (${res.status}) ${body.slice(0, 200)}`.trim();
}

export async function generateSheet(spec: OmrSheetSpec): Promise<GenerateSheetResult> {
  const res = await fetch(`${apiBase()}/generate`, {
    method: "POST",
    headers: apiHeaders(),
    body: JSON.stringify(spec),
  });
  if (!res.ok) {
    throw new Error(await apiErrorMessage(res, "OMR 답안지 생성 실패"));
  }
  return (await res.json()) as GenerateSheetResult;
}

/**
 * 설정만 보고 답안지 한 장을 PNG로 받는다 — 시험을 만들기 전 미리보기.
 *
 * /generate 와 같은 코드로 그리므로 실제 답안지와 같은 모습이다. 설정이
 * 종이에 안 맞으면 판독 서버가 422와 안내문을 주고, 그 문장을 그대로 던진다.
 */
export async function previewSheet(spec: OmrSheetSpec): Promise<ArrayBuffer> {
  const res = await fetch(`${apiBase()}/preview`, {
    method: "POST",
    headers: apiHeaders(),
    body: JSON.stringify(spec),
    // 미리보기는 기다리게 두지 않는다 — 잠든 서버는 깨우기가 따로 돈다
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) {
    throw new Error(await apiErrorMessage(res, "답안지 미리보기 실패"));
  }
  return res.arrayBuffer();
}

export interface ReadResultRow {
  filename: string;
  student_id: string | null;
  student_id_qr: string | null;
  student_id_bubbles: string | null;
  preferred_schedule?: string | null;
  /** 반배치고사 '재원 구분' 칸 — '재원생' | '신규생' | null(비었거나 흐림·겹침) */
  enrollment?: string | null;
  exam_id: string | null;
  /** 답안지 QR에 새겨진 레이아웃 지문(구형 답안지는 null) */
  sheet_layout?: string | null;
  /** 이번 판독에 사용한 시험 설정의 레이아웃 지문 */
  expected_layout?: string | null;
  /** 단일 선택 기준 판독값(중복 표기는 null) */
  answers: Record<string, number | null>;
  /** 칠해진 보기 전부 — '모두 고르기' 문항 채점에 쓴다(구버전 API는 없음) */
  selections?: Record<string, number[]>;
  /** 검수 화면용 미리보기(판독기가 실제로 본 이미지) JPEG base64 */
  preview_jpeg_base64?: string;
  review_flags: Array<Record<string, unknown>>;

  // --- 판독 확신 정보(자동 검수 통과 판단용) ---
  // 판정 자체와 별개다. 학생이 그냥 안 푼 문항은 여기 들어오지 않고, 연필이
  // 흐려 경계에 걸친 문항만 들어온다. 구버전 API 응답에는 없다.
  /** 사람이 눈으로 봐야 하는 문항 번호 */
  uncertain_questions?: number[];
  /** 둘 이상 칠해진 문항 — '모두 고르기'면 정상 */
  multi_marked_questions?: number[];
  /** 수험번호 자리 중 애매하게 읽힌 곳이 있는가 */
  id_uncertain?: boolean;
  /** QR과 마킹의 수험번호가 어긋나는가 */
  id_conflict?: boolean;
  /** {문항번호: JPEG base64} — 주관식 칸을 펴서 잘라낸 이미지(전사용) */
  essay_crops_base64?: Record<string, string>;
}

export interface ReadScansResult {
  results: ReadResultRow[];
  problems: Array<{ filename: string; error: string }>;
}

// 스캔 이미지 판독. spec(시트 설정)만 넘기면 서버가 템플릿을 재생성한다.
export async function readScans(
  spec: OmrSheetSpec,
  files: File[],
  options: { essayCrops?: boolean; preview?: boolean } = {},
): Promise<ReadScansResult> {
  const form = new FormData();
  form.append("spec", JSON.stringify(spec));
  // 검수 화면에서 나란히 볼 미리보기를 함께 받는다(원본을 다시 받지 않아도 되게).
  // 선호 요일만 다시 읽을 때처럼 쓸 데가 없으면 끈다 — 장당 100KB가 헛돈다.
  if (options.preview !== false) form.append("include_preview", "true");
  // 주관식이 있는 시험에서만 답안 칸 이미지를 받는다 — 없으면 헛수고다
  if (options.essayCrops) form.append("include_essay_crops", "true");
  for (const file of files) form.append("files", file, file.name);
  const res = await fetch(`${apiBase()}/read`, {
    method: "POST",
    headers: apiHeaders(false),
    body: form,
  });
  if (!res.ok) {
    if(res.status===429){
      console.error("OMR /read 429",{retryAfter:res.headers.get("retry-after"),ray:res.headers.get("cf-ray"),server:res.headers.get("server")});
      throw new ReaderLimitedError(res.headers.get("retry-after"));
    }
    throw new Error(await apiErrorMessage(res, "OMR 판독 실패"));
  }
  return (await res.json()) as ReadScansResult;
}

export interface OmrPingResult {
  /** 판독 서버가 응답했는가 */
  awake: boolean;
  status?: number;
  permanent?: boolean;
  retryAfter?: number;
  /** 배포된 판독기 버전 — 고친 내용이 반영됐는지 확인용 */
  version?: string;
  /** 응답하지 않은 이유(사람이 읽을 문장) */
  error?: string;
}

/**
 * 판독 서버를 깨운다.
 *
 * 실패해도 예외를 올리지 않는다. 이것은 미리 깨워 두는 준비 동작이라,
 * 안 됐다고 화면을 막을 이유가 없다. 정작 필요한 순간에 다시 부르면 된다.
 *
 * 잠든 서버가 일어나는 데 1분쯤 걸리므로 기다리는 시간을 넉넉히 준다.
 */
export async function pingOmrApi(): Promise<OmrPingResult> {
  let base: string;
  try {
    base = apiBase();
  } catch {
    return { awake: false, permanent: true, error: "OMR_API_URL이 설정되어 있지 않습니다." };
  }
  try {
    const res = await fetch(`${base}/health`, {
      headers: apiHeaders(false),
      signal: AbortSignal.timeout(75_000),
      cache: "no-store",
    });
    if (!res.ok) return { awake: false, status: res.status,
      retryAfter: retrySeconds(res.headers.get("retry-after")),
      permanent: [401,403,404].includes(res.status), error: `판독 서버가 ${res.status}로 답했습니다.` };
    const body = (await res.json()) as { version?: string; ok?: boolean; service?: string };
    if (body.ok !== true || body.service !== "omr-api") return { awake: false };
    return { awake: true, version: body.version };
  } catch (error) {
    return {
      awake: false,
      error: error instanceof Error ? error.message : "판독 서버에 닿지 못했습니다.",
    };
  }
}
