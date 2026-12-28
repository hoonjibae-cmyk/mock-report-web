import {assignedClasses} from './report-handoff-store';
import { fetchClassBoard, fetchAssignmentBoard } from '@/lib/student-directory';
import { newsletterClasses, type NewsletterClass } from '@/lib/monthly-newsletter';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { CurrentUser } from '@/lib/auth';

type Viewer = Pick<CurrentUser, 'id' | 'role' | 'displayName'>;
type Scope = { classes: NewsletterClass[]; warning?: string };

// 담당 반 추가는 월말 안내문 전용이다. 로그인한 인사 연동 계정과 실제 담당 배정을 모두 확인한다.
const supportTeacher = { employee: 'E082', name: '김신혜' };
async function hasSupportAccess(user: Viewer) {
  if (!user.id || user.role !== 'user' || user.displayName.trim() !== supportTeacher.name) return false;
  const { data, error } = await getSupabaseAdmin().from('app_users')
    .select('id').eq('id', user.id).eq('is_active', true).eq('managed_by_hr', true)
    .eq('hr_emp_no', supportTeacher.employee).eq('display_name', supportTeacher.name).maybeSingle();
  if (error) throw Error('담당 교사 계정을 확인하지 못했습니다.');
  return !!data;
}

export function newsletterBoardDate(month: string, now = new Date()) {
  const today = new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
  // 다음 달 안내문을 미리 작성할 때 개강 예정인 반도 반영한다. 과거 배정으로 권한을 되살리지 않는다.
  return month > today.slice(0, 7) ? month + '-01' : today;
}

type Board = {
  baseDate?: string;
  teachers?: Array<{ teacher: string; classes: Array<{
    value: string | null; teacherValue: string | null; active: number; excluded: boolean;
    supportTeachersReceived: boolean;
    supportTeachers: Array<{ name: string; valid: boolean; from: string; to: string }>;
  }> }>;
};

export function assignedNewsletterClasses(board: Board, date: string, month: string): NewsletterClass[] {
  if (board?.baseDate !== date || !Array.isArray(board.teachers)) throw Error('반 현황을 확인해 주세요.');
  const rows = board.teachers.flatMap(group => group.classes
    .filter(c => c.active > 0 && typeof c.value === 'string' && c.value.trim())
    .map(c => ({ ...c, value: c.value!.trim() })));
  // 월말 안내문의 저장 키는 반 이름이다. 동명 반의 권한을 합치지 않는다.
  const seen = new Set<string>(), duplicates = new Set<string>();
  for (const row of rows) {
    const name = row.value;
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
  }
  const own: NewsletterClass[] = [], support: NewsletterClass[] = [];
  for (const c of rows) {
    const className = c.value, teacher = c.teacherValue?.trim();
    if (!teacher || duplicates.has(className)) continue;
    if (teacher === supportTeacher.name) {
      own.push({ className, teacher });
    } else if (c.excluded === false && c.supportTeachersReceived === true && c.supportTeachers?.some(t =>
      t.name === supportTeacher.name && t.valid === true &&
      (!t.from || (t.from <= date && t.from.slice(0, 7) <= month)) && (!t.to || t.to >= date)
    )) {
      support.push({ className, teacher, isSupport: true });
    }
  }
  const byName = (a: NewsletterClass, b: NewsletterClass) => a.className.localeCompare(b.className, 'ko');
  return [...own.sort(byName), ...support.sort(byName)];
}

async function regularScope(user: Viewer, month: string): Promise<Scope> {
  let warning: string | undefined;
  try {
    if (await hasSupportAccess(user)) {
      const date = newsletterBoardDate(month);
      const board = await fetchAssignmentBoard(date);
      return { classes: assignedNewsletterClasses(board, date, month) };
    }
  } catch {
    // 보조 연동 장애 시 기본 담임 반만 허용한다. 저장 시에도 같은 기준으로 다시 조회한다.
    warning = '담당 반을 확인하지 못해 현재 담임 반만 표시합니다. 잠시 후 다시 불러와 주세요.';
  }
  const board = await fetchClassBoard();
  if (board.error) throw Error('현재 담당 반을 확인하지 못했습니다. 잠시 후 다시 불러와 주세요.');
  return { classes: newsletterClasses(user.displayName, user.role === 'admin', board.classes), warning };
}

export async function newsletterScope(user:Viewer, month:string):Promise<Scope>{
  const assigned=await assignedClasses(user.id,month);
  if(!assigned.length) return regularScope(user,month);
  let base:Scope;
  try {base=await regularScope(user,month);}
  catch {base={classes:[],warning:"현재 반 조회에 실패해 인계받은 반만 표시합니다."};}
  const classes=base.classes.filter(c=>!assigned.includes(c.className));
  for(const className of assigned) classes.push({className,teacher:user.displayName,isSupport:true});
  return {...base,classes};
}
