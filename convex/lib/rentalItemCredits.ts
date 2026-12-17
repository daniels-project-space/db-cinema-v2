import type { Id } from "../_generated/dataModel";

export type RentalItemCardAllocation = {
  lineIndex: number;
  listingId: Id<"listings">;
  start: number;
  end: number;
  qty: number;
  paymentIntentId: string;
  cardPence: number;
};

export function verifiedRentalItemCardAllocation(
  booking: any,
  lineIndex: number,
  hasAppliedAddition = false,
): RentalItemCardAllocation | null {
  const line = booking?.lineItems?.[lineIndex];
  const funding = booking?.checkoutLineFunding?.[lineIndex];
  if (!line || !funding || !Number.isSafeInteger(lineIndex) || lineIndex < 0 ||
      String(funding.listingId) !== String(line.listingId) || funding.start !== line.start ||
      funding.end !== line.end || funding.qty !== line.qty || !Number.isFinite(funding.card) || funding.card <= 0) return null;
  const cardPence = Math.round(funding.card * 100);
  if (!Number.isSafeInteger(cardPence) || cardPence <= 0) return null;

  const ledger = booking.itemPaymentLedgerVersion === 1 && booking.itemPaymentLedger?.length === booking.lineItems.length
    ? booking.itemPaymentLedger[lineIndex]
    : null;
  if (ledger) {
    if (String(ledger.listingId) !== String(line.listingId) || ledger.qty !== line.qty ||
        !Array.isArray(ledger.sources) || ledger.sources.length !== 1 ||
        !ledger.sources.every((source: any) => typeof source.paymentIntentId === "string" &&
          Number.isSafeInteger(source.amountPence) && source.amountPence > 0) ||
        ledger.sources[0].amountPence !== cardPence) return null;
    return { lineIndex, listingId: line.listingId, start: line.start, end: line.end, qty: line.qty,
      paymentIntentId: ledger.sources[0].paymentIntentId, cardPence };
  }

  if (hasAppliedAddition || booking.exchangeRetiredLineSnapshots?.length || booking.activeItemSwapId ||
      booking.activeExchangeProposalId || !booking.stripePaymentIntentId) return null;
  return { lineIndex, listingId: line.listingId, start: line.start, end: line.end, qty: line.qty,
    paymentIntentId: booking.stripePaymentIntentId, cardPence };
}

export function rentalItemCreditForLinePence(issues: any[], lineIndex: number, line: any): number {
  return issues.reduce((sum, issue) => {
    const allocation = issue.lineAllocation;
    if (!allocation) return sum;
    if (allocation.lineIndex !== lineIndex || String(allocation.listingId) !== String(line.listingId) ||
        allocation.start !== line.start || allocation.end !== line.end || allocation.qty !== line.qty) {
      if (allocation.lineIndex === lineIndex) throw new Error("An earlier item credit no longer matches this rental line. Review the credit and payment history.");
      return sum;
    }
    return sum + issue.amountPence;
  }, 0);
}

export function applyRentalItemCreditsToPaymentBalances(balances: any[], issues: any[]): any[] {
  const deductions = new Map<string, number>();
  for (const issue of issues) {
    const allocation = issue.lineAllocation;
    if (!allocation) continue;
    if (!allocation.paymentIntentId || !Number.isSafeInteger(issue.amountPence) || issue.amountPence <= 0 ||
        allocation.paymentIntentId === "" || allocation.cardPence !== issue.amountPence) {
      throw new Error("The item credit allocation needs payment review before cancellation.");
    }
    deductions.set(allocation.paymentIntentId, (deductions.get(allocation.paymentIntentId) ?? 0) + issue.amountPence);
  }
  const adjusted = balances.map((balance) => {
    const deduction = deductions.get(balance.paymentIntentId) ?? 0;
    if (!deduction) return balance;
    if (balances.filter((candidate) => candidate.paymentIntentId === balance.paymentIntentId).length !== 1) {
      throw new Error("An item credit shares an ambiguous payment source. Review the cancellation balance.");
    }
    const security = Math.min(balance.availablePence, balance.securityPence ?? 0);
    const rentalAvailable = Math.max(0, balance.availablePence - security);
    if (!Number.isSafeInteger(deduction) || deduction > rentalAvailable) {
      throw new Error("An issued item credit exceeds the remaining rental payment. Review the payment history before cancellation.");
    }
    deductions.delete(balance.paymentIntentId);
    return { ...balance, availablePence: balance.availablePence - deduction };
  });
  if (deductions.size) throw new Error("An item credit references a payment that is unavailable for cancellation review.");
  return adjusted;
}
