import { CHECKOUT_ACCESSORY_OFFER } from "./checkoutAccessoryOffer";
import { checkoutAccessoryLineAllocation } from "./checkoutAccessoryAllocation";
import { checkoutLineAllocation, rentalDiscountPickupDates } from "./checkoutLineAllocation";

type Price = {
  items: { total: number; start?: number; offerType?: string }[];
  discountAllocationVersion?: string;
  deliveryGroups: { fee: number }[];
  totalReduction: number;
  membershipCreditApplied: number;
  creditApplied: number;
  sameDayFee: number;
  depositAmount: number;
  totalDue: number;
};

export function stripeCheckoutOneTimeLineCount(price: Price, membership: boolean): number {
  if (!membership && price.totalDue === 0) return 0;
  const amounts = price.items.map(item => item.total);
  const delivery = price.deliveryGroups.map(group => group.fee);
  const extras = price.sameDayFee > 0 ? [price.sameDayFee] : [];
  const indexes = price.items.flatMap((item, index) => item.offerType === CHECKOUT_ACCESSORY_OFFER ? [index] : []);
  const pickupDates = rentalDiscountPickupDates(price.discountAllocationVersion, price.items as { start: number }[]);
  const allocations = indexes.length
    ? checkoutAccessoryLineAllocation(amounts, indexes, delivery, price.totalReduction, price.membershipCreditApplied, price.creditApplied - price.membershipCreditApplied, extras, pickupDates)
    : checkoutLineAllocation(amounts, delivery, price.totalReduction, price.membershipCreditApplied, price.creditApplied - price.membershipCreditApplied, extras, pickupDates);
  return allocations.filter(line => Math.round(line.card * 100) > 0).length + (price.depositAmount > 0 ? 1 : 0);
}

export function stripeCheckoutLineLimitExceeded(price: Price, membership: boolean): boolean {
  return stripeCheckoutOneTimeLineCount(price, membership) > (membership ? 20 : 100);
}

export function assertStripeCheckoutLineLimit(price: Price, membership: boolean): void {
  if (stripeCheckoutLineLimitExceeded(price, membership)) throw Error(membership
    ? "This basket has too many separate charges to add a membership at checkout. Remove the membership or contact the team."
    : "This basket has too many separate charges for one payment. Contact the team for help booking it.");
}
