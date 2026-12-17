const assert = require("node:assert/strict");
const {
  load,
  db,
  put,
  tables,
  setMock,
} = require("./lib/rentalTestHarness.cjs");
const { londonDay, DAY } = load("convex/lib/kitPlanning.ts");
const { expandKitCart, mergeKitLines } = load("shared/kitCart.ts");
const { recoveryConsentVersion } = load("shared/recoveryConsentVersion.ts");
const {
  basketKey,
  stopMatchingRecovery,
  linkMatchingRecovery,
  recoveryBookingState,
} = load("convex/lib/checkoutRecovery.ts");
setMock("./lib/rentalCheckoutReadiness", { rentalCheckoutReady: acceptingOrders => process.env.RENTAL_CHECKOUT_ENABLED === "true" && acceptingOrders });
const plans = load("convex/kitPlans.ts"),
  waitlist = load("convex/waitlist.ts"),
  recovery = load("convex/checkoutRecovery.ts");
put("normalized_account_email_migrations", { key: "accounts-v1", cursor: null, complete: true, updatedAt: Date.now() });
const account = put("accounts", { email: "planner@rental-test.invalid", normalizedEmail: "planner@rental-test.invalid", emailVerifiedAt: Date.now() - 1000 }),
  other = put("accounts", { email: "other@rental-test.invalid" });
put("sessions", {
  token: "a",
  accountId: account._id,
  expiresAt: Date.now() + DAY,
});
put("sessions", {
  token: "b",
  accountId: other._id,
  expiresAt: Date.now() + DAY,
});
put("sessions", { token: "expired", accountId: account._id, expiresAt: 0 });
const unit = put("inventory_units", { quantityOwned: 3 }),
  listing = put("listings", {
    title: "Camera",
    slug: "camera",
    active: true,
    pricing: { daily: 100 },
    depositAmount: 1000,
    components: [{ inventoryUnitId: unit._id, qty: 1 }],
    r2Images: ["https://example.invalid/camera.jpg"],
  });
const listing2 = put("listings", {
  title: "Shared-body kit",
  slug: "body-kit",
  active: true,
  pricing: { daily: 150 },
  depositAmount: 1500,
  components: [{ inventoryUnitId: unit._id, qty: 1 }],
});
const start = londonDay() + 30 * DAY,
  end = start + DAY,
  ctx = { db, scheduler: { runAfter: async () => {} } };
