import mysql, {
  type Pool,
  type PoolConnection,
  type QueryResult,
  type ResultSetHeader,
  type RowDataPacket,
  type FieldPacket,
} from 'mysql2/promise';
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function sanitizeCustomerSlug(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'default';
}

const CUSTOMER_ID = sanitizeCustomerSlug(process.env.NURSERY_CUSTOMER_ID || 'default');

function resolveDataDir(): string {
  const explicitDir = process.env.NURSERY_DATA_DIR?.trim();
  if (explicitDir) {
    return path.resolve(explicitDir);
  }
  const isDesktop = process.env.NURSERY_DESKTOP_MODE === 'true';
  if (isDesktop) {
    if (process.platform === 'win32') {
      const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      return path.resolve(localAppData, 'Axiomate', 'MyNursery', 'customers', CUSTOMER_ID);
    }
    const xdgData = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
    return path.resolve(xdgData, 'Axiomate', 'MyNursery', 'customers', CUSTOMER_ID);
  }
  return path.resolve(process.cwd(), 'data');
}

const DATA_DIR = resolveDataDir();
export function getDataDir(): string {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  return DATA_DIR;
}

export function getCustomerId(): string {
  return CUSTOMER_ID;
}

export function getCurrentNurseryId(): number | undefined {
  return activeNursery.getStore();
}

export function runWithNurseryContext<T>(nurseryId: number, callback: () => T): T {
  return activeNursery.run(nurseryId, callback);
}

export function isDesktopMode(): boolean {
  return process.env.NURSERY_DESKTOP_MODE === 'true';
}

const databaseNameSetting = process.env.DB_NAME?.trim();
const databaseNameAliasSetting = process.env.DB_DATABASE?.trim();
const databaseName = databaseNameSetting || databaseNameAliasSetting;
const databaseNameVariable = databaseNameSetting ? 'DB_NAME' : 'DB_DATABASE';
const databaseUserSetting = process.env.DB_USER?.trim();
const databaseUserAliasSetting = process.env.DB_USERNAME?.trim();
const databaseUser = databaseUserSetting || databaseUserAliasSetting;
const databaseUserVariable = databaseUserSetting ? 'DB_USER' : 'DB_USERNAME';
const databasePassword = process.env.DB_PASSWORD ?? '';
const databaseHost = process.env.DB_HOST?.trim();
const databasePort = Number(process.env.DB_PORT || 3306);
const databaseConnectionLimit = Number(process.env.DB_CONNECTION_LIMIT || 10);
const databaseSslSetting = process.env.DB_SSL?.trim().toLowerCase();
const databaseSslCa = process.env.DB_SSL_CA?.replace(/\\n/g, '\n').trim();
const isProduction = process.env.NODE_ENV === 'production';
const databaseSslEnabled = isProduction || databaseSslSetting === 'true';
const databaseConnectionDetails = {
  host: databaseHost,
  port: databasePort,
  database: databaseName,
  username: databaseUser,
  databaseVariable: databaseNameVariable,
  usernameVariable: databaseUserVariable,
  ssl: databaseSslEnabled ? 'enabled' : 'disabled',
};

if (databaseNameSetting && databaseNameAliasSetting && databaseNameSetting !== databaseNameAliasSetting) {
  console.warn('[database] DB_NAME and DB_DATABASE differ; DB_NAME takes precedence.');
}
if (databaseUserSetting && databaseUserAliasSetting && databaseUserSetting !== databaseUserAliasSetting) {
  console.warn('[database] DB_USER and DB_USERNAME differ; DB_USER takes precedence.');
}
if (process.env.DATABASE_URL?.trim()) {
  console.warn('[database] DATABASE_URL is set but ignored; this application uses the discrete DB_* settings.');
}
if (databaseUser && (databaseUser === 'root' || databaseUser.endsWith('.root'))) {
  console.warn('[database] The configured database user is root; verify this is intentional.');
}

