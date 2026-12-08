import crypto from 'node:crypto';
import { getDb, runInTransaction, type DatabaseConnection } from './db.ts';
import { createVerifiedBackup } from './backup.ts';

export interface MigrationDef {
  version: number;
  name: string;
  up: (db: DatabaseConnection) => Promise<void>;
}

async function hasColumn(table: string, column: string): Promise<boolean> {
  const result = await getDb()
    .prepare(
      `SELECT 1 FROM information_schema.columns
       WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ? LIMIT 1`
    )
    .get(table, column);
  return Boolean(result);
}

const TENANT_TABLES = [
  'users',
  'nursery_settings',
  'categories',
  'products',
  'suppliers',
  'purchases',
  'inventory_batches',
  'purchase_items',
  'purchase_payments',
  'purchase_returns',
  'stock_transactions',
  'stock_adjustments',
  'production_batches',
  'production_inputs',
  'batch_activities',
  'labour',
  'labour_entries',
  'labour_payments',
  'expense_categories',
  'expenses',
  'farmers',
  'sales',
  'sale_items',
  'payments',
  'sales_returns',
  'farmer_crops',
  'reminders',
  'follow_up_logs',
  'notifications',
  'audit_logs',
  'backups',
] as const;

const TENANT_UNIQUE_KEYS: Array<{ table: string; columns: string[]; name: string }> = [
  { table: 'nursery_settings', columns: [], name: 'uq_nursery_settings_nursery' },
  { table: 'categories', columns: ['name', 'product_type'], name: 'uq_categories_nursery_name_type' },
  { table: 'products', columns: ['product_code'], name: 'uq_products_nursery_code' },
  { table: 'suppliers', columns: ['supplier_code'], name: 'uq_suppliers_nursery_code' },
  { table: 'purchases', columns: ['purchase_number'], name: 'uq_purchases_nursery_number' },
  { table: 'inventory_batches', columns: ['batch_code'], name: 'uq_inventory_batches_nursery_code' },
  { table: 'purchase_payments', columns: ['payment_number'], name: 'uq_purchase_payments_nursery_number' },
  { table: 'purchase_returns', columns: ['return_number'], name: 'uq_purchase_returns_nursery_number' },
  { table: 'stock_transactions', columns: ['tx_code'], name: 'uq_stock_transactions_nursery_code' },
  { table: 'stock_adjustments', columns: ['adjustment_code'], name: 'uq_stock_adjustments_nursery_code' },
  { table: 'production_batches', columns: ['batch_code'], name: 'uq_production_batches_nursery_code' },
  { table: 'labour', columns: ['labour_code'], name: 'uq_labour_nursery_code' },
  { table: 'labour_entries', columns: ['entry_code'], name: 'uq_labour_entries_nursery_code' },
  { table: 'labour_payments', columns: ['payment_code'], name: 'uq_labour_payments_nursery_code' },
  { table: 'expense_categories', columns: ['name'], name: 'uq_expense_categories_nursery_name' },
  { table: 'expenses', columns: ['expense_code'], name: 'uq_expenses_nursery_code' },
  { table: 'farmers', columns: ['farmer_code'], name: 'uq_farmers_nursery_code' },
  { table: 'farmers', columns: ['mobile'], name: 'uq_farmers_nursery_mobile' },
  { table: 'sales', columns: ['invoice_number'], name: 'uq_sales_nursery_invoice' },
  { table: 'payments', columns: ['payment_code'], name: 'uq_payments_nursery_code' },
  { table: 'sales_returns', columns: ['return_number'], name: 'uq_sales_returns_nursery_number' },
  { table: 'farmer_crops', columns: ['crop_code'], name: 'uq_farmer_crops_nursery_code' },
  { table: 'notifications', columns: ['notif_key'], name: 'uq_notifications_nursery_key' },
];

