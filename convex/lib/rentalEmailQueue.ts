import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { bookingStockLines } from "../../shared/rentalWindow";
import { accountForRental } from "./rentalAccount";
import { reviewInvitationEmailRows } from "./reviewInvitationState";

export function pickupScheduleFingerprint(booking:{lineItems:any[];pickupTime?:string|null;returnTime?:string|null}) {
  return JSON.stringify(bookingStockLines({...booking,lineItems:booking.lineItems??[]}).map(line=>[String(line.listingId),line.qty,line.start,line.pickupTime??null]));
}
export function handoverScheduleFingerprint(booking:{lineItems:any[];pickupTime?:string|null;returnTime?:string|null}, leg?: "pickup" | "return") {
  if (leg === "pickup") return pickupScheduleFingerprint(booking);
  if (leg === "return") return JSON.stringify(bookingStockLines(booking).map(line => [String(line.listingId), line.qty, line.end, line.returnTime ?? null]));
  return JSON.stringify(bookingStockLines({...booking,lineItems:booking.lineItems??[]}).map(line=>[String(line.listingId),line.qty,line.start,line.pickupTime??null,line.end,line.returnTime??null]));
}

export function rentalItemDateFingerprint(booking: Pick<Doc<"bookings">, "lineItems">) {
  return JSON.stringify(booking.lineItems.map(line => [line.listingId, line.qty, line.start, line.end]));
}

type ConfirmationBooking = Parameters<typeof handoverScheduleFingerprint>[0] & {
  fulfilment?: string | null;
  deliveryLegs?: string | null;
};

const timeChangeScopePrefix = "handover-method-v1:";

function timeChangeScope(booking: ConfirmationBooking, schedule: string, leg: "pickup" | "return") {
  const method = booking.fulfilment === "pickup" ? "in_person"
    : booking.fulfilment !== "delivery" ? null
    : leg === "pickup" || booking.deliveryLegs === "round_trip" ? "courier"
    : booking.deliveryLegs === "one_way" ? "in_person" : null;
  return timeChangeScopePrefix + JSON.stringify([method, schedule]);
}

export function timeChangeScheduleCurrent(booking: ConfirmationBooking, recordedSchedule: string, leg: "pickup" | "return" = "pickup") {
  const schedules = [handoverScheduleFingerprint(booking), pickupScheduleFingerprint(booking)];
  return recordedSchedule.startsWith(timeChangeScopePrefix)
    ? schedules.some(schedule => timeChangeScope(booking, schedule, leg) === recordedSchedule)
    : schedules.includes(recordedSchedule);
}

const confirmationSchedulePrefix = "fulfilment-v1:";
export function verificationConfirmationSchedule(booking: ConfirmationBooking) {
  return confirmationSchedulePrefix + JSON.stringify([
    booking.fulfilment ?? null, booking.deliveryLegs ?? null, handoverScheduleFingerprint(booking),
  ]);
}

export function verificationConfirmationScheduleChanged(booking: ConfirmationBooking, schedule?: string) {
  if (!schedule) return false;
  return schedule.startsWith(confirmationSchedulePrefix)
    ? schedule !== verificationConfirmationSchedule(booking)
    : schedule !== pickupScheduleFingerprint(booking);
}

export type RentalEmailKind = "payment" | "paid_verification" | "verification_reminder" | "receipt" | "verification" | "cancellation" | "review" | "cancellation_choice" | "time_change" | "refund_invoice" | "price_adjustment_invoice" | "pickup_reminder" | "return_reminder";
/** Persist in the same transaction as payment, verification or cancellation.
 * Stable financial keys prevent webhook replays from sending twice. Each real
 * verification transition gets a new sequence so returning to a status can notify. */
