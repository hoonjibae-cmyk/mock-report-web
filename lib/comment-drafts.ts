import type { TeacherComment } from "./omr-comments";

type Stored = Partial<TeacherComment> & { autosave?: TeacherComment };

export function editorValue(raw: Stored | null) {
  return raw?.autosave ?? raw;
}

// Published readers only parse top-level fields. Keep the prior final until explicit confirmation.
export function storeComment(raw: Stored | null, next: TeacherComment, draft: boolean): Stored {
  return draft ? { ...raw, autosave: { ...next, status: "draft" } } : next;
}

type ReviewRow = {
  id: string; student_name: string | null; student_key: string | null;
  teacher_comment: Stored | null;
};

export function reviewWarnings(rows: ReviewRow[]) {
  const seen = new Set<string>();
  const missing: string[] = [], drafts: string[] = [], changed: string[] = [];
  const ids: string[] = [];
  for (const row of rows) {
    const key = row.student_key || row.id;
    if (seen.has(key)) continue;
    seen.add(key);
    const raw = row.teacher_comment;
    const name = row.student_name?.trim() || "이름 미등록";
    const final = raw?.status === "final" && raw.personalFinal?.trim();
    if (final && !raw?.autosave) continue;
    const group = final ? changed : editorValue(raw)?.personalFinal?.trim() ? drafts : missing;
    group.push(name);
    ids.push(row.id + ":" + (editorValue(raw)?.updatedAt ?? "") + ":" + (final ? "changed" : group === drafts ? "draft" : "missing"));
  }
  const lines = [];
  if (missing.length) lines.push("미작성 " + missing.length + "명 · " + missing.join(", "));
  if (drafts.length) lines.push("미확정 초안 " + drafts.length + "명 · " + drafts.join(", "));
  if (changed.length) lines.push("수정 후 미확정 " + changed.length + "명 · " + changed.join(", "));
  return { warning: lines.join("\n"), pending: ids.sort() };
}
