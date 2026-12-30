const DRAFT_VERSION = 1;
const DRAFT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_KEY_PATTERN = /^[a-f0-9]{32}$/;

export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface SafeFormDraft<T extends object> {
  values: Partial<T>;
  idempotencyKey: string | null;
}

interface StoredDraft {
  version: number;
  savedAt: number;
  values: Record<string, unknown>;
  idempotencyKey: string | null;
}

function getDraftStorage(storage?: DraftStorage): DraftStorage | null {
  if (storage) return storage;
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch (error) {
    console.warn('[draft] Session storage is unavailable:', error);
    return null;
  }
}

function isDraftValue(value: unknown): value is string | number | boolean {
  return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
}

export function saveSafeFormDraft<T extends object>(
  key: string,
  values: T,
  allowedFields: readonly (keyof T & string)[],
  idempotencyKey: string | null,
  storage?: DraftStorage
): void {
  const target = getDraftStorage(storage);
  if (!target) return;

  const safeValues: Record<string, string | number | boolean> = {};
  for (const field of allowedFields) {
    const value = (values as Record<string, unknown>)[field];
    if (isDraftValue(value)) safeValues[field] = value;
  }
  const record: StoredDraft = {
    version: DRAFT_VERSION,
    savedAt: Date.now(),
    values: safeValues,
    idempotencyKey: idempotencyKey && IDEMPOTENCY_KEY_PATTERN.test(idempotencyKey) ? idempotencyKey : null,
  };
  try {
    target.setItem(key, JSON.stringify(record));
  } catch (error) {
    console.warn('[draft] Could not save this form draft:', error);
  }
}

export function loadSafeFormDraft<T extends object>(
  key: string,
  allowedFields: readonly (keyof T & string)[],
  storage?: DraftStorage,
  now = Date.now()
): SafeFormDraft<T> | null {
  const target = getDraftStorage(storage);
  if (!target) return null;

  let raw: string | null;
  try {
    raw = target.getItem(key);
  } catch (error) {
    console.warn('[draft] Could not read this form draft:', error);
    return null;
  }
  if (!raw) return null;

  let record: StoredDraft;
  try {
    record = JSON.parse(raw) as StoredDraft;
  } catch (error) {
    console.warn('[draft] Ignoring an unreadable form draft:', error);
    clearSafeFormDraft(key, target);
    return null;
  }
  if (
    !record ||
    record.version !== DRAFT_VERSION ||
    !Number.isFinite(record.savedAt) ||
    now < record.savedAt ||
    now - record.savedAt > DRAFT_MAX_AGE_MS ||
    !record.values ||
    typeof record.values !== 'object' ||
    Array.isArray(record.values)
  ) {
    clearSafeFormDraft(key, target);
    return null;
  }

  const values: Record<string, string | number | boolean> = {};
  for (const field of allowedFields) {
    const value = record.values[field];
    if (isDraftValue(value)) values[field] = value;
  }
  const idempotencyKey = typeof record.idempotencyKey === 'string' && IDEMPOTENCY_KEY_PATTERN.test(record.idempotencyKey)
    ? record.idempotencyKey
    : null;
  return { values: values as Partial<T>, idempotencyKey };
}

export function clearSafeFormDraft(key: string, storage?: DraftStorage): void {
  const target = getDraftStorage(storage);
  if (!target) return;
  try {
    target.removeItem(key);
  } catch (error) {
    console.warn('[draft] Could not clear this form draft:', error);
  }
}
