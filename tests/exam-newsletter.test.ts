import test from 'node:test';
import assert from 'node:assert/strict';
import {examNoticeClass,originalNoticeClasses,applyNewsletterChanges,classNewsletterMissing,selectPublishedNewsletter,examNewsletterExcluded} from '../lib/monthly-newsletter';

const month='2026-12';
const user={role:'user',username:'author',displayName:'담임'};
const exam={id:'exam',created_by_name:'담임',created_by_username:'author',class_names:['A'],exam_date:'2026-12-22',created_at:'2026-12-15'};
const empty={classes:{}};
const scope=originalNoticeClasses([exam],month,user,empty,new Set(),()=>false);
test('지난 시험의 반은 해당 월과 작성자만, 인계 및 다른 담당 반 제외',()=>{
 assert.deepEqual(scope.map(c=>c.className),['A']);
 for(const classes of [
  originalNoticeClasses([exam],'2027-01',user,empty,new Set(),()=>false),
  originalNoticeClasses([exam],month,{...user,username:'other'},empty,new Set(),()=>false),
  originalNoticeClasses([exam],month,user,empty,new Set(['A']),()=>false),
  originalNoticeClasses([exam],month,user,empty,new Set(),()=>true),
  originalNoticeClasses([exam,{...exam,created_by_username:'other'}],month,user,empty,new Set(),()=>false)
 ]) assert.equal(classes.length,0);
});
test('전반·반 미상이어도 원래 단일 반의 설정을 사용하고 다른 반은 유지',()=>{
 const store=applyNewsletterChanges(empty,scope,{month,classes:['A'],action:'save',content:{enabled:false}},'now');
 assert.ok(examNewsletterExcluded(store,month,['A']));
 assert.ok(!examNewsletterExcluded(store,month,['A','B']));
 for(const name of ['B','']){
  const original=examNoticeClass(['A'],name);
  assert.equal(original,'A');
  assert.deepEqual(classNewsletterMissing(store,month,original),[]);
  assert.equal(selectPublishedNewsletter(store,month,original,'monthly'),null);
 }
 assert.ok(classNewsletterMissing(store,month,'B').length);
});
test('여러 반 시험은 정확히 일치할 때만 표시하고 반 미등록 시험은 기존 방식 유지',()=>{
 assert.equal(examNoticeClass(['A','B'],' B '),'B');
 assert.equal(examNoticeClass(['A','B'],'C'),'');
 assert.equal(examNoticeClass([],'C'),'C');
});
