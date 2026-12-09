export function isValidIdempotencyKey(value: string): boolean {
  return /^[A-Za-z0-9._:-]{8,128}$/.test(value);
}

export function isValidPaymentAmount(value: number): boolean {
  const cents = Math.round(value * 100);
  return Number.isFinite(value) && value > 0 && Number.isSafeInteger(cents) &&
    Math.abs(value * 100 - cents) < 0.000001;
}
