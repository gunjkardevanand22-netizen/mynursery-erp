# Offline-First Architecture and Verification Plan

## Status and scope

This document records the target architecture and local verification plan; it
does not claim that offline-first support or module isolation is complete.
Changes and verification are limited to local development. Do not use
production credentials, modify production data, or deploy this work.

The application is a React/PWA client backed by an Express API and
`mysql2`/MySQL. The local tree now includes a partial IndexedDB cache/session
store, an allow-listed offline write outbox, foreground auto-retry, server
idempotency receipts, and selected latest-edit-wins tracking. The service
worker still treats API requests as network-only. These pieces do not yet
provide a complete local entity mirror or prove route-level multi-nursery
isolation. SQLite in this plan is a proposed isolated test adapter, not a
production database replacement.

## Goals and non-goals

### Goals

- Keep installed/cached application screens usable when the network is down.
- Persist authorized nursery data and queued writes across refreshes and
  application restarts.
- Keep each local record and queued operation scoped to its nursery.
- Retry synchronization automatically and safely.
- Make retries idempotent and prevent duplicate business documents and stock
  movements.
- Resolve concurrent editable-field changes automatically under a defined
  latest-edit-wins rule.
- Verify owner, manager, and staff access boundaries using mock data.

### Non-goals

- Allow an offline client to grant itself nursery access or change roles.
- Treat browser storage as a replacement for server authorization.
- Replace MySQL in deployments or modify production.
- Make every report available offline before its required source data has been
  cached.
- Use latest-edit-wins to erase immutable financial or inventory history.

## Current foundation and gaps

- `src/lib/api.ts` centralizes business API calls. Successful GET responses
  are cached in IndexedDB by user and nursery; the outbox currently accepts
  JSON writes for sales, purchases, product/production entry, stock
  adjustments, attendance, labour, and farmer/product/labour updates.
- The outbox retains a stable idempotency key and retries from the foreground
  on startup, reconnect, queue changes, and a timer. It stores HTTP mutations,
  not optimistic entity snapshots; a queued entry is not yet reflected in
  cached lists or reports.
- The offline session token is persisted in IndexedDB and restored when the
  API health endpoint is unreachable. The session expires within seven days;
  browser storage is not a secure vault.
- In-flight reads and writes capture their initiating user/nursery scope so a
  nursery switch cannot reassign their response or queued payload.
- Some components use direct `fetch` for attachments and downloads; those
  flows remain online-only.
- `src/main.tsx` registers the PWA service worker. `vite.config.ts` precaches
  static assets but explicitly configures `/api/` requests as `NetworkOnly`.
- `src/App.tsx` holds the active user in React state. The bearer token is
  memory-only while running, with a bounded IndexedDB copy for offline restart.
  Nursery switching gets a fresh scoped token and keys the page body by active
  nursery.
- `server/auth.ts` reloads the account and active nursery membership for each
  authenticated request. `requireTenantAuth` derives request tenant context
  from the signed session; tenant IDs from a request body must not override it.
- Tenant write receipts make retries idempotent inside the existing server
  transaction. Latest-edit-wins tracking covers selected mutable resources,
  including each attendance worker/date pair; immutable sales, purchases, and
  stock movements rely on operation idempotency instead.
- The current database implementation and migration discovery are MySQL
  specific. A SQLite verification adapter must be explicit and separate from
  normal application startup. No isolated route-level mock database is
  currently available, so unit tests and source review do not establish full
  owner/manager/staff isolation for every module.

## Proposed architecture

```text
React screens
    |
    +-- read: local tenant cache first; refresh from API when reachable
    |
    +-- write: validate -> local transaction (record + outbox) -> optimistic UI
                                      |
                              background sync worker
                                      |
                          authenticated sync API (HTTPS)
                                      |
           membership/tenant authorization -> idempotency receipt
                                      |
                         business transaction + change feed
                                      |
                       scoped acknowledgement and pull
```

### Local persistence

Use IndexedDB as the browser/PWA persistent store; do not use `localStorage` for
business data or an unbounded outbox. Use a small, versioned database with
stores equivalent to:

