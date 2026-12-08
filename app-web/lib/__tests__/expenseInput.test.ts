/**
 * Server-side validation for every save path. The client could previously
 * send any fund/document type and any date shape straight into the Sheet.
 */
import { describe, it, expect } from "vitest";
import { parseExpenseInput } from "../expenseInput";

const valid = {
  fundType: "เงินสดย่อย",
  documentType: "ใบเสร็จรับเงิน",
  documentNumber: "000123",
  billDate: "2026-12-04",
  supplierNameTh: "ร้านทดสอบ",
  expenseDetail: "ค่ากาแฟ",
  odooCategory: "[EXP1] ทดสอบ",
  amountBeforeVat: 100,
  vatAmount: 7,
  grandTotal: 107,
};

describe("parseExpenseInput", () => {
  it("accepts a complete bill and keeps the document number's leading zeros", () => {
    const result = parseExpenseInput(valid, "CC1");
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.fields.documentNumber).toBe("000123");
      expect(result.fields.costCenter).toBe("CC1");
    }
  });

  it("rejects a fund type that isn't one of the two real ones", () => {
    expect(parseExpenseInput({ ...valid, fundType: "อื่นๆ" }).ok).toBe(false);
  });

  it("rejects a document type that isn't in the list", () => {
    expect(parseExpenseInput({ ...valid, documentType: "ใบอะไรก็ได้" }).ok).toBe(false);
  });

  it("converts a Buddhist-era bill date", () => {
    const result = parseExpenseInput({ ...valid, billDate: "2569-12-04" });
    expect(result.ok && result.fields.billDate).toBe("2026-12-04");
  });

  it("names the missing field in Thai", () => {
    const result = parseExpenseInput({ ...valid, supplierNameTh: "  " });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("ชื่อซัพพลายเออร์");
  });

  it("treats a no-VAT bill's total as its before-VAT amount", () => {
    const result = parseExpenseInput({ ...valid, hasVat: false, amountBeforeVat: undefined, vatAmount: undefined });
    expect(result.ok && [result.fields.amountBeforeVat, result.fields.vatAmount]).toEqual([107, 0]);
  });

  it("rejects a zero or non-numeric total", () => {
    expect(parseExpenseInput({ ...valid, grandTotal: 0 }).ok).toBe(false);
    expect(parseExpenseInput({ ...valid, grandTotal: "abc" }).ok).toBe(false);
  });
});
