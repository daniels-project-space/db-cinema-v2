export type QuantityLine = { key: string; listingId: string; start: string; end: string; pickupTime?: string; returnTime?: string };
export type QuantityStock = { available: number; demanded: number; ok: boolean | null } | undefined;

const sameRental = (a: QuantityLine, b: QuantityLine) =>
  a.listingId === b.listingId && a.start === b.start && a.end === b.end && a.pickupTime === b.pickupTime && a.returnTime === b.returnTime;

/**
 * Quantity of one basket line = identical lines (same listing, dates and times).
 * "+" is only allowed while live stock for the window is confirmed and the
 * basket's demand for that listing stays within it, so the stepper can never
 * over-book. Unknown stock disables "+" rather than guessing.
 */
export function cartLineQuantity(items: readonly QuantityLine[], index: number, stock: QuantityStock) {
  const line = items[index];
  const keys = line ? items.filter(other => sameRental(other, line)).map(other => other.key) : [];
  const qty = keys.length;
  const known = !!stock && stock.ok !== null && Number.isFinite(stock.available);
  const max = known ? Math.max(0, Math.floor(stock!.available)) : null;
  const demanded = known ? Math.max(qty, stock!.demanded) : qty;
  const canIncrease = max !== null && demanded < max;
  const note = max === null ? "Checking stock for these dates…"
    : canIncrease ? `${max} available for these dates`
    : `Max ${max} available for these dates`;
  return { qty, max, canIncrease, canDecrease: qty > 1, decreaseKey: qty > 1 ? keys.filter(key => key !== line?.key).at(-1) ?? null : null, note };
}
