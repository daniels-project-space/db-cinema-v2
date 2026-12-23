const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");

Object.assign(process.env, {
  ADMIN_TOKEN: "fixture-admin",
  DBCINEMA_DATE_STOCK_TRANSFER_ENABLED: "true",
  SHARED_STOCK_AUTHORITY_READY: "enabled",
  SHARED_STOCK_BRIDGE_EXPERIMENTAL: "true",
  RMV2_OUTBOUND_ENABLED: "true",
  RMV2_WEBHOOK_URL: "https://fixture-manager.convex.site/dbcinema/booking-sync",
  RMV2_WEBHOOK_SECRET: "fixture-booking-sync",
  SHARED_STOCK_WEBSITE_SECRET: "fixture-shared-stock-secret-over-32",
});
const operations = h.load("convex/rentalOperations.ts");
const { queueRevenueEvidenceSync } = h.load("convex/lib/rentalRevenueSync.ts");
const { rentalControlsSnapshot } = h.load("convex/lib/rentalControlsSnapshot.ts");
const { stockAllocationFingerprint } = h.load("shared/stockAllocationFingerprint.ts");
const { paidPendingStockItems, paidPendingStockFingerprint } = h.load("convex/lib/paidPendingStockItems.ts");
const { confirm, recordPaidCheckoutReceipt } = h.load("convex/bookings.ts");
const { bookingReadyForStockClaim } = h.load("convex/lib/bookingStockClaim.ts");
const day = 86_400_000;
const start = (Math.floor(Date.now() / day) + 10) * day;
const jobs = [];
const ctx = {
  db: h.db,
  scheduler: { runAfter: async (...args) => jobs.push(args) },
  runMutation: async (ref, args) => {
    const [module, name] = ref.split(".");
    assert.equal(module, "rentalOperations");
    return operations[name].handler(ctx, args);
  },
};

h.put("rmv2_sync_state", {
  key: "shared-stock-v1", status: "ok", lastSyncedAt: Date.now(),
  cursor: JSON.stringify({ checkedAt: Date.now() }),
});

function bookingFixture() {
  const account = h.put("accounts", { email: "date-transfer@example.invalid", emailVerifiedAt: Date.now() });
  const unit = h.put("inventory_units", { name: "Camera", quantityOwned: 3, rmv2ItemId: "fixture-camera" });
  const listing = h.put("listings", {
    title: "Camera kit", active: true, depositAmount: 10,
    components: [{ inventoryUnitId: unit._id, qty: 1 }],
  });
  const booking = h.put("bookings", {
    accountId: account._id, guestEmail: account.email, status: "confirmed",
    pickupTime: "10:00", returnTime: "18:00",
    lineItems: [{ listingId: listing._id, title: listing.title, start, end: start + day, qty: 1, lineTotal: 50 }],
    subtotal: 50, total: 50, rmv2Revision: 7, rmv2DeliveredRevision: 7, rmv2SyncStatus: "delivered",
    cancellationPolicyStart: start,
  });
  const original = h.put("reservations", {
    bookingId: booking._id, inventoryUnitId: unit._id, listingId: listing._id,
    start, end: start + day, qty: 1, source: "site", status: "confirmed",
  });
  return { booking, original };
}

function reschedule(booking) {
  return operations.reschedule.handler(ctx, {
    token: process.env.ADMIN_TOKEN, bookingId: booking._id, start: start + day,
    reason: "Agreed new collection date", expectedSnapshot: rentalControlsSnapshot(booking, []),
  });
}

async function stage(fixture = bookingFixture()) {
  const result = await reschedule(fixture.booking);
  assert.equal(result.status, "pending");
  const operation = h.tables.get("rental_date_stock_transfers").find(row => row.operationId === result.operationId);
  const candidates = h.tables.get("reservations").filter(row => row.bookingId === fixture.booking._id && row.externalRef);
  assert.equal(candidates.length, 1, "The overlapping move holds only its additional interval");
  assert(candidates[0].start > fixture.original.start);
  assert.equal(candidates[0].status, "hold");
  return { ...fixture, operation, candidate: candidates[0] };
}

function fingerprint(windows) {
  return JSON.stringify(windows.map(({ itemId, start, end, quantity }) => [itemId, start, end, quantity]));
}

