import type { Express, Response } from 'express';
import { getDb, logAudit, runInTransaction, seedNurseryWorkspace } from '../db.ts';
import { hashPassword, requireSuperAdmin, type AuthenticatedRequest } from '../auth.ts';
import { hasValidPasswordLength } from '../passwordPolicy.ts';

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function safeLike(value: string): string {
  return `%${value.replace(/[\\%_]/g, '\\$&')}%`;
}

function parsedId(value: string): number | null {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function mutationFailure(
  res: Response,
  error: unknown,
  fallback: string,
  conflicts: string[] = []
): void {
  const message = error instanceof Error ? error.message : '';
  const duplicate = typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_DUP_ENTRY';
  if (duplicate || conflicts.includes(message)) {
    res.status(409).json({ error: duplicate ? 'A unique account or nursery value is already in use.' : message });
    return;
  }
  console.error('[super-admin] Mutation failed:', error);
  res.status(500).json({ error: fallback });
}

export function registerSuperAdminRoutes(app: Express): void {
  app.get('/api/super-admin/owners', requireSuperAdmin, async (_req, res) => {
    const owners = await getDb().prepare(
      `SELECT DISTINCT u.id, u.name, u.username
       FROM users u
       JOIN nursery_memberships m ON m.user_id = u.id AND m.role = 'owner'
       WHERE u.is_active = 1
       ORDER BY u.name, u.username`
    ).all();
    res.json({ owners });
  });

  app.get('/api/super-admin/nurseries', requireSuperAdmin, async (_req, res) => {
    const rows = await getDb().prepare(
      `SELECT n.id, n.nursery_name, n.owner_name, n.phone, n.email, n.village, n.district, n.state,
              owner_membership.owner_id AS owner_user_id,
              n.status, n.created_at, u.username AS admin_username, u.email AS admin_email,
              COALESCE(f.farmer_count, 0) AS farmer_count, COALESCE(s.sale_count, 0) AS sale_count
       FROM nurseries n
       LEFT JOIN (
         SELECT nursery_id, MIN(user_id) AS owner_id
         FROM nursery_memberships
         WHERE role = 'owner'
         GROUP BY nursery_id
       ) owner_membership ON owner_membership.nursery_id = n.id
       LEFT JOIN users u ON u.id = owner_membership.owner_id
       LEFT JOIN (SELECT nursery_id, COUNT(*) AS farmer_count FROM farmers GROUP BY nursery_id) f
         ON f.nursery_id = n.id
       LEFT JOIN (SELECT nursery_id, COUNT(*) AS sale_count FROM sales GROUP BY nursery_id) s
         ON s.nursery_id = n.id
       ORDER BY n.created_at DESC, n.id DESC`
    ).all();
    res.json({ nurseries: rows });
  });

  app.post('/api/super-admin/nurseries', requireSuperAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const body = req.body ?? {};
    const nurseryName = text(body.nurseryName);
    const ownerName = text(body.ownerName);
    const phone = text(body.phone);
    const email = text(body.email).toLowerCase();
    const village = text(body.village);
    const district = text(body.district);
    const state = text(body.state) || 'Maharashtra';
    const username = text(body.username).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const loginEmail = text(body.loginEmail || email).toLowerCase();
    const ownerUserId = body.ownerUserId === '' || body.ownerUserId === undefined
      ? null
      : Number(body.ownerUserId);

    if (
      nurseryName.length < 2 ||
      ownerName.length < 2 ||
      (ownerUserId !== null && (!Number.isSafeInteger(ownerUserId) || ownerUserId <= 0)) ||
      (ownerUserId === null && (!/^[a-z0-9._-]{3,255}$/.test(username) || !hasValidPasswordLength(password)))
    ) {
      res.status(400).json({ error: 'Provide a nursery and owner name, and valid owner credentials or an existing owner.' });
      return;
    }

    try {
      const created = await runInTransaction(async (db) => {
        let ownerId: number | null = null;
        if (ownerUserId !== null) {
          const owner = await db.prepare(
            `SELECT u.id FROM users u
             JOIN nursery_memberships m ON m.user_id = u.id AND m.role = 'owner'
             WHERE u.id = ? AND u.is_active = 1
             LIMIT 1`
          ).get<{ id: number }>(ownerUserId);
          if (!owner) throw new Error('Select an active owner account.');
          ownerId = owner.id;
        } else {
          const duplicate = await db.prepare('SELECT id FROM users WHERE username = ? LIMIT 1').get(username);
          if (duplicate) throw new Error('That username is already in use.');
        }
        const nursery = await db.prepare(
          `INSERT INTO nurseries (nursery_name, owner_name, phone, email, village, district, state, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'active')`
        ).run(nurseryName, ownerName, phone, email, village, district, state);
        const nurseryId = Number(nursery.lastInsertRowid);
        if (ownerId === null) {
          const account = await db.prepare(
            `INSERT INTO users (nursery_id, name, username, email, mobile, password_hash, role, language, is_active)
             VALUES (?, ?, ?, ?, ?, ?, 'nursery_admin', 'en', 1)`
          ).run(nurseryId, ownerName, username, loginEmail || null, phone, hashPassword(password));
          ownerId = Number(account.lastInsertRowid);
        }
        await db.prepare(
          `INSERT INTO nursery_memberships (user_id, nursery_id, role) VALUES (?, ?, 'owner')`
        ).run(ownerId, nurseryId);
        await seedNurseryWorkspace(nurseryId, nurseryName, ownerName, phone, email);
        return { nurseryId, ownerId };
      });
      await logAudit(req.user!.id, 'CREATE', 'nursery', created.nurseryId, `Created nursery ${nurseryName}`);
      res.status(201).json({
        ...created,
        username: ownerUserId === null ? username : '',
        loginEmail: ownerUserId === null ? loginEmail : '',
      });
    } catch (error) {
      mutationFailure(res, error, 'Failed to register nursery.', ['That username is already in use.']);
    }
  });

  app.put('/api/super-admin/nurseries/:id', requireSuperAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const nurseryId = parsedId(req.params.id);
    if (!nurseryId) {
      res.status(400).json({ error: 'Invalid nursery id.' });
      return;
    }
    const body = req.body ?? {};
    const nurseryName = text(body.nurseryName);
    const ownerName = text(body.ownerName);
    const phone = text(body.phone);
    const email = text(body.email).toLowerCase();
    const village = text(body.village);
    const district = text(body.district);
    const state = text(body.state) || 'Maharashtra';
    const status = text(body.status);
    const username = text(body.username).toLowerCase();
    const loginEmail = text(body.loginEmail).toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const ownerUserId = body.ownerUserId === '' || body.ownerUserId === undefined
      ? null
      : Number(body.ownerUserId);
    if (
      nurseryName.length < 2 ||
      ownerName.length < 2 ||
      !['active', 'inactive'].includes(status) ||
      (ownerUserId !== null && (!Number.isSafeInteger(ownerUserId) || ownerUserId <= 0)) ||
      (username && !/^[a-z0-9._-]{3,255}$/.test(username)) ||
      (password && !hasValidPasswordLength(password))
    ) {
      res.status(400).json({ error: 'Check the nursery details, status, username, and password.' });
      return;
    }

    try {
      const updated = await runInTransaction(async (db) => {
        const nursery = await db.prepare('SELECT id FROM nurseries WHERE id = ? FOR UPDATE').get(nurseryId);
        if (!nursery) return false;
        const admin = await db
          .prepare(
            `SELECT u.id, u.username FROM users u
             JOIN nursery_memberships m ON m.user_id = u.id AND m.role = 'owner'
             WHERE m.nursery_id = ? LIMIT 1 FOR UPDATE`
          )
          .get<{ id: number; username: string }>(nurseryId);
        if (!admin) throw new Error('Nursery administrator account is missing.');
        let nextOwnerId: number | null = null;
        if (ownerUserId !== null) {
          const owner = await db.prepare(
            `SELECT u.id FROM users u
             JOIN nursery_memberships m ON m.user_id = u.id AND m.role = 'owner'
             WHERE u.id = ? AND u.is_active = 1
             LIMIT 1`
          ).get<{ id: number }>(ownerUserId);
          if (!owner) throw new Error('Select an active owner account.');
          nextOwnerId = owner.id;
        }
        if (ownerUserId === null && username && username !== admin.username) {
          const duplicate = await db.prepare('SELECT id FROM users WHERE username = ? AND id <> ? LIMIT 1').get(username, admin.id);
          if (duplicate) throw new Error('That username is already in use.');
        }
        await db.prepare(
          `UPDATE nurseries SET nursery_name = ?, owner_name = ?, phone = ?, email = ?, village = ?,
             district = ?, state = ?, status = ? WHERE id = ?`
        ).run(nurseryName, ownerName, phone, email, village, district, state, status, nurseryId);
        await db.prepare(
          `UPDATE nursery_settings SET nursery_name = ?, owner_name = ?, mobile = ?, email = ?, village = ?,
             district = ?, state = ?, updated_at = CURRENT_TIMESTAMP WHERE nursery_id = ?`
        ).run(nurseryName, ownerName, phone, email, village, district, state, nurseryId);

        if (ownerUserId !== null) {
          await db.prepare(
            `DELETE FROM nursery_memberships WHERE nursery_id = ? AND role = 'owner'`
          ).run(nurseryId);
          await db.prepare(
            `INSERT INTO nursery_memberships (user_id, nursery_id, role) VALUES (?, ?, 'owner')
             ON DUPLICATE KEY UPDATE role = 'owner'`
          ).run(nextOwnerId, nurseryId);
        } else {
          const assignments: string[] = [];
          const values: unknown[] = [];
          if (Object.prototype.hasOwnProperty.call(body, 'loginEmail')) {
            assignments.push('email = ?');
            values.push(loginEmail || email || null);
          }
          if (username) {
            assignments.push('username = ?');
            values.push(username);
          }
          if (password) {
            assignments.push('password_hash = ?');
            values.push(hashPassword(password));
          }
          if (assignments.length > 0) {
            values.push(admin.id);
            await db.prepare(`UPDATE users SET ${assignments.join(', ')} WHERE id = ?`).run(...values);
          }
        }
        return true;
      });
      if (!updated) {
        res.status(404).json({ error: 'Nursery not found.' });
        return;
      }
      await logAudit(req.user!.id, 'UPDATE', 'nursery', nurseryId, `Updated nursery ${nurseryName}`);
      res.json({ ok: true });
    } catch (error) {
      mutationFailure(res, error, 'Failed to update nursery.', [
        'That username is already in use.',
        'Nursery administrator account is missing.',
        'Select an active owner account.',
      ]);
    }
  });

  app.get('/api/super-admin/nurseries/:id/users', requireSuperAdmin, async (req, res) => {
    const nurseryId = parsedId(req.params.id);
    if (!nurseryId) {
      res.status(400).json({ error: 'Invalid nursery id.' });
      return;
    }
    const users = await getDb()
      .prepare(
        `SELECT u.id, u.name, u.username, u.email, u.mobile, m.role, u.is_active, u.created_at
         FROM users u
         JOIN nursery_memberships m ON m.user_id = u.id
         WHERE m.nursery_id = ? ORDER BY m.role, u.name`
      )
      .all(nurseryId);
    res.json({ users });
  });

  app.post('/api/super-admin/nurseries/:id/users', requireSuperAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const nurseryId = parsedId(req.params.id);
    if (!nurseryId) {
      res.status(400).json({ error: 'Invalid nursery id.' });
      return;
    }
    const name = text(req.body?.name);
    const username = text(req.body?.username).toLowerCase();
    const email = text(req.body?.email).toLowerCase();
    const mobile = text(req.body?.mobile);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const membershipRole = req.body?.role === undefined ? 'staff' : req.body.role;
    if (name.length < 2 || !/^[a-z0-9._-]{3,255}$/.test(username) || !hasValidPasswordLength(password)) {
      res.status(400).json({ error: 'Provide a name, valid username, and password of at least 12 characters.' });
      return;
    }
    if (!['manager', 'staff'].includes(membershipRole)) {
      res.status(400).json({ error: 'Choose a valid nursery role.' });
      return;
    }
    try {
      const result = await runInTransaction(async (db) => {
        const nursery = await db.prepare('SELECT id FROM nurseries WHERE id = ?').get(nurseryId);
        if (!nursery) throw new Error('Nursery not found.');
        const duplicate = await db.prepare('SELECT id FROM users WHERE username = ? LIMIT 1').get(username);
        if (duplicate) throw new Error('That username is already in use.');
        const created = await db.prepare(
          `INSERT INTO users (nursery_id, name, username, email, mobile, password_hash, role, language, is_active)
           VALUES (?, ?, ?, ?, ?, ?, 'nursery_user', 'en', 1)`
        ).run(nurseryId, name, username, email || null, mobile, hashPassword(password));
        const userId = Number(created.lastInsertRowid);
        await db.prepare(
          `INSERT INTO nursery_memberships (user_id, nursery_id, role) VALUES (?, ?, ?)`
        ).run(userId, nurseryId, membershipRole);
        return userId;
      });
      await logAudit(req.user!.id, 'CREATE', 'user', result, `Created nursery user ${username}`, { nurseryId, role: membershipRole });
      res.status(201).json({ id: result, name, username, email, mobile, role: membershipRole });
    } catch (error) {
      mutationFailure(res, error, 'Failed to create nursery user.', [
        'That username is already in use.',
        'Nursery not found.',
      ]);
    }
  });

  app.get('/api/super-admin/analytics/farmers', requireSuperAdmin, async (req, res) => {
    const nurseryId = req.query.nurseryId === 'all' ? null : parsedId(text(req.query.nurseryId));
    const district = text(req.query.district);
    const village = text(req.query.village);
    const search = text(req.query.search);
    const from = text(req.query.from);
    const to = text(req.query.to);
    const conditions = ['1 = 1'];
    const params: unknown[] = [];
    if (req.query.nurseryId && req.query.nurseryId !== 'all') {
      if (!nurseryId) {
        res.status(400).json({ error: 'Invalid nursery filter.' });
        return;
      }
      conditions.push('n.id = ?');
      params.push(nurseryId);
    }
    if (district) {
      conditions.push('(LOWER(f.district) = LOWER(?) OR LOWER(n.district) = LOWER(?))');
      params.push(district, district);
    }
    if (village) {
      conditions.push('(LOWER(f.village) = LOWER(?) OR LOWER(n.village) = LOWER(?))');
      params.push(village, village);
    }
    if (from) {
      conditions.push('DATE(s.created_at) >= ?');
      params.push(from);
    }
    if (to) {
      conditions.push('DATE(s.created_at) <= ?');
      params.push(to);
    }
    if (search) {
      const like = safeLike(search);
      conditions.push(
        '(f.name LIKE ? OR f.mobile LIKE ? OR f.village LIKE ? OR f.district LIKE ? OR n.nursery_name LIKE ? OR n.village LIKE ? OR n.district LIKE ?)'
      );
      params.push(like, like, like, like, like, like, like);
    }
    const rows = await getDb().prepare(
      `SELECT f.id AS farmer_id, f.name AS farmer_name, f.mobile, f.village, f.district,
              n.id AS nursery_id, n.nursery_name, s.id AS sale_id, s.invoice_number,
              s.invoice_date, s.created_at AS purchase_at, s.total_amount,
              COALESCE(SUM(si.quantity), 0) AS total_quantity,
              GROUP_CONCAT(CONCAT(p.name, ' × ', si.quantity, ' ', si.unit) ORDER BY si.id SEPARATOR '; ') AS items
       FROM nurseries n
       JOIN farmers f ON f.nursery_id = n.id
       LEFT JOIN sales s ON s.farmer_id = f.id AND s.nursery_id = f.nursery_id
       LEFT JOIN sale_items si ON si.sale_id = s.id AND si.nursery_id = s.nursery_id
       LEFT JOIN products p ON p.id = si.product_id AND p.nursery_id = si.nursery_id
       WHERE ${conditions.join(' AND ')}
       GROUP BY f.id, f.name, f.mobile, f.village, f.district, n.id, n.nursery_name,
                s.id, s.invoice_number, s.invoice_date, s.created_at, s.total_amount
       ORDER BY s.created_at DESC, f.name ASC
       LIMIT 20000`
    ).all(params);
    res.json({ rows });
  });

  app.get('/api/super-admin/analytics/filters', requireSuperAdmin, async (_req, res) => {
    const [districts, villages] = await Promise.all([
      getDb().prepare(
        `SELECT value FROM (
           SELECT district AS value FROM nurseries WHERE district <> ''
           UNION SELECT district AS value FROM farmers WHERE district <> ''
         ) locations ORDER BY value`
      ).all(),
      getDb().prepare(
        `SELECT value FROM (
           SELECT village AS value FROM nurseries WHERE village <> ''
           UNION SELECT village AS value FROM farmers WHERE village <> ''
         ) locations ORDER BY value`
      ).all(),
    ]);
    res.json({ districts, villages });
  });
}
