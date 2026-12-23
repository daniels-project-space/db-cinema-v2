/** Opt-in basket reminders through real mutations/worker with fake clock and mail; no provider writes. */
const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");
const release = { RENTAL_DRAFT_RELEASE_READY: true };
let stockReady = true;
h.setMock("../../shared/rentalAgreementRelease", release);
h.setMock("./rentalSwapAuthority", { checkoutStockAuthorityAvailable: () => stockReady });
const recovery = h.load("convex/checkoutRecovery.ts");
const lib = h.load("convex/lib/checkoutRecovery.ts");
const {recoveryConsentVersion}=h.load("shared/recoveryConsentVersion.ts");
const {recoveryBasketVersion}=h.load("shared/recoveryBasketVersion.ts");
const promo = h.load("convex/promo.ts");
const originalNow = Date.now;
let now = Date.parse("2026-10-09T12:00:00Z");
Date.now = () => now;

const makeAccount = (email, token) => {
  const account = h.put("accounts", { email });
  h.put("sessions", { token, accountId: account._id, expiresAt: now + 30 * 86400000 });
  return account;
};
const owner = makeAccount("owner@example.invalid", "owner");
const listing = h.put("listings", {
  title: "Marketing cinema kit",
  active: true,
  marketingOnly: true,
  displayOnly: true,
  components: [],
  pricing: { daily: 50 },
});
const lines = [{
  listingId: listing._id,
  qty: 1,
  start: Date.parse("2026-11-01T00:00Z"),
  end: Date.parse("2026-11-02T00:00Z"),
  pickupTime: "18:00",
  returnTime: "09:00",
}];
const ctx = { db: h.db, scheduler: { runAfter: async () => {} } };
let mailResult = true;
let mailAmbiguous = false;
let preferredTransport = "resend";
const deliveries = [];
const deliveryTransports = [];
let beforeTrackedMail;
const mailMock = {
  sendMail: async (message) => { deliveries.push(message); return mailResult; },
  sendBusinessMailTracked: async (message) => { if(beforeTrackedMail){const run=beforeTrackedMail;beforeTrackedMail=undefined;await run(message);}deliveries.push(message); return { sent: mailResult, ambiguous: false }; },
  preferredBusinessMailTransport: async () => preferredTransport,
  sendBusinessMailOnTransport: async (_ctx, transport, message) => {
    if(beforeTrackedMail){const run=beforeTrackedMail;beforeTrackedMail=undefined;await run(message);}
    deliveries.push(message);
    deliveryTransports.push(transport);
    return mailResult
      ? { sent: true, provider: transport }
      : { sent: false, failure: { provider: transport, code: transport === "gmail" ? "gmail_failed_before_dispatch" : "resend_http_rejected", ambiguous: mailAmbiguous } };
  },
};
h.setMock("./lib/mailer", mailMock);
const mail = h.load("convex/checkoutRecoveryMail.ts");
const worker = {
  runQuery: (ref, args) => recovery[ref.split(".").at(-1)].handler(ctx, args),
  runMutation: (ref, args) => recovery[ref.split(".").at(-1)].handler(ctx, args),
};
const runDue = () => mail.processDue.handler(worker, {});

