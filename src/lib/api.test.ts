import assert from 'node:assert/strict';
import test from 'node:test';
import { IDBFactory } from 'fake-indexeddb';
import { escapeCsvField, exportToCsv, getAuthToken, setAuthToken } from './api.ts';
import { restorePersistedAuthUser } from './authSession.ts';
import {
  getOfflineCacheScope,
  saveOfflineSession,
  setOfflineCacheScope,
} from './offlineStore.ts';

test('neutralizes spreadsheet formula prefixes in string fields', () => {
  for (const value of ['=1+1', '+1', '-1', '@SUM(A1:A2)', '\t=1', '  =1']) {
    assert.equal(escapeCsvField(value), `'${value}`);
  }
  assert.equal(escapeCsvField('\r=1'), `"'\r=1"`);
});

test('preserves numeric values and quotes CSV delimiters and line breaks', () => {
  assert.equal(escapeCsvField(-12), '-12');
  assert.equal(escapeCsvField(12), '12');
  assert.equal(escapeCsvField('text,with "quotes"\r\n'), '"text,with ""quotes""\r\n"');
});

test('defers CSV object URL cleanup until after the browser can start the download', () => {
  const events: string[] = [];
  let cleanup: (() => void) | undefined;
  const anchor = {
    href: '',
    download: '',
    click: () => events.push('click'),
    remove: () => events.push('remove'),
  };
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  const originalSetTimeout = Object.getOwnPropertyDescriptor(globalThis, 'setTimeout');

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      createElement: () => anchor,
      body: { appendChild: () => events.push('append') },
    },
  });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: () => {
      events.push('create-url');
      return 'blob:csv-test';
    },
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: (url: string) => {
      assert.equal(url, 'blob:csv-test');
      events.push('revoke');
    },
  });
  Object.defineProperty(globalThis, 'setTimeout', {
    configurable: true,
    value: (callback: () => void, delay: number) => {
      assert.equal(delay, 60_000);
      events.push('schedule-revoke');
      cleanup = callback;
      return 1;
    },
  });

  try {
    exportToCsv('report.csv', ['Name'], [['Test']]);
    assert.deepEqual(events, ['create-url', 'append', 'click', 'remove', 'schedule-revoke']);
    cleanup?.();
    assert.equal(events.at(-1), 'revoke');
  } finally {
    for (const [target, key, descriptor] of [
      [globalThis, 'document', originalDocument],
      [URL, 'createObjectURL', originalCreateObjectURL],
      [URL, 'revokeObjectURL', originalRevokeObjectURL],
      [globalThis, 'setTimeout', originalSetTimeout],
    ] as const) {
      if (descriptor) Object.defineProperty(target, key, descriptor);
      else Reflect.deleteProperty(target, key);
    }
  }
});

test('restores a persisted session with its JWT when the backend is reachable', async () => {
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    value: new IDBFactory(),
  });
  const savedUser = {
    id: 7,
    name: 'Saved Owner',
    username: 'owner',
    mobile: '',
    role: 'nursery_admin',
    language: 'en' as const,
    nurseryId: 12,
    nurseryName: 'Saved Nursery',
    nurseries: [{ id: 12, name: 'Saved Nursery', role: 'owner' }],
  };
  await saveOfflineSession('saved-jwt', savedUser);
  setAuthToken(null);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (_input, init) => {
    assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer saved-jwt');
    return new Response(JSON.stringify({
      user: {
        id: 7,
        name: 'Current Owner',
        username: 'owner',
        mobile: '',
        role: 'nursery_manager',
        language: 'mr',
        nursery_id: 12,
      },
    }), { status: 200 });
  };

  try {
    const restoredUser = await restorePersistedAuthUser(true);
    assert.equal(restoredUser?.name, 'Current Owner');
    assert.equal(restoredUser?.role, 'nursery_manager');
    assert.equal(restoredUser?.nurseryId, 12);
    assert.deepEqual(restoredUser?.nurseries, savedUser.nurseries);
    assert.equal(getAuthToken(), 'saved-jwt');
    assert.deepEqual(getOfflineCacheScope(), { userId: 7, nurseryId: 12 });

    globalThis.fetch = async () => {
      throw new Error('Offline request should not be made');
    };
    const offlineUser = await restorePersistedAuthUser(false);
    assert.equal(offlineUser?.id, savedUser.id);
    assert.equal(getAuthToken(), 'saved-jwt');
    assert.deepEqual(getOfflineCacheScope(), { userId: 7, nurseryId: 12 });
  } finally {
    globalThis.fetch = originalFetch;
    setAuthToken(null);
    setOfflineCacheScope(null);
  }
});
