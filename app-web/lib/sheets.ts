/**
 * Thin wrapper around the Google Sheets v4 API, scoped to the 26-column
 * "TDFB Expense Tracking" layout defined in docs/03-data-schema.md and built
 * by templates/sheet/build_expense_tracking_sheet.py (see its `groups`
 * variable — this file's COLUMN_HEADERS mirrors that column order exactly).
 *
 * There is no database in this phase: the Google Sheet itself IS the data
 * store, and every user acts through their own OAuth access token (no
 * shared service account).
 */
import { google, sheets_v4 } from "googleapis";
import { isMonthTabName } from "./month";
import {
  asTextCell,
  findIdsToReassign,
  formatExpenseId,
  maxIdNumber,
  readAmountCell,
  readDateCell,
  readDateTimeCell,
  rowsFromUpdatedRange,
  type IdCell,
} from "./sheetValues";

export type FundType = "เงินสดย่อย" | "เงินทดรองจ่าย";
/**
 * ประเภทเอกสาร. The first three are accounting document types; the last two
 * are evidence formats the team also submits — a toll slip and a Grab
 * screenshot are not tax documents, but they are what actually exists for
 * those expenses, and naming them lets OCR apply the right reading rules.
 */
export type DocumentType =
  | "ใบเสร็จรับเงิน"
  | "ใบกำกับภาษี"
  | "บิลเงินสด"
  | "บิลทางด่วน"
  | "สลิป Grab";
export type ExpenseStatus = "รอตรวจ" | "ตรวจแล้ว" | "นับเข้าระบบ" | "ต้องแก้ไข" | "ยกเลิก";
// Only meaningful for fundType === "เงินทดรองจ่าย" (the employee paid out of
// pocket and is owed a reimbursement) — ignored for "เงินสดย่อย" rows.
export type RepaymentStatus = "จ่ายคืนแล้ว" | "ยังไม่จ่ายคืน";

/**
 * One row of the Expense Tracking sheet, field order matches the 26 columns
 * exactly (see COLUMN_HEADERS below for the literal Thai header text).
 */
export interface ExpenseRow {
  // ระบบจัดการ (system-managed)
  id: string; // รหัสรายการ
  recordedAt: string; // วันที่บันทึกเข้าระบบ (ISO timestamp)
  recordedBy: string; // ผู้บันทึก
  status: ExpenseStatus; // สถานะ

  // ประเภทเงิน
  fundType: FundType; // ประเภทเงิน (เงินสดย่อย/เงินทดรองจ่าย)

  // เอกสาร
  documentType: DocumentType; // ประเภทเอกสาร
  documentNumber: string; // เลขที่เอกสาร
  poNumber: string; // เลขที่ PO
  billDate: string; // วันที่ในบิล (Date), YYYY-MM-DD

  // คู่ค้า
  supplierNameTh: string; // ชื่อซัพพลายเออร์ (ไทย)
  supplierNameEn: string; // ชื่อซัพพลายเออร์ (English)
  expenseDetail: string; // รายละเอียดค่าใช้จ่าย (Description)

  // บัญชี (ตาม Odoo)
  odooCategory: string; // หมวดหมู่ (ตาม Odoo)
  costCenter: string; // Cost Center
  accName: string; // Acc name

  // ยอดเงิน
  amountBeforeVat: number; // จำนวนเงินก่อน VAT
  vatAmount: number; // VAT 7%
  grandTotal: number; // ยอดรวม (Grand Total)

  // ไฟล์ / หลักฐาน
  receiptFileLink: string; // ลิงก์ไฟล์ใบเสร็จ (Drive)
  receiptDocLink: string; // ลิงก์เอกสารรับเงิน (กรณีบิลไม่สมบูรณ์)
  duplicateWarning: string; // แจ้งเตือนรายการซ้ำ

  // เชื่อมต่อ Odoo
  odooId: string; // ID Odoo / ID Express

  // ตรวจทาน
  reviewedBy: string; // ผู้ตรวจทาน
  reviewedAt: string; // วันที่ตรวจทาน
  note: string; // หมายเหตุ

  // ติดตามการจ่ายคืน (เฉพาะเงินทดรองจ่าย)
  repaymentStatus: RepaymentStatus; // สถานะจ่ายคืน
}