if (!databaseHost || !databaseName || !databaseUser) {
  throw new Error('MySQL configuration is incomplete. Set DB_HOST, DB_NAME (or DB_DATABASE), and DB_USER (or DB_USERNAME).');
}
if (databaseHost.includes('://')) {
  throw new Error('DB_HOST must be a hostname only; DATABASE_URL is not used.');
}
if (isProduction && !databasePassword) {
  throw new Error('DB_PASSWORD must be configured in production.');
}
if (!Number.isInteger(databasePort) || databasePort < 1 || databasePort > 65535) {
  throw new Error('DB_PORT must be a valid TCP port number.');
}
if (!Number.isInteger(databaseConnectionLimit) || databaseConnectionLimit < 1) {
  throw new Error('DB_CONNECTION_LIMIT must be a positive integer.');
}
if (databaseSslSetting && !['true', 'false'].includes(databaseSslSetting)) {
  throw new Error('DB_SSL must be set to true or false.');
}
if (isProduction && databaseSslSetting === 'false') {
  throw new Error('DB_SSL cannot be disabled in production.');
}

const pool: Pool = mysql.createPool({
  host: databaseHost,
  port: databasePort,
  database: databaseName,
  user: databaseUser,
  password: databasePassword,
  charset: 'utf8mb4',
  waitForConnections: true,
  connectionLimit: databaseConnectionLimit,
  queueLimit: 0,
  enableKeepAlive: true,
  decimalNumbers: true,
  dateStrings: true,
  multipleStatements: true,
  ssl: databaseSslEnabled
    ? { rejectUnauthorized: true, ...(databaseSslCa ? { ca: databaseSslCa } : {}) }
    : undefined,
});
const activeTransaction = new AsyncLocalStorage<PoolConnection>();
const activeNursery = new AsyncLocalStorage<number>();
let savepointSequence = 0;

export interface DatabaseResult {
  lastInsertRowid: number;
  changes: number;
}

export interface DatabaseConnection {
  prepare(sql: string): {
    get<T = RowDataPacket>(...params: unknown[]): Promise<T | undefined>;
    all<T = RowDataPacket>(...params: unknown[]): Promise<T[]>;
    run(...params: unknown[]): Promise<DatabaseResult>;
  };
  exec(sql: string): Promise<void>;
}

class MysqlDatabase implements DatabaseConnection {
  constructor(private readonly connection?: PoolConnection) {}

  prepare(sql: string) {
    return {
      get: async <T = RowDataPacket>(...params: unknown[]): Promise<T | undefined> => {
        const [rows] = await this.query<RowDataPacket[]>(sql, params);
        return rows[0] as unknown as T | undefined;
      },
      all: async <T = RowDataPacket>(...params: unknown[]): Promise<T[]> => {
        const [rows] = await this.query<RowDataPacket[]>(sql, params);
        return rows as unknown as T[];
      },
      run: async (...params: unknown[]): Promise<DatabaseResult> => {
        const [result] = await this.query<ResultSetHeader>(sql, params);
        return {
          lastInsertRowid: Number(result.insertId || 0),
          changes: Number(result.affectedRows || 0),
        };
      },
    };
  }

  async exec(sql: string): Promise<void> {
    await this.query(sql);
  }

  private query<T extends QueryResult>(sql: string, params: unknown[] = []): Promise<[T, FieldPacket[]]> {
    const connection = this.connection || activeTransaction.getStore();
    return connection ? connection.query<T>(sql, params) : pool.query<T>(sql, params);
  }
}

const db = new MysqlDatabase();

export function getDb(): DatabaseConnection {
  return db;
}

export function getDatabaseName(): string {
  if (!databaseName) {
    throw new Error('Database name is not configured.');
  }
  return databaseName;
}

function getDatabaseErrorDetails(error: unknown) {
  const details: {
    name?: string;
    code?: string;
    errno?: number;
    sqlState?: string;
    message: string;
  } = {
    message: error instanceof Error ? error.message : String(error),
  };

  if (error instanceof Error) {
    details.name = error.name;
    if ('code' in error && typeof error.code === 'string') details.code = error.code;
    if ('errno' in error && typeof error.errno === 'number') details.errno = error.errno;
    if ('sqlState' in error && typeof error.sqlState === 'string') details.sqlState = error.sqlState;
  }

  return details;
}

