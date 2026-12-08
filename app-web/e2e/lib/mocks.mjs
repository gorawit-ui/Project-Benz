/**
 * Stateful /api/* mock for the e2e suite.
 *
 * Every browser call to /api/* except /api/auth/* (which goes to the real
 * next-auth handler, so useSession/getServerSession stay real) is answered
 * here. Each request is recorded in `state.requests` (JSON bodies parsed,
 * multipart bodies split into fields + file metadata) so tests can assert
 * exactly what the UI sent. Writes (POST/PATCH) mutate `state.rows`, so a
 * reload or a follow-up GET sees the change.
 *
 * cfg (all optional):
 *   rows            initial rows (default: fixtures.baseRows())
 *   months          month list for /api/expenses/months
 *   lastMonthRows   rows returned for MONTHS[1]
 *   needsFixExtra   extra {monthTab,row} items for /api/expenses/needs-fix
 *   petty           fixed usedThisMonth for /api/expenses/petty-cash-status
 *   ocr             function({filename, count, state, req}) → OCR reply:
 *                     { data } | { failure } | { status, json } | "hang"
 *                     (may include `delay` ms) — default: OCR_FULL
 *   override        async ({ p, method, url, req, route, state, json }) →
 *                     truthy when it answered the request itself
 *   delayMs         per-endpoint artificial latency, e.g. { "POST /api/expenses": 800 }
 */
import { MONTHS, OCR_FULL, TEMPLATES, TINY_PDF, Y, M, TODAY, pad, P, USER, baseRows, drive, pettyUsed } from "./fixtures.mjs";

