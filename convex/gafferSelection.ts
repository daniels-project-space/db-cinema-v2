import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { ConvexError, v } from "convex/values";
import { accountForToken, ownedBooking, rentalThread } from "./lib/rentalChat";
import { calculateRentalPrice } from "./lib/rentalPrice";
import { bump } from "./rateLimit";
import { gafferSelectionQuantityLimit, MAX_GAFFER_SELECTION_QUANTITY } from "../shared/gafferSelectionQuantity";

async function scope(ctx: any, token: string, bookingId?: any) {
  const account = await accountForToken(ctx, token, true);
  if (!account) throw Error("Sign in to select rental items.");
  if (bookingId) await ownedBooking(ctx, account, bookingId);
  const thread = await rentalThread(ctx, account._id, bookingId);
  if (!thread) throw Error("This conversation is not available.");
  return { account, thread };
}

export const read = query({
  args: { token: v.string(), bookingId: v.optional(v.id("bookings")) },
  handler: async (ctx, { token, bookingId }) => {
    const { thread } = await scope(ctx, token, bookingId);
    return thread.gafferSelection ?? { revision: 0, lines: [] };
  },
});

export const select = mutation({
  args: { token: v.string(), bookingId: v.optional(v.id("bookings")), messageId: v.id("messages"), listingId: v.id("listings"), qty: v.number(), expectedRevision: v.number(), replaceDates: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const { account, thread } = await scope(ctx, args.token, args.bookingId);
    if (!Number.isSafeInteger(args.qty) || args.qty < 0 || args.qty > MAX_GAFFER_SELECTION_QUANTITY) throw Error("Choose between zero and ten items.");
    const selection = thread.gafferSelection ?? { revision: 0, lines: [] };
    if (selection.revision !== args.expectedRevision) throw new ConvexError({ code: "KIT_CHANGED", message: "Your selection changed. Refresh and try again." });
    const existing = selection.lines.find((line: any) => String(line.listingId) === String(args.listingId));
    if (args.qty === 0 && existing && String(existing.messageId) === String(args.messageId)) {
      const next = { revision: selection.revision + 1, lines: selection.lines.filter((line: any) => String(line.listingId) !== String(args.listingId)) };
      await ctx.db.patch(thread._id, { gafferSelection: next });
      return next;
    }
    const message = await ctx.db.get(args.messageId);
    if (!message || message.sender !== "bot" || String(message.accountId) !== String(account._id) || String(message.bookingId ?? "") !== String(args.bookingId ?? "")) throw Error("This suggestion is not available in this conversation.");
    const candidates = Array.isArray(message.meta?.catalogueItems) ? message.meta.catalogueItems.filter((item: any) => String(item.listingId) === String(args.listingId)) : [];
    const item = candidates.length === 1 ? candidates[0] : null;
    if (!item || !Number.isSafeInteger(item.start) || !Number.isSafeInteger(item.end) || item.end < item.start || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.pickupTime ?? "") || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(item.returnTime ?? "")) throw new ConvexError({ code: "KIT_DATES_REQUIRED", message: "Choose dates and times before selecting this item." });
    if (existing && String(existing.messageId) !== String(args.messageId) && (!args.replaceDates || args.qty !== existing.qty || args.qty === 0)) throw Error("Confirm the date change for this item first.");
    const reducesSameSelection = existing && String(existing.messageId) === String(args.messageId) && args.qty < existing.qty;
    if (!reducesSameSelection && args.qty > gafferSelectionQuantityLimit(item)) {
      throw new ConvexError({ code: "KIT_SUGGESTION_LIMIT", message: "This suggestion does not show enough stock for that quantity." });
    }
    const lines = selection.lines.filter((line: any) => String(line.listingId) !== String(args.listingId));
    if (args.qty) lines.push({ listingId: args.listingId, messageId: args.messageId, qty: args.qty, start: item.start, end: item.end, pickupTime: item.pickupTime, returnTime: item.returnTime });
    if (lines.length > 12) throw new ConvexError({ code: "KIT_LISTING_LIMIT", message: "Choose at most twelve listings." });
    const next = { revision: selection.revision + 1, lines };
    await ctx.db.patch(thread._id, { gafferSelection: next });
    return next;
  },
});

export const snapshot = internalQuery({
  args: { token: v.string(), bookingId: v.optional(v.id("bookings")), expectedRevision: v.number() },
  handler: async (ctx, { token, bookingId, expectedRevision }) => {
    const { account, thread } = await scope(ctx, token, bookingId);
    const selection = thread.gafferSelection ?? { revision: 0, lines: [] };
    if (selection.revision !== expectedRevision || !selection.lines.length) throw new ConvexError({ code: "KIT_CHANGED", message: "Your selection changed. Refresh and try again." });
    if (typeof account.email !== "string" || !account.email.trim()) throw new ConvexError({ code: "KIT_EMAIL_REQUIRED", message: "Your account needs an email before a quote." });
    return { accountId: account._id, email: account.email, selection };
  },
});

