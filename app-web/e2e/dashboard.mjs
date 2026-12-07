/**
 * Dashboard: summary groups, filters, row details (sheet / side panel),
 * cancel modal (reason required), repayment toggle (+ failure revert),
 * month switch, empty month, loading skeleton.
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
const usedPct = Math.round((pettyUsed(rows) / 20000) * 100);

async function openDashboard(t, text = "รอบเดือน") {
  await t.go("/dashboard");
  await t.waitText(text, 30e3);
}
const countLabel = (page) => page.locator("#dash-list-count");
const statusSelect = (page) => page.locator("#filter-status");
const categorySelect = (page) => page.locator("#filter-category");
const vendorSearch = (page) => page.getByPlaceholder("ค้นหาซัพพลายเออร์");
/** One unpaid advance in the เงินทดรองจ่าย group, and its "จ่ายคืนแล้ว" checkbox. */
const advanceItem = (page, supplier) => page.locator("li", { hasText: supplier }).filter({ has: page.getByRole("checkbox") });
const repayBox = (page, supplier) => advanceItem(page, supplier).getByRole("checkbox", { name: "จ่ายคืนแล้ว" });
const cancelDialog = (page) => page.getByRole("dialog", { name: /^ยกเลิกรายการ / });
const detailDialog = (page) => page.getByRole("dialog", { name: /^รายละเอียด / });
/** Scrolls the filters + list into view (for screenshots of the list part of the page). */
const showList = (page) => page.locator("#filter-status").evaluate((el) => el.closest("div.rounded-\\[22px\\]").scrollIntoView({ block: "start" }));

