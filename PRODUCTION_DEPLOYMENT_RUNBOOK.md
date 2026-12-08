# My Nursery Production Deployment Runbook

This runbook covers Render deployment with an external MySQL-compatible
database. It is an execution guide, not confirmation that a deployment or
database migration has occurred. Do not proceed past a gate whose prerequisites
are unknown.

## Verified deployment configuration

- `render.yaml` defines a free Node web service, `npm ci --include=dev && npm run build`,
  `npm start`, and `/health`.
- `package.json` requires Node.js `>=22.12.0`; its production start command
  runs `node server-dist/server.mjs`, created by the build.
- Render supplies `PORT`. The server binds to `0.0.0.0` by default.
- The Render blueprint currently targets TiDB Cloud Starter and sets
  `DB_PORT=4000`; use the port shown by the selected database provider if it
  differs.
- Database connection settings use `mysql2` pooling. Production TLS validates
  certificates (`rejectUnauthorized: true`). A provider CA can be supplied
  through `DB_SSL_CA`.
- Startup verifies the DB, initializes the schema, runs migrations, and
  ensures a Super Admin before listening. Test this sequence on staging first.
- The Render service serves the frontend and API on one origin. Configure
  `CORS_ORIGINS` only when the browser frontend is hosted separately.
- The existing local `.env` is not a production configuration: the previous
  production-mode startup attempt stopped because `DB_PASSWORD` was empty, and
  its DB host was local. No production deployment has been completed.

## A. Exact Render environment variables

Set these in Render's Environment settings. Never commit their real values.

| Key | Required value |
|---|---|
| `NODE_ENV` | `production` |
| `DB_SSL` | `true` |
| `DB_HOST` | Hostname of the managed MySQL/TiDB endpoint reachable from Render |
| `DB_PORT` | Provider port; TiDB Cloud Starter uses `4000` |
| `DB_NAME` | Database name |
| `DB_USER` | Dedicated application database user |
| `DB_PASSWORD` | Password for that database user |
| `DB_CONNECTION_LIMIT` | `5` in the included blueprint; positive integer |
| `SESSION_SECRET` | New random secret, at least 32 characters |
| `SUPER_ADMIN_USERNAME` | Bootstrap username for an empty database |
| `SUPER_ADMIN_PASSWORD` | Bootstrap password, at least 12 characters |
| `SUPER_ADMIN_NAME` | Display name; blueprint default is `Super Admin` |
| `SUPER_ADMIN_EMAIL` | Email for the initial Super Admin |
| `NURSERY_DESKTOP_MODE` | `false` |
| `NURSERY_LICENSE_REQUIRED` | `false` |
| `CORS_ORIGINS` | Leave empty for same-origin Render hosting; otherwise exact HTTPS origin(s), comma-separated |

`PORT` is supplied by Render; do not set a fixed value there. `HOST` defaults
to `0.0.0.0`. `SUPER_ADMIN_USERNAME` and `SUPER_ADMIN_PASSWORD` are needed only
when the database does not already contain a Super Admin. Remove the bootstrap
password from Render after the first Super Admin is created and verified.

Optional:

- `DB_SSL_CA`: custom CA PEM only if required by the database provider.
- `SUPER_ADMIN_NAME` and `SUPER_ADMIN_EMAIL`: bootstrap profile details.
- `NURSERY_CUSTOMER_ID`: defaults to `default`; keep production and staging
  distinct if their local customer-data paths are used.
- `NURSERY_DATA_DIR`: optional local data path. Render's free filesystem is
  ephemeral; do not rely on it for durable backups.
- `NURSERY_LICENSE_PUBLIC_KEY` or `NURSERY_LICENSE_PUBLIC_KEY_PATH`: configure
  only if license enforcement is enabled.
- `NURSERY_UPDATE_FEED_URL` and `NURSERY_ALLOW_LOCAL_UPDATE_FEED`: optional
  desktop/update behavior; not required for normal Render hosting.

The generic `.env.example` contains local-development values such as
`DB_SSL=false`; do not use that value in production. Use
`.env.production.example` as the safe production key list.

## B. Exact database variables and requirements

| Key | Requirement |
|---|---|
| `DB_HOST` | Managed database hostname accessible from Render; never `localhost` for an external DB |
| `DB_PORT` | Provider port; defaults to `3306`; TiDB Starter uses `4000`; integer 1–65535 |
| `DB_NAME` | Existing database name; `DB_DATABASE` remains a supported alias |
| `DB_USER` | Dedicated least-privilege app user; `DB_USERNAME` remains a supported alias |
| `DB_PASSWORD` | Non-empty in production |
| `DB_SSL` | Set to `true`; production rejects `false` and enables TLS even if unset |
| `DB_SSL_CA` | Optional trusted PEM CA when the provider needs a custom CA |
| `DB_CONNECTION_LIMIT` | Optional positive integer; blueprint starts at `5` |

