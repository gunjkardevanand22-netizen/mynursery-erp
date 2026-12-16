# Redeploy the Existing Render + TiDB Production Service

Use this guide to update the existing `mynursery-erp` Render web service and its
existing TiDB Cloud database. Do not create a service, database, or new
production credentials.

## Existing infrastructure

- Render service: `mynursery-erp`
- Render service ID: `srv-dccsfitbedkc73euf2k0`
- Render hostname: `mynursery-erp-tfdv.onrender.com`
- Render region/plan: Oregon (US West), Free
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

1. TiDB showed a successful provider backup from `2026-12-15 18:00:45 UTC`,
   expiring `2026-12-16 18:00:45 UTC`. This snapshot was still within its
   retention window before the 2026-12-16 deployment. Restore has not been
   rehearsed; verify a fresh successful provider backup and a restorable
   recovery point before every future release. The app's local JSON backup is
   not durable because the Render Free service has no persistent disk.
2. Read-only inspection immediately before the 2026-12-16 deployment showed
   `schema_migrations` at version 17 and the v18-v20 target tables absent.
   After the successful deployment of `d4caaac`, a read-only query confirmed
   version 20, all three target tables, and three `nursery_memberships` rows.
3. Before deployment, the user aggregate showed two `nursery_admin`, one
   `nursery_user`, and one `super_admin`; all three tenant users had a
   `nursery_id`. Migration v18 created memberships and backfilled two owners
   and one staff member. Versions 19 and 20 created the offline idempotency
   and resource-revision tables. These migrations were applied successfully
   on TiDB; do not run migration SQL manually. The local pre-migration JSON
   backup is not a durable recovery point. Inspect `schema_migrations` and
   target tables before retrying any failed migration because MySQL-compatible
   DDL may not roll back transactionally.
4. No TiDB-specific migration rehearsal or restore rehearsal was completed
   before the deployment. Do not create a replacement production database for
   rehearsal. Use an already provisioned isolated TiDB-compatible environment
   if available; a MariaDB rehearsal alone does not certify TiDB behavior.
5. Production baseline counts recorded on 2026-12-15 were: nurseries 2, users
   4, products 135, sales 2, purchases 3, inventory batches 4, bookings 1,
   salary records 0. The expected v18 change was limited to three membership
   rows; post-deploy verification confirmed three rows.
6. In PowerShell, validate the intended checkout:

   ```powershell
   git status --short --branch
   git pull --ff-only origin main
   npm ci
   npm run check
   ```

7. The 2026-12-16 deployment of the existing `main` commit `d4caaac` is
   complete. For future releases, commit and push only after backup and release
   checks pass. Never stage `.env` files containing credentials:

   ```powershell
   git add <intended-files>
   git commit -m "Describe the release change"
   git push origin main
   ```

## 3. Deploy to the existing Render service

The existing service is configured for **Auto Deploy: On Commit** to `main`
(verified 2026-12-16). However, the service remained on `cac5156` after `main`
advanced to `d4caaac`; the deploy history showed only manual deployments. A
manual deployment of `d4caaac` completed successfully. The reason the expected
auto-deploy did not occur is unconfirmed. A later push of `cc54c4b` (docs and
the standalone publisher tool; no server runtime changes) also did not trigger
a deploy, so auto-deploy is not currently reliable. The Render server remains
on `d4caaac`, the latest server-code commit. For future server releases, check
the service's Deploys page after pushing and verify the source SHA. Use a
manual deploy until webhook delivery is verified. Do not start a second
deployment while an auto-deploy is running.

If auto-deploy does not start, confirm the branch and latest commit before using
the existing service's **Manual Deploy -> Deploy latest commit**. Do not choose
**New Web Service**, create a database, or sync a Blueprint as a way to make a
replacement service.

Alternatively, after installing and authenticating the Render CLI with
`render login`, deploy a specific commit to the existing service only if
auto-deploy did not already start:

```powershell
render deploys create srv-dccsfitbedkc73euf2k0 --wait --output text
```

This deploys the latest commit on the service's linked branch to the existing
service. Never run `render services create`.

## 4. Latest deployment and verification

The 2026-12-16 manual deployment `dep-dch3dvdg1s2s73b6qjlg` of commit
`d4caaac` reached **Live** in 1m 1s. Post-deploy checks returned:

- `/health`: HTTP 200, `status: ok`
- `/api/health`: HTTP 200, `status: ok`
- `/api/auth/status`: HTTP 200, `hasSuperAdmin: true`
- Unauthenticated `/api/dashboard`: HTTP 401, `Authentication required`
- Homepage: HTTP 200
- TiDB: migration version 20, all three v18-v20 target tables present, three
  membership rows

From PowerShell, check both health endpoints:

```powershell
curl.exe -i --max-time 90 https://mynursery-erp-tfdv.onrender.com/health
curl.exe -i --max-time 90 https://mynursery-erp-tfdv.onrender.com/api/health
```

Both should return HTTP 200 and `"status":"ok"`. Render Free services spin down
after inactivity and can delay requests by 50 seconds or more. The previously
observed app-generated `{"status":"starting"}` 503 aligned with a logged
successful cold start; the current post-deploy health checks passed. Do not
treat a successful build or Git push alone as proof of production health.

Render's current outbound IP ranges are `74.220.48.0/24` and
`74.220.56.0/24` (shared Oregon ranges). TiDB currently allows all public IPv4
addresses. Before restricting the TiDB allowlist, inventory all legitimate
clients, then add these Render ranges and any approved operational ranges and
verify application connectivity. `publisher-tools/license-manager.mjs` also
connects directly from the publisher operator's machine; determine that
operator's egress range before restricting access. The tool now supports the
production DB aliases and verified TLS, and the change is on `main` in
`cc54c4b`. It is a standalone publisher-side tool, not part of the Render
server runtime. Do not leave an unrestricted allow rule as a workaround.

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
