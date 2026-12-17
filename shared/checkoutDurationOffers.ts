export function checkoutDurationUpsellDays(days: number, extendedDays: number | null): 3 | 7 | null {
  if (days === 2 && extendedDays === 3) return 3;
  if (days === 6 && extendedDays === 7) return 7;
  return null;
}

export function checkoutDurationNudgeDays(
  eligibleDays: 3 | 7 | null,
  canQuote: boolean,
  baselineQuoteReady: boolean,
  hasPreview: boolean,
  busy: boolean,
  hasError: boolean,
): 3 | 7 | null {
  if (!canQuote || !baselineQuoteReady || hasPreview || busy || hasError) return null;
  return eligibleDays;
}
