import React, { useEffect, useMemo, useState } from 'react';
import { CalendarCheck, Fingerprint, WalletCards } from 'lucide-react';
import { apiFetch, createIdempotencyKey, exportToCsv, formatINR, todayISO } from '../lib/api.ts';
import type { AuthUser } from './LoginScreen.tsx';
import type { Lang } from '../i18n/translations.ts';

type WorkerType = 'STAFF' | 'LABOUR';
type AttendanceStatus = 'PRESENT' | 'HALF_DAY' | 'LEAVE' | 'ABSENT' | '';
type HrTab = 'attendance' | 'payroll' | 'biometric';

interface Worker {
  worker_type: WorkerType;
  worker_id: number;
  name: string;
  mobile: string;
  salary_basis: 'MONTHLY' | 'DAILY';
  rate_amount: number;
  hourly_rate: number;
  working_days_per_month: number;
  paid_leave_days_per_month: number;
}

interface AttendanceRow {
  worker_type: WorkerType;
  worker_id: number;
  name: string;
  mobile: string;
  attendance: null | {
    status: AttendanceStatus;
    check_in: string | null;
    check_out: string | null;
    overtime_hours: number;
    notes: string;
  };
}

interface PayrollRow {
  id: number;
  worker_type: WorkerType;
  worker_name: string;
  period_month: string;
  base_amount: number;
  payable_days: number;
  absent_days: number;
  overtime_hours: number;
  overtime_amount: number;
  bonus_amount: number;
  deduction_amount: number;
  advance_amount: number;
  net_amount: number;
  paid_amount: number;
  status: 'DRAFT' | 'APPROVED' | 'PAID';
}

interface SalaryProfileHistoryRow {
  salary_basis: 'MONTHLY' | 'DAILY';
  rate_amount: number;
  hourly_rate: number;
  working_days_per_month: number;
  paid_leave_days_per_month: number;
  change_reason: string;
  changed_at: string;
}

interface AttendancePeriod {
  month: string;
  status: 'OPEN' | 'VERIFIED';
  verified_at: string | null;
}

interface PayrollPaymentAttempt {
  key: string;
  amount: number;
  payment_date: string;
  payment_mode: string;
}

interface DeviceRow {
  id: number;
  device_name: string;
  provider: string;
  device_identifier: string;
  location: string;
  status: string;
}

interface ImportRow {
  id: number;
  source_filename: string;
  rows_total: number;
  imported_rows: number;
  skipped_rows: number;
  status: string;
  created_at: string;
}

interface WorkerMapping {
  id: number;
  device_id: number;
  external_worker_id: string;
  worker_type: WorkerType;
  worker_name: string;
}

interface MonthlyAttendanceRow {
  worker_type: WorkerType;
  worker_name: string;
  present_days: number;
  half_days: number;
  leave_days: number;
  absent_days: number;
  payable_days: number;
  overtime_hours: number;
}

const statusClass: Record<Exclude<AttendanceStatus, ''>, string> = {
  PRESENT: 'bg-green-50 text-green-800',
  HALF_DAY: 'bg-amber-50 text-amber-800',
  LEAVE: 'bg-blue-50 text-blue-800',
  ABSENT: 'bg-red-50 text-red-800',
};

