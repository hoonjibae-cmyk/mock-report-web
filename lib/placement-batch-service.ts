import {placementConsultations} from './placement-consultations';
import {placementResultFingerprint} from './placement-result-snapshot';
import {isGenericReport} from './omr-report-types';
import {randomUUID} from 'node:crypto';
import {getSupabaseAdmin} from './supabase-admin';
import {lookupStudents} from './student-directory';
import {notificationDecision} from './placement-policy';
import {classfitDestinationUrl} from './classfit-destination';
type Responsible=(actor:string)=>Promise<string|null>;
export async function notifyPlacementBatch(id:string,responsible:Responsible,options:{client?:ReturnType<typeof getSupabaseAdmin>;lookup?:typeof lookupStudents;send?:typeof fetch}={}){
 const client=options.client??getSupabaseAdmin();
 const loaded=await client.from('placement_notification_batches').select('*').eq('id',id).single();
 if(loaded.error)throw Error('묶음 반배정 알림을 확인하지 못했습니다.');
 const batch=loaded.data;
 if(batch.state==='sent'){
  await client.from('placement_requests').update({notification_state:'sent',notification_reason:null,notification_at:batch.notification_at}).eq('notification_batch_id',id).in('notification_state',['pending','error','blocked','uncertain']);
  return {state:'sent'};
 }
 if(!['pending','error','blocked'].includes(batch.state))return {state:batch.state};
 const claim=randomUUID();
 const claimed=await client.from('placement_notification_batches').update({state:'sending',claim,notification_at:new Date().toISOString()}).eq('id',id).eq('state',batch.state).select('id');
 if(claimed.error)throw Error('묶음 알림 발송 상태를 확인하지 못했습니다.');
 if(!claimed.data?.length)return {state:'sending'};
 let submitted=false,state='error',reason='묶음 알림 자료를 준비하지 못했습니다.';
 try{
  const members=await client.from('placement_requests').select('report_id,student_key,workspace_id,image_token,preferred_schedule').eq('notification_batch_id',id);
  if(members.error||members.data?.length!==batch.report_ids.length)throw Error('묶음 요청 구성이 변경되었습니다.');
  const rows=members.data!;
  const allReports=await client.from('student_reports').select('id,student_name,report_data').in('id',rows.map(r=>r.report_id)).eq('is_active',true);
  if(allReports.error||allReports.data?.length!==rows.length||allReports.data.some(r=>!isGenericReport(r.report_data)))throw Error('묶음 요청의 신규생 구분을 확인하지 못했습니다.');
  const enrollmentById=new Map(allReports.data.map(r=>[r.id,r.report_data.student.enrollment]));
  const directory=await (options.lookup??lookupStudents)(rows.map(r=>r.student_key));
  if(directory.error||!directory.configured||rows.some(r=>notificationDecision(directory.students.get(r.student_key),enrollmentById.get(r.report_id))==='hold')){state='blocked';reason='신규생 여부 확인을 기다립니다.';}
  else {
   const send=rows.filter(r=>notificationDecision(directory.students.get(r.student_key),enrollmentById.get(r.report_id))==='send');
   const skip=rows.filter(r=>!send.includes(r));
   if(skip.length){const skipped=await client.from('placement_requests').update({notification_state:'skipped',notification_reason:null}).eq('notification_batch_id',id).in('report_id',skip.map(r=>r.report_id));if(skipped.error)throw Error('신규생 상태 변경을 기록하지 못했습니다.');}
   if(send.length<10){
    // If enrolment changed before dispatch, remaining students resume individual delivery.
    if(send.length){const detached=await client.from('placement_requests').update({notification_batch_id:null,notification_state:'pending'}).eq('notification_batch_id',id).in('report_id',send.map(r=>r.report_id));if(detached.error)throw Error('개별 알림 전환을 저장하지 못했습니다.');}
    state='skipped';reason='발송 전 신규생이 10명 미만으로 변경되어 개별 알림으로 전환했습니다.';
   }else{
    if(!send[0].workspace_id||send.some(r=>r.workspace_id!==send[0].workspace_id))throw Error('반편성 자동 반영 후 묶음 알림을 보냅니다.');
    const reports={data:allReports.data.filter(r=>send.some(m=>m.report_id===r.id)),error:null};
    const workspace=await client.from('placement_workspaces').select('id,state').eq('id',send[0].workspace_id).single();
    if(reports.error||reports.data?.length!==send.length||workspace.error)throw Error('묶음 알림 성적을 확인하지 못했습니다.');
    const fingerprints:Record<string,string>={};
    for(const r of reports.data!){const member=send.find(m=>m.report_id===r.id)!;if(!isGenericReport(r.report_data))throw Error('성적표 형식을 확인해 주세요.');fingerprints[r.id]=placementResultFingerprint(member.image_token,r.id,r.report_data,member.preferred_schedule);}
    const frozen=await client.from('placement_notification_batches').update({result_fingerprints:fingerprints}).eq('id',id).eq('claim',claim);if(frozen.error)throw Error('묶음 알림 원본 정보를 저장하지 못했습니다.');
    const students=reports.data!.map(r=>({name:r.student_name,score:r.report_data?.score?.raw}));
    if(students.some(s=>!Number.isFinite(s.score)))throw Error('묶음 알림 총점을 확인하지 못했습니다.');
    students.sort((a,b)=>b.score-a.score||a.name.localeCompare(b.name,'ko'));
    const responsibleEmpNo=await responsible(batch.requested_by);
    const payload={placementBatch:{requestId:id,requestedBy:batch.requested_by,responsibleEmpNo,students,workspaceUrl:classfitDestinationUrl(workspace.data,send[0].report_id)},channel:'C06PAG818TZ',text:`신규생 ${students.length}명의 반편성 요청이 있습니다.`};
    const consultations=reports.data!.flatMap(r=>placementConsultations(workspace.data.state,r.id,r.student_name).allComments??[]);
    Object.assign(payload,{placementConsultations:consultations});
    submitted=true;
    const response=await (options.send??fetch)(`${(process.env.HR_API_URL??'').replace(/\/$/,'')}/api/slack/notify`,{method:'POST',headers:{'content-type':'application/json','x-app':'omr-report','x-api-key':process.env.HR_API_KEY??''},body:JSON.stringify(payload),signal:AbortSignal.timeout(25000)});
    const result=await response.json().catch(()=>null);
    if(result?.delivered===true){state='sent';reason='';}
    else if(result?.delivered===false||[400,401,403].includes(response.status)){state='error';reason='묶음 알림 서비스를 확인해 주세요.';}
    else {state='uncertain';reason='묶음 알림 응답을 확인하지 못했습니다. 중복 발송하지 않습니다.';}
   }
  }
 }catch{if(submitted){state='uncertain';reason='묶음 알림 응답을 확인하지 못했습니다. 중복 발송하지 않습니다.';}}
 const now=new Date().toISOString();
 const saved=await client.from('placement_notification_batches').update({state,reason:reason||null,notification_at:now}).eq('id',id).eq('claim',claim);
 if(saved.error)throw Error('묶음 알림 발송 기록을 저장하지 못했습니다.');
 if(['sent','error','blocked','uncertain'].includes(state)){
  const savedMembers=await client.from('placement_requests').update({notification_state:state,notification_reason:reason||null,notification_at:now}).eq('notification_batch_id',id).in('notification_state',['pending','error','blocked','uncertain']);
  if(savedMembers.error)throw Error('묶음 알림 학생 상태를 저장하지 못했습니다.');
 }
 return {state};
}
