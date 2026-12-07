/**
 * Layout / UX audit of every screen at both viewports: horizontal overflow,
 * tap-target size (mobile), accessible names + img alt, console errors,
 * controls hidden behind the bottom nav / Billi at the end of the page, and
 * sticky save bars / toasts not covered by fixed chrome.
 *   node e2e/layout.mjs
 */
import { assert, coveredBy, isMain, layoutAudit, rectsOverlap, runSuites } from "./lib/harness.mjs";
import { baseRows } from "./lib/fixtures.mjs";
import { openCapture, openManual, SAVE_BTN } from "./lib/form.mjs";

const rows = baseRows();
const NAV = 'nav[aria-label="เมนูหลักบนมือถือ"]';
const BILLI = 'button[aria-label="ติดต่อเบนซ์เพื่อแจ้งปัญหา"]';

/** At the bottom of the page: controls whose centre is under the mobile nav or the Billi button (unreachable by scrolling further). */
async function bottomClearance(page) {
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.waitForTimeout(300);
  return page.evaluate(([navSel, billiSel]) => {
    const nav = document.querySelector(navSel);
    const billi = document.querySelector(billiSel);
    const out = [];
    for (const el of document.querySelectorAll("main button, main a[href], main input:not([type=hidden]):not([type=file]), main select, main textarea")) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom <= 0 || r.top >= innerHeight) continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cy >= innerHeight) continue;
      const top = document.elementFromPoint(cx, cy);
      if (!top || el.contains(top)) continue;
      const by = nav?.contains(top) ? "bottom nav" : billi?.contains(top) ? "Billi button" : null;
      if (by) out.push(`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute("aria-label") || el.getAttribute("placeholder") || "").trim().slice(0, 30)}" under ${by}`);
    }
    return out;
  }, [NAV, BILLI]);
}

const PAGES = [
  { name: "login", label: "/login", open: { auth: false }, prep: async (t) => { await t.go("/login"); await t.waitText("เข้าสู่ระบบด้วย Google"); } },
  { name: "capture", label: "/ (capture step)", prep: (t) => openCapture(t) },
  { name: "form", label: "/ (single-bill form)", prep: (t) => openManual(t) },
  {
    name: "batch",
    label: "/ (batch form, 2 bills)",
    prep: async (t) => {
      await openCapture(t);
      await t.upload([
        { name: "A-thaiwatsadu.jpg", mimeType: "image/jpeg", buffer: t.receipts.rcptthaiwatsadu },
        { name: "C-officemate.jpg", mimeType: "image/jpeg", buffer: t.receipts.rcptofficemate },
      ]);
      await t.waitText("อ่านแล้ว 1 จาก 2 ใบ");
      await t.page.clock.fastForward(15_000);
      await t.waitText("พร้อมบันทึก 2 จาก 2 บิล");
    },
  },
  { name: "review", label: "/review (รอตรวจ)", prep: async (t) => { await t.go("/review"); await t.waitText(rows[0].supplierNameTh); } },
  { name: "review-needsfix", label: "/review (ต้องแก้ไข tab)", prep: async (t) => { await t.go("/review"); await t.waitText(rows[0].supplierNameTh); await t.page.getByRole("tab", { name: /ต้องแก้ไข/ }).click(); await t.waitText("แก้ไขแล้วส่งตรวจใหม่"); } },
  { name: "dashboard", label: "/dashboard", prep: async (t) => { await t.go("/dashboard"); await t.waitText(rows[0].supplierNameTh); } },
  { name: "receipt-doc", label: "/receipt-doc/create", prep: async (t) => { await t.go("/receipt-doc/create"); await t.waitText("สร้างเอกสารรับเงิน (.pdf)"); await t.page.waitForTimeout(500); } },
  { name: "bug-sheet", label: "bug-report sheet (on /dashboard)", scope: 'form:has(textarea[placeholder^="อธิบายปัญหา"])', prep: async (t) => { await t.go("/dashboard"); await t.waitText("รอบเดือน"); await t.page.getByRole("button", { name: "ติดต่อเบนซ์เพื่อแจ้งปัญหา" }).click(); await t.waitText("แจ้งปัญหา / บัค"); } },
];

