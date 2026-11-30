export function rentalOnlyRefundEvidence(rows: any[], bookingId: unknown, accountId: unknown) {
  const evidence: Array<{ paymentIntentId: string; refundId: string; amountPence: number }> = [];
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    if (row.bookingId !== bookingId || row.status !== "succeeded" || row.refundAmbiguity || row.allocationPolicy !== "rental_only_v1" ||
        row.expectedAccountId && row.expectedAccountId !== accountId || !Array.isArray(row.allocations) ||
        !Array.isArray(row.parts) || !Array.isArray(row.refundReceipts) || !Number.isSafeInteger(row.amountPence) ||
        row.amountPence <= 0 || row.allocations.reduce((sum: number, item: any) => sum + item.amountPence, 0) !== row.amountPence ||
        row.allocations.length !== row.parts.length) continue;
    const provenParts: Array<{ paymentIntentId: string; refundId: string; amountPence: number }> = [];
    for (const part of row.parts) {
      const allocation = row.allocations.filter((item: any) => item.paymentIntentId === part.paymentIntentId);
      const receipt = row.refundReceipts.filter((item: any) => item.paymentIntentId === part.paymentIntentId && item.stripeRefundId === part.stripeRefundId && item.attemptKey === part.attemptKey);
      if (part.status !== "succeeded" || typeof part.stripeRefundId !== "string" || !part.stripeRefundId ||
          typeof part.paymentIntentId !== "string" || !Number.isSafeInteger(part.amountPence) || part.amountPence <= 0 ||
          allocation.length !== 1 || allocation[0].amountPence !== part.amountPence || receipt.length !== 1 ||
          receipt[0].status !== "succeeded" || receipt[0].amountPence !== part.amountPence) break;
      provenParts.push({ paymentIntentId: part.paymentIntentId, refundId: part.stripeRefundId, amountPence: part.amountPence });
    }
    if (provenParts.length !== row.allocations.length || new Set(provenParts.map(item => item.paymentIntentId)).size !== provenParts.length || new Set(provenParts.map(item => item.refundId)).size !== provenParts.length) continue;
    for (const item of provenParts) {
      if (seen.has(item.refundId)) duplicates.add(item.refundId);
      seen.add(item.refundId);
      evidence.push(item);
    }
  }
  return evidence.filter(item => !duplicates.has(item.refundId));
}
