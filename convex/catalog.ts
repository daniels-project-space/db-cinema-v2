import { effectiveLensSpecs } from "../shared/opticalFacts";
import { CAMERA_HIRE_SPOTLIGHT, selectHomeFeaturedListings, type CameraHireSpotlightItem } from "../shared/homeFeaturedListings";
import { verifiedKitEvidence } from "./lib/compatibilityEvidence";
import { query, mutation, internalQuery, internalMutation } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { ConvexError, v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { quote } from "./lib/pricing";
import { repriceRentalLines } from "./lib/catalogPricing";
import { MinimumRentalDaysError } from "../shared/rentalDuration";
import { listingImages } from "./lib/catalogImages";
import { isMarketingOnly, rentalUnavailable } from "./lib/marketingInventory";
import { isPubliclyBookable } from "./lib/bookability";
import { alreadySupplied, automaticRecommendation } from "../shared/recommendationPolicy";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { createPublicListingCopy, publicListingVisible as publicVisible } from "./lib/publicListingCopy";
import { bumpCatalogRevision, catalogRevision } from "./lib/catalogRevision";
import { normalizeEquipmentName } from "../shared/equipmentIdentity";
import { catalogueSearchTokens } from "../shared/catalogueFocalRange";
import { contentsFor } from "../shared/rentalContents";
import { displayListingTitle, sanitizeCustomerCopy } from "../shared/verifiedRentalCopy";
import { catalogueTitleIndexes, searchCatalogueTitles } from "./lib/catalogueSearch";
import { gearGridCard } from "../shared/gearGridCard";
import type { QueryCtx } from "./_generated/server";

/**
 * SERVER-AUTHORITATIVE line pricing for checkout (anti-tamper). Recomputes each line's
 * total + deposit from the REAL listing using the same quote() the storefront shows, so
 * a tampered cart (e.g. total:1) can't be billed. Legacy offerType markers are
 * accepted for saved baskets but no longer change prices. Returns null for a
 * missing/inactive listing.
 */
export const repriceLines = internalQuery({
  args: {
    items: v.array(
      v.object({
        listingId: v.id("listings"),
        start: v.number(),
        end: v.number(),
        pickupTime: v.optional(v.string()),
        returnTime: v.optional(v.string()),
        offerType: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, { items }) => {
    try {
      return await repriceRentalLines(ctx, items);
    } catch (error) {
      if (error instanceof MinimumRentalDaysError)
        throw new ConvexError({ code: "MINIMUM_RENTAL_DAYS", message: error.message });
      throw error;
    }
  },
});

/** Public catalog reads. heroImage/gallery prefer migrated R2 over source. */

const images = listingImages;
// The seller's old title is a discovery alias. It must not be used as evidence
// of kit contents, exact equipment identity, or readiness to rent.
const catalogueSearchText = (listing: Pick<Doc<"listings">, "title" | "copyReview">) =>
  [listing.title, listing.copyReview?.sourceTitle ?? ""].join(" ");
const catalogueSearchWords = (text: string) => catalogueSearchTokens(normalizeEquipmentName(text)
  .replace(/\b(\d{1,2})\s+x\b/g, "$1x")
  .replace(/\btripods\b/g, "tripod"));
export const publicRevision = query({ args: {}, handler: async ctx => `v2:${await catalogRevision(ctx)}` });

const card = (l: any) => ({
  _id: l._id,
  slug: l.slug,
  title: l.title,
  category: l.category,
  itemType: l.itemType ?? null,
  isPackage: l.isPackage ?? l.category === "Packages",
  specs: effectiveLensSpecs(l),
  inventoryFacts: l.inventoryFacts ?? null,
  rentalContents: l.rentalContents ? { ...l.rentalContents } : null,
  verifiedComponentContents: l.verifiedComponentContents ?? [],
  components: l.components ?? [],
  tip: l.knowledge?.summary ?? null,
  heroImage: images(l)[0] ?? null,
  imageSources: images(l),
  pricing: l.pricing,
  depositAmount: l.depositAmount,
  minimumRentalDays: l.minimumRentalDays ?? 1,
  demandScore: l.demandScore ?? 0,
  marketingOnly: isMarketingOnly(l),
  bookable: isPubliclyBookable(l),
  displayOnly: !!l.suppressed && !isMarketingOnly(l),
});

const toPublicCards = async (ctx: any, rows: any[]) => {
  const decorate = createPublicListingCopy(ctx);
  return (await decorate(rows)).map(card);
};

export const allBasic = query({
  args: {},
  handler: async (ctx) => {
    const ls = await ctx.db
      .query("listings")
      .withIndex("by_active", (q) => q.eq("active", true))
      .collect();
    return ls.filter(publicVisible).map((l) => ({ _id: l._id, title: displayListingTitle(l.title) }));
  },
});

export const bestSellers = query({
  args: { limit: v.optional(v.number()), homeShowcase: v.optional(v.boolean()) },
  handler: async (ctx, { limit, homeShowcase }) => {
    const n = limit ?? 6;
    // 2026-07-07: ranking is driven by demandScore (authoritative RMv2 rental
    // history, refreshed by the applyDemand mutation) which DOMINATES the sort
    // (×10). The live site bookings + add-to-cart tie-breakers were removed — on
    // the homepage they forced a whole-`bookings` table scan + a full `events`
    // add_to_cart scan AND made this query re-run on every booking/cart write
    // (huge DB bandwidth for a ×5/×2 refinement). demandScore + base is stable.
    const ls = await ctx.db
      .query("listings")
      .withIndex("by_active", (q) => q.eq("active", true))
      .collect();
    const scored = ls.filter(publicVisible).map((l: any) => {
      const t = (l.title || "").toLowerCase();
      let base = 0;
      if (l.category === "Packages") base += 3;
      if (l.itemType === "camera-body") base += 2;
      if (/fx3|fx6|a7s|a7 ?iii|a7iv|sony|burano|komodo|ronin/.test(t)) base += 2;
      if (/\bset\b|\bkit\b|bundle|package/.test(t)) base += 1;
      const score = (l.demandScore ?? 0) * 10 + base;
      return { l, score };
    });
    scored.sort((a, b) => b.score - a.score);
    const rankedListings = scored.map((x) => x.l);
    if (!homeShowcase) return await toPublicCards(ctx, rankedListings.slice(0, n));

    const selected = selectHomeFeaturedListings(rankedListings.filter((listing) => images(listing).length > 0), n);
    const cards = await toPublicCards(ctx, selected);
    return cards.map((card, index) => {
      const spotlight = CAMERA_HIRE_SPOTLIGHT.find(({ productId }) => productId === selected[index].hyggloProductId);
      return spotlight ? { ...card, title: spotlight.name, category: spotlight.category } : card;
    });
  },
});

export const cinemaSpotlight = query({
  args: {},
  handler: async (ctx): Promise<CameraHireSpotlightItem[]> => {
    const groups = await Promise.all(CAMERA_HIRE_SPOTLIGHT.map(({ productId }) =>
      ctx.db.query("listings").withIndex("by_hyggloProductId", q => q.eq("hyggloProductId", productId)).take(2),
    ));
    return CAMERA_HIRE_SPOTLIGHT.flatMap(({ name, label }, index) => {
      const [listing, duplicate] = groups[index];
      if (!listing || duplicate || !publicVisible(listing)) return [];
      const photo = images(listing)[0];
      if (!photo) return [];
      return [{ name, label, slug: listing.slug, photo, bookable: isPubliclyBookable(listing) }];
    });
  },
});

const MAX_GAFFER_CANDIDATES_PER_TYPE = 500;

export const adminListListings = query({
  args: { token: v.string(), search: v.optional(v.string()), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { token, search, paginationOpts }) => {
    if (!checkAdminToken(token)) throw Error("Unauthorized");
    if (!Number.isSafeInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > 100) throw Error("Invalid page size");
    const term = search?.trim().slice(0, 96).split(/\s+/).slice(0, 16).join(" ");
    const page = term
      ? await ctx.db.query("listings").withSearchIndex("search_title", q => q.search("title", term)).paginate(paginationOpts)
      : await ctx.db.query("listings").withIndex("by_active", q => q).order("desc").paginate(paginationOpts);
    const rows = page.page.filter(row => row.active || (row.suppressed && images(row).length > 0));
    return { ...page, page: await toPublicCards(ctx, rows) };
  },
});

async function listingsForTypes(ctx: any, types: string[]) {
    const unique = [...new Set(types)];
    if (unique.length > 50) throw new Error("Too many equipment types requested");
    const groups = await Promise.all(unique.map(type => ctx.db.query("listings")
      .withIndex("by_active_itemType", (q: any) => q.eq("active", true).eq("itemType", type as any))
      .take(MAX_GAFFER_CANDIDATES_PER_TYPE + 1)));
    if (groups.some((rows: any[]) => rows.length > MAX_GAFFER_CANDIDATES_PER_TYPE)) {
      throw new Error("The live catalogue exceeds the safe quote-candidate limit for an equipment type");
    }
    return groups.flat().sort((a: any,b: any) => a._creationTime - b._creationTime);
}

export const byItemType = query({
  args: { types: v.array(v.string()), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { types }) => toPublicCards(ctx, (await listingsForTypes(ctx, types)).filter(publicVisible)),
});

export const byItemTypeInternal = internalQuery({
  args: { types: v.array(v.string()) },
  handler: async (ctx, { types }) => toPublicCards(ctx, await listingsForTypes(ctx, types)),
});

const listListingsArgs = {
  category: v.optional(v.string()),
  search: v.optional(v.string()),
  limit: v.optional(v.number()),
  readAttempt: v.optional(v.number()),
};

async function catalogueCards(ctx: QueryCtx, { category, search, limit }: { category?: string; search?: string; limit?: number }) {
  const terms = catalogueSearchWords(search ?? "");
  const matchesSearch = (text: string) => {
    const titleWords = catalogueSearchWords(text);
    return terms.every(term => /^(?:(?![ft]\d)[a-z]+\d+[a-z0-9]*|\d{1,2}x|\d{1,3}-\d{1,3}mm)$/.test(term)
      ? titleWords.includes(term)
      : titleWords.some(word => word.includes(term)));
  };
  let rows;
  if (category && category !== "All") {
    rows = await ctx.db
      .query("listings")
      .withIndex("by_category", (q) => q.eq("category", category))
      .collect();
  } else {
    rows = await ctx.db.query("listings").collect();
  }
  rows = rows.filter(publicVisible);
  if (terms.length) rows = rows.filter((r) => matchesSearch(catalogueSearchText(r)));
  rows.sort(
    (a, b) =>
      (a.suppressed ? 1 : 0) - (b.suppressed ? 1 : 0) || // display-only items sink to the bottom
      (terms.length ? Number(matchesSearch(displayListingTitle(b.title))) - Number(matchesSearch(displayListingTitle(a.title))) : 0) ||
      ((b as any).demandScore ?? 0) - ((a as any).demandScore ?? 0) || // then by REAL rental demand (was alphabetical, which buried popular gear)
      a.title.localeCompare(b.title),
  );
  return await toPublicCards(ctx, rows.slice(0, limit ?? 500));
}

export const listListings = query({ args: listListingsArgs, handler: catalogueCards });

/** The /gear grid subscription: same rows and order, slim card fields. */
export const listListingCards = query({
  args: listListingsArgs,
  handler: async (ctx, args) => (await catalogueCards(ctx, args)).map(gearGridCard),
});

/**
 * Bounded home-page search of the current title and the seller's recorded alias.
 * Department browsing falls back to the most-requested
 * active listings in that category using a compound index.
 */
export const searchHomeGear = query({
  args: {
    search: v.string(),
    category: v.optional(v.string()),
    readAttempt: v.optional(v.number()),
  },
  handler: async (ctx, { search, category }) => {
    const normalized = search.trim().replace(/\s+/g, " ").slice(0, 96);
    if (!normalized) return { mode: "empty" as const, category: category ?? null, listings: [] };

    const words = catalogueSearchTokens(normalized.toLowerCase()).slice(0, 12);
    const categoryName = category?.trim() || undefined;
    const categoryKey = categoryName?.toLowerCase() ?? "";
    const ignoredCategoryWords = new Set(categoryKey.match(/[a-z0-9]+/g) ?? []);
    if (/camera|cinema|video/.test(categoryKey)) {
      ["camera", "cameras", "cam", "camcorder", "body", "bodies", "cinema", "video"].forEach((word) => ignoredCategoryWords.add(word));
    } else if (/lens|optic/.test(categoryKey)) {
      ["lens", "lenses", "optics", "glass"].forEach((word) => ignoredCategoryWords.add(word));
    } else if (/light/.test(categoryKey)) {
      ["light", "lights", "lighting", "led", "tube"].forEach((word) => ignoredCategoryWords.add(word));
    } else if (/audio|sound/.test(categoryKey)) {
      ["audio", "sound", "mic", "mics", "microphone", "microphones"].forEach((word) => ignoredCategoryWords.add(word));
    } else if (/drone/.test(categoryKey)) {
      ["drone", "drones", "uav"].forEach((word) => ignoredCategoryWords.add(word));
    }

    const specificWords = words.filter((word) => !ignoredCategoryWords.has(word));
    const searchText = (specificWords.length ? specificWords : words).join(" ").replace(/(\d)-(\d)/g, "$1 $2");
    let matching: Doc<"listings">[] = [];

    // A department-only request should browse its best gear, rather than
    // require the literal word "Audio" or "Cameras" in every product title.
    if (searchText && (!categoryName || specificWords.length > 0)) {
      const candidates = new Map<string, Doc<"listings">>();
      const requiredTitleWords = catalogueSearchWords(specificWords.join(" "));
      let searchLimited = false;
      function requestedWordsMatch(text: string) {
        const titleWords = catalogueSearchWords(text);
        return requiredTitleWords.every(word => titleWords.some(titleWord =>
          titleWord === word || (word === "set" && titleWord === "sets") || (/^\d+$/.test(word) && titleWord.startsWith(word)),
        ));
      }
      for (const index of catalogueTitleIndexes) {
        let scanned = 0, added = 0;
        const results = searchCatalogueTitles(ctx, index, searchText, categoryName);
        for await (const listing of results) {
          if (++scanned > 100) { searchLimited = true; break; }
          if (!publicVisible(listing) || candidates.has(listing._id) || !requestedWordsMatch(catalogueSearchText(listing))) continue;
          candidates.set(listing._id, listing);
          if (++added >= 24) break;
        }
        // A full page of direct title matches always outranks alias results.
        if (index[0] === "search_title" && candidates.size === 24 && [...candidates.values()].every(row => requestedWordsMatch(displayListingTitle(row.title)))) break;
      }

      matching = [...candidates.values()].sort((a, b) => {
        const hits = (title: string) => words.filter((word) => title.toLowerCase().includes(word)).length;
        const titleA = displayListingTitle(a.title), titleB = displayListingTitle(b.title);
        return Number(requestedWordsMatch(titleB)) - Number(requestedWordsMatch(titleA)) || hits(titleB) - hits(titleA) ||
          ((b as any).demandScore ?? 0) - ((a as any).demandScore ?? 0) ||
          a.title.localeCompare(b.title);
      }).slice(0, 8);
      if (!matching.length && searchLimited) throw Error("Too many search matches. Refine your search.");
    }

    if (matching.length) {
      return {
        mode: "matches" as const,
        category: categoryName ?? matching[0].category,
        listings: await toPublicCards(ctx, matching),
      };
    }

    if (categoryName && specificWords.length === 0) {
      const candidates = ctx.db
        .query("listings")
        .withIndex("by_category_active_demand", (q) =>
          q.eq("category", categoryName).eq("active", true),
        )
        .order("desc");
      const alternatives: Doc<"listings">[] = [];
      let scanned = 0, searchLimited = false;
      for await (const candidate of candidates) {
        if (++scanned > 100) { searchLimited = true; break; }
        if (publicVisible(candidate)) alternatives.push(candidate);
        if (alternatives.length >= 4) break;
      }
      if (!alternatives.length && searchLimited) throw Error("Too many category results. Refine your search.");
      return {
        mode: alternatives.length ? "category" as const : "empty" as const,
        category: categoryName,
        listings: await toPublicCards(ctx, alternatives),
      };
    }

    return { mode: "empty" as const, category: null, listings: [] };
  },
});

export const allSlugs = query({
  args: {},
  handler: async (ctx) => {
    const ls = await ctx.db
      .query("listings")
      .withIndex("by_active", (q) => q.eq("active", true))
      .collect();
    return ls.filter(publicVisible).map((l) => ({ slug: l.slug }));
  },
});

export const itemTypes = query({
  args: { ids: v.array(v.id("listings")) },
  handler: async (ctx, { ids }) => {
    const out: Record<string, string> = {};
    for (const id of ids) {
      const l = await ctx.db.get(id);
      if (l) out[id] = (l as any).itemType ?? "";
    }
    return out;
  },
});

export const listingsByIds = query({
  args: { ids: v.array(v.string()), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { ids }) => {
    const out: any[] = [];
    for (const rawId of new Set(ids)) {
      const id = ctx.db.normalizeId("listings", rawId);
      if (!id) continue;
      const l = await ctx.db.get(id);
      if (l && publicVisible(l)) out.push(l);
    }
    return await toPublicCards(ctx, out);
  },
});

/** Self-healing basket: saved IDs may be malformed, deleted, hidden or from another
 *  deployment. Never throws, so a stale line cannot crash checkout. */
export const resolveCartListings = query({
  args: { listingIds: v.array(v.string()) },
  handler: async (ctx, { listingIds }) => {
    const validIds: string[] = [], droppedIds: string[] = [];
    for (const rawId of [...new Set(listingIds)].slice(0, 100)) {
      const id = ctx.db.normalizeId("listings", rawId);
      const listing = id ? await ctx.db.get(id) : null;
      (listing && publicVisible(listing) ? validIds : droppedIds).push(rawId);
    }
    return { validIds, droppedIds };
  },
});

export const getListingBySlug = query({
  args: { slug: v.string(), readAttempt: v.optional(v.number()) },
  handler: async (ctx, { slug }) => {
    const l = await ctx.db
      .query("listings")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .first();
    if (!l || !publicVisible(l)) return null;
    const [publicListing] = await createPublicListingCopy(ctx)([l]);
    return {
      _id: publicListing._id,
      slug: publicListing.slug,
      title: publicListing.title,
      category: publicListing.category,
      itemType: publicListing.itemType ?? null,
      specs: effectiveLensSpecs(publicListing),
      knowledge: publicListing.knowledge ?? null,
      description: publicListing.description ?? null,
      rentalContents: publicListing.rentalContents ?? null,
      verifiedComponentContents: publicListing.verifiedComponentContents ?? [],
      inventoryFacts: publicListing.inventoryFacts ?? null,
      components: publicListing.components ?? [],
      heroImage: images(publicListing)[0] ?? null,
      gallery: images(publicListing),
      pricing: publicListing.pricing,
      depositAmount: publicListing.depositAmount,
      minimumRentalDays: publicListing.minimumRentalDays ?? 1,
      unavailableDates: publicListing.unavailableDates ?? [],
      marketingOnly: isMarketingOnly(publicListing),
      displayOnly: !!publicListing.suppressed && !isMarketingOnly(publicListing),
      bookable: isPubliclyBookable(publicListing),
      demandScore: publicListing.demandScore ?? 0,
    };
  },
});

export const categories = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("listings")
      .withIndex("by_active", (q) => q.eq("active", true))
      .collect();
    const counts = new Map<string, number>();
    for (const r of rows.filter(publicVisible)) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);
  },
});