| Store | Key and purpose |
| --- | --- |
| `records` | Compound key `[nurseryId, entityType, entityId]`; last locally known server representation plus local pending overlay. |
| `outbox` | `mutationId` UUID primary key; durable pending/retry state and immutable mutation envelope. |
| `syncMeta` | Per-nursery cursor, last successful sync, and local schema version. |
| `offlineGrant` | Server-signed offline authorization grant and expiry. |
| `devices` | Random installation/device identifier used for deterministic tie-breaking and diagnostics without personal data. |

Every cached entity and mutation must include a positive `nurseryId`. All local
lookups, indexes, update/delete operations, and sync cursors must include that
tenant key. Never look up an entity by its numeric ID alone.

Persist app shell assets through the service worker. Treat API caching as an
application data concern implemented through this local repository layer, not
as a generic service-worker cache of authenticated responses. Avoid caching
responses containing credentials, license secrets, backups, audit exports, or
other sensitive one-time downloads.

Writes should commit the local entity change and outbox mutation in one
IndexedDB transaction. If that transaction fails, show a normal user-facing
save error and do not claim success. Reads use the local tenant cache
immediately, then refresh it when possible. A queued optimistic value remains
visible until a server acknowledgement or a surfaced validation failure.

### Offline session and authorization

When online, the server may issue a short-lived, signed offline grant alongside
the normal session. The grant should contain only the user ID, allowed nursery
IDs and roles, issue/expiry times, and a grant identifier. The server signs it;
the client can verify but cannot mint or expand it. It is not a replacement for
the online API token.

Offline access is limited to the grant's cached nurseries and expires at the
grant expiry. An online sign-out, membership revocation, nursery suspension, or
password/security event should revoke grants where reachable; offline devices
cannot learn about a revocation until reconnecting. This limitation must be
made explicit in release documentation. Store only the minimum session data
needed for offline access, clear it on sign-out, and enforce platform/browser
storage protections. Browser storage is accessible to same-origin code and is
not a secure vault; offline access must not be presented as protected from
device compromise.

Manager and staff grants should contain only the nursery or nurseries
explicitly assigned to that account, normally one. Owners may have multiple
assigned nurseries. The client must not infer ownership from a user-selected
ID. The server remains authoritative and rechecks current membership on every
sync request.

If there is no valid cached grant, show the normal sign-in experience and
explain that sign-in needs a connection. Do not silently create an offline
identity or permit writes under an unknown user.

### Local records and mutation envelope

Use UUIDv4 or UUIDv7 IDs generated once on the client for every offline-created
entity. Preserve the client-generated ID when the record reaches the server;
do not replace it with a new ID after a timeout. Existing integer server IDs
may remain for compatibility, but offline references must use stable UUIDs or
an explicit client-ID-to-server-ID mapping.

Each immutable queued mutation should include:

```text
mutationId          UUID; unique retry key
nurseryId           tenant scope captured at creation
entityType          allow-listed domain type
entityId            stable client/server entity identity
operation           create | update | delete/tombstone | domain command
payload             validated fields only; no auth token
baseRevision        server revision observed before editing, if any
editedAt            hybrid logical timestamp (HLC)
deviceId            random installation identifier
sequence             monotonically increasing local device sequence
createdBy            user ID from the signed offline grant
schemaVersion        payload version for forward-compatible handling
```

Do not queue arbitrary HTTP requests. Map supported domain operations to
validated commands, including child rows and inventory side effects. Add new
write operations to this explicit allow-list before exposing them offline.

### Synchronization workflow

1. On startup, `online`, service-worker/background-sync, and periodic
   foreground events, check reachability with a lightweight authenticated
   endpoint. `navigator.onLine` is only a hint, not proof of API reachability.
2. Select queued mutations for the active authorized nursery. Do not send
   another tenant's records under the current nursery token.
3. Send bounded batches in per-nursery sequence order with the stable
   `mutationId`, tenant scope, and HLC metadata. Keep writes durable until an
   acknowledgement is committed locally.
4. The server derives the effective tenant from the authenticated session,
   verifies the signed grant/current membership, and rejects any mismatch
   between session nursery, mutation nursery, and all referenced records.
5. In one server transaction, check/insert the idempotency receipt, validate
   references and domain invariants, apply the operation, and persist the
   resulting revision and acknowledgement. Return the original acknowledgement
   for an already-applied `mutationId`.