function installManager(fixture, { loseFirstCommit = false, loseFirstAbort = false, capacityConflict = false, corruptPrepare = false, beforeCommitResponse } = {}) {
  const { booking, original, candidate, operation } = fixture;
  const phases = [];
  let immutablePayload;
  global.fetch = async (url, init) => {
    assert.equal(url, process.env.RMV2_WEBHOOK_URL, "The test intercepts the authenticated outbound HTTP call");
    assert.equal(init.headers["x-dbcinema-sync-token"], process.env.RMV2_WEBHOOK_SECRET);
    const envelope = JSON.parse(init.body);
    assert.deepEqual(Object.keys(envelope), ["booking"]);
    const { dateStockTransfer: transfer, ...payload } = envelope.booking;
    const { phase } = transfer;
    assert.equal(payload.id, booking._id);
    assert.equal(payload.revision, 8);
    assert.equal(transfer.operationId, operation.operationId);
    assert.deepEqual(transfer.oldWindows, operation.oldWindows);
    assert.deepEqual(transfer.newWindows, operation.newWindows);
    immutablePayload ??= payload;
    assert.deepEqual(payload, immutablePayload, "Every phase and replay must send the same frozen booking");
    assert.equal(booking.lineItems[0].start, start, "The website keeps the original dates until the exact commit response");
    assert.equal(original.status, operation.paidDiditDateCorrection ? "hold" : "confirmed");
    assert.equal(transfer.version, operation.paidDiditDateCorrection ? 2 : 1);
    if (candidate) assert.equal(candidate.status, "hold");
    phases.push(phase);
    if (loseFirstCommit && phase === "commit" && phases.filter(value => value === "commit").length === 1) {
      throw new Error("Synthetic response lost after commit could have been applied");
    }
    if (loseFirstAbort && phase === "abort" && phases.filter(value => value === "abort").length === 1) {
      throw new Error("Synthetic abort acknowledgement lost");
    }
    const base = { ok: true, version: 1, bookingId: booking._id, receivedRevision: 8, appliedRevision: phase === "commit" ? 8 : 7 };
    if (capacityConflict && phase === "prepare") {
      return Response.json({ ...base, outcome: "ignored", reason: "date_transfer_capacity_conflict" });
    }
    const state = { prepare: "prepared", commit: "committed", abort: "aborted" }[phase];
    const outcome = { prepare: "date_transfer_prepared", commit: loseFirstCommit ? "unchanged" : "applied", abort: "date_transfer_aborted" }[phase];
    if (phase === "commit") beforeCommitResponse?.();
    return Response.json({
      ...base, outcome, dateStockTransferAcknowledgement: {
        version: operation.paidDiditDateCorrection ? 2 : 1, state, operationId: corruptPrepare && phase === "prepare" ? "other-operation" : operation.operationId,
        ...(operation.paidDiditDateCorrection ? { paidClaimFingerprint: paidPendingStockFingerprint(paidPendingStockItems(payload.physicalReservations)) } : {}),
        sourceRevision: 7, bookingRevision: 8,
        oldFingerprint: fingerprint(transfer.oldWindows), newFingerprint: fingerprint(transfer.newWindows),
      },
    });
  };
  return phases;
}

async function runWorker(fixture) {
  await operations.processDateStockTransfer.handler(ctx, { transferId: fixture.operation._id });
}

