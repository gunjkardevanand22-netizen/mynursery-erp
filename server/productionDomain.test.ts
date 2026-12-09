import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertSaleableQuantityWithinHealthyStock,
  calculateProductionProgress,
} from './productionDomain.ts';

test('calculates germination totals from the seed count and recorded output', () => {
  assert.deepEqual(calculateProductionProgress(100, {
    germinated: 80,
    healthy: 60,
    weak: 10,
    dead: 5,
    damaged: 3,
    rejected: 2,
  }), { notGerminated: 20, germinationRate: 80 });
});

test('rejects germination or plant classifications exceeding available seedling counts', () => {
  assert.throws(
    () => calculateProductionProgress(100, {
      germinated: 101, healthy: 0, weak: 0, dead: 0, damaged: 0, rejected: 0,
    }),
    /Germinated quantity cannot exceed/
  );
  assert.throws(
    () => calculateProductionProgress(100, {
      germinated: 10, healthy: 8, weak: 3, dead: 0, damaged: 0, rejected: 0,
    }),
    /cannot exceed germinated quantity/
  );
});

test('prevents transferring more plants than the recorded healthy stock', () => {
  assert.doesNotThrow(() => assertSaleableQuantityWithinHealthyStock(40, 40));
  assert.throws(() => assertSaleableQuantityWithinHealthyStock(41, 40), /cannot exceed/);
});
