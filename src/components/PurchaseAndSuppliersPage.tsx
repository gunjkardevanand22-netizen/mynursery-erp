import React, { useEffect, useState } from 'react';
import { Plus, Trash2, Printer, Eye, CreditCard, Search, UserPlus } from 'lucide-react';
import { apiFetch, createIdempotencyKey, exportToCsv, formatDate, formatINR, formatNumber, todayISO } from '../lib/api.ts';
import { getUnitFactor, getUnitOptions } from '../lib/unitConversions.ts';
import type { UnitConversionRule } from '../lib/unitConversions.ts';
import { getProductTypeLabel, getStatusLabel, tr, type Lang } from '../i18n/translations.ts';
import type { Product } from './StockAndProductsPage.tsx';

interface Supplier {
  id: number;
  supplier_code: string;
  name: string;
  mobile: string;
  alternate_mobile: string;
  village: string;
  taluka: string;
  district: string;
  state: string;
  gst_number: string;
  total_purchases: number;
  total_paid: number;
  pending_amount: number;
  purchase_count: number;
}

interface PurchaseRow {
  id: number;
  purchase_number: string;
  purchase_type: 'GENERAL' | 'PLANT';
  purchase_date: string;
  supplier_id: number;
  supplier_name: string;
  supplier_mobile: string;
  supplier_invoice_no: string;
  total_amount: number;
  paid_amount: number;
  pending_amount: number;
  status: string;
  item_count: number;
}

interface PlantItemDraft {
  product_id: number;
  unit: string;
  plant_category: string;
  variety: string;
  propagation_method: string;
  plant_height: string;
  plant_age: string;
  pot_size: string;
  root_condition: string;
  quality_grade: string;
  qty_ordered: number;
  qty_received: number;
  qty_accepted: number;
  qty_rejected: number;
  qty_damaged: number;
  rate_per_unit: number;
  discount: number;
  selling_price: number;
  rejection_reason: string;
  inspection_notes: string;
  storage_location: string;
}

interface GeneralItemDraft {
  product_id: number;
  unit: string;
  seed_packet_configuration_id: number;
  seed_packet_count: number;
  variety: string;
  brand: string;
  manufacturer: string;
  lot_number: string;
  batch_number: string;
  mfg_date: string;
  expiry_date: string;
  qty_received: number;
  qty_accepted: number;
  rate_per_unit: number;
  discount: number;
  selling_price: number;
  storage_location: string;
}

interface SeedPacketConfiguration {
  id: number;
  product_id: number;
  seed_name: string;
  seed_name_mr: string;
  crop_name: string;
  brand: string;
  packet_weight_g: number;
  seeds_per_packet: number;
  purchase_price_per_packet: number;
  supplier_id: number;
  supplier_name: string;
  default_expiry_date: string;
  is_active: number;
}

interface PurchasePaymentAttempt {
  key: string;
  form: { amount: number; payment_date: string; payment_mode: string; reference_no: string; notes: string };
}

