import { RENTAL_CHECKOUT_PAUSED_MESSAGE } from "./checkoutQuoteGate";

export const DELIVERY_QUOTE_CHANGED = "DELIVERY_QUOTE_CHANGED";
export const DELIVERY_QUOTE_UNAVAILABLE = "DELIVERY_QUOTE_UNAVAILABLE";
export const DELIVERY_ADDRESS_MISMATCH = "DELIVERY_ADDRESS_MISMATCH";
export const CHECKOUT_LISTING_UNAVAILABLE = "CHECKOUT_LISTING_UNAVAILABLE";
export const CHECKOUT_PROMO_UNAVAILABLE = "CHECKOUT_PROMO_UNAVAILABLE";
export const COMPONENT_QUOTE_DISABLED = "COMPONENT_QUOTE_DISABLED";
export const COMPONENT_QUOTE_RATE_LIMITED = "COMPONENT_QUOTE_RATE_LIMITED";
export const CHECKOUT_PROMO_UNAVAILABLE_MESSAGE = "This code can’t be applied to this checkout.";
export const RENTAL_PAYMENT_UNAVAILABLE = "RENTAL_PAYMENT_UNAVAILABLE";
export const RENTAL_CONFIRMATION_UNAVAILABLE = "RENTAL_CONFIRMATION_UNAVAILABLE";
export const RENTAL_PAYMENT_UNAVAILABLE_MESSAGE = "Card checkout is temporarily unavailable. Your basket is saved. Please try again later.";
export const RENTAL_CONFIRMATION_UNAVAILABLE_MESSAGE = "We can’t send rental confirmations right now. Your basket is saved. Please try again later.";
const convexServerError = /^\[CONVEX [A-Z]\([^)]*\)\](?:\s+\[Request ID:[^\]]+\])?\s+Server Error(?:\s|$)/i;

export function componentQuoteAvailabilityError(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("data" in error)) return null;
  const { data } = error;
  if (!data || typeof data !== "object" || !("code" in data)) return null;
  if (data.code === COMPONENT_QUOTE_DISABLED) return "Kit change quotes are unavailable online. Decline this change to see other options.";
  if (data.code === COMPONENT_QUOTE_RATE_LIMITED) return "Too many kit quote requests. Wait a moment and try again.";
  return null;
}

/** An opaque Convex error cannot prove that a write did not commit. */
export function checkoutActionOutcomeUnknown(error: unknown): boolean {
  if (checkoutActionLostResponse(error)) return true;
  if (typeof error !== "object" || error === null) return false;
  const data = "data" in error ? error.data : undefined;
  if (typeof data === "object" && data !== null) {
    if ("code" in data && typeof data.code === "string") return false;
    if ("message" in data && typeof data.message === "string" && convexServerError.test(data.message.trim())) return true;
  }
  return error instanceof Error && convexServerError.test(error.message.trim());
}

/** An action that lost its connection may have completed on the server. */
export function checkoutActionLostResponse(error: unknown): boolean {
  return error instanceof Error && /(?:^|\] )Connection lost while action was in flight(?:\n|$)/.test(error.message);
}

export function checkoutQuoteCanRetry(error: unknown): boolean {
  if (!error || typeof error !== "object" || !("data" in error) || error.data == null) return true;
  const { data } = error;
  if (typeof data !== "object") return false;
  if ("code" in data && typeof data.code === "string") return data.code === "STOCK_CHECK_UNAVAILABLE";
  return "message" in data && typeof data.message === "string" && convexServerError.test(data.message.trim());
}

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
    if (typeof data === "object" && data !== null && "code" in data) {
      if (data.code === RENTAL_PAYMENT_UNAVAILABLE) return RENTAL_PAYMENT_UNAVAILABLE_MESSAGE;
      if (data.code === RENTAL_CONFIRMATION_UNAVAILABLE) return RENTAL_CONFIRMATION_UNAVAILABLE_MESSAGE;
    }
    if (typeof data === "object" && data !== null && "message" in data && typeof data.message === "string") {
      return convexServerError.test(data.message.trim()) ? fallback : data.message;
    }
  }
  if (error instanceof Error) {
    return checkoutActionLostResponse(error) || convexServerError.test(error.message.trim()) ? fallback : error.message;
  }
  return fallback;
}