/** Minimal multipart/form-data parser: fields as strings, files as metadata. */
export function parseMultipart(buf, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || "");
  if (!m || !buf) return null;
  const boundary = Buffer.from("--" + (m[1] || m[2]));
  const out = { fields: {}, files: [] };
  let pos = buf.indexOf(boundary);
  while (pos !== -1) {
    const next = buf.indexOf(boundary, pos + boundary.length);
    if (next === -1) break;
    const part = buf.subarray(pos + boundary.length + 2, next - 2); // skip CRLF after boundary, drop CRLF before next
    const headerEnd = part.indexOf("\r\n\r\n");
    if (headerEnd !== -1) {
      const headers = part.subarray(0, headerEnd).toString("utf8");
      const body = part.subarray(headerEnd + 4);
      const name = /name="([^"]*)"/i.exec(headers)?.[1] ?? "";
      const filename = /filename="([^"]*)"/i.exec(headers)?.[1];
      const ctype = /content-type:\s*([^\r\n]+)/i.exec(headers)?.[1]?.trim() ?? "";
      if (filename !== undefined) out.files.push({ name, filename, contentType: ctype, size: body.length, head: body.subarray(0, 8).toString("latin1") });
      else out.fields[name] = body.toString("utf8");
    }
    pos = next;
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function installMocks(page, cfg = {}, receipts = {}) {
  const state = {
    rows: structuredClone(cfg.rows ?? baseRows()),
    lastMonthRows: structuredClone(cfg.lastMonthRows ?? []),
    needsFixExtra: structuredClone(cfg.needsFixExtra ?? []),
    requests: [],
    ocrCount: 0,
    uploadCount: 0,
    nextId: 152,
    /** Resolvers for requests deliberately left hanging; released on page close. */
    hanging: [],
  };
  const hang = () => new Promise((resolve) => { state.hanging.push(resolve); page.once("close", resolve); });

  page.route((url) => url.pathname.startsWith("/api/"), async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const method = req.method();
    if (p.startsWith("/api/auth/")) return route.fallback();

    // Record what the UI sent.
    const rec = { method, path: p, query: Object.fromEntries(url.searchParams), t: Date.now() };
    const ctype = req.headers()["content-type"] || "";
    try {
      if (ctype.includes("application/json")) rec.json = req.postDataJSON();
      else if (ctype.includes("multipart/form-data")) rec.multipart = parseMultipart(req.postDataBuffer(), ctype);
    } catch (e) {
      rec.parseError = String(e);
    }
    state.requests.push(rec);

    const json = (body, status = 200, headers) => route.fulfill({ status, json: body, headers }).catch(() => {});
    const delay = cfg.delayMs?.[`${method} ${p}`] ?? cfg.delayMs?.[p];
    if (delay) await sleep(delay);

    try {
      if (cfg.override && (await cfg.override({ p, method, url, req, route, state, json, rec, hang }))) return;

      if (p === "/api/expenses/months") return json({ months: cfg.months ?? MONTHS });
      if (p === "/api/expenses/petty-cash-status") return json({ usedThisMonth: cfg.petty ?? pettyUsed(state.rows), threshold: 20000 });

      if (p === "/api/expenses" && method === "GET") {
        const month = url.searchParams.get("month") || MONTHS[0];
        const billDate = url.searchParams.get("billDate");
        if (billDate) return json({ rows: state.rows, month: MONTHS[0] });
        if (month === MONTHS[0]) return json({ rows: state.rows, month });
        if (month === MONTHS[1]) return json({ rows: state.lastMonthRows, month });
        return json({ rows: [], month });
      }
      if (p === "/api/expenses" && method === "POST") {
        const body = rec.json ?? {};
        const created = { ...body, id: `${P}-0${state.nextId++}`, status: "รอตรวจ", recordedAt: new Date().toISOString(), recordedBy: USER.name, repaymentStatus: "ยังไม่จ่ายคืน", receiptDocLink: "", odooId: "", reviewedBy: "", reviewedAt: "", note: "" };
        state.rows.unshift(created);
        await sleep(300);
        return json({ row: created }, 201);
      }
      if (p === "/api/expenses/needs-fix") {
        const items = state.rows.filter((r) => r.status === "ต้องแก้ไข").map((row) => ({ monthTab: MONTHS[0], row }));
        items.push(...state.needsFixExtra.filter((it) => it.row.status === "ต้องแก้ไข"));
        return json({ items });
      }
      let m;
      if ((m = /^\/api\/expenses\/([^/]+)$/.exec(p)) && method === "PATCH") {
        const id = decodeURIComponent(m[1]);
        const { fields = {} } = rec.json ?? {};
        const apply = (r) => (r.id === id ? { ...r, ...fields, status: "รอตรวจ" } : r);
        state.rows = state.rows.map(apply);
        state.needsFixExtra = state.needsFixExtra.map((it) => ({ ...it, row: apply(it.row) }));
        await sleep(250);
        return json({ ok: true });
      }
      if (p === "/api/expenses/batch") {
        const { items = [], dryRun } = rec.json ?? {};
        if (dryRun) return json({ ok: true, duplicates: [], fundTypes: items.map((it) => it.fundType) });
        const saved = items.map((it) => ({ ...it, id: `${P}-0${state.nextId++}`, status: "ตรวจแล้ว" }));
        state.rows.unshift(...saved);
        return json({ rows: saved }, 201);
      }
      if ((m = /^\/api\/expenses\/([^/]+)\/status$/.exec(p))) {
        const { status, note } = rec.json ?? {};
        state.rows = state.rows.map((r) => (r.id === decodeURIComponent(m[1]) ? { ...r, status, note: note || r.note, reviewedBy: "สิริรัตน์ วงศ์ทอง" } : r));
        await sleep(150);
        return json({ ok: true });
      }
      if ((m = /^\/api\/expenses\/([^/]+)\/repayment-status$/.exec(p))) {
        const { repaymentStatus } = rec.json ?? {};
        state.rows = state.rows.map((r) => (r.id === decodeURIComponent(m[1]) ? { ...r, repaymentStatus } : r));
        return json({ ok: true });
      }
      if (p === "/api/ocr") {
        state.ocrCount++;
        const filename = rec.multipart?.files?.[0]?.filename ?? "";
        const reply = (cfg.ocr ? await cfg.ocr({ filename, count: state.ocrCount, state, req, rec }) : null) ?? { data: OCR_FULL() };
        if (reply === "hang") {
          await hang();
          return route.abort().catch(() => {});
        }
        await sleep(reply.delay ?? 300);
        if (reply.status) return json(reply.json ?? {}, reply.status);
        return json(reply.failure ? { data: {}, failure: reply.failure } : { data: reply.data ?? {} });
      }
      if (p === "/api/upload") {
        // Counter, not a timestamp: Promise.all uploads in one millisecond must still get distinct links.
        const id = `upl${++state.uploadCount}x${Date.now().toString(36)}`;
        return json({ fileId: id, webViewLink: drive(id) });
      }
      if ((m = /^\/api\/drive-file\/([^/]+)$/.exec(p))) {
        const img = receipts[m[1]] ?? receipts.rcptofficemate;
        return route.fulfill({ status: 200, contentType: "image/jpeg", body: img }).catch(() => {});
      }
      if (p === "/api/payee-templates") {
        if (method === "GET") return json({ templates: TEMPLATES });
        if (method === "DELETE") return json({ ok: true });
        return json({ template: TEMPLATES[0] }, 201);
      }
      if (p === "/api/receipt-doc") {
        await sleep(500);
        const linked = rec.multipart?.fields?.expenseRowId ?? "";
        return route
          .fulfill({
            status: 200,
            contentType: "application/pdf",
            body: TINY_PDF,
            headers: {
              "X-Drive-Web-View-Link": drive("receiptdocpdf"),
              ...(linked ? { "X-Linked-Expense-Id": linked, "X-Cash-Bill-Bundle-Link": `https://drive.google.com/drive/folders/bundle${linked}` } : {}),
              "X-Doc-Date-Compact": `${Y}${pad(M + 1)}${pad(TODAY)}`,
            },
          })
          .catch(() => {});
      }
      if (p === "/api/report-bug") {
        await sleep(300);
        return json({ ok: true });
      }
      state.unhandled = (state.unhandled ?? []).concat(`${method} ${p}`);
      return json({ error: "not mocked" }, 404);
    } catch (e) {
      return json({ error: String(e) }, 500);
    }
  });
  return state;
}

/** Requests matching method + path (path may be a RegExp). */
export function reqs(state, method, pathOrRe) {
  return state.requests.filter((r) => r.method === method && (pathOrRe instanceof RegExp ? pathOrRe.test(r.path) : r.path === pathOrRe));
}
