import type { Express, Response } from 'express';
import { getDb, logAudit, nextCode, runInTransaction, todayISO } from '../db.ts';
import { requireNurseryManager, requireTenantAuth, type AuthenticatedRequest } from '../auth.ts';
import { convertUnitQuantity, getUnitFactor } from '../unitConversion.ts';
import { calculateSeedPacketPurchase } from '../seedPacketsDomain.ts';
import { isValidIdempotencyKey } from '../paymentDomain.ts';

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function getNurseryId(req: AuthenticatedRequest): number {
  const nurseryId = Number(req.user?.nurseryId);
  if (!Number.isInteger(nurseryId) || nurseryId <= 0) {
    throw new Error('Authenticated tenant is missing a valid nursery ID.');
  }
  return nurseryId;
}

async function ensureProductUnit(nurseryId: number, unit: string): Promise<void> {
  const code = unit.trim();
  if (!code) return;
  await getDb().prepare(
    `INSERT IGNORE INTO units (nursery_id, code, name, abbreviation, dimension)
     VALUES (?, ?, ?, ?, 'COUNT')`
  ).run(nurseryId, code, code, code.slice(0, 32));
}

const publicTransactionErrors = new Set([
  'Supplier not found for this nursery.',
  'Purchase not found.',
  'Cannot pay a cancelled purchase.',
  'Payment exceeds pending balance.',
  'Purchase or inventory batch not found.',
  'Return quantity exceeds available batch stock.',
  'Inventory batch not found.',
  'Adjustment exceeds available stock.',
  'Damage/wastage exceeds available stock.',
  'Returned tray quantity exceeds in-use trays.',
  'Lost quantity exceeds tray stock.',
  'Invalid adjustment type.',
]);

function sendTransactionError(res: Response, error: unknown, fallback: string): void {
  if (
    error instanceof Error &&
    (publicTransactionErrors.has(error.message) || /^Product ID \d+ not found(?: for this nursery)?\.$/.test(error.message))
  ) {
    res.status(400).json({ error: error.message });
    return;
  }
  console.error('[api] Purchase or inventory transaction failed:', error);
  res.status(500).json({ error: fallback });
}

