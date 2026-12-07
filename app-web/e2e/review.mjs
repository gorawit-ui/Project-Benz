/**
 * Review page: pending list, duplicate badge, bulk approve, ต้องแก้ไข needs a
 * reason, the ต้องแก้ไข tab + edit dialog (PATCH), receipt lightbox.
 *   node e2e/review.mjs
 */
import { assert, assertEq, isMain, runSuites } from "./lib/harness.mjs";
import { reqs } from "./lib/mocks.mjs";
import { MONTHS, P, baseRows, row, CAT, ACC, PEOPLE, lastMonthDay } from "./lib/fixtures.mjs";

const crossMonthItem = () => ({
  monthTab: MONTHS[1],
  row: { ...row({ id: `${P}-0118`, billDate: lastMonthDay(20), status: "ต้องแก้ไข", fund: "เงินสดย่อย", doc: "ใบเสร็จรับเงิน", docNo: "CP-2210", th: "ร้านถ่ายเอกสารสามย่าน", detail: "ถ่ายเอกสารและเข้าเล่มคู่มือพนักงาน 20 ชุด", cat: CAT.paper, acc: ACC.stationery, total: 1250, vat: false, receipt: "rcpttoll", note: "ยอดในระบบไม่ตรงกับบิล (บิล 1,520 บาท) กรุณาแก้ยอด" }), reviewedBy: PEOPLE.sirirat },
});
const MOCKS = { needsFixExtra: [crossMonthItem()] };

const rows = baseRows();
const pending = rows.filter((r) => r.status === "รอตรวจ");
/** The bill's list card (mobile: the whole card; desktop: the entry in the left-hand list). */
const rowCard = (page, id) => page.locator(`[data-review-card="${id}"]`);
/** Where the bill's fields, หมายเหตุ and actions are: the card on mobile, the right-hand preview on desktop (chosen first). */
async function rowDetail(page, id) {
  const d = page.locator(`[data-review-detail="${id}"]`);
  if (!(await d.count())) await rowCard(page, id).locator("button[aria-pressed]").click();
  await d.waitFor();
  return d;
}
const needsFixCard = (page, id) => page.locator(`[data-needs-fix-card="${id}"]`);
const statusPosts = (state) => reqs(state, "POST", /^\/api\/expenses\/[^/]+\/status$/);

async function openReview(t) {
  await t.go("/review");
  await t.waitText(pending[0].supplierNameTh, 30e3);
}

