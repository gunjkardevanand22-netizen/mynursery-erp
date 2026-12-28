import type { Express, Response } from 'express';
import { getDb, logAudit, nextCode, runInTransaction, todayISO } from '../db.ts';
import { requireNurseryManager, requireTenantAuth, type AuthenticatedRequest } from '../auth.ts';
import { hasNurseryManagementAccess } from '../nurseryMemberships.ts';
import { convertUnitQuantity, getUnitFactor } from '../unitConversion.ts';
import { consumeSeedPackets } from '../seedPacketsDomain.ts';
import { assertSaleableQuantityWithinHealthyStock, calculateProductionProgress } from '../productionDomain.ts';
import { isValidIdempotencyKey, isValidPaymentAmount } from '../paymentDomain.ts';

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function nurseryId(req: AuthenticatedRequest): number {
  const tenantId = req.user?.nurseryId;
  if (!tenantId) throw new Error('Tenant authentication required.');
  return tenantId;
}

async function recalculateBatchCost(db: ReturnType<typeof getDb>, batchId: number, tenantId: number): Promise<void> {
  const batch = await db
    .prepare('SELECT id, healthy_qty, final_ready_qty FROM production_batches WHERE id = ? AND nursery_id = ?')
    .get(batchId, tenantId) as { id: number; healthy_qty: number; final_ready_qty: number } | undefined;
  if (!batch) return;

  const mat = await db
    .prepare('SELECT COALESCE(SUM(total_cost), 0) AS total FROM production_inputs WHERE production_batch_id = ? AND nursery_id = ?')
    .get(batchId, tenantId) as { total: number };
  const lab = await db
    .prepare('SELECT COALESCE(SUM(total_amount), 0) AS total FROM labour_entries WHERE production_batch_id = ? AND nursery_id = ?')
    .get(batchId, tenantId) as { total: number };
  const ovh = await db
    .prepare('SELECT COALESCE(SUM(amount), 0) AS total FROM expenses WHERE production_batch_id = ? AND nursery_id = ?')
    .get(batchId, tenantId) as { total: number };

  const totalMat = Number((mat?.total ?? 0).toFixed(2));
  const totalLab = Number((lab?.total ?? 0).toFixed(2));
  const totalOvh = Number((ovh?.total ?? 0).toFixed(2));
  const totalBatch = Number((totalMat + totalLab + totalOvh).toFixed(2));
  const saleableQty = batch.final_ready_qty > 0 ? batch.final_ready_qty : batch.healthy_qty;
  const costPerPlant = saleableQty > 0 ? Number((totalBatch / saleableQty).toFixed(4)) : 0;

  await db.prepare(
    `UPDATE production_batches
     SET total_material_cost = ?, total_labour_cost = ?, total_overhead_cost = ?, total_batch_cost = ?, cost_per_good_plant = ?
     WHERE id = ? AND nursery_id = ?`
  ).run(totalMat, totalLab, totalOvh, totalBatch, costPerPlant, batchId, tenantId);
}

