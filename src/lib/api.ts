import {
  cacheApiResponse,
  enqueueOfflineMutation,
  getOfflineCacheScope,
  getCachedApiResponse,
  getOfflineMutationsForUser,
  getOfflineSessionsForUser,
  invalidateCachedResponses,
  nextLocalMutationClock,
  recordServerTime,
  updateOfflineMutation,
  type OfflineCacheScope,
  type OfflineMutation,
} from './offlineStore.ts';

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
  queuedMutationId?: string;
  constructor(message: string, status: number, queuedMutationId?: string) {
    super(message);
    this.status = status;
    this.queuedMutationId = queuedMutationId;
  }
}

function parseSameOriginApiUrl(url: string): URL | null {
  const origin = typeof location === 'undefined' ? 'http://localhost' : location.origin;
  try {
    const parsed = new URL(url, origin);
    return parsed.origin === origin && parsed.pathname.startsWith('/api/') ? parsed : null;
  } catch {
    return null;
  }
}

export function isOfflineWriteSupported(url: string, method: string, body: BodyInit | null | undefined): boolean {
  if (
    typeof body !== 'string' ||
    !['POST', 'PUT'].includes(method)
  ) return false;
  const parsed = parseSameOriginApiUrl(url);
  if (!parsed) return false;
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return false;
  }
  if (!payload || typeof payload !== 'object') return false;

  const pathname = parsed.pathname;
  return (
    (method === 'POST' && /^\/api\/(sales|purchases|products|production\/batches|attendance|labour|stock\/adjustments)$/.test(pathname)) ||
    (method === 'PUT' && (
      /^\/api\/(products|farmers|labour)\/[1-9]\d*$/.test(pathname) ||
      /^\/api\/production\/batches\/[1-9]\d*\/progress$/.test(pathname)
    ))
  );
}

async function queueOfflineWrite(
  url: string,
  method: string,
  body: BodyInit | null | undefined,
  mutationId: string,
  editedAt: number,
  deviceId: string,
  scope: OfflineCacheScope
): Promise<never> {
  try {
    const mutation = await enqueueOfflineMutation({
      method,
      url,
      body: typeof body === 'string' ? body : null,
      mutationId,
      editedAt,
      deviceId,
      scope,
    });
    throw new ApiError(
      'Saved on this device. It will sync automatically when you reconnect.',
      0,
      mutation.mutationId
    );
  } catch (error) {
    if (error instanceof ApiError) throw error;
    console.warn('[offline] Could not queue this change:', error);
    throw new ApiError('This change could not be saved. Reconnect and try again.', 0);
  }
}

export async function apiFetch<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  if (!parseSameOriginApiUrl(url)) {
    throw new ApiError('API requests must target this application.', 0);
  }
  const headers = new Headers(options.headers || {});
  const requestToken = memoryToken;
  const requestScope = getOfflineCacheScope();
  const method = (options.method || 'GET').toUpperCase();
  const body = options.body;
  const mutationId = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)
    ? (headers.get('Idempotency-Key') || createIdempotencyKey())
    : '';
  let editedAt = Date.now();
  let deviceId = mutationId;
  if (mutationId) {
    headers.set('Idempotency-Key', mutationId);
    try {
      const localClock = await nextLocalMutationClock();
      editedAt = localClock.editedAt;
      deviceId = localClock.deviceId;
    } catch (storageError) {
      console.warn('[offline] Could not advance the local edit clock:', storageError);
    }
    headers.set('X-Client-Edited-At', String(editedAt));
    headers.set('X-Client-Device-Id', deviceId);
  }
  if (requestToken) {
    headers.set('Authorization', `Bearer ${requestToken}`);
  }
  if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  let res: Response;
  try {
    res = await fetch(url, { ...options, headers });
  } catch (requestError) {
    if (requestError instanceof Error && requestError.name === 'AbortError') throw requestError;
    if (method === 'GET') {
      try {
        const cached = await getCachedApiResponse<T>(url, requestScope);
        if (cached !== undefined) return cached;
      } catch (storageError) {
        console.warn('[offline] Could not read saved data:', storageError);
      }
      throw new ApiError('This information is not available offline yet. Reconnect and try again.', 0);
    }
    if (isOfflineWriteSupported(url, method, body) && requestToken && requestScope) {
      return queueOfflineWrite(url, method, body, mutationId, editedAt, deviceId, requestScope);
    }
    throw new ApiError('You are offline. This change has not been saved.', 0);
  }
  try {
    await recordServerTime(res.headers.get('X-Server-Time'));
  } catch (storageError) {
    console.warn('[offline] Could not update the local clock:', storageError);
  }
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
    if (res.status >= 500 && isOfflineWriteSupported(url, method, body) && requestToken && requestScope) {
      return queueOfflineWrite(url, method, body, mutationId, editedAt, deviceId, requestScope);
    }
    const errMsg =
      typeof data === 'object' && data && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(errMsg, res.status);
  }
  if (method === 'GET') {
    try {
      await cacheApiResponse(url, data, requestScope);
    } catch (storageError) {
      console.warn('[offline] Could not save a local copy:', storageError);
    }
  }
  return data as T;
}

