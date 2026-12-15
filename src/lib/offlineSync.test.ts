import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import {
  apiFetch,
  ApiError,
  isOfflineWriteSupported,
  setAuthToken,
  synchronizeOfflineMutations,
} from './api.ts';
import {
  enqueueOfflineMutation,
  getCachedApiResponse,
  getOfflineMutationsForUser,
  getOfflineSyncSummary,
  nextLocalMutationClock,
  recordServerTime,
  saveOfflineSession,
  setOfflineCacheScope,
} from './offlineStore.ts';

Object.defineProperty(globalThis, 'indexedDB', {
  configurable: true,
  value: new IDBFactory(),
});
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: { onLine: true },
});

function setOnlineState(onLine: boolean): void {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { onLine },
  });
}

const owner = {
  id: 7001,
  name: 'Mock Owner',
  username: 'mock-owner',
  mobile: '',
  role: 'nursery_admin',
  language: 'en' as const,
  nurseryId: 1201,
  nurseryName: 'Green Nursery',
};

test('preserves identical intentional mutations and de-duplicates only the same idempotency key', async () => {
  setOfflineCacheScope(owner);
  const clock = await nextLocalMutationClock();
  const first = await enqueueOfflineMutation({
    method: 'POST',
    url: '/api/products',
    body: '{"name":"Mock Plant"}',
    mutationId: 'mutation-customer-001',
    ...clock,
  });
  const retry = await enqueueOfflineMutation({
    method: 'POST',
    url: '/api/products',
    body: '{"name":"Mock Plant"}',
    mutationId: 'mutation-customer-001',
    ...clock,
  });

  assert.equal(first.mutationId, retry.mutationId);
  await assert.rejects(
    enqueueOfflineMutation({
      method: 'POST',
      url: '/api/products',
      body: '{"name":"Different plant"}',
      mutationId: 'mutation-customer-001',
      ...clock,
    }),
    /cannot be reused for a different request/
  );
  const secondIntent = await enqueueOfflineMutation({
    method: 'POST',
    url: '/api/products',
    body: '{"name":"Mock Plant"}',
    mutationId: 'mutation-customer-002',
    ...clock,
  });
  assert.notEqual(first.mutationId, secondIntent.mutationId);
  assert.equal((await getOfflineMutationsForUser(owner.id)).filter((item) => item.nurseryId === owner.nurseryId).length, 2);
});

test('allows queuing only the requested same-origin JSON write operations', () => {
  for (const [url, method] of [
    ['/api/sales', 'POST'],
    ['/api/purchases', 'POST'],
    ['/api/products', 'POST'],
    ['/api/production/batches', 'POST'],
    ['/api/products/7', 'PUT'],
    ['/api/production/batches/7/progress', 'PUT'],
    ['/api/stock/adjustments', 'POST'],
    ['/api/farmers/7', 'PUT'],
    ['/api/attendance', 'POST'],
    ['/api/labour', 'POST'],
    ['/api/labour/7', 'PUT'],
  ]) {
    assert.equal(isOfflineWriteSupported(url, method, '{}'), true, `${method} ${url}`);
  }
  for (const [url, method, body] of [
    ['/api/auth/login', 'POST', '{}'],
    ['/api/settings', 'PUT', '{}'],
    ['/api/payroll/7/approve', 'POST', '{}'],
    ['/api/products/7', 'DELETE', '{}'],
    ['/api/sales', 'POST', 'not-json'],
    ['https://other.example/api/sales', 'POST', '{}'],
  ]) {
    assert.equal(isOfflineWriteSupported(url, method, body), false, `${method} ${url}`);
  }
});

