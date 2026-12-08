import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDataDir, getDb, logAudit, runInTransaction } from './db.ts';

export type BackupType = 'MANUAL' | 'DAILY_AUTO' | 'PRE_MIGRATION' | 'PRE_UPDATE' | 'PRE_RESTORE';

export interface BackupValidationResult {
  valid: boolean;
  integrityOk: boolean;
  tablesOk: boolean;
  sizeBytes: number;
  sha256: string;
  missingTables: string[];
  error?: string;
}

export interface BackupCreateResult {
  id: number | null;
  filename: string;
  filePath: string;
  sizeBytes: number;
  sha256: string;
  backupType: BackupType;
  verified: boolean;
}

interface BackupDocument {
  format: 'my-nursery-mysql-backup-v1';
  database: string;
  nurseryId?: number | null;
  createdAt: string;
  tables: Record<string, Array<Record<string, unknown>>>;
}

const REQUIRED_TABLES = [
  'users',
  'nursery_settings',
  'categories',
  'products',
  'inventory_batches',
  'sales',
  'purchases',
  'farmers',
];

const TENANT_TABLES = new Set([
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
]);

const RETENTION_LIMITS: Partial<Record<BackupType, number>> = {
  DAILY_AUTO: 14,
  PRE_MIGRATION: 10,
  PRE_UPDATE: 10,
  PRE_RESTORE: 10,
};

function isApplicationTable(name: string): boolean {
  return /^[a-zA-Z0-9_]+$/.test(name) && !name.startsWith('publisher_');
}

export function getBackupDir(nurseryId?: number): string {
  const tenantDir = nurseryId ? String(nurseryId) : '';
  const dir = path.resolve(getDataDir(), 'backups', tenantDir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function computeFileSha256(filePath: string): string {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(64 * 1024);
    let read = 0;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, read));
    }
    return hash.digest('hex');
  } finally {
    fs.closeSync(fd);
  }
}

export function hardenFilePermissions(filePath: string): void {
  if (process.platform === 'win32') return;
  try {
    fs.chmodSync(filePath, 0o600);
  } catch (error) {
    console.warn('[backup] Could not restrict backup file permissions:', error);
  }
}

function parseBackupFile(filePath: string): { document: BackupDocument; sizeBytes: number; sha256: string } {
  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error('Backup file is empty or is not a regular file.');
  }
  const document = JSON.parse(fs.readFileSync(filePath, 'utf8')) as BackupDocument;
  if (
    !document ||
    document.format !== 'my-nursery-mysql-backup-v1' ||
    !document.tables ||
    typeof document.tables !== 'object'
  ) {
    throw new Error('File is not a supported My Nursery MySQL backup.');
  }
  for (const [table, rows] of Object.entries(document.tables)) {
    if (!isApplicationTable(table) || !Array.isArray(rows)) {
      throw new Error('Backup contains an invalid table or row collection.');
    }
  }
  return { document, sizeBytes: stat.size, sha256: computeFileSha256(filePath) };
}

export async function validateBackupFile(filePath: string, nurseryId?: number): Promise<BackupValidationResult> {
  try {
    if (!fs.existsSync(filePath)) {
      return {
        valid: false,
        integrityOk: false,
        tablesOk: false,
        sizeBytes: 0,
        sha256: '',
        missingTables: REQUIRED_TABLES,
        error: 'Backup file does not exist.',
      };
    }
    const { document, sizeBytes, sha256 } = parseBackupFile(filePath);
    if (nurseryId !== undefined && document.nurseryId !== nurseryId) {
      return {
        valid: false,
        integrityOk: true,
        tablesOk: false,
        sizeBytes,
        sha256,
        missingTables: [],
        error: 'Backup does not belong to this nursery.',
      };
    }
    if (
      nurseryId !== undefined &&
      Object.entries(document.tables).some(
        ([table, rows]) =>
          !TENANT_TABLES.has(table) ||
          rows.some((row) => Number(row.nursery_id) !== nurseryId)
      )
    ) {
      return {
        valid: false,
        integrityOk: true,
        tablesOk: false,
        sizeBytes,
        sha256,
        missingTables: [],
        error: 'Backup contains records outside this nursery.',
      };
    }
    const existing = new Set(Object.keys(document.tables));
    const missingTables = REQUIRED_TABLES.filter((table) => !existing.has(table));
    const tablesOk = missingTables.length === 0;
    return {
      valid: tablesOk,
      integrityOk: true,
      tablesOk,
      sizeBytes,
      sha256,
      missingTables,
      error: tablesOk ? undefined : `Backup is missing required tables: ${missingTables.join(', ')}`,
    };
  } catch (error) {
    return {
      valid: false,
      integrityOk: false,
      tablesOk: false,
      sizeBytes: 0,
      sha256: '',
      missingTables: REQUIRED_TABLES,
      error: error instanceof Error ? error.message : 'Failed to validate backup file.',
    };
  }
}

