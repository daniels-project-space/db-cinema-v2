import { query } from "./_generated/server";
import { mutation } from "./fencedMutations";
import { v } from "convex/values";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { isMarketingOnly } from "./lib/marketingInventory";
import { isPubliclyBookable } from "./lib/bookability";
import { bumpCatalogRevision } from "./lib/catalogRevision";
import { listingImages } from "./lib/catalogImages";

const pricingValidator = v.object({
  daily: v.number(),
  day3: v.optional(v.number()),
  day3Total: v.optional(v.number()),
  day7: v.optional(v.number()),
  day7Total: v.optional(v.number()),
  day14: v.optional(v.number()),
  day30: v.optional(v.number()),
});

function text(value: string, label: string, max: number, required = false) {
  const trimmed = value.trim();
  if (required && !trimmed) throw new Error(`${label} cannot be empty.`);
  if (trimmed.length > max) throw new Error(`${label} must be ${max} characters or fewer.`);
  return trimmed;
}

function money(value: number, label: string) {
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) throw new Error(`${label} must be a price between 0 and 1,000,000.`);
  return Math.round(value * 100) / 100;
}

export const list = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    if (!checkAdminToken(token)) return { authorized: false as const, listings: [], units: [] };
    const [listings, units] = await Promise.all([ctx.db.query("listings").collect(), ctx.db.query("inventory_units").collect()]);
    const unitById = new Map(units.map((u) => [String(u._id), u]));
    const listingsByUnit = new Map<string, { id: string; title: string }[]>();
    for (const l of listings) for (const c of l.components ?? []) {
      const key = String(c.inventoryUnitId);
      listingsByUnit.set(key, [...(listingsByUnit.get(key) ?? []), { id: String(l._id), title: l.title }]);
    }
    return {
      authorized: true as const,
      listings: listings.map((l) => ({
        _id: l._id,
        slug: l.slug,
        title: l.title,
        category: l.category,
        description: l.description ?? "",
        included: l.inventoryFacts?.contents ?? l.rentalContents?.included ?? [],
        mount: l.specs?.mount ?? "",
        pricing: l.pricing,
        depositAmount: l.depositAmount,
        active: l.active,
        suppressed: !!l.suppressed,
        marketingOnly: isMarketingOnly(l),
        marketingOnlySource: l.marketingOnlySource ?? "auto",
        marketingUpdatedAt: l.marketingOnlyUpdatedAt ?? null,
        bookable: isPubliclyBookable(l) && !isMarketingOnly(l),
        stockMappingStatus: l.stockMappingStatus ?? null,
        image: listingImages(l)[0] ?? null,
        units: (l.components ?? []).map((c) => {
          const u = unitById.get(String(c.inventoryUnitId));
          return { id: String(c.inventoryUnitId), name: u?.name ?? "Missing unit", qty: c.qty, quantityOwned: u?.quantityOwned ?? null, active: u?.active ?? false };
        }),
        editedAt: l.adminOverride?.updatedAt ?? null,
      })).sort((a, b) => a.title.localeCompare(b.title)),
      units: units.map((u) => ({
        _id: u._id,
        sku: u.sku,
        name: u.name,
        category: u.category ?? "",
        notes: u.notes ?? "",
        quantityOwned: u.quantityOwned,
        replacementCost: u.replacementCost,
        active: u.active,
        listings: listingsByUnit.get(String(u._id)) ?? [],
        editedAt: u.adminOverride?.updatedAt ?? null,
      })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  },
});

