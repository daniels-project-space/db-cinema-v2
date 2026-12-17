"use client";

import { Component, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useAction, useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useCart, type CartItem } from "@/components/cart/CartProvider";
import { SmartImage } from "@/components/SmartImage";
import { formatGbp } from "@/lib/pricing";
import { rentalDayMs as dayMs } from "@/lib/dates";
import { fmtDate, fmtDateYear } from "@/lib/bookingDisplay";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { withCheckoutReadDeadline } from "@/lib/withCheckoutReadDeadline";
import { withActionDeadline } from "@/lib/withActionDeadline";
import { CHECKOUT_ACCESSORY_OFFER, CHECKOUT_ACCESSORY_OFFER_LIMIT } from "../../../shared/checkoutAccessoryOffer";
import { RENTAL_DRAFT_RELEASE_READY } from "../../../shared/rentalAgreementRelease";

class AccessoryOfferBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { console.error("Checkout accessory offers unavailable; checkout and stock checks remain separate."); }
  render() {
    return this.state.failed
      ? <AccessoryOfferRetry onRetry={this.props.onRetry} />
      : this.props.children;
  }
}

export function CheckoutAccessoryOffers({ items }: { items: CartItem[] }) {
  const scope = JSON.stringify(items.map(item => [item.listingId, item.start, item.end, item.pickupTime, item.returnTime, item.offerType]));
  return <ScopedAccessoryOffers key={scope} items={items} />;
}

function ScopedAccessoryOffers({ items }: { items: CartItem[] }) {
  const [readAttempt, setReadAttempt] = useState(0);
  const region = useRef<HTMLDivElement>(null);
  const retry = () => {
    region.current?.focus({ preventScroll: true });
    setReadAttempt(attempt => attempt + 1);
  };
  return <div ref={region} role="group" aria-label="Accessory offers" tabIndex={-1} className="rounded-2xl empty:hidden focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-100">
    <AccessoryOfferBoundary key={readAttempt} onRetry={retry}>
      <AccessoryOffers items={items} readAttempt={readAttempt} onRetry={retry} />
    </AccessoryOfferBoundary>
  </div>;
}

function AccessoryOfferRetry({ onRetry, checking = false, refreshFailed = false }: { onRetry: () => void; checking?: boolean; refreshFailed?: boolean }) {
  return <div className="my-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[.025] px-3 py-2">
    <p role="status" className="text-xs text-white/75">{checking ? "Checking accessory availability…" : refreshFailed ? "Couldn’t refresh accessory availability." : "Accessory offers are temporarily unavailable."}</p>
    <button type="button" aria-disabled={checking} onClick={onRetry} className="min-h-11 rounded-lg border border-accent-200/30 px-3 text-xs text-accent-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-100">{checking ? "Checking…" : "Retry accessories"}</button>
  </div>;
}

