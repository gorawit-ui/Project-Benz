import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getTeamByKey } from "@/lib/teams";
import { resubmitCorrectedRow, RowNotFoundError, StatusChangeError } from "@/lib/sheets";
import { isMonthTabName, monthLabelForBillDate } from "@/lib/month";
import { parseExpenseInput, type ExpenseInput } from "@/lib/expenseInput";
import { logError } from "@/lib/log";
import { readJsonObject } from "@/lib/requestBody";

export const maxDuration = 60;

/**
 * PATCH /api/expenses/[id] — saves the corrections to a "ต้องแก้ไข" row and
 * sends it back to รอตรวจ (see lib/sheets.ts resubmitCorrectedRow).
 *
 * Body: { monthTab, fields }. The bill date must stay in the same month:
 * each month is its own tab, so moving a row between tabs would be a delete
 * plus a re-insert. A bill that really belongs to another month is cancelled
 * and entered again instead.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions);
  if (!session?.accessToken || !session.user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const team = getTeamByKey(session.team?.key);
  if (!team?.sheetId) {
    return NextResponse.json({ error: "ยังไม่ได้ตั้งค่า Google Sheet ของทีมนี้" }, { status: 500 });
  }

  const { id } = await params;
  const read = await readJsonObject<{ monthTab?: string; fields?: ExpenseInput }>(req);
  if (!read.ok) return read.response;
  const body = read.body;
  if (!body.monthTab || !isMonthTabName(body.monthTab) || !body.fields) {
    return NextResponse.json({ error: "missing monthTab or fields" }, { status: 400 });
  }

  const parsed = parseExpenseInput(body.fields, team.costCenter ?? "");
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  if (monthLabelForBillDate(parsed.fields.billDate) !== body.monthTab) {
    return NextResponse.json(
      {
        error: `วันที่ในบิลต้องอยู่ในเดือนเดิม (${body.monthTab}) — ถ้าบิลนี้เป็นของเดือนอื่น ให้ยกเลิกรายการนี้แล้วบันทึกใหม่`,
      },
      { status: 400 }
    );
  }

  try {
    await resubmitCorrectedRow(
      session.accessToken,
      team.sheetId,
      body.monthTab,
      id,
      parsed.fields,
      session.user.name ?? session.user.email ?? ""
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof StatusChangeError) return NextResponse.json({ error: err.message }, { status: 409 });
    if (err instanceof RowNotFoundError) return NextResponse.json({ error: err.message }, { status: 404 });
    logError(`PATCH /api/expenses/${id} failed`, err);
    return NextResponse.json({ error: "บันทึกการแก้ไขไม่สำเร็จ" }, { status: 500 });
  }
}
