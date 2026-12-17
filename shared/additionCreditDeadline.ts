export function additionCreditChoiceAvailable(createdAt: number, now: number, rentalPence: number, securityPence: number, availableCreditPence: number): boolean {
  if (![createdAt, now, rentalPence, securityPence, availableCreditPence].every(Number.isSafeInteger) || rentalPence <= 0 || securityPence < 0 || availableCreditPence < 0) return false;
  const cardDuePence = rentalPence + securityPence - Math.min(rentalPence, availableCreditPence);
  return now < createdAt + (cardDuePence === 0 ? 24 : 23.5) * 3600000;
}
export function additionCheckoutExpiresAt(createdAt: number): number {
  return Math.floor(createdAt / 1000) * 1000 + 24 * 3600000;
}
