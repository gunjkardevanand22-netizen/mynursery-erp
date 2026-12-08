# Render deployment guide

This project remains a Node.js/TypeScript + Express + MySQL application. Render
hosts the Express service and its built frontend together; the database remains
an external MySQL-compatible service. No application deployment or database
migration has been run from this workspace.

For staging, rollback, monitoring, recovery, and a complete go-live sequence,
see [PRODUCTION_DEPLOYMENT_RUNBOOK.md](./PRODUCTION_DEPLOYMENT_RUNBOOK.md).
For TiDB Cloud Starter setup, firewall configuration, port `4000`, and
connection tests, see [TIDB_CLOUD_DEPLOYMENT_GUIDE.md](./TIDB_CLOUD_DEPLOYMENT_GUIDE.md).

## Before deploying

- Have a GitHub account, a Render account, and a reachable MySQL 8.0.16+
  database. Render's free web service does not provide a durable MySQL database.
- Use a database provider that supports MySQL over TLS and allows connections
  from Render. Check the provider's current free-tier, connection, storage, and
  backup limits; these change over time.
- Use `.env.production.example` and `.env.staging.example` as safe key lists.
  They contain placeholders, not usable credentials. The app loads `.env` by
  default; Render reads values from its Environment settings. For a local
  staging run, copy the staging template to an ignored `.env.staging` file and
  set `DOTENV_CONFIG_PATH=.env.staging` before `npm start`.
- Keep an existing database backup. Startup creates missing tables and applies
  versioned schema migrations; it does not drop application tables or truncate
  application records. Migrations can add columns and indexes, so test against
  a restored copy before upgrading a production database.

## 1. Back up and prepare MySQL

For an existing local MySQL database, make a SQL dump before migration. Run this
from a terminal with MySQL client tools installed; `-p` prompts for the password:

```sh
mysqldump --single-transaction --skip-add-drop-table --routines --triggers --no-tablespaces -h OLD_DB_HOST -P 3306 -u OLD_DB_USER -p OLD_DB_NAME > my-nursery-backup.sql
```

Create a new database and a dedicated user with the privileges needed to create
tables, alter the schema, and read/write application data. Import to the new,
empty database (do not import over a live database):

```sh
mysql -h NEW_DB_HOST -P 3306 -u NEW_DB_USER -p NEW_DB_NAME < my-nursery-backup.sql
```

For a new installation, create an empty `utf8mb4` database; the app initializes
its schema on startup. It ignores the local `CREATE DATABASE` and `USE` lines in
`schema.sql` and uses the configured database. This allows provider-assigned
database names and avoids selecting a hardcoded local database.

The code uses MySQL-specific schema and migration features, including InnoDB,
`CHECK` constraints, `INSERT IGNORE`, `information_schema`, and index
alterations. Use a MySQL 8.0.16+ server. TiDB or another MySQL-compatible
provider has not been integration-tested here; test a restored copy and the
complete startup migrations with that provider before moving production data.

After import, compare row counts for important tables (for example `users`,
`nurseries`, `farmers`, `products`, `sales`, and `purchases`) with the source.
Keep the original database and dump until login and data checks are complete.

## 2. Upload the project to GitHub

From the project directory:

```sh
git init
git add .
git status
```

Confirm `.env`, local backups, database dumps, and private keys are not staged.
Then create an empty repository on GitHub and connect/push it:

```sh
git branch -M main
git remote add origin https://github.com/YOUR_ACCOUNT/YOUR_REPOSITORY.git
git commit -m "Prepare My Nursery for Render"
git push -u origin main
```

Never commit `.env` or paste a production password into source control.

## 3. Create the Render service

1. In Render, choose **New → Blueprint** and select the GitHub repository, or
   create a **Web Service** from that repository.
