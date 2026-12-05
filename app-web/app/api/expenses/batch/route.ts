import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getTeamByKey } from "@/lib/teams";
import {
  ensureMonthTabExists,
  listExpenseRows,
  listExpenseRowsIfExists,
  PartialSaveError,
  saveNewExpenseRows,
  type ExpenseRow,
  type NewExpenseRow,
} from "@/lib/sheets";
import { findDuplicateExpense } from "@/lib/duplicateCheck";
import { isDriveFileLink } from "@/lib/sheetValues";
import { parseExpenseInput, type ExpenseFields, type ExpenseInput } from "@/lib/expenseInput";
import { MAX_BATCH_FILES } from "@/lib/batchFileLimit";
import { monthLabelForBillDate } from "@/lib/month";
import { classifyBatchFundTypes } from "@/lib/pettyCash";
import { logError } from "@/lib/log";
import { readJsonObject } from "@/lib/requestBody";

/**
 * Saving runs several sequential Sheets round-trips (an id scan, one append
 * per month tab, an id re-check); 60s is the Hobby-plan ceiling.
 */
export const maxDuration = 60;

/** A bill in this batch that looks like one already recorded (or an earlier bill in the same batch). */
export interface BatchDuplicate {
  index: number;
  matchId: string;
  label: string;
}

/**
 * POST /api/expenses/batch — saves 2–MAX_BATCH_FILES bills at once.
 *
 * Body: { items, dryRun?, confirmDuplicates? }
 *
 * Nothing is written until every bill has passed validation AND the
 * duplicate check. Previously a duplicate at bill k returned 409 after
 * bills 1..k-1 were already written, so the user saw a total failure,
 * resubmitted, and bill 1 then matched its own earlier copy — the batch
 * could never go through again.
 *
 * Duplicates are a warning, not a block (two identical toll slips on one
 * day are real): a 409 lists them, and resubmitting with
 * confirmDuplicates:true saves them with the warning recorded in the row's
 * "แจ้งเตือนรายการซ้ำ" column — the same rule as a single save.
 *
 * dryRun:true runs every check and writes nothing, so the client can find
 * out about duplicates *before* uploading the receipt files to Drive.
 *
 * Fund type follows the ฿20,000/month petty-cash rule for every bill the
 * user didn't set by hand (item.fundTypeLocked), counted across the month's
 * existing rows and the batch itself; `fundTypes` in the response says what
 * each bill was filed as.
 *
 * If a save fails part-way, the response says which rows were saved
 * (`rows`) so the client can drop exactly those and keep the rest.
 */
