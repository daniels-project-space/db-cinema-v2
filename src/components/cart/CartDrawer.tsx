"use client";
import { SmartImage } from "@/components/SmartImage";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useCheckoutStatus, CheckoutPauseNotice, CancellationProtectionSummary } from "./CheckoutStatus";
import { useCart } from "./CartProvider";
import { IconX, IconArrowRight } from "@/components/icons";
import { formatGbp } from "@/lib/pricing";
import { CheckoutMembership } from "../CheckoutMembership";
import { useBasketPrice } from "./useBasketPrice";
import { CartItemDates } from "./CartItemDates";
import { CartThirdDayOffer, type AppliedDuration } from "./CartThirdDayOffer";
import { BasketRecoveryConsent } from "./BasketRecoveryConsent";
import { displayTitle } from "../../../shared/displayTitle";
import { useAsyncCartAction } from "./useAsyncCartAction";
import { BasketVersionRecovery } from "./BasketVersionRecovery";
import { GuestBasketTransfer } from "./GuestBasketTransfer";
import { RENTAL_CHECKOUT_PAUSED_MESSAGE } from "../../../shared/checkoutQuoteGate";
import { useBoundCheckoutPayment } from "@/lib/useBoundCheckoutPayment";
import { SaveShootKitButton } from "@/components/plans/SavedShootKits";

