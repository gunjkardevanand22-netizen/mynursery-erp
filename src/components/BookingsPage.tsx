import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Plus, Search, RefreshCw, Download, PackageCheck, ReceiptText, Wallet, X, Truck, RotateCw, BarChart3 } from 'lucide-react';
import { apiFetch, exportToCsv, exportToExcel, formatDate, formatINR, formatNumber, todayISO } from '../lib/api.ts';
import type { Lang } from '../i18n/translations.ts';

interface Farmer {
  id: number;
  name: string;
  mobile: string;
}

interface Product {
  id: number;
  name: string;
  unit: string;
  default_selling_rate: number;
  is_active: number;
}

interface UnitOption {
  id: number;
  code: string;
  name: string;
  abbreviation: string;
  is_active: number;
}

interface Booking {
  id: number;
  booking_number: string;
  farmer_id: number;
  farmer_name: string;
  farmer_mobile: string;
  booking_date: string;
  expected_delivery_date: string;
  status: string;
  total_amount: number;
  paid_amount: number;
  item_count: number;
}

interface BookingItem {
  id: number;
  product_id: number;
  product_name: string;
  quantity: number;
  unit: string;
  stock_quantity: number;
  stock_unit: string;
  delivered_quantity: number;
  delivered_stock_quantity: number;
  reserved_quantity: number;
  unit_price: number;
  discount: number;
  tax_percent: number;
  line_total: number;
}

interface BookingDetail {
  booking: Booking & { notes: string };
  items: BookingItem[];
  payments: Array<{ id: number; payment_code: string; payment_date: string; amount: number; applied_amount: number; refunded_amount: number; payment_mode: string; reference_no: string }>;
  invoices: Array<{ id: number; invoice_number: string; invoice_date: string; total_amount: number; pending_amount: number }>;
  deliveries: Array<{ delivery_number: string; delivery_date: string; invoice_number: string; total_amount: number; pending_amount: number }>;
  refunds: Array<{ refund_number: string; refund_date: string; amount: number; payment_mode: string; reference_no: string; notes: string; payment_code: string }>;
}

interface BookingReportRow {
  id: number;
  booking_number: string;
  booking_date: string;
  expected_delivery_date: string;
  status: string;
  total_amount: number;
  farmer_name: string;
  farmer_mobile: string;
}

interface BookingReports {
  range: { from: string; to: string };
  pending: BookingReportRow[];
  upcoming: BookingReportRow[];
  advanceCollections: Array<{ payment_mode: string; collected: number; refunded: number; payment_count: number }>;
  conversion: { booking_count: number; converted_bookings: number; invoice_count: number; invoiced_amount: number };
}

interface DraftItem {
  product_id: number;
  unit: string;
  quantity: number;
  unit_price: number;
  discount: number;
  tax_percent: number;
}

const blankItem: DraftItem = { product_id: 0, unit: '', quantity: 1, unit_price: 0, discount: 0, tax_percent: 0 };

function statusStyle(status: string): string {
  if (status === 'COMPLETED') return 'bg-green-50 text-green-800';
  if (status === 'CANCELLED' || status === 'EXPIRED') return 'bg-slate-100 text-slate-600';
  if (status === 'PARTIAL_DELIVERY') return 'bg-blue-50 text-blue-800';
  if (status === 'WAITING_STOCK') return 'bg-amber-50 text-amber-800';
  return 'bg-emerald-50 text-emerald-800';
}