export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions);
  if (!session?.accessToken || !session.user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const team = getTeamByKey(session.team?.key);
  if (!team?.sheetId) return NextResponse.json({ error: "ยังไม่ได้ตั้งค่า Google Sheet ของทีมนี้" }, { status: 500 });

  const read = await readJsonObject<{ items?: (ExpenseInput & { fundTypeLocked?: boolean })[]; dryRun?: boolean; confirmDuplicates?: boolean }>(req);
  if (!read.ok) return read.response;
  const body = read.body;
  const items = body.items;
  if (!Array.isArray(items) || items.length < 2) {
    return NextResponse.json({ error: "การบันทึกแบบหลายบิลต้องมีอย่างน้อย 2 รายการ" }, { status: 400 });
  }
  if (items.length > MAX_BATCH_FILES) {
    return NextResponse.json({ error: `บันทึกได้ครั้งละไม่เกิน ${MAX_BATCH_FILES} บิล` }, { status: 400 });
  }

  const fieldsList: ExpenseFields[] = [];
  for (const [i, item] of items.entries()) {
    if (!item || typeof item !== "object") {
      return NextResponse.json({ error: `บิลที่ ${i + 1}: ข้อมูลไม่ถูกต้อง` }, { status: 400 });
    }
    const link = String(item.receiptFileLink ?? "").trim();
    if (link && !isDriveFileLink(link)) {
      return NextResponse.json({ error: `บิลที่ ${i + 1}: ลิงก์ใบเสร็จไม่ถูกต้อง` }, { status: 400 });
    }
    const parsed = parseExpenseInput(item, team.costCenter ?? "");
    if (!parsed.ok) return NextResponse.json({ error: `บิลที่ ${i + 1}: ${parsed.error}` }, { status: 400 });
    if (!body.dryRun && !String(item.receiptFileLink ?? "").trim()) {
      return NextResponse.json({ error: `บิลที่ ${i + 1}: ยังไม่มีไฟล์ใบเสร็จ` }, { status: 400 });
    }
    fieldsList.push(parsed.fields);
  }

  try {
    // Existing rows of every month this batch touches, for the duplicate check.
    const existingByMonth = new Map<string, ExpenseRow[]>();
    for (const fields of fieldsList) {
      const tabName = monthLabelForBillDate(fields.billDate);
      if (existingByMonth.has(tabName)) continue;
      // A dry run promises to write nothing, so it must not create month tabs either.
      if (body.dryRun) {
        existingByMonth.set(tabName, await listExpenseRowsIfExists(session.accessToken, team.sheetId, tabName));
      } else {
        await ensureMonthTabExists(session.accessToken, team.sheetId, tabName);
        existingByMonth.set(tabName, await listExpenseRows(session.accessToken, team.sheetId, tabName));
      }
    }

    const duplicates: BatchDuplicate[] = [];
    fieldsList.forEach((fields, index) => {
      const candidate = { supplierNameTh: fields.supplierNameTh, grandTotal: fields.grandTotal, billDate: fields.billDate };
      const existing = findDuplicateExpense(existingByMonth.get(monthLabelForBillDate(fields.billDate)) ?? [], candidate);
      if (existing) {
        duplicates.push({ index, matchId: existing.id, label: `อาจซ้ำกับ ${existing.id}` });
        return;
      }
      const earlierIndex = fieldsList.slice(0, index).findIndex((other) =>
        findDuplicateExpense([{ ...(other as ExpenseRow), status: "รอตรวจ" }], candidate)
      );
      if (earlierIndex !== -1) {
        duplicates.push({ index, matchId: "", label: `อาจซ้ำกับบิลที่ ${earlierIndex + 1} ในชุดเดียวกัน` });
      }
    });

    const fundTypes = classifyBatchFundTypes(
      [...existingByMonth.values()].flat(),
      fieldsList.map((fields, index) => ({
        billDate: fields.billDate,
        grandTotal: fields.grandTotal,
        fundType: fields.fundType,
        locked: items[index].fundTypeLocked === true,
      }))
    );
    fieldsList.forEach((fields, index) => {
      fields.fundType = fundTypes[index];
    });

    if (duplicates.length > 0 && !body.confirmDuplicates) {
      return NextResponse.json(
        { error: `พบ ${duplicates.length} บิลที่อาจซ้ำ — กรุณาตรวจสอบก่อนบันทึก`, duplicates, fundTypes },
        { status: 409 }
      );
    }
    if (body.dryRun) return NextResponse.json({ ok: true, duplicates, fundTypes });

    const recordedAt = new Date().toISOString();
    const reviewer = session.user.name ?? session.user.email ?? "";
    const toSave = fieldsList.map((fields, index) => {
      const row: NewExpenseRow = {
        ...fields,
        recordedAt,
        recordedBy: reviewer,
        status: "ตรวจแล้ว",
        receiptFileLink: String(items[index].receiptFileLink),
        receiptDocLink: "",
        duplicateWarning: duplicates.find((d) => d.index === index)?.label ?? "",
        odooId: "",
        reviewedBy: reviewer,
        reviewedAt: recordedAt,
        note: "อนุมัติอัตโนมัติจากการส่งหลายบิล",
        repaymentStatus: "ยังไม่จ่ายคืน",
      };
      return { tabName: monthLabelForBillDate(fields.billDate), row };
    });

    const rows = await saveNewExpenseRows(session.accessToken, team.sheetId, team.key.toUpperCase(), toSave);
    return NextResponse.json({ rows }, { status: 201 });
  } catch (err) {
    logError("POST /api/expenses/batch failed", err);
    if (err instanceof PartialSaveError) {
      return NextResponse.json(
        {
          error: `บันทึกได้ ${err.saved.length} จาก ${items.length} บิล ส่วนที่เหลือบันทึกไม่สำเร็จ — ลองส่งอีกครั้งเฉพาะบิลที่เหลือ`,
          rows: err.saved,
        },
        { status: 500 }
      );
    }
    return NextResponse.json({ error: "บันทึกชุดเอกสารลง Google Sheet ไม่สำเร็จ — ยังไม่มีบิลใดถูกบันทึก" }, { status: 500 });
  }
}
