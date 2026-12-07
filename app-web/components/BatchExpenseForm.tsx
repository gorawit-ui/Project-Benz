"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import type { DocumentType, FundType } from "@/lib/sheets";
import type { ExtractedReceiptData } from "@/lib/ocr";
import { ACC_NAME_OPTIONS, CATEGORY_OPTIONS, getAccNameForCategory, matchCategoryAndAccName } from "@/lib/categoryMapping";
import { runWithConcurrency } from "@/lib/concurrency";
import { requestOcr } from "@/lib/ocrClient";
import { FILE_TOO_LARGE_MESSAGE, prepareFileForUpload, uploadPlanFor } from "@/lib/imageForOcr";
import {
  ActionButton,
  CategoryIcon,
  DocTypeIcon,
  DuplicateBadge,
  FieldRow,
  GroupTitle,
  ILLUSTRATION,
  Icon,
  Notice,
  PageHeader,
  PageShell,
  Segmented,
  rowInputClass,
} from "./ui";
import type { SystemIconName } from "@/lib/uiIcons";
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

// ---------------------------------------------------------------- presentation helpers
// Display only: none of these feed readiness or the save path.

/** Required fields still empty, in reading order, with the hint shown for each. */
function missingFields(form: FormState): { field: keyof FormState; hint: string }[] {
  const missing: { field: keyof FormState; hint: string }[] = [];
  if (!form.odooCategory.trim()) missing.push({ field: "odooCategory", hint: "เลือกหมวดหมู่" });
  if (!form.supplierNameTh.trim()) missing.push({ field: "supplierNameTh", hint: "กรอกชื่อซัพพลายเออร์" });
  if (!form.expenseDetail.trim()) missing.push({ field: "expenseDetail", hint: "กรอกรายละเอียดค่าใช้จ่าย" });
  if (!form.billDate) missing.push({ field: "billDate", hint: "เลือกวันที่ในบิล" });
  if (!form.documentNumber.trim()) missing.push({ field: "documentNumber", hint: "กรอกเลขที่เอกสาร" });
  if (!(Number(form.grandTotal) > 0)) missing.push({ field: "grandTotal", hint: "กรอกยอดรวม" });
  return missing;
}

