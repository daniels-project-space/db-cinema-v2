import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { requireAccount } from "./lib/kitPlanning";

const itemValidator = v.object({
  slug: v.optional(v.string()),
  itemId: v.optional(v.id("listings")),
  quantity: v.number(),
});

function newShareToken() {
  return Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function ownKit(ctx: any, token: string, kitId: any) {
  const account = await requireAccount(ctx, token);
  const kit = await ctx.db.get(kitId);
  if (!kit || kit.userId !== account._id) throw new Error("Shoot kit not found.");
  return { account, kit };
}

export const save = mutation({
  args: { token: v.string(), name: v.string(), items: v.array(itemValidator) },
  handler: async (ctx, a) => {
    const account = await requireAccount(ctx, a.token);
    const name = a.name.trim().slice(0, 80) || "My shoot kit";
    const items = a.items
      .filter((item) => item.quantity > 0 && (item.slug || item.itemId))
      .map((item) => ({ ...item, quantity: Math.min(20, Math.max(1, Math.round(item.quantity))) }));
    if (!items.length) throw new Error("Add gear before saving a shoot kit.");
    const now = Date.now();
    const id = await ctx.db.insert("savedShootKits", {
      userId: account._id,
      name,
      items,
      shareToken: newShareToken(),
      createdAt: now,
      updatedAt: now,
    });
    const kit = await ctx.db.get(id);
    return { id, shareToken: kit?.shareToken ?? "" };
  },
});

export const rename = mutation({
  args: { token: v.string(), kitId: v.id("savedShootKits"), name: v.string() },
  handler: async (ctx, a) => {
    await ownKit(ctx, a.token, a.kitId);
    const name = a.name.trim().slice(0, 80);
    if (!name) throw new Error("Enter a kit name.");
    await ctx.db.patch(a.kitId, { name, updatedAt: Date.now() });
    return { ok: true };
  },
});

export const remove = mutation({
  args: { token: v.string(), kitId: v.id("savedShootKits") },
  handler: async (ctx, a) => {
    await ownKit(ctx, a.token, a.kitId);
    await ctx.db.delete(a.kitId);
    return { ok: true };
  },
});

export const mine = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account = await requireAccount(ctx, token);
    const kits = await ctx.db.query("savedShootKits").withIndex("by_user", (q) => q.eq("userId", account._id)).order("desc").take(100);
    return kits.map((kit) => ({
      id: kit._id,
      name: kit.name,
      items: kit.items,
      shareToken: kit.shareToken,
      updatedAt: kit.updatedAt,
    }));
  },
});

export const byShareToken = query({
  args: { shareToken: v.string() },
  handler: async (ctx, { shareToken }) => {
    const token = shareToken.trim();
    if (!token || token.length > 80) return null;
    const kit = await ctx.db.query("savedShootKits").withIndex("by_share", (q) => q.eq("shareToken", token)).first();
    if (!kit) return null;
    const items = [];
    for (const item of kit.items) {
      let listing: any = item.itemId ? await ctx.db.get(item.itemId) : null;
      if (!listing && item.slug) listing = await ctx.db.query("listings").withIndex("by_slug", (q: any) => q.eq("slug", item.slug)).first();
      items.push({
        slug: listing?.slug ?? item.slug ?? "",
        itemId: listing?._id ?? item.itemId ?? null,
        title: listing?.title ?? "Unavailable item",
        quantity: item.quantity,
        dailyRate: listing?.pricing?.daily ?? null,
        listingId: listing?._id ?? null,
      });
    }
    return { name: kit.name, items, shareToken: kit.shareToken };
  },
});
