"use client";
import { SmartImage } from "@/components/SmartImage";

import Link from "next/link";
import { useCheckoutStatus, CheckoutPauseNotice, CancellationProtectionSummary } from "@/components/cart/CheckoutStatus";
import { Fragment, useEffect, useRef, useState } from "react";
import { ReplacementSets } from "@/components/cart/ReplacementSets";
import { useCartStockCheck } from "@/components/cart/useCartStockCheck";
import { CartStockNotice } from "@/components/cart/CartStockNotice";
import { useRouter } from "next/navigation";
import { SiteHeader } from "@/components/SiteHeader";
import { GearLoopBanner } from "@/components/GearLoopBanner";
import { CartPlanning } from "@/components/plans/CartPlanning";
import { CartQuoteActions } from "@/components/cart/CartQuoteActions";
import { SaveShootKitButton, SharedKitLoader } from "@/components/plans/SavedShootKits";
import { KitCompatibility } from "@/components/cart/KitCompatibility";
import { CartMismatchWarnings, ShootKitAddedNotice } from "@/components/cart/CartMismatchWarnings";
import { useCart } from "@/components/cart/CartProvider";
import { usePromo } from "@/components/cart/usePromo";
import { Recommendations } from "@/components/Recommendations";
import { formatGbp } from "@/lib/pricing";
import { CheckoutMembership } from "@/components/CheckoutMembership";
import { useBasketPrice } from "@/components/cart/useBasketPrice";
import { stockDisplayState } from "@/lib/stockDisplayState";
import { CartItemDates } from "@/components/cart/CartItemDates";
import { CartThirdDayOffer, type AppliedDuration } from "@/components/cart/CartThirdDayOffer";
import { IconX, IconArrowRight, IconLock } from "@/components/icons";
import { displayTitle, displayTitleParts } from "../../../shared/displayTitle";
import { useAsyncCartAction } from "@/components/cart/useAsyncCartAction";
import { RENTAL_CHECKOUT_PAUSED_MESSAGE } from "../../../shared/checkoutQuoteGate";
import { unavailableGroupLeaders } from "../../../shared/checkoutUnavailableGroups";
import { useBoundCheckoutPayment } from "@/lib/useBoundCheckoutPayment";
import { ClosedDayNotice } from "@/components/HolidayHours";
import { cartLineQuantity } from "../../../shared/cartLineQuantity";


