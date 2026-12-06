/** Ignore catalogue display fields. The live quote enforces the minimum rental period. */
export function cartReplacementSnapshot(items: object[]): string {
  return JSON.stringify(items.map(item => {
    const { heroImage, imageSources, minimumRentalDays, marketingOnly, ...rental } = item as Record<string, unknown>;
    return { ...rental, marketingOnly: marketingOnly ?? false };
  }));
}
export function assertReplacementSnapshot(items: object[], expected: string, message = "Your basket changed. Check the alternatives again."): void {
  if (!unchanged(items, expected)) throw Error(message);
}
function unchanged(current: object[], expected: string) {
  try { return cartReplacementSnapshot(current) === cartReplacementSnapshot(JSON.parse(expected)); } catch { return false; }
}
/** One atomic change. Reject stale suggestions; never erase intervening edits. */
export function switchCartSet<T extends { key: string; start: string; end: string;pickupTime?:string;returnTime?:string }>(current: T[], expected: string, keys: string[], replacements: T[]): T[] {
  if (!unchanged(current, expected)) throw Error("Your basket changed. Check the alternatives again.");
  const originals = current.filter(i => keys.includes(i.key));
  if (!keys.length || originals.length !== keys.length || !replacements.length) throw Error("This replacement is no longer valid.");
  if (current.length - originals.length + replacements.length > 100) throw Error("Your basket can contain up to 100 items. Remove items before adding this set.");
  if (replacements.some(i => i.start !== originals[0].start || i.end !== originals[0].end||i.pickupTime!==originals[0].pickupTime||i.returnTime!==originals[0].returnTime) || originals.some(i => i.start !== originals[0].start || i.end !== originals[0].end||i.pickupTime!==originals[0].pickupTime||i.returnTime!==originals[0].returnTime)) throw Error("Replacement dates must match your selected period.");
  const next = [...current.filter(i => !keys.includes(i.key)), ...replacements];
  if (new Set(next.map(i => i.key)).size !== next.length) throw Error("Replacement keys must be unique.");
  return next;
}

/** Individual additions preserve the original unavailable request for review. */
export function addCartReplacement<T extends { key: string; start: string; end: string;pickupTime?:string;returnTime?:string }>(current: T[], expected: string, sourceKey: string, replacement: T): T[] {
  if (!unchanged(current, expected)) throw Error("Your basket changed. Check the alternatives again.");
  const source = current.find(i => i.key === sourceKey);
  if (!source || current.length >= 100 || current.some(i => i.key === replacement.key)) throw Error("This replacement is no longer valid.");
  if (replacement.start !== source.start || replacement.end !== source.end||replacement.pickupTime!==source.pickupTime||replacement.returnTime!==source.returnTime) throw Error("Replacement dates must match your selected period.");
  return [...current, replacement];
}
