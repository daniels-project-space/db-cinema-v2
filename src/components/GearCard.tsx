"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "convex/react";
import { api } from "@cvx/_generated/api";
import { useAccount } from "@/components/account/AccountProvider";
import { useGafferFocus } from "@/components/gaffer/GafferFocus";
import { SmartImage } from "@/components/SmartImage";
import { IconHeart, IconCheck } from "@/components/icons";
import { LivePriceAmount } from "@/components/LivePriceAmount";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { trackFirstPartyEvent } from "@/lib/firstPartyAnalytics";
import { trackGenerateLead } from "@/lib/analytics";
import { displayTitle as cleanDisplayTitle } from "../../shared/displayTitle";
import { formatRate } from "@/lib/pricing";
import { datedListingHref } from "@/lib/datedListingHref";
import { SHOOT_DATE_STOCK_LABEL, shootDatesQuote, type ShootDates, type ShootDateStock } from "@/lib/shootDates";

const SHOOT_STOCK_TONE: Record<ShootDateStock, string> = {
  checking: "text-white/45",
  available: "text-emerald-300",
  unavailable: "text-rose-300",
  unknown: "text-amber-200",
  "min-days": "text-amber-200",
  "request-only": "text-sky-300",
};
import { trackMetaLead } from "@/lib/metaPixel";

export type GearListing = {
  _id: string;
  slug: string;
  title: string;
  category: string;
  itemType?: string | null;
  isPackage?: boolean | null;
  marketingOnly?: boolean | null;
  heroImage: string | null;
  imageSources?: string[];
  pricing: { daily: number; day3?: number; day7?: number };
  depositAmount: number;
  minimumRentalDays: number;
  displayOnly?: boolean | null;
  bookable?: boolean;
};

