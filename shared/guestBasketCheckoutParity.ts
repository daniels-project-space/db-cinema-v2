type BasketLine = { listingId: string; start: string; end: string; pickupTime?: string; returnTime?: string; offerType?: string };
type CheckoutLine = { listingId: string; start: number; end: number; qty: number; pickupTime?: string; returnTime?: string; offerType?: string };

export function assertGuestBasketCheckoutParity(
  snapshot: { items: BasketLine[]; promo: string | null; membership: { tier: string; intro: string } | null },
  checkout: { items: CheckoutLine[]; promoCode?: string; selectedMembership?: { tier: string; intro: string }; expectedTotalDue: number },
  authoritativeTotalPence: number,
) {
  if (!snapshot || !Array.isArray(snapshot.items) || !Array.isArray(checkout.items) || !snapshot.items.length || snapshot.items.length !== checkout.items.length) throw Error("Your basket changed. Review it before paying.");
  const expected = snapshot.items.map(line => {
    if (!line.pickupTime || !line.returnTime) throw Error("Choose pickup and return times before paying.");
    const start = Date.parse(`${line.start}T00:00:00Z`), end = Date.parse(`${line.end}T00:00:00Z`);
    if (!Number.isFinite(start) || !Number.isFinite(end)) throw Error("Your basket dates need review.");
    return JSON.stringify([line.listingId, start, end, line.pickupTime, line.returnTime, line.offerType ?? null]);
  }).sort();
  const actual = checkout.items.map(line => {
    if (line.qty !== 1 || !line.pickupTime || !line.returnTime) throw Error("Your basket changed. Review it before paying.");
    return JSON.stringify([String(line.listingId), line.start, line.end, line.pickupTime, line.returnTime, line.offerType ?? null]);
  }).sort();
  if (expected.some((line, index) => line !== actual[index]) || (snapshot.promo ?? null) !== (checkout.promoCode ?? null) || (snapshot.membership?.tier ?? null) !== (checkout.selectedMembership?.tier ?? null) || (snapshot.membership?.intro ?? null) !== (checkout.selectedMembership?.intro ?? null)) throw Error("Your basket changed. Review it before paying.");
  if (!Number.isSafeInteger(authoritativeTotalPence) || authoritativeTotalPence < 0 || !Number.isFinite(checkout.expectedTotalDue) || Math.round(checkout.expectedTotalDue * 100) !== authoritativeTotalPence) throw Error("Your rental price changed. Review it before paying.");
}
