const assert = require("node:assert/strict");
const { load, db, put, setMock, tables } = require("./lib/rentalTestHarness.cjs");

let providerCalls = 0;
setMock("stripe", { default: class { constructor() { providerCalls++; throw Error("No provider access in registration"); } } });
process.env.ADMIN_TOKEN = "fixture-owner";
const operations = load("convex/rentalOperations.ts");
const checkout = load("convex/checkout.ts");
const { rentalControlsSnapshot } = load("convex/lib/rentalControlsSnapshot.ts");
const ctx = { db, scheduler: { runAfter: async () => {} }, runMutation: async (ref, args) => operations[ref.split(".")[1]].handler(ctx, args) };
const booking = put("bookings", { status: "active", idVerificationSource: "reused_didit", verificationReusedFrom: "missing-source", total: 100, depositAmount: 0, stripePaymentIntentId: "pi_fixture", lineItems: [], guestEmail: "test@example.invalid" });
const args = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, requestId: "refund-registration-001", amountPence: 1500, reason: "Synthetic refund reason", expectedSnapshot: rentalControlsSnapshot(booking, []) };

(async () => {
  for (const token of ["", "invalid", `${process.env.ADMIN_TOKEN} `]) {
    for (const entry of [checkout.registerRentalRefund, checkout.refundRental]) {
      await assert.rejects(entry.handler(ctx, { ...args, token }), /unauthori[sz]ed/i);
    }
  }
  assert.equal(tables.get("rental_refunds")?.length ?? 0, 0, "Unauthorized registration and execution cannot create a refund job");
  assert.equal(providerCalls, 0, "Unauthorized execution must not contact Stripe");
  for (const field of ['cancellationDecision','returnDecision','activeAdditionId','activeDeliveryQuoteId','activeExtensionId','activePriceAdjustmentId','activeItemSwapId']) {
    await db.patch(booking._id,{[field]:'other-operation'});
    await assert.rejects(checkout.registerRentalRefund.handler(ctx, {...args,expectedSnapshot:rentalControlsSnapshot(booking,[])}),/Finish the open cancellation/,`${field}: refund registration rejects competing operations`);
    assert.equal(tables.get('rental_refunds')?.length ?? 0,0);
    await db.patch(booking._id,{[field]:undefined});
  }
  await assert.rejects(checkout.registerRentalRefund.handler(ctx, { ...args, expectedSnapshot: "" }), /Review the rental/);
  assert.deepEqual(await checkout.registerRentalRefund.handler(ctx, args), { status: "prepared", amountPence: 1500 });
  assert.deepEqual(await checkout.registerRentalRefund.handler(ctx, args), { status: "prepared", amountPence: 1500 }, "Exact registration replay returns the original job");
  await assert.rejects(checkout.registerRentalRefund.handler(ctx, { ...args, amountPence: 2000 }), /amount changed/);
  await assert.rejects(checkout.registerRentalRefund.handler(ctx, { ...args, requestId: "refund-registration-002", expectedSnapshot: rentalControlsSnapshot(booking, tables.get("rental_refunds")) }), /still processing/);
  assert.equal(tables.get("rental_refunds").length, 1);
  put("rental_refunds", { ...tables.get("rental_refunds")[0], _id: "duplicate-refund", status: "pending" });
  await assert.rejects(checkout.registerRentalRefund.handler(ctx, args), /records conflict/);
  await assert.rejects(checkout.refundRental.handler(ctx, args), /records conflict/, "Execution must also reject ambiguous replay before contacting Stripe");
  assert.equal(providerCalls, 0, "Registration must not contact the payment provider");
  console.log("PASS refund registration: authenticated, source-independent, exact replay, distinct in-flight request fenced and no provider call.");
})().catch(error => { console.error(error); process.exitCode = 1; });
