import React, { useEffect, useState } from 'react';
import { Download, Printer, ShieldCheck, DatabaseBackup, CheckCheck, RotateCcw } from 'lucide-react';
import { apiFetch, exportToCsv, exportToExcel, formatDate, formatINR, formatNumber, getAuthToken, todayISO } from '../lib/api.ts';
import { getProductTypeLabel, getStatusLabel, tr, type Lang } from '../i18n/translations.ts';
import { ConfirmDialog, PWAInstallButton } from './PWAComponents.tsx';

export const ReportsAndSettingsPage: React.FC<{
  mode: 'reports' | 'settings' | 'notifications';
  role: string;
  lang: Lang;
  onChangeLang: (lang: Lang) => void;
  subView: string;
  onSubViewChange: (sub: string) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ mode, role, lang, onChangeLang, subView, onSubViewChange, notify }) => {
  const canManageNursery = role === 'nursery_admin';
  const [from, setFrom] = useState(todayISO().slice(0, 8) + '01');
  const [to, setTo] = useState(todayISO());
  const [rep, setRep] = useState<Record<string, unknown> | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [reportFilters, setReportFilters] = useState({ farmer_id: '', supplier_id: '', product_id: '', category_id: '' });
  const [reportOptions, setReportOptions] = useState<{
    farmers: Array<{ id: number; name: string }>;
    suppliers: Array<{ id: number; name: string }>;
    products: Array<{ id: number; name: string }>;
    categories: Array<{ id: number; name: string }>;
  }>({ farmers: [], suppliers: [], products: [], categories: [] });

  // Notifications
  const [notifications, setNotifications] = useState<Array<Record<string, unknown>>>([]);

  // Settings
  const [settings, setSettings] = useState<Record<string, unknown>>({});
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [backups, setBackups] = useState<Array<Record<string, unknown>>>([]);
  const [backupStorage, setBackupStorage] = useState<Record<string, unknown> | null>(null);
  const [verifyingBackup, setVerifyingBackup] = useState<string | null>(null);
  const [pwdForm, setPwdForm] = useState({ current_password: '', new_password: '' });
  const [restoreTarget, setRestoreTarget] = useState<string | null>(null);

  const loadReports = async () => {
    try {
      const params = new URLSearchParams({ from, to });
      Object.entries(reportFilters).forEach(([key, value]) => {
        if (value) params.set(key, value);
      });
      const [res, farmerData, supplierData, productData, categoryData] = await Promise.all([
        apiFetch<Record<string, unknown>>(`/api/reports?${params.toString()}`),
        apiFetch<{ farmers: Array<{ id: number; name: string }> }>('/api/farmers'),
        apiFetch<{ suppliers: Array<{ id: number; name: string }> }>('/api/suppliers'),
        apiFetch<{ products: Array<{ id: number; name: string }> }>('/api/products?active=1'),
        apiFetch<{ categories: Array<{ id: number; name: string }> }>('/api/categories'),
      ]);
      setRep(res);
      setReportOptions({
        farmers: farmerData.farmers,
        suppliers: supplierData.suppliers,
        products: productData.products,
        categories: categoryData.categories,
      });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load reports');
    }
  };

  const loadNotifications = async () => {
    try {
      const res = await apiFetch<{ notifications: Array<Record<string, unknown>> }>('/api/notifications');
      setNotifications(res.notifications);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load notifications');
    }
  };

  const loadSettings = async () => {
    try {
      const [sRes, uRes, aRes, bRes] = await Promise.all([
        apiFetch<{ settings: Record<string, unknown> }>('/api/settings'),
        apiFetch<{ users: Array<Record<string, unknown>> }>('/api/users'),
        apiFetch<{ logs: Array<Record<string, unknown>> }>('/api/audit-logs'),
        canManageNursery
          ? apiFetch<{ backups: Array<Record<string, unknown>>; storage?: Record<string, unknown> }>('/api/backups')
          : Promise.resolve({ backups: [], storage: undefined }),
      ]);
      setSettings(sRes.settings);
      setUsers(uRes.users);
      setAuditLogs(aRes.logs);
      setBackups(bRes.backups);
      setBackupStorage(bRes.storage ?? null);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load settings');
    }
  };

  useEffect(() => {
    if (mode === 'reports') loadReports();
    else if (mode === 'notifications') loadNotifications();
    else loadSettings();
  }, [mode, subView]);

  if (mode === 'notifications') {
    const markRead = async (id: number) => {
      await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
      loadNotifications();
    };
    const markAll = async () => {
      await apiFetch('/api/notifications/read-all', { method: 'POST' });
      loadNotifications();
    };

    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{tr('navNotifications', lang)}</h1>
            <p className="text-xs text-slate-500">
              {lang === 'mr'
                ? 'कमी साठा, कालबाह्य बियाणे, काढणी स्मरणपत्रे व उत्पादनाशी संबंधित थेट सूचना.'
                : 'Live alerts generated from stock levels, batch expiry dates, production readiness, and harvest reminders.'}
            </p>
          </div>
          <button
            type="button"
            onClick={markAll}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <CheckCheck className="w-4 h-4 text-green-700" />
            <span>{lang === 'mr' ? 'सर्व वाचले म्हणून चिन्हांकित करा' : 'Mark All Read'}</span>
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {notifications.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">{tr('noData', lang)}</div>
          ) : (
            notifications.map((n) => (
              <div
                key={String(n.id)}
                className={`p-4 flex items-start justify-between gap-3 ${Number(n.is_read) === 0 ? 'bg-green-50/40' : ''}`}
              >
                <div>
                  <div className="text-sm font-semibold text-slate-900">
                    {lang === 'mr' && n.title_mr ? String(n.title_mr) : String(n.title)}
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">
                    {lang === 'mr' && n.message_mr ? String(n.message_mr) : String(n.message)}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 mt-1">{String(n.created_at)}</div>
                </div>
                {Number(n.is_read) === 0 && (
                  <button
                    type="button"
                    onClick={() => markRead(Number(n.id))}
                    className="text-xs font-semibold text-green-700 hover:underline shrink-0"
                  >
                    {lang === 'mr' ? 'वाचले' : 'Mark Read'}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  if (mode === 'reports') {
    const pnl = (rep?.pnl ?? {}) as Record<string, number>;
    const stockByCategory = (rep?.stockByCategory ?? []) as Array<Record<string, unknown>>;
    const sourcePlantStock = (rep?.sourcePlantStock ?? []) as Array<Record<string, unknown>>;
    const purchaseBySupplier = (rep?.purchaseBySupplier ?? []) as Array<Record<string, unknown>>;
    const productionReport = (rep?.productionReport ?? []) as Array<Record<string, unknown>>;
    const salesBySource = (rep?.salesBySource ?? []) as Array<Record<string, unknown>>;
    const salesByProduct = (rep?.salesByProduct ?? []) as Array<Record<string, unknown>>;
    const collectionByMode = (rep?.collectionByMode ?? []) as Array<Record<string, unknown>>;
    const topFarmers = (rep?.topFarmers ?? []) as Array<Record<string, unknown>>;
    const labourReport = (rep?.labourReport ?? []) as Array<Record<string, unknown>>;
    const wastage = (rep?.wastageReport ?? {}) as Record<string, Array<Record<string, unknown>>>;

    const reportTabs: Array<[string, string]> = [
      ['pnl', lang === 'mr' ? 'नफा-तोटा (P&L)' : 'Profit & Loss'],
      ['stock', lang === 'mr' ? 'साठा अहवाल' : 'Stock & Source'],
      ['sales', lang === 'mr' ? 'विक्री अहवाल' : 'Sales Reports'],
      ['purchase', lang === 'mr' ? 'खरेदी अहवाल' : 'Purchase Reports'],
      ['production', lang === 'mr' ? 'उत्पादन व खर्च' : 'Production Costing'],
      ['farmers', lang === 'mr' ? 'शेतकरी अहवाल' : 'Farmer Reports'],
      ['labour', lang === 'mr' ? 'मजूर अहवाल' : 'Labour Reports'],
      ['wastage', lang === 'mr' ? 'नासाडी / नुकसान' : 'Wastage Reports'],
    ];

    const currentReportData = () => {
      if (subView === 'stock') {
        return {
          filename: 'source-plant-stock',
          headers: ['Plant', 'Variety', 'Purchased', 'Nursery Produced', 'Total Qty', 'Stock Value'],
          rows: sourcePlantStock.map((r) => [String(r.name), String(r.variety), Number(r.purchased_qty), Number(r.produced_qty), Number(r.total_qty), Number(r.total_value)]),
        };
      }
      if (subView === 'sales') {
        return {
          filename: 'sales-by-product',
          headers: ['Product', 'Source', 'Qty Sold', 'Revenue', 'COGS', 'Gross Profit'],
          rows: salesByProduct.map((r) => [String(r.name), String(r.source), Number(r.qty_sold), Number(r.revenue), Number(r.cogs), Number(r.revenue) - Number(r.cogs)]),
        };
      }
      if (subView === 'production') {
        return {
          filename: 'production-costing',
          headers: ['Batch', 'Crop', 'Sowing Date', 'Stage', 'Germ %', 'Ready Qty', 'Batch Cost', 'Cost Per Plant'],
          rows: productionReport.map((r) => [String(r.batch_code), String(r.crop_name), String(r.sowing_date), String(r.stage), Number(r.germination_rate), Number(r.final_ready_qty), Number(r.total_batch_cost), Number(r.cost_per_good_plant)]),
        };
      }
      if (subView === 'purchase') {
        return {
          filename: 'purchases-by-supplier',
          headers: ['Supplier', 'Village', 'Purchase Count', 'Total Purchased', 'Paid', 'Outstanding'],
          rows: purchaseBySupplier.map((r) => [String(r.name), String(r.village || ''), Number(r.purchase_count), Number(r.total_purchased), Number(r.total_paid), Number(r.outstanding)]),
        };
      }
      if (subView === 'farmers') {
        return {
          filename: 'farmers-and-outstanding',
          headers: ['Farmer', 'Mobile', 'Village', 'Invoice Count', 'Total Spent', 'Paid', 'Outstanding'],
          rows: topFarmers.map((r) => [String(r.name), String(r.mobile), String(r.village || ''), Number(r.invoice_count), Number(r.total_spent), Number(r.total_paid), Number(r.outstanding)]),
        };
      }
      if (subView === 'labour') {
        return {
          filename: 'labour-cost-and-wages',
          headers: ['Worker', 'Work Type', 'Days', 'Earned', 'Paid', 'Pending'],
          rows: labourReport.map((r) => [String(r.name), String(r.work_type), Number(r.total_days), Number(r.total_earned), Number(r.total_paid), Number(r.total_pending)]),
        };
      }
      if (subView === 'wastage') {
        const rows = Object.entries(wastage).flatMap(([category, entries]) => entries.map((row) => [
          category,
          String(row.product_name ?? row.name ?? ''),
          String(row.purchase_number ?? row.batch_code ?? row.reference ?? ''),
          String(row.purchase_date ?? row.activity_date ?? row.created_at ?? ''),
          Number(row.qty_rejected ?? row.qty_damaged ?? row.quantity ?? 0),
          String(row.rejection_reason ?? row.reason ?? ''),
        ]));
        return {
          filename: 'wastage-and-damage',
          headers: ['Category', 'Item', 'Reference', 'Date', 'Quantity', 'Reason'],
          rows,
        };
      }
      return {
        filename: 'financial-pnl',
        headers: ['Metric', 'Amount'],
        rows: [
            ['Revenue', pnl.revenue],
            ['COGS', pnl.cogs],
            ['Gross Profit', pnl.gross_profit],
            ['Operating Expenses', pnl.operating_expenses],
            ['General Labour', pnl.general_labour],
            ['Net Profit', pnl.net_profit],
        ],
      };
    };
    const exportCurrentReport = () => {
      const report = currentReportData();
      exportToCsv(`${report.filename}.csv`, report.headers, report.rows);
    };
    const exportCurrentExcel = async () => {
      const report = currentReportData();
      setExportingExcel(true);
      try {
        await exportToExcel(`${report.filename}.xlsx`, report.headers, report.rows, subView);
        notify('success', 'Excel report downloaded.');
      } catch (error) {
        notify('error', error instanceof Error ? error.message : 'Excel export failed.');
      } finally {
        setExportingExcel(false);
      }
    };

    const filterFields: Array<{
      key: keyof typeof reportFilters;
      label: string;
      options: Array<{ id: number; name: string }>;
    }> = subView === 'sales'
      ? [
          { key: 'farmer_id', label: lang === 'mr' ? 'शेतकरी' : 'Farmer', options: reportOptions.farmers },
          { key: 'product_id', label: lang === 'mr' ? 'उत्पादन' : 'Product', options: reportOptions.products },
          { key: 'category_id', label: lang === 'mr' ? 'वर्ग' : 'Category', options: reportOptions.categories },
        ]
      : subView === 'purchase'
        ? [{ key: 'supplier_id', label: lang === 'mr' ? 'पुरवठादार' : 'Supplier', options: reportOptions.suppliers }]
        : subView === 'stock' || subView === 'production'
          ? [
              { key: 'product_id', label: lang === 'mr' ? 'उत्पादन' : 'Product', options: reportOptions.products },
              { key: 'category_id', label: lang === 'mr' ? 'वर्ग' : 'Category', options: reportOptions.categories },
            ]
          : subView === 'farmers'
            ? [{ key: 'farmer_id', label: lang === 'mr' ? 'शेतकरी' : 'Farmer', options: reportOptions.farmers }]
            : [];

    return (
      <div className="space-y-5">
        <div className="no-print flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{tr('navReports', lang)}</h1>
            <p className="text-xs text-slate-500">
              {lang === 'mr'
                ? 'सर्व अहवाल वास्तविक डेटाबेस नोंदी व COGS हिशोबावर आधारित आहेत.'
                : 'Real-time database analytics with accrual COGS profit accounting.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white" />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs bg-white" />
            <button type="button" onClick={loadReports} className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white">
              {tr('filter', lang)}
            </button>
            <button type="button" onClick={exportCurrentReport} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium">
              <Download className="w-3.5 h-3.5" />
              <span>{tr('exportCsv', lang)}</span>
            </button>
            <button type="button" onClick={exportCurrentExcel} disabled={exportingExcel} aria-busy={exportingExcel} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium disabled:cursor-wait disabled:opacity-60">
              <Download className="w-3.5 h-3.5" />
              <span>{exportingExcel ? 'Preparing Excel...' : 'Excel'}</span>
            </button>
            <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1 rounded-lg bg-green-700 px-3 py-2 text-xs font-semibold text-white">
              <Printer className="w-3.5 h-3.5" />
              <span>{tr('printPdf', lang)}</span>
            </button>
          </div>
        </div>

        {filterFields.length > 0 && (
          <div className="no-print grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-3">
            {filterFields.map((field) => (
              <label key={field.key} className="text-xs font-medium text-slate-600">
                <span className="mb-1 block">{field.label}</span>
                <select
                  value={reportFilters[field.key]}
                  onChange={(event) => setReportFilters((current) => ({ ...current, [field.key]: event.target.value }))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="">{lang === 'mr' ? 'सर्व' : `All ${field.label.toLowerCase()}s`}</option>
                  {field.options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                </select>
              </label>
            ))}
          </div>
        )}

        <div className="no-print flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
          {reportTabs.map(([k, label]) => (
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

        <div className="print-sheet space-y-5">
          {subView === 'pnl' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h2 className="text-sm font-bold text-slate-900 mb-3">
                  {lang === 'mr' ? 'नफा आणि तोटा विवरण (Profit & Loss)' : 'Profit & Loss Statement (COGS Basis)'}
                </h2>
                <dl className="space-y-2.5 text-sm">
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <dt className="text-slate-600">{tr('revenue', lang)}</dt>
                    <dd className="font-mono font-semibold">{formatINR(pnl.revenue)}</dd>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <dt className="text-slate-600">{tr('cogs', lang)}</dt>
                    <dd className="font-mono text-slate-700">− {formatINR(pnl.cogs)}</dd>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-200 font-bold">
                    <dt>{tr('grossProfit', lang)}</dt>
                    <dd className="font-mono text-green-700">{formatINR(pnl.gross_profit)}</dd>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <dt className="text-slate-600">{tr('operatingExpenses', lang)} (Non-Batch)</dt>
                    <dd className="font-mono text-slate-700">− {formatINR(pnl.operating_expenses)}</dd>
                  </div>
                  <div className="flex justify-between py-1.5 border-b border-slate-100">
                    <dt className="text-slate-600">{tr('generalLabour', lang)} (Non-Batch)</dt>
                    <dd className="font-mono text-slate-700">− {formatINR(pnl.general_labour)}</dd>
                  </div>
                  <div className="flex justify-between pt-2 text-base font-bold">
                    <dt>{tr('netProfitEstimate', lang)}</dt>
                    <dd className={`font-mono ${(pnl.net_profit ?? 0) >= 0 ? 'text-green-700' : 'text-red-600'}`}>
                      {formatINR(pnl.net_profit)}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <h2 className="text-sm font-bold text-slate-900">
                  {lang === 'mr' ? 'जमा आणि थकबाकी सारांश' : 'Collections & Outstanding Summary'}
                </h2>
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                    <div className="text-slate-500">{tr('customerOutstanding', lang)}</div>
                    <div className="text-lg font-bold font-mono text-amber-700 mt-1">{formatINR(pnl.customer_outstanding_all)}</div>
                  </div>
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3">
                    <div className="text-slate-500">{tr('supplierOutstanding', lang)}</div>
                    <div className="text-lg font-bold font-mono text-slate-900 mt-1">{formatINR(pnl.supplier_outstanding_all)}</div>
                  </div>
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-2">Collection Mode</th>
                      <th className="py-2 px-2 text-right">Tx Count</th>
                      <th className="py-2 px-2 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {collectionByMode.map((c) => (
                      <tr key={String(c.payment_mode)}>
                        <td className="py-2 px-2 font-medium">{String(c.payment_mode)}</td>
                        <td className="py-2 px-2 text-right font-mono">{String(c.count)}</td>
                        <td className="py-2 px-2 text-right font-mono font-semibold">{formatINR(Number(c.total_collected))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {subView === 'stock' && (
            <div className="space-y-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h2 className="text-sm font-bold text-slate-900 mb-3">
                  {lang === 'mr' ? 'स्रोतनिहाय झाडे व रोपे साठा (Purchased vs Nursery Produced)' : 'Source-Wise Plant Stock Valuation'}
                </h2>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-2">Plant</th>
                      <th className="py-2 px-2 text-right">Purchased Qty</th>
                      <th className="py-2 px-2 text-right">Nursery Produced Qty</th>
                      <th className="py-2 px-2 text-right">Total Qty</th>
                      <th className="py-2 px-2 text-right">Stock Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sourcePlantStock.map((r) => (
                      <tr key={String(r.id)}>
                        <td className="py-2 px-2 font-medium">{String(r.name)} {r.variety ? `(${String(r.variety)})` : ''}</td>
                        <td className="py-2 px-2 text-right font-mono">{formatNumber(Number(r.purchased_qty))}</td>
                        <td className="py-2 px-2 text-right font-mono text-green-800">{formatNumber(Number(r.produced_qty))}</td>
                        <td className="py-2 px-2 text-right font-mono font-semibold">{formatNumber(Number(r.total_qty))} {String(r.unit)}</td>
                        <td className="py-2 px-2 text-right font-mono font-semibold">{formatINR(Number(r.total_value))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h2 className="text-sm font-bold text-slate-900 mb-3">Category-wise Stock Valuation</h2>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-2">Category</th>
                      <th className="py-2 px-2">Type</th>
                      <th className="py-2 px-2 text-right">Batches</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-right">Valuation</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stockByCategory.map((c, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-2 font-medium">{String(c.category_name)}</td>
                        <td className="py-2 px-2">{getProductTypeLabel(String(c.product_type), lang)}</td>
                        <td className="py-2 px-2 text-right font-mono">{String(c.batch_count)}</td>
                        <td className="py-2 px-2 text-right font-mono">{formatNumber(Number(c.total_qty))}</td>
                        <td className="py-2 px-2 text-right font-mono font-semibold">{formatINR(Number(c.stock_value))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {subView === 'sales' && (
            <div className="space-y-5">
              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h2 className="text-sm font-bold text-slate-900 mb-3">Source-wise Sales & Gross Profit</h2>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-2">Source</th>
                      <th className="py-2 px-2">Product Type</th>
                      <th className="py-2 px-2 text-right">Qty Sold</th>
                      <th className="py-2 px-2 text-right">Sales</th>
                      <th className="py-2 px-2 text-right">COGS</th>
                      <th className="py-2 px-2 text-right">Gross Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {salesBySource.map((s, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-2 font-semibold">{getStatusLabel(String(s.source), lang)}</td>
                        <td className="py-2 px-2">{getProductTypeLabel(String(s.product_type), lang)}</td>
                        <td className="py-2 px-2 text-right font-mono">{formatNumber(Number(s.total_qty))}</td>
                        <td className="py-2 px-2 text-right font-mono">{formatINR(Number(s.total_sales))}</td>
                        <td className="py-2 px-2 text-right font-mono">{formatINR(Number(s.total_cogs))}</td>
                        <td className="py-2 px-2 text-right font-mono font-semibold text-green-700">{formatINR(Number(s.gross_profit))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-5">
                <h2 className="text-sm font-bold text-slate-900 mb-3">Product-wise Sales Breakdown</h2>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr>
                      <th className="py-2 px-2">Product</th>
                      <th className="py-2 px-2">Source</th>
                      <th className="py-2 px-2 text-right">Qty</th>
                      <th className="py-2 px-2 text-right">Revenue</th>
                      <th className="py-2 px-2 text-right">Profit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {salesByProduct.map((p, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-2 font-medium">{String(p.name)}</td>
                        <td className="py-2 px-2">{getStatusLabel(String(p.source), lang)}</td>
                        <td className="py-2 px-2 text-right font-mono">{formatNumber(Number(p.qty_sold))} {String(p.unit)}</td>
                        <td className="py-2 px-2 text-right font-mono">{formatINR(Number(p.revenue))}</td>
                        <td className="py-2 px-2 text-right font-mono text-green-700">{formatINR(Number(p.revenue) - Number(p.cogs))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {subView === 'purchase' && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-bold text-slate-900 mb-3">Supplier-wise Purchases</h2>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2">Supplier</th>
                    <th className="py-2 px-2">Village</th>
                    <th className="py-2 px-2 text-right">Orders</th>
                    <th className="py-2 px-2 text-right">Total</th>
                    <th className="py-2 px-2 text-right">Paid</th>
                    <th className="py-2 px-2 text-right">Outstanding</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {purchaseBySupplier.map((s) => (
                    <tr key={String(s.id)}>
                      <td className="py-2 px-2 font-medium">{String(s.name)}</td>
                      <td className="py-2 px-2">{String(s.village || '—')}</td>
                      <td className="py-2 px-2 text-right font-mono">{String(s.purchase_count)}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatINR(Number(s.total_purchased))}</td>
                      <td className="py-2 px-2 text-right font-mono text-green-700">{formatINR(Number(s.total_paid))}</td>
                      <td className="py-2 px-2 text-right font-mono text-amber-700">{formatINR(Number(s.outstanding))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {subView === 'production' && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-bold text-slate-900 mb-3">Production Batch Costing & Yield</h2>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2">Batch</th>
                    <th className="py-2 px-2">Crop</th>
                    <th className="py-2 px-2">Stage</th>
                    <th className="py-2 px-2 text-right">Germ %</th>
                    <th className="py-2 px-2 text-right">Ready Qty</th>
                    <th className="py-2 px-2 text-right">Total Cost</th>
                    <th className="py-2 px-2 text-right">Cost / Plant</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {productionReport.map((p) => (
                    <tr key={String(p.id)}>
                      <td className="py-2 px-2 font-mono">{String(p.batch_code)}</td>
                      <td className="py-2 px-2 font-medium">{String(p.crop_name)}</td>
                      <td className="py-2 px-2">{String(p.stage)}</td>
                      <td className="py-2 px-2 text-right font-mono">{String(p.germination_rate)}%</td>
                      <td className="py-2 px-2 text-right font-mono">{String(p.final_ready_qty || p.healthy_qty)}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatINR(Number(p.total_batch_cost))}</td>
                      <td className="py-2 px-2 text-right font-mono font-semibold">{formatINR(Number(p.cost_per_good_plant))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {subView === 'farmers' && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-bold text-slate-900 mb-3">Top Farmers & Outstanding</h2>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2">Farmer</th>
                    <th className="py-2 px-2">Mobile</th>
                    <th className="py-2 px-2">Village</th>
                    <th className="py-2 px-2 text-right">Invoices</th>
                    <th className="py-2 px-2 text-right">Total Spent</th>
                    <th className="py-2 px-2 text-right">Outstanding</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {topFarmers.map((f) => (
                    <tr key={String(f.id)}>
                      <td className="py-2 px-2 font-medium">{String(f.name)}</td>
                      <td className="py-2 px-2 font-mono">{String(f.mobile)}</td>
                      <td className="py-2 px-2">{String(f.village || '—')}</td>
                      <td className="py-2 px-2 text-right font-mono">{String(f.invoice_count)}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatINR(Number(f.total_spent))}</td>
                      <td className="py-2 px-2 text-right font-mono text-amber-700">{formatINR(Number(f.outstanding))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {subView === 'labour' && (
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h2 className="text-sm font-bold text-slate-900 mb-3">Labour Cost & Pending Wages</h2>
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2">Worker</th>
                    <th className="py-2 px-2">Work Type</th>
                    <th className="py-2 px-2 text-right">Days</th>
                    <th className="py-2 px-2 text-right">Total Earned</th>
                    <th className="py-2 px-2 text-right">Paid</th>
                    <th className="py-2 px-2 text-right">Pending</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {labourReport.map((l) => (
                    <tr key={String(l.id)}>
                      <td className="py-2 px-2 font-medium">{String(l.name)}</td>
                      <td className="py-2 px-2">{String(l.work_type)}</td>
                      <td className="py-2 px-2 text-right font-mono">{String(l.total_days)}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatINR(Number(l.total_earned))}</td>
                      <td className="py-2 px-2 text-right font-mono text-green-700">{formatINR(Number(l.total_paid))}</td>
                      <td className="py-2 px-2 text-right font-mono text-amber-700">{formatINR(Number(l.pending))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {subView === 'wastage' && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 text-xs">
              <h2 className="text-sm font-bold text-slate-900">Wastage, Rejections & Damage Report</h2>
              <div>
                <h3 className="font-semibold text-slate-700 mb-1">Purchase Rejections</h3>
                {(wastage.purchaseRejected ?? []).length === 0 ? (
                  <p className="text-slate-500">None in this period.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {wastage.purchaseRejected.map((w, i) => (
                      <li key={i} className="py-1.5 flex justify-between">
                        <span>{String(w.purchase_number)} · {String(w.product_name)} ({String(w.rejection_reason || 'Rejected')})</span>
                        <span className="font-mono text-red-600">Rej: {String(w.qty_rejected)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <h3 className="font-semibold text-slate-700 mb-1">Production Losses</h3>
                {(wastage.productionLosses ?? []).length === 0 ? (
                  <p className="text-slate-500">None in this period.</p>
                ) : (
                  <ul className="divide-y divide-slate-100">
                    {wastage.productionLosses.map((w, i) => (
                      <li key={i} className="py-1.5 flex justify-between">
                        <span>{String(w.batch_code)} · {String(w.crop_name)}</span>
                        <span className="font-mono text-red-600">Dead: {String(w.dead_qty)} · Dmg: {String(w.damaged_qty)} · Rej: {String(w.rejected_qty)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // SETTINGS MODULE
  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ settings: Record<string, unknown> }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(res.settings);
      onChangeLang((res.settings.default_language as Lang) === 'mr' ? 'mr' : 'en');
      notify('success', lang === 'mr' ? 'सेटिंग्ज जतन केल्या.' : 'Nursery settings saved.');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Save failed');
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/users/change-password', { method: 'POST', body: JSON.stringify(pwdForm) });
      notify('success', lang === 'mr' ? 'पासवर्ड बदलला.' : 'Password updated successfully.');
      setPwdForm({ current_password: '', new_password: '' });
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed');
    }
  };

  const createBackup = async () => {
    try {
      const res = await apiFetch<{ filename: string }>('/api/backups/create', { method: 'POST' });
      notify('success', `Backup created: ${res.filename}`);
      loadSettings();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Backup failed');
    }
  };

  const downloadBackup = async (filename: string) => {
    const token = getAuthToken();
    const res = await fetch(`/api/backups/download/${encodeURIComponent(filename)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      notify('error', 'Download failed');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const confirmRestoreBackup = async () => {
    if (!restoreTarget) return;
    try {
      await apiFetch('/api/backups/restore', { method: 'POST', body: JSON.stringify({ filename: restoreTarget }) });
      notify('success', `Database restored from ${restoreTarget}`);
      setRestoreTarget(null);
      loadSettings();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Restore failed');
    }
  };

  const verifyBackup = async (filename: string) => {
    setVerifyingBackup(filename);
    try {
      const res = await apiFetch<{ valid: boolean; sha256: string; error?: string }>('/api/backups/validate', {
        method: 'POST',
        body: JSON.stringify({ filename }),
      });
      if (res.valid) {
        notify('success', `Verified OK (${filename}) · SHA-256 ${res.sha256.slice(0, 12)}…`);
      } else {
        notify('error', `Backup check failed: ${res.error || 'Corrupt file'}`);
      }
      loadSettings();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setVerifyingBackup(null);
    }
  };

  const allTabs: Array<[string, string]> = [
    ['profile', lang === 'mr' ? 'नर्सरी प्रोफाइल व बिलिंग' : 'Profile & Invoice'],
    ['security', lang === 'mr' ? 'वापरकर्ते व सुरक्षा' : 'Users & Security'],
    ['backup', lang === 'mr' ? 'बॅकअप व ऑडिट' : 'Backup & Audit Logs'],
  ];
  const setTabs = canManageNursery ? allTabs : allTabs.filter(([key]) => key !== 'backup');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{tr('navSettings', lang)}</h1>
          <p className="text-xs text-slate-500">
            {lang === 'mr' ? 'नर्सरी तपशील, भाषा, बिलिंग स्वरूप आणि सुरक्षित डेटाबेस बॅकअप.' : 'Nursery profile, language, invoice setup, security, and database backups.'}
          </p>
        </div>
        <PWAInstallButton lang={lang} />
      </div>

      <div className="flex items-center gap-1 overflow-x-auto pb-1 border-b border-slate-200">
        {setTabs.map(([k, label]) => (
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

      {subView === 'profile' && (
        <form onSubmit={saveSettings} className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          {!canManageNursery && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Only the nursery administrator can edit nursery settings.
            </p>
          )}
          <fieldset disabled={!canManageNursery} className="contents">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nursery Name *</label>
              <input type="text" required value={String(settings.nursery_name ?? '')} onChange={(e) => setSettings({ ...settings, nursery_name: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Owner Name</label>
              <input type="text" value={String(settings.owner_name ?? '')} onChange={(e) => setSettings({ ...settings, owner_name: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('mobile', lang)}</label>
              <input type="tel" value={String(settings.mobile ?? '')} onChange={(e) => setSettings({ ...settings, mobile: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('village', lang)}</label>
              <input type="text" value={String(settings.village ?? '')} onChange={(e) => setSettings({ ...settings, village: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('taluka', lang)}</label>
              <input type="text" value={String(settings.taluka ?? '')} onChange={(e) => setSettings({ ...settings, taluka: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">{tr('district', lang)}</label>
              <input type="text" value={String(settings.district ?? '')} onChange={(e) => setSettings({ ...settings, district: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">GST Number</label>
              <input type="text" value={String(settings.gst_number ?? '')} onChange={(e) => setSettings({ ...settings, gst_number: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Nursery Logo URL</label>
              <input type="url" value={String(settings.logo_url ?? '')} onChange={(e) => setSettings({ ...settings, logo_url: e.target.value })} placeholder="https://example.com/nursery-logo.png" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <p className="mt-1 text-[11px] text-slate-500">Use a public HTTPS image URL. The logo appears on printed invoices.</p>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">UPI ID for invoice QR</label>
              <input type="text" value={String(settings.upi_id ?? '')} onChange={(e) => setSettings({ ...settings, upi_id: e.target.value })} placeholder="nursery@bank" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">UPI Payee Name</label>
              <input type="text" value={String(settings.upi_payee_name ?? '')} onChange={(e) => setSettings({ ...settings, upi_payee_name: e.target.value })} placeholder="Nursery name" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Default Language</label>
              <select value={String(settings.default_language ?? 'en')} onChange={(e) => setSettings({ ...settings, default_language: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                <option value="en">English</option>
                <option value="mr">मराठी (Marathi)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Prefix</label>
              <input type="text" value={String(settings.invoice_prefix ?? 'INV')} onChange={(e) => setSettings({ ...settings, invoice_prefix: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Harvest Reminder (Days Before)</label>
              <input type="number" min="0" value={Number(settings.reminder_days_before ?? 2)} onChange={(e) => setSettings({ ...settings, reminder_days_before: Number(e.target.value) })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono" />
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Invoice Terms & Conditions</label>
              <input type="text" value={String(settings.invoice_terms ?? '')} onChange={(e) => setSettings({ ...settings, invoice_terms: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
          </div>
          <div className="flex justify-end">
            {canManageNursery && (
              <button type="submit" className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white">
                {tr('save', lang)}
              </button>
            )}
          </div>
          </fieldset>
        </form>
      )}

      {subView === 'security' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={changePassword} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 h-fit">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ShieldCheck className="w-4 h-4 text-green-700" />
              <span>Change My Password</span>
            </div>
            <input type="password" required placeholder="Current Password" value={pwdForm.current_password} onChange={(e) => setPwdForm({ ...pwdForm, current_password: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <input type="password" required minLength={12} placeholder="New Password (12+ chars)" value={pwdForm.new_password} onChange={(e) => setPwdForm({ ...pwdForm, new_password: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <button type="submit" className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white">Update Password</button>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-slate-900">Nursery Accounts</h2>
            <p className="text-xs text-slate-500">Account registration is managed by the Super Admin.</p>
            <div className="pt-3 border-t border-slate-100">
              <div className="text-xs font-semibold text-slate-600 mb-2">Active Accounts</div>
              <ul className="divide-y divide-slate-100 text-xs">
                {users.map((u) => (
                  <li key={String(u.id)} className="py-1.5 flex justify-between">
                    <span>{String(u.name)} ({String(u.username)})</span>
                    <span className="font-mono text-slate-500">{String(u.role)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      {canManageNursery && subView === 'backup' && (
        <div className="space-y-5">
          {backupStorage && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  {lang === 'mr' ? 'स्वतंत्र ग्राहक डेटाबेस' : 'Customer Instance / Mode'}
                </div>
                <div className="font-mono font-bold text-slate-900 mt-0.5">
                  {String(backupStorage.customerId ?? 'default')} · {backupStorage.desktopMode ? 'Desktop (Isolated)' : 'Web / Local'}
                </div>
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  {lang === 'mr' ? 'डेटाबेस स्थान' : 'Permanent Data Directory'}
                </div>
                <div className="font-mono text-[11px] text-slate-700 truncate mt-0.5" title={String(backupStorage.dataDir ?? '')}>
                  {String(backupStorage.dataDir ?? '')}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                  {lang === 'mr' ? 'बॅकअप धारणा धोरण' : 'Auto-Retention Policy'}
                </div>
                <div className="text-[11px] text-slate-700 mt-0.5">
                  Daily: 14 · Pre-Migration/Update/Restore: 10 · Manual: Unlimited
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <DatabaseBackup className="w-4 h-4 text-green-700" />
                  <span>{lang === 'mr' ? 'डेटाबेस बॅकअप' : 'Verified Database Backups'}</span>
                </div>
                <button type="button" onClick={createBackup} className="rounded-lg bg-green-700 hover:bg-green-800 px-3.5 py-2 text-xs font-semibold text-white">
                  + {lang === 'mr' ? 'बॅकअप घ्या' : 'Create Backup Now'}
                </button>
              </div>
              <div className="divide-y divide-slate-100 text-xs">
                {backups.length === 0 ? (
                  <p className="text-slate-500 py-4">No backups created yet.</p>
                ) : (
                  backups.map((b) => {
                    const fname = String(b.filename);
                    const bType = String(b.backup_type || 'MANUAL');
                    const isVerified = Boolean(b.verified);
                    const sha = String(b.sha256 || '');
                    return (
                      <div key={String(b.id ?? fname)} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono font-semibold text-slate-800 truncate">{fname}</span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px]">
                              {bType}
                            </span>
                            {isVerified && (
                              <span className="px-1.5 py-0.5 rounded bg-green-100 text-green-800 font-mono text-[10px]">
                                SHA-256 OK
                              </span>
                            )}
                          </div>
                          <div className="text-slate-500 text-[11px] mt-0.5">
                            {Math.round(Number(b.size_bytes) / 1024)} KB · {String(b.created_at)}
                            {sha ? ` · ${sha.slice(0, 12)}…` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <button
                            type="button"
                            disabled={verifyingBackup === fname}
                            onClick={() => verifyBackup(fname)}
                            className="inline-flex items-center gap-1 text-slate-700 font-semibold hover:underline disabled:opacity-50"
                          >
                            <CheckCheck className="w-3 h-3 text-green-700" />
                            <span>{verifyingBackup === fname ? 'Checking…' : 'Verify'}</span>
                          </button>
                          <button type="button" onClick={() => downloadBackup(fname)} className="text-green-700 font-semibold hover:underline">
                            Download
                          </button>
                          <button type="button" onClick={() => setRestoreTarget(fname)} className="inline-flex items-center gap-1 text-amber-700 font-semibold hover:underline">
                            <RotateCcw className="w-3 h-3" />
                            <span>Restore</span>
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Recent Audit Logs</h2>
              <div className="max-h-96 overflow-y-auto divide-y divide-slate-100 text-xs">
                {auditLogs.map((al) => (
                  <div key={String(al.id)} className="py-2">
                    <div className="font-medium text-slate-800">{String(al.summary)}</div>
                    <div className="text-slate-400 font-mono text-[11px]">
                      {String(al.action)} · {String(al.user_name || 'System')} · {String(al.created_at)}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!restoreTarget}
        title="Restore Database Backup?"
        message={`Restoring ${restoreTarget} will replace current nursery data with the snapshot from that backup.`}
        confirmLabel="Confirm Restore"
        cancelLabel={tr('cancel', lang)}
        destructive
        onConfirm={confirmRestoreBackup}
        onCancel={() => setRestoreTarget(null)}
      />
    </div>
  );
};
