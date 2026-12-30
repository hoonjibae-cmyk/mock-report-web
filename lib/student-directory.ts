// 학생 기본정보 연동 — 학생 관리 프로그램(Student-Card)에서 수험번호로 불러온다.
//
// OMR 답안지가 읽을 수 있는 학생 정보는 '수험번호' 하나뿐이다. 이름·학교·학년·
// 학부모 연락처는 이 시스템에 두지 않고, 학생 관리 프로그램을 단일 출처로 삼아
// 성적표를 만들 때 가져온다.
//
//   OMR 리포트의 '수험번호'  =  Student-Card의 '카드번호'(students.card_no)
//
// 환경변수
//   STUDENT_API_URL  학생 관리 프로그램 주소 (예: https://student-card.vercel.app)
//   STUDENT_API_KEY  Student-Card의 API_KEY 와 같은 값 (헤더 x-api-key)
//
// 규약은 docs/STUDENT_CARD_API.md 참고. 아직 상대 쪽 엔드포인트가 없으면
// '연동 안 됨'으로 조용히 넘어가고, 지금처럼 이름을 직접 입력하면 된다.

export interface DirectoryStudent {
  /** 조회에 쓴 수험번호(= Student-Card 카드번호) */
  examNumber: string;
  name: string;
  school: string;
  /** 학년(숫자 또는 '중3' 같은 표기) */
  grade: string;
  /** 학부모 연락처 — 성적표 PIN(뒤 4자리)에 쓴다 */
  parentPhone: string;
  /** 학생 본인 연락처 — 없는 학생이 많다. 알림톡을 학생에게도 보낼 때만 쓴다 */
  studentPhone: string;
  className: string;
  teacher: string;
  /** 재원 / 휴원 / 퇴원 등 */
  status: string;
  schoolLevel?:string;
  regularEnrolled?:boolean;
  /**
   * OMR 리포트가 이 학생을 가리킬 열쇠 — 카드번호(수험번호), 없으면 Student-Card가 준
   * `sc<학생ID>`. 수험번호 조회에 그대로 보내면 다시 찾아진다(Student-Card v1.95.0).
   */
  reportKey: string;
}

export interface LookupResult {
  configured: boolean;
  students: Map<string, DirectoryStudent>;
  /** 조회했지만 학생 관리 프로그램에 없던 수험번호 */
  missing: string[];
  /** 연동 자체가 실패한 경우의 안내 문구 */
  error?: string;
}

export function directoryConfigured(): boolean {
  return Boolean(process.env.STUDENT_API_URL);
}

function base(): string {
  return (process.env.STUDENT_API_URL ?? "").replace(/\/$/, "");
}

/** 학생 관리 프로그램이 돌려준 한 건을 우리 모양으로 정규화 */
function normalize(raw: Record<string, unknown>, requested: string): DirectoryStudent {
  const pick = (...keys: string[]): string => {
    for (const key of keys) {
      const value = raw[key];
      if (value !== null && value !== undefined && String(value).trim() !== "") {
        return String(value).trim();
      }
    }
    return "";
  };
  const examNumber = pick("examNumber", "exam_number", "cardNo", "card_no", "studentKey", "student_key") || requested;
  return {
    examNumber,
    reportKey: pick("reportKey", "report_key") || examNumber,
    name: pick("name", "studentName", "student_name"),
    school: pick("school", "schoolName", "school_name"),
    grade: pick("grade", "schoolLevel", "school_level"),
    parentPhone: pick("parentPhone", "parent_phone", "parentHp1", "parent_hp1", "phone"),
    // 학생 관리 프로그램 v1.7.1부터 내려온다. 예전 버전이 붙어 있으면 빈 값이다.
    studentPhone: pick("studentPhone", "student_phone", "studentHp", "student_hp"),
    className: pick("className", "class_name"),
    teacher: pick("teacher"),
    status: pick("status"),
    schoolLevel:pick("schoolLevel","school_level"),
    regularEnrolled:typeof raw.regularEnrolled==='boolean'?raw.regularEnrolled:undefined,
  };
}

/**
 * 수험번호 여러 개를 한 번에 조회한다.
 * 연동이 설정되지 않았거나 상대 쪽이 응답하지 않아도 예외를 던지지 않는다 —
 * 성적표 생성은 이름을 직접 입력해서도 진행할 수 있어야 하기 때문이다.
 */