6. Pull changes for that nursery after its durable change cursor. Apply changes
   idempotently to the local cache, while retaining and rebasing pending local
   overlays. Advance the cursor only in the same local transaction as the
   applied changes.
7. Remove/mark an outbox item acknowledged only after the acknowledgement and
   authoritative resulting record are persisted locally. Retry transient
   network/server errors with bounded exponential backoff and jitter; pause
   permanent validation/authorization errors for a clear, actionable
   user-facing resolution rather than looping forever.
8. Recompute derived views from synchronized records and refresh active
   dashboard/report queries. Do not report sync success before server
   acknowledgement.

Sync is at-least-once delivery with exactly-once effects enforced by server
idempotency receipts and business constraints. Background Sync is an
optimization; foreground retry on reconnect/startup is mandatory because
browser support and background execution are not guaranteed.

## Tenant isolation model

### Server enforcement

- The authenticated session or online-verified grant determines the tenant.
  Ignore/reject client-supplied tenant overrides.
- Enforce membership and active nursery status before every sync push/pull.
- Add `nursery_id` predicates to every read, update, and delete, including
  child-row joins and conflict lookups.
- Validate that every referenced product, customer/farmer, supplier, worker,
  batch, invoice, and task belongs to the same nursery.
- Use composite tenant foreign keys and unique indexes where supported to
  prevent cross-tenant references at the database boundary.
- Scope change cursors, idempotency receipts, document numbers, and conflict
  queries by nursery.
- Owner combined dashboards may aggregate only the owner's currently
  authorized nursery memberships. All-nursery summaries must label each
  nursery; switching the active nursery must not reuse another nursery's
  component state or cache key.

### Client enforcement

- Include `nurseryId` in every local primary key, query key, outbox item, and
  sync cursor.
- Derive the active nursery from the selected authorized grant/session, not an
  editable form value.
- On nursery switch, immediately change all query/cache namespaces and render
  only that nursery's data; do not display a stale previous-tenant view while
  the next cache loads.
- Keep owner aggregate caches separate from individual nursery caches.
- A failed or expired grant must not expose stale private data as if access
  were still current; require revalidation online before continuing after grant
  expiry.

## Conflict resolution: latest edit wins

### Editable records

For ordinary mutable fields, compare a server-normalized hybrid logical clock
(`editedAt`) and use `(deviceId, mutationId)` as a stable tie-break. Devices
seed their HLC from server time when online and increment it monotonically for
each local edit. Reject timestamps outside a configured skew bound rather than
letting a badly skewed device overwrite newer work. The winning full field
snapshot becomes authoritative, and the server increments `serverRevision`.
Record the losing mutation in the idempotency/conflict audit metadata for
supportability; do not show a manual conflict dialog.

Partial updates must carry only changed fields, or explicitly merge fields
using per-field HLC metadata. Applying an old full-record snapshot can
otherwise erase unrelated newer edits. The initial implementation should
prefer field-level operations for entities edited from multiple devices.

### Inventory exception

Do not apply last-write-wins to immutable stock movements, sales, purchases,
payments, or attendance event history. Doing so could erase ledger entries or
misstate balances.

- Purchases, sales, returns, and stock movements are append-only domain
  commands with stable operation IDs. Apply each exactly once in a
  transaction; derive stock balance from their effects.
- Manual stock counts/adjustments are explicit absolute-count edits and may
  use latest-edit-wins against other manual count edits. Each accepted count
  produces an auditable adjustment transaction.
- Attendance corrections and business document edits follow their domain
  rules; preserve prior values in audit/history and never silently duplicate a
  payroll or payment effect.

This distinction preserves the user's latest-edit-wins expectation for
competing editable values while retaining a correct accounting/inventory
ledger.

## Idempotency and duplicate prevention

- Generate one cryptographically random UUID mutation ID before the first
  attempt and persist it with the local write. Never generate a new key on
  retry.
- Add a server-side receipt table with a unique key on
  `(nursery_id, mutation_id)`. Store operation/entity identity, payload hash,
  outcome, resulting revision, and acknowledgement.
- If the same key and payload are retried, return the recorded result without
  reapplying effects. If the key is reused with a different payload, reject it
  and record a safe audit event.
