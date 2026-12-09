import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculatePayrollBase,
  calculatePayableDays,
  calculateSalaryNet,
  isValidIsoDate,
  parseCsvRows,
} from './hrDomain.ts';

test('parses quoted CSV fields, escaped quotes, and embedded newlines', () => {
  assert.deepEqual(parseCsvRows('id,note\r\n1,"row, with ""quotes""\nand newline"\r\n'), [
    ['id', 'note'],
    ['1', 'row, with "quotes"\nand newline'],
  ]);
});

test('rejects malformed quoted CSV input and invalid attendance dates', () => {
  assert.throws(() => parseCsvRows('id,note\n1,"unfinished'), /unclosed quoted field/);
  assert.equal(isValidIsoDate('2026-12-09'), true);
  assert.equal(isValidIsoDate('2026-02-29'), false);
});

test('calculates monthly staff and daily labour wages from payable attendance', () => {
  assert.equal(calculatePayrollBase('STAFF', 26000, 26, 22.5), 22500);
  assert.equal(calculatePayrollBase('LABOUR', 500, 26, 22.5), 11250);
});

test('counts half days and only configured paid leave toward payroll', () => {
  assert.equal(calculatePayableDays(18, 3, 5, 2, 26), 21.5);
  assert.equal(calculatePayableDays(25, 2, 4, 4, 26), 26);
  assert.equal(calculatePayableDays(18, 0, 0, 5, 26), 18);
  assert.throws(() => calculatePayableDays(1, 0, 0, 0, 0), RangeError);
});

test('calculates salary deductions, advances, overtime, and bonus', () => {
  assert.deepEqual(calculateSalaryNet(20000, 500, 1000, 1000, 1500), {
    grossAmount: 21500,
    netAmount: 19000,
  });
  assert.equal(calculateSalaryNet(100, 0, 0, 90, 50).netAmount, 0);
});
