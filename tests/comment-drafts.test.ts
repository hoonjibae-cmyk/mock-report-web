import test from "node:test";
import assert from "node:assert/strict";
import { createSaveQueue } from "../lib/comment-save-queue";
import { editorValue, reviewWarnings, storeComment } from "../lib/comment-drafts";
import type { TeacherComment } from "../lib/omr-comments";

const comment: TeacherComment = {
  displayKeywords: [], weaveKeywords: [], areaFeedback: [], aiDraft: null,
  personalFinal: "기존 글", status: "final", updatedAt: "1", editedBy: null,
};
const draft = { ...comment, personalFinal: "수정 중", updatedAt: "2" };
const row = (id: string, teacher_comment: Parameters<typeof editorValue>[0]) =>
  ({ id, student_key: id, student_name: "학생" + id, teacher_comment });

test("draft persists for the editor without exposing it or replacing the final", () => {
  const first = storeComment(null, draft, true);
  assert.equal(first.personalFinal, undefined);
  const saved = storeComment(comment, draft, true);
  assert.equal(saved.personalFinal, "기존 글");
  assert.equal(editorValue(saved)?.personalFinal, "수정 중");
  assert.equal(editorValue(saved)?.status, "draft");
  assert.deepEqual(storeComment(saved, draft, false), draft);
});
test("missing, whitespace, pending edits, deduplication and completed class", () => {
  const check = reviewWarnings([row("1",null),row("2",{...comment, personalFinal:"   "}),
    row("3",storeComment(null,draft,true)),row("4",storeComment(comment,draft,true)),
    row("5",comment),row("5",null)]);
  assert.equal(check.pending.length,4);
  assert.match(check.warning,/미작성 2명 · 학생1, 학생2/);
  assert.match(check.warning,/미확정 초안 1명 · 학생3/);
  assert.match(check.warning,/수정 후 미확정 1명 · 학생4/);
  assert.equal(reviewWarnings([row("5",comment)]).warning,"");
});
test("rapid edits debounce per student and flush on leaving", async () => {
  const writes: string[] = [];
  const q = createSaveQueue<string>(async (id,v) => {writes.push(id+v);return v},()=>{},10);
  q.enqueue("a","1"); q.enqueue("a","2"); q.enqueue("b","3");
  await q.flush("b");
  assert.deepEqual(writes,["b3"]);
  await new Promise(resolve=>setTimeout(resolve,35));
  assert.deepEqual(writes,["b3","a2"]);
  q.enqueue("a","4");
  await q.flushAll();
  assert.equal(writes.at(-1),"a4");
  assert.equal(q.dirty(),false);
});
test("older response cannot overwrite edits or race final confirmation", async () => {
  const writes: string[] = [], saved: string[] = [];
  let release!: () => void;
  const hold = new Promise<void>(resolve=>{release=resolve});
  const q = createSaveQueue<string>(async (_,v,final)=>{
    writes.push(v+final); await hold; return v;
  },(_,v,state)=>{if(state==="saved")saved.push(v)});
  q.enqueue("a","1"); const run=q.flush("a");
  await Promise.resolve();
  q.enqueue("a","2"); q.enqueue("a","3",true);
  release(); await run;
  assert.deepEqual(writes,["1false","3true"]);
  assert.deepEqual(saved,["3"]);
});
test("failed save stays dirty until successful retry", async () => {
  let attempts=0;
  const q=createSaveQueue<string>(async (_,v)=>{if(!attempts++)throw Error("offline");return v},()=>{});
  q.enqueue("a","입력"); await q.flushAll();
  assert.ok(q.dirty()); await q.retry("a"); assert.ok(!q.dirty());
});
