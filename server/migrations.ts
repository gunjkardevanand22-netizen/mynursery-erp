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

async function hasTable(table: string): Promise<boolean> {
  const result = await getDb()
    .prepare(
      `SELECT 1 FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_name = ? LIMIT 1`
    )
    .get(table);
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
        `SELECT index_name AS index_name,
           GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns_in_index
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

async function hasConstraint(table: string, constraint: string, type: 'CHECK' | 'FOREIGN KEY'): Promise<boolean> {
  const result = await getDb()
    .prepare(
      `SELECT 1 FROM information_schema.table_constraints
       WHERE table_schema = DATABASE() AND table_name = ? AND constraint_name = ?
         AND constraint_type = ? LIMIT 1`
    )
    .get(table, constraint, type);
  return Boolean(result);
}

async function ensureUniqueIndex(
  db: DatabaseConnection,
  table: string,
  name: string,
  columns: string[]
): Promise<void> {
  const indexes = await getDb()
    .prepare(
      `SELECT index_name AS index_name,
         GROUP_CONCAT(column_name ORDER BY seq_in_index) AS columns_in_index
       FROM information_schema.statistics
       WHERE table_schema = DATABASE() AND table_name = ? AND non_unique = 0 AND index_name <> 'PRIMARY'
       GROUP BY index_name`
    )
    .all<{ index_name: string; columns_in_index: string }>(table);
  if (indexes.some((index) => index.columns_in_index === columns.join(','))) return;
  await db.exec(`CREATE UNIQUE INDEX ${name} ON ${table} (${columns.join(', ')})`);
}

async function addCheckConstraint(
  db: DatabaseConnection,
  table: string,
  name: string,
  expression: string
): Promise<void> {
  if (!(await hasConstraint(table, name, 'CHECK'))) {
    await db.exec(`ALTER TABLE ${table} ADD CONSTRAINT ${name} CHECK (${expression})`);
  }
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
  {
    version: 4,
    name: 'commercial_units_and_advance_bookings',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS units (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          code VARCHAR(64) NOT NULL,
          name VARCHAR(128) NOT NULL,
          abbreviation VARCHAR(32) NOT NULL,
          dimension VARCHAR(32) NOT NULL DEFAULT 'COUNT',
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_units_nursery_code (nursery_id, code),
          KEY idx_units_nursery_active (nursery_id, is_active),
          CONSTRAINT fk_units_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS unit_conversions (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          from_unit_id INT NOT NULL,
          to_unit_id INT NOT NULL,
          factor DOUBLE NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_unit_conversion (nursery_id, from_unit_id, to_unit_id),
          CONSTRAINT fk_unit_conversions_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_unit_conversions_from FOREIGN KEY (from_unit_id) REFERENCES units(id),
          CONSTRAINT fk_unit_conversions_to FOREIGN KEY (to_unit_id) REFERENCES units(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS tray_capacity_mappings (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          tray_product_id INT NOT NULL,
          plant_product_id INT NOT NULL,
          capacity DOUBLE NOT NULL,
          notes TEXT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_tray_capacity (nursery_id, tray_product_id, plant_product_id),
          CONSTRAINT fk_tray_capacity_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_tray_capacity_tray FOREIGN KEY (tray_product_id) REFERENCES products(id),
          CONSTRAINT fk_tray_capacity_plant FOREIGN KEY (plant_product_id) REFERENCES products(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS bookings (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          booking_number VARCHAR(64) NOT NULL,
          farmer_id INT NOT NULL,
          booking_date VARCHAR(10) NOT NULL,
          expected_delivery_date VARCHAR(10) NOT NULL DEFAULT '',
          status VARCHAR(32) NOT NULL DEFAULT 'CONFIRMED',
          subtotal DOUBLE NOT NULL DEFAULT 0,
          discount_amount DOUBLE NOT NULL DEFAULT 0,
          tax_amount DOUBLE NOT NULL DEFAULT 0,
          total_amount DOUBLE NOT NULL DEFAULT 0,
          advance_amount DOUBLE NOT NULL DEFAULT 0,
          notes TEXT NOT NULL,
          created_by INT,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_bookings_nursery_number (nursery_id, booking_number),
          KEY idx_bookings_nursery_date_status (nursery_id, booking_date, status),
          CONSTRAINT fk_bookings_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_bookings_farmer FOREIGN KEY (farmer_id) REFERENCES farmers(id),
          CONSTRAINT fk_bookings_created_by FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS booking_items (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          booking_id INT NOT NULL,
          product_id INT NOT NULL,
          quantity DOUBLE NOT NULL,
          unit VARCHAR(64) NOT NULL,
          stock_quantity DOUBLE NOT NULL,
          delivered_quantity DOUBLE NOT NULL DEFAULT 0,
          delivered_stock_quantity DOUBLE NOT NULL DEFAULT 0,
          unit_price DOUBLE NOT NULL DEFAULT 0,
          discount DOUBLE NOT NULL DEFAULT 0,
          tax_percent DOUBLE NOT NULL DEFAULT 0,
          line_total DOUBLE NOT NULL DEFAULT 0,
          notes TEXT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_booking_items_booking (nursery_id, booking_id),
          CONSTRAINT fk_booking_items_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_booking_items_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
          CONSTRAINT fk_booking_items_product FOREIGN KEY (product_id) REFERENCES products(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS booking_item_allocations (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          booking_item_id INT NOT NULL,
          inventory_batch_id INT NOT NULL,
          quantity_reserved DOUBLE NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_booking_allocations_item (nursery_id, booking_item_id),
          CONSTRAINT fk_booking_allocations_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_booking_allocations_item FOREIGN KEY (booking_item_id) REFERENCES booking_items(id) ON DELETE CASCADE,
          CONSTRAINT fk_booking_allocations_batch FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS booking_payments (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          booking_id INT NOT NULL,
          payment_code VARCHAR(64) NOT NULL,
          payment_date VARCHAR(10) NOT NULL,
          amount DOUBLE NOT NULL,
          applied_amount DOUBLE NOT NULL DEFAULT 0,
          payment_mode VARCHAR(64) NOT NULL,
          reference_no VARCHAR(255) NOT NULL DEFAULT '',
          notes TEXT NOT NULL,
          created_by INT,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_booking_payments_code (nursery_id, payment_code),
          KEY idx_booking_payments_booking (nursery_id, booking_id),
          CONSTRAINT fk_booking_payments_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_booking_payments_booking FOREIGN KEY (booking_id) REFERENCES bookings(id) ON DELETE CASCADE,
          CONSTRAINT fk_booking_payments_created_by FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      for (const [table, column, definition] of [
        ['sales', 'booking_id', 'INT NULL'],
        ['sale_items', 'booking_item_id', 'INT NULL'],
        ['nursery_settings', 'upi_id', "VARCHAR(128) NOT NULL DEFAULT ''"],
        ['nursery_settings', 'upi_payee_name', "VARCHAR(255) NOT NULL DEFAULT ''"],
      ] as const) {
        if (!(await hasColumn(table, column))) {
          await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      }
      for (const [table, indexName, columns] of [
        ['sales', 'idx_sales_booking', 'nursery_id, booking_id'],
        ['sale_items', 'idx_sale_items_booking_item', 'nursery_id, booking_item_id'],
      ] as const) {
        const index = await getDb().prepare(
          `SELECT 1 FROM information_schema.statistics
           WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? LIMIT 1`
        ).get(table, indexName);
        if (!index) await db.exec(`CREATE INDEX ${indexName} ON ${table} (${columns})`);
      }

      const existingUnits = await db
        .prepare('SELECT DISTINCT nursery_id, unit FROM products WHERE unit <> ?')
        .all<{ nursery_id: number; unit: string }>('');
      for (const row of existingUnits) {
        const code = row.unit.trim().slice(0, 64);
        if (!code) continue;
        await db.prepare(
          `INSERT IGNORE INTO units (nursery_id, code, name, abbreviation, dimension)
           VALUES (?, ?, ?, ?, 'COUNT')`
        ).run(row.nursery_id, code, row.unit.trim().slice(0, 128), row.unit.trim().slice(0, 32));
      }
    },
  },
  {
    version: 5,
    name: 'nursery_task_management',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS tasks (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          title VARCHAR(255) NOT NULL,
          task_type VARCHAR(32) NOT NULL,
          custom_type VARCHAR(128) NOT NULL DEFAULT '',
          notes TEXT NOT NULL,
          assigned_to_user_id INT NULL,
          assigned_to_labour_id INT NULL,
          priority VARCHAR(16) NOT NULL DEFAULT 'MEDIUM',
          status VARCHAR(16) NOT NULL DEFAULT 'PENDING',
          due_date VARCHAR(10) NOT NULL,
          recurrence_rule VARCHAR(16) NOT NULL DEFAULT 'NONE',
          recurrence_end_date VARCHAR(10) NULL,
          parent_task_id INT NULL,
          created_by INT NOT NULL,
          completed_at DATETIME NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_tasks_nursery_due_status (nursery_id, due_date, status),
          KEY idx_tasks_assignee_status (nursery_id, assigned_to_user_id, status),
          KEY idx_tasks_labour_status (nursery_id, assigned_to_labour_id, status),
          CONSTRAINT fk_tasks_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_tasks_assigned_user FOREIGN KEY (assigned_to_user_id) REFERENCES users(id),
          CONSTRAINT fk_tasks_assigned_labour FOREIGN KEY (assigned_to_labour_id) REFERENCES labour(id),
          CONSTRAINT fk_tasks_parent FOREIGN KEY (parent_task_id) REFERENCES tasks(id) ON DELETE SET NULL,
          CONSTRAINT fk_tasks_created_by FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS task_comments (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          task_id INT NOT NULL,
          user_id INT NOT NULL,
          comment TEXT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_task_comments_task (nursery_id, task_id, id),
          CONSTRAINT fk_task_comments_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_task_comments_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
          CONSTRAINT fk_task_comments_user FOREIGN KEY (user_id) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS task_activity (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          task_id INT NOT NULL,
          actor_user_id INT NOT NULL,
          event_type VARCHAR(32) NOT NULL,
          details VARCHAR(2048) NOT NULL DEFAULT '',
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_task_activity_task (nursery_id, task_id, id),
          CONSTRAINT fk_task_activity_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_task_activity_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
          CONSTRAINT fk_task_activity_actor FOREIGN KEY (actor_user_id) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS task_attachments (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          task_id INT NOT NULL,
          file_name VARCHAR(255) NOT NULL,
          mime_type VARCHAR(64) NOT NULL,
          file_size INT NOT NULL,
          image_data MEDIUMBLOB NOT NULL,
          uploaded_by INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_task_attachments_task (nursery_id, task_id),
          CONSTRAINT fk_task_attachments_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_task_attachments_task FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
          CONSTRAINT fk_task_attachments_user FOREIGN KEY (uploaded_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);
    },
  },
  {
    version: 6,
    name: 'attendance_payroll_biometric_imports',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS biometric_devices (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          device_name VARCHAR(128) NOT NULL,
          provider VARCHAR(16) NOT NULL DEFAULT 'CSV',
          device_identifier VARCHAR(128) NOT NULL DEFAULT '',
          location VARCHAR(255) NOT NULL DEFAULT '',
          status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
          created_by INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_biometric_device_identifier (nursery_id, device_identifier),
          KEY idx_biometric_devices_nursery_status (nursery_id, status),
          CONSTRAINT fk_biometric_devices_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_biometric_devices_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS biometric_device_mappings (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          device_id INT NOT NULL,
          external_worker_id VARCHAR(128) NOT NULL,
          worker_type VARCHAR(16) NOT NULL,
          staff_user_id INT NULL,
          labour_id INT NULL,
          created_by INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_biometric_device_worker (nursery_id, device_id, external_worker_id),
          KEY idx_biometric_mapping_staff (nursery_id, staff_user_id),
          KEY idx_biometric_mapping_labour (nursery_id, labour_id),
          CONSTRAINT fk_biometric_mapping_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_biometric_mapping_device FOREIGN KEY (device_id) REFERENCES biometric_devices(id),
          CONSTRAINT fk_biometric_mapping_staff FOREIGN KEY (staff_user_id) REFERENCES users(id),
          CONSTRAINT fk_biometric_mapping_labour FOREIGN KEY (labour_id) REFERENCES labour(id),
          CONSTRAINT fk_biometric_mapping_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS attendance_imports (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          device_id INT NULL,
          source_filename VARCHAR(255) NOT NULL DEFAULT '',
          rows_total INT NOT NULL DEFAULT 0,
          imported_rows INT NOT NULL DEFAULT 0,
          skipped_rows INT NOT NULL DEFAULT 0,
          status VARCHAR(16) NOT NULL DEFAULT 'COMPLETED',
          imported_by INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_attendance_imports_nursery_created (nursery_id, created_at),
          CONSTRAINT fk_attendance_imports_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_attendance_imports_device FOREIGN KEY (device_id) REFERENCES biometric_devices(id),
          CONSTRAINT fk_attendance_imports_user FOREIGN KEY (imported_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS attendance_sync_logs (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          device_id INT NULL,
          import_id INT NULL,
          direction VARCHAR(16) NOT NULL DEFAULT 'IMPORT',
          status VARCHAR(16) NOT NULL,
          processed_count INT NOT NULL DEFAULT 0,
          error_summary TEXT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_attendance_sync_nursery_created (nursery_id, created_at),
          CONSTRAINT fk_attendance_sync_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_attendance_sync_device FOREIGN KEY (device_id) REFERENCES biometric_devices(id),
          CONSTRAINT fk_attendance_sync_import FOREIGN KEY (import_id) REFERENCES attendance_imports(id) ON DELETE SET NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS salary_profiles (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          worker_type VARCHAR(16) NOT NULL,
          staff_user_id INT NULL,
          labour_id INT NULL,
          salary_basis VARCHAR(16) NOT NULL,
          rate_amount DOUBLE NOT NULL DEFAULT 0,
          hourly_rate DOUBLE NOT NULL DEFAULT 0,
          working_days_per_month INT NOT NULL DEFAULT 26,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_salary_profile_staff (nursery_id, staff_user_id),
          UNIQUE KEY uq_salary_profile_labour (nursery_id, labour_id),
          KEY idx_salary_profiles_nursery_type (nursery_id, worker_type),
          CONSTRAINT fk_salary_profiles_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_salary_profiles_staff FOREIGN KEY (staff_user_id) REFERENCES users(id),
          CONSTRAINT fk_salary_profiles_labour FOREIGN KEY (labour_id) REFERENCES labour(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS attendance_logs (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          worker_type VARCHAR(16) NOT NULL,
          staff_user_id INT NULL,
          labour_id INT NULL,
          attendance_date VARCHAR(10) NOT NULL,
          status VARCHAR(16) NOT NULL,
          check_in DATETIME NULL,
          check_out DATETIME NULL,
          overtime_hours DOUBLE NOT NULL DEFAULT 0,
          source VARCHAR(16) NOT NULL DEFAULT 'MANUAL',
          device_id INT NULL,
          external_ref VARCHAR(128) NOT NULL DEFAULT '',
          notes TEXT NOT NULL,
          created_by INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_attendance_staff_day (nursery_id, staff_user_id, attendance_date),
          UNIQUE KEY uq_attendance_labour_day (nursery_id, labour_id, attendance_date),
          KEY idx_attendance_nursery_date (nursery_id, attendance_date, worker_type),
          CONSTRAINT fk_attendance_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_attendance_staff FOREIGN KEY (staff_user_id) REFERENCES users(id),
          CONSTRAINT fk_attendance_labour FOREIGN KEY (labour_id) REFERENCES labour(id),
          CONSTRAINT fk_attendance_device FOREIGN KEY (device_id) REFERENCES biometric_devices(id),
          CONSTRAINT fk_attendance_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS attendance_summary (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          worker_type VARCHAR(16) NOT NULL,
          staff_user_id INT NULL,
          labour_id INT NULL,
          period_month VARCHAR(7) NOT NULL,
          present_days DOUBLE NOT NULL DEFAULT 0,
          half_days DOUBLE NOT NULL DEFAULT 0,
          leave_days DOUBLE NOT NULL DEFAULT 0,
          absent_days DOUBLE NOT NULL DEFAULT 0,
          payable_days DOUBLE NOT NULL DEFAULT 0,
          overtime_hours DOUBLE NOT NULL DEFAULT 0,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_attendance_summary_staff (nursery_id, staff_user_id, period_month),
          UNIQUE KEY uq_attendance_summary_labour (nursery_id, labour_id, period_month),
          CONSTRAINT fk_attendance_summary_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_attendance_summary_staff FOREIGN KEY (staff_user_id) REFERENCES users(id),
          CONSTRAINT fk_attendance_summary_labour FOREIGN KEY (labour_id) REFERENCES labour(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS salary_records (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          worker_type VARCHAR(16) NOT NULL,
          staff_user_id INT NULL,
          labour_id INT NULL,
          period_month VARCHAR(7) NOT NULL,
          base_amount DOUBLE NOT NULL DEFAULT 0,
          payable_days DOUBLE NOT NULL DEFAULT 0,
          absent_days DOUBLE NOT NULL DEFAULT 0,
          overtime_hours DOUBLE NOT NULL DEFAULT 0,
          overtime_amount DOUBLE NOT NULL DEFAULT 0,
          bonus_amount DOUBLE NOT NULL DEFAULT 0,
          deduction_amount DOUBLE NOT NULL DEFAULT 0,
          advance_amount DOUBLE NOT NULL DEFAULT 0,
          gross_amount DOUBLE NOT NULL DEFAULT 0,
          net_amount DOUBLE NOT NULL DEFAULT 0,
          status VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
          created_by INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_salary_record_staff_month (nursery_id, staff_user_id, period_month),
          UNIQUE KEY uq_salary_record_labour_month (nursery_id, labour_id, period_month),
          KEY idx_salary_records_nursery_month_status (nursery_id, period_month, status),
          CONSTRAINT fk_salary_records_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_salary_records_staff FOREIGN KEY (staff_user_id) REFERENCES users(id),
          CONSTRAINT fk_salary_records_labour FOREIGN KEY (labour_id) REFERENCES labour(id),
          CONSTRAINT fk_salary_records_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS salary_payments (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          salary_record_id INT NOT NULL,
          payment_date VARCHAR(10) NOT NULL,
          amount DOUBLE NOT NULL,
          payment_mode VARCHAR(32) NOT NULL,
          reference_no VARCHAR(128) NOT NULL DEFAULT '',
          notes VARCHAR(512) NOT NULL DEFAULT '',
          created_by INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_salary_payments_record (nursery_id, salary_record_id, id),
          CONSTRAINT fk_salary_payments_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_salary_payments_record FOREIGN KEY (salary_record_id) REFERENCES salary_records(id),
          CONSTRAINT fk_salary_payments_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);
    },
  },
  {
    version: 7,
    name: 'retired_legacy_message_queue',
    up: async () => undefined,
  },
  {
    version: 8,
    name: 'booking_refunds_and_delivery_history',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS booking_deliveries (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          booking_id INT NOT NULL,
          sale_id INT NOT NULL,
          delivery_number VARCHAR(64) NOT NULL,
          delivery_date VARCHAR(10) NOT NULL,
          created_by INT,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_booking_delivery_number (nursery_id, delivery_number),
          UNIQUE KEY uq_booking_delivery_sale (nursery_id, sale_id),
          KEY idx_booking_deliveries_booking (nursery_id, booking_id, delivery_date),
          CONSTRAINT fk_booking_deliveries_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_booking_deliveries_booking FOREIGN KEY (booking_id) REFERENCES bookings(id),
          CONSTRAINT fk_booking_deliveries_sale FOREIGN KEY (sale_id) REFERENCES sales(id),
          CONSTRAINT fk_booking_deliveries_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS booking_refunds (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          booking_id INT NOT NULL,
          booking_payment_id INT NOT NULL,
          refund_number VARCHAR(64) NOT NULL,
          refund_date VARCHAR(10) NOT NULL,
          amount DOUBLE NOT NULL,
          payment_mode VARCHAR(64) NOT NULL,
          reference_no VARCHAR(255) NOT NULL DEFAULT '',
          notes VARCHAR(512) NOT NULL DEFAULT '',
          created_by INT,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_booking_refund_number (nursery_id, refund_number),
          KEY idx_booking_refunds_payment (nursery_id, booking_payment_id),
          KEY idx_booking_refunds_booking (nursery_id, booking_id, refund_date),
          CONSTRAINT fk_booking_refunds_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_booking_refunds_booking FOREIGN KEY (booking_id) REFERENCES bookings(id),
          CONSTRAINT fk_booking_refunds_payment FOREIGN KEY (booking_payment_id) REFERENCES booking_payments(id),
          CONSTRAINT fk_booking_refunds_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);
    },
  },
  {
    version: 9,
    name: 'invoice_vehicle_details',
    up: async (db) => {
      if (!(await hasColumn('sales', 'vehicle_number'))) {
        await db.exec("ALTER TABLE sales ADD COLUMN vehicle_number VARCHAR(64) NOT NULL DEFAULT '' AFTER payment_status");
      }
    },
  },
  {
    version: 10,
    name: 'purchase_and_sale_unit_entries',
    up: async (db) => {
      for (const [table, column, definition] of [
        ['purchase_items', 'entered_qty_ordered', 'DOUBLE NOT NULL DEFAULT 0'],
        ['purchase_items', 'entered_qty_received', 'DOUBLE NOT NULL DEFAULT 0'],
        ['purchase_items', 'entered_qty_accepted', 'DOUBLE NOT NULL DEFAULT 0'],
        ['purchase_items', 'entered_qty_rejected', 'DOUBLE NOT NULL DEFAULT 0'],
        ['purchase_items', 'entered_qty_damaged', 'DOUBLE NOT NULL DEFAULT 0'],
        ['purchase_items', 'entered_unit', "VARCHAR(64) NOT NULL DEFAULT ''"],
        ['purchase_items', 'unit_factor', 'DOUBLE NOT NULL DEFAULT 1'],
        ['sale_items', 'entered_quantity', 'DOUBLE NOT NULL DEFAULT 0'],
        ['sale_items', 'entered_unit', "VARCHAR(64) NOT NULL DEFAULT ''"],
      ] as const) {
        if (!(await hasColumn(table, column))) {
          await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      }
      await db.exec(`
        UPDATE sale_items
        SET entered_quantity = quantity, entered_unit = LEFT(unit, 64)
        WHERE entered_quantity = 0 AND quantity <> 0;
        UPDATE purchase_items pi
        JOIN products p ON p.id = pi.product_id AND p.nursery_id = pi.nursery_id
        SET pi.entered_qty_ordered = pi.qty_ordered,
            pi.entered_qty_received = pi.qty_received,
            pi.entered_qty_accepted = pi.qty_accepted,
            pi.entered_qty_rejected = pi.qty_rejected,
            pi.entered_qty_damaged = pi.qty_damaged,
            pi.entered_unit = LEFT(p.unit, 64)
        WHERE pi.entered_unit = '';
      `);
    },
  },
  {
    version: 11,
    name: 'production_unit_entries',
    up: async (db) => {
      for (const [column, definition] of [
        ['entered_quantity', 'DOUBLE NOT NULL DEFAULT 0'],
        ['entered_unit', "VARCHAR(64) NOT NULL DEFAULT ''"],
      ] as const) {
        if (!(await hasColumn('production_inputs', column))) {
          await db.exec(`ALTER TABLE production_inputs ADD COLUMN ${column} ${definition}`);
        }
      }
      await db.exec(`
        UPDATE production_inputs
        SET entered_quantity = quantity_used, entered_unit = LEFT(unit, 64)
        WHERE entered_quantity = 0 AND quantity_used <> 0;
      `);
    },
  },
  {
    version: 12,
    name: 'seed_packet_configuration_and_ledger',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS seed_packet_configurations (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          product_id INT NOT NULL,
          crop_name VARCHAR(255) NOT NULL,
          brand VARCHAR(255) NOT NULL DEFAULT '',
          packet_weight_g DOUBLE NOT NULL,
          seeds_per_packet BIGINT NOT NULL,
          purchase_price_per_packet DOUBLE NOT NULL DEFAULT 0,
          supplier_id INT NOT NULL,
          default_expiry_date VARCHAR(10) NOT NULL DEFAULT '',
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_by INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_seed_packet_configs_product (nursery_id, product_id, is_active),
          KEY idx_seed_packet_configs_supplier (supplier_id),
          CONSTRAINT fk_seed_packet_configs_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_seed_packet_configs_product FOREIGN KEY (product_id) REFERENCES products(id),
          CONSTRAINT fk_seed_packet_configs_supplier FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
          CONSTRAINT fk_seed_packet_configs_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      for (const [column, definition] of [
        ['seed_packet_configuration_id', 'INT NULL'],
        ['seed_packet_count', 'INT NOT NULL DEFAULT 0'],
        ['seed_total_count', 'BIGINT NOT NULL DEFAULT 0'],
      ] as const) {
        if (!(await hasColumn('purchase_items', column))) {
          await db.exec(`ALTER TABLE purchase_items ADD COLUMN ${column} ${definition}`);
        }
      }
      const configForeignKey = await getDb().prepare(
        `SELECT 1 FROM information_schema.table_constraints
         WHERE table_schema = DATABASE() AND table_name = 'purchase_items'
           AND constraint_name = 'fk_purchase_items_seed_packet_config' LIMIT 1`
      ).get();
      if (!configForeignKey) {
        await db.exec(
          'ALTER TABLE purchase_items ADD CONSTRAINT fk_purchase_items_seed_packet_config FOREIGN KEY (seed_packet_configuration_id) REFERENCES seed_packet_configurations(id)'
        );
      }

      await db.exec(`
        CREATE TABLE IF NOT EXISTS seed_packet_lots (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          configuration_id INT NOT NULL,
          inventory_batch_id INT NOT NULL,
          purchase_item_id INT NOT NULL,
          packets_purchased INT NOT NULL,
          packet_weight_g DOUBLE NOT NULL,
          seeds_per_packet BIGINT NOT NULL,
          purchase_price_per_packet DOUBLE NOT NULL DEFAULT 0,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_seed_packet_lot_batch (inventory_batch_id),
          UNIQUE KEY uq_seed_packet_lot_purchase_item (purchase_item_id),
          KEY idx_seed_packet_lots_nursery_config (nursery_id, configuration_id),
          CONSTRAINT fk_seed_packet_lots_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_seed_packet_lots_config FOREIGN KEY (configuration_id) REFERENCES seed_packet_configurations(id),
          CONSTRAINT fk_seed_packet_lots_batch FOREIGN KEY (inventory_batch_id) REFERENCES inventory_batches(id),
          CONSTRAINT fk_seed_packet_lots_purchase_item FOREIGN KEY (purchase_item_id) REFERENCES purchase_items(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS seed_packet_transactions (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          seed_packet_lot_id INT NOT NULL,
          transaction_type VARCHAR(24) NOT NULL,
          seed_count BIGINT NOT NULL DEFAULT 0,
          weight_g DOUBLE NOT NULL DEFAULT 0,
          reference_type VARCHAR(32) NOT NULL DEFAULT '',
          reference_id INT NULL,
          notes VARCHAR(512) NOT NULL DEFAULT '',
          created_by INT NOT NULL,
          created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_seed_packet_tx_lot (nursery_id, seed_packet_lot_id, id),
          KEY idx_seed_packet_tx_reference (nursery_id, reference_type, reference_id),
          CONSTRAINT fk_seed_packet_tx_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id),
          CONSTRAINT fk_seed_packet_tx_lot FOREIGN KEY (seed_packet_lot_id) REFERENCES seed_packet_lots(id),
          CONSTRAINT fk_seed_packet_tx_creator FOREIGN KEY (created_by) REFERENCES users(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);
    },
  },
  {
    version: 13,
    name: 'archive_retired_message_tables',
    up: async (db) => {
      for (const table of ['message_logs', 'message_queue', 'message_templates']) {
        const archivedTable = `legacy_${table}`;
        const sourceExists = await hasTable(table);
        const archiveExists = await hasTable(archivedTable);
        if (sourceExists && archiveExists) {
          throw new Error(`Cannot archive ${table}: ${archivedTable} already exists.`);
        }
        if (sourceExists) {
          await db.exec(`RENAME TABLE \`${table}\` TO \`${archivedTable}\``);
        }
      }
    },
  },
  {
    version: 14,
    name: 'mysql_decimal_precision',
    up: async (db) => {
      const columns = await db.prepare(
        `SELECT table_name AS table_name, column_name AS column_name,
          column_type AS column_type, is_nullable AS is_nullable, column_default AS column_default
         FROM information_schema.columns
         WHERE table_schema = DATABASE() AND data_type IN ('double', 'float')
         ORDER BY table_name, ordinal_position`
      ).all<{
        table_name: string;
        column_name: string;
        column_type: string;
        is_nullable: 'YES' | 'NO';
        column_default: string | null;
      }>();
      const conversions: Array<{
        table: string;
        column: string;
        definition: string;
        precision: number;
        scale: number;
      }> = [];
      const moneyColumn = /(?:^|_)(?:amount|price|cost|wage|charge|discount|refund|payment|balance|subtotal|rate)(?:_|$)/;
      const percentageColumn = /(?:^|_)(?:percent|percentage|margin|tax_rate|germination_rate)(?:_|$)/;

      for (const column of columns) {
        if (!/^[A-Za-z0-9_]+$/.test(column.table_name) || !/^[A-Za-z0-9_]+$/.test(column.column_name)) {
          throw new Error('Decimal migration encountered an invalid database identifier.');
        }
        const name = column.column_name.toLowerCase();
        const precision = percentageColumn.test(name) ? 9 : moneyColumn.test(name) ? 18 : 20;
        const scale = percentageColumn.test(name) ? 4 : moneyColumn.test(name) ? 2 : 6;
        const decimalType = `DECIMAL(${precision},${scale})${column.column_type.toLowerCase().includes('unsigned') ? ' UNSIGNED' : ''}`;
        const defaultValue = column.column_default === null
          ? column.is_nullable === 'YES' ? ' DEFAULT NULL' : ''
          : (() => {
              const value = String(column.column_default);
              if (!/^-?\d+(?:\.\d+)?$/.test(value)) {
                throw new Error(`Decimal migration cannot safely preserve ${column.table_name}.${column.column_name} default.`);
              }
              return ` DEFAULT ${value}`;
            })();
        const definition = `${decimalType} ${column.is_nullable === 'YES' ? 'NULL' : 'NOT NULL'}${defaultValue}`;
        const maximum = precision === 18
          ? '9999999999999999.99'
          : precision === 9 ? '99999.9999' : '99999999999999.999999';
        const overflow = await db.prepare(
          `SELECT COUNT(*) AS count FROM \`${column.table_name}\`
           WHERE \`${column.column_name}\` IS NOT NULL
             AND ABS(\`${column.column_name}\`) > ${maximum}`
        ).get<{ count: number }>();
        if (Number(overflow?.count ?? 0) > 0) {
          throw new Error(
            `Decimal migration blocked: ${column.table_name}.${column.column_name} has ${overflow?.count} values that would overflow ${decimalType}. Review the data before retrying.`
          );
        }
        const precisionExcess = await db.prepare(
          `SELECT COUNT(*) AS count FROM \`${column.table_name}\`
           WHERE \`${column.column_name}\` IS NOT NULL
             AND ABS(\`${column.column_name}\` - ROUND(\`${column.column_name}\`, ?)) > 0.00000001`
        ).get<{ count: number }>(scale);
        if (Number(precisionExcess?.count ?? 0) > 0) {
          await db.exec(
            `UPDATE \`${column.table_name}\`
             SET \`${column.column_name}\` = ROUND(\`${column.column_name}\`, ${scale})
             WHERE \`${column.column_name}\` IS NOT NULL
               AND ABS(\`${column.column_name}\` - ROUND(\`${column.column_name}\`, ${scale})) > 0.00000001`
          );
          console.info(
            `[migration] Rounded ${precisionExcess?.count} ${column.table_name}.${column.column_name} values to ${scale} decimal places.`
          );
        }
        conversions.push({
          table: column.table_name,
          column: column.column_name,
          definition,
          precision,
          scale,
        });
      }

      for (const column of conversions) {
        await db.exec(
          `ALTER TABLE \`${column.table}\` MODIFY COLUMN \`${column.column}\` ${column.definition}`
        );
      }
    },
  },
  {
    version: 15,
    name: 'hr_attendance_payroll_integrity',
    up: async (db) => {
      for (const [table, column, definition] of [
        ['salary_profiles', 'paid_leave_days_per_month', 'INT NOT NULL DEFAULT 0'],
        ['salary_records', 'salary_basis_snapshot', "VARCHAR(16) NOT NULL DEFAULT 'MONTHLY'"],
        ['salary_records', 'rate_amount_snapshot', 'DECIMAL(18,2) NOT NULL DEFAULT 0'],
        ['salary_records', 'hourly_rate_snapshot', 'DECIMAL(18,2) NOT NULL DEFAULT 0'],
        ['salary_records', 'working_days_snapshot', 'INT NOT NULL DEFAULT 26'],
        ['salary_records', 'paid_leave_days_snapshot', 'INT NOT NULL DEFAULT 0'],
        ['salary_records', 'snapshot_available', 'TINYINT(1) NOT NULL DEFAULT 0'],
        ['salary_payments', 'idempotency_key', 'VARCHAR(128) NULL'],
      ] as const) {
        if (!(await hasColumn(table, column))) {
          await db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        }
      }
      await db.exec(
        "UPDATE salary_records SET salary_basis_snapshot = 'DAILY' WHERE worker_type = 'LABOUR' AND snapshot_available = 0"
      );
      await db.exec(`
        CREATE TABLE IF NOT EXISTS salary_profile_history (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          worker_type VARCHAR(16) NOT NULL,
          staff_user_id INT NULL,
          labour_id INT NULL,
          salary_basis VARCHAR(16) NOT NULL,
          rate_amount DECIMAL(18,2) NOT NULL,
          hourly_rate DECIMAL(18,2) NOT NULL DEFAULT 0,
          working_days_per_month INT NOT NULL,
          paid_leave_days_per_month INT NOT NULL DEFAULT 0,
          change_reason VARCHAR(255) NOT NULL DEFAULT '',
          changed_by INT NOT NULL,
          changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          KEY idx_salary_profile_history_worker (nursery_id, worker_type, staff_user_id, labour_id, changed_at),
          CONSTRAINT chk_salary_profile_history_worker CHECK (
            (worker_type = 'STAFF' AND staff_user_id IS NOT NULL AND labour_id IS NULL) OR
            (worker_type = 'LABOUR' AND staff_user_id IS NULL AND labour_id IS NOT NULL)
          ),
          CONSTRAINT fk_salary_profile_history_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

        CREATE TABLE IF NOT EXISTS attendance_periods (
          id INT PRIMARY KEY AUTO_INCREMENT,
          nursery_id INT NOT NULL,
          period_month CHAR(7) NOT NULL,
          status VARCHAR(16) NOT NULL DEFAULT 'OPEN',
          verified_by INT NULL,
          verified_at DATETIME NULL,
          updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE KEY uq_attendance_period_nursery_month (nursery_id, period_month),
          CONSTRAINT chk_attendance_period_status CHECK (status IN ('OPEN', 'VERIFIED')),
          CONSTRAINT fk_attendance_period_nursery FOREIGN KEY (nursery_id) REFERENCES nurseries(id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);

      for (const [table, name, columns] of [
        ['users', 'uq_users_nursery_id_id', ['nursery_id', 'id']],
        ['labour', 'uq_labour_nursery_id_id', ['nursery_id', 'id']],
        ['biometric_devices', 'uq_biometric_devices_nursery_id', ['nursery_id', 'id']],
        ['salary_records', 'uq_salary_record_nursery_id', ['nursery_id', 'id']],
      ] as const) {
        await ensureUniqueIndex(db, table, name, [...columns]);
      }
      await ensureUniqueIndex(db, 'salary_payments', 'uq_salary_payments_idempotency', ['nursery_id', 'idempotency_key']);

      const invalidWorkers = [
        ['salary_profiles', `worker_type NOT IN ('STAFF','LABOUR') OR
          (worker_type = 'STAFF' AND (staff_user_id IS NULL OR labour_id IS NOT NULL)) OR
          (worker_type = 'LABOUR' AND (labour_id IS NULL OR staff_user_id IS NOT NULL))`],
        ['attendance_logs', `worker_type NOT IN ('STAFF','LABOUR') OR
          (worker_type = 'STAFF' AND (staff_user_id IS NULL OR labour_id IS NOT NULL)) OR
          (worker_type = 'LABOUR' AND (labour_id IS NULL OR staff_user_id IS NOT NULL))`],
        ['attendance_summary', `worker_type NOT IN ('STAFF','LABOUR') OR
          (worker_type = 'STAFF' AND (staff_user_id IS NULL OR labour_id IS NOT NULL)) OR
          (worker_type = 'LABOUR' AND (labour_id IS NULL OR staff_user_id IS NOT NULL))`],
        ['salary_records', `worker_type NOT IN ('STAFF','LABOUR') OR
          (worker_type = 'STAFF' AND (staff_user_id IS NULL OR labour_id IS NOT NULL)) OR
          (worker_type = 'LABOUR' AND (labour_id IS NULL OR staff_user_id IS NOT NULL))`],
        ['biometric_device_mappings', `worker_type NOT IN ('STAFF','LABOUR') OR
          (worker_type = 'STAFF' AND (staff_user_id IS NULL OR labour_id IS NOT NULL)) OR
          (worker_type = 'LABOUR' AND (labour_id IS NULL OR staff_user_id IS NOT NULL))`],
      ] as const;
      for (const [table, condition] of invalidWorkers) {
        const result = await db.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${condition}`).get<{ count: number }>();
        if (Number(result?.count ?? 0) > 0) {
          throw new Error(`HR integrity migration blocked: ${table} contains ${result?.count} invalid worker references.`);
        }
      }

      const tenantChecks = [
        ['salary_profiles', 'staff_user_id', 'users'],
        ['salary_profiles', 'labour_id', 'labour'],
        ['attendance_logs', 'staff_user_id', 'users'],
        ['attendance_logs', 'labour_id', 'labour'],
        ['attendance_logs', 'device_id', 'biometric_devices'],
        ['attendance_logs', 'created_by', 'users'],
        ['attendance_summary', 'staff_user_id', 'users'],
        ['attendance_summary', 'labour_id', 'labour'],
        ['salary_records', 'staff_user_id', 'users'],
        ['salary_records', 'labour_id', 'labour'],
        ['salary_records', 'created_by', 'users'],
        ['salary_payments', 'salary_record_id', 'salary_records'],
        ['salary_payments', 'created_by', 'users'],
        ['biometric_devices', 'created_by', 'users'],
        ['biometric_device_mappings', 'device_id', 'biometric_devices'],
        ['biometric_device_mappings', 'staff_user_id', 'users'],
        ['biometric_device_mappings', 'labour_id', 'labour'],
        ['biometric_device_mappings', 'created_by', 'users'],
      ] as const;
      for (const [table, column, parent] of tenantChecks) {
        const invalid = await db.prepare(
          `SELECT COUNT(*) AS count FROM \`${table}\` child
           LEFT JOIN \`${parent}\` parent
             ON parent.id = child.\`${column}\` AND parent.nursery_id = child.nursery_id
           WHERE child.\`${column}\` IS NOT NULL AND parent.id IS NULL`
        ).get<{ count: number }>();
        if (Number(invalid?.count ?? 0) > 0) {
          throw new Error(`HR tenant migration blocked: ${table}.${column} has ${invalid?.count} cross-nursery or orphan references.`);
        }
      }

      const workerChecks = `((worker_type = 'STAFF' AND staff_user_id IS NOT NULL AND labour_id IS NULL) OR
        (worker_type = 'LABOUR' AND staff_user_id IS NULL AND labour_id IS NOT NULL))`;
      for (const [table, name] of [
        ['salary_profiles', 'chk_salary_profiles_worker'],
        ['attendance_logs', 'chk_attendance_logs_worker'],
        ['attendance_summary', 'chk_attendance_summary_worker'],
        ['salary_records', 'chk_salary_records_worker'],
        ['biometric_device_mappings', 'chk_biometric_mapping_worker'],
      ] as const) {
        await addCheckConstraint(db, table, name, workerChecks);
      }

      const foreignKeys: Array<[string, string, string, string, string]> = [
        ['salary_profiles', 'fk_salary_profiles_staff_tenant', 'nursery_id, staff_user_id', 'users', 'nursery_id, id'],
        ['salary_profiles', 'fk_salary_profiles_labour_tenant', 'nursery_id, labour_id', 'labour', 'nursery_id, id'],
        ['attendance_logs', 'fk_attendance_staff_tenant', 'nursery_id, staff_user_id', 'users', 'nursery_id, id'],
        ['attendance_logs', 'fk_attendance_labour_tenant', 'nursery_id, labour_id', 'labour', 'nursery_id, id'],
        ['attendance_logs', 'fk_attendance_device_tenant', 'nursery_id, device_id', 'biometric_devices', 'nursery_id, id'],
        ['attendance_logs', 'fk_attendance_creator_tenant', 'nursery_id, created_by', 'users', 'nursery_id, id'],
        ['attendance_summary', 'fk_attendance_summary_staff_tenant', 'nursery_id, staff_user_id', 'users', 'nursery_id, id'],
        ['attendance_summary', 'fk_attendance_summary_labour_tenant', 'nursery_id, labour_id', 'labour', 'nursery_id, id'],
        ['salary_records', 'fk_salary_records_staff_tenant', 'nursery_id, staff_user_id', 'users', 'nursery_id, id'],
        ['salary_records', 'fk_salary_records_labour_tenant', 'nursery_id, labour_id', 'labour', 'nursery_id, id'],
        ['salary_records', 'fk_salary_records_creator_tenant', 'nursery_id, created_by', 'users', 'nursery_id, id'],
        ['salary_payments', 'fk_salary_payments_record_tenant', 'nursery_id, salary_record_id', 'salary_records', 'nursery_id, id'],
        ['salary_payments', 'fk_salary_payments_creator_tenant', 'nursery_id, created_by', 'users', 'nursery_id, id'],
        ['biometric_devices', 'fk_biometric_devices_creator_tenant', 'nursery_id, created_by', 'users', 'nursery_id, id'],
        ['biometric_device_mappings', 'fk_biometric_mapping_device_tenant', 'nursery_id, device_id', 'biometric_devices', 'nursery_id, id'],
        ['biometric_device_mappings', 'fk_biometric_mapping_staff_tenant', 'nursery_id, staff_user_id', 'users', 'nursery_id, id'],
        ['biometric_device_mappings', 'fk_biometric_mapping_labour_tenant', 'nursery_id, labour_id', 'labour', 'nursery_id, id'],
        ['biometric_device_mappings', 'fk_biometric_mapping_creator_tenant', 'nursery_id, created_by', 'users', 'nursery_id, id'],
        ['salary_profile_history', 'fk_salary_profile_history_staff', 'nursery_id, staff_user_id', 'users', 'nursery_id, id'],
        ['salary_profile_history', 'fk_salary_profile_history_labour', 'nursery_id, labour_id', 'labour', 'nursery_id, id'],
        ['salary_profile_history', 'fk_salary_profile_history_actor', 'nursery_id, changed_by', 'users', 'nursery_id, id'],
        ['attendance_periods', 'fk_attendance_period_verifier', 'nursery_id, verified_by', 'users', 'nursery_id, id'],
      ];
      for (const [table, name, columns, parent, parentColumns] of foreignKeys) {
        if (!(await hasForeignKey(table, name))) {
          await db.exec(
            `ALTER TABLE ${table} ADD CONSTRAINT ${name} FOREIGN KEY (${columns}) REFERENCES ${parent}(${parentColumns})`
          );
        }
      }
    },
  },
  {
    version: 16,
    name: 'idempotent_tenant_payments',
    up: async (db) => {
      for (const [table, indexName] of [
        ['payments', 'uq_payments_idempotency'],
        ['purchase_payments', 'uq_purchase_payments_idempotency'],
        ['labour_payments', 'uq_labour_payments_idempotency'],
      ] as const) {
        if (!(await hasColumn(table, 'idempotency_key'))) {
          await db.exec(`ALTER TABLE ${table} ADD COLUMN idempotency_key VARCHAR(128) NULL`);
        }
        await ensureUniqueIndex(db, table, indexName, ['nursery_id', 'idempotency_key']);
      }
    },
  },
  {
    version: 17,
    name: 'atomic_document_code_sequences',
    up: async (db) => {
      await db.exec(`
        CREATE TABLE IF NOT EXISTS code_sequences (
          scope_id INT NOT NULL,
          table_name VARCHAR(64) NOT NULL,
          prefix VARCHAR(32) NOT NULL,
          next_sequence BIGINT UNSIGNED NOT NULL DEFAULT 1,
          PRIMARY KEY (scope_id, table_name, prefix)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
      `);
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

  const snapshot = await createVerifiedBackup({
    backupType: 'PRE_MIGRATION',
    userId: null,
    notes: `Automatic backup before applying migrations: ${pending.map((migration) => `v${migration.version}`).join(', ')}`,
    recordInDb: false,
  });
  const preMigrationBackup: string | null = snapshot.filename;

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