export async function lookupStudents(examNumbers: string[]): Promise<LookupResult> {
  const keys = [...new Set(examNumbers.map((n) => String(n ?? "").trim()).filter(Boolean))];
  const empty: LookupResult = { configured: directoryConfigured(), students: new Map(), missing: keys };
  if (!empty.configured || keys.length === 0) return empty;

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const key = process.env.STUDENT_API_KEY;
  if (key) headers["x-api-key"] = key;

  try {
    const res = await fetch(`${base()}/api/students/lookup`, {
      method: "POST",
      headers,
      body: JSON.stringify({ examNumbers: keys }),
      // 성적표 생성 흐름을 오래 막지 않는다
      signal: AbortSignal.timeout(10_000),
    });

    if (res.status === 401 || res.status === 403) {
      return { ...empty, error: "학생 관리 프로그램이 인증을 거부했습니다. STUDENT_API_KEY가 상대 쪽 API_KEY와 같은지 확인해 주세요." };
    }
    if (res.status === 404) {
      return { ...empty, error: "학생 관리 프로그램에 조회 API(/api/students/lookup)가 아직 없습니다. docs/STUDENT_CARD_API.md 규약대로 추가해 주세요." };
    }
    if (!res.ok) {
      return { ...empty, error: `학생 정보를 불러오지 못했습니다(${res.status}).` };
    }

    const data = (await res.json()) as { students?: unknown };
    const list = Array.isArray(data.students) ? data.students : [];
    const students = new Map<string, DirectoryStudent>();
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const record = raw as Record<string, unknown>;
      // 요청한 수험번호 중 어느 것에 대한 답인지 찾는다
      const candidates = [
        record.examNumber, record.exam_number, record.cardNo, record.card_no,
        record.studentNo, record.student_no, record.studentKey, record.student_key,
      ].map((v) => String(v ?? "").trim());
      const matched = keys.find((k) => candidates.includes(k));
      if (!matched) continue;
      students.set(matched, normalize(record, matched));
    }
    return {
      configured: true,
      students,
      missing: keys.filter((k) => !students.has(k)),
    };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return {
      ...empty,
      error: timedOut
        ? "학생 관리 프로그램이 제때 응답하지 않았습니다(10초). 잠시 후 다시 시도해 주세요."
        : "학생 관리 프로그램에 연결하지 못했습니다. STUDENT_API_URL 주소를 확인해 주세요.",
    };
  }
}

export interface PhoneLookupResult {
  configured: boolean;
  /** 전화번호 뒤 4자리 → 후보 학생들(지금 응시반인 재원생만). 물어본 번호는 모두 들어 있다 */
  matches: Map<string, DirectoryStudent[]>;
  error?: string;
}

/**
 * 전화번호 뒤 4자리로 학생을 찾는다 — 반배치고사 신규생용.
 *
 * 신규생은 수험번호(출결번호)가 없어 답안지에 전화번호 뒤 4자리를 쓴다. Student-Card는
 * **지금 응시반인 재원생** 가운데 학생·학부모 번호 뒤 4자리가 맞는 학생을 준다(v1.95.0).
 * 형제가 같은 날 시험을 보면 후보가 둘 이상이다 — 고르는 것은 화면이 한다.
 * 실패해도 예외를 던지지 않는다. 이름을 직접 입력하는 길은 늘 열려 있어야 한다.
 */
/**
 * 전화번호 조회의 기간. Student-Card 는 기본으로 기준일(오늘)부터 열흘 전까지 응시반이었던 학생을 찾는다 —
 * 시험 뒤 며칠 지나 채점해도 어제의 신규생이 빠지지 않게. `since` 에 시험일을 주면 그날부터 본다(최대 120일).
 */
export interface PhoneLookupPeriod {
  /** YYYY-MM-DD — 보통 시험일 */
  since?: string | null;
  /** YYYY-MM-DD — 기준일, 없으면 오늘 */
  asOf?: string | null;
}

const DATE_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

