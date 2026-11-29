/** Fulfilment amendments never erase a captured charge from a receipt. */
function invoiceLineTitle(line: any) {
  const substitution = line.physicalAllocation?.substitution;
  if (substitution === undefined) return line.title;
  if (!substitution || typeof substitution.originalName !== "string" || !substitution.originalName.trim() || substitution.originalName.length > 200 || typeof substitution.replacementName !== "string" || !substitution.replacementName.trim() || substitution.replacementName.length > 200 || !Number.isSafeInteger(substitution.priceAdjustmentPence)) throw Error("The substitution invoice details need review.");
  const adjustment = substitution.priceAdjustmentPence;
  const difference = adjustment === 0 ? "" : `; ${adjustment > 0 ? "+" : "−"}£${(Math.abs(adjustment) / 100).toFixed(2)} included`;
  return `${line.title} (${substitution.replacementName} instead of ${substitution.originalName}${difference})`;
}

export function rentalBillingLines(b: { lineItems: any[]; removedItems?: any[]; extensionCharges?: any[]; priceAdjustmentCharges?: any[]; returnTime?: string }) {
  return [...b.lineItems, ...(b.extensionCharges ?? []), ...(b.priceAdjustmentCharges ?? []), ...(b.removedItems ?? []).map(l => ({ ...l, title: `${l.title} (removed from kit; original agreed charge)` }))]
    .map(l => ({ title: invoiceLineTitle(l), start: l.start, end: l.end, qty: l.qty, lineTotal: l.lineTotal, ...((l.returnTime === undefined ? b.returnTime : l.returnTime) ? { returnTime: (l.returnTime === undefined ? b.returnTime : l.returnTime) } : {}) }));
}
