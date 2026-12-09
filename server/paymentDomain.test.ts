import assert from 'node:assert/strict';
import test from 'node:test';
import { isValidIdempotencyKey, isValidPaymentAmount } from './paymentDomain.ts';

test('accepts opaque retry-safe idempotency keys and rejects malformed values', () => {
  assert.equal(isValidIdempotencyKey('a1b2c3d4-1234-5678'), true);
  assert.equal(isValidIdempotencyKey('short'), false);
  assert.equal(isValidIdempotencyKey('spaces are not allowed'), false);
});

test('requires positive currency values with no more than two decimal places', () => {
  assert.equal(isValidPaymentAmount(150.25), true);
  assert.equal(isValidPaymentAmount(0), false);
  assert.equal(isValidPaymentAmount(1.001), false);
  assert.equal(isValidPaymentAmount(Number.POSITIVE_INFINITY), false);
});
