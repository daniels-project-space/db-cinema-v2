export const GEAR_CATEGORY_PILL_LIMIT = 12;

export type CategoryCount = { name: string; count: number };

/**
 * "All" plus the 12 largest categories (counts from the live catalogue).
 * Smaller categories move to "more" so none become unreachable; an active one
 * stays visible in the strip.
 */
export function categoryPills(categories: readonly CategoryCount[], active = "All") {
  // Keep the catalogue's own order (already largest-first); count only decides which 12 fit.
  const ranked = categories.filter(c => c.name && c.count > 0);
  const top = new Set([...ranked].sort((a, b) => b.count - a.count).slice(0, GEAR_CATEGORY_PILL_LIMIT).map(c => c.name));
  const pills = ranked.filter(c => top.has(c.name) || c.name === active);
  const overflow = ranked.filter(c => !top.has(c.name));
  return {
    pills: [{ name: "All", count: ranked.reduce((n, c) => n + c.count, 0) }, ...pills],
    more: overflow.filter(c => c.name !== active),
  };
}

export type DailyPriceRange = { min: number | null; max: number | null };

const price = (input: string) => {
  if (!input.trim()) return null;
  const value = Number(input);
  return Number.isFinite(value) && value >= 0 ? value : null;
};

/** Parses the £/day inputs; a reversed range is swapped instead of hiding everything. */
export function dailyPriceRange(minInput: string, maxInput: string): DailyPriceRange {
  const min = price(minInput), max = price(maxInput);
  return min !== null && max !== null && min > max ? { min: max, max: min } : { min, max };
}

export const withinDailyPrice = (daily: number, range: DailyPriceRange) =>
  (range.min === null || daily >= range.min) && (range.max === null || daily <= range.max);
