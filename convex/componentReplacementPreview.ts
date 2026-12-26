import { explicitUnavailableDates } from "../shared/listingDateBlocks";
import { internalQuery, query } from "./_generated/server";
import { v } from "convex/values";
import { checkAdminToken } from "./adminAuth";
import { hasFreshSharedStock } from "./lib/shared_stock_sync";
import { quote } from "./lib/pricing";
import { assertMinimumRentalDays, rentalPricingDays } from "../shared/rentalDuration";
import { buildEffectiveComponentAllocation } from "../shared/componentReplacement";
import { assertPhysicalRentalInventory, assertRentalInventory, rentalInventoryDemands, RentalInventoryUnavailableError } from "./lib/rentalInventory";
import { blockedSet, bookableBasketStockWindow, createAvailabilityReadCache, dayRange, hasFuturePickup, retainedStockWithoutImpossibleQuantities } from "./availability";
import { stockRequest, stockRequestFields } from "./lib/stockRequest";
import { sameRentalSchedule } from "../shared/rentalWindow";
import { ReservationEvidenceError } from "./lib/reservationOccupancy";
import { isMarketingOnly } from "./lib/marketingInventory";
import { validNewRentalDateRange } from "../shared/newRentalDates";
import { hasUnknownBasketInventory, isPubliclyBookable } from "./lib/bookability";
import { mayShareStockWindow, stockTimePrecision } from "./lib/stockWindows";

const selectionArgs = { listingId: v.id("listings"), originalMasterItemId: v.string(), replacementMasterItemId: v.string(), start: v.number(), end: v.number(), quantity: v.number(), pickupTime: v.optional(v.string()), returnTime: v.optional(v.string()), otherItems: v.optional(v.array(stockRequest)) };

