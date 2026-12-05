/**
 * POST /api/report-bug (real lib/slack, fetch stubbed) and POST /api/receipt-doc
 * (PDF generation and Drive mocked, sheet link-back against the in-memory sheet).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.hoisted(() => {
  process.env.GM_SHEET_ID = "sheet-gm";
  process.env.GM_DRIVE_ROOT_FOLDER_ID = "drive-root-gm";
  delete process.env.HR_SHEET_ID;
  delete process.env.HR_DRIVE_ROOT_FOLDER_ID;
});
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("googleapis", async () => (await import("./helpers/fakeGoogle")).googleapisMock);
vi.mock("@/lib/drive", () => ({ uploadReceiptFile: vi.fn(), downloadDriveFile: vi.fn(), copyCashBillEvidenceBundle: vi.fn() }));
vi.mock("@/lib/receiptDoc", () => ({ generateReceiptDoc: vi.fn() }));

import { NextRequest } from "next/server";
import * as fake from "./helpers/fakeGoogle";
import { BASE, DEC, fileOf, formRequest, muteConsole, signInGm, signInNoTeam, signOut, USER, signInUnconfiguredTeam } from "./helpers/http";
import { POST as reportBug } from "@/app/api/report-bug/route";
import { POST as receiptDoc } from "@/app/api/receipt-doc/route";
import { copyCashBillEvidenceBundle, downloadDriveFile, uploadReceiptFile } from "@/lib/drive";
import { generateReceiptDoc } from "@/lib/receiptDoc";

const uploadMock = vi.mocked(uploadReceiptFile);
const downloadMock = vi.mocked(downloadDriveFile);
const bundleMock = vi.mocked(copyCashBillEvidenceBundle);
const pdfMock = vi.mocked(generateReceiptDoc);
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.restoreAllMocks();
  [uploadMock, downloadMock, bundleMock, pdfMock].forEach((m) => m.mockReset());
  uploadMock.mockResolvedValue({ fileId: "up-1", webViewLink: "https://drive.google.com/file/d/up-1/view" });
  pdfMock.mockResolvedValue(Buffer.from("%PDF-fake"));
  muteConsole();
  fake.resetSpreadsheet();
  signInGm();
  fetchMock = vi.fn().mockResolvedValue(new Response("ok", { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("SLACK_WEBHOOK_URL", "https://hooks.slack.test/T/B/X");
  vi.stubEnv("SLACK_MENTION_USER_ID", "");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const bug = (fields: Record<string, string | File>) => reportBug(formRequest("/api/report-bug", fields));
const slackText = () => JSON.parse(fetchMock.mock.calls[0][1].body).text as string;

describe("POST /api/report-bug", () => {
  it("returns 401 when not signed in", async () => {
    signOut();
    expect((await bug({ message: "พัง" })).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each<Record<string, string>>([{}, { message: "   " }])("returns 400 without a message (%j)", async (fields) => {
    const res = await bug(fields);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "กรุณาอธิบายปัญหาที่เจอ" });
  });

  it("returns 400 when the attachment isn't an image", async () => {
    const res = await bug({ message: "พัง", screenshot: fileOf("a.pdf", "application/pdf") });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("ไฟล์ที่แนบต้องเป็นรูปภาพเท่านั้น");
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("returns 500 with the configuration message when Slack isn't configured", async () => {
    vi.stubEnv("SLACK_WEBHOOK_URL", "");
    const res = await bug({ message: "พัง" });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("ยังไม่ได้ตั้งค่า SLACK_WEBHOOK_URL — แจ้งปัญหาไปที่ Slack ไม่ได้");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("posts the report to the Slack webhook with the reporter and an optional mention", async () => {
    vi.stubEnv("SLACK_MENTION_USER_ID", "U123");
    const res = await bug({ message: "  ปุ่มบันทึกกดไม่ได้  " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(fetchMock.mock.calls[0][0]).toBe("https://hooks.slack.test/T/B/X");
    const text = slackText();
    expect(text).toContain("ปุ่มบันทึกกดไม่ได้");
    expect(text).toContain(`<@U123> ผู้แจ้ง: ${USER.name} (${USER.email})`);
  });

  it("uploads a screenshot to the team's แจ้งบัค folder and links it in Slack", async () => {
    const res = await bug({ message: "พัง", screenshot: fileOf("s.png", "image/png") });
    expect(res.status).toBe(200);
    const [, sheetId, root, folder, file, filename] = uploadMock.mock.calls[0];
    expect([sheetId, root, folder]).toEqual(["sheet-gm", "drive-root-gm", "แจ้งบัค"]);
    expect(file.mimeType).toBe("image/png");
    expect(filename).toMatch(/^bug-\d+\.png$/);
    expect(slackText()).toContain("<https://drive.google.com/file/d/up-1/view|ดูภาพหน้าจอที่แนบมา>");
  });

  it("ignores an empty screenshot field", async () => {
    const res = await bug({ message: "พัง", screenshot: new File([], "empty.png", { type: "image/png" }) });
    expect(res.status).toBe(200);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("refuses a signed-in user who is no longer on any team (SEC-005)", async () => {
    signInNoTeam();
    expect((await bug({ message: "พัง" })).status).toBe(403);
  });

  it("needs a team Drive folder only when a screenshot is attached", async () => {
    signInUnconfiguredTeam();
    expect((await bug({ message: "พัง" })).status).toBe(200);
    const res = await bug({ message: "พัง", screenshot: fileOf("s.jpg", "image/jpeg") });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("ยังไม่ได้ตั้งค่าโฟลเดอร์ Google Drive ของทีมนี้");
  });

  it("returns 500 with a retry message when Slack rejects the post", async () => {
    fetchMock.mockResolvedValue(new Response("invalid_payload", { status: 400 }));
    const res = await bug({ message: "พัง" });
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("ส่งแจ้งปัญหาไม่สำเร็จ กรุณาลองใหม่อีกครั้ง");
  });

  it("returns a JSON 400 for a non-multipart body [BUG-02]", async () => {
    const res = await reportBug(new NextRequest(`${BASE}/api/report-bug`, { method: "POST", body: "x", headers: { "content-type": "text/plain" } }));
    expect(res.status).toBe(400);
  });
});

describe("POST /api/receipt-doc", () => {
  const valid = { payeeName: "สมชาย", idNumber: "0105551234567", expenseDetail: "ค่าแรง", amountNumber: "500" };
  const doc = (fields: Record<string, string | File>) => receiptDoc(formRequest("/api/receipt-doc", fields));

  it("returns 401 when there is no session", async () => {
    signOut();
    expect((await doc(valid)).status).toBe(401);
  });

  it.each([
    ["idNumber is empty", { ...valid, idNumber: "" }],
    ["expenseDetail is blank", { ...valid, expenseDetail: " " }],
    ["amountNumber is 0", { ...valid, amountNumber: "0" }],
    ["amountNumber is not a number", { ...valid, amountNumber: "abc" }],
  ])("returns 400 when %s", async (_l, fields) => {
    const res = await doc(fields);
    expect(res.status).toBe(400);
    expect(pdfMock).not.toHaveBeenCalled();
  });

  it("returns the PDF and uploads a copy to the team's เอกสารรับเงิน folder", async () => {
    const res = await doc(valid);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("content-disposition")).toMatch(/^attachment; filename="receipt-doc-\d{8}\.pdf"$/);
    expect(res.headers.get("x-drive-web-view-link")).toBe("https://drive.google.com/file/d/up-1/view");
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("%PDF-fake");
    expect(uploadMock.mock.calls[0][3]).toBe("เอกสารรับเงิน");
    expect(pdfMock.mock.calls[0][0]).toMatchObject({ payeeName: "สมชาย", amountNumber: 500 });
  });

  it("links the document back to the expense row when expenseRowId + monthTab are given", async () => {
    fake.resetSpreadsheet({ months: { [DEC]: [{ id: "GM00001" }, { id: "GM00002", documentType: "บิลเงินสด" }] } });
    bundleMock.mockResolvedValue({ folderId: "f1", webViewLink: "https://drive.google.com/drive/folders/f1" });
    const res = await doc({ ...valid, expenseRowId: "GM00002", monthTab: DEC });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-linked-expense-id")).toBe("GM00002");
    expect(fake.dataRows(DEC)[1].receiptDocLink).toBe("https://drive.google.com/file/d/up-1/view");
    expect(fake.dataRows(DEC)[0].receiptDocLink).toBe("");
    // A cash bill also gets its evidence bundle.
    expect(bundleMock).toHaveBeenCalledWith("token-gm", "sheet-gm", "drive-root-gm", "GM00002", "https://drive.google.com/file/d/seed/view", "up-1");
    expect(res.headers.get("x-cash-bill-bundle-link")).toBe("https://drive.google.com/drive/folders/f1");
  });

  it("skips the link-back (still 200) when monthTab is missing", async () => {
    const res = await doc({ ...valid, expenseRowId: "GM00002" });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-linked-expense-id")).toBeNull();
  });

  it("still returns the PDF when the Drive upload fails, flagging it in a header", async () => {
    uploadMock.mockRejectedValue(new Error("Drive quota"));
    const res = await doc(valid);
    expect(res.status).toBe(200);
    expect(decodeURIComponent(res.headers.get("x-drive-upload-error") ?? "")).toBe("Drive quota");
  });

  it("re-reads a saved ID-card image from Drive when filled from a template", async () => {
    downloadMock.mockResolvedValue({ buffer: Buffer.from("card"), mimeType: "image/png" });
    await doc({ ...valid, idCardFileId: "card-1" });
    expect(downloadMock).toHaveBeenCalledWith("token-gm", "card-1");
    expect(pdfMock.mock.calls[0][0].idCardImageBuffer?.toString()).toBe("card");
  });

  it("still generates the document when the saved ID-card image can't be read", async () => {
    downloadMock.mockRejectedValue(new Error("gone"));
    const res = await doc({ ...valid, idCardFileId: "card-1" });
    expect(res.status).toBe(200);
    expect(pdfMock.mock.calls[0][0].idCardImageBuffer).toBeUndefined();
  });

  it("returns 500 with a Thai message when PDF generation fails", async () => {
    pdfMock.mockRejectedValue(new Error("font missing"));
    const res = await doc(valid);
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("สร้างเอกสารรับเงินไม่สำเร็จ");
  });
});
