import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";
import type { Id } from "../_generated/dataModel";
import { bookingStockLines } from "../../shared/rentalWindow";

export function pickupScheduleFingerprint(booking:{lineItems:any[];pickupTime?:string|null;returnTime?:string|null}) {
  return JSON.stringify(bookingStockLines({...booking,lineItems:booking.lineItems??[]}).map(line=>[String(line.listingId),line.qty,line.start,line.pickupTime??null]));
}
export function handoverScheduleFingerprint(booking:{lineItems:any[];pickupTime?:string|null;returnTime?:string|null}) {
  return JSON.stringify(bookingStockLines({...booking,lineItems:booking.lineItems??[]}).map(line=>[String(line.listingId),line.qty,line.start,line.pickupTime??null,line.end,line.returnTime??null]));
}

type ConfirmationBooking = Parameters<typeof handoverScheduleFingerprint>[0] & {
  fulfilment?: string | null;
  deliveryLegs?: string | null;
};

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
  detail: {verificationStatus?: string; mode?: string; refundAmount?: number; creditAmount?: number; changeDetail?:string;changeSchedule?:string;changeKind?:"pickup"|"return";refundId?:Id<"rental_refunds">;priceAdjustmentId?:Id<"rental_price_adjustments">;recipientEmail?:string;dueAt?:number;reviewChatCompanion?:boolean;reminderDay?:string;reminderSchedule?:string} = {}) {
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
  if (kind !== "verification" && kind !== "cancellation_choice" && kind !== "time_change" && !(reminderKind&&previous?.state==="skipped") && previous) return previous._id;
  // A schedule refresh cannot create a new send key once the existing
  // confirmation may have reached its provider. Its original lease owns the result.
  if (kind === "verification" && detail.verificationStatus === "verified" &&
      previous?.verificationStatus === "verified" && previous.state === "sending" &&
      ((previous.confirmationSendStartedGeneration ?? 0) > 0 ||
       (previous.confirmationSendStartedGeneration === undefined && previous.payloadStorageId))) {
    return previous._id;
  }
  const sequence = (previous?.sequence ?? 0) + 1;
  if ((kind === "verification" || kind === "time_change") && previous && ["pending","sending"].includes(previous.state)) {
    if (previous.state === "pending" && previous.payloadStorageId) await ctx.storage.delete(previous.payloadStorageId);
    await ctx.db.patch(previous._id,{state:"skipped",...(previous.state === "pending" ? {payloadStorageId:undefined} : {}),updatedAt:Date.now(),lastError:"Superseded by a newer notice"});
  }
  const booking=kind==="verification"?await ctx.db.get(bookingId):null;
  const now=Date.now(), {dueAt,...noticeDetail}=detail, id=await ctx.db.insert("rental_email_deliveries",{
    bookingId,kind,...noticeDetail,...(booking && Number.isSafeInteger(booking.verificationEvidenceRevision)?{verificationRevision:booking.verificationEvidenceRevision}:{}),...(booking&&detail.verificationStatus==="verified"?{verificationSchedule:verificationConfirmationSchedule(booking)}:{}),key:adjustmentKey??(kind==="refund_invoice"?`${bookingId}:refund_invoice:${detail.refundId}`:`${bookingId}:${kind}:${detail.reminderDay ? `${detail.reminderDay}:` : ""}${kind === "verification" || kind === "cancellation_choice" || kind === "time_change" || reminderKind ? sequence : 1}`),
    sequence,state:"pending",attempts:0,generation:0,dueAt:dueAt??now,createdAt:now,updatedAt:now,...(["payment","paid_verification","verification_reminder","verification"].includes(kind)?{plainTextVersion:1 as const}:{}),
  });
  await ctx.scheduler.runAfter(Math.max(0,(dueAt??now)-now),internal.rentalEmailDelivery.dispatchOne,{deliveryId:id});
  return id;
}
export async function refreshQueuedVerificationEmail(ctx:MutationCtx,bookingId:Id<"bookings">){
  const previous=(await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind",q=>q.eq("bookingId",bookingId).eq("kind","verification")).order("desc").take(1))[0];
  if(previous?.verificationStatus==="verified"&&["pending","sending"].includes(previous.state))await queueRentalEmail(ctx,bookingId,"verification",{verificationStatus:"verified"});
}

// Keep a sending row for its worker to resolve. A transport may already have
// accepted it. Legacy in-flight rows need the previous fulfilment bound too.
export async function refreshConfirmationAfterFulfilmentChange(ctx: MutationCtx, bookingId: Id<"bookings">, previousSchedule: string) {
  const booking = await ctx.db.get(bookingId);
  if (!booking || verificationConfirmationSchedule(booking) === previousSchedule) return;
  const previous = (await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q =>
    q.eq("bookingId", bookingId).eq("kind", "verification")).order("desc").take(1))[0];
  if (previous?.verificationStatus !== "verified") return;
  if (previous.state === "pending") {
    await queueRentalEmail(ctx, bookingId, "verification", { verificationStatus: "verified" });
  } else if (previous.state === "sending" && !previous.verificationSchedule?.startsWith(confirmationSchedulePrefix)) {
    await ctx.db.patch(previous._id, { verificationSchedule: previousSchedule });
  }
}
