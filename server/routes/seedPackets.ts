import type { Express, Response } from 'express';
import { getDb, logAudit } from '../db.ts';
import { requireNurseryManager, requireTenantAuth, type AuthenticatedRequest } from '../auth.ts';
import { summarizeSeedPacketStock } from '../seedPacketsDomain.ts';

function toText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function tenantId(req: AuthenticatedRequest): number {
  const id = Number(req.user?.nurseryId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Authenticated nursery is required.');
  return id;
}

function isValidDate(value: string): boolean {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

interface ConfigurationInput {
  productId: number;
  cropName: string;
  brand: string;
  packetWeight: number;
  seedsPerPacket: number;
  packetPrice: number;
  supplierId: number;
  expiryDate: string;
}

function parseConfiguration(body: Record<string, unknown>): ConfigurationInput | null {
  const input: ConfigurationInput = {
    productId: toNumber(body.product_id),
    cropName: toText(body.crop_name),
    brand: toText(body.brand),
    packetWeight: toNumber(body.packet_weight_g),
    seedsPerPacket: toNumber(body.seeds_per_packet),
    packetPrice: toNumber(body.purchase_price_per_packet),
    supplierId: toNumber(body.supplier_id),
    expiryDate: toText(body.default_expiry_date),
  };
  if (
    !Number.isInteger(input.productId) || input.productId <= 0
    || !input.cropName || input.cropName.length > 255
    || input.brand.length > 255
    || input.packetWeight <= 0 || input.packetWeight > 1_000_000
    || !Number.isSafeInteger(input.seedsPerPacket) || input.seedsPerPacket <= 0
    || input.packetPrice < 0
    || !Number.isInteger(input.supplierId) || input.supplierId <= 0
    || !isValidDate(input.expiryDate)
  ) return null;
  return input;
}

async function validateConfiguration(
  input: ConfigurationInput,
  nursery: number
): Promise<void> {
  const product = await getDb().prepare(
    `SELECT id, unit FROM products
     WHERE id = ? AND nursery_id = ? AND product_type = 'SEEDS' AND is_active = 1`
  ).get<{ id: number; unit: string }>(input.productId, nursery);
  if (!product) throw new Error('Select an active seed product from this nursery.');
  if (product.unit.trim().toLowerCase() !== 'gram') {
    throw new Error('Seed packet products must use Gram as their stock unit.');
  }
  const supplier = await getDb().prepare(
    'SELECT id FROM suppliers WHERE id = ? AND nursery_id = ?'
  ).get(input.supplierId, nursery);
  if (!supplier) throw new Error('Select a supplier from this nursery.');
}

export function registerSeedPacketRoutes(app: Express): void {
  app.get('/api/seed-packets/configurations', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const activeOnly = req.query.active === '1';
    const conditions = activeOnly ? 'AND c.is_active = 1' : '';
    const configurations = await getDb().prepare(
      `SELECT c.*, p.name AS seed_name, p.name_mr AS seed_name_mr, p.variety,
        s.name AS supplier_name
       FROM seed_packet_configurations c
       JOIN products p ON p.id = c.product_id AND p.nursery_id = c.nursery_id
       JOIN suppliers s ON s.id = c.supplier_id AND s.nursery_id = c.nursery_id
       WHERE c.nursery_id = ? ${conditions}
       ORDER BY p.name ASC, c.packet_weight_g ASC, c.id ASC`
    ).all(tenantId(req));
    res.json({ configurations });
  });

  app.get('/api/seed-packets/stock', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const nursery = tenantId(req);
    const lots = await getDb().prepare(
      `SELECT l.*, ib.batch_code, ib.available_qty, ib.unit, ib.expiry_date,
        p.name AS seed_name, p.name_mr AS seed_name_mr, p.variety,
        c.crop_name, c.brand, s.name AS supplier_name,
        pur.purchase_number, pi.item_total AS purchase_item_total
       FROM seed_packet_lots l
       JOIN inventory_batches ib ON ib.id = l.inventory_batch_id AND ib.nursery_id = l.nursery_id
       JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id
       JOIN seed_packet_configurations c ON c.id = l.configuration_id AND c.nursery_id = l.nursery_id
       LEFT JOIN suppliers s ON s.id = ib.supplier_id AND s.nursery_id = ib.nursery_id
       LEFT JOIN purchases pur ON pur.id = ib.purchase_id AND pur.nursery_id = ib.nursery_id
       LEFT JOIN purchase_items pi ON pi.id = l.purchase_item_id AND pi.nursery_id = l.nursery_id
       WHERE l.nursery_id = ? AND ib.status != 'CANCELLED'
       ORDER BY ib.expiry_date ASC, ib.batch_date ASC, l.id ASC`
    ).all<{
      id: number;
      packets_purchased: number;
      packet_weight_g: number;
      seeds_per_packet: number;
      available_qty: number;
      purchase_price_per_packet: number;
    } & Record<string, unknown>>(nursery);
    const stock = lots.map((lot) => ({
      ...lot,
      ...summarizeSeedPacketStock(
        Number(lot.available_qty),
        Number(lot.packet_weight_g),
        Number(lot.seeds_per_packet),
        Number(lot.packets_purchased)
      ),
    }));
    res.json({ stock });
  });

  app.get('/api/seed-packets/transactions', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const transactions = await getDb().prepare(
      `SELECT st.id, st.tx_type AS transaction_type,
         CAST(ROUND(ABS(st.quantity) / l.packet_weight_g * l.seeds_per_packet, 0) AS UNSIGNED) AS seed_count,
         ABS(st.quantity) AS weight_g, st.reference_type, st.reference_id, st.notes, st.created_at,
         CASE WHEN st.quantity < 0 THEN 'OUT' ELSE 'IN' END AS direction,
         p.name AS seed_name, c.crop_name, c.brand, ib.batch_code
       FROM stock_transactions st
       JOIN seed_packet_lots l ON l.inventory_batch_id = st.inventory_batch_id AND l.nursery_id = st.nursery_id
       JOIN inventory_batches ib ON ib.id = l.inventory_batch_id AND ib.nursery_id = l.nursery_id
       JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id
       JOIN seed_packet_configurations c ON c.id = l.configuration_id AND c.nursery_id = l.nursery_id
       WHERE st.nursery_id = ? AND st.unit = 'Gram'
       ORDER BY st.id DESC LIMIT 300`
    ).all(tenantId(req));
    res.json({ transactions });
  });

  app.post('/api/seed-packets/configurations', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const input = parseConfiguration(req.body ?? {});
    if (!input) {
      res.status(400).json({ error: 'Provide a seed product, crop, positive packet weight, whole seed count, valid price, supplier, and valid expiry date.' });
      return;
    }
    const nursery = tenantId(req);
    try {
      await validateConfiguration(input, nursery);
      const result = await getDb().prepare(
        `INSERT INTO seed_packet_configurations
          (nursery_id, product_id, crop_name, brand, packet_weight_g, seeds_per_packet,
           purchase_price_per_packet, supplier_id, default_expiry_date, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        nursery,
        input.productId,
        input.cropName,
        input.brand,
        input.packetWeight,
        input.seedsPerPacket,
        input.packetPrice,
        input.supplierId,
        input.expiryDate,
        req.user!.id
      );
      await logAudit(req.user!.id, 'CREATE', 'seed_packet_configuration', Number(result.lastInsertRowid), `Created seed packet configuration for product ${input.productId}`);
      res.status(201).json({ id: Number(result.lastInsertRowid) });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Seed packet configuration could not be saved.' });
    }
  });

  app.put('/api/seed-packets/configurations/:id', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const id = toNumber(req.params.id);
    const input = parseConfiguration(req.body ?? {});
    const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;
    if (!Number.isInteger(id) || id <= 0 || !input) {
      res.status(400).json({ error: 'Configuration ID or packet configuration fields are invalid.' });
      return;
    }
    const nursery = tenantId(req);
    try {
      const existing = await getDb().prepare(
        'SELECT id FROM seed_packet_configurations WHERE id = ? AND nursery_id = ?'
      ).get(id, nursery);
      if (!existing) {
        res.status(404).json({ error: 'Seed packet configuration was not found.' });
        return;
      }
      await validateConfiguration(input, nursery);
      await getDb().prepare(
        `UPDATE seed_packet_configurations
         SET product_id = ?, crop_name = ?, brand = ?, packet_weight_g = ?, seeds_per_packet = ?,
           purchase_price_per_packet = ?, supplier_id = ?, default_expiry_date = ?, is_active = ?,
           updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND nursery_id = ?`
      ).run(
        input.productId,
        input.cropName,
        input.brand,
        input.packetWeight,
        input.seedsPerPacket,
        input.packetPrice,
        input.supplierId,
        input.expiryDate,
        isActive,
        id,
        nursery
      );
      await logAudit(req.user!.id, 'UPDATE', 'seed_packet_configuration', id, `Updated seed packet configuration ${id}`);
      res.json({ ok: true });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Seed packet configuration could not be updated.' });
    }
  });
}
