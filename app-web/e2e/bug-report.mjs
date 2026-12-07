/**
 * Floating Billi bug-report sheet: empty message, whitespace-only message,
 * successful send with a screenshot, closing.
 *   node e2e/bug-report.mjs
 */
import { assert, assertEq, isMain, runSuites } from "./lib/harness.mjs";
import { reqs } from "./lib/mocks.mjs";

async function openSheet(t) {
  await t.go("/dashboard");
  await t.waitText("รายการล่าสุด", 30e3);
  await t.page.getByRole("button", { name: "ติดต่อเบนซ์เพื่อแจ้งปัญหา" }).click();
  await t.waitText("แจ้งปัญหา / บัค");
}
const sendBtn = (page) => page.getByRole("button", { name: "ส่ง", exact: true });

export const suite = {
  name: "bug report",
  tests: [
    {
      key: "bug-empty",
      area: "Bug report",
      scenario: "Empty / blank message is not sent",
      steps: "Tap Billi → ส่ง with empty text → type only spaces → send",
      expected: "Empty: browser 'required' blocks it, nothing sent; spaces: 'กรุณาอธิบายปัญหาที่เจอ' error, nothing sent",
      async run(t) {
        const { page, state } = t;
        await openSheet(t);
        await sendBtn(page).click();
        await page.waitForTimeout(300);
        const msg = await page.locator("textarea").evaluate((el) => el.validationMessage);
        await page.locator("textarea").fill("   ");
        await sendBtn(page).click();
        await t.waitText("กรุณาอธิบายปัญหาที่เจอ");
        assertEq(await page.locator("textarea").getAttribute("aria-invalid"), "true", "aria-invalid");
        await t.shot("empty-error");
        assertEq(reqs(state, "POST", "/api/report-bug").length, 0, "requests");
        return `empty → native "${msg}"; spaces → 'กรุณาอธิบายปัญหาที่เจอ'; nothing sent`;
      },
    },
    {
      key: "bug-send",
      area: "Bug report",
      scenario: "Send a report with a screenshot",
      steps: "Tap Billi → type message → attach screenshot → ส่ง",
      expected: "POST /api/report-bug multipart {message, screenshot}; 'ส่งแล้ว ขอบคุณนะ' with Billi; sheet closes by itself",
      async run(t) {
        const { page, state } = t;
        await openSheet(t);
        const text = "OCR อ่านยอดเงินจากบิล 7-Eleven ผิด ได้ 482 แต่ในบิลเขียน 428 บาท";
        await page.locator("textarea").fill(text);
        await page.locator('input[type="file"][accept="image/*"]:not([capture])').last().setInputFiles({ name: "screen.jpg", mimeType: "image/jpeg", buffer: t.receipts.rcpt7eleven });
        await t.waitText("screen.jpg");
        await sendBtn(page).click();
        await t.waitText("ส่งแล้ว ขอบคุณนะ");
        await t.shot("sent");
        const mp = reqs(state, "POST", "/api/report-bug")[0].multipart;
        assertEq(mp.fields.message, text, "message");
        assertEq(mp.files.map((f) => f.name), ["screenshot"], "files");
        await page.getByText("แจ้งปัญหา / บัค").waitFor({ state: "detached", timeout: 5e3 });
        return "message + screenshot posted; success text; sheet auto-closed";
      },
    },
    {
      key: "bug-close",
      area: "Bug report",
      scenario: "Sheet closes via ✕ and backdrop",
      steps: "Open → ✕ → open → tap the dimmed backdrop",
      expected: "Closes both ways; typed text is cleared",
      async run(t) {
        const { page } = t;
        await openSheet(t);
        await t.shot("sheet");
        await page.locator("textarea").fill("draft");
        await page.getByRole("button", { name: "ปิด" }).click();
        await page.getByText("แจ้งปัญหา / บัค").waitFor({ state: "detached" });
        await page.getByRole("button", { name: "ติดต่อเบนซ์เพื่อแจ้งปัญหา" }).click();
        await t.waitText("แจ้งปัญหา / บัค");
        assertEq(await page.locator("textarea").inputValue(), "", "text after reopen");
        await page.mouse.click(10, 10);
        await page.getByText("แจ้งปัญหา / บัค").waitFor({ state: "detached" });
        assert(true, "");
        return "closed via ✕ and backdrop; text cleared";
      },
    },
  ],
};

if (isMain(import.meta.url)) runSuites([suite]);
