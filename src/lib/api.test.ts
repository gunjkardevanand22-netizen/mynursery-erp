import assert from 'node:assert/strict';
import test from 'node:test';
import { escapeCsvField } from './api.ts';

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
