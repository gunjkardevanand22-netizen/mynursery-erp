import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Express, NextFunction, Request, Response } from 'express';
import { getCustomerId, getDataDir, isDesktopMode, logAudit } from './db.ts';
import { hardenFilePermissions } from './backup.ts';
import { requireSuperAdmin, type AuthenticatedRequest } from './auth.ts';

export type LicenseStatusCode =
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'UNACTIVATED'
  | 'EXPIRED'
  | 'REVOKED'
  | 'INVALID_SIGNATURE'
  | 'DEVICE_MISMATCH'
  | 'VERSION_INCOMPATIBLE'
  | 'NOT_YET_ACTIVE'
  | 'CLOCK_TAMPERED'
  | 'PUBLIC_KEY_MISSING';

export interface SignedLicensePayload {
  schema: 'anm-license-v1';
  licenseId: string;
  customerCode: string;
  customerName: string;
  nurseryName: string;
  edition: 'STANDARD' | 'PRO' | 'ENTERPRISE';
  status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
  issuedAt: string;
  activationDate: string;
  expiryDate: string;
  maxDevices: number;
  installationIds: string[];
  minAppVersion: string;
  maxAppVersion: string;
  reissueOf?: string | null;
}

export interface SignedLicenseEnvelope {
  format: 'ANM1';
  payload: SignedLicensePayload;
  signature: string; // base64url Ed25519 signature over canonicalize(payload)
}

export interface LicenseEvaluation {
  valid: boolean;
  required: boolean;
  publicKeyConfigured: boolean;
  statusCode: LicenseStatusCode;
  message: string;
  installationId: string;
  customerId: string;
  appVersion: string;
  desktopMode: boolean;
  daysRemaining: number | null;
  clockWarning: boolean;
  license: SignedLicensePayload | null;
  activatedAt: string | null;
  licenseKeyPreview: string | null;
}

interface StoredLicenseRecord {
  envelope: SignedLicenseEnvelope;
  activatedAt: string;
  boundInstallationId: string;
  submittedCustomerName: string;
  submittedNurseryName: string;
}

interface LicenseStateFile {
  lastSeenUtc: string;
}

interface SignedRevocationList {
  schema: 'anm-crl-v1';
  generatedAt: string;
  revokedLicenseIds: Array<{ licenseId: string; revokedAt: string; reason?: string }>;
  signature: string;
}

export function getAppVersion(): string {
  const candidates = [
    path.resolve(process.cwd(), 'package.json'),
    path.resolve(path.dirname(process.argv[1] || process.cwd()), '..', 'package.json'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as { version?: string };
        if (parsed.version) return parsed.version;
      }
    } catch {
      // continue
    }
  }
  return process.env.npm_package_version || '1.0.0';
}

export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalizeJson(v)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeJson(v)}`).join(',')}}`;
}

function getLicenseFilePath(): string {
  return path.join(getDataDir(), 'license.anm.json');
}

function getLicenseStatePath(): string {
  return path.join(getDataDir(), '.license-state.json');
}

function getInstallationIdPath(): string {
  return path.join(getDataDir(), 'installation.id');
}

function getRevocationListPath(): string {
  return path.join(getDataDir(), 'revoked-licenses.json');
}

export function isLicenseRequired(): boolean {
  return process.env.NURSERY_LICENSE_REQUIRED === 'true' || isDesktopMode();
}

export function loadPublicKeyPem(): string | null {
  const inlineEnv = process.env.NURSERY_LICENSE_PUBLIC_KEY?.trim();
  if (inlineEnv && inlineEnv.includes('BEGIN PUBLIC KEY')) {
    return inlineEnv.replace(/\\n/g, '\n');
  }

  const keyPathCandidates: string[] = [];
  if (process.env.NURSERY_LICENSE_PUBLIC_KEY_PATH?.trim()) {
    keyPathCandidates.push(path.resolve(process.env.NURSERY_LICENSE_PUBLIC_KEY_PATH.trim()));
  }
  keyPathCandidates.push(
    path.resolve(process.cwd(), 'config', 'license-public-key.pem'),
    path.resolve(path.dirname(process.argv[1] || process.cwd()), '..', 'config', 'license-public-key.pem')
  );

  for (const candidate of keyPathCandidates) {
    try {
      if (fs.existsSync(candidate)) {
        const content = fs.readFileSync(candidate, 'utf8').trim();
        if (content.includes('BEGIN PUBLIC KEY') && content.includes('END PUBLIC KEY')) {
          return content;
        }
      }
    } catch {
      // continue
    }
  }
  return null;
}

