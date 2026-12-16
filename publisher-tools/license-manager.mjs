#!/usr/bin/env node
/**
 * AXIOMATE PUBLISHER-SIDE LICENSE MANAGEMENT UTILITY (ANM)
 *
 * SECURITY NOTICE:
 *   This tool is STRICTLY for the software publisher (Axiomate).
 *   It is excluded from customer installers via electron-builder.yml (!publisher-tools/**).
 *   NEVER distribute publisher-tools/private/ or the Ed25519 private signing key to customers.
 *
 * Requires: Node.js >= 22, mysql2, and the shared DB_* environment variables.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const PRIVATE_DIR = process.env.ANM_PUBLISHER_DIR
  ? path.resolve(process.env.ANM_PUBLISHER_DIR)
  : path.join(__dirname, 'private');
const PRIVATE_KEY_PATH = path.join(PRIVATE_DIR, 'publisher-private.pem');
const PUBLIC_KEY_PATH = path.join(PRIVATE_DIR, 'publisher-public.pem');
const APP_PUBLIC_KEY_TARGET = path.join(REPO_ROOT, 'config', 'license-public-key.pem');

function canonicalizeJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalizeJson(v)).join(',')}]`;
  }
  const entries = Object.entries(value)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalizeJson(v)}`).join(',')}}`;
}

function parseFlags(argv) {
  const flags = {};
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (tok.startsWith('--')) {
      const key = tok.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        flags[key] = true;
      } else {
        flags[key] = next;
        i++;
      }
    } else {
      positionals.push(tok);
    }
  }
  return { flags, positionals };
}

function ensurePrivateDir() {
  fs.mkdirSync(PRIVATE_DIR, { recursive: true, mode: 0o700 });
}

async function openRegistry() {
  ensurePrivateDir();
  const databaseHost = process.env.DB_HOST?.trim();
  const databaseName = process.env.DB_NAME?.trim() || process.env.DB_DATABASE?.trim();
  const databaseUser = process.env.DB_USER?.trim() || process.env.DB_USERNAME?.trim();
  const databasePassword = process.env.DB_PASSWORD ?? '';
  const databasePort = Number(process.env.DB_PORT || 3306);
  const databaseSslSetting = process.env.DB_SSL?.trim().toLowerCase();
  const databaseSslCa = process.env.DB_SSL_CA?.replace(/\\n/g, '\n').trim();
  const isProduction = process.env.NODE_ENV === 'production';
  const databaseSslEnabled = isProduction || databaseSslSetting === 'true';

  if (!databaseHost || !databaseName || !databaseUser) {
    throw new Error('Set DB_HOST, DB_NAME (or DB_DATABASE), and DB_USER (or DB_USERNAME).');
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
  if (databaseSslSetting && !['true', 'false'].includes(databaseSslSetting)) {
    throw new Error('DB_SSL must be set to true or false.');
  }
  if (isProduction && databaseSslSetting === 'false') {
    throw new Error('DB_SSL cannot be disabled in production.');
  }

  const db = await mysql.createConnection({
    host: databaseHost,
    port: databasePort,
    database: databaseName,
    user: databaseUser,
    password: databasePassword,
    charset: 'utf8mb4',
    dateStrings: true,
    ssl: databaseSslEnabled
      ? { rejectUnauthorized: true, ...(databaseSslCa ? { ca: databaseSslCa } : {}) }
      : undefined,
  });
  const schemaStatements = [
    `CREATE TABLE IF NOT EXISTS publisher_customers (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      customer_code VARCHAR(32) NOT NULL UNIQUE,
      customer_name VARCHAR(255) NOT NULL,
      nursery_name VARCHAR(255) NOT NULL,
      mobile VARCHAR(64) NOT NULL DEFAULT '',
      email VARCHAR(255) NOT NULL DEFAULT '',
      city VARCHAR(255) NOT NULL DEFAULT '',
      notes TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS publisher_licenses (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      license_id VARCHAR(64) NOT NULL UNIQUE,
      customer_id BIGINT UNSIGNED NOT NULL,
      edition VARCHAR(32) NOT NULL DEFAULT 'PRO',
      status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE',
      issued_at DATETIME NOT NULL,
      activation_date DATE NOT NULL,
      expiry_date DATE NOT NULL,
      max_devices INT NOT NULL DEFAULT 1,
      installation_ids_json LONGTEXT NOT NULL,
      min_app_version VARCHAR(64) NOT NULL DEFAULT '1.0.0',
      max_app_version VARCHAR(64) NOT NULL DEFAULT '1.x',
      reissue_of VARCHAR(64),
      license_key LONGTEXT NOT NULL,
      payload_json LONGTEXT NOT NULL,
      signature VARCHAR(256) NOT NULL,
      revoked_at DATETIME NULL,
      revoke_reason VARCHAR(2000) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CONSTRAINT publisher_licenses_customer_fk
        FOREIGN KEY (customer_id) REFERENCES publisher_customers(id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
    `CREATE TABLE IF NOT EXISTS publisher_software_versions (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      version VARCHAR(64) NOT NULL UNIQUE,
      release_date DATE NOT NULL,
      release_notes TEXT NOT NULL,
      download_url VARCHAR(2048) NOT NULL DEFAULT '',
      package_sha256 VARCHAR(128) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  ];
  try {
    for (const statement of schemaStatements) {
      await db.query(statement);
    }
  } catch (err) {
    await db.end();
    throw err;
  }
  return db;
}

async function queryAll(db, sql, params = []) {
  const [rows] = await db.execute(sql, params);
  return rows;
}

async function queryOne(db, sql, params = []) {
  const rows = await queryAll(db, sql, params);
  return rows[0];
}

async function execute(db, sql, params = []) {
  const [result] = await db.execute(sql, params);
  return result;
}

function requirePrivateKey() {
  if (!fs.existsSync(PRIVATE_KEY_PATH)) {
    throw new Error(
      `Publisher private key not found at ${PRIVATE_KEY_PATH}. Run: node publisher-tools/license-manager.mjs init-keys`
    );
  }
  return crypto.createPrivateKey(fs.readFileSync(PRIVATE_KEY_PATH, 'utf8'));
}

function signPayload(payload) {
  const privateKey = requirePrivateKey();
  const data = Buffer.from(canonicalizeJson(payload), 'utf8');
  return crypto.sign(null, data, privateKey).toString('base64url');
}

function buildCompactKey(payload, signature) {
  const encodedPayload = Buffer.from(canonicalizeJson(payload), 'utf8').toString('base64url');
  return `ANM1.${encodedPayload}.${signature}`;
}

function buildLicenseFileObject(payload, signature, licenseKey) {
  return {
    format: 'ANM1',
    payload,
    signature,
    licenseKey,
  };
}

async function nextLicenseId(db) {
  const year = new Date().getUTCFullYear();
  const row = await queryOne(db, 'SELECT COUNT(*) AS cnt FROM publisher_licenses');
  let seq = Number(row?.cnt ?? 0) + 1;
  while (true) {
    const candidate = `LIC-${year}-${String(seq).padStart(4, '0')}`;
    const exists = await queryOne(db, 'SELECT 1 FROM publisher_licenses WHERE license_id = ?', [candidate]);
    if (!exists) return candidate;
    seq += 1;
  }
}

async function nextCustomerCode(db) {
  const row = await queryOne(db, 'SELECT COUNT(*) AS cnt FROM publisher_customers');
  let seq = Number(row?.cnt ?? 0) + 1;
  while (true) {
    const candidate = `CUST-${String(seq).padStart(4, '0')}`;
    const exists = await queryOne(db, 'SELECT 1 FROM publisher_customers WHERE customer_code = ?', [candidate]);
    if (!exists) return candidate;
    seq += 1;
  }
}

function validateIsoDate(s, label) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s || ''))) {
    throw new Error(`${label} must be in YYYY-MM-DD format.`);
  }
  return String(s);
}

function toMysqlDatetime(isoTimestamp) {
  return String(isoTimestamp).slice(0, 19).replace('T', ' ');
}

function toIsoTimestamp(mysqlDatetime) {
  const value = String(mysqlDatetime);
  if (value.includes('T')) return value;
  return `${value.replace(' ', 'T')}.000Z`;
}

function csvEscape(v) {
  const s = String(v ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function printHelp() {
  console.log(`
Axiomate My Nursery (ANM) — Publisher License Manager

Usage:
  node publisher-tools/license-manager.mjs <command> [options]

Commands:
  init-keys [--force] [--no-sync-app]
      Generate Ed25519 publisher signing keypair in private directory.
      Copies ONLY the public key to config/license-public-key.pem unless --no-sync-app.

  customer add --name "<Name>" --nursery "<Nursery>" [--mobile "..."] [--email "..."] [--city "..."]
      Register a new nursery customer.

  customer list
      List all registered customers.

  issue --customer-id <id|CUST-XXXX> --expires <YYYY-MM-DD>
        [--activation <YYYY-MM-DD>] [--devices 1] [--install-id <ANM-INST-...[,...]>]
        [--edition STANDARD|PRO|ENTERPRISE] [--min-version 1.0.0] [--max-version 1.x]
        [--out <path.anmlic>]
      Issue and Ed25519-sign a new customer license.

  list [--status ACTIVE|REVOKED|EXPIRED]
      List issued licenses.

  renew --license-id <LIC-...> --expires <YYYY-MM-DD> [--out <path.anmlic>]
      Renew an existing license and produce a re-signed key & file.

  revoke --license-id <LIC-...> [--reason "..."] [--export-crl <revoked.json>]
      Revoke a license and optionally write a signed revocation list.

  reissue --license-id <LIC-...> [--install-id <ANM-INST-...>] [--devices <n>]
          [--expires <YYYY-MM-DD>] [--out <path.anmlic>]
      Revoke the previous license and issue a replacement linked via reissueOf.

  crl --out <revoked-licenses.json>
      Export a signed revocation list containing all revoked licenses.

  verify (--key "<ANM1...>" | --file <path.anmlic>) [--public-key <path.pem>]
      Verify an offline license signature and inspect payload.

  version add --version <x.y.z> [--date YYYY-MM-DD] [--notes "..."] [--url "..."] [--sha256 "..."]
  version list
      Track published desktop releases.

  sign-manifest --file <update-manifest.json> --out <signed-manifest.json>
      Sign a software update manifest with the publisher Ed25519 private key.

  export --format csv|json --out <file>
      Export all customer and license records.
`);
}

async function exportSignedCrl(db, outPath) {
  const rows = await queryAll(
    db,
    "SELECT license_id, revoked_at, revoke_reason FROM publisher_licenses WHERE status = 'REVOKED' ORDER BY revoked_at DESC"
  );
  const unsigned = {
    schema: 'anm-crl-v1',
    generatedAt: new Date().toISOString(),
    revokedLicenseIds: rows.map((r) => ({
      licenseId: r.license_id,
      revokedAt: r.revoked_at ? toIsoTimestamp(r.revoked_at) : new Date().toISOString(),
      reason: r.revoke_reason || '',
    })),
  };
  const signature = signPayload(unsigned);
  const full = { ...unsigned, signature };
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(path.resolve(outPath), JSON.stringify(full, null, 2), 'utf8');
  return full;
}

async function main() {
  const { flags, positionals } = parseFlags(process.argv.slice(2));
  const cmd = positionals[0];
  const sub = positionals[1];

  if (!cmd || cmd === 'help' || flags.help) {
    printHelp();
    return;
  }

  if (cmd === 'init-keys') {
    ensurePrivateDir();
    if (fs.existsSync(PRIVATE_KEY_PATH) && !flags.force) {
      throw new Error(`Keys already exist at ${PRIVATE_KEY_PATH}. Pass --force to overwrite (WARNING: invalidates prior licenses).`);
    }
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    fs.writeFileSync(PRIVATE_KEY_PATH, privateKey, { encoding: 'utf8', mode: 0o600 });
    fs.writeFileSync(PUBLIC_KEY_PATH, publicKey, { encoding: 'utf8', mode: 0o644 });
    if (process.platform !== 'win32') {
      fs.chmodSync(PRIVATE_KEY_PATH, 0o600);
    }
    if (!flags['no-sync-app']) {
      fs.mkdirSync(path.dirname(APP_PUBLIC_KEY_TARGET), { recursive: true });
      fs.writeFileSync(APP_PUBLIC_KEY_TARGET, publicKey, 'utf8');
    }
    console.log(JSON.stringify({
      ok: true,
      privateKeyPath: PRIVATE_KEY_PATH,
      publicKeyPath: PUBLIC_KEY_PATH,
      syncedAppPublicKey: !flags['no-sync-app'] ? APP_PUBLIC_KEY_TARGET : null,
    }, null, 2));
    return;
  }

  if (cmd === 'verify') {
    const pubPath = flags['public-key'] ? path.resolve(String(flags['public-key'])) : PUBLIC_KEY_PATH;
    if (!fs.existsSync(pubPath)) {
      throw new Error(`Public key not found at ${pubPath}`);
    }
    const pubKey = crypto.createPublicKey(fs.readFileSync(pubPath, 'utf8'));
    let raw = '';
    if (flags.file) {
      raw = fs.readFileSync(path.resolve(String(flags.file)), 'utf8').trim();
    } else if (flags.key) {
      raw = String(flags.key).trim();
    } else {
      throw new Error('Provide --key or --file.');
    }
    let payload;
    let signature;
    if (raw.startsWith('ANM1.')) {
      const parts = raw.replace(/\s+/g, '').split('.');
      payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      signature = parts[2];
    } else {
      const obj = JSON.parse(raw);
      payload = obj.payload;
      signature = obj.signature;
    }
    const ok = crypto.verify(
      null,
      Buffer.from(canonicalizeJson(payload), 'utf8'),
      pubKey,
      Buffer.from(signature, 'base64url')
    );
    console.log(JSON.stringify({ signatureValid: ok, payload }, null, 2));
    if (!ok) process.exitCode = 1;
    return;
  }

  if (cmd === 'sign-manifest') {
    if (!flags.file) throw new Error('Provide --file <manifest.json>');
    const manifest = JSON.parse(fs.readFileSync(path.resolve(String(flags.file)), 'utf8'));
    delete manifest.signature;
    const signature = signPayload(manifest);
    const signed = { ...manifest, signature };
    if (flags.out) {
      fs.writeFileSync(path.resolve(String(flags.out)), JSON.stringify(signed, null, 2), 'utf8');
    }
    console.log(JSON.stringify(signed, null, 2));
    return;
  }

  const db = await openRegistry();
  try {
    if (cmd === 'customer' && sub === 'add') {
      const name = String(flags.name || '').trim();
      const nursery = String(flags.nursery || '').trim();
      if (!name || !nursery) throw new Error('--name and --nursery are required.');
      const code = await nextCustomerCode(db);
      const res = await execute(
        db,
        `INSERT INTO publisher_customers (customer_code, customer_name, nursery_name, mobile, email, city, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          code,
          name,
          nursery,
          String(flags.mobile || ''),
          String(flags.email || ''),
          String(flags.city || ''),
          String(flags.notes || ''),
        ]
      );
      console.log(JSON.stringify({ id: Number(res.insertId), customerCode: code, name, nursery }, null, 2));
      return;
    }

    if (cmd === 'customer' && sub === 'list') {
      const rows = await queryAll(db, 'SELECT * FROM publisher_customers ORDER BY id DESC');
      console.log(JSON.stringify(rows, null, 2));
      return;
    }

    if (cmd === 'issue') {
      const custRef = String(flags['customer-id'] || '').trim();
      if (!custRef) throw new Error('--customer-id is required.');
      const customer = await queryOne(
        db,
        'SELECT * FROM publisher_customers WHERE id = ? OR customer_code = ?',
        [Number(custRef) || -1, custRef]
      );
      if (!customer) throw new Error(`Customer not found: ${custRef}`);

      const expiryDate = validateIsoDate(flags.expires, '--expires');
      const activationDate = flags.activation
        ? validateIsoDate(flags.activation, '--activation')
        : new Date().toISOString().slice(0, 10);
      const maxDevices = Math.max(1, Number(flags.devices || 1));
      const edition = ['STANDARD', 'PRO', 'ENTERPRISE'].includes(String(flags.edition || 'PRO').toUpperCase())
        ? String(flags.edition || 'PRO').toUpperCase()
        : 'PRO';
      const installationIds = flags['install-id']
        ? String(flags['install-id'])
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean)
        : [];
      if (installationIds.length > maxDevices) {
        throw new Error(`Provided ${installationIds.length} installation IDs, exceeding --devices ${maxDevices}.`);
      }

      const licenseId = await nextLicenseId(db);
      const issuedAt = new Date().toISOString();
      const payload = {
        schema: 'anm-license-v1',
        licenseId,
        customerCode: customer.customer_code,
        customerName: customer.customer_name,
        nurseryName: customer.nursery_name,
        edition,
        status: 'ACTIVE',
        issuedAt,
        activationDate,
        expiryDate,
        maxDevices,
        installationIds,
        minAppVersion: String(flags['min-version'] || '1.0.0'),
        maxAppVersion: String(flags['max-version'] || '1.x'),
        reissueOf: null,
      };
      const signature = signPayload(payload);
      const licenseKey = buildCompactKey(payload, signature);

      await execute(
        db,
        `INSERT INTO publisher_licenses (
           license_id, customer_id, edition, status, issued_at, activation_date, expiry_date,
           max_devices, installation_ids_json, min_app_version, max_app_version, reissue_of,
           license_key, payload_json, signature
         ) VALUES (?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
        [
          licenseId,
          customer.id,
          edition,
          toMysqlDatetime(issuedAt),
          activationDate,
          expiryDate,
          maxDevices,
          JSON.stringify(installationIds),
          payload.minAppVersion,
          payload.maxAppVersion,
          licenseKey,
          JSON.stringify(payload),
          signature,
        ]
      );

      if (flags.out) {
        const outPath = path.resolve(String(flags.out));
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, JSON.stringify(buildLicenseFileObject(payload, signature, licenseKey), null, 2), 'utf8');
      }

      console.log(JSON.stringify({ licenseId, customerCode: customer.customer_code, expiryDate, licenseKey, outFile: flags.out || null }, null, 2));
      return;
    }

    if (cmd === 'list') {
      const statusFilter = flags.status ? String(flags.status).toUpperCase() : null;
      const rows = await queryAll(
        db,
        `SELECT l.license_id, c.customer_code, c.customer_name, c.nursery_name, l.edition, l.status,
                  l.activation_date, l.expiry_date, l.max_devices, l.installation_ids_json, l.reissue_of
           FROM publisher_licenses l JOIN publisher_customers c ON c.id = l.customer_id
           ORDER BY l.id DESC`
      );
      const today = new Date().toISOString().slice(0, 10);
      const filtered = statusFilter
        ? rows.filter((r) => {
            if (statusFilter === 'EXPIRED') return r.status === 'ACTIVE' && r.expiry_date < today;
            return r.status === statusFilter;
          })
        : rows;
      console.log(JSON.stringify(filtered, null, 2));
      return;
    }

    if (cmd === 'renew') {
      const licId = String(flags['license-id'] || '').trim();
      const newExpiry = validateIsoDate(flags.expires, '--expires');
      const existing = await queryOne(db, 'SELECT * FROM publisher_licenses WHERE license_id = ?', [licId]);
      if (!existing) throw new Error(`License not found: ${licId}`);
      if (existing.status === 'REVOKED') throw new Error(`Cannot renew revoked license ${licId}. Use reissue instead.`);

      const payload = JSON.parse(existing.payload_json);
      payload.expiryDate = newExpiry;
      payload.issuedAt = new Date().toISOString();
      const signature = signPayload(payload);
      const licenseKey = buildCompactKey(payload, signature);

      await execute(
        db,
        `UPDATE publisher_licenses SET expiry_date = ?, issued_at = ?, payload_json = ?, signature = ?, license_key = ? WHERE license_id = ?`,
        [newExpiry, toMysqlDatetime(payload.issuedAt), JSON.stringify(payload), signature, licenseKey, licId]
      );

      if (flags.out) {
        const outPath = path.resolve(String(flags.out));
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, JSON.stringify(buildLicenseFileObject(payload, signature, licenseKey), null, 2), 'utf8');
      }

      console.log(JSON.stringify({ ok: true, licenseId: licId, expiryDate: newExpiry, licenseKey }, null, 2));
      return;
    }

    if (cmd === 'revoke') {
      const licId = String(flags['license-id'] || '').trim();
      const reason = String(flags.reason || 'Revoked by publisher');
      const existing = await queryOne(db, 'SELECT * FROM publisher_licenses WHERE license_id = ?', [licId]);
      if (!existing) throw new Error(`License not found: ${licId}`);
      const revokedAt = new Date().toISOString();
      await execute(
        db,
        "UPDATE publisher_licenses SET status = 'REVOKED', revoked_at = ?, revoke_reason = ? WHERE license_id = ?",
        [toMysqlDatetime(revokedAt), reason, licId]
      );
      let crlFile = null;
      if (flags['export-crl']) {
        await exportSignedCrl(db, String(flags['export-crl']));
        crlFile = path.resolve(String(flags['export-crl']));
      }
      console.log(JSON.stringify({ ok: true, licenseId: licId, status: 'REVOKED', revokedAt, reason, crlFile }, null, 2));
      return;
    }

    if (cmd === 'reissue') {
      const oldId = String(flags['license-id'] || '').trim();
      const existing = await queryOne(db, 'SELECT * FROM publisher_licenses WHERE license_id = ?', [oldId]);
      if (!existing) throw new Error(`License not found: ${oldId}`);

      const oldPayload = JSON.parse(existing.payload_json);
      const newId = await nextLicenseId(db);
      const issuedAt = new Date().toISOString();
      const expiryDate = flags.expires ? validateIsoDate(flags.expires, '--expires') : oldPayload.expiryDate;
      const maxDevices = flags.devices ? Math.max(1, Number(flags.devices)) : oldPayload.maxDevices;
      const installationIds = flags['install-id']
        ? String(flags['install-id']).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
        : oldPayload.installationIds;

      const payload = {
        ...oldPayload,
        licenseId: newId,
        status: 'ACTIVE',
        issuedAt,
        expiryDate,
        maxDevices,
        installationIds,
        reissueOf: oldId,
      };
      const signature = signPayload(payload);
      const licenseKey = buildCompactKey(payload, signature);

      await db.beginTransaction();
      try {
        await execute(
          db,
          "UPDATE publisher_licenses SET status = 'REVOKED', revoked_at = ?, revoke_reason = ? WHERE license_id = ?",
          [toMysqlDatetime(issuedAt), `Reissued as ${newId}`, oldId]
        );
        await execute(
          db,
          `INSERT INTO publisher_licenses (
             license_id, customer_id, edition, status, issued_at, activation_date, expiry_date,
             max_devices, installation_ids_json, min_app_version, max_app_version, reissue_of,
             license_key, payload_json, signature
           ) VALUES (?, ?, ?, 'ACTIVE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            newId,
            existing.customer_id,
            payload.edition,
            toMysqlDatetime(issuedAt),
            payload.activationDate,
            expiryDate,
            maxDevices,
            JSON.stringify(installationIds),
            payload.minAppVersion,
            payload.maxAppVersion,
            oldId,
            licenseKey,
            JSON.stringify(payload),
            signature,
          ]
        );
        await db.commit();
      } catch (err) {
        await db.rollback();
        throw err;
      }

      if (flags.out) {
        const outPath = path.resolve(String(flags.out));
        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fs.writeFileSync(outPath, JSON.stringify(buildLicenseFileObject(payload, signature, licenseKey), null, 2), 'utf8');
      }
      console.log(JSON.stringify({ ok: true, revokedLicenseId: oldId, newLicenseId: newId, expiryDate, licenseKey }, null, 2));
      return;
    }

    if (cmd === 'crl') {
      if (!flags.out) throw new Error('--out <path.json> is required.');
      const crl = await exportSignedCrl(db, String(flags.out));
      console.log(JSON.stringify({ ok: true, out: path.resolve(String(flags.out)), revokedCount: crl.revokedLicenseIds.length }, null, 2));
      return;
    }

    if (cmd === 'version' && sub === 'add') {
      const version = String(flags.version || '').trim();
      if (!version) throw new Error('--version is required.');
      const releaseDate = flags.date ? validateIsoDate(flags.date, '--date') : new Date().toISOString().slice(0, 10);
      await execute(
        db,
        `INSERT INTO publisher_software_versions (version, release_date, release_notes, download_url, package_sha256)
         VALUES (?, ?, ?, ?, ?)`,
        [
          version,
          releaseDate,
          String(flags.notes || ''),
          String(flags.url || ''),
          String(flags.sha256 || ''),
        ]
      );
      console.log(JSON.stringify({ ok: true, version, releaseDate }, null, 2));
      return;
    }

    if (cmd === 'version' && sub === 'list') {
      console.log(JSON.stringify(await queryAll(db, 'SELECT * FROM publisher_software_versions ORDER BY id DESC'), null, 2));
      return;
    }

    if (cmd === 'export') {
      const format = String(flags.format || 'json').toLowerCase();
      const out = flags.out ? path.resolve(String(flags.out)) : null;
      if (!out) throw new Error('--out <filepath> is required.');
      const rows = await queryAll(
        db,
        `SELECT l.license_id, c.customer_code, c.customer_name, c.nursery_name, c.mobile, c.city,
                l.edition, l.status, l.activation_date, l.expiry_date, l.max_devices,
                l.installation_ids_json, l.min_app_version, l.max_app_version, l.reissue_of, l.revoked_at, l.revoke_reason
         FROM publisher_licenses l JOIN publisher_customers c ON c.id = l.customer_id
         ORDER BY l.id DESC`
      );
      fs.mkdirSync(path.dirname(out), { recursive: true });
      if (format === 'csv') {
        const headers = [
          'license_id', 'customer_code', 'customer_name', 'nursery_name', 'mobile', 'city',
          'edition', 'status', 'activation_date', 'expiry_date', 'max_devices',
          'installation_ids_json', 'min_app_version', 'max_app_version', 'reissue_of', 'revoked_at', 'revoke_reason',
        ];
        const lines = [headers.join(','), ...rows.map((r) => headers.map((h) => csvEscape(r[h])).join(','))];
        fs.writeFileSync(out, lines.join('\n') + '\n', 'utf8');
      } else {
        fs.writeFileSync(out, JSON.stringify(rows, null, 2), 'utf8');
      }
      console.log(JSON.stringify({ ok: true, format, count: rows.length, out }, null, 2));
      return;
    }

    throw new Error(`Unknown command: ${cmd}. Run with --help for usage.`);
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error('ERROR:', err instanceof Error ? err.message : err);
  process.exit(1);
});
