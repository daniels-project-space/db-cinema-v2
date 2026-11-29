const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

const source = ts.createSourceFile("bookings.ts", fs.readFileSync("convex/bookings.ts", "utf8"), ts.ScriptTarget.Latest, true);
const expected = new Map([
  ...["checkoutCreationRejected", "createPending", "placeHolds", "releaseExpiredHolds", "expireUnpaidPending", "recordPaidCheckoutReceipt", "restoreReleasedVerificationHold", "confirm", "attachAddon", "markReturnedStatus", "setIdentity", "setDiditResult", "_finalizeCancellation", "expireRentalVerifications", "revokeVerificationReuse", "applyVerificationReuse"].map(name => [name, "fencedInternalMutation"]),
  ...["adminSetStatus", "adminSetIdStatus", "adminRequireReverification", "adminSuspendVerificationReuse"].map(name => [name, "fencedMutation"]),
]);
for (const statement of source.statements) {
  if (!ts.isVariableStatement(statement)) continue;
  for (const declaration of statement.declarationList.declarations) {
    const name = declaration.name.getText(source);
    if (!expected.has(name)) continue;
    assert.ok(declaration.initializer && ts.isCallExpression(declaration.initializer));
    assert.equal(declaration.initializer.expression.getText(source), expected.get(name), `${name} must use the release fence`);
    expected.delete(name);
  }
}
assert.deepEqual([...expected.keys()], [], "expected booking writers must exist");

for (const file of ["convex/rentalSwapState.ts", "convex/rentalAdditionState.ts"]) {
  const writer = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  const declarations = writer.statements.flatMap(statement => ts.isVariableStatement(statement) ? [...statement.declarationList.declarations] : []);
  const apply = declarations.find(declaration => declaration.name.getText(writer) === "apply");
  assert.ok(apply?.initializer && ts.isCallExpression(apply.initializer), `${file} must export its apply mutation`);
  assert.equal(apply.initializer.expression.getText(writer), "fencedInternalMutation", `${file} apply must use the release fence`);
}

process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
const bookings = load("convex/bookings.ts");
(async () => {
  const state = put("shared_stock_release_write_fence", { key: "shared-stock", state: "locked", generation: 1, updatedAt: 1 });
  const booking = put("bookings", { status: "pending_payment", lineItems: [] });
  await assert.rejects(bookings.checkoutCreationRejected.handler({ db }, { bookingId: booking._id }), /recovery is in progress/);
  assert.equal(booking.status, "pending_payment");
  const paidBooking = put("bookings", { status: "pending_payment", stripeCheckoutSessionId: "cs_fence", total: 10, currency: "GBP", lineItems: [] });
  await assert.rejects(bookings.recordPaidCheckoutReceipt.handler({ db }, { bookingId: paidBooking._id, sessionId: "cs_fence", paymentIntentId: "pi_fence", amountTotalPence: 1000, currency: "GBP", paymentStatus: "paid" }), /recovery is in progress/);
  assert.equal(paidBooking.checkoutPaidAt, undefined);
  state.state = "open";
  await bookings.checkoutCreationRejected.handler({ db }, { bookingId: booking._id });
  assert.equal(booking.status, "cancelled");
  delete process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL;
  console.log("PASS booking stock writer registrations and checkout rejection fence; other writers remain unqualified.");
})().catch(error => { console.error(error); process.exitCode = 1; });
