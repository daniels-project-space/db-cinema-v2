export const MAX_CHECKOUT_LINES = 100;

export function assertCheckoutLineLimit(lines: readonly unknown[]): void {
  if (lines.length > MAX_CHECKOUT_LINES) throw new Error("Your basket can contain up to 100 items. Remove items and try again.");
}

export function assertCheckoutLineShape(lines: readonly { qty: number; start: number; end: number }[]): void {
  if (lines.some(item => !item || item.qty !== 1 || !Number.isSafeInteger(item.start) ||
      !Number.isSafeInteger(item.end) || item.end < item.start))
    throw new Error("Each rental line must be one item with valid dates. Please refresh your basket.");
}
