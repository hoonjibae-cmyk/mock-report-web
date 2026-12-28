"use client";

// 성적표 알림톡 발송 화면.
//
// 발송은 되돌릴 수 없다. 그래서 이 화면은 "빨리 보내기"보다 "잘못 보내지
// 않기"를 우선한다.
//   - 못 보내는 건은 이유와 함께 회색으로 보여 준다(숨기지 않는다).
//   - 이미 보낸 건은 기본으로 선택하지 않는다.
//   - 실제로 나갈 문구를 보내기 전에 그대로 보여 준다.
//   - 확정 발송에는 건수를 적은 한 번의 확인을 둔다.
//
// 받는 사람은 '학부모만' · '학부모 + 학생' · '학생만' 셋 중 하나다. 성적표는
// 학부모에게 가는 것이 기본이고, 학생 본인은 거기에 얹는 선택이다. '학생만'은
// 학부모에게 먼저 보낸 뒤 학생에게 따로 보낼 때 쓴다 — 학부모가 한 번 더 받지
// 않는다. 학생 한 줄에 두 연락처를 나란히 두어, 한 번 고르면 모드대로 나간다.
// 규칙은 lib/send-mode 에 있다.

import { useCallback, useEffect, useMemo, useState } from "react";
import {scopedRows} from "@/lib/report-handoff";
import Link from "next/link";
import ExamDateEditor from "@/components/ExamDateEditor";
import AcademyLogo from "@/components/AcademyLogo";
import { ACADEMY_NAME, ACADEMY_PHONE, EXAM_TYPE_LABELS, type OmrExam } from "@/lib/omr-types";
import type { RecipientType } from "@/lib/report-messages";
import type { RecipientSlot, SendTarget, TargetCounts } from "@/lib/report-send";
import { EMPTY_REVIEW, formatWhen, reviewRequired, sendAllowed, type ExamReview } from "@/lib/review";
import {
  SEND_MODES,
  SEND_MODE_LABELS,
  channelsFor,
  hasUnsentChannel,
  includesRecipient,
  recipientCountText,
  slotOf,
  type SendMode,
} from "@/lib/send-mode";

interface Setup {
  messagingConfigured: boolean;
  directoryConfigured: boolean;
  directoryError: string | null;
  siteUrl: string;
  siteUrlReady: boolean;
  /** 막지는 않지만 알아야 하는 것(응시일 누락 등) */
  examDateNotice: string | null;
}

interface SendOutcome {
  reportId: string;
  recipientType: RecipientType;
  studentName: string;
  phoneMasked: string;
  ok: boolean;
  channel: string | null;
  error: string | null;
}

const RECIPIENT_LABELS: Record<RecipientType, string> = {
  parent: "학부모",
  student: "학생 본인",
};

/** 연락처 한 칸 — 번호·지난 발송·못 보내는 이유를 한곳에 */
function ContactCell({ slot }: { slot: RecipientSlot }) {
  if (slot.blocked) {
    return (
      <div className="send-contact">
        <span className="subtle">{slot.phoneMasked ?? "—"}</span>
        <span className="blocked-reason">{slot.blocked}</span>
      </div>
    );
  }
  return (
    <div className="send-contact">
      <span>{slot.phoneMasked}</span>
      {slot.history ? (
        <span className="send-history">
          <span className={`status-chip ${slot.history.sent ? "active" : "danger"}`}>
            {slot.history.sent ? "보냄" : "실패"}
          </span>
          <span className="subtle">
            {slot.history.lastAt?.slice(0, 16).replace("T", " ")}
            {slot.history.attempts > 1 ? ` · ${slot.history.attempts}회 시도` : ""}
          </span>
          {/* 사유 없이 '실패'만 뜨면 무엇을 고쳐야 할지 알 수 없다 */}
          {slot.history.lastError ? <span className="send-fail-reason">{slot.history.lastError}</span> : null}
        </span>
      ) : (
        <span className="status-chip auto-ready">보낼 수 있음</span>
      )}
    </div>
  );
}

