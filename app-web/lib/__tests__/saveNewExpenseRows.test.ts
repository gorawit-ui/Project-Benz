/**
 * saveNewExpenseRows against an in-memory fake of the Sheets API — the
 * real-world failure was two people saving at the same moment, so the key
 * case runs two saves concurrently and checks nothing is overwritten and no
 * id is shared.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

type Grid = Map<string, string[][]>; // tab -> rows from DATA_START_ROW (7) down, column A..Z
const DATA_START_ROW = 7;
let grid: Grid;
let failAppendForTab: string | null = null;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
function parseRange(range: string) {
  const m = /^'(.+)'!([A-Z]+)(\d+)?(?::([A-Z]+)(\d+)?)?$/.exec(range)!;
  return { tab: m[1], row: m[3] ? Number(m[3]) : DATA_START_ROW };
}

const fakeSheets = {
  spreadsheets: {
    get: async () => {
      await tick();
      return { data: { sheets: [...grid.keys()].map((title) => ({ properties: { title } })) } };
    },
    values: {
      batchGet: async ({ ranges }: { ranges: string[] }) => {
        await tick();
        return {
          data: { valueRanges: ranges.map((r) => ({ values: (grid.get(parseRange(r).tab) ?? []).map((row) => [row[0]]) })) },
        };
      },
      append: async ({ range, requestBody }: { range: string; requestBody: { values: string[][] } }) => {
        await tick();
        const { tab } = parseRange(range);
        if (tab === failAppendForTab) throw new Error("boom");
        const rows = grid.get(tab)!;
        const first = DATA_START_ROW + rows.length;
        rows.push(...requestBody.values.map((v) => v.map(String)));
        const last = first + requestBody.values.length - 1;
        return { data: { updates: { updatedRange: `'${tab}'!A${first}:Z${last}` } } };
      },
      batchUpdate: async ({ requestBody }: { requestBody: { data: { range: string; values: string[][] }[] } }) => {
        await tick();
        for (const d of requestBody.data) {
          const { tab, row } = parseRange(d.range);
          grid.get(tab)![row - DATA_START_ROW][0] = d.values[0][0];
        }
        return { data: {} };
      },
    },
  },
};

vi.mock("googleapis", () => ({
  google: {
    auth: { OAuth2: class { setCredentials() {} } },
    sheets: () => fakeSheets,
  },
}));

const { saveNewExpenseRows, PartialSaveError } = await import("../sheets");

const DEC = "2569-12 ธันวาคม";
const NOV = "2569-11 พฤศจิกายน";
function newRow(supplier: string) {
  return {
    recordedAt: "", recordedBy: "t", status: "รอตรวจ" as const, fundType: "เงินสดย่อย" as const,
    documentType: "ใบเสร็จรับเงิน" as const, documentNumber: "1", poNumber: "", billDate: "2026-12-01",
    supplierNameTh: supplier, supplierNameEn: "", expenseDetail: "x", odooCategory: "c", costCenter: "",
    accName: "", amountBeforeVat: 1, vatAmount: 0, grandTotal: 1, receiptFileLink: "", receiptDocLink: "",
    duplicateWarning: "", odooId: "", reviewedBy: "", reviewedAt: "", note: "", repaymentStatus: "ยังไม่จ่ายคืน" as const,
  };
}
const ids = (tab: string) => grid.get(tab)!.map((r) => r[0]);
const suppliers = (tab: string) => grid.get(tab)!.map((r) => r[9]);

beforeEach(() => {
  grid = new Map([[NOV, [["GM00001"]]], [DEC, []]]);
  failAppendForTab = null;
});

describe("saveNewExpenseRows", () => {
  it("numbers new rows after the highest id in any month", async () => {
    const saved = await saveNewExpenseRows("t", "s", "GM", [{ tabName: DEC, row: newRow("A") }, { tabName: DEC, row: newRow("B") }]);
    expect(saved.map((r) => r.id)).toEqual(["GM00002", "GM00003"]);
    expect(ids(DEC)).toEqual(["GM00002", "GM00003"]);
  });

  it("two saves at the same moment keep both rows and end with distinct ids", async () => {
    const [a, b] = await Promise.all([
      saveNewExpenseRows("t", "s", "GM", [{ tabName: DEC, row: newRow("A") }]),
      saveNewExpenseRows("t", "s", "GM", [{ tabName: DEC, row: newRow("B") }]),
    ]);
    // Both rows exist — nothing was overwritten.
    expect(suppliers(DEC).sort()).toEqual(["'A", "'B"]);
    // Both computed GM00002 up front; the re-check gave one of them a new id.
    expect(a[0].id).not.toBe(b[0].id);
    expect(new Set(ids(DEC)).size).toBe(2);
    // And what each caller was told matches what's in the sheet.
    expect(ids(DEC).sort()).toEqual([a[0].id, b[0].id].sort());
  });

  it("reports exactly which rows were saved when a later month's write fails", async () => {
    failAppendForTab = NOV;
    const attempt = saveNewExpenseRows("t", "s", "GM", [
      { tabName: DEC, row: newRow("A") },
      { tabName: NOV, row: { ...newRow("B"), billDate: "2026-11-30" } },
    ]);
    await expect(attempt).rejects.toBeInstanceOf(PartialSaveError);
    const err = await attempt.catch((e) => e);
    expect(err.saved.map((r: { supplierNameTh: string }) => r.supplierNameTh)).toEqual(["A"]);
  });

  it("throws the plain error when nothing was written", async () => {
    failAppendForTab = DEC;
    const err = await saveNewExpenseRows("t", "s", "GM", [{ tabName: DEC, row: newRow("A") }]).catch((e) => e);
    expect(err).not.toBeInstanceOf(PartialSaveError);
  });
});
