/**
 * GET/POST/DELETE /api/payee-templates — real lib/payeeTemplates against the
 * in-memory spreadsheet, lib/drive mocked for the ID-card upload.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.hoisted(() => {
  process.env.GM_SHEET_ID = "sheet-gm";
  process.env.GM_DRIVE_ROOT_FOLDER_ID = "drive-root-gm";
  delete process.env.HR_SHEET_ID;
});
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("googleapis", async () => (await import("./helpers/fakeGoogle")).googleapisMock);
vi.mock("@/lib/drive", () => ({ uploadReceiptFile: vi.fn(), downloadDriveFile: vi.fn(), copyCashBillEvidenceBundle: vi.fn() }));

import { NextRequest } from "next/server";
import * as fake from "./helpers/fakeGoogle";
import { BASE, fileOf, formRequest, muteConsole, signInGm, signInNoTeam, signOut, USER } from "./helpers/http";
import { DELETE, GET, POST } from "@/app/api/payee-templates/route";
import { uploadReceiptFile } from "@/lib/drive";

const uploadMock = vi.mocked(uploadReceiptFile);
const TAB = "_PayeeTemplates";
const HEADERS = ["payeeName", "idNumber", "idCardFileId", "idCardLink", "savedAt", "savedBy"];
// The handlers' inferred return type includes `undefined` (TS can't see that
// requireTeamSheet always yields a response or a context); they never return it.
const list = async () => (await GET())!;
const save = async (fields: Record<string, string | File>) => (await POST(formRequest("/api/payee-templates", fields)))!;
const del = async (name?: string) =>
  (await DELETE(new NextRequest(`${BASE}/api/payee-templates${name === undefined ? "" : `?payeeName=${encodeURIComponent(name)}`}`, { method: "DELETE" })))!;
const names = () => fake.rawRows(TAB).slice(1).map((r) => r[0]);

beforeEach(() => {
  vi.restoreAllMocks();
  uploadMock.mockReset();
  uploadMock.mockResolvedValue({ fileId: "idcard-1", webViewLink: "https://drive.google.com/file/d/idcard-1/view" });
  muteConsole();
  fake.resetSpreadsheet();
  signInGm();
});

describe("payee-templates — guards", () => {
  it("returns 401 for every method when not signed in", async () => {
    signOut();
    expect((await list()).status).toBe(401);
    expect((await save({ payeeName: "A" })).status).toBe(401);
    expect((await del("A")).status).toBe(401);
    expect(fake.calls()).toHaveLength(0);
  });

  it("returns 500 when the session has no team", async () => {
    signInNoTeam();
    const res = await list();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("ยังไม่ได้ตั้งค่า Google Sheet ของทีมนี้");
  });

  it("POST without payeeName → 400", async () => {
    const res = await save({ payeeName: "   ", idNumber: "1" });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("กรุณาระบุชื่อผู้รับเงิน");
    expect(fake.writeCalls()).toHaveLength(0);
  });

  it("DELETE without payeeName → 400", async () => {
    const res = await del();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "missing payeeName" });
  });

  it("POST with a non-multipart body → JSON 400 [BUG-02]", async () => {
    const res = await POST(new NextRequest(`${BASE}/api/payee-templates`, { method: "POST", body: "{}", headers: { "content-type": "application/json" } }));
    expect(res!.status).toBe(400);
  });
});

describe("payee-templates — CRUD", () => {
  it("GET on a fresh sheet creates the hidden template tab and returns []", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ templates: [] });
    expect(fake.hasTab(TAB)).toBe(true);
    expect(fake.rawRows(TAB)[0]).toEqual(HEADERS);
    const add = fake.calls("batchUpdate")[0].args as { requestBody: { requests: { addSheet: { properties: { hidden: boolean } } }[] } };
    expect(add.requestBody.requests[0].addSheet.properties.hidden).toBe(true);
  });

  it("POST saves a payee (ID number kept verbatim with its leading zero) and GET lists it", async () => {
    const res = await save({ payeeName: " สมชาย ใจดี ", idNumber: "0105551234567" });
    expect(res.status).toBe(201);
    const { template } = await res.json();
    expect(template).toMatchObject({ payeeName: "สมชาย ใจดี", idNumber: "0105551234567", idCardFileId: "", savedBy: USER.name });
    expect(fake.rawRows(TAB)[1].slice(0, 2)).toEqual(["สมชาย ใจดี", "0105551234567"]);
    const listed = await (await list()).json();
    expect(listed.templates).toHaveLength(1);
    expect(listed.templates[0].idNumber).toBe("0105551234567");
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("re-saving the same payee updates the row in place instead of adding a duplicate", async () => {
    await save({ payeeName: "A", idNumber: "1111111111111" });
    await save({ payeeName: "B", idNumber: "2222222222222" });
    await save({ payeeName: "A", idNumber: "3333333333333" });
    expect(names()).toEqual(["A", "B"]);
    expect(fake.rawRows(TAB)[1][1]).toBe("3333333333333");
  });

  it("uploads an attached ID-card image to the template Drive folder and records only its id/link", async () => {
    const res = await save({ payeeName: "C", idNumber: "1", idCardImage: fileOf("card.png", "image/png", "png-bytes") });
    expect(res.status).toBe(201);
    expect((await res.json()).template).toMatchObject({ idCardFileId: "idcard-1", idCardLink: "https://drive.google.com/file/d/idcard-1/view" });
    const [token, sheetId, root, folder, file, filename] = uploadMock.mock.calls[0];
    expect([token, sheetId, root, folder, filename]).toEqual(["token-gm", "sheet-gm", "drive-root-gm", "บัตรประชาชน (Template)", "บัตรประชาชน-C.png"]);
    expect(file).toMatchObject({ mimeType: "image/png" });
    expect(fake.rawRows(TAB)[1].slice(2, 4)).toEqual(["idcard-1", "https://drive.google.com/file/d/idcard-1/view"]);
  });

  it("keeps the previously saved image when only the ID number is edited", async () => {
    const res = await save({ payeeName: "C", idNumber: "9", existingIdCardFileId: "old-id", existingIdCardLink: "https://x/old" });
    expect((await res.json()).template).toMatchObject({ idCardFileId: "old-id", idCardLink: "https://x/old" });
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("DELETE removes exactly the named payee, even with a blank row above it", async () => {
    fake.resetSpreadsheet({
      rawTabs: {
        [TAB]: [HEADERS, ["A", "1", "", "", "t", "u"], ["", "", "", "", "", ""], ["B", "2", "", "", "t", "u"], ["C", "3", "", "", "t", "u"]],
      },
    });
    const res = await del("B");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fake.rawRows(TAB).map((r) => r[0])).toEqual(["payeeName", "A", "", "C"]);
  });

  it("DELETE re-reads the row first, so a delete that shifts rows mid-request can't remove the wrong payee [D-13]", async () => {
    fake.resetSpreadsheet({
      rawTabs: { [TAB]: [HEADERS, ["A", "1", "", "", "t", "u"], ["B", "2", "", "", "t", "u"], ["C", "3", "", "", "t", "u"]] },
    });
    // Simulate another user deleting "A" between our list read and our write:
    // the first single-cell check of row 4 (where C was) now finds a different name.
    const realGet = fake.fakeSheets.spreadsheets.values.get;
    let shifted = false;
    vi.spyOn(fake.fakeSheets.spreadsheets.values, "get").mockImplementation(async (args) => {
      if (!shifted && /!A4$/.test(String(args.range))) {
        shifted = true;
        await del("A");
      }
      return realGet(args);
    });
    const res = await del("C");
    expect(res.status).toBe(200);
    expect(names()).toEqual(["B"]);
  });

  it("DELETE of an unknown payee is a no-op 200", async () => {
    await save({ payeeName: "A", idNumber: "1" });
    fake.clearCalls();
    const res = await del("ไม่มีคนนี้");
    expect(res.status).toBe(200);
    expect(fake.writeCalls()).toHaveLength(0);
    expect(names()).toEqual(["A"]);
  });

  it("returns 500 with a Thai message when saving fails", async () => {
    uploadMock.mockRejectedValue(new Error("drive down"));
    const res = await save({ payeeName: "D", idCardImage: fileOf("c.jpg", "image/jpeg") });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("บันทึกข้อมูลผู้รับเงินไม่สำเร็จ");
  });

  it("GET returns 500 with a Thai message when the sheet can't be read", async () => {
    fake.failWhen((op) => op === "get");
    const res = await list();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("โหลดรายชื่อที่บันทึกไว้ไม่สำเร็จ");
  });
});
