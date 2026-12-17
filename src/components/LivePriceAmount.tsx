import { formatRate, quote } from "@/lib/pricing";

/** Visible rental price. `undefined` means the live query has not resolved. */
export function LivePriceAmount({
  quote: price,
  compact = false,
  withWeekly = false,
}: {
  quote: { daily: number; day7?: number } | null | undefined;
  compact?: boolean;
  withWeekly?: boolean;
}) {
  if (price === undefined) {
    return <span data-testid="live-price" data-state="pending" className={compact ? "inline-block h-6 w-16 animate-pulse rounded bg-white/10" : "inline-block h-8 w-24 animate-pulse rounded bg-white/10"} aria-hidden="true" />;
  }
  if (!price || !Number.isFinite(price.daily) || price.daily <= 0) {
    return <span data-testid="live-price" data-state="ready" />;
  }
  const weekly = withWeekly && price.day7 ? quote(price, 7).total : null;
  return (
    <span data-testid="live-price" data-state="ready" className="contents">
      <span className={compact ? "font-display text-lg font-bold text-accent-400 sm:text-xl" : "font-display text-xl font-bold text-accent-400 sm:text-2xl"}>£{formatRate(price.daily)}</span>
      <span className={compact ? "text-xs text-white/40" : "text-sm text-white/40"}>/day</span>
      {weekly !== null ? <span className="ml-auto whitespace-nowrap font-mono text-[10px] text-white/35 sm:text-[11px]">7-day £{formatRate(weekly)}</span> : null}
    </span>
  );
}
