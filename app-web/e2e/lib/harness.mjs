/**
 * Shared e2e harness: starts `next dev` with fake auth, opens Playwright
 * contexts at mobile (iPhone 13) and desktop (1440×900), installs the
 * stateful API mock, runs test cases, and records Pass/Fail + evidence.
 *
 * Nothing under the app is modified except what `next dev` itself writes
 * (.next/, next-env.d.ts — both git-ignored).
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { NOW, USER, readTeam, setTeamPrefix, renderReceipts } from "./fixtures.mjs";
import { installMocks } from "./mocks.mjs";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const APP_DIR = path.resolve(HERE, "..", "..");
const SECRET = "e2e-harness-local-secret-not-for-prod";

// ---------------------------------------------------------------- args
const argv = process.argv.slice(2);
export const opt = (name, def) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : def;
};
export const CONFIG = {
  port: Number(opt("port", process.env.E2E_PORT ?? "3110")),
  out: path.resolve(opt("out", process.env.E2E_OUT ?? path.join(APP_DIR, "e2e", "out"))),
  only: opt("only", "").split(",").filter(Boolean),
  viewports: opt("viewports", "mobile,desktop").split(",").filter(Boolean),
  cases: opt("cases", ""),
};
CONFIG.base = `http://localhost:${CONFIG.port}`;
fs.mkdirSync(CONFIG.out, { recursive: true });

export const log = (...a) => console.log(`[e2e ${new Date().toISOString().slice(11, 19)}]`, ...a);

// ---------------------------------------------------------------- team / session
const TEAM_CFG = readTeam(APP_DIR);
export const TEAM = { key: TEAM_CFG.key, name: TEAM_CFG.name };
setTeamPrefix(TEAM.key);
// lib/auth.ts re-resolves the team from the email on every request, so the
// session email must be a real member of a team in lib/teams.ts.
const SESSION_EMAIL = TEAM_CFG.members.includes(USER.email) || !TEAM_CFG.members.length ? USER.email : TEAM_CFG.members[0];

export const VIEWPORTS = {
  mobile: { ...devices["iPhone 13"] },
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
};

// ---------------------------------------------------------------- dev server
function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer().once("error", () => resolve(false)).once("listening", () => s.close(() => resolve(true)));
    s.listen(port, "127.0.0.1");
  });
}
/** next dev writes AGENTS.md / CLAUDE.md when it detects an AI agent; strip those env vars. */
const AGENT_ENV = /^(AI_AGENT|ANTIGRAVITY_AGENT|AUGMENT_AGENT|CLAUDECODE|CLAUDE_CODE.*|CODEX_.*|COPILOT_.*|CURSOR_.*|GEMINI_CLI|OPENCODE_CLIENT|REPL_ID)$/;
const serverEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !AGENT_ENV.test(k)));
const AGENT_FILES = ["AGENTS.md", "CLAUDE.md"];

let server = null;
let agentFilesBefore = new Set();
let tsconfigBefore = "";