const activeSyncs = new Map<number, Promise<void>>();

export function synchronizeOfflineMutations(userId: number): Promise<void> {
  const active = activeSyncs.get(userId);
  if (active) return active;

  let synchronization: Promise<void>;
  synchronization = synchronize(userId).finally(() => {
    if (activeSyncs.get(userId) === synchronization) activeSyncs.delete(userId);
  });
  activeSyncs.set(userId, synchronization);
  return synchronization;
}

async function synchronize(userId: number): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const [mutations, sessions] = await Promise.all([
    getOfflineMutationsForUser(userId),
    getOfflineSessionsForUser(userId),
  ]);
  const tokensByNursery = new Map(
    sessions.map((session) => [Number(session.user.nurseryId), session.token])
  );
  const nurseryIds = [...new Set(mutations.map((mutation) => mutation.nurseryId))];

  for (const nurseryId of nurseryIds) {
    const token = tokensByNursery.get(nurseryId);
    if (!token) continue;
    const branchMutations = mutations
      .filter((mutation) =>
        mutation.nurseryId === nurseryId &&
        (mutation.status === 'pending' || mutation.status === 'syncing') &&
        mutation.nextAttemptAt <= Date.now()
      )
      .sort((a, b) => a.createdAt - b.createdAt);

    for (const mutation of branchMutations) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      await syncMutation(mutation, token);
      const current = (await getOfflineMutationsForUser(userId))
        .find((item) => item.mutationId === mutation.mutationId);
      if (!current || current.status === 'pending' || current.status === 'failed') break;
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('my-nursery-sync-complete'));
  }
}

async function syncMutation(mutation: OfflineMutation, token: string): Promise<void> {
  await updateOfflineMutation(mutation.mutationId, {
    status: 'syncing',
    attempts: mutation.attempts + 1,
  });
  try {
    const headers = new Headers({
      Authorization: `Bearer ${token}`,
      'Idempotency-Key': mutation.mutationId,
      'X-Client-Edited-At': String(mutation.editedAt),
      'X-Client-Device-Id': mutation.deviceId,
    });
    if (mutation.body !== null) headers.set('Content-Type', 'application/json');
    const response = await fetch(mutation.url, {
      method: mutation.method,
      headers,
      ...(mutation.body !== null ? { body: mutation.body } : {}),
    });
    if (response.ok) {
      await updateOfflineMutation(mutation.mutationId, {
        status: 'synced',
        lastError: undefined,
      });
      await invalidateCachedResponses(mutation.userId, mutation.nurseryId);
      return;
    }
    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      await scheduleRetry(mutation);
      return;
    }
    await updateOfflineMutation(mutation.mutationId, {
      status: 'failed',
      lastError: `HTTP ${response.status}`,
    });
  } catch {
    await scheduleRetry(mutation);
  }
}

async function scheduleRetry(mutation: OfflineMutation): Promise<void> {
  const attempts = mutation.attempts + 1;
  const delay = Math.min(5 * 60_000, 1_000 * (2 ** Math.min(attempts, 8)));
  const jitter = Math.floor(Math.random() * Math.min(delay / 4, 10_000));
  await updateOfflineMutation(mutation.mutationId, {
    status: 'pending',
    attempts,
    nextAttemptAt: Date.now() + delay + jitter,
  });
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

const DOWNLOAD_URL_REVOKE_DELAY_MS = 60_000;

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  try {
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_REVOKE_DELAY_MS);
  }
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
  downloadBlob(blob, filename);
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
  downloadBlob(blob, filename.replace(/\.xlsx?$/i, '') + '.xlsx');
}