The client uses verified MySQL TLS. Do not use a self-signed or unverified
certificate workaround. For TiDB or another MySQL-compatible provider, validate
connectivity, TLS, schema initialization, migrations, and CRUD on staging;
compatibility must not be inferred from the MySQL protocol alone.

### Database deployment checklist

- [ ] Create a database dedicated to this app/environment.
- [ ] Create a dedicated app user with the privileges required to create/alter
  schema and read/write app data.
- [ ] Confirm the provider accepts connections from Render and provides the
  correct hostname, port, database name, user, password, and TLS instructions.
- [ ] Obtain and configure the provider CA in `DB_SSL_CA` only if required.
- [ ] For an existing database, create and verify a restorable backup before
  importing or deploying.
- [ ] Import an existing dump only into a separate empty staging database first.
- [ ] Compare important row counts after import; preserve the source DB and dump.
- [ ] Test app initialization and all migrations against staging before
  production. Do not point the first deployment at a production DB to discover
  compatibility.
- [ ] Configure provider-side automated backups and test a restore into a
  separate database.

The existing deployment guide documents `mysqldump` and import examples:
`DEPLOYMENT_GUIDE.md`. Render's local filesystem is not a durable database or
backup location.

## C. Exact deployment order

1. Select the target database provider and confirm its current plan, TLS,
   network access, storage, connection, and backup limits.
2. Create isolated staging and production databases and database users.
3. Back up any existing source database; verify the dump can be read.
4. Configure a staging Render service from the repository. Use a distinct
   service name, database, session secret, and bootstrap credentials.
5. Populate the staging service's environment settings. Do not place secrets
   in `render.yaml`, GitHub, or committed templates.
6. Deploy staging and wait for build, startup, migrations, and health check to
   complete.
7. Complete the staging login, CRUD, role, and two-nursery isolation tests in
   this runbook. Stop if any test fails or is unverified.
8. Configure production Render variables, confirming every database value is
   for production and TLS is enabled.
9. Take a final pre-deploy database backup and record its location and time.
10. Deploy the production service. Watch build and runtime logs through first
    startup and migration completion.
11. Verify health, login, and minimal read/write checks using production test
    accounts and clearly marked test records only.
12. Confirm monitoring and off-service backups, then announce the go-live.

## D. Staging environment setup guide

1. Create a separate empty database named for staging and a separate DB user.
   Never use production credentials.
2. Copy `.env.staging.example` to an ignored `.env.staging` file for a local
   run, or enter its values into a separate Render staging service. Replace all
   placeholders. For Render, omit `PORT` and let Render supply it.
3. Generate separate session and account passwords:

   ```sh
   node -p "require('node:crypto').randomBytes(48).toString('hex')"
   node -p "require('node:crypto').randomBytes(24).toString('base64url')"
   ```

   Use the first output for `SESSION_SECRET`; use a separate second output for
   each initial account password. Store them only in the environment settings
   or an approved password manager.
4. Use `anm-staging-admin` as the initial Super Admin username if the staging
   database is empty. The matching password is not pre-generated in the
   template; generate and set a unique value.
5. For a local process, set `DOTENV_CONFIG_PATH=.env.staging` and
   `PORT=3101`, then run `npm run build` and `npm start`. Open a second terminal
   for health checks.
6. For separate frontend hosting, configure the exact staging HTTPS origin in
   `CORS_ORIGINS`. Leave it blank for a same-origin Render service.
7. After staging starts, create two test nurseries using the Super Admin UI.
   Create one admin and one staff user in each nursery with distinct,
   test-only usernames/passwords.
8. Use synthetic records with unmistakable markers such as `STG-N1-FARMER`,
   `STG-N2-FARMER`, `STG-N1-PRODUCT`, and `STG-N2-PRODUCT`. Do not copy personal
   or financial production data into staging unless separately approved and
   protected.

Required fixture set:

- Two nurseries, each with a nursery-admin and staff account.
- At least one farmer, product, and stock batch per nursery, with distinct IDs
  and marker values.
- A sale and payment fixture per nursery to exercise allowed read/write paths.
- A purchase/expense fixture only if the feature is part of the rollout test.
- A record inventory noting which fixture belongs to which nursery, for
  cleanup after tests.

No sample records or accounts are created by this runbook.

## E. Production deployment guide

