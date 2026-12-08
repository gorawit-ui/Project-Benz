import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getTeamByKey } from "@/lib/teams";
import { listRowsWithStatusAcrossMonths } from "@/lib/sheets";
import { logError } from "@/lib/log";

/**
 * GET /api/expenses/needs-fix — every "ต้องแก้ไข" row across all months,
 * newest month first, each with the month tab it lives in. A bill sent back
 * stays on this list until someone corrects and resubmits it.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const team = getTeamByKey(session.team?.key);
  if (!team?.sheetId) {
    return NextResponse.json({ error: "ยังไม่ได้ตั้งค่า Google Sheet ของทีมนี้" }, { status: 500 });
  }
  try {
    const items = await listRowsWithStatusAcrossMonths(session.accessToken, team.sheetId, "ต้องแก้ไข");
    return NextResponse.json({ items });
  } catch (err) {
    logError("GET /api/expenses/needs-fix failed", err);
    return NextResponse.json({ error: "โหลดรายการที่ต้องแก้ไขไม่สำเร็จ" }, { status: 500 });
  }
}