- Add per-nursery unique constraints on invoice number, purchase number,
  external/client entity UUID, and operation identity. Allocate human-readable
  invoice/purchase numbers on the server inside the commit transaction.
- For sale/purchase creation, use the mutation ID as the create idempotency
  key and return the original document ID/number on retry. Do not allocate a
  second invoice or purchase after a network timeout.
- Use one mutation ID per logical operation, including stock adjustments,
  attendance batch submission, payment, return, and task command. A multi-row
  operation must commit all rows and its receipt atomically.
- Preserve existing payment idempotency keys and migrate them consistently;
  document whether a payment route's legacy key and sync mutation ID are the
  same key or are linked by a unique receipt.
- Deduplicate change-feed delivery by stable change ID/revision on the client.

## Migration and rollout plan

All server schema changes are forward-only. The SQLite schema below is for a
throwaway test database and must not be used as evidence that MySQL production
migrations are safe.

### Stage 0 — Baseline and mock verification fixture

1. Inventory all API writes, including direct `fetch` call sites; classify
   entities as cacheable, offline-writable, online-only, or sensitive.
2. Add a disposable SQLite test adapter/fixture without changing normal
   MySQL startup. Use an explicit test-only environment flag/path, create a
   fresh database per run, and fail closed if the adapter is requested outside
   the test environment.
3. Seed deterministic mock accounts: owner of Green and Rose Nurseries,
   manager assigned only to Green, staff assigned only to Rose, and a separate
   super-admin test account. Seed unique, recognizable inventory, sales,
   customers, suppliers, attendance, tasks, reports, and notifications per
   nursery. Use fake names and contact details.
4. Assert test DB path is under a dedicated temporary test directory, and
   assert no production environment or credentials are loaded.

### Stage 1 — Client persistence and offline read path

1. Add versioned IndexedDB schema, tenant-scoped repository, migrations, and
   unit tests.
2. Cache API reads through the repository; partition by tenant and clear
   obsolete or revoked tenant data according to sign-out policy.
3. Persist and verify the signed offline grant lifecycle and expiry.
4. Cache the static app shell for installed PWA usage. Verify supported
   navigation loads without network.
5. Do not queue writes yet; verify read-only offline use and tenant switches.

### Stage 2 — Server sync contract and idempotency

1. Define versioned push/pull API contracts and strict entity/operation
   allow-lists.
2. Add server receipt/change-feed storage, per-tenant constraints, and
   transactionally applied sync commands.
3. Add sale/purchase and other consequential create-operation idempotency
   before offline UI allows those operations.
4. Verify the contract against SQLite mock data via the test adapter and run
   type/unit checks. Separately review dialect portability; do not assume
   passing SQLite tests validates MySQL DDL or transaction behavior.

### Stage 3 — Offline write queue and auto-sync

1. Add atomic local write-plus-outbox operations and optimistic UI for a
   narrow pilot set (customer updates, plant/product records, manual stock
   counts, and attendance).
2. Add retry/backoff, reconnect/startup triggers, push acknowledgements, pull
   cursors, and surfaced permanent validation outcomes.
3. Enable sales and purchases only after receipt, numbering, inventory
   side-effects, and failure-injection tests pass.
4. Expand the allow-list module by module. Keep sensitive/complex actions
   online-only until their server transaction and conflict semantics are
   specified.

### Stage 4 — MySQL migrations and staged rollout

1. Design and review equivalent forward-only MySQL migrations for production
   schema: sync receipts, change feed/revisions, client UUIDs, uniqueness, and
   indexes. Include data preflight, backup, rollback/disable plan, and
   migration duration assessment.
2. Run migrations against an isolated MySQL QA database with synthetic data,
   not the SQLite fixture and not production credentials.
3. Compare domain outcomes and tenant isolation between SQLite and MySQL tests.
   Resolve dialect and collation differences explicitly.
4. Gate rollout by feature flag and nursery cohort. Preserve online operation
   if sync is disabled. Production rollout requires separate authorization
   and is outside this plan.

## Test plan and acceptance criteria

### Multi-nursery/module matrix

Use stable mock IDs and distinct values for Green Nursery and Rose Nursery.
Record each module's request, acting role, expected nursery, observed result,
and pass/fail in a generated local test report.

