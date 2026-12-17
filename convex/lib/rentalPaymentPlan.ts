/** All amounts are integer pence; split payments never create extra refundable value. */
export type PaymentBalance = {
  paymentIntentId: string;
  availablePence: number;
  securityPence: number;
};
export type RefundAllocation = { paymentIntentId: string; amountPence: number };
function validate(payments: PaymentBalance[]) {
  const seen = new Set<string>();
  let available = 0;
  for (const p of payments) {
    if (
      !p.paymentIntentId ||
      seen.has(p.paymentIntentId) ||
      ![p.availablePence, p.securityPence].every(
        (n) => Number.isSafeInteger(n) && n >= 0,
      )
    )
      throw Error("Invalid rental payment balance");
    available += p.availablePence;
    if (!Number.isSafeInteger(available))
      throw Error("Invalid rental payment balance");
    seen.add(p.paymentIntentId);
  }
}

/** Admin cancellation can split only captured rental value; refundable security is always returned separately. */
export function adminCancellationPaymentPlan(
  choice:"refund"|"credit"|"split"|"no_refund",
  payments:PaymentBalance[],
  restoredCreditPence:number,
  requestedRefundPence?:number,
  requestedCreditPence?:number,
) {
  validate(payments);
  if(!Number.isSafeInteger(restoredCreditPence)||restoredCreditPence<0||
    requestedRefundPence!==undefined&&(!Number.isSafeInteger(requestedRefundPence)||requestedRefundPence<0)||
    requestedCreditPence!==undefined&&(!Number.isSafeInteger(requestedCreditPence)||requestedCreditPence<0))throw Error("Invalid admin cancellation amount.");
  if(choice==="refund"&&requestedCreditPence!==undefined||choice==="credit"&&requestedRefundPence!==undefined||choice==="split"&&(requestedRefundPence===undefined||requestedCreditPence===undefined)||choice==="no_refund"&&(requestedRefundPence!==undefined||requestedCreditPence!==undefined))throw Error("Settlement amounts do not match the selected choice.");
  const securityAllocations=payments.map(p=>({paymentIntentId:p.paymentIntentId,amountPence:Math.min(p.availablePence,p.securityPence)})).filter(a=>a.amountPence>0);
  const securityPence=securityAllocations.reduce((sum,a)=>sum+a.amountPence,0);
  const rentalAvailablePence=payments.reduce((sum,p)=>sum+Math.max(0,p.availablePence-Math.min(p.availablePence,p.securityPence)),0);
  const rentalRefundPence=choice==="credit"||choice==="no_refund"?0:requestedRefundPence??rentalAvailablePence;
  const cashCreditPence=choice==="refund"||choice==="no_refund"?0:requestedCreditPence??rentalAvailablePence;
  if(rentalRefundPence+cashCreditPence>rentalAvailablePence)throw Error("Card refund and account credit exceed the captured rental balance after refundable security.");
  if(choice==="split"&&(rentalRefundPence<=0||cashCreditPence<=0))throw Error("A split settlement needs both a card refund and account credit.");
  if(choice==="refund"&&requestedRefundPence===0&&rentalAvailablePence>0||choice==="credit"&&requestedCreditPence===0&&rentalAvailablePence>0)throw Error("Choose a positive amount or use the signed-terms cancellation path for no rental refund.");
  const rentalAllocations=rentalRefundPence>0?rentalRefundPlan(payments,rentalRefundPence):[];
  const combined=new Map<string,number>();
  for(const a of [...securityAllocations,...rentalAllocations])combined.set(a.paymentIntentId,(combined.get(a.paymentIntentId)??0)+a.amountPence);
  const allocations=[...combined].map(([paymentIntentId,amountPence])=>({paymentIntentId,amountPence}));
  if(allocations.some(a=>a.amountPence>payments.find(p=>p.paymentIntentId===a.paymentIntentId)!.availablePence))throw Error("A cancellation refund exceeds the verified amount captured on its payment.");
  return {allocations,securityRefundPence:securityPence,rentalRefundPence,refundPence:securityPence+rentalRefundPence,cashCreditPence,creditPence:cashCreditPence+restoredCreditPence,rentalAvailablePence};
}
export function rentalRefundPlan(
  payments: PaymentBalance[],
  amountPence: number,
): RefundAllocation[] {
  validate(payments);
  if (!Number.isSafeInteger(amountPence) || amountPence <= 0)
    throw Error("Invalid refund amount");
  let left = amountPence;
  const allocations: RefundAllocation[] = [];
  for (const p of payments) {
    const amount = Math.min(
      left,
      Math.max(0, p.availablePence - p.securityPence),
    );
    if (amount > 0)
      allocations.push({
        paymentIntentId: p.paymentIntentId,
        amountPence: amount,
      });
    left -= amount;
  }
  if (left > 0)
    throw Error(
      "The available rental payment is lower than the requested refund. Check existing provider refunds before proceeding.",
    );
  return allocations;
}
export function cancellationPaymentPlan(
  kind: "full_refund" | "store_credit" | "no_refund",
  payments: PaymentBalance[],
  restoredCreditPence: number,
) {
  validate(payments);
  if (!["full_refund", "store_credit", "no_refund"].includes(kind))
    throw Error("Invalid cancellation settlement");
  if (!Number.isSafeInteger(restoredCreditPence) || restoredCreditPence < 0)
    throw Error("Invalid restored credit");
  const allocations = payments
    .map((p) => ({
      paymentIntentId: p.paymentIntentId,
      amountPence:
        kind === "full_refund"
          ? p.availablePence
          : Math.min(p.availablePence, p.securityPence),
    }))
    .filter((p) => p.amountPence > 0);
  const refundPence = allocations.reduce((n, p) => n + p.amountPence, 0),
    available = payments.reduce((n, p) => n + p.availablePence, 0);
  const creditPence =
    (kind === "store_credit" ? available - refundPence : 0) +
    (kind === "no_refund" ? 0 : restoredCreditPence);
  if (!Number.isSafeInteger(creditPence))
    throw Error("Invalid restored credit");
  return {
    allocations,
    refundPence,
    creditPence,
  };
}
export function securityReturnPlan(
  payments: { paymentIntentId: string; securityPence: number }[],
  refundPence: number,
): RefundAllocation[] {
  validate(payments.map((p) => ({ ...p, availablePence: p.securityPence })));
  if (!Number.isSafeInteger(refundPence) || refundPence < 0)
    throw Error("Invalid security refund");
  let left = refundPence;
  const allocations: RefundAllocation[] = [];
  for (const p of payments) {
    const amount = Math.min(left, p.securityPence);
    if (amount > 0)
      allocations.push({
        paymentIntentId: p.paymentIntentId,
        amountPence: amount,
      });
    left -= amount;
  }
  if (left > 0)
    throw Error("Security refund exceeds captured security payments");
  return allocations;
}

