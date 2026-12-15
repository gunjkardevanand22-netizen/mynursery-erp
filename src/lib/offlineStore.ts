import type { AuthUser } from '../components/LoginScreen.tsx';

const DATABASE_NAME = 'my-nursery-offline';
const DATABASE_VERSION = 3;
const SESSION_KEY = 'active';
const MAX_SESSION_AGE_MS = 7 * 24 * 60 * 60 * 1000;

interface CachedResponse {
  key: string;
  value: unknown;
  savedAt: number;
}

export interface PersistedOfflineSession {
  key?: string;
  token: string;
  user: AuthUser;
  savedAt: number;
}

export type OfflineMutationStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export interface OfflineMutation {
  key: string;
  mutationId: string;
  userId: number;
  nurseryId: number;
  method: string;
  url: string;
  body: string | null;
  fingerprint: string;
  editedAt: number;
  deviceId: string;
  status: OfflineMutationStatus;
  attempts: number;
  createdAt: number;
  nextAttemptAt: number;
  lastError?: string;
}

export interface OfflineSyncSummary {
  pending: number;
  syncing: number;
  synced: number;
  failed: number;
}

export interface OfflineCacheScope {
  userId: number;
  nurseryId: number;
}

let databasePromise: Promise<IDBDatabase> | null = null;
let activeScope: OfflineCacheScope | null = null;

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Persistent offline storage is unavailable in this browser.'));
  }
  if (databasePromise) return databasePromise;

  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains('responses')) {
        database.createObjectStore('responses', { keyPath: 'key' });
      }
      if (!database.objectStoreNames.contains('sessions')) {
        database.createObjectStore('sessions', { keyPath: 'key' });
      }
      if (!database.objectStoreNames.contains('outbox')) {
        database.createObjectStore('outbox', { keyPath: 'key' });
      }
      if (!database.objectStoreNames.contains('meta')) {
        database.createObjectStore('meta', { keyPath: 'key' });
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        databasePromise = null;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error ?? new Error('Could not open offline storage.'));
    request.onblocked = () => reject(new Error('Offline storage is busy in another application tab.'));
  }).catch((error: unknown) => {
    databasePromise = null;
    throw error;
  });
  return databasePromise!;
}

export function buildOfflineCacheKey(url: string, scope: OfflineCacheScope | null): string | null {
  const parsed = new URL(url, typeof location === 'undefined' ? 'http://localhost' : location.origin);
  if (parsed.pathname === '/api/license/status') {
    return `public:${parsed.pathname}${parsed.search}`;
  }
  if (
    !scope ||
    !Number.isSafeInteger(scope.userId) ||
    scope.userId <= 0 ||
    !Number.isSafeInteger(scope.nurseryId) ||
    scope.nurseryId <= 0 ||
    !parsed.pathname.startsWith('/api/') ||
    /^\/api\/(auth|super-admin|backups|audit-logs)(\/|$)/.test(parsed.pathname) ||
    /\/(payroll|salary|biometric)(\/|$)/.test(parsed.pathname)
  ) {
    return null;
  }
  return `${scope.userId}:${scope.nurseryId}:${parsed.pathname}${parsed.search}`;
}

export function isOfflineSessionUsable(session: PersistedOfflineSession, now = Date.now()): boolean {
  return Boolean(
    session.token &&
    session.user &&
    session.user.role !== 'super_admin' &&
    Number.isSafeInteger(session.user.id) &&
    session.user.id > 0 &&
    Number.isSafeInteger(session.user.nurseryId) &&
    session.user.nurseryId &&
    Number.isFinite(session.savedAt) &&
    now >= session.savedAt &&
    now - session.savedAt <= MAX_SESSION_AGE_MS
  );
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Offline storage request failed.'));
  });
}

export function setOfflineCacheScope(user: AuthUser | null): void {
  activeScope = user && user.role !== 'super_admin' && user.nurseryId
    ? { userId: user.id, nurseryId: user.nurseryId }
    : null;
}

export function getOfflineCacheScope(): OfflineCacheScope | null {
  return activeScope ? { ...activeScope } : null;
}