export async function lookupByPhoneSuffix(suffixes: string[], period: PhoneLookupPeriod = {}): Promise<PhoneLookupResult> {
  const keys = [...new Set(suffixes.map((s) => String(s ?? "").trim()).filter((s) => /^\d{4}$/.test(s)))];
  const empty: PhoneLookupResult = { configured: directoryConfigured(), matches: new Map(keys.map((k) => [k, []])) };
  if (!empty.configured || keys.length === 0) return empty;

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const key = process.env.STUDENT_API_KEY;
  if (key) headers["x-api-key"] = key;

  try {
    const res = await fetch(`${base()}/api/students/phone-lookup`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        suffixes: keys,
        // 모양이 맞는 날짜만 보낸다 — Student-Card 는 틀린 모양을 400 으로 돌려준다
        ...(DATE_SHAPE.test(String(period.since ?? "")) ? { since: period.since } : {}),
        ...(DATE_SHAPE.test(String(period.asOf ?? "")) ? { asOf: period.asOf } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      return { ...empty, error: "학생 관리 프로그램이 인증을 거부했습니다. STUDENT_API_KEY를 확인해 주세요." };
    }
    if (res.status === 404) {
      return { ...empty, error: "학생 관리 프로그램에 전화번호 조회 API(/api/students/phone-lookup)가 아직 없습니다. Student-Card v1.95.0 이상이 필요합니다." };
    }
    if (!res.ok) return { ...empty, error: `전화번호로 학생을 찾지 못했습니다(${res.status}).` };

    const data = (await res.json()) as { matches?: unknown };
    return { configured: true, matches: parsePhoneMatches(data.matches, keys) };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return {
      ...empty,
      error: timedOut
        ? "학생 관리 프로그램이 제때 응답하지 않았습니다(10초). 잠시 후 다시 시도해 주세요."
        : "학생 관리 프로그램에 연결하지 못했습니다. STUDENT_API_URL 주소를 확인해 주세요.",
    };
  }
}

/** Student-Card의 phone-lookup 응답(matches 배열)을 뒤 4자리 → 후보 목록으로 */
export function parsePhoneMatches(raw: unknown, suffixes: string[]): Map<string, DirectoryStudent[]> {
  const matches = new Map<string, DirectoryStudent[]>(suffixes.map((k) => [k, []]));
  for (const entry of Array.isArray(raw) ? raw : []) {
    if (!entry || typeof entry !== "object") continue;
    const { suffix, students } = entry as { suffix?: unknown; students?: unknown };
    const key = String(suffix ?? "").trim();
    if (!matches.has(key)) continue;
    const list = (Array.isArray(students) ? students : [])
      .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
      .map((s) => normalize(s, ""));
    matches.set(key, list);
  }
  return matches;
}

export interface RosterResult {
  configured: boolean;
  /** 반 이름 → 재원생 명단(이름순). 물어본 반은 모두 들어 있다(없는 반은 빈 배열) */
  rosters: Map<string, Array<{ examNumber: string; name: string; teacher: string }>>;
  /** 연동 자체가 실패한 경우의 안내 문구 */
  error?: string;
}

/**
 * 반 이름으로 재원생 명단을 가져온다 — 월말평가 검수 때 미응시자를 가려내는 데 쓴다.
 *
 * 실패해도 예외를 던지지 않는다. 검수 화면은 명단 없이도 열려야 하고, 못 가져온
 * 것은 화면에 "확인하지 못했습니다"로 보이면 된다. 규약은 docs/STUDENT_CARD_API.md.
 */
export async function fetchClassRosters(classNames: string[], asOf?:string): Promise<RosterResult> {
  const names = [...new Set(classNames.map((n) => String(n ?? "").trim()).filter(Boolean))];
  const empty: RosterResult = { configured: directoryConfigured(), rosters: new Map() };
  if (!empty.configured) return { ...empty, error: "학생 관리 프로그램 연동(STUDENT_API_URL)이 설정되어 있지 않습니다." };
  if (names.length === 0) return empty;

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const key = process.env.STUDENT_API_KEY;
  if (key) headers["x-api-key"] = key;

  try {
    const res = await fetch(`${base()}/api/students/roster`, {
      method: "POST",
      headers,
      body: JSON.stringify({ classNames: names, asOf }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) {
      return { ...empty, error: "학생 관리 프로그램이 인증을 거부했습니다. STUDENT_API_KEY를 확인해 주세요." };
    }
    if (res.status === 404) {
      return { ...empty, error: "학생 관리 프로그램에 반 명단 API(/api/students/roster)가 아직 없습니다. Student-Card v1.65.0 이상이 필요합니다." };
    }
    if (res.status===422 && asOf) return {...empty,error:asOf+" 명단이 저장되지 않아 전체 인원과 미응시 여부를 확인할 수 없습니다."};
    if (!res.ok) return { ...empty, error: `반 명단을 불러오지 못했습니다(${res.status}).` };

    const data = (await res.json()) as { classes?: unknown; asOf?:string };
    if(asOf && data.asOf!==asOf) return {...empty,error:asOf+" 기준 명단을 확인할 수 없습니다."};
    const list = Array.isArray(data.classes) ? data.classes : [];
    const rosters: RosterResult["rosters"] = new Map();
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const cls = raw as { className?: unknown; students?: unknown };
      const className = String(cls.className ?? "").trim();
      if (!className) continue;
      const students = Array.isArray(cls.students) ? cls.students : [];
      rosters.set(
        className,
        students
          .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === "object")
          .map((s) => ({
            examNumber: String(s.examNumber ?? s.exam_number ?? s.cardNo ?? s.card_no ?? "").trim(),
            name: String(s.name ?? "").trim(),
            teacher: String(s.teacher ?? "").trim(),
          }))
          .filter((s) => s.name),
      );
    }
    // 상대가 빠뜨린 반은 빈 명단으로 채운다 — 부르는 쪽이 "물어봤는데 없다"와 "안 물어봤다"를 가리지 않게
    for (const name of names) if (!rosters.has(name)) rosters.set(name, []);
    return { configured: true, rosters };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return {
      ...empty,
      error: timedOut
        ? "학생 관리 프로그램이 제때 응답하지 않았습니다(10초)."
        : "학생 관리 프로그램에 연결하지 못했습니다.",
    };
  }
}

/** 월말 안내문 담당 반 조회용. 학생 명단 없이 기준일의 반 현황을 서버 안에서만 읽는다. */
export async function fetchAssignmentBoard(date: string) {
  const key = process.env.STUDENT_API_KEY;
  if (!directoryConfigured() || !key) throw Error("학생카드 연동 설정이 필요합니다.");
  const res = await fetch(`${base()}/api/reports/classes?date=${encodeURIComponent(date)}`, {
    headers: { "x-api-key": key },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
    redirect: "error",
  });
  if (!res.ok) throw Error("학생카드 반 현황을 불러오지 못했습니다.");
  return res.json();
}

export interface ClassOption {
  className: string;
  /** 학생 관리 프로그램에 적힌 담임 이름 */
  teacher: string;
  /** 재원 인원 */
  count: number;
}

/**
 * 지금 운영 중인 반 목록 — 월말평가를 만들 때 담임이 고를 반.
 *
 * 실패해도 예외를 던지지 않는다. 반 목록이 없어도 시험은 만들 수 있어야 한다.
 * Student-Card v1.66.0 이상이 필요하다(docs/STUDENT_CARD_API.md).
 */
export async function fetchClassBoard(): Promise<{ classes: ClassOption[]; error?: string }> {
  if (!directoryConfigured()) {
    return { classes: [], error: "학생 관리 프로그램 연동(STUDENT_API_URL)이 설정되어 있지 않습니다." };
  }
  const headers: Record<string, string> = {};
  const key = process.env.STUDENT_API_KEY;
  if (key) headers["x-api-key"] = key;
  try {
    const res = await fetch(`${base()}/api/students/classes`, {
      headers,
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 403) {
      return { classes: [], error: "학생 관리 프로그램이 인증을 거부했습니다. STUDENT_API_KEY를 확인해 주세요." };
    }
    if (res.status === 404) {
      return { classes: [], error: "학생 관리 프로그램에 반 목록 API(/api/students/classes)가 아직 없습니다. Student-Card v1.66.0 이상이 필요합니다." };
    }
    if (!res.ok) return { classes: [], error: `반 목록을 불러오지 못했습니다(${res.status}).` };
    const data = (await res.json()) as { classes?: unknown };
    const list = Array.isArray(data.classes) ? data.classes : [];
    const classes: ClassOption[] = [];
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const c = raw as Record<string, unknown>;
      const className = String(c.className ?? c.class_name ?? "").trim();
      if (!className) continue;
      classes.push({
        className,
        teacher: String(c.teacher ?? "").trim(),
        count: Number(c.count ?? 0) || 0,
      });
    }
    return { classes };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return {
      classes: [],
      error: timedOut
        ? "학생 관리 프로그램이 제때 응답하지 않았습니다(10초)."
        : "학생 관리 프로그램에 연결하지 못했습니다.",
    };
  }
}

/**
 * 반 이름 → 담임 — 월말평가 '레벨 평균'이 "같은 담임의 반"을 가리는 데 쓴다.
 * 실패하면 빈 맵을 돌려주고, 부르는 쪽은 시험을 만든 사람으로 물러난다.
 */
export async function fetchClassTeacherMap(): Promise<Map<string, string>> {
  const { classes } = await fetchClassBoard();
  return new Map(classes.map((c) => [c.className, c.teacher]));
}

/** 설정 화면의 연결 확인용 — 상대 쪽이 살아 있는지만 본다 */
export async function pingDirectory(): Promise<{ ok: boolean; message: string }> {
  if (!directoryConfigured()) {
    return { ok: false, message: "STUDENT_API_URL이 설정되어 있지 않습니다." };
  }
  const result = await lookupStudents(["__ping__"]);
  if (result.error) return { ok: false, message: result.error };
  return { ok: true, message: `연결됨 — ${base()}` };
}
