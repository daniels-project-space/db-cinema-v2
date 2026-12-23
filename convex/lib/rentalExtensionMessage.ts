import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { listingRentalImages } from "./catalogImages";

export async function confirmedRentalExtensionMessage(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings"> | null, message: Doc<"messages">, _handoverReady = false) {
  if (message.sender !== "system" || message.meta?.kind !== "extension_confirmed" || !booking || message.bookingId !== booking._id ||
      typeof message.meta.requestId !== "string" || !Number.isSafeInteger(message.meta.settledAt)) return null;
  const requestId = ctx.db.normalizeId("booking_change_requests", message.meta.requestId);
  const request = requestId ? await ctx.db.get(requestId) : null;
  if (!request || request.type !== "extend" || request.bookingId !== booking._id || request.accountId !== message.accountId ||
      request.status !== "applied" || request.settledAt !== message.meta.settledAt || !request.quoteItems?.length ||
      !request.approvedReturnTime || !/^([01]\d|2[0-3]):[0-5]\d$/.test(request.approvedReturnTime)) return null;
  const cardPaidPence = request.cardPaidPence ?? 0;
  const creditAppliedPence = request.creditAppliedPence ?? 0;
  if (!Number.isSafeInteger(cardPaidPence) || cardPaidPence < 0 || !Number.isSafeInteger(creditAppliedPence) || creditAppliedPence < 0 ||
      cardPaidPence + creditAppliedPence !== Math.round((request.priceDelta ?? -1) * 100)) return null;
  if (request.quoteItems.some(item => !Number.isFinite(new Date(item.end).getTime()) || !Number.isSafeInteger(item.qty) || item.qty < 1)) return null;
  const items = await Promise.all(request.quoteItems.slice(0, 6).map(async item => ({
    title: item.title, qty: item.qty, end: item.end, imageSources: listingRentalImages(await ctx.db.get(item.listingId)).slice(0, 3),
  })));
  return { items, count: request.quoteItems.length, returnTime: request.approvedReturnTime, cardPaidPence, creditAppliedPence };
}
