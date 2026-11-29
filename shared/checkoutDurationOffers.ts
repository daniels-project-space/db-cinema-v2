export function checkoutDurationUpsellDays(days: number): 3 | 7 | null {
  if (days === 2) return 3;
  if (days === 6) return 7;
  return null;
}
