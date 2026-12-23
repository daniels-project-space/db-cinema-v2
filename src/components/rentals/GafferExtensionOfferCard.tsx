"use client";

import { useEffect, useRef, useState } from "react";
import { SmartImage } from "@/components/SmartImage";
import { rentalTitle } from "@/lib/rentalPresentation";
import { ChatAperture } from "./ChatAperture";
import styles from "./GafferExtensionOfferCard.module.css";

import { matchesExtensionItems, type ExtensionItem } from "@/lib/rentalExtensionSelection";

type OfferLine = {
  index?: number;
  lineIndex?: number;
  listingId?: string;
  title?: string;
  qty?: number;
  end?: number | string;
  originalEnd?: number | string;
  dueAt?: number | string;
  proposedEnd?: number | string;
  extensionEnd?: number | string;
  returnTime?: string | null;
  originalReturnTime?: string | null;
  lineTotal?: number | string | null;
  total?: number | string | null;
  dailyRate?: number | string | null;
  days?: number | null;
  chargeDays?: number | null;
  imageSources?: string[];
  heroImage?: string | null;
  image?: string | null;
  available?: boolean;
  status?: string;
  reason?: string;
  stockBlocked?: boolean;
  selectionConflict?: boolean;
  alternatives?: OfferLine[];
  availability?: "available" | "unchecked";
};

type ExtensionOffer = {
  bookingId?: string;
  quoteStatus?: string;
  extraDays?: number;
  total?: number | string | null;
  benefit?: string | { label?: string; saving?: number | string; amount?: number | string } | null;
  benefitSaving?: number | string | null;
  availableIndexes?: number[];
  items?: OfferLine[];
  availableItems?: OfferLine[];
  unavailableItems?: OfferLine[];
  notSelectedItems?: OfferLine[];
  alternatives?: OfferLine[];
};
type ExtensionRequestStatus = "checking" | "read_failed" | "available" | "existing" | "unavailable";
type BookedItemPhoto = { index?: number; listingId?: string; title: string; imageSources?: string[]; heroImage?: string | null };
type ExtensionOfferCardProps = { offer: ExtensionOffer; bookingId?: string; legacy?: boolean; interactive?: boolean; bookingItems?: BookedItemPhoto[]; requestStatus?: ExtensionRequestStatus; currentItems?: readonly ExtensionItem[]; onRetryRequestStatus?: () => void; rentalChatHref?: string };

// Historic chat metadata can predate the current quote schema. Never render an
// incomplete quote as available: its prices, selections and actions may no
// longer describe the same items. Keep the rest of the conversation usable.
function safeExtensionOffer(value: unknown): value is ExtensionOffer {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const offer = value as Record<string, unknown>;
  const optional = (v: unknown, type: "string" | "number" | "boolean") => v == null || typeof v === type && (type !== "number" || Number.isFinite(v));
  const line = (value: unknown, depth = 0): boolean => {
    if (!value || typeof value !== "object" || Array.isArray(value) || depth > 1) return false;
    const row = value as Record<string, unknown>;
    if (!["listingId", "title", "returnTime", "originalReturnTime", "heroImage", "image", "status", "reason", "availability"].every(key => optional(row[key], "string"))) return false;
    if (!["index", "lineIndex", "qty", "days", "chargeDays"].every(key => optional(row[key], "number"))) return false;
    if (!["available", "stockBlocked", "selectionConflict"].every(key => optional(row[key], "boolean"))) return false;
    if (!["end", "originalEnd", "dueAt", "proposedEnd", "extensionEnd", "lineTotal", "total", "dailyRate"].every(key => row[key] == null || typeof row[key] === "string" || typeof row[key] === "number" && Number.isFinite(row[key]))) return false;
    if (row.imageSources != null && (!Array.isArray(row.imageSources) || !row.imageSources.every(source => typeof source === "string"))) return false;
    return row.alternatives == null || Array.isArray(row.alternatives) && row.alternatives.every(item => line(item, depth + 1));
  };
  if (!optional(offer.bookingId, "string") || !optional(offer.quoteStatus, "string") || !optional(offer.extraDays, "number")) return false;
  if (![offer.total, offer.benefitSaving].every(amount => amount == null || typeof amount === "string" || typeof amount === "number" && Number.isFinite(amount))) return false;
  if (offer.availableIndexes != null && (!Array.isArray(offer.availableIndexes) || !offer.availableIndexes.every(index => Number.isSafeInteger(index) && index >= 0))) return false;
  if (!["items", "availableItems", "unavailableItems", "notSelectedItems", "alternatives"].every(key => offer[key] == null || Array.isArray(offer[key]) && (offer[key] as unknown[]).every(item => line(item)))) return false;
  if (offer.benefit != null && typeof offer.benefit !== "string") {
    if (typeof offer.benefit !== "object" || Array.isArray(offer.benefit) || !optional((offer.benefit as Record<string, unknown>).label, "string")) return false;
  }
  return true;
}

