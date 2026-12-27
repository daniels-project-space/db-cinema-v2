import { ConvexError } from "convex/values";

/** Renter-facing backend failures. Convex hides plain Error text in production
 *  ("Server Error"), so renter paths throw these codes instead. The UI shows
 *  data.message; data.detail keeps the original technical reason for logs. */
export const RENTER_ERROR_MESSAGES = {
  BASKET_INVALID: "Something in your basket is out of date. Refresh the page, check your items and dates, then try again.",
  BASKET_CHECKOUT_UNAVAILABLE: "Basket checkout is unavailable right now. Your basket is saved; refresh and try again.",
  RENTAL_TIME_INVALID: "Choose a valid pickup and return time, then try again.",
  CHECKOUT_DETAILS_INVALID: "Some checkout details need fixing. Check the highlighted fields and try again.",
  AGREEMENT_REQUIRED: "Please sign the rental agreement to continue.",
  SIGN_IN_REQUIRED: "Sign in to continue.",
  DELIVERY_PREVIEW_UNAVAILABLE: "The delivery price preview is unavailable. Refresh it and try again.",
  REPLACEMENT_UNAVAILABLE: "This replacement can’t be booked online. Review your basket and start a fresh checkout.",
  CART_SHARE_FAILED: "Your cart is saved, but we couldn’t send it. Please try again.",
} as const;

export type RenterErrorCode = keyof typeof RENTER_ERROR_MESSAGES;

export function renterError(code: RenterErrorCode, message: string = RENTER_ERROR_MESSAGES[code], detail?: string) {
  return new ConvexError({ code, message, ...(detail && detail !== message ? { detail } : {}) });
}

export function isRenterErrorCode(code: unknown): code is RenterErrorCode {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(RENTER_ERROR_MESSAGES, code);
}

/** Plain-English copy for a typed renter error, or null for anything else. */
export function renterErrorMessage(error: unknown): string | null {
  const data = error && typeof error === "object" && "data" in error ? (error as { data: unknown }).data : null;
  if (!data || typeof data !== "object" || !("code" in data) || !isRenterErrorCode(data.code)) return null;
  return "message" in data && typeof data.message === "string" && data.message.trim() ? data.message : RENTER_ERROR_MESSAGES[data.code];
}
