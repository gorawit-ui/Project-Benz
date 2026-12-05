/**
 * Request builders, session presets and fixtures shared by the API-route
 * integration tests. Each test file must itself call
 *   vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
 * (vi.mock is hoisted per test file); this module then drives that mock.
 */
import { vi } from "vitest";
import { NextRequest } from "next/server";
import { getServerSession } from "next-auth";

export const BASE = "http://localhost";
export const DEC = "2569-12 ธันวาคม";
export const NOV = "2569-11 พฤศจิกายน";
export const OCT = "2569-10 ตุลาคม";

const mockedSession = () => vi.mocked(getServerSession);

export const USER = { name: "ผู้ทดสอบ", email: "napat@tdfb.co" };

/** Signed in as a GM member (team with a configured sheet + Drive root). */
export function signInGm(overrides: Record<string, unknown> = {}) {
  mockedSession().mockResolvedValue({
    user: USER,
    accessToken: "token-gm",
    team: { key: "gm", name: "General Management (GM)" },
    expires: "2099-01-01",
    ...overrides,
  } as never);
}
/** Signed in but with no team on the session (e.g. removed from lib/teams.ts). */
export function signInNoTeam() {
  mockedSession().mockResolvedValue({ user: USER, accessToken: "token-x", expires: "2099-01-01" } as never);
}
/** Signed in to a team whose sheet/Drive env vars are not configured (HR in tests). */
export function signInUnconfiguredTeam() {
  mockedSession().mockResolvedValue({
    user: { name: "HR", email: "wiparat@tdfb.co" },
    accessToken: "token-hr",
    team: { key: "hr", name: "Human Resources (HR)" },
    expires: "2099-01-01",
  } as never);
}
export function signOut() {
  mockedSession().mockResolvedValue(null as never);
}
/** A session object without an access token (e.g. refresh failed and it was dropped). */
export function signInWithoutToken() {
  mockedSession().mockResolvedValue({ user: USER, team: { key: "gm", name: "GM" }, expires: "2099-01-01" } as never);
}

export function jsonRequest(path: string, method: string, body?: unknown): NextRequest {
  return new NextRequest(BASE + path, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

export function getRequest(path: string): NextRequest {
  return new NextRequest(BASE + path, { method: "GET" });
}

export function formRequest(path: string, fields: Record<string, string | File>, method = "POST"): NextRequest {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return new NextRequest(BASE + path, { method, body: fd });
}

/**
 * A small file of the given type. Routes check a file's real type from its
 * first bytes (lib/fileType.ts), so JPEG/PNG/PDF fixtures start with that
 * format's signature; any other type is just the text content.
 */
export function fileOf(name: string, type: string, content = "fake-bytes"): File {
  const signature: Record<string, number[]> = {
    "image/jpeg": [0xff, 0xd8, 0xff, 0xe0],
    "image/png": [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    "application/pdf": [...new TextEncoder().encode("%PDF-1.7\n")],
  };
  const head = signature[type] ?? [];
  return new File([new Uint8Array([...head, ...new TextEncoder().encode(content)])], name, { type });
}

/** Route-handler context for dynamic segments (Next 15+: params is a Promise). */
export function params<T extends Record<string, string>>(p: T) {
  return { params: Promise.resolve(p) };
}

/** A valid single-expense body; override any field. */
export function validExpense(overrides: Record<string, unknown> = {}) {
  return {
    fundType: "เงินสดย่อย",
    documentType: "ใบเสร็จรับเงิน",
    documentNumber: "000123",
    poNumber: "",
    billDate: "2026-12-01",
    supplierNameTh: "ร้านกาแฟทดสอบ",
    supplierNameEn: "Test Cafe",
    expenseDetail: "ค่ากาแฟประชุม",
    odooCategory: "ค่ารับรอง",
    costCenter: "",
    accName: "ค่ารับรอง",
    amountBeforeVat: 100,
    vatAmount: 7,
    grandTotal: 107,
    hasVat: true,
    receiptFileLink: "https://drive.google.com/file/d/receipt1/view",
    ...overrides,
  };
}

/** Silences the routes' console.error logging for expected failures. */
export function muteConsole() {
  vi.spyOn(console, "error").mockImplementation(() => {});
}