test('does not send an authenticated API request to another origin', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  setAuthToken('mock-signed-token');
  globalThis.fetch = (async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  try {
    await assert.rejects(
      apiFetch('https://other.example/api/products'),
      (error: unknown) => error instanceof ApiError && error.status === 0
    );
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('keeps in-flight API responses scoped to the nursery active when the request started', async () => {
  const otherNursery = { ...owner, nurseryId: owner.nurseryId + 1 };
  setOfflineCacheScope(owner);
  const originalFetch = globalThis.fetch;
  let markFetchStarted!: () => void;
  const fetchStarted = new Promise<void>((resolve) => {
    markFetchStarted = resolve;
  });
  let resolveResponse!: (response: Response) => void;
  globalThis.fetch = (() => {
    markFetchStarted();
    return new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    });
  }) as typeof fetch;
  try {
    const request = apiFetch<{ nursery: string }>('/api/products?scope-race=1');
    setOfflineCacheScope(otherNursery);
    await fetchStarted;
    resolveResponse(new Response('{"nursery":"green"}', { status: 200 }));
    await request;
  } finally {
    globalThis.fetch = originalFetch;
  }

  setOfflineCacheScope(owner);
  assert.deepEqual(await getCachedApiResponse('/api/products?scope-race=1'), { nursery: 'green' });
  setOfflineCacheScope(otherNursery);
  assert.equal(await getCachedApiResponse('/api/products?scope-race=1'), undefined);
});

test('queues in-flight writes under their originating nursery after a nursery switch', async () => {
  const otherNursery = { ...owner, nurseryId: owner.nurseryId + 1 };
  setOfflineCacheScope(owner);
  setAuthToken('mock-signed-token');
  const originalFetch = globalThis.fetch;
  let markFetchStarted!: () => void;
  const fetchStarted = new Promise<void>((resolve) => {
    markFetchStarted = resolve;
  });
  let rejectRequest!: (error: Error) => void;
  globalThis.fetch = (() => {
    markFetchStarted();
    return new Promise<Response>((_resolve, reject) => {
      rejectRequest = reject;
    });
  }) as typeof fetch;
  try {
    const request = apiFetch('/api/products?scope-race=2', {
      method: 'POST',
      body: JSON.stringify({ name: 'Green plant' }),
    }).catch((error: unknown) => error);
    setOfflineCacheScope(otherNursery);
    await fetchStarted;
    rejectRequest(new TypeError('simulated disconnection'));
    const result = await request;
    assert.ok(result instanceof ApiError);
    assert.ok(result.queuedMutationId);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const queued = (await getOfflineMutationsForUser(owner.id))
    .find((mutation) => mutation.url === '/api/products?scope-race=2');
  assert.equal(queued?.nurseryId, owner.nurseryId);
});

test('synchronizes pending mutations with the stable idempotency key and records completion', async () => {
  await saveOfflineSession('mock-signed-token', owner);
  setAuthToken('mock-signed-token');
  const pending = (await getOfflineMutationsForUser(owner.id))
    .filter((mutation) => mutation.status === 'pending');
  const existing = pending[0];
  assert.ok(existing);
  const originalFetch = globalThis.fetch;
  const requests: Request[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push(new Request(new URL(String(input), 'http://localhost'), init));
    return new Response('{"product":{"id":55}}', { status: 201 });
  }) as typeof fetch;
  try {
    await synchronizeOfflineMutations(owner.id);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requests.length, pending.length);
  assert.ok(requests.some((request) => request.headers.get('Idempotency-Key') === existing.mutationId));
  assert.ok(requests.every((request) => request.headers.get('Authorization') === 'Bearer mock-signed-token'));
  const summary = await getOfflineSyncSummary(owner.id);
  assert.equal(summary.synced, pending.length);
  assert.equal(summary.pending, 0);
});

test('keeps transient failures pending for a later automatic retry', async () => {
  const secondNurseryOwner = { ...owner, nurseryId: 1202, nurseryName: 'Rose Nursery' };
  await saveOfflineSession('mock-rose-token', secondNurseryOwner);
  setOfflineCacheScope(secondNurseryOwner);
  const clock = await nextLocalMutationClock();
  await enqueueOfflineMutation({
    method: 'PUT',
    url: '/api/farmers/55',
    body: '{"name":"Updated Mock Customer"}',
    mutationId: 'mutation-update-001',
    ...clock,
  });
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError('simulated connection failure');
  }) as typeof fetch;
  try {
    await synchronizeOfflineMutations(owner.id);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const mutation = (await getOfflineMutationsForUser(owner.id))
    .find((item) => item.mutationId === 'mutation-update-001');
  assert.ok(mutation);
  assert.equal(mutation.nurseryId, secondNurseryOwner.nurseryId);
  assert.equal(mutation.status, 'pending');
  assert.equal(mutation.attempts, 1);
  assert.ok(mutation.nextAttemptAt > Date.now());
});