export function resolveSafeBackupPath(rawFilename: string, nurseryId?: number): { filename: string; fullPath: string } | null {
  const filename = path.basename(rawFilename.trim());
  if (!filename || !filename.endsWith('.json') || filename.includes('..') || !/^[a-zA-Z0-9._-]+$/.test(filename)) {
    return null;
  }
  const dir = getBackupDir(nurseryId);
  const fullPath = path.resolve(dir, filename);
  if (!fullPath.startsWith(dir + path.sep)) {
    return null;
  }
  return { filename, fullPath };
}

async function createBackupDocument(nurseryId?: number): Promise<BackupDocument> {
  return runInTransaction(async (db) => {
    const tableRows = await db
      .prepare(
        `SELECT table_name FROM information_schema.tables
         WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'
         ORDER BY table_name`
      )
      .all<{ table_name: string }>();
    const tables: BackupDocument['tables'] = {};
    for (const { table_name: table } of tableRows) {
      if (!isApplicationTable(table)) continue;
      if (nurseryId !== undefined) {
        const tenantColumn = await db
          .prepare(
            `SELECT 1 FROM information_schema.columns
             WHERE table_schema = DATABASE() AND table_name = ? AND column_name = 'nursery_id' LIMIT 1`
          )
          .get(table);
        if (!tenantColumn) continue;
        tables[table] = await db
          .prepare(`SELECT * FROM \`${table}\` WHERE nursery_id = ?`)
          .all<Record<string, unknown>>(nurseryId);
      } else {
        tables[table] = await db.prepare(`SELECT * FROM \`${table}\``).all<Record<string, unknown>>();
      }
    }
    return {
      format: 'my-nursery-mysql-backup-v1',
      database: process.env.DB_NAME || process.env.DB_DATABASE || '',
      nurseryId: nurseryId ?? null,
      createdAt: new Date().toISOString(),
      tables,
    };
  });
}

