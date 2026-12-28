import { authorizeAdminApi } from "@/lib/api-auth";
import { getExam } from "@/lib/omr-exams";
import { candidates, prefix } from "@/lib/report-handoff-store";
import { assignmentsFor } from "@/lib/report-handoff";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

export async function PUT(request: Request, context:{params:Promise<{id:string}>}) {
  const auth=await authorizeAdminApi();
  if(auth.response) return auth.response;
  const {id}=await context.params;
  const exam=await getExam(id);
  if(!exam || exam.examType!=="monthly") return Response.json({error:"월말평가만 인계할 수 있습니다."},{status:400});
  const body=await request.json().catch(()=>null);
  let assignments;
  try {
    assignments=assignmentsFor(body?.rows,exam.classNames,await candidates());
  } catch(e) {
    return Response.json({error:e instanceof Error?e.message:"담당자를 확인해 주세요."},{status:400});
  }
  const key=prefix+exam.id;
  const value={assignments,revision:crypto.randomUUID()};
  const db=getSupabaseAdmin();
  const record={value,updated_at:new Date().toISOString(),updated_by:auth.user.username};
  const write=body.revision===null ? db.from("app_settings").insert({key,...record})
    : db.from("app_settings").update(record).eq("key",key).eq("value->>revision",String(body.revision));
  const {data,error}=await write.select("key").maybeSingle();
  if(error || !data) return Response.json({error:"저장하지 못했습니다. 새로고침 후 기존 인계 내역을 확인해 주세요."},{status:409});
  return Response.json(value);
}