/** Literal Thai column headers, in exact sheet order (columns A..Z). */
export const COLUMN_HEADERS = [
  "รหัสรายการ",
  "วันที่บันทึกเข้าระบบ",
  "ผู้บันทึก",
  "สถานะ",
  "ประเภทเงิน (เงินสดย่อย/เงินทดรองจ่าย)",
  "ประเภทเอกสาร",
  "เลขที่เอกสาร",
  "เลขที่ PO",
  "วันที่ในบิล (Date)",
  "ชื่อซัพพลายเออร์ (ไทย)",
  "ชื่อซัพพลายเออร์ (English)",
  "รายละเอียดค่าใช้จ่าย (Description)",
  "หมวดหมู่ (ตาม Odoo)",
  "Cost Center",
  "Acc name",
  "จำนวนเงินก่อน VAT",
  "VAT 7%",
  "ยอดรวม (Grand Total)",
  "ลิงก์ไฟล์ใบเสร็จ (Drive)",
  "ลิงก์เอกสารรับเงิน (กรณีบิลไม่สมบูรณ์)",
  "แจ้งเตือนรายการซ้ำ",
  "ID Odoo / ID Express",
  "ผู้ตรวจทาน",
  "วันที่ตรวจทาน",
  "หมายเหตุ",
  "สถานะจ่ายคืน (เฉพาะเงินทดรองจ่าย)",
] as const;

// Matches ws.title in templates/sheet/build_expense_tracking_sheet.py. This
// is the STRUCTURAL TEMPLATE tab — every team's Google Sheet has exactly one
// tab with this literal title, containing rows 1-6 (title/instructions/group
// headers/column headers/example row) and no real data. Each calendar
// month's real expense rows live in their OWN tab (see ensureMonthTabExists
// below), duplicated from this template the first time something is written
// for that month — this constant is never used as a data tab name itself.
const TEMPLATE_TAB_NAME = "Expense Tracking";
// In the template file, rows 1-6 are title/subtitle/group headers/column
// headers/example row (see build_expense_tracking_sheet.py: group_row=4,
// header_row=5, example_row=6) — real data starts at row 7. If a production
// sheet is built differently, adjust this constant.
const HEADER_ROW = 5;
const DATA_START_ROW = 7;
// Column A..Z (26 columns).
const LAST_COLUMN_LETTER = "Z";

/**
 * A tab name quoted for an A1 range. Sheets escapes a quote inside a quoted
 * name by doubling it; without that, a tab whose name contains `'` made the
 * range of every read/write unparseable.
 */
function quoteTab(tabName: string): string {
  return `'${tabName.replace(/'/g, "''")}'`;
}

/** A link cell for a USER_ENTERED write: never let it start a formula. */
function linkCell(value: string): string {
  return /^[=+\-@]/.test(value) ? asTextCell(value) : value;
}

function columnIndexToLetter(index0: number): string {
  // 0 -> A, 25 -> Z
  return String.fromCharCode("A".charCodeAt(0) + index0);
}

/** Zero-based column index of a field, used to target single-cell updates. */
const COLUMN_INDEX = {
  id: 0,
  status: 3,
  fundType: 4,
  grandTotal: 17,
  receiptDocLink: 19,
  reviewedBy: 22,
  reviewedAt: 23,
  note: 24,
  repaymentStatus: 25,
} as const;

function sheetsClient(accessToken: string): sheets_v4.Sheets {
  const auth = new google.auth.OAuth2();
  auth.setCredentials({ access_token: accessToken });
  return google.sheets({ version: "v4", auth });
}

/**
 * Converts an ExpenseRow into the flat array of cell values (column order),
 * for a `USER_ENTERED` write: dates and amounts are left for Sheets to type
 * as real dates/numbers, while every free-text field goes through
 * asTextCell so Sheets can't reinterpret it (leading zeros stripped from a
 * document number, "=..." turned into a formula). Enum-valued fields
 * (status, fund/document type) and links are validated or generated by the
 * app and need no protection.
 */
export function rowToValues(row: ExpenseRow): (string | number)[] {
  return [
    row.id,
    row.recordedAt,
    asTextCell(row.recordedBy),
    row.status,
    row.fundType,
    row.documentType,
    asTextCell(row.documentNumber),
    asTextCell(row.poNumber),
    row.billDate,
    asTextCell(row.supplierNameTh),
    asTextCell(row.supplierNameEn),
    asTextCell(row.expenseDetail),
    asTextCell(row.odooCategory),
    asTextCell(row.costCenter),
    asTextCell(row.accName),
    row.amountBeforeVat,
    row.vatAmount,
    row.grandTotal,
    linkCell(row.receiptFileLink),
    linkCell(row.receiptDocLink),
    asTextCell(row.duplicateWarning),
    asTextCell(row.odooId),
    asTextCell(row.reviewedBy),
    row.reviewedAt,
    asTextCell(row.note),
    row.repaymentStatus,
  ];
}

