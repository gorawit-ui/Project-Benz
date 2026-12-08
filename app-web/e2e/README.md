# End-to-end UI tests (Playwright, mocked APIs)

Plain Node scripts — no test runner. They start `next dev` themselves, fake a
next-auth session (a JWT cookie signed with a throwaway secret, no Google),
answer every `/api/*` call except `/api/auth/*` from a stateful mock, and drive
the real UI in Chromium at **mobile** (`devices['iPhone 13']`) and **desktop**
(1440×900).

```bash
cd app-web
node e2e/run-all.mjs                        # every suite, both viewports (~4 min)
node e2e/capture.mjs                        # one suite on its own
node e2e/run-all.mjs --suites=batch,review  # pick suites
node e2e/run-all.mjs --only=cap-dup,lay-form --viewports=mobile
node e2e/run-all.mjs --out=/tmp/e2e --cases=/tmp/e2e-test-cases.md
```

Needs `npm ci` done and Playwright's Chromium available (`require('playwright')`
must resolve; nothing is installed by the scripts). Port 3110 must be free
(`--port=` to change). Exit code 0 = all pass, 1 = some fail, 2 = harness error.

Output (default `e2e/out/`, git-ignored): one PNG per case/viewport,
`results.json`, `e2e-test-cases.md` (ID, area, scenario, steps, expected,
actual, viewport, status, evidence), `next-dev.log`.

| File | Covers |
|---|---|
| `nav.mjs` | 4 tabs at both viewports, active tab, logout, login redirect + AccessDenied |
| `capture.mjs` | single bill: OCR success/low/503/timeout + retry, manual entry, validation, VAT maths, petty-cash auto-switch, duplicate confirm/edit, draft recovery, >4 MB photo shrink, >4 MB PDF, failed save, >20 files |
| `batch.mjs` | 2–20 bills: paced OCR (fake clock skips the 15 s spacing), ready count, partial submit, dry-run 409 duplicates, partial failure, late OCR during save, leftover bill |
| `review.mjs` | list, duplicate badge, bulk approve (+ partial failure), ต้องแก้ไข needs a reason, ต้องแก้ไข tab + edit dialog (PATCH), lightbox |
| `dashboard.mjs` | cards, filters, cancel modal, repayment toggle (+ revert), month switch, empty month |
| `receipt-doc.mjs` | saved-payee picker, Thai baht text, link last month's cash bill, success card in view, validation |
| `bug-report.mjs` | Billi sheet: empty/blank message, send with screenshot, close |
| `layout.mjs` | every screen: horizontal overflow, tap targets ≥ 44 px (mobile), accessible names + img alt, console errors, controls hidden under nav/Billi, sticky save bars and toasts vs nav/Billi |

`lib/harness.mjs` (server, session cookie, contexts, runner, layout audit),
`lib/mocks.mjs` (stateful API mock; every request is recorded in
`state.requests` with parsed JSON / multipart so tests assert what the UI
sent), `lib/fixtures.mjs` (rows, OCR payloads, payees, generated receipt
images and oversized files), `lib/form.mjs` (single-bill form locators).

Notes

- The browser clock is installed at 2026-11-26 14:20 (Asia/Bangkok) and keeps
  running; tests call `page.clock.fastForward()` to skip the app's own waits
  (batch OCR pacing, the 55 s OCR timeout). `E2E_NOW=<ISO>` changes the start.
- `next dev` runs React StrictMode, so mount effects run twice: one capture
  makes two `/api/ocr` calls. Tests key OCR answers off the file name or a
  flag, never off call order. Production builds don't do this.
- A test marked `bug: true` asserts the behaviour we expect; it fails until
  the app is fixed.
- Some batch tests switch the form's native validation off in the DOM
  (`noValidate`) to reach the app's own submit logic — see
  `batch-partial-submit` for why.
- `E2E_DEBUG=1` prints full stack traces of failing steps.
