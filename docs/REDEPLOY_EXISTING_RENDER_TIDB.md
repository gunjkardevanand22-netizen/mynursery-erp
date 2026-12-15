# Redeploy the Existing Render + TiDB Production Service

Use this guide to update the existing `mynursery-erp` Render web service and its
existing TiDB Cloud database. Do not create a service, database, or new
production credentials.

## Existing infrastructure

- Render service: `mynursery-erp`
- Render service ID: `srv-dcbrr4ec6qcc73cou4rg`
- GitHub branch: `main`
- TiDB database: `my_nursery`
- TiDB cluster: existing active MySQL-compatible cluster in Singapore
- TiDB endpoint: use the public endpoint shown by TiDB Cloud; port `4000`
- Render health check: `/health`

Confirm these identifiers in the existing dashboards before deployment. Never
include passwords, session secrets, or full connection strings in logs, tickets,
or chat.

## 1. Check the existing Render environment

In the Render Dashboard, open the existing service and select **Environment**.
Verify that these settings are present; preserve existing secrets:

| Key | Expected value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DB_HOST` | Existing TiDB Cloud public endpoint |
| `DB_PORT` | `4000` |
| `DB_NAME` | `my_nursery` |
| `DB_USER` | Existing TiDB database user |
| `DB_PASSWORD` | Existing TiDB password |
| `DB_SSL` | `true` |
| `DB_CONNECTION_LIMIT` | `5` |
| `SESSION_SECRET` | Keep current value stable across deploys |
| `TRUST_PROXY_HOPS` | `1` |
| `NURSERY_DESKTOP_MODE` | `false` |
| `NURSERY_LICENSE_REQUIRED` | `false` |
| `CORS_ORIGINS` | Empty for this same-origin deployment |

The server accepts `DB_DATABASE` as an alias for `DB_NAME` and
`DB_USERNAME` as an alias for `DB_USER`. `DATABASE_URL` is not used. Render
provides `PORT`; do not set it to `3000`, `4000`, or another fixed value.
Super Admin bootstrap values are needed only if no Super Admin exists already;
do not reset established login credentials for a redeploy.

The server passes the discrete DB settings directly to `mysql2/promise`:
`DB_HOST` must be a hostname (without a URL scheme), and `DB_PASSWORD` is used
as supplied. Do not percent-encode special characters in `DB_PASSWORD`; URL
encoding applies only when credentials are embedded in a URL, which this
application does not parse. If both aliases are set, `DB_NAME` takes precedence
over `DB_DATABASE`, and `DB_USER` takes precedence over `DB_USERNAME`. Startup
logs the effective host, port, database, username, SSL state, and variable
sources without logging the password. It also warns if `DATABASE_URL` is set
but ignored or if the configured user is `root`.

In TiDB Cloud, verify the existing cluster is Active and the `my_nursery`
database exists. If TiDB has a network allowlist, allow the outbound IP ranges
shown for this Render service under **Connect → Outbound**. The local browser's
IP allowlist entry does not establish Render connectivity. Keep TLS enabled;
do not open the database to unrestricted public access to work around an
allowlist problem. TiDB provides its TLS CA certificate information in the
cluster's connection panel; configure `DB_SSL_CA` only if the existing
connection requires a custom CA.

## 2. Back up and prepare the release

1. Verify a current, restorable TiDB provider backup/recovery point and its
   restore procedure before deployment. The app's local JSON backup is not a
   durable production backup: the current Render Free service has no persistent
   disk. On 2026-12-15, TiDB showed a successful daily snapshot from
   `2026-12-14 18:00:30 UTC`, expiring `2026-12-15 18:00:30 UTC`; the next
   scheduled snapshot was due at `2026-12-15 18:00 UTC`. Do not deploy until a
   sufficiently current snapshot is confirmed Succeeded. Restore has not been
   rehearsed.
2. The existing TiDB database was read-only inspected on 2026-12-15:
   `schema_migrations` is at version 17; current source includes versions 1
   through 20, so only v18-v20 are pending. The target tables
   `nursery_memberships`, `offline_mutation_receipts`, and
   `offline_resource_revisions` were absent. The already-applied migrations
   v14 and v15 are not pending.
3. The pending migrations are additive: v18 creates `nursery_memberships` and
   backfills eligible non-super-admin users; current data predicts 3 membership
   rows (2 owners and 1 staff), with no orphan tenant users found. Versions 19
   and 20 create the offline idempotency and resource-revision tables. No
   pending migration contains `DROP`, `TRUNCATE`, or `DELETE`. Do not run
   migration SQL manually. Startup checks the DB connection, initializes the
   base schema, then applies numbered migrations. The migration runner also
   creates a local pre-migration JSON backup, which is not durable on this
   Render service. DDL permissions are required; MySQL-compatible DDL may not
   roll back transactionally, so inspect `schema_migrations` and the target
   tables before retrying a failed migration.
4. No TiDB-specific migration rehearsal or restore rehearsal has been completed.
   Do not create a replacement production database for rehearsal. Use an
   already provisioned isolated TiDB-compatible environment if one is
   available; a MariaDB rehearsal alone does not certify TiDB behavior.
5. Production baseline counts recorded on 2026-12-15 were: nurseries 2, users
   4, products 135, sales 2, purchases 3, inventory batches 4, bookings 1,
   salary records 0. Compare these after rollout; the expected v18 effect is
   limited to the three membership rows.
6. In PowerShell, validate the intended checkout:

   ```powershell
   git status --short --branch
   git pull --ff-only origin main
   npm ci
   npm run check
   ```

7. Only after the current backup and all release gates are verified, commit and
   push the intended changes to `main`. The existing Render service is
   configured to auto-deploy on commit, so this push triggers the production
   rollout. Never stage `.env` files containing credentials:

   ```powershell
   git add <intended-files>
   git commit -m "Describe the release change"
   git push origin main
   ```

## 3. Deploy to the existing Render service

The existing service is configured for **Auto Deploy: On Commit** to `main`
(verified 2026-12-15). After the backup gate and release checks pass, pushing
the intended commit to `main` should trigger the rollout. Monitor that
deployment in the existing service's **Deploys** and **Logs** pages; do not
start a second manual deployment while the auto-deploy is running.

If auto-deploy does not start, confirm the branch and latest commit before using
the existing service's **Manual Deploy -> Deploy latest commit**. Do not choose
**New Web Service**, create a database, or sync a Blueprint as a way to make a
replacement service.

Alternatively, after installing and authenticating the Render CLI with
`render login`, deploy a specific commit to the existing service only if
auto-deploy did not already start:

```powershell
render deploys create srv-dcbrr4ec6qcc73cou4rg --wait --output text
```

This deploys the latest commit on the service's linked branch to the existing
service. Never run `render services create`.

## 4. Verify startup, schema, and application

As observed on 2026-12-15, the most recent successful Render deploy was
`011b2f9`; the most recent deploy `1517c77` failed during DB configuration
validation. The current `/health` probe returned HTTP 502. In the existing
Render service's **Deploys** and **Logs** pages, verify:

1. The deploy references the intended commit and reaches **Live**.
2. Logs include the database connection success message.
3. Logs report the migration version and whether migrations were applied.
4. Logs report that startup completed.

From PowerShell, check both health endpoints:

```powershell
curl.exe -i --max-time 60 https://mynursery-erp.onrender.com/health
curl.exe -i --max-time 60 https://mynursery-erp.onrender.com/api/health
```

Both should return HTTP 200 and `"status":"ok"`. HTTP 503 means initialization
is still incomplete; HTTP 502 or Render's `no-deploy` response means there is no
live service instance. Do not treat a successful build or Git push as proof of
production health.

In the TiDB Cloud SQL Editor, select the existing `my_nursery` database and
check migration history:

```sql
SELECT DATABASE(), VERSION();
SELECT version, name, applied_at
FROM schema_migrations
ORDER BY version DESC
LIMIT 5;
SELECT table_name
FROM information_schema.tables
WHERE table_schema = DATABASE()
ORDER BY table_name;
```

Confirm migration history is current (latest code contains version 20) and
expected application tables exist. Do not use DDL or write statements for this
inspection. After health is ready, sign in with an existing account and smoke
test the dashboard, inventory/seeds, bookings, billing/invoices, reports, and
one approved controlled read/write workflow.

## 5. Rollback and current operational limits

Render Free has no durable application disk and may spin down while idle. The
database is in TiDB, but local daily and pre-migration JSON snapshots are
ephemeral; maintain provider-side backups and a verified restore plan.

If startup or a migration fails, retain the Render logs and stop repeated
deploy attempts. Check the actual migration state before deciding on recovery.
Code rollback does not reverse MySQL-compatible DDL; the pending v18-v20
changes are additive, so prefer redeploying the last known-good app version
without restoring the database. Restore a TiDB snapshot only under the
approved recovery plan and only after accounting for writes since the snapshot;
otherwise a restore can discard newer production data. Recheck `/health` and
the core workflows before reopening use.

Local TypeScript checks, automated tests, and production build are useful
preflight gates, not production integration tests. At the time of this audit,
the public `/health` endpoint returned HTTP 502; the service is therefore not
currently verified Live. Production readiness still requires a current
restorable backup, a Live Render deploy, verified TiDB connectivity and
migration state, HTTP 200 health checks, and post-deploy functional checks.

For general application architecture and additional validation procedures, see
[DEPLOYMENT.md](./DEPLOYMENT.md) and
[STAGING_RELEASE_VALIDATION.md](./STAGING_RELEASE_VALIDATION.md).
