/**
 * POST /api/upload, POST /api/ocr and GET /api/drive-file/[fileId], with
 * lib/drive and lib/ocr mocked (no Google/Gemini calls).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.hoisted(() => {
  process.env.GM_SHEET_ID = "sheet-gm";
  process.env.GM_DRIVE_ROOT_FOLDER_ID = "drive-root-gm";
  delete process.env.HR_SHEET_ID;
  delete process.env.HR_DRIVE_ROOT_FOLDER_ID;
});
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/drive", () => ({ uploadReceiptFile: vi.fn(), downloadDriveFile: vi.fn(), copyCashBillEvidenceBundle: vi.fn() }));
vi.mock("@/lib/ocr", () => ({ extractReceiptData: vi.fn() }));

import { NextRequest } from "next/server";
import { BASE, fileOf, formRequest, muteConsole, params, signInGm, signInNoTeam, signInUnconfiguredTeam, signOut } from "./helpers/http";
import { POST as upload } from "@/app/api/upload/route";
import { POST as ocr } from "@/app/api/ocr/route";
import { GET as driveFile } from "@/app/api/drive-file/[fileId]/route";
import { downloadDriveFile, uploadReceiptFile } from "@/lib/drive";
import { extractReceiptData } from "@/lib/ocr";
import { formatThaiMonthLabel } from "@/lib/month";

const uploadMock = vi.mocked(uploadReceiptFile);
const downloadMock = vi.mocked(downloadDriveFile);
const ocrMock = vi.mocked(extractReceiptData);

const textBody = (path: string) =>
  new NextRequest(BASE + path, { method: "POST", body: "hello", headers: { "content-type": "text/plain" } });

beforeEach(() => {
  vi.restoreAllMocks();
  uploadMock.mockReset();
  downloadMock.mockReset();
  ocrMock.mockReset();
  muteConsole();
  signInGm();
  uploadMock.mockResolvedValue({ fileId: "file-123", webViewLink: "https://drive.google.com/file/d/file-123/view" });
});

describe("POST /api/upload", () => {
  it("returns 401 when not signed in", async () => {
    signOut();
    const res = await upload(formRequest("/api/upload", { file: fileOf("r.jpg", "image/jpeg") }));
    expect(res.status).toBe(401);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it.each([
    ["no team", signInNoTeam],
    ["team without Drive/Sheet config", signInUnconfiguredTeam],
  ])("returns 500 when the session has %s", async (_l, setup) => {
    setup();
    const res = await upload(formRequest("/api/upload", { file: fileOf("r.jpg", "image/jpeg") }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("ยังไม่ได้ตั้งค่าโฟลเดอร์ Google Drive ของทีมนี้");
  });

  it.each([
    ["no file field", { supplierName: "A" }],
    ["file sent as a plain string", { file: "not-a-file" }],
  ])("returns 400 for %s", async (_l, fields) => {
    const res = await upload(formRequest("/api/upload", fields as Record<string, string>));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "missing file" });
  });

  // req.formData() is outside any try/catch: a non-multipart body makes the
  // handler throw, so Next answers with a bare 500 instead of a JSON 400.
  it("returns a JSON 400 for a non-multipart body [BUG-02]", async () => {
    const res = await upload(textBody("/api/upload"));
    expect(res.status).toBe(400);
  });

  // The route documents "accepts a receipt image/PDF" and /api/ocr enforces
  // JPEG/PNG/PDF, but /api/upload uploads any type (HTML, executables, …) to
  // the team's Drive folder.
  it("rejects a PNG-named file whose bytes are HTML (type taken from content, not the claimed MIME)", async () => {
    const res = await upload(formRequest("/api/upload", { file: new File(["<html><script>x</script>"], "r.png", { type: "image/png" }) }));
    expect(res.status).toBe(415);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("rejects a file that is not an image/PDF [BUG-09]", async () => {
    const res = await upload(formRequest("/api/upload", { file: fileOf("page.html", "text/html", "<script>") }));
    expect(res.status).toBe(415);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("uploads into this month's folder under the team root with a sanitised filename", async () => {
    const res = await upload(
      formRequest("/api/upload", { file: fileOf("IMG_1.JPG", "image/jpeg", "abc"), supplierName: 'ร้าน/A:"B"' })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ fileId: "file-123", webViewLink: "https://drive.google.com/file/d/file-123/view" });
    const [token, sheetId, root, folder, file, filename] = uploadMock.mock.calls[0];
    expect([token, sheetId, root, folder]).toEqual(["token-gm", "sheet-gm", "drive-root-gm", formatThaiMonthLabel(new Date())]);
    expect(file.mimeType).toBe("image/jpeg");
    expect(file.buffer.toString().endsWith("abc")).toBe(true);
    expect(filename).toMatch(/^ร้าน_A__B_-\d+\.jpg$/);
  });

  it("falls back to the file's own name and picks the extension from the MIME type", async () => {
    await upload(formRequest("/api/upload", { file: fileOf("scan.pdf", "application/pdf") }));
    expect(uploadMock.mock.calls[0][5]).toMatch(/^scan\.pdf-\d+\.pdf$/);
    // A type the bytes don't prove to be JPEG/PNG/PDF never reaches Drive.
    const heic = await upload(formRequest("/api/upload", { file: fileOf("x.heic", "image/heic") }));
    expect(heic.status).toBe(415);
    expect(uploadMock).toHaveBeenCalledTimes(1);
  });

  it("returns 500 with a Thai message when the Drive upload fails", async () => {
    uploadMock.mockRejectedValue(new Error("quota"));
    const res = await upload(formRequest("/api/upload", { file: fileOf("r.png", "image/png") }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("อัปโหลดไฟล์ขึ้น Google Drive ไม่สำเร็จ");
  });
});

describe("POST /api/ocr", () => {
  it("returns 401 when not signed in", async () => {
    signOut();
    expect((await ocr(formRequest("/api/ocr", { file: fileOf("r.jpg", "image/jpeg") }))).status).toBe(401);
    expect(ocrMock).not.toHaveBeenCalled();
  });

  it("returns 400 when no file is attached", async () => {
    const res = await ocr(formRequest("/api/ocr", {}));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "ไม่พบไฟล์ที่แนบมา" });
  });

  it("returns 400 for an unsupported file type", async () => {
    const res = await ocr(formRequest("/api/ocr", { file: fileOf("a.txt", "text/plain") }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("รองรับเฉพาะไฟล์ JPEG, PNG หรือ PDF เท่านั้น");
    expect(ocrMock).not.toHaveBeenCalled();
  });

  it("returns a JSON 400 for a non-multipart body [BUG-02]", async () => {
    const res = await ocr(textBody("/api/ocr"));
    expect(res.status).toBe(400);
  });

  it("returns the extracted fields", async () => {
    ocrMock.mockResolvedValue({ data: { supplierNameTh: "ร้าน A", grandTotal: 107 } });
    const res = await ocr(formRequest("/api/ocr", { file: fileOf("r.png", "image/png", "img") }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { supplierNameTh: "ร้าน A", grandTotal: 107 } });
    expect(ocrMock.mock.calls[0][1]).toBe("image/png");
    expect(ocrMock.mock.calls[0][0].toString().endsWith("img")).toBe(true);
  });

  it("surfaces an OCR failure as 200 with the failure object (never blocks manual entry)", async () => {
    const failure = { code: "api_error" as const, detail: "503 model overloaded", status: 503 };
    ocrMock.mockResolvedValue({ data: {}, failure });
    const res = await ocr(formRequest("/api/ocr", { file: fileOf("r.pdf", "application/pdf") }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: {}, failure });
  });

  it("returns 500 with a Thai message if extraction throws", async () => {
    ocrMock.mockRejectedValue(new Error("boom"));
    const res = await ocr(formRequest("/api/ocr", { file: fileOf("r.jpg", "image/jpeg") }));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("อ่านข้อมูลจากใบเสร็จไม่สำเร็จ กรุณากรอกข้อมูลเอง");
  });
});

describe("GET /api/drive-file/[fileId]", () => {
  const get = (fileId: string) => driveFile(new NextRequest(`${BASE}/api/drive-file/${fileId}`), params({ fileId }));

  it("refuses to serve a non-receipt type (stored HTML/SVG would run as the app) [SEC-003]", async () => {
    downloadMock.mockResolvedValue({ buffer: Buffer.from("<script>alert(1)</script>"), mimeType: "text/html" } as never);
    const res = await get("abc123");
    expect(res.status).toBe(415);
    downloadMock.mockResolvedValue({ buffer: Buffer.from("<svg onload=alert(1)>"), mimeType: "image/svg+xml" } as never);
    expect((await get("abc123")).status).toBe(415);
  });

  it("serves images with nosniff and a sandbox CSP [SEC-003]", async () => {
    downloadMock.mockResolvedValue({ buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]), mimeType: "image/png" } as never);
    const res = await get("abc123");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-security-policy")).toContain("sandbox");
  });

  it("refuses a signed-in user who is no longer on any team [SEC-005]", async () => {
    signInNoTeam();
    expect((await get("abc123")).status).toBe(403);
    expect(downloadMock).not.toHaveBeenCalled();
  });

  it("returns 401 when not signed in, without touching Drive", async () => {
    signOut();
    const res = await get("abc123");
    expect(res.status).toBe(401);
    expect(downloadMock).not.toHaveBeenCalled();
  });

  it.each(["abc$", "../etc", "a b", "id.jpg", ""])("rejects the file id %j with 400", async (fileId) => {
    const res = await get(fileId);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid file id" });
    expect(downloadMock).not.toHaveBeenCalled();
  });

  it("streams the bytes with the file's type and private caching, as the caller", async () => {
    downloadMock.mockResolvedValue({ buffer: Buffer.from([1, 2, 3]), mimeType: "image/png" });
    const res = await get("1AbC_d-9");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("cache-control")).toBe("private, max-age=3600");
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([1, 2, 3]);
    expect(downloadMock).toHaveBeenCalledWith("token-gm", "1AbC_d-9");
  });

  it("returns 502 when Drive refuses (e.g. the caller can't open the file)", async () => {
    downloadMock.mockRejectedValue(Object.assign(new Error("File not found"), { code: 404 }));
    const res = await get("someoneElsesFile");
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("โหลดไฟล์ไม่สำเร็จ");
  });
});