function getHardwareSeed(): string {
  const cpus = os.cpus();
  const cpuModel = cpus[0]?.model || 'generic-cpu';
  const nets = os.networkInterfaces();
  const macs: string[] = [];
  for (const list of Object.values(nets)) {
    for (const iface of list ?? []) {
      if (!iface.internal && iface.mac && iface.mac !== '00:00:00:00:00:00') {
        macs.push(iface.mac.toLowerCase());
      }
    }
  }
  macs.sort();
  return [
    os.platform(),
    os.arch(),
    os.hostname().toLowerCase(),
    cpuModel,
    macs[0] || 'no-mac',
    getCustomerId(),
  ].join('|');
}

export function getInstallationId(): string {
  const idFile = getInstallationIdPath();
  fs.mkdirSync(path.dirname(idFile), { recursive: true, mode: 0o700 });

  let salt = '';
  if (fs.existsSync(idFile)) {
    try {
      const existing = fs.readFileSync(idFile, 'utf8').trim();
      if (existing.startsWith('ANM-INST-')) {
        return existing;
      }
      salt = existing;
    } catch {
      salt = '';
    }
  }
  if (!salt) {
    salt = crypto.randomBytes(16).toString('hex');
  }
  const digest = crypto
    .createHash('sha256')
    .update(`${getHardwareSeed()}|${salt}`)
    .digest('hex')
    .toUpperCase();
  const formatted = `ANM-INST-${digest.slice(0, 4)}-${digest.slice(4, 8)}-${digest.slice(8, 12)}`;
  try {
    fs.writeFileSync(idFile, formatted + '\n', { encoding: 'utf8', mode: 0o600 });
    hardenFilePermissions(idFile);
  } catch {
    // ignore if readonly test dir
  }
  return formatted;
}

function parseSemver(v: string): [number, number, number] | null {
  const cleaned = v.trim().replace(/^v/i, '').split('-')[0];
  const parts = cleaned.split('.');
  if (parts.length < 2) return null;
  const maj = Number(parts[0]);
  const min = parts[1] === 'x' || parts[1] === '*' ? 0 : Number(parts[1]);
  const pat = !parts[2] || parts[2] === 'x' || parts[2] === '*' ? 0 : Number(parts[2]);
  if (!Number.isFinite(maj) || !Number.isFinite(min) || !Number.isFinite(pat)) return null;
  return [maj, min, pat];
}

function compareSemver(a: [number, number, number], b: [number, number, number]): number {
  if (a[0] !== b[0]) return a[0] - b[0];
  if (a[1] !== b[1]) return a[1] - b[1];
  return a[2] - b[2];
}

export function isVersionCompatible(current: string, minV: string, maxV: string): boolean {
  const cur = parseSemver(current);
  if (!cur) return true;
  if (minV && minV !== '*') {
    const min = parseSemver(minV);
    if (min && compareSemver(cur, min) < 0) return false;
  }
  if (maxV && maxV !== '*') {
    const trimmed = maxV.trim().replace(/^v/i, '');
    if (trimmed.endsWith('.x') || trimmed.endsWith('.*')) {
      const parts = trimmed.split('.');
      const maxMaj = Number(parts[0]);
      if (Number.isFinite(maxMaj) && cur[0] > maxMaj) return false;
      if (parts.length === 3 && parts[1] !== 'x' && parts[1] !== '*') {
        const maxMin = Number(parts[1]);
        if (Number.isFinite(maxMin) && cur[0] === maxMaj && cur[1] > maxMin) return false;
      }
    } else {
      const max = parseSemver(trimmed);
      if (max && compareSemver(cur, max) > 0) return false;
    }
  }
  return true;
}

