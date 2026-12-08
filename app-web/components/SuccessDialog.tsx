"use client";

import { useEffect, type ReactNode } from "react";
import BilliMascot from "./BilliMascot";
import { ConfettiBurst } from "./magic";
import { ActionButton, Icon, StatusBadge } from "./ui";

/**
 * "บันทึกแล้ว" popup (Round-07 screen 31): title with a close button,
 * celebrating Billi, what was saved, its status block, then the next steps.
 * Every prop added for the redesign is optional, so the batch flow's
 * title/detail/primary/close usage renders unchanged in the new look.
 */
export default function SuccessDialog({
  title = "บันทึกสำเร็จแล้ว",
  detail,
  summary,
  status,
  onClose,
  primaryLabel,
  onPrimary,
  secondaryLabel,
  onSecondary,
  autoRedirectSeconds,
}: {
  title?: string;
  detail?: string;
  /** One line such as "GM-0042 · ฿285.00". */
  summary?: ReactNode;
  /** Status the saved row landed in, drawn as a StatusBadge. */
  status?: string;
  onClose?: () => void;
  primaryLabel?: string;
  onPrimary?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
  autoRedirectSeconds?: number;
}) {
  useEffect(() => {
    if (!autoRedirectSeconds || !onPrimary) return;
    const timer = window.setTimeout(onPrimary, autoRedirectSeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [autoRedirectSeconds, onPrimary]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] px-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="save-success-title"
    >
      <ConfettiBurst />
      <div className="mu-pop relative max-h-[calc(100dvh-32px)] w-full max-w-[430px] overflow-auto rounded-[24px] bg-[var(--surface)] p-[18px] text-center shadow-[var(--overlay-shadow)]">
        <div className="flex items-center justify-between gap-3 text-left">
          <h2 id="save-success-title" className="text-[22px] font-bold text-[var(--ink)]">
            {title}
          </h2>
          {onClose && (
            <button
              type="button"
              aria-label="ปิด"
              title="ปิด"
              onClick={onClose}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-[#EFF4F2] text-[var(--brand-deep)] hover:bg-[var(--mint)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)]"
            >
              <Icon name="close" size={20} />
            </button>
          )}
        </div>
        <BilliMascot mood="success" size="md" className="mx-auto mt-3 !w-28" />
        {summary && <p className="mt-3 text-[16px] tabular-nums text-[var(--ink)]">{summary}</p>}
        {status && (
          <div className="mt-2">
            <StatusBadge status={status} />
          </div>
        )}
        {detail && <p className="mt-2 text-[15px] leading-relaxed text-[var(--muted)]">{detail}</p>}
        {primaryLabel && onPrimary && (
          <ActionButton type="button" size="lg" onClick={onPrimary} className="mt-4 w-full">
            {primaryLabel}
          </ActionButton>
        )}
        {secondaryLabel && onSecondary && (
          <ActionButton type="button" size="lg" variant="secondary" onClick={onSecondary} className="mt-2.5 w-full">
            {secondaryLabel}
          </ActionButton>
        )}
      </div>
    </div>
  );
}
