import type { Express, Response } from 'express';
import { getDb, logAudit, nextCode, runInTransaction, todayISO } from '../db.ts';
import { requireNurseryManager, requireTenantAuth, type AuthenticatedRequest } from '../auth.ts';
import { convertUnitQuantity, getUnitFactor } from '../unitConversion.ts';
import { assertDiscountWithinAmount, assertSalesReturnWithinBalance } from '../salesDomain.ts';
import { isValidIdempotencyKey } from '../paymentDomain.ts';

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function getTenantNurseryId(req: AuthenticatedRequest): number {
  const nurseryId = req.user?.nurseryId;
  if (nurseryId === null || nurseryId === undefined) {
    throw new Error('Tenant authentication required.');
  }
  return nurseryId;
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(dateStr + 'T00:00:00Z');
  if (Number.isNaN(d.getTime())) return todayISO();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function registerSalesAndHarvestRoutes(app: Express): void {
  // ---------------- FARMERS ----------------
  app.get('/api/farmers/lookup', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const mobile = toStr(req.query.mobile).replace(/\D/g, '').slice(-10);
    if (!mobile || mobile.length < 6) {
      res.json({ farmer: null });
      return;
    }
    const db = getDb();
    const farmer = await db
      .prepare('SELECT * FROM farmers WHERE nursery_id = ? AND (mobile = ? OR mobile LIKE ?) LIMIT 1')
      .get(req.user!.nurseryId, mobile, `%${mobile}`) as Record<string, unknown> | undefined;
    if (!farmer) {
      res.json({ farmer: null });
      return;
    }
    const summary = await db
      .prepare(
        `SELECT COUNT(*) AS invoice_count,
          COALESCE(SUM(total_amount), 0) AS total_amount,
          COALESCE(SUM(paid_amount), 0) AS total_paid,
          COALESCE(SUM(pending_amount), 0) AS outstanding
         FROM sales WHERE nursery_id = ? AND farmer_id = ? AND payment_status != 'CANCELLED'`
      )
      .get(req.user!.nurseryId, farmer.id as number);
    const recentSales = await db
      .prepare('SELECT id, invoice_number, invoice_date, total_amount, paid_amount, pending_amount, payment_status FROM sales WHERE nursery_id = ? AND farmer_id = ? ORDER BY invoice_date DESC, id DESC LIMIT 5')
      .all(req.user!.nurseryId, farmer.id as number);
    res.json({ farmer, summary, recentSales });
  });

  app.get('/api/farmers', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const nurseryId = getTenantNurseryId(req);
    const search = toStr(req.query.search).toLowerCase();
    let sql = `
      SELECT f.*,
        COALESCE((SELECT COUNT(*) FROM sales s WHERE s.nursery_id = f.nursery_id AND s.farmer_id = f.id AND s.payment_status != 'CANCELLED'), 0) AS invoice_count,
        COALESCE((SELECT SUM(s.total_amount) FROM sales s WHERE s.nursery_id = f.nursery_id AND s.farmer_id = f.id AND s.payment_status != 'CANCELLED'), 0) AS total_purchases,
        COALESCE((SELECT SUM(s.paid_amount) FROM sales s WHERE s.nursery_id = f.nursery_id AND s.farmer_id = f.id AND s.payment_status != 'CANCELLED'), 0) AS total_paid,
        COALESCE((SELECT SUM(s.pending_amount) FROM sales s WHERE s.nursery_id = f.nursery_id AND s.farmer_id = f.id AND s.payment_status != 'CANCELLED'), 0) AS outstanding_balance
      FROM farmers f
      WHERE f.nursery_id = ?
    `;
    const params: (string | number)[] = [nurseryId];
    if (search) {
      sql += ' AND (lower(f.name) LIKE ? OR f.mobile LIKE ? OR lower(f.village) LIKE ? OR lower(f.taluka) LIKE ? OR lower(f.farmer_code) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    sql += ' ORDER BY f.name ASC LIMIT 300';
    res.json({ farmers: await getDb().prepare(sql).all(...params) });
  });

  app.get('/api/farmers/:id', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const id = toNum(req.params.id);
    const db = getDb();
    const farmer = await db.prepare('SELECT * FROM farmers WHERE id = ? AND nursery_id = ?').get(id, req.user!.nurseryId);
    if (!farmer) {
      res.status(404).json({ error: 'Farmer not found.' });
      return;
    }
    const invoices = await db
      .prepare('SELECT * FROM sales WHERE farmer_id = ? AND nursery_id = ? ORDER BY invoice_date DESC, id DESC')
      .all(id, req.user!.nurseryId);
    const payments = await db
      .prepare(
        `SELECT p.*, s.invoice_number FROM payments p JOIN sales s ON s.id = p.sale_id AND s.nursery_id = p.nursery_id WHERE p.farmer_id = ? AND p.nursery_id = ? ORDER BY p.payment_date DESC, p.id DESC`
      )
      .all(id, req.user!.nurseryId);
    const purchasedProducts = await db
      .prepare(
        `SELECT si.*, p.name AS product_name, p.name_mr AS product_name_mr, s.invoice_number, s.invoice_date, ib.batch_code
         FROM sale_items si
         JOIN sales s ON s.id = si.sale_id AND s.nursery_id = si.nursery_id
         JOIN products p ON p.id = si.product_id AND p.nursery_id = si.nursery_id
         JOIN inventory_batches ib ON ib.id = si.inventory_batch_id AND ib.nursery_id = si.nursery_id
         WHERE s.farmer_id = ? AND s.nursery_id = ? AND si.nursery_id = ? AND p.nursery_id = ? AND ib.nursery_id = ? AND s.payment_status != 'CANCELLED'
         ORDER BY s.invoice_date DESC`
      )
      .all(id, req.user!.nurseryId, req.user!.nurseryId, req.user!.nurseryId, req.user!.nurseryId);
    const crops = await db
      .prepare('SELECT * FROM farmer_crops WHERE farmer_id = ? AND nursery_id = ? ORDER BY expected_harvest_date ASC')
      .all(id, req.user!.nurseryId);
    const followUps = await db
      .prepare(
        `SELECT fl.*, fc.crop_name FROM follow_up_logs fl LEFT JOIN farmer_crops fc ON fc.id = fl.farmer_crop_id AND fc.nursery_id = fl.nursery_id WHERE fl.farmer_id = ? AND fl.nursery_id = ? ORDER BY fl.follow_up_date DESC, fl.id DESC`
      )
      .all(id, req.user!.nurseryId);

    res.json({ farmer, invoices, payments, purchasedProducts, crops, followUps });
  });

  app.put('/api/farmers/:id', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    const id = toNum(req.params.id);
    const b = req.body ?? {};
    const name = toStr(b.name);
    const mobile = toStr(b.mobile);
    if (!name || !mobile) {
      res.status(400).json({ error: 'Farmer name and mobile number are required.' });
      return;
    }
    try {
      const farmer = await getDb().prepare('SELECT id FROM farmers WHERE id = ? AND nursery_id = ?').get(id, req.user!.nurseryId);
      if (!farmer) {
        res.status(404).json({ error: 'Farmer not found.' });
        return;
      }
      await getDb()
        .prepare(
          `UPDATE farmers SET name = ?, mobile = ?, alternate_mobile = ?, village = ?, taluka = ?, district = ?, state = ?, full_address = ?, notes = ? WHERE id = ? AND nursery_id = ?`
        )
        .run(
          name,
          mobile,
          toStr(b.alternate_mobile),
          toStr(b.village),
          toStr(b.taluka),
          toStr(b.district),
          toStr(b.state) || 'Maharashtra',
          toStr(b.full_address),
          toStr(b.notes),
          id,
          req.user!.nurseryId
        );
      await logAudit((req.user?.id || null), 'UPDATE', 'farmer', id, `Updated farmer ${name}`);
      res.json({ ok: true });
    } catch {
      res.status(409).json({ error: 'Another farmer already uses this mobile number.' });
    }
  });

  // ---------------- SALES & BILLING ----------------
  app.get('/api/sales', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const nurseryId = getTenantNurseryId(req);
    const search = toStr(req.query.search).toLowerCase();
    const status = toStr(req.query.payment_status);
    const farmerId = toNum(req.query.farmer_id);
    const from = toStr(req.query.from);
    const to = toStr(req.query.to);

    let sql = `
      SELECT s.*, f.name AS farmer_name, f.mobile AS farmer_mobile, f.village AS farmer_village,
        (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id AND si.nursery_id = s.nursery_id) AS item_count
      FROM sales s
      JOIN farmers f ON f.id = s.farmer_id AND f.nursery_id = s.nursery_id
      WHERE s.nursery_id = ? AND f.nursery_id = ?
    `;
    const params: (string | number)[] = [nurseryId, nurseryId];
    if (status) {
      sql += ' AND s.payment_status = ?';
      params.push(status);
    }
    if (farmerId > 0) {
      sql += ' AND s.farmer_id = ?';
      params.push(farmerId);
    }
    if (from) {
      sql += ' AND s.invoice_date >= ?';
      params.push(from);
    }
    if (to) {
      sql += ' AND s.invoice_date <= ?';
      params.push(to);
    }
    if (search) {
      sql += ' AND (lower(s.invoice_number) LIKE ? OR lower(f.name) LIKE ? OR f.mobile LIKE ? OR lower(f.village) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    sql += ' ORDER BY s.invoice_date DESC, s.id DESC LIMIT 300';
    res.json({ sales: await getDb().prepare(sql).all(...params) });
  });

  app.get('/api/sales/:id', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const id = toNum(req.params.id);
    const db = getDb();
    const sale = await db
      .prepare(
        `SELECT s.*, f.name AS farmer_name, f.mobile AS farmer_mobile, f.alternate_mobile AS farmer_alt_mobile,
          f.village AS farmer_village, f.taluka AS farmer_taluka, f.district AS farmer_district,
          f.state AS farmer_state, f.full_address AS farmer_address, f.farmer_code
         FROM sales s JOIN farmers f ON f.id = s.farmer_id AND f.nursery_id = s.nursery_id WHERE s.id = ? AND s.nursery_id = ? AND f.nursery_id = ?`
      )
      .get(id, req.user!.nurseryId, req.user!.nurseryId);
    if (!sale) {
      res.status(404).json({ error: 'Invoice not found.' });
      return;
    }
    const items = await db
      .prepare(
        `SELECT si.*, p.name AS product_name, p.name_mr AS product_name_mr, p.product_type, p.variety,
          c.name AS category_name, c.name_mr AS category_name_mr, ib.batch_code
         FROM sale_items si
         JOIN products p ON p.id = si.product_id AND p.nursery_id = si.nursery_id
         JOIN categories c ON c.id = p.category_id
         JOIN inventory_batches ib ON ib.id = si.inventory_batch_id AND ib.nursery_id = si.nursery_id
         WHERE si.sale_id = ? AND si.nursery_id = ? AND p.nursery_id = ? AND ib.nursery_id = ?`
      )
      .all(id, req.user!.nurseryId, req.user!.nurseryId, req.user!.nurseryId);
    const payments = await db
      .prepare('SELECT * FROM payments WHERE sale_id = ? AND nursery_id = ? ORDER BY payment_date DESC, id DESC')
      .all(id, req.user!.nurseryId);
    const crops = await db.prepare('SELECT * FROM farmer_crops WHERE sale_id = ? AND nursery_id = ?').all(id, req.user!.nurseryId);
    const nursery = await db.prepare('SELECT * FROM nursery_settings WHERE nursery_id = ? ORDER BY id ASC LIMIT 1').get(getTenantNurseryId(req));
    res.json({ sale, items, payments, crops, nursery });
  });

  app.post('/api/sales', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    const nurseryId = getTenantNurseryId(req);
    const b = req.body ?? {};
    const invoiceDate = toStr(b.invoice_date) || todayISO();
    const farmerInput = b.farmer ?? {};
    const mobile = toStr(farmerInput.mobile).replace(/\s+/g, '');
    const farmerName = toStr(farmerInput.name);
    const vehicleNumber = toStr(b.vehicle_number).trim();
    const items = Array.isArray(b.items) ? b.items : [];
    const crops = Array.isArray(b.crops) ? b.crops : [];
    const paidAmountInput = Math.max(0, toNum(b.paid_amount));
    const paymentMode = toStr(b.payment_mode) || 'Cash';
    const globalDiscount = Math.max(0, toNum(b.discount_amount));

    if (!mobile || mobile.length < 10) {
      res.status(400).json({ error: 'Valid 10-digit farmer mobile number is required.' });
      return;
    }
    if (vehicleNumber.length > 64) {
      res.status(400).json({ error: 'Vehicle number must be 64 characters or fewer.' });
      return;
    }
    if (items.length === 0) {
      res.status(400).json({ error: 'At least one product line item is required.' });
      return;
    }

    try {
      const createdSale = await runInTransaction(async (db) => {
        const settings = await db.prepare('SELECT * FROM nursery_settings WHERE nursery_id = ? ORDER BY id ASC LIMIT 1 FOR UPDATE').get(nurseryId) as {
          invoice_prefix: string;
          next_invoice_number: number;
          reminder_days_before: number;
        };

        // 1. Lookup or auto-create Farmer (zero duplicate records)
        let farmer = await db.prepare('SELECT * FROM farmers WHERE mobile = ? AND nursery_id = ?').get(mobile, req.user!.nurseryId) as
          | { id: number; name: string; mobile: string }
          | undefined;
        if (!farmer) {
          if (!farmerName) {
            throw new Error('New farmer name is required for unregistered mobile number.');
          }
          const farmerCode = await nextCode('FRM', 'farmers', 'farmer_code');
          const fRes = await db
            .prepare(
              `INSERT INTO farmers (nursery_id, farmer_code, name, mobile, alternate_mobile, village, taluka, district, state, full_address, notes)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              req.user!.nurseryId,
              farmerCode,
              farmerName,
              mobile,
              toStr(farmerInput.alternate_mobile),
              toStr(farmerInput.village),
              toStr(farmerInput.taluka),
              toStr(farmerInput.district),
              toStr(farmerInput.state) || 'Maharashtra',
              toStr(farmerInput.full_address),
              toStr(farmerInput.notes)
            );
          farmer = { id: Number(fRes.lastInsertRowid), name: farmerName, mobile };
        }

        // 2. Validate items, allocate batches (explicit batch OR FIFO within selected source), prevent negative stock
        let subtotal = 0;
        let totalTax = 0;
        const resolvedLines: Array<{
          product_id: number;
          inventory_batch_id: number;
          source: string;
          quantity: number;
          unit: string;
          entered_quantity: number;
          entered_unit: string;
          unit_cost: number;
          selling_price: number;
          discount: number;
          tax_percent: number;
          tax_amount: number;
          line_total: number;
          cogs_total: number;
        }> = [];

        // Keep in-transaction tracking of deducted qty per batch in case same batch appears twice
        const batchRemainingMap = new Map<number, number>();
        const getBatchRemaining = (batchId: number, dbAvail: number) => {
          if (!batchRemainingMap.has(batchId)) batchRemainingMap.set(batchId, dbAvail);
          return batchRemainingMap.get(batchId)!;
        };

        for (const raw of items) {
          const productId = toNum(raw.product_id);
          const enteredQty = toNum(raw.quantity);
          const requestedSource = toStr(raw.source); // 'PURCHASED' | 'NURSERY_PRODUCED' | ''
          const explicitBatchId = toNum(raw.inventory_batch_id);
          const sellingPrice = Math.max(0, toNum(raw.selling_price));
          const lineDiscount = Math.max(0, toNum(raw.discount));
          const taxPercent = Math.max(0, toNum(raw.tax_percent));

          if (!productId || enteredQty <= 0) {
            throw new Error('Each billing item needs a product and positive quantity.');
          }
          const prod = await db.prepare('SELECT id, name, unit, product_type FROM products WHERE id = ? AND nursery_id = ?').get(productId, req.user!.nurseryId) as
            | { id: number; name: string; unit: string; product_type: string }
            | undefined;
          if (!prod) throw new Error('Selected product not found.');
          assertDiscountWithinAmount(
            lineDiscount,
            enteredQty * sellingPrice,
            'Line discount cannot exceed the item value.'
          );
          const enteredUnit = toStr(raw.unit) || prod.unit;
          const unitFactor = await getUnitFactor(db, nurseryId, enteredUnit, prod.unit);
          const reqQty = convertUnitQuantity(enteredQty, unitFactor);
          if (reqQty <= 0) throw new Error('Converted quantity must be greater than zero.');

          const needsSource = prod.product_type === 'READY_PLANTS' || prod.product_type === 'SEEDLINGS';
          if (needsSource && !explicitBatchId && !requestedSource) {
            throw new Error(`Please select stock source (Purchased or Nursery Produced) for ${prod.name}.`);
          }

          if (explicitBatchId > 0) {
            const batch = await db
              .prepare("SELECT * FROM inventory_batches WHERE id = ? AND product_id = ? AND nursery_id = ? AND status = 'ACTIVE' FOR UPDATE")
              .get(explicitBatchId, productId, req.user!.nurseryId) as
              | { id: number; source: string; available_qty: number; unit: string; unit_cost: number }
              | undefined;
            if (!batch) throw new Error(`Selected batch not found or inactive for ${prod.name}.`);
            if (requestedSource && batch.source !== requestedSource) {
              throw new Error(`Batch source mismatch for ${prod.name}.`);
            }
            const rem = getBatchRemaining(batch.id, batch.available_qty);
            if (reqQty > rem + 0.0001) {
              throw new Error(`Insufficient stock in selected batch for ${prod.name}. Available: ${rem} ${batch.unit}`);
            }
            batchRemainingMap.set(batch.id, Number((rem - reqQty).toFixed(4)));

            const gross = enteredQty * sellingPrice;
            const taxable = Math.max(0, gross - lineDiscount);
            const tAmt = Number(((taxable * taxPercent) / 100).toFixed(2));
            const lineTotal = Number((taxable + tAmt).toFixed(2));
            const cogs = Number((reqQty * batch.unit_cost).toFixed(2));
            subtotal += taxable;
            totalTax += tAmt;
            resolvedLines.push({
              product_id: productId,
              inventory_batch_id: batch.id,
              source: batch.source,
              quantity: reqQty,
              unit: batch.unit,
              entered_quantity: enteredQty,
              entered_unit: enteredUnit,
              unit_cost: batch.unit_cost,
              selling_price: sellingPrice,
              discount: lineDiscount,
              tax_percent: taxPercent,
              tax_amount: tAmt,
              line_total: lineTotal,
              cogs_total: cogs,
            });
          } else {
            // FIFO across batches matching product_id (+ source if specified)
            let q = "SELECT * FROM inventory_batches WHERE product_id = ? AND nursery_id = ? AND status = 'ACTIVE' AND available_qty > 0";
            const p: (string | number)[] = [productId, nurseryId];
            if (requestedSource) {
              q += ' AND source = ?';
              p.push(requestedSource);
            }
            q += ' ORDER BY batch_date ASC, id ASC FOR UPDATE';
            const batches = await db.prepare(q).all(...p) as Array<{
              id: number;
              source: string;
              available_qty: number;
              unit: string;
              unit_cost: number;
            }>;

            const totalAvail = batches.reduce((acc, bt) => acc + getBatchRemaining(bt.id, bt.available_qty), 0);
            if (reqQty > totalAvail + 0.0001) {
              throw new Error(
                `Insufficient ${requestedSource ? requestedSource.toLowerCase().replace('_', ' ') + ' ' : ''}stock for ${prod.name}. Available: ${totalAvail} ${prod.unit}`
              );
            }

            let left = reqQty;
            for (const bt of batches) {
              if (left <= 0.0001) break;
              const rem = getBatchRemaining(bt.id, bt.available_qty);
              if (rem <= 0) continue;
              const take = Math.min(left, rem);
              batchRemainingMap.set(bt.id, Number((rem - take).toFixed(4)));
              left = Number((left - take).toFixed(4));

              const proportion = take / reqQty;
              const partDisc = Number((lineDiscount * proportion).toFixed(2));
              const enteredTake = convertUnitQuantity(enteredQty * proportion, 1);
              const taxable = Math.max(0, enteredTake * sellingPrice - partDisc);
              const tAmt = Number(((taxable * taxPercent) / 100).toFixed(2));
              const lineTotal = Number((taxable + tAmt).toFixed(2));
              const cogs = Number((take * bt.unit_cost).toFixed(2));
              subtotal += taxable;
              totalTax += tAmt;

              resolvedLines.push({
                product_id: productId,
                inventory_batch_id: bt.id,
                source: bt.source,
                quantity: take,
                unit: bt.unit,
                entered_quantity: enteredTake,
                entered_unit: enteredUnit,
                unit_cost: bt.unit_cost,
                selling_price: sellingPrice,
                discount: partDisc,
                tax_percent: taxPercent,
                tax_amount: tAmt,
                line_total: lineTotal,
                cogs_total: cogs,
              });
            }
          }
        }

        assertDiscountWithinAmount(
          globalDiscount,
          subtotal + totalTax,
          'Bill discount cannot exceed the invoice amount.'
        );
        const totalAmount = Math.max(0, Number((subtotal + totalTax - globalDiscount).toFixed(2)));
        const paidAmount = Math.min(totalAmount, paidAmountInput);
        const pendingAmount = Math.max(0, Number((totalAmount - paidAmount).toFixed(2)));
        const paymentStatus = pendingAmount === 0 ? 'PAID' : paidAmount > 0 ? 'PARTIAL' : 'PENDING';

        const prefix = settings?.invoice_prefix || 'INV';
        let seq = settings?.next_invoice_number || 1;
        let invoiceNumber = `${prefix}-${String(seq).padStart(4, '0')}`;
        while (await db.prepare('SELECT 1 FROM sales WHERE invoice_number = ? AND nursery_id = ?').get(invoiceNumber, req.user!.nurseryId)) {
          seq += 1;
          invoiceNumber = `${prefix}-${String(seq).padStart(4, '0')}`;
        }
        await db.prepare('UPDATE nursery_settings SET next_invoice_number = ? WHERE nursery_id = ?').run(seq + 1, nurseryId);

        const sRes = await db
          .prepare(
            `INSERT INTO sales (nursery_id, invoice_number, invoice_date, farmer_id, subtotal, discount_amount, tax_amount, total_amount, paid_amount, pending_amount, payment_status, vehicle_number, notes, created_by)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
              req.user!.nurseryId,
            invoiceNumber,
            invoiceDate,
            farmer.id,
            Number(subtotal.toFixed(2)),
            globalDiscount,
            Number(totalTax.toFixed(2)),
            totalAmount,
            paidAmount,
            pendingAmount,
            paymentStatus,
            vehicleNumber,
            toStr(b.notes),
            (req.user?.id || null)
          );
        const saleId = Number(sRes.lastInsertRowid);

        // 3. Insert sale items, deduct batch stock, log stock_transactions
        for (const line of resolvedLines) {
          await db.prepare(
            `INSERT INTO sale_items (nursery_id, sale_id, product_id, inventory_batch_id, source, quantity, unit, entered_quantity, entered_unit, unit_cost, selling_price, discount, tax_percent, tax_amount, line_total, cogs_total)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            req.user!.nurseryId,
            saleId,
            line.product_id,
            line.inventory_batch_id,
            line.source,
            line.quantity,
            line.unit,
            line.entered_quantity,
            line.entered_unit,
            line.unit_cost,
            line.selling_price,
            line.discount,
            line.tax_percent,
            line.tax_amount,
            line.line_total,
            line.cogs_total
          );

          const curBatch = await db
            .prepare('SELECT available_qty FROM inventory_batches WHERE id = ? AND nursery_id = ?')
            .get(line.inventory_batch_id, req.user!.nurseryId) as { available_qty: number };
          const newAvail = Math.max(0, Number((curBatch.available_qty - line.quantity).toFixed(4)));
          await db.prepare('UPDATE inventory_batches SET available_qty = ?, status = ? WHERE id = ? AND nursery_id = ?').run(
            newAvail,
            newAvail <= 0 ? 'DEPLETED' : 'ACTIVE',
            line.inventory_batch_id,
            req.user!.nurseryId
          );

          await db.prepare(
            `INSERT INTO stock_transactions (nursery_id, tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes)
             VALUES (?, ?, ?, ?, ?, ?, 'SALES_OUT', ?, ?, ?, 'sale', ?, ?, ?)`
          ).run(
            req.user!.nurseryId,
            await nextCode('TX', 'stock_transactions', 'tx_code'),
            invoiceDate,
            line.product_id,
            line.inventory_batch_id,
            line.source,
            -line.quantity,
            line.unit,
            line.unit_cost,
            saleId,
            (req.user?.id || null),
            `Invoice ${invoiceNumber} (${line.source})`
          );
        }

        // 4. Record initial payment if paidAmount > 0
        if (paidAmount > 0) {
          const payCode = await nextCode('PAY', 'payments', 'payment_code');
          await db.prepare(
            `INSERT INTO payments (nursery_id, payment_code, sale_id, farmer_id, payment_date, amount, payment_mode, reference_no, notes, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            req.user!.nurseryId,
            payCode,
            saleId,
            farmer.id,
            toStr(b.payment_date) || invoiceDate,
            paidAmount,
            paymentMode,
            toStr(b.transaction_reference),
            'Payment at billing',
            (req.user?.id || null)
          );
        }

        // 5. Optional Crop & Harvest Tracking + Auto Reminder
        const defaultDaysBefore = settings?.reminder_days_before ?? 2;
        for (const cr of crops) {
          const cropName = toStr(cr.crop_name);
          const expectedHarvest = toStr(cr.expected_harvest_date);
          if (!cropName || !expectedHarvest) continue;
          const plantingDate = toStr(cr.planting_date) || invoiceDate;
          const reminderDate = toStr(cr.reminder_date) || addDays(expectedHarvest, -defaultDaysBefore);
          const cropCode = await nextCode('CRP', 'farmer_crops', 'crop_code');
          const cRes = await db
            .prepare(
              `INSERT INTO farmer_crops (nursery_id, crop_code, farmer_id, sale_id, crop_name, variety, planting_date, qty_purchased, qty_planted, field_location, expected_harvest_date, expected_harvest_qty, reminder_date, notes)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              req.user!.nurseryId,
              cropCode,
              farmer.id,
              saleId,
              cropName,
              toStr(cr.variety),
              plantingDate,
              Math.max(0, toNum(cr.qty_purchased)),
              Math.max(0, toNum(cr.qty_planted)),
              toStr(cr.field_location),
              expectedHarvest,
              toStr(cr.expected_harvest_qty),
              reminderDate,
              toStr(cr.notes)
            );
          const cropId = Number(cRes.lastInsertRowid);
          await db.prepare(
            `INSERT INTO reminders (nursery_id, farmer_id, farmer_crop_id, reminder_date, expected_harvest_date, crop_name, status, notes)
             VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`
          ).run(req.user!.nurseryId, farmer.id, cropId, reminderDate, expectedHarvest, cropName, toStr(cr.notes));
        }

        await logAudit((req.user?.id || null), 'CREATE', 'sale', saleId, `Created invoice ${invoiceNumber} for ${farmer.name} ₹${totalAmount}`);
        return { id: saleId, invoice_number: invoiceNumber, total_amount: totalAmount, pending_amount: pendingAmount, farmer_id: farmer.id };
      });

      res.status(201).json({ sale: createdSale });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create invoice.' });
    }
  });

  app.post('/api/sales/:id/payments', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const saleId = toNum(req.params.id);
    const amount = toNum(req.body?.amount);
    const paymentDate = toStr(req.body?.payment_date) || todayISO();
    const paymentMode = toStr(req.body?.payment_mode) || 'Cash';
    const referenceNo = toStr(req.body?.reference_no);
    const notes = toStr(req.body?.notes);
    const idempotencyKey = toStr(req.body?.idempotency_key);

    if (!Number.isInteger(saleId) || saleId <= 0 || !Number.isFinite(amount) || amount <= 0 ||
      !isValidIdempotencyKey(idempotencyKey)) {
      res.status(400).json({ error: 'Provide a valid invoice, positive payment amount, and idempotency key.' });
      return;
    }

    try {
      const updated = await runInTransaction(async (db) => {
        const sale = await db.prepare('SELECT * FROM sales WHERE id = ? AND nursery_id = ? FOR UPDATE').get(saleId, req.user!.nurseryId) as
          | { id: number; farmer_id: number; invoice_number: string; total_amount: number; paid_amount: number; pending_amount: number; payment_status: string }
          | undefined;
        if (!sale) throw new Error('Invoice not found.');
        const existing = await db.prepare(
          `SELECT payment_code, sale_id, payment_date, amount, payment_mode, reference_no
           FROM payments WHERE nursery_id = ? AND idempotency_key = ? FOR UPDATE`
        ).get<{
          payment_code: string;
          sale_id: number;
          payment_date: string;
          amount: number;
          payment_mode: string;
          reference_no: string;
        }>(req.user!.nurseryId, idempotencyKey);
        if (existing) {
          if (Number(existing.sale_id) !== saleId || Number(existing.amount) !== amount ||
            existing.payment_date !== paymentDate || existing.payment_mode !== paymentMode ||
            existing.reference_no !== referenceNo) {
            throw new Error('This idempotency key was already used for a different payment.');
          }
          return {
            payment_code: existing.payment_code,
            paid_amount: sale.paid_amount,
            pending_amount: sale.pending_amount,
            payment_status: sale.payment_status,
            duplicate: true,
          };
        }
        if (sale.payment_status === 'CANCELLED') throw new Error('Cannot record payment for a cancelled invoice.');
        if (amount > sale.pending_amount) throw new Error('Payment exceeds pending balance.');

        const payCode = await nextCode('PAY', 'payments', 'payment_code');
        await db.prepare(
          `INSERT INTO payments
            (nursery_id, payment_code, sale_id, farmer_id, payment_date, amount, payment_mode,
             idempotency_key, reference_no, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(req.user!.nurseryId, payCode, saleId, sale.farmer_id, paymentDate, amount, paymentMode,
          idempotencyKey, referenceNo, notes, (req.user?.id || null));

        const newPaid = Number((sale.paid_amount + amount).toFixed(2));
        const newPending = Math.max(0, Number((sale.total_amount - newPaid).toFixed(2)));
        const newStatus = newPending === 0 ? 'PAID' : 'PARTIAL';
        await db.prepare('UPDATE sales SET paid_amount = ?, pending_amount = ?, payment_status = ? WHERE id = ? AND nursery_id = ?').run(
          newPaid,
          newPending,
          newStatus,
          saleId,
          req.user!.nurseryId
        );
        await logAudit((req.user?.id || null), 'PAYMENT', 'sale', saleId, `Collected ₹${amount} on ${sale.invoice_number}`);
        return { payment_code: payCode, paid_amount: newPaid, pending_amount: newPending, payment_status: newStatus, duplicate: false };
      });
      res.status(updated.duplicate ? 200 : 201).json(updated);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Payment recording failed.' });
    }
  });

  app.post('/api/sales/:id/cancel', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const saleId = toNum(req.params.id);
    const reason = toStr(req.body?.reason) || 'Cancelled by owner';
    try {
      await runInTransaction(async (db) => {
        const sale = await db.prepare('SELECT * FROM sales WHERE id = ? AND nursery_id = ?').get(saleId, req.user!.nurseryId) as
          | { id: number; invoice_number: string; payment_status: string }
          | undefined;
        if (!sale) throw new Error('Invoice not found.');
        if (sale.payment_status === 'CANCELLED') throw new Error('Invoice is already cancelled.');

        const items = await db.prepare('SELECT * FROM sale_items WHERE sale_id = ? AND nursery_id = ?').all(saleId, req.user!.nurseryId) as Array<{
          product_id: number;
          inventory_batch_id: number;
          source: string;
          quantity: number;
          unit: string;
          unit_cost: number;
        }>;
        for (const it of items) {
          const product = await db.prepare('SELECT id FROM products WHERE id = ? AND nursery_id = ?').get(it.product_id, req.user!.nurseryId);
          const batch = await db.prepare('SELECT available_qty FROM inventory_batches WHERE id = ? AND product_id = ? AND nursery_id = ?')
            .get(it.inventory_batch_id, it.product_id, req.user!.nurseryId) as { available_qty: number } | undefined;
          if (!product || !batch) throw new Error('Invoice item product or batch not found.');
          const restored = Number((batch.available_qty + it.quantity).toFixed(4));
          await db.prepare("UPDATE inventory_batches SET available_qty = ?, status = 'ACTIVE' WHERE id = ? AND nursery_id = ?").run(restored, it.inventory_batch_id, req.user!.nurseryId);
          await db.prepare(
            `INSERT INTO stock_transactions (nursery_id, tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes)
             VALUES (?, ?, ?, ?, ?, ?, 'MANUAL_ADJUSTMENT', ?, ?, ?, 'sale_cancel', ?, ?, ?)`
          ).run(
            req.user!.nurseryId,
            await nextCode('TX', 'stock_transactions', 'tx_code'),
            todayISO(),
            it.product_id,
            it.inventory_batch_id,
            it.source,
            it.quantity,
            it.unit,
            it.unit_cost,
            saleId,
            (req.user?.id || null),
            `Reversal for cancelled invoice ${sale.invoice_number}: ${reason}`
          );
        }
        await db.prepare("UPDATE sales SET payment_status = 'CANCELLED', pending_amount = 0, notes = CONCAT(notes, ?) WHERE id = ? AND nursery_id = ?").run(
          `\n[Cancelled: ${reason}]`,
          saleId,
          req.user!.nurseryId
        );
        await db.prepare("UPDATE reminders SET status = 'CANCELLED' WHERE nursery_id = ? AND farmer_crop_id IN (SELECT id FROM farmer_crops WHERE sale_id = ? AND nursery_id = ?)").run(req.user!.nurseryId, saleId, req.user!.nurseryId);
        await logAudit((req.user?.id || null), 'CANCEL', 'sale', saleId, `Cancelled invoice ${sale.invoice_number}: ${reason}`);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cancellation failed.' });
    }
  });

  app.get('/api/payments', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const nurseryId = getTenantNurseryId(req);
    const farmerId = toNum(req.query.farmer_id);
    let sql = `
      SELECT p.*, s.invoice_number, f.name AS farmer_name, f.mobile AS farmer_mobile
      FROM payments p
      JOIN sales s ON s.id = p.sale_id AND s.nursery_id = p.nursery_id
      JOIN farmers f ON f.id = p.farmer_id AND f.nursery_id = p.nursery_id
      WHERE p.nursery_id = ? AND s.nursery_id = ? AND f.nursery_id = ?
    `;
    const params: (number | string)[] = [nurseryId, nurseryId, nurseryId];
    if (farmerId > 0) {
      sql += ' AND p.farmer_id = ?';
      params.push(farmerId);
    }
    sql += ' ORDER BY p.payment_date DESC, p.id DESC LIMIT 300';
    res.json({ payments: await getDb().prepare(sql).all(...params) });
  });

  // ---------------- SALES RETURNS ----------------
  app.get('/api/sales-returns', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const rows = await getDb()
      .prepare(
        `SELECT sr.*, s.invoice_number, f.name AS farmer_name, p.name AS product_name, ib.batch_code
         FROM sales_returns sr
         JOIN sales s ON s.id = sr.sale_id AND s.nursery_id = sr.nursery_id
         JOIN farmers f ON f.id = sr.farmer_id AND f.nursery_id = sr.nursery_id
         JOIN products p ON p.id = sr.product_id AND p.nursery_id = sr.nursery_id
         JOIN inventory_batches ib ON ib.id = sr.inventory_batch_id AND ib.nursery_id = sr.nursery_id
         WHERE sr.nursery_id = ? AND s.nursery_id = ? AND f.nursery_id = ? AND p.nursery_id = ? AND ib.nursery_id = ?
         ORDER BY sr.return_date DESC, sr.id DESC`
      )
      .all(req.user!.nurseryId, req.user!.nurseryId, req.user!.nurseryId, req.user!.nurseryId, req.user!.nurseryId);
    res.json({ returns: rows });
  });

  app.post('/api/sales-returns', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    const saleId = toNum(b.sale_id);
    const productId = toNum(b.product_id);
    const batchId = toNum(b.inventory_batch_id);
    const quantity = toNum(b.quantity);
    const acceptedQty = Math.max(0, toNum(b.accepted_qty));
    const damagedQty = Math.max(0, toNum(b.damaged_qty));
    const refundAmount = Math.max(0, toNum(b.refund_amount));
    const reason = toStr(b.reason);
    const returnDate = toStr(b.return_date) || todayISO();

    if (!saleId || !productId || !batchId || quantity <= 0 || !reason) {
      res.status(400).json({ error: 'Invoice, product, batch, positive quantity, and reason are required.' });
      return;
    }
    if (Math.abs(acceptedQty + damagedQty - quantity) > 0.001) {
      res.status(400).json({ error: 'Accepted + Damaged quantity must equal total returned quantity.' });
      return;
    }

    try {
      const created = await runInTransaction(async (db) => {
        const sale = await db.prepare('SELECT * FROM sales WHERE id = ? AND nursery_id = ? FOR UPDATE').get(saleId, req.user!.nurseryId) as
          | { id: number; farmer_id: number; invoice_number: string; total_amount: number; paid_amount: number; pending_amount: number }
          | undefined;
        const saleItem = await db
          .prepare('SELECT * FROM sale_items WHERE sale_id = ? AND product_id = ? AND inventory_batch_id = ? AND nursery_id = ? LIMIT 1')
          .get(saleId, productId, batchId, req.user!.nurseryId) as { quantity: number; line_total: number; unit: string; unit_cost: number; source: string } | undefined;
        const batch = await db.prepare('SELECT * FROM inventory_batches WHERE id = ? AND product_id = ? AND nursery_id = ? FOR UPDATE').get(batchId, productId, req.user!.nurseryId) as
          | { id: number; available_qty: number; damaged_qty: number; unit: string; unit_cost: number; source: string }
          | undefined;
        const product = await db.prepare('SELECT id FROM products WHERE id = ? AND nursery_id = ?').get(productId, req.user!.nurseryId);

        if (!sale || !saleItem || !batch || !product) throw new Error('Original invoice item or batch not found.');
        const previousReturns = await db.prepare(
          `SELECT COALESCE(SUM(quantity), 0) AS quantity,
                  COALESCE(SUM(refund_amount), 0) AS refund_amount
           FROM sales_returns
           WHERE nursery_id = ? AND sale_id = ? AND product_id = ? AND inventory_batch_id = ?`
        ).get(req.user!.nurseryId, saleId, productId, batchId) as { quantity: number; refund_amount: number };
        assertSalesReturnWithinBalance({
          requestedQuantity: quantity,
          previouslyReturnedQuantity: Number(previousReturns.quantity),
          soldQuantity: Number(saleItem.quantity),
          refundAmount,
          previouslyRefundedAmount: Number(previousReturns.refund_amount),
          saleItemTotal: Number(saleItem.line_total),
          remainingInvoiceTotal: Number(sale.total_amount),
        });

        const condition = damagedQty === 0 ? 'HEALTHY' : acceptedQty === 0 ? 'DAMAGED' : 'PARTIAL';
        const returnNumber = await nextCode('SRET', 'sales_returns', 'return_number');
        const srRes = await db
          .prepare(
            `INSERT INTO sales_returns (nursery_id, return_number, sale_id, farmer_id, product_id, inventory_batch_id, return_date, quantity, \`condition\`, accepted_qty, damaged_qty, refund_amount, reason, notes, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(req.user!.nurseryId, returnNumber, saleId, sale.farmer_id, productId, batchId, returnDate, quantity, condition, acceptedQty, damagedQty, refundAmount, reason, toStr(b.notes), (req.user?.id || null));
        const returnId = Number(srRes.lastInsertRowid);

        // Only healthy accepted plants re-enter available stock
        const newAvail = Number((batch.available_qty + acceptedQty).toFixed(4));
        const newDamaged = Number((batch.damaged_qty + damagedQty).toFixed(4));
        await db.prepare('UPDATE inventory_batches SET available_qty = ?, damaged_qty = ?, status = ? WHERE id = ? AND nursery_id = ?').run(
          newAvail,
          newDamaged,
          newAvail > 0 ? 'ACTIVE' : 'DEPLETED',
          batchId,
          req.user!.nurseryId
        );

        if (acceptedQty > 0) {
          await db.prepare(
            `INSERT INTO stock_transactions (nursery_id, tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes)
             VALUES (?, ?, ?, ?, ?, ?, 'SALES_RETURN_IN', ?, ?, ?, 'sales_return', ?, ?, ?)`
          ).run(
            req.user!.nurseryId,
            await nextCode('TX', 'stock_transactions', 'tx_code'),
            returnDate,
            productId,
            batchId,
            batch.source,
            acceptedQty,
            batch.unit,
            batch.unit_cost,
            returnId,
            (req.user?.id || null),
            `Healthy plants returned via ${returnNumber}`
          );
        }
        if (damagedQty > 0) {
          await db.prepare(
            `INSERT INTO stock_transactions (nursery_id, tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes)
             VALUES (?, ?, ?, ?, ?, ?, 'DAMAGE_WASTAGE', 0, ?, ?, 'sales_return', ?, ?, ?)`
          ).run(
            req.user!.nurseryId,
            await nextCode('TX', 'stock_transactions', 'tx_code'),
            returnDate,
            productId,
            batchId,
            batch.source,
            batch.unit,
            batch.unit_cost,
            returnId,
            (req.user?.id || null),
            `Damaged plants returned (${damagedQty}) via ${returnNumber}`
          );
        }

        // Adjust invoice financials: reduce pending first, then record refund if needed
        const newTotal = Math.max(0, Number((sale.total_amount - refundAmount).toFixed(2)));
        const newPending = Math.max(0, Number((newTotal - sale.paid_amount).toFixed(2)));
        const newPaid = Math.min(sale.paid_amount, newTotal);
        const newStatus = newPending === 0 ? 'PAID' : newPaid > 0 ? 'PARTIAL' : 'PENDING';
        await db.prepare('UPDATE sales SET total_amount = ?, paid_amount = ?, pending_amount = ?, payment_status = ? WHERE id = ? AND nursery_id = ?').run(
          newTotal,
          newPaid,
          newPending,
          newStatus,
          saleId,
          req.user!.nurseryId
        );

        await logAudit((req.user?.id || null), 'RETURN', 'sales_return', returnId, `Sales return ${returnNumber} on ${sale.invoice_number} (Accepted: ${acceptedQty}, Damaged: ${damagedQty})`);
        return { return_number: returnNumber };
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Sales return failed.' });
    }
  });

  // ---------------- HARVEST & FOLLOW-UP REMINDERS ----------------
  app.get('/api/reminders', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const nurseryId = getTenantNurseryId(req);
    const bucket = toStr(req.query.bucket); // today | tomorrow | upcoming | overdue | completed | all
    const today = todayISO();
    const tomorrow = addDays(today, 1);

    let sql = `
      SELECT r.*, f.name AS farmer_name, f.mobile AS farmer_mobile, f.village AS farmer_village, f.taluka AS farmer_taluka,
        fc.variety, fc.planting_date, fc.qty_planted, fc.field_location, fc.expected_harvest_qty,
        fc.actual_harvest_date, fc.actual_harvest_qty, fc.status AS crop_status, s.invoice_number
      FROM reminders r
      JOIN farmers f ON f.id = r.farmer_id AND f.nursery_id = r.nursery_id
      JOIN farmer_crops fc ON fc.id = r.farmer_crop_id AND fc.nursery_id = r.nursery_id
      LEFT JOIN sales s ON s.id = fc.sale_id AND s.nursery_id = fc.nursery_id
      WHERE r.nursery_id = ? AND f.nursery_id = ? AND fc.nursery_id = ? AND (s.nursery_id = r.nursery_id OR s.id IS NULL) AND r.status != 'CANCELLED'
    `;
    const params: (number | string)[] = [nurseryId, nurseryId, nurseryId];

    if (bucket === 'today') {
      sql += " AND r.status IN ('PENDING','RESCHEDULED') AND r.reminder_date = ?";
      params.push(today);
    } else if (bucket === 'tomorrow') {
      sql += " AND r.status IN ('PENDING','RESCHEDULED') AND r.reminder_date = ?";
      params.push(tomorrow);
    } else if (bucket === 'upcoming') {
      sql += " AND r.status IN ('PENDING','RESCHEDULED') AND r.reminder_date > ?";
      params.push(today);
    } else if (bucket === 'overdue') {
      sql += " AND r.status IN ('PENDING','RESCHEDULED') AND r.reminder_date < ?";
      params.push(today);
    } else if (bucket === 'completed') {
      sql += " AND r.status = 'COMPLETED'";
    }
    sql += ' ORDER BY r.reminder_date ASC, r.id DESC';
    res.json({ reminders: await getDb().prepare(sql).all(...params), today, tomorrow });
  });

  app.post('/api/farmer-crops', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    const farmerId = toNum(b.farmer_id);
    const cropName = toStr(b.crop_name);
    const expectedHarvest = toStr(b.expected_harvest_date);
    if (!farmerId || !cropName || !expectedHarvest) {
      res.status(400).json({ error: 'Farmer, crop name, and expected harvest date are required.' });
      return;
    }
    const db = getDb();
    const farmer = await db.prepare('SELECT id FROM farmers WHERE id = ? AND nursery_id = ?').get(farmerId, req.user!.nurseryId);
    if (!farmer) {
      res.status(404).json({ error: 'Farmer not found.' });
      return;
    }
    const saleId = toNum(b.sale_id) || null;
    if (saleId) {
      const sale = await db.prepare('SELECT id FROM sales WHERE id = ? AND farmer_id = ? AND nursery_id = ?').get(saleId, farmerId, req.user!.nurseryId);
      if (!sale) {
        res.status(400).json({ error: 'Invoice not found for this farmer.' });
        return;
      }
    }
    const settings = await db.prepare('SELECT reminder_days_before FROM nursery_settings WHERE nursery_id = ? ORDER BY id ASC LIMIT 1').get(getTenantNurseryId(req)) as { reminder_days_before: number };
    const reminderDate = toStr(b.reminder_date) || addDays(expectedHarvest, -(settings?.reminder_days_before ?? 2));
    const cropCode = await nextCode('CRP', 'farmer_crops', 'crop_code');

    const created = await runInTransaction(async (txDb) => {
      const cRes = await txDb
        .prepare(
          `INSERT INTO farmer_crops (nursery_id, crop_code, farmer_id, sale_id, crop_name, variety, planting_date, qty_purchased, qty_planted, field_location, expected_harvest_date, expected_harvest_qty, reminder_date, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          req.user!.nurseryId,
          cropCode,
          farmerId,
          saleId,
          cropName,
          toStr(b.variety),
          toStr(b.planting_date) || todayISO(),
          Math.max(0, toNum(b.qty_purchased)),
          Math.max(0, toNum(b.qty_planted)),
          toStr(b.field_location),
          expectedHarvest,
          toStr(b.expected_harvest_qty),
          reminderDate,
          toStr(b.notes)
        );
      const cropId = Number(cRes.lastInsertRowid);
      await txDb
        .prepare(
          `INSERT INTO reminders (nursery_id, farmer_id, farmer_crop_id, reminder_date, expected_harvest_date, crop_name, status, notes)
           VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`
        )
        .run(req.user!.nurseryId, farmerId, cropId, reminderDate, expectedHarvest, cropName, toStr(b.notes));
      return { id: cropId, crop_code: cropCode };
    });
    await logAudit((req.user?.id || null), 'CREATE', 'farmer_crop', created.id, `Added crop record ${cropName} for farmer #${farmerId}`);
    res.status(201).json(created);
  });

  app.post('/api/reminders/:id/action', requireTenantAuth, async (req: AuthenticatedRequest, res: Response) => {
    const reminderId = toNum(req.params.id);
    const b = req.body ?? {};
    const action = toStr(b.action); // COMPLETE | RESCHEDULE | CALL_LOG
    const notes = toStr(b.notes);
    const actualHarvestDate = toStr(b.actual_harvest_date);
    const actualHarvestQty = toStr(b.actual_harvest_qty);
    const nextDate = toStr(b.next_follow_up_date);

    if (!action) {
      res.status(400).json({ error: 'Follow-up action is required.' });
      return;
    }

    try {
      await runInTransaction(async (db) => {
        const rem = await db.prepare('SELECT * FROM reminders WHERE id = ? AND nursery_id = ?').get(reminderId, req.user!.nurseryId) as
          | { id: number; farmer_id: number; farmer_crop_id: number; crop_name: string; expected_harvest_date: string }
          | undefined;
        if (!rem) throw new Error('Reminder not found.');
        const crop = await db.prepare('SELECT id FROM farmer_crops WHERE id = ? AND farmer_id = ? AND nursery_id = ?')
          .get(rem.farmer_crop_id, rem.farmer_id, req.user!.nurseryId);
        const farmer = await db.prepare('SELECT id FROM farmers WHERE id = ? AND nursery_id = ?')
          .get(rem.farmer_id, req.user!.nurseryId);
        if (!crop || !farmer) throw new Error('Reminder not found.');

        if (action === 'COMPLETE') {
          await db.prepare("UPDATE reminders SET status = 'COMPLETED', completed_at = CURRENT_TIMESTAMP, notes = ? WHERE id = ? AND nursery_id = ?").run(
            notes,
            reminderId,
            req.user!.nurseryId
          );
          if (actualHarvestDate || actualHarvestQty) {
            await db.prepare(
              `UPDATE farmer_crops SET actual_harvest_date = ?, actual_harvest_qty = ?, status = 'HARVESTED' WHERE id = ? AND nursery_id = ?`
            ).run(actualHarvestDate || todayISO(), actualHarvestQty, rem.farmer_crop_id, req.user!.nurseryId);
          }
          if (nextDate) {
            await db.prepare(
              `INSERT INTO reminders (nursery_id, farmer_id, farmer_crop_id, reminder_date, expected_harvest_date, crop_name, status, notes)
               VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`
            ).run(req.user!.nurseryId, rem.farmer_id, rem.farmer_crop_id, nextDate, rem.expected_harvest_date, rem.crop_name, `Follow-up scheduled: ${notes}`);
          }
        } else if (action === 'RESCHEDULE') {
          if (!nextDate) throw new Error('New reminder date is required to reschedule.');
          await db.prepare("UPDATE reminders SET status = 'RESCHEDULED', reminder_date = ?, notes = ? WHERE id = ? AND nursery_id = ?").run(
            nextDate,
            notes,
            reminderId,
            req.user!.nurseryId
          );
        }

        await db.prepare(
          `INSERT INTO follow_up_logs (nursery_id, reminder_id, farmer_id, farmer_crop_id, follow_up_date, action_taken, actual_harvest_date, actual_harvest_qty, next_follow_up_date, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          req.user!.nurseryId,
          reminderId,
          rem.farmer_id,
          rem.farmer_crop_id,
          todayISO(),
          action,
          actualHarvestDate,
          actualHarvestQty,
          nextDate,
          notes,
          (req.user?.id || null)
        );
        await logAudit((req.user?.id || null), 'FOLLOW_UP', 'reminder', reminderId, `Follow-up ${action} for ${rem.crop_name}`);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Follow-up update failed.' });
    }
  });

  app.get('/api/follow-ups', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const rows = await getDb()
      .prepare(
        `SELECT fl.*, f.name AS farmer_name, f.mobile AS farmer_mobile, fc.crop_name
         FROM follow_up_logs fl
         JOIN farmers f ON f.id = fl.farmer_id AND f.nursery_id = fl.nursery_id
         LEFT JOIN farmer_crops fc ON fc.id = fl.farmer_crop_id AND fc.nursery_id = fl.nursery_id
         WHERE fl.nursery_id = ? AND f.nursery_id = ? AND (fc.nursery_id = fl.nursery_id OR fc.id IS NULL)
         ORDER BY fl.follow_up_date DESC, fl.id DESC LIMIT 200`
      )
      .all(req.user!.nurseryId, req.user!.nurseryId);
    res.json({ followUps: rows });
  });
}
