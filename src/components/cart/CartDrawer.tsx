"use client";
import { SmartImage } from "@/components/SmartImage";

import Link from "next/link";
import { useCheckoutStatus, CheckoutPauseNotice, CancellationProtectionSummary } from "./CheckoutStatus";
import { useCart } from "./CartProvider";
import { IconX, IconArrowRight } from "@/components/icons";
import { formatGbp } from "@/lib/pricing";
import { CheckoutMembership } from "../CheckoutMembership";
import { useBasketPrice } from "./useBasketPrice";
import { CartItemDates } from "./CartItemDates";
import { CartThirdDayOffer } from "./CartThirdDayOffer";
import { BasketRecoveryConsent } from "./BasketRecoveryConsent";
import { rentalTitle } from "@/lib/rentalPresentation";
import { useAsyncCartAction } from "./useAsyncCartAction";
import { BasketVersionRecovery } from "./BasketVersionRecovery";
import { GuestBasketTransfer } from "./GuestBasketTransfer";
import { RENTAL_CHECKOUT_PAUSED_MESSAGE } from "../../../shared/checkoutQuoteGate";

export function CartDrawer() {
  const { items, removeAsync, clearAsync, isOpen, close, membership, setMembership } = useCart();
  const cartAction = useAsyncCartAction();
  const checkout = useCheckoutStatus();
  const { quote, recommendations, error, loading, unavailableListingIndices } = useBasketPrice(isOpen && checkout.enabled);
  const checkoutAvailable = checkout.enabled && error !== RENTAL_CHECKOUT_PAUSED_MESSAGE;
  const unavailableListing = (item: typeof items[number], index: number) => item.marketingOnly === true || unavailableListingIndices.includes(index);
  const hasUnavailableListings = items.some(unavailableListing);

  return (
    <>
      {/* backdrop */}
      <div
        onClick={close}
        className={`fixed inset-0 z-50 bg-black/65 transition-opacity duration-300 ${
          isOpen ? "opacity-100" : "pointer-events-none opacity-0"
        }`}
        aria-hidden
      />
      {/* panel */}
      <aside
        aria-hidden={!isOpen}
        inert={!isOpen}
        className={`fixed right-0 top-0 z-50 flex h-dvh w-full max-w-md flex-col border-l border-white/10 bg-charcoal-900/95 backdrop-blur-xl transition-transform duration-500 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)] ${
          isOpen ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between border-b border-white/5 px-5 py-4">
          <h2 className="font-display text-lg font-bold text-white/90">
            Your kit{" "}
            <span className="font-mono text-sm font-normal text-accent-400">
              ({items.length})
            </span>
          </h2>
          <button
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
                  key={`${it.listingId}|${it.start}|${i}`}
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
                    <SmartImage fit="contain" src={it.heroImage} fallbackSources={it.imageSources} alt={rentalTitle(it.title)} className="h-full w-full" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <Link
                      href={`/gear/${it.slug}`}
                      onClick={close}
                      className="line-clamp-1 text-sm text-white/80 transition-colors hover:text-white"
                    >
                      {rentalTitle(it.title)}
                    </Link>
                    <div className="mt-0.5 font-mono text-[11px] text-white/40">
                      {it.start} → {it.end} · {it.days}d
                    </div>
                    {unavailable ? (
                      <p data-testid="basket-listing-unavailable" className="mt-1 text-xs font-medium text-amber-200">Unavailable to rent</p>
                    ) : (
                      <div className="mt-1 min-w-0"><CartThirdDayOffer item={it} currentTotal={quote?.items[i]?.total ?? it.total} quoteEnabled={checkoutAvailable && !hasUnavailableListings}/></div>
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
              {isOpen && (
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
            {!!quote?.membershipSignupOfferSaving && <p data-testid="joining-credit-applied" className="mt-1 text-xs text-emerald-300">One-time joining credit · −{formatGbp(quote.membershipSignupOfferSaving)}</p>}
            {!!quote?.membershipCreditApplied && <p className="mt-1 text-xs text-emerald-300">Subscription credit applied · −{formatGbp(quote.membershipCreditApplied)}</p>}
            {!!quote && quote.totalReduction - quote.membershipSignupOfferSaving > 0 && (
              <p className="mt-1 text-xs text-accent-300">
                {quote.reductionLabel ?? "Rental discount"} · −
                {formatGbp(quote.totalReduction - quote.membershipSignupOfferSaving)}
              </p>
            )}
            {!!quote?.sameDayFee && <p className="mt-1 text-xs text-white/45">Same-day booking fee · 10% of today’s discounted gear · {formatGbp(quote.sameDayFee)}</p>}
            {!!membership && <div className="mt-2 flex justify-between gap-3 text-[11px] text-white/40"><span>{membership.intro === "trial" ? "Subscription · first 7 days free" : "First subscription month"}</span><span className="font-mono">{quote ? formatGbp(quote.membershipFee) : "…"}</span></div>}
            <p className="mt-1 text-[11px] leading-snug text-white/35">
              Delivery and saved-card permission are calculated at checkout.
            </p>
            <CancellationProtectionSummary enabled={checkout.cancellationProtection} version={checkout.cancellationPolicyVersion} testId="basket-drawer-free-cancellation" />
            <div className="flex justify-between text-sm text-white/60">
              <span>Estimated basket total</span>
              <span className="font-mono text-white/90">
                {hasUnavailableListings
                  ? "—"
                  : quote
                    ? formatGbp(Math.round((quote.combinedTotalDue - quote.depositAmount) * 100) / 100)
                    : checkout.loading
                      ? "Checking…"
                      : checkoutAvailable
                        ? loading ? "Calculating…" : error ? "Price unavailable" : "Calculating…"
                        : "Checkout paused"}
              </span>
            </div>
            {checkoutAvailable && error && !hasUnavailableListings && (
              <p role="alert" className="mt-1 text-xs text-red-300">
                {error}
              </p>
            )}
            {!checkoutAvailable && <CheckoutPauseNotice loading={checkout.loading}/>}
            <Link
              href="/cart"
              onClick={close}
              className="btn-primary mt-4 w-full py-3"
            >
              {hasUnavailableListings ? "See available alternatives" : "Review kit"}
              <IconArrowRight className="h-4 w-4" />
            </Link>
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
    </>
  );
}
