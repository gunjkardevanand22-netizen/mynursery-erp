# Production Verification Report

## Current production status (2026-12-16, after deployment)

**Assessment: the latest code is deployed and the service is responding, but full production readiness is not established.** This section supersedes the earlier diagnostic snapshot and the 2026-12-15 release gate below.

### Confirmed production evidence

- Render service `srv-dccsfitbedkc73euf2k0` is live at `https://mynursery-erp-tfdv.onrender.com`, on the `main` branch, Oregon (US West), Free plan. The active deployment `dep-dch3dvdg1s2s73b6qjlg` completed successfully in 1m 1s from commit `d4caaac` on 2026-12-16.
- `npm run check` and GitHub Actions CI for `d4caaac` passed (TypeScript, 60 tests, production build). The build still reports large lazy ExcelJS/PDF chunks; this is a performance optimization item, not the observed startup failure.
- Post-deploy public checks passed: `/health` 200 with `status: ok`, `/api/health` 200, homepage 200, and `/api/auth/status` 200 with `hasSuperAdmin: true`. Unauthenticated `GET /api/dashboard` returned the expected 401. Responses included CSP and HSTS headers.
- TiDB Cloud cluster `my-nursery-db` was Active in Singapore; `VERSION()` returned `8.0.11-TiDB-v8.5.3-serverless`. The live app's auth-status check and the successful post-deploy schema migration confirm application-to-database connectivity. Provider SQL Editor queries also succeeded.
- Before deployment, TiDB was at migration v17 and the v18-v20 target tables were absent. After deployment, a read-only query confirmed schema version 20, all three tables (`nursery_memberships`, `offline_mutation_receipts`, `offline_resource_revisions`), and three membership rows. The pre-deploy user aggregate showed two `nursery_admin`, one `nursery_user`, and one `super_admin`; all three tenant users had nursery IDs. The applied v18-v20 migrations were additive.
- TiDB showed a successful provider backup from 2026-12-15 18:00:45 UTC, expiring 2026-12-16 18:00:45 UTC; it was still within its retention window at deployment time. A restore rehearsal has not been performed.
- Render logs for the earlier cold start showed `npm start` at 12:06:02, listener binding at 12:06:05, schema load at 12:06:06, and startup complete at 12:06:21 on 2026-12-16. The Render dashboard warns that Free services spin down and requests can be delayed by 50 seconds or more. The app's 503 `{"status":"starting"}` occurred during readiness initialization and is consistent with that cold start; later health and DB-backed checks succeeded. Evidence does not support a persistent DB connection failure.
- Render Settings showed branch `main`, auto-deploy `On Commit`, build command `npm ci --include=dev && npm run build`, and start command `npm start`. The deploy history contained only manual deployments and the live service had been on `cac5156` while `main` was at `d4caaac`. A manual deploy of `d4caaac` resolved the application-code lag. A later push of `cc54c4b` (documentation and the standalone publisher utility only; no server runtime changes) also did not trigger a deploy, so the auto-deploy issue is reproducible. The server remains on `d4caaac`, which is the latest server-code commit. The reason the configured trigger is not delivering deploys remains unverified.
- Render Connect reports shared Oregon outbound ranges `74.220.48.0/24` and `74.220.56.0/24`. TiDB Networking currently allows all public IPv4 addresses (`0.0.0.0`-`255.255.255.255`). This is a confirmed security exposure. Do not narrow the allowlist until every legitimate client (including operational tools) is inventoried; add the Render ranges and any approved admin/CI ranges, then verify connectivity.
- Code search found `publisher-tools/license-manager.mjs` as another direct TiDB client. It previously omitted TLS and only accepted `DB_DATABASE`/`DB_USERNAME`, despite the production example using `DB_NAME`/`DB_USER`. The update supports both aliases and verified TLS in production, validates its connection settings, passed `node --check` plus `npm run check`, and is published on `main` in `cc54c4b`. It is a standalone publisher-side tool, not part of the Render server runtime. The publisher operator's egress IP/range is still unknown and must be included before tightening the TiDB allowlist.
- The Render environment contains the expected DB, session, proxy, CORS, licensing, and bootstrap variable keys. Secret values were not read or disclosed. Runtime checks confirm the deployed app can connect to its DB, but the exact DB host/port/user and secret values were not independently inspected.
- The previous interactive business-flow QA and export findings in this report refer to the earlier live release. They were not repeated against `d4caaac`. No authenticated role-based E2E test, real export download, restore rehearsal, load test, or failover test is claimed for this deployment.

