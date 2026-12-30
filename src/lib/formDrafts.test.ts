import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clearSafeFormDraft,
  loadSafeFormDraft,
  saveSafeFormDraft,
  type DraftStorage,
} from './formDrafts.ts';

class MemoryDraftStorage implements DraftStorage {
  private readonly entries = new Map<string, string>();

  getItem(key: string): string | null {
    return this.entries.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.entries.set(key, value);
  }

  removeItem(key: string): void {
    this.entries.delete(key);
  }
}

const safeFields = ['name', 'product_type', 'category_id'] as const;

test('persists only explicitly allowed fields and restores the stable submission key', () => {
  const storage = new MemoryDraftStorage();
  const values = {
    name: 'Mango (Kesar)',
    product_type: 'READY_PLANTS',
    category_id: 4,
    password: 'never-store-this',
    authToken: 'never-store-this-either',
  };
  const submissionKey = 'a'.repeat(32);

  saveSafeFormDraft('product:9:21', values, safeFields, submissionKey, storage);

  const serialized = storage.getItem('product:9:21') ?? '';
  assert.equal(serialized.includes('password'), false);
  assert.equal(serialized.includes('authToken'), false);
  const restored = loadSafeFormDraft<typeof values>('product:9:21', safeFields, storage);
  assert.deepEqual(restored, {
    values: { name: 'Mango (Kesar)', product_type: 'READY_PLANTS', category_id: 4 },
    idempotencyKey: submissionKey,
  });
});

test('clears a submitted draft and ignores expired drafts', () => {
  const storage = new MemoryDraftStorage();
  saveSafeFormDraft('product:9:21', { name: 'Mango' }, ['name'], null, storage);

  assert.equal(loadSafeFormDraft('product:9:21', ['name'], storage, Date.now() + 25 * 60 * 60 * 1000), null);

  saveSafeFormDraft('product:9:21', { name: 'Mango' }, ['name'], null, storage);
  clearSafeFormDraft('product:9:21', storage);
  assert.equal(storage.getItem('product:9:21'), null);
});

test('rejects invalid persisted idempotency keys', () => {
  const storage = new MemoryDraftStorage();
  storage.setItem('product:9:21', JSON.stringify({
    version: 1,
    savedAt: Date.now(),
    values: { name: 'Mango' },
    idempotencyKey: 'not-a-valid-key',
  }));

  assert.deepEqual(loadSafeFormDraft('product:9:21', ['name'], storage), {
    values: { name: 'Mango' },
    idempotencyKey: null,
  });
});