const auditTests = PAGES.map((pg) => ({
  key: `lay-${pg.name}`,
  area: "Layout/UX",
  multi: true,
  steps: `Open ${pg.label} → run DOM audit (scrollWidth, element boxes, label/aria-label/alt, console, bottom-of-page hit-test)`,
  open: pg.open,
  async run(t) {
    const { page, vp } = t;
    await pg.prep(t);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.evaluate(() => document.fonts.ready);
    const a = await layoutAudit(page, pg.scope);
    await t.shot("", { fullPage: false });
    t.record({
      check: "overflow",
      scenario: `${pg.label}: no horizontal overflow`,
      expected: "document.scrollWidth ≤ window.innerWidth",
      actual: `scrollWidth ${a.overflow.scrollWidth} vs innerWidth ${a.overflow.innerWidth}`,
      pass: !a.overflow.overflows,
    });
    if (vp === "mobile") {
      const list = a.smallTargets.map((s) => `${s.el} ${s.w}×${s.h}`);
      t.record({
        check: "tap-targets",
        scenario: `${pg.label}: tap targets ≥ 44×44 px`,
        expected: "Every visible button/link/tab/switch is at least 44×44 CSS px",
        actual: list.length ? `${list.length} under 44 px: ${list.slice(0, 12).join("; ")}${list.length > 12 ? "; …" : ""}` : "all ≥ 44×44",
        pass: list.length === 0,
      });
      const hidden = await bottomClearance(page);
      t.record({
        check: "bottom-clearance",
        scenario: `${pg.label}: nothing stuck under bottom nav / Billi at the end of the page`,
        expected: "Scrolled to the bottom, no control's centre is covered by the fixed nav or Billi button",
        actual: hidden.length ? hidden.join("; ") : "none covered",
        pass: hidden.length === 0,
      });
    }
    t.record({
      check: "a11y-names",
      scenario: `${pg.label}: every input has an accessible name; images have alt`,
      expected: "Each input/select/textarea has a label (for/wrapping) or aria-label; every <img> has alt",
      actual: [
        a.unnamed.length ? `${a.unnamed.length} unnamed: ${a.unnamed.join("; ")}` : "all controls named",
        a.placeholderOnly.length ? `placeholder-only name (weak): ${a.placeholderOnly.join("; ")}` : "",
        a.imgsNoAlt.length ? `${a.imgsNoAlt.length} img without alt` : "all img have alt",
      ].filter(Boolean).join(" | "),
      pass: a.unnamed.length === 0 && a.imgsNoAlt.length === 0,
    });
    const errs = [...new Set(t.consoleErrors)];
    t.record({
      check: "console",
      scenario: `${pg.label}: no console errors`,
      expected: "No console.error / uncaught page errors",
      actual: errs.length ? errs.join(" || ").slice(0, 400) : "none",
      pass: errs.length === 0,
    });
    return "";
  },
}));

