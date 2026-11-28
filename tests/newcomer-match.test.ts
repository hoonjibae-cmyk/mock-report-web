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
  listedPlacementGrade,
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

test("자동 맞춤 — 전화번호로 찾은 하나, 양쪽에서 나온 하나, 응시생으로 등록된 수험번호 하나", () => {
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(undefined, [student("sc7")]))?.reportKey, "sc7");
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(student("1234"), [student("1234")]))?.reportKey, "1234");
  // 아카에 5자리 수험번호를 만들어 둔 예비 학생 — 정규 등록이 아닌 응시생이라 그 번호면 그 학생이다
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(student("22451", false), []))?.reportKey, "22451");
});

test("수험번호만 같은 재원생(또는 재원 여부 모름)은 자동으로 맞추지 않는다 — 번호가 겹친 다른 학생일 수 있다", () => {
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(student("1234", true), [])), null);
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(student("1234"), [])), null);
  // 후보가 여럿이면 언제나 사람이 고른다
  assert.equal(autoMatchCandidate(mergeNewcomerCandidates(student("1234", false), [student("sc9")])), null);
  assert.equal(autoMatchCandidate([]), null);
});

test("학년 — 목록은 초5(예비 초6)부터, 직접 입력은 초1~고3 을 모두 받는다", () => {
  assert.ok(PLACEMENT_GRADES.includes("초5"));
  assert.equal(PLACEMENT_GRADES[0], "초5");
  assert.equal(placementGrade("5", "초등학교"), "초5");
  assert.equal(placementGrade("초5"), "초5");
  assert.equal(placementGrade("초6"), "초6");
  assert.equal(placementGrade("3", "중학교"), "중3");
  // 어쩌다 응시한 초3·초4 — 목록에는 없지만 직접 입력하면 넘어간다
  assert.equal(placementGrade("초3"), "초3");
  assert.equal(placementGrade(" 3 ", "초등학교"), "초3");
  assert.equal(placementGrade("4", "초등학교"), "초4");
  assert.equal(placementGrade("예비 초4"), "초4");
  // 알아볼 수 없는 표기는 비운다 — 화면이 빨갛게 알린다
  assert.equal(placementGrade("유치원"), "");
  assert.equal(placementGrade("7", "초등학교"), "");
  assert.equal(placementGrade("4", "고등학교"), "");
  // 목록에 있는지 — 없는 값은 화면이 직접 입력 칸으로 보여 준다
  assert.ok(listedPlacementGrade("초5"));
  assert.ok(listedPlacementGrade(" 고1 "));
  assert.ok(!listedPlacementGrade("초3"));
  assert.ok(!listedPlacementGrade(""));
});