export function parseLicenseInput(raw: string): SignedLicenseEnvelope {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('License key or license file content is required.');
  }

  // Compact key format: ANM1.<base64url(canonicalPayload)>.<base64url(signature)>
  if (trimmed.startsWith('ANM1.')) {
    const normalized = trimmed.replace(/\s+/g, '');
    const parts = normalized.split('.');
    if (parts.length !== 3 || !parts[1] || !parts[2]) {
      throw new Error('Malformed ANM1 license key format.');
    }
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson) as SignedLicensePayload;
    if (!payload || payload.schema !== 'anm-license-v1' || !payload.licenseId) {
      throw new Error('Invalid license payload schema.');
    }
    return { format: 'ANM1', payload, signature: parts[2] };
  }

  // Offline JSON license file (.anmlic / .json)
  const parsed = JSON.parse(trimmed) as Partial<SignedLicenseEnvelope> & { licenseKey?: string };
  if (parsed.licenseKey && typeof parsed.licenseKey === 'string') {
    return parseLicenseInput(parsed.licenseKey);
  }
  if (
    parsed.format === 'ANM1' &&
    parsed.payload &&
    parsed.payload.schema === 'anm-license-v1' &&
    typeof parsed.signature === 'string'
  ) {
    return {
      format: 'ANM1',
      payload: parsed.payload,
      signature: parsed.signature,
    };
  }
  throw new Error('Unsupported license format. Paste an ANM1 key or upload a valid .anmlic file.');
}

export function verifyEd25519Signature(payload: unknown, signatureB64Url: string, publicKeyPem: string): boolean {
  try {
    const data = Buffer.from(canonicalizeJson(payload), 'utf8');
    const sig = Buffer.from(signatureB64Url, 'base64url');
    if (sig.length !== 64) return false;
    const keyObj = crypto.createPublicKey(publicKeyPem);
    return crypto.verify(null, data, keyObj, sig);
  } catch {
    return false;
  }
}

function loadRevokedIds(publicKeyPem: string | null): Set<string> {
  const set = new Set<string>();
  const crlPath = getRevocationListPath();
  if (!publicKeyPem || !fs.existsSync(crlPath)) return set;
  try {
    const parsed = JSON.parse(fs.readFileSync(crlPath, 'utf8')) as SignedRevocationList;
    if (parsed?.schema !== 'anm-crl-v1' || !Array.isArray(parsed.revokedLicenseIds)) return set;
    const unsigned = {
      schema: parsed.schema,
      generatedAt: parsed.generatedAt,
      revokedLicenseIds: parsed.revokedLicenseIds,
    };
    if (!verifyEd25519Signature(unsigned, parsed.signature, publicKeyPem)) {
      return set;
    }
    for (const entry of parsed.revokedLicenseIds) {
      if (entry?.licenseId) set.add(entry.licenseId);
    }
  } catch {
    // ignore corrupt CRL
  }
  return set;
}

function checkAndUpdateClockState(): { tampered: boolean } {
  const statePath = getLicenseStatePath();
  const nowMs = Date.now();
  let tampered = false;
  if (fs.existsSync(statePath)) {
    try {
      const state = JSON.parse(fs.readFileSync(statePath, 'utf8')) as LicenseStateFile;
      const lastMs = Date.parse(state.lastSeenUtc);
      // Flag if system clock jumped backward more than 24 hours
      if (Number.isFinite(lastMs) && nowMs + 24 * 60 * 60 * 1000 < lastMs) {
        tampered = true;
      }
    } catch {
      // ignore
    }
  }
  if (!tampered) {
    try {
      fs.writeFileSync(
        statePath,
        JSON.stringify({ lastSeenUtc: new Date(nowMs).toISOString() }),
        { encoding: 'utf8', mode: 0o600 }
      );
      hardenFilePermissions(statePath);
    } catch {
      // ignore
    }
  }
  return { tampered };
}

