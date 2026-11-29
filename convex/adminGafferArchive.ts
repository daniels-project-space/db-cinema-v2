import { internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession, assertCustomerReadSession } from "./adminAccountSessionV2";
import { rentalOwnedByAccount } from "./lib/rentalAccount";

export const selectedRentalArchive = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_VERIFICATION_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, args.token);
      await assertAdminScopeSession(ctx, args.token, "rentals:read");
      await assertAdminScopeSession(ctx, args.token, "verification:read");
    } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
    if (!await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    const archives = await ctx.db.query("verification_archives").withIndex("by_booking", q => q.eq("bookingId", args.bookingId)).order("desc").take(26);
    const selected = archives.slice(0, 25);
    return {
      source: "saved_selected_rental_archives",
      incomplete: archives.length > 25 || selected.some(archive => archive.accountId !== args.accountId),
      reusedVerificationSourceNotChecked: !!booking!.verificationReusedFrom,
      records: selected.filter(archive => archive.accountId === args.accountId).map(archive => ({
        source: archive.source ?? null,
        status: ["pending", "complete", "attention", "deleted"].includes(archive.status) ? archive.status : "unknown",
        createdAt: archive.createdAt, completedAt: archive.completedAt ?? null, readVerifiedAt: archive.readVerifiedAt ?? null,
      })),
    };
  },
});
