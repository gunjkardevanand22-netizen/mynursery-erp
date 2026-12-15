import type { Express, Response } from 'express';
import fs from 'node:fs';
import { getCustomerId, getDataDir, getDb, isDesktopMode, todayISO } from '../db.ts';
import { hashPassword, requireNurseryAdmin, requireNurseryManager, requireTenantAuth, verifyPassword, type AuthenticatedRequest } from '../auth.ts';
import { hasValidPasswordLength } from '../passwordPolicy.ts';
import {
  createVerifiedBackup,
  getBackupDir,
  listBackupsWithStatus,
  resolveSafeBackupPath,
  restoreVerifiedBackup,
  validateBackupFile,
} from '../backup.ts';

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function getNurseryId(req: AuthenticatedRequest): number {
  const nurseryId = req.user?.nurseryId;
  if (!nurseryId || !Number.isInteger(nurseryId)) {
    throw new Error('Authenticated request has no valid nursery ID.');
  }
  return nurseryId;
}

async function logTenantAudit(
  nurseryId: number,
  userId: number | null,
  action: string,
  entityType: string,
  entityId: number | null,
  summary: string
): Promise<void> {
  try {
    await getDb()
      .prepare(
        'INSERT INTO audit_logs (nursery_id, user_id, action, entity_type, entity_id, summary, details_json) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(nurseryId, userId && userId > 0 ? userId : null, action, entityType, entityId, summary, '{}');
  } catch (error) {
    console.error('[audit] Failed to record tenant audit event:', error);
  }
}

function resolveDateRange(range: string, fromQ: string, toQ: string): { from: string; to: string } {
  const now = new Date();
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  const today = fmt(now);

  if (range === 'today') return { from: today, to: today };
  if (range === 'yesterday') {
    const y = new Date(now);
    y.setUTCDate(y.getUTCDate() - 1);
    const ys = fmt(y);
    return { from: ys, to: ys };
  }
  if (range === 'last_7') {
    const s = new Date(now);
    s.setUTCDate(s.getUTCDate() - 6);
    return { from: fmt(s), to: today };
  }
  if (range === 'prev_month') {
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    return { from: fmt(first), to: fmt(last) };
  }
  if (range === 'custom' && fromQ && toQ) {
    return { from: fromQ, to: toQ };
  }
  // default: this_month
  const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  return { from: fmt(first), to: today };
}

async function syncNotifications(nurseryId: number): Promise<void> {
  const db = getDb();
  const today = todayISO();
  const soon30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

  const insertNotif = await db.prepare(
    `INSERT IGNORE INTO notifications (nursery_id, notif_key, type, title, title_mr, message, message_mr, reference_type, reference_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  // 1. Low Stock Alerts
  const lowProducts = await db
    .prepare(
      `SELECT p.id, p.name, p.name_mr, p.unit, p.min_stock_level,
        COALESCE((SELECT SUM(ib.available_qty) FROM inventory_batches ib WHERE ib.product_id = p.id AND ib.nursery_id = p.nursery_id AND ib.status = 'ACTIVE'), 0) AS avail
       FROM products p WHERE p.nursery_id = ? AND p.is_active = 1`
    )
    .all(nurseryId) as Array<{ id: number; name: string; name_mr: string; unit: string; min_stock_level: number; avail: number }>;

  for (const p of lowProducts) {
    if (p.avail > 0 && p.avail <= p.min_stock_level) {
      await insertNotif.run(
        nurseryId, `N${nurseryId}_LOW_STOCK_${p.id}`,
        'LOW_STOCK',
        `Low Stock: ${p.name}`,
        `कमी साठा: ${p.name_mr || p.name}`,
        `Available ${p.avail} ${p.unit} (minimum ${p.min_stock_level})`,
        `उपलब्ध ${p.avail} ${p.unit} (किमान ${p.min_stock_level})`,
        'product',
        p.id
      );
    }
  }

  // 2. Expiring Seeds & Fertilizers/Chemicals
  const expiring = await db
    .prepare(
      `SELECT ib.id, ib.batch_code, ib.expiry_date, p.name, p.name_mr, p.product_type
       FROM inventory_batches ib JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id
       WHERE ib.nursery_id = ? AND ib.status = 'ACTIVE' AND ib.available_qty > 0 AND ib.expiry_date != '' AND ib.expiry_date <= ?`
    )
    .all(nurseryId, soon30) as Array<{ id: number; batch_code: string; expiry_date: string; name: string; name_mr: string; product_type: string }>;

  for (const b of expiring) {
    await insertNotif.run(
      nurseryId, `N${nurseryId}_EXPIRING_${b.id}_${b.expiry_date}`,
      b.product_type === 'SEEDS' ? 'EXPIRING_SEED' : 'EXPIRING_STOCK',
      `Expiring Batch: ${b.name} (${b.batch_code})`,
      `कालबाह्य होत असलेली बॅच: ${b.name_mr || b.name} (${b.batch_code})`,
      `Expires on ${b.expiry_date}`,
      `कालबाह्य तारीख: ${b.expiry_date}`,
      'inventory_batch',
      b.id
    );
  }

  // 3. Today's & Overdue Harvest Reminders
  const dueReminders = await db
    .prepare(
      `SELECT r.id, r.reminder_date, r.expected_harvest_date, r.crop_name, f.name AS farmer_name
       FROM reminders r JOIN farmers f ON f.id = r.farmer_id AND f.nursery_id = r.nursery_id
       WHERE r.nursery_id = ? AND r.status IN ('PENDING','RESCHEDULED') AND r.reminder_date <= ?`
    )
    .all(nurseryId, today) as Array<{ id: number; reminder_date: string; expected_harvest_date: string; crop_name: string; farmer_name: string }>;

  for (const r of dueReminders) {
    const overdue = r.reminder_date < today;
    await insertNotif.run(
      nurseryId, `N${nurseryId}_HARVEST_REM_${r.id}_${r.reminder_date}`,
      overdue ? 'OVERDUE_HARVEST' : 'UPCOMING_HARVEST',
      overdue ? `Overdue Harvest Follow-up: ${r.farmer_name}` : `Harvest Follow-up Today: ${r.farmer_name}`,
      overdue ? `थकित काढणी संपर्क: ${r.farmer_name}` : `आजचा काढणी संपर्क: ${r.farmer_name}`,
      `Crop: ${r.crop_name} Â· Expected Harvest: ${r.expected_harvest_date}`,
      `पीक: ${r.crop_name} · अपेक्षित काढणी: ${r.expected_harvest_date}`,
      'reminder',
      r.id
    );
  }

  // 4. Production Ready batches not yet transferred
  const readyBatches = await db
    .prepare(
      `SELECT id, batch_code, crop_name FROM production_batches WHERE nursery_id = ? AND stage = 'Ready for Sale' AND ready_batch_id IS NULL`
    )
    .all(nurseryId) as Array<{ id: number; batch_code: string; crop_name: string }>;

  for (const pb of readyBatches) {
    await insertNotif.run(
      nurseryId, `N${nurseryId}_PROD_READY_${pb.id}`,
      'PRODUCTION_READY',
      `Production Ready: ${pb.crop_name} (${pb.batch_code})`,
      `रोपे विक्रीसाठी तयार: ${pb.crop_name} (${pb.batch_code})`,
      `Transfer saleable plants to Nursery Produced stock.`,
      `तयार रोपे नर्सरी उत्पादित साठ्यात वर्ग करा.`,
      'production_batch',
      pb.id
    );
  }
}

export function registerDashboardReportsSettingsRoutes(app: Express): void {
  // ---------------- DASHBOARD ----------------
  app.get('/api/dashboard', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const nurseryId = getNurseryId(req);
    await syncNotifications(nurseryId);
    const db = getDb();
    const range = toStr(req.query.range) || 'this_month';
    const { from, to } = resolveDateRange(range, toStr(req.query.from), toStr(req.query.to));
    const today = todayISO();
    const monthStart = today.slice(0, 8) + '01';
    const soon30 = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);

    const kpis = {
      total_products: (await db.prepare('SELECT COUNT(*) AS c FROM products WHERE nursery_id = ? AND is_active = 1').get(nurseryId) as { c: number }).c,
      total_stock_qty: (
        await db.prepare("SELECT COALESCE(SUM(available_qty), 0) AS q FROM inventory_batches WHERE nursery_id = ? AND status = 'ACTIVE'").get(nurseryId) as { q: number }
      ).q,
      total_stock_value: (
        await db.prepare("SELECT COALESCE(SUM(available_qty * unit_cost), 0) AS v FROM inventory_batches WHERE nursery_id = ? AND status = 'ACTIVE'").get(nurseryId) as { v: number }
      ).v,
      total_seeds_stock: (
        await db
          .prepare(
            "SELECT COALESCE(SUM(ib.available_qty), 0) AS q FROM inventory_batches ib JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id WHERE ib.nursery_id = ? AND ib.status = 'ACTIVE' AND p.product_type = 'SEEDS'"
          )
          .get(nurseryId) as { q: number }
      ).q,
      total_ready_plants: (
        await db
          .prepare(
            "SELECT COALESCE(SUM(ib.available_qty), 0) AS q FROM inventory_batches ib JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id WHERE ib.nursery_id = ? AND ib.status = 'ACTIVE' AND p.product_type IN ('READY_PLANTS','SEEDLINGS')"
          )
          .get(nurseryId) as { q: number }
      ).q,
      purchased_plants: (
        await db
          .prepare(
            "SELECT COALESCE(SUM(ib.available_qty), 0) AS q FROM inventory_batches ib JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id WHERE ib.nursery_id = ? AND ib.status = 'ACTIVE' AND ib.source = 'PURCHASED' AND p.product_type IN ('READY_PLANTS','SEEDLINGS')"
          )
          .get(nurseryId) as { q: number }
      ).q,
      nursery_produced_plants: (
        await db
          .prepare(
            "SELECT COALESCE(SUM(ib.available_qty), 0) AS q FROM inventory_batches ib JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id WHERE ib.nursery_id = ? AND ib.status = 'ACTIVE' AND ib.source = 'NURSERY_PRODUCED' AND p.product_type IN ('READY_PLANTS','SEEDLINGS')"
          )
          .get(nurseryId) as { q: number }
      ).q,
      active_production_batches: (
        await db
          .prepare("SELECT COUNT(*) AS c FROM production_batches WHERE nursery_id = ? AND stage NOT IN ('Completed','Cancelled')")
          .get(nurseryId) as { c: number }
      ).c,
      low_stock_items: (
        await db
          .prepare(
            `SELECT COUNT(*) AS c FROM (
              SELECT p.id, p.min_stock_level, COALESCE(SUM(ib.available_qty), 0) AS avail
              FROM products p LEFT JOIN inventory_batches ib ON ib.product_id = p.id AND ib.nursery_id = p.nursery_id AND ib.status = 'ACTIVE'
              WHERE p.nursery_id = ? AND p.is_active = 1 GROUP BY p.id HAVING avail > 0 AND avail <= p.min_stock_level
            ) AS low_stock_items`
          )
          .get(nurseryId) as { c: number }
      ).c,
      expiring_items: (
        await db
          .prepare(
            "SELECT COUNT(*) AS c FROM inventory_batches WHERE nursery_id = ? AND status = 'ACTIVE' AND available_qty > 0 AND expiry_date != '' AND expiry_date <= ?"
          )
          .get(nurseryId, soon30) as { c: number }
      ).c,
      today_sales: (
        await db
          .prepare("SELECT COALESCE(SUM(total_amount), 0) AS v FROM sales WHERE nursery_id = ? AND invoice_date = ? AND payment_status != 'CANCELLED'")
          .get(nurseryId, today) as { v: number }
      ).v,
      monthly_sales: (
        await db
          .prepare("SELECT COALESCE(SUM(total_amount), 0) AS v FROM sales WHERE nursery_id = ? AND invoice_date >= ? AND payment_status != 'CANCELLED'")
          .get(nurseryId, monthStart) as { v: number }
      ).v,
      today_purchases: (
        await db
          .prepare("SELECT COALESCE(SUM(total_amount), 0) AS v FROM purchases WHERE nursery_id = ? AND purchase_date = ? AND status != 'CANCELLED'")
          .get(nurseryId, today) as { v: number }
      ).v,
      monthly_purchases: (
        await db
          .prepare("SELECT COALESCE(SUM(total_amount), 0) AS v FROM purchases WHERE nursery_id = ? AND purchase_date >= ? AND status != 'CANCELLED'")
          .get(nurseryId, monthStart) as { v: number }
      ).v,
      total_expenses_range: (
        await db
          .prepare('SELECT COALESCE(SUM(amount), 0) AS v FROM expenses WHERE nursery_id = ? AND expense_date >= ? AND expense_date <= ?')
          .get(nurseryId, from, to) as { v: number }
      ).v,
      outstanding_farmer_payments: (
        await db
          .prepare("SELECT COALESCE(SUM(pending_amount), 0) AS v FROM sales WHERE nursery_id = ? AND payment_status IN ('PENDING','PARTIAL')")
          .get(nurseryId) as { v: number }
      ).v,
      outstanding_supplier_payments: (
        await db
          .prepare("SELECT COALESCE(SUM(pending_amount), 0) AS v FROM purchases WHERE nursery_id = ? AND status IN ('CONFIRMED','PARTIAL')")
          .get(nurseryId) as { v: number }
      ).v,
      upcoming_harvest_reminders: (
        await db
          .prepare("SELECT COUNT(*) AS c FROM reminders WHERE nursery_id = ? AND status IN ('PENDING','RESCHEDULED') AND reminder_date >= ?")
          .get(nurseryId, today) as { c: number }
      ).c,
      today_collections: (
        await db.prepare(
          `SELECT
            COALESCE((SELECT SUM(amount) FROM payments
              WHERE nursery_id = ? AND payment_date = ? AND notes NOT LIKE 'Applied booking advance %'), 0)
            + COALESCE((SELECT SUM(amount) FROM booking_payments
              WHERE nursery_id = ? AND payment_date = ?), 0)
            - COALESCE((SELECT SUM(amount) FROM booking_refunds
              WHERE nursery_id = ? AND refund_date = ?), 0) AS v`
        ).get(nurseryId, today, nurseryId, today, nurseryId, today) as { v: number }
      ).v,
      pending_bookings: (
        await db.prepare("SELECT COUNT(*) AS c FROM bookings WHERE nursery_id = ? AND status NOT IN ('COMPLETED','DELIVERED','CANCELLED','EXPIRED')")
          .get(nurseryId) as { c: number }
      ).c,
      staff_present: (
        await db.prepare("SELECT COUNT(DISTINCT staff_user_id) AS c FROM attendance_logs WHERE nursery_id = ? AND attendance_date = ? AND staff_user_id IS NOT NULL AND status IN ('PRESENT','HALF_DAY')")
          .get(nurseryId, today) as { c: number }
      ).c,
      labour_present: (
        await db.prepare("SELECT COUNT(DISTINCT labour_id) AS c FROM attendance_logs WHERE nursery_id = ? AND attendance_date = ? AND labour_id IS NOT NULL AND status IN ('PRESENT','HALF_DAY')")
          .get(nurseryId, today) as { c: number }
      ).c,
      overdue_followups: (
        await db.prepare("SELECT COUNT(*) AS c FROM reminders WHERE nursery_id = ? AND status IN ('PENDING','RESCHEDULED') AND reminder_date < ?")
          .get(nurseryId, today) as { c: number }
      ).c,
      tasks_due_today: (
        await db.prepare("SELECT COUNT(*) AS c FROM tasks WHERE nursery_id = ? AND due_date = ? AND status IN ('PENDING','IN_PROGRESS')")
          .get(nurseryId, today) as { c: number }
      ).c,
    };

    const salesTrend = await db
      .prepare(
        `SELECT invoice_date AS date, COALESCE(SUM(total_amount), 0) AS sales, COUNT(*) AS count
         FROM sales WHERE nursery_id = ? AND payment_status != 'CANCELLED' AND invoice_date >= ? AND invoice_date <= ?
         GROUP BY invoice_date ORDER BY invoice_date ASC`
      )
      .all(nurseryId, from, to);

    const purchaseTrend = await db.prepare(
      `SELECT purchase_date AS date, COALESCE(SUM(total_amount), 0) AS amount, COUNT(*) AS count
       FROM purchases WHERE nursery_id = ? AND status != 'CANCELLED'
         AND purchase_date BETWEEN ? AND ?
       GROUP BY purchase_date ORDER BY purchase_date`
    ).all(nurseryId, from, to);

    const expenseTrend = await db.prepare(
      `SELECT expense_date AS date, COALESCE(SUM(amount), 0) AS amount, COUNT(*) AS count
       FROM expenses WHERE nursery_id = ? AND expense_date BETWEEN ? AND ?
       GROUP BY expense_date ORDER BY expense_date`
    ).all(nurseryId, from, to);

    const collectionTrend = await db.prepare(
      `SELECT event.date, SUM(event.amount) AS amount, SUM(event.payment_count) AS count
       FROM (
         SELECT payment_date AS date, amount, 1 AS payment_count
         FROM payments
         WHERE nursery_id = ? AND payment_date BETWEEN ? AND ?
           AND notes NOT LIKE 'Applied booking advance %'
         UNION ALL
         SELECT payment_date AS date, amount, 1 AS payment_count
         FROM booking_payments
         WHERE nursery_id = ? AND payment_date BETWEEN ? AND ?
         UNION ALL
         SELECT refund_date AS date, -amount, 0 AS payment_count
         FROM booking_refunds
         WHERE nursery_id = ? AND refund_date BETWEEN ? AND ?
       ) event
       GROUP BY event.date ORDER BY event.date`
    ).all(nurseryId, from, to, nurseryId, from, to, nurseryId, from, to);

    const productionTrend = await db.prepare(
      `SELECT sowing_date AS date, COUNT(*) AS count,
        COALESCE(SUM(healthy_qty), 0) AS ready_quantity,
        COALESCE(SUM(total_seeds_used), 0) AS seeds_used
       FROM production_batches
       WHERE nursery_id = ? AND stage != 'Cancelled' AND sowing_date BETWEEN ? AND ?
       GROUP BY sowing_date ORDER BY sowing_date`
    ).all(nurseryId, from, to);

    const recentPurchases = await db
      .prepare(
        `SELECT p.id, p.purchase_number, p.purchase_type, p.purchase_date, p.total_amount, p.status, s.name AS supplier_name
         FROM purchases p JOIN suppliers s ON s.id = p.supplier_id AND s.nursery_id = p.nursery_id
         WHERE p.nursery_id = ? AND p.purchase_date >= ? AND p.purchase_date <= ? AND p.status != 'CANCELLED'
         ORDER BY p.purchase_date DESC, p.id DESC LIMIT 6`
      )
      .all(nurseryId, from, to);

    const productionOverview = await db
      .prepare(
        `SELECT stage, COUNT(*) AS count, COALESCE(SUM(healthy_qty), 0) AS healthy_qty, COALESCE(SUM(total_seeds_used), 0) AS seeds_used
         FROM production_batches WHERE nursery_id = ? AND stage != 'Cancelled' GROUP BY stage`
      )
      .all(nurseryId);

    // True Financial Overview in selected range (COGS-based, no double counting!)
    const salesRevRow = await db
      .prepare(
        `SELECT COALESCE(SUM(s.total_amount), 0) AS revenue,
          COALESCE((SELECT SUM(si.cogs_total) FROM sale_items si JOIN sales sx ON sx.id = si.sale_id AND sx.nursery_id = si.nursery_id WHERE si.nursery_id = s.nursery_id AND sx.payment_status != 'CANCELLED' AND sx.invoice_date >= ? AND sx.invoice_date <= ?), 0) AS cogs
         FROM sales s WHERE s.nursery_id = ? AND s.payment_status != 'CANCELLED' AND s.invoice_date >= ? AND s.invoice_date <= ?`
      )
      .get(from, to, nurseryId, from, to) as { revenue: number; cogs: number };

    const opExp = (
      await db
        .prepare('SELECT COALESCE(SUM(amount), 0) AS v FROM expenses WHERE nursery_id = ? AND is_direct_batch_cost = 0 AND expense_date >= ? AND expense_date <= ?')
        .get(nurseryId, from, to) as { v: number }
    ).v;
    const genLab = (
      await db
        .prepare('SELECT COALESCE(SUM(total_amount), 0) AS v FROM labour_entries WHERE nursery_id = ? AND production_batch_id IS NULL AND work_date >= ? AND work_date <= ?')
        .get(nurseryId, from, to) as { v: number }
    ).v;
    const batchLab = (
      await db
        .prepare('SELECT COALESCE(SUM(total_amount), 0) AS v FROM labour_entries WHERE nursery_id = ? AND production_batch_id IS NOT NULL AND work_date >= ? AND work_date <= ?')
        .get(nurseryId, from, to) as { v: number }
    ).v;
    const grossProfit = Number((salesRevRow.revenue - salesRevRow.cogs).toFixed(2));
    const netProfit = Number((grossProfit - opExp - genLab).toFixed(2));

    const remindersOverview = {
      today: await db
        .prepare(
          `SELECT r.*, f.name AS farmer_name, f.mobile AS farmer_mobile FROM reminders r JOIN farmers f ON f.id = r.farmer_id AND f.nursery_id = r.nursery_id
           WHERE r.nursery_id = ? AND r.status IN ('PENDING','RESCHEDULED') AND r.reminder_date = ? ORDER BY r.id DESC LIMIT 6`
        )
        .all(nurseryId, today),
      overdueCount: (
        await db.prepare("SELECT COUNT(*) AS c FROM reminders WHERE nursery_id = ? AND status IN ('PENDING','RESCHEDULED') AND reminder_date < ?").get(nurseryId, today) as { c: number }
      ).c,
      upcomingCount: (
        await db.prepare("SELECT COUNT(*) AS c FROM reminders WHERE nursery_id = ? AND status IN ('PENDING','RESCHEDULED') AND reminder_date > ?").get(nurseryId, today) as { c: number }
      ).c,
    };

    const stockAlerts = {
      lowStock: await db
        .prepare(
          `SELECT p.id, p.name, p.name_mr, p.unit, p.min_stock_level, COALESCE(SUM(ib.available_qty), 0) AS available
           FROM products p LEFT JOIN inventory_batches ib ON ib.product_id = p.id AND ib.nursery_id = p.nursery_id AND ib.status = 'ACTIVE'
           WHERE p.nursery_id = ? AND p.is_active = 1 GROUP BY p.id HAVING available > 0 AND available <= p.min_stock_level LIMIT 8`
        )
        .all(nurseryId),
      expiring: await db
        .prepare(
          `SELECT ib.id, ib.batch_code, ib.expiry_date, ib.available_qty, ib.unit, p.name, p.product_type
           FROM inventory_batches ib JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id
           WHERE ib.nursery_id = ? AND ib.status = 'ACTIVE' AND ib.available_qty > 0 AND ib.expiry_date != '' AND ib.expiry_date <= ?
           ORDER BY ib.expiry_date ASC LIMIT 8`
        )
        .all(nurseryId, soon30),
    };

    res.json({
      range: { from, to },
      kpis,
      salesTrend,
      purchaseTrend,
      expenseTrend,
      collectionTrend,
      productionTrend,
      recentPurchases,
      productionOverview,
      financial: {
        revenue: salesRevRow.revenue,
        cogs: salesRevRow.cogs,
        gross_profit: grossProfit,
        operating_expenses: opExp,
        general_labour: genLab,
        batch_labour: batchLab,
        net_profit: netProfit,
        period_purchases: (
          await db
            .prepare("SELECT COALESCE(SUM(total_amount), 0) AS v FROM purchases WHERE nursery_id = ? AND purchase_date >= ? AND purchase_date <= ? AND status != 'CANCELLED'")
            .get(nurseryId, from, to) as { v: number }
        ).v,
      },
      remindersOverview,
      stockAlerts,
    });
  });

  // ---------------- NOTIFICATIONS ----------------
  app.get('/api/notifications', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const nurseryId = getNurseryId(req);
    await syncNotifications(nurseryId);
    const notifications = await getDb()
      .prepare('SELECT * FROM notifications WHERE nursery_id = ? ORDER BY is_read ASC, id DESC LIMIT 100')
      .all(nurseryId);
    const unreadCount = (
      await getDb().prepare('SELECT COUNT(*) AS c FROM notifications WHERE nursery_id = ? AND is_read = 0').get(nurseryId) as { c: number }
    ).c;
    res.json({ notifications, unreadCount });
  });

  app.post('/api/notifications/:id/read', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const id = toNum(req.params.id);
    const nurseryId = getNurseryId(req);
    const notification = await getDb().prepare('SELECT id FROM notifications WHERE id = ? AND nursery_id = ?').get(id, nurseryId);
    if (!notification) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    await getDb().prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND nursery_id = ?').run(id, nurseryId);
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    await getDb().prepare('UPDATE notifications SET is_read = 1 WHERE nursery_id = ?').run(getNurseryId(req));
    res.json({ ok: true });
  });

  // ---------------- COMPREHENSIVE REPORTS ----------------
  app.get('/api/reports', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    const nurseryId = getNurseryId(req);
    const db = getDb();
    const from = toStr(req.query.from) || todayISO().slice(0, 8) + '01';
    const to = toStr(req.query.to) || todayISO();
    const farmerId = Math.max(0, toNum(req.query.farmer_id));
    const supplierId = Math.max(0, toNum(req.query.supplier_id));
    const productId = Math.max(0, toNum(req.query.product_id));
    const categoryId = Math.max(0, toNum(req.query.category_id));

    const stockByCategory = await db
      .prepare(
        `SELECT c.name AS category_name, c.name_mr, p.product_type,
          COUNT(DISTINCT ib.id) AS batch_count,
          COALESCE(SUM(ib.available_qty), 0) AS total_qty,
          COALESCE(SUM(ib.available_qty * ib.unit_cost), 0) AS stock_value
         FROM inventory_batches ib
         JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id
         JOIN categories c ON c.id = p.category_id AND c.nursery_id = p.nursery_id
         WHERE ib.nursery_id = ? AND ib.status = 'ACTIVE' AND ib.available_qty > 0
           AND (? = 0 OR p.id = ?) AND (? = 0 OR c.id = ?)
         GROUP BY c.id, p.product_type
         ORDER BY stock_value DESC`
      )
      .all(nurseryId, productId, productId, categoryId, categoryId);

    const sourcePlantStock = await db
      .prepare(
        `SELECT p.id, p.name, p.name_mr, p.variety, p.unit,
          COALESCE(SUM(CASE WHEN ib.source = 'PURCHASED' THEN ib.available_qty ELSE 0 END), 0) AS purchased_qty,
          COALESCE(SUM(CASE WHEN ib.source = 'NURSERY_PRODUCED' THEN ib.available_qty ELSE 0 END), 0) AS produced_qty,
          COALESCE(SUM(ib.available_qty), 0) AS total_qty,
          COALESCE(SUM(ib.available_qty * ib.unit_cost), 0) AS total_value
         FROM products p
         JOIN inventory_batches ib ON ib.product_id = p.id AND ib.nursery_id = p.nursery_id AND ib.status = 'ACTIVE'
         WHERE p.nursery_id = ? AND p.product_type IN ('READY_PLANTS','SEEDLINGS')
           AND (? = 0 OR p.id = ?) AND (? = 0 OR p.category_id = ?)
         GROUP BY p.id HAVING total_qty > 0 ORDER BY p.name ASC`
      )
      .all(nurseryId, productId, productId, categoryId, categoryId);

    const purchaseBySupplier = await db
      .prepare(
        `SELECT s.id, s.name, s.mobile, s.village,
          COUNT(p.id) AS purchase_count,
          COALESCE(SUM(p.total_amount), 0) AS total_purchased,
          COALESCE(SUM(p.paid_amount), 0) AS total_paid,
          COALESCE(SUM(p.pending_amount), 0) AS outstanding
         FROM purchases p JOIN suppliers s ON s.id = p.supplier_id AND s.nursery_id = p.nursery_id
         WHERE p.nursery_id = ? AND p.status != 'CANCELLED' AND p.purchase_date >= ? AND p.purchase_date <= ?
           AND (? = 0 OR s.id = ?)
         GROUP BY s.id ORDER BY total_purchased DESC`
      )
      .all(nurseryId, from, to, supplierId, supplierId);

    const productionReport = await db
      .prepare(
        `SELECT pb.*, p.name AS target_product_name
         FROM production_batches pb JOIN products p ON p.id = pb.target_product_id AND p.nursery_id = pb.nursery_id
         WHERE pb.nursery_id = ? AND pb.sowing_date >= ? AND pb.sowing_date <= ?
           AND (? = 0 OR p.id = ?) AND (? = 0 OR p.category_id = ?)
         ORDER BY pb.sowing_date DESC`
      )
      .all(nurseryId, from, to, productId, productId, categoryId, categoryId);

    const salesBySource = await db
      .prepare(
        `SELECT si.source, p.product_type,
          COALESCE(SUM(si.quantity), 0) AS total_qty,
          COALESCE(SUM(si.line_total), 0) AS total_sales,
          COALESCE(SUM(si.cogs_total), 0) AS total_cogs,
          COALESCE(SUM(si.line_total - si.cogs_total), 0) AS gross_profit
         FROM sale_items si
         JOIN sales s ON s.id = si.sale_id AND s.nursery_id = si.nursery_id
         JOIN products p ON p.id = si.product_id AND p.nursery_id = si.nursery_id
         WHERE si.nursery_id = ? AND s.payment_status != 'CANCELLED' AND s.invoice_date >= ? AND s.invoice_date <= ?
           AND (? = 0 OR s.farmer_id = ?) AND (? = 0 OR p.id = ?) AND (? = 0 OR p.category_id = ?)
         GROUP BY si.source, p.product_type`
      )
      .all(nurseryId, from, to, farmerId, farmerId, productId, productId, categoryId, categoryId);

    const salesByProduct = await db
      .prepare(
        `SELECT p.name, p.name_mr, si.source, p.unit,
          COALESCE(SUM(si.quantity), 0) AS qty_sold,
          COALESCE(SUM(si.line_total), 0) AS revenue,
          COALESCE(SUM(si.cogs_total), 0) AS cogs
         FROM sale_items si
         JOIN sales s ON s.id = si.sale_id AND s.nursery_id = si.nursery_id
         JOIN products p ON p.id = si.product_id AND p.nursery_id = si.nursery_id
         WHERE si.nursery_id = ? AND s.payment_status != 'CANCELLED' AND s.invoice_date >= ? AND s.invoice_date <= ?
           AND (? = 0 OR s.farmer_id = ?) AND (? = 0 OR p.id = ?) AND (? = 0 OR p.category_id = ?)
         GROUP BY p.id, si.source ORDER BY revenue DESC`
      )
      .all(nurseryId, from, to, farmerId, farmerId, productId, productId, categoryId, categoryId);

    const collectionByMode = await db
      .prepare(
        `SELECT event.payment_mode, COALESCE(SUM(event.amount), 0) AS total_collected,
          COALESCE(SUM(event.payment_count), 0) AS count
         FROM (
           SELECT payment_mode, amount, 1 AS payment_count
           FROM payments
           WHERE nursery_id = ? AND payment_date BETWEEN ? AND ?
             AND notes NOT LIKE 'Applied booking advance %'
           UNION ALL
           SELECT payment_mode, amount, 1 AS payment_count
           FROM booking_payments
           WHERE nursery_id = ? AND payment_date BETWEEN ? AND ?
           UNION ALL
           SELECT payment_mode, -amount, 0 AS payment_count
           FROM booking_refunds
           WHERE nursery_id = ? AND refund_date BETWEEN ? AND ?
         ) event
         GROUP BY event.payment_mode ORDER BY event.payment_mode`
      )
      .all(nurseryId, from, to, nurseryId, from, to, nurseryId, from, to);

    const expenseByCategory = await db
      .prepare(
        `SELECT ec.name, ec.name_mr, e.is_direct_batch_cost, COALESCE(SUM(e.amount), 0) AS total
         FROM expenses e JOIN expense_categories ec ON ec.id = e.category_id AND ec.nursery_id = e.nursery_id
         WHERE e.nursery_id = ? AND e.expense_date >= ? AND e.expense_date <= ?
         GROUP BY ec.id, e.is_direct_batch_cost ORDER BY total DESC`
      )
      .all(nurseryId, from, to);

    const topFarmers = await db
      .prepare(
        `SELECT f.id, f.name, f.mobile, f.village,
          COUNT(s.id) AS invoice_count,
          COALESCE(SUM(s.total_amount), 0) AS total_spent,
          COALESCE(SUM(s.paid_amount), 0) AS total_paid,
          COALESCE(SUM(s.pending_amount), 0) AS outstanding
         FROM farmers f LEFT JOIN sales s ON s.farmer_id = f.id AND s.nursery_id = f.nursery_id AND s.payment_status != 'CANCELLED' AND s.invoice_date >= ? AND s.invoice_date <= ?
         WHERE f.nursery_id = ? AND (? = 0 OR f.id = ?)
         GROUP BY f.id HAVING invoice_count > 0 ORDER BY total_spent DESC LIMIT 50`
      )
      .all(from, to, nurseryId, farmerId, farmerId);

    const labourReport = await db
      .prepare(
        `SELECT l.id, l.name, l.mobile, l.work_type,
          COUNT(le.id) AS entries_count,
          COALESCE(SUM(le.days_worked), 0) AS total_days,
          COALESCE(SUM(le.total_amount), 0) AS total_earned,
          COALESCE(SUM(le.paid_amount), 0) AS total_paid,
          COALESCE(SUM(le.pending_amount), 0) AS pending
         FROM labour l LEFT JOIN labour_entries le ON le.labour_id = l.id AND le.nursery_id = l.nursery_id AND le.work_date >= ? AND le.work_date <= ?
         WHERE l.nursery_id = ?
         GROUP BY l.id ORDER BY total_earned DESC`
      )
      .all(from, to, nurseryId);

    const wastageReport = {
      purchaseRejected: await db
        .prepare(
          `SELECT pi.id, p.name AS product_name, pur.purchase_number, pur.purchase_date, pi.qty_rejected, pi.qty_damaged, pi.rejection_reason
           FROM purchase_items pi JOIN products p ON p.id = pi.product_id AND p.nursery_id = pi.nursery_id JOIN purchases pur ON pur.id = pi.purchase_id AND pur.nursery_id = pi.nursery_id
           WHERE pi.nursery_id = ? AND (pi.qty_rejected > 0 OR pi.qty_damaged > 0) AND pur.purchase_date >= ? AND pur.purchase_date <= ?`
        )
        .all(nurseryId, from, to),
      productionLosses: await db
        .prepare(
          `SELECT batch_code, crop_name, sowing_date, not_germinated_qty, dead_qty, damaged_qty, rejected_qty
           FROM production_batches WHERE nursery_id = ? AND (dead_qty > 0 OR damaged_qty > 0 OR rejected_qty > 0) AND sowing_date >= ? AND sowing_date <= ?`
        )
        .all(nurseryId, from, to),
      stockWastage: await db
        .prepare(
          `SELECT sa.*, p.name AS product_name, ib.batch_code
           FROM stock_adjustments sa JOIN products p ON p.id = sa.product_id AND p.nursery_id = sa.nursery_id JOIN inventory_batches ib ON ib.id = sa.inventory_batch_id AND ib.nursery_id = sa.nursery_id
           WHERE sa.nursery_id = ? AND sa.adjustment_type IN ('DAMAGE','WASTAGE','TRAY_LOST') AND sa.adjustment_date >= ? AND sa.adjustment_date <= ?`
        )
        .all(nurseryId, from, to),
    };

    const revRow = await db
      .prepare(
        `SELECT COALESCE(SUM(total_amount), 0) AS revenue, COALESCE(SUM(pending_amount), 0) AS period_outstanding
         FROM sales WHERE nursery_id = ? AND payment_status != 'CANCELLED' AND invoice_date >= ? AND invoice_date <= ?`
      )
      .get(nurseryId, from, to) as { revenue: number; period_outstanding: number };
    const cogsRow = await db
      .prepare(
        `SELECT COALESCE(SUM(si.cogs_total), 0) AS cogs FROM sale_items si JOIN sales s ON s.id = si.sale_id AND s.nursery_id = si.nursery_id
         WHERE si.nursery_id = ? AND s.payment_status != 'CANCELLED' AND s.invoice_date >= ? AND s.invoice_date <= ?`
      )
      .get(nurseryId, from, to) as { cogs: number };
    const opExpRow = await db
      .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE nursery_id = ? AND is_direct_batch_cost = 0 AND expense_date >= ? AND expense_date <= ?')
      .get(nurseryId, from, to) as { total: number };
    const genLabRow = await db
      .prepare('SELECT COALESCE(SUM(total_amount), 0) AS total FROM labour_entries WHERE nursery_id = ? AND production_batch_id IS NULL AND work_date >= ? AND work_date <= ?')
      .get(nurseryId, from, to) as { total: number };

    const grossProfit = Number((revRow.revenue - cogsRow.cogs).toFixed(2));
    const netProfit = Number((grossProfit - opExpRow.total - genLabRow.total).toFixed(2));

    res.json({
      range: { from, to },
      filters: { farmerId, supplierId, productId, categoryId },
      pnl: {
        revenue: revRow.revenue,
        cogs: cogsRow.cogs,
        gross_profit: grossProfit,
        operating_expenses: opExpRow.total,
        general_labour: genLabRow.total,
        net_profit: netProfit,
        customer_outstanding_all: (
          await db.prepare("SELECT COALESCE(SUM(pending_amount), 0) AS v FROM sales WHERE nursery_id = ? AND payment_status IN ('PENDING','PARTIAL')").get(nurseryId) as { v: number }
        ).v,
        supplier_outstanding_all: (
          await db.prepare("SELECT COALESCE(SUM(pending_amount), 0) AS v FROM purchases WHERE nursery_id = ? AND status IN ('CONFIRMED','PARTIAL')").get(nurseryId) as { v: number }
        ).v,
      },
      stockByCategory,
      sourcePlantStock,
      purchaseBySupplier,
      productionReport,
      salesBySource,
      salesByProduct,
      collectionByMode,
      expenseByCategory,
      topFarmers,
      labourReport,
      wastageReport,
    });
  });

  // ---------------- SETTINGS & USERS & BACKUPS ----------------
  app.get('/api/settings', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const settings = await getDb().prepare('SELECT * FROM nursery_settings WHERE nursery_id = ? ORDER BY id ASC LIMIT 1').get(getNurseryId(req));
    res.json({ settings });
  });

  app.put('/api/settings', requireNurseryAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const nurseryId = getNurseryId(req);
    const b = req.body ?? {};
    const logoUrl = toStr(b.logo_url);
    const upiId = toStr(b.upi_id);
    if (logoUrl) {
      try {
        if (new URL(logoUrl).protocol !== 'https:') throw new Error('Logo URL must use HTTPS.');
      } catch {
        res.status(400).json({ error: 'Enter a valid public HTTPS logo URL.' });
        return;
      }
    }
    if (upiId && !/^[\w.-]{2,128}@[A-Za-z0-9.-]{2,64}$/.test(upiId)) {
      res.status(400).json({ error: 'Enter a valid UPI ID, such as nursery@bank.' });
      return;
    }
    await getDb()
      .prepare(
        `UPDATE nursery_settings SET
          nursery_name = ?, owner_name = ?, mobile = ?, email = ?, address = ?,
          village = ?, taluka = ?, district = ?, state = ?, pin_code = ?, gst_number = ?,
          logo_url = ?, upi_id = ?, upi_payee_name = ?, invoice_prefix = ?, invoice_footer = ?, invoice_terms = ?, default_language = ?,
          date_format = ?, low_stock_threshold = ?, reminder_days_before = ?, default_payment_mode = ?,
          fifo_default = ?, updated_at = CURRENT_TIMESTAMP
         WHERE nursery_id = ?`
      )
      .run(
        toStr(b.nursery_name) || 'My Nursery',
        toStr(b.owner_name),
        toStr(b.mobile),
        toStr(b.email),
        toStr(b.address),
        toStr(b.village),
        toStr(b.taluka),
        toStr(b.district),
        toStr(b.state) || 'Maharashtra',
        toStr(b.pin_code),
        toStr(b.gst_number),
        logoUrl,
        upiId,
        toStr(b.upi_payee_name),
        toStr(b.invoice_prefix) || 'INV',
        toStr(b.invoice_footer),
        toStr(b.invoice_terms),
        b.default_language === 'mr' ? 'mr' : 'en',
        toStr(b.date_format) || 'DD/MM/YYYY',
        Math.max(1, toNum(b.low_stock_threshold, 25)),
        Math.max(0, toNum(b.reminder_days_before, 2)),
        toStr(b.default_payment_mode) || 'Cash',
        b.fifo_default ? 1 : 0,
        nurseryId
      );
    await logTenantAudit(nurseryId, req.user?.id || null, 'UPDATE', 'settings', 1, 'Updated nursery settings');
    res.json({ settings: await getDb().prepare('SELECT * FROM nursery_settings WHERE nursery_id = ? ORDER BY id ASC LIMIT 1').get(nurseryId) });
  });

  app.get('/api/users', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    const users = await getDb()
      .prepare('SELECT id, name, username, mobile, role, language, is_active, created_at FROM users WHERE nursery_id = ? ORDER BY id ASC')
      .all(getNurseryId(req));
    res.json({ users });
  });

  app.post('/api/users', requireTenantAuth, (_req, res) => {
    res.status(403).json({ error: 'User registration is available only in the Super Admin Dashboard.' });
  });

  app.post('/api/users/change-password', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    const userId = req.user?.id ?? 0;
    const nurseryId = getNurseryId(req);
    if (userId <= 0) {
      res.status(400).json({ error: 'Environment passcode account cannot change password here.' });
      return;
    }
    const { current_password, new_password } = req.body ?? {};
    if (!hasValidPasswordLength(new_password)) {
      res.status(400).json({ error: 'New password must be at least 12 characters.' });
      return;
    }
    const row = await getDb().prepare('SELECT password_hash FROM users WHERE id = ? AND nursery_id = ?').get(userId, nurseryId) as { password_hash: string } | undefined;
    if (!row || !verifyPassword(String(current_password ?? ''), row.password_hash)) {
      res.status(401).json({ error: 'Current password is incorrect.' });
      return;
    }
    await getDb().prepare('UPDATE users SET password_hash = ? WHERE id = ? AND nursery_id = ?').run(hashPassword(new_password), userId, nurseryId);
    await logTenantAudit(nurseryId, userId, 'PASSWORD_CHANGE', 'user', userId, 'Changed account password');
    res.json({ ok: true });
  });

  app.get('/api/audit-logs', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    const logs = await getDb()
      .prepare(
        `SELECT al.*, u.name AS user_name FROM audit_logs al LEFT JOIN users u ON u.id = al.user_id AND u.nursery_id = al.nursery_id WHERE al.nursery_id = ? ORDER BY al.id DESC LIMIT 150`
      )
      .all(getNurseryId(req));
    res.json({ logs });
  });

  app.get('/api/backups', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    if (req.user?.role !== 'nursery_admin') {
      res.status(403).json({ error: 'Only the nursery owner can manage backups.' });
      return;
    }
    const nurseryId = getNurseryId(req);
    const backups = await listBackupsWithStatus(nurseryId);
    res.json({
      backups,
      storage: {
        customerId: getCustomerId(),
        desktopMode: isDesktopMode(),
        dataDir: getDataDir(),
        backupDir: getBackupDir(),
        retentionPolicy: {
          dailyAutoKeep: 14,
          preMigrationKeep: 10,
          preUpdateKeep: 10,
          preRestoreKeep: 10,
          manualKeep: 'Unlimited',
        },
      },
    });
  });

  app.post('/api/backups/create', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (req.user?.role !== 'nursery_admin') {
      res.status(403).json({ error: 'Only the nursery owner can create backups.' });
      return;
    }
    try {
      const created = await createVerifiedBackup({
        backupType: 'MANUAL',
        userId: req.user?.id || null,
        nurseryId: getNurseryId(req),
        notes: toStr(req.body?.notes),
        recordInDb: true,
      });
      res.status(201).json({
        filename: created.filename,
        size_bytes: created.sizeBytes,
        sha256: created.sha256,
        backup_type: created.backupType,
        verified: created.verified,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Backup creation failed.' });
    }
  });

  app.post('/api/backups/validate', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (req.user?.role !== 'nursery_admin') {
      res.status(403).json({ error: 'Only the nursery owner can validate backups.' });
      return;
    }
    const nurseryId = getNurseryId(req);
    const resolved = resolveSafeBackupPath(toStr(req.body?.filename), nurseryId);
    if (!resolved || !fs.existsSync(resolved.fullPath)) {
      res.status(404).json({ error: 'Backup file not found.' });
      return;
    }
    const validation = await validateBackupFile(resolved.fullPath, nurseryId);
    if (validation.valid) {
      try {
        await getDb()
          .prepare('UPDATE backups SET verified = 1, sha256 = ? WHERE filename = ? AND nursery_id = ?')
          .run(validation.sha256, resolved.filename, nurseryId);
      } catch {
        // A missing database record does not invalidate a valid tenant backup file.
      }
    }
    res.json({ filename: resolved.filename, ...validation });
  });

  app.get('/api/backups/download/:filename', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    if (req.user?.role !== 'nursery_admin') {
      res.status(403).json({ error: 'Only the nursery owner can download backups.' });
      return;
    }
    const resolved = resolveSafeBackupPath(toStr(req.params.filename), getNurseryId(req));
    if (!resolved || !fs.existsSync(resolved.fullPath)) {
      res.status(404).json({ error: 'Backup file not found.' });
      return;
    }
    res.download(resolved.fullPath, resolved.filename);
  });

  app.post('/api/backups/restore', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    if (req.user?.role !== 'nursery_admin') {
      res.status(403).json({ error: 'Only the nursery owner can restore database backups.' });
      return;
    }
    try {
      const result = await restoreVerifiedBackup(toStr(req.body?.filename), req.user?.id || null, getNurseryId(req));
      res.json({ ok: true, ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Restore failed.';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });
}
