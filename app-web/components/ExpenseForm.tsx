"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type { DocumentType, ExpenseRow, FundType } from "@/lib/sheets";
import type { ExtractedReceiptData } from "@/lib/ocr";
import { findDuplicateExpense } from "@/lib/duplicateCheck";
import { CATEGORY_OPTIONS, ACC_NAME_OPTIONS, getAccNameForCategory, matchCategoryAndAccName } from "@/lib/categoryMapping";
import { requestOcr } from "@/lib/ocrClient";
import { FILE_TOO_LARGE_MESSAGE, prepareFileForUpload, uploadPlanFor } from "@/lib/imageForOcr";
import ComboBox from "./ComboBox";
import {
  ActionButton,
  DocTypeIcon,
  FieldRow,
  Group,
  GroupTitle,
  ILLUSTRATION,
  Icon,
  Notice,
  Segmented,
  buttonClass,
  rowInputClass,
} from "./ui";
import { ShinyText } from "./magic";
import BilliMascot from "./BilliMascot";
import OcrProgressOverlay from "./OcrProgressOverlay";
import SuccessDialog from "./SuccessDialog";

const DOCUMENT_TYPES: DocumentType[] = [
  "ใบเสร็จรับเงิน",
  "ใบกำกับภาษี",
  "บิลเงินสด",
  "บิลทางด่วน",
  "สลิป Grab",
];

/** Rows whose value starts mid-row (฿ sign / document icon), as in the design: fixed label column. */
const SPLIT_ROW = "[&_label]:w-[42%]";

const VAT_RATE = 0.07;
// Fallback only — the real threshold always comes from
// /api/expenses/petty-cash-status (lib/pettyCash.ts is the source of truth).
const PETTY_CASH_THRESHOLD_FALLBACK = 20000;

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatBaht(n: number): string {
  return n.toLocaleString("th-TH", { maximumFractionDigits: 0 });
}

