# My Nursery (ANM) — Installation & User Guide

**Product:** My Nursery (ANM – Axiomate Nursery Management)  
**Target Platform:** Multi-tenant SaaS (Web / Installable PWA)  
**Database Engine:** MySQL 8.0.16+ (`mysql2`, InnoDB, `utf8mb4`)  
**Languages:** English & Marathi (मराठी)

The SaaS deployment uses one shared MySQL database with a separate `nursery_id`
scope for every nursery. Each account is authorized through an explicit
nursery membership. Owners can be assigned to multiple nurseries and switch
the current nursery; managers and staff can access only assigned nurseries.
The Super Admin can provision nurseries, assign owners, create staff/manager
accounts, and view centralized farmer and sales analytics. License activation
remains available for supported desktop deployments.

## 1. Prepare MySQL

Create a database and a dedicated account for the application. For example, in a
privileged MySQL session:

```sql
CREATE DATABASE my_nursery
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'my_nursery_user'@'%' IDENTIFIED BY 'replace-with-a-secure-password';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, INDEX, REFERENCES
  ON my_nursery.* TO 'my_nursery_user'@'%';
```

Set `DB_HOST`, `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, `DB_PASSWORD`, and
`SESSION_SECRET`. Before the first startup, also set `SUPER_ADMIN_USERNAME` and
`SUPER_ADMIN_PASSWORD` (at least 12 characters). The Super Admin account is created
from these environment variables; never expose this bootstrap configuration to
nursery users. Copy `.env.example` to `.env` for local development and keep secrets
out of source control and installers.
Passwords set for newly created nursery accounts and password changes must also be
at least 12 characters.

To create the schema manually, run from the project directory:

```bash
mysql --host=YOUR_DB_HOST --port=3306 --user=YOUR_DB_USERNAME --password my_nursery < schema.sql
```

In phpMyAdmin, first create the database (or use the one configured as
`DB_DATABASE`), then select it in the left sidebar before running or importing
`schema.sql`. If using the SQL tab, select the database there first, or run
`USE your_database_name;` before the table statements. Otherwise MySQL reports
`#1046 - No database selected`.

The application applies forward-only schema migrations on startup. It does not
create the MySQL database or user; these must exist first. Existing single-nursery
records are assigned to a legacy nursery during the multi-tenant migration.

## 2. Super Admin Onboarding

Sign in using the configured Super Admin credentials. Use the Super Admin Dashboard
to register each nursery, enter its owner and location, and assign the nursery
administrator's user ID/email and initial password. Account creation is not exposed
on the public login page. Additional `nursery_user` accounts must also be created
centrally by the Super Admin.

Each nursery receives an independent workspace in the shared database. The backend
validates the active nursery membership and scopes business queries to that tenant.
Owners can select an existing owner account when registering another nursery.
Deactivating a nursery blocks access to that nursery without granting access to
other tenants.

## 3. Publisher Setup

> **Security Rule:** Never ship `publisher-tools/` or any private signing key inside
> customer installers. `electron-builder.yml` excludes the publisher tools.

On the publisher's secure build machine, configure the same `DB_*` connection to a
publisher-controlled database and run:

```bash
npm run publisher:license -- init-keys
```

This creates:
- `publisher-tools/private/publisher-private.pem` — **KEEP STRICTLY SECRET & BACKED UP OFFLINE.**
- `publisher-tools/private/publisher-public.pem` — Publisher copy of the public key.
- `config/license-public-key.pem` — Embedded inside the Windows installer for offline signature verification (use `--no-sync-app` to skip overwriting).

The publisher CLI creates its own `publisher_*` tables in its configured MySQL
database, separate from the ERP tables.

## 4. Build the Windows Installer

On a Windows 10/11 x64 machine (or Linux with Wine + NSIS `makensis` installed):

```bash
npm ci
npm run dist:win
```

Output installer: `release/MyNursery-Setup.exe`

For local desktop development, run `npm run electron:start`; the pre-start
script installs the matching Electron runtime when it is missing.

*(Optional for commercial Windows SmartScreen trust: configure a Windows Authenticode
code-signing certificate via `CSC_LINK` and `CSC_KEY_PASSWORD` before building.)*

## 5. Issue a Customer License

1. Register a customer (auto-generates `CUST-XXXX`):
   ```bash
   npm run publisher:license -- customer add --name "Rajesh Patil" --nursery "Sahyadri Hi-Tech Nursery" --mobile "9876543210"
   ```
2. Collect the customer's Installation ID (`ANM-INST-XXXX-XXXX-XXXX`) shown on their License Activation screen.
3. Issue a signed offline license:
   ```bash
   npm run publisher:license -- issue --customer-id CUST-0001 --edition PRO --activation 2026-01-01 --expires 2027-01-01 --devices 1 --install-id ANM-INST-XXXX-XXXX-XXXX --min-version 1.0.0 --max-version 1.x --out ./CUST-0001.anmlic
   ```
   Send either the `.anmlic` file or the compact `ANM1.<payload>.<signature>` key string to the customer.
4. Renew, revoke, or reissue with the `renew`, `revoke`, and `reissue` CLI commands. Signed revocation lists can be exported with `crl`.

## 6. Customer Installation & Activation

1. Install and start `MyNursery-Setup.exe`.
2. Configure MySQL connection settings in the customer data directory `.env` described above. Confirm the customer database exists and is reachable before opening the app.
3. Copy the Installation ID (`ANM-INST-…`) from the activation screen and send it to the vendor.
4. Enter the customer and nursery names and either paste the signed license key or load the `.anmlic` file.
5. Click **Activate License Offline**. No internet connection is needed for license verification; the MySQL server must still be reachable for ERP use.
6. Nursery and user credentials are provisioned by the Super Admin; public account
   registration is disabled.

## 7. Backups, Restoration & Uninstallation

- Open **Settings → Backup & Audit Logs**.
- Daily, migration, update, and restore safety backups are JSON snapshots of the
  application tables, written under the customer data directory's `backups/` folder.
- Backups are verified using their format, required-table checks, and SHA-256 digest.
- Click **Restore** (Owner only) to restore a snapshot. A safety snapshot is created
  before replacing the current MySQL table data.
- Uninstalling removes program binaries only. Customer backup, update, and license
  files under `%LOCALAPPDATA%\Axiomate\MyNursery` are preserved. MySQL data remains on
  the configured server.

## 8. Software Updates & Rollback

1. Open **Settings → License & Updates**.
2. Configure `NURSERY_UPDATE_FEED_URL` or provide an HTTPS feed URL.
3. The app verifies the manifest's Ed25519 signature before downloading.
4. **Download & Verify** creates a `PRE_UPDATE` MySQL backup, downloads the package
   to `<dataDir>\updates\staging\`, checks its SHA-256 digest, and logs the entry in
   Update History.
5. If an update is interrupted, the next launch detects the marker and offers a
   **Rollback Backup** recovery action.
