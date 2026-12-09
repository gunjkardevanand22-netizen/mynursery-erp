import assert from 'node:assert/strict';
import test from 'node:test';
import { imageHasValidSignature, isIsoDate, nextDueDate } from './taskDomain.ts';

test('validates ISO dates without accepting impossible calendar dates', () => {
  assert.equal(isIsoDate('2026-12-09'), true);
  assert.equal(isIsoDate('2026-02-29'), false);
  assert.equal(isIsoDate('09-12-2026'), false);
});

test('advances daily and weekly recurring task dates', () => {
  assert.equal(nextDueDate('2026-12-09', 'DAILY'), '2026-12-10');
  assert.equal(nextDueDate('2026-12-09', 'WEEKLY'), '2026-12-16');
});

test('keeps monthly recurring tasks on the last valid day of shorter months', () => {
  assert.equal(nextDueDate('2026-01-31', 'MONTHLY'), '2026-02-28');
});

test('checks image bytes against the declared MIME type', () => {
  assert.equal(imageHasValidSignature('image/png', Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), true);
  assert.equal(imageHasValidSignature('image/png', Buffer.from('not an image')), false);
});