export async function queueRentalEmail(ctx: MutationCtx, bookingId: Id<"bookings">, kind: RentalEmailKind,
  detail: {verificationStatus?: string; mode?: string; refundAmount?: number; creditAmount?: number; changeDetail?:string;changeSchedule?:string;changeKind?:"pickup"|"return";refundId?:Id<"rental_refunds">;priceAdjustmentId?:Id<"rental_price_adjustments">;recipientEmail?:string;dueAt?:number;reviewChatCompanion?:boolean;freshVerification?:boolean;reminderDay?:string;reminderSchedule?:string} = {},
  inheritedConfirmationRecipient?: Doc<"rental_email_deliveries">["confirmationRecipient"]) {
  if(kind==="refund_invoice"&&!detail.refundId)throw Error("A refund invoice email must be bound to its settlement.");
  if(kind==="price_adjustment_invoice"&&(!detail.priceAdjustmentId||!detail.recipientEmail))throw Error("A supplementary invoice email must be bound to its settlement and recipient.");
  const adjustmentKey = kind==="price_adjustment_invoice" ? `${bookingId}:${kind}:${detail.priceAdjustmentId}` : null;
  const previous = adjustmentKey
    ? await ctx.db.query("rental_email_deliveries").withIndex("by_key",q=>q.eq("key",adjustmentKey)).first()
    : kind==="refund_invoice"
    ? (await ctx.db.query("rental_email_deliveries").withIndex("by_refund",q=>q.eq("refundId",detail.refundId!)).first())
    : detail.reminderDay ? (await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind_day",q=>q.eq("bookingId",bookingId).eq("kind",kind).eq("reminderDay",detail.reminderDay)).order("desc").take(1))[0]
    : (await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind",q=>q.eq("bookingId",bookingId).eq("kind",kind)).order("desc").take(1))[0];
  const reminderKind=kind==="pickup_reminder"||kind==="return_reminder";
  let reviewSequence: number | undefined;
  if(kind==="review"&&detail.reviewChatCompanion&&previous?.state==="skipped"){
    const history=await reviewInvitationEmailRows(ctx,{_id:bookingId});
    if(!history||history.some(row=>row.state!=="skipped"))return previous._id;
    reviewSequence=1+Math.max(1,...history.map(row=>row.sequence??1));
  }
  const booking=kind==="verification"||kind==="time_change"||detail.freshVerification?await ctx.db.get(bookingId):null;
  const approval = kind==="verification" && booking && ["verified","manual_approved"].includes(detail.verificationStatus ?? "") ? booking : null;
  const account = approval && !inheritedConfirmationRecipient ? await accountForRental(ctx, approval) : null;
  const confirmationRecipient = approval ? inheritedConfirmationRecipient ?? {
    accountId: approval.accountId ?? account?._id ?? null,
    email: (account?.email ?? (approval.accountId ? "" : approval.guestEmail ?? "")).trim().toLowerCase(),
  } : undefined;
  if (kind !== "verification" && kind !== "cancellation_choice" && kind !== "time_change" && !detail.freshVerification && !(reminderKind&&previous?.state==="skipped") && reviewSequence===undefined && previous) return previous._id;
  const previousConfirmationMayHaveSent = kind === "verification" && previous?.state === "sending" &&
    (previous.verificationStatus === "verified" || previous.verificationStatus === "manual_approved") &&
    ((previous.confirmationSendStartedGeneration ?? 0) > 0 ||
      (previous.confirmationSendStartedGeneration === undefined && !!previous.payloadStorageId));
  if (approval && previous && previous.verificationStatus === detail.verificationStatus) {
    const sameCurrentSchedule = previous.verificationSchedule === verificationConfirmationSchedule(approval);
    const sameSnapshot = previous.verificationRevision === approval.verificationEvidenceRevision &&
      !verificationConfirmationScheduleChanged(approval, previous.verificationSchedule);
    const sameRecipient = previous.confirmationRecipient?.accountId === confirmationRecipient?.accountId &&
      previous.confirmationRecipient?.email === confirmationRecipient?.email;
    // Keep the original result once a worker crosses the send boundary. A
    // replay of the same approved snapshot also keeps its sent or uncertain row.
    if (previousConfirmationMayHaveSent || sameSnapshot &&
        (detail.verificationStatus === "manual_approved" || ["sent", "uncertain"].includes(previous.state) ||
          previous.state !== "skipped" && sameRecipient && sameCurrentSchedule)) return previous._id;
  }
  const sequence = reviewSequence ?? (previous?.sequence ?? 0) + 1;
  // A new decision can still queue a correction while the original worker
  // records the result of an approval email already handed to its provider.
  if ((kind === "verification" || kind === "time_change" || detail.freshVerification) && previous &&
      ["pending","sending"].includes(previous.state) && !previousConfirmationMayHaveSent) {
    if (previous.state === "pending" && previous.payloadStorageId) await ctx.storage.delete(previous.payloadStorageId);
    await ctx.db.patch(previous._id,{state:"skipped",...(previous.state === "pending" ? {payloadStorageId:undefined} : {}),updatedAt:Date.now(),lastError:"Superseded by a newer notice"});
  }
  const now=Date.now(), {dueAt,freshVerification,...noticeDetail}=detail, id=await ctx.db.insert("rental_email_deliveries",{
    bookingId,kind,...noticeDetail,
    ...(kind==="time_change" && booking && detail.changeSchedule
      ? {changeSchedule:timeChangeScope(booking,detail.changeSchedule,detail.changeKind??"pickup")} : {}),
    ...(kind==="verification" && booking && Number.isSafeInteger(booking.verificationEvidenceRevision)
      ? {verificationRevision:booking.verificationEvidenceRevision} : {}),
    ...(freshVerification && booking ? { verificationSchedule: verificationConfirmationSchedule(booking) } : {}),
    ...(approval ? {verificationSchedule:verificationConfirmationSchedule(approval),confirmationRecipient} : {}),
    key:adjustmentKey??(kind==="refund_invoice"?`${bookingId}:refund_invoice:${detail.refundId}`:`${bookingId}:${kind}:${detail.reminderDay ? `${detail.reminderDay}:` : ""}${kind === "verification" || kind === "cancellation_choice" || kind === "time_change" || reminderKind || freshVerification || reviewSequence!==undefined ? sequence : 1}`),
    sequence,state:"pending",attempts:0,generation:0,dueAt:dueAt??now,createdAt:now,updatedAt:now,...(["payment","paid_verification","verification_reminder","verification"].includes(kind)?{plainTextVersion:1 as const}:{}),
  });
  await ctx.scheduler.runAfter(Math.max(0,(dueAt??now)-now),internal.rentalEmailDelivery.dispatchOne,{deliveryId:id});
  return id;
}
export async function refreshQueuedVerificationEmail(ctx:MutationCtx,bookingId:Id<"bookings">){
  const previous=(await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind",q=>q.eq("bookingId",bookingId).eq("kind","verification")).order("desc").take(1))[0];
  if((previous?.verificationStatus==="verified"||previous?.verificationStatus==="manual_approved")&&["pending","sending"].includes(previous.state))await queueRentalEmail(ctx,bookingId,"verification",{verificationStatus:previous.verificationStatus},previous.confirmationRecipient);
}

// Keep a sending row for its worker to resolve. A transport may already have
// accepted it. Legacy in-flight rows need the previous fulfilment bound too.
export async function refreshConfirmationAfterFulfilmentChange(ctx: MutationCtx, bookingId: Id<"bookings">, previousSchedule: string) {
  const booking = await ctx.db.get(bookingId);
  if (!booking || verificationConfirmationSchedule(booking) === previousSchedule) return;
  const previous = (await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q =>
    q.eq("bookingId", bookingId).eq("kind", "verification")).order("desc").take(1))[0];
  if (previous?.verificationStatus !== "verified" && previous?.verificationStatus !== "manual_approved") return;
  if (previous.state === "pending") {
    await queueRentalEmail(ctx, bookingId, "verification", { verificationStatus: previous.verificationStatus }, previous.confirmationRecipient);
  } else if (previous.state === "sending" && !previous.verificationSchedule?.startsWith(confirmationSchedulePrefix)) {
    await ctx.db.patch(previous._id, { verificationSchedule: previousSchedule });
  }
}
