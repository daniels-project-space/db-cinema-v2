import { displayListingTitle } from "./verifiedRentalCopy";

export type RentalExtensionInvoiceLine = {
  title: string;
  qty: number;
  start: number;
  end: number;
  amountPence: number;
};

export type RentalExtensionInvoiceSummary = {
  bookingId: string;
  extensionId: string;
  number: string;
  issuedAt: number;
  totalDuePence: number;
  lines: RentalExtensionInvoiceLine[];
};

export type RentalExtensionInvoice = RentalExtensionInvoiceSummary & {
  originalInvoiceNumber?: string;
  currency: "GBP";
  customerName?: string;
  customerEmail?: string;
  billingAddress?: string;
  cardPaidPence: number;
  accountCreditAppliedPence: number;
  securityAuthorizationPence: number;
  securityAuthorizationStatus: string;
  paymentIntentId?: string;
  sessionId?: string;
};

export function rentalExtensionInvoiceNumber(extensionId: string) {
  const suffix = extensionId.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(-10);
  return `DBC-EXT-${suffix}`;
}

export function rentalExtensionInvoiceLineTitle(rawTitle: string) {
  const title = displayListingTitle(rawTitle);
  if (rawTitle.endsWith(" · late rental time")) return `Late rental · ${title}`;
  if (rawTitle.endsWith(" · approved extension")) return `Extension · ${title}`;
  return title;
}

function poundsToPence(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("An extension invoice line amount is invalid.");
  }
  const pence = Math.round(value * 100);
  if (!Number.isSafeInteger(pence) || Math.abs(value * 100 - pence) > 0.000001) {
    throw new Error("An extension invoice line amount is invalid.");
  }
  return pence;
}

/** Freeze the paid extension as its own receipt; never rewrite the rental invoice snapshot. */
export function buildRentalExtensionInvoice(
  request: any,
  booking: any,
  charges: any[],
  issuedAt: number,
  cardPaidPence: number,
  creditConsumed: boolean,
): RentalExtensionInvoice | undefined {
  if (request.type !== "extend" || request.status === "applied") {
    // The builder is called before the atomic status transition; an already
    // applied replay must keep the original snapshot byte-for-byte unchanged.
    if (request.type !== "extend") throw new Error("This is not an extension invoice.");
  }
  const extensionId = String(request._id ?? "");
  const bookingId = String(booking._id ?? "");
  const totalDuePence = poundsToPence(request.priceDelta);
  const accountCreditAppliedPence = request.creditAppliedPence ?? 0;
  const securityAuthorizationPence = poundsToPence(booking.depositHoldAmount ?? 0);
  if (!/^[a-zA-Z0-9_:-]{1,180}$/.test(extensionId) || !bookingId || String(request.bookingId) !== bookingId ||
      !Number.isSafeInteger(issuedAt) || issuedAt <= 0 || !Number.isSafeInteger(cardPaidPence) || cardPaidPence < 0 ||
      !Number.isSafeInteger(accountCreditAppliedPence) || accountCreditAppliedPence < 0 ||
      cardPaidPence + accountCreditAppliedPence !== totalDuePence) {
    throw new Error("The extension payment totals do not reconcile.");
  }
  if (!totalDuePence || (!cardPaidPence && !accountCreditAppliedPence)) return undefined;
  if (cardPaidPence > 0 && (request.settlementKind !== "stripe" || typeof request.paymentIntentId !== "string" || !request.paymentIntentId.trim())) {
    throw new Error("The extension card receipt is missing its payment record.");
  }
  if (accountCreditAppliedPence > 0 && (!creditConsumed || !request.creditReservationId)) {
    throw new Error("The extension account credit was not conclusively consumed.");
  }
  if (!Array.isArray(charges) || !charges.length) throw new Error("The extension invoice has no itemised charges.");

  const lines = charges.map((charge: any) => {
    if (typeof charge.title !== "string" || !charge.title.trim() || charge.title.length > 180 ||
        !Number.isSafeInteger(charge.qty) || charge.qty < 1 ||
        !Number.isSafeInteger(charge.start) || !Number.isSafeInteger(charge.end) || charge.start <= 0 || charge.end < charge.start) {
      throw new Error("An extension invoice line is incomplete.");
    }
    return { title: rentalExtensionInvoiceLineTitle(charge.title), qty: charge.qty, start: charge.start, end: charge.end, amountPence: poundsToPence(charge.lineTotal) };
  });
  if (lines.reduce((sum, line) => sum + line.amountPence, 0) !== totalDuePence) {
    throw new Error("The extension invoice lines do not reconcile to the settled total.");
  }
  const securityAuthorizationStatus = securityAuthorizationPence === 0
    ? "not_required"
    : typeof booking.depositHoldStatus === "string" && booking.depositHoldStatus.trim()
      ? booking.depositHoldStatus.trim().slice(0, 60)
      : "status_not_recorded";

  return {
    bookingId,
    extensionId,
    number: rentalExtensionInvoiceNumber(extensionId),
    issuedAt,
    ...(typeof booking.invoiceSnapshot?.number === "string" && booking.invoiceSnapshot.number
      ? { originalInvoiceNumber: booking.invoiceSnapshot.number }
      : { originalInvoiceNumber: `DBC-${bookingId.slice(-8).toUpperCase()}` }),
    currency: "GBP",
    ...((booking.invoiceSnapshot?.customerName ?? booking.guestName ?? booking.agreementName)
      ? { customerName: booking.invoiceSnapshot?.customerName ?? booking.guestName ?? booking.agreementName }
      : {}),
    ...((booking.invoiceSnapshot?.email ?? booking.guestEmail)
      ? { customerEmail: booking.invoiceSnapshot?.email ?? booking.guestEmail }
      : {}),
    ...(typeof booking.billingAddress === "string" && booking.billingAddress.trim()
      ? { billingAddress: booking.billingAddress.trim() }
      : {}),
    lines,
    totalDuePence,
    cardPaidPence,
    accountCreditAppliedPence,
    securityAuthorizationPence,
    securityAuthorizationStatus,
    ...(cardPaidPence > 0 ? { paymentIntentId: request.paymentIntentId } : {}),
    ...(typeof request.stripePaymentLinkId === "string" ? { sessionId: request.stripePaymentLinkId } : {}),
  };
}
