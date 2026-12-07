/**
 * Multi-bill (batch) capture: sequential OCR with the app's 15 s pacing
 * (skipped with the fake browser clock), ready count, partial submit,
 * dry-run duplicate 409 → confirm, partial-failure response, late OCR
 * results during a save, and the last leftover bill.
 *   node e2e/batch.mjs
 */
import { assert, assertEq, isMain, runSuites } from "./lib/harness.mjs";
import { reqs } from "./lib/mocks.mjs";
import { OCR_FULL, OCR_PARTIAL, OCR_OFFICEMATE, P, day } from "./lib/fixtures.mjs";
import { openCapture } from "./lib/form.mjs";

const FILES = { A: "A-thaiwatsadu.jpg", B: "B-grab-slip.jpg", C: "C-officemate.jpg" };

/** OCR answer chosen by uploaded file name (request order is not reliable in dev StrictMode). */
const ocrByName = ({ filename }) => {
  if (filename.startsWith("A-")) return { data: OCR_FULL() };
  if (filename.startsWith("B-")) return { data: OCR_PARTIAL() };
  if (filename.startsWith("C-")) return { data: OCR_OFFICEMATE() };
  return null;
};

/** One bill's <section> (an accordion card on mobile; list item + detail panel on desktop). */
const card = (page, filename) => page.locator(`section[data-bill="${filename}"]`);

/**
 * Makes a bill's fields visible before a test types into them: on desktop
 * only the selected bill's fields are shown (list + detail), on mobile a
 * folded bill is opened again.
 */
async function openBill(page, filename) {
  const c = card(page, filename);
  if (!(await c.locator("[data-bill-fields]").isVisible())) await c.locator("[data-bill-toggle]").click();
  await c.locator("[data-bill-fields]").waitFor({ state: "visible" });
  return c;
}

/** Attach files on the capture step and step the fake clock through the 15 s OCR pacing until every read is done. */
async function startBatch(t, order = ["A", "B", "C"], { readAll = true } = {}) {
  const { page } = t;
  await openCapture(t);
  const buf = { A: t.receipts.rcptthaiwatsadu, B: t.receipts.rcptgrab, C: t.receipts.rcptofficemate };
  await t.upload(order.map((k) => ({ name: FILES[k], mimeType: "image/jpeg", buffer: buf[k] })));
  await t.waitText(`อ่านแล้ว 1 จาก ${order.length} ใบ`);
  await t.shot("progress");
  const reads = readAll ? order.length : 2;
  for (let done = 1; done < reads; done++) {
    await page.clock.fastForward(15_000); // the app's own OCR_MIN_INTERVAL_MS
    await t.waitText(done + 1 === order.length ? "พร้อมบันทึก" : `อ่านแล้ว ${done + 1} จาก ${order.length} ใบ`);
  }
}

/** A control inside a bill card, by its row label (FieldRow label[for]). */
const bfield = (cardLoc, label) => cardLoc.getByLabel(label, { exact: true });

const saveButton = (page) => page.locator('main form button[type="submit"]');

/**
 * The batch form's inputs carry `required`, so the browser's own validation
 * refuses to submit while ANY bill (even one the app would skip) has an empty
 * required field — see test batch-partial-submit. To reach the app's submit
 * logic behind that, these tests switch native validation off on the <form>
 * (DOM only, app code untouched) before pressing the button.
 */
async function pressSaveBypassingNativeValidation(page) {
  await page.evaluate(() => { document.querySelector("main form").noValidate = true; });
  await saveButton(page).click();
}

