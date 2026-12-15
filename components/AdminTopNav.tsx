"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import AcademyLogo from "@/components/AcademyLogo";
import AnnouncementModal from "@/components/AnnouncementModal";
import { EXAM_TYPE_LABELS, type ExamType } from "@/lib/omr-types";
import { APP_VERSION } from "@/lib/version";

export interface NavUser {
  username: string;
  displayName: string;
  role: "admin" | "user";
}

/** 'OMR 시험' 하위에 펼쳐지는 시험 유형 순서 */
const EXAM_TYPE_ORDER: ExamType[] = ["mock", "saturday", "monthly", "placement", "inclass"];

interface Tab {
  href: string;
  label: string;
  exact?: boolean;
  adminOnly?: boolean;
  /** 이 경로에 있을 때도 상위 항목을 활성·펼침으로 본다 */
  alsoUnder?: string[];
  children?: Array<{ href: string; label: string; type?: ExamType; exact?: boolean }>;
}

const TABS: Tab[] = [
  { href: "/admin", label: "홈", exact: true },
  {
    href: "/admin/omr",
    label: "OMR 시험",
    // 국영수 엑셀 업로드도 이제 'OMR 시험 > 국영수 모의고사' 아래에 속한다
    alsoUnder: ["/admin/mock"],
    children: [
      { href: "/admin/omr", label: "전체" },
      ...EXAM_TYPE_ORDER.map((type) => ({
        href: `/admin/omr?type=${type}`,
        label: EXAM_TYPE_LABELS[type],
        type,
      })),
      // 검토 올라온 월말평가를 슬랙 링크 없이 찾아 들어가는 곳
      { href: "/admin/omr/reviews", label: "운영진 검토", exact: true },
    ],
  },
  {
    href: "/admin/reports",
    label: "웹 리포트",
    children: [
      { href: "/admin/reports", label: "전체" },
      ...EXAM_TYPE_ORDER.map((type) => ({
        href: `/admin/reports?type=${type}`,
        label: EXAM_TYPE_LABELS[type],
        type,
      })),
    ],
  },
  // 담임이 제 반 학생들의 성적표와 시험별 반 요약을 보는 곳. 관리자도 담임일 수 있어 모두에게 보인다.
  { href: "/admin/my-class", label: "내 반" },
  { href: "/admin/monthly-newsletter", label: "월말 안내문" },
  // 담임이 제 학생 한 명이 OMR 리포트로 본 시험을 모두 늘어놓고 보는 곳
  { href: "/admin/students", label: "학생별 이력" },
  { href: "/admin/users", label: "계정 관리", adminOnly: true },
  { href: "/admin/settings", label: "설정", adminOnly: true },
];

/** 관리자 화면 공용 헤더 + 좌측 메뉴 */
/** 자료를 모으는 동안 보일 뼈대(loading.tsx)용 — 계정 칸과 관리자 전용 메뉴를 비운다 */
const SKELETON_USER: NavUser = { username: "", displayName: "", role: "user" };

export default function AdminTopNav({ user = SKELETON_USER, skeleton = false }: { user?: NavUser; skeleton?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const activeType = params.get("type");

  async function logout() {
    await fetch("/api/admin/logout", { method: "POST" });
    router.replace("/login");
    router.refresh();
  }

  /** 지금 이 영역 안에 있는가(하위 메뉴를 펼칠지 판단) */
  function isOpen(tab: Tab): boolean {
    if (pathname.startsWith(tab.href)) return true;
    return (tab.alsoUnder ?? []).some((prefix) => pathname.startsWith(prefix));
  }

  return (
    <>
      <header className="admin-header">
        <div className="brand-lockup">
          <AcademyLogo href="/admin" />
          <div>
            <strong>OMR 리포트</strong>
            <span>
              목동유쌤영어학원{skeleton ? "" : ` · ${user.role === "admin" ? "관리자" : "일반 사용자"}`} · v{APP_VERSION}
            </span>
          </div>
        </div>
        {skeleton ? null : (
          <div className="account-summary">
            <div>
              <strong>{user.displayName}</strong>
              <span>{user.username}</span>
            </div>
            <button className="button ghost" onClick={logout}>로그아웃</button>
          </div>
        )}
      </header>

      {/* 좌측 세로 메뉴. 좁은 화면에서는 CSS가 다시 가로 탭으로 되돌린다. */}
      <nav className="admin-side" aria-label="관리자 메뉴">
        <p className="eyebrow">MENU</p>
        {TABS.filter((tab) => !tab.adminOnly || user.role === "admin").map((tab) => {
          const open = isOpen(tab);
          const active = tab.exact ? pathname === tab.href : open;
          return (
            <div key={tab.href} className="admin-side-group">
              <Link
                href={tab.href}
                className={active ? "active" : ""}
                aria-current={active ? "page" : undefined}
              >
                {tab.label}
              </Link>
              {/* 해당 영역에 들어와 있을 때만 시험 유형을 펼친다 */}
              {tab.children && open ? (
                <div className="admin-subnav">
                  {tab.children.map((child) => {
                    // 유형 항목은 type 파라미터로, 고정 주소 항목(운영진 검토)은 경로로,
                    // '전체'는 둘 다 아닐 때 활성
                    const exactChildOn = tab.children?.some((c) => c.exact && pathname === c.href) ?? false;
                    const on = child.exact
                      ? pathname === child.href
                      : child.type
                        ? activeType === child.type
                        : !activeType && !exactChildOn;
                    return (
                      <Link
                        key={child.href}
                        href={child.href}
                        className={on ? "active" : ""}
                        aria-current={on ? "page" : undefined}
                      >
                        {child.label}
                      </Link>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </nav>

      {/* 새 기능 안내 — 관리자 화면 어디로 들어오든 한 번 띄운다('확인'은 이번 세션, '다시 보지 않기'는 영영) */}
      {skeleton ? null : <AnnouncementModal />}
    </>
  );
}
