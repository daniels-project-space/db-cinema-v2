import { securityReturnPlan } from "./rentalPaymentPlan";
import { returnedRefundBalance } from "./failedRefundBalance";

// Observation only: this module must never write a receipt or create a refund.
type Allocation = { paymentIntentId: string; amountPence: number };
type Receipt = Allocation & { stripeRefundId?: string; approvalRequestId?: string; attemptKey?: string; failureBalanceTransactionId?: string };
type State = "not_due" | "succeeded" | "pending" | "failed" | "unobserved" | "unavailable";
type Result = { state: State; expectedPence: number; confirmedPence: number };
const MAX_ALLOCATION_ROWS = 100;
const MAX_PROVIDER_REFUNDS = 100;
// The caller uses a Stripe client with a 1.5 second request timeout and no
// retries. Twelve sequential calls therefore stay below the review deadline.
const MAX_PROVIDER_REQUESTS = 12;
type Budget = { used: number };
function reserveRequest(budget: Budget) {
  if (++budget.used > MAX_PROVIDER_REQUESTS) throw Error("Provider observation requires manual review");
}

function paymentId(refund: any) { return typeof refund?.payment_intent === "string" ? refund.payment_intent : refund?.payment_intent?.id; }
function sameIdentity(refund: any, bookingId: string, allocation: Allocation, attemptKey: string | undefined, capturedHold: boolean) {
  const metadata = refund?.metadata ?? {};
  return metadata.dbc_deposit_return_booking === bookingId && metadata.dbc_deposit_return_source === allocation.paymentIntentId &&
    metadata.dbc_deposit_return_pence === String(allocation.amountPence) &&
    (metadata.dbc_deposit_return_attempt || undefined) === attemptKey &&
    (metadata.dbc_deposit_return_type || undefined) === (capturedHold ? "captured_hold" : undefined);
}
function matches(refund: any, bookingId: string, allocation: Allocation, attemptKey: string | undefined, capturedHold: boolean) {
  return typeof refund?.id === "string" && /^re_[A-Za-z0-9_]+$/.test(refund.id) &&
    paymentId(refund) === allocation.paymentIntentId && refund.amount === allocation.amountPence && refund.currency === "gbp" &&
    sameIdentity(refund, bookingId, allocation, attemptKey, capturedHold);
}
function validPlan(expectedPence: number, allocations: Allocation[], receipts: Receipt[], history: Receipt[]) {
  if (!Number.isSafeInteger(expectedPence) || expectedPence < 0 || !Array.isArray(allocations) || !Array.isArray(receipts) || !Array.isArray(history) ||
      allocations.length > MAX_ALLOCATION_ROWS || receipts.length > MAX_ALLOCATION_ROWS || history.length > MAX_ALLOCATION_ROWS) return false;
  const amounts = new Map<string, number>();
  for (const row of allocations) {
    if (!row || typeof row.paymentIntentId !== "string" || !row.paymentIntentId || amounts.has(row.paymentIntentId) || !Number.isSafeInteger(row.amountPence) || row.amountPence <= 0) return false;
    amounts.set(row.paymentIntentId, row.amountPence);
  }
  if ([...amounts.values()].reduce((sum, amount) => sum + amount, 0) !== expectedPence) return false;
  const seen = new Set<string>();
  for (const row of receipts) {
    if (!row || seen.has(row.paymentIntentId) || amounts.get(row.paymentIntentId) !== row.amountPence) return false;
    seen.add(row.paymentIntentId);
  }
  return history.every(row => row && amounts.get(row.paymentIntentId) === row.amountPence && typeof row.stripeRefundId === "string" && !!row.stripeRefundId);
}
async function lookup(provider: any, bookingId: string, row: Receipt, capturedHold: boolean, budget: Budget, pages: Map<string, any[]>): Promise<{ state: State; refund?: any }> {
  if (row.approvalRequestId && !row.stripeRefundId) {
    if (!/^apreq_[A-Za-z0-9]+$/.test(row.approvalRequestId)) return { state: "unavailable" };
    reserveRequest(budget);
    const approval = await provider.rawRequest("GET", `/v2/core/approval_requests/${row.approvalRequestId}`, undefined, { apiVersion: "2026-08-26.preview" });
    if (approval?.id !== row.approvalRequestId || approval.object !== "v2.core.approval_request" || approval.action !== "refund.create") return { state: "unavailable" };
    if (approval.status !== "succeeded") return { state: ["rejected", "expired", "failed", "canceled"].includes(approval.status) ? "failed" : approval.status === "pending" ? "pending" : "unavailable" };
    const result = approval.status_details?.succeeded?.result;
    if (result?.object !== "refund" || typeof result.id !== "string") return { state: "unavailable" };
    row = { ...row, stripeRefundId: result.id };
  }
  let refund: any;
  if (row.stripeRefundId) {
    reserveRequest(budget);
    refund = await provider.refunds.retrieve(row.stripeRefundId);
    if (refund?.id !== row.stripeRefundId || !matches(refund, bookingId, row, row.attemptKey, capturedHold)) return { state: "unavailable" };
  }
  let candidates = pages.get(row.paymentIntentId);
  if (!candidates) {
    reserveRequest(budget);
    const page = await provider.refunds.list({ payment_intent: row.paymentIntentId, limit: MAX_PROVIDER_REFUNDS });
    if (!Array.isArray(page?.data) || page.data.length > MAX_PROVIDER_REFUNDS || page.has_more !== false) return { state: "unavailable" };
    candidates = page.data;
    pages.set(row.paymentIntentId, candidates!);
  }
  const found = candidates!.filter(candidate => sameIdentity(candidate, bookingId, row, row.attemptKey, capturedHold));
  if (found.some(candidate => !matches(candidate, bookingId, row, row.attemptKey, capturedHold)) || found.length > 1) return { state: "unavailable" };
  if (!found.length) return { state: row.stripeRefundId ? "unavailable" : "unobserved" };
  if (refund && (found[0].id !== refund.id || found[0].status !== refund.status)) return { state: "unavailable" };
  refund ??= found[0];
  if (refund.status === "succeeded") return { state: "succeeded", refund };
  if (refund.status === "failed" || refund.status === "canceled") return { state: "failed", refund };
  if (refund.status === "pending" || refund.status === "requires_action") return { state: "pending", refund };
  return { state: "unavailable" };
}
async function observeGroup(provider: any, bookingId: string, expectedPence: number, allocations: Allocation[], receipts: Receipt[], history: Receipt[], capturedHold: boolean, budget: Budget, pages: Map<string, any[]>): Promise<Result> {
  const unavailable = (): Result => ({ state: "unavailable", expectedPence: Number.isSafeInteger(expectedPence) && expectedPence >= 0 ? expectedPence : 0, confirmedPence: 0 });
  if (!validPlan(expectedPence, allocations, receipts, history)) return unavailable();
  if (!expectedPence) return { state: "not_due", expectedPence: 0, confirmedPence: 0 };
  let confirmedPence = 0, anyFailed = false, anyPending = false, anyUnobserved = false;
  try {
    const refundIds = new Set<string>();
    for (const old of history) {
      if (!old.stripeRefundId || refundIds.has(old.stripeRefundId) || !old.failureBalanceTransactionId) return unavailable();
      refundIds.add(old.stripeRefundId);
      const observed = await lookup(provider, bookingId, old, capturedHold, budget, pages);
      if (observed.state !== "failed" || !observed.refund) return unavailable();
      reserveRequest(budget);
      const returned = await returnedRefundBalance(provider, observed.refund);
      if (returned.id !== old.failureBalanceTransactionId) return unavailable();
    }
    for (const allocation of allocations) {
      const current = receipts.find(row => row.paymentIntentId === allocation.paymentIntentId);
      if (!current) { anyUnobserved = true; continue; }
      const observed = await lookup(provider, bookingId, current, capturedHold, budget, pages);
      if (observed.refund?.id && refundIds.has(observed.refund.id)) return unavailable();
      if (observed.refund?.id) refundIds.add(observed.refund.id);
      if (observed.state === "unavailable") return unavailable();
      if (observed.state === "failed") anyFailed = true;
      else if (observed.state === "pending") anyPending = true;
      else if (observed.state === "unobserved") anyUnobserved = true;
      else if (observed.state === "succeeded") confirmedPence += allocation.amountPence;
    }
  } catch { return unavailable(); }
  return { state: anyFailed ? "failed" : anyUnobserved ? "unobserved" : anyPending ? "pending" : confirmedPence === expectedPence ? "succeeded" : "unavailable", expectedPence, confirmedPence };
}
export async function observeReturnRefunds(provider: any, bookingId: string, booking: any) {
  try {
    const decision = booking?.returnDecision;
    if (!decision) return null;
    // getForRefund projects an absent booking-level amount as zero. Only the
    // frozen decision proves the amount retained for this return.
    const savedKept = decision.depositKept;
    const cashKnown = decision.legacyRefundTracked === true ||
      (typeof booking.depositAmount === "number" && Number.isFinite(booking.depositAmount) &&
       typeof savedKept === "number" && Number.isFinite(savedKept) &&
       booking.depositAmount >= 0 && savedKept >= 0 && savedKept <= booking.depositAmount);
    const cashPence = decision.legacyRefundTracked ? decision.legacyRefundPence : cashKnown ? Math.round(Math.max(0, booking.depositAmount - savedKept) * 100) : NaN;
    const cashAllocations = securityReturnPlan(booking.paymentSources ?? [], cashPence);
    const holdAllocations: Allocation[] = decision.capturedHoldRefunds ?? [];
    const holdPence = Array.isArray(decision.capturedHoldRefunds) ? holdAllocations.reduce((sum, row) => sum + row.amountPence, 0) : NaN;
    const budget = { used: 0 };
    const pages = new Map<string, any[]>();
    const cash = await observeGroup(provider, bookingId, cashPence, cashAllocations, booking.depositReturnReceipts ?? [], booking.depositReturnReceiptHistory ?? [], false, budget, pages);
    const capturedHold = await observeGroup(provider, bookingId, holdPence, holdAllocations, booking.depositHoldReturnReceipts ?? [], booking.depositHoldReturnReceiptHistory ?? [], true, budget, pages);
    return { cash, capturedHold, checkedAt: Date.now(), stale: false };
  } catch {
    return { cash: { state: "unavailable" as const, expectedPence: 0, confirmedPence: 0 }, capturedHold: { state: "unavailable" as const, expectedPence: 0, confirmedPence: 0 }, checkedAt: Date.now(), stale: false };
  }
}

/** Include all inputs that can change the meaning of an observation during provider reads. */
export function returnRefundObservationSnapshot(booking: any): string {
  return JSON.stringify([booking?.controlsSnapshot ?? null, booking?.returnDecision ?? null, booking?.paymentSources ?? null,
    booking?.depositAmount ?? null, booking?.depositKept ?? null, booking?.depositRefundAmount ?? null,
    booking?.depositReturnReceipts ?? [], booking?.depositReturnReceiptHistory ?? [],
    booking?.depositHoldReturnReceipts ?? [], booking?.depositHoldReturnReceiptHistory ?? []]);
}