export async function replacementOptionId(listingId: string, originalMasterItemId: string, replacementMasterItemId: string) {
  const encoded = new TextEncoder().encode(JSON.stringify(["component-replacement-v1", listingId, originalMasterItemId, replacementMasterItemId]));
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export const resolveOption = internalQuery({
  args: { listingId: v.id("listings"), optionId: v.string() },
  handler: async (ctx, { listingId, optionId }) => {
    if (!/^[a-f0-9]{64}$/.test(optionId)) throw Error("The replacement option is invalid.");
    const listing = await ctx.db.get(listingId);
    if (!listing || !listing.active || listing.suppressed || isMarketingOnly(listing) || listing.componentReplacementEvidence?.checkoutAvailable !== false)
      throw Error("The replacement option is unavailable.");
    const matches = [];
    for (const rule of listing.componentReplacementEvidence.reviewedSubstitutions.slice(0, 25)) {
      if (await replacementOptionId(String(listingId), rule.originalMasterItemId, rule.replacementMasterItemId) === optionId)
        matches.push(rule);
    }
    if (matches.length !== 1) throw Error("The replacement option changed. Review it again.");
    return { originalMasterItemId: matches[0].originalMasterItemId, replacementMasterItemId: matches[0].replacementMasterItemId };
  },
});

export async function resolveReplacementStock(ctx: any, args: any, excludeBookingId?: any) {
    if (!validNewRentalDateRange(args.start, args.end))
      throw Error("Invalid rental dates.");
    const now = Date.now();
    if (!hasFuturePickup(args.start, args.end, now, args.pickupTime, args.returnTime))
      throw Error("The pickup time has passed. Choose a future date or time.");
    if (!await hasFreshSharedStock(ctx)) throw Error("Rental Manager stock needs a fresh check.");
    const listing = await ctx.db.get(args.listingId);
    const evidence = listing?.componentReplacementEvidence;
    if (!listing || !listing.active || listing.suppressed || isMarketingOnly(listing) || !evidence || evidence.checkoutAvailable !== false)
      throw Error("Reviewed substitution evidence is unavailable.");
    const rules = evidence.reviewedSubstitutions.filter((rule: any) => rule.originalMasterItemId === args.originalMasterItemId && rule.replacementMasterItemId === args.replacementMasterItemId);
    if (rules.length !== 1) throw Error("Reviewed substitution evidence is unavailable.");
    const rule = rules[0];
    if (!rule.declaredMissingOriginal && listing.stockMappingStatus !== "complete")
      throw Error("The original kit mapping needs review.");
    const sourceUnits = await Promise.all(rule.weights.map(async (weight: any) => {
      const rows = await ctx.db.query("inventory_units").withIndex("by_rmv2ItemId", (q: any) => q.eq("rmv2ItemId", weight.masterItemId)).take(2);
      const unit = rows.length === 1 ? rows[0] : null;
      if (!unit || !Number.isSafeInteger(unit.quantityOwned) || unit.quantityOwned < 0)
        throw Error("The physical inventory mapping needs a fresh check.");
      if (weight.masterItemId === rule.replacementMasterItemId &&
          (unit.quantityOwned !== rule.replacementInventory.quantityOwned ||
            unit.replacementCost !== rule.replacementInventory.replacementCost ||
            (unit.reviewedSubstituteOnly && rule.replacementInventory.name !== unit.name)))
        throw Error("The reviewed substitution inventory has changed.");
      return { unit, weight };
    }));
    const masterByLocal = new Map(sourceUnits.map(({ unit, weight }: any) => [String(unit._id), weight.masterItemId]));
    const components = listing.components.map((component: any) => ({ unitId: masterByLocal.get(String(component.inventoryUnitId)) ?? "", quantity: component.qty }));
    const days = rentalPricingDays(args.start, args.end, args.pickupTime, args.returnTime);
    assertMinimumRentalDays(days, listing.minimumRentalDays, listing.title);
    const price = quote(listing.pricing, days).total;
    if (!Number.isSafeInteger(args.quantity) || args.quantity < 1 || args.quantity > 100 || (args.otherItems?.length ?? 0) > 99) throw Error("Invalid rental quantity.");
    const basePricePence = Math.round(price * 100) * args.quantity;
    const catalogueRevision = JSON.stringify({ components, rule });
    const allocation = buildEffectiveComponentAllocation({ listingId: String(args.listingId), catalogueRevision, components, kitQuantity: args.quantity, basePricePence,
      facts: sourceUnits.filter(({ unit }: any) => Number.isFinite(unit.replacementCost) && unit.replacementCost > 0).map(({ unit, weight }: any) => ({ unitId: weight.masterItemId, weightGrams: weight.weightGrams, replacementValuePence: Math.round(unit.replacementCost * 100) })),
      replacement: { id: `${rule.originalMasterItemId}:${rule.replacementMasterItemId}`, listingId: String(args.listingId), catalogueRevision, originalUnitId: rule.originalMasterItemId, replacementUnitId: rule.replacementMasterItemId, quantityPerKit: rule.quantityPerKit, priceAdjustmentPence: rule.priceAdjustmentPence, ...(rule.extensionAdjustmentPence ? { extensionAdjustmentPence: rule.extensionAdjustmentPence } : {}), active: true, ...(rule.declaredMissingOriginal ? { declaredMissingOriginal: {descriptorId: rule.declaredMissingOriginal.descriptorId, quantityPerKit: rule.declaredMissingOriginal.quantityPerKit} } : {}) } });
    const requiredUnits = new Set(allocation.components.map(component => component.unitId));
    if (sourceUnits.some(({ unit, weight }: any) => requiredUnits.has(weight.masterItemId) && (unit.active !== true || unit.quantityOwned < 1)))
      throw Error("The physical inventory mapping needs a fresh check.");
    const byMaster = new Map(sourceUnits.map(({ unit, weight }: any) => [weight.masterItemId, unit._id]));
    const originalName = rule.declaredMissingOriginal?.label ?? sourceUnits.find(({ weight }: any) => weight.masterItemId === rule.originalMasterItemId)?.unit.name;
    const replacementName = sourceUnits.find(({ weight }: any) => weight.masterItemId === rule.replacementMasterItemId)?.unit.name;
    if (typeof originalName !== "string" || !originalName.trim() || typeof replacementName !== "string" || !replacementName.trim()) throw Error("The component names need review.");
    const blocked = blockedSet(explicitUnavailableDates(listing.unavailableDates ?? []));
    if (blocked.unknown) throw new ReservationEvidenceError(`${listing.title} availability is unconfirmed and needs reconciliation before booking`);
    let kitStockAvailable = !dayRange(args.start, args.end).some(day => blocked.has(day));
    let basketStockAvailable = kitStockAvailable;
    const demands = allocation.components.map(component => ({ inventoryUnitId: byMaster.get(component.unitId), start: args.start, end: args.end, ...(args.pickupTime ? { pickupTime: args.pickupTime } : {}), ...(args.returnTime ? { returnTime: args.returnTime } : {}), qty: component.quantity }));
    if (kitStockAvailable) {
      try {
        await assertPhysicalRentalInventory(ctx, demands, excludeBookingId);
      } catch (error) {
        if (error instanceof RentalInventoryUnavailableError) kitStockAvailable = false;
        else throw error;
      }
    }
    basketStockAvailable = kitStockAvailable;
    if (kitStockAvailable && args.otherItems) {
      const retained = args.otherItems.map((item: any) => ({ ...item, qty: item.qty ?? 1 }));
      basketStockAvailable = retained.every((item: any) =>
        validNewRentalDateRange(item.start, item.end) &&
        Number.isSafeInteger(item.qty) && item.qty >= 1 && item.qty <= 100 &&
        hasFuturePickup(item.start, item.end, now, item.pickupTime, item.returnTime));
      if (basketStockAvailable) {
        // Retained quote lines are ordinary catalogue demands, with no
        // client-authorized physical allocations. The bound booking is
        // excluded only when checking occupancy for the complete basket.
        try { await assertPhysicalRentalInventory(ctx, [...demands, ...await rentalInventoryDemands(ctx, retained)], excludeBookingId); }
        catch (error) {
          if (error instanceof RentalInventoryUnavailableError) basketStockAvailable = false;
          else throw error;
        }
      }
    }
    const deliverySpec = Number.isSafeInteger(listing.sizeScore) && listing.sizeScore >= 1 && listing.sizeScore <= 5 &&
      Number.isSafeInteger(rule.replacementSizeScore) && rule.replacementSizeScore >= 1 && rule.replacementSizeScore <= 5
      ? { sizeScore: Math.max(listing.sizeScore, rule.replacementSizeScore), weightKg: allocation.weightGrams / 1000, itemType: listing.itemType ?? "accessory" }
      : null;
    return { checkoutAvailable: false as const, stockAvailabilityChecked: false as const, kitStockAvailable, ...(args.otherItems ? { providedBasketStockAvailable: basketStockAvailable } : {}), basePricePence, allocation, componentNames: { original: originalName, replacement: replacementName }, deliverySpec, physicalDemands: demands };
}

export const preview = query({
  args: { token: v.string(), ...selectionArgs },
  handler: async (ctx, args) => {
    if (!checkAdminToken(args.token)) throw Error("Unauthorized");
    return resolveReplacementStock(ctx, args);
  },
});

export const resolveForPricing = internalQuery({
  args: { ...selectionArgs, excludeBookingId: v.optional(v.id("bookings")) },
  handler: (ctx, { excludeBookingId, ...args }) => resolveReplacementStock(ctx, args, excludeBookingId),
});

export const basketPreview = query({
  args: { items: v.array(v.object({ key: v.string(), ...stockRequestFields })), sourceKey: v.string(), scope: v.optional(v.union(v.literal("group"), v.literal("single"))) },
  handler: async (ctx, { items, sourceKey, scope }) => {
    if (items.length < 1 || items.length > 100 || new Set(items.map(item => item.key)).size !== items.length) throw Error("The basket needs a fresh check.");
    const source = items.find(item => item.key === sourceKey);
    if (!source || !validNewRentalDateRange(source.start, source.end) || !Number.isSafeInteger(source.qty ?? 1) || (source.qty ?? 1) < 1 || (source.qty ?? 1) > 100) throw Error("The basket needs a fresh check.");
    const now = Date.now();
    if (!hasFuturePickup(source.start, source.end, now, source.pickupTime, source.returnTime))
      return { status: "ready" as const, options: [] };
    const grouped = items.filter(item => item.listingId === source.listingId && sameRentalSchedule(item, source));
    const groupQuantity = grouped.reduce((sum, item) => sum + (item.qty ?? 1), 0);
    if (grouped.some(item => !Number.isSafeInteger(item.qty ?? 1) || (item.qty ?? 1) < 1) || !Number.isSafeInteger(groupQuantity) || groupQuantity > 100 || (scope === "single" && (source.qty ?? 1) !== 1)) throw Error("The basket needs a fresh check.");
    const quantity = scope === "single" ? 1 : groupQuantity;
    const groupedKeys = new Set(scope === "single" ? [source.key] : grouped.map(item => item.key));
    const otherItems = items.filter(item => !groupedKeys.has(item.key));
    if (otherItems.some(item => !validNewRentalDateRange(item.start, item.end) || !Number.isSafeInteger(item.qty ?? 1) || (item.qty ?? 1) < 1 || (item.qty ?? 1) > 100)) throw Error("The basket needs a fresh check.");
    const listing = await ctx.db.get(source.listingId);
    if (!listing || !listing.active || listing.suppressed || isMarketingOnly(listing) || listing.componentReplacementEvidence?.checkoutAvailable !== false) return { status: "ready" as const, options: [] };
    if (!await hasFreshSharedStock(ctx)) return { status: "refresh_required" as const, options: [] };
    const retained = await Promise.all(otherItems
      .filter(item => hasFuturePickup(item.start, item.end, now, item.pickupTime, item.returnTime))
      .map(async item => ({ item, listing: await ctx.db.get(item.listingId) })));
    const precise = retained.length > 0 && await stockTimePrecision(ctx);
    const overlappingRetained = retained.filter(entry => mayShareStockWindow(source, entry.item, precise));
    if (overlappingRetained.some(entry => hasUnknownBasketInventory(entry.listing))) return { status: "refresh_required" as const, reason: "retained_mapping" as const, options: [] };
    const retainedUnconfirmedUnits = new Set(overlappingRetained.flatMap(({ listing }) =>
      isPubliclyBookable(listing) && blockedSet(explicitUnavailableDates(listing.unavailableDates ?? [])).unknown
        ? listing.components.map(component => String(component.inventoryUnitId)) : []));
    const bookableRetained = await retainedStockWithoutImpossibleQuantities(ctx, overlappingRetained.flatMap(({ item, listing }) =>
      isPubliclyBookable(listing) && bookableBasketStockWindow(listing, item, precise) ? [{ item, listing, quantity: item.qty ?? 1 }] : []),
      createAvailabilityReadCache());
    try {
      const units = new Set(listing.components.map(component => String(component.inventoryUnitId)));
      const relevant = bookableRetained.filter(entry => entry.listing.components.some(component => units.has(String(component.inventoryUnitId))));
      await assertRentalInventory(ctx, [{ ...source, qty: quantity }, ...relevant.map(entry => entry.item)].map(item => ({ ...item, qty: item.qty ?? 1 })));
      return { status: "ready" as const, options: [] };
    } catch (error) {
      if (!(error instanceof RentalInventoryUnavailableError)) return { status: "refresh_required" as const, options: [] };
    }
    const rules = listing.componentReplacementEvidence.reviewedSubstitutions.slice(0, 25);
    const options: { optionId: string; original: string; replacement: string; equipmentPricePence: number; priceAdjustmentPence: number; quantity: number }[] = [];
    let failedCheck = false;
    for (const rule of rules) {
      if (options.length === 3) break;
      try {
        const selection = { listingId: source.listingId, originalMasterItemId: rule.originalMasterItemId, replacementMasterItemId: rule.replacementMasterItemId, start: source.start, end: source.end, quantity, ...(source.pickupTime ? { pickupTime: source.pickupTime } : {}), ...(source.returnTime ? { returnTime: source.returnTime } : {}) };
        const candidate = await resolveReplacementStock(ctx, selection);
        const candidateUnits = new Set(candidate.physicalDemands.map((demand: any) => String(demand.inventoryUnitId)));
        if ([...candidateUnits].some(unit => retainedUnconfirmedUnits.has(unit))) {
          failedCheck = true;
          continue;
        }
        const related = bookableRetained.filter(entry => entry.listing.components.some(component => candidateUnits.has(String(component.inventoryUnitId))));
        const result = await resolveReplacementStock(ctx, { ...selection, otherItems: related.map(({ item: { key: _key, ...item } }) => item) });
        const equipmentPricePence = result.basePricePence + result.allocation.priceAdjustmentPence;
        if (result.kitStockAvailable && result.providedBasketStockAvailable && Number.isSafeInteger(equipmentPricePence) && equipmentPricePence >= 0)
          options.push({ optionId: await replacementOptionId(String(source.listingId), rule.originalMasterItemId, rule.replacementMasterItemId), original: result.componentNames.original, replacement: result.componentNames.replacement, equipmentPricePence, priceAdjustmentPence: result.allocation.priceAdjustmentPence, quantity });
      } catch {
        failedCheck = true;
      }
    }
    if (failedCheck && options.length === 0) {
      return { status: "refresh_required" as const, options: [] };
    }
    return { status: "ready" as const, options };
  },
});