export function GearCard({ listing: supplied, mobileCompact = false, priorityImage = false, displayTitle, shootDates, catalogClean = false }: { listing: GearListing; mobileCompact?: boolean; priorityImage?: boolean; displayTitle?: string; shootDates?: ShootDates & { stock: ShootDateStock }; catalogClean?: boolean }) {
  const liveRead = useOptionalConvexQuery(api.catalog.getListingBySlug, supplied.slug ? { slug: supplied.slug } : "skip");
  const liveReady = !liveRead.failed && liveRead.data !== undefined;
  const listing = liveReady && liveRead.data ? { ...supplied, ...liveRead.data } : supplied;
  const { slug, title, category, heroImage, pricing } = listing;
  const cardTitle = displayTitle || cleanDisplayTitle(title);
  const displayOnly = liveReady && listing.displayOnly === true && !listing.marketingOnly;
  const datedQuote = shootDates && liveReady ? shootDatesQuote(liveRead.data?.pricing, shootDates, listing.minimumRentalDays) : null;
  const account = useAccount();
  const router = useRouter();
  const track = useMutation(api.analytics.track);
  const [registered, setRegistered] = useState(false);
  const [savingFavourite, setSavingFavourite] = useState(false);
  const [favouriteError, setFavouriteError] = useState(false);
  const favouritePending = useRef(false);
  const faved = !!account.me?.favorites?.includes(listing._id);
  // lit up when Gaffer names this item on a call, just before it goes in the basket
  const { focusedId, suggestedIds } = useGafferFocus();
  const picked = focusedId === listing._id;
  const suggested = !picked && suggestedIds.includes(listing._id);
  /**
   * Everything else dims while Gaffer is confirming a single pick.
   *
   * Scoped to `focusedId` only, not `suggestedIds` — a shortlist ("here's
   * what we've got") wants every option readable at once, but naming one
   * specific item to add is a single-item confirm moment, and the basket
   * drawer that follows a beat later used to cover the grid before the
   * highlight had time to register as "this one, about to be added" rather
   * than just another hover state.
   */
  const dimmed = focusedId !== null && !picked;

  function registerInterest(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    setRegistered(true);
    void trackFirstPartyEvent(track, { type: "register_interest", path: slug, listingId: listing._id, title, qty: 1 }).catch(() => {});
    trackGenerateLead({
      form_name: "request",
      form_id: "gear-card-interest",
      item_id: listing._id,
      item_name: title,
      price: pricing.daily,
      quantity: 1,
    });
    trackMetaLead("gear-card-interest");
  }

  async function toggleFav(e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!account.me) {
      router.push("/account");
      return;
    }
    if (favouritePending.current) return;
    favouritePending.current = true;
    setSavingFavourite(true);
    setFavouriteError(false);
    try {
      await account.toggleFavorite(listing._id);
    } catch {
      setFavouriteError(true);
    } finally {
      favouritePending.current = false;
      setSavingFavourite(false);
    }
  }

  return (
    <article
      data-gaffer-focus={picked ? "true" : undefined}
      data-gaffer-suggested={suggested ? "true" : undefined}
      data-gaffer-dimmed={dimmed ? "true" : undefined}
      data-studio-frame="dark"
      className="gear-card gear-card--studio group lift spot gradient-border relative flex h-full min-w-0 flex-col overflow-hidden rounded-2xl"
    >
      {!catalogClean && <button
        onClick={toggleFav}
        aria-label={faved ? "Remove favourite" : "Add favourite"}
        aria-pressed={faved}
        disabled={savingFavourite}
        className={`absolute right-2.5 top-2.5 z-20 flex h-11 w-11 items-center justify-center rounded-full transition ${
          faved
            ? "bg-accent-500/90 text-white"
            : "bg-black/45 text-white/60 opacity-100 hover:text-white lg:opacity-0 lg:group-hover:opacity-100"
        }`}
      >
        <IconHeart filled={faved} className="h-4 w-4" />
      </button>}
      {!catalogClean && favouriteError && <p role="alert" className="absolute right-2 top-14 z-20 max-w-[12rem] rounded-lg bg-black/90 px-3 py-2 text-xs text-white">Couldn’t update favourite. Try again.</p>}

      <Link href={shootDates ? datedListingHref(slug, shootDates.start, shootDates.end) : `/gear/${slug}`} data-listing-id={listing._id} className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden"
        onClick={() => { void trackFirstPartyEvent(track, { type: "listing_open", path: slug, listingId: listing._id, title }).catch(() => {}); }}>

      <div className="relative aspect-[4/3] overflow-hidden">
        {liveReady && displayOnly ? (
          <span className="absolute left-2.5 top-2.5 z-10 rounded-full bg-sky-500/90 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white shadow-lg">
            Display only
          </span>
        ) : null}
        <SmartImage fit="contain"
          src={heroImage}
          fallbackSources={listing.imageSources}
          alt={cardTitle}
          loading={priorityImage ? "eager" : "lazy"}
          className="gear-card-frame h-full w-full"
          imgClassName="transition-transform duration-700 ease-out group-hover:scale-[1.07]"
        />
        {/* bottom fade so the title zone reads cleanly */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/35 to-transparent" aria-hidden />
      </div>

      <div className={mobileCompact ? "flex min-w-0 flex-1 flex-col gap-1.5 p-2.5 sm:gap-1.5 sm:p-3" : "flex min-w-0 flex-1 flex-col gap-2 p-3 sm:p-4"}>
        {!catalogClean && <span className="hud-label !text-accent-400/90">{category}</span>}
        <h3 className="line-clamp-2 min-h-[2.75em] flex-1 text-sm leading-snug text-white/85 transition-colors group-hover:text-white">
          {cardTitle}
        </h3>
        {!displayOnly ? (
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-1 gap-y-0.5">
              <LivePriceAmount quote={liveReady ? (liveRead.data?.pricing ?? null) : undefined} compact={mobileCompact} withWeekly={!catalogClean} />
            </div>
            {shootDates && !catalogClean && (
              <div data-testid="shoot-dates-card" data-stock={shootDates.stock} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 rounded-lg border border-white/[0.06] bg-black/25 px-2 py-1 text-[10px] sm:text-[11px]">
                <span className={`font-medium ${SHOOT_STOCK_TONE[shootDates.stock]}`}>{SHOOT_DATE_STOCK_LABEL[shootDates.stock]}</span>
                {datedQuote && !datedQuote.belowMinimum ? (
                  <span data-testid="shoot-dates-total" className="whitespace-nowrap font-mono text-white/85">£{formatRate(datedQuote.total)} · {datedQuote.days} {datedQuote.days === 1 ? "day" : "days"}</span>
                ) : datedQuote?.belowMinimum ? (
                  <span className="whitespace-nowrap text-white/55">Min {datedQuote.minimumRentalDays} days</span>
                ) : null}
              </div>
            )}
            {!catalogClean && <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-medium text-white/50 sm:text-xs">{liveReady ? (!displayOnly && (listing.marketingOnly || listing.bookable !== false) ? "Choose dates" : "View details") : "Checking availability"} <span aria-hidden="true" className="text-accent-300">→</span></span>}
            {catalogClean && shootDates?.stock === "unavailable" && <span className="text-[11px] text-white/45">Booked these dates</span>}
          </div>
        ) : null}
      </div>
      </Link>
      {catalogClean && !displayOnly && <button
        type="button"
        aria-label={`Add ${cardTitle} to kit`}
        data-testid="gear-card-add"
        onClick={() => { router.push(shootDates ? datedListingHref(slug, shootDates.start, shootDates.end) : `/gear/${slug}`); }}
        className="absolute bottom-2.5 right-2.5 z-20 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/55 text-lg font-semibold text-white"
      >+</button>}
      {displayOnly && <button
        onClick={registerInterest}
        disabled={registered}
        className={`relative z-10 mx-2.5 mb-2.5 flex min-h-10 items-center justify-center gap-1.5 rounded-full px-3 text-xs font-semibold transition sm:mx-4 sm:mb-4 ${registered ? "bg-emerald-500/85 text-white" : "bg-sky-500/90 text-white hover:bg-sky-400"}`}
      >
        {registered ? <><IconCheck className="h-3.5 w-3.5" /> Interest noted</> : "Register interest"}
      </button>}
    </article>
  );
}