function toStr(value: unknown): string {
  return value === undefined || value === null ? "" : String(value);
}

// Older rows (written before this column existed) have no cell here at all —
// treat anything other than the literal "จ่ายคืนแล้ว" as still outstanding,
// which is the correct default (nothing has been marked repaid yet).
function toRepaymentStatus(value: unknown): RepaymentStatus {
  return toStr(value) === "จ่ายคืนแล้ว" ? "จ่ายคืนแล้ว" : "ยังไม่จ่ายคืน";
}

/**
 * Parses one raw sheet row back into an ExpenseRow. Expects the row as read
 * by listExpenseRows (unformatted): amounts arrive as numbers and dates as
 * serials, so neither depends on how someone has formatted the column.
 * Formatted strings (older callers, text-typed cells) still parse.
 */
export function valuesToRow(values: unknown[]): ExpenseRow {
  return {
    id: toStr(values[0]),
    recordedAt: readDateTimeCell(values[1]),
    recordedBy: toStr(values[2]),
    status: toStr(values[3]) as ExpenseStatus,
    fundType: toStr(values[4]) as FundType,
    documentType: toStr(values[5]) as DocumentType,
    documentNumber: toStr(values[6]),
    poNumber: toStr(values[7]),
    billDate: readDateCell(values[8]),
    supplierNameTh: toStr(values[9]),
    supplierNameEn: toStr(values[10]),
    expenseDetail: toStr(values[11]),
    odooCategory: toStr(values[12]),
    costCenter: toStr(values[13]),
    accName: toStr(values[14]),
    amountBeforeVat: readAmountCell(values[15]),
    vatAmount: readAmountCell(values[16]),
    grandTotal: readAmountCell(values[17]),
    receiptFileLink: toStr(values[18]),
    receiptDocLink: toStr(values[19]),
    duplicateWarning: toStr(values[20]),
    odooId: toStr(values[21]),
    reviewedBy: toStr(values[22]),
    reviewedAt: readDateTimeCell(values[23]),
    note: toStr(values[24]),
    repaymentStatus: toRepaymentStatus(values[25]),
  };
}

/**
 * Every "รหัสรายการ" cell across all month tabs, in one batched read. Each
 * team has its own spreadsheet, so ids only need to be unique within it.
 * (One batchGet instead of one read per tab: a 20-bill batch used to spend
 * 20 x tabs reads on id scans alone, against a 60-reads/minute user quota.)
 */
async function readAllIdCells(sheets: sheets_v4.Sheets, sheetId: string): Promise<IdCell[]> {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId: sheetId,
    fields: "sheets.properties(title)",
  });
  const tabNames = (meta.data.sheets ?? [])
    .map((s) => s.properties?.title)
    .filter((title): title is string => !!title && isMonthTabName(title));
  if (tabNames.length === 0) return [];

  const idColumnLetter = columnIndexToLetter(COLUMN_INDEX.id);
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: sheetId,
    ranges: tabNames.map((tab) => `${quoteTab(tab)}!${idColumnLetter}${DATA_START_ROW}:${idColumnLetter}`),
  });

  const cells: IdCell[] = [];
  (res.data.valueRanges ?? []).forEach((range, i) => {
    (range.values ?? []).forEach((r, offset) => {
      const id = r?.[0];
      if (typeof id === "string" && id) cells.push({ tab: tabNames[i], row: DATA_START_ROW + offset, id });
    });
  });
  return cells;
}

/**
 * Writes the "สถานะจ่ายคืน" header into `tabName`'s header row if that cell
 * is still blank. Exists so tabs created before this column was added (the
 * template tab, and every month tab duplicated from it before today) pick up
 * the header the first time they're touched, without a manual migration —
 * the app never requires the header cell to be present to read/write the
 * data column itself (Sheets allows writing to any cell), this only keeps
 * the header label visible to humans opening the sheet directly.
 */
async function ensureRepaymentStatusHeader(
  sheets: sheets_v4.Sheets,
  sheetId: string,
  tabName: string
): Promise<void> {
  const letter = columnIndexToLetter(COLUMN_INDEX.repaymentStatus);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!${letter}${HEADER_ROW}`,
  });
  const current = res.data.values?.[0]?.[0];
  if (current) return;

  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!${letter}${HEADER_ROW}`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [[COLUMN_HEADERS[COLUMN_INDEX.repaymentStatus]]] },
  });
}

