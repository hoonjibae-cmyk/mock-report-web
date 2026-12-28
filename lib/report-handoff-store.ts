import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { normalizePermissions } from "@/lib/access";
import type { Assignment, Candidate } from "./report-handoff";
import { monthKey } from "./monthly-newsletter";

export const prefix = "omr-handoff:";
export type RecordValue = { assignments: Assignment[]; revision: string };

export async function getHandoffs() {
  const {data,error} = await getSupabaseAdmin().from("app_settings")
    .select("key,value").like("key",prefix+"%");
  if (error) throw Error("인계 내역을 불러올 수 없습니다.");
  const records = new Map<string,RecordValue>();
  for (const row of data ?? []) records.set(row.key.slice(prefix.length), row.value);
  return records;
}

export async function candidates(): Promise<Candidate[]> {
  const {data,error} = await getSupabaseAdmin().from("app_users")
    .select("id,display_name,role,permissions,hr_department").eq("is_active",true).order("display_name");
  if (error) throw Error("담당자 목록을 불러올 수 없습니다.");
  return (data ?? []).filter(u=>{
    const p=normalizePermissions(u.permissions);
    return u.display_name && (u.role==="admin" || (p.viewReports && p.createReports));
  }).map(u=>({id:u.id,name:u.display_name,department:u.hr_department || ""}));
}

// Only the linked month and exact class may be added to the newsletter editor.
export async function assignedClasses(userId:string|null,month:string) {
  if(!userId) return [];
  const records=await getHandoffs();
  const ids=[...records].filter(([,v])=>v.assignments.some(a=>a.userId===userId)).map(([id])=>id);
  if(!ids.length) return [];
  const {data,error}=await getSupabaseAdmin().from("exams")
    .select("id,exam_date,created_at,class_names").eq("exam_type","monthly").in("id",ids);
  if(error) throw Error("인계받은 반을 확인할 수 없습니다.");
  return [...new Set<string>((data??[]).flatMap(e=>monthKey(e.exam_date??e.created_at)===month
    ? records.get(e.id)!.assignments.filter(a=>a.userId===userId && Array.isArray(e.class_names) && e.class_names.includes(a.className)).map(a=>a.className)
    : []))];
}
