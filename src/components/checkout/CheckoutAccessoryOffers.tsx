"use client";

import { Component, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useCart, type CartItem } from "@/components/cart/CartProvider";
import { SmartImage } from "@/components/SmartImage";
import { formatGbp } from "@/lib/pricing";
import { rentalDayMs as dayMs } from "@/lib/dates";
import { CHECKOUT_ACCESSORY_OFFER, CHECKOUT_ACCESSORY_OFFER_LIMIT } from "../../../shared/checkoutAccessoryOffer";
import { RENTAL_DRAFT_RELEASE_READY } from "../../../shared/rentalAgreementRelease";

class AccessoryOfferBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { console.error("Checkout accessory offers unavailable; checkout and stock checks remain separate."); }
  render() {
    return this.state.failed
      ? <p role="status" className="my-4 text-xs text-white/50">Accessory offers are temporarily unavailable.</p>
      : this.props.children;
  }
}

export function CheckoutAccessoryOffers({ items }: { items: CartItem[] }) {
  const scope = JSON.stringify(items.map(item => [item.listingId, item.start, item.end, item.pickupTime, item.returnTime, item.offerType]));
  return <AccessoryOfferBoundary key={scope}><AccessoryOffers items={items} /></AccessoryOfferBoundary>;
}

function AccessoryOffers({ items }: { items: CartItem[] }) {
  const cart = useCart();
  const [adding, setAdding] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);
  const pending = useRef(false);
  async function addAccessory(item: Omit<CartItem, "key">) {
    if (pending.current) return;
    pending.current = true;
    setAdding(item.listingId);
    setAddError(null);
    try {
      if (!await cart.addAsync(item)) setAddError("Couldn’t add this accessory. Check your basket.");
    } catch {
      setAddError("Couldn’t confirm the update. Check your basket before trying again.");
    } finally {
      pending.current = false;
      setAdding(null);
    }
  }
  const ready = RENTAL_DRAFT_RELEASE_READY && items.length > 0 && items.every(item => item.pickupTime && item.returnTime &&
    !(item.start === item.end && item.returnTime! <= item.pickupTime!));
  const args = useMemo(() => ({ items: items.map(item => ({
    listingId: item.listingId as any,
    start: dayMs(item.start),
    end: dayMs(item.end),
    pickupTime: item.pickupTime,
    returnTime: item.returnTime,
    offerType: item.offerType,
  })) }), [items]);
  const result = useQuery(api.liveRecommendations.checkoutAccessoryOffers, ready ? args : "skip");
  const selectedOffers = items.filter(item => item.offerType === CHECKOUT_ACCESSORY_OFFER).length;

  if (!items.length || selectedOffers >= CHECKOUT_ACCESSORY_OFFER_LIMIT || !ready || !result || !result.offers.length) return null;

  return <section aria-label="Compatible accessory offers" className="my-4 overflow-hidden rounded-2xl border border-accent-300/20 bg-[radial-gradient(ellipse_at_top_left,rgba(217,170,112,.10),transparent_65%),rgba(255,255,255,.025)] p-3.5 shadow-[0_12px_32px_rgba(0,0,0,.18)]">
    <div className="mb-3 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <h3 className="text-sm font-semibold text-white/90">Made for your kit</h3>
        <p className="mt-1 text-[11px] leading-4 text-white/50">Available accessories · up to {result.percent}% off</p>
      </div>
      <span className="shrink-0 rounded-full border border-accent-200/20 bg-accent-200/[.07] px-2 py-1 text-[10px] font-medium text-accent-100">Checked live</span>
    </div>
    <div className="space-y-2">
      {result.offers.map(offer => {
        const alreadyAdded = items.some(item => item.listingId === offer.listingId && item.start === offer.start && item.end === offer.end && item.pickupTime === offer.pickupTime && item.returnTime === offer.returnTime);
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
        return <article key={offer.listingId} className="flex min-w-0 items-center gap-2.5 rounded-xl border border-white/[.08] bg-black/20 p-2">
          <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-white/10 bg-white/[.04]">
            <SmartImage src={offer.heroImage} fallbackSources={offer.imageSources ?? []} alt={offer.title} className="h-full w-full" fit="cover" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 text-xs font-medium leading-4 text-white/85">{offer.title}</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
              <span className="text-xs font-semibold text-accent-100">{formatGbp(offer.total)}</span>
              <span className="text-[10px] text-white/35 line-through">{formatGbp(offer.originalTotal)}</span>
              <span className="text-[10px] text-emerald-200/80">{offer.percent}% off</span>
            </div>
          </div>
          <button type="button" disabled={alreadyAdded || adding !== null} onClick={() => void addAccessory(accessory)}
            className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-accent-200/30 bg-accent-200/[.11] px-2.5 text-[11px] font-medium text-accent-50 transition hover:bg-accent-200/[.2] disabled:cursor-not-allowed disabled:opacity-40">
            <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M10 4v12M4 10h12" /></svg>
            {adding === offer.listingId ? "Adding…" : "Add"}
          </button>
        </article>;
      })}
    </div>
    {addError && <p role="alert" className="mt-3 text-xs text-amber-200">{addError}</p>}
  </section>;
}