(async () => {
  const booked = put("bookings", {
    guestEmail: account.email,
    status: "returned",
    lineItems: [
      { listingId: listing._id, qty: 2, start: 1, end: 2, lineTotal: 1 },
      { listingId: listing2._id, qty: 1, start: 1, end: 2, lineTotal: 1 },
    ],
    removedItems: [{ listingId: "removed", qty: 1 }],
  });
  const source = await plans.source.handler(ctx, {
    token: "a",
    bookingId: booked._id,
  });
  assert.equal(
    source.lines.reduce((n, l) => n + l.qty, 0),
    3,
  );
  assert.ok(!JSON.stringify(source).includes("removed"));
  await assert.rejects(
    () => plans.source.handler(ctx, { token: "b", bookingId: booked._id }),
    /not available/,
  );
  await assert.rejects(
    () =>
      plans.save.handler(ctx, {
        token: "expired",
        title: "Bad",
        lines: [{ listingId: listing._id, qty: 1 }],
      }),
    /sign in/,
  );
  let quote = await plans.preview.handler(ctx, {
    lines: source.lines,
    start,
    end,
  });
  assert.equal(quote.available, true);
  assert.equal(quote.subtotal, 700, "fresh real pricing, not historic £1");
  const cart = expandKitCart(quote.lines);
  assert.equal(cart.length, 3);
  assert.equal(new Set(cart.map((x) => x.key)).size, 3);
  assert.equal(
    cart.reduce((n, i) => n + i.total, 0),
    700,
  );
  const hold = put("reservations", {
    inventoryUnitId: unit._id,
    status: "hold",
    holdExpiresAt: Date.now() - 1,
    start,
    end,
    qty: 3,
  });
  assert.equal(
    (await plans.preview.handler(ctx, { lines: source.lines, start, end }))
      .available,
    true,
    "expired holds do not block kit",
  );
  await db.patch(hold._id, { holdExpiresAt: Date.now() + DAY });
  assert.equal(
    (await plans.preview.handler(ctx, { lines: source.lines, start, end }))
      .available,
    false,
    "shared physical stock is aggregated",
  );
  await db.delete(hold._id);
  assert.equal(
    (
      await plans.preview.handler(ctx, {
        lines: source.lines,
        start: start + 1,
        end,
      })
    ).available,
    false,
  );
  assert.equal(
    (
      await plans.preview.handler(ctx, {
        lines: source.lines,
        start,
        end: start + 366 * DAY,
      })
    ).available,
    false,
  );
  assert.equal(
    (
      await plans.preview.handler(ctx, {
        lines: [{ listingId: listing._id, qty: 0 }],
        start,
        end,
      })
    ).available,
    false,
  );
  const createDraft = {
    token: "a",
    createRequestId: "shoot-list-create-fixture",
    title: "Shoot <one>",
    lines: source.lines,
    start,
    end,
  };
  const planId = await plans.save.handler(ctx, createDraft);
  assert.equal(await plans.save.handler(ctx, createDraft), planId, "retrying a new draft returns its first saved list");
  await assert.rejects(plans.save.handler(ctx,{...createDraft,title:"Edited draft"}),/original shoot list draft/);
  assert.equal((await plans.list.handler(ctx,{token:"a"})).some(row=>"createFingerprint" in row||"createRequestId" in row),false);
  const firstVersion=(await plans.source.handler(ctx,{token:"a",planId})).editVersion;
  const edit={token:"a",planId,title:"Updated shoot list",lines:source.lines,start,end,expectedEditVersion:firstVersion};
  await plans.save.handler(ctx,edit);
  assert.equal(await plans.save.handler(ctx,edit),planId,"An exact retry accepts its already saved edit");
  await assert.rejects(plans.save.handler(ctx,{...edit,title:"Another tab"}),/changed in another window/);
  assert.equal((await plans.source.handler(ctx,{token:"a",planId})).title,edit.title);
  await assert.rejects(
    () => plans.remove.handler(ctx, { token: "b", planId }),
    /not found/,
  );
  const shareKey = await plans.share.handler(ctx, {
    token: "a",
    planId,
    enabled: true,
  });
  assert.equal(shareKey.length, 48);
  assert.equal(await plans.share.handler(ctx, { token: "a", planId, enabled: true }), shareKey,
    "a retried share keeps the URL from the first request");
  const pub = await plans.source.handler(ctx, { shareKey });
  for (const field of [
    "email",
    "accountId",
    "shareKey",
    "token",
    "storeCredit",
  ])
    assert.ok(!Object.keys(pub).includes(field));
  assert.equal(pub.lines.length, 2);
  await plans.share.handler(ctx, { token: "a", planId, enabled: false });
  assert.equal(
    await plans.source.handler(ctx, { shareKey }),
    null,
    "revoke closes published quote",
  );
  const replacementShareKey = await plans.share.handler(ctx, { token: "a", planId, enabled: true });
  assert.notEqual(replacementShareKey, shareKey, "sharing again after revocation creates a new link");
  assert.equal(await plans.source.handler(ctx, { shareKey }), null, "an older shared link stays revoked");
  const merged = mergeKitLines([
    { listingId: "a", qty: 1 },
    { listingId: "a", qty: 2 },
  ]);
  assert.deepEqual(merged, [{ listingId: "a", qty: 3 }]);
  await waitlist.add.handler(ctx, {
    token: "a",
    email: other.email,
    listingId: listing._id,
    start,
    end,
  });
  const alert = tables.get("availability_waitlist")[0];
  assert.equal(
    alert.email,
    account.email,
    "signed-in destination cannot be spoofed",
  );
  const stockState = put("rmv2_sync_state", { key: "shared-stock-v1", status: "ok", lastSyncedAt: Date.now() - 360000, cursor: JSON.stringify({ checkedAt: Date.now() - 360000 }) });
  assert.equal(await waitlist._claim.handler(ctx, { id: alert._id }), null, "a stale shared-stock snapshot cannot trigger an availability notice");
  assert.equal(alert.notified, false, "stale-stock alerts remain retryable");
  assert.equal(alert.leaseUntil, undefined, "a stale-stock alert does not consume its notification lease");
  stockState.lastSyncedAt = Date.now();
  stockState.cursor = JSON.stringify({ checkedAt: stockState.lastSyncedAt });
  stockState.status = "error";
  assert.equal(await waitlist._claim.handler(ctx, { id: alert._id }), null, "a failed stock sync cannot send a notice even with recent timestamps");
  stockState.status = "ok";
  const lease = await waitlist._claim.handler(ctx, { id: alert._id });
  assert.ok(lease);
  assert.equal(
    await waitlist._claim.handler(ctx, { id: alert._id }),
    null,
    "concurrent cron cannot claim same message",
  );
  await waitlist._finish.handler(ctx, {
    id: alert._id,
    leaseUntil: lease.leaseUntil,
    sent: false,
  });
  assert.equal(alert.notified, false, "failed mail remains retryable");
  const retry = await waitlist._claim.handler(ctx, { id: alert._id });
  await waitlist._finish.handler(ctx, {
    id: alert._id,
    leaseUntil: retry.leaseUntil,
    sent: true,
  });
  assert.equal(alert.notified, true);
  assert.ok(alert.deliveredAt);
  await assert.rejects(
    () => waitlist.cancel.handler(ctx, { token: "b", id: alert._id }),
    /not found/,
  );
  const sameDay = put("availability_waitlist", {
    email: account.email,
    listingId: listing._id,
    start: londonDay(),
    end: londonDay(),
    notified: false,
  });
  assert.ok(
    await waitlist._claim.handler(ctx, { id: sameDay._id }),
    "today survives midnight expiry bug",
  );
  await waitlist.cancel.handler(ctx, { token: "a", id: sameDay._id });
  assert.equal(await waitlist._claim.handler(ctx, { id: sameDay._id }), null);
  const lines = [{ listingId: listing._id, qty: 2, start, end }],
    rId = await recovery.sync.handler(ctx, {
      token: "a",
      enabled: true,
      emailFollowupConsent: true,
      lines,
    });
  assert.ok(rId);
  assert.equal(
    await recovery.sync.handler(ctx, { token: "a", enabled: true, emailFollowupConsent: true, lines }),
    rId,
    "same basket retains its identity",
  );
  await assert.rejects(
    () => recovery.resume.handler(ctx, { token: "expired", id: rId }),
    /sign in/,
  );
  assert.equal(
    await recovery.resume.handler(ctx, { token: "b", id: rId }),
    null,
    "resume private to owning account",
  );
  const r = await db.get(rId);
  await db.patch(rId, { dueAt: Date.now() - 1 });
  process.env.CHECKOUT_RECOVERY_ENABLED = "false";
  assert.equal(
    await recovery._claim.handler(ctx, { id: rId }),
    null,
    "cannot email a disabled checkout",
  );
  process.env.CHECKOUT_RECOVERY_ENABLED = "true";
  process.env.RENTAL_CHECKOUT_ENABLED = "false";
  assert.equal(await recovery._claim.handler(ctx, { id: rId }), null, "paused checkout suppresses follow-ups");
  process.env.RENTAL_CHECKOUT_ENABLED = "true";
  let c = await recovery._claim.handler(ctx, { id: rId });
  assert.ok(c);
  assert.equal(await recovery._claim.handler(ctx, { id: rId }), null);
  await recovery._finish.handler(ctx, {
    id: rId,
    leaseUntil: c.leaseUntil,
    sent: false,
    stage: c.stage,
    updatedAt: c.updatedAt,
    emailFollowupConsentAt: c.emailFollowupConsentAt,
  });
  assert.equal(r.state, "waiting");
  assert.ok(r.dueAt > Date.now());
  await db.patch(rId, { dueAt: Date.now() - 1 });
  c = await recovery._claim.handler(ctx, { id: rId });
  await recovery.sync.handler(ctx, { token: "a", enabled: false, lines: [] });
  await recovery._finish.handler(ctx, {
    id: rId,
    leaseUntil: c.leaseUntil,
    sent: true,
    stage: c.stage,
    updatedAt: c.updatedAt,
    emailFollowupConsentAt: c.emailFollowupConsentAt,
  });
  assert.equal(r.state, "stopped", "clearing the basket wins over delayed receipt");
  const id2 = await recovery.sync.handler(ctx, {
    token: "a",
    enabled: true,
    emailFollowupConsent: true,
    optInVersion: recoveryConsentVersion(r),
    lines: [{ listingId: listing._id, qty: 1, start, end }],
  });
  assert.equal(
    basketKey([{ listingId: listing._id, qty: 2, start, end }]),
    basketKey([
      { listingId: listing._id, qty: 1, start, end },
      { listingId: listing._id, qty: 1, start, end },
    ]),
  );
  await stopMatchingRecovery(
    ctx,
    account.email,
    [{ listingId: listing._id, qty: 1, start, end }],
    booked._id,
  );
  assert.equal((await db.get(id2)).state, "stopped");
  assert.equal(
    await recovery.sync.handler(ctx, {
      token: "a",
      enabled: true,
      emailFollowupConsent: true,
      optInVersion: recoveryConsentVersion(await db.get(id2)),
      lines: [{ listingId: listing._id, qty: 1, start, end }],
    }),
    null,
    "another browser cannot re-arm booked/cancelled basket",
  );

  // External Hygglo reservations carry no website booking ID.
  const external = put("reservations", {
    inventoryUnitId: unit._id,
    status: "confirmed",
    start,
    end,
    qty: 3,
  });
  assert.equal(
    (
      await plans.preview.handler(ctx, {
        lines: [{ listingId: listing._id, qty: 1 }],
        start,
        end,
      })
    ).available,
    false,
  );
  await db.patch(external._id, {
    start: start - 10 * DAY,
    end: start - 8 * DAY,
    qty: 99,
  });
  assert.equal(
    (
      await plans.preview.handler(ctx, {
        lines: [{ listingId: listing._id, qty: 1 }],
        start,
        end,
      })
    ).available,
    true,
    "unrelated historical overbooking cannot block future dates",
  );
  await db.delete(external._id);
  let accepted = false;
  let gmailReady = true;
  let preferredTransport = "resend";
  const sentMail = [];
  const sentTransports = [];
  setMock("./lib/mailer", {
    sendMail: async (_ctx, mail) => {
      sentMail.push(mail);
      return accepted;
    },
    sendBusinessMailTracked: async (mail) => {
      sentMail.push(mail);
      return { sent: accepted, ambiguous: false };
    },
    preferredBusinessMailTransport: async () => preferredTransport,
    sendBusinessMailOnTransport: async (_ctx, transport, mail) => {
      sentMail.push(mail);
      sentTransports.push(transport);
      return accepted
        ? { sent: true, provider: transport }
        : { sent: false, failure: { provider: transport, code: transport === "gmail" ? "gmail_failed_before_dispatch" : "resend_http_rejected", ambiguous: false } };
    },
    OWNER_EMAIL: () => "owner@rental-test.invalid",
  });
  const notify = load("convex/notify.ts"),
    recoveryMail = load("convex/checkoutRecoveryMail.ts");
  const functions = { waitlist, checkoutRecovery: recovery };
  let beforeWaitlistDispatch;
  const actionCtx = {
    ...ctx,
    runQuery: async (ref, args) => {
      if (ref === "gmailConnection.canSendTransactional") return gmailReady;
      const [group, name] = ref.split(".");
      return functions[group][name].handler(ctx, args);
    },
    runMutation: async (ref, args) => {
      const [group, name] = ref.split(".");
      return functions[group][name].handler(ctx, args);
    },
    runAction: async (ref, args) => {
      assert.equal(ref, "notify.waitlistEmail");
      await beforeWaitlistDispatch?.(args);
      return notify.waitlistEmail.handler(actionCtx, args);
    },
  };
  await waitlist.add.handler(ctx, {
    token: "a",
    email: account.email,
    listingId: listing2._id,
    start,
    end,
  });
  const pendingAlert = (tables.get("availability_waitlist") ?? []).find(row => row.email === account.email && row.listingId === listing2._id && !row.notified);
  const abandonedLease = await waitlist._claim.handler(ctx, { id: pendingAlert._id });
  assert.ok(abandonedLease, "the worker can claim an alert before crashing");
  await db.patch(pendingAlert._id, { leaseUntil: Date.now() - 1 });
  assert.equal(
    (await waitlist.checkAndNotify.handler(actionCtx, {})).sent,
    0,
    "action observes actual false delivery result",
  );
  accepted = true;
  assert.equal((await waitlist.checkAndNotify.handler(actionCtx, {})).sent, 1);
  const mail = sentMail.at(-1);
  assert.match(mail.deliveryKey, /^waitlist-availability:/);
  assert.equal(sentMail.at(-2).deliveryKey, mail.deliveryKey, "a retry uses the same provider idempotency key");
  assert.equal(mail.deliveryKey, `waitlist-availability:${abandonedLease._id}`, "lease-expiry recovery retains the alert identity");
  assert.deepEqual(sentMail.at(-2), mail, "the provider receives identical message content on retry");
  assert.deepEqual(sentTransports.slice(-2), ["resend", "resend"], "a historical waitlist retry retains its Resend route");
  const alertCount = sentMail.length;
  const raceAlert = () => put("availability_waitlist", { accountId: account._id, email: account.email, listingId: listing2._id,
    listingTitle: "Camera", slug: "camera", start, end, notified: false });
  const cancelledAlert = raceAlert();
  beforeWaitlistDispatch = async args => {
    assert.equal(args.id, cancelledAlert._id);
    await waitlist.cancel.handler(ctx, { token: "a", id: args.id });
  };
  assert.equal((await waitlist.checkAndNotify.handler(actionCtx, {})).sent, 0);
  assert.equal(sentMail.length, alertCount, "a renter cancelling after claim cannot receive the alert");
  assert.equal(cancelledAlert.deliveredAt, undefined);
  const changedStockAlert = raceAlert();
  beforeWaitlistDispatch = async args => {
    assert.equal(args.id, changedStockAlert._id);
    await db.patch(listing2._id, { suppressed: true });
  };
  assert.equal((await waitlist.checkAndNotify.handler(actionCtx, {})).sent, 0);
  assert.equal(sentMail.length, alertCount, "stock becoming unavailable after claim prevents sending");
  assert.equal(changedStockAlert.notified, false, "lost stock keeps the alert eligible for another opening");
  await db.patch(listing2._id, { suppressed: undefined });
  beforeWaitlistDispatch = undefined;
  assert.equal((await waitlist.checkAndNotify.handler(actionCtx, {})).sent, 1);
  assert.equal(sentMail.at(-1).deliveryKey, `waitlist-availability:${changedStockAlert._id}`);
  const changedRecipientAlert = raceAlert();
  const originalEmail = account.email;
  beforeWaitlistDispatch = async args => {
    assert.equal(args.id, changedRecipientAlert._id);
    await db.patch(account._id, { email: "updated@rental-test.invalid" });
  };
  assert.equal((await waitlist.checkAndNotify.handler(actionCtx, {})).sent, 0);
  assert.equal(sentMail.length, alertCount + 1, "an alert cannot use a linked account's old address");
  assert.equal(await waitlist._claim.handler(ctx, { id: changedRecipientAlert._id }), null);
  await db.patch(changedRecipientAlert._id, { notified: true, cancelled: true });
  await db.patch(account._id, { email: originalEmail });
  beforeWaitlistDispatch = undefined;
  const definiteFailure = put("availability_waitlist", { email: account.email, listingId: listing2._id, listingTitle: "Camera", slug: "camera", start, end, notified: false });
  const definiteLease = await waitlist._claim.handler(ctx, { id: definiteFailure._id });
  await waitlist._finish.handler(ctx, { id: definiteFailure._id, leaseUntil: definiteLease.leaseUntil, sent: false, ambiguous: false });
  assert.equal(definiteFailure.firstSendRiskAt, undefined, "a definite rejection does not consume the ambiguous-send window");
  assert.ok(await waitlist._claim.handler(ctx, { id: definiteFailure._id }), "a definitely unsent alert stays retryable");
  const uncertain = put("availability_waitlist", { accountId:account._id,email: account.email, listingId: listing2._id, listingTitle: "Camera", slug: "camera", start, end, notified: false, attempts: 1, firstSendRiskAt: Date.now() - 23 * 3600000, leaseUntil: Date.now() - 1 });
  assert.equal(await waitlist._claim.handler(ctx, { id: uncertain._id }), null, "an abandoned send cannot retry beyond the provider window");
  assert.ok(uncertain.deliveryReviewAt, "an ambiguous expired lease enters review rather than claiming delivery");
  assert.equal((tables.get("admin_notifications") ?? []).filter(row => row.eventKey === `waitlist-send-review:${uncertain._id}`).length, 1);
  assert.equal(await waitlist._claim.handler(ctx, { id: uncertain._id }), null);
  assert.equal((tables.get("admin_notifications") ?? []).filter(row => row.eventKey === `waitlist-send-review:${uncertain._id}`).length, 1, "review alerts are not duplicated");
  const {currentAdminNotification}=load("convex/adminNotifications.ts");
  const notice=tables.get("admin_notifications").find(row=>row.eventKey===`waitlist-send-review:${uncertain._id}`);
  assert(!notice.body.includes(account.email),'The new notification never stores the renter email in its copy');
  const legacyNotice={...notice,body:`Original copy included ${account.email}`};
  assert.match((await currentAdminNotification(ctx,legacyNotice)).body,/Check the mail provider/);
  assert(!(await currentAdminNotification(ctx,legacyNotice)).body.includes(account.email),'Historical notification delivery also removes the renter email');
  const manager=load("convex/managerNotifications.ts");
  await db.patch(notice._id,{managerStatus:"queued",managerDueAt:0,managerPayload:JSON.stringify(legacyNotice)});
  const claim=await manager.claim.handler(ctx,{notificationId:notice._id});
  assert(!claim.payload.includes(account.email),'A queued legacy notification gets the current private-safe copy');
  const managerArgs={notificationId:notice._id,generation:claim.generation};
  assert(await manager.beforeDelivery.handler(ctx,managerArgs));
  await db.patch(notice._id,{managerPayload:JSON.stringify(legacyNotice)});
  assert.equal(await manager.beforeDelivery.handler(ctx,managerArgs),null,'A previously leased raw recipient cannot be forwarded');
  const originalNow=Date.now;
  try{
    Date.now=()=>start+86400000+12*3600000;
    assert.equal(await currentAdminNotification(ctx,notice),null,'Requests clear once the requested start day passes in London');
  }finally{Date.now=originalNow;}
  await waitlist.cancel.handler(ctx,{token:"a",id:uncertain._id});
  assert.equal(await currentAdminNotification(ctx,notice),null,'Cancelling the waitlist request clears the owner alert');
  const legacy = put("availability_waitlist", { email: account.email, listingId: listing2._id, listingTitle: "Camera", slug: "camera", start, end, notified: false, attempts: 1 });
  assert.equal(await waitlist._claim.handler(ctx, { id: legacy._id }), null);
  assert.ok(legacy.deliveryReviewAt, "untracked historical attempts are treated as uncertain");
  assert.ok(mail.html.includes("?start="));
  assert.ok(!mail.html.includes("Shoot <one>"));
  const providerPinned = put("availability_waitlist", { email: account.email, listingId: listing2._id, listingTitle: "Camera", slug: "camera", start, end, notified: false });
  gmailReady = true;
  accepted = false;
  assert.equal((await waitlist.checkAndNotify.handler(actionCtx, {})).sent, 0);
  assert.equal(providerPinned.deliveryTransport, "gmail", "a new waitlist delivery persists Gmail with the claim");
  assert.equal(sentTransports.at(-1), "gmail");
  gmailReady = false;
  accepted = true;
  assert.equal((await waitlist.checkAndNotify.handler(actionCtx, {})).sent, 1);
  assert.equal(sentTransports.at(-1), "gmail", "a waitlist retry does not switch providers when readiness changes");
  const recovery3 = await recovery.sync.handler(ctx, {
    token: "a",
    enabled: true,
    emailFollowupConsent: true,
    optInVersion: recoveryConsentVersion(await db.get(id2)),
    lines: [{ listingId: listing2._id, qty: 1, start, end }],
  });
  const previousAppUrl = process.env.APP_URL;
  process.env.APP_URL = "https://dbcinemarentals.com/";
  await db.patch(recovery3, { dueAt: Date.now() - 1 });
  accepted = false;
  preferredTransport = "gmail";
  assert.equal((await recoveryMail.processDue.handler(actionCtx, {})).sent, 0);
  assert.equal((await db.get(recovery3)).deliveryTransport, "gmail", "a checkout reminder pins its provider before dispatch");
  const retryKey = sentMail.at(-1).deliveryKey;
  assert.equal((await db.get(recovery3)).state, "waiting");
  await db.patch(recovery3, { dueAt: Date.now() - 1 });
  accepted = true;
  preferredTransport = "resend";
  assert.equal((await recoveryMail.processDue.handler(actionCtx, {})).sent, 1);
  assert.equal(sentTransports.at(-1), "gmail", "a checkout reminder retry remains on its original transport");
  assert.equal((await db.get(recovery3)).deliveryTransport, undefined, "a successful reminder stage releases its pin for the distinct next stage");
  assert.equal(sentMail.at(-1).deliveryKey, retryKey, "a definite failed send retries with the same idempotency key");
  const dayOneMail = sentMail.at(-1);
  assert.equal(dayOneMail.subject, "Your DB Cinema kit is still saved");
  assert.ok(dayOneMail.html.includes(`https://dbcinemarentals.com/plan?recovery=${encodeURIComponent(recovery3)}`), "the one-day reminder resumes the correct saved basket even when APP_URL has a trailing slash");
  assert.doesNotMatch(dayOneMail.html, /DBC10OFF/i, "the one-day reminder does not include the seven-day discount code");
  assert.equal((await db.get(recovery3)).state, "waiting", "First email keeps the one-week stage queued");
  assert.equal((await db.get(recovery3)).followupStage, "week_one");
  assert.equal((await db.get(recovery3)).dueAt, (await db.get(recovery3)).updatedAt + 7 * DAY, "the second reminder is scheduled seven days after the last basket update");
  assert.equal((await recoveryMail.processDue.handler(actionCtx, {})).sent, 0, "the seven-day reminder is not sent immediately after the first email");
  const weekUpdatedAt = Date.now() - 7 * DAY;
  await db.patch(recovery3, { updatedAt: weekUpdatedAt, deliveredAt: Date.now() - 2 * DAY, dueAt: Date.now() - 1, expiresAt: Date.now() + DAY, attempts: 0, attemptStartedAt: undefined, leaseUntil: undefined, dispatchStartedAt: undefined });
  assert.equal((await recoveryMail.processDue.handler(actionCtx, {})).sent, 1, "the final reminder sends at the seven-day stage");
  const weekOneMail = sentMail.at(-1);
  assert.equal(weekOneMail.subject, "Still planning your rental kit?");
  assert.ok(weekOneMail.html.includes("DBC10OFF"), "only the seven-day reminder includes DBC10OFF when the email is eligible");
  assert.ok(weekOneMail.html.includes(`https://dbcinemarentals.com/plan?recovery=${encodeURIComponent(recovery3)}`), "the seven-day reminder resumes the same saved basket");
  assert.notEqual(weekOneMail.deliveryKey, dayOneMail.deliveryKey, "each follow-up stage has a distinct idempotency key");
  assert.equal((await db.get(recovery3)).state, "sent");
  assert.equal((await db.get(recovery3)).followupStage, "complete");
  assert.equal(
    (await recoveryMail.processDue.handler(actionCtx, {})).sent,
    0,
    "completed recovery cannot be mailed twice",
  );
  if (previousAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = previousAppUrl;

  const payer = put("accounts", { email: "payer@rental-test.invalid", normalizedEmail: "payer@rental-test.invalid", emailVerifiedAt: Date.now() - 1000 });
  put("sessions", {
    token: "payer",
    accountId: payer._id,
    expiresAt: Date.now() + DAY,
  });
  const paymentLines = [{ listingId: listing._id, qty: 1, start, end }];
  const recoveryId = await recovery.sync.handler(ctx, {
    token: "payer",
    enabled: true,
    emailFollowupConsent: true,
    lines: paymentLines,
  });
  const pendingBooking = put("bookings", {
    _creationTime: Date.now(),
    guestEmail: payer.email,
    status: "pending_payment",
    lineItems: paymentLines,
  });
  await linkMatchingRecovery(
    ctx,
    payer.email,
    paymentLines,
    pendingBooking._id,
  );
  assert.equal(
    await recovery.resume.handler(ctx, { token: "payer", id: recoveryId }),
    null,
    "cannot resume into a second checkout while payment unresolved",
  );
  await db.patch(recoveryId, { dueAt: Date.now() - 1 });
  assert.equal(
    await recovery._claim.handler(ctx, { id: recoveryId }),
    null,
    "pending or processing payment must wait for provider reconciliation",
  );
  assert.equal((await db.get(recoveryId)).state, "waiting");
  assert.equal(
    await recovery.sync.handler(ctx, {
      token: "payer",
      enabled: true,
      emailFollowupConsent: true,
      lines: paymentLines,
    }),
    recoveryId,
    "refresh preserves linked unfinished checkout",
  );
  const bookings = load("convex/bookings.ts");
  assert.equal(
    await bookings.expireUnpaidPending.handler(ctx, {
      bookingId: pendingBooking._id,
    }),
    true,
  );
  assert.ok(
    pendingBooking.checkoutExpiredAt,
    "terminal unpaid expiry explicitly recorded",
  );
  assert.ok(
    await recovery.resume.handler(ctx, { token: "payer", id: recoveryId }),
    "expired unpaid payment can resume with current quote",
  );
  await db.patch(recoveryId, { dueAt: Date.now() - 1 });
  const recoverable = await recovery._claim.handler(ctx, { id: recoveryId });
  assert.ok(
    recoverable,
    "Stripe-attested unpaid expired checkout remains recoverable",
  );
  await db.patch(pendingBooking._id, {
    status: "confirmed",
    stripePaymentIntentId: "pi_test_paid",
  });
  await stopMatchingRecovery(
    ctx,
    payer.email,
    paymentLines,
    pendingBooking._id,
  );
  await recovery._finish.handler(ctx, {
    id: recoveryId,
    leaseUntil: recoverable.leaseUntil,
    sent: true,
    stage: recoverable.stage,
    updatedAt: recoverable.updatedAt,
    emailFollowupConsentAt: recoverable.emailFollowupConsentAt,
  });
  assert.equal(
    (await db.get(recoveryId)).state,
    "stopped",
    "payment confirmation wins over late mail receipt",
  );
  assert.equal(recoveryBookingState({ status: "cancelled" }), "stopped");
  assert.equal(
    recoveryBookingState({
      status: "cancelled",
      checkoutExpiredAt: 1,
      cancellationDecision: {},
    }),
    "stopped",
    "explicit cancellation cannot be recovered",
  );
  assert.equal(
    recoveryBookingState({
      status: "cancelled",
      checkoutExpiredAt: 1,
      stripePaymentIntentId: "paid",
    }),
    "stopped",
  );
  console.log(
    "PASS whole-kit quantities/live pricing/shared stock; private plans/revocable sharing; waitlist ownership/today/failed delivery/claims; automatic recovery/gates/retry/basket-clear/checkout suppression.",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
