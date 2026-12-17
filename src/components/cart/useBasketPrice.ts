"use client";
import { useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@cvx/_generated/api";
import { rentalDayMs as dayMs } from "@/lib/dates";
import { useCart } from "./CartProvider";
import { useAccount } from "../account/AccountProvider";
import { useLondonRentalDay } from "./useLondonRentalDay";
import { accountPricingContext, shouldResetMembershipPreference, membershipOfferContext, membershipRecommendationPreview } from "../../../shared/membershipSelection";
import { checkoutQuoteCanRetry, checkoutQuoteError, unavailableCheckoutListingIndices } from "../../../shared/checkoutQuoteError";
import { quoteWhileRentalCheckoutEnabled, RENTAL_CHECKOUT_PAUSED_MESSAGE } from "../../../shared/checkoutQuoteGate";
import { withActionDeadline } from "@/lib/withActionDeadline";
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
    [failure, setFailure] = useState<{ key: string; attempt: number; message: string; unavailableListingIndices: number[]; canRetry: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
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
  // Catalogue updates can make an item rentable without changing its price
  // or dates. Invalidate the previous quote as soon as the live flag changes.
  const listingStatus = cart.items.map(item => item.marketingOnly === true);
  const key = JSON.stringify({ args, account: accountPricingContext(account.me), rentalDay, listingStatus });
  const currentFailure = enabled && failure?.key === key ? failure : null;
  const error = currentFailure?.message ?? null;
  const quotePaused = error === RENTAL_CHECKOUT_PAUSED_MESSAGE;
  const retryingPausedQuote = quotePaused && currentFailure?.attempt !== attempt;
  const offerContext = membershipOfferContext({ ...args, account: accountPricingContext(account.me) });
  useEffect(() => {
    if (!enabled || !args.items.length) {
      setFailure(null);
      return;
    }
    let cancelled = false;
    setFailure(previous => previous?.key === key &&
      (previous.message === RENTAL_CHECKOUT_PAUSED_MESSAGE || previous.unavailableListingIndices.length > 0) ? previous : null);
    const timer = setTimeout(() => {
      void quoteWhileRentalCheckoutEnabled(enabledRef.current, () =>
        withActionDeadline(priceQuote(args), "The basket price check took too long. Please try again."))
        .then((quote) => {
          if (!cancelled) {
            setFailure(null);
            setResult({ key, offerContext, quote });
            if (resetPreference && shouldResetMembershipPreference(cart.membership, quote)) {
              cart.setMembership(null);
              return;
            }
          }
        })
        .catch((e) => {
          if (cancelled) return;
          const canRetry = checkoutQuoteCanRetry(e);
          const unavailableListingIndices = unavailableCheckoutListingIndices(e, args.items.length);
          setFailure(previous => canRetry && previous?.key === key && previous.message === RENTAL_CHECKOUT_PAUSED_MESSAGE ? { ...previous, attempt } : {
            key,
            attempt,
            message: checkoutQuoteError(e, "Could not refresh basket pricing."),
            unavailableListingIndices: canRetry && !unavailableListingIndices.length && previous?.key === key
              ? previous.unavailableListingIndices
              : unavailableListingIndices,
            canRetry,
          });
        });
    }, 200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [key, enabled, priceQuote, resetPreference, attempt]);
  return {
    quote: enabled && result?.key === key && !quotePaused && !currentFailure?.unavailableListingIndices.length ? result.quote : null,
    recommendations: enabled && result ? membershipRecommendationPreview({
      offerContext: result.offerContext, recommendations: result.quote.recommendations,
    }, offerContext, !!error) : undefined,
    error,
    retry: !retryingPausedQuote && currentFailure?.attempt === attempt && (currentFailure.canRetry || quotePaused) ? () => {
      if (!quotePaused && !currentFailure.unavailableListingIndices.length) setFailure(null);
      setAttempt(value => value + 1);
    } : undefined,
    retryingPausedQuote,
    refreshUnavailablePrice: currentFailure?.unavailableListingIndices.length && currentFailure.attempt === attempt
      ? () => setAttempt(value => value + 1)
      : undefined,
    unavailableListingIndices: currentFailure?.unavailableListingIndices ?? [],
    loading: enabled && !!cart.items.length && result?.key !== key && !error,
  };
}
