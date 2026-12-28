import React, { useEffect, useMemo, useState } from 'react';
import { Pencil, Plus, RotateCcw, X } from 'lucide-react';
import { apiFetch, formatDate, formatINR } from '../lib/api.ts';
import type { Lang } from '../i18n/translations.ts';
import type { AuthUser } from './LoginScreen.tsx';
import type { Product } from './StockAndProductsPage.tsx';

interface Supplier {
  id: number;
  name: string;
  mobile: string;
}

interface SeedPacketConfiguration {
  id: number;
  product_id: number;
  seed_name: string;
  seed_name_mr: string;
  variety: string;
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

interface SeedPacketLot {
  id: number;
  configuration_id: number;
  inventory_batch_id: number;
  batch_code: string;
  purchase_number: string | null;
  seed_name: string;
  seed_name_mr: string;
  variety: string;
  crop_name: string;
  brand: string;
  supplier_name: string | null;
  packets_purchased: number;
  packet_weight_g: number;
  seeds_per_packet: number;
  purchase_price_per_packet: number;
  expiry_date: string;
  availablePackets: number;
  openPacketWeightGrams: number;
  totalAvailableWeightGrams: number;
  totalAvailableSeeds: number;
  seedsConsumed: number;
  remainingSeeds: number;
}

interface SeedPacketTransaction {
  id: number;
  transaction_type: string;
  seed_count: number;
  weight_g: number;
  direction: 'IN' | 'OUT';
  reference_type: string;
  reference_id: number | null;
  notes: string;
  created_at: string;
  seed_name: string;
  crop_name: string;
  brand: string;
  batch_code: string;
}

interface ConfigurationForm {
  product_id: number;
  crop_name: string;
  brand: string;
  packet_weight_g: number;
  seeds_per_packet: number;
  purchase_price_per_packet: number;
  supplier_id: number;
  default_expiry_date: string;
}

const EMPTY_FORM: ConfigurationForm = {
  product_id: 0,
  crop_name: '',
  brand: '',
  packet_weight_g: 50,
  seeds_per_packet: 0,
  purchase_price_per_packet: 0,
  supplier_id: 0,
  default_expiry_date: '',
};

export const SeedPacketsManagementPage: React.FC<{
  user: AuthUser;
  lang: Lang;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ user, lang, notify }) => {
  const isMr = lang === 'mr';
  const isAdmin = user.role === 'nursery_admin' || user.role === 'nursery_manager';
  const text = (en: string, mr: string) => isMr ? mr : en;
  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [configurations, setConfigurations] = useState<SeedPacketConfiguration[]>([]);
  const [stock, setStock] = useState<SeedPacketLot[]>([]);
  const [transactions, setTransactions] = useState<SeedPacketTransaction[]>([]);
  const [form, setForm] = useState<ConfigurationForm>(EMPTY_FORM);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const seedProducts = useMemo(
    () => products.filter((product) => product.product_type === 'SEEDS' && product.unit.trim().toLowerCase() === 'gram'),
    [products]
  );
  const seedsPerGram = form.packet_weight_g > 0 ? form.seeds_per_packet / form.packet_weight_g : 0;

  const loadData = async () => {
    setLoading(true);
    try {
      const [productResult, supplierResult, configResult, stockResult, transactionResult] = await Promise.all([
        apiFetch<{ products: Product[] }>('/api/products?active=1'),
        apiFetch<{ suppliers: Supplier[] }>('/api/suppliers'),
        apiFetch<{ configurations: SeedPacketConfiguration[] }>('/api/seed-packets/configurations'),
        apiFetch<{ stock: SeedPacketLot[] }>('/api/seed-packets/stock'),
        apiFetch<{ transactions: SeedPacketTransaction[] }>('/api/seed-packets/transactions'),
      ]);
      setProducts(productResult.products);
      setSuppliers(supplierResult.suppliers);
      setConfigurations(configResult.configurations);
      setStock(stockResult.stock);
      setTransactions(transactionResult.transactions);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Seed packet data could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const resetForm = () => {
    setForm(EMPTY_FORM);
    setEditingId(null);
  };

  const saveConfiguration = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!isAdmin) return;
    setSaving(true);
    try {
      await apiFetch(editingId
        ? `/api/seed-packets/configurations/${editingId}`
        : '/api/seed-packets/configurations', {
        method: editingId ? 'PUT' : 'POST',
        body: JSON.stringify(form),
      });
      notify('success', text('Seed packet configuration saved.', 'बियाणे पॅकेट रचना जतन झाली.'));
      resetForm();
      await loadData();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Seed packet configuration could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const editConfiguration = (configuration: SeedPacketConfiguration) => {
    setEditingId(configuration.id);
    setForm({
      product_id: configuration.product_id,
      crop_name: configuration.crop_name,
      brand: configuration.brand,
      packet_weight_g: Number(configuration.packet_weight_g),
      seeds_per_packet: Number(configuration.seeds_per_packet),
      purchase_price_per_packet: Number(configuration.purchase_price_per_packet),
      supplier_id: configuration.supplier_id,
      default_expiry_date: configuration.default_expiry_date || '',
    });
  };

  const toggleConfiguration = async (configuration: SeedPacketConfiguration) => {
    try {
      await apiFetch(`/api/seed-packets/configurations/${configuration.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          product_id: configuration.product_id,
          crop_name: configuration.crop_name,
          brand: configuration.brand,
          packet_weight_g: configuration.packet_weight_g,
          seeds_per_packet: configuration.seeds_per_packet,
          purchase_price_per_packet: configuration.purchase_price_per_packet,
          supplier_id: configuration.supplier_id,
          default_expiry_date: configuration.default_expiry_date,
          is_active: !configuration.is_active,
        }),
      });
      notify('success', text(
        configuration.is_active ? 'Configuration deactivated.' : 'Configuration activated.',
        configuration.is_active ? 'पॅकेट रचना बंद केली.' : 'पॅकेट रचना सुरू केली.'
      ));
      await loadData();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Configuration status could not be changed.');
    }
  };

  const inputClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-green-700 focus:outline-none';
  const labelClass = 'mb-1 block text-xs font-semibold text-slate-600';

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{text('Seed Packets', 'बियाणे पॅकेट')}</h1>
          <p className="mt-1 text-sm text-slate-500">{text(
            'Configure pack sizes once; packet purchases, seed counts, and gram stock are calculated from each configuration.',
            'पॅकेट आकार एकदा सेट करा; खरेदी, बियाणे संख्या आणि ग्रॅममधील साठा आपोआप मोजला जातो.'
          )}</p>
        </div>
        <button type="button" onClick={() => void loadData()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-700">
          <RotateCcw className="h-4 w-4" />{text('Refresh', 'रीफ्रेश')}
        </button>
      </header>

      {isAdmin && (
        <form onSubmit={saveConfiguration} className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold text-slate-900">{editingId ? text('Edit packet configuration', 'पॅकेट रचना संपादित करा') : text('Add packet configuration', 'पॅकेट रचना जोडा')}</h2>
            {editingId && <button type="button" onClick={resetForm} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600"><X className="h-4 w-4" />{text('Cancel edit', 'बदल रद्द')}</button>}
          </div>
          {seedProducts.length === 0 && <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{text(
            'Create an active SEEDS product with Gram as its stock unit before adding packet configurations.',
            'पॅकेट रचना जोडण्यापूर्वी Gram stock unit असलेले सक्रिय SEEDS उत्पादन तयार करा.'
          )}</p>}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label><span className={labelClass}>{text('Seed name', 'बियाणे नाव')}</span><select required value={form.product_id} onChange={(event) => setForm({ ...form, product_id: Number(event.target.value) })} className={inputClass}><option value={0}>{text('Select seed product', 'बियाणे निवडा')}</option>{seedProducts.map((product) => <option key={product.id} value={product.id}>{isMr && product.name_mr ? product.name_mr : product.name}{product.variety ? ` · ${product.variety}` : ''}</option>)}</select></label>
            <label><span className={labelClass}>{text('Crop name', 'पीक नाव')}</span><input required maxLength={255} value={form.crop_name} onChange={(event) => setForm({ ...form, crop_name: event.target.value })} className={inputClass} /></label>
            <label><span className={labelClass}>{text('Company / brand', 'कंपनी / ब्रँड')}</span><input maxLength={255} value={form.brand} onChange={(event) => setForm({ ...form, brand: event.target.value })} className={inputClass} /></label>
            <label><span className={labelClass}>{text('Supplier', 'पुरवठादार')}</span><select required value={form.supplier_id} onChange={(event) => setForm({ ...form, supplier_id: Number(event.target.value) })} className={inputClass}><option value={0}>{text('Select supplier', 'पुरवठादार निवडा')}</option>{suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}</select></label>
            <label><span className={labelClass}>{text('Packet weight (grams)', 'पॅकेट वजन (ग्रॅम)')}</span><input type="number" required min="0.0001" step="any" value={form.packet_weight_g || ''} onChange={(event) => setForm({ ...form, packet_weight_g: Number(event.target.value) })} className={inputClass} /></label>
            <label><span className={labelClass}>{text('Total seeds in one packet', 'एका पॅकेटमधील बिया')}</span><input type="number" required min="1" step="1" value={form.seeds_per_packet || ''} onChange={(event) => setForm({ ...form, seeds_per_packet: Number(event.target.value) })} className={inputClass} /></label>
            <label><span className={labelClass}>{text('Purchase price per packet (₹)', 'प्रति पॅकेट खरेदी किंमत (₹)')}</span><input type="number" required min="0" step="0.01" value={form.purchase_price_per_packet} onChange={(event) => setForm({ ...form, purchase_price_per_packet: Number(event.target.value) })} className={inputClass} /></label>
            <label><span className={labelClass}>{text('Default expiry date', 'डिफॉल्ट कालबाह्यता तारीख')}</span><input type="date" value={form.default_expiry_date} onChange={(event) => setForm({ ...form, default_expiry_date: event.target.value })} className={inputClass} /></label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="rounded-lg bg-green-50 px-3 py-2 text-sm font-semibold text-green-900">
              {text('Calculated seeds per gram', 'स्वयंचलित बिया प्रति ग्रॅम')}: {seedsPerGram > 0 ? seedsPerGram.toLocaleString(undefined, { maximumFractionDigits: 4 }) : '—'}
            </p>
            <button type="submit" disabled={saving || seedProducts.length === 0} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50">
              <Plus className="h-4 w-4" />{saving ? text('Saving…', 'जतन होत आहे…') : text('Save configuration', 'रचना जतन करा')}
            </button>
          </div>
        </form>
      )}

      <section className="space-y-3">
        <h2 className="font-semibold text-slate-900">{text('Packet configurations', 'पॅकेट रचना')}</h2>
        {loading ? <div className="h-28 animate-pulse rounded-xl bg-slate-100" /> : configurations.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">{text('No seed packet configurations yet.', 'अद्याप बियाणे पॅकेट रचना नाही.')}</p>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {configurations.map((configuration) => (
              <article key={configuration.id} className={`space-y-3 rounded-xl border bg-white p-4 ${configuration.is_active ? 'border-slate-200' : 'border-slate-200 opacity-70'}`}>
                <header className="flex items-start justify-between gap-2">
                  <div><h3 className="font-semibold text-slate-900">{isMr && configuration.seed_name_mr ? configuration.seed_name_mr : configuration.seed_name}</h3><p className="text-xs text-slate-500">{configuration.crop_name}{configuration.variety ? ` · ${configuration.variety}` : ''} · {configuration.brand || text('No brand', 'ब्रँड नाही')}</p></div>
                  <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${configuration.is_active ? 'bg-green-50 text-green-800' : 'bg-slate-100 text-slate-600'}`}>{configuration.is_active ? text('Active', 'सक्रिय') : text('Inactive', 'बंद')}</span>
                </header>
                <div className="grid grid-cols-2 gap-2 text-sm">
                  <div className="rounded-lg bg-slate-50 p-2"><span className="block text-xs text-slate-500">{text('Packet', 'पॅकेट')}</span><strong>{configuration.packet_weight_g} g · {Number(configuration.seeds_per_packet).toLocaleString()} {text('seeds', 'बिया')}</strong></div>
                  <div className="rounded-lg bg-slate-50 p-2"><span className="block text-xs text-slate-500">{text('Seeds / gram', 'बिया / ग्रॅम')}</span><strong>{(configuration.seeds_per_packet / configuration.packet_weight_g).toLocaleString(undefined, { maximumFractionDigits: 4 })}</strong></div>
                  <div className="rounded-lg bg-slate-50 p-2"><span className="block text-xs text-slate-500">{text('Price / packet', 'किंमत / पॅकेट')}</span><strong>{formatINR(Number(configuration.purchase_price_per_packet))}</strong></div>
                  <div className="rounded-lg bg-slate-50 p-2"><span className="block text-xs text-slate-500">{text('Supplier', 'पुरवठादार')}</span><strong className="text-xs">{configuration.supplier_name}</strong></div>
                </div>
                <p className="text-xs text-slate-500">{text('Default expiry', 'डिफॉल्ट कालबाह्यता')}: {configuration.default_expiry_date ? formatDate(configuration.default_expiry_date) : '—'}</p>
                {isAdmin && <div className="flex justify-end gap-2 border-t border-slate-100 pt-2">
                  <button type="button" onClick={() => editConfiguration(configuration)} className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700"><Pencil className="h-3.5 w-3.5" />{text('Edit', 'संपादित करा')}</button>
                  <button type="button" onClick={() => void toggleConfiguration(configuration)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700">{configuration.is_active ? text('Deactivate', 'बंद करा') : text('Activate', 'सक्रिय करा')}</button>
                </div>}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold text-slate-900">{text('Packet-wise seed stock', 'पॅकेट-निहाय बियाणे साठा')}</h2>
        {stock.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">{text('No packet-based seed purchases yet.', 'अद्याप पॅकेट-आधारित बियाणे खरेदी नाही.')}</p> : (
          <div className="grid gap-3 xl:grid-cols-2">
            {stock.map((lot) => (
              <article key={lot.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                <header className="flex flex-wrap items-start justify-between gap-2">
                  <div><h3 className="font-semibold text-slate-900">{isMr && lot.seed_name_mr ? lot.seed_name_mr : lot.seed_name} · {lot.packet_weight_g} g</h3><p className="text-xs text-slate-500">{lot.crop_name} · {lot.brand || text('No brand', 'ब्रँड नाही')} · {lot.batch_code} · {lot.purchase_number || '—'}</p></div>
                  <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${lot.expiry_date && lot.expiry_date < new Date().toISOString().slice(0, 10) ? 'bg-red-50 text-red-700' : 'bg-green-50 text-green-800'}`}>{lot.expiry_date ? formatDate(lot.expiry_date) : text('No expiry', 'कालबाह्यता नाही')}</span>
                </header>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {[
                    [text('Available packets', 'उपलब्ध पॅकेट'), lot.availablePackets.toLocaleString()],
                    [text('Open packet weight', 'उघड्या पॅकेटचे वजन'), `${lot.openPacketWeightGrams.toLocaleString(undefined, { maximumFractionDigits: 4 })} g`],
                    [text('Total available weight', 'एकूण उपलब्ध वजन'), `${lot.totalAvailableWeightGrams.toLocaleString(undefined, { maximumFractionDigits: 4 })} g`],
                    [text('Total available seeds', 'एकूण उपलब्ध बिया'), lot.totalAvailableSeeds.toLocaleString()],
                    [text('Seeds consumed', 'वापरलेल्या बिया'), lot.seedsConsumed.toLocaleString()],
                    [text('Remaining seeds', 'शिल्लक बिया'), lot.remainingSeeds.toLocaleString()],
                  ].map(([label, value]) => <div key={label} className="rounded-lg bg-slate-50 p-2"><span className="block text-[11px] text-slate-500">{label}</span><strong className="text-sm text-slate-900">{value}</strong></div>)}
                </div>
                <p className="text-xs text-slate-500">{text('Purchased', 'खरेदी')}: {lot.packets_purchased} × {formatINR(Number(lot.purchase_price_per_packet))} · {text('Supplier', 'पुरवठादार')}: {lot.supplier_name || '—'}</p>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="font-semibold text-slate-900">{text('Recent packet transactions', 'अलीकडील पॅकेट व्यवहार')}</h2>
        {transactions.length === 0 ? <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">{text('Seed stock movements will appear here.', 'बियाणे साठ्याचे व्यवहार येथे दिसतील.')}</p> : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-slate-600"><tr><th className="px-3 py-2">{text('Date', 'तारीख')}</th><th className="px-3 py-2">{text('Seed / batch', 'बियाणे / बॅच')}</th><th className="px-3 py-2">{text('Activity', 'व्यवहार')}</th><th className="px-3 py-2 text-right">{text('Seeds', 'बिया')}</th><th className="px-3 py-2 text-right">{text('Weight', 'वजन')}</th><th className="px-3 py-2">{text('Details', 'तपशील')}</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{transactions.map((transaction) => <tr key={transaction.id}><td className="px-3 py-2">{formatDate(transaction.created_at)}</td><td className="px-3 py-2">{transaction.seed_name} · {transaction.batch_code}</td><td className="px-3 py-2">{transaction.transaction_type}</td><td className="px-3 py-2 text-right">{transaction.direction === 'OUT' ? '−' : '+'}{Number(transaction.seed_count).toLocaleString()}</td><td className="px-3 py-2 text-right">{transaction.direction === 'OUT' ? '−' : '+'}{Number(transaction.weight_g).toLocaleString(undefined, { maximumFractionDigits: 4 })} g</td><td className="px-3 py-2 text-xs text-slate-500">{transaction.notes}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
