"use client";

import Link from "next/link";
import { SmartImage } from "@/components/SmartImage";
import { IconPin, IconTruck } from "@/components/icons";
import { ChatAperture } from "./ChatAperture";
import { DELIVERY_TERMS_VERSION } from "../../../shared/rentalAgreement";
import { DELIVERY_SCOPE_NOTE } from "../../../shared/deliveryScope";
import { deliveryBasketMatchesFingerprint, gafferDeliveryCheckoutHref } from "../../../shared/gafferDeliveryQuote";
import { listingImageSources } from "../../../shared/listingImages";
import { normalizeDeliveryPostcode } from "../../../shared/deliveryPostcode";
import styles from "./GafferDeliveryQuoteCard.module.css";

type DeliveryQuote = {
  postcode: string;
  preferredLeg?: "one_way" | "round_trip" | null;
  oneWayTotal: number;
  roundTripTotal: number;
  timedPricing: boolean;
  vehicleLabel?: string | null;
  groups: Array<{ start: string; end: string; oneWay: number; roundTrip: number }>;
  items: Array<{ listingId: string; title: string; slug?: string | null; image?: string | null; imageSources?: string[]; start: string; end: string; pickupTime?: string; returnTime?: string }>;
  basketFingerprint: string;
};

// A response or persisted conversation may contain incomplete older metadata.
// Do not turn a partial quote into a price or checkout action.
function safeDeliveryQuote(value: unknown): value is DeliveryQuote {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const quote = value as Record<string, unknown>;
  const amount = (value: unknown) => typeof value === "number" && Number.isFinite(value) && value >= 0;
  const date = (value: unknown) => {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  };
  const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
  const optionalString = (value: unknown) => value == null || typeof value === "string";
  const time = (value: unknown) => value == null || typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
  if (typeof quote.postcode !== "string" || !normalizeDeliveryPostcode(quote.postcode) || !amount(quote.oneWayTotal) || !amount(quote.roundTripTotal) ||
      typeof quote.timedPricing !== "boolean" || typeof quote.basketFingerprint !== "string" || !quote.basketFingerprint || !optionalString(quote.vehicleLabel) ||
      !(quote.preferredLeg == null || quote.preferredLeg === "one_way" || quote.preferredLeg === "round_trip")) return false;
  if (!Array.isArray(quote.groups) || !quote.groups.length || !quote.groups.every(group => record(group) && date(group.start) && date(group.end) &&
      (group.start as string) <= (group.end as string) && amount(group.oneWay) && amount(group.roundTrip))) return false;
  return Array.isArray(quote.items) && quote.items.length > 0 && quote.items.every(item => record(item) && typeof item.listingId === "string" && !!item.listingId &&
    typeof item.title === "string" && !!item.title.trim() && date(item.start) && date(item.end) && (item.start as string) <= (item.end as string) &&
    time(item.pickupTime) && time(item.returnTime) && optionalString(item.slug) && optionalString(item.image) &&
    (item.imageSources == null || Array.isArray(item.imageSources) && item.imageSources.every(source => typeof source === "string")));
}

function safeCartContext(value: unknown): value is any[] {
  return Array.isArray(value) && value.every(item => item && typeof item === "object" && !Array.isArray(item) &&
    typeof item.listingId === "string" && typeof item.start === "string" && typeof item.end === "string" &&
    (item.pickupTime == null || typeof item.pickupTime === "string") && (item.returnTime == null || typeof item.returnTime === "string"));
}

function pounds(value: number) {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", minimumFractionDigits: Number.isInteger(value) ? 0 : 2 }).format(value);
}

function dateLabel(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
    ? new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(date)
    : "Date to confirm";
}

function itemPeriod(item: DeliveryQuote["items"][number]) {
  return `${dateLabel(item.start)}${item.pickupTime ? `, ${item.pickupTime}` : ""} – ${dateLabel(item.end)}${item.returnTime ? `, ${item.returnTime}` : ""}`;
}

