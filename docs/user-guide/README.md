# User guide

`TDFB-Expense-user-guide.pdf` is the short illustrated guide for team members
(6 pages). `user-guide.html` is its source and `images/` holds the screenshots.
The guide deliberately does not mention the web address.

## Regenerate

1. Screenshots (sample data from the mocked app, no real Sheet or Drive):
   `cd app-web && node e2e/manual-shots.mjs --viewports=mobile --out=<dir>`, then
   copy the PNGs you need into `images/` (resized to 585px wide).
2. PDF: open `user-guide.html` in Chromium and print to A4 with backgrounds
   (Playwright: `page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true })`).
