import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { getDb, logAudit, runWithNurseryContext } from './db.ts';
import {
  getAuthorizedSessionRole,
  getSessionRoleForMembership,
  hasNurseryManagementAccess,
  hasSuperAdminAccess,
} from './nurseryMemberships.ts';
import { hasValidPasswordLength } from './passwordPolicy.ts';

function getSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (!envSecret || envSecret.length < 32) {
    throw new Error('SESSION_SECRET must be configured with at least 32 characters.');
  }
  return envSecret;
}

export function hashPassword(password: string): string {
  if (password.length > 1024) {
    throw new Error('Password is too long.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (password.length > 1024) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface AuthUserPayload {
  id: number;
  username: string;
  name: string;
  role: string;
  nurseryId: number | null;
  exp: number;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUserPayload;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUserPayload;
    }
  }
}

export function signToken(user: {
  id: number;
  username: string;
  name: string;
  role: string;
  nurseryId: number | null;
}): string {
  const payload: AuthUserPayload = {
    id: user.id,
    username: user.username,
    name: user.name,
    role: user.role,
    nurseryId: user.nurseryId,
    exp: Date.now() + 1000 * 60 * 60 * 24 * 7, // 7 days
  };
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export function verifyToken(token: string): AuthUserPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  if (!data || !sig) return null;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as AuthUserPayload;
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

// Simple in-memory login rate limiter (max 15 attempts per 15 mins per IP)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  for (const [attemptIp, entry] of loginAttempts) {
    if (now > entry.resetAt) loginAttempts.delete(attemptIp);
  }
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (entry.count >= 15) return false;
  entry.count += 1;
  return true;
}

export function clearRateLimit(ip: string): void {
  loginAttempts.delete(ip);
}

export async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid' });
    return;
  }
  if (payload.id > 0) {
    const dbUser = await getDb()
      .prepare(
        `SELECT u.id, u.username, u.name, u.role, u.is_active, u.nursery_id,
                n.status AS nursery_status, m.user_id AS membership_user_id,
                m.nursery_id AS membership_nursery_id, m.role AS membership_role
         FROM users u LEFT JOIN nurseries n ON n.id = ?
         LEFT JOIN nursery_memberships m ON m.user_id = u.id AND m.nursery_id = ?
         WHERE u.id = ?`
      )
      .get(payload.nurseryId, payload.nurseryId, payload.id) as
      | {
          id: number;
          username: string;
          name: string;
          role: string;
          is_active: number;
          nursery_id: number | null;
          nursery_status: string | null;
          membership_user_id: number | null;
          membership_nursery_id: number | null;
          membership_role: string | null;
        }
      | undefined;
    if (!dbUser || dbUser.is_active !== 1) {
      res.status(401).json({ error: 'User account inactive' });
      return;
    }
    if (dbUser.role === 'super_admin' && (dbUser.nursery_id !== null || payload.nurseryId !== null)) {
      res.status(403).json({ error: 'Super Admin sessions cannot be scoped to a nursery.' });
      return;
    }
    const membershipRole = getAuthorizedSessionRole(dbUser.id, payload.nurseryId, {
      userId: dbUser.membership_user_id,
      nurseryId: dbUser.membership_nursery_id,
      role: dbUser.membership_role,
      nurseryStatus: dbUser.nursery_status,
    });
    if (dbUser.role !== 'super_admin' && !membershipRole) {
      res.status(403).json({ error: 'Nursery access is inactive or not assigned.' });
      return;
    }
    const role = dbUser.role === 'super_admin'
      ? 'super_admin'
      : membershipRole!;
    req.user = {
      id: dbUser.id,
      username: dbUser.username,
      name: dbUser.name,
      role,
      nurseryId: dbUser.role === 'super_admin' ? null : payload.nurseryId,
      exp: payload.exp,
    };
  } else {
    res.status(401).json({ error: 'Session is not associated with an active account.' });
    return;
  }
  next();
}

export async function requireTenantAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireAuth(req, res, () => {
    const user = req.user;
    if (!user || !['nursery_admin', 'nursery_manager', 'nursery_staff'].includes(user.role) || !user.nurseryId) {
      res.status(403).json({ error: 'Nursery account access required.' });
      return;
    }
    runWithNurseryContext(user.nurseryId, next);
  });
}

