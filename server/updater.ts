import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { Express, Response } from 'express';
import { getDataDir, getDb, isDesktopMode, logAudit, nowISO } from './db.ts';
import { createVerifiedBackup, hardenFilePermissions, restoreVerifiedBackup } from './backup.ts';
import { getSchemaMigrationStatus } from './migrations.ts';
import { getAppVersion, loadPublicKeyPem, verifyEd25519Signature } from './licensing.ts';
import { requireSuperAdmin, type AuthenticatedRequest } from './auth.ts';

export interface SignedUpdateManifest {
  version: string;
  releaseDate: string;
  releaseNotes?: string;
  releaseNotesMr?: string;
  downloadUrl: string;
  sha256: string;
  sizeBytes?: number;
  minSupportedVersion?: string;
  signature?: string;
}

export interface InterruptedUpdateMarker {
  historyId: number | null;
  fromVersion: string;
  toVersion: string;
  backupFilename: string;
  startedAt: string;
  stage: string;
}

const MAX_MANIFEST_BYTES = 256 * 1024; // 256 KB
const MAX_UPDATE_PACKAGE_BYTES = 512 * 1024 * 1024; // 512 MB

function getUpdatesDir(): string {
  const dir = path.join(getDataDir(), 'updates');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function getStagingDir(): string {
  const dir = path.join(getUpdatesDir(), 'staging');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function getMarkerPath(): string {
  return path.join(getUpdatesDir(), '.update-in-progress.json');
}

function getUpdateFeedUrl(): string | null {
  const raw = process.env.NURSERY_UPDATE_FEED_URL?.trim();
  return raw || null;
}

function allowLocalFeedForTests(): boolean {
  return process.env.NURSERY_ALLOW_LOCAL_UPDATE_FEED === 'true';
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (lower === 'localhost' || lower.endsWith('.localhost') || lower.endsWith('.local')) {
    return true;
  }
  const ipVersion = net.isIP(lower);
  if (ipVersion === 4) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 127) return true; // loopback
    if (parts[0] === 10) return true; // RFC1918
    if (parts[0] === 0) return true; // 0.0.0.0/8
    if (parts[0] === 169 && parts[1] === 254) return true; // link-local / cloud metadata
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true; // RFC1918
    if (parts[0] === 192 && parts[1] === 168) return true; // RFC1918
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true; // CGNAT
    return false;
  }
  if (ipVersion === 6) {
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local
    if (lower.startsWith('fe80:')) return true; // link-local
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrLoopbackHost(lower.slice(7));
    }
  }
  return false;
}

export function validateUpdateUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid update URL format.');
  }

  const allowLocal = allowLocalFeedForTests();
  if (parsed.protocol !== 'https:' && !(allowLocal && parsed.protocol === 'http:')) {
    throw new Error('Update URL must use HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Update URL must not contain embedded credentials.');
  }
  if (!allowLocal && isPrivateOrLoopbackHost(parsed.hostname)) {
    throw new Error('Update URL cannot target private, loopback, or link-local addresses.');
  }
  return parsed;
}

