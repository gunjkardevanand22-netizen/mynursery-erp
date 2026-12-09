export function refundableAdvanceBalance(amount: number, appliedAmount: number, refundedAmount: number): number {
  if ([amount, appliedAmount, refundedAmount].some((value) => !Number.isFinite(value) || value < 0)) {
    throw new RangeError('Booking payment amounts must be finite and non-negative.');
  }
  const remaining = Number((amount - appliedAmount - refundedAmount).toFixed(2));
  if (remaining < -0.01) {
    throw new RangeError('Applied payments and refunds exceed the original booking payment.');
  }
  return Math.max(0, remaining);
}