export async function verifyDbConnection(): Promise<void> {
  console.info('[database] Verifying MySQL-compatible database connection.', databaseConnectionDetails);
  try {
    const [rows] = await pool.query<RowDataPacket[]>('SELECT 1 AS connected');
    if (Number(rows[0]?.connected) !== 1) {
      throw new Error('MySQL connection check failed.');
    }
    console.info('[database] MySQL-compatible database connection verified.', databaseConnectionDetails);
  } catch (error) {
    const errorDetails = getDatabaseErrorDetails(error);
    console.error('[database] MySQL-compatible database connection failed.', {
      ...databaseConnectionDetails,
      ...errorDetails,
      ...(errorDetails.code === 'ER_ACCESS_DENIED_ERROR'
        ? { hint: 'Verify the effective database username and password against this TiDB cluster.' }
        : {}),
    });
    throw error;
  }
}

export async function closeDb(): Promise<void> {
  await pool.end();
}

export async function runInTransaction<T>(
  fn: (db: DatabaseConnection) => Promise<T> | T
): Promise<T> {
  const activeConnection = activeTransaction.getStore();
  if (activeConnection) {
    const savepoint = `nested_${++savepointSequence}`;
    await activeConnection.query(`SAVEPOINT ${savepoint}`);
    try {
      const result = await activeTransaction.run(activeConnection, () => fn(new MysqlDatabase(activeConnection)));
      await activeConnection.query(`RELEASE SAVEPOINT ${savepoint}`);
      return result;
    } catch (error) {
      try {
        await activeConnection.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
        await activeConnection.query(`RELEASE SAVEPOINT ${savepoint}`);
      } catch (rollbackError) {
        console.error('[db] Nested transaction rollback failed:', rollbackError);
      }
      throw error;
    }
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await activeTransaction.run(connection, () => fn(new MysqlDatabase(connection)));
    await connection.commit();
    return result;
  } catch (err) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      console.error('[db] Transaction rollback failed:', rollbackError);
    }
    throw err;
  } finally {
    connection.release();
  }
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function nowISO(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

export async function nextCode(
  prefix: string,
  table: string,
  column: string,
  tenantId = getCurrentNurseryId()
): Promise<string> {
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(prefix) ||
    !/^[A-Za-z0-9_]+$/.test(table) ||
    !/^[A-Za-z0-9_]+$/.test(column)) {
    throw new Error('Document code configuration contains an invalid identifier.');
  }
  const scopeId = tenantId ?? 0;
  if (!Number.isSafeInteger(scopeId) || scopeId < 0) {
    throw new Error('Document code requires a valid tenant scope.');
  }

  const reserve = async (connection: PoolConnection): Promise<string> => {
    await connection.query(
      `INSERT INTO code_sequences (scope_id, table_name, prefix, next_sequence)
       VALUES (?, ?, ?, LAST_INSERT_ID(2))
       ON DUPLICATE KEY UPDATE next_sequence = LAST_INSERT_ID(next_sequence + 1)`,
      [scopeId, table, prefix]
    );
    const [rows] = await connection.query<RowDataPacket[]>(
      'SELECT LAST_INSERT_ID() AS next_sequence'
    );
    const firstRow = rows[0] as { next_sequence: number } | undefined;
    let sequence = Number(firstRow?.next_sequence ?? 0) - 1;
    if (!Number.isSafeInteger(sequence) || sequence < 1) {
      throw new Error('Document code sequence is invalid.');
    }

    while (true) {
      const candidate = `${prefix}-${String(sequence).padStart(4, '0')}`;
      const [existingRows] = await connection.query<RowDataPacket[]>(
        `SELECT 1 FROM \`${table}\`
         WHERE \`${column}\` = ?${scopeId ? ' AND nursery_id = ?' : ''}
         LIMIT 1`,
        scopeId ? [candidate, scopeId] : [candidate]
      );
      if (existingRows.length === 0) {
        return candidate;
      }
      await connection.query(
        `UPDATE code_sequences SET next_sequence = LAST_INSERT_ID(next_sequence + 1)
         WHERE scope_id = ? AND table_name = ? AND prefix = ?`,
        [scopeId, table, prefix]
      );
      const [nextRows] = await connection.query<RowDataPacket[]>(
        'SELECT LAST_INSERT_ID() AS next_sequence'
      );
      sequence = Number((nextRows[0] as { next_sequence: number } | undefined)?.next_sequence ?? 0) - 1;
      if (!Number.isSafeInteger(sequence)) {
        throw new Error('Document code sequence exceeded the supported range.');
      }
    }
  };

  const activeConnection = activeTransaction.getStore();
  if (activeConnection) {
    return reserve(activeConnection);
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const code = await reserve(connection);
    await connection.commit();
    return code;
  } catch (error) {
    try {
      await connection.rollback();
    } catch (rollbackError) {
      console.error('[db] Document code sequence rollback failed:', rollbackError);
    }
    throw error;
  } finally {
    connection.release();
  }
}

