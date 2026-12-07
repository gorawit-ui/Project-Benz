"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { numberToThaiBahtText } from "@/lib/thaiBahtText";
import type { ExpenseRow } from "@/lib/sheets";
import type { PayeeTemplate } from "@/lib/payeeTemplates";
import { formatThaiNationalId } from "@/lib/thaiId";
import ComboBox from "./ComboBox";
import { prepareFileForUpload } from "@/lib/imageForOcr";
import { formatThaiMonthLabel } from "@/lib/month";
import BilliMascot from "./BilliMascot";
import { ActionButton, FieldRow, Group, GroupTitle, ILLUSTRATION, Icon, IconButton, Notice, buttonClass, rowInputClass } from "./ui";

export default function ReceiptDocForm({ defaultPayeeName }: { defaultPayeeName: string }) {
  const [payeeName, setPayeeName] = useState(defaultPayeeName);
  const [idNumber, setIdNumber] = useState("");
  const [expenseDetail, setExpenseDetail] = useState("");
  const [amountText, setAmountText] = useState("");
  const [idCardImage, setIdCardImage] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The failed request happened while the browser was offline (design 98). */
  const [errorOffline, setErrorOffline] = useState(false);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloadFilename, setDownloadFilename] = useState<string>("เอกสารรับเงิน.pdf");
  const [driveLink, setDriveLink] = useState<string | null>(null);
  const [bundleLink, setBundleLink] = useState<string | null>(null);
  const [linkedExpenseId, setLinkedExpenseId] = useState<string | null>(null);
  const [driveWarning, setDriveWarning] = useState<string | null>(null);
  const [bundleWarning, setBundleWarning] = useState<string | null>(null);

  // A brief, self-dismissing center-screen toast (e.g. "สร้างเอกสารรับเงินเสร็จแล้ว",
  // "ดาวน์โหลดเอกสารรับเงินแล้ว") — `visible` drives the fade in/out transition,
  // and the toast is only removed from the DOM after the fade-out finishes.
  const [toast, setToast] = useState<{ text: string; visible: boolean } | null>(null);
  const toastTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  function showToast(text: string) {
    toastTimersRef.current.forEach(clearTimeout);
    setToast({ text, visible: true });
    const hideTimer = setTimeout(() => {
      setToast((prev) => (prev ? { ...prev, visible: false } : prev));
      const removeTimer = setTimeout(() => setToast(null), 300);
      toastTimersRef.current.push(removeTimer);
    }, 2200);
    toastTimersRef.current = [hideTimer];
  }

  useEffect(() => {
    return () => toastTimersRef.current.forEach(clearTimeout);
  }, []);

  // Cash-bill rows this เอกสารรับเงิน can optionally be linked to — see
  // "ผูกกับบิลเงินสด (ถ้ามี)" below. This month's AND last month's: a cash
  // bill dated in late November is often handled in December, and showing
  // only the current month hid it. Each row carries the month tab it lives
  // in, which /api/receipt-doc needs to write the link back. Fetched once on
  // mount; failing to load is a convenience miss only, never blocks the form.
  const [pendingRows, setPendingRows] = useState<{ row: ExpenseRow; month: string }[]>([]);
  const [expenseRowId, setExpenseRowId] = useState("");
  const pendingRowsMonth = pendingRows.find((item) => item.row.id === expenseRowId)?.month ?? null;

  const cameraInputRef = useRef<HTMLInputElement>(null);
  // The success card renders below the submit button — out of view on a
  // phone, so the finished document looked like nothing had happened.
  const successRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!downloadUrl) return;
    successRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    successRef.current?.focus({ preventScroll: true });
  }, [downloadUrl]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Saved ผู้รับเงิน (name + ID number + ID-card image). Picking one fills the
  // top of the form so only the description and amount are left to type —
  // re-keying a 13-digit ID and re-shooting the card photo every time was the
  // slowest, most error-prone part of this form.
  const [templates, setTemplates] = useState<PayeeTemplate[]>([]);
  const [selectedTemplate, setSelectedTemplate] = useState<PayeeTemplate | null>(null);
  const [saveAsTemplate, setSaveAsTemplate] = useState(false);
  const [templateBusy, setTemplateBusy] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);
  /** Payee whose delete button is armed and awaiting confirmation. */
  const [confirmDeleteName, setConfirmDeleteName] = useState<string | null>(null);

  /** Refetches the saved-payee list (after saving one). */
  async function loadTemplates() {
    try {
      const res = await fetch("/api/payee-templates");
      if (!res.ok) return; // convenience only — never blocks the form
      const data = await res.json();
      setTemplates((data.templates ?? []) as PayeeTemplate[]);
    } catch {
      // ignore: the form still works fully without saved templates
    }
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/payee-templates")
      .then((res) => (res.ok ? res.json() : { templates: [] }))
      .then((data) => {
        if (cancelled) return;
        setTemplates((data.templates ?? []) as PayeeTemplate[]);
      })
      .catch(() => {
        // saved payees are a convenience only — leave the picker hidden
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Handles the name field. Typing anything that isn't a saved payee just
   * sets the name; landing exactly on a saved one also fills their ID and
   * switches to their stored card image.
   */
  function handlePayeeNameChange(name: string) {
    setPayeeName(name);
    const match = templates.find((t) => t.payeeName === name) ?? null;
    setSelectedTemplate(match);
    setConfirmDeleteName(null);
    if (!match) return;
    setIdNumber(match.idNumber);
    // Drop any locally-attached file: the saved Drive image is used instead
    // (the server re-reads it by id), and keeping both would be ambiguous.
    setIdCardImage(null);
  }

  /**
   * Removes a saved payee from the picker. Two-step (the button arms, then
   * confirms) because it's destructive and sits right next to the picker —
   * a stray tap should not silently drop someone's saved details.
   *
   * Deletes the sheet entry only: the ID-card image stays in Drive, since
   * removing a file outright is a bigger step than tidying a dropdown and
   * isn't what this button promises.
   */
  async function handleDeleteTemplate(payeeName: string) {
    setTemplateBusy(true);
    setTemplateNotice(null);
    try {
      const res = await fetch(`/api/payee-templates?payeeName=${encodeURIComponent(payeeName)}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "ลบไม่สำเร็จ");
      }
      setTemplates((prev) => prev.filter((t) => t.payeeName !== payeeName));
      // Clear the selection if the deleted payee was the one in use, but
      // leave the already-filled fields alone — the user may still be
      // partway through this document.
      setSelectedTemplate((prev) => (prev?.payeeName === payeeName ? null : prev));
      setConfirmDeleteName(null);
      showToast("ลบชื่อออกจากรายการแล้ว");
    } catch (err) {
      setTemplateNotice(err instanceof Error ? err.message : "ลบไม่สำเร็จ");
    } finally {
      setTemplateBusy(false);
    }
  }

  /** Saves the current name/ID/card image for reuse next time. */
  async function handleSaveTemplate() {
    if (!payeeName.trim()) {
      setTemplateNotice("กรอกชื่อผู้รับเงินก่อนบันทึก");
      return;
    }
    setTemplateBusy(true);
    setTemplateNotice(null);
    try {
      const body = new FormData();
      body.append("payeeName", payeeName.trim());
      body.append("idNumber", idNumber.trim());
      if (idCardImage) body.append("idCardImage", await prepareFileForUpload(idCardImage));
      // Preserve the already-stored image when re-saving without a new file.
      if (selectedTemplate?.payeeName === payeeName.trim()) {
        body.append("existingIdCardFileId", selectedTemplate.idCardFileId);
        body.append("existingIdCardLink", selectedTemplate.idCardLink);
      }
      const res = await fetch("/api/payee-templates", { method: "POST", body });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "บันทึกไม่สำเร็จ");
      }
      const data = await res.json();
      setSelectedTemplate(data.template as PayeeTemplate);
      await loadTemplates();
      showToast("บันทึกไว้แล้ว ครั้งหน้าเลือกได้เลย");
    } catch (err) {
      setTemplateNotice(err instanceof Error ? err.message : "บันทึกไม่สำเร็จ");
    } finally {
      setTemplateBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    const now = new Date();
    const lastMonth = formatThaiMonthLabel(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    const loadMonth = (url: string) =>
      fetch(url)
        .then((res) => (res.ok ? res.json() : { rows: [], month: null }))
        .then((data) =>
          ((data.rows ?? []) as ExpenseRow[])
            .filter((row) => row.documentType === "บิลเงินสด" && !row.receiptDocLink && row.status !== "ยกเลิก")
            .map((row) => ({ row, month: String(data.month ?? "") }))
        )
        .catch(() => [] as { row: ExpenseRow; month: string }[]);
    // Listing cash bills to link is a convenience only — a failed month just leaves fewer options.
    Promise.all([loadMonth("/api/expenses"), loadMonth(`/api/expenses?month=${encodeURIComponent(lastMonth)}`)]).then(
      ([current, previous]) => {
        if (!cancelled) setPendingRows([...current, ...previous].filter((item) => item.month));
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const amountNumber = parseFloat(amountText);
  const bahtText = useMemo(
    () => (Number.isFinite(amountNumber) && amountNumber > 0 ? numberToThaiBahtText(amountNumber) : ""),
    [amountNumber]
  );

  /** Windows/Mac/Linux all disallow these in filenames; strip rather than reject so a stray character never blocks the download. */
  function sanitizeForFilename(value: string): string {
    return value.replace(/[\\/:*?"<>|]/g, "").trim();
  }

  /** compactDocDate is "YYYYMMDD" (e.g. "20260826"), from the server's X-Doc-Date-Compact header. */
  function buildDownloadFilename(compactDocDate: string): string {
    const parts = [payeeName, expenseDetail, `${Math.round(amountNumber)}บาท`, compactDocDate]
      .map((part) => sanitizeForFilename(part))
      .filter(Boolean);
    return parts.length > 0 ? `${parts.join("_")}.pdf` : "เอกสารรับเงิน.pdf";
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setErrorOffline(false);
    setDownloadUrl(null);
    setDriveLink(null);
    setBundleLink(null);
    setLinkedExpenseId(null);
    setDriveWarning(null);
    setBundleWarning(null);
    setSubmitting(true);

    try {
      const formData = new FormData();
      formData.append("payeeName", payeeName);
      formData.append("idNumber", idNumber);
      formData.append("expenseDetail", expenseDetail);
      formData.append("amountNumber", amountText);
      if (idCardImage) formData.append("idCardImage", await prepareFileForUpload(idCardImage));
      // No fresh photo but a template is in use → let the server pull that
      // payee's stored card image out of Drive by id.
      else if (selectedTemplate?.idCardFileId) {
        formData.append("idCardFileId", selectedTemplate.idCardFileId);
      }
      if (expenseRowId) {
        formData.append("expenseRowId", expenseRowId);
        if (pendingRowsMonth) formData.append("monthTab", pendingRowsMonth);
      }

      const res = await fetch("/api/receipt-doc", { method: "POST", body: formData });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "สร้างเอกสารไม่สำเร็จ");
      }

      // The Drive upload + sheet-link step is additive on the server side and
      // never fails the response — its outcome (if any) rides along as
      // headers next to the PDF bytes so the direct-download path below is
      // completely unaffected.
      const uploadedLink = res.headers.get("X-Drive-Web-View-Link");
      const linkedId = res.headers.get("X-Linked-Expense-Id");
      const compactDocDate = res.headers.get("X-Doc-Date-Compact") ?? "";
      const uploadError = res.headers.get("X-Drive-Upload-Error");
      const evidenceBundleLink = res.headers.get("X-Cash-Bill-Bundle-Link");
      const evidenceBundleError = res.headers.get("X-Cash-Bill-Bundle-Error");

      const blob = await res.blob();
      setDownloadUrl(URL.createObjectURL(blob));
      setDownloadFilename(buildDownloadFilename(compactDocDate));
      if (uploadedLink) setDriveLink(uploadedLink);
      if (linkedId) setLinkedExpenseId(linkedId);
      if (uploadError) setDriveWarning(decodeURIComponent(uploadError));
      if (evidenceBundleLink) setBundleLink(evidenceBundleLink);
      if (evidenceBundleError) setBundleWarning(decodeURIComponent(evidenceBundleError));
      showToast("สร้างเอกสารเสร็จแล้ว");
    } catch (err) {
      setErrorOffline(typeof navigator !== "undefined" && !navigator.onLine);
      setError(err instanceof Error ? err.message : "อุ๊ปส์ มีบางอย่างไม่เรียบร้อย ลองใหม่อีกทีนะ");
    } finally {
      setSubmitting(false);
    }
  }

  const showingTemplate = selectedTemplate !== null && selectedTemplate.payeeName === payeeName;
  const confirmingDelete = selectedTemplate !== null && confirmDeleteName === selectedTemplate.payeeName;
  const linkedRow = pendingRows.find((item) => item.row.id === expenseRowId)?.row ?? null;
  const amountShown = Number.isFinite(amountNumber) && amountNumber > 0
    ? `฿${amountNumber.toLocaleString("th-TH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : "";

  return (
    <form onSubmit={handleSubmit} className="grid gap-4 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] md:items-start md:gap-[18px]">
      <div className="grid min-w-0 gap-4">
        <Group>
          <GroupTitle number="1" title="ข้อมูลผู้รับเงิน" />
          {/* The saved-payee picker lives ON the name field rather than in a box
              above it: choosing a saved person IS a way of filling this field, and
              a separate control repeated the name and ID immediately below itself.
              The label floats over the left of a full-width input so the saved-
              payee list can open at the whole row's width. */}
          <div className="relative border-b border-[var(--line)] py-1.5">
            <label
              htmlFor="payee-name"
              className="pointer-events-none absolute left-0 top-1/2 z-[1] max-w-[40%] -translate-y-1/2 text-[13px] font-bold text-[var(--ink)]"
            >
              ชื่อผู้รับเงิน<span className="text-[var(--danger)]"> *</span>
            </label>
            <ComboBox
              id="payee-name"
              className="block min-h-[46px] w-full min-w-0 rounded-[10px] border border-transparent bg-transparent py-2 pl-[42%] text-right text-[16px] text-[var(--ink)] placeholder:text-[var(--muted)] focus:border-[var(--brand)] focus:bg-[var(--mint)] focus:outline-none"
              value={payeeName}
              onChange={handlePayeeNameChange}
              options={templates.map((t) => ({
                value: t.payeeName,
                meta: formatThaiNationalId(t.idNumber),
              }))}
              // A national ID is a detail about the person, not a tag for them —
              // it belongs under the name, the way a contact list reads.
              optionLayout="stacked"
              placeholder="เลือกหรือพิมพ์ชื่อผู้รับเงิน"
              required
            />
          </div>

          <FieldRow
            label="เลขบัตรประชาชน"
            htmlFor="payee-id"
            required
            hint={idNumber.replace(/\D/g, "").length === 13 ? <span className="tabular-nums">{formatThaiNationalId(idNumber)}</span> : undefined}
          >
            <input
              id="payee-id"
              className={`${rowInputClass} tabular-nums`}
              value={idNumber}
              onChange={(e) => setIdNumber(e.target.value)}
              inputMode="numeric"
              placeholder="กรอกเลขบัตรประชาชน"
              required
            />
          </FieldRow>

          {/* Shown only once a saved payee is actually in use: this describes
              the result of picking one, so it belongs with the filled fields.
              Info and action stay separate: the delete is its own 44px button. */}
          {showingTemplate && selectedTemplate && (
            <div className="mt-3 flex items-center gap-2">
              <Notice tone="info" className="flex-1">
                เติมจากชื่อที่บันทึกไว้
                {selectedTemplate.idCardFileId
                  ? " · ใช้รูปบัตรเดิม ไม่ต้องแนบใหม่"
                  : " · ยังไม่มีรูปบัตรที่บันทึกไว้"}
              </Notice>
              <button
                type="button"
                onClick={() => {
                  setTemplateNotice(null);
                  setConfirmDeleteName(selectedTemplate.payeeName);
                }}
                aria-label="ลบรายชื่อ"
                title={`ลบ ${selectedTemplate.payeeName} ออกจากรายการที่บันทึกไว้`}
                className={buttonClass("secondary", "md", "h-11 w-11 shrink-0 !px-0")}
              >
                <Icon name="delete" size={20} />
              </button>
            </div>
          )}
          {templateNotice && confirmDeleteName === null && !saveAsTemplate && (
            <p className="mt-2 flex items-center gap-1.5 text-[13px] font-bold text-[var(--danger)]">
              <Icon name="warning" size={15} />
              {templateNotice}
            </p>
          )}
        </Group>

        <Group>
          <GroupTitle number="2" title="รายละเอียดเอกสาร" />
          <FieldRow label="ได้รับเงินจากบริษัทเป็นค่า" htmlFor="rd-detail" required stacked>
            <input
              id="rd-detail"
              className={`${rowInputClass} !text-left`}
              value={expenseDetail}
              onChange={(e) => setExpenseDetail(e.target.value)}
              placeholder="เช่น ซื้ออุปกรณ์ทำความสะอาด ที่ร้าน 7-Eleven"
              required
            />
          </FieldRow>

          <FieldRow label="จำนวนเงิน" htmlFor="rd-amount" required>
            <span aria-hidden="true" className="text-[16px] font-bold text-[var(--muted)]">
              ฿
            </span>
            <input
              id="rd-amount"
              type="number"
              step="0.01"
              min="0.01"
              inputMode="decimal"
              placeholder="0.00"
              className={`${rowInputClass} tabular-nums`}
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              required
            />
          </FieldRow>
          {bahtText && (
            <p id="rd-amount-words" className="pt-2 text-[13px] text-[var(--muted)]">
              {bahtText}
            </p>
          )}
        </Group>

        <Group>
          <GroupTitle number="3" title="หลักฐานและบิลเงินสด" />
          <p className="text-[13px] font-bold text-[var(--ink)]">รูปสำเนาบัตรประชาชน</p>

          {idCardImage && (
            <div className="mt-2 flex items-center gap-3 rounded-[14px] bg-[var(--surface-subtle)] p-2.5">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[10px] bg-[var(--mint)] text-[var(--brand-deep)]">
                <Icon name="image" size={20} />
              </span>
              <p className="min-w-0 truncate text-[13px] text-[var(--ink)]">ไฟล์ที่แนบ: {idCardImage.name}</p>
            </div>
          )}
          {!idCardImage && selectedTemplate?.idCardLink && (
            <div className="mt-2 flex items-center gap-3 rounded-[14px] bg-[var(--surface-subtle)] p-2.5">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[10px] bg-[var(--blue)] text-[var(--info)]">
                <Icon name="image" size={20} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-bold text-[var(--ink)]">ใช้รูปบัตรที่บันทึกไว้</p>
                <p className="text-[13px] text-[var(--muted)]">แนบไฟล์ใหม่ได้ถ้าต้องการเปลี่ยน</p>
              </div>
              <a
                href={selectedTemplate.idCardLink}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClass("ghost", "md", "shrink-0 !px-3")}
              >
                ดูรูป
              </a>
            </div>
          )}

          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => cameraInputRef.current?.click()} className={buttonClass("ghost", "md", "text-[var(--ink)]")}>
              <Icon name="camera" size={20} />
              ถ่ายรูปบัตร
            </button>
            <button type="button" onClick={() => fileInputRef.current?.click()} className={buttonClass("ghost", "md", "text-[var(--ink)]")}>
              <Icon name="attach" size={20} />
              แนบไฟล์
            </button>
          </div>

          {/* Rear-camera-first on mobile: accept + capture opens the camera directly. */}
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => setIdCardImage(e.target.files?.[0] ?? null)}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg"
            className="hidden"
            onChange={(e) => setIdCardImage(e.target.files?.[0] ?? null)}
          />

          {/* Save this person for next time. Deliberately a button rather than
              an on-submit side effect: storing someone's ID card is not
              something to do silently. */}
          <label className="mt-1 flex min-h-11 cursor-pointer items-center gap-2.5 text-[13px] font-bold text-[var(--ink)]">
            <input
              type="checkbox"
              checked={saveAsTemplate}
              onChange={(e) => setSaveAsTemplate(e.target.checked)}
              className="h-[19px] w-[19px] shrink-0 accent-[var(--brand)]"
            />
            <span>บันทึกผู้รับเงินคนนี้ไว้ใช้ครั้งหน้า</span>
          </label>
          {saveAsTemplate && (
            <div className="grid gap-2 pb-1">
              <p className="text-[13px] text-[var(--muted)]">เก็บชื่อ เลขบัตร และรูปบัตร ครั้งหน้าเลือกจากรายชื่อด้านบนได้เลย ไม่ต้องกรอกใหม่</p>
              <ActionButton type="button" variant="secondary" onClick={() => void handleSaveTemplate()} disabled={templateBusy} className="w-full">
                {templateBusy ? "กำลังบันทึก..." : "บันทึกผู้รับเงิน"}
              </ActionButton>
              {templateNotice && confirmDeleteName === null && (
                <p className="flex items-center gap-1.5 text-[13px] font-bold text-[var(--danger)]">
                  <Icon name="warning" size={15} />
                  {templateNotice}
                </p>
              )}
            </div>
          )}

          <FieldRow
            label="ผูกกับบิลเงินสด (ถ้ามี)"
            htmlFor="rd-link-bill"
            hint="เมื่อเลือก ระบบจะบันทึกลิงก์เอกสารรับเงินกลับเข้าไปในรายการ และ copy ทั้งบิลเงินสดกับเอกสารรับเงินไว้ในโฟลเดอร์รวมของรายการนั้น"
            className="mt-1 border-t"
          >
            <div className="relative w-full min-w-0">
              <select
                id="rd-link-bill"
                className={`${rowInputClass} cursor-pointer appearance-none truncate pr-8`}
                value={expenseRowId}
                onChange={(e) => setExpenseRowId(e.target.value)}
              >
                <option value="">ไม่ผูกกับรายการใด</option>
                {pendingRows.map(({ row }) => (
                  <option key={row.id} value={row.id}>
                    {row.id} — {row.supplierNameTh || row.supplierNameEn || "ไม่ระบุซัพพลายเออร์"} ฿
                    {row.grandTotal.toLocaleString("th-TH")} ({row.billDate})
                  </option>
                ))}
              </select>
              <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--brand-deep)]">
                <Icon name="chevron-down" size={18} />
              </span>
            </div>
          </FieldRow>
        </Group>

        {error &&
          (errorOffline ? (
            <Notice tone="warn" role="alert" title="ไม่มีอินเทอร์เน็ต" illustration={ILLUSTRATION.offline}>
              ข้อมูลที่กรอกยังอยู่ — ต่อเน็ตแล้วกดสร้างเอกสารอีกครั้ง ({error})
            </Notice>
          ) : (
            <Notice tone="error" role="alert">
              {error}
            </Notice>
          ))}

        {/* Finishing a receipt document is more work than anything else in the
            app, so the payoff gets its own group rather than a toast that vanishes. */}
        {downloadUrl && (
          <section
            ref={successRef}
            tabIndex={-1}
            className="grid scroll-mt-24 gap-3 rounded-[22px] bg-[var(--surface)] p-4 outline-none md:p-5"
          >
            <BilliMascot mood="success" size="md" decorative className="mx-auto w-28" />
            <h2 className="text-center text-[22px] font-bold text-[var(--ink)]">เอกสารพร้อมแล้ว!</h2>
            {linkedExpenseId && (
              <Notice tone="success">ผูกกับรายการ {linkedExpenseId} แล้ว</Notice>
            )}
            {driveWarning && (
              <Notice tone="warn">สร้าง PDF แล้ว แต่อัปโหลดขึ้น Drive ไม่สำเร็จ — ดาวน์โหลดเก็บไว้ก่อน ({driveWarning})</Notice>
            )}
            {bundleWarning && (
              <Notice tone="warn">สร้างเอกสารและบันทึกลิงก์แล้ว แต่จัดชุดไฟล์ไม่สำเร็จ ({bundleWarning})</Notice>
            )}
            <a
              href={downloadUrl}
              download={downloadFilename}
              onClick={() => showToast("ดาวน์โหลดแล้ว")}
              className={buttonClass("primary", "lg", "w-full")}
            >
              <Icon name="pdf" size={20} />
              ดาวน์โหลด PDF
            </a>
            {driveLink && (
              <a href={driveLink} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "md", "w-full")}>
                <Icon name="external" size={19} />
                เปิดใน Drive
              </a>
            )}
            {bundleLink && (
              <a href={bundleLink} target="_blank" rel="noopener noreferrer" className={buttonClass("ghost", "md", "w-full")}>
                <Icon name="external" size={19} />
                เปิดโฟลเดอร์รวมหลักฐาน
              </a>
            )}
          </section>
        )}

        {/* Mobile: sticky dock flush on top of the tab bar, the button leaving
            the right 4.5rem to the floating Billi. Desktop: a quiet bar at the
            end of the form column. */}
        <div className="sticky bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 -mx-4 border-t border-[var(--line)] bg-[var(--surface-raised)] px-4 py-2 sm:-mx-5 sm:px-5 md:static md:mx-0 md:rounded-[16px] md:border-t-0 md:bg-[var(--surface)] md:px-3 md:py-2.5">
          <button
            type="submit"
            disabled={submitting}
            className={buttonClass("primary", "lg", "w-[calc(100%-4.5rem)] active:scale-[0.97] disabled:active:scale-100 md:w-auto")}
          >
            <Icon name="receipt-doc" size={20} />
            {submitting ? "กำลังสร้างเอกสาร..." : "สร้างเอกสารรับเงิน (.pdf)"}
          </button>
        </div>
      </div>

      {/* Live preview of what goes on the PDF (desktop only; on a phone the
          form itself is the preview). */}
      <section
        aria-label="พรีวิว PDF"
        className="hidden min-w-0 rounded-[22px] bg-[var(--blue)] p-[15px] md:sticky md:top-[132px] md:block"
      >
        <h2 className="mb-3 text-[19px] font-bold text-[var(--ink)]">พรีวิว PDF</h2>
        <div className="grid min-h-[325px] content-start gap-3 rounded-[4px] bg-white p-[17px]">
          <h3 className="text-[17px] font-bold text-[var(--ink)]">เอกสารรับเงิน</h3>
          <dl className="grid gap-3">
            {[
              { term: "ชื่อผู้รับเงิน", value: payeeName.trim() },
              { term: "เลขบัตรประชาชน", value: idNumber.trim() ? formatThaiNationalId(idNumber) : "" },
              { term: "ได้รับเงินจากบริษัทเป็นค่า", value: expenseDetail.trim() },
              { term: "จำนวนเงิน", value: amountShown, extra: bahtText, amount: true },
              ...(linkedRow ? [{ term: "ผูกกับบิลเงินสด", value: `${linkedRow.id} · ${linkedRow.supplierNameTh || linkedRow.supplierNameEn || "ไม่ระบุซัพพลายเออร์"}` }] : []),
            ].map((item) => (
              <div key={item.term} className="border-b border-[var(--line)] pb-1.5">
                <dt className="text-[13px] text-[var(--muted)]">{item.term}</dt>
                <dd className={`break-words text-[16px] text-[var(--ink)] ${item.amount ? "font-bold tabular-nums" : ""}`}>{item.value || "—"}</dd>
                {item.extra && <dd className="text-[13px] text-[var(--muted)]">{item.extra}</dd>}
              </div>
            ))}
          </dl>
        </div>
      </section>

      {confirmingDelete && selectedTemplate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !templateBusy) setConfirmDeleteName(null);
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="rd-delete-title"
            onKeyDown={(e) => {
              if (e.key === "Escape" && !templateBusy) setConfirmDeleteName(null);
            }}
            className="grid w-full max-w-[430px] gap-3 rounded-[24px] bg-[var(--surface)] p-[18px] shadow-[var(--overlay-shadow)]"
          >
            <div className="flex items-center justify-between gap-2.5">
              <h2 id="rd-delete-title" className="text-[22px] font-bold text-[var(--ink)]">
                ลบรายชื่อ
              </h2>
              <IconButton icon="close" label="ปิด" variant="secondary" disabled={templateBusy} onClick={() => setConfirmDeleteName(null)} autoFocus />
            </div>
            <p className="text-[15px] text-[var(--ink)]">
              ลบรายชื่อ {selectedTemplate.payeeName} ออกจากรายการที่บันทึกไว้?
              <span className="mt-1 block text-[13px] text-[var(--muted)]">ข้อมูลที่กรอกในฟอร์มนี้ยังอยู่ · บันทึกใหม่ได้ทุกเมื่อ</span>
            </p>
            {templateNotice && (
              <Notice tone="error" role="alert">
                {templateNotice}
              </Notice>
            )}
            <div className="grid grid-cols-2 gap-2">
              <ActionButton type="button" variant="ghost" size="lg" disabled={templateBusy} onClick={() => setConfirmDeleteName(null)}>
                ยกเลิก
              </ActionButton>
              <ActionButton
                type="button"
                variant="danger"
                size="lg"
                disabled={templateBusy}
                onClick={() => void handleDeleteTemplate(selectedTemplate.payeeName)}
              >
                {templateBusy ? "กำลังลบ..." : "ลบรายชื่อ"}
              </ActionButton>
            </div>
          </section>
        </div>
      )}

      {toast && (
        <div
          className="pointer-events-none fixed inset-x-4 top-[76px] z-50 flex justify-center md:left-auto md:right-[22px] md:top-[128px] md:w-[390px]"
          aria-live="polite"
        >
          <div
            className={`flex min-h-[54px] w-full items-center gap-2.5 rounded-[14px] bg-[#E8F3EE] px-3 py-1.5 text-[15px] font-bold text-[var(--brand-deep)] shadow-[var(--overlay-shadow)] transition-all duration-300 ${
              toast.visible ? "translate-y-0 opacity-100" : "-translate-y-1 opacity-0"
            }`}
          >
            <Icon name="check" size={19} />
            {toast.text}
          </div>
        </div>
      )}
    </form>
  );
}