export const createCart = internalMutation({
  args: { token: v.string(), bookingId: v.optional(v.id("bookings")), expectedRevision: v.number(), expectedAccountId: v.id("accounts"), expectedEmail: v.string(), shareKey: v.string() },
  handler: async (ctx, { token, bookingId, expectedRevision, expectedAccountId, expectedEmail, shareKey }) => {
    if (!/^[A-Za-z0-9_-]{43}$/.test(shareKey)) throw Error("Could not create a secure kit link.");
    const { account, thread } = await scope(ctx, token, bookingId);
    if (String(account._id) !== String(expectedAccountId) || account.email !== expectedEmail) throw Error("Your account changed. Refresh and try again.");
    const selection = thread.gafferSelection;
    if (!selection || selection.revision !== expectedRevision || !selection.lines.length) throw new ConvexError({ code: "KIT_CHANGED", message: "Your selection changed. Refresh and try again." });
    if (selection.lines.reduce((sum: number, line: any) => sum + line.qty, 0) > 100) throw Error("Choose at most 100 items.");
    if (await ctx.db.query("checkout_carts").withIndex("by_share", q => q.eq("shareKey", shareKey)).unique()) throw Error("Could not create a secure kit link.");
    if (!(await bump(ctx, `gaffer-selection-cart:${account._id}`, 30, 3600000)).allowed) throw new ConvexError({ code: "KIT_CHECK_LIMIT", message: "Too many kit checks. Please try again later." });
    const now = Date.now();
    await ctx.db.insert("checkout_carts", { shareKey, accountId: account._id, email: account.email, lines: selection.lines.map(({ messageId: _messageId, ...line }: any) => line), createdAt: now, expiresAt: now + 7 * 86400000 });
  },
});

export const beginQuote = internalMutation({
  args: { token: v.string(), bookingId: v.optional(v.id("bookings")) },
  handler: async (ctx, { token, bookingId }) => {
    const { account } = await scope(ctx, token, bookingId);
    if (!(await bump(ctx, `gaffer-selection-quote:${account._id}`, 60, 3600000)).allowed) throw new ConvexError({ code: "KIT_CHECK_LIMIT", message: "Too many kit checks. Please try again later." });
  },
});

export const quote = action({
  args: { token: v.string(), bookingId: v.optional(v.id("bookings")), expectedRevision: v.number() },
  handler: async (ctx, args): Promise<{ subtotal: number; discount: number; sameDayFee: number; security: number; securityPolicyVersion: string; holdAmount: number; savedCardLimit: number; total: number; cartPath: string }> => {
    const snapshotArgs = { token: args.token, ...(args.bookingId ? { bookingId: args.bookingId } : {}), expectedRevision: args.expectedRevision };
    await ctx.runMutation((internal as any).gafferSelection.beginQuote, { token: args.token, ...(args.bookingId ? { bookingId: args.bookingId } : {}) });
    const original: any = await ctx.runQuery((internal as any).gafferSelection.snapshot, snapshotArgs);
    const selected = original.selection.lines;
    const stockLines = selected.map((line: any) => ({ listingId: line.listingId, qty: line.qty, start: line.start, end: line.end, pickupTime: line.pickupTime, returnTime: line.returnTime }));
    try {
      await ctx.runAction(api.sync.refreshCartStock, { items: stockLines });
    } catch {
      throw new ConvexError({ code: "KIT_UNAVAILABLE", message: "The selected kit needs a fresh availability check. It has not been reserved." });
    }
    const checkStock = async () => {
      const stock: any = await ctx.runQuery(api.availability.forCart, { items: stockLines });
      if (!stock || stockLines.some((line: any) => stock[String(line.listingId)]?.ok !== true)) throw new ConvexError({ code: "KIT_UNAVAILABLE", message: "The selected kit needs a fresh availability check. It has not been reserved." });
    };
    await checkStock();
    const items = selected.flatMap((line: any) => Array.from({ length: line.qty }, () => ({ listingId: line.listingId, title: "Selected item", qty: 1, start: line.start, end: line.end, pickupTime: line.pickupTime, returnTime: line.returnTime, total: 0, deposit: 0 })));
    const price = await calculateRentalPrice(ctx, { items, token: args.token, customer: { email: original.email }, fulfilment: "pickup" });
    await checkStock();
    const current: any = await ctx.runQuery((internal as any).gafferSelection.snapshot, snapshotArgs);
    if (String(current.accountId) !== String(original.accountId) || JSON.stringify(current.selection) !== JSON.stringify(original.selection)) throw new ConvexError({ code: "KIT_CHANGED", message: "Your selection changed. Refresh and try again." });
    const bytes = crypto.getRandomValues(new Uint8Array(32));
    const shareKey = btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    await ctx.runMutation((internal as any).gafferSelection.createCart, { ...snapshotArgs, expectedAccountId: original.accountId, expectedEmail: original.email, shareKey });
    return { subtotal: price.subtotal, discount: price.totalReduction, sameDayFee: price.sameDayFee, security: price.depositAmount, securityPolicyVersion: price.securityPolicyVersion, holdAmount: price.depositHoldAmount, savedCardLimit: price.savedCardLimit, total: price.totalDue, cartPath: `/cart/quote/${shareKey}` };
  },
});