const pounds = (value: unknown) => {
  const amount = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isFinite(amount) ? new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(amount) : null;
};

const dateLabel = (value: unknown) => {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const date = typeof value === "number" ? new Date(value) : new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
  const isoDate = typeof value === "string" ? value.match(/^(\d{4}-\d{2}-\d{2})(?:T|$)/)?.[1] : undefined;
  if (isoDate) {
    const calendarDate = new Date(`${isoDate}T12:00:00Z`);
    if (!Number.isFinite(calendarDate.getTime()) || calendarDate.toISOString().slice(0, 10) !== isoDate) return null;
  }
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
const timeLabel = (value: unknown) => typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null;

const lineIndex = (item: OfferLine, fallback: number) => Number.isSafeInteger(item.lineIndex) ? item.lineIndex! : Number.isSafeInteger(item.index) ? item.index! : fallback;
const lineImage = (item: OfferLine) => {
  const sources = item.imageSources?.filter((value): value is string => typeof value === "string" && value.trim().length > 0) ?? [];
  if (sources.length) return sources;
  const fallback = item.heroImage || item.image;
  return typeof fallback === "string" && fallback.trim() ? [fallback] : [];
};

function OfferItem({ item, bookingId, unavailable = false, notSelected = false, unchecked = false, legacy = false, interactive = true, showPrice = false, featured = false, photoInHeader = false, alternatives = [] }: { item: OfferLine; bookingId?: string; unavailable?: boolean; notSelected?: boolean; unchecked?: boolean; legacy?: boolean; interactive?: boolean; showPrice?: boolean; featured?: boolean; photoInHeader?: boolean; alternatives?: OfferLine[] }) {
  const due = dateLabel(item.originalEnd ?? item.dueAt ?? item.end);
  const proposed = dateLabel(item.proposedEnd ?? item.extensionEnd);
  const originalTime = timeLabel(item.originalReturnTime ?? item.returnTime);
  const proposedTime = timeLabel(item.returnTime);
  const amount = pounds(item.lineTotal ?? item.total);
  const sources = lineImage(item);
  const title = rentalTitle(item.title ?? "Rental item");
  const photoPanel = sources.length > 0 && !photoInHeader;
  const canRequest = !unavailable && !unchecked && !notSelected;
  const stockBlocked = unavailable && item.stockBlocked === true && item.selectionConflict !== true;
  return <article data-testid="extension-offer-item" data-offer-status={notSelected ? "not-selected" : unavailable ? "unavailable" : unchecked ? "unchecked" : "available"} data-featured={featured && sources.length > 0 ? "true" : undefined} className={`min-w-0 overflow-hidden rounded-[20px] border p-3 shadow-[inset_0_1px_rgba(255,255,255,.06)] transition-[border-color,box-shadow,transform] duration-300 hover:-translate-y-0.5 hover:border-white/20 hover:shadow-[inset_0_1px_rgba(255,255,255,.08),0_10px_24px_rgba(0,0,0,.2)] motion-reduce:transform-none motion-reduce:transition-none ${photoPanel ? "grid grid-cols-[minmax(0,1fr)] gap-x-3 gap-y-2 @min-[230px]:grid-cols-[minmax(76px,25%)_minmax(0,1fr)] @min-[480px]:grid-cols-[minmax(90px,22%)_minmax(0,1fr)] @min-[480px]:gap-x-5" : ""} ${unavailable ? "border-amber-200/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(221,177,106,.08),transparent_58%),linear-gradient(145deg,rgba(244,215,173,.075),rgba(255,255,255,.025))]" : "border-white/12 bg-[radial-gradient(ellipse_at_0%_0%,rgba(255,255,255,.045),transparent_60%),linear-gradient(145deg,rgba(255,255,255,.065),rgba(255,255,255,.02))]"}`}>
    {photoPanel && <div data-testid={featured ? "extension-offer-hero-photo" : undefined} className="min-w-0 self-start overflow-hidden rounded-[12px] border border-white/15 bg-[#15171a] shadow-[inset_0_1px_rgba(255,255,255,.1)]">
      <SmartImage src={sources[0]} fallbackSources={sources.slice(1)} alt={`${title} listing photo`} className="block aspect-[4/3] w-full bg-[#15171a] object-contain" />
    </div>}
    <div className={`min-w-0 self-center ${photoPanel ? "@min-[480px]:border-l @min-[480px]:border-white/10 @min-[480px]:pl-3" : ""}`}>
      <div className={`flex min-w-0 gap-2.5 ${featured ? "items-start" : "items-center"}`}>
        <strong className="min-w-0 text-sm font-semibold leading-snug text-white/95 [overflow-wrap:anywhere] sm:text-base">{item.qty ? `${item.qty}× ` : ""}{title}</strong>
      </div>
      <span data-testid="extension-item-outcome" className={`mt-2 inline-flex max-w-full items-start gap-1.5 text-[13px] font-semibold leading-snug @min-[480px]:text-base ${unavailable ? "text-[#f6ce86]" : canRequest ? "text-[#a6e5bb]" : "text-white/75"}`}>
        <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0 @min-[480px]:h-5 @min-[480px]:w-5"><circle cx="10" cy="10" r="7" />{canRequest ? <path d="m6.8 10 2.2 2.2 4.1-4.1" /> : <path d="M10 6.5v4l2.2 1.4" />}</svg>
        {notSelected ? "Not included in this request" : unavailable ? item.selectionConflict === true ? "Choose one item" : stockBlocked ? "Keep original return" : "Needs a fresh check" : unchecked ? "Choose days to check" : "Available to request"}
      </span>
      <div className="mt-2 border-t border-white/10 pt-2">
        {featured && !unavailable && !unchecked && !notSelected ? <div className="grid gap-1.5">
          {due && <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs leading-relaxed text-white/65"><span>Original return </span><span className="font-medium text-white/90 tabular-nums">{due}{originalTime ? ` · ${originalTime}` : ""}</span></p>}
          {proposed && <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-white/[.07] pt-1.5 text-xs leading-relaxed text-white/65"><span>Requested return </span><span className="font-medium text-amber-100 tabular-nums">{proposed}{proposedTime ? ` · ${proposedTime}` : ""}</span></p>}
          {!due && !proposed && <p className="text-xs leading-relaxed text-white/65">Current return unchanged</p>}
        </div> : <div className="flex items-start gap-2"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="mt-0.5 h-4 w-4 shrink-0 text-[#e8c080]"><rect x="3.5" y="5.5" width="17" height="15" rx="2.5"/><path d="M7.5 3v5M16.5 3v5M4 10h16"/></svg>{unavailable || notSelected
          ? <p className="text-xs leading-relaxed text-amber-100/80">Due {due ?? "as scheduled"}{originalTime ? ` · ${originalTime}` : ""}</p>
          : unchecked
            ? <p className="text-xs leading-relaxed text-white/65">Original return · {due ?? "date to confirm"}{originalTime ? ` · ${originalTime}` : ""}</p>
          : <p className="text-xs leading-relaxed text-white/65">{due ? `${legacy || item.originalEnd !== undefined ? "Original" : "Current"} return ${due}${originalTime ? ` · ${originalTime}` : ""}` : "Current return unchanged"}{proposed ? ` · proposed ${proposed}${proposedTime ? ` at ${proposedTime}` : ""}` : ""}</p>}</div>}
        {!unavailable && !unchecked && !notSelected && <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[10px] text-white/45">{item.days && !proposed ? <span>{item.days} extra day{item.days === 1 ? "" : "s"}</span> : null}{item.chargeDays && item.chargeDays !== item.days ? <span>{item.chargeDays} chargeable days</span> : null}{showPrice && amount && <strong className="text-xs font-semibold text-white/85">{amount}</strong>}</div>}
        {unavailable && (item.reason || stockBlocked) && <p className="mt-1 text-[11px] leading-relaxed text-white/65 [overflow-wrap:anywhere]">{stockBlocked && !item.reason ? "Unavailable for extra dates" : stockBlocked && /already booked for (?:the )?extra dates/i.test(item.reason ?? "") ? "Already booked for those dates" : item.reason}</p>}
      </div>
    </div>
    {alternatives.length > 0 && <div className="col-span-full min-w-0 border-t border-white/10 pt-3">
      <p className="mb-2 text-[10px] font-medium uppercase tracking-[.1em] text-amber-100/70">Alternatives · not reserved</p>
      <div className={`grid gap-1.5 ${alternatives.length > 1 ? "@min-[29rem]:grid-cols-2" : "grid-cols-1"}`}>{alternatives.slice(0, 3).map((alternative, index) => {
        const alternativeSources = lineImage(alternative);
        const price = alternative.availability === "available" ? pounds(alternative.total ?? alternative.lineTotal) : null;
        const alternativeTitle = rentalTitle(alternative.title ?? "Alternative item");
        return <div key={`${alternative.title ?? "alternative"}-${index}`} className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[.035] p-2 shadow-[inset_0_1px_rgba(255,255,255,.04)]">
          {alternativeSources.length > 0 && <SmartImage src={alternativeSources[0]} fallbackSources={alternativeSources.slice(1)} alt={`${alternativeTitle} listing photo`} className="h-11 w-11 shrink-0 rounded-lg border border-white/10 bg-black/20 object-contain" />}
              <div className="min-w-0 flex-1"><p className="text-xs font-medium leading-snug text-white/90 [overflow-wrap:anywhere]">{alternativeTitle}</p><p className="mt-1 text-[11px] leading-snug text-white/60">{alternative.availability === "available" ? price ? `${price} estimate · checked` : "Available · checked" : "Check availability"}</p></div>
              {interactive && bookingId && <button type="button" data-testid={`extension-offer-ask-alt-${index}`} aria-label={`Write a message about using ${alternativeTitle} instead`} className="min-h-11 min-w-[44px] w-full shrink-0 rounded-lg sm:w-auto border border-[#e6be87]/25 bg-[#e6be87]/[.06] px-3 py-1.5 text-[11px] font-medium text-[#f5d5a4] transition hover:bg-[#e6be87]/[.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" onClick={() => window.dispatchEvent(new CustomEvent("dbc:prefill-rental-message", { detail: { bookingId, text: `Could you check whether ${alternativeTitle} can replace ${title} during my extension? I understand this suggestion is not reserved and my original return deadline stays in place until the change is agreed and completed.` } }))}>Ask to swap</button>}
        </div>;
      })}</div>
    </div>}
  </article>;
}

export function GafferExtensionOfferCard(props: ExtensionOfferCardProps) {
  if (!safeExtensionOffer(props.offer)) return <p data-testid="gaffer-extension-card" role="status" className="mt-3 rounded-xl border border-amber-100/20 bg-amber-100/[.05] p-3 text-xs leading-relaxed text-amber-50">We couldn’t load this extension. Ask Gaffer or the team to check it again.</p>;
  // Booking photos only decorate the quote; malformed historic photos should
  // neither take down the chat nor change the quote's item identity.
  const bookingItems = Array.isArray(props.bookingItems) ? props.bookingItems.filter(item => item && typeof item === "object" && typeof item.title === "string" &&
    (item.listingId == null || typeof item.listingId === "string") && (item.heroImage == null || typeof item.heroImage === "string") &&
    (item.imageSources == null || Array.isArray(item.imageSources) && item.imageSources.every(source => typeof source === "string"))) : [];
  return <GafferExtensionOfferCardContent {...props} bookingItems={bookingItems} />;
}

function GafferExtensionOfferCardContent({ offer, bookingId, legacy = false, interactive = true, bookingItems = [], requestStatus, currentItems, onRetryRequestStatus, rentalChatHref }: ExtensionOfferCardProps) {
  const [showAllItems, setShowAllItems] = useState(false);
  const restoreStatusFocus = useRef(false);
  const statusHeading = useRef<HTMLHeadingElement>(null);
  const resolveBookedPhoto = (item: OfferLine) => {
    if (lineImage(item).length) return item;
    const itemPosition = Number.isSafeInteger(item.lineIndex) ? item.lineIndex : Number.isSafeInteger(item.index) ? item.index : undefined;
    const itemTitle = item.title ? rentalTitle(item.title) : "";
    // Booking positions can be reused after a swap. Prefer the actual listing
    // and use the position only to distinguish rows already matched by identity.
    const listingMatches = item.listingId ? bookingItems.filter(row => row.listingId === item.listingId) : [];
    const matches = listingMatches.length ? listingMatches : bookingItems.filter(row =>
      (!item.listingId || !row.listingId) && !!itemTitle && rentalTitle(row.title) === itemTitle,
    );
    const bookedItem = matches.find(row => itemPosition !== undefined && row.index === itemPosition) ??
      (matches.length === 1 ? matches[0] : undefined);
    if (!bookedItem) return item;
    return { ...item, imageSources: bookedItem.imageSources, heroImage: bookedItem.heroImage };
  };
  const items = (Array.isArray(offer.items) ? offer.items : []).map(resolveBookedPhoto);
  const availableIndexes = Array.isArray(offer.availableIndexes) ? new Set(offer.availableIndexes) : null;
  const unavailableItems = Array.isArray(offer.unavailableItems) ? offer.unavailableItems : [];
  const unavailableWithPhotos = unavailableItems.map(resolveBookedPhoto);
  const notSelectedItems = (Array.isArray(offer.notSelectedItems) ? offer.notSelectedItems : []).map(resolveBookedPhoto);
  const hasLiveQuote = offer.quoteStatus === "available" || offer.quoteStatus === "partial";
  const unchecked = offer.quoteStatus === "duration_required" || legacy;
  const availableItems = !hasLiveQuote ? [] : Array.isArray(offer.availableItems) ? offer.availableItems.map(resolveBookedPhoto) : availableIndexes
    ? items.filter((item, index) => availableIndexes.has(lineIndex(item, index)))
    : items.filter(item => item.available !== false && !["unavailable", "not_available"].includes(item.status ?? ""));
  const total = hasLiveQuote ? pounds(offer.total) : null;
  const benefit = hasLiveQuote ? (typeof offer.benefit === "string" ? offer.benefit : offer.benefit?.label) : null;
  const saving = hasLiveQuote ? pounds((typeof offer.benefit === "object" ? offer.benefit?.saving ?? offer.benefit?.amount : undefined) ?? offer.benefitSaving) : null;
  const visibleUncheckedItems = showAllItems ? items : items.slice(0, 6);
  const visibleAvailableItems = showAllItems ? availableItems : availableItems.slice(0, 6);
  const visibleUnavailableItems = showAllItems ? unavailableWithPhotos : unavailableWithPhotos.slice(0, 6);
  const visibleNotSelectedItems = showAllItems ? notSelectedItems : notSelectedItems.slice(0, 6);
  const hiddenItemCount = unchecked
    ? Math.max(0, items.length - 6) + Math.max(0, notSelectedItems.length - 6)
    : Math.max(0, availableItems.length - 6) + Math.max(0, unavailableWithPhotos.length - 6) + Math.max(0, notSelectedItems.length - 6);
  const statusLabel = offer.quoteStatus === "duration_required" || legacy ? "Choose duration to check" : offer.quoteStatus === "partial" ? "Some items available" : offer.quoteStatus === "unavailable" ? "Availability not confirmed" : offer.quoteStatus === "available" ? "Availability checked" : "Check unavailable";
  const returnConstraint = unavailableWithPhotos.length > 0 || notSelectedItems.length > 0;
  const estimateNote = hasLiveQuote
    ? returnConstraint ? "Original return times still apply. The team must approve any extension before payment." : "The team must approve the extension before payment."
    : returnConstraint ? "Your original return times still apply." : null;
  const alternatives = Array.isArray(offer.alternatives) ? offer.alternatives : [];
  const quotedIndexes = hasLiveQuote
    ? Array.isArray(offer.availableIndexes) && offer.availableIndexes.length
      ? offer.availableIndexes
      : availableItems.map(item => item.lineIndex ?? item.index)
    : items.map(item => item.lineIndex ?? item.index);
  const lineItemIndexes = [...new Set(quotedIndexes.filter((index): index is number => Number.isSafeInteger(index) && index! >= 0))];
  const availableItemIndexes = availableItems.map(item => item.lineIndex ?? item.index);
  const selectedOfferItems = unchecked ? items : availableItems;
  const proposedTimes = new Set(availableItems.map(item => timeLabel(item.returnTime)));
  const proposedTime = hasLiveQuote && proposedTimes.size === 1 ? proposedTimes.values().next().value : null;
  const expectedItems = selectedOfferItems.map(item => ({ index: item.lineIndex ?? item.index, listingId: item.listingId, qty: item.qty, end: item.originalEnd ?? item.end, returnTime: item.originalReturnTime }));
  const completeIdentity = expectedItems.every(item => Number.isSafeInteger(item.index) && typeof item.listingId === "string" && !!item.listingId && Number.isSafeInteger(item.qty) && item.qty! > 0 && typeof item.end === "number" && Number.isSafeInteger(item.end) && (item.returnTime === null || typeof item.returnTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.returnTime)));
  const ownOffer = !offer.bookingId || offer.bookingId === bookingId;
  const differentRental = !!bookingId && !ownOffer;
  const canViewRequest = interactive && !!bookingId && ownOffer && requestStatus === "existing";
  const matchesCurrentItems = !currentItems || matchesExtensionItems(currentItems, lineItemIndexes, expectedItems);
  const staleEstimate = !!bookingId && ownOffer && hasLiveQuote
    && !!currentItems && completeIdentity && !matchesCurrentItems;
  const canDisplayEstimate = interactive || requestStatus === undefined || !hasLiveQuote ||
    !!currentItems && completeIdentity && (requestStatus === "available" || requestStatus === "existing");
  const mayStartFresh = staleEstimate && requestStatus === "available";
  const canReviewInChat = !interactive && ownOffer && !!rentalChatHref && (requestStatus === "available" || requestStatus === "existing");
  const canStartFresh = interactive && mayStartFresh;
  const canOpenRequest = interactive && !!bookingId && ownOffer && (requestStatus === undefined || requestStatus === "available") && completeIdentity && matchesCurrentItems && (unchecked ? items.length > 0 && lineItemIndexes.length === items.length : hasLiveQuote && availableItems.length > 0 && lineItemIndexes.length === availableItems.length && new Set(availableItemIndexes).size === availableItems.length && availableItemIndexes.every(index => Number.isSafeInteger(index) && lineItemIndexes.includes(index!)));
  const heroItem = !staleEstimate && canDisplayEstimate && hasLiveQuote && availableItems.length === 1 ? availableItems[0] : null;
  const heroSources = heroItem ? lineImage(heroItem) : [];
  useEffect(() => {
    if (requestStatus === "read_failed" || requestStatus === "checking" || !restoreStatusFocus.current) return;
    restoreStatusFocus.current = false;
    if (document.activeElement === document.body) statusHeading.current?.focus();
  }, [requestStatus]);
  if (differentRental) return <p data-testid="gaffer-extension-card" role="status" className="mt-3 rounded-xl border border-amber-100/20 bg-amber-100/[.05] p-3 text-xs leading-relaxed text-amber-50">
    This estimate belongs to a different rental. Ask Gaffer or the team for a fresh extension check.
  </p>;
  return <section data-testid="gaffer-extension-card" aria-label="Extension options for your rental" className="@container mt-3 box-border w-full min-w-0 max-w-full overflow-hidden rounded-[24px] border border-white/[.18] bg-[radial-gradient(ellipse_at_50%_0%,rgba(232,218,196,.105),transparent_54%),radial-gradient(ellipse_at_100%_100%,rgba(211,166,107,.09),transparent_48%),linear-gradient(145deg,rgba(48,49,53,.9),rgba(22,23,27,.96)_58%,rgba(25,26,30,.97))] p-3.5 shadow-[inset_0_1px_rgba(255,255,255,.15),0_18px_42px_rgba(0,0,0,.28)] backdrop-blur-2xl sm:p-5">
    {heroItem && heroSources.length > 0 && <div data-testid="extension-offer-hero-photo" className={styles.heroPhoto} style={{ "--listing-photo": `url(${JSON.stringify(heroSources[0])})` } as React.CSSProperties}>
      <SmartImage src={heroSources[0]} fallbackSources={heroSources.slice(1)} alt={`${rentalTitle(heroItem.title ?? "Rental item")} listing photo`} fit="contain" className={styles.heroImage} />
    </div>}
    <div data-testid="extension-offer-header" className={styles.header}>
      <div className="min-w-0">
          <p className={styles.eyebrow}>Gaffer · Extension quote</p>
          <h4 ref={statusHeading} tabIndex={-1} data-testid="extension-offer-title" className="min-w-0 rounded-sm text-[clamp(18px,6cqw,30px)] font-semibold leading-tight tracking-tight text-white [overflow-wrap:anywhere] focus:outline focus:outline-2 focus:outline-amber-100 @min-[250px]:text-[clamp(18px,4.4cqw,30px)]">{legacy ? "Check extra time" : hasLiveQuote ? "Your extension options" : "Extension check"}</h4>
          {hasLiveQuote && <p className="mt-1 text-sm leading-relaxed text-white/70">Here’s what’s available for a longer rental.</p>}
          <span data-testid="extension-offer-status" className="mt-1 inline-flex max-w-full rounded-full border border-amber-100/25 bg-amber-100/[.06] px-2 py-0.5 text-[10px] leading-snug text-amber-50/85 [overflow-wrap:anywhere]">{staleEstimate ? "Estimate out of date" : !canDisplayEstimate ? "Estimate needs checking" : statusLabel}</span>
      </div>
      <div data-testid="extension-offer-aperture" aria-hidden="true" className={styles.art}><ChatAperture /></div>
    </div>
    {staleEstimate ? <>
      <p className="mt-3 text-center text-xs leading-relaxed text-white/75">{mayStartFresh ? "Your rental has changed. Check a new extension for the current kit and return times." : "Your rental has changed. Check your booking for the latest return times."}</p>
    </> : canDisplayEstimate && <>
    {unchecked && items.length > 0 && <div className={`mt-3 grid gap-2 ${visibleUncheckedItems.length > 1 ? "sm:grid-cols-2" : "grid-cols-1"}`} data-testid="extension-offer-unchecked-items"><p className={`${visibleUncheckedItems.length > 1 ? "sm:col-span-2 " : ""}text-[10px] font-medium uppercase tracking-[.13em] text-white/45`}>Items in this rental · choose extra days to check</p>{visibleUncheckedItems.map((item, index) => <OfferItem key={`unchecked-${lineIndex(item, index)}`} item={item} unchecked interactive={interactive} />)}</div>}
    {availableItems.length > 0 && <div className="mt-3 grid grid-cols-1 gap-2" data-testid="extension-offer-available-items">{visibleAvailableItems.map((item, index) => <OfferItem key={`available-${lineIndex(item, index)}`} item={item} legacy={legacy} interactive={interactive} showPrice={hasLiveQuote && (availableItems.length > 1 || !total)} featured={availableItems.length === 1 && !unchecked} photoInHeader={item === heroItem && heroSources.length > 0} />)}</div>}
    {unavailableWithPhotos.length > 0 && <div className="mt-2 space-y-2" data-testid="extension-offer-unavailable-items">{visibleUnavailableItems.map((item, index) => <OfferItem key={`unavailable-${lineIndex(item, index)}`} item={item} bookingId={bookingId} unavailable interactive={interactive} alternatives={item.alternatives ?? alternatives.filter(candidate => {
      const itemIndex = item.lineIndex ?? item.index;
      const candidateIndex = candidate.lineIndex ?? candidate.index;
      return Number.isSafeInteger(itemIndex) && Number.isSafeInteger(candidateIndex) && candidateIndex === itemIndex;
    })} />)}</div>}
    {notSelectedItems.length > 0 && <div className="mt-3 space-y-2" data-testid="extension-offer-not-selected-items"><p className="text-[10px] font-medium uppercase tracking-[.13em] text-white/45">Not included in this extension</p>{visibleNotSelectedItems.map((item, index) => <OfferItem key={`not-selected-${lineIndex(item, index)}`} item={item} notSelected interactive={interactive} />)}</div>}
    {hiddenItemCount > 0 && <button type="button" data-testid="extension-offer-expand-items" aria-expanded={showAllItems} onClick={() => setShowAllItems(value => !value)} className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-white/10 px-2.5 text-[10px] font-medium text-white/65 transition hover:border-sky-100/20 hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-100/50">{showAllItems ? "Show fewer items" : `Show all items · ${hiddenItemCount} more`}</button>}
    {total && <div data-testid="extension-offer-total" className="mt-3 grid min-w-0 grid-cols-1 items-baseline gap-x-3 gap-y-1 rounded-[17px] border border-[#edbb76]/45 bg-[linear-gradient(115deg,rgba(255,255,255,.085),rgba(238,193,131,.075)_58%,rgba(255,255,255,.025))] px-3.5 py-3 shadow-[inset_0_1px_rgba(255,255,255,.08),0_8px_24px_rgba(0,0,0,.12)] @min-[260px]:grid-cols-[minmax(0,1fr)_auto] @min-[480px]:px-4">
      <p className="min-w-0 text-[9px] font-semibold uppercase tracking-[.08em] text-amber-100/85 @min-[480px]:text-[10px] @min-[480px]:tracking-[.12em]">Estimated extension total</p>
      <strong className="whitespace-nowrap text-xl font-semibold tabular-nums tracking-tight text-[#ffe0a6] @min-[480px]:text-2xl">{total}</strong>
      {(benefit || saving) && <p className="col-span-full min-w-0 text-[11px] leading-snug text-emerald-100/90 [overflow-wrap:anywhere]">{benefit ?? "Member saving"}{saving && <> · <span className="whitespace-nowrap">{benefit ? `saves ${saving}` : saving}</span></>}</p>}
    </div>}
    {!total && (benefit || saving) && <p className="mt-2 text-[10px] text-emerald-100/75">{benefit ?? "Member saving"}{saving ? ` · saves ${saving}` : ""}</p>}
    {offer.quoteStatus === "unavailable" && unavailableItems.length === 0 && <p className="mt-3 text-[11px] text-amber-100/70">The extension could not be checked. Ask the team for help; your original return times still apply.</p>}
    {offer.quoteStatus === "duration_required" && (!interactive || canOpenRequest) && <p className="mt-3 text-[11px] text-white/55">Choose how many extra days in the request form to check current availability and price.</p>}
    {legacy && unavailableItems.length === 0 && <p className="mt-3 text-[11px] leading-relaxed text-white/55">Choose days and items to check the live total.</p>}
    {interactive && (hasLiveQuote && availableItems.length > 0 || unchecked && items.length > 0) && !canOpenRequest && !canViewRequest && requestStatus !== "read_failed" && requestStatus !== "checking" && <p className="mt-2 text-[11px] text-amber-100/70">{requestStatus === "unavailable" ? "An extension is currently unavailable for this rental." : "Ask Gaffer or the team for a fresh extension check."}</p>}
    </>}
    {bookingId && ownOffer && (requestStatus === "read_failed" || requestStatus === "checking") && <div className="mt-3 rounded-xl border border-amber-100/20 bg-amber-100/[.05] p-3 text-xs leading-relaxed text-amber-50">
      <p role="status">{requestStatus === "checking" ? "Checking your extension status…" : "We couldn’t check your extension status."}</p>
      {onRetryRequestStatus && <button type="button" data-testid="gaffer-extension-retry-status" aria-disabled={requestStatus === "checking"} onClick={event => {
        if (requestStatus === "read_failed") {
          restoreStatusFocus.current = document.activeElement === event.currentTarget;
          onRetryRequestStatus();
        }
      }} className="mt-1 min-h-11 rounded-lg border border-amber-100/25 px-3 font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-100 aria-disabled:opacity-65">{requestStatus === "checking" ? "Checking status…" : "Retry extension status"}</button>}
    </div>}
    {!interactive && requestStatus === "unavailable" && <p role="status" className="mt-3 text-xs text-white/70">An extension is currently unavailable for this rental.</p>}
    {canReviewInChat && <a href={rentalChatHref} className="mt-4 inline-flex min-h-11 items-center rounded-xl border border-amber-100/30 px-4 py-2 text-sm text-amber-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{requestStatus === "existing" ? "View extension request" : staleEstimate ? "Check new extension" : "Review extension in rental chat"}</a>}
    {!staleEstimate && canDisplayEstimate && estimateNote && <p data-testid="extension-offer-hold-state" className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-white/75">
      <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" className="mt-px h-4 w-4 shrink-0 text-amber-200"><circle cx="10" cy="10" r="7"/><path d="M10 9v4m0-7h.01"/></svg>
      <span>{estimateNote}</span>
    </p>}
    {(canOpenRequest || canViewRequest || canStartFresh) && <button type="button" data-testid={canStartFresh ? "gaffer-extension-refresh" : "gaffer-extension-open"} onClick={() => {
      const extraDays = typeof offer.extraDays === "number" && Number.isSafeInteger(offer.extraDays) && offer.extraDays >= 1 && offer.extraDays <= 30
        ? offer.extraDays
        : undefined;
      window.dispatchEvent(new CustomEvent("dbc:open-rental-extension", {
        detail: {
          bookingId,
          ...(canOpenRequest ? { ...(extraDays !== undefined ? { extraDays } : {}), ...(proposedTime ? { proposedReturnTime: proposedTime } : {}), lineItemIndexes, expectedItems } : {}),
        },
      }));
    }} className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{canViewRequest ? "View extension request" : canStartFresh ? "Check new extension" : "Choose extension dates"}</button>}
  </section>;
}
