"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { DocumentType, FundType } from "@/lib/sheets";
import type { ExtractedReceiptData } from "@/lib/ocr";
import { ACC_NAME_OPTIONS, CATEGORY_OPTIONS, getAccNameForCategory, matchCategoryAndAccName } from "@/lib/categoryMapping";
import { runWithConcurrency } from "@/lib/concurrency";
import { requestOcr } from "@/lib/ocrClient";
import { FILE_TOO_LARGE_MESSAGE, prepareFileForUpload, uploadPlanFor } from "@/lib/imageForOcr";
import { ActionButton, PageShell, SectionHeading, Surface } from "./ui";
import OcrProgressOverlay from "./OcrProgressOverlay";
import ComboBox from "./ComboBox";
import SuccessDialog from "./SuccessDialog";

const DOCUMENT_TYPES: DocumentType[] = ["ใบเสร็จรับเงิน", "ใบกำกับภาษี", "บิลเงินสด", "บิลทางด่วน", "สลิป Grab"];
const VAT_RATE = 0.07;
// Firing OCR for every file in parallel meant a full 20-file batch sent 20
// simultaneous Gemini requests. The Gemini free tier's binding limit is
// requests-per-minute, not how many are in flight at once — so concurrency
// alone (even limit: 1) doesn't guarantee staying under it if each call
// happens to resolve quickly. One file at a time, at least
// OCR_MIN_INTERVAL_MS apart, keeps a full batch under that ceiling
// regardless of how fast Gemini responds. See lib/concurrency.ts's
// minIntervalMs — it only adds a wait when a call finishes faster than this
// floor, so a naturally slower call (a big PDF, a busy moment) isn't padded
// further.
//
// This project's measured free-tier ceiling is 5 RPM, not the ~10 RPM an
// earlier comment here claimed, so the floor is 15s (4 RPM) to keep a
// margin under it. A large batch is therefore slow by design — partial
// submit (below) exists so nobody has to wait for all of it.
const OCR_CONCURRENCY = 1;
const OCR_MIN_INTERVAL_MS = 15_000; // 4 requests/min, under the 5 RPM free-tier cap

type FormState = {
  fundType: FundType;
  documentType: DocumentType;
  documentNumber: string;
  poNumber: string;
  billDate: string;
  supplierNameTh: string;
  supplierNameEn: string;
  expenseDetail: string;
  odooCategory: string;
  accName: string;
  amountBeforeVat: string;
  vatAmount: string;
  grandTotal: string;
  hasVat: boolean;
};

type Entry = {
  key: string;
  file: File;
  form: FormState;
  ocrState: "loading" | "done" | "warning";
  ocrText: string;
  /** The user chose the fund type by hand — the server's ฿20,000 rule leaves it alone. */
  fundTypeLocked: boolean;
  /** "อาจซ้ำกับ GM00012" etc., from the server's pre-save duplicate check. */
  duplicateLabel?: string;
};

/** Shape of a row the batch endpoint reports as saved (only what's needed here). */
type SavedRow = { id: string; receiptFileLink: string; fundType: FundType };

const emptyForm = (): FormState => ({
  fundType: "เงินสดย่อย",
  documentType: "ใบเสร็จรับเงิน",
  documentNumber: "",
  poNumber: "",
  billDate: "",
  supplierNameTh: "",
  supplierNameEn: "",
  expenseDetail: "",
  odooCategory: "",
  accName: "",
  amountBeforeVat: "",
  vatAmount: "",
  grandTotal: "",
  hasVat: true,
});

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

function formatMoney(value: string) {
  if (!value) return "";
  const [integer, decimal] = value.split(".");
  const formatted = Number(integer || 0).toLocaleString("en-US");
  return decimal === undefined ? formatted : formatted + "." + decimal;
}

function parseMoney(value: string) {
  return value.replace(/,/g, "").replace(/[^\d.]/g, "");
}

function isEntryComplete(entry: Entry) {
  const { form } = entry;
  return Boolean(
    form.documentNumber.trim() &&
      form.billDate &&
      form.supplierNameTh.trim() &&
      form.expenseDetail.trim() &&
      form.odooCategory.trim() &&
      (!form.hasVat || (Number(form.amountBeforeVat) >= 0 && Number(form.vatAmount) >= 0)) &&
      Number(form.grandTotal) > 0
  );
}