/**
 * Ensures a tab titled exactly `monthTabName` exists in the spreadsheet,
 * creating it (as a duplicate of the TEMPLATE_TAB_NAME tab) if it doesn't
 * yet. No-op if the tab already exists. This is how each calendar month
 * gets its own tab, mirroring lib/drive.ts's per-month Drive folder — the
 * duplicated tab carries over rows 1-6 (title/instructions/headers/example)
 * from the template, which is fine since DATA_START_ROW = 7 means the
 * example row is never read as real data.
 */
export async function ensureMonthTabExists(
  accessToken: string,
  sheetId: string,
  monthTabName: string
): Promise<void> {
  const sheets = sheetsClient(accessToken);
  const meta = await sheets.spreadsheets.get({
    spreadsheetId: sheetId,
    fields: "sheets.properties(sheetId,title,index)",
  });
  const allSheets = meta.data.sheets ?? [];

  if (allSheets.some((s) => s.properties?.title === TEMPLATE_TAB_NAME)) {
    // Heal the template tab too, so every month tab duplicated from here on
    // already carries the header — cheap (a single-cell read) and idempotent.
    await ensureRepaymentStatusHeader(sheets, sheetId, TEMPLATE_TAB_NAME);
  }

  const alreadyExists = allSheets.some((s) => s.properties?.title === monthTabName);
  if (alreadyExists) {
    await ensureRepaymentStatusHeader(sheets, sheetId, monthTabName);
    return;
  }

  const template = allSheets.find((s) => s.properties?.title === TEMPLATE_TAB_NAME);
  const templateSheetId = template?.properties?.sheetId;
  if (templateSheetId === undefined || templateSheetId === null) {
    throw new Error('ไม่พบแท็บต้นแบบ "Expense Tracking" ในไฟล์ Google Sheet — สร้างแท็บเดือนใหม่ไม่ได้');
  }

  try {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: sheetId,
      requestBody: {
        requests: [
          {
            duplicateSheet: {
              sourceSheetId: templateSheetId,
              insertSheetIndex: allSheets.length,
              newSheetName: monthTabName,
            },
          },
        ],
      },
    });
  } catch (err) {
    // Two saves on the first day of a month both see the tab missing and
    // both try to create it; the loser gets "already exists". The tab it
    // wanted is there either way, so that is success, not a failed save.
    if (/already exists/i.test(err instanceof Error ? err.message : String(err))) return;
    throw err;
  }
}

/**
 * Lists every per-month data tab name in the spreadsheet, sorted
 * most-recent-first. Matches tabs by the "<YYYY>-<MM> <name>" label pattern
 * (see lib/month.ts's isMonthTabName) rather than merely excluding
 * TEMPLATE_TAB_NAME — a spreadsheet can carry other non-data tabs (e.g. a
 * "คำอธิบาย" legend tab explaining the columns) that must never be treated
 * as a selectable month or read as if it held expense rows. String-sort
 * descending works correctly on the matched titles because the label's
 * "<YYYY>-<MM>" prefix is fixed-width and zero-padded.
 */
export async function listMonthTabNames(accessToken: string, sheetId: string): Promise<string[]> {
  const sheets = sheetsClient(accessToken);
  const meta = await sheets.spreadsheets.get({
    spreadsheetId: sheetId,
    fields: "sheets.properties(sheetId,title,index)",
  });
  const allSheets = meta.data.sheets ?? [];
  return allSheets
    .map((s) => s.properties?.title)
    .filter((title): title is string => !!title && isMonthTabName(title))
    .sort((a, b) => b.localeCompare(a));
}

/** An expense row to be saved, before it has a "รหัสรายการ". */
export type NewExpenseRow = Omit<ExpenseRow, "id">;

/**
 * Thrown when a multi-tab save fails part-way: `saved` were written (and
 * keep their ids), the rest were not. Lets the batch route tell the user
 * exactly which bills made it instead of reporting the whole set as failed.
 */
export class PartialSaveError extends Error {
  constructor(
    readonly saved: ExpenseRow[],
    readonly failure: unknown
  ) {
    super(`saved ${saved.length} rows before failing`);
  }
}

/**
 * Saves new expense rows and returns them with their final ids, in the
 * order given. Rows for the same month tab are written in one request.
 *
 * Two things here exist because concurrent saves were silently losing data:
 *
 *  - Placement: rows are written with `values.append` + INSERT_ROWS, so
 *    Sheets itself finds the end of the table and *inserts* new rows there
 *    as one server-side step. The old "count filled rows, then write to row
 *    7+N" took two requests, and two people saving at the same moment both
 *    wrote to the same row — the later one replaced the earlier, and both
 *    saw success. The append range starts at DATA_START_ROW, so it can never
 *    land on the header/example rows above.
 *  - Ids: allocated as highest-existing + 1 (one batched read), which
 *    concurrent saves can both pick. After writing, ids are re-read and any
 *    of ours also held by an earlier row is reassigned (findIdsToReassign),
 *    repeating a few times in case a reassignment collides again.
 *
 * Month tabs must already exist (ensureMonthTabExists).
 */
