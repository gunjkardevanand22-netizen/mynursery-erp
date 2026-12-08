# TiDB Cloud Starter Deployment Guide

This guide maps TiDB Cloud Starter's MySQL-compatible public endpoint to the
Render service. It does not create a TiDB instance or deploy the application;
those actions require access to your TiDB Cloud and Render accounts. Do not
commit database credentials or place production records in a test instance.

## 1. Create a TiDB Cloud Starter instance

1. Sign in at [TiDB Cloud](https://tidbcloud.com/). Create an account if needed.
2. Open **My TiDB** → **Create Resource**.
3. Choose **Starter** and **MySQL Compatible**. Do not choose the PostgreSQL
   compatibility mode.
4. Name the instance, select a region near the Render service, and review the
   capacity and spending-limit options. If you require a free-only setup, keep
   the spending limit at zero and confirm the current quota and billing screen
   before creating it.
5. Click **Create**. After it is ready, open the instance and select **Connect**
   → **Public** → **MySQL** (or the matching connection method).
6. Generate/set the instance password if prompted. Save it in a password
   manager; TiDB Cloud may not show the generated password again.
7. Copy the endpoint hostname, port, and complete username shown by the
   connection dialog. For Starter, the username includes the instance prefix
   (for example, `<instance-prefix>.root`); do not remove that prefix.

TiDB Cloud's current Starter plan documentation lists a default free allowance
for up to five MySQL-compatible Starter instances per organization, with
monthly quotas of 5 GiB row storage, 5 GiB columnar storage, and 50 million
Request Units per instance. When a quota is reached, new connections can be
denied and existing connections throttled. Review the current
[plan limits and pricing](https://docs.pingcap.com/tidbcloud/select-cluster-tier/#starter)
before deployment; quotas and terms can change.

## 2. Configure public endpoint firewall rules

TiDB Starter public endpoints use firewall rules. The console may create an
allow-all public rule by default; do not leave that rule enabled for the
application.

1. In TiDB Cloud, open the instance → **Settings** → **Networking**.
2. Remove the allow-all public rule.
3. In Render, open the web service → **Connect** → **Outbound** and copy the
   service's outbound IP ranges for its selected region.
4. Add those Render CIDR ranges to the TiDB Starter firewall and save.
   Render documents that outbound ranges are region-specific and shared by
   services in that region; use the ranges shown for the actual Render service.
5. If connecting from a local SQL client, temporarily add that client IP as a
   separate rule, then remove it when local access is no longer needed.

Do not substitute `0.0.0.0/0` for a Render allowlist. If the required Render
outbound ranges cannot be added or maintained under the chosen plan, stop and
select a networking arrangement that meets your access policy.

## 3. Create the application database and user

Connect as the TiDB-generated root user through the TiDB SQL Editor or a
verified-TLS MySQL client. Use a unique database-scoped application user rather
than putting the root password in Render.

Choose a database name such as `my_nursery`. The application database must
exist before startup. In the SQL Editor, replace `<INSTANCE_PREFIX>` and run:

```sql
CREATE DATABASE IF NOT EXISTS my_nursery;
CREATE USER '<INSTANCE_PREFIX>.anm_app' IDENTIFIED BY '<GENERATED_APP_PASSWORD>';
GRANT ALL PRIVILEGES ON `my_nursery`.* TO '<INSTANCE_PREFIX>.anm_app';
SHOW GRANTS FOR '<INSTANCE_PREFIX>.anm_app';
```

Generate a password using a secure random generator and substitute it in the
`CREATE USER` statement. Use an alphanumeric/base64url value to avoid SQL quote
escaping. The SQL statement contains the password; do not share screenshots or
query history that expose it. The grant is scoped to the application database,
not global privileges.

The app initializes its schema and runs migrations after it connects. Test this
against an empty staging database first. For an existing nursery database,
backup/export and import it into a separate staging database, then compare data
before considering a production migration.

The schema uses `VARCHAR` for bounded labels, dates, and codes. Unbounded notes,
descriptions, and other free-form fields remain `TEXT` without literal defaults,
which TiDB does not accept for these types. The application supplies empty
values when creating its default settings, categories, and update-history rows.
Manual SQL inserts into those `NOT NULL` `TEXT` columns must also supply a value.

## 4. Map TiDB values to application variables

Open TiDB **Connect** and copy the values shown for the selected Starter
instance/branch. Use:

| Render variable | TiDB value |
|---|---|
| `DB_HOST` | Hostname only from the TiDB connection dialog; omit `https://`, username, and port |
| `DB_PORT` | TiDB Starter MySQL port, normally `4000` |
| `DB_NAME` | The database created above, e.g. `my_nursery` |
| `DB_USER` | Complete prefixed username, e.g. `<INSTANCE_PREFIX>.anm_app` |
| `DB_PASSWORD` | Password assigned to that application user |
| `DB_SSL` | `true` |
| `DB_SSL_CA` | Leave unset initially; only set the CA PEM if TLS verification fails because the CA is not in the Node trust store |
| `DB_CONNECTION_LIMIT` | `5` as set by the Render blueprint |

Do not use the example prefix literally. TiDB generates a unique prefix for
each Starter instance; use the exact prefix shown by its connection dialog.
The Render manifest now sets `DB_PORT=4000`. If the selected provider or
connection dialog shows a different port, use the provider's displayed value.

### Exact Render environment values after TiDB creation

In Render → service → **Environment**, set:

```text
NODE_ENV=production
DB_HOST=<TiDB connection-dialog hostname>
DB_PORT=4000
DB_NAME=my_nursery
DB_USER=<instance-prefix>.anm_app
DB_PASSWORD=<password assigned to that app user>
DB_SSL=true
DB_CONNECTION_LIMIT=5
SESSION_SECRET=<unique random secret, at least 32 characters>
NURSERY_DESKTOP_MODE=false
NURSERY_LICENSE_REQUIRED=false
```

Set `CORS_ORIGINS` to the exact Cloudflare Pages HTTPS origin only if the
frontend is hosted separately. Leave it empty when Render serves the frontend
and API on the same origin. On a new, empty application database, also set
`SUPER_ADMIN_USERNAME`, `SUPER_ADMIN_PASSWORD` (at least 12 characters),
`SUPER_ADMIN_NAME`, and `SUPER_ADMIN_EMAIL` for the one-time bootstrap. Do not
overwrite an existing Super Admin account. Render supplies `PORT`; do not set a
fixed port.

Generate `SESSION_SECRET` locally and store the output directly in Render:

```sh
node -p "require('node:crypto').randomBytes(48).toString('hex')"
```

Use unique passwords for TiDB, the bootstrap Super Admin, and each environment.
Never put those values in `render.yaml`, a committed `.env` file, or this guide.

## 5. TLS settings

TiDB Cloud Starter public connections require TLS. The application config uses
MySQL TLS with certificate verification enabled. Set `DB_SSL=true`; do not set
it to `false`.

TiDB documents that Starter certificates chain to a public CA and that many
clients can use the system trust store. The app's `DB_SSL_CA` option accepts
PEM certificate content, not a local file path; if needed, store the PEM value
in Render as a secret and preserve newlines (or use escaped `\n` sequences).
Do not disable certificate validation to work around a TLS error.

## 6. Verify connection before and after Render deployment

### TiDB SQL Editor

Run read-only checks:

```sql
SELECT 1 AS connectivity_ok;
SELECT VERSION() AS server_version, DATABASE() AS selected_database, CURRENT_USER() AS connected_user;
SHOW DATABASES;
SHOW TABLES FROM my_nursery;
SELECT COUNT(*) AS app_table_count
FROM information_schema.tables
WHERE table_schema = 'my_nursery';
```

Before application startup, an empty table list is expected. These queries
prove SQL connectivity, not TLS by themselves.

### MySQL command-line TLS check

Using a MySQL client, connect with the TiDB connection-dialog values and require
certificate/hostname verification. The password should be prompted, not placed
on the command line:

```sh
mysql --host=<DB_HOST> --port=4000 --user='<INSTANCE_PREFIX>.anm_app' \
  --database=my_nursery --ssl-mode=VERIFY_IDENTITY --password
```

If the client needs a CA file, download/use the CA documented by TiDB Cloud and
add `--ssl-ca=<path-to-CA.pem>`. TiDB Starter supports TLS 1.2 and 1.3. After
connecting, run the read-only SQL checks above. A successful verified-TLS
client connection validates the endpoint independently of the application.

### Render application connection check

1. Confirm all database variables are saved in Render and the TiDB firewall
   includes the Render service's outbound ranges.
2. Deploy using the repository's build/start commands.
3. Confirm the listener binds first, then wait for startup logs to show DB
   verification and initialization/migrations.
4. While initialization runs, `/health` may return HTTP 503 with
   `"status":"starting"`. Wait for HTTP 200 with `"status":"ok"` before login.
5. If startup fails, check the exact host, port `4000`, prefixed user, password,
   database existence, firewall rules, and TLS/CA error. Do not paste secrets
   into logs or support messages.

## 7. Compatibility and rollout boundary

TiDB Cloud Starter supports direct MySQL-protocol connections, so the app's
`mysql2` driver and TLS configuration are appropriate at the protocol level.
TiDB is not identical to MySQL. Its compatibility documentation lists
unsupported or differing MySQL features; Starter also has service-specific
limits. The application's complete schema initialization, migrations, and CRUD
have not been executed against a TiDB instance in this workspace.

Use a staging TiDB database to run the full app startup/migrations and
representative nursery workflows before production. Also test a connection
after an idle period: Starter may terminate long-lived connections during
maintenance. TiDB documents a 400 concurrent-connection limit for a Starter
instance and a 340-second public-endpoint idle timeout on AWS. Monitor
connection and quota usage; the Render pool is set to five connections.

## Official references

- [Create a TiDB Cloud Starter instance](https://docs.pingcap.com/tidbcloud/create-tidb-cluster-serverless/)
- [TiDB Cloud Starter plan and free quota](https://docs.pingcap.com/tidbcloud/select-cluster-tier/#starter)
- [Connect via TiDB Starter public endpoint](https://docs.pingcap.com/tidbcloud/connect-via-standard-connection-serverless/)
- [TiDB Starter TLS requirements](https://docs.pingcap.com/tidbcloud/secure-connections-to-serverless-clusters/)
- [TiDB Starter public-endpoint firewall rules](https://docs.pingcap.com/tidbcloud/configure-serverless-firewall-rules-for-public-endpoints/)
- [TiDB/MySQL compatibility](https://docs.pingcap.com/tidbcloud/mysql-compatibility/)
- [TiDB Starter limitations and quotas](https://docs.pingcap.com/tidbcloud/serverless-limitations/)
- [Render outbound IP ranges](https://render.com/docs/outbound-ip-addresses)