async function retryAuthorizationFailedMutations(userId: number, nurseryId: number): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction('outbox', 'readwrite');
  const store = transaction.objectStore('outbox');
  const mutations = await requestResult(store.getAll()) as OfflineMutation[];
  let changed = false;
  for (const mutation of mutations) {
    if (
      mutation.userId !== userId ||
      mutation.nurseryId !== nurseryId ||
      mutation.status !== 'failed' ||
      !['HTTP 401', 'HTTP 403'].includes(mutation.lastError ?? '')
    ) {
      continue;
    }
    store.put({ ...mutation, status: 'pending', nextAttemptAt: 0, lastError: undefined });
    changed = true;
  }
  await transactionDone(transaction);
  if (changed) dispatchOutboxChanged();
}

export async function cacheApiResponse(
  url: string,
  value: unknown,
  scope: OfflineCacheScope | null = activeScope
): Promise<void> {
  const key = buildOfflineCacheKey(url, scope);
  if (!key) return;
  const database = await openDatabase();
  const transaction = database.transaction('responses', 'readwrite');
  transaction.objectStore('responses').put({ key, value, savedAt: Date.now() } satisfies CachedResponse);
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not save offline data.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Offline data save was cancelled.'));
  });
}

export async function getCachedApiResponse<T>(
  url: string,
  scope: OfflineCacheScope | null = activeScope
): Promise<T | undefined> {
  const key = buildOfflineCacheKey(url, scope);
  if (!key) return undefined;
  const database = await openDatabase();
  const transaction = database.transaction('responses', 'readonly');
  const row = await requestResult(transaction.objectStore('responses').get(key)) as CachedResponse | undefined;
  if (!row || !scope) return row?.value as T | undefined;
  const pendingMutations = (await getOfflineMutationsForUser(scope.userId))
    .filter((mutation) =>
      mutation.nurseryId === scope.nurseryId &&
      (mutation.status === 'pending' || mutation.status === 'syncing')
    );
  return pendingMutations.reduce(
    (value, mutation) => applyOptimisticMutation(url, value, mutation),
    row.value
  ) as T;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function parseMutationBody(mutation: OfflineMutation): Record<string, unknown> | null {
  if (!mutation.body) return null;
  try {
    return asRecord(JSON.parse(mutation.body));
  } catch {
    return null;
  }
}

function applyOptimisticMutation(url: string, value: unknown, mutation: OfflineMutation): unknown {
  const parsedUrl = new URL(url, typeof location === 'undefined' ? 'http://localhost' : location.origin);
  const mutationUrl = new URL(mutation.url, parsedUrl.origin);
  const response = asRecord(value);
  const body = parseMutationBody(mutation);
  if (!response || !body) return value;

  const listResource = mutation.method === 'PUT'
    ? mutationUrl.pathname.match(/^\/api\/(products|farmers|labour)\/([1-9]\d*)$/)
    : null;
  if (listResource && parsedUrl.pathname === `/api/${listResource[1]}`) {
    const collection = listResource[1];
    const rows = response[collection];
    if (!Array.isArray(rows)) return value;
    const id = Number(listResource[2]);
    const updates = Object.fromEntries(
      Object.entries(body).filter(([field]) => field !== 'id' && field !== 'nursery_id')
    );
    return {
      ...response,
      [collection]: rows.map((row) => {
        const record = asRecord(row);
        return record && Number(record.id) === id
          ? { ...record, ...updates, id: record.id }
          : row;
      }),
    };
  }

  if (
    mutation.method === 'POST' &&
    mutationUrl.pathname === '/api/attendance' &&
    parsedUrl.pathname === '/api/attendance' &&
    parsedUrl.searchParams.get('date') === body.date &&
    Array.isArray(body.entries) &&
    Array.isArray(response.records)
  ) {
    const date = String(body.date);
    const entries = body.entries.map(asRecord).filter((entry): entry is Record<string, unknown> => entry !== null);
    return {
      ...response,
      records: response.records.map((row) => {
        const record = asRecord(row);
        if (!record) return row;
        const entry = entries.find((candidate) =>
          String(candidate.worker_type).toUpperCase() === String(record.worker_type).toUpperCase() &&
          Number(candidate.worker_id) === Number(record.worker_id)
        );
        if (!entry) return row;
        const checkIn = typeof entry.check_in === 'string' && entry.check_in
          ? `${date} ${entry.check_in}:00`
          : null;
        const checkOut = typeof entry.check_out === 'string' && entry.check_out
          ? `${date} ${entry.check_out}:00`
          : null;
        return {
          ...record,
          attendance: {
            id: asRecord(record.attendance)?.id ?? 0,
            worker_type: entry.worker_type,
            status: entry.status,
            check_in: checkIn,
            check_out: checkOut,
            overtime_hours: entry.overtime_hours ?? 0,
            notes: entry.notes ?? '',
            source: 'MANUAL',
          },
        };
      }),
    };
  }

  return value;
}

export async function saveOfflineSession(token: string, user: AuthUser): Promise<void> {
  if (
    !token ||
    user.role === 'super_admin' ||
    !Number.isSafeInteger(user.id) ||
    user.id <= 0 ||
    !Number.isSafeInteger(user.nurseryId) ||
    !user.nurseryId
  ) {
    return;
  }
  const database = await openDatabase();
  const transaction = database.transaction('sessions', 'readwrite');
  const session: PersistedOfflineSession = {
    token,
    user,
    savedAt: Date.now(),
  };
  transaction.objectStore('sessions').put({ ...session, key: SESSION_KEY });
  transaction.objectStore('sessions').put({
    ...session,
    key: `branch:${user.id}:${user.nurseryId}`,
  });
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not save this device session.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Session save was cancelled.'));
  });
  setOfflineCacheScope(user);
  await retryAuthorizationFailedMutations(user.id, user.nurseryId);
}