export async function saveNewExpenseRows(
  accessToken: string,
  sheetId: string,
  idPrefix: string,
  items: { tabName: string; row: NewExpenseRow }[]
): Promise<ExpenseRow[]> {
  const sheets = sheetsClient(accessToken);
  const before = await readAllIdCells(sheets, sheetId);
  const firstNumber = maxIdNumber(before.map((c) => c.id), idPrefix) + 1;

  const saved: ExpenseRow[] = items.map((item, i) => ({ id: formatExpenseId(idPrefix, firstNumber + i), ...item.row }));
  const written: (IdCell & { index: number })[] = [];
  const savedSoFar = () => written.map((w) => saved[w.index]);

  const tabOrder: string[] = [];
  for (const item of items) if (!tabOrder.includes(item.tabName)) tabOrder.push(item.tabName);

  for (const tabName of tabOrder) {
    const indexes = items.flatMap((item, i) => (item.tabName === tabName ? [i] : []));
    try {
      const res = await sheets.spreadsheets.values.append({
        spreadsheetId: sheetId,
        range: `${quoteTab(tabName)}!A${DATA_START_ROW}:${LAST_COLUMN_LETTER}`,
        valueInputOption: "USER_ENTERED",
        insertDataOption: "INSERT_ROWS",
        requestBody: { values: indexes.map((i) => rowToValues(saved[i])) },
      });
      const rowNumbers = rowsFromUpdatedRange(res.data.updates?.updatedRange ?? "");
      indexes.forEach((index, k) => written.push({ tab: tabName, row: rowNumbers[k], id: saved[index].id, index }));
    } catch (err) {
      if (written.length === 0) throw err;
      throw new PartialSaveError(savedSoFar(), err);
    }
  }

  try {
    for (let round = 0; round < 3; round++) {
      const cells = await readAllIdCells(sheets, sheetId);
      const losers = findIdsToReassign(cells, written);
      if (losers.length === 0) break;

      let next = maxIdNumber(cells.map((c) => c.id), idPrefix) + 1;
      const idLetter = columnIndexToLetter(COLUMN_INDEX.id);
      const data: sheets_v4.Schema$ValueRange[] = [];
      for (const loser of losers) {
        const entry = written.find((w) => w.tab === loser.tab && w.row === loser.row)!;
        const id = formatExpenseId(idPrefix, next++);
        entry.id = id;
        saved[entry.index] = { ...saved[entry.index], id };
        data.push({ range: `${quoteTab(entry.tab)}!${idLetter}${entry.row}`, values: [[id]] });
      }
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: sheetId,
        requestBody: { valueInputOption: "RAW", data },
      });
    }
  } catch (err) {
    // The rows are written; only the collision re-check failed. Report them
    // as saved — failing here would invite a resubmit that duplicates them.
    console.error("saveNewExpenseRows: id re-check failed", err);
  }

  return saved;
}

/** A status change the row's current state doesn't allow — a 4xx, not a server fault. */
export class StatusChangeError extends Error {}

/** No row with that รหัสรายการ in that month tab — a 404, not a server fault. */
export class RowNotFoundError extends Error {}

/**
 * Like listExpenseRows, but a month with no tab yet simply has no rows.
 * For reads and checks that must not create tabs (GET, dry runs, petty-cash
 * status) — creating one per request let any URL leave junk tabs behind.
 */
export async function listExpenseRowsIfExists(
  accessToken: string,
  sheetId: string,
  tabName: string
): Promise<ExpenseRow[]> {
  const sheets = sheetsClient(accessToken);
  const meta = await sheets.spreadsheets.get({ spreadsheetId: sheetId, fields: "sheets.properties(title)" });
  const exists = (meta.data.sheets ?? []).some((sheet) => sheet.properties?.title === tabName);
  return exists ? listExpenseRows(accessToken, sheetId, tabName) : [];
}

/**
 * Every row with `status` across all month tabs, with the tab it lives in —
 * one batched read. Used for the "ต้องแก้ไข" list: a bill sent back last
 * month still needs fixing this month, so a per-month view would hide it.
 */
