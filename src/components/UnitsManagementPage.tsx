import React, { useEffect, useState } from 'react';
import { Ruler, Plus, RefreshCw, ArrowRightLeft, Boxes, ArrowLeft, Pencil, Power } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { Lang } from '../i18n/translations.ts';

interface UnitRow {
  id: number;
  code: string;
  name: string;
  abbreviation: string;
  dimension: string;
  is_active: number;
}

interface ConversionRow {
  id: number;
  from_name: string;
  from_code: string;
  to_name: string;
  to_code: string;
  factor: number;
}

interface ProductOption {
  id: number;
  name: string;
  product_type: string;
}

interface CapacityRow {
  id: number;
  tray_name: string;
  plant_name: string;
  capacity: number;
  notes: string;
}

export const UnitsManagementPage: React.FC<{
  lang: Lang;
  onBack: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ lang, onBack, notify }) => {
  const [units, setUnits] = useState<UnitRow[]>([]);
  const [conversions, setConversions] = useState<ConversionRow[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [capacities, setCapacities] = useState<CapacityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingUnitId, setEditingUnitId] = useState<number | null>(null);
  const [unitForm, setUnitForm] = useState({ code: '', name: '', abbreviation: '', dimension: 'COUNT' });
  const [conversionForm, setConversionForm] = useState({ from_unit_id: 0, to_unit_id: 0, factor: 1 });
  const [capacityForm, setCapacityForm] = useState({ tray_product_id: 0, plant_product_id: 0, capacity: 1, notes: '' });
  const isMr = lang === 'mr';

  const loadData = async () => {
    setLoading(true);
    try {
      const [unitResult, conversionResult, productResult, capacityResult] = await Promise.all([
        apiFetch<{ units: UnitRow[] }>('/api/units'),
        apiFetch<{ conversions: ConversionRow[] }>('/api/unit-conversions'),
        apiFetch<{ products: ProductOption[] }>('/api/products?active=1'),
        apiFetch<{ mappings: CapacityRow[] }>('/api/tray-capacities'),
      ]);
      setUnits(unitResult.units);
      setConversions(conversionResult.conversions);
      setProducts(productResult.products);
      setCapacities(capacityResult.mappings);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Failed to load unit settings.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const saveUnit = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiFetch(editingUnitId ? `/api/units/${editingUnitId}` : '/api/units', {
        method: editingUnitId ? 'PUT' : 'POST',
        body: JSON.stringify(unitForm),
      });
      setUnitForm({ code: '', name: '', abbreviation: '', dimension: 'COUNT' });
      setEditingUnitId(null);
      notify('success', isMr ? 'एकक जतन केले.' : editingUnitId ? 'Unit updated.' : 'Unit created.');
      await loadData();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Unit could not be saved.');
    }
  };

  const toggleUnitActive = async (unit: UnitRow) => {
    try {
      await apiFetch(`/api/units/${unit.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...unit, is_active: unit.is_active ? 0 : 1 }),
      });
      notify('success', unit.is_active ? 'Unit deactivated.' : 'Unit activated.');
      await loadData();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Unit status could not be changed.');
    }
  };

  const saveConversion = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiFetch('/api/unit-conversions', { method: 'POST', body: JSON.stringify(conversionForm) });
      notify('success', isMr ? 'रूपांतरण नियम जतन केला.' : 'Conversion rule saved.');
      await loadData();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Conversion could not be saved.');
    }
  };

  const saveCapacity = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiFetch('/api/tray-capacities', { method: 'POST', body: JSON.stringify(capacityForm) });
      setCapacityForm({ tray_product_id: 0, plant_product_id: 0, capacity: 1, notes: '' });
      notify('success', isMr ? 'ट्रे क्षमता जतन केली.' : 'Tray capacity saved.');
      await loadData();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Tray capacity could not be saved.');
    }
  };

  const inputClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-green-700 focus:outline-none';
  const labelClass = 'mb-1 block text-xs font-semibold text-slate-600';
  const activeUnits = units.filter((unit) => unit.is_active);

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-green-50 text-green-800"><Ruler className="h-5 w-5" /></span>
            <h2 className="text-xl font-bold text-slate-900">{isMr ? 'एकक आणि रूपांतरण' : 'Units & Conversions'}</h2>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {isMr ? 'उत्पादन एकके, विक्री रूपांतरणे आणि रोप ट्रे क्षमता व्यवस्थापित करा.' : 'Manage product units, order conversions, and seedling tray capacities.'}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onBack} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <ArrowLeft className="h-4 w-4" /> {isMr ? 'साठ्याकडे परत' : 'Back to stock'}
          </button>
          <button type="button" onClick={() => void loadData()} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> {isMr ? 'रीफ्रेश' : 'Refresh'}
          </button>
        </div>
      </header>

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          [isMr ? 'सक्रिय एकके' : 'Active units', activeUnits.length, Ruler],
          [isMr ? 'रूपांतरण नियम' : 'Conversion rules', conversions.length, ArrowRightLeft],
          [isMr ? 'ट्रे क्षमता' : 'Tray mappings', capacities.length, Boxes],
        ].map(([label, value, Icon]) => {
          const MetricIcon = Icon as typeof Ruler;
          return (
            <div key={String(label)} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-50 text-slate-600"><MetricIcon className="h-5 w-5" /></span>
              <div><p className="text-xs text-slate-500">{String(label)}</p><p className="text-xl font-bold tabular-nums text-slate-900">{String(value)}</p></div>
            </div>
          );
        })}
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-base font-bold text-slate-900">{isMr ? 'एकक मास्टर' : 'Units master'}</h3>
          <p className="mt-1 text-xs text-slate-500">{isMr ? 'प्रत्येक कोड या नर्सरीमध्ये अद्वितीय असावा.' : 'Unit codes must be unique within this nursery.'}</p>
          <form onSubmit={saveUnit} className="mt-4 grid gap-3 sm:grid-cols-2">
            <label><span className={labelClass}>{isMr ? 'एकक कोड' : 'Unit code'}</span><input required maxLength={64} disabled={editingUnitId !== null} value={unitForm.code} onChange={(e) => setUnitForm({ ...unitForm, code: e.target.value })} placeholder="e.g. tray" className={`${inputClass} disabled:bg-slate-100`} /></label>
            <label><span className={labelClass}>{isMr ? 'नाव' : 'Name'}</span><input required maxLength={128} value={unitForm.name} onChange={(e) => setUnitForm({ ...unitForm, name: e.target.value })} placeholder="e.g. Seedling Tray" className={inputClass} /></label>
            <label><span className={labelClass}>{isMr ? 'संक्षेप' : 'Abbreviation'}</span><input maxLength={32} value={unitForm.abbreviation} onChange={(e) => setUnitForm({ ...unitForm, abbreviation: e.target.value })} placeholder="Tray" className={inputClass} /></label>
            <label><span className={labelClass}>{isMr ? 'मापन प्रकार' : 'Dimension'}</span><select value={unitForm.dimension} onChange={(e) => setUnitForm({ ...unitForm, dimension: e.target.value })} className={inputClass}><option value="COUNT">Count</option><option value="MASS">Mass</option><option value="VOLUME">Volume</option><option value="LENGTH">Length</option><option value="PACKAGING">Packaging</option></select></label>
            <div className="sm:col-span-2 flex gap-2"><button type="submit" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white hover:bg-green-800"><Plus className="h-4 w-4" />{editingUnitId ? (isMr ? 'एकक अपडेट करा' : 'Update unit') : (isMr ? 'एकक जोडा' : 'Add unit')}</button>{editingUnitId !== null && <button type="button" onClick={() => { setEditingUnitId(null); setUnitForm({ code: '', name: '', abbreviation: '', dimension: 'COUNT' }); }} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium">{isMr ? 'संपादन रद्द करा' : 'Cancel edit'}</button>}</div>
          </form>
          <div className="mt-5 max-h-60 overflow-auto rounded-lg border border-slate-100">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-500"><tr><th className="p-2.5">Code</th><th className="p-2.5">Name</th><th className="p-2.5">Abbreviation</th><th className="p-2.5">Type</th><th className="p-2.5">Status / actions</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{units.map((unit) => <tr key={unit.id}><td className="p-2.5 font-mono">{unit.code}</td><td className="p-2.5 font-medium text-slate-800">{unit.name}</td><td className="p-2.5">{unit.abbreviation}</td><td className="p-2.5">{unit.dimension}</td><td className="p-2.5"><div className="flex items-center gap-2"><span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${unit.is_active ? 'bg-green-50 text-green-800' : 'bg-slate-100 text-slate-500'}`}>{unit.is_active ? 'Active' : 'Inactive'}</span><button type="button" onClick={() => { setEditingUnitId(unit.id); setUnitForm({ code: unit.code, name: unit.name, abbreviation: unit.abbreviation, dimension: unit.dimension }); }} aria-label={`Edit ${unit.name}`} className="rounded p-1.5 text-slate-600 hover:bg-slate-100"><Pencil className="h-3.5 w-3.5" /></button><button type="button" onClick={() => void toggleUnitActive(unit)} aria-label={`${unit.is_active ? 'Deactivate' : 'Activate'} ${unit.name}`} className="rounded p-1.5 text-slate-600 hover:bg-slate-100"><Power className="h-3.5 w-3.5" /></button></div></td></tr>)}</tbody>
              {!loading && units.length === 0 && <tbody><tr><td colSpan={5} className="p-4 text-center text-slate-500">{isMr ? 'एकके उपलब्ध नाहीत.' : 'No units found.'}</td></tr></tbody>}
            </table>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-base font-bold text-slate-900">{isMr ? 'रूपांतरण नियम' : 'Conversion rules'}</h3>
          <p className="mt-1 text-xs text-slate-500">{isMr ? 'एककापासून दुसऱ्या एककात किती प्रमाण होते ते नोंदवा. पॅकेट आणि नग यांचे स्पष्ट रूपांतरणही करता येते.' : 'Define how many target units equal one source unit, including explicit package-to-count conversions.'}</p>
          <form onSubmit={saveConversion} className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto_1fr]">
            <label><span className={labelClass}>From unit</span><select required value={conversionForm.from_unit_id || ''} onChange={(e) => setConversionForm({ ...conversionForm, from_unit_id: Number(e.target.value) })} className={inputClass}><option value="">Select</option>{activeUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.name} ({unit.abbreviation})</option>)}</select></label>
            <span className="hidden items-end justify-center pb-3 text-slate-400 sm:flex"><ArrowRightLeft className="h-4 w-4" /></span>
            <label><span className={labelClass}>To unit</span><select required value={conversionForm.to_unit_id || ''} onChange={(e) => setConversionForm({ ...conversionForm, to_unit_id: Number(e.target.value) })} className={inputClass}><option value="">Select</option>{activeUnits.map((unit) => <option key={unit.id} value={unit.id}>{unit.name} ({unit.abbreviation})</option>)}</select></label>
            <label className="sm:col-span-2"><span className={labelClass}>1 from unit = how many to units?</span><input type="number" step="0.0001" min="0.0001" required value={conversionForm.factor} onChange={(e) => setConversionForm({ ...conversionForm, factor: Number(e.target.value) })} className={inputClass} /></label>
            <div className="sm:col-span-3"><button type="submit" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white hover:bg-slate-800"><Plus className="h-4 w-4" />{isMr ? 'नियम जतन करा' : 'Save conversion'}</button></div>
          </form>
          <div className="mt-5 space-y-2">
            {conversions.map((conversion) => <div key={conversion.id} className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 px-3 py-2.5 text-xs"><span className="font-medium text-slate-800">{conversion.from_name} <span className="text-slate-400">→</span> {conversion.to_name}</span><span className="font-mono text-slate-600">1 {conversion.from_code} = {conversion.factor} {conversion.to_code}</span></div>)}
            {!loading && conversions.length === 0 && <p className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">{isMr ? 'अजून रूपांतरण नियम नाहीत.' : 'No conversions configured yet.'}</p>}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 xl:col-span-2">
          <h3 className="text-base font-bold text-slate-900">{isMr ? 'ट्रे क्षमता मॅपिंग' : 'Tray capacity mapping'}</h3>
          <p className="mt-1 text-xs text-slate-500">{isMr ? 'एका ट्रेमध्ये किती रोपे बसतात ते निश्चित करा.' : 'Define the number of plants a tray holds for each plant product.'}</p>
          <form onSubmit={saveCapacity} className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label><span className={labelClass}>Tray product</span><select required value={capacityForm.tray_product_id || ''} onChange={(e) => setCapacityForm({ ...capacityForm, tray_product_id: Number(e.target.value) })} className={inputClass}><option value="">Select tray</option>{products.filter((product) => product.product_type === 'TRAYS_CONTAINERS').map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
            <label><span className={labelClass}>Plant product</span><select required value={capacityForm.plant_product_id || ''} onChange={(e) => setCapacityForm({ ...capacityForm, plant_product_id: Number(e.target.value) })} className={inputClass}><option value="">Select plant</option>{products.filter((product) => ['READY_PLANTS', 'SEEDLINGS'].includes(product.product_type)).map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</select></label>
            <label><span className={labelClass}>Plants per tray</span><input type="number" min="0.0001" step="0.0001" required value={capacityForm.capacity} onChange={(e) => setCapacityForm({ ...capacityForm, capacity: Number(e.target.value) })} className={inputClass} /></label>
            <div className="flex items-end"><button type="submit" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white hover:bg-green-800"><Plus className="h-4 w-4" />Save mapping</button></div>
          </form>
          <div className="mt-5 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {capacities.map((mapping) => <div key={mapping.id} className="rounded-lg border border-slate-100 p-3"><p className="text-sm font-semibold text-slate-800">{mapping.tray_name} <span className="font-normal text-slate-400">holds</span> {mapping.plant_name}</p><p className="mt-1 text-xs text-slate-500">{mapping.capacity} plants per tray</p>{mapping.notes && <p className="mt-1 text-xs text-slate-400">{mapping.notes}</p>}</div>)}
            {!loading && capacities.length === 0 && <p className="text-xs text-slate-500">{isMr ? 'ट्रे क्षमता जोडलेली नाही.' : 'No tray capacities configured yet.'}</p>}
          </div>
        </section>
      </div>
    </div>
  );
};
