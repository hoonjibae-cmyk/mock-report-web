import { getHandoffs } from "@/lib/report-handoff-store";
import { scopedRows } from "@/lib/report-handoff";
import { notFound } from "next/navigation";
import { getCurrentUser, hasPermission } from "@/lib/auth";
import { getVisibleExam } from "@/lib/exam-access";
import {
  getExamOverview,
  listCommentStudents,
  emptyOverview,
  type CommentStudentRow,
  type OverviewComment,
} from "@/lib/omr-comments";
import { getCommentStyle } from "@/lib/app-settings";
import OmrCommentsEditor from "@/components/OmrCommentsEditor";

export const dynamic = "force-dynamic";

export default async function OmrCommentsPage(context: { searchParams: Promise<{handoff?:string|string[]}>; params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return null;
  if (!hasPermission(user, "viewReports")) return null;

  const { id } = await context.params;

  let setupError = "";
  let overview: OverviewComment = emptyOverview();
  let students: Array<Omit<CommentStudentRow, "reportData">> = [];

  const exam = await getVisibleExam(id).catch((error) => {
    setupError = error instanceof Error ? error.message : "Supabase 연결 설정을 확인해 주세요.";
    return null;
  });
  if (!exam && !setupError) notFound();
  const scope=(await context.searchParams).handoff;
  if(scope!==undefined && (!scope || typeof scope!=="string" || exam?.examType!=="monthly" ||
    !exam.classNames.includes(scope) || !(await getHandoffs()).get(id)?.assignments.some(a=>a.userId===user.id && a.className===scope))) notFound();

  if (exam) {
    try {
      const [ov, rows, defaultStyle] = await Promise.all([
        getExamOverview(id),
        listCommentStudents(id),
        getCommentStyle(),
      ]);
      // 아직 아무것도 쓰지 않은 시험이면 설정의 기본 방식에서 출발한다.
      // 이미 쓴 시험은 저장된 방식을 그대로 지킨다 — 화면이 멋대로 바뀌면 안 된다.
      const untouched = !ov.final && ov.areaNotes.length === 0 && ov.status !== "final";
      overview = untouched ? { ...ov, style: defaultStyle } : ov;
      students = scopedRows(rows,scope).map(({ reportData: _omit, ...rest }) => rest);
    } catch (error) {
      setupError = error instanceof Error ? error.message : "담임 의견을 불러오지 못했습니다.";
    }
  }

  return (
    <OmrCommentsEditor
      key={id+":"+scope}
      handoff={scope}
      exam={exam}
      initialOverview={overview}
      initialStudents={students}
      setupError={setupError}
      canEdit={hasPermission(user, "createReports")}
      aiEnabled={Boolean(process.env.OPENAI_API_KEY)}
    />
  );
}
