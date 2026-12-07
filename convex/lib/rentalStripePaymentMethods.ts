import type Stripe from "stripe";

type ExcludedMethods = NonNullable<Stripe.Checkout.SessionCreateParams["excluded_payment_method_types"]>;
// Stripe exposes these network settings separately, but Checkout reports them as card.
const cardNetworkSettings = new Set(["card", "cartes_bancaires", "jcb"]);

export function rentalCardMethodExclusions(configuration: Stripe.PaymentMethodConfiguration): ExcludedMethods {
  if (!configuration.active || configuration.card?.display_preference?.value !== "on" ||
      configuration.apple_pay?.display_preference?.value !== "off" ||
      configuration.google_pay?.display_preference?.value !== "off" ||
      configuration.link?.display_preference?.value !== "off") {
    throw new Error("Rental payment configuration must use a reusable card. Please contact us before paying.");
  }

  // Keep the configuration's wallet settings while excluding every enabled
  // non-card method. Stripe's effective methods are checked before exposing a URL.
  return Object.entries(configuration)
    .filter(([method, setting]) => !cardNetworkSettings.has(method) && setting?.display_preference?.value === "on")
    .map(([method]) => method as ExcludedMethods[number])
    .sort();
}

export function isCardOnlyRentalSession(session: Stripe.Checkout.Session): boolean {
  return session.payment_method_types?.length === 1 && session.payment_method_types[0] === "card";
}
