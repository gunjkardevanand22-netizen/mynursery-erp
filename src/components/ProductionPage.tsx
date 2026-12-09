import React, { useEffect, useState } from 'react';
import { Plus, Sprout, ArrowRight, RotateCcw, Eye } from 'lucide-react';
import { apiFetch, formatDate, formatINR, formatNumber, todayISO } from '../lib/api.ts';
import { getUnitFactor, getUnitOptions } from '../lib/unitConversions.ts';
import type { UnitConversionRule } from '../lib/unitConversions.ts';
import { getStatusLabel, tr, type Lang } from '../i18n/translations.ts';
import type { InventoryBatch, Product } from './StockAndProductsPage.tsx';

interface ProductionBatch {
  id: number;
  batch_code: string;
  sowing_date: string;
  seed_product_id: number;
  seed_product_name: string;
  seed_batch_code: string;
  seed_qty_used: number;
  seed_unit: string;
  crop_name: string;
  variety: string;
  target_product_name: string;
  tray_count: number;
  seeds_per_tray: number;
  total_seeds_used: number;
  expected_germination_date: string;
  expected_ready_date: string;
  actual_ready_date: string;
  stage: string;
  germinated_qty: number;
  not_germinated_qty: number;
  germination_rate: number;
  healthy_qty: number;
  weak_qty: number;
  dead_qty: number;
  damaged_qty: number;
  rejected_qty: number;
  final_ready_qty: number;
  total_material_cost: number;
  total_labour_cost: number;
  total_overhead_cost: number;
  total_batch_cost: number;
  cost_per_good_plant: number;
  ready_batch_id: number | null;
  ready_batch_code: string | null;
  ready_available_qty: number | null;
}

interface TrayCapacityMapping {
  tray_product_id: number;
  plant_product_id: number;
  capacity: number;
}

const STAGES = [
  'Planned',
  'Sowing Started',
  'Sowing Completed',
  'Germination',
  'Seedling Growing',
  'Transplanting',
  'Growing',
  'Ready for Sale',
  'Completed',
  'Cancelled',
];

