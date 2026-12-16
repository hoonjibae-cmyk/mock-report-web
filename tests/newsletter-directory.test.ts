import test from 'node:test';
import assert from 'node:assert/strict';
import { assignedNewsletterClasses, newsletterBoardDate, newsletterScope } from '../lib/newsletter-directory';
import { applyNewsletterChanges, newsletterClassGroups } from '../lib/monthly-newsletter';

const teacher = '김신혜', other = '배승희';
const viewer = {id:'teacher-id', displayName:teacher, role:'user'} as const;
const date = '2027-01-01', month = '2027-01';
const person = {name:teacher, valid:true, from:'2026-11-06', to:''};
const row = (value:string, teacherValue=other) => ({
  value, teacherValue, active:1, excluded:false, supportTeachersReceived:true, supportTeachers:[person],
});
const home = ['미사중1 월수','M2 월금','M2 화목','예비중1 유클래스 월금','예비중1 유클래스 화목'];
const additional = ['M3B 수금 B','M3B 화목 B','M3S 수금 B','M3S 화목 B'];
const board = {baseDate:date, teachers:[
  {teacher, classes:home.map(n=>row(n,teacher))},
  {teacher:other, classes:additional.map(n=>row(n))},
]};

test('기준일은 한국의 오늘 또는 미래 대상 월의 첫날이다',()=>{
  const now = new Date('2026-12-15T15:00:00Z');
  assert.equal(newsletterBoardDate('2026-12',now),'2026-12-16');
  assert.equal(newsletterBoardDate('2026-11',now),'2026-12-16');
  assert.equal(newsletterBoardDate('2027-01',now),date);
});

test('담임 반과 담당 반을 구분하고 기존 담임 명의로만 저장한다',()=>{
  const allowed = assignedNewsletterClasses(board,date,month);
  const [own,shared] = newsletterClassGroups(allowed);
  assert.deepEqual(new Set(own.map(c=>c.className)),new Set(home));
  assert.deepEqual(new Set(shared.map(c=>c.className)),new Set(additional));
  assert.ok(shared.every(c=>c.teacher===other&&c.isSupport));
  assert.ok(own.every(c=>!c.isSupport));
  const input = {month,classes:additional,action:'save',content:{teacher,announcement:'안내',bestStudents:'',nextGoals:'',bestCriteria:'기준',schedule:'학사일정'}};
  const saved = applyNewsletterChanges({classes:{}},allowed,input,'now');
  assert.equal(saved.classes[additional[0]].draft.teacher,other);
  assert.equal(Object.keys(saved.classes).length,4);
  assert.throws(()=>applyNewsletterChanges(saved,allowed,{...input,classes:[home[0],additional[0]]},'later'),/같은 담임/);
  assert.throws(()=>applyNewsletterChanges(saved,allowed,{...input,classes:['관련 없는 반']},'later'),/담당 반/);
});

test('동명 반, 담당 미확인, 종료, 미시작, 비재원, 집계 제외 반에 추가 권한을 주지 않는다',()=>{
  const board = {baseDate:date,teachers:[{teacher:other,classes:[
    {...row('반 미지정'),value:null,teacherValue:null},row('  '),
    row('동명'),row('동명','다른 담임'),{...row('비재원'),active:0},{...row('집계 제외'),excluded:true},
    {...row('미확인'),supportTeachersReceived:false},{...row('다른 사람'),supportTeachers:[{...person,name:'다른 사람'}]},
    {...row('담당 종료'),supportTeachers:[{...person,to:'2026-12-31'}]},
    {...row('시작 전'),supportTeachers:[{...person,from:'2027-01-02'}]},
    {...row('무효'),supportTeachers:[{...person,valid:false}]},
    {...row('두 과목'),supportTeachers:[person,person]},
  ]}]};
  assert.deepEqual(assignedNewsletterClasses(board,date,month),[{className:'두 과목',teacher:other,isSupport:true}]);
  assert.deepEqual(assignedNewsletterClasses(board,date,'2026-10'),[]);
  assert.throws(()=>assignedNewsletterClasses(board,'2026-12-16',month));
});

test('같은 이름의 다른 계정, 타 교사, 관리자, 연동 장애의 범위와 저장 직전 담당 해제', async t=>{
  process.env.STUDENT_API_URL='https://card.invalid';
  process.env.STUDENT_API_KEY='test-only';
  process.env.SUPABASE_URL='https://mock.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY='test-only';
  let unavailable=false, revoked=false, lookups=0;
  t.mock.method(globalThis,'fetch',async (url:RequestInfo|URL, init?:RequestInit)=>{
    const u=new URL(url instanceof Request?url.url:url);
    if(u.host==='mock.invalid'){
      assert.equal(u.searchParams.get('hr_emp_no'),'eq.E082');
      assert.equal(u.searchParams.get('managed_by_hr'),'eq.true');
      assert.equal(u.searchParams.get('is_active'),'eq.true');
      return Response.json(u.searchParams.get('id')==='eq.teacher-id'?[{id:viewer.id}]:[]);
    }
    assert.equal(u.host,'card.invalid');
    assert.equal(new Headers(init?.headers).get('x-api-key'),'test-only');
    if(u.pathname==='/api/students/classes')return Response.json({classes:[
      {className:home[0],teacher,count:1},{className:additional[0],teacher:other,count:1},
    ]});
    assert.equal(u.pathname,'/api/reports/classes');
    lookups++;
    if(unavailable)return new Response(null,{status:503});
    return Response.json({...board, baseDate:u.searchParams.get('date'),teachers:revoked?board.teachers.slice(0,1):board.teachers});
  });
  const names=async(user:Parameters<typeof newsletterScope>[0])=>(await newsletterScope(user,month)).classes.map(c=>c.className);
  assert.deepEqual(await names({...viewer,id:'someone-else'}),[home[0]]);
  assert.deepEqual(await names({...viewer,displayName:other}),[additional[0]]);
  assert.equal((await names({...viewer,role:'admin'})).length,2);
  assert.equal(lookups,0);
  assert.equal((await names(viewer)).length,9);
  revoked=true;
  assert.equal((await names(viewer)).length,5);
  unavailable=true;
  const result=await newsletterScope(viewer,month);
  assert.deepEqual(result.classes.map(c=>c.className),[home[0]]);
  assert.ok(result.warning);
  assert.equal(lookups,3);
});
