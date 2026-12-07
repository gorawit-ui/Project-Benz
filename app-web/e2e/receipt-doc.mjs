/**
 * Receipt-document generator: saved-payee picker, Thai baht text, linking a
 * cash bill (this month and last month), success card scrolled into view.
 *   node e2e/receipt-doc.mjs
 */
import { assert, assertEq, isMain, runSuites } from "./lib/harness.mjs";
import { reqs } from "./lib/mocks.mjs";
import { MONTHS, P, TEMPLATES, TINY_PDF, lastMonthCashBill, Y, M, TODAY, pad } from "./lib/fixtures.mjs";

const MOCKS = { lastMonthRows: [lastMonthCashBill()] };
const BAHT = [
  ["1500", "หนึ่งพันห้าร้อยบาทถ้วน"],
  ["21", "ยี่สิบเอ็ดบาทถ้วน"],
  ["101", "หนึ่งร้อยเอ็ดบาทถ้วน"],
  ["11", "สิบเอ็ดบาทถ้วน"],
  ["1234.5", "หนึ่งพันสองร้อยสามสิบสี่บาทห้าสิบสตางค์"],
  ["2100000", "สองล้านหนึ่งแสนบาทถ้วน"],
  ["1000001", "หนึ่งล้านเอ็ดบาทถ้วน"],
  ["10000000", "สิบล้านบาทถ้วน"],
];

async function openForm(t) {
  await t.go("/receipt-doc/create");
  await t.waitText("สร้างเอกสารรับเงิน (.pdf)", 30e3);
  await t.page.waitForFunction(() => document.querySelectorAll("select option").length > 1, null, { timeout: 15e3 });
}
const detailInput = (page) => page.getByPlaceholder("เช่น ซื้ออุปกรณ์ทำความสะอาด ที่ร้าน 7-Eleven");
const amountInput = (page) => page.locator('input[type="number"]');
const linkSelect = (page) => page.locator("select").filter({ hasText: "ไม่ผูกกับรายการใด" });

async function pickPayee(page, name) {
  const input = page.locator("#payee-name");
  await input.fill("");
  await input.focus();
  await page.getByRole("listbox").waitFor();
  await page.getByRole("listbox").getByRole("option").filter({ hasText: name }).first().locator("button").click();
}

