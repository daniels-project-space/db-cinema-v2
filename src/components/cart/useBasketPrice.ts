"use client";
import { useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { rentalDayMs as dayMs } from "@/lib/dates";
import { useCart } from "./CartProvider";
import { useAccount } from "../account/AccountProvider";
import { useLondonRentalDay } from "./useLondonRentalDay";
import { accountPricingContext, shouldResetMembershipPreference, membershipOfferContext, membershipRecommendationPreview } from "../../../shared/membershipSelection";
import { checkoutQuoteError, unavailableCheckoutListingIndices } from "../../../shared/checkoutQuoteError";
import { quoteWhileRentalCheckoutEnabled } from "../../../shared/checkoutQuoteGate";
export function useBasketPrice(enabled = false, resetPreference = true, pickupTime = "", returnTime = "") {
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const rentalDay = useLondonRentalDay();
  const cart = useCart(),
    account = useAccount(),
    priceQuote = useAction(api.checkout.priceQuote);
  const [result, setResult] = useState<{
      key: string;
      offerContext: string;
      quote: Awaited<ReturnType<typeof priceQuote>>;
    } | null>(null),
    [failure, setFailure] = useState<{ key: string; message: string; unavailableListingIndices: number[] } | null>(null);
  const args = {
    items: cart.items.map((i) => ({
      listingId: i.listingId as any,
      title: i.title,
      start: dayMs(i.start),
      end: dayMs(i.end),
      pickupTime: i.pickupTime || pickupTime || undefined,
      returnTime: i.returnTime || returnTime || undefined,
      qty: 1,
      total: i.total,
      deposit: i.deposit,
      offerType: i.offerType,
    })),
    customerEmail: account.me?.email ?? "",
    token: account.token && account.me ? account.token : undefined,
    selectedMembership: cart.membership
      ? { tier: cart.membership.tier, intro: cart.membership.intro }
      : undefined,
    fulfilment: "pickup" as const,
    promoCode: cart.promo ?? undefined,
    protection: "verify" as const,
  };
  const key = JSON.stringify({ args, account: accountPricingContext(account.me), rentalDay });
  const currentFailure = enabled && failure?.key === key ? failure : null;
  const error = currentFailure?.message ?? null;
  const offerContext = membershipOfferContext({ ...args, account: accountPricingContext(account.me) });
  useEffect(() => {
    if (!enabled || !args.items.length) {
      setFailure(null);
      return;
    }
    let cancelled = false;
    setFailure(null);
    const timer = setTimeout(() => {
      void quoteWhileRentalCheckoutEnabled(enabledRef.current, () => priceQuote(args))
        .then((quote) => {
          if (!cancelled) {
            setResult({ key, offerContext, quote });
            if (resetPreference && shouldResetMembershipPreference(cart.membership, quote)) {
              cart.setMembership(null);
              return;
            }
          }
        })
        .catch((e) => {
          if (!cancelled) setFailure({
            key,
            message: checkoutQuoteError(e, "Could not refresh basket pricing."),
            unavailableListingIndices: unavailableCheckoutListingIndices(e, args.items.length),
          });
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, enabled, priceQuote, resetPreference]);
  return {
    quote: enabled && result?.key === key ? result.quote : null,
    recommendations: enabled && result ? membershipRecommendationPreview({
      offerContext: result.offerContext, recommendations: result.quote.recommendations,
    }, offerContext, !!error) : undefined,
    error,
    unavailableListingIndices: currentFailure?.unavailableListingIndices ?? [],
    loading: enabled && !!cart.items.length && result?.key !== key && !error,
  };
}
