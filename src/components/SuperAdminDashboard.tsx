import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Building2, Download, LogOut, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { apiFetch, exportToCsv } from '../lib/api.ts';
import type { Lang } from '../i18n/translations.ts';
import type { AuthUser } from './LoginScreen.tsx';

interface Nursery {
  id: number;
  nursery_name: string;
  owner_name: string;
  phone: string;
  email: string;
  village: string;
  district: string;
  state: string;
  owner_user_id: number | null;
  status: 'active' | 'inactive';
  created_at: string;
  admin_username: string | null;
  admin_email: string | null;
  farmer_count: number;
  sale_count: number;
}

interface OwnerAccount {
  id: number;
  name: string;
  username: string;
}

interface FarmerPurchaseRow {
  farmer_name: string;
  mobile: string;
  village: string;
  district: string;
  nursery_name: string;
  invoice_number: string | null;
  purchase_at: string | null;
  total_amount: number | null;
  total_quantity: number;
  items: string | null;
}

interface NurseryForm {
  nurseryName: string;
  ownerName: string;
  phone: string;
  email: string;
  village: string;
  district: string;
  state: string;
  username: string;
  loginEmail: string;
  password: string;
  status: 'active' | 'inactive';
  ownerUserId: string;
}

const emptyForm: NurseryForm = {
  nurseryName: '',
  ownerName: '',
  phone: '',
  email: '',
  village: '',
  district: '',
  state: 'Maharashtra',
  username: '',
  loginEmail: '',
  password: '',
  status: 'active',
  ownerUserId: '',
};

interface SuperAdminDashboardProps {
  user: AuthUser;
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  onSignOut: () => void;
}

