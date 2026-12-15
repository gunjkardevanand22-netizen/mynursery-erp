import React, { useEffect, useState } from 'react';
import { Plus, CreditCard, Pencil } from 'lucide-react';
import { ApiError, apiFetch, createIdempotencyKey, exportToCsv, formatDate, formatINR, todayISO } from '../lib/api.ts';
import { tr, type Lang } from '../i18n/translations.ts';

interface Worker {
  id: number;
  labour_code: string;
  name: string;
  mobile: string;
  work_type: string;
  address?: string;
  joining_date?: string;
  status?: 'ACTIVE' | 'INACTIVE';
  daily_wage?: number;
  hourly_rate?: number;
  total_earned?: number;
  total_paid?: number;
  total_pending?: number;
}

interface LabourEntry {
  id: number;
  entry_code: string;
  work_date: string;
  labour_name: string;
  work_category: string;
  work_description: string;
  production_batch_code: string | null;
  days_worked: number;
  hours_worked: number;
  total_amount: number;
  paid_amount: number;
  pending_amount: number;
}

interface ExpenseRow {
  id: number;
  expense_code: string;
  expense_date: string;
  category_name: string;
  category_name_mr: string;
  description: string;
  amount: number;
  payment_mode: string;
  paid_to: string;
  production_batch_code: string | null;
  is_direct_batch_cost: number;
}

interface LabourPaymentAttempt {
  key: string;
  amount: number;
  payment_mode: string;
  payment_date: string;
}

const WORK_CATEGORIES = [
  'Seed Sowing',
  'Tray Filling',
  'Transplanting',
  'Watering',
  'Fertilizer Application',
  'Plant Packing',
  'Cleaning',
  'Loading',
  'Other Work',
];