const TENANT_QUERY_INDEXES: Array<{ table: string; name: string; columns: string }> = [
  { table: 'users', name: 'idx_users_nursery_role', columns: 'nursery_id, role' },
  { table: 'farmers', name: 'idx_farmers_nursery_location', columns: 'nursery_id, district(191), village(191)' },
  { table: 'sales', name: 'idx_sales_nursery_created', columns: 'nursery_id, created_at' },
  { table: 'sales', name: 'idx_sales_nursery_farmer', columns: 'nursery_id, farmer_id' },
  { table: 'sale_items', name: 'idx_sale_items_nursery_sale', columns: 'nursery_id, sale_id' },
];

async function ensureTenantUniqueKeys(db: DatabaseConnection): Promise<void> {
  for (const { table, columns, name } of TENANT_UNIQUE_KEYS) {
    const tenantColumns = ['nursery_id', ...columns];
    const expectedColumns = tenantColumns.join(',');
    const existing = await getDb()
      .prepare(
        `SELECT index_name, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns_in_index
         FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = ? AND non_unique = 0 AND index_name <> 'PRIMARY'
         GROUP BY index_name`
      )
      .all<{ index_name: string; columns_in_index: string }>(table);
    if (existing.some((index) => index.columns_in_index === expectedColumns)) continue;

    const oldColumns = columns.join(',');
    for (const index of existing.filter((candidate) => candidate.columns_in_index === oldColumns)) {
      await db.exec(`ALTER TABLE ${table} DROP INDEX \`${index.index_name}\``);
    }
    await db.exec(`CREATE UNIQUE INDEX ${name} ON ${table} (${tenantColumns.join(', ')})`);
  }
}

async function ensureTenantQueryIndexes(db: DatabaseConnection): Promise<void> {
  for (const { table, name, columns } of TENANT_QUERY_INDEXES) {
    const index = await getDb()
      .prepare(
        `SELECT 1 FROM information_schema.statistics
         WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? LIMIT 1`
      )
      .get(table, name);
    if (!index) await db.exec(`CREATE INDEX ${name} ON ${table} (${columns})`);
  }
}

async function hasForeignKey(table: string, constraint: string): Promise<boolean> {
  const result = await getDb()
    .prepare(
      `SELECT 1 FROM information_schema.table_constraints
       WHERE table_schema = DATABASE() AND table_name = ? AND constraint_name = ? AND constraint_type = 'FOREIGN KEY' LIMIT 1`
    )
    .get(table, constraint);
  return Boolean(result);
}

