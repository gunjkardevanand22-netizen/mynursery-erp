# Production Verification Report

## Executive summary

**Target:** [My Nursery ERP on Render](https://mynursery-erp-tfdv.onrender.com/)

**Environment:** Live application connected to TiDB; ERP record date observed during testing: 2026-12-10.

**Method:** Interactive browser testing of the running application. This was not a code-only review or a load test.

The supplied account authenticated as `nursery_admin`. Core inventory, purchasing, production, booking, sales, labour, expense, reporting, and notification workflows were exercised with clearly labeled QA records. No real-world payment or transfer was made; the small advance and labour payment were entries in the ERP ledger only.

**Overall:** Core workflows tested through the supplied account generally worked. Invoice PDF and CSV exports failed to produce an observed download. Several requested checks remain incomplete because no separate Super Admin or `nursery_user` test access was available, and print output and direct TiDB integrity were not independently verified.

## Current release gate (2026-12-15)

**Assessment: NO-GO recommendation. Readiness score: 55/100. The user explicitly authorized proceeding with deployment despite these open risks on 2026-12-15.**

The score reflects passing automated checks and local workflow coverage, offset by unresolved export verification, production-database migration/restore gaps, and missing durable application-backup storage. It is not a claim that the live service is currently unavailable. The authorization overrides the deployment hold, not the underlying findings or their risk.

### Ready items

- The latest local check passed TypeScript, 60 automated tests, and the production build.
- An isolated MariaDB rehearsal applied migrations 1–20; backup/restore, startup, login, and tenant checks passed in that environment. This does not certify the reported production TiDB target.
- The invoice PDF code now applies browser-compatible colors to the rendered clone and cleans up the export overlay and related resources in `finally`. The code change is present locally but has not passed a real-browser download test.
- Session restoration after an online page reload has a local implementation and regression test; production behavior has not been reverified.
- Offline mutations that fail with 401/403 are now re-queued for retry after a fresh session is saved. CSV and Excel blob URLs are also retained long enough for browser downloads to start; these paths still need real-browser verification.
- At the time of this assessment, no commit, push, production migration, or deployment had occurred. The user has since explicitly authorized those deployment steps despite the NO-GO recommendation.

### Remaining blockers and risks

- **Invoice PDF:** Chrome, Edge, and mobile download/overlay cleanup behavior could not be fully verified against the latest build. The Edge test was interrupted; no successful PDF download is claimed.
- **Other exports:** The earlier production QA run observed no CSV download. The local code now delays CSV/Excel object-URL revocation, but neither download has been verified in a browser. Print output remains untested.
- **Production database:** The report identifies TiDB and `render.yaml` configures port 4000, while `.env.production.example` documents generic MySQL on port 3306. Actual production engine, endpoint, TLS, and current migration version were not independently checked. The local migration rehearsal used MariaDB, not TiDB.
- **Backup durability:** `server/backup.ts` writes JSON snapshots under `NURSERY_DATA_DIR`; Render is configured as a free web service with no persistent disk. These application snapshots are therefore not a proven durable backup. The provider backup/restore process and a restore rehearsal against an isolated TiDB-compatible copy are still required.
- **Production data hygiene:** The historical QA run left labeled QA invoices, purchases, expenses, booking and labour/payment entries in the live ERP. They were not removed. The production owner must review and reconcile them before relying on live financial reports; this report does not authorize cleanup.
- **Availability:** The free Render plan and absence of a persistent app disk do not establish production-grade availability or durable local file storage.

### Recommended risk mitigations

1. Rehearse the current migrations and full restore against an isolated copy using the confirmed production-compatible database engine; record the current production migration version without modifying production.
2. Configure and verify provider-managed off-site backups and restore to an isolated database. If local application snapshots remain required, provide durable storage or an approved external copy.
3. Complete real PDF and CSV download checks in Chrome and Edge, verify overlay/modal cleanup after both success and failure, test multiple downloads and a mobile viewport, and verify Excel export.
4. Have the production owner reconcile the QA ledger records listed above.
5. Record deployment and post-deployment evidence; do not represent unverified browser, migration, or restore checks as passed.

## Working features

- **Authentication:** The supplied `nursery_admin` account logged in; one invalid login was rejected with HTTP 401 and a generic error. Explicit sign-out returned to the sign-in screen. An unauthenticated `GET /api/dashboard` returned HTTP 401.
- **Dashboard:** KPI cards, charts, quick actions, and financial widgets rendered. Checked at 360px, 768px, and 1024px; no horizontal page overflow was observed.
- **Stock:** Created and edited QA product `PRD-0067`; stock summary and inventory batches reflected received and produced inventory.
- **Purchasing:** Created a QA supplier and plant purchase `PLP-0001` (5 plants), then a seed purchase `PUR-0001` (2 packets). Received stock was reflected in batches `BAT-0001` and `BAT-0002`. Purchases were recorded with zero paid.
- **Production:** Created `PROD-0001`, consumed 10 seeds, recorded 10 germinated plants (8 healthy, 2 weak), and transferred 8 ready plants to nursery-produced stock `NPB-0001`. The production view showed seed cost and per-plant cost.
- **Units:** Created a QA unit, a Piece-to-QA-unit conversion (1:12), and a tray mapping (12 plants per tray). The displayed conversion and tray calculations matched the configured values.
- **Booking:** Created `BKG-0001`, recorded a ₹1 ERP-only advance, reserved stock, partially delivered 1 plant, and generated invoice `INV-0002`. The booking changed to **PARTIAL DELIVERY**. The report listed the booking, its ₹33 total, ₹1 advance, ₹32 balance, and ₹11 invoiced from bookings. The booking report did not expose remaining reserved quantity.
- **Sales:** Created a QA farmer and invoice `INV-0001`. Invoice `INV-0002` reflected the partial booking delivery and advance. Invoice totals and customer details were visible in the preview.
- **Labour:** Created QA worker `LAB-0001` at ₹50/day and a one-day entry `LBE-0001`. Selecting the worker changed the entry wage from the form's initial ₹400 to ₹50; the saved entry showed ₹50 earned and ₹50 pending. Recorded an ERP-only ₹1 test payment (`LPAY-0001`); no money was transferred externally.
- **Expenses and reports:** Created QA expense `EXP-0001`. Sales, purchase, stock, production-cost, P&L, and booking reports displayed the test data.
- **Notifications:** Two low-stock notifications for QA records appeared in the application.

## Issues found

### High — Invoice PDF action leaves a blocking overlay

**Observed behavior:** Clicking **Download PDF** did not produce an observed browser download. A visible `html2pdf` overlay remained and intercepted subsequent **Print / PDF** and **Close** clicks. Reloading cleared the overlay but returned the user to sign-in.

**Reproduction:**
1. Sign in and open an invoice preview.
2. Click **Download PDF**.
3. Observe that no file download is reported and the overlay remains.
4. Try **Print / PDF** or **Close**; the overlay intercepts the action.
5. Reload to clear the overlay; the application returns to sign-in.

### Medium — CSV exports do not produce an observed download

**Observed behavior:** No browser download event or file was observed after using CSV export in both Reports & Analytics and Booking reports. The page remained on the report.

**Reproduction:**
1. Open Reports & Analytics, run a report, and click its CSV export.
2. Open Sales & Billing → Advance Bookings, show Booking reports, and click **CSV**.
3. Observe that neither action produces a browser download.

### Medium — Built-in physical units are classified as COUNT

**Observed behavior:** The Units & Conversions list displayed built-in **Gram**, **Kg**, and **Litre** with type **COUNT**. This may lead to invalid unit handling or misleading conversions for mass and volume.

**Reproduction:**
1. Open Stock Management → Units & Conversions.
2. Inspect the built-in Gram, Kg, and Litre rows.
3. Observe their displayed type as **COUNT**.

### Medium — Authenticated session does not survive a full reload

**Observed behavior:** After a successful login, a full-page reload returned the application to sign-in. Explicit logout also returned to sign-in as expected.

**Reproduction:**
1. Sign in with the supplied test account.
2. Reload the page.
3. Observe the sign-in screen instead of the authenticated dashboard.

### Low — Dashboard KPI labels truncate at narrow widths

**Observed behavior:** KPI labels were ellipsized at 360px and on narrower dashboard cards at tablet widths. No horizontal overflow was observed.

**Reproduction:**
1. Open the dashboard.
2. Set viewport width to 360px, then 768px and 1024px.
3. Inspect the KPI card labels; some are truncated.

## Broken or unverified features

- **Broken as observed:** Invoice PDF download/UI flow and CSV download actions, as described above.
- **Not verified:** Actual print output; the browser print flow could not be confirmed. Excel export was not tested.
- **Not verified:** Super Admin login, separate `nursery_user` login, and role-based permission boundaries. The account list showed a `nursery_user` account. After the user reported the separate sessions were ready, both pages visible to the integrated browser still showed sign-in, so no role-specific authentication was exercised.
- **Not verified:** Mobile layouts for every workflow; responsive checks covered the dashboard and sign-in experience, not every module.
- **Not verified:** Direct TiDB inspection, backup/restore integrity, concurrency, or database failover.

## Performance, database, and security

- **Performance:** No blocking slowness was observed during interactive testing. No timing benchmark, stress test, or concurrent-user test was performed. A Google Fonts request returned `ERR_FAILED` during a reload; the application remained usable, and the cause was not established.
- **Database:** QA writes and subsequent application/report reads reflected the created records; no database error surfaced in tested flows. This is application-level verification only, not a direct TiDB integrity check.
- **Security:** Invalid login rejection, logout, and one unauthenticated API request were checked. The API request returned 401. This does not constitute a complete API authorization or role-permission audit.

## QA records left in production

The following QA data was intentionally left in place; no cleanup was performed:

- Product `PRD-0067`; batches `BAT-0001`, `BAT-0002`, and `NPB-0001`.
- Purchases `PLP-0001` and `PUR-0001`; production batch `PROD-0001`.
- Invoices `INV-0001` and `INV-0002`; booking `BKG-0001`.
- Expense `EXP-0001`; worker `LAB-0001`; labour entry `LBE-0001`; labour payment entry `LPAY-0001`.
- QA supplier, farmer, unit, conversion, and tray-capacity records using the `QA PostDeploy` label/date suffix.

Do not treat the ERP-only payment entries as evidence of external payments. Remove QA records only after coordinating with the production owner.