export async function initializeDatabase(): Promise<void> {
  const db = getDb();
  const schemaPath = fileURLToPath(new URL('../schema.sql', import.meta.url));
  console.info(`[database] Loading runtime schema from ${schemaPath}`);
  const schemaSql = fs.readFileSync(schemaPath, 'utf8')
    .replace(/^\s*CREATE\s+DATABASE\s+IF\s+NOT\s+EXISTS\s+[^;]+;\s*$/gim, '')
    .replace(/^\s*USE\s+[^;]+;\s*$/gim, '');
  await db.exec(schemaSql);

  const indexes = [
    ['idx_products_type', 'products', 'product_type'],
    ['idx_batches_product_source', 'inventory_batches', 'product_id, source, status'],
    ['idx_batches_expiry', 'inventory_batches', 'expiry_date'],
    ['idx_stock_tx_product', 'stock_transactions', 'product_id, tx_date'],
    ['idx_purchases_supplier', 'purchases', 'supplier_id, purchase_date'],
    ['idx_sales_farmer', 'sales', 'farmer_id, invoice_date'],
    ['idx_farmers_mobile', 'farmers', 'mobile'],
    ['idx_reminders_date_status', 'reminders', 'reminder_date, status'],
    ['idx_expenses_date', 'expenses', 'expense_date, category_id'],
  ] as const;
  for (const [name, table, columns] of indexes) {
    const exists = await db
      .prepare('SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND index_name = ? LIMIT 1')
      .get(name);
    if (!exists) {
      await db.exec(`CREATE INDEX ${name} ON ${table} (${columns})`);
    }
  }
}