export const suite = {
  name: "batch capture",
  tests: [
    {
      key: "batch-partial-submit",
      area: "Batch capture",
      scenario: "Partial submit: save the 2 ready bills while the 3rd is incomplete",
      steps: "Attach 3 receipts (A full, B low-confidence partial, C full) → wait for reads (fake clock skips 15 s pacing) → press บันทึก 2 บิลที่พร้อม และผ่านอัตโนมัติ",
      expected: "The 2 ready bills are checked/uploaded/saved; the incomplete bill B stays on screen",
      bug: true,
      timeoutMs: 120e3,
      open: { mocks: { ocr: ocrByName } },
      async run(t) {
        const { page, state } = t;
        await startBatch(t);
        await t.waitText("พร้อมบันทึก 2 จาก 3 บิล");
        await saveButton(page).click();
        await page.waitForTimeout(1500);
        const sent = reqs(state, "POST", "/api/expenses/batch").length;
        const invalid = await page.evaluate(() => {
          const els = [...document.querySelectorAll("main form :invalid")].filter((el) => el.tagName !== "FORM");
          return { count: els.length, first: els[0] ? `${els[0].id} in "${els[0].closest("section")?.dataset.bill}" — ${els[0].validationMessage}` : "" };
        });
        await t.shot("blocked");
        assert(sent > 0, `button is enabled and says 2 bills are ready, but pressing it sends nothing: the browser's required-field validation blocks the submit (${invalid.count} empty required fields; first: ${invalid.first}). The app's own partial-submit logic never runs`);
        return `${sent} batch requests sent`;
      },
    },
    {
      key: "batch-partial-submit-logic",
      area: "Batch capture",
      scenario: "3 files → sequential OCR → 2 ready → partial submit (app logic, native validation bypassed)",
      steps: "Attach 3 receipts (A full, B low-confidence partial, C full) → watch overlay progress (fake clock skips 15 s pacing) → check ready count → press บันทึก 2 บิลที่พร้อม with the form's native validation switched off (see batch-partial-submit) → inspect dry-run, uploads, batch POST → ตรวจบิลที่เหลือต่อ",
      expected: "Overlay 'อ่านแล้ว 1/2 จาก 3'; 'พร้อมบันทึก 2 จาก 3 บิล' + 'ต้องตรวจเพิ่ม 1 ใบ'; dry-run of 2 items with no upload first; then exactly 2 uploads + POST with receiptFileLinks, numeric amounts, confirmDuplicates false; dialog says 2 saved as ตรวจแล้ว and the rest stays; B remains on screen",
      timeoutMs: 120e3,
      open: { mocks: { ocr: ocrByName } },
      async run(t) {
        const { page, state } = t;
        await startBatch(t);
        await t.waitText("พร้อมบันทึก 2 จาก 3 บิล");
        assert(await t.visibleText("ต้องตรวจเพิ่ม 1 ใบ"), "not-ready badge missing");
        assert(await t.visibleText("ยอดรวมของบิลที่พร้อม ฿4,119.5"), "ready total (1,979.5 + 2,140) not shown");
        assertEq((await saveButton(page).textContent()).trim(), "บันทึก 2 บิลที่พร้อม และผ่านอัตโนมัติ", "button label");
        assert(await (await openBill(page, FILES.B)).getByText("อ่านได้ไม่ชัด").first().isVisible(), "B low-confidence text missing");
        await t.shot("ready", { fullPage: true });
        await pressSaveBypassingNativeValidation(page);
        await t.waitText("บันทึก 2 บิลแล้ว");
        const batch = reqs(state, "POST", "/api/expenses/batch");
        assertEq(batch.length, 2, "batch POSTs (dry run + save)");
        assertEq(batch[0].json.dryRun, true, "first call is dryRun");
        assertEq(batch[0].json.items.length, 2, "dry-run items");
        const uploads = reqs(state, "POST", "/api/upload");
        assertEq(uploads.length, 2, "uploads");
        assert(uploads.every((u) => u.t >= batch[0].t), "an upload happened before the dry-run check");
        const items = batch[1].json.items;
        assertEq(batch[1].json.confirmDuplicates, false, "confirmDuplicates");
        assertEq(items.map((i) => i.supplierNameTh), [OCR_FULL().supplierNameTh, OCR_OFFICEMATE().supplierNameTh], "saved bills");
        assert(items.every((i) => typeof i.grandTotal === "number" && typeof i.amountBeforeVat === "number" && typeof i.vatAmount === "number"), "amounts not numeric");
        assert(items.every((i) => /drive\.google\.com\/file\/d\/upl/.test(i.receiptFileLink)), "receiptFileLink missing");
        assert(new Set(items.map((i) => i.receiptFileLink)).size === 2, "receipt links not distinct");
        assert(await t.visibleText("ส่วนที่เหลือยังอยู่ในหน้านี้"), "partial-save wording missing");
        await t.shot("saved");
        await page.getByRole("button", { name: "ตรวจบิลที่เหลือต่อ" }).click();
        await t.waitText("ตรวจข้อมูล 1 เอกสารก่อนบันทึก");
        assert(await card(page, FILES.B).isVisible(), "B no longer on screen");
        return "progress 1→2→3 of 3; ready 2/3 (฿4,119.5); dry-run(2) → 2 uploads → save(2) with distinct links + numeric amounts; B kept on screen";
      },
    },
    {
      key: "batch-last-bill",
      area: "Batch capture",
      scenario: "After a partial save, the one leftover bill can still be saved",
      steps: "Partial-save 2 of 3 as above → complete the remaining bill B (vendor, doc no, date, category) → press save",
      expected: "The leftover bill can be submitted (the dialog promised 'ให้ตรวจและส่งต่อได้')",
      bug: true,
      timeoutMs: 120e3,
      open: { mocks: { ocr: ocrByName } },
      async run(t) {
        const { page } = t;
        await startBatch(t);
        await pressSaveBypassingNativeValidation(page);
        await page.getByRole("button", { name: "ตรวจบิลที่เหลือต่อ" }).click();
        const b = await openBill(page, FILES.B);
        await bfield(b, "ชื่อซัพพลายเออร์ (ไทย)").fill("แกร็บ");
        await bfield(b, "เลขที่เอกสาร").fill("A-7HKQ2M3XWZ");
        await bfield(b, "วันที่ในบิล").fill(day(0));
        const cat = b.locator('input[role="combobox"]').first();
        await cat.click();
        await cat.fill("เดินทาง");
        await b.getByRole("listbox").getByRole("option").filter({ hasText: "ค่าใช้จ่ายในการเดินทาง" }).first().locator("button").click();
        await t.waitText("พร้อมบันทึก 1 จาก 1 บิล");
        const label = (await saveButton(page).textContent()).trim();
        const disabled = await saveButton(page).isDisabled();
        await page.getByText("พร้อมบันทึก 1 จาก 1 บิล").evaluate((el) => el.scrollIntoView({ block: "center" }));
        assert(!disabled, `bill is complete but the only button is disabled: "${label}" — no way to save it from this screen`);
        return `button "${label}" enabled`;
      },
    },
    {
      key: "batch-dup-confirm",
      area: "Batch capture",
      scenario: "Dry-run duplicate (409) → red badge + confirm button → confirmed submit",
      steps: "3 files, 2 ready → save → dry-run answers 409 {duplicates:[{index:1,label}]} → check badge/message/button → press ยืนยันบันทึก",
      expected: "No upload before confirming; red block 'อาจซ้ำกับ GM-0141' on bill C, duplicate notice in the save bar; message explains; button 'ยืนยันบันทึก 2 บิล (รวมบิลที่อาจซ้ำ)'; confirm uploads and posts with confirmDuplicates:true (no second dry run)",
      timeoutMs: 120e3,
      open: {
        mocks: {
          ocr: ocrByName,
          override: async ({ p, rec, json }) => {
            if (p === "/api/expenses/batch" && rec.json?.dryRun) {
              await json({ error: "พบ 1 บิลที่อาจซ้ำ", duplicates: [{ index: 1, matchId: `${P}-0141`, label: `อาจซ้ำกับ ${P}-0141` }], fundTypes: [] }, 409);
              return true;
            }
            return false;
          },
        },
      },
      async run(t) {
        const { page, state } = t;
        await startBatch(t);
        await pressSaveBypassingNativeValidation(page);
        await t.waitText("บิลอาจซ้ำกับรายการเดิม");
        assertEq(reqs(state, "POST", "/api/upload").length, 0, "uploads before confirm");
        assert(await card(page, FILES.C).getByText(`อาจซ้ำกับ ${P}-0141`, { exact: true }).isVisible(), "badge not on bill C");
        assert(!(await card(page, FILES.A).getByText("อาจซ้ำกับ").count()), "badge on bill A too");
        assert(await t.visibleText("ตรวจรายการที่ 3 ก่อนยืนยันบันทึก"), "save-bar notice does not point at bill 3");
        assertEq((await saveButton(page).textContent()).trim(), "ยืนยันบันทึก 2 บิล (รวมบิลที่อาจซ้ำ)", "button label");
        await card(page, FILES.C).getByText("อาจซ้ำกับ").evaluate((el) => el.scrollIntoView({ block: "center" }));
        await t.shot("badge");
        await saveButton(page).click();
        await t.waitText("บันทึก 2 บิลแล้ว");
        const batch = reqs(state, "POST", "/api/expenses/batch");
        assertEq(batch.map((b) => Boolean(b.json.dryRun)), [true, false], "dryRun flags");
        assertEq(batch[1].json.confirmDuplicates, true, "confirmDuplicates");
        return "409 → badge on C only, explanation, confirm button; confirm sent one save with confirmDuplicates:true after 2 uploads";
      },
    },
    {
      key: "batch-dup-edit-amount",
      area: "Batch capture",
      scenario: "After a duplicate flag, editing the flagged bill's total re-checks instead of confirming",
      steps: "Get the 409 duplicate badge on bill C → change C's ยอดรวม to 2,150 → read badge/button → press the button",
      expected: "Editing clears the badge and the next press runs a fresh dry-run check (as editing any other field does)",
      bug: true,
      timeoutMs: 120e3,
      open: {
        mocks: {
          ocr: ocrByName,
          override: async ({ p, rec, json, state }) => {
            if (p === "/api/expenses/batch" && rec.json?.dryRun && !state.dupServed) {
              state.dupServed = true;
              await json({ error: "dup", duplicates: [{ index: 1, matchId: `${P}-0141`, label: `อาจซ้ำกับ ${P}-0141` }], fundTypes: [] }, 409);
              return true;
            }
            return false;
          },
        },
      },
      async run(t) {
        const { page, state } = t;
        await startBatch(t);
        await pressSaveBypassingNativeValidation(page);
        await t.waitText("บิลอาจซ้ำกับรายการเดิม");
        await (await openBill(page, FILES.C)).getByLabel("ยอดรวม", { exact: true }).fill("2150");
        const badge = await card(page, FILES.C).getByText("อาจซ้ำกับ").count();
        const label = (await saveButton(page).textContent()).trim();
        await card(page, FILES.C).getByLabel("ยอดรวม", { exact: true }).evaluate((el) => el.scrollIntoView({ block: "center" }));
        await t.shot("after-edit");
        await saveButton(page).click();
        await t.waitText("บันทึก 2 บิลแล้ว");
        const batch = reqs(state, "POST", "/api/expenses/batch");
        const flags = batch.map((b) => (b.json.dryRun ? "dryRun" : `save(confirmDuplicates=${b.json.confirmDuplicates})`));
        assert(badge === 0 && flags.length === 3 && flags[1] === "dryRun", `after editing the total: badge still shown=${badge > 0}, button "${label}"; requests: ${flags.join(" → ")} — the edited bill was saved as a confirmed duplicate without a re-check`);
        return `requests ${flags.join(" → ")}`;
      },
    },
    {
      key: "batch-partial-failure",
      area: "Batch capture",
      scenario: "Server saves only part of the batch (500 with rows[])",
      steps: "2 ready → save → batch POST answers 500 {error:'บันทึกได้ 1 จาก 2 บิล…', rows:[bill A]} → close dialog → inspect page",
      expected: "Saved bill A removed, bill C (failed) and B stay on screen; the server's error is shown so C can be resent",
      timeoutMs: 120e3,
      open: {
        mocks: {
          ocr: ocrByName,
          override: async ({ p, rec, json }) => {
            if (p === "/api/expenses/batch" && !rec.json?.dryRun) {
              const first = rec.json.items[0];
              await json({ error: "บันทึกได้ 1 จาก 2 บิล ส่วนที่เหลือบันทึกไม่สำเร็จ — ลองส่งอีกครั้งเฉพาะบิลที่เหลือ", rows: [{ ...first, id: `${P}-0160`, status: "ตรวจแล้ว" }] }, 500);
              return true;
            }
            return false;
          },
        },
      },
      async run(t) {
        const { page } = t;
        await startBatch(t);
        await pressSaveBypassingNativeValidation(page);
        await t.waitText("บันทึก 1 บิลแล้ว");
        const dialogTitle = await page.getByRole("dialog").locator("h2").textContent();
        await t.shot("dialog");
        await page.getByRole("button", { name: "ตรวจบิลที่เหลือต่อ" }).click();
        await t.waitText("ตรวจข้อมูล 2 เอกสารก่อนบันทึก");
        assert(!(await card(page, FILES.A).count()), "saved bill A still on screen");
        assert(await card(page, FILES.C).isVisible(), "failed bill C missing");
        assert(await t.visibleText("บันทึกได้ 1 จาก 2 บิล"), "server error not shown");
        t.note(`dialog title on a partial failure reads "${dialogTitle}"`);
        return "A dropped, B + C kept, server error shown";
      },
    },
    {
      key: "batch-late-ocr",
      area: "Batch capture",
      scenario: "An OCR result that lands while a partial save is in flight is kept",
      steps: "Order A, C, B → after A+C are read, dismiss overlay and save (save POST is slow) → while it is pending, fast-forward so B's OCR runs and lands → after save completes, look at bill B",
      expected: "Bill B keeps its OCR result ('อ่านได้ไม่ชัด', Grab, 312) after the save of A + C",
      bug: true,
      timeoutMs: 120e3,
      open: { mocks: { ocr: ocrByName, delayMs: { "POST /api/expenses/batch": 2500 } } },
      async run(t) {
        const { page, state } = t;
        await startBatch(t, ["A", "C", "B"], { readAll: false });
        await page.getByRole("button", { name: "ปิดหน้าต่างนี้ แล้วกรอกเองระหว่างรอ" }).click();
        await t.waitText("พร้อมบันทึก 2 จาก 3 บิล");
        await pressSaveBypassingNativeValidation(page);
        // Wait for the real (non-dry-run) save to be in flight.
        await page.waitForFunction(() => true);
        for (let i = 0; i < 100 && !reqs(state, "POST", "/api/expenses/batch").some((r) => !r.json?.dryRun); i++) await page.waitForTimeout(100);
        await page.clock.fastForward(15_000);
        // B's fields may be hidden (desktop shows the selected bill only): wait for the text to land, not to be on screen.
        await card(page, FILES.B).getByText("อ่านได้ไม่ชัด").first().waitFor({ state: "attached", timeout: 10e3 });
        const readDuringSave = true;
        await t.waitText("บันทึก 2 บิลแล้ว", 20e3);
        await page.getByRole("button", { name: "ตรวจบิลที่เหลือต่อ" }).click();
        await page.waitForTimeout(500);
        const b = await openBill(page, FILES.B);
        const text = await b.innerText();
        const en = await bfield(b, "ชื่อซัพพลายเออร์ (English)").inputValue();
        await t.shot("after-save", { fullPage: true });
        assert(!text.includes("กำลังอ่านบิล") && en === "Grab", `B's OCR landed during the save (seen=${readDuringSave}) but after the save B shows "${text.includes("กำลังอ่านบิล") ? "กำลังอ่านบิล..." : "?"}" with supplier EN "${en}" — the result was overwritten and B is stuck reading`);
        return "B kept its OCR result";
      },
    },
  ],
};

if (isMain(import.meta.url)) runSuites([suite]);