export async function listRowsWithStatusAcrossMonths(
  accessToken: string,
  sheetId: string,
  status: ExpenseStatus
): Promise<{ monthTab: string; row: ExpenseRow }[]> {
  const sheets = sheetsClient(accessToken);
  const tabNames = await listMonthTabNames(accessToken, sheetId);
  if (tabNames.length === 0) return [];
  const res = await sheets.spreadsheets.values.batchGet({
    spreadsheetId: sheetId,
    ranges: tabNames.map((tab) => `${quoteTab(tab)}!A${DATA_START_ROW}:${LAST_COLUMN_LETTER}`),
    valueRenderOption: "UNFORMATTED_VALUE",
    dateTimeRenderOption: "SERIAL_NUMBER",
  });
  const result: { monthTab: string; row: ExpenseRow }[] = [];
  (res.data.valueRanges ?? []).forEach((range, i) => {
    for (const values of range.values ?? []) {
      if (!values?.[COLUMN_INDEX.id]) continue;
      const row = valuesToRow(values);
      if (row.status === status) result.push({ monthTab: tabNames[i], row });
    }
  });
  return result;
}

/** The user-editable columns, E (ประเภทเงิน) through R (ยอดรวม) — contiguous in the sheet. */
export type EditableExpenseFields = Pick<
  ExpenseRow,
  | "fundType"
  | "documentType"
  | "documentNumber"
  | "poNumber"
  | "billDate"
  | "supplierNameTh"
  | "supplierNameEn"
  | "expenseDetail"
  | "odooCategory"
  | "costCenter"
  | "accName"
  | "amountBeforeVat"
  | "vatAmount"
  | "grandTotal"
>;

/**
 * Saves a corrected "ต้องแก้ไข" row and sends it back for review: rewrites
 * columns E..R, sets the status to รอตรวจ, clears the previous reviewer, and
 * records the edit in หมายเหตุ (keeping the reason it was sent back).
 *
 * Only a ต้องแก้ไข row can be edited this way — an approved or counted row
 * changing underneath accounting is exactly what review exists to prevent.
 */
export async function resubmitCorrectedRow(
  accessToken: string,
  sheetId: string,
  tabName: string,
  rowId: string,
  fields: EditableExpenseFields,
  editedBy: string
): Promise<void> {
  const sheets = sheetsClient(accessToken);
  const rowNumber = await findRowNumberById(sheets, sheetId, tabName, rowId);
  if (rowNumber === null) throw new RowNotFoundError(`ไม่พบรายการที่รหัส "${rowId}" ในชีท`);

  const current = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!A${rowNumber}:${LAST_COLUMN_LETTER}${rowNumber}`,
    valueRenderOption: "UNFORMATTED_VALUE",
    dateTimeRenderOption: "SERIAL_NUMBER",
  });
  const existing = valuesToRow(current.data.values?.[0] ?? []);
  if (existing.status !== "ต้องแก้ไข") {
    throw new StatusChangeError(`รายการนี้สถานะ “${existing.status}” แล้ว — แก้ไขได้เฉพาะรายการที่ต้องแก้ไข`);
  }

  const merged: ExpenseRow = { ...existing, ...fields };
  const values = rowToValues(merged);
  const firstLetter = columnIndexToLetter(COLUMN_INDEX.fundType);
  const lastLetter = columnIndexToLetter(COLUMN_INDEX.grandTotal);
  const statusLetter = columnIndexToLetter(COLUMN_INDEX.status);
  const reviewedByLetter = columnIndexToLetter(COLUMN_INDEX.reviewedBy);
  const noteLetter = columnIndexToLetter(COLUMN_INDEX.note);
  const reason = existing.note ? ` (เหตุผลที่ส่งกลับ: ${existing.note})` : "";

  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      valueInputOption: "USER_ENTERED",
      data: [
        {
          range: `${quoteTab(tabName)}!${firstLetter}${rowNumber}:${lastLetter}${rowNumber}`,
          values: [values.slice(COLUMN_INDEX.fundType, COLUMN_INDEX.grandTotal + 1)],
        },
        { range: `${quoteTab(tabName)}!${statusLetter}${rowNumber}`, values: [["รอตรวจ"]] },
        { range: `${quoteTab(tabName)}!${reviewedByLetter}${rowNumber}:${noteLetter}${rowNumber}`, values: [["", "", asTextCell(`แก้ไขแล้วโดย ${editedBy}${reason}`)]] },
      ],
    },
  });
}

/** Reads every expense row currently in the given month tab. */
export async function listExpenseRows(
  accessToken: string,
  sheetId: string,
  tabName: string
): Promise<ExpenseRow[]> {
  const sheets = sheetsClient(accessToken);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!A${DATA_START_ROW}:${LAST_COLUMN_LETTER}`,
    // Raw numbers and date serials, not the displayed text — see valuesToRow.
    valueRenderOption: "UNFORMATTED_VALUE",
    dateTimeRenderOption: "SERIAL_NUMBER",
  });

  const rows = res.data.values ?? [];
  return rows
    .filter((r) => r && r[COLUMN_INDEX.id]) // skip blank rows
    .map((r) => valuesToRow(r));
}

