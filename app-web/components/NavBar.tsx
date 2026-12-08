"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signIn, signOut, useSession } from "next-auth/react";
import { Icon, IconButton } from "./ui";
import { OPEN_BUG_REPORT_EVENT } from "./ReportBugButton";
import type { SystemIconName } from "@/lib/uiIcons";

const LINKS: { href: string; label: string; icon: SystemIconName }[] = [
  { href: "/", label: "บันทึกบิล", icon: "capture" },
  { href: "/review", label: "ตรวจทาน", icon: "review" },
  { href: "/dashboard", label: "ภาพรวม", icon: "overview" },
  { href: "/receipt-doc/create", label: "เอกสารรับเงิน", icon: "receipt-doc" },
];

/** Drafts are per person; signing out on a shared device must not leave a half-entered bill behind. */
function signOutAndClearDrafts() {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith("tdfb-expense-draft")) window.localStorage.removeItem(key);
    }
  } catch {
    // storage unavailable — nothing to clear
  }
  void signOut({ callbackUrl: "/login" });
}

export default function NavBar() {
  const { data: session } = useSession();
  const pathname = usePathname();
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  // Live clock in the header corner. Starts as null (not "new Date()") so
  // the server-rendered markup and the first client render match — filling
  // it in immediately after mount, then ticking every 30s, avoids a
  // hydration mismatch warning.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- client-only clock, see above
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  // The jwt callback (lib/auth.ts) tries to silently refresh an expired
  // Google access token; this only fires if that refresh itself failed
  // (e.g. the refresh_token was revoked). Start a fresh Google sign-in
  // rather than letting every Sheets/Drive call fail with a confusing error.
  useEffect(() => {
    if (session?.error === "RefreshAccessTokenError") {
      void signIn("google");
    }
  }, [session?.error]);

  function startNavigation(href: string) {
    setPendingHref(href);
    // Client navigation normally completes at once; the fallback clears the
    // spinner if a same-page click doesn't trigger a route transition.
    window.setTimeout(() => setPendingHref((current) => (current === href ? null : current)), 1400);
  }

  if (!session) return null;

  const teamShort = session.team?.key ? session.team.key.toUpperCase() : null;
  const displayName = session.user?.name ?? session.user?.email ?? "";
  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname?.startsWith(href));

  return (
    <>
      <header className="sticky top-0 z-[4] border-b border-[var(--line)] bg-[var(--surface-raised)]">
        <div className="mx-auto flex min-h-[60px] max-w-[1280px] items-center justify-between gap-3 px-4 md:px-8">
          <Link href="/" className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-[10px] text-[var(--ink)] no-underline">
            {/* eslint-disable-next-line @next/next/no-img-element -- tiny static logo */}
            <img src="/ui/tdfb-logo.png" alt="" width={34} height={34} className="h-[34px] w-[34px] shrink-0 rounded-[8px]" />
            <span className="truncate text-[17px] font-bold">TDFB Expense</span>
            {teamShort && (
              <span className="rounded-[8px] bg-[var(--mint)] px-2 py-0.5 text-[13px] font-bold text-[var(--brand-deep)]" title={session.team?.name}>
                {teamShort}
              </span>
            )}
          </Link>

          <div className="flex shrink-0 items-center gap-2 md:gap-4">
            {now && (
              <span className="hidden text-[13px] text-[var(--muted)] lg:inline">
                {greetingFor(now)} {displayName}
                <span className="ml-3 tabular-nums">{now.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })} น.</span>
              </span>
            )}
            <button type="button" onClick={signOutAndClearDrafts} className="hidden min-h-11 items-center gap-2 rounded-[12px] px-3 text-[15px] font-bold text-[var(--brand-deep)] hover:bg-[var(--mint)] md:inline-flex">
              <Icon name="logout" size={19} />
              ออกจากระบบ
            </button>
            {/* Billi in the header is the way to report a problem (Round-07). */}
            <button
              type="button"
              onClick={() => window.dispatchEvent(new Event(OPEN_BUG_REPORT_EVENT))}
              aria-label="ติดต่อเบนซ์เพื่อแจ้งปัญหา"
              aria-haspopup="dialog"
              title="แจ้งปัญหา"
              className="group grid h-11 w-11 place-items-center rounded-[12px] hover:bg-[var(--mint)]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- static mascot face */}
              <img src="/ui/billi/billi-face.webp" alt="" width={40} height={40} className="h-10 w-10 transition-transform duration-150 group-hover:-rotate-6" />
            </button>
            <IconButton icon="logout" label="ออกจากระบบ" variant="secondary" onClick={signOutAndClearDrafts} className="md:hidden" />
          </div>
        </div>

        <nav aria-label="เมนูหลัก" className="mx-auto hidden max-w-[1280px] justify-center gap-2 px-8 pb-2 md:flex">
          {LINKS.map((link) => {
            const active = isActive(link.href);
            const pending = pendingHref === link.href;
            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => startNavigation(link.href)}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-h-11 items-center gap-2 rounded-[14px] px-5 text-[14px] no-underline transition-colors duration-150 ${
                  active ? "bg-[var(--mint)] font-bold text-[var(--brand-deep)]" : "text-[var(--muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink)]"
                }`}
              >
                {pending ? <Spinner /> : <Icon name={link.icon} size={19} />}
                {link.label}
              </Link>
            );
          })}
        </nav>
      </header>

      <nav
        aria-label="เมนูหลักบนมือถือ"
        className="fixed inset-x-0 bottom-0 z-[4] grid grid-cols-4 border-t border-[var(--line)] bg-[var(--surface-raised)]/95 pb-[max(env(safe-area-inset-bottom),0.25rem)] backdrop-blur md:hidden"
      >
        {LINKS.map((link) => {
          const active = isActive(link.href);
          const pending = pendingHref === link.href;
          return (
            <Link
              key={link.href}
              href={link.href}
              onClick={() => startNavigation(link.href)}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-[60px] flex-col items-center justify-center gap-1 text-[12px] no-underline transition-colors duration-150 ${
                active ? "font-bold text-[var(--brand-deep)]" : "text-[var(--muted)]"
              } ${pending ? "opacity-60" : ""}`}
            >
              {pending ? <Spinner /> : <Icon name={link.icon} size={21} />}
              <span>{link.label}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}

function Spinner() {
  return <span className="h-[19px] w-[19px] animate-spin rounded-full border-2 border-current border-t-transparent" aria-label="กำลังเปิดหน้า" />;
}

/** Greets by time of day — the clock was already here, so this is free warmth. */
function greetingFor(now: Date): string {
  const hour = now.getHours();
  if (hour < 12) return "สวัสดีตอนเช้า";
  if (hour < 17) return "สวัสดีตอนบ่าย";
  return "สวัสดีตอนเย็น";
}