export const ProductionPage: React.FC<{
  lang: Lang;
  subView: string;
  onSubViewChange: (sub: string) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ lang, subView, onSubViewChange, notify }) => {
  const [batches, setBatches] = useState<ProductionBatch[]>([]);
  const [stockBatches, setStockBatches] = useState<InventoryBatch[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [trayCapacities, setTrayCapacities] = useState<TrayCapacityMapping[]>([]);
  const [stageFilter, setStageFilter] = useState('');

  // Sowing Form
  const [sowingForm, setSowingForm] = useState({
    sowing_date: todayISO(),
    seed_batch_id: 0,
    crop_name: '',
    variety: '',
    target_product_id: 0,
    tray_batch_id: 0,
    tray_count: 0,
    seeds_per_tray: 104,
    expected_germination_date: '',
    expected_ready_date: '',
    stage: 'Sowing Completed',
    responsible_person: '',
    notes: '',
  });
  const [sowingMaterials, setSowingMaterials] = useState<Array<{ inventory_batch_id: number; quantity_used: number; unit: string }>>([]);
  const [unitConversions, setUnitConversions] = useState<UnitConversionRule[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Batch Detail Modal
  const [detail, setDetail] = useState<{
    batch: ProductionBatch;
    inputs: Array<Record<string, unknown>>;
    activities: Array<Record<string, unknown>>;
    labour: Array<Record<string, unknown>>;
    expenses: Array<Record<string, unknown>>;
  } | null>(null);

  const [progressForm, setProgressForm] = useState({
    stage: 'Germination',
    germinated_qty: 0,
    healthy_qty: 0,
    weak_qty: 0,
    dead_qty: 0,
    damaged_qty: 0,
    rejected_qty: 0,
    responsible_person: '',
    notes: '',
  });
  const [extraConsume, setExtraConsume] = useState({ inventory_batch_id: 0, quantity_used: 0, unit: '', notes: '' });
  const [transferForm, setTransferForm] = useState({
    final_ready_qty: 0,
    selling_price: 0,
    storage_location: '',
    ready_date: todayISO(),
  });

  const loadAll = async () => {
    try {
      const [pbRes, sbRes, prRes, capacityRes, conversionRes] = await Promise.all([
        apiFetch<{ batches: ProductionBatch[] }>(
          `/api/production/batches${stageFilter ? `?stage=${encodeURIComponent(stageFilter)}` : ''}`
        ),
        apiFetch<{ batches: InventoryBatch[] }>('/api/stock/batches'),
        apiFetch<{ products: Product[] }>('/api/products?active=1'),
        apiFetch<{ mappings: TrayCapacityMapping[] }>('/api/tray-capacities'),
        apiFetch<{ conversions: UnitConversionRule[] }>('/api/unit-conversions'),
      ]);
      setBatches(pbRes.batches);
      setStockBatches(sbRes.batches);
      setProducts(prRes.products);
      setTrayCapacities(capacityRes.mappings);
      setUnitConversions(conversionRes.conversions);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load production data');
    }
  };

  useEffect(() => {
    loadAll();
  }, [subView, stageFilter]);

  const seedBatches = stockBatches.filter(
    (b) => b.product_type === 'SEEDS' && b.available_qty > 0 && b.seed_packet_lot_id
  );
  const trayBatches = stockBatches.filter((b) => b.product_type === 'TRAYS_CONTAINERS' && b.available_qty > 0);
  const unitFactor = (fromUnit: string, toUnit: string) => getUnitFactor(unitConversions, fromUnit, toUnit);
  const materialBatches = stockBatches.filter(
    (b) => ['GROWING_MATERIALS', 'FERTILIZERS', 'CHEMICALS', 'OTHER_MATERIALS'].includes(b.product_type) && b.available_qty > 0
  );
  const selectedExtraBatch = materialBatches.find((batch) => batch.id === extraConsume.inventory_batch_id);
  const extraUnitFactor = selectedExtraBatch
    ? unitFactor(extraConsume.unit || selectedExtraBatch.unit, selectedExtraBatch.unit) ?? 1
    : 1;
  const plantTargetProducts = products.filter((p) => p.product_type === 'SEEDLINGS' || p.product_type === 'READY_PLANTS');
  const readyPlantBatches = stockBatches.filter((b) => b.product_type === 'READY_PLANTS' || b.product_type === 'SEEDLINGS');
  const selectedSeedBatch = seedBatches.find((batch) => batch.id === sowingForm.seed_batch_id);
  const totalSeedsRequired = sowingForm.tray_count * sowingForm.seeds_per_tray;
  const seedWeightRequiredGrams = selectedSeedBatch?.seed_packet_weight_g && selectedSeedBatch.seeds_per_packet
    ? Number((totalSeedsRequired * selectedSeedBatch.seed_packet_weight_g / selectedSeedBatch.seeds_per_packet).toFixed(8))
    : 0;
  const availableSeedCount = selectedSeedBatch?.seed_packet_weight_g && selectedSeedBatch.seeds_per_packet
    ? Math.floor(selectedSeedBatch.available_qty / selectedSeedBatch.seed_packet_weight_g * selectedSeedBatch.seeds_per_packet)
    : 0;
  const getMappedTrayCapacity = (trayBatchId: number, targetProductId: number) => {
    const trayBatch = trayBatches.find((batch) => batch.id === trayBatchId);
    if (!trayBatch || !targetProductId) return undefined;
    return trayCapacities.find(
      (mapping) => mapping.tray_product_id === trayBatch.product_id && mapping.plant_product_id === targetProductId
    )?.capacity;
  };

  const openDetail = async (id: number) => {
    try {
      const res = await apiFetch<{
        batch: ProductionBatch;
        inputs: Array<Record<string, unknown>>;
        activities: Array<Record<string, unknown>>;
        labour: Array<Record<string, unknown>>;
        expenses: Array<Record<string, unknown>>;
      }>(`/api/production/batches/${id}`);
      setDetail(res);
      setProgressForm({
        stage: res.batch.stage,
        germinated_qty: res.batch.germinated_qty,
        healthy_qty: res.batch.healthy_qty,
        weak_qty: res.batch.weak_qty,
        dead_qty: res.batch.dead_qty,
        damaged_qty: res.batch.damaged_qty,
        rejected_qty: res.batch.rejected_qty,
        responsible_person: '',
        notes: '',
      });
      setTransferForm({
        final_ready_qty: res.batch.healthy_qty,
        selling_price: 0,
        storage_location: '',
        ready_date: todayISO(),
      });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load batch');
    }
  };

  const handleCreateSowing = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSeedBatch || !Number.isSafeInteger(sowingForm.tray_count) || sowingForm.tray_count <= 0
      || !Number.isSafeInteger(sowingForm.seeds_per_tray) || sowingForm.seeds_per_tray <= 0) {
      notify('error', 'Select packet-based seed stock and enter positive whole tray and seed counts.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ batch: { id: number; batch_code: string } }>('/api/production/batches', {
        method: 'POST',
        body: JSON.stringify({
          ...sowingForm,
          materials: sowingMaterials.filter((m) => m.inventory_batch_id > 0 && m.quantity_used > 0),
        }),
      });
      notify('success', `${lang === 'mr' ? 'पेरणी बॅच तयार झाली:' : 'Sowing batch created:'} ${res.batch.batch_code}`);
      onSubViewChange('batches');
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to create sowing batch');
    } finally {
      setSubmitting(false);
    }
  };

  const handleProgressSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      await apiFetch(`/api/production/batches/${detail.batch.id}/progress`, {
        method: 'PUT',
        body: JSON.stringify(progressForm),
      });
      notify('success', lang === 'mr' ? 'बॅच प्रगती जतन केली.' : 'Batch stage & quality updated.');
      await openDetail(detail.batch.id);
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleConsumeExtra = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      await apiFetch(`/api/production/batches/${detail.batch.id}/consume`, {
        method: 'POST',
        body: JSON.stringify(extraConsume),
      });
      notify('success', lang === 'mr' ? 'साहित्य वापर नोंदवला.' : 'Material consumption recorded.');
      setExtraConsume({ inventory_batch_id: 0, quantity_used: 0, unit: '', notes: '' });
      await openDetail(detail.batch.id);
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Consumption failed');
    }
  };

  const handleReturnTrays = async (inputId: number, issuedQty: number) => {
    if (!detail) return;
    try {
      await apiFetch(`/api/production/batches/${detail.batch.id}/return-trays`, {
        method: 'POST',
        body: JSON.stringify({ production_input_id: inputId, returned_qty: issuedQty, damaged_qty: 0, lost_qty: 0 }),
      });
      notify('success', lang === 'mr' ? 'पुनर्वापर ट्रे उपलब्ध साठ्यात परत घेतले.' : 'Reusable trays returned to Available stock.');
      await openDetail(detail.batch.id);
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Tray return failed');
    }
  };

  const handleTransferReady = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    try {
      const res = await apiFetch<{ batch_code: string; cost_per_good_plant: number }>(
        `/api/production/batches/${detail.batch.id}/transfer-ready`,
        {
          method: 'POST',
          body: JSON.stringify(transferForm),
        }
      );
      notify(
        'success',
        `${lang === 'mr' ? 'तयार रोपे नर्सरी साठ्यात वर्ग झाली:' : 'Transferred to Nursery Produced Inventory:'} ${res.batch_code} (₹${res.cost_per_good_plant.toFixed(2)}/plant)`
      );
      await openDetail(detail.batch.id);
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Transfer failed');
    }
  };

  const tabs: Array<[string, string]> = [
    ['batches', tr('navProductionBatches', lang)],
    ['sowing', tr('navSowing', lang)],
    ['ready_plants', tr('navReadyPlants', lang)],
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{tr('navProduction', lang)}</h1>
          <p className="text-xs text-slate-500">
            {lang === 'mr'
              ? 'पेरणी, उगवण तपासणी, मटेरियल व मजुरी खर्च, आणि नर्सरी उत्पादित तैयार रोपे.'
              : 'Sowing batches, actual stock consumption, germination & quality tracking, batch costing, and Nursery Produced stock.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => onSubViewChange('sowing')}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-green-800 min-h-[40px]"
        >
          <Plus className="w-4 h-4" />
          <span>{tr('navSowing', lang)}</span>
        </button>
      </div>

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

      {/* NEW SOWING FORM */}
      {subView === 'sowing' && (
        <form onSubmit={handleCreateSowing} className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <h2 className="text-sm font-bold text-slate-900">{lang === 'mr' ? 'नवीन पेरणी नोंद (New Sowing Batch)' : 'New Sowing Batch Entry'}</h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'पेरणी तारीख *' : 'Sowing Date *'}</label>
              <input
                type="date"
                required
                value={sowingForm.sowing_date}
                onChange={(e) => setSowingForm({ ...sowingForm, sowing_date: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'बियाणे बॅच निवडा *' : 'Select Seed Batch *'}</label>
              <select
                required
                value={sowingForm.seed_batch_id}
                onChange={(e) => {
                  const bid = Number(e.target.value);
                  const b = seedBatches.find((x) => x.id === bid);
                  setSowingForm({
                    ...sowingForm,
                    seed_batch_id: bid,
                    crop_name: b?.product_name.replace(/ Seed.*/i, '') ?? sowingForm.crop_name,
                    variety: b?.variety ?? sowingForm.variety,
                  });
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white"
              >
                <option value={0}>-- {lang === 'mr' ? 'बियाणे साठा बॅच' : 'Select Seed Stock Batch'} --</option>
                {seedBatches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.product_name} ({b.batch_code}) · {formatNumber(b.available_qty)} g · {formatNumber(
                      Math.floor((b.available_qty / (b.seed_packet_weight_g ?? 1)) * (b.seeds_per_packet ?? 0))
                    )} seeds
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="h-full rounded-lg border border-green-200 bg-green-50 p-3">
                <p className="text-xs font-semibold text-green-900">
                  {lang === 'mr' ? 'स्वयंचलित बियाणे गणना' : 'Calculated Seed Consumption'}
                </p>
                <p className="mt-2 text-sm text-green-900">
                  {formatNumber(totalSeedsRequired)} seeds · {formatNumber(seedWeightRequiredGrams)} g
                </p>
                <p className="mt-1 text-[11px] text-green-800">
                  {lang === 'mr' ? 'उपलब्ध बिया:' : 'Available seeds:'} {formatNumber(availableSeedCount)}
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'पीक / रोपाचे नाव *' : 'Crop / Seedling Name *'}</label>
              <input
                type="text"
                required
                value={sowingForm.crop_name}
                onChange={(e) => setSowingForm({ ...sowingForm, crop_name: e.target.value })}
                placeholder="e.g. Tomato"
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('variety', lang)}</label>
              <input
                type="text"
                value={sowingForm.variety}
                onChange={(e) => setSowingForm({ ...sowingForm, variety: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'mr' ? 'तयार होणारे उत्पादन (Target Product) *' : 'Target Seedling / Plant Product *'}
              </label>
              <select
                required
                value={sowingForm.target_product_id}
                onChange={(e) => {
                  const targetProductId = Number(e.target.value);
                  const mappedCapacity = getMappedTrayCapacity(sowingForm.tray_batch_id, targetProductId);
                  setSowingForm({
                    ...sowingForm,
                    target_product_id: targetProductId,
                    ...(mappedCapacity !== undefined ? { seeds_per_tray: mappedCapacity } : {}),
                  });
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white"
              >
                <option value={0}>-- Select Target Plant/Seedling --</option>
                {plantTargetProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {lang === 'mr' && p.name_mr ? p.name_mr : p.name} ({getStatusLabel(p.product_type, lang)})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'ट्रे बॅच (ऐच्छिक)' : 'Tray Batch (Optional)'}</label>
              <select
                value={sowingForm.tray_batch_id}
                onChange={(e) => {
                  const trayBatchId = Number(e.target.value);
                  const mappedCapacity = getMappedTrayCapacity(trayBatchId, sowingForm.target_product_id);
                  setSowingForm({
                    ...sowingForm,
                    tray_batch_id: trayBatchId,
                    ...(mappedCapacity !== undefined ? { seeds_per_tray: mappedCapacity } : {}),
                  });
                }}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white"
              >
                <option value={0}>-- No Tray / Bed Sowing --</option>
                {trayBatches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.product_name} ({b.batch_code}) · Avail: {b.available_qty} {b.is_reusable ? '[Reusable]' : '[Disposable]'}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'ट्रे संख्या' : 'Number of Trays'}</label>
              <input
                type="number"
                min="1"
                max={detail?.batch.healthy_qty}
                step="1"
                required
                value={sowingForm.tray_count || ''}
                onChange={(e) => setSowingForm({ ...sowingForm, tray_count: Math.max(0, Number(e.target.value)) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {lang === 'mr' ? 'प्रत्येक ट्रे मधील बिया' : 'Seeds Per Tray'} (Total: {formatNumber(totalSeedsRequired)})
              </label>
              <input
                type="number"
                min="1"
                step="1"
                required
                value={sowingForm.seeds_per_tray || ''}
                onChange={(e) => setSowingForm({ ...sowingForm, seeds_per_tray: Math.max(0, Number(e.target.value)) })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono"
              />
              {getMappedTrayCapacity(sowingForm.tray_batch_id, sowingForm.target_product_id) !== undefined && (
                <p className="mt-1 text-[11px] text-green-700">
                  {lang === 'mr' ? 'ट्रे क्षमता मॅपिंगमधून भरले.' : 'Prefilled from the tray capacity mapping; you can adjust it.'}
                </p>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'अपेक्षित उगवण तारीख' : 'Expected Germination Date'}</label>
              <input
                type="date"
                value={sowingForm.expected_germination_date}
                onChange={(e) => setSowingForm({ ...sowingForm, expected_germination_date: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'अपेक्षित तयार तारीख' : 'Expected Ready Date'}</label>
              <input
                type="date"
                value={sowingForm.expected_ready_date}
                onChange={(e) => setSowingForm({ ...sowingForm, expected_ready_date: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'जबाबदार व्यक्ती' : 'Responsible Person'}</label>
              <input
                type="text"
                value={sowingForm.responsible_person}
                onChange={(e) => setSowingForm({ ...sowingForm, responsible_person: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
              />
            </div>
          </div>

          {/* Growing Materials Consumed */}
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">
                {lang === 'mr' ? 'वापरलेले वाढ माध्यम (कोकोपीट / माती / खत)' : 'Growing Materials & Media Consumed (Exact Batch Deduction)'}
              </span>
              <button
                type="button"
                onClick={() => setSowingMaterials([...sowingMaterials, { inventory_batch_id: 0, quantity_used: 0, unit: '' }])}
                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white"
              >
                + {lang === 'mr' ? 'साहित्य जोडा' : 'Add Material'}
              </button>
            </div>
            {sowingMaterials.map((m, i) => (
              <div key={i} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-center">
                <select
                  value={m.inventory_batch_id}
                  onChange={(e) => {
                    const cp = [...sowingMaterials];
                    const inventoryBatchId = Number(e.target.value);
                    const selectedBatch = materialBatches.find((batch) => batch.id === inventoryBatchId);
                    cp[i] = { ...cp[i], inventory_batch_id: inventoryBatchId, unit: selectedBatch?.unit ?? '' };
                    setSowingMaterials(cp);
                  }}
                  className="sm:col-span-2 rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value={0}>-- Select Material Batch --</option>
                  {materialBatches.map((mb) => (
                    <option key={mb.id} value={mb.id}>
                      {mb.product_name} ({mb.batch_code}) · Avail: {mb.available_qty} {mb.unit}
                    </option>
                  ))}
                </select>
                <select
                  disabled={!m.inventory_batch_id}
                  value={m.unit || materialBatches.find((batch) => batch.id === m.inventory_batch_id)?.unit || ''}
                  onChange={(e) => {
                    const cp = [...sowingMaterials];
                    cp[i] = { ...m, unit: e.target.value };
                    setSowingMaterials(cp);
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white disabled:bg-slate-100"
                >
                  {getUnitOptions(
                    unitConversions,
                    materialBatches.find((batch) => batch.id === m.inventory_batch_id)?.unit || ''
                  ).map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
                </select>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="Qty used"
                  value={m.quantity_used || ''}
                  onChange={(e) => {
                    const cp = [...sowingMaterials];
                    cp[i].quantity_used = Math.max(0, Number(e.target.value));
                    setSowingMaterials(cp);
                  }}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
            ))}
          </div>

          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-green-700 px-6 py-2.5 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50 min-h-[44px]"
            >
              {submitting
                ? tr('loading', lang)
                : lang === 'mr'
                  ? 'साठा वजा करून पेरणी बॅच निश्चित करा'
                  : 'Confirm Material Consumption & Start Batch'}
            </button>
          </div>
        </form>
      )}

      {/* PRODUCTION BATCHES LIST */}
      {subView === 'batches' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-xl p-3">
            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value)}
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="">{lang === 'mr' ? 'सर्व टप्पे' : 'All Stages'}</option>
              {STAGES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">{tr('batch', lang)}</th>
                    <th className="py-2.5 px-3 font-semibold">{lang === 'mr' ? 'पीक / रोप' : 'Crop & Target'}</th>
                    <th className="py-2.5 px-3 font-semibold">{lang === 'mr' ? 'टप्पा' : 'Stage'}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'उगवण %' : 'Germ %'}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'चांगली रोपे' : 'Healthy Qty'}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'एकूण खर्च' : 'Batch Cost'}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'प्रति रोप खर्च' : 'Cost/Plant'}</th>
                    <th className="py-2.5 px-3 font-semibold text-right">{tr('actions', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {batches.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        <Sprout className="w-8 h-8 mx-auto text-slate-300 mb-2" />
                        {tr('noData', lang)}
                      </td>
                    </tr>
                  ) : (
                    batches.map((b) => (
                      <tr key={b.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3">
                          <div className="font-mono text-xs font-semibold text-slate-900">{b.batch_code}</div>
                          <div className="text-[11px] font-mono text-slate-500">{formatDate(b.sowing_date)}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">
                            {b.crop_name} {b.variety ? `(${b.variety})` : ''}
                          </div>
                          <div className="text-xs text-slate-500">
                            {b.seed_qty_used} {b.seed_unit} · {b.tray_count} trays
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-xs font-medium text-green-800">{b.stage}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{b.germination_rate}%</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                          {formatNumber(b.final_ready_qty || b.healthy_qty, 0)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">{formatINR(b.total_batch_cost)}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {b.cost_per_good_plant > 0 ? formatINR(b.cost_per_good_plant) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => openDetail(b.id)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-green-700 hover:underline"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{lang === 'mr' ? 'व्यवस्थापित करा' : 'Manage'}</span>
                          </button>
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

      {/* READY PLANTS SOURCE COMPARISON */}
      {subView === 'ready_plants' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">
              {lang === 'mr'
                ? 'तयार झाडे आणि रोपे साठा (खरेदी vs नर्सरी उत्पादित)'
                : 'Ready Plants & Seedlings Stock (Purchased vs Nursery Produced)'}
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">{tr('batch', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold">{tr('product', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold">{tr('source', lang)}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'उपलब्ध' : 'Available'}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'खर्च / रोप' : 'Cost / Plant'}</th>
                  <th className="py-2.5 px-3 font-semibold text-right">{lang === 'mr' ? 'विक्री दर' : 'Sell Price'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {readyPlantBatches.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      {tr('noData', lang)}
                    </td>
                  </tr>
                ) : (
                  readyPlantBatches.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2.5 px-3 font-mono text-xs">{b.batch_code}</td>
                      <td className="py-2.5 px-3 font-medium text-slate-900">
                        {lang === 'mr' && b.product_name_mr ? b.product_name_mr : b.product_name}
                      </td>
                      <td className="py-2.5 px-3 text-xs font-semibold">
                        <span className={b.source === 'NURSERY_PRODUCED' ? 'text-green-700' : 'text-slate-700'}>
                          {getStatusLabel(b.source, lang)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold">{formatNumber(b.available_qty, 0)}</td>
                      <td className="py-2.5 px-3 text-right font-mono">{formatINR(b.unit_cost)}</td>
                      <td className="py-2.5 px-3 text-right font-mono">{formatINR(b.selling_price)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* BATCH DETAIL & COSTING / TRANSFER MODAL */}
      {detail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-xl bg-white border border-slate-200 p-5 sm:p-6 shadow-xl space-y-6">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900 font-mono">
                  {detail.batch.batch_code} — {detail.batch.crop_name}
                </h2>
                <p className="text-xs text-slate-500">
                  {formatDate(detail.batch.sowing_date)} · {detail.batch.stage} · {lang === 'mr' ? 'लक्ष्य:' : 'Target:'}{' '}
                  {detail.batch.target_product_name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium"
              >
                {tr('close', lang)}
              </button>
            </div>

            {/* Costing Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs">
              <div>
                <div className="text-slate-500">{lang === 'mr' ? 'साहित्य खर्च' : 'Materials Cost'}</div>
                <div className="font-mono font-bold text-slate-900">{formatINR(detail.batch.total_material_cost)}</div>
              </div>
              <div>
                <div className="text-slate-500">{lang === 'mr' ? 'मजुरी खर्च' : 'Labour Cost'}</div>
                <div className="font-mono font-bold text-slate-900">{formatINR(detail.batch.total_labour_cost)}</div>
              </div>
              <div>
                <div className="text-slate-500">{lang === 'mr' ? 'इतर खर्च' : 'Overheads'}</div>
                <div className="font-mono font-bold text-slate-900">{formatINR(detail.batch.total_overhead_cost)}</div>
              </div>
              <div>
                <div className="text-slate-500">{lang === 'mr' ? 'एकूण बॅच खर्च' : 'Total Batch Cost'}</div>
                <div className="font-mono font-bold text-green-800">{formatINR(detail.batch.total_batch_cost)}</div>
              </div>
              <div>
                <div className="text-slate-500">{lang === 'mr' ? 'प्रति चांगले रोप खर्च' : 'Cost / Good Plant'}</div>
                <div className="font-mono font-bold text-green-700 text-sm">
                  {detail.batch.cost_per_good_plant > 0 ? formatINR(detail.batch.cost_per_good_plant) : '—'}
                </div>
              </div>
            </div>

            {/* Germination, Quality & Stage Update */}
            <form onSubmit={handleProgressSave} className="border border-slate-200 rounded-xl p-4 space-y-3">
              <h3 className="text-xs font-bold text-slate-800">
                {lang === 'mr' ? 'टप्पा, उगवण आणि गुणवत्ता नोंद' : 'Stage, Germination & Quality Tracking'}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Stage</label>
                  <select
                    value={progressForm.stage}
                    onChange={(e) => setProgressForm({ ...progressForm, stage: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white"
                  >
                    {STAGES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Germinated Qty</label>
                  <input
                    type="number"
                    min="0"
                    value={progressForm.germinated_qty}
                    onChange={(e) => setProgressForm({ ...progressForm, germinated_qty: Number(e.target.value) })}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-green-800 font-semibold mb-1">Healthy Seedlings</label>
                  <input
                    type="number"
                    min="0"
                    value={progressForm.healthy_qty}
                    onChange={(e) => setProgressForm({ ...progressForm, healthy_qty: Number(e.target.value) })}
                    className="w-full rounded-lg border border-green-300 px-2.5 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Weak Seedlings</label>
                  <input
                    type="number"
                    min="0"
                    value={progressForm.weak_qty}
                    onChange={(e) => setProgressForm({ ...progressForm, weak_qty: Number(e.target.value) })}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-red-700 mb-1">Dead Seedlings</label>
                  <input
                    type="number"
                    min="0"
                    value={progressForm.dead_qty}
                    onChange={(e) => setProgressForm({ ...progressForm, dead_qty: Number(e.target.value) })}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-red-700 mb-1">Damaged / Rejected</label>
                  <input
                    type="number"
                    min="0"
                    value={progressForm.damaged_qty}
                    onChange={(e) => setProgressForm({ ...progressForm, damaged_qty: Number(e.target.value) })}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                  />
                </div>
                <div className="col-span-2 flex items-end justify-end">
                  <button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white">
                    {lang === 'mr' ? 'प्रगती अद्ययावत करा' : 'Save Progress & Recalculate Cost'}
                  </button>
                </div>
              </div>
            </form>

            {/* Consumed Materials + Reusable Tray Return */}
            <div className="border border-slate-200 rounded-xl p-4 space-y-3">
              <h3 className="text-xs font-bold text-slate-800">
                {lang === 'mr' ? 'बॅचमध्ये वापरलेले साहित्य व ट्रे' : 'Consumed Materials & Issued Trays'}
              </h3>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-1.5 px-2">Item / Batch</th>
                    <th className="py-1.5 px-2 text-right">Qty</th>
                    <th className="py-1.5 px-2 text-right">Cost</th>
                    <th className="py-1.5 px-2">Status</th>
                    <th className="py-1.5 px-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detail.inputs.map((inp) => (
                    <tr key={String(inp.id)}>
                      <td className="py-1.5 px-2">
                        {String(inp.product_name)} <span className="font-mono text-slate-500">({String(inp.batch_code)})</span>
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono">
                        {formatNumber(Number(inp.entered_quantity) || Number(inp.quantity_used))} {String(inp.entered_unit || inp.unit)}
                      </td>
                      <td className="py-1.5 px-2 text-right font-mono">{formatINR(Number(inp.total_cost))}</td>
                      <td className="py-1.5 px-2">{String(inp.tray_status)}</td>
                      <td className="py-1.5 px-2 text-right">
                        {Number(inp.is_reusable) === 1 && String(inp.tray_status) === 'ISSUED' && (
                          <button
                            type="button"
                            onClick={() => handleReturnTrays(Number(inp.id), Number(inp.quantity_used))}
                            className="inline-flex items-center gap-1 text-green-700 font-semibold hover:underline"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{lang === 'mr' ? 'ट्रे परत करा' : 'Return Trays'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <form onSubmit={handleConsumeExtra} className="grid grid-cols-1 sm:grid-cols-5 gap-2 pt-2 border-t border-slate-100">
                <select
                  value={extraConsume.inventory_batch_id}
                  onChange={(e) => {
                    const inventoryBatchId = Number(e.target.value);
                    const batch = materialBatches.find((item) => item.id === inventoryBatchId);
                    setExtraConsume({ ...extraConsume, inventory_batch_id: inventoryBatchId, unit: batch?.unit ?? '' });
                  }}
                  className="sm:col-span-2 rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white"
                >
                  <option value={0}>+ Add Fertilizer / Chemical / Media Consumption...</option>
                  {materialBatches.map((mb) => (
                    <option key={mb.id} value={mb.id}>
                      {mb.product_name} ({mb.batch_code}) · Avail: {mb.available_qty} {mb.unit}
                    </option>
                  ))}
                </select>
                <select
                  disabled={!selectedExtraBatch}
                  value={extraConsume.unit || selectedExtraBatch?.unit || ''}
                  onChange={(e) => setExtraConsume({ ...extraConsume, unit: e.target.value })}
                  className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs bg-white disabled:bg-slate-100"
                >
                  {getUnitOptions(unitConversions, selectedExtraBatch?.unit || '')
                    .map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
                </select>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  max={selectedExtraBatch ? selectedExtraBatch.available_qty / extraUnitFactor : undefined}
                  placeholder="Qty"
                  value={extraConsume.quantity_used || ''}
                  onChange={(e) => setExtraConsume({ ...extraConsume, quantity_used: Number(e.target.value) })}
                  className="rounded-lg border border-slate-300 px-2.5 py-2 text-xs font-mono"
                />
                <button type="submit" className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold hover:bg-slate-100">
                  {lang === 'mr' ? 'वापर जोडा' : 'Consume Stock'}
                </button>
              </form>
            </div>

            {/* Transfer to Ready Plants Inventory (NURSERY_PRODUCED) */}
            {!detail.batch.ready_batch_id ? (
              <form onSubmit={handleTransferReady} className="bg-green-50 border border-green-200 rounded-xl p-4 space-y-3">
                <h3 className="text-xs font-bold text-green-900">
                  {lang === 'mr'
                    ? 'विक्रीसाठी तयार रोपे इन्व्हेंटरीमध्ये वर्ग करा (NURSERY PRODUCED)'
                    : 'Transfer Saleable Plants to Ready Plants Inventory (Source: NURSERY_PRODUCED)'}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                  <div>
                    <label className="block text-[11px] font-medium text-green-900 mb-1">Final Saleable Qty *</label>
                    <input
                      type="number"
                      min="1"
                      required
                      value={transferForm.final_ready_qty || ''}
                      onChange={(e) => setTransferForm({ ...transferForm, final_ready_qty: Number(e.target.value) })}
                      className="w-full rounded-lg border border-green-300 bg-white px-2.5 py-2 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-green-900 mb-1">Selling Price / Plant (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={transferForm.selling_price || ''}
                      onChange={(e) => setTransferForm({ ...transferForm, selling_price: Number(e.target.value) })}
                      className="w-full rounded-lg border border-green-300 bg-white px-2.5 py-2 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-green-900 mb-1">Location</label>
                    <input
                      type="text"
                      value={transferForm.storage_location}
                      onChange={(e) => setTransferForm({ ...transferForm, storage_location: e.target.value })}
                      placeholder="Shade Net 1"
                      className="w-full rounded-lg border border-green-300 bg-white px-2.5 py-2 text-xs"
                    />
                  </div>
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-xs font-semibold text-white hover:bg-green-800 min-h-[36px]"
                  >
                    <span>{lang === 'mr' ? 'तयार साठ्यात वर्ग करा' : 'Transfer Ready Stock'}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </form>
            ) : (
              <div className="rounded-xl bg-green-50 border border-green-200 p-3 text-xs text-green-900 flex items-center justify-between">
                <span>
                  {lang === 'mr' ? 'नर्सरी उत्पादित साठ्यात वर्ग केलेली बॅच:' : 'Transferred to Nursery Produced Stock Batch:'}{' '}
                  <strong className="font-mono">{detail.batch.ready_batch_code}</strong>
                </span>
                <span className="font-mono font-semibold">
                  Avail: {detail.batch.ready_available_qty} · Cost: {formatINR(detail.batch.cost_per_good_plant)}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