export function evaluateEnvelope(
  envelope: SignedLicenseEnvelope,
  options?: { activatedAt?: string | null; checkClock?: boolean }
): LicenseEvaluation {
  const installationId = getInstallationId();
  const appVersion = getAppVersion();
  const required = isLicenseRequired();
  const desktopMode = isDesktopMode();
  const customerId = getCustomerId();
  const publicKeyPem = loadPublicKeyPem();
  const preview = `${envelope.payload.licenseId} · ${envelope.signature.slice(0, 8)}...`;

  if (!publicKeyPem) {
    return {
      valid: false,
      required,
      publicKeyConfigured: false,
      statusCode: 'PUBLIC_KEY_MISSING',
      message: 'Publisher public verification key is not configured in this build.',
      installationId,
      customerId,
      appVersion,
      desktopMode,
      daysRemaining: null,
      clockWarning: false,
      license: envelope.payload,
      activatedAt: options?.activatedAt ?? null,
      licenseKeyPreview: preview,
    };
  }

  const sigOk = verifyEd25519Signature(envelope.payload, envelope.signature, publicKeyPem);
  if (!sigOk) {
    return {
      valid: false,
      required,
      publicKeyConfigured: true,
      statusCode: 'INVALID_SIGNATURE',
      message: 'License cryptographic signature is invalid or the license was tampered with.',
      installationId,
      customerId,
      appVersion,
      desktopMode,
      daysRemaining: null,
      clockWarning: false,
      license: null,
      activatedAt: options?.activatedAt ?? null,
      licenseKeyPreview: null,
    };
  }

  const p = envelope.payload;
  const revokedSet = loadRevokedIds(publicKeyPem);
  if (p.status === 'REVOKED' || p.status === 'SUSPENDED' || revokedSet.has(p.licenseId)) {
    return {
      valid: false,
      required,
      publicKeyConfigured: true,
      statusCode: 'REVOKED',
      message: `License ${p.licenseId} has been ${p.status === 'SUSPENDED' ? 'suspended' : 'revoked'}. Contact Axiomate support.`,
      installationId,
      customerId,
      appVersion,
      desktopMode,
      daysRemaining: 0,
      clockWarning: false,
      license: p,
      activatedAt: options?.activatedAt ?? null,
      licenseKeyPreview: preview,
    };
  }

  if (Array.isArray(p.installationIds) && p.installationIds.length > 0) {
    const allowed = p.installationIds.map((id) => id.trim().toUpperCase());
    if (!allowed.includes(installationId.toUpperCase())) {
      return {
        valid: false,
        required,
        publicKeyConfigured: true,
        statusCode: 'DEVICE_MISMATCH',
        message: `This license is not authorized for Installation ID ${installationId}.`,
        installationId,
        customerId,
        appVersion,
        desktopMode,
        daysRemaining: null,
        clockWarning: false,
        license: p,
        activatedAt: options?.activatedAt ?? null,
        licenseKeyPreview: preview,
      };
    }
  }

  if (!isVersionCompatible(appVersion, p.minAppVersion, p.maxAppVersion)) {
    return {
      valid: false,
      required,
      publicKeyConfigured: true,
      statusCode: 'VERSION_INCOMPATIBLE',
      message: `License ${p.licenseId} supports versions ${p.minAppVersion} to ${p.maxAppVersion} (current: ${appVersion}).`,
      installationId,
      customerId,
      appVersion,
      desktopMode,
      daysRemaining: null,
      clockWarning: false,
      license: p,
      activatedAt: options?.activatedAt ?? null,
      licenseKeyPreview: preview,
    };
  }

  const clockState = options?.checkClock ? checkAndUpdateClockState() : { tampered: false };
  if (clockState.tampered) {
    return {
      valid: false,
      required,
      publicKeyConfigured: true,
      statusCode: 'CLOCK_TAMPERED',
      message: 'System clock appears to have been moved backward. Correct your Windows date & time to resume.',
      installationId,
      customerId,
      appVersion,
      desktopMode,
      daysRemaining: null,
      clockWarning: true,
      license: p,
      activatedAt: options?.activatedAt ?? null,
      licenseKeyPreview: preview,
    };
  }

  const today = new Date();
  const activationMs = Date.parse(`${p.activationDate}T00:00:00.000Z`);
  if (Number.isFinite(activationMs) && today.getTime() < activationMs) {
    return {
      valid: false,
      required,
      publicKeyConfigured: true,
      statusCode: 'NOT_YET_ACTIVE',
      message: `License ${p.licenseId} activates on ${p.activationDate}.`,
      installationId,
      customerId,
      appVersion,
      desktopMode,
      daysRemaining: null,
      clockWarning: false,
      license: p,
      activatedAt: options?.activatedAt ?? null,
      licenseKeyPreview: preview,
    };
  }

  const expiryMs = Date.parse(`${p.expiryDate}T23:59:59.999Z`);
  const diffDays = Number.isFinite(expiryMs)
    ? Math.ceil((expiryMs - today.getTime()) / (1000 * 60 * 60 * 24))
    : 0;

  if (diffDays <= 0) {
    return {
      valid: false,
      required,
      publicKeyConfigured: true,
      statusCode: 'EXPIRED',
      message: `License ${p.licenseId} expired on ${p.expiryDate}. Please activate a renewed license key.`,
      installationId,
      customerId,
      appVersion,
      desktopMode,
      daysRemaining: 0,
      clockWarning: false,
      license: p,
      activatedAt: options?.activatedAt ?? null,
      licenseKeyPreview: preview,
    };
  }

  const expiringSoon = diffDays <= 30;
  return {
    valid: true,
    required,
    publicKeyConfigured: true,
    statusCode: expiringSoon ? 'EXPIRING_SOON' : 'ACTIVE',
    message: expiringSoon
      ? `License is active and expires in ${diffDays} day(s) (${p.expiryDate}).`
      : `License is active until ${p.expiryDate}.`,
    installationId,
    customerId,
    appVersion,
    desktopMode,
    daysRemaining: diffDays,
    clockWarning: false,
    license: p,
    activatedAt: options?.activatedAt ?? null,
    licenseKeyPreview: preview,
  };
}

