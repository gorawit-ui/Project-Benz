/**
 * Screenshots for the user manual (docs/user-guide). Not a test: it drives
 * the same mocked app as the E2E suites (sample data only, no real Sheet or
 * Drive) and saves named PNGs for each step the manual explains.
 *
 *   node e2e/manual-shots.mjs --viewports=mobile --out=<dir>
 */
import { isMain, runSuites } from "./lib/harness.mjs";
import { TEMPLATES, lastMonthCashBill } from "./lib/fixtures.mjs";
import { openCapture } from "./lib/form.mjs";

const receipt = (t) => ({ name: "ใบเสร็จ-ไทวัสดุ.jpg", mimeType: "image/jpeg", buffer: t.receipts.rcptthaiwatsadu });

export const suite = {
  name: "manual screenshots",
  tests: [
    {
      key: "m-01-login",
      area: "Manual",
      scenario: "Login page",
      steps: "Open /login signed out",
      expected: "Login page",
      open: { auth: false },
      async run(t) {
        await t.go("/login");
        await t.waitText("เข้าสู่ระบบด้วย Google");
        await t.page.waitForTimeout(700);
        await t.shot("");
        return "ok";
      },
    },
    {
      key: "m-02-capture",
      area: "Manual",
      scenario: "Capture start",
      steps: "Open /",
      expected: "Capture start",
      async run(t) {
        await openCapture(t);
        await t.page.waitForTimeout(700);
        await t.shot("");
        return "ok";
      },
    },
    {
      key: "m-03-form",
      area: "Manual",
      scenario: "Form after OCR, then success",
      steps: "Attach a receipt, wait for the read, save",
      expected: "Filled form, success dialog",
      async run(t) {
        const { page } = t;
        await openCapture(t);
        await t.upload([receipt(t)]);
        await t.waitText("อ่านข้อมูลจากใบเสร็จแล้ว");
        await t.waitText("ใช้เงินสดย่อยไปแล้ว");
        await page.waitForTimeout(600);
        await t.shot("top");
        await page.getByRole("heading", { name: "ผู้ขายและเอกสาร" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
        await page.waitForTimeout(400);
        await t.shot("seller");
        await page.getByRole("heading", { name: "ยอดเงิน" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
        await page.waitForTimeout(400);
        await t.shot("amounts");
        await page.getByRole("button", { name: "บันทึกรายการ" }).click();
        await t.waitText("บันทึกแล้ว");
        await page.waitForTimeout(500);
        await t.shot("success");
        return "ok";
      },
    },
    {
      key: "m-04-batch",
      area: "Manual",
      scenario: "Batch of 2 bills",
      steps: "Attach two receipts, let both be read",
      expected: "Batch form with ready count",
      async run(t) {
        const { page } = t;
        await openCapture(t);
        await t.upload([
          { name: "A-thaiwatsadu.jpg", mimeType: "image/jpeg", buffer: t.receipts.rcptthaiwatsadu },
          { name: "C-officemate.jpg", mimeType: "image/jpeg", buffer: t.receipts.rcptofficemate },
        ]);
        await t.waitText("อ่านแล้ว 1 จาก 2 ใบ");
        await page.clock.fastForward(15_000);
        await t.waitText("พร้อมบันทึก");
        await page.waitForTimeout(600);
        await t.shot("");
        return "ok";
      },
    },
    {
      key: "m-05-review",
      area: "Manual",
      scenario: "Review list and needs-fix tab",
      steps: "Open /review",
      expected: "Pending list",
      async run(t) {
        const { page } = t;
        await t.go("/review");
        await t.waitText("ตรวจแล้ว", 30e3);
        await page.waitForTimeout(900);
        await t.shot("list");
        await page.getByRole("tab", { name: /ต้องแก้ไข/ }).click();
        await t.waitText("แก้ไขแล้วส่งตรวจใหม่");
        await page.waitForTimeout(700);
        await t.shot("needsfix");
        return "ok";
      },
    },
    {
      key: "m-06-dashboard",
      area: "Manual",
      scenario: "Dashboard and detail panel",
      steps: "Open /dashboard, open the newest row",
      expected: "Dashboard",
      async run(t) {
        const { page } = t;
        await t.go("/dashboard");
        await t.waitText("รอบเดือน", 30e3);
        await page.waitForTimeout(1600);
        await t.shot("top");
        await page.getByRole("heading", { name: "ตัวกรอง" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
        await page.waitForTimeout(500);
        await t.shot("list");
        await page.getByRole("button", { name: /^ดูรายละเอียด/ }).filter({ visible: true }).first().click();
        await page.getByRole("dialog").waitFor();
        await page.waitForTimeout(600);
        await t.shot("detail");
        return "ok";
      },
    },
    {
      key: "m-07-receipt-doc",
      area: "Manual",
      scenario: "Receipt document form",
      steps: "Fill payee, detail and amount",
      expected: "Form",
      open: { mocks: { lastMonthRows: [lastMonthCashBill()] } },
      async run(t) {
        const { page } = t;
        await t.go("/receipt-doc/create");
        await t.waitText("สร้างเอกสารรับเงิน (.pdf)", 30e3);
        await page.waitForFunction(() => document.querySelectorAll("select option").length > 1, null, { timeout: 15e3 });
        const input = page.locator("#payee-name");
        await input.fill("");
        await input.focus();
        await page.getByRole("listbox").waitFor();
        await page.getByRole("listbox").getByRole("option").filter({ hasText: TEMPLATES[0].payeeName }).first().locator("button").click();
        await page.getByPlaceholder("เช่น ซื้ออุปกรณ์ทำความสะอาด ที่ร้าน 7-Eleven").fill("ค่าจ้างทำความสะอาดคลังสินค้า (รายวัน)");
        await page.locator('input[type="number"]').fill("1500");
        await page.waitForTimeout(600);
        await t.shot("form");
        await page.getByRole("heading", { name: "หลักฐานและบิลเงินสด" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
        await page.waitForTimeout(400);
        await t.shot("evidence");
        return "ok";
      },
    },
    {
      key: "m-08-bug",
      area: "Manual",
      scenario: "Report a problem sheet",
      steps: "Press Billi in the header",
      expected: "Bug sheet",
      async run(t) {
        const { page } = t;
        await t.go("/dashboard");
        await t.waitText("รอบเดือน", 30e3);
        await page.getByRole("button", { name: "ติดต่อเบนซ์เพื่อแจ้งปัญหา" }).click();
        await t.waitText("แจ้งปัญหา");
        await page.waitForTimeout(700);
        await t.shot("");
        return "ok";
      },
    },
  ],
};

if (isMain(import.meta.url)) runSuites([suite]);
