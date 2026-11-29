import { rentalOwnedByAccount } from "./rentalAccount";

export type RequestOperation = "reschedule" | "cancellation" | "handover";

/** Only the existing guarded operation may attach or complete this receipt. */
export async function approvedRequest(ctx: any, booking: any, id: any, operation: RequestOperation, operationKey: string) {
  if (!id) return null;
  const request = await ctx.db.get(id);
  const account = request ? await ctx.db.get(request.accountId) : null;
  const kind = operation === "reschedule" ? "dates" : operation === "cancellation" ? "cancel" : "handover";
  if (!request || request.bookingId !== booking?._id || request.kind !== kind || request.status !== "approved" || !(await rentalOwnedByAccount(ctx, booking, account)))
    throw Error("Choose an approved request for this rental and operation.");
  if (request.execution && (request.execution.operation !== operation || request.execution.operationKey !== operationKey))
    throw Error("The agreed operation has changed. Discuss and approve a new request.");
  return request;
}

export async function startRequest(ctx: any, booking: any, id: any, operation: RequestOperation, operationKey: string) {
  const request = await approvedRequest(ctx, booking, id, operation, operationKey);
  if (!request || request.execution) return request;
  await ctx.db.patch(request._id, { execution: { operation, operationKey, status: "processing", startedAt: Date.now() } });
  return request;
}

export async function finishRequest(ctx: any, booking: any, id: any, operation: RequestOperation, operationKey: string, detail: string) {
  const request = await approvedRequest(ctx, booking, id, operation, operationKey);
  if (!request || request.execution?.status === "applied") return;
  await ctx.db.patch(request._id, { execution: { operation, operationKey, status: "applied", startedAt: request.execution?.startedAt ?? Date.now(), appliedAt: Date.now(), detail } });
}

export function rescheduleRequestKey(start: number, end: number | undefined, keepAgreedPrice: boolean | undefined, reason: string) {
  return JSON.stringify(["reschedule", start, end ?? null, keepAgreedPrice === true, reason.trim()]);
}
export function cancellationRequestKey(bookingId: string, requestId: string) {
  return `cancellation:${bookingId}:${requestId}`;
}

export function handoverRequestKey(lineIndexes: number[], kind: "pickup" | "return", time: string, expectedSnapshot: string) {
  return JSON.stringify(["handover", [...lineIndexes].sort((left, right) => left - right), kind, time, expectedSnapshot]);
}
