"use client";

/**
 * Floating "แจ้งปัญหา / บัค" button — self-contained, drop-in anywhere in
 * the layout. Opens a bottom-sheet (mobile) / popup (desktop) where the
 * signed-in user can describe a problem and optionally attach a screenshot;
 * submitting posts to POST /api/report-bug, which relays a formatted message
 * to Slack (see lib/slack.ts) mentioning เบนซ์ so he sees it immediately.
 *
 * Drawn after the Round-07 A+B screens 72 / 74 / 94.
 */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSession } from "next-auth/react";
import BilliMascot from "./BilliMascot";
import { prepareFileForUpload } from "@/lib/imageForOcr";
import { Icon, IconButton, Notice, buttonClass } from "./ui";

type SubmitMessage = { type: "success" | "error"; text: string };

/** Dispatch on `window` to open the sheet from elsewhere (e.g. the error page). */
export const OPEN_BUG_REPORT_EVENT = "tdfb:open-bug-report";

const EMPTY_MESSAGE_ERROR = "กรุณาอธิบายปัญหาที่เจอ";

export default function ReportBugButton() {
  const { data: session } = useSession();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState("");
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<SubmitMessage | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const openSheet = () => setOpen(true);
    window.addEventListener(OPEN_BUG_REPORT_EVENT, openSheet);
    return () => window.removeEventListener(OPEN_BUG_REPORT_EVENT, openSheet);
  }, []);

  if (!session) return null;

  function resetAndClose() {
    setOpen(false);
    setDescription("");
    setScreenshot(null);
    setMessage(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!description.trim()) {
      setMessage({ type: "error", text: EMPTY_MESSAGE_ERROR });
      return;
    }
    setMessage(null);
    setSubmitting(true);
    try {
      const body = new FormData();
      body.append("message", description);
      if (screenshot) {
        body.append("screenshot", await prepareFileForUpload(screenshot));
      }
      const res = await fetch("/api/report-bug", { method: "POST", body });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(json.error || "ส่งแจ้งปัญหาไม่สำเร็จ");
      }
      setMessage({ type: "success", text: "ส่งแล้ว! เบนซ์จะเห็นข้อความนี้ใน Slack" });
      setDescription("");
      setScreenshot(null);
      setTimeout(() => resetAndClose(), 1600);
    } catch (err) {
      setMessage({ type: "error", text: err instanceof Error ? err.message : "ส่งแจ้งปัญหาไม่สำเร็จ" });
    } finally {
      setSubmitting(false);
    }
  }

  const sent = message?.type === "success";
  // The blank-message check belongs to the field; anything else (a failed
  // send) is about the whole report and shows as a notice.
  const fieldError = message?.type === "error" && message.text === EMPTY_MESSAGE_ERROR ? message.text : null;
  const sendError = message?.type === "error" && !fieldError ? message.text : null;

  return (
    <>
      {/* Bottom-right, above the 64px mobile tab bar. Pages with a sticky
          action bar leave the right 4.5rem free for it. */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="ติดต่อเบนซ์เพื่อแจ้งปัญหา"
        aria-haspopup="dialog"
        className="group fixed bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-3 z-40 flex h-16 w-16 items-center justify-center rounded-full outline-none transition-transform duration-200 hover:-translate-y-1 focus-visible:ring-[3px] focus-visible:ring-[var(--brand)] active:translate-y-0 active:scale-95 md:bottom-4 md:right-4 md:h-[4.5rem] md:w-[4.5rem]"
      >
        <span className="pointer-events-none absolute -top-8 right-0 whitespace-nowrap rounded-[8px] bg-[var(--surface)] px-2.5 py-1 text-[12px] font-bold text-[var(--brand-deep)] shadow-[var(--overlay-shadow)] transition-all duration-200 md:translate-y-1 md:opacity-0 md:group-hover:translate-y-0 md:group-hover:opacity-100 md:group-focus-visible:translate-y-0 md:group-focus-visible:opacity-100">
          ติดต่อเบนซ์
        </span>
        <BilliMascot mood="idle" size="sm" decorative className="billi-mascot--contact w-14 md:w-16" />
      </button>

      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4">
          {/* dimmed backdrop */}
          <div className="absolute inset-0 bg-[var(--scrim)]" onClick={resetAndClose} />

          <form
            onSubmit={handleSubmit}
            role="dialog"
            aria-modal="true"
            aria-label="แจ้งปัญหา"
            onKeyDown={(e) => {
              if (e.key === "Escape") resetAndClose();
            }}
            className="relative z-10 flex max-h-[calc(100dvh-24px)] w-full max-w-[520px] flex-col rounded-t-[24px] bg-[var(--surface)] shadow-[var(--overlay-shadow)] md:max-h-[calc(100dvh-32px)] md:max-w-[700px] md:rounded-[24px]"
          >
            {/* drag handle, mobile bottom-sheet affordance */}
            <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-[#7A8C87] md:hidden" aria-hidden="true" />

            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-2">
              <h2 className="text-[20px] font-bold text-[var(--ink)]">แจ้งปัญหา / บัค</h2>
              <IconButton icon="close" label="ปิด" variant="secondary" onClick={resetAndClose} />
            </div>

            {sent ? (
              <div className="grid justify-items-center gap-2 overflow-auto px-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))] pt-4 text-center" role="status">
                <BilliMascot mood="success" size="md" decorative className="w-28" />
                <p className="text-[19px] font-bold text-[var(--ink)]">ส่งแล้ว ขอบคุณนะ</p>
                <p className="text-[13px] text-[var(--muted)]">เบนซ์จะเห็นข้อความนี้ใน Slack</p>
              </div>
            ) : (
              <>
                <div className="grid min-h-0 content-start gap-3 overflow-auto px-4 py-3.5">
                  <div className="rounded-[14px] bg-[var(--page)] p-[11px]">
                    <p className="text-[15px] font-bold text-[var(--ink)]">ส่งถึง เบนซ์</p>
                    <p className="text-[13px] text-[var(--muted)]">ผ่าน Slack ทันทีที่กดส่ง</p>
                  </div>
                  <BilliMascot mood="hello" size="sm" decorative className="w-[84px]" />

                  <div
                    className={`border-b border-[var(--line)] pb-1 ${fieldError ? "-mx-2 rounded-[10px] bg-[var(--pink)] px-2 shadow-[0_2px_0_var(--danger)]" : ""}`}
                  >
                    <label htmlFor="bug-report-description" className="block pt-1.5 text-[13px] font-bold text-[var(--ink)]">
                      อธิบายปัญหา
                    </label>
                    <textarea
                      id="bug-report-description"
                      maxLength={2000}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      placeholder={'อธิบายปัญหาที่เจอ เช่น "OCR อ่านยอดเงินผิด" หรือ "กดยืนยันแล้วหน้าจอค้าง"'}
                      rows={3}
                      required
                      aria-invalid={fieldError ? true : undefined}
                      aria-describedby={fieldError ? "bug-report-description-error" : undefined}
                      className="mt-1 block w-full resize-y rounded-[10px] border border-transparent bg-transparent px-2 py-2 text-[16px] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:bg-[var(--mint)] focus:outline-none"
                    />
                    {fieldError && (
                      <p id="bug-report-description-error" className="flex items-center gap-1.5 pb-1 text-[13px] font-bold text-[var(--danger)]">
                        <Icon name="warning" size={15} />
                        {fieldError}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className={buttonClass("ghost", "md", "w-full min-w-0 text-[var(--ink)]")}
                  >
                    <Icon name={screenshot ? "image" : "attach"} size={19} />
                    <span className="truncate">{screenshot ? screenshot.name : "แนบภาพหน้าจอ"}</span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => setScreenshot(e.target.files?.[0] ?? null)}
                  />

                  {sendError && (
                    <Notice tone="error" role="alert">
                      {sendError}
                    </Notice>
                  )}
                </div>

                <div className="shrink-0 border-t border-[var(--line)] px-4 pb-[calc(14px+env(safe-area-inset-bottom))] pt-2 md:pb-4">
                  <button
                    type="submit"
                    disabled={submitting}
                    className={buttonClass("primary", "lg", "w-full active:scale-[0.97] disabled:active:scale-100")}
                  >
                    {submitting ? "กำลังส่ง..." : "ส่ง"}
                  </button>
                </div>
              </>
            )}
          </form>
        </div>
      )}
    </>
  );
}
