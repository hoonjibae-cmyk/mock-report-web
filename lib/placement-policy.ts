import type {GenericReportData,AreaStat} from '@/lib/omr-report-types';

export const PREFERRED_SCHEDULES=['화목','월수금','미정','상관없음'] as const;
export type PreferredSchedule=(typeof PREFERRED_SCHEDULES)[number];
export function preferredSchedule(value:unknown):PreferredSchedule|null{return PREFERRED_SCHEDULES.includes(value as PreferredSchedule)?value as PreferredSchedule:null;}

/** 답안지 '재원 구분' 칸의 보기 — 판독기(omr/layout.py ENROLLMENT_LABELS)와 같은 순서 */
export const ENROLLMENTS = ["재원생", "신규생"] as const;
export type Enrollment = (typeof ENROLLMENTS)[number];
export function enrollmentOf(value: unknown): Enrollment | null {
  return ENROLLMENTS.includes(value as Enrollment) ? (value as Enrollment) : null;
}

/**
 * 신규생 답안지인가 — 수험번호 칸에 쓴 것이 수험번호가 아니라 전화번호 뒤 4자리다.
 * 표기가 없거나 못 읽은 답안지는 재원생으로 본다(수험번호로 찾는다).
 */
export function isNewStudentScan(scan: { enrollment?: string | null }): boolean {
  return enrollmentOf(scan.enrollment) === "신규생";
}

/**
 * 신규생 답안지의 수험번호 칸을 어떻게 읽을까.
 *   phone   4자리 — 전화번호 뒤 4자리(기본). 학생 관리 프로그램(아카)에 4자리 수험번호를
 *           만들어 둔 학생일 수도 있어 전화번호와 수험번호 양쪽으로 찾는다
 *   number  5자리 — 학생 관리 프로그램에 만들어 둔 수험번호(아카에 5자리로 넣은 예비 학생)
 *   null    그 밖 — 검수 화면에서 고쳐야 한다
 */
export function newcomerIdKind(studentId: string | null | undefined): "phone" | "number" | null {
  const digits = (studentId ?? "").trim();
  if (/^\d{4}$/.test(digits)) return "phone";
  if (/^\d{5}$/.test(digits)) return "number";
  return null;
}

/** 후보를 어떻게 찾았나 — 수험번호로, 전화번호 뒤 4자리로, 또는 양쪽 다 */
export type NewcomerVia = "number" | "phone" | "both";

/** 수험번호로 찾은 학생과 전화번호로 찾은 후보를 한 목록으로 — 같은 학생이 양쪽에서 나오면 'both' */
export function mergeNewcomerCandidates<T extends { reportKey: string }>(
  byNumber: T | undefined | null,
  byPhone: readonly T[],
): Array<T & { via: NewcomerVia }> {
  const out: Array<T & { via: NewcomerVia }> = [];
  if (byNumber) out.push({ ...byNumber, via: "number" });
  for (const candidate of byPhone) {
    const seen = out.find((entry) => entry.reportKey === candidate.reportKey);
    if (seen) {
      if (seen.via === "number") seen.via = "both";
      continue;
    }
    out.push({ ...candidate, via: "phone" });
  }
  return out;
}

/**
 * 사람이 고르지 않아도 되는 후보 — 하나뿐이고, 전화번호로 찾았거나(응시반 안에서 찾은 것) 양쪽에서
 * 같은 학생이 나왔거나, 수험번호로만 찾았다면 학생 관리 프로그램에 정규 등록이 아닌 응시생으로 있는
 * 학생. 수험번호만 같은 재원생은 번호가 겹친 다른 학생일 수 있어 자동으로 맞추지 않는다 —
 * 성적표가 엉뚱한 학부모에게 가는 사고는 되돌리기 어렵다.
 */
export function autoMatchCandidate<T extends { via: NewcomerVia; regularEnrolled?: boolean | null }>(
  list: readonly T[],
): T | null {
  if (list.length !== 1) return null;
  const only = list[0];
  if (only.via !== "number") return only;
  return only.regularEnrolled === false ? only : null;
}
export type RegistryPlacementStudent={status:string;regularEnrolled?:boolean;examOnly?:boolean;grade?:string};
export function notificationDecision(student:RegistryPlacementStudent|undefined):'send'|'skip'|'hold'{
  if(!student||typeof student.regularEnrolled!=='boolean')return 'hold';
  if(student.status!=='재원')return 'skip';
  return student.regularEnrolled?'skip':'send';
}
/**
 * 반배정 요청의 학년 **목록** — 겨울 반배치고사는 초5(예비 초6)부터 본다. 초3처럼 어쩌다 한 번 오는
 * 학년은 목록에 두지 않고 '직접 입력'으로 적는다(placementGrade 는 초1~고3 을 모두 받는다).
 */
