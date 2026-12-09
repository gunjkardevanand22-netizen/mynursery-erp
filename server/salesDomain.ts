export function assertDiscountWithinAmount(discount: number, amount: number, errorMessage: string): void {
  if (!Number.isFinite(discount) || discount < 0 || !Number.isFinite(amount) || amount < 0) {
    throw new Error('Discount and invoice amounts must be valid non-negative numbers.');
  }
  if (Math.round(discount * 100) > Math.round(amount * 100)) {
    throw new Error(errorMessage);
  }
}

export function assertSalesReturnWithinBalance({
  requestedQuantity,
  previouslyReturnedQuantity,
  soldQuantity,
  refundAmount,
  previouslyRefundedAmount,
  saleItemTotal,
  remainingInvoiceTotal,
}: {
  requestedQuantity: number;
  previouslyReturnedQuantity: number;
  soldQuantity: number;
  refundAmount: number;
  previouslyRefundedAmount: number;
  saleItemTotal: number;
  remainingInvoiceTotal: number;
}): void {
  if (
    !Number.isFinite(requestedQuantity) ||
    requestedQuantity <= 0 ||
    !Number.isFinite(previouslyReturnedQuantity) ||
    previouslyReturnedQuantity < 0 ||
    !Number.isFinite(soldQuantity) ||
    soldQuantity <= 0 ||
    !Number.isFinite(refundAmount) ||
    refundAmount < 0 ||
    !Number.isFinite(previouslyRefundedAmount) ||
    previouslyRefundedAmount < 0 ||
    !Number.isFinite(saleItemTotal) ||
    saleItemTotal < 0 ||
    !Number.isFinite(remainingInvoiceTotal) ||
    remainingInvoiceTotal < 0
  ) {
    throw new Error('Return quantities and refund amount must be valid non-negative numbers.');
  }
  if (requestedQuantity > soldQuantity - previouslyReturnedQuantity + 0.0001) {
    throw new Error('Return quantity exceeds the remaining quantity sold on this invoice item.');
  }
  const cumulativeReturnedQuantity = Math.min(soldQuantity, previouslyReturnedQuantity + requestedQuantity);
  const maximumRefundCents = Math.round((saleItemTotal * cumulativeReturnedQuantity / soldQuantity) * 100);
  const remainingItemRefundCents = Math.max(0, maximumRefundCents - Math.round(previouslyRefundedAmount * 100));
  if (Math.round(refundAmount * 100) > remainingItemRefundCents) {
    throw new Error('Refund exceeds the amount attributable to returned items.');
  }
  if (Math.round(refundAmount * 100) > Math.round(remainingInvoiceTotal * 100)) {
    throw new Error('Refund exceeds the remaining invoice amount.');
  }
}
