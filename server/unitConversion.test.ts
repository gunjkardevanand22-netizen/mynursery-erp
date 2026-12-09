import assert from 'node:assert/strict';
import test from 'node:test';
import { canConvertDimensions, convertUnitQuantity } from './unitConversion.ts';

test('allows count-to-package conversion without allowing unrelated dimensions', () => {
  assert.equal(canConvertDimensions('COUNT', 'PACKAGING'), true);
  assert.equal(canConvertDimensions('PACKAGING', 'COUNT'), true);
  assert.equal(canConvertDimensions('MASS', 'VOLUME'), false);
});

test('converts an entered quantity to inventory precision', () => {
  assert.equal(convertUnitQuantity(2, 50), 100);
  assert.equal(convertUnitQuantity(1.23456, 1), 1.2346);
});

test('rejects invalid quantities and conversion factors', () => {
  assert.throws(() => convertUnitQuantity(-1, 2), /non-negative quantity/);
  assert.throws(() => convertUnitQuantity(1, 0), /positive finite factor/);
});
