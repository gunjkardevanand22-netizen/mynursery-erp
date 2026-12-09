# My Nursery ERP

## My Nursery (ANM)

Multi-tenant nursery SaaS for inventory, production, purchasing, sales, labour,
reporting, and licensing. A shared MySQL database stores separately scoped nursery
workspaces; the Super Admin manages nursery onboarding and central analytics.

## Run locally

**Prerequisites:** Node.js 22+ and MySQL 8.0.16+.

1. Create a MySQL 8.0.16+ database using `utf8mb4` and configure `DB_HOST`,
   `DB_PORT`, `DB_DATABASE`, `DB_USERNAME`, and `DB_PASSWORD` in `.env`.
   Use `DB_SSL=true` for a remote database; production mode enforces TLS.
2. Before first startup, set `SUPER_ADMIN_USERNAME`, `SUPER_ADMIN_PASSWORD`
   (minimum 12 characters), and a stable `SESSION_SECRET` (see `.env.example`).
   There is no public registration or setup flow.
3. Install dependencies with `npm install`.
4. Optionally initialize the database manually with `schema.sql`; the app applies
   schema migrations and creates the first Super Admin on startup.
5. Start the app with `npm run dev`, sign in as Super Admin, and create nurseries
   and their administrator credentials from the dashboard.

Nursery users are scoped to their assigned nursery; only the Super Admin can
provision nursery and user accounts or view cross-nursery analytics. See
[the installation guide](./docs/INSTALLATION_AND_USER_GUIDE.md) for setup,
publisher tools, backups, and licensing.

## Build and run

Use `npm run dev` for local development. For a production build, run
`npm ci`, `npm run build`, then `npm start`. The application connects only to
MySQL through the shared configuration documented in
[the installation guide](./docs/INSTALLATION_AND_USER_GUIDE.md).
Before deploying, follow the [production deployment runbook](./docs/DEPLOYMENT.md)
and verify the `/health` endpoint through the public HTTPS address.

For table groups, relationships, tenant constraints, and migration policy, see
[the database schema guide](./docs/DATABASE_SCHEMA.md).