export async function createVerifiedBackup(options: {
  backupType?: BackupType;
  userId?: number | null;
  nurseryId?: number;
  notes?: string;
  recordInDb?: boolean;
}): Promise<BackupCreateResult> {
  const backupType = options.backupType ?? 'MANUAL';
  const prefix =
    backupType === 'MANUAL'
      ? 'nursery-manual'
      : backupType === 'DAILY_AUTO'
        ? 'nursery-auto'
        : backupType === 'PRE_MIGRATION'
          ? 'nursery-premigration'
          : backupType === 'PRE_UPDATE'
            ? 'nursery-preupdate'
            : 'nursery-prerestore';
  const dir = getBackupDir(options.nurseryId);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `${prefix}-${stamp}.json`;
  const tempPath = path.resolve(dir, `.${filename}.tmp`);
  const destPath = path.resolve(dir, filename);
  if (!destPath.startsWith(dir + path.sep) || !tempPath.startsWith(dir + path.sep)) {
    throw new Error('Resolved backup path escaped backup directory.');
  }

  const document = await createBackupDocument(options.nurseryId);
  fs.writeFileSync(tempPath, JSON.stringify(document), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  const validation = await validateBackupFile(tempPath);
  if (!validation.valid) {
    fs.unlinkSync(tempPath);
    throw new Error(validation.error || 'Newly created backup failed integrity verification.');
  }
  fs.renameSync(tempPath, destPath);
  hardenFilePermissions(destPath);

  let recordId: number | null = null;
  if (options.recordInDb !== false) {
    const safeUserId = options.userId && options.userId > 0 ? options.userId : null;
    const result = await getDb()
      .prepare(
        `INSERT INTO backups (nursery_id, filename, size_bytes, backup_type, sha256, verified, notes, created_by)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`
      )
      .run(options.nurseryId ?? null, filename, validation.sizeBytes, backupType, validation.sha256, options.notes ?? '', safeUserId);
    recordId = result.lastInsertRowid;
    await logAudit(
      safeUserId,
      'BACKUP',
      'backup',
      recordId,
      `Created verified ${backupType} backup ${filename} (${Math.round(validation.sizeBytes / 1024)} KB)`
    );
  }

  await rotateBackups(backupType, options.nurseryId);
  return {
    id: recordId,
    filename,
    filePath: destPath,
    sizeBytes: validation.sizeBytes,
    sha256: validation.sha256,
    backupType,
    verified: true,
  };
}

export async function rotateBackups(backupType: BackupType, nurseryId?: number): Promise<number> {
  const limit = RETENTION_LIMITS[backupType];
  if (!limit) return 0;
  const prefix =
    backupType === 'DAILY_AUTO'
      ? 'nursery-auto-'
      : backupType === 'PRE_MIGRATION'
        ? 'nursery-premigration-'
        : backupType === 'PRE_UPDATE'
          ? 'nursery-preupdate-'
          : backupType === 'PRE_RESTORE'
            ? 'nursery-prerestore-'
            : null;
  if (!prefix) return 0;

  const dir = getBackupDir(nurseryId);
  const files = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith(prefix) && name.endsWith('.json'))
    .map((name) => ({ name, fullPath: path.join(dir, name), mtime: fs.statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  let removed = 0;
  for (const stale of files.slice(limit)) {
    fs.unlinkSync(stale.fullPath);
    await getDb()
      .prepare(`DELETE FROM backups WHERE filename = ?${nurseryId === undefined ? '' : ' AND nursery_id = ?'}`)
      .run(...(nurseryId === undefined ? [stale.name] : [stale.name, nurseryId]));
    removed += 1;
  }
  return removed;
}

export async function restoreVerifiedBackup(
  rawFilename: string,
  userId?: number | null,
  nurseryId?: number
): Promise<{ restoredFrom: string; safetySnapshot: string; sha256: string }> {
  const resolved = resolveSafeBackupPath(rawFilename, nurseryId);
  if (!resolved || !fs.existsSync(resolved.fullPath)) throw new Error('Backup file not found.');
  const validation = await validateBackupFile(resolved.fullPath, nurseryId);
  if (!validation.valid) {
    throw new Error(validation.error || 'Selected backup failed integrity validation and cannot be restored.');
  }

  const safety = await createVerifiedBackup({
    backupType: 'PRE_RESTORE',
    userId,
    nurseryId,
    notes: `Automatic safety snapshot before restoring ${resolved.filename}`,
    recordInDb: false,
  });
  const { document } = parseBackupFile(resolved.fullPath);
  const currentTables = await getDb()
    .prepare(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'`
    )
    .all<{ table_name: string }>();
  const allowedTables = new Set(currentTables.map((row) => row.table_name).filter(isApplicationTable));
  const tables = Object.keys(document.tables).filter((table) =>
    allowedTables.has(table) && (nurseryId === undefined || TENANT_TABLES.has(table))
  );

  await runInTransaction(async (db) => {
    await db.exec('SET FOREIGN_KEY_CHECKS = 0');
    try {
      for (const table of [...tables].reverse()) {
        await db
          .prepare(`DELETE FROM \`${table}\`${nurseryId === undefined ? '' : ' WHERE nursery_id = ?'}`)
          .run(...(nurseryId === undefined ? [] : [nurseryId]));
      }
      for (const table of tables) {
        const rows = document.tables[table];
        for (const row of rows) {
          const columns = Object.keys(row);
          if (!columns.length || columns.some((column) => !/^[a-zA-Z0-9_]+$/.test(column))) {
            throw new Error(`Backup contains invalid columns for table ${table}.`);
          }
          const placeholders = columns.map(() => '?').join(', ');
          const names = columns.map((column) => `\`${column}\``).join(', ');
          await db.prepare(`INSERT INTO \`${table}\` (${names}) VALUES (${placeholders})`).run(
            ...columns.map((column) => row[column])
          );
        }
      }
    } finally {
      await db.exec('SET FOREIGN_KEY_CHECKS = 1');
    }
  });

  const safeUserId = userId && userId > 0 ? userId : null;
  await getDb()
    .prepare(
      `INSERT IGNORE INTO backups (nursery_id, filename, size_bytes, backup_type, sha256, verified, notes, created_by)
       VALUES (?, ?, 'PRE_RESTORE', ?, 1, ?, ?)`
    )
    .run(
      nurseryId ?? null,
      safety.filename,
      safety.sizeBytes,
      safety.sha256,
      `Safety snapshot before restoring ${resolved.filename}`,
      safeUserId
    );
  await logAudit(
    safeUserId,
    'RESTORE',
    'backup',
    null,
    `Restored database from verified backup ${resolved.filename} (safety snapshot: ${safety.filename})`
  );
  return { restoredFrom: resolved.filename, safetySnapshot: safety.filename, sha256: validation.sha256 };
}

export async function ensureDailyAutoBackup(): Promise<BackupCreateResult | null> {
  const dir = getBackupDir();
  const todayPrefix = `nursery-auto-${new Date().toISOString().slice(0, 10)}`;
  if (fs.readdirSync(dir).some((name) => name.startsWith(todayPrefix) && name.endsWith('.json'))) return null;
  return createVerifiedBackup({
    backupType: 'DAILY_AUTO',
    userId: null,
    notes: 'Scheduled automatic daily backup',
  });
}

export async function listBackupsWithStatus(nurseryId?: number): Promise<
  Array<{
    id: number | null;
    filename: string;
    size_bytes: number;
    backup_type: string;
    sha256: string;
    verified: number;
    notes: string;
    created_at: string;
    exists_on_disk: boolean;
  }>
> {
  const dir = getBackupDir(nurseryId);
  const rows = await getDb()
    .prepare(`SELECT * FROM backups${nurseryId === undefined ? '' : ' WHERE nursery_id = ?'} ORDER BY id DESC LIMIT 100`)
    .all<Record<string, unknown>>(...(nurseryId === undefined ? [] : [nurseryId]));
  const seen = new Set<string>();
  const results = rows.map((row) => {
    const filename = String(row.filename ?? '');
    seen.add(filename);
    const fullPath = path.join(dir, path.basename(filename));
    const exists = Boolean(filename) && fs.existsSync(fullPath);
    return {
      id: row.id == null ? null : Number(row.id),
      filename,
      size_bytes: exists ? fs.statSync(fullPath).size : Number(row.size_bytes ?? 0),
      backup_type: String(row.backup_type ?? 'MANUAL'),
      sha256: String(row.sha256 ?? ''),
      verified: Number(row.verified ?? 0),
      notes: String(row.notes ?? ''),
      created_at: String(row.created_at ?? ''),
      exists_on_disk: exists,
    };
  });

  const diskFiles = fs.readdirSync(dir).filter((name) => name.endsWith('.json') && !name.startsWith('.')).sort().reverse();
  for (const filename of diskFiles) {
    if (seen.has(filename)) continue;
    const stat = fs.statSync(path.join(dir, filename));
    const backupType = filename.startsWith('nursery-auto-')
      ? 'DAILY_AUTO'
      : filename.startsWith('nursery-premigration-')
        ? 'PRE_MIGRATION'
        : filename.startsWith('nursery-preupdate-')
          ? 'PRE_UPDATE'
          : filename.startsWith('nursery-prerestore-')
            ? 'PRE_RESTORE'
            : 'MANUAL';
    results.push({
      id: null,
      filename,
      size_bytes: stat.size,
      backup_type: backupType,
      sha256: '',
      verified: 0,
      notes: 'Discovered on disk',
      created_at: stat.mtime.toISOString(),
      exists_on_disk: true,
    });
  }
  return results;
}
