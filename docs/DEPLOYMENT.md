# Production Deployment Runbook

For the currently deployed Render service and its existing TiDB database, use
the [existing Render + TiDB redeployment guide](./REDEPLOY_EXISTING_RENDER_TIDB.md).
The generic instructions below describe a separate fresh-install scenario; do
not follow their database creation steps for the production redeployment.

This runbook deploys the existing My Nursery ERP as a single-origin Node.js
service: the Express API serves the built Vite application and PWA assets. It
does not create or populate a demo workspace.

## Requirements

- Node.js 22.12 or newer and npm.
- MySQL 8.0.16 or newer with a dedicated application database and user.
- A persistent, writable directory for application backups and local files.
- A public HTTPS endpoint terminated by a trusted reverse proxy or hosting
  platform. Keep the Node service private behind that proxy.

## Prepare the database and secrets

1. Create a new MySQL database with `utf8mb4` and a dedicated user. Grant the
   permissions documented in the [installation guide](./INSTALLATION_AND_USER_GUIDE.md);
   migrations require schema DDL privileges as well as normal data access.
2. Configure deployment secrets from `.env.production.example` using the host's
   secret manager. Do not commit a populated `.env` file or put secrets in
   frontend build variables.
3. Use a unique `SESSION_SECRET` with at least 32 characters and
   `SUPER_ADMIN_PASSWORD` with at least 12 characters. The Super Admin bootstrap
   credentials are required only until the first Super Admin exists; keep them
   in the secret manager until first startup succeeds, then remove the bootstrap
   password from the running environment.
4. Set `DB_SSL=true`. The application rejects unencrypted MySQL connections in
   production. Configure `DB_SSL_CA` only when the database provider requires a
   custom CA certificate.
5. Set `TRUST_PROXY_HOPS` to the exact number of trusted proxies between the
   internet and Node. The production example uses one. Only trust proxies that
   overwrite forwarding headers; use `0` when the service is not behind a proxy.
6. Leave `CORS_ORIGINS` empty for the recommended same-origin deployment. If a
   browser frontend is hosted separately, put its exact HTTPS origin(s) in
   `CORS_ORIGINS` and configure the frontend host to proxy `/api` to this service;
   the application uses relative `/api` URLs.
7. Set `NURSERY_DATA_DIR` to a persistent writable mount. Database business
   records live in MySQL; verified JSON snapshots and other runtime files live
   under this directory. Restrict filesystem access to the application account.
   Task image attachments are stored in MySQL after MIME-signature validation and
   are limited to 2 MiB per image.

## Build and start

From a clean checkout:

```sh
npm ci
npm run check
npm start
```

`npm run check` performs TypeScript validation, the automated unit tests, and
both frontend and backend production builds. `npm start` runs
`server-dist/server.mjs`; it expects the production build and the environment
variables above.

The server initializes missing schema objects and applies pending migrations at
startup. Migrations create a verified `PRE_MIGRATION` backup before any pending
version is applied, including when an older installation has no migration
history yet. Always take and verify an independent MySQL/provider snapshot
before upgrading an existing production database; schema changes may require
manual rollback from that snapshot.

## Health checks and proxy

Configure the platform's readiness check to request `GET /health` on the Node
service. It returns HTTP 503 while database initialization is in progress and
HTTP 200 only after the database, schema, routes, and initial backup check have
completed. Do not expose the Node port directly to the internet. Terminate TLS
at the trusted proxy and forward the original host and protocol.

The frontend and API are served from the same origin. The active bearer token is
kept in memory, and offline session restoration persists a scoped session in
IndexedDB for up to seven days. Cached business responses and queued mutations
also live in IndexedDB and are not encrypted by the application. Protect browser
profiles and devices accordingly; signing out removes the saved session, but
does not erase cached responses or the mutation outbox. Queued work synchronizes
when the application is open and connected; background synchronization while
the browser process is closed is not guaranteed. `CORS_ORIGINS` is an allowlist,
not a substitute for HTTPS or proxy isolation.

## Backups and restore

- Keep `NURSERY_DATA_DIR` on durable storage and monitor free space.
- The application creates daily and pre-migration snapshots under
  `<NURSERY_DATA_DIR>/backups`; automatic local snapshots are not an off-site
  backup strategy.
- Configure encrypted off-site MySQL backups with the database provider and
  copy application backup files to separate protected storage. Restrict access:
  snapshots contain customer and staff data.
- Before a release, verify a database backup and test restoration against an
  isolated non-production database. Never test restore against production.
- For a database restore, stop application writes, restore the provider/native
  MySQL snapshot, restore the matching application backup files if needed, then
  start the service and verify `/health` and core workflows.

## Release and rollback checklist

1. Deploy to a dedicated staging database with distinct credentials and secrets.
2. Run `npm run check`, start the service, and verify `GET /health`.
3. Sign in with the staging Super Admin, verify representative tenant-scoped
   workflows, and confirm a user from one nursery cannot access another.
4. Confirm backups can be validated and restored in staging.
5. Before production rollout, take an independent database snapshot and retain
   the currently deployed build.
6. Deploy the build and monitor startup logs and `/health`. Roll back the code
   and restore the pre-release database snapshot if a migration or critical
   workflow fails; do not assume MySQL DDL migrations can be reversed by a code
   rollback alone.

No hosting provider, production database, or credentials are provisioned by
this repository. Production sign-off requires successful staging integration,
tenant-isolation, backup-restore, and HTTPS checks in the target environment.

For the staging test matrix, go/no-go gates, production verification checklist,
and detailed application/database rollback procedures, see
[STAGING_RELEASE_VALIDATION.md](./STAGING_RELEASE_VALIDATION.md).