// ── Smart "complete your kit" recommendations ─────────────────
const COMPLEMENTS: Record<string, string[]> = {
  Cameras: ["Lenses", "Audio", "Monitors", "Power", "Stabilizers"],
  Lenses: ["Cameras", "Stabilizers", "Power"],
  Lighting: ["Grip", "Power", "Stabilizers"],
  Audio: ["Cameras", "Accessories"],
  Drones: ["Power", "Monitors", "Accessories"],
  Stabilizers: ["Cameras", "Lenses", "Power"],
  Monitors: ["Cameras", "Power", "Accessories"],
  Power: ["Cameras", "Lighting", "Monitors"],
  Grip: ["Lighting", "Cameras", "Stabilizers"],
  Accessories: ["Cameras", "Lenses", "Audio"],
};

export const recommendations = query({
  args: { slug: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { slug, limit }) => {
    const base = await ctx.db
      .query("listings")
      .withIndex("by_slug", (q) => q.eq("slug", slug))
      .first();
    if (!base) return [];
    const evidence = base.itemType === "camera-body" ? await verifiedKitEvidence(ctx) : [];
    const wanted = COMPLEMENTS[base.category] ?? ["Cameras", "Lenses"];
    const out: any[] = [];
    const perCat = Math.max(2, Math.ceil((limit ?? 6) / wanted.length));
    for (const cat of wanted) {
      const rows = await ctx.db
        .query("listings")
        .withIndex("by_category", (q) => q.eq("category", cat))
        .collect();
      const picks = rows
        .filter((r) => !rentalUnavailable(r) && r.slug !== slug && images(r).length > 0 && !alreadySupplied(r, [base]))
        .filter((r) => automaticRecommendation(r, [base], evidence))
        .sort((a, b) => (b.pricing?.daily ?? 0) - (a.pricing?.daily ?? 0))
        .slice(0, perCat);
      out.push(...picks);
    }
    return await toPublicCards(ctx, out.slice(0, limit ?? 6));
  },
});