export const PLACEMENT_GRADES=['초5','초6','중1','중2','중3','고1','고2','고3'] as const;
/** 목록에 있는 학년인가 — 아니면 화면이 '직접 입력' 칸으로 보여 준다 */
export function listedPlacementGrade(grade:string):boolean{return (PLACEMENT_GRADES as readonly string[]).includes(grade.trim());}
/** 직접 입력 칸의 안내 — placementGrade 가 받는 범위 */
export const PLACEMENT_GRADE_HINT='초1~초6 · 중1~중3 · 고1~고3 중 하나로 적어 주세요 (예: 초3)';
/** 학년 표기를 '초3'·'중1' 꼴로 — 못 알아보면 빈 문자열. '예비 초6'·'초등 3'(학교급 따로)도 받는다 */
export function placementGrade(grade:string,schoolLevel=''):string{
  const full=grade.normalize('NFKC').match(/초[1-6]|중[123]|고[123]/)?.[0];if(full)return full;
  const prefix=schoolLevel.startsWith('초')?'초':schoolLevel.startsWith('중')?'중':schoolLevel.startsWith('고')?'고':'';
  const result=`${prefix}${grade.trim()}`;return /^(초[1-6]|중[123]|고[123])$/.test(result)?result:'';
}
const round=(n:number)=>Math.round(n*10)/10;
// 평균의 분모는 같은 시험을 본, 현재 배정 반 명단에 남아 있는 학생만이다.
export function applyAssignedClass(report:GenericReportData,peers:GenericReportData[],className:string):GenericReportData{
  const unique=new Map<string,GenericReportData>();
  for(const p of peers)if(p.examId===report.examId&&Number.isFinite(p.score.raw)&&!unique.has(p.student.key))unique.set(p.student.key,p);
  unique.set(report.student.key,report);const list=[...unique.values()],scores=list.map(p=>p.score.raw),mean=scores.reduce((a,b)=>a+b,0)/scores.length;
  const stdev=Math.sqrt(scores.reduce((sum,n)=>sum+(n-mean)**2,0)/scores.length),rank=1+scores.filter(n=>n>report.score.raw).length;
  const stats=(items:AreaStat[],key:'areas'|'contents')=>items.map(stat=>{
    const comparable=list.map(p=>p[key]?.find(a=>a.area===stat.area&&a.possible===stat.possible)).filter((a):a is AreaStat=>!!a&&Number.isFinite(a.earned));
    const earned=comparable.reduce((sum,a)=>sum+a.earned,0)/(comparable.length||1);
    return {...stat,cohortEarned:round(earned),cohortRate:stat.possible?round(earned/stat.possible*100):0};
  });
  const standardScore=stdev?round(20*(report.score.raw-mean)/stdev+100):100;
  const items=report.items.map(item=>{
    const comparable=list.flatMap(p=>p.items.filter(i=>i.no===item.no&&!i.absent&&i.point===item.point));
    const rate=comparable.length?round(comparable.reduce((sum,i)=>sum+(i.essay?(i.point?i.earned/i.point:0):Number(i.correct)),0)/comparable.length*100):0;
    return {...item,correctRate:rate,difficulty:item.difficultySpecified?item.difficulty:rate>=80?'쉬움' as const:rate>=50?'보통' as const:'어려움' as const};
  });
  // 지난 회차도 현재 배정 반 응시자들의 실제 점수로 비교한다. 전체 학년 평균을 반 평균으로 표시하지 않는다.
  const growth=report.growth.flatMap(point=>{
    if(point.examId===report.examId)return [{...point,mean:round(mean),standardScore}];
    const values=list.flatMap(p=>p.growth.filter(g=>g.examId===point.examId&&Number.isFinite(g.raw)).slice(0,1).map(g=>g.raw));
    if(!values.length)return [];
    const avg=values.reduce((sum,n)=>sum+n,0)/values.length,sd=Math.sqrt(values.reduce((sum,n)=>sum+(n-avg)**2,0)/values.length);
    return [{...point,mean:round(avg),standardScore:sd?round(20*(point.raw-avg)/sd+100):100}];
  });
  return {...report,student:{...report.student,className},cohort:{count:scores.length,mean:round(mean),stdev:round(stdev),max:Math.max(...scores),min:Math.min(...scores)},standardScore,rank,topPercent:round(rank/scores.length*100),areas:stats(report.areas,'areas'),contents:stats(report.contents??[],'contents'),items,weakItems:items.filter(i=>!i.absent&&!i.correct).sort((a,b)=>a.correctRate-b.correctRate).map(i=>i.no),growth};
}

/** Counselling reports include assigned and waiting students without duplicate seats. */
export function reportClassMembers(state:{memberships:Array<{studentId:string;classId:string;excluded?:boolean}>;waitlist?:Array<{studentId:string;classId:string}>}):Array<{studentId:string;classId:string;excluded?:boolean}>{
  return [...state.memberships.filter(m=>!m.excluded),...(state.waitlist??[])];
}
