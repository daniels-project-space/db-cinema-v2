"use client";

import Link from "next/link";
import { type ReactNode } from "react";
import { useCatalogRevisionRefresh } from "./useCatalogRevisionRefresh";

export function CatalogRevisionGuard({ revision, children, staleFallback }: { revision: string; children: ReactNode; staleFallback?: ReactNode }) {
  const { stale } = useCatalogRevisionRefresh(revision);
  if (stale && staleFallback !== undefined) return <>{staleFallback}</>;
  return <>{stale && <p role="status" className="fixed bottom-4 left-1/2 z-50 w-[min(24rem,calc(100vw-2rem))] -translate-x-1/2 rounded-xl border border-white/15 bg-charcoal-900 px-4 py-3 text-sm text-white/80">The catalogue has changed. <Link href="/gear" className="underline">Browse current equipment</Link>.</p>}{children}</>;
}
