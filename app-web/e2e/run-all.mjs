/**
 * Runs every e2e suite against one `next dev` server and writes
 * <out>/e2e-test-cases.md + results.json + screenshots.
 *
 *   node e2e/run-all.mjs [--out=dir] [--port=3110] [--viewports=mobile,desktop]
 *                        [--only=key-or-area,...] [--suites=capture,batch,...]
 *                        [--cases=/path/to/e2e-test-cases.md]
 */
import { opt, runSuites } from "./lib/harness.mjs";
import { suite as nav } from "./nav.mjs";
import { suite as capture } from "./capture.mjs";
import { suite as batch } from "./batch.mjs";
import { suite as review } from "./review.mjs";
import { suite as dashboard } from "./dashboard.mjs";
import { suite as receiptDoc } from "./receipt-doc.mjs";
import { suite as bugReport } from "./bug-report.mjs";
import { suite as layout } from "./layout.mjs";

const ALL = { nav, capture, batch, review, dashboard, "receipt-doc": receiptDoc, "bug-report": bugReport, layout };
const pick = opt("suites", "").split(",").filter(Boolean);
const suites = pick.length ? pick.map((k) => {
  if (!ALL[k]) throw new Error(`unknown suite "${k}" — one of ${Object.keys(ALL).join(", ")}`);
  return ALL[k];
}) : Object.values(ALL);

runSuites(suites);
