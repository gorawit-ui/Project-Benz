import NextAuth from "next-auth";
import { NextResponse, type NextRequest } from "next/server";
import { authOptions } from "@/lib/auth";

const handler = NextAuth(authOptions);

/** Fields the server needs on the session but the browser must never see. */
const SERVER_ONLY_SESSION_FIELDS = ["accessToken", "accessTokenExpires"] as const;

/**
 * The session callback puts the user's Google access token on the session so
 * server routes can call Sheets/Drive as that user (getServerSession). The
 * same session is also what `/api/auth/session` returns to the browser — so
 * any script on the page could read a token with full Sheets access to every
 * spreadsheet the user owns. No client code uses it, so it is stripped from
 * that one response here; getServerSession on the server is unaffected.
 */
async function withServerOnlyFieldsStripped(
  req: NextRequest,
  ctx: { params: Promise<{ nextauth: string[] }> }
): Promise<Response> {
  const res: Response = await handler(req, ctx);
  if (!req.nextUrl.pathname.endsWith("/session")) return res;

  const data = await res
    .clone()
    .json()
    .catch(() => null);
  if (!data || typeof data !== "object") return res;
  for (const field of SERVER_ONLY_SESSION_FIELDS) delete (data as Record<string, unknown>)[field];

  const headers = new Headers(res.headers); // keeps Set-Cookie (session refresh)
  headers.delete("content-length");
  return NextResponse.json(data, { status: res.status, headers });
}

export { withServerOnlyFieldsStripped as GET, withServerOnlyFieldsStripped as POST };