/**
 * Finds the sheet row number (1-based, matching the Sheets API) whose
 * "รหัสรายการ" cell equals rowId. Returns null when not found.
 */
async function findRowNumberById(
  sheets: sheets_v4.Sheets,
  sheetId: string,
  tabName: string,
  rowId: string
): Promise<number | null> {
  const idColumnLetter = columnIndexToLetter(COLUMN_INDEX.id);
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!${idColumnLetter}${DATA_START_ROW}:${idColumnLetter}`,
  });
  const ids = res.data.values ?? [];
  const offset = ids.findIndex((r) => r && r[0] === rowId);
  if (offset === -1) return null;
  return DATA_START_ROW + offset;
}

/**
 * Updates a row's status (and optionally reviewer/date/note), matched by
 * "รหัสรายการ" (rowId) rather than by array position, since sheet rows can
 * be reordered/filtered by users. `tabName` identifies which month tab the
 * row lives in.
 */
export async function updateExpenseRowStatus(
  accessToken: string,
  sheetId: string,
  tabName: string,
  rowId: string,
  status: ExpenseStatus,
  reviewer?: { reviewedBy?: string; note?: string }
): Promise<void> {
  const sheets = sheetsClient(accessToken);
  const statusLetter = columnIndexToLetter(COLUMN_INDEX.status);
  // Read id..status together: one request finds the row AND its current
  // status (bulk approve sends one of these per row, against a per-minute
  // read quota).
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!A${DATA_START_ROW}:${statusLetter}`,
  });
  const offset = (res.data.values ?? []).findIndex((r) => r && r[COLUMN_INDEX.id] === rowId);
  if (offset === -1) {
    throw new RowNotFoundError(`ไม่พบรายการที่รหัส "${rowId}" ในชีท`);
  }
  const rowNumber = DATA_START_ROW + offset;

  // A cancelled row is final: it no longer counts toward petty cash or
  // duplicates, and quietly approving it again would bring it back without
  // anyone re-entering it. Re-enter the bill instead.
  if (res.data.values?.[offset]?.[COLUMN_INDEX.status] === "ยกเลิก") {
    throw new StatusChangeError("รายการนี้ถูกยกเลิกไปแล้ว เปลี่ยนสถานะไม่ได้ — ถ้าต้องใช้ ให้บันทึกบิลใหม่");
  }
  const reviewedByLetter = columnIndexToLetter(COLUMN_INDEX.reviewedBy);
  const reviewedAtLetter = columnIndexToLetter(COLUMN_INDEX.reviewedAt);
  const noteLetter = columnIndexToLetter(COLUMN_INDEX.note);

  const data: sheets_v4.Schema$ValueRange[] = [
    {
      range: `${quoteTab(tabName)}!${statusLetter}${rowNumber}`,
      values: [[status]],
    },
    {
      range: `${quoteTab(tabName)}!${reviewedByLetter}${rowNumber}:${reviewedAtLetter}${rowNumber}`,
      values: [[asTextCell(reviewer?.reviewedBy ?? ""), new Date().toISOString()]],
    },
  ];
  if (reviewer?.note) {
    data.push({
      range: `${quoteTab(tabName)}!${noteLetter}${rowNumber}`,
      values: [[asTextCell(reviewer.note)]],
    });
  }

  await sheets.spreadsheets.values.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      valueInputOption: "USER_ENTERED",
      data,
    },
  });
}

/**
 * Writes a Drive link into a row's "ลิงก์เอกสารรับเงิน" column, matched by
 * "รหัสรายการ" (same find-by-id pattern as updateExpenseRowStatus). Used
 * when a generated เอกสารรับเงิน PDF is linked back to the expense row it
 * was created for. `tabName` identifies which month tab the row lives in.
 */
