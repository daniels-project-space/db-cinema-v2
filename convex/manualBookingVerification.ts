import { v } from "convex/values";
import { mutation } from "./_generated/server";
import { adminSessionMigrationReady } from "./adminAccountSessionV2";
import { applyManualBookingVerification } from "./lib/manualBookingVerification";
import { MANUAL_BOOKING_VERIFICATION_READY } from "../shared/renterRentalActionGate";

export const decide = mutation({
  args: {
    token: v.string(), bookingId: v.id("bookings"), requestId: v.string(),
    decision: v.union(v.literal("approve"), v.literal("revoke")), reason: v.string(),
    expectedRevision: v.number(), expectedSessionId: v.string(),
    expectedEventId: v.union(v.string(), v.null()), expectedStatus: v.string(),
  },
  handler: async (ctx, args) => {
    if (!MANUAL_BOOKING_VERIFICATION_READY || !adminSessionMigrationReady())
      throw Error("Manual booking verification is not available yet.");
    return applyManualBookingVerification(ctx, args);
  },
});
