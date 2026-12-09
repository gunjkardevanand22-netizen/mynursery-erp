// Session token is stored strictly in JS memory (never localStorage/sessionStorage)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null): void {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function createIdempotencyKey(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function apiFetch<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: unknown = {};
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      if (res.ok) {
        throw new ApiError('Unexpected server response. Please retry in a moment.', 502);
      }
      data = { error: text };
    }
  }
  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(errMsg, res.status);
  }
  return data as T;
}

export function formatINR(amount: number | string | null | undefined): string {
  const num = Number(amount ?? 0);
  if (!Number.isFinite(num)) return '₹0.00';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatNumber(val: number | string | null | undefined, decimals = 2): string {
  const num = Number(val ?? 0);
  if (!Number.isFinite(num)) return '0';
  return new Intl.NumberFormat('en-IN', {
    minimumFractionDigits: Number.isInteger(num) ? 0 : 0,
    maximumFractionDigits: decimals,
  }).format(num);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

export function escapeCsvField(value: string | number | null | undefined): string {
  const raw = String(value ?? '');
  const isUnsafeString =
    typeof value === 'string' && (/^[\t\r\n]/.test(value) || /^[\u0000-\u0020\uFEFF]*[=+\-@]/.test(value));
  const safe = isUnsafeString ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) return `"${safe.replace(/"/g, '""')}"`;
  return safe;
}

export function exportToCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>): void {
  const lines = [headers.map(escapeCsvField).join(','), ...rows.map((r) => r.map(escapeCsvField).join(','))];
  const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function exportToExcel(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>,
  sheetName = 'Report'
): Promise<void> {
  const ExcelJS = await import('exceljs');
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'My Nursery ERP';
  const worksheet = workbook.addWorksheet(sheetName.replace(/[\\/?*[\]:]/g, '').slice(0, 31) || 'Report');
  const header = worksheet.addRow(headers);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF166534' } };
  header.alignment = { vertical: 'middle' };
  worksheet.views = [{ state: 'frozen', ySplit: 1 }];
  worksheet.autoFilter = { from: 'A1', to: `${worksheet.getColumn(headers.length).letter}1` };
  worksheet.addRows(rows.map((row) => row.map((value) => {
    if (typeof value !== 'string') return value ?? null;
    return /^[\t\r\n ]*[=+\-@]/.test(value) ? `'${value}` : value;
  })));
  worksheet.columns = headers.map((title, index) => {
    const maxLength = Math.max(
      title.length,
      ...rows.map((row) => String(row[index] ?? '').length)
    );
    return { width: Math.min(Math.max(maxLength + 2, 12), 42) };
  });
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([new Uint8Array(buffer)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename.replace(/\.xlsx?$/i, '') + '.xlsx';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
