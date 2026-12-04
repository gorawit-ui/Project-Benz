"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { DocumentType, ExpenseRow, FundType } from "@/lib/sheets";
import { ACC_NAME_OPTIONS, CATEGORY_OPTIONS, getAccNameForCategory } from "@/lib/categoryMapping";
import { DOCUMENT_TYPES, FUND_TYPES } from "@/lib/expenseInput";
import ComboBox from "./ComboBox";
import ReceiptViewer from "./ReceiptViewer";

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

  const inputClass =
    "mt-1 w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 text-sm outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100";
  const labelClass = "block text-xs font-semibold text-zinc-700";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-expense-title"
        className="max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 shadow-xl sm:max-w-2xl sm:rounded-2xl sm:p-6"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="edit-expense-title" className="text-lg font-bold text-zinc-900">
              แก้ไขรายการ {row.id}
            </h2>
            <p className="mt-0.5 text-xs text-zinc-500">บันทึกแล้วรายการจะกลับไปที่ “รอตรวจ” อีกครั้ง</p>
          </div>
          <button type="button" onClick={onClose} className="min-h-11 min-w-11 rounded-lg text-zinc-500 hover:bg-zinc-100" aria-label="ปิด">
            ✕
          </button>
        </div>

        {row.note && (
          <p className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
            <span className="font-semibold">เหตุผลที่ต้องแก้ไข:</span> {row.note}
          </p>
        )}
        {row.receiptFileLink && (
          <div className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50/70 p-2.5">
            <ReceiptViewer link={row.receiptFileLink} label="ใบเสร็จ" />
          </div>
        )}

        <form onSubmit={save} className="mt-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className={labelClass}>
              ประเภทเงิน
              <select ref={firstFieldRef} className={inputClass} value={form.fundType} onChange={(e) => set("fundType", e.target.value as FundType)}>
                {FUND_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className={labelClass}>
              ประเภทเอกสาร
              <select className={inputClass} value={form.documentType} onChange={(e) => set("documentType", e.target.value as DocumentType)}>
                {DOCUMENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className={labelClass}>
              วันที่ในบิล
              <input required type="date" className={inputClass} value={form.billDate} onChange={(e) => set("billDate", e.target.value)} />
            </label>
            <label className={labelClass}>
              เลขที่เอกสาร
              <input required className={inputClass} value={form.documentNumber} onChange={(e) => set("documentNumber", e.target.value)} />
            </label>
            <label className={labelClass}>
              ชื่อซัพพลายเออร์ (ไทย)
              <input required className={inputClass} value={form.supplierNameTh} onChange={(e) => set("supplierNameTh", e.target.value)} />
            </label>
            <label className={labelClass}>
              ชื่อซัพพลายเออร์ (English)
              <input className={inputClass} value={form.supplierNameEn} onChange={(e) => set("supplierNameEn", e.target.value)} />
            </label>
          </div>
          <label className={labelClass}>
            รายละเอียดค่าใช้จ่าย
            <textarea required rows={2} className={inputClass} value={form.expenseDetail} onChange={(e) => set("expenseDetail", e.target.value)} />
          </label>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={labelClass} htmlFor="edit-category">หมวดหมู่ (ตาม Odoo)</label>
              <ComboBox
                id="edit-category"
                className={inputClass}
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
            <div>
              <label className={labelClass} htmlFor="edit-acc">ชื่อบัญชี (Acc name)</label>
              <ComboBox id="edit-acc" className={inputClass} options={ACC_NAME_OPTIONS} value={form.accName} onChange={(value) => set("accName", value)} />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className={labelClass}>
              ก่อน VAT
              <input required inputMode="decimal" className={inputClass} value={form.amountBeforeVat} onChange={(e) => set("amountBeforeVat", e.target.value)} />
            </label>
            <label className={labelClass}>
              VAT
              <input required inputMode="decimal" className={inputClass} value={form.vatAmount} onChange={(e) => set("vatAmount", e.target.value)} />
            </label>
            <label className={labelClass}>
              ยอดรวม
              <input required inputMode="decimal" className={inputClass} value={form.grandTotal} onChange={(e) => set("grandTotal", e.target.value)} />
            </label>
          </div>
          <label className={labelClass}>
            เลขที่ PO (ถ้ามี)
            <input className={inputClass} value={form.poNumber} onChange={(e) => set("poNumber", e.target.value)} />
          </label>

          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>}
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onClose} className="min-h-11 flex-1 rounded-lg border border-zinc-300 px-3 text-sm font-medium text-zinc-700 hover:bg-zinc-50">
              ยกเลิก
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-11 flex-[2] rounded-lg bg-emerald-700 px-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-60"
            >
              {saving ? "กำลังบันทึก..." : "บันทึกการแก้ไขและส่งตรวจใหม่"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