export const SuperAdminDashboard: React.FC<SuperAdminDashboardProps> = ({ user, lang, onChangeLang, onSignOut }) => {
  const [nurseries, setNurseries] = useState<Nursery[]>([]);
  const [owners, setOwners] = useState<OwnerAccount[]>([]);
  const [rows, setRows] = useState<FarmerPurchaseRow[]>([]);
  const [districts, setDistricts] = useState<string[]>([]);
  const [villages, setVillages] = useState<string[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [form, setForm] = useState<NurseryForm>(emptyForm);
  const [staffForm, setStaffForm] = useState({
    nurseryId: '',
    name: '',
    username: '',
    email: '',
    mobile: '',
    password: '',
    role: 'staff' as 'staff' | 'manager',
  });
  const [filters, setFilters] = useState({ nurseryId: 'all', district: '', village: '', from: '', to: '', search: '' });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [issuedCredentials, setIssuedCredentials] = useState<{ username: string; email: string; password: string } | null>(null);
  const [issuedStaffCredentials, setIssuedStaffCredentials] = useState<{
    username: string;
    email: string;
    password: string;
  } | null>(null);

  const loadNurseries = useCallback(async () => {
    const [nurseryResponse, filterResponse, ownerResponse] = await Promise.all([
      apiFetch<{ nurseries: Nursery[] }>('/api/super-admin/nurseries'),
      apiFetch<{ districts: Array<{ value: string }>; villages: Array<{ value: string }> }>(
        '/api/super-admin/analytics/filters'
      ),
      apiFetch<{ owners: OwnerAccount[] }>('/api/super-admin/owners'),
    ]);
    setNurseries(nurseryResponse.nurseries);
    setOwners(ownerResponse.owners);
    setDistricts(filterResponse.districts.map((row) => row.value));
    setVillages(filterResponse.villages.map((row) => row.value));
  }, []);

  const loadAnalytics = useCallback(async () => {
    const query = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value) query.set(key, value);
    });
    const response = await apiFetch<{ rows: FarmerPurchaseRow[] }>(
      `/api/super-admin/analytics/farmers?${query.toString()}`
    );
    setRows(response.rows);
  }, [filters]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      await Promise.all([loadNurseries(), loadAnalytics()]);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Failed to load Super Admin data.');
    } finally {
      setLoading(false);
    }
  }, [loadAnalytics, loadNurseries]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const setField = (field: keyof NurseryForm, value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const startEdit = (nursery: Nursery) => {
    setIssuedCredentials(null);
    setSelectedId(nursery.id);
    setForm({
      nurseryName: nursery.nursery_name,
      ownerName: nursery.owner_name,
      phone: nursery.phone,
      email: nursery.email,
      village: nursery.village,
      district: nursery.district,
      state: nursery.state,
      username: nursery.admin_username || '',
      loginEmail: nursery.admin_email || nursery.email,
      password: '',
      status: nursery.status,
      ownerUserId: '',
    });
    setMessage('');
    setError('');
  };

  const resetForm = () => {
    setSelectedId(null);
    setForm(emptyForm);
  };

  const saveNursery = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setMessage('');
    setError('');
    try {
      if (selectedId) {
        await apiFetch(`/api/super-admin/nurseries/${selectedId}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        setMessage('Nursery details and credentials updated.');
      } else {
        const created = await apiFetch<{ username: string; loginEmail: string }>('/api/super-admin/nurseries', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        if (created.username) {
          setIssuedCredentials({
            username: created.username,
            email: created.loginEmail,
            password: form.password,
          });
          setMessage('Nursery registered. Share these credentials securely with its administrator.');
        } else {
          setMessage('Nursery registered and assigned to the selected owner account.');
        }
      }
      resetForm();
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not save nursery.');
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (nursery: Nursery) => {
    setError('');
    setMessage('');
    try {
      await apiFetch(`/api/super-admin/nurseries/${nursery.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          nurseryName: nursery.nursery_name,
          ownerName: nursery.owner_name,
          phone: nursery.phone,
          email: nursery.email,
          village: nursery.village,
          district: nursery.district,
          state: nursery.state,
          status: nursery.status === 'active' ? 'inactive' : 'active',
        }),
      });
      await refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not change nursery access.');
    }
  };

  const createStaffUser = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    try {
      const created = await apiFetch<{ username: string; email: string }>(`/api/super-admin/nurseries/${staffForm.nurseryId}/users`, {
        method: 'POST',
        body: JSON.stringify(staffForm),
      });
      setIssuedStaffCredentials({
        username: created.username,
        email: created.email,
        password: staffForm.password,
      });
      setStaffForm((current) => ({ ...current, name: '', username: '', email: '', mobile: '', password: '' }));
      setMessage('Nursery user created. Share the credentials securely with the staff member.');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not create nursery user.');
    }
  };

  const summary = useMemo(
    () => ({
      nurseries: nurseries.length,
      active: nurseries.filter((nursery) => nursery.status === 'active').length,
      farmers: nurseries.reduce((total, nursery) => total + Number(nursery.farmer_count), 0),
      sales: nurseries.reduce((total, nursery) => total + Number(nursery.sale_count), 0),
    }),
    [nurseries]
  );

  const exportRows = () => {
    exportToCsv(
      'nursery-farmer-purchase-analytics.csv',
      ['Farmer', 'Contact', 'Village', 'District', 'Nursery', 'Invoice', 'Purchase Date/Time', 'Items', 'Quantity', 'Total Amount'],
      rows.map((row) => [
        row.farmer_name,
        row.mobile,
        row.village,
        row.district,
        row.nursery_name,
        row.invoice_number,
        row.purchase_at,
        row.items,
        row.total_quantity,
        row.total_amount,
      ])
    );
  };

  const inputClass = 'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-green-700 focus:outline-none focus:ring-1 focus:ring-green-700';
  const labelClass = 'mb-1 block text-xs font-medium text-slate-700';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-green-700 text-white"><ShieldCheck className="h-4 w-4" /></div>
          <div>
            <div className="text-sm font-bold">Super Admin</div>
            <div className="text-[11px] text-slate-500">{user.name}</div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => onChangeLang(lang === 'en' ? 'mr' : 'en')} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            {lang === 'en' ? 'मराठी' : 'English'}
          </button>
          <button type="button" onClick={onSignOut} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-50">
            <LogOut className="h-3.5 w-3.5" /> Sign out
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Nursery Management</h1>
            <p className="mt-1 text-sm text-slate-600">Manage independent nursery workspaces and centralized farmer insights.</p>
          </div>
          <button type="button" onClick={refresh} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        {error && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}
        {message && <div role="status" className="rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">{message}</div>}
        {issuedCredentials && (
          <div className="rounded-lg border border-green-200 bg-white px-4 py-3 text-sm">
            <div className="font-semibold text-green-800">Initial nursery administrator credentials</div>
            <div className="mt-2 grid gap-1 text-slate-700 sm:grid-cols-3">
              <div>User ID: <span className="font-mono font-semibold">{issuedCredentials.username}</span></div>
              <div>Email: <span className="font-mono">{issuedCredentials.email || 'Not set'}</span></div>
              <div>Temporary password: <span className="font-mono font-semibold">{issuedCredentials.password}</span></div>
            </div>
            <button type="button" onClick={() => setIssuedCredentials(null)} className="mt-2 text-xs font-semibold text-slate-500 underline">Hide credentials</button>
          </div>
        )}

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ['Registered Nurseries', summary.nurseries],
            ['Active Workspaces', summary.active],
            ['Farmers', summary.farmers],
            ['Sales', summary.sales],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">{label}</div>
              <div className="mt-1 text-2xl font-bold">{value}</div>
            </div>
          ))}
        </section>

        <section className="grid gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(340px,0.7fr)]">
          <div className="rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
              <h2 className="font-semibold">Registered Nurseries</h2>
              <span className="text-xs text-slate-500">{nurseries.length} total</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="bg-slate-50 text-slate-500">
                  <tr>{['Nursery / Owner', 'Location', 'Admin Login', 'Farmers / Sales', 'Status', 'Actions'].map((heading) => <th key={heading} className="px-3 py-3 font-semibold">{heading}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {nurseries.map((nursery) => (
                    <tr key={nursery.id}>
                      <td className="px-3 py-3">
                        <div className="font-semibold">{nursery.nursery_name}</div>
                        <div className="mt-1 text-slate-500">{nursery.owner_name} · {nursery.phone}</div>
                      </td>
                      <td className="px-3 py-3">{[nursery.village, nursery.district, nursery.state].filter(Boolean).join(', ') || '—'}</td>
                      <td className="px-3 py-3">
                        <div>{nursery.admin_username || '—'}</div>
                        <div className="text-slate-500">{nursery.admin_email || nursery.email}</div>
                      </td>
                      <td className="px-3 py-3">{nursery.farmer_count} / {nursery.sale_count}</td>
                      <td className="px-3 py-3">
                        <span className={`rounded-full px-2 py-1 font-semibold ${nursery.status === 'active' ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
                          {nursery.status}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex gap-2">
                          <button type="button" onClick={() => startEdit(nursery)} className="font-semibold text-blue-700 hover:underline">Edit</button>
                          <button type="button" onClick={() => toggleStatus(nursery)} className="font-semibold text-amber-700 hover:underline">
                            {nursery.status === 'active' ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!nurseries.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">No nurseries registered yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <form onSubmit={saveNursery} className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <Building2 className="h-4 w-4 text-green-700" />
              <h2 className="font-semibold">{selectedId ? 'Edit Nursery & Credentials' : 'Register New Nursery'}</h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {([
                ['nurseryName', 'Nursery Name'],
                ['ownerName', 'Owner Name'],
                ['phone', 'Phone'],
                ['email', 'Nursery Email'],
                ['village', 'Village'],
                ['district', 'District'],
                ['state', 'State'],
                ['username', 'Login User ID'],
                ['loginEmail', 'Login Email'],
              ] as Array<[keyof NurseryForm, string]>).map(([field, label]) => (
                form.ownerUserId && ['username', 'loginEmail'].includes(field) ? null :
                <label key={field} className={labelClass}>
                  {label}
                  <input
                    className={inputClass}
                    required={['nurseryName', 'ownerName'].includes(field) || (field === 'username' && !form.ownerUserId)}
                    value={form[field]}
                    onChange={(event) => setField(field, event.target.value)}
                  />
                </label>
              ))}
              <label className={labelClass}>
                {selectedId ? 'Reassign Owner (optional)' : 'Assign Existing Owner'}
                <select className={inputClass} value={form.ownerUserId} onChange={(event) => {
                  const ownerUserId = event.target.value;
                  setField('ownerUserId', ownerUserId);
                  const selectedOwner = owners.find((owner) => String(owner.id) === ownerUserId);
                  if (selectedOwner) {
                    setField('ownerName', selectedOwner.name);
                  } else if (selectedId) {
                    const nursery = nurseries.find((row) => row.id === selectedId);
                    if (nursery) setField('ownerName', nursery.owner_name);
                  }
                }}>
                  <option value="">
                    {selectedId ? 'Keep current owner (credentials below)' : 'Create a new owner login below'}
                  </option>
                  {owners.map((owner) => (
                    <option key={owner.id} value={owner.id}>{owner.name} ({owner.username})</option>
                  ))}
                </select>
              </label>
              {!form.ownerUserId && (
                <label className={labelClass}>
                  {selectedId ? 'New Password (optional)' : 'Initial Password'}
                  <input className={inputClass} type="password" autoComplete="new-password" required={!selectedId} minLength={12} value={form.password} onChange={(event) => setField('password', event.target.value)} />
                </label>
              )}
              {selectedId && (
                <label className={labelClass}>
                  Access Status
                  <select className={inputClass} value={form.status} onChange={(event) => setField('status', event.target.value)}>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </label>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={saving} className="rounded-lg bg-green-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50">
                {saving ? 'Saving…' : selectedId ? 'Save Changes' : 'Register Nursery'}
              </button>
              {selectedId && <button type="button" onClick={resetForm} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm">Cancel Edit</button>}
            </div>
          </form>
        </section>

        <form onSubmit={createStaffUser} className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3">
            <ShieldCheck className="h-4 w-4 text-green-700" />
            <div>
              <h2 className="font-semibold">Register Nursery User</h2>
              <p className="mt-1 text-xs text-slate-500">All user accounts are provisioned centrally by the Super Admin.</p>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <label className={labelClass}>Nursery
              <select className={inputClass} required value={staffForm.nurseryId} onChange={(event) => setStaffForm((current) => ({ ...current, nurseryId: event.target.value }))}>
                <option value="">Select nursery</option>
                {nurseries.map((nursery) => <option key={nursery.id} value={nursery.id}>{nursery.nursery_name}</option>)}
              </select>
            </label>
            {([
              ['name', 'Full Name'],
              ['username', 'User ID'],
              ['email', 'Email'],
              ['mobile', 'Phone'],
              ['password', 'Temporary Password'],
            ] as const).map(([field, label]) => (
              <label key={field} className={labelClass}>{label}
                <input
                  className={inputClass}
                  required={field !== 'email' && field !== 'mobile'}
                  type={field === 'password' ? 'password' : 'text'}
                  minLength={field === 'password' ? 12 : undefined}
                  autoComplete={field === 'password' ? 'new-password' : undefined}
                  value={staffForm[field]}
                  onChange={(event) => setStaffForm((current) => ({ ...current, [field]: event.target.value }))}
                />
              </label>
            ))}
            <label className={labelClass}>Role
              <select
                className={inputClass}
                value={staffForm.role}
                onChange={(event) => setStaffForm((current) => ({
                  ...current,
                  role: event.target.value === 'manager' ? 'manager' : 'staff',
                }))}
              >
                <option value="manager">Manager</option>
                <option value="staff">Staff</option>
              </select>
            </label>
          </div>
          <button type="submit" className="mt-4 rounded-lg bg-green-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-800">Create Nursery User</button>
        </form>
        {issuedStaffCredentials && (
          <div className="rounded-lg border border-green-200 bg-white px-4 py-3 text-sm">
            <div className="font-semibold text-green-800">Initial nursery user credentials</div>
            <div className="mt-2 grid gap-1 text-slate-700 sm:grid-cols-3">
              <div>User ID: <span className="font-mono font-semibold">{issuedStaffCredentials.username}</span></div>
              <div>Email: <span className="font-mono">{issuedStaffCredentials.email || 'Not set'}</span></div>
              <div>Temporary password: <span className="font-mono font-semibold">{issuedStaffCredentials.password}</span></div>
            </div>
            <button type="button" onClick={() => setIssuedStaffCredentials(null)} className="mt-2 text-xs font-semibold text-slate-500 underline">Hide credentials</button>
          </div>
        )}

        <section className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
            <div>
              <h2 className="font-semibold">Nursery-Wise Farmer & Purchase Analytics</h2>
              <p className="mt-1 text-xs text-slate-500">Purchase lines are grouped by invoice; data can be exported as CSV for Excel.</p>
            </div>
            <button type="button" onClick={exportRows} disabled={!rows.length} className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-40">
              <Download className="h-4 w-4" /> Export CSV
            </button>
          </div>
          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6">
            <label className={labelClass}>Nursery
              <select className={inputClass} value={filters.nurseryId} onChange={(event) => setFilters((current) => ({ ...current, nurseryId: event.target.value }))}>
                <option value="all">All nurseries</option>
                {nurseries.map((nursery) => <option key={nursery.id} value={nursery.id}>{nursery.nursery_name}</option>)}
              </select>
            </label>
            <label className={labelClass}>District
              <select className={inputClass} value={filters.district} onChange={(event) => setFilters((current) => ({ ...current, district: event.target.value }))}>
                <option value="">All districts</option>
                {districts.map((value) => <option key={value}>{value}</option>)}
              </select>
            </label>
            <label className={labelClass}>Village
              <select className={inputClass} value={filters.village} onChange={(event) => setFilters((current) => ({ ...current, village: event.target.value }))}>
                <option value="">All villages</option>
                {villages.map((value) => <option key={value}>{value}</option>)}
              </select>
            </label>
            <label className={labelClass}>From
              <input className={inputClass} type="date" value={filters.from} onChange={(event) => setFilters((current) => ({ ...current, from: event.target.value }))} />
            </label>
            <label className={labelClass}>To
              <input className={inputClass} type="date" value={filters.to} onChange={(event) => setFilters((current) => ({ ...current, to: event.target.value }))} />
            </label>
            <label className={labelClass}>Search
              <div className="relative">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                <input className={`${inputClass} pl-8`} placeholder="Farmer, phone, village…" value={filters.search} onChange={(event) => setFilters((current) => ({ ...current, search: event.target.value }))} />
              </div>
            </label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>{['Farmer / Contact', 'Village / District', 'Nursery', 'Purchase Date', 'Items / Quantity', 'Invoice / Total'].map((heading) => <th key={heading} className="px-4 py-3 font-semibold">{heading}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((row, index) => (
                  <tr key={`${row.invoice_number}-${index}`}>
                    <td className="px-4 py-3"><div className="font-semibold">{row.farmer_name}</div><div className="text-slate-500">{row.mobile}</div></td>
                    <td className="px-4 py-3">{[row.village, row.district].filter(Boolean).join(', ') || '—'}</td>
                    <td className="px-4 py-3">{row.nursery_name}</td>
                    <td className="px-4 py-3">{row.purchase_at || '—'}</td>
                    <td className="max-w-[360px] px-4 py-3"><div>{row.items || '—'}</div><div className="mt-1 text-slate-500">Total quantity: {row.total_quantity}</div></td>
                    <td className="px-4 py-3"><div>{row.invoice_number}</div><div className="mt-1 font-semibold text-slate-800">₹{Number(row.total_amount || 0).toFixed(2)}</div></td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">{loading ? 'Loading analytics…' : 'No purchase records match these filters.'}</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">{rows.length} purchase records shown (maximum 20,000).</div>
        </section>
      </main>
    </div>
  );
};
