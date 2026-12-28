export type Assignment = { className: string; userId: string; name: string };
export type Candidate = { id: string; name: string; department: string };

export function assignmentsFor(input: unknown, classes: string[], candidates: Candidate[]): Assignment[] {
  if (!Array.isArray(input) || input.length !== classes.length || !classes.length)
    throw Error("반 목록이 변경되었습니다. 다시 열어 주세요.");
  const result: Assignment[] = [];
  for (const className of new Set(classes)) {
    const match = input.filter(row => row?.className === className);
    if (match.length !== 1) throw Error("반별 담당자를 다시 확인해 주세요.");
    const id = match[0].userId;
    if (id === "") continue;
    const staff = candidates.find(c => c.id === id);
    if (!staff) throw Error("현재 성적표 작성이 가능한 재직 계정을 선택해 주세요.");
    result.push({ className, userId: staff.id, name: staff.name });
  }
  return result;
}

export function scopedRows<T extends { className?: string | null }>(rows: T[], scope?: string) {
  return scope ? rows.filter(row => row.className?.trim() === scope) : rows;
}
