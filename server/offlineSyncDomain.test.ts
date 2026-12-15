import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterAttendanceEntriesByWinningResources,
  getAttendanceLwwResourceKeys,
  getLwwResourceKey,
  isIncomingRevisionNewer,
  isValidRevisionClock,
} from './offlineSyncDomain.ts';

test('limits latest-edit-wins tracking to mutable tenant resources', () => {
  assert.equal(getLwwResourceKey('PUT', '/api/farmers/12'), '/api/farmers/12');
  assert.equal(getLwwResourceKey('PUT', '/api/production/batches/12/progress'), '/api/production/batches/12/progress');
  assert.equal(getLwwResourceKey('PATCH', '/api/tasks/4/status'), null);
  assert.equal(getLwwResourceKey('POST', '/api/sales'), null);
  assert.equal(getLwwResourceKey('POST', '/api/attendance'), null);
  assert.equal(getLwwResourceKey('PUT', '/api/payroll/8'), null);
});

test('builds a separate latest-edit-wins key for each valid attendance worker and date', () => {
  const body = {
    date: '2026-12-14',
    entries: [
      { worker_type: 'STAFF', worker_id: 7 },
      { worker_type: 'LABOUR', worker_id: '12' },
      { worker_type: 'STAFF', worker_id: 7 },
    ],
  };
  const resourceKeys = getAttendanceLwwResourceKeys(body);
  assert.deepEqual(resourceKeys, [
    '/api/attendance/2026-12-14/LABOUR/12',
    '/api/attendance/2026-12-14/STAFF/7',
  ]);
  assert.deepEqual(filterAttendanceEntriesByWinningResources(
    body,
    new Set(['/api/attendance/2026-12-14/STAFF/7'])
  ), [body.entries[0], body.entries[2]]);
  assert.deepEqual(getAttendanceLwwResourceKeys({
    date: '2026-12-14',
    entries: [{ worker_type: 'UNKNOWN', worker_id: 7 }],
  }), []);
});

test('uses hybrid logical time and stable device/mutation tie-breaks', () => {
  const baseline = { editedAt: 100, deviceId: 'device-0001', mutationId: 'mutation-0001' };
  assert.equal(isIncomingRevisionNewer({ ...baseline, editedAt: 101 }, baseline), true);
  assert.equal(isIncomingRevisionNewer({ ...baseline, editedAt: 99 }, baseline), false);
  assert.equal(isIncomingRevisionNewer({ ...baseline, deviceId: 'device-0002' }, baseline), true);
  assert.equal(isIncomingRevisionNewer({ ...baseline, mutationId: 'mutation-0002' }, baseline), true);
});

test('rejects malformed or implausibly future edit clocks', () => {
  const now = 1_000_000;
  assert.equal(isValidRevisionClock({
    editedAt: now,
    deviceId: 'device-0001',
    mutationId: 'mutation-0001',
  }, now), true);
  assert.equal(isValidRevisionClock({
    editedAt: now + 5 * 60_001,
    deviceId: 'device-0001',
    mutationId: 'mutation-0001',
  }, now), false);
  assert.equal(isValidRevisionClock({
    editedAt: now,
    deviceId: 'short',
    mutationId: 'mutation-0001',
  }, now), false);
});
