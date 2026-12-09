import React, { useEffect, useState } from 'react';
import { Phone, Plus, ArrowUpRight, AlertTriangle, Calendar } from 'lucide-react';
import { apiFetch, formatDate, formatINR, formatNumber } from '../lib/api.ts';
import { tr, type Lang } from '../i18n/translations.ts';

interface DashboardData {
  range: { from: string; to: string };
  kpis: {
    total_products: number;
    total_stock_qty: number;
    total_stock_value: number;
    total_seeds_stock: number;
    total_ready_plants: number;
    purchased_plants: number;
    nursery_produced_plants: number;
    active_production_batches: number;
    low_stock_items: number;
    expiring_items: number;
    today_sales: number;
    monthly_sales: number;
    today_purchases: number;
    monthly_purchases: number;
    total_expenses_range: number;
    outstanding_farmer_payments: number;
    outstanding_supplier_payments: number;
    upcoming_harvest_reminders: number;
    today_collections: number;
    pending_bookings: number;
    staff_present: number;
    labour_present: number;
    overdue_followups: number;
    tasks_due_today: number;
  };
  salesTrend: Array<{ date: string; sales: number; count: number }>;
  purchaseTrend: Array<{ date: string; amount: number; count: number }>;
  expenseTrend: Array<{ date: string; amount: number; count: number }>;
  collectionTrend: Array<{ date: string; amount: number; count: number }>;
  productionTrend: Array<{ date: string; ready_quantity: number; seeds_used: number; count: number }>;
  recentPurchases: Array<{
    id: number;
    purchase_number: string;
    purchase_type: string;
    purchase_date: string;
    total_amount: number;
    status: string;
    supplier_name: string;
  }>;
  productionOverview: Array<{ stage: string; count: number; healthy_qty: number; seeds_used: number }>;
  financial: {
    revenue: number;
    cogs: number;
    gross_profit: number;
    operating_expenses: number;
    general_labour: number;
    batch_labour: number;
    net_profit: number;
    period_purchases: number;
  };
  remindersOverview: {
    today: Array<{
      id: number;
      crop_name: string;
      reminder_date: string;
      expected_harvest_date: string;
      farmer_name: string;
      farmer_mobile: string;
    }>;
    overdueCount: number;
    upcomingCount: number;
  };
  stockAlerts: {
    lowStock: Array<{ id: number; name: string; name_mr: string; unit: string; min_stock_level: number; available: number }>;
    expiring: Array<{ id: number; batch_code: string; expiry_date: string; available_qty: number; unit: string; name: string }>;
  };
}

interface OperationalTrendPoint {
  date: string;
  amount?: number;
  ready_quantity?: number;
}

interface OperationalTrend {
  title: string;
  points: OperationalTrendPoint[];
  value: (point: OperationalTrendPoint) => number;
  color: string;
  money: boolean;
}

