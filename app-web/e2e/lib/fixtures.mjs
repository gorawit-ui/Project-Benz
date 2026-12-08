/**
 * Mock data for the e2e suite: a "lived-in" month of Thai expense rows, OCR
 * payloads, saved payees, receipt images. Everything the browser sees from
 * /api/* in these tests comes from here (see mocks.mjs).
 *
 * The browser clock is frozen-then-running from NOW (see harness.mjs), so all
 * dates below are relative to it and the month labels match what the app
 * computes itself.
 */
import fs from "node:fs";
import path from "node:path";

export const NOW = new Date(process.env.E2E_NOW ?? "2026-11-26T14:20:00+07:00");

const THAI_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const bkk = new Date(NOW.getTime() + 7 * 3600e3); // getUTC* now reads Bangkok wall time
export const Y = bkk.getUTCFullYear();
export const M = bkk.getUTCMonth(); // 0-11
export const TODAY = bkk.getUTCDate();
export const pad = (n) => String(n).padStart(2, "0");
export const monthLabel = (y, m0) => {
  const d = new Date(Date.UTC(y, m0, 1));
  return `${d.getUTCFullYear() + 543}-${pad(d.getUTCMonth() + 1)} ${THAI_MONTHS[d.getUTCMonth()]}`;
};
export const MONTHS = [monthLabel(Y, M), monthLabel(Y, M - 1), monthLabel(Y, M - 2), monthLabel(Y, M - 3)];
/** A bill date `daysAgo` days before NOW, clamped into the current month. */
export const day = (daysAgo) => `${Y}-${pad(M + 1)}-${pad(Math.max(1, TODAY - daysAgo))}`;
/** A bill date in the previous month. */
export const lastMonthDay = (d) => {
  const dt = new Date(Date.UTC(Y, M - 1, d));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
};
const iso = (daysAgo, hh = 10) => new Date(Date.UTC(Y, M, Math.max(1, TODAY - daysAgo), hh - 7, 12)).toISOString();

// ---------------------------------------------------------------- team / user
/** Reads the first team out of lib/teams.ts so the fake session belongs to a real team. */
export function readTeam(appDir) {
  try {
    const src = fs.readFileSync(path.join(appDir, "lib/teams.ts"), "utf8");
    const m = /key:\s*"([^"]+)",\s*\n?\s*name:\s*"([^"]+)"[\s\S]*?members:\s*\[([^\]]*)\]/.exec(src);
    if (m) return { key: m[1], name: m[2], members: [...m[3].matchAll(/"([^"]+)"/g)].map((x) => x[1]) };
  } catch {
    // fall through
  }
  return { key: "gm", name: "General Management (GM)", members: [] };
}
export const USER = { name: "สมชาย ใจดี", email: "somchai@tdfb.co" };
// P (row-id prefix) is set from the team key by setTeamPrefix() before rows are built.
export let P = "GM";
export function setTeamPrefix(key) {
  P = key.toUpperCase();
}

// ---------------------------------------------------------------- rows
export const CAT = {
  snack: "[EXP00000000026] ค่าขนมพนักงาน Factory/WH-300/Exp Cafe ",
  travel: "[EXP00000000025] ค่าใช้จ่ายในการเดินทาง (ค่าน้ำมัน,ทางด่วน,จอดรถ)",
  paper: "[EXP00000000032] ค่ากระดาษA4 +อุปกรณ์เครื่องเขียน",
  entertain: "[EXP00000000046] ค่าเลี้ยงรับรอง",
  net: "[SER00000000029] ค่าโทรศัพท์&อินเตอร์เน็ต",
  power: "[SER00000000027] ค่าไฟฟ้า",
  clean: "[EXP00000000035] ค่าอุปกรณ์ทำความสะอาด ทิชชู ถุงขยะ",
  post: "[EXP00000000031] ค่าจัดส่งเอกสาร (DHL,EMS)",
  seminar: "[SER00000000019] ค่าสัมมนา/ฝึกอบรม/หนังสือ",
  ink: "[EXP00000000034] ค่าหมึก HP 955XL M",
  tools: "[EXP00000000004] เครื่องมือเครื่องใช้",
};
export const ACC = {
  welfare: "[531008] ค่าสวัสดิการพนักงาน",
  travel: "[531007] ค่าเดินทางยานพาหนะ",
  stationery: "[532005] เครื่องเขียนแบบพิมพ์",
  entertain: "[537003] ค่ารับรอง/เลี้ยงลูกค้า/ของขวัญ",
  net: "[533003] ค่าโทรศัพท์&อินเตอร์เน็ต",
  power: "[533001] ค่าไฟฟ้า",
  consumable: "[532006] ค่าวัสดุของใช้สิ้นเปลือง-สนง.",
  general: "[532009] ค่าบริการงานทั่วไป",
  seminar: "[532004] ค่าสัมมนา/ฝึกอบรม/หนังสือ",
  supplies: "[513006] ค่าวัสดุสิ้นเปลืองใช้ไป",
};
export const drive = (id) => `https://drive.google.com/file/d/${id}/view?usp=drivesdk`;
export const PEOPLE = { somchai: USER.name, sirirat: "สิริรัตน์ วงศ์ทอง", napat: "ณภัทร ศรีสุข" };

