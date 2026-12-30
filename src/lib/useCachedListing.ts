"use client";

import { useEffect, useState } from "react";
import { useOptionalConvexQuery } from "@/lib/useOptionalConvexQuery";
import { api } from "@cvx/_generated/api";
import type { FunctionReturnType } from "convex/server";

type Listing = FunctionReturnType<typeof api.catalog.getListingBySlug>;

/** Prefer the Worker listing cache; fall back to Convex if the cache route is absent. */
export function useCachedListing(slug: string | undefined, readAttempt = 0) {
  const [cached, setCached] = useState<Listing | undefined>(undefined);
  const [cacheMiss, setCacheMiss] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!slug) return;
    let cancelled = false;
    setFailed(false);
    fetch(`/api/public/listing?slug=${encodeURIComponent(slug)}`, { cache: readAttempt ? "reload" : "default" })
      .then(async (response) => {
        if (cancelled) return;
        if (response.status === 404) {
          setCacheMiss(true);
          return;
        }
        if (!response.ok) {
          setFailed(true);
          setCacheMiss(true);
          return;
        }
        setCached(await response.json());
        setCacheMiss(false);
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true);
          setCacheMiss(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [slug, readAttempt]);
  const live = useOptionalConvexQuery(
    api.catalog.getListingBySlug,
    slug && cacheMiss ? { slug, ...(readAttempt ? { readAttempt } : {}) } : "skip",
  );
  if (!slug) return { data: undefined, failed: false };
  if (!cacheMiss) return { data: cached, failed };
  return live;
}
