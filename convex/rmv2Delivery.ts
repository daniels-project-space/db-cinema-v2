import { query, internalQuery } from "./_generated/server";
import { mutation, internalMutation } from "./fencedMutations";
import { v } from "convex/values";
import { assertAdmin, checkAdminToken } from "./adminAuth";
import { queueRmv2Sync, resolveRmv2SyncIncidentNotifications, rmv2SyncIncidentNotifications, type Rmv2SyncIncidentStage } from "./lib/rmv2SyncQueue";
import { queueOwnerNotification } from "./lib/adminPush";
import { accountForRental, belongsToRentalAccount } from "./lib/rentalAccount";
import { postRentalMessage } from "./lib/rentalChat";
import { internal } from "./_generated/api";
import { swapConfirmationReady } from "../shared/swapConfirmationReadiness";
import { rentalVerificationSourceAllowed } from "./lib/renterRentalActionGate";
import { isPaidPendingVerificationBooking, paidPendingVerificationTimestampInvalid } from "../shared/renterRentalActionGate";
import { openStockQuarantine, stockQuarantineEnabled } from "./lib/sharedStockQuarantine";

function swapConfirmationDetail(swap: any) {
  const changes = Array.isArray(swap.changes) && swap.changes.length
    ? swap.changes
    : [{ oldLine: swap.oldLine, newLine: swap.newLine }];
  return changes.map((change: any) => {
    const oldLine = change.oldLine;
    if (change.action === "remove" || !change.newLine) {
      return `${oldLine?.qty ?? 1} × ${oldLine?.title ?? "Rental item"} → removed`;
    }
    return `${oldLine?.qty ?? 1} × ${oldLine?.title ?? "Rental item"} → ${change.newLine.qty ?? oldLine?.qty ?? 1} × ${change.newLine.title ?? "Replacement item"}`;
  }).join("; ").slice(0, 1200);
}

const rmv2RetryingBody = "The rental update is retrying. Check shared availability before handover.";
const rmv2ExhaustedBody = "Automatic retries are exhausted. Check the rental and shared availability before handover.";
const legacyRmv2StatusBodies = new Set([
  "The rental update is still syncing. We are retrying; check shared availability before handover.",
  "This rental has not synced. Check the rental and shared availability before handover.",
]);

function splitRmv2IncidentBody(body: string | undefined) {
  const details: string[] = [];
  let status: string | undefined;
  for (let part of (body ?? "").split(/\n\n+/).map((value) => value.trim()).filter(Boolean)) {
    if (part === rmv2RetryingBody || part === rmv2ExhaustedBody || legacyRmv2StatusBodies.has(part)) {
      status = part;
      continue;
    }
    if (part.endsWith(" The rental update is still retrying.")) {
      part = part.slice(0, -" The rental update is still retrying.".length).trim();
      status = rmv2RetryingBody;
    } else if (part.endsWith(" Automatic retries are exhausted.")) {
      part = part.slice(0, -" Automatic retries are exhausted.".length).trim();
      status = rmv2ExhaustedBody;
    }
    if (part && !details.includes(part)) details.push(part);
  }
  return { details, status };
}

function mergeRmv2IncidentBody(existingBodies: Array<string | undefined>, alertBody: string, genericAlert: boolean, status?: string) {
  const priorBodies = existingBodies.map(splitRmv2IncidentBody);
  const next = genericAlert ? { details: [], status: alertBody } : splitRmv2IncidentBody(alertBody);
  const details: string[] = [];
  for (const prior of priorBodies) for (const detail of prior.details) if (!details.includes(detail)) details.push(detail);
  for (const detail of next.details) if (!details.includes(detail)) details.push(detail);
  const stageStatus = status ?? next.status;
  const statusSuffix = stageStatus ? `\n\n${stageStatus}` : "";
  const detailsText = details.join("\n\n").slice(0, Math.max(0, 1200 - statusSuffix.length));
  return `${detailsText}${detailsText ? statusSuffix : stageStatus ?? ""}`.slice(0, 1200);
}