/**
 * An entry can be saved when its fields are complete AND its read has
 * settled. A still-loading entry is excluded even if OCR already filled
 * enough to look complete: its own response could still overwrite the very
 * values being submitted.
 */
export function isEntryReady(entry: Entry): boolean {
  // A PDF over the upload limit can never reach Drive — never offer it for saving.
  if (uploadPlanFor(entry.file) === "too-large") return false;
  return entry.ocrState !== "loading" && isEntryComplete(entry);
}

/**
 * The batch endpoint applies the multi-file auto-approval policy, which is
 * defined for 2+ bills. Submitting a lone bill through it would auto-approve
 * something reviewed by nobody but its author.
 */
const MIN_BATCH_SUBMIT = 2;

function ocrPatch(data: ExtractedReceiptData): Partial<FormState> {
  const patch: Partial<FormState> = {};
  if (data.documentType) patch.documentType = data.documentType;
  if (data.documentNumber) patch.documentNumber = data.documentNumber;
  if (data.billDate) patch.billDate = data.billDate;
  if (data.supplierNameTh) patch.supplierNameTh = data.supplierNameTh;
  if (data.supplierNameEn) patch.supplierNameEn = data.supplierNameEn;
  if (data.expenseDetail) patch.expenseDetail = data.expenseDetail;
  if (data.amountBeforeVat !== undefined) patch.amountBeforeVat = String(data.amountBeforeVat);
  if (data.vatAmount !== undefined) patch.vatAmount = String(data.vatAmount);
  if (data.grandTotal !== undefined) patch.grandTotal = String(data.grandTotal);

  // A receipt with just one total and no VAT signal (for example a DBD fee)
  // is not a VAT invoice. Keep the screen simple, while still supplying the
  // fixed A:Z Sheet columns on save: before VAT = total and VAT = 0.
  if (data.grandTotal !== undefined && data.amountBeforeVat === undefined && data.vatAmount === undefined) {
    patch.hasVat = false;
    patch.amountBeforeVat = String(data.grandTotal);
    patch.vatAmount = "0";
  } else if (data.amountBeforeVat !== undefined || data.vatAmount !== undefined) {
    patch.hasVat = true;
  }

  const vendor = data.supplierNameTh || data.supplierNameEn || "";
  const matched = matchCategoryAndAccName(vendor, data.expenseDetail || "");
  if (matched) {
    patch.odooCategory = matched.category;
    patch.accName = matched.accName;
  } else {
    if (data.suggestedCategory) patch.odooCategory = data.suggestedCategory;
    if (data.suggestedAccName) patch.accName = data.suggestedAccName;
  }

  if (data.amountBeforeVat !== undefined && data.vatAmount === undefined && data.grandTotal === undefined) {
    const vat = round2(data.amountBeforeVat * VAT_RATE);
    patch.vatAmount = String(vat);
    patch.grandTotal = String(round2(data.amountBeforeVat + vat));
  }
  return patch;
}

