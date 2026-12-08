import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { extractReceiptData } from "@/lib/ocr";
import { logError } from "@/lib/log";
import { getTeamByKey } from "@/lib/teams";
import { readFormData } from "@/lib/requestBody";

const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "application/pdf"];

/**
 * Vercel kills a function at 10s by default, and a Gemini vision call on a
 * phone photo routinely takes longer than that — the request died mid-call,
 * the browser got a 504 whose body isn't JSON, and the form was left empty
 * with a generic "อ่านข้อมูลไม่สำเร็จ". 60s is the Hobby-plan ceiling.
 */
export const maxDuration = 60;

/**
 * POST /api/ocr — accepts a receipt image/PDF (multipart form field "file")
 * and returns the fields Gemini could extract from it, for ExpenseForm to
 * prefill. This is purely a read/extract step: it never touches the
 * Sheet/Drive — /api/upload (unchanged) still handles the actual receipt
 * file upload on submit.
 */
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!getTeamByKey(session.team?.key)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const read = await readFormData(req);
  if (!read.ok) return read.response;
  const formData = read.form;
  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "ไม่พบไฟล์ที่แนบมา" }, { status: 400 });
  }

  const mimeType = file.type || "application/octet-stream";
  if (!ALLOWED_MIME_TYPES.includes(mimeType)) {
    return NextResponse.json(
      { error: "รองรับเฉพาะไฟล์ JPEG, PNG หรือ PDF เท่านั้น" },
      { status: 400 }
    );
  }

  try {
    const buffer = Buffer.from(await file.arrayBuffer());
    const { data, failure } = await extractReceiptData(buffer, mimeType);
    // Still a 200 — a failed read must never block manual entry — but the
    // reason travels with it so the form can say "อ่านไม่สำเร็จ" instead of
    // reporting success over an empty form.
    return NextResponse.json({ data, failure });
  } catch (err) {
    logError("POST /api/ocr failed", err);
    return NextResponse.json({ error: "อ่านข้อมูลจากใบเสร็จไม่สำเร็จ กรุณากรอกข้อมูลเอง" }, { status: 500 });
  }
}
