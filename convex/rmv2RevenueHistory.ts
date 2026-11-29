import { query } from "./_generated/server";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { bookingRentalRevenueBreakdown } from "./lib/rentalRevenue";

function authorized(token: string) {
  const secret = process.env.RMV2_REVENUE_READ_SECRET;
  if (!secret || secret.length < 32 || secret.length > 4096 || token.length > 4096) return false;
  const supplied = new TextEncoder().encode(token), expected = new TextEncoder().encode(secret);
  let difference = supplied.length ^ expected.length;
  for (let index = 0; index < Math.max(supplied.length, expected.length); index++)
    difference |= (supplied[index] ?? 0) ^ (expected[index] ?? 0);
  return difference === 0;
}

export const historyPage = query({
  args: { token: v.string(), paginationOpts: paginationOptsValidator, createdThrough: v.optional(v.number()) },
  handler: async (ctx, { token, paginationOpts, createdThrough }) => {
    if (!authorized(token)) throw Error("unauthorized");
    if (!Number.isSafeInteger(paginationOpts.numItems) || paginationOpts.numItems < 1 || paginationOpts.numItems > 10)
      throw Error("Revenue history pages are limited to 10 bookings");
    if (paginationOpts.cursor !== null && createdThrough === undefined) throw Error("A creation watermark is required when continuing");
    const watermark = createdThrough ?? Date.now();
    if (!Number.isSafeInteger(watermark) || watermark <= 0 || watermark > Date.now()) throw Error("Invalid creation watermark");
    const page = await ctx.db.query("bookings").withIndex("by_creation_time", q => q.lte("_creationTime", watermark)).order("asc").paginate(paginationOpts);
    const rows = [];
    for (const booking of page.page) {
      let candidate;
      try { candidate = await bookingRentalRevenueBreakdown(ctx, booking); }
      catch { candidate = { complete: false as const }; }
      rows.push({
        bookingId: String(booking._id),
        revision: 0,
        observedRevision: Number.isSafeInteger(booking.rmv2Revision) && (booking.rmv2Revision ?? 0) > 0 ? booking.rmv2Revision : 0,
        candidateFact: candidate.complete
          ? { version: 1 as const, currency: "GBP" as const, complete: true as const, cashPence: candidate.cashPence, creditPence: candidate.creditPence }
          : { version: 1 as const, currency: "GBP" as const, complete: false as const },
      });
    }
    return { rows, createdThrough: watermark, continueCursor: page.continueCursor, isDone: page.isDone,
      canonicalCoverageEstablished: false as const };
  },
});
