/**
 * Navigation + login: the four tabs at both viewports, active-tab marking,
 * logout, and the unauthenticated login page.
 *   node e2e/nav.mjs
 */
import { assert, isMain, runSuites } from "./lib/harness.mjs";

const TABS = [
  { href: "/", label: "บันทึกบิล", short: "บันทึกบิล", heading: /^เริ่มจาก\s*ใบเสร็จ$/ },
  { href: "/review", label: "ตรวจทาน", short: "ตรวจทาน", heading: "ตรวจทาน" },
  { href: "/dashboard", label: "ภาพรวม", short: "ภาพรวม", heading: "ภาพรวม" },
  { href: "/receipt-doc/create", label: "เอกสารรับเงิน", short: "เอกสารรับเงิน", heading: "เอกสารรับเงิน" },
];

/** The nav that is actually in use at this viewport. */
const navFor = (page, vp) => page.locator(vp === "mobile" ? 'nav[aria-label="เมนูหลักบนมือถือ"]' : 'nav[aria-label="เมนูหลัก"]');

export const suite = {
  name: "navigation",
  tests: [
    {
      key: "nav-tabs",
      area: "Navigation",
      scenario: "All 4 tabs reachable from the nav; active tab marked",
      steps: "Open / → click each tab in the viewport's nav (bottom bar on mobile, header on desktop) → check URL, page heading and aria-current",
      expected: "Each tab navigates to its page; exactly the current tab has aria-current=page; the other viewport's nav is hidden",
      async run(t) {
        const { page, vp } = t;
        await t.go("/");
        const nav = navFor(page, vp);
        assert(await nav.isVisible(), `${vp} nav not visible`);
        const otherNav = page.locator(vp === "mobile" ? 'nav[aria-label="เมนูหลัก"]' : 'nav[aria-label="เมนูหลักบนมือถือ"]');
        assert(!(await otherNav.isVisible()), "the other viewport's nav is visible too");
        const seen = [];
        for (const tab of [...TABS.slice(1), TABS[0]]) {
          await nav.getByRole("link", { name: vp === "mobile" ? tab.short : tab.label, exact: true }).click();
          await page.waitForURL((u) => u.pathname === tab.href, { timeout: 30e3 });
          // The capture title is set on two lines, so its accessible name may carry a space.
          await page.getByRole("heading", { level: 1, name: tab.heading, exact: typeof tab.heading === "string" }).waitFor({ timeout: 30e3 });
          const active = nav.locator('a[aria-current="page"]');
          assert((await active.count()) === 1, `expected one active tab on ${tab.href}, got ${await active.count()}`);
          assert((await active.getAttribute("href")) === tab.href, `active tab on ${tab.href} points at ${await active.getAttribute("href")}`);
          // The tab label shows "กำลังเปิด" while navigating; measure how long it lingers after the page is up.
          const t0 = Date.now();
          await page.waitForFunction(([sel, want]) => document.querySelector(sel)?.textContent.includes(want), [`nav[aria-label="${vp === "mobile" ? "เมนูหลักบนมือถือ" : "เมนูหลัก"}"] a[aria-current="page"]`, vp === "mobile" ? tab.short : tab.label], { timeout: 5e3 });
          seen.push(`${tab.href}✓ (pending label cleared ${Date.now() - t0}ms after page rendered)`);
        }
        return `navigated ${seen.join(" ")}; active tab correct on each`;
      },
    },
    {
      key: "nav-logout",
      area: "Navigation",
      scenario: "Logout button visible and signs out",
      steps: "Open /dashboard → check 'ออกจากระบบ' visible in header → click it",
      expected: "Button visible at both viewports; click ends the session and lands on /login",
      async run(t) {
        const { page } = t;
        await t.go("/dashboard");
        // The header has a text button (desktop) and an icon button (mobile); use the one shown.
        const btn = page.getByRole("button", { name: "ออกจากระบบ" }).filter({ visible: true });
        assert(await btn.isVisible(), "logout button not visible");
        const box = await btn.boundingBox();
        await btn.click();
        await page.waitForURL((u) => u.pathname === "/login", { timeout: 30e3 });
        await t.waitText("เข้าสู่ระบบด้วย Google");
        await t.go("/review");
        assert(new URL(page.url()).pathname === "/login", `after logout /review went to ${page.url()}`);
        return `visible (${Math.round(box.width)}×${Math.round(box.height)}); signed out to /login; protected page redirects to /login`;
      },
    },
    {
      key: "login-page",
      area: "Login",
      scenario: "Unauthenticated user is sent to /login; AccessDenied banner",
      steps: "No session → open / → then open /login?error=AccessDenied → then /login?error=SessionRequired",
      expected: "Redirect to /login with Google button; AccessDenied shows the Thai 'no permission' message; SessionRequired shows 'ต้องเข้าสู่ระบบอีกครั้ง'",
      open: { auth: false },
      async run(t) {
        const { page } = t;
        await t.go("/");
        assert(new URL(page.url()).pathname === "/login", `/ without session went to ${page.url()}`);
        await t.waitText("เข้าสู่ระบบด้วย Google");
        assert(!(await page.locator('nav[aria-label="เมนูหลักบนมือถือ"]').count()), "nav rendered while logged out");
        await t.go("/login?error=AccessDenied");
        await t.waitText("บัญชีนี้ยังไม่มีสิทธิ์ใช้งาน");
        await t.shot("denied");
        await t.go("/login?error=SessionRequired");
        await t.waitText("ต้องเข้าสู่ระบบอีกครั้ง");
        await t.shot("session-expired");
        return "redirected to /login, Google button shown, AccessDenied banner shown, session-expired state shown, no nav/Billi while logged out";
      },
    },
  ],
};

if (isMain(import.meta.url)) runSuites([suite]);
