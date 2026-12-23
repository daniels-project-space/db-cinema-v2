/** Reserved session namespace used by all browser event callers. No user data. */
export const EXCLUDED_ANALYTICS_PREFIX = "excluded:";
export const CHECKOUT_ATTEMPT_PREFIX = "checkout-attempt:";
export const COMPLETE_SEARCH_HIT = "search_with_results";
export const COMPLETE_SEARCH_MISS = "search_without_results";
export const COMPLETE_SEARCH_FILTERED = "search_filtered_without_results";

export function isAnalyticsTextSearch(type: string) {
  return type === "search" || type === "search_no_results" || type === COMPLETE_SEARCH_HIT || type === COMPLETE_SEARCH_MISS || type === COMPLETE_SEARCH_FILTERED;
}
export const checkoutStages = {
  checkout_opened: "Checkout opened",
  checkout_form_ready: "Details & agreements complete",
  checkout_start: "Payment requested",
  checkout_failure: "Payment could not start",
  payment_redirect: "Handed to payment provider",
  checkout_payment_recovered: "Existing payment recovered",
} as const;
export type CheckoutStage = keyof typeof checkoutStages;

export function isCheckoutStage(value: string): value is CheckoutStage {
  return Object.prototype.hasOwnProperty.call(checkoutStages, value);
}

export function isCheckoutAttemptId(value: string): boolean {
  return /^checkout-attempt:[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
}

export function isExcludedAnalyticsEvent(event: { sessionId?: string; path?: string }): boolean {
  return !!event.sessionId?.startsWith(EXCLUDED_ANALYTICS_PREFIX) || /^\/admin(?:\/|$)/.test(event.path ?? "");
}

/** Search boxes can receive pasted contact details; never persist those as demand terms. */
export function isSensitiveAnalyticsSearchTerm(value: string): boolean {
  if (/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(value)) return true;
  for (const match of value.matchAll(/\+?\d[\d\s().-]{6,}\d/g)) {
    if ((match[0].match(/\d/g)?.length ?? 0) >= 8) return true;
  }
  return false;
}

/** Positive automation signals only: ordinary browsers remain counted. */
export function isAutomatedBrowser(userAgent: string, webdriver: boolean): boolean {
  return webdriver || /bot\b|crawler|spider|headlesschrome|phantomjs|lighthouse|pagespeed|facebookexternalhit|slurp|bingpreview|curl\/|wget\/|python-requests|playwright|puppeteer|selenium|uptimerobot|pingdom|monitoring/i.test(userAgent);
}
