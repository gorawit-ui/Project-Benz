/**
 * PATCH /api/expenses/[id] (fix-and-resubmit), GET /api/expenses/needs-fix,
 * GET /api/expenses/months and GET /api/expenses/petty-cash-status.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.hoisted(() => {
  process.env.GM_SHEET_ID = "sheet-gm";
  process.env.GM_DRIVE_ROOT_FOLDER_ID = "drive-root-gm";
  delete process.env.HR_SHEET_ID;
});
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("googleapis", async () => (await import("./helpers/fakeGoogle")).googleapisMock);

import * as fake from "./helpers/fakeGoogle";
import {
  DEC, NOV, OCT, getRequest, jsonRequest, muteConsole, params, signInGm, signInNoTeam, signInWithoutToken, signOut,
  validExpense, USER,
} from "./helpers/http";
import { PATCH } from "@/app/api/expenses/[id]/route";
import { GET as needsFix } from "@/app/api/expenses/needs-fix/route";
import { GET as months } from "@/app/api/expenses/months/route";
import { GET as pettyCash } from "@/app/api/expenses/petty-cash-status/route";
import { formatThaiMonthLabel } from "@/lib/month";

const patch = (id: string, body: unknown) => PATCH(jsonRequest(`/api/expenses/${id}`, "PATCH", body), params({ id }));

const fixRow = {
  id: "GM00010",
  status: "ต้องแก้ไข",
  note: "ยอดไม่ตรง",
  reviewedBy: "หัวหน้า",
  reviewedAt: "2026-12-02T10:00:00.000Z",
  supplierNameTh: "ร้านผิด",
  documentNumber: "1",
  grandTotal: 99,
  recordedBy: "พนักงาน",
  duplicateWarning: "อาจซ้ำกับ GM00001",
  repaymentStatus: "ยังไม่จ่ายคืน",
};

beforeEach(() => {
  vi.restoreAllMocks();
  muteConsole();
  fake.resetSpreadsheet({
    months: {
      [NOV]: [{ id: "GM00005", status: "ต้องแก้ไข", note: "ไม่มีใบเสร็จ", billDate: "2026-11-03" }],
      [DEC]: [
        { id: "GM00009", status: "รอตรวจ" },
        fixRow,
        { id: "GM00011", status: "ตรวจแล้ว" },
        { id: "GM00012", status: "ยกเลิก", note: "ซ้ำ" },
        { id: "GM00013", status: "ต้องแก้ไข" },
      ],
    },
  });
  fake.clearCalls();
  signInGm();
});

describe("PATCH /api/expenses/[id] — guards", () => {
  it("returns 401 when not signed in", async () => {
    signOut();
    expect((await patch("GM00010", { monthTab: DEC, fields: validExpense() })).status).toBe(401);
  });

  it("returns 500 when the session has no team", async () => {
    signInNoTeam();
    expect((await patch("GM00010", { monthTab: DEC, fields: validExpense() })).status).toBe(500);
  });

  it("returns 400 for a malformed JSON body", async () => {
    const res = await patch("GM00010", "not-json");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid JSON body" });
  });

  it.fails("returns 400 for a JSON `null` body [BUG-08]", async () => {
    expect((await patch("GM00010", "null")).status).toBe(400);
  });

  it.each([
    ["no monthTab", { fields: validExpense() }],
    ["junk monthTab", { monthTab: "ธันวาคม", fields: validExpense() }],
    ["no fields", { monthTab: DEC }],
  ])("rejects %s with 400", async (_l, body) => {
    const res = await patch("GM00010", body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "missing monthTab or fields" });
    expect(fake.calls()).toHaveLength(0);
  });

  it("validates the fields with the same rules as a new save", async () => {
    const res = await patch("GM00010", { monthTab: DEC, fields: validExpense({ documentType: "ใบสั่งซื้อ" }) });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("ประเภทเอกสารไม่ถูกต้อง");
  });

  it("refuses to move the bill to another month", async () => {
    const res = await patch("GM00010", { monthTab: DEC, fields: validExpense({ billDate: "2026-11-30" }) });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(
      `วันที่ในบิลต้องอยู่ในเดือนเดิม (${DEC}) — ถ้าบิลนี้เป็นของเดือนอื่น ให้ยกเลิกรายการนี้แล้วบันทึกใหม่`
    );
    expect(fake.writeCalls()).toHaveLength(0);
  });

  it.each([
    ["GM00009", "รอตรวจ"],
    ["GM00011", "ตรวจแล้ว"],
    ["GM00012", "ยกเลิก"],
  ])("refuses to edit %s (status %s) with 409", async (id, current) => {
    const res = await patch(id, { monthTab: DEC, fields: validExpense() });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(`รายการนี้สถานะ “${current}” แล้ว — แก้ไขได้เฉพาะรายการที่ต้องแก้ไข`);
    expect(fake.writeCalls()).toHaveLength(0);
  });

  it("returns 409 naming the id when the row is not in that month tab", async () => {
    const res = await patch("GM00005", { monthTab: DEC, fields: validExpense() });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('ไม่พบรายการที่รหัส "GM00005" ในชีท');
  });
});

describe("PATCH /api/expenses/[id] — resubmit", () => {
  it("rewrites the editable columns, sends the row back to รอตรวจ and records the edit in หมายเหตุ", async () => {
    const res = await patch("GM00010", {
      monthTab: DEC,
      fields: validExpense({ supplierNameTh: "ร้านถูก", documentNumber: "000900", billDate: "2569-12-15", grandTotal: 107 }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const row = fake.dataRows(DEC)[1];
    expect(row).toMatchObject({
      id: "GM00010",
      status: "รอตรวจ",
      supplierNameTh: "ร้านถูก",
      documentNumber: "000900",
      billDate: "2026-12-15",
      grandTotal: 107,
      amountBeforeVat: 100,
      vatAmount: 7,
      costCenter: "TD050100",
      reviewedBy: "",
      reviewedAt: "",
      note: `แก้ไขแล้วโดย ${USER.name} (เหตุผลที่ส่งกลับ: ยอดไม่ตรง)`,
      // untouched system columns
      recordedBy: "พนักงาน",
      duplicateWarning: "อาจซ้ำกับ GM00001",
      receiptFileLink: "https://drive.google.com/file/d/seed/view",
      repaymentStatus: "ยังไม่จ่ายคืน",
    });
    // Neighbouring rows untouched.
    expect(fake.dataRows(DEC).map((r) => r.status)).toEqual(["รอตรวจ", "รอตรวจ", "ตรวจแล้ว", "ยกเลิก", "ต้องแก้ไข"]);
  });

  it("writes just 'แก้ไขแล้วโดย …' when the row had no reason recorded", async () => {
    await patch("GM00013", { monthTab: DEC, fields: validExpense() });
    expect(fake.dataRows(DEC)[4].note).toBe(`แก้ไขแล้วโดย ${USER.name}`);
  });

  it("a resubmitted row drops off the needs-fix list", async () => {
    await patch("GM00010", { monthTab: DEC, fields: validExpense() });
    const { items } = await (await needsFix()).json();
    expect(items.map((i: { row: { id: string } }) => i.row.id)).toEqual(["GM00013", "GM00005"]);
  });
});

describe("GET /api/expenses/needs-fix", () => {
  it("returns 401 without an access token", async () => {
    signInWithoutToken();
    expect((await needsFix()).status).toBe(401);
  });

  it("returns 500 when the session has no team", async () => {
    signInNoTeam();
    expect((await needsFix()).status).toBe(500);
  });

  it("lists every ต้องแก้ไข row across months, newest month first, with its tab", async () => {
    const res = await needsFix();
    expect(res.status).toBe(200);
    const { items } = await res.json();
    expect(items.map((i: { monthTab: string; row: { id: string } }) => [i.monthTab, i.row.id])).toEqual([
      [DEC, "GM00010"],
      [DEC, "GM00013"],
      [NOV, "GM00005"],
    ]);
    expect(items[2].row).toMatchObject({ note: "ไม่มีใบเสร็จ", billDate: "2026-11-03", status: "ต้องแก้ไข" });
  });

  it("returns an empty list for a sheet with no month tabs", async () => {
    fake.resetSpreadsheet();
    expect(await (await needsFix()).json()).toEqual({ items: [] });
  });

  it("returns 500 with a Thai message when the read fails", async () => {
    fake.failWhen((op) => op === "values.batchGet");
    const res = await needsFix();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("โหลดรายการที่ต้องแก้ไขไม่สำเร็จ");
  });
});

describe("GET /api/expenses/months", () => {
  it("returns 401 when not signed in", async () => {
    signOut();
    expect((await months()).status).toBe(401);
  });

  it("returns 500 when the session has no team", async () => {
    signInNoTeam();
    expect((await months()).status).toBe(500);
  });

  it("lists only month tabs, most recent first", async () => {
    fake.resetSpreadsheet({ otherTabs: ["คำอธิบาย", "_DriveFolders", "_PayeeTemplates"], months: { [NOV]: [], [OCT]: [], [DEC]: [], "2568-12 ธันวาคม": [] } });
    const res = await months();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ months: [DEC, NOV, OCT, "2568-12 ธันวาคม"] });
  });

  it("returns 500 when the spreadsheet can't be read", async () => {
    fake.failWhen((op) => op === "get");
    const res = await months();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("อ่านรายชื่อแท็บเดือนจาก Google Sheet ไม่สำเร็จ");
  });
});

describe("GET /api/expenses/petty-cash-status", () => {
  beforeEach(() => {
    fake.resetSpreadsheet({
      months: {
        [DEC]: [
          { id: "GM00001", fundType: "เงินสดย่อย", grandTotal: 1200.5 },
          { id: "GM00002", fundType: "เงินสดย่อย", grandTotal: 800, status: "ยกเลิก" },
          { id: "GM00003", fundType: "เงินทดรองจ่าย", grandTotal: 5000 },
          { id: "GM00004", fundType: "เงินสดย่อย", grandTotal: 300, status: "ต้องแก้ไข" },
        ],
      },
    });
  });

  it("returns 401 when not signed in", async () => {
    signOut();
    expect((await pettyCash(getRequest("/api/expenses/petty-cash-status"))).status).toBe(401);
  });

  it("returns 500 when the session has no team", async () => {
    signInNoTeam();
    expect((await pettyCash(getRequest("/api/expenses/petty-cash-status"))).status).toBe(500);
  });

  it("sums the month's non-cancelled เงินสดย่อย and returns the ฿20,000 threshold", async () => {
    const res = await pettyCash(getRequest("/api/expenses/petty-cash-status?billDate=2026-12-25"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ usedThisMonth: 1500.5, threshold: 20000 });
  });

  it("defaults to today's month when billDate is omitted", async () => {
    const res = await pettyCash(getRequest("/api/expenses/petty-cash-status"));
    expect(res.status).toBe(200);
    expect(fake.hasTab(formatThaiMonthLabel(new Date()))).toBe(true);
  });

  // Same root cause as BUG-01: billDate isn't normalised, so a Buddhist-era
  // date reads (and creates) a "3112-12" tab and reports ฿0 used.
  it.fails("treats a Buddhist-era billDate (2569-12-25) as December 2026 [BUG-01]", async () => {
    const res = await pettyCash(getRequest("/api/expenses/petty-cash-status?billDate=2569-12-25"));
    expect(fake.hasTab("3112-12 ธันวาคม")).toBe(false);
    expect((await res.json()).usedThisMonth).toBe(1500.5);
  });

  it("returns 500 with a Thai message when the read fails", async () => {
    fake.failWhen((op) => op === "values.get");
    const res = await pettyCash(getRequest("/api/expenses/petty-cash-status?billDate=2026-12-25"));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("คำนวณยอดเงินสดย่อยสะสมไม่สำเร็จ");
  });
});
