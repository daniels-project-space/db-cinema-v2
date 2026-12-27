import { CHECKOUT_QUOTE_PROOF_LIFETIME_MS } from "../../shared/checkoutQuoteGate";

export type QuoteRequestTime = { wall: number; monotonic: number };

export function quoteProofRefreshDelay(requestedAt: QuoteRequestTime) {
  // Measure from request start rather than comparing the server timestamp to
  // the browser clock. Allow for transport and for tabs suspended during sleep.
  const elapsed = Math.max(Date.now() - requestedAt.wall, performance.now() - requestedAt.monotonic);
  return CHECKOUT_QUOTE_PROOF_LIFETIME_MS - 60_000 - elapsed;
}
