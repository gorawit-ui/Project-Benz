"use client";

import { useEffect, useState } from "react";
import BilliMascot from "./BilliMascot";
import { Icon } from "./ui";

/**
 * The "กำลังอ่านบิล…" overlay shown while OCR runs (Round-07 screen 15/33).
 *
 * Shared by both capture flows on purpose: the multi-file screen had this
 * centred overlay while a single receipt only got a thin strip inside the
 * attachment box, which was easy to miss on a desktop screen and made the
 * two flows feel like different products.
 *
 * With `total` given it shows real progress ("อ่านแล้ว 3 จาก 5 ใบ"); without
 * it there is nothing to count, so the bar is indeterminate.
 */

/** Waiting lines, one every 4 s (design motion spec); reduced motion keeps the first. */
const WAIT_COPY = [
  "กำลังหายอดรวม…",
  "กำลังดูว่ามี VAT ไหม…",
  "กำลังเลือกหมวดหมู่ให้…",
  "บิลยาวอาจใช้เวลาเกือบนาที",
  "ปิดหน้าต่างนี้แล้วกรอกเองระหว่างรอได้นะ",
];

export default function OcrProgressOverlay({
  completed,
  total,
  currentFileName,
  onDismiss,
}: {
  /** Files finished so far. Omit for a single-file read. */
  completed?: number;
  /** Total files. Omit for a single-file read — the bar goes indeterminate. */
  total?: number;
  currentFileName?: string;
  /**
   * Lets the user drop the overlay and start typing while OCR keeps running
   * in the background. Worth offering because a busy Gemini is retried with
   * backoff (see lib/ocr.ts), so a slow read can now hold the screen for
   * tens of seconds — long enough that blocking the form outright would be
   * worse than an unread field. Omit to make the overlay non-dismissable.
   */
  onDismiss?: () => void;
}) {
  const determinate = typeof completed === "number" && typeof total === "number" && total > 0;
  const [copyIndex, setCopyIndex] = useState(0);

  useEffect(() => {
    if (typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      setCopyIndex((i) => (i + 1) % WAIT_COPY.length);
    }, 4000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] px-4"
      role="status"
      aria-live="polite"
      aria-labelledby="ocr-progress-title"
    >
      <div className="w-full max-w-[430px] rounded-[24px] bg-[var(--surface)] p-[18px] text-center shadow-[var(--overlay-shadow)]">
        <div className="flex items-center justify-between gap-3">
          <h2 id="ocr-progress-title" className="text-[22px] font-bold text-[var(--ink)]">
            กำลังอ่านบิล…
          </h2>
          {onDismiss && (
            <button
              type="button"
              aria-label="ปิด"
              title="ปิด"
              onClick={onDismiss}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] bg-[#EFF4F2] text-[var(--brand-deep)] hover:bg-[var(--mint)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)]"
            >
              <Icon name="close" size={20} />
            </button>
          )}
        </div>

        <BilliMascot mood="scan" size="md" className="mx-auto mt-3 !w-28" />

        {determinate && (
          <p className="mt-2 text-[15px] font-bold tabular-nums text-[var(--ink)]">
            อ่านแล้ว {completed} จาก {total} ใบ
          </p>
        )}
        <p className="mt-2 min-h-[1.5em] text-[13px] text-[var(--muted)]" aria-live="off">
          {WAIT_COPY[copyIndex]}
        </p>
        {currentFileName && <p className="mt-0.5 truncate text-[13px] text-[var(--muted)]">{currentFileName}</p>}

        <div
          className="mt-4 h-2 overflow-hidden bg-[#E3EAE7]"
          role="progressbar"
          aria-label="ความคืบหน้า"
          {...(determinate ? { "aria-valuemin": 0, "aria-valuemax": total, "aria-valuenow": completed } : {})}
        >
          {determinate ? (
            <div
              className="h-full bg-[var(--brand)] transition-all duration-500"
              style={{ width: `${((completed ?? 0) / (total ?? 1)) * 100}%` }}
            />
          ) : (
            // Nothing to measure for one file — a moving bar just says "still working".
            <div className="mu-indeterminate h-full w-full" />
          )}
        </div>

        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-[14px] px-4 text-[15px] font-bold text-[var(--brand-deep)] hover:bg-[var(--mint)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)]"
          >
            ปิดหน้าต่างนี้ แล้วกรอกเองระหว่างรอ
          </button>
        )}
      </div>
    </div>
  );
}
