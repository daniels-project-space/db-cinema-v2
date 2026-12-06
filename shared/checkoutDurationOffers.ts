export function checkoutDurationUpsellDays(days: number): 3 | 7 | null {
  if (days === 2) return 3;
  if (days === 6) return 7;
  return null;
}

export function checkoutDurationNudgeDays(
  days: number,
  canQuote: boolean,
  hasPreview: boolean,
  busy: boolean,
  hasError: boolean,
): 3 | 7 | null {
  if (!canQuote || hasPreview || busy || hasError) return null;
  return checkoutDurationUpsellDays(days);
}
