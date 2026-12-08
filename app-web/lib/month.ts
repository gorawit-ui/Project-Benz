/**
 * Shared "calendar month" label used as BOTH the Drive per-month folder name
 * (lib/drive.ts's uploadReceiptFile) and the Google Sheet per-month tab name
 * (lib/sheets.ts's ensureMonthTabExists) — kept in one place so the two stay
 * in lockstep and always agree on what "this month" is called.
 *
 * Format: "<Buddhist year>-<zero-padded month> <Thai month name>", e.g.
 * "2569-08 สิงหาคม". The leading "YYYY-MM" numeric prefix is fixed-width and
 * zero-padded, so plain string-sort on the label still sorts chronologically
 * — the Thai name after the space is purely for human readability.
 */

export const THAI_MONTH_NAMES = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
] as const;

/**
 * The calendar date in Thailand (Asia/Bangkok, UTC+7) for an instant, as
 * "YYYY-MM-DD". The server runs in UTC on Vercel, so `new Date()`'s own
 * year/month/day are 7 hours behind: between 00:00 and 06:59 Bangkok time
 * they still read yesterday — on the 1st of a month, last month. Anything
 * that means "today for the user" must go through here.
 */
export function bangkokIsoDate(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * Buddhist-year, zero-padded-month, Thai-month-name label for a given
 * instant, taken in Bangkok time (see bangkokIsoDate) — not the server's
 * UTC clock, which files early-morning receipts into the previous month.
 */
export function formatThaiMonthLabel(date: Date): string {
  return monthLabelForBillDate(bangkokIsoDate(date));
}

/**
 * Same label, from a "YYYY-MM-DD" billDate string (or undefined, defaulting
 * to today) — for server-side callers that only have a plain date string,
 * not a Date object. Parses the year/month directly out of the string
 * (rather than `new Date(billDate)`) to avoid any timezone-shift risk around
 * local midnight.
 */
/** True for a string produced by formatThaiMonthLabel/monthLabelForBillDate — used to pick month-data tabs out of a spreadsheet's tab list, ignoring the template tab and any other non-month tab (e.g. a "คำอธิบาย" legend tab). */
export function isMonthTabName(title: string): boolean {
  // Exact shape only — "<พ.ศ.>-<01..12> <that month's Thai name>". A prefix
  // check let `?month=2569-12 x'` create a tab whose quote then broke the
  // A1 range of every later save for the whole team.
  const match = /^(\d{4})-(\d{2}) (.+)$/.exec(title);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  return year >= 2500 && year <= 2700 && month >= 1 && month <= 12 && match[3] === THAI_MONTH_NAMES[month - 1];
}

export function monthLabelForBillDate(billDate?: string): string {
  if (billDate) {
    const match = /^(\d{4})-(\d{2})-\d{2}/.exec(billDate.trim());
    if (match) {
      const year = Number(match[1]);
      const monthNumber = match[2];
      const monthIndex0 = Number(monthNumber) - 1;
      if (monthIndex0 >= 0 && monthIndex0 <= 11) {
        const buddhistYear = year + 543;
        return `${buddhistYear}-${monthNumber} ${THAI_MONTH_NAMES[monthIndex0]}`;
      }
    }
  }
  return monthLabelForBillDate(bangkokIsoDate());
}