export const updateListing = mutation({
  args: {
    token: v.string(),
    listingId: v.id("listings"),
    title: v.optional(v.string()),
    category: v.optional(v.string()),
    description: v.optional(v.string()),
    included: v.optional(v.array(v.string())),
    mount: v.optional(v.string()),
    pricing: v.optional(pricingValidator),
    depositAmount: v.optional(v.number()),
    active: v.optional(v.boolean()),
  },
  handler: async (ctx, { token, listingId, ...input }) => {
    await assertAdmin(ctx, token, "catalogAdmin.updateListing");
    const listing = await ctx.db.get(listingId);
    if (!listing) throw new Error("Listing not found.");
    const override: Record<string, unknown> = { ...(listing.adminOverride ?? {}) };
    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) patch.title = override.title = text(input.title, "Title", 200, true);
    if (input.category !== undefined) patch.category = override.category = text(input.category, "Category", 80, true);
    if (input.description !== undefined) patch.description = override.description = text(input.description, "Description", 8000);
    if (input.mount !== undefined) {
      const mount = text(input.mount, "Mount", 60);
      override.mount = mount;
      patch.specs = { ...(listing.specs ?? {}), mount: mount || undefined };
    }
    if (input.included !== undefined) {
      if (input.included.length > 80) throw new Error("Keep included items to 80 lines or fewer.");
      const included = input.included.map((line) => text(line, "Included item", 200)).filter(Boolean);
      override.included = included;
      const facts = listing.inventoryFacts;
      patch.inventoryFacts = { version: 1, contents: included, optionalContents: facts?.optionalContents ?? [], reviewRequired: false, owned: true };
      if (listing.rentalContents) patch.rentalContents = { ...listing.rentalContents, included, status: "documented" };
    }
    if (input.pricing !== undefined) {
      const pricing: Record<string, number> = { daily: money(input.pricing.daily, "Daily rate") };
      if (pricing.daily <= 0) throw new Error("Daily rate must be more than 0.");
      for (const key of ["day3", "day3Total", "day7", "day7Total", "day14", "day30"] as const)
        if (input.pricing[key] !== undefined) pricing[key] = money(input.pricing[key]!, key);
      patch.pricing = override.pricing = pricing;
    }
    if (input.depositAmount !== undefined) patch.depositAmount = override.depositAmount = money(input.depositAmount, "Deposit / replacement value");
    if (input.active !== undefined) patch.active = override.active = input.active;
    if (!Object.keys(patch).length) return { ok: true, changed: false };
    override.updatedAt = Date.now();
    await ctx.db.patch(listingId, { ...patch, adminOverride: override as any });
    await bumpCatalogRevision(ctx);
    return { ok: true, changed: true };
  },
});

export const updateUnit = mutation({
  args: {
    token: v.string(),
    unitId: v.id("inventory_units"),
    name: v.optional(v.string()),
    category: v.optional(v.string()),
    notes: v.optional(v.string()),
    quantityOwned: v.optional(v.number()),
    replacementCost: v.optional(v.number()),
    active: v.optional(v.boolean()),
  },
  handler: async (ctx, { token, unitId, ...input }) => {
    await assertAdmin(ctx, token, "catalogAdmin.updateUnit");
    const unit = await ctx.db.get(unitId);
    if (!unit) throw new Error("Inventory item not found.");
    const override: Record<string, unknown> = { ...(unit.adminOverride ?? {}) };
    const patch: Record<string, unknown> = {};
    if (input.name !== undefined) patch.name = override.name = text(input.name, "Name", 200, true);
    if (input.category !== undefined) patch.category = override.category = text(input.category, "Category", 80);
    if (input.notes !== undefined) patch.notes = text(input.notes, "Notes", 2000);
    if (input.quantityOwned !== undefined) {
      if (!Number.isSafeInteger(input.quantityOwned) || input.quantityOwned < 0 || input.quantityOwned > 10000) throw new Error("Quantity must be a whole number from 0 to 10,000.");
      patch.quantityOwned = override.quantityOwned = input.quantityOwned;
    }
    if (input.replacementCost !== undefined) patch.replacementCost = override.replacementCost = money(input.replacementCost, "Replacement value");
    if (input.active !== undefined) patch.active = override.active = input.active;
    if (!Object.keys(patch).length) return { ok: true, changed: false };
    override.updatedAt = Date.now();
    await ctx.db.patch(unitId, { ...patch, adminOverride: override as any });
    await bumpCatalogRevision(ctx);
    return { ok: true, changed: true };
  },
});
