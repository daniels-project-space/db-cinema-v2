import { v } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { mutation, query } from "./_generated/server";
import { assertAdminScopeSession } from "./adminAccountSessionV2";
import { clearlyPrimaryEquipment } from "./lib/checkoutAccessoryReview";

/** Review physical inventory, never a listing title. Requires a scoped admin session. */
export const list = query({
  args: { token: v.string(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { token, paginationOpts }) => {
    await assertAdminScopeSession(ctx, token, "settings:write");
    if (!Number.isSafeInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > 100) throw Error("Choose a page of up to 100 units.");
    const result = await ctx.db.query("inventory_units").paginate(paginationOpts);
    return { ...result, page: result.page.map(unit => ({ _id: unit._id, sku: unit.sku, name: unit.name,
      rmv2ItemId: unit.rmv2ItemId, active: unit.active, review: unit.checkoutAccessoryReview })) };
  },
});

export const review = mutation({
  args: { token: v.string(), unitId: v.id("inventory_units"), expectedSku: v.string(), expectedName: v.string(),
    expectedRmv2ItemId: v.optional(v.string()), kind: v.union(v.literal("accessory"), v.literal("not_accessory")), reason: v.string() },
  handler: async (ctx, args) => {
    await assertAdminScopeSession(ctx, args.token, "settings:write");
    const identity = await ctx.auth.getUserIdentity();
    if (!identity || typeof identity.tokenIdentifier !== "string" || !identity.tokenIdentifier || identity.tokenIdentifier.length > 512) throw Error("unauthorized");
    const reason = args.reason.trim();
    if (!reason || reason.length > 300) throw Error("Add a short reason for the review.");
    const unit = await ctx.db.get(args.unitId);
    if (!unit || !unit.active || unit.sku !== args.expectedSku || unit.name !== args.expectedName ||
        (unit.rmv2ItemId ?? null) !== (args.expectedRmv2ItemId ?? null)) throw Error("The inventory unit changed; review it again.");
    if (args.kind === "accessory" && clearlyPrimaryEquipment(unit.name)) throw Error("This unit appears to be primary equipment and cannot receive the accessory offer.");
    const entry = { kind: args.kind, sku: unit.sku, name: unit.name,
      ...(unit.rmv2ItemId === undefined ? {} : { rmv2ItemId: unit.rmv2ItemId }),
      reviewedAt: Date.now(), reviewedBy: identity.tokenIdentifier, reason };
    await ctx.db.patch(unit._id, { checkoutAccessoryReview: entry });
    await ctx.db.insert("checkout_accessory_unit_reviews", { unitId: unit._id, ...entry });
    return { reviewed: true as const, kind: entry.kind };
  },
});
