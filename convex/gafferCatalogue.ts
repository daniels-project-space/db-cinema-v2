import { internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { listingImages } from "./lib/catalogImages";
import { rentalUnavailable } from "./lib/marketingInventory";
import { rentableCandidate } from "../shared/recommendationPolicy";
import { contentsFor } from "../shared/rentalContents";
import { quote } from "./lib/pricing";
import type { Doc } from "./_generated/dataModel";
import { catalogueTitleIndexes, matchesCatalogueIdentity, searchCatalogueTitles } from "./lib/catalogueSearch";
import { displayListingTitle } from "../shared/verifiedRentalCopy";

export const lookup = internalQuery({
  args: { category: v.optional(v.string()), search: v.optional(v.string()) },
  handler: async (ctx, { category, search }) => {
    if (!category && !search) return { listings: [], availability: "unchecked" as const };
    const eligible = (item: Doc<"listings">) => (!category || item.category === category) &&
      (!search || matchesCatalogueIdentity(search, item.title)) && !rentalUnavailable(item) && rentableCandidate(item) &&
      Array.isArray(item.components) && item.components.length > 0 &&
      item.components.every(component => !!component.inventoryUnitId && Number.isSafeInteger(component.qty) && component.qty > 0);
    let candidates: Doc<"listings">[];
    if (search) {
      const current = new Map<string, Doc<"listings">>();
      for (const index of catalogueTitleIndexes) {
        const rows = await searchCatalogueTitles(ctx, index, search, category).take(40);
        for (const row of rows.filter(eligible)) current.set(row._id, row);
        if (current.size >= 4) break;
      }
      candidates = [...current.values()];
    } else {
      candidates = (await ctx.db.query("listings").withIndex("by_category_active_demand", q => q.eq("category", category!).eq("active", true)).order("desc").take(40)).filter(eligible);
    }
    const listings = candidates.slice(0, 4).map(item => {
        const imageSources = listingImages(item);
        const contents = contentsFor(item);
        const rawDaily = item.pricing?.daily;
        const dailyQuote = typeof rawDaily === "number" && Number.isFinite(rawDaily) && rawDaily > 0 ? quote(item.pricing, 1).total : null;
        const daily = dailyQuote !== null && dailyQuote > 0 && Number.isSafeInteger(Math.round(dailyQuote * 100)) ? dailyQuote : null;
        return {
          listingId: item._id,
          title: displayListingTitle(item.title),
          slug: item.slug,
          category: item.category,
          daily,
          pricing: item.pricing,
          ...(item.minimumRentalDays != null ? { minimumRentalDays: item.minimumRentalDays } : {}),
          ...(contents.inventoryFacts?.owned === true && contents.inventoryFacts.reviewRequired === false && contents.includes.length ? { verifiedContents: contents.includes } : {}),
          heroImage: imageSources[0] ?? null,
          imageSources,
        };
      });
    return { listings, availability: "unchecked" as const };
  },
});
