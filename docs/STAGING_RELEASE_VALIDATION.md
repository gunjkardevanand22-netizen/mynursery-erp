# Final Handoff Report: Local Verification and Staging Readiness

**Report date:** 2026-12-15

**Decision:** **NO-GO for production** until the staging release gates below pass.

**Production readiness score:** **35/100** (verification completeness, not a code-quality score).

## Executive summary

No staging URL, staging build identifier, staging test accounts, or device-farm
access was provided for this run. The previously used database and loopback
application were disposable local verification resources; they have been
stopped and removed. No staging or production system was contacted or changed.

Local verification carried forward from the hardening run:

- `npm.cmd run check` passed: TypeScript, **57/57 tests**, and production build.
- Local owner nursery switching showed tenant-specific dashboard totals.
- Green/Rose manager and staff product reads returned only their own nursery's
  product records.
- Manager access to reports, user listing, and audit logs returned HTTP 200;
  staff access returned HTTP 403.
- Missing idempotency keys and missing protected-resource LWW metadata returned
  HTTP 400. A repeated idempotency key produced one product, and a stale edit
  did not overwrite a newer edit.
- Five local offline mutations (plant, purchase, employee update, and attendance)
  survived reload/fresh-page testing and eventually synchronized without a
  duplicate product or purchase.

These are **local results only**, not staging passes. No complete owner,
manager, or staff workflow was run in staging. The end-to-end module, mobile
browser, and full browser-process restart checks below remain blocked.

## Completed features

The following implementation is present in the current worktree. This is a
handoff summary, not a request for further feature development:

- Multi-nursery memberships distinguish owner, manager, and staff access;
  owners can switch assigned nurseries, while managers and staff remain scoped
  to their assigned nursery.
- Tenant-scoped API access and manager-only access for reports, user listing,
  and audit logs are enforced by the server.
- Offline sessions, cached API responses, and queued mutations use IndexedDB.
  Supported writes queue locally, survive reload, and synchronize when the app
  is open and connected.
- Idempotency keys protect queued writes from duplicate effects; protected
  updates carry edit timestamps and device identifiers for latest-edit-wins
  resolution.
- Optimistic cached projections and immediate UI updates are implemented for
  supported product, employee, and attendance workflows.
- Application screens are route-lazy-loaded. The main entry bundle was reduced
  from about 771 KB to about 292 KB, while optional ExcelJS and PDF chunks
  remain oversized.

Relevant implementation areas include [App.tsx](../src/App.tsx),
[api.ts](../src/lib/api.ts), [offlineStore.ts](../src/lib/offlineStore.ts),
[auth.ts](../server/auth.ts), and [offlineIdempotency.ts](../server/offlineIdempotency.ts).

## Staging environment and test data prerequisites

Before executing this plan, provision:

- A dedicated HTTPS staging URL and a staging build/release identifier.
- A database and secrets isolated from production, with the intended migrations
  applied through the normal deployment process.
- Synthetic Green and Rose nurseries, one owner assigned to both, a manager and
  staff member assigned to each nursery, and unique test-only credentials.
- Test products, stock, supplier, customer, and employee records with unique
  run identifiers. Do not copy production personal data into staging.
- Access to server/API logs, database read-only verification, and the staging
  backup/restore process.
- Physical Android devices or an approved device farm for Chrome and Edge.

Do not put credentials, bearer tokens, customer data, or connection strings in
this report. Use the approved secret manager and test account handoff.

## Staging module test matrix

Execute each module as the owner in Green and Rose, then as the assigned manager
and staff member. A module is complete only after the record list/detail,
totals/reports where applicable, and tenant boundary have been checked.