export function registerProductionAndLabourRoutes(app: Express): void {
  // ---------------- PRODUCTION BATCHES & SOWING ----------------
  app.get('/api/production/batches', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const stage = toStr(req.query.stage);
    const search = toStr(req.query.search).toLowerCase();
    let sql = `
      SELECT pb.*,
        sp.name AS seed_product_name, sp.name_mr AS seed_product_name_mr,
        tp.name AS target_product_name, tp.name_mr AS target_product_name_mr,
        sb.batch_code AS seed_batch_code,
        rb.batch_code AS ready_batch_code, rb.available_qty AS ready_available_qty
      FROM production_batches pb
      JOIN products sp ON sp.id = pb.seed_product_id AND sp.nursery_id = pb.nursery_id
      JOIN products tp ON tp.id = pb.target_product_id AND tp.nursery_id = pb.nursery_id
      JOIN inventory_batches sb ON sb.id = pb.seed_batch_id AND sb.nursery_id = pb.nursery_id
      LEFT JOIN inventory_batches rb ON rb.id = pb.ready_batch_id AND rb.nursery_id = pb.nursery_id
      WHERE pb.nursery_id = ?
    `;
    const params: Array<string | number> = [nurseryId(req)];
    if (stage) {
      sql += ' AND pb.stage = ?';
      params.push(stage);
    }
    if (search) {
      sql += ' AND (lower(pb.batch_code) LIKE ? OR lower(pb.crop_name) LIKE ? OR lower(pb.variety) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    sql += ' ORDER BY pb.sowing_date DESC, pb.id DESC';
    res.json({ batches: await getDb().prepare(sql).all(...params) });
  });

  app.get('/api/production/batches/:id', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const id = toNum(req.params.id);
    const db = getDb();
    const batch = await db
      .prepare(
        `SELECT pb.*,
          sp.name AS seed_product_name, tp.name AS target_product_name, sb.batch_code AS seed_batch_code,
          rb.batch_code AS ready_batch_code, rb.available_qty AS ready_available_qty
         FROM production_batches pb
         JOIN products sp ON sp.id = pb.seed_product_id AND sp.nursery_id = pb.nursery_id
         JOIN products tp ON tp.id = pb.target_product_id AND tp.nursery_id = pb.nursery_id
         JOIN inventory_batches sb ON sb.id = pb.seed_batch_id AND sb.nursery_id = pb.nursery_id
         LEFT JOIN inventory_batches rb ON rb.id = pb.ready_batch_id AND rb.nursery_id = pb.nursery_id
         WHERE pb.id = ? AND pb.nursery_id = ?`
      )
      .get(id, nurseryId(req));
    if (!batch) {
      res.status(404).json({ error: 'Production batch not found.' });
      return;
    }
    const inputs = await db
      .prepare(
        `SELECT pi.*, p.name AS product_name, p.product_type, ib.batch_code
         FROM production_inputs pi
         JOIN products p ON p.id = pi.product_id AND p.nursery_id = pi.nursery_id
         JOIN inventory_batches ib ON ib.id = pi.inventory_batch_id AND ib.nursery_id = pi.nursery_id
         WHERE pi.production_batch_id = ? AND pi.nursery_id = ?
         ORDER BY pi.id ASC`
      )
      .all(id, nurseryId(req));
    const activities = await db
      .prepare('SELECT * FROM batch_activities WHERE production_batch_id = ? AND nursery_id = ? ORDER BY activity_date DESC, id DESC')
      .all(id, nurseryId(req));
    const labour = await db
      .prepare(
        `SELECT le.*, l.name AS labour_name FROM labour_entries le JOIN labour l ON l.id = le.labour_id AND l.nursery_id = le.nursery_id WHERE le.production_batch_id = ? AND le.nursery_id = ? ORDER BY le.work_date DESC`
      )
      .all(id, nurseryId(req));
    const expenses = await db
      .prepare(
        `SELECT e.*, ec.name AS category_name FROM expenses e JOIN expense_categories ec ON ec.id = e.category_id AND ec.nursery_id = e.nursery_id WHERE e.production_batch_id = ? AND e.nursery_id = ? ORDER BY e.expense_date DESC`
      )
      .all(id, nurseryId(req));

    res.json({ batch, inputs, activities, labour, expenses });
  });

  app.post('/api/production/batches', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    const sowingDate = toStr(b.sowing_date) || todayISO();
    const seedBatchId = toNum(b.seed_batch_id);
    const targetProductId = toNum(b.target_product_id);
    const cropName = toStr(b.crop_name);
    const variety = toStr(b.variety);
    const trayBatchId = toNum(b.tray_batch_id);
    const trayCount = Math.max(0, toNum(b.tray_count));
    const seedsPerTray = Math.max(0, toNum(b.seeds_per_tray));
    const totalSeedsUsed = trayCount * seedsPerTray;
    const extraMaterials = Array.isArray(b.materials) ? b.materials : [];

    if (!seedBatchId || !targetProductId || !cropName
      || !Number.isSafeInteger(trayCount) || trayCount <= 0
      || !Number.isSafeInteger(seedsPerTray) || seedsPerTray <= 0
      || !Number.isSafeInteger(totalSeedsUsed) || totalSeedsUsed <= 0) {
      res.status(400).json({ error: 'Select a packet-based seed batch, target product, crop, and positive whole tray and seed counts.' });
      return;
    }

    try {
      const created = await runInTransaction(async (db) => {
        const seedBatch = await db
          .prepare(
            `SELECT ib.*, p.name AS product_name, p.unit, l.id AS seed_packet_lot_id,
              l.packet_weight_g, l.seeds_per_packet
             FROM inventory_batches ib
             JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id
             JOIN seed_packet_lots l ON l.inventory_batch_id = ib.id AND l.nursery_id = ib.nursery_id
             WHERE ib.id = ? AND ib.nursery_id = ? FOR UPDATE`
          )
          .get(seedBatchId, nurseryId(req)) as
          | {
              id: number;
              product_id: number;
              available_qty: number;
              unit: string;
              unit_cost: number;
              source: string;
              product_name: string;
              expiry_date: string;
              seed_packet_lot_id: number;
              packet_weight_g: number;
              seeds_per_packet: number;
            }
          | undefined;
        if (!seedBatch) throw new Error('Selected seed stock batch has no packet configuration. Configure and purchase seed packets first.');
        if (seedBatch.unit.trim().toLowerCase() !== 'gram') {
          throw new Error('Packet-based seed stock must use Gram as its inventory unit.');
        }
        if (seedBatch.expiry_date && seedBatch.expiry_date < sowingDate) {
          throw new Error('Expired seed packets cannot be used for sowing.');
        }
        const seedConsumption = consumeSeedPackets({
          availableWeightGrams: Number(seedBatch.available_qty),
          packetWeightGrams: Number(seedBatch.packet_weight_g),
          seedsPerPacket: Number(seedBatch.seeds_per_packet),
        }, totalSeedsUsed);
        const seedQtyUsed = seedConsumption.weightConsumedGrams;
        if (seedQtyUsed > seedBatch.available_qty) {
          throw new Error(`Insufficient seed stock. Available: ${Math.floor(seedBatch.available_qty / seedBatch.packet_weight_g * seedBatch.seeds_per_packet)} seeds.`);
        }
        const targetProduct = await db
          .prepare('SELECT id FROM products WHERE id = ? AND nursery_id = ?')
          .get(targetProductId, nurseryId(req));
        if (!targetProduct) throw new Error('Selected target product not found.');

        let trayProductId: number | null = null;
        if (trayBatchId > 0 && trayCount > 0) {
          const trayBatch = await db
            .prepare(
              `SELECT ib.*, p.is_reusable, p.name AS product_name FROM inventory_batches ib JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id WHERE ib.id = ? AND ib.nursery_id = ?`
            )
            .get(trayBatchId, nurseryId(req)) as
            | { id: number; product_id: number; available_qty: number; in_use_qty: number; unit: string; unit_cost: number; source: string; is_reusable: number; product_name: string }
            | undefined;
          if (!trayBatch) throw new Error('Selected tray stock batch not found.');
          if (trayCount > trayBatch.available_qty) {
            throw new Error(`Insufficient trays in batch. Available: ${trayBatch.available_qty}`);
          }
          trayProductId = trayBatch.product_id;
        }

        const batchCode = await nextCode('PROD', 'production_batches', 'batch_code');
        const pbRes = await db
          .prepare(
            `INSERT INTO production_batches (
              batch_code, sowing_date, seed_product_id, seed_batch_id, seed_qty_used, seed_unit,
              crop_name, variety, target_product_id, tray_product_id, tray_batch_id, tray_count,
              seeds_per_tray, total_seeds_used, expected_germination_date, expected_ready_date,
              stage, responsible_person, notes, nursery_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            batchCode,
            sowingDate,
            seedBatch.product_id,
            seedBatchId,
            seedQtyUsed,
            seedBatch.unit,
            cropName,
            variety,
            targetProductId,
            trayProductId,
            trayBatchId > 0 ? trayBatchId : null,
            trayCount,
            seedsPerTray,
            totalSeedsUsed,
            toStr(b.expected_germination_date),
            toStr(b.expected_ready_date),
            toStr(b.stage) || 'Sowing Completed',
            toStr(b.responsible_person),
            toStr(b.notes),
            nurseryId(req)
          );
        const prodBatchId = Number(pbRes.lastInsertRowid);

        // 1. Deduct Seed Stock
        const seedCost = Number((seedQtyUsed * seedBatch.unit_cost).toFixed(2));
        const newSeedAvail = seedConsumption.remainingWeightGrams;
        await db.prepare('UPDATE inventory_batches SET available_qty = ?, status = ? WHERE id = ? AND nursery_id = ?').run(
          newSeedAvail,
          newSeedAvail <= 0 ? 'DEPLETED' : 'ACTIVE',
          seedBatchId,
          nurseryId(req)
        );
        await db.prepare(
          `INSERT INTO production_inputs
           (production_batch_id, product_id, inventory_batch_id, quantity_used, unit, entered_quantity, entered_unit, unit_cost, total_cost, is_reusable, tray_status, notes, nursery_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'CONSUMED', 'Sowing seed consumption', ?)`
        ).run(
          prodBatchId, seedBatch.product_id, seedBatchId, seedQtyUsed, seedBatch.unit,
          totalSeedsUsed, 'Seeds', seedBatch.unit_cost, seedCost, nurseryId(req)
        );
        await db.prepare(
          `INSERT INTO seed_packet_transactions
            (nursery_id, seed_packet_lot_id, transaction_type, seed_count, weight_g,
             reference_type, reference_id, notes, created_by)
           VALUES (?, ?, 'SOWING', ?, ?, 'production_batch', ?, ?, ?)`
        ).run(
          nurseryId(req),
          seedBatch.seed_packet_lot_id,
          totalSeedsUsed,
          seedQtyUsed,
          prodBatchId,
          `Sowing batch ${batchCode}`,
          req.user!.id
        );

        await db.prepare(
          `INSERT INTO stock_transactions (tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes, nursery_id)
           VALUES (?, ?, ?, ?, ?, 'PRODUCTION_CONSUMPTION', ?, ?, ?, 'production_batch', ?, ?, ?, ?)`
        ).run(
          await nextCode('TX', 'stock_transactions', 'tx_code'),
          sowingDate,
          seedBatch.product_id,
          seedBatchId,
          seedBatch.source,
          -seedQtyUsed,
          seedBatch.unit,
          seedBatch.unit_cost,
          prodBatchId,
          (req.user?.id || null),
          `Sowing batch ${batchCode}: ${totalSeedsUsed} seeds consumed (${seedQtyUsed} g)`,
          nurseryId(req)
        );

        // 2. Deduct or Issue Trays
        if (trayBatchId > 0 && trayCount > 0) {
          const trayBatch = await db
            .prepare(
              `SELECT ib.*, p.is_reusable FROM inventory_batches ib JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id WHERE ib.id = ? AND ib.nursery_id = ?`
            )
            .get(trayBatchId, nurseryId(req)) as {
              id: number;
              product_id: number;
              available_qty: number;
              in_use_qty: number;
              unit: string;
              unit_cost: number;
              source: string;
              is_reusable: number;
            };
          if (trayBatch.is_reusable === 1) {
            // Reusable trays: move Available -> In Use, and allocate small usage depreciation (5% per cycle) instead of full purchase price
            const usageCostPerTray = Number((trayBatch.unit_cost * 0.05).toFixed(4));
            const totalTrayUsageCost = Number((trayCount * usageCostPerTray).toFixed(2));
            await db.prepare('UPDATE inventory_batches SET available_qty = ?, in_use_qty = ? WHERE id = ? AND nursery_id = ?').run(
              Number((trayBatch.available_qty - trayCount).toFixed(4)),
              Number((trayBatch.in_use_qty + trayCount).toFixed(4)),
              trayBatchId,
              nurseryId(req)
            );
            await db.prepare(
              `INSERT INTO production_inputs (production_batch_id, product_id, inventory_batch_id, quantity_used, unit, unit_cost, total_cost, is_reusable, tray_status, notes, nursery_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'ISSUED', 'Reusable trays issued (5% cycle wear allocated)', ?)`
            ).run(prodBatchId, trayBatch.product_id, trayBatchId, trayCount, trayBatch.unit, usageCostPerTray, totalTrayUsageCost, nurseryId(req));

            await db.prepare(
              `INSERT INTO stock_transactions (tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes, nursery_id)
               VALUES (?, ?, ?, ?, ?, 'REUSABLE_TRAY_ISSUE', ?, ?, ?, 'production_batch', ?, ?, ?, ?)`
            ).run(
              await nextCode('TX', 'stock_transactions', 'tx_code'),
              sowingDate,
              trayBatch.product_id,
              trayBatchId,
              trayBatch.source,
              -trayCount,
              trayBatch.unit,
              usageCostPerTray,
              prodBatchId,
              (req.user?.id || null),
              `Issued reusable trays for ${batchCode}`,
              nurseryId(req)
            );
          } else {
            const trayCost = Number((trayCount * trayBatch.unit_cost).toFixed(2));
            const newTrayAvail = Number((trayBatch.available_qty - trayCount).toFixed(4));
            await db.prepare('UPDATE inventory_batches SET available_qty = ?, status = ? WHERE id = ? AND nursery_id = ?').run(
              newTrayAvail,
              newTrayAvail <= 0 ? 'DEPLETED' : 'ACTIVE',
              trayBatchId,
              nurseryId(req)
            );
            await db.prepare(
              `INSERT INTO production_inputs (production_batch_id, product_id, inventory_batch_id, quantity_used, unit, unit_cost, total_cost, is_reusable, tray_status, notes, nursery_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'CONSUMED', 'Disposable trays consumed', ?)`
            ).run(prodBatchId, trayBatch.product_id, trayBatchId, trayCount, trayBatch.unit, trayBatch.unit_cost, trayCost, nurseryId(req));

            await db.prepare(
              `INSERT INTO stock_transactions (tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes, nursery_id)
               VALUES (?, ?, ?, ?, ?, 'PRODUCTION_CONSUMPTION', ?, ?, ?, 'production_batch', ?, ?, ?, ?)`
            ).run(
              await nextCode('TX', 'stock_transactions', 'tx_code'),
              sowingDate,
              trayBatch.product_id,
              trayBatchId,
              trayBatch.source,
              -trayCount,
              trayBatch.unit,
              trayBatch.unit_cost,
              prodBatchId,
              (req.user?.id || null),
              `Disposable trays consumed for ${batchCode}`,
              nurseryId(req)
            );
          }
        }

        // 3. Deduct Growing Materials / Fertilizers / Other Inputs
        for (const mat of extraMaterials) {
          const mBatchId = toNum(mat.inventory_batch_id);
          const enteredMaterialQty = toNum(mat.quantity_used);
          if (!mBatchId || enteredMaterialQty <= 0) continue;
          const mBatch = await db
            .prepare('SELECT ib.*, p.name AS product_name FROM inventory_batches ib JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id WHERE ib.id = ? AND ib.nursery_id = ?')
            .get(mBatchId, nurseryId(req)) as
            | { id: number; product_id: number; available_qty: number; unit: string; unit_cost: number; source: string; product_name: string }
            | undefined;
          if (!mBatch) throw new Error('Material batch not found.');
          const enteredMaterialUnit = toStr(mat.unit) || mBatch.unit;
          const materialFactor = await getUnitFactor(db, nurseryId(req), enteredMaterialUnit, mBatch.unit);
          const mQty = convertUnitQuantity(enteredMaterialQty, materialFactor);
          if (mQty <= 0) throw new Error('Converted material quantity must be greater than zero.');
          if (mQty > mBatch.available_qty) {
            throw new Error(`Insufficient stock for ${mBatch.product_name}. Available: ${mBatch.available_qty} ${mBatch.unit}`);
          }
          const mCost = Number((mQty * mBatch.unit_cost).toFixed(2));
          const newMatAvail = Number((mBatch.available_qty - mQty).toFixed(4));
          await db.prepare('UPDATE inventory_batches SET available_qty = ?, status = ? WHERE id = ? AND nursery_id = ?').run(
            newMatAvail,
            newMatAvail <= 0 ? 'DEPLETED' : 'ACTIVE',
            mBatchId,
            nurseryId(req)
          );
          await db.prepare(
            `INSERT INTO production_inputs
             (production_batch_id, product_id, inventory_batch_id, quantity_used, unit, entered_quantity, entered_unit, unit_cost, total_cost, is_reusable, tray_status, notes, nursery_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'CONSUMED', ?, ?)`
          ).run(
            prodBatchId, mBatch.product_id, mBatchId, mQty, mBatch.unit,
            enteredMaterialQty, enteredMaterialUnit, mBatch.unit_cost, mCost, toStr(mat.notes), nurseryId(req)
          );

          await db.prepare(
            `INSERT INTO stock_transactions (tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes, nursery_id)
             VALUES (?, ?, ?, ?, ?, 'PRODUCTION_CONSUMPTION', ?, ?, ?, 'production_batch', ?, ?, ?, ?)`
          ).run(
            await nextCode('TX', 'stock_transactions', 'tx_code'),
            sowingDate,
            mBatch.product_id,
            mBatchId,
            mBatch.source,
            -mQty,
            mBatch.unit,
            mBatch.unit_cost,
            prodBatchId,
            (req.user?.id || null),
            `Consumed for ${batchCode}`,
            nurseryId(req)
          );
        }

        await db.prepare(
          `INSERT INTO batch_activities (production_batch_id, activity_date, stage, quantity_observed, status, responsible_person, notes, nursery_id)
           VALUES (?, ?, ?, ?, 'COMPLETED', ?, ?, ?)`
        ).run(prodBatchId, sowingDate, toStr(b.stage) || 'Sowing Completed', totalSeedsUsed, toStr(b.responsible_person), 'Initial sowing batch created', nurseryId(req));

        await recalculateBatchCost(db, prodBatchId, nurseryId(req));
        await logAudit((req.user?.id || null), 'CREATE', 'production_batch', prodBatchId, `Created sowing batch ${batchCode} (${cropName})`);
        return { id: prodBatchId, batch_code: batchCode };
      });

      res.status(201).json({ batch: created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create production batch.' });
    }
  });

  app.post('/api/production/batches/:id/consume', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const batchId = toNum(req.params.id);
    const invBatchId = toNum(req.body?.inventory_batch_id);
    const enteredQty = toNum(req.body?.quantity_used);
    const enteredUnit = toStr(req.body?.unit);
    const txDate = toStr(req.body?.date) || todayISO();
    const notes = toStr(req.body?.notes);
    if (!batchId || !invBatchId || enteredQty <= 0) {
      res.status(400).json({ error: 'Inventory batch and positive quantity are required.' });
      return;
    }

    try {
      await runInTransaction(async (db) => {
        const pb = await db.prepare('SELECT id, batch_code FROM production_batches WHERE id = ? AND nursery_id = ?').get(batchId, nurseryId(req)) as
          | { id: number; batch_code: string }
          | undefined;
        const ib = await db
          .prepare('SELECT ib.*, p.is_reusable, p.name AS product_name FROM inventory_batches ib JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id WHERE ib.id = ? AND ib.nursery_id = ?')
          .get(invBatchId, nurseryId(req)) as
          | { id: number; product_id: number; available_qty: number; in_use_qty: number; unit: string; unit_cost: number; source: string; is_reusable: number; product_name: string }
          | undefined;
        if (!pb || !ib) throw new Error('Production batch or inventory batch not found.');
        const quantityUnit = enteredUnit || ib.unit;
        const conversionFactor = await getUnitFactor(db, nurseryId(req), quantityUnit, ib.unit);
        const qty = convertUnitQuantity(enteredQty, conversionFactor);
        if (qty <= 0) throw new Error('Converted quantity must be greater than zero.');
        if (qty > ib.available_qty) throw new Error(`Insufficient stock for ${ib.product_name}. Available: ${ib.available_qty}`);

        if (ib.is_reusable === 1) {
          const uCost = Number((ib.unit_cost * 0.05).toFixed(4));
          const tCost = Number((qty * uCost).toFixed(2));
          await db.prepare('UPDATE inventory_batches SET available_qty = ?, in_use_qty = ? WHERE id = ? AND nursery_id = ?').run(
            Number((ib.available_qty - qty).toFixed(4)),
            Number((ib.in_use_qty + qty).toFixed(4)),
            invBatchId,
            nurseryId(req)
          );
          await db.prepare(
            `INSERT INTO production_inputs
             (production_batch_id, product_id, inventory_batch_id, quantity_used, unit, entered_quantity, entered_unit, unit_cost, total_cost, is_reusable, tray_status, notes, nursery_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'ISSUED', ?, ?)`
          ).run(batchId, ib.product_id, invBatchId, qty, ib.unit, enteredQty, quantityUnit, uCost, tCost, notes, nurseryId(req));
          await db.prepare(
            `INSERT INTO stock_transactions (tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes, nursery_id)
             VALUES (?, ?, ?, ?, ?, 'REUSABLE_TRAY_ISSUE', ?, ?, ?, 'production_batch', ?, ?, ?, ?)`
          ).run(await nextCode('TX', 'stock_transactions', 'tx_code'), txDate, ib.product_id, invBatchId, ib.source, -qty, ib.unit, uCost, batchId, (req.user?.id || null), notes || `Issued to ${pb.batch_code}`, nurseryId(req));
        } else {
          const tCost = Number((qty * ib.unit_cost).toFixed(2));
          const newAvail = Number((ib.available_qty - qty).toFixed(4));
          await db.prepare('UPDATE inventory_batches SET available_qty = ?, status = ? WHERE id = ? AND nursery_id = ?').run(
            newAvail,
            newAvail <= 0 ? 'DEPLETED' : 'ACTIVE',
            invBatchId,
            nurseryId(req)
          );
          await db.prepare(
            `INSERT INTO production_inputs
             (production_batch_id, product_id, inventory_batch_id, quantity_used, unit, entered_quantity, entered_unit, unit_cost, total_cost, is_reusable, tray_status, notes, nursery_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'CONSUMED', ?, ?)`
          ).run(batchId, ib.product_id, invBatchId, qty, ib.unit, enteredQty, quantityUnit, ib.unit_cost, tCost, notes, nurseryId(req));
          await db.prepare(
            `INSERT INTO stock_transactions (tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes, nursery_id)
             VALUES (?, ?, ?, ?, ?, 'PRODUCTION_CONSUMPTION', ?, ?, ?, 'production_batch', ?, ?, ?, ?)`
          ).run(await nextCode('TX', 'stock_transactions', 'tx_code'), txDate, ib.product_id, invBatchId, ib.source, -qty, ib.unit, ib.unit_cost, batchId, (req.user?.id || null), notes || `Consumed in ${pb.batch_code}`, nurseryId(req));
        }
        await recalculateBatchCost(db, batchId, nurseryId(req));
        await logAudit((req.user?.id || null), 'CONSUME', 'production_batch', batchId, `Consumed ${qty} ${ib.unit} of ${ib.product_name} in ${pb.batch_code}`);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Material consumption failed.' });
    }
  });

  app.post('/api/production/batches/:id/return-trays', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const batchId = toNum(req.params.id);
    const inputId = toNum(req.body?.production_input_id);
    const returnedQty = Math.max(0, toNum(req.body?.returned_qty));
    const damagedQty = Math.max(0, toNum(req.body?.damaged_qty));
    const lostQty = Math.max(0, toNum(req.body?.lost_qty));
    const returnDate = toStr(req.body?.date) || todayISO();

    if (!inputId || returnedQty + damagedQty + lostQty <= 0) {
      res.status(400).json({ error: 'Valid tray input and positive return/damage/lost quantity are required.' });
      return;
    }

    try {
      await runInTransaction(async (db) => {
        const batch = await db
          .prepare('SELECT id FROM production_batches WHERE id = ? AND nursery_id = ?')
          .get(batchId, nurseryId(req));
        if (!batch) throw new Error('Production batch not found.');
        const inp = await db
          .prepare('SELECT * FROM production_inputs WHERE id = ? AND production_batch_id = ? AND nursery_id = ?')
          .get(inputId, batchId, nurseryId(req)) as
          | { id: number; product_id: number; inventory_batch_id: number; quantity_used: number; unit: string; unit_cost: number; is_reusable: number; tray_status: string }
          | undefined;
        if (!inp || inp.is_reusable !== 1 || inp.tray_status !== 'ISSUED') {
          throw new Error('Reusable issued tray record not found or already returned.');
        }
        if (returnedQty + damagedQty + lostQty > inp.quantity_used + 0.0001) {
          throw new Error('Total returned + damaged + lost exceeds issued tray count.');
        }

        const ib = await db.prepare(
          `SELECT ib.* FROM inventory_batches ib
           JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id
           WHERE ib.id = ? AND ib.nursery_id = ? AND ib.product_id = ?`
        ).get(inp.inventory_batch_id, nurseryId(req), inp.product_id) as {
          id: number;
          available_qty: number;
          in_use_qty: number;
          damaged_qty: number;
          lost_qty: number;
          source: string;
        } | undefined;
        if (!ib) throw new Error('Tray inventory batch not found.');

        const totalHandled = returnedQty + damagedQty + lostQty;
        const newInUse = Math.max(0, Number((ib.in_use_qty - totalHandled).toFixed(4)));
        const newAvail = Number((ib.available_qty + returnedQty).toFixed(4));
        const newDamaged = Number((ib.damaged_qty + damagedQty).toFixed(4));
        const newLost = Number((ib.lost_qty + lostQty).toFixed(4));

        await db.prepare('UPDATE inventory_batches SET available_qty = ?, in_use_qty = ?, damaged_qty = ?, lost_qty = ? WHERE id = ? AND nursery_id = ?').run(
          newAvail,
          newInUse,
          newDamaged,
          newLost,
          ib.id,
          nurseryId(req)
        );
        await db.prepare("UPDATE production_inputs SET tray_status = 'RETURNED' WHERE id = ? AND nursery_id = ?").run(inputId, nurseryId(req));

        if (returnedQty > 0) {
          await db.prepare(
            `INSERT INTO stock_transactions (tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes, nursery_id)
             VALUES (?, ?, ?, ?, ?, 'REUSABLE_TRAY_RETURN', ?, ?, ?, 'production_batch', ?, ?, 'Reusable trays returned after inspection', ?)`
          ).run(await nextCode('TX', 'stock_transactions', 'tx_code'), returnDate, inp.product_id, ib.id, ib.source, returnedQty, inp.unit, inp.unit_cost, batchId, (req.user?.id || null), nurseryId(req));
        }
        if (damagedQty + lostQty > 0) {
          await db.prepare(
            `INSERT INTO stock_transactions (tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes, nursery_id)
             VALUES (?, ?, ?, ?, ?, 'DAMAGE_WASTAGE', ?, ?, ?, 'production_batch', ?, ?, ?, ?)`
          ).run(
            await nextCode('TX', 'stock_transactions', 'tx_code'),
            returnDate,
            inp.product_id,
            ib.id,
            ib.source,
            -(damagedQty + lostQty),
            inp.unit,
            inp.unit_cost,
            batchId,
            (req.user?.id || null),
            `Tray damaged (${damagedQty}) / lost (${lostQty})`,
            nurseryId(req)
          );
        }
        await logAudit((req.user?.id || null), 'RETURN_TRAYS', 'production_batch', batchId, `Returned ${returnedQty} trays, damaged ${damagedQty}, lost ${lostQty}`);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Tray return failed.' });
    }
  });

  app.put('/api/production/batches/:id/progress', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const batchId = toNum(req.params.id);
    const b = req.body ?? {};
    try {
      await runInTransaction(async (db) => {
        const existing = await db.prepare('SELECT * FROM production_batches WHERE id = ? AND nursery_id = ?').get(batchId, nurseryId(req)) as
          | { id: number; batch_code: string; total_seeds_used: number; seed_qty_used: number; stage: string; germinated_qty: number; healthy_qty: number; weak_qty: number; dead_qty: number; damaged_qty: number; rejected_qty: number }
          | undefined;
        if (!existing) throw new Error('Production batch not found.');

        const stage = toStr(b.stage) || existing.stage;
        const germinated = b.germinated_qty !== undefined ? Math.max(0, toNum(b.germinated_qty)) : existing.germinated_qty;
        const baseSeedCount = existing.total_seeds_used > 0 ? existing.total_seeds_used : germinated;
        const healthy = b.healthy_qty !== undefined ? Math.max(0, toNum(b.healthy_qty)) : existing.healthy_qty;
        const weak = b.weak_qty !== undefined ? Math.max(0, toNum(b.weak_qty)) : existing.weak_qty;
        const dead = b.dead_qty !== undefined ? Math.max(0, toNum(b.dead_qty)) : existing.dead_qty;
        const damaged = b.damaged_qty !== undefined ? Math.max(0, toNum(b.damaged_qty)) : existing.damaged_qty;
        const rejected = b.rejected_qty !== undefined ? Math.max(0, toNum(b.rejected_qty)) : existing.rejected_qty;
        const { notGerminated, germinationRate } = calculateProductionProgress(baseSeedCount, {
          germinated, healthy, weak, dead, damaged, rejected,
        });

        await db.prepare(
          `UPDATE production_batches SET
            stage = ?, germinated_qty = ?, not_germinated_qty = ?, germination_rate = ?,
            healthy_qty = ?, weak_qty = ?, dead_qty = ?, damaged_qty = ?, rejected_qty = ?
           WHERE id = ? AND nursery_id = ?`
        ).run(stage, germinated, notGerminated, germinationRate, healthy, weak, dead, damaged, rejected, batchId, nurseryId(req));

        await db.prepare(
          `INSERT INTO batch_activities (production_batch_id, activity_date, stage, quantity_observed, status, responsible_person, notes, nursery_id)
           VALUES (?, ?, ?, ?, 'COMPLETED', ?, ?, ?)`
        ).run(batchId, toStr(b.activity_date) || todayISO(), stage, healthy || germinated, toStr(b.responsible_person), toStr(b.notes), nurseryId(req));

        await recalculateBatchCost(db, batchId, nurseryId(req));
        await logAudit((req.user?.id || null), 'UPDATE', 'production_batch', batchId, `Updated ${existing.batch_code} to stage ${stage}`);
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update production progress.' });
    }
  });

  app.post('/api/production/batches/:id/transfer-ready', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const batchId = toNum(req.params.id);
    const healthyQty = toNum(req.body?.final_ready_qty);
    const sellingPrice = Math.max(0, toNum(req.body?.selling_price));
    const location = toStr(req.body?.storage_location);
    const readyDate = toStr(req.body?.ready_date) || todayISO();
    const notes = toStr(req.body?.notes);

    if (healthyQty <= 0) {
      res.status(400).json({ error: 'Final saleable ready plant quantity must be positive.' });
      return;
    }

    try {
      const result = await runInTransaction(async (db) => {
        const pb = await db.prepare('SELECT * FROM production_batches WHERE id = ? AND nursery_id = ?').get(batchId, nurseryId(req)) as
          | { id: number; batch_code: string; target_product_id: number; crop_name: string; variety: string; total_batch_cost: number; ready_batch_id: number | null; rejected_qty: number; healthy_qty: number }
          | undefined;
        if (!pb) throw new Error('Production batch not found.');
        if (pb.ready_batch_id) throw new Error('This batch has already been transferred to Ready Plants Inventory.');
        assertSaleableQuantityWithinHealthyStock(healthyQty, Number(pb.healthy_qty));

        const targetProd = await db
          .prepare('SELECT id, unit, default_selling_rate FROM products WHERE id = ? AND nursery_id = ?')
          .get(pb.target_product_id, nurseryId(req)) as { id: number; unit: string; default_selling_rate: number } | undefined;
        if (!targetProd) throw new Error('Target product not found.');

        await db.prepare(
          `UPDATE production_batches SET final_ready_qty = ?, healthy_qty = ?, actual_ready_date = ?, stage = 'Ready for Sale' WHERE id = ? AND nursery_id = ?`
        ).run(healthyQty, healthyQty, readyDate, batchId, nurseryId(req));
        await recalculateBatchCost(db, batchId, nurseryId(req));

        const refreshed = await db
          .prepare('SELECT total_batch_cost, cost_per_good_plant FROM production_batches WHERE id = ? AND nursery_id = ?')
          .get(batchId, nurseryId(req)) as { total_batch_cost: number; cost_per_good_plant: number };

        const invCode = await nextCode('NPB', 'inventory_batches', 'batch_code');
        const finalSellPrice = sellingPrice > 0 ? sellingPrice : targetProd.default_selling_rate;
        const ibRes = await db
          .prepare(
            `INSERT INTO inventory_batches (
              batch_code, product_id, source, production_batch_id, batch_date, variety,
              initial_qty, available_qty, rejected_qty, unit, unit_cost, selling_price, storage_location, status, notes, nursery_id
            ) VALUES (?, ?, 'NURSERY_PRODUCED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
          )
          .run(
            invCode,
            pb.target_product_id,
            batchId,
            readyDate,
            pb.variety,
            healthyQty,
            healthyQty,
            pb.rejected_qty,
            targetProd.unit,
            refreshed.cost_per_good_plant,
            finalSellPrice,
            location,
            notes || `Transferred from production batch ${pb.batch_code}`,
            nurseryId(req)
          );
        const readyInvId = Number(ibRes.lastInsertRowid);

        await db.prepare('UPDATE production_batches SET ready_batch_id = ? WHERE id = ? AND nursery_id = ?').run(readyInvId, batchId, nurseryId(req));

        await db.prepare(
          `INSERT INTO stock_transactions (tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes, nursery_id)
           VALUES (?, ?, ?, ?, 'NURSERY_PRODUCED', 'PRODUCTION_OUTPUT', ?, ?, ?, 'production_batch', ?, ?, ?, ?)`
        ).run(
          await nextCode('TX', 'stock_transactions', 'tx_code'),
          readyDate,
          pb.target_product_id,
          readyInvId,
          healthyQty,
          targetProd.unit,
          refreshed.cost_per_good_plant,
          batchId,
          (req.user?.id || null),
          `Ready stock generated from ${pb.batch_code}`,
          nurseryId(req)
        );

        await db.prepare(
          `INSERT INTO batch_activities (production_batch_id, activity_date, stage, quantity_observed, status, notes, nursery_id)
           VALUES (?, ?, 'Ready for Sale', ?, 'COMPLETED', ?, ?)`
        ).run(batchId, readyDate, healthyQty, `Transferred ${healthyQty} plants to Nursery Produced stock (${invCode})`, nurseryId(req));

        await logAudit((req.user?.id || null), 'TRANSFER_READY', 'production_batch', batchId, `Transferred ${healthyQty} plants to ${invCode}`);
        return { inventory_batch_id: readyInvId, batch_code: invCode, cost_per_good_plant: refreshed.cost_per_good_plant };
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Transfer failed.' });
    }
  });

  // ---------------- LABOUR MANAGEMENT ----------------
  app.get('/api/labour', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const rows = hasNurseryManagementAccess(req.user?.role)
      ? await getDb()
        .prepare(
          `SELECT l.*,
            COALESCE((SELECT SUM(le.total_amount) FROM labour_entries le WHERE le.labour_id = l.id AND le.nursery_id = l.nursery_id), 0) AS total_earned,
            COALESCE((SELECT SUM(le.paid_amount) FROM labour_entries le WHERE le.labour_id = l.id AND le.nursery_id = l.nursery_id), 0) AS total_paid,
            COALESCE((SELECT SUM(le.pending_amount) FROM labour_entries le WHERE le.labour_id = l.id AND le.nursery_id = l.nursery_id), 0) AS total_pending
           FROM labour l WHERE l.nursery_id = ? ORDER BY l.name ASC`
        )
        .all(nurseryId(req))
      : await getDb()
        .prepare(
          `SELECT id, labour_code, name, mobile, work_type, status
           FROM labour WHERE nursery_id = ? ORDER BY name ASC`
        )
        .all(nurseryId(req));
    res.json({ labour: rows });
  });

  app.post('/api/labour', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const name = toStr(req.body?.name);
    const mobile = toStr(req.body?.mobile);
    if (!name || !mobile) {
      res.status(400).json({ error: 'Labour name and mobile number are required.' });
      return;
    }
    const code = await nextCode('LAB', 'labour', 'labour_code');
    const r = await getDb()
      .prepare(
        `INSERT INTO labour (labour_code, name, mobile, address, work_type, daily_wage, hourly_rate, joining_date, nursery_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        code,
        name,
        mobile,
        toStr(req.body?.address),
        toStr(req.body?.work_type) || 'General Nursery Work',
        Math.max(0, toNum(req.body?.daily_wage)),
        Math.max(0, toNum(req.body?.hourly_rate)),
        toStr(req.body?.joining_date) || todayISO(),
        nurseryId(req)
      );
    const id = Number(r.lastInsertRowid);
    await logAudit((req.user?.id || null), 'CREATE', 'labour', id, `Added worker ${name}`);
    res.status(201).json({ labour: await getDb().prepare('SELECT * FROM labour WHERE id = ? AND nursery_id = ?').get(id, nurseryId(req)) });
  });

  app.put('/api/labour/:id', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const id = toNum(req.params.id);
    const name = toStr(req.body?.name);
    const mobile = toStr(req.body?.mobile);
    const address = toStr(req.body?.address);
    const workType = toStr(req.body?.work_type);
    const joiningDate = toStr(req.body?.joining_date);
    const status = toStr(req.body?.status).toUpperCase();
    const parsedDate = new Date(`${joiningDate}T00:00:00.000Z`);
    if (!Number.isInteger(id) || id <= 0 || !name || name.length > 255 ||
      !mobile || mobile.length > 64 || address.length > 2000 || !workType || workType.length > 128 ||
      Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== joiningDate ||
      !['ACTIVE', 'INACTIVE'].includes(status)) {
      res.status(400).json({ error: 'Provide valid worker details, joining date, and status.' });
      return;
    }
    const nursery = nurseryId(req);
    const updated = await runInTransaction(async (db) => {
      const current = await db.prepare(
        'SELECT id, name FROM labour WHERE id = ? AND nursery_id = ? FOR UPDATE'
      ).get<{ id: number; name: string }>(id, nursery);
      if (!current) return false;
      await db.prepare(
        `UPDATE labour SET name = ?, mobile = ?, address = ?, work_type = ?,
          joining_date = ?, status = ? WHERE id = ? AND nursery_id = ?`
      ).run(name, mobile, address, workType, joiningDate, status, id, nursery);
      await logAudit(req.user!.id, 'UPDATE', 'labour', id, `Updated worker ${current.name}`);
      return true;
    });
    if (!updated) {
      res.status(404).json({ error: 'Worker was not found in this nursery.' });
      return;
    }
    res.json({
      worker: await getDb().prepare(
        `SELECT id, labour_code, name, mobile, address, work_type, joining_date, status
         FROM labour WHERE id = ? AND nursery_id = ?`
      ).get(id, nursery),
    });
  });

  app.get('/api/labour/entries', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    const labourId = toNum(req.query.labour_id);
    const from = toStr(req.query.from);
    const to = toStr(req.query.to);
    let sql = `
      SELECT le.*, l.name AS labour_name, l.mobile AS labour_mobile, pb.batch_code AS production_batch_code
      FROM labour_entries le
      JOIN labour l ON l.id = le.labour_id AND l.nursery_id = le.nursery_id
      LEFT JOIN production_batches pb ON pb.id = le.production_batch_id AND pb.nursery_id = le.nursery_id
      WHERE le.nursery_id = ?
    `;
    const params: (string | number)[] = [nurseryId(req)];
    if (labourId > 0) {
      sql += ' AND le.labour_id = ?';
      params.push(labourId);
    }
    if (from) {
      sql += ' AND le.work_date >= ?';
      params.push(from);
    }
    if (to) {
      sql += ' AND le.work_date <= ?';
      params.push(to);
    }
    sql += ' ORDER BY le.work_date DESC, le.id DESC LIMIT 250';
    res.json({ entries: await getDb().prepare(sql).all(...params) });
  });

  app.post('/api/labour/entries', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    const labourId = toNum(b.labour_id);
    const workDate = toStr(b.work_date) || todayISO();
    const workCategory = toStr(b.work_category) || 'Other Work';
    const prodBatchId = toNum(b.production_batch_id) || null;
    const days = Math.max(0, toNum(b.days_worked, 1));
    const hours = Math.max(0, toNum(b.hours_worked, 8));
    const rate = Math.max(0, toNum(b.rate));
    const totalAmount = Math.max(0, toNum(b.total_amount, days * rate));
    const paidAmount = Math.min(totalAmount, Math.max(0, toNum(b.paid_amount, 0)));
    const pendingAmount = Math.max(0, Number((totalAmount - paidAmount).toFixed(2)));

    if (!labourId || totalAmount <= 0) {
      res.status(400).json({ error: 'Worker and positive wage amount are required.' });
      return;
    }

    try {
      const created = await runInTransaction(async (db) => {
        const worker = await db.prepare('SELECT id FROM labour WHERE id = ? AND nursery_id = ?').get(labourId, nurseryId(req));
        if (!worker) throw new Error('Worker not found.');
        if (prodBatchId) {
          const batch = await db.prepare('SELECT id FROM production_batches WHERE id = ? AND nursery_id = ?').get(prodBatchId, nurseryId(req));
          if (!batch) throw new Error('Production batch not found.');
        }
        const entryCode = await nextCode('LBE', 'labour_entries', 'entry_code');
        const r = await db
          .prepare(
            `INSERT INTO labour_entries (entry_code, work_date, labour_id, work_category, work_description, production_batch_id, days_worked, hours_worked, rate, total_amount, paid_amount, pending_amount, notes, nursery_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(entryCode, workDate, labourId, workCategory, toStr(b.work_description), prodBatchId, days, hours, rate, totalAmount, paidAmount, pendingAmount, toStr(b.notes), nurseryId(req));
        const entryId = Number(r.lastInsertRowid);

        if (paidAmount > 0) {
          const payCode = await nextCode('LPAY', 'labour_payments', 'payment_code');
          await db.prepare(
            `INSERT INTO labour_payments (payment_code, labour_id, labour_entry_id, payment_date, amount, payment_mode, reference_no, notes, nursery_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(payCode, labourId, entryId, workDate, paidAmount, toStr(b.payment_mode) || 'Cash', toStr(b.reference_no), 'Paid at work entry', nurseryId(req));
        }

        if (prodBatchId) {
          await recalculateBatchCost(db, prodBatchId, nurseryId(req));
        }
        await logAudit((req.user?.id || null), 'CREATE', 'labour_entry', entryId, `Logged labour entry ${entryCode} (₹${totalAmount})`);
        return { id: entryId, entry_code: entryCode };
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to log labour entry.' });
    }
  });

  app.get('/api/labour/payments', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    const rows = await getDb()
      .prepare(
        `SELECT lp.*, l.name AS labour_name, le.entry_code
         FROM labour_payments lp
         JOIN labour l ON l.id = lp.labour_id AND l.nursery_id = lp.nursery_id
         LEFT JOIN labour_entries le ON le.id = lp.labour_entry_id AND le.nursery_id = lp.nursery_id
         WHERE lp.nursery_id = ?
         ORDER BY lp.payment_date DESC, lp.id DESC LIMIT 200`
      )
      .all(nurseryId(req));
    res.json({ payments: rows });
  });

  app.post('/api/labour/payments', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const labourId = toNum(req.body?.labour_id);
    const rawEntryId = req.body?.labour_entry_id;
    const entryId = rawEntryId == null || rawEntryId === '' ? null : toNum(rawEntryId);
    const amount = toNum(req.body?.amount);
    const paymentDate = toStr(req.body?.payment_date) || todayISO();
    const paymentMode = toStr(req.body?.payment_mode) || 'Cash';
    const referenceNo = toStr(req.body?.reference_no);
    const notes = toStr(req.body?.notes);
    const idempotencyKey = toStr(req.body?.idempotency_key);
    const parsedDate = new Date(`${paymentDate}T00:00:00.000Z`);
    if (!Number.isInteger(labourId) || labourId <= 0 ||
      (entryId !== null && (!Number.isInteger(entryId) || entryId <= 0)) ||
      !isValidPaymentAmount(amount) || !isValidIdempotencyKey(idempotencyKey) ||
      Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== paymentDate ||
      paymentMode.length > 32 || referenceNo.length > 128 || notes.length > 512) {
      res.status(400).json({ error: 'Provide a valid worker, entry, payment amount, date, method, and idempotency key.' });
      return;
    }

    try {
      const result = await runInTransaction(async (db) => {
        const nursery = nurseryId(req);
        const worker = await db.prepare(
          'SELECT id FROM labour WHERE id = ? AND nursery_id = ? FOR UPDATE'
        ).get(labourId, nursery);
        if (!worker) throw new Error('Worker not found.');
        const existing = await db.prepare(
          `SELECT payment_code, labour_id, labour_entry_id, payment_date, amount, payment_mode, reference_no
           FROM labour_payments WHERE nursery_id = ? AND idempotency_key = ? FOR UPDATE`
        ).get<{
          payment_code: string;
          labour_id: number;
          labour_entry_id: number | null;
          payment_date: string;
          amount: number;
          payment_mode: string;
          reference_no: string;
        }>(nursery, idempotencyKey);
        if (existing) {
          if (Number(existing.labour_id) !== labourId ||
            (existing.labour_entry_id === null ? null : Number(existing.labour_entry_id)) !== entryId ||
            Number(existing.amount) !== amount || existing.payment_date !== paymentDate ||
            existing.payment_mode !== paymentMode || existing.reference_no !== referenceNo) {
            throw new Error('This idempotency key was already used for a different payment.');
          }
          return { payment_code: existing.payment_code, duplicate: true };
        }

        let remaining = amount;
        let pendingEntries: Array<{ id: number; paid_amount: number; pending_amount: number }> = [];
        if (entryId) {
          const entry = await db.prepare(
            'SELECT id, paid_amount, pending_amount FROM labour_entries WHERE id = ? AND labour_id = ? AND nursery_id = ? FOR UPDATE'
          ).get(entryId, labourId, nursery) as
            | { id: number; paid_amount: number; pending_amount: number }
            | undefined;
          if (!entry) throw new Error('Labour entry not found.');
          pendingEntries = entry.pending_amount > 0 ? [entry] : [];
        } else {
          pendingEntries = await db
            .prepare(`SELECT id, paid_amount, pending_amount FROM labour_entries
              WHERE labour_id = ? AND nursery_id = ? AND pending_amount > 0
              ORDER BY work_date ASC, id ASC FOR UPDATE`)
            .all(labourId, nursery) as Array<{ id: number; paid_amount: number; pending_amount: number }>;
        }

        const outstanding = Number(pendingEntries.reduce((total, entry) => total + Number(entry.pending_amount), 0).toFixed(2));
        if (amount > outstanding) throw new Error('Payment exceeds the worker’s outstanding labour balance.');
        for (const entry of pendingEntries) {
          if (remaining <= 0) break;
          const apply = Math.min(remaining, Number(entry.pending_amount));
          await db.prepare(
            'UPDATE labour_entries SET paid_amount = ?, pending_amount = ? WHERE id = ? AND nursery_id = ?'
          ).run(
            Number((Number(entry.paid_amount) + apply).toFixed(2)),
            Number((Number(entry.pending_amount) - apply).toFixed(2)),
            entry.id,
            nursery
          );
          remaining = Number((remaining - apply).toFixed(2));
        }
        if (remaining > 0.001) throw new Error('Payment could not be fully allocated to labour entries.');
        const payCode = await nextCode('LPAY', 'labour_payments', 'payment_code', nursery);
        await db.prepare(
          `INSERT INTO labour_payments
            (payment_code, labour_id, labour_entry_id, payment_date, amount, payment_mode,
             reference_no, notes, nursery_id, idempotency_key)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(payCode, labourId, entryId, paymentDate, amount, paymentMode, referenceNo, notes, nursery, idempotencyKey);
        await logAudit((req.user?.id || null), 'PAYMENT', 'labour_payment', labourId, `Paid labour ${payCode} ₹${amount}`);
        return { payment_code: payCode, duplicate: false };
      });
      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Labour payment failed.' });
    }
  });

  // ---------------- EXPENSE MANAGEMENT ----------------
  app.get('/api/expense-categories', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    res.json({ categories: await getDb().prepare('SELECT * FROM expense_categories WHERE nursery_id = ? ORDER BY name ASC').all(nurseryId(req)) });
  });

  app.post('/api/expense-categories', requireNurseryManager, async (req: AuthenticatedRequest, res) => {
    const name = toStr(req.body?.name);
    const nameMr = toStr(req.body?.name_mr);
    if (!name) {
      res.status(400).json({ error: 'Category name is required.' });
      return;
    }
    try {
      const r = await getDb().prepare('INSERT INTO expense_categories (name, name_mr, nursery_id) VALUES (?, ?, ?)').run(name, nameMr, nurseryId(req));
      res.status(201).json({ id: Number(r.lastInsertRowid) });
    } catch {
      res.status(409).json({ error: 'Expense category already exists.' });
    }
  });

  app.get('/api/expenses', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const categoryId = toNum(req.query.category_id);
    const from = toStr(req.query.from);
    const to = toStr(req.query.to);
    const search = toStr(req.query.search).toLowerCase();
    let sql = `
      SELECT e.*, ec.name AS category_name, ec.name_mr AS category_name_mr, pb.batch_code AS production_batch_code
      FROM expenses e
      JOIN expense_categories ec ON ec.id = e.category_id AND ec.nursery_id = e.nursery_id
      LEFT JOIN production_batches pb ON pb.id = e.production_batch_id AND pb.nursery_id = e.nursery_id
      WHERE e.nursery_id = ?
    `;
    const params: (string | number)[] = [nurseryId(req)];
    if (categoryId > 0) {
      sql += ' AND e.category_id = ?';
      params.push(categoryId);
    }
    if (from) {
      sql += ' AND e.expense_date >= ?';
      params.push(from);
    }
    if (to) {
      sql += ' AND e.expense_date <= ?';
      params.push(to);
    }
    if (search) {
      sql += ' AND (lower(e.description) LIKE ? OR lower(e.expense_code) LIKE ? OR lower(e.paid_to) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    sql += ' ORDER BY e.expense_date DESC, e.id DESC LIMIT 300';
    res.json({ expenses: await getDb().prepare(sql).all(...params) });
  });

  app.post('/api/expenses', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const b = req.body ?? {};
    const categoryId = toNum(b.category_id);
    const amount = toNum(b.amount);
    const description = toStr(b.description);
    const expenseDate = toStr(b.expense_date) || todayISO();
    const paymentMode = toStr(b.payment_mode) || 'Cash';
    const prodBatchId = toNum(b.production_batch_id) || null;
    const isDirectBatch = prodBatchId ? 1 : 0;

    if (!categoryId || amount <= 0 || !description) {
      res.status(400).json({ error: 'Category, description, and positive amount are required.' });
      return;
    }

    const code = await nextCode('EXP', 'expenses', 'expense_code');
    const created = await runInTransaction(async (db) => {
      const category = await db.prepare('SELECT id FROM expense_categories WHERE id = ? AND nursery_id = ?').get(categoryId, nurseryId(req));
      if (!category) throw new Error('Expense category not found.');
      if (prodBatchId) {
        const batch = await db.prepare('SELECT id FROM production_batches WHERE id = ? AND nursery_id = ?').get(prodBatchId, nurseryId(req));
        if (!batch) throw new Error('Production batch not found.');
      }
      const r = await db
        .prepare(
          `INSERT INTO expenses (expense_code, expense_date, category_id, description, amount, payment_mode, paid_to, reference_no, production_batch_id, is_direct_batch_cost, notes, created_by, nursery_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          code,
          expenseDate,
          categoryId,
          description,
          amount,
          paymentMode,
          toStr(b.paid_to),
          toStr(b.reference_no),
          prodBatchId,
          isDirectBatch,
          toStr(b.notes),
          (req.user?.id || null),
          nurseryId(req)
        );
      if (prodBatchId) {
        await recalculateBatchCost(db, prodBatchId, nurseryId(req));
      }
      await logAudit((req.user?.id || null), 'CREATE', 'expense', Number(r.lastInsertRowid), `Logged expense ${code} ₹${amount}`);
      return { id: Number(r.lastInsertRowid), expense_code: code };
    });
    res.status(201).json(created);
  });
}