function groupQuoteItems(items: DeliveryQuote["items"]) {
  const grouped = new Map<string, DeliveryQuote["items"][number] & { key: string; quantity: number }>();
  for (const item of items) {
    const key = JSON.stringify([item.listingId, item.start, item.end, item.pickupTime, item.returnTime]);
    const entry = grouped.get(key);
    if (entry) entry.quantity += 1;
    else grouped.set(key, { ...item, key, quantity: 1 });
  }
  return [...grouped.values()];
}

function DeliveryQuoteArtwork() {
  return <div className={styles.art} data-testid="gaffer-delivery-artwork" aria-hidden="true">
    <ChatAperture />
    <svg className={styles.orbit} viewBox="0 0 160 110" fill="none">
      <g>
        <ellipse cx="80" cy="55" rx="72" ry="28" transform="rotate(-17 80 55)" stroke="currentColor" strokeOpacity=".52" strokeWidth=".8" />
        <circle cx="142" cy="32" r="2" fill="#ffe1a0" />
        <circle cx="23" cy="79" r="1.2" fill="#f3bf72" />
      </g>
      <circle cx="20" cy="31" r="1.4" fill="#ffe1a0" />
      <circle cx="130" cy="83" r="1.1" fill="#f3bf72" />
    </svg>
  </div>;
}

