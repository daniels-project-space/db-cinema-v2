export function isFreshCheckoutDeliveryQuote(quote: { ok?: boolean; key?: string; expiresAt?: number } | null | undefined, key: string, now = Date.now()): boolean {
  return quote?.ok === true && quote.key === key && Number.isFinite(quote.expiresAt) && quote.expiresAt! > now;
}
