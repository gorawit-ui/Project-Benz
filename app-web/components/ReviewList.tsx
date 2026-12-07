"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { ExpenseRow } from "@/lib/sheets";
import ReceiptViewer, { ReceiptThumb } from "./ReceiptViewer";
import EditExpenseDialog from "./EditExpenseDialog";
import { BlurFade } from "./magic";
import { ActionButton, CategoryIcon, DuplicateBadge, EmptyState, Group, ILLUSTRATION, Icon, IconButton, Notice, Skeleton, StatusBadge } from "./ui";

type NeedsFixItem = { monthTab: string; row: ExpenseRow };

/**
 * Desktop (≥768px) shows the A+B master–detail layout: a compact list on the
 * left and the chosen bill's receipt + fields + actions on the right. Phones
 * get one full card per bill. Only one of the two is rendered, so ids,
 * labels and buttons never exist twice in the DOM.
 */
const DESKTOP_QUERY = "(min-width: 768px)";
function subscribeDesktop(onChange: () => void) {
  const mq = window.matchMedia(DESKTOP_QUERY);
  mq.addEventListener("change", onChange);
  return () => mq.removeEventListener("change", onChange);
}
function useIsDesktop() {
  return useSyncExternalStore(
    subscribeDesktop,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => false,
  );
}

