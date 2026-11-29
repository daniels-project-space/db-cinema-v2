import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { accountForToken } from "./lib/rentalChat";

async function owner(ctx: any, token: string) {
  if (typeof token !== "string" || token.length < 1 || token.length > 512) throw Error("Account session unavailable.");
  const account = await accountForToken(ctx, token, true);
  if (!account) throw Error("Account session unavailable.");
  return account;
}

async function current(ctx: any, accountId: any) {
  const rows = await ctx.db.query("account_basket_revisions").withIndex("by_account", (q: any) => q.eq("accountId", accountId)).take(2);
  if (rows.length > 1) throw Error("Basket revision needs review.");
  const row = rows[0] ?? null;
  if (row && (!Number.isSafeInteger(row.revision) || row.revision < 1 || !/^[a-f0-9]{64}$/.test(row.fingerprint))) throw Error("Basket revision needs review.");
  return row;
}

export const read = query({
  args: { token: v.string() },
  handler: async (ctx, { token }) => {
    const account = await owner(ctx, token);
    const row = await current(ctx, account._id);
    return row ? { revision: row.revision, fingerprint: row.fingerprint } : null;
  },
});

export const commit = mutation({
  args: { token: v.string(), expectedRevision: v.number(), fingerprint: v.string(), requestId: v.string() },
  handler: async (ctx, args) => {
    const account = await owner(ctx, args.token);
    if (!Number.isSafeInteger(args.expectedRevision) || args.expectedRevision < 0 || args.expectedRevision >= Number.MAX_SAFE_INTEGER || !/^[a-f0-9]{64}$/.test(args.fingerprint) || !/^[A-Za-z0-9_-]{16,100}$/.test(args.requestId))
      throw Error("Invalid basket revision.");
    const row = await current(ctx, account._id);
    if (row?.lastRequestId === args.requestId) {
      if (row.lastExpectedRevision !== args.expectedRevision || row.fingerprint !== args.fingerprint) throw Error("Basket request does not match its previous attempt.");
      return { revision: row.revision, fingerprint: row.fingerprint };
    }
    if ((row?.revision ?? 0) !== args.expectedRevision) throw Error("Your basket changed in another session. Refresh and try again.");
    const next = { revision: args.expectedRevision + 1, fingerprint: args.fingerprint, lastRequestId: args.requestId, lastExpectedRevision: args.expectedRevision, updatedAt: Date.now() };
    if (row) await ctx.db.patch(row._id, next);
    else await ctx.db.insert("account_basket_revisions", { accountId: account._id, ...next });
    return { revision: next.revision, fingerprint: next.fingerprint };
  },
});
