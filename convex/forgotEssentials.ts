import { internalQuery, mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { accountForToken } from "./lib/rentalChat";
import { assertRentalInventory } from "./lib/rentalInventory";

const ACCESSORY_HINT = /battery|cfexpress|sd card|sdxc|nd filter|variable nd|lav|microphone|monitor|v-mount|np-f/i;
const ACCESSORY_TYPES = new Set(["accessory", "nd-filter", "audio", "monitor", "battery", "media"]);

export function filterEssentials<T extends { listingId?: string; _id?: string }>(candidates: T[], bookedListingIds: string[]) {
  const booked = new Set(bookedListingIds.map(String));
  return candidates.filter((item) => !booked.has(String(item.listingId ?? item._id ?? "")));
}

export function incrementalAddonPrice(dailyRate: number, days: number, qty: number) {
  const rate = Number(dailyRate);
  const d = Math.max(1, Math.round(Number(days) || 1));
  const q = Math.max(1, Math.round(Number(qty) || 1));
  if (!Number.isFinite(rate) || rate < 0) return 0;
  return Math.round(rate * d * q * 100) / 100;
}

export function essentialsEmailLinks(bookingId: string, appUrl = "https://dbcinemarentals.com") {
  return appUrl + "/account?rental=" + encodeURIComponent(bookingId) + "&addons=1&tab=bookings";
}

function rentalDays(start: number, end: number) {
  return Math.max(1, Math.round((end - start) / 86400000) + 1);
}

async function authorizeBooking(ctx: any, booking: any, token?: string, checkoutSessionId?: string) {
  if (!booking) return false;
  if (checkoutSessionId && booking.stripeCheckoutSessionId === checkoutSessionId) return true;
  if (!token) return false;
  const account = await accountForToken(ctx, token);
  if (!account) return false;
  if (booking.accountId && booking.accountId === account._id) return true;
  return !!booking.guestEmail && String(booking.guestEmail).trim().toLowerCase() === String(account.email).trim().toLowerCase();
}

function bookingWindow(booking: any) {
  const lines = booking.lineItems ?? [];
  const starts = lines.map((line: any) => line.start).filter((n: any) => Number.isFinite(n));
  const ends = lines.map((line: any) => line.end).filter((n: any) => Number.isFinite(n));
  if (!starts.length || !ends.length) return null;
  return { start: Math.min(...starts), end: Math.max(...ends) };
}

async function availableEssentials(ctx: any, booking: any) {
  const window = bookingWindow(booking);
  if (!window) return [];
  const booked = (booking.lineItems ?? []).map((line: any) => String(line.listingId ?? ""));
  const listings = await ctx.db.query("listings").withIndex("by_active", (q: any) => q.eq("active", true)).take(400);
  const candidates = listings.filter((listing: any) => {
    if (listing.suppressed || listing.marketingOnly) return false;
    const type = String(listing.itemType ?? listing.category ?? "");
    return ACCESSORY_TYPES.has(type) || ACCESSORY_HINT.test(String(listing.title ?? ""));
  });
  const open: any[] = filterEssentials(candidates.map((listing: any) => ({ ...listing, listingId: String(listing._id) })), booked);
  const days = rentalDays(window.start, window.end);
  const offers: any[] = [];
  for (const listing of open) {
    if (offers.length >= 6) break;
    const dailyRate = Number(listing.pricing?.daily);
    if (!Number.isFinite(dailyRate) || dailyRate <= 0) continue;
    try {
      await assertRentalInventory(ctx, [{ listingId: listing._id, qty: 1, start: window.start, end: window.end }]);
    } catch {
      continue;
    }
    offers.push({
      listingId: listing._id,
      slug: listing.slug,
      title: listing.title,
      dailyRate,
      days,
      price: incrementalAddonPrice(dailyRate, days, 1),
    });
  }
  return offers;
}

export const forBooking = query({
  args: {
    bookingId: v.id("bookings"),
    token: v.optional(v.string()),
    checkoutSessionId: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const booking: any = await ctx.db.get(a.bookingId);
    if (!(await authorizeBooking(ctx, booking, a.token, a.checkoutSessionId))) return { authorized: false as const, offers: [] };
    return { authorized: true as const, offers: await availableEssentials(ctx, booking), addonsUrl: essentialsEmailLinks(String(a.bookingId)) };
  },
});

export const offersForBookingInternal = internalQuery({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, a) => {
    const booking: any = await ctx.db.get(a.bookingId);
    if (!booking) return [];
    const offers = await availableEssentials(ctx, booking);
    return offers.slice(0, 4).map((offer: any) => ({ title: offer.title, price: offer.price }));
  },
});

export const requestAddOn = mutation({
  args: {
    bookingId: v.id("bookings"),
    listingId: v.id("listings"),
    token: v.optional(v.string()),
    checkoutSessionId: v.optional(v.string()),
  },
  handler: async (ctx, a) => {
    const booking: any = await ctx.db.get(a.bookingId);
    if (!(await authorizeBooking(ctx, booking, a.token, a.checkoutSessionId))) throw new Error("You cannot add items to this booking.");
    if (!["confirmed", "active", "pending_payment"].includes(booking.status)) throw new Error("This booking can no longer accept add-ons.");
    const offers = await availableEssentials(ctx, booking);
    const offer = offers.find((item) => String(item.listingId) === String(a.listingId));
    if (!offer) throw new Error("That accessory is not available for these dates.");
    const accountId = booking.accountId;
    if (accountId) {
      await ctx.db.insert("messages", {
        accountId,
        bookingId: a.bookingId,
        sender: "renter",
        text: "Please add " + offer.title + " to this booking for the same shoot dates. Quoted add-on: £" + offer.price.toFixed(2) + ".",
        meta: { kind: "forgot_essentials_request", bookingId: a.bookingId, listingId: a.listingId, price: offer.price },
        at: Date.now(),
        readByOwner: false,
      });
    }
    return {
      status: "requested" as const,
      price: offer.price,
      title: offer.title,
      payment: "team_confirms" as const,
    };
  },
});
