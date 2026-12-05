/**
 * POST /api/expenses/batch against an in-memory spreadsheet.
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
import { DEC, NOV, jsonRequest, muteConsole, signInGm, signInNoTeam, signOut, validExpense, USER } from "./helpers/http";
import { POST } from "@/app/api/expenses/batch/route";

const post = (body: unknown) => POST(jsonRequest("/api/expenses/batch", "POST", body));
const item = (supplier: string, overrides: Record<string, unknown> = {}) =>
  validExpense({ supplierNameTh: supplier, receiptFileLink: `https://drive.google.com/file/d/${encodeURIComponent(supplier)}/view`, ...overrides });

beforeEach(() => {
  vi.restoreAllMocks();
  muteConsole();
  fake.resetSpreadsheet({ months: { [DEC]: [] } });
  signInGm();
});

describe("POST /api/expenses/batch — auth & shape", () => {
  it("returns 401 when not signed in", async () => {
    signOut();
    expect((await post({ items: [item("A"), item("B")] })).status).toBe(401);
  });

  it("returns 500 when the session has no team", async () => {
    signInNoTeam();
    const res = await post({ items: [item("A"), item("B")] });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("ยังไม่ได้ตั้งค่า Google Sheet ของทีมนี้");
  });

  it("returns 400 for a malformed JSON body", async () => {
    const res = await post("{\"items\": [");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid JSON body" });
  });

  it("returns 400 for a JSON `null` body [BUG-08]", async () => {
    expect((await post("null")).status).toBe(400);
  });

  it("returns 400 when an item is null [BUG-08]", async () => {
    expect((await post({ items: [null, item("B")] })).status).toBe(400);
  });

  it.each([
    ["no items field", {}],
    ["items not an array", { items: "nope" }],
    ["a single item", { items: [item("A")] }],
  ])("rejects %s with 400 (needs at least 2)", async (_label, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("การบันทึกแบบหลายบิลต้องมีอย่างน้อย 2 รายการ");
    expect(fake.writeCalls()).toHaveLength(0);
  });

  it("rejects 21 items with 400 (max 20)", async () => {
    const items = Array.from({ length: 21 }, (_, i) => item(`S${i}`));
    const res = await post({ items });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("บันทึกได้ครั้งละไม่เกิน 20 บิล");
    expect(fake.writeCalls()).toHaveLength(0);
  });

  it("accepts exactly 20 items and gives them sequential ids", async () => {
    const items = Array.from({ length: 20 }, (_, i) => item(`S${i}`, { grandTotal: 10 + i, hasVat: false }));
    const res = await post({ items });
    expect(res.status).toBe(201);
    const { rows } = await res.json();
    expect(rows.map((r: { id: string }) => r.id)).toEqual(Array.from({ length: 20 }, (_, i) => `GM${String(i + 1).padStart(5, "0")}`));
    expect(fake.dataRows(DEC)).toHaveLength(20);
  });
});

describe("POST /api/expenses/batch — validation", () => {
  it("names the failing bill and writes nothing when one item is invalid", async () => {
    const res = await post({ items: [item("A"), item("B", { fundType: "บัตรเครดิต" })] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("บิลที่ 2: ประเภทเงินไม่ถูกต้อง");
    expect(fake.writeCalls()).toHaveLength(0);
  });

  it("rejects an invalid documentType / impossible date per bill", async () => {
    let res = await post({ items: [item("A", { documentType: "x" }), item("B")] });
    expect((await res.json()).error).toBe("บิลที่ 1: ประเภทเอกสารไม่ถูกต้อง");
    res = await post({ items: [item("A"), item("B", { billDate: "2026-04-31" })] });
    expect((await res.json()).error).toBe("บิลที่ 2: วันที่ในบิลไม่ถูกต้อง");
    expect(fake.writeCalls()).toHaveLength(0);
  });

  it("requires a receipt file link per bill unless dryRun", async () => {
    const res = await post({ items: [item("A"), item("B", { receiptFileLink: "  " })] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("บิลที่ 2: ยังไม่มีไฟล์ใบเสร็จ");
    const dry = await post({ dryRun: true, items: [item("A", { receiptFileLink: "" }), item("B", { receiptFileLink: "" })] });
    expect(dry.status).toBe(200);
  });

  it("converts Buddhist-era bill dates per bill", async () => {
    const res = await post({ items: [item("A", { billDate: "2569-12-02" }), item("B", { billDate: "2569-11-30" })] });
    expect(res.status).toBe(201);
    const { rows } = await res.json();
    expect(rows.map((r: { billDate: string }) => r.billDate)).toEqual(["2026-12-02", "2026-11-30"]);
    expect(fake.dataRows(NOV).map((r) => r.billDate)).toEqual(["2026-11-30"]);
  });
});

describe("POST /api/expenses/batch — happy path", () => {
  it("writes every bill as ตรวจแล้ว, auto-approved by the submitter, ids after the existing max", async () => {
    fake.resetSpreadsheet({ months: { [NOV]: [{ id: "GM00011", billDate: "2026-11-01" }], [DEC]: [{ id: "GM00004" }] } });
    const res = await post({ items: [item("A", { documentNumber: "000045" }), item("B", { billDate: "2026-11-05" }), item("C")] });
    expect(res.status).toBe(201);
    const { rows } = await res.json();
    expect(rows.map((r: { id: string; supplierNameTh: string }) => [r.id, r.supplierNameTh])).toEqual([
      ["GM00012", "A"],
      ["GM00013", "B"],
      ["GM00014", "C"],
    ]);
    for (const r of rows) {
      expect(r).toMatchObject({
        status: "ตรวจแล้ว",
        recordedBy: USER.name,
        reviewedBy: USER.name,
        note: "อนุมัติอัตโนมัติจากการส่งหลายบิล",
        repaymentStatus: "ยังไม่จ่ายคืน",
        duplicateWarning: "",
      });
      expect(r.reviewedAt).toBe(r.recordedAt);
    }
    const dec = fake.dataRows(DEC);
    expect(dec.map((r) => r.id)).toEqual(["GM00004", "GM00012", "GM00014"]);
    expect(dec[1]).toMatchObject({ status: "ตรวจแล้ว", documentNumber: "000045", reviewedBy: USER.name });
    expect(fake.dataRows(NOV).map((r) => r.id)).toEqual(["GM00011", "GM00013"]);
    // One append per month tab.
    expect(fake.calls("values.append")).toHaveLength(2);
  });

  it("stores client-supplied receipt links as text, never as formulas [BUG-07]", async () => {
    const res = await post({ items: [item("A", { receiptFileLink: "=HYPERLINK(\"https://x\")" }), item("B")] });
    // Rejected outright: only a Drive link the app itself produced is accepted.
    expect(res.status).toBe(400);
    expect(fake.writeCalls()).toHaveLength(0);
  });

  it("dryRun runs the checks and writes no rows", async () => {
    fake.resetSpreadsheet({ months: { [DEC]: [{ id: "GM00001" }] } });
    fake.clearCalls();
    const res = await post({ dryRun: true, items: [item("A"), item("B")] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, duplicates: [], fundTypes: ["เงินสดย่อย", "เงินสดย่อย"] });
    expect(fake.calls("values.append")).toHaveLength(0);
    expect(fake.calls("values.batchUpdate")).toHaveLength(0);
    expect(fake.dataRows(DEC).map((r) => r.id)).toEqual(["GM00001"]);
  });

  // The route comment promises "dryRun:true runs every check and writes
  // nothing", but the duplicate check calls ensureMonthTabExists, which
  // duplicates the template into a new month tab (a structural write).
  it("dryRun does not create month tabs for months not yet in the sheet [BUG-05]", async () => {
    const res = await post({ dryRun: true, items: [item("A", { billDate: "2026-10-03" }), item("B", { billDate: "2026-10-04" })] });
    expect(res.status).toBe(200);
    expect(fake.hasTab("2569-10 ตุลาคม")).toBe(false);
  });
});

describe("POST /api/expenses/batch — duplicates", () => {
  beforeEach(() => {
    fake.resetSpreadsheet({
      months: {
        [DEC]: [
          { id: "GM00003", supplierNameTh: "ร้านซ้ำ", grandTotal: 107, billDate: "2026-12-01" },
          { id: "GM00004", supplierNameTh: "ร้านยกเลิก", grandTotal: 50, billDate: "2026-12-01", status: "ยกเลิก" },
        ],
      },
    });
    fake.clearCalls();
  });

  it("returns 409 listing a bill that matches an existing row, and writes nothing", async () => {
    const res = await post({ items: [item("ใหม่"), item("  ร้านซ้ำ ")] });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.duplicates).toEqual([{ index: 1, matchId: "GM00003", label: "อาจซ้ำกับ GM00003" }]);
    expect(body.error).toBe("พบ 1 บิลที่อาจซ้ำ — กรุณาตรวจสอบก่อนบันทึก");
    expect(body.fundTypes).toHaveLength(2);
    expect(fake.calls("values.append")).toHaveLength(0);
    expect(fake.dataRows(DEC)).toHaveLength(2);
  });

  it("returns 409 for an intra-batch duplicate (same vendor+amount+date as an earlier bill)", async () => {
    const res = await post({ items: [item("ร้าน X"), item("ร้าน Y"), item("ร้าน x")] });
    expect(res.status).toBe(409);
    expect((await res.json()).duplicates).toEqual([{ index: 2, matchId: "", label: "อาจซ้ำกับบิลที่ 1 ในชุดเดียวกัน" }]);
    expect(fake.calls("values.append")).toHaveLength(0);
  });

  it("dryRun also reports duplicates with 409 (before any upload)", async () => {
    const res = await post({ dryRun: true, items: [item("ร้านซ้ำ"), item("B")] });
    expect(res.status).toBe(409);
    expect(fake.calls("values.append")).toHaveLength(0);
  });

  it("does not treat a cancelled (ยกเลิก) row as a duplicate", async () => {
    const res = await post({ items: [item("ร้านยกเลิก", { grandTotal: 50, hasVat: false }), item("B")] });
    expect(res.status).toBe(201);
  });

  it("confirmDuplicates saves them with the warning in แจ้งเตือนรายการซ้ำ", async () => {
    const res = await post({ confirmDuplicates: true, items: [item("ร้านซ้ำ"), item("Z"), item("z")] });
    expect(res.status).toBe(201);
    const { rows } = await res.json();
    expect(rows.map((r: { duplicateWarning: string }) => r.duplicateWarning)).toEqual([
      "อาจซ้ำกับ GM00003",
      "",
      "อาจซ้ำกับบิลที่ 2 ในชุดเดียวกัน",
    ]);
    expect(fake.dataRows(DEC).slice(2).map((r) => r.duplicateWarning)).toEqual([
      "อาจซ้ำกับ GM00003",
      "",
      "อาจซ้ำกับบิลที่ 2 ในชุดเดียวกัน",
    ]);
  });
});

describe("POST /api/expenses/batch — ฿20,000 petty-cash rule", () => {
  beforeEach(() => {
    fake.resetSpreadsheet({
      months: {
        [DEC]: [
          { id: "GM00001", fundType: "เงินสดย่อย", grandTotal: 19000, supplierNameTh: "P1" },
          { id: "GM00002", fundType: "เงินสดย่อย", grandTotal: 500, supplierNameTh: "P2", billDate: "2026-12-20" },
          { id: "GM00003", fundType: "เงินสดย่อย", grandTotal: 5000, supplierNameTh: "P3", status: "ยกเลิก" },
          { id: "GM00004", fundType: "เงินทดรองจ่าย", grandTotal: 3000, supplierNameTh: "P4" },
        ],
      },
    });
  });

  it("classifies unlocked bills against the month's used petty cash plus earlier bills in the batch", async () => {
    // used = 19,500 (cancelled and เงินทดรองจ่าย rows don't count)
    const res = await post({
      items: [
        item("A", { grandTotal: 1000, hasVat: false }), // 20,500 > 20,000 → เงินทดรองจ่าย
        item("B", { grandTotal: 500, hasVat: false }), // exactly 20,000 → เงินสดย่อย
        item("C", { grandTotal: 1, hasVat: false }), // now over → เงินทดรองจ่าย
      ],
    });
    expect(res.status).toBe(201);
    const { rows } = await res.json();
    expect(rows.map((r: { fundType: string }) => r.fundType)).toEqual(["เงินทดรองจ่าย", "เงินสดย่อย", "เงินทดรองจ่าย"]);
    expect(fake.dataRows(DEC).slice(4).map((r) => r.fundType)).toEqual(["เงินทดรองจ่าย", "เงินสดย่อย", "เงินทดรองจ่าย"]);
  });

  it("keeps a fundTypeLocked bill as chosen, and a locked เงินสดย่อย still uses up the fund", async () => {
    const res = await post({
      dryRun: true,
      items: [
        item("A", { grandTotal: 400, hasVat: false, fundType: "เงินสดย่อย", fundTypeLocked: true }), // → 19,900
        item("B", { grandTotal: 200, hasVat: false }), // 20,100 → เงินทดรองจ่าย
        item("C", { grandTotal: 5000, hasVat: false, fundType: "เงินสดย่อย", fundTypeLocked: true }), // locked, over the cap
        item("D", { grandTotal: 50, hasVat: false, fundType: "เงินทดรองจ่าย", fundTypeLocked: true }),
      ],
    });
    expect(res.status).toBe(200);
    expect((await res.json()).fundTypes).toEqual(["เงินสดย่อย", "เงินทดรองจ่าย", "เงินสดย่อย", "เงินทดรองจ่าย"]);
  });

  it("re-files an unlocked เงินทดรองจ่าย bill that still fits as เงินสดย่อย", async () => {
    fake.resetSpreadsheet({ months: { [DEC]: [] } });
    const res = await post({ dryRun: true, items: [item("A", { fundType: "เงินทดรองจ่าย" }), item("B")] });
    expect((await res.json()).fundTypes).toEqual(["เงินสดย่อย", "เงินสดย่อย"]);
  });

  it("counts each bill against its own month", async () => {
    const res = await post({
      dryRun: true,
      items: [item("A", { grandTotal: 600, hasVat: false }), item("B", { grandTotal: 600, hasVat: false, billDate: "2026-11-10" })],
    });
    expect((await res.json()).fundTypes).toEqual(["เงินทดรองจ่าย", "เงินสดย่อย"]);
  });
});

describe("POST /api/expenses/batch — failures", () => {
  it("returns the rows that were saved when a later month's write fails", async () => {
    fake.failWhen((op, args) => op === "values.append" && String(args.range).startsWith(`'${NOV}'`));
    const res = await post({ items: [item("A"), item("B", { billDate: "2026-11-11" })] });
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("บันทึกได้ 1 จาก 2 บิล ส่วนที่เหลือบันทึกไม่สำเร็จ — ลองส่งอีกครั้งเฉพาะบิลที่เหลือ");
    expect(body.rows.map((r: { supplierNameTh: string }) => r.supplierNameTh)).toEqual(["A"]);
    expect(fake.dataRows(DEC).map((r) => r.supplierNameTh)).toEqual(["A"]);
    expect(fake.dataRows(NOV)).toHaveLength(0);
  });

  it("says nothing was saved when the first write fails", async () => {
    fake.failWhen((op) => op === "values.append");
    const res = await post({ items: [item("A"), item("B")] });
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toBe("บันทึกชุดเอกสารลง Google Sheet ไม่สำเร็จ — ยังไม่มีบิลใดถูกบันทึก");
    expect(body.rows).toBeUndefined();
  });
});
