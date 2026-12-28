import { getHandoffs } from "@/lib/report-handoff-store";

import { notFound } from "next/navigation";
import { getCurrentUser, hasPermission } from "@/lib/auth";
import { getVisibleExam } from "@/lib/exam-access";
import OmrSendPanel from "@/components/OmrSendPanel";

export const dynamic = "force-dynamic";

export default async function OmrSendPage(context: { searchParams: Promise<{handoff?:string|string[]}>; params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return null;
  if (!hasPermission(user, "viewReports")) return null;

  const { id } = await context.params;

  let setupError = "";
  const exam = await getVisibleExam(id).catch((error) => {
    setupError = error instanceof Error ? error.message : "Supabase 연결 설정을 확인해 주세요.";
    return null;
  });
  if (!exam && !setupError) notFound();
  const scope=(await context.searchParams).handoff;
  if(scope!==undefined && (!scope || typeof scope!=="string" || exam?.examType!=="monthly" ||
    !exam.classNames.includes(scope) || !(await getHandoffs()).get(id)?.assignments.some(a=>a.userId===user.id && a.className===scope))) notFound();

  return (
    <OmrSendPanel
      key={id+":"+scope}
      handoff={scope}
      exam={exam}
      // 발송은 되돌릴 수 없으므로 성적표를 만들 수 있는 권한과 같은 선에 둔다.
      canSend={hasPermission(user, "createReports")}
      canEditExam={hasPermission(user, "createReports")}
      setupError={setupError}
    />
  );
}