export const DashboardPage: React.FC<{
  lang: Lang;
  onNavigate: (section: string, sub?: string) => void;
}> = ({ lang, onNavigate }) => {
  const [range, setRange] = useState<string>('this_month');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);

  const loadDashboard = async (r = range, f = customFrom, t = customTo) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ range: r });
      if (r === 'custom' && f && t) {
        qs.set('from', f);
        qs.set('to', t);
      }
      const res = await apiFetch<DashboardData>(`/api/dashboard?${qs.toString()}`);
      setData(res);
    } catch {
      // handled gracefully
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (range !== 'custom') {
      loadDashboard(range, '', '');
    }
  }, [range]);

  const k = data?.kpis;
  const maxTrend = Math.max(1, ...(data?.salesTrend.map((d) => d.sales) ?? [1]));
  const salesChartHeight = 140;
  const operationalChartHeight = 76;
  const operationalTrends: OperationalTrend[] = [
    { title: lang === 'mr' ? 'खरेदी कल' : 'Purchase trend', points: data?.purchaseTrend ?? [], value: (point) => Number(point.amount ?? 0), color: 'bg-blue-600', money: true },
    { title: lang === 'mr' ? 'खर्च कल' : 'Expense trend', points: data?.expenseTrend ?? [], value: (point) => Number(point.amount ?? 0), color: 'bg-rose-600', money: true },
    { title: lang === 'mr' ? 'वसुली कल' : 'Collection trend', points: data?.collectionTrend ?? [], value: (point) => Number(point.amount ?? 0), color: 'bg-amber-500', money: true },
    { title: lang === 'mr' ? 'उत्पादन कल' : 'Production trend', points: data?.productionTrend ?? [], value: (point) => Number(point.ready_quantity ?? 0), color: 'bg-emerald-600', money: false },
  ];

  const rangeButtons: Array<[string, string]> = [
    ['today', tr('today', lang)],
    ['yesterday', tr('yesterday', lang)],
    ['last_7', tr('last7Days', lang)],
    ['this_month', tr('thisMonth', lang)],
    ['prev_month', tr('prevMonth', lang)],
    ['custom', tr('customRange', lang)],
  ];

  return (
    <div className="space-y-6">
      {/* Header + Date Range Filter + Quick Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{tr('navDashboard', lang)}</h1>
          {data && (
            <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
              {formatDate(data.range.from)} — {formatDate(data.range.to)}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('sales', 'new_invoice')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-green-800 min-h-[40px] whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{tr('navNewInvoice', lang)}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('purchase', 'plant_purchase')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px] whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-green-700" />
            <span>{tr('navPlantPurchase', lang)}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('production', 'sowing')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[40px] whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-green-700" />
            <span>{tr('navSowing', lang)}</span>
          </button>
        </div>
      </div>

      {/* Date Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-2">
        <Calendar className="w-4 h-4 text-slate-500 ml-1" />
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
          {rangeButtons.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setRange(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                range === key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        {range === 'custom' && (
          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
            />
            <button
              type="button"
              onClick={() => loadDashboard('custom', customFrom, customTo)}
              className="rounded-lg bg-green-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-green-800"
            >
              {tr('filter', lang)}
            </button>
          </div>
        )}
      </div>

      {loading && !data ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {Array.from({ length: 12 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl bg-white border border-slate-200 animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {/* Primary Business KPI Grid (Clean 1px hairline accounting style) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              { label: tr('todaySales', lang), val: formatINR(k?.today_sales), nav: ['sales', 'all_invoices'] },
              { label: tr('monthlySales', lang), val: formatINR(k?.monthly_sales), nav: ['reports', 'sales'] },
              { label: tr('todayPurchases', lang), val: formatINR(k?.today_purchases), nav: ['purchase', 'purchase_history'] },
              { label: tr('monthlyPurchases', lang), val: formatINR(k?.monthly_purchases), nav: ['purchase', 'purchase_history'] },
              { label: tr('customerOutstanding', lang), val: formatINR(k?.outstanding_farmer_payments), nav: ['sales', 'outstanding'], warn: (k?.outstanding_farmer_payments ?? 0) > 0 },
              { label: tr('supplierOutstanding', lang), val: formatINR(k?.outstanding_supplier_payments), nav: ['purchase', 'supplier_ledger'] },
              { label: lang === 'mr' ? 'आजची वसुली' : "Today's collections", val: formatINR(k?.today_collections), nav: ['sales', 'payments'] },
              { label: lang === 'mr' ? 'प्रलंबित बुकिंग' : 'Pending bookings', val: formatNumber(k?.pending_bookings, 0), nav: ['sales', 'bookings'], warn: (k?.pending_bookings ?? 0) > 0 },
              { label: lang === 'mr' ? 'आजचे कर्मचारी' : 'Staff present', val: formatNumber(k?.staff_present, 0), nav: ['labour', 'attendance'] },
              { label: lang === 'mr' ? 'आजचे मजूर' : 'Labour present', val: formatNumber(k?.labour_present, 0), nav: ['labour', 'attendance'] },
              { label: lang === 'mr' ? 'थकित पाठपुरावा' : 'Overdue follow-ups', val: formatNumber(k?.overdue_followups, 0), nav: ['harvest', 'overdue'], alert: (k?.overdue_followups ?? 0) > 0 },
              { label: lang === 'mr' ? 'आजची कामे' : 'Tasks due today', val: formatNumber(k?.tasks_due_today, 0), nav: ['tasks', 'today'], warn: (k?.tasks_due_today ?? 0) > 0 },
              { label: tr('totalStockValue', lang), val: formatINR(k?.total_stock_value), nav: ['stock', 'all_stock'] },
              { label: tr('readyPlants', lang), val: formatNumber(k?.total_ready_plants, 0), sub: `${tr('purchasedPlants', lang)}: ${formatNumber(k?.purchased_plants, 0)} · ${tr('producedPlants', lang)}: ${formatNumber(k?.nursery_produced_plants, 0)}`, nav: ['stock', 'plants'] },
              { label: tr('seedsStock', lang), val: formatNumber(k?.total_seeds_stock, 1), nav: ['stock', 'seeds'] },
              { label: tr('activeBatches', lang), val: formatNumber(k?.active_production_batches, 0), nav: ['production', 'batches'] },
              { label: tr('lowStockItems', lang), val: formatNumber(k?.low_stock_items, 0), nav: ['stock', 'low_stock'], alert: (k?.low_stock_items ?? 0) > 0 },
              { label: tr('harvestReminders', lang), val: formatNumber(k?.upcoming_harvest_reminders, 0), nav: ['harvest', 'today'], warn: (k?.upcoming_harvest_reminders ?? 0) > 0 },
            ].map((item, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onNavigate(item.nav[0], item.nav[1])}
                className="text-left bg-white border border-slate-200 hover:border-green-700/50 rounded-xl p-3.5 transition-colors flex flex-col justify-between"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-xs font-medium text-slate-500 truncate">{item.label}</span>
                  <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                </div>
                <div
                  className={`mt-2 text-lg font-bold font-mono tabular-nums ${
                    item.alert ? 'text-red-600' : item.warn ? 'text-amber-700' : 'text-slate-900'
                  }`}
                >
                  {item.val}
                </div>
                {item.sub && <div className="mt-1 text-[11px] text-slate-500 truncate tabular-nums">{item.sub}</div>}
              </button>
            ))}
          </div>

          {/* Middle Row: Sales Trend Chart + Financial Overview (True COGS P&L) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">{tr('salesOverview', lang)}</h2>
                  <p className="text-xs text-slate-500">
                    {tr('totalProducts', lang)}: {k?.total_products ?? 0} · {tr('totalStockQty', lang)}: {formatNumber(k?.total_stock_qty, 1)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('reports', 'sales')}
                  className="text-xs font-medium text-green-700 hover:underline"
                >
                  {tr('navReports', lang)}
                </button>
              </div>

              {data && data.salesTrend.length > 0 ? (
                <div className="h-52 flex items-end gap-2 pt-4 border-b border-slate-200 pb-2 overflow-x-auto">
                  {data.salesTrend.map((pt) => {
                    const height = Math.max(6, Math.round((pt.sales / maxTrend) * salesChartHeight));
                    return (
                      <div key={pt.date} className="relative h-full flex-1 min-w-[36px] flex flex-col items-center justify-end gap-1.5 group">
                        <div className="absolute top-0 text-[10px] font-mono tabular-nums text-slate-600 opacity-0 group-hover:opacity-100 transition-opacity">
                          ₹{Math.round(pt.sales)}
                        </div>
                        <div
                          className="w-full max-w-[32px] bg-green-700/85 hover:bg-green-700 rounded-t transition-all"
                          style={{ height: `${height}px` }}
                          title={`${formatDate(pt.date)}: ${formatINR(pt.sales)} (${pt.count})`}
                          role="img"
                          aria-label={`${formatDate(pt.date)} sales ${formatINR(pt.sales)}, ${pt.count} invoices`}
                        />
                        <div className="text-[10px] font-mono text-slate-500">{pt.date.slice(5)}</div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="h-52 flex flex-col items-center justify-center text-center border border-dashed border-slate-200 rounded-lg p-4">
                  <p className="text-sm text-slate-500">{tr('noData', lang)}</p>
                  <button
                    type="button"
                    onClick={() => onNavigate('sales', 'new_invoice')}
                    className="mt-2 text-xs font-semibold text-green-700 hover:underline"
                  >
                    + {tr('navNewInvoice', lang)}
                  </button>
                </div>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">{tr('financialOverview', lang)}</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {lang === 'mr' ? 'खऱ्या विक्री खर्चावर आधारित (COGS)' : 'Accrual COGS-based Profit Estimate'}
                </p>

                <dl className="mt-4 space-y-2.5 text-sm">
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <dt className="text-slate-600">{tr('revenue', lang)}</dt>
                    <dd className="font-mono tabular-nums font-medium text-slate-900">
                      {formatINR(data?.financial.revenue)}
                    </dd>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <dt className="text-slate-600">{tr('cogs', lang)}</dt>
                    <dd className="font-mono tabular-nums text-slate-700">
                      − {formatINR(data?.financial.cogs)}
                    </dd>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-200 font-semibold">
                    <dt className="text-slate-800">{tr('grossProfit', lang)}</dt>
                    <dd className="font-mono tabular-nums text-green-700">
                      {formatINR(data?.financial.gross_profit)}
                    </dd>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <dt className="text-slate-600">{tr('operatingExpenses', lang)}</dt>
                    <dd className="font-mono tabular-nums text-slate-700">
                      − {formatINR(data?.financial.operating_expenses)}
                    </dd>
                  </div>
                  <div className="flex justify-between py-1 border-b border-slate-100">
                    <dt className="text-slate-600">{tr('generalLabour', lang)}</dt>
                    <dd className="font-mono tabular-nums text-slate-700">
                      − {formatINR(data?.financial.general_labour)}
                    </dd>
                  </div>
                  <div className="flex justify-between pt-2 font-bold text-base">
                    <dt className="text-slate-900">{tr('netProfitEstimate', lang)}</dt>
                    <dd
                      className={`font-mono tabular-nums ${
                        (data?.financial.net_profit ?? 0) >= 0 ? 'text-green-700' : 'text-red-600'
                      }`}
                    >
                      {formatINR(data?.financial.net_profit)}
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                <span>{lang === 'mr' ? 'कालावधी खरेदी' : 'Period Purchases'}</span>
                <span className="font-mono tabular-nums font-medium text-slate-700">
                  {formatINR(data?.financial.period_purchases)}
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {operationalTrends.map((trend) => {
              const maxValue = Math.max(1, ...trend.points.map((point) => trend.value(point)));
              return <section key={trend.title} className="rounded-xl border border-slate-200 bg-white p-4">
                <h2 className="text-sm font-semibold text-slate-900">{trend.title}</h2>
                {trend.points.length > 0 ? <div className="mt-3 flex h-28 items-end gap-1.5 overflow-x-auto border-b border-slate-200 pb-1">
                  {trend.points.map((point) => {
                    const value = trend.value(point);
                    const height = Math.max(5, Math.round(value / maxValue * operationalChartHeight));
                    return <div key={point.date} className="group h-full flex min-w-7 flex-1 flex-col items-center justify-end gap-1" title={`${formatDate(point.date)}: ${trend.money ? formatINR(value) : formatNumber(value, 0)}`}>
                      <div className={`w-full max-w-7 rounded-t ${trend.color}`} style={{ height: `${height}px` }} role="img" aria-label={`${trend.title}, ${formatDate(point.date)}: ${trend.money ? formatINR(value) : formatNumber(value, 0)}`} />
                      <span className="text-[9px] text-slate-500">{point.date.slice(5)}</span>
                    </div>;
                  })}
                </div> : <p className="mt-3 flex h-28 items-center justify-center rounded-lg border border-dashed border-slate-200 text-xs text-slate-500">{tr('noData', lang)}</p>}
              </section>;
            })}
          </div>

          {/* Bottom Row: Follow-ups, Stock Alerts, Production & Recent Purchases */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            {/* Follow-up Overview */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-slate-900">{tr('followupOverview', lang)}</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('harvest', 'today')}
                  className="text-xs font-medium text-green-700 hover:underline"
                >
                  {tr('view', lang)}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2 mb-3 text-xs">
                <div className="rounded-lg bg-red-50 border border-red-100 p-2.5">
                  <div className="text-red-700 font-medium">{tr('navOverdueFollowups', lang)}</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-red-700">
                    {data?.remindersOverview.overdueCount ?? 0}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                  <div className="text-slate-600 font-medium">{tr('navUpcomingHarvest', lang)}</div>
                  <div className="text-lg font-bold font-mono tabular-nums text-slate-900">
                    {data?.remindersOverview.upcomingCount ?? 0}
                  </div>
                </div>
              </div>
              <div className="divide-y divide-slate-100">
                {(data?.remindersOverview.today ?? []).length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    {lang === 'mr' ? 'आज कोणतेही काढणी स्मरणपत्र नाही.' : 'No harvest reminders due today.'}
                  </p>
                ) : (
                  data!.remindersOverview.today.map((r) => (
                    <div key={r.id} className="py-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 truncate">{r.farmer_name}</div>
                        <div className="text-xs text-slate-500 truncate">
                          {r.crop_name} · {formatDate(r.expected_harvest_date)}
                        </div>
                      </div>
                      <a
                        href={`tel:${r.farmer_mobile}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-green-700/30 bg-green-50 px-2.5 py-1.5 text-xs font-medium text-green-800 hover:bg-green-100 shrink-0"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>{r.farmer_mobile}</span>
                      </a>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Stock Alerts */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-slate-900">{tr('stockAlerts', lang)}</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('stock', 'low_stock')}
                  className="text-xs font-medium text-green-700 hover:underline"
                >
                  {tr('view', lang)}
                </button>
              </div>
              <div className="space-y-3">
                {data && data.stockAlerts.lowStock.length === 0 && data.stockAlerts.expiring.length === 0 ? (
                  <p className="text-xs text-slate-500 py-8 text-center">
                    {lang === 'mr' ? 'सध्या कोणतीही साठा सूचना नाही.' : 'All stock levels and expiry dates are healthy.'}
                  </p>
                ) : (
                  <>
                    {data?.stockAlerts.lowStock.map((ls) => (
                      <div key={`ls-${ls.id}`} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100">
                        <div className="flex items-center gap-2 min-w-0">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span className="font-medium text-slate-800 truncate">
                            {lang === 'mr' && ls.name_mr ? ls.name_mr : ls.name}
                          </span>
                        </div>
                        <span className="font-mono tabular-nums text-amber-700 shrink-0">
                          {ls.available} / {ls.min_stock_level} {ls.unit}
                        </span>
                      </div>
                    ))}
                    {data?.stockAlerts.expiring.map((ex) => (
                      <div key={`ex-${ex.id}`} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100">
                        <div className="min-w-0">
                          <div className="font-medium text-slate-800 truncate">
                            {ex.name} ({ex.batch_code})
                          </div>
                          <div className="text-slate-500">
                            {ex.available_qty} {ex.unit}
                          </div>
                        </div>
                        <span className="font-mono tabular-nums text-red-600 shrink-0">
                          {formatDate(ex.expiry_date)}
                        </span>
                      </div>
                    ))}
                  </>
                )}
              </div>
            </div>

            {/* Production & Recent Purchases */}
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-slate-900">{tr('productionOverview', lang)}</h2>
                <button
                  type="button"
                  onClick={() => onNavigate('production', 'batches')}
                  className="text-xs font-medium text-green-700 hover:underline"
                >
                  {tr('view', lang)}
                </button>
              </div>
              {data && data.productionOverview.length > 0 ? (
                <div className="space-y-2 mb-4">
                  {data.productionOverview.map((po) => (
                    <div key={po.stage} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100">
                      <span className="text-slate-700 font-medium">{po.stage}</span>
                      <span className="font-mono tabular-nums text-slate-900">
                        {po.count} {lang === 'mr' ? 'बॅच' : 'batches'} · {formatNumber(po.healthy_qty, 0)}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500 py-4 text-center">{tr('noData', lang)}</p>
              )}

              <h3 className="text-xs font-semibold text-slate-700 mt-4 mb-2">{tr('purchaseOverview', lang)}</h3>
              <div className="space-y-1.5">
                {(data?.recentPurchases ?? []).slice(0, 4).map((rp) => (
                  <div key={rp.id} className="flex items-center justify-between text-xs py-1 border-b border-slate-100">
                    <div className="min-w-0">
                      <div className="font-medium text-slate-800 truncate">{rp.supplier_name}</div>
                      <div className="text-slate-500 font-mono">{rp.purchase_number}</div>
                    </div>
                    <span className="font-mono tabular-nums font-medium text-slate-900 shrink-0">
                      {formatINR(rp.total_amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
