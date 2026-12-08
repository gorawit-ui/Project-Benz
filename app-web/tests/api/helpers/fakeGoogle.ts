/**
 * In-memory fake of the slice of the Google Sheets v4 API the app uses, for
 * the API-route integration tests. Same idea as
 * lib/__tests__/saveNewExpenseRows.test.ts, grown into a whole spreadsheet:
 *
 *  - tabs with a numeric sheetId, title and A1-addressed cells;
 *  - spreadsheets.get / batchUpdate (duplicateSheet, addSheet, deleteDimension);
 *  - values.get / update / append / batchGet / batchUpdate.
 *
 * It mimics the Sheets behaviours the app relies on:
 *  - USER_ENTERED: a leading apostrophe pins text (and is not stored), a
 *    "YYYY-MM-DD" string becomes a date serial, a numeric string becomes a
 *    number (so "000123" without the apostrophe would lose its zeros), and
 *    "=…" is flagged as a formula (see isFormula);
 *  - RAW: stored verbatim;
 *  - reads drop trailing empty cells/rows, omit `values` when empty, and
 *    honour valueRenderOption UNFORMATTED_VALUE (numbers/serials) vs the
 *    default formatted strings;
 *  - an unknown tab in a range throws like the real API ("Unable to parse range").
 *
 * Use with:  vi.mock("googleapis", async () => (await import("./helpers/fakeGoogle")).googleapisMock);
 */

// Copied from lib/sheets.ts COLUMN_HEADERS rather than imported: lib/sheets
// imports googleapis, which is this very module when mocked.
const COLUMN_HEADERS = [
  "รหัสรายการ", "วันที่บันทึกเข้าระบบ", "ผู้บันทึก", "สถานะ", "ประเภทเงิน (เงินสดย่อย/เงินทดรองจ่าย)",
  "ประเภทเอกสาร", "เลขที่เอกสาร", "เลขที่ PO", "วันที่ในบิล (Date)", "ชื่อซัพพลายเออร์ (ไทย)",
  "ชื่อซัพพลายเออร์ (English)", "รายละเอียดค่าใช้จ่าย (Description)", "หมวดหมู่ (ตาม Odoo)", "Cost Center",
  "Acc name", "จำนวนเงินก่อน VAT", "VAT 7%", "ยอดรวม (Grand Total)", "ลิงก์ไฟล์ใบเสร็จ (Drive)",
  "ลิงก์เอกสารรับเงิน (กรณีบิลไม่สมบูรณ์)", "แจ้งเตือนรายการซ้ำ", "ID Odoo / ID Express", "ผู้ตรวจทาน",
  "วันที่ตรวจทาน", "หมายเหตุ", "สถานะจ่ายคืน (เฉพาะเงินทดรองจ่าย)",
];

export type CellValue = string | number;
interface Cell {
  v: CellValue;
  date?: boolean;
  /** USER_ENTERED text starting with "=" — Sheets would evaluate it as a formula. */
  formula?: boolean;
}
interface Tab {
  sheetId: number;
  title: string;
  hidden?: boolean;
  /** cells[row - 1][col0] */
  cells: (Cell | undefined)[][];
}

export interface Call {
  op: string;
  args: Record<string, unknown>;
}

export const TEMPLATE_TAB = "Expense Tracking";
export const DATA_START_ROW = 7;

const state = {
  tabs: [] as Tab[],
  nextSheetId: 100,
  calls: [] as Call[],
  failures: [] as ((op: string, args: Record<string, unknown>) => boolean)[],
};

// ---------------------------------------------------------------- helpers

const SERIAL_EPOCH_MS = Date.UTC(1899, 11, 30);
const MS_PER_DAY = 86_400_000;