async function upsertRmv2SyncIncidentAlert(ctx: any, booking: any, incidentGeneration: number, account: any, alert: { eventKey: string; title: string; body: string }, stage: Rmv2SyncIncidentStage) {
  const { rows, allRows, canonical } = await rmv2SyncIncidentNotifications(ctx, booking._id, incidentGeneration, stage);
  const isStageStatus = stage !== "initial";
  const stageStatus = stage === "attention" ? rmv2ExhaustedBody : stage === "retrying" ? rmv2RetryingBody : undefined;
  const body = mergeRmv2IncidentBody(allRows.map(row => row.body), alert.body, isStageStatus, stageStatus);
  if (!canonical) {
    await queueOwnerNotification(ctx, { eventKey: alert.eventKey, kind: "checkout_failure", ...(account ? { accountId: account._id } : {}), bookingId: booking._id, title: alert.title, body });
    return;
  }
  const managerPayload = canonical.managerPayload
    ? (() => { try { return JSON.stringify({ ...JSON.parse(canonical.managerPayload), title: alert.title, body }); } catch { return undefined; } })()
    : undefined;
  await ctx.db.patch(canonical._id, { title: alert.title, body, ...(managerPayload ? { managerPayload } : {}) });
  for (const duplicate of rows) {
    if (duplicate._id === canonical._id) continue;
    await ctx.db.patch(duplicate._id, { read: true, ...(duplicate.managerStatus === "queued" ? { managerStatus: "skipped" } : {}), ...(duplicate.telegramStatus === "queued" ? { telegramStatus: "skipped" } : {}) });
  }
}

function localStockReviewRequired(booking: any) {
  const stockStatus = booking.checkoutLocalStockStatus;
  return stockStatus !== "allocated_local" &&
    (booking.rmv2SyncError === "local_stock_review" || stockStatus === "capacity_conflict" || stockStatus === "unknown");
}