| Area | Online test | Offline test |
| --- | --- | --- |
| Dashboard and reports | Owner aggregate plus nursery-specific totals; manager/staff scoped totals | Cached per-nursery dashboard/report only; clearly identify stale/cached state without technical details |
| Plants and inventory | Product, batch, movement, adjustment reads/writes; reject cross-nursery references | Read cached stock; queue eligible plant/count changes; preserve ledger movements |
| Sales, billing, purchases | Create and retry invoice/purchase; ensure server numbering and transactional stock effects | Queue create once, refresh/restart, reconnect; exactly one document and stock effect |
| Customers and suppliers | List/search/create/update and tenant-scoped IDs | Create/update local record, refresh, reconnect, verify one server record |
| Attendance and employees | Validate worker belongs to active nursery; unique date/worker behavior | Queue records; dedupe retries; verify no cross-tenant worker references |
| Tasks and notifications | Read/update supported actions and verify role checks | Cache eligible records; queue only supported operations |
| Settings | Tenant-specific settings and admin-only writes | Cached display; sensitive account/security settings remain online-only |
| Nursery switching | Owner sees assigned nurseries; switch refreshes data and resets view cache | Switch only among grant-authorized nurseries; render matching local cache |

### Required failure and isolation scenarios

1. Sign in online as owner, manager, and staff; verify owner membership list and
   manager/staff assigned-nursery restriction.
2. Seed overlapping numeric IDs and similar record values in both nurseries.
   Query, update, delete, export, and report as each role; assert no foreign
   tenant row or aggregate appears.
3. Disconnect the network; create a sale, inventory adjustment, and customer;
   refresh and restart the app; assert local values and stable mutation IDs
   survive.
4. Reconnect; submit each mutation repeatedly and inject a lost response after
   server commit. Assert one sale/invoice, one purchase, one payment, and one
   stock effect, with the same acknowledgement returned on retries.
5. Submit an unauthorized nursery ID and a reference (product, farmer, worker,
   or supplier) owned by another nursery; assert server rejection and no
   partial writes.
6. Edit the same customer/product field on two devices offline in opposite
   timestamp order. Assert HLC latest-edit-wins and deterministic tie-break.
   Verify unrelated fields are retained.
7. Apply a manual stock count concurrently with append-only sale/purchase
   movements. Assert no ledger entries are lost and the count correction is
   auditable.
8. Expire/revoke a grant, disable a nursery, and remove a membership in the
   mock DB. Assert offline grant expiry behavior and server denial on reconnect.
9. Exercise malformed payload, old schema version, partial batch failure,
   quota/storage failure, and interrupted local transaction paths. No failed
   save may appear successful.
10. Run tests with clean synthetic DBs and confirm the test harness refuses
    production configuration or a path outside the test-data directory.

### Completion gates

- Every module has an explicit supported-offline/online-only classification.
- All listed role, switching, and cross-nursery assertions pass against mock
  data.
- Refresh/restart/reconnect scenario has no data loss or duplicate effects.
- A repeated mutation returns its original result; payload/key mismatch is
  rejected.
- Server authorization rejects unauthorized nursery access even if a client
  tampers with local data.
- Local test report identifies untested modules and limitations rather than
  claiming unsupported coverage.
- Type-check, focused tests, full existing test suite, and build pass before
  any production migration or release is separately considered.

## Known limitations and decisions to resolve before implementation

- Browser offline grants cannot learn about membership revocation or nursery
  suspension while disconnected. Grant expiry bounds, offline data retention,
  and forced revalidation policy need product/security approval.
- IndexedDB may be cleared by a user, browser policy, or storage pressure.
  Request persistent storage where supported, but never treat it as a backup.
- Background Sync is not universal; foreground retries are required.
- SQLite and MySQL differ in DDL, locking, foreign-key defaults, collations,
  date handling, and transaction semantics. SQLite tests are fast behavioral
  tests, not production database certification.
- True latest-edit-wins depends on clock normalization and operation granularity.
  Financial/stock ledger operations remain append-only; absolute stock counts
  have a separately defined LWW policy.
- Local cache encryption/key recovery, multi-device shared identities,
  attachment size/retention, offline report completeness, and maximum outbox
  retention require implementation-time decisions.
- Until the sync API exists, an offline save is only locally queued and must
  not be represented as accepted by the server.
