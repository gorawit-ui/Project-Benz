import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getTeamByKey } from "@/lib/teams";
import { RowNotFoundError, StatusChangeError, updateExpenseRowStatus, type ExpenseStatus } from "@/lib/sheets";
import { isMonthTabName } from "@/lib/month";
import { logError } from "@/lib/log";
import { readJsonObject } from "@/lib/requestBody";

const VALID_STATUSES: ExpenseStatus[] = ["รอตรวจ", "ตรวจแล้ว", "นับเข้าระบบ", "ต้องแก้ไข", "ยกเลิก"];

/** POST /api/expenses/[id]/status — reviewer sets ตรวจแล้ว / ต้องแก้ไข / etc. */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session?.accessToken || !session.user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const team = getTeamByKey(session.team?.key);
  if (!team?.sheetId) {
    return NextResponse.json({ error: "ยังไม่ได้ตั้งค่า Google Sheet ของทีมนี้" }, { status: 500 });
  }

  const { id } = await params;

  const read = await readJsonObject<{ status?: string; note?: string; monthTab?: string }>(req);
  if (!read.ok) return read.response;
  const body = read.body;

  const status = body.status as ExpenseStatus | undefined;
  if (!status || !VALID_STATUSES.includes(status)) {
    return NextResponse.json({ error: "invalid status" }, { status: 400 });
  }

  if (!body.monthTab || typeof body.monthTab !== "string" || !isMonthTabName(body.monthTab)) {
    return NextResponse.json({ error: "missing monthTab" }, { status: 400 });
  }

  // Cancelling must always carry a reason (stored in the same "หมายเหตุ"
  // column every other status change already uses) — an unexplained
  // cancellation is exactly what this feature exists to prevent.
  if (status === "ยกเลิก" && !body.note?.trim()) {
    return NextResponse.json({ error: "กรุณาระบุเหตุผลที่ยกเลิกรายการ" }, { status: 400 });
  }
  // Same for sending a bill back: the reason is the only thing telling
  // whoever fixes it what to fix.
  if (status === "ต้องแก้ไข" && !body.note?.trim()) {
    return NextResponse.json({ error: "กรุณาระบุเหตุผลที่ต้องแก้ไข ในช่องหมายเหตุ" }, { status: 400 });
  }

  try {
    await updateExpenseRowStatus(session.accessToken, team.sheetId, body.monthTab, id, status, {
      reviewedBy: session.user.name ?? session.user.email ?? "",
      note: body.note ?? "",
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof StatusChangeError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    if (err instanceof RowNotFoundError) {
      return NextResponse.json({ error: err.message }, { status: 404 });
    }
    logError(`POST /api/expenses/${id}/status failed`, err);
    return NextResponse.json({ error: "อัปเดตสถานะไม่สำเร็จ" }, { status: 500 });
  }
}
