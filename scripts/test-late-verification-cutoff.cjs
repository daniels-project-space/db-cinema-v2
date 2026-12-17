const assert = require("node:assert/strict");
const harness = require("./lib/rentalTestHarness.cjs");
const { load, db, put, tables } = harness;
const verification = load("shared/verificationProgress.ts");
const bookings = load("convex/bookings.ts");

let now = Date.UTC(2030, 0, 1, 12);
Date.now = () => now;
process.env.ADMIN_TOKEN = "late-verification-admin";

const tasks = [];
const ctx = { db, scheduler: { runAfter: async (delay, ref, args) => tasks.push({ delay, ref, args }) } };
const londonStart = Date.UTC(2030, 0, 2);
const booking = put("bookings", {
  accountAccessRequired: true,
  status: "pending_verification",
  verificationProvider: "didit",
  diditSessionId: "late-session",
  idVerifyStatus: "processing",
  checkoutPaidAt: Date.UTC(2030, 0, 1, 11),
  checkoutPaymentStatus: "paid",
  stripePaymentIntentId: "pi-late-fixture",
  total: 150,
  depositAmount: 100,
  depositRefunded: false,
  refundAmount: 0,
  rentalRefundIds: ["refund-fixture"],
  pickupTime: "10:00",
  lineItems: [{ title: "Synthetic camera", qty: 1, start: londonStart, end: londonStart + 86400000, pickupTime: "10:00" }],
});
const deadline = verification.verificationDeadlineAt(booking);
assert.equal(deadline, Date.UTC(2030, 0, 2, 12), "the cutoff is the scheduled London pickup plus two hours");
const splitPickupBooking = {
  ...booking,
  pickupTime: "15:00",
  lineItems: [
    { ...booking.lineItems[0], pickupTime: "09:00" },
    { ...booking.lineItems[0], pickupTime: undefined },
  ],
};
const splitDeadline = Date.UTC(2030, 0, 2, 11);
assert.equal(verification.verificationDeadlineAt(splitPickupBooking), splitDeadline,
  "the earliest item-specific pickup determines the deadline, not a later booking-wide time");
assert.equal(verification.verificationDeadlineAt({ ...booking, pickupTime: "invalid", lineItems: [{ ...booking.lineItems[0], pickupTime: "09:00" }] }), splitDeadline,
  "an unused invalid booking-wide time must not override a valid item-specific pickup");
assert.equal(verification.verificationDeadlineAt({ ...booking, pickupTime: "invalid", lineItems: [{ ...booking.lineItems[0], pickupTime: undefined }] }), null,
  "an invalid booking-wide time still blocks when an item actually inherits it");
assert.equal(verification.verificationWindowClosed(splitPickupBooking, splitDeadline), true,
  "the shared verification gate closes at the earliest item's cutoff");
assert.equal(verification.diditApprovalWithinVerificationWindow(splitPickupBooking, splitDeadline, splitDeadline), false,
  "a provider approval at the earlier item's cutoff cannot pass using a later booking-wide time");
assert.equal(verification.verificationDeadlineAt({ ...splitPickupBooking, pickupTime: undefined, lineItems: [{ ...booking.lineItems[0], pickupTime: undefined }] }), null,
  "missing both the item and booking pickup times cannot invent a deadline");