| Module | Required staging verification | Current result |
|---|---|---|
| Dashboard | Compare KPIs, summaries, and stock values after switching Green/Rose; ensure each reflects only the selected nursery. | **Not run — staging unavailable** |
| Plants | Create, edit, list, and verify plant/catalog and batch data; check offline queue and post-sync record. | **Not run — staging unavailable** |
| Inventory | Receive stock, adjust stock if permitted, reconcile quantities and values, and verify no cross-nursery stock. | **Not run — staging unavailable** |
| Sales | Create a test sale/invoice, verify customer, lines, totals, stock effect, and report totals. | **Not run — staging unavailable** |
| Purchases | Create a test purchase, verify supplier, accepted quantity, payable, inventory effect, and retry idempotency. | **Not run — staging unavailable** |
| Customers | Create/update a test customer and verify list, detail, and any linked sale stay in the selected nursery. | **Not run — staging unavailable** |
| Suppliers | Create/update a test supplier and verify purchase/ledger references are nursery-scoped. | **Not run — staging unavailable** |
| Employees | Create/update a test employee; verify role authorization, employee list, and offline edit sync. | **Not run — staging unavailable** |
| Attendance | Record staff and labour attendance offline and online; verify date, worker, totals, and duplicate protection. | **Not run — staging unavailable** |
| Reports | Reconcile sales, purchase, inventory, attendance, and dashboard report totals against test records. | **Not run — staging unavailable** |
| Billing | Create and inspect an invoice, totals, customer linkage, print/PDF, and export behavior. No external payment is part of this test. | **Not run — staging unavailable** |
| Settings | Verify nursery profile/settings are scoped, owner/manager access is correct, and staff cannot modify restricted settings. | **Not run — staging unavailable** |

Local evidence is narrower: Dashboard switching, plant creation, purchase-created
stock, supplier creation, employee update, attendance, and selected report/API
permissions were exercised locally. The remaining workflows above must not be
marked passed based on that evidence.

## Complete role flows

Run each flow in both nurseries and record request IDs, test record IDs, and
screenshots or sanitized logs in the release ticket.

### Owner

- Sign in; confirm both assigned nurseries are available.
- Switch Green → Rose → Green; confirm module data and dashboard totals reload
  for the selected nursery.
- Complete permitted plant, inventory, sale, purchase, customer, supplier,
  employee, attendance, report, billing, and settings checks.
- Verify owner can access both nurseries by switching, not by mixing their data
  in a single nursery view.

### Manager

- Sign in to the assigned nursery; verify assigned-nursery access.
- Complete permitted operational flows for plants, inventory, sales, purchases,
  customers, suppliers, employees, attendance, and reports.
- Attempt to switch to the unassigned nursery and request a known foreign
  record; both must be denied or absent.
- Verify manager-only settings and administration behavior matches the role
  policy.

### Staff

- Sign in; verify only the assigned nursery is active and visible.
- Complete allowed read/entry workflows, including attendance where permitted.
- Attempt reports, user listing, audit logs, restricted settings, and another
  nursery's known record; restricted requests must return 403 (or the documented
  denial) and no foreign data.

## Browser and device matrix

| Browser/device | Required checks | Current result |
|---|---|---|
| Android Chrome | Login, navigation, module workflows, offline creation, close/reopen, reconnect/sync, no duplicate, responsive layout. | **Not run — device unavailable** |
| Android Edge | Same as Android Chrome, including installed PWA behavior if supported. | **Not run — device unavailable** |
| Desktop Chrome | Full role/module matrix, offline and restart flow, exports, keyboard and layout checks. | **Partial local Chromium checks only; staging not run** |
| Desktop Edge | Full role/module matrix, offline and restart flow, exports, keyboard and layout checks. | **Not run — staging browser unavailable** |

Use an HTTPS staging origin so service worker and install behavior match a real
deployment. Record browser version, OS version, viewport, PWA install state, and
test run ID for each execution.

## Offline close/reopen test

Run separately on each supported browser profile:

1. While online, load the staging PWA, sign in, and open the relevant module so
   required app assets and nursery data are available offline.
2. Disconnect the device from the network and create one uniquely named,
   non-financial test entry. For purchases and billing, use approved synthetic
   test data and no external payment.
3. Confirm the UI reports that the change is saved locally and that a pending
   mutation exists. Record the test name and local time.
4. Fully close the browser process, not merely reload a tab. Reopen the browser
   while still offline and open the PWA.