export async function requireNurseryManager(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireTenantAuth(req, res, () => {
    if (!hasNurseryManagementAccess(req.user?.role)) {
      res.status(403).json({ error: 'Nursery manager access required.' });
      return;
    }
    next();
  });
}

export async function requireNurseryAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireTenantAuth(req, res, () => {
    if (req.user?.role !== 'nursery_admin') {
      res.status(403).json({ error: 'Nursery administrator access required.' });
      return;
    }
    next();
  });
}

export async function requireSuperAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  await requireAuth(req, res, () => {
    if (!hasSuperAdminAccess(req.user?.role)) {
      res.status(403).json({ error: 'Super Admin access required.' });
      return;
    }
    next();
  });
}

export async function ensureSuperAdmin(): Promise<void> {
  getSessionSecret();
  const existing = await getDb()
    .prepare("SELECT id FROM users WHERE role = 'super_admin' LIMIT 1")
    .get<{ id: number }>();
  if (existing) return;

  const username = process.env.SUPER_ADMIN_USERNAME?.trim().toLowerCase() ?? '';
  const password = process.env.SUPER_ADMIN_PASSWORD ?? '';
  const name = process.env.SUPER_ADMIN_NAME?.trim() || 'Super Admin';
  const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase() || null;
  if (!/^[a-z0-9._-]{3,255}$/.test(username) || !hasValidPasswordLength(password)) {
    throw new Error(
      'No Super Admin exists. Configure SUPER_ADMIN_USERNAME and a SUPER_ADMIN_PASSWORD of at least 12 characters.'
    );
  }
  const duplicate = await getDb().prepare('SELECT id FROM users WHERE username = ? LIMIT 1').get(username);
  if (duplicate) {
    throw new Error('SUPER_ADMIN_USERNAME is already assigned to a non-Super Admin account.');
  }
  await getDb()
    .prepare(
      `INSERT INTO users (nursery_id, name, username, email, mobile, password_hash, role, language, is_active)
       VALUES (NULL, ?, ?, ?, '', ?, 'super_admin', 'en', 1)`
    )
    .run(name, username, email, hashPassword(password));
}

export async function getAuthStatus(): Promise<{ hasSuperAdmin: boolean }> {
  const row = await getDb()
    .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'super_admin'")
    .get<{ count: number }>();
  return { hasSuperAdmin: Number(row?.count ?? 0) > 0 };
}

