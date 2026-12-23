import { editorValue, storeComment } from "@/lib/comment-drafts";
import { NextResponse } from "next/server";
import { authorizeApi } from "@/lib/api-auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { parseTeacherComment } from "@/lib/omr-comments";

export const runtime = "nodejs";

/** 학생별 개별 코멘트 저장 — body: {comment: TeacherComment} */
export async function PUT(request: Request, context: { params: Promise<{ reportId: string }> }) {
  const auth = await authorizeApi("createReports");
  if (auth.response) return auth.response;
  const { reportId } = await context.params;

  try {
    const supabase = getSupabaseAdmin();
    const { data, error: readError } = await supabase
      .from("student_reports")
      .select("id,teacher_comment,updated_at")
      .eq("id", reportId)
      .maybeSingle();
    if (readError) throw readError;
    if (!data) return NextResponse.json({ error: "성적표를 찾을 수 없습니다." }, { status: 404 });

    const body = await request.json().catch(() => ({}));
    if (!body?.comment || typeof body.comment !== "object") {
      return NextResponse.json({ error: "저장할 의견이 없습니다." }, { status: 400 });
    }
    const conflict = () => NextResponse.json({
      error: "다른 화면에서 변경되었습니다. 입력한 글을 복사한 뒤 새로고침해 주세요.",
    }, { status: 409 });
    const raw = data.teacher_comment;
    if (("version" in body && body.version !== (editorValue(raw)?.updatedAt ?? null)) ||
        (!("version" in body) && raw?.autosave)) return conflict();
    const incoming = parseTeacherComment(body.comment);
    if (incoming.personalFinal && incoming.personalFinal.length > 4000) {
      return NextResponse.json({ error: "코멘트는 4000자 이하로 작성해 주세요." }, { status: 400 });
    }
    const draft = body.autosave === true;
    const saved = {
      ...incoming, editedBy: auth.user.displayName, updatedAt: new Date().toISOString(),
      ...(draft ? { status: "draft" as const } : {}),
    };
    const { data: written, error } = await supabase.from("student_reports")
      .update({ teacher_comment: storeComment(raw, saved, draft) })
      .eq("id", reportId).eq("updated_at", data.updated_at).select("id").maybeSingle();
    if (error) throw error;
    if (!written) return conflict();
    return NextResponse.json({ ok: true, comment: saved });
  } catch (error) {
    console.error(error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "코멘트 저장 오류" },
      { status: 500 },
    );
  }
}
