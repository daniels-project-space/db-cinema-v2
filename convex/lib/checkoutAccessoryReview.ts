/** Server-only physical-unit evidence for checkout accessory discounts.
 * Listing type/name is not evidence that a mixed kit contains no camera or lens.
 */
export type AccessoryReviewReadBudget = { reads: number; exhausted: boolean; cache: Map<string, Promise<boolean>> };

export function accessoryReviewReadBudget(): AccessoryReviewReadBudget {
  return { reads: 0, exhausted: false, cache: new Map() };
}

const MAX_UNITS_PER_LISTING = 64;
const MAX_UNIT_READS = 256;

// Negative evidence only: these obvious camera/lens descriptions cannot be
// overridden by a mistaken review. Unknown names never establish eligibility.
export function clearlyPrimaryEquipment(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const text = value.toLowerCase();
  const primary = /\b(?:camera|lens|dslr|camcorder|bmpcc\s*\d+[a-z0-9]*|blackmagic\s+\d+k|sony\s+(?:fx\s*(?:3|6|9|30)|a7s?\s*(?:iii|iv|v))|canon\s+c\s*\d+|red\s+komodo|nikon\s+z\s*\d+|\d{2,3}\s*[-–]\s*\d{2,3}\s*mm)\b/i.test(text);
  if (!primary) return false;
  const accessoryOnly = /\b(?:cage|case|bag|pouch|strap|handle|plate|mount|bracket|adapter|hood|filter|battery|charger|cable|cover|tripod|slider|gimbal|stabili[sz]er)\b/i.test(text);
  return !accessoryOnly || /(?:\+|\b(?:and|with|bundle|kit|package|includes|including)\b)/i.test(text);
}

export async function reviewedAccessoryOnly(ctx: any, listing: any, budget: AccessoryReviewReadBudget): Promise<boolean> {
  const components = listing?.components;
  if (listing?.stockMappingStatus !== "complete" || !Array.isArray(components) || !components.length || components.length > MAX_UNITS_PER_LISTING) return false;
  const facts = listing?.inventoryFacts;
  // Negative evidence is safe to honor even when it needs review. It can only
  // withhold an offer; it never grants a discount.
  if ((Array.isArray(facts?.contents) && facts.contents.some(clearlyPrimaryEquipment)) ||
      (Array.isArray(listing?.rentalContents?.included) && listing.rentalContents.included.some(clearlyPrimaryEquipment))) return false;
  const seen = new Set<string>();
  const quantities = new Map<string, number>();
  for (const component of components) {
    const id = typeof component?.inventoryUnitId === "string" ? component.inventoryUnitId : "";
    if (!id || !Number.isSafeInteger(component.qty) || component.qty < 1) return false;
    const quantity = (quantities.get(id) ?? 0) + component.qty;
    if (!Number.isSafeInteger(quantity)) return false;
    quantities.set(id, quantity);
    // Some legacy mappings split a quantity across repeated rows. The same
    // physical unit still needs only one review; stock validation sums them.
    if (seen.has(id)) continue;
    seen.add(id);
    let result = budget.cache.get(id);
    if (!result) {
      if (budget.reads >= MAX_UNIT_READS) { budget.exhausted = true; return false; }
      budget.reads++;
      result = (async () => {
          const unit = await ctx.db.get(component.inventoryUnitId);
          const review = unit?.checkoutAccessoryReview;
          return unit?.active === true && typeof unit.sku === "string" && !!unit.sku && typeof unit.name === "string" && !!unit.name && !clearlyPrimaryEquipment(unit.name) &&
            review?.kind === "accessory" && review.sku === unit.sku && review.name === unit.name &&
            (review.rmv2ItemId ?? null) === (unit.rmv2ItemId ?? null) &&
            Number.isSafeInteger(review.reviewedAt) && review.reviewedAt > 0 && review.reviewedAt <= Date.now() &&
            typeof review.reviewedBy === "string" && !!review.reviewedBy && typeof review.reason === "string" && !!review.reason.trim();
      })();
      budget.cache.set(id, result);
    }
    if (!await result) return false;
  }
  return true;
}