export function CartDrawer() {
  const [appliedDuration, setAppliedDuration] = useState<AppliedDuration | null>(null);
  const { items, removeAsync, clearAsync, isOpen, close, membership, setMembership, promo, hydrated, checkoutScope } = useCart();
  const cartAction = useAsyncCartAction();
  const checkout = useCheckoutStatus();
  const { quote, recommendations, error, loading, retry: retryQuote, retryingPausedQuote, unavailableListingIndices } = useBasketPrice(isOpen && checkout.enabled);
  const quotePaused = error === RENTAL_CHECKOUT_PAUSED_MESSAGE;
  const checkoutAvailable = checkout.enabled && !quotePaused;
  const paymentSession = useBoundCheckoutPayment(items, membership, promo, isOpen && hydrated ? checkoutScope : null);
  const unavailableListing = (item: typeof items[number], index: number) => item.marketingOnly === true || unavailableListingIndices.includes(index);
  const hasUnavailableListings = items.some(unavailableListing);
  const closeButton = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton.current?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") closeRef.current(); };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus({ preventScroll: true });
    };
  }, [isOpen]);
  const canProceed = !paymentSession && checkoutAvailable && !hasUnavailableListings && !!quote && !error;

  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-clip">
      {/* backdrop */}
      <div
        onClick={close}
        className={`absolute inset-0 bg-black/65 transition-opacity duration-300 ${
          isOpen ? "pointer-events-auto opacity-100" : "opacity-0"
        }`}
        aria-hidden
      />
      {/* panel */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="cart-drawer-title"
        data-testid="cart-drawer"
        data-state={isOpen ? "open" : "closed"}
        aria-hidden={!isOpen}
        inert={!isOpen}
        className={`absolute right-0 top-0 flex h-dvh w-full max-w-md flex-col border-l border-accent-400/15 bg-charcoal-900/95 backdrop-blur-xl transition-transform duration-500 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] ${
          isOpen ? "pointer-events-auto translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-white/5 px-5 py-4">
          <h2 id="cart-drawer-title" className="font-display text-lg font-bold text-white/90">
            Your kit{" "}
            <span className="font-mono text-sm font-normal text-accent-400">
              ({items.length})
            </span>
          </h2>
          <button
            ref={closeButton}
            onClick={close}
            className="flex h-8 w-8 items-center justify-center rounded-full text-white/40 transition-colors hover:bg-white/5 hover:text-white"
            aria-label="Close"
          >
            <IconX className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <GuestBasketTransfer />
          <BasketVersionRecovery />
          {items.length === 0 ? (
            <div className="mt-20 text-center text-white/30">
              <div className="hud-label mb-3">Empty slate</div>
              Your kit is empty.
              <div className="mt-4">
                <Link
                  href="/gear"
                  onClick={close}
                  className="arrow-link text-accent-400 hover:text-accent-300"
                >
                  Browse gear <span className="arrow">→</span>
                </Link>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {items.map((it, i) => {
                const unavailable = unavailableListing(it, i);
                return <div
                  key={it.key}
                  className="glass grid grid-cols-[64px_minmax(0,1fr)_28px] gap-x-3 rounded-xl p-3"
                  style={
                    isOpen
                      ? {
                          animation: `drawer-item-in 0.45s var(--ease-out-expo) ${120 + i * 60}ms both`,
                        }
                      : undefined
                  }
                >
                  <div className="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-charcoal-800">
                    <SmartImage fit="contain" src={it.heroImage} fallbackSources={it.imageSources} alt={displayTitle(it.title)} className="h-full w-full" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/gear/${it.slug}`}
                      onClick={close}
                      className="line-clamp-1 text-sm text-white/80 transition-colors hover:text-white"
                    >
                      {displayTitle(it.title)}
                    </Link>
                    <div className="mt-0.5 font-mono text-[11px] text-white/40">
                      {it.start} → {it.end} · {it.days}d
                    </div>
                    {unavailable ? (
                      <p data-testid="basket-listing-unavailable" className="mt-1 text-xs font-medium text-amber-200">Can’t be included in this booking</p>
                    ) : (
                      <div className="mt-1 min-w-0"><CartThirdDayOffer item={it} applied={appliedDuration} onApplied={setAppliedDuration} currentTotal={quote?.items[i]?.total ?? it.total} currentQuoteReady={!!quote} quoteEnabled={checkoutAvailable && !hasUnavailableListings}/></div>
                    )}
                  </div>
                  <button
                    onClick={() => void cartAction.run(() => removeAsync(it.key))}
                    disabled={cartAction.pending}
                    className="flex h-7 w-7 items-center justify-center self-start rounded-full text-white/30 transition-colors hover:bg-white/5 hover:text-rec-500"
                    aria-label="Remove"
                  >
                    <IconX className="h-3.5 w-3.5" />
                  </button>
                  {!hasUnavailableListings && <div className="col-span-3"><CartItemDates item={it} quoteEnabled={checkoutAvailable} /></div>}
                </div>;
              })}
              {isOpen && !hasUnavailableListings && (
                <CheckoutMembership
                  loading={loading}
                  suggestions={recommendations}
                  appliedSavings={quote ?? undefined}
                  selected={membership}
                  onChange={setMembership}
                />
              )}
              <BasketRecoveryConsent />

            </div>
          )}
        </div>

        {items.length > 0 && (
          <div className="shrink-0 border-t border-white/5 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
            {!hasUnavailableListings && !!quote && <p className="flex justify-between gap-3 text-xs text-white/60">
              <span>Rental subtotal</span>
              <span className="shrink-0 font-mono">{formatGbp(quote.subtotal)}</span>
            </p>}
            {!hasUnavailableListings && !!quote?.membershipSignupOfferSaving && <p data-testid="joining-credit-applied" className="mt-1 text-xs text-emerald-300">One-time joining credit · −{formatGbp(quote.membershipSignupOfferSaving)}</p>}
            {!hasUnavailableListings && !!quote?.membershipCreditApplied && <p className="mt-1 text-xs text-emerald-300">Subscription credit applied · −{formatGbp(quote.membershipCreditApplied)}</p>}
            {!hasUnavailableListings && !!quote && quote.totalReduction - quote.membershipSignupOfferSaving > 0 && (
              <p className="mt-1 text-xs text-accent-300">
                {quote.reductionLabel ?? "Rental discount"} · −
                {formatGbp(quote.totalReduction - quote.membershipSignupOfferSaving)}
              </p>
            )}
            {!hasUnavailableListings && !!quote?.sameDayFee && <p className="mt-1 flex justify-between gap-3 text-xs text-white/60">
              <span>Same-day charge (10%)</span>
              <span className="shrink-0 font-mono">{formatGbp(quote.sameDayFee)}</span>
            </p>}
            {!hasUnavailableListings && !!quote && quote.creditApplied > quote.membershipCreditApplied && <p className="mt-1 flex justify-between gap-3 text-xs text-emerald-300">
              <span>Account credit</span>
              <span className="shrink-0 font-mono">{formatGbp(quote.membershipCreditApplied - quote.creditApplied)}</span>
            </p>}
            {!hasUnavailableListings && !!membership && <div className="mt-2 flex justify-between gap-3 text-[11px] text-white/40"><span>{membership.intro === "trial" ? "Subscription · first 7 days free" : "First subscription month"}</span><span className="font-mono">{quote ? formatGbp(quote.membershipFee) : "…"}</span></div>}
            {!hasUnavailableListings && <CancellationProtectionSummary enabled={checkout.cancellationProtection} version={checkout.cancellationPolicyVersion} testId="basket-drawer-free-cancellation" />}
            {hasUnavailableListings ? <p className="text-xs leading-5 text-amber-100/85">Replace or remove unavailable gear to see your total.</p> : <div className="flex justify-between text-sm text-white/60">
              <span>Estimated basket total</span>
              <span className="font-mono text-white/90">
                {quote
                    ? formatGbp(Math.round((quote.combinedTotalDue - quote.depositAmount) * 100) / 100)
                    : checkout.loading
                      ? "Checking…"
                      : checkoutAvailable
                        ? loading ? "Calculating…" : error ? "Price unavailable" : "Calculating…"
                        : "Checkout paused"}
              </span>
            </div>}
            {checkoutAvailable && error && !hasUnavailableListings && (
              <div className="mt-1 text-xs text-red-300">
                <p role="alert">{error}</p>
                {retryQuote && <button type="button" onClick={retryQuote} className="min-h-11 font-medium text-accent-300 underline underline-offset-4">Retry basket price</button>}
              </div>
            )}
            {!paymentSession && !checkoutAvailable && <CheckoutPauseNotice loading={checkout.loading || retryingPausedQuote} retry={checkout.retry ?? (quotePaused ? retryQuote : undefined)} quotePaused={quotePaused} />}
            {canProceed ? (
              <div className="mt-4 grid grid-cols-2 gap-2">
                <Link href="/cart" onClick={close} data-testid="drawer-view-basket" className="flex min-h-11 items-center justify-center rounded-full border border-white/15 bg-white/[0.04] px-3 text-sm font-semibold text-white/85 transition hover:border-accent-400/40 hover:text-white">
                  View Basket
                </Link>
                <Link href="/checkout" onClick={close} data-testid="drawer-checkout" className="btn-primary w-full py-3">
                  Proceed to Checkout
                  <IconArrowRight className="h-4 w-4" />
                </Link>
              </div>
            ) : (
              <Link
                href={paymentSession ? `/checkout/success?session_id=${encodeURIComponent(paymentSession)}` : "/cart"}
                onClick={close}
                data-testid="drawer-view-basket"
                className="btn-primary mt-4 w-full py-3"
              >
                {paymentSession ? "Check existing payment" : hasUnavailableListings ? "See available alternatives" : "View Basket"}
                <IconArrowRight className="h-4 w-4" />
              </Link>
            )}
            <SaveShootKitButton />
            <div className="mt-3 flex justify-center">
              <button
                type="button"
                data-testid="clear-basket"
                onClick={() => void cartAction.run(clearAsync)}
                disabled={cartAction.pending}
                className="rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-xs text-white/50 transition-colors hover:bg-white/10 hover:text-white/75"
              >
                {cartAction.pending ? "Updating…" : "Clear basket"}
              </button>
              {cartAction.error && <p role="alert" className="text-xs text-amber-200">{cartAction.error}</p>}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