export const suite = {
  name: "receipt document",
  tests: [
    {
      key: "rd-payee-picker",
      area: "Receipt doc",
      scenario: "Saved-payee picker fills name + ID + stored card",
      steps: "Clear ชื่อผู้รับเงิน → focus → list of saved payees → pick นางสาวมาลี",
      expected: "Listbox shows 3 payees with formatted IDs; picking fills the 13-digit ID, shows 'เติมจากชื่อที่บันทึกไว้ · ใช้รูปบัตรเดิม' and the stored-card link",
      open: { mocks: MOCKS },
      async run(t) {
        const { page } = t;
        await openForm(t);
        const input = page.locator("#payee-name");
        await input.fill("");
        await input.focus();
        await page.getByRole("listbox").waitFor();
        assertEq(await page.getByRole("listbox").getByRole("option").count(), 3, "options");
        await t.shot("list");
        await page.getByRole("listbox").getByRole("option").filter({ hasText: TEMPLATES[0].payeeName }).first().locator("button").click();
        assertEq(await input.inputValue(), TEMPLATES[0].payeeName, "name");
        assertEq(await page.locator("#payee-id").inputValue(), TEMPLATES[0].idNumber, "ID");
        await t.waitText("เติมจากชื่อที่บันทึกไว้ · ใช้รูปบัตรเดิม ไม่ต้องแนบใหม่");
        assert(await t.visibleText("ใช้รูปบัตรที่บันทึกไว้"), "stored-card note missing");
        return `3 saved payees listed; picked ${TEMPLATES[0].payeeName} → ID ${TEMPLATES[0].idNumber} + stored card`;
      },
    },
    {
      key: "rd-baht-text",
      area: "Receipt doc",
      scenario: "Thai baht text for the amount",
      steps: `Type each amount: ${BAHT.map((b) => b[0]).join(", ")}`,
      expected: BAHT.map(([n, w]) => `${n} → ${w}`).join("; "),
      async run(t) {
        const { page } = t;
        await openForm(t);
        const wrong = [];
        for (const [n, words] of BAHT) {
          await amountInput(page).fill(n);
          const shown = await page.locator("#rd-amount-words").textContent({ timeout: 2e3 }).catch(() => "");
          if (shown !== words) wrong.push(`${n} → ${shown || "(nothing)"}`);
        }
        assert(!wrong.length, `wrong baht text: ${wrong.join("; ")}`);
        return `all ${BAHT.length} amounts read correctly`;
      },
    },
    {
      key: "rd-link-last-month",
      area: "Receipt doc",
      scenario: "Link last month's cash bill → generate → success card in view",
      steps: `Pick saved payee → detail + 1500 → 'ผูกกับบิลเงินสด' lists this month's ${P}-0151 and last month's ${P}-0120 → pick ${P}-0120 → สร้างเอกสารรับเงิน (.pdf)`,
      expected: `Both cash bills offered; POST multipart has expenseRowId ${P}-0120 + monthTab ${MONTHS[1]} + idCardFileId; success card 'เอกสารพร้อมแล้ว!' scrolled into the viewport; download filename payee_detail_1500บาท_YYYYMMDD.pdf; 'ผูกกับรายการ ${P}-0120 แล้ว'; 'เปิดใน Drive' + 'เปิดโฟลเดอร์รวมหลักฐาน'`,
      open: { mocks: MOCKS },
      async run(t) {
        const { page, state } = t;
        await openForm(t);
        const opts = await linkSelect(page).locator("option").allTextContents();
        assert(opts.some((o) => o.startsWith(`${P}-0151`)), `this month's cash bill missing: ${opts.join(" | ")}`);
        assert(opts.some((o) => o.startsWith(`${P}-0120`)), `last month's cash bill missing: ${opts.join(" | ")}`);
        await pickPayee(page, TEMPLATES[0].payeeName);
        await detailInput(page).fill("ค่าจ้างทำความสะอาดคลังสินค้า WH300 (รายวัน)");
        await amountInput(page).fill("1500");
        await linkSelect(page).selectOption(`${P}-0120`);
        await page.getByRole("button", { name: "สร้างเอกสารรับเงิน (.pdf)" }).click();
        await t.waitText("เอกสารพร้อมแล้ว!");
        await page.waitForTimeout(1200); // smooth scroll
        const box = await page.getByText("เอกสารพร้อมแล้ว!").boundingBox();
        const vp = page.viewportSize();
        await t.shot("success");
        assert(box && box.y >= 0 && box.y + box.height <= vp.height, `success card not in viewport (y=${box?.y}, viewport ${vp.height})`);
        const f = reqs(state, "POST", "/api/receipt-doc")[0].multipart.fields;
        assertEq([f.expenseRowId, f.monthTab, f.idCardFileId, f.amountNumber, f.idNumber], [`${P}-0120`, MONTHS[1], TEMPLATES[0].idCardFileId, "1500", TEMPLATES[0].idNumber], "multipart fields");
        const dl = await page.getByRole("link", { name: "ดาวน์โหลด PDF" }).getAttribute("download");
        assertEq(dl, `${TEMPLATES[0].payeeName}_ค่าจ้างทำความสะอาดคลังสินค้า WH300 (รายวัน)_1500บาท_${Y}${pad(M + 1)}${pad(TODAY)}.pdf`, "download filename");
        assert(await t.visibleText(`ผูกกับรายการ ${P}-0120 แล้ว`), "linked-row confirmation missing");
        assert(await t.visibleText("เปิดใน Drive"), "Drive link missing");
        assert(await t.visibleText("เปิดโฟลเดอร์รวมหลักฐาน"), "bundle link missing");
        return `both cash bills offered; sent ${P}-0120 + ${MONTHS[1]}; success card in view at y=${Math.round(box.y)}; filename OK; link + bundle confirmations`;
      },
    },
    {
      key: "rd-delete-payee",
      area: "Receipt doc",
      scenario: "Delete a saved payee via the confirm dialog",
      steps: "Pick นางสาวมาลี → trash button 'ลบรายชื่อ' → dialog → ยกเลิก → again → ลบรายชื่อ",
      expected: "Dialog (role=dialog) names the payee; cancel sends nothing; confirm sends DELETE /api/payee-templates?payeeName=… and shows the toast; form fields stay filled",
      async run(t) {
        const { page, state } = t;
        await openForm(t);
        await pickPayee(page, TEMPLATES[0].payeeName);
        await page.getByRole("button", { name: "ลบรายชื่อ" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.waitFor();
        assert((await dialog.textContent()).includes(TEMPLATES[0].payeeName), "dialog does not name the payee");
        await t.shot("dialog");
        await dialog.getByRole("button", { name: "ยกเลิก" }).click();
        await dialog.waitFor({ state: "detached" });
        assertEq(reqs(state, "DELETE", "/api/payee-templates").length, 0, "DELETE after cancel");
        await page.getByRole("button", { name: "ลบรายชื่อ" }).click();
        await page.getByRole("dialog").getByRole("button", { name: "ลบรายชื่อ" }).click();
        await t.waitText("ลบชื่อออกจากรายการแล้ว");
        const del = reqs(state, "DELETE", "/api/payee-templates");
        assertEq(del.length, 1, "DELETE requests");
        assertEq(del[0].query.payeeName, TEMPLATES[0].payeeName, "DELETE payeeName");
        assertEq(await page.locator("#payee-id").inputValue(), TEMPLATES[0].idNumber, "ID kept");
        return "cancel → nothing sent; confirm → DELETE with payeeName, toast, fields kept";
      },
    },
    {
      key: "rd-drive-warning",
      area: "Receipt doc",
      scenario: "PDF made but the Drive upload failed",
      steps: "Server answers the PDF with X-Drive-Upload-Error → fill form → สร้างเอกสารรับเงิน (.pdf)",
      expected: "Success group with the amber Drive warning (reason shown) and the download button; no 'เปิดใน Drive'",
      open: {
        mocks: {
          override: async ({ p, route }) => {
            if (p !== "/api/receipt-doc") return false;
            await route.fulfill({
              status: 200,
              contentType: "application/pdf",
              body: TINY_PDF,
              headers: { "X-Drive-Upload-Error": encodeURIComponent("Drive เต็ม"), "X-Doc-Date-Compact": `${Y}${pad(M + 1)}${pad(TODAY)}` },
            });
            return true;
          },
        },
      },
      async run(t) {
        const { page } = t;
        await openForm(t);
        await pickPayee(page, TEMPLATES[0].payeeName);
        await detailInput(page).fill("ค่าแรงขนของ");
        await amountInput(page).fill("300");
        await page.getByRole("button", { name: "สร้างเอกสารรับเงิน (.pdf)" }).click();
        await t.waitText("อัปโหลดขึ้น Drive ไม่สำเร็จ");
        await page.waitForTimeout(1200);
        await t.shot("warning");
        assert(await t.visibleText("Drive เต็ม"), "upload error reason missing");
        assert(await page.getByRole("link", { name: "ดาวน์โหลด PDF" }).isVisible(), "download missing");
        assert(!(await t.visibleText("เปิดใน Drive")), "Drive link shown although the upload failed");
        return "amber warning with reason; download offered; no Drive link";
      },
    },
    {
      key: "rd-required",
      area: "Receipt doc",
      scenario: "Required fields block generating",
      steps: "Clear the payee name, leave detail/amount empty → press สร้างเอกสารรับเงิน",
      expected: "No /api/receipt-doc request; browser validation flags the empty fields",
      async run(t) {
        const { page, state } = t;
        await openForm(t);
        await page.locator("#payee-name").fill("");
        await page.getByRole("button", { name: "สร้างเอกสารรับเงิน (.pdf)" }).click();
        await page.waitForTimeout(500);
        const invalid = await page.evaluate(() => document.querySelectorAll("main form :invalid").length);
        assertEq(reqs(state, "POST", "/api/receipt-doc").length, 0, "requests");
        assert(invalid >= 3, `only ${invalid} invalid fields`);
        return `${invalid} invalid fields, nothing sent`;
      },
    },
  ],
};

if (isMain(import.meta.url)) runSuites([suite]);
