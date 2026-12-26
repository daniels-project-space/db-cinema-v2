"use client";

import { pickRentalDates, withinRentalDateSpan } from "@/lib/dateSelection";
import { addDaysIso, isCalendarDate, londonCalendarMonth, londonDateIso } from "@/lib/dates";
import { LivePriceAmount } from "@/components/LivePriceAmount";
import { displayTitleParts } from "../../../../shared/displayTitle";

import { useEffect, useMemo, useRef, useState } from "react";
import type { TouchEvent as ReactTouchEvent } from "react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { useChatReadTimeout } from "@/lib/useChatReadTimeout";
import { api } from "@cvx/_generated/api";
import Link from "next/link";
import { SiteHeader } from "@/components/SiteHeader";
import { BookingPanel } from "@/components/booking/BookingPanel";
import { useCart } from "@/components/cart/CartProvider";
import { readStoredShootDates } from "@/lib/useShootDates";
import { GearDetailAlternatives } from "@/components/booking/GearDetailAlternatives";
import {RentalContentsList} from "@/components/booking/RentalContentsList";
import { CompatibleAddOns } from "@/components/booking/CompatibleAddOns";
import { Recommendations } from "@/components/Recommendations";
import { useGafferFocus } from "@/components/gaffer/GafferFocus";
import { SmartImage } from "@/components/SmartImage";
import { daysInclusive } from "@/components/booking/Calendar";
import { IconCheck, IconChevronLeft, IconChevronRight } from "@/components/icons";

import { isHyggloRentedMarker } from "../../../../shared/listingDateBlocks";

function expandUnavailable(raw: string[]): Set<string> {
  const set = new Set<string>();
  // Hygglo RENTED markers describe one Hygglo listing, not free physical
  // stock; the live calendar stock check decides those days.
  for (const e of raw.filter(entry => !isHyggloRentedMarker(entry))) {
    if (/^\d{4}-\d{2}-\d{2}/.test(e)) {
      set.add(e.slice(0, 10));
      continue;
    }
    try {
      const o = JSON.parse(e);
      const from = o.from ?? o.start ?? o.date;
      const to = o.to ?? o.end ?? from;
      if (from) {
        let cur = String(from).slice(0, 10);
        const last = String(to).slice(0, 10);
        for (let i = 0; i < 400 && cur <= last; i++) {
          set.add(cur);
          cur = addDaysIso(cur, 1);
        }
      }
    } catch {}
  }
  return set;
}

