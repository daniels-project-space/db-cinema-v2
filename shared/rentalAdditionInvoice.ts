import { displayListingTitle } from "./verifiedRentalCopy";

export type RentalAdditionInvoiceSummary = {
  bookingId: string;
  additionId: string;
  number: string;
  issuedAt: number;
  title: string;
  qty: number;
  start: number;
  end: number;
  rentalAmountPence: number;
  cardPaidPence: number;
  totalDuePence: number;
};

export type RentalAdditionInvoice = RentalAdditionInvoiceSummary & {
  originalInvoiceNumber?: string;
  currency: "GBP";
  customerName?: string;
  customerEmail?: string;
  billingAddress?: string;
  undiscountedRentalAmountPence: number;
  discountPence: number;
  accountCreditAppliedPence: number;
  /** Card money captured by this checkout, including any separately shown security/membership lines. */
  cardPaidPence: number;
  /** Portion of the card capture assigned to the rental charge. */
  rentalPaidByCardPence: number;
  securityChargePence: number;
  /** A card authorisation amount is not a payment and is excluded from all totals. */
  securityAuthorizationPence: number;
  securityAuthorizationStatus: "held" | "scheduled" | "not_required";
  membershipFeePence: number;
  /** Rental, security charge and membership fee before account credit. */
  totalDuePence: number;
  paymentIntentId?: string;
  sessionId?: string;
};

export function rentalAdditionInvoiceNumber(additionId: string) {
  return `DBC-ADD-${additionId.toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
}

function poundsToPence(value: unknown, label: string) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error(`The addition ${label} is invalid.`);
  }
  const pence = Math.round(value * 100);
  if (!Number.isSafeInteger(pence)) throw new Error(`The addition ${label} is invalid.`);
  return pence;
}

/** Freeze a paid rental addition as its own document without rewriting the booking invoice. */
export function buildRentalAdditionInvoice(
  addition: any,
  booking: any,
  issuedAt: number,
  creditConsumed: boolean,
  securityAuthorizationStatus: RentalAdditionInvoice["securityAuthorizationStatus"],
): RentalAdditionInvoice | undefined {
  if (addition.draftReplacement) return undefined;
  if (typeof addition.title !== "string" || !addition.title.trim() || !Number.isSafeInteger(addition.qty) || addition.qty < 1 ||
      !Number.isSafeInteger(addition.start) || !Number.isSafeInteger(addition.end) || addition.start <= 0 || addition.end < addition.start) {
    throw new Error("The addition item details are invalid.");
  }
  const rentalAmountPence = poundsToPence(addition.lineTotal, "rental amount");
  const undiscountedRentalAmountPence = poundsToPence(
    addition.undiscountedLineTotal ?? addition.lineTotal,
    "undiscounted rental amount",
  );
  const securityChargePence = poundsToPence(addition.securityCharge, "security amount");
  const securityAuthorizationPence = poundsToPence(addition.holdTotal ?? 0, "card authorisation");
  const membershipFeePence = poundsToPence(addition.membershipFee ?? 0, "membership fee");
  const accountCreditAppliedPence = addition.creditOptIn
    ? addition.creditAppliedPence ?? 0
    : 0;
  const totalDuePence = rentalAmountPence + securityChargePence + membershipFeePence;
  const expectedCardPence = addition.cardDuePence ?? totalDuePence - accountCreditAppliedPence;
  const cardPaidPence = addition.cardPaidPence ?? 0;

  if (!Number.isSafeInteger(issuedAt) || issuedAt <= 0 || !Number.isSafeInteger(accountCreditAppliedPence) ||
      accountCreditAppliedPence < 0 || accountCreditAppliedPence > rentalAmountPence ||
      !Number.isSafeInteger(expectedCardPence) || expectedCardPence < 0 ||
      !Number.isSafeInteger(cardPaidPence) || cardPaidPence < 0 ||
      cardPaidPence !== expectedCardPence || cardPaidPence + accountCreditAppliedPence !== totalDuePence ||
      undiscountedRentalAmountPence < rentalAmountPence) {
    throw new Error("The paid addition totals do not reconcile to its card and account-credit receipts.");
  }

  const hasCardSettlement = cardPaidPence > 0 && typeof addition.paymentIntentId === "string" && !!addition.paymentIntentId.trim();
  const hasCreditSettlement = accountCreditAppliedPence > 0 && creditConsumed && !!addition.creditReservationId;
  if (rentalAmountPence <= 0 || (!hasCardSettlement && !hasCreditSettlement)) return undefined;

  const rentalPaidByCardPence = rentalAmountPence - accountCreditAppliedPence;
  if (cardPaidPence !== rentalPaidByCardPence + securityChargePence + membershipFeePence) {
    throw new Error("The addition card receipt does not match its rental, security and membership amounts.");
  }

  return {
    bookingId: String(booking._id),
    additionId: String(addition._id),
    number: rentalAdditionInvoiceNumber(String(addition._id)),
    issuedAt,
    ...(typeof booking.invoiceSnapshot?.number === "string" && booking.invoiceSnapshot.number
      ? { originalInvoiceNumber: booking.invoiceSnapshot.number }
      : { originalInvoiceNumber: `DBC-${String(booking._id).slice(-8).toUpperCase()}` }),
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
    title: displayListingTitle(addition.title),
    qty: addition.qty,
    start: addition.start,
    end: addition.end,
    rentalAmountPence,
    undiscountedRentalAmountPence,
    discountPence: undiscountedRentalAmountPence - rentalAmountPence,
    accountCreditAppliedPence,
    cardPaidPence,
    rentalPaidByCardPence,
    securityChargePence,
    securityAuthorizationPence,
    securityAuthorizationStatus,
    membershipFeePence,
    totalDuePence,
    ...(hasCardSettlement ? { paymentIntentId: addition.paymentIntentId } : {}),
    ...(typeof addition.sessionId === "string" ? { sessionId: addition.sessionId } : {}),
  };
}
