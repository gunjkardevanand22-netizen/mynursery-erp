import React, { useEffect, useRef, useState } from 'react';
import { Plus, Trash2, Printer, CreditCard, Eye, Search, UserCheck, Ban, Phone } from 'lucide-react';
import { apiFetch, createIdempotencyKey, exportToCsv, formatDate, formatINR, formatNumber, todayISO } from '../lib/api.ts';
import { getUnitFactor as getUnitConversionFactor, getUnitOptions } from '../lib/unitConversions.ts';
import type { UnitConversionRule } from '../lib/unitConversions.ts';
import { getProductTypeLabel, getStatusLabel, tr, type Lang } from '../i18n/translations.ts';
import type { InventoryBatch, Product } from './StockAndProductsPage.tsx';
import { ConfirmDialog } from './PWAComponents.tsx';
import QRCode from 'qrcode';

interface Farmer {
  id: number;
  farmer_code: string;
  name: string;
  mobile: string;
  alternate_mobile: string;
  village: string;
  taluka: string;
  district: string;
  state: string;
  full_address: string;
  notes: string;
  invoice_count?: number;
  total_purchases?: number;
  total_paid?: number;
  outstanding_balance?: number;
}

interface SaleRow {
  id: number;
  invoice_number: string;
  invoice_date: string;
  farmer_id: number;
  farmer_name: string;
  farmer_mobile: string;
  farmer_village: string;
  total_amount: number;
  paid_amount: number;
  pending_amount: number;
  payment_status: string;
  item_count: number;
}

interface BillLineDraft {
  product_id: number;
  unit: string;
  source: '' | 'PURCHASED' | 'NURSERY_PRODUCED';
  inventory_batch_id: number; // 0 = FIFO default
  quantity: number;
  selling_price: number;
  discount: number;
  tax_percent: number;
}

interface CropDraft {
  crop_name: string;
  variety: string;
  planting_date: string;
  qty_purchased: number;
  qty_planted: number;
  field_location: string;
  expected_harvest_date: string;
  expected_harvest_qty: string;
  reminder_date: string;
  notes: string;
}

interface PaymentAttempt {
  key: string;
  form: { amount: number; payment_date: string; payment_mode: string; reference_no: string; notes: string };
}

const INVOICE_PDF_COLOR_OVERRIDES: Record<string, [string, string]> = {
  'bg-slate-50': ['background-color', '#f8fafc'],
  'bg-slate-100': ['background-color', '#f1f5f9'],
  'bg-white': ['background-color', '#ffffff'],
  'border-slate-200': ['border-color', '#e2e8f0'],
  'border-slate-300': ['border-color', '#cbd5e1'],
  'divide-slate-200': ['--color-slate-200', '#e2e8f0'],
  'text-amber-700': ['color', '#b45309'],
  'text-green-700': ['color', '#15803d'],
  'text-green-800': ['color', '#166534'],
  'text-red-700': ['color', '#b91c1c'],
  'text-slate-500': ['color', '#64748b'],
  'text-slate-600': ['color', '#475569'],
  'text-slate-700': ['color', '#334155'],
  'text-slate-800': ['color', '#1e293b'],
  'text-slate-900': ['color', '#0f172a'],
};

