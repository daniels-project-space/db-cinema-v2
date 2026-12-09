import { londonRentalInstant } from "./rentalWindow";

export function collectionQuoteStatusEligible(booking: any, now = Date.now()): boolean {
  if ((booking?.status !== "confirmed" && booking?.status !== "active") || !Array.isArray(booking.lineItems) || !booking.lineItems.length) return false;
  try {
    return booking.lineItems.every((line: any) => {
      const time = line.returnTime ?? booking.returnTime;
      return typeof time === "string" && londonRentalInstant(line.end, time) > now;
    });
  } catch {
    return false;
  }
}

export function oneWayCollectionRequestEligible(booking: any, enabled: boolean, now = Date.now()): boolean {
  return enabled && booking?.fulfilment === "delivery" && booking.deliveryLegs === "one_way" && collectionQuoteStatusEligible(booking, now);
}
