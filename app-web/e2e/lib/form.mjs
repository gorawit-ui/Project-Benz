/**
 * Locators for the single-bill ExpenseForm. Its labels are not tied to their
 * inputs (no htmlFor/id), so fields are found as "the control right after the
 * <label> with this text".
 */
export const field = (page, label) =>
  page.locator(
    `xpath=//label[normalize-space(.)="${label}"]/following-sibling::*[1]/descendant-or-self::*[self::input or self::select or self::textarea][1]`
  );

export const F = {
  docType: "ประเภทเอกสาร",
  category: "หมวดหมู่ (ตาม Odoo)",
  acc: "ชื่อบัญชี (Acc name)",
  supplierTh: "ชื่อซัพพลายเออร์ (ไทย)",
  supplierEn: "ชื่อซัพพลายเออร์ (English)",
  detail: "รายละเอียดค่าใช้จ่าย",
  billDate: "วันที่ในบิล",
  docNo: "เลขที่เอกสาร",
  po: "เลขที่ PO (ถ้ามี)",
  beforeVat: "ก่อน VAT",
  vat: "VAT 7%",
  total: "ยอดรวม",
  net: "ยอดสุทธิ / ยอดรวม",
};

export const SAVE_BTN = "บันทึกรายการ";

/** Opens / and lands on the capture step. */
export async function openCapture(t) {
  await t.go("/");
  await t.waitText("เริ่มจากใบเสร็จ", 30e3);
}

/** Opens the single-bill form with no photo. */
export async function openManual(t) {
  await openCapture(t);
  await t.page.getByRole("button", { name: "กรอกข้อมูลเอง (ไม่มีรูป)" }).click();
  await t.page.locator("#f-supplier-th").waitFor({ state: "visible", timeout: 20e3 });
}

/** Attaches image buffers on the capture step (the non-camera file input). */
export async function attach(t, files) {
  await openCapture(t);
  await t.upload(files.map((f) => ({ name: f.name, mimeType: f.mimeType ?? "image/jpeg", buffer: f.buffer })));
}

/** Picks a category from the ComboBox by typing a query and clicking the first match. */
export async function pickCategory(page, query, optionText) {
  const cat = page.locator("#odoo-category");
  await cat.click();
  await cat.fill(query);
  const opt = page.getByRole("listbox").getByRole("option").filter({ hasText: optionText }).first();
  await opt.locator("button").click();
}

/** Fills every required field of a no-VAT manual bill. */
export async function fillManual(page, v = {}) {
  await pickCategory(page, v.categoryQuery ?? "เดินทาง", v.categoryText ?? "ค่าใช้จ่ายในการเดินทาง");
  await field(page, F.supplierTh).fill(v.supplierTh ?? "วินมอเตอร์ไซค์ ปากซอยสาทร 11");
  await field(page, F.detail).fill(v.detail ?? "ค่าวินมอเตอร์ไซค์ไปส่งเอกสารที่ธนาคาร");
  await field(page, F.billDate).fill(v.billDate);
  await field(page, F.docNo).fill(v.docNo ?? "NO-RECEIPT-001");
}

export const isSelected = async (locator) => (await locator.getAttribute("aria-pressed")) === "true" || /\bbg-emerald-700\b/.test((await locator.getAttribute("class")) ?? "");
