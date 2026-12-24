import type Stripe from "stripe";

/** Evidence must be recent when the new attempt is atomically reserved. */
export function validReturnedRefundBalance(id: unknown, verifiedAt: unknown, now: number): boolean {
  return typeof id === "string" && /^txn_[A-Za-z0-9]+$/.test(id) &&
    Number.isSafeInteger(verifiedAt) && (verifiedAt as number) <= now + 5_000 && (verifiedAt as number) >= now - 120_000;
}

/** Read the exact balance return before authorizing a replacement refund. */
export async function returnedRefundBalance(client: Stripe, refund: Stripe.Refund): Promise<{ id: string; verifiedAt: number }> {
  const value = refund.failure_balance_transaction;
  const id = typeof value === "string" ? value : value?.id;
  if (!id || !/^txn_[A-Za-z0-9]+$/.test(id))
    throw Error("Returned funds are not confirmed in the Stripe balance. Reconcile this refund before retrying.");
  const balance = await client.balanceTransactions.retrieve(id);
  if (!balance) throw Error("Returned funds are not confirmed in the Stripe balance. Reconcile this refund before retrying.");
  const source = typeof balance.source === "string" ? balance.source : balance.source?.id;
  if (!Number.isSafeInteger(refund.amount) || refund.amount <= 0 || balance.id !== id || source !== refund.id || balance.type !== "refund_failure" ||
      balance.currency !== refund.currency || balance.amount !== refund.amount || balance.status !== "available")
    throw Error("Returned funds are not confirmed in the Stripe balance. Reconcile this refund before retrying.");
  return { id, verifiedAt: Date.now() };
}
