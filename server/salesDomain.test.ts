import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDiscountWithinAmount, assertSalesReturnWithinBalance } from './salesDomain.ts';

test('allows invoice discounts up to the amount due', () => {
  assert.doesNotThrow(() => assertDiscountWithinAmount(10, 10, 'Discount exceeds amount.'));
});

test('rejects line or bill discounts larger than the corresponding amount', () => {
  assert.throws(
    () => assertDiscountWithinAmount(10.01, 10, 'Discount exceeds amount.'),
    /Discount exceeds amount/
  );
});

test('allows returns within remaining sold quantity and invoice balance', () => {
  assert.doesNotThrow(() => assertSalesReturnWithinBalance({
    requestedQuantity: 3,
    previouslyReturnedQuantity: 2,
    soldQuantity: 5,
    refundAmount: 25,
    previouslyRefundedAmount: 10,
    saleItemTotal: 50,
    remainingInvoiceTotal: 100,
  }));
});

test('rejects cumulative returns beyond sold quantity or remaining invoice total', () => {
  assert.throws(
    () => assertSalesReturnWithinBalance({
      requestedQuantity: 1,
      previouslyReturnedQuantity: 2,
      soldQuantity: 2,
      refundAmount: 0,
      previouslyRefundedAmount: 0,
      saleItemTotal: 20,
      remainingInvoiceTotal: 100,
    }),
    /remaining quantity sold/
  );
  assert.throws(
    () => assertSalesReturnWithinBalance({
      requestedQuantity: 1,
      previouslyReturnedQuantity: 0,
      soldQuantity: 2,
      refundAmount: 10.01,
      previouslyRefundedAmount: 0,
      saleItemTotal: 20,
      remainingInvoiceTotal: 10,
    }),
    /amount attributable to returned items/
  );
  assert.throws(
    () => assertSalesReturnWithinBalance({
      requestedQuantity: 1,
      previouslyReturnedQuantity: 0,
      soldQuantity: 2,
      refundAmount: 10,
      previouslyRefundedAmount: 0,
      saleItemTotal: 20,
      remainingInvoiceTotal: 9.99,
    }),
    /remaining invoice amount/
  );
});