export default function CartPage() {
  const [appliedDuration, setAppliedDuration] = useState<AppliedDuration | null>(null);
  const {
    items,
    removeAsync,
    duplicateItemAsync,
    clearAsync,
    subtotal,
    eligibleSubtotal,
    membership,
    setMembership,
    hydrated,
    checkoutScope,
  } = useCart();
  const cartAction = useAsyncCartAction();
  const checkout = useCheckoutStatus();
  const { quote, recommendations, error: quoteError, loading, retry: retryQuote, retryingPausedQuote, unavailableListingIndices, refreshUnavailablePrice } = useBasketPrice(checkout.enabled);
  const quotePaused = quoteError === RENTAL_CHECKOUT_PAUSED_MESSAGE;
  const checkoutAvailable = checkout.enabled && !quotePaused;
  const promo = usePromo(eligibleSubtotal);
  const paymentSession = useBoundCheckoutPayment(items, membership, promo.applied, hydrated ? checkoutScope : null);

  const stock=useCartStockCheck(items),avail=stock.availability,router=useRouter();
  const unavailableListing = (item: typeof items[number], index: number) => item.marketingOnly === true || unavailableListingIndices.includes(index);
  const hasUnavailableListings = items.some(unavailableListing);
  const replacementGroups = unavailableGroupLeaders(items, items.map((item, index) => ({
    ok: unavailableListing(item, index) ? false : stock.lineAvailability?.[index]?.ok ?? null,
  })));
  const canReviewAtCheckout = (lines: { ok: boolean | null }[] | undefined) => !hasUnavailableListings && !!lines && lines.length === items.length && lines.every(line => line.ok === true);
  const canNavigateToCheckout = useRef(false);
  canNavigateToCheckout.current = checkoutAvailable && !hasUnavailableListings && items.length > 0;
  const liveStockBlocked = useRef(false);
  liveStockBlocked.current = stock.error || (stock.lineAvailability?.some(line => line.ok !== true) ?? false);
  const blocked = !!items.length && (hasUnavailableListings || !stock.needsTimes && !stock.invalidTimeOrder && (!stock.ready || !avail || !canReviewAtCheckout(stock.lineAvailability)));
  const checkoutActionRef = useRef<HTMLDivElement | null>(null);
  const [showCheckoutDock, setShowCheckoutDock] = useState(true);
  const basketDue = hasUnavailableListings
    ? "Unavailable"
    : quote
      ? formatGbp(Math.round((quote.combinedTotalDue - quote.depositAmount) * 100) / 100)
    : checkout.loading
      ? "Checking…"
      : checkoutAvailable
        ? loading ? "Calculating…" : quoteError ? "Price unavailable" : "Calculating…"
        : "Checkout paused";
  useEffect(() => {
    const target = checkoutActionRef.current;
    if (!items.length || !target || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => setShowCheckoutDock(!entry.isIntersecting), { threshold: 0.15 });
    observer.observe(target);
    return () => observer.disconnect();
  }, [items.length]);
  async function continueCheckout(){
    if (!canNavigateToCheckout.current) return;
    if (stock.needsTimes||stock.invalidTimeOrder) { router.push("/checkout"); return; }
    const receipt=await stock.recheck();
    if(receipt&&canNavigateToCheckout.current&&!liveStockBlocked.current&&canReviewAtCheckout(receipt.lines))router.push("/checkout");
  }
  const checkoutControl = (className: string, compact = false) => paymentSession ? (
    <Link href={`/checkout/success?session_id=${encodeURIComponent(paymentSession)}`} className={className}>
      Check existing payment
      <IconArrowRight className="h-4 w-4" />
    </Link>
  ) : !checkoutAvailable ? (
    <button type="button" data-testid="checkout-paused-button" disabled className={`${className} cursor-not-allowed bg-white/10 text-white/50`}>
      {compact ? "Checkout paused" : "Checkout temporarily paused"}
    </button>
  ) : blocked ? (
    <button type="button" disabled className={`${className} cursor-not-allowed bg-white/10 text-center text-white/40`}>
      {hasUnavailableListings ? "Resolve unavailable gear" : stock.error ? (compact ? "Check availability" : "Check availability to checkout") : stock.checking ? "Checking availability…" : (compact ? "Resolve availability" : "Resolve availability to checkout")}
    </button>
  ) : (
    <button type="button" onClick={() => void continueCheckout()} className={className}>
      Secure checkout
      <IconArrowRight className="h-4 w-4" />
    </button>
  );

  const first = items[0];

  const dateLabel = (value: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" }).format(new Date(`${value}T12:00:00.000Z`));
  const dateRangeLabel = (start: string, end: string) => {
    const startYear = start.slice(0, 4), endYear = end.slice(0, 4);
    if (start === end) return `${dateLabel(start)} ${startYear}`;
    if (startYear === endYear) return `${dateLabel(start)} – ${dateLabel(end)} ${endYear}`;
    return `${dateLabel(start)} ${startYear} – ${dateLabel(end)} ${endYear}`;
  };

  return (
    <>
      <SiteHeader />
      <GearLoopBanner
        eyebrow="Your kit"
        lead="Review &"
        accent="checkout"
        sub="Check your dates and gear, then book securely."
        compact
        mobileTight
      />
      <main className={`section-window mx-auto max-w-5xl px-6 ${items.length ? "pb-28 pt-8 sm:pb-12" : "pb-10 pt-4 sm:pb-12 sm:pt-8"}`}>
        <ShootKitAddedNotice />
        {items.length === 0 ? (
          <div className="mt-4 text-center sm:mt-8">
            <div className="hud-label">Empty slate</div>
            <p className="mt-3 text-white/40">Your kit is empty.</p>
            <Link href="/gear" className="btn-primary mt-6 px-7 py-3">
              Browse gear
              <IconArrowRight className="h-4 w-4" />
            </Link>
          </div>
        ) : (
          <>
            <CartStockNotice needsTimes={stock.needsTimes} missingItems={stock.missingTimeItems} invalidTimeOrder={stock.invalidTimeOrder} ready={stock.ready} checking={stock.checking} error={stock.error} hasUnavailableListings={hasUnavailableListings} alternativesHref={replacementGroups.length ? `#basket-alternatives-${items.indexOf(replacementGroups[0])}` : undefined} onRetry={()=>void stock.recheck()}/>
            <div className="flex flex-col gap-6 sm:block">
            <div className="contents min-w-0 gap-8 sm:mt-8 sm:grid lg:grid-cols-[minmax(0,1fr)_330px]">
              <div className="order-1 flex min-w-0 flex-col gap-3 sm:order-none">
                {items.map((it, idx) => {
                  const a = stock.lineAvailability?.[idx];
                  const quantity = cartLineQuantity(items, idx, a);
                  const state = stockDisplayState(a);
                  const listingUnavailable = unavailableListing(it, idx);
                  const unavailable = listingUnavailable || state === "unavailable";
                  const over = state === "kit-limit" && !listingUnavailable;
                  const dim = unavailable || over;
                  const replacementLeader = replacementGroups.find(leader => leader.listingId === it.listingId && leader.start === it.start && leader.end === it.end && leader.pickupTime === it.pickupTime && leader.returnTime === it.returnTime);
                  const replacementTarget = replacementLeader ? `basket-alternatives-${items.indexOf(replacementLeader)}` : undefined;
                  return (
                    <Fragment key={it.key}>
                    <div
                      className={`spot grid grid-cols-[64px_minmax(0,1fr)] gap-x-3 rounded-2xl p-3 sm:grid-cols-[80px_minmax(0,1fr)_auto] sm:p-4 ${dim ? "ring-1 ring-rec-500/40" : ""}`}
                      style={{
                        animation: `card-in 0.5s var(--ease-out-expo) ${idx * 60}ms both`,
                      }}
                    >
                      <Link
                        href={`/gear/${it.slug}`}
                        className="block h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-charcoal-800 sm:h-20 sm:w-20"
                      >
                        <SmartImage fit="contain" src={it.heroImage} fallbackSources={it.imageSources} alt={displayTitle(it.title)} className="h-full w-full" imgClassName={dim ? "grayscale" : ""} />
                      </Link>
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/gear/${it.slug}`}
                          className="break-words leading-snug text-white/85 transition-colors hover:text-white [overflow-wrap:anywhere]"
                        >
                          {displayTitle(it.title)}
                        </Link>
                        {displayTitleParts(it.title).detail && <div data-testid="cart-item-title-detail" className="mt-0.5 text-xs text-white/45">{displayTitleParts(it.title).detail}</div>}
                        <div data-testid="cart-item-date-range" className="mt-1.5 font-mono text-xs text-white/40">
                          {dateRangeLabel(it.start, it.end)} · {it.days}d
                        </div>
                        {unavailable ? (
                          <div className="mt-1.5 text-xs text-red-300">
                            {listingUnavailable ? "Can’t be included in this booking" : "Unavailable for these dates"}{replacementTarget && <> · <a href={`#${replacementTarget}`} className="underline underline-offset-2">See alternatives</a></>}
                          </div>
                        ) : over ? (
                          <div className="mt-1.5 text-xs text-red-300">
                            Your selections exceed available equipment for these dates.{replacementTarget && <> · <a href={`#${replacementTarget}`} className="underline underline-offset-2">See alternatives</a></>}
                          </div>
                        ) : null}
                      </div>
                      <div className="col-span-full col-start-1 row-start-2 mt-2 flex flex-row items-start justify-end gap-3">
                        {!listingUnavailable && <div className="min-w-0 w-full"><CartThirdDayOffer item={it} applied={appliedDuration} onApplied={setAppliedDuration} currentTotal={quote?.items[idx]?.total ?? it.total} currentQuoteReady={!!quote} quoteEnabled={checkoutAvailable}/></div>}
                        <button
                          onClick={() => void cartAction.run(() => removeAsync(it.key))}
                          disabled={cartAction.pending}
                          className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full text-white/30 transition-colors hover:bg-white/5 hover:text-rec-500 sm:h-7 sm:w-7"
                          aria-label={`Remove ${displayTitle(it.title)}`}
                        >
                          <IconX className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {!listingUnavailable && <div className="col-span-full"><CartItemDates item={it} quoteEnabled={checkoutAvailable} />
                        <div data-testid="cart-line-quantity" className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-white/45">Qty</span>
                          <div className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.02]">
                            <button type="button" disabled={cartAction.pending || !quantity.decreaseKey} onClick={() => { const key = quantity.decreaseKey; if (key) void cartAction.run(() => removeAsync(key)); }} aria-label={`Remove one ${displayTitle(it.title)}`} className="flex h-9 w-9 items-center justify-center rounded-full text-base text-white/70 hover:text-white disabled:cursor-not-allowed disabled:opacity-35">−</button>
                            <span aria-live="polite" aria-label={`Quantity ${quantity.qty}`} className="min-w-6 text-center font-mono text-white/85">{quantity.qty}</span>
                            <button type="button" disabled={cartAction.pending || !quantity.canIncrease} onClick={() => void cartAction.run(() => duplicateItemAsync(it.key))} title={quantity.note} aria-label={quantity.canIncrease ? `Add another ${displayTitle(it.title)}` : `${displayTitle(it.title)}: ${quantity.note}`} className="flex h-9 w-9 items-center justify-center rounded-full text-base text-white/70 hover:text-white disabled:cursor-not-allowed disabled:opacity-35">+</button>
                          </div>
                          <span data-testid="cart-line-stock-cap" className="text-[11px] text-white/40">{quantity.note}</span>
                        </div>
                      </div>}
                    </div>
                    {replacementLeader?.key === it.key && <div id={replacementTarget} className="scroll-mt-24"><ReplacementSets item={it} onSourceRecovered={() => {
                      void stock.recheck();
                      refreshUnavailablePrice?.();
                    }} /></div>}
                    </Fragment>
                  );
                })}
              </div>

              <aside data-testid="basket-summary" className="order-3 sm:order-none ticket spot gradient-border h-fit rounded-2xl p-4 sm:p-5 lg:sticky! lg:top-24">
                <div className="hud-label !text-accent-400/90">Summary</div>
                {first && items.every(line => line.start === first.start && line.end === first.end) && <p data-testid="basket-summary-dates" className="mt-2 text-sm text-white/70">{dateRangeLabel(first.start, first.end)} · {first.days} {first.days === 1 ? "day" : "days"}</p>}
                <ClosedDayNotice ranges={items} className="mt-3" />

                {/* promo */}
                {!hasUnavailableListings && <div className="mt-4">
                  <div className="flex gap-2">
                    <input
                      value={promo.draft}
                      onChange={(e) => promo.setDraft(e.target.value)}
                      aria-label="Promo or referral code"
                      placeholder="Promo code"
                      className="input min-w-0 flex-1 font-mono uppercase placeholder:normal-case placeholder:font-sans"
                    />
                    {promo.applied ? (
                      <button
                        onClick={promo.remove}
                        disabled={promo.pending}
                        className="btn-ghost px-3 text-xs"
                      >
                        remove
                      </button>
                    ) : (
                      <button
                        onClick={promo.apply}
                        disabled={!quote || promo.pending}
                        className="btn-primary px-4 text-sm"
                      >
                        apply
                      </button>
                    )}
                  </div>
                  {promo.error && <p role="alert" className="mt-1.5 text-xs text-red-300">{promo.error}</p>}
                  {promo.previewFailed && !quote && <p data-testid="promo-preview-failed" role="status" className="mt-1.5 text-xs text-amber-200">The code preview is unavailable. The confirmed quote will show any saving.</p>}
                  {promo.applied && promo.status && !promo.status.valid && (
                    <div className="mt-1.5 text-xs text-red-300">
                      {(promo.status as any).reason ?? "invalid code"}
                    </div>
                  )}
                  {quote &&
                    ["promo","referral_friend"].includes(quote.benefitKind) &&
                    quote.totalReduction - quote.membershipSignupOfferSaving > 0 && (
                      <div className="mt-1.5 text-xs text-emerald-300">
                        Code {promo.applied?.toUpperCase()} applied — −
                        {formatGbp(quote.totalReduction - quote.membershipSignupOfferSaving)}
                      </div>
                    )}
                  {!!promo.applied&&promo.status?.valid&&quote&&!["promo","referral_friend"].includes(quote.benefitKind)&&<p className="mt-2 text-xs text-white/45">A larger saving is selected instead. This code has not been used.</p>}
                  {!!quote?.weekendSaving && (
                    <p className="mt-2 text-xs text-accent-200">
                      Weekend deal applied. Rental promo discounts cannot stack.
                    </p>
                  )}
                </div>}

                <div className="mt-4 flex flex-col gap-1.5 text-sm">
                  <SummaryRow label="Rental subtotal" value={hasUnavailableListings ? "Unavailable" : quote?.subtotal ?? subtotal} />
                  {!hasUnavailableListings && !!quote?.sameDayFee && <SummaryRow label="Same-day charge (10%)" value={quote.sameDayFee} />}
                  {!hasUnavailableListings && !!quote && quote.totalReduction - quote.membershipSignupOfferSaving > 0 && (
                    <SummaryRow
                      label={quote.reductionLabel ?? "Rental discount"}
                      value={-(quote.totalReduction - quote.membershipSignupOfferSaving)}
                    />
                  )}
                  {!hasUnavailableListings && !!quote?.membershipSignupOfferSaving && <SummaryRow label="One-time joining credit" value={-quote.membershipSignupOfferSaving} saving />}
                  {!hasUnavailableListings && !!quote?.membershipCreditApplied && <SummaryRow label="Subscription credit applied" value={-quote.membershipCreditApplied} saving />}
                  {!hasUnavailableListings && !!quote && quote.creditApplied-quote.membershipCreditApplied > 0 && (
                    <SummaryRow
                      label="Account credit"
                      value={-(quote.creditApplied-quote.membershipCreditApplied)}
                      saving
                    />
                  )}
                  <hr className="receipt-sep" />
                  {!hasUnavailableListings && !!membership && (
                    <SummaryRow
                      label={
                        membership.intro === "trial"
                          ? "Subscription · first 7 days free"
                          : "First subscription month"
                      }
                      value={quote?.membershipFee}
                      muted
                    />
                  )}
                  {checkoutAvailable && quoteError && (!hasUnavailableListings || !!retryQuote) && (
                    <div className="text-xs text-red-300">
                      <p role="alert">{quoteError}</p>
                      {retryQuote && <button type="button" onClick={retryQuote} className="min-h-11 font-medium text-accent-300 underline underline-offset-4">Retry basket price</button>}
                    </div>
                  )}
                  <CancellationProtectionSummary enabled={checkout.cancellationProtection} version={checkout.cancellationPolicyVersion} testId="basket-free-cancellation" />
                  <div className="flex justify-between font-display text-lg font-bold text-white">
                    <span>Estimated basket total</span>
                    <span data-testid="basket-due" className="font-mono">{basketDue}</span>
                  </div>
                  {hasUnavailableListings && <p className="text-[11px] leading-relaxed text-amber-100/70">{retryQuote ? "Check the updated basket price to continue." : "Choose a replacement or remove unavailable gear to continue."}</p>}
                </div>

                <CartMismatchWarnings />
                <div ref={checkoutActionRef} className="mt-5">
                  {checkoutControl(paymentSession || checkoutAvailable && !blocked ? "btn-primary w-full py-3" : "w-full rounded-full py-3 font-medium")}
                  {!paymentSession && !checkoutAvailable && <CheckoutPauseNotice loading={checkout.loading || retryingPausedQuote} retry={checkout.retry ?? (quotePaused ? retryQuote : undefined)} quotePaused={quotePaused} />}
                </div>
                <CartQuoteActions
                  items={items}
                  lineTotals={items.map((item, index) => quote?.items[index]?.total ?? item.total)}
                  subtotal={quote?.subtotal ?? subtotal}
                  inline
                />
                <p className="mt-3 flex items-center justify-center gap-1.5 text-center font-mono text-[10px] uppercase tracking-[0.15em] text-white/25">
                  <IconLock className="h-3 w-3" /> Secured by Stripe
                </p>
                <div className="mt-4 flex justify-center">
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
              </aside>
            </div>
            {!hasUnavailableListings && <div className="order-2 sm:order-none sm:mt-8"><CheckoutMembership
              compact
              loading={loading}
              suggestions={recommendations}
              appliedSavings={quote ?? undefined}
              selected={membership}
              onChange={setMembership}
            /></div>}
            </div>

            <div className="mt-8">
              <KitCompatibility />
            </div>
            <SharedKitLoader />
            <CartPlanning />
            <SaveShootKitButton />

            {first && (
              <Recommendations
                start={first.start}
                end={first.end}
                days={first.days}
              />
            )}
          </>
        )}
      </main>
      {items.length > 0 && showCheckoutDock && <div className="fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-[#111313]/95 px-3 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-[0_-12px_36px_rgba(0,0,0,.38)] backdrop-blur-xl sm:hidden" data-testid="mobile-checkout-dock">
        <div className="mx-auto flex max-w-5xl items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="text-[9px] uppercase tracking-[0.12em] text-white/45">Estimated total</div>
            <div className="truncate font-mono text-sm font-semibold text-white" data-testid="mobile-basket-due">{basketDue}</div>
          </div>
          {checkoutControl(paymentSession || checkoutAvailable && !blocked ? "btn-primary min-h-11 min-w-[150px] px-4 py-2 text-sm" : "min-h-11 min-w-[150px] rounded-full px-3 py-2 text-center text-xs", true)}
        </div>
      </div>}
    </>
  );
}

function SummaryRow({ label, value, saving, muted }: { label: string; value?: number | string; saving?: boolean; muted?: boolean }) {
  return (
    <div className={`flex justify-between gap-3 ${saving ? "text-emerald-300" : muted ? "text-[11px] text-white/40" : "text-white/60"}`}>
      <span>{label}</span>
      <span className="shrink-0 font-mono">
        {value === undefined ? "…" : typeof value === "string" ? value : formatGbp(value)}
      </span>
    </div>
  );
}
