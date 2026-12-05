/**
 * SEC-004: the user's Google access token must never reach the browser via
 * GET /api/auth/session, while server code (getServerSession) still gets it.
 */
import { describe, it, expect, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next-auth", () => ({
  default: () => async (req: Request) => {
    const url = new URL(req.url);
    if (url.pathname.endsWith("/session")) {
      return new Response(
        JSON.stringify({ user: { name: "A" }, team: { key: "gm" }, accessToken: "ya29.secret", accessTokenExpires: 1 }),
        { status: 200, headers: { "content-type": "application/json", "set-cookie": "next-auth.session-token=abc; Path=/; HttpOnly" } }
      );
    }
    return new Response("ok", { status: 200 });
  },
}));

const { GET } = await import("@/app/api/auth/[...nextauth]/route");
const ctx = { params: Promise.resolve({ nextauth: ["session"] }) };

describe("GET /api/auth/session", () => {
  it("strips accessToken and accessTokenExpires but keeps the rest and the refreshed cookie", async () => {
    const res = await GET(new NextRequest("http://localhost/api/auth/session"), ctx);
    const body = await res.json();
    expect(body).toEqual({ user: { name: "A" }, team: { key: "gm" } });
    expect(JSON.stringify(body)).not.toContain("ya29");
    expect(res.headers.get("set-cookie")).toContain("next-auth.session-token=abc");
  });

  it("passes other next-auth endpoints through untouched", async () => {
    const res = await GET(new NextRequest("http://localhost/api/auth/providers"), { params: Promise.resolve({ nextauth: ["providers"] }) });
    expect(await res.text()).toBe("ok");
  });
});
