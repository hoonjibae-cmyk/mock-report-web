import {verifyAssignmentSignature,assignmentThread,assignmentCommentChunks} from '@/lib/assignment-completed';
import {getSupabaseAdmin} from '@/lib/supabase-admin';
export const runtime='nodejs';export const maxDuration=60;
export async function POST(request:Request){
 const body=await request.text();if(body.length>2000)return Response.json({error:'too large'},{status:413});
 if(!verifyAssignmentSignature(body,request.headers.get('x-classfit-timestamp'),request.headers.get('x-classfit-signature'),process.env.SUPABASE_SERVICE_ROLE_KEY))return Response.json({error:'unauthorized'},{status:401});
 try{
  const input=JSON.parse(body);if(!/^[a-f0-9-]{36}$/.test(input.workspaceId??'')||typeof input.eventId!=='string'||!input.eventId.startsWith(input.workspaceId+':'))return Response.json({error:'invalid event'},{status:400});
  const db=getSupabaseAdmin(),w=await db.from('placement_workspaces').select('state,title').eq('id',input.workspaceId).single();if(w.error)throw Error('workspace');
  const event=w.data.state.assignmentNotices?.find((n:any)=>n.id===input.eventId);if(!event||!Array.isArray(event.assignments)||event.assignments.length>1000)throw Error('event');
  const actor=await db.from('app_users').select('hr_emp_no,is_active').eq('id',event.actorId).single();if(actor.error||!actor.data.is_active||!actor.data.hr_emp_no)throw Error('actor');
  const groups=new Map<string,Array<{name:string;className:string}>>();
  for(let from=0;from<event.assignments.length;from+=100){
   const entries=event.assignments.slice(from,from+100),requests=await db.from('placement_requests').select('report_id,workspace_id,image_token,notification_batch_id,notification_state').in('report_id',entries.map((a:any)=>a.reportId));if(requests.error)throw Error('requests');
   for(const a of entries){
    const r=requests.data.find(r=>r.report_id===a.reportId),student=w.data.state.students.find((s:any)=>s.id===a.studentId&&!s.removed&&s.reportId===a.reportId),cls=w.data.state.classes.find((c:any)=>c.id===a.classId&&!c.archived);
    if(!r||!student||!cls||!w.data.state.memberships.some((m:any)=>!m.excluded&&m.studentId===a.studentId&&m.classId===a.classId)||![input.workspaceId,student.reportWorkspaceId].includes(r.workspace_id)||r.notification_state==='skipped')continue;
    const root=assignmentThread(r),group=groups.get(root)??[];group.push({name:student.name,className:cls.name+(cls.schedule&&!cls.name.includes(cls.schedule)?` · ${cls.schedule}`:'')});groups.set(root,group);
   }
  }
  const comments=assignmentCommentChunks(groups,event.id);
  if(comments.length){
   const response=await fetch(`${(process.env.HR_API_URL??'').replace(/\/$/,'')}/api/slack/placement-assigned`,{method:'POST',headers:{'Content-Type':'application/json','x-app':'omr-report','x-api-key':process.env.HR_API_KEY??''},body:JSON.stringify({actorEmpNo:actor.data.hr_emp_no,period:w.data.title,comments}),signal:AbortSignal.timeout(12000)});
   if(!response.ok||(await response.json()).accepted!==true)throw Error('relay');
  }
  return Response.json({accepted:true},{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({error:'배정 완료 알림을 다시 시도합니다.'},{status:503});}
}
