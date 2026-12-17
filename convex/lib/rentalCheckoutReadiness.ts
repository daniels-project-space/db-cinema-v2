import { RENTAL_DRAFT_RELEASE_READY } from "../../shared/rentalAgreementRelease";
import { isBusinessSender, rentalReplyDomain } from "../../shared/businessEmail";
import { checkoutStockAuthorityAvailable } from "./rentalSwapAuthority";

export function rentalCheckoutReady(acceptingOrders: boolean): boolean {
  return process.env.RENTAL_CHECKOUT_ENABLED === "true" && acceptingOrders && RENTAL_DRAFT_RELEASE_READY &&
    checkoutStockAuthorityAvailable() && !!rentalReplyDomain(process.env.INBOUND_REPLY_ADDRESS);
}

export function rentalVerificationConfigured() {
  const { DIDIT_API_KEY, DIDIT_WORKFLOW_ID, DIDIT_WEBHOOK_SECRET, DIDIT_APPLICATION_ID, DIDIT_ENVIRONMENT } = process.env;
  return Boolean(DIDIT_API_KEY?.trim() && DIDIT_WORKFLOW_ID?.trim() && DIDIT_WEBHOOK_SECRET?.trim() &&
    DIDIT_APPLICATION_ID?.trim() && (DIDIT_ENVIRONMENT === "sandbox" || DIDIT_ENVIRONMENT === "live"));
}

export function rentalPaymentConfiguration() {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  const configurationId = process.env.STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID?.trim();
  const environment = process.env.DIDIT_ENVIRONMENT;
  if (!key || !configurationId || !process.env.STRIPE_WEBHOOK_SECRET?.trim()) return null;
  if ((/^(sk|rk|rkcs)_live_/.test(key) && environment !== "live") ||
      (/^(sk|rk|rkcs)_test_/.test(key) && environment !== "sandbox")) return null;
  return configurationId;
}

export function rentalReceiptOrigin(): string | null {
  if (process.env.BUSINESS_VAT_REGISTERED === "true" || !process.env.INVOICE_SECRET?.trim() ||
      !process.env.BUSINESS_LEGAL_NAME?.trim() || !process.env.BUSINESS_INVOICE_ADDRESS?.trim() ||
      !rentalReplyDomain(process.env.INBOUND_REPLY_ADDRESS)) return null;

  const configured = process.env.APP_URL?.trim();
  if (!configured || !/^https?:\/\/[^\s/?#\\]+\/?$/i.test(configured)) return null;
  try {
    const url = new URL(configured);
    if (url.username || url.password) return null;
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    // The local hosted Stripe test relays through loopback. A live rental must
    // have an HTTPS return origin that the renter and receipt worker can reach.
    if (loopback && process.env.DIDIT_ENVIRONMENT !== "sandbox") return null;
    if (!loopback && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function rentalReceiptConfigured() {
  return rentalReceiptOrigin() !== null;
}

export function rentalMailConfiguration() {
  return {
    resendReady: Boolean(process.env.RESEND_API_KEY?.trim()) && isBusinessSender(process.env.RESEND_FROM),
    privateVerificationEnabled: process.env.PRIVATE_VERIFICATION_EMAIL_ENABLED === "true",
  };
}

export function checkoutMailTransportReadiness(input: {
  gmailReady: boolean;
  resendReady: boolean;
  privateVerificationEnabled: boolean;
}) {
  const anyApprovedTransport = input.gmailReady || input.resendReady;
  return {
    confirmation: anyApprovedTransport,
    paidVerification: input.privateVerificationEnabled ? input.gmailReady : anyApprovedTransport,
  };
}
