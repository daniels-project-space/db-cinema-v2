export const legacyItemSelectionKey = (line: any) => JSON.stringify([
  line.listingId, line.title, line.qty, line.start, line.end, line.lineTotal,
  line.dailyRate ?? null, line.pickupTime ?? null, line.returnTime ?? null,
]);
export const itemSelectionKey = (line: any) => line.physicalAllocation === undefined && line.lineInstanceId === undefined
  ? legacyItemSelectionKey(line)
  : JSON.stringify([legacyItemSelectionKey(line), line.physicalAllocation ?? null, line.lineInstanceId ?? null]);
export const publicItemSelectionKey = async (line: any) => {
  const identity = itemSelectionKey(line);
  if (line.physicalAllocation === undefined && line.lineInstanceId === undefined) return identity;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  return `sha256:${Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("")}`;
};
export async function itemSelectionMatches(lines: any[], indexes: number[], expectedKeys: string[] | undefined) {
  if (!indexes.length || !expectedKeys || indexes.length !== expectedKeys.length ||
      indexes.some(index => !Number.isSafeInteger(index) || index < 0 || !lines[index])) return false;
  const keys = await Promise.all(indexes.map(index => publicItemSelectionKey(lines[index])));
  return keys.every((key, index) => key === expectedKeys[index]);
}
export const resolveRequestedItemIndexes = (requestedItems: any, lineItems: any[]): number[] | null => {
  const selections = requestedItems?.selections;
  if (!Array.isArray(selections) || !selections.length || selections.length !== requestedItems.lineIndexes?.length) return null;
  const originalIndexes = requestedItems.lineIndexes;
  if (originalIndexes.some((index: unknown) => !Number.isSafeInteger(index) || (index as number) < 0) || new Set(originalIndexes).size !== originalIndexes.length || selections.some((selection: any) => !originalIndexes.includes(selection.originalIndex)) || new Set(selections.map((selection: any) => selection.originalIndex)).size !== selections.length) return null;
  const currentByKey = new Map<string, number[]>();
  lineItems.forEach((line, index) => {
    const key = itemSelectionKey(line);
    currentByKey.set(key, [...(currentByKey.get(key) ?? []), index]);
  });
  const requestedByKey = new Map<string, any[]>();
  selections.forEach((selection: any) => {
    const key = selection.snapshotKey ?? legacyItemSelectionKey(selection);
    requestedByKey.set(key, [...(requestedByKey.get(key) ?? []), selection]);
  });
  const resolved = new Map<number, number>();
  for (const [key, matchingSelections] of requestedByKey) {
    const currentIndexes = currentByKey.get(key) ?? [];
    if (currentIndexes.length !== matchingSelections.length || matchingSelections.some(selection =>
      selection.snapshotKey === undefined && currentIndexes.some(index => lineItems[index].physicalAllocation !== undefined || lineItems[index].lineInstanceId !== undefined))) return null;
    matchingSelections.sort((left, right) => left.originalIndex - right.originalIndex)
      .forEach((selection, offset) => resolved.set(selection.originalIndex, currentIndexes[offset]));
  }
  const lineIndexes = selections.map((selection: any) => resolved.get(selection.originalIndex));
  return lineIndexes.every((index: number | undefined) => index !== undefined) ? lineIndexes as number[] : null;
};