(async () => {
  const priorFetch = global.fetch;
  try {
    const paid = bookingFixture();
    const paidAt = Date.now() - 2000, verifiedAt = Date.now() - 1000;
    Object.assign(paid.booking, { status: "pending_verification", verificationProvider: "didit", idVerifyStatus: "verified", idVerificationSource: "didit",
      idVerifiedAt: verifiedAt, diditDecisionAt: verifiedAt, verificationExpiresAt: start + 5 * day, verificationConfirmationIssue: "rental_window_expired",
      verificationChecks: { identity: "approved", selfie: "approved", address: "approved" }, currency: "GBP", checkoutPaidAt: paidAt,
      checkoutPaymentAmountPence: 5000, checkoutPaymentCurrency: "GBP", checkoutPaymentStatus: "paid", stripeCheckoutSessionId: "cs_paid_date", stripePaymentIntentId: "pi_paid_date" });
    paid.original.status = "hold";
    paid.booking.stockHoldFingerprint = stockAllocationFingerprint(paid.booking, [paid.original]);
    await assert.rejects(reschedule(paid.booking), /not enabled for paid date corrections/);
    process.env.DBCINEMA_PAID_PENDING_DATE_TRANSFER_ENABLED = "true";
    const oldItems = paidPendingStockItems([{ rmv2ItemId: "fixture-camera", start, end: start + day, qty: 1, pickupTime: "10:00", returnTime: "18:00" }]);
    const checkoutClaim = h.put("booking_stock_claims", { bookingId: paid.booking._id, sessionId: paid.booking.stripeCheckoutSessionId,
      paymentIntentId: paid.booking.stripePaymentIntentId, state: "executed", managerRequestId: `booking_${paid.booking._id}`,
      items: oldItems, fingerprint: paidPendingStockFingerprint(oldItems), attempts: 0, createdAt: paidAt, updatedAt: paidAt });
    const paidTransfer = await stage(paid);
    const paidReceipt = { bookingId: paid.booking._id, sessionId: paid.booking.stripeCheckoutSessionId,
      paymentIntentId: paid.booking.stripePaymentIntentId, amountTotalPence: 5000, currency: "GBP", paymentStatus: "paid" };
    assert.equal((await recordPaidCheckoutReceipt.handler(ctx, paidReceipt)).dateStockTransferPending, true);
    assert.equal((await confirm.handler(ctx, { bookingId: paidReceipt.bookingId, paymentIntentId: paidReceipt.paymentIntentId })).dateStockTransferPending, true);
    assert.equal(bookingReadyForStockClaim(paid.booking, paidReceipt.sessionId, paidReceipt.paymentIntentId), false);
    const paidPhases = installManager(paidTransfer, { loseFirstCommit: true });
    const paidJobOffset = jobs.length;
    await runWorker(paidTransfer);
    await runWorker(paidTransfer);
    await runWorker(paidTransfer);
    assert.equal(paid.booking.status, "pending_verification");
    assert.equal(paid.original.status, "hold");
    await operations.resumeDateStockTransfer.handler(ctx, { token: process.env.ADMIN_TOKEN, bookingId: paid.booking._id, operationId: paidTransfer.operation.operationId });
    await runWorker(paidTransfer);
    await runWorker(paidTransfer);
    assert.deepEqual(paidPhases, ["prepare", "commit", "commit"]);
    assert.equal(paidTransfer.operation.status, "committed");
    assert.equal(paid.booking.status, "pending_verification");
    assert.equal(paid.booking.lineItems[0].start, start + day);
    assert.equal(paid.booking.verificationConfirmationIssue, undefined);
    assert.equal(paid.original.status, "cancelled");
    const paidHolds = h.tables.get("reservations").filter(row => row.bookingId === paid.booking._id && row.status === "hold");
    assert.equal(paidHolds.length, 1);
    assert.equal(paid.booking.stockHoldFingerprint, stockAllocationFingerprint(paid.booking, paidHolds));
    assert.equal(checkoutClaim.items[0].start, oldItems[0].start + day);
    assert.equal(checkoutClaim.bookingRevision, 8);
    assert.equal(checkoutClaim.fingerprint, paidPendingStockFingerprint(checkoutClaim.items));
    assert(jobs.slice(paidJobOffset).some(([,ref]) => ref === "checkout.confirmAfterVerification"));
    assert(!jobs.slice(paidJobOffset).some(([,ref]) => ref === "notify.changeEmail"));

    // An explicitly authorized admin move of an unverified paid booking keeps
    // the Manager hold and queues a fresh link only after the stock commit.
    const unverified = bookingFixture();
    Object.assign(unverified.booking, { status: "pending_verification", verificationProvider: "didit", idVerifyStatus: "required",
      currency: "GBP", checkoutPaidAt: paidAt, checkoutPaymentAmountPence: 5000, checkoutPaymentCurrency: "GBP",
      checkoutPaymentStatus: "paid", stripeCheckoutSessionId: "cs_unverified", stripePaymentIntentId: "pi_unverified" });
    unverified.original.status = "hold";
    unverified.booking.stockHoldFingerprint = stockAllocationFingerprint(unverified.booking, [unverified.original]);
    const unverifiedTransfer = await stage(unverified);
    installManager(unverifiedTransfer);
    const unverifiedJobOffset = jobs.length;
    for (let attempt = 0; attempt < 5 && unverifiedTransfer.operation.status !== "committed"; attempt++) await runWorker(unverifiedTransfer);
    assert.equal(unverifiedTransfer.operation.status, "committed", unverifiedTransfer.operation.safeError);
    assert.equal(unverified.booking.idVerifyStatus, "required");
    assert.equal(unverified.booking.status, "pending_verification");
    assert.equal(unverified.booking.lineItems[0].start, start + day);
    assert(!jobs.slice(unverifiedJobOffset).some(([,ref]) => ref === "checkout.confirmAfterVerification"));
    assert(h.tables.get("rental_email_deliveries").some(row => row.bookingId === unverified.booking._id && row.kind === "verification_reminder"));
    await runWorker(unverifiedTransfer);
    assert.equal(h.tables.get("rental_email_deliveries").filter(row => row.bookingId === unverified.booking._id && row.kind === "verification_reminder").length, 1);

    const success = await stage();
    const phases = installManager(success, { loseFirstCommit: true });
    const jobOffset = jobs.length;
    await queueRevenueEvidenceSync(ctx, success.booking._id);
    await queueRevenueEvidenceSync(ctx, success.booking._id);
    assert.equal(success.booking.rmv2RevenueEvidencePending, true);
    assert.equal(success.booking.rmv2Revision, 7, "New cash proof cannot disturb an in-flight stock transfer revision");
    await runWorker(success);
    assert.equal(success.operation.status, "prepared");
    success.operation.deltaWindows = success.operation.deltaWindows.map(({ end, itemId, quantity, start }) => ({ end, itemId, quantity, start }));
    await runWorker(success);
    assert.equal(success.operation.status, "commit_pending", "Window identity survives Convex's persisted object field order");
    await runWorker(success);
    assert.equal(success.operation.status, "commit_pending");
    assert.equal((h.tables.get("rental_schedule_audits") ?? []).filter(row => row.bookingId === success.booking._id).length, 0, "No committed audit before manager acknowledgement");
    assert.equal(success.candidate.status, "hold");
    assert.equal(success.booking.rmv2Revision, 7);
    assert(!jobs.slice(jobOffset).some(([, ref]) => ref === "notify.changeEmail"));
    await operations.resumeDateStockTransfer.handler(ctx, {
      token: process.env.ADMIN_TOKEN, bookingId: success.booking._id, operationId: success.operation.operationId,
    });
    await runWorker(success);
    await runWorker(success);
    assert.deepEqual(phases, ["prepare", "commit", "commit"]);
    assert.equal(success.operation.status, "committed");
    const scheduleAudits = (h.tables.get("rental_schedule_audits") ?? []).filter(row => row.bookingId === success.booking._id);
    assert.equal(scheduleAudits.length, 1, "A retried commit records exactly one date change");
    assert.equal(scheduleAudits[0].actor, "admin_shared_credential");
    assert.equal(scheduleAudits[0].operationId, success.operation.operationId);
    assert.equal(scheduleAudits[0].previous[0].start, start);
    assert.equal(scheduleAudits[0].next[0].start, start + day);
    assert.equal(scheduleAudits[0].previous[0].listingId, scheduleAudits[0].next[0].listingId);
    assert.equal(success.booking.lineItems[0].start, start + day);
    assert.equal(success.booking.rmv2DeliveredRevision, 8);
    assert.equal(success.booking.activeDateStockTransferId, undefined);
    assert.equal(success.booking.rmv2Revision, 9, "The deferred cash proof is delivered after the stock commit");
    assert.equal(success.booking.rmv2RevenueEvidencePending, undefined);
    assert.equal(success.booking.rmv2SyncStatus, "pending");
    assert.equal(success.original.status, "cancelled");
    assert.equal(success.candidate.status, "cancelled");
    const dateEmails = jobs.slice(jobOffset).filter(([, ref]) => ref === "notify.changeEmail");
    const { rentalItemDateFingerprint: committedDateFingerprint } = h.load("convex/lib/rentalEmailQueue.ts");
    assert.equal(dateEmails.length, 1);
    assert.equal(dateEmails[0][2].expectedAccountId, success.booking.accountId);
    assert.equal(dateEmails[0][2].rescheduleDates, committedDateFingerprint(success.booking));

    const handoverFixture = bookingFixture();
    const handoverResult = await operations.changeHandoverTimes.handler(ctx, {
      token: process.env.ADMIN_TOKEN, bookingId: handoverFixture.booking._id, requestId: "fixture-return-stage-001",
      lineIndexes: [0], kind: "return", time: "19:00", expectedSnapshot: rentalControlsSnapshot(handoverFixture.booking),
      reason: "Agreed return time",
    });
    assert.equal(handoverResult.pending, true);
    handoverFixture.operation = h.tables.get("rental_date_stock_transfers").find(row => row.operationId === handoverResult.operationId);
    handoverFixture.candidate = h.tables.get("reservations").find(row => row.bookingId === handoverFixture.booking._id && row.externalRef);
    assert.equal(handoverFixture.operation.deltaWindows.length, 0, "A shorter allocation needs no extra hold");
    const handoverPhases = installManager(handoverFixture);
    const handoverAudits = () => (h.tables.get("rental_schedule_audits") ?? []).filter(row => row.bookingId === handoverFixture.booking._id);
    await runWorker(handoverFixture);
    await runWorker(handoverFixture);
    assert.equal(handoverAudits().length, 0, "A staged clock change is not yet a completed audit");
    await runWorker(handoverFixture);
    assert.deepEqual(handoverPhases, ["prepare", "commit"]);
    assert.equal(handoverAudits().length, 1);
    assert.equal(handoverAudits()[0].kind, "return");
    assert.equal(handoverAudits()[0].requestId, "fixture-return-stage-001");
    assert.equal(handoverAudits()[0].previous[0].returnTime, "18:00");
    assert.equal(handoverAudits()[0].next[0].returnTime, "19:00");

    const blocked = await stage();
    const rejectedPhases = installManager(blocked, { capacityConflict: true });
    await queueRevenueEvidenceSync(ctx, blocked.booking._id);
    await runWorker(blocked);
    assert.deepEqual(rejectedPhases, ["prepare", "abort"]);
    assert.equal(blocked.operation.status, "aborted");
    assert.equal((h.tables.get("rental_schedule_audits") ?? []).filter(row => row.bookingId === blocked.booking._id).length, 0, "Aborted moves do not appear as completed changes");
    assert.equal(blocked.candidate.status, "cancelled");
    assert.equal(blocked.original.status, "confirmed");
    assert.equal(blocked.booking.lineItems[0].start, start);
    assert.equal(blocked.booking.activeDateStockTransferId, undefined);
    assert.equal(blocked.booking.rmv2RevenueEvidencePending, undefined);
    assert.equal(blocked.booking.rmv2Revision, 8, "Aborting also delivers deferred financial proof");

    const interruptedAbort = await stage();
    const abortPhases = installManager(interruptedAbort, { capacityConflict: true, loseFirstAbort: true });
    await runWorker(interruptedAbort);
    assert.equal(interruptedAbort.operation.status, "aborting");
    assert.equal(interruptedAbort.operation.safeError, "manager_conflict", "Transport retry keeps the original reason the date change could not proceed");
    assert.equal(interruptedAbort.original.status, "confirmed");
    assert.equal(interruptedAbort.candidate.status, "hold");
    interruptedAbort.operation.dueAt = Date.now();
    await runWorker(interruptedAbort);
    assert.deepEqual(abortPhases, ["prepare", "abort", "abort"]);
    assert.equal(interruptedAbort.operation.status, "aborted");
    assert.equal(interruptedAbort.operation.safeError, "manager_conflict");
    assert.equal(interruptedAbort.original.status, "confirmed");
    assert.equal(interruptedAbort.candidate.status, "cancelled");
    assert.equal(interruptedAbort.booking.activeDateStockTransferId, undefined);
    const abortMessages = (h.tables.get("messages") ?? []).filter(row => row.bookingId === interruptedAbort.booking._id);
    assert.equal(abortMessages.length, 1, "The renter is notified only when Manager acknowledges the abort");
    assert.match(abortMessages[0].text, /original booking dates.*equipment is unavailable.*choose another time/i);

    const changedHold = await stage();
    const changedHoldPhases = installManager(changedHold);
    await runWorker(changedHold);
    changedHold.candidate.qty += 1;
    await runWorker(changedHold);
    assert.deepEqual(changedHoldPhases, ["prepare", "abort"], "A modified provisional allocation cannot reach remote commit");
    assert.equal(changedHold.operation.status, "review");
    assert.equal(changedHold.candidate.status, "hold", "A modified local ledger is preserved for reconciliation");
    assert.equal(changedHold.original.status, "confirmed");
    assert.equal(changedHold.booking.lineItems[0].start, start);
    const reviewAlerts = fixture => (h.tables.get("admin_notifications") ?? []).filter(row =>
      row.eventKey === `rental-date-stock-transfer:${fixture.operation.operationId}:review`);
    const {currentAdminNotification}=h.load("convex/adminNotifications.ts");
    assert.equal(reviewAlerts(changedHold).length, 1, "An aborted transfer with a changed local hold alerts the team");
    assert(await currentAdminNotification(ctx,reviewAlerts(changedHold)[0]),"An unresolved Manager receipt stays actionable");
    const changedDuringCommit = await stage();
    const commitPhases = installManager(changedDuringCommit, {
      beforeCommitResponse: () => { changedDuringCommit.candidate.qty += 1; },
    });
    await runWorker(changedDuringCommit);
    await runWorker(changedDuringCommit);
    await runWorker(changedDuringCommit);
    await runWorker(changedDuringCommit);
    assert.deepEqual(commitPhases, ["prepare", "commit"]);
    assert.equal(changedDuringCommit.operation.status, "review");
    assert.equal(changedDuringCommit.operation.receipt.state, "committed");
    assert.equal(changedDuringCommit.original.status, "confirmed");
    assert.equal(changedDuringCommit.candidate.status, "hold");
    assert.equal(changedDuringCommit.booking.lineItems[0].start, start);
    assert.equal(reviewAlerts(changedDuringCommit).length, 1, "A confirmed Manager commit that could not be saved locally alerts once");
    assert.match(reviewAlerts(changedDuringCommit)[0].body, /confirmed the new dates/);

    const badReceipt = await stage();
    const wrongPhases = installManager(badReceipt, { corruptPrepare: true });
    await runWorker(badReceipt);
    assert.deepEqual(wrongPhases, ["prepare"]);
    assert.equal(badReceipt.operation.status, "review");
    assert.equal(badReceipt.candidate.status, "hold");
    assert.equal(badReceipt.original.status, "confirmed");
    assert.equal(badReceipt.booking.activeDateStockTransferId, badReceipt.operation.operationId);
    await runWorker(badReceipt);
    assert.equal(reviewAlerts(badReceipt).length, 1, "Unexpected receipt alerts once even if the worker runs again");

    const interrupted = await stage();
    interrupted.operation.attempts = 11;
    let unavailableAttempts = 0;
    global.fetch = async url => {
      assert.equal(url, process.env.RMV2_WEBHOOK_URL);
      unavailableAttempts++;
      throw new Error("Synthetic Manager outage");
    };
    await runWorker(interrupted);
    interrupted.operation.dueAt = Date.now();
    await runWorker(interrupted);
    assert.equal(unavailableAttempts, 1, "After the retry limit a scheduled recovery cannot keep calling Rental Manager");
    assert.equal(interrupted.original.status, "confirmed");
    assert.equal(interrupted.candidate.status, "hold");
    const retryNotice=h.tables.get("admin_notifications").find(row=>row.eventKey===`rental-date-stock-transfer:${interrupted.operation.operationId}:retry-limit`);
    assert.match((await currentAdminNotification(ctx,retryNotice)).body,/retry the same change/);
    assert.equal(await currentAdminNotification(ctx,{...retryNotice,bookingId:changedHold.booking._id}),null,"A retry notice cannot route to a different rental");
    const resumedPhases = installManager(interrupted);
    await operations.resumeDateStockTransfer.handler(ctx, {
      token: process.env.ADMIN_TOKEN, bookingId: interrupted.booking._id, operationId: interrupted.operation.operationId,
    });
    assert.equal(await currentAdminNotification(ctx,retryNotice),null,"Resuming the exact transfer clears the exhausted retry notice");
    await runWorker(interrupted);
    assert.deepEqual(resumedPhases, ["prepare"], "An admin can retry the same saved operation");
    assert.equal(interrupted.operation.status, "prepared");
    assert(await h.db.get(retryNotice._id),"The suppressed retry notice survives in the audit");
    const { booking: projectedBooking } = bookingFixture();
    projectedBooking.lineItems[0].pickupTime = undefined;
    projectedBooking.lineItems[0].start += 123456;
    projectedBooking.lineItems[0].end += 234567;
    projectedBooking.pickupTime = "11:00";
    projectedBooking.lineItems[0].returnTime = null;
    projectedBooking.returnTime = "20:00";
    projectedBooking.fulfilment = "delivery";
    projectedBooking.deliveryLegs = "round_trip";
    const { rentalItemDateFingerprint } = h.load("convex/lib/rentalEmailQueue.ts");
    const directChat = h.load("convex/chat.ts"), rentalChat = h.load("convex/rentalChat.ts");
    const session = h.put("sessions", { token: "date-transfer-chat", accountId: projectedBooking.accountId, expiresAt: Date.now() + day });
    const notice = h.put("messages", { bookingId: projectedBooking._id, accountId: projectedBooking.accountId, sender: "system",
      text: "Dates updated", at: Date.now(), meta: { kind: "rental_dates_updated", dateFingerprint: rentalItemDateFingerprint(projectedBooking) } });
    const args = { token: session.token, bookingId: projectedBooking._id };
    for (const loadPage of [
      () => directChat.myThread.handler(ctx, args),
      async () => (await rentalChat.messages.handler(ctx, { ...args, paginationOpts: { numItems: 10, cursor: null } })).page,
    ]) {
      const currentMessage = (await loadPage()).find(message => message._id === notice._id);
      const current = currentMessage.rentalDateUpdate;
      assert.equal(current.current, true);
      assert.equal(current.items[0].start, projectedBooking.lineItems[0].start);
      assert.equal(current.items[0].pickupTime, "11:00", "An owned rental retains its selected pickup time");
      assert.equal(current.items[0].returnTime, null, "An explicitly unknown item clock stays unknown");
      assert.equal(currentMessage.meta.dateFingerprint, undefined, "The internal date fingerprint is not sent to renters");
      assert.equal(current.delivery, true);
      assert.equal(current.courierCollection, true);
      projectedBooking.activeDateStockTransferId = "pending-transfer";
      assert.deepEqual((await loadPage()).find(message => message._id === notice._id).rentalDateUpdate, { current: false });
      delete projectedBooking.activeDateStockTransferId;
      notice.meta.dateFingerprint = "old-fingerprint";
      assert.deepEqual((await loadPage()).find(message => message._id === notice._id).rentalDateUpdate, { current: false });
      notice.meta.dateFingerprint = rentalItemDateFingerprint(projectedBooking);
    }
    const restoredDateNotice = h.put("messages", { bookingId: projectedBooking._id, accountId: projectedBooking.accountId, sender: "system",
      text: "Previous dates restored", at: notice.at + 1, meta: { ...notice.meta } });
    const messages = await directChat.myThread.handler(ctx, args);
    assert.deepEqual(messages.find(message => message._id === notice._id).rentalDateUpdate, { current: false });
    assert.equal(messages.find(message => message._id === restoredDateNotice._id).rentalDateUpdate.current, true,
      "Only the newest occurrence is current when the same rental dates are restored");
    console.log("PASS real Website date transfer handlers and both chat readers: exact HTTP phases, old stock during lost acknowledgement, idempotent finalization, exact conflict abort, and mismatched receipt protection. Controlled HTTP, storage and scheduler.");
  } finally { global.fetch = priorFetch; }
})().catch(error => { console.error(error); process.exitCode = 1; });