### Remaining blockers, severity, and remediation

| Severity | Finding | Action |
| --- | --- | --- |
| Critical | TiDB public endpoint allows all IPv4 addresses. | Commit/release the TLS-capable publisher-tool update, inventory every legitimate DB client and operator egress, then restrict to the verified Render and approved operational ranges and verify connectivity. |
| High | Render Free spins down; cold starts can delay requests by 50+ seconds and may expose transient starting responses. | Move to an always-on plan if production availability/latency is required; otherwise document the cold-start behavior and use a readiness-aware client/retry policy. |
| High | Provider backup succeeded, but restore has not been rehearsed. | Restore the provider snapshot to an isolated TiDB-compatible environment and verify schema/data recovery before relying on it as the recovery plan. |
| High | Full post-deploy authenticated workflows and role boundaries were not re-tested. | Use separate approved test accounts to verify admin/user/Super Admin access, key representative writes, exports, and denied permissions without adding QA data to production. |
| Medium | Auto-deploy is configured but did not trigger for two pushes. | Investigate Render/GitHub webhook delivery and alert if source SHA and live server SHA diverge; use a manual deploy for server-code releases until fixed. |

### Root-cause conclusions

- **Earlier 503:** transient readiness during a Render Free cold start is the best-supported explanation. Render logs show successful DB/schema startup and completion; subsequent live checks pass. No persistent DB outage is confirmed.
- **Local DB probe failure:** the local `.env` points to loopback on port 3306 with a blank password, and no local DB listener exists. This is a local development setup issue, separate from production.
- **Deployment lag:** Render was live on `cac5156` while `main` was `d4caaac`. The manual deployment of `d4caaac` succeeded. The setting is On Commit, but no automatic deploy event is evidenced; the missed trigger's underlying cause remains unverified.

### Historical blocker checklist (before dashboard access; superseded)

> Historical pre-dashboard-access assessment below; its claims that Render/TiDB were inaccessible and the service was currently unverified are superseded by the current evidence above.

| Severity | Blocker | Evidence needed / action |
| --- | --- | --- |
| Critical | Live service is not verified ready | Confirm the canonical service hostname in Render. Provide read-only access to the existing service or sanitized **Deploys, Events, and runtime Logs** for the latest deployment: deploy ID, commit SHA, status, and startup output from process launch through the DB/migration/readiness lines. Do not include secret values. |
| Critical | Production TiDB connectivity is unknown | In Render Environment, confirm presence and correctness without disclosing secrets: `DB_HOST` matches the TiDB public hostname, `DB_PORT=4000`, `DB_NAME`, `DB_USER`, non-empty `DB_PASSWORD`, `DB_SSL=true`, and optional `DB_SSL_CA` only if required. Confirm the TiDB cluster is Active and its network allowlist permits the Render service's outbound IPs. The password should remain in Render's secret store, never in chat. |
| High | Local development DB is unavailable | Start the intended local MySQL service on the configured loopback/3306 endpoint and configure a valid local password, or change local `.env` to the intended DB endpoint/port/SSL settings. Do not point local development at production merely to make this probe pass. |
| High | Production schema/backup state is unverified | From the TiDB SQL Editor, provide read-only results for `SELECT DATABASE(), VERSION()` and the latest `schema_migrations` rows; verify target tables and DDL permissions. Confirm a current successful provider backup and a rehearsed restore plan before any deployment that could apply pending migrations. |
| High | Deployment identity and release state are unknown | In Render, confirm linked branch, current deployed commit, plan/region, auto-deploy status, and whether the latest `main` commit (`d4caaac`) was deployed. The repository has no Render deployment workflow and no Render CLI/API access was available here. |
| Medium | End-to-end behavior is unverified | Once a healthy staging/live target is available, run smoke tests with separate non-production accounts for nursery admin, manager, staff, and Super Admin; verify login, tenant switching, representative reads/writes, exports, and denied permissions. Do not share production passwords in chat. |

### Startup dependency and environment audit (code-level; still applicable)

The server binds the HTTP listener first, then initializes in this order:

1. Import and validate DB settings; run `SELECT 1` through the MySQL pool.
2. Load `schema.sql` and ensure baseline indexes.
3. Run pending numbered migrations; if any are pending, create and validate a local pre-migration JSON snapshot before applying them.
4. Load route modules, verify/create the Super Admin, and recover interrupted updater state.
5. Register routes, perform the initial daily-backup check, then set readiness to true.

