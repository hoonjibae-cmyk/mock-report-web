// 범용(C 계열) OMR 성적표 데이터 스키마 — student_reports.report_data에 저장
// 기존 국영수 성적표(schemaVersion 1)와 family 필드로 구분한다.

import type { MarkValue } from "@/lib/omr-answers";
import type { ExamType } from "@/lib/omr-types";

/**
 * 문항 난이도.
 *
 * 출제자가 지정한 값을 우선 쓰고, 지정이 없으면 집단 정답률로 자동 분류한다.
 * 둘은 다른 것을 말한다 — 지정 난이도는 '이 문항을 어느 수준으로 냈는가'이고,
 * 자동 난이도는 '실제로 얼마나 맞혔는가'다. 쉽게 낸 문항을 반이 많이 틀렸다면
 * 그 자체가 지도에 필요한 정보라, 지정값이 있으면 덮어쓰지 않는다.
 */
export type Difficulty = "쉬움" | "보통" | "어려움";

export interface GenericItemResult {
  no: number;
  /** 서술형(주관식) 문항 여부 — 손채점 점수를 사용 */
  essay: boolean;
  /** 정답 — 숫자면 보기 하나, 배열이면 '모두 고르기' 문항. 서술형은 null */
  answer: MarkValue;
  /** 학생 표기 — 숫자/배열/미표기(null). 서술형은 null */
  marked: MarkValue;
  correct: boolean;
  /** 이 문항에서 받은 점수 */
  earned: number;
  point: number;
  /** 듣기 미응시 — 이 문항은 채점하지 않았다(맞음·틀림·무응답 어느 것도 아님) */
  absent?: boolean;
  /** 응시 집단 정답률(%) — 서술형은 평균 득점률 */
  correctRate: number;
  difficulty: Difficulty;
  /** 난이도를 출제자가 직접 지정했는가(false면 정답률에서 도출한 값) */
  difficultySpecified: boolean;
  /** 분석영역 — 듣기·문법·독해 같은 큰 갈래(미지정 시 null) */
  area: string | null;
  /** 내용 — 빈칸추론·어법성 판단 같은 세부 유형(미지정 시 null) */
  content: string | null;
  /** 국영수 모의고사 기준 자료가 있을 때만 채워지는 분류 */
  classification?: {
    behavior: string;
    area: string;
    content: string;
    detail: string;
    difficulty: string;
    gradeLevel: string;
  };
}

/** 국영수 모의고사 전국 비교 (기준 자료를 올린 경우에만) */
export interface NationalComparison {
  subjectLabel: string;
  /** 전국 등급(1~9) */
  grade: number;
  /** 전국 상위 추정 % — 공개 등급컷 구간을 선형 보간한 참고값 */
  topPercent: number;
  /** 전국 평균 원점수(자료에 없으면 null) */
  average: number | null;
  /** 이 학생 원점수 − 전국 평균 */
  diffFromAverage: number | null;
  note: string;
}

/**
 * 갈래별 성취 — 학생 성취율과 집단 평균 성취율 비교.
 *
 * 분석영역(대분류)과 내용(세부 유형) 두 계층에 같은 모양으로 쓴다.
 */
export interface AreaStat {
  area: string;
  earned: number;
  possible: number;
  /** 학생 성취율(%) = 득점/배점 */
  rate: number;
  /** 응시 집단 평균 성취율(%) = 평균득점/배점 */
  cohortRate: number;
  /** 응시 집단 평균 득점(원점수) — 성취율만으론 감이 안 오므로 함께 싣는다 */
  cohortEarned: number;
  /** 듣기 미응시 — 이 영역 점수는 본 학생들의 평균값을 그대로 적용한 것 */
  estimated?: boolean;
}

export interface GrowthPoint {
  examId: string;
  title: string;
  /** YYYY-MM-DD */
  date: string;
  standardScore: number;
  raw: number;
  mean: number;
}

/**
 * 성장 추이에 싣는 회차 수(이번 시험 포함).
 *
 * 시험이 쌓일수록 가로축이 촘촘해져 정작 최근 흐름이 안 보인다. 학부모가
 * 궁금한 것은 "지난 몇 달 사이 올랐나"이지 1년 전과의 비교가 아니다.
 * 월말평가 기준 한 학기(6회)면 흐름이 보이고, 막대 여섯 개는 아직 읽힌다.
 */
export const GROWTH_LIMIT = 6;

/**
 * 이전 회차 + 이번 회차를 합쳐 최근 것만 남긴다.
 *
 * '최근 3개월'이 아니라 **성적표가 남아 있는 최근 3회차**다. 두 달 쉬었다
 * 본 학생에게 달력으로 잘라 빈 그래프를 보여주는 것보다, 있는 기록 셋을
 * 보여주는 편이 맞다.
 *
 * 이번 회차는 응시일이 앞당겨 적혀 있더라도 언제나 들어간다 — 지금 만드는
 * 성적표의 점수가 제 그래프에서 빠지면 읽는 사람이 먼저 의심한다.
 */
