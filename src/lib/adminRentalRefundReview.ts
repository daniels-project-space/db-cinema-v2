export type AdminRefundSettlement = "card" | "credit" | "split";

/** Item refunds require complete, itemised credit history, as enforced by prepareRefund. */
export function rentalItemRefundHistoryBlocked(historyReady: boolean | undefined): boolean {
  return historyReady === false;
}

export type AdminRentalRefundReview = {
  itemTitle: string | null;
  quantity: number | null;
  settlement: AdminRefundSettlement;
  cardRefundPence: number;
  accountCreditPence: number;
  totalPence: number;
  remainingAfterPence: number;
  reason: string;
};

function poundsToPence(value: string, label: string, required: boolean): number {
  const trimmed = value.trim();
  if (!trimmed) {
    if (required) throw new Error(`Enter the ${label}.`);
    return 0;
  }
  const [pounds, pennies = ""] = trimmed.split(".");
  const pence = Number(pounds) * 100 + Number(pennies.padEnd(2, "0"));
  if (!/^(?:\d+(?:\.\d{0,2})?|\.\d{1,2})$/.test(trimmed) || !Number.isSafeInteger(pence) || pence <= 0) {
    throw new Error(`Enter a valid ${label} in pounds and pence.`);
  }
  return pence;
}

/** Prepare a display-only refund review. Provider and credit writes happen only after confirmation. */
export function buildAdminRentalRefundReview(input: {
  item?: { title: string; quantity: number; maxPence: number; creditEligible: boolean };
  settlement: AdminRefundSettlement;
  cardAmount: string;
  accountCreditAmount: string;
  remainingRentalCapPence: number;
  accountCreditReady: boolean;
  reason: string;
}): AdminRentalRefundReview {
  const reason = input.reason.trim();
  if (reason.length < 5 || reason.length > 400) throw new Error("Enter a clear reason between 5 and 400 characters.");

  let cardRefundPence = 0;
  let accountCreditPence = 0;
  let maxPence = input.remainingRentalCapPence;
  let itemTitle: string | null = null;
  let quantity: number | null = null;
  let settlement = input.settlement;

  if (input.item) {
    const item = input.item;
    if (!Number.isSafeInteger(item.maxPence) || item.maxPence <= 0 || !Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw new Error("This item has no verified refundable balance.");
    }
    maxPence = item.maxPence;
    itemTitle = item.title;
    quantity = item.quantity;
    if (settlement !== "credit") cardRefundPence = poundsToPence(input.cardAmount, "card refund", true);
    if (settlement !== "card") {
      if (!input.accountCreditReady || !item.creditEligible) throw new Error("Account credit is unavailable for this item until its payment source is verified.");
      accountCreditPence = poundsToPence(input.accountCreditAmount, "account credit", true);
    }
  } else {
    settlement = "card";
    if (!Number.isSafeInteger(maxPence) || maxPence <= 0) throw new Error("There is no refundable rental balance remaining.");
    cardRefundPence = input.cardAmount.trim()
      ? poundsToPence(input.cardAmount, "refund amount", true)
      : maxPence;
  }

  const totalPence = cardRefundPence + accountCreditPence;
  if (!Number.isSafeInteger(totalPence) || totalPence <= 0 || totalPence > maxPence) {
    throw new Error(`The card refund and account credit must total no more than £${(maxPence / 100).toFixed(2)} for this adjustment.`);
  }

  return {
    itemTitle,
    quantity,
    settlement,
    cardRefundPence,
    accountCreditPence,
    totalPence,
    remainingAfterPence: maxPence - totalPence,
    reason,
  };
}

export function adminRentalRefundReviewKey(
  review: AdminRentalRefundReview,
  snapshot: string | undefined,
  creditRevision: number | undefined,
): string {
  return JSON.stringify([
    snapshot ?? null,
    creditRevision ?? null,
    review.itemTitle,
    review.quantity,
    review.settlement,
    review.cardRefundPence,
    review.accountCreditPence,
    review.remainingAfterPence,
    review.reason,
  ]);
}