test('retries authorization-failed mutations after a fresh session is saved', async () => {
  for (const [index, status] of [401, 403].entries()) {
    const user = {
      ...owner,
      id: 7101 + index,
      nurseryId: 1211 + index,
      nurseryName: `Reauthenticated Nursery ${index}`,
    };
    await saveOfflineSession(`expired-token-${index}`, user);
    setOfflineCacheScope(user);
    const clock = await nextLocalMutationClock();
    const mutationId = `mutation-auth-retry-${index}`;
    await enqueueOfflineMutation({
      method: 'POST',
      url: '/api/products',
      body: '{"name":"Authorization Retry Plant"}',
      mutationId,
      ...clock,
    });

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response('{"error":"Authentication required"}', { status })) as typeof fetch;
    try {
      await synchronizeOfflineMutations(user.id);
    } finally {
      globalThis.fetch = originalFetch;
    }

    const failed = (await getOfflineMutationsForUser(user.id))
      .find((mutation) => mutation.mutationId === mutationId);
    assert.equal(failed?.status, 'failed');
    assert.equal(failed?.lastError, `HTTP ${status}`);

    await saveOfflineSession(`refreshed-token-${index}`, user);
    const retried = (await getOfflineMutationsForUser(user.id))
      .find((mutation) => mutation.mutationId === mutationId);
    assert.equal(retried?.status, 'pending');
    assert.equal(retried?.lastError, undefined);
    assert.equal(retried?.nextAttemptAt, 0);

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      assert.equal(new Headers(init?.headers).get('Authorization'), `Bearer refreshed-token-${index}`);
      return new Response('{"product":{"id":55}}', { status: 201 });
    }) as typeof fetch;
    try {
      await synchronizeOfflineMutations(user.id);
    } finally {
      globalThis.fetch = originalFetch;
    }

    const synced = (await getOfflineMutationsForUser(user.id))
      .find((mutation) => mutation.mutationId === mutationId);
    assert.equal(synced?.status, 'synced');
  }
});

test('synchronizes different signed-in users independently', async () => {
  setOfflineCacheScope(owner);
  const ownerClock = await nextLocalMutationClock();
  await enqueueOfflineMutation({
    method: 'POST',
    url: '/api/products',
    body: '{"name":"Owner Plant"}',
    mutationId: 'mutation-owner-concurrent-001',
    ...ownerClock,
  });

  const secondUser = {
    ...owner,
    id: owner.id + 1,
    nurseryId: owner.nurseryId + 1,
    nurseryName: 'Independent Nursery',
  };
  await saveOfflineSession('independent-user-token', secondUser);
  setOfflineCacheScope(secondUser);
  const clock = await nextLocalMutationClock();
  await enqueueOfflineMutation({
    method: 'POST',
    url: '/api/products',
    body: '{"name":"Independent Plant"}',
    mutationId: 'mutation-independent-001',
    ...clock,
  });

  const originalFetch = globalThis.fetch;
  const authorizationHeaders: string[] = [];
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    authorizationHeaders.push(new Headers(init?.headers).get('Authorization') || '');
    await new Promise((resolve) => setTimeout(resolve, 5));
    return new Response('{"ok":true}', { status: 201 });
  }) as typeof fetch;
  try {
    await Promise.all([
      synchronizeOfflineMutations(owner.id),
      synchronizeOfflineMutations(secondUser.id),
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.ok(authorizationHeaders.includes('Bearer mock-signed-token'));
  assert.ok(authorizationHeaders.includes('Bearer independent-user-token'));
});

test('keeps the local edit clock monotonic and anchored to the last server time', async () => {
  const first = await nextLocalMutationClock();
  await recordServerTime(String(Date.now() + 60_000));
  const second = await nextLocalMutationClock();
  assert.equal(first.deviceId, second.deviceId);
  assert.ok(second.editedAt > first.editedAt);
  assert.ok(second.editedAt >= Date.now() + 59_000);
});

test('apiFetch preserves repeated identical offline business writes as separate entries', async () => {
  setOfflineCacheScope(owner);
  setAuthToken('mock-signed-token');
  const onlineState = navigator.onLine;
  setOnlineState(false);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError('simulated disconnection');
  }) as typeof fetch;
  try {
    const request = () => apiFetch('/api/products?offline-write-test=1', {
      method: 'POST',
      body: JSON.stringify({ name: 'Queued Plant' }),
    });
    const captureQueuedError = async () => {
      try {
        await request();
        assert.fail('Expected offline write to be queued.');
      } catch (error) {
        assert.ok(error instanceof ApiError);
        return error;
      }
    };
    const first = await captureQueuedError();
    const retry = await captureQueuedError();
    assert.ok(first.queuedMutationId);
    assert.ok(retry.queuedMutationId);
    assert.notEqual(retry.queuedMutationId, first.queuedMutationId);
    assert.equal(
      (await getOfflineMutationsForUser(owner.id))
        .filter((mutation) => mutation.url === '/api/products?offline-write-test=1')
        .length,
      2
    );
    assert.equal(first.message, 'Saved on this device. It will sync automatically when you reconnect.');
  } finally {
    globalThis.fetch = originalFetch;
    setOnlineState(onlineState);
  }
});