export function getLicenseStatus(): LicenseEvaluation {
  const installationId = getInstallationId();
  const appVersion = getAppVersion();
  const required = isLicenseRequired();
  const desktopMode = isDesktopMode();
  const customerId = getCustomerId();
  const publicKeyConfigured = Boolean(loadPublicKeyPem());
  const licPath = getLicenseFilePath();

  if (!fs.existsSync(licPath)) {
    return {
      valid: false,
      required,
      publicKeyConfigured,
      statusCode: publicKeyConfigured ? 'UNACTIVATED' : 'PUBLIC_KEY_MISSING',
      message: publicKeyConfigured
        ? 'No license activated yet. Enter a signed license key or upload an offline .anmlic file.'
        : 'Publisher public verification key is not configured yet. Run the publisher CLI init-keys before customer activation.',
      installationId,
      customerId,
      appVersion,
      desktopMode,
      daysRemaining: null,
      clockWarning: false,
      license: null,
      activatedAt: null,
      licenseKeyPreview: null,
    };
  }

  try {
    const stored = JSON.parse(fs.readFileSync(licPath, 'utf8')) as StoredLicenseRecord;
    if (!stored?.envelope?.payload || !stored?.envelope?.signature) {
      return {
        valid: false,
        required,
        publicKeyConfigured,
        statusCode: 'INVALID_SIGNATURE',
        message: 'Stored license file is corrupted or unreadable.',
        installationId,
        customerId,
        appVersion,
        desktopMode,
        daysRemaining: null,
        clockWarning: false,
        license: null,
        activatedAt: null,
        licenseKeyPreview: null,
      };
    }
    return evaluateEnvelope(stored.envelope, {
      activatedAt: stored.activatedAt,
      checkClock: true,
    });
  } catch {
    return {
      valid: false,
      required,
      publicKeyConfigured,
      statusCode: 'INVALID_SIGNATURE',
      message: 'Stored license file could not be parsed.',
      installationId,
      customerId,
      appVersion,
      desktopMode,
      daysRemaining: null,
      clockWarning: false,
      license: null,
      activatedAt: null,
      licenseKeyPreview: null,
    };
  }
}