export const suite = {
  name: "layout",
  tests: [
    ...auditTests,
    {
      key: "lay-sticky-save",
      area: "Layout/UX",
      scenario: "Sticky save button not covered by bottom nav or Billi",
      steps: "Manual form → scroll to the middle (section 2 at the top) → hit-test the save button; compare boxes with nav + Billi",
      expected: "Mobile: button sticks above the nav, fully visible, no overlap with nav or Billi. Desktop: static at the end of the form, not covered",
      async run(t) {
        const { page, vp } = t;
        await openManual(t);
        if (vp === "mobile") await page.getByRole("heading", { name: "ผู้ขายและเอกสาร" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
        else await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await page.waitForTimeout(300);
        const btn = page.getByRole("button", { name: SAVE_BTN });
        const b = await btn.boundingBox();
        const nav = await page.locator(NAV).boundingBox().catch(() => null);
        const billi = await page.locator(BILLI).boundingBox();
        const cover = await coveredBy(page, btn);
        await t.shot("", {});
        const vpH = page.viewportSize().height;
        assert(b && b.y + b.height <= vpH, `save button off-screen (y=${b?.y})`);
        assert(!cover.length, `covered: ${cover.join(", ")}`);
        assert(!rectsOverlap(b, vp === "mobile" ? nav : null) && !rectsOverlap(b, billi), `boxes overlap: button ${JSON.stringify(b)} nav ${JSON.stringify(nav)} billi ${JSON.stringify(billi)}`);
        return `button at y=${Math.round(b.y)}–${Math.round(b.y + b.height)} x=${Math.round(b.x)}–${Math.round(b.x + b.width)}; ${vp === "mobile" ? `nav top ${Math.round(nav.y)}, ` : ""}Billi x≥${Math.round(billi.x)} y=${Math.round(billi.y)}–${Math.round(billi.y + billi.height)}; not covered`;
      },
    },
    {
      key: "lay-sticky-batch",
      area: "Layout/UX",
      scenario: "Batch sticky summary/save bar not covered by bottom nav or Billi",
      steps: "Batch with 2 bills → scroll to the first bill's middle → hit-test the sticky footer and its button",
      expected: "Footer + button fully visible above the nav and left of Billi",
      viewports: ["mobile"],
      async run(t) {
        const { page } = t;
        await PAGES.find((p) => p.name === "batch").prep(t);
        await page.getByText("เอกสารนี้มี VAT 7%").first().evaluate((el) => el.scrollIntoView({ block: "center" }));
        await page.waitForTimeout(300);
        const btn = page.locator('main form button[type="submit"]');
        const footer = btn.locator("xpath=..");
        const cover = [...(await coveredBy(page, btn)), ...(await coveredBy(page, footer))];
        const b = await footer.boundingBox();
        const nav = await page.locator(NAV).boundingBox();
        const billi = await page.locator(BILLI).boundingBox();
        await t.shot("");
        assert(!cover.length, `covered: ${[...new Set(cover)].join(", ")}`);
        assert(!rectsOverlap(b, nav) && !rectsOverlap(b, billi), `overlap: footer ${JSON.stringify(b)} nav ${JSON.stringify(nav)} billi ${JSON.stringify(billi)}`);
        return `footer y=${Math.round(b.y)}–${Math.round(b.y + b.height)}, right edge ${Math.round(b.x + b.width)} < Billi x ${Math.round(billi.x)}; nav top ${Math.round(nav.y)}`;
      },
    },
    {
      key: "lay-toast-review",
      area: "Layout/UX",
      scenario: "Review 'approved' toast visible above the bottom nav / Billi",
      steps: "/review → ตรวจแล้ว on the first card → hit-test the toast and compare with nav + Billi boxes",
      expected: "Toast fully visible, not overlapping the nav or the Billi button",
      async run(t) {
        const { page, vp } = t;
        await t.go("/review");
        await t.waitText(rows[0].supplierNameTh);
        await page.getByRole("button", { name: "ตรวจแล้ว", exact: true }).first().click();
        const toast = page.getByRole("status").filter({ hasText: "ตรวจแล้วเรียบร้อย" });
        await toast.waitFor();
        const b = await toast.boundingBox();
        const nav = vp === "mobile" ? await page.locator(NAV).boundingBox() : null;
        const billi = await page.locator(BILLI).boundingBox();
        const cover = await coveredBy(page, toast);
        await t.shot("");
        assert(!cover.length, `toast covered by ${cover.join(", ")}`);
        assert(!rectsOverlap(b, nav) && !rectsOverlap(b, billi), `toast ${JSON.stringify(b)} overlaps ${rectsOverlap(b, nav) ? "nav" : "Billi"} (nav ${JSON.stringify(nav)}, Billi ${JSON.stringify(billi)})`);
        return `toast y=${Math.round(b.y)}–${Math.round(b.y + b.height)}, clear of nav/Billi`;
      },
    },
    {
      key: "lay-toast-dashboard",
      area: "Layout/UX",
      scenario: "Dashboard 'cancelled' toast visible above the bottom nav / Billi",
      steps: "/dashboard → ยกเลิก a row with a reason → hit-test the toast and compare with nav + Billi boxes",
      expected: "Toast fully visible, not overlapping the nav or the Billi button (as on /review)",
      bug: true,
      async run(t) {
        const { page, vp } = t;
        await t.go("/dashboard");
        await t.waitText(rows[0].supplierNameTh);
        // Cancelling goes through the row's detail panel (Round-07 screen 90).
        await page.getByRole("button", { name: /^ดูรายละเอียด/ }).filter({ visible: true }).first().click();
        await page.getByRole("dialog").getByRole("button", { name: "ยกเลิกรายการ" }).click();
        await page.getByPlaceholder("เช่น กรอกยอดผิด, ซ้ำกับรายการอื่น...").fill("ทดสอบ");
        await page.getByRole("button", { name: "ยืนยันยกเลิกรายการ" }).click();
        const toast = page.getByRole("status").filter({ hasText: "ยกเลิกรายการแล้ว" });
        await toast.waitFor();
        const b = await toast.boundingBox();
        const nav = vp === "mobile" ? await page.locator(NAV).boundingBox() : null;
        const billi = await page.locator(BILLI).boundingBox();
        await t.shot("");
        const overNav = rectsOverlap(b, nav);
        const overBilli = rectsOverlap(b, billi);
        assert(!overNav && !overBilli, `toast at y=${Math.round(b.y)}–${Math.round(b.y + b.height)} overlaps the ${overNav ? `bottom nav (nav top y=${Math.round(nav.y)}, ${Math.round(b.y + b.height - nav.y)} px overlap) — it uses bottom-6 instead of clearing the nav like the /review toast` : "Billi button"}`);
        return `toast y=${Math.round(b.y)}–${Math.round(b.y + b.height)} clear`;
      },
    },
  ],
};

if (isMain(import.meta.url)) runSuites([suite]);
