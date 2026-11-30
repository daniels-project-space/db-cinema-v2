import { internalQuery } from "./_generated/server";
import { v } from "convex/values";
import { checkAdminToken } from "./adminAuth";
import { adminSessionMigrationReady, assertAdminScopeSession, assertCustomerReadSession } from "./adminAccountSessionV2";
import { rentalOwnedByAccount, rentalsForAccount } from "./lib/rentalAccount";

function historicalTimestamp(value: unknown, now: number) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value <= now ? value : null;
}

export const accountRentalHistory = internalQuery({
  args: { token: v.string(), accountId: v.id("accounts"), bookingId: v.id("bookings") },
  handler: async (ctx, args) => {
    if (process.env.ADMIN_SESSION_CUSTOMER_READ_V2 === "enabled" || process.env.ADMIN_SESSION_RENTAL_CASES_V2 === "enabled") {
      if (!adminSessionMigrationReady()) throw Error("Admin session migration is not ready.");
      await assertCustomerReadSession(ctx, args.token);
      await assertAdminScopeSession(ctx, args.token, "rentals:read");
    } else if (!checkAdminToken(args.token)) throw Error("unauthorized");
    const [account, booking] = await Promise.all([ctx.db.get(args.accountId), ctx.db.get(args.bookingId)]);
    if (!await rentalOwnedByAccount(ctx, booking, account)) throw Error("Conversation unavailable.");
    const rentals = await rentalsForAccount(ctx, account, 11);
    const now = Date.now();
    return {
      source: "account_owned_saved_rentals",
      incomplete: rentals.length > 10,
      legacyRentalsMayBeOmitted: true,
      records: rentals.slice(0, 10).map((rental: any) => ({
        selected: rental._id === args.bookingId,
        reference: `DBC-${String(rental._id).slice(-8).toUpperCase()}`,
        status: ["pending_payment", "pending_verification", "confirmed", "active", "returned", "cancelled"].includes(rental.status) ? rental.status : "unknown",
        createdAt: rental._creationTime,
        recordedPickupAt: historicalTimestamp(rental.pickedUpAt, now),
        recordedReturnAt: historicalTimestamp(rental.actualReturnedAt, now),
        items: (Array.isArray(rental.lineItems) ? rental.lineItems : []).slice(0, 10).map((item: any) => ({
          title: typeof item.title === "string" ? item.title.slice(0, 120) : "Unknown item",
          start: Number.isSafeInteger(item.start) ? item.start : null,
          end: Number.isSafeInteger(item.end) ? item.end : null,
          quantity: Number.isSafeInteger(item.qty) ? item.qty : null,
        })),
        itemsIncomplete: Array.isArray(rental.lineItems) && rental.lineItems.length > 10,
      })),
    };
  },
});
