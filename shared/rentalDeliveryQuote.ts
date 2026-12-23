import { bookingStockLines, dateLabel, londonRentalInstant, rentalWindow, type RentalWindowInput } from "./rentalWindow";
import { DELIVERY_SCOPE_NOTE } from "./deliveryScope";

export type DeliveryQuoteLeg = { oneWayFee: number; roundTripFee: number };
type DeliveryLegs = "one_way" | "round_trip" | "collection_only";
type DeliveryHandover = { lineItems: RentalWindowInput[]; pickupTime?: string | null; returnTime?: string | null };

// Missing item clocks on legacy rentals can inherit the booking schedule.
// An explicitly unknown clock must not be used to agree a timed courier trip.
export function hasUnconfirmedDeliveryHandover(booking: DeliveryHandover, legs: DeliveryLegs) {
  if (!booking.lineItems.length) return true;
  return bookingStockLines(booking).some(line => {
    try {
      if (legs === "collection_only") {
        rentalWindow({ start: line.start, end: line.end });
        if (line.returnTime === null) return true;
        if (line.returnTime !== undefined) londonRentalInstant(dateLabel(line.end), line.returnTime);
      } else {
        if (line.pickupTime === null || line.returnTime === null || line.pickupTime === "" || line.returnTime === "") return true;
        rentalWindow(line);
      }
      return false;
    } catch { return true; }
  });
}

export const CHAT_DELIVERY_TERMS_VERSION = "2026-11-chat-delivery-v4";

export function deliveryLineItemLabel(deliveryLegs: "one_way" | "round_trip" | undefined) {
  return deliveryLegs === "one_way" ? "One-way delivery" : "Delivery & collection";
}

/** Older issued invoices may only record the original choice in the agreement. */
export function invoiceDeliveryLegs(invoice: {
  deliveryLegs?: unknown;
  agreementSnapshot?: { particulars?: { deliveryLegs?: unknown } } | null;
}): "one_way" | "round_trip" | null {
  const legs = invoice.deliveryLegs ?? invoice.agreementSnapshot?.particulars?.deliveryLegs;
  return legs === "one_way" || legs === "round_trip" ? legs : null;
}

export function invoiceDeliveryLineItemLabel(invoice: Parameters<typeof invoiceDeliveryLegs>[0]): string {
  const legs = invoiceDeliveryLegs(invoice);
  return legs ? deliveryLineItemLabel(legs) : "Delivery";
}

export function deliveryQuoteTermsVersion(baseVersion: string) {
  return `${baseVersion}+${CHAT_DELIVERY_TERMS_VERSION}`;
}
function rentalDeliveryFingerprintFields(b: any) {
  return {
    id: String(b._id),
    status: b.status,
    fulfilment: b.fulfilment,
    pickupTime: b.pickupTime ?? null,
    returnTime: b.returnTime ?? null,
    lineItems: b.lineItems.map((line: any) => ({ listingId: String(line.listingId), title: line.title, start: line.start, end: line.end, pickupTime: line.pickupTime ?? null, returnTime: line.returnTime ?? null, qty: line.qty })),
  };
}

export function rentalDeliveryBookingFingerprint(b: any) {
  return JSON.stringify({
    ...rentalDeliveryFingerprintFields(b),
    deliveryLegs: b.deliveryLegs ?? null,
    address: b.address ?? null,
    deliveryFee: b.deliveryFee ?? null,
    deliveryQuoteId: b.deliveryQuoteId ? String(b.deliveryQuoteId) : null,
  });
}

export function rentalDeliveryFingerprintMatches(b: any, saved: string, legs: DeliveryLegs) {
  if (hasUnconfirmedDeliveryHandover(b, legs)) return false;
  if (rentalDeliveryBookingFingerprint(b) === saved) return true;
  return JSON.stringify(rentalDeliveryFingerprintFields(b)) === saved;
}

export function deliveryAmountPence(legs: DeliveryQuoteLeg[], deliveryLegs: "one_way" | "round_trip" | "collection_only") {
  if (!legs.length) throw Error("Delivery price is unavailable.");
  const amount = legs.reduce((sum, leg) => {
    if (!Number.isSafeInteger(leg.oneWayFee) || leg.oneWayFee < 0 || !Number.isSafeInteger(leg.roundTripFee) || leg.roundTripFee < 0) throw Error("Delivery price is unavailable.");
    return sum + (deliveryLegs === "round_trip" ? leg.roundTripFee : leg.oneWayFee) * 100;
  }, 0);
  if (!Number.isSafeInteger(amount)) throw Error("Delivery price is unavailable.");
  return amount;
}

export function deliveryDiscountPence(amountPence: number, discountPct: number) {
  if (!Number.isSafeInteger(amountPence) || amountPence < 0 || !Number.isFinite(discountPct) || discountPct < 0 || discountPct > 100) throw Error("Delivery discount is invalid.");
  return Math.min(amountPence, Math.round(amountPence * discountPct / 100));
}

export function deliveryQuoteTerms(baseText: string, deliveryLegs: "one_way" | "round_trip" | "collection_only") {
  const legs = deliveryLegs === "one_way"
    ? "This quote covers delivery to your address only. Return the equipment at the agreed time in Trafalgar Square. We will share the exact meeting point after payment, verification and booking confirmation."
    : deliveryLegs === "collection_only" ? "This quote covers courier collection from your existing delivery address at the agreed return time. Your existing delivery remains unchanged." : "This quote covers courier delivery to your address and courier collection at the agreed return time.";
  return `${baseText} ${legs} ${DELIVERY_SCOPE_NOTE}`;
}
