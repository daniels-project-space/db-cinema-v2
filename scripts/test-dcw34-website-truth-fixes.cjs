// Website-side truth fixes: paid-pending Manager sync, sync error detail,
// revision idempotency, FX3 mapping guard, marketing truth and live holiday hours.
const assert = require("node:assert/strict");
const fs = require("node:fs");
process.env.ADMIN_TOKEN = "dcw34-admin";
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const gate = load("shared/renterRentalActionGate.ts");
const feed = load("convex/rmv2_sync.ts");
const webhook = load("convex/rmv2_webhook.ts");
const delivery = load("convex/rmv2Delivery.ts");
const { queueRmv2Sync, rmv2ProjectionFingerprint } = load("convex/lib/rmv2SyncQueue.ts");
const { camModel, cameraModelMismatch } = load("convex/lib/cameraModel.ts");
const { marketingRedirect } = load("convex/lib/marketingInventory.ts");
const holiday = load("src/lib/holidayHours.ts");
const knowledge = load("shared/gafferPublicKnowledge.ts");
const { OPENING_HOURS_RANGE } = load("shared/londonTime.ts");
const read = (file) => fs.readFileSync(file, "utf8");

(async () => {
  const scheduled = [];
  const ctx = { db, scheduler: { runAfter: async (delay, reference, args) => { scheduled.push({ delay, reference, args }); } } };
  const paidAt = Date.now() - 3600000;
  const paidPending = (fields) => put("bookings", { status: "pending_verification", verificationProvider: "didit", checkoutPaidAt: paidAt,
    checkoutPaymentStatus: "paid", checkoutLocalStockStatus: "allocated_local", total: 120, currency: "GBP", lineItems: [], ...fields });

  // 1. The real Manager answer is kept, and the code still drives review state.
  const detailed = "paid_pending_stock_claim_unconfirmed:request_conflict";
  assert.equal(gate.rmv2SyncErrorCode(detailed), "paid_pending_stock_claim_unconfirmed");
  assert.equal(gate.managerFinancialStockReview({ status: "pending_verification", rmv2SyncError: detailed }), true);
  assert.equal(webhook.managerClaimStatus("confirmed", { operation: "acquirePaidBooking", bookingId: "b", outcome: "request_conflict" }), "request_conflict");
  assert.equal(webhook.managerClaimStatus("offline", null), "offline");
  assert.equal(webhook.managerClaimStatus("confirmed", { operation: "acquirePaidBooking", outcome: "converted", holdsStock: true }), "converted_holds_stock");

  // 2. Push: an unconfirmed paid claim records Manager's status and still mirrors the full booking.
  const projection = { id: "paid-conflict", revision: 7, status: "pending_verification", checkoutPaidAt: paidAt,
    paymentEvidence: { status: "succeeded", paymentIntentId: "pi_dcw34", paidAt }, verification: { provider: "didit", status: "pending" },
    physicalReservations: [{ rmv2ItemId: "manager-a7v", start: 1000, end: 7200000, qty: 1, endExclusive: true }] };
  let recorded, posted = [];
  const pushCtx = { runQuery: async () => projection, runMutation: async (_, args) => args.ok === undefined ? { generation: 3 } : (recorded = args),
    runAction: async () => ({ status: "confirmed", result: { operation: "acquirePaidBooking", bookingId: projection.id, outcome: "request_conflict" } }) };
  Object.assign(process.env, { RMV2_OUTBOUND_ENABLED: "true", RMV2_WEBHOOK_URL: "https://manager.example.invalid/booking-sync", RMV2_WEBHOOK_SECRET: "fixture-secret" });
  const priorFetch = global.fetch;
  global.fetch = async (_url, init) => { posted.push(JSON.parse(init.body)); return Response.json({ ok: true }); };
  try {
    const out = await webhook.push.handler(pushCtx, { bookingId: projection.id });
    assert.deepEqual(out, { ok: false, reason: detailed });
    assert.equal(recorded.reason, detailed, "rmv2SyncError receives Manager's real claim status");
    assert.equal(posted.length, 1, "the paid rental is mirrored even though the claim was not confirmed");
    assert.equal(posted[0].booking.status, "pending_verification");
    assert.equal(posted[0].booking.physicalReservations.length, 1, "the mirror is a full booking with its stock windows");
  } finally { global.fetch = priorFetch; }

  // 3. record() stores the detailed reason on the booking.
  const failing = paidPending({ rmv2Revision: 5, rmv2SyncStatus: "pending", rmv2SyncLeaseGeneration: 2, rmv2SyncLeaseUntil: Date.now() + 60000 });
  await delivery.record.handler(ctx, { bookingId: failing._id, revision: 5, generation: 2, ok: false, reason: detailed });
  assert.equal((await db.get(failing._id)).rmv2SyncError, detailed);

  // 4. Poll feed: paid pending-Didit rentals are full bookings; unresolved local stock stays money-only.
  const stuck = paidPending({ rmv2Revision: 423, rmv2SyncStatus: "attention", rmv2SyncError: detailed });
  const localReview = paidPending({ checkoutLocalStockStatus: "unknown", rmv2Revision: 2 });
  const page = await feed.forRmv2SyncPage.handler(ctx, { token: process.env.ADMIN_TOKEN, paginationOpts: { numItems: 100, cursor: null } });
  const full = page.bookings.find((b) => b.id === String(stuck._id));
  assert.ok(full, "a stuck paid pending-Didit rental is sent in full");
  assert.equal(full.status, "pending_verification");
  assert.ok(Array.isArray(full.physicalReservations), "the full booking carries its physical allocation ledger");
  assert.ok(page.stockReviewFinancial.some((f) => f.id === String(stuck._id)), "the money fact is still sent for older Manager builds");
  assert.ok(!page.bookings.some((b) => b.id === String(localReview._id)), "an unresolved local allocation is never sent as stock");
  assert.ok(page.stockReviewFinancial.some((f) => f.id === String(localReview._id)));

  // 5. Revision idempotency: an unchanged rental keeps its revision.
  const steady = paidPending({ rmv2Revision: 9, rmv2DeliveredRevision: 9, rmv2SyncStatus: "delivered" });
  assert.ok(await rmv2ProjectionFingerprint(ctx, steady), "the projection fingerprint is computable");
  await queueRmv2Sync(ctx, steady._id);
  assert.equal((await db.get(steady._id)).rmv2Revision, 10, "the first queue after this change records a fingerprint");
  await delivery.record.handler(ctx, { bookingId: steady._id, revision: 10, generation: 0, ok: false, reason: "noop" }); // lease mismatch: ignored
  Object.assign(await db.get(steady._id), { rmv2SyncStatus: "delivered", rmv2DeliveredRevision: 10 });
  scheduled.length = 0;
  for (let i = 0; i < 5; i++) await queueRmv2Sync(ctx, steady._id);
  assert.equal((await db.get(steady._id)).rmv2Revision, 10, "re-queuing an unchanged rental no longer bumps its revision");
  const recheck = scheduled.filter((job) => job.reference === "rmv2Delivery.requeueIfProjectionChanged");
  assert.equal(recheck.length, 5, "each skipped bump re-checks after commit");
  assert.equal(scheduled.filter((job) => job.reference === "rmv2_webhook.push").length, 0, "no push churn for an unchanged rental");
  // A caller that changes the rental after queueing is still caught by the post-commit re-check.
  await delivery.requeueIfProjectionChanged.handler(ctx, recheck[0].args);
  assert.equal((await db.get(steady._id)).rmv2Revision, 10);
  (await db.get(steady._id)).total = 135;
  await delivery.requeueIfProjectionChanged.handler(ctx, recheck[0].args);
  assert.equal((await db.get(steady._id)).rmv2Revision, 11, "a real change after queueing gets a new revision");
  Object.assign(await db.get(steady._id), { rmv2SyncStatus: "delivered", rmv2DeliveredRevision: 11 });
  await queueRmv2Sync(ctx, steady._id);
  assert.equal((await db.get(steady._id)).rmv2Revision, 11, "and then settles again once delivered");
  // Exhausted incidents (the 423/671-revision bookings) stop churning too.
  const exhausted = await db.get(stuck._id);
  Object.assign(exhausted, { rmv2SyncAttempts: 57 });
  await queueRmv2Sync(ctx, stuck._id);
  const settled = (await db.get(stuck._id)).rmv2Revision;
  for (let i = 0; i < 10; i++) await queueRmv2Sync(ctx, stuck._id);
  assert.equal((await db.get(stuck._id)).rmv2Revision, settled, "an exhausted unchanged sync keeps its revision");
  // An explicit owner retry always gets a fresh revision.
  await queueRmv2Sync(ctx, stuck._id, false, { restartIncident: true });
  assert.equal((await db.get(stuck._id)).rmv2Revision, settled + 1);

  // 6. FX3 listings mapped to the A7S III unit are refused as stock.
  const fx3Titles = [
    "Sony FX3 FX 3 4K Camera Full Frame A7S III DJI A7SIII Video FX III Sony Alpha",
    "Sony FX3 FX 3 4K Camera Full Frame A7S III Mirrorless Camera A7SIII Video FX III",
    "Sony FX3 FX 3 4K Camera Full Frame A7SIII A7S III Mirrorless Camera Video FX III",
  ];
  for (const title of fx3Titles) {
    assert.equal(camModel(title), "fx3");
    assert.equal(cameraModelMismatch(title, [{ name: "Sony A7S III" }]), true, title);
    assert.equal(cameraModelMismatch(title, [{ name: "Sony FX3" }, { name: "Lexar CFexpress Type A 320GB card" }]), false);
  }
  assert.equal(cameraModelMismatch("Sony Alpha A7SIII A7S III 4K Camera | / Gimbal", [{ name: "Sony A7S III" }]), false);
  assert.equal(cameraModelMismatch("Sony FE 24-70mm f/2.8 GM lens for FX3", [{ name: "Sony GM 24-70mm f2.8" }]), false, "accessories without a body are not judged");
  const syncSource = read("convex/sync.ts");
  assert.match(syncSource, /const modelMismatch = cameraModelMismatch\(title, mapping\.components\)/);
  assert.match(syncSource, /stockMappingStatus: modelMismatch \? "incomplete"/);

  // 7. Owner inventory decisions in marketing truth.
  assert.ok(marketingRedirect({ title: "DZOFILM DZO Film Vespid 100mm T2.1 Cine Cinema Prime Lens Full Frame Camera", itemType: "camera-body" }), "retired Vespid 100mm single");
  assert.ok(marketingRedirect({ title: "Sony 70-200mm 70 200 f4 G OSS II Macro Zoom Lens | E Mount DSLR Lens Camera", itemType: "camera-body" }), "70-200 f4 G stays marketing-only");
  assert.equal(marketingRedirect({ title: "Sony FE 70-200mm f/2.8 GM OSS Lens", itemType: "lens" }), undefined, "the owned GM is rentable");
  assert.equal(marketingRedirect({ title: "DZOFilm Vespid 5-Lens Cine Prime Set 16 25 50 75 125mm", itemType: "lens" }), undefined, "the owned 5-lens set is rentable");
  assert.equal(marketingRedirect({ title: "Sony FX3 FX 3 4K Camera Full Frame A7S III Mirrorless Camera A7SIII Video FX III", itemType: "camera-body" }), undefined);

  // 8. Live holiday hours in Gaffer and Voice.
  const builtIn = holiday.handoverClosedNotice("2026-12-24", "2026-12-28", null);
  assert.match(builtIn, /closed on Thu 24 Dec/);
  assert.equal(holiday.handoverClosedNotice("2026-12-28", "2026-12-30", null), "");
  const saved = { closedDates: ["2027-02-01"], bannerEnabled: true, bannerText: "Closed 1 Feb.", checkoutNotice: "" };
  assert.match(holiday.handoverClosedNotice("2027-01-30", "2027-02-01", saved), /closed on Mon 1 Feb/, "admin-saved closed dates win");
  assert.equal(holiday.handoverClosedNotice("2026-12-24", "2026-12-24", saved), "", "built-in dates are replaced by the saved list");
  assert.match(holiday.upcomingClosedDatesFact(null, "2026-12-26"), /Sat 26 Dec, Sun 27 Dec, Fri 1 Jan/);
  assert.equal(holiday.upcomingClosedDatesFact(saved, "2027-03-01"), null);
  const voice = read("src/app/api/voice/route.ts");
  assert.match(voice, /handoverClosedNotice\(startDate, endDate, /);
  assert.equal((voice.match(/say\(withClosedNotice\(message\)/g) ?? []).length, 2, "both dated quote answers carry the closed-day notice");
  const gaffer = read("src/lib/gaffer.ts");
  assert.match(gaffer, /upcomingClosedDatesFact\(settings\?\.holidayHours, today\)/);
  const hoursFaq = knowledge.FAQS.find((faq) => faq.q === "What are your opening hours?");
  assert.ok(hoursFaq.a.includes(OPENING_HOURS_RANGE) && !/every day/i.test(hoursFaq.a), "the FAQ no longer promises every day");
  for (const file of ["shared/gafferPublicKnowledge.ts", "src/app/api/voice/route.ts", "convex/chat.ts", "convex/settings.ts", "src/lib/gaffer.ts", "convex/gaffer.ts", "convex/emailInbox.ts"])
    assert.doesNotMatch(read(file), /09:00\s*(?:-|–|and)\s*22:00/, file + " has no hardcoded opening hours");

  console.log("PASS dcw34 website truth fixes: paid-pending full mirror, Manager status kept, unchanged revisions settle, FX3 mapping guard, marketing truth, live holiday hours");
})().catch((error) => { console.error(error); process.exitCode = 1; });