export const due = internalQuery({ args: {}, handler: async ctx => (await ctx.db.query("bookings").withIndex("by_rmv2_sync_due", q => q.eq("rmv2SyncStatus", "pending").lte("rmv2SyncDueAt", Date.now())).take(50)).filter((booking:any)=>!booking.activeDateStockTransferId).slice(0,10) });
export const internalStatus = internalQuery({ args: { bookingId: v.id("bookings") }, handler: async (ctx, { bookingId }) => {
  const b = await ctx.db.get(bookingId);
  return b ? { status: b.rmv2SyncStatus ?? "unknown", revision: b.rmv2Revision ?? 0, deliveredRevision: b.rmv2DeliveredRevision ?? null } : null;
} });
export const claim = internalMutation({ args: { bookingId: v.id("bookings"), revision: v.number() }, handler: async (ctx, args) => {
  const b = await ctx.db.get(args.bookingId);
  if (!b || b.rmv2Revision !== args.revision || b.rmv2SyncStatus !== "pending" || (b.rmv2SyncLeaseUntil ?? 0) > Date.now() || (b.rmv2SyncDueAt ?? 0) > Date.now()) return null;
  const generation = (b.rmv2SyncLeaseGeneration ?? 0) + 1;
  if (!Number.isSafeInteger(generation) || generation < 1) throw Error("Invalid delivery lease generation");
  const leaseUntil = Date.now() + 60000;
  await ctx.db.patch(b._id, { rmv2SyncLeaseUntil: leaseUntil, rmv2SyncDueAt: leaseUntil, rmv2SyncLeaseGeneration: generation });
  return { generation };
} });
export const record = internalMutation({ args: { bookingId: v.id("bookings"), revision: v.number(), generation: v.number(), ok: v.boolean(), reason: v.optional(v.string()), stockReviewFingerprint: v.optional(v.string()), deferred: v.optional(v.boolean()), stockAcknowledgement:v.optional(v.union(v.object({swapId:v.id("rental_item_swaps"),managerRequestId:v.string(),fingerprint:v.string(),executionKey:v.string(),bookingRevision:v.number()}),v.object({kind:v.literal("booking_confirmation"),managerRequestId:v.string(),fingerprint:v.string(),executionKey:v.string(),bookingRevision:v.number()}))), paidPendingStockAcknowledgement:v.optional(v.object({bookingId:v.id("bookings"),bookingRevision:v.number(),outcome:v.union(v.literal("execution_started"),v.literal("converted")),holdsStock:v.boolean()})) }, handler: async (ctx, args) => {
  const booking = await ctx.db.get(args.bookingId);
  if (!booking || (booking.rmv2Revision ?? 0) !== args.revision || booking.rmv2DeliveredRevision === args.revision || booking.rmv2SyncStatus !== "pending" || booking.rmv2SyncLeaseGeneration !== args.generation || typeof booking.rmv2SyncLeaseUntil !== "number") return;
  const paidStockAck = args.paidPendingStockAcknowledgement;
  const incidentGeneration = booking.rmv2SyncIncidentGeneration ?? Math.max(1, booking.rmv2Revision ?? args.revision);
  const paidPendingVerification = isPaidPendingVerificationBooking(booking);
  if (args.ok && paidPendingVerificationTimestampInvalid(booking)) throw Error("The paid checkout timestamp needs reconciliation before delivery.");
  if (args.ok && paidPendingVerification && !paidStockAck)
    throw Error("The paid Rental Manager stock acknowledgement is required before this revision can be delivered.");
  if (paidStockAck && (!paidPendingVerification || paidStockAck.bookingId !== booking._id || paidStockAck.bookingRevision !== args.revision || (paidStockAck.outcome === "execution_started" ? paidStockAck.holdsStock !== true : paidStockAck.holdsStock !== false)))
    throw Error("The paid Rental Manager stock acknowledgement does not match this booking revision.");
  if(args.deferred){
    if(!args.ok||args.stockAcknowledgement||paidStockAck)throw Error("A deferred stock update cannot acknowledge a receipt.");
    await ctx.db.patch(booking._id,{rmv2SyncStatus:"pending",rmv2SyncDueAt:Date.now()+15*60_000,rmv2SyncError:args.reason?.slice(0,100)??"stock_claim_pending",rmv2SyncLeaseUntil:undefined});
    return;
  }
  if (args.ok) {
    if(args.stockAcknowledgement){
      const ack=args.stockAcknowledgement;
      if("kind" in ack){
        const receipt=await ctx.db.query("booking_stock_claims").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).unique();
        if(!receipt||receipt.state!=="applied"||receipt.acknowledgedAt||receipt.bookingRevision!==ack.bookingRevision||receipt.managerRequestId!==ack.managerRequestId||receipt.fingerprint!==ack.fingerprint||ack.executionKey!==`booking_execution_${booking._id}`)throw Error("Stock acknowledgement needs reconciliation.");
        await ctx.db.patch(receipt._id,{acknowledgedAt:Date.now(),updatedAt:Date.now()});
      }else{
        const receipt=await ctx.db.query("swap_stock_applied_receipts").withIndex("by_swap",q=>q.eq("swapId",ack.swapId)).unique();
        if(!receipt||receipt.bookingId!==booking._id||receipt.deliveryState!=="pending"||receipt.bookingRevision!==ack.bookingRevision||receipt.managerRequestId!==ack.managerRequestId||receipt.fingerprint!==ack.fingerprint||receipt.executionKey!==ack.executionKey)throw Error("Stock acknowledgement needs reconciliation.");
        const swap=await ctx.db.get(ack.swapId);
        if(!swap||swap.bookingId!==booking._id||booking.activeItemSwapId!==swap._id)throw Error("The equipment change fence needs reconciliation.");
        await ctx.db.patch(receipt._id,{deliveryState:"acknowledged",acknowledgedAt:Date.now(),auditInitializedAt:Date.now(),auditDueAt:Date.now()+3600000});
        const account=await ctx.db.get(swap.accountId);
        const safe=receipt.stockRisk!==true&&swapConfirmationReady(booking)&&await rentalVerificationSourceAllowed(ctx,booking)&&!booking.cancellationDecision&&!booking.returnDecision&&!!account&&account.blockedAt==null&&belongsToRentalAccount(booking,account);
        if(!safe){
          await queueOwnerNotification(ctx,{eventKey:`swap-acknowledgement-review:${swap._id}`,kind:"checkout_failure",accountId:swap.accountId,bookingId:booking._id,title:"Equipment change needs review",body:"Rental Manager confirmed the stock change, but the rental or account changed. The rental remains locked; review verification and inventory before handover."});
        }else if(["applied","refund_pending"].includes(swap.status)){
          if(swap.status==="applied")await ctx.db.patch(booking._id,{activeItemSwapId:undefined});
          await ctx.db.patch(receipt._id,{confirmationSentAt:Date.now()});
          const detail=`${swapConfirmationDetail(swap)}.${swap.status==="refund_pending"?" Your refund is being processed.":""}`;
          await postRentalMessage(ctx,{accountId:swap.accountId,bookingId:booking._id,sender:"system",text:`Your equipment change is confirmed: ${detail}`});
          await ctx.scheduler.runAfter(0,internal.notify.changeEmail,{bookingId:booking._id,expectedAccountId:swap.accountId,kind:"equipment updated",detail});
        }
      }
    }
    if(!args.stockAcknowledgement&&booking.status==="pending_verification"&&booking.activeItemSwapId){
      const swap=await ctx.db.get(booking.activeItemSwapId);
      const receipt=swap?await ctx.db.query("swap_stock_applied_receipts").withIndex("by_swap",q=>q.eq("swapId",swap._id)).unique():null;
      if(swap&&receipt?.deliveryState==="pending")await queueOwnerNotification(ctx,{eventKey:`swap-acknowledgement-review:${swap._id}`,kind:"checkout_failure",accountId:swap.accountId,bookingId:booking._id,title:"Equipment change needs review",body:"Verification changed while the stock change was being confirmed. The rental remains locked; review verification and inventory before handover."});
    }
    if(!args.stockAcknowledgement&&booking.status==="confirmed"&&booking.activeItemSwapId){
      const receipt=await ctx.db.query("swap_stock_applied_receipts").withIndex("by_swap",q=>q.eq("swapId",booking.activeItemSwapId!)).unique();
      if(receipt?.deliveryState==="acknowledged")await ctx.db.patch(receipt._id,{auditDueAt:Date.now(),auditAttempts:0});
    }
    await ctx.db.patch(booking._id, {
      rmv2DeliveredRevision: args.revision,
      rmv2SyncStatus: "delivered",
      rmv2SyncDeliveredAt: Date.now(),
      rmv2SyncError: undefined,
      rmv2SyncLeaseUntil: undefined,
      ...(booking.status === "pending_verification" && booking.verificationProvider === "didit" && booking.verificationConfirmationIssue === "manager_capacity_conflict" && paidStockAck
        ? { verificationConfirmationIssue: undefined }
        : {}),
    });
    await resolveRmv2SyncIncidentNotifications(ctx, booking._id, incidentGeneration);
    if(args.stockAcknowledgement){
      const remaining=await ctx.db.query("swap_stock_applied_receipts").withIndex("by_booking_delivery",q=>q.eq("bookingId",booking._id).eq("deliveryState","pending")).first();
      if(remaining)await queueRmv2Sync(ctx,booking._id);
    }
    return;
  }
  const attempts = (booking.rmv2SyncAttempts ?? 0) + 1;
  const failureReason = args.reason?.slice(0, 100) ?? "delivery_failed";
  await ctx.db.patch(booking._id, { rmv2SyncAttempts: attempts, rmv2SyncStatus: attempts >= 12 ? "attention" : "pending", rmv2SyncDueAt: Date.now() + Math.min(3600000, 30000 * 2 ** Math.min(attempts, 7)), rmv2SyncError: failureReason, rmv2SyncLeaseUntil: undefined });
  const alerts: Array<{ alert: { eventKey: string; title: string; body: string }; stage: Rmv2SyncIncidentStage }> = [];
  if (args.reason === "stock_reconciliation_needs_review") {
    if (stockQuarantineEnabled()) await openStockQuarantine(ctx, booking._id, args.revision, args.stockReviewFingerprint);
    alerts.push({ stage: "initial", alert: { eventKey: `rental-stock-reconciliation:${booking._id}:${incidentGeneration}`, title: "Rental stock needs review", body: "The rental and stock records could not be reconciled. Check both systems before handover; stock protection is not confirmed." } });
  }
  if (args.reason === "paid_pending_stock_capacity_conflict" && booking.status === "pending_verification" && typeof booking.checkoutPaidAt === "number") {
    if (booking.verificationProvider === "didit") await ctx.db.patch(booking._id, { verificationConfirmationIssue: "manager_capacity_conflict" });
    alerts.push({ stage: "initial", alert: { eventKey: `paid-stock-capacity-conflict:${booking._id}:${incidentGeneration}`, title: "Paid rental needs stock review", body: "Checkout completed, but Rental Manager rejected the paid stock claim. The booking remains unconfirmed. Check both inventories and resolve the renter’s payment before handover." } });
  }
  if (alerts.length === 0 && paidPendingVerification && attempts === 1) {
    alerts.push({ stage: "initial", alert: { eventKey: `paid-stock-unconfirmed:${booking._id}:${incidentGeneration}`, title: "Paid rental stock not confirmed", body: "Payment completed, but shared stock protection could not be confirmed. Check both inventories before handover." } });
  }
  if (alerts.length === 0 && attempts === 1 && !paidPendingVerification) {
    const swapReceipt=await ctx.db.query("swap_stock_applied_receipts").withIndex("by_booking_delivery",q=>q.eq("bookingId",booking._id).eq("deliveryState","pending")).first();
    const initialClaim=await ctx.db.query("booking_stock_claims").withIndex("by_booking",q=>q.eq("bookingId",booking._id)).unique();
    if(swapReceipt||initialClaim?.state==="applied"&&!initialClaim.acknowledgedAt)
      alerts.push({ stage: "initial", alert: { eventKey: `stock-sync-risk:${booking._id}:${incidentGeneration}`, title: "Rental stock needs checking", body: "Rental Manager has not confirmed this stock change. Check availability and the payment before handover or further changes; the site is retrying." } });
  }
  if (attempts >= 12) alerts.push({ stage: "attention", alert: { eventKey: `rental-manager-sync:${booking._id}:${incidentGeneration}:attention`, title: "Rental Manager sync needs attention", body: rmv2ExhaustedBody } });
  else if (attempts === 3) alerts.push({ stage: "retrying", alert: { eventKey: `rental-manager-sync:${booking._id}:${incidentGeneration}:retrying`, title: "Rental Manager sync is delayed", body: rmv2RetryingBody } });
  if (alerts.length) {
    const account = await accountForRental(ctx, booking);
    for (const { alert, stage } of alerts) await upsertRmv2SyncIncidentAlert(ctx, booking, incidentGeneration, account, alert, stage);
  }
} });
export const status = query({ args: { token: v.string(), bookingId: v.id("bookings") }, handler: async (ctx, args) => {
  if (!checkAdminToken(args.token)) throw Error("unauthorized");
  const b = await ctx.db.get(args.bookingId);
  return b ? { status: b.rmv2SyncStatus ?? "unknown", revision: b.rmv2Revision ?? 0, deliveredRevision: b.rmv2DeliveredRevision ?? null, attempts: b.rmv2SyncAttempts ?? 0, error: b.rmv2SyncError ?? null, localStockReview: localStockReviewRequired(b), deliveredAt: b.rmv2SyncDeliveredAt ?? null, outboundPaused: process.env.RMV2_OUTBOUND_ENABLED === "false" } : null;
} });
export const retry = mutation({ args: { token: v.string(), bookingId: v.id("bookings") }, handler: async (ctx, args) => {
  await assertAdmin(ctx, args.token, "rmv2Delivery.retry");
  const booking = await ctx.db.get(args.bookingId);
  if (!booking) throw Error("Cannot retry a missing rental");
  if ((booking.rmv2SyncLeaseUntil ?? 0) > Date.now()) throw Error("The current Rental Manager request is still settling; retry shortly.");
  const localStockReview = localStockReviewRequired(booking);
  const exhaustedSync = booking.rmv2SyncStatus === "attention" && !localStockReview && (booking.rmv2SyncAttempts ?? 0) >= 12;
  const staleDeliveredRevision = !localStockReview && booking.rmv2SyncStatus === "delivered" && (booking.rmv2DeliveredRevision ?? 0) !== (booking.rmv2Revision ?? 0);
  if (!exhaustedSync && !staleDeliveredRevision) {
    throw Error(booking.rmv2SyncStatus === "pending"
      ? "Rental Manager sync is already in progress."
      : "Only an exhausted sync or a delivered but outdated revision can be queued; review local stock holds separately.");
  }
  await queueRmv2Sync(ctx, args.bookingId, true, { restartIncident: true });
} });