export async function seedNurseryWorkspace(
  nurseryId: number,
  nurseryName: string,
  ownerName: string,
  phone: string,
  email: string,
  language: 'en' | 'mr' = 'en'
): Promise<void> {
  const db = getDb();
  await db.prepare(
    `INSERT INTO nursery_settings
       (id, nursery_id, nursery_name, owner_name, mobile, email, address, invoice_footer, invoice_terms, default_language)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(nurseryId, nurseryId, nurseryName, ownerName, phone, email, '', '', '', language);

  const defaultCategories: Array<[string, string, string]> = [
    ['Vegetable Seeds', 'भाजीपाला बियाणे', 'SEEDS'],
    ['Flower Seeds', 'फुलझाडांचे बियाणे', 'SEEDS'],
    ['Cereal Seeds', 'तृणधान्य बियाणे', 'SEEDS'],
    ['Pulse Seeds', 'कडधान्य बियाणे', 'SEEDS'],
    ['Oilseed', 'तेलबिया', 'SEEDS'],
    ['Other Seeds', 'इतर बियाणे', 'SEEDS'],
    ['Fruit Plants', 'फळझाडे', 'READY_PLANTS'],
    ['Flower Plants', 'फुलझाडे', 'READY_PLANTS'],
    ['Vegetable Plants', 'भाजीपाला रोपे', 'READY_PLANTS'],
    ['Ornamental Plants', 'शोभेची झाडे', 'READY_PLANTS'],
    ['Medicinal Plants', 'औषधी वनस्पती', 'READY_PLANTS'],
    ['Forest Plants', 'जंगली झाडे', 'READY_PLANTS'],
    ['Other Plants', 'इतर झाडे', 'READY_PLANTS'],
    ['Vegetable Seedlings', 'भाजीपाला रोपे (ट्रे)', 'SEEDLINGS'],
    ['Fruit Seedlings', 'फळझाड रोपे', 'SEEDLINGS'],
    ['Flower Seedlings', 'फुलझाड रोपे', 'SEEDLINGS'],
    ['Other Seedlings', 'इतर रोपे', 'SEEDLINGS'],
    ['Coco Peat & Media', 'कोकोपीट आणि माध्यम', 'GROWING_MATERIALS'],
    ['Soil & Compost', 'माती आणि खत', 'GROWING_MATERIALS'],
    ['Organic Fertilizers', 'सेंद्रिय खते', 'FERTILIZERS'],
    ['Chemical Fertilizers', 'रासायनिक खते', 'FERTILIZERS'],
    ['Micronutrients', 'सूक्ष्म अन्नद्रव्ये', 'FERTILIZERS'],
    ['Growth Promoters', 'वाढ संवर्धक', 'FERTILIZERS'],
    ['Pesticides', 'कीटकनाशके', 'CHEMICALS'],
    ['Fungicides', 'बुरशीनाशके', 'CHEMICALS'],
    ['Other Chemicals', 'इतर रसायने', 'CHEMICALS'],
    ['Seedling Trays', 'रोपवाटिका ट्रे', 'TRAYS_CONTAINERS'],
    ['Plastic Pots & Grow Bags', 'कुंड्या आणि ग्रो बॅग्स', 'TRAYS_CONTAINERS'],
    ['Irrigation & Pipes', 'सिंचन आणि पाईप्स', 'OTHER_MATERIALS'],
    ['Packaging & Tools', 'पॅकिंग आणि अवजारे', 'OTHER_MATERIALS'],
  ];
  const insertCategory = db.prepare(
    `INSERT INTO categories (nursery_id, name, name_mr, product_type, description) VALUES (?, ?, ?, ?, ?)`
  );
  for (const [name, nameMr, type] of defaultCategories) {
    await insertCategory.run(nurseryId, name, nameMr, type, '');
  }

  const defaultExpenseCategories: Array<[string, string]> = [
    ['Electricity', 'वीज बिल'],
    ['Water', 'पाणी खर्च'],
    ['Rent', 'भाडे'],
    ['Transportation', 'वाहतूक खर्च'],
    ['Maintenance', 'देखभाल'],
    ['Repair', 'दुरुस्ती'],
    ['Fuel', 'इंधन'],
    ['Telephone / Internet', 'फोन / इंटरनेट'],
    ['General Labour', 'सामान्य मजुरी'],
    ['Packaging', 'पॅकिंग'],
    ['Office Expenses', 'कार्यालयीन खर्च'],
    ['Other Expenses', 'इतर खर्च'],
  ];
  const insertExpenseCategory = db.prepare(
    `INSERT INTO expense_categories (nursery_id, name, name_mr) VALUES (?, ?, ?)`
  );
  for (const [name, nameMr] of defaultExpenseCategories) {
    await insertExpenseCategory.run(nurseryId, name, nameMr);
  }
}

export async function logAudit(
  userId: number | null,
  action: string,
  entityType: string,
  entityId: number | null,
  summary: string,
  details: Record<string, unknown> = {}
): Promise<void> {
  try {
    const safeUserId = userId && userId > 0 ? userId : null;
    const nurseryId = getCurrentNurseryId() ?? null;
    await getDb()
      .prepare(
        `INSERT INTO audit_logs (nursery_id, user_id, action, entity_type, entity_id, summary, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(nurseryId, safeUserId, action, entityType, entityId, summary, JSON.stringify(details));
  } catch (error) {
    console.error('[audit] Failed to record audit event:', error);
  }
}
