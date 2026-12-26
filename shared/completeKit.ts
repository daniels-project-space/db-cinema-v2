/** A compatible add-on from /api/kit-check; priced fields exist once a window is known. */
export type KitAddOn = {
  listingId: string; slug: string; title: string; heroImage: string | null; imageSources?: string[];
  fromPerDay: number; minimumRentalDays: number;
  start?: string; end?: string; days?: number; perDay?: number; total?: number; deposit?: number;
};

/** Every compatible add-on that is not already in the basket starts ticked. */
export const initialKitSelection = (addOns: readonly KitAddOn[], inBasket: ReadonlySet<string>) =>
  new Set(addOns.filter(a => !inBasket.has(a.listingId)).map(a => a.listingId));

export function toggleKitSelection(selected: ReadonlySet<string>, listingId: string) {
  const next = new Set(selected);
  if (!next.delete(listingId)) next.add(listingId);
  return next;
}

const round = (n: number) => Math.round(n * 100) / 100;

export function kitSelectionSummary(addOns: readonly KitAddOn[], selected: ReadonlySet<string>, inBasket: ReadonlySet<string>) {
  const chosen = addOns.filter(a => selected.has(a.listingId) && !inBasket.has(a.listingId));
  return {
    count: chosen.length,
    perDay: round(chosen.reduce((n, a) => n + (a.perDay ?? a.fromPerDay), 0)),
    total: chosen.every(a => a.total !== undefined) ? round(chosen.reduce((n, a) => n + (a.total ?? 0), 0)) : null,
  };
}

/** Basket lines for the ticked, priced, not-yet-added add-ons (empty until dates are chosen). */
export function kitLinesToAdd(addOns: readonly KitAddOn[], selected: ReadonlySet<string>, inBasket: ReadonlySet<string>, window: { start: string; end: string } | null) {
  if (!window) return [];
  return addOns
    .filter(a => selected.has(a.listingId) && !inBasket.has(a.listingId) && a.total !== undefined && a.days && a.perDay !== undefined)
    .map(a => ({
      listingId: a.listingId, slug: a.slug, title: a.title, heroImage: a.heroImage, imageSources: a.imageSources,
      start: window.start, end: window.end, days: a.days!, perDay: a.perDay!, total: a.total!, deposit: a.deposit ?? 0,
      minimumRentalDays: a.minimumRentalDays, marketingOnly: false,
    }));
}
