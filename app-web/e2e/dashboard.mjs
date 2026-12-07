/**
 * Dashboard: summary cards, filters, cancel modal (reason required),
 * repayment toggle (+ failure revert), month switch, empty month.
 *   node e2e/dashboard.mjs
 */
import { assert, assertEq, isMain, runSuites } from "./lib/harness.mjs";
import { reqs } from "./lib/mocks.mjs";
import { MONTHS, P, baseRows, lastMonthCashBill, pettyUsed, CAT } from "./lib/fixtures.mjs";

const rows = baseRows();
const baht0 = (n) => "฿" + n.toLocaleString("th-TH", { maximumFractionDigits: 0 });
const advanceUnpaid = rows.filter((r) => r.fundType === "เงินทดรองจ่าย" && r.status !== "ยกเลิก" && r.repaymentStatus !== "จ่ายคืนแล้ว");
const advanceTotal = advanceUnpaid.reduce((s, r) => s + r.grandTotal, 0);
const listCount = rows.filter((r) => r.status !== "ยกเลิก").length;

async function openDashboard(t, text = "รายการล่าสุด") {
  await t.go("/dashboard");
  await t.waitText(text, 30e3);
}
const countLabel = (page) => page.locator("section", { hasText: "รายการล่าสุด" }).locator("span", { hasText: /^\d+ รายการ$/ }).first();
const statusSelect = (page) => page.locator("select").filter({ hasText: "รายการที่ยกเลิก (Log)" });
const categorySelect = (page) => page.locator("select").filter({ hasText: "หมวดหมู่: ทั้งหมด" });