for (const missingTime of [null, ""]) {
  assert.equal(verification.verificationDeadlineAt({ ...booking, lineItems: [{ ...booking.lineItems[0], pickupTime: missingTime }] }), null,
    "an explicitly missing item pickup must not silently fall back to the booking-wide time");
}
now = deadline + 1000;
const approvedShape = { ...booking, idVerifyStatus: "verified", idVerificationSource: "didit", verificationChecks: { identity: "approved", selfie: "approved", address: "approved" } };
assert.equal(verification.verificationWindowClosed({ ...approvedShape, idVerifiedAt: deadline - 1 }, now), false, "An approval made before cutoff remains usable when processed late");
const expiredBeforePickup = { ...approvedShape, status:'confirmed', idVerifiedAt:deadline-91*86400000 };
assert.equal(verification.verificationWindowClosed(expiredBeforePickup,now),true,'a confirmed rental cannot bypass the cutoff with approval that expired before pickup');
assert.equal(verification.verificationCanStart(expiredBeforePickup,now),false,'an expired approval cannot reopen verification after the deadline');
assert.equal(verification.verificationWindowClosed({...expiredBeforePickup,verificationLateOverrideAt:deadline+1},now),false,'an explicit rental-specific override can reopen verification');
assert.equal(verification.verificationWindowClosed({...expiredBeforePickup,status:'active'},now),false,'an already active rental retains its completed verification');
for (const approvedAt of [deadline, deadline + 1]) {
  const lateApproval = { ...approvedShape, idVerifiedAt: approvedAt };
  assert.equal(verification.verificationWindowClosed(lateApproval, now), true, "A pending rental cannot treat approval at or after cutoff as an on-time pass");
  assert.equal(verification.verificationWindowClosed({ ...lateApproval, verificationLateOverrideAt: deadline + 1 }, now), false, "A valid booking-specific override still opens the window");
  assert.equal(verification.verificationWindowClosed({ ...lateApproval, status: "active" }, now), false, "Existing active rentals retain their verification state");
}

const financialState = target => ({
  status: target.status,
  checkoutPaidAt: target.checkoutPaidAt,
  checkoutPaymentStatus: target.checkoutPaymentStatus,
  stripePaymentIntentId: target.stripePaymentIntentId,
  total: target.total,
  depositAmount: target.depositAmount,
  depositRefunded: target.depositRefunded,
  refundAmount: target.refundAmount,
  rentalRefundIds: target.rentalRefundIds,
  cancellationDecision: target.cancellationDecision,
  returnDecision: target.returnDecision,
});
const originalFinancialState = financialState(booking);