`/health` and `/api/health` return 503 with `"starting"` until step 5 completes. A failure in the startup promise logs `Failed to start My Nursery ERP application`, closes the listener, and exits non-zero. The initial HTTP 503 therefore confirms a process had bound the port but had not completed initialization. It does **not** establish which dependency is responsible. The later probe that received no HTTP response is consistent with a stopped/restarting instance, but Render events are needed to confirm that.

| Variable | Startup requirement / behavior |
| --- | --- |
| `PORT` | Render-injected; must be an integer TCP port from 1 to 65535. Do not pin a production value. `DEFAULT_APP_PORT` is only a fallback. |
| `TRUST_PROXY_HOPS` | Optional; defaults to 0. If supplied, it must be a non-negative integer. The blueprint sets 1. Invalid input fails before the listener starts. |
| `DB_HOST` | Required hostname only (no URL scheme). |
| `DB_NAME` or `DB_DATABASE` | One required; `DB_NAME` takes precedence if both are set and differ. |
| `DB_USER` or `DB_USERNAME` | One required; `DB_USER` takes precedence if both are set and differ. |
| `DB_PASSWORD` | Required and non-empty in production. It is used as a raw password, not parsed from `DATABASE_URL`. |
| `DB_PORT` | Defaults to 3306 in code. The documented TiDB production endpoint requires 4000. |
| `DB_SSL` | Production connections always use TLS; explicit `false` is rejected. The blueprint sets `true`. |
| `DB_SSL_CA` | Optional PEM for a provider/custom CA when required; escaped `\\n` is converted to newlines. |
| `DB_CONNECTION_LIMIT` | Optional positive integer; code default 10, blueprint value 5. |
| `SESSION_SECRET` | Required at startup with at least 32 non-whitespace characters. |
| `SUPER_ADMIN_USERNAME`, `SUPER_ADMIN_PASSWORD` | Required only when the DB contains no Super Admin; username must match the application format and password must be at least 12 characters. |
| `NODE_ENV` | Set to `production` by the blueprint; forces TLS and production security headers. |
| `NURSERY_DESKTOP_MODE` | Must be `false` for the Render web service. Desktop mode also enforces licensing behavior. |
| `NURSERY_LICENSE_REQUIRED` | Blueprint sets `false`. If enabled, a valid license is required for API access. |
| `CORS_ORIGINS` | Optional comma-separated exact origins; empty is expected for the same-origin Render app. |
| `NURSERY_CUSTOMER_ID` | Optional; defaults to `default`. |
| `DATABASE_URL` | Not supported by the runtime DB pool; if this is the only DB setting, startup fails. |

`NURSERY_DATA_DIR`, `DB_SSL_CA`, license-key settings, and updater-feed settings are optional. `NURSERY_DATA_DIR` only changes local-file placement; it does not make the Render Free filesystem durable. The blueprint includes the production-critical DB keys and defaults, but its `sync: false` entries are values that must be supplied in the actual service environment.

### Historical likely Render 503 causes, ranked (superseded by the log evidence above)

1. **DB endpoint/environment/network failure — highest likelihood.** DB verification is the first blocking startup dependency. The local development `.env` is definitely unusable as a TiDB endpoint (loopback, 3306, blank password, no listener); however, the actual Render environment is unknown. A previous report recorded a DB-configuration validation failure for deploy `1517c77`, followed by code commits restoring the documented DB aliases. Render may still have missing/stale values, a wrong host/port, an inactive TiDB cluster, or an allowlist rejection. `ECONNREFUSED` indicates TCP was refused before credentials/TLS are checked; a bad password normally reports `ER_ACCESS_DENIED_ERROR`, and TLS problems occur after TCP connects.
2. **Pending migration/schema/backup failure or long execution — plausible.** The current code reaches version 20; the last documented TiDB state was v17 on 2026-12-15, so v18-v20 were then pending. This state is stale until queried. The migrator performs schema DDL and, when migrations are pending, scans and validates a full local backup before applying DDL. Missing DDL privileges, incompatible existing schema/data, TiDB SQL behavior, backup I/O failure, or a long-running migration can delay readiness or terminate startup.
3. **Session or Super Admin bootstrap configuration — plausible after DB/migrations.** A missing/short `SESSION_SECRET` always fails `ensureSuperAdmin`. Missing/invalid bootstrap username/password fails only if no Super Admin row already exists. The local `.env` passes the secret-length checks, but that says nothing about Render's values or the production DB contents.
4. **Runtime/health-check configuration — lower likelihood for the first JSON 503.** The blueprint's build/start/health paths match the source, and the observed JSON is from the app's own `/health` handler. Invalid `PORT` or `TRUST_PROXY_HOPS` normally prevents the app from serving that handler; a wrong health path would not produce this app-specific JSON. A later no-response probe could indicate a process restart, Render instance loss, or a separate transient network issue.
5. **Resource exhaustion — currently unsupported by evidence.** No Render metrics or restart/OOM events were available. The local successful build does not rule out runtime memory pressure, but the code-level `"starting"` response alone is not evidence of it.