1. Confirm the repository is on the intended GitHub branch and includes
   `package-lock.json`, `render.yaml`, and the built-source inputs.
2. Create the Render Blueprint or Web Service using:
   - Build: `npm ci --include=dev && npm run build`
   - Start: `npm start`
   - Health check: `/health`
   - Node: `22.12.0` or newer
3. Review the Blueprint values and enter all `sync: false` values in Render.
   Confirm production DB hostname/name/user/password; do not copy staging values.
4. Set `DB_SSL=true`, `NODE_ENV=production`, `NURSERY_DESKTOP_MODE=false`,
   `NURSERY_LICENSE_REQUIRED=false`, and a fresh `SESSION_SECRET`.
5. If the production DB is new, set initial Super Admin credentials. If it
   already contains a Super Admin, verify the existing account instead of
   bootstrapping another.
6. For a separate Cloudflare frontend, set `CORS_ORIGINS` to its exact HTTPS
   origin and configure that frontend to call the Render API origin. Otherwise,
   serve frontend and API from Render's same origin and leave CORS empty.
7. Confirm a current database backup exists before the first production start.
8. Deploy and wait for the service to pass `/health`. Review logs for successful
   database verification and migrations before allowing user traffic.

### First startup checklist

- [ ] Render environment contains all required values; no placeholders remain.
- [ ] `DB_HOST` is the production managed endpoint, not local or staging.
- [ ] DB password is non-empty; `DB_SSL=true`; CA is configured if required.
- [ ] `SESSION_SECRET` is at least 32 characters and unique to production.
- [ ] If the DB is empty, bootstrap username format and password length meet
  requirements.
- [ ] Production backup is complete and recoverable.
- [ ] Render build succeeded and `npm start` is running.
- [ ] Logs confirm the listener starts first, followed by DB verification and
  initialization/migrations; no secret values are exposed in logs.
- [ ] `/health` returns JSON before enabling user traffic.

## F. Health check validation steps

Local staging:

1. Start the production build on an unused port, such as `3101`.
2. Request `http://127.0.0.1:3101/health` from a second terminal:

   ```powershell
   Invoke-RestMethod http://127.0.0.1:3101/health
   ```

3. During initialization, expect HTTP 503 with `status: "starting"`; once
   startup completes, confirm HTTP 200 with `status: "ok"` and
   `service: "my-nursery-erp"`.
4. If the response is HTML, confirm the request reached the production
   `npm start` process and not a Vite development process or the wrong port.

Render:

1. Open `https://YOUR-SERVICE.onrender.com/health`.
2. Confirm JSON response and Render's health check is green.
3. Treat this as process/startup health, not a continuous DB-monitoring
   guarantee. Check database health separately in the provider dashboard.

## G. Login verification steps

- [ ] Sign in with the intended Super Admin account over HTTPS.
- [ ] Confirm the account can open the central admin panel.
- [ ] For a new database, change the bootstrap password after first sign-in and
  remove the bootstrap password variable from Render.
- [ ] Sign in with each staging nursery admin and staff account.
- [ ] Confirm staff and admin behavior matches the intended role policy.
- [ ] Confirm invalid credentials are rejected and do not produce an
  authenticated session.
- [ ] Do not use production customer accounts as test credentials.

## H. CRUD verification steps

Use only clearly marked staging fixtures first. For each supported entity:

- [ ] Create a fixture and confirm it is persisted.
- [ ] Read/list it and verify expected values and nursery ownership.
- [ ] Update a field and confirm the update persists after reloading.
- [ ] Delete only the fixture if the application exposes a delete operation;
  verify removal. Mark unsupported delete operations as not applicable.
- [ ] Exercise sale, payment, stock, purchase, and expense flows only with
  staging records and accounts permitted to perform those actions.
- [ ] Check the relevant report/list after each transaction.

For production, start with read-only checks and a single reversible test record
only if the business owner approves. Do not use destructive production CRUD
tests.

## I. Multi-nursery isolation verification steps

1. Create Nursery 1 and Nursery 2 through the Super Admin panel.
2. Create separate admin and staff accounts for each nursery.
3. Add distinct marked farmer/product/stock records to each nursery.
4. Sign in as Nursery 1 admin and confirm only Nursery 1 records are listed.
5. Repeat as Nursery 2 admin and confirm only Nursery 2 records are listed.
6. Repeat read and allowed-write checks as each staff account.
7. Attempt to open a known other-nursery record by its identifier using the UI
   or authorized staging test client; expect access to be denied or the record
   to be absent.
8. Confirm neither nursery can see the other's records in search, reports,
   exports, or dashboard totals.