export default function OmrSendPanel({
  exam,
  canSend,
  handoff,
  canEditExam = canSend,
  setupError,
}: {
  handoff?:string;
  exam: OmrExam | null;
  canSend: boolean;
  /** 시험일을 고칠 수 있는가 — 성적표를 만들 수 있는 권한과 같다 */
  canEditExam?: boolean;
  setupError: string;
}) {
  const [targets, setTargets] = useState<SendTarget[]>([]);
  const [counts, setCounts] = useState<Record<RecipientType, TargetCounts> | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [examTitle, setExamTitle] = useState(exam?.title ?? "");
  const [examDateText, setExamDateText] = useState("");

  const [mode, setMode] = useState<SendMode>("parent");
  // 운영진 검토(월말평가) — 컨펌 전에는 보내기 버튼이 잠긴다
  const [review, setReview] = useState<ExamReview>(exam?.review ?? EMPTY_REVIEW);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewNotices, setReviewNotices] = useState<string[]>([]);
  /** 고른 학생의 reportId — 한 학생을 고르면 모드에 따라 학부모·학생·둘 다에 나간다 */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(setupError);
  const [message, setMessage] = useState("");
  const [outcomes, setOutcomes] = useState<SendOutcome[] | null>(null);

  const load = useCallback(async () => {
    if (!exam) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/omr/exams/${exam.id}/messages${handoff?"?handoff="+encodeURIComponent(handoff):""}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "발송 대상을 불러오지 못했습니다.");
      setTargets(scopedRows<SendTarget>(data.targets ?? [],handoff));
      setCounts(data.counts ?? null);
      setSetup(data.setup ?? null);
      setExamTitle(data.examTitle ?? exam.title);
      setExamDateText(data.examDateText ?? "");
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "발송 대상을 불러오지 못했습니다.");
    } finally {
      setLoading(false);
    }
  }, [exam,handoff]);

  useEffect(() => {
    void load();
  }, [load]);

  // 받는 사람을 바꾸면 고른 것은 비운다. 학부모만 보려고 고른 선택이 그대로
  // 남아 있으면, 확인하지 않은 학생 번호로 나갈 수 있다.
  useEffect(() => {
    setPicked(new Set());
    setOutcomes(null);
  }, [mode]);

  /** 이 모드에서 한 곳이라도 보낼 수 있는 학생 */
  const sendable = useMemo(
    () => targets.filter((t) => channelsFor(t, mode).length > 0),
    [targets, mode],
  );
  /** 보낼 수 있는 곳 중 아직 안 보낸 곳이 하나라도 있는 학생 — 모드에 있는 수신자 기준 */
  const unsent = useMemo(
    () => sendable.filter((t) => hasUnsentChannel(t, mode)),
    [sendable, mode],
  );

  const toggle = (reportId: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(reportId)) next.delete(reportId);
      else next.add(reportId);
      return next;
    });
  };

  const pickAll = (which: "unsent" | "all" | "none") => {
    if (which === "none") return setPicked(new Set());
    const source = which === "unsent" ? unsent : sendable;
    setPicked(new Set(source.map((t) => t.reportId)));
  };

  const pickedTargets = targets.filter((t) => picked.has(t.reportId));
  /** 실제로 나갈 건 — 학생 한 명이 두 건이 될 수 있다 */
  const selections = pickedTargets.flatMap((t) =>
    channelsFor(t, mode).map((recipientType) => ({ reportId: t.reportId, recipientType })),
  );
  const parentCount = selections.filter((s) => s.recipientType === "parent").length;
  const studentCount = selections.filter((s) => s.recipientType === "student").length;
  const selectionText = recipientCountText(mode, parentCount, studentCount);

  async function send() {
    if (!exam || selections.length === 0) return;
    const isAlreadySent = (s: { reportId: string; recipientType: RecipientType }) => {
      const t = targets.find((x) => x.reportId === s.reportId);
      return Boolean(t && slotOf(t, s.recipientType).history?.sent);
    };
    const alreadySent = selections.filter(isAlreadySent).length;

    // 이미 받은 학생이 섞여 있으면 먼저 묻는다 — 기본은 '안 보낸 건만'. 다시 보내는
    // 것은 분명히 확인한 경우뿐이고, 서버도 allowResend 없이는 그 건을 건너뛴다.
    let allowResend = false;
    let toSend = selections;
    if (alreadySent > 0) {
      allowResend = window.confirm(
        `고른 대상 중 ${alreadySent}건은 이미 알림톡을 받은 적이 있습니다.\n\n` +
          "[확인] 이미 받은 학생에게도 다시 보냅니다\n[취소] 아직 안 받은 건만 보냅니다",
      );
      if (!allowResend) toSend = selections.filter((s) => !isAlreadySent(s));
      if (toSend.length === 0) {
        setMessage("고른 대상이 모두 이미 받은 학생이라 보내지 않았습니다.");
        return;
      }
    }
    const parents = toSend.filter((s) => s.recipientType === "parent").length;
    const students = toSend.filter((s) => s.recipientType === "student").length;
    const text = recipientCountText(mode, parents, students);
    const ok = window.confirm(
      `${text}에게 성적표 알림톡을 보냅니다(총 ${toSend.length}건).${allowResend ? `\n(이 중 ${alreadySent}건은 다시 보내는 것입니다.)` : ""}\n\n` +
        "보낸 메시지는 취소할 수 없습니다. 진행할까요?",
    );
    if (!ok) return;

    setSending(true);
    setMessage("");
    setOutcomes(null);
    try {
      const res = await fetch(`/api/admin/omr/exams/${exam.id}/messages${handoff?"?handoff="+encodeURIComponent(handoff):""}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targets: toSend, allowResend }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "발송에 실패했습니다.");
      setOutcomes(data.results ?? []);
      const skipped = Array.isArray(data.rejected) ? data.rejected.length : 0;
      setMessage(
        (data.failed > 0
          ? `${data.sent}건을 보냈고 ${data.failed}건은 실패했습니다. 실패한 건만 다시 고를 수 있습니다.`
          : `${data.sent}건을 보냈습니다.`) +
          (skipped > 0 ? ` 이미 보냈거나 보낼 수 없는 ${skipped}건은 건너뛰었습니다.` : ""),
      );
      setPicked(new Set());
      setError("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "발송에 실패했습니다.");
    } finally {
      setSending(false);
    }
  }

  async function requestReview() {
    if (!exam) return;
    const url = `/api/admin/omr/exams/${exam.id}/review`;
    async function post(options: { preview: true } | { confirmed: string[] }) {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "request", ...options }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "검토 요청을 보내지 못했습니다.");
      return data;
    }
    setReviewBusy(true);
    setReviewNotices([]);
    setError("");
    try {
      const check = await post({ preview: true });
      const warning = check.warning
        ? "개별 코멘트를 확인해 주세요.\n" + check.warning +
          "\n\n초안은 성적표에 표시되지 않습니다. 기존 확정본이 있으면 그 글이 유지됩니다.\n취소 후 ‘담임 의견’에서 작성하거나 확정할 수 있습니다.\n\n"
        : "";
      const again = review.status === "approved"
        ? "다시 요청하면 기존 컨펌이 풀리고 알림톡 발송이 잠깁니다.\n" : "";
      if (!window.confirm((handoff?"검토 요청은 이 시험의 모든 반에 적용됩니다.\n":"") + warning + again + "이대로 운영진 슬랙 채널에 검토 요청을 보낼까요?")) return;
      const data = await post({ confirmed: check.pending });
      setReview(data.review);
      setReviewNotices(data.notices ?? []);
      setMessage("운영진에게 검토를 요청했습니다. 컨펌되면 슬랙으로 알려 드립니다.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "검토 요청을 보내지 못했습니다.");
    } finally {
      setReviewBusy(false);
    }
  }

  if (!exam) {
    return (
      <div className="admin-shell">
        <header className="admin-header">
          <div className="brand-lockup">
            <AcademyLogo size="large" href="/admin" />
            <div>
              <strong>성적표 발송</strong>
              <span>목동유쌤영어학원</span>
            </div>
          </div>
          <Link className="button ghost" href="/admin/omr">← 시험 목록</Link>
        </header>
        <p className="form-error block">{error || "시험을 불러오지 못했습니다."}</p>
      </div>
    );
  }

  const blockers: string[] = [];
  if (setup && !setup.messagingConfigured) {
    blockers.push(
      "카카오 알림톡 설정(SOLAPI_*)이 비어 있습니다. 템플릿 심사가 끝난 뒤 Vercel 환경변수에 값을 넣고 다시 배포해 주세요.",
    );
  }
  if (setup && !setup.siteUrlReady) {
    blockers.push(
      `성적표 주소가 아직 https 주소가 아닙니다(현재 ${setup.siteUrl}). ` +
        "NEXT_PUBLIC_SITE_URL을 설정하지 않으면 학부모가 열 수 없는 링크가 나갑니다.",
    );
  }
  if (setup && !setup.directoryConfigured) {
    blockers.push(
      "학생 관리 프로그램 연동(STUDENT_API_URL)이 없어 연락처를 가져올 수 없습니다.",
    );
  }
  if (setup?.directoryError) blockers.push(setup.directoryError);

  const sample = pickedTargets[0] ?? sendable[0] ?? targets[0];
  const needsReview = reviewRequired(exam.examType);
  const reviewOk = sendAllowed({ examType: exam.examType, review });
  const whenText = formatWhen;
  const modeSummary = (m: SendMode): string => {
    if (!counts) return "확인 중…";
    const p = counts.parent;
    const s = counts.student;
    if (m === "parent") return `보낼 수 있음 ${p.ready}명 · 이미 보냄 ${p.alreadySent}명 · 불가 ${p.blocked}명`;
    if (m === "student") return `보낼 수 있음 ${s.ready}명 · 이미 보냄 ${s.alreadySent}명 · 학생 번호 없음 ${s.blocked}명`;
    return `학부모 ${p.ready}명 + 학생 ${s.ready}명 · 학생 번호 없음 ${s.blocked}명`;
  };
  /** 표에 보이는 연락처 열 — 모드에 있는 수신자만 */
  const showParent = includesRecipient(mode, "parent");
  const showStudent = includesRecipient(mode, "student");
  const columnCount = 2 + (showParent ? 1 : 0) + (showStudent ? 1 : 0);

  return (
    <div className="admin-shell">
      <header className="admin-header">
        <div className="brand-lockup">
          <AcademyLogo size="large" href="/admin" />
          <div>
            <strong>성적표 발송</strong>
            <span>
              {EXAM_TYPE_LABELS[exam.examType]} · {examTitle}
            </span>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <Link className="button ghost" href="/admin/omr">← 시험 목록</Link>
          <Link className="button secondary" href={`/admin/omr/${exam.id}/comments${handoff?"?handoff="+encodeURIComponent(handoff):""}`}>← 담임 의견</Link>
        </div>
      </header>

      {error ? <p className="form-error block">{error}</p> : null}
      {message ? <p className="status-message">{message}</p> : null}

      {setup?.examDateNotice ? (
        <div className="send-date-notice" role="alert">
          <p>
            <strong>응시일 없이 나갑니다</strong>
            {setup.examDateNotice}
          </p>
          {/* 응시일은 여기서 바로 넣는다 — 저장되면 대상·문구를 다시 불러와 안내가 사라진다 */}
          {exam ? (
            <ExamDateEditor
              key={`date-${exam.id}`}
              examId={exam.id}
              examDate={exam.examDate}
              canEdit={canEditExam}
              openByDefault
              onSaved={() => void load()}
            />
          ) : null}
        </div>
      ) : null}

      {blockers.length > 0 ? (
        <section className="panel send-blockers">
          <p className="eyebrow">발송 전 준비</p>
          <h2>아직 보낼 수 없습니다</h2>
          <ul>
            {blockers.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
          <p className="subtle">
            준비가 끝나기 전에도 아래에서 <strong>누구에게 나갈지와 문구</strong>는 확인할 수 있습니다.
          </p>
        </section>
      ) : null}

      {handoff && <p className="status-message">발송 대상은 {handoff} 학생만 표시합니다. 검토 요청은 시험 전체에 적용됩니다.</p>}
      {/* 월말평가 — 담임 의견까지 쓴 뒤 운영진이 한 번 보고 컨펌해야 나간다 */}
      {needsReview ? (
        <section className={`panel review-gate ${review.status}`}>
          <div className="section-heading wrap">
            <div>
              <p className="eyebrow">운영진 검토</p>
              <h2>
                {review.status === "approved"
                  ? "컨펌됨 — 보낼 수 있습니다"
                  : review.status === "requested"
                    ? "검토 기다리는 중"
                    : "운영진 검토가 필요합니다"}
              </h2>
              <p className="subtle">
                {review.status === "approved"
                  ? `${review.approvedByName} · ${whenText(review.approvedAt)} 컨펌. 요청: ${review.requestedByName} · ${whenText(review.requestedAt)}`
                  : review.status === "requested"
                    ? `${review.requestedByName} · ${whenText(review.requestedAt)} 요청. 운영진이 성적표를 확인하고 컨펌하면 슬랙으로 알려 드리고 이 화면의 발송이 열립니다.`
                    : "월말평가 성적표는 담임 의견까지 쓴 뒤 운영진이 한 번 확인하고 나갑니다. 담임 의견을 저장했으면 검토를 요청해 주세요. 컨펌 전에는 알림톡 보내기가 잠겨 있습니다."}
              </p>
            </div>
            {canSend ? (
              <div className="toolbar" style={{ flexWrap: "wrap" }}>
                <Link className="button ghost" href={`/admin/omr/${exam.id}/review`}>검토 화면 보기</Link>
                <button
                  className={`button ${review.status === "none" ? "primary" : "secondary"}`}
                  disabled={reviewBusy}
                  onClick={requestReview}
                >
                  {reviewBusy ? "요청 중…" : review.status === "none" ? "운영진 검토 요청" : "다시 요청"}
                </button>
              </div>
            ) : null}
          </div>
          {reviewNotices.map((n) => (
            <p key={n} className="form-error block">{n}</p>
          ))}
        </section>
      ) : null}

      {/* 누구에게 보낼지 — 학부모만 / 학부모 + 학생 / 학생만 */}
      <section className="panel">
        <div className="section-heading wrap">
          <div>
            <p className="eyebrow">받는 사람</p>
            <h2>누구에게 보낼까요?</h2>
            <p className="subtle">
              성적표는 학부모에게 가는 것이 기본입니다. <strong>학부모 + 학생</strong>을 고르면 학생 본인
              번호가 있는 학생에게도 같은 알림톡이 한 번 더 나갑니다. <strong>학생만</strong>은 학부모에게는
              보내지 않고 학생 본인에게만 보냅니다 — 학부모에게 먼저 보낸 뒤 학생에게 따로 보낼 때 쓰세요.
            </p>
          </div>
        </div>
        <div className="style-options">
          {SEND_MODES.map((m) => (
            <button
              key={m}
              type="button"
              className={`style-option${mode === m ? " on" : ""}`}
              onClick={() => setMode(m)}
            >
              <strong>{SEND_MODE_LABELS[m]}</strong>
              <span>{modeSummary(m)}</span>
            </button>
          ))}
        </div>
      </section>

      {/* 실제로 나갈 문구 — 보내기 전에 눈으로 확인한다 */}
      <section className="panel">
        <div className="section-heading wrap">
          <div>
            <p className="eyebrow">미리보기</p>
            <h2>이렇게 나갑니다</h2>
            <p className="subtle">
              점수는 메시지에 넣지 않습니다. 성적은 링크를 열고 <strong>학부모님 휴대전화 뒤 4자리</strong>를
              입력해야 볼 수 있습니다.
            </p>
          </div>
        </div>
        <div className="alimtalk-preview">
          <div className="alimtalk-bubble">
            <p className="alimtalk-head">[{ACADEMY_NAME}] 성적표 안내</p>
            <p>
              <strong>{sample?.studentName || "홍길동"}</strong> 학생의 성적표가 준비되었습니다.
            </p>
            <p className="alimtalk-meta">
              ▪ 시험명 : <strong>{examTitle}</strong>
              <br />▪ 응시일 :{" "}
              {examDateText || <span className="alimtalk-missing">시험 정보에 응시일이 없습니다</span>}
            </p>
            <p>
              아래 버튼을 눌러 확인해 주세요.
              <br />
              열람 시 학부모님 휴대전화 뒤 4자리를 입력하셔야 합니다.
            </p>
            <p className="alimtalk-foot">▪ 문의 : {ACADEMY_PHONE}</p>
            <div className="alimtalk-button">성적표 확인하기</div>
          </div>
          <p className="subtle">
            버튼이 열 주소 —{" "}
            <code>
              {(setup?.siteUrl ?? "").replace(/\/$/, "")}/r/{sample?.token ?? "…"}
            </code>
          </p>
        </div>
      </section>

      <section className="panel">
        <div className="section-heading wrap">
          <div>
            <p className="eyebrow">발송 대상</p>
            <h2>
              {SEND_MODE_LABELS[mode]} · 학생 {picked.size}명 선택
            </h2>
            <p className="subtle">
              이미 보낸 학생은 기본으로 선택되지 않습니다. 다시 보내려면 직접 체크하세요.
              {mode === "both" ? " 학생 번호가 없는 학생은 학부모에게만 나갑니다." : ""}
              {mode === "student"
                ? " 학부모에게는 나가지 않습니다. 학생 번호가 없는 학생은 고를 수 없습니다."
                : ""}
            </p>
          </div>
          <div className="toolbar">
            {/* 보내기 버튼은 고르는 버튼들 바로 옆에 — 목록 아래까지 내려가지 않아도 된다 */}
            {canSend ? (
              <button
                className="button small primary"
                disabled={selections.length === 0 || sending || blockers.length > 0 || !reviewOk}
                onClick={send}
                title={
                  !reviewOk
                    ? "운영진 컨펌 전에는 보낼 수 없습니다."
                    : selections.length === 0
                      ? "보낼 학생을 먼저 골라 주세요."
                      : `${selectionText}에게 보냅니다(총 ${selections.length}건). 보낸 메시지는 취소할 수 없습니다.`
                }
              >
                {sending ? "보내는 중…" : !reviewOk ? "운영진 컨펌 후 보낼 수 있습니다" : `알림톡 보내기 (${selections.length})`}
              </button>
            ) : null}
            <button className="button small secondary" onClick={() => pickAll("unsent")}>
              안 보낸 학생 전체 ({unsent.length})
            </button>
            <button className="button small ghost" onClick={() => pickAll("all")}>
              전체 ({sendable.length})
            </button>
            <button className="button small ghost" onClick={() => pickAll("none")}>
              선택 해제
            </button>
          </div>
        </div>

        <div className="table-scroll">
          <table className="admin-table send-table">
            <thead>
              <tr>
                <th style={{ width: 44 }} />
                <th>학생</th>
                {showParent ? <th>학부모</th> : null}
                {showStudent ? <th>학생 본인</th> : null}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td className="empty-cell" colSpan={columnCount}>
                    불러오는 중…
                  </td>
                </tr>
              ) : targets.length === 0 ? (
                <tr>
                  <td className="empty-cell" colSpan={columnCount}>
                    이 시험에는 아직 만들어진 성적표가 없습니다.{" "}
                    <Link href={`/admin/omr/${exam.id}/reports`}>성적표 생성으로 이동 →</Link>
                  </td>
                </tr>
              ) : (
                targets.map((target) => {
                  const channels = channelsFor(target, mode);
                  const blockedAll = channels.length === 0;
                  return (
                    <tr key={target.reportId} className={blockedAll ? "row-blocked" : undefined}>
                      <td>
                        <input
                          type="checkbox"
                          checked={picked.has(target.reportId)}
                          disabled={blockedAll || !canSend}
                          onChange={() => toggle(target.reportId)}
                          aria-label={`${target.studentName} 선택`}
                        />
                      </td>
                      <td>
                        <strong>{target.studentName}</strong>
                        <span>
                          {target.studentKey ?? "수험번호 없음"}
                          {target.className ? ` · ${target.className}` : ""}
                        </span>
                      </td>
                      {showParent ? (
                        <td>
                          <ContactCell slot={target.parent} />
                        </td>
                      ) : null}
                      {showStudent ? (
                        <td>
                          <ContactCell slot={target.student} />
                        </td>
                      ) : null}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {canSend ? (
          <div className="send-bar">
            {/* 보내기 버튼은 위의 '발송 대상' 머리글에 있다 — 여기서는 무엇이 나가는지만 적는다 */}
            <p className="subtle">
              {selections.length === 0
                ? "보낼 학생을 골라 주세요. 알림톡 보내기 버튼은 위 ‘발송 대상’ 제목 옆에 있습니다."
                : `${selectionText}에게 보냅니다(총 ${selections.length}건). 보낸 메시지는 취소할 수 없습니다. 위 ‘알림톡 보내기’ 버튼으로 보냅니다.`}
            </p>
          </div>
        ) : (
          <p className="subtle">발송 권한이 없습니다. 관리자에게 문의해 주세요.</p>
        )}
      </section>

      {outcomes && outcomes.length > 0 ? (
        <section className="panel">
          <div className="section-heading wrap">
            <div>
              <p className="eyebrow">발송 결과</p>
              <h2>
                성공 {outcomes.filter((o) => o.ok).length}건 · 실패{" "}
                {outcomes.filter((o) => !o.ok).length}건
              </h2>
            </div>
          </div>
          <div className="table-scroll">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>학생</th>
                  <th>연락처</th>
                  <th>결과</th>
                </tr>
              </thead>
              <tbody>
                {outcomes.map((o) => (
                  <tr key={`${o.reportId}:${o.recipientType}`}>
                    <td>
                      <strong>{o.studentName}</strong>
                      <span>{RECIPIENT_LABELS[o.recipientType]}</span>
                    </td>
                    <td>{o.phoneMasked}</td>
                    <td>
                      <span className={`status-chip ${o.ok ? "active" : "danger"}`}>
                        {o.ok ? (o.channel === "alimtalk" ? "알림톡 발송" : "문자 대체발송") : "실패"}
                      </span>
                      {o.error ? <span>{o.error}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