export function row(p) {
  const hasVat = p.vat !== false;
  const total = p.total;
  const before = hasVat ? Math.round((total / 1.07) * 100) / 100 : total;
  const vat = hasVat ? Math.round((total - before) * 100) / 100 : 0;
  const reviewed = ["ตรวจแล้ว", "นับเข้าระบบ", "ต้องแก้ไข", "ยกเลิก"].includes(p.status);
  return {
    id: p.id,
    recordedAt: iso(p.ago ?? 0, 9 + ((p.ago ?? 0) % 8)),
    recordedBy: p.by ?? PEOPLE.somchai,
    status: p.status,
    fundType: p.fund,
    documentType: p.doc,
    documentNumber: p.docNo,
    poNumber: p.po ?? "",
    billDate: p.billDate ?? day(p.ago),
    supplierNameTh: p.th,
    supplierNameEn: p.en ?? "",
    expenseDetail: p.detail,
    odooCategory: p.cat,
    costCenter: "TD050100",
    accName: p.acc,
    amountBeforeVat: before,
    vatAmount: vat,
    grandTotal: total,
    receiptFileLink: p.receipt ? drive(p.receipt) : "",
    receiptDocLink: p.receiptDoc ?? "",
    duplicateWarning: p.dup ?? "",
    odooId: p.odooId ?? "",
    reviewedBy: reviewed ? PEOPLE.sirirat : "",
    reviewedAt: reviewed ? iso(Math.max(0, (p.ago ?? 0) - 1), 15) : "",
    note: p.note ?? "",
    repaymentStatus: p.fund === "เงินทดรองจ่าย" ? p.repay ?? "ยังไม่จ่ายคืน" : "ยังไม่จ่ายคืน",
  };
}