function ShareButton({ title }: { title: string }) {
  const [copied, setCopied] = useState(false);
  async function share() {
    const url = typeof window !== "undefined" ? window.location.href : "";
    const nav = navigator as any;
    if (nav.share) {
      try {
        await nav.share({ title, url });
        return;
      } catch {}
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {}
  }
  return (
    <button
      onClick={share}
      data-testid="listing-share-button"
      aria-label={copied ? "Listing link copied to clipboard" : `Share ${title}`}
      className="mt-3 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-white/10 px-3 py-2 text-xs font-medium text-white/65 transition hover:border-accent-300/40 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-300"
    >
      {copied ? <><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="m4 10 4 4 8-8" /></svg>Copied</> : <><svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="15.5" cy="4.5" r="2.25" /><circle cx="4.5" cy="10" r="2.25" /><circle cx="15.5" cy="15.5" r="2.25" /><path d="m6.6 8.9 6.8-3.3M6.6 11.1l6.8 3.3" /></svg>Share</>}
    </button>
  );
}

export default function GearDetailClient({ slug, initialListing, initialReadFailed = false }: {
  slug: string;
  initialListing?: NonNullable<import("convex/server").FunctionReturnType<typeof api.catalog.getListingBySlug>>;
  initialReadFailed?: boolean;
}) {
  const { focusedId } = useGafferFocus();
  const [readAttempt, setReadAttempt] = useState(0);
  const { data: liveListing, failed: listingReadFailed } = useOptionalConvexQuery(api.catalog.getListingBySlug, { slug, readAttempt });
  const listing = liveListing === undefined ? initialListing : liveListing;
  const pricesReady = liveListing !== undefined && liveListing !== null;
  const listingReadTimedOut = useChatReadTimeout(liveListing === undefined && !listingReadFailed ? JSON.stringify([slug, readAttempt]) : null);
  const listingNeedsRetry = listingReadFailed || listingReadTimedOut
    || (initialReadFailed && readAttempt === 0 && liveListing === undefined);
  const listingRetryPending = readAttempt > 0 && liveListing === undefined && !listingNeedsRetry;
  const { data: reviewStats } = useOptionalConvexQuery(api.reviews.stats, {});

  const cart = useCart();
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const [expiredLinkedDates, setExpiredLinkedDates] = useState(false);
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const saved = query.has("start") || query.has("end") ? null : readStoredShootDates();
    const from = query.get("start") ?? saved?.start;
    const to = query.get("end") ?? saved?.end;
    if (!from || !to || !isCalendarDate(from) || !isCalendarDate(to) || to < from || !withinRentalDateSpan(from, to)) return;
    const today = londonDateIso();
    if (from < today) {
      setExpiredLinkedDates(true);
      return;
    }
    if (from > addDaysIso(today, 730)) return;
    setStart(from);
    setEnd(to);
    const [year, selectedMonth] = from.split("-").map(Number);
    setMonth(new Date(year, selectedMonth - 1, 1));
  }, []);
  const [imgIdx, setImgIdx] = useState(0);
  const galleryTouchStart = useRef<{ x: number; y: number } | null>(null);
  const thumbnailRail = useRef<HTMLDivElement>(null);
  useEffect(() => setImgIdx(0), [slug]);
  const activeImageIndex = Math.max(0, Math.min(imgIdx, (listing?.gallery.length ?? 0) - 1));
  useEffect(() => {
    const rail = thumbnailRail.current;
    const selected = rail?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!rail || !selected) return;
    const railBounds = rail.getBoundingClientRect();
    const photoBounds = selected.getBoundingClientRect();
    const inset = 4;
    if (photoBounds.left < railBounds.left + inset) {
      rail.scrollLeft += photoBounds.left - railBounds.left - inset;
    } else if (photoBounds.right > railBounds.right - inset) {
      rail.scrollLeft += photoBounds.right - railBounds.right + inset;
    }
  }, [activeImageIndex, listing?._id, listing?.gallery.length]);
  const bookingPanelRef = useRef<HTMLDivElement>(null);
  const [bookingActionVisible, setBookingActionVisible] = useState(false);
  // Demand listings can enter the renter's kit so checkout can label them
  // unavailable and collect demand. They never run a stock quote or create a
  // reservation; confirmed stock keeps the normal booking path, while other
  // non-bookable listings use the live alternatives flow.
  const isDisplayOnly = !!listing?.displayOnly && !listing?.marketingOnly;
  const canChooseDates = !!listing && !listingNeedsRetry && !listingRetryPending && !isDisplayOnly && (listing.marketingOnly || listing.bookable !== false);
  const [month, setMonth] = useState(londonCalendarMonth);

  // The shared Gaffer launcher is fixed to the bottom of the viewport. When
  // the product date shortcut is present, move both the launcher and its chat
  // panel above that dock so it cannot cover the price or booking action.
  useEffect(() => {
    const body = document.body;
    if (canChooseDates && !bookingActionVisible) body.dataset.mobileBookingDock = "true";
    else delete body.dataset.mobileBookingDock;
    return () => {
      if (body.dataset.mobileBookingDock === "true") delete body.dataset.mobileBookingDock;
    };
  }, [canChooseDates, bookingActionVisible]);

  function handleGalleryTouchStart(event: ReactTouchEvent<HTMLDivElement>) {
    if (event.touches.length !== 1) {
      galleryTouchStart.current = null;
      return;
    }
    const touch = event.touches[0];
    galleryTouchStart.current = { x: touch.clientX, y: touch.clientY };
  }

  function handleGalleryTouchEnd(event: ReactTouchEvent<HTMLDivElement>) {
    const start = galleryTouchStart.current;
    galleryTouchStart.current = null;
    if (!start || event.changedTouches.length !== 1 || gallery.length < 2) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    // Let the browser keep vertical page scrolling. Only a deliberate,
    // predominantly horizontal gesture changes the selected product photo.
    if (Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(dy) * 1.25) return;
    setImgIdx((current) => (Math.min(current, gallery.length - 1) + (dx < 0 ? 1 : -1) + gallery.length) % gallery.length);
  }

  function pick(iso: string) {
    setExpiredLinkedDates(false);
    const next = pickRentalDates(start, end, iso);
    setStart(next.start);
    setEnd(next.end);
  }

  const unavailable = useMemo(
    () => expandUnavailable(listing?.unavailableDates ?? []),
    [listing?.unavailableDates],
  );
  const days = start && end ? daysInclusive(start, end) : 0;

  useEffect(() => {
    const panel = bookingPanelRef.current;
    const action = panel?.querySelector<HTMLElement>('[data-testid="booking-add-to-kit"]');
    if (!action || !canChooseDates || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(
      ([entry]) => setBookingActionVisible(entry.isIntersecting && entry.intersectionRatio >= 0.99),
      { rootMargin: "0px 0px -72px 0px", threshold: [0, 0.99, 1] },
    );
    observer.observe(action);
    return () => observer.disconnect();
  }, [canChooseDates, listing?._id]);

  const listingRetry = <div className="rounded-2xl border border-white/10 bg-white/[.035] p-5 text-sm text-white/80">
    <p role="status">{listingRetryPending ? "Checking listing…" : "Couldn’t check this listing."}</p>
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button type="button" aria-disabled={listingRetryPending} className="btn-ghost min-h-11 px-4 aria-disabled:opacity-60" onClick={() => {
        if (!listingRetryPending) setReadAttempt(attempt => attempt + 1);
      }}>Retry listing</button>
      <Link href="/contact" className="inline-flex min-h-11 items-center px-4 text-accent-400 hover:text-white">Ask about this gear</Link>
    </div>
  </div>;
  if (listing === undefined)
    return (
      <>
        <SiteHeader />
        <main className="mx-auto max-w-7xl px-6 py-10">
          {listingNeedsRetry || listingRetryPending ? listingRetry : <>
          <div className="h-4 w-24 animate-pulse rounded bg-charcoal-800" />
          <div className="mt-8 grid gap-10 lg:grid-cols-2">
            <div>
              <div className="aspect-[4/3] animate-pulse rounded-2xl bg-charcoal-800" />
              <div className="mt-6 h-3 w-1/4 animate-pulse rounded bg-charcoal-800" />
              <div className="mt-3 h-7 w-2/3 animate-pulse rounded bg-charcoal-800" />
              <div className="mt-4 h-3 w-full animate-pulse rounded bg-charcoal-800" />
            </div>
            <div className="h-96 animate-pulse rounded-2xl bg-charcoal-800/60" />
          </div></>}
        </main>
      </>
    );
  if (listing === null)
    return (
      <>
        <SiteHeader />
        <main className="mx-auto max-w-7xl px-6 py-24 text-center">
          <div className="hud-label">404 · Reel not found</div>
          <p className="mt-4 text-white/40">
            That listing doesn&apos;t exist (anymore).
          </p>
          <Link href="/gear" className="btn-ghost mt-6 px-6 py-2.5 text-sm">
            Back to gear
          </Link>
        </main>
      </>
    );

  const gallery = listing.gallery.length
    ? listing.gallery
    : ([listing.heroImage].filter(Boolean) as string[]);
  const hero = gallery[activeImageIndex] ?? null;
  const k: any = (listing as any).knowledge ?? {};

  function jumpToBookingPanel() {
    const panel = bookingPanelRef.current;
    if (!panel) return;
    const action = start && end ? panel.querySelector<HTMLElement>('[data-testid="booking-add-to-kit"]') : null;
    const target = action ?? panel;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: action ? "center" : "start" });
    window.setTimeout(() => target.focus({ preventScroll: true }), reduceMotion ? 0 : 350);
  }

  return (
    <>
      <SiteHeader />
      <main data-listing-id={listing._id} data-gaffer-focused={focusedId === listing._id || undefined} className="section-window mx-auto max-w-7xl px-4 pt-6 pb-[calc(4rem+env(safe-area-inset-bottom,0px))] sm:px-6 sm:pt-10 sm:pb-[calc(4rem+env(safe-area-inset-bottom,0px))] lg:py-10">
        <Link
          href="/gear"
          className="group inline-flex items-center gap-1.5 text-sm text-white/40 transition-colors hover:text-white"
        >
          <IconChevronLeft className="h-4 w-4 transition-transform group-hover:-translate-x-0.5" />
          All gear
        </Link>

        <div className="mt-5 grid gap-6 sm:mt-6 sm:gap-10 lg:grid-cols-2">
          {/* gallery + copy */}
          <div className="page-in min-w-0">
            <div
              className="spot gradient-border group relative touch-pan-y overflow-hidden rounded-2xl"
              data-testid="product-photo-gallery"
              onTouchStart={handleGalleryTouchStart}
              onTouchEnd={handleGalleryTouchEnd}
              onTouchCancel={() => { galleryTouchStart.current = null; }}
            >
              <SmartImage fit="contain" loading="eager"
                key={hero ?? "none"}
                src={hero}
                fallbackSources={gallery}
                alt={listing.title}
                className="aspect-[3/2] sm:aspect-video lg:aspect-[4/3]"
                imgClassName="transition-transform duration-700 ease-out group-hover:scale-[1.04]"
              />
              {gallery.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setImgIdx((activeImageIndex - 1 + gallery.length) % gallery.length)}
                    aria-label="Previous product photo"
                    className="absolute left-2 top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/55 text-white shadow-lg backdrop-blur-md transition hover:bg-black/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300 lg:hidden"
                  >
                    <IconChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setImgIdx((activeImageIndex + 1) % gallery.length)}
                    aria-label="Next product photo"
                    className="absolute right-2 top-1/2 z-10 grid h-11 w-11 -translate-y-1/2 place-items-center rounded-full border border-white/20 bg-black/55 text-white shadow-lg backdrop-blur-md transition hover:bg-black/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300 lg:hidden"
                  >
                    <IconChevronRight className="h-5 w-5" />
                  </button>
                  <span aria-live="polite" className="absolute bottom-3 right-3 z-10 rounded-full border border-white/15 bg-black/60 px-2.5 py-1 font-mono text-[10px] text-white/85 backdrop-blur-md lg:hidden">
                    {activeImageIndex + 1} / {gallery.length}
                  </span>
                </>
              )}
              <div
                className="pointer-events-none absolute left-3 top-3 hidden sm:block"
                aria-hidden
              >
                <span className="hud-label rounded bg-black/45 px-2 py-1">
                  {listing.category} <span className="tick">/</span>{" "}
                  {String(gallery.length ? activeImageIndex + 1 : 0).padStart(2, "0")}—
                  {String(gallery.length).padStart(2, "0")}
                </span>
              </div>
            </div>
            {gallery.length > 1 && (
              <div ref={thumbnailRail} className="mt-3 flex gap-2.5 overflow-x-auto px-1 pb-2 pt-1">
                {gallery.map((g, i) => (
                  <button
                    key={i}
                    onClick={() => setImgIdx(i)}
                    aria-label={`Photo ${i + 1} of ${gallery.length}`}
                    aria-pressed={i === activeImageIndex}
                    className={`w-16 shrink-0 overflow-hidden rounded-lg transition-all sm:w-20 ${
                      i === activeImageIndex
                        ? "ring-2 ring-accent-400"
                        : "opacity-55 ring-1 ring-white/10 hover:opacity-90"
                    }`}
                  >
                    <SmartImage fit="contain" src={g} alt={`${listing.title} — photo ${i + 1}`} className="aspect-square" />
                  </button>
                ))}
              </div>
            )}

            <span className="hud-label mt-7 block !text-accent-400/90">
              {listing.category}
            </span>
            <h1 className="mt-2 font-display text-2xl font-bold tracking-tight text-white lg:text-4xl">
              {displayTitleParts(listing.title).title}
            </h1>
            {displayTitleParts(listing.title).detail && <p data-testid="gear-title-detail" className="mt-1 text-sm text-white/55">{displayTitleParts(listing.title).detail}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              {reviewStats && reviewStats.count > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 text-white/70">
                  <span className="text-amber-300">★</span>{" "}
                  {reviewStats.average}
                  <span className="text-white/40">
                    {" "}
                    · {reviewStats.count} verified hires
                  </span>
                </span>
              )}
              {((listing as any).demandScore ?? 0) >= 120 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-accent-500/15 px-2.5 py-1 font-medium text-accent-200">
                  Crew favourite
                </span>
              ) : ((listing as any).demandScore ?? 0) >= 30 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2.5 py-1 text-white/60">
                  Popular with London crews
                </span>
              ) : null}
              <ShareButton title={listing.title} />
            </div>
            <p className="mt-4 text-balance leading-relaxed text-white/60">
              {listing.description || k.summary ||
                `Professional ${listing.category.toLowerCase()} for hire in London. Pick your dates and the longer you rent, the better the per-day rate. Delivered across London or collect central.`}
            </p>

            {listing.description ? <RentalContentsList listing={listing}/> : null}
            <CompatibleAddOns slug={listing.slug} title={listing.title} start={start} end={end} onChooseDates={jumpToBookingPanel} />
            {Array.isArray(k.features) && k.features.length > 0 && (
              <details data-testid="gear-specs-accordion" className="group mt-6 rounded-2xl border border-white/[0.07] bg-white/[0.025]">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-medium text-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300/70 [&::-webkit-details-marker]:hidden"><span>Key specs</span><span aria-hidden="true" className="shrink-0 text-accent-300 transition-transform group-open:rotate-180">⌄</span></summary>
              <ul className="grid grid-cols-1 gap-2.5 border-t border-white/[0.07] px-4 pb-4 pt-3 sm:grid-cols-2">
                {k.features.slice(0, 6).map((f: string, i: number) => (
                  <li
                    key={i}
                    className="flex items-start gap-2.5 text-sm text-white/65"
                  >
                    <span className="mt-0.5 flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-full bg-accent-500/15 text-accent-400">
                      <IconCheck className="h-3 w-3" />
                    </span>
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
              </details>
            )}

            {!!(k.bestFor?.length || k.tips?.length || k.limits?.length) && (
              <details data-testid="gear-tips-accordion" className="group mt-3 rounded-2xl border border-white/[0.07] bg-white/[0.025]">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-medium text-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300/70 [&::-webkit-details-marker]:hidden"><span>Best for, tips &amp; good to know</span><span aria-hidden="true" className="shrink-0 text-accent-300 transition-transform group-open:rotate-180">⌄</span></summary>
              <div className="space-y-5 border-t border-white/[0.07] px-4 pb-4 pt-3 text-sm">
                {k.bestFor?.length > 0 && (
                  <div>
                    <div className="hud-label">Best for</div>
                    <div className="mt-1.5 capitalize text-white/70">
                      {k.bestFor.join("  ·  ")}
                    </div>
                  </div>
                )}
                {k.tips?.length > 0 && (
                  <div>
                    <div className="hud-label">Pro tips</div>
                    <ul className="mt-1.5 space-y-1.5 text-white/65">
                      {k.tips.slice(0, 3).map((t: string, i: number) => (
                        <li key={i} className="flex gap-2">
                          <span className="text-accent-400">›</span>
                          {t}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {k.limits?.length > 0 && (
                  <div>
                    <div className="hud-label">Good to know</div>
                    <ul className="mt-1.5 space-y-1.5 text-white/55">
                      {k.limits.slice(0, 3).map((t: string, i: number) => (
                        <li key={i} className="flex gap-2">
                          <span className="text-amber-400/80">!</span>
                          {t}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              </details>
            )}
            <details data-testid="gear-rental-rules-accordion" className="group mt-3 rounded-2xl border border-white/[0.07] bg-white/[0.025]">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-2xl px-4 py-3 text-sm font-medium text-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-300/70 [&::-webkit-details-marker]:hidden"><span>Rental terms, ID check &amp; security</span><span aria-hidden="true" className="shrink-0 text-accent-300 transition-transform group-open:rotate-180">⌄</span></summary>
              <div className="space-y-2 border-t border-white/[0.07] px-4 pb-4 pt-3 text-sm text-white/60">
                <p>ID verification, rental security, cancellation and damage terms are shown in full at checkout, before you pay.</p>
                <p><Link href="/how-it-works" className="text-accent-300 underline underline-offset-4 hover:text-white">How renting works</Link></p>
              </div>
            </details>
          </div>

          <div
            id="rental-booking-panel"
            ref={bookingPanelRef}
            tabIndex={-1}
            aria-label={canChooseDates ? "Choose rental dates and add this listing to your kit" : "Listing availability"}
            className="page-in min-w-0 scroll-mt-24 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400/60 lg:sticky lg:top-24 lg:self-start"
            style={{ animationDelay: "0.15s" }}
          >
            {expiredLinkedDates && <p className="mb-3 text-sm text-white/70" role="status">The dates in this link have passed. Choose new dates below.</p>}
            {listingNeedsRetry || listingRetryPending ? listingRetry : !canChooseDates ? (
              <GearDetailAlternatives
                listing={listing as any}
                start={start}
                end={end}
                month={month}
                onPick={pick}
                onMonthChange={setMonth}
              />
            ) : (
              <BookingPanel
                listing={listing as any}
                start={start}
                end={end}
                month={month}
                onPick={pick}
                onEndChange={setEnd}
                onMonthChange={setMonth}
                unavailable={unavailable}
                demand={(listing as any).demandScore ?? 0}
                touchFriendlyCalendar
                pricesReady={pricesReady}
                onAdded={cart.open}
              />
            )}
          </div>
        </div>

        <Recommendations
          slug={listing.slug}
          start={start}
          end={end}
          days={days}
          onChooseDates={jumpToBookingPanel}
        />
      </main>
      {canChooseDates && !bookingActionVisible && (
        <div data-testid="mobile-booking-jump-bar" data-mobile-booking-dock="true" className="fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-charcoal-950/95 px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-10px_36px_rgba(0,0,0,.35)] backdrop-blur-xl lg:hidden">
          <div className="mx-auto flex max-w-7xl items-center gap-3">
            <p className="min-w-0 shrink-0 whitespace-nowrap text-[11px] text-white/55 min-[360px]:text-xs">
              From <strong className="ml-1 font-display text-sm text-accent-300 min-[360px]:text-base">{pricesReady && listing?.pricing ? <LivePriceAmount quote={listing.pricing} compact /> : <LivePriceAmount quote={undefined} compact />}</strong>
            </p>
            <button
              type="button"
              data-testid="mobile-gaffer-trigger"
              aria-label="Ask Gaffer about this listing"
              onClick={() => window.dispatchEvent(new CustomEvent("dbc:open-gaffer-chat", { detail: { prompt: `Tell me about ${listing.title}` } }))}
              className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-accent-300/30 bg-white/[0.04] px-2.5 text-xs font-semibold text-accent-200 transition hover:border-accent-300/60 hover:bg-accent-300/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-300 min-[360px]:px-3"
            >
              <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3.5 4.5h13v9h-8l-4 3v-12Z" />
                <path d="M6.5 8h7M6.5 10.5h4" />
              </svg>
              <span>Gaffer</span>
            </button>
            <button
              type="button"
              data-testid="mobile-booking-jump"
              aria-controls="rental-booking-panel"
              onClick={jumpToBookingPanel}
              className="btn-primary min-h-11 min-w-0 flex-1 whitespace-nowrap px-1.5 text-[11px] min-[360px]:px-5 min-[360px]:text-sm"
            >
              {start && end ? <><span className="hidden min-[360px]:inline">Review price &amp; add</span><span className="min-[360px]:hidden">Review &amp; add</span></> : "Choose dates"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
