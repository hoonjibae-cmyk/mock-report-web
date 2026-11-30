/**
 * 반배치고사 신규생 — 수험번호 칸이 전화번호 뒤 4자리일 수도, 아카에 만들어 둔 수험번호(4~5자리)일 수도 있다.
 *
 * 실행: npm test
 *
 * 여기서 틀리면 두 가지 사고가 난다. 아카에 5자리 수험번호를 만들어 둔 신규생이 '학생 정보 불러오기'에
 * 따라오지 않거나(운영팀 보고), 전화번호 뒤 4자리가 어느 재원생의 수험번호와 우연히 같아 그 재원생에게
 * 성적표가 간다.
 */
import assert from "node:assert/strict";
import test from "node:test";

import {
  PLACEMENT_GRADES,
  autoMatchCandidate,
  mergeNewcomerCandidates,
  newcomerIdKind,
  placementGrade,
} from "../lib/placement-policy";

test("신규생 수험번호 칸 — 4자리는 전화번호(이자 수험번호일 수도), 5자리는 수험번호, 그 밖은 고쳐야", () => {
  assert.equal(newcomerIdKind("7788"), "phone");
  assert.equal(newcomerIdKind(" 22451 "), "number");
  assert.equal(newcomerIdKind("123"), null);
  assert.equal(newcomerIdKind("123456"), null);
  assert.equal(newcomerIdKind(""), null);
  assert.equal(newcomerIdKind(null), null);
});

const student = (reportKey: string, regularEnrolled?: boolean) => ({ reportKey, name: reportKey, regularEnrolled });

test("수험번호로 찾은 학생과 전화번호 후보를 합친다 — 같은 학생이 양쪽에서 나오면 both", () => {
  const merged = mergeNewcomerCandidates(student("22451", false), [student("sc7"), student("22451", false)]);
  assert.deepEqual(
    merged.map((c) => [c.reportKey, c.via]),
    [
      ["22451", "both"],
      ["sc7", "phone"],
    ],
  );
  assert.deepEqual(mergeNewcomerCandidates(undefined, []).length, 0);
  assert.deepEqual(mergeNewcomerCandidates(null, [student("sc1")]).map((c) => c.via), ["phone"]);
});

test("자동 맞춤 — 하나뿐이고 응시생(정규 등록 아님)으로 등록된 학생일 때만, 어떻게 찾았든", () => {
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(undefined, [student("sc7", false)]))?.reportKey, "sc7");
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(student("1234", false), [student("1234", false)]))?.reportKey, "1234");
  // 아카에 5자리 수험번호를 만들어 둔 예비 학생 — 정규 등록이 아닌 응시생이라 그 번호면 그 학생이다
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(student("22451", false), []))?.reportKey, "22451");
});

test("재원생(형제일 수 있음)은 전화번호로 찾았어도 자동으로 맞추지 않는다 — 운영 사례: 성은서의 답안지가 오빠 성영석에게 붙었다", () => {
  // 신규생 동생이 쓴 전화 뒤 4자리로 응시반에서 오빠(재원생)만 나온 경우
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(undefined, [student("6918", true)])), null);
  // 오빠의 출결번호(6918)가 전화 뒤 4자리와 같아 수험번호로도 전화번호로도 오빠가 나온 경우
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(student("6918", true), [student("6918", true)])), null);
  // 수험번호만 같은 재원생, 재원 여부를 모르는 학생
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(student("1234", true), [])), null);
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(undefined, [student("sc7")])), null);
  // 후보가 여럿이면(오빠 + 동생) 언제나 사람이 고른다 — 둘 다 목록에 올라온다
  const both = mergeNewcomerCandidates(student("6918", true), [student("6918", true), student("sc77", false)]);
  assert.deepEqual(both.map((c) => [c.reportKey, c.via, c.regularEnrolled]), [["6918", "both", true], ["sc77", "phone", false]]);
  assert.equal(autoMatchCandidate(both), null);
  assert.equal(autoMatchCandidate([]), null);
});

test("학년 — 초5(예비 초6)를 고를 수 있다", () => {
  assert.ok(PLACEMENT_GRADES.includes("초5"));
  assert.equal(PLACEMENT_GRADES[0], "초5");
  assert.equal(placementGrade("5", "초등학교"), "초5");
  assert.equal(placementGrade("초5"), "초5");
  assert.equal(placementGrade("초6"), "초6");
  // 초4 이하는 반배치고사 대상이 아니다
  assert.equal(placementGrade("4", "초등학교"), "");
  assert.equal(placementGrade("3", "중학교"), "중3");
});
