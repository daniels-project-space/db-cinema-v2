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
import { formatRate, quote } from "@/lib/pricing";
import { trackFirstPartyEvent } from "@/lib/firstPartyAnalytics";
import { trackGenerateLead } from "@/lib/analytics";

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

export function GearCard({ listing, mobileCompact = false, priorityImage = false }: { listing: GearListing; mobileCompact?: boolean; priorityImage?: boolean }) {
  const { slug, title, category, heroImage, pricing } = listing;
  const displayOnly = listing.displayOnly === true && !listing.marketingOnly;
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
      className="gear-card group lift spot gradient-border relative flex h-full min-w-0 flex-col overflow-hidden rounded-2xl"
    >
      <button
        onClick={toggleFav}
        aria-label={faved ? "Remove favourite" : "Add favourite"}
        aria-pressed={faved}
        disabled={savingFavourite}
        className={`absolute right-2.5 top-2.5 z-20 flex h-11 w-11 items-center justify-center rounded-full transition-all ${
          faved
            ? "bg-accent-500/90 text-white"
            : "bg-black/45 text-white/60 opacity-100 hover:text-white lg:opacity-0 lg:group-hover:opacity-100"
        }`}
      >
        <IconHeart filled={faved} className="h-4 w-4" />
      </button>
      {favouriteError && <p role="alert" className="absolute right-2 top-14 z-20 max-w-[12rem] rounded-lg bg-black/90 px-3 py-2 text-xs text-white">Couldn’t update favourite. Try again.</p>}

      <Link href={`/gear/${slug}`} data-listing-id={listing._id} className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">

      <div className="relative overflow-hidden">
        {/* Says why this card is lit up. A ring on its own reads as a hover
            state; naming it makes the shortlist legible as Gaffer's doing. */}
        {(picked || suggested) && (
          <span
            className={`gaffer-pick-badge absolute right-14 top-2.5 z-20 max-w-[calc(100%-7rem)] truncate rounded-full px-2 py-1 text-[10px] font-bold uppercase tracking-wide shadow-lg ${
              picked ? "bg-accent-400 text-black" : "bg-accent-400/25 text-accent-200 ring-1 ring-accent-400/50"
            }`}
          >
            {picked ? "Gaffer's pick" : "Suggested"}
          </span>
        )}
        {displayOnly ? (
          <span className="absolute left-2.5 top-2.5 z-10 rounded-full bg-sky-500/90 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white shadow-lg">
            Display only
          </span>
        ) : null}
        <SmartImage fit="contain"
          src={heroImage}
          fallbackSources={listing.imageSources}
          alt={title}
          loading={priorityImage ? "eager" : "lazy"}
          className={mobileCompact ? "aspect-[16/10] sm:aspect-[4/3]" : "aspect-[4/3]"}
          imgClassName="transition-transform duration-700 ease-out group-hover:scale-[1.07]"
        />
        {/* bottom fade so the title zone reads cleanly */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-black/35 to-transparent" aria-hidden />
      </div>

      <div className={mobileCompact ? "flex min-w-0 flex-1 flex-col gap-1.5 p-2.5 sm:gap-2 sm:p-4" : "flex min-w-0 flex-1 flex-col gap-2 p-3 sm:p-4"}>
        <span className="hud-label !text-accent-400/90">{category}</span>
        <h3 className="line-clamp-2 flex-1 text-sm leading-snug text-white/85 transition-colors group-hover:text-white">
          {title}
        </h3>
        {!displayOnly ? (
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <div className="flex flex-wrap items-baseline gap-x-1">
              <span className="font-display text-xl font-bold text-accent-400 sm:text-2xl">
              £{formatRate(pricing.daily)}
            </span>
            <span className="text-sm text-white/40">/day</span>
            {pricing.day7 ? (
              <span className="ml-auto font-mono text-[11px] text-white/35">
                7-day £{formatRate(quote(pricing, 7).total)}
              </span>
            ) : null}
            </div>
            <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-medium text-white/50 sm:text-xs">{listing.bookable === false && !listing.marketingOnly ? "View details" : "Choose dates"} <span aria-hidden="true" className="text-accent-300">→</span></span>
          </div>
        ) : null}
      </div>
      </Link>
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
