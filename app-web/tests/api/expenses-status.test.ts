/**
 * POST /api/expenses/[id]/status and /api/expenses/[id]/repayment-status.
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
import { DEC, jsonRequest, muteConsole, params, signInGm, signInNoTeam, signOut, USER } from "./helpers/http";
import { POST as setStatus } from "@/app/api/expenses/[id]/status/route";
import { POST as setRepayment } from "@/app/api/expenses/[id]/repayment-status/route";

const status = (id: string, body: unknown) => setStatus(jsonRequest(`/api/expenses/${id}/status`, "POST", body), params({ id }));
const repay = (id: string, body: unknown) =>
  setRepayment(jsonRequest(`/api/expenses/${id}/repayment-status`, "POST", body), params({ id }));

beforeEach(() => {
  vi.restoreAllMocks();
  muteConsole();
  fake.resetSpreadsheet({
    months: {
      [DEC]: [
        { id: "GM00001", note: "หมายเหตุเดิม" },
        { id: "GM00002", fundType: "เงินทดรองจ่าย" },
        { id: "GM00003", status: "ยกเลิก", note: "บันทึกซ้ำ" },
      ],
    },
  });
  fake.clearCalls();
  signInGm();
});

describe("POST /api/expenses/[id]/status — guards", () => {
  it("returns 401 when not signed in", async () => {
    signOut();
    expect((await status("GM00001", { status: "ตรวจแล้ว", monthTab: DEC })).status).toBe(401);
  });

  it("returns 500 when the session has no team", async () => {
    signInNoTeam();
    const res = await status("GM00001", { status: "ตรวจแล้ว", monthTab: DEC });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("ยังไม่ได้ตั้งค่า Google Sheet ของทีมนี้");
  });

  it("returns 400 for a malformed JSON body", async () => {
    const res = await status("GM00001", "status=ok");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid JSON body" });
  });

  it.fails("returns 400 for a JSON `null` body [BUG-08]", async () => {
    expect((await status("GM00001", "null")).status).toBe(400);
  });

  it.each([undefined, "approved", "ตรวจแล้ว ", ""])("rejects status=%j with 400", async (s) => {
    const res = await status("GM00001", { status: s, monthTab: DEC });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid status" });
    expect(fake.writeCalls()).toHaveLength(0);
  });

  it.each([undefined, "", 202612, "December", "Expense Tracking"])("rejects monthTab=%j with 400", async (monthTab) => {
    const res = await status("GM00001", { status: "ตรวจแล้ว", monthTab });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "missing monthTab" });
    expect(fake.calls()).toHaveLength(0);
  });

  it.each([undefined, "", "   "])("requires a note to cancel (note=%j)", async (note) => {
    const res = await status("GM00001", { status: "ยกเลิก", monthTab: DEC, note });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("กรุณาระบุเหตุผลที่ยกเลิกรายการ");
    expect(fake.dataRows(DEC)[0].status).toBe("รอตรวจ");
  });

  it.each([undefined, "  "])("requires a note to send back for fixing (note=%j)", async (note) => {
    const res = await status("GM00001", { status: "ต้องแก้ไข", monthTab: DEC, note });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("กรุณาระบุเหตุผลที่ต้องแก้ไข ในช่องหมายเหตุ");
    expect(fake.writeCalls()).toHaveLength(0);
  });
});

describe("POST /api/expenses/[id]/status — updates", () => {
  it("approves a row: sets สถานะ, ผู้ตรวจทาน and วันที่ตรวจทาน, keeps the existing note", async () => {
    const res = await status("GM00001", { status: "ตรวจแล้ว", monthTab: DEC });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const [row] = fake.dataRows(DEC);
    expect(row.status).toBe("ตรวจแล้ว");
    expect(row.reviewedBy).toBe(USER.name);
    expect(Number.isNaN(Date.parse(String(row.reviewedAt)))).toBe(false);
    expect(row.note).toBe("หมายเหตุเดิม");
  });

  it("finds the row by รหัสรายการ, not position", async () => {
    await status("GM00002", { status: "นับเข้าระบบ", monthTab: DEC });
    expect(fake.dataRows(DEC).map((r) => r.status)).toEqual(["รอตรวจ", "นับเข้าระบบ", "ยกเลิก"]);
  });

  it("stores the ต้องแก้ไข reason in หมายเหตุ as literal text", async () => {
    const res = await status("GM00001", { status: "ต้องแก้ไข", monthTab: DEC, note: "=ยอดไม่ตรง" });
    expect(res.status).toBe(200);
    expect(fake.dataRows(DEC)[0]).toMatchObject({ status: "ต้องแก้ไข", note: "=ยอดไม่ตรง" });
  });

  it("cancels with a reason", async () => {
    const res = await status("GM00001", { status: "ยกเลิก", monthTab: DEC, note: "ใส่ผิดเดือน" });
    expect(res.status).toBe(200);
    expect(fake.dataRows(DEC)[0]).toMatchObject({ status: "ยกเลิก", note: "ใส่ผิดเดือน" });
  });

  it.each(["ตรวจแล้ว", "รอตรวจ", "ยกเลิก"])("refuses to change a ยกเลิก row (to %s) with 409", async (s) => {
    const res = await status("GM00003", { status: s, monthTab: DEC, note: "ลองใหม่" });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("รายการนี้ถูกยกเลิกไปแล้ว เปลี่ยนสถานะไม่ได้ — ถ้าต้องใช้ ให้บันทึกบิลใหม่");
    expect(fake.dataRows(DEC)[2]).toMatchObject({ status: "ยกเลิก", note: "บันทึกซ้ำ" });
    expect(fake.writeCalls()).toHaveLength(0);
  });

  it("does not write anything when the row id is not in the tab", async () => {
    const res = await status("GM09999", { status: "ตรวจแล้ว", monthTab: DEC });
    expect(res.ok).toBe(false);
    expect(fake.writeCalls()).toHaveLength(0);
  });

  // A missing row is a client error, but updateExpenseRowStatus throws a
  // plain Error (not StatusChangeError), so the route reports a generic 500
  // "อัปเดตสถานะไม่สำเร็จ" — unlike PATCH /api/expenses/[id], which maps the
  // same situation to 409 with "ไม่พบรายการ…".
  it.fails("reports a row that doesn't exist as a 4xx naming the missing id [BUG-03]", async () => {
    const res = await status("GM09999", { status: "ตรวจแล้ว", monthTab: DEC });
    expect(res.status).toBeLessThan(500);
    expect((await res.json()).error).toContain("GM09999");
  });

  it("returns 500 when the month tab does not exist in the sheet", async () => {
    const res = await status("GM00001", { status: "ตรวจแล้ว", monthTab: "2569-01 มกราคม" });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("อัปเดตสถานะไม่สำเร็จ");
  });
});

describe("POST /api/expenses/[id]/repayment-status", () => {
  it("returns 401 when not signed in", async () => {
    signOut();
    expect((await repay("GM00002", { repaymentStatus: "จ่ายคืนแล้ว", monthTab: DEC })).status).toBe(401);
  });

  it("returns 500 when the session has no team", async () => {
    signInNoTeam();
    expect((await repay("GM00002", { repaymentStatus: "จ่ายคืนแล้ว", monthTab: DEC })).status).toBe(500);
  });

  it("returns 400 for a malformed JSON body", async () => {
    const res = await repay("GM00002", "{");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid JSON body" });
  });

  it.fails("returns 400 for a JSON `null` body [BUG-08]", async () => {
    expect((await repay("GM00002", "null")).status).toBe(400);
  });

  it.each([undefined, "paid", "จ่ายแล้ว"])("rejects repaymentStatus=%j with 400", async (repaymentStatus) => {
    const res = await repay("GM00002", { repaymentStatus, monthTab: DEC });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid repaymentStatus" });
  });

  it.each([undefined, "", 5])("rejects monthTab=%j with 400", async (monthTab) => {
    const res = await repay("GM00002", { repaymentStatus: "จ่ายคืนแล้ว", monthTab });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "missing monthTab" });
  });

  it("marks a row repaid and back to outstanding", async () => {
    let res = await repay("GM00002", { repaymentStatus: "จ่ายคืนแล้ว", monthTab: DEC });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fake.dataRows(DEC)[1].repaymentStatus).toBe("จ่ายคืนแล้ว");
    expect(fake.dataRows(DEC)[0].repaymentStatus).toBe("ยังไม่จ่ายคืน");
    res = await repay("GM00002", { repaymentStatus: "ยังไม่จ่ายคืน", monthTab: DEC });
    expect(res.status).toBe(200);
    expect(fake.dataRows(DEC)[1].repaymentStatus).toBe("ยังไม่จ่ายคืน");
  });

  it("writes the สถานะจ่ายคืน header into an older tab that lacks it", async () => {
    fake.resetSpreadsheet({ repaymentHeader: false, months: { [DEC]: [{ id: "GM00002", fundType: "เงินทดรองจ่าย" }] } });
    await repay("GM00002", { repaymentStatus: "จ่ายคืนแล้ว", monthTab: DEC });
    expect(fake.cell(DEC, "Z5")).toBe("สถานะจ่ายคืน (เฉพาะเงินทดรองจ่าย)");
  });

  it("does not write anything for an unknown row id", async () => {
    const res = await repay("GM09999", { repaymentStatus: "จ่ายคืนแล้ว", monthTab: DEC });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("อัปเดตสถานะจ่ายคืนไม่สำเร็จ");
    expect(fake.writeCalls()).toHaveLength(0);
  });

  it.fails("reports a row that doesn't exist as a 4xx [BUG-03]", async () => {
    const res = await repay("GM09999", { repaymentStatus: "จ่ายคืนแล้ว", monthTab: DEC });
    expect(res.status).toBeLessThan(500);
  });

  // The status route validates monthTab with isMonthTabName; this one only
  // checks it's a non-empty string, so any tab name (template, _PayeeTemplates,
  // a typo) goes straight to the Sheets API and comes back as a 500.
  it.fails("rejects a non-month monthTab with 400 like the status route does [BUG-06]", async () => {
    const res = await repay("GM00002", { repaymentStatus: "จ่ายคืนแล้ว", monthTab: "Expense Tracking" });
    expect(res.status).toBe(400);
  });
});
