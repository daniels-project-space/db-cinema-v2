"use client";

import { useState } from "react";
import { SmartImage } from "@/components/SmartImage";
import { ChatAperture } from "./ChatAperture";
import { rentalTitle } from "@/lib/rentalPresentation";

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
type ExtensionRequestStatus = "checking" | "available" | "existing" | "unavailable";
type BookedItemPhoto = { index?: number; title: string; imageSources?: string[]; heroImage?: string | null };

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

function OfferItem({ item, bookingId, unavailable = false, notSelected = false, unchecked = false, legacy = false, interactive = true, showPrice = false, alternatives = [] }: { item: OfferLine; bookingId?: string; unavailable?: boolean; notSelected?: boolean; unchecked?: boolean; legacy?: boolean; interactive?: boolean; showPrice?: boolean; alternatives?: OfferLine[] }) {
  const due = dateLabel(item.originalEnd ?? item.dueAt ?? item.end);
  const proposed = dateLabel(item.proposedEnd ?? item.extensionEnd);
  const originalTime = timeLabel(item.originalReturnTime ?? item.returnTime);
  const proposedTime = timeLabel(item.returnTime);
  const amount = pounds(item.lineTotal ?? item.total);
  const sources = lineImage(item);
  const title = rentalTitle(item.title ?? "Rental item");
  return <article data-testid="extension-offer-item" data-offer-status={notSelected ? "not-selected" : unavailable ? "unavailable" : unchecked ? "unchecked" : "available"} className={`min-w-0 rounded-[20px] border p-3 shadow-[inset_0_1px_rgba(255,255,255,.06)] ${unavailable ? "border-amber-200/20 bg-gradient-to-br from-amber-100/[0.07] to-white/[0.025]" : "border-white/10 bg-gradient-to-br from-white/[0.07] to-white/[0.025]"}`}>
    <div className="flex min-w-0 items-center gap-2.5">
      {sources.length > 0 && <SmartImage src={sources[0]} fallbackSources={sources.slice(1)} alt={`${title} listing photo`} className="aspect-square w-[clamp(2.5rem,27%,5rem)] shrink-0 rounded-xl border border-white/10 bg-black/25" />}
      <strong className="min-w-0 text-sm font-semibold leading-snug text-white/95 [overflow-wrap:anywhere] sm:text-base">{item.qty ? `${item.qty}× ` : ""}{title}</strong>
    </div>
    <span className={`mt-2 inline-block max-w-full rounded-full border px-2 py-0.5 text-[11px] ${unavailable ? "border-amber-200/20 bg-amber-100/[.06] text-amber-100/90" : unchecked || notSelected ? "border-white/15 text-white/75" : "border-emerald-200/20 bg-emerald-100/[.05] text-emerald-100/90"}`}>{notSelected ? "Not selected" : unavailable ? item.stockBlocked === true ? "Unavailable when checked" : item.selectionConflict === true ? "Choose one item at a time" : "Needs checking" : unchecked ? "Choose days" : "Available when checked"}</span>
    <div className="mt-2.5 border-t border-white/10 pt-2.5">
        <div className="flex items-start gap-2"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" className="mt-0.5 h-4 w-4 shrink-0 text-[#e8c080]"><rect x="3.5" y="5.5" width="17" height="15" rx="2.5"/><path d="M7.5 3v5M16.5 3v5M4 10h16"/></svg>{unavailable || notSelected
          ? <p className="text-xs leading-relaxed text-amber-100/80">Return as planned · {due ?? "original return date"}{originalTime ? ` · ${originalTime}` : ""}</p>
          : unchecked
            ? <p className="text-xs leading-relaxed text-white/65">Original return · {due ?? "date to confirm"}{originalTime ? ` · ${originalTime}` : ""}</p>
          : <p className="text-xs leading-relaxed text-white/65">{due ? `${legacy || item.originalEnd !== undefined ? "Original" : "Current"} return ${due}${originalTime ? ` · ${originalTime}` : ""}` : "Current return unchanged"}{proposed ? ` · proposed ${proposed}${proposedTime ? ` at ${proposedTime}` : ""}` : ""}</p>}</div>
        {!unavailable && !unchecked && !notSelected && <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[10px] text-white/45">{item.days ? <span>{item.days} extra day{item.days === 1 ? "" : "s"}</span> : null}{showPrice && amount && <strong className="text-xs font-semibold text-white/85">{amount}</strong>}</div>}
        {unavailable && item.reason && <p className="mt-1 text-[10px] leading-relaxed text-white/40">{item.reason}</p>}
    </div>
    {alternatives.length > 0 && <div className="mt-3 border-t border-white/10 pt-3">
          <p className="mb-2 text-[10px] font-medium uppercase tracking-[.1em] text-amber-100/70">{alternatives.slice(0, 3).every(alternative => alternative.availability === "available") ? "Available when checked · not reserved" : "Alternative options · not reserved"}</p>
      <div className={`grid gap-1.5 ${alternatives.length > 1 ? "sm:grid-cols-2" : "grid-cols-1"}`}>{alternatives.slice(0, 3).map((alternative, index) => {
        const alternativeSources = lineImage(alternative);
        const price = alternative.availability === "available" ? pounds(alternative.total ?? alternative.lineTotal) : null;
        const alternativeTitle = rentalTitle(alternative.title ?? "Alternative item");
        return <div key={`${alternative.title ?? "alternative"}-${index}`} className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[.035] p-2 shadow-[inset_0_1px_rgba(255,255,255,.04)]">
          {alternativeSources.length > 0 && <SmartImage src={alternativeSources[0]} fallbackSources={alternativeSources.slice(1)} alt={`${alternativeTitle} listing photo`} className="h-11 w-11 shrink-0 rounded-lg border border-white/10 bg-black/20 object-contain" />}
              <div className="min-w-0 flex-1"><p className="text-xs font-medium leading-snug text-white/90 [overflow-wrap:anywhere]">{alternativeTitle}</p><p className="mt-1 text-[11px] leading-snug text-white/60">{alternative.availability === "available" ? price ? `${price} extension estimate · checked` : "Available when checked" : "Availability not checked · ask us"}</p></div>
              {interactive && bookingId && <button type="button" data-testid={`extension-offer-ask-alt-${index}`} aria-label={`Write a message about using ${alternativeTitle} instead`} className="min-h-11 min-w-[44px] w-full shrink-0 rounded-lg sm:w-auto border border-[#e6be87]/25 bg-[#e6be87]/[.06] px-3 py-1.5 text-[11px] font-medium text-[#f5d5a4] transition hover:bg-[#e6be87]/[.12] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100" onClick={() => window.dispatchEvent(new CustomEvent("dbc:prefill-rental-message", { detail: { bookingId, text: `Could you check whether ${alternativeTitle} can replace ${title} during my extension? I understand this suggestion is not reserved and my original return deadline stays in place until the change is agreed and completed.` } }))}>Write swap message</button>}
        </div>;
      })}</div>
    </div>}
  </article>;
}

export function GafferExtensionOfferCard({ offer, bookingId, legacy = false, interactive = true, bookingItems = [], requestStatus, currentItems }: { offer: ExtensionOffer; bookingId?: string; legacy?: boolean; interactive?: boolean; bookingItems?: BookedItemPhoto[]; requestStatus?: ExtensionRequestStatus; currentItems?: readonly ExtensionItem[] }) {
  const [showAllItems, setShowAllItems] = useState(false);
  const resolveBookedPhoto = (item: OfferLine) => {
    if (lineImage(item).length) return item;
    const itemPosition = Number.isSafeInteger(item.lineIndex) ? item.lineIndex : Number.isSafeInteger(item.index) ? item.index : undefined;
    const titleMatches = bookingItems.filter(row => item.title && row.title === item.title);
    const bookedItem = itemPosition === undefined ? (titleMatches.length === 1 ? titleMatches[0] : undefined) : bookingItems.find(row => row.index === itemPosition);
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
  const statusLabel = offer.quoteStatus === "duration_required" || legacy ? "Choose duration to check" : offer.quoteStatus === "partial" ? "Some available when checked" : offer.quoteStatus === "unavailable" ? "Availability not confirmed" : offer.quoteStatus === "available" ? "Availability checked" : "Check unavailable";
  const alternatives = Array.isArray(offer.alternatives) ? offer.alternatives : [];
  const quotedIndexes = hasLiveQuote
    ? Array.isArray(offer.availableIndexes) && offer.availableIndexes.length
      ? offer.availableIndexes
      : availableItems.map(item => item.lineIndex ?? item.index)
    : items.map(item => item.lineIndex ?? item.index);
  const lineItemIndexes = [...new Set(quotedIndexes.filter((index): index is number => Number.isSafeInteger(index) && index! >= 0))];
  const availableItemIndexes = availableItems.map(item => item.lineIndex ?? item.index);
  const selectedOfferItems = unchecked ? items : availableItems;
  const expectedItems = selectedOfferItems.map(item => ({ index: item.lineIndex ?? item.index, listingId: item.listingId, qty: item.qty, end: item.originalEnd ?? item.end, returnTime: item.originalReturnTime }));
  const completeIdentity = expectedItems.every(item => Number.isSafeInteger(item.index) && typeof item.listingId === "string" && !!item.listingId && Number.isSafeInteger(item.qty) && item.qty! > 0 && typeof item.end === "number" && Number.isSafeInteger(item.end) && (item.returnTime === null || typeof item.returnTime === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.returnTime)));
  const ownOffer = !offer.bookingId || offer.bookingId === bookingId;
  const canViewRequest = interactive && !!bookingId && ownOffer && requestStatus === "existing";
  const matchesCurrentItems = !currentItems || matchesExtensionItems(currentItems, lineItemIndexes, expectedItems);
  const canOpenRequest = interactive && !!bookingId && ownOffer && (requestStatus === undefined || requestStatus === "available") && completeIdentity && matchesCurrentItems && (unchecked ? items.length > 0 && lineItemIndexes.length === items.length : hasLiveQuote && availableItems.length > 0 && lineItemIndexes.length === availableItems.length && new Set(availableItemIndexes).size === availableItems.length && availableItemIndexes.every(index => Number.isSafeInteger(index) && lineItemIndexes.includes(index!)));
  return <section data-testid="gaffer-extension-card" aria-label="Extension options for your rental" className="mt-3 overflow-hidden rounded-[26px] border border-white/20 bg-[radial-gradient(ellipse_at_100%_100%,rgba(169,111,49,.2),transparent_42%),linear-gradient(145deg,rgba(43,44,48,.96),rgba(23,24,27,.97)_48%,rgba(28,27,27,.97))] p-4 shadow-[inset_0_1px_rgba(255,255,255,.12),0_16px_40px_rgba(0,0,0,.3)] backdrop-blur-xl sm:p-6">
    <div className="text-center"><div className="mx-auto flex h-20 items-center justify-center sm:h-24"><div className="scale-[.82] sm:scale-100"><ChatAperture /></div></div><p className="mt-1 text-[10px] font-medium uppercase tracking-[.15em] text-amber-100/65">Your rental · extension</p><h4 className="mt-2 text-xl font-semibold tracking-tight text-white">{legacy ? "Check extra time" : hasLiveQuote ? "Extension estimate" : "Extension check"}</h4><span className="mt-2 inline-flex rounded-full border border-amber-100/20 bg-amber-100/[.06] px-3 py-1 text-[11px] text-amber-50/85">{statusLabel}</span></div>
    {total && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-100/20 bg-gradient-to-r from-white/[.09] to-amber-100/[.05] px-4 py-3.5 shadow-[inset_0_1px_rgba(255,255,255,.06)]"><div className="min-w-0"><p className="text-[10px] font-semibold uppercase tracking-[.1em] text-amber-100/80">Proposed total · available items only</p>{benefit && <p className="mt-1 text-xs text-emerald-100/85">{benefit}{saving ? ` · saves ${saving}` : ""}</p>}{!benefit && saving && <p className="mt-1 text-xs text-emerald-100/85">Member saving · {saving}</p>}</div><strong className="text-2xl font-semibold tracking-tight text-amber-100">{total}</strong></div>}
    {!total && (benefit || saving) && <p className="mt-2 text-[10px] text-emerald-100/75">{benefit ?? "Member saving"}{saving ? ` · saves ${saving}` : ""}</p>}
    {unchecked && items.length > 0 && <div className={`mt-3 grid gap-2 ${visibleUncheckedItems.length > 1 ? "sm:grid-cols-2" : "grid-cols-1"}`} data-testid="extension-offer-unchecked-items"><p className={`${visibleUncheckedItems.length > 1 ? "sm:col-span-2 " : ""}text-[10px] font-medium uppercase tracking-[.13em] text-white/45`}>Items in this rental · choose extra days to check</p>{visibleUncheckedItems.map((item, index) => <OfferItem key={`unchecked-${lineIndex(item, index)}`} item={item} unchecked interactive={interactive} />)}</div>}
    {availableItems.length > 0 && <div className="mt-3 grid grid-cols-1 gap-2" data-testid="extension-offer-available-items">{visibleAvailableItems.map((item, index) => <OfferItem key={`available-${lineIndex(item, index)}`} item={item} legacy={legacy} interactive={interactive} showPrice={hasLiveQuote} />)}</div>}
    {unavailableWithPhotos.length > 0 && <div className="mt-3 space-y-2" data-testid="extension-offer-unavailable-items"><p className="text-[10px] font-medium uppercase tracking-[.13em] text-amber-100/70">Keep these on the original schedule</p>{visibleUnavailableItems.map((item, index) => <OfferItem key={`unavailable-${lineIndex(item, index)}`} item={item} bookingId={bookingId} unavailable interactive={interactive} alternatives={item.alternatives ?? alternatives.filter(candidate => {
      const itemIndex = item.lineIndex ?? item.index;
      const candidateIndex = candidate.lineIndex ?? candidate.index;
      return Number.isSafeInteger(itemIndex) && Number.isSafeInteger(candidateIndex) && candidateIndex === itemIndex;
    })} />)}</div>}
    {notSelectedItems.length > 0 && <div className="mt-3 space-y-2" data-testid="extension-offer-not-selected-items"><p className="text-[10px] font-medium uppercase tracking-[.13em] text-white/45">Not included in this extension</p>{visibleNotSelectedItems.map((item, index) => <OfferItem key={`not-selected-${lineIndex(item, index)}`} item={item} notSelected interactive={interactive} />)}</div>}
    {(unavailableWithPhotos.length > 0 || notSelectedItems.length > 0) && <p className="mt-2 text-[11px] text-white/50">Return dates shown are from this check. See your rental for the latest deadlines.</p>}
    {hiddenItemCount > 0 && <button type="button" data-testid="extension-offer-expand-items" aria-expanded={showAllItems} onClick={() => setShowAllItems(value => !value)} className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-white/10 px-2.5 text-[10px] font-medium text-white/65 transition hover:border-sky-100/20 hover:bg-white/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-100/50">{showAllItems ? "Show fewer items" : `Show all items · ${hiddenItemCount} more`}</button>}
    {offer.quoteStatus === "unavailable" && unavailableItems.length === 0 && <p className="mt-3 text-[11px] text-amber-100/70">The extension could not be checked. Ask the team for help; your original return times still apply.</p>}
    {offer.quoteStatus === "duration_required" && (!interactive || canOpenRequest) && <p className="mt-3 text-[11px] text-white/55">Choose how many extra days in the request form to check current availability and price.</p>}
    {legacy && unavailableItems.length === 0 && <p className="mt-3 text-[11px] leading-relaxed text-white/55">Choose days and items to check the live total.</p>}
    {!legacy && hasLiveQuote && <p className="mt-3 text-[11px] leading-relaxed text-white/55">Estimate only · return time may change the price. Team approval required.</p>}
    {interactive && (hasLiveQuote && availableItems.length > 0 || unchecked && items.length > 0) && !canOpenRequest && !canViewRequest && <p className="mt-2 text-[11px] text-amber-100/70">{requestStatus === "checking" ? "Checking your rental…" : requestStatus === "unavailable" ? "An extension is currently unavailable for this rental." : "Ask Gaffer or the team for a fresh extension check."}</p>}
    {(canOpenRequest || canViewRequest) && <button type="button" data-testid="gaffer-extension-open" onClick={() => {
      const extraDays = typeof offer.extraDays === "number" && Number.isSafeInteger(offer.extraDays) && offer.extraDays >= 1 && offer.extraDays <= 30
        ? offer.extraDays
        : undefined;
      window.dispatchEvent(new CustomEvent("dbc:open-rental-extension", {
        detail: {
          bookingId,
          ...(canOpenRequest ? { ...(extraDays !== undefined ? { extraDays } : {}), lineItemIndexes, expectedItems } : {}),
        },
      }));
    }} className="mt-4 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-gradient-to-r from-[#ffda90] to-[#c99452] px-4 py-2 text-sm font-semibold text-[#17120d] shadow-[inset_0_1px_rgba(255,255,255,.35)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-100">{canViewRequest ? "View extension request" : "Choose extension dates"}</button>}
  </section>;
}