export async function activateLicense(input: {
  licenseInput: string;
  customerName?: string;
  nurseryName?: string;
  userId?: number | null;
}): Promise<LicenseEvaluation> {
  const envelope = parseLicenseInput(input.licenseInput);
  const evaluation = evaluateEnvelope(envelope, { checkClock: false });
  if (!evaluation.valid) {
    throw new Error(evaluation.message);
  }

  // Optional sanity check if customer supplied names during activation
  const p = envelope.payload;
  const record: StoredLicenseRecord = {
    envelope,
    activatedAt: new Date().toISOString(),
    boundInstallationId: evaluation.installationId,
    submittedCustomerName: (input.customerName || p.customerName).trim(),
    submittedNurseryName: (input.nurseryName || p.nurseryName).trim(),
  };

  const licPath = getLicenseFilePath();
  const tempPath = `${licPath}.tmp`;
  fs.mkdirSync(path.dirname(licPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(tempPath, JSON.stringify(record, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tempPath, licPath);
  hardenFilePermissions(licPath);

  // Initialize monotonic clock marker on activation
  checkAndUpdateClockState();

  await logAudit(
    input.userId ?? null,
    'LICENSE_ACTIVATE',
    'license',
    null,
    `Activated license ${p.licenseId} for ${p.nurseryName} (expires ${p.expiryDate})`
  );

  return getLicenseStatus();
}

export function importSignedRevocationList(rawJson: string): { count: number; generatedAt: string } {
  const publicKeyPem = loadPublicKeyPem();
  if (!publicKeyPem) {
    throw new Error('Publisher public verification key is not configured.');
  }
  const parsed = JSON.parse(rawJson) as SignedRevocationList;
  if (parsed?.schema !== 'anm-crl-v1' || !Array.isArray(parsed.revokedLicenseIds) || !parsed.signature) {
    throw new Error('Invalid revocation list format.');
  }
  const unsigned = {
    schema: parsed.schema,
    generatedAt: parsed.generatedAt,
    revokedLicenseIds: parsed.revokedLicenseIds,
  };
  if (!verifyEd25519Signature(unsigned, parsed.signature, publicKeyPem)) {
    throw new Error('Revocation list signature verification failed.');
  }
  const crlPath = getRevocationListPath();
  fs.mkdirSync(path.dirname(crlPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(crlPath, JSON.stringify(parsed, null, 2), { encoding: 'utf8', mode: 0o600 });
  hardenFilePermissions(crlPath);
  return { count: parsed.revokedLicenseIds.length, generatedAt: parsed.generatedAt };
}

export function requireActiveLicense(req: Request, res: Response, next: NextFunction): void {
  if (!isLicenseRequired()) {
    next();
    return;
  }
  const p = req.path;
  if (
    p === '/health' ||
    p.startsWith('/license') ||
    p === '/auth/status'
  ) {
    next();
    return;
  }
  const status = getLicenseStatus();
  if (!status.valid) {
    res.status(403).json({
      error: status.message,
      licenseStatus: status.statusCode,
      licenseRequired: true,
    });
    return;
  }
  next();
}

export function registerLicenseRoutes(app: Express): void {
  app.get('/api/license/status', (_req, res) => {
    res.json(getLicenseStatus());
  });

  app.post('/api/license/activate', async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const licenseInput =
      typeof body.licenseKey === 'string' && body.licenseKey.trim()
        ? body.licenseKey
        : typeof body.licenseFileContent === 'string'
          ? body.licenseFileContent
          : '';
    try {
      const status = await activateLicense({
        licenseInput,
        customerName: typeof body.customerName === 'string' ? body.customerName : undefined,
        nurseryName: typeof body.nurseryName === 'string' ? body.nurseryName : undefined,
        userId: null,
      });
      res.status(200).json({ ok: true, status });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'License activation failed.' });
    }
  });

  app.post('/api/license/revocation-list', requireSuperAdmin, async (req: AuthenticatedRequest, res: Response) => {
    if (req.user?.role !== 'OWNER') {
      res.status(403).json({ error: 'Only the nursery owner can import a revocation list.' });
      return;
    }
    try {
      const raw =
        typeof req.body?.crlContent === 'string'
          ? req.body.crlContent
          : JSON.stringify(req.body ?? {});
      const result = importSignedRevocationList(raw);
      await logAudit(req.user?.id || null, 'LICENSE_CRL', 'license', null, `Imported signed revocation list (${result.count} entries)`);
      res.json({ ok: true, ...result, status: getLicenseStatus() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid revocation list.' });
    }
  });

  app.delete('/api/license', requireSuperAdmin, async (req: AuthenticatedRequest, res: Response) => {
    if (req.user?.role !== 'OWNER') {
      res.status(403).json({ error: 'Only the nursery owner can remove the license.' });
      return;
    }
    const licPath = getLicenseFilePath();
    if (fs.existsSync(licPath)) {
      fs.unlinkSync(licPath);
    }
    await logAudit(req.user?.id || null, 'LICENSE_REMOVE', 'license', null, 'Removed stored license file');
    res.json({ ok: true, status: getLicenseStatus() });
  });
}
