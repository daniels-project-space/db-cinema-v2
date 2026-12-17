"use client";

import { useSyncExternalStore } from "react";
import { browserCheckoutStorage } from "./checkoutDraft";
import { checkoutBoundPaymentExpiresAt, checkoutBoundPaymentSession } from "./checkoutResume";

const PAYMENT_BINDING_CHANGED = "dbc:checkout-payment-binding";

export function refreshBoundCheckoutPayment() {
  window.dispatchEvent(new Event(PAYMENT_BINDING_CHANGED));
}

function subscribeToCheckoutPayment(refresh: () => void) {
  let timer: number | undefined;
  const check = () => {
    window.clearTimeout(timer);
    refresh();
    const now = Date.now();
    const expiresAt = checkoutBoundPaymentExpiresAt(browserCheckoutStorage(), now);
    if (expiresAt !== null) timer = window.setTimeout(check, expiresAt - now);
  };
  window.addEventListener("pageshow", check);
  window.addEventListener("storage", check);
  window.addEventListener(PAYMENT_BINDING_CHANGED, check);
  document.addEventListener("visibilitychange", check);
  check();
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("pageshow", check);
    window.removeEventListener("storage", check);
    window.removeEventListener(PAYMENT_BINDING_CHANGED, check);
    document.removeEventListener("visibilitychange", check);
  };
}

export function useBoundCheckoutPayment(
  items: Parameters<typeof checkoutBoundPaymentSession>[1],
  membership: Parameters<typeof checkoutBoundPaymentSession>[2],
  promo: string | null,
  scope: string | null,
) {
  return useSyncExternalStore(
    subscribeToCheckoutPayment,
    () => scope ? checkoutBoundPaymentSession(browserCheckoutStorage(), items, membership, promo, scope) : null,
    () => null,
  );
}
