import test from 'node:test';
import assert from 'node:assert/strict';
import { refundableAdvanceBalance } from './bookingDomain.ts';

test('calculates only the un-applied and un-refunded advance as refundable', () => {
  assert.equal(refundableAdvanceBalance(100, 25, 30), 45);
});

test('rounds refundable advance balances to cents and never returns negative values', () => {
  assert.equal(refundableAdvanceBalance(10, 4.333, 2.333), 3.33);
  assert.equal(refundableAdvanceBalance(10, 10, 0), 0);
});

test('rejects invalid or over-accounted advance values', () => {
  assert.throws(() => refundableAdvanceBalance(-1, 0, 0), RangeError);
  assert.throws(() => refundableAdvanceBalance(10, 8, 3), RangeError);
});
