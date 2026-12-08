import { RENTAL_CHECKOUT_PAUSED_MESSAGE } from "./checkoutQuoteGate";

export const DELIVERY_QUOTE_CHANGED = "DELIVERY_QUOTE_CHANGED";
export const DELIVERY_QUOTE_UNAVAILABLE = "DELIVERY_QUOTE_UNAVAILABLE";
export const DELIVERY_ADDRESS_MISMATCH = "DELIVERY_ADDRESS_MISMATCH";
export const CHECKOUT_LISTING_UNAVAILABLE = "CHECKOUT_LISTING_UNAVAILABLE";
export const CHECKOUT_PROMO_UNAVAILABLE = "CHECKOUT_PROMO_UNAVAILABLE";
export const CHECKOUT_PROMO_UNAVAILABLE_MESSAGE = "This code can’t be applied to this checkout.";

export function unavailableCheckoutListingIndices(error: unknown, lineCount: number): number[] {
  if (!error || typeof error !== "object" || !("data" in error)) return [];
  const { data } = error;
  if (!data || typeof data !== "object" || !("code" in data) || data.code !== CHECKOUT_LISTING_UNAVAILABLE ||
      !("lineIndices" in data) || !Array.isArray(data.lineIndices)) return [];
  return [...new Set(data.lineIndices.filter((index): index is number =>
    typeof index === "number" && Number.isSafeInteger(index) && index >= 0 && index < lineCount))];
}

export function checkoutQuoteError(error: unknown, fallback: string): string {
  if (typeof error === "object" && error !== null && "data" in error) {
    const data = error.data;
    if (typeof data === "object" && data !== null && "code" in data && data.code === CHECKOUT_PROMO_UNAVAILABLE) {
      return CHECKOUT_PROMO_UNAVAILABLE_MESSAGE;
    }
    if (typeof data === "object" && data !== null && "code" in data && data.code === "PICKUP_TIME_PASSED") {
      return "The pickup time has passed. Choose a future date or time.";
    }
    if (typeof data === "object" && data !== null && "code" in data && data.code === "CHECKOUT_PAUSED") {
      return RENTAL_CHECKOUT_PAUSED_MESSAGE;
    }
    if (typeof data === "object" && data !== null && "message" in data && typeof data.message === "string") {
      if (/^\[CONVEX [A-Z]\([^)]*\)\](?:\s+\[Request ID:[^\]]+\])?\s+Server Error Called by client$/i.test(data.message.trim())) {
        return fallback;
      }
      return data.message;
    }
  }
  if (error instanceof Error) {
    if (/^\[CONVEX [A-Z]\([^)]*\)\](?:\s+\[Request ID:[^\]]+\])?\s+Server Error Called by client$/i.test(error.message.trim())) {
      return fallback;
    }
    return error.message;
  }
  return fallback;
}