export function registerMasterAndPurchaseRoutes(app: Express): void {
  // ---------------- CATEGORIES ----------------
  app.get('/api/categories', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const type = toStr(req.query.product_type);
    const nurseryId = getNurseryId(req);
    const db = getDb();
    const rows = type
      ? await db.prepare('SELECT * FROM categories WHERE nursery_id = ? AND product_type = ? ORDER BY name ASC').all(nurseryId, type)
      : await db.prepare('SELECT * FROM categories WHERE nursery_id = ? ORDER BY product_type ASC, name ASC').all(nurseryId);
    res.json({ categories: rows });
  });

  app.post('/api/categories', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const nurseryId = getNurseryId(req);
    const name = toStr(req.body?.name);
    const nameMr = toStr(req.body?.name_mr);
    const productType = toStr(req.body?.product_type);
    const description = toStr(req.body?.description);
    if (!name || !productType) {
      res.status(400).json({ error: 'Category name and product type are required.' });
      return;
    }
    try {
      const result = await getDb()
        .prepare('INSERT INTO categories (nursery_id, name, name_mr, product_type, description) VALUES (?, ?, ?, ?, ?)')
        .run(nurseryId, name, nameMr, productType, description);
      const id = Number(result.lastInsertRowid);
      await logAudit((req.user?.id || null), 'CREATE', 'category', id, `Created category ${name}`);
      res.status(201).json({ id });
    } catch {
      res.status(409).json({ error: 'Category already exists for this product type.' });
    }
  });

  // ---------------- PRODUCTS ----------------
  app.get('/api/products', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const search = toStr(req.query.search).toLowerCase();
    const productType = toStr(req.query.product_type);
    const activeOnly = req.query.active === '1';
    const nurseryId = getNurseryId(req);
    const db = getDb();
    let sql = `
      SELECT p.*, c.name AS category_name, c.name_mr AS category_name_mr,
        COALESCE((SELECT SUM(ib.available_qty) FROM inventory_batches ib WHERE ib.nursery_id = p.nursery_id AND ib.product_id = p.id AND ib.status = 'ACTIVE'), 0) AS total_available,
        COALESCE((SELECT SUM(ib.available_qty) FROM inventory_batches ib WHERE ib.nursery_id = p.nursery_id AND ib.product_id = p.id AND ib.source = 'PURCHASED' AND ib.status = 'ACTIVE'), 0) AS purchased_available,
        COALESCE((SELECT SUM(ib.available_qty) FROM inventory_batches ib WHERE ib.nursery_id = p.nursery_id AND ib.product_id = p.id AND ib.source = 'NURSERY_PRODUCED' AND ib.status = 'ACTIVE'), 0) AS produced_available,
        COALESCE((SELECT SUM(ib.in_use_qty) FROM inventory_batches ib WHERE ib.nursery_id = p.nursery_id AND ib.product_id = p.id AND ib.status = 'ACTIVE'), 0) AS total_in_use
      FROM products p
      JOIN categories c ON c.id = p.category_id AND c.nursery_id = p.nursery_id
      WHERE p.nursery_id = ?
    `;
    const params: (string | number)[] = [nurseryId];
    if (productType) {
      sql += ' AND p.product_type = ?';
      params.push(productType);
    }
    if (activeOnly) {
      sql += ' AND p.is_active = 1';
    }
    if (search) {
      sql += ' AND (lower(p.name) LIKE ? OR lower(p.name_mr) LIKE ? OR lower(p.product_code) LIKE ? OR lower(p.variety) LIKE ? OR lower(c.name) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    sql += ' ORDER BY p.name ASC';
    const rows = await db.prepare(sql).all(...params);
    res.json({ products: rows });
  });

  app.post('/api/products', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const nurseryId = getNurseryId(req);
    const name = toStr(req.body?.name);
    const nameMr = toStr(req.body?.name_mr);
    const categoryId = toNum(req.body?.category_id);
    const subcategory = toStr(req.body?.subcategory);
    const productType = toStr(req.body?.product_type);
    const unit = toStr(req.body?.unit) || 'Piece';
    const variety = toStr(req.body?.variety);
    const description = toStr(req.body?.description);
    const minStock = Math.max(0, toNum(req.body?.min_stock_level, 10));
    const defPurchase = Math.max(0, toNum(req.body?.default_purchase_rate, 0));
    const defSelling = Math.max(0, toNum(req.body?.default_selling_rate, 0));
    const isReusable = req.body?.is_reusable ? 1 : 0;

    if (!name || !categoryId || !productType) {
      res.status(400).json({ error: 'Product name, category, and product type are required.' });
      return;
    }

    const db = getDb();
    const category = await db
      .prepare('SELECT id FROM categories WHERE id = ? AND nursery_id = ?')
      .get(categoryId, nurseryId);
    if (!category) {
      res.status(400).json({ error: 'Category not found for this nursery.' });
      return;
    }
    const dup = await db
      .prepare('SELECT id FROM products WHERE nursery_id = ? AND lower(name) = lower(?) AND lower(variety) = lower(?) AND product_type = ?')
      .get(nurseryId, name, variety, productType);
    if (dup) {
      res.status(409).json({ error: 'A product with the same name, variety, and type already exists.' });
      return;
    }

    await ensureProductUnit(nurseryId, unit);
    const code = toStr(req.body?.product_code) || await nextCode('PRD', 'products', 'product_code', nurseryId);
    const result = await db
      .prepare(
        `INSERT INTO products (nursery_id, product_code, name, name_mr, category_id, subcategory, product_type, unit, variety, description, min_stock_level, default_purchase_rate, default_selling_rate, is_reusable)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(nurseryId, code, name, nameMr, categoryId, subcategory, productType, unit, variety, description, minStock, defPurchase, defSelling, isReusable);

    const id = Number(result.lastInsertRowid);
    await logAudit((req.user?.id || null), 'CREATE', 'product', id, `Created product ${name} (${code})`);
    const created = await db.prepare('SELECT * FROM products WHERE id = ? AND nursery_id = ?').get(id, nurseryId);
    res.status(201).json({ product: created });
  });

  app.put('/api/products/:id', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const id = toNum(req.params.id);
    const nurseryId = getNurseryId(req);
    const db = getDb();
    const existing = await db.prepare('SELECT * FROM products WHERE id = ? AND nursery_id = ?').get(id, nurseryId);
    if (!existing) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    const name = toStr(req.body?.name);
    const nameMr = toStr(req.body?.name_mr);
    const categoryId = toNum(req.body?.category_id);
    const subcategory = toStr(req.body?.subcategory);
    const unit = toStr(req.body?.unit) || 'Piece';
    const variety = toStr(req.body?.variety);
    const description = toStr(req.body?.description);
    const minStock = Math.max(0, toNum(req.body?.min_stock_level, 10));
    const defPurchase = Math.max(0, toNum(req.body?.default_purchase_rate, 0));
    const defSelling = Math.max(0, toNum(req.body?.default_selling_rate, 0));
    const isReusable = req.body?.is_reusable ? 1 : 0;
    const isActive = req.body?.is_active === false || req.body?.is_active === 0 ? 0 : 1;

    const category = await db
      .prepare('SELECT id FROM categories WHERE id = ? AND nursery_id = ?')
      .get(categoryId, nurseryId);
    if (!category) {
      res.status(400).json({ error: 'Category not found for this nursery.' });
      return;
    }
    const hasSeedPackets = await db.prepare(
      'SELECT 1 FROM seed_packet_configurations WHERE product_id = ? AND nursery_id = ? LIMIT 1'
    ).get(id, nurseryId);
    if (hasSeedPackets && unit.trim().toLowerCase() !== 'gram') {
      res.status(400).json({ error: 'A seed product with packet configurations must keep Gram as its stock unit.' });
      return;
    }
    await ensureProductUnit(nurseryId, unit);
    await db.prepare(
      `UPDATE products SET name = ?, name_mr = ?, category_id = ?, subcategory = ?, unit = ?, variety = ?, description = ?, min_stock_level = ?, default_purchase_rate = ?, default_selling_rate = ?, is_reusable = ?, is_active = ? WHERE id = ? AND nursery_id = ?`
    ).run(name, nameMr, categoryId, subcategory, unit, variety, description, minStock, defPurchase, defSelling, isReusable, isActive, id, nurseryId);

    await logAudit((req.user?.id || null), 'UPDATE', 'product', id, `Updated product ${name}`);
    res.json({ ok: true });
  });

  app.delete('/api/products/:id', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const id = toNum(req.params.id);
    const nurseryId = getNurseryId(req);
    const result = await getDb()
      .prepare('UPDATE products SET is_active = 0 WHERE id = ? AND nursery_id = ? AND is_active = 1')
      .run(id, nurseryId);
    if (result.changes === 0) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }
    await logAudit((req.user?.id || null), 'DELETE', 'product', id, `Deactivated product ${id}`);
    res.json({ ok: true });
  });

  // Optional Indian Nursery Master Product Catalog loader (Products only, zero fake inventory)
  app.post('/api/products/load-catalog', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const nurseryId = getNurseryId(req);
    const db = getDb();
    const cats = await db.prepare('SELECT id, name, product_type FROM categories WHERE nursery_id = ?').all(nurseryId) as Array<{
      id: number;
      name: string;
      product_type: string;
    }>;
    const findCat = (name: string, type: string) =>
      cats.find((c) => c.name === name && c.product_type === type)?.id ?? cats.find((c) => c.product_type === type)?.id;

    const presets: Array<[string, string, string, string, string, string, number, number, number, number]> = [
      ['Mango (Kesar)', 'आंबा (केसर)', 'Fruit Plants', 'READY_PLANTS', 'Piece', 'Kesar', 25, 65, 20, 0],
      ['Mango (Alphonso)', 'आंबा (हापूस)', 'Fruit Plants', 'READY_PLANTS', 'Piece', 'Alphonso', 35, 90, 20, 0],
      ['Guava (Thai)', 'पेरू (थाई)', 'Fruit Plants', 'READY_PLANTS', 'Piece', 'Thai Pink', 22, 55, 20, 0],
      ['Lemon (Kagzi)', 'लिंबू (कागदी)', 'Fruit Plants', 'READY_PLANTS', 'Piece', 'Kagzi', 18, 45, 25, 0],
      ['Pomegranate (Bhagwa)', 'डाळिंब (भगवा)', 'Fruit Plants', 'READY_PLANTS', 'Piece', 'Bhagwa', 20, 50, 25, 0],
      ['Rose (Red)', 'गुलाब (लाल)', 'Flower Plants', 'READY_PLANTS', 'Piece', 'Red', 15, 40, 20, 0],
      ['Jasmine (Mogra)', 'मोगरा', 'Flower Plants', 'READY_PLANTS', 'Piece', 'Mogra', 15, 38, 20, 0],
      ['Tulsi', 'तुळस', 'Medicinal Plants', 'READY_PLANTS', 'Piece', 'Krishna', 10, 25, 20, 0],
      ['Tomato Seedling', 'टोमॅटो रोप', 'Vegetable Seedlings', 'SEEDLINGS', 'Piece', 'Hybrid', 0.8, 2.0, 200, 0],
      ['Chilli Seedling', 'मिरची रोप', 'Vegetable Seedlings', 'SEEDLINGS', 'Piece', 'Teja', 0.8, 2.0, 200, 0],
      ['Brinjal Seedling', 'वांगी रोप', 'Vegetable Seedlings', 'SEEDLINGS', 'Piece', 'Manjari Gota', 0.8, 2.0, 200, 0],
      ['Marigold Seedling', 'झेंडू रोप', 'Flower Seedlings', 'SEEDLINGS', 'Piece', 'Orange', 1.2, 3.0, 150, 0],
      ['Tomato Hybrid Seed', 'टोमॅटो संकरित बियाणे', 'Vegetable Seeds', 'SEEDS', 'Gram', 'Hybrid', 12, 0, 100, 0],
      ['Chilli Hybrid Seed', 'मिरची संकरित बियाणे', 'Vegetable Seeds', 'SEEDS', 'Gram', 'Teja', 10, 0, 100, 0],
      ['Marigold Seed', 'झेंडू बियाणे', 'Flower Seeds', 'SEEDS', 'Gram', 'Calcutta', 8, 0, 100, 0],
      ['Coco Peat Block', 'कोकोपीट ब्लॉक', 'Coco Peat & Media', 'GROWING_MATERIALS', 'Kg', '', 22, 35, 50, 0],
      ['Vermicompost', 'गांडूळ खत', 'Soil & Compost', 'GROWING_MATERIALS', 'Kg', '', 10, 18, 100, 0],
      ['Garden Soil', 'बागेची माती', 'Soil & Compost', 'GROWING_MATERIALS', 'Kg', '', 5, 10, 100, 0],
      ['NPK 19:19:19', 'एनपीके १९:१९:१९', 'Chemical Fertilizers', 'FERTILIZERS', 'Kg', '', 95, 130, 10, 0],
      ['Neem Oil', 'निंबोळी अर्क', 'Pesticides', 'CHEMICALS', 'Litre', '', 320, 420, 5, 0],
      ['104-Cell Reusable Pro-Tray', '१०४ कप्पे प्रो-ट्रे (पुनर्वापर)', 'Seedling Trays', 'TRAYS_CONTAINERS', 'Piece', '104-Cell', 18, 0, 20, 1],
      ['Disposable Seedling Tray', 'डिस्पोजेबल रोप ट्रे', 'Seedling Trays', 'TRAYS_CONTAINERS', 'Piece', '98-Cell', 10, 15, 25, 0],
    ];

    let inserted = 0;
    await runInTransaction(async (txDb) => {
      for (const [name, nameMr, catName, pType, unit, variety, pRate, sRate, minStk, reusable] of presets) {
        const catId = findCat(catName, pType);
        if (!catId) continue;
        const exists = await txDb
          .prepare('SELECT id FROM products WHERE nursery_id = ? AND lower(name) = lower(?) AND product_type = ?')
          .get(nurseryId, name, pType);
        if (!exists) {
          const code = await nextCode('PRD', 'products', 'product_code', nurseryId);
          await ensureProductUnit(nurseryId, unit);
          await txDb.prepare(
            `INSERT INTO products
               (nursery_id, product_code, name, name_mr, category_id, product_type, unit, variety, description, min_stock_level, default_purchase_rate, default_selling_rate, is_reusable)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(nurseryId, code, name, nameMr, catId, pType, unit, variety, '', minStk, pRate, sRate, reusable);
          inserted += 1;
        }
      }
    });
    await logAudit((req.user?.id || null), 'CATALOG_LOAD', 'product', null, `Loaded ${inserted} standard catalog products`);
    res.json({ inserted });
  });

  // ---------------- SUPPLIERS ----------------
  app.get('/api/suppliers', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const search = toStr(req.query.search).toLowerCase();
    const nurseryId = getNurseryId(req);
    const db = getDb();
    let sql = `
      SELECT s.*,
        COALESCE((SELECT SUM(p.total_amount) FROM purchases p WHERE p.nursery_id = s.nursery_id AND p.supplier_id = s.id AND p.status != 'CANCELLED'), 0) AS total_purchases,
        COALESCE((SELECT SUM(p.paid_amount) FROM purchases p WHERE p.nursery_id = s.nursery_id AND p.supplier_id = s.id AND p.status != 'CANCELLED'), 0) AS total_paid,
        COALESCE((SELECT SUM(p.pending_amount) FROM purchases p WHERE p.nursery_id = s.nursery_id AND p.supplier_id = s.id AND p.status != 'CANCELLED'), 0) AS pending_amount,
        (SELECT COUNT(*) FROM purchases p WHERE p.nursery_id = s.nursery_id AND p.supplier_id = s.id AND p.status != 'CANCELLED') AS purchase_count
      FROM suppliers s
      WHERE s.nursery_id = ?
    `;
    const params: (string | number)[] = [nurseryId];
    if (search) {
      sql += ' AND (lower(s.name) LIKE ? OR s.mobile LIKE ? OR lower(s.village) LIKE ? OR lower(s.supplier_code) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    sql += ' ORDER BY s.name ASC';
    res.json({ suppliers: await db.prepare(sql).all(...params) });
  });

  app.get('/api/suppliers/:id', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const id = toNum(req.params.id);
    const nurseryId = getNurseryId(req);
    const db = getDb();
    const supplier = await db.prepare('SELECT * FROM suppliers WHERE id = ? AND nursery_id = ?').get(id, nurseryId);
    if (!supplier) {
      res.status(404).json({ error: 'Supplier not found.' });
      return;
    }
    const purchases = await db
      .prepare('SELECT * FROM purchases WHERE supplier_id = ? AND nursery_id = ? ORDER BY purchase_date DESC, id DESC')
      .all(id, nurseryId);
    const payments = await db
      .prepare(
        `SELECT pp.*, p.purchase_number FROM purchase_payments pp JOIN purchases p ON p.id = pp.purchase_id AND p.nursery_id = pp.nursery_id WHERE pp.supplier_id = ? AND pp.nursery_id = ? ORDER BY pp.payment_date DESC, pp.id DESC`
      )
      .all(id, nurseryId);
    const returns = await db
      .prepare(
        `SELECT pr.*, p.name AS product_name FROM purchase_returns pr JOIN products p ON p.id = pr.product_id AND p.nursery_id = pr.nursery_id WHERE pr.supplier_id = ? AND pr.nursery_id = ? ORDER BY pr.return_date DESC`
      )
      .all(id, nurseryId);
    res.json({ supplier, purchases, payments, returns });
  });

  app.post('/api/suppliers', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const nurseryId = getNurseryId(req);
    const name = toStr(req.body?.name);
    const mobile = toStr(req.body?.mobile);
    if (!name || !mobile) {
      res.status(400).json({ error: 'Supplier name and mobile number are required.' });
      return;
    }
    const code = await nextCode('SUP', 'suppliers', 'supplier_code', nurseryId);
    const result = await getDb()
      .prepare(
        `INSERT INTO suppliers (nursery_id, supplier_code, name, mobile, alternate_mobile, village, taluka, district, state, address, gst_number, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        nurseryId,
        code,
        name,
        mobile,
        toStr(req.body?.alternate_mobile),
        toStr(req.body?.village),
        toStr(req.body?.taluka),
        toStr(req.body?.district),
        toStr(req.body?.state) || 'Maharashtra',
        toStr(req.body?.address),
        toStr(req.body?.gst_number),
        toStr(req.body?.notes)
      );
    const id = Number(result.lastInsertRowid);
    await logAudit((req.user?.id || null), 'CREATE', 'supplier', id, `Created supplier ${name}`);
    const supplier = await getDb().prepare('SELECT * FROM suppliers WHERE id = ? AND nursery_id = ?').get(id, nurseryId);
    res.status(201).json({ supplier });
  });

  // ---------------- PURCHASES (GENERAL & SPECIAL PLANT PURCHASE) ----------------
  app.get('/api/purchases', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const search = toStr(req.query.search).toLowerCase();
    const type = toStr(req.query.purchase_type);
    const supplierId = toNum(req.query.supplier_id);
    const from = toStr(req.query.from);
    const to = toStr(req.query.to);
    const nurseryId = getNurseryId(req);

    let sql = `
      SELECT p.*, s.name AS supplier_name, s.mobile AS supplier_mobile, s.village AS supplier_village,
        (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = p.id AND pi.nursery_id = p.nursery_id) AS item_count
      FROM purchases p
      JOIN suppliers s ON s.id = p.supplier_id AND s.nursery_id = p.nursery_id
      WHERE p.nursery_id = ?
    `;
    const params: (string | number)[] = [nurseryId];
    if (type) {
      sql += ' AND p.purchase_type = ?';
      params.push(type);
    }
    if (supplierId > 0) {
      sql += ' AND p.supplier_id = ?';
      params.push(supplierId);
    }
    if (from) {
      sql += ' AND p.purchase_date >= ?';
      params.push(from);
    }
    if (to) {
      sql += ' AND p.purchase_date <= ?';
      params.push(to);
    }
    if (search) {
      sql += ' AND (lower(p.purchase_number) LIKE ? OR lower(s.name) LIKE ? OR lower(p.supplier_invoice_no) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    sql += ' ORDER BY p.purchase_date DESC, p.id DESC LIMIT 200';
    res.json({ purchases: await getDb().prepare(sql).all(...params) });
  });

  app.get('/api/purchases/:id', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const id = toNum(req.params.id);
    const nurseryId = getNurseryId(req);
    const db = getDb();
    const purchase = await db
      .prepare(
        `SELECT p.*, s.name AS supplier_name, s.mobile AS supplier_mobile, s.village AS supplier_village, s.taluka AS supplier_taluka, s.district AS supplier_district, s.gst_number AS supplier_gst
         FROM purchases p JOIN suppliers s ON s.id = p.supplier_id AND s.nursery_id = p.nursery_id WHERE p.id = ? AND p.nursery_id = ?`
      )
      .get(id, nurseryId);
    if (!purchase) {
      res.status(404).json({ error: 'Purchase not found.' });
      return;
    }
    const items = await db
      .prepare(
        `SELECT pi.*, pr.name AS product_name, pr.name_mr AS product_name_mr, pr.unit, pr.product_type, ib.batch_code, ib.available_qty
         FROM purchase_items pi
         JOIN products pr ON pr.id = pi.product_id AND pr.nursery_id = pi.nursery_id
         LEFT JOIN inventory_batches ib ON ib.id = pi.inventory_batch_id AND ib.nursery_id = pi.nursery_id
         WHERE pi.purchase_id = ? AND pi.nursery_id = ?`
      )
      .all(id, nurseryId);
    const payments = await db
      .prepare('SELECT * FROM purchase_payments WHERE purchase_id = ? AND nursery_id = ? ORDER BY payment_date DESC, id DESC')
      .all(id, nurseryId);
    res.json({ purchase, items, payments });
  });

  app.post('/api/purchases', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const nurseryId = getNurseryId(req);
    const body = req.body ?? {};
    const purchaseType = body.purchase_type === 'PLANT' ? 'PLANT' : 'GENERAL';
    const purchaseDate = toStr(body.purchase_date) || todayISO();
    const supplierId = toNum(body.supplier_id);
    const items = Array.isArray(body.items) ? body.items : [];
    if (!supplierId || items.length === 0) {
      res.status(400).json({ error: 'Supplier and at least one purchase item are required.' });
      return;
    }

    const transportCharge = Math.max(0, toNum(body.transport_charge));
    const loadingCharge = Math.max(0, toNum(body.loading_charge));
    const unloadingCharge = Math.max(0, toNum(body.unloading_charge));
    const packagingCharge = Math.max(0, toNum(body.packaging_charge));
    const otherCharges = Math.max(0, toNum(body.other_charges));
    const globalDiscount = Math.max(0, toNum(body.discount_amount));
    const taxAmount = Math.max(0, toNum(body.tax_amount));
    const paidAmountInput = Math.max(0, toNum(body.paid_amount));
    const paymentMode = toStr(body.payment_mode) || 'Cash';
    const rejectionTreatment = body.rejection_loss_treatment === 'SEPARATE_LOSS' ? 'SEPARATE_LOSS' : 'ABSORB_COST';

    // Validate all line items upfront
    let subtotal = 0;
    const normalizedItems: Array<{
      product_id: number;
      plant_category: string;
      variety: string;
      plant_type: string;
      propagation_method: string;
      plant_height: string;
      plant_age: string;
      pot_size: string;
      root_condition: string;
      quality_grade: string;
      description: string;
      qty_ordered: number;
      qty_received: number;
      qty_accepted: number;
      qty_rejected: number;
      qty_damaged: number;
      entered_qty_ordered: number;
      entered_qty_received: number;
      entered_qty_accepted: number;
      entered_qty_rejected: number;
      entered_qty_damaged: number;
      entered_unit: string;
      unit_factor: number;
      rate_per_unit: number;
      discount: number;
      item_total: number;
      lot_number: string;
      batch_number: string;
      brand: string;
      manufacturer: string;
      mfg_date: string;
      expiry_date: string;
      storage_location: string;
      inspection_date: string;
      quality_status: string;
      rejection_reason: string;
      inspection_notes: string;
      selling_price: number;
      seed_packet_configuration_id: number | null;
      seed_packet_count: number;
      seed_total_count: number;
      seed_packet_weight_g: number;
      seed_seeds_per_packet: number;
      seed_price_per_packet: number;
    }> = [];

    for (const raw of items) {
      const productId = toNum(raw.product_id);
      let enteredQtyReceived = Math.max(0, toNum(raw.qty_received ?? raw.quantity));
      let enteredQtyOrdered = Math.max(0, toNum(raw.qty_ordered, enteredQtyReceived));
      let enteredQtyAccepted = Math.max(0, toNum(raw.qty_accepted, enteredQtyReceived));
      let enteredQtyRejected = Math.max(0, toNum(raw.qty_rejected, 0));
      let enteredQtyDamaged = Math.max(0, toNum(raw.qty_damaged, 0));
      let rate = Math.max(0, toNum(raw.rate_per_unit ?? raw.rate));
      const itemDiscount = Math.max(0, toNum(raw.discount));
      const packetConfigurationId = toNum(raw.seed_packet_configuration_id);
      let packetCount = 0;
      let totalSeeds = 0;
      let packetWeightGrams = 0;
      let seedsPerPacket = 0;
      let packetPrice = 0;
      let packetBrand = '';
      let packetExpiry = '';

      if (!productId || enteredQtyReceived <= 0) {
        res.status(400).json({ error: 'Each item must have a valid product and positive received quantity.' });
        return;
      }
      const product = await getDb().prepare('SELECT unit, product_type FROM products WHERE id = ? AND nursery_id = ?')
        .get<{ unit: string; product_type: string }>(productId, nurseryId);
      if (!product) {
        res.status(400).json({ error: 'Selected purchase product was not found in this nursery.' });
        return;
      }
      let unitFactor: number;
      let enteredUnit = toStr(raw.unit) || product.unit;
      let qtyReceived: number;
      let qtyOrdered: number;
      let qtyAccepted: number;
      let qtyRejected: number;
      let qtyDamaged: number;

      if (product.product_type === 'SEEDS') {
        packetCount = toNum(raw.seed_packet_count, enteredQtyReceived);
        if (!Number.isInteger(packetConfigurationId) || packetConfigurationId <= 0
          || !Number.isSafeInteger(packetCount) || packetCount <= 0) {
          res.status(400).json({ error: 'Seed purchases require an active packet configuration and a positive whole packet count.' });
          return;
        }
        if (product.unit.trim().toLowerCase() !== 'gram') {
          res.status(400).json({ error: 'Seed packet products must use Gram as their stock unit.' });
          return;
        }
        const packetConfig = await getDb().prepare(
          `SELECT packet_weight_g, seeds_per_packet, purchase_price_per_packet, supplier_id, brand, default_expiry_date
           FROM seed_packet_configurations
           WHERE id = ? AND product_id = ? AND nursery_id = ? AND is_active = 1`
        ).get<{
          packet_weight_g: number;
          seeds_per_packet: number;
          purchase_price_per_packet: number;
          supplier_id: number;
          brand: string;
          default_expiry_date: string;
        }>(packetConfigurationId, productId, nurseryId);
        if (!packetConfig) {
          res.status(400).json({ error: 'Selected seed packet configuration is not active for this seed product.' });
          return;
        }
        if (packetConfig.supplier_id !== supplierId) {
          res.status(400).json({ error: 'Seed packet configuration supplier must match the purchase supplier.' });
          return;
        }
        if (enteredQtyAccepted !== packetCount || enteredQtyRejected !== 0 || enteredQtyDamaged !== 0) {
          res.status(400).json({ error: 'Packet-based seed purchases must be accepted in full; record damaged packets separately.' });
          return;
        }
        try {
          const totals = calculateSeedPacketPurchase(
            packetCount,
            Number(packetConfig.packet_weight_g),
            Number(packetConfig.seeds_per_packet),
            Number(packetConfig.purchase_price_per_packet)
          );
          packetWeightGrams = Number(packetConfig.packet_weight_g);
          seedsPerPacket = Number(packetConfig.seeds_per_packet);
          totalSeeds = totals.totalSeeds;
          packetPrice = Number(packetConfig.purchase_price_per_packet);
        } catch (error) {
          res.status(400).json({ error: error instanceof Error ? error.message : 'Seed packet configuration is invalid.' });
          return;
        }
        enteredQtyReceived = packetCount;
        enteredQtyOrdered = packetCount;
        enteredQtyAccepted = packetCount;
        enteredQtyRejected = 0;
        enteredQtyDamaged = 0;
        enteredUnit = 'Packet';
        unitFactor = packetWeightGrams;
        qtyReceived = Number((packetCount * packetWeightGrams).toFixed(8));
        qtyOrdered = qtyReceived;
        qtyAccepted = qtyReceived;
        qtyRejected = 0;
        qtyDamaged = 0;
        rate = packetPrice;
        packetBrand = toStr(packetConfig.brand);
        packetExpiry = toStr(packetConfig.default_expiry_date);
      } else {
        if (packetConfigurationId > 0) {
          res.status(400).json({ error: 'Packet configurations can only be used with seed products.' });
          return;
        }
        if (enteredQtyAccepted + enteredQtyRejected > enteredQtyReceived + 0.0001) {
          res.status(400).json({ error: 'Accepted + Rejected quantity cannot exceed Quantity Received.' });
          return;
        }
        try {
          unitFactor = await getUnitFactor(getDb(), nurseryId, enteredUnit, product.unit);
        } catch (error) {
          res.status(400).json({ error: error instanceof Error ? error.message : 'Invalid purchase unit conversion.' });
          return;
        }
        qtyReceived = convertUnitQuantity(enteredQtyReceived, unitFactor);
        qtyOrdered = convertUnitQuantity(enteredQtyOrdered, unitFactor);
        qtyAccepted = convertUnitQuantity(enteredQtyAccepted, unitFactor);
        qtyRejected = convertUnitQuantity(enteredQtyRejected, unitFactor);
        qtyDamaged = convertUnitQuantity(enteredQtyDamaged, unitFactor);
      }

      if (qtyReceived <= 0) {
        res.status(400).json({ error: 'Converted received quantity must be greater than zero.' });
        return;
      }
      if (enteredQtyAccepted + enteredQtyRejected > enteredQtyReceived + 0.0001) {
        res.status(400).json({ error: 'Accepted + Rejected quantity cannot exceed Quantity Received.' });
        return;
      }
      const lineTotal = Math.max(0, enteredQtyReceived * rate - itemDiscount);
      subtotal += lineTotal;
      normalizedItems.push({
        product_id: productId,
        plant_category: toStr(raw.plant_category),
        variety: toStr(raw.variety),
        plant_type: toStr(raw.plant_type),
        propagation_method: toStr(raw.propagation_method),
        plant_height: toStr(raw.plant_height),
        plant_age: toStr(raw.plant_age),
        pot_size: toStr(raw.pot_size),
        root_condition: toStr(raw.root_condition),
        quality_grade: toStr(raw.quality_grade),
        description: toStr(raw.description),
        qty_ordered: qtyOrdered,
        qty_received: qtyReceived,
        qty_accepted: qtyAccepted,
        qty_rejected: qtyRejected,
        qty_damaged: qtyDamaged,
        entered_qty_ordered: enteredQtyOrdered,
        entered_qty_received: enteredQtyReceived,
        entered_qty_accepted: enteredQtyAccepted,
        entered_qty_rejected: enteredQtyRejected,
        entered_qty_damaged: enteredQtyDamaged,
        entered_unit: enteredUnit,
        unit_factor: unitFactor,
        rate_per_unit: rate,
        discount: itemDiscount,
        item_total: lineTotal,
        lot_number: toStr(raw.lot_number),
        batch_number: toStr(raw.batch_number),
        brand: packetConfigurationId > 0 ? packetBrand : toStr(raw.brand),
        manufacturer: packetConfigurationId > 0 ? packetBrand : toStr(raw.manufacturer),
        mfg_date: toStr(raw.mfg_date),
        expiry_date: toStr(raw.expiry_date) || packetExpiry,
        storage_location: toStr(raw.storage_location),
        inspection_date: toStr(raw.inspection_date) || purchaseDate,
        quality_status: toStr(raw.quality_status) || (qtyRejected > 0 ? 'PARTIAL_ACCEPT' : 'PASSED'),
        rejection_reason: toStr(raw.rejection_reason),
        inspection_notes: toStr(raw.inspection_notes),
        selling_price: Math.max(0, toNum(raw.selling_price)),
        seed_packet_configuration_id: packetConfigurationId > 0 ? packetConfigurationId : null,
        seed_packet_count: packetCount,
        seed_total_count: totalSeeds,
        seed_packet_weight_g: packetWeightGrams,
        seed_seeds_per_packet: seedsPerPacket,
        seed_price_per_packet: packetPrice,
      });
    }

    const totalCharges = transportCharge + loadingCharge + unloadingCharge + packagingCharge + otherCharges;
    const totalAmount = Math.max(0, subtotal + totalCharges + taxAmount - globalDiscount);
    const paidAmount = Math.min(totalAmount, paidAmountInput);
    const pendingAmount = Math.max(0, Number((totalAmount - paidAmount).toFixed(2)));
    const status = pendingAmount === 0 ? 'PAID' : paidAmount > 0 ? 'PARTIAL' : 'CONFIRMED';

    try {
      const createdPurchase = await runInTransaction(async (db) => {
        const supplier = await db
          .prepare('SELECT id FROM suppliers WHERE id = ? AND nursery_id = ?')
          .get(supplierId, nurseryId);
        if (!supplier) throw new Error('Supplier not found for this nursery.');
        for (const item of normalizedItems) {
          const product = await db
            .prepare('SELECT id FROM products WHERE id = ? AND nursery_id = ?')
            .get(item.product_id, nurseryId);
          if (!product) throw new Error(`Product ID ${item.product_id} not found for this nursery.`);
          if (item.seed_packet_configuration_id) {
            const packetConfig = await db.prepare(
              `SELECT id FROM seed_packet_configurations
               WHERE id = ? AND product_id = ? AND supplier_id = ? AND nursery_id = ? AND is_active = 1`
            ).get(item.seed_packet_configuration_id, item.product_id, supplierId, nurseryId);
            if (!packetConfig) throw new Error('Seed packet configuration changed or no longer matches this purchase supplier.');
          }
        }

        const purchaseNumber = await nextCode(purchaseType === 'PLANT' ? 'PLP' : 'PUR', 'purchases', 'purchase_number', nurseryId);
        const pRes = await db
          .prepare(
            `INSERT INTO purchases (
              nursery_id, purchase_number, purchase_type, purchase_date, supplier_id,
              supplier_invoice_no, supplier_invoice_date, reference_no, transport_details,
              subtotal, transport_charge, loading_charge, unloading_charge, packaging_charge,
              other_charges, discount_amount, tax_amount, total_amount, paid_amount, pending_amount,
              status, rejection_loss_treatment, notes, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            nurseryId,
            purchaseNumber,
            purchaseType,
            purchaseDate,
            supplierId,
            toStr(body.supplier_invoice_no),
            toStr(body.supplier_invoice_date),
            toStr(body.reference_no),
            toStr(body.transport_details),
            subtotal,
            transportCharge,
            loadingCharge,
            unloadingCharge,
            packagingCharge,
            otherCharges,
            globalDiscount,
            taxAmount,
            totalAmount,
            paidAmount,
            pendingAmount,
            status,
            rejectionTreatment,
            toStr(body.notes),
            (req.user?.id || null)
          );
        const purchaseId = Number(pRes.lastInsertRowid);

        // Allocate additional charges - global discount + tax proportionally by item_total
        const netAdjustment = totalCharges + taxAmount - globalDiscount;
        for (const item of normalizedItems) {
          const prod = await db
            .prepare('SELECT id, unit, product_type, default_selling_rate FROM products WHERE id = ? AND nursery_id = ?')
            .get(item.product_id, nurseryId) as { id: number; unit: string; product_type: string; default_selling_rate: number } | undefined;
          if (!prod) {
            throw new Error(`Product ID ${item.product_id} not found`);
          }

          const share = subtotal > 0 ? item.item_total / subtotal : 1 / normalizedItems.length;
          const allocatedItemTotal = item.item_total + netAdjustment * share;
          const landedCost =
            item.qty_accepted > 0
              ? rejectionTreatment === 'ABSORB_COST'
                ? allocatedItemTotal / item.qty_accepted
                : (allocatedItemTotal / item.qty_received)
              : 0;

          const batchCode = item.batch_number || await nextCode('BAT', 'inventory_batches', 'batch_code', nurseryId);
          const sellingPrice = item.selling_price > 0 ? item.selling_price : prod.default_selling_rate;

          const batchRes = await db
            .prepare(
              `INSERT INTO inventory_batches (
                nursery_id, batch_code, product_id, source, purchase_id, supplier_id, batch_date,
                mfg_date, expiry_date, lot_number, brand, manufacturer, variety,
                plant_type, propagation_method, plant_height, plant_age, pot_size, quality_grade,
                initial_qty, available_qty, rejected_qty, damaged_qty, unit, unit_cost, selling_price,
                storage_location, status, notes
              ) VALUES (?, ?, ?, 'PURCHASED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              nurseryId,
              batchCode,
              item.product_id,
              purchaseId,
              supplierId,
              purchaseDate,
              item.mfg_date,
              item.expiry_date,
              item.lot_number,
              item.brand,
              item.manufacturer,
              item.variety,
              item.plant_type,
              item.propagation_method,
              item.plant_height,
              item.plant_age,
              item.pot_size,
              item.quality_grade,
              item.qty_accepted,
              item.qty_accepted,
              item.qty_rejected,
              item.qty_damaged,
              prod.unit,
              Number(landedCost.toFixed(4)),
              sellingPrice,
              item.storage_location,
              item.qty_accepted > 0 ? 'ACTIVE' : 'DEPLETED',
              item.inspection_notes
            );
          const batchId = Number(batchRes.lastInsertRowid);

          const purchaseItemRes = await db.prepare(
            `INSERT INTO purchase_items (
              nursery_id, purchase_id, product_id, plant_category, variety, plant_type, propagation_method,
              plant_height, plant_age, pot_size, root_condition, quality_grade, description,
              qty_ordered, qty_received, qty_accepted, qty_rejected, qty_damaged,
              entered_qty_ordered, entered_qty_received, entered_qty_accepted, entered_qty_rejected, entered_qty_damaged,
              entered_unit, unit_factor, seed_packet_configuration_id, seed_packet_count, seed_total_count, rate_per_unit,
              discount, item_total, landed_cost_per_unit, lot_number, batch_number, brand, manufacturer,
              mfg_date, expiry_date, storage_location, inspection_date, quality_status,
              rejection_reason, inspection_notes, inventory_batch_id
            ) VALUES (
              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
              ?, ?, ?, ?
            )`
          ).run(
            nurseryId,
            purchaseId,
            item.product_id,
            item.plant_category,
            item.variety,
            item.plant_type,
            item.propagation_method,
            item.plant_height,
            item.plant_age,
            item.pot_size,
            item.root_condition,
            item.quality_grade,
            item.description,
            item.qty_ordered,
            item.qty_received,
            item.qty_accepted,
            item.qty_rejected,
            item.qty_damaged,
            item.entered_qty_ordered,
            item.entered_qty_received,
            item.entered_qty_accepted,
            item.entered_qty_rejected,
            item.entered_qty_damaged,
            item.entered_unit,
            item.unit_factor,
            item.seed_packet_configuration_id,
            item.seed_packet_count,
            item.seed_total_count,
            item.rate_per_unit,
            item.discount,
            item.item_total,
            Number(landedCost.toFixed(4)),
            item.lot_number,
            batchCode,
            item.brand,
            item.manufacturer,
            item.mfg_date,
            item.expiry_date,
            item.storage_location,
            item.inspection_date,
            item.quality_status,
            item.rejection_reason,
            item.inspection_notes,
            batchId
          );
          if (item.seed_packet_configuration_id && item.qty_accepted > 0) {
            const packetLotRes = await db.prepare(
              `INSERT INTO seed_packet_lots
                (nursery_id, configuration_id, inventory_batch_id, purchase_item_id,
                 packets_purchased, packet_weight_g, seeds_per_packet, purchase_price_per_packet)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
            ).run(
              nurseryId,
              item.seed_packet_configuration_id,
              batchId,
              Number(purchaseItemRes.lastInsertRowid),
              item.seed_packet_count,
              item.seed_packet_weight_g,
              item.seed_seeds_per_packet,
              item.seed_price_per_packet
            );
            await db.prepare(
              `INSERT INTO seed_packet_transactions
                (nursery_id, seed_packet_lot_id, transaction_type, seed_count, weight_g,
                 reference_type, reference_id, notes, created_by)
               VALUES (?, ?, 'PURCHASE', ?, ?, 'purchase', ?, ?, ?)`
            ).run(
              nurseryId,
              Number(packetLotRes.lastInsertRowid),
              item.seed_total_count,
              item.qty_accepted,
              purchaseId,
              `Received ${item.seed_packet_count} seed packets for purchase ${purchaseNumber}.`,
              req.user!.id
            );
          }

          if (item.qty_accepted > 0) {
            const txCode = await nextCode('TX', 'stock_transactions', 'tx_code', nurseryId);
            await db.prepare(
              `INSERT INTO stock_transactions (nursery_id, tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes)
               VALUES (?, ?, ?, ?, ?, 'PURCHASED', 'PURCHASE_IN', ?, ?, ?, 'purchase', ?, ?, ?)`
            ).run(
              nurseryId,
              txCode,
              purchaseDate,
              item.product_id,
              batchId,
              item.qty_accepted,
              prod.unit,
              Number(landedCost.toFixed(4)),
              purchaseId,
              (req.user?.id || null),
              `Purchase ${purchaseNumber} (Accepted ${item.qty_accepted}/${item.qty_received})`
            );
          }
        }

        if (paidAmount > 0) {
          const payNo = await nextCode('PPAY', 'purchase_payments', 'payment_number', nurseryId);
          await db.prepare(
            `INSERT INTO purchase_payments (nursery_id, payment_number, purchase_id, supplier_id, payment_date, amount, payment_mode, reference_no, notes, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            nurseryId,
            payNo,
            purchaseId,
            supplierId,
            toStr(body.payment_date) || purchaseDate,
            paidAmount,
            paymentMode,
            toStr(body.payment_reference),
            toStr(body.payment_notes),
            (req.user?.id || null)
          );
        }

        await logAudit((req.user?.id || null), 'CREATE', 'purchase', purchaseId, `Created ${purchaseType} purchase ${purchaseNumber} for ₹${totalAmount.toFixed(2)}`);
        return { id: purchaseId, purchase_number: purchaseNumber, total_amount: totalAmount };
      });

      res.status(201).json({ purchase: createdPurchase });
    } catch (err) {
      sendTransactionError(res, err, 'Failed to create purchase.');
    }
  });

  app.post('/api/purchases/:id/payments', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const purchaseId = toNum(req.params.id);
    const nurseryId = getNurseryId(req);
    const amount = toNum(req.body?.amount);
    const paymentDate = toStr(req.body?.payment_date) || todayISO();
    const paymentMode = toStr(req.body?.payment_mode) || 'Cash';
    const referenceNo = toStr(req.body?.reference_no);
    const notes = toStr(req.body?.notes);
    const idempotencyKey = toStr(req.body?.idempotency_key);
    if (!Number.isInteger(purchaseId) || purchaseId <= 0 || !Number.isFinite(amount) || amount <= 0 ||
      !isValidIdempotencyKey(idempotencyKey)) {
      res.status(400).json({ error: 'Provide a valid purchase, positive payment amount, and idempotency key.' });
      return;
    }

    try {
      const updated = await runInTransaction(async (db) => {
        const purchase = await db.prepare('SELECT * FROM purchases WHERE id = ? AND nursery_id = ? FOR UPDATE').get(purchaseId, nurseryId) as
          | { id: number; supplier_id: number; total_amount: number; paid_amount: number; pending_amount: number; status: string; purchase_number: string }
          | undefined;
        if (!purchase) throw new Error('Purchase not found.');
        const existing = await db.prepare(
          `SELECT payment_number, purchase_id, payment_date, amount, payment_mode, reference_no
           FROM purchase_payments WHERE nursery_id = ? AND idempotency_key = ? FOR UPDATE`
        ).get<{
          payment_number: string;
          purchase_id: number;
          payment_date: string;
          amount: number;
          payment_mode: string;
          reference_no: string;
        }>(nurseryId, idempotencyKey);
        if (existing) {
          if (Number(existing.purchase_id) !== purchaseId || Number(existing.amount) !== amount ||
            existing.payment_date !== paymentDate || existing.payment_mode !== paymentMode ||
            existing.reference_no !== referenceNo) {
            throw new Error('This idempotency key was already used for a different payment.');
          }
          return {
            payment_number: existing.payment_number,
            paid_amount: purchase.paid_amount,
            pending_amount: purchase.pending_amount,
            status: purchase.status,
            duplicate: true,
          };
        }
        if (purchase.status === 'CANCELLED') throw new Error('Cannot pay a cancelled purchase.');
        if (amount > purchase.pending_amount) throw new Error('Payment exceeds pending balance.');

        const payNo = await nextCode('PPAY', 'purchase_payments', 'payment_number', nurseryId);
        await db.prepare(
          `INSERT INTO purchase_payments
            (nursery_id, payment_number, purchase_id, supplier_id, payment_date, amount, payment_mode,
             idempotency_key, reference_no, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(nurseryId, payNo, purchaseId, purchase.supplier_id, paymentDate, amount, paymentMode,
          idempotencyKey, referenceNo, notes, (req.user?.id || null));

        const newPaid = Number((purchase.paid_amount + amount).toFixed(2));
        const newPending = Math.max(0, Number((purchase.total_amount - newPaid).toFixed(2)));
        const newStatus = newPending === 0 ? 'PAID' : 'PARTIAL';
        await db.prepare('UPDATE purchases SET paid_amount = ?, pending_amount = ?, status = ? WHERE id = ? AND nursery_id = ?').run(
          newPaid,
          newPending,
          newStatus,
          purchaseId,
          nurseryId
        );
        await logAudit((req.user?.id || null), 'PAYMENT', 'purchase', purchaseId, `Recorded supplier payment ${payNo} of ₹${amount}`);
        return { payment_number: payNo, paid_amount: newPaid, pending_amount: newPending, status: newStatus, duplicate: false };
      });
      res.status(updated.duplicate ? 200 : 201).json(updated);
    } catch (err) {
      sendTransactionError(res, err, 'Failed to record payment.');
    }
  });

  app.get('/api/purchase-returns', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const nurseryId = getNurseryId(req);
    const rows = await getDb()
      .prepare(
        `SELECT pr.*, s.name AS supplier_name, p.name AS product_name, pur.purchase_number, ib.batch_code
         FROM purchase_returns pr
         JOIN suppliers s ON s.id = pr.supplier_id AND s.nursery_id = pr.nursery_id
         JOIN products p ON p.id = pr.product_id AND p.nursery_id = pr.nursery_id
         JOIN purchases pur ON pur.id = pr.purchase_id AND pur.nursery_id = pr.nursery_id
         JOIN inventory_batches ib ON ib.id = pr.inventory_batch_id AND ib.nursery_id = pr.nursery_id
         WHERE pr.nursery_id = ?
         ORDER BY pr.return_date DESC, pr.id DESC`
      )
      .all(nurseryId);
    res.json({ returns: rows });
  });

  app.post('/api/purchase-returns', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const nurseryId = getNurseryId(req);
    const purchaseId = toNum(req.body?.purchase_id);
    const batchId = toNum(req.body?.inventory_batch_id);
    const quantity = toNum(req.body?.quantity);
    const reason = toStr(req.body?.reason);
    const returnDate = toStr(req.body?.return_date) || todayISO();
    const notes = toStr(req.body?.notes);
    if (!purchaseId || !batchId || quantity <= 0 || !reason) {
      res.status(400).json({ error: 'Purchase, inventory batch, positive quantity, and reason are required.' });
      return;
    }

    try {
      const ret = await runInTransaction(async (db) => {
        const purchase = await db.prepare('SELECT * FROM purchases WHERE id = ? AND nursery_id = ?').get(purchaseId, nurseryId) as
          | { id: number; supplier_id: number; total_amount: number; paid_amount: number; pending_amount: number; status: string }
          | undefined;
        const batch = await db.prepare('SELECT * FROM inventory_batches WHERE id = ? AND nursery_id = ? AND purchase_id = ?').get(batchId, nurseryId, purchaseId) as
          | { id: number; product_id: number; available_qty: number; unit: string; unit_cost: number; source: string }
          | undefined;
        if (!purchase || !batch) throw new Error('Purchase or inventory batch not found.');
        if (quantity > batch.available_qty) throw new Error('Return quantity exceeds available batch stock.');

        const totalReturn = Number((quantity * batch.unit_cost).toFixed(2));
        const returnNumber = await nextCode('PRET', 'purchase_returns', 'return_number', nurseryId);
        const rRes = await db
          .prepare(
            `INSERT INTO purchase_returns (nursery_id, return_number, purchase_id, supplier_id, product_id, inventory_batch_id, return_date, quantity, unit_cost, total_amount, reason, notes, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(nurseryId, returnNumber, purchaseId, purchase.supplier_id, batch.product_id, batchId, returnDate, quantity, batch.unit_cost, totalReturn, reason, notes, (req.user?.id || null));

        const newAvail = Number((batch.available_qty - quantity).toFixed(4));
        await db.prepare(`UPDATE inventory_batches SET available_qty = ?, status = ? WHERE id = ? AND nursery_id = ?`).run(
          newAvail,
          newAvail <= 0 ? 'DEPLETED' : 'ACTIVE',
          batchId,
          nurseryId
        );

        const txCode = await nextCode('TX', 'stock_transactions', 'tx_code', nurseryId);
        await db.prepare(
          `INSERT INTO stock_transactions (nursery_id, tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes)
           VALUES (?, ?, ?, ?, ?, ?, 'PURCHASE_RETURN_OUT', ?, ?, ?, 'purchase_return', ?, ?, ?)`
        ).run(nurseryId, txCode, returnDate, batch.product_id, batchId, batch.source, -quantity, batch.unit, batch.unit_cost, Number(rRes.lastInsertRowid), (req.user?.id || null), `Return ${returnNumber}: ${reason}`);

        const newTotal = Math.max(0, Number((purchase.total_amount - totalReturn).toFixed(2)));
        const newPending = Math.max(0, Number((newTotal - purchase.paid_amount).toFixed(2)));
        const newStatus = newPending === 0 ? 'PAID' : purchase.paid_amount > 0 ? 'PARTIAL' : 'CONFIRMED';
        await db.prepare('UPDATE purchases SET total_amount = ?, pending_amount = ?, status = ? WHERE id = ? AND nursery_id = ?').run(
          newTotal,
          newPending,
          newStatus,
          purchaseId,
          nurseryId
        );

        await logAudit((req.user?.id || null), 'RETURN', 'purchase_return', Number(rRes.lastInsertRowid), `Purchase return ${returnNumber} for qty ${quantity}`);
        return { return_number: returnNumber, total_amount: totalReturn };
      });
      res.status(201).json(ret);
    } catch (err) {
      sendTransactionError(res, err, 'Purchase return failed.');
    }
  });

  // ---------------- STOCK & INVENTORY BATCHES ----------------
  app.get('/api/stock/batches', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const productId = toNum(req.query.product_id);
    const productType = toStr(req.query.product_type);
    const source = toStr(req.query.source);
    const search = toStr(req.query.search).toLowerCase();
    const filter = toStr(req.query.filter); // 'low' | 'expiring' | 'all'
    const includeDepleted = req.query.include_depleted === '1';
    const nurseryId = getNurseryId(req);

    let sql = `
      SELECT ib.*, p.name AS product_name, p.name_mr AS product_name_mr, p.product_code, p.product_type, p.min_stock_level, p.is_reusable,
        spl.id AS seed_packet_lot_id, spl.packet_weight_g AS seed_packet_weight_g,
        spl.seeds_per_packet, spl.packets_purchased, spl.purchase_price_per_packet AS seed_purchase_price_per_packet,
        spc.crop_name AS seed_crop_name, spc.brand AS seed_brand,
        c.name AS category_name, c.name_mr AS category_name_mr, s.name AS supplier_name
      FROM inventory_batches ib
      JOIN products p ON p.id = ib.product_id AND p.nursery_id = ib.nursery_id
      JOIN categories c ON c.id = p.category_id AND c.nursery_id = p.nursery_id
      LEFT JOIN suppliers s ON s.id = ib.supplier_id AND s.nursery_id = ib.nursery_id
      LEFT JOIN seed_packet_lots spl ON spl.inventory_batch_id = ib.id AND spl.nursery_id = ib.nursery_id
      LEFT JOIN seed_packet_configurations spc ON spc.id = spl.configuration_id AND spc.nursery_id = spl.nursery_id
      WHERE ib.nursery_id = ? AND ib.status != 'CANCELLED'
    `;
    const params: (string | number)[] = [nurseryId];
    if (!includeDepleted) {
      sql += " AND (ib.available_qty > 0 OR ib.in_use_qty > 0)";
    }
    if (productId > 0) {
      sql += ' AND ib.product_id = ?';
      params.push(productId);
    }
    if (productType) {
      sql += ' AND p.product_type = ?';
      params.push(productType);
    }
    if (source) {
      sql += ' AND ib.source = ?';
      params.push(source);
    }
    if (search) {
      sql += ' AND (lower(p.name) LIKE ? OR lower(p.name_mr) LIKE ? OR lower(ib.batch_code) LIKE ? OR lower(ib.variety) LIKE ? OR lower(ib.lot_number) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (filter === 'low') {
      sql += ' AND ib.available_qty <= p.min_stock_level';
    } else if (filter === 'expiring') {
      const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
      sql += " AND ib.expiry_date != '' AND ib.expiry_date <= ?";
      params.push(soon);
    }
    sql += ' ORDER BY ib.batch_date ASC, ib.id ASC';
    res.json({ batches: await getDb().prepare(sql).all(...params) });
  });

  app.get('/api/stock/transactions', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const productId = toNum(req.query.product_id);
    const txType = toStr(req.query.tx_type);
    const search = toStr(req.query.search).toLowerCase();
    const nurseryId = getNurseryId(req);
    let sql = `
      SELECT st.*, p.name AS product_name, p.name_mr AS product_name_mr, ib.batch_code, u.name AS user_name
      FROM stock_transactions st
      JOIN products p ON p.id = st.product_id AND p.nursery_id = st.nursery_id
      JOIN inventory_batches ib ON ib.id = st.inventory_batch_id AND ib.nursery_id = st.nursery_id
      LEFT JOIN users u ON u.id = st.user_id
      WHERE st.nursery_id = ?
    `;
    const params: (string | number)[] = [nurseryId];
    if (productId > 0) {
      sql += ' AND st.product_id = ?';
      params.push(productId);
    }
    if (txType) {
      sql += ' AND st.tx_type = ?';
      params.push(txType);
    }
    if (search) {
      sql += ' AND (lower(p.name) LIKE ? OR lower(ib.batch_code) LIKE ? OR lower(st.tx_code) LIKE ? OR lower(st.notes) LIKE ?)';
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    sql += ' ORDER BY st.tx_date DESC, st.id DESC LIMIT 300';
    res.json({ transactions: await getDb().prepare(sql).all(...params) });
  });

  app.get('/api/stock/adjustments', requireTenantAuth, async (req: AuthenticatedRequest, res) => {
    const nurseryId = getNurseryId(req);
    const rows = await getDb()
      .prepare(
        `SELECT sa.*, p.name AS product_name, ib.batch_code, u.name AS user_name
         FROM stock_adjustments sa
         JOIN products p ON p.id = sa.product_id AND p.nursery_id = sa.nursery_id
         JOIN inventory_batches ib ON ib.id = sa.inventory_batch_id AND ib.nursery_id = sa.nursery_id
         LEFT JOIN users u ON u.id = sa.user_id
         WHERE sa.nursery_id = ?
         ORDER BY sa.adjustment_date DESC, sa.id DESC LIMIT 200`
      )
      .all(nurseryId);
    res.json({ adjustments: rows });
  });

  app.post('/api/stock/adjustments', requireNurseryManager, async (req: AuthenticatedRequest, res: Response) => {
    const nurseryId = getNurseryId(req);
    const batchId = toNum(req.body?.inventory_batch_id);
    const adjType = toStr(req.body?.adjustment_type); // ADD | REDUCE | DAMAGE | WASTAGE | TRAY_RETURN | TRAY_LOST
    const quantity = toNum(req.body?.quantity);
    const reason = toStr(req.body?.reason);
    const notes = toStr(req.body?.notes);
    const adjDate = toStr(req.body?.adjustment_date) || todayISO();

    if (!batchId || !adjType || quantity <= 0 || !reason) {
      res.status(400).json({ error: 'Batch, adjustment type, positive quantity, and reason are required.' });
      return;
    }

    try {
      const result = await runInTransaction(async (db) => {
        const batch = await db.prepare('SELECT * FROM inventory_batches WHERE id = ? AND nursery_id = ? FOR UPDATE').get(batchId, nurseryId) as
          | { id: number; product_id: number; available_qty: number; in_use_qty: number; damaged_qty: number; lost_qty: number; unit: string; unit_cost: number; source: string }
          | undefined;
        if (!batch) throw new Error('Inventory batch not found.');

        let newAvail = batch.available_qty;
        let newInUse = batch.in_use_qty;
        let newDamaged = batch.damaged_qty;
        let newLost = batch.lost_qty;
        let txType = 'MANUAL_ADJUSTMENT';
        let txQty = quantity;

        if (adjType === 'ADD') {
          newAvail += quantity;
        } else if (adjType === 'REDUCE') {
          if (quantity > batch.available_qty) throw new Error('Adjustment exceeds available stock.');
          newAvail -= quantity;
          txQty = -quantity;
        } else if (adjType === 'DAMAGE' || adjType === 'WASTAGE') {
          if (quantity > batch.available_qty) throw new Error('Damage/wastage exceeds available stock.');
          newAvail -= quantity;
          newDamaged += quantity;
          txType = 'DAMAGE_WASTAGE';
          txQty = -quantity;
        } else if (adjType === 'TRAY_RETURN') {
          if (quantity > batch.in_use_qty) throw new Error('Returned tray quantity exceeds in-use trays.');
          newInUse -= quantity;
          newAvail += quantity;
          txType = 'REUSABLE_TRAY_RETURN';
        } else if (adjType === 'TRAY_LOST') {
          if (quantity > batch.in_use_qty + batch.available_qty) throw new Error('Lost quantity exceeds tray stock.');
          const fromInUse = Math.min(batch.in_use_qty, quantity);
          newInUse -= fromInUse;
          newAvail -= quantity - fromInUse;
          newLost += quantity;
          txType = 'DAMAGE_WASTAGE';
          txQty = -quantity;
        } else {
          throw new Error('Invalid adjustment type.');
        }

        const adjCode = await nextCode('ADJ', 'stock_adjustments', 'adjustment_code', nurseryId);
        const aRes = await db
          .prepare(
            `INSERT INTO stock_adjustments (nursery_id, adjustment_code, adjustment_date, product_id, inventory_batch_id, adjustment_type, quantity, reason, notes, user_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(nurseryId, adjCode, adjDate, batch.product_id, batchId, adjType, quantity, reason, notes, (req.user?.id || null));

        await db.prepare(
          `UPDATE inventory_batches SET available_qty = ?, in_use_qty = ?, damaged_qty = ?, lost_qty = ?, status = ? WHERE id = ? AND nursery_id = ?`
        ).run(
          Number(newAvail.toFixed(4)),
          Number(newInUse.toFixed(4)),
          Number(newDamaged.toFixed(4)),
          Number(newLost.toFixed(4)),
          newAvail <= 0 && newInUse <= 0 ? 'DEPLETED' : 'ACTIVE',
          batchId,
          nurseryId
        );

        const txCode = await nextCode('TX', 'stock_transactions', 'tx_code', nurseryId);
        await db.prepare(
          `INSERT INTO stock_transactions (nursery_id, tx_code, tx_date, product_id, inventory_batch_id, source, tx_type, quantity, unit, unit_cost, reference_type, reference_id, user_id, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'stock_adjustment', ?, ?, ?)`
        ).run(nurseryId, txCode, adjDate, batch.product_id, batchId, batch.source, txType, txQty, batch.unit, batch.unit_cost, Number(aRes.lastInsertRowid), (req.user?.id || null), `${adjType}: ${reason}`);

        await logAudit((req.user?.id || null), 'ADJUST', 'stock_adjustment', Number(aRes.lastInsertRowid), `Stock adjustment ${adjCode} (${adjType} ${quantity})`);
        return { adjustment_code: adjCode, available_qty: newAvail, in_use_qty: newInUse };
      });
      res.status(201).json(result);
    } catch (err) {
      sendTransactionError(res, err, 'Stock adjustment failed.');
    }
  });
}