export const LabourAndExpensesPage: React.FC<{
  mode: 'labour' | 'expenses';
  lang: Lang;
  isAdmin: boolean;
  subView: string;
  onSubViewChange: (sub: string) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ mode, lang, isAdmin, subView, onSubViewChange, notify }) => {
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [entries, setEntries] = useState<LabourEntry[]>([]);
  const [labourPayments, setLabourPayments] = useState<Array<Record<string, unknown>>>([]);
  const [prodBatches, setProdBatches] = useState<Array<{ id: number; batch_code: string; crop_name: string }>>([]);
  const [expCategories, setExpCategories] = useState<Array<{ id: number; name: string; name_mr: string }>>([]);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);

  const [showWorkerModal, setShowWorkerModal] = useState(false);
  const [workerForm, setWorkerForm] = useState({
    name: '',
    mobile: '',
    address: '',
    work_type: 'General Nursery Work',
    daily_wage: 400,
    hourly_rate: 50,
    joining_date: todayISO(),
    status: 'ACTIVE' as 'ACTIVE' | 'INACTIVE',
  });
  const [editingWorkerId, setEditingWorkerId] = useState<number | null>(null);

  const [entryForm, setEntryForm] = useState({
    work_date: todayISO(),
    labour_id: 0,
    work_category: 'Seed Sowing',
    work_description: '',
    production_batch_id: 0,
    days_worked: 1,
    hours_worked: 8,
    rate: 400,
    total_amount: 400,
    paid_amount: 0,
    payment_mode: 'Cash',
    notes: '',
  });

  const [payModalWorker, setPayModalWorker] = useState<Worker | null>(null);
  const [payAmount, setPayAmount] = useState(0);
  const [payMode, setPayMode] = useState('Cash');
  const [labourPaymentAttempts, setLabourPaymentAttempts] = useState<Record<number, LabourPaymentAttempt>>({});

  const [expForm, setExpForm] = useState({
    expense_date: todayISO(),
    category_id: 0,
    description: '',
    amount: 0,
    payment_mode: 'Cash',
    paid_to: '',
    reference_no: '',
    production_batch_id: 0,
    notes: '',
  });
  const [newExpCat, setNewExpCat] = useState({ name: '', name_mr: '' });

  const loadAll = async () => {
    try {
      const pbRes = await apiFetch<{ batches: Array<{ id: number; batch_code: string; crop_name: string }> }>('/api/production/batches');
      setProdBatches(pbRes.batches);

      if (mode === 'labour') {
        const wRes = await apiFetch<{ labour: Worker[] }>('/api/labour');
        setWorkers(wRes.labour);
        if (isAdmin) {
          const [eRes, pRes] = await Promise.all([
            apiFetch<{ entries: LabourEntry[] }>('/api/labour/entries'),
            apiFetch<{ payments: Array<Record<string, unknown>> }>('/api/labour/payments'),
          ]);
          setEntries(eRes.entries);
          setLabourPayments(pRes.payments);
        } else {
          setEntries([]);
          setLabourPayments([]);
        }
      } else {
        const [cRes, exRes] = await Promise.all([
          apiFetch<{ categories: Array<{ id: number; name: string; name_mr: string }> }>('/api/expense-categories'),
          apiFetch<{ expenses: ExpenseRow[] }>('/api/expenses'),
        ]);
        setExpCategories(cRes.categories);
        setExpenses(exRes.expenses);
        if (cRes.categories.length > 0 && expForm.category_id === 0) {
          setExpForm((f) => ({ ...f, category_id: cRes.categories[0].id }));
        }
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load data');
    }
  };

  useEffect(() => {
    loadAll();
  }, [mode, subView, isAdmin]);

  const handleSaveWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch(editingWorkerId ? `/api/labour/${editingWorkerId}` : '/api/labour', {
        method: editingWorkerId ? 'PUT' : 'POST',
        body: JSON.stringify(workerForm),
      });
      notify('success', editingWorkerId
        ? (lang === 'mr' ? 'मजूर माहिती अद्ययावत केली.' : 'Worker details updated.')
        : (lang === 'mr' ? 'मजूर नोंद जतन केली.' : 'Worker added.'));
      setShowWorkerModal(false);
      setEditingWorkerId(null);
      setWorkerForm({ name: '', mobile: '', address: '', work_type: 'General Nursery Work', daily_wage: 400, hourly_rate: 50, joining_date: todayISO(), status: 'ACTIVE' });
      loadAll();
    } catch (err) {
      if (editingWorkerId && err instanceof ApiError && err.queuedMutationId) {
        setWorkers((current) => current.map((worker) => worker.id === editingWorkerId
          ? { ...worker, ...workerForm }
          : worker));
        setShowWorkerModal(false);
        setEditingWorkerId(null);
        setWorkerForm({ name: '', mobile: '', address: '', work_type: 'General Nursery Work', daily_wage: 400, hourly_rate: 50, joining_date: todayISO(), status: 'ACTIVE' });
        notify('success', err.message);
        return;
      }
      notify('error', err instanceof Error ? err.message : 'Failed');
    }
  };

  const handleSaveEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ entry_code: string }>('/api/labour/entries', {
        method: 'POST',
        body: JSON.stringify({
          ...entryForm,
          production_batch_id: entryForm.production_batch_id || null,
        }),
      });
      notify('success', `${lang === 'mr' ? 'मजुरी नोंदवली:' : 'Labour logged:'} ${res.entry_code}`);
      onSubViewChange('labour_list');
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed');
    }
  };

  const handlePayWorker = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payModalWorker) return;
    const attempt = labourPaymentAttempts[payModalWorker.id] ?? {
      key: createIdempotencyKey(),
      amount: payAmount,
      payment_mode: payMode,
      payment_date: todayISO(),
    };
    setLabourPaymentAttempts((current) => ({ ...current, [payModalWorker.id]: attempt }));
    try {
      const res = await apiFetch<{ payment_code: string }>('/api/labour/payments', {
        method: 'POST',
        body: JSON.stringify({
          labour_id: payModalWorker.id,
          amount: attempt.amount,
          payment_mode: attempt.payment_mode,
          payment_date: attempt.payment_date,
          idempotency_key: attempt.key,
        }),
      });
      notify('success', `Paid ${res.payment_code}`);
      setLabourPaymentAttempts((current) => {
        const next = { ...current };
        delete next[payModalWorker.id];
        return next;
      });
      setPayModalWorker(null);
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Payment failed');
    }
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ expense_code: string }>('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({ ...expForm, production_batch_id: expForm.production_batch_id || null }),
      });
      notify('success', `${lang === 'mr' ? 'खर्च नोंदवला:' : 'Expense saved:'} ${res.expense_code}`);
      setExpForm({ ...expForm, description: '', amount: 0, paid_to: '', reference_no: '', notes: '' });
      onSubViewChange('expense_history');
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed');
    }
  };

  const handleAddExpCat = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/expense-categories', { method: 'POST', body: JSON.stringify(newExpCat) });
      notify('success', lang === 'mr' ? 'खर्च प्रकार जतन केला.' : 'Expense category created.');
      setNewExpCat({ name: '', name_mr: '' });
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed');
    }
  };

  if (mode === 'labour') {
    if (!isAdmin && subView !== 'labour_list') {
      return <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">This labour management view is available to nursery administrators.</div>;
    }
    const allTabs: Array<[string, string]> = [
      ['labour_list', tr('navLabourList', lang)],
      ['labour_entry', tr('navDailyLabour', lang)],
      ['labour_payments', tr('navLabourPayments', lang)],
    ];
    const tabs = allTabs.filter(([key]) => isAdmin || key === 'labour_list');

    return (
      <div className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{tr('navLabour', lang)}</h1>
            <p className="text-xs text-slate-500">
              {lang === 'mr'
                ? 'उत्पादन बॅचशी जोडलेली किंवा सामान्य दैनिक मजुरी व पेमेंट.'
                : 'Daily worker attendance, production batch labour costing, and wage payments.'}
            </p>
          </div>
          {isAdmin && <button
            type="button"
            onClick={() => {
              setEditingWorkerId(null);
              setWorkerForm({ name: '', mobile: '', address: '', work_type: 'General Nursery Work', daily_wage: 400, hourly_rate: 50, joining_date: todayISO(), status: 'ACTIVE' });
              setShowWorkerModal(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3.5 py-2 text-xs font-semibold text-white min-h-[40px]"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'mr' ? 'नवीन मजूर' : 'Add Worker'}</span>
          </button>}
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
          {tabs.map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => onSubViewChange(k)}
              className={`px-3 py-2 text-xs font-medium rounded-t-lg whitespace-nowrap border-b-2 ${
                subView === k ? 'border-green-700 text-green-800 bg-green-50/60' : 'border-transparent text-slate-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {subView === 'labour_entry' && (
          <form onSubmit={handleSaveEntry} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">{tr('navDailyLabour', lang)}</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('date', lang)} *</label>
                <input
                  type="date"
                  required
                  value={entryForm.work_date}
                  onChange={(e) => setEntryForm({ ...entryForm, work_date: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'मजूर निवडा *' : 'Select Worker *'}</label>
                <select
                  required
                  value={entryForm.labour_id}
                  onChange={(e) => {
                    const lid = Number(e.target.value);
                    const w = workers.find((x) => x.id === lid);
                    const r = w?.daily_wage ?? 400;
                    setEntryForm({ ...entryForm, labour_id: lid, rate: r, total_amount: r * entryForm.days_worked });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white"
                >
                  <option value={0}>-- Select Worker --</option>
                  {workers.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.mobile}) · ₹{w.daily_wage}/day
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'कामाचा प्रकार' : 'Work Category'}</label>
                <select
                  value={entryForm.work_category}
                  onChange={(e) => setEntryForm({ ...entryForm, work_category: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white"
                >
                  {WORK_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'उत्पादन बॅच (ऐच्छिक)' : 'Production Batch (Optional)'}
                </label>
                <select
                  value={entryForm.production_batch_id}
                  onChange={(e) => setEntryForm({ ...entryForm, production_batch_id: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white"
                >
                  <option value={0}>-- General Nursery Work (Not Batch Linked) --</option>
                  {prodBatches.map((pb) => (
                    <option key={pb.id} value={pb.id}>
                      {pb.batch_code} · {pb.crop_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'दिवस / तास' : 'Days Worked'}</label>
                <input
                  type="number"
                  step="0.25"
                  min="0.25"
                  value={entryForm.days_worked}
                  onChange={(e) => {
                    const d = Math.max(0, Number(e.target.value));
                    setEntryForm({ ...entryForm, days_worked: d, total_amount: Number((d * entryForm.rate).toFixed(2)) });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'एकूण मजुरी (₹) *' : 'Total Wage (₹) *'}</label>
                <input
                  type="number"
                  step="0.01"
                  min="1"
                  required
                  value={entryForm.total_amount}
                  onChange={(e) => setEntryForm({ ...entryForm, total_amount: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('paidAmount', lang)} (₹)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max={entryForm.total_amount}
                  value={entryForm.paid_amount}
                  onChange={(e) => setEntryForm({ ...entryForm, paid_amount: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'कामाचा तपशील' : 'Work Description'}</label>
                <input
                  type="text"
                  value={entryForm.work_description}
                  onChange={(e) => setEntryForm({ ...entryForm, work_description: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button type="submit" className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white">
                {tr('save', lang)}
              </button>
            </div>
          </form>
        )}

        {subView === 'labour_list' && (
          <div className="space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold">Worker</th>
                      <th className="py-2.5 px-3 font-semibold">{tr('mobile', lang)}</th>
                      <th className="py-2.5 px-3 font-semibold">Work Type</th>
                      {isAdmin && <><th className="py-2.5 px-3 font-semibold text-right">Daily Wage</th>
                      <th className="py-2.5 px-3 font-semibold text-right">Earned</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{tr('paid', lang)}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{tr('pending', lang)}</th>
                      <th className="py-2.5 px-3 font-semibold text-right">{tr('actions', lang)}</th></>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {workers.length === 0 ? (
                      <tr>
                        <td colSpan={isAdmin ? 8 : 3} className="py-8 text-center text-slate-500">
                          {tr('noData', lang)}
                        </td>
                      </tr>
                    ) : (
                      workers.map((w) => (
                        <tr key={w.id}>
                          <td className="py-2.5 px-3 font-medium text-slate-900">
                            {w.name} <span className="font-mono text-xs text-slate-400">{w.labour_code}</span>
                            {isAdmin && w.status && <span className={`ml-2 rounded-full px-2 py-0.5 text-[10px] ${w.status === 'ACTIVE' ? 'bg-green-50 text-green-700' : 'bg-slate-100 text-slate-600'}`}>{w.status}</span>}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-xs">{w.mobile}</td>
                          <td className="py-2.5 px-3 text-xs text-slate-600">{w.work_type}</td>
                          {isAdmin && <>
                          <td className="py-2.5 px-3 text-right font-mono">{formatINR(w.daily_wage)}</td>
                          <td className="py-2.5 px-3 text-right font-mono">{formatINR(w.total_earned)}</td>
                          <td className="py-2.5 px-3 text-right font-mono text-green-700">{formatINR(w.total_paid)}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold text-amber-700">{formatINR(w.total_pending)}</td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingWorkerId(w.id);
                                setWorkerForm({
                                  name: w.name,
                                  mobile: w.mobile,
                                  address: w.address ?? '',
                                  work_type: w.work_type,
                                  daily_wage: w.daily_wage ?? 0,
                                  hourly_rate: w.hourly_rate ?? 0,
                                  joining_date: w.joining_date ?? todayISO(),
                                  status: w.status ?? 'ACTIVE',
                                });
                                setShowWorkerModal(true);
                              }}
                              className="mr-3 inline-flex items-center gap-1 text-xs font-semibold text-slate-700 hover:underline"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              <span>{lang === 'mr' ? 'संपादित' : 'Edit'}</span>
                            </button>
                            {(w.total_pending ?? 0) > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPayModalWorker(w);
                                  const attempt = labourPaymentAttempts[w.id];
                                  setPayAmount(attempt?.amount ?? w.total_pending ?? 0);
                                  setPayMode(attempt?.payment_mode ?? 'Cash');
                                }}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-green-700 hover:underline"
                              >
                                <CreditCard className="w-3.5 h-3.5" />
                                <span>{lang === 'mr' ? 'पेमेंट' : 'Pay'}</span>
                              </button>
                            )}
                          </td>
                          </>}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {isAdmin && <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 text-xs font-bold text-slate-700">Recent Daily Labour Entries</div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Worker</th>
                      <th className="py-2 px-3">Category</th>
                      <th className="py-2 px-3">Batch</th>
                      <th className="py-2 px-3 text-right">Total</th>
                      <th className="py-2 px-3 text-right">Pending</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {entries.map((en) => (
                      <tr key={en.id}>
                        <td className="py-2 px-3 font-mono">{formatDate(en.work_date)}</td>
                        <td className="py-2 px-3 font-medium">{en.labour_name}</td>
                        <td className="py-2 px-3">{en.work_category}</td>
                        <td className="py-2 px-3 font-mono text-green-800">{en.production_batch_code || 'General'}</td>
                        <td className="py-2 px-3 text-right font-mono">{formatINR(en.total_amount)}</td>
                        <td className="py-2 px-3 text-right font-mono text-amber-700">{formatINR(en.pending_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            }
          </div>
        )}

        {subView === 'labour_payments' && (
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-2.5 px-3">Payment ID</th>
                  <th className="py-2.5 px-3">{tr('date', lang)}</th>
                  <th className="py-2.5 px-3">Worker</th>
                  <th className="py-2.5 px-3">Mode</th>
                  <th className="py-2.5 px-3 text-right">{tr('amount', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {labourPayments.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      {tr('noData', lang)}
                    </td>
                  </tr>
                ) : (
                  labourPayments.map((lp) => (
                    <tr key={String(lp.id)}>
                      <td className="py-2.5 px-3 font-mono text-xs">{String(lp.payment_code)}</td>
                      <td className="py-2.5 px-3 font-mono text-xs">{formatDate(String(lp.payment_date))}</td>
                      <td className="py-2.5 px-3 font-medium">{String(lp.labour_name)}</td>
                      <td className="py-2.5 px-3 text-xs">{String(lp.payment_mode)}</td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold">{formatINR(Number(lp.amount))}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}

        {isAdmin && showWorkerModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <form onSubmit={handleSaveWorker} className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-3">
              <h2 className="text-base font-bold text-slate-900">{editingWorkerId ? (lang === 'mr' ? 'मजूर माहिती संपादित करा' : 'Edit Worker') : (lang === 'mr' ? 'नवीन मजूर नोंद' : 'Add Worker')}</h2>
              <input type="text" required placeholder="Full Name *" value={workerForm.name} onChange={(e) => setWorkerForm({ ...workerForm, name: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input type="tel" required placeholder="Mobile Number *" value={workerForm.mobile} onChange={(e) => setWorkerForm({ ...workerForm, mobile: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input type="text" placeholder="Work Type" value={workerForm.work_type} onChange={(e) => setWorkerForm({ ...workerForm, work_type: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input type="text" maxLength={2000} placeholder="Address" value={workerForm.address} onChange={(e) => setWorkerForm({ ...workerForm, address: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <div className="grid grid-cols-2 gap-3">
                {!editingWorkerId && <div>
                  <label className="block text-xs text-slate-600 mb-1">Daily Wage (₹)</label>
                  <input type="number" min="0" value={workerForm.daily_wage} onChange={(e) => setWorkerForm({ ...workerForm, daily_wage: Number(e.target.value) })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono" />
                </div>}
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Joining Date</label>
                  <input type="date" value={workerForm.joining_date} onChange={(e) => setWorkerForm({ ...workerForm, joining_date: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </div>
              </div>
              {editingWorkerId && <label className="block text-xs text-slate-600">{lang === 'mr' ? 'स्थिती' : 'Status'}<select value={workerForm.status} onChange={(e) => setWorkerForm({ ...workerForm, status: e.target.value as 'ACTIVE' | 'INACTIVE' })} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"><option value="ACTIVE">Active</option><option value="INACTIVE">Inactive</option></select></label>}
              {editingWorkerId && <p className="text-xs text-slate-500">{lang === 'mr' ? 'पगार आणि ओव्हरटाइम दर HR पगार टॅबमधून व्यवस्थापित करा.' : 'Manage wage and overtime rates in the HR Payroll tab.'}</p>}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => { setShowWorkerModal(false); setEditingWorkerId(null); }} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">{tr('cancel', lang)}</button>
                <button type="submit" className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white">{tr('save', lang)}</button>
              </div>
            </form>
          </div>
        )}

        {isAdmin && payModalWorker && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
            <form onSubmit={handlePayWorker} className="w-full max-w-sm rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-3">
              <h2 className="text-base font-bold text-slate-900">Pay {payModalWorker.name}</h2>
              <p className="text-xs text-slate-600">Pending: {formatINR(payModalWorker.total_pending)}</p>
              <input type="number" step="0.01" min="1" required disabled={Boolean(labourPaymentAttempts[payModalWorker.id])} value={payAmount} onChange={(e) => setPayAmount(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono" />
              <select disabled={Boolean(labourPaymentAttempts[payModalWorker.id])} value={payMode} onChange={(e) => setPayMode(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">Bank Transfer</option>
              </select>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setPayModalWorker(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">{tr('cancel', lang)}</button>
                <button type="submit" className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white">{tr('save', lang)}</button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  // EXPENSE MANAGEMENT
  const expTabs: Array<[string, string]> = [
    ['new_expense', tr('navNewExpense', lang)],
    ['expense_history', tr('navExpenseHistory', lang)],
    ['expense_categories', tr('navExpenseCategories', lang)],
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{tr('navExpenses', lang)}</h1>
          <p className="text-xs text-slate-500">
            {lang === 'mr'
              ? 'नर्सरीचे दैनंदिन खर्च आणि बॅचशी जोडलेले थेट खर्च (दुहेरी मोजणी टाळून).'
              : 'Track nursery operating expenses and direct batch costs without double counting in P&L.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            exportToCsv(
              'expenses.csv',
              ['Code', 'Date', 'Category', 'Description', 'Amount', 'Mode', 'Paid To', 'Batch'],
              expenses.map((e) => [e.expense_code, e.expense_date, e.category_name, e.description, e.amount, e.payment_mode, e.paid_to, e.production_batch_code || ''])
            )
          }
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700"
        >
          {tr('exportCsv', lang)}
        </button>
      </div>

      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {expTabs.map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => onSubViewChange(k)}
            className={`px-3 py-2 text-xs font-medium rounded-t-lg whitespace-nowrap border-b-2 ${
              subView === k ? 'border-green-700 text-green-800 bg-green-50/60' : 'border-transparent text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subView === 'new_expense' && (
        <form onSubmit={handleSaveExpense} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('date', lang)} *</label>
              <input type="date" required value={expForm.expense_date} onChange={(e) => setExpForm({ ...expForm, expense_date: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('category', lang)} *</label>
              <select required value={expForm.category_id} onChange={(e) => setExpForm({ ...expForm, category_id: Number(e.target.value) })} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white">
                {expCategories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {lang === 'mr' && c.name_mr ? c.name_mr : c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('amount', lang)} (₹) *</label>
              <input type="number" step="0.01" min="0.01" required value={expForm.amount || ''} onChange={(e) => setExpForm({ ...expForm, amount: Number(e.target.value) })} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono" />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'खर्चाचा तपशील *' : 'Description *'}</label>
              <input type="text" required value={expForm.description} onChange={(e) => setExpForm({ ...expForm, description: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('paymentMode', lang)}</label>
              <select value={expForm.payment_mode} onChange={(e) => setExpForm({ ...expForm, payment_mode: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white">
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Cheque">Cheque</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'कोणास दिले' : 'Paid To'}</label>
              <input type="text" value={expForm.paid_to} onChange={(e) => setExpForm({ ...expForm, paid_to: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'उत्पादन बॅच (ऐच्छिक)' : 'Related Production Batch (Optional)'}</label>
              <select value={expForm.production_batch_id} onChange={(e) => setExpForm({ ...expForm, production_batch_id: Number(e.target.value) })} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm bg-white">
                <option value={0}>-- General Nursery Overhead --</option>
                {prodBatches.map((pb) => (
                  <option key={pb.id} value={pb.id}>
                    {pb.batch_code} · {pb.crop_name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reference No.</label>
              <input type="text" value={expForm.reference_no} onChange={(e) => setExpForm({ ...expForm, reference_no: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm" />
            </div>
          </div>
          <div className="flex justify-end">
            <button type="submit" className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white">
              {tr('save', lang)}
            </button>
          </div>
        </form>
      )}

      {subView === 'expense_history' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                <tr>
                  <th className="py-2.5 px-3">Code</th>
                  <th className="py-2.5 px-3">{tr('date', lang)}</th>
                  <th className="py-2.5 px-3">{tr('category', lang)}</th>
                  <th className="py-2.5 px-3">Description</th>
                  <th className="py-2.5 px-3">Batch / Type</th>
                  <th className="py-2.5 px-3 text-right">{tr('amount', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {expenses.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      {tr('noData', lang)}
                    </td>
                  </tr>
                ) : (
                  expenses.map((ex) => (
                    <tr key={ex.id}>
                      <td className="py-2.5 px-3 font-mono text-xs">{ex.expense_code}</td>
                      <td className="py-2.5 px-3 font-mono text-xs">{formatDate(ex.expense_date)}</td>
                      <td className="py-2.5 px-3 text-xs font-medium">
                        {lang === 'mr' && ex.category_name_mr ? ex.category_name_mr : ex.category_name}
                      </td>
                      <td className="py-2.5 px-3 text-slate-900">{ex.description}</td>
                      <td className="py-2.5 px-3 text-xs font-mono">
                        {ex.production_batch_code ? `${ex.production_batch_code} (Direct)` : 'General'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold">{formatINR(ex.amount)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subView === 'expense_categories' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <form onSubmit={handleAddExpCat} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 h-fit">
            <h2 className="text-sm font-bold text-slate-900">Add Expense Category</h2>
            <input type="text" required placeholder="Category Name (English) *" value={newExpCat.name} onChange={(e) => setNewExpCat({ ...newExpCat, name: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <input type="text" placeholder="Marathi Name" value={newExpCat.name_mr} onChange={(e) => setNewExpCat({ ...newExpCat, name_mr: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <button type="submit" className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white">{tr('save', lang)}</button>
          </form>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <ul className="divide-y divide-slate-100 text-sm">
              {expCategories.map((c) => (
                <li key={c.id} className="py-2 flex justify-between">
                  <span className="font-medium text-slate-800">{c.name}</span>
                  <span className="text-slate-500">{c.name_mr}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
};
