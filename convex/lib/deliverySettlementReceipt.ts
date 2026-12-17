import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export async function confirmedDeliverySettlementReceipt(ctx: Pick<QueryCtx, "db">, quote: Doc<"rental_delivery_quotes">) {
  if (quote.status !== "paid") return null;
  const receipts = await ctx.db.query("rental_delivery_receipts").withIndex("by_quote", q => q.eq("quoteId", quote._id)).take(2);
  const receipt = receipts[0];
  const cardPaid = quote.cardPaidPence ?? quote.cardDuePence ?? quote.amountPence;
  const creditApplied = quote.creditAppliedPence ?? 0;
  return receipts.length === 1 && Number.isSafeInteger(receipt.issuedAt) && receipt.issuedAt > 0 &&
    [receipt.amountPence, cardPaid, creditApplied].every(value => Number.isSafeInteger(value) && value >= 0) &&
    receipt.bookingId === quote.bookingId && receipt.accountId === quote.accountId &&
    receipt.deliveryLegs === quote.deliveryLegs && receipt.amountPence === quote.amountPence &&
    receipt.cardPaidPence === cardPaid && receipt.creditAppliedPence === creditApplied &&
    (quote.cardDuePence === undefined || quote.cardDuePence === cardPaid) &&
    cardPaid + creditApplied === quote.amountPence &&
    (cardPaid === 0 ? !quote.paymentIntentId :
      /^cs_[A-Za-z0-9_]+$/.test(quote.checkoutSessionId ?? "") && /^pi_[A-Za-z0-9_]+$/.test(quote.paymentIntentId ?? "")) ? receipt : null;
}