export const suite = {
  name: "review",
  tests: [
    {
      key: "rev-list",
      area: "Review",
      scenario: "Pending list renders with tabs and duplicate badge",
      steps: "Open /review",
      expected: "5 รอตรวจ cards; tab รอตรวจ selected, 'ต้องแก้ไข (2)' tab; 'อาจซ้ำกับ GM-0141' badge on GM-0149; receipt thumbnails",
      open: { mocks: MOCKS },
      async run(t) {
        const { page } = t;
        await openReview(t);
        for (const r of pending) assert(await rowCard(page, r.id).isVisible(), `card ${r.id} missing`);
        assertEq(await page.getByRole("tab", { name: "รอตรวจ" }).getAttribute("aria-selected"), "true", "รอตรวจ tab selected");
        await page.getByRole("tab", { name: "ต้องแก้ไข (2)" }).waitFor();
        assert(await rowCard(page, `${P}-0149`).getByText(`อาจซ้ำกับ ${P}-0141`).isVisible(), "duplicate badge missing on 0149");
        assert(await t.visibleText("เลือกทั้งหมด (5 รายการ)"), "select-all label");
        const imgs = await page.locator('img[alt="ใบเสร็จ"]').count();
        await t.shot("list", { fullPage: true });
        return `5 pending cards, tabs OK, duplicate badge on ${P}-0149, ${imgs} receipt thumbnails`;
      },
    },
    {
      key: "rev-bulk-approve",
      area: "Review",
      scenario: "Bulk select + approve",
      steps: "Tick 2 cards → check counter → ตรวจแล้วที่เลือก (2) → also try select-all on/off",
      expected: "'เลือกแล้ว 2/5'; 2 status POSTs {status:'ตรวจแล้ว', monthTab}; toast 'ตรวจแล้วเรียบร้อย 2 รายการ'; 3 cards left; select-all toggles 3/3 ↔ none",
      open: { mocks: MOCKS },
      async run(t) {
        const { page, state } = t;
        await openReview(t);
        await page.getByLabel(`เลือกรายการของ ${pending[0].supplierNameTh}`).check();
        await page.getByLabel(`เลือกรายการของ ${pending[2].supplierNameTh}`).check();
        await t.waitText("เลือกแล้ว 2/5");
        await page.getByRole("button", { name: "ตรวจแล้วที่เลือก (2)" }).click();
        await t.waitText("ตรวจแล้วเรียบร้อย 2 รายการ");
        await t.shot("toast");
        const posts = statusPosts(state);
        assertEq(posts.map((p) => decodeURIComponent(p.path.split("/")[3])).sort(), [pending[0].id, pending[2].id].sort(), "approved ids");
        assert(posts.every((p) => p.json.status === "ตรวจแล้ว" && p.json.monthTab === MONTHS[0]), "status/monthTab in body");
        await t.waitText("เลือกทั้งหมด (3 รายการ)");
        await page.getByText("เลือกทั้งหมด (3 รายการ)").click();
        await t.waitText("เลือกแล้ว 3/3");
        await page.getByText("เลือกแล้ว 3/3").click();
        await t.waitText("เลือกทั้งหมด (3 รายการ)");
        return "2 approved in parallel with correct bodies; toast; 3 left; select-all toggles";
      },
    },
    {
      key: "rev-bulk-partial-fail",
      area: "Review",
      scenario: "Bulk approve where one row fails tells the reviewer",
      steps: "Status POST for GM-0150 answers 500 → tick GM-0151 + GM-0150 → ตรวจแล้วที่เลือก (2)",
      expected: "Error 'อนุมัติไม่สำเร็จ 1 จาก 2 รายการ …' stays visible; GM-0150 still pending",
      bug: true,
      open: {
        mocks: {
          ...MOCKS,
          override: async ({ p, json }) => {
            if (p === `/api/expenses/${P}-0150/status`) { await json({ error: "Sheets error" }, 500); return true; }
            return false;
          },
        },
      },
      async run(t) {
        const { page } = t;
        await openReview(t);
        await page.getByLabel(`เลือกรายการของ ${pending[0].supplierNameTh}`).check();
        await page.getByLabel(`เลือกรายการของ ${pending[1].supplierNameTh}`).check();
        await page.getByRole("button", { name: "ตรวจแล้วที่เลือก (2)" }).click();
        await t.waitText("ตรวจแล้วเรียบร้อย 1 รายการ");
        await page.waitForTimeout(800);
        const err = await t.visibleText("อนุมัติไม่สำเร็จ 1 จาก 2");
        await t.shot("after");
        assert(err, "toast says 'ตรวจแล้วเรียบร้อย 1 รายการ' but the failure message 'อนุมัติไม่สำเร็จ 1 จาก 2 รายการ' is never visible (cleared by the reload)");
        return "failure message visible";
      },
    },
    {
      key: "rev-needs-fix-reason",
      area: "Review",
      scenario: "ต้องแก้ไข requires a reason",
      steps: "Press ต้องแก้ไข on GM-0151 with empty หมายเหตุ → then type a reason and press again → open ต้องแก้ไข tab",
      expected: "Inline error 'ใส่เหตุผลที่ต้องแก้ไขในช่องหมายเหตุก่อน', no request; with reason: POST {status:'ต้องแก้ไข', note}; toast; card leaves รอตรวจ; tab count 3 and reason shown there",
      open: { mocks: MOCKS },
      async run(t) {
        const { page, state } = t;
        await openReview(t);
        const c = await rowDetail(page, pending[0].id);
        await c.getByRole("button", { name: "ต้องแก้ไข", exact: true }).click();
        await t.waitText("ใส่เหตุผลที่ต้องแก้ไขในช่องหมายเหตุก่อน");
        await page.waitForTimeout(300);
        assertEq(statusPosts(state).length, 0, "status POSTs without reason");
        await c.getByRole("button", { name: "ต้องแก้ไข", exact: true }).scrollIntoViewIfNeeded();
        await t.shot("error");
        const reason = "ยอดในใบเสร็จไม่ตรงกับที่กรอก กรุณาตรวจใหม่";
        await page.getByLabel(`หมายเหตุสำหรับ ${pending[0].id}`).fill(reason);
        await c.getByRole("button", { name: "ต้องแก้ไข", exact: true }).click();
        await t.waitText("ส่งกลับให้แก้ไขแล้ว");
        const post = statusPosts(state)[0];
        assertEq([post.json.status, post.json.note], ["ต้องแก้ไข", reason], "body");
        await page.getByRole("tab", { name: "ต้องแก้ไข (3)" }).click();
        await t.waitText(reason);
        return "blocked without reason (no request); sent with reason; tab shows (3) with the reason";
      },
    },
    {
      key: "rev-edit-dialog",
      area: "Review",
      scenario: "ต้องแก้ไข tab → edit dialog → PATCH → back to รอตรวจ",
      steps: "Open ต้องแก้ไข tab → check reasons (incl. last month's bill) → แก้ไขแล้วส่งตรวจใหม่ on GM-0144 → change ยอดรวม to 1,900 → save",
      expected: "Each item shows 'เหตุผล: …' and its month; dialog shows the reason; PATCH /api/expenses/GM-0144 {monthTab, fields.grandTotal:1900 (number)}; dialog closes, toast, item leaves the tab and appears under รอตรวจ",
      open: { mocks: MOCKS },
      async run(t) {
        const { page, state } = t;
        await openReview(t);
        await page.getByRole("tab", { name: "ต้องแก้ไข (2)" }).click();
        await t.waitText("แก้ไขแล้วส่งตรวจใหม่");
        const nf = rows.find((r) => r.status === "ต้องแก้ไข");
        assert(await t.visibleText(nf.note), "0144 reason missing");
        assert(await t.visibleText("ยอดในระบบไม่ตรงกับบิล"), "cross-month reason missing");
        assert(await needsFixCard(page, `${P}-0118`).locator("dd", { hasText: MONTHS[1] }).isVisible(), "cross-month item month label missing");
        await t.shot("tab", { fullPage: true });
        await needsFixCard(page, nf.id).getByRole("button", { name: "แก้ไขแล้วส่งตรวจใหม่" }).click();
        const dlg = page.getByRole("dialog", { name: `แก้ไขรายการ ${nf.id}` });
        await dlg.waitFor();
        assert(await dlg.getByText(nf.note).isVisible(), "reason not shown in dialog");
        await dlg.getByLabel("ยอดรวม", { exact: true }).fill("1900");
        await t.shot("dialog");
        await dlg.getByRole("button", { name: "บันทึกการแก้ไขและส่งตรวจใหม่" }).click();
        await t.waitText("แก้ไขแล้ว ส่งกลับไปรอตรวจ");
        assert(!(await dlg.count()), "dialog still open");
        const patch = reqs(state, "PATCH", `/api/expenses/${nf.id}`)[0];
        assert(patch, "no PATCH");
        assertEq([patch.json.monthTab, patch.json.fields.grandTotal, typeof patch.json.fields.amountBeforeVat], [MONTHS[0], 1900, "number"], "PATCH body");
        await page.waitForTimeout(500);
        assert(!(await needsFixCard(page, nf.id).count()), "edited item still in ต้องแก้ไข tab");
        await page.getByRole("tab", { name: /^รอตรวจ/ }).click();
        await t.waitText(nf.supplierNameTh);
        return "reasons + months shown; PATCH with numeric fields; dialog closed; item moved back to รอตรวจ";
      },
    },
    {
      key: "rev-edit-escape",
      area: "Review",
      scenario: "Edit dialog closes with Escape / ✕ without saving",
      steps: "Open the edit dialog → Escape → open again → ✕ (ปิด)",
      expected: "Dialog closes both ways; no PATCH sent; focus starts on the first field",
      open: { mocks: MOCKS },
      async run(t) {
        const { page, state } = t;
        await openReview(t);
        await page.getByRole("tab", { name: /ต้องแก้ไข/ }).click();
        await page.getByRole("button", { name: "แก้ไขแล้วส่งตรวจใหม่" }).first().click();
        const dlg = page.getByRole("dialog");
        await dlg.waitFor();
        const focusedTag = await page.evaluate(() => document.activeElement?.tagName);
        await page.keyboard.press("Escape");
        await dlg.waitFor({ state: "detached" });
        await page.getByRole("button", { name: "แก้ไขแล้วส่งตรวจใหม่" }).first().click();
        await dlg.waitFor();
        await dlg.getByRole("button", { name: "ปิด" }).click();
        await dlg.waitFor({ state: "detached" });
        assertEq(reqs(state, "PATCH", /.*/).length, 0, "PATCH count");
        assertEq(focusedTag, "SELECT", "initial focus");
        return "Escape and ✕ close without saving; initial focus on ประเภทเงิน";
      },
    },
    {
      key: "rev-lightbox",
      area: "Review",
      scenario: "Receipt lightbox opens and closes",
      steps: "Press ดูใบเสร็จ on the first card → check image → ปิด → open again → Escape",
      expected: "Full-screen dialog with the receipt image; closes with ปิด and with Escape; page scroll locked while open",
      open: { mocks: MOCKS },
      async run(t) {
        const { page } = t;
        await openReview(t);
        await page.getByRole("button", { name: "ดูใบเสร็จ" }).first().click();
        const dlg = page.getByRole("dialog", { name: "ใบเสร็จ" });
        await dlg.waitFor();
        await page.waitForFunction(() => [...document.querySelectorAll('[role=dialog] img')].every((i) => i.complete && i.naturalWidth > 0));
        const locked = await page.evaluate(() => document.body.style.overflow);
        await t.shot("open");
        await dlg.getByRole("button", { name: "ปิด" }).click();
        await dlg.waitFor({ state: "detached" });
        await page.getByRole("button", { name: "ดูใบเสร็จ" }).first().click();
        await dlg.waitFor();
        await page.keyboard.press("Escape");
        await dlg.waitFor({ state: "detached" });
        assertEq(locked, "hidden", "body scroll lock");
        return "image loaded; closed via ปิด and Escape; body scroll locked while open";
      },
    },
    {
      key: "rev-lightbox-backdrop",
      area: "Review",
      scenario: "Receipt lightbox closes when the dark backdrop around the image is tapped",
      steps: "Open the lightbox → tap the dark area near the bottom-left corner (outside the image)",
      expected: "Lightbox closes (ReceiptViewer comment: 'clicking the backdrop still does')",
      bug: true,
      open: { mocks: MOCKS },
      async run(t) {
        const { page } = t;
        await openReview(t);
        await page.getByRole("button", { name: "ดูใบเสร็จ" }).first().click();
        const dlg = page.getByRole("dialog", { name: "ใบเสร็จ" });
        await dlg.waitFor();
        const vp = page.viewportSize();
        await page.mouse.click(10, vp.height - 10);
        await page.waitForTimeout(400);
        const stillOpen = await dlg.count();
        assert(!stillOpen, "tapping the backdrop outside the image does nothing — only the ปิด button / Escape close it (the image wrapper covers the whole backdrop and stops the click)");
        return "closed";
      },
    },
    {
      key: "rev-empty",
      area: "Review",
      scenario: "Nothing to review / nothing to fix shows the empty illustrations",
      steps: "GET /api/expenses answers no rows and needs-fix no items → open /review → open ต้องแก้ไข tab",
      expected: "'ตรวจครบทุกรายการแล้ว' empty state; ต้องแก้ไข tab shows 'ไม่มีรายการที่ต้องแก้ไข'",
      open: {
        mocks: {
          override: async ({ p, method, json }) => {
            if (p === "/api/expenses" && method === "GET") { await json({ rows: [] }); return true; }
            if (p === "/api/expenses/needs-fix") { await json({ items: [] }); return true; }
            return false;
          },
        },
      },
      async run(t) {
        const { page } = t;
        await t.go("/review");
        await t.waitText("ตรวจครบทุกรายการแล้ว", 30e3);
        await t.shot("pending");
        await page.getByRole("tab", { name: /ต้องแก้ไข/ }).click();
        await t.waitText("ไม่มีรายการที่ต้องแก้ไข");
        await t.shot("needs-fix");
        return "both empty states shown";
      },
    },
    {
      key: "rev-load-error",
      area: "Review",
      scenario: "List that fails to load offers a retry",
      steps: "First GET /api/expenses answers 500 → open /review → press ลองใหม่",
      expected: "Error notice with ลองใหม่; after retry the pending list loads",
      open: {
        mocks: {
          ...MOCKS,
          override: async ({ p, method, state, json }) => {
            if (p === "/api/expenses" && method === "GET" && !state.failedOnce) { state.failedOnce = true; await json({ error: "โหลดข้อมูลไม่สำเร็จ" }, 500); return true; }
            return false;
          },
        },
      },
      async run(t) {
        const { page } = t;
        await t.go("/review");
        await t.waitText("ลองใหม่เพื่อโหลดรายการตรวจทานอีกครั้ง", 30e3);
        await t.shot("error");
        await page.getByRole("button", { name: "ลองใหม่" }).click();
        await t.waitText(pending[0].supplierNameTh);
        return "error shown; retry loads the list";
      },
    },
    {
      key: "rev-approve-error",
      area: "Review",
      scenario: "A failed single approve keeps the list usable",
      steps: "Status POST answers 500 → press ตรวจแล้ว on the first card",
      expected: "Error message shown and the pending list stays on screen so the reviewer can retry",
      bug: true,
      open: {
        mocks: {
          ...MOCKS,
          override: async ({ p, json }) => {
            if (/\/status$/.test(p)) { await json({ error: "Sheets error" }, 500); return true; }
            return false;
          },
        },
      },
      async run(t) {
        const { page } = t;
        await openReview(t);
        await (await rowDetail(page, pending[0].id)).getByRole("button", { name: "ตรวจแล้ว", exact: true }).click();
        await t.waitText("อัปเดตสถานะไม่สำเร็จ");
        const cards = await page.locator("dd", { hasText: new RegExp(`^${P}-01\\d\\d$`) }).count();
        await t.shot("error");
        assert(cards > 0, "the error replaces the whole list — no cards, no retry, only a reload brings it back");
        return `${cards} cards still visible with the error`;
      },
    },
  ],
};

if (isMain(import.meta.url)) runSuites([suite]);