### Historical Render evidence checklist (now partially resolved)

- **Deploy/build logs:** deployment ID, source commit, selected runtime/Node version, build command and exit status; full `npm ci`/`npm run build` tail; confirmation the generated `server-dist/server.mjs` and `dist/index.html` are present.
- **Service events/runtime logs:** service start/stop/restart timestamps, instance exit reason, deploy status, and logs from process launch through either `My Nursery ERP startup completed` or failure. Capture `My Nursery ERP listening`, `[database] Verifying...`, `[database] ... verified/failed`, `Loading runtime schema`, migration version/applied versions, `Failed to start...`, `Failed to bind...`, backup warnings, and any OOM/health-check restart events. The app logs DB error code/errno/SQL state without logging the password; redact host/user if sharing externally.
- **Health-check evidence:** exact Render-configured health path, probe timestamps/status/body, and the service hostname shown in current Render Settings. Confirm both `/health` and `/api/health` return HTTP 200 with `"status":"ok"` after startup.
- **Environment audit:** report only whether each key is present and the non-secret expected values listed above. For `DB_HOST`, state whether it exactly matches the TiDB public hostname; do not paste passwords, session secrets, or a connection URL.
- **TiDB evidence:** cluster Active state; Render outbound IP allowlist status; successful provider-side connection/TLS settings; read-only current database/version and latest migration rows; account privileges. These distinguish DNS, routing/firewall, port, authentication, TLS, schema, and migration causes.

### TiDB, migration, and backup prerequisites

- Use the TiDB Cloud public MySQL-compatible hostname, port 4000, and TLS verification. The configured user must have the DML and schema privileges required by `schema.sql` and migrations (including table/index creation and alteration). Add Render's current outbound IPs to the TiDB allowlist when one is enabled; a local workstation allowlist entry does not permit Render traffic.
- `DB_HOST` must be a bare hostname. Do not substitute `DATABASE_URL`; the runtime explicitly ignores it. Keep the raw password in Render's secret environment, and keep `DB_SSL=true`.
- Before permitting a deploy that may migrate, verify a current successful TiDB provider snapshot and a restore procedure. Rehearse restore against an isolated TiDB-compatible database; a MariaDB rehearsal is not proof of TiDB compatibility. Read the current `schema_migrations` history and target-table presence first. Do not manually run the migration SQL or repeatedly redeploy a partially applied MySQL/TiDB DDL migration.
- The application's pre-migration JSON backup is local to the service filesystem and cannot be treated as an off-site or durable recovery point on Render Free. Reconcile this with a provider-managed backup and restore plan before making production schema changes.

### Historical readiness conclusion (superseded)

**Confirmed working:** local type-check, automated suite, production build, and the latest GitHub CI run. The Render blueprint and server startup commands are internally consistent.

**Confirmed failing:** local DB connection to the configured loopback endpoint (no local DB listener; `ECONNREFUSED`); public health probes returned 503 or did not receive a response.

**Still assumptions:** Render's actual environment and deployed commit; Render-to-TiDB network/TLS/authentication; current TiDB migration version and backup; successful startup; and all production user flows. Production readiness remains unverified until the critical and high blockers above are cleared and recorded.

## Executive summary

**Target:** [My Nursery ERP on Render](https://mynursery-erp-tfdv.onrender.com/)

**Environment:** Live application connected to TiDB; ERP record date observed during testing: 2026-12-10.

**Method:** Interactive browser testing of the running application. This was not a code-only review or a load test.

The supplied account authenticated as `nursery_admin`. Core inventory, purchasing, production, booking, sales, labour, expense, reporting, and notification workflows were exercised with clearly labeled QA records. No real-world payment or transfer was made; the small advance and labour payment were entries in the ERP ledger only.

**Overall:** Core workflows tested through the supplied account generally worked. Invoice PDF and CSV exports failed to produce an observed download. Several requested checks remain incomplete because no separate Super Admin or `nursery_user` test access was available, and print output and direct TiDB integrity were not independently verified.

## Historical release gate (2026-12-15; superseded by the current status above)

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