9. Record each result. Do not mark isolation passed until both directions and
   both roles have been tested.
10. Remove only the staging fixtures/accounts after recording results.

## Production rollback guide

1. **Stop further rollout.** Disable new user traffic or put the service into
   the approved maintenance state. Do not repeatedly restart against a failing
   database.
2. Record the deployment ID, commit, logs, database error, and time. Do not
   include secrets in the incident record.
3. Take a backup of the current database state before any restore or repair.
4. If the failure is application-only and the schema is backward-compatible,
   use Render's previous successful deploy/commit rollback.
5. A code rollback does **not** reverse DB schema migrations. If a migration
   changed the schema incompatibly, stop writes and restore the pre-deploy
   backup to a separate database first. Validate that restored DB before
   changing production `DB_NAME`/credentials to point at it.
6. Never overwrite or drop the only production database backup. Preserve the
   failed database for diagnosis.
7. After rollback, verify `/health`, login, key read paths, and data counts.
   Re-enable traffic only after the release owner approves.
8. Document the cause and recovery point; schedule a fresh staging rehearsal
   before retrying deployment.

## Post-deployment verification checklist

- [ ] Render deploy is healthy and `/health` returns expected JSON.
- [ ] Root URL serves the application, not Vite development HTML.
- [ ] Super Admin login succeeds over HTTPS; bootstrap password is rotated.
- [ ] One approved nursery-admin and staff login each work.
- [ ] Read-only checks show expected existing records/counts.
- [ ] Approved staging CRUD and tenant-isolation checks passed before go-live.
- [ ] CORS works for the configured frontend origin; unapproved origins are not
  used by the app.
- [ ] Browser/API requests do not show unexpected 4xx/5xx errors.
- [ ] Render and database provider logs/metrics are accessible to the operator.
- [ ] Backup and restore contacts, ownership, and next backup time are recorded.

## Monitoring checklist

- [ ] Watch Render deploy events, service restarts, health-check failures, and
  application logs after deploy.
- [ ] Watch database availability, TLS/connectivity errors, active connections,
  connection limits, storage, CPU, and provider alerts.
- [ ] Alert on repeated startup failures, sustained 5xx responses, and backup
  job failures.
- [ ] Review logs for error trends without logging passwords, tokens, or
  database connection strings.
- [ ] Account for Render free-service sleep/cold starts and database-provider
  free-tier limits.
- [ ] Assign an owner to review alerts and perform periodic restore tests.

## Backup and recovery checklist

- [ ] Schedule provider-side database backups or encrypted off-provider dumps.
- [ ] Keep backup files off Render's ephemeral filesystem.
- [ ] Record backup timestamp, database/environment, retention, and authorized
  storage location; do not include credentials in the record.
- [ ] Before releases with schema changes, take a fresh backup and verify it is
  readable.
- [ ] Test restoring a backup into a separate database, never over production.
- [ ] Verify restored row counts and a representative login/read workflow.
- [ ] Document restore owner, approval, expected recovery point, and recovery
  time.
- [ ] Keep a separate backup of any source database until migration validation
  and business sign-off are complete.

## Production go-live checklist

- [ ] Staging startup, TLS, login, CRUD, role, and two-nursery checks are
  recorded as passed.
- [ ] Production DB and Render secrets are distinct from staging.
- [ ] Latest backup is verified and recoverable.
- [ ] Build and startup logs are clean; Render health check is green.
- [ ] Login and approved minimal production smoke tests pass.
- [ ] Monitoring, backup ownership, rollback owner, and communications are
  confirmed.
- [ ] Release owner explicitly approves traffic.

## Numbered execution plan

1. Confirm account access to GitHub, Render, and the selected DB provider.
2. Confirm the production and staging DB endpoints, TLS requirements, and
   provider limits; stop if any required value is unknown.
3. Create isolated staging and production databases/users.
4. Back up and verify any existing database before migration.
5. Configure a staging Render service from `render.yaml`.
6. Set staging environment values and unique staging secrets.
7. Deploy staging; wait for startup and `/health`.
8. Create synthetic two-nursery fixtures and complete login, CRUD, role, and
   isolation checklists.
9. Fix staging failures and repeat the affected tests before proceeding.
10. Configure production Render variables, verifying endpoint and credentials
    against the production DB—not staging.
11. Take and verify the pre-release production backup.
12. Deploy production and watch build, startup, migration, and health status.
13. Complete production health, login, and approved minimal smoke checks.
14. Confirm monitoring, backup schedule, and rollback readiness.
15. Obtain release-owner go-live approval and direct user traffic.
16. Monitor service and database signals closely after release.
