# mynursery-erp

nursery management application

<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

## My Nursery (ANM)

Multi-tenant nursery SaaS for inventory, production, purchasing, sales, labour,
reporting, and licensing. A shared MySQL database stores separately scoped nursery
workspaces; the Super Admin manages nursery onboarding and central analytics.

## Run locally

**Prerequisites:** Node.js 22+ and MySQL 8.0.16+.

1. Create a shared MySQL database using `utf8mb4` and configure `DB_HOST`,
   `DB_PORT`, `DB_NAME`, `DB_USER`, and `DB_PASSWORD` in `.env`. Use `DB_SSL=true`
   for managed databases; production mode enforces TLS.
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

Set `GEMINI_API_KEY` in `.env` only if using the optional Gemini-powered features.

## Production deployment

The production build includes both the Vite frontend and bundled Express server:

```sh
npm ci
npm run build
npm start
```

For Render setup, environment variables, MySQL backups, and safe data migration,
see the [deployment guide](./DEPLOYMENT_GUIDE.md). The app serves the frontend and
API from one origin; no CORS allowlist is needed for this layout.
