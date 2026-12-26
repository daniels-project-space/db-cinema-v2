import { internalMutation } from "./_generated/server";
import { v } from "convex/values";

/** A second delivery inside this window is treated as in flight (Stripe retries later). */
export const STRIPE_EVENT_LEASE_MS = 5 * 60_000;

/** Event-ID ledger in front of the Stripe webhook branches: a processed event is
 *  acknowledged without re-running side effects; a failed one may be retried. */
export const claim = internalMutation({
  args: { eventId: v.string(), type: v.string() },
  handler: async (ctx, { eventId, type }): Promise<"process" | "duplicate" | "in_flight"> => {
    const now = Date.now();
    const row = await ctx.db.query("stripe_webhook_events").withIndex("by_event", q => q.eq("eventId", eventId)).first();
    if (!row) {
      await ctx.db.insert("stripe_webhook_events", { eventId, type, status: "processing", attempts: 1, receivedAt: now, updatedAt: now });
      return "process";
    }
    if (row.status === "done") return "duplicate";
    if (row.status === "processing" && now - row.updatedAt < STRIPE_EVENT_LEASE_MS) return "in_flight";
    await ctx.db.patch(row._id, { status: "processing", attempts: row.attempts + 1, updatedAt: now });
    return "process";
  },
});

export const finish = internalMutation({
  args: { eventId: v.string(), ok: v.boolean() },
  handler: async (ctx, { eventId, ok }) => {
    const row = await ctx.db.query("stripe_webhook_events").withIndex("by_event", q => q.eq("eventId", eventId)).first();
    if (row) await ctx.db.patch(row._id, { status: ok ? "done" : "failed", updatedAt: Date.now() });
  },
});