(async () => {
  process.env.CHECKOUT_RECOVERY_ENABLED = "true";
  process.env.RENTAL_CHECKOUT_ENABLED = "true";
  process.env.INBOUND_REPLY_ADDRESS = "gaffer@example.invalid";

  assert.equal(lib.recoveryBookingState({ status: "cancelled", checkoutExpiredAt: now }), "recoverable", "A terminal unpaid checkout can still be recovered");
  assert.equal(lib.recoveryBookingState({ status: "cancelled", checkoutExpiredAt: now, checkoutPaidAt: now, checkoutPaymentStatus: "paid" }), "stopped", "A cancelled record with paid receipt fields cannot trigger abandoned-basket email");
  assert.equal(lib.recoveryBookingState({ status: "cancelled", checkoutExpiredAt: now, checkoutPaymentStatus: "no_payment_required" }), "stopped", "A settled zero-payment checkout cannot be treated as abandoned");
  for (const status of ["pending_verification", "confirmed", "active", "returned"])
    assert.equal(lib.recoveryBookingState({ status }), "stopped", `${status} rentals suppress abandoned-basket follow-ups`);

  const recoveryCode = await promo.validate.handler(ctx, { code: "DBC10OFF", eligibleSubtotal: 123.45, rentalSubtotal: 123.45, email: owner.email });
  assert.equal(recoveryCode.valid, false, "Knowing the public code is not enough without receiving the week-one offer");
  assert.equal((await promo.validate.handler(ctx, { code: "DBC10OFF", eligibleSubtotal: 100, email: owner.email })).valid, false);
  assert.equal((await promo.validate.handler(ctx, { code: "DBC10OFF", eligibleSubtotal: 100 })).valid, false, "A one-use email code requires an email identity");

  await assert.rejects(() => recovery.sync.handler(ctx, { token: "missing", lines }), /sign in/);
  assert.equal(await recovery.sync.handler(ctx, { token: "owner", lines }), null, "A populated basket without explicit opt-in creates no email recovery");
  assert.deepEqual(await recovery._due.handler(ctx, {}), [], "No reminder is scheduled without consent");
  const fast=makeAccount("fast-toggle@example.invalid","fast-toggle");
  await recovery.sync.handler(ctx,{token:"fast-toggle",lines,emailFollowupConsent:false,optInVersion:"none"});
  await assert.rejects(recovery.sync.handler(ctx,{token:"fast-toggle",lines,emailFollowupConsent:true,optInVersion:"none"}),/consent changed/i,"An opt-out arriving before an in-flight first opt-in fences that stale opt-in");
  const fastFence=await recovery.mine.handler(ctx,{token:"fast-toggle"});assert.equal(fastFence.accountId,fast._id);assert.equal(fastFence.state,"stopped");
  await recovery.sync.handler(ctx,{token:"fast-toggle",lines,emailFollowupConsent:true,optInVersion:recoveryConsentVersion(fastFence)});
  await assert.rejects(recovery.sync.handler(ctx,{token:"fast-toggle",lines,emailFollowupConsent:false,optInVersion:recoveryConsentVersion(fastFence)}),/consent changed/i,"A delayed earlier opt-out cannot undo a newer explicit opt-in");
  await recovery.sync.handler(ctx,{token:"fast-toggle",lines,emailFollowupConsent:false,optInVersion:recoveryConsentVersion(await recovery.mine.handler(ctx,{token:"fast-toggle"}))});
  makeAccount("fast-clear@example.invalid","fast-clear");
  await recovery.sync.handler(ctx,{token:"fast-clear",lines:[],emailFollowupConsent:false});
  await assert.rejects(recovery.sync.handler(ctx,{token:"fast-clear",lines,emailFollowupConsent:true,optInVersion:"none"}),/consent changed/i,"Clearing before a first opt-in commits fences the old request");

  const id = await recovery.sync.handler(ctx, { token: "owner", lines, emailFollowupConsent: true });
  const row = await h.db.get(id);
  const revision=JSON.stringify([String(row._id),row.basketRevision??0]);
  const updatedLines=[{...lines[0],returnTime:'10:00'}];
  await recovery.sync.handler(ctx,{token:'owner',lines:updatedLines,emailFollowupConsent:true,basketVersion:revision});
  await assert.rejects(recovery.sync.handler(ctx,{token:'owner',lines,emailFollowupConsent:true,basketVersion:revision}),/basket.*changed/i,'A delayed older save cannot overwrite a newer basket');
  await assert.rejects(recovery.sync.handler(ctx,{token:'owner',lines,emailFollowupConsent:false,basketVersion:revision}),/basket.*changed/i,'A stale automatic opt-out cannot disable another tab’s newer basket');
  await assert.rejects(recovery.sync.handler(ctx,{token:'owner',lines,emailFollowupConsent:true}),/refresh/i,'Legacy clients cannot bypass the basket revision fence');
  await recovery.sync.handler(ctx,{token:'owner',lines,emailFollowupConsent:true,basketVersion:JSON.stringify([String(row._id),row.basketRevision??0])});
  makeAccount('legacy-optout@example.invalid','legacy-optout');
  const legacyOptoutId=await recovery.sync.handler(ctx,{token:'legacy-optout',lines,emailFollowupConsent:true});
  await recovery.sync.handler(ctx,{token:'legacy-optout',lines,emailFollowupConsent:false});
  assert.equal((await h.db.get(legacyOptoutId)).emailFollowupConsentAt,undefined,'A legacy client can always explicitly stop reminders');
  const originalConsentAt = row.emailFollowupConsentAt;
  assert.equal(row.accountId, owner._id);
  assert.equal(row.followupStage, "day_one");
  assert.equal(row.dueAt, now + 86400000, "First reminder is scheduled one day after abandonment");
  const resumed = await recovery.resume.handler(ctx, { token: "owner", id });
  assert.equal(resumed.emailFollowupsEnabled, true);
  assert.deepEqual(resumed.lines, lines);
  await h.db.patch(listing._id, { suppressed: true });
  const hiddenResume = await recovery.resume.handler(ctx, { token: "owner", id });
  assert.equal(hiddenResume.cartLines[0], null, "A hidden listing cannot be restored to a basket");
  assert.equal(hiddenResume.items[0].title, "Unavailable item", "A hidden listing is not exposed by saved-kit details");
  await h.db.patch(listing._id, { suppressed: false, active: false });
  const inactiveResume = await recovery.resume.handler(ctx, { token: "owner", id });
  assert.equal(inactiveResume.cartLines[0], null, "An inactive listing cannot be restored to a basket");
  assert.equal(inactiveResume.items[0].title, "Unavailable item");
  await h.db.patch(listing._id, { active: true });
  assert.deepEqual(await recovery.resume.handler(ctx, { token: "owner", id }), resumed, "Repeated reads do not create duplicate recovery rows");
  assert.equal((await recovery.mine.handler(ctx, { token: "owner" }))?._id, id, "The owner can read their own checkout recovery");
  makeAccount("unrelated@example.invalid", "unrelated");
  assert.equal(await recovery.mine.handler(ctx, { token: "unrelated" }), null, "A different account cannot read the owner's checkout recovery");
  await assert.rejects(() => recovery.mine.handler(ctx, { token: "missing" }), /sign in/i, "A missing account token cannot read checkout recovery");

  const unchangedDue = row.dueAt;
  now += 60 * 1000;
  assert.equal(await recovery.sync.handler(ctx, { token: "owner", enabled: false, lines, emailFollowupConsent: true }), id);
  assert.equal(row.dueAt, unchangedDue, "Repeated opted-in sync does not duplicate or prematurely reschedule the reminder");
  now = originalConsentAt + 23 * 60 * 60 * 1000;
  assert.equal(await recovery._claim.handler(ctx, { id }), null, "No day-one reminder is claimed early");
  now += 60 * 60 * 1000;

  mailResult = false;
  preferredTransport = "gmail";
  assert.equal((await runDue()).sent, 0, "A failed delivery is not counted as sent");
  assert.equal(row.state, "waiting");
  assert.equal(row.followupStage, "day_one");
  assert.equal(row.attempts, 1);
  assert.equal(row.deliveryTransport, "gmail", "The provider is persisted before the first send attempt");
  assert(row.dueAt > now, "A failed delivery is retried with backoff");
  const firstAttemptKey = deliveries.at(-1).deliveryKey;
  assert.equal(deliveryTransports.at(-1), "gmail");
  assert.match(firstAttemptKey, new RegExp(`${id}-day_one-${originalConsentAt}-${row.updatedAt}`));

  now = row.dueAt;
  mailResult = true;
  preferredTransport = "resend";
  assert.equal((await runDue()).sent, 1);
  const dayOneMail = deliveries.at(-1);
  assert.equal(deliveryTransports.at(-1), "gmail", "A retry stays on its persisted provider even if the preferred provider changes");
  assert.equal(dayOneMail.deliveryKey, firstAttemptKey, "Provider retries reuse a stable idempotency key");
  assert.equal(dayOneMail.to, owner.email);
  assert(dayOneMail.html.includes(`/plan?recovery=${id}`));
  assert(dayOneMail.html.includes("equipment is not reserved"));
  assert(dayOneMail.html.includes("turn off future reminders"));
  assert(!dayOneMail.html.includes("DBC10OFF"), "The recovery code is withheld from the day-one email");
  assert.equal((await h.db.query("recovery_code_issues").collect()).length, 0, "The day-one reminder does not issue the later discount");
  assert.equal(row.state, "waiting");
  assert.equal(row.followupStage, "week_one");
  assert.equal(row.dueAt, row.updatedAt + 7 * 86400000, "Second reminder is one week after the last basket activity");

  now += 60_000;
  await recovery.sync.handler(ctx, { token: "owner", lines: updatedLines, emailFollowupConsent: true, basketVersion: recoveryBasketVersion(row) });
  assert.equal(row.followupStage, "week_one", "Editing pickup or return times after the first email preserves the one-week stage");
  assert.equal(row.emailFollowupConsentAt, originalConsentAt, "A same-basket edit retains the original opt-in");
  assert.equal(row.dueAt, now + 7 * 86400000);
  await recovery.sync.handler(ctx, { token: "owner", lines, emailFollowupConsent: true, basketVersion: recoveryBasketVersion(row) });
  assert.equal(row.followupStage, "week_one", "Repeated edits cannot restart the first reminder");

  const weekDue = row.dueAt;
  now = weekDue - 1;
  assert.equal(await recovery._claim.handler(ctx, { id }), null, "Week-one reminder is not claimed early");
  now = weekDue;
  beforeTrackedMail = async () => {
    const dispatchStartedAt = row.dispatchStartedAt;
    await recovery.sync.handler(ctx, { token: "owner", lines, emailFollowupConsent: true });
    assert.equal(row.dispatchStartedAt, dispatchStartedAt);
    assert(row.leaseUntil > now, "An unchanged signed-in basket refresh preserves the in-flight delivery");
  };
  assert.equal((await runDue()).sent, 1);
  const weekOneMail = deliveries.at(-1);
  assert.equal(deliveryTransports.at(-1), "resend", "A new reminder stage may select its own provider after the prior stage succeeds");
  assert.notEqual(weekOneMail.deliveryKey, dayOneMail.deliveryKey, "Each stage has a distinct provider idempotency key");
  assert.match(weekOneMail.deliveryKey, new RegExp(`${id}-week_one-${originalConsentAt}-${row.updatedAt}`));
  assert(weekOneMail.html.includes("DBC10OFF"), "The one-week email includes the working recovery code");
  assert(weekOneMail.html.includes("10% off eligible rental charges"));
  assert.equal((await promo.validate.handler(ctx, { code: "DBC10OFF", eligibleSubtotal: 123.45, rentalSubtotal: 123.45, email: owner.email })).valid, true, "The recipient can redeem the code after the week-one email is confirmed sent");
  assert.equal((await promo.validate.handler(ctx, { code: "DBC10OFF", eligibleSubtotal: 100, email: "different@example.invalid" })).valid, false, "A different address cannot use another renter's emailed code");
  const issuedCode=(await h.db.query("recovery_code_issues").withIndex("by_email",q=>q.eq("email",owner.email)).first());
  assert.equal(issuedCode.issuedAt,now,"The code issue is recorded at successful week-one delivery");
  assert.equal(issuedCode.expiresAt,undefined,"No expiry is added until DB Cinema approves an explicit offer term");
  await h.db.insert("promo_redemptions", { email: owner.email, code: "dbc10off", at: now });
  assert.equal((await promo.validate.handler(ctx, { code: "DBC10OFF", eligibleSubtotal: 100, email: owner.email })).valid, false, "A redeemed code cannot be reused on a later rental");
  assert.equal(row.followupStage, "complete");
  assert.equal(row.state, "sent");
  assert.equal(row.emailFollowupConsentAt, undefined, "The completed two-email cycle clears active consent");
  assert.equal((await runDue()).sent, 0, "Completed reminder stages are never sent twice");

  const ambiguousOwner = makeAccount("ambiguous-provider@example.invalid", "ambiguous-provider");
  const ambiguousId = await recovery.sync.handler(ctx, { token: "ambiguous-provider", lines, emailFollowupConsent: true });
  const ambiguousRow = await h.db.get(ambiguousId);
  now = ambiguousRow.dueAt;
  preferredTransport = "gmail";
  mailResult = false;
  mailAmbiguous = true;
  const beforeAmbiguous = deliveryTransports.length;
  assert.equal((await runDue()).sent, 0);
  assert.equal(ambiguousRow.state, "ambiguous", "An uncertain provider result is parked for review instead of being retried through another provider");
  assert.equal(ambiguousRow.deliveryTransport, "gmail");
  preferredTransport = "resend";
  assert.equal((await runDue()).sent, 0);
  assert.equal(deliveryTransports.length, beforeAmbiguous + 1, "An ambiguous Gmail send is never retried via Resend");
  assert.equal(ambiguousOwner.email, "ambiguous-provider@example.invalid");
  mailResult = true;
  mailAmbiguous = false;
  await recovery.sync.handler(ctx, { token: "owner", lines });
  assert.equal(row.followupStage, "complete", "A later sync without a fresh opt-in cannot silently start another reminder cycle");
  assert.equal(row.state, "sent");
  await assert.rejects(recovery.sync.handler(ctx,{token:"owner",lines,emailFollowupConsent:true}),/consent changed/i,"A stale tab cannot restart completed reminders");
  await assert.rejects(recovery.sync.handler(ctx,{token:"owner",lines,emailFollowupConsent:true,optInVersion:"none"}),/consent changed/i,"An old initial opt-in cannot be replayed after completion");
  const completedVersion=recoveryConsentVersion(row);
  await recovery.sync.handler(ctx,{token:"owner",lines,emailFollowupConsent:true,optInVersion:completedVersion});
  assert.equal(row.followupStage,"day_one","An opt-in based on the current completed state starts a new cycle");
  await recovery.sync.handler(ctx,{token:"owner",lines,emailFollowupConsent:false});
  await assert.rejects(recovery.sync.handler(ctx,{token:"owner",lines,emailFollowupConsent:true,optInVersion:completedVersion}),/consent changed/i,"A delayed old opt-in cannot undo a later opt-out");

  const changedLines = [{ ...lines[0], pickupTime: "19:00" }];
  await recovery.sync.handler(ctx, { token: "owner", lines: changedLines, emailFollowupConsent: false });
  assert.equal(row.emailFollowupConsentAt, undefined, "Opting out removes active follow-up consent");
  assert.equal(row.followupStage, "complete");
  await recovery.sync.handler(ctx, { token: "owner", lines: [] });
  assert.equal(row.state, "stopped", "Clearing the basket suppresses all future stages");

  const reoptInId = await recovery.sync.handler(ctx, { token: "owner", lines: changedLines, emailFollowupConsent: true, optInVersion:recoveryConsentVersion(row) });
  const reopted = await h.db.get(reoptInId);
  assert.equal(reopted.followupStage, "day_one");
  assert.equal(reopted.dueAt, now + 86400000, "A later explicit opt-in starts a new two-stage schedule");
  const newerConsentAt = reopted.emailFollowupConsentAt;
  assert(newerConsentAt > originalConsentAt);
  assert.equal(await recovery.sync.handler(ctx, { token: "owner", lines: changedLines, emailFollowupConsent: true }), reoptInId, "Repeat opt-in reuses one row");

  const claimed = await recovery._claim.handler(ctx, { id: reoptInId });
  assert.equal(claimed, null, "A newly opted-in row is not due early");
  const raceLines = [{ ...changedLines[0], returnTime: "10:00" }];
  const raceOwner = makeAccount("race@example.invalid", "race");
  const raceId = await recovery.sync.handler(ctx, { token: "race", lines: raceLines, emailFollowupConsent: true });
  now = (await h.db.get(raceId)).dueAt;
  release.RENTAL_DRAFT_RELEASE_READY = false;
  assert.equal(await recovery._claim.handler(ctx, { id: raceId }), null, "Release gate prevents a direct claim");
  release.RENTAL_DRAFT_RELEASE_READY = true;
  stockReady = false;
  assert.equal(await recovery._claim.handler(ctx, { id: raceId }), null, "Stock gate prevents a direct claim");
  stockReady = true;
  const lease = await recovery._claim.handler(ctx, { id: raceId });
  assert(lease);
  assert.equal(await recovery._claim.handler(ctx, { id: raceId }), null, "Concurrent workers cannot claim the same lease");
  assert(await recovery._ready.handler(ctx, lease));
  process.env.INBOUND_REPLY_ADDRESS = "invalid route";
  assert.equal(await recovery._ready.handler(ctx, lease), false, "A broken verification email route fences a claimed reminder");
  assert.equal(await recovery._beginDispatch.handler(ctx, lease), null, "The final send guard rejects a route that broke after claim");
  process.env.INBOUND_REPLY_ADDRESS = "gaffer@example.invalid";
  release.RENTAL_DRAFT_RELEASE_READY = false;
  assert.deepEqual(await recovery._due.handler(ctx, {}), [], "Closed rental release gate suppresses due reminders");
  assert.equal(await recovery._ready.handler(ctx, lease), false, "Release gate closure prevents claimed dispatch");
  release.RENTAL_DRAFT_RELEASE_READY = true;
  stockReady = false;
  assert.deepEqual(await recovery._due.handler(ctx, {}), [], "Unqualified shared stock suppresses due reminders");
  assert.equal(await recovery._ready.handler(ctx, lease), false, "Stock gate closure prevents claimed dispatch");
  stockReady = true;
  const raceRow = await h.db.get(raceId);
  const originalExpiry = raceRow.expiresAt;
  raceRow.expiresAt = now;
  assert.equal(await recovery._ready.handler(ctx, lease), false, "Expiry after claim prevents dispatch");
  raceRow.expiresAt = originalExpiry;
  const originalLines = raceRow.lines;
  raceRow.lines = [{ ...originalLines[0], start: now - 2 * 86400000 }];
  assert.equal(await recovery._ready.handler(ctx, lease), false, "A rental date passing after claim prevents dispatch");
  raceRow.lines = originalLines;
  const savedNow = now;
  const pickupAt = Date.parse("2026-11-01T10:00:00Z");
  const timingOwner = makeAccount("timing@example.invalid", "timing");
  const timingRow = h.put("checkout_recoveries", { accountId: timingOwner._id, lines: [{ ...lines[0], pickupTime: "10:00" }], state: "waiting", followupStage: "day_one", updatedAt: pickupAt - 86400000, dueAt: pickupAt - 1000, expiresAt: pickupAt + 86400000, emailFollowupConsentAt: pickupAt - 86400000, attempts: 0 });
  now = pickupAt - 1000;
  const timingLease = await recovery._claim.handler(ctx, { id: timingRow._id });
  assert(timingLease, "A reminder can be claimed before the scheduled London pickup");
  now = pickupAt;
  assert.equal(await recovery._ready.handler(ctx, timingLease), false, "Pickup arriving after claim prevents dispatch");
  timingRow.leaseUntil = undefined;
  timingRow.dueAt = now;
  assert.equal(await recovery._claim.handler(ctx, { id: timingRow._id }), null, "A reminder cannot be claimed at or after pickup");
  now = savedNow;
  const retryOwner = makeAccount("old-retry@example.invalid", "old-retry");
  const oldRetry = h.put("checkout_recoveries", { accountId: retryOwner._id, lines, state: "waiting", followupStage: "day_one", updatedAt: now - 2 * 86400000, dueAt: now, expiresAt: now + 86400000, emailFollowupConsentAt: now - 2 * 86400000, attempts: 1, attemptStartedAt: now - 23 * 60 * 60000 });
  assert.equal(await recovery._claim.handler(ctx, { id: oldRetry._id }), null, "An ambiguous attempt cannot be retried after the provider idempotency window becomes unsafe");
  assert.equal(oldRetry.state, "ambiguous", "A possibly accepted send is parked after its safe idempotency window");
  const legacyRetry = h.put("checkout_recoveries", { accountId: retryOwner._id, lines, state: "waiting", followupStage: "day_one", updatedAt: now - 2 * 86400000, dueAt: now, expiresAt: now + 86400000, emailFollowupConsentAt: now - 2 * 86400000, attempts: 1 });
  assert.equal(await recovery._claim.handler(ctx, { id: legacyRetry._id }), null, "A legacy retry with an unknown first-attempt time fails closed");
  assert.equal(legacyRetry.state, "ambiguous", "A legacy attempt without initiation time is never blindly retried");
  const legacyPinned = h.put("checkout_recoveries", { accountId: retryOwner._id, lines, state: "waiting", followupStage: "day_one", updatedAt: now - 2 * 86400000, dueAt: now, expiresAt: now + 86400000, emailFollowupConsentAt: now - 2 * 86400000, attempts: 1, attemptStartedAt: now - 60_000 });
  const legacyPinnedClaim = await recovery._claim.handler(ctx, { id: legacyPinned._id, preferredTransport: "gmail" });
  assert.equal(legacyPinnedClaim.transport, "resend", "a legacy checkout retry with a known attempt time stays on the historical Resend route");
  assert.equal(legacyPinned.deliveryTransport, "resend");

  process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS = "vercel-direct";
  process.env.CHECKOUT_RECOVERY_INGRESS_SECRET = "synthetic-test-secret";
  process.env.CHECKOUT_RECOVERY_SECRET = "synthetic-test-secret";
  const guestConfirmLegacy = h.put("checkout_recoveries", { guestEmail: "guest-confirm@example.invalid", guestSessionId: "22222222-2222-4222-8222-222222222222", lines, consentAt: now - 1000, state: "pending_confirmation", followupStage: "day_one", dueAt: now, expiresAt: now + 86400000, purgeAt: now + 8 * 86400000, guestConfirmationAttempts: 1, guestConfirmationStartedAt: now - 60_000 });
  const guestConfirmClaim = await recovery._claimGuestConfirmation.handler(ctx, { id: guestConfirmLegacy._id, preferredTransport: "gmail" });
  assert.equal(guestConfirmClaim.transport, "resend", "legacy guest confirmation retries stay on Resend even if Gmail is now preferred");
  assert.equal(guestConfirmLegacy.guestConfirmationTransport, "resend");
  const guestConfirmNew = h.put("checkout_recoveries", { guestEmail: "new-guest-confirm@example.invalid", guestSessionId: "33333333-3333-4333-8333-333333333333", lines, consentAt: now - 1000, state: "pending_confirmation", followupStage: "day_one", dueAt: now, expiresAt: now + 86400000, purgeAt: now + 8 * 86400000, guestConfirmationAttempts: 0 });
  const guestConfirmNewClaim = await recovery._claimGuestConfirmation.handler(ctx, { id: guestConfirmNew._id, preferredTransport: "gmail" });
  assert.equal(guestConfirmNewClaim.transport, "gmail", "new guest confirmation sends persist the currently preferred transport");
  assert.equal(await recovery._readyGuestConfirmation.handler(ctx, guestConfirmNewClaim), true);
  delete process.env.INBOUND_REPLY_ADDRESS;
  assert.equal(await recovery._readyGuestConfirmation.handler(ctx, guestConfirmNewClaim), false, "A claimed guest opt-in confirmation must also stop if checkout loses its reply route");
  assert.deepEqual(await recovery._guestConfirmationsDue.handler(ctx, {}), []);
  process.env.INBOUND_REPLY_ADDRESS = "gaffer@example.invalid";
  assert.equal(recovery._finish.args.dispatchStartedAt.isOptional,"optional","An in-flight pre-boundary worker can still submit its old finish argument shape");
  const markerlessFinish=h.put("checkout_recoveries",{accountId:retryOwner._id,lines,state:"waiting",followupStage:"day_one",updatedAt:now,dueAt:now+60000,expiresAt:now+86400000,emailFollowupConsentAt:now,leaseUntil:now+60000,attempts:1});
  await recovery._finish.handler(ctx,{id:markerlessFinish._id,leaseUntil:markerlessFinish.leaseUntil,sent:true,stage:"day_one",updatedAt:markerlessFinish.updatedAt,emailFollowupConsentAt:markerlessFinish.emailFollowupConsentAt});
  assert.equal(markerlessFinish.followupStage,"week_one","A legacy markerless finish advances only its matching old lease");
  const markedFinish=h.put("checkout_recoveries",{accountId:retryOwner._id,lines,state:"waiting",followupStage:"day_one",updatedAt:now,dueAt:now+60000,expiresAt:now+86400000,emailFollowupConsentAt:now,leaseUntil:now+60000,dispatchStartedAt:now+1,attempts:1});
  await recovery._finish.handler(ctx,{id:markedFinish._id,leaseUntil:markedFinish.leaseUntil,sent:true,stage:"day_one",updatedAt:markedFinish.updatedAt,emailFollowupConsentAt:markedFinish.emailFollowupConsentAt});
  assert.equal(markedFinish.followupStage,"day_one","A markerless old caller cannot finish a row already owned by the new dispatch protocol");
  assert.equal(markedFinish.dispatchStartedAt,now+1);
  makeAccount("before-dispatch-edit@example.invalid", "before-dispatch-edit");
  const beforeDispatchId = await recovery.sync.handler(ctx, { token: "before-dispatch-edit", lines: raceLines, emailFollowupConsent: true });
  const beforeDispatchRow = await h.db.get(beforeDispatchId);
  await h.db.patch(beforeDispatchId,{dueAt:now});
  const beforeDispatchLease = await recovery._claim.handler(ctx, { id: beforeDispatchId });
  assert(beforeDispatchLease);
  await recovery.sync.handler(ctx, { token: "before-dispatch-edit", lines: [{ ...raceLines[0], pickupTime: "20:00" }], emailFollowupConsent: true, basketVersion: recoveryBasketVersion(beforeDispatchRow) });
  assert.equal(await recovery._ready.handler(ctx,beforeDispatchLease),false,"An edit before the atomic dispatch boundary still invalidates the old claim");
  assert.equal(await recovery._beginDispatch.handler(ctx,beforeDispatchLease),null);
  const staleWorkerDispatch=await recovery._beginDispatch.handler(ctx,lease);
  assert(staleWorkerDispatch,"A worker establishes its durable dispatch boundary before completion");
  assert.equal(await recovery._beginDispatch.handler(ctx,lease),null,"The same active lease cannot cross the email dispatch boundary twice");
  await recovery.sync.handler(ctx, { token: "race", lines: [{ ...raceLines[0], pickupTime: "20:00" }], emailFollowupConsent: true, basketVersion:JSON.stringify([String(raceId),(await h.db.get(raceId)).basketRevision??0]) });
  assert.equal(await recovery._beginDispatch.handler(ctx, lease), null, "The edit preserves the already committed dispatch fence");
  await recovery._finish.handler(ctx, { id: raceId, leaseUntil: lease.leaseUntil, sent: true, stage: lease.stage, updatedAt: lease.updatedAt, emailFollowupConsentAt: lease.emailFollowupConsentAt,dispatchStartedAt:staleWorkerDispatch.dispatchStartedAt });
  assert.equal((await h.db.get(raceId)).followupStage, "week_one", "An exact receipt for an already committed dispatch advances the same stage once");
  assert.equal((await h.db.get(raceId)).accountId, raceOwner._id);

  const paymentRaceOwner = makeAccount("payment-race@example.invalid", "payment-race");
  const paymentRaceId = await recovery.sync.handler(ctx, { token: "payment-race", lines, emailFollowupConsent: true });
  now = (await h.db.get(paymentRaceId)).dueAt;
  const paymentRaceLease = await recovery._claim.handler(ctx, { id: paymentRaceId });
  assert(paymentRaceLease);
  const paymentRaceBooking = h.put("bookings", { accountId: paymentRaceOwner._id, guestEmail: paymentRaceOwner.email, lineItems: lines, status: "pending_payment" });
  assert.equal(await recovery._ready.handler(ctx, paymentRaceLease), false, "A checkout created after the email lease stops a stale basket reminder");
  paymentRaceBooking.status = "confirmed";
  assert.equal(await recovery._ready.handler(ctx, paymentRaceLease), false, "A paid booking created after the email lease cannot receive a stale basket reminder");
  paymentRaceBooking.status = "cancelled";
  paymentRaceBooking.checkoutExpiredAt = now;
  assert.equal(await recovery._ready.handler(ctx, paymentRaceLease), true, "An attested unpaid expired checkout remains recoverable");

  const workerRaceOwner = makeAccount("worker-payment-race@example.invalid", "worker-payment-race");
  const workerRaceId = await recovery.sync.handler(ctx, { token: "worker-payment-race", lines, emailFollowupConsent: true });
  now = (await h.db.get(workerRaceId)).dueAt;
  const sentBeforePaymentRace = deliveries.length;
  const racingWorker = {
    runQuery: (ref, args) => {
      if (ref.endsWith("._due")) return [{ _id: workerRaceId }];
      if (ref.endsWith("._ready")) h.put("bookings", { accountId: workerRaceOwner._id, guestEmail: workerRaceOwner.email, lineItems: lines, status: "confirmed" });
      return recovery[ref.split(".").at(-1)].handler(ctx, args);
    },
    runMutation: worker.runMutation,
  };
  assert.equal((await mail.processDue.handler(racingWorker, {})).sent, 0, "A paid booking that appears between claim and readiness is not emailed");
  assert.equal(deliveries.length, sentBeforePaymentRace, "The email transport is not invoked after the payment race is detected");

  const unsubscribeBoundaryOwner=makeAccount("unsubscribe-boundary@example.invalid","unsubscribe-boundary");
  const unsubscribeBoundaryId=await recovery.sync.handler(ctx,{token:"unsubscribe-boundary",lines,emailFollowupConsent:true});
  now=(await h.db.get(unsubscribeBoundaryId)).dueAt;
  const sentBeforeUnsubscribeBoundary=deliveries.length;
  const unsubscribeAfterReadyWorker={...worker,runQuery:async(ref,args)=>{
    if(ref.endsWith("._due"))return [await h.db.get(unsubscribeBoundaryId)];
    const result=await worker.runQuery(ref,args);
    if(ref.endsWith("._ready")&&result)await recovery.disableFollowups.handler(ctx,{token:"unsubscribe-boundary",id:unsubscribeBoundaryId});
    return result;
  }};
  assert.equal((await mail.processDue.handler(unsubscribeAfterReadyWorker,{})).sent,0,"An unsubscribe committed after the preflight query but before the atomic dispatch boundary suppresses the email");
  assert.equal(deliveries.length,sentBeforeUnsubscribeBoundary,"No provider call occurs when unsubscribe wins the dispatch race");
  assert.equal((await h.db.get(unsubscribeBoundaryId)).emailFollowupConsentAt,undefined);

  const paymentBoundaryOwner=makeAccount("payment-boundary@example.invalid","payment-boundary");
  const paymentBoundaryId=await recovery.sync.handler(ctx,{token:"payment-boundary",lines,emailFollowupConsent:true});
  now=(await h.db.get(paymentBoundaryId)).dueAt;
  const sentBeforePaymentBoundary=deliveries.length;
  const paymentAfterReadyWorker={...worker,runQuery:async(ref,args)=>{
    if(ref.endsWith("._due"))return [await h.db.get(paymentBoundaryId)];
    const result=await worker.runQuery(ref,args);
    if(ref.endsWith("._ready")&&result)h.put("bookings",{accountId:paymentBoundaryOwner._id,guestEmail:paymentBoundaryOwner.email,lineItems:lines,status:"confirmed"});
    return result;
  }};
  assert.equal((await mail.processDue.handler(paymentAfterReadyWorker,{})).sent,0,"A paid rental appearing after preflight but before dispatch suppresses stale basket email");
  assert.equal(deliveries.length,sentBeforePaymentBoundary,"The provider is not called when booking completion wins the dispatch race");

  const dispatchWonOwner=makeAccount("dispatch-won@example.invalid","dispatch-won");
  const dispatchWonId=await recovery.sync.handler(ctx,{token:"dispatch-won",lines,emailFollowupConsent:true});
  now=(await h.db.get(dispatchWonId)).dueAt;
  beforeTrackedMail=async()=>{
    const row=await h.db.get(dispatchWonId);
    assert(Number.isSafeInteger(row.dispatchStartedAt),"The atomic dispatch marker exists before the transport is invoked");
    assert.equal(await recovery.disableFollowups.handler(ctx,{token:"dispatch-won",id:dispatchWonId}),true,"Unsubscribe after dispatch has begun stops later reminder stages");
  };
  const sentBeforeDispatchWon=deliveries.length;
  const dispatchWonWorker={...worker,runQuery:(ref,args)=>ref.endsWith("._due")?Promise.resolve([h.db.get(dispatchWonId)]).then(rows=>Promise.all(rows)):worker.runQuery(ref,args)};
  assert.equal((await mail.processDue.handler(dispatchWonWorker,{})).sent,1,"The dispatch boundary winning first allows the already-started email to finish");
  assert.equal(deliveries.length,sentBeforeDispatchWon+1);
  assert.equal((await h.db.get(dispatchWonId)).followupStage,"complete","An unsubscribe during the in-flight provider call prevents the week-one follow-up");

  const offerOwner=makeAccount("offer-dispatch@example.invalid","offer-dispatch");
  const offerId=await recovery.sync.handler(ctx,{token:"offer-dispatch",lines,emailFollowupConsent:true});
  const offerRow=await h.db.get(offerId);
  await h.db.patch(offerId,{followupStage:"week_one",dueAt:now});
  beforeTrackedMail=async()=>{
    assert(Number.isSafeInteger(offerRow.dispatchStartedAt));
    await recovery.disableFollowups.handler(ctx,{token:"offer-dispatch",id:offerId});
  };
  const offerWorker={...worker,runQuery:(ref,args)=>ref.endsWith("._due")?Promise.resolve([offerRow]):worker.runQuery(ref,args)};
  assert.equal((await mail.processDue.handler(offerWorker,{})).sent,1);
  assert(deliveries.at(-1).html.includes("DBC10OFF"));
  assert.equal((await promo.validate.handler(ctx,{code:"DBC10OFF",eligibleSubtotal:100,email:offerOwner.email})).valid,true,"An accepted offer survives a concurrent account opt-out");
  assert.equal(offerRow.followupStage,"complete","Opt-out still stops the account reminder cycle");

  const beforeEditScenario = now;
  makeAccount("dispatch-edited@example.invalid", "dispatch-edited");
  const editedId = await recovery.sync.handler(ctx, { token: "dispatch-edited", lines, emailFollowupConsent: true });
  const editedRow = await h.db.get(editedId);
  const editedWorker = { ...worker, runQuery: async (ref, args) => ref.endsWith("._due") ? [await h.db.get(editedId)] : worker.runQuery(ref, args) };
  now = editedRow.dueAt;
  beforeTrackedMail = async () => {
    now += 60_000;
    await recovery.sync.handler(ctx, { token: "dispatch-edited", lines: updatedLines, emailFollowupConsent: true, basketVersion: recoveryBasketVersion(editedRow) });
  };
  assert.equal((await mail.processDue.handler(editedWorker, {})).sent, 1);
  assert.equal(editedRow.followupStage, "week_one", "A saved edit during transport cannot detach the accepted day-one receipt");
  assert.deepEqual(editedRow.lines, updatedLines);
  assert.equal(editedRow.dueAt, now + 7 * 86400000);
  now = beforeEditScenario;

  const crashOwner=makeAccount("dispatch-crash@example.invalid","dispatch-crash");
  const crashId=await recovery.sync.handler(ctx,{token:"dispatch-crash",lines,emailFollowupConsent:true});
  const crashRow=await h.db.get(crashId);now=crashRow.dueAt;
  const sentBeforeCrash=deliveries.length;
  let crashAfterBoundary=true;
  let duplicateCrashBoundary=null;
  const crashingDispatchWorker={...worker,runQuery:(ref,args)=>ref.endsWith("._due")?Promise.resolve([h.db.get(crashId)]).then(rows=>Promise.all(rows)):worker.runQuery(ref,args),runMutation:async(ref,args)=>{
    const result=await worker.runMutation(ref,args);
    if(ref.endsWith("._beginDispatch")&&crashAfterBoundary){crashAfterBoundary=false;duplicateCrashBoundary=await recovery._beginDispatch.handler(ctx,args);throw Error("simulated worker exit after durable dispatch claim");}
    return result;
  }};
  await mail.processDue.handler(crashingDispatchWorker,{});
  assert.equal(deliveries.length,sentBeforeCrash,"A crash immediately after the boundary does not fabricate a provider receipt");
  assert(Number.isSafeInteger(crashRow.dispatchStartedAt),"The durable boundary survives a worker crash before the transport call");
  assert.equal(duplicateCrashBoundary,null,"A replay of the same lease cannot cross dispatch twice");
  const originalAttemptStartedAt=crashRow.attemptStartedAt;
  const stableCrashKey=`dbc-checkout-recovery-${crashId}-day_one-${crashRow.emailFollowupConsentAt}-${crashRow.updatedAt}`;
  now=crashRow.leaseUntil;
  const crashRetryWorker={...worker,runQuery:(ref,args)=>ref.endsWith("._due")?Promise.resolve([h.db.get(crashId)]).then(rows=>Promise.all(rows)):worker.runQuery(ref,args)};
  const editedCrashRetryWorker={...crashRetryWorker,runMutation:async(ref,args)=>{
    const result=await crashRetryWorker.runMutation(ref,args);
    if(ref.endsWith("._claim"))await recovery.sync.handler(ctx,{token:"dispatch-crash",lines:updatedLines,emailFollowupConsent:true,basketVersion:recoveryBasketVersion(crashRow)});
    return result;
  }};
  beforeTrackedMail=async()=>assert.equal((await h.db.get(crashId)).attemptStartedAt,originalAttemptStartedAt,"A reclaimed lease preserves the original idempotency window");
  const savedConsoleError=console.error;console.error=()=>{};
  let crashRetry;
  try{crashRetry=await mail.processDue.handler(editedCrashRetryWorker,{});}finally{console.error=savedConsoleError;}
  assert.equal(crashRetry.sent,1,"A crash before the provider call recovers through the bounded lease retry");
  assert.equal(deliveries.at(-1).deliveryKey,stableCrashKey,"Crash recovery reuses the same provider idempotency key");
  assert.deepEqual(crashRow.lines,updatedLines,"The edit between reclaim and dispatch is retained without replacing the original provider call");

  const optOutOwner = makeAccount("optout@example.invalid", "optout");
  const optOutId = await recovery.sync.handler(ctx, { token: "optout", lines, emailFollowupConsent: true });
  const optOutRow = await h.db.get(optOutId);
  const optOutConsentAt = optOutRow.emailFollowupConsentAt;
  now = optOutRow.dueAt;
  const optOutLease = await recovery._claim.handler(ctx, { id: optOutId });
  assert(optOutLease);
  assert.equal(await recovery.disableFollowups.handler(ctx, { token: "owner", id: optOutId }), false, "Another account cannot unsubscribe from a recovery it does not own");
  assert.equal(optOutRow.state, "waiting", "A foreign unsubscribe token does not change the owner's recovery state");
  assert.equal(optOutRow.emailFollowupConsentAt, optOutConsentAt, "A foreign unsubscribe token preserves the owner's consent state");
  assert.equal(await recovery.disableFollowups.handler(ctx, { token: "optout", id: optOutId }), true);
  assert.equal(await recovery._ready.handler(ctx, optOutLease), false, "Unsubscribe invalidates an in-flight email lease");
  assert.equal((await recovery.resume.handler(ctx, { token: "optout", id: optOutId })).emailFollowupsEnabled, false);
  assert.equal(optOutRow.emailFollowupConsentAt, undefined);
  assert.equal(optOutOwner._id, optOutRow.accountId);

  const convertedOwner = makeAccount("converted@example.invalid", "converted");
  const convertedLines = [{ ...lines[0], end: Date.parse("2026-11-03T00:00Z") }];
  const convertedId = await recovery.sync.handler(ctx, { token: "converted", lines: convertedLines, emailFollowupConsent: true });
  const convertedRow = await h.db.get(convertedId);
  const confirmed = h.put("bookings", { accountId: convertedOwner._id, guestEmail: convertedOwner.email, status: "confirmed", lineItems: convertedLines });
  await lib.stopMatchingRecovery(ctx, convertedOwner.email, convertedLines, confirmed._id);
  assert.equal(convertedRow.state, "stopped", "A converted confirmed rental suppresses all recovery email");
  assert.equal(await recovery._claim.handler(ctx, { id: convertedId }), null);

  const pendingOwner = makeAccount("pending@example.invalid", "pending");
  const pendingId = await recovery.sync.handler(ctx, { token: "pending", lines: [{ ...lines[0], end: Date.parse("2026-11-04T00:00Z") }], emailFollowupConsent: true });
  const pendingLines = (await h.db.get(pendingId)).lines;
  h.put("bookings", { accountId: pendingOwner._id, guestEmail: pendingOwner.email, status: "pending_payment", lineItems: pendingLines });
  const pendingRow = await h.db.get(pendingId);
  now = pendingRow.dueAt;
  assert.equal(await recovery._claim.handler(ctx, { id: pendingId }), null, "An in-flight booking defers follow-up, not falsely marks it sent");
  assert.equal(pendingRow.state, "waiting");

  const verifyingOwner = makeAccount("verifying@example.invalid", "verifying");
  const verifyingLines = [{ ...lines[0], end: Date.parse("2026-11-08T00:00Z") }];
  const verifyingId = await recovery.sync.handler(ctx, { token: "verifying", lines: verifyingLines, emailFollowupConsent: true });
  const verifyingRow = await h.db.get(verifyingId);
  h.put("bookings", { accountId: verifyingOwner._id, guestEmail: verifyingOwner.email, status: "pending_verification", checkoutPaidAt: now, lineItems: verifyingLines });
  now = verifyingRow.dueAt;
  const mailCountBeforePaidVerification = deliveries.length;
  assert.equal(await recovery._claim.handler(ctx, { id: verifyingId }), null, "A paid rental awaiting verification is not treated as abandoned");
  assert.equal(verifyingRow.state, "stopped", "A paid pending-verification booking permanently suppresses basket follow-up");
  assert.equal(deliveries.length, mailCountBeforePaidVerification, "No recovery email is sent for a paid pending-verification rental");

  const blocked = makeAccount("blocked@example.invalid", "blocked");
  const blockedId = await recovery.sync.handler(ctx, { token: "blocked", lines, emailFollowupConsent: true });
  await h.db.patch(blocked._id, { blockedAt: now });
  now = (await h.db.get(blockedId)).dueAt;
  assert.equal(await recovery._claim.handler(ctx, { id: blockedId }), null);
  assert.equal((await h.db.get(blockedId)).state, "stopped", "Blocked accounts are suppressed");

  const unverified = makeAccount("unverified@example.invalid", "unverified");
  const unverifiedId = await recovery.sync.handler(ctx, { token: "unverified", lines, emailFollowupConsent: true });
  await h.db.patch(unverified._id, { emailVerificationRequired: true });
  now = (await h.db.get(unverifiedId)).dueAt;
  assert.equal(await recovery._claim.handler(ctx, { id: unverifiedId }), null);
  assert.equal((await h.db.get(unverifiedId)).state, "stopped", "Unverified email addresses are suppressed");

  const paused = makeAccount("paused@example.invalid", "paused");
  const pausedId = await recovery.sync.handler(ctx, { token: "paused", lines, emailFollowupConsent: true });
  now = (await h.db.get(pausedId)).dueAt;
  process.env.RENTAL_CHECKOUT_ENABLED = "false";
  assert.deepEqual(await recovery._due.handler(ctx, {}), []);
  assert.equal(await recovery._claim.handler(ctx, { id: pausedId }), null, "Paused checkout never emits reminders");
  process.env.RENTAL_CHECKOUT_ENABLED = "true";
  delete process.env.INBOUND_REPLY_ADDRESS;
  assert.deepEqual(await recovery._due.handler(ctx, {}), []);
  assert.equal(await recovery._claim.handler(ctx, { id: pausedId }), null, "Missing verification email route suppresses basket follow-up");
  assert.equal((await h.db.get(pausedId)).state, "waiting", "Repairing the route can resume work without losing consent");
  process.env.INBOUND_REPLY_ADDRESS = "gaffer@example.invalid";

  const recoveryPaused = makeAccount("recovery-paused@example.invalid", "recovery-paused");
  const recoveryPausedId = await recovery.sync.handler(ctx, { token: "recovery-paused", lines: [{ ...lines[0], end: Date.parse("2026-11-09T00:00Z") }], emailFollowupConsent: true });
  const recoveryPausedRow = await h.db.get(recoveryPausedId);
  now = recoveryPausedRow.dueAt;
  process.env.CHECKOUT_RECOVERY_ENABLED = "false";
  assert.deepEqual(await recovery._due.handler(ctx, {}), [], "The dedicated recovery kill switch suppresses the entire due queue");
  assert.equal(await recovery._claim.handler(ctx, { id: recoveryPausedId }), null, "The dedicated recovery kill switch prevents a claim");
  assert.equal(recoveryPausedRow.state, "waiting", "Pausing recovery preserves consented work for a later safe resume");
  process.env.CHECKOUT_RECOVERY_ENABLED = "true";
  assert.equal(recoveryPaused._id, recoveryPausedRow.accountId);

  const recycledMailbox = makeAccount("owner@example.invalid", "recycled");
  const unrelated = await recovery.sync.handler(ctx, { token: "recycled", lines: [{ ...lines[0], end: Date.parse("2026-11-06T00:00Z") }], emailFollowupConsent: true });
  assert(unrelated, "A recycled email cannot inherit another account's permanent booking state");
  assert.equal((await h.db.get(unrelated)).accountId, recycledMailbox._id);

  const futureDay=Math.floor((now+20*86400000)/86400000)*86400000;
  const futureLines=[{...lines[0],start:futureDay,end:futureDay+86400000}];
  const spentOwner=makeAccount('spent-code@example.invalid','spent-code');
  const spentId=await recovery.sync.handler(ctx,{token:'spent-code',lines:futureLines,emailFollowupConsent:true});
  await h.db.patch(spentId,{followupStage:'week_one',dueAt:now});
  await h.db.insert('promo_redemptions',{email:spentOwner.email,code:'dbc10off',at:now});
  await runDue();const spentMail=deliveries.find(message=>message.to===spentOwner.email);
  assert(spentMail,'The final reminder still sends when the one-use code has already been redeemed');
  assert(!spentMail.html.includes('DBC10OFF'),'A used code is not advertised as an available discount');
  const raceCodeOwner=makeAccount('race-code@example.invalid','race-code');
  const raceCodeId=await recovery.sync.handler(ctx,{token:'race-code',lines:futureLines,emailFollowupConsent:true});
  await h.db.patch(raceCodeId,{followupStage:'week_one',dueAt:now});const raceCodeClaim=await recovery._claim.handler(ctx,{id:raceCodeId});
  assert.equal(raceCodeClaim.codeAvailable,true);await h.db.insert('promo_redemptions',{email:raceCodeOwner.email,code:'dbc10off',at:now});
  assert.equal(await recovery._ready.handler(ctx,raceCodeClaim),false,'A redemption after claim fences a stale discount email');

  makeAccount('batch-broken@example.invalid','batch-broken');
  makeAccount('batch-healthy@example.invalid','batch-healthy');
  const brokenId=await recovery.sync.handler(ctx,{token:'batch-broken',lines:futureLines,emailFollowupConsent:true});
  const healthyId=await recovery.sync.handler(ctx,{token:'batch-healthy',lines:futureLines,emailFollowupConsent:true});
  await h.db.patch(brokenId,{dueAt:now}); await h.db.patch(healthyId,{dueAt:now});
  const batchWorker={...worker,runQuery:(ref,args)=>ref.endsWith('._due')?[h.db.get(brokenId),h.db.get(healthyId)].reduce(async (pending,row)=>[...await pending,await row],Promise.resolve([])):worker.runQuery(ref,args),runMutation:(ref,args)=>ref.endsWith('._claim')&&args.id===brokenId?Promise.reject(Error('transient read failed')):worker.runMutation(ref,args)};
  assert.equal((await mail.processDue.handler(batchWorker,{})).sent,1,'One failed claim must not block another renter’s follow-up');
  assert.equal((await h.db.get(healthyId)).followupStage,'week_one');
  assert((await h.db.get(brokenId)).dueAt>now,'The failed row is deferred so it cannot starve later batches');
  const brokenRow=await h.db.get(brokenId),oldDue=brokenRow.dueAt,oldUpdate=brokenRow.updatedAt;
  await h.db.patch(brokenId,{updatedAt:oldUpdate+1,dueAt:now+60000});
  assert.equal(await recovery._deferFailedClaim.handler(ctx,{id:brokenId,dueAt:oldDue,updatedAt:oldUpdate}),false,'An old error cannot overwrite a newer basket update');
  assert.equal(brokenRow.dueAt,now+60000);
  makeAccount('batch-ready-failure@example.invalid','batch-ready-failure');
  const readyFailureId=await recovery.sync.handler(ctx,{token:'batch-ready-failure',lines:futureLines,emailFollowupConsent:true});
  await h.db.patch(readyFailureId,{dueAt:now});
  const readyFailureWorker={...worker,runQuery:(ref,args)=>ref.endsWith('._due')?Promise.resolve([h.db.get(readyFailureId)]).then(async rows=>Promise.all(rows)):ref.endsWith('._ready')?Promise.reject(Error('readiness failed')):worker.runQuery(ref,args)};
  assert.equal((await mail.processDue.handler(readyFailureWorker,{})).sent,0);
  const leased=await h.db.get(readyFailureId);
  assert.equal(leased.leaseUntil,now+10*60000,'Readiness failure keeps the claimed lease instead of creating a competing worker');
  assert.equal(await recovery._claim.handler(ctx,{id:readyFailureId}),null,'The leased reminder cannot be claimed concurrently');

  now += 9 * 86400000;
  await runDue();
  assert.deepEqual(await recovery._due.handler(ctx, {}), [], "The preceding fixture rows have exhausted their recovery windows");
  const pausedFutureDay = Math.floor(now / 86400000) * 86400000 + 30 * 86400000;
  const queuedReminder = {
    state: "waiting",
    followupStage: "day_one",
    lines: [{ ...lines[0], start: pausedFutureDay, end: pausedFutureDay + 86400000 }],
    emailFollowupConsentAt: now - 86400000,
    updatedAt: now - 86400000,
    consentAt: now - 86400000,
    dueAt: now - 1000,
    expiresAt: now + 7 * 86400000,
    attempts: 0,
  };
  const incompleteGuest = h.put("checkout_recoveries", { ...queuedReminder });
  const pausedGuests = Array.from({ length: 99 }, (_, index) => h.put("checkout_recoveries", {
    ...queuedReminder,
    guestEmail: `paused-${index}@example.invalid`,
    guestSessionId: `22222222-2222-4222-8222-${String(index).padStart(12, "0")}`,
  }));
  const queuedAccount = h.put("accounts", { email: "queued-account@example.invalid" });
  const accountReminder = h.put("checkout_recoveries", { ...queuedReminder, accountId: queuedAccount._id, dueAt: now });
  const beforePausedBatch = deliveries.length;
  delete process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS;
  assert.equal((await recovery._due.handler(ctx, {})).length, 100, "The initial batch is bounded to 100 due rows");
  assert.deepEqual(await runDue(), { sent: 0 }, "Paused guest delivery sends no email");
  now += 60 * 1000;
  assert.deepEqual(await runDue(), { sent: 1 }, "Paused guest rows cannot starve the next eligible signed-in reminder");
  assert.equal(deliveries.length, beforePausedBatch + 1);
  assert.equal(deliveries.at(-1).to, queuedAccount.email);
  assert(!deliveries.at(-1).html.includes("DBC10OFF"), "The unrelated day-one reminder is still offered without a code");
  assert.equal(accountReminder.followupStage, "week_one");
  assert.equal(incompleteGuest.state, "stopped", "An incomplete legacy guest cannot block the queue indefinitely");
  assert(pausedGuests.every(row => row.state === "waiting" && row.emailFollowupConsentAt === queuedReminder.emailFollowupConsentAt && row.attempts === 0));
  const [resumedGuest] = pausedGuests;
  now = resumedGuest.dueAt;
  process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS = "vercel-direct";
  process.env.INVOICE_SECRET = "test-only-key-not-a-provider-secret";
  const resumedClaim = await recovery._claim.handler(ctx, { id: resumedGuest._id });
  assert.equal(resumedClaim?.email, resumedGuest.guestEmail, "A paused guest becomes eligible once the switch returns without losing consent");
  assert.equal(await recovery._claim.handler(ctx, { id: resumedGuest._id }), null, "The resumed reminder still allows only one active lease");

  // Run the two stages through the real transport adapter. Only its final
  // provider request is intercepted, and any unexpected request fails closed.
  const actualMailer = h.load("convex/lib/mailer.ts");
  const mockedTransport = mailMock.sendBusinessMailOnTransport;
  const mockedPreference = mailMock.preferredBusinessMailTransport;
  const routedOwner = makeAccount("routed@example.invalid", "routed");
  const routedLines = [{
    ...lines[0],
    start: Math.floor(now / 86400000) * 86400000 + 14 * 86400000,
    end: Math.floor(now / 86400000) * 86400000 + 15 * 86400000,
  }];
  const routedId = await recovery.sync.handler(ctx, { token: "routed", lines: routedLines, emailFollowupConsent: true });
  const routedRow = await h.db.get(routedId);
  const providerRequests = [];
  const originalFetch = global.fetch;
  const originalKey = process.env.RESEND_API_KEY;
  const originalFrom = process.env.RESEND_FROM;
  const originalApp = process.env.APP_URL;
  Object.assign(process.env, {
    RESEND_API_KEY: "fixture-local-key",
    RESEND_FROM: "DB Cinema Rentals <info@dbcinemarentals.com>",
    APP_URL: "https://checkout.example.invalid/",
  });
  global.fetch = async (url, options) => {
    assert.equal(url, "https://api.resend.com/emails");
    assert.equal(options.method, "POST");
    providerRequests.push({ key: options.headers["Idempotency-Key"], body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ id: `test-receipt-${providerRequests.length}` }), { status: 200 });
  };
  const providerWorker = {
    ...worker,
    runQuery: async (ref, args) => ref.endsWith("._due") ? [routedRow]
      : ref === "gmailConnection.canSendTransactional" ? false : worker.runQuery(ref, args),
  };
  try {
    mailMock.sendBusinessMailOnTransport = actualMailer.sendBusinessMailOnTransport;
    mailMock.preferredBusinessMailTransport = actualMailer.preferredBusinessMailTransport;
    for (const stage of ["day_one", "week_one"]) {
      assert.equal(routedRow.followupStage, stage);
      now = routedRow.dueAt;
      assert.equal((await mail.processDue.handler(providerWorker, {})).sent, 1);
    }
    assert.equal(providerRequests.length, 2);
    for (const { body } of providerRequests) {
      assert.equal(body.from, "DB Cinema Rentals <info@dbcinemarentals.com>");
      assert.equal(body.to, routedOwner.email);
      assert(body.html.includes(`https://checkout.example.invalid/plan?recovery=${routedId}`));
    }
    assert.match(providerRequests[0].key, /-day_one-/);
    assert.match(providerRequests[1].key, /-week_one-/);
    assert.doesNotMatch(providerRequests[0].body.html, /DBC10OFF/i);
    assert.match(providerRequests[1].body.html, /DBC10OFF/);
    assert.equal((await promo.validate.handler(ctx, { code: "DBC10OFF", eligibleSubtotal: 100, email: routedOwner.email })).valid, true);
  } finally {
    mailMock.sendBusinessMailOnTransport = mockedTransport;
    mailMock.preferredBusinessMailTransport = mockedPreference;
    global.fetch = originalFetch;
    for (const [key, value] of Object.entries({ RESEND_API_KEY: originalKey, RESEND_FROM: originalFrom, APP_URL: originalApp })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  console.log("PASS opt-in day-one/week-one basket recovery: explicit consent, exact stages, unsubscribe, idempotent retry and stage keys, activity/lease fencing, conversion and pending-payment suppression, blocked/unverified account suppression, checkout pause, ownership and private resume. No provider writes.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  Date.now = originalNow;
});