/** "285" -> "285.00" for the save bar and success dialog totals. */
function formatAmount2(n: number): string {
  return n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Money inputs store a plain numeric string (no commas) in state — this only formats it for display, e.g. "8000" -> "8,000". */
function formatMoneyDisplay(raw: string): string {
  if (!raw) return raw;
  const [intPart, ...rest] = raw.split(".");
  const formattedInt = intPart === "" ? "" : Number(intPart).toLocaleString("en-US");
  return rest.length > 0 ? `${formattedInt}.${rest.join(".")}` : formattedInt;
}

/** Strips comma formatting (and any other non-numeric noise) back to the plain numeric string kept in state. */
function parseMoneyInput(display: string): string {
  return display.replace(/,/g, "").replace(/[^\d.]/g, "");
}

interface FormState {
  fundType: FundType;
  documentType: DocumentType;
  documentNumber: string;
  poNumber: string;
  billDate: string;
  supplierNameTh: string;
  supplierNameEn: string;
  expenseDetail: string;
  // หมวดหมู่ (ตาม Odoo) + Acc name always pair together (see
  // lib/categoryMapping.ts) — both render as a text input with a dropdown
  // of known pairs (still freely editable, since the real Odoo
  // chart-of-accounts list isn't loaded into that table yet; see
  // docs/04-open-items.md item A). Picking/auto-matching a category fills
  // in its paired acc name automatically.
  odooCategory: string;
  accName: string;
  amountBeforeVat: string;
  vatAmount: string;
  grandTotal: string;
  /** False when a receipt only has a net/grand total and no VAT signal. */
  hasVat: boolean;
}

/**
 * Where an in-progress bill is parked in the browser.
 *
 * Receipts get captured out in the field on a phone, so a dropped
 * connection, a backgrounded tab reclaimed by iOS, or a stray back-swipe
 * used to throw away everything typed. The draft is saved on every edit and
 * cleared only once the row is actually saved, so a failed submit keeps the
 * data instead of losing it.
 *
 * The attached photo is deliberately NOT part of the draft: File objects
 * can't be serialised, and stashing image bytes here would blow the ~5MB
 * localStorage budget. Re-attaching one photo is a far smaller loss than
 * re-typing the whole form.
 */
const DRAFT_KEY = "tdfb-expense-draft-v1";

/** True when the user has actually typed something worth offering back. */
function isDraftWorthKeeping(draft: FormState): boolean {
  return Boolean(
    draft.supplierNameTh.trim() ||
      draft.supplierNameEn.trim() ||
      draft.expenseDetail.trim() ||
      draft.documentNumber.trim() ||
      draft.grandTotal.trim() ||
      draft.amountBeforeVat.trim()
  );
}

const INITIAL_STATE: FormState = {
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
};

type OcrMessage = { type: "success" | "warning" | "error"; text: string };

export default function ExpenseForm({
  recordedByName,
  initialFile = null,
  onNextBill,
}: {
  recordedByName: string;
  /** Pre-selected from the capture step (CaptureFlow) — OCR runs on it automatically once, on mount. */
  initialFile?: File | null;
  /** "บันทึกบิลถัดไป" in the success dialog; without it the dialog just closes onto the reset form. */
  onNextBill?: () => void;
}) {
  const router = useRouter();
  const [form, setForm] = useState<FormState>(INITIAL_STATE);
  // What the success dialog shows ("GM-0042 · ฿285.00", status) — read from
  // the POST answer before the form resets.
  const [savedSummary, setSavedSummary] = useState<{ id: string; total: number; status: string } | null>(null);
  // A draft recovered from a previous session, offered rather than applied —
  // see the DRAFT_KEY block below.
  const [recoverableDraft, setRecoverableDraft] = useState<FormState | null>(null);
  // True once the stored draft has been read. Until then the persist effect
  // must not touch storage — on mount the form is still empty, and removing
  // "the empty draft" deleted the real one before the user could recover it.
  const [draftChecked, setDraftChecked] = useState(false);
  // One draft per person: on a shared device the next user must not be
  // offered the previous user's half-entered bill.
  const draftKey = `${DRAFT_KEY}:${recordedByName}`;
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [showSuccessDialog, setShowSuccessDialog] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrMessage, setOcrMessage] = useState<OcrMessage | null>(null);
  // The reading overlay is dismissable (see OcrProgressOverlay) — this only
  // hides it, OCR keeps running and still fills the form when it lands.
  const [ocrOverlayDismissed, setOcrOverlayDismissed] = useState(false);

  // เงินสดย่อย vs เงินทดรองจ่าย auto-classification (see lib/pettyCash.ts) —
  // fundTypeTouched flips true the moment the user clicks a fund-type button
  // themselves, so auto-classification only ever sets a *default* and never
  // fights a manual choice afterwards.
  const [fundTypeTouched, setFundTypeTouched] = useState(false);
  const [pettyCashContext, setPettyCashContext] = useState<{ usedThisMonth: number; threshold: number } | null>(
    null
  );

  // True right after OCR fills หมวดหมู่/Acc name from Gemini's own guess
  // (data.suggestedCategory/suggestedAccName — see lib/ocr.ts), so the form
  // can nudge the user to double-check it. Same touched-flag shape as
  // fundTypeTouched above: flips false the instant the user actually
  // interacts with either field, so the reminder never lingers over a value
  // they've already reviewed.
  const [categorySuggestedByAi, setCategorySuggestedByAi] = useState(false);

  // Duplicate-bill detection (see lib/duplicateCheck.ts) — set only when
  // handleSubmit finds a match; submission is held until the user explicitly
  // confirms or cancels via the warning box below.
  const [duplicateMatch, setDuplicateMatch] = useState<ExpenseRow | null>(null);
  const [checkingDuplicate, setCheckingDuplicate] = useState(false);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const receiptPreviewUrl = useMemo(
    () => (receiptFile?.type.startsWith("image/") ? URL.createObjectURL(receiptFile) : null),
    [receiptFile]
  );

  useEffect(() => {
    return () => {
      if (receiptPreviewUrl) URL.revokeObjectURL(receiptPreviewUrl);
    };
  }, [receiptPreviewUrl]);

  // A file picked on the capture step (CaptureFlow) arrives here already
  // selected — kick off OCR for it once, the same way handleFileSelected
  // would for a file picked directly in this form.
  useEffect(() => {
    if (initialFile) {
      handleFileSelected(initialFile);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function handleAmountBeforeVatChange(value: string) {
    const numeric = parseFloat(value);
    if (Number.isFinite(numeric)) {
      const vat = round2(numeric * VAT_RATE);
      const total = round2(numeric + vat);
      setForm((prev) => ({
        ...prev,
        amountBeforeVat: value,
        vatAmount: String(vat),
        grandTotal: String(total),
      }));
    } else {
      set("amountBeforeVat", value);
    }
  }

  function handleGrandTotalChange(value: string) {
    setForm((prev) => (
      prev.hasVat
        ? { ...prev, grandTotal: value }
        : { ...prev, amountBeforeVat: value, vatAmount: "0", grandTotal: value }
    ));
  }

  function setVatEnabled(hasVat: boolean) {
    setForm((prev) => {
      if (hasVat) {
        // Turning VAT back on splits the total into before-VAT + 7% VAT —
        // leaving "1,070 / 0 / 1,070" with the switch on saved hasVat with VAT 0.
        const total = Number(prev.grandTotal);
        if (!Number.isFinite(total) || total <= 0) return { ...prev, hasVat: true };
        const before = round2(total / (1 + VAT_RATE));
        return { ...prev, hasVat: true, amountBeforeVat: String(before), vatAmount: String(round2(total - before)) };
      }
      const total = prev.grandTotal || prev.amountBeforeVat;
      return { ...prev, hasVat: false, amountBeforeVat: total, vatAmount: "0", grandTotal: total };
    });
  }

  /**
   * Calls /api/expenses/petty-cash-status for the given billDate's month,
   * updates the context note next to the fund-type toggle, and — unless the
   * user has already manually clicked a fund-type button — auto-selects
   * เงินสดย่อย/เงินทดรองจ่าย per the confirmed ฿20,000/month rule. A bill is
   * never split: the whole amount goes to whichever side the running total
   * lands on. Never throws — a failed classification call just leaves the
   * current fund-type selection alone.
   */
  async function refreshPettyCashClassification(billDate: string, grandTotalValue: string) {
    const amount = parseFloat(grandTotalValue);
    if (!billDate || !Number.isFinite(amount) || amount <= 0) return;

    try {
      const res = await fetch(`/api/expenses/petty-cash-status?billDate=${encodeURIComponent(billDate)}`);
      if (!res.ok) return;
      const data = await res.json();
      const usedThisMonth = Number(data.usedThisMonth) || 0;
      const threshold = Number(data.threshold) || PETTY_CASH_THRESHOLD_FALLBACK;

      setPettyCashContext({ usedThisMonth, threshold });

      if (!fundTypeTouched) {
        const classified: FundType = usedThisMonth + amount <= threshold ? "เงินสดย่อย" : "เงินทดรองจ่าย";
        set("fundType", classified);
      }
    } catch {
      // auto-classification failing must never block manual entry
    }
  }

  /**
   * Merges OCR-extracted fields into the form. Only overwrites fields that
   * actually came back non-empty — a field OCR couldn't read is simply left
   * alone (whatever the user already typed, or blank, stays as-is).
   */
  function applyExtractedData(data: ExtractedReceiptData) {
    const patch: Partial<FormState> = {};
    if (data.documentType) patch.documentType = data.documentType;
    if (data.supplierNameTh) patch.supplierNameTh = data.supplierNameTh;
    if (data.supplierNameEn) patch.supplierNameEn = data.supplierNameEn;
    if (data.expenseDetail) patch.expenseDetail = data.expenseDetail;
    if (data.billDate) patch.billDate = data.billDate;
    if (data.documentNumber) patch.documentNumber = data.documentNumber;

    // หมวดหมู่ + Acc name auto-fill off the vendor name / expense detail OCR
    // just read (see lib/categoryMapping.ts). A curated keyword rule (once
    // CATEGORY_RULES has any) wins first since it's a vetted, deterministic
    // pairing; otherwise fall back to Gemini's own suggestedCategory/
    // suggestedAccName from the same OCR call. Either way this is a
    // best-guess starting point — categorySuggestedByAi below drives a
    // "please check this" note so it's never treated as already confirmed.
    const vendorForMatch = data.supplierNameTh || data.supplierNameEn || "";
    let suggestedByAi = false;
    if (vendorForMatch || data.expenseDetail) {
      const match = matchCategoryAndAccName(vendorForMatch, data.expenseDetail || "");
      if (match) {
        patch.odooCategory = match.category;
        patch.accName = match.accName;
      } else if (data.suggestedCategory || data.suggestedAccName) {
        if (data.suggestedCategory) patch.odooCategory = data.suggestedCategory;
        if (data.suggestedAccName) patch.accName = data.suggestedAccName;
        suggestedByAi = true;
      }
    }
    if (suggestedByAi) setCategorySuggestedByAi(true);

    const hasBeforeVat = data.amountBeforeVat !== undefined;
    const hasVat = data.vatAmount !== undefined;
    const hasTotal = data.grandTotal !== undefined;

    if (Object.keys(patch).length > 0) {
      setForm((prev) => ({ ...prev, ...patch }));
    }

    let effectiveGrandTotal: number | undefined;
    if (hasBeforeVat && !hasVat && !hasTotal) {
      // OCR only read the pre-VAT amount — reuse the existing auto-calc so
      // vatAmount/grandTotal derive from it exactly like manual entry does.
      handleAmountBeforeVatChange(String(data.amountBeforeVat));
      effectiveGrandTotal = round2(data.amountBeforeVat! + round2(data.amountBeforeVat! * VAT_RATE));
    } else if (hasTotal && !hasBeforeVat && !hasVat) {
      // A total-only receipt is not proof of VAT. Keep the UI in its
      // one-amount mode and normalize the hidden Sheet values safely.
      setForm((prev) => ({
        ...prev,
        ...patch,
        hasVat: false,
        amountBeforeVat: String(data.grandTotal),
        vatAmount: "0",
        grandTotal: String(data.grandTotal),
      }));
      effectiveGrandTotal = data.grandTotal;
    } else if (hasBeforeVat || hasVat || hasTotal) {
      // OCR read at least two of the three amounts itself — trust its own
      // read rather than overwriting it with the auto-calc.
      setForm((prev) => ({
        ...prev,
        ...(hasBeforeVat ? { amountBeforeVat: String(data.amountBeforeVat) } : {}),
        ...(hasVat ? { vatAmount: String(data.vatAmount) } : {}),
        ...(hasTotal ? { grandTotal: String(data.grandTotal) } : {}),
        hasVat: hasBeforeVat || hasVat,
      }));
      effectiveGrandTotal = hasTotal ? data.grandTotal : undefined;
    }

    // Right after OCR reads a bill date + total ("หลังถ่ายรูปก็คือเลือกเป็นสิ่งนี้"
    // per the product owner), auto-classify the fund type. Falls back to
    // whatever is already in the form when OCR didn't supply a new value.
    const billDateForClassification = data.billDate ?? form.billDate;
    const grandTotalForClassification =
      effectiveGrandTotal !== undefined ? String(effectiveGrandTotal) : form.grandTotal;
    if (billDateForClassification && grandTotalForClassification) {
      void refreshPettyCashClassification(billDateForClassification, grandTotalForClassification);
    }
  }

  async function runOcr(file: File) {
    setOcrLoading(true);
    setOcrOverlayDismissed(false); // a fresh read gets the overlay again, even after a dismissed one
    setOcrMessage(null);
    try {
      // Shared with the multi-file flow (lib/ocrClient.ts): same shrink, same
      // 55s abort just under the route's own limit, same error wording.
      const data = await requestOcr(file);
      applyExtractedData(data);
      const filledCount = Object.keys(data).filter((key) => key !== "confidence").length;
      setOcrMessage(
        filledCount === 0
          ? { type: "warning", text: "อ่านเอกสารนี้ไม่พบข้อมูลที่ใช้ได้ — กรอกข้อมูลเองได้เลย" }
          : data.confidence === "low"
            ? { type: "warning", text: "อ่านข้อมูลได้ไม่ชัดเจน กรุณาตรวจสอบให้ละเอียด" }
            : { type: "success", text: "อ่านข้อมูลจากใบเสร็จแล้ว ตรวจสอบและแก้ไขได้ก่อนบันทึก" }
      );
    } catch (err) {
      // OCR failing must never block the flow — the file stays attached and
      // the employee can still fill the form in manually.
      setOcrMessage({
        type: "error",
        text: err instanceof Error ? err.message : "อ่านข้อมูลจากใบเสร็จไม่สำเร็จ กรุณากรอกข้อมูลเอง",
      });
    } finally {
      setOcrLoading(false);
    }
  }

  function handleFileSelected(file: File | null) {
    // A PDF over the upload limit would only fail at save time — refuse it now.
    if (file && uploadPlanFor(file) === "too-large") {
      setReceiptFile(null);
      setOcrMessage({ type: "error", text: FILE_TOO_LARGE_MESSAGE });
      return;
    }
    setReceiptFile(file);
    setCategorySuggestedByAi(false);
    if (file) {
      void runOcr(file);
    } else {
      setOcrMessage(null);
    }
  }

  async function uploadReceiptIfNeeded(): Promise<string> {
    if (!receiptFile) return "";
    const body = new FormData();
    // A recent phone photo can exceed Vercel's 4.5 MB request limit; see prepareFileForUpload.
    body.append("file", await prepareFileForUpload(receiptFile));
    body.append("supplierName", form.supplierNameEn || form.supplierNameTh || "receipt");
    const res = await fetch("/api/upload", { method: "POST", body });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "อัปโหลดไฟล์ใบเสร็จไม่สำเร็จ");
    }
    const data = await res.json();
    return data.webViewLink as string;
  }

  /** Actually appends the row — called either directly (no duplicate found) or after an explicit duplicate confirmation. */
  async function submitExpense(duplicateNote: string) {
    setSubmitting(true);
    try {
      const receiptFileLink = await uploadReceiptIfNeeded();

      const res = await fetch("/api/expenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          amountBeforeVat: form.hasVat ? Number(form.amountBeforeVat) : Number(form.grandTotal),
          vatAmount: form.hasVat ? Number(form.vatAmount) : 0,
          grandTotal: Number(form.grandTotal),
          receiptFileLink,
          duplicateWarning: duplicateNote,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "บันทึกรายการไม่สำเร็จ");
      }

      const saved = (await res.json().catch(() => null)) as { row?: Partial<ExpenseRow> } | null;
      setSavedSummary({
        id: saved?.row?.id ?? "",
        total: Number(form.grandTotal) || 0,
        status: saved?.row?.status || "รอตรวจ",
      });
      setMessage({ type: "success", text: "บันทึกรายการเรียบร้อยแล้ว ส่งเข้ารอตรวจให้เลย" });
      setShowSuccessDialog(true);
      // Only now is the draft safe to drop — a failed submit above keeps it.
      try {
        window.localStorage.removeItem(draftKey);
      } catch {
        // ignore
      }
      setRecoverableDraft(null);
      setForm(INITIAL_STATE);
      setReceiptFile(null);
      setOcrMessage(null);
      setDuplicateMatch(null);
      setFundTypeTouched(false);
      setPettyCashContext(null);
      setCategorySuggestedByAi(false);
    } catch (err) {
      setMessage({
        type: "error",
        // Mention the draft: it has always been kept on a failed submit, but
        // nothing ever told the user, so a failure still felt like data loss.
        // Only blame the connection when there's no specific reason — a
        // too-large file or a validation error needs its own fix, not a retry.
        text:
          err instanceof Error && err.message && !(err instanceof TypeError) // TypeError = fetch never reached the server
            ? `${err.message} — ข้อมูลที่กรอกไว้ยังอยู่ครบ`
            : "อุ๊ปส์ ส่งข้อมูลไม่สำเร็จ — เช็คอินเทอร์เน็ตแล้วกดบันทึกอีกทีนะ ข้อมูลที่กรอกไว้ยังอยู่ครบ",
      });
    } finally {
      setSubmitting(false);
    }
  }

  /**
   * Submit entry point: checks for a duplicate (same vendor + amount + bill
   * date, per lib/duplicateCheck.ts) before actually saving anything. A
   * match holds submission and shows a warning box requiring an explicit
   * second confirmation click — no duplicate means normal, frictionless
   * submission. The duplicate check itself failing (e.g. network hiccup)
   * must never block a legitimate submission, so it falls through to submit.
   */
  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    setCheckingDuplicate(true);
    try {
      const res = await fetch("/api/expenses?billDate=" + encodeURIComponent(form.billDate));
      if (res.ok) {
        const data = await res.json();
        const rows = (data.rows ?? []) as ExpenseRow[];
        const match = findDuplicateExpense(rows, {
          supplierNameTh: form.supplierNameTh,
          grandTotal: Number(form.grandTotal),
          billDate: form.billDate,
        });
        if (match) {
          setDuplicateMatch(match);
          return;
        }
      }
    } catch {
      // duplicate check failing must never block a legitimate submission
    } finally {
      setCheckingDuplicate(false);
    }
    await submitExpense("");
  }

  async function confirmDuplicateAndSubmit() {
    if (!duplicateMatch) return;
    await submitExpense(`อาจซ้ำกับ ${duplicateMatch.id}`);
  }

  function cancelDuplicateWarning() {
    setDuplicateMatch(null);
  }

  // Offer back anything left over from a previous visit. Read once on mount;
  // never applied silently, since overwriting a form the user has already
  // started typing into would be worse than losing the draft.
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(draftKey);
      if (!stored) return;
      const storedDraft = JSON.parse(stored) as Partial<FormState>;
      // Drafts made before the VAT switch existed should retain the old,
      // VAT-enabled behaviour rather than being silently treated as no-VAT.
      const draft: FormState = { ...INITIAL_STATE, ...storedDraft, hasVat: storedDraft.hasVat ?? true };
      if (!isDraftWorthKeeping(draft)) return;
      // localStorage doesn't exist during SSR, so reading it on mount is
      // exactly the "sync from an external system" case effects are for.
      // Runs once and only sets the offer banner — no cascading renders.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRecoverableDraft(draft);
    } catch {
      // corrupt or unavailable storage (private mode) — nothing to recover
    } finally {
      setDraftChecked(true);
    }
  }, [draftKey]);

  // Persist on every edit. Cheap: a handful of short strings.
  useEffect(() => {
    // Leave storage alone until the old draft has been read, and while its
    // recovery banner is still showing — only the user's choice (กู้คืน /
    // ทิ้งไป) or real typing may replace it.
    if (!draftChecked) return;
    if (recoverableDraft && !isDraftWorthKeeping(form)) return;
    try {
      if (isDraftWorthKeeping(form)) {
        window.localStorage.setItem(draftKey, JSON.stringify(form));
      } else {
        window.localStorage.removeItem(draftKey);
      }
    } catch {
      // storage full or blocked — saving a draft is best-effort only
    }
  }, [form, draftChecked, recoverableDraft, draftKey]);


  const totalNumber = Number(form.grandTotal) || 0;
  // Over the monthly petty-cash limit with this bill (screen 21). Display
  // only — the classification itself stays in refreshPettyCashClassification.
  const pettyRemaining = pettyCashContext ? Math.max(pettyCashContext.threshold - pettyCashContext.usedThisMonth, 0) : 0;
  const overPettyLimit =
    pettyCashContext !== null && totalNumber > 0 && pettyCashContext.usedThisMonth + totalNumber > pettyCashContext.threshold;
  const moneyInputClass = `${rowInputClass} max-w-[70%] tabular-nums`;

  return (
    <form
      onSubmit={handleSubmit}
      className="grid min-w-0 items-start gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:gap-[18px]"
    >
      {/* While the floating Billi (ReportBugButton) sits bottom-right on
          phones, keep the save bar's controls clear of it. Keyed on the
          button itself so the gap disappears if Billi moves elsewhere. */}
      <style>{`@media (max-width: 767px) { body:has(button.fixed[aria-label="ติดต่อเบนซ์เพื่อแจ้งปัญหา"]) .expense-dock-inner { margin-right: 4.5rem; } }`}</style>

      {/* ------------------------------------------------ receipt (left on desktop) */}
      <div className="min-w-0 md:sticky md:top-[132px]">
        <Group className="!px-[15px] !py-3">
          <h2 className="text-[18px] font-bold text-[var(--ink)]">ใบเสร็จ</h2>
          {receiptFile ? (
            <>
              <div className="mt-2 hidden rounded-[14px] bg-[#EFF4F6] p-2.5 md:block">
                {receiptPreviewUrl ? (
                  // A local blob preview is intentionally not optimized by next/image.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={receiptPreviewUrl} alt="ตัวอย่างใบเสร็จที่แนบ" className="mx-auto max-h-[280px] w-auto max-w-full object-contain" />
                ) : (
                  <div className="grid h-40 place-items-center text-[var(--brand-deep)]">
                    <Icon name="pdf" size={44} title="ไฟล์ PDF" />
                  </div>
                )}
              </div>
              <div className="mt-1 flex min-w-0 items-center gap-2.5">
                <div className="grid h-[59px] w-[53px] shrink-0 place-items-center overflow-hidden rounded-[10px] bg-[#F0F5F7] md:hidden">
                  {receiptPreviewUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={receiptPreviewUrl} alt="" className="h-full w-full object-contain" />
                  ) : (
                    <span className="text-[12px] font-bold text-[var(--brand-deep)]">PDF</span>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="break-all text-[15px] font-bold text-[var(--ink)]">{receiptFile.name}</p>
                  {receiptPreviewUrl && (
                    <a href={receiptPreviewUrl} target="_blank" rel="noopener noreferrer" className={buttonClass("ghost", "md", "-ml-1 !justify-start !px-1")}>
                      <Icon name="image" size={20} />
                      เปิดใบเสร็จ
                    </a>
                  )}
                </div>
              </div>
              {ocrLoading && (
                <p className="mt-1 text-[13px] text-[var(--muted)]">
                  <ShinyText>กำลังอ่านบิล…</ShinyText>
                </p>
              )}
              {ocrMessage?.type === "success" && !ocrLoading && (
                <p className="mt-1 flex items-start gap-1.5 text-[13px] font-bold text-[var(--done)]">
                  <Icon name="check" size={16} className="mt-0.5" />
                  {ocrMessage.text}
                </p>
              )}
            </>
          ) : (
            <div className="mt-1 flex items-center gap-2">
              <BilliMascot mood="idle" size="sm" decorative className="!w-14 max-md:!hidden" />
              <div className="grid min-w-0 flex-1 grid-cols-2 gap-1">
                <button type="button" onClick={() => cameraInputRef.current?.click()} className={buttonClass("ghost", "md", "!px-2")}>
                  <Icon name="camera" size={20} />
                  ถ่ายรูปใบเสร็จ
                </button>
                <button type="button" onClick={() => fileInputRef.current?.click()} className={buttonClass("ghost", "md", "!px-2")}>
                  <Icon name="attach" size={20} />
                  แนบไฟล์
                </button>
              </div>
            </div>
          )}
        </Group>

        {/* Rear-camera-first on mobile: accept + capture opens the camera directly. */}
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => handleFileSelected(e.target.files?.[0] ?? null)}
        />
        {/* Regular file/photo picker — also supports PDF, no capture attribute. */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,application/pdf"
          className="hidden"
          onChange={(e) => handleFileSelected(e.target.files?.[0] ?? null)}
        />
      </div>

      {/* ------------------------------------------------ fields (right on desktop) */}
      <div className="grid min-w-0 gap-3">
        {message && (
          <Notice tone={message.type === "success" ? "success" : "error"} role={message.type === "error" ? "alert" : "status"}>
            {message.text}
          </Notice>
        )}

        {/* Unsent work from a previous visit. Restoring is the user's call —
            applying it automatically could clobber a form already in progress. */}
        {recoverableDraft && (
          <Notice
            tone="warn"
            title={`พบข้อมูลที่กรอกค้างไว้ (${recoverableDraft.supplierNameTh || recoverableDraft.expenseDetail || "รายการที่ยังไม่ได้บันทึก"}${
              recoverableDraft.grandTotal ? ` ฿${formatMoneyDisplay(recoverableDraft.grandTotal)}` : ""
            })`}
            action={
              <div className="grid grid-cols-2 gap-2">
                <ActionButton
                  type="button"
                  size="lg"
                  onClick={() => {
                    setForm(recoverableDraft);
                    setRecoverableDraft(null);
                    setFundTypeTouched(true); // a restored fund type is a real choice, don't re-classify over it
                  }}
                >
                  กู้คืน
                </ActionButton>
                <ActionButton
                  type="button"
                  size="lg"
                  variant="ghost"
                  onClick={() => {
                    setRecoverableDraft(null);
                    try {
                      window.localStorage.removeItem(draftKey);
                    } catch {
                      // ignore
                    }
                  }}
                >
                  ทิ้งไป
                </ActionButton>
              </div>
            }
          >
            กู้คืนมาแก้ต่อได้ (รูปบิลต้องแนบใหม่)
          </Notice>
        )}

        {ocrMessage && ocrMessage.type !== "success" && (
          <Notice
            tone={ocrMessage.type === "warning" ? "warn" : "error"}
            role={ocrMessage.type === "error" ? "alert" : undefined}
            action={
              // Gemini's busiest failures are transient, so the file is still
              // attached and worth another go — without this the only way to
              // retry was to re-pick the file.
              receiptFile && !ocrLoading ? (
                <button type="button" onClick={() => void runOcr(receiptFile)} className={buttonClass("ghost", "md", "!text-[var(--ink)]")}>
                  <Icon name="refresh" size={19} />
                  อ่านใหม่อีกครั้ง
                </button>
              ) : undefined
            }
          >
            {ocrMessage.text}
          </Notice>
        )}

        {overPettyLimit && (
          <Notice tone="warn" title="รายการนี้เกินวงเงินเงินสดย่อย" illustration={ILLUSTRATION.overLimit}>
            ยอด ฿{formatBaht(totalNumber)} สูงกว่าวงเงินคงเหลือ ฿{formatBaht(pettyRemaining)}
            {form.fundType === "เงินทดรองจ่าย"
              ? fundTypeTouched
                ? ""
                : " ระบบเลือกเงินทดรองจ่ายให้อัตโนมัติ"
              : " เปลี่ยนเป็นเงินทดรองจ่ายได้ที่ประเภทเงิน"}
          </Notice>
        )}

        {categorySuggestedByAi && <Notice tone="info">หมวดหมู่นี้ระบบแนะนำให้ ลองเช็กอีกครั้ง</Notice>}

        {/* ---------------- 1 ประเภทเงินและหมวดหมู่ */}
        <Group className="!px-[15px] !pb-2.5 !pt-3">
          <GroupTitle number="1" title="ประเภทเงินและหมวดหมู่" />
          <div className="pb-1 pt-1">
            <p id="f-fund-type-label" className="mb-1.5 text-[13px] font-bold text-[var(--ink)]">
              ประเภทเงิน
            </p>
            <Segmented<FundType>
              labelledBy="f-fund-type-label"
              value={form.fundType}
              options={[
                { value: "เงินสดย่อย", label: "เงินสดย่อย" },
                { value: "เงินทดรองจ่าย", label: "เงินทดรองจ่าย" },
              ]}
              onChange={(option) => {
                set("fundType", option);
                setFundTypeTouched(true);
              }}
            />
            {pettyCashContext && (
              <p className="mt-1.5 text-[13px] text-[var(--muted)]">
                ใช้เงินสดย่อยไปแล้ว <strong className="text-[var(--ink)]">฿{formatBaht(pettyCashContext.usedThisMonth)}</strong> เดือนนี้ (เหลือ{" "}
                <strong className="text-[var(--ink)]">฿{formatBaht(pettyRemaining)}</strong>)
              </p>
            )}
          </div>

          <FieldRow label="หมวดหมู่ (ตาม Odoo)" htmlFor="odoo-category" className="relative">
            <ComboBox
              id="odoo-category"
              options={CATEGORY_OPTIONS}
              value={form.odooCategory}
              onChange={(value) => {
                set("odooCategory", value);
                setCategorySuggestedByAi(false); // the user is reviewing it now, however briefly
                // Category and acc name always pair together — picking a
                // known category (from the dropdown, or auto-matched) fills
                // in its acc name too; accName still stays freely editable.
                const pairedAccName = getAccNameForCategory(value);
                if (pairedAccName) set("accName", pairedAccName);
              }}
              placeholder="พิมพ์เพื่อค้นหา เช่น เดินทาง, อาหาร"
              required
              picker={{ title: "เลือกหมวดหมู่", searchLabel: "ค้นหาหมวดหมู่", emptyLabel: "เลือกหมวดหมู่", categoryIcons: true }}
            />
          </FieldRow>

          <FieldRow label="ประเภทเอกสาร" htmlFor="f-doc-type" className={SPLIT_ROW}>
            <div className="flex w-full min-w-0 items-center justify-between gap-2">
              <DocTypeIcon type={form.documentType} className="text-[var(--ink)]" />
              <select
                id="f-doc-type"
                className={`${rowInputClass} flex-1 [text-align-last:right]`}
                value={form.documentType}
                onChange={(e) => set("documentType", e.target.value as DocumentType)}
              >
                {DOCUMENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </FieldRow>

          <FieldRow label="ชื่อบัญชี (Acc name)" htmlFor="acc-name" className="relative">
            <ComboBox
              id="acc-name"
              options={ACC_NAME_OPTIONS}
              value={form.accName}
              onChange={(value) => {
                set("accName", value);
                setCategorySuggestedByAi(false);
              }}
              placeholder="พิมพ์เพื่อค้นหา เช่น สวัสดิการ, ไฟฟ้า"
              picker={{ title: "เลือกชื่อบัญชี", searchLabel: "ค้นหาชื่อบัญชี", emptyLabel: "ค้นหาชื่อบัญชี", icon: "search" }}
            />
          </FieldRow>
        </Group>

        {/* ---------------- 2 ผู้ขายและเอกสาร */}
        <Group className="!px-[15px] !pb-2.5 !pt-3">
          {/* "ข้อมูล" is kept for screen readers (and existing page checks) without changing the design's heading. */}
          <GroupTitle
            number="2"
            title={
              <>
                <span className="sr-only">ข้อมูล</span>ผู้ขายและเอกสาร
              </>
            }
          />
          <FieldRow label="ชื่อซัพพลายเออร์ (ไทย)" htmlFor="f-supplier-th">
            <input id="f-supplier-th" className={rowInputClass} value={form.supplierNameTh} onChange={(e) => set("supplierNameTh", e.target.value)} required />
          </FieldRow>
          <FieldRow label="ชื่อซัพพลายเออร์ (English)" htmlFor="f-supplier-en">
            <input id="f-supplier-en" className={rowInputClass} value={form.supplierNameEn} onChange={(e) => set("supplierNameEn", e.target.value)} />
          </FieldRow>
          <FieldRow label="รายละเอียดค่าใช้จ่าย" htmlFor="f-detail" stacked>
            <textarea
              id="f-detail"
              className={`${rowInputClass} min-h-[60px] resize-y !text-left`}
              rows={2}
              value={form.expenseDetail}
              onChange={(e) => set("expenseDetail", e.target.value)}
              required
            />
          </FieldRow>
          <FieldRow label="วันที่ในบิล" htmlFor="f-bill-date">
            <input
              id="f-bill-date"
              type="date"
              className={`${rowInputClass} tabular-nums [&::-webkit-datetime-edit]:block`}
              value={form.billDate}
              onChange={(e) => set("billDate", e.target.value)}
              onBlur={() => void refreshPettyCashClassification(form.billDate, form.grandTotal)}
              required
            />
          </FieldRow>
          <FieldRow label="เลขที่เอกสาร" htmlFor="f-doc-no">
            <input id="f-doc-no" className={rowInputClass} value={form.documentNumber} onChange={(e) => set("documentNumber", e.target.value)} required />
          </FieldRow>
          <FieldRow label="เลขที่ PO (ถ้ามี)" htmlFor="f-po">
            <input id="f-po" className={rowInputClass} value={form.poNumber} onChange={(e) => set("poNumber", e.target.value)} />
          </FieldRow>
        </Group>

        {/* ---------------- 3 ยอดเงิน */}
        <Group className="!px-[15px] !pb-2.5 !pt-3">
          <GroupTitle number="3" title="ยอดเงิน" />
          <button
            type="button"
            role="switch"
            aria-checked={form.hasVat}
            aria-label="เอกสารนี้มี VAT 7%"
            onClick={() => setVatEnabled(!form.hasVat)}
            className="flex min-h-11 w-full items-center gap-2.5 rounded-[10px] text-left text-[13px] font-bold text-[var(--ink)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)]"
          >
            <span
              aria-hidden="true"
              className={`grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[5px] border-2 transition-colors duration-150 ${
                form.hasVat ? "border-[var(--brand)] bg-[var(--brand)] text-white" : "border-[var(--field-line)] bg-white"
              }`}
            >
              {form.hasVat && <Icon name="check" size={16} />}
            </span>
            เอกสารนี้มี VAT 7%
          </button>
          {form.hasVat ? (
            <>
              <FieldRow label="ก่อน VAT" htmlFor="f-before-vat" className={SPLIT_ROW}>
                <div className="flex w-full min-w-0 items-center justify-between gap-2">
                  <span aria-hidden="true" className="text-[16px] font-bold text-[var(--ink)]">฿</span>
                  <input id="f-before-vat" type="text" inputMode="decimal" placeholder="0.00" className={moneyInputClass} value={formatMoneyDisplay(form.amountBeforeVat)} onChange={(e) => handleAmountBeforeVatChange(parseMoneyInput(e.target.value))} onBlur={() => void refreshPettyCashClassification(form.billDate, form.grandTotal)} required />
                </div>
              </FieldRow>
              <FieldRow label="VAT 7%" htmlFor="f-vat" className={SPLIT_ROW}>
                <div className="flex w-full min-w-0 items-center justify-between gap-2">
                  <span aria-hidden="true" className="text-[16px] font-bold text-[var(--ink)]">฿</span>
                  <input id="f-vat" type="text" inputMode="decimal" placeholder="0.00" className={moneyInputClass} value={formatMoneyDisplay(form.vatAmount)} onChange={(e) => set("vatAmount", parseMoneyInput(e.target.value))} required />
                </div>
              </FieldRow>
              <FieldRow label="ยอดรวม" htmlFor="f-total" className={SPLIT_ROW}>
                <div className="flex w-full min-w-0 items-center justify-between gap-2">
                  <span aria-hidden="true" className="text-[16px] font-bold text-[var(--ink)]">฿</span>
                  <input id="f-total" type="text" inputMode="decimal" placeholder="0.00" className={moneyInputClass} value={formatMoneyDisplay(form.grandTotal)} onChange={(e) => handleGrandTotalChange(parseMoneyInput(e.target.value))} onBlur={() => void refreshPettyCashClassification(form.billDate, form.grandTotal)} required />
                </div>
              </FieldRow>
            </>
          ) : (
            <FieldRow label="ยอดสุทธิ / ยอดรวม" htmlFor="f-net-total" className={SPLIT_ROW} hint="ระบบจะบันทึกยอดก่อน VAT เท่ากับยอดสุทธิ และ VAT เป็น 0 บาท">
              <div className="flex w-full min-w-0 items-center justify-between gap-2">
                <span aria-hidden="true" className="text-[16px] font-bold text-[var(--ink)]">฿</span>
                <input id="f-net-total" type="text" inputMode="decimal" placeholder="0.00" className={moneyInputClass} value={formatMoneyDisplay(form.grandTotal)} onChange={(e) => handleGrandTotalChange(parseMoneyInput(e.target.value))} onBlur={() => void refreshPettyCashClassification(form.billDate, form.grandTotal)} required />
              </div>
            </FieldRow>
          )}
        </Group>

        {/* Re-take or swap the photo — typed data stays (screen 19). */}
        {receiptFile && (
          <div className="flex items-center justify-between gap-3 md:justify-around">
            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="group flex min-h-[58px] items-center gap-3 rounded-[14px] text-[13px] font-bold text-[var(--brand-deep)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-[var(--brand)] active:scale-[.97] md:min-h-11 md:gap-2 md:px-3 md:text-[15px] md:hover:bg-[var(--mint)]"
            >
              <span className="order-2 grid h-[54px] w-[54px] shrink-0 place-items-center rounded-full bg-[var(--brand)] text-white shadow-[0_5px_12px_#17473735] group-hover:bg-[var(--brand-deep)] md:order-1 md:h-auto md:w-auto md:bg-transparent md:text-[var(--brand-deep)] md:shadow-none md:group-hover:bg-transparent">
                <Icon name="camera" size={24} className="md:!h-5 md:!w-5" />
              </span>
              <span className="order-1 md:order-2">ถ่ายรูปใหม่</span>
            </button>
            <button type="button" onClick={() => fileInputRef.current?.click()} className={buttonClass("ghost", "md")}>
              <Icon name="attach" size={20} />
              แนบไฟล์ใหม่
            </button>
          </div>
        )}

        {/* ------------------------------------------------ save bar: sticky above the phone tab bar */}
        <div className="sticky bottom-[calc(61px+max(env(safe-area-inset-bottom),0.25rem))] z-20 -mx-4 border-t border-[var(--line)] bg-[var(--surface-raised)] px-4 pb-2 pt-[7px] sm:-mx-5 sm:px-5 md:bottom-4 md:mx-0 md:rounded-[16px] md:border-t-0 md:bg-[var(--surface)] md:px-3 md:py-2.5">
          <div className="expense-dock-inner">
            {duplicateMatch ? (
              <div className="grid gap-2">
                <Notice
                  tone="warn"
                  role="alert"
                  title={`รายการนี้อาจซ้ำกับ ${duplicateMatch.id} (ร้าน ยอด และวันที่เดียวกัน)`}
                  illustration={ILLUSTRATION.duplicate}
                >
                  {duplicateMatch.supplierNameTh || duplicateMatch.supplierNameEn} · ฿{formatBaht(duplicateMatch.grandTotal)} · {duplicateMatch.billDate}
                </Notice>
                <div className="grid gap-1 md:flex md:justify-end md:gap-2">
                  <ActionButton type="button" size="lg" onClick={() => void confirmDuplicateAndSubmit()} disabled={submitting} className="w-full md:w-auto">
                    {submitting ? "กำลังบันทึก..." : "ยืนยันบันทึก (ไม่ซ้ำ)"}
                  </ActionButton>
                  <ActionButton type="button" variant="ghost" size="lg" onClick={cancelDuplicateWarning} disabled={submitting} className="w-full md:w-auto">
                    กลับไปแก้ไข
                  </ActionButton>
                </div>
              </div>
            ) : (
              <div className="grid gap-1.5 md:flex md:items-center md:justify-between md:gap-4">
                <div className="grid min-h-[54px] content-center">
                  <span className="text-[13px] text-[var(--muted)]">ยอดรวม</span>
                  <strong className="text-[31px] font-bold leading-[1.14] text-[var(--brand-deep)] tabular-nums">฿{formatAmount2(totalNumber)}</strong>
                </div>
                <ActionButton type="submit" size="lg" disabled={submitting || checkingDuplicate} className="w-full md:w-auto md:min-w-[150px]">
                  {submitting ? "กำลังบันทึก..." : checkingDuplicate ? "กำลังตรวจสอบรายการซ้ำ..." : "บันทึกรายการ"}
                </ActionButton>
              </div>
            )}
          </div>
        </div>
      </div>

      {showSuccessDialog && (
        <SuccessDialog
          title="บันทึกแล้ว"
          summary={
            savedSummary ? (
              <>
                {savedSummary.id && `${savedSummary.id} · `}
                <strong>฿{formatAmount2(savedSummary.total)}</strong>
              </>
            ) : undefined
          }
          status={savedSummary?.status ?? "รอตรวจ"}
          primaryLabel="บันทึกบิลถัดไป"
          onPrimary={() => {
            setShowSuccessDialog(false);
            onNextBill?.();
          }}
          secondaryLabel="ไปหน้าภาพรวม"
          onSecondary={() => router.push("/dashboard")}
          onClose={() => setShowSuccessDialog(false)}
        />
      )}

      {/* Same overlay the multi-file flow uses — one receipt used to get only
          a thin strip inside the attachment box, which was easy to miss. */}
      {ocrLoading && !ocrOverlayDismissed && (
        <OcrProgressOverlay currentFileName={receiptFile?.name} onDismiss={() => setOcrOverlayDismissed(true)} />
      )}
    </form>
  );
}