export function GafferDeliveryQuoteCard({ quote, cartItems }: { quote: DeliveryQuote; cartItems: any[] }) {
  if (!safeDeliveryQuote(quote) || !safeCartContext(cartItems)) return <p data-testid="gaffer-delivery-quote-card" role="status" className="mt-3 rounded-xl border border-amber-100/20 bg-amber-100/[.05] p-3 text-xs leading-relaxed text-amber-50">We couldn’t load this delivery quote. Ask Gaffer or the team to check it again.</p>;
  const currentBasket = deliveryBasketMatchesFingerprint(quote.basketFingerprint, cartItems.map(item => ({
    listingId: String(item.listingId ?? ""), start: String(item.start ?? ""), end: String(item.end ?? ""),
    ...(typeof item.pickupTime === "string" ? { pickupTime: item.pickupTime } : {}),
    ...(typeof item.returnTime === "string" ? { returnTime: item.returnTime } : {}),
  })));
  const oneWayHref = gafferDeliveryCheckoutHref("one_way", quote.postcode);
  const roundTripHref = gafferDeliveryCheckoutHref("round_trip", quote.postcode);
  const groupedItems = groupQuoteItems(quote.items);
  const displayedItems = groupedItems.slice(0, 8).map(item => ({ ...item, photos: listingImageSources(item) }));
  const featuredItem = displayedItems[0] ?? null;
  const remainingItems = groupedItems.slice(8).reduce((count, item) => count + item.quantity, 0);
  const differentItemTimes = groupedItems.some(item => item.pickupTime !== featuredItem?.pickupTime || item.returnTime !== featuredItem?.returnTime);
  const showItemDates = !currentBasket || quote.groups.length !== 1 || differentItemTimes;
  const sharedPeriod = !showItemDates ? featuredItem : null;
  const pickupTime = sharedPeriod?.pickupTime;
  const returnTime = sharedPeriod?.returnTime;
  const deliveryTermsHref = `/legal/delivery-disclaimer?version=${encodeURIComponent(DELIVERY_TERMS_VERSION)}`;
  const renderItem = (item: (typeof displayedItems)[number]) => (
    <article key={item.key} data-testid="gaffer-delivery-item" data-featured={item === featuredItem || undefined} className={styles.item}>
      <div className={styles.photo}>
        <SmartImage fit="contain" src={item.photos[0]} fallbackSources={item.photos.slice(1)} alt={`${item.title} listing photo`} loading={item === featuredItem ? "eager" : "lazy"} className="aspect-[4/3] w-full" />
      </div>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className={`break-words text-sm font-semibold leading-snug text-white/95 ${item === featuredItem ? styles.featuredCaption : ""}`}>
          {item.slug ? <Link href={`/gear/${encodeURIComponent(item.slug)}`} className="hover:text-[#f1d0a5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f]">{item.title}</Link> : item.title}
          {item.quantity > 1 && <span className="ml-1.5 whitespace-nowrap text-[#efc88f]" data-testid="gaffer-delivery-item-quantity">×{item.quantity}</span>}
        </p>
        {showItemDates && <p className="mt-1.5 text-[10px] text-white/65">{itemPeriod(item)}</p>}
      </div>
    </article>
  );
  const itemsPanel = displayedItems.length > 1 ? <section aria-label="Other items in this rental" data-testid="gaffer-delivery-items-panel" className={styles.itemsPanel}>
          <h4 className="mb-2 text-xs font-semibold text-white/90 @min-[520px]:text-sm">Other items in this rental</h4>
          <div className={styles.itemList}>
            {displayedItems.slice(1).map(renderItem)}
          </div>
          {remainingItems > 0 && <p className="mt-2 px-0.5 text-[10px] text-white/55">+ {remainingItems} more {remainingItems === 1 ? "item" : "items"} in your basket</p>}
        </section> : null;


  return (
    <section data-testid="gaffer-delivery-quote-card" aria-label="Delivery price preview" className="renter-chat-glass @container relative isolate ml-2 min-w-0 overflow-hidden rounded-[24px] p-3 text-white sm:ml-10 sm:rounded-[28px] sm:p-5">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_50%_0%,#d89f5038,transparent_36%),radial-gradient(ellipse_at_95%_100%,#b072382b,transparent_40%)]" />
      <div className={styles.layout}>
        <div className={styles.quoteIntro}>
        {featuredItem && <div className={styles.featuredItem}>{renderItem(featuredItem)}</div>}
        <div className={styles.details}>
          <header className={styles.hero}>
            {!featuredItem && <DeliveryQuoteArtwork />}
            <h3 className={styles.title}><IconTruck aria-hidden="true" />{currentBasket ? "Delivery quote" : "Earlier quote"}</h3>
            {!currentBasket && <p className={styles.subtitle}>Refresh the price for your current basket.</p>}
            <div className={styles.summary}>
              <span>
              <IconPin aria-hidden="true" className="h-4 w-4 shrink-0 text-[#efc88f]" />
              <strong className="min-w-0 font-semibold tracking-wide text-[#f0ca94]">{quote.postcode}</strong>
              </span>
            </div>
          </header>
          {!currentBasket ? (
            <div className="mt-2 min-w-0 rounded-[14px] border border-amber-100/20 bg-amber-100/[.055] p-2.5 @min-[520px]:p-3">
              <p role="status" className="text-xs leading-relaxed text-[#f4ddb9]">Your basket has changed, so this earlier delivery price may no longer apply.</p>
              <Link href="/checkout" className="mt-2 inline-flex min-h-11 items-center gap-1 rounded-xl border border-[#f1d0a5]/35 bg-[#eac99d]/[.09] px-2.5 py-1 text-xs font-semibold text-[#f6dfc1] hover:bg-[#eac99d]/[.15] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f]">Get a fresh price in checkout <span aria-hidden="true">↗</span></Link>
            </div>
          ) : (
            <div data-testid="gaffer-delivery-options" className="mt-3 grid min-w-0 gap-2 @min-[520px]:mt-4 @min-[520px]:grid-cols-2">
              {([[
                "one_way", "One-way delivery", quote.oneWayTotal, oneWayHref,
              ], [
                "round_trip", "Delivery + collection", quote.roundTripTotal, roundTripHref,
              ]] as const).map(([leg, title, amount, href]) => {
                const preferred = quote.preferredLeg === leg;
                return <Link key={leg} href={href} data-testid={`gaffer-delivery-continue-${leg}`} aria-label={`Continue with ${title.toLowerCase()} at ${pounds(amount)}${preferred ? ", selected option" : ""}`} className={`group flex min-h-12 min-w-0 items-center justify-between gap-2 rounded-[14px] border px-3 py-2 transition-colors hover:border-[#edc58e]/70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f] motion-reduce:transition-none @min-[520px]:min-h-16 @min-[520px]:gap-4 @min-[520px]:px-4 ${preferred ? "border-[#edc58e]/60 bg-[linear-gradient(125deg,#d9a25a31,#a26c3313)] text-[#ffe5bf] shadow-[inset_0_1px_#f4cb9324]" : "border-white/15 bg-white/[.04] text-white/95"}`}>
                  <span className="min-w-0 text-[12px] font-semibold leading-snug @min-[520px]:text-sm">{title}{leg === "one_way" && <span className="mt-0.5 block text-[10px] font-normal leading-snug text-white/70 @min-[520px]:text-xs">Return in Trafalgar Square</span>}{preferred && <span className="mt-1 block text-[10px] font-medium leading-none text-[#f6d2a0]">Selected</span>}</span>
                  <span className="flex shrink-0 items-center gap-1 @min-[520px]:gap-2"><strong className="text-[clamp(19px,4.2cqw,27px)] leading-none font-semibold tracking-tight tabular-nums text-[#f9ddb5]">{pounds(amount)}</strong><span aria-hidden="true" className="text-xs text-[#f0ca94]">↗</span></span>
                </Link>;
              })}
            </div>
          )}
        </div>
        </div>
        {currentBasket && quote.groups.length === 1 && <div data-testid="gaffer-delivery-rental-dates" aria-label="Rental dates and times" className="col-span-full grid grid-cols-2 gap-2 rounded-[14px] border border-white/[.12] bg-white/[.035] px-3 py-2.5 @min-[520px]:px-4 @min-[520px]:py-3">
          {([["Pickup", quote.groups[0].start, pickupTime], ["Return", quote.groups[0].end, returnTime]] as const).map(([label, date, time], index) => <div key={label} className={`flex min-w-0 items-start gap-2 ${index ? "border-l border-white/10 pl-3" : ""}`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 text-[#efc88f] @min-[520px]:h-5 @min-[520px]:w-5"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/></svg>
            <div className="min-w-0">
              <span className="block text-[11px] font-medium text-white/65">{label}</span>
              <strong className="block text-[13px] font-semibold text-white/90">{dateLabel(date)}</strong>
              {time && <span className="block text-[12px] font-medium tabular-nums text-[#efc88f]">{time}</span>}
            </div>
          </div>)}
          {(pickupTime || returnTime) && <p className="col-span-2 text-[10px] text-white/65">London time · Rental schedule</p>}
        </div>}
        {currentBasket && quote.groups.length > 1 && <div data-testid="gaffer-delivery-rental-dates" aria-label="Rental periods" className="col-span-full flex min-w-0 flex-wrap gap-1.5 rounded-[14px] border border-white/10 bg-white/[.025] p-2.5">
          {quote.groups.map((group, index) => <span key={`${group.start}-${group.end}-${index}`} className="rounded-full border border-white/10 bg-black/15 px-2.5 py-1 text-[10px] text-white/65">{dateLabel(group.start)} – {dateLabel(group.end)}</span>)}
        </div>}
        {itemsPanel}
      </div>
      {currentBasket && <div className="relative mt-3 flex min-w-0 flex-col gap-2 border-t border-white/10 pt-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <p data-testid="gaffer-delivery-quote-disclaimer" className="text-[11px] leading-relaxed text-white/65">Checkout confirms the address, price and availability.</p>
          <p className="mt-1 text-[11px] leading-relaxed text-white/65">{DELIVERY_SCOPE_NOTE}</p>
        </div>
        <Link href={deliveryTermsHref} target="_blank" rel="noopener noreferrer" data-testid="gaffer-delivery-terms-link" className="inline-flex min-h-11 w-fit shrink-0 items-center gap-1.5 rounded-full border border-[#e9c38e]/25 bg-[#e9c38e]/[.055] px-3 text-[10px] font-semibold text-[#f3d4a7] underline decoration-[#f3d4a7]/55 underline-offset-4 transition-colors hover:border-[#e9c38e]/45 hover:bg-[#e9c38e]/[.1] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#f4d39f]">Read delivery terms <span aria-hidden="true">↗</span></Link>
      </div>}
    </section>
  );
}
