"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import type { ExpenseRow } from "@/lib/sheets";
import ReceiptViewer from "./ReceiptViewer";
import { BlurFade, NumberTicker } from "./magic";
import {
  ActionButton,
  CategoryIcon,
  EmptyState,
  Group,
  ILLUSTRATION,
  Icon,
  IconButton,
  Notice,
  Skeleton,
  StatusBadge,
  buttonClass,
} from "./ui";

// Monthly petty-cash threshold, mirrored from the classification logic used
// elsewhere in the app (see docs). Kept as a local constant rather than an
// import so this page has zero dependency on lib/* files that are being
// touched by a parallel task.
const PETTY_CASH_MONTHLY_LIMIT = 20000;

const OOPS = "อุ๊ปส์ มีบางอย่างไม่เรียบร้อย ลองใหม่อีกทีนะ";

function formatBaht(n: number): string {
  return "฿" + n.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatCompactBaht(n: number): string {
  return "฿" + n.toLocaleString("th-TH", { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

/** "2026-11-26" → "26/11/2569" (Buddhist year, as on Thai bills); anything else is shown as is. */
function formatThaiDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${Number(m[1]) + 543}` : iso;
}

/** "[EXP00000000025] ค่าใช้จ่ายในการเดินทาง" → "ค่าใช้จ่ายในการเดินทาง" (the code stays in the title / detail panel). */
function categoryName(category: string): string {
  return category.replace(/^\[[^\]]*\]\s*/, "").trim() || category;
}

function categoryCode(category: string): string {
  return /^\[([^\]]*)\]/.exec(category)?.[1] ?? "";
}

function sumGrandTotal(rows: ExpenseRow[]): number {
  return rows.reduce((acc, r) => acc + r.grandTotal, 0);
}

/** Native select drawn as the value half of an A+B row (right-aligned text + chevron). */
const rowSelectClass =
  "block min-h-11 w-full min-w-0 cursor-pointer appearance-none rounded-[10px] border border-transparent bg-transparent py-2 pl-2 pr-7 text-right text-[16px] text-[var(--ink)] [text-align-last:right] focus:border-[var(--brand)] focus:bg-[var(--mint)] focus:outline-none";

function SelectChevron() {
  return (
    <span className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-[var(--ink)]">
      <Icon name="chevron-down" size={18} />
    </span>
  );
}

/** Label-left / value-right row with a divider, used by the month picker and the filters. */
function FilterRow({ label, htmlFor, children, className = "" }: { label: string; htmlFor: string; children: ReactNode; className?: string }) {
  return (
    <div className={`flex min-h-[52px] min-w-0 items-center justify-between gap-3 border-b border-[var(--line)] ${className}`}>
      <label htmlFor={htmlFor} className="shrink-0 text-[13px] font-bold text-[var(--muted)]">
        {label}
      </label>
      <div className="relative min-w-0 flex-1">{children}</div>
    </div>
  );
}

export default function DashboardView() {
  const [rows, setRows] = useState<ExpenseRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [vendorSearch, setVendorSearch] = useState<string>("");
  const [months, setMonths] = useState<string[]>([]);
  const [selectedMonth, setSelectedMonth] = useState<string>("");
  const [repaymentBusyId, setRepaymentBusyId] = useState<string | null>(null);
  const [repaymentError, setRepaymentError] = useState<string | null>(null);
  // Default view excludes ยกเลิก (day-to-day list); switching this to
  // "ยกเลิก" is the "log" of cancelled entries the product owner asked for —
  // a dedicated place to look them up rather than mixed into the normal list.
  const [statusFilter, setStatusFilter] = useState<"" | "ยกเลิก">("");
  // The row currently shown in the cancel modal (null = closed) — a modal
  // rather than an inline row, so it doesn't force the already-wide table
  // even wider on a phone.
  const [cancelModalRow, setCancelModalRow] = useState<ExpenseRow | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelBusyId, setCancelBusyId] = useState<string | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  // Row shown in the details sheet (mobile) / right panel (desktop). Kept as
  // an id so the panel always reads the latest copy of the row (repayment
  // toggles update it in place).
  const [detailId, setDetailId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showAllCategories, setShowAllCategories] = useState(false);
  const toastTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Floating confirmation that auto-dismisses. */
  function showToast(message: string) {
    if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    setToast(message);
    toastTimeoutRef.current = setTimeout(() => setToast(null), 2500);
  }

  useEffect(() => {
    return () => {
      if (toastTimeoutRef.current) clearTimeout(toastTimeoutRef.current);
    };
  }, []);

  async function loadRows(month: string) {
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
      setError(err instanceof Error ? err.message : OOPS);
    }
  }

  useEffect(() => {
    // Initial load: fetch the month list, default selection to the first
    // (most-recent) entry, then load that month's rows. If the month list
    // comes back empty, fall back to fetching with no `month` param (server
    // defaults to the current month).
    (async () => {
      setError(null);
      try {
        const res = await fetch("/api/expenses/months");
        if (res.ok) {
          const data = await res.json();
          const list = (data.months ?? []) as string[];
          setMonths(list);
          if (list.length > 0) {
            setSelectedMonth(list[0]);
            await loadRows(list[0]);
            return;
          }
        }
      } catch {
        // fall through to unscoped load below
      }
      await loadRows("");
    })();
  }, []);

  async function handleMonthChange(month: string) {
    setSelectedMonth(month);
    setRows(null);
    setDetailId(null);
    await loadRows(month);
  }

  async function handleToggleRepayment(row: ExpenseRow) {
    const nextStatus = row.repaymentStatus === "จ่ายคืนแล้ว" ? "ยังไม่จ่ายคืน" : "จ่ายคืนแล้ว";
    setRepaymentError(null);
    setRepaymentBusyId(row.id);
    // Optimistic update so the ค้างจ่ายคืน total reacts immediately.
    setRows((prev) => (prev ?? []).map((r) => (r.id === row.id ? { ...r, repaymentStatus: nextStatus } : r)));
    try {
      const res = await fetch(`/api/expenses/${encodeURIComponent(row.id)}/repayment-status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repaymentStatus: nextStatus, monthTab: selectedMonth }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "อัปเดตสถานะจ่ายคืนไม่สำเร็จ");
      }
    } catch (err) {
      // Revert on failure.
      setRows((prev) => (prev ?? []).map((r) => (r.id === row.id ? { ...r, repaymentStatus: row.repaymentStatus } : r)));
      setRepaymentError(err instanceof Error ? err.message : OOPS);
    } finally {
      setRepaymentBusyId(null);
    }
  }

  function openCancelModal(row: ExpenseRow) {
    setDetailId(null);
    setCancelError(null);
    setCancelReason("");
    setCancelModalRow(row);
  }

  function closeCancelModal() {
    setCancelModalRow(null);
    setCancelReason("");
  }

  /**
   * Cancels a row (sets status ยกเลิก + the reason in the same "หมายเหตุ"
   * column every other status change uses) rather than deleting it — it
   * stays in the sheet as a permanent record ("Log"), just excluded from
   * every total (petty-cash used, category breakdown, advance/repayment)
   * from here on. A corrected re-entry is a fresh submission through the
   * normal capture flow, which naturally gets its own next sequential id —
   * this row's old id is never reused.
   */
  async function confirmCancel(row: ExpenseRow) {
    const reason = cancelReason.trim();
    if (!reason) {
      setCancelError("กรุณาระบุเหตุผลที่ยกเลิก");
      return;
    }
    setCancelError(null);
    setCancelBusyId(row.id);
    const previousStatus = row.status;
    // Optimistic update so totals react immediately.
    setRows((prev) =>
      (prev ?? []).map((r) => (r.id === row.id ? { ...r, status: "ยกเลิก", note: reason } : r))
    );
    try {
      const res = await fetch(`/api/expenses/${encodeURIComponent(row.id)}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ยกเลิก", note: reason, monthTab: selectedMonth }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "ยกเลิกรายการไม่สำเร็จ");
      }
      closeCancelModal();
      showToast("ยกเลิกรายการแล้ว");
    } catch (err) {
      // Revert on failure.
      setRows((prev) =>
        (prev ?? []).map((r) => (r.id === row.id ? { ...r, status: previousStatus, note: row.note } : r))
      );
      setCancelError(err instanceof Error ? err.message : OOPS);
    } finally {
      setCancelBusyId(null);
    }
  }

  // Cancelled rows never count toward any total below — cancelling returns
  // the amount to the petty-cash wallet and drops it out of the category
  // breakdown and the advance/repayment tracking, per the product owner.
  const pettyCashTotal = useMemo(
    () => sumGrandTotal((rows ?? []).filter((r) => r.fundType === "เงินสดย่อย" && r.status !== "ยกเลิก")),
    [rows]
  );

  const advanceRows = useMemo(
    () => (rows ?? []).filter((r) => r.fundType === "เงินทดรองจ่าย" && r.status !== "ยกเลิก"),
    [rows]
  );
  const unpaidAdvanceRows = useMemo(
    () => advanceRows.filter((r) => r.repaymentStatus !== "จ่ายคืนแล้ว"),
    [advanceRows]
  );
  const advanceTotal = useMemo(() => sumGrandTotal(unpaidAdvanceRows), [unpaidAdvanceRows]);
  const advanceByPerson = useMemo(() => {
    const totals = new Map<string, number>();
    for (const r of unpaidAdvanceRows) {
      totals.set(r.recordedBy, (totals.get(r.recordedBy) ?? 0) + r.grandTotal);
    }
    return [...totals.entries()].sort((a, b) => b[1] - a[1]);
  }, [unpaidAdvanceRows]);

  // Category totals — Odoo budgets per category aren't wired up yet, so this
  // is a simple "spent so far" total per category, not spent-vs-budget.
  const categoryTotals = useMemo(() => {
    const totals = new Map<string, { total: number; count: number }>();
    for (const r of rows ?? []) {
      if (r.status === "ยกเลิก") continue;
      const key = r.odooCategory || "(ไม่ระบุหมวดหมู่)";
      const entry = totals.get(key) ?? { total: 0, count: 0 };
      totals.set(key, { total: entry.total + r.grandTotal, count: entry.count + 1 });
    }
    return [...totals.entries()].sort((a, b) => b[1].total - a[1].total);
  }, [rows]);
  const visibleCategoryTotals = showAllCategories ? categoryTotals : categoryTotals.slice(0, 4);

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of rows ?? []) {
      if (r.odooCategory) set.add(r.odooCategory);
    }
    return [...set].sort((a, b) => a.localeCompare(b, "th"));
  }, [rows]);

  const filteredRows = useMemo(() => {
    const search = vendorSearch.trim().toLowerCase();
    return (rows ?? [])
      // Default view ("") is the everyday list and hides ยกเลิก entries;
      // picking "ยกเลิก" from the status filter is the dedicated "log" view
      // for looking them back up.
      .filter((r) => (statusFilter ? r.status === statusFilter : r.status !== "ยกเลิก"))
      .filter((r) => (categoryFilter ? r.odooCategory === categoryFilter : true))
      .filter((r) =>
        search
          ? r.supplierNameTh.toLowerCase().includes(search) || r.supplierNameEn.toLowerCase().includes(search)
          : true
      )
      .sort((a, b) => b.billDate.localeCompare(a.billDate));
  }, [rows, statusFilter, categoryFilter, vendorSearch]);

  const detailRow = detailId ? (rows ?? []).find((r) => r.id === detailId) ?? null : null;

  const monthSelect = months.length > 0 && (
    <FilterRow
      label="รอบเดือน"
      htmlFor="dashboard-month"
      className="md:max-w-[325px] md:rounded-[14px] md:border-b-0 md:bg-[var(--surface)] md:px-3"
    >
      <select
        id="dashboard-month"
        aria-label="เลือกเดือน"
        value={selectedMonth}
        onChange={(e) => handleMonthChange(e.target.value)}
        className={rowSelectClass}
      >
        {months.map((m) => (
          <option key={m} value={m}>
            {m}
          </option>
        ))}
      </select>
      <SelectChevron />
    </FilterRow>
  );

  // Floating, auto-dismissing confirmation — rendered in every branch below.
  // Phone: at the end of the page above the tab bar, kept left of the Billi
  // button; desktop: top-right corner (Billi lives bottom-right there).
  const toastElement = toast && (
    <div className="pointer-events-none fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] left-4 right-[92px] z-50 flex justify-start md:bottom-auto md:left-auto md:right-6 md:top-[132px]">
      <div
        role="status"
        aria-live="polite"
        className="mu-pop pointer-events-auto flex min-h-[54px] max-w-full items-center gap-2 rounded-[14px] bg-[var(--done)] py-1.5 pl-4 pr-1.5 text-[15px] font-bold text-white"
      >
        <Icon name="check" size={18} />
        <span className="min-w-0 flex-1">{toast}</span>
        <button
          type="button"
          aria-label="ปิดข้อความ"
          onClick={() => setToast(null)}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-[10px] text-white hover:bg-white/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <Icon name="close" size={18} />
        </button>
      </div>
    </div>
  );

  if (error) {
    return (
      <div className="space-y-4">
        {toastElement}
        {monthSelect}
        <Notice tone="error" role="alert" illustration={ILLUSTRATION.errorGeneral}>
          {error}
        </Notice>
      </div>
    );
  }

  if (rows === null) {
    return (
      <div className="space-y-4">
        {toastElement}
        {monthSelect}
        <p role="status" className="sr-only">กำลังโหลดภาพรวมค่าใช้จ่าย...</p>
        {[0, 1].map((i) => (
          <Group key={i} className="space-y-4 md:space-y-3">
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3.5 w-1/2 md:w-[48%]" />
            <Skeleton className="h-12 w-[78%]" />
          </Group>
        ))}
      </div>
    );
  }

  // A month with no bills at all (not even cancelled ones): one empty state
  // instead of a page of zeros.
  if (rows.length === 0) {
    return (
      <div className="space-y-4">
        {toastElement}
        {monthSelect}
        <Group>
          <EmptyState
            illustration={ILLUSTRATION.emptyMonth}
            title="เดือนนี้ยังไม่มีรายการ"
            description={`วงเงินสดย่อยยังเหลือเต็ม ${formatCompactBaht(PETTY_CASH_MONTHLY_LIMIT)} พอมีบิลเข้ามา จะขึ้นให้เห็นตรงนี้เลย`}
            action={
              <Link href="/" className={buttonClass("primary", "lg")}>
                + บันทึกบิล
              </Link>
            }
            className="py-4"
          />
        </Group>
      </div>
    );
  }

  const pettyCashPercent = PETTY_CASH_MONTHLY_LIMIT > 0 ? (pettyCashTotal / PETTY_CASH_MONTHLY_LIMIT) * 100 : 0;
  const pettyCashRemaining = PETTY_CASH_MONTHLY_LIMIT - pettyCashTotal;
  // The label alone never explained the consequence, so the app silently
  // switching a bill to เงินทดรองจ่าย came as a surprise. The note spells out
  // what happens next.
  const pettyCashTone =
    pettyCashPercent >= 100
      ? {
          bar: "var(--danger)",
          chip: "bg-[var(--danger)] text-white",
          icon: "warning" as const,
          label: "เต็มวงเงินแล้ว",
          note: "บิลใหม่เดือนนี้จะถูกตีเป็นเงินทดรองจ่ายให้อัตโนมัติ",
        }
      : pettyCashPercent >= 80
        ? {
            bar: "#A2600B",
            chip: "bg-[var(--pending-fill)] text-[var(--ink)]",
            icon: "clock" as const,
            label: "ใกล้เต็ม",
            note: `ใกล้เต็มแล้วนะ บิลที่เกินจากนี้จะถูกตีเป็นเงินทดรองจ่าย`,
          }
        : { bar: "var(--brand)", chip: "", icon: "check" as const, label: "", note: "" };
  const usedPercentLabel = `ใช้วงเงินสดย่อยไป ${Math.round(pettyCashPercent)}%`;
  const topCategory = categoryTotals[0];
  const isLog = statusFilter === "ยกเลิก";
  const filtersActive = Boolean(categoryFilter || vendorSearch);

  return (
    // Extra bottom room on phones so the last row's buttons scroll clear of
    // the floating Billi button.
    <div className="space-y-4 pb-16 md:space-y-[13px] md:pb-0">
      {toastElement}
      {monthSelect}

      {/* Money summary: three groups in one row on wide screens; the
          category group takes a full row between 768 and 1060px. */}
      <section aria-label="สรุปเดือนนี้" className="grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-[13px] min-[66.25rem]:grid-cols-[1.08fr_1fr_1fr]">
        {/* เงินสดย่อย */}
        <BlurFade className="relative min-w-0 overflow-hidden rounded-[22px] bg-[var(--mint)] p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[19px] font-bold text-[var(--ink)] md:text-[21px]">เงินสดย่อย</h2>
            {pettyCashTone.label && (
              <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-[6px] px-2 py-[5px] text-[13px] font-bold leading-none ${pettyCashTone.chip}`}>
                <Icon name={pettyCashTone.icon} size={14} />
                {pettyCashTone.label}
              </span>
            )}
          </div>
          <div className="mt-2 flex items-end justify-between gap-3">
            <NumberTicker
              value={pettyCashTotal}
              format={formatCompactBaht}
              className="whitespace-nowrap text-[36px] font-bold leading-[1.13] text-[var(--brand-deep)] md:text-[40px]"
            />
            <span className="mb-1.5 whitespace-nowrap text-[13px] text-[var(--muted)]">
              จาก {formatCompactBaht(PETTY_CASH_MONTHLY_LIMIT)}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={usedPercentLabel}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.min(100, Math.round(pettyCashPercent))}
            className="mt-3 h-2 overflow-hidden bg-[#DFE6E2]"
          >
            <div
              className="mu-grow-x h-full transition-[width,background-color] duration-700"
              style={{ width: `${Math.min(100, pettyCashPercent)}%`, background: pettyCashTone.bar }}
            />
          </div>
          <div className="mt-2 flex items-center justify-between gap-3 text-[13px]">
            <span className="font-bold text-[var(--muted)]">
              ใช้ไป <NumberTicker value={Math.round(pettyCashPercent)} format={(n) => `${Math.round(n)}%`} />
            </span>
            <span className="text-[var(--muted)]">
              เหลือ <NumberTicker value={pettyCashRemaining} format={formatCompactBaht} />
            </span>
          </div>
          {pettyCashTone.note && (
            <p className="mt-3 pr-16 text-[13px] font-bold text-[var(--warn)]">{pettyCashTone.note}</p>
          )}
          {/* eslint-disable-next-line @next/next/no-img-element -- small static decoration */}
          <img src={ILLUSTRATION.spotPettyCash} alt="" className="pointer-events-none absolute bottom-2 right-3 h-[54px] w-auto md:h-[64px]" />
        </BlurFade>

        {/* เงินทดรองจ่าย */}
        <BlurFade index={1} className="min-w-0 rounded-[22px] bg-[var(--surface)] p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[19px] font-bold text-[var(--ink)] md:text-[21px]">เงินทดรองจ่าย</h2>
            <div className="flex min-w-0 items-center gap-2">
              <span className="text-[13px] text-[var(--muted)]">ค้างจ่ายคืน {advanceByPerson.length} คน</span>
              {/* eslint-disable-next-line @next/next/no-img-element -- small static decoration */}
              <img src={ILLUSTRATION.spotAdvance} alt="" className="h-9 w-auto shrink-0" />
            </div>
          </div>
          <NumberTicker
            value={advanceTotal}
            format={formatCompactBaht}
            className="mt-1 block whitespace-nowrap text-[36px] font-bold leading-[1.13] text-[var(--brand-deep)] md:text-[40px]"
          />
          {repaymentError && (
            <Notice tone="error" role="alert" className="mt-3">
              {repaymentError}
            </Notice>
          )}
          {unpaidAdvanceRows.length > 0 ? (
            <ul className="mt-2 max-h-[300px] overflow-y-auto">
              {unpaidAdvanceRows.map((row) => (
                <li key={row.id} className="flex min-h-[52px] items-center justify-between gap-3 border-t border-[var(--line)] py-1">
                  <div className="min-w-0">
                    <p className="truncate text-[15px] font-bold text-[var(--ink)]">{row.recordedBy}</p>
                    <p id={`advance-${row.id}`} className="truncate text-[13px] text-[var(--muted)]">
                      <span className="tabular-nums">{formatCompactBaht(row.grandTotal)}</span> · {row.supplierNameTh} · {formatThaiDate(row.billDate)}
                    </p>
                  </div>
                  <label className="flex min-h-11 shrink-0 cursor-pointer items-center gap-2 pl-2 text-[13px] font-bold text-[var(--ink)]">
                    <input
                      type="checkbox"
                      checked={false}
                      disabled={repaymentBusyId === row.id}
                      onChange={() => handleToggleRepayment(row)}
                      aria-describedby={`advance-${row.id}`}
                      className="h-[19px] w-[19px] accent-[var(--brand)]"
                    />
                    จ่ายคืนแล้ว
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 border-t border-[var(--line)] pt-3 text-[13px] text-[var(--muted)]">
              {advanceRows.length > 0 ? "จ่ายคืนครบทุกรายการแล้ว" : "เดือนนี้ไม่มีเงินทดรองจ่าย"}
            </p>
          )}
        </BlurFade>

        {/* หมวดหมู่ */}
        <BlurFade index={2} className="min-w-0 rounded-[22px] bg-[var(--surface)] p-4 md:col-span-2 min-[66.25rem]:col-span-1">
          <h2 className="text-[19px] font-bold text-[var(--ink)] md:text-[21px]">หมวดหมู่</h2>
          {categoryTotals.length === 0 ? (
            <p className="mt-2 text-[13px] text-[var(--muted)]">เดือนนี้ยังไม่มีค่าใช้จ่ายเลย</p>
          ) : (
            <>
              {topCategory && (
                <p className="mt-1 flex min-w-0 items-center gap-1.5 text-[13px] text-[var(--muted)]">
                  <CategoryIcon category={topCategory[0]} size={18} />
                  <span className="min-w-0 truncate">
                    สูงสุด {categoryName(topCategory[0])} · {formatCompactBaht(topCategory[1].total)} จาก {topCategory[1].count} รายการ
                  </span>
                </p>
              )}
              <ul className="mt-1.5">
                {visibleCategoryTotals.map(([category, { total }]) => (
                  <li key={category} title={category} className="flex min-h-[38px] items-center gap-2.5 border-t border-[var(--line)] py-1.5">
                    <CategoryIcon category={category} size={25} />
                    <span className="min-w-0 flex-1 text-[15px] text-[var(--ink)]">{categoryName(category)}</span>
                    <NumberTicker value={total} format={formatCompactBaht} className="shrink-0 text-[15px] font-bold text-[var(--ink)]" />
                  </li>
                ))}
              </ul>
              {categoryTotals.length > 4 && (
                <button
                  type="button"
                  onClick={() => setShowAllCategories((current) => !current)}
                  className={buttonClass("ghost", "md", "mt-1 w-full")}
                >
                  {showAllCategories ? "ย่อรายการ" : `ดูทั้งหมด ${categoryTotals.length} หมวด`}
                  <Icon name="chevron-down" size={18} className={showAllCategories ? "rotate-180" : ""} />
                </button>
              )}
            </>
          )}
        </BlurFade>
      </section>

      {/* Filters: label-left rows; one line of three on desktop. */}
      <Group className="md:flex md:items-end md:gap-4 md:px-4 md:py-2">
        <h2 className="mb-1 text-[19px] font-bold text-[var(--ink)] md:mb-3 md:shrink-0 md:text-[21px]">ตัวกรอง</h2>
        <div className="grid min-w-0 flex-1 gap-0 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)] md:gap-3">
          <FilterRow label="สถานะ" htmlFor="filter-status">
            <select
              id="filter-status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "" | "ยกเลิก")}
              className={rowSelectClass}
            >
              <option value="">ทั้งหมด</option>
              <option value="ยกเลิก">ประวัติที่ยกเลิก</option>
            </select>
            <SelectChevron />
          </FilterRow>
          <FilterRow label="หมวดหมู่" htmlFor="filter-category">
            <select
              id="filter-category"
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className={rowSelectClass}
            >
              <option value="">ทุกหมวดหมู่</option>
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {categoryName(c)}
                </option>
              ))}
            </select>
            <SelectChevron />
          </FilterRow>
          <FilterRow label="ค้นหาซัพพลายเออร์" htmlFor="filter-vendor">
            <input
              id="filter-vendor"
              type="search"
              placeholder="ค้นหาซัพพลายเออร์"
              value={vendorSearch}
              onChange={(e) => setVendorSearch(e.target.value)}
              className="block min-h-11 w-full min-w-0 rounded-[10px] border border-transparent bg-transparent px-2 py-2 text-right text-[16px] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:bg-[var(--mint)] focus:outline-none"
            />
          </FilterRow>
        </div>
      </Group>

      <section aria-labelledby="dash-list-title">
        <div className="mb-3 mt-2 flex items-baseline justify-between gap-2">
          <h2 id="dash-list-title" className="text-[21px] font-bold text-[var(--ink)]">
            {isLog ? "ประวัติที่ยกเลิก" : "รายการล่าสุด"}
          </h2>
          <span id="dash-list-count" className="text-[13px] text-[var(--muted)]">{filteredRows.length} รายการ</span>
        </div>

        {/* Data — grouped cards on phones, a 9-column table from md: up.
            Same filteredRows, two renderings so small screens never get the
            wide table. Row details live in the sheet / side panel. */}
        {filteredRows.length === 0 ? (
          <Group>
            <EmptyState
              illustration={filtersActive ? ILLUSTRATION.emptySearch : ILLUSTRATION.emptyMonth}
              title={filtersActive ? "ไม่พบรายการที่ค้นหา" : isLog ? "ยังไม่มีรายการที่ยกเลิกเลย" : "ยังไม่มีรายการตรงนี้เลย"}
              description={filtersActive ? "ลองเปลี่ยนตัวกรอง หรือล้างคำค้นดูนะ" : "พอมีบิลเข้ามา จะขึ้นให้เห็นตรงนี้เลย"}
              className="py-4"
            />
          </Group>
        ) : (
          <>
            {/* Phone: one group per row */}
            <ul className="space-y-3 md:hidden">
              {filteredRows.map((row) => {
                const cancelled = row.status === "ยกเลิก";
                return (
                  <li key={row.id} className="min-w-0 rounded-[22px] bg-[var(--surface)] p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-[13px] tabular-nums text-[var(--muted)]">
                          {row.id} · {formatThaiDate(row.billDate)}
                        </p>
                        <h3 className="mt-0.5 break-words text-[17px] font-bold leading-snug text-[var(--ink)]">{row.supplierNameTh}</h3>
                      </div>
                      <StatusBadge status={row.status} className="shrink-0" />
                    </div>
                    {row.expenseDetail && <p className="mt-2 break-words text-[13px] text-[var(--muted)]">{row.expenseDetail}</p>}
                    <p className="mt-1.5 break-words text-[13px] text-[var(--muted)]">เลขที่เอกสาร {row.documentNumber || "— (ไม่มี)"}</p>
                    <div className="mt-2 flex items-center justify-between gap-3">
                      <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-[var(--muted)]">
                        <CategoryIcon category={row.odooCategory} size={20} />
                        <span className="min-w-0">
                          {categoryName(row.odooCategory)} · {row.fundType}
                        </span>
                      </span>
                      <span className="shrink-0 text-[15px] font-bold tabular-nums text-[var(--ink)]">{formatBaht(row.grandTotal)}</span>
                    </div>
                    {cancelled && <CancelReason note={row.note} />}
                    <div className="mt-2 flex items-center justify-between gap-2">
                      <button type="button" onClick={() => setDetailId(row.id)} className={buttonClass("ghost", "md", "-ml-3")}>
                        <Icon name="receipt-doc" size={19} />
                        ดูรายละเอียด
                      </button>
                      {!cancelled && (
                        <button type="button" onClick={() => openCancelModal(row)} aria-label={`ยกเลิก ${row.id}`} className={buttonClass("quietDanger", "md", "!px-3")}>
                          <Icon name="delete" size={18} />
                          ยกเลิก
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Desktop table */}
            <div className="hidden min-w-0 overflow-x-auto rounded-[22px] bg-[var(--surface)] px-2.5 py-1 md:block">
              <table className="w-full min-w-[980px] border-collapse text-[15px]">
                <thead>
                  <tr className="text-left text-[13px] font-bold text-[var(--muted)]">
                    <th className="whitespace-nowrap border-b border-[var(--line)] px-2.5 py-2">รหัสรายการ</th>
                    <th className="whitespace-nowrap border-b border-[var(--line)] px-2.5 py-2">วันที่ในบิล</th>
                    <th className="whitespace-nowrap border-b border-[var(--line)] px-2.5 py-2">เลขที่เอกสาร</th>
                    <th className="whitespace-nowrap border-b border-[var(--line)] px-2.5 py-2">ซัพพลายเออร์</th>
                    <th className="whitespace-nowrap border-b border-[var(--line)] px-2.5 py-2">หมวดหมู่</th>
                    <th className="whitespace-nowrap border-b border-[var(--line)] px-2.5 py-2">ประเภทเงิน</th>
                    <th className="whitespace-nowrap border-b border-[var(--line)] px-2.5 py-2 text-right">ยอดรวม</th>
                    <th className="whitespace-nowrap border-b border-[var(--line)] px-2.5 py-2">สถานะ</th>
                    <th className="whitespace-nowrap border-b border-[var(--line)] px-2.5 py-2 text-center">รายละเอียด</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row) => {
                    const cancelled = row.status === "ยกเลิก";
                    return (
                      <tr key={row.id} className="border-b border-[var(--line)] align-middle last:border-b-0">
                        <td className="whitespace-nowrap px-2.5 py-1.5 tabular-nums text-[var(--ink)]">{row.id}</td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 tabular-nums text-[var(--ink)]">{formatThaiDate(row.billDate)}</td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-[var(--ink)]">{row.documentNumber || "— (ไม่มี)"}</td>
                        <td className="px-2.5 py-1.5 text-[var(--ink)]">
                          {row.supplierNameTh}
                          {cancelled && (
                            <p className="mt-0.5 text-[13px] text-[var(--muted)]">
                              <span className="font-bold">เหตุผลการยกเลิก:</span> {row.note || "ไม่มีข้อมูลเหตุผล"}
                            </p>
                          )}
                        </td>
                        <td className="px-2.5 py-1.5 text-[var(--ink)]" title={row.odooCategory}>
                          <span className="flex items-center gap-2">
                            <CategoryIcon category={row.odooCategory} size={25} />
                            <span className="min-w-0">{categoryName(row.odooCategory)}</span>
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-[var(--ink)]">{row.fundType}</td>
                        <td className="whitespace-nowrap px-2.5 py-1.5 text-right tabular-nums text-[var(--ink)]">{formatBaht(row.grandTotal)}</td>
                        <td className="px-2.5 py-1.5">
                          <StatusBadge status={row.status} />
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-1.5">
                          <div className="flex items-center justify-center gap-1">
                            <IconButton
                              icon="receipt-doc"
                              label={`ดูรายละเอียด ${row.id}`}
                              variant="secondary"
                              onClick={() => setDetailId(row.id)}
                            />
                            {!cancelled && (
                              <button
                                type="button"
                                onClick={() => openCancelModal(row)}
                                aria-label={`ยกเลิก ${row.id}`}
                                title="ยกเลิกรายการ"
                                className={buttonClass("quietDanger", "md", "h-11 w-11 !px-0")}
                              >
                                <Icon name="delete" size={19} />
                                <span className="sr-only">ยกเลิก</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {detailRow && (
        <DetailPanel
          row={detailRow}
          onClose={() => setDetailId(null)}
          onCancel={() => openCancelModal(detailRow)}
          onToggleRepayment={() => handleToggleRepayment(detailRow)}
          repaymentBusy={repaymentBusyId === detailRow.id}
          repaymentError={repaymentError}
        />
      )}

      {/* Cancel-reason modal — pops up instead of an inline row so the flow
          stays usable on a phone. */}
      {cancelModalRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] px-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-modal-title"
            onKeyDown={(e) => {
              if (e.key === "Escape") setCancelModalRow(null);
            }}
            className="mu-pop w-full max-w-[430px] rounded-[24px] bg-[var(--surface)] p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <h3 id="cancel-modal-title" className="pt-2 text-[21px] font-bold leading-snug text-[var(--ink)]">
                ยกเลิกรายการ {cancelModalRow.id}
              </h3>
              <IconButton
                icon="close"
                label="ปิด"
                variant="secondary"
                disabled={cancelBusyId === cancelModalRow.id}
                onClick={closeCancelModal}
              />
            </div>
            <p className="mt-2 text-[13px] text-[var(--muted)]">
              {cancelModalRow.supplierNameTh} · {formatBaht(cancelModalRow.grandTotal)}
              {cancelModalRow.expenseDetail ? ` · ${cancelModalRow.expenseDetail}` : ""}
            </p>
            <div className={`mt-4 border-b border-[var(--line)] ${cancelError ? "-mx-2 rounded-[10px] bg-[var(--pink)] px-2" : ""}`}>
              <label htmlFor="cancel-reason" className="block pt-1.5 text-[13px] font-bold text-[var(--ink)]">
                เหตุผลที่ยกเลิก<span className="text-[var(--danger)]"> *</span>
              </label>
              <textarea
                id="cancel-reason"
                autoFocus
                rows={3}
                value={cancelReason}
                aria-invalid={cancelError ? true : undefined}
                aria-describedby={cancelError ? "cancel-reason-error" : undefined}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="เช่น กรอกยอดผิด, ซ้ำกับรายการอื่น..."
                className="mt-1 block w-full min-w-0 resize-y rounded-[10px] border border-transparent bg-transparent px-2 py-2 text-[16px] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:bg-[var(--mint)] focus:outline-none"
              />
              {cancelError && (
                <p id="cancel-reason-error" className="flex items-center gap-1.5 pb-1.5 text-[13px] font-bold text-[var(--danger)]">
                  <Icon name="warning" size={15} />
                  {cancelError}
                </p>
              )}
            </div>
            <div className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-2">
              <ActionButton
                variant="ghost"
                size="lg"
                disabled={cancelBusyId === cancelModalRow.id}
                onClick={closeCancelModal}
              >
                ปิด
              </ActionButton>
              <ActionButton
                variant="danger"
                size="lg"
                disabled={cancelBusyId === cancelModalRow.id}
                onClick={() => void confirmCancel(cancelModalRow)}
              >
                {cancelBusyId === cancelModalRow.id ? "กำลังยกเลิก..." : "ยืนยันยกเลิกรายการ"}
              </ActionButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Gray "เหตุผลการยกเลิก" block on a cancelled row (the cancelled log). */
function CancelReason({ note }: { note: string }) {
  return (
    <div className="mt-3 flex items-start gap-2.5 rounded-[14px] bg-[#E6EBE9] px-3 py-2.5 text-[13px] text-[var(--muted)]">
      <Icon name="receipt-doc" size={16} className="mt-0.5" />
      <div className="min-w-0">
        <p className="font-bold">เหตุผลการยกเลิก</p>
        <p className="break-words">{note || "ไม่มีข้อมูลเหตุผล"}</p>
      </div>
    </div>
  );
}

function DetailField({ label, children, wide = false }: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={`min-w-0 ${wide ? "col-span-2" : ""}`}>
      <dt className="text-[13px] text-[var(--muted)]">{label}</dt>
      <dd className="mt-0.5 break-words text-[15px] font-bold text-[var(--ink)]">{children}</dd>
    </div>
  );
}

/**
 * Row details: a bottom sheet on phones, a right-hand panel on desktop.
 * Holds what the list leaves out — every field, the receipt (thumbnail,
 * full-screen view, Drive link), the repayment switch for advances and the
 * cancel action.
 */
function DetailPanel({
  row,
  onClose,
  onCancel,
  onToggleRepayment,
  repaymentBusy,
  repaymentError,
}: {
  row: ExpenseRow;
  onClose: () => void;
  onCancel: () => void;
  onToggleRepayment: () => void;
  repaymentBusy: boolean;
  repaymentError: string | null;
}) {
  const cancelled = row.status === "ยกเลิก";
  const code = categoryCode(row.odooCategory);
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-[var(--scrim)] md:items-stretch md:justify-end" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-panel-title"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
        }}
        className="flex max-h-[88dvh] w-full flex-col rounded-t-[24px] bg-[var(--surface)] md:h-full md:max-h-none md:w-[480px] md:rounded-l-[24px] md:rounded-tr-none"
      >
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-[var(--line-strong)] md:hidden" aria-hidden="true" />
        <div className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-2">
          <h3 id="detail-panel-title" className="text-[21px] font-bold text-[var(--ink)]">
            รายละเอียด {row.id}
          </h3>
          <IconButton icon="close" label="ปิดรายละเอียด" variant="secondary" onClick={onClose} autoFocus />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
          <StatusBadge status={row.status} />
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
            <DetailField label="รหัสรายการ">{row.id}</DetailField>
            <DetailField label="วันที่ในบิล">{formatThaiDate(row.billDate)}</DetailField>
            <DetailField label="ซัพพลายเออร์">
              {row.supplierNameTh}
              {row.supplierNameEn && <span className="block text-[13px] font-normal text-[var(--muted)]">{row.supplierNameEn}</span>}
            </DetailField>
            <DetailField label="รายละเอียดค่าใช้จ่าย">{row.expenseDetail || "—"}</DetailField>
            <DetailField label="หมวดหมู่">
              <span className="flex items-start gap-2">
                <CategoryIcon category={row.odooCategory} size={25} />
                <span className="min-w-0">
                  {categoryName(row.odooCategory)}
                  {code && <span className="block text-[13px] font-normal text-[var(--muted)]">{code}</span>}
                </span>
              </span>
            </DetailField>
            <DetailField label="ประเภทเงิน">{row.fundType}</DetailField>
            <DetailField label="ยอดรวม">
              <span className="tabular-nums">{formatBaht(row.grandTotal)}</span>
            </DetailField>
            <DetailField label="สถานะ">{row.status}</DetailField>
            <DetailField label="ผู้บันทึก">{row.recordedBy}</DetailField>
            <DetailField label="เลขที่เอกสาร">{row.documentNumber || "— (ไม่มี)"}</DetailField>
            {row.note && (
              <DetailField label={cancelled ? "เหตุผลการยกเลิก" : "หมายเหตุ"} wide>
                <span className="font-normal">{row.note}</span>
              </DetailField>
            )}
          </dl>

          {row.fundType === "เงินทดรองจ่าย" && !cancelled && (
            <div className="mt-4 border-y border-[var(--line)]">
              <label className="flex min-h-[52px] cursor-pointer items-center justify-between gap-3">
                <span className="text-[13px] font-bold text-[var(--ink)]">สถานะจ่ายคืน</span>
                <span className="flex items-center gap-2 text-[15px] font-bold text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={row.repaymentStatus === "จ่ายคืนแล้ว"}
                    disabled={repaymentBusy}
                    onChange={onToggleRepayment}
                    className="h-[19px] w-[19px] accent-[var(--brand)]"
                  />
                  จ่ายคืนแล้ว
                </span>
              </label>
              {repaymentError && <p className="pb-2 text-[13px] font-bold text-[var(--danger)]">{repaymentError}</p>}
            </div>
          )}

          <div className="mt-5">
            <p className="mb-2 text-[13px] font-bold text-[var(--ink)]">ใบเสร็จ</p>
            {row.receiptFileLink ? (
              <ReceiptViewer link={row.receiptFileLink} label="ใบเสร็จ" />
            ) : (
              <p className="text-[13px] text-[var(--muted)]">ไม่มีไฟล์ใบเสร็จ</p>
            )}
          </div>
        </div>
        {!cancelled && (
          <div className="border-t border-[var(--line)] px-4 pb-[max(env(safe-area-inset-bottom),1rem)] pt-2">
            <ActionButton variant="quietDanger" className="w-full" onClick={onCancel}>
              <Icon name="delete" size={19} />
              ยกเลิกรายการ
            </ActionButton>
          </div>
        )}
      </div>
    </div>
  );
}