export async function startServer() {
  if (!(await portFree(CONFIG.port))) throw new Error(`port ${CONFIG.port} is already in use — stop that process or pass --port=`);
  agentFilesBefore = new Set(AGENT_FILES.filter((f) => fs.existsSync(path.join(APP_DIR, f))));
  tsconfigBefore = fs.readFileSync(path.join(APP_DIR, "tsconfig.json"), "utf8");
  const logFile = fs.openSync(path.join(CONFIG.out, "next-dev.log"), "w");
  server = spawn("npx", ["next", "dev", "-p", String(CONFIG.port)], {
    cwd: APP_DIR,
    detached: true,
    stdio: ["ignore", logFile, logFile],
    env: {
      ...serverEnv(),
      NEXTAUTH_SECRET: SECRET,
      NEXTAUTH_URL: CONFIG.base,
      GOOGLE_CLIENT_ID: "dummy-client-id.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "dummy-client-secret",
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });
  log(`next dev started (pid ${server.pid}) on ${CONFIG.base}`);
  const t0 = Date.now();
  while (true) {
    if (server.exitCode !== null) throw new Error("next dev exited early — see next-dev.log");
    try {
      const res = await fetch(`${CONFIG.base}/login`, { signal: AbortSignal.timeout(120e3) });
      if (res.ok) break;
    } catch {
      // not up yet
    }
    if (Date.now() - t0 > 240e3) throw new Error("next dev did not become ready in 240s");
    await new Promise((r) => setTimeout(r, 1000));
  }
  log(`server ready in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

export async function stopServer() {
  if (server && server.exitCode === null) {
    try { process.kill(-server.pid, "SIGTERM"); } catch { /* gone */ }
    await new Promise((r) => setTimeout(r, 1500));
    try { process.kill(-server.pid, "SIGKILL"); } catch { /* gone */ }
  }
  for (const f of AGENT_FILES) {
    const fp = path.join(APP_DIR, f);
    if (agentFilesBefore.has(f) || !fs.existsSync(fp)) continue;
    const txt = fs.readFileSync(fp, "utf8");
    if (txt === "@AGENTS.md\n" || txt.includes("written and re-added by `next dev`")) fs.unlinkSync(fp);
  }
  if (tsconfigBefore && fs.readFileSync(path.join(APP_DIR, "tsconfig.json"), "utf8") !== tsconfigBefore) {
    log("WARNING: tsconfig.json changed during the run (next dev rewrote it) — check `git diff tsconfig.json`.");
  }
}
process.on("SIGINT", async () => { await stopServer(); process.exit(130); });

export async function mintSessionToken() {
  const appRequire = createRequire(path.join(APP_DIR, "package.json"));
  const { encode } = appRequire("next-auth/jwt");
  return encode({
    secret: SECRET,
    maxAge: 30 * 24 * 3600,
    token: {
      name: USER.name,
      email: SESSION_EMAIL,
      picture: null,
      sub: "fake-google-sub",
      accessToken: "fake-google-access-token",
      refreshToken: "fake-google-refresh-token",
      accessTokenExpires: Date.now() + 365 * 24 * 3600e3, // never refresh against Google
      team: TEAM,
    },
  });
}

async function warmUp(cookie) {
  for (const p of ["/", "/review", "/dashboard", "/receipt-doc/create", "/api/auth/session", "/login"]) {
    const t0 = Date.now();
    try {
      const res = await fetch(CONFIG.base + p, { headers: { cookie: `next-auth.session-token=${cookie}` }, redirect: "manual", signal: AbortSignal.timeout(180e3) });
      log(`warm ${p} → ${res.status} (${Date.now() - t0}ms)`);
    } catch (e) {
      log(`warm ${p} failed: ${e.message}`);
    }
  }
}

// ---------------------------------------------------------------- page helpers
const HIDE_DEV_CSS = `nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; } * { caret-color: transparent !important; }`;

/** Console noise from the dev toolchain itself, not the app. */
const DEV_NOISE = [/Download the React DevTools/, /\[HMR\]/, /\[Fast Refresh\]/, /webpack-hmr|turbopack-hmr|_next\/webpack/i];

class AssertionError extends Error {}

/** Thrown to end a test early with a known outcome. */
export function assert(cond, message) {
  if (!cond) throw new AssertionError(message);
}
export function assertEq(actual, expected, label) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new AssertionError(`${label}: expected ${e}, got ${a}`);
}

// ---------------------------------------------------------------- layout audit (runs in the page)
/**
 * Returns layout/a11y facts for the current page state:
 *  overflow — document wider than the viewport
 *  smallTargets — visible buttons/links/tabs/switches under 44×44 CSS px
 *  unnamed — form controls with no accessible name at all
 *  placeholderOnly — controls whose only name is the placeholder
 *  imgsNoAlt — <img> without an alt attribute
 */
export async function layoutAudit(page, scope = null) {
  return page.evaluate((scopeSel) => {
    const root = (scopeSel && document.querySelector(scopeSel)) || document;
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return false;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || Number(cs.opacity) === 0) return false;
      return !el.closest("[aria-hidden='true'], .hidden");
    };
    const describe = (el) => {
      const txt = (el.getAttribute("aria-label") || el.textContent || el.getAttribute("placeholder") || el.getAttribute("name") || el.id || el.tagName).trim().replace(/\s+/g, " ");
      return `${el.tagName.toLowerCase()}${el.getAttribute("role") ? `[role=${el.getAttribute("role")}]` : ""} "${txt.slice(0, 40)}"`;
    };
    const doc = document.documentElement;
    const overflow = { scrollWidth: doc.scrollWidth, innerWidth: window.innerWidth, overflows: doc.scrollWidth > window.innerWidth };

    const smallTargets = [];
    for (const el of root.querySelectorAll("button, a[href], [role=tab], [role=switch], summary")) {
      if (!visible(el) || el.tabIndex === -1) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 44 || r.height < 44) smallTargets.push({ el: describe(el), w: Math.round(r.width), h: Math.round(r.height) });
    }

    const nameOf = (el) => {
      if (el.getAttribute("aria-label")?.trim()) return "aria-label";
      const lb = el.getAttribute("aria-labelledby");
      if (lb && lb.split(/\s+/).some((id) => document.getElementById(id)?.textContent.trim())) return "aria-labelledby";
      if (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)?.textContent.trim()) return "label[for]";
      const wrap = el.closest("label");
      if (wrap && wrap.textContent.trim()) return "wrapping label";
      if (el.getAttribute("title")?.trim()) return "title";
      if (el.getAttribute("placeholder")?.trim()) return "placeholder";
      return "";
    };
    const unnamed = [];
    const placeholderOnly = [];
    for (const el of root.querySelectorAll("input, select, textarea")) {
      if (el.type === "hidden" || el.type === "file" || !visible(el)) continue;
      const src = nameOf(el);
      if (!src) unnamed.push(describe(el) + (el.type ? ` type=${el.type}` : ""));
      else if (src === "placeholder") placeholderOnly.push(describe(el));
    }
    const imgsNoAlt = [...root.querySelectorAll("img")].filter((i) => !i.hasAttribute("alt")).map((i) => i.src.slice(-60));
    return { overflow, smallTargets, unnamed, placeholderOnly, imgsNoAlt };
  }, scope);
}

/**
 * Is `target` actually visible to the user, i.e. not covered by another
 * element? Samples the centre and four inset corners with elementFromPoint.
 * Returns the list of elements found on top instead of the target.
 */
export async function coveredBy(page, target) {
  const handle = await target.elementHandle();
  if (!handle) return ["(target not found)"];
  return page.evaluate((el) => {
    // A toast is usually pointer-events:none, which elementFromPoint skips —
    // make the target and its ancestors hit-testable for the measurement.
    const touched = [];
    for (let n = el; n && n !== document.body; n = n.parentElement) {
      if (getComputedStyle(n).pointerEvents === "none") { touched.push([n, n.style.pointerEvents]); n.style.pointerEvents = "auto"; }
    }
    const r = el.getBoundingClientRect();
    const inH = Math.min(r.height / 2, r.width / 4); // stay inside rounded / pill corners
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const pts = [[cx, cy], [r.left + inH, cy], [r.right - inH, cy], [cx, r.top + 3], [cx, r.bottom - 3]];
    const hits = [];
    for (const [x, y] of pts) {
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) { hits.push(`point ${Math.round(x)},${Math.round(y)} off-screen`); continue; }
      const top = document.elementFromPoint(x, y);
      if (top && !el.contains(top) && !top.contains(el)) {
        const owner = top.closest("nav, button, [role=status], header") || top;
        hits.push(`${owner.tagName.toLowerCase()}${owner.getAttribute("aria-label") ? `[aria-label="${owner.getAttribute("aria-label")}"]` : ""} at ${Math.round(x)},${Math.round(y)}`);
      }
    }
    for (const [n, v] of touched) n.style.pointerEvents = v;
    return [...new Set(hits)];
  }, handle);
}

export function rectsOverlap(a, b) {
  if (!a || !b) return false;
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

// ---------------------------------------------------------------- runner
export class Runner {
  constructor() {
    this.results = [];
    this.browser = null;
    this.cookie = null;
    this.receipts = null;
    this.extra = {};
  }

  async setup() {
    await startServer();
    this.cookie = await mintSessionToken();
    await warmUp(this.cookie);
    this.browser = await chromium.launch();
    this.receipts = await renderReceipts(this.browser);
  }

  async teardown() {
    await this.browser?.close().catch(() => {});
    await stopServer();
  }

  /**
   * Opens a fresh context for one test case at one viewport.
   * opts: { auth=true, mocks={}, init: (ctx) => {}, clock=true, motion=false }
   *
   * Cases run with prefers-reduced-motion by default, so counters and
   * fades show their final state at once and assertions read real values
   * instead of a number mid-count. `motion: true` turns animations on for
   * the cases that check them.
   */
  async open(vp, opts = {}) {
    const context = await this.browser.newContext({
      ...VIEWPORTS[vp],
      locale: "th-TH",
      timezoneId: "Asia/Bangkok",
      baseURL: CONFIG.base,
      reducedMotion: opts.motion ? "no-preference" : "reduce",
    });
    if (opts.auth !== false) {
      await context.addCookies([{ name: "next-auth.session-token", value: this.cookie, domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax", expires: Math.floor(Date.now() / 1000) + 30 * 86400 }]);
    }
    await context.addInitScript((css) => {
      const add = () => { const s = document.createElement("style"); s.textContent = css; document.documentElement.appendChild(s); };
      if (document.documentElement) add(); else document.addEventListener("DOMContentLoaded", add);
    }, HIDE_DEV_CSS);
    if (opts.init) await opts.init(context);
    const page = await context.newPage();
    // Fake-but-running clock: dates are deterministic, and tests can
    // fastForward through the app's own waits (e.g. batch OCR pacing).
    if (opts.clock !== false) await page.clock.install({ time: NOW });
    const consoleErrors = [];
    page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const text = m.text();
      if (DEV_NOISE.some((re) => re.test(text))) return;
      consoleErrors.push(`console: ${text.slice(0, 300)}`);
    });
    const state = installMocks(page, opts.mocks ?? {}, this.receipts);
    return { context, page, state, consoleErrors };
  }

  /**
   * Runs one test definition at each of its viewports and records a result row per viewport.
   * def: { key, area, scenario, steps, expected, viewports?, timeoutMs?, open?: opts, run(t) → actual string }
   */
  async run(def) {
    if (CONFIG.only.length && !CONFIG.only.some((o) => def.key.includes(o) || def.area.toLowerCase().includes(o.toLowerCase()))) return;
    const vps = (def.viewports ?? ["mobile", "desktop"]).filter((v) => CONFIG.viewports.includes(v));
    for (const vp of vps) {
      const started = Date.now();
      const evidence = [];
      let status = "Pass";
      let actual = "";
      let opened = null;
      let subRecords = [];
      const shotName = (suffix) => `${def.key}${suffix ? "-" + suffix : ""}-${vp}.png`;
      try {
        opened = await this.open(vp, typeof def.open === "function" ? def.open(vp) : def.open);
        const { page, state, context, consoleErrors } = opened;
        const t = {
          vp,
          page,
          context,
          state,
          consoleErrors,
          runner: this,
          receipts: this.receipts,
          notes: [],
          note: (s) => t.notes.push(s),
          /** For `multi` tests: one result row per sub-check ({ check, scenario, expected, actual, pass }). */
          records: [],
          record: (r) => t.records.push(r),
          go: async (p) => {
            await page.goto(p, { waitUntil: "domcontentloaded", timeout: 120e3 });
            await page.waitForLoadState("networkidle", { timeout: 10e3 }).catch(() => {});
          },
          waitText: (text, timeout = 20e3) => page.getByText(text).filter({ visible: true }).first().waitFor({ state: "visible", timeout }),
          visibleText: async (text) => (await page.getByText(text).filter({ visible: true }).count()) > 0,
          shot: async (suffix = "", { fullPage = false } = {}) => {
            const file = shotName(suffix);
            await page.screenshot({ path: path.join(CONFIG.out, file), fullPage, animations: "disabled" }).catch(() => {});
            if (!evidence.includes(file)) evidence.push(file);
            return file;
          },
          upload: async (files, selector = 'input[type="file"]:not([capture])') => {
            await page.locator(selector).first().setInputFiles(files);
          },
        };
        const timeout = def.timeoutMs ?? 90e3;
        let timer;
        const result = await Promise.race([
          def.run(t),
          new Promise((_, rej) => { timer = setTimeout(() => rej(new AssertionError(`timed out after ${timeout / 1000}s`)), timeout); }),
        ]).finally(() => clearTimeout(timer));
        actual = [result, ...t.notes].filter(Boolean).join("; ");
        subRecords = t.records;
      } catch (e) {
        status = "Fail";
        if (process.env.E2E_DEBUG) console.error(e);
        const msg = (e?.message ?? String(e)).split("\n")[0];
        actual = (e instanceof AssertionError ? "" : "ERROR: ") + msg;
      }
      if (opened) {
        const file = shotName(evidence.length ? "end" : "");
        await opened.page.screenshot({ path: path.join(CONFIG.out, file), animations: "disabled" }).catch(() => {});
        evidence.push(file);
        await opened.context.close().catch(() => {});
      }
      if (def.multi && status === "Pass") {
        for (const r of subRecords) {
          const st = r.pass ? "Pass" : "Fail";
          this.results.push({ key: `${def.key}-${r.check}`, area: def.area, scenario: r.scenario, steps: def.steps, expected: r.expected, actual: r.actual, viewport: vp, status: st, evidence, ms: 0 });
          log(`${st === "Pass" ? "PASS" : "FAIL"} ${def.key}-${r.check} [${vp}] ${st === "Fail" ? "— " + r.actual.slice(0, 200) : ""}`);
        }
        continue;
      }
      this.results.push({ key: def.key, area: def.area, scenario: def.scenario, steps: def.steps, expected: def.expected, actual, viewport: vp, status, evidence, ms: Date.now() - started, bug: def.bug });
      log(`${status === "Pass" ? "PASS" : "FAIL"} ${def.key} [${vp}] ${status === "Fail" ? "— " + actual.slice(0, 200) : ""}`);
    }
  }

  /** Writes results.json + the markdown test-case table. Returns { pass, fail }. */
  writeReport() {
    this.results.forEach((r, i) => (r.id = `E2E-${String(i + 1).padStart(3, "0")}`));
    fs.writeFileSync(path.join(CONFIG.out, "results.json"), JSON.stringify(this.results, null, 2));
    const esc = (s) => String(s ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
    const pass = this.results.filter((r) => r.status === "Pass").length;
    const fail = this.results.length - pass;
    const lines = [
      "# E2E test cases — TDFB Expense Tracking (app-web)",
      "",
      `Generated ${new Date().toISOString()} by \`app-web/e2e\` against branch under test. Mobile = Playwright devices['iPhone 13'] (390×664), desktop = 1440×900. All /api/* mocked (except next-auth), fake session as ${USER.name} (team ${TEAM.name}). Browser clock starts at ${NOW.toISOString()}.`,
      "",
      `**Totals:** ${this.results.length} cases — ${pass} Pass, ${fail} Fail. Evidence files are in \`${CONFIG.out}\`.`,
      "",
      "| ID | Area | Scenario | Steps | Expected | Actual | Viewport | Status | Evidence file |",
      "|---|---|---|---|---|---|---|---|---|",
      ...this.results.map((r) => `| ${r.id} | ${esc(r.area)} | ${esc(r.scenario)} | ${esc(r.steps)} | ${esc(r.expected)} | ${esc(r.actual)} | ${r.viewport} | ${r.status} | ${r.evidence.map((f) => esc(f)).join("<br>")} |`),
      "",
    ];
    const md = lines.join("\n");
    fs.writeFileSync(path.join(CONFIG.out, "e2e-test-cases.md"), md);
    if (CONFIG.cases) fs.writeFileSync(path.resolve(CONFIG.cases), md);
    return { pass, fail };
  }
}

/**
 * Entry point shared by every suite file: `node e2e/<suite>.mjs` runs just
 * that suite; run-all.mjs imports the suites and runs them in one server.
 */
export async function runSuites(suites) {
  const runner = new Runner();
  let code = 0;
  try {
    await runner.setup();
    for (const suite of suites) {
      log(`=== suite: ${suite.name}`);
      for (const def of suite.tests) await runner.run(def);
    }
  } catch (e) {
    console.error(e);
    code = 2;
  } finally {
    await runner.teardown();
    const { pass, fail } = runner.writeReport();
    log(`done: ${pass} pass, ${fail} fail → ${CONFIG.out}`);
    if (fail && !code) code = 1;
  }
  process.exit(code);
}

/** True when the given module file is the script node was started with. */
export function isMain(metaUrl) {
  return process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(metaUrl);
}