export function isoToSerial(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - SERIAL_EPOCH_MS) / MS_PER_DAY);
}
function serialToIso(serial: number): string {
  const d = new Date(SERIAL_EPOCH_MS + Math.floor(serial) * MS_PER_DAY);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`;
}

const letterToCol = (letters: string) =>
  [...letters].reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
const colToLetter = (col0: number) => String.fromCharCode(65 + col0);

interface ParsedRange {
  tab: Tab;
  c1: number;
  r1: number;
  c2: number;
  r2: number;
}

function apiError(message: string, code = 400): Error {
  return Object.assign(new Error(message), { code });
}

function parseRange(range: string): ParsedRange {
  const m = /^'((?:[^']|'')+)'!([A-Z]+)?(\d+)?(?::([A-Z]+)?(\d+)?)?$/.exec(range);
  if (!m) throw apiError(`Unable to parse range: ${range}`);
  const title = m[1].replace(/''/g, "'");
  const tab = state.tabs.find((t) => t.title === title);
  if (!tab) throw apiError(`Unable to parse range: ${range}`);
  const hasColon = range.includes(":");
  const c1 = m[2] ? letterToCol(m[2]) : 0;
  const r1 = m[3] ? Number(m[3]) : 1;
  const c2 = hasColon ? (m[4] ? letterToCol(m[4]) : 25) : c1;
  const r2 = hasColon ? (m[5] ? Number(m[5]) : Infinity) : r1;
  return { tab, c1, r1, c2, r2 };
}

function toCell(value: unknown, inputOption: string | undefined): Cell | undefined {
  if (value === null || value === undefined || value === "") return undefined;
  if (typeof value === "number") return { v: value };
  const s = String(value);
  if (inputOption !== "USER_ENTERED") return { v: s };
  if (s.startsWith("'")) return s.length > 1 ? { v: s.slice(1) } : undefined;
  if (s.startsWith("=")) return { v: s, formula: true };
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { v: isoToSerial(s), date: true };
  if (/^-?\d+(\.\d+)?$/.test(s)) return { v: Number(s) };
  return { v: s };
}

function render(cell: Cell | undefined, option: unknown): CellValue | "" {
  if (!cell) return "";
  if (option === "UNFORMATTED_VALUE") return cell.v;
  if (cell.date && typeof cell.v === "number") return serialToIso(cell.v);
  return String(cell.v);
}

function lastUsedRow(tab: Tab, c1: number, c2: number): number {
  for (let r = tab.cells.length; r >= 1; r--) {
    const row = tab.cells[r - 1] ?? [];
    for (let c = c1; c <= c2; c++) if (row[c]) return r;
  }
  return 0;
}

function readRange(range: string, renderOption: unknown) {
  const { tab, c1, r1, c2, r2 } = parseRange(range);
  const end = Math.min(r2, lastUsedRow(tab, c1, c2));
  const values: CellValue[][] = [];
  for (let r = r1; r <= end; r++) {
    const row = tab.cells[r - 1] ?? [];
    const out: CellValue[] = [];
    for (let c = c1; c <= c2; c++) out.push(render(row[c], renderOption));
    while (out.length && out[out.length - 1] === "") out.pop();
    values.push(out);
  }
  while (values.length && values[values.length - 1].length === 0) values.pop();
  return values.length ? { range, values } : { range };
}

function writeAt(tab: Tab, row1: number, col0: number, values: unknown[][], inputOption: string | undefined) {
  values.forEach((rowValues, i) => {
    const r = row1 + i;
    while (tab.cells.length < r) tab.cells.push([]);
    const row = tab.cells[r - 1];
    rowValues.forEach((v, j) => {
      row[col0 + j] = toCell(v, inputOption);
    });
  });
}

function record(op: string, args: Record<string, unknown>) {
  state.calls.push({ op, args: structuredClone(args) });
  for (const f of state.failures) if (f(op, args)) throw apiError(`injected failure on ${op}`, 500);
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// ---------------------------------------------------------------- fake API

type Args = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const fakeSheets = {
  spreadsheets: {
    get: async (args: Args) => {
      await tick();
      record("get", args);
      return {
        data: {
          sheets: state.tabs.map((t, index) => ({
            properties: { sheetId: t.sheetId, title: t.title, index, hidden: t.hidden ?? false },
          })),
        },
      };
    },
    batchUpdate: async (args: Args) => {
      await tick();
      record("batchUpdate", args);
      for (const req of args.requestBody.requests) {
        if (req.duplicateSheet) {
          const { sourceSheetId, newSheetName } = req.duplicateSheet;
          if (state.tabs.some((t) => t.title === newSheetName)) {
            throw apiError(`A sheet with the name "${newSheetName}" already exists. Please enter another name.`);
          }
          const source = state.tabs.find((t) => t.sheetId === sourceSheetId);
          if (!source) throw apiError(`No grid with id: ${sourceSheetId}`);
          state.tabs.push({ sheetId: state.nextSheetId++, title: newSheetName, cells: structuredClone(source.cells) });
        } else if (req.addSheet) {
          const { title, hidden } = req.addSheet.properties;
          if (state.tabs.some((t) => t.title === title)) throw apiError(`A sheet with the name "${title}" already exists.`);
          state.tabs.push({ sheetId: state.nextSheetId++, title, hidden, cells: [] });
        } else if (req.deleteDimension) {
          const { sheetId, dimension, startIndex, endIndex } = req.deleteDimension.range;
          const tab = state.tabs.find((t) => t.sheetId === sheetId);
          if (!tab || dimension !== "ROWS") throw apiError("bad deleteDimension");
          tab.cells.splice(startIndex, endIndex - startIndex);
        } else {
          throw apiError(`fake does not implement request ${Object.keys(req).join(",")}`);
        }
      }
      return { data: {} };
    },
    values: {
      get: async (args: Args) => {
        await tick();
        record("values.get", args);
        return { data: readRange(args.range, args.valueRenderOption) };
      },
      batchGet: async (args: Args) => {
        await tick();
        record("values.batchGet", args);
        return { data: { valueRanges: (args.ranges as string[]).map((r) => readRange(r, args.valueRenderOption)) } };
      },
      update: async (args: Args) => {
        await tick();
        record("values.update", args);
        const { tab, c1, r1 } = parseRange(args.range);
        writeAt(tab, r1, c1, args.requestBody.values, args.valueInputOption);
        return { data: {} };
      },
      append: async (args: Args) => {
        await tick();
        record("values.append", args);
        const { tab, c1, r1, c2 } = parseRange(args.range);
        const values = args.requestBody.values as unknown[][];
        const first = Math.max(r1, lastUsedRow(tab, c1, c2) + 1);
        writeAt(tab, first, c1, values, args.valueInputOption);
        const width = Math.max(...values.map((v) => v.length));
        const last = first + values.length - 1;
        return {
          data: { updates: { updatedRange: `'${tab.title}'!${colToLetter(c1)}${first}:${colToLetter(c1 + width - 1)}${last}` } },
        };
      },
      batchUpdate: async (args: Args) => {
        await tick();
        record("values.batchUpdate", args);
        for (const d of args.requestBody.data) {
          const { tab, c1, r1 } = parseRange(d.range);
          writeAt(tab, r1, c1, d.values, args.requestBody.valueInputOption);
        }
        return { data: {} };
      },
    },
  },
};

export const googleapisMock = {
  google: {
    auth: {
      OAuth2: class {
        setCredentials() {}
      },
    },
    sheets: () => fakeSheets,
  },
};

// ---------------------------------------------------------------- test API

/** Fields of one stored expense row, by name (only what a test cares about). */
export interface SeedRow {
  id: string;
  recordedAt?: string;
  recordedBy?: string;
  status?: string;
  fundType?: string;
  documentType?: string;
  documentNumber?: string;
  poNumber?: string;
  billDate?: string; // YYYY-MM-DD, stored as a date serial like USER_ENTERED does
  supplierNameTh?: string;
  supplierNameEn?: string;
  expenseDetail?: string;
  odooCategory?: string;
  costCenter?: string;
  accName?: string;
  amountBeforeVat?: number;
  vatAmount?: number;
  grandTotal?: number;
  receiptFileLink?: string;
  receiptDocLink?: string;
  duplicateWarning?: string;
  odooId?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  note?: string;
  repaymentStatus?: string;
}

export const FIELD_ORDER: (keyof SeedRow)[] = [
  "id", "recordedAt", "recordedBy", "status", "fundType", "documentType", "documentNumber", "poNumber",
  "billDate", "supplierNameTh", "supplierNameEn", "expenseDetail", "odooCategory", "costCenter", "accName",
  "amountBeforeVat", "vatAmount", "grandTotal", "receiptFileLink", "receiptDocLink", "duplicateWarning",
  "odooId", "reviewedBy", "reviewedAt", "note", "repaymentStatus",
];

function seedCells(seed: SeedRow): (Cell | undefined)[] {
  const full: SeedRow = {
    recordedAt: "2026-12-01T03:00:00.000Z",
    recordedBy: "Seeder",
    status: "รอตรวจ",
    fundType: "เงินสดย่อย",
    documentType: "ใบเสร็จรับเงิน",
    documentNumber: "INV-1",
    billDate: "2026-12-01",
    supplierNameTh: "ร้านเดิม",
    expenseDetail: "ของใช้",
    odooCategory: "วัสดุสิ้นเปลือง",
    amountBeforeVat: 100,
    vatAmount: 0,
    grandTotal: 100,
    receiptFileLink: "https://drive.google.com/file/d/seed/view",
    repaymentStatus: "ยังไม่จ่ายคืน",
    ...seed,
  };
  return FIELD_ORDER.map((key) => {
    const v = full[key];
    if (v === undefined || v === "") return undefined;
    if (key === "billDate") return { v: isoToSerial(String(v)), date: true };
    return { v };
  });
}

function templateCells(withRepaymentHeader: boolean): (Cell | undefined)[][] {
  const headers = COLUMN_HEADERS.map((h) => ({ v: h }) as Cell);
  if (!withRepaymentHeader) headers.pop();
  return [
    [{ v: "TDFB Expense Tracking" }],
    [{ v: "คำแนะนำการกรอก" }],
    [],
    [{ v: "ระบบจัดการ" }, undefined, undefined, undefined, { v: "ประเภทเงิน" }],
    headers,
    [{ v: "GM00000" }, { v: "ตัวอย่าง" }],
  ];
}

export interface ResetOptions {
  /** Month tabs to create (copies of the template), each with its data rows from row 7. */
  months?: Record<string, SeedRow[]>;
  /** Include the template tab (default true). */
  template?: boolean;
  /** Whether template/month header row 5 already has the สถานะจ่ายคืน header (default true). */
  repaymentHeader?: boolean;
  /** Extra non-month tabs, e.g. a legend tab (default: one "คำอธิบาย" tab). */
  otherTabs?: string[];
  /** Tabs with literal contents from row 1 ("" = empty cell), e.g. a pre-filled _PayeeTemplates. */
  rawTabs?: Record<string, CellValue[][]>;
}

export function resetSpreadsheet(opts: ResetOptions = {}) {
  state.tabs = [];
  state.nextSheetId = 100;
  state.calls = [];
  state.failures = [];
  const withHeader = opts.repaymentHeader ?? true;
  if (opts.template ?? true) state.tabs.push({ sheetId: 0, title: TEMPLATE_TAB, cells: templateCells(withHeader) });
  for (const title of opts.otherTabs ?? ["คำอธิบาย"]) {
    state.tabs.push({ sheetId: state.nextSheetId++, title, cells: [[{ v: "legend" }]] });
  }
  for (const [title, rows] of Object.entries(opts.rawTabs ?? {})) {
    const cells = rows.map((r) => r.map((v) => (v === "" ? undefined : { v })));
    state.tabs.push({ sheetId: state.nextSheetId++, title, hidden: title.startsWith("_"), cells });
  }
  for (const [title, rows] of Object.entries(opts.months ?? {})) {
    const cells = templateCells(withHeader);
    rows.forEach((r) => cells.push(seedCells(r)));
    state.tabs.push({ sheetId: state.nextSheetId++, title, cells });
  }
}

/** Fail every subsequent call for which `predicate` returns true. */
export function failWhen(predicate: (op: string, args: Record<string, unknown>) => boolean) {
  state.failures.push(predicate);
}

export function calls(op?: string): Call[] {
  return op ? state.calls.filter((c) => c.op === op) : [...state.calls];
}

export function clearCalls() {
  state.calls = [];
}

export function tabTitles(): string[] {
  return state.tabs.map((t) => t.title);
}

export function hasTab(title: string) {
  return state.tabs.some((t) => t.title === title);
}

/** Raw stored value of one cell (unformatted), "" when empty. */
export function cell(title: string, a1: string): CellValue | "" {
  const tab = state.tabs.find((t) => t.title === title);
  if (!tab) throw new Error(`no tab ${title}`);
  const m = /^([A-Z]+)(\d+)$/.exec(a1)!;
  return tab.cells[Number(m[2]) - 1]?.[letterToCol(m[1])]?.v ?? "";
}

/** True when the cell was written USER_ENTERED as "=…", i.e. Sheets would run it as a formula. */
export function isFormula(title: string, a1: string): boolean {
  const tab = state.tabs.find((t) => t.title === title);
  if (!tab) throw new Error(`no tab ${title}`);
  const m = /^([A-Z]+)(\d+)$/.exec(a1)!;
  return tab.cells[Number(m[2]) - 1]?.[letterToCol(m[1])]?.formula === true;
}

/**
 * Data rows (from row 7) of a tab as objects keyed by field name, with raw
 * stored values: billDate comes back as "YYYY-MM-DD" when it was stored as a
 * date, amounts as numbers, text without the apostrophe marker.
 */
export function dataRows(title: string): Record<string, CellValue | ""> [] {
  const tab = state.tabs.find((t) => t.title === title);
  if (!tab) throw new Error(`no tab ${title}`);
  const out: Record<string, CellValue | "">[] = [];
  for (let r = DATA_START_ROW; r <= tab.cells.length; r++) {
    const row = tab.cells[r - 1] ?? [];
    if (!row[0]) continue;
    const obj: Record<string, CellValue | ""> = {};
    FIELD_ORDER.forEach((key, i) => {
      const c = row[i];
      obj[key] = !c ? "" : c.date && typeof c.v === "number" ? serialToIso(c.v) : c.v;
    });
    out.push(obj);
  }
  return out;
}

/** Raw rows of a non-expense tab (e.g. _PayeeTemplates) from row 1, formatted. */
export function rawRows(title: string): CellValue[][] {
  const tab = state.tabs.find((t) => t.title === title);
  if (!tab) throw new Error(`no tab ${title}`);
  return tab.cells.map((row) => (row ?? []).map((c) => (c ? c.v : "")));
}

/** Number of data-writing calls (anything that changes cells or tabs). */
export function writeCalls(): Call[] {
  return state.calls.filter((c) => ["values.update", "values.append", "values.batchUpdate", "batchUpdate"].includes(c.op));
}
