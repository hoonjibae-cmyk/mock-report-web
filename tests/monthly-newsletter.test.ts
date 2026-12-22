import test from 'node:test';import assert from 'node:assert/strict';
import {examNewsletterExcluded,classNewsletterMissing,previousAwardCriteria,monthKey,nextMonth,newsletterClasses,newsletterKey,validateNewsletter,selectPublishedNewsletter,newsletterPrintSections,newsletterSections,applyNewsletterChanges,newsletterMissing,type MonthlyNewsletter} from '../lib/monthly-newsletter';
import {planA4Report} from '../lib/a4-report-plan';
import type {GenericReportData} from '../lib/omr-report-types';
const content={announcement:'학부모님께 안내드립니다.',bestStudents:'김예시 학생 · 축하합니다.',nextGoals:'문법 적용 연습',bestCriteria:'풀이 근거를 꼼꼼하게 표시한 학생',schedule:'12월 24~27일 겨울방학\n12월 28일 겨울학기 개강'};
const notice=validateNewsletter(content,'2026-11','홍경지');
test('calendar month and next-month labels handle Korean midnight and the year rollover',()=>{
 assert.equal(monthKey('2026-11-30'),'2026-11');assert.equal(monthKey('2026-11-30T15:00:00Z'),'2026-12');assert.equal(nextMonth('2026-12'),'2027-01');
 assert.equal(monthKey('2026-13'),null);assert.throws(()=>newsletterKey('not-a-month'));
 assert.equal(newsletterSections(notice).find(s=>s.key==='bestCriteria')?.title,'12월 BEST 학생 선발 기준');
});
test('teachers can target only their own classes; no-match and empty-directory cases do not fall back to everybody',()=>{
 const board=[{className:'M3A',teacher:'홍 경지'},{className:'M3B',teacher:'홍경지'},{className:'M5',teacher:'다른담임'}];
 assert.deepEqual(newsletterClasses('홍경지',false,board).map(c=>c.className),['M3A','M3B']);
 assert.deepEqual(newsletterClasses('없는이름',false,board),[]);assert.deepEqual(newsletterClasses('',false,board),[]);assert.equal(newsletterClasses('관리자',true,board).length,3);
});
test('only the published notice for the exact month and class appears; editing drafts never replaces it',()=>{
 const store={classes:{M3A:{draft:{...notice,bestStudents:'미공개 학생'},published:notice,updatedAt:'now'},M3B:{draft:notice,published:null,updatedAt:'now'}}};
 assert.equal(selectPublishedNewsletter(store,'2026-11','M3A','monthly')?.bestStudents,'미공개 학생');
 assert.equal(selectPublishedNewsletter(store,'2026-11','M3B','monthly')?.bestStudents,content.bestStudents);assert.equal(selectPublishedNewsletter(store,'2026-12','M3A','monthly'),null);
 assert.equal(selectPublishedNewsletter(store,'2026-11','M3A','placement'),null);assert.equal(selectPublishedNewsletter(store,'2026-11','','monthly'),null);
});
test('bulk saves are all-or-nothing, preserve other classes, and keep BEST names scoped to each class',()=>{
 const allowed=[{className:'M3A',teacher:'홍경지'},{className:'M3B',teacher:'홍경지'}],input={month:'2026-11',classes:['M3A','M3B'],action:'publish',content,bestStudents:{M3A:'학생A',M3B:'학생B'}};
 const saved=applyNewsletterChanges({classes:{}},allowed,input,'now');
 assert.equal(saved.classes.M3A.published?.bestStudents,content.bestStudents);assert.equal(saved.classes.M3B.published?.bestStudents,content.bestStudents);
 const draft=applyNewsletterChanges(saved,allowed,{...input,classes:['M3A'],action:'save',content:{...content,announcement:'다시 쓴 초안'}},'later');
 assert.equal(draft.classes.M3A.published?.announcement,'다시 쓴 초안');assert.equal(draft.classes.M3B,saved.classes.M3B);
 assert.throws(()=>applyNewsletterChanges(saved,allowed,{...input,classes:['M3A','다른반']},'later'));
 assert.equal(saved.classes.M3A.draft.announcement,content.announcement);
 const removed=applyNewsletterChanges(draft,allowed,{...input,classes:['M3A'],action:'unpublish'},'later');
 assert.equal(removed.classes.M3A.published,null);assert.equal(removed.classes.M3A.draft.announcement,'다시 쓴 초안');assert.equal(removed.classes.M3B.published?.bestStudents,content.bestStudents);
});
test('input is bounded, empty sections are omitted and long notices are split without losing their contents',()=>{
 assert.throws(()=>validateNewsletter({...content,announcement:'x'.repeat(3001)},'2026-11','담임'));
 const long:MonthlyNewsletter={...notice,announcement:'학'.repeat(3000),bestStudents:'',schedule:Array.from({length:45},(_,i)=>`일정 ${i}`).join('\n')};
 const parts=newsletterPrintSections(long);assert.ok(parts.length>5);assert.ok(parts.every(s=>s.text.length<750));
 assert.equal(parts.filter(p=>p.key==='announcement').map(p=>p.text.replaceAll('\n','')).join(''),'학'.repeat(3000));
 assert.equal(parts.find(p=>p.key==='bestStudents')?.text,'-');assert.equal(parts.filter(p=>p.key==='schedule').map(p=>p.text).join('\n'),long.schedule);
});
test('A4 planning includes every published newsletter section and never puts it on other exam types',()=>{
 const report={examType:'monthly',growth:[],cohort:{},score:{},items:[],areas:[],contents:[]} as unknown as GenericReportData;
 const comments={overview:null,personal:null,keywords:[],monthlyNotice:notice};
 const plan=planA4Report(report,comments),keys=plan.pages.flat();assert.equal(keys.filter(k=>k.startsWith('newsletter-')).length,newsletterPrintSections(notice).length);
 assert.equal(planA4Report({...report,examType:'saturday'},comments).pages.flat().some(k=>k.startsWith('newsletter-')),false);
});

