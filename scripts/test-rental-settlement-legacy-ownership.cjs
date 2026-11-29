const assert = require("node:assert/strict");
const { load, db, put, tables, setMock } = require("./lib/rentalTestHarness.cjs");
const stock = load("convex/swapStockOperations.ts");
const messages = [], alerts = [];
setMock("./lib/rentalChat", { postRentalMessage: async (_ctx, message) => messages.push(message) });
setMock("./lib/adminPush", { queueOwnerNotification: async (_ctx, alert) => alerts.push(alert) });
setMock("./swapStockOperations", { assertStockExecution: async () => {}, assertStockPrepared: async () => {}, releaseClosedClaim: async () => {}, queueCompensatedRelease: async () => {} });
setMock("./lib/shared_stock_sync", { assertFreshSharedStock: async () => {} });
setMock("./lib/rentalSwapAuthority", { swapAuthorityAvailable: () => true, assertSwapAuthorityAvailable: () => {}, rentalItemSwapFeatureReady: () => true });
const swapState = load("convex/rentalSwapState.ts");
const requests = load("convex/lib/rentalRequestExecution.ts");
const ctx = { db, scheduler: { runAfter: async () => {} } };
const migration = put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
function account(email) { return put("accounts", { email, normalizedEmail: email, emailVerifiedAt: Date.now() }); }

(async () => {
  const unique = account("settlement-unique@example.invalid");
  const ambiguous = account("settlement-duplicate@example.invalid");
  account(ambiguous.email);
  for (const [kind, operation] of [["dates", "reschedule"], ["cancel", "cancellation"], ["handover", "handover"]]) {
    for (const [owner, allowed] of [[unique, true], [ambiguous, false]]) {
      const booking = put("bookings", { guestEmail: owner.email });
      const request = put("rental_change_requests", { bookingId: booking._id, accountId: owner._id, kind, status: "approved" });
      if (allowed) {
        await requests.startRequest(ctx, booking, request._id, operation, "same-key");
        await requests.finishRequest(ctx, booking, request._id, operation, "same-key", "applied");
        assert.equal(request.execution.status, "applied");
      } else {
        await assert.rejects(requests.startRequest(ctx, booking, request._id, operation, "same-key"), /approved request/);
        await assert.rejects(requests.finishRequest(ctx, booking, request._id, operation, "same-key", "applied"), /approved request/);
        assert.equal(request.execution, undefined);
      }
    }
  }
  const linkedBooking = put("bookings", { accountId: ambiguous._id, guestEmail: ambiguous.email });
  const linkedRequest = put("rental_change_requests", { bookingId: linkedBooking._id, accountId: ambiguous._id, kind: "dates", status: "approved" });
  await requests.startRequest(ctx, linkedBooking, linkedRequest._id, "reschedule", "linked");
  assert.equal(linkedRequest.execution.status, "processing", "explicit account ownership survives duplicate email addresses");
  migration.complete = false;
  const pendingBooking = put("bookings", { guestEmail: unique.email });
  const pendingRequest = put("rental_change_requests", { bookingId: pendingBooking._id, accountId: unique._id, kind: "dates", status: "approved" });
  await assert.rejects(requests.startRequest(ctx, pendingBooking, pendingRequest._id, "reschedule", "pending"), /approved request/);
  migration.complete = true;
  const mixed = put("accounts", { email: "Mixed-Settlement@example.invalid", normalizedEmail: "mixed-settlement@example.invalid", emailVerifiedAt: Date.now() });
  const mixedBooking = put("bookings", { guestEmail: "mixed-settlement@example.invalid" });
  const mixedRequest = put("rental_change_requests", { bookingId: mixedBooking._id, accountId: mixed._id, kind: "dates", status: "approved" });
  await assert.rejects(requests.startRequest(ctx, mixedBooking, mixedRequest._id, "reschedule", "mixed"), /approved request/, "a mixed-case account cannot bypass normalized ownership migration");
  assert.equal(mixedRequest.execution, undefined);

  for (const [owner, linked, allowed] of [[unique, false, true], [ambiguous, false, false], [ambiguous, true, true]]) {
    const booking = put("bookings", { guestEmail: owner.email, ...(linked ? { accountId: owner._id } : {}), status: "confirmed" });
    const swap = put("rental_item_swaps", { bookingId: booking._id, accountId: owner._id, status: "accepted", acceptedAt: Date.now(), acceptanceText: "accepted", quote: { deltaPence: 1000 } });
    booking.activeItemSwapId = swap._id;
    if (allowed) assert.equal((await swapState.authorizeExecution.handler(ctx, { id: swap._id }))._id, swap._id);
    else await assert.rejects(swapState.authorizeExecution.handler(ctx, { id: swap._id }), /account changed/);
    swap.sessionId = `cs-${swap._id}`;
    const before = messages.length;
    await swapState.asyncPaymentFailed.handler(ctx, { id: swap._id, sessionId: swap.sessionId, amountPence: 1000, currency: "gbp" });
    assert.equal(messages.length - before, allowed ? 1 : 0, "payment failure updates never reach an ambiguous legacy account");
  }

  const booking = put("bookings", { guestEmail: ambiguous.email, status: "confirmed" });
  const swap = put("rental_item_swaps", { bookingId: booking._id, accountId: ambiguous._id, status: "accepted", acceptedAt: Date.now(), quote: { deltaPence: 1000 }, paymentSessionState: "not_started" });
  booking.activeItemSwapId = swap._id;
  swap.acceptanceText = "accepted";
  swap.quote.deltaPence = -1000;
  swap.stockAppliedAt = Date.now();
  await assert.rejects(swapState.prepareRefund.handler(ctx, { id: swap._id }), /account changed/, "a staged refund cannot proceed through an ambiguous legacy account");
  swap.stockAppliedAt = undefined;
  swap.quote.deltaPence = 0;
  const previousBridge = process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL;
  process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL = "true";
  try {
    await assert.rejects(swapState.apply.handler(ctx, { id: swap._id }), /account changed/, "settlement cannot apply to an ambiguous legacy account");
  } finally {
    previousBridge === undefined ? delete process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL : process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL = previousBridge;
  }
  swap.quote.deltaPence = 1000;
  const request = { operation: "acquire", args: { requestId: "ambiguous-stock" } };
  const operation = put("swap_stock_operations", { swapId: swap._id, operation: "acquire", request, state: "pending", leaseToken: "legacy-ownership" });
  const before = (tables.get("messages") ?? []).length;
  await stock.record.handler(ctx, { id: operation._id, token: "legacy-ownership", request, receipt: { state: "capacity_conflict" } });
  assert.equal(swap.status, "accepted", "ambiguous account is not automatically notified or unlocked");
  assert.equal(booking.activeItemSwapId, swap._id);
  assert.equal((tables.get("messages") ?? []).length, before);
  assert.ok((tables.get("admin_notifications") ?? []).some(row => row.eventKey === `swap-unavailable-owner-review:${swap._id}`), "ambiguous stock conflict is escalated for account review");
  assert.ok(alerts.length > 0, "payment uncertainty remains visible to the team");
  console.log("PASS legacy ownership fences for approved rental requests, swap execution, payment-failure messages and stock conflicts; synthetic data only.");
})().catch(error => { console.error(error); process.exitCode = 1; });