5. Confirm the authenticated offline session and pending data restore as
   designed. Do not treat cached data as proof that the server has received it.
6. Reconnect. Confirm the queue automatically syncs without a manual action.
   Record the server-assigned record ID and final sync state.
7. Query the staging API/database and relevant UI list/report; verify exactly
   one record exists and related totals are correct.
8. Repeat with a controlled stale/newer edit pair and confirm latest-edit-wins.
   Keep both edits within the supported clock range and confirm the server's
   authoritative result.

**Local partial result:** offline records survived page reload and a fresh page
in the same browser profile and synchronized after reconnection. A full browser
process termination/restart was not available, so this is not a pass for the
requested browser-restart test.

## Monitoring and release gates

Capture a baseline before testing. During the run, monitor application logs,
API status codes/latency, database errors, and the user-visible sync indicator.
Sanitize logs; never collect passwords or tokens.

| Signal | Required go/no-go condition |
|---|---|
| Sync failures | Zero failed test mutations at sign-off. Any persistent failed mutation blocks release until its cause is understood and the record is reconciled. |
| Pending outbox | Test queue drains after reconnect; no unexplained pending or syncing item remains past the documented retry window. |
| API failures | No unexplained 5xx or database errors. Expected 400/401/403 responses from negative permission/idempotency tests are recorded separately. |
| Duplicate creation | Each unique test mutation has exactly one persisted business record after retry/restart. |
| Nursery isolation | Green users cannot read Rose records and Rose users cannot read Green records across lists, details, reports, exports, and mutations. |
| LWW | Newer supported edit remains authoritative after older edit arrives later; result is verified from the server, not just optimistic UI. |
| Backups | Pre-release database backup is present and restore has been rehearsed in an isolated environment. |

If staging does not expose a reliable way to observe failed/pending sync state or
server-side API/database failures, record that as an observability blocker; do
not infer success from a green UI alone.

## Staging deployment checklist

- [ ] Confirm the release commit/build identifier and change approval.
- [ ] Verify staging is isolated from production databases, secrets, storage, and
      outbound payment/email integrations.
- [ ] Create and verify a restorable staging database backup.
- [ ] Confirm HTTPS, trusted proxy configuration, CORS allowlist, health check,
      database TLS, persistent data directory, and required secrets.
- [ ] Build/test the exact release artifact with `npm ci` and `npm run check`.
- [ ] Apply migrations to staging through the normal application startup path;
      inspect migration logs and resulting schema version.
- [ ] Run the complete module, role, tenant-isolation, browser/device, and offline
      restart matrices above.
- [ ] Reconcile record counts/totals and verify no duplicate or cross-tenant
      records.
- [ ] Rehearse application rollback and migration recovery using staging
      snapshots.
- [ ] Obtain explicit release approval only after all blocking checks pass.

## Production deployment checklist

Production deployment is **not authorized by this report**. When separately
approved:

- [ ] Confirm staging exit gates are all green and the exact artifact is
      immutable/promoted, not rebuilt differently.
- [ ] Confirm maintenance/rollback owner, on-call contacts, change window, and
      customer communications.
- [ ] Take independent provider/database and application-file backups; verify
      restore points and retain the prior application artifact.
- [ ] Confirm production secrets, TLS, proxy hops, health check, storage
      durability, database capacity, and monitoring/alerts.
- [ ] Apply the release using the approved deployment mechanism; observe startup
      and migration logs. Do not proceed if health is not ready.
- [ ] Run the production smoke checklist below with non-destructive reads and
      pre-approved synthetic records only.
- [ ] Monitor errors, sync failures, duplicates, latency, and tenant isolation
      for the agreed observation window.
- [ ] Close the release only after verification evidence is attached and
      rollback is no longer required.

## Application rollback procedure

1. Declare the rollback and stop further rollout. Preserve deployment logs,
   application logs, and the release/build identifier.
2. If data integrity or tenant isolation is in doubt, disable writes or route
   traffic to a safe maintenance response while investigating.
3. Determine whether the release changed the schema. **Do not assume reverting
   application code reverses a migration.**