function AccessoryOffers({ items, readAttempt, onRetry }: { items: CartItem[]; readAttempt: number; onRetry: () => void }) {
  const cart = useCart();
  const refreshStock = useAction(api.sync.refreshCartStock);
  const [stockRefresh, setStockRefresh] = useState<"idle" | "checking" | "failed">("idle");
  const stockRefreshPending = useRef(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const [addUncertain, setAddUncertain] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const ready = RENTAL_DRAFT_RELEASE_READY && items.length > 0 && items.every(item => item.pickupTime && item.returnTime &&
    !(item.start === item.end && item.returnTime! <= item.pickupTime!));
  const offerLimitReached = items.filter(item => item.offerType === CHECKOUT_ACCESSORY_OFFER).length >= CHECKOUT_ACCESSORY_OFFER_LIMIT;
  const args = useMemo(() => ({ readAttempt, items: items.map(item => ({
    listingId: item.listingId as any,
    start: dayMs(item.start),
    end: dayMs(item.end),
    pickupTime: item.pickupTime,
    returnTime: item.returnTime,
    offerType: item.offerType,
  })) }), [items, readAttempt]);
  const result = useQuery(api.liveRecommendations.checkoutAccessoryOffers, ready && !offerLimitReached ? args : "skip");
  const readTimedOut = useChatReadTimeout(ready && !offerLimitReached && result === undefined ? String(readAttempt) : null);
  const windowPrefix = useId();
  const latestOffers = useRef(result?.offers);
  latestOffers.current = result?.offers;
  async function retryStock() {
    if (stockRefreshPending.current) return;
    stockRefreshPending.current = true;
    setStockRefresh("checking");
    try {
      await withCheckoutReadDeadline(refreshStock({
        items: args.items.map(({ offerType: _offerType, ...line }) => line),
      }));
      if (mounted.current) onRetry();
    } catch {
      if (mounted.current) setStockRefresh("failed");
    } finally {
      stockRefreshPending.current = false;
    }
  }
  const addNotice = addError && <p role="alert" className="my-3 rounded-lg border border-amber-100/20 bg-amber-100/[.05] px-3 py-2 text-xs text-amber-100">{addError}</p>;
  async function addAccessory(item: Omit<CartItem, "key">) {
    if (pending.current) return;
    let offerChanged = false;
    let timedOut = false;
    const isCurrent = () => {
      if (timedOut) return false;
      const current = mounted.current && !!latestOffers.current?.some(offer =>
        offer.listingId === item.listingId && offer.start === item.start && offer.end === item.end
        && offer.pickupTime === item.pickupTime && offer.returnTime === item.returnTime && offer.total === item.total);
      if (!current) offerChanged = true;
      return current;
    };
    pending.current = true;
    setAdding(item.listingId);
    setAddError(null);
    setAddUncertain(false);
    const request = Promise.resolve().then(() => cart.addAsync(item, isCurrent));
    try {
      if (!await withActionDeadline(request, "Accessory add timed out") && mounted.current) {
        setAddError("Couldn’t add this accessory. Check your basket.");
      }
    } catch (error) {
      if (error instanceof Error && error.message === "Accessory add timed out") {
        timedOut = true;
        if (mounted.current) {
          setAddUncertain(true);
          setAddError("The basket update is taking longer than expected. Check your basket before trying again.");
        }
        try {
          const added = await request;
          if (mounted.current) setAddError(added ? null : "Couldn’t add this accessory. Check your basket.");
        } catch {
          if (mounted.current) setAddError("Couldn’t confirm the update. Check your basket before trying again.");
        }
      } else if (mounted.current) {
        setAddError(offerChanged ? "This offer changed before it could be added." : "Couldn’t confirm the update. Check your basket before trying again.");
      }
    } finally {
      pending.current = false;
      if (mounted.current) {
        setAdding(null);
        setAddUncertain(false);
      }
    }
  }

  if (!ready || offerLimitReached) return null;
  if (stockRefresh === "checking" || result?.status === "refresh_required")
    return <>{addNotice}<AccessoryOfferRetry onRetry={() => void retryStock()} checking={stockRefresh === "checking"} refreshFailed={stockRefresh === "failed"} /></>;
  if (readTimedOut) return <>{addNotice}<AccessoryOfferRetry onRetry={onRetry} /></>;
  if (!result) return <>{addNotice}{readAttempt > 0 && <p role="status" className="my-4 px-3 text-xs text-white/70">Checking accessories…</p>}</>;
  if (!result.offers.length) return <>{addNotice}{(addError || readAttempt > 0) && <p role="status" className="my-4 px-3 text-xs text-white/70">No accessory offers for these dates.</p>}</>;

  return <section aria-label="Compatible accessory offers" className="my-4 overflow-hidden rounded-2xl border border-accent-300/20 bg-[radial-gradient(ellipse_at_top_left,rgba(217,170,112,.10),transparent_65%),rgba(255,255,255,.025)] p-3.5 shadow-[0_12px_32px_rgba(0,0,0,.18)]">
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-white/90">Made for your kit</h3>
        <p className="mt-1 text-xs leading-4 text-white/65">Compatible accessories available for your dates</p>
      </div>
    </div>
    <div className="space-y-2">
      {result.offers.map(offer => {
        const alreadyAdded = items.some(item => item.listingId === offer.listingId && item.start === offer.start && item.end === offer.end && item.pickupTime === offer.pickupTime && item.returnTime === offer.returnTime);
        const sameDay = offer.start === offer.end;
        const labelDate = offer.start.slice(0, 4) === offer.end.slice(0, 4) ? fmtDate : fmtDateYear;
        const pickup = labelDate(dayMs(offer.start));
        const windowId = `${windowPrefix}-${offer.listingId}`;
        const accessory: Omit<CartItem, "key"> = {
          listingId: offer.listingId,
          slug: offer.slug,
          title: offer.title,
          heroImage: offer.heroImage,
          imageSources: offer.imageSources,
          start: offer.start,
          end: offer.end,
          pickupTime: offer.pickupTime,
          returnTime: offer.returnTime,
          days: offer.days,
          perDay: offer.perDay,
          total: offer.total,
          deposit: offer.deposit,
          offerType: CHECKOUT_ACCESSORY_OFFER,
        };
        return <article key={offer.listingId} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2.5 gap-y-2 rounded-xl border border-white/10 bg-gradient-to-br from-white/[.06] to-black/20 p-2.5 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
          <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-white/[.04]">
            <SmartImage src={offer.heroImage} fallbackSources={offer.imageSources ?? []} alt={offer.title} className="h-full w-full" fit="cover" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="break-words text-xs font-semibold leading-4 text-white/90 [overflow-wrap:anywhere]">{offer.title}</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
              <span className="text-sm font-semibold tabular-nums text-accent-100">{formatGbp(offer.total)}</span>
              <span className="text-xs tabular-nums text-white/60 line-through" aria-label={`Original price ${formatGbp(offer.originalTotal)}`}>{formatGbp(offer.originalTotal)}</span>
              <span className="text-[10px] text-emerald-200/80">{offer.percent}% off</span>
            </div>
            <p id={windowId} data-testid="accessory-offer-window" className="mt-1 break-words text-[11px] leading-4 text-white/65">
              {sameDay
                ? `${pickup} · ${offer.pickupTime}–${offer.returnTime}`
                : `${pickup} at ${offer.pickupTime} to ${labelDate(dayMs(offer.end))} at ${offer.returnTime}`}
            </p>
          </div>
          <button type="button" aria-label={alreadyAdded ? `${offer.title} already added` : adding === offer.listingId ? addUncertain ? `Checking ${offer.title}` : `Adding ${offer.title}` : `Add ${offer.title}`} aria-describedby={windowId} disabled={alreadyAdded || adding !== null} onClick={() => void addAccessory(accessory)}
            className="col-start-2 inline-flex min-h-11 items-center gap-1.5 justify-self-start rounded-lg border border-accent-200/30 bg-accent-200/[.11] px-3 text-xs font-semibold text-accent-50 transition hover:bg-accent-200/[.2] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-100 disabled:cursor-not-allowed disabled:opacity-40 sm:col-start-3">
            <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M10 4v12M4 10h12" /></svg>
            {alreadyAdded ? "Added" : adding === offer.listingId ? addUncertain ? "Checking…" : "Adding…" : "Add"}
          </button>
        </article>;
      })}
    </div>
    {addNotice}
  </section>;
}
