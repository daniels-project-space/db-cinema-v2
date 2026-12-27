/**
 * Staff edits made in /admin Catalog are stored on the row as `adminOverride`
 * and written to the live fields. Catalog and shared-stock syncs rewrite those
 * live fields from the source, so each sync calls the reapply helpers below.
 */
type ListingOverride = {
  title?: string; category?: string; description?: string; included?: string[]; mount?: string;
  pricing?: Record<string, number | undefined>; depositAmount?: number; active?: boolean; updatedAt: number;
};
type UnitOverride = {
  name?: string; category?: string; quantityOwned?: number; replacementCost?: number; active?: boolean; updatedAt: number;
};

export function listingOverridePatch(listing: any): Record<string, unknown> | null {
  const o: ListingOverride | undefined = listing?.adminOverride;
  if (!o) return null;
  const patch: Record<string, unknown> = {};
  if (o.title !== undefined && listing.title !== o.title) patch.title = o.title;
  if (o.category !== undefined && listing.category !== o.category) patch.category = o.category;
  if (o.description !== undefined && listing.description !== o.description) patch.description = o.description;
  if (o.pricing !== undefined && JSON.stringify(listing.pricing) !== JSON.stringify(o.pricing)) patch.pricing = o.pricing;
  if (o.depositAmount !== undefined && listing.depositAmount !== o.depositAmount) patch.depositAmount = o.depositAmount;
  if (o.active !== undefined && listing.active !== o.active) patch.active = o.active;
  if (o.mount !== undefined && listing.specs?.mount !== o.mount) patch.specs = { ...(listing.specs ?? {}), mount: o.mount };
  if (o.included !== undefined) {
    const facts = listing.inventoryFacts;
    if (!facts || JSON.stringify(facts.contents) !== JSON.stringify(o.included) || facts.reviewRequired !== false || facts.owned !== true)
      patch.inventoryFacts = { version: 1, contents: o.included, optionalContents: facts?.optionalContents ?? [], reviewRequired: false, owned: true };
    if (listing.rentalContents && JSON.stringify(listing.rentalContents.included) !== JSON.stringify(o.included))
      patch.rentalContents = { ...listing.rentalContents, included: o.included, status: "documented" };
  }
  return Object.keys(patch).length ? patch : null;
}

export function unitOverridePatch(unit: any): Record<string, unknown> | null {
  const o: UnitOverride | undefined = unit?.adminOverride;
  if (!o) return null;
  const patch: Record<string, unknown> = {};
  for (const key of ["name", "category", "quantityOwned", "replacementCost", "active"] as const)
    if (o[key] !== undefined && unit[key] !== o[key]) patch[key] = o[key];
  return Object.keys(patch).length ? patch : null;
}

/** Re-apply every saved staff edit after a sync. Returns how many rows were restored. */
export async function reapplyAdminCatalogOverrides(ctx: { db: any }): Promise<number> {
  let restored = 0;
  for (const listing of await ctx.db.query("listings").collect()) {
    const patch = listingOverridePatch(listing);
    if (patch) { await ctx.db.patch(listing._id, patch); restored++; }
  }
  for (const unit of await ctx.db.query("inventory_units").collect()) {
    const patch = unitOverridePatch(unit);
    if (patch) { await ctx.db.patch(unit._id, patch); restored++; }
  }
  return restored;
}