export function registerAuthRoutes(app: import('express').Express): void {
  app.get('/api/auth/status', async (_req, res) => {
    res.json(await getAuthStatus());
  });

  app.post('/api/auth/setup', (_req, res) => {
    res.status(403).json({ error: 'Public account setup is disabled. Configure the Super Admin through environment variables.' });
  });

  app.post('/api/auth/register', (_req, res) => {
    res.status(403).json({ error: 'Public registration is disabled. Contact your Super Admin.' });
  });

  app.post('/api/auth/login', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(ip)) {
      res.status(429).json({ error: 'Too many login attempts. Please try again in 15 minutes.' });
      return;
    }
    const { username, password } = req.body ?? {};
    const cleanUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
    const cleanPassword = typeof password === 'string' ? password : '';
    if (!cleanUsername || !cleanPassword) {
      res.status(400).json({ error: 'Username or email and password are required.' });
      return;
    }

    const db = getDb();
    const user = await db
      .prepare(
        `SELECT u.id, u.name, u.username, u.email, u.mobile, u.password_hash, u.role, u.language, u.is_active,
                u.nursery_id, n.status AS nursery_status, n.nursery_name
         FROM users u LEFT JOIN nurseries n ON n.id = u.nursery_id
         WHERE LOWER(u.username) = ? OR LOWER(u.email) = ?`
      )
      .get(cleanUsername, cleanUsername) as
      | {
          id: number;
          name: string;
          username: string;
          email: string;
          mobile: string;
          password_hash: string;
          role: string;
          language: string;
          is_active: number;
          nursery_id: number | null;
          nursery_status: string | null;
          nursery_name: string | null;
        }
      | undefined;

    if (user) {
      if (user.is_active !== 1 || !verifyPassword(cleanPassword, user.password_hash)) {
        res.status(401).json({ error: 'Invalid username/email or password.' });
        return;
      }

      const nurseries = user.role === 'super_admin'
        ? []
        : await db.prepare(
          `SELECT n.id, n.nursery_name, m.role
           FROM nursery_memberships m
           JOIN nurseries n ON n.id = m.nursery_id
           WHERE m.user_id = ? AND n.status = 'active'
           ORDER BY (n.id = ?) DESC, n.id ASC`
        ).all<{ id: number; nursery_name: string; role: string }>(user.id, user.nursery_id);
      if (user.role !== 'super_admin' && nurseries.length === 0) {
        res.status(401).json({ error: 'Invalid username/email or password.' });
        return;
      }
      const activeNursery = nurseries[0];
      const activeRole = user.role === 'super_admin'
        ? 'super_admin'
        : getSessionRoleForMembership(activeNursery?.role);
      if (!activeRole) {
        res.status(401).json({ error: 'Invalid username/email or password.' });
        return;
      }
      const activeNurseryId = activeNursery?.id ?? null;

      clearRateLimit(ip);
      if (activeNurseryId) {
        await runWithNurseryContext(activeNurseryId, () =>
          logAudit(user.id, 'LOGIN', 'user', user.id, `User ${user.username} logged in`)
        );
      } else {
        await logAudit(user.id, 'LOGIN', 'user', user.id, `User ${user.username} logged in`);
      }
      const token = signToken({
        id: user.id,
        username: user.username,
        name: user.name,
        role: activeRole,
        nurseryId: activeNurseryId,
      });
      res.json({
        token,
        user: {
          id: user.id,
          name: user.name,
          username: user.username,
          mobile: user.mobile,
          role: activeRole,
          language: user.language,
          nurseryId: activeNurseryId,
          nurseryName: activeNursery?.nursery_name ?? null,
          nurseries: nurseries.map((nursery) => ({
            id: nursery.id,
            name: nursery.nursery_name,
            role: nursery.role,
          })),
        },
      });
      return;
    }

    res.status(401).json({ error: 'Invalid username/email or password.' });
  });

  app.post('/api/auth/switch-nursery', requireAuth, async (req: AuthenticatedRequest, res) => {
    const nurseryId = Number(req.body?.nurseryId);
    if (!Number.isSafeInteger(nurseryId) || nurseryId <= 0 || !req.user || req.user.role === 'super_admin') {
      res.status(400).json({ error: 'Select a valid nursery.' });
      return;
    }
    const membership = await getDb()
      .prepare(
        `SELECT n.id, n.nursery_name, n.status, m.role
         FROM nursery_memberships m
         JOIN nurseries n ON n.id = m.nursery_id
         WHERE m.user_id = ? AND m.nursery_id = ?`
      )
      .get(req.user.id, nurseryId) as
      | { id: number; nursery_name: string; status: string; role: string }
      | undefined;
    if (!membership || membership.status !== 'active') {
      res.status(403).json({ error: 'You do not have access to that nursery.' });
      return;
    }
    const role = getSessionRoleForMembership(membership.role);
    if (!role) {
      res.status(403).json({ error: 'You do not have access to that nursery.' });
      return;
    }
    const token = signToken({
      id: req.user.id,
      username: req.user.username,
      name: req.user.name,
      role,
      nurseryId: membership.id,
    });
    res.json({
      token,
      user: {
        id: req.user.id,
        name: req.user.name,
        username: req.user.username,
        role,
        nurseryId: membership.id,
        nurseryName: membership.nursery_name,
      },
    });
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res) => {
    const u = req.user!;
    if (u.id === 0) {
      res.json({ user: { id: 0, name: u.name, username: u.username, mobile: '', role: u.role, language: 'en' } });
      return;
    }
    if (u.role === 'super_admin') {
      const row = await getDb()
        .prepare('SELECT id, name, username, email, mobile, role, language, nursery_id FROM users WHERE id = ?')
        .get(u.id);
      res.json({ user: row });
      return;
    }
    const row = await getDb()
      .prepare(
        `SELECT u.id, u.name, u.username, u.email, u.mobile,
                CASE m.role
                  WHEN 'owner' THEN 'nursery_admin'
                  WHEN 'manager' THEN 'nursery_manager'
                  WHEN 'staff' THEN 'nursery_staff'
                  ELSE NULL
                END AS role,
                u.language, m.nursery_id
         FROM users u
         LEFT JOIN nursery_memberships m ON m.user_id = u.id AND m.nursery_id = ?
         WHERE u.id = ?`
      )
      .get(u.nurseryId, u.id);
    res.json({ user: row });
  });
}
