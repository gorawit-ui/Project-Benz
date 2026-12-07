"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { DocumentType, ExpenseRow, FundType } from "@/lib/sheets";
import { ACC_NAME_OPTIONS, CATEGORY_OPTIONS, getAccNameForCategory } from "@/lib/categoryMapping";
import { DOCUMENT_TYPES, FUND_TYPES } from "@/lib/expenseInput";
import ComboBox from "./ComboBox";
import ReceiptViewer from "./ReceiptViewer";
import { ActionButton, CategoryIcon, DocTypeIcon, FieldRow, GroupTitle, Icon, IconButton, Notice, rowInputClass } from "./ui";

type Fields = {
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
};

function fieldsFrom(row: ExpenseRow): Fields {
  return {
    fundType: row.fundType,
    documentType: row.documentType,
    documentNumber: row.documentNumber,
    poNumber: row.poNumber,
    billDate: row.billDate,
    supplierNameTh: row.supplierNameTh,
    supplierNameEn: row.supplierNameEn,
    expenseDetail: row.expenseDetail,
    odooCategory: row.odooCategory,
    accName: row.accName,
    amountBeforeVat: String(row.amountBeforeVat),
    vatAmount: String(row.vatAmount),
    grandTotal: String(row.grandTotal),
  };
}

/**
 * Edit form for a bill a reviewer sent back ("ต้องแก้ไข"). Saving writes the
 * corrections and returns the bill to รอตรวจ. Before this, "ต้องแก้ไข" was a
 * dead end: the row vanished from the review list and nothing could change it.
 */