export function baseRows() {
  return [
    row({ id: `${P}-0151`, ago: 0, status: "รอตรวจ", fund: "เงินสดย่อย", doc: "บิลเงินสด", docNo: "R#00418-221", th: "เซเว่น อีเลฟเว่น สาขาสาทร ซอย 1", en: "7-Eleven", detail: "น้ำดื่มและขนมสำหรับประชุมทีมประจำสัปดาห์", cat: CAT.snack, acc: ACC.welfare, total: 428, vat: false, receipt: "rcpt7eleven" }),
    row({ id: `${P}-0150`, ago: 0, status: "รอตรวจ", fund: "เงินทดรองจ่าย", doc: "สลิป Grab", docNo: "A-7HKQ2M3XWZ", th: "แกร็บ", en: "Grab", detail: "ค่าเดินทาง Grab จากออฟฟิศสาทร ไป โรงงานบางนา", cat: CAT.travel, acc: ACC.travel, total: 386, vat: false, receipt: "rcptgrab" }),
    row({ id: `${P}-0149`, ago: 1, status: "รอตรวจ", fund: "เงินสดย่อย", doc: "ใบกำกับภาษี", docNo: "IV6911-004512", th: "ออฟฟิศเมท (ประเทศไทย)", en: "OfficeMate", detail: "กระดาษ A4 Double A 80 แกรม 10 รีม + ปากกาเจล", cat: CAT.paper, acc: ACC.stationery, total: 2140, receipt: "rcptofficemate", dup: `อาจซ้ำกับ ${P}-0141`, by: PEOPLE.sirirat }),
    row({ id: `${P}-0148`, ago: 1, status: "รอตรวจ", fund: "เงินสดย่อย", doc: "บิลทางด่วน", docNo: "0032-118847", th: "การทางพิเศษแห่งประเทศไทย", en: "EXAT", detail: "ค่าผ่านทางพิเศษ ด่านอโศก (ไปพบลูกค้า)", cat: CAT.travel, acc: ACC.travel, total: 50, vat: false, receipt: "rcpttoll" }),
    row({ id: `${P}-0147`, ago: 2, status: "รอตรวจ", fund: "เงินทดรองจ่าย", doc: "ใบเสร็จรับเงิน", docNo: "BS-2569/1187", th: "ร้านอาหารบ้านสวนริมน้ำ", en: "Baan Suan Rim Nam", detail: "เลี้ยงรับรองคู่ค้าจากญี่ปุ่น 6 ท่าน", cat: CAT.entertain, acc: ACC.entertain, total: 4815, receipt: "rcptrestaurant", by: PEOPLE.sirirat }),
    row({ id: `${P}-0146`, ago: 5, status: "ตรวจแล้ว", fund: "เงินสดย่อย", doc: "ใบกำกับภาษี", docNo: "TM-6910-778120", th: "ทรู มูฟ เอช ยูนิเวอร์แซล คอมมิวนิเคชั่น", en: "True Move H", detail: "ค่าอินเทอร์เน็ตมือถือทีม เดือน ต.ค.", cat: CAT.net, acc: ACC.net, total: 1284, receipt: "rcptofficemate" }),
    row({ id: `${P}-0145`, ago: 7, status: "นับเข้าระบบ", fund: "เงินสดย่อย", doc: "ใบกำกับภาษี", docNo: "MEA-0069-55120", th: "การไฟฟ้านครหลวง", en: "MEA", detail: "ค่าไฟฟ้าสำนักงานสาทร เดือน ต.ค. 2569", cat: CAT.power, acc: ACC.power, total: 6420, receipt: "rcptofficemate", odooId: "EXP/2569/00412", by: PEOPLE.napat }),
    row({ id: `${P}-0144`, ago: 9, status: "ต้องแก้ไข", fund: "เงินสดย่อย", doc: "ใบเสร็จรับเงิน", docNo: "BC-118-20044", th: "บิ๊กซี ซูเปอร์เซ็นเตอร์ สาขาพระราม 4", en: "Big C", detail: "อุปกรณ์ทำความสะอาด ทิชชู ถุงขยะ", cat: CAT.clean, acc: ACC.consumable, total: 1872.5, receipt: "rcpt7eleven", note: "ใบเสร็จไม่มีเลขประจำตัวผู้เสียภาษีของร้าน — ขอใบกำกับภาษีเต็มรูปแล้วแนบใหม่", by: PEOPLE.napat }),
    row({ id: `${P}-0143`, ago: 10, status: "ยกเลิก", fund: "เงินสดย่อย", doc: "ใบเสร็จรับเงิน", docNo: "EMS-EN112233445TH", th: "ไปรษณีย์ไทย สาขาบางรัก", en: "Thailand Post", detail: "ส่งสัญญาเช่าโกดังแบบ EMS", cat: CAT.post, acc: ACC.general, total: 96, vat: false, receipt: "rcpttoll", note: `บันทึกซ้ำกับ ${P}-0139`, by: PEOPLE.sirirat }),
    row({ id: `${P}-0142`, ago: 12, status: "ตรวจแล้ว", fund: "เงินทดรองจ่าย", doc: "ใบกำกับภาษี", docNo: "PTT-25-0098812", th: "ปตท. น้ำมันและการค้าปลีก สาขาวิภาวดี", en: "PTT Station", detail: "ค่าน้ำมันรถตู้บริษัท ส่งสินค้าตัวอย่างที่เชียงใหม่", cat: CAT.travel, acc: ACC.travel, total: 2500, receipt: "rcptofficemate", repay: "ยังไม่จ่ายคืน" }),
    row({ id: `${P}-0141`, ago: 14, status: "ตรวจแล้ว", fund: "เงินสดย่อย", doc: "ใบกำกับภาษี", docNo: "IV6911-003377", th: "ออฟฟิศเมท (ประเทศไทย)", en: "OfficeMate", detail: "กระดาษ A4 Double A 80 แกรม 10 รีม", cat: CAT.paper, acc: ACC.stationery, total: 2140, receipt: "rcptofficemate", by: PEOPLE.sirirat }),
    row({ id: `${P}-0140`, ago: 16, status: "นับเข้าระบบ", fund: "เงินทดรองจ่าย", doc: "ใบกำกับภาษี", docNo: "CTR-2569-44120", th: "โรงแรมเซ็นทารา แกรนด์ เซ็นทรัลเวิลด์", en: "Centara Grand", detail: "ค่าลงทะเบียนสัมมนา Food Safety 2026", cat: CAT.seminar, acc: ACC.seminar, total: 3745, receipt: "rcptofficemate", repay: "จ่ายคืนแล้ว", odooId: "EXP/2569/00398", by: PEOPLE.napat }),
    row({ id: `${P}-0139`, ago: 18, status: "นับเข้าระบบ", fund: "เงินสดย่อย", doc: "ใบเสร็จรับเงิน", docNo: "EMS-EN112233440TH", th: "ไปรษณีย์ไทย สาขาบางรัก", en: "Thailand Post", detail: "ส่งสัญญาเช่าโกดังแบบ EMS", cat: CAT.post, acc: ACC.general, total: 96, vat: false, receipt: "rcpttoll", odooId: "EXP/2569/00391", by: PEOPLE.sirirat }),
    row({ id: `${P}-0138`, ago: 20, status: "ตรวจแล้ว", fund: "เงินทดรองจ่าย", doc: "ใบกำกับภาษี", docNo: "SPX-251104-99812", th: "ช้อปปี้ (ประเทศไทย)", en: "Shopee", detail: "หมึกพิมพ์ HP 955XL สีดำ 2 ตลับ", cat: CAT.ink, acc: ACC.stationery, total: 2980, receipt: "rcptofficemate", repay: "ยังไม่จ่ายคืน", by: PEOPLE.napat }),
    row({ id: `${P}-0137`, ago: 22, status: "นับเข้าระบบ", fund: "เงินสดย่อย", doc: "ใบกำกับภาษี", docNo: "MK-0221-776120", th: "แม็คโคร สาขาบางนา", en: "Makro", detail: "ขนมและเครื่องดื่มพนักงานประจำเดือน", cat: CAT.snack, acc: ACC.welfare, total: 3560.75, receipt: "rcptofficemate", odooId: "EXP/2569/00385" }),
  ];
}