function formatBaht(value: string) {
  const amount = Number(value);
  if (!value || !Number.isFinite(amount)) return "";
  return "฿" + amount.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** The md: breakpoint, where bills switch from an accordion to list + detail. */
const DESKTOP_QUERY = "(min-width: 768px)";
function subscribeDesktop(onChange: () => void) {
  const query = window.matchMedia(DESKTOP_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function useIsDesktop() {
  return useSyncExternalStore(subscribeDesktop, () => window.matchMedia(DESKTOP_QUERY).matches, () => false);
}

/** Solid 6px status block for one bill (A+B status style). */
function BillTag({ tone, icon, children }: { tone: "done" | "pending" | "info" | "danger"; icon?: SystemIconName; children: ReactNode }) {
  const tones = {
    done: "bg-[var(--done)] text-white",
    pending: "bg-[var(--pending-fill)] text-[var(--ink)]",
    info: "bg-[var(--info)] text-white",
    danger: "bg-[var(--danger)] text-white",
  };
  return (
    <span className={`inline-flex max-w-full items-center gap-1.5 rounded-[6px] px-2 py-[5px] text-[13px] font-bold leading-tight ${tones[tone]}`}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </span>
  );
}

/**
 * The receipt beside its bill: a small preview and a button that opens the
 * attached file in a new tab. Both use short-lived object URLs; the preview's
 * is revoked by the ref cleanup when the image unmounts or the file changes.
 */
function ReceiptTile({ file }: { file: File }) {
  const isImage = file.type.startsWith("image/");
  const attachPreview = useCallback(
    (img: HTMLImageElement | null) => {
      if (!img) return;
      const url = URL.createObjectURL(file);
      img.src = url;
      return () => URL.revokeObjectURL(url);
    },
    [file]
  );

  function openReceipt() {
    const url = URL.createObjectURL(file);
    window.open(url, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  return (
    <div className="flex min-w-0 items-center gap-3">
      {isImage ? (
        // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
        <img ref={attachPreview} alt={`ตัวอย่างใบเสร็จ ${file.name}`} className="h-[59px] w-[53px] shrink-0 rounded-[10px] bg-[#F0F5F7] object-cover" />
      ) : (
        <span aria-hidden="true" className="grid h-[59px] w-[53px] shrink-0 place-items-center rounded-[10px] bg-[#F0F5F7] text-[var(--brand-deep)]">
          <Icon name="pdf" size={24} />
        </span>
      )}
      <div className="min-w-0">
        <p className="break-all text-[13px] font-bold text-[var(--ink)]">{file.name}</p>
        <button
          type="button"
          onClick={openReceipt}
          className="inline-flex min-h-11 items-center gap-2 rounded-[12px] text-[15px] font-bold text-[var(--brand-deep)] hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)]"
        >
          <Icon name="image" size={19} />
          เปิดใบเสร็จ
        </button>
      </div>
    </div>
  );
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
  // Layout only. Desktop shows one bill's fields at a time beside the list
  // (activeKey; falls back to the first bill once that one has been saved).
  // Mobile stacks every bill as an accordion, all open until folded.
  const isDesktop = useIsDesktop();
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [foldedKeys, setFoldedKeys] = useState<Set<string>>(() => new Set());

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

  const activeEntryKey = entries.some((entry) => entry.key === activeKey) ? activeKey : entries[0]?.key;
  const readingNote = stillReadingCount > 0 ? `กำลังอ่าน ${stillReadingCount} ใบ` : "";
  const reviewNote = notReadyCount - stillReadingCount > 0 ? `ต้องตรวจเพิ่ม ${notReadyCount - stillReadingCount} ใบ` : "";
  // 1-based positions of the bills the dry run flagged, for the save bar.
  const flaggedNumbers = entries.flatMap((entry, index) => (entry.duplicateLabel ? [index + 1] : []));

  function toggleBill(key: string) {
    if (isDesktop) {
      setActiveKey(key);
      return;
    }
    setFoldedKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <>
    <PageShell wide>
      <PageHeader
        title={`ตรวจข้อมูล ${entries.length} เอกสารก่อนบันทึก`}
        subtitle="ระบบอ่านบิลทีละใบ บิลที่อ่านเสร็จแล้วตรวจและแก้ได้เลย บิลที่ตรวจครบจะเป็นสถานะตรวจแล้ว จัดประเภทเงินสดย่อยตามวงเงิน ฿20,000 ต่อเดือน"
      />

      {/* noValidate: readiness is checked per bill by isEntryReady. With
          native validation on, a still-incomplete bill's empty "required"
          field blocked saving the bills that *were* ready. */}
      <form onSubmit={submit} noValidate>
        {/* Mobile: one accordion card per bill. Desktop: the bill list on
            the left and the selected bill's fields on the right. Each bill
            stays one <section> (display: contents on desktop) so its fields
            exist exactly once; the grid's last 1fr row absorbs the detail's
            height so the list rows keep their own size. */}
        <div
          className="flex flex-col gap-3 md:grid md:grid-cols-[minmax(0,505fr)_minmax(0,757fr)] md:items-start md:gap-x-[18px] md:gap-y-4"
          style={{ gridTemplateRows: `repeat(${entries.length}, min-content) 1fr` }}
        >
          {entries.map((entry, index) => {
            const id = entry.key.replace(/[^\w-]/g, "_");
            const tooLarge = uploadPlanFor(entry.file) === "too-large";
            const complete = isEntryComplete(entry);
            const active = entry.key === activeEntryKey;
            const folded = foldedKeys.has(entry.key);
            const expanded = isDesktop ? active : !folded;
            // Only point at empty fields once the read has settled — while it
            // runs they are expected to be empty.
            const missing = entry.ocrState === "loading" || tooLarge ? [] : missingFields(entry.form);
            const errorFor = (field: keyof FormState) => missing.find((item) => item.field === field)?.hint;
            const invalid = (field: keyof FormState) => (errorFor(field) ? true : undefined);
            const caption = [entry.form.supplierNameTh, formatBaht(entry.form.grandTotal)].filter(Boolean).join(" · ");
            const panel = "md:rounded-[22px] md:bg-[var(--surface)] md:p-4";

            return (
              <section
                key={entry.key}
                aria-label={entry.file.name}
                data-bill={entry.file.name}
                className="min-w-0 rounded-[22px] bg-[var(--surface)] p-4 md:contents"
              >
                {/* ---- the bill's summary: accordion header / list item */}
                <div className={`min-w-0 md:col-start-1 ${panel}`} style={{ gridRow: index + 1 }}>
                  <button
                    type="button"
                    data-bill-toggle
                    onClick={() => toggleBill(entry.key)}
                    aria-expanded={expanded}
                    aria-controls={`bill-${id}-fields`}
                    className={`flex w-full min-w-0 items-start gap-3 rounded-[14px] text-left focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)] md:rounded-[16px] md:p-3 ${
                      active ? "md:bg-[var(--mint)]" : "md:bg-[var(--surface-subtle)] md:hover:bg-[#EAF1F4]"
                    }`}
                  >
                    <span className="grid h-[27px] w-[27px] shrink-0 place-items-center rounded-lg bg-[var(--mint)] text-[13px] font-bold text-[var(--brand-deep)] md:mt-3 md:bg-white">
                      {index + 1}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="block break-all text-[17px] font-bold leading-snug text-[var(--ink)] md:text-[15px]">{entry.file.name}</span>
                      {/* Mobile reads name → status → caption; desktop's list item puts the amount under the name. */}
                      {caption && <span className="mt-2 block truncate text-[13px] text-[var(--muted)] tabular-nums max-md:order-last md:mt-0.5">{caption}</span>}
                      <span className="mt-2 flex flex-wrap gap-1.5">
                        {entry.duplicateLabel ? (
                          <DuplicateBadge>{entry.duplicateLabel}</DuplicateBadge>
                        ) : tooLarge ? (
                          <BillTag tone="danger" icon="warning">ไฟล์ใหญ่เกินไป</BillTag>
                        ) : entry.ocrState === "loading" ? (
                          <BillTag tone="info">กำลังอ่านบิล...</BillTag>
                        ) : complete ? (
                          <BillTag tone="done" icon="check">พร้อมบันทึก</BillTag>
                        ) : (
                          <BillTag tone="pending" icon="warning">ยังมีข้อมูลที่ต้องตรวจ</BillTag>
                        )}
                      </span>
                      {missing.length > 0 && (
                        <span className="mt-1.5 block text-[13px] font-bold text-[var(--danger)]">
                          {missing[0].hint}
                          {missing.length > 1 ? ` และอีก ${missing.length - 1} ช่อง` : ""}
                        </span>
                      )}
                    </span>
                    <Icon
                      name="chevron-down"
                      size={22}
                      className={`mt-0.5 text-[var(--ink)] transition-transform duration-150 md:hidden ${expanded ? "rotate-180" : ""}`}
                    />
                  </button>
                </div>

                {/* ---- the bill's fields */}
                <div
                  id={`bill-${id}-fields`}
                  data-bill-fields
                  className={`min-w-0 space-y-3 pt-4 md:col-start-2 md:row-start-1 md:pt-0 ${folded ? "max-md:hidden" : ""} ${active ? "" : "md:hidden"}`}
                  style={{ gridRowEnd: -1 }}
                >
                  <div className="space-y-2.5">
                    <ReceiptTile file={entry.file} />
                    {entry.ocrState === "loading" ? (
                      <Notice tone="info">กำลังอ่านบิล...</Notice>
                    ) : entry.ocrState === "done" ? (
                      <Notice tone="success">อ่านบิลสำเร็จ — ตรวจข้อมูลก่อนส่ง</Notice>
                    ) : (
                      // A timed-out or overloaded read is worth another go on
                      // this one file, without re-reading the whole batch.
                      <Notice
                        tone="warn"
                        action={
                          <ActionButton type="button" variant="secondary" onClick={() => retryEntryOcr(entry.key)}>
                            <Icon name="refresh" size={18} />
                            อ่านใหม่อีกครั้ง
                          </ActionButton>
                        }
                      >
                        {entry.ocrText}
                      </Notice>
                    )}
                  </div>

                  <div className={panel}>
                    <GroupTitle number="1" title="ประเภทเงินและหมวดหมู่" />
                    <div className="py-1.5">
                      <p id={`bill-${id}-fund`} className="pb-1.5 pt-1 text-[13px] font-bold text-[var(--ink)]">ประเภทเงิน</p>
                      <Segmented<FundType>
                        labelledBy={`bill-${id}-fund`}
                        options={[
                          { value: "เงินสดย่อย", label: "เงินสดย่อย" },
                          { value: "เงินทดรองจ่าย", label: "เงินทดรองจ่าย" },
                        ]}
                        value={entry.form.fundType}
                        onChange={(value) => {
                          update(entry.key, { fundType: value });
                          setEntries((current) => current.map((item) => item.key === entry.key ? { ...item, fundTypeLocked: true } : item));
                        }}
                      />
                    </div>
                    {/* Same searchable picker as a single bill — a plain input
                        made people type the exact "[CODE] label" by hand. */}
                    <FieldRow label="หมวดหมู่ (ตาม Odoo)" htmlFor={`category-${entry.key}`} error={errorFor("odooCategory")}>
                      <CategoryIcon category={entry.form.odooCategory} size={28} />
                      <div className="min-w-0 flex-1">
                        <ComboBox
                          id={`category-${entry.key}`}
                          className={rowInputClass}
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
                    </FieldRow>
                    <FieldRow label="ประเภทเอกสาร" htmlFor={`bill-${id}-doctype`}>
                      <DocTypeIcon type={entry.form.documentType} className="text-[var(--ink)]" />
                      <select
                        id={`bill-${id}-doctype`}
                        className={`${rowInputClass} [text-align-last:right]`}
                        value={entry.form.documentType}
                        onChange={(e) => update(entry.key, { documentType: e.target.value as DocumentType })}
                      >
                        {DOCUMENT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
                      </select>
                    </FieldRow>
                    <FieldRow label="ชื่อบัญชี (Acc name)" htmlFor={`acc-${entry.key}`}>
                      <div className="min-w-0 flex-1">
                        <ComboBox
                          id={`acc-${entry.key}`}
                          className={rowInputClass}
                          options={ACC_NAME_OPTIONS}
                          value={entry.form.accName}
                          onChange={(value) => update(entry.key, { accName: value })}
                          placeholder="พิมพ์เพื่อค้นหา เช่น สวัสดิการ, ไฟฟ้า"
                        />
                      </div>
                    </FieldRow>
                  </div>

                  <div className={panel}>
                    <GroupTitle number="2" title="ผู้ขายและเอกสาร" />
                    <div className="md:grid md:grid-cols-2 md:gap-x-4">
                      <FieldRow className="md:col-span-2" label="ชื่อซัพพลายเออร์ (ไทย)" htmlFor={`bill-${id}-supplier-th`} error={errorFor("supplierNameTh")}>
                        <input id={`bill-${id}-supplier-th`} required aria-invalid={invalid("supplierNameTh")} className={rowInputClass} value={entry.form.supplierNameTh} onChange={(e) => update(entry.key, { supplierNameTh: e.target.value })} />
                      </FieldRow>
                      <FieldRow className="md:col-span-2" label="ชื่อซัพพลายเออร์ (English)" htmlFor={`bill-${id}-supplier-en`}>
                        <input id={`bill-${id}-supplier-en`} className={rowInputClass} value={entry.form.supplierNameEn} onChange={(e) => update(entry.key, { supplierNameEn: e.target.value })} />
                      </FieldRow>
                      <FieldRow className="md:col-span-2" stacked label="รายละเอียดค่าใช้จ่าย" htmlFor={`bill-${id}-detail`} error={errorFor("expenseDetail")}>
                        <textarea id={`bill-${id}-detail`} required rows={2} aria-invalid={invalid("expenseDetail")} className={`${rowInputClass} min-h-[60px] resize-y`} value={entry.form.expenseDetail} onChange={(e) => update(entry.key, { expenseDetail: e.target.value })} />
                      </FieldRow>
                      <FieldRow label="วันที่ในบิล" htmlFor={`bill-${id}-date`} error={errorFor("billDate")}>
                        <input id={`bill-${id}-date`} required type="date" aria-invalid={invalid("billDate")} className={`${rowInputClass} tabular-nums [&::-webkit-date-and-time-value]:text-right [&::-webkit-datetime-edit]:ml-auto [&::-webkit-datetime-edit]:[flex:0_0_auto]`} value={entry.form.billDate} onChange={(e) => update(entry.key, { billDate: e.target.value })} />
                      </FieldRow>
                      <FieldRow label="เลขที่เอกสาร" htmlFor={`bill-${id}-docno`} error={errorFor("documentNumber")}>
                        <input id={`bill-${id}-docno`} required aria-invalid={invalid("documentNumber")} className={rowInputClass} value={entry.form.documentNumber} onChange={(e) => update(entry.key, { documentNumber: e.target.value })} />
                      </FieldRow>
                      <FieldRow className="md:col-span-2" label="เลขที่ PO (ถ้ามี)" htmlFor={`bill-${id}-po`}>
                        <input id={`bill-${id}-po`} className={rowInputClass} value={entry.form.poNumber} onChange={(e) => update(entry.key, { poNumber: e.target.value })} />
                      </FieldRow>
                    </div>
                  </div>

                  <div className={panel}>
                    <GroupTitle number="3" title="ยอดเงิน" />
                    <button
                      type="button"
                      role="switch"
                      aria-checked={entry.form.hasVat}
                      aria-label="เอกสารนี้มี VAT 7%"
                      onClick={() => setVatEnabled(entry.key, !entry.form.hasVat)}
                      className="flex min-h-11 items-center gap-2.5 rounded-[10px] pr-2 text-[13px] font-bold text-[var(--ink)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)]"
                    >
                      <span
                        aria-hidden="true"
                        className={`grid h-5 w-5 place-items-center rounded-[5px] border-2 ${entry.form.hasVat ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[var(--field-line)] bg-white"}`}
                      >
                        {entry.form.hasVat && <Icon name="check" size={14} />}
                      </span>
                      เอกสารนี้มี VAT 7%
                    </button>
                    {entry.form.hasVat ? (
                      <div className="md:grid md:grid-cols-2 md:gap-x-4">
                        <FieldRow label="ก่อน VAT" htmlFor={`bill-${id}-before-vat`}>
                          <span aria-hidden="true" className="text-[15px] text-[var(--ink)]">฿</span>
                          <input id={`bill-${id}-before-vat`} required inputMode="decimal" className={`${rowInputClass} tabular-nums`} value={formatMoney(entry.form.amountBeforeVat)} onChange={(e) => updateBeforeVat(entry.key, parseMoney(e.target.value))} />
                        </FieldRow>
                        <FieldRow label="VAT 7%" htmlFor={`bill-${id}-vat`}>
                          <span aria-hidden="true" className="text-[15px] text-[var(--ink)]">฿</span>
                          <input id={`bill-${id}-vat`} required inputMode="decimal" className={`${rowInputClass} tabular-nums`} value={formatMoney(entry.form.vatAmount)} onChange={(e) => update(entry.key, { vatAmount: parseMoney(e.target.value) })} />
                        </FieldRow>
                        <FieldRow className="md:col-span-2" label="ยอดรวม" htmlFor={`bill-${id}-total`} error={errorFor("grandTotal")}>
                          <span aria-hidden="true" className="text-[15px] text-[var(--ink)]">฿</span>
                          <input id={`bill-${id}-total`} required inputMode="decimal" aria-invalid={invalid("grandTotal")} className={`${rowInputClass} font-bold tabular-nums`} value={formatMoney(entry.form.grandTotal)} onChange={(e) => updateGrandTotal(entry.key, parseMoney(e.target.value))} />
                        </FieldRow>
                      </div>
                    ) : (
                      <FieldRow
                        label="ยอดสุทธิ / ยอดรวม"
                        htmlFor={`bill-${id}-total`}
                        error={errorFor("grandTotal")}
                        hint="ระบบจะบันทึกยอดก่อน VAT เท่ากับยอดสุทธิ และ VAT เป็น 0 บาท"
                      >
                        <span aria-hidden="true" className="text-[15px] text-[var(--ink)]">฿</span>
                        <input id={`bill-${id}-total`} required inputMode="decimal" aria-invalid={invalid("grandTotal")} className={`${rowInputClass} font-bold tabular-nums`} value={formatMoney(entry.form.grandTotal)} onChange={(e) => updateGrandTotal(entry.key, parseMoney(e.target.value))} />
                      </FieldRow>
                    )}
                  </div>
                </div>
              </section>
            );
          })}
        </div>

        {/* Sticky save bar: above the mobile tab bar, at the bottom on
            desktop. The inner column stops short of the floating Billi
            button, which sits over the bottom-right corner. */}
        <div className="sticky bottom-[calc(3.8125rem+max(env(safe-area-inset-bottom),0.25rem))] z-20 -mx-4 mt-5 border-t border-[var(--line)] bg-[var(--surface-raised)]/95 px-4 py-3 backdrop-blur sm:-mx-5 sm:px-5 md:bottom-0 md:-mx-8 md:px-8 md:pb-4">
          <div className="mr-[5rem] space-y-2.5 md:mr-[6.5rem] 2xl:mr-0">
            {error && duplicatesPending && flaggedNumbers.length > 0 ? (
              // The dry-run's own message is long for a bar this narrow; the
              // red blocks on the bills carry the detail, so point at them.
              <Notice tone="error" role="alert" title="บิลอาจซ้ำกับรายการเดิม" illustration={ILLUSTRATION.duplicate}>
                ตรวจรายการที่ {flaggedNumbers.join(", ")} ก่อนยืนยันบันทึก หรือแก้ข้อมูลแล้วกดบันทึกใหม่
              </Notice>
            ) : error ? (
              <Notice tone="error" role="alert">
                {error}
              </Notice>
            ) : (
              <div className="min-w-0">
                <p className="text-[17px] font-bold text-[var(--ink)]">พร้อมบันทึก {readyCount} จาก {entries.length} บิล</p>
                <p className="text-[13px] text-[var(--muted)] tabular-nums">
                  {[`ยอดรวมของบิลที่พร้อม ฿${readyTotal.toLocaleString("th-TH", { maximumFractionDigits: 2 })}`, readingNote, reviewNote].filter(Boolean).join(" · ")}
                </p>
              </div>
            )}
            <ActionButton type="submit" size="lg" disabled={submitting || !canSubmit} className="w-full">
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
          </div>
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