export const AttendancePayrollPage: React.FC<{
  user: AuthUser;
  lang: Lang;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ user, lang, notify }) => {
  const isMr = lang === 'mr';
  const isAdmin = user.role === 'nursery_admin' || user.role === 'nursery_manager';
  const text = (en: string, mr: string) => isMr ? mr : en;
  const [tab, setTab] = useState<HrTab>('attendance');
  const [workers, setWorkers] = useState<Worker[]>([]);
  const [records, setRecords] = useState<AttendanceRow[]>([]);
  const [date, setDate] = useState(todayISO());
  const [workerFilter, setWorkerFilter] = useState<'ALL' | WorkerType>('ALL');
  const [month, setMonth] = useState(todayISO().slice(0, 7));
  const [payroll, setPayroll] = useState<PayrollRow[]>([]);
  const [monthlyAttendance, setMonthlyAttendance] = useState<MonthlyAttendanceRow[] | null>(null);
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [mappings, setMappings] = useState<WorkerMapping[]>([]);
  const [imports, setImports] = useState<ImportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [profileWorker, setProfileWorker] = useState('');
  const [profileRate, setProfileRate] = useState('');
  const [profileHourly, setProfileHourly] = useState('');
  const [profileWorkingDays, setProfileWorkingDays] = useState('26');
  const [profilePaidLeaveDays, setProfilePaidLeaveDays] = useState('0');
  const [profileChangeReason, setProfileChangeReason] = useState('');
  const [profileHistory, setProfileHistory] = useState<SalaryProfileHistoryRow[]>([]);
  const [attendancePeriod, setAttendancePeriod] = useState<AttendancePeriod | null>(null);
  const [adjustments, setAdjustments] = useState<Record<number, { bonus: string; deduction: string; advance: string }>>({});
  const [paymentAmounts, setPaymentAmounts] = useState<Record<number, string>>({});
  const [paymentAttempts, setPaymentAttempts] = useState<Record<number, PayrollPaymentAttempt>>({});
  const [deviceForm, setDeviceForm] = useState({ device_name: '', provider: 'CSV', device_identifier: '', location: '' });
  const [csv, setCsv] = useState('');
  const [filename, setFilename] = useState('');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [deviceId, setDeviceId] = useState('');
  const [mappingDeviceId, setMappingDeviceId] = useState('');
  const [mappingWorker, setMappingWorker] = useState('');
  const [mappingExternalId, setMappingExternalId] = useState('');

  const loadWorkers = async () => {
    const result = await apiFetch<{ workers: Worker[] }>('/api/hr/workers');
    setWorkers(result.workers);
    if (!profileWorker && result.workers.length) {
      const first = result.workers.find((worker) => worker.rate_amount > 0) ?? result.workers[0];
      setProfileWorker(`${first.worker_type}:${first.worker_id}`);
      setProfileRate(String(first.rate_amount ?? 0));
      setProfileHourly(String(first.hourly_rate ?? 0));
      setProfileWorkingDays(String(first.working_days_per_month ?? 26));
      setProfilePaidLeaveDays(String(first.paid_leave_days_per_month ?? 0));
    }
  };

  const loadAttendance = async () => {
    const result = await apiFetch<{ records: AttendanceRow[] }>(`/api/attendance?date=${encodeURIComponent(date)}`);
    setRecords(result.records);
  };

  const loadPayroll = async () => {
    const result = await apiFetch<{ records: PayrollRow[] }>(`/api/payroll?month=${encodeURIComponent(month)}`);
    setPayroll(result.records);
    setAdjustments(Object.fromEntries(result.records.map((row) => [row.id, {
      bonus: String(row.bonus_amount ?? 0),
      deduction: String(row.deduction_amount ?? 0),
      advance: String(row.advance_amount ?? 0),
    }])));
    setPaymentAmounts(Object.fromEntries(result.records.map((row) => [
      row.id,
      String(Math.max(0, Number(row.net_amount) - Number(row.paid_amount))),
    ])));
  };

  const loadAttendancePeriod = async () => {
    const result = await apiFetch<AttendancePeriod>(`/api/attendance/period?month=${encodeURIComponent(month)}`);
    setAttendancePeriod(result);
  };

  const loadProfileHistory = async () => {
    if (!profileWorker) return;
    const [workerType, workerId] = profileWorker.split(':');
    const result = await apiFetch<{ history: SalaryProfileHistoryRow[] }>(
      `/api/payroll/profiles/${workerType}/${workerId}/history`
    );
    setProfileHistory(result.history);
  };

  const loadMonthlyAttendance = async () => {
    try {
      const result = await apiFetch<{ records: MonthlyAttendanceRow[] }>(`/api/attendance/summary?month=${encodeURIComponent(month)}`);
      setMonthlyAttendance(result.records);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Monthly attendance report could not be loaded.');
    }
  };

  const loadDevices = async () => {
    const result = await apiFetch<{ devices: DeviceRow[]; mappings: WorkerMapping[]; imports: ImportRow[] }>('/api/biometric/devices');
    setDevices(result.devices);
    setMappings(result.mappings);
    setImports(result.imports);
    if (!mappingDeviceId && result.devices.length) setMappingDeviceId(String(result.devices[0].id));
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    void loadAttendance()
      .catch((error: unknown) => notify('error', error instanceof Error ? error.message : 'Attendance could not be loaded.'))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [date]);

  useEffect(() => {
    if (isAdmin && tab === 'payroll') {
      void Promise.all([loadWorkers(), loadPayroll(), loadAttendancePeriod()])
        .catch((error: unknown) => notify('error', error instanceof Error ? error.message : 'Payroll could not be loaded.'));
    } else if (isAdmin && tab === 'biometric') {
      void loadDevices().catch((error: unknown) => notify('error', error instanceof Error ? error.message : 'Devices could not be loaded.'));
    }
  }, [tab, month, isAdmin]);

  const visibleRecords = useMemo(
    () => records.filter((row) => workerFilter === 'ALL' || row.worker_type === workerFilter),
    [records, workerFilter]
  );

  const updateAttendance = (workerType: WorkerType, workerId: number, patch: Partial<NonNullable<AttendanceRow['attendance']>>) => {
    setRecords((current) => current.map((row) => row.worker_type === workerType && row.worker_id === workerId
      ? {
          ...row,
          attendance: {
            status: row.attendance?.status ?? '',
            check_in: row.attendance?.check_in ?? null,
            check_out: row.attendance?.check_out ?? null,
            overtime_hours: row.attendance?.overtime_hours ?? 0,
            notes: row.attendance?.notes ?? '',
            ...patch,
          },
        }
      : row));
  };

  const saveAttendance = async () => {
    const entries = records
      .filter((row) => row.attendance?.status)
      .map((row) => ({
        worker_type: row.worker_type,
        worker_id: row.worker_id,
        status: row.attendance?.status,
        check_in: row.attendance?.check_in?.slice(11, 16) ?? '',
        check_out: row.attendance?.check_out?.slice(11, 16) ?? '',
        overtime_hours: Number(row.attendance?.overtime_hours ?? 0),
        notes: row.attendance?.notes ?? '',
      }));
    if (!entries.length) {
      notify('error', text('Mark attendance for at least one worker.', 'किमान एका कर्मचाऱ्याची हजेरी नोंदवा.'));
      return;
    }
    setSaving(true);
    try {
      await apiFetch('/api/attendance', { method: 'POST', body: JSON.stringify({ date, entries }) });
      notify('success', text('Attendance saved.', 'हजेरी जतन झाली.'));
      await loadAttendance();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Attendance could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const chooseProfile = (value: string) => {
    setProfileWorker(value);
    const [type, id] = value.split(':');
    const worker = workers.find((item) => item.worker_type === type && item.worker_id === Number(id));
    if (!worker) return;
    setProfileRate(String(worker.rate_amount ?? 0));
    setProfileHourly(String(worker.hourly_rate ?? 0));
    setProfileWorkingDays(String(worker.working_days_per_month ?? 26));
    setProfilePaidLeaveDays(String(worker.paid_leave_days_per_month ?? 0));
    setProfileHistory([]);
  };

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    const [workerType, workerId] = profileWorker.split(':');
    setSaving(true);
    try {
      await apiFetch('/api/payroll/profiles', {
        method: 'PUT',
        body: JSON.stringify({
          worker_type: workerType,
          worker_id: Number(workerId),
          rate_amount: Number(profileRate),
          hourly_rate: Number(profileHourly),
          working_days_per_month: Number(profileWorkingDays),
          paid_leave_days_per_month: Number(profilePaidLeaveDays),
          change_reason: profileChangeReason,
        }),
      });
      notify('success', text('Salary profile saved.', 'पगार प्रोफाइल जतन झाले.'));
      setProfileChangeReason('');
      await loadWorkers();
      await loadProfileHistory();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Salary profile could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const generatePayroll = async () => {
    setSaving(true);
    try {
      const result = await apiFetch<{ generated: number }>('/api/payroll/generate', {
        method: 'POST',
        body: JSON.stringify({ month }),
      });
      notify('success', text(`Payroll prepared for ${result.generated} workers.`, `${result.generated} कर्मचाऱ्यांचा पगार तयार झाला.`));
      await loadPayroll();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Payroll could not be generated.');
    } finally {
      setSaving(false);
    }
  };

  const updateAttendancePeriod = async (action: 'verify' | 'reopen') => {
    setSaving(true);
    try {
      await apiFetch(`/api/attendance/period/${encodeURIComponent(month)}/${action}`, { method: 'POST' });
      notify('success', action === 'verify'
        ? text('Attendance verified for payroll.', 'पगारासाठी हजेरी तपासली.')
        : text('Attendance period reopened for corrections.', 'दुरुस्तीसाठी हजेरी कालावधी पुन्हा उघडला.'));
      await loadAttendancePeriod();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Attendance period could not be updated.');
    } finally {
      setSaving(false);
    }
  };

  const saveAdjustment = async (row: PayrollRow) => {
    const fields = adjustments[row.id] ?? { bonus: '0', deduction: '0', advance: '0' };
    try {
      await apiFetch(`/api/payroll/${row.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          bonus_amount: Number(fields.bonus),
          deduction_amount: Number(fields.deduction),
          advance_amount: Number(fields.advance),
        }),
      });
      notify('success', text('Payroll adjustments saved.', 'पगारातील बदल जतन झाले.'));
      await loadPayroll();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Adjustments could not be saved.');
    }
  };

  const approvePayroll = async (row: PayrollRow) => {
    try {
      await apiFetch(`/api/payroll/${row.id}/approve`, { method: 'POST' });
      notify('success', text('Payroll approved.', 'पगार मंजूर झाला.'));
      await loadPayroll();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Payroll could not be approved.');
    }
  };

  const payPayroll = async (row: PayrollRow) => {
    const amount = Number(paymentAmounts[row.id]);
    if (!Number.isFinite(amount) || amount <= 0) {
      notify('error', text('Enter a positive payment amount.', 'योग्य पेमेंट रक्कम भरा.'));
      return;
    }
    const attempt = paymentAttempts[row.id] ?? {
      key: createIdempotencyKey(),
      amount,
      payment_date: todayISO(),
      payment_mode: 'Cash',
    };
    setPaymentAttempts((current) => ({ ...current, [row.id]: attempt }));
    setSaving(true);
    try {
      await apiFetch(`/api/payroll/${row.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          amount: attempt.amount,
          payment_date: attempt.payment_date,
          payment_mode: attempt.payment_mode,
          idempotency_key: attempt.key,
        }),
      });
      notify('success', text('Salary payment recorded.', 'पगार पेमेंट नोंदवले.'));
      setPaymentAttempts((current) => {
        const next = { ...current };
        delete next[row.id];
        return next;
      });
      await loadPayroll();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Salary payment failed.');
    } finally {
      setSaving(false);
    }
  };

  const saveDevice = async (event: React.FormEvent) => {
    event.preventDefault();
    try {
      await apiFetch('/api/biometric/devices', { method: 'POST', body: JSON.stringify(deviceForm) });
      setDeviceForm({ device_name: '', provider: 'CSV', device_identifier: '', location: '' });
      notify('success', text('Device mapping saved. Hardware sync is not enabled.', 'डिव्हाइस मॅपिंग जतन झाले. थेट हार्डवेअर सिंक उपलब्ध नाही.'));
      await loadDevices();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Device could not be saved.');
    }
  };

  const saveMapping = async (event: React.FormEvent) => {
    event.preventDefault();
    const [workerType, workerId] = mappingWorker.split(':');
    if (!mappingDeviceId || !mappingExternalId.trim() || !mappingWorker) {
      notify('error', text('Choose a device, worker, and device user ID.', 'डिव्हाइस, कर्मचारी आणि डिव्हाइस यूजर आयडी निवडा.'));
      return;
    }
    try {
      await apiFetch(`/api/biometric/devices/${mappingDeviceId}/mappings`, {
        method: 'POST',
        body: JSON.stringify({
          external_worker_id: mappingExternalId,
          worker_type: workerType,
          worker_id: Number(workerId),
        }),
      });
      setMappingExternalId('');
      notify('success', text('Device worker mapping saved.', 'डिव्हाइस-कर्मचारी मॅपिंग जतन झाले.'));
      await loadDevices();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Worker mapping could not be saved.');
    }
  };

  const importCsv = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!csv) {
      notify('error', text('Choose a CSV file first.', 'आधी CSV फाइल निवडा.'));
      return;
    }
    setSaving(true);
    try {
      const result = await apiFetch<{ imported_rows: number; skipped_rows: number; errors: string[] }>('/api/biometric/import', {
        method: 'POST',
        body: JSON.stringify({ csv, filename, device_id: deviceId || null }),
      });
      notify(result.skipped_rows ? 'error' : 'success',
        text(`Imported ${result.imported_rows}; skipped ${result.skipped_rows}.`, `${result.imported_rows} आयात; ${result.skipped_rows} वगळले.`));
      setImportErrors(result.errors);
      setCsv('');
      setFilename('');
      await Promise.all([loadDevices(), loadAttendance()]);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'CSV import failed.');
    } finally {
      setSaving(false);
    }
  };

  const inputClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-green-700 focus:outline-none';
  const labelClass = 'mb-1 block text-xs font-semibold text-slate-600';
  const tabs: Array<[HrTab, string, React.FC<{ className?: string }>]> = [
    ['attendance', text('Attendance Register', 'हजेरी रजिस्टर'), CalendarCheck],
    ['payroll', text('Payroll', 'पगार'), WalletCards],
    ['biometric', text('Biometric / CSV', 'बायोमेट्रिक / CSV'), Fingerprint],
  ];
  const visibleTabs = isAdmin ? tabs : tabs.filter(([key]) => key === 'attendance');

  return (
    <div className="space-y-5 pb-4">
      <header>
        <h1 className="text-xl font-bold text-slate-900">{text('Attendance & Payroll', 'हजेरी आणि पगार')}</h1>
        <p className="mt-1 text-sm text-slate-500">{text('Record staff and labour attendance, prepare wages, and import attendance files.', 'कर्मचारी व मजुरांची हजेरी नोंदवा, पगार तयार करा आणि CSV आयात करा.')}</p>
      </header>

      <nav className="flex gap-2 overflow-x-auto border-b border-slate-200">
        {visibleTabs.map(([key, title, Icon]) => (
          <button key={key} type="button" onClick={() => setTab(key)} className={`inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-semibold ${tab === key ? 'border-green-700 text-green-800' : 'border-transparent text-slate-500'}`}>
            <Icon className="h-4 w-4" />{title}
          </button>
        ))}
      </nav>

      {tab === 'attendance' && (
        <section className="space-y-4">
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-end sm:justify-between sm:p-4">
            <div className="grid flex-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              <label><span className={labelClass}>{text('Attendance date', 'हजेरी तारीख')}</span><input type="date" value={date} onChange={(event) => setDate(event.target.value)} className={inputClass} /></label>
              <label><span className={labelClass}>{text('Worker type', 'कर्मचारी प्रकार')}</span><select value={workerFilter} onChange={(event) => setWorkerFilter(event.target.value as 'ALL' | WorkerType)} className={inputClass}><option value="ALL">{text('All staff and labour', 'सर्व कर्मचारी आणि मजूर')}</option><option value="STAFF">{text('Staff', 'कर्मचारी')}</option><option value="LABOUR">{text('Labour', 'मजूर')}</option></select></label>
              <label><span className={labelClass}>{text('Report month', 'अहवाल महिना')}</span><input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className={inputClass} /></label>
            </div>
            {isAdmin && <button type="button" disabled={saving || loading} onClick={() => void saveAttendance()} className="min-h-10 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white disabled:opacity-60">{saving ? text('Saving…', 'जतन होत आहे…') : text('Save attendance', 'हजेरी जतन करा')}</button>}
            {isAdmin && <button type="button" onClick={() => void loadMonthlyAttendance()} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-700">{text('Monthly report', 'मासिक अहवाल')}</button>}
          </div>

          {monthlyAttendance && <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold text-slate-900">{text('Monthly attendance', 'मासिक हजेरी')} · {month}</h2><button type="button" onClick={() => exportToCsv(`attendance-${month}.csv`, ['Worker', 'Type', 'Present', 'Half day', 'Leave', 'Absent', 'Payable days', 'Overtime hours'], monthlyAttendance.map((row) => [row.worker_name, row.worker_type, row.present_days, row.half_days, row.leave_days, row.absent_days, row.payable_days, row.overtime_hours]))} disabled={!monthlyAttendance.length} className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold disabled:opacity-50">CSV</button></div>
            {monthlyAttendance.length === 0 ? <p className="text-sm text-slate-500">{text('No attendance entries for this month.', 'या महिन्यात हजेरी नोंदी नाहीत.')}</p> : <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{monthlyAttendance.map((row) => <div key={`${row.worker_type}-${row.worker_name}`} className="rounded-lg bg-slate-50 p-3 text-sm"><strong>{row.worker_name}</strong><span className="text-xs text-slate-500"> · {row.worker_type}</span><p className="mt-1 text-xs text-slate-600">{text('Present', 'हजर')} {row.present_days} · {text('Half', 'अर्धा')} {row.half_days} · {text('Leave', 'रजा')} {row.leave_days} · {text('Absent', 'गैरहजर')} {row.absent_days} · OT {row.overtime_hours}h</p></div>)}</div>}
          </section>}

          {loading ? <div className="h-32 animate-pulse rounded-xl bg-slate-100" /> : visibleRecords.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">{text('No active workers found.', 'सक्रिय कर्मचारी आढळले नाहीत.')}</div>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {visibleRecords.map((row) => (
                <article key={`${row.worker_type}-${row.worker_id}`} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div><p className="font-semibold text-slate-900">{row.name}</p><p className="text-xs text-slate-500">{row.worker_type === 'STAFF' ? text('Staff', 'कर्मचारी') : text('Labour', 'मजूर')} · {row.mobile}</p></div>
                    <span className={`rounded-full px-2 py-1 text-[10px] font-bold ${row.attendance?.status ? statusClass[row.attendance.status] : 'bg-slate-100 text-slate-500'}`}>{row.attendance?.status?.replace('_', ' ') || text('Not marked', 'नोंद नाही')}</span>
                  </div>
                  {isAdmin && (
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label><span className={labelClass}>{text('Status', 'स्थिती')}</span><select value={row.attendance?.status ?? ''} onChange={(event) => updateAttendance(row.worker_type, row.worker_id, { status: event.target.value as AttendanceStatus })} className={inputClass}><option value="">{text('Choose status', 'स्थिती निवडा')}</option><option value="PRESENT">Present</option><option value="HALF_DAY">Half day</option><option value="LEAVE">Leave</option><option value="ABSENT">Absent</option></select></label>
                      <label><span className={labelClass}>{text('Overtime hours', 'ओव्हरटाइम तास')}</span><input type="number" min="0" max="24" step="0.25" value={row.attendance?.overtime_hours ?? 0} onChange={(event) => updateAttendance(row.worker_type, row.worker_id, { overtime_hours: Number(event.target.value) })} className={inputClass} /></label>
                      <label><span className={labelClass}>{text('Check-in', 'येण्याची वेळ')}</span><input type="time" value={row.attendance?.check_in?.slice(11, 16) ?? ''} onChange={(event) => updateAttendance(row.worker_type, row.worker_id, { check_in: event.target.value ? `${date} ${event.target.value}:00` : null })} className={inputClass} /></label>
                      <label><span className={labelClass}>{text('Check-out', 'जाण्याची वेळ')}</span><input type="time" value={row.attendance?.check_out?.slice(11, 16) ?? ''} onChange={(event) => updateAttendance(row.worker_type, row.worker_id, { check_out: event.target.value ? `${date} ${event.target.value}:00` : null })} className={inputClass} /></label>
                    </div>
                  )}
                  {!isAdmin && <p className="text-sm text-slate-500">{row.attendance ? `${row.attendance.check_in?.slice(11, 16) ?? '—'} – ${row.attendance.check_out?.slice(11, 16) ?? '—'}` : text('Attendance has not been entered for this date.', 'या तारखेची हजेरी नोंदवलेली नाही.')}</p>}
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'payroll' && (
        <section className="space-y-4">
          {isAdmin && (
            <form onSubmit={saveProfile} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 xl:grid-cols-7">
              <label className="xl:col-span-2"><span className={labelClass}>{text('Worker salary profile', 'कर्मचारी पगार प्रोफाइल')}</span><select required value={profileWorker} onChange={(event) => chooseProfile(event.target.value)} className={inputClass}><option value="">{text('Select worker', 'कर्मचारी निवडा')}</option>{workers.map((worker) => <option key={`${worker.worker_type}-${worker.worker_id}`} value={`${worker.worker_type}:${worker.worker_id}`}>{worker.name} · {worker.worker_type}</option>)}</select></label>
              <label><span className={labelClass}>{text('Monthly salary / daily wage', 'मासिक पगार / दैनिक मजुरी')}</span><input type="number" min="0" step="0.01" value={profileRate} onChange={(event) => setProfileRate(event.target.value)} className={inputClass} /></label>
              <label><span className={labelClass}>{text('Hourly overtime rate', 'ओव्हरटाइम तासाचा दर')}</span><input type="number" min="0" step="0.01" value={profileHourly} onChange={(event) => setProfileHourly(event.target.value)} className={inputClass} /></label>
              <label><span className={labelClass}>{text('Working days / month', 'मासिक कामाचे दिवस')}</span><input type="number" min="1" max="31" value={profileWorkingDays} onChange={(event) => setProfileWorkingDays(event.target.value)} className={inputClass} /></label>
              <label><span className={labelClass}>{text('Paid leave days / month', 'मासिक सवेतन रजा')}</span><input type="number" min="0" max="31" value={profilePaidLeaveDays} onChange={(event) => setProfilePaidLeaveDays(event.target.value)} className={inputClass} /></label>
              <label><span className={labelClass}>{text('Change note', 'बदलाची नोंद')}</span><input maxLength={255} value={profileChangeReason} onChange={(event) => setProfileChangeReason(event.target.value)} className={inputClass} /></label>
              <button disabled={saving || !profileWorker} className="min-h-10 self-end rounded-lg border border-green-700 px-3 text-xs font-semibold text-green-800 disabled:opacity-50">{text('Save rate', 'दर जतन')}</button>
            </form>
          )}
          {isAdmin && <section className="space-y-2 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold text-slate-900">{text('Salary profile history', 'पगार प्रोफाइल इतिहास')}</h2>
              <button type="button" disabled={!profileWorker} onClick={() => void loadProfileHistory().catch((error: unknown) => notify('error', error instanceof Error ? error.message : 'Salary history could not be loaded.'))} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold disabled:opacity-50">{text('Load selected worker history', 'निवडलेल्या कर्मचाऱ्याचा इतिहास')}</button>
            </div>
            {!profileHistory.length ? <p className="text-sm text-slate-500">{text('No salary profile history loaded.', 'पगार प्रोफाइल इतिहास उपलब्ध नाही.')}</p> : <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-xs"><thead><tr className="border-b text-slate-500"><th className="py-2">{text('Changed', 'बदल तारीख')}</th><th>{text('Basis / rate', 'प्रकार / दर')}</th><th>{text('Working days', 'कामाचे दिवस')}</th><th>{text('Paid leave', 'सवेतन रजा')}</th><th>{text('Note', 'नोंद')}</th></tr></thead><tbody>{profileHistory.map((item, index) => <tr key={`${item.changed_at}-${index}`} className="border-b border-slate-100"><td className="py-2">{item.changed_at}</td><td>{item.salary_basis} · {formatINR(Number(item.rate_amount))}</td><td>{item.working_days_per_month}</td><td>{item.paid_leave_days_per_month}</td><td>{item.change_reason}</td></tr>)}</tbody></table></div>}
          </section>}
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:items-end sm:justify-between sm:p-4">
            <label><span className={labelClass}>{text('Payroll month', 'पगार महिना')}</span><input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className={inputClass} /></label>
            <div className="flex flex-wrap items-center gap-2">
              {isAdmin && <span className={`rounded-full px-3 py-2 text-xs font-semibold ${attendancePeriod?.status === 'VERIFIED' ? 'bg-green-50 text-green-800' : 'bg-amber-50 text-amber-800'}`}>{attendancePeriod?.status === 'VERIFIED' ? text('Attendance verified', 'हजेरी तपासली') : text('Attendance open', 'हजेरी सुरू')}</span>}
              {isAdmin && <button type="button" disabled={saving || !attendancePeriod} onClick={() => void updateAttendancePeriod(attendancePeriod?.status === 'VERIFIED' ? 'reopen' : 'verify')} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50">{attendancePeriod?.status === 'VERIFIED' ? text('Reopen month', 'महिना पुन्हा उघडा') : text('Verify attendance', 'हजेरी तपासा')}</button>}
              {payroll.length > 0 && <button type="button" onClick={() => exportToCsv(`payroll-${month}.csv`, ['Worker', 'Type', 'Payable days', 'Absent days', 'Overtime hours', 'Base amount', 'Overtime', 'Bonus', 'Deductions', 'Advance', 'Net payable', 'Paid', 'Status'], payroll.map((row) => [row.worker_name, row.worker_type, row.payable_days, row.absent_days, row.overtime_hours, row.base_amount, row.overtime_amount, row.bonus_amount, row.deduction_amount, row.advance_amount, row.net_amount, row.paid_amount, row.status]))} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold">{text('Export CSV', 'CSV निर्यात')}</button>}
              {isAdmin && <button type="button" disabled={saving || attendancePeriod?.status !== 'VERIFIED'} onClick={() => void generatePayroll()} className="min-h-10 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white disabled:opacity-60">{text('Generate / refresh drafts', 'ड्राफ्ट तयार / अपडेट करा')}</button>}
            </div>
          </div>
          {payroll.length === 0 ? <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">{text('No payroll records for this month. Set worker rates and generate payroll.', 'या महिन्याची पगार नोंद नाही. दर सेट करून पगार तयार करा.')}</div> : (
            <div className="grid gap-3 lg:grid-cols-2">
              {payroll.map((row) => {
                const fields = adjustments[row.id] ?? { bonus: '0', deduction: '0', advance: '0' };
                const outstanding = Math.max(0, Number(row.net_amount) - Number(row.paid_amount));
                return (
                  <article key={row.id} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
                    <header className="flex items-start justify-between gap-2"><div><h2 className="font-semibold text-slate-900">{row.worker_name}</h2><p className="text-xs text-slate-500">{row.worker_type} · {row.payable_days} {text('payable days', 'देय दिवस')} · {row.overtime_hours}h OT</p></div><span className={`rounded-full px-2 py-1 text-[10px] font-bold ${row.status === 'PAID' ? 'bg-green-50 text-green-800' : row.status === 'APPROVED' ? 'bg-blue-50 text-blue-800' : 'bg-amber-50 text-amber-800'}`}>{row.status}</span></header>
                    <div className="grid grid-cols-2 gap-2 text-sm"><div className="rounded-lg bg-slate-50 p-2"><span className="block text-xs text-slate-500">{text('Base + overtime', 'मूळ + ओव्हरटाइम')}</span><strong>{formatINR(Number(row.base_amount) + Number(row.overtime_amount))}</strong></div><div className="rounded-lg bg-green-50 p-2"><span className="block text-xs text-slate-500">{text('Net payable', 'निव्वळ देय')}</span><strong>{formatINR(Number(row.net_amount))}</strong></div></div>
                    {isAdmin && row.status === 'DRAFT' && (
                      <div className="grid grid-cols-3 gap-2">
                        {(['bonus', 'deduction', 'advance'] as const).map((field) => <label key={field}><span className={labelClass}>{field}</span><input type="number" min="0" step="0.01" value={fields[field]} onChange={(event) => setAdjustments((current) => ({ ...current, [row.id]: { ...fields, [field]: event.target.value } }))} className={inputClass} /></label>)}
                      </div>
                    )}
                    {isAdmin && <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                      {row.status === 'DRAFT' && <><button type="button" onClick={() => void saveAdjustment(row)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold">{text('Save adjustments', 'बदल जतन करा')}</button><button type="button" onClick={() => void approvePayroll(row)} className="min-h-9 rounded-lg bg-blue-700 px-3 text-xs font-semibold text-white">{text('Approve', 'मंजूर करा')}</button></>}
                      {row.status === 'APPROVED' && outstanding > 0 && <><input aria-label="Payment amount" type="number" min="0.01" max={outstanding} step="0.01" disabled={saving || Boolean(paymentAttempts[row.id])} value={String(paymentAttempts[row.id]?.amount ?? paymentAmounts[row.id] ?? outstanding)} onChange={(event) => setPaymentAmounts((current) => ({ ...current, [row.id]: event.target.value }))} className="min-h-9 w-32 rounded-lg border border-slate-300 px-2 text-sm disabled:bg-slate-100" /><button type="button" disabled={saving} onClick={() => void payPayroll(row)} className="min-h-9 rounded-lg bg-green-700 px-3 text-xs font-semibold text-white disabled:opacity-50">{text('Record payment', 'पेमेंट नोंदवा')}</button></>}
                      <span className="ml-auto self-center text-xs text-slate-500">{text('Paid', 'दिलेला')}: {formatINR(Number(row.paid_amount))} · {text('Due', 'बाकी')}: {formatINR(outstanding)}</span>
                    </div>}
                  </article>
                );
              })}
            </div>
          )}
          <p className="text-xs text-slate-500">{text('Calculation: monthly staff salary is prorated using the configured working-day count; labour is daily rate × payable days. Half-days count as 0.5. Paid leave is limited to the configured monthly allowance; absences and excess leave are unpaid.', 'गणना: मासिक पगार कॉन्फिगर केलेल्या कामाच्या दिवसांनुसार मोजला जातो; मजुरी दैनिक दर × देय दिवस. अर्धा दिवस 0.5; सवेतन रजा मर्यादित आहे, गैरहजर दिवस आणि अतिरिक्त रजा विनावेतन.')}</p>
        </section>
      )}

      {tab === 'biometric' && (
        <section className="space-y-4">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{text('Hardware is not connected yet. Device mapping and validated CSV attendance import are available; ZKTeco/eSSL live sync remains future work.', 'हार्डवेअर अजून जोडलेले नाही. डिव्हाइस मॅपिंग आणि तपासलेली CSV हजेरी आयात उपलब्ध आहे; ZKTeco/eSSL थेट सिंक पुढील काम आहे.')}</div>
          {isAdmin && <form onSubmit={saveDevice} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 xl:grid-cols-5">
            <label><span className={labelClass}>{text('Device name', 'डिव्हाइस नाव')}</span><input required maxLength={128} value={deviceForm.device_name} onChange={(event) => setDeviceForm({ ...deviceForm, device_name: event.target.value })} className={inputClass} /></label>
            <label><span className={labelClass}>{text('Provider', 'प्रदाता')}</span><select value={deviceForm.provider} onChange={(event) => setDeviceForm({ ...deviceForm, provider: event.target.value })} className={inputClass}><option value="CSV">CSV Import</option><option value="ZKTECO">ZKTeco</option><option value="ESSL">eSSL</option></select></label>
            <label><span className={labelClass}>{text('Device identifier', 'डिव्हाइस ओळख')}</span><input required maxLength={128} value={deviceForm.device_identifier} onChange={(event) => setDeviceForm({ ...deviceForm, device_identifier: event.target.value })} className={inputClass} /></label>
            <label><span className={labelClass}>{text('Location', 'ठिकाण')}</span><input maxLength={255} value={deviceForm.location} onChange={(event) => setDeviceForm({ ...deviceForm, location: event.target.value })} className={inputClass} /></label>
            <button className="min-h-10 self-end rounded-lg border border-green-700 px-3 text-sm font-semibold text-green-800">{text('Add device', 'डिव्हाइस जोडा')}</button>
          </form>}
          {devices.length > 0 && <div className="grid gap-2 sm:grid-cols-2">{devices.map((device) => <div key={device.id} className="rounded-xl border border-slate-200 bg-white p-3"><p className="font-semibold text-slate-800">{device.device_name} <span className="text-xs font-normal text-slate-500">· {device.provider}</span></p><p className="text-xs text-slate-500">{device.device_identifier}{device.location ? ` · ${device.location}` : ''}</p></div>)}</div>}
          {isAdmin && <form onSubmit={importCsv} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="font-semibold text-slate-900">{text('Import attendance CSV', 'CSV हजेरी आयात')}</h2>
            <p className="break-all text-xs text-slate-500">attendance_date,status,device_user_id,check_in,check_out,overtime_hours</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label><span className={labelClass}>{text('CSV file (max 2 MB, 2,000 rows)', 'CSV फाइल (कमाल 2 MB, 2,000 ओळी)')}</span><input type="file" accept=".csv,text/csv" className={inputClass} onChange={(event) => { const file = event.target.files?.[0]; if (!file) return; setFilename(file.name); void file.text().then(setCsv).catch(() => notify('error', 'CSV file could not be read.')); }} /></label>
              <label><span className={labelClass}>{text('Mapped device (optional)', 'मॅप केलेले डिव्हाइस (पर्यायी)')}</span><select value={deviceId} onChange={(event) => setDeviceId(event.target.value)} className={inputClass}><option value="">{text('CSV without device mapping', 'डिव्हाइस मॅपिंगशिवाय CSV')}</option>{devices.map((device) => <option key={device.id} value={device.id}>{device.device_name} · {device.provider}</option>)}</select></label>
            </div>
            <button disabled={saving || !csv} className="min-h-10 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50">{saving ? text('Importing…', 'आयात होत आहे…') : text('Validate & import', 'तपासा आणि आयात करा')}</button>
            {importErrors.length > 0 && <div role="status" className="max-h-40 overflow-auto rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><strong>{text('Skipped rows:', 'वगळलेल्या ओळी:')}</strong><ul className="mt-1 list-inside list-disc">{importErrors.map((error) => <li key={error}>{error}</li>)}</ul></div>}
          </form>}
          {isAdmin && devices.length > 0 && <form onSubmit={saveMapping} className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 xl:grid-cols-4">
            <label><span className={labelClass}>{text('Device', 'डिव्हाइस')}</span><select value={mappingDeviceId} onChange={(event) => setMappingDeviceId(event.target.value)} className={inputClass}>{devices.map((device) => <option key={device.id} value={device.id}>{device.device_name}</option>)}</select></label>
            <label><span className={labelClass}>{text('Device user ID', 'डिव्हाइस यूजर आयडी')}</span><input required maxLength={128} value={mappingExternalId} onChange={(event) => setMappingExternalId(event.target.value)} className={inputClass} /></label>
            <label><span className={labelClass}>{text('Nursery worker', 'नर्सरी कर्मचारी')}</span><select required value={mappingWorker} onChange={(event) => setMappingWorker(event.target.value)} className={inputClass}><option value="">{text('Select worker', 'कर्मचारी निवडा')}</option>{workers.map((worker) => <option key={`${worker.worker_type}-${worker.worker_id}`} value={`${worker.worker_type}:${worker.worker_id}`}>{worker.name} · {worker.worker_type}</option>)}</select></label>
            <button className="min-h-10 self-end rounded-lg border border-green-700 px-3 text-sm font-semibold text-green-800">{text('Map worker', 'कर्मचारी मॅप करा')}</button>
          </form>}
          {mappings.length > 0 && <section className="space-y-2"><h2 className="font-semibold text-slate-900">{text('Device worker mappings', 'डिव्हाइस-कर्मचारी मॅपिंग')}</h2><div className="grid gap-2 sm:grid-cols-2">{mappings.map((mapping) => <div key={mapping.id} className="rounded-lg border border-slate-200 bg-white p-3 text-sm"><strong>{mapping.worker_name}</strong><span className="text-slate-500"> · {mapping.worker_type} · ID {mapping.external_worker_id}</span></div>)}</div></section>}
          {imports.length > 0 && <section className="space-y-2"><h2 className="font-semibold text-slate-900">{text('Recent imports', 'अलीकडील आयात')}</h2>{imports.map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3 text-sm"><span>{item.source_filename || `Import #${item.id}`}</span><span className="text-xs text-slate-500">{item.imported_rows}/{item.rows_total} {text('imported', 'आयात')} · {item.skipped_rows} {text('skipped', 'वगळले')} · {item.status}</span></div>)}</section>}
        </section>
      )}
    </div>
  );
};
