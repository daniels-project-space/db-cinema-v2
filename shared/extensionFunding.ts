export function extensionCardDuePence(request: { priceDelta?: unknown; creditAppliedPence?: unknown; cardDuePence?: unknown }): number | null {
  if (typeof request.priceDelta !== "number" || !Number.isFinite(request.priceDelta) || request.priceDelta < 0) return null;
  const grossPence = Math.round(request.priceDelta * 100);
  if (!Number.isSafeInteger(grossPence) || Math.abs(request.priceDelta * 100 - grossPence) > 0.000001) return null;
  const creditPence = request.creditAppliedPence ?? 0;
  if (typeof creditPence !== "number" || !Number.isSafeInteger(creditPence) || creditPence < 0 || creditPence > grossPence) return null;
  const cardPence = request.cardDuePence ?? grossPence;
  if (typeof cardPence !== "number" || !Number.isSafeInteger(cardPence) || cardPence < 0 || cardPence !== grossPence - creditPence) return null;
  return cardPence;
}

export function extensionFundingSnapshot(request: { priceDelta?: unknown; creditAppliedPence?: unknown; cardDuePence?: unknown; creditReservationId?: unknown; useAccountCredit?: unknown }): string {
  return JSON.stringify([request.priceDelta ?? null, request.creditAppliedPence ?? null, request.cardDuePence ?? null, request.creditReservationId ?? null, request.useAccountCredit ?? null]);
}
