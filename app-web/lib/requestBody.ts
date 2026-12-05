import { NextResponse, type NextRequest } from "next/server";

/**
 * Request-body readers that turn a malformed body into a 400 instead of an
 * unhandled exception (a bare 500 with no JSON for the client to show).
 */
export async function readJsonObject<T extends object>(
  req: NextRequest
): Promise<{ ok: true; body: T } | { ok: false; response: NextResponse }> {
  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false, response: NextResponse.json({ error: "invalid JSON body" }, { status: 400 }) };
    }
    return { ok: true, body: body as T };
  } catch {
    return { ok: false, response: NextResponse.json({ error: "invalid JSON body" }, { status: 400 }) };
  }
}

export async function readFormData(
  req: NextRequest
): Promise<{ ok: true; form: FormData } | { ok: false; response: NextResponse }> {
  try {
    return { ok: true, form: await req.formData() };
  } catch {
    return { ok: false, response: NextResponse.json({ error: "invalid form data" }, { status: 400 }) };
  }
}
