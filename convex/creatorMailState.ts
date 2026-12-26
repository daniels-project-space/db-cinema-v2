/**
 * DCW-45 Creators Program — queue state helpers for the creator mail
 * dispatcher. Kept out of creatorMail.ts because that file is "use node"
 * and Convex forbids queries/mutations in the node runtime.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";

export const pendingMail = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("creator_mail").withIndex("by_state", (q) => q.eq("state", "pending")).collect();
    return rows.filter((r) => r.attempts < 5).map((r) => r._id);
  },
});

export const claimMail = internalMutation({
  args: { id: v.id("creator_mail") },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (!row || row.state !== "pending") return null;
    await ctx.db.patch(id, { attempts: (row.attempts ?? 0) + 1 });
    return { id: row._id, to: row.to, kind: row.kind, payload: row.payload, dedupeKey: row.dedupeKey };
  },
});

export const finishMail = internalMutation({
  args: { id: v.id("creator_mail"), sent: v.boolean() },
  handler: async (ctx, { id, sent }) => {
    const row = await ctx.db.get(id);
    if (!row) return null;
    await ctx.db.patch(id, sent ? { state: "sent", sentAt: Date.now() } : { state: "failed" });
    return { ok: true };
  },
});
