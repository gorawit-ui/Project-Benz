/**
 * The helpers that decide what actually lands in (and comes back out of) the
 * Sheet. Each case below is a way data was being silently changed or lost.
 */
import { describe, it, expect } from "vitest";
import {
  asTextCell,
  findIdsToReassign,
  normalizeBillDate,
  readAmountCell,
  readDateCell,
  readDateTimeCell,
  rowsFromUpdatedRange,
  maxIdNumber,
  formatExpenseId,
} from "../sheetValues";

describe("asTextCell", () => {
  it("pins a leading-zero document number as text", () => {
    expect(asTextCell("000123")).toBe("'000123");
  });
  it("stops a value starting with = from becoming a formula", () => {
    expect(asTextCell("=SUM(A1)")).toBe("'=SUM(A1)");
  });
  it("leaves an empty value empty, so a blank cell stays blank", () => {
    expect(asTextCell("")).toBe("");
  });
});

describe("reading cells unformatted", () => {
  it("turns a date serial back into YYYY-MM-DD whatever the column's display format", () => {
    // 46360 = 2026-12-04
    expect(readDateCell(46360)).toBe("2026-12-04");
  });
  it("keeps a date that was stored as text", () => {
    expect(readDateCell("2026-12-04")).toBe("2026-12-04");
  });
  it("keeps the time of day for timestamps", () => {
    expect(readDateTimeCell(46360.5)).toBe("2026-12-04T12:00:00");
  });
  it("reads an amount typed with a thousands separator in full", () => {
    // parseFloat("1,250.00") is 1 — this is the bug it guards against.
    expect(readAmountCell("1,250.00")).toBe(1250);
    expect(readAmountCell(1250.5)).toBe(1250.5);
    expect(readAmountCell("")).toBe(0);
  });
});

describe("normalizeBillDate", () => {
  it("converts a Buddhist-era year instead of filing into year 3112", () => {
    expect(normalizeBillDate("2569-08-12")).toBe("2026-08-12");
  });
  it("keeps a Gregorian date as-is", () => {
    expect(normalizeBillDate("2026-08-12")).toBe("2026-08-12");
  });
  it("rejects impossible or malformed dates", () => {
    expect(normalizeBillDate("2026-02-30")).toBeNull();
    expect(normalizeBillDate("12/08/2026")).toBeNull();
    expect(normalizeBillDate("1990-01-01")).toBeNull();
    expect(normalizeBillDate(undefined)).toBeNull();
  });
});

describe("findIdsToReassign", () => {
  const tab = "2569-12 ธันวาคม";

  it("does nothing when our id is unique", () => {
    const cells = [{ tab, row: 7, id: "GM00001" }, { tab, row: 8, id: "GM00002" }];
    expect(findIdsToReassign(cells, [{ tab, row: 8, id: "GM00002" }])).toEqual([]);
  });

  it("makes the later of two same-id rows take a new id, and only that one", () => {
    // Two saves both computed GM00002 at the same moment.
    const cells = [
      { tab, row: 7, id: "GM00001" },
      { tab, row: 8, id: "GM00002" },
      { tab, row: 9, id: "GM00002" },
    ];
    expect(findIdsToReassign(cells, [{ tab, row: 9, id: "GM00002" }])).toEqual([{ tab, row: 9, id: "GM00002" }]);
    // The other writer, looking at the same data, keeps its id.
    expect(findIdsToReassign(cells, [{ tab, row: 8, id: "GM00002" }])).toEqual([]);
  });

  it("orders across month tabs deterministically", () => {
    const nov = "2569-11 พฤศจิกายน";
    const cells = [{ tab: nov, row: 20, id: "GM00050" }, { tab, row: 7, id: "GM00050" }];
    expect(findIdsToReassign(cells, [{ tab, row: 7, id: "GM00050" }])).toHaveLength(1);
    expect(findIdsToReassign(cells, [{ tab: nov, row: 20, id: "GM00050" }])).toHaveLength(0);
  });
});

describe("ids", () => {
  it("finds the highest id for the team prefix only", () => {
    expect(maxIdNumber(["GM00003", "GM00010", "HR00099", "junk"], "GM")).toBe(10);
    expect(formatExpenseId("GM", 11)).toBe("GM00011");
  });
});

describe("rowsFromUpdatedRange", () => {
  it("reads the rows an append wrote", () => {
    expect(rowsFromUpdatedRange("'2569-12 ธันวาคม'!A12:Z14")).toEqual([12, 13, 14]);
    expect(rowsFromUpdatedRange("'2569-12 ธันวาคม'!A7:Z7")).toEqual([7]);
  });
  it("fails loudly on something it can't read rather than guessing", () => {
    expect(() => rowsFromUpdatedRange("")).toThrow();
  });
});