export async function updateExpenseRowReceiptDocLink(
  accessToken: string,
  sheetId: string,
  tabName: string,
  rowId: string,
  link: string
): Promise<void> {
  const sheets = sheetsClient(accessToken);
  const rowNumber = await findRowNumberById(sheets, sheetId, tabName, rowId);
  if (rowNumber === null) {
    throw new RowNotFoundError(`ไม่พบรายการที่รหัส "${rowId}" ในชีท`);
  }

  const linkLetter = columnIndexToLetter(COLUMN_INDEX.receiptDocLink);
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!${linkLetter}${rowNumber}`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [[link]] },
  });
}

/**
 * Marks a "เงินทดรองจ่าย" row as repaid (or not), matched by "รหัสรายการ"
 * (same find-by-id pattern as updateExpenseRowStatus). `tabName` identifies
 * which month tab the row lives in.
 */
export async function updateExpenseRowRepaymentStatus(
  accessToken: string,
  sheetId: string,
  tabName: string,
  rowId: string,
  repaymentStatus: RepaymentStatus
): Promise<void> {
  const sheets = sheetsClient(accessToken);
  const rowNumber = await findRowNumberById(sheets, sheetId, tabName, rowId);
  if (rowNumber === null) {
    throw new RowNotFoundError(`ไม่พบรายการที่รหัส "${rowId}" ในชีท`);
  }

  await ensureRepaymentStatusHeader(sheets, sheetId, tabName);

  const letter = columnIndexToLetter(COLUMN_INDEX.repaymentStatus);
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `${quoteTab(tabName)}!${letter}${rowNumber}`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [[repaymentStatus]] },
  });
}

/**
 * A flat key -> Drive folder ID lookup, stored as plain rows in a dedicated
 * sheet tab. This exists to work around the app's `drive.file` OAuth scope:
 * that scope only lets a signed-in user's session see/query Drive files and
 * folders it itself created (or the user explicitly opened with it) — a
 * folder one teammate's session created is INVISIBLE to another teammate's
 * session under the same scope, even though both are members of the same
 * team and share the same Drive root folder. The net effect, before this
 * registry existed, was every team member's first upload of the month (or
 * first bug-report screenshot, etc.) silently creating its OWN duplicate
 * folder, since each session's "does this folder already exist?" query came
 * back empty.
 *
 * The Sheets API's `spreadsheets` scope has no such per-session isolation —
 * any user who has been granted access to the spreadsheet can read/write
 * any of its cells, regardless of who created the spreadsheet or wrote to
 * it previously. So the FIRST session that resolves a given folder key
 * creates the Drive folder as before and records its ID here; every
 * subsequent session (any teammate, any month) just reads the ID straight
 * from this tab and skips the Drive-side folder search entirely — no
 * scope-limited query involved, so no more duplicate folders.
 */
const DRIVE_FOLDER_REGISTRY_TAB = "_DriveFolders";

async function ensureDriveFolderRegistryTab(sheets: sheets_v4.Sheets, sheetId: string): Promise<void> {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId: sheetId,
    fields: "sheets.properties(title)",
  });
  const exists = (meta.data.sheets ?? []).some((s) => s.properties?.title === DRIVE_FOLDER_REGISTRY_TAB);
  if (exists) return;

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId: sheetId,
    requestBody: {
      requests: [{ addSheet: { properties: { title: DRIVE_FOLDER_REGISTRY_TAB, hidden: true } } }],
    },
  });
  await sheets.spreadsheets.values.update({
    spreadsheetId: sheetId,
    range: `${quoteTab(DRIVE_FOLDER_REGISTRY_TAB)}!A1:B1`,
    valueInputOption: "RAW",
    requestBody: { values: [["folderKey", "driveFolderId"]] },
  });
}

/** Looks up a previously-registered Drive folder ID for `folderKey`. Returns null if never registered. */
export async function getDriveFolderId(
  accessToken: string,
  sheetId: string,
  folderKey: string
): Promise<string | null> {
  const sheets = sheetsClient(accessToken);
  await ensureDriveFolderRegistryTab(sheets, sheetId);

  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: sheetId,
    range: `${quoteTab(DRIVE_FOLDER_REGISTRY_TAB)}!A2:B`,
  });
  const rows = res.data.values ?? [];
  const match = rows.find((r) => r && r[0] === folderKey);
  return match?.[1] ? String(match[1]) : null;
}

/** Registers `folderId` as the Drive folder for `folderKey`, so every other session reuses it. */
export async function setDriveFolderId(
  accessToken: string,
  sheetId: string,
  folderKey: string,
  folderId: string
): Promise<void> {
  const sheets = sheetsClient(accessToken);
  await ensureDriveFolderRegistryTab(sheets, sheetId);

  await sheets.spreadsheets.values.append({
    spreadsheetId: sheetId,
    range: `${quoteTab(DRIVE_FOLDER_REGISTRY_TAB)}!A:B`,
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [[folderKey, folderId]] },
  });
}