export const suite = {
  name: "dashboard",
  tests: [
    {
      key: "dash-cards",
      area: "Dashboard",
      scenario: "Summary groups render with correct totals",
      steps: "Open /dashboard with the standard month of rows",
      expected: `เงินสดย่อย: ${baht0(pettyUsed(rows))} used จาก ฿20,000, ใช้ไป ${usedPct}%, เหลือ ${baht0(20000 - pettyUsed(rows))}, 'ใกล้เต็ม' chip + labelled 8px bar; เงินทดรองจ่าย ${baht0(advanceTotal)} ค้างจ่ายคืน 3 คน; หมวดหมู่ group; ${listCount} รายการ`,
      async run(t) {
        const { page } = t;
        await openDashboard(t);
        const used = pettyUsed(rows);
        assert(await t.visibleText(baht0(used)), `petty used ${baht0(used)} not shown`);
        assert(await t.visibleText("จาก ฿20,000"), "petty limit not shown");
        assert(await t.visibleText(`เหลือ ${baht0(20000 - used)}`), "petty remaining not shown");
        assert(await t.visibleText(`ใช้ไป ${usedPct}%`), "petty used % not shown");
        assert(await t.visibleText("ใกล้เต็มแล้วนะ"), "near-limit note missing");
        const bar = page.getByRole("progressbar", { name: `ใช้วงเงินสดย่อยไป ${usedPct}%` });
        assertEq(await bar.getAttribute("aria-valuenow"), String(usedPct), "progress value");
        assertEq(Math.round((await bar.boundingBox()).height), 8, "bar height");
        assert(await t.visibleText(baht0(advanceTotal)), `advance total ${baht0(advanceTotal)} missing`);
        assert(await t.visibleText("ค้างจ่ายคืน 3 คน"), "advance people count");
        assert(await page.getByRole("heading", { name: "หมวดหมู่", exact: true }).isVisible(), "category group");
        assertEq((await countLabel(page).textContent()).trim(), `${listCount} รายการ`, "list count");
        await t.shot("full", { fullPage: true });
        await showList(page);
        await t.shot("list");
        return `petty ${baht0(used)} used / ${baht0(20000 - used)} left (near-limit, bar ${usedPct}%), advances ${baht0(advanceTotal)} owed by 3, ${listCount} rows listed (cancelled hidden)`;
      },
    },
    {
      key: "dash-filters",
      area: "Dashboard",
      scenario: "Status / category / vendor-search filters",
      steps: "Pick สถานะ 'ประวัติที่ยกเลิก' → back to ทั้งหมด → pick category ค่ากระดาษA4 → clear → search 'grab' → search a vendor that doesn't exist",
      expected: "Log ('ประวัติที่ยกเลิก') shows only the cancelled row with its reason; category shows 2 OfficeMate rows; search 'grab' finds 1 (case-insensitive EN name); no-match shows 'ไม่พบรายการที่ค้นหา' + 'ลองเปลี่ยนตัวกรอง หรือล้างคำค้นดูนะ'",
      async run(t) {
        const { page } = t;
        await openDashboard(t);
        await statusSelect(page).selectOption("ยกเลิก");
        await t.waitText(`บันทึกซ้ำกับ ${P}-0139`);
        assert(await t.visibleText("เหตุผลการยกเลิก"), "cancel reason label");
        assert(await page.getByRole("heading", { name: "ประวัติที่ยกเลิก" }).isVisible(), "log heading");
        assertEq((await countLabel(page).textContent()).trim(), "1 รายการ", "cancelled log count");
        await showList(page);
        await t.shot("log");
        await statusSelect(page).selectOption("");
        await categorySelect(page).selectOption(CAT.paper);
        assertEq((await countLabel(page).textContent()).trim(), "2 รายการ", "category count");
        await categorySelect(page).selectOption("");
        await vendorSearch(page).fill("grab");
        assertEq((await countLabel(page).textContent()).trim(), "1 รายการ", "search count");
        await vendorSearch(page).fill("ร้านที่ไม่มีอยู่จริง");
        await t.waitText("ลองเปลี่ยนตัวกรอง หรือล้างคำค้นดูนะ");
        assert(await t.visibleText("ไม่พบรายการที่ค้นหา"), "no-result title");
        assert(await page.locator('main img[src*="empty-search"]').isVisible(), "empty-search illustration");
        await showList(page);
        await t.shot("no-result");
        return "log 1 row + reason; category 2; search 1; no-result state";
      },
    },
    {
      key: "dash-detail",
      area: "Dashboard",
      scenario: "Row details open in a sheet (mobile) / right panel (desktop)",
      steps: "Press ดูรายละเอียด on the newest row → read the panel → ยกเลิกรายการ from the panel → close the cancel modal",
      expected: `Dialog 'รายละเอียด ${rows[0].id}' with supplier, document no., amount, receipt; mobile: anchored to the bottom; desktop: 480px panel on the right; its ยกเลิกรายการ opens the cancel modal for that row`,
      async run(t) {
        const { page, vp } = t;
        await openDashboard(t, rows[0].supplierNameTh);
        await page.getByRole("button", { name: /^ดูรายละเอียด/ }).filter({ visible: true }).first().click();
        const dlg = detailDialog(page);
        await dlg.waitFor();
        assertEq((await dlg.getByRole("heading").first().textContent()).trim(), `รายละเอียด ${rows[0].id}`, "panel title");
        for (const text of [rows[0].supplierNameTh, rows[0].documentNumber, rows[0].expenseDetail, "฿428.00", rows[0].recordedBy]) {
          assert(await dlg.getByText(text).first().isVisible(), `panel is missing ${text}`);
        }
        assert(await dlg.getByText("ใบเสร็จ").first().isVisible(), "receipt section");
        const box = await dlg.boundingBox();
        const view = page.viewportSize();
        if (vp === "mobile") assert(Math.abs(box.y + box.height - view.height) < 2 && Math.round(box.width) === view.width, `sheet not at the bottom: ${JSON.stringify(box)}`);
        else assert(Math.abs(box.x + box.width - view.width) < 2 && Math.round(box.width) === 480, `panel not on the right: ${JSON.stringify(box)}`);
        const close = dlg.getByRole("button", { name: "ปิดรายละเอียด" });
        assert((await close.boundingBox()).height >= 44, "close button < 44px");
        await t.shot("panel");
        await dlg.getByRole("button", { name: "ยกเลิกรายการ" }).click();
        await cancelDialog(page).waitFor();
        assert(!(await detailDialog(page).isVisible()), "detail panel should close when the cancel modal opens");
        assert(await cancelDialog(page).getByText(`ยกเลิกรายการ ${rows[0].id}`).isVisible(), "cancel modal for the same row");
        await cancelDialog(page).getByRole("button", { name: "ปิด", exact: true }).first().click();
        await cancelDialog(page).waitFor({ state: "detached" });
        return `${vp === "mobile" ? "bottom sheet" : "right panel"} for ${rows[0].id}; cancel hand-off works`;
      },
    },
    {
      key: "dash-cancel",
      area: "Dashboard",
      scenario: "Cancel modal requires a reason, then cancels",
      steps: "Open the newest row's details → ยกเลิกรายการ → ยืนยันยกเลิกรายการ with empty reason → type reason → confirm",
      expected: "Error 'กรุณาระบุเหตุผลที่ยกเลิก' and no request; then POST status {status:'ยกเลิก', note}; modal closes, toast 'ยกเลิกรายการแล้ว', row leaves the list and petty-cash used drops by its amount",
      async run(t) {
        const { page, state } = t;
        await openDashboard(t, rows[0].supplierNameTh);
        await page.getByRole("button", { name: /^ดูรายละเอียด/ }).filter({ visible: true }).first().click();
        await page.getByRole("dialog").getByRole("button", { name: "ยกเลิกรายการ" }).click();
        await cancelDialog(page).waitFor();
        assert(await cancelDialog(page).getByText(`ยกเลิกรายการ ${rows[0].id}`).isVisible(), "modal title names the row");
        await page.getByRole("button", { name: "ยืนยันยกเลิกรายการ" }).click();
        await t.waitText("กรุณาระบุเหตุผลที่ยกเลิก");
        assertEq(await page.locator("#cancel-reason").getAttribute("aria-invalid"), "true", "reason marked invalid");
        assertEq(reqs(state, "POST", /\/status$/).length, 0, "requests without reason");
        await t.shot("modal-error");
        await page.getByPlaceholder("เช่น กรอกยอดผิด, ซ้ำกับรายการอื่น...").fill("กรอกยอดผิด ต้องบันทึกใหม่");
        await page.getByRole("button", { name: "ยืนยันยกเลิกรายการ" }).click();
        await t.waitText("ยกเลิกรายการแล้ว");
        const post = reqs(state, "POST", /\/status$/)[0];
        assertEq([decodeURIComponent(post.path.split("/")[3]), post.json.status, post.json.note, post.json.monthTab], [rows[0].id, "ยกเลิก", "กรอกยอดผิด ต้องบันทึกใหม่", MONTHS[0]], "body");
        assertEq((await countLabel(page).textContent()).trim(), `${listCount - 1} รายการ`, "count after cancel");
        assert(await t.visibleText(baht0(pettyUsed(rows) - rows[0].grandTotal)), "petty used did not drop");
        assert(!(await cancelDialog(page).isVisible()), "modal still open");
        await t.shot("toast");
        return `reason enforced client-side; ${rows[0].id} cancelled with note; list ${listCount - 1}; petty used ${baht0(pettyUsed(rows) - rows[0].grandTotal)}`;
      },
    },
    {
      key: "dash-repayment",
      area: "Dashboard",
      scenario: "Repayment toggle on an advance (เงินทดรองจ่าย) row",
      steps: "In the เงินทดรองจ่าย group, tick 'จ่ายคืนแล้ว' on the Grab advance (฿386)",
      expected: "Checkbox row ≥ 44px; POST repayment-status {repaymentStatus:'จ่ายคืนแล้ว', monthTab}; the advance leaves the owed list; owed total drops by that amount",
      async run(t) {
        const { page, state } = t;
        await openDashboard(t, rows[0].supplierNameTh);
        const label = advanceItem(page, "แกร็บ").locator("label");
        assert((await label.boundingBox()).height >= 44, "checkbox label row < 44px");
        await repayBox(page, "แกร็บ").click();
        await advanceItem(page, "แกร็บ").waitFor({ state: "detached" });
        const post = reqs(state, "POST", /\/repayment-status$/)[0];
        assertEq([decodeURIComponent(post.path.split("/")[3]), post.json.repaymentStatus, post.json.monthTab], [`${P}-0150`, "จ่ายคืนแล้ว", MONTHS[0]], "body");
        assert(await t.visibleText(baht0(advanceTotal - 386)), `owed total ${baht0(advanceTotal - 386)} not shown`);
        return `${P}-0150 ticked จ่ายคืนแล้ว; owed ${baht0(advanceTotal)} → ${baht0(advanceTotal - 386)}`;
      },
    },
    {
      key: "dash-repayment-panel",
      area: "Dashboard",
      scenario: "Repayment can be switched back from the row details",
      steps: "Open ดูรายละเอียด on the Grab advance → tick จ่ายคืนแล้ว → untick it",
      expected: "Two POSTs: จ่ายคืนแล้ว then ยังไม่จ่ายคืน; owed total goes down and back up",
      async run(t) {
        const { page, state } = t;
        await openDashboard(t, rows[0].supplierNameTh);
        if (t.vp === "mobile") {
          await page.locator("li", { hasText: rows[1].supplierNameTh }).filter({ hasText: rows[1].id }).getByRole("button", { name: "ดูรายละเอียด" }).click();
        } else {
          await page.getByRole("button", { name: `ดูรายละเอียด ${rows[1].id}` }).click();
        }
        const dlg = detailDialog(page);
        await dlg.waitFor();
        const box = dlg.getByRole("checkbox", { name: /จ่ายคืนแล้ว/ });
        await box.check();
        await t.waitText(baht0(advanceTotal - 386));
        await box.uncheck();
        await t.waitText(baht0(advanceTotal));
        const posts = reqs(state, "POST", /\/repayment-status$/).map((r) => r.json.repaymentStatus);
        assertEq(posts, ["จ่ายคืนแล้ว", "ยังไม่จ่ายคืน"], "repayment posts");
        return `toggled both ways from the panel: ${posts.join(" → ")}`;
      },
    },
    {
      key: "dash-repayment-fail",
      area: "Dashboard",
      scenario: "Repayment toggle failure reverts",
      steps: "repayment-status answers 500 → tick 'จ่ายคืนแล้ว' on the Grab advance",
      expected: "Optimistic change reverted (advance back in the owed list, unticked); error text shown",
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
        const before = await page.getByRole("checkbox", { name: "จ่ายคืนแล้ว" }).count();
        await repayBox(page, "แกร็บ").click();
        await t.waitText("อัปเดตสถานะจ่ายคืนไม่สำเร็จ (Sheets)");
        assertEq(await page.getByRole("checkbox", { name: "จ่ายคืนแล้ว" }).count(), before, "unpaid advances after revert");
        assertEq(await repayBox(page, "แกร็บ").isChecked(), false, "checkbox reverted");
        assert(await t.visibleText(baht0(advanceTotal)), "owed total not restored");
        return "reverted and error shown";
      },
    },
    {
      key: "dash-month-switch",
      area: "Dashboard",
      scenario: "Switch to last month",
      steps: `Pick ${MONTHS[1]} in the รอบเดือน selector`,
      expected: "Rows of that month load (1 cash bill), totals recalculate",
      open: { mocks: { lastMonthRows: [lastMonthCashBill()] } },
      async run(t) {
        const { page, state } = t;
        await openDashboard(t);
        await page.getByLabel("เลือกเดือน").selectOption(MONTHS[1]);
        await t.waitText(lastMonthCashBill().supplierNameTh);
        assertEq((await countLabel(page).textContent()).trim(), "1 รายการ", "count");
        assert(reqs(state, "GET", "/api/expenses").some((r) => r.query.month === MONTHS[1]), "no request for last month");
        assert(await t.visibleText("เหลือ ฿19,360"), "petty remaining for last month");
        assert(await t.visibleText("ใช้ไป 3%"), "petty used % for last month");
        return `${MONTHS[1]} loaded: 1 row, petty used ฿640 (เหลือ ฿19,360)`;
      },
    },
    {
      key: "dash-motion",
      area: "Dashboard",
      scenario: "With animations on, counters count up and settle on the real totals",
      steps: "Open /dashboard with motion allowed → read the petty group right away → wait for the count-up",
      expected: `Petty bar has an accessible label; after the count-up: ${baht0(pettyUsed(rows))} used, เหลือ ${baht0(20000 - pettyUsed(rows))}, owed ${baht0(advanceTotal)}`,
      open: { motion: true },
      async run(t) {
        const { page } = t;
        await openDashboard(t);
        const used = pettyUsed(rows);
        const bar = page.getByRole("progressbar", { name: /ใช้วงเงินสดย่อยไป \d+%/ });
        assert(await bar.count() > 0, "petty bar with accessible label missing");
        await t.waitText(`เหลือ ${baht0(20000 - used)}`, 5e3);
        // Each counter runs its own ~0.9 s count-up; wait for each to land.
        await t.waitText(baht0(used), 5e3);
        await t.waitText(baht0(advanceTotal), 5e3);
        await t.shot("motion");
        return `counters settled on ${baht0(used)} used / ${baht0(20000 - used)} left / ${baht0(advanceTotal)} owed; bar labelled`;
      },
    },
    {
      key: "dash-loading",
      area: "Dashboard",
      scenario: "Loading state while the month's rows are on their way",
      steps: "GET /api/expenses answers after 4 s → open /dashboard",
      expected: "Header + รอบเดือน row show at once with flat skeleton groups and a screen-reader status; rows appear afterwards",
      open: { mocks: { delayMs: { "GET /api/expenses": 4000 } } },
      async run(t) {
        const { page } = t;
        // Not t.go(): that waits for the network to go idle, i.e. past the delay.
        await page.goto("/dashboard", { waitUntil: "domcontentloaded", timeout: 120e3 });
        await page.getByRole("status").filter({ hasText: "กำลังโหลดภาพรวมค่าใช้จ่าย" }).waitFor({ state: "attached", timeout: 30e3 });
        await page.getByLabel("เลือกเดือน").waitFor({ timeout: 3e3 });
        assert(await page.getByRole("status").filter({ hasText: "กำลังโหลดภาพรวมค่าใช้จ่าย" }).count(), "loading status gone too early");
        assert(!(await t.visibleText(rows[0].supplierNameTh)), "rows already shown");
        await t.shot("loading");
        await t.waitText(rows[0].supplierNameTh, 30e3);
        return "skeleton shown, then rows";
      },
    },
    {
      key: "dash-empty",
      area: "Dashboard",
      scenario: "Empty month",
      steps: "Open /dashboard when the month has no rows",
      expected: "One empty state 'เดือนนี้ยังไม่มีรายการ' with the empty-month illustration, 'วงเงินสดย่อยยังเหลือเต็ม ฿20,000' and a '+ บันทึกบิล' action; no summary groups",
      open: { mocks: { rows: [], months: [MONTHS[0]] } },
      async run(t) {
        const { page } = t;
        await openDashboard(t, "เดือนนี้ยังไม่มีรายการ");
        assert(await t.visibleText("วงเงินสดย่อยยังเหลือเต็ม ฿20,000"), "full petty remaining");
        assert(await page.locator('main img[src*="empty-month"]').isVisible(), "empty-month illustration");
        assertEq(await page.locator("main a", { hasText: "+ บันทึกบิล" }).filter({ visible: true }).count(), 2, "header + empty-state บันทึกบิล links");
        assert(!(await t.visibleText("เงินทดรองจ่าย")), "summary groups should be hidden");
        await t.shot("empty", { fullPage: true });
        return "single empty state, ฿20,000 left, record action";
      },
    },
  ],
};

if (isMain(import.meta.url)) runSuites([suite]);