export const suite = {
  name: "dashboard",
  tests: [
    {
      key: "dash-cards",
      area: "Dashboard",
      scenario: "Summary cards render with correct totals",
      steps: "Open /dashboard with the standard month of rows",
      expected: `เงินสดย่อย: ใช้ไป ${baht0(pettyUsed(rows))}, คงเหลือ ${baht0(20000 - pettyUsed(rows))}, 'ใกล้เต็มแล้วนะ'; เงินทดรองจ่าย ${baht0(advanceTotal)} ค้างจ่ายคืน 3 คน; category breakdown; ${listCount} รายการ`,
      async run(t) {
        const { page } = t;
        await openDashboard(t);
        const used = pettyUsed(rows);
        assert(await t.visibleText(`ใช้ไป ${baht0(used)}`), `petty used ${baht0(used)} not shown`);
        assert(await t.visibleText(`คงเหลือ ${baht0(20000 - used)}`), "petty remaining not shown");
        assert(await t.visibleText("ใกล้เต็มแล้วนะ"), "near-limit label missing");
        assert(await t.visibleText(baht0(advanceTotal)), `advance total ${baht0(advanceTotal)} missing`);
        assert(await t.visibleText("ค้างจ่ายคืน 3 คน"), "advance people count");
        assert(await t.visibleText("แยกตามหมวดหมู่ (ตาม Odoo)"), "category section");
        assertEq((await countLabel(page).textContent()).trim(), `${listCount} รายการ`, "list count");
        await t.shot("full", { fullPage: true });
        return `petty ${baht0(used)} used / ${baht0(20000 - used)} left (near-limit), advances ${baht0(advanceTotal)} owed by 3, ${listCount} rows listed (cancelled hidden)`;
      },
    },
    {
      key: "dash-filters",
      area: "Dashboard",
      scenario: "Status / category / vendor-search filters",
      steps: "Pick 'รายการที่ยกเลิก (Log)' → back to all → pick category ค่ากระดาษA4 → clear → search 'grab' → search a vendor that doesn't exist",
      expected: "Log shows only the cancelled row with its reason; category shows 2 OfficeMate rows; search 'grab' finds 1 (case-insensitive EN name); no-match shows 'ลองเปลี่ยนตัวกรอง หรือล้างคำค้นดูนะ'",
      async run(t) {
        const { page } = t;
        await openDashboard(t);
        await statusSelect(page).selectOption("ยกเลิก");
        await t.waitText(`เหตุผลที่ยกเลิก: บันทึกซ้ำกับ ${P}-0139`);
        assertEq((await countLabel(page).textContent()).trim(), "1 รายการ", "cancelled log count");
        await statusSelect(page).selectOption("");
        await categorySelect(page).selectOption(CAT.paper);
        assertEq((await countLabel(page).textContent()).trim(), "2 รายการ", "category count");
        await categorySelect(page).selectOption("");
        await page.getByPlaceholder("ค้นหาร้านค้า...").fill("grab");
        assertEq((await countLabel(page).textContent()).trim(), "1 รายการ", "search count");
        await page.getByPlaceholder("ค้นหาร้านค้า...").fill("ร้านที่ไม่มีอยู่จริง");
        await t.waitText("ลองเปลี่ยนตัวกรอง หรือล้างคำค้นดูนะ");
        return "log 1 row + reason; category 2; search 1; empty-filter message";
      },
    },
    {
      key: "dash-cancel",
      area: "Dashboard",
      scenario: "Cancel modal requires a reason, then cancels",
      steps: "Press ยกเลิก on the newest row → ยืนยันยกเลิกรายการ with empty reason → type reason → confirm",
      expected: "Error 'กรุณาระบุเหตุผลที่ยกเลิก' and no request; then POST status {status:'ยกเลิก', note}; modal closes, toast 'ยกเลิกรายการแล้ว', row leaves the list and petty-cash used drops by its amount",
      async run(t) {
        const { page, state } = t;
        await openDashboard(t, rows[0].supplierNameTh);
        await page.locator("button:visible", { hasText: /^ยกเลิก$/ }).first().click();
        await t.waitText("เหตุผลที่ยกเลิก (จำเป็น)");
        await page.getByRole("button", { name: "ยืนยันยกเลิกรายการ" }).click();
        await t.waitText("กรุณาระบุเหตุผลที่ยกเลิก");
        assertEq(reqs(state, "POST", /\/status$/).length, 0, "requests without reason");
        await t.shot("modal-error");
        await page.getByPlaceholder("เช่น กรอกยอดผิด, ซ้ำกับรายการอื่น...").fill("กรอกยอดผิด ต้องบันทึกใหม่");
        await page.getByRole("button", { name: "ยืนยันยกเลิกรายการ" }).click();
        await t.waitText("ยกเลิกรายการแล้ว");
        const post = reqs(state, "POST", /\/status$/)[0];
        assertEq([decodeURIComponent(post.path.split("/")[3]), post.json.status, post.json.note, post.json.monthTab], [rows[0].id, "ยกเลิก", "กรอกยอดผิด ต้องบันทึกใหม่", MONTHS[0]], "body");
        assertEq((await countLabel(page).textContent()).trim(), `${listCount - 1} รายการ`, "count after cancel");
        assert(await t.visibleText(`ใช้ไป ${baht0(pettyUsed(rows) - rows[0].grandTotal)}`), "petty used did not drop");
        return `reason enforced client-side; ${rows[0].id} cancelled with note; list ${listCount - 1}; petty used ${baht0(pettyUsed(rows) - rows[0].grandTotal)}`;
      },
    },
    {
      key: "dash-repayment",
      area: "Dashboard",
      scenario: "Repayment toggle on an advance (เงินทดรองจ่าย) row",
      steps: "Press 'ยังไม่จ่ายคืน' on the newest advance row",
      expected: "POST repayment-status {repaymentStatus:'จ่ายคืนแล้ว', monthTab}; button becomes 'จ่ายคืนแล้ว'; owed total drops by that amount",
      async run(t) {
        const { page, state } = t;
        await openDashboard(t, rows[0].supplierNameTh);
        await page.locator("button:visible", { hasText: /^ยังไม่จ่ายคืน$/ }).first().click();
        await page.locator("button:visible", { hasText: /^จ่ายคืนแล้ว$/ }).first().waitFor();
        const post = reqs(state, "POST", /\/repayment-status$/)[0];
        assertEq([decodeURIComponent(post.path.split("/")[3]), post.json.repaymentStatus, post.json.monthTab], [`${P}-0150`, "จ่ายคืนแล้ว", MONTHS[0]], "body");
        assert(await t.visibleText(baht0(advanceTotal - 386)), `owed total ${baht0(advanceTotal - 386)} not shown`);
        return `${P}-0150 marked จ่ายคืนแล้ว; owed ${baht0(advanceTotal)} → ${baht0(advanceTotal - 386)}`;
      },
    },
    {
      key: "dash-repayment-fail",
      area: "Dashboard",
      scenario: "Repayment toggle failure reverts",
      steps: "repayment-status answers 500 → press 'ยังไม่จ่ายคืน'",
      expected: "Optimistic change reverted to 'ยังไม่จ่ายคืน'; error text shown",
      open: {
        mocks: {
          override: async ({ p, json }) => {
            if (/repayment-status$/.test(p)) { await json({ error: "อัปเดตสถานะจ่ายคืนไม่สำเร็จ (Sheets)" }, 500); return true; }
            return false;
          },
        },
      },
      async run(t) {
        const { page } = t;
        await openDashboard(t, rows[0].supplierNameTh);
        const before = await page.locator("button:visible", { hasText: /^ยังไม่จ่ายคืน$/ }).count();
        await page.locator("button:visible", { hasText: /^ยังไม่จ่ายคืน$/ }).first().click();
        await t.waitText("อัปเดตสถานะจ่ายคืนไม่สำเร็จ (Sheets)");
        assertEq(await page.locator("button:visible", { hasText: /^ยังไม่จ่ายคืน$/ }).count(), before, "unpaid buttons after revert");
        assert(await t.visibleText(baht0(advanceTotal)), "owed total not restored");
        return "reverted and error shown";
      },
    },
    {
      key: "dash-month-switch",
      area: "Dashboard",
      scenario: "Switch to last month",
      steps: `Pick ${MONTHS[1]} in the month selector`,
      expected: "Rows of that month load (1 cash bill), totals recalculate",
      open: { mocks: { lastMonthRows: [lastMonthCashBill()] } },
      async run(t) {
        const { page, state } = t;
        await openDashboard(t);
        await page.locator("select").filter({ hasText: MONTHS[0] }).first().selectOption(MONTHS[1]);
        await t.waitText(lastMonthCashBill().supplierNameTh);
        assertEq((await countLabel(page).textContent()).trim(), "1 รายการ", "count");
        assert(reqs(state, "GET", "/api/expenses").some((r) => r.query.month === MONTHS[1]), "no request for last month");
        assert(await t.visibleText("ใช้ไป ฿640"), "petty used for last month");
        return `${MONTHS[1]} loaded: 1 row, petty used ฿640`;
      },
    },
    {
      key: "dash-motion",
      area: "Dashboard",
      scenario: "With animations on, counters count up and settle on the real totals",
      steps: "Open /dashboard with motion allowed → read the petty card right away → wait 1.5 s → read again",
      expected: `Petty ring has an accessible label; after the count-up: ใช้ไป ${baht0(pettyUsed(rows))}, คงเหลือ ${baht0(20000 - pettyUsed(rows))}, owed ${baht0(advanceTotal)}`,
      open: { motion: true },
      async run(t) {
        const { page } = t;
        await openDashboard(t);
        const used = pettyUsed(rows);
        const ring = page.getByRole("img", { name: /ใช้วงเงินสดย่อยไป \d+%/ });
        assert(await ring.count() > 0, "petty ring with accessible label missing");
        await t.waitText(`คงเหลือ ${baht0(20000 - used)}`, 5e3);
        assert(await t.visibleText(`ใช้ไป ${baht0(used)}`), "petty used did not settle");
        assert(await t.visibleText(baht0(advanceTotal)), "advance total did not settle");
        await t.shot("motion");
        return `counters settled on ${baht0(used)} used / ${baht0(20000 - used)} left / ${baht0(advanceTotal)} owed; ring labelled`;
      },
    },
    {
      key: "dash-empty",
      area: "Dashboard",
      scenario: "Empty month",
      steps: "Open /dashboard when the month has no rows",
      expected: "'ยังไม่มีรายการตรงนี้เลย' + 'เดือนนี้ยังไม่มีค่าใช้จ่ายเลย'; petty คงเหลือ ฿20,000; owed ฿0",
      open: { mocks: { rows: [], months: [MONTHS[0]] } },
      async run(t) {
        await openDashboard(t, "ยังไม่มีรายการตรงนี้เลย");
        assert(await t.visibleText("เดือนนี้ยังไม่มีค่าใช้จ่ายเลย"), "empty category text");
        assert(await t.visibleText("คงเหลือ ฿20,000"), "full petty remaining");
        assert(await t.visibleText("ค้างจ่ายคืน 0 คน"), "owed people");
        await t.shot("empty", { fullPage: true });
        return "empty states shown, ฿20,000 left, 0 owed";
      },
    },
  ],
};

if (isMain(import.meta.url)) runSuites([suite]);