// ── R2 image migration helpers ────────────────────────────────
export const listForMigration = query({
  args: { token: v.optional(v.string()) },
  handler: async (ctx, { token }) => {
    const includeHidden = !!token && checkAdminToken(token);
    const rows = await ctx.db.query("listings").collect();
    return rows
      .filter(
        (l) =>
          (includeHidden || publicVisible(l)) &&
          (l.sourceImages?.length ?? 0) > 0 && (l.r2Images?.length ?? 0) === 0,
      )
      .map((l) => ({
        slug: l.slug,
        hyggloProductId: l.hyggloProductId ?? 0,
        sourceImages: l.sourceImages ?? [],
      }));
  },
});

export const applyR2Images = mutation({
  args: {
    token: v.string(),
    items: v.array(
      v.object({ slug: v.string(), r2Images: v.array(v.string()), replaceGallery:v.optional(v.boolean()) }),
    ),
  },
  handler: async (ctx, { token, items }) => {
    await assertAdmin(ctx, token, "catalog.applyR2Images");
    if (items.length > 100) throw Error("Image update batch limit is 100");
    let n = 0;
    for (const it of items) {
      const l = await ctx.db
        .query("listings")
        .withIndex("by_slug", (q) => q.eq("slug", it.slug))
        .first();
      if (l) {
        await ctx.db.patch(l._id, { r2Images: it.r2Images, ...(it.replaceGallery!==undefined?{reviewedImageUrls:it.replaceGallery?it.r2Images:undefined}:{}) });
        n++;
      }
    }
    if (n) await bumpCatalogRevision(ctx);
    return { updated: n };
  },
});