async function run() {
  const adminNotifications=load("convex/adminNotifications.ts");
  const ownerTelegram=load("convex/ownerTelegram.ts");
  const reviewBooking=put("bookings",{...booking,_id:"bookings-cutoff-review-race",diditSessionId:"cutoff-review-race-session"});
  const reviewEvent={bookingId:reviewBooking._id,sessionId:reviewBooking.diditSessionId,eventId:"cutoff-review-race",
    status:"manual_review",providerStatus:"In Review",eventAt:deadline-2,
    checks:{identity:"approved",selfie:"approved",address:"review"},note:"Proof of address is under review.",poaPostcodes:[]};
  now=deadline-1;
  assert.equal(await bookings.setDiditResult.handler(ctx,reviewEvent),true);
  const reviewNotice=tables.get("admin_notifications").find(row=>row.eventKey===`didit-review:${reviewBooking._id}:${reviewEvent.eventId}`);
  assert.ok(reviewNotice,"The real Didit result creates an owner review alert");
  const reviewSubscription=put("admin_push_subscriptions",{enabled:true,updatedAt:now});
  const reviewDelivery=put("admin_push_deliveries",{notificationId:reviewNotice._id,subscriptionId:reviewSubscription._id,subscriptionUpdatedAt:now,
    status:"queued",attempts:0,updatedAt:now,nextAttemptAt:now});
  const reviewPhoneClaim={deliveryId:reviewDelivery._id,claimId:"cutoff-phone-review"};
  assert.ok(await adminNotifications.claim.handler(ctx,reviewPhoneClaim));
  await db.patch(reviewNotice._id,{telegramStatus:"sending",telegramGeneration:1});
  const reviewTelegramClaim={notificationId:reviewNotice._id,generation:1};
  assert.ok(await ownerTelegram.beforeDelivery.handler(ctx,reviewTelegramClaim));
  assert.ok(await adminNotifications.beforeDelivery.handler(ctx,reviewPhoneClaim));
  now=deadline;
  assert.equal(await adminNotifications.currentAdminNotification(ctx,reviewNotice),null,"The dashboard drops a manual review once the booking passes its cutoff");
  assert.equal(await ownerTelegram.beforeDelivery.handler(ctx,reviewTelegramClaim),null,"The exact cutoff stops a leased Telegram review");
  assert.equal(await adminNotifications.beforeDelivery.handler(ctx,reviewPhoneClaim),null,"The exact cutoff stops a leased phone review");
  assert.equal(await adminNotifications.diditReviewEmailNotice.handler(ctx,{bookingId:reviewBooking._id,eventId:reviewEvent.eventId}),null,"A queued review email also checks the current cutoff");
  assert.deepEqual(financialState(reviewBooking),originalFinancialState,"The notification cutoff does not change the paid booking or refund");
  await bookings.adminAllowLateVerification.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:reviewBooking._id,reason:"Continue the existing provider review."});
  assert.ok(await adminNotifications.currentAdminNotification(ctx,reviewNotice),"A booking-scoped manual override reopens its still-current review");
  assert.ok(await ownerTelegram.beforeDelivery.handler(ctx,reviewTelegramClaim));
  now=deadline+1000;

  const delayedApproval = put("bookings", { ...booking, _id: "pre-cutoff-approval-delivered-late", diditSessionId: "pre-cutoff-session" });
  const delayedFinancialState = financialState(delayedApproval);
  assert.equal(await bookings.setDiditResult.handler(ctx, {
    bookingId: delayedApproval._id,
    sessionId: delayedApproval.diditSessionId,
    eventId: "delayed-pre-cutoff-approval",
    status: "verified",
    providerStatus: "Approved",
    decisionAt: deadline - 1,
    eventAt: deadline + 1,
    checks: { identity: "approved", selfie: "approved", address: "approved" },
    poaPostcodes: [],
  }), true, "a provider approval made before cutoff remains eligible when delivered afterward");
  assert.equal(delayedApproval.idVerifyStatus, "verified");
  assert.equal(delayedApproval.diditDecisionAt, deadline - 1);
  assert.equal(delayedApproval.verificationLateBlockedAt, undefined, "delivery latency must not be treated as a late approval");
  assert.deepEqual(financialState(delayedApproval), delayedFinancialState, "approval does not itself return stock, charge, or refund");

  for (const eventAt of [NaN, Infinity, -1, 0, Number.MAX_SAFE_INTEGER + 1, 1.5, now + 300001]) {
    const invalidEvent = put("bookings", { ...booking, _id: `invalid-event-${String(eventAt)}`, diditSessionId: `session-${String(eventAt)}` });
    const before = { ...invalidEvent };
    assert.equal(await bookings.setDiditResult.handler(ctx, { bookingId: invalidEvent._id, sessionId: invalidEvent.diditSessionId,
      eventId: "invalid-timestamp", eventAt, status: "processing", providerStatus: "In Progress", poaPostcodes: [] }), false,
      "malformed provider event timestamps cannot enter the ordering watermark");
    assert.deepEqual(invalidEvent, before, "a malformed timestamp cannot mutate the rental verification state");
  }
  const clockSkew = put("bookings", { ...booking, _id: "acceptable-provider-clock-skew", diditSessionId: "clock-skew-session" });
  assert.equal(await bookings.setDiditResult.handler(ctx, { bookingId: clockSkew._id, sessionId: clockSkew.diditSessionId,
    eventId: "clock-skew", eventAt: now + 300000, status: "processing", providerStatus: "In Progress", poaPostcodes: [] }), true,
    "reasonable provider clock skew is accepted rather than silently dropping an event");
  const futurePayment = put("bookings", { ...booking, _id: "late-future-payment", checkoutPaidAt: now + 86400000 });
  await assert.rejects(bookings.adminAllowLateVerification.handler(ctx, { token: "late-verification-admin", bookingId: futurePayment._id, reason: "Review the verification timing." }), /Only this paid Didit rental/);
  assert.equal(futurePayment.verificationLateOverrideAt, undefined, "future-dated checkout evidence cannot authorize a late verification override");
  assert.equal(tasks.some(task => task.args.bookingId === futurePayment._id), false, "an invalid payment must not schedule provider reconciliation");
  const unknown = put("bookings", { ...booking, _id: "late-unknown-session", diditSessionId: undefined,
    diditCreationUnknown: true, diditCreationAttemptId: "unknown-attempt", diditSessionClaim: { claimId: "unknown-attempt", leaseUntil: deadline - 1 } });
  assert.equal(await bookings.setDiditSession.handler(ctx, { bookingId: unknown._id, sessionId: "recovered-after-deadline", claimId: "unknown-attempt", recovered: true }), false,
    "recovery cannot silently reopen a late rental");
  await bookings.adminAllowLateVerification.handler(ctx, { token: "late-verification-admin", bookingId: unknown._id, reason: "Review this uncertain provider session." });
  assert(tasks.some(task => String(task.ref).includes("recoverUnknownCreation") && task.args.bookingId === unknown._id), "an explicit admin override retries the exact uncertain attempt");
  assert.equal(await bookings.setDiditSession.handler(ctx, { bookingId: unknown._id, sessionId: "recovered-after-deadline", claimId: "unknown-attempt", recovered: true }), true,
    "the proved session can be attached only after the rental-specific override");
  assert.equal(verification.verificationWindowClosed(booking, now), true, "the rental closes at the shared cutoff");
  assert.equal(await bookings.setDiditSession.handler(ctx, { bookingId: booking._id, sessionId: "late-new-session" }), false,
    "a new provider session cannot be bound after this rental's deadline");
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: booking._id, claimId: "late-claim" }), { kind: "unavailable" },
    "the atomic session claim enforces the same cutoff");

  const lateApprovalAt = deadline + 1;
  assert.equal(await bookings.setDiditResult.handler(ctx, {
    bookingId: booking._id,
    sessionId: booking.diditSessionId,
    eventId: "late-approval-before-override",
    status: "verified",
    providerStatus: "Approved",
    decisionAt: lateApprovalAt,
    eventAt: lateApprovalAt,
    checks: { identity: "approved", selfie: "approved", address: "approved" },
    poaPostcodes: [],
  }), true);
  assert.equal(booking.idVerifyStatus, "processing", "a late provider approval is recorded as blocked, not as a pass");
  assert.equal(booking.status, "pending_verification", "late approval never confirms the rental");
  assert.equal(booking.verificationLateBlockedProviderStatus, "Approved");
  const alertCount = tables.get("admin_notifications").filter(row => row.bookingId === booking._id && row.title === "Didit approved after cutoff").length;
  const {currentAdminNotification}=load('convex/adminNotifications.ts');
  const cutoffAlert=tables.get("admin_notifications").find(row=>row.bookingId===booking._id&&row.title==="Didit approved after cutoff");
  assert.ok(await currentAdminNotification(ctx,cutoffAlert),'The exact blocked approval remains actionable');
  await db.patch(booking._id,{verificationLateBlockedDecisionAt:lateApprovalAt+1000});
  assert.equal(await currentAdminNotification(ctx,cutoffAlert),null,'A newer provider decision retires the superseded warning');
  await db.patch(booking._id,{verificationLateBlockedDecisionAt:lateApprovalAt});
  assert.equal(await bookings.setDiditResult.handler(ctx, { bookingId: booking._id, sessionId: booking.diditSessionId, eventId: "late-approval-before-override", status: "verified", providerStatus: "Approved", decisionAt: lateApprovalAt, eventAt: lateApprovalAt, checks: { identity: "approved", selfie: "approved", address: "approved" }, poaPostcodes: [] }), true);
  assert.equal(tables.get("admin_notifications").filter(row => row.bookingId === booking._id && row.title === "Didit approved after cutoff").length, alertCount, "A retried webhook cannot duplicate the late-approval alert");
  assert.equal(booking.idVerifyStatus, "processing", "A retried late callback cannot bypass the cutoff");
  assert(tables.get("admin_notifications").some(row => row.bookingId === booking._id && row.title === "Didit approved after cutoff"),
    "the late result raises an admin review alert");
  assert.deepEqual(financialState(booking), originalFinancialState, "a blocked callback does not alter payment, refund, cancellation, or rental state");

  const auditCountBeforeRejectedRequest = (tables.get("admin_audit_log") ?? []).length;
  await assert.rejects(bookings.adminAllowLateVerification.handler(ctx, {
    token: "late-verification-admin", bookingId: booking._id, reason: "  ",
  }), /short reason/i, "the admin override requires a reason");
  assert.equal((tables.get("admin_audit_log") ?? []).length, auditCountBeforeRejectedRequest, "a rejected empty-reason request leaves no successful audit row");
  await assert.rejects(bookings.adminAllowLateVerification.handler(ctx, {
    token: "wrong-token", bookingId: booking._id, reason: "Renter has a live provider case.",
  }), /unauthorized/, "only an authenticated administrator can reopen this rental");

  const reason = "Renter has a live provider case and contacted the team.";
  const override = await bookings.adminAllowLateVerification.handler(ctx, { token: "late-verification-admin", bookingId: booking._id, reason });
  assert.deepEqual(override, { allowed: true, alreadyAllowed: false });
  assert.equal(booking.verificationLateOverrideAt, now);
  assert.equal(booking.verificationLateOverrideReason, reason, "the rationale stays on this rental's admin record");
  assert.equal(verification.verificationWindowClosed(booking, now), false, "the override reopens only this rental's verification window");
  assert.equal(await currentAdminNotification(ctx,cutoffAlert),null,'Allowing late verification closes the obsolete alert before the provider recheck');
  const audit = tables.get("admin_audit_log").find(entry => entry.entityId === booking._id);
  assert.deepEqual({ fn: audit.fn, entityId: audit.entityId, reason: audit.reason }, {
    fn: "bookings.adminAllowLateVerification", entityId: booking._id, reason,
  }, "the admin audit row links the reason to the exact booking");
  assert.equal(tasks.some(task => task.ref === "didit.reconcileLateVerificationOverride" && task.args.bookingId === booking._id), true,
    "the override triggers a provider reconciliation, not an approval");
  assert.deepEqual(financialState(booking), originalFinancialState, "the override does not change the rental, payment, refund, or cancellation");

  assert.equal(await bookings.setDiditResult.handler(ctx, {
    bookingId: booking._id,
    sessionId: booking.diditSessionId,
    eventId: "late-approval-after-override",
    status: "verified",
    providerStatus: "Approved",
    decisionAt: deadline + 2,
    eventAt: deadline + 2,
    checks: { identity: "approved", selfie: "approved", address: "approved" },
    poaPostcodes: [],
  }), true, "the explicit override allows a subsequent Didit approval");
  assert.equal(booking.idVerifyStatus, "verified", "Didit still supplies the actual pass");
  assert.equal(booking.status, "pending_verification", "the override and provider pass do not bypass paid booking confirmation");
  assert.equal(booking.verificationLateOverrideReason, reason, "the recorded rationale survives reconciliation");
  assert.deepEqual(financialState(booking), originalFinancialState, "a late Didit pass does not execute payment, refund, or cancellation changes");

  const futureStart = Date.UTC(2030, 0, 3);
  const future = put("bookings", {
    accountAccessRequired: true,
    status: "pending_verification",
    verificationProvider: "didit",
    idVerifyStatus: "required",
    checkoutPaidAt: now,
    pickupTime: "10:00",
    lineItems: [{ title: "Future synthetic camera", qty: 1, start: futureStart, end: futureStart + 86400000, pickupTime: "10:00" }],
  });
  assert.equal(verification.verificationWindowClosed(future, now), false, "an old rental's override does not close future bookings");
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: future._id, claimId: "future-claim" }), { kind: "owner" },
    "a new booking remains eligible for verification after the previous rental's cutoff");
  assert.equal(await bookings.setDiditSession.handler(ctx, { bookingId: future._id, sessionId: "future-session", claimId: "future-claim" }), true,
    "a future rental can still bind a fresh Didit session");
  assert.equal(verification.verificationWindowClosed(future, now), false);

  const cancelled = put("bookings", { ...booking, _id: "cancelled-late-rental", status: "cancelled", verificationLateOverrideAt: undefined, verificationLateOverrideReason: undefined });
  const cancelledState = financialState(cancelled);
  await assert.rejects(bookings.adminAllowLateVerification.handler(ctx, {
    token: "late-verification-admin", bookingId: cancelled._id, reason: "The renter contacted the team.",
  }), /Only this paid Didit rental/i, "a cancelled rental cannot be reopened by this override");
  assert.deepEqual(financialState(cancelled), cancelledState, "a rejected override leaves cancellation and money records unchanged");
}

run().then(() => console.log("PASS late verification cutoff: shared two-hour fence, reasoned admin override, payment/status isolation and future-rental parity"))
  .catch(error => { console.error(error); process.exitCode = 1; });