function parseSemver(v: string): [number, number, number] | null {
  const m = String(v || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return a.localeCompare(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

function sanitizePackageFilename(version: string, rawUrl: URL): string {
  const cleanVer = version.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 32);
  const extMatch = path.basename(rawUrl.pathname).match(/\.(exe|msi|zip|tar\.gz|bin)$/i);
  const ext = extMatch ? extMatch[0].toLowerCase() : '.exe';
  return `MyNursery-Update-${cleanVer}${ext}`;
}

function verifyManifestSignature(manifest: SignedUpdateManifest): {
  verified: boolean;
  publicKeyConfigured: boolean;
  reason?: string;
} {
  const pubKey = loadPublicKeyPem();
  if (!pubKey) {
    return {
      verified: false,
      publicKeyConfigured: false,
      reason: 'Publisher public verification key is not configured.',
    };
  }
  if (!manifest.signature || typeof manifest.signature !== 'string') {
    return {
      verified: false,
      publicKeyConfigured: true,
      reason: 'Update manifest is missing an Ed25519 signature.',
    };
  }
  const unsigned: Record<string, unknown> = { ...manifest };
  delete unsigned.signature;
  const ok = verifyEd25519Signature(unsigned, manifest.signature, pubKey);
  return {
    verified: ok,
    publicKeyConfigured: true,
    reason: ok ? undefined : 'Update manifest signature verification failed.',
  };
}

let cachedInterruptedMarker: InterruptedUpdateMarker | null = null;

export async function recoverInterruptedUpdatesOnStartup(): Promise<InterruptedUpdateMarker | null> {
  const markerPath = getMarkerPath();
  if (!fs.existsSync(markerPath)) {
    cachedInterruptedMarker = null;
    return null;
  }

  let parsed: InterruptedUpdateMarker;
  try {
    parsed = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as InterruptedUpdateMarker;
  } catch (error) {
    console.warn('[updater] Removing invalid interrupted-update marker:', error);
    fs.unlinkSync(markerPath);
    cachedInterruptedMarker = null;
    return null;
  }

  {
    const db = getDb();
    if (parsed.historyId) {
      await db.prepare(
        `UPDATE update_history
         SET status = 'INTERRUPTED',
             error_message = COALESCE(NULLIF(error_message, ''), 'Application stopped before update completed. Live database preserved.'),
             completed_at = COALESCE(completed_at, ?)
         WHERE id = ? AND status IN ('DOWNLOADING', 'STARTED', 'VERIFYING')`
      ).run(nowISO(), parsed.historyId);
    } else {
      await db.prepare(
        `INSERT INTO update_history
           (from_version, to_version, status, backup_filename, release_notes, package_path, error_message, started_at, completed_at)
         VALUES (?, ?, 'INTERRUPTED', ?, '', '', 'Detected incomplete update marker on startup. Live database preserved.', ?, ?)`
      ).run(
        parsed.fromVersion || getAppVersion(),
        parsed.toVersion || 'unknown',
        parsed.backupFilename || '',
        parsed.startedAt || nowISO(),
        nowISO()
      );
    }

    await logAudit(
      null,
      'UPDATE_INTERRUPTED',
      'system',
      parsed.historyId ?? null,
      `Recovered from interrupted update ${parsed.fromVersion} -> ${parsed.toVersion}. Pre-update backup: ${parsed.backupFilename || 'none'}`
    );

    cachedInterruptedMarker = parsed;
    return parsed;
  }
}

export function getInterruptedUpdateInfo(): InterruptedUpdateMarker | null {
  if (cachedInterruptedMarker) return cachedInterruptedMarker;
  const markerPath = getMarkerPath();
  if (fs.existsSync(markerPath)) {
    try {
      cachedInterruptedMarker = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as InterruptedUpdateMarker;
      return cachedInterruptedMarker;
    } catch {
      return null;
    }
  }
  return null;
}

export function dismissInterruptedMarker(): void {
  cachedInterruptedMarker = null;
  const markerPath = getMarkerPath();
  if (fs.existsSync(markerPath)) {
    fs.unlinkSync(markerPath);
  }
}

export async function fetchAndVerifyUpdateManifest(overrideFeedUrl?: string): Promise<{
  currentVersion: string;
  updateAvailable: boolean;
  manifest: SignedUpdateManifest;
  signatureVerified: boolean;
  publicKeyConfigured: boolean;
}> {
  const feedUrlRaw = (overrideFeedUrl || getUpdateFeedUrl() || '').trim();
  if (!feedUrlRaw) {
    throw new Error(
      'Update feed URL is not configured. Set NURSERY_UPDATE_FEED_URL to an HTTPS release manifest endpoint.'
    );
  }

  const url = validateUpdateUrl(feedUrlRaw);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url.toString(), {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: { Accept: 'application/json', 'User-Agent': `MyNurseryERP/${getAppVersion()}` },
    });
    if (!res.ok) {
      throw new Error(`Update server responded with HTTP ${res.status}.`);
    }
    const text = await res.text();
    if (Buffer.byteLength(text, 'utf8') > MAX_MANIFEST_BYTES) {
      throw new Error('Update manifest exceeds maximum allowed size.');
    }
    const manifest = JSON.parse(text) as SignedUpdateManifest;
    if (!manifest || typeof manifest !== 'object' || !manifest.version || !manifest.downloadUrl || !manifest.sha256) {
      throw new Error('Update manifest is missing required fields (version, downloadUrl, sha256).');
    }
    if (!/^[a-fA-F0-9]{64}$/.test(manifest.sha256.trim())) {
      throw new Error('Update manifest contains an invalid SHA-256 digest.');
    }
    validateUpdateUrl(manifest.downloadUrl);

    const sig = verifyManifestSignature(manifest);
    if (sig.publicKeyConfigured && !sig.verified) {
      throw new Error(sig.reason || 'Update manifest signature verification failed.');
    }

    const currentVersion = getAppVersion();
    const updateAvailable = compareSemver(manifest.version, currentVersion) > 0;

    return {
      currentVersion,
      updateAvailable,
      manifest: {
        ...manifest,
        sha256: manifest.sha256.trim().toLowerCase(),
      },
      signatureVerified: sig.verified,
      publicKeyConfigured: sig.publicKeyConfigured,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function stageAndVerifyUpdate(options: {
  userId: number | null;
  feedUrl?: string;
}): Promise<{
  historyId: number;
  version: string;
  packagePath: string;
  packageSha256: string;
  sizeBytes: number;
  backupFilename: string;
  signatureVerified: boolean;
}> {
  const checked = await fetchAndVerifyUpdateManifest(options.feedUrl);
  const { manifest, currentVersion, signatureVerified, publicKeyConfigured } = checked;

  if (publicKeyConfigured && !signatureVerified) {
    throw new Error('Refusing to download unsigned or tampered update manifest.');
  }

  const downloadUrl = validateUpdateUrl(manifest.downloadUrl);

  // 1. Always create a verified PRE_UPDATE backup before downloading or modifying anything
  const backup = await createVerifiedBackup({
    backupType: 'PRE_UPDATE',
    userId: options.userId,
    notes: `Automatic pre-update backup before staging v${manifest.version}`,
  });

  const db = getDb();
  const startedAt = nowISO();
  const insertRes = await db
    .prepare(
      `INSERT INTO update_history
        (from_version, to_version, status, release_notes, package_sha256, package_path, backup_filename, error_message, started_at)
       VALUES (?, ?, 'DOWNLOADING', ?, ?, '', ?, '', ?)`
    )
    .run(
      currentVersion,
      manifest.version,
      manifest.releaseNotes || '',
      manifest.sha256,
      backup.filename,
      startedAt
    );
  const historyId = Number(insertRes.lastInsertRowid);

  // 2. Write interrupted-update recovery marker
  const marker: InterruptedUpdateMarker = {
    historyId,
    fromVersion: currentVersion,
    toVersion: manifest.version,
    backupFilename: backup.filename,
    startedAt,
    stage: 'DOWNLOADING',
  };
  const markerPath = getMarkerPath();
  fs.writeFileSync(markerPath, JSON.stringify(marker, null, 2), { encoding: 'utf8', mode: 0o600 });
  hardenFilePermissions(markerPath);

  const stagingDir = getStagingDir();
  const finalFilename = sanitizePackageFilename(manifest.version, downloadUrl);
  const finalPath = path.join(stagingDir, finalFilename);
  const tempPath = path.join(stagingDir, `.${finalFilename}.${process.pid}.${Date.now()}.tmp`);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 120000);
    let totalBytes = 0;
    const hash = crypto.createHash('sha256');

    try {
      const res = await fetch(downloadUrl.toString(), {
        method: 'GET',
        redirect: 'error',
        signal: controller.signal,
        headers: { 'User-Agent': `MyNurseryERP/${currentVersion}` },
      });
      if (!res.ok) {
        throw new Error(`Package download failed with HTTP ${res.status}.`);
      }
      if (!res.body) {
        throw new Error('Empty response body from update server.');
      }

      const fd = fs.openSync(tempPath, 'w', 0o600);
      try {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          totalBytes += value.byteLength;
          if (totalBytes > MAX_UPDATE_PACKAGE_BYTES) {
            throw new Error('Update package exceeds maximum allowed size (512 MB).');
          }
          hash.update(value);
          fs.writeSync(fd, value);
        }
      } finally {
        fs.closeSync(fd);
      }
    } finally {
      clearTimeout(timer);
    }

    const actualSha256 = hash.digest('hex').toLowerCase();
    if (actualSha256 !== manifest.sha256.toLowerCase()) {
      throw new Error(
        `SHA-256 verification failed. Expected ${manifest.sha256.slice(0, 16)}…, got ${actualSha256.slice(0, 16)}….`
      );
    }

    if (fs.existsSync(finalPath)) {
      fs.unlinkSync(finalPath);
    }
    fs.renameSync(tempPath, finalPath);
    hardenFilePermissions(finalPath);

    await db.prepare(
      `UPDATE update_history
       SET status = 'READY_TO_INSTALL',
           package_sha256 = ?,
           package_path = ?,
           completed_at = ?
       WHERE id = ?`
    ).run(actualSha256, finalPath, nowISO(), historyId);

    dismissInterruptedMarker();

    await logAudit(
      options.userId,
      'UPDATE_STAGED',
      'system',
      historyId,
      `Verified update v${manifest.version} staged (SHA-256 ok). Pre-update backup: ${backup.filename}`
    );

    return {
      historyId,
      version: manifest.version,
      packagePath: finalPath,
      packageSha256: actualSha256,
      sizeBytes: totalBytes,
      backupFilename: backup.filename,
      signatureVerified,
    };
  } catch (err) {
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        // ignore
      }
    }
    const msg = err instanceof Error ? err.message : 'Update staging failed.';
    await db.prepare(
      `UPDATE update_history
       SET status = 'FAILED',
           error_message = ?,
           completed_at = ?
       WHERE id = ?`
    ).run(msg, nowISO(), historyId);
    dismissInterruptedMarker();
    throw err;
  }
}

