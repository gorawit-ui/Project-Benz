/**
 * Single-bill capture: OCR success/low-confidence/failure/timeout + retry,
 * manual entry, validation, VAT maths, petty-cash auto-switch, duplicate
 * warning, draft recovery, oversized files, failed save.
 *   node e2e/capture.mjs
 */
import { assert, assertEq, isMain, runSuites } from "./lib/harness.mjs";
import { reqs } from "./lib/mocks.mjs";
import { CAT, ACC, OCR_FULL, OCR_PARTIAL, OCR_DUPLICATE, OCR_FAIL_503, P, USER, day, bigPdf, renderBigPhoto } from "./lib/fixtures.mjs";
import { field, F, SAVE_BTN, openCapture, openManual, attach, fillManual, isSelected } from "./lib/form.mjs";

const receipt = (t, id = "rcptthaiwatsadu", name = "thaiwatsadu-receipt.jpg") => ({ name, buffer: t.receipts[id] });
const saveBtn = (page) => page.getByRole("button", { name: SAVE_BTN });
const lastPost = (state) => reqs(state, "POST", "/api/expenses").at(-1)?.json;
// Drafts are kept per signed-in user (D-18), so a shared phone never offers one person another's draft.
const DRAFT_KEY = `tdfb-expense-draft-v1:${USER.name}`;

/** OCR mock whose behaviour the test flips via state.ocrMode (StrictMode fires the first read twice in dev). */
const switchableOcr = (initial) => ({
  ocr: ({ state }) => {
    const mode = state.ocrMode ?? initial;
    if (mode === "full") return { data: OCR_FULL() };
    if (mode === "partial") return { data: OCR_PARTIAL() };
    if (mode === "fail") return { failure: OCR_FAIL_503.failure };
    if (mode === "hang") return "hang";
    return null;
  },
});

async function waitSaved(t) {
  await t.waitText("บันทึกแล้ว", 20e3);
}

