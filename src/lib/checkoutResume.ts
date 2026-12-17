import { checkoutDraftKey, readCheckoutDraft } from "./checkoutDraft";
import { clearCheckoutAnalyticsAttempt } from "./checkoutAnalyticsAttempt";
import { isStripeCheckoutReference } from "../../shared/stripeCheckoutReference";

type Storage = Pick<globalThis.Storage, "getItem" | "setItem"> & Partial<Pick<globalThis.Storage, "removeItem">>;
type Line = { key?: string; listingId: string; start: string; end: string; pickupTime?: string; returnTime?: string; offerType?: string };
const KEY = "dbc_checkout_resume_v1";
const PAYMENT_KEY = "dbc_checkout_payment_v1";
const TTL = 24 * 60 * 60 * 1000;

export function checkoutBasketFingerprint(items: Line[]) {
  return JSON.stringify(items.map(({ key, listingId, start, end, pickupTime, returnTime, offerType }) => [key ?? "", listingId, start, end, pickupTime ?? "", returnTime ?? "", offerType ?? ""]).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))));
}

export function checkoutPaymentFingerprint(items: Line[], membership: { tier: string; intro: string } | null, promo: string | null, scope: string) {
  return JSON.stringify({ basket: checkoutBasketFingerprint(items), membership: membership ? { tier: membership.tier, intro: membership.intro } : null, promo, scope });
}

export function assertCheckoutPricingSnapshot(items: Line[], membership: { tier: string; intro: string } | null, promo: string | null, scope: string | null, expected: string) {
  if (!scope || checkoutPaymentFingerprint(items, membership, promo, scope) !== expected) throw Error("Your pricing options changed. Check the dates again.");
}

export function markCheckoutStarted(storage: Storage | null, scope: string, items: Line[], now = Date.now()) {
  if (!items.length) return;
  try { storage?.setItem(KEY, JSON.stringify({ scope, basket: checkoutBasketFingerprint(items), savedAt: now })); } catch {}
}

export function clearCheckoutResume(storage: Storage | null) {
  try { storage?.removeItem?.(KEY); } catch {}
  clearCheckoutAnalyticsAttempt(storage);
}

export function bindCheckoutPayment(storage: Storage | null, sessionId: string, items: Line[], membership: { tier: string; intro: string } | null, promo: string | null, scope: string, now = Date.now()) {
  if (!storage?.removeItem) return;
  try {
    storage.removeItem(PAYMENT_KEY);
    if (sessionId && items.length && scope) storage.setItem(PAYMENT_KEY, JSON.stringify({ sessionId, basket: checkoutPaymentFingerprint(items, membership, promo, scope), scope, draft: storage.getItem(checkoutDraftKey(scope)), savedAt: now }));
  } catch {}
}

export function checkoutPaymentBasket(storage: Storage | null, sessionId: string, now = Date.now(), scope?: string): string | null {
  try {
    const binding = JSON.parse(storage?.getItem(PAYMENT_KEY) ?? "null");
    if (binding?.sessionId !== sessionId || typeof binding.basket !== "string" || binding.basket.length > 100000 ||
      !Number.isSafeInteger(binding.savedAt) || binding.savedAt > now + 60000 || now - binding.savedAt > TTL) return null;
    if (scope === undefined) return binding.basket;

    const bindingScope = binding.scope === undefined ? JSON.parse(binding.basket)?.scope : binding.scope;
    return bindingScope === scope ? binding.basket : null;
  } catch { return null; }
}

export function checkoutBoundPaymentSession(storage: Storage | null, items: Line[], membership: { tier: string; intro: string } | null, promo: string | null, scope: string, now = Date.now()): string | null {
  try {
    const binding = JSON.parse(storage?.getItem(PAYMENT_KEY) ?? "null");
    if (!isStripeCheckoutReference(binding?.sessionId)) return null;
    return checkoutPaymentBasket(storage, binding.sessionId, now) === checkoutPaymentFingerprint(items, membership, promo, scope) ? binding.sessionId : null;
  } catch { return null; }
}

export function checkoutBoundPaymentExpiresAt(storage: Storage | null, now = Date.now()): number | null {
  try {
    const binding = JSON.parse(storage?.getItem(PAYMENT_KEY) ?? "null");
    if (typeof binding?.sessionId !== "string" || checkoutPaymentBasket(storage, binding.sessionId, now) === null) return null;
    return binding.savedAt + TTL + 1;
  } catch { return null; }
}

export function clearCheckoutPayment(storage: Storage | null) {
  try { storage?.removeItem?.(PAYMENT_KEY); } catch {}
}

export function clearTerminalCheckoutPayment(storage: Storage | null, sessionId: string, now = Date.now(), scope?: string) {
  if (checkoutPaymentBasket(storage, sessionId, now, scope) === null) return false;
  clearCheckoutPayment(storage);
  return true;
}

export function clearPaidCheckoutDraft(storage: Storage | null, sessionId: string, scope: string, now = Date.now()) {
  if (!storage?.removeItem || !checkoutPaymentBasket(storage, sessionId, now)) return;
  try {
    const binding = JSON.parse(storage.getItem(PAYMENT_KEY) ?? "null");
    const key = checkoutDraftKey(scope);
    if (binding.scope === scope && typeof binding.draft === "string" && storage.getItem(key) === binding.draft) storage.removeItem(key);
  } catch {}
}

export function canResumeCheckout(storage: Storage | null, scope: string, items: Line[], now = Date.now()) {
  if (!storage || !items.length) return false;
  try {
    const marker = JSON.parse(storage.getItem(KEY) ?? "null");
    return marker?.scope === scope && marker.basket === checkoutBasketFingerprint(items) &&
      Number.isSafeInteger(marker.savedAt) && marker.savedAt <= now + 60000 && now - marker.savedAt <= TTL &&
      readCheckoutDraft(storage, scope, "", now) !== null;
  } catch { return false; }
}

export function checkoutResumeExpiresAt(storage: Storage | null, scope: string, items: Line[], now = Date.now()): number | null {
  if (!canResumeCheckout(storage, scope, items, now)) return null;
  try {
    const marker = JSON.parse(storage!.getItem(KEY) ?? "null");
    const draft = JSON.parse(storage!.getItem(checkoutDraftKey(scope)) ?? "null");
    return Math.min(marker.savedAt, draft.savedAt) + TTL + 1;
  } catch { return null; }
}
