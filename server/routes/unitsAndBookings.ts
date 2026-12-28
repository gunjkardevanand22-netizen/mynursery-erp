import type { Express, Response } from 'express';
import { getDb, logAudit, nextCode, runInTransaction, todayISO } from '../db.ts';
import { requireNurseryManager, requireTenantAuth, type AuthenticatedRequest } from '../auth.ts';
import { refundableAdvanceBalance } from '../bookingDomain.ts';
import { canConvertDimensions, convertUnitQuantity, getUnitFactor } from '../unitConversion.ts';

const UNIT_DIMENSIONS = new Set(['COUNT', 'MASS', 'VOLUME', 'LENGTH', 'PACKAGING']);

function toNum(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toStr(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function nurseryId(req: AuthenticatedRequest): number {
  const id = Number(req.user?.nurseryId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Authenticated nursery is missing.');
  return id;
}

async function allocateAvailableStock(
  db: ReturnType<typeof getDb>,
  tenantId: number,
  bookingId: number,
  bookingNumber: string,
  bookingItemId: number,
  productId: number,
  quantityNeeded: number,
  userId: number | null
): Promise<number> {
  if (quantityNeeded <= 0.0001) return 0;
  const batches = await db.prepare(
    `SELECT id, available_qty, unit, unit_cost, source
     FROM inventory_batches
     WHERE nursery_id = ? AND product_id = ? AND status = 'ACTIVE' AND available_qty > 0
     ORDER BY batch_date ASC, id ASC FOR UPDATE`
  ).all<{ id: number; available_qty: number; unit: string; unit_cost: number; source: string }>(tenantId, productId);

  let remaining = quantityNeeded;
  let reserved = 0;
  for (const batch of batches) {
    if (remaining <= 0.0001) break;
    const take = Math.min(remaining, Number(batch.available_qty));
    if (take <= 0) continue;

    await db.prepare(
      'INSERT INTO booking_item_allocations (nursery_id, booking_item_id, inventory_batch_id, quantity_reserved) VALUES (?, ?, ?, ?)'
    ).run(tenantId, bookingItemId, batch.id, take);
    const newAvailable = Number((Number(batch.available_qty) - take).toFixed(4));
    await db.prepare('UPDATE inventory_batches SET available_qty = ?, status = ? WHERE id = ? AND nursery_id = ?')
      .run(newAvailable, newAvailable <= 0.0001 ? 'DEPLETED' : 'ACTIVE', batch.id, tenantId);
    await db.prepare(
      `INSERT INTO stock_transactions
       (nursery_id, tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes)
       VALUES (?, ?, ?, ?, ?, ?, 'MANUAL_ADJUSTMENT', ?, ?, ?, 'booking', ?, ?, ?)`
    ).run(
      tenantId,
      await nextCode('TX', 'stock_transactions', 'tx_code', tenantId),
      todayISO(),
      productId,
      batch.id,
      batch.source,
      -take,
      batch.unit,
      batch.unit_cost,
      bookingId,
      userId,
      `Reserved for ${bookingNumber}`
    );
    remaining = Number((remaining - take).toFixed(4));
    reserved += take;
  }
  return reserved;
}

async function refreshBookingStatus(db: ReturnType<typeof getDb>, tenantId: number, bookingId: number): Promise<string> {
  const items = await db.prepare(
    `SELECT i.quantity, i.delivered_quantity, i.stock_quantity, i.delivered_stock_quantity,
      COALESCE(SUM(a.quantity_reserved), 0) AS reserved_quantity
     FROM booking_items i
     LEFT JOIN booking_item_allocations a ON a.booking_item_id = i.id AND a.nursery_id = i.nursery_id
     WHERE i.booking_id = ? AND i.nursery_id = ?
     GROUP BY i.id`
  ).all<{
    quantity: number;
    delivered_quantity: number;
    stock_quantity: number;
    delivered_stock_quantity: number;
    reserved_quantity: number;
  }>(bookingId, tenantId);

  const allDelivered = items.length > 0 && items.every((item) => Number(item.delivered_quantity) + 0.0001 >= Number(item.quantity));
  const remainingStock = items.reduce((sum, item) => sum + Math.max(0, Number(item.stock_quantity) - Number(item.delivered_stock_quantity)), 0);
  const reservedStock = items.reduce((sum, item) => sum + Number(item.reserved_quantity), 0);
  const status = allDelivered
    ? 'COMPLETED'
    : items.some((item) => Number(item.delivered_quantity) > 0)
      ? 'PARTIAL_DELIVERY'
      : reservedStock <= 0.0001
        ? 'WAITING_STOCK'
        : reservedStock + 0.0001 < remainingStock
          ? 'PARTIALLY_RESERVED'
          : 'CONFIRMED';
  await db.prepare('UPDATE bookings SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND nursery_id = ?')
    .run(status, bookingId, tenantId);
  return status;
}

async function releaseBookingAllocations(
  db: ReturnType<typeof getDb>,
  tenantId: number,
  bookingId: number,
  bookingNumber: string,
  userId: number | null
): Promise<void> {
  const allocations = await db.prepare(
    `SELECT a.id, a.quantity_reserved, a.inventory_batch_id, b.product_id, b.source, b.unit, b.unit_cost
     FROM booking_item_allocations a JOIN inventory_batches b
       ON b.id = a.inventory_batch_id AND b.nursery_id = a.nursery_id
     WHERE a.nursery_id = ? AND a.booking_item_id IN
       (SELECT id FROM booking_items WHERE booking_id = ? AND nursery_id = ?)`
  ).all<{
    id: number; quantity_reserved: number; inventory_batch_id: number;
    product_id: number; source: string; unit: string; unit_cost: number;
  }>(tenantId, bookingId, tenantId);
  for (const allocation of allocations) {
    await db.prepare(
      `UPDATE inventory_batches SET available_qty = available_qty + ?, status = 'ACTIVE'
       WHERE id = ? AND nursery_id = ?`
    ).run(allocation.quantity_reserved, allocation.inventory_batch_id, tenantId);
    await db.prepare(
      `INSERT INTO stock_transactions
       (nursery_id, tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes)
       VALUES (?, ?, ?, ?, ?, ?, 'MANUAL_ADJUSTMENT', ?, ?, ?, 'booking', ?, ?, ?)`
    ).run(tenantId, await nextCode('TX', 'stock_transactions', 'tx_code', tenantId), todayISO(),
      allocation.product_id, allocation.inventory_batch_id, allocation.source, allocation.quantity_reserved,
      allocation.unit, allocation.unit_cost, bookingId, userId, `Released reservation for ${bookingNumber}`);
  }
  await db.prepare(
    'DELETE FROM booking_item_allocations WHERE nursery_id = ? AND booking_item_id IN (SELECT id FROM booking_items WHERE booking_id = ? AND nursery_id = ?)'
  ).run(tenantId, bookingId, tenantId);
}

export function registerUnitsAndBookingsRoutes(app: Express): void {
  app.get('/api/units', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const rows = await getDb().prepare(
      'SELECT id, code, name, abbreviation, dimension, is_active FROM units WHERE nursery_id = ? ORDER BY name'
    ).all(nurseryId(req));
    res.json({ units: rows });
  });

  app.post('/api/units', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = nurseryId(req);
    const code = toStr(req.body?.code);
    const name = toStr(req.body?.name);
    const abbreviation = toStr(req.body?.abbreviation) || code;
    const dimension = toStr(req.body?.dimension) || 'COUNT';
    if (!code || !name || code.length > 64 || name.length > 128 || abbreviation.length > 32 || !UNIT_DIMENSIONS.has(dimension)) {
      res.status(400).json({ error: 'Enter a unit code (up to 64 characters) and name (up to 128 characters).' });
      return;
    }
    try {
      const result = await getDb().prepare(
        'INSERT INTO units (nursery_id, code, name, abbreviation, dimension) VALUES (?, ?, ?, ?, ?)'
      ).run(tenantId, code, name, abbreviation, dimension);
      await logAudit(req.user?.id ?? null, 'CREATE', 'unit', Number(result.lastInsertRowid), `Created unit ${code}`);
      res.status(201).json({ id: Number(result.lastInsertRowid) });
    } catch (error) {
      if (error instanceof Error && error.message.toLowerCase().includes('duplicate')) {
        res.status(409).json({ error: 'A unit with this code already exists.' });
        return;
      }
      throw error;
    }
  });

  app.put('/api/units/:id', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = nurseryId(req);
    const id = toNum(req.params.id);
    const name = toStr(req.body?.name);
    const abbreviation = toStr(req.body?.abbreviation);
    const dimension = toStr(req.body?.dimension);
    const isActive = Number(req.body?.is_active);
    if (!id || !name || name.length > 128 || !abbreviation || abbreviation.length > 32 ||
      !UNIT_DIMENSIONS.has(dimension) || ![0, 1].includes(isActive)) {
      res.status(400).json({ error: 'Provide a valid unit name, abbreviation, dimension, and active status.' });
      return;
    }
    const result = await getDb().prepare(
      'UPDATE units SET name = ?, abbreviation = ?, dimension = ?, is_active = ? WHERE id = ? AND nursery_id = ?'
    ).run(name, abbreviation, dimension, isActive, id, tenantId);
    if (result.changes !== 1) {
      res.status(404).json({ error: 'Unit not found.' });
      return;
    }
    await logAudit(req.user?.id ?? null, 'UPDATE', 'unit', id, `Updated unit ${name}`);
    res.json({ ok: true });
  });

  app.get('/api/unit-conversions', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const conversions = await getDb().prepare(
      `SELECT c.id, c.from_unit_id, c.to_unit_id, c.factor,
        source.name AS from_name, source.code AS from_code, source.abbreviation AS from_abbreviation,
        source.is_active AS from_is_active,
        target.name AS to_name, target.code AS to_code, target.abbreviation AS to_abbreviation,
        target.is_active AS to_is_active
       FROM unit_conversions c
       JOIN units source ON source.id = c.from_unit_id AND source.nursery_id = c.nursery_id
       JOIN units target ON target.id = c.to_unit_id AND target.nursery_id = c.nursery_id
       WHERE c.nursery_id = ? ORDER BY source.name, target.name`
    ).all(nurseryId(req));
    res.json({ conversions });
  });

  app.post('/api/unit-conversions', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = nurseryId(req);
    const fromUnitId = toNum(req.body?.from_unit_id);
    const toUnitId = toNum(req.body?.to_unit_id);
    const factor = toNum(req.body?.factor);
    if (!fromUnitId || !toUnitId || fromUnitId === toUnitId || factor <= 0) {
      res.status(400).json({ error: 'Choose two different units and enter a conversion factor greater than zero.' });
      return;
    }
    const db = getDb();
    const units = await db.prepare('SELECT id, dimension FROM units WHERE nursery_id = ? AND id IN (?, ?) AND is_active = 1')
      .all<{ id: number; dimension: string }>(tenantId, fromUnitId, toUnitId);
    if (units.length !== 2) {
      res.status(400).json({ error: 'Both units must be active units belonging to this nursery.' });
      return;
    }
    if (!canConvertDimensions(units[0].dimension, units[1].dimension)) {
      res.status(400).json({ error: 'Only same-dimension units and count-to-packaging conversions are supported.' });
      return;
    }
    await db.prepare(
      `INSERT INTO unit_conversions (nursery_id, from_unit_id, to_unit_id, factor)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE factor = VALUES(factor)`
    ).run(tenantId, fromUnitId, toUnitId, factor);
    res.status(201).json({ ok: true });
  });

  app.get('/api/tray-capacities', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const mappings = await getDb().prepare(
      `SELECT m.id, m.tray_product_id, m.plant_product_id, m.capacity, m.notes,
        tray.name AS tray_name, plant.name AS plant_name
       FROM tray_capacity_mappings m
       JOIN products tray ON tray.id = m.tray_product_id AND tray.nursery_id = m.nursery_id
       JOIN products plant ON plant.id = m.plant_product_id AND plant.nursery_id = m.nursery_id
       WHERE m.nursery_id = ? ORDER BY tray.name, plant.name`
    ).all(nurseryId(req));
    res.json({ mappings });
  });

  app.post('/api/tray-capacities', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = nurseryId(req);
    const trayProductId = toNum(req.body?.tray_product_id);
    const plantProductId = toNum(req.body?.plant_product_id);
    const capacity = toNum(req.body?.capacity);
    if (!trayProductId || !plantProductId || trayProductId === plantProductId || capacity <= 0) {
      res.status(400).json({ error: 'Choose a tray and a different plant product, with a capacity greater than zero.' });
      return;
    }
    const db = getDb();
    const products = await db.prepare('SELECT id FROM products WHERE nursery_id = ? AND id IN (?, ?)')
      .all<{ id: number }>(tenantId, trayProductId, plantProductId);
    if (products.length !== 2) {
      res.status(400).json({ error: 'Both products must belong to this nursery.' });
      return;
    }
    await db.prepare(
      `INSERT INTO tray_capacity_mappings (nursery_id, tray_product_id, plant_product_id, capacity, notes)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE capacity = VALUES(capacity), notes = VALUES(notes)`
    ).run(tenantId, trayProductId, plantProductId, capacity, toStr(req.body?.notes));
    res.status(201).json({ ok: true });
  });

  app.get('/api/bookings/reports', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const tenantId = nurseryId(req);
    const from = toStr(req.query.from) || todayISO().slice(0, 8) + '01';
    const to = toStr(req.query.to) || todayISO();
    if (!validDate(from) || !validDate(to) || from > to) {
      res.status(400).json({ error: 'Booking report dates must be valid and the start date must not follow the end date.' });
      return;
    }
    const db = getDb();
    const pending = await db.prepare(
      `SELECT b.id, b.booking_number, b.booking_date, b.expected_delivery_date, b.status,
        b.total_amount, f.name AS farmer_name, f.mobile AS farmer_mobile
       FROM bookings b JOIN farmers f ON f.id = b.farmer_id AND f.nursery_id = b.nursery_id
       WHERE b.nursery_id = ? AND b.status NOT IN ('COMPLETED', 'CANCELLED', 'EXPIRED')
         AND b.booking_date BETWEEN ? AND ?
       ORDER BY b.expected_delivery_date, b.booking_date`
    ).all(tenantId, from, to);
    const today = todayISO();
    const upcomingEnd = new Date(`${today}T00:00:00.000Z`);
    upcomingEnd.setUTCDate(upcomingEnd.getUTCDate() + 30);
    const upcomingTo = upcomingEnd.toISOString().slice(0, 10);
    const upcoming = await db.prepare(
      `SELECT b.id, b.booking_number, b.booking_date, b.expected_delivery_date, b.status, b.total_amount,
        f.name AS farmer_name, f.mobile AS farmer_mobile
       FROM bookings b JOIN farmers f ON f.id = b.farmer_id AND f.nursery_id = b.nursery_id
       WHERE b.nursery_id = ? AND b.status NOT IN ('COMPLETED', 'CANCELLED', 'EXPIRED')
         AND b.expected_delivery_date BETWEEN ? AND ?
       ORDER BY b.expected_delivery_date`
    ).all(tenantId, today, upcomingTo);
    const advanceCollections = await db.prepare(
      `SELECT p.payment_mode,
        COALESCE(SUM(p.amount), 0) AS collected,
        COALESCE(SUM((SELECT SUM(r.amount) FROM booking_refunds r
          WHERE r.booking_payment_id = p.id AND r.nursery_id = p.nursery_id
            AND r.refund_date BETWEEN ? AND ?)), 0) AS refunded,
        COUNT(p.id) AS payment_count
       FROM booking_payments p
       WHERE p.nursery_id = ? AND p.payment_date BETWEEN ? AND ?
       GROUP BY p.payment_mode ORDER BY p.payment_mode`
    ).all(from, to, tenantId, from, to);
    const conversion = await db.prepare(
      `SELECT COUNT(b.id) AS booking_count,
        COUNT(DISTINCT CASE WHEN s.id IS NOT NULL THEN b.id END) AS converted_bookings,
        COUNT(DISTINCT s.id) AS invoice_count,
        COALESCE(SUM(s.total_amount), 0) AS invoiced_amount
       FROM bookings b
       LEFT JOIN sales s ON s.booking_id = b.id AND s.nursery_id = b.nursery_id
         AND s.payment_status != 'CANCELLED'
       WHERE b.nursery_id = ? AND b.booking_date BETWEEN ? AND ?`
    ).get(tenantId, from, to);
    res.json({ range: { from, to }, pending, upcoming, advanceCollections, conversion });
  });

  app.get('/api/bookings', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const tenantId = nurseryId(req);
    const status = toStr(req.query.status);
    const search = toStr(req.query.search).toLowerCase();
    let sql = `SELECT b.*, f.name AS farmer_name, f.mobile AS farmer_mobile,
      (SELECT COUNT(*) FROM booking_items i WHERE i.booking_id = b.id AND i.nursery_id = b.nursery_id) AS item_count,
      COALESCE((SELECT SUM(p.amount - p.applied_amount - COALESCE((SELECT SUM(r.amount) FROM booking_refunds r
        WHERE r.booking_payment_id = p.id AND r.nursery_id = p.nursery_id), 0))
        FROM booking_payments p WHERE p.booking_id = b.id AND p.nursery_id = b.nursery_id), 0)
        + COALESCE((SELECT SUM(s.paid_amount) FROM sales s WHERE s.booking_id = b.id AND s.nursery_id = b.nursery_id), 0) AS paid_amount
      FROM bookings b JOIN farmers f ON f.id = b.farmer_id AND f.nursery_id = b.nursery_id
      WHERE b.nursery_id = ?`;
    const params: Array<string | number> = [tenantId];
    if (status) {
      sql += ' AND b.status = ?';
      params.push(status);
    }
    if (search) {
      sql += ' AND (LOWER(b.booking_number) LIKE ? OR LOWER(f.name) LIKE ? OR f.mobile LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    sql += ' ORDER BY b.created_at DESC, b.id DESC LIMIT 500';
    res.json({ bookings: await getDb().prepare(sql).all(...params) });
  });

  app.get('/api/bookings/:id', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const tenantId = nurseryId(req);
    const id = toNum(req.params.id);
    const db = getDb();
    const booking = await db.prepare(
      `SELECT b.*, f.name AS farmer_name, f.mobile AS farmer_mobile, f.village AS farmer_village,
        COALESCE((SELECT SUM(p.amount - p.applied_amount - COALESCE((SELECT SUM(r.amount) FROM booking_refunds r
          WHERE r.booking_payment_id = p.id AND r.nursery_id = p.nursery_id), 0))
          FROM booking_payments p WHERE p.booking_id = b.id AND p.nursery_id = b.nursery_id), 0)
          + COALESCE((SELECT SUM(s.paid_amount) FROM sales s WHERE s.booking_id = b.id AND s.nursery_id = b.nursery_id), 0) AS paid_amount
       FROM bookings b JOIN farmers f ON f.id = b.farmer_id AND f.nursery_id = b.nursery_id
       WHERE b.id = ? AND b.nursery_id = ?`
    ).get(id, tenantId);
    if (!booking) {
      res.status(404).json({ error: 'Booking not found.' });
      return;
    }
    const items = await db.prepare(
      `SELECT i.*, p.name AS product_name, p.unit AS stock_unit,
        COALESCE((SELECT SUM(a.quantity_reserved) FROM booking_item_allocations a
          WHERE a.booking_item_id = i.id AND a.nursery_id = i.nursery_id), 0) AS reserved_quantity
       FROM booking_items i JOIN products p ON p.id = i.product_id AND p.nursery_id = i.nursery_id
       WHERE i.booking_id = ? AND i.nursery_id = ? ORDER BY i.id`
    ).all(id, tenantId);
    const payments = await db.prepare(
      `SELECT p.id, p.payment_code, p.payment_date, p.amount, p.applied_amount, p.payment_mode,
        p.reference_no, p.notes,
        COALESCE((SELECT SUM(r.amount) FROM booking_refunds r
          WHERE r.booking_payment_id = p.id AND r.nursery_id = p.nursery_id), 0) AS refunded_amount
       FROM booking_payments p WHERE p.booking_id = ? AND p.nursery_id = ? ORDER BY p.id`
    ).all(id, tenantId);
    const invoices = await db.prepare(
      'SELECT id, invoice_number, invoice_date, total_amount, paid_amount, pending_amount, payment_status FROM sales WHERE booking_id = ? AND nursery_id = ? ORDER BY id'
    ).all(id, tenantId);
    const deliveries = await db.prepare(
      `SELECT d.delivery_number, d.delivery_date, s.invoice_number, s.total_amount, s.pending_amount
       FROM booking_deliveries d JOIN sales s ON s.id = d.sale_id AND s.nursery_id = d.nursery_id
       WHERE d.booking_id = ? AND d.nursery_id = ? ORDER BY d.id`
    ).all(id, tenantId);
    const refunds = await db.prepare(
      `SELECT r.refund_number, r.refund_date, r.amount, r.payment_mode, r.reference_no, r.notes,
        p.payment_code
       FROM booking_refunds r JOIN booking_payments p
         ON p.id = r.booking_payment_id AND p.nursery_id = r.nursery_id
       WHERE r.booking_id = ? AND r.nursery_id = ? ORDER BY r.id`
    ).all(id, tenantId);
    res.json({ booking, items, payments, invoices, deliveries, refunds });
  });

  app.post('/api/bookings', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = nurseryId(req);
    const farmerId = toNum(req.body?.farmer_id);
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    const bookingDate = toStr(req.body?.booking_date) || todayISO();
    const expectedDeliveryDate = toStr(req.body?.expected_delivery_date);
    const globalDiscount = Math.max(0, toNum(req.body?.discount_amount));
    const initialAdvance = Math.max(0, toNum(req.body?.advance_amount));
    if (!farmerId || items.length === 0) {
      res.status(400).json({ error: 'Select a farmer and add at least one booking item.' });
      return;
    }

    try {
      const result = await runInTransaction(async (db) => {
        const farmer = await db.prepare('SELECT id, name FROM farmers WHERE id = ? AND nursery_id = ?').get<{ id: number; name: string }>(farmerId, tenantId);
        if (!farmer) throw new Error('Farmer not found for this nursery.');

        const bookingNumber = await nextCode('BKG', 'bookings', 'booking_number', tenantId);
        const bookingInsert = await db.prepare(
          `INSERT INTO bookings
           (nursery_id, booking_number, farmer_id, booking_date, expected_delivery_date, status, notes, created_by)
           VALUES (?, ?, ?, ?, ?, 'WAITING_STOCK', ?, ?)`
        ).run(tenantId, bookingNumber, farmerId, bookingDate, expectedDeliveryDate, toStr(req.body?.notes), req.user?.id ?? null);
        const bookingId = Number(bookingInsert.lastInsertRowid);
        let subtotal = 0;
        let taxTotal = 0;
        const createdItems: Array<{ id: number; productId: number; stockQuantity: number }> = [];

        for (const raw of items) {
          const productId = toNum(raw?.product_id);
          const quantity = toNum(raw?.quantity);
          const unit = toStr(raw?.unit);
          const unitPrice = Math.max(0, toNum(raw?.unit_price));
          const discount = Math.max(0, toNum(raw?.discount));
          const taxPercent = Math.max(0, toNum(raw?.tax_percent));
          if (!productId || quantity <= 0 || !unit) throw new Error('Each booking item needs a product, unit, and positive quantity.');
          if (discount > quantity * unitPrice + 0.01) throw new Error('A line discount cannot exceed that booking item value.');
          const product = await db.prepare(
            'SELECT id, name, unit FROM products WHERE id = ? AND nursery_id = ? AND is_active = 1'
          ).get<{ id: number; name: string; unit: string }>(productId, tenantId);
          if (!product) throw new Error('A selected product is not active in this nursery.');
          const factor = await getUnitFactor(db, tenantId, unit, product.unit);
          const stockQuantity = Number((quantity * factor).toFixed(4));
          const taxable = Math.max(0, quantity * unitPrice - discount);
          const taxAmount = Number((taxable * taxPercent / 100).toFixed(2));
          const lineTotal = Number((taxable + taxAmount).toFixed(2));
          subtotal += taxable;
          taxTotal += taxAmount;
          const itemInsert = await db.prepare(
            `INSERT INTO booking_items
             (nursery_id, booking_id, product_id, quantity, unit, stock_quantity, unit_price, discount, tax_percent, line_total, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(tenantId, bookingId, productId, quantity, unit, stockQuantity, unitPrice, discount, taxPercent, lineTotal, toStr(raw?.notes));
          createdItems.push({ id: Number(itemInsert.lastInsertRowid), productId, stockQuantity });
        }

        const totalAmount = Math.max(0, Number((subtotal + taxTotal - globalDiscount).toFixed(2)));
        if (globalDiscount > subtotal + taxTotal || initialAdvance > totalAmount) {
          throw new Error('Discount or advance exceeds the booking total.');
        }
        await db.prepare(
          `UPDATE bookings SET subtotal = ?, discount_amount = ?, tax_amount = ?, total_amount = ?, advance_amount = ?
           WHERE id = ? AND nursery_id = ?`
        ).run(Number(subtotal.toFixed(2)), globalDiscount, Number(taxTotal.toFixed(2)), totalAmount, initialAdvance, bookingId, tenantId);

        for (const item of createdItems) {
          await allocateAvailableStock(db, tenantId, bookingId, bookingNumber, item.id, item.productId, item.stockQuantity, req.user?.id ?? null);
        }

        if (initialAdvance > 0) {
          await db.prepare(
            `INSERT INTO booking_payments
             (nursery_id, booking_id, payment_code, payment_date, amount, payment_mode, reference_no, notes, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            tenantId,
            bookingId,
            await nextCode('BKP', 'booking_payments', 'payment_code', tenantId),
            toStr(req.body?.payment_date) || bookingDate,
            initialAdvance,
            toStr(req.body?.payment_mode) || 'Cash',
            toStr(req.body?.reference_no),
            'Advance received at booking',
            req.user?.id ?? null
          );
        }
        const status = await refreshBookingStatus(db, tenantId, bookingId);
        await logAudit(req.user?.id ?? null, 'CREATE', 'booking', bookingId, `Created booking ${bookingNumber} for ${farmer.name}`);
        return { id: bookingId, booking_number: bookingNumber, total_amount: totalAmount, status };
      });
      res.status(201).json({ booking: result });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Booking could not be created.' });
    }
  });

  app.post('/api/bookings/:id/reserve', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = nurseryId(req);
    const bookingId = toNum(req.params.id);
    try {
      const status = await runInTransaction(async (db) => {
        const booking = await db.prepare('SELECT booking_number, status FROM bookings WHERE id = ? AND nursery_id = ? FOR UPDATE')
          .get<{ booking_number: string; status: string }>(bookingId, tenantId);
        if (!booking) throw new Error('Booking not found.');
        if (['CANCELLED', 'COMPLETED', 'EXPIRED'].includes(booking.status)) throw new Error('This booking cannot reserve more stock.');
        const items = await db.prepare(
          `SELECT i.id, i.product_id, i.stock_quantity, i.delivered_stock_quantity,
            COALESCE(SUM(a.quantity_reserved), 0) AS reserved_quantity
           FROM booking_items i LEFT JOIN booking_item_allocations a
             ON a.booking_item_id = i.id AND a.nursery_id = i.nursery_id
           WHERE i.booking_id = ? AND i.nursery_id = ?
           GROUP BY i.id`
        ).all<{ id: number; product_id: number; stock_quantity: number; delivered_stock_quantity: number; reserved_quantity: number }>(bookingId, tenantId);
        for (const item of items) {
          const needed = Number(item.stock_quantity) - Number(item.delivered_stock_quantity) - Number(item.reserved_quantity);
          await allocateAvailableStock(db, tenantId, bookingId, booking.booking_number, item.id, item.product_id, needed, req.user?.id ?? null);
        }
        const nextStatus = await refreshBookingStatus(db, tenantId, bookingId);
        await logAudit(req.user?.id ?? null, 'UPDATE', 'booking', bookingId, `Reserved available stock for ${booking.booking_number}`);
        return nextStatus;
      });
      res.json({ status });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Stock reservation failed.' });
    }
  });

  app.post('/api/bookings/:id/payments', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = nurseryId(req);
    const bookingId = toNum(req.params.id);
    const amount = toNum(req.body?.amount);
    if (amount <= 0) {
      res.status(400).json({ error: 'Payment amount must be greater than zero.' });
      return;
    }
    try {
      const paymentCode = await runInTransaction(async (db) => {
        const booking = await db.prepare('SELECT total_amount, advance_amount, status FROM bookings WHERE id = ? AND nursery_id = ? FOR UPDATE')
          .get<{ total_amount: number; advance_amount: number; status: string }>(bookingId, tenantId);
        if (!booking) throw new Error('Booking not found.');
        if (['CANCELLED', 'COMPLETED', 'EXPIRED', 'PARTIAL_DELIVERY'].includes(booking.status)) {
          throw new Error('After delivery, record payments against the generated invoice.');
        }
        if (amount > Number(booking.total_amount) - Number(booking.advance_amount) + 0.01) throw new Error('Payment exceeds the unpaid booking balance.');
        const code = await nextCode('BKP', 'booking_payments', 'payment_code', tenantId);
        await db.prepare(
          `INSERT INTO booking_payments
           (nursery_id, booking_id, payment_code, payment_date, amount, payment_mode, reference_no, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(tenantId, bookingId, code, toStr(req.body?.payment_date) || todayISO(), amount,
          toStr(req.body?.payment_mode) || 'Cash', toStr(req.body?.reference_no), toStr(req.body?.notes), req.user?.id ?? null);
        await db.prepare('UPDATE bookings SET advance_amount = advance_amount + ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND nursery_id = ?')
          .run(amount, bookingId, tenantId);
        await logAudit(req.user?.id ?? null, 'PAYMENT', 'booking', bookingId, `Received ${amount} advance payment`);
        return code;
      });
      res.status(201).json({ payment_code: paymentCode });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Booking payment could not be recorded.' });
    }
  });

  app.post('/api/bookings/:id/payments/:paymentId/refunds', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = nurseryId(req);
    const bookingId = toNum(req.params.id);
    const paymentId = toNum(req.params.paymentId);
    const amount = toNum(req.body?.amount);
    const refundDate = toStr(req.body?.refund_date) || todayISO();
    const paymentMode = toStr(req.body?.payment_mode) || 'Cash';
    const referenceNo = toStr(req.body?.reference_no);
    const notes = toStr(req.body?.notes);
    if (!bookingId || !paymentId || amount <= 0 || !validDate(refundDate) ||
      paymentMode.length > 64 || referenceNo.length > 255 || notes.length > 512) {
      res.status(400).json({ error: 'Enter a valid refund amount, date, and payment details.' });
      return;
    }
    try {
      const refund = await runInTransaction(async (db) => {
        const booking = await db.prepare(
          'SELECT id, booking_number, advance_amount FROM bookings WHERE id = ? AND nursery_id = ? FOR UPDATE'
        ).get<{ id: number; booking_number: string; advance_amount: number }>(bookingId, tenantId);
        if (!booking) throw new Error('Booking not found.');
        const payment = await db.prepare(
          `SELECT id, amount, applied_amount FROM booking_payments
           WHERE id = ? AND booking_id = ? AND nursery_id = ? FOR UPDATE`
        ).get<{ id: number; amount: number; applied_amount: number }>(paymentId, bookingId, tenantId);
        if (!payment) throw new Error('Booking payment not found.');
        const priorRefunds = await db.prepare(
          'SELECT COALESCE(SUM(amount), 0) AS total FROM booking_refunds WHERE booking_payment_id = ? AND nursery_id = ?'
        ).get<{ total: number }>(paymentId, tenantId);
        const refundable = refundableAdvanceBalance(
          Number(payment.amount),
          Number(payment.applied_amount),
          Number(priorRefunds?.total ?? 0)
        );
        if (amount > refundable + 0.001) throw new Error('Refund exceeds the un-applied balance of this payment.');
        if (amount > Number(booking.advance_amount) + 0.001) throw new Error('Refund exceeds the booking advance balance.');
        const refundNumber = await nextCode('BKR', 'booking_refunds', 'refund_number', tenantId);
        await db.prepare(
          `INSERT INTO booking_refunds
            (nursery_id, booking_id, booking_payment_id, refund_number, refund_date, amount,
             payment_mode, reference_no, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(tenantId, bookingId, paymentId, refundNumber, refundDate, Number(amount.toFixed(2)),
          paymentMode, referenceNo, notes, req.user?.id ?? null);
        await db.prepare(
          'UPDATE bookings SET advance_amount = GREATEST(0, advance_amount - ?), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND nursery_id = ?'
        ).run(amount, bookingId, tenantId);
        await logAudit(req.user?.id ?? null, 'REFUND', 'booking', bookingId,
          `Refunded ${amount.toFixed(2)} from ${paymentId} for ${booking.booking_number}`);
        return { refund_number: refundNumber, refundable_balance: Number((refundable - amount).toFixed(2)) };
      });
      res.status(201).json(refund);
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Booking refund could not be recorded.' });
    }
  });

  app.post('/api/bookings/:id/deliver', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = nurseryId(req);
    const bookingId = toNum(req.params.id);
    const deliveries = Array.isArray(req.body?.items) ? req.body.items : [];
    if (deliveries.length === 0) {
      res.status(400).json({ error: 'Enter at least one delivery quantity.' });
      return;
    }
    try {
      const sale = await runInTransaction(async (db) => {
        const booking = await db.prepare('SELECT * FROM bookings WHERE id = ? AND nursery_id = ? FOR UPDATE')
          .get<Record<string, unknown> & { id: number; booking_number: string; farmer_id: number; status: string; discount_amount: number; subtotal: number; tax_amount: number }>(bookingId, tenantId);
        if (!booking) throw new Error('Booking not found.');
        if (['CANCELLED', 'COMPLETED', 'EXPIRED'].includes(booking.status)) throw new Error('This booking cannot be delivered.');

        const selected = new Map<number, number>();
        for (const raw of deliveries) {
          const itemId = toNum(raw?.booking_item_id);
          const quantity = toNum(raw?.quantity);
          if (!itemId || quantity <= 0 || selected.has(itemId)) throw new Error('Each delivery line needs a unique booking item and positive quantity.');
          selected.set(itemId, quantity);
        }

        const prepared: Array<{
          item: { id: number; product_id: number; quantity: number; unit: string; stock_quantity: number; delivered_quantity: number; delivered_stock_quantity: number; unit_price: number; discount: number; tax_percent: number; product_name: string; product_unit: string };
          quantity: number;
          stockQuantity: number;
          discount: number;
          parts: Array<{
            allocation: { id: number; inventory_batch_id: number; quantity_reserved: number; unit: string; unit_cost: number; source: string };
            quantity: number;
            discount: number;
            taxable: number;
            taxAmount: number;
            lineTotal: number;
          }>;
        }> = [];
        for (const [itemId, quantity] of selected) {
          const item = await db.prepare(
            `SELECT i.*, p.name AS product_name, p.unit AS product_unit
             FROM booking_items i JOIN products p ON p.id = i.product_id AND p.nursery_id = i.nursery_id
             WHERE i.id = ? AND i.booking_id = ? AND i.nursery_id = ? FOR UPDATE`
          ).get<{
            id: number; product_id: number; quantity: number; unit: string; stock_quantity: number; delivered_quantity: number;
            delivered_stock_quantity: number; unit_price: number; discount: number; tax_percent: number; product_name: string; product_unit: string;
          }>(itemId, bookingId, tenantId);
          if (!item) throw new Error('Booking item not found.');
          if (quantity > Number(item.quantity) - Number(item.delivered_quantity) + 0.0001) {
            throw new Error(`Delivery quantity exceeds the remaining order for ${item.product_name}.`);
          }
          const factor = Number(item.stock_quantity) / Number(item.quantity);
          const stockQuantity = Number((quantity * factor).toFixed(4));
          const allocations = await db.prepare(
            `SELECT a.id, a.inventory_batch_id, a.quantity_reserved, b.unit, b.unit_cost, b.source
             FROM booking_item_allocations a JOIN inventory_batches b
               ON b.id = a.inventory_batch_id AND b.nursery_id = a.nursery_id
             WHERE a.booking_item_id = ? AND a.nursery_id = ? ORDER BY a.id FOR UPDATE`
          ).all<{ id: number; inventory_batch_id: number; quantity_reserved: number; unit: string; unit_cost: number; source: string }>(itemId, tenantId);
          const reserved = allocations.reduce((sum, allocation) => sum + Number(allocation.quantity_reserved), 0);
          if (stockQuantity > reserved + 0.0001) throw new Error(`Reserve sufficient stock for ${item.product_name} before delivery.`);
          const alreadyDiscounted = await db.prepare(
            'SELECT COALESCE(SUM(discount), 0) AS amount FROM sale_items WHERE booking_item_id = ? AND nursery_id = ?'
          ).get<{ amount: number }>(itemId, tenantId);
          const completesLine = quantity + Number(item.delivered_quantity) + 0.0001 >= Number(item.quantity);
          const discountRemaining = Number(item.discount) - Number(alreadyDiscounted?.amount ?? 0);
          const discount = completesLine
            ? Number(discountRemaining.toFixed(2))
            : Number((Number(item.discount) * quantity / Number(item.quantity)).toFixed(2));

          const pricePerStockUnit = Number(item.unit_price) / factor;
          let stockRemaining = stockQuantity;
          let lineDiscountRemaining = discount;
          const parts = [];
          for (const allocation of allocations) {
            if (stockRemaining <= 0.0001) break;
            const take = Math.min(stockRemaining, Number(allocation.quantity_reserved));
            if (take <= 0) continue;
            const finalPart = stockRemaining - take <= 0.0001;
            const partDiscount = finalPart
              ? lineDiscountRemaining
              : Number((discount * take / stockQuantity).toFixed(2));
            const taxable = Math.max(0, take * pricePerStockUnit - partDiscount);
            const taxAmount = Number((taxable * Number(item.tax_percent) / 100).toFixed(2));
            parts.push({
              allocation,
              quantity: take,
              discount: partDiscount,
              taxable,
              taxAmount,
              lineTotal: Number((taxable + taxAmount).toFixed(2)),
            });
            stockRemaining = Number((stockRemaining - take).toFixed(4));
            lineDiscountRemaining = Number((lineDiscountRemaining - partDiscount).toFixed(2));
          }
          if (stockRemaining > 0.0001) throw new Error(`Reserved batch allocation is incomplete for ${item.product_name}.`);
          prepared.push({ item, quantity, stockQuantity, discount, parts });
        }

        const subtotal = prepared.reduce((sum, line) => sum + line.parts.reduce((partSum, part) => partSum + part.taxable, 0), 0);
        const taxTotal = prepared.reduce((sum, line) => sum + line.parts.reduce((partSum, part) => partSum + part.taxAmount, 0), 0);
        const deliveredGross = subtotal + taxTotal;
        const bookedGross = Number(booking.subtotal) + Number(booking.tax_amount);
        const priorDiscount = await db.prepare('SELECT COALESCE(SUM(discount_amount), 0) AS amount FROM sales WHERE booking_id = ? AND nursery_id = ?')
          .get<{ amount: number }>(bookingId, tenantId);
        const allItems = await db.prepare('SELECT id, quantity, delivered_quantity FROM booking_items WHERE booking_id = ? AND nursery_id = ?')
          .all<{ id: number; quantity: number; delivered_quantity: number }>(bookingId, tenantId);
        const deliveredByItem = new Map(prepared.map((line) => [line.item.id, line.quantity]));
        const allComplete = allItems.every((item) =>
          Number(item.delivered_quantity) + (deliveredByItem.get(item.id) ?? 0) + 0.0001 >= Number(item.quantity)
        );
        const globalDiscount = allComplete
          ? Math.max(0, Number(booking.discount_amount) - Number(priorDiscount?.amount ?? 0))
          : bookedGross > 0
            ? Number((Number(booking.discount_amount) * deliveredGross / bookedGross).toFixed(2))
            : 0;
        const totalAmount = Math.max(0, Number((subtotal + taxTotal - globalDiscount).toFixed(2)));

        const settings = await db.prepare('SELECT invoice_prefix, next_invoice_number FROM nursery_settings WHERE nursery_id = ? ORDER BY id LIMIT 1 FOR UPDATE')
          .get<{ invoice_prefix: string; next_invoice_number: number }>(tenantId);
        if (!settings) throw new Error('Nursery invoice settings are missing.');
        let sequence = Number(settings.next_invoice_number) || 1;
        let invoiceNumber = `${settings.invoice_prefix || 'INV'}-${String(sequence).padStart(4, '0')}`;
        while (await db.prepare('SELECT 1 FROM sales WHERE nursery_id = ? AND invoice_number = ?').get(tenantId, invoiceNumber)) {
          sequence += 1;
          invoiceNumber = `${settings.invoice_prefix || 'INV'}-${String(sequence).padStart(4, '0')}`;
        }
        await db.prepare('UPDATE nursery_settings SET next_invoice_number = ? WHERE nursery_id = ?').run(sequence + 1, tenantId);

        const unapplied = await db.prepare(
          `SELECT p.id, p.payment_code, p.payment_date, p.payment_mode, p.reference_no, p.amount, p.applied_amount,
            COALESCE((SELECT SUM(r.amount) FROM booking_refunds r
              WHERE r.booking_payment_id = p.id AND r.nursery_id = p.nursery_id), 0) AS refunded_amount
           FROM booking_payments p WHERE p.booking_id = ? AND p.nursery_id = ? ORDER BY p.id`
        ).all<{
          id: number; payment_code: string; payment_date: string; payment_mode: string;
          reference_no: string; amount: number; applied_amount: number; refunded_amount: number;
        }>(bookingId, tenantId);
        const availableAdvance = unapplied.reduce((sum, payment) =>
          sum + Number(payment.amount) - Number(payment.applied_amount) - Number(payment.refunded_amount), 0);
        const paidAmount = Math.min(totalAmount, availableAdvance);
        const pendingAmount = Math.max(0, Number((totalAmount - paidAmount).toFixed(2)));
        const saleInsert = await db.prepare(
          `INSERT INTO sales
           (nursery_id, invoice_number, invoice_date, farmer_id, subtotal, discount_amount, tax_amount, total_amount,
            paid_amount, pending_amount, payment_status, notes, created_by, booking_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(tenantId, invoiceNumber, todayISO(), booking.farmer_id, Number(subtotal.toFixed(2)), globalDiscount,
          Number(taxTotal.toFixed(2)), totalAmount, paidAmount, pendingAmount,
          pendingAmount <= 0 ? 'PAID' : paidAmount > 0 ? 'PARTIAL' : 'PENDING',
          `Delivery against booking ${booking.booking_number}`, req.user?.id ?? null, bookingId);
        const saleId = Number(saleInsert.lastInsertRowid);
        const deliveryNumber = await nextCode('BDL', 'booking_deliveries', 'delivery_number', tenantId);
        await db.prepare(
          `INSERT INTO booking_deliveries
            (nursery_id, booking_id, sale_id, delivery_number, delivery_date, created_by)
           VALUES (?, ?, ?, ?, ?, ?)`
        ).run(tenantId, bookingId, saleId, deliveryNumber, todayISO(), req.user?.id ?? null);

        let remainingAdvance = paidAmount;
        for (const payment of unapplied) {
          if (remainingAdvance <= 0.001) break;
          const available = Number(payment.amount) - Number(payment.applied_amount) - Number(payment.refunded_amount);
          const apply = Math.min(available, remainingAdvance);
          if (apply <= 0) continue;
          await db.prepare(
            `INSERT INTO payments
             (nursery_id, payment_code, sale_id, farmer_id, payment_date, amount, payment_mode, reference_no, notes, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(tenantId, await nextCode('PAY', 'payments', 'payment_code', tenantId), saleId, booking.farmer_id,
            payment.payment_date, apply, payment.payment_mode, payment.reference_no,
            `Applied booking advance ${payment.payment_code}`, req.user?.id ?? null);
          await db.prepare('UPDATE booking_payments SET applied_amount = applied_amount + ? WHERE id = ? AND nursery_id = ?')
            .run(apply, payment.id, tenantId);
          remainingAdvance = Number((remainingAdvance - apply).toFixed(2));
        }

        for (const line of prepared) {
          const pricePerStockUnit = Number(line.item.unit_price) / (Number(line.item.stock_quantity) / Number(line.item.quantity));
          for (const part of line.parts) {
            const allocation = part.allocation;
            await db.prepare(
              `INSERT INTO sale_items
               (nursery_id, sale_id, product_id, inventory_batch_id, source, quantity, unit, entered_quantity, entered_unit, unit_cost,
                selling_price, discount, tax_percent, tax_amount, line_total, cogs_total, booking_item_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(tenantId, saleId, line.item.product_id, allocation.inventory_batch_id, allocation.source, part.quantity,
              allocation.unit,
              convertUnitQuantity(
                Number(line.item.quantity) * (Number(part.quantity) / Number(line.item.stock_quantity)),
                1
              ),
              line.item.unit,
              allocation.unit_cost, pricePerStockUnit, part.discount, Number(line.item.tax_percent),
              part.taxAmount, part.lineTotal, Number((part.quantity * Number(allocation.unit_cost)).toFixed(2)), line.item.id);

            const txCode = await nextCode('TX', 'stock_transactions', 'tx_code', tenantId);
            await db.prepare(
              `INSERT INTO stock_transactions
               (nursery_id, tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes)
               VALUES (?, ?, ?, ?, ?, ?, 'MANUAL_ADJUSTMENT', 0, ?, ?, 'sale', ?, ?, ?)`
            ).run(tenantId, txCode, todayISO(), line.item.product_id, allocation.inventory_batch_id, allocation.source,
              allocation.unit, allocation.unit_cost, saleId, req.user?.id ?? null, `Fulfilled booking ${booking.booking_number}`);

            const allocationRemaining = Number((Number(allocation.quantity_reserved) - part.quantity).toFixed(4));
            if (allocationRemaining <= 0.0001) {
              await db.prepare('DELETE FROM booking_item_allocations WHERE id = ? AND nursery_id = ?').run(allocation.id, tenantId);
            } else {
              await db.prepare('UPDATE booking_item_allocations SET quantity_reserved = ? WHERE id = ? AND nursery_id = ?')
                .run(allocationRemaining, allocation.id, tenantId);
            }
          }
          await db.prepare(
            `UPDATE booking_items SET delivered_quantity = delivered_quantity + ?, delivered_stock_quantity = delivered_stock_quantity + ?
             WHERE id = ? AND booking_id = ? AND nursery_id = ?`
          ).run(line.quantity, line.stockQuantity, line.item.id, bookingId, tenantId);
        }

        await logAudit(req.user?.id ?? null, 'CREATE', 'sale', saleId, `Created invoice ${invoiceNumber} from booking ${booking.booking_number}`);
        const status = await refreshBookingStatus(db, tenantId, bookingId);
        return {
          id: saleId,
          invoice_number: invoiceNumber,
          delivery_number: deliveryNumber,
          total_amount: totalAmount,
          pending_amount: pendingAmount,
          booking_status: status,
        };
      });
      res.status(201).json({ sale });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Booking delivery could not be invoiced.' });
    }
  });

  app.post('/api/bookings/:id/cancel', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = nurseryId(req);
    const bookingId = toNum(req.params.id);
    try {
      await runInTransaction(async (db) => {
        const booking = await db.prepare('SELECT booking_number, status, advance_amount FROM bookings WHERE id = ? AND nursery_id = ? FOR UPDATE')
          .get<{ booking_number: string; status: string; advance_amount: number }>(bookingId, tenantId);
        if (!booking) throw new Error('Booking not found.');
        if (booking.status === 'CANCELLED' || booking.status === 'COMPLETED' || booking.status === 'EXPIRED' || booking.status === 'PARTIAL_DELIVERY') {
          throw new Error('Only bookings without deliveries can be cancelled.');
        }
        if (Number(booking.advance_amount) > 0) throw new Error('Refund or reconcile the booking advance before cancelling.');
        await releaseBookingAllocations(db, tenantId, bookingId, booking.booking_number, req.user?.id ?? null);
        await db.prepare("UPDATE bookings SET status = 'CANCELLED', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND nursery_id = ?")
          .run(bookingId, tenantId);
        await logAudit(req.user?.id ?? null, 'CANCEL', 'booking', bookingId, `Cancelled booking ${booking.booking_number}`);
      });
      res.json({ ok: true });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Booking could not be cancelled.' });
    }
  });

  app.post('/api/bookings/:id/expire', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const tenantId = nurseryId(req);
    const bookingId = toNum(req.params.id);
    try {
      await runInTransaction(async (db) => {
        const booking = await db.prepare(
          'SELECT booking_number, expected_delivery_date, status, advance_amount FROM bookings WHERE id = ? AND nursery_id = ? FOR UPDATE'
        ).get<{ booking_number: string; expected_delivery_date: string; status: string; advance_amount: number }>(bookingId, tenantId);
        if (!booking) throw new Error('Booking not found.');
        if (['CANCELLED', 'COMPLETED', 'PARTIAL_DELIVERY', 'EXPIRED'].includes(booking.status)) {
          throw new Error('This booking cannot be expired.');
        }
        if (!validDate(booking.expected_delivery_date) || booking.expected_delivery_date >= todayISO()) {
          throw new Error('Only bookings with a past expected delivery date can be expired.');
        }
        if (Number(booking.advance_amount) > 0.001) {
          throw new Error('Refund or reconcile the booking advance before expiring it.');
        }
        await releaseBookingAllocations(db, tenantId, bookingId, booking.booking_number, req.user?.id ?? null);
        await db.prepare("UPDATE bookings SET status = 'EXPIRED', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND nursery_id = ?")
          .run(bookingId, tenantId);
        await logAudit(req.user?.id ?? null, 'EXPIRE', 'booking', bookingId, `Expired booking ${booking.booking_number}`);
      });
      res.json({ ok: true });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Booking could not be expired.' });
    }
  });
}