const MIGRATIONS: MigrationDef[] = [
  {
    version: 1,
    name: 'baseline_core_erp_schema',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS installation_meta (
          meta_key VARCHAR(255) PRIMARY KEY,
          meta_value TEXT NOT NULL,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);
      await db.prepare(
        `INSERT IGNORE INTO installation_meta (meta_key, meta_value) VALUES ('db_created_at', CURRENT_TIMESTAMP)`
      ).run();
    },
  },
  {
    version: 2,
    name: 'backup_metadata_and_update_history',
    up: async (db) => {
      const backupColumns = [
        ['backup_type', `VARCHAR(32) NOT NULL DEFAULT 'MANUAL'`],
        ['sha256', `VARCHAR(64) NOT NULL DEFAULT ''`],
        ['verified', 'TINYINT(1) NOT NULL DEFAULT 0'],
      ] as const;
      for (const [column, definition] of backupColumns) {
        if (!(await hasColumn('backups', column))) {
          await db.exec(`ALTER TABLE backups ADD COLUMN ${column} ${definition}`);
        }
      }
      if (!(await hasColumn('backups', 'notes'))) {
        await db.exec('ALTER TABLE backups ADD COLUMN notes TEXT NULL');
      }
      await db.exec("UPDATE backups SET notes = '' WHERE notes IS NULL");
      await db.exec('ALTER TABLE backups MODIFY COLUMN notes TEXT NOT NULL');

      await db.exec(`
        CREATE TABLE IF NOT EXISTS update_history (
          id INT PRIMARY KEY AUTO_INCREMENT,
          from_version VARCHAR(255) NOT NULL,
          to_version VARCHAR(255) NOT NULL,
          status VARCHAR(32) NOT NULL,
          release_notes TEXT NOT NULL,
          package_sha256 VARCHAR(64) NOT NULL DEFAULT '',
          package_path TEXT NOT NULL,
          backup_filename VARCHAR(255) NOT NULL DEFAULT '',
          error_message TEXT NOT NULL,
          started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          completed_at DATETIME NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);
      const index = await getDb()
        .prepare(
          `SELECT 1 FROM information_schema.statistics
           WHERE table_schema = DATABASE() AND table_name = 'update_history'
             AND index_name = 'idx_update_history_started' LIMIT 1`
        )
        .get();
      if (!index) {
        await db.exec('CREATE INDEX idx_update_history_started ON update_history(started_at DESC)');
      }
    },
  },
  {
    version: 3,
    name: 'multi_tenant_nursery_isolation',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS nurseries (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_name VARCHAR(255) NOT NULL,
          owner_name VARCHAR(255) NOT NULL,
          phone VARCHAR(64) NOT NULL DEFAULT '',
          email VARCHAR(255) NOT NULL DEFAULT '',
          village VARCHAR(255) NOT NULL DEFAULT '',
          district VARCHAR(255) NOT NULL DEFAULT '',
          state VARCHAR(255) NOT NULL DEFAULT 'Maharashtra',
          status VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_nurseries_status (status),
          KEY idx_nurseries_district_village (district, village)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      if (!(await hasColumn('users', 'email'))) {
        await db.exec(`ALTER TABLE users ADD COLUMN email VARCHAR(255) NULL`);
      }
      await db.prepare(`UPDATE users SET email = NULL WHERE email = ''`).run();
      const emailIndex = await getDb()
        .prepare(
          `SELECT 1 FROM information_schema.statistics
           WHERE table_schema = DATABASE() AND table_name = 'users'
             AND index_name = 'uq_users_email' AND non_unique = 0 LIMIT 1`
        )
        .get();
      if (!emailIndex) {
        await db.exec('CREATE UNIQUE INDEX uq_users_email ON users (email)');
      }
      for (const table of TENANT_TABLES) {
        if (!(await hasColumn(table, 'nursery_id'))) {
          await db.exec(`ALTER TABLE ${table} ADD COLUMN nursery_id INT NULL`);
        }
      }

      const needsLegacyTenant = await Promise.all(
        TENANT_TABLES.map(async (table) => {
          const row = await db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE nursery_id IS NULL`).get<{ count: number }>();
          return Number(row?.count ?? 0) > 0;
        })
      );
      if (needsLegacyTenant.some(Boolean)) {
        const existingNursery = await db.prepare('SELECT id FROM nurseries ORDER BY id LIMIT 1').get<{ id: number }>();
        let legacyNurseryId = existingNursery?.id;
        if (!legacyNurseryId) {
          const settings = await db
            .prepare('SELECT nursery_name, owner_name, mobile, email, village, district, state FROM nursery_settings WHERE id = 1')
            .get<{
              nursery_name: string;
              owner_name: string;
              mobile: string;
              email: string;
              village: string;
              district: string;
              state: string;
            }>();
          const result = await db
            .prepare(
              `INSERT INTO nurseries (nursery_name, owner_name, phone, email, village, district, state)
               VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              settings?.nursery_name || 'My Nursery',
              settings?.owner_name || 'Nursery Owner',
              settings?.mobile || '',
              settings?.email || '',
              settings?.village || '',
              settings?.district || '',
              settings?.state || 'Maharashtra'
            );
          legacyNurseryId = Number(result.lastInsertRowid);
        }
        for (const table of TENANT_TABLES) {
          const userFilter = table === 'users' ? " AND role <> 'super_admin'" : '';
          await db
            .prepare(`UPDATE ${table} SET nursery_id = ? WHERE nursery_id IS NULL${userFilter}`)
            .run(legacyNurseryId);
        }
        await db.prepare(
          `UPDATE users SET role = CASE
             WHEN UPPER(role) IN ('OWNER','ADMIN','NURSERY_ADMIN') THEN 'nursery_admin'
             WHEN UPPER(role) IN ('STAFF','USER','NURSERY_USER') THEN 'nursery_user'
             ELSE role
           END
           WHERE nursery_id = ? AND role <> 'super_admin'`
        ).run(legacyNurseryId);
      }

      await db.prepare(
        `UPDATE users SET role = CASE
           WHEN UPPER(role) IN ('OWNER','ADMIN','NURSERY_ADMIN') THEN 'nursery_admin'
           WHEN UPPER(role) IN ('STAFF','USER','NURSERY_USER') THEN 'nursery_user'
           ELSE role
         END
         WHERE role <> 'super_admin' AND UPPER(role) IN ('OWNER','ADMIN','NURSERY_ADMIN','STAFF','USER','NURSERY_USER')`
      ).run();
      await db.exec(`ALTER TABLE users MODIFY role VARCHAR(32) NOT NULL DEFAULT 'nursery_user'`);

      const nullableTables = new Set(['users', 'audit_logs', 'backups']);
      for (const table of TENANT_TABLES) {
        if (!nullableTables.has(table)) {
          await db.exec(`ALTER TABLE ${table} MODIFY nursery_id INT NOT NULL`);
        }
        const indexName = `idx_${table}_nursery_id`;
        const index = await db
          .prepare(
            `SELECT 1 FROM information_schema.statistics
             WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? LIMIT 1`
          )
          .get(table, indexName);
        if (!index) {
          await db.exec(`CREATE INDEX ${indexName} ON ${table} (nursery_id)`);
        }
        const constraintName = `fk_${table}_nursery`;
        if (!(await hasForeignKey(table, constraintName))) {
          await db.exec(
            `ALTER TABLE ${table} ADD CONSTRAINT ${constraintName} FOREIGN KEY (nursery_id) REFERENCES nurseries(id)`
          );
        }
      }
      await ensureTenantQueryIndexes(db);
      await ensureTenantUniqueKeys(db);
    },
  },
];

function migrationChecksum(migration: MigrationDef): string {
  return crypto
    .createHash('sha256')
    .update(`${migration.version}:${migration.name}:${migration.up.toString()}`)
    .digest('hex')
    .slice(0, 16);
}

export async function runDatabaseMigrations(): Promise<{
  currentVersion: number;
  appliedNow: number[];
  preMigrationBackup: string | null;
}> {
  const db = getDb();
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INT PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      checksum VARCHAR(16) NOT NULL,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);

  const appliedRows = await db
    .prepare('SELECT version FROM schema_migrations ORDER BY version ASC')
    .all<{ version: number }>();
  const appliedSet = new Set(appliedRows.map((row) => Number(row.version)));
  const pending = MIGRATIONS.filter((migration) => !appliedSet.has(migration.version)).sort(
    (a, b) => a.version - b.version
  );
  if (pending.length === 0) {
    const maxVersion = appliedRows.length > 0 ? Math.max(...appliedRows.map((row) => Number(row.version))) : 0;
    return { currentVersion: maxVersion, appliedNow: [], preMigrationBackup: null };
  }

  let preMigrationBackup: string | null = null;
  if (appliedSet.size > 0) {
    const snapshot = await createVerifiedBackup({
      backupType: 'PRE_MIGRATION',
      userId: null,
      notes: `Automatic backup before applying migrations: ${pending.map((migration) => `v${migration.version}`).join(', ')}`,
      recordInDb: false,
    });
    preMigrationBackup = snapshot.filename;
  }

  const appliedNow: number[] = [];
  for (const migration of pending) {
    await runInTransaction(async (txDb) => {
      await migration.up(txDb);
      await txDb
        .prepare('INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)')
        .run(migration.version, migration.name, migrationChecksum(migration));
    });
    appliedNow.push(migration.version);
  }

  const finalRow = await db
    .prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations')
    .get<{ v: number }>();
  return {
    currentVersion: Number(finalRow?.v ?? 0),
    appliedNow,
    preMigrationBackup,
  };
}

export async function getSchemaMigrationStatus(): Promise<{
  currentVersion: number;
  latestVersion: number;
  history: Array<{ version: number; name: string; checksum: string; applied_at: string }>;
}> {
  const history = await getDb()
    .prepare('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version DESC')
    .all<{ version: number; name: string; checksum: string; applied_at: string }>();
  const currentVersion = history.length > 0 ? Number(history[0].version) : 0;
  return { currentVersion, latestVersion: MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0, history };
}
