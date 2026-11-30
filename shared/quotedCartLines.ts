type QuotedCartLine = {
  listingId: string;
  qty?: number;
  start?: number;
  end?: number;
  pickupTime?: string;
  returnTime?: string;
};

export function combineQuotedCartLines(lines: QuotedCartLine[]): QuotedCartLine[] {
  const combined = new Map<string, QuotedCartLine>();
  for (const line of lines) {
    const key = JSON.stringify([line.listingId, line.start, line.end, line.pickupTime, line.returnTime]);
    const previous = combined.get(key);
    if (previous) previous.qty = (previous.qty ?? 1) + (line.qty ?? 1);
    else combined.set(key, { ...line });
  }
  return [...combined.values()];
}
