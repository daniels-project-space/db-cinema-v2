import { renterError } from "../shared/renterErrors";
import { explicitUnavailableDates } from "../shared/listingDateBlocks";
import { stockRequestFields, validateCartStockItems } from "./lib/stockRequest";
import { query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { v } from "convex/values";
import { marketingRedirect } from "./lib/marketingInventory";
import { hasUnknownBasketInventory, isPubliclyBookable } from "./lib/bookability";
import { assertPhysicalRentalInventory, assertRentalInventory, rentalInventoryDemands, RentalInventoryUnavailableError } from "./lib/rentalInventory";
import { hasFreshSharedStock } from "./lib/shared_stock_sync";
import { mayShareStockWindow, stockTimePrecision, stockWindow } from "./lib/stockWindows";
import { quote } from "./lib/pricing";
import { listingImages } from "./lib/catalogImages";
import { deriveItemType } from "./lib/taxonomy";
import { bestCompat, parseMounts } from "./lib/mount";
import { bundleContentSimilarity } from "../shared/verifiedRentalCopy";
import { createPublicListingCopy } from "./lib/publicListingCopy";
import { rentalPricingDays } from "../shared/rentalDuration";
import { dateLabel, rentalWindow, sameRentalSchedule, type RentalWindowInput } from "../shared/rentalWindow";
import { blockedSet, bookableBasketStockWindow, createAvailabilityReadCache, hasFuturePickup, retainedStockWithoutImpossibleQuantities } from "./availability";

function unconfirmedDateBlockUnits(listings: unknown[]) {
  return new Set(listings.flatMap(listing =>
    isPubliclyBookable(listing) && blockedSet(explicitUnavailableDates(listing.unavailableDates ?? [])).unknown
      ? listing.components.map(component => String(component.inventoryUnitId)) : []));
}

function rentalDatesOverlap(first: RentalWindowInput, second: RentalWindowInput) {
  if (dateLabel(first.start) > dateLabel(second.end) || dateLabel(second.start) > dateLabel(first.end)) return false;
  if (!first.pickupTime || !first.returnTime || !second.pickupTime || !second.returnTime) return true;
  try {
    const firstWindow = rentalWindow(first), secondWindow = rentalWindow(second);
    return firstWindow.start < secondWindow.end && secondWindow.start < firstWindow.end;
  } catch {
    return true;
  }
}

/** Listing packs such as "3x Sony FX3" represent three requested bodies. */
const packSize = (title: string): number | null => {
  const counts = [...title.trim().matchAll(/(?:^|[\s(])([1-9]\d*)\s*[x×](?=\s|[A-Za-z)]|$)/gi)];
  if (!counts.length) return 1;
  if (counts.length !== 1) return null;
  if (counts[0].index !== 0) {
    const before = title.slice(0, counts[0].index).trimEnd();
    const after = title.slice((counts[0].index ?? 0) + counts[0][0].length).replace(/^\s*\)?\s*/, "");
    if (!batteryFamily(title) || !/batter(?:y|ies)\s*\(?$/i.test(before) || /^(?:chargers?|cables?|plates?)\b/i.test(after)) return null;
  }
  const quantity = Number(counts[0][1]);
  return Number.isSafeInteger(quantity) && quantity <= 100 ? quantity : null;
};

const batteryFamily=(title:string)=>/v[ -]?mount/i.test(title)&&!/camera|bmpcc|blackmagic|komodo|pyxis/i.test(title)?"vmount":/np[ -]?f/i.test(title)?"npf":null;
const powerCompatible=(a:any,b:any)=>!batteryFamily(a.title)||batteryFamily(a.title)===batteryFamily(b.title);

type Listing = Doc<"listings">;
type ReplacementCoverage = "partial" | "review_required";
type RetainedRental = { listing: Listing | null; line: RentalWindowInput };

function coversRental(covering: RentalWindowInput, covered: RentalWindowInput) {
  if (!covering.pickupTime || !covering.returnTime || !covered.pickupTime || !covered.returnTime) return false;
  try {
    const coveringWindow = rentalWindow(covering), coveredWindow = rentalWindow(covered);
    return coveringWindow.start <= coveredWindow.start && coveringWindow.end >= coveredWindow.end;
  } catch {
    return false;
  }
}

function compatibleWithRetained(
  original: Listing, candidate: Listing, line: RentalWindowInput, retained: RetainedRental[],
) {
  const type = original.itemType ?? deriveItemType(original.title);
  if (type !== "camera-body" && type !== "lens") return true;
  const otherType = type === "lens" ? "camera-body" : "lens";
  const candidateMounts = parseMounts(candidate.specs?.mount);
  const originalMounts = parseMounts(original.specs?.mount);
  const preservesMount = candidateMounts.length === 1 && candidateMounts[0] !== "any" && originalMounts.length === 1 && originalMounts[0] === candidateMounts[0];
  return retained.every(entry => {
    const other = entry.listing;
    if (!other || !isPubliclyBookable(other) || (other.itemType ?? deriveItemType(other.title)) !== otherType ||
        !rentalDatesOverlap(line, entry.line)) return true;
    const otherMounts = parseMounts(other.specs?.mount);
    const compatibility = type === "lens" ? bestCompat(candidateMounts, otherMounts) : bestCompat(otherMounts, candidateMounts);
    if (compatibility !== "incompatible") return true;

    // Keep an independent kit intact when a body or lens is being replaced with
    // the same specific mount. A brief overlap or an unknown mount cannot prove coverage.
    return preservesMount && otherMounts.length === 1 && otherMounts[0] !== "any" && retained.some(match => {
      const listing = match.listing;
      if (!listing || !isPubliclyBookable(listing) || (listing.itemType ?? deriveItemType(listing.title)) !== type) return false;
      const mounts = parseMounts(listing.specs?.mount);
      return mounts.length === 1 && mounts[0] === otherMounts[0] && coversRental(match.line, entry.line);
    });
  });
}

function completeMapping(listing: Listing) {
  return listing.stockMappingStatus === "complete" && !listing.inventoryFacts?.reviewRequired && listing.components.length > 0;
}

function replacementRequirements(source: Listing, quantity: number) {
  const mappedPools = new Set(source.components.map(component => component.inventoryUnitId));
  const needsCoverage = mappedPools.size !== 1 || source.isPackage || source.specs?.includesLens ||
    (source.rentalContents?.included.length ?? 0) > 1 || (source.inventoryFacts?.contents.length ?? 0) > 1 ||
    source.inventoryFacts?.reviewRequired || (source.stockMappingStatus !== undefined && !completeMapping(source));
  const known = !needsCoverage || completeMapping(source);
  const required = new Map<string, number>();
  if (needsCoverage && known) for (const component of source.components) {
    const id = component.inventoryUnitId;
    required.set(id, (required.get(id) ?? 0) + component.qty * quantity);
  }
  return { needsCoverage, known, required };
}

/** Listings consuming the same Rental Manager pools can replace a mapped kit
 * only when their combined bill of materials covers every required quantity.
 * Seller copy and reviewed preview-only swaps cannot establish that proof. */
function coversReplacement(
  requirements: ReturnType<typeof replacementRequirements>,
  candidates: Listing[],
  quantity = 1,
) {
  if (!requirements.known) return false;
  if (!requirements.needsCoverage) return true;
  const available = new Map<string, number>();
  for (const candidate of candidates) {
    if (!completeMapping(candidate)) return false;
    for (const { inventoryUnitId, qty } of candidate.components) {
      available.set(inventoryUnitId, (available.get(inventoryUnitId) ?? 0) + qty * quantity);
    }
  }
  return [...requirements.required].every(([id, qty]) => (available.get(id) ?? 0) >= qty);
}

const validateBasket = (items: {key:string;start:number;end:number;qty?:number}[]) => {
  if (new Set(items.map(item => item.key)).size !== items.length) throw renterError("BASKET_INVALID", undefined, "Basket items need unique keys.");
  validateCartStockItems(items);
};

export const sets = query({
  args: { items: v.array(v.object({key:v.string(),...stockRequestFields})), sourceKey: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, { items, sourceKey, limit = 2 }) => {
    if (items.length > 100 || !Number.isSafeInteger(limit) || limit < 1 || limit > 20) throw renterError("BASKET_INVALID", undefined, "Invalid replacement request");
    validateBasket(items);
    if (!await hasFreshSharedStock(ctx)) return { status: "refresh_required" as const };
    const source = items.find(i => i.key === sourceKey);
    if (!source || !Number.isSafeInteger(source.start) || !Number.isSafeInteger(source.end) || source.end < source.start || source.end - source.start > 365 * 86400000) return null;
    const now = Date.now();
    if (!hasFuturePickup(source.start, source.end, now, source.pickupTime, source.returnTime)) return { status: "expired" as const };
    const original = await ctx.db.get(source.listingId);
    if (!original) return null;
    if (!Array.isArray(original.components) || original.components.some(component => !component || typeof component.inventoryUnitId !== "string" || !component.inventoryUnitId || !Number.isSafeInteger(component.qty) || component.qty < 1)) return { status: "refresh_required" as const };
    const decoratePublic=createPublicListingCopy(ctx);
    const [displayOriginal]=await decoratePublic([original]);
    const group = items.filter(i => i.listingId === source.listingId && sameRentalSchedule(i, source));
    const groupQuantity = group.reduce((sum, line) => sum + (line.qty ?? 1), 0);
    const requirements = replacementRequirements(original, groupQuantity);
    const keys = group.map(i => i.key), sourcePackSize = packSize(original.title), requested = sourcePackSize === null ? null : groupQuantity * sourcePackSize;
    const replacementSpace = 100 - (items.length - keys.length);
    const canAddAlongside = items.length < 100;
    const cache = { records: new Map<string, any>(), reservations: new Map<string, any[]>() };
    const days = rentalPricingDays(source.start, source.end, source.pickupTime, source.returnTime);
    const originalTotal = Math.round(quote(original.pricing, days).total * groupQuantity * 100) / 100;
    const retained = await Promise.all(items.filter(line => !keys.includes(line.key) &&
      hasFuturePickup(line.start, line.end, now, line.pickupTime, line.returnTime))
      .map(async line => ({ line, listing: await ctx.db.get(line.listingId) })));
    const precise = retained.length > 0 && await stockTimePrecision(ctx);
    const overlappingRetained = retained.filter(entry => mayShareStockWindow(source, entry.line, precise));
    if (overlappingRetained.some(entry => hasUnknownBasketInventory(entry.listing))) return { status: "refresh_required" as const, reason: "retained_mapping" as const };
    const retainedUnconfirmedUnits = unconfirmedDateBlockUnits(overlappingRetained.map(entry => entry.listing));
    const bookableRetained = await retainedStockWithoutImpossibleQuantities(ctx, retained.flatMap(({ listing, line }) =>
      isPubliclyBookable(listing) && bookableBasketStockWindow(listing, line, precise) ? [{ listing, line, quantity: line.qty ?? 1 }] : []), createAvailabilityReadCache());
    const overlappingBookableRetained = bookableRetained.filter(entry => mayShareStockWindow(source, entry.line, precise));
    const sourceUnits = new Set(original.components.map(component => String(component.inventoryUnitId)));
    if ([...sourceUnits].some(unit => retainedUnconfirmedUnits.has(unit))) return { status: "refresh_required" as const };
    const sharingSourceUnits = overlappingBookableRetained.filter(entry => isPubliclyBookable(entry.listing) && entry.listing.components.some(component => sourceUnits.has(String(component.inventoryUnitId))));
    if (days >= (original.minimumRentalDays ?? 1)) {
      try {
        await assertRentalInventory(ctx, [
          ...group.map(line => ({ ...line, qty: line.qty ?? 1 })),
          ...sharingSourceUnits.map(entry => ({ ...entry.line, qty: entry.line.qty ?? 1 })),
        ], undefined, cache);
        return { status: "ready" as const, keys, requested, originalTotal, options: [], singles: [], searchLimited: false, sourceAvailable: true, canAddAlongside };
      } catch (error) {
        if (!(error instanceof RentalInventoryUnavailableError)) return { status: "refresh_required" as const };
      }
    }
    if (requested === null) return { status: "ready" as const, keys, requested, originalTotal, options: [], singles: [], searchLimited: true, coverage: "review_required" as const, canAddAlongside };
    const requestedCount = requested;
    const type = original.itemType ?? deriveItemType(original.title);
    const redirect = marketingRedirect(original);
    const categoryRows=await ctx.db.query("listings").withIndex("by_category", q => q.eq("category", original.category)).take(257);
    const candidateSearchLimited=categoryRows.length>256;
    const rawCandidates=categoryRows.slice(0,256)
      .filter(l => isPubliclyBookable(l) && packSize(l.title) !== null && powerCompatible(original,l) && (l.itemType ?? deriveItemType(l.title)) === type && days >= (l.minimumRentalDays ?? 1))
      .filter(candidate => compatibleWithRetained(original, candidate, source, bookableRetained));
    const displayCandidates=await decoratePublic(rawCandidates);
    const displayById=new Map(displayCandidates.map((listing:any)=>[String(listing._id),listing]));
    const candidates=rawCandidates.sort((a, b) => {
        const score = (l: any) => (redirect?.alternative.test(l.title) ? 100 : 0) + bundleContentSimilarity(displayOriginal,displayById.get(String(l._id))??l)*50 + (l.specs?.mount && l.specs.mount === original.specs?.mount ? 20 : 0) - Math.abs(l.pricing.daily - original.pricing.daily) / Math.max(1, original.pricing.daily);
        return score(b) - score(a) || String(a._id).localeCompare(String(b._id));
      });
    const describe = (sourceListing: typeof original, canAddAlongside: boolean) => {
      const l=displayById.get(String(sourceListing._id))??sourceListing;
      const price = quote(l.pricing, days);
      const total = price.total;
      return { listingId: String(l._id), slug: l.slug, title: l.title, included:l.rentalContents?.included??[],verifiedComponentContents:l.verifiedComponentContents??[],heroImage: listingImages(l)[0] ?? null, imageSources: listingImages(l), days, perDay: Math.round(total / days * 100) / 100, total, deposit: l.depositAmount, canAddAlongside };
    };
    const options: { id: string; total: number; items: ReturnType<typeof describe>[] }[] = [];
    const availability = new Map<string, boolean>();
    let stockCheckFailed = false;
    async function available(trial: typeof candidates) {
          const signature = trial.map(l => String(l._id)).sort().join("|");
          if (availability.has(signature)) return availability.get(signature)!;
          const units = new Set(trial.flatMap(l => l.components.map(c => String(c.inventoryUnitId))));
          if ([...units].some(unit => retainedUnconfirmedUnits.has(unit))) {
            stockCheckFailed = true;
            availability.set(signature, false);
            return false;
          }
          const keep = overlappingBookableRetained.filter(r => isPubliclyBookable(r.listing) && r.listing.components.some(c => units.has(String(c.inventoryUnitId))));
          try { await assertRentalInventory(ctx, [...trial.map(l => ({ listingId: l._id, start: source!.start, end: source!.end,pickupTime:source!.pickupTime,returnTime:source!.returnTime, qty: 1 })), ...keep.map(r => ({ ...r.line, qty: r.line.qty??1 }))], undefined, cache); }
          catch (error) { if (!(error instanceof RentalInventoryUnavailableError)) stockCheckFailed = true; availability.set(signature, false); return false; }
          availability.set(signature, true); return true;
    }
    // Keep independently available cards even when no full set fits. Customers
    // may add these while the unavailable request stays visible for resolution.
    const singles = [];
    const viable: typeof candidates = [];
    const alongside = new Set<string>();
    async function canAddCandidate(candidate: NonNullable<typeof original>) {
      if (!canAddAlongside) return false;
      const sourceComponents = original!.components.filter(component =>
        candidate.components.some(part => part.inventoryUnitId === component.inventoryUnitId));
      if (!sourceComponents.length) return true;
      const period = {start:source!.start,end:source!.end,pickupTime:source!.pickupTime,returnTime:source!.returnTime};
      const pooledDemand = [...sourceComponents.map(component => ({...period,inventoryUnitId:component.inventoryUnitId,qty:component.qty*groupQuantity})),
        ...candidate.components.map(component => ({...period,inventoryUnitId:component.inventoryUnitId,qty:component.qty}))];
      const units = new Set(pooledDemand.map(line => String(line.inventoryUnitId)));
      const keep = overlappingBookableRetained.filter(entry => entry.listing.components.some(component => units.has(String(component.inventoryUnitId))));
      try {
        await assertPhysicalRentalInventory(ctx, [
          ...pooledDemand,
          ...await rentalInventoryDemands(ctx, keep.map(entry => ({...entry.line,qty:entry.line.qty??1})), cache),
        ], undefined, cache);
        return true;
      } catch {
        return false;
      }
    }
    for (const candidate of candidates) if (await available([candidate])) {
      if (!requirements.needsCoverage || completeMapping(candidate)) viable.push(candidate);
      const addable = await canAddCandidate(candidate);
      if (addable) alongside.add(String(candidate._id));
      if (canAddAlongside && singles.length < limit && (addable || requirements.needsCoverage))
        singles.push(describe(candidate, addable));
    }
    let examined = 0, searchLimited = false;
    // Backtrack rather than greedily taking a pack that strands the remaining
    // quantity. Non-decreasing indices enumerate each combination only once.
    async function search(selected: typeof candidates, covered: number, first: number): Promise<void> {
      if (options.length >= limit || searchLimited) return;
      if (covered >= requestedCount) {
        if (!coversReplacement(requirements, selected)) return;
        const replacements = selected.map(candidate => describe(candidate, alongside.has(String(candidate._id))));
        options.push({ id: selected.map(l => String(l._id)).sort().join("|"), total: replacements.reduce((sum, l) => sum + l.total, 0), items: replacements });
        return;
      }
      if (selected.length >= replacementSpace) return;
      for (let index = first; index < viable.length && options.length < limit && !searchLimited; index++) {
        const candidate = viable[index], quantity = packSize(candidate.title);
        if (quantity === null) continue;
        if (covered + quantity > requestedCount && !batteryFamily(original!.title)) continue;
        if (++examined > 10000) { searchLimited = true; return; }
        const trial = [...selected, candidate];
        if (await available(trial)) await search(trial, covered + quantity, index);
      }
    }
    if (requirements.known) await search([], 0, 0);
    if (stockCheckFailed && options.length === 0) return { status: "refresh_required" as const };
    const coverage: ReplacementCoverage | undefined = requirements.needsCoverage && !options.length
      ? singles.length ? "partial" : "review_required"
      : undefined;
    return { status: "ready" as const, keys, requested, originalTotal, options, singles, searchLimited:searchLimited||candidateSearchLimited, canAddAlongside, ...(coverage ? { coverage } : {}) };
  },
});

/** A suggestion is one replacement, evaluated with every retained line that
 * consumes its physical units. Other unresolved lines do not hide suggestions.
 * Each switch is rechecked by the client, and final checkout checks the full kit.
 */
export const forCart = query({
  args: { items: v.array(v.object({key:v.string(),...stockRequestFields})), limit: v.optional(v.number()) },
  handler: async (ctx, { items, limit = 2 }) => {
    if (!Number.isFinite(limit)) throw renterError("BASKET_INVALID", undefined, "Invalid replacement limit");
    limit = Math.max(2, Math.min(100, Math.floor(limit)));
    if (items.length > 100) throw renterError("BASKET_INVALID", undefined, "Basket is too large");
    validateBasket(items);
    if (!await hasFreshSharedStock(ctx)) return { status: "refresh_required" as const, results: {} as Record<string, { listingId: string; slug: string; title: string; included:string[];verifiedComponentContents:string[];heroImage: string | null; imageSources: string[]; days: number; perDay: number; total: number; deposit: number }[]> };
    const now = Date.now();
    const futurePickups = items.map(line => hasFuturePickup(line.start, line.end, now, line.pickupTime, line.returnTime));
    const originals = await Promise.all(items.map(i => ctx.db.get(i.listingId)));
    const unknown = items.flatMap((line, index) => futurePickups[index] && hasUnknownBasketInventory(originals[index]) ? [{ line, index }] : []);
    const precise = items.length > 1 && await stockTimePrecision(ctx);
    const windows = new Map<RentalWindowInput, ReturnType<typeof stockWindow> | null>();
    const decoratePublic=createPublicListingCopy(ctx),displayById=new Map<string,any>();
    for(const listing of await decoratePublic(originals.filter(Boolean)))displayById.set(String(listing._id),listing);
    const result: Record<string, { listingId: string; slug: string; title: string; included:string[];verifiedComponentContents:string[];heroImage: string | null; imageSources: string[]; days: number; perDay: number; total: number; originalTotal: number; priceDeltaPence: number; deposit: number }[]> = {};
    const coverageByKey = new Map<string, "review_required">();
    const lineStatusByKey = new Map<string, "available" | "unavailable" | "unconfirmed" | "expired">();
    const categories = new Map<string, Listing[]>();
    const viableRetained = await retainedStockWithoutImpossibleQuantities(ctx, originals.flatMap((listing, index) => {
      const line = items[index];
      return futurePickups[index] && isPubliclyBookable(listing) && bookableBasketStockWindow(listing, line, precise)
        ? [{ listing, line, quantity: line.qty ?? 1, index }] : [];
    }), createAvailabilityReadCache());
    for (let index = 0; index < items.length; index++) {
      const source = originals[index], line = items[index];
      result[line.key] = [];
      lineStatusByKey.set(line.key, "unconfirmed");
      if (!source || !Number.isSafeInteger(line.start) || !Number.isSafeInteger(line.end) || line.end < line.start || line.end-line.start > 365*86400000) continue;
      if (!futurePickups[index]) {
        lineStatusByKey.set(line.key, "expired");
        continue;
      }
      if (!Array.isArray(source.components) || source.components.some(component => !component || typeof component.inventoryUnitId !== "string" || !component.inventoryUnitId || !Number.isSafeInteger(component.qty) || component.qty < 1)) { result[line.key] = []; continue; }
      if (unknown.some(entry => entry.index !== index && mayShareStockWindow(line, entry.line, precise, windows))) continue;
      const retained = viableRetained.filter(entry => entry.index !== index);
      const overlappingRetained = retained.filter(entry => mayShareStockWindow(line, entry.line, precise, windows));
      const sourceUnits = new Set(source.components.map(c => String(c.inventoryUnitId)));
      const retainedUnconfirmedUnits = unconfirmedDateBlockUnits(originals.filter((_, retainedIndex) =>
        retainedIndex !== index && futurePickups[retainedIndex] && mayShareStockWindow(line, items[retainedIndex], precise, windows)));
      if ([...sourceUnits].some(unit => retainedUnconfirmedUnits.has(unit))) continue;
      const days = rentalPricingDays(line.start, line.end, line.pickupTime, line.returnTime);
      if (days >= (source.minimumRentalDays ?? 1)) {
        try {
          await assertRentalInventory(ctx, [ { ...line, qty: line.qty??1 }, ...overlappingRetained.filter(r => r.listing.components.some(c => sourceUnits.has(String(c.inventoryUnitId)))).map(r => ({ ...r.line, qty: r.line.qty??1 })) ]);
          lineStatusByKey.set(line.key, "available");
          continue; // available source: no substitution needed
        } catch (error) {
          // Keep this source unconfirmed without discarding other independently
          // checked rental windows in the same basket.
          if (!(error instanceof RentalInventoryUnavailableError)) continue;
        }
      }
      lineStatusByKey.set(line.key, "unavailable");
      const sourcePackSize = packSize(source.title);
      const quantity = line.qty ?? 1;
      const requirements = replacementRequirements(source, quantity);
      if (sourcePackSize === null || !requirements.known) {
        coverageByKey.set(line.key, "review_required");
        continue;
      }
      const originalTotal = Math.round(quote(source.pricing, days).total * (line.qty ?? 1) * 100) / 100;
      if (!categories.has(source.category)) categories.set(source.category, await ctx.db.query("listings").withIndex("by_category", q => q.eq("category", source.category)).take(512));
      const type = source.itemType ?? deriveItemType(source.title), redirect = marketingRedirect(source);
      const displaySource=displayById.get(String(source._id))??source;
      const candidateRows=categories.get(source.category)!.filter(l => { const candidatePackSize=packSize(l.title); return l._id !== source._id && isPubliclyBookable(l) && candidatePackSize !== null && powerCompatible(source,l) && candidatePackSize>=sourcePackSize && (l.itemType ?? deriveItemType(l.title)) === type && days >= (l.minimumRentalDays ?? 1) && coversReplacement(requirements, [l], quantity); });
      for(const listing of await decoratePublic(candidateRows))displayById.set(String(listing._id),listing);
      const score = (l: any) => {
        let score = redirect?.alternative.test(l.title) ? 100 : 0;
        score += bundleContentSimilarity(displaySource,displayById.get(String(l._id))??l)*50;
        if (l.specs?.mount && l.specs.mount === source.specs?.mount) score += 20;
        if (l.specs?.lensFocal && l.specs.lensFocal === source.specs?.lensFocal) score += 20;
        if (l.specs?.lensClass && l.specs.lensClass === source.specs?.lensClass) score += 10;
        const bundle = (title: string) => /\b(kit|set|bundle|ready)\b/i.test(title);
        if (bundle(l.title) === bundle(source.title)) score += 15;
        score -= Math.abs(l.pricing.daily - source.pricing.daily) / Math.max(1, source.pricing.daily);
        return score;
      };
      const candidates = candidateRows.sort((a,b) => score(b)-score(a) || String(a._id).localeCompare(String(b._id)));
      const seen = new Set<string>();
      result[line.key] = [];
      let candidateStockCheckFailed = false;
      for (const candidate of candidates) {
        const signature = candidate.components.map((c: any) => `${c.inventoryUnitId}:${c.qty}`).sort().join("|");
        if (!signature || seen.has(signature)) continue;
        if (!compatibleWithRetained(source, candidate, line, retained)) continue;
        const units = new Set(candidate.components.map((c: any) => String(c.inventoryUnitId)));
        if ([...units].some(unit => retainedUnconfirmedUnits.has(unit))) {
          candidateStockCheckFailed = true;
          continue;
        }
        try {
          await assertRentalInventory(ctx, [{ ...line,listingId: candidate._id,qty:line.qty??1 }, ...overlappingRetained.filter(r => r.listing.components.some(c => units.has(String(c.inventoryUnitId)))).map(r => ({ ...r.line, qty: r.line.qty??1 }))]);
        } catch (error) {
          if (!(error instanceof RentalInventoryUnavailableError)) candidateStockCheckFailed = true;
          continue;
        }
        const price = quote(candidate.pricing, days);
        const total = Math.round(price.total * (line.qty ?? 1) * 100) / 100;
        const priceDeltaPence = Math.round((total - originalTotal) * 100);
        const publicCandidate=displayById.get(String(candidate._id))??candidate;
        result[line.key].push({ listingId: candidate._id, slug: candidate.slug, title: publicCandidate.title, included:publicCandidate.rentalContents?.included??[],verifiedComponentContents:publicCandidate.verifiedComponentContents??[],heroImage: listingImages(candidate)[0] ?? null, imageSources: listingImages(candidate), days, perDay: Math.round(total/days*100)/100, total, originalTotal, priceDeltaPence, deposit: candidate.depositAmount });
        seen.add(signature);
        if (result[line.key].length >= limit) break;
      }
      if (result[line.key].length === 0) {
        if (candidateStockCheckFailed) lineStatusByKey.set(line.key, "unconfirmed");
        else if (requirements.needsCoverage) coverageByKey.set(line.key, "review_required");
      }
    }
    return {
      status: "ready" as const,
      results: result,
      lineStatusByKey: Object.fromEntries(lineStatusByKey),
      ...(coverageByKey.size ? { coverageByKey: Object.fromEntries(coverageByKey) } : {}),
    };
  },
});
