import test from 'node:test';
import assert from 'node:assert/strict';
import {placementConsultations,consultationCutoff} from '../lib/placement-consultations';
const now=Date.parse('2026-11-30T07:00:00Z');
const note=(id:string,createdAt='2026-11-15T01:00:00Z',content='입학 상담 내용')=>({id,studentId:'42',createdAt,content,author:'담당 직원'});
const state=(notes:any[])=>({students:[{reportId:'r',studentCardId:'42',notes:'일반 상담은 포함 금지',admissionConsultations:notes}]});
test('최근 한 달 입학상담만 최신순으로 표시하고 다른 학생·분류·과거·미래·중복 기록은 제외한다',()=>{
 const result=placementConsultations(state([note('old','2026-10-29T07:00:00Z'),note('boundary','2026-10-30T07:00:00Z'),note('new'),note('new'),{...note('other'),studentId:'99'},{...note('category'),category:'정기상담'},note('future','2026-12-01T00:00:00Z'),note('invalid','bad')]),'r','학생',now);
 assert.match(result.inline,/담당 직원/);assert.match(result.inline,/2026-11-15 10:00/);assert.equal(result.allComments?.length,2);assert.ok(result.inline.indexOf('2026-11-15')<result.inline.indexOf('2026-10-30'));assert.doesNotMatch(result.inline,/일반 상담/);
});
test('학생 번호가 없거나 성적표 연결이 모호하면 이름으로 추측하지 않고 제외한다',()=>{
 assert.equal(placementConsultations({students:[{reportId:'r',admissionConsultations:[note('1')]}]},'r','학생',now).inline,'');
 const s=state([note('1')]);s.students.push({...s.students[0]});assert.equal(placementConsultations(s,'r','학생',now).inline,'');
 assert.match(placementConsultations({students:[{reportId:'r',cardNo:'sc42',admissionConsultations:[note('1')]}]},'r','학생',now).inline,/입학상담/);
});
test('긴 원문은 잘리지 않는 댓글로 나누고 짧은 본문은 Slack 멘션을 무력화한다',()=>{
 const content='가'.repeat(5100),result=placementConsultations(state([note('1',undefined,content)]),'r','학생',now);
 assert.equal(result.comments.length,3);assert.ok(result.comments.every(t=>t.length<=2400));assert.ok(result.comments.join('').endsWith(content));
 assert.match(placementConsultations(state([note('1',undefined,'<!channel> &')]),'r','학생',now).inline,/&lt;!channel&gt; &amp;/);
});
test('달 길이와 윤년을 고려하여 한국시간 기준 한 달 경계를 계산한다',()=>{
 assert.equal(new Date(consultationCutoff(Date.parse('2028-03-31T00:00:00+09:00'))).toISOString(),'2028-02-28T15:00:00.000Z');
});
