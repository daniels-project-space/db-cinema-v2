import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { queueOwnerNotification } from "./lib/adminPush";

export const audit = internalMutation({
  args: { cursor: v.optional(v.string()), status: v.optional(v.union(v.literal("confirmed"), v.literal("active"))) },
  handler: async (ctx, { cursor, status = "confirmed" }) => {
    const page = await ctx.db.query("reservations").withIndex("by_source_status", q => q.eq("source", "site").eq("status", status))
      .paginate({ numItems: 50, cursor: cursor ?? null });
    let flagged = 0;
    for (const reservation of page.page) {
      if (!["confirmed", "active"].includes(reservation.status) || !reservation.bookingId || !reservation.externalRef?.startsWith("addition:")) continue;
      const id = ctx.db.normalizeId("rental_additions", reservation.externalRef.slice("addition:".length));
      const addition = id ? await ctx.db.get(id) : null;
      if (!addition || addition.status !== "applied" || addition.bookingId !== reservation.bookingId) continue;
      const booking = await ctx.db.get(reservation.bookingId);
      if (!booking || !["confirmed", "active"].includes(booking.status)) continue;
      await queueOwnerNotification(ctx, {
        eventKey: `addition-stock-marker:${addition._id}`,
        kind: "checkout_failure",
        bookingId: booking._id,
        title: "Rental stock needs checking",
        body: "An earlier equipment addition has a stock reference that may prevent changes to this rental. Open the rental and check its stock history; no stock was changed.",
      });
      flagged++;
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, (internal as any).additionStockAudit.audit, { status, cursor: page.continueCursor });
    else if (status === "confirmed") await ctx.scheduler.runAfter(0, (internal as any).additionStockAudit.audit, { status: "active" });
    return { checked: page.page.length, flagged };
  },
});