4. If the schema is backward-compatible with the previous build, redeploy the
   last known-good application artifact and verify `/health`, login, one
   nursery-scoped read, and one permitted write.
5. If the previous build is incompatible with the current schema, follow the
   migration recovery procedure below before restoring traffic.
6. Compare key business counts/totals and confirm no duplicate queued mutation
   was applied during rollback. Keep the failed artifact and evidence for
   investigation.

## Migration rollback and recovery procedure

Migrations are forward-only by default; there is no generic safe `down`
migration. Prefer a reviewed forward fix for a recoverable migration defect.

### Before migration

1. Record the application artifact and current migration/schema version.
2. Take an independent database/provider snapshot and application-file backup.
3. Verify that the backup can be restored to an isolated database and that the
   release's pre-migration backup is readable.
4. Rehearse the migration and recovery path on a production-like staging copy.

### If a migration fails or data is inconsistent

1. Stop rollout and prevent additional writes; preserve the current database as
   a forensic snapshot.
2. Inspect migration history and logs to determine which statements completed.
   Do not rerun an uncertain migration or execute guessed reverse DDL.
3. If the schema/data can be corrected safely, prepare and review a forward
   migration, test it on a restored copy, and obtain approval before applying.
4. If recovery requires restore, first restore the pre-migration snapshot into
   an isolated database and verify application/schema compatibility and data.
5. For an approved production restore, coordinate expected data loss since the
   snapshot, stop application writes, restore the verified snapshot (and
   matching application files if required), then start only a compatible
   application artifact.
6. Verify migration version, `/health`, authentication, tenant isolation,
   representative records/totals, and sync queue behavior before reopening
   writes.
7. Retain the failed database snapshot and logs. Document the incident and
   reconcile any writes that occurred after the backup.

Never test a restore against production, delete migration history to force a
rerun, or manually reverse schema changes without a reviewed recovery plan.

## Production verification checklist

Run after deployment with approved accounts and non-destructive test data:

- [ ] `/health` is ready; startup and migration logs contain no unresolved error.
- [ ] Owner signs in and switches between assigned nurseries; dashboard values
      and data reload correctly for each.
- [ ] Manager and staff can access only their assigned nursery and permitted
      features; restricted routes and foreign records are denied.
- [ ] Complete the 12-module matrix: Dashboard, Plants, Inventory, Sales,
      Purchases, Customers, Suppliers, Employees, Attendance, Reports, Billing,
      and Settings.
- [ ] Verify API failures and authorization outcomes in logs; no unexpected
      5xx, database errors, or tenant-scope mismatch.
- [ ] Confirm required idempotency keys, one persisted effect after retry, and
      server-enforced LWW behavior.
- [ ] Perform one approved offline/reconnect smoke test; verify exactly one
      server-side record and zero failed/pending items after sync.
- [ ] Verify backups remain available, monitoring alerts fire as expected, and
      the prior artifact/rollback owner remain available.
- [ ] Confirm no test data, payment, notification, or external integration was
      unintentionally triggered.

## Remaining risks and score rationale

- Staging-specific execution is blocked by the missing staging endpoint,
  credentials, fixtures, and monitoring access.
- Android Chrome, Android Edge, and Desktop Edge were not tested. Local
  Chromium checks do not substitute for the requested platform matrix.
- The full browser-process restart flow remains unverified; reload/fresh-page
  persistence is partial evidence only.
- The complete 12-module flows for Owner, Manager, and Staff have not been
  executed in staging.
- Offline session and business data persist in IndexedDB without application
  encryption; shared-device protection and data-retention policy need review.
- Offline sync requires the application to be opened and connected; background
  sync while the browser is fully closed is not guaranteed.
- The production build still reports oversized optional ExcelJS and PDF chunks.

**Score: 35/100 — NO-GO.** Local build and automated checks are green, but the
requested staging, full-module, role-flow, mobile, full browser-restart, and
restore validations have not been completed. Re-score only from recorded
staging/production-verification evidence, not from local-only tests.