/** Confirmed provider receipts only; a partially failed job may still have successful parts. */
export function confirmedRentalRefundPence(
  jobs: {
    amountPence: number;
    status: string;
    parts?: { status: string; amountPence: number; stripeRefundId?: string }[];
  }[],
) {
  let total = 0;
  const refundIds = new Set<string>();
  for (const job of jobs) {
    if (!Number.isSafeInteger(job.amountPence) || job.amountPence <= 0)
      throw Error("Refund history has invalid amounts; review it before continuing.");
    let confirmed = 0;
    if (job.parts) {
      for (const part of job.parts) {
        if (part.stripeRefundId !== undefined) {
          if (typeof part.stripeRefundId !== "string" || !part.stripeRefundId.trim() || refundIds.has(part.stripeRefundId))
            throw Error("Refund history has duplicate or invalid provider receipts; review it before continuing.");
          refundIds.add(part.stripeRefundId);
        }
        if (part.status !== "succeeded") continue;
        if (!Number.isSafeInteger(part.amountPence) || part.amountPence <= 0)
          throw Error("Refund history has invalid amounts; review it before continuing.");
        confirmed += part.amountPence;
        if (!Number.isSafeInteger(confirmed) || confirmed > job.amountPence)
          throw Error("Refund history exceeds the recorded request; review it before continuing.");
      }
    } else if (job.status === "succeeded") {
      confirmed = job.amountPence;
    }
    total += confirmed;
    if (!Number.isSafeInteger(total))
      throw Error("Refund history has invalid amounts; review it before continuing.");
  }
  return total;
}
