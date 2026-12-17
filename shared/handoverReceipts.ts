export function handoverTimeChangeMessage(receipt: { detail?: string; replayed?: boolean; emailQueued?: boolean; pending?: boolean }) {
  if (receipt.pending) return receipt.detail || "We’re checking stock for the proposed handover time.";
  const detail = receipt.detail || "Rental time updated.";
  if (receipt.replayed) return `This time change was already recorded. ${detail} Check the earlier email’s status in the inbox.`;
  if (receipt.emailQueued) return `${detail} A confirmation email is queued; delivery is not confirmed.`;
  return `${detail} Check the inbox for confirmation email status.`;
}

export function handoverReceiptTotals(lines: Array<{lineInstanceId?: string; qty: number}>, receipts: Array<{items: Array<{lineInstanceId: string; quantity: number}>; correctionReason?: string}>, history?: {exchangeRetiredLineSnapshots?: Array<{lineInstanceId:string;qty:number}>;retiredLineInstanceIds?:string[]}): Record<string, number> {
  const quantities = new Map<string, number>();
  const current = new Set<string>();
  for (const line of lines) {
    if (!line.lineInstanceId || quantities.has(line.lineInstanceId) || !Number.isSafeInteger(line.qty) || line.qty < 1) throw Error("Handover history needs review.");
    quantities.set(line.lineInstanceId, line.qty);
    current.add(line.lineInstanceId);
  }
  for (const line of history?.exchangeRetiredLineSnapshots ?? []) {
    if (!line.lineInstanceId || quantities.has(line.lineInstanceId) || !history?.retiredLineInstanceIds?.includes(line.lineInstanceId) || !Number.isSafeInteger(line.qty) || line.qty < 1) throw Error("Handover history needs review.");
    quantities.set(line.lineInstanceId, line.qty);
  }
  const totals: Record<string, number> = {};
  for (const receipt of receipts) {
    const seen = new Set<string>();
    for (const item of receipt.items) {
      const limit = quantities.get(item.lineInstanceId);
      if (limit === undefined || seen.has(item.lineInstanceId) || !Number.isSafeInteger(item.quantity) || !item.quantity || item.quantity < 0 && !receipt.correctionReason?.trim()) throw Error("Handover history needs review.");
      seen.add(item.lineInstanceId);
      const total = (totals[item.lineInstanceId] ?? 0) + item.quantity;
      if (total < 0 || total > limit) throw Error("Handover history needs review.");
      totals[item.lineInstanceId] = total;
    }
  }
  return Object.fromEntries(Object.entries(totals).filter(([lineInstanceId]) => current.has(lineInstanceId)));
}
