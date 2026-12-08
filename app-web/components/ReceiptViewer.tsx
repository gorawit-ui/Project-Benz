"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { driveFileIdFromLink } from "@/lib/driveLinks";
import { Icon, buttonClass } from "./ui";

/** Proxied image URL for a row's Drive file, or null when the link has no file id. */
export function receiptImageSrc(link: string): string | null {
  const fileId = driveFileIdFromLink(link);
  return fileId ? `/api/drive-file/${fileId}` : null;
}

/**
 * Small receipt thumbnail (43×56) for list rows. Falls back to a document
 * icon when the link has no file id or the bytes aren't an image.
 */
export function ReceiptThumb({ link, className = "" }: { link: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  const src = link ? receiptImageSrc(link) : null;
  return (
    <span className={`grid h-14 w-[43px] shrink-0 place-items-center overflow-hidden rounded-[4px] border border-[var(--line)] bg-white text-[var(--muted)] ${className}`}>
      {src && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element -- proxied Drive bytes
        <img src={src} alt="" className="h-full w-full object-contain" onError={() => setFailed(true)} />
      ) : (
        <Icon name="receipt-doc" size={20} />
      )}
    </span>
  );
}

/**
 * Receipt thumbnail + full-screen viewer for a row's Drive file.
 *
 * Reviewers previously had to leave the page for Drive to see what they were
 * approving, which is the one thing they most need to look at — and with
 * bulk approve that round trip is the slowest part of the job. The thumbnail
 * is loaded through /api/drive-file so the files stay as private as they are
 * in Drive.
 *
 * Non-images (a PDF bill) can't be thumbnailed, so those fall back to a
 * labelled button straight out to Drive rather than showing a broken frame.
 *
 * `variant="tile"` (default) is the A+B receipt tile: thumbnail, name and a
 * "ดูใบเสร็จ" action, with "เปิดใน Drive" underneath. `variant="large"` is
 * the desktop review preview: a big framed image that opens the viewer.
 */
export default function ReceiptViewer({
  link,
  label = "ใบเสร็จ",
  name,
  variant = "tile",
}: {
  link: string;
  label?: string;
  /** Bold line beside the thumbnail (defaults to the label). */
  name?: string;
  variant?: "tile" | "large";
}) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const src = receiptImageSrc(link);

  // Escape closes the viewer, and the page behind it must not scroll while
  // it's open.
  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  const driveLink = (text: string) => (
    <a href={link} target="_blank" rel="noreferrer" className={buttonClass("ghost", "md", "!justify-start !px-1")}>
      <Icon name="external" size={19} />
      {text}
    </a>
  );

  // No usable file id, or the bytes aren't an image we can render.
  if (!src || failed) {
    if (variant === "large") {
      return (
        <div className="grid gap-1">
          <div className="grid min-h-[220px] place-items-center rounded-[14px] bg-[#EFF4F6] p-[11px] text-[var(--muted)]">
            <Icon name="receipt-doc" size={40} />
          </div>
          {driveLink("เปิดไฟล์ใน Drive")}
        </div>
      );
    }
    // Same tile as an image receipt, with a file icon where the thumbnail
    // would be (usually a PDF), so every card keeps the same shape.
    return (
      <div className="grid gap-1">
        <div className="flex min-w-0 items-center gap-3 rounded-[14px] bg-[var(--surface-subtle)] p-2.5">
          <span className="grid h-[68px] w-[54px] shrink-0 place-items-center border border-[var(--line)] bg-white text-[var(--muted)]" aria-hidden="true">
            <Icon name="pdf" size={26} />
          </span>
          <div className="min-w-0">
            <span className="block text-[13px] font-bold text-[var(--ink)] [overflow-wrap:anywhere]">{name ?? label}</span>
            {driveLink("เปิดไฟล์ใน Drive")}
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      {variant === "large" ? (
        <div className="grid gap-1">
          <button
            type="button"
            onClick={() => setOpen(true)}
            aria-label={`ดู${label}`}
            title={`ดู${label}`}
            className="grid min-h-[220px] w-full place-items-center rounded-[14px] bg-[#EFF4F6] p-[11px] transition-colors hover:bg-[#E3EBEF] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- proxied
                Drive bytes, not a static asset the Image optimiser can handle */}
            <img src={src} alt={label} className="max-h-[300px] max-w-full bg-white object-contain" onError={() => setFailed(true)} />
          </button>
          {driveLink("เปิดใน Drive")}
        </div>
      ) : (
        <div className="grid gap-1">
          <div className="flex min-w-0 items-center gap-3 rounded-[14px] bg-[var(--surface-subtle)] p-2.5">
            <button
              type="button"
              onClick={() => setOpen(true)}
              title={`ดู${label}`}
              className="group relative h-[68px] w-[54px] shrink-0 overflow-hidden border border-[var(--line)] bg-white focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- proxied
                  Drive bytes, not a static asset the Image optimiser can handle */}
              <img
                src={src}
                alt={label}
                className="h-full w-full object-contain transition-transform group-hover:scale-105"
                onError={() => setFailed(true)}
              />
            </button>
            <div className="min-w-0">
              <span className="block text-[13px] font-bold text-[var(--ink)] [overflow-wrap:anywhere]">{name ?? label}</span>
              <button type="button" onClick={() => setOpen(true)} className={buttonClass("ghost", "md", "!justify-start !px-1")}>
                <Icon name="image" size={19} />
                ดู{label}
              </button>
            </div>
          </div>
          <div>{driveLink("เปิดใน Drive")}</div>
        </div>
      )}

      {/* Portalled to <body>: the review cards fade in with a filter/transform
          animation, which turns them into the containing block for `fixed`
          children — the viewer then sat inside the card, under the header. */}
      {open &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] grid grid-rows-[auto_minmax(0,1fr)_auto] gap-3 bg-[#172B29] p-4 text-white"
            onClick={() => setOpen(false)}
            role="dialog"
            aria-modal="true"
            aria-label={label}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="truncate text-[19px] font-bold">ดู{label}</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="ปิด"
                className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] border border-[#9EB3AA] text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-white"
              >
                <Icon name="close" size={20} />
              </button>
            </div>
            {/* Only the image stops propagation: tapping anywhere around it
                (the dark backdrop) closes the viewer. */}
            <div className="grid min-h-0 place-items-center">
              {/* eslint-disable-next-line @next/next/no-img-element -- see above */}
              <img
                src={src}
                alt={label}
                onClick={(e) => e.stopPropagation()}
                className="max-h-full w-auto max-w-[min(82vw,335px)] rounded-[10px] bg-white object-contain md:max-w-[min(55vw,530px)]"
              />
            </div>
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex min-h-11 w-full items-center justify-center gap-2 justify-self-center rounded-[14px] border border-[#9EB3AA] px-4 text-[15px] font-bold text-white no-underline hover:bg-white/10 md:w-[230px]"
            >
              <Icon name="external" size={19} />
              เปิดใน Drive
            </a>
          </div>,
          document.body,
        )}
    </>
  );
}
