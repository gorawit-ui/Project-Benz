/**
 * Duplicate-bill detection, per docs/02-requirements-from-pop.md
 * ("การแจ้งเตือนรายการซ้ำ"): flag when ชื่อบริษัท (vendor) + จำนวนเงิน (amount) +
 * วันที่เอกสาร (bill date) all match an existing row exactly. Needs no Odoo
 * data, so it can run entirely against the Sheet rows already on hand.
 *
 * `import type`-only elsewhere (see ExpenseRow), so this file stays safe to
 * import from a client component without pulling googleapis into the bundle.
 */
import type { ExpenseRow } from "./sheets";

/**
 * Normalizes a vendor name for comparison: Unicode NFKC (full-width letters
 * and non-breaking spaces become their plain forms), zero-width characters
 * removed, runs of whitespace collapsed, trimmed, case-insensitive. Without
 * this, "ร้าน  ป้าแดง" (two spaces) or a pasted zero-width space slipped past.
 */
function normalizeVendorName(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Amount in whole satang, so 0.1 + 0.2 and 0.3 compare equal. */
function satang(amount: number): number {
  return Math.round(amount * 100);
}

export interface DuplicateCandidate {
  supplierNameTh: string;
  grandTotal: number;
  billDate: string;
}

/**
 * Returns the first existing row that matches `candidate` on vendor name +
 * amount + bill date, or null if there's no match. Amount and date are
 * compared exactly; only the vendor name is normalized.
 */
export function findDuplicateExpense(rows: ExpenseRow[], candidate: DuplicateCandidate): ExpenseRow | null {
  const candidateVendor = normalizeVendorName(candidate.supplierNameTh);
  if (!candidateVendor || !candidate.billDate || !Number.isFinite(candidate.grandTotal)) {
    return null;
  }

  return (
    rows.find(
      (row) =>
        // A cancelled row no longer counts: re-entering a bill after
        // cancelling the wrong version of it is exactly what cancel is for.
        row.status !== "ยกเลิก" &&
        normalizeVendorName(row.supplierNameTh) === candidateVendor &&
        satang(row.grandTotal) === satang(candidate.grandTotal) &&
        row.billDate === candidate.billDate
    ) ?? null
  );
}