export async function loadOfflineSession(): Promise<PersistedOfflineSession | null> {
  const database = await openDatabase();
  const transaction = database.transaction('sessions', 'readonly');
  const row = await requestResult(transaction.objectStore('sessions').get(SESSION_KEY)) as
    | (PersistedOfflineSession & { key: string })
    | undefined;
  if (!row) return null;
  if (!isOfflineSessionUsable(row)) {
    await clearOfflineSession();
    return null;
  }
  setOfflineCacheScope(row.user);
  return { token: row.token, user: row.user, savedAt: row.savedAt };
}

export async function getOfflineSessionsForUser(userId: number): Promise<PersistedOfflineSession[]> {
  const database = await openDatabase();
  const transaction = database.transaction('sessions', 'readonly');
  const rows = await requestResult(transaction.objectStore('sessions').getAll()) as
    Array<PersistedOfflineSession & { key: string }>;
  return rows.filter((row) =>
    row.key.startsWith(`branch:${userId}:`) &&
    isOfflineSessionUsable(row)
  );
}

export async function enqueueOfflineMutation(input: {
  method: string;
  url: string;
  body: string | null;
  mutationId: string;
  editedAt: number;
  deviceId: string;
  scope?: OfflineCacheScope;
}): Promise<OfflineMutation> {
  const scope = input.scope ?? activeScope;
  if (!scope) throw new Error('Sign in to a nursery before saving offline changes.');
  const { userId, nurseryId } = scope;
  const fingerprint = JSON.stringify([userId, nurseryId, input.method, input.url, input.body]);
  const database = await openDatabase();
  const transaction = database.transaction('outbox', 'readwrite');
  const store = transaction.objectStore('outbox');
  const existingRows = await requestResult(store.getAll()) as OfflineMutation[];
  const syncedRetention = Date.now() - 30 * 24 * 60 * 60 * 1000;
  for (const row of existingRows) {
    if (row.status === 'synced' && row.createdAt < syncedRetention) {
      store.delete(row.key);
    }
  }
  const existing = existingRows.find((row) => row.mutationId === input.mutationId);
  if (existing) {
    await transactionDone(transaction);
    if (existing.fingerprint !== fingerprint) {
      throw new Error('An offline mutation ID cannot be reused for a different request.');
    }
    return existing;
  }
  const mutation: OfflineMutation = {
    key: input.mutationId,
    mutationId: input.mutationId,
    userId,
    nurseryId,
    method: input.method,
    url: input.url,
    body: input.body,
    fingerprint,
    editedAt: input.editedAt,
    deviceId: input.deviceId,
    status: 'pending',
    attempts: 0,
    createdAt: Date.now(),
    nextAttemptAt: 0,
  };
  store.add(mutation);
  await transactionDone(transaction);
  dispatchOutboxChanged();
  return mutation;
}

