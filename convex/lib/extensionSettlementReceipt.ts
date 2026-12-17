import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { rentalExtensionInvoiceLineTitle, rentalExtensionInvoiceNumber } from "../../shared/rentalExtensionInvoice";

function validExtensionInvoiceSnapshot(request: Doc<"booking_change_requests">, bookingId: string) {
  const invoice = request.supplementalInvoice;
  if (!invoice || request.type !== "extend" || request.status !== "applied" || request.bookingId !== bookingId || invoice.bookingId !== bookingId ||
      invoice.extensionId !== String(request._id) || invoice.number !== rentalExtensionInvoiceNumber(String(request._id)) ||
      invoice.currency !== "GBP" || !Number.isSafeInteger(invoice.issuedAt) || invoice.issuedAt <= 0 ||
      !Array.isArray(invoice.lines) || !invoice.lines.length || !Number.isSafeInteger(invoice.totalDuePence) || invoice.totalDuePence <= 0 ||
      !Number.isSafeInteger(invoice.cardPaidPence) || invoice.cardPaidPence < 0 ||
      !Number.isSafeInteger(invoice.accountCreditAppliedPence) || invoice.accountCreditAppliedPence < 0 ||
      invoice.cardPaidPence + invoice.accountCreditAppliedPence !== invoice.totalDuePence ||
      invoice.totalDuePence !== Math.round((request.priceDelta ?? -1) * 100) ||
      invoice.cardPaidPence !== (request.cardPaidPence ?? 0) || invoice.accountCreditAppliedPence !== (request.creditAppliedPence ?? 0) ||
      !Number.isSafeInteger(invoice.securityAuthorizationPence) || invoice.securityAuthorizationPence < 0 ||
      typeof invoice.securityAuthorizationStatus !== "string" || !invoice.securityAuthorizationStatus.trim() || invoice.securityAuthorizationStatus.length > 60) return false;
  if (invoice.cardPaidPence > 0 && (request.settlementKind !== "stripe" || !invoice.paymentIntentId || invoice.paymentIntentId !== request.paymentIntentId)) return false;
  if (invoice.accountCreditAppliedPence > 0 && request.settlementKind !== "account_credit" && request.settlementKind !== "stripe") return false;
  return invoice.lines.every(line => typeof line.title === "string" && !!line.title.trim() &&
      Number.isSafeInteger(line.qty) && line.qty > 0 && Number.isSafeInteger(line.start) && Number.isSafeInteger(line.end) &&
      line.start > 0 && line.end >= line.start && Number.isSafeInteger(line.amountPence) && line.amountPence >= 0) &&
    invoice.lines.reduce((sum, line) => sum + line.amountPence, 0) === invoice.totalDuePence;
}

export async function confirmedExtensionInvoice(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings">, request: Doc<"booking_change_requests">, accountId: Id<"accounts">) {
  const invoice = request.supplementalInvoice;
  if (!invoice || request.accountId !== accountId || !validExtensionInvoiceSnapshot(request, String(booking._id))) return null;
  if (invoice.cardPaidPence > 0 && (!invoice.sessionId || invoice.sessionId !== request.stripePaymentLinkId)) return null;

  const lineKey = (title: string, qty: number, start: number, end: number, amountPence: number) => JSON.stringify([title, qty, start, end, amountPence]);
  const charges = new Map<string, number>();
  for (const charge of booking.extensionCharges ?? []) {
    if (charge.requestId !== request._id) continue;
    const key = lineKey(rentalExtensionInvoiceLineTitle(charge.title), charge.qty, charge.start, charge.end, Math.round(charge.lineTotal * 100));
    charges.set(key, (charges.get(key) ?? 0) + 1);
  }
  for (const line of invoice.lines) {
    const key = lineKey(line.title, line.qty, line.start, line.end, line.amountPence);
    const count = charges.get(key);
    if (!count) return null;
    if (count === 1) charges.delete(key);
    else charges.set(key, count - 1);
  }
  if (charges.size) return null;

  if (invoice.accountCreditAppliedPence > 0) {
    const reservation = request.creditReservationId ? await ctx.db.get(request.creditReservationId) : null;
    if (!reservation || reservation.state !== "consumed" || reservation.bookingId !== booking._id ||
        reservation.accountId !== accountId || reservation.operationType !== "extension" || reservation.operationId !== String(request._id) ||
        reservation.amountPence !== invoice.accountCreditAppliedPence) return null;
  }
  return invoice;
}

export async function confirmedPaidExtensionReceipt(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings">, request: Doc<"booking_change_requests">) {
  const { cardPaidPence, paidAt, settledAt, paymentIntentId } = request;
  if (!cardPaidPence || !Number.isSafeInteger(cardPaidPence) || cardPaidPence < 0 || !paidAt || !Number.isSafeInteger(paidAt) || paidAt < 0 ||
      !settledAt || !Number.isSafeInteger(settledAt) || settledAt < paidAt || settledAt > Date.now() ||
      !paymentIntentId || paymentIntentId === booking.stripePaymentIntentId) return null;
  return confirmedExtensionInvoice(ctx, booking, request, request.accountId);
}

export async function currentExtensionConfirmation(ctx: Pick<QueryCtx, "db">, booking: Doc<"bookings">, request: Doc<"booking_change_requests">) {
  if (request.bookingId !== booking._id || request.type !== "extend" || request.status !== "applied" ||
      request.ownershipInvalidatedAt || request.refundId || !Number.isSafeInteger(request.settledAt) ||
      request.settledAt! <= 0 || request.settledAt! > Date.now() ||
      !["confirmed", "active"].includes(booking.status) || booking.cancellationDecision || booking.returnDecision ||
      booking.returnedAt || !request.quoteItems?.length || request.quoteItems.some(item => {
        const line = booking.lineItems[item.lineIndex];
        return !line || line.listingId !== item.listingId || line.qty !== item.qty || line.end !== item.end ||
          (line.returnTime === undefined ? booking.returnTime : line.returnTime) !== request.approvedReturnTime;
      })) return false;
  if (request.settlementKind === "stripe") return !!await confirmedPaidExtensionReceipt(ctx, booking, request);
  if (request.settlementKind === "account_credit") return !!await confirmedExtensionInvoice(ctx, booking, request, request.accountId);
  return request.settlementKind === "approved_zero" && request.priceDelta === 0;
}
