import { internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { queueOwnerNotification } from "./lib/adminPush";

/** Owner alert when the post-payment security card hold cannot be placed. One per booking. */
export const record = internalMutation({
  args: { bookingId: v.string(), reason: v.string() },
  handler: async (ctx, { bookingId, reason }) => {
    const id = ctx.db.normalizeId("bookings", bookingId);
    const booking = id ? await ctx.db.get(id) : null;
    if (!id || !booking) return null;
    const why = reason.replace(/[^a-z0-9_ -]/gi, "").slice(0, 60) || "unknown";
    return await queueOwnerNotification(ctx, {
      eventKey: `deposit-hold-failed:${id}`, kind: "checkout_failure", bookingId: id,
      ...(booking.accountId ? { accountId: booking.accountId } : {}),
      title: "Security card hold failed",
      body: `The rental is paid but its security card hold could not be placed (${why}). Ask the renter for another card or take the deposit at pickup.`,
    });
  },
});