/** A cash bill from last month with no receipt document yet (for the receipt-doc linking test). */
export function lastMonthCashBill() {
  return row({ id: `${P}-0120`, billDate: lastMonthDay(28), ago: 0, status: "ตรวจแล้ว", fund: "เงินสดย่อย", doc: "บิลเงินสด", docNo: "CB-6910-0042", th: "ร้านป้าแดง ของชำ", detail: "น้ำแข็งและน้ำดื่ม งานเลี้ยงปลายเดือน", cat: CAT.snack, acc: ACC.welfare, total: 640, vat: false, receipt: "rcpt7eleven" });
}

export const pettyUsed = (rows) =>
  rows.filter((r) => r.fundType === "เงินสดย่อย" && r.status !== "ยกเลิก").reduce((s, r) => s + r.grandTotal, 0);

// ---------------------------------------------------------------- OCR payloads
export const OCR_FULL = () => ({
  documentType: "ใบกำกับภาษี",
  supplierNameTh: "บริษัท ไทวัสดุ จำกัด สาขาบางนา",
  supplierNameEn: "Thai Watsadu",
  expenseDetail: "หลอดไฟ LED 18W 6 หลอด และปลั๊กพ่วง 4 ช่อง สำหรับห้องประชุม",
  billDate: day(0),
  documentNumber: "TW2611-004587",
  amountBeforeVat: 1850,
  vatAmount: 129.5,
  grandTotal: 1979.5,
  suggestedCategory: CAT.tools,
  suggestedAccName: ACC.supplies,
  confidence: "high",
});
/** Matches row -0151 on vendor + amount + date → duplicate warning. */
export const OCR_DUPLICATE = () => {
  const r = baseRows()[0];
  return {
    documentType: "บิลเงินสด",
    supplierNameTh: r.supplierNameTh,
    supplierNameEn: "7-Eleven",
    expenseDetail: r.expenseDetail,
    billDate: r.billDate,
    documentNumber: "R#00418-222",
    grandTotal: 428,
    suggestedCategory: CAT.snack,
    suggestedAccName: ACC.welfare,
    confidence: "high",
  };
};
export const OCR_PARTIAL = () => ({
  documentType: "สลิป Grab",
  supplierNameEn: "Grab",
  expenseDetail: "ค่าเดินทาง Grab จากสาทร ไป ด่านศุลกากรลาดกระบัง",
  grandTotal: 312,
  confidence: "low",
});
export const OCR_OFFICEMATE = () => ({
  documentType: "ใบกำกับภาษี",
  supplierNameTh: "ออฟฟิศเมท (ประเทศไทย)",
  supplierNameEn: "OfficeMate",
  expenseDetail: "กระดาษ A4 Double A 80 แกรม 10 รีม",
  billDate: day(0),
  documentNumber: "IV6911-009001",
  amountBeforeVat: 2000,
  vatAmount: 140,
  grandTotal: 2140,
  suggestedCategory: CAT.paper,
  suggestedAccName: ACC.stationery,
  confidence: "high",
});
export const OCR_FAIL_503 = {
  data: {},
  failure: { code: "api_error", detail: '{"error":{"code":503,"message":"The model is overloaded. Please try again later.","status":"UNAVAILABLE"}}', status: 503 },
};