export const PurchaseAndSuppliersPage: React.FC<{
  lang: Lang;
  subView: string;
  onSubViewChange: (sub: string) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ lang, subView, onSubViewChange, notify }) => {
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [seedPacketConfigurations, setSeedPacketConfigurations] = useState<SeedPacketConfiguration[]>([]);
  const [unitConversions, setUnitConversions] = useState<UnitConversionRule[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [returns, setReturns] = useState<Array<Record<string, unknown>>>([]);
  const [search, setSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Inline New Supplier Modal
  const [showSupplierModal, setShowSupplierModal] = useState(false);
  const [supForm, setSupForm] = useState({
    name: '',
    mobile: '',
    alternate_mobile: '',
    village: '',
    taluka: '',
    district: '',
    state: 'Maharashtra',
    address: '',
    gst_number: '',
    notes: '',
  });

  // Purchase Details / Print Modal
  const [detailPurchase, setDetailPurchase] = useState<{
    purchase: Record<string, unknown>;
    items: Array<Record<string, unknown>>;
    payments: Array<Record<string, unknown>>;
  } | null>(null);

  // Supplier Ledger Modal / Drawer
  const [selectedSupplier, setSelectedSupplier] = useState<{
    supplier: Supplier;
    purchases: PurchaseRow[];
    payments: Array<Record<string, unknown>>;
    returns: Array<Record<string, unknown>>;
  } | null>(null);

  // Record Payment Modal
  const [payPurchase, setPayPurchase] = useState<PurchaseRow | null>(null);
  const [payForm, setPayForm] = useState({
    amount: 0,
    payment_date: todayISO(),
    payment_mode: 'Cash',
    reference_no: '',
    notes: '',
  });
  const [purchasePaymentAttempts, setPurchasePaymentAttempts] = useState<Record<number, PurchasePaymentAttempt>>({});

  // Special Plant Purchase Form State
  const [plantPur, setPlantPur] = useState({
    purchase_date: todayISO(),
    supplier_id: 0,
    supplier_invoice_no: '',
    supplier_invoice_date: '',
    reference_no: '',
    transport_details: '',
    notes: '',
    transport_charge: 0,
    loading_charge: 0,
    unloading_charge: 0,
    packaging_charge: 0,
    other_charges: 0,
    discount_amount: 0,
    tax_amount: 0,
    rejection_loss_treatment: 'ABSORB_COST' as 'ABSORB_COST' | 'SEPARATE_LOSS',
    paid_amount: 0,
    payment_mode: 'Cash',
    payment_date: todayISO(),
    payment_reference: '',
  });
  const [plantItems, setPlantItems] = useState<PlantItemDraft[]>([
    {
      product_id: 0,
      unit: '',
      plant_category: 'Fruit Plants',
      variety: '',
      propagation_method: 'Grafted',
      plant_height: '',
      plant_age: '',
      pot_size: '',
      root_condition: 'Healthy',
      quality_grade: 'A',
      qty_ordered: 0,
      qty_received: 0,
      qty_accepted: 0,
      qty_rejected: 0,
      qty_damaged: 0,
      rate_per_unit: 0,
      discount: 0,
      selling_price: 0,
      rejection_reason: '',
      inspection_notes: '',
      storage_location: '',
    },
  ]);

  // General Purchase Form State
  const [genPur, setGenPur] = useState({
    purchase_date: todayISO(),
    supplier_id: 0,
    supplier_invoice_no: '',
    transport_charge: 0,
    discount_amount: 0,
    tax_amount: 0,
    paid_amount: 0,
    payment_mode: 'Cash',
    notes: '',
  });
  const [genItems, setGenItems] = useState<GeneralItemDraft[]>([
    {
      product_id: 0,
      unit: '',
      seed_packet_configuration_id: 0,
      seed_packet_count: 0,
      variety: '',
      brand: '',
      manufacturer: '',
      lot_number: '',
      batch_number: '',
      mfg_date: '',
      expiry_date: '',
      qty_received: 0,
      qty_accepted: 0,
      rate_per_unit: 0,
      discount: 0,
      selling_price: 0,
      storage_location: '',
    },
  ]);

  // Purchase Return Form
  const [retForm, setRetForm] = useState({
    purchase_id: 0,
    inventory_batch_id: 0,
    quantity: 1,
    return_date: todayISO(),
    reason: '',
    notes: '',
  });
  const [retPurchaseItems, setRetPurchaseItems] = useState<Array<Record<string, unknown>>>([]);

  const loadAll = async () => {
    try {
      const [sRes, pRes, purRes, rRes, conversionRes, seedPacketConfigurationsResult] = await Promise.all([
        apiFetch<{ suppliers: Supplier[] }>(`/api/suppliers?search=${encodeURIComponent(search)}`),
        apiFetch<{ products: Product[] }>('/api/products?active=1'),
        apiFetch<{ purchases: PurchaseRow[] }>(`/api/purchases?search=${encodeURIComponent(search)}`),
        apiFetch<{ returns: Array<Record<string, unknown>> }>('/api/purchase-returns'),
        apiFetch<{ conversions: UnitConversionRule[] }>('/api/unit-conversions'),
        apiFetch<{ configurations: SeedPacketConfiguration[] }>('/api/seed-packets/configurations?active=1'),
      ]);
      setSuppliers(sRes.suppliers);
      setProducts(pRes.products);
      setUnitConversions(conversionRes.conversions);
      setSeedPacketConfigurations(seedPacketConfigurationsResult.configurations);
      setPurchases(purRes.purchases);
      setReturns(rRes.returns);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load purchase data');
    }
  };

  useEffect(() => {
    loadAll();
  }, [subView]);

  const plantProducts = products.filter((p) => p.product_type === 'READY_PLANTS' || p.product_type === 'SEEDLINGS');
  const generalProducts = products.filter((p) => p.product_type !== 'READY_PLANTS' && p.product_type !== 'SEEDLINGS');
  const unitFactor = (fromUnit: string, toUnit: string) => getUnitFactor(unitConversions, fromUnit, toUnit);
  const activeSeedPacketConfigurations = seedPacketConfigurations.filter((configuration) => configuration.is_active === 1);

  // Plant Purchase calculations
  const plantSubtotal = plantItems.reduce(
    (s, it) => s + Math.max(0, it.qty_received * it.rate_per_unit - it.discount),
    0
  );
  const plantAdditional =
    plantPur.transport_charge +
    plantPur.loading_charge +
    plantPur.unloading_charge +
    plantPur.packaging_charge +
    plantPur.other_charges;
  const plantTotal = Math.max(0, plantSubtotal + plantAdditional + plantPur.tax_amount - plantPur.discount_amount);
  const totalAcceptedPlants = plantItems.reduce((sum, item) => {
    const product = plantProducts.find((candidate) => candidate.id === item.product_id);
    const factor = product ? unitFactor(item.unit || product.unit, product.unit) : null;
    return sum + (factor === null ? 0 : item.qty_accepted * factor);
  }, 0);
  const avgLandedCostPerPlant = totalAcceptedPlants > 0 ? plantTotal / totalAcceptedPlants : 0;

  // General Purchase calculations
  const genSubtotal = genItems.reduce(
    (s, it) => s + Math.max(0, it.qty_received * it.rate_per_unit - it.discount),
    0
  );
  const genTotal = Math.max(0, genSubtotal + genPur.transport_charge + genPur.tax_amount - genPur.discount_amount);

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ supplier: Supplier }>('/api/suppliers', {
        method: 'POST',
        body: JSON.stringify(supForm),
      });
      notify('success', `${lang === 'mr' ? 'पुरवठादार जतन:' : 'Supplier saved:'} ${res.supplier.name}`);
      setShowSupplierModal(false);
      setSupForm({
        name: '',
        mobile: '',
        alternate_mobile: '',
        village: '',
        taluka: '',
        district: '',
        state: 'Maharashtra',
        address: '',
        gst_number: '',
        notes: '',
      });
      await loadAll();
      setPlantPur((p) => ({ ...p, supplier_id: res.supplier.id }));
      setGenPur((p) => ({ ...p, supplier_id: res.supplier.id }));
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create supplier');
    }
  };

  const submitPlantPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plantPur.supplier_id) {
      notify('error', lang === 'mr' ? 'कृपया पुरवठादार निवडा.' : 'Please select a supplier.');
      return;
    }
    for (const it of plantItems) {
      if (!it.product_id || it.qty_received <= 0) {
        notify('error', lang === 'mr' ? 'प्रत्येक रांगेत रोप आणि प्राप्त संख्या भरा.' : 'Select plant and enter received quantity for all rows.');
        return;
      }
      if (it.qty_accepted + it.qty_rejected > it.qty_received) {
        notify('error', lang === 'mr' ? 'स्वीकृत + नाकारलेली संख्या प्राप्त संख्येपेक्षा जास्त असू शकत नाही.' : 'Accepted + Rejected cannot exceed Received quantity.');
        return;
      }
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ purchase: { id: number; purchase_number: string } }>('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          ...plantPur,
          purchase_type: 'PLANT',
          items: plantItems.map((it) => ({
            ...it,
            quality_status: it.qty_rejected > 0 ? 'PARTIAL_ACCEPT' : 'PASSED',
            inspection_date: plantPur.purchase_date,
          })),
        }),
      });
      notify('success', `${lang === 'mr' ? 'झाड खरेदी जतन झाली:' : 'Plant Purchase confirmed:'} ${res.purchase.purchase_number}`);
      onSubViewChange('purchase_history');
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Plant purchase failed');
    } finally {
      setSubmitting(false);
    }
  };

  const submitGeneralPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!genPur.supplier_id) {
      notify('error', lang === 'mr' ? 'कृपया पुरवठादार निवडा.' : 'Please select a supplier.');
      return;
    }
    for (const item of genItems) {
      const product = generalProducts.find((candidate) => candidate.id === item.product_id);
      if (product?.product_type !== 'SEEDS') continue;
      const configuration = activeSeedPacketConfigurations.find(
        (candidate) => candidate.id === item.seed_packet_configuration_id && candidate.product_id === item.product_id
      );
      if (!configuration) {
        notify('error', 'Select a packet configuration for every seed product before purchasing.');
        return;
      }
      if (configuration.supplier_id !== genPur.supplier_id) {
        notify('error', `The selected packet configuration requires supplier ${configuration.supplier_name}.`);
        return;
      }
      if (!Number.isSafeInteger(item.seed_packet_count) || item.seed_packet_count <= 0) {
        notify('error', 'Seed packet purchases require a positive whole packet count.');
        return;
      }
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ purchase: { id: number; purchase_number: string } }>('/api/purchases', {
        method: 'POST',
        body: JSON.stringify({
          ...genPur,
          purchase_type: 'GENERAL',
          items: genItems.map((it) => ({
            ...it,
            qty_ordered: it.qty_received,
            qty_accepted: it.qty_accepted > 0 ? it.qty_accepted : it.qty_received,
            qty_rejected: Math.max(0, it.qty_received - (it.qty_accepted > 0 ? it.qty_accepted : it.qty_received)),
          })),
        }),
      });
      notify('success', `${lang === 'mr' ? 'खरेदी नोंदवली:' : 'Purchase saved:'} ${res.purchase.purchase_number}`);
      onSubViewChange('purchase_history');
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Purchase failed');
    } finally {
      setSubmitting(false);
    }
  };

  const openPurchaseDetail = async (id: number) => {
    try {
      const res = await apiFetch<{
        purchase: Record<string, unknown>;
        items: Array<Record<string, unknown>>;
        payments: Array<Record<string, unknown>>;
      }>(`/api/purchases/${id}`);
      setDetailPurchase(res);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load purchase details');
    }
  };

  const openSupplierLedger = async (id: number) => {
    try {
      const res = await apiFetch<{
        supplier: Supplier;
        purchases: PurchaseRow[];
        payments: Array<Record<string, unknown>>;
        returns: Array<Record<string, unknown>>;
      }>(`/api/suppliers/${id}`);
      setSelectedSupplier(res);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load supplier ledger');
    }
  };

  const submitSupplierPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payPurchase) return;
    const attempt = purchasePaymentAttempts[payPurchase.id] ?? {
      key: createIdempotencyKey(),
      form: payForm,
    };
    setPurchasePaymentAttempts((current) => ({ ...current, [payPurchase.id]: attempt }));
    setSubmitting(true);
    try {
      const res = await apiFetch<{ payment_number: string }>(`/api/purchases/${payPurchase.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({ ...attempt.form, idempotency_key: attempt.key }),
      });
      notify('success', `${lang === 'mr' ? 'पेमेंट नोंदवले:' : 'Payment recorded:'} ${res.payment_number}`);
      setPurchasePaymentAttempts((current) => {
        const next = { ...current };
        delete next[payPurchase.id];
        return next;
      });
      setPayPurchase(null);
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Payment failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReturnPurchaseSelect = async (purId: number) => {
    setRetForm({ ...retForm, purchase_id: purId, inventory_batch_id: 0 });
    if (!purId) {
      setRetPurchaseItems([]);
      return;
    }
    const res = await apiFetch<{ items: Array<Record<string, unknown>> }>(`/api/purchases/${purId}`);
    setRetPurchaseItems(res.items);
  };

  const submitPurchaseReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ return_number: string }>('/api/purchase-returns', {
        method: 'POST',
        body: JSON.stringify(retForm),
      });
      notify('success', `${lang === 'mr' ? 'खरेदी परतावा जतन:' : 'Purchase return saved:'} ${res.return_number}`);
      setRetForm({ purchase_id: 0, inventory_batch_id: 0, quantity: 1, return_date: todayISO(), reason: '', notes: '' });
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Return failed');
    }
  };

  const tabs: Array<[string, string]> = [
    ['plant_purchase', tr('navPlantPurchase', lang)],
    ['new_purchase', tr('navNewPurchase', lang)],
    ['purchase_history', tr('navPurchaseHistory', lang)],
    ['purchase_returns', tr('navPurchaseReturns', lang)],
    ['suppliers', tr('navSuppliers', lang)],
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{tr('navPurchase', lang)}</h1>
          <p className="text-xs text-slate-500">
            {lang === 'mr'
              ? 'रोपे खरेदी तपासणी, वास्तविक प्रति-रोप खर्च गणना आणि पुरवठादार खातेवही.'
              : 'Plant quality inspection, landed cost per accepted plant, and supplier ledgers.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowSupplierModal(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px]"
        >
          <UserPlus className="w-4 h-4 text-green-700" />
          <span>{lang === 'mr' ? 'नवीन पुरवठादार' : 'Add Supplier'}</span>
        </button>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => onSubViewChange(k)}
            className={`px-3 py-2 text-xs font-medium rounded-t-lg whitespace-nowrap shrink-0 border-b-2 transition-colors ${
              subView === k
                ? 'border-green-700 text-green-800 bg-green-50/60'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* SPECIAL PLANT PURCHASE FORM (SECTIONS A-F) */}
      {subView === 'plant_purchase' && (
        <form onSubmit={submitPlantPurchase} className="space-y-5">
          {/* Section A: Purchase Info */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
              {lang === 'mr' ? 'विभाग अ: खरेदी माहिती' : 'Section A: Purchase Information'}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('date', lang)} *</label>
                <input
                  type="date"
                  required
                  value={plantPur.purchase_date}
                  onChange={(e) => setPlantPur({ ...plantPur, purchase_date: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'पुरवठादार / नर्सरी *' : 'Supplier / External Nursery *'}
                </label>
                <div className="flex gap-2">
                  <select
                    required
                    value={plantPur.supplier_id}
                    onChange={(e) => setPlantPur({ ...plantPur, supplier_id: Number(e.target.value) })}
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white"
                  >
                    <option value={0}>-- {lang === 'mr' ? 'पुरवठादार निवडा' : 'Select Supplier'} --</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.mobile}) {s.village ? `· ${s.village}` : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setShowSupplierModal(true)}
                    className="rounded-lg border border-green-700 text-green-700 px-3 py-2 text-xs font-semibold hover:bg-green-50 whitespace-nowrap"
                  >
                    + {lang === 'mr' ? 'नवीन' : 'New'}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'पुरवठादार बिल क्र.' : 'Supplier Invoice No.'}
                </label>
                <input
                  type="text"
                  value={plantPur.supplier_invoice_no}
                  onChange={(e) => setPlantPur({ ...plantPur, supplier_invoice_no: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'बिल तारीख' : 'Supplier Invoice Date'}
                </label>
                <input
                  type="date"
                  value={plantPur.supplier_invoice_date}
                  onChange={(e) => setPlantPur({ ...plantPur, supplier_invoice_date: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'वाहतूक तपशील' : 'Transport Details'}
                </label>
                <input
                  type="text"
                  value={plantPur.transport_details}
                  onChange={(e) => setPlantPur({ ...plantPur, transport_details: e.target.value })}
                  placeholder="Vehicle / Driver"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
            </div>
          </div>

          {/* Section B & C: Plant Details + Mandatory Quality Inspection */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="text-sm font-bold text-slate-900">
                {lang === 'mr'
                  ? 'विभाग ब आणि क: रोप तपशील व गुणवत्ता तपासणी (अनिवार्य)'
                  : 'Sections B & C: Plant Details & Mandatory Quality Inspection'}
              </h2>
              <button
                type="button"
                onClick={() =>
                  setPlantItems([
                    ...plantItems,
                    {
                      product_id: 0,
                      unit: '',
                      plant_category: 'Fruit Plants',
                      variety: '',
                      propagation_method: 'Grafted',
                      plant_height: '',
                      plant_age: '',
                      pot_size: '',
                      root_condition: 'Healthy',
                      quality_grade: 'A',
                      qty_ordered: 0,
                      qty_received: 0,
                      qty_accepted: 0,
                      qty_rejected: 0,
                      qty_damaged: 0,
                      rate_per_unit: 0,
                      discount: 0,
                      selling_price: 0,
                      rejection_reason: '',
                      inspection_notes: '',
                      storage_location: '',
                    },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'mr' ? 'रोप जोडा' : 'Add Plant'}</span>
              </button>
            </div>

            {plantProducts.length === 0 && (
              <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">
                {lang === 'mr'
                  ? 'प्रथम साठा व्यवस्थापन -> उत्पादन मास्टर मध्ये जाऊन रोपे/झाडे जोडा.'
                  : 'No Ready Plants / Seedlings found in Product Master. Please add products in Stock Management -> Product Master first.'}
              </div>
            )}

            <div className="space-y-4">
              {plantItems.map((it, idx) => {
                const invalidInsp = it.qty_accepted + it.qty_rejected > it.qty_received;
                const itemTotal = Math.max(0, it.qty_received * it.rate_per_unit - it.discount);
                return (
                  <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-700">
                        #{idx + 1} {lang === 'mr' ? 'रोप नोंद' : 'Plant Item'}
                      </span>
                      {plantItems.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setPlantItems(plantItems.filter((_, i) => i !== idx))}
                          className="text-red-600 hover:text-red-800 p-1"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-700 mb-1">{tr('product', lang)} *</label>
                        <select
                          required
                          value={it.product_id}
                          onChange={(e) => {
                            const pid = Number(e.target.value);
                            const p = plantProducts.find((x) => x.id === pid);
                            const copy = [...plantItems];
                            copy[idx] = {
                              ...it,
                              product_id: pid,
                              unit: p?.unit ?? '',
                              plant_category: p?.category_name ?? it.plant_category,
                              variety: p?.variety ?? '',
                              rate_per_unit: p?.default_purchase_rate ?? it.rate_per_unit,
                              selling_price: p?.default_selling_rate ?? it.selling_price,
                            };
                            setPlantItems(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        >
                          <option value={0}>-- {lang === 'mr' ? 'रोप निवडा' : 'Select Plant'} --</option>
                          {plantProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {lang === 'mr' && p.name_mr ? p.name_mr : p.name} ({p.category_name})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {lang === 'mr' ? 'खरेदी एकक' : 'Purchase Unit'}
                        </label>
                        <select
                          disabled={!plantProducts.find((product) => product.id === it.product_id)}
                          value={it.unit || plantProducts.find((product) => product.id === it.product_id)?.unit || ''}
                          onChange={(e) => {
                            const product = plantProducts.find((item) => item.id === it.product_id);
                            if (!product) return;
                            const factor = unitFactor(e.target.value, product.unit);
                            if (factor === null) {
                              notify('error', `No conversion is configured from ${e.target.value} to ${product.unit}.`);
                              return;
                            }
                            const copy = [...plantItems];
                            copy[idx] = {
                              ...it,
                              unit: e.target.value,
                              rate_per_unit: Number((product.default_purchase_rate * factor).toFixed(2)),
                            };
                            setPlantItems(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white disabled:bg-slate-100"
                        >
                          {getUnitOptions(unitConversions, plantProducts.find((product) => product.id === it.product_id)?.unit || '')
                            .map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">{tr('variety', lang)}</label>
                        <input
                          type="text"
                          value={it.variety}
                          onChange={(e) => {
                            const copy = [...plantItems];
                            copy[idx] = { ...it, variety: e.target.value };
                            setPlantItems(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {lang === 'mr' ? 'कलम / रोप प्रकार' : 'Grafted / Seedling'}
                        </label>
                        <select
                          value={it.propagation_method}
                          onChange={(e) => {
                            const copy = [...plantItems];
                            copy[idx] = { ...it, propagation_method: e.target.value };
                            setPlantItems(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        >
                          <option value="Grafted">Grafted (कलम)</option>
                          <option value="Seedling">Seedling (बियापासून)</option>
                          <option value="Tissue Culture">Tissue Culture</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {lang === 'mr' ? 'उंची / पिशवी आकार' : 'Height / Pot Size'}
                        </label>
                        <input
                          type="text"
                          value={it.plant_height}
                          onChange={(e) => {
                            const copy = [...plantItems];
                            copy[idx] = { ...it, plant_height: e.target.value };
                            setPlantItems(copy);
                          }}
                          placeholder="e.g. 2 ft · 8x10 bag"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {lang === 'mr' ? 'प्राप्त संख्या *' : `Qty Received * (${it.unit || 'unit'})`}
                        </label>
                        <input
                          type="number"
                          min="1"
                          required
                          value={it.qty_received || ''}
                          onChange={(e) => {
                            const r = Math.max(0, Number(e.target.value));
                            const copy = [...plantItems];
                            copy[idx] = { ...it, qty_received: r, qty_ordered: it.qty_ordered || r, qty_accepted: r, qty_rejected: 0 };
                            setPlantItems(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {lang === 'mr' ? `खरेदी दर / ${it.unit || 'रोप'} (₹) *` : `Rate / ${it.unit || 'plant'} (₹) *`}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={it.rate_per_unit || ''}
                          onChange={(e) => {
                            const copy = [...plantItems];
                            copy[idx] = { ...it, rate_per_unit: Math.max(0, Number(e.target.value)) };
                            setPlantItems(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {lang === 'mr' ? 'अपेक्षित विक्री दर (₹)' : 'Selling Price (₹)'}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={it.selling_price || ''}
                          onChange={(e) => {
                            const copy = [...plantItems];
                            copy[idx] = { ...it, selling_price: Math.max(0, Number(e.target.value)) };
                            setPlantItems(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono bg-white"
                        />
                      </div>
                    </div>

                    {/* Mandatory Quality Inspection Row */}
                    <div className="pt-2 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
                      <div>
                        <label className="block text-xs font-semibold text-green-800 mb-1">
                          {lang === 'mr' ? 'स्वीकृत संख्या (Saleable) *' : 'Accepted Qty (Saleable) *'}
                        </label>
                        <input
                          type="number"
                          min="0"
                          max={it.qty_received}
                          required
                          value={it.qty_accepted}
                          onChange={(e) => {
                            const acc = Math.max(0, Number(e.target.value));
                            const rej = Math.max(0, it.qty_received - acc);
                            const copy = [...plantItems];
                            copy[idx] = { ...it, qty_accepted: acc, qty_rejected: rej };
                            setPlantItems(copy);
                          }}
                          className="w-full rounded-lg border border-green-300 px-3 py-2 text-sm font-mono bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-red-700 mb-1">
                          {lang === 'mr' ? 'नाकारलेली संख्या' : 'Rejected Qty'}
                        </label>
                        <input
                          type="number"
                          min="0"
                          max={it.qty_received}
                          value={it.qty_rejected}
                          onChange={(e) => {
                            const rej = Math.max(0, Number(e.target.value));
                            const copy = [...plantItems];
                            copy[idx] = { ...it, qty_rejected: rej, qty_accepted: Math.max(0, it.qty_received - rej) };
                            setPlantItems(copy);
                          }}
                          className="w-full rounded-lg border border-red-200 px-3 py-2 text-sm font-mono bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {lang === 'mr' ? 'नाकारण्याचे कारण' : 'Rejection Reason'}
                        </label>
                        <select
                          value={it.rejection_reason}
                          onChange={(e) => {
                            const copy = [...plantItems];
                            copy[idx] = { ...it, rejection_reason: e.target.value };
                            setPlantItems(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        >
                          <option value="">-- None --</option>
                          <option value="Damaged Plant">Damaged Plant</option>
                          <option value="Weak Root">Weak Root</option>
                          <option value="Broken Stem">Broken Stem</option>
                          <option value="Poor Growth">Poor Growth</option>
                          <option value="Diseased Plant">Diseased Plant</option>
                          <option value="Incorrect Variety">Incorrect Variety</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {lang === 'mr' ? 'साठा ठिकाण' : 'Location'}
                        </label>
                        <input
                          type="text"
                          value={it.storage_location}
                          onChange={(e) => {
                            const copy = [...plantItems];
                            copy[idx] = { ...it, storage_location: e.target.value };
                            setPlantItems(copy);
                          }}
                          placeholder="Block A / Shade Net 2"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        />
                      </div>
                      <div className="text-right">
                        <div className="text-[11px] text-slate-500">{lang === 'mr' ? 'वस्तू एकूण' : 'Item Total'}</div>
                        <div className="text-sm font-bold font-mono tabular-nums text-slate-900">{formatINR(itemTotal)}</div>
                      </div>
                    </div>
                    {invalidInsp && (
                      <p className="text-xs text-red-600 font-medium">
                        {lang === 'mr'
                          ? 'स्वीकृत + नाकारलेली संख्या प्राप्त संख्येपेक्षा जास्त आहे!'
                          : 'Error: Accepted + Rejected exceeds Quantity Received!'}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section D & E: Additional Landed Costs & Payment */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                {lang === 'mr' ? 'विभाग ड: अतिरिक्त खर्च व प्रति रोप खर्च' : 'Section D: Additional Costs & Landed Cost'}
              </h2>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">{lang === 'mr' ? 'वाहतूक (₹)' : 'Transportation (₹)'}</label>
                  <input
                    type="number"
                    min="0"
                    value={plantPur.transport_charge || ''}
                    onChange={(e) => setPlantPur({ ...plantPur, transport_charge: Math.max(0, Number(e.target.value)) })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">{lang === 'mr' ? 'हमाली / लोडिंग (₹)' : 'Loading (₹)'}</label>
                  <input
                    type="number"
                    min="0"
                    value={plantPur.loading_charge || ''}
                    onChange={(e) => setPlantPur({ ...plantPur, loading_charge: Math.max(0, Number(e.target.value)) })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">{lang === 'mr' ? 'अनलोडिंग (₹)' : 'Unloading (₹)'}</label>
                  <input
                    type="number"
                    min="0"
                    value={plantPur.unloading_charge || ''}
                    onChange={(e) => setPlantPur({ ...plantPur, unloading_charge: Math.max(0, Number(e.target.value)) })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">{lang === 'mr' ? 'पॅकिंग / इतर (₹)' : 'Packaging & Other (₹)'}</label>
                  <input
                    type="number"
                    min="0"
                    value={plantPur.packaging_charge || ''}
                    onChange={(e) => setPlantPur({ ...plantPur, packaging_charge: Math.max(0, Number(e.target.value)) })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">{tr('discount', lang)} (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={plantPur.discount_amount || ''}
                    onChange={(e) => setPlantPur({ ...plantPur, discount_amount: Math.max(0, Number(e.target.value)) })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">{tr('tax', lang)} (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={plantPur.tax_amount || ''}
                    onChange={(e) => setPlantPur({ ...plantPur, tax_amount: Math.max(0, Number(e.target.value)) })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div className="pt-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'नाकारलेल्या रोपांच्या नुकसानाची गणना' : 'Rejection Loss Accounting'}
                </label>
                <select
                  value={plantPur.rejection_loss_treatment}
                  onChange={(e) =>
                    setPlantPur({
                      ...plantPur,
                      rejection_loss_treatment: e.target.value as 'ABSORB_COST' | 'SEPARATE_LOSS',
                    })
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                >
                  <option value="ABSORB_COST">
                    {lang === 'mr'
                      ? 'स्वीकृत रोपांच्या किमतीत समाविष्ट करा (एकूण खर्च ÷ स्वीकृत रोपे)'
                      : 'Absorb into Accepted Plant Landed Cost (Total Cost ÷ Accepted Plants)'}
                  </option>
                  <option value="SEPARATE_LOSS">
                    {lang === 'mr'
                      ? 'नाकारलेले नुकसान वेगळे ठेवा (खर्च ÷ प्राप्त रोपे)'
                      : 'Track Rejection Loss Separately (Total Cost ÷ Received Plants)'}
                  </option>
                </select>
              </div>
              <div className="rounded-lg bg-green-50 border border-green-200 p-3 flex items-center justify-between text-xs">
                <span className="font-medium text-green-900">
                  {lang === 'mr' ? 'प्रति स्वीकृत रोप वास्तविक खर्च:' : 'Actual Landed Cost / Accepted Plant:'}
                </span>
                <span className="text-base font-bold font-mono tabular-nums text-green-800">
                  ₹{avgLandedCostPerPlant.toFixed(3)}
                </span>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between space-y-4">
              <div className="space-y-3">
                <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
                  {lang === 'mr' ? 'विभाग इ: पेमेंट आणि अंतिम पुष्टी' : 'Section E: Payment & Confirmation'}
                </h2>
                <div className="flex justify-between text-sm py-1 border-b border-slate-100">
                  <span className="text-slate-600">{lang === 'mr' ? 'एकूण खरेदी रक्कम' : 'Total Purchase Landed Cost'}</span>
                  <span className="font-bold font-mono tabular-nums text-slate-900 text-lg">{formatINR(plantTotal)}</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{tr('paidAmount', lang)} (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      max={plantTotal}
                      value={plantPur.paid_amount || ''}
                      onChange={(e) => setPlantPur({ ...plantPur, paid_amount: Math.max(0, Number(e.target.value)) })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">{tr('paymentMode', lang)}</label>
                    <select
                      value={plantPur.payment_mode}
                      onChange={(e) => setPlantPur({ ...plantPur, payment_mode: e.target.value })}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                    >
                      <option value="Cash">Cash</option>
                      <option value="UPI">UPI</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="Cheque">Cheque</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-between text-xs text-slate-600">
                  <span>{tr('balanceDue', lang)}</span>
                  <span className="font-mono tabular-nums font-semibold text-amber-700">
                    {formatINR(Math.max(0, plantTotal - plantPur.paid_amount))}
                  </span>
                </div>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-green-700 py-3 px-4 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50 min-h-[46px]"
              >
                {submitting
                  ? tr('loading', lang)
                  : lang === 'mr'
                    ? 'झाड खरेदी निश्चित करा व साठा तयार करा (PURCHASED)'
                    : 'Confirm Plant Purchase & Generate PURCHASED Stock'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* COMMON GENERAL PURCHASE FORM (Seeds, Growing Media, Fertilizers, Chemicals, Trays, Other) */}
      {subView === 'new_purchase' && (
        <form onSubmit={submitGeneralPurchase} className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <h2 className="text-sm font-bold text-slate-900">
            {lang === 'mr'
              ? 'बियाणे / खते / कोकोपीट / ट्रे / इतर साहित्य खरेदी'
              : 'Purchase Seeds, Growing Materials, Fertilizers, Chemicals, Trays & Materials'}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('date', lang)} *</label>
              <input
                type="date"
                required
                value={genPur.purchase_date}
                onChange={(e) => setGenPur({ ...genPur, purchase_date: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'mr' ? 'पुरवठादार *' : 'Supplier *'}
              </label>
              <div className="flex gap-2">
                <select
                  required
                  value={genPur.supplier_id}
                  onChange={(e) => setGenPur({ ...genPur, supplier_id: Number(e.target.value) })}
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white"
                >
                  <option value={0}>-- {lang === 'mr' ? 'पुरवठादार निवडा' : 'Select Supplier'} --</option>
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.mobile})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => setShowSupplierModal(true)}
                  className="rounded-lg border border-green-700 text-green-700 px-3 py-2 text-xs font-semibold hover:bg-green-50"
                >
                  +
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'mr' ? 'पुरवठादार बिल क्र.' : 'Supplier Invoice No.'}
              </label>
              <input
                type="text"
                value={genPur.supplier_invoice_no}
                onChange={(e) => setGenPur({ ...genPur, supplier_invoice_no: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">{lang === 'mr' ? 'खरेदी वस्तू' : 'Purchase Items'}</span>
              <button
                type="button"
                onClick={() =>
                  setGenItems([
                    ...genItems,
                    {
                      product_id: 0,
                      unit: '',
                      seed_packet_configuration_id: 0,
                      seed_packet_count: 0,
                      variety: '',
                      brand: '',
                      manufacturer: '',
                      lot_number: '',
                      batch_number: '',
                      mfg_date: '',
                      expiry_date: '',
                      qty_received: 0,
                      qty_accepted: 0,
                      rate_per_unit: 0,
                      discount: 0,
                      selling_price: 0,
                      storage_location: '',
                    },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{tr('addNew', lang)}</span>
              </button>
            </div>

            {genItems.map((it, idx) => (
              <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">{tr('product', lang)} *</label>
                  <select
                    required
                    value={it.product_id}
                    onChange={(e) => {
                      const pid = Number(e.target.value);
                      const p = generalProducts.find((x) => x.id === pid);
                      const packetConfig = p?.product_type === 'SEEDS'
                        ? activeSeedPacketConfigurations.find((configuration) => configuration.product_id === pid
                          && configuration.supplier_id === genPur.supplier_id)
                          ?? activeSeedPacketConfigurations.find((configuration) => configuration.product_id === pid)
                        : undefined;
                      const copy = [...genItems];
                      copy[idx] = {
                        ...it,
                        product_id: pid,
                        unit: packetConfig ? 'Packet' : p?.unit ?? '',
                        seed_packet_configuration_id: packetConfig?.id ?? 0,
                        seed_packet_count: 0,
                        variety: p?.variety ?? '',
                        brand: packetConfig?.brand ?? '',
                        expiry_date: packetConfig?.default_expiry_date ?? '',
                        rate_per_unit: packetConfig?.purchase_price_per_packet ?? p?.default_purchase_rate ?? 0,
                        selling_price: p?.default_selling_rate ?? 0,
                      };
                      setGenItems(copy);
                      if (packetConfig && packetConfig.supplier_id !== genPur.supplier_id) {
                        setGenPur({ ...genPur, supplier_id: packetConfig.supplier_id });
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value={0}>-- {lang === 'mr' ? 'साहित्य / बियाणे निवडा' : 'Select Item'} --</option>
                    {generalProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {lang === 'mr' && p.name_mr ? p.name_mr : p.name} ({getProductTypeLabel(p.product_type, lang)} · {p.unit})
                      </option>
                    ))}
                  </select>
                </div>
                {generalProducts.find((product) => product.id === it.product_id)?.product_type === 'SEEDS' ? (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {lang === 'mr' ? 'पॅकेट कॉन्फिगरेशन *' : 'Packet Configuration *'}
                    </label>
                    <select
                      required
                      value={it.seed_packet_configuration_id}
                      onChange={(e) => {
                        const configuration = activeSeedPacketConfigurations.find((item) => item.id === Number(e.target.value));
                        const copy = [...genItems];
                        copy[idx] = {
                          ...it,
                          seed_packet_configuration_id: configuration?.id ?? 0,
                          seed_packet_count: 0,
                          qty_received: 0,
                          qty_accepted: 0,
                          unit: 'Packet',
                          brand: configuration?.brand ?? '',
                          expiry_date: configuration?.default_expiry_date ?? '',
                          rate_per_unit: configuration?.purchase_price_per_packet ?? 0,
                        };
                        setGenItems(copy);
                        if (configuration && configuration.supplier_id !== genPur.supplier_id) {
                          setGenPur({ ...genPur, supplier_id: configuration.supplier_id });
                        }
                      }}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                    >
                      <option value={0}>-- {lang === 'mr' ? 'पॅकेट निवडा' : 'Select packet size'} --</option>
                      {activeSeedPacketConfigurations
                        .filter((configuration) => configuration.product_id === it.product_id)
                        .map((configuration) => (
                          <option key={configuration.id} value={configuration.id}>
                            {configuration.packet_weight_g} g · {formatNumber(configuration.seeds_per_packet)} seeds · {configuration.supplier_name}
                          </option>
                        ))}
                    </select>
                    {!activeSeedPacketConfigurations.some((configuration) => configuration.product_id === it.product_id) && (
                      <p className="mt-1 text-[11px] text-amber-700">
                        Configure this seed under Stock Management &gt; Seed Packets first.
                      </p>
                    )}
                  </div>
                ) : <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {lang === 'mr' ? 'खरेदी एकक' : 'Purchase Unit'}
                  </label>
                  <select
                    disabled={!generalProducts.find((product) => product.id === it.product_id)}
                    value={it.unit || generalProducts.find((product) => product.id === it.product_id)?.unit || ''}
                    onChange={(e) => {
                      const product = generalProducts.find((item) => item.id === it.product_id);
                      if (!product) return;
                      const factor = unitFactor(e.target.value, product.unit);
                      if (factor === null) {
                        notify('error', `No conversion is configured from ${e.target.value} to ${product.unit}.`);
                        return;
                      }
                      const copy = [...genItems];
                      copy[idx] = {
                        ...it,
                        unit: e.target.value,
                        rate_per_unit: Number((product.default_purchase_rate * factor).toFixed(2)),
                      };
                      setGenItems(copy);
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white disabled:bg-slate-100"
                  >
                    {getUnitOptions(unitConversions, generalProducts.find((product) => product.id === it.product_id)?.unit || '')
                      .map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
                  </select>
                </div>}
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {generalProducts.find((product) => product.id === it.product_id)?.product_type === 'SEEDS'
                    ? (lang === 'mr' ? 'पॅकेट संख्या *' : 'Packet Count *')
                    : `${tr('quantity', lang)} * (${it.unit || 'unit'})`}
                  </label>
                  <input
                    type="number"
                    step={generalProducts.find((product) => product.id === it.product_id)?.product_type === 'SEEDS' ? '1' : '0.01'}
                    min={generalProducts.find((product) => product.id === it.product_id)?.product_type === 'SEEDS' ? '1' : '0.01'}
                    required
                    value={it.qty_received || ''}
                    onChange={(e) => {
                      const q = Math.max(0, Number(e.target.value));
                      const copy = [...genItems];
                      copy[idx] = {
                        ...it,
                        qty_received: q,
                        qty_accepted: q,
                        seed_packet_count: generalProducts.find((product) => product.id === it.product_id)?.product_type === 'SEEDS' ? q : 0,
                      };
                      setGenItems(copy);
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {tr('rate', lang)} (₹ / {it.unit || 'unit'}) *
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={it.rate_per_unit || ''}
                    onChange={(e) => {
                      const copy = [...genItems];
                      copy[idx] = { ...it, rate_per_unit: Math.max(0, Number(e.target.value)) };
                      setGenItems(copy);
                    }}
                    readOnly={generalProducts.find((product) => product.id === it.product_id)?.product_type === 'SEEDS'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono bg-white read-only:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'कंपनी / ब्रँड' : 'Brand / Mfg'}</label>
                  <input
                    type="text"
                    value={it.brand}
                    onChange={(e) => {
                      const copy = [...genItems];
                      copy[idx] = { ...it, brand: e.target.value };
                      setGenItems(copy);
                    }}
                    readOnly={generalProducts.find((product) => product.id === it.product_id)?.product_type === 'SEEDS'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white read-only:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'लॉट / बॅच क्र.' : 'Lot / Batch No.'}</label>
                  <input
                    type="text"
                    value={it.lot_number}
                    onChange={(e) => {
                      const copy = [...genItems];
                      copy[idx] = { ...it, lot_number: e.target.value };
                      setGenItems(copy);
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'कालबाह्य तारीख' : 'Expiry Date'}</label>
                  <input
                    type="date"
                    value={it.expiry_date}
                    onChange={(e) => {
                      const copy = [...genItems];
                      copy[idx] = { ...it, expiry_date: e.target.value };
                      setGenItems(copy);
                    }}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  />
                </div>
                <div className="flex items-end justify-between gap-2">
                  <div className="flex-1">
                    <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'एकूण' : 'Item Total'}</label>
                    <div className="py-2 text-sm font-bold font-mono tabular-nums text-slate-900">
                      {formatINR(it.qty_received * it.rate_per_unit - it.discount)}
                    </div>
                    {activeSeedPacketConfigurations.find((configuration) => configuration.id === it.seed_packet_configuration_id) && (
                      <p className="text-[11px] text-slate-500">
                        {formatNumber(it.seed_packet_count * (activeSeedPacketConfigurations.find((configuration) => configuration.id === it.seed_packet_configuration_id)?.packet_weight_g ?? 0))} g ·{' '}
                        {formatNumber(it.seed_packet_count * (activeSeedPacketConfigurations.find((configuration) => configuration.id === it.seed_packet_configuration_id)?.seeds_per_packet ?? 0))} seeds
                      </p>
                    )}
                  </div>
                  {genItems.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setGenItems(genItems.filter((_, i) => i !== idx))}
                      className="text-red-600 p-2"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 pt-3 border-t border-slate-200 items-end">
            <div>
              <label className="block text-xs text-slate-600 mb-1">{lang === 'mr' ? 'वाहतूक / इतर खर्च (₹)' : 'Additional Charges (₹)'}</label>
              <input
                type="number"
                min="0"
                value={genPur.transport_charge || ''}
                onChange={(e) => setGenPur({ ...genPur, transport_charge: Math.max(0, Number(e.target.value)) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">{tr('paidAmount', lang)} (₹)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max={genTotal}
                value={genPur.paid_amount || ''}
                onChange={(e) => setGenPur({ ...genPur, paid_amount: Math.max(0, Number(e.target.value)) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">{tr('paymentMode', lang)}</label>
              <select
                value={genPur.payment_mode}
                onChange={(e) => setGenPur({ ...genPur, payment_mode: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Cheque">Cheque</option>
              </select>
            </div>
            <div className="flex flex-col items-end">
              <div className="text-xs text-slate-500">
                {tr('total', lang)}: <span className="font-bold font-mono text-base text-slate-900">{formatINR(genTotal)}</span>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="mt-2 w-full rounded-lg bg-green-700 py-2.5 px-4 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50"
              >
                {submitting ? tr('loading', lang) : tr('save', lang)}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* PURCHASE HISTORY */}
      {subView === 'purchase_history' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadAll()}
                placeholder={lang === 'mr' ? 'खरेदी क्र., पुरवठादार शोधा...' : 'Search purchase no., supplier...'}
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm"
              />
            </div>
            <button
              type="button"
              onClick={() =>
                exportToCsv(
                  'purchases.csv',
                  ['Purchase No', 'Type', 'Date', 'Supplier', 'Total', 'Paid', 'Pending', 'Status'],
                  purchases.map((p) => [p.purchase_number, p.purchase_type, p.purchase_date, p.supplier_name, p.total_amount, p.paid_amount, p.pending_amount, p.status])
                )
              }
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700"
            >
              {tr('exportCsv', lang)}
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">{lang === 'mr' ? 'खरेदी क्र.' : 'Purchase No.'}</th>
                    <th className="py-2.5 px-3 font-semibold">{tr('date', lang)}</th>
                    <th className="py-2.5 px-3 font-semibold">{lang === 'mr' ? 'पुरवठादार' : 'Supplier'}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{tr('total', lang)}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{tr('paid', lang)}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{tr('pending', lang)}</th>
                    <th className="py-2.5 px-3 font-semibold">{tr('status', lang)}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{tr('actions', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchases.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        {tr('noData', lang)}
                      </td>
                    </tr>
                  ) : (
                    purchases.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono text-xs font-semibold text-slate-900">
                          {p.purchase_number}
                          <div className="text-[11px] font-sans font-normal text-slate-500">{p.purchase_type}</div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-xs text-slate-600">{formatDate(p.purchase_date)}</td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">{p.supplier_name}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">{formatINR(p.total_amount)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-green-700">{formatINR(p.paid_amount)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">{formatINR(p.pending_amount)}</td>
                        <td className="py-2.5 px-3 text-xs">{getStatusLabel(p.status, lang)}</td>
                        <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openPurchaseDetail(p.id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-green-700"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{tr('view', lang)}</span>
                          </button>
                          {p.pending_amount > 0 && p.status !== 'CANCELLED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayPurchase(p);
                                setPayForm(purchasePaymentAttempts[p.id]?.form ?? {
                                  amount: p.pending_amount,
                                  payment_date: todayISO(),
                                  payment_mode: 'Cash',
                                  reference_no: '',
                                  notes: '',
                                });
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-green-700 hover:underline"
                            >
                              <CreditCard className="w-3.5 h-3.5" />
                              <span>{lang === 'mr' ? 'पैसे द्या' : 'Pay'}</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* PURCHASE RETURNS */}
      {subView === 'purchase_returns' && (
        <div className="space-y-5">
          <form onSubmit={submitPurchaseReturn} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">{tr('navPurchaseReturns', lang)}</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'मूळ खरेदी निवडा *' : 'Original Purchase *'}</label>
                <select
                  required
                  value={retForm.purchase_id}
                  onChange={(e) => handleReturnPurchaseSelect(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value={0}>-- Select Purchase --</option>
                  {purchases.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.purchase_number} · {p.supplier_name} ({formatDate(p.purchase_date)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'बॅच / उत्पादन *' : 'Product Batch *'}</label>
                <select
                  required
                  value={retForm.inventory_batch_id}
                  onChange={(e) => setRetForm({ ...retForm, inventory_batch_id: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value={0}>-- Select Item Batch --</option>
                  {retPurchaseItems.map((it) => (
                    <option key={String(it.id)} value={Number(it.inventory_batch_id)}>
                      {String(it.product_name)} ({String(it.batch_code)}) · Avail: {String(it.available_qty)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('quantity', lang)} *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={retForm.quantity}
                  onChange={(e) => setRetForm({ ...retForm, quantity: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('date', lang)}</label>
                <input
                  type="date"
                  value={retForm.return_date}
                  onChange={(e) => setRetForm({ ...retForm, return_date: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'परताव्याचे कारण *' : 'Return Reason *'}</label>
                <input
                  type="text"
                  required
                  value={retForm.reason}
                  onChange={(e) => setRetForm({ ...retForm, reason: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button type="submit" className="rounded-lg bg-green-700 px-5 py-2 text-sm font-semibold text-white">
                {tr('save', lang)}
              </button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Return No.</th>
                  <th className="py-2.5 px-3 font-semibold">{tr('date', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold">Supplier</th>
                  <th className="py-2.5 px-3 font-semibold">{tr('product', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{tr('quantity', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{tr('amount', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {returns.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      {tr('noData', lang)}
                    </td>
                  </tr>
                ) : (
                  returns.map((r) => (
                    <tr key={String(r.id)}>
                      <td className="py-2.5 px-3 font-mono text-xs">{String(r.return_number)}</td>
                      <td className="py-2.5 px-3 font-mono text-xs">{formatDate(String(r.return_date))}</td>
                      <td className="py-2.5 px-3">{String(r.supplier_name)}</td>
                      <td className="py-2.5 px-3">
                        {String(r.product_name)} ({String(r.batch_code)})
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">{String(r.quantity)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold">{formatINR(Number(r.total_amount))}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUPPLIERS & LEDGER */}
      {(subView === 'suppliers' || subView === 'supplier_ledger') && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Code</th>
                  <th className="py-2.5 px-3 font-semibold">{lang === 'mr' ? 'पुरवठादार नाव' : 'Supplier Name'}</th>
                  <th className="py-2.5 px-3 font-semibold">{tr('mobile', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold">{tr('village', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'एकूण खरेदी' : 'Total Purchases'}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{tr('paid', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{tr('pending', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{tr('actions', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {suppliers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      {tr('noData', lang)}
                    </td>
                  </tr>
                ) : (
                  suppliers.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="py-2.5 px-3 font-mono text-xs text-slate-600">{s.supplier_code}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">{s.name}</td>
                      <td className="py-2.5 px-3 font-mono text-xs">{s.mobile}</td>
                      <td className="py-2.5 px-3 text-xs text-slate-600">{[s.village, s.taluka, s.district].filter(Boolean).join(', ') || '—'}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(s.total_purchases)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-green-700">{formatINR(s.total_paid)}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-amber-700">{formatINR(s.pending_amount)}</td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          type="button"
                          onClick={() => openSupplierLedger(s.id)}
                          className="text-xs font-medium text-green-700 hover:underline"
                        >
                          {tr('navSupplierLedger', lang)}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* INLINE NEW SUPPLIER MODAL */}
      {showSupplierModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCreateSupplier} className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-4">
            <h2 className="text-base font-bold text-slate-900">{lang === 'mr' ? 'नवीन पुरवठादार नोंद' : 'Add New Supplier'}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'नाव *' : 'Supplier Name *'}</label>
                <input type="text" required value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('mobile', lang)} *</label>
                <input type="tel" required value={supForm.mobile} onChange={(e) => setSupForm({ ...supForm, mobile: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('village', lang)}</label>
                <input type="text" value={supForm.village} onChange={(e) => setSupForm({ ...supForm, village: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('taluka', lang)}</label>
                <input type="text" value={supForm.taluka} onChange={(e) => setSupForm({ ...supForm, taluka: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('district', lang)}</label>
                <input type="text" value={supForm.district} onChange={(e) => setSupForm({ ...supForm, district: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">GST Number</label>
                <input type="text" value={supForm.gst_number} onChange={(e) => setSupForm({ ...supForm, gst_number: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowSupplierModal(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">
                {tr('cancel', lang)}
              </button>
              <button type="submit" className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white">
                {tr('save', lang)}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* PURCHASE DETAIL & PRINT MODAL */}
      {detailPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl bg-white border border-slate-200 p-6 shadow-xl print-sheet space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 font-mono">{String(detailPurchase.purchase.purchase_number)}</h2>
                <p className="text-xs text-slate-500">
                  {String(detailPurchase.purchase.supplier_name)} · {formatDate(String(detailPurchase.purchase.purchase_date))}
                </p>
              </div>
              <div className="no-print flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-xs font-semibold text-white"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{tr('printPdf', lang)}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDetailPurchase(null)}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700"
                >
                  {tr('close', lang)}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2">Product / Batch</th>
                    <th className="py-2 px-2 text-right">Received</th>
                    <th className="py-2 px-2 text-right">Accepted</th>
                    <th className="py-2 px-2 text-right">Rejected</th>
                    <th className="py-2 px-2 text-right">Rate</th>
                    <th className="py-2 px-2 text-right">Landed Cost</th>
                    <th className="py-2 px-2 text-right">Item Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detailPurchase.items.map((it) => (
                    <tr key={String(it.id)}>
                      <td className="py-2 px-2">
                        <div className="font-medium text-slate-900">{String(it.product_name)}</div>
                        <div className="font-mono text-[11px] text-slate-500">{String(it.batch_code)}</div>
                      </td>
                      <td className="py-2 px-2 text-right font-mono">{formatNumber(Number(it.entered_qty_received) || Number(it.qty_received))} {String(it.entered_unit || it.unit || '')}</td>
                      <td className="py-2 px-2 text-right font-mono text-green-700 font-semibold">{formatNumber(Number(it.entered_qty_accepted) || Number(it.qty_accepted))} {String(it.entered_unit || it.unit || '')}</td>
                      <td className="py-2 px-2 text-right font-mono text-red-600">{formatNumber(Number(it.entered_qty_rejected) || Number(it.qty_rejected))} {String(it.entered_unit || it.unit || '')}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatINR(Number(it.rate_per_unit))} / {String(it.entered_unit || it.unit || '')}</td>
                      <td className="py-2 px-2 text-right font-mono font-semibold">₹{Number(it.landed_cost_per_unit).toFixed(3)}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatINR(Number(it.item_total))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 rounded-lg p-3 text-xs">
              <div>
                <div className="text-slate-500">Additional Charges</div>
                <div className="font-mono font-semibold">
                  {formatINR(
                    Number(detailPurchase.purchase.transport_charge) +
                      Number(detailPurchase.purchase.loading_charge) +
                      Number(detailPurchase.purchase.unloading_charge) +
                      Number(detailPurchase.purchase.packaging_charge)
                  )}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tr('total', lang)}</div>
                <div className="font-mono font-bold text-slate-900">{formatINR(Number(detailPurchase.purchase.total_amount))}</div>
              </div>
              <div>
                <div className="text-slate-500">{tr('paid', lang)}</div>
                <div className="font-mono font-semibold text-green-700">{formatINR(Number(detailPurchase.purchase.paid_amount))}</div>
              </div>
              <div>
                <div className="text-slate-500">{tr('pending', lang)}</div>
                <div className="font-mono font-semibold text-amber-700">{formatINR(Number(detailPurchase.purchase.pending_amount))}</div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUPPLIER PAYMENT MODAL */}
      {payPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={submitSupplierPayment} className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-4">
            <h2 className="text-base font-bold text-slate-900">
              {lang === 'mr' ? 'पुरवठादार पेमेंट नोंदवा' : 'Record Supplier Payment'} ({payPurchase.purchase_number})
            </h2>
            <p className="text-xs text-slate-600">
              {payPurchase.supplier_name} · {tr('pending', lang)}: <strong className="font-mono">{formatINR(payPurchase.pending_amount)}</strong>
            </p>
            {purchasePaymentAttempts[payPurchase.id] && <p className="text-xs text-amber-800">{lang === 'mr' ? 'पेमेंट स्थिती निश्चित करण्यासाठी त्याच विनंतीचा पुन्हा प्रयत्न करा.' : 'Retry the same request to safely confirm the payment status.'}</p>}
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('amount', lang)} (₹) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={payPurchase.pending_amount}
                  required
                  disabled={submitting || Boolean(purchasePaymentAttempts[payPurchase.id])}
                  value={payForm.amount}
                  onChange={(e) => setPayForm({ ...payForm, amount: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{tr('date', lang)}</label>
                  <input
                    type="date"
                    disabled={submitting || Boolean(purchasePaymentAttempts[payPurchase.id])}
                    value={payForm.payment_date}
                    onChange={(e) => setPayForm({ ...payForm, payment_date: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{tr('paymentMode', lang)}</label>
                  <select
                    disabled={submitting || Boolean(purchasePaymentAttempts[payPurchase.id])}
                    value={payForm.payment_mode}
                    onChange={(e) => setPayForm({ ...payForm, payment_mode: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Cheque">Cheque</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reference No.</label>
                <input
                  type="text"
                  maxLength={255}
                  disabled={submitting || Boolean(purchasePaymentAttempts[payPurchase.id])}
                  value={payForm.reference_no}
                  onChange={(e) => setPayForm({ ...payForm, reference_no: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" disabled={submitting} onClick={() => setPayPurchase(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm disabled:opacity-50">
                {tr('cancel', lang)}
              </button>
              <button type="submit" disabled={submitting} className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                {submitting ? 'Saving…' : tr('save', lang)}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SUPPLIER LEDGER MODAL */}
      {selectedSupplier && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">{selectedSupplier.supplier.name}</h2>
                <p className="text-xs text-slate-500">
                  {selectedSupplier.supplier.supplier_code} · {selectedSupplier.supplier.mobile} · {selectedSupplier.supplier.village}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSupplier(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium"
              >
                {tr('close', lang)}
              </button>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-bold text-slate-700">{tr('navPurchaseHistory', lang)}</h3>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2">Purchase No.</th>
                    <th className="py-2 px-2">{tr('date', lang)}</th>
                    <th className="py-2 px-2 text-right">{tr('total', lang)}</th>
                    <th className="py-2 px-2 text-right">{tr('paid', lang)}</th>
                    <th className="py-2 px-2 text-right">{tr('pending', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedSupplier.purchases.map((p) => (
                    <tr key={p.id}>
                      <td className="py-2 px-2 font-mono">{p.purchase_number}</td>
                      <td className="py-2 px-2 font-mono">{formatDate(p.purchase_date)}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatINR(p.total_amount)}</td>
                      <td className="py-2 px-2 text-right font-mono text-green-700">{formatINR(p.paid_amount)}</td>
                      <td className="py-2 px-2 text-right font-mono text-amber-700">{formatINR(p.pending_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <h3 className="text-xs font-bold text-slate-700 pt-2">{lang === 'mr' ? 'पेमेंट इतिहास' : 'Payment History'}</h3>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2">Payment No.</th>
                    <th className="py-2 px-2">{tr('date', lang)}</th>
                    <th className="py-2 px-2">Purchase</th>
                    <th className="py-2 px-2">Mode</th>
                    <th className="py-2 px-2 text-right">{tr('amount', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {selectedSupplier.payments.map((pay) => (
                    <tr key={String(pay.id)}>
                      <td className="py-2 px-2 font-mono">{String(pay.payment_number)}</td>
                      <td className="py-2 px-2 font-mono">{formatDate(String(pay.payment_date))}</td>
                      <td className="py-2 px-2 font-mono">{String(pay.purchase_number)}</td>
                      <td className="py-2 px-2">{String(pay.payment_mode)}</td>
                      <td className="py-2 px-2 text-right font-mono font-semibold">{formatINR(Number(pay.amount))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