export default function EditExpenseDialog({
  row,
  monthTab,
  onClose,
  onSaved,
}: {
  row: ExpenseRow;
  monthTab: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<Fields>(() => fieldsFrom(row));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const firstFieldRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    firstFieldRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  function set<K extends keyof Fields>(key: K, value: Fields[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/expenses/${encodeURIComponent(row.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          monthTab,
          fields: {
            ...form,
            amountBeforeVat: Number(form.amountBeforeVat.replace(/,/g, "")),
            vatAmount: Number(form.vatAmount.replace(/,/g, "")),
            grandTotal: Number(form.grandTotal.replace(/,/g, "")),
          },
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || "บันทึกการแก้ไขไม่สำเร็จ");
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "บันทึกการแก้ไขไม่สำเร็จ");
    } finally {
      setSaving(false);
    }
  }

  const selectClass = `${rowInputClass} cursor-pointer appearance-none !pr-7`;
  const amountClass = `${rowInputClass} tabular-nums`;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[var(--scrim)] md:items-center md:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-expense-title"
        className="flex max-h-[calc(100dvh-24px)] w-full max-w-[520px] flex-col rounded-t-[24px] bg-[var(--surface)] shadow-[var(--overlay-shadow)] md:max-h-[calc(100dvh-32px)] md:max-w-[700px] md:rounded-[24px]"
        onClick={(event) => event.stopPropagation()}
      >
        <div aria-hidden="true" className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-[7px] bg-[#7A8C87] md:hidden" />
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-2">
          <h2 id="edit-expense-title" className="min-w-0 text-[19px] font-bold text-[var(--ink)] md:text-[21px]">
            แก้ไขรายการ {row.id}
          </h2>
          <IconButton icon="close" label="ปิด" variant="secondary" onClick={onClose} />
        </div>

        <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-3.5">
            <p className="text-[13px] text-[var(--muted)]">บันทึกแล้วรายการจะกลับไปที่ “รอตรวจ” อีกครั้ง</p>
            {row.note && (
              <Notice tone="error" title="เหตุผลที่ต้องแก้ไข">
                {row.note}
              </Notice>
            )}
            {row.receiptFileLink && (
              <ReceiptViewer link={row.receiptFileLink} label="ใบเสร็จ" name={row.documentNumber ? `ใบเสร็จ ${row.documentNumber}` : undefined} />
            )}

            <section className="pt-2">
              <GroupTitle number="1" title="ประเภทเงินและหมวดหมู่" />
              <FieldRow label="ประเภทเงิน" htmlFor="edit-fund">
                <span className="relative block w-full">
                  <select id="edit-fund" ref={firstFieldRef} className={selectClass} value={form.fundType} onChange={(e) => set("fundType", e.target.value as FundType)}>
                    {FUND_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  <Chevron />
                </span>
              </FieldRow>
              <FieldRow label="หมวดหมู่ (ตาม Odoo)" htmlFor="edit-category" stacked>
                <div className="flex items-center gap-2">
                  <CategoryIcon category={form.odooCategory} size={28} />
                  <div className="min-w-0 flex-1">
                    <ComboBox
                      id="edit-category"
                      className={`${rowInputClass} !text-left font-bold`}
                      options={CATEGORY_OPTIONS}
                      value={form.odooCategory}
                      onChange={(value) => {
                        set("odooCategory", value);
                        const paired = getAccNameForCategory(value);
                        if (paired) set("accName", paired);
                      }}
                      required
                    />
                  </div>
                </div>
              </FieldRow>
              <FieldRow label="ประเภทเอกสาร" htmlFor="edit-doc-type">
                <DocTypeIcon type={form.documentType} className="text-[var(--muted)]" />
                <span className="relative block w-full">
                  <select id="edit-doc-type" className={selectClass} value={form.documentType} onChange={(e) => set("documentType", e.target.value as DocumentType)}>
                    {DOCUMENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  <Chevron />
                </span>
              </FieldRow>
              <FieldRow label="ชื่อบัญชี (Acc name)" htmlFor="edit-acc" stacked>
                <ComboBox id="edit-acc" className={`${rowInputClass} !text-left font-bold`} options={ACC_NAME_OPTIONS} value={form.accName} onChange={(value) => set("accName", value)} />
              </FieldRow>
            </section>

            <section className="pt-2">
              <GroupTitle number="2" title="ผู้ขายและเอกสาร" />
              <FieldRow label="ชื่อซัพพลายเออร์ (ไทย)" htmlFor="edit-supplier-th">
                <input id="edit-supplier-th" required className={rowInputClass} value={form.supplierNameTh} onChange={(e) => set("supplierNameTh", e.target.value)} />
              </FieldRow>
              <FieldRow label="ชื่อซัพพลายเออร์ (English)" htmlFor="edit-supplier-en">
                <input id="edit-supplier-en" className={rowInputClass} value={form.supplierNameEn} onChange={(e) => set("supplierNameEn", e.target.value)} />
              </FieldRow>
              <FieldRow label="รายละเอียดค่าใช้จ่าย" htmlFor="edit-detail" stacked>
                <textarea id="edit-detail" required rows={2} className={`${rowInputClass} resize-y`} value={form.expenseDetail} onChange={(e) => set("expenseDetail", e.target.value)} />
              </FieldRow>
              <FieldRow label="วันที่ในบิล" htmlFor="edit-bill-date">
                <input id="edit-bill-date" required type="date" className={rowInputClass} value={form.billDate} onChange={(e) => set("billDate", e.target.value)} />
              </FieldRow>
              <FieldRow label="เลขที่เอกสาร" htmlFor="edit-doc-no">
                <input id="edit-doc-no" required className={rowInputClass} value={form.documentNumber} onChange={(e) => set("documentNumber", e.target.value)} />
              </FieldRow>
              <FieldRow label="เลขที่ PO (ถ้ามี)" htmlFor="edit-po">
                <input id="edit-po" className={rowInputClass} value={form.poNumber} onChange={(e) => set("poNumber", e.target.value)} />
              </FieldRow>
            </section>

            <section className="pt-2">
              <GroupTitle number="3" title="ยอดเงิน" />
              <FieldRow label="ก่อน VAT" htmlFor="edit-before-vat">
                <span className="text-[16px] text-[var(--muted)]" aria-hidden="true">฿</span>
                <input id="edit-before-vat" required inputMode="decimal" className={amountClass} value={form.amountBeforeVat} onChange={(e) => set("amountBeforeVat", e.target.value)} />
              </FieldRow>
              <FieldRow label="VAT" htmlFor="edit-vat">
                <span className="text-[16px] text-[var(--muted)]" aria-hidden="true">฿</span>
                <input id="edit-vat" required inputMode="decimal" className={amountClass} value={form.vatAmount} onChange={(e) => set("vatAmount", e.target.value)} />
              </FieldRow>
              <FieldRow label="ยอดรวม" htmlFor="edit-total">
                <span className="text-[16px] text-[var(--muted)]" aria-hidden="true">฿</span>
                <input id="edit-total" required inputMode="decimal" className={`${amountClass} font-bold`} value={form.grandTotal} onChange={(e) => set("grandTotal", e.target.value)} />
              </FieldRow>
            </section>
          </div>

          <div className="grid shrink-0 gap-1 border-t border-[var(--line)] px-4 pb-[max(14px,env(safe-area-inset-bottom))] pt-2">
            {error && (
              <Notice tone="error" role="alert" className="mb-1">
                {error}
              </Notice>
            )}
            <ActionButton type="submit" size="lg" disabled={saving} className="w-full">
              {saving ? "กำลังบันทึก..." : "บันทึกการแก้ไขและส่งตรวจใหม่"}
            </ActionButton>
            <ActionButton type="button" variant="ghost" onClick={onClose} className="w-full">
              ยกเลิก
            </ActionButton>
          </div>
        </form>
      </div>
    </div>
  );
}

function Chevron() {
  return (
    <span className="pointer-events-none absolute right-1 top-1/2 -translate-y-1/2 text-[var(--ink)]">
      <Icon name="chevron-down" size={18} />
    </span>
  );
}
