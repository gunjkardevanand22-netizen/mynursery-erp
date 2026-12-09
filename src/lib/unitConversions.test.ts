import assert from 'node:assert/strict';
import test from 'node:test';
import { getUnitFactor, getUnitOptions, type UnitConversionRule } from './unitConversions.ts';

const rules: UnitConversionRule[] = [
  {
    from_code: 'packet',
    to_code: 'seed',
    from_abbreviation: 'pkt',
    to_abbreviation: 'seed',
    factor: 50,
    from_is_active: 1,
    to_is_active: 1,
  },
  {
    from_code: 'box',
    to_code: 'seed',
    from_abbreviation: 'box',
    to_abbreviation: 'seed',
    factor: 0,
    from_is_active: 1,
    to_is_active: 1,
  },
  {
    from_code: 'inactive-pack',
    to_code: 'seed',
    from_abbreviation: 'pack',
    to_abbreviation: 'seed',
    factor: 20,
    from_is_active: 0,
    to_is_active: 1,
  },
];

test('unit factor resolves direct and reciprocal rules for the product base unit', () => {
  assert.equal(getUnitFactor(rules, 'packet', 'seed'), 50);
  assert.equal(getUnitFactor(rules, 'seed', 'packet'), 1 / 50);
  assert.equal(getUnitFactor(rules, 'seed', 'seed'), 1);
  assert.equal(getUnitFactor(rules, 'box', 'seed'), null);
});

test('unit choices include only active compatible direct conversions', () => {
  assert.deepEqual(getUnitOptions(rules, 'seed'), [
    { code: 'seed', label: 'seed', factor: 1 },
    { code: 'packet', label: 'pkt', factor: 50 },
  ]);
});
