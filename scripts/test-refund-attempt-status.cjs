const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "fixture-owner";
const operations = load("convex/rentalOperations.ts");
const booking = put("bookings", {});
const otherBooking = put("bookings", {});
const requestId = "refund-attempt-0123456789";
const args = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, requestId };

(async () => {
  assert.equal(await operations.refundAttemptStatus.handler({ db }, { ...args, token: "invalid", readAttempt: 1 }), null);
  assert.deepEqual(await operations.refundAttemptStatus.handler({ db }, args), { state: "unknown" }, "Absence is not proof that an in-flight attempt failed");
  const abandonedArgs = { ...args, requestId: "refund-abandoned-012345" };
  await assert.rejects(operations.abandonUnregisteredRefundAttempt.handler({ db }, { ...abandonedArgs, token: "invalid" }));
  assert.deepEqual(await operations.abandonUnregisteredRefundAttempt.handler({ db }, abandonedArgs), { state: "abandoned" });
  assert.deepEqual(await operations.abandonUnregisteredRefundAttempt.handler({ db }, abandonedArgs), { state: "abandoned" }, "Closing an unregistered attempt is idempotent");
  assert.deepEqual(await operations.refundAttemptStatus.handler({ db }, abandonedArgs), { state: "abandoned" });
  await assert.rejects(operations.prepareRefund.handler({ db }, { ...abandonedArgs, reason: "Refund requested" }), /closed before registration/, "A delayed registration cannot execute after abandonment");
  await assert.rejects(operations.abandonUnregisteredRefundAttempt.handler({ db }, { ...abandonedArgs, bookingId: otherBooking._id }), /records conflict/);
  const refund = put("rental_refunds", { bookingId: booking._id, requestId, status: "pending", amountPence: 1500, reason: "Private reason", stripeRefundId: "re_private" });
  assert.deepEqual(await operations.abandonUnregisteredRefundAttempt.handler({ db }, args), { state: "registered" }, "A registered attempt cannot be abandoned");
  await assert.rejects(operations.abandonUnregisteredRefundAttempt.handler({ db }, { ...args, bookingId: otherBooking._id }), /records conflict/, "An attempt belonging to another rental cannot be treated as registered here");
  assert.deepEqual(await operations.refundAttemptStatus.handler({ db }, args), { state: "found", status: "pending", amountPence: 1500 });
  assert.deepEqual(await operations.refundAttemptStatus.handler({ db }, { ...args, bookingId: otherBooking._id, readAttempt: 1 }), { state: "unknown" }, "Another rental cannot disclose the attempt");
  refund.status = "succeeded";
  assert.deepEqual(await operations.refundAttemptStatus.handler({ db }, args), { state: "found", status: "succeeded", amountPence: 1500 });
  put("rental_refunds", { bookingId: booking._id, requestId, status: "succeeded", amountPence: 1500 });
  assert.deepEqual(await operations.refundAttemptStatus.handler({ db }, args), { state: "unknown" }, "Duplicate identities require review");
  await assert.rejects(operations.abandonUnregisteredRefundAttempt.handler({ db }, args), /records conflict/, "Duplicate registered attempts cannot appear safe to resume");
  const mixedRequestId = "refund-mixed-0123456789";
  put("rental_refunds", { bookingId: booking._id, requestId: mixedRequestId, status: "pending", amountPence: 100 });
  put("rental_refund_abandoned_attempts", { bookingId: booking._id, requestId: mixedRequestId, createdAt: Date.now() });
  await assert.rejects(operations.abandonUnregisteredRefundAttempt.handler({ db }, { ...args, requestId: mixedRequestId }), /records conflict/, "A registered and abandoned identity must not be reported as safe");
  console.log("PASS admin refund attempt status: authorization, scoped lookup, unknown absence and duplicate identity.");
})().catch(error => { console.error(error); process.exitCode = 1; });
