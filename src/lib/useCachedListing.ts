"use client";

import { useEffect, useState } from "react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { api } from "@cvx/_generated/api";
import type { FunctionReturnType } from "convex/server";

type Listing = FunctionReturnType<typeof api.catalog.getListingBySlug>;

function isListing(value: unknown): value is NonNullable<Listing> {
  return !!value && typeof value === "object" && typeof (value as { slug?: unknown }).slug === "string";
}

/** Prefer the Worker listing cache; keep the Convex read until that cache hits. */
export function useCachedListing(slug: string | undefined, readAttempt = 0) {
  const [cached, setCached] = useState<Listing | undefined>(undefined);
  const [cacheHit, setCacheHit] = useState(false);
  useEffect(() => {
    setCached(undefined);
    setCacheHit(false);
    if (!slug) return;
    let cancelled = false;
    fetch(`/api/public/listing?slug=${encodeURIComponent(slug)}`, { cache: readAttempt ? "reload" : "default" })
      .then(async (response) => {
        if (cancelled || !response.ok) return;
        const value = await response.json();
        if (cancelled) return;
        if (value === null || isListing(value)) {
          setCached(value);
          setCacheHit(true);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [slug, readAttempt]);
  const live = useOptionalConvexQuery(
    api.catalog.getListingBySlug,
    slug && !cacheHit ? { slug, ...(readAttempt ? { readAttempt } : {}) } : "skip",
  );
  if (!slug) return { data: undefined, failed: false };
  if (cacheHit) return { data: cached, failed: false };
  return live;
}
