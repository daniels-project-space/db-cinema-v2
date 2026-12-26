"use client";
import { useMemo } from "react";
import { useQueries, type RequestForQueries } from "convex/react";
import { api } from "@cvx/_generated/api";
import type { Id } from "@cvx/_generated/dataModel";
import { dayMs } from "@/lib/dates";
import { needsShootDateStock, shootDateStock, type ShootDates, type ShootDateStock, type ShootDateStockResult } from "@/lib/shootDates";

type StockListing = { _id: string; marketingOnly?: boolean | null; bookable?: boolean; displayOnly?: boolean | null; minimumRentalDays?: number };

/** Live per-listing stock for the chosen shoot window, from the same forListing check the listing page uses. */
export function useShootDateStock(listings: StockListing[] | undefined, dates: ShootDates | null): Record<string, ShootDateStock> {
  const requests = useMemo((): RequestForQueries => {
    if (!dates || !listings) return {};
    const start = dayMs(dates.start);
    const end = dayMs(dates.end);
    return Object.fromEntries(listings.filter((listing) => needsShootDateStock(listing, dates)).map((listing) => [listing._id, {
      query: api.availability.forListing,
      args: { listingId: listing._id as Id<"listings">, start, end },
    }]));
  }, [listings, dates]);
  const results = useQueries(requests) as Record<string, ShootDateStockResult>;
  return useMemo(() => {
    if (!dates || !listings) return {};
    return Object.fromEntries(listings.map((listing) => [listing._id, shootDateStock(listing, dates, results[listing._id])]));
  }, [listings, dates, results]);
}