export interface LocalMutationClock {
  editedAt: number;
  deviceId: string;
}

export async function nextLocalMutationClock(): Promise<LocalMutationClock> {
  const database = await openDatabase();
  const transaction = database.transaction('meta', 'readwrite');
  const store = transaction.objectStore('meta');
  const rows = await requestResult(store.getAll()) as Array<{ key: string; value: string | number }>;
  const values = new Map(rows.map((row) => [row.key, row.value]));
  const deviceId = String(values.get('deviceId') || globalThis.crypto.randomUUID());
  const serverOffset = Number(values.get('serverOffset') || 0);
  const previous = Number(values.get('lastEditedAt') || 0);
  const editedAt = Math.max(Date.now() + serverOffset, previous + 1);
  store.put({ key: 'deviceId', value: deviceId });
  store.put({ key: 'lastEditedAt', value: editedAt });
  await transactionDone(transaction);
  return { editedAt, deviceId };
}

export async function recordServerTime(value: string | null): Promise<void> {
  if (!value) return;
  const serverTime = Number(value);
  if (!Number.isSafeInteger(serverTime) || serverTime <= 0) return;
  const database = await openDatabase();
  const transaction = database.transaction('meta', 'readwrite');
  transaction.objectStore('meta').put({ key: 'serverOffset', value: serverTime - Date.now() });
  await transactionDone(transaction);
}

export async function getOfflineMutationsForUser(userId: number): Promise<OfflineMutation[]> {
  const database = await openDatabase();
  const transaction = database.transaction('outbox', 'readonly');
  const rows = await requestResult(transaction.objectStore('outbox').getAll()) as OfflineMutation[];
  return rows.filter((row) => row.userId === userId).sort((a, b) => a.createdAt - b.createdAt);
}

export async function updateOfflineMutation(
  mutationId: string,
  update: Partial<Pick<OfflineMutation, 'status' | 'attempts' | 'nextAttemptAt' | 'lastError'>>
): Promise<void> {
  const database = await openDatabase();
  const transaction = database.transaction('outbox', 'readwrite');
  const store = transaction.objectStore('outbox');
  const existing = await requestResult(store.get(mutationId)) as OfflineMutation | undefined;
  if (!existing) {
    await transactionDone(transaction);
    return;
  }
  store.put({ ...existing, ...update });
  await transactionDone(transaction);
  dispatchOutboxChanged();
}

export async function getOfflineSyncSummary(userId: number): Promise<OfflineSyncSummary> {
  const mutations = await getOfflineMutationsForUser(userId);
  return mutations.reduce<OfflineSyncSummary>((summary, mutation) => {
    summary[mutation.status] += 1;
    return summary;
  }, { pending: 0, syncing: 0, synced: 0, failed: 0 });
}

export async function invalidateCachedResponses(userId: number, nurseryId: number): Promise<void> {
  const prefix = `${userId}:${nurseryId}:`;
  const database = await openDatabase();
  const transaction = database.transaction('responses', 'readwrite');
  const store = transaction.objectStore('responses');
  const rows = await requestResult(store.getAll()) as CachedResponse[];
  for (const row of rows) {
    if (row.key.startsWith(prefix)) store.delete(row.key);
  }
  await transactionDone(transaction);
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Offline storage transaction failed.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Offline storage transaction was cancelled.'));
  });
}

function dispatchOutboxChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('my-nursery-outbox-changed'));
  }
}

export async function clearOfflineSession(): Promise<void> {
  activeScope = null;
  const database = await openDatabase();
  const readTransaction = database.transaction('sessions', 'readonly');
  const active = await requestResult(readTransaction.objectStore('sessions').get(SESSION_KEY)) as
    | (PersistedOfflineSession & { key: string })
    | undefined;
  const transaction = database.transaction('sessions', 'readwrite');
  const store = transaction.objectStore('sessions');
  store.delete(SESSION_KEY);
  if (active) {
    const rows = await requestResult(store.getAll()) as Array<PersistedOfflineSession & { key: string }>;
    for (const row of rows) {
      if (row.key.startsWith(`branch:${active.user.id}:`)) store.delete(row.key);
    }
  }
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error('Could not clear this device session.'));
    transaction.onabort = () => reject(transaction.error ?? new Error('Session removal was cancelled.'));
  });
}
