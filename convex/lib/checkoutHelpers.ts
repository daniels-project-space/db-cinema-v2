import type Stripe from "stripe";
import { ConvexError } from "convex/values";
import { londonFormatter } from "../../shared/londonTime";
import { checkoutSessionState } from "./checkoutSessionRecovery";
import { toPence as pence } from "./pricing";

const deliveryDate = londonFormatter("en-GB", { day: "numeric", month: "short" });

export const deliveryPeriod = (start: number, end: number) => start === end
  ? deliveryDate.format(new Date(start))
  : `${deliveryDate.format(new Date(start))}–${deliveryDate.format(new Date(end))}`;

/** Map a Stripe subscription back to one of our tier keys: price lookup_key (dbc_member_<key>,
 *  set by ensurePrice) first, then subscription metadata, then the monthly amount as a fallback. */
export function tierKeyFromSub(sub: Stripe.Subscription): string | undefined {
  const price = sub.items?.data?.[0]?.price;
  const lk = price?.lookup_key ?? undefined;
  if (lk && lk.startsWith("dbc_member_v5_")) return lk.slice("dbc_member_v5_".length);
  if (lk && lk.startsWith("dbc_member_")) return lk.slice("dbc_member_".length);
  const meta = sub.metadata?.membershipTier;
  if (meta) return meta;
  const amt = price?.unit_amount ?? 0;
  return amt >= 9900 ? "studio" : amt >= 4900 ? "pro" : amt >= 1900 ? "plus" : undefined;
}

export function checkoutCompleted(session: Stripe.Checkout.Session) {
  return checkoutSessionState(session) === "paid";
}

export function checkoutStockRejected(message: string, lineIndex?: number) {
  return new ConvexError({ code: "CHECKOUT_STOCK_REJECTED", freshAcceptanceRequired: true, message, ...(lineIndex !== undefined ? { lineIndex } : {}) });
}

export function checkoutTermsChanged(message: string) {
  return new ConvexError({ code: "CHECKOUT_TERMS_CHANGED", freshAcceptanceRequired: true, message });
}

export function membershipCheckoutPending() {
  return new ConvexError({ code: "MEMBERSHIP_CHECKOUT_PENDING", message: "Stripe is still resolving this membership checkout. Please do not pay again." });
}

export function checkoutOrigin(origin: string) {
  const configured = new URL(process.env.APP_URL ?? "https://dbcinemarentals.com").origin;
  const requested = new URL(origin).origin;
  if (requested !== configured && !(/^(sk|rk|rkcs)_test_/.test(process.env.STRIPE_SECRET_KEY??"") && /^https?:\/\/localhost(?::\d+)?$/.test(requested))) throw Error("Invalid checkout origin.");
  return requested;
}

export function observedHoldAmounts(b: any, hold: Stripe.PaymentIntent | null) {
  if (!hold || !["requires_capture", "succeeded"].includes(hold.status)) return { available: 0, uncaptured: 0 };
  const value = hold.status === "requires_capture" ? hold.amount_capturable : hold.amount_received;
  if (!Number.isSafeInteger(value) || value < 0) throw Error("The provider returned an invalid security balance");
  const available = Math.min(b.depositHoldAmount ?? 0, value / 100);
  return { available, uncaptured: hold.status === "requires_capture" ? available : 0 };
}

/** Ledger failures never drop a signed event; the branch-level guards still dedupe. */
export const stripeEventId = (id: unknown): id is string => typeof id === "string" && /^evt_[A-Za-z0-9_]{1,200}$/.test(id);

export function cancellationSources(b: any, originalIntentId: string | null) {
 return b.paymentSources?.length ? b.paymentSources : originalIntentId ? [{paymentIntentId:originalIntentId,securityPence:pence(b.depositAmount)}] : [];
}
