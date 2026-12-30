import React, { useEffect, useRef, useState } from 'react';
import { Search, Plus, Download, PackageCheck, RefreshCw, Trash2 } from 'lucide-react';
import { ApiError, apiFetch, createIdempotencyKey, exportToCsv, formatDate, formatINR, formatNumber, todayISO } from '../lib/api.ts';
import { getProductTypeLabel, getStatusLabel, tr, type Lang } from '../i18n/translations.ts';
import { clearSafeFormDraft, loadSafeFormDraft, saveSafeFormDraft } from '../lib/formDrafts.ts';
import { UnitsManagementPage } from './UnitsManagementPage.tsx';

export interface Category {
  id: number;
  name: string;
  name_mr: string;
  product_type: string;
}

export interface Product {
  id: number;
  product_code: string;
  name: string;
  name_mr: string;
  category_id: number;
  category_name: string;
  category_name_mr: string;
  subcategory: string;
  product_type: string;
  unit: string;
  variety: string;
  description: string;
  min_stock_level: number;
  default_purchase_rate: number;
  default_selling_rate: number;
  is_reusable: number;
  is_active: number;
  total_available: number;
  purchased_available: number;
  produced_available: number;
  total_in_use: number;
}

export interface InventoryBatch {
  id: number;
  batch_code: string;
  product_id: number;
  product_name: string;
  product_name_mr: string;
  product_code: string;
  product_type: string;
  category_name: string;
  source: string;
  supplier_name: string | null;
  batch_date: string;
  expiry_date: string;
  lot_number: string;
  variety: string;
  plant_type: string;
  propagation_method: string;
  plant_height: string;
  pot_size: string;
  quality_grade: string;
  initial_qty: number;
  available_qty: number;
  in_use_qty: number;
  damaged_qty: number;
  lost_qty: number;
  rejected_qty: number;
  unit: string;
  unit_cost: number;
  selling_price: number;
  storage_location: string;
  min_stock_level: number;
  is_reusable: number;
  status: string;
  seed_packet_lot_id?: number | null;
  seed_packet_weight_g?: number | null;
  seeds_per_packet?: number | null;
  packets_purchased?: number | null;
  seed_purchase_price_per_packet?: number | null;
  seed_crop_name?: string | null;
  seed_brand?: string | null;
}

interface ProductForm {
  name: string;
  name_mr: string;
  product_type: string;
  category_id: number;
  subcategory: string;
  unit: string;
  variety: string;
  min_stock_level: number;
  default_purchase_rate: number;
  default_selling_rate: number;
  is_reusable: boolean;
  description: string;
}

const PRODUCT_DRAFT_FIELDS = [
  'name',
  'name_mr',
  'product_type',
  'category_id',
  'subcategory',
  'unit',
  'variety',
  'min_stock_level',
  'default_purchase_rate',
  'default_selling_rate',
  'is_reusable',
  'description',
] as const satisfies readonly (keyof ProductForm)[];

interface StockTransaction {
  id: number;
  tx_code: string;
  tx_date: string;
  product_name: string;
  product_name_mr: string;
  batch_code: string;
  source: string;
  tx_type: string;
  quantity: number;
  unit: string;
  unit_cost: number;
  user_name: string | null;
  notes: string;
}

const PRODUCT_TYPES = [
  'SEEDS',
  'SEEDLINGS',
  'READY_PLANTS',
  'GROWING_MATERIALS',
  'FERTILIZERS',
  'CHEMICALS',
  'TRAYS_CONTAINERS',
  'OTHER_MATERIALS',
];