const INVOICE_PDF_COLOR_FUNCTION = /\b(?:oklch|oklab|lab|lch|color-mix|color|hwb)\s*\(/i;
const INVOICE_PDF_COLOR_PROPERTIES = [
  'color',
  'background-color',
  'background-image',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'outline-color',
  'text-decoration-color',
  'text-shadow',
  'box-shadow',
  'fill',
  'stroke',
];

function prepareInvoicePdfClone(clonedDocument: Document, exportId: string): void {
  const invoiceElement = clonedDocument
    .querySelector('.html2pdf__container')
    ?.querySelector<HTMLElement>(`[data-invoice-pdf-export-id="${exportId}"]`);
  const clonedWindow = clonedDocument.defaultView;
  if (!invoiceElement || !clonedWindow) {
    throw new Error('Invoice content could not be prepared for PDF rendering.');
  }

  invoiceElement.style.setProperty('color', '#0f172a', 'important');
  invoiceElement.style.setProperty('background-color', '#ffffff', 'important');
  const elements = [invoiceElement, ...invoiceElement.querySelectorAll<HTMLElement>('*')];
  for (const element of elements) {
    for (const className of element.classList) {
      const override = INVOICE_PDF_COLOR_OVERRIDES[className];
      if (override) element.style.setProperty(override[0], override[1], 'important');
    }
  }

  for (const element of elements) {
    for (const pseudoElement of [null, '::before', '::after'] as const) {
      const style = clonedWindow.getComputedStyle(element, pseudoElement);
      if (INVOICE_PDF_COLOR_PROPERTIES.some((property) => INVOICE_PDF_COLOR_FUNCTION.test(style.getPropertyValue(property)))) {
        throw new Error('Invoice styles contain a color format that PDF rendering does not support.');
      }
    }
  }
}

function removeInvoicePdfOverlay(exportId: string): void {
  document.querySelectorAll<HTMLElement>('.html2pdf__overlay').forEach((overlay) => {
    if (overlay.querySelector(`[data-invoice-pdf-export-id="${exportId}"]`)) overlay.remove();
  });
}

export const SalesBillingAndFarmersPage: React.FC<{
  mode: 'sales' | 'farmers';
  lang: Lang;
  subView: string;
  onSubViewChange: (sub: string) => void;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ mode, lang, subView, onSubViewChange, notify }) => {
  const [products, setProducts] = useState<Product[]>([]);
  const [batches, setBatches] = useState<InventoryBatch[]>([]);
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [payments, setPayments] = useState<Array<Record<string, unknown>>>([]);
  const [salesReturns, setSalesReturns] = useState<Array<Record<string, unknown>>>([]);
  const [unitConversions, setUnitConversions] = useState<UnitConversionRule[]>([]);
  const [farmers, setFarmers] = useState<Farmer[]>([]);
  const [search, setSearch] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Farmer lookup during billing
  const [farmerMobile, setFarmerMobile] = useState('');
  const [foundFarmer, setFoundFarmer] = useState<Farmer | null>(null);
  const [foundFarmerSummary, setFoundFarmerSummary] = useState<{
    invoice_count: number;
    total_amount: number;
    outstanding: number;
  } | null>(null);
  const [lookupDone, setLookupDone] = useState(false);
  const [newFarmer, setNewFarmer] = useState({
    name: '',
    alternate_mobile: '',
    village: '',
    taluka: '',
    district: '',
    state: 'Maharashtra',
    full_address: '',
    notes: '',
  });

  // Billing State
  const [invoiceDate, setInvoiceDate] = useState(todayISO());
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [lines, setLines] = useState<BillLineDraft[]>([
    { product_id: 0, unit: '', source: '', inventory_batch_id: 0, quantity: 1, selling_price: 0, discount: 0, tax_percent: 0 },
  ]);
  const [globalDiscount, setGlobalDiscount] = useState(0);
  const [paymentOption, setPaymentOption] = useState<'PAID' | 'PARTIAL' | 'PENDING'>('PAID');
  const [paidAmount, setPaidAmount] = useState(0);
  const [paymentMode, setPaymentMode] = useState('Cash');
  const [txRef, setTxRef] = useState('');
  const [billNotes, setBillNotes] = useState('');

  // Optional Crop & Harvest Tracking
  const [enableHarvest, setEnableHarvest] = useState(false);
  const [cropDrafts, setCropDrafts] = useState<CropDraft[]>([
    {
      crop_name: '',
      variety: '',
      planting_date: todayISO(),
      qty_purchased: 0,
      qty_planted: 0,
      field_location: '',
      expected_harvest_date: '',
      expected_harvest_qty: '',
      reminder_date: '',
      notes: '',
    },
  ]);

  // Invoice Print Modal
  const [invoiceDetail, setInvoiceDetail] = useState<{
    sale: Record<string, unknown>;
    items: Array<Record<string, unknown>>;
    payments: Array<Record<string, unknown>>;
    crops: Array<Record<string, unknown>>;
    nursery: Record<string, unknown>;
  } | null>(null);
  const [invoiceLang, setInvoiceLang] = useState<Lang>(lang);
  const [invoiceFormat, setInvoiceFormat] = useState<'A4' | 'THERMAL'>('A4');
  const [paymentQr, setPaymentQr] = useState('');
  const [paymentQrError, setPaymentQrError] = useState('');
  const [downloadingInvoice, setDownloadingInvoice] = useState(false);
  const downloadingInvoiceRef = useRef(false);
  const invoicePdfExportIdRef = useRef(0);

  // Payment Collection Modal
  const [collectSale, setCollectSale] = useState<SaleRow | null>(null);
  const [collectForm, setCollectForm] = useState({ amount: 0, payment_date: todayISO(), payment_mode: 'Cash', reference_no: '', notes: '' });
  const [salePaymentAttempts, setSalePaymentAttempts] = useState<Record<number, PaymentAttempt>>({});

  // Cancel Confirmation
  const [cancelSaleTarget, setCancelSaleTarget] = useState<SaleRow | null>(null);

  // Sales Return Form
  const [srForm, setSrForm] = useState({
    sale_id: 0,
    product_id: 0,
    inventory_batch_id: 0,
    quantity: 1,
    accepted_qty: 1,
    damaged_qty: 0,
    refund_amount: 0,
    return_date: todayISO(),
    reason: '',
    notes: '',
  });
  const [srSaleItems, setSrSaleItems] = useState<Array<Record<string, unknown>>>([]);

  // Farmer Profile Modal
  const [farmerProfile, setFarmerProfile] = useState<{
    farmer: Farmer;
    invoices: SaleRow[];
    payments: Array<Record<string, unknown>>;
    purchasedProducts: Array<Record<string, unknown>>;
    crops: Array<Record<string, unknown>>;
    followUps: Array<Record<string, unknown>>;
  } | null>(null);

  const loadAll = async () => {
    try {
      const [pRes, bRes, sRes, fRes, payRes, srRes, conversionRes] = await Promise.all([
        apiFetch<{ products: Product[] }>('/api/products?active=1'),
        apiFetch<{ batches: InventoryBatch[] }>('/api/stock/batches'),
        apiFetch<{ sales: SaleRow[] }>(
          `/api/sales?search=${encodeURIComponent(search)}${subView === 'outstanding' ? '&payment_status=PARTIAL' : ''}`
        ),
        apiFetch<{ farmers: Farmer[] }>(`/api/farmers?search=${encodeURIComponent(search)}`),
        apiFetch<{ payments: Array<Record<string, unknown>> }>('/api/payments'),
        apiFetch<{ returns: Array<Record<string, unknown>> }>('/api/sales-returns'),
        apiFetch<{ conversions: UnitConversionRule[] }>('/api/unit-conversions'),
      ]);
      setProducts(pRes.products);
      setBatches(bRes.batches);
      setUnitConversions(conversionRes.conversions);
      let salesList = sRes.sales;
      if (subView === 'outstanding') {
        const allS = await apiFetch<{ sales: SaleRow[] }>('/api/sales');
        salesList = allS.sales.filter((x) => x.pending_amount > 0 && x.payment_status !== 'CANCELLED');
      }
      setSales(salesList);
      setFarmers(fRes.farmers);
      setPayments(payRes.payments);
      setSalesReturns(srRes.returns);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load data');
    }
  };

  useEffect(() => {
    loadAll();
    setInvoiceLang(lang);
  }, [mode, subView, lang]);

  useEffect(() => {
    if (!invoiceDetail) {
      setPaymentQr('');
      setPaymentQrError('');
      document.body.classList.remove('printing-invoice');
      document.body.classList.remove('thermal-invoice');
      return;
    }

    document.body.classList.add('printing-invoice');
    document.body.classList.toggle('thermal-invoice', invoiceFormat === 'THERMAL');
    const upiId = String(invoiceDetail.nursery.upi_id ?? '').trim();
    const amountDue = Math.max(0, Number(invoiceDetail.sale.pending_amount ?? 0));
    if (!upiId || amountDue <= 0) {
      setPaymentQr('');
      setPaymentQrError('');
      return () => {
        document.body.classList.remove('printing-invoice');
        document.body.classList.remove('thermal-invoice');
      };
    }

    const paymentUri = new URLSearchParams({
      pa: upiId,
      pn: String(invoiceDetail.nursery.upi_payee_name || invoiceDetail.nursery.nursery_name || 'Nursery'),
      am: amountDue.toFixed(2),
      cu: String(invoiceDetail.nursery.currency || 'INR'),
      tn: `Invoice ${String(invoiceDetail.sale.invoice_number)}`,
    });
    QRCode.toDataURL(`upi://pay?${paymentUri.toString()}`, { errorCorrectionLevel: 'M', margin: 1, width: 192 })
      .then((dataUrl) => {
        setPaymentQr(dataUrl);
        setPaymentQrError('');
      })
      .catch((error: unknown) => {
        console.error('[invoice] Payment QR generation failed:', error);
        setPaymentQr('');
        setPaymentQrError(error instanceof Error ? error.message : 'Payment QR could not be generated.');
      });

    return () => {
      document.body.classList.remove('printing-invoice');
      document.body.classList.remove('thermal-invoice');
    };
  }, [invoiceDetail, invoiceFormat]);

  // Auto-lookup farmer when 10 digits entered
  useEffect(() => {
    const clean = farmerMobile.replace(/\D/g, '');
    if (clean.length >= 10) {
      apiFetch<{
        farmer: Farmer | null;
        summary?: { invoice_count: number; total_amount: number; outstanding: number };
      }>(`/api/farmers/lookup?mobile=${encodeURIComponent(clean)}`)
        .then((res) => {
          setFoundFarmer(res.farmer);
          setFoundFarmerSummary(res.summary ?? null);
          setLookupDone(true);
        })
        .catch(() => {
          setFoundFarmer(null);
          setLookupDone(true);
        });
    } else {
      setFoundFarmer(null);
      setFoundFarmerSummary(null);
      setLookupDone(false);
    }
  }, [farmerMobile]);

  // Billing Totals
  const lineTotals = lines.map((ln) => {
    const taxable = Math.max(0, ln.quantity * ln.selling_price - ln.discount);
    const taxAmt = (taxable * ln.tax_percent) / 100;
    return taxable + taxAmt;
  });
  const billSubtotal = lineTotals.reduce((a, b) => a + b, 0);
  const billTotal = Math.max(0, Number((billSubtotal - globalDiscount).toFixed(2)));

  useEffect(() => {
    if (paymentOption === 'PAID') setPaidAmount(billTotal);
    else if (paymentOption === 'PENDING') setPaidAmount(0);
  }, [paymentOption, billTotal]);

  const getAvailableForLine = (ln: BillLineDraft): number => {
    if (!ln.product_id) return 0;
    const product = products.find((item) => item.id === ln.product_id);
    const factor = getUnitConversionFactor(unitConversions, ln.unit || product?.unit || '', product?.unit || '');
    if (factor === null) return 0;
    if (ln.inventory_batch_id > 0) {
      return (batches.find((b) => b.id === ln.inventory_batch_id)?.available_qty ?? 0) / factor;
    }
    return batches
      .filter((b) => b.product_id === ln.product_id && (!ln.source || b.source === ln.source))
      .reduce((acc, b) => acc + b.available_qty, 0) / factor;
  };

  const handleSubmitInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanMobile = farmerMobile.replace(/\D/g, '');
    if (cleanMobile.length < 10) {
      notify('error', lang === 'mr' ? 'कृपया १० अंकी मोबाईल नंबर टाका.' : 'Please enter a valid 10-digit farmer mobile number.');
      return;
    }
    if (!foundFarmer && !newFarmer.name.trim()) {
      notify('error', lang === 'mr' ? 'नवीन शेतकऱ्याचे नाव आवश्यक आहे.' : 'Please enter the new farmer name.');
      return;
    }
    for (const ln of lines) {
      if (!ln.product_id || ln.quantity <= 0) {
        notify('error', lang === 'mr' ? 'सर्व रांगांमध्ये उत्पादन आणि संख्या भरा.' : 'Select product and valid quantity for all lines.');
        return;
      }
      const avail = getAvailableForLine(ln);
      if (ln.quantity > avail) {
        notify('error', lang === 'mr' ? 'निवडलेल्या स्रोतामध्ये पुरेसा साठा नाही.' : `Quantity exceeds available stock (${avail}).`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ sale: { id: number; invoice_number: string } }>('/api/sales', {
        method: 'POST',
        body: JSON.stringify({
          invoice_date: invoiceDate,
          vehicle_number: vehicleNumber.trim(),
          farmer: foundFarmer
            ? { mobile: foundFarmer.mobile, name: foundFarmer.name }
            : { mobile: cleanMobile, ...newFarmer },
          items: lines,
          discount_amount: globalDiscount,
          paid_amount: paymentOption === 'PAID' ? billTotal : paymentOption === 'PENDING' ? 0 : paidAmount,
          payment_mode: paymentMode,
          transaction_reference: txRef,
          notes: billNotes,
          crops: enableHarvest ? cropDrafts.filter((c) => c.crop_name && c.expected_harvest_date) : [],
        }),
      });
      notify('success', `${lang === 'mr' ? 'बिल तयार झाले:' : 'Invoice created:'} ${res.sale.invoice_number}`);
      await openInvoice(res.sale.id);
      // Reset billing form
      setFarmerMobile('');
      setVehicleNumber('');
      setFoundFarmer(null);
      setNewFarmer({ name: '', alternate_mobile: '', village: '', taluka: '', district: '', state: 'Maharashtra', full_address: '', notes: '' });
      setLines([{ product_id: 0, unit: '', source: '', inventory_batch_id: 0, quantity: 1, selling_price: 0, discount: 0, tax_percent: 0 }]);
      setGlobalDiscount(0);
      setEnableHarvest(false);
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Invoice creation failed');
    } finally {
      setSubmitting(false);
    }
  };

  const openInvoice = async (id: number) => {
    try {
      const res = await apiFetch<{
        sale: Record<string, unknown>;
        items: Array<Record<string, unknown>>;
        payments: Array<Record<string, unknown>>;
        crops: Array<Record<string, unknown>>;
        nursery: Record<string, unknown>;
      }>(`/api/sales/${id}`);
      setInvoiceDetail(res);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load invoice');
    }
  };

  const downloadInvoicePdf = async () => {
    if (!invoiceDetail || downloadingInvoiceRef.current) return;
    downloadingInvoiceRef.current = true;
    setDownloadingInvoice(true);
    let invoiceElement: HTMLElement | null = null;
    let exportId: string | null = null;
    let objectUrl: string | null = null;
    let downloadLink: HTMLAnchorElement | null = null;
    let downloadStarted = false;
    try {
      const { default: html2pdf } = await import('html2pdf.js');
      invoiceElement = document.getElementById('invoice-pdf-content');
      if (!invoiceElement) throw new Error('Invoice content is not ready to export.');
      const currentExportId = `invoice-pdf-${++invoicePdfExportIdRef.current}`;
      exportId = currentExportId;
      invoiceElement.dataset.invoicePdfExportId = currentExportId;
      const filename = `${String(invoiceDetail.sale.invoice_number).replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      const blob = await html2pdf()
        .set({
          margin: invoiceFormat === 'THERMAL' ? [4, 4, 4, 4] : [10, 10, 10, 10],
          filename,
          image: { type: 'jpeg', quality: 0.96 },
          html2canvas: {
            scale: 2,
            useCORS: true,
            backgroundColor: '#ffffff',
            onclone: (clonedDocument: Document) => prepareInvoicePdfClone(clonedDocument, currentExportId),
          },
          jsPDF: { unit: 'mm', format: invoiceFormat === 'THERMAL' ? [80, 297] : 'a4', orientation: 'portrait' },
        })
        .from(invoiceElement)
        .outputPdf('blob');
      objectUrl = URL.createObjectURL(blob);
      downloadLink = document.createElement('a');
      downloadLink.href = objectUrl;
      downloadLink.download = filename;
      document.body.appendChild(downloadLink);
      downloadLink.click();
      downloadStarted = true;
      notify('success', lang === 'mr' ? 'इनव्हॉइस PDF डाउनलोड झाले.' : 'Invoice PDF downloaded.');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Invoice PDF could not be downloaded.');
    } finally {
      try {
        if (exportId) removeInvoicePdfOverlay(exportId);
        if (invoiceElement?.dataset.invoicePdfExportId === exportId) {
          delete invoiceElement.dataset.invoicePdfExportId;
        }
        downloadLink?.remove();
        if (objectUrl) {
          if (downloadStarted) {
            const urlToRevoke = objectUrl;
            window.setTimeout(() => URL.revokeObjectURL(urlToRevoke), 60_000);
          } else {
            URL.revokeObjectURL(objectUrl);
          }
        }
      } finally {
        downloadingInvoiceRef.current = false;
        setDownloadingInvoice(false);
      }
    }
  };

  const handleCollectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectSale) return;
    const attempt = salePaymentAttempts[collectSale.id] ?? {
      key: createIdempotencyKey(),
      form: collectForm,
    };
    setSalePaymentAttempts((current) => ({ ...current, [collectSale.id]: attempt }));
    setSubmitting(true);
    try {
      const res = await apiFetch<{ payment_code: string }>(`/api/sales/${collectSale.id}/payments`, {
        method: 'POST',
        body: JSON.stringify({ ...attempt.form, idempotency_key: attempt.key }),
      });
      notify('success', `${lang === 'mr' ? 'पेमेंट जमा:' : 'Payment recorded:'} ${res.payment_code}`);
      setSalePaymentAttempts((current) => {
        const next = { ...current };
        delete next[collectSale.id];
        return next;
      });
      setCollectSale(null);
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Payment failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelSale = async () => {
    if (!cancelSaleTarget) return;
    try {
      await apiFetch(`/api/sales/${cancelSaleTarget.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Cancelled by nursery owner' }),
      });
      notify('success', `${lang === 'mr' ? 'बिल रद्द केले आणि साठा परत जमा झाला:' : 'Invoice cancelled & stock reversed:'} ${cancelSaleTarget.invoice_number}`);
      setCancelSaleTarget(null);
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Cancellation failed');
    }
  };

  const handleSelectSrSale = async (saleId: number) => {
    setSrForm({ ...srForm, sale_id: saleId, product_id: 0, inventory_batch_id: 0 });
    if (!saleId) {
      setSrSaleItems([]);
      return;
    }
    const res = await apiFetch<{ items: Array<Record<string, unknown>> }>(`/api/sales/${saleId}`);
    setSrSaleItems(res.items);
  };

  const handleSubmitSalesReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ return_number: string }>('/api/sales-returns', {
        method: 'POST',
        body: JSON.stringify(srForm),
      });
      notify('success', `${lang === 'mr' ? 'विक्री परतावा नोंदवला:' : 'Sales return saved:'} ${res.return_number}`);
      setSrForm({ sale_id: 0, product_id: 0, inventory_batch_id: 0, quantity: 1, accepted_qty: 1, damaged_qty: 0, refund_amount: 0, return_date: todayISO(), reason: '', notes: '' });
      loadAll();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Sales return failed');
    }
  };

  const openFarmerProfile = async (id: number) => {
    try {
      const res = await apiFetch<{
        farmer: Farmer;
        invoices: SaleRow[];
        payments: Array<Record<string, unknown>>;
        purchasedProducts: Array<Record<string, unknown>>;
        crops: Array<Record<string, unknown>>;
        followUps: Array<Record<string, unknown>>;
      }>(`/api/farmers/${id}`);
      setFarmerProfile(res);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load farmer profile');
    }
  };

  const tabs: Array<[string, string]> =
    mode === 'farmers'
      ? [
          ['farmers', tr('navFarmerRecords', lang)],
          ['farmer_ledger', tr('navFarmerLedger', lang)],
        ]
      : [
          ['new_invoice', tr('navNewInvoice', lang)],
          ['all_invoices', tr('navAllInvoices', lang)],
          ['payments', tr('navPayments', lang)],
          ['outstanding', tr('navOutstanding', lang)],
          ['sales_returns', tr('navSalesReturns', lang)],
        ];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            {mode === 'farmers' ? tr('navFarmers', lang) : tr('navSalesBilling', lang)}
          </h1>
          <p className="text-xs text-slate-500">
            {mode === 'farmers'
              ? lang === 'mr'
                ? 'बिलिंग दरम्यान आपोआप तयार होणारे शेतकरी प्रोफाइल, खरेदी इतिहास आणि खातेवही.'
                : 'Farmer profiles automatically created at billing, complete with ledgers and harvest history.'
              : lang === 'mr'
                ? 'मोबाईल नंबरवरून शेतकरी ओळख, खरेदी vs उत्पादित स्रोत निवड आणि मराठी/इंग्रजी बिल.'
                : 'Instant farmer lookup by mobile, strict Purchased vs Nursery Produced stock deduction, and bilingual invoices.'}
          </p>
        </div>
        {mode === 'sales' && subView !== 'new_invoice' && (
          <button
            type="button"
            onClick={() => onSubViewChange('new_invoice')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3.5 py-2 text-xs font-semibold text-white min-h-[40px]"
          >
            <Plus className="w-4 h-4" />
            <span>{tr('navNewInvoice', lang)}</span>
          </button>
        )}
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

      {/* NEW INVOICE FORM */}
      {mode === 'sales' && subView === 'new_invoice' && (
        <form onSubmit={handleSubmitInvoice} className="space-y-5">
          {/* Section A: Customer Details (Lookup or Inline New Farmer) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 border-b border-slate-100 pb-2">
              {lang === 'mr' ? 'विभाग अ: शेतकरी / ग्राहक तपशील' : 'Section A: Farmer / Customer Details'}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {tr('mobile', lang)} * <span className="text-slate-400">(10 digits)</span>
                </label>
                <input
                  type="tel"
                  required
                  value={farmerMobile}
                  onChange={(e) => setFarmerMobile(e.target.value)}
                  placeholder="9876543210"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-mono focus:border-green-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{tr('invoiceDate', lang)} *</label>
                <input
                  type="date"
                  required
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {lang === 'mr' ? 'वाहन क्रमांक' : 'Vehicle Number'}
                </label>
                <input
                  type="text"
                  maxLength={64}
                  value={vehicleNumber}
                  onChange={(e) => setVehicleNumber(e.target.value)}
                  placeholder="e.g. MH 12 AB 1234"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                />
              </div>
              <div className="flex items-end">
                {foundFarmer ? (
                  <div className="w-full rounded-lg bg-green-50 border border-green-200 px-3 py-2 text-xs text-green-900 flex items-center justify-between">
                    <div>
                      <div className="font-bold flex items-center gap-1">
                        <UserCheck className="w-3.5 h-3.5 text-green-700" />
                        <span>{foundFarmer.name}</span>
                      </div>
                      <div className="text-green-800">
                        {foundFarmer.village || '—'} · {foundFarmerSummary?.invoice_count ?? 0} bills · Due:{' '}
                        <strong className="font-mono">{formatINR(foundFarmerSummary?.outstanding)}</strong>
                      </div>
                    </div>
                  </div>
                ) : lookupDone ? (
                  <div className="w-full rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-700">
                    {lang === 'mr'
                      ? 'नवीन शेतकरी — खालील तपशील भरा (बिलासोबत आपोआप जतन होईल).'
                      : 'New farmer number — enter details below (saves automatically with invoice).'}
                  </div>
                ) : (
                  <div className="text-xs text-slate-400 py-2">
                    {lang === 'mr' ? 'शेतकरी तपासण्यासाठी १० अंकी नंबर टाका.' : 'Enter 10-digit mobile to load saved farmer.'}
                  </div>
                )}
              </div>
            </div>

            {!foundFarmer && lookupDone && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'शेतकऱ्याचे नाव *' : 'Farmer Name *'}</label>
                  <input
                    type="text"
                    required
                    value={newFarmer.name}
                    onChange={(e) => setNewFarmer({ ...newFarmer, name: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{tr('village', lang)}</label>
                  <input
                    type="text"
                    value={newFarmer.village}
                    onChange={(e) => setNewFarmer({ ...newFarmer, village: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{tr('taluka', lang)}</label>
                  <input
                    type="text"
                    value={newFarmer.taluka}
                    onChange={(e) => setNewFarmer({ ...newFarmer, taluka: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">{tr('district', lang)}</label>
                  <input
                    type="text"
                    value={newFarmer.district}
                    onChange={(e) => setNewFarmer({ ...newFarmer, district: e.target.value })}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Section B: Product & Source Selection */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="text-sm font-bold text-slate-900">
                {lang === 'mr' ? 'विभाग ब: रोपे / वस्तू व स्रोत निवड (खरेदी vs उत्पादित)' : 'Section B: Product, Stock Source & Batch Selection'}
              </h2>
              <button
                type="button"
                onClick={() =>
                  setLines([
                    ...lines,
                    { product_id: 0, unit: '', source: '', inventory_batch_id: 0, quantity: 1, selling_price: 0, discount: 0, tax_percent: 0 },
                  ])
                }
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{lang === 'mr' ? 'वस्तू जोडा' : 'Add Item'}</span>
              </button>
            </div>

            <div className="space-y-3">
              {lines.map((ln, idx) => {
                const prod = products.find((p) => p.id === ln.product_id);
                const isPlant = prod?.product_type === 'READY_PLANTS' || prod?.product_type === 'SEEDLINGS';
                const prodBatches = batches.filter(
                  (b) => b.product_id === ln.product_id && (!ln.source || b.source === ln.source) && b.available_qty > 0
                );
                const avail = getAvailableForLine(ln);
                const selectedBatch = batches.find((b) => b.id === ln.inventory_batch_id) ?? prodBatches[0];
                const lineTotal = lineTotals[idx];

                return (
                  <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50/50 p-4 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3 items-end">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-700 mb-1">{tr('product', lang)} *</label>
                        <select
                          required
                          value={ln.product_id}
                          onChange={(e) => {
                            const pid = Number(e.target.value);
                            const p = products.find((x) => x.id === pid);
                            const copy = [...lines];
                            const autoSource =
                              p && (p.product_type === 'READY_PLANTS' || p.product_type === 'SEEDLINGS')
                                ? p.produced_available > 0
                                  ? 'NURSERY_PRODUCED'
                                  : 'PURCHASED'
                                : '';
                            copy[idx] = {
                              ...ln,
                              product_id: pid,
                              unit: p?.unit ?? '',
                              source: autoSource,
                              inventory_batch_id: 0,
                              selling_price: p?.default_selling_rate ?? 0,
                            };
                            setLines(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        >
                          <option value={0}>-- {lang === 'mr' ? 'उत्पादन निवडा' : 'Select Product'} --</option>
                          {products
                            .filter((p) => p.total_available > 0)
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {lang === 'mr' && p.name_mr ? p.name_mr : p.name} ({getProductTypeLabel(p.product_type, lang)}) · Avail: {p.total_available}
                              </option>
                            ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {lang === 'mr' ? 'विक्री एकक' : 'Sale Unit'}
                        </label>
                        <select
                          disabled={!prod}
                          value={ln.unit || prod?.unit || ''}
                          onChange={(e) => {
                            if (!prod) return;
                            const unit = e.target.value;
                            const factor = getUnitConversionFactor(unitConversions, unit, prod.unit);
                            if (factor === null) {
                              notify('error', `No conversion is configured from ${unit} to ${prod.unit}.`);
                              return;
                            }
                            const selectedBatch = batches.find((batch) => batch.id === ln.inventory_batch_id);
                            const basePrice = selectedBatch?.selling_price || prod.default_selling_rate;
                            const copy = [...lines];
                            copy[idx] = { ...ln, unit, selling_price: Number((basePrice * factor).toFixed(2)) };
                            setLines(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white disabled:bg-slate-100"
                        >
                          {getUnitOptions(unitConversions, prod?.unit || '').map((option) => (
                            <option key={option.code} value={option.code}>{option.label}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {tr('source', lang)} {isPlant ? '*' : ''}
                        </label>
                        <select
                          required={isPlant}
                          value={ln.source}
                          onChange={(e) => {
                            const copy = [...lines];
                            copy[idx] = {
                              ...ln,
                              source: e.target.value as '' | 'PURCHASED' | 'NURSERY_PRODUCED',
                              inventory_batch_id: 0,
                            };
                            setLines(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        >
                          {!isPlant && <option value="">Any / FIFO</option>}
                          {prod && prod.purchased_available > 0 && (
                            <option value="PURCHASED">
                              {tr('PURCHASED', lang)} ({prod.purchased_available})
                            </option>
                          )}
                          {prod && prod.produced_available > 0 && (
                            <option value="NURSERY_PRODUCED">
                              {tr('NURSERY_PRODUCED', lang)} ({prod.produced_available})
                            </option>
                          )}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">{tr('batch', lang)}</label>
                        <select
                          value={ln.inventory_batch_id}
                          onChange={(e) => {
                            const bid = Number(e.target.value);
                            const bt = batches.find((x) => x.id === bid);
                            const copy = [...lines];
                            copy[idx] = {
                              ...ln,
                              inventory_batch_id: bid,
                              selling_price: bt && bt.selling_price > 0
                                ? Number((bt.selling_price * (getUnitConversionFactor(unitConversions, ln.unit || prod?.unit || '', prod?.unit || '') ?? 1)).toFixed(2))
                                : ln.selling_price,
                            };
                            setLines(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                        >
                          <option value={0}>FIFO Auto ({avail} {prod?.unit || ''})</option>
                          {prodBatches.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.batch_code} · Avail: {b.available_qty}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {tr('quantity', lang)} * <span className="text-[10px] text-slate-500">(Max {avail})</span>
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.01"
                          max={avail || undefined}
                          required
                          value={ln.quantity || ''}
                          onChange={(e) => {
                            const copy = [...lines];
                            copy[idx] = { ...ln, quantity: Math.max(0, Number(e.target.value)) };
                            setLines(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono bg-white"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">{tr('rate', lang)} (₹) *</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={ln.selling_price || ''}
                          onChange={(e) => {
                            const copy = [...lines];
                            copy[idx] = { ...ln, selling_price: Math.max(0, Number(e.target.value)) };
                            setLines(copy);
                          }}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono bg-white"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 text-xs">
                      <div className="text-slate-500">
                        {selectedBatch && (
                          <span>
                            {lang === 'mr' ? 'अंतर्गत खरेदी/उत्पादन किंमत (फक्त मालकासाठी):' : 'Internal Cost (Hidden on Bill):'}{' '}
                            <strong className="font-mono text-slate-700">{formatINR(selectedBatch.unit_cost)}</strong>/{prod?.unit}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <label className="flex items-center gap-1">
                          <span className="text-slate-600">{tr('discount', lang)} ₹</span>
                          <input
                            type="number"
                            min="0"
                            max={ln.quantity * ln.selling_price}
                            value={ln.discount || ''}
                            onChange={(e) => {
                              const copy = [...lines];
                              copy[idx] = { ...ln, discount: Math.max(0, Number(e.target.value)) };
                              setLines(copy);
                            }}
                            className="w-20 rounded border border-slate-300 px-2 py-1 font-mono bg-white"
                          />
                        </label>
                        <span className="font-bold font-mono text-sm text-slate-900">{formatINR(lineTotal)}</span>
                        {lines.length > 1 && (
                          <button type="button" onClick={() => setLines(lines.filter((_, i) => i !== idx))} className="text-red-600 p-1">
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section C: Optional Crop & Harvest Tracking */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={enableHarvest}
                onChange={(e) => setEnableHarvest(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-green-700"
              />
              <span className="text-sm font-bold text-slate-900">
                {lang === 'mr'
                  ? 'विभाग क: पीक व काढणी पाठपुरावा जोडा (ऐच्छिक — पुन्हा विक्रीसाठी स्मरणपत्र)'
                  : 'Section C: Crop & Harvest Tracking (Optional — Generates Automatic Follow-up Reminder)'}
              </span>
            </label>

            {enableHarvest && (
              <div className="space-y-3 pt-2 border-t border-slate-100">
                {cropDrafts.map((cr, idx) => (
                  <div key={idx} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 bg-slate-50 rounded-lg p-3 border border-slate-200">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'पिकाचे नाव *' : 'Crop Name *'}</label>
                      <input type="text" required value={cr.crop_name} onChange={(e) => { const cp = [...cropDrafts]; cp[idx].crop_name = e.target.value; setCropDrafts(cp); }} placeholder="Tomato" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">{tr('variety', lang)}</label>
                      <input type="text" value={cr.variety} onChange={(e) => { const cp = [...cropDrafts]; cp[idx].variety = e.target.value; setCropDrafts(cp); }} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'लागवड तारीख' : 'Planting Date'}</label>
                      <input type="date" value={cr.planting_date} onChange={(e) => { const cp = [...cropDrafts]; cp[idx].planting_date = e.target.value; setCropDrafts(cp); }} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'अपेक्षित काढणी तारीख *' : 'Expected Harvest Date *'}</label>
                      <input type="date" required value={cr.expected_harvest_date} onChange={(e) => { const cp = [...cropDrafts]; cp[idx].expected_harvest_date = e.target.value; setCropDrafts(cp); }} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'शेत ठिकाण' : 'Field Location'}</label>
                      <input type="text" value={cr.field_location} onChange={(e) => { const cp = [...cropDrafts]; cp[idx].field_location = e.target.value; setCropDrafts(cp); }} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white" />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'स्मरणपत्र तारीख (स्वयंचलित किंवा निवडा)' : 'Reminder Date (Auto or Custom)'}</label>
                      <input type="date" value={cr.reminder_date} onChange={(e) => { const cp = [...cropDrafts]; cp[idx].reminder_date = e.target.value; setCropDrafts(cp); }} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white" />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Section D: Payment & Submit */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-1 lg:grid-cols-2 gap-5 items-end">
            <div className="space-y-3">
              <h2 className="text-sm font-bold text-slate-900">{lang === 'mr' ? 'विभाग ड: पेमेंट तपशील' : 'Section D: Payment Details'}</h2>
              <div className="flex flex-wrap gap-2">
                {(['PAID', 'PARTIAL', 'PENDING'] as const).map((opt) => (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setPaymentOption(opt)}
                    className={`px-3 py-2 rounded-lg text-xs font-semibold border ${
                      paymentOption === opt ? 'bg-green-700 text-white border-green-700' : 'bg-white text-slate-700 border-slate-300'
                    }`}
                  >
                    {opt === 'PAID'
                      ? lang === 'mr'
                        ? 'पूर्ण जमा'
                        : 'Fully Paid'
                      : opt === 'PARTIAL'
                        ? lang === 'mr'
                          ? 'अंशतः जमा'
                          : 'Partially Paid'
                        : lang === 'mr'
                          ? 'उधारी / बाकी'
                          : 'Credit / Pending'}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">{tr('paidAmount', lang)} (₹)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    max={billTotal}
                    disabled={paymentOption !== 'PARTIAL'}
                    value={paidAmount}
                    onChange={(e) => setPaidAmount(Math.max(0, Number(e.target.value)))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">{tr('paymentMode', lang)}</label>
                  <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Cheque">Cheque</option>
                    <option value="Other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Reference</label>
                  <input type="text" value={txRef} onChange={(e) => setTxRef(e.target.value)} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                </div>
              </div>
            </div>

            <div className="space-y-3 border-t lg:border-t-0 lg:border-l border-slate-200 pt-4 lg:pt-0 lg:pl-5">
              <div className="flex justify-between text-xs text-slate-600">
                <span>{lang === 'mr' ? 'अतिरिक्त सवलत (₹)' : 'Bill Discount (₹)'}</span>
                <input
                  type="number"
                  min="0"
                  max={billSubtotal}
                  value={globalDiscount || ''}
                  onChange={(e) => setGlobalDiscount(Math.max(0, Number(e.target.value)))}
                  className="w-24 rounded border border-slate-300 px-2 py-1 text-right font-mono"
                />
              </div>
              <div className="flex justify-between text-lg font-bold text-slate-900">
                <span>{tr('total', lang)}</span>
                <span className="font-mono tabular-nums">{formatINR(billTotal)}</span>
              </div>
              <div className="flex justify-between text-xs text-amber-700 font-medium">
                <span>{tr('balanceDue', lang)}</span>
                <span className="font-mono tabular-nums">{formatINR(Math.max(0, billTotal - paidAmount))}</span>
              </div>
              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-lg bg-green-700 py-3 px-4 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-50 min-h-[46px]"
              >
                {submitting
                  ? tr('loading', lang)
                  : lang === 'mr'
                    ? 'बिल निश्चित करा व साठा वजा करा'
                    : 'Confirm Invoice & Deduct Stock'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* ALL INVOICES & OUTSTANDING */}
      {mode === 'sales' && (subView === 'all_invoices' || subView === 'outstanding') && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && loadAll()}
                placeholder={lang === 'mr' ? 'बिल क्र., शेतकरी नाव किंवा मोबाईल...' : 'Search invoice no., farmer name, mobile...'}
                className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-sm"
              />
            </div>
            <button
              type="button"
              onClick={() =>
                exportToCsv(
                  'invoices.csv',
                  ['Invoice No', 'Date', 'Farmer', 'Mobile', 'Total', 'Paid', 'Pending', 'Status'],
                  sales.map((s) => [s.invoice_number, s.invoice_date, s.farmer_name, s.farmer_mobile, s.total_amount, s.paid_amount, s.pending_amount, s.payment_status])
                )
              }
              className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium"
            >
              {tr('exportCsv', lang)}
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">{tr('invoiceNo', lang)}</th>
                    <th className="py-2.5 px-3">{tr('date', lang)}</th>
                    <th className="py-2.5 px-3">{lang === 'mr' ? 'शेतकरी' : 'Farmer'}</th>
                    <th className="py-2.5 px-3 text-right">{tr('total', lang)}</th>
                    <th className="py-2.5 px-3 text-right">{tr('paid', lang)}</th>
                    <th className="py-2.5 px-3 text-right">{tr('pending', lang)}</th>
                    <th className="py-2.5 px-3">{tr('status', lang)}</th>
                    <th className="py-2.5 px-3 text-right">{tr('actions', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sales.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        {tr('noData', lang)}
                      </td>
                    </tr>
                  ) : (
                    sales.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono text-xs font-semibold">{s.invoice_number}</td>
                        <td className="py-2.5 px-3 font-mono text-xs">{formatDate(s.invoice_date)}</td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">{s.farmer_name}</div>
                          <div className="text-xs text-slate-500 font-mono">
                            {s.farmer_mobile} {s.farmer_village ? `· ${s.farmer_village}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold">{formatINR(s.total_amount)}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-green-700">{formatINR(s.paid_amount)}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-amber-700 font-semibold">{formatINR(s.pending_amount)}</td>
                        <td className="py-2.5 px-3 text-xs">{getStatusLabel(s.payment_status, lang)}</td>
                        <td className="py-2.5 px-3 text-right space-x-2 whitespace-nowrap">
                          <button type="button" onClick={() => openInvoice(s.id)} className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-green-700">
                            <Eye className="w-3.5 h-3.5" />
                            <span>{tr('view', lang)}</span>
                          </button>
                          {s.pending_amount > 0 && s.payment_status !== 'CANCELLED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setCollectSale(s);
                                setCollectForm(salePaymentAttempts[s.id]?.form ?? {
                                  amount: s.pending_amount,
                                  payment_date: todayISO(),
                                  payment_mode: 'Cash',
                                  reference_no: '',
                                  notes: '',
                                });
                              }}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-green-700 hover:underline"
                            >
                              <CreditCard className="w-3.5 h-3.5" />
                              <span>{lang === 'mr' ? 'वसुली' : 'Collect'}</span>
                            </button>
                          )}
                          {s.payment_status !== 'CANCELLED' && (
                            <button type="button" onClick={() => setCancelSaleTarget(s)} className="inline-flex items-center gap-1 text-xs text-red-600 hover:underline">
                              <Ban className="w-3.5 h-3.5" />
                              <span>{tr('cancel', lang)}</span>
                            </button>
                          )}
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

      {/* PAYMENTS LIST */}
      {mode === 'sales' && subView === 'payments' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
              <tr>
                <th className="py-2.5 px-3">Payment ID</th>
                <th className="py-2.5 px-3">{tr('date', lang)}</th>
                <th className="py-2.5 px-3">Invoice</th>
                <th className="py-2.5 px-3">Farmer</th>
                <th className="py-2.5 px-3">Mode</th>
                <th className="py-2.5 px-3 text-right">{tr('amount', lang)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {payments.map((p) => (
                <tr key={String(p.id)}>
                  <td className="py-2.5 px-3 font-mono text-xs">{String(p.payment_code)}</td>
                  <td className="py-2.5 px-3 font-mono text-xs">{formatDate(String(p.payment_date))}</td>
                  <td className="py-2.5 px-3 font-mono text-xs">{String(p.invoice_number)}</td>
                  <td className="py-2.5 px-3">{String(p.farmer_name)}</td>
                  <td className="py-2.5 px-3 text-xs">{String(p.payment_mode)}</td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-green-700">{formatINR(Number(p.amount))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* SALES RETURNS */}
      {mode === 'sales' && subView === 'sales_returns' && (
        <div className="space-y-5">
          <form onSubmit={handleSubmitSalesReturn} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h2 className="text-sm font-bold text-slate-900">
              {lang === 'mr' ? 'विक्री परतावा व गुणवत्ता तपासणी' : 'Sales Return with Quality Inspection'}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'मूळ बिल *' : 'Original Invoice *'}</label>
                <select required value={srForm.sale_id} onChange={(e) => handleSelectSrSale(Number(e.target.value))} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                  <option value={0}>-- Select Invoice --</option>
                  {sales.filter((s) => s.payment_status !== 'CANCELLED').map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.invoice_number} · {s.farmer_name} ({formatDate(s.invoice_date)})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'बिलातील वस्तू *' : 'Invoice Item *'}</label>
                <select
                  required
                  value={srForm.inventory_batch_id}
                  onChange={(e) => {
                    const bid = Number(e.target.value);
                    const it = srSaleItems.find((x) => Number(x.inventory_batch_id) === bid);
                    setSrForm({ ...srForm, inventory_batch_id: bid, product_id: Number(it?.product_id ?? 0) });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value={0}>-- Select Item --</option>
                  {srSaleItems.map((it) => (
                    <option key={String(it.id)} value={Number(it.inventory_batch_id)}>
                      {String(it.product_name)} ({String(it.batch_code)}) · Sold: {String(it.quantity)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'परत आलेली एकूण संख्या *' : 'Total Returned Qty *'}</label>
                <input
                  type="number"
                  min="1"
                  required
                  value={srForm.quantity}
                  onChange={(e) => {
                    const q = Math.max(0, Number(e.target.value));
                    setSrForm({ ...srForm, quantity: q, accepted_qty: q, damaged_qty: 0 });
                  }}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-green-800 mb-1">{lang === 'mr' ? 'चांगली रोपे (साठ्यात परत)' : 'Healthy Accepted (Re-enter Stock)'}</label>
                <input
                  type="number"
                  min="0"
                  max={srForm.quantity}
                  value={srForm.accepted_qty}
                  onChange={(e) => {
                    const a = Math.max(0, Number(e.target.value));
                    setSrForm({ ...srForm, accepted_qty: a, damaged_qty: Math.max(0, srForm.quantity - a) });
                  }}
                  className="w-full rounded-lg border border-green-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-red-700 mb-1">{lang === 'mr' ? 'खराब रोपे (वेगळी नोंद)' : 'Damaged Qty (Not Saleable)'}</label>
                <input
                  type="number"
                  min="0"
                  max={srForm.quantity}
                  value={srForm.damaged_qty}
                  onChange={(e) => {
                    const d = Math.max(0, Number(e.target.value));
                    setSrForm({ ...srForm, damaged_qty: d, accepted_qty: Math.max(0, srForm.quantity - d) });
                  }}
                  className="w-full rounded-lg border border-red-200 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'परतावा रक्कम (₹)' : 'Refund / Credit Note (₹)'}</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={srForm.refund_amount}
                  onChange={(e) => setSrForm({ ...srForm, refund_amount: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1">{lang === 'mr' ? 'परतावा कारण *' : 'Return Reason *'}</label>
                <input type="text" required value={srForm.reason} onChange={(e) => setSrForm({ ...srForm, reason: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
            </div>
            <div className="flex justify-end">
              <button type="submit" className="rounded-lg bg-green-700 px-5 py-2 text-sm font-semibold text-white">{tr('save', lang)}</button>
            </div>
          </form>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="py-2.5 px-3">Return No.</th>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Invoice</th>
                  <th className="py-2.5 px-3">Farmer</th>
                  <th className="py-2.5 px-3">Product</th>
                  <th className="py-2.5 px-3 text-right">Healthy / Damaged</th>
                  <th className="py-2.5 px-3 text-right">Refund</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {salesReturns.map((r) => (
                  <tr key={String(r.id)}>
                    <td className="py-2.5 px-3 font-mono">{String(r.return_number)}</td>
                    <td className="py-2.5 px-3 font-mono">{formatDate(String(r.return_date))}</td>
                    <td className="py-2.5 px-3 font-mono">{String(r.invoice_number)}</td>
                    <td className="py-2.5 px-3">{String(r.farmer_name)}</td>
                    <td className="py-2.5 px-3">{String(r.product_name)}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{String(r.accepted_qty)} / {String(r.damaged_qty)}</td>
                    <td className="py-2.5 px-3 text-right font-mono">{formatINR(Number(r.refund_amount))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* FARMERS DIRECTORY & LEDGER */}
      {mode === 'farmers' && (
        <div className="space-y-3">
          <div className="bg-white border border-slate-200 rounded-xl p-3 flex items-center gap-2">
            <Search className="w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadAll()}
              placeholder={lang === 'mr' ? 'शेतकरी नाव, मोबाईल, गाव शोधा...' : 'Search farmer name, mobile, village...'}
              className="flex-1 text-sm focus:outline-none"
            />
            <button type="button" onClick={loadAll} className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white">
              {tr('search', lang)}
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                  <tr>
                    <th className="py-2.5 px-3">Code</th>
                    <th className="py-2.5 px-3">{lang === 'mr' ? 'शेतकरी' : 'Farmer'}</th>
                    <th className="py-2.5 px-3">{tr('mobile', lang)}</th>
                    <th className="py-2.5 px-3">{tr('village', lang)}</th>
                    <th className="py-2.5 px-3 text-right">Bills</th>
                    <th className="py-2.5 px-3 text-right">{tr('total', lang)}</th>
                    <th className="py-2.5 px-3 text-right">{tr('paid', lang)}</th>
                    <th className="py-2.5 px-3 text-right">{tr('pending', lang)}</th>
                    <th className="py-2.5 px-3 text-right">{tr('actions', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {farmers.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500">
                        {lang === 'mr'
                          ? 'पहिल्या बिलासोबत शेतकरी नोंद आपोआप तयार होते.'
                          : 'Farmers are created automatically when you generate their first invoice.'}
                      </td>
                    </tr>
                  ) : (
                    farmers.map((f) => (
                      <tr key={f.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-mono text-xs">{f.farmer_code}</td>
                        <td className="py-2.5 px-3 font-medium text-slate-900">{f.name}</td>
                        <td className="py-2.5 px-3 font-mono text-xs">
                          <a href={`tel:${f.mobile}`} className="inline-flex items-center gap-1 text-green-700 hover:underline">
                            <Phone className="w-3 h-3" />
                            <span>{f.mobile}</span>
                          </a>
                        </td>
                        <td className="py-2.5 px-3 text-xs text-slate-600">{[f.village, f.taluka, f.district].filter(Boolean).join(', ') || '—'}</td>
                        <td className="py-2.5 px-3 text-right font-mono">{f.invoice_count ?? 0}</td>
                        <td className="py-2.5 px-3 text-right font-mono">{formatINR(f.total_purchases)}</td>
                        <td className="py-2.5 px-3 text-right font-mono text-green-700">{formatINR(f.total_paid)}</td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-amber-700">{formatINR(f.outstanding_balance)}</td>
                        <td className="py-2.5 px-3 text-right">
                          <button type="button" onClick={() => openFarmerProfile(f.id)} className="text-xs font-semibold text-green-700 hover:underline">
                            {tr('navFarmerLedger', lang)}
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

      {/* BILINGUAL PRINTABLE / PDF INVOICE MODAL */}
      {invoiceDetail && (
        <div className="invoice-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="invoice-print w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-xl bg-white border border-slate-200 p-6 shadow-xl print-sheet space-y-5">
            <div className="no-print flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-slate-600">Invoice Language:</span>
                <button
                  type="button"
                  onClick={() => setInvoiceLang('en')}
                  className={`px-2.5 py-1 rounded text-xs font-semibold ${invoiceLang === 'en' ? 'bg-green-700 text-white' : 'bg-slate-100 text-slate-700'}`}
                >
                  English
                </button>
                <button
                  type="button"
                  onClick={() => setInvoiceLang('mr')}
                  className={`px-2.5 py-1 rounded text-xs font-semibold ${invoiceLang === 'mr' ? 'bg-green-700 text-white' : 'bg-slate-100 text-slate-700'}`}
                >
                  मराठी
                </button>
              </div>
              <div className="flex items-center gap-2">
                <div className="no-print inline-flex rounded-lg bg-slate-100 p-1">
                  <button type="button" onClick={() => setInvoiceFormat('A4')} aria-pressed={invoiceFormat === 'A4'} className={`rounded px-2 py-1.5 text-xs font-semibold ${invoiceFormat === 'A4' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>A4</button>
                  <button type="button" onClick={() => setInvoiceFormat('THERMAL')} aria-pressed={invoiceFormat === 'THERMAL'} className={`rounded px-2 py-1.5 text-xs font-semibold ${invoiceFormat === 'THERMAL' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'}`}>Thermal 80mm</button>
                </div>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-3.5 py-2 text-xs font-semibold text-white"
                >
                  <Printer className="w-4 h-4" />
                  <span>{tr('printPdf', invoiceLang)}</span>
                </button>
                <button
                  type="button"
                  disabled={downloadingInvoice || (Number(invoiceDetail.sale.pending_amount) > 0 && Boolean(String(invoiceDetail.nursery.upi_id ?? '').trim()) && !paymentQr && !paymentQrError)}
                  onClick={() => void downloadInvoicePdf()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-xs font-semibold text-green-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span>{downloadingInvoice ? 'Preparing PDF…' : 'Download PDF'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInvoiceDetail(null)}
                  className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700"
                >
                  {tr('close', lang)}
                </button>
              </div>
            </div>

            {/* Clean Printable Invoice Body (Zero internal cost/profit shown!) */}
            <div id="invoice-pdf-content" className={`invoice-document space-y-4 ${invoiceFormat === 'THERMAL' ? 'invoice-thermal' : ''}`}>
              <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-300 pb-4">
                <div className="flex items-start gap-3">
                  {Boolean(invoiceDetail.nursery.logo_url) && (
                    <img
                      src={String(invoiceDetail.nursery.logo_url)}
                      alt={`${String(invoiceDetail.nursery.nursery_name || 'Nursery')} logo`}
                      crossOrigin="anonymous"
                      className="h-16 w-16 shrink-0 rounded-lg object-contain"
                    />
                  )}
                  <div>
                  <h2 className="text-xl font-bold text-slate-900">{String(invoiceDetail.nursery.nursery_name || 'My Nursery')}</h2>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {[invoiceDetail.nursery.address, invoiceDetail.nursery.village, invoiceDetail.nursery.taluka, invoiceDetail.nursery.district, invoiceDetail.nursery.state]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                  {Boolean(invoiceDetail.nursery.mobile) && (
                    <p className="text-xs text-slate-600 font-mono">Mo: {String(invoiceDetail.nursery.mobile)}</p>
                  )}
                  {Boolean(invoiceDetail.nursery.gst_number) && (
                    <p className="text-xs text-slate-600 font-mono">GSTIN: {String(invoiceDetail.nursery.gst_number)}</p>
                  )}
                  </div>
                </div>
                <div className="sm:text-right">
                  <div className="text-sm font-bold text-green-800">{tr('taxInvoice', invoiceLang)}</div>
                  <div className="text-base font-bold font-mono text-slate-900">{String(invoiceDetail.sale.invoice_number)}</div>
                  <div className="text-xs text-slate-600 font-mono">
                    {tr('invoiceDate', invoiceLang)}: {formatDate(String(invoiceDetail.sale.invoice_date))}
                  </div>
                  {Boolean(invoiceDetail.sale.vehicle_number) && (
                    <div className="text-xs text-slate-600 font-mono">
                      {invoiceLang === 'mr' ? 'वाहन क्रमांक' : 'Vehicle No.'}: {String(invoiceDetail.sale.vehicle_number)}
                    </div>
                  )}
                </div>
              </div>

              <div className="bg-slate-50 rounded-lg p-3 border border-slate-200 text-xs">
                <div className="font-semibold text-slate-700 mb-1">{tr('billToFarmer', invoiceLang)}</div>
                <div className="text-sm font-bold text-slate-900">{String(invoiceDetail.sale.farmer_name)}</div>
                <div className="text-slate-600 font-mono">{String(invoiceDetail.sale.farmer_mobile)}</div>
                <div className="text-slate-600">
                  {[invoiceDetail.sale.farmer_village, invoiceDetail.sale.farmer_taluka, invoiceDetail.sale.farmer_district].filter(Boolean).join(', ')}
                </div>
              </div>

              <table className="w-full text-left text-xs border border-slate-200">
                <thead className="bg-slate-100 border-b border-slate-200">
                  <tr>
                    <th className="py-2 px-2.5">#</th>
                    <th className="py-2 px-2.5">{tr('product', invoiceLang)}</th>
                    <th className="thermal-hide py-2 px-2.5">{tr('category', invoiceLang)}</th>
                    <th className="py-2 px-2.5 text-right">{tr('quantity', invoiceLang)}</th>
                    <th className="thermal-hide py-2 px-2.5 text-right">{tr('rate', invoiceLang)}</th>
                    <th className="thermal-hide py-2 px-2.5 text-right">{tr('discount', invoiceLang)}</th>
                    <th className="py-2 px-2.5 text-right">{tr('total', invoiceLang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {invoiceDetail.items.map((it, idx) => (
                    <tr key={String(it.id)}>
                      <td className="py-2 px-2.5 font-mono">{idx + 1}</td>
                      <td className="py-2 px-2.5 font-medium text-slate-900">
                        {invoiceLang === 'mr' && it.product_name_mr ? String(it.product_name_mr) : String(it.product_name)}
                        {it.variety ? ` (${String(it.variety)})` : ''}
                      </td>
                      <td className="thermal-hide py-2 px-2.5 text-slate-600">
                        {invoiceLang === 'mr' && it.category_name_mr ? String(it.category_name_mr) : String(it.category_name)}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono">
                        {formatNumber(Number(it.entered_quantity) || Number(it.quantity))} {String(it.entered_unit || it.unit)}
                      </td>
                      <td className="thermal-hide py-2 px-2.5 text-right font-mono">{formatINR(Number(it.selling_price))}</td>
                      <td className="thermal-hide py-2 px-2.5 text-right font-mono">{formatINR(Number(it.discount))}</td>
                      <td className="py-2 px-2.5 text-right font-mono font-semibold">{formatINR(Number(it.line_total))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="invoice-summary flex flex-col sm:flex-row justify-between gap-4 pt-2">
                <div className="text-xs text-slate-600 space-y-1 max-w-sm">
                  <div className="font-semibold text-slate-800">{tr('termsNotes', invoiceLang)}</div>
                  <p>{String(invoiceDetail.nursery.invoice_terms || '')}</p>
                  <p className="italic">{String(invoiceDetail.nursery.invoice_footer || '')}</p>
                </div>
                <div className="w-full sm:w-64 space-y-1.5 text-xs">
                  <div className="flex justify-between">
                    <span className="text-slate-600">{tr('total', invoiceLang)}</span>
                    <span className="font-mono font-bold text-sm text-slate-900">{formatINR(Number(invoiceDetail.sale.total_amount))}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">{tr('paidAmount', invoiceLang)}</span>
                    <span className="font-mono font-semibold text-green-700">{formatINR(Number(invoiceDetail.sale.paid_amount))}</span>
                  </div>
                  <div className="flex justify-between border-t border-slate-200 pt-1">
                    <span className="font-semibold text-slate-800">{tr('balanceDue', invoiceLang)}</span>
                    <span className="font-mono font-bold text-amber-700">{formatINR(Number(invoiceDetail.sale.pending_amount))}</span>
                  </div>
                  <div className="pt-8 text-right text-slate-500 border-t border-slate-200 mt-6">
                    {tr('authorizedSign', invoiceLang)}
                  </div>
                </div>
                {paymentQr && (
                  <div className="flex items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div>
                      <h3 className="text-sm font-bold text-slate-800">{invoiceLang === 'mr' ? 'UPI द्वारे पैसे द्या' : 'Pay by UPI'}</h3>
                      <p className="mt-1 text-xs text-slate-600">{String(invoiceDetail.nursery.upi_payee_name || invoiceDetail.nursery.nursery_name)}</p>
                      <p className="font-mono text-xs text-slate-600">{String(invoiceDetail.nursery.upi_id)}</p>
                      <p className="mt-1 text-sm font-bold text-green-800">{formatINR(Number(invoiceDetail.sale.pending_amount))} {invoiceLang === 'mr' ? 'बाकी' : 'due'}</p>
                    </div>
                    <img src={paymentQr} alt={`UPI payment QR for ${formatINR(Number(invoiceDetail.sale.pending_amount))}`} className="h-28 w-28 rounded bg-white p-1" />
                  </div>
                )}
                {paymentQrError && <p role="status" className="no-print text-xs text-red-700">Payment QR unavailable: {paymentQrError}</p>}
                {!paymentQr && !paymentQrError && Number(invoiceDetail.sale.pending_amount) > 0 && !String(invoiceDetail.nursery.upi_id ?? '').trim() && (
                  <p className="no-print text-xs text-slate-500">Add a UPI ID under Settings to show a payment QR on invoices.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* COLLECT PAYMENT MODAL */}
      {collectSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCollectPayment} className="w-full max-w-md rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-4">
            <h2 className="text-base font-bold text-slate-900">
              {lang === 'mr' ? 'थकबाकी वसुली' : 'Collect Payment'} ({collectSale.invoice_number})
            </h2>
            <p className="text-xs text-slate-600">
              {collectSale.farmer_name} · {tr('balanceDue', lang)}: <strong className="font-mono">{formatINR(collectSale.pending_amount)}</strong>
            </p>
            {salePaymentAttempts[collectSale.id] && <p className="text-xs text-amber-800">{lang === 'mr' ? 'पेमेंट स्थिती निश्चित करण्यासाठी त्याच विनंतीचा पुन्हा प्रयत्न करा.' : 'Retry the same request to safely confirm the payment status.'}</p>}
            <input
              type="number"
              step="0.01"
              min="0.01"
              max={collectSale.pending_amount}
              required
              disabled={submitting || Boolean(salePaymentAttempts[collectSale.id])}
              value={collectForm.amount}
              onChange={(e) => setCollectForm({ ...collectForm, amount: Number(e.target.value) })}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
            />
            <div className="grid grid-cols-2 gap-3">
              <input type="date" disabled={submitting || Boolean(salePaymentAttempts[collectSale.id])} value={collectForm.payment_date} onChange={(e) => setCollectForm({ ...collectForm, payment_date: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <select disabled={submitting || Boolean(salePaymentAttempts[collectSale.id])} value={collectForm.payment_mode} onChange={(e) => setCollectForm({ ...collectForm, payment_mode: e.target.value })} className="rounded-lg border border-slate-300 px-3 py-2 text-sm bg-white">
                <option value="Cash">Cash</option>
                <option value="UPI">UPI</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Cheque">Cheque</option>
              </select>
            </div>
            <input type="text" maxLength={255} placeholder="Reference / Notes" disabled={submitting || Boolean(salePaymentAttempts[collectSale.id])} value={collectForm.reference_no} onChange={(e) => setCollectForm({ ...collectForm, reference_no: e.target.value })} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <div className="flex justify-end gap-2">
              <button type="button" disabled={submitting} onClick={() => setCollectSale(null)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm disabled:opacity-50">{tr('cancel', lang)}</button>
              <button type="submit" disabled={submitting} className="rounded-lg bg-green-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{submitting ? 'Saving…' : tr('save', lang)}</button>
            </div>
          </form>
        </div>
      )}

      {/* FARMER PROFILE & LEDGER MODAL */}
      {farmerProfile && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-xl bg-white border border-slate-200 p-5 shadow-xl space-y-5">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{farmerProfile.farmer.name}</h2>
                <p className="text-xs text-slate-600 font-mono">
                  {farmerProfile.farmer.farmer_code} · {farmerProfile.farmer.mobile} ·{' '}
                  {[farmerProfile.farmer.village, farmerProfile.farmer.taluka, farmerProfile.farmer.district].filter(Boolean).join(', ')}
                </p>
              </div>
              <button type="button" onClick={() => setFarmerProfile(null)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium">
                {tr('close', lang)}
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 rounded-xl p-3 text-xs">
              <div>
                <div className="text-slate-500">Invoices</div>
                <div className="font-mono font-bold text-slate-900">{farmerProfile.invoices.length}</div>
              </div>
              <div>
                <div className="text-slate-500">Total Purchases</div>
                <div className="font-mono font-bold text-slate-900">
                  {formatINR(farmerProfile.invoices.filter((i) => i.payment_status !== 'CANCELLED').reduce((a, b) => a + b.total_amount, 0))}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{tr('paid', lang)}</div>
                <div className="font-mono font-bold text-green-700">
                  {formatINR(farmerProfile.invoices.filter((i) => i.payment_status !== 'CANCELLED').reduce((a, b) => a + b.paid_amount, 0))}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Outstanding Balance</div>
                <div className="font-mono font-bold text-amber-700">
                  {formatINR(farmerProfile.invoices.filter((i) => i.payment_status !== 'CANCELLED').reduce((a, b) => a + b.pending_amount, 0))}
                </div>
              </div>
            </div>

            <div className="space-y-4 text-xs">
              <div>
                <h3 className="font-bold text-slate-800 mb-2">Invoices</h3>
                <table className="w-full text-left border border-slate-200">
                  <thead className="bg-slate-50">
                    <tr>
                      <th className="py-1.5 px-2">Invoice</th>
                      <th className="py-1.5 px-2">Date</th>
                      <th className="py-1.5 px-2 text-right">Total</th>
                      <th className="py-1.5 px-2 text-right">Paid</th>
                      <th className="py-1.5 px-2 text-right">Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {farmerProfile.invoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="py-1.5 px-2 font-mono">{inv.invoice_number}</td>
                        <td className="py-1.5 px-2 font-mono">{formatDate(inv.invoice_date)}</td>
                        <td className="py-1.5 px-2 text-right font-mono">{formatINR(inv.total_amount)}</td>
                        <td className="py-1.5 px-2 text-right font-mono text-green-700">{formatINR(inv.paid_amount)}</td>
                        <td className="py-1.5 px-2 text-right font-mono text-amber-700">{formatINR(inv.pending_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {farmerProfile.crops.length > 0 && (
                <div>
                  <h3 className="font-bold text-slate-800 mb-2">Crops & Expected Harvests</h3>
                  <table className="w-full text-left border border-slate-200">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="py-1.5 px-2">Crop</th>
                        <th className="py-1.5 px-2">Planting</th>
                        <th className="py-1.5 px-2">Expected Harvest</th>
                        <th className="py-1.5 px-2">Actual Harvest</th>
                        <th className="py-1.5 px-2">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {farmerProfile.crops.map((c) => (
                        <tr key={String(c.id)}>
                          <td className="py-1.5 px-2 font-medium">{String(c.crop_name)}</td>
                          <td className="py-1.5 px-2 font-mono">{formatDate(String(c.planting_date))}</td>
                          <td className="py-1.5 px-2 font-mono">{formatDate(String(c.expected_harvest_date))}</td>
                          <td className="py-1.5 px-2 font-mono">{c.actual_harvest_date ? formatDate(String(c.actual_harvest_date)) : '—'}</td>
                          <td className="py-1.5 px-2">{String(c.status)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={!!cancelSaleTarget}
        title={lang === 'mr' ? 'बिल रद्द करायचे?' : 'Cancel Invoice?'}
        message={
          lang === 'mr'
            ? `बिल ${cancelSaleTarget?.invoice_number} रद्द केल्यास सर्व विकलेली रोपे पुन्हा मूळ बॅचमध्ये जमा होतील आणि ऑडिट नोंद ठेवली जाईल.`
            : `Cancelling invoice ${cancelSaleTarget?.invoice_number} will reverse deducted stock back into its original batches and preserve audit history.`
        }
        confirmLabel={lang === 'mr' ? 'हो, बिल रद्द करा' : 'Yes, Cancel & Reverse'}
        cancelLabel={tr('close', lang)}
        destructive
        onConfirm={handleCancelSale}
        onCancel={() => setCancelSaleTarget(null)}
      />
    </div>
  );
};