// 선택 항목과 담임 시상은 공개 결과를 기준으로 검증한다.
test('optional sections and teacher awards retain publication rules',()=>{
 const allowed=[{className:'A',teacher:'담임'},{className:'B',teacher:'담임'}];
 const previous={classes:{Old:{draft:notice,published:{...notice,teacher:'담임',bestCriteria:'지난달 기준'},updatedAt:'2026-10-31'}}};
 const input={month:'2026-11',classes:['A','B'],action:'publish',content:{...content,bestStudents:'학생1\n학생2',announcementEnabled:false,nextGoalsEnabled:false}};
 const saved=applyNewsletterChanges({classes:{}},allowed,input,'now',previous);
 assert.equal(saved.classes.A.published?.awardCriteria,'지난달 기준');
 assert.equal(saved.classes.B.published?.bestStudents,'학생1\n학생2');
 const sections=newsletterSections(saved.classes.A.published!);
 assert.equal(sections.some(s=>s.key==='announcement'||s.key==='nextGoals'),false);
 assert.match(sections.find(s=>s.key==='bestStudents')!.text,/지난달 기준/);
 assert.throws(()=>applyNewsletterChanges(saved,allowed,{...input,content:{...input.content,announcement:'',announcementEnabled:true}},'later'));
 assert.throws(()=>applyNewsletterChanges(saved,allowed,{...input,content:{...input.content,bestStudents:'1\n2\n3'}},'later'));
 const missing=applyNewsletterChanges(saved,allowed,{...input,content:{...input.content,bestStudents:''}},'later');
 assert.equal(newsletterSections(missing.classes.A.published!).find(s=>s.key==='bestStudents')?.text,'-');
});

test('required fields warn before progression, while optional awards may be empty',()=>{
 assert.deepEqual(newsletterMissing({...notice,bestStudents:''}),[]);
 assert.deepEqual(newsletterMissing({...notice,bestCriteria:' ',schedule:''}),['다음 달 BEST 학생 선발 기준','다음 달 학사일정']);
 assert.deepEqual(newsletterMissing({...notice,announcementEnabled:true,announcement:''}),['담임 안내사항']);
 assert.deepEqual(newsletterMissing({...notice,announcementEnabled:false,announcement:''}),[]);
 assert.deepEqual(newsletterMissing(null),['월말 안내문 작성']);
});

test('monthly opt-out keeps class drafts, skips only selected checks and is reversible',()=>{
 const allowed=['A','B','C'].map(className=>({className,teacher:'T'}));
 const base={month:'2026-11',classes:['A'],action:'save',content};
 const before=applyNewsletterChanges({classes:{}},allowed,base,'1');
 const off=applyNewsletterChanges(before,allowed,{...base,classes:['A','B'],content:{enabled:false}},'2');
 for(const name of ['A','B']){
  assert.deepEqual(classNewsletterMissing(off,base.month,name),[]);
  assert.equal(selectPublishedNewsletter(off,base.month,name,'monthly'),null);
  assert.deepEqual(newsletterPrintSections(off.classes[name].draft),[]);
 }
 assert.equal(off.classes.A.draft.schedule,content.schedule);
 assert.equal(off.classes.B.draft.schedule,'');
 assert.equal(previousAwardCriteria(off,'T'),'');
 assert.deepEqual(classNewsletterMissing(off,base.month,'C'),['월말 안내문 작성']);
 assert.deepEqual(classNewsletterMissing(off,'2026-12','A'),['월말 안내문 작성']);
 const on=applyNewsletterChanges(off,allowed,base,'3');
 assert.ok(selectPublishedNewsletter(on,base.month,'A','monthly'));
 assert.throws(()=>applyNewsletterChanges(off,allowed,{...base,classes:['D'],content:{enabled:false}},'4'));
});
test('next-month fields are independent and excluded in print and web',()=>{
 const award=validateNewsletter({...content,bestCriteriaEnabled:false,scheduleEnabled:false},notice.month,'T');
 assert.deepEqual(newsletterMissing({...award,bestCriteria:'',schedule:''}),[]);
 assert.deepEqual(newsletterMissing({...award,scheduleEnabled:true,schedule:''}),['다음 달 학사일정']);
 for(const sections of [newsletterSections(award),newsletterPrintSections(award)]){
  assert.ok(sections.some(s=>s.key==='bestStudents'));
  assert.ok(!sections.some(s=>s.key==='schedule'||s.key==='bestCriteria'));
 }
 assert.throws(()=>validateNewsletter({...content,enabled:'false'},notice.month,'T'));
});

test('only an explicit opt-out covering every exam class suppresses student class checks',()=>{
 const off={draft:{...notice,enabled:false},published:null,updatedAt:'now'};
 const store={classes:{A:off,B:off,C:{...off,draft:notice}}};
 assert.equal(examNewsletterExcluded(store,notice.month,['A']),true);
 assert.equal(examNewsletterExcluded(store,notice.month,['A','B']),true);
 for(const names of [[],[''],['A','C'],['A','unknown']]){
  assert.equal(examNewsletterExcluded(store,notice.month,names),false);
 }
 assert.equal(examNewsletterExcluded(store,'2026-12',['A']),false);
});