export const StockAndProductsPage: React.FC<{
  lang: Lang;
  userId: number;
  nurseryId: number | null;
  subView: string;
  onSubViewChange: (sub: string) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ lang, userId, nurseryId, subView, onSubViewChange, notify }) => {
  const [batches, setBatches] = useState<InventoryBatch[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [transactions, setTransactions] = useState<StockTransaction[]>([]);
  const [loading, setLoading] = useState(false);

  const [search, setSearch] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [txTypeFilter, setTxTypeFilter] = useState('');

  // Product Form Modal
  const [showProdModal, setShowProdModal] = useState(false);
  const [editingProd, setEditingProd] = useState<Product | null>(null);
  const [prodForm, setProdForm] = useState<ProductForm>({
    name: '',
    name_mr: '',
    product_type: 'READY_PLANTS',
    category_id: 0,
    subcategory: '',
    unit: 'Piece',
    variety: '',
    min_stock_level: 20,
    default_purchase_rate: 0,
    default_selling_rate: 0,
    is_reusable: false,
    description: '',
  });
  const productDraftKey = nurseryId && nurseryId > 0
    ? `my-nursery:product-create:v1:${userId}:${nurseryId}`
    : null;
  const productDraftSubmissionKey = useRef<string | null>(null);
  const submittedProductForm = useRef<string | null>(null);
  const productSaveInFlight = useRef(false);
  const [savingProduct, setSavingProduct] = useState(false);

  useEffect(() => {
    if (!productDraftKey) return;
    const draft = loadSafeFormDraft<ProductForm>(productDraftKey, PRODUCT_DRAFT_FIELDS);
    if (!draft) return;
    setEditingProd(null);
    productDraftSubmissionKey.current = draft.idempotencyKey;
    setProdForm((current) => ({ ...current, ...draft.values }));
    setShowProdModal(true);
    notify('success', lang === 'mr' ? 'न जतन केलेला उत्पादन मसुदा पुनर्संचयित केला.' : 'Restored your unsaved product draft.');
  }, [productDraftKey]);

  useEffect(() => {
    if (!productDraftKey || !showProdModal || editingProd) return;
    const currentForm = JSON.stringify(prodForm);
    if (submittedProductForm.current && submittedProductForm.current !== currentForm) {
      productDraftSubmissionKey.current = createIdempotencyKey();
      submittedProductForm.current = null;
    }
    if (!productDraftSubmissionKey.current) {
      productDraftSubmissionKey.current = createIdempotencyKey();
    }
    saveSafeFormDraft(productDraftKey, prodForm, PRODUCT_DRAFT_FIELDS, productDraftSubmissionKey.current);
  }, [productDraftKey, showProdModal, editingProd, prodForm]);

  // Category Form Modal
  const [showCatModal, setShowCatModal] = useState(false);
  const [catForm, setCatForm] = useState({ name: '', name_mr: '', product_type: 'READY_PLANTS' });

  // Stock Adjustment Form
  const [adjForm, setAdjForm] = useState({
    inventory_batch_id: 0,
    adjustment_type: 'DAMAGE',
    quantity: 1,
    adjustment_date: todayISO(),
    reason: '',
    notes: '',
  });

  const subTypeMap: Record<string, string> = {
    seeds: 'SEEDS',
    growing_materials: 'GROWING_MATERIALS',
    trays: 'TRAYS_CONTAINERS',
    other_materials: 'OTHER_MATERIALS',
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const [catRes, prodRes] = await Promise.all([
        apiFetch<{ categories: Category[] }>('/api/categories'),
        apiFetch<{ products: Product[] }>(`/api/products?search=${encodeURIComponent(search)}`),
      ]);
      setCategories(catRes.categories);
      setProducts(prodRes.products);

      if (subView === 'transactions') {
        const qs = new URLSearchParams();
        if (search) qs.set('search', search);
        if (txTypeFilter) qs.set('tx_type', txTypeFilter);
        const txRes = await apiFetch<{ transactions: StockTransaction[] }>(`/api/stock/transactions?${qs}`);
        setTransactions(txRes.transactions);
      } else if (subView !== 'products') {
        const qs = new URLSearchParams();
        if (search) qs.set('search', search);
        if (sourceFilter) qs.set('source', sourceFilter);
        if (subView === 'low_stock') qs.set('filter', 'low');
        else if (subView === 'expiring_stock') qs.set('filter', 'expiring');
        else if (subTypeMap[subView]) qs.set('product_type', subTypeMap[subView]);
        if (subView === 'adjustments') qs.set('include_depleted', '0');

        const bRes = await apiFetch<{ batches: InventoryBatch[] }>(`/api/stock/batches?${qs}`);
        let list = bRes.batches;
        if (subView === 'plants') {
          list = list.filter((b) => b.product_type === 'READY_PLANTS' || b.product_type === 'SEEDLINGS');
        } else if (subView === 'fertilizers') {
          list = list.filter((b) => b.product_type === 'FERTILIZERS' || b.product_type === 'CHEMICALS');
        }
        setBatches(list);
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load stock data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [subView, sourceFilter, txTypeFilter]);

  const openNewProduct = () => {
    const defType = subTypeMap[subView] || 'READY_PLANTS';
    const matchingCats = categories.filter((c) => c.product_type === defType);
    setEditingProd(null);
    setProdForm({
      name: '',
      name_mr: '',
      product_type: defType,
      category_id: matchingCats[0]?.id ?? categories[0]?.id ?? 0,
      subcategory: '',
      unit: defType === 'SEEDS' ? 'Gram' : defType === 'GROWING_MATERIALS' ? 'Kg' : 'Piece',
      variety: '',
      min_stock_level: 20,
      default_purchase_rate: 0,
      default_selling_rate: 0,
      is_reusable: false,
      description: '',
    });
    setShowProdModal(true);
  };

  const openEditProduct = (p: Product) => {
    setEditingProd(p);
    setProdForm({
      name: p.name,
      name_mr: p.name_mr,
      product_type: p.product_type,
      category_id: p.category_id,
      subcategory: p.subcategory,
      unit: p.unit,
      variety: p.variety,
      min_stock_level: p.min_stock_level,
      default_purchase_rate: p.default_purchase_rate,
      default_selling_rate: p.default_selling_rate,
      is_reusable: p.is_reusable === 1,
      description: p.description,
    });
    setShowProdModal(true);
  };

  const saveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (productSaveInFlight.current) return;
    productSaveInFlight.current = true;
    setSavingProduct(true);
    try {
      if (editingProd) {
        await apiFetch(`/api/products/${editingProd.id}`, { method: 'PUT', body: JSON.stringify(prodForm) });
        notify('success', lang === 'mr' ? 'उत्पादन अद्ययावत केले.' : 'Product updated.');
      } else {
        const idempotencyKey = productDraftSubmissionKey.current ?? createIdempotencyKey();
        productDraftSubmissionKey.current = idempotencyKey;
        submittedProductForm.current = JSON.stringify(prodForm);
        if (productDraftKey) {
          saveSafeFormDraft(productDraftKey, prodForm, PRODUCT_DRAFT_FIELDS, idempotencyKey);
        }
        await apiFetch('/api/products', {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify(prodForm),
        });
        if (productDraftKey) clearSafeFormDraft(productDraftKey);
        productDraftSubmissionKey.current = null;
        submittedProductForm.current = null;
        notify('success', lang === 'mr' ? 'नवीन उत्पादन जतन केले.' : 'Product saved.');
      }
      setShowProdModal(false);
      void loadData();
    } catch (err) {
      if (editingProd && err instanceof ApiError && err.queuedMutationId) {
        const category = categories.find((item) => item.id === prodForm.category_id);
        setProducts((current) => current.map((product) => product.id === editingProd.id
          ? {
              ...product,
              ...prodForm,
              category_name: category?.name ?? product.category_name,
              category_name_mr: category?.name_mr ?? product.category_name_mr,
              is_reusable: prodForm.is_reusable ? 1 : 0,
            }
          : product));
        setShowProdModal(false);
        notify('success', err.message);
        return;
      }
      notify('error', err instanceof Error ? err.message : 'Save failed');
    } finally {
      productSaveInFlight.current = false;
      setSavingProduct(false);
    }
  };

  const deactivateProduct = async (product: Product) => {
    const confirmed = window.confirm(
      lang === 'mr'
        ? `${product.name} बंद करायचे? जुने व्यवहार आणि साठा इतिहास जतन राहील.`
        : `Deactivate ${product.name}? Existing transactions and stock history will be preserved.`
    );
    if (!confirmed) return;
    try {
      await apiFetch(`/api/products/${product.id}`, { method: 'DELETE' });
      notify('success', lang === 'mr' ? 'उत्पादन बंद केले.' : 'Product deactivated.');
      await loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Could not deactivate product.');
    }
  };

  const saveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/categories', { method: 'POST', body: JSON.stringify(catForm) });
      notify('success', lang === 'mr' ? 'नवीन वर्ग तयार केला.' : 'Category created.');
      setShowCatModal(false);
      loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create category');
    }
  };

  const loadStandardCatalog = async () => {
    try {
      const res = await apiFetch<{ inserted: number }>('/api/products/load-catalog', { method: 'POST' });
      notify(
        'success',
        lang === 'mr'
          ? `नर्सरी मास्टर यादीतील ${res.inserted} उत्पादने जोडली.`
          : `Added ${res.inserted} standard Indian nursery master products (0 stock).`
      );
      loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load catalog');
    }
  };

  const submitAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ adjustment_code: string }>('/api/stock/adjustments', {
        method: 'POST',
        body: JSON.stringify(adjForm),
      });
      notify('success', `${lang === 'mr' ? 'साठा दुरुस्ती जतन:' : 'Adjustment recorded:'} ${res.adjustment_code}`);
      setAdjForm({ ...adjForm, quantity: 1, reason: '', notes: '' });
      loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Adjustment failed');
    }
  };

  const tabs: Array<[string, string]> = [
    ['all_stock', tr('navAllStock', lang)],
    ['plants', tr('navPlants', lang)],
    ['seeds', tr('navSeeds', lang)],
    ['growing_materials', tr('navGrowingMaterials', lang)],
    ['fertilizers', tr('navFertilizersChemicals', lang)],
    ['trays', tr('navTraysContainers', lang)],
    ['other_materials', tr('navOtherMaterials', lang)],
    ['transactions', tr('navStockTransactions', lang)],
    ['adjustments', tr('navStockAdjustment', lang)],
    ['low_stock', tr('navLowStock', lang)],
    ['expiring_stock', tr('navExpiringStock', lang)],
    ['products', tr('navProductMaster', lang)],
    ['units', tr('navUnits', lang)],
  ];

  const handleExport = () => {
    if (subView === 'products') {
      exportToCsv(
        'products-master.csv',
        ['Code', 'Product', 'Category', 'Type', 'Unit', 'Purchased Stock', 'Produced Stock', 'Total Available'],
        products.map((p) => [
          p.product_code,
          p.name,
          p.category_name,
          p.product_type,
          p.unit,
          p.purchased_available,
          p.produced_available,
          p.total_available,
        ])
      );
    } else if (subView === 'transactions') {
      exportToCsv(
        'stock-ledger.csv',
        ['Tx Code', 'Date', 'Product', 'Batch', 'Source', 'Type', 'Qty', 'Unit', 'Unit Cost', 'Notes'],
        transactions.map((t) => [t.tx_code, t.tx_date, t.product_name, t.batch_code, t.source, t.tx_type, t.quantity, t.unit, t.unit_cost, t.notes])
      );
    } else {
      exportToCsv(
        'stock-batches.csv',
        ['Batch', 'Product', 'Variety', 'Source', 'Batch Date', 'Expiry', 'Available', 'In Use', 'Unit', 'Unit Cost', 'Location'],
        batches.map((b) => [
          b.batch_code,
          b.product_name,
          b.variety,
          b.source,
          b.batch_date,
          b.expiry_date,
          b.available_qty,
          b.in_use_qty,
          b.unit,
          b.unit_cost,
          b.storage_location,
        ])
      );
    }
  };

  if (subView === 'units') {
    return <UnitsManagementPage lang={lang} onBack={() => onSubViewChange('all_stock')} notify={notify} />;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{tr('navStock', lang)}</h1>
          <p className="text-xs text-slate-500">
            {lang === 'mr'
              ? 'खरेदी आणि नर्सरी उत्पादित साठा स्वतंत्र बॅचनुसार व्यवस्थापित केला जातो.'
              : 'Purchased and Nursery Produced stock remain strictly separated by batch and source.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openNewProduct}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-green-800 min-h-[40px]"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'mr' ? 'नवीन उत्पादन' : 'New Product'}</span>
          </button>
          <button
            type="button"
            onClick={() => setShowCatModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[40px]"
          >
            <span>+ {tr('category', lang)}</span>
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[40px]"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{tr('exportCsv', lang)}</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation tabs */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => onSubViewChange(key)}
            className={`px-3 py-2 text-xs font-medium rounded-t-lg whitespace-nowrap shrink-0 border-b-2 transition-colors ${
              subView === key
                ? 'border-green-700 text-green-800 bg-green-50/60'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Search & Filters Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && loadData()}
            placeholder={lang === 'mr' ? 'उत्पादन, बॅच, जात शोधा...' : 'Search product, batch code, variety...'}
            className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-green-700 focus:outline-none"
          />
        </div>
        {subView !== 'products' && subView !== 'transactions' && (
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="">{lang === 'mr' ? 'सर्व स्रोत' : 'All Sources'}</option>
            <option value="PURCHASED">{tr('PURCHASED', lang)}</option>
            <option value="NURSERY_PRODUCED">{tr('NURSERY_PRODUCED', lang)}</option>
          </select>
        )}
        {subView === 'transactions' && (
          <select
            value={txTypeFilter}
            onChange={(e) => setTxTypeFilter(e.target.value)}
            className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
          >
            <option value="">{lang === 'mr' ? 'सर्व व्यवहार प्रकार' : 'All Transaction Types'}</option>
            <option value="PURCHASE_IN">Purchase In</option>
            <option value="PRODUCTION_CONSUMPTION">Production Consumption</option>
            <option value="PRODUCTION_OUTPUT">Production Output</option>
            <option value="SALES_OUT">Sales Out</option>
            <option value="SALES_RETURN_IN">Sales Return In</option>
            <option value="PURCHASE_RETURN_OUT">Purchase Return Out</option>
            <option value="REUSABLE_TRAY_ISSUE">Reusable Tray Issue</option>
            <option value="REUSABLE_TRAY_RETURN">Reusable Tray Return</option>
            <option value="DAMAGE_WASTAGE">Damage / Wastage</option>
            <option value="MANUAL_ADJUSTMENT">Manual Adjustment</option>
          </select>
        )}
        <button
          type="button"
          onClick={loadData}
          className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 min-h-[38px]"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{tr('search', lang)}</span>
        </button>
      </div>

      {/* ADJUSTMENTS FORM */}
      {subView === 'adjustments' && (
        <form onSubmit={submitAdjustment} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">
            {lang === 'mr' ? 'साठा दुरुस्ती / नुकसान / पुनर्वापर ट्रे परतावा' : 'Record Stock Adjustment / Wastage / Reusable Tray Return'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'mr' ? 'इन्व्हेंटरी बॅच निवडा *' : 'Select Inventory Batch *'}
              </label>
              <select
                required
                value={adjForm.inventory_batch_id}
                onChange={(e) => setAdjForm({ ...adjForm, inventory_batch_id: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white"
              >
                <option value={0}>-- {lang === 'mr' ? 'बॅच निवडा' : 'Select Batch'} --</option>
                {batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.product_name} ({b.batch_code}) · Avail: {b.available_qty} {b.unit}
                    {b.in_use_qty > 0 ? ` · In Use: ${b.in_use_qty}` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'mr' ? 'दुरुस्ती प्रकार *' : 'Adjustment Type *'}
              </label>
              <select
                value={adjForm.adjustment_type}
                onChange={(e) => setAdjForm({ ...adjForm, adjustment_type: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white"
              >
                <option value="DAMAGE">{lang === 'mr' ? 'नुकसान (Damage)' : 'Damage'}</option>
                <option value="WASTAGE">{lang === 'mr' ? 'नासाडी (Wastage)' : 'Wastage'}</option>
                <option value="REDUCE">{lang === 'mr' ? 'साठा कमी करा' : 'Reduce Stock'}</option>
                <option value="ADD">{lang === 'mr' ? 'साठा वाढवा' : 'Add Stock'}</option>
                <option value="TRAY_RETURN">{lang === 'mr' ? 'पुनर्वापर ट्रे परत (Available)' : 'Reusable Tray Return'}</option>
                <option value="TRAY_LOST">{lang === 'mr' ? 'ट्रे हरवले (Lost)' : 'Tray Lost'}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('quantity', lang)} *</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={adjForm.quantity}
                onChange={(e) => setAdjForm({ ...adjForm, quantity: Number(e.target.value) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('date', lang)}</label>
              <input
                type="date"
                value={adjForm.adjustment_date}
                onChange={(e) => setAdjForm({ ...adjForm, adjustment_date: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'mr' ? 'कारण *' : 'Reason *'}
              </label>
              <input
                type="text"
                required
                value={adjForm.reason}
                onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
                placeholder={lang === 'mr' ? 'साठा बदलाचे अचूक कारण लिहा' : 'Mandatory audit reason for stock adjustment'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-800 min-h-[42px]"
            >
              {tr('save', lang)}
            </button>
          </div>
        </form>
      )}

      {/* PRODUCT MASTER TABLE */}
      {subView === 'products' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {products.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <PackageCheck className="w-10 h-10 text-slate-400 mx-auto" />
              <p className="text-sm text-slate-600">
                {lang === 'mr'
                  ? 'अद्याप कोणतेही उत्पादन मास्टरमध्ये नाही. नवीन उत्पादन जोडा किंवा मानक भारतीय नर्सरी यादी लोड करा.'
                  : 'No products in Product Master yet. Add a product or load standard Indian nursery product names (with zero fake stock).'}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={openNewProduct}
                  className="rounded-lg bg-green-700 px-4 py-2 text-xs font-semibold text-white hover:bg-green-800"
                >
                  + {tr('addNew', lang)}
                </button>
                <button
                  type="button"
                  onClick={loadStandardCatalog}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  {lang === 'mr' ? 'मानक नर्सरी उत्पादन यादी लोड करा' : 'Load Standard Nursery Catalog'}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="p-3 border-b border-slate-100 flex items-center justify-between">
                <span className="text-xs text-slate-500">
                  {products.length} {lang === 'mr' ? 'उत्पादने' : 'products'}
                </span>
                <button
                  type="button"
                  onClick={loadStandardCatalog}
                  className="text-xs font-medium text-green-700 hover:underline"
                >
                  + {lang === 'mr' ? 'मानक नर्सरी उत्पादने भरा' : 'Populate Missing Standard Catalog Items'}
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">{lang === 'mr' ? 'कोड' : 'Code'}</th>
                      <th className="py-2.5 px-3 font-semibold">{tr('product', lang)}</th>
                      <th className="py-2.5 px-3 font-semibold">{tr('category', lang)}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{tr('PURCHASED', lang)}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{tr('NURSERY_PRODUCED', lang)}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{tr('total', lang)}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'विक्री दर' : 'Sell Rate'}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{tr('actions', lang)}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {products.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-600">{p.product_code}</td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">
                            {lang === 'mr' && p.name_mr ? p.name_mr : p.name}
                            {p.is_active !== 1 && (
                              <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                {lang === 'mr' ? 'बंद' : 'Inactive'}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-500">
                            {getProductTypeLabel(p.product_type, lang)}
                            {p.variety ? ` · ${p.variety}` : ''}
                            {p.is_reusable === 1 ? ` · ${lang === 'mr' ? 'पुनर्वापरयोग्य' : 'Reusable'}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600">
                          {lang === 'mr' && p.category_name_mr ? p.category_name_mr : p.category_name}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {formatNumber(p.purchased_available)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-green-800">
                          {formatNumber(p.produced_available)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatNumber(p.total_available)} {p.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {formatINR(p.default_selling_rate)}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <div className="inline-flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => openEditProduct(p)}
                              className="text-xs font-medium text-green-700 hover:underline"
                            >
                              {tr('edit', lang)}
                            </button>
                            {p.is_active === 1 && (
                              <button
                                type="button"
                                onClick={() => void deactivateProduct(p)}
                                className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline"
                                aria-label={`${lang === 'mr' ? 'उत्पादन बंद करा' : 'Deactivate'} ${p.name}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                                {lang === 'mr' ? 'बंद करा' : 'Delete'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* STOCK TRANSACTIONS LEDGER */}
      {subView === 'transactions' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Tx ID</th>
                  <th className="py-2.5 px-3 font-semibold">{tr('date', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold">{tr('product', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold">{tr('batch', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold">{tr('source', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold">Type</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{tr('quantity', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold">{tr('notes', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-sm text-slate-500">
                      {tr('noData', lang)}
                    </td>
                  </tr>
                ) : (
                  transactions.map((t) => (
                    <tr key={t.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-600">{t.tx_code}</td>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-600">{formatDate(t.tx_date)}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">
                        {lang === 'mr' && t.product_name_mr ? t.product_name_mr : t.product_name}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-700">{t.batch_code}</td>
                      <td className="py-2.5 px-3 text-xs text-slate-600">{getStatusLabel(t.source, lang)}</td>
                      <td className="py-2.5 px-3 text-xs font-medium text-slate-700">{t.tx_type}</td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                          t.quantity >= 0 ? 'text-green-700' : 'text-red-600'
                        }`}
                      >
                        {t.quantity > 0 ? '+' : ''}
                        {formatNumber(t.quantity)} {t.unit}
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 max-w-xs truncate">{t.notes}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* INVENTORY BATCHES TABLE (All Stock, Seeds, Plants, Materials, Trays, Low, Expiring) */}
      {subView !== 'products' && subView !== 'transactions' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-sm text-slate-500">{tr('loading', lang)}</div>
          ) : batches.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              {tr('noData', lang)}{' '}
              {lang === 'mr'
                ? 'खरेदी किंवा पेरणी उत्पादन नोंदवल्यानंतर येथे बॅचनिहाय साठा दिसेल.'
                : 'Record a Purchase or Sowing Production batch to see live batch-wise inventory here.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">{tr('batch', lang)}</th>
                    <th className="py-2.5 px-3 font-semibold">{tr('product', lang)}</th>
                    <th className="py-2.5 px-3 font-semibold">{tr('source', lang)}</th>
                    <th className="py-2.5 px-3 font-semibold">{tr('date', lang)}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'उपलब्ध' : 'Available'}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'वापरात / खराब' : 'In Use / Dmg'}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'खरेदी/उत्पादन दर' : 'Unit Cost'}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'विक्री दर' : 'Sell Price'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batches.map((b) => {
                    const isLow = b.available_qty <= b.min_stock_level;
                    return (
                      <tr key={b.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3">
                          <div className="font-mono text-xs font-semibold text-slate-900">{b.batch_code}</div>
                          {b.storage_location && <div className="text-[11px] text-slate-500">{b.storage_location}</div>}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">
                            {lang === 'mr' && b.product_name_mr ? b.product_name_mr : b.product_name}
                          </div>
                          <div className="text-xs text-slate-500">
                            {getProductTypeLabel(b.product_type, lang)}
                            {b.variety ? ` · ${b.variety}` : ''}
                            {b.propagation_method ? ` · ${b.propagation_method}` : ''}
                            {b.pot_size ? ` · ${b.pot_size}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-xs">
                          <span className={b.source === 'NURSERY_PRODUCED' ? 'font-medium text-green-800' : 'text-slate-700'}>
                            {getStatusLabel(b.source, lang)}
                          </span>
                          {b.supplier_name && <div className="text-[11px] text-slate-500">{b.supplier_name}</div>}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-600">
                          <div>{formatDate(b.batch_date)}</div>
                          {b.expiry_date && <div className="text-amber-700">Exp: {formatDate(b.expiry_date)}</div>}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                            isLow ? 'text-amber-700' : 'text-slate-900'
                          }`}
                        >
                          {formatNumber(b.available_qty)} {b.unit}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-xs text-slate-600">
                          {b.in_use_qty > 0 ? `Use: ${b.in_use_qty}` : ''}
                          {b.damaged_qty > 0 ? ` Dmg: ${b.damaged_qty}` : ''}
                          {b.rejected_qty > 0 ? ` Rej: ${b.rejected_qty}` : ''}
                          {b.in_use_qty === 0 && b.damaged_qty === 0 && b.rejected_qty === 0 ? '—' : ''}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                          {formatINR(b.unit_cost)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900">
                          {formatINR(b.selling_price)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* PRODUCT MODAL */}
      {showProdModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={saveProduct}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-4"
          >
            <h2 className="text-base font-bold text-slate-900">
              {editingProd ? (lang === 'mr' ? 'उत्पादन संपादित करा' : 'Edit Product') : lang === 'mr' ? 'नवीन उत्पादन जोडा' : 'Add New Product'}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'उत्पादन प्रकार *' : 'Product Type *'}
                </label>
                <select
                  disabled={!!editingProd}
                  value={prodForm.product_type}
                  onChange={(e) => {
                    const t = e.target.value;
                    const firstCat = categories.find((c) => c.product_type === t);
                    setProdForm({ ...prodForm, product_type: t, category_id: firstCat?.id ?? prodForm.category_id });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {PRODUCT_TYPES.map((pt) => (
                    <option key={pt} value={pt}>
                      {getProductTypeLabel(pt, lang)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('category', lang)} *</label>
                <select
                  required
                  value={prodForm.category_id}
                  onChange={(e) => setProdForm({ ...prodForm, category_id: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  {categories
                    .filter((c) => c.product_type === prodForm.product_type)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {lang === 'mr' && c.name_mr ? c.name_mr : c.name}
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'नाव (English) *' : 'Product Name (English) *'}
                </label>
                <input
                  type="text"
                  required
                  value={prodForm.name}
                  onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  placeholder="e.g. Mango (Kesar)"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'मराठी नाव' : 'Marathi Name'}
                </label>
                <input
                  type="text"
                  value={prodForm.name_mr}
                  onChange={(e) => setProdForm({ ...prodForm, name_mr: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  placeholder="उदा. आंबा (केसर)"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('variety', lang)}</label>
                <input
                  type="text"
                  value={prodForm.variety}
                  onChange={(e) => setProdForm({ ...prodForm, variety: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('unit', lang)} *</label>
                <select
                  value={prodForm.unit}
                  onChange={(e) => setProdForm({ ...prodForm, unit: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="Piece">Piece</option>
                  <option value="Gram">Gram</option>
                  <option value="Kg">Kg</option>
                  <option value="Packet">Packet</option>
                  <option value="Bag">Bag</option>
                  <option value="Litre">Litre</option>
                  <option value="Ml">Ml</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'किमान साठा पातळी' : 'Min Stock Level'}
                </label>
                <input
                  type="number"
                  min="0"
                  value={prodForm.min_stock_level}
                  onChange={(e) => setProdForm({ ...prodForm, min_stock_level: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'डीफॉल्ट विक्री दर (₹)' : 'Default Selling Rate (₹)'}
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={prodForm.default_selling_rate}
                  onChange={(e) => setProdForm({ ...prodForm, default_selling_rate: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>
            {(prodForm.product_type === 'TRAYS_CONTAINERS' || prodForm.product_type === 'OTHER_MATERIALS') && (
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input
                  type="checkbox"
                  checked={prodForm.is_reusable}
                  onChange={(e) => setProdForm({ ...prodForm, is_reusable: e.target.checked })}
                  className="rounded border-slate-300 text-green-700"
                />
                <span>
                  {lang === 'mr'
                    ? 'पुनर्वापरयोग्य साहित्य / ट्रे (उत्पादनात वापरल्यावर परत उपलब्ध साठ्यात येतो)'
                    : 'Reusable tray / equipment (tracked as Available ↔ In Use instead of consumed)'}
                </span>
              </label>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  if (!editingProd && productDraftKey) clearSafeFormDraft(productDraftKey);
                  productDraftSubmissionKey.current = null;
                  submittedProductForm.current = null;
                  setShowProdModal(false);
                }}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                {tr('cancel', lang)}
              </button>
              <button
                type="submit"
                disabled={savingProduct}
                className="rounded-lg bg-green-700 px-5 py-2 text-sm font-semibold text-white hover:bg-green-800"
              >
                {tr('save', lang)}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CATEGORY MODAL */}
      {showCatModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={saveCategory} className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-4">
            <h2 className="text-base font-bold text-slate-900">{lang === 'mr' ? 'नवीन वर्ग जोडा' : 'Add Product Category'}</h2>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'उत्पादन प्रकार *' : 'Product Type *'}</label>
              <select
                value={catForm.product_type}
                onChange={(e) => setCatForm({ ...catForm, product_type: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                {PRODUCT_TYPES.map((pt) => (
                  <option key={pt} value={pt}>
                    {getProductTypeLabel(pt, lang)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Category Name (English) *</label>
              <input
                type="text"
                required
                value={catForm.name}
                onChange={(e) => setCatForm({ ...catForm, name: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Marathi Name</label>
              <input
                type="text"
                value={catForm.name_mr}
                onChange={(e) => setCatForm({ ...catForm, name_mr: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCatModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700"
              >
                {tr('cancel', lang)}
              </button>
              <button type="submit" className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white">
                {tr('save', lang)}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
