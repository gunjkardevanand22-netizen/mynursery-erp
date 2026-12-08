import React, { useEffect, useState } from 'react';
import { Phone, CheckCircle, CalendarClock, Plus } from 'lucide-react';
import { apiFetch, formatDate, todayISO } from '../lib/api.ts';
import { tr, type Lang } from '../i18n/translations.ts';

interface ReminderRow {
  id: number;
  farmer_id: number;
  farmer_crop_id: number;
  reminder_date: string;
  expected_harvest_date: string;
  crop_name: string;
  variety: string;
  planting_date: string;
  qty_planted: number;
  field_location: string;
  actual_harvest_date: string;
  actual_harvest_qty: string;
  status: string;
  notes: string;
  farmer_name: string;
  farmer_mobile: string;
  farmer_village: string;
  invoice_number: string | null;
}

export const HarvestRemindersPage: React.FC<{
  lang: Lang;
  subView: string;
  onSubViewChange: (sub: string) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ lang, subView, onSubViewChange, notify }) => {
  const [reminders, setReminders] = useState<ReminderRow[]>([]);
  const [followUps, setFollowUps] = useState<Array<Record<string, unknown>>>([]);
  const [farmers, setFarmers] = useState<Array<{ id: number; name: string; mobile: string }>>([]);

  // Follow-up Action Modal
  const [activeRem, setActiveRem] = useState<ReminderRow | null>(null);
  const [actionType, setActionType] = useState<'COMPLETE' | 'RESCHEDULE' | 'CALL_LOG'>('COMPLETE');
  const [actionForm, setActionForm] = useState({
    actual_harvest_date: todayISO(),
    actual_harvest_qty: '',
    next_follow_up_date: '',
    notes: '',
  });

  // Add Standalone Crop Record Modal
  const [showAddCrop, setShowAddCrop] = useState(false);
  const [cropForm, setCropForm] = useState({
    farmer_id: 0,
    crop_name: '',
    variety: '',
    planting_date: todayISO(),
    qty_planted: 0,
    field_location: '',
    expected_harvest_date: '',
    reminder_date: '',
    notes: '',
  });

  const loadData = async () => {
    try {
      const [fRes, fuRes] = await Promise.all([
        apiFetch<{ farmers: Array<{ id: number; name: string; mobile: string }> }>('/api/farmers'),
        apiFetch<{ followUps: Array<Record<string, unknown>> }>('/api/follow-ups'),
      ]);
      setFarmers(fRes.farmers);
      setFollowUps(fuRes.followUps);
      const bucket = subView === 'follow_up_history' ? 'all' : subView;
      const rRes = await apiFetch<{ reminders: ReminderRow[] }>(`/api/reminders?bucket=${encodeURIComponent(bucket)}`);
      setReminders(rRes.reminders);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load reminders');
    }
  };

  useEffect(() => {
    loadData();
  }, [subView]);

  const handleActionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRem) return;
    try {
      await apiFetch(`/api/reminders/${activeRem.id}/action`, {
        method: 'POST',
        body: JSON.stringify({
          action: actionType,
          ...actionForm,
        }),
      });
      notify('success', lang === 'mr' ? 'पाठपुरावा नोंद जतन केली.' : 'Follow-up action recorded.');
      setActiveRem(null);
      setActionForm({ actual_harvest_date: todayISO(), actual_harvest_qty: '', next_follow_up_date: '', notes: '' });
      loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Action failed');
    }
  };

  const handleAddCrop = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/farmer-crops', { method: 'POST', body: JSON.stringify(cropForm) });
      notify('success', lang === 'mr' ? 'पीक व काढणी स्मरणपत्र तयार झाले.' : 'Crop & harvest reminder created.');
      setShowAddCrop(false);
      loadData();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed');
    }
  };

  const tabs: Array<[string, string]> = [
    ['today', tr('navTodayReminders', lang)],
    ['tomorrow', lang === 'mr' ? 'उद्याची स्मरणपत्रे' : "Tomorrow's"],
    ['upcoming', tr('navUpcomingHarvest', lang)],
    ['overdue', tr('navOverdueFollowups', lang)],
    ['completed', tr('navCompletedFollowups', lang)],
    ['follow_up_history', tr('navFollowupHistory', lang)],
  ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{tr('navHarvest', lang)}</h1>
          <p className="text-xs text-slate-500">
            {lang === 'mr'
              ? 'शेतकऱ्यांच्या काढणीच्या वेळी संपर्क साधून नवीन ऑर्डर व पुन्हा विक्री वाढवा.'
              : 'Proactive harvest follow-ups to contact farmers at peak readiness and drive repeat orders.'}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddCrop(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3.5 py-2 text-xs font-semibold text-white min-h-[40px]"
        >
          <Plus className="w-4 h-4" />
          <span>{lang === 'mr' ? 'नवीन पीक स्मरणपत्र' : 'Add Crop Reminder'}</span>
        </button>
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

      {subView === 'follow_up_history' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3">{tr('date', lang)}</th>
                  <th className="py-2.5 px-3">Farmer</th>
                  <th className="py-2.5 px-3">Crop</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Actual Harvest</th>
                  <th className="py-2.5 px-3">{tr('notes', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {followUps.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      {tr('noData', lang)}
                    </td>
                  </tr>
                ) : (
                  followUps.map((f) => (
                    <tr key={String(f.id)}>
                      <td className="py-2.5 px-3 font-mono">{formatDate(String(f.follow_up_date))}</td>
                      <td className="py-2.5 px-3 font-medium">
                        {String(f.farmer_name)} ({String(f.farmer_mobile)})
                      </td>
                      <td className="py-2.5 px-3">{String(f.crop_name || '—')}</td>
                      <td className="py-2.5 px-3 font-semibold">{String(f.action_taken)}</td>
                      <td className="py-2.5 px-3 font-mono">
                        {f.actual_harvest_date ? `${formatDate(String(f.actual_harvest_date))} (${String(f.actual_harvest_qty)})` : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">{String(f.notes || '')}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {reminders.length === 0 ? (
            <div className="md:col-span-2 bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              {tr('noData', lang)}
            </div>
          ) : (
            reminders.map((r) => (
              <div key={r.id} className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-base font-bold text-slate-900">{r.farmer_name}</div>
                      <div className="text-xs text-slate-500">
                        {r.farmer_village || '—'} {r.invoice_number ? `· ${r.invoice_number}` : ''}
                      </div>
                    </div>
                    <span className="text-xs font-mono font-semibold text-green-800">{formatDate(r.reminder_date)}</span>
                  </div>
                  <div className="pt-2 text-xs text-slate-700 space-y-0.5">
                    <div>
                      <strong>{lang === 'mr' ? 'पीक:' : 'Crop:'}</strong> {r.crop_name} {r.variety ? `(${r.variety})` : ''}
                    </div>
                    <div>
                      <strong>{lang === 'mr' ? 'अपेक्षित काढणी:' : 'Expected Harvest:'}</strong>{' '}
                      <span className="font-mono">{formatDate(r.expected_harvest_date)}</span>
                    </div>
                    {r.field_location && (
                      <div>
                        <strong>{lang === 'mr' ? 'ठिकाण:' : 'Field:'}</strong> {r.field_location}
                      </div>
                    )}
                    {r.notes && <div className="text-slate-500 italic">{r.notes}</div>}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                  <a
                    href={`tel:${r.farmer_mobile}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3 py-2 text-xs font-semibold text-white hover:bg-green-800 min-h-[38px]"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>{lang === 'mr' ? 'कॉल करा' : 'Call Now'} ({r.farmer_mobile})</span>
                  </a>
                  {r.status !== 'COMPLETED' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveRem(r);
                          setActionType('COMPLETE');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px]"
                      >
                        <CheckCircle className="w-3.5 h-3.5 text-green-700" />
                        <span>{lang === 'mr' ? 'पूर्ण नोंदवा' : 'Mark Completed'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveRem(r);
                          setActionType('RESCHEDULE');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[38px]"
                      >
                        <CalendarClock className="w-3.5 h-3.5 text-amber-600" />
                        <span>{lang === 'mr' ? 'तारीख बदला' : 'Reschedule'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* FOLLOW-UP ACTION MODAL */}
      {activeRem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleActionSubmit} className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-3">
            <h2 className="text-base font-bold text-slate-900">
              {actionType === 'COMPLETE'
                ? lang === 'mr'
                  ? 'काढणी पाठपुरावा पूर्ण करा'
                  : 'Complete Harvest Follow-up'
                : lang === 'mr'
                  ? 'स्मरणपत्र तारीख बदला'
                  : 'Reschedule Reminder'}
            </h2>
            <p className="text-xs text-slate-600">
              {activeRem.farmer_name} · {activeRem.crop_name}
            </p>
            {actionType === 'COMPLETE' && (
              <>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Actual Harvest Date</label>
                  <input type="date" value={actionForm.actual_harvest_date} onChange={(e) => setActionForm({ ...actionForm, actual_harvest_date: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Actual Harvest Yield / Qty</label>
                  <input type="text" value={actionForm.actual_harvest_qty} onChange={(e) => setActionForm({ ...actionForm, actual_harvest_qty: e.target.value })} placeholder="e.g. 40 Crates / 800 Kg" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </div>
              </>
            )}
            <div>
              <label className="block text-xs text-slate-600 mb-1">
                {actionType === 'RESCHEDULE' ? 'New Reminder Date *' : 'Schedule Next Order Follow-up (Optional)'}
              </label>
              <input
                type="date"
                required={actionType === 'RESCHEDULE'}
                value={actionForm.next_follow_up_date}
                onChange={(e) => setActionForm({ ...actionForm, next_follow_up_date: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-600 mb-1">{tr('notes', lang)}</label>
              <textarea
                rows={2}
                value={actionForm.notes}
                onChange={(e) => setActionForm({ ...actionForm, notes: e.target.value })}
                placeholder="Farmer feedback, next crop order interest..."
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setActiveRem(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">
                {tr('cancel', lang)}
              </button>
              <button type="submit" className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white">
                {tr('save', lang)}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ADD STANDALONE CROP RECORD */}
      {showAddCrop && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleAddCrop} className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-3">
            <h2 className="text-base font-bold text-slate-900">{lang === 'mr' ? 'नवीन पीक व काढणी नोंद' : 'Add Farmer Crop & Harvest Reminder'}</h2>
            <select required value={cropForm.farmer_id} onChange={(e) => setCropForm({ ...cropForm, farmer_id: Number(e.target.value) })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
              <option value={0}>-- Select Farmer * --</option>
              {farmers.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.mobile})
                </option>
              ))}
            </select>
            <input type="text" required placeholder="Crop Name *" value={cropForm.crop_name} onChange={(e) => setCropForm({ ...cropForm, crop_name: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <input type="text" placeholder="Variety" value={cropForm.variety} onChange={(e) => setCropForm({ ...cropForm, variety: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-600 mb-1">Expected Harvest *</label>
                <input type="date" required value={cropForm.expected_harvest_date} onChange={(e) => setCropForm({ ...cropForm, expected_harvest_date: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Reminder Date</label>
                <input type="date" value={cropForm.reminder_date} onChange={(e) => setCropForm({ ...cropForm, reminder_date: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowAddCrop(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">{tr('cancel', lang)}</button>
              <button type="submit" className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white">{tr('save', lang)}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