export const featured = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => {
    const rows = await ctx.db
      .query("listings")
      .withIndex("by_active", (q) => q.eq("active", true))
      .take(300);
    const withImg = rows.filter((r) => publicVisible(r) && images(r).length > 0);
    withImg.sort((a, b) => (b.pricing?.daily ?? 0) - (a.pricing?.daily ?? 0));
    return await toPublicCards(ctx, withImg.slice(0, limit ?? 12));
  },
});

/** Public discovery projection: indexed, bounded pages, no customer or inventory data. */
export const discovery = query({
  args: { paginationOpts: paginationOptsValidator },
  handler: async (ctx, { paginationOpts }) => {
    if(paginationOpts.numItems>200)throw Error("Discovery page limit is 200");
    const page=await ctx.db.query("listings").withIndex("by_active",q=>q.eq("active",true)).paginate(paginationOpts);
    return {...page,page:page.page.filter(isPubliclyBookable).map(l=>({
      slug:l.slug,title:displayListingTitle(l.title),category:l.category,image:images(l)[0]??null,
      lastModified:l.copyReview?.reviewedAt??l._creationTime,
    }))};
  },
});

export const discoveryOffers = query({
  args: { slugs: v.array(v.string()) },
  handler: async (ctx, { slugs }) => {
    if (slugs.length > 24 || new Set(slugs).size !== slugs.length) throw Error("Invalid discovery offer selection");
    const rows = (await Promise.all(slugs.map(slug => ctx.db.query("listings").withIndex("by_slug", q => q.eq("slug", slug)).first())))
      .filter((row): row is NonNullable<typeof row> => !!row && isPubliclyBookable(row));
    const publicRows = await createPublicListingCopy(ctx)(rows);
    return publicRows.map(row => {
      const contents = contentsFor(row);
      const needsConfirmation = contents.inventoryFacts?.reviewRequired === true;
      // Match the product page: reviewed owner facts take precedence, and
      // seller details awaiting review are never represented as included.
      const included = needsConfirmation ? contents.inventoryFacts?.contents ?? [] : contents.includes;
      return {
      slug: row.slug, title: row.title, category: row.category, image: images(row)[0] ?? null,
      daily: Number.isFinite(row.pricing?.daily) && row.pricing.daily > 0
        ? Math.round(row.pricing.daily * 100) / 100 : null,
      minimumRentalDays: row.minimumRentalDays ?? 1,
      included: included.filter((item: unknown): item is string => typeof item === "string").map(sanitizeCustomerCopy).filter((item: string) => !!item && item.length <= 180).slice(0, 4),
      needsConfirmation,
      optionalAvailable: contents.optional.length > 0,
      lensMount: !needsConfirmation && typeof row.specs?.mount === "string" && /^[A-Za-z0-9 -]{1,20}$/.test(row.specs.mount) ? row.specs.mount : null,
    }; });
  },
});

export const discoveryCameraPage = query({
  args: { after: v.optional(v.string()) },
  handler: async (ctx, { after }) => {
    if (after !== undefined && !/^[a-z0-9-]{1,200}$/.test(after)) throw Error("Invalid camera directory position");
    let nextAfter: string | null = after ?? null;
    for (let batch = 0; batch < 3; batch++) {
      const cursor = nextAfter;
      const rows = await ctx.db.query("listings").withIndex("by_category_slug", q =>
        cursor ? q.eq("category", "Cameras").gt("slug", cursor) : q.eq("category", "Cameras")).take(49);
      const page = rows.slice(0, 48);
      nextAfter = rows.length > 48 ? page[page.length - 1].slug : null;
      const available = page.filter(isPubliclyBookable);
      if (available.length) {
        const visible = await createPublicListingCopy(ctx)(available);
        return { page: visible.map(row => ({ slug: row.slug, title: row.title, category: row.category })), nextAfter };
      }
      if (!nextAfter) break;
    }
    return { page: [], nextAfter };
  },
});

/** Public physical pairing evidence; no customer or private inventory fields. */
export const compatibilityKits = query({ args: {}, handler: verifiedKitEvidence });