function formatBaht(value: number) {
  return `฿${value.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "2026-12-02" → "02/12/2569" for display; anything else is shown as stored. */
function formatBillDate(value: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "");
  return m ? `${m[3]}/${m[2]}/${Number(m[1]) + 543}` : value;
}

const checkboxClass = "h-5 w-5 shrink-0 cursor-pointer rounded accent-[var(--brand)]";

/**
 * Floating, auto-dismissing confirmation (≥54px, with a close button).
 * Phones: just above the bottom tab bar — at bottom-6 it rendered underneath
 * it and was never seen — and clear of the Billi button on the right.
 * Desktop: top-right.
 */
function Toast({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div className="pointer-events-none fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] left-4 right-[5.25rem] z-50 md:bottom-auto md:left-auto md:right-[22px] md:top-[76px] md:w-[min(390px,calc(100%-44px))]">
      <div
        role="status"
        aria-live="polite"
        className="pointer-events-auto flex min-h-[54px] items-center gap-2.5 rounded-[14px] bg-[#E8F3EE] py-1.5 pl-3 pr-1.5 text-[15px] font-bold text-[var(--brand-deep)] shadow-[var(--overlay-shadow)]"
      >
        <Icon name="review" size={22} />
        <span className="min-w-0 flex-1">{message}</span>
        <IconButton icon="close" label="ปิดข้อความ" onClick={onClose} />
      </div>
    </div>
  );
}

/** Two-column label/value summary (the A+B "entry-summary"). */
function SummaryGrid({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-[13px]">
      {items.map((item) => (
        <div key={item.label} className="min-w-0 border-t border-[var(--line)] py-2.5">
          <dt className="mb-0.5 text-[13px] text-[var(--muted)]">{item.label}</dt>
          <dd className="text-[15px] font-bold leading-snug text-[var(--ink)] [overflow-wrap:anywhere]">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function CardTitle({ row }: { row: ExpenseRow }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-[17px] font-bold leading-snug text-[var(--ink)] [overflow-wrap:anywhere]">{row.supplierNameTh}</h3>
        {row.supplierNameEn && <p className="text-[13px] text-[var(--muted)]">{row.supplierNameEn}</p>}
      </div>
      <StatusBadge status={row.status} />
    </div>
  );
}

function LoadProblem({ title, description, onRetry }: { title: string; description: string; onRetry: () => void }) {
  return (
    <Group className="grid gap-4">
      {/* eslint-disable-next-line @next/next/no-img-element -- static illustration */}
      <img src={ILLUSTRATION.errorGeneral} alt="" className="mx-auto h-[115px] w-[145px] object-contain" />
      <Notice tone="error" title={title} role="alert">
        {description}
      </Notice>
      <ActionButton size="lg" onClick={onRetry} className="w-full md:w-auto md:justify-self-center md:px-10">
        <Icon name="refresh" size={20} />
        ลองใหม่
      </ActionButton>
    </Group>
  );
}

export default function ReviewList() {
  const [view, setView] = useState<"pending" | "needsFix">("pending");
  const [needsFix, setNeedsFix] = useState<NeedsFixItem[] | null>(null);
  const [needsFixError, setNeedsFixError] = useState<string | null>(null);
  const [editing, setEditing] = useState<NeedsFixItem | null>(null);
  const [rows, setRows] = useState<ExpenseRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [months, setMonths] = useState<string[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<string>("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Desktop only: which bill the right-hand preview shows.
  const [activeId, setActiveId] = useState<string | null>(null);
  const isDesktop = useIsDesktop();

  /** Floating confirmation that auto-dismisses — reset the timer on each call so two approvals in quick succession don't cut the toast short. */
  function showToast(message: string) {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToast(message);
    toastTimeoutRef.current = setTimeout(() => setToast(null), 2500);
  }

  function closeToast() {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToast(null);
  }

  useEffect(() => {
    return () => {
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    };
  }, []);

  async function load(month: string) {
    setError(null);
    try {
      const url = month ? `/api/expenses?month=${encodeURIComponent(month)}` : "/api/expenses";
      const res = await fetch(url);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "โหลดข้อมูลไม่สำเร็จ");
      }
      const data = await res.json();
      setRows(data.rows as ExpenseRow[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "อุ๊ปส์ มีบางอย่างไม่เรียบร้อย ลองใหม่อีกทีนะ");
    }
  }

  /** Bills sent back for fixing, across every month — a bill sent back last month still needs fixing now. */
  async function loadNeedsFix() {
    try {
      const res = await fetch("/api/expenses/needs-fix");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "โหลดรายการที่ต้องแก้ไขไม่สำเร็จ");
      setNeedsFixError(null);
      setNeedsFix(data.items as NeedsFixItem[]);
    } catch (err) {
      setNeedsFixError(err instanceof Error ? err.message : "โหลดรายการที่ต้องแก้ไขไม่สำเร็จ");
    }
  }

  useEffect(() => {
    (async () => {
      await Promise.resolve(); // let the first render commit before loading
      await loadNeedsFix();
    })();
  }, []);

  useEffect(() => {
    // Initial load: fetch the month list, default selection to the first
    // (most-recent) entry, then load that month's rows. If the month list
    // comes back empty, fall back to fetching with no `month` param (server
    // defaults to the current month).
    (async () => {
      try {
        const res = await fetch("/api/expenses/months");
        if (res.ok) {
          const data = await res.json();
          const list = (data.months ?? []) as string[];
          setMonths(list);
          if (list.length > 0) {
            setSelectedMonth(list[0]);
            await load(list[0]);
            return;
          }
        }
      } catch {
        // fall through to unscoped load below
      }
      await load("");
    })();
  }, []);

  async function handleMonthChange(month: string) {
    setSelectedMonth(month);
    setRows(null);
    setSelectedIds(new Set());
    await load(month);
  }

  /** Does the actual status-update call for one row — no reload, callers decide when to reload (so a bulk action doesn't refetch once per row). */
  async function updateOne(id: string, status: "ตรวจแล้ว" | "ต้องแก้ไข"): Promise<boolean> {
    const res = await fetch(`/api/expenses/${encodeURIComponent(id)}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status, note: noteDrafts[id] ?? "", monthTab: selectedMonth }),
    });
    return res.ok;
  }

  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  // A failed approve/send-back is shown above the list, not instead of it:
  // `error` is for "the list itself couldn't load" and replaced the whole
  // page, while load() clears it — so bulk failures vanished on reload.
  const [actionError, setActionError] = useState<string | null>(null);

  async function setStatus(id: string, status: "ตรวจแล้ว" | "ต้องแก้ไข") {
    // Sending a bill back without saying why leaves whoever fixes it
    // guessing — ask for the reason right where it's typed.
    if (status === "ต้องแก้ไข" && !(noteDrafts[id] ?? "").trim()) {
      setRowErrors((prev) => ({ ...prev, [id]: "ใส่เหตุผลที่ต้องแก้ไขในช่องหมายเหตุก่อน" }));
      return;
    }
    setRowErrors((prev) => ({ ...prev, [id]: "" }));
    setActionError(null);
    setBusyId(id);
    try {
      const ok = await updateOne(id, status);
      if (!ok) throw new Error("อัปเดตสถานะไม่สำเร็จ");
      if (status === "ตรวจแล้ว") showToast("ตรวจแล้วเรียบร้อย");
      else {
        showToast("ส่งกลับให้แก้ไขแล้ว");
        void loadNeedsFix();
      }
      await load(selectedMonth);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "อัปเดตสถานะไม่สำเร็จ ลองใหม่อีกครั้ง");
    } finally {
      setBusyId(null);
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll(ids: string[]) {
    setSelectedIds((prev) => (prev.size === ids.length ? new Set() : new Set(ids)));
  }

  /** Approves every selected row in parallel — one reload at the end, not one per row. */
  async function bulkApprove() {
    if (selectedIds.size === 0) return;
    setBulkBusy(true);
    setActionError(null);
    try {
      const ids = Array.from(selectedIds);
      const results = await Promise.all(ids.map((id) => updateOne(id, "ตรวจแล้ว")));
      const failedIds = ids.filter((_, i) => !results[i]);
      if (failedIds.length < ids.length) {
        showToast(`ตรวจแล้วเรียบร้อย ${ids.length - failedIds.length} รายการ`);
      }
      // Keep the failed ones selected so a retry is one tap.
      setSelectedIds(new Set(failedIds));
      await load(selectedMonth);
      // Set after the reload — load() resets errors, which used to wipe this message.
      if (failedIds.length > 0) {
        setActionError(`อนุมัติไม่สำเร็จ ${failedIds.length} จาก ${ids.length} รายการ (ยังเลือกค้างไว้) — กด "ตรวจแล้วที่เลือก" อีกครั้งเพื่อลองใหม่`);
      }
    } finally {
      setBulkBusy(false);
    }
  }

  // ------------------------------------------------------------ shared chrome

  const tabClass = (active: boolean) =>
    `min-h-11 rounded-[11px] px-3 text-[15px] font-bold transition-colors duration-150 ${
      active ? "bg-white text-[var(--brand-deep)] shadow-sm" : "text-[#3E5158] hover:text-[var(--ink)]"
    }`;

  const viewTabs = (
    <div role="tablist" aria-label="มุมมองรายการ" className="grid grid-cols-2 gap-[3px] rounded-[14px] bg-[#E3EBEF] p-[3px]">
      <button type="button" role="tab" aria-selected={view === "pending"} onClick={() => setView("pending")} className={tabClass(view === "pending")}>
        รอตรวจ
      </button>
      <button type="button" role="tab" aria-selected={view === "needsFix"} onClick={() => setView("needsFix")} className={tabClass(view === "needsFix")}>
        ต้องแก้ไข{needsFix && needsFix.length > 0 ? ` (${needsFix.length})` : ""}
      </button>
    </div>
  );

  const editDialog = editing && (
    <EditExpenseDialog
      row={editing.row}
      monthTab={editing.monthTab}
      onClose={() => setEditing(null)}
      onSaved={() => {
        setEditing(null);
        showToast("แก้ไขแล้ว ส่งกลับไปรอตรวจ");
        void loadNeedsFix();
        void load(selectedMonth);
      }}
    />
  );

  // Floating, auto-dismissing confirmation — rendered whatever branch the
  // list is in so it stays visible across the reload that follows a
  // successful approve (including the "no pending left" state the list
  // lands on once the last row is approved).
  const toastElement = toast ? <Toast message={toast} onClose={closeToast} /> : null;

  const wrap = (body: ReactNode) => (
    <div className="space-y-4">
      {toastElement}
      {viewTabs}
      {body}
    </div>
  );

  // ------------------------------------------------------------ ต้องแก้ไข tab

  if (view === "needsFix") {
    return wrap(
      <>
        {editDialog}
        {needsFixError ? (
          <LoadProblem title={needsFixError} description="ลองใหม่เพื่อโหลดรายการที่ต้องแก้ไขอีกครั้ง" onRetry={() => void loadNeedsFix()} />
        ) : needsFix === null ? (
          <Group className="grid gap-3" aria-label="กำลังโหลด">
            <Skeleton className="h-[13px] w-full" />
            <Skeleton className="h-[13px] w-2/3" />
            <Skeleton className="h-12 w-[78%]" />
          </Group>
        ) : needsFix.length === 0 ? (
          <Group>
            <EmptyState illustration={ILLUSTRATION.emptyNeedsFix} title="ไม่มีรายการที่ต้องแก้ไข" />
          </Group>
        ) : (
          needsFix.map((item, index) => (
            <BlurFade key={item.monthTab + item.row.id} index={index} className="rounded-[22px] bg-[var(--surface)] p-4">
              <div data-needs-fix-card={item.row.id} className="space-y-3">
                <CardTitle row={item.row} />
                {item.row.expenseDetail && <p className="text-[13px] text-[var(--muted)]">{item.row.expenseDetail}</p>}
                <SummaryGrid
                  items={[
                    { label: "รหัสรายการ", value: item.row.id },
                    { label: "เดือน", value: item.monthTab },
                    { label: "ยอดรวม", value: <span className="tabular-nums">{formatBaht(item.row.grandTotal)}</span> },
                    { label: "ผู้บันทึก", value: item.row.recordedBy },
                  ]}
                />
                <Notice tone="error">
                  เหตุผล: {item.row.note || "ไม่ได้ระบุ"}
                  {item.row.reviewedBy ? ` — ${item.row.reviewedBy}` : ""}
                </Notice>
                <ActionButton size="lg" onClick={() => setEditing(item)} className="w-full">
                  <Icon name="edit" size={20} />
                  แก้ไขแล้วส่งตรวจใหม่
                </ActionButton>
              </div>
            </BlurFade>
          ))
        )}
      </>,
    );
  }

  // ------------------------------------------------------------ รอตรวจ tab

  const monthRow = months.length > 0 && (
    <div className="flex min-h-[52px] items-center justify-between gap-3 border-b border-[var(--line)]">
      <label htmlFor="review-month" className="text-[13px] font-bold text-[var(--muted)]">
        รอบเดือน
      </label>
      <span className="relative">
        <select
          id="review-month"
          aria-label="เลือกเดือน"
          value={selectedMonth}
          onChange={(e) => handleMonthChange(e.target.value)}
          className="min-h-11 cursor-pointer appearance-none rounded-[10px] bg-transparent py-2 pl-2 pr-7 text-right text-[16px] text-[var(--ink)] focus:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)]"
        >
          {months.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <span className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-[var(--ink)]">
          <Icon name="chevron-down" size={18} />
        </span>
      </span>
    </div>
  );

  if (error) {
    return wrap(
      <>
        {monthRow}
        <LoadProblem title={error} description="ลองใหม่เพื่อโหลดรายการตรวจทานอีกครั้ง" onRetry={() => void load(selectedMonth)} />
      </>,
    );
  }

  if (rows === null) {
    return wrap(
      <>
        {monthRow}
        <div className="space-y-4" aria-label="กำลังโหลด">
          {[0, 1].map((i) => (
            <Group key={i} className="grid gap-3">
              <Skeleton className="h-[13px] w-full" />
              <Skeleton className="h-[13px] w-2/3" />
              <Skeleton className="h-[13px] w-1/2" />
              <Skeleton className="h-12 w-[78%]" />
            </Group>
          ))}
          <p className="sr-only">กำลังโหลดรายการรอตรวจ...</p>
        </div>
      </>,
    );
  }

  const pending = rows.filter((r) => r.status === "รอตรวจ");

  if (pending.length === 0) {
    return wrap(
      <>
        {monthRow}
        {/* Nothing pending is good news — the old blank-looking line read
            like an error rather than "you're done". */}
        <Group>
          <EmptyState illustration={ILLUSTRATION.emptyReviewDone} title="ตรวจครบทุกรายการแล้ว" />
        </Group>
      </>,
    );
  }

  const pendingIds = pending.map((r) => r.id);
  const allSelected = selectedIds.size > 0 && selectedIds.size === pendingIds.length;
  const active = pending.find((r) => r.id === activeId) ?? pending[0];

  const bulkBar = (
    <Group className="flex items-center justify-between gap-3">
      <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2.5 text-[13px] font-bold text-[var(--ink)]">
        <input type="checkbox" checked={allSelected} onChange={() => toggleSelectAll(pendingIds)} className={checkboxClass} />
        {selectedIds.size > 0 ? `เลือกแล้ว ${selectedIds.size}/${pendingIds.length}` : `เลือกทั้งหมด (${pendingIds.length} รายการ)`}
      </label>
      <ActionButton size="lg" disabled={selectedIds.size === 0 || bulkBusy} onClick={() => void bulkApprove()} className="shrink-0 !px-3.5">
        {bulkBusy ? "กำลังอนุมัติ..." : `ตรวจแล้วที่เลือก (${selectedIds.size})`}
      </ActionButton>
    </Group>
  );

  const selectRow = (row: ExpenseRow) => (
    <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2.5 text-[13px] font-bold text-[var(--ink)]">
      <input
        type="checkbox"
        checked={selectedIds.has(row.id)}
        onChange={() => toggleSelected(row.id)}
        aria-label={`เลือกรายการของ ${row.supplierNameTh || row.id}`}
        className={checkboxClass}
      />
      เลือกรายการ {row.id}
    </label>
  );

  /* Saved with a duplicate warning (the user confirmed it at entry) — the
     reviewer is the one who has to cross-check. */
  const duplicate = (row: ExpenseRow) =>
    row.duplicateWarning ? (
      <div>
        <DuplicateBadge>{row.duplicateWarning}</DuplicateBadge>
      </div>
    ) : null;

  const savedNote = (row: ExpenseRow) =>
    row.note ? <p className="rounded-[10px] bg-[var(--surface-subtle)] px-3 py-1.5 text-[13px] text-[var(--muted)]">หมายเหตุ: {row.note}</p> : null;

  const summary = (row: ExpenseRow, largeTotal: boolean) => (
    <SummaryGrid
      items={[
        { label: "รหัสรายการ", value: row.id },
        { label: "ประเภทเงิน", value: row.fundType },
        { label: "วันที่ในบิล", value: <span className="tabular-nums">{formatBillDate(row.billDate)}</span> },
        {
          label: "ยอดรวม",
          value: (
            <span className={`tabular-nums ${largeTotal ? "text-[24px] leading-tight text-[var(--brand-deep)]" : ""}`}>{formatBaht(row.grandTotal)}</span>
          ),
        },
        { label: "ผู้บันทึก", value: row.recordedBy },
        { label: "เลขที่เอกสาร", value: row.documentNumber },
        {
          label: "หมวดหมู่",
          value: (
            <span className="mt-0.5 flex items-center gap-2">
              <CategoryIcon category={row.odooCategory} size={28} />
              <span className="min-w-0">{row.odooCategory}</span>
            </span>
          ),
        },
      ]}
    />
  );

  /* Note field full-width above, both action buttons below — a growing input
     plus two buttons all on one row was cramped enough on a phone to visibly
     cut the second button off-screen instead of wrapping cleanly. */
  const noteAndActions = (row: ExpenseRow, sideBySide: boolean) => {
    const rowError = rowErrors[row.id];
    return (
      <div className="space-y-3">
        <div>
          <label htmlFor={`review-note-${row.id}`} className="block text-[13px] font-bold text-[var(--ink)]">
            หมายเหตุ
          </label>
          <textarea
            id={`review-note-${row.id}`}
            rows={2}
            placeholder="ต้องใส่ถ้าส่งกลับให้แก้ไข"
            aria-label={`หมายเหตุสำหรับ ${row.id}`}
            aria-invalid={rowError ? true : undefined}
            aria-describedby={rowError ? `review-note-error-${row.id}` : undefined}
            className="mt-1 block min-h-[60px] w-full resize-y rounded-t-[10px] border-0 border-b border-[var(--field-line)] bg-transparent px-2 py-2 text-[16px] text-[var(--ink)] placeholder:text-right placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:bg-[var(--mint)] focus:outline-none aria-[invalid=true]:border-b-2 aria-[invalid=true]:border-[var(--danger)] aria-[invalid=true]:bg-[var(--pink)]"
            value={noteDrafts[row.id] ?? ""}
            onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [row.id]: e.target.value }))}
          />
          {rowError && (
            <p id={`review-note-error-${row.id}`} className="mt-1 flex items-center gap-1.5 text-[13px] font-bold text-[var(--danger)]">
              <Icon name="warning" size={15} />
              {rowError}
            </p>
          )}
        </div>
        <div className={`grid gap-2.5 ${sideBySide ? "grid-cols-2" : ""}`}>
          <ActionButton size="lg" disabled={busyId === row.id} onClick={() => setStatus(row.id, "ตรวจแล้ว")} className="w-full">
            <Icon name="check" size={20} />
            ตรวจแล้ว
          </ActionButton>
          <ActionButton size="lg" variant="quietDanger" disabled={busyId === row.id} onClick={() => setStatus(row.id, "ต้องแก้ไข")} className="w-full">
            <Icon name="edit" size={20} />
            ต้องแก้ไข
          </ActionButton>
        </div>
      </div>
    );
  };

  const receiptName = (row: ExpenseRow) => (row.documentNumber ? `ใบเสร็จ ${row.documentNumber}` : undefined);

  const actionErrorBanner = actionError && (
    <Notice tone="error" role="alert">
      {actionError}
    </Notice>
  );

  if (!isDesktop) {
    return wrap(
      <>
        {monthRow}
        {actionErrorBanner}
        {bulkBar}
        {pending.map((row, index) => (
          <BlurFade key={row.id} index={index} className="rounded-[22px] bg-[var(--surface)] p-4">
            <div data-review-card={row.id} data-review-detail={row.id} className="space-y-3">
              <CardTitle row={row} />
              {row.expenseDetail && <p className="text-[13px] text-[var(--muted)]">{row.expenseDetail}</p>}
              {duplicate(row)}
              {savedNote(row)}
              {selectRow(row)}
              {summary(row, true)}
              {/* The receipt itself gets its own tile rather than a cell in
                  the grid above: it's the one thing the reviewer actually has
                  to look at before approving, and the thumbnail is big enough
                  to recognise the bill without opening anything. */}
              {row.receiptFileLink && <ReceiptViewer link={row.receiptFileLink} label="ใบเสร็จ" name={receiptName(row)} />}
              {noteAndActions(row, false)}
            </div>
          </BlurFade>
        ))}
      </>,
    );
  }

  return wrap(
    <>
      {monthRow}
      {actionErrorBanner}
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start gap-[18px]">
        <div className="space-y-4">
          {bulkBar}
          {pending.map((row, index) => (
            <BlurFade key={row.id} index={index} className="rounded-[22px] bg-[var(--surface)] p-4">
              <div data-review-card={row.id} className="space-y-2.5">
                <button
                  type="button"
                  aria-pressed={row.id === active.id}
                  onClick={() => setActiveId(row.id)}
                  className="grid min-h-[47px] w-full grid-cols-[44px_minmax(0,1fr)_20px] items-center gap-[7px] rounded-[13px] bg-[#F0F5F7] px-2 py-1.5 text-left text-[var(--ink)] transition-colors hover:bg-[#E6EEF1] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)] aria-pressed:bg-[var(--mint)]"
                >
                  <ReceiptThumb link={row.receiptFileLink} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <strong className="block text-[15px] leading-snug">{row.supplierNameTh}</strong>
                    <small className="block text-[13px] text-[var(--muted)]">
                      {row.id}
                      {row.documentNumber ? ` · ${row.documentNumber}` : ""}
                    </small>
                    <small className="block text-[13px] tabular-nums text-[var(--muted)]">{formatBaht(row.grandTotal)}</small>
                  </span>
                  <Icon name="image" size={20} />
                </button>
                {duplicate(row)}
                <div className="flex items-center justify-between gap-3">
                  {selectRow(row)}
                  <StatusBadge status={row.status} />
                </div>
              </div>
            </BlurFade>
          ))}
        </div>

        <div className="sticky top-[132px]">
          <Group key={active.id} data-review-detail={active.id} className="grid grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)] items-start gap-3">
            <div>
              {active.receiptFileLink ? (
                <ReceiptViewer link={active.receiptFileLink} label="ใบเสร็จ" variant="large" />
              ) : (
                <div className="grid min-h-[220px] place-items-center gap-2 rounded-[14px] bg-[#EFF4F6] p-[11px] text-center text-[13px] text-[var(--muted)]">
                  <Icon name="receipt-doc" size={40} />
                  ไม่มีไฟล์ใบเสร็จ
                </div>
              )}
            </div>
            <div className="min-w-0 space-y-3">
              <CardTitle row={active} />
              {active.expenseDetail && <p className="text-[13px] text-[var(--muted)]">{active.expenseDetail}</p>}
              {savedNote(active)}
              {summary(active, false)}
              {noteAndActions(active, true)}
            </div>
          </Group>
        </div>
      </div>
    </>,
  );
}