function validDateForExpiry(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const BookingsPage: React.FC<{
  lang: Lang;
  onOpenInvoices: () => void;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ lang, onOpenInvoices, notify }) => {
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [farmers, setFarmers] = useState<Farmer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [detail, setDetail] = useState<BookingDetail | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [showPayment, setShowPayment] = useState(false);
  const [showRefund, setShowRefund] = useState(false);
  const [showReports, setShowReports] = useState(false);
  const [refundPaymentId, setRefundPaymentId] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [exportingReport, setExportingReport] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reportRange, setReportRange] = useState({ from: todayISO().slice(0, 8) + '01', to: todayISO() });
  const [reports, setReports] = useState<BookingReports | null>(null);
  const [bookingForm, setBookingForm] = useState({
    farmer_id: 0,
    booking_date: todayISO(),
    expected_delivery_date: '',
    discount_amount: 0,
    advance_amount: 0,
    payment_mode: 'Cash',
    reference_no: '',
    notes: '',
  });
  const [draftItems, setDraftItems] = useState<DraftItem[]>([{ ...blankItem }]);
  const [paymentForm, setPaymentForm] = useState({ amount: 0, payment_date: todayISO(), payment_mode: 'Cash', reference_no: '', notes: '' });
  const [refundForm, setRefundForm] = useState({ amount: 0, refund_date: todayISO(), payment_mode: 'Cash', reference_no: '', notes: '' });
  const [deliveryQuantities, setDeliveryQuantities] = useState<Record<number, number>>({});
  const isMr = lang === 'mr';

  const loadData = async () => {
    setLoading(true);
    try {
      const [bookingResult, farmerResult, productResult, unitResult] = await Promise.all([
        apiFetch<{ bookings: Booking[] }>(`/api/bookings?search=${encodeURIComponent(search)}${statusFilter ? `&status=${encodeURIComponent(statusFilter)}` : ''}`),
        apiFetch<{ farmers: Farmer[] }>('/api/farmers'),
        apiFetch<{ products: Product[] }>('/api/products?active=1'),
        apiFetch<{ units: UnitOption[] }>('/api/units'),
      ]);
      setBookings(bookingResult.bookings);
      setFarmers(farmerResult.farmers);
      setProducts(productResult.products);
      setUnits(unitResult.units.filter((unit) => unit.is_active));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Failed to load bookings.');
    } finally {
      setLoading(false);
    }
  };

  const expireBooking = async () => {
    if (!detail || !window.confirm(isMr ? 'हे कालबाह्य बुकिंग बंद करायचे?' : 'Expire this overdue booking and release its reserved stock?')) return;
    try {
      await apiFetch(`/api/bookings/${detail.booking.id}/expire`, { method: 'POST' });
      notify('success', isMr ? 'बुकिंग कालबाह्य केले.' : 'Booking expired.');
      setDetail(null);
      await loadData();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Booking could not be expired.');
    }
  };

  const loadBookingReports = async () => {
    setReportsLoading(true);
    try {
      const params = new URLSearchParams(reportRange);
      setReports(await apiFetch<BookingReports>(`/api/bookings/reports?${params.toString()}`));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Booking reports could not be loaded.');
    } finally {
      setReportsLoading(false);
    }
  };

  useEffect(() => {
    void loadData();
  }, [statusFilter]);

  const summary = useMemo(() => ({
    open: bookings.filter((booking) => !['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(booking.status)).length,
    value: bookings.filter((booking) => booking.status !== 'CANCELLED').reduce((total, booking) => total + Number(booking.total_amount), 0),
    advances: bookings.reduce((total, booking) => total + Number(booking.paid_amount), 0),
  }), [bookings]);

  const updateItem = (index: number, patch: Partial<DraftItem>) => {
    setDraftItems((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item));
  };

  const selectProduct = (index: number, productId: number) => {
    const product = products.find((candidate) => candidate.id === productId);
    const stockUnit = product?.unit.trim() ?? '';
    const matchingUnit = units.find((unit) => unit.code.toLowerCase() === stockUnit.toLowerCase());
    updateItem(index, {
      product_id: productId,
      unit: matchingUnit?.code ?? stockUnit,
      unit_price: Number(product?.default_selling_rate ?? 0),
    });
  };

  const createBooking = async (event: React.FormEvent) => {
    event.preventDefault();
    const validItems = draftItems.filter((item) => item.product_id && item.quantity > 0);
    if (!bookingForm.farmer_id || validItems.length === 0) {
      notify('error', isMr ? 'शेतकरी निवडा आणि बुकिंग वस्तू जोडा.' : 'Select a farmer and add at least one booking item.');
      return;
    }
    setSaving(true);
    try {
      const result = await apiFetch<{ booking: { id: number; booking_number: string } }>('/api/bookings', {
        method: 'POST',
        body: JSON.stringify({ ...bookingForm, items: validItems }),
      });
      notify('success', `${isMr ? 'बुकिंग तयार:' : 'Booking created:'} ${result.booking.booking_number}`);
      setShowCreate(false);
      setBookingForm({ farmer_id: 0, booking_date: todayISO(), expected_delivery_date: '', discount_amount: 0, advance_amount: 0, payment_mode: 'Cash', reference_no: '', notes: '' });
      setDraftItems([{ ...blankItem }]);
      await loadData();
      await openDetail(result.booking.id);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Booking could not be created.');
    } finally {
      setSaving(false);
    }
  };

  const openDetail = async (id: number) => {
    try {
      const result = await apiFetch<BookingDetail>(`/api/bookings/${id}`);
      setDetail(result);
      setDeliveryQuantities(Object.fromEntries(result.items.map((item) => [item.id, 0])));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Failed to load booking details.');
    }
  };

  const reserveStock = async () => {
    if (!detail) return;
    try {
      await apiFetch(`/api/bookings/${detail.booking.id}/reserve`, { method: 'POST' });
      notify('success', isMr ? 'उपलब्ध साठा राखीव केला.' : 'Available stock reserved.');
      await openDetail(detail.booking.id);
      await loadData();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Stock reservation failed.');
    }
  };

  const recordPayment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!detail) return;
    try {
      const result = await apiFetch<{ payment_code: string }>(`/api/bookings/${detail.booking.id}/payments`, {
        method: 'POST',
        body: JSON.stringify(paymentForm),
      });
      notify('success', `${isMr ? 'रक्कम जमा:' : 'Advance recorded:'} ${result.payment_code}`);
      setShowPayment(false);
      await openDetail(detail.booking.id);
      await loadData();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Payment could not be recorded.');
    }
  };

  const recordRefund = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!detail || !refundPaymentId) return;
    try {
      const result = await apiFetch<{ refund_number: string }>(
        `/api/bookings/${detail.booking.id}/payments/${refundPaymentId}/refunds`,
        { method: 'POST', body: JSON.stringify(refundForm) }
      );
      notify('success', `${isMr ? 'परतावा नोंदवला:' : 'Refund recorded:'} ${result.refund_number}`);
      setShowRefund(false);
      setRefundPaymentId(null);
      await openDetail(detail.booking.id);
      await loadData();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Booking refund could not be recorded.');
    }
  };

  const deliverBooking = async () => {
    if (!detail) return;
    const items = detail.items
      .map((item) => ({ booking_item_id: item.id, quantity: Number(deliveryQuantities[item.id] ?? 0) }))
      .filter((item) => item.quantity > 0);
    if (items.length === 0) {
      notify('error', isMr ? 'वितरणासाठी प्रमाण प्रविष्ट करा.' : 'Enter a delivery quantity first.');
      return;
    }
    try {
      const result = await apiFetch<{ sale: { invoice_number: string } }>(`/api/bookings/${detail.booking.id}/deliver`, {
        method: 'POST',
        body: JSON.stringify({ items }),
      });
      notify('success', `${isMr ? 'वितरणाचे बिल तयार:' : 'Delivery invoiced:'} ${result.sale.invoice_number}`);
      setDetail(null);
      await loadData();
      onOpenInvoices();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Delivery could not be invoiced.');
    }
  };

  const cancelBooking = async () => {
    if (!detail || !window.confirm(isMr ? 'हे बुकिंग रद्द करायचे?' : 'Cancel this booking and release its reserved stock?')) return;
    try {
      await apiFetch(`/api/bookings/${detail.booking.id}/cancel`, { method: 'POST' });
      notify('success', isMr ? 'बुकिंग रद्द केले.' : 'Booking cancelled.');
      setDetail(null);
      await loadData();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Booking could not be cancelled.');
    }
  };

  const exportBookings = () => exportToCsv(
    'advance-bookings.csv',
    ['Booking', 'Customer', 'Mobile', 'Booking Date', 'Delivery Date', 'Status', 'Total', 'Advance', 'Balance'],
    bookings.map((booking) => [
      booking.booking_number, booking.farmer_name, booking.farmer_mobile, booking.booking_date,
      booking.expected_delivery_date, booking.status, booking.total_amount, booking.paid_amount,
      Math.max(0, Number(booking.total_amount) - Number(booking.paid_amount)),
    ])
  );

  const bookingReportRows = () => {
    if (!reports) return [];
    return [
      ...reports.pending.map((row) => ['Pending', row.booking_number, row.farmer_name, row.farmer_mobile, row.booking_date, row.expected_delivery_date, row.status, row.total_amount]),
      ...reports.upcoming.map((row) => ['Upcoming delivery', row.booking_number, row.farmer_name, row.farmer_mobile, row.booking_date, row.expected_delivery_date, row.status, row.total_amount]),
      ...reports.advanceCollections.map((row) => ['Advance collection', row.payment_mode, '', '', reports.range.from, reports.range.to, `${row.payment_count} payments; refunded ${row.refunded}`, Number(row.collected) - Number(row.refunded)]),
      ['Booking conversion', '', '', '', reports.range.from, reports.range.to, `${reports.conversion.converted_bookings}/${reports.conversion.booking_count}; ${reports.conversion.invoice_count} invoices`, reports.conversion.invoiced_amount],
    ];
  };
  const exportBookingReports = () => {
    if (!reports) return;
    exportToCsv(`booking-reports-${reports.range.from}-${reports.range.to}.csv`,
      ['Report', 'Booking', 'Customer', 'Mobile', 'Booking Date', 'Expected Delivery', 'Status', 'Total'], bookingReportRows());
  };
  const exportBookingReportsExcel = async () => {
    if (!reports) return;
    setExportingReport(true);
    try {
      await exportToExcel(`booking-reports-${reports.range.from}-${reports.range.to}.xlsx`,
        ['Report', 'Booking', 'Customer', 'Mobile', 'Booking Date', 'Expected Delivery', 'Status', 'Total'],
        bookingReportRows(), 'Bookings');
      notify('success', 'Booking report downloaded as Excel.');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Booking Excel report could not be exported.');
    } finally {
      setExportingReport(false);
    }
  };

  const inputClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-green-700 focus:outline-none';
  const labelClass = 'mb-1 block text-xs font-semibold text-slate-600';
  const unpaid = detail ? Math.max(0, Number(detail.booking.total_amount) - Number(detail.booking.paid_amount)) : 0;

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-800"><CalendarDays className="h-5 w-5" /></span><h1 className="text-xl font-bold text-slate-900">{isMr ? 'आगाऊ बुकिंग' : 'Advance bookings'}</h1></div>
          <p className="mt-1 text-sm text-slate-500">{isMr ? 'ऑर्डर, आगाऊ रक्कम, राखीव साठा आणि अंशतः वितरण एकाच ठिकाणी.' : 'Manage customer orders, advances, reserved stock, and partial deliveries in one place.'}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => void loadData()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />{isMr ? 'रीफ्रेश' : 'Refresh'}</button>
          <button type="button" onClick={() => {
            const next = !showReports;
            setShowReports(next);
            if (next) void loadBookingReports();
          }} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"><BarChart3 className="h-4 w-4" />{showReports ? 'Hide reports' : 'Booking reports'}</button>
          <button type="button" onClick={exportBookings} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"><Download className="h-4 w-4" />{isMr ? 'CSV निर्यात' : 'Export CSV'}</button>
          <button type="button" onClick={() => setShowCreate(true)} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white hover:bg-green-800"><Plus className="h-4 w-4" />{isMr ? 'नवीन बुकिंग' : 'New booking'}</button>
        </div>
      </header>

      {showReports && <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div><h2 className="text-sm font-bold text-slate-900">Booking reports</h2><p className="mt-1 text-xs text-slate-500">Pending orders and advance collections use the selected booking/payment date range; upcoming deliveries show the next 30 days.</p></div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs"><span className="mb-1 block font-semibold text-slate-600">From</span><input type="date" value={reportRange.from} onChange={(event) => setReportRange({ ...reportRange, from: event.target.value })} className={inputClass} /></label>
            <label className="text-xs"><span className="mb-1 block font-semibold text-slate-600">To</span><input type="date" value={reportRange.to} onChange={(event) => setReportRange({ ...reportRange, to: event.target.value })} className={inputClass} /></label>
            <button type="button" onClick={() => void loadBookingReports()} disabled={reportsLoading} className="min-h-10 rounded-lg bg-green-700 px-3 text-xs font-semibold text-white disabled:opacity-60">{reportsLoading ? 'Loading...' : 'Run report'}</button>
            <button type="button" onClick={exportBookingReports} disabled={!reports} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold disabled:opacity-50"><Download className="h-3.5 w-3.5" />CSV</button>
            <button type="button" onClick={() => void exportBookingReportsExcel()} disabled={!reports || exportingReport} aria-busy={exportingReport} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-300 px-3 text-xs font-semibold disabled:opacity-50"><Download className="h-3.5 w-3.5" />{exportingReport ? 'Preparing...' : 'Excel'}</button>
            <button type="button" onClick={() => window.print()} disabled={!reports} className="min-h-10 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white disabled:opacity-50">Print / PDF</button>
          </div>
        </div>
        {reports && <>
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="rounded-lg bg-amber-50 p-3"><p className="text-xs text-amber-800">Pending bookings</p><p className="mt-1 text-lg font-bold">{reports.pending.length}</p></div>
            <div className="rounded-lg bg-blue-50 p-3"><p className="text-xs text-blue-800">Upcoming deliveries</p><p className="mt-1 text-lg font-bold">{reports.upcoming.length}</p></div>
            <div className="rounded-lg bg-green-50 p-3"><p className="text-xs text-green-800">Converted bookings</p><p className="mt-1 text-lg font-bold">{reports.conversion.converted_bookings} / {reports.conversion.booking_count}</p></div>
            <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-600">Invoiced from bookings</p><p className="mt-1 text-lg font-bold">{formatINR(Number(reports.conversion.invoiced_amount))}</p></div>
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <h3 className="px-3 py-2 text-xs font-bold text-slate-800">Upcoming deliveries (30 days)</h3>
              <table className="w-full min-w-[560px] text-left text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2">Booking</th><th className="px-3 py-2">Customer</th><th className="px-3 py-2">Delivery</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Total</th></tr></thead><tbody className="divide-y divide-slate-100">{reports.upcoming.map((row) => <tr key={row.id}><td className="px-3 py-2 font-mono">{row.booking_number}</td><td className="px-3 py-2">{row.farmer_name}</td><td className="px-3 py-2">{formatDate(row.expected_delivery_date)}</td><td className="px-3 py-2">{row.status.replaceAll('_', ' ')}</td><td className="px-3 py-2 text-right">{formatINR(Number(row.total_amount))}</td></tr>)}{reports.upcoming.length === 0 && <tr><td colSpan={5} className="px-3 py-5 text-center text-slate-500">No upcoming deliveries.</td></tr>}</tbody></table>
            </div>
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <h3 className="px-3 py-2 text-xs font-bold text-slate-800">Advance collections by payment mode</h3>
              <table className="w-full text-left text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2">Mode</th><th className="px-3 py-2 text-right">Received</th><th className="px-3 py-2 text-right">Refunded</th><th className="px-3 py-2 text-right">Net</th></tr></thead><tbody className="divide-y divide-slate-100">{reports.advanceCollections.map((row) => <tr key={row.payment_mode}><td className="px-3 py-2">{row.payment_mode}</td><td className="px-3 py-2 text-right">{formatINR(Number(row.collected))}</td><td className="px-3 py-2 text-right">{formatINR(Number(row.refunded))}</td><td className="px-3 py-2 text-right font-semibold">{formatINR(Number(row.collected) - Number(row.refunded))}</td></tr>)}{reports.advanceCollections.length === 0 && <tr><td colSpan={4} className="px-3 py-5 text-center text-slate-500">No advance collections in this period.</td></tr>}</tbody></table>
            </div>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <h3 className="px-3 py-2 text-xs font-bold text-slate-800">Pending bookings in selected period</h3>
            <table className="w-full min-w-[620px] text-left text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="px-3 py-2">Booking</th><th className="px-3 py-2">Customer</th><th className="px-3 py-2">Booked</th><th className="px-3 py-2">Expected delivery</th><th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Total</th></tr></thead><tbody className="divide-y divide-slate-100">{reports.pending.map((row) => <tr key={row.id}><td className="px-3 py-2 font-mono">{row.booking_number}</td><td className="px-3 py-2">{row.farmer_name} · {row.farmer_mobile}</td><td className="px-3 py-2">{formatDate(row.booking_date)}</td><td className="px-3 py-2">{row.expected_delivery_date ? formatDate(row.expected_delivery_date) : '—'}</td><td className="px-3 py-2">{row.status.replaceAll('_', ' ')}</td><td className="px-3 py-2 text-right">{formatINR(Number(row.total_amount))}</td></tr>)}{reports.pending.length === 0 && <tr><td colSpan={6} className="px-3 py-5 text-center text-slate-500">No pending bookings in this period.</td></tr>}</tbody></table>
          </div>
        </>}
      </section>}

      <section className="grid gap-3 sm:grid-cols-3">
        {[
          { title: isMr ? 'खुली बुकिंग' : 'Open bookings', value: String(summary.open), icon: PackageCheck, color: 'text-blue-700 bg-blue-50' },
          { title: isMr ? 'बुकिंग मूल्य' : 'Booking value', value: formatINR(summary.value), icon: ReceiptText, color: 'text-green-700 bg-green-50' },
          { title: isMr ? 'आगाऊ जमा' : 'Advances collected', value: formatINR(summary.advances), icon: Wallet, color: 'text-amber-700 bg-amber-50' },
        ].map((card) => <div key={card.title} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4"><span className={`flex h-10 w-10 items-center justify-center rounded-lg ${card.color}`}><card.icon className="h-5 w-5" /></span><div className="min-w-0"><p className="text-xs text-slate-500">{card.title}</p><p className="truncate text-lg font-bold tabular-nums text-slate-900">{card.value}</p></div></div>)}
      </section>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-100 p-3 sm:flex-row">
          <div className="relative flex-1"><Search className="absolute left-3 top-3 h-4 w-4 text-slate-400" /><input value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && void loadData()} placeholder={isMr ? 'बुकिंग क्रमांक, शेतकरी, मोबाईल शोधा' : 'Search booking, customer, or mobile'} className={`${inputClass} pl-9`} /></div>
          <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className={`${inputClass} sm:w-56`}><option value="">{isMr ? 'सर्व स्थिती' : 'All statuses'}</option><option value="CONFIRMED">Confirmed</option><option value="PARTIALLY_RESERVED">Partially reserved</option><option value="WAITING_STOCK">Waiting for stock</option><option value="PARTIAL_DELIVERY">Partially delivered</option><option value="COMPLETED">Completed</option><option value="CANCELLED">Cancelled</option><option value="EXPIRED">Expired</option></select>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[840px] text-left text-xs">
            <thead className="bg-slate-50 text-slate-500"><tr><th className="px-4 py-3">Booking</th><th className="px-4 py-3">Customer</th><th className="px-4 py-3">Dates</th><th className="px-4 py-3">Items</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Total / Advance</th><th className="px-4 py-3 text-right">Balance</th><th className="px-4 py-3 text-right">Action</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {bookings.map((booking) => <tr key={booking.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-3 font-mono font-semibold text-slate-800">{booking.booking_number}</td>
                <td className="px-4 py-3"><p className="font-semibold text-slate-800">{booking.farmer_name}</p><p className="text-slate-500">{booking.farmer_mobile}</p></td>
                <td className="px-4 py-3"><p>{formatDate(booking.booking_date)}</p><p className="text-slate-500">{booking.expected_delivery_date ? formatDate(booking.expected_delivery_date) : 'No delivery date'}</p></td>
                <td className="px-4 py-3">{booking.item_count}</td>
                <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 font-semibold ${statusStyle(booking.status)}`}>{booking.status.replaceAll('_', ' ')}</span></td>
                <td className="px-4 py-3 text-right font-mono"><p>{formatINR(Number(booking.total_amount))}</p><p className="text-slate-500">{formatINR(Number(booking.paid_amount))} advance</p></td>
                <td className="px-4 py-3 text-right font-mono font-semibold text-amber-700">{formatINR(Math.max(0, Number(booking.total_amount) - Number(booking.paid_amount)))}</td>
                <td className="px-4 py-3 text-right"><button type="button" onClick={() => void openDetail(booking.id)} className="rounded-lg border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-100">{isMr ? 'तपशील' : 'Manage'}</button></td>
              </tr>)}
              {!loading && bookings.length === 0 && <tr><td colSpan={8} className="px-4 py-12 text-center text-slate-500">{isMr ? 'बुकिंग सापडले नाही.' : 'No bookings found. Create the first advance booking.'}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {showCreate && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-5">
        <form onSubmit={createBooking} className="max-h-[94vh] w-full max-w-5xl space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
          <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3"><div><h2 className="text-lg font-bold text-slate-900">{isMr ? 'नवीन आगाऊ बुकिंग' : 'Create advance booking'}</h2><p className="mt-1 text-xs text-slate-500">{isMr ? 'बुकिंगवर उपलब्ध साठा राखीव होईल.' : 'Available inventory is reserved when the booking is saved.'}</p></div><button type="button" onClick={() => setShowCreate(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
          <div className="grid gap-3 sm:grid-cols-3">
            <label><span className={labelClass}>Customer / farmer</span><select required value={bookingForm.farmer_id || ''} onChange={(event) => setBookingForm({ ...bookingForm, farmer_id: Number(event.target.value) })} className={inputClass}><option value="">Select customer</option>{farmers.map((farmer) => <option key={farmer.id} value={farmer.id}>{farmer.name} · {farmer.mobile}</option>)}</select></label>
            <label><span className={labelClass}>Booking date</span><input type="date" required value={bookingForm.booking_date} onChange={(event) => setBookingForm({ ...bookingForm, booking_date: event.target.value })} className={inputClass} /></label>
            <label><span className={labelClass}>Expected delivery</span><input type="date" value={bookingForm.expected_delivery_date} onChange={(event) => setBookingForm({ ...bookingForm, expected_delivery_date: event.target.value })} className={inputClass} /></label>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="bg-slate-50 text-slate-500"><tr><th className="p-2.5">Product</th><th className="p-2.5">Order unit</th><th className="p-2.5 text-right">Quantity</th><th className="p-2.5 text-right">Rate / unit</th><th className="p-2.5 text-right">Line discount</th><th className="p-2.5 text-right">Tax %</th><th className="p-2.5" /></tr></thead>
              <tbody className="divide-y divide-slate-100">{draftItems.map((item, index) => <tr key={index}>
                <td className="p-2.5"><select required value={item.product_id || ''} onChange={(event) => selectProduct(index, Number(event.target.value))} className={`${inputClass} min-w-48`}><option value="">Select product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name} ({product.unit})</option>)}</select></td>
                <td className="p-2.5"><select required value={item.unit} onChange={(event) => updateItem(index, { unit: event.target.value })} className={`${inputClass} min-w-32`}><option value="">Select unit</option>{units.map((unit) => <option key={unit.id} value={unit.code}>{unit.name} ({unit.abbreviation})</option>)}</select></td>
                <td className="p-2.5"><input type="number" step="0.0001" min="0.0001" required value={item.quantity} onChange={(event) => updateItem(index, { quantity: Number(event.target.value) })} className={`${inputClass} min-w-24 text-right`} /></td>
                <td className="p-2.5"><input type="number" step="0.01" min="0" required value={item.unit_price} onChange={(event) => updateItem(index, { unit_price: Number(event.target.value) })} className={`${inputClass} min-w-28 text-right`} /></td>
                <td className="p-2.5"><input type="number" step="0.01" min="0" value={item.discount} onChange={(event) => updateItem(index, { discount: Number(event.target.value) })} className={`${inputClass} min-w-24 text-right`} /></td>
                <td className="p-2.5"><input type="number" step="0.01" min="0" value={item.tax_percent} onChange={(event) => updateItem(index, { tax_percent: Number(event.target.value) })} className={`${inputClass} min-w-20 text-right`} /></td>
                <td className="p-2.5"><button type="button" disabled={draftItems.length === 1} onClick={() => setDraftItems((current) => current.filter((_, itemIndex) => itemIndex !== index))} className="rounded p-2 text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-30"><X className="h-4 w-4" /></button></td>
              </tr>)}</tbody>
            </table>
          </div>
          <button type="button" onClick={() => setDraftItems((current) => [...current, { ...blankItem }])} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Plus className="h-4 w-4" />Add item</button>
          <div className="grid gap-3 sm:grid-cols-4">
            <label><span className={labelClass}>Booking discount</span><input type="number" min="0" step="0.01" value={bookingForm.discount_amount} onChange={(event) => setBookingForm({ ...bookingForm, discount_amount: Number(event.target.value) })} className={inputClass} /></label>
            <label><span className={labelClass}>Advance received</span><input type="number" min="0" step="0.01" value={bookingForm.advance_amount} onChange={(event) => setBookingForm({ ...bookingForm, advance_amount: Number(event.target.value) })} className={inputClass} /></label>
            <label><span className={labelClass}>Payment mode</span><select value={bookingForm.payment_mode} onChange={(event) => setBookingForm({ ...bookingForm, payment_mode: event.target.value })} className={inputClass}><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Cheque</option></select></label>
            <label><span className={labelClass}>Payment reference</span><input value={bookingForm.reference_no} onChange={(event) => setBookingForm({ ...bookingForm, reference_no: event.target.value })} className={inputClass} /></label>
          </div>
          <label className="block"><span className={labelClass}>Notes</span><textarea rows={2} value={bookingForm.notes} onChange={(event) => setBookingForm({ ...bookingForm, notes: event.target.value })} className={inputClass} /></label>
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-4"><button type="button" onClick={() => setShowCreate(false)} className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-medium text-slate-700">{isMr ? 'रद्द करा' : 'Cancel'}</button><button type="submit" disabled={saving} className="rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60">{saving ? 'Saving…' : isMr ? 'बुकिंग जतन करा' : 'Save booking'}</button></div>
        </form>
      </div>}

      {detail && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 sm:p-5">
        <section className="max-h-[94vh] w-full max-w-4xl space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-6">
          <header className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3"><div><div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-bold text-slate-900">{detail.booking.booking_number}</h2><span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${statusStyle(detail.booking.status)}`}>{detail.booking.status.replaceAll('_', ' ')}</span></div><p className="mt-1 text-xs text-slate-500">{detail.booking.farmer_name} · {detail.booking.farmer_mobile} · {formatDate(detail.booking.booking_date)}</p></div><button type="button" onClick={() => setDetail(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></header>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg bg-slate-50 p-3"><p className="text-xs text-slate-500">Booking total</p><p className="mt-1 font-mono text-lg font-bold">{formatINR(Number(detail.booking.total_amount))}</p></div>
            <div className="rounded-lg bg-green-50 p-3"><p className="text-xs text-green-700">Advance paid</p><p className="mt-1 font-mono text-lg font-bold text-green-800">{formatINR(Number(detail.booking.paid_amount))}</p></div>
            <div className="rounded-lg bg-amber-50 p-3"><p className="text-xs text-amber-700">Outstanding</p><p className="mt-1 font-mono text-lg font-bold text-amber-800">{formatINR(unpaid)}</p></div>
          </div>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[700px] text-left text-xs"><thead className="bg-slate-50 text-slate-500"><tr><th className="p-3">Product</th><th className="p-3 text-right">Ordered</th><th className="p-3 text-right">Reserved ({detail.items[0]?.stock_unit ?? 'stock unit'})</th><th className="p-3 text-right">Delivered</th><th className="p-3 text-right">Deliver now</th></tr></thead>
              <tbody className="divide-y divide-slate-100">{detail.items.map((item) => {
                const factor = Number(item.stock_quantity) / Number(item.quantity);
                const remainingOrder = Math.max(0, Number(item.quantity) - Number(item.delivered_quantity));
                const maxDeliver = factor > 0 ? Math.min(remainingOrder, Number(item.reserved_quantity) / factor) : 0;
                return <tr key={item.id}><td className="p-3 font-semibold text-slate-800">{item.product_name}</td><td className="p-3 text-right font-mono">{formatNumber(item.quantity)} {item.unit}</td><td className="p-3 text-right font-mono">{formatNumber(item.reserved_quantity)} {item.stock_unit}</td><td className="p-3 text-right font-mono">{formatNumber(item.delivered_quantity)} {item.unit}</td><td className="p-3 text-right"><input type="number" step="0.0001" min="0" max={maxDeliver} disabled={maxDeliver <= 0 || ['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(detail.booking.status)} value={deliveryQuantities[item.id] ?? 0} onChange={(event) => setDeliveryQuantities({ ...deliveryQuantities, [item.id]: Number(event.target.value) })} className="w-28 rounded-lg border border-slate-300 px-2 py-1.5 text-right font-mono disabled:bg-slate-50" /></td></tr>;
              })}</tbody>
            </table>
          </div>
          {detail.deliveries.length > 0 ? (
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-slate-800">Delivery history</h3>
              {detail.deliveries.map((delivery) => <div key={delivery.delivery_number} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 text-xs">
                <span className="font-mono font-semibold">{delivery.delivery_number}</span>
                <span>{formatDate(delivery.delivery_date)}</span>
                <span>Invoice {delivery.invoice_number}</span>
                <span className="font-mono">{formatINR(Number(delivery.total_amount))}</span>
                <span className="text-amber-700">Due {formatINR(Number(delivery.pending_amount))}</span>
              </div>)}
            </div>
          ) : detail.invoices.length > 0 && (
            <div className="space-y-2"><h3 className="text-sm font-bold text-slate-800">Invoices raised</h3>{detail.invoices.map((invoice) => <div key={invoice.id} className="flex items-center justify-between rounded-lg border border-slate-100 px-3 py-2 text-xs"><span className="font-mono font-semibold">{invoice.invoice_number}</span><span>{formatDate(invoice.invoice_date)}</span><span className="font-mono">{formatINR(Number(invoice.total_amount))}</span><span className="text-amber-700">Due {formatINR(Number(invoice.pending_amount))}</span></div>)}</div>
          )}
          {detail.payments.length > 0 && <div className="space-y-2"><h3 className="text-sm font-bold text-slate-800">Advance history</h3>{detail.payments.map((payment) => {
            const refundable = Math.max(0, Number(payment.amount) - Number(payment.applied_amount) - Number(payment.refunded_amount));
            return <div key={payment.payment_code} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs">
              <span className="font-mono">{payment.payment_code}</span><span>{formatDate(payment.payment_date)} · {payment.payment_mode}</span>
              <span className="font-mono font-semibold">{formatINR(Number(payment.amount))}</span>
              <span className="text-slate-500">Applied {formatINR(Number(payment.applied_amount))}</span>
              <span className="text-rose-700">Refunded {formatINR(Number(payment.refunded_amount))}</span>
              {refundable > 0.001 && <button type="button" onClick={() => {
                setRefundPaymentId(payment.id);
                setRefundForm({ amount: refundable, refund_date: todayISO(), payment_mode: payment.payment_mode, reference_no: '', notes: '' });
                setShowRefund(true);
              }} className="rounded border border-rose-200 px-2 py-1 font-semibold text-rose-700 hover:bg-rose-50">Refund</button>}
            </div>;
          })}</div>}
          {detail.refunds.length > 0 && <div className="space-y-2"><h3 className="text-sm font-bold text-slate-800">Refund history</h3>{detail.refunds.map((refund) => <div key={refund.refund_number} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-100 px-3 py-2 text-xs"><span className="font-mono font-semibold">{refund.refund_number}</span><span>{refund.payment_code} · {formatDate(refund.refund_date)}</span><span>{refund.payment_mode}</span><span className="font-mono text-rose-700">{formatINR(Number(refund.amount))}</span>{refund.reference_no && <span>Ref: {refund.reference_no}</span>}</div>)}</div>}
          <footer className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
            {!['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(detail.booking.status) && <button type="button" onClick={() => void reserveStock()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"><RotateCw className="h-4 w-4" />Reserve available stock</button>}
            {!['COMPLETED', 'CANCELLED', 'EXPIRED', 'PARTIAL_DELIVERY'].includes(detail.booking.status) && unpaid > 0 && <button type="button" onClick={() => { setPaymentForm({ amount: 0, payment_date: todayISO(), payment_mode: 'Cash', reference_no: '', notes: '' }); setShowPayment(true); }} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"><Wallet className="h-4 w-4" />Record advance</button>}
            {!['COMPLETED', 'CANCELLED', 'EXPIRED'].includes(detail.booking.status) && detail.items.some((item) => Number(item.reserved_quantity) > 0) && <button type="button" onClick={() => void deliverBooking()} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white hover:bg-green-800"><Truck className="h-4 w-4" />Deliver & invoice</button>}
            {!['COMPLETED', 'CANCELLED', 'EXPIRED', 'PARTIAL_DELIVERY'].includes(detail.booking.status) && validDateForExpiry(detail.booking.expected_delivery_date) && detail.booking.expected_delivery_date < todayISO() && Number(detail.booking.paid_amount) <= 0.001 && <button type="button" onClick={() => void expireBooking()} className="min-h-10 rounded-lg border border-amber-200 px-3 text-sm font-medium text-amber-800 hover:bg-amber-50">Mark expired</button>}
            {!['COMPLETED', 'CANCELLED', 'EXPIRED', 'PARTIAL_DELIVERY'].includes(detail.booking.status) && Number(detail.booking.paid_amount) <= 0.001 && <button type="button" onClick={() => void cancelBooking()} className="min-h-10 rounded-lg border border-red-200 px-3 text-sm font-medium text-red-700 hover:bg-red-50">{isMr ? 'बुकिंग रद्द करा' : 'Cancel booking'}</button>}
          </footer>
        </section>
      </div>}

      {showPayment && detail && <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-3">
        <form onSubmit={recordPayment} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
          <div className="flex items-start justify-between"><div><h2 className="text-lg font-bold text-slate-900">Record advance</h2><p className="mt-1 text-xs text-slate-500">{detail.booking.booking_number} · Balance {formatINR(unpaid)}</p></div><button type="button" onClick={() => setShowPayment(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
          <label><span className={labelClass}>Amount</span><input type="number" required min="0.01" max={unpaid} step="0.01" value={paymentForm.amount} onChange={(event) => setPaymentForm({ ...paymentForm, amount: Number(event.target.value) })} className={inputClass} /></label>
          <div className="grid grid-cols-2 gap-3"><label><span className={labelClass}>Payment date</span><input type="date" required value={paymentForm.payment_date} onChange={(event) => setPaymentForm({ ...paymentForm, payment_date: event.target.value })} className={inputClass} /></label><label><span className={labelClass}>Mode</span><select value={paymentForm.payment_mode} onChange={(event) => setPaymentForm({ ...paymentForm, payment_mode: event.target.value })} className={inputClass}><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Cheque</option></select></label></div>
          <label><span className={labelClass}>Reference / notes</span><input value={paymentForm.reference_no} onChange={(event) => setPaymentForm({ ...paymentForm, reference_no: event.target.value })} className={inputClass} /></label>
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setShowPayment(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">Cancel</button><button type="submit" className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white">Save payment</button></div>
        </form>
      </div>}

      {showRefund && detail && refundPaymentId !== null && <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/50 p-3">
        <form onSubmit={recordRefund} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
          <div className="flex items-start justify-between"><div><h2 className="text-lg font-bold text-slate-900">Refund booking advance</h2><p className="mt-1 text-xs text-slate-500">{detail.booking.booking_number} · Payment #{refundPaymentId}</p></div><button type="button" onClick={() => setShowRefund(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><X className="h-5 w-5" /></button></div>
          <label><span className={labelClass}>Refund amount</span><input type="number" required min="0.01" step="0.01" value={refundForm.amount} onChange={(event) => setRefundForm({ ...refundForm, amount: Number(event.target.value) })} className={inputClass} /></label>
          <div className="grid grid-cols-2 gap-3"><label><span className={labelClass}>Refund date</span><input type="date" required value={refundForm.refund_date} onChange={(event) => setRefundForm({ ...refundForm, refund_date: event.target.value })} className={inputClass} /></label><label><span className={labelClass}>Refund mode</span><select value={refundForm.payment_mode} onChange={(event) => setRefundForm({ ...refundForm, payment_mode: event.target.value })} className={inputClass}><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Cheque</option></select></label></div>
          <label><span className={labelClass}>Reference</span><input value={refundForm.reference_no} onChange={(event) => setRefundForm({ ...refundForm, reference_no: event.target.value })} className={inputClass} /></label>
          <label><span className={labelClass}>Notes</span><textarea rows={2} value={refundForm.notes} onChange={(event) => setRefundForm({ ...refundForm, notes: event.target.value })} className={inputClass} /></label>
          <div className="flex justify-end gap-2"><button type="button" onClick={() => setShowRefund(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">Keep advance</button><button type="submit" className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-semibold text-white">Record refund</button></div>
        </form>
      </div>}
    </div>
  );
};
