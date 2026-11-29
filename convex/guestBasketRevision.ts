import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

const LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

async function capabilityHash(capability: string) {
  if (!/^[a-f0-9]{64}$/.test(capability)) throw Error("Invalid basket capability.");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`dbc-guest-basket-v1:${capability}`));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function current(ctx: any, hash: string) {
  const rows = await ctx.db.query("guest_basket_revisions").withIndex("by_capability", (index: any) => index.eq("capabilityHash", hash)).take(2);
  if (rows.length > 1) throw Error("Basket revision needs review.");
  const row = rows[0] ?? null;
  if (row && (!Number.isSafeInteger(row.revision) || row.revision < 1 || !/^[a-f0-9]{64}$/.test(row.fingerprint) || !Number.isSafeInteger(row.expiresAt))) throw Error("Basket revision needs review.");
  return row;
}

export const read = internalQuery({
  args: { capability: v.string() },
  handler: async (ctx, { capability }) => {
    const row = await current(ctx, await capabilityHash(capability));
    return row && row.expiresAt > Date.now() ? { revision: row.revision, fingerprint: row.fingerprint } : null;
  },
});

export const commit = internalMutation({
  args: { capability: v.string(), expectedRevision: v.number(), fingerprint: v.string(), requestId: v.string() },
  handler: async (ctx, args) => {
    const hash = await capabilityHash(args.capability);
    if (!Number.isSafeInteger(args.expectedRevision) || args.expectedRevision < 0 || args.expectedRevision >= Number.MAX_SAFE_INTEGER || !/^[a-f0-9]{64}$/.test(args.fingerprint) || !/^[A-Za-z0-9_-]{16,100}$/.test(args.requestId)) throw Error("Invalid basket revision.");
    const row = await current(ctx, hash);
    if (row && row.expiresAt <= Date.now()) throw Error("Basket capability expired. Start a new basket session.");
    if (row?.lastRequestId === args.requestId) {
      if (row.lastExpectedRevision !== args.expectedRevision || row.fingerprint !== args.fingerprint) throw Error("Basket request does not match its previous attempt.");
      return { revision: row.revision, fingerprint: row.fingerprint };
    }
    if ((row?.revision ?? 0) !== args.expectedRevision) throw Error("Your basket changed in another session. Refresh and try again.");
    const now = Date.now();
    const next = { revision: args.expectedRevision + 1, fingerprint: args.fingerprint, lastRequestId: args.requestId, lastExpectedRevision: args.expectedRevision, updatedAt: now, expiresAt: now + LIFETIME_MS };
    if (row) await ctx.db.patch(row._id, next);
    else await ctx.db.insert("guest_basket_revisions", { capabilityHash: hash, ...next });
    return { revision: next.revision, fingerprint: next.fingerprint };
  },
});