export async function listUpdateHistory(limit = 25): Promise<Array<Record<string, unknown>>> {
  const db = getDb();
  return db
    .prepare(
      `SELECT id, from_version, to_version, status, release_notes, package_sha256, package_path,
              backup_filename, error_message, started_at, completed_at
       FROM update_history
       ORDER BY id DESC
       LIMIT ?`
    )
    .all<Record<string, unknown>>(limit);
}

function isOwner(req: AuthenticatedRequest): boolean {
  return req.user?.role === 'super_admin';
}

function sendError(res: Response, status: number, error: string): void {
  res.status(status).json({ error });
}

export function registerUpdateRoutes(app: Express): void {
  app.get('/api/updates/status', requireSuperAdmin, async (_req, res) => {
    const feedUrl = getUpdateFeedUrl();
    let safeOrigin: string | null = null;
    if (feedUrl) {
      try {
        safeOrigin = new URL(feedUrl).origin;
      } catch {
        safeOrigin = null;
      }
    }
    const migration = await getSchemaMigrationStatus();
    const history = await listUpdateHistory(25);
    res.json({
      currentVersion: getAppVersion(),
      desktopMode: isDesktopMode(),
      schemaVersion: migration.currentVersion,
      appliedMigrations: migration.history,
      feedConfigured: Boolean(feedUrl),
      feedUrl: safeOrigin,
      publicKeyConfigured: Boolean(loadPublicKeyPem()),
      interruptedUpdate: getInterruptedUpdateInfo(),
      history,
    });
  });

  app.post('/api/updates/check', requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
    try {
      const customFeed =
        typeof req.body?.feedUrl === 'string' && req.body.feedUrl.trim() ? req.body.feedUrl.trim() : undefined;
      if (customFeed && !isOwner(req)) {
        return sendError(res, 403, 'Only the nursery owner can query a custom update feed URL.');
      }
      const result = await fetchAndVerifyUpdateManifest(customFeed);
      res.json(result);
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Failed to check for updates.');
    }
  });

  app.post('/api/updates/download', requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
    if (!isOwner(req)) {
      return sendError(res, 403, 'Only the nursery owner can download and stage software updates.');
    }
    try {
      const customFeed =
        typeof req.body?.feedUrl === 'string' && req.body.feedUrl.trim() ? req.body.feedUrl.trim() : undefined;
      const userId = req.user?.id && req.user.id > 0 ? req.user.id : null;
      const staged = await stageAndVerifyUpdate({ userId, feedUrl: customFeed });
      res.json({
        success: true,
        ...staged,
        message: `Update v${staged.version} downloaded and SHA-256 verified. Close My Nursery and run the staged installer to apply.`,
      });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Failed to stage update.');
    }
  });

  app.post('/api/updates/rollback', requireSuperAdmin, async (req: AuthenticatedRequest, res) => {
    if (!isOwner(req)) {
      return sendError(res, 403, 'Only the nursery owner can roll back to a pre-update backup.');
    }
    try {
      const requestedFilename =
        typeof req.body?.backupFilename === 'string' ? req.body.backupFilename.trim() : '';
      const interrupted = getInterruptedUpdateInfo();
      const targetFilename = requestedFilename || interrupted?.backupFilename || '';
      if (!targetFilename) {
        return sendError(res, 400, 'Provide a pre-update backupFilename to roll back to.');
      }

      const userId = req.user?.id && req.user.id > 0 ? req.user.id : null;
      const restored = await restoreVerifiedBackup(targetFilename, userId);

      const db = getDb();
      await db.prepare(
        `INSERT INTO update_history
           (from_version, to_version, status, backup_filename, release_notes, package_path, error_message, started_at, completed_at)
         VALUES (?, ?, 'ROLLED_BACK', ?, ?, '', '', ?, ?)`
      ).run(
        getAppVersion(),
        getAppVersion(),
        targetFilename,
        `Rolled back database from ${targetFilename}. Safety snapshot: ${restored.safetySnapshot}`,
        nowISO(),
        nowISO()
      );

      dismissInterruptedMarker();

      res.json({
        success: true,
        restoredFrom: restored.restoredFrom,
        safetySnapshot: restored.safetySnapshot,
      });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Rollback failed.');
    }
  });

  app.post('/api/updates/dismiss-interrupted', requireSuperAdmin, (req: AuthenticatedRequest, res) => {
    if (!isOwner(req)) {
      return sendError(res, 403, 'Only the nursery owner can dismiss interrupted update notices.');
    }
    dismissInterruptedMarker();
    res.json({ success: true });
  });
}