export const suite = {
  name: "single capture",
  tests: [
    {
      key: "cap-ocr-success",
      area: "Single capture",
      scenario: "Attach photo → OCR fills form → save → request body → success → reset",
      steps: "Attach Thai Watsadu receipt on capture step → wait OCR → assert every field → press บันทึกรายการ → inspect POST /api/upload + /api/expenses → close success dialog",
      expected: "Overlay shown while reading; fields filled (ใบกำกับภาษี, vendor TH/EN, detail, date, doc no, AI category/acc, 1,850 / 129.5 / 1,979.5, VAT on); body has numeric amounts, hasVat:true, fundType เงินสดย่อย, receiptFileLink from upload; success dialog; form resets",
      async run(t) {
        const { page, state } = t;
        await attach(t, [receipt(t)]);
        await t.waitText("กำลังอ่านบิล");
        await t.waitText("อ่านข้อมูลจากใบเสร็จแล้ว");
        const o = OCR_FULL();
        assertEq(await field(page, F.docType).inputValue(), o.documentType, "document type");
        assertEq(await field(page, F.supplierTh).inputValue(), o.supplierNameTh, "supplier TH");
        assertEq(await field(page, F.supplierEn).inputValue(), o.supplierNameEn, "supplier EN");
        assertEq(await field(page, F.detail).inputValue(), o.expenseDetail, "detail");
        assertEq(await field(page, F.billDate).inputValue(), o.billDate, "bill date");
        assertEq(await field(page, F.docNo).inputValue(), o.documentNumber, "doc no");
        assertEq(await page.locator("#odoo-category").inputValue(), CAT.tools, "category");
        assertEq(await page.locator("#acc-name").inputValue(), ACC.supplies, "acc name");
        assertEq(await field(page, F.beforeVat).inputValue(), "1,850", "before VAT");
        assertEq(await field(page, F.vat).inputValue(), "129.5", "VAT");
        assertEq(await field(page, F.total).inputValue(), "1,979.5", "total");
        assertEq(await page.getByRole("switch", { name: "เอกสารนี้มี VAT 7%" }).getAttribute("aria-checked"), "true", "VAT switch");
        assert(await t.visibleText("หมวดหมู่นี้ระบบแนะนำให้"), "AI-suggested category note missing");
        await t.waitText("ใช้เงินสดย่อยไปแล้ว");
        await t.shot("filled", { fullPage: true });

        await saveBtn(page).click();
        await waitSaved(t);
        const dupCheck = reqs(state, "GET", "/api/expenses").find((r) => r.query.billDate);
        assert(dupCheck && dupCheck.query.billDate === o.billDate, "duplicate check GET ?billDate= not sent before saving");
        const up = reqs(state, "POST", "/api/upload")[0];
        assert(up, "no /api/upload call");
        assertEq(up.multipart.fields.supplierName, "Thai Watsadu", "upload supplierName");
        const body = lastPost(state);
        assert(body, "no POST /api/expenses");
        for (const k of ["amountBeforeVat", "vatAmount", "grandTotal"]) assert(typeof body[k] === "number", `${k} is ${typeof body[k]}, not a number`);
        assertEq([body.amountBeforeVat, body.vatAmount, body.grandTotal, body.hasVat], [1850, 129.5, 1979.5, true], "amounts/hasVat");
        assertEq(body.fundType, "เงินสดย่อย", "fundType (17,991.25 used + 1,979.5 ≤ 20,000)");
        assert(/^https:\/\/drive\.google\.com\/file\/d\/upl/.test(body.receiptFileLink), `receiptFileLink = ${body.receiptFileLink}`);
        assertEq(body.duplicateWarning, "", "duplicateWarning");
        assertEq([body.supplierNameTh, body.documentNumber, body.odooCategory, body.accName], [o.supplierNameTh, o.documentNumber, CAT.tools, ACC.supplies], "text fields");
        await t.shot("success");
        await page.getByRole("dialog").getByRole("button", { name: "ปิด" }).click();
        assertEq(await field(page, F.supplierTh).inputValue(), "", "supplier after reset");
        assertEq(await field(page, F.total).inputValue(), "", "total after reset");
        assert(!(await t.visibleText("thaiwatsadu-receipt.jpg")), "attached file still shown after reset");
        const draft = await page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY);
        assert(draft === null, "draft not cleared after a successful save");
        return `fields filled as expected; POST body amounts numeric (1850/129.5/1979.5), hasVat true, fundType เงินสดย่อย, receiptFileLink ${body.receiptFileLink.slice(0, 48)}…; success dialog; form + draft reset`;
      },
    },
    {
      key: "cap-ocr-low",
      area: "Single capture",
      scenario: "OCR low confidence (partial read) → warning → retry",
      steps: "Attach Grab slip; OCR returns partial data with confidence low → check message + fields → press อ่านใหม่อีกครั้ง (OCR now full)",
      expected: "Amber 'อ่านข้อมูลได้ไม่ชัดเจน' + retry button; total-only read switches VAT off with ยอดสุทธิ 312; retry re-calls OCR and shows success",
      open: { mocks: switchableOcr("partial") },
      async run(t) {
        const { page, state } = t;
        await attach(t, [receipt(t, "rcptgrab", "grab-slip.jpg")]);
        await t.waitText("อ่านข้อมูลได้ไม่ชัดเจน");
        assertEq(await page.getByRole("switch", { name: "เอกสารนี้มี VAT 7%" }).getAttribute("aria-checked"), "false", "VAT switch after total-only read");
        assertEq(await field(page, F.net).inputValue(), "312", "net total");
        assertEq(await field(page, F.supplierEn).inputValue(), "Grab", "supplier EN");
        await t.shot("warning");
        const before = state.ocrCount;
        state.ocrMode = "full";
        await page.getByRole("button", { name: "อ่านใหม่อีกครั้ง" }).click();
        await t.waitText("อ่านข้อมูลจากใบเสร็จแล้ว");
        assertEq(state.ocrCount, before + 1, "OCR calls after retry");
        assertEq(await field(page, F.total).inputValue(), "1,979.5", "total after retry");
        return "low-confidence warning + retry shown; VAT auto-off with 312; retry made 1 new OCR call and filled the form";
      },
    },
    {
      key: "cap-ocr-503",
      area: "Single capture",
      scenario: "OCR failure (Gemini 503 overloaded) → message → retry",
      steps: "Attach receipt; /api/ocr reports failure status 503 → read message → press อ่านใหม่อีกครั้ง (OCR now succeeds)",
      expected: "Plain-language 'ระบบ AI อ่านบิลมีผู้ใช้งานหนาแน่นชั่วคราว' (no raw JSON); file stays attached; retry succeeds",
      open: { mocks: switchableOcr("fail") },
      async run(t) {
        const { page, state } = t;
        await attach(t, [receipt(t)]);
        await t.waitText("ระบบ AI อ่านบิลมีผู้ใช้งานหนาแน่นชั่วคราว");
        assert(!(await t.visibleText("UNAVAILABLE")), "raw Gemini JSON shown to the user");
        assert(await t.visibleText("thaiwatsadu-receipt.jpg"), "file no longer attached after failure");
        await t.shot("failed");
        state.ocrMode = "full";
        await page.getByRole("button", { name: "อ่านใหม่อีกครั้ง" }).click();
        await t.waitText("อ่านข้อมูลจากใบเสร็จแล้ว");
        return "busy message shown without raw error, file kept, retry filled the form";
      },
    },
    {
      key: "cap-ocr-timeout",
      area: "Single capture",
      scenario: "OCR never answers → client timeout (55 s) → retry",
      steps: "Attach receipt; /api/ocr hangs → fast-forward browser clock 56 s → read message → retry with OCR answering",
      expected: "Overlay dismissable while waiting; after 55 s 'อ่านข้อมูลนานเกินไป (หมดเวลา)' + retry; retry succeeds",
      open: { mocks: switchableOcr("hang") },
      async run(t) {
        const { page, state } = t;
        await attach(t, [receipt(t)]);
        await t.waitText("กำลังอ่านบิล");
        await t.shot("overlay");
        await page.waitForFunction(() => true);
        await page.clock.fastForward(56_000);
        await t.waitText("อ่านข้อมูลนานเกินไป (หมดเวลา)");
        await t.shot("timeout");
        state.ocrMode = "full";
        await page.getByRole("button", { name: "อ่านใหม่อีกครั้ง" }).click();
        await t.waitText("อ่านข้อมูลจากใบเสร็จแล้ว");
        return "timeout message after 55 s (fake clock), retry succeeded";
      },
    },
    {
      key: "cap-manual",
      area: "Single capture",
      scenario: "Manual entry without a photo",
      steps: "กรอกข้อมูลเอง (ไม่มีรูป) → pick category ค่าใช้จ่ายในการเดินทาง (acc auto-pairs) → fill vendor/detail/date/doc no → ก่อน VAT 1000 → save",
      expected: "Acc name auto-filled to [531007]; VAT 70 / total 1,070; no /api/upload call; POST receiptFileLink \"\" with numeric amounts; success dialog",
      async run(t) {
        const { page, state } = t;
        await openManual(t);
        await t.shot("blank", { fullPage: true });
        // The category picker: full screen on phones, a search panel under the row on desktop.
        const cat = page.locator("#odoo-category");
        await cat.click();
        await cat.fill("ซ่อม");
        await page.getByRole("listbox").getByRole("option").first().waitFor();
        await t.shot("category-picker");
        await cat.press("Escape");
        await fillManual(page, { billDate: day(1) });
        assertEq(await page.locator("#acc-name").inputValue(), ACC.travel, "paired acc name");
        await t.shot("category-picked");
        await field(page, F.beforeVat).fill("1000");
        assertEq(await field(page, F.vat).inputValue(), "70", "VAT");
        assertEq(await field(page, F.total).inputValue(), "1,070", "total");
        await saveBtn(page).click();
        await waitSaved(t);
        assertEq(reqs(state, "POST", "/api/upload").length, 0, "upload calls");
        const body = lastPost(state);
        assertEq([body.receiptFileLink, body.amountBeforeVat, body.vatAmount, body.grandTotal, body.hasVat], ["", 1000, 70, 1070, true], "body");
        return "acc auto-paired; 1000/70/1070 sent as numbers; no upload; receiptFileLink empty; saved";
      },
    },
    {
      key: "cap-motion-success",
      area: "Single capture",
      scenario: "With animations on, the save celebration plays and then gets out of the way",
      steps: "Allow motion → manual bill → save → check the confetti canvas → wait 2.5 s",
      expected: "Success dialog shows with a confetti canvas over it; the canvas is removed after ~2 s and never blocks the dialog's buttons",
      open: { motion: true },
      async run(t) {
        const { page } = t;
        await openManual(t);
        await fillManual(page, { billDate: day(1) });
        await field(page, F.beforeVat).fill("100");
        await saveBtn(page).click();
        await waitSaved(t);
        assert(await page.locator("canvas[aria-hidden=true]").count() === 1, "confetti canvas not shown");
        await t.shot("confetti");
        await page.waitForTimeout(2500);
        assertEq(await page.locator("canvas[aria-hidden=true]").count(), 0, "confetti canvas left behind");
        assert(await page.getByRole("dialog").getByRole("button").first().isEnabled(), "dialog button not usable");
        return "confetti shown over the success dialog, removed after the burst, dialog still usable";
      },
    },
    {
      key: "cap-required",
      area: "Single capture",
      scenario: "Required-field validation blocks save",
      steps: "Open manual form → press save with everything empty → then fill all but เลขที่เอกสาร and press save",
      expected: "Nothing is sent (no duplicate-check GET, no POST); browser validation focuses the first missing field",
      async run(t) {
        const { page, state } = t;
        await openManual(t);
        await saveBtn(page).click();
        await page.waitForTimeout(400);
        const invalid = await page.evaluate(() => [...document.querySelectorAll("form :invalid")].map((el) => el.closest("div")?.querySelector("label")?.textContent?.trim() || el.id || el.tagName));
        assert(invalid.length >= 6, `expected ≥6 invalid fields, got ${invalid.length}: ${invalid.join(", ")}`);
        const focused = await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName);
        await fillManual(page, { billDate: day(1), docNo: "" });
        await field(page, F.beforeVat).fill("100");
        await saveBtn(page).click();
        await page.waitForTimeout(400);
        const stillInvalid = await page.evaluate(() => [...document.querySelectorAll("form :invalid")].length);
        assertEq(reqs(state, "POST", "/api/expenses").length, 0, "POSTs");
        assertEq(reqs(state, "GET", "/api/expenses").filter((r) => r.query.billDate).length, 0, "duplicate-check GETs");
        assertEq(stillInvalid, 1, "invalid fields with only doc no missing");
        return `empty submit blocked (${invalid.length} invalid: ${invalid.slice(0, 4).join(", ")}…, focus → ${focused}); missing doc no alone still blocks; no requests sent`;
      },
    },
    {
      key: "cap-vat-math",
      area: "Single capture",
      scenario: "VAT toggle maths: before VAT → VAT 7% → total; VAT off",
      steps: "Manual form → ก่อน VAT 1234.56 → read VAT/total → switch VAT off → save",
      expected: "VAT 86.42, total 1,320.98; VAT off shows one ยอดสุทธิ 1,320.98; body hasVat:false, amountBeforeVat 1320.98, vatAmount 0",
      async run(t) {
        const { page, state } = t;
        await openManual(t);
        await fillManual(page, { billDate: day(2) });
        await field(page, F.beforeVat).fill("1234.56");
        assertEq(await field(page, F.vat).inputValue(), "86.42", "VAT");
        assertEq(await field(page, F.total).inputValue(), "1,320.98", "total");
        await page.getByRole("switch", { name: "เอกสารนี้มี VAT 7%" }).click();
        assertEq(await field(page, F.net).inputValue(), "1,320.98", "net after VAT off");
        await saveBtn(page).click();
        await waitSaved(t);
        const body = lastPost(state);
        assertEq([body.hasVat, body.amountBeforeVat, body.vatAmount, body.grandTotal], [false, 1320.98, 0, 1320.98], "body");
        return "86.42 / 1,320.98 computed; VAT off → 1,320.98 net; body hasVat false, before=total, vat 0";
      },
    },
    {
      key: "cap-vat-toggle-back",
      area: "Single capture",
      scenario: "VAT switched off then back on keeps amounts consistent",
      steps: "Manual form → ก่อน VAT 1000 (VAT 70, total 1,070) → switch VAT off → switch VAT on again → read the three amounts",
      expected: "Back on: amounts consistent with 7% VAT (e.g. 1,000 / 70 / 1,070), or at least VAT recalculated",
      bug: true,
      async run(t) {
        const { page } = t;
        await openManual(t);
        await field(page, F.beforeVat).fill("1000");
        const sw = page.getByRole("switch", { name: "เอกสารนี้มี VAT 7%" });
        await sw.click();
        await sw.click();
        const vals = [await field(page, F.beforeVat).inputValue(), await field(page, F.vat).inputValue(), await field(page, F.total).inputValue()];
        await t.shot("after-toggle", { fullPage: false });
        assert(vals[1] !== "0", `VAT switch is ON but amounts are ${vals.join(" / ")} (ก่อน VAT = total, VAT 0) — saving now sends hasVat:true with vatAmount 0`);
        return `amounts ${vals.join(" / ")}`;
      },
    },
    {
      key: "cap-petty-limit",
      area: "Single capture",
      scenario: "Petty cash near monthly limit auto-switches fund type; manual choice respected",
      steps: "petty-cash-status says ฿19,450 used → attach receipt (total 1,979.5) → check fund type + note → click เงินสดย่อย, edit total and blur → save",
      expected: "Auto-selects เงินทดรองจ่าย with note 'ใช้เงินสดย่อยไปแล้ว ฿19,450 … (เหลือ ฿550)'; after the user picks เงินสดย่อย it stays; body fundType เงินสดย่อย",
      open: { mocks: { petty: 19450 } },
      async run(t) {
        const { page, state } = t;
        await attach(t, [receipt(t)]);
        await t.waitText("ใช้เงินสดย่อยไปแล้ว ฿19,450");
        const advance = page.getByRole("button", { name: "เงินทดรองจ่าย", exact: true });
        const petty = page.getByRole("button", { name: "เงินสดย่อย", exact: true });
        assert(await isSelected(advance), "เงินทดรองจ่าย not auto-selected");
        assert(await t.visibleText("เหลือ ฿550"), "remaining ฿550 not shown");
        await page.getByText("ใช้เงินสดย่อยไปแล้ว").evaluate((el) => el.scrollIntoView({ block: "center" }));
        await t.shot("auto-switched");
        await petty.click();
        await field(page, F.total).fill("1980");
        await field(page, F.total).blur();
        await page.waitForTimeout(500);
        assert(await isSelected(petty), "manual เงินสดย่อย choice overridden after editing the amount");
        await saveBtn(page).click();
        await waitSaved(t);
        assertEq(lastPost(state).fundType, "เงินสดย่อย", "fundType in body");
        return "auto-switched to เงินทดรองจ่าย with ฿19,450 used / ฿550 left note; manual override kept and sent";
      },
    },
    {
      key: "cap-dup-confirm",
      area: "Single capture",
      scenario: "Duplicate warning → confirm and save anyway",
      steps: "OCR reads a bill matching GM-0151 (vendor+amount+date) → save → warning → ยืนยันบันทึก (ไม่ซ้ำ)",
      expected: "Warning names the matching row; nothing saved until confirm; POST carries duplicateWarning 'อาจซ้ำกับ <id>'",
      open: { mocks: { ocr: () => ({ data: OCR_DUPLICATE() }) } },
      async run(t) {
        const { page, state } = t;
        await attach(t, [receipt(t, "rcpt7eleven", "seven-eleven.jpg")]);
        await t.waitText("อ่านข้อมูลจากใบเสร็จแล้ว");
        await saveBtn(page).click();
        await t.waitText("รายการนี้อาจซ้ำกับ");
        assert(await t.visibleText(`${P}-0151`), "matching id not shown");
        assertEq(reqs(state, "POST", "/api/expenses").length, 0, "POSTs before confirm");
        await page.getByText("รายการนี้อาจซ้ำกับ").evaluate((el) => el.scrollIntoView({ block: "center" }));
        await t.shot("warning");
        await page.getByRole("button", { name: "ยืนยันบันทึก (ไม่ซ้ำ)" }).click();
        await waitSaved(t);
        assertEq(lastPost(state).duplicateWarning, `อาจซ้ำกับ ${P}-0151`, "duplicateWarning");
        return `warning showed ${P}-0151; held until confirm; saved with duplicateWarning`;
      },
    },
    {
      key: "cap-dup-edit",
      area: "Single capture",
      scenario: "Duplicate warning → edit first, then save clean",
      steps: "Same duplicate bill → save → กลับไปแก้ไข → change ยอดสุทธิ to 430 → save",
      expected: "Warning closes, save button returns, nothing sent; after editing, saves with no warning and duplicateWarning \"\"",
      open: { mocks: { ocr: () => ({ data: OCR_DUPLICATE() }) } },
      async run(t) {
        const { page, state } = t;
        await attach(t, [receipt(t, "rcpt7eleven", "seven-eleven.jpg")]);
        await t.waitText("อ่านข้อมูลจากใบเสร็จแล้ว");
        await saveBtn(page).click();
        await t.waitText("รายการนี้อาจซ้ำกับ");
        await page.getByRole("button", { name: "กลับไปแก้ไข" }).click();
        assert(!(await t.visibleText("รายการนี้อาจซ้ำกับ")), "warning still visible");
        assert(await saveBtn(page).isVisible(), "save button did not come back");
        assertEq(reqs(state, "POST", "/api/expenses").length, 0, "POSTs after cancel");
        await field(page, F.net).fill("430");
        await saveBtn(page).click();
        await waitSaved(t);
        const body = lastPost(state);
        assertEq([body.grandTotal, body.duplicateWarning], [430, ""], "body");
        return "edit path closed the warning without saving; edited bill saved with no duplicate flag";
      },
    },
    {
      key: "cap-draft-recovery",
      area: "Single capture",
      scenario: "Unsaved draft offered back after reload",
      steps: "Manual form → type vendor/detail/total → reload → กรอกข้อมูลเอง → banner → กู้คืน",
      expected: "Banner 'พบข้อมูลที่กรอกค้างไว้' with vendor + amount; restore puts the values back",
      async run(t) {
        const { page } = t;
        await openManual(t);
        await field(page, F.supplierTh).fill("ร้านทดสอบดราฟต์");
        await field(page, F.detail).fill("ทดสอบกู้คืน");
        await page.getByRole("switch", { name: "เอกสารนี้มี VAT 7%" }).click();
        await field(page, F.net).fill("2500");
        await page.reload();
        await openManual(t);
        await t.waitText("พบข้อมูลที่กรอกค้างไว้");
        assert(await t.visibleText("(ร้านทดสอบดราฟต์ ฿2,500)"), "banner does not show vendor + amount");
        await t.shot("banner");
        await page.getByRole("button", { name: "กู้คืน" }).click();
        assertEq(await field(page, F.supplierTh).inputValue(), "ร้านทดสอบดราฟต์", "restored vendor");
        assertEq(await field(page, F.net).inputValue(), "2,500", "restored total");
        return "banner showed '(ร้านทดสอบดราฟต์ ฿2,500)'; restore refilled the form";
      },
    },
    {
      key: "cap-draft-second-reload",
      area: "Single capture",
      scenario: "Draft still recoverable if the page reloads again before the user answers the banner",
      steps: "Seed a draft → open manual form (banner shows) → check localStorage → reload again without choosing → open manual form",
      expected: "Draft stays in storage until the user picks กู้คืน / ทิ้งไป, so the banner is offered again",
      bug: true,
      open: {
        init: (ctx) => ctx.addInitScript((k) => {
          if (sessionStorage.getItem("seeded")) return;
          sessionStorage.setItem("seeded", "1");
          localStorage.setItem(k, JSON.stringify({ fundType: "เงินสดย่อย", documentType: "บิลเงินสด", documentNumber: "", poNumber: "", billDate: "", supplierNameTh: "ร้านเจ๊หมวย ข้าวมันไก่", supplierNameEn: "", expenseDetail: "ข้าวกล่องประชุมทีม 12 กล่อง", odooCategory: "", accName: "", amountBeforeVat: "720", vatAmount: "0", grandTotal: "720", hasVat: false }));
        }, DRAFT_KEY),
      },
      async run(t) {
        const { page } = t;
        await openManual(t);
        await t.waitText("พบข้อมูลที่กรอกค้างไว้");
        const stored = await page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY);
        await page.reload();
        await openManual(t);
        await page.waitForTimeout(800);
        const again = await t.visibleText("พบข้อมูลที่กรอกค้างไว้");
        assert(stored !== null && again, `draft in localStorage while banner is showing: ${stored === null ? "NO (already deleted)" : "yes"}; banner after second reload: ${again ? "yes" : "NO — draft lost"}`);
        return "draft kept until the user decides";
      },
    },
    {
      key: "cap-big-image",
      area: "Single capture",
      scenario: "Photo larger than 4 MB is shrunk before OCR and before upload",
      steps: "Generate a 4032×3024 JPEG > 4 MB in-test → attach → wait OCR → save → inspect multipart bodies",
      expected: "OCR copy and Drive upload copy are JPEGs ≤ 4,000,000 bytes (smaller than the original); save succeeds",
      timeoutMs: 120e3,
      async run(t) {
        const { page, state, runner } = t;
        runner.extra.bigPhoto ??= await renderBigPhoto(runner.browser);
        const big = runner.extra.bigPhoto;
        assert(big.length > 4_000_000, `generated photo only ${big.length} bytes`);
        await attach(t, [{ name: "IMG_4032.jpg", buffer: big }]);
        await t.waitText("อ่านข้อมูลจากใบเสร็จแล้ว", 60e3);
        const ocrFile = reqs(state, "POST", "/api/ocr")[0].multipart.files[0];
        await saveBtn(page).click();
        await waitSaved(t);
        const upFile = reqs(state, "POST", "/api/upload")[0].multipart.files[0];
        assert(ocrFile.size <= 4_000_000 && ocrFile.size < big.length, `OCR copy ${ocrFile.size} bytes`);
        assert(upFile.size <= 4_000_000, `upload copy ${upFile.size} bytes > 4 MB`);
        assertEq(upFile.contentType, "image/jpeg", "upload content type");
        return `original ${(big.length / 1e6).toFixed(2)} MB → OCR copy ${(ocrFile.size / 1e6).toFixed(2)} MB, Drive copy ${(upFile.size / 1e6).toFixed(2)} MB (image/jpeg); saved`;
      },
    },
    {
      key: "cap-big-pdf",
      area: "Single capture",
      scenario: "PDF larger than 4 MB is refused as soon as it is attached",
      steps: "Attach a 4.3 MB PDF (generated)",
      expected: "'ไฟล์ใหญ่เกิน 4MB …' straight away; no OCR call, no /api/upload, no POST /api/expenses",
      async run(t) {
        const { state } = t;
        await attach(t, [{ name: "big-invoice.pdf", mimeType: "application/pdf", buffer: bigPdf() }]);
        await t.waitText("ไฟล์ใหญ่เกิน 4MB");
        assertEq(reqs(state, "POST", "/api/ocr").length, 0, "OCR calls");
        assertEq(reqs(state, "POST", "/api/upload").length, 0, "upload calls");
        assertEq(reqs(state, "POST", "/api/expenses").length, 0, "POSTs");
        return "too-large message shown at attach time, nothing read, uploaded or saved";
      },
    },
    {
      key: "cap-save-fails",
      area: "Single capture",
      scenario: "Save fails on the server → data kept",
      steps: "Manual bill → POST /api/expenses answers 500 {error} → read message → check form + draft",
      expected: "Error text + 'ข้อมูลที่กรอกไว้ยังอยู่ครบ'; no success dialog; fields and localStorage draft intact",
      open: {
        mocks: {
          override: async ({ p, method, json }) => {
            if (p === "/api/expenses" && method === "POST") { await json({ error: "บันทึกลง Google Sheet ไม่สำเร็จ" }, 500); return true; }
            return false;
          },
        },
      },
      async run(t) {
        const { page } = t;
        await openManual(t);
        await fillManual(page, { billDate: day(1) });
        await field(page, F.beforeVat).fill("500");
        await saveBtn(page).click();
        await t.waitText("บันทึกลง Google Sheet ไม่สำเร็จ — ข้อมูลที่กรอกไว้ยังอยู่ครบ");
        assert(!(await t.visibleText("บันทึกแล้ว")), "success dialog shown on failure");
        assertEq(await field(page, F.total).inputValue(), "535", "total kept");
        const draft = JSON.parse((await page.evaluate((k) => localStorage.getItem(k), DRAFT_KEY)) ?? "{}");
        assertEq(draft.grandTotal, "535", "draft grandTotal");
        return "server error surfaced with keep-data note; form and draft intact";
      },
    },
    {
      key: "cap-too-many-files",
      area: "Batch capture",
      scenario: "More than 20 files rejected on the capture step",
      steps: "Select 21 images at once on แนบไฟล์",
      expected: "Alert 'เลือกได้ครั้งละไม่เกิน 20 ไฟล์ (เลือกมา 21 ไฟล์)'; stays on capture step; no OCR call",
      async run(t) {
        const { state } = t;
        await openCapture(t);
        const files = Array.from({ length: 21 }, (_, i) => ({ name: `r${i + 1}.jpg`, mimeType: "image/jpeg", buffer: t.receipts.rcpttoll }));
        await t.upload(files);
        await t.waitText("เลือกได้ครั้งละไม่เกิน 20 ไฟล์ (เลือกมา 21 ไฟล์)");
        assert(await t.visibleText("เริ่มจากใบเสร็จ"), "left the capture step");
        await t.page.waitForTimeout(500);
        assertEq(state.ocrCount, 0, "OCR calls");
        return "21 files rejected with the count in the message; no OCR";
      },
    },
  ],
};

if (isMain(import.meta.url)) runSuites([suite]);
