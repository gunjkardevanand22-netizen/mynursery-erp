import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import {
  buildOfflineCacheKey,
  cacheApiResponse,
  enqueueOfflineMutation,
  getCachedApiResponse,
  isOfflineSessionUsable,
  nextLocalMutationClock,
  setOfflineCacheScope,
  updateOfflineMutation,
  type PersistedOfflineSession,
} from './offlineStore.ts';

const scope = { userId: 7, nurseryId: 12 };
const user = {
  id: scope.userId,
  name: 'Mock Owner',
  username: 'owner',
  mobile: '',
  role: 'nursery_admin',
  language: 'en' as const,
  nurseryId: scope.nurseryId,
};

Object.defineProperty(globalThis, 'indexedDB', {
  configurable: true,
  value: new IDBFactory(),
});

test('partitions saved API responses by user and nursery', () => {
  const key = buildOfflineCacheKey('/api/products?active=1', scope);
  assert.equal(key, '7:12:/api/products?active=1');
  assert.notEqual(key, buildOfflineCacheKey('/api/products?active=1', { userId: 7, nurseryId: 13 }));
  assert.notEqual(key, buildOfflineCacheKey('/api/products?active=1', { userId: 8, nurseryId: 12 }));
});

test('does not cache privileged or sensitive API responses', () => {
  for (const url of [
    '/api/super-admin/nurseries',
    '/api/backups',
    '/api/audit-logs',
    '/api/payroll',
    '/api/biometric/devices',
    '/api/auth/me',
  ]) {
    assert.equal(buildOfflineCacheKey(url, scope), null);
  }
  assert.equal(buildOfflineCacheKey('/api/license/status', null), 'public:/api/license/status');
});

test('limits offline session restoration to an unexpired nursery account', () => {
  const session: PersistedOfflineSession = {
    token: 'signed-session',
    savedAt: 1_000,
    user: {
      id: 7,
      name: 'Mock Owner',
      username: 'owner',
      mobile: '',
      role: 'nursery_admin',
      language: 'en',
      nurseryId: 12,
    },
  };
  assert.equal(isOfflineSessionUsable(session, 1_001), true);
  assert.equal(isOfflineSessionUsable(session, 1_000 + 7 * 24 * 60 * 60 * 1000 + 1), false);
  assert.equal(isOfflineSessionUsable({ ...session, user: { ...session.user, role: 'super_admin' } }), false);
  assert.equal(isOfflineSessionUsable({ ...session, user: { ...session.user, nurseryId: null } }), false);
});

test('overlays pending product edits on cached reads until the server sync completes', async () => {
  setOfflineCacheScope(user);
  const url = '/api/products?active=1';
  await cacheApiResponse(url, { products: [{ id: 44, name: 'Old plant', nursery_id: scope.nurseryId }] });
  const clock = await nextLocalMutationClock();
  await enqueueOfflineMutation({
    method: 'PUT',
    url: '/api/products/44',
    body: JSON.stringify({ id: 999, nursery_id: 999, name: 'Updated plant' }),
    mutationId: 'offline-product-edit-44',
    ...clock,
  });

  const optimistic = await getCachedApiResponse<{ products: Array<{ id: number; name: string; nursery_id: number }> }>(url);
  assert.deepEqual(optimistic?.products, [{ id: 44, name: 'Updated plant', nursery_id: scope.nurseryId }]);

  await updateOfflineMutation('offline-product-edit-44', { status: 'synced' });
  const confirmed = await getCachedApiResponse<{ products: Array<{ id: number; name: string }> }>(url);
  assert.deepEqual(confirmed?.products, [{ id: 44, name: 'Old plant', nursery_id: scope.nurseryId }]);
});

test('overlays queued attendance entries only on the matching nursery and date', async () => {
  setOfflineCacheScope(user);
  const url = '/api/attendance?date=2026-12-14';
  await cacheApiResponse(url, {
    records: [{
      worker_type: 'LABOUR',
      worker_id: 8,
      attendance: null,
    }],
  });
  const clock = await nextLocalMutationClock();
  await enqueueOfflineMutation({
    method: 'POST',
    url: '/api/attendance',
    body: JSON.stringify({
      date: '2026-12-14',
      entries: [{
        worker_type: 'LABOUR',
        worker_id: 8,
        status: 'PRESENT',
        check_in: '09:00',
        check_out: '17:00',
        overtime_hours: 0,
        notes: 'Saved offline',
      }],
    }),
    mutationId: 'offline-attendance-2026-12-14',
    ...clock,
  });

  const cached = await getCachedApiResponse<{
    records: Array<{ attendance: { status: string; check_in: string; notes: string } | null }>;
  }>(url);
  assert.deepEqual(cached?.records[0].attendance, {
    id: 0,
    worker_type: 'LABOUR',
    status: 'PRESENT',
    check_in: '2026-12-14 09:00:00',
    check_out: '2026-12-14 17:00:00',
    overtime_hours: 0,
    notes: 'Saved offline',
    source: 'MANUAL',
  });

  const otherDate = await getCachedApiResponse(url.replace('2026-12-14', '2026-12-13'));
  assert.equal(otherDate, undefined);
});
