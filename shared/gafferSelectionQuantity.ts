export const MAX_GAFFER_SELECTION_QUANTITY = 10;

/** Limit selections to the stock shown on this suggestion. Quotes still recheck live stock. */
export function gafferSelectionQuantityLimit(item: { availability?: unknown; availableUnits?: unknown }) {
  if (item.availability !== "available") return 0;
  const units = item.availableUnits;
  return typeof units === "number" && Number.isSafeInteger(units) && units > 0
    ? Math.min(MAX_GAFFER_SELECTION_QUANTITY, units)
    : 0;
}