// ---------------------------------------------------------------- payees
function thaiId(base12) {
  const d = base12.split("").map(Number);
  const sum = d.reduce((s, n, i) => s + n * (13 - i), 0);
  return base12 + String((11 - (sum % 11)) % 10);
}
export const TEMPLATES = [
  { payeeName: "นางสาวมาลี ศรีสวัสดิ์", idNumber: thaiId("110370012345"), idCardFileId: "idcardmalee", idCardLink: drive("idcardmalee"), savedAt: iso(20), savedBy: USER.email },
  { payeeName: "นายวิชัย ทองดี", idNumber: thaiId("350010088812"), idCardFileId: "idcardwichai", idCardLink: drive("idcardwichai"), savedAt: iso(15), savedBy: USER.email },
  { payeeName: "นางบุญมี แก้วใส", idNumber: thaiId("140990033401"), idCardFileId: "", idCardLink: "", savedAt: iso(3), savedBy: "sirirat@tdfb.co" },
];

export const TINY_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n"
);
/** A syntactically valid-looking PDF padded past the 4 MB upload limit. */
export function bigPdf(bytes = 4_300_000) {
  const head = TINY_PDF.toString("latin1").replace("%%EOF\n", "");
  const padding = "%" + "x".repeat(98) + "\n";
  const reps = Math.ceil((bytes - head.length) / padding.length);
  return Buffer.from(head + padding.repeat(reps) + "%%EOF\n", "latin1");
}

