import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getTeamByKey } from "@/lib/teams";
import { ensureMonthTabExists, listExpenseRows, saveNewExpenseRows, type NewExpenseRow } from "@/lib/sheets";
import { isMonthTabName, monthLabelForBillDate } from "@/lib/month";
import { parseExpenseInput, type ExpenseInput } from "@/lib/expenseInput";

/** One save is several sequential Sheets round-trips; don't let the 10s default cut it off. */
export const maxDuration = 60;

/**
 * GET /api/expenses?month=<tabName>|?billDate=YYYY-MM-DD — lists every row
 * of one month's tab in the caller's own team's sheet (used by the
 * review/dashboard pages). Resolves the target tab as: the literal `month`
 * tab name if given, else the month containing `billDate` if given, else
 * today's month. Returns the resolved tab name too, as `month`, so the
 * client knows what it just loaded.
 */
export async function GET(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const team = getTeamByKey(session.team?.key);
  if (!team?.sheetId) {
    return NextResponse.json({ error: "ยังไม่ได้ตั้งค่า Google Sheet ของทีมนี้" }, { status: 500 });
  }

  const monthParam = req.nextUrl.searchParams.get("month");
  const billDateParam = req.nextUrl.searchParams.get("billDate");
  const tabName =
    monthParam && monthParam.trim()
      ? monthParam.trim()
      : monthLabelForBillDate(billDateParam?.trim() || undefined);
  // A read must never create a junk tab from an arbitrary ?month= value.
  if (!isMonthTabName(tabName)) {
    return NextResponse.json({ error: "invalid month" }, { status: 400 });
  }

  try {
    await ensureMonthTabExists(session.accessToken, team.sheetId, tabName);
    const rows = await listExpenseRows(session.accessToken, team.sheetId, tabName);
    return NextResponse.json({ rows, month: tabName });
  } catch (err) {
    console.error("GET /api/expenses failed", err);
    return NextResponse.json({ error: "อ่านข้อมูลจาก Google Sheet ไม่สำเร็จ" }, { status: 500 });
  }
}

/** POST /api/expenses — validates and appends one manual-entry expense row. */
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.accessToken || !session.user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const team = getTeamByKey(session.team?.key);
  if (!team?.sheetId) {
    return NextResponse.json({ error: "ยังไม่ได้ตั้งค่า Google Sheet ของทีมนี้" }, { status: 500 });
  }

  let body: ExpenseInput;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400 });
  }

  const parsed = parseExpenseInput(body, team.costCenter ?? "");
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }

  const row: NewExpenseRow = {
    ...parsed.fields,
    recordedAt: new Date().toISOString(),
    recordedBy: session.user.name ?? session.user.email ?? "unknown",
    status: "รอตรวจ",
    receiptFileLink: body.receiptFileLink ? String(body.receiptFileLink) : "",
    receiptDocLink: "",
    // Populated client-side by ExpenseForm's pre-submit duplicate check
    // (lib/duplicateCheck.ts) — empty when no match was found or confirmed.
    duplicateWarning: body.duplicateWarning ? String(body.duplicateWarning) : "",
    odooId: "",
    reviewedBy: "",
    reviewedAt: "",
    note: "",
    repaymentStatus: "ยังไม่จ่ายคืน",
  };

  try {
    // A late entry for a prior month must file into THAT month's own tab,
    // not today's — resolve the target tab from the (normalised) bill date.
    const tabName = monthLabelForBillDate(row.billDate);
    await ensureMonthTabExists(session.accessToken, team.sheetId, tabName);
    const [saved] = await saveNewExpenseRows(session.accessToken, team.sheetId, team.key.toUpperCase(), [
      { tabName, row },
    ]);
    return NextResponse.json({ row: saved }, { status: 201 });
  } catch (err) {
    console.error("POST /api/expenses failed", err);
    return NextResponse.json({ error: "บันทึกรายการลง Google Sheet ไม่สำเร็จ" }, { status: 500 });
  }
}
