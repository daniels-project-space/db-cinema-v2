/** Check the actual pickup against the reserved replacement window and the
 * website's independently recorded handover evidence. Stock buffers do not
 * extend the rental itself. */
export function validExchangeHandoverTime(proposal: any, mapping: any, observedAt: unknown): boolean {
  if (!Number.isSafeInteger(observedAt) || (observedAt as number) > Date.now() ||
      !Number.isSafeInteger(mapping?.exchangeAt) || observedAt !== mapping.exchangeAt) return false;
  const lines = mapping.lineWindows ? mapping.lineWindows[proposal?.lineIndex]?.newItems : mapping.newItems;
  const replacement = lines?.filter((item: any) => item.start === mapping.exchangeAt);
  if (!Array.isArray(replacement) || !replacement.length || replacement.some((item: any) =>
      !Number.isSafeInteger(item.returnAt) || (observedAt as number) >= item.returnAt)) return false;
  const pickups = (proposal?.evidence ?? []).filter((row: any) => row.kind === "replacement_pickup" && row.lineInstanceId === proposal.replacementLineInstanceId);
  return Number.isSafeInteger(proposal?.newLine?.qty) && proposal.newLine.qty > 0 && pickups.length > 0 &&
    pickups.every((row: any) => Number.isSafeInteger(row.quantity) && row.quantity > 0 && row.occurredAt === observedAt) &&
    pickups.reduce((sum: number, row: any) => sum + row.quantity, 0) === proposal.newLine.qty;
}

/** Physical custody ends at returnAt; the separate stock buffer is not gear
 * the renter should be asked to present at handover. */
export function expectedExchangeCustody(mapping: any, observedAt: number): Map<string, number> | null {
  if (!Array.isArray(mapping?.newItems) || !Number.isSafeInteger(observedAt)) return null;
  const expected = new Map<string, number>();
  for (const item of mapping.newItems) {
    if (typeof item?.itemId !== "string" || !item.itemId || !Number.isSafeInteger(item.start) ||
        !Number.isSafeInteger(item.returnAt) || item.returnAt <= item.start ||
        !Number.isSafeInteger(item.quantity) || item.quantity <= 0) return null;
    if (item.start <= observedAt && observedAt < item.returnAt) {
      const quantity = (expected.get(item.itemId) ?? 0) + item.quantity;
      if (!Number.isSafeInteger(quantity)) return null;
      expected.set(item.itemId, quantity);
    }
  }
  return expected.size ? expected : null;
}
