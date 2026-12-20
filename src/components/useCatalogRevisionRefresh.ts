"use client";

import { useQuery } from "convex/react";
import { api } from "@cvx/_generated/api";

export function useCatalogRevisionRefresh(revision?: string | null) {
  const current = useQuery(api.catalog.publicRevision, revision !== undefined ? {} : "skip");
  return { stale: revision !== undefined && current !== undefined && current !== revision };
}