export default function BatchExpenseForm({ files }: { files: File[] }) {
  const router = useRouter();
  const [entries, setEntries] = useState<Entry[]>(() =>
    files.map((file, index) => {
      // Say a too-large PDF can't be saved now, not after the user fills it in.
      const tooLarge = uploadPlanFor(file) === "too-large";
      return {
        key: String(index) + "-" + file.name + "-" + file.lastModified,
        file,
        form: emptyForm(),
        ocrState: tooLarge ? "warning" : "loading",
        ocrText: tooLarge ? FILE_TOO_LARGE_MESSAGE : "กำลังอ่านข้อมูลจากเอกสาร...",
        fundTypeLocked: false,
      };
    })
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState<number | null>(null);
  // How many of the last save were filed as เงินทดรองจ่าย by the ฿20,000 rule.
  const [autoAdvanceCount, setAutoAdvanceCount] = useState(0);
  // Set when the server's pre-save check flagged possible duplicates: the
  // next press of the save button confirms them instead of re-checking.
  const [duplicatesPending, setDuplicatesPending] = useState(false);
  // The last save wrote some bills but then failed — say so in the dialog.
  const [partialFailure, setPartialFailure] = useState(false);
  // The final leftover bill went through the single save (รอตรวจ).
  const [lastSavedAsSingle, setLastSavedAsSingle] = useState(false);
  // How many entries were still on the page after the last save — decides
  // whether this was a partial save (stay here) or the last one (go to the
  // dashboard).
  const [remainingAfterSave, setRemainingAfterSave] = useState(0);
  // A batch whose reads keep hitting an overloaded Gemini is retried with
  // backoff per file, so the overlay can legitimately stay up for minutes on
  // a large batch. Let it be dismissed — reading carries on behind it, and
  // every entry is editable anyway.
  const [ocrOverlayDismissed, setOcrOverlayDismissed] = useState(false);
  // Keys of entries already written to the Sheet by a partial submit. A read
  // that was still in flight when its entry was saved must not land on it
  // afterwards: the row is committed, so re-filling the form from a late OCR
  // response would show data that no longer matches what was stored. Held in
  // a ref because the OCR workers close over it and must see every update.
  const savedKeysRef = useRef<Set<string>>(new Set());

  /** Reads one entry and folds the result into its own row. Never throws. */
  const runEntryOcr = useCallback(async (entry: Entry) => {
    try {
      const data = await requestOcr(entry.file);
      if (savedKeysRef.current.has(entry.key)) return;
      setEntries((current) => current.map((item) =>
        item.key === entry.key
          ? {
              ...item,
              form: { ...item.form, ...ocrPatch(data) },
              ocrState: data.confidence === "low" ? "warning" : "done",
              ocrText: data.confidence === "low" ? "อ่านได้ไม่ชัด กรุณาตรวจทานก่อนบันทึก" : "อ่านข้อมูลแล้ว กรุณาตรวจทานและแก้ไขได้",
            }
          : item
      ));
    } catch (cause) {
      if (savedKeysRef.current.has(entry.key)) return;
      setEntries((current) => current.map((item) =>
        item.key === entry.key
          ? { ...item, ocrState: "warning", ocrText: cause instanceof Error ? cause.message : "อ่านข้อมูลไม่ได้ — กรอกข้อมูลเองได้" }
          : item
      ));
    }
  }, []);

  /** Re-reads a single entry after a failed or unclear first pass. */
  function retryEntryOcr(key: string) {
    const entry = entries.find((item) => item.key === key);
    if (!entry) return;
    setEntries((current) => current.map((item) =>
      item.key === key ? { ...item, ocrState: "loading", ocrText: "กำลังอ่านข้อมูลจากเอกสาร..." } : item
    ));
    void runEntryOcr(entry);
  }

  useEffect(() => {
    const readable = entries.filter((entry) => uploadPlanFor(entry.file) !== "too-large");
    void runWithConcurrency(readable, OCR_CONCURRENCY, runEntryOcr, { minIntervalMs: OCR_MIN_INTERVAL_MS });
    // files are fixed when entering this page; each entry must be OCR'd once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function update(key: string, patch: Partial<FormState>) {
    setEntries((current) => current.map((entry) => entry.key === key ? { ...entry, form: { ...entry.form, ...patch }, duplicateLabel: undefined } : entry));
    // Any edit can change what is or isn't a duplicate — check again on save.
    setDuplicatesPending(false);
  }

  function updateBeforeVat(key: string, value: string) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
      update(key, { amountBeforeVat: value });
      return;
    }
    const vat = round2(numeric * VAT_RATE);
    update(key, { amountBeforeVat: value, vatAmount: String(vat), grandTotal: String(round2(numeric + vat)) });
  }

  function updateGrandTotal(key: string, value: string) {
    // An amount change can make or break a duplicate match — re-check on save.
    setDuplicatesPending(false);
    setEntries((current) => current.map((entry) => {
      if (entry.key !== key) return entry;
      return {
        ...entry,
        duplicateLabel: undefined,
        form: entry.form.hasVat
          ? { ...entry.form, grandTotal: value }
          : { ...entry.form, amountBeforeVat: value, vatAmount: "0", grandTotal: value },
      };
    }));
  }

  function setVatEnabled(key: string, hasVat: boolean) {
    setDuplicatesPending(false);
    setEntries((current) => current.map((entry) => {
      if (entry.key !== key) return entry;
      if (hasVat) {
        // Turning VAT back on: split the total into before-VAT + 7% VAT
        // instead of leaving "1,070 / 0 / 1,070" with the switch on.
        const total = Number(entry.form.grandTotal);
        if (!Number.isFinite(total) || total <= 0) return { ...entry, duplicateLabel: undefined, form: { ...entry.form, hasVat: true } };
        const before = round2(total / (1 + VAT_RATE));
        return {
          ...entry,
          duplicateLabel: undefined,
          form: { ...entry.form, hasVat: true, amountBeforeVat: String(before), vatAmount: String(round2(total - before)) },
        };
      }
      const total = entry.form.grandTotal || entry.form.amountBeforeVat;
      return {
        ...entry,
        duplicateLabel: undefined,
        form: { ...entry.form, hasVat: false, amountBeforeVat: total, vatAmount: "0", grandTotal: total },
      };
    }));
  }

  /** The last bill on the page, saved as an ordinary single bill (รอตรวจ). */
  async function submitLastBillAsSingle(entry: Entry) {
    setSubmitting(true);
    try {
      const receiptFileLink = await upload(entry);
      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...entry.form,
          amountBeforeVat: entry.form.hasVat ? Number(entry.form.amountBeforeVat) : Number(entry.form.grandTotal),
          vatAmount: entry.form.hasVat ? Number(entry.form.vatAmount) : 0,
          grandTotal: Number(entry.form.grandTotal),
          receiptFileLink,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "บันทึกไม่สำเร็จ");
      savedKeysRef.current.add(entry.key);
      setEntries((current) => current.filter((item) => item.key !== entry.key));
      setSavedCount(1);
      setRemainingAfterSave(0);
      setLastSavedAsSingle(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "บันทึกไม่สำเร็จ");
    } finally {
      setSubmitting(false);
    }
  }

  async function upload(entry: Entry): Promise<string> {
    const payload = new FormData();
    // A recent phone photo can exceed Vercel's 4.5 MB request limit; see prepareFileForUpload.
    payload.append("file", await prepareFileForUpload(entry.file));
    payload.append("supplierName", entry.form.supplierNameEn || entry.form.supplierNameTh || entry.file.name);
    const res = await fetch("/api/upload", { method: "POST", body: payload });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || "อัปโหลดไฟล์ขึ้น Google Drive ไม่สำเร็จ");
    return String(json.webViewLink || "");
  }

  /**
   * Saves the entries that are ready, and only those.
   *
   * A 20-file batch reads one file at a time (see OCR_MIN_INTERVAL_MS), so
   * insisting every entry be finished before anything could be saved left a
   * user who had reviewed 3 bills unable to submit any of them while the
   * other 17 were still reading or had timed out. Ready entries go now; the
   * rest stay on screen with their reads still running.
   *
   * Incomplete or still-loading entries are never uploaded — a Drive file
   * with no Sheet row behind it is exactly the orphan this avoids.
   */
  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);

    const ready = entries.filter(isEntryReady);
    // The batch endpoint carries the multi-file auto-approval policy, so it
    // needs at least the 2 bills that policy is defined for. One ready bill
    // waits for a second rather than going through as an auto-approved
    // single — that would approve a bill nobody else reviewed. The exception
    // is the very last bill left on the page (after earlier partial saves):
    // it goes through the normal single save and waits in รอตรวจ like any
    // single bill, instead of being stuck with no way to send it.
    if (ready.length === 1 && entries.length === 1) {
      await submitLastBillAsSingle(ready[0]);
      return;
    }
    if (ready.length < MIN_BATCH_SUBMIT) {
      setError(`ต้องมีบิลที่ตรวจครบอย่างน้อย ${MIN_BATCH_SUBMIT} ใบจึงจะบันทึกได้ (ตอนนี้พร้อม ${ready.length} ใบ)`);
      return;
    }

    setSubmitting(true);
    const toItem = (entry: Entry, receiptFileLink = "") => ({
      ...entry.form,
      amountBeforeVat: entry.form.hasVat ? Number(entry.form.amountBeforeVat) : Number(entry.form.grandTotal),
      vatAmount: entry.form.hasVat ? Number(entry.form.vatAmount) : 0,
      grandTotal: Number(entry.form.grandTotal),
      fundTypeLocked: entry.fundTypeLocked,
      receiptFileLink,
    });
    const post = (body: object) =>
      fetch("/api/expenses/batch", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

    try {
      // 1. Check everything first, writing nothing and uploading nothing —
      //    a duplicate used to surface only after every file was already in
      //    Drive, leaving orphans behind on every retry.
      if (!duplicatesPending) {
        const checkRes = await post({ items: ready.map((entry) => toItem(entry)), dryRun: true });
        const check = await checkRes.json().catch(() => ({}));
        if (checkRes.status === 409 && Array.isArray(check.duplicates)) {
          const labels = new Map<string, string>();
          for (const dup of check.duplicates as { index: number; label: string }[]) {
            const entry = ready[dup.index];
            if (entry) labels.set(entry.key, dup.label);
          }
          setEntries((current) => current.map((entry) => labels.has(entry.key) ? { ...entry, duplicateLabel: labels.get(entry.key) } : entry));
          setDuplicatesPending(true);
          setError(`พบ ${labels.size} บิลที่อาจซ้ำกับรายการที่มีอยู่ (ดูป้ายสีแดงที่บิล) — ถ้าตรวจแล้วไม่ซ้ำจริง กดบันทึกอีกครั้งเพื่อยืนยัน หรือแก้ข้อมูลก่อน`);
          return;
        }
        if (!checkRes.ok) throw new Error(check.error || "ตรวจข้อมูลก่อนบันทึกไม่สำเร็จ");
      }

      // 2. Upload, then save. The first file goes alone: on the first upload
      //    of a month it creates that month's Drive folder, and 20 parallel
      //    uploads each used to miss the folder list and create their own.
      const firstLink = await upload(ready[0]);
      const receiptFileLinks = [firstLink, ...(await Promise.all(ready.slice(1).map(upload)))];
      const res = await post({
        items: ready.map((entry, index) => toItem(entry, receiptFileLinks[index])),
        confirmDuplicates: duplicatesPending,
      });
      const json = await res.json().catch(() => ({}));

      // A part-way failure still reports which rows were written (`rows`):
      // drop exactly those and keep the rest on screen to resubmit, instead
      // of treating the whole set as failed and inviting a duplicate retry.
      const savedRows: SavedRow[] = Array.isArray(json.rows) ? json.rows : [];
      const rowByLink = new Map(savedRows.map((row) => [row.receiptFileLink, row]));
      const savedEntries = ready.filter((entry, index) => rowByLink.has(receiptFileLinks[index]));
      if (savedEntries.length > 0) {
        const savedKeys = new Set(savedEntries.map((entry) => entry.key));
        savedKeys.forEach((key) => savedKeysRef.current.add(key));
        // Filter the *current* entries: an OCR result that arrived while this
        // save was in flight is already in state, and rebuilding from the
        // `entries` captured at submit time threw it away (the bill then sat
        // on "กำลังอ่านบิล..." forever).
        const remainingCount = entries.filter((entry) => !savedKeys.has(entry.key)).length;
        setEntries((current) => current.filter((entry) => !savedKeys.has(entry.key)));
        setSavedCount(savedEntries.length);
        setRemainingAfterSave(remainingCount);
        setPartialFailure(!res.ok);
        setAutoAdvanceCount(
          ready.filter(
            (entry, index) =>
              rowByLink.get(receiptFileLinks[index])?.fundType === "เงินทดรองจ่าย" && entry.form.fundType !== "เงินทดรองจ่าย"
          ).length
        );
        setDuplicatesPending(false);
      }
      if (!res.ok) throw new Error(json.error || "บันทึกชุดเอกสารไม่สำเร็จ");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "บันทึกชุดเอกสารไม่สำเร็จ");
    } finally {
      setSubmitting(false);
    }
  }

  const inputClass = "mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100";
  const labelClass = "block text-xs font-semibold text-slate-700";
  // "Ready" is what the save button acts on: complete AND finished reading.
  // notReadyCount therefore covers both "still reading" and "needs review",
  // which are the two reasons an entry cannot go yet.
  const readyCount = entries.filter(isEntryReady).length;
  const notReadyCount = entries.length - readyCount;
  const stillReadingCount = entries.filter((entry) => entry.ocrState === "loading").length;
  // The last bill left on the page may go alone (as a single bill, รอตรวจ).
  const lastBillAlone = entries.length === 1 && readyCount === 1;
  const canSubmit = readyCount >= MIN_BATCH_SUBMIT || lastBillAlone;
  const readyTotal = entries.filter(isEntryReady).reduce((sum, entry) => sum + (Number(entry.form.grandTotal) || 0), 0);
  const autoAdvanceNote =
    autoAdvanceCount > 0 ? ` (${autoAdvanceCount} บิลถูกจัดเป็นเงินทดรองจ่ายอัตโนมัติ เพราะเงินสดย่อยเดือนนี้ครบ ฿20,000)` : "";
  const ocrCompletedCount = entries.filter((entry) => entry.ocrState !== "loading").length;
  const ocrCurrentFile = entries.find((entry) => entry.ocrState === "loading")?.file.name;

  return (
    <>
    <PageShell>
      <p className="text-xs font-semibold uppercase tracking-[.18em] text-[var(--brand)]">บันทึกหลายบิล</p>
      <h1 className="mt-1 text-2xl font-bold text-[var(--ink)]">ตรวจข้อมูล {entries.length} เอกสารก่อนบันทึก</h1>
      <p className="mt-2 text-sm leading-6 text-[var(--muted)]">
        ระบบกำลังอ่านบิลทีละใบ บิลที่อ่านเสร็จแล้วตรวจและแก้ข้อมูลได้เลย บิลที่ตรวจครบจะบันทึกเป็นรายการแยกบิลและผ่านอัตโนมัติ ส่วนประเภทเงินระบบจะจัดให้ตามวงเงินสดย่อย ฿20,000 ต่อเดือน
      </p>

      {/* noValidate: readiness is checked per bill by isEntryReady. With
          native validation on, a still-incomplete bill's empty "required"
          field blocked saving the bills that *were* ready. */}
      <form onSubmit={submit} noValidate className="mt-6 space-y-5">
        {entries.map((entry, index) => (
          <Surface key={entry.key} className="p-4 sm:p-6">
            <SectionHeading number={String(index + 1)} title={entry.file.name} description={entry.ocrText} />
            <div className={`mb-3 inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${isEntryComplete(entry) ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"}`}>
              {isEntryComplete(entry) ? "พร้อมบันทึก" : "ยังมีข้อมูลที่ต้องตรวจ"}
            </div>
            {entry.duplicateLabel && (
              <div className="mb-3 ml-2 inline-flex rounded-full bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-800">
                ⚠️ {entry.duplicateLabel}
              </div>
            )}
            <div className={"mt-3 rounded-lg px-3 py-2 text-xs " + (entry.ocrState === "done" ? "bg-emerald-50 text-emerald-800" : entry.ocrState === "loading" ? "bg-sky-50 text-sky-800" : "bg-amber-50 text-amber-900")}>
              <p>{entry.ocrState === "loading" ? "กำลังอ่านบิล..." : entry.ocrState === "done" ? "อ่านบิลสำเร็จ — ตรวจข้อมูลก่อนส่ง" : entry.ocrText}</p>
              {/* A timed-out or overloaded read is worth another go on this
                  one file, without re-reading the whole batch. */}
              {entry.ocrState === "warning" && (
                <button
                  type="button"
                  onClick={() => retryEntryOcr(entry.key)}
                  className="mt-2 rounded-md border border-current px-2.5 py-1 font-semibold hover:bg-white/60"
                >
                  อ่านใหม่อีกครั้ง
                </button>
              )}
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <label className={labelClass}>ประเภทเอกสาร
                <select className={inputClass} value={entry.form.documentType} onChange={(e) => update(entry.key, { documentType: e.target.value as DocumentType })}>
                  {DOCUMENT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                </select>
              </label>
              <label className={labelClass}>วันที่ในบิล
                <input required type="date" className={inputClass} value={entry.form.billDate} onChange={(e) => update(entry.key, { billDate: e.target.value })} />
              </label>
              <label className={labelClass}>เลขที่เอกสาร
                <input required className={inputClass} value={entry.form.documentNumber} onChange={(e) => update(entry.key, { documentNumber: e.target.value })} />
              </label>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className={labelClass}>ชื่อซัพพลายเออร์ (ไทย)
                <input required className={inputClass} value={entry.form.supplierNameTh} onChange={(e) => update(entry.key, { supplierNameTh: e.target.value })} />
              </label>
              <label className={labelClass}>ชื่อซัพพลายเออร์ (English)
                <input className={inputClass} value={entry.form.supplierNameEn} onChange={(e) => update(entry.key, { supplierNameEn: e.target.value })} />
              </label>
            </div>

            <label className={"mt-3 " + labelClass}>รายละเอียดค่าใช้จ่าย
              <textarea required rows={2} className={inputClass} value={entry.form.expenseDetail} onChange={(e) => update(entry.key, { expenseDetail: e.target.value })} />
            </label>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Same searchable picker as a single bill — a plain input made
                  people type the exact "[CODE] label" by hand. */}
              <div>
                <label className={labelClass} htmlFor={`category-${entry.key}`}>หมวดหมู่ (ตาม Odoo)</label>
                <ComboBox
                  id={`category-${entry.key}`}
                  className={inputClass}
                  options={CATEGORY_OPTIONS}
                  value={entry.form.odooCategory}
                  onChange={(value) => {
                    const paired = getAccNameForCategory(value);
                    update(entry.key, { odooCategory: value, ...(paired ? { accName: paired } : {}) });
                  }}
                  placeholder="พิมพ์เพื่อค้นหา เช่น เดินทาง, อาหาร"
                  required
                />
              </div>
              <div>
                <label className={labelClass} htmlFor={`acc-${entry.key}`}>ชื่อบัญชี (Acc name)</label>
                <ComboBox
                  id={`acc-${entry.key}`}
                  className={inputClass}
                  options={ACC_NAME_OPTIONS}
                  value={entry.form.accName}
                  onChange={(value) => update(entry.key, { accName: value })}
                  placeholder="พิมพ์เพื่อค้นหา เช่น สวัสดิการ, ไฟฟ้า"
                />
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-[var(--surface-subtle)] px-3 py-2.5">
              <div>
                <p className="text-xs font-semibold text-[var(--ink)]">เอกสารนี้มี VAT 7%</p>
                <p className="mt-0.5 text-[11px] text-[var(--muted)]">ปิดได้หากบิลแสดงเพียงยอดสุทธิ</p>
              </div>
              <button type="button" role="switch" aria-checked={entry.form.hasVat} aria-label="เอกสารนี้มี VAT 7%" onClick={() => setVatEnabled(entry.key, !entry.form.hasVat)} className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${entry.form.hasVat ? "bg-emerald-700" : "bg-slate-300"}`}>
                <span className={`absolute left-1 top-1 h-5 w-5 rounded-full bg-white shadow-sm transition-transform ${entry.form.hasVat ? "translate-x-5" : "translate-x-0"}`} />
              </button>
            </div>

            {entry.form.hasVat ? (
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className={labelClass}>ก่อน VAT
                  <input required inputMode="decimal" className={inputClass} value={formatMoney(entry.form.amountBeforeVat)} onChange={(e) => updateBeforeVat(entry.key, parseMoney(e.target.value))} />
                </label>
                <label className={labelClass}>VAT 7%
                  <input required inputMode="decimal" className={inputClass} value={formatMoney(entry.form.vatAmount)} onChange={(e) => update(entry.key, { vatAmount: parseMoney(e.target.value) })} />
                </label>
                <label className={labelClass}>ยอดรวม
                  <input required inputMode="decimal" className={inputClass} value={formatMoney(entry.form.grandTotal)} onChange={(e) => updateGrandTotal(entry.key, parseMoney(e.target.value))} />
                </label>
              </div>
            ) : (
              <div className="mt-3">
                <label className={labelClass}>ยอดสุทธิ / ยอดรวม
                  <input required inputMode="decimal" className={inputClass} value={formatMoney(entry.form.grandTotal)} onChange={(e) => updateGrandTotal(entry.key, parseMoney(e.target.value))} />
                </label>
                <p className="mt-1 text-[11px] text-[var(--muted)]">ระบบจะบันทึกยอดก่อน VAT เท่ากับยอดสุทธิ และ VAT เป็น 0 บาท</p>
              </div>
            )}

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className={labelClass}>ประเภทเงิน
                <select
                  className={inputClass}
                  value={entry.form.fundType}
                  onChange={(e) => {
                    update(entry.key, { fundType: e.target.value as FundType });
                    setEntries((current) => current.map((item) => item.key === entry.key ? { ...item, fundTypeLocked: true } : item));
                  }}
                >
                  <option value="เงินสดย่อย">เงินสดย่อย</option>
                  <option value="เงินทดรองจ่าย">เงินทดรองจ่าย</option>
                </select>
              </label>
              <label className={labelClass}>เลขที่ PO (ถ้ามี)
                <input className={inputClass} value={entry.form.poNumber} onChange={(e) => update(entry.key, { poNumber: e.target.value })} />
              </label>
            </div>
          </Surface>
        ))}

        {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
        <div className="sticky bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-20 mr-[4.5rem] rounded-2xl sm:mr-0 border border-[var(--line)] bg-white/95 p-3 shadow-xl backdrop-blur sm:static sm:shadow-sm">
          <div className="mb-3 flex items-center justify-between gap-3 text-sm">
            <div>
              <p className="font-semibold text-[var(--ink)]">พร้อมบันทึก {readyCount} จาก {entries.length} บิล</p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">ยอดรวมของบิลที่พร้อม ฿{readyTotal.toLocaleString("th-TH", { maximumFractionDigits: 2 })}</p>
            </div>
            {notReadyCount > 0 && (
              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
                {stillReadingCount > 0 ? `กำลังอ่าน ${stillReadingCount} ใบ` : `ต้องตรวจเพิ่ม ${notReadyCount} ใบ`}
              </span>
            )}
          </div>
          <ActionButton type="submit" disabled={submitting || !canSubmit} className="w-full">
            {submitting
              ? "กำลังตรวจ อัปโหลด และบันทึก..."
              : lastBillAlone
                ? "บันทึกบิลสุดท้าย (ส่งเข้ารอตรวจ)"
              : canSubmit && duplicatesPending
                ? `ยืนยันบันทึก ${readyCount} บิล (รวมบิลที่อาจซ้ำ)`
              : canSubmit
                ? `บันทึก ${readyCount} บิลที่พร้อม และผ่านอัตโนมัติ`
                : `ต้องมีบิลที่ตรวจครบอย่างน้อย ${MIN_BATCH_SUBMIT} ใบ (พร้อม ${readyCount} ใบ)`}
          </ActionButton>
          {notReadyCount > 0 && canSubmit && (
            <p className="mt-2 text-center text-xs text-[var(--muted)]">
              บิลที่ยังไม่พร้อมอีก {notReadyCount} ใบจะยังอยู่ในหน้านี้ ให้ตรวจและส่งต่อได้
            </p>
          )}
        </div>
      </form>

      {savedCount !== null && (
        // Only leave the page once nothing is left to review — redirecting
        // after a partial save would strand the bills still on screen.
        remainingAfterSave > 0 ? (
          <SuccessDialog
            title={partialFailure ? "บันทึกได้บางส่วน" : "บันทึกสำเร็จแล้ว"}
            detail={`บันทึก ${savedCount} บิลแล้ว สถานะเป็น “ตรวจแล้ว”${autoAdvanceNote} ส่วนที่เหลือยังอยู่ในหน้านี้เพื่อให้ตรวจและส่งต่อได้`}
            primaryLabel="ตรวจบิลที่เหลือต่อ"
            onPrimary={() => setSavedCount(null)}
            onClose={() => setSavedCount(null)}
          />
        ) : (
          <SuccessDialog
            title="บันทึกสำเร็จแล้ว"
            detail={
              lastSavedAsSingle
                ? "บันทึกบิลสุดท้ายแล้ว บิลนี้ส่งแยกเป็นบิลเดี่ยว จึงอยู่ในสถานะ “รอตรวจ” กำลังพาไปหน้า Dashboard"
                : `อัปโหลดและบันทึก ${savedCount} บิลลง Google Sheet แล้ว สถานะเป็น “ตรวจแล้ว”${autoAdvanceNote} กำลังพาไปหน้า Dashboard`
            }
            primaryLabel="ไปที่ Dashboard ตอนนี้"
            onPrimary={() => router.push("/dashboard")}
            autoRedirectSeconds={autoAdvanceCount > 0 ? 5 : 2}
          />
        )
      )}
    </PageShell>
    {ocrCompletedCount < entries.length && !ocrOverlayDismissed && (
      <OcrProgressOverlay
        completed={ocrCompletedCount}
        total={entries.length}
        currentFileName={ocrCurrentFile}
        onDismiss={() => setOcrOverlayDismissed(true)}
      />
    )}
    </>
  );
}
