import type { QueryCtx } from "../_generated/server";
import { equipmentModelsMatch, equipmentOfferLabel, normalizeEquipmentName } from "../../shared/equipmentIdentity";
import { listingIdentityTitle } from "../../shared/verifiedRentalCopy";

export const catalogueTitleIndexes = [
  ["search_title", "title"],
  ["search_source_title", "copyReview.sourceTitle"],
] as const;

export function searchCatalogueTitles(ctx: QueryCtx, [index, field]: typeof catalogueTitleIndexes[number], search: string, category?: string) {
  return ctx.db.query("listings").withSearchIndex(index, (q) => {
    const filter = q.search(field, search).eq("active", true);
    return category ? filter.eq("category", category) : filter;
  });
}

export function canonicalCatalogueIdentity(title: string): string {
  return equipmentOfferLabel(listingIdentityTitle(title))
    .split(/\s+\b(?:like|similar to|comparable to|alternative to|same sensor as)\b/i, 1)[0].trim();
}

export function matchesCatalogueIdentity(search: string, title: string): boolean {
  const identity = canonicalCatalogueIdentity(title);
  const terms = normalizeEquipmentName(search).match(/[a-z0-9]+/g) ?? [];
  const titleWords = new Set(normalizeEquipmentName(identity).match(/[a-z0-9]+/g) ?? []);
  return terms.length > 0 && equipmentModelsMatch(search, identity) && terms.every(term => titleWords.has(term));
}
