"use client";

import { useSession } from "next-auth/react";
import { ILLUSTRATION, buttonClass } from "@/components/ui";
import { OPEN_BUG_REPORT_EVENT } from "@/components/ReportBugButton";

/**
 * Error boundary for every page under the root layout (design 96). The
 * header, tab bar and Billi stay usable around it; "ลองใหม่" re-fetches and
 * re-renders the failed segment.
 */
export default function AppError({ retry }: { error: unknown; retry: () => void }) {
  const { data: session } = useSession();

  return (
    <div className="px-4 py-5 md:px-8">
      <section className="mx-auto my-[clamp(16px,7vh,64px)] flex w-full max-w-[520px] flex-col items-center gap-3 rounded-[22px] bg-[var(--surface)] px-4 py-6 text-center md:px-8">
        {/* eslint-disable-next-line @next/next/no-img-element -- static illustration */}
        <img src={ILLUSTRATION.errorGeneral} alt="" width={190} height={164} className="h-[164px] w-[190px] object-contain" />
        <h1 className="text-[34px] font-bold leading-tight text-[var(--ink)]">ระบบขัดข้องชั่วคราว</h1>
        <p className="text-[15px] text-[var(--ink)]">ข้อมูลที่บันทึกไว้แล้วไม่หาย ลองใหม่อีกครั้ง หรือแจ้งเบนซ์</p>
        <button type="button" onClick={() => retry()} className={buttonClass("primary", "lg", "mt-1 w-full max-w-[320px]")}>
          ลองใหม่
        </button>
        {/* The bug-report sheet only exists for a signed-in user. */}
        {session && (
          <button
            type="button"
            onClick={() => window.dispatchEvent(new Event(OPEN_BUG_REPORT_EVENT))}
            className={buttonClass("ghost", "lg", "w-full max-w-[320px]")}
          >
            แจ้งปัญหา
          </button>
        )}
      </section>
    </div>
  );
}
