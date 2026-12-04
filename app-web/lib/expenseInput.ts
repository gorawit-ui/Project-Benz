/**
 * Server-side validation for a submitted expense, shared by the single-save
 * route and the batch route so the two can't drift apart. Everything that
 * reaches the Sheet goes through here: required fields, enum values the
 * client could otherwise send anything for, amounts, and the bill date
 * (Buddhist-era years converted, impossible dates rejected).
 */
import type { DocumentType, FundType, NewExpenseRow } from "./sheets";
import { normalizeBillDate } from "./sheetValues";

export const FUND_TYPES: FundType[] = ["เงินสดย่อย", "เงินทดรองจ่าย"];
export const DOCUMENT_TYPES: DocumentType[] = ["ใบเสร็จรับเงิน", "ใบกำกับภาษี", "บิลเงินสด", "บิลทางด่วน", "สลิป Grab"];

const REQUIRED_FIELDS = [
  "fundType",
  "documentType",
  "documentNumber",
  "billDate",
  "supplierNameTh",
  "expenseDetail",
  "odooCategory",
  "grandTotal",
] as const;

/** The fields a client sends for one expense (single save, batch item, or edit). */
export type ExpenseInput = Partial<Record<(typeof REQUIRED_FIELDS)[number], unknown>> & {
  poNumber?: unknown;
  supplierNameEn?: unknown;
  costCenter?: unknown;
  accName?: unknown;
  amountBeforeVat?: unknown;
  vatAmount?: unknown;
  hasVat?: boolean;
  receiptFileLink?: unknown;
  duplicateWarning?: unknown;
};

/** The user-editable part of a row, validated. */
export type ExpenseFields = Pick<
  NewExpenseRow,
  | "fundType"
  | "documentType"
  | "documentNumber"
  | "poNumber"
  | "billDate"
  | "supplierNameTh"
  | "supplierNameEn"
  | "expenseDetail"
  | "odooCategory"
  | "costCenter"
  | "accName"
  | "amountBeforeVat"
  | "vatAmount"
  | "grandTotal"
>;

const FIELD_LABELS: Record<(typeof REQUIRED_FIELDS)[number], string> = {
  fundType: "ประเภทเงิน",
  documentType: "ประเภทเอกสาร",
  documentNumber: "เลขที่เอกสาร",
  billDate: "วันที่ในบิล",
  supplierNameTh: "ชื่อซัพพลายเออร์",
  expenseDetail: "รายละเอียดค่าใช้จ่าย",
  odooCategory: "หมวดหมู่",
  grandTotal: "ยอดรวม",
};

function text(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}

/**
 * Returns the validated fields, or a Thai error message naming what's wrong.
 * `defaultCostCenter` fills an empty cost center (the team's own).
 */
export function parseExpenseInput(
  input: ExpenseInput,
  defaultCostCenter = ""
): { ok: true; fields: ExpenseFields } | { ok: false; error: string } {
  for (const field of REQUIRED_FIELDS) {
    if (text(input[field]) === "") return { ok: false, error: `ข้อมูลไม่ครบ: ${FIELD_LABELS[field]}` };
  }

  const fundType = text(input.fundType) as FundType;
  if (!FUND_TYPES.includes(fundType)) return { ok: false, error: "ประเภทเงินไม่ถูกต้อง" };
  const documentType = text(input.documentType) as DocumentType;
  if (!DOCUMENT_TYPES.includes(documentType)) return { ok: false, error: "ประเภทเอกสารไม่ถูกต้อง" };

  const billDate = normalizeBillDate(text(input.billDate));
  if (!billDate) return { ok: false, error: "วันที่ในบิลไม่ถูกต้อง" };

  const grandTotal = Number(input.grandTotal);
  const hasVat = input.hasVat !== false;
  const amountBeforeVat = hasVat ? Number(input.amountBeforeVat) : grandTotal;
  const vatAmount = hasVat ? Number(input.vatAmount) : 0;
  if (![amountBeforeVat, vatAmount, grandTotal].every(Number.isFinite) || grandTotal <= 0) {
    return { ok: false, error: "จำนวนเงินไม่ถูกต้อง" };
  }

  return {
    ok: true,
    fields: {
      fundType,
      documentType,
      documentNumber: text(input.documentNumber),
      poNumber: text(input.poNumber),
      billDate,
      supplierNameTh: text(input.supplierNameTh),
      supplierNameEn: text(input.supplierNameEn),
      expenseDetail: text(input.expenseDetail),
      odooCategory: text(input.odooCategory),
      costCenter: text(input.costCenter) || defaultCostCenter,
      accName: text(input.accName),
      amountBeforeVat,
      vatAmount,
      grandTotal,
    },
  };
}