2. The included `render.yaml` configures a free Node web service and its health
   check. For a manually created service, use:
   - **Build Command:** `npm ci --include=dev && npm run build`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/health`
3. Use Node.js 22.12 or newer. `package.json` declares
   the supported Node range.
4. Set the required environment variables in Render's service settings:

   | Variable | Value |
   | --- | --- |
   | `NODE_ENV` | `production` |
   | `DB_HOST` | Hostname from the MySQL provider |
   | `DB_PORT` | Provider port; TiDB Cloud Starter uses `4000`, typical MySQL providers use `3306` |
   | `DB_NAME` | Database name |
   | `DB_USER` | Dedicated database user |
   | `DB_PASSWORD` | Database password |
   | `DB_SSL` | `true` (required in production) |
   | `DB_SSL_CA` | Optional PEM certificate if the provider requires a custom CA |
   | `SESSION_SECRET` | New random secret, at least 32 characters |
   | `SUPER_ADMIN_USERNAME` | Bootstrap username, required only for a new database |
   | `SUPER_ADMIN_PASSWORD` | Unique bootstrap password, at least 12 characters |
   | `SUPER_ADMIN_NAME` | Display name for the initial Super Admin |
   | `SUPER_ADMIN_EMAIL` | Email for the initial Super Admin |
   | `DB_CONNECTION_LIMIT` | Optional; start with `5` for a small free service |
   | `CORS_ORIGINS` | Optional; exact Cloudflare Pages origin(s), comma-separated, only when frontend is hosted separately |
   | `GEMINI_API_KEY` | Optional; only if using Gemini features |

   The older `DB_DATABASE` and `DB_USERNAME` variable names remain supported.
   The Render manifest marks credentials as unsynced so Render prompts for them;
   enter secrets in Render, never in `render.yaml`.
5. Generate a fresh session secret and set it in Render. Do not reuse the local
   `.env` values:

   ```sh
   node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"
   ```
6. If the database is empty, the bootstrap Super Admin credentials are used
   once at first startup. After successfully signing in, change the password
   from the application and remove `SUPER_ADMIN_PASSWORD` from Render settings.
   Do not remove `SESSION_SECRET`.

The server serves both the frontend and `/api/*` from the same Render origin.
That is the simplest setup and needs no CORS setting. If a separate frontend
origin is introduced later, set `CORS_ORIGINS` to its exact HTTPS origin(s),
comma-separated, without `*`; the frontend also needs an API base URL pointing
to this service, which is not configured in this same-origin deployment.

## 4. Deploy and verify

1. Trigger the first deploy and check Render's build and runtime logs.
2. Open `https://YOUR-SERVICE.onrender.com/health`; expect JSON with
   `"status":"starting"` with HTTP 503 while database initialization runs, then
   `"status":"ok"` with HTTP 200 after startup completes. `/api/health` is
   retained as an alias and follows the same readiness status.
3. Open the root service URL, sign in with the Super Admin credentials, and
   change the bootstrap password after initial access.
4. Create two test nurseries using the Super Admin panel. Create one test user
   for each nursery, then verify each user can access only its own records.
   Remove test accounts and records only after confirming they are test data.
5. Verify existing imported counts and a few representative invoices, stock
   records, and reports before directing normal users to the hosted service.

## Backups and free-tier limitations

- The database is the durable source of truth. Render's free web service uses
  an ephemeral filesystem; local automatic backup files under `data/backups`
  can disappear on restart or redeploy. Download/export backups off-service
  and schedule database-provider backups. Do not treat Render's local files as
  the only backup.
- For a manual database backup, use the `mysqldump` command above and store the
  encrypted dump somewhere private. Test restores into a separate empty
  database. Never import a dump directly over production without a verified
  backup and a planned restore window.
- Render free services may sleep when idle and cold-start on the next request.
  Keep the database on a provider that remains reachable while the web service
  sleeps.

## Troubleshooting

- **Build fails:** confirm the repository has `package-lock.json`; Render runs
  `npm ci --include=dev` to install build-time tools. Check that Node 22.12+ is selected.
- **Database connection fails:** verify host, port, name, username, password,
  provider network access, and TLS. Production forces verified TLS; provide
  `DB_SSL_CA` only when the provider requires its CA.
- **Startup says configuration is incomplete:** set `DB_HOST`, `DB_NAME`,
  `DB_USER`, `DB_PASSWORD`, and `SESSION_SECRET` in Render.
- **No Super Admin on a fresh database:** set valid bootstrap username/password
  before first startup. A password must be at least 12 characters.
- **Health check fails:** inspect startup logs for database connectivity or
  migration errors. The service binds Render's port before database
  initialization; a 503 health response means startup is still in progress.
  Database startup failures are logged and stop the process.
- **Cross-origin request rejected:** use the same Render origin, or set an
  exact origin in `CORS_ORIGINS`; do not use a wildcard.
- **Unexpected migration issue:** stop the deployment, preserve the database,
  restore a pre-deploy copy into a separate database, and investigate before
  retrying. Do not delete/recreate production tables as a troubleshooting step.
