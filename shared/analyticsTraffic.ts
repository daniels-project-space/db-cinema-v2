/** Reserved session namespace used by all browser event callers. No user data. */
export const EXCLUDED_ANALYTICS_PREFIX = "excluded:";
export const CHECKOUT_ATTEMPT_PREFIX = "checkout-attempt:";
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

/** Positive automation signals only: ordinary browsers remain counted. */
export function isAutomatedBrowser(userAgent: string, webdriver: boolean): boolean {
  return webdriver || /bot\b|crawler|spider|headlesschrome|phantomjs|lighthouse|pagespeed|facebookexternalhit|slurp|bingpreview|curl\/|wget\/|python-requests|playwright|puppeteer|selenium|uptimerobot|pingdom|monitoring/i.test(userAgent);
}