// ---------------------------------------------------------------- receipt images (rendered by chromium)
const RECEIPTS = {
  rcptthaiwatsadu: { w: 420, title: "บริษัท ไทวัสดุ จำกัด", sub: "สาขาบางนา", head: "ใบกำกับภาษี / ใบเสร็จรับเงิน", no: "TW2611-004587", lines: [["หลอดไฟ LED 18W x6", "1,140.00"], ["ปลั๊กพ่วง 4 ช่อง x2", "710.00"]], sums: [["รวมก่อน VAT", "1,850.00"], ["VAT 7%", "129.50"], ["ยอดสุทธิ", "1,979.50"]] },
  rcpt7eleven: { w: 340, title: "7-ELEVEN", sub: "เซเว่น อีเลฟเว่น สาขาสาทร ซอย 1", head: "ใบเสร็จรับเงิน/ABB", no: "R#00418-221", lines: [["น้ำดื่ม x12", "120.00"], ["ขนมปังกรอบ x6", "180.00"], ["กาแฟกระป๋อง x8", "128.00"]], sums: [["รวม", "428.00"]] },
  rcptgrab: { w: 360, title: "Grab", sub: "ใบเสร็จการเดินทาง GrabCar", head: "การเดินทางของคุณ", no: "A-7HKQ2M3XWZ", lines: [["ค่าโดยสาร", "356.00"], ["ค่าทางด่วน", "50.00"]], sums: [["ยอดรวม", "฿386.00"]] },
  rcpttoll: { w: 300, title: "การทางพิเศษแห่งประเทศไทย", sub: "EXAT · ด่านอโศก", head: "ใบเสร็จค่าผ่านทาง", no: "0032-118847", lines: [["รถ 4 ล้อ", "50.00"]], sums: [["ค่าผ่านทาง", "50.00"]] },
  rcptofficemate: { w: 420, title: "OfficeMate", sub: "ออฟฟิศเมท (ประเทศไทย)", head: "ใบกำกับภาษีเต็มรูป", no: "IV6911-004512", lines: [["กระดาษ A4 x10", "1,450.00"], ["ปากกาเจล x5", "550.00"]], sums: [["รวมก่อน VAT", "2,000.00"], ["VAT 7%", "140.00"], ["ยอดสุทธิ", "2,140.00"]] },
  rcptrestaurant: { w: 380, title: "บ้านสวนริมน้ำ", sub: "Thai Cuisine", head: "ใบเสร็จรับเงิน", no: "BS-2569/1187", lines: [["ชุดอาหารรับรอง 6 ท่าน", "3,900.00"], ["เครื่องดื่ม", "600.00"]], sums: [["รวม", "4,500.00"], ["VAT 7%", "315.00"], ["ยอดสุทธิ", "4,815.00"]] },
};
function receiptHtml(r) {
  const rows = (arr, bold) => arr.map(([a, b]) => `<tr${bold ? ' class="b"' : ""}><td>${a}</td><td class="r">${b}</td></tr>`).join("");
  return `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;background:#d9d6cf;font-family:'Loma','Noto Sans Thai','DejaVu Sans',sans-serif}
  .p{width:${r.w}px;margin:24px;padding:22px 20px 28px;background:#fffdf7;color:#222;font-size:13px}
  h1{margin:0;text-align:center;font-size:19px}.s{text-align:center;font-size:11px;color:#555;margin-top:4px}
  .h{text-align:center;font-weight:700;margin:12px 0 4px;border-top:1px dashed #999;padding-top:10px}
  .n{text-align:center;font-size:11px;color:#444;margin-bottom:8px}table{width:100%;border-collapse:collapse}td{padding:3px 0}.r{text-align:right}
  .b td{font-weight:700;border-top:1px dashed #999}
  </style><div class="p"><h1>${r.title}</h1><div class="s">${r.sub}</div><div class="h">${r.head}</div>
  <div class="n">เลขที่ ${r.no} · ${day(0)}</div><table>${rows(r.lines)}${rows(r.sums, true)}</table></div>`;
}
export async function renderReceipts(browser) {
  const page = await browser.newPage({ viewport: { width: 520, height: 600 } });
  const out = {};
  for (const [id, r] of Object.entries(RECEIPTS)) {
    await page.setContent(receiptHtml(r));
    out[id] = await page.locator(".p").screenshot({ type: "jpeg", quality: 85 });
  }
  await page.close();
  return out;
}

/**
 * A phone-camera-sized JPEG (> 4 MB) generated in the browser: smooth
 * background, receipt-like text and fine noise at quality 1.0, so it is
 * genuinely over the upload limit but shrinks well when re-encoded — like a
 * real 12 MP photo.
 */
export async function renderBigPhoto(browser, { width = 4032, height = 3024, noise = 6, minBytes = 4_200_000 } = {}) {
  const page = await browser.newPage();
  let bytes = null;
  for (let n = noise; n <= 40; n += 6) {
    const b64 = await page.evaluate(async ({ width, height, n }) => {
      const c = document.createElement("canvas");
      c.width = width;
      c.height = height;
      const g = c.getContext("2d");
      const grad = g.createLinearGradient(0, 0, width, height);
      grad.addColorStop(0, "#d8d2c4");
      grad.addColorStop(1, "#bfb6a3");
      g.fillStyle = grad;
      g.fillRect(0, 0, width, height);
      g.fillStyle = "#fffdf7";
      g.fillRect(width * 0.3, height * 0.05, width * 0.4, height * 0.9);
      g.fillStyle = "#222";
      g.font = `${Math.round(height / 40)}px sans-serif`;
      for (let i = 0; i < 30; i++) g.fillText(`ITEM ${i + 1} ....... ${(i * 37.5).toFixed(2)}`, width * 0.33, height * 0.1 + i * (height / 36));
      const img = g.getImageData(0, 0, width, height);
      let seed = 1;
      for (let i = 0; i < img.data.length; i += 4) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff;
        const d = ((seed >> 8) % (2 * n + 1)) - n;
        img.data[i] += d;
        img.data[i + 1] += d;
        img.data[i + 2] += d;
      }
      g.putImageData(img, 0, 0);
      const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 1.0));
      const buf = new Uint8Array(await blob.arrayBuffer());
      let s = "";
      for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(s);
    }, { width, height, n });
    bytes = Buffer.from(b64, "base64");
    if (bytes.length >= minBytes) break;
  }
  await page.close();
  return bytes;
}