export function recentGrowth(
  previous: readonly GrowthPoint[],
  current: GrowthPoint,
  limit: number = GROWTH_LIMIT,
): GrowthPoint[] {
  if (limit <= 0) return [];
  const byDate = (a: GrowthPoint, b: GrowthPoint) => a.date.localeCompare(b.date);
  if (limit === 1) return [current];

  const seen = new Set<string>([current.examId]);
  const prior: GrowthPoint[] = [];
  // 같은 시험이 두 번 들어오면 한 회차가 두 칸을 차지해 흐름이 왜곡된다.
  for (const point of [...previous].sort(byDate)) {
    if (seen.has(point.examId)) continue;
    seen.add(point.examId);
    prior.push(point);
  }
  return [...prior.slice(-(limit - 1)), current].sort(byDate);
}

export interface GenericReportData {
  /** Current placement configuration, injected when opening an assigned report. */
  placementLevelGuide?: import('./placement-level-guide').PlacementLevelGuide;
  schemaVersion: 2;
  family: "C_generic";
  examId: string;
  examType: ExamType;
  examTypeLabel: string;
  examTitle: string;
  examDate: string | null;
  /** 성적 산출에 사용한 답안지의 업로드 기록. 재산출일·시험 예정일과 구분한다. */
  sourceScan?: { id: string; uploadedAt: string };
  academy: string;
  student: {
    /** 시험 응시 당시 재원 구분. 등록 이후에도 신입생 성적표 설명을 유지한다. */
    enrollment?: '신규생' | '재원생' | null;
    /** 수험번호(student_key) */
    key: string;
    name: string;
    school: string;
    /** 반 이름 — 성적표 머리에 찍는다(v1.37.0 이후 성적표에만 있다) */
    className?: string;
  };
  score: {
    /** 100점 만점 환산 원점수(객관식+서술형) */
    raw: number;
    /** 객관식 득점 */
    objectiveRaw: number;
    /** 서술형 득점 */
    essayRaw: number;
    max: number;
    correctCount: number;
    wrongCount: number;
    blankCount: number;
    totalQuestions: number;
  };
  cohort: {
    count: number;
    mean: number;
    stdev: number;
    max: number;
    min: number;
  };
  /**
   * 비교 집단이 무엇인지(월말평가, v1.52.0) — 'class' 이 시험을 치른 반 / 'level'
   * 같은 레벨·같은 달·같은 담임의 다른 반까지. 없으면 그 시험의 응시생 전체(예전 성적표).
   */
  cohortScope?: "class" | "level";
  /** 평균 칸의 이름 — '반 평균' · '레벨 평균'. 없으면 화면이 유형에 맞춰 정한다 */
  cohortLabel?: string;
  /** 비교 집단 설명 한 줄 — 예: "같은 레벨(M4) 2개 반 · M4 화목 R, M4 월수 S" */
  cohortNote?: string;
  /** 20 × (원점수 − 평균) ÷ 표준편차 + 100 */
  standardScore: number;
  rank: number;
  /** 상위 % (석차 기준) */
  topPercent: number;
  /** 등급컷이 설정된 경우에만 */
  grade: number | null;
  items: GenericItemResult[];
  /** 분석영역(대분류)별 성취 — 미설정 시 빈 배열 */
  areas: AreaStat[];
  /** 내용(세부 유형)별 성취 — 미설정 시 빈 배열 */
  contents?: AreaStat[];
  /** 학생이 틀렸고 집단 정답률도 낮은 문항 번호(오답 우선 복습) */
  weakItems: number[];
  /** 같은 유형 시험의 표준점수 추이(이번 시험 포함, 날짜순) */
  growth: GrowthPoint[];
  /** 서술형 문항 수(손채점 별도 안내) */
  essayCount: number;
  /**
   * 듣기 미응시(토요모의고사 개별 응시) — 듣기 점수는 듣기를 본 학생들의 평균을
   * 적용했다. mean 이 적용된 점수, possible 이 듣기 배점 합, count 가 듣기 문항 수.
   */
  listeningAbsent?: { mean: number; possible: number; count: number } | null;
  /**
   * 응시생 학년 범위 — 성적표를 만드는 시점의 응시생 학교 칸("은가람중 2")에서
   * 읽은 가장 낮은 학년과 가장 높은 학년("중1"·"고1"). 토요모의고사 성적표에
   * "중1부터 고1까지 응시한 시험으로 다소 평균이 낮을 수 있습니다"를 적는 데 쓴다.
   * 학년을 하나도 못 읽었으면 null(v1.47.0 이전 성적표에는 없다).
   */
  cohortGrades?: { min: string; max: string; count: number } | null;
  /** 국영수 모의고사에서 시험 기반 정보를 올린 경우의 전국 비교 */
  national?: NationalComparison | null;
  /** 분류 기준별 성취(행동영역·대영역·난이도·학년수준) */
  classificationStats?: Array<{ kind: string; label: string; rows: AreaStat[] }>;
  /** Phase B에서 채움 */
  teacherComment: { text: string } | null;
  /** 성적표를 만든 시스템 버전 */
  appVersion?: string;
  generatedAt: string;
}

export function isGenericReport(data: unknown): data is GenericReportData {
  return (
    typeof data === "object" &&
    data !== null &&
    (data as { family?: string }).family === "C_generic"
  );
}
