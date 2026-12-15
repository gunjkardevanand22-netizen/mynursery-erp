# My Nursery (ANM) — Technical Architecture

## 1. Overview

My Nursery (ANM) uses React 19, TypeScript, Tailwind CSS v4, Vite 8, Express,
Node.js, `mysql2`, and a hardened Electron desktop shell. The SaaS deployment
stores all nurseries in one MySQL database and isolates their records by `nursery_id`.

```text
+--------------------------------------------------------------------+
| React Web / PWA / Optional Electron Client                         |
| - Public entry point exposes login only                            |
| - Super Admin dashboard provisions nurseries and accounts          |
+-----------------------------+--------------------------------------+
                              | localhost HTTP
+-----------------------------v--------------------------------------+
| Express Backend                                                    |
| - Verifies identity, nursery membership, and nursery status         |
| - Scopes tenant CRUD by server-derived nursery_id                  |
| - Restricts cross-tenant analytics and onboarding to super_admin   |
| - Uses pooled utf8mb4 MySQL connections and InnoDB transactions    |
+-----------------------------+--------------------------------------+
                              | MySQL protocol / network or VPN
+-----------------------------v--------------------------------------+
| MySQL Server                                                       |
| - Shared SaaS schema: nurseries, users, and nursery-scoped ERP data|
| - Publisher CLI uses separate publisher_* tables                  |
+--------------------------------------------------------------------+

Application data directory (for local license/update files):
  installation.id
  license.anm.json
  .license-state.json
  revoked-licenses.json
  backups/                    JSON snapshots with SHA-256 verification
  updates/staging/            Verified update packages
  .env                        MySQL credentials (never bundled)
```

The application requires the configured MySQL server to be reachable. Each
authenticated tenant user's active nursery membership is reloaded from the
database, checked for active status, and placed in request context;
client-provided tenant IDs are never trusted for tenant API scoping. Owners may
hold memberships in multiple nurseries and switch using a newly issued
nursery-scoped token. Manager/staff memberships do not gain access to other
nurseries. Super Admin APIs are separate and explicitly authorized.

## 2. Key Modules

| Module | File | Responsibility |
| --- | --- | --- |
| MySQL access | `server/db.ts` | `mysql2/promise` pool, `utf8mb4`, tenant request context, transactions, nursery workspace defaults, and local-file data directory. |
| Schema | `schema.sql` | Defines nurseries, per-user nursery memberships, and nursery IDs on tenant data tables, plus ERP, migration, backup, and update-history tables. |
| Schema migrations | `server/migrations.ts` | Backfills legacy data into one nursery, creates initial membership rows, adds tenant indexes/foreign keys and per-tenant business key constraints, and records migration history. |
| Database schema guide | `docs/DATABASE_SCHEMA.md` | Documents runtime table groups, tenant relationships, HR/payroll constraints, and safe migration policy. |
| Super Admin API | `server/routes/superAdmin.ts` | Nursery/user onboarding, status/credential management, and cross-nursery farmer/purchase analytics. |
| Verified backups | `server/backup.ts` | Consistent MySQL table snapshots as JSON, SHA-256 checks, required-table checks, safe restore, and backup retention. |
| Offline licensing | `server/licensing.ts` | Ed25519 verification, Installation ID binding, expiry and version checks, monotonic clock state, and signed revocation-list import. |
| Publisher CLI | `publisher-tools/license-manager.mjs` | MySQL-backed publisher customer, license, and software-version registry; key issuance, renewal, revocation, reissue, and exports. Excluded from customer builds. |
| Software updater | `server/updater.ts` | HTTPS-only feed validation, signed manifest verification, pre-update backup, package checksum verification, and interrupted-update recovery. |
| Electron shell | `electron/main.cjs`, `electron/preload.cjs` | Sandboxed renderer, local backend process, per-customer environment configuration, and minimal IPC. |
| Installer | `electron-builder.yml`, `electron/installer.nsh` | Windows installer; preserves customer backups and license files on uninstall. |

## 3. Security Controls

1. **No publisher private keys in the app:** Only the public verification key ships
   with the installer. Private signing keys remain outside customer builds.
2. **Offline license verification:** Signed license state is checked against the
   embedded public key, Installation ID, revocation list, and monotonic clock state.
3. **Database credentials:** MySQL credentials are supplied at deployment time in
   environment variables or the per-customer `.env`; they are not bundled.
4. **SSRF and redirect protection:** Update feeds and downloads enforce HTTPS,
   reject embedded credentials, and disallow redirects.
5. **Least-privilege desktop shell:** The renderer has no Node.js access and local
   navigation is restricted to the loopback backend.
6. **Path traversal protection:** Backup operations resolve paths within the
   customer's `backups/` directory and validate the backup document before restore.
7. **Role-based access control:** Public registration is disabled. `super_admin`
   exclusively provisions nursery and user accounts and accesses aggregate data;
   owner/manager/staff membership is verified for each request and scoped to the
   active tenant.

## 4. HR, Attendance, and Payroll

HR uses tenant-owned `users` and `labour` records as the only worker identities.
Attendance, salary profiles/history, monthly attendance summaries, payroll
snapshots, approvals, and idempotent payments are connected through those
records and enforced with tenant-scoped keys. Payroll and salary data are
restricted to nursery administrators; attendance users can record and view
attendance without receiving wage fields. See
[the database schema guide](./DATABASE_SCHEMA.md) for table relationships and
the current leave/holiday policy boundary.
