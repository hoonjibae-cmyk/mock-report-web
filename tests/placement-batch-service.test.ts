import test from 'node:test';
import assert from 'node:assert/strict';
import {notifyPlacementBatch} from '../lib/placement-batch-service';
function fixture(){
 const ids=Array.from({length:10},(_,i)=>`report-${i}`);
 const tables:Record<string,any[]>={
  placement_notification_batches:[{id:'batch',state:'pending',report_ids:ids,requested_by:'staff'}],
  placement_requests:ids.map(report_id=>({report_id,student_key:report_id,notification_batch_id:'batch',notification_state:'pending',workspace_id:'winter',image_token:report_id,preferred_schedule:'화목'})),
  student_reports:ids.map(id=>({id,is_active:true,student_name:id,report_data:{family:'C_generic',examId:'exam',student:{key:id,name:id},score:{raw:80,max:100},areas:[]}})),
  placement_workspaces:[{id:'winter',state:{students:ids.map(reportId=>({reportId,grade:'초6'}))}}],
 };
 const client={from(table:string){let patch:any;const filters:Array<(r:any)=>boolean>=[];let single=false;
  const q:any={select(){return q;},update(p:any){patch=p;return q;},eq(k:string,v:any){filters.push(r=>r[k]===v);return q;},in(k:string,v:any[]){filters.push(r=>v.includes(r[k]));return q;},single(){single=true;return q;},then(resolve:any,reject:any){const rows=tables[table].filter(r=>filters.every(f=>f(r)));if(patch)rows.forEach(r=>Object.assign(r,structuredClone(patch)));return Promise.resolve({data:structuredClone(single?rows[0]:rows),error:null}).then(resolve,reject);}};return q;}};
 const lookup=async()=>({configured:true,error:null,students:new Map(ids.map(id=>[id,{status:'재원',regularEnrolled:false}]))});
 let sends=0;const send=async(_url:any,init:any)=>{sends++;const payload=JSON.parse(init.body);assert.equal(payload.placementBatch.students.length,10);assert.equal(payload.placementBatch.workspaceUrl,'https://classfit.yussam.com/?workspace=winter&grade=%EC%B4%886');assert.equal(payload.imageUrl,undefined);return new Response(JSON.stringify({delivered:true}),{status:200});};
 return {tables,options:{client,lookup,send} as any,sends:()=>sends};
}
test('묶음은 서버에 발송 완료를 기록하며 동시 실행·재실행해도 Slack은 한 번만 보낸다',async()=>{
 const f=fixture();await Promise.all([notifyPlacementBatch('batch',async()=>null,f.options),notifyPlacementBatch('batch',async()=>null,f.options)]);
 assert.equal(f.sends(),1);assert.equal(f.tables.placement_notification_batches[0].state,'sent');assert.ok(f.tables.placement_requests.every(r=>r.notification_state==='sent'));
 f.tables.placement_requests[0].notification_state='pending';await notifyPlacementBatch('batch',async()=>null,f.options);assert.equal(f.sends(),1);assert.equal(f.tables.placement_requests[0].notification_state,'sent');
});
test('발송 결과 불명은 중복 발송하지 않고 안전하게 보류한다',async()=>{
 const f=fixture();let attempted=0;f.options.send=async()=>{attempted++;throw Error('connection lost');};
 assert.equal((await notifyPlacementBatch('batch',async()=>null,f.options)).state,'uncertain');await notifyPlacementBatch('batch',async()=>null,f.options);assert.equal(attempted,1);assert.ok(f.tables.placement_requests.every(r=>r.notification_state==='uncertain'));
});
test('학생 정보 조회 장애는 보류하고 복구되면 정상 발송하며 명확한 실패는 재시도한다',async()=>{
 const f=fixture(),lookup=f.options.lookup;f.options.lookup=async()=>({configured:false,error:'down',students:new Map()});assert.equal((await notifyPlacementBatch('batch',async()=>null,f.options)).state,'blocked');assert.equal(f.sends(),0);
 f.options.lookup=lookup;const send=f.options.send;f.options.send=async()=>new Response(JSON.stringify({delivered:false}),{status:502});assert.equal((await notifyPlacementBatch('batch',async()=>null,f.options)).state,'error');f.options.send=send;assert.equal((await notifyPlacementBatch('batch',async()=>null,f.options)).state,'sent');assert.equal(f.sends(),1);
});
test('발송 전 재원 등록 등으로 신규생이 9명으로 줄면 개별 처리로 되돌리고 묶음은 보내지 않는다',async()=>{
 const f=fixture(),lookup=f.options.lookup;f.options.lookup=async()=>{const d=await lookup();d.students.get('report-0').regularEnrolled=true;return d;};
 assert.equal((await notifyPlacementBatch('batch',async()=>null,f.options)).state,'skipped');assert.equal(f.sends(),0);assert.equal(f.tables.placement_requests[0].notification_state,'skipped');assert.ok(f.tables.placement_requests.slice(1).every(r=>r.notification_batch_id===null));
});

test('10명 이상 묶음 요청에서도 신규생 자동 퇴원은 알림에서 누락하지 않는다',async()=>{
 const f=fixture(),lookup=f.options.lookup;f.options.lookup=async()=>{const d=await lookup();for(const s of d.students.values())s.status='퇴원';return d;};
 for(const r of f.tables.student_reports)r.report_data.student.enrollment='신규생';
 assert.equal((await notifyPlacementBatch('batch',async()=>null,f.options)).state,'sent');assert.equal(f.sends(),1);assert.ok(f.tables.placement_requests.every(r=>r.notification_state==='sent'));
});

test('묶음 본문은 이름·총점을 유지하고 최근 입학상담은 별도 댓글로 전달한다',async()=>{
 const f=fixture(),student=f.tables.placement_workspaces[0].state.students[0];student.studentCardId='42';
 student.admissionConsultations=[{id:'n',studentId:'42',content:'최근 입학상담',author:'담당자',createdAt:new Date().toISOString()},{id:'old',studentId:'42',content:'과거 상담',createdAt:'2020-01-01T00:00:00Z'}];
 const send=f.options.send;f.options.send=async(url:any,init:any)=>{const payload=JSON.parse(init.body);assert.equal(payload.placementConsultations.length,1);assert.match(payload.placementConsultations[0],/최근 입학상담/);assert.doesNotMatch(payload.placementConsultations[0],/과거 상담/);return send(url,init);};
 assert.equal((await notifyPlacementBatch('batch',async()=>null,f.options)).state,'sent');
});
