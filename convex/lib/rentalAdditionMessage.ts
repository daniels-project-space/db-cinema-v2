import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { rentalAdditionInvoiceNumber } from "../../shared/rentalAdditionInvoice";
import { listingRentalImages } from "./catalogImages";

export async function confirmedRentalAdditionMessage(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings"> | null, message: Doc<"messages">) {
  if (message.sender !== "system" || message.meta?.kind !== "equipment_addition_applied" || !booking || message.bookingId !== booking._id ||
      typeof message.meta.additionId !== "string" || typeof message.meta.lineInstanceId !== "string") return null;
  const additionId = ctx.db.normalizeId("rental_additions", message.meta.additionId);
  const addition = additionId ? await ctx.db.get(additionId) : null;
  if (!addition || addition.bookingId !== booking._id || addition.status !== "applied" || addition.draftReplacement ||
      (addition.customerAccountId && addition.customerAccountId !== message.accountId)) return null;

  const line = booking.lineItems.find(item => item.lineInstanceId === message.meta.lineInstanceId);
  if (!line || line.listingId !== addition.listingId || !Number.isSafeInteger(addition.qty) || addition.qty < 1 ||
      !Number.isFinite(new Date(addition.start).getTime()) || !Number.isFinite(new Date(addition.end).getTime()) || addition.end < addition.start) return null;
  const invoice = addition.supplementalInvoice;
  if (!addition.complimentary && (!invoice || invoice.bookingId !== booking._id || invoice.additionId !== addition._id ||
      invoice.currency !== "GBP" || invoice.number !== rentalAdditionInvoiceNumber(String(addition._id)) ||
      ![invoice.cardPaidPence, invoice.accountCreditAppliedPence, invoice.securityChargePence].every(value => Number.isSafeInteger(value) && value >= 0) ||
      invoice.cardPaidPence + invoice.accountCreditAppliedPence !== invoice.totalDuePence)) return null;

  return {
    title: addition.title, qty: addition.qty, start: addition.start, end: addition.end,
    imageSources: listingRentalImages(await ctx.db.get(addition.listingId)).slice(0, 3),
    cardPaidPence: invoice?.cardPaidPence ?? 0, creditAppliedPence: invoice?.accountCreditAppliedPence ?? 0,
    securityChargePence: invoice?.securityChargePence ?? 0,
  };
}
