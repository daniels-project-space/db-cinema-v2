const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), Module = require("node:module");
const { spawnSync } = require("node:child_process");
const ts = require("typescript");
const { db, load, put, setMock, tables } = require("./lib/rentalTestHarness.cjs");
setMock('../../shared/verificationSourceRollout', { SOURCE_LEVEL_FENCE_READY: true });

process.env.ADMIN_TOKEN = "delivery-async-payment-test-owner";
process.env.STRIPE_SECRET_KEY = "sk_test_fixture";

let stripeSession, recoverySession, expiryIntentStatus, expiryIntentMetadata, recoveryCreates = 0, listedSessions = [], listHasMore = false, listCalls = 0, retrievedIds = [], failedRetrievals = new Set(), expirationMode = 'legacy', expireCalls = 0;
setMock("stripe", {
  __esModule: true,
  default: class StripeFixture {
    constructor() {
      this.checkout = { sessions: { retrieve: async id => { retrievedIds.push(id); if (failedRetrievals.has(id)) throw Error("synthetic provider outage"); return id === recoverySession?.id ? recoverySession : { ...stripeSession, id }; }, create: async (params, options) => { recoveryCreates++; assert.equal(options.idempotencyKey, `dbc-delivery-quote-${params.metadata.rentalDeliveryQuoteId}`); return recoverySession; }, list: async () => { listCalls++; return { data: listedSessions, has_more: listHasMore }; }, expire: async () => { expireCalls++; if(expirationMode==='unpaid') stripeSession={...stripeSession,status:'expired',payment_status:'unpaid'}; if(expirationMode==='paid-race') stripeSession={...stripeSession,status:'complete',payment_status:'paid'}; return { ...stripeSession, status: expirationMode==='legacy'?'expired':stripeSession.status, payment_status: expirationMode==='legacy'?'unpaid':stripeSession.payment_status }; } } };
      this.paymentMethodConfigurations = { retrieve: async () => ({ id: 'pmc_fixture' }) };
      this.paymentIntents = { retrieve: async id => ({ id, status: expiryIntentStatus ?? (stripeSession.status === "expired" ? "canceled" : "succeeded"), currency: "gbp", amount: stripeSession.amount_total, amount_received: expiryIntentStatus || stripeSession.status === "expired" ? 0 : stripeSession.amount_total, metadata: expiryIntentMetadata ?? stripeSession.metadata }) };
    }
  },
});
const actualRentalAccount = load("convex/lib/rentalAccount.ts");
setMock("./lib/rentalAccount", {
  ...actualRentalAccount,
  accountForRental: async (_ctx, booking) => tables.get("accounts").find(account => account.email === booking.guestEmail),
});
setMock("./lib/rentalChat", {
  accountForToken: async (_ctx, token) => tables.get("accounts").find(account => account.sessionToken === token && account.blockedAt == null) ?? null,
  ownedBooking: async (_ctx, account, bookingId) => {
    const booking = await db.get(bookingId);
    if (!booking || booking.guestEmail !== account.email) throw Error("not owned");
    return booking;
  },
  postRentalMessage: async (ctx, message) => await ctx.db.insert("messages", message),
});
setMock("./lib/rmv2SyncQueue", { queueRmv2Sync: async () => {}, isCanonicalRmv2SyncIncidentNotification: async () => true, isRmv2SyncProgressNotice: () => false });

const state = load("convex/rentalDeliveryState.ts");
const delivery = load("convex/rentalDelivery.ts");
const recoveryNotices = load("convex/rentalDeliveryRecovery.ts");
const adminNotices = load("convex/adminNotifications.ts");
const managerNotices = load("convex/managerNotifications.ts");
const deliveryInvoice = load("convex/deliveryInvoice.ts");
const { rentalDeliveryBookingFingerprint, deliveryQuoteTermsVersion, deliveryQuoteTerms } = load("shared/rentalDeliveryQuote.ts");
const { DELIVERY_TERMS_VERSION, DELIVERY_ACCEPTANCE_TEXT } = load("shared/rentalAgreement.ts");
const start = Math.floor(Date.now() / 86400000) * 86400000 + 2 * 86400000;
const account = put("accounts", { email: "delayed-payment@rental.invalid", emailVerifiedAt: Date.now(), sessionToken: "renter-token" });
const listing = put("listings", { title: "Cinema lens" });

function makePendingQuote(requestId) {
  const booking = put("bookings", {
    accountId: account._id,
    guestEmail: account.email,
    status: "confirmed",
    idVerifyStatus: "verified",
    verificationProvider: "didit",
    idVerificationSource: "didit",
    idVerifiedAt: Date.now() - 1000,
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
    paidConfirmedAt: Date.now() - 1000,
    fulfilment: "pickup",
    deliveryFee: 0,
    total: 100,
    rentalPaidPence: 10000,
    lineItems: [{ listingId: listing._id, title: "Cinema lens", start, end: start + 86400000, pickupTime: "10:00", qty: 1, lineTotal: 100 }],
  });
  const quote = put("rental_delivery_quotes", {
    accountId: account._id,
    bookingId: booking._id,
    requestId,
    deliveryLegs: "one_way",
    deliveryAddress: "10 Example Street, London, WC2N 5EJ",
    postcode: "WC2N 5EJ",
    baseAmountPence: 4400,
    discountPence: 0,
    amountPence: 4400,
    termsVersion: deliveryQuoteTermsVersion(DELIVERY_TERMS_VERSION),
    termsText: deliveryQuoteTerms(DELIVERY_ACCEPTANCE_TEXT, "one_way"),
    bookingFingerprint: rentalDeliveryBookingFingerprint(booking),
    deliveryRequestSnapshot: null,
    status: "checkout_open",
    acceptedAt: Date.now() - 1000,
    creditOptIn: true,
    creditAppliedPence: 1400,
    cardDuePence: 3000,
    expiresAt: Date.now() + 30 * 60 * 1000,
    checkoutSessionId: `cs_test_${requestId.replaceAll("-", "_")}`,
    paymentUrl: `https://checkout.stripe.com/c/pay/cs_test_${requestId.replaceAll("-", "_")}`,
    updatedAt: Date.now(),
  });
  booking.activeDeliveryQuoteId = quote._id;
  const credit = put("credits", {
    accountId: account._id,
    kind: "refund",
    currency: "GBP",
    amount: 14,
    remaining: 14,
    reason: "rental_refund:delivery-async-fixture",
    createdAt: Date.now(),
    expiresAt: Date.now() + 86400000,
    status: "active",
  });
  const reservation = put("rental_credit_reservations", {
    accountId: account._id,
    bookingId: booking._id,
    operationType: "delivery",
    operationId: String(quote._id),
    state: "reserved",
    requestedPence: 1400,
    amountPence: 1400,
    allocations: [{ creditId: credit._id, amountPence: 1400, kind: "refund" }],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    expiresAt: quote.expiresAt,
  });
  quote.creditReservationId = reservation._id;
  return { booking, quote, credit, reservation };
}

const { booking, quote, credit, reservation } = makePendingQuote("delayed-settlement");
stripeSession = {
  id: quote.checkoutSessionId,
  mode: "payment",
  status: "complete",
  payment_status: "unpaid",
  amount_total: quote.cardDuePence,
  currency: "gbp",
  payment_intent: "pi_delayed_delivery",
  metadata: { purpose: "rental_delivery", rentalDeliveryQuoteId: quote._id, bookingId: booking._id, cardDuePence: String(quote.cardDuePence), creditAppliedPence: String(quote.creditAppliedPence) },
};

const stateContext = { db, scheduler: { runAfter: async () => {} } };
const actionContext = {
  runMutation: async (reference, args) => {
    if (String(reference).endsWith("adminAuth.assertAdminInternal")) return load("convex/adminAuth.ts").assertAdminInternal.handler({ db }, args);
    if (String(reference).endsWith("rentalDeliveryState.accept")) return await state.accept.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryState.authorizePaymentUrl")) return await state.authorizePaymentUrl.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryState.markPaid")) return await state.markPaid.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryRecovery.flagPaidUnapplied")) return await recoveryNotices.flagPaidUnapplied.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryState.markFailed")) return await state.markFailed.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryState.markPaymentReview")) return await state.markPaymentReview.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryState.bindSession")) return await state.bindSession.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryState.prepareCheckout")) return await state.prepareCheckout.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryState.bindRecoveredSession")) return await state.bindRecoveredSession.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryState.markRecoveryNeedsReview")) return await state.markRecoveryNeedsReview.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryState.rotateOpenReconcile")) return await state.rotateOpenReconcile.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryState.expire")) return await state.expire.handler(stateContext, args);
    throw Error(`Unexpected mutation ${reference}`);
  },
  runQuery: async (reference, args) => {
    if (String(reference).endsWith("rentalDeliveryState.quoteContext")) return await state.quoteContext.handler(stateContext, args);
    if (String(reference).endsWith("rentalDeliveryState.pendingReconcile")) return await state.pendingReconcile.handler(stateContext, args);
    throw Error(`Unexpected query ${reference}`);
  },
  runAction: async (reference, args) => {
    if (String(reference).endsWith("rentalDelivery.finalizePaid")) return await delivery.finalizePaid.handler(actionContext, args);
    if (String(reference).endsWith("rentalDelivery.reconcileExpiredCheckout")) return await delivery.reconcileExpiredCheckout.handler(actionContext, args);
    if (String(reference).endsWith("rentalDelivery.expire")) return await state.expire.handler(stateContext, args);
    throw Error(`Unexpected action ${reference}`);
  },
};

(async () => {
  const savedSession = stripeSession;
  const restricted = makePendingQuote("restricted-after-checkout");
  stripeSession = {
    ...savedSession, id: restricted.quote.checkoutSessionId, status: "complete", payment_status: "paid",
    metadata: { ...savedSession.metadata, rentalDeliveryQuoteId: restricted.quote._id, bookingId: restricted.booking._id },
  };
  account.blockedAt = Date.now();
  assert.equal(await state.customerQuote.handler(stateContext, { token: account.sessionToken, id: restricted.quote._id }), null, "a restricted session cannot expose the pending delivery quote or payment URL");
  for (let attempt = 0; attempt < 2; attempt++) {
    await assert.rejects(delivery.finalizePaid.handler(actionContext, { id: restricted.quote._id, sessionId: stripeSession.id }), /no longer eligible/i);
    assert.equal(restricted.booking.fulfilment, "pickup", "paid delivery is not applied while the account is restricted");
    assert.equal(restricted.booking.total, 100);
    assert.equal(restricted.credit.remaining, 14, "credit remains reserved rather than spent");
    assert.equal(restricted.reservation.state, "reserved");
    assert.equal(restricted.quote.paymentReviewRequired, true, "captured but unapplied payment stays visible for recovery");
  }
  assert.equal((tables.get("admin_notifications") ?? []).filter(row => row.eventKey === `delivery-payment-unapplied:${restricted.quote._id}:${stripeSession.id}`).length, 1, "payment replay creates only one recovery alert");
  assert.equal((tables.get("rental_delivery_receipts") ?? []).filter(row => row.quoteId === restricted.quote._id).length, 0);
  account.blockedAt = null;
  const recovered = await delivery.finalizePaid.handler(actionContext, { id: restricted.quote._id, sessionId: stripeSession.id });
  assert.equal(recovered.paid, true, "the already captured payment can be applied after restriction is lifted");
  assert.equal(restricted.booking.fulfilment, "delivery");
  assert.equal(restricted.booking.total, 144);
  assert.equal(restricted.credit.remaining, 0);
  assert.equal(tables.get("rental_delivery_receipts").filter(row => row.quoteId === restricted.quote._id).length, 1);
  assert.equal((await state.customerQuote.handler(stateContext, { token: account.sessionToken, id: restricted.quote._id })).paymentReviewRequired, false, "a confirmed receipt clears the renter's payment-review state");
  const restrictedAlert = tables.get("admin_notifications").find(row => row.eventKey === `delivery-payment-unapplied:${restricted.quote._id}:${stripeSession.id}`);
  assert.equal(await adminNotices.currentAdminNotification(stateContext, restrictedAlert), null, "the recovery alert is no longer active after settlement");
  assert.equal((await delivery.finalizePaid.handler(actionContext, { id: restricted.quote._id, sessionId: stripeSession.id })).already, true, "replayed settlement cannot add or charge the delivery twice");
  assert.equal(restricted.booking.total, 144);
  stripeSession = savedSession;
  const expiry = makePendingQuote("checkout-return-expiry");
  stripeSession = {
    ...savedSession, id: expiry.quote.checkoutSessionId, status: "expired", payment_status: "unpaid",
    metadata: { ...savedSession.metadata, rentalDeliveryQuoteId: expiry.quote._id, bookingId: expiry.booking._id },
  };
  const checkout = load("convex/checkout.ts"), expirationArgs = {sessionId:stripeSession.id};
  expiryIntentStatus = "processing";
  await assert.rejects(checkout.finalize.handler(actionContext,expirationArgs), /still unresolved/);
  assert.equal(await delivery.expire.handler(actionContext,{id:expiry.quote._id,...expirationArgs}),false);
  assert.equal(expiry.reservation.state,"reserved");
  assert.equal(expiry.booking.activeDeliveryQuoteId,expiry.quote._id);
  expiryIntentStatus = "canceled";
  for (const mismatch of [{ rentalDeliveryQuoteId: quote._id }, { bookingId: booking._id }, { cardDuePence: "2999" }, { creditAppliedPence: "1401" }]) {
    expiryIntentMetadata = { ...stripeSession.metadata, ...mismatch };
    await assert.rejects(checkout.finalize.handler(actionContext,expirationArgs), /still unresolved/);
    assert.equal(await delivery.expire.handler(actionContext,{id:expiry.quote._id,...expirationArgs}),false);
    await assert.rejects(delivery.cancelQuote.handler(actionContext,{token:process.env.ADMIN_TOKEN,id:expiry.quote._id}), /processing or needs review/);
    assert.equal(expiry.reservation.state,"reserved","A canceled intent that belongs to another delivery cannot release credit");
    assert.equal(expiry.booking.activeDeliveryQuoteId,expiry.quote._id);
  }
  expiryIntentMetadata = undefined;
  const expiredResult = {bookingId:expiry.booking._id,paid:false,expired:true};
  assert.deepEqual(await checkout.finalize.handler(actionContext,expirationArgs),expiredResult);
  assert.deepEqual(await checkout.finalize.handler(actionContext,expirationArgs),expiredResult);
  assert.equal(expiry.reservation.state,"released");
  assert.equal(expiry.booking.activeDeliveryQuoteId,undefined);
  assert.equal(expiry.booking.fulfilment,"pickup");
  assert.equal(expiry.booking.total,100);
  expiryIntentStatus = undefined;
  const race = makePendingQuote("checkout-return-delivery-race");
  stripeSession = {
    ...savedSession, id: race.quote.checkoutSessionId, status: "expired", payment_status: "unpaid",
    metadata: { ...savedSession.metadata, rentalDeliveryQuoteId: race.quote._id, bookingId: race.booking._id },
  };
  const raceContext = {...actionContext,runAction:async(reference,args)=>{
    if(reference==="rentalDelivery.reconcileExpiredCheckout")
      stripeSession={...stripeSession,status:"complete",payment_status:"paid"};
    return actionContext.runAction(reference,args);
  }};
  assert.deepEqual(await checkout.finalize.handler(raceContext,{sessionId:stripeSession.id}),{
    bookingId:race.booking._id,paid:true,deliveryStatus:"confirmed",
  });
  assert.equal(race.reservation.state,"consumed");
  assert.equal(race.booking.fulfilment,"delivery");
  stripeSession = savedSession;
  const otherAccount = put("accounts", { email: "other-renter@rental.invalid", sessionToken: "other-renter-token" });
  const untouchedQuote = JSON.stringify(quote);
  const untouchedBooking = JSON.stringify(booking);
  const paymentArgs = { id: quote._id, sessionId: quote.checkoutSessionId, url: quote.paymentUrl, amountPence: quote.amountPence, cardDuePence: quote.cardDuePence, creditAppliedPence: quote.creditAppliedPence, creditOptIn: true };
  for (const token of ["", "invalid-token", otherAccount.sessionToken]) {
    await assert.rejects(state.authorizePaymentUrl.handler(stateContext, { ...paymentArgs, token }), /payment status needs checking/i, "only the quote owner may recover its payment link");
    await assert.rejects(delivery.accept.handler(actionContext, { token, id: quote._id, accepted: true, useAccountCredit: true }), /delivery quote is unavailable|delivery.terms box/i, "another renter cannot accept the delivery quote");
    await assert.rejects(delivery.recoverQuotePayment.handler(actionContext, { token, id: quote._id }), /unauthorized/i, "delivery recovery is restricted to the team");
  }
  assert.equal(JSON.stringify(quote), untouchedQuote, "unauthorized calls do not change the quote");
  assert.equal(JSON.stringify(booking), untouchedBooking, "unauthorized calls do not change the booking");
  const openQuote = await state.customerQuote.handler(stateContext, { token: account.sessionToken, id: quote._id });
  assert.equal(openQuote.hasPaymentSession, true, "an open checkout can be resumed without exposing its stored URL");
  assert.equal(openQuote.paymentUrl, undefined, "even an apparently open session is not exposed before a provider check");
  assert.equal(openQuote.useAccountCredit, true, "the retry preserves the accepted credit choice");
  const completedSession = stripeSession;
  stripeSession = { ...stripeSession, status: "open", payment_status: "unpaid", url: quote.paymentUrl };
  const resumed = await delivery.accept.handler(actionContext, { token: account.sessionToken, id: quote._id, accepted: true, useAccountCredit: openQuote.useAccountCredit });
  assert.equal(resumed.url, quote.paymentUrl, "the same payment session is returned only after Stripe confirms it is open");
  const created=makePendingQuote('new-session-revalidation');
  created.quote.status='creating_checkout';created.quote.checkoutSessionId=undefined;created.quote.paymentUrl=undefined;
  const createdMetadata={purpose:'rental_delivery',rentalDeliveryQuoteId:created.quote._id,bookingId:created.booking._id,cardDuePence:String(created.quote.cardDuePence),creditAppliedPence:String(created.quote.creditAppliedPence)};
  recoverySession={id:'cs_test_created_fence',mode:'payment',status:'open',payment_status:'unpaid',currency:'gbp',amount_total:created.quote.cardDuePence,url:'https://checkout.stripe.com/c/pay/cs_test_created_fence',metadata:createdMetadata};
  process.env.STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID='pmc_fixture';process.env.APP_URL='https://dbcinemarentals.com';
  const blockedNew={...actionContext,runMutation:async(reference,args)=>{if(String(reference).endsWith('rentalDeliveryState.authorizePaymentUrl'))account.blockedAt=Date.now();return await actionContext.runMutation(reference,args)}};
  await assert.rejects(delivery.accept.handler(blockedNew,{token:'renter-token',id:created.quote._id,accepted:true,useAccountCredit:true}),/payment status needs checking/i,'newly created link is not returned after account restriction');
  account.blockedAt=undefined;
  const retriedCreated=await delivery.accept.handler(actionContext,{token:'renter-token',id:created.quote._id,accepted:true,useAccountCredit:true});assert.equal(retriedCreated.url,recoverySession.url,'restored owner retries the bound original session');
  assert.equal(created.reservation.state,'reserved');assert.equal(created.booking.fulfilment,'pickup');
  created.quote.status='paid';recoveryCreates=0;
  const changes = [
    ['provider review',()=>{quote.paymentReviewRequired=true},()=>{quote.paymentReviewRequired=undefined}],
    ['blocked account',()=>{account.blockedAt=Date.now()},()=>{account.blockedAt=undefined}],
    ['session invalidated',()=>{account.sessionToken='revoked'},()=>{account.sessionToken='renter-token'}],
    ['booking source review',()=>{booking.diditProviderPendingRevision=1},()=>{booking.diditProviderPendingRevision=undefined}],
    ['booking cancellation',()=>{booking.cancellationDecision={}},()=>{booking.cancellationDecision=undefined}],
    ['booking ownership',()=>{booking.guestEmail='another@example.invalid'},()=>{booking.guestEmail=account.email}],
    ['checkout deadline',()=>{quote.checkoutExpiresAt=Date.now()-1},()=>{quote.checkoutExpiresAt=undefined}],
    ['terms changed',()=>{quote.termsText='Changed terms'},()=>{quote.termsText=deliveryQuoteTerms(DELIVERY_ACCEPTANCE_TEXT,quote.deliveryLegs)}],
    ['credit reservation released',()=>{reservation.state='released'},()=>{reservation.state='reserved'}],
    ['changed card amount',()=>{quote.cardDuePence+=100},()=>{quote.cardDuePence-=100}],
    ['changed credit choice',()=>{quote.creditOptIn=false},()=>{quote.creditOptIn=true}],
    ['changed session',()=>{quote.checkoutSessionId='cs_test_other'},()=>{quote.checkoutSessionId=stripeSession.id}],
  ];
  for(const [label,change,restore] of changes){
    const concurrent={...actionContext,runMutation:async(reference,args)=>{if(String(reference).endsWith('rentalDeliveryState.authorizePaymentUrl'))change();return await actionContext.runMutation(reference,args)}};
    try{await assert.rejects(delivery.accept.handler(concurrent,{token:'renter-token',id:quote._id,accepted:true,useAccountCredit:true}),/payment status needs checking|rental changed|no longer eligible|not owned/i,`${label} during Stripe lookup cannot return the link`)}finally{restore()}
  }
  stripeSession = completedSession;
  const pending = await delivery.accept.handler(actionContext, { token: account.sessionToken, id: quote._id, accepted: true, useAccountCredit: true });
  assert.equal(pending.processing, true, "a completed but unpaid Stripe session is presented as processing");
  assert.equal(pending.paid, false);
  assert.equal(pending.amountPence, 4400, "the quote total includes both payment sources");
  assert.equal(pending.cardDuePence, 3000);
  assert.equal(pending.creditAppliedPence, 1400, "processing responses retain the accepted credit allocation");
  assert.equal(quote.status, "checkout_open", "pending async payment remains recoverable");
  assert.equal(quote.paymentReviewRequired, true, "a completed but unsettled provider session is durably flagged before returning");
  const pendingRenterQuote = await state.customerQuote.handler(stateContext, { token: account.sessionToken, id: quote._id });
  assert.equal(pendingRenterQuote.paymentReviewRequired, true);
  assert.equal(pendingRenterQuote.hasPaymentSession, false, "pending provider settlement does not offer payment again");
  assert.equal(pendingRenterQuote.paymentUrl, undefined, "reloading does not expose the prior payment link");
  assert.equal(credit.remaining, 14, "reserved account credit is not spent before Stripe confirms payment");
  assert.equal(reservation.state, "reserved");
  assert.equal(quote.cardDuePence, 3000, "the Stripe balance is the delivery amount after credit tender");
  assert.equal(booking.fulfilment, "pickup", "delivery is not applied before settlement");
  assert.equal(booking.activeDeliveryQuoteId, quote._id, "the rental stays locked while Stripe's delayed method settles");

  stripeSession = { ...stripeSession, payment_status: "paid" };
  const reviewContext = { ...actionContext, runAction: async () => ({ paid: true, review: true }) };
  const review = await delivery.accept.handler(reviewContext, { token: account.sessionToken, id: quote._id, accepted: true, useAccountCredit: true });
  assert.equal(review.paid, false, "provider payment alone cannot confirm delivery without the quote being applied");
  assert.equal(review.review, true);
  assert.equal(booking.fulfilment, "pickup");
  stripeSession = { ...stripeSession, payment_status: "unpaid" };

  await delivery.reconcile.handler(actionContext, {});
  assert.equal(quote.status, "checkout_open", "reconciliation does not expire a complete-but-unpaid session");
  assert.equal(credit.remaining, 14, "reconciliation preserves credit while delayed payment is pending");
  assert.equal(booking.activeDeliveryQuoteId, quote._id);
  assert.equal(booking.fulfilment, "pickup");

  stripeSession = { ...stripeSession, payment_status: "paid" };
  const savedReservationId=quote.creditReservationId;
  quote.creditReservationId="another-reservation";
  await assert.rejects(state.markPaid.handler(stateContext,{id:quote._id,sessionId:stripeSession.id,paymentIntentId:stripeSession.payment_intent,amountPence:stripeSession.amount_total}),/account-credit reservation/,"delivery cannot consume a different reservation");
  assert.equal(booking.fulfilment,"pickup");assert.equal(credit.remaining,14);
  const paymentEvidence = {id:quote._id,sessionId:stripeSession.id,paymentIntentId:stripeSession.payment_intent,amountPence:stripeSession.amount_total};
  assert.equal(await recoveryNotices.flagPaidUnapplied.handler(stateContext,paymentEvidence),true);
  const unappliedAlert = tables.get("admin_notifications").find(row=>row.eventKey===`delivery-payment-unapplied:${quote._id}:${stripeSession.id}`);
  assert.ok(await adminNotices.currentAdminNotification(stateContext,unappliedAlert),"An actual paid-but-unapplied delivery raises a current alert");
  await db.patch(unappliedAlert._id,{managerStatus:"queued",managerAttempts:0,managerDueAt:0});
  const notificationClaim=await managerNotices.claim.handler(stateContext,{notificationId:unappliedAlert._id});
  assert.ok(notificationClaim);
  assert.equal(await recoveryNotices.flagDuplicatePaid.handler(stateContext,{...paymentEvidence,sessionId:"cs_test_other_delivery",paymentIntentId:"pi_other_delivery"}),true);
  const duplicateAlert = tables.get("admin_notifications").find(row=>row.eventKey===`delivery-payment-duplicate:${quote._id}:cs_test_other_delivery`);
  quote.creditReservationId=undefined;
  await assert.rejects(state.markPaid.handler(stateContext,{id:quote._id,sessionId:stripeSession.id,paymentIntentId:stripeSession.payment_intent,amountPence:stripeSession.amount_total}),/account-credit reservation/,"a missing reservation identity is not treated as legacy proof");
  quote.creditReservationId=savedReservationId;
  await delivery.reconcile.handler(actionContext, {});
  assert.equal(quote.status, "paid", "a later verified settlement is finalized by reconciliation");
  assert.equal(quote.paymentIntentId, "pi_delayed_delivery");
  assert.equal(booking.fulfilment, "delivery");
  assert.equal(booking.deliveryLegs, "one_way");
  assert.equal(booking.activeDeliveryQuoteId, undefined);
  assert.equal(booking.deliveryFee, 44);
  assert.equal(await adminNotices.currentAdminNotification(stateContext,unappliedAlert),null,"Confirmed delivery clears the obsolete unapplied-payment alert");
  assert.equal(await managerNotices.beforeDelivery.handler(stateContext,{notificationId:unappliedAlert._id,generation:notificationClaim.generation}),null,"A settlement that lands after Manager claim stops the previously claimed alert");
  assert.ok(await adminNotices.currentAdminNotification(stateContext,duplicateAlert),"A separate paid session still needs review");
  assert.equal((await db.get(unappliedAlert._id)).read,false,"The initial failure remains in the audit");
  const settledReceipt = tables.get("rental_delivery_receipts").find(row=>row.quoteId===quote._id);
  process.env.INVOICE_SECRET = "delivery-invoice-fixture";
  await db.delete(unappliedAlert._id);
  await db.patch(quote._id,{paymentReviewRequired:undefined});
  await db.patch(settledReceipt._id,{cardPaidPence:settledReceipt.cardPaidPence-1});
  assert.equal(await deliveryInvoice.deliveryInvoiceData.handler(stateContext,{receiptId:settledReceipt._id,bookingId:booking._id,key:process.env.INVOICE_SECRET}),null,"Inconsistent settlement cannot issue an invoice");
  const paidCustomerArgs = {token:account.sessionToken,id:quote._id};
  assert.equal((await state.customerQuote.handler(stateContext,paidCustomerArgs)).paymentReviewRequired,true);
  assert.deepEqual(await state.gafferDeliveryQuoteStatus(stateContext,booking,account._id),{status:"review"});
  assert.deepEqual(await delivery.accept.handler(actionContext,{...paidCustomerArgs,accepted:true,useAccountCredit:true}),{url:null,paid:false,review:true});
  await assert.rejects(delivery.finalizePaid.handler(actionContext,{id:quote._id,sessionId:stripeSession.id}),/matching settlement receipt/);
  const replayAlert = tables.get("admin_notifications").find(row=>row.eventKey===`delivery-payment-unapplied:${quote._id}:${stripeSession.id}`);
  assert(replayAlert,"A paid replay with conflicting receipt evidence creates a review alert even without an earlier failure");
  assert.match((await adminNotices.currentAdminNotification(stateContext,replayAlert)).body,/settlement receipt/);
  await db.patch(settledReceipt._id,{cardPaidPence:quote.cardPaidPence});
  assert.equal((await state.customerQuote.handler(stateContext,paidCustomerArgs)).paymentReviewRequired,false);
  assert.deepEqual(await state.gafferDeliveryQuoteStatus(stateContext,booking,account._id),{status:"settled"});
  assert.equal((await delivery.finalizePaid.handler(actionContext,{id:quote._id,sessionId:stripeSession.id})).already,true,"A repaired receipt makes the original payment replay safely successful");
  const invoiceData = await deliveryInvoice.deliveryInvoiceData.handler(stateContext, {receiptId:settledReceipt._id,bookingId:booking._id,key:process.env.INVOICE_SECRET});
  assert.ok(invoiceData, "The receipt actually created by settlement can be issued as an invoice");
  assert.equal(invoiceData.amountPence,4400);
  assert.equal(invoiceData.cardPaidPence,3000);
  assert.equal(invoiceData.creditAppliedPence,1400);
  const documentPath = path.join(__dirname,"../src/lib/invoice/DeliveryAdjustmentDocument.tsx");
  const compiled = ts.transpileModule(fs.readFileSync(documentPath,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  const documentModule = new Module(documentPath,module); documentModule.filename=documentPath; documentModule.paths=Module._nodeModulePaths(path.dirname(documentPath)); documentModule._compile(compiled,documentPath);
  const pdf = await require("@react-pdf/renderer").renderToBuffer(require("react").createElement(documentModule.exports.DeliveryAdjustmentDocument,{data:invoiceData}));
  const extracted = spawnSync("pdftotext",["-","-"],{input:pdf,encoding:"utf8"});
  assert.equal(extracted.status,0);
  assert.ok(extracted.stdout.includes(invoiceData.documentNumber),"The generated PDF identifies the actual settled delivery receipt");
  for (const amount of ["44.00","30.00","14.00"]) assert.ok(extracted.stdout.includes(amount),`Settlement PDF must show ${amount}`);
  assert.equal(await adminNotices.currentAdminNotification(stateContext,replayAlert),null);
  assert.equal(credit.remaining, 0, "confirmed payment consumes the reserved account credit exactly once");
  assert.equal(reservation.state, "consumed");
  const previousStripeKey = process.env.STRIPE_SECRET_KEY;
  delete process.env.STRIPE_SECRET_KEY;
  const paidRetry = await delivery.accept.handler(actionContext, { token: account.sessionToken, id: quote._id, accepted: true, useAccountCredit: true });
  process.env.STRIPE_SECRET_KEY = previousStripeKey;
  assert.equal(paidRetry.paid, true);
  assert.equal(paidRetry.amountPence, 4400, "a settled retry reports the full delivery price, not just the card payment");
  assert.equal(paidRetry.cardDuePence, 3000);
  assert.equal(paidRetry.creditAppliedPence, 1400);
  assert.equal(booking.deliveryFee, 44, "retrying a paid quote without Stripe does not apply delivery twice");
  await delivery.reconcile.handler(actionContext, {});
  assert.equal(credit.remaining, 0, "payment reconciliation replay does not consume credit again");
  const recovery = makePendingQuote("lost-provider-response");
  recovery.quote.status = "creating_checkout"; recovery.quote.checkoutSessionId = undefined; recovery.quote.paymentUrl = undefined;
  recovery.quote.updatedAt = Date.now() - 6 * 60 * 1000; recovery.quote.checkoutExpiresAt = Date.now() + 25 * 60 * 1000;
  const metadata = { purpose: 'rental_delivery', rentalDeliveryQuoteId: recovery.quote._id, bookingId: recovery.booking._id, cardDuePence: String(recovery.quote.cardDuePence), creditAppliedPence: String(recovery.quote.creditAppliedPence) };
  recovery.quote.checkoutParams = JSON.stringify({ line_items: [{ price_data: { unit_amount: recovery.quote.cardDuePence } }], metadata });
  recoverySession = { id: "cs_test_recovered_delivery", mode: 'payment', currency: 'gbp', amount_total: recovery.quote.cardDuePence, url: "https://checkout.stripe.com/c/pay/cs_test_recovered_delivery", status: "open", payment_status: "unpaid", metadata };
  await delivery.reconcile.handler(actionContext, {});
  assert.equal(recoveryCreates, 1, "lost checkout creation is retried using the original idempotency key");
  assert.equal(recovery.quote.checkoutSessionId, recoverySession.id); assert.equal(recovery.quote.status, "checkout_open");
  assert.equal(recovery.reservation.state, "reserved", "recovery does not release credit against a potentially payable link");
  const oldRecovery = makePendingQuote("expired-unbound-response");
  oldRecovery.quote.status = "creating_checkout"; oldRecovery.quote.checkoutSessionId = undefined; oldRecovery.quote.paymentUrl = undefined;
  oldRecovery.quote.updatedAt = Date.now() - 40 * 60 * 1000; oldRecovery.quote.checkoutExpiresAt = Date.now() - 1000; oldRecovery.quote.checkoutParams = "{}";
  await delivery.reconcile.handler(actionContext, {});
  assert.equal(recoveryCreates, 1, "an expired prepared session is not recreated");
  assert.equal(oldRecovery.quote.status, "creating_checkout", "an unknown provider outcome remains locked for investigation");
  assert(oldRecovery.quote.recoveryAutoCheckedAt, "an ambiguous automatic recovery is flagged for the team instead of retried endlessly");
  assert.equal(oldRecovery.reservation.state, "reserved", "unknown provider outcome cannot release reserved credit");
  await assert.rejects(state.expire.handler(stateContext, { id: oldRecovery.quote._id }), /provider reconciliation/, "direct expiry cannot bypass the unknown-provider-outcome guard");
  assert.equal(oldRecovery.booking.activeDeliveryQuoteId, oldRecovery.quote._id);
  const unsafeRelease=makePendingQuote("mismatched-credit-release");
  const releaseSavedId=unsafeRelease.quote.creditReservationId,releaseBookingId=unsafeRelease.reservation.bookingId;
  unsafeRelease.quote.creditReservationId="other-reservation";
  await assert.rejects(state.markFailed.handler(stateContext,{id:unsafeRelease.quote._id,sessionId:unsafeRelease.quote.checkoutSessionId,evidence:{paymentIntentId:"pi_failed_release",amountPence:unsafeRelease.quote.cardDuePence,checkedAt:Date.now()}}),/account-credit reservation/);
  assert.equal(unsafeRelease.reservation.state,"reserved");assert.equal(unsafeRelease.booking.activeDeliveryQuoteId,unsafeRelease.quote._id);
  unsafeRelease.quote.creditReservationId=releaseSavedId;unsafeRelease.reservation.bookingId="other-booking";
  await assert.rejects(state.expire.handler(stateContext,{id:unsafeRelease.quote._id,sessionId:unsafeRelease.quote.checkoutSessionId}),/account-credit reservation/);
  assert.equal(unsafeRelease.reservation.state,"reserved");assert.equal(unsafeRelease.booking.activeDeliveryQuoteId,unsafeRelease.quote._id);
  unsafeRelease.reservation.bookingId=releaseBookingId;
  await state.expire.handler(stateContext,{id:unsafeRelease.quote._id,sessionId:unsafeRelease.quote.checkoutSessionId});
  assert.equal(unsafeRelease.reservation.state,"released");
  const listsBeforeAuth = listCalls;
  await assert.rejects(delivery.recoverQuotePayment.handler(actionContext, { token: "renter-token", id: oldRecovery.quote._id }), /unauthorized/i);
  assert.equal(listCalls, listsBeforeAuth, "renters cannot search provider payments");
  listedSessions = [];
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: oldRecovery.quote._id })).status, "needs_review");
  assert.equal(oldRecovery.reservation.state, "reserved", "no search result is not proof of no payment");
  listedSessions = [{ id: "cs_ambiguous_a", metadata: { rentalDeliveryQuoteId: oldRecovery.quote._id } }, { id: "cs_ambiguous_b", metadata: { rentalDeliveryQuoteId: oldRecovery.quote._id } }];
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: oldRecovery.quote._id })).status, "needs_review");
  listHasMore = true; listedSessions = [{ id: "cs_truncated", metadata: { rentalDeliveryQuoteId: oldRecovery.quote._id } }];
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: oldRecovery.quote._id })).status, "needs_review"); listHasMore = false;
  assert.equal(oldRecovery.reservation.state, "reserved", "duplicate or incomplete provider results never release credit");
  function recoveryEvidence(fixture, suffix, paymentStatus, status = "complete") {
    const metadata = { rentalDeliveryQuoteId: fixture.quote._id, bookingId: fixture.booking._id, purpose: "rental_delivery", cardDuePence: String(fixture.quote.cardDuePence), creditAppliedPence: String(fixture.quote.creditAppliedPence) };
    const stripeSuffix = suffix.replace(/-/g, "_");
    return { id: `cs_test_admin_${stripeSuffix}`, mode: "payment", currency: "gbp", amount_total: fixture.quote.cardDuePence, status, payment_status: paymentStatus, payment_intent: `pi_admin_${stripeSuffix}`, metadata };
  }
  const openRecovery = makePendingQuote("open-unbound-response");
  openRecovery.quote.status = "creating_checkout"; openRecovery.quote.checkoutSessionId = undefined; openRecovery.quote.paymentUrl = undefined; openRecovery.quote.checkoutExpiresAt = Date.now() + 20 * 60 * 1000;
  stripeSession = { ...recoveryEvidence(openRecovery, "open", "unpaid", "open"), url: "https://checkout.stripe.com/c/pay/cs_test_admin_open" };
  openRecovery.quote.checkoutParams = JSON.stringify({ line_items: [{ price_data: { unit_amount: openRecovery.quote.cardDuePence } }], metadata: stripeSession.metadata });
  listedSessions = [stripeSession];
  const messagesBeforeRecovery = tables.get("messages")?.length ?? 0;
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: openRecovery.quote._id })).status, "open");
  assert.equal(openRecovery.quote.checkoutSessionId, stripeSession.id);
  assert.equal(openRecovery.quote.paymentUrl, stripeSession.url, "the renter receives the recovered open payment link");
  assert.equal(tables.get("messages").length, messagesBeforeRecovery + 1, "the recovered payment link is posted to the rental conversation");
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: openRecovery.quote._id })).status, "open");
  assert.equal(tables.get("messages").length, messagesBeforeRecovery + 1, "recovery retries cannot post duplicate payment links");
  assert.equal(openRecovery.reservation.state, "reserved");
  assert.equal(openRecovery.booking.fulfilment, "pickup", "restoring an open link does not mark delivery paid");
  const unsafeOpen = makePendingQuote("unsafe-open-response");
  unsafeOpen.quote.status = "creating_checkout"; unsafeOpen.quote.checkoutSessionId = undefined; unsafeOpen.quote.paymentUrl = undefined; unsafeOpen.quote.checkoutExpiresAt = Date.now() + 20 * 60 * 1000;
  stripeSession = { ...recoveryEvidence(unsafeOpen, "unsafe", "unpaid", "open"), url: "https://attacker.example/pay" };
  unsafeOpen.quote.checkoutParams = JSON.stringify({ line_items: [{ price_data: { unit_amount: unsafeOpen.quote.cardDuePence } }], metadata: stripeSession.metadata }); listedSessions = [stripeSession];
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: unsafeOpen.quote._id })).status, "needs_review");
  assert.equal(unsafeOpen.quote.checkoutSessionId, undefined, "an untrusted URL is never attached or sent");
  assert.equal(unsafeOpen.reservation.state, "reserved");
  const scheduledOpen = makePendingQuote("open-bound-without-link");
  scheduledOpen.quote.paymentUrl = undefined; scheduledOpen.quote.checkoutExpiresAt = Date.now() + 20 * 60 * 1000;
  stripeSession = { ...recoveryEvidence(scheduledOpen, "scheduled-open", "unpaid", "open"), id: scheduledOpen.quote.checkoutSessionId, url: `https://checkout.stripe.com/c/pay/${scheduledOpen.quote.checkoutSessionId}` };
  scheduledOpen.quote.checkoutParams = JSON.stringify({ line_items: [{ price_data: { unit_amount: scheduledOpen.quote.cardDuePence } }], metadata: stripeSession.metadata });
  await delivery.reconcile.handler(actionContext, {});
  assert.equal(scheduledOpen.quote.paymentUrl, stripeSession.url, "scheduled reconciliation repairs a bound session with no chat link");
  assert.equal(scheduledOpen.booking.fulfilment, "pickup");
  openRecovery.quote.status = "paid"; unsafeOpen.quote.status = "paid"; scheduledOpen.quote.status = "paid";
  stripeSession = recoveryEvidence(oldRecovery, "unpaid", "unpaid", "expired"); listedSessions = [stripeSession];
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: oldRecovery.quote._id })).status, "expired");
  assert.equal(oldRecovery.reservation.state, "released", "only a matching expired unpaid Stripe session releases credit");
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: oldRecovery.quote._id })).status, "expired", "provider recovery replay is harmless");
  const processingRecovery = makePendingQuote("processing-unbound-response");
  processingRecovery.quote.status = "creating_checkout"; processingRecovery.quote.checkoutSessionId = undefined; processingRecovery.quote.paymentUrl = undefined; processingRecovery.quote.checkoutParams = "{}"; processingRecovery.quote.checkoutExpiresAt = Date.now() - 1000;
  stripeSession = recoveryEvidence(processingRecovery, "processing", "unpaid"); stripeSession.metadata.bookingId = "other-booking"; listedSessions = [stripeSession];
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: processingRecovery.quote._id })).status, "needs_review", "mismatched provider metadata does not bind or release credit");
  assert.equal(processingRecovery.quote.checkoutSessionId, undefined); assert.equal(processingRecovery.reservation.state, "reserved");
  stripeSession = recoveryEvidence(processingRecovery, "processing", "unpaid"); listedSessions = [stripeSession];
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: processingRecovery.quote._id })).status, "processing");
  assert.equal(processingRecovery.quote.checkoutSessionId, stripeSession.id); assert.equal(processingRecovery.reservation.state, "reserved", "completed but unpaid provider sessions stay locked");
  expiryIntentStatus = "canceled";
  expiryIntentMetadata = { ...stripeSession.metadata, bookingId: "other-booking" };
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: processingRecovery.quote._id })).status, "processing");
  assert.equal(processingRecovery.reservation.state, "reserved", "a mismatched canceled intent does not release credit");
  expiryIntentMetadata = undefined;
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: processingRecovery.quote._id })).status, "failed");
  assert.equal(processingRecovery.reservation.state, "released", "a matching canceled intent releases the exact credit reservation");
  assert.equal(processingRecovery.booking.activeDeliveryQuoteId, undefined);
  assert.equal(processingRecovery.booking.fulfilment, "pickup");
  const failedQuote = await state.customerQuote.handler(stateContext, {token: account.sessionToken, id: processingRecovery.quote._id});
  assert.equal(failedQuote.status, "failed");
  assert.equal(failedQuote.hasPaymentSession, false);
  assert.equal(failedQuote.creditAppliedPence, processingRecovery.reservation.amountPence);
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: processingRecovery.quote._id })).status, "failed", "rechecking a verified failure returns the same result");
  expiryIntentStatus = undefined;
  const paidRecovery = makePendingQuote("paid-unbound-response");
  paidRecovery.quote.status = "creating_checkout"; paidRecovery.quote.checkoutSessionId = undefined; paidRecovery.quote.paymentUrl = undefined; paidRecovery.quote.checkoutParams = "{}"; paidRecovery.quote.checkoutExpiresAt = Date.now() - 1000;
  stripeSession = recoveryEvidence(paidRecovery, "paid", "paid"); listedSessions = [stripeSession];
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: paidRecovery.quote._id })).status, "paid");
  assert.equal(paidRecovery.booking.fulfilment, "delivery"); assert.equal(paidRecovery.reservation.state, "consumed");
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: paidRecovery.quote._id })).status, "paid"); assert.equal(paidRecovery.credit.remaining, 0);
  recovery.quote.status = "paid";
  const automatic = makePendingQuote("automatic-paid-response");
  automatic.quote.status = "creating_checkout"; automatic.quote.checkoutSessionId = undefined; automatic.quote.paymentUrl = undefined; automatic.quote.checkoutParams = "{}"; automatic.quote.checkoutExpiresAt = Date.now() - 1000; automatic.quote.updatedAt = Date.now() - 6 * 60 * 1000;
  stripeSession = recoveryEvidence(automatic, "automatic", "paid"); listedSessions = [stripeSession];
  await delivery.reconcile.handler(actionContext, {});
  assert.equal(automatic.quote.status, "paid", "scheduled recovery applies the same verified paid-session path as the admin action");
  assert.equal(automatic.credit.remaining, 0); await delivery.reconcile.handler(actionContext, {}); assert.equal(automatic.credit.remaining, 0, "scheduled recovery replay does not spend credit twice");
  const automaticUnpaid = makePendingQuote("automatic-unpaid-response");
  automaticUnpaid.quote.status = "creating_checkout"; automaticUnpaid.quote.checkoutSessionId = undefined; automaticUnpaid.quote.paymentUrl = undefined; automaticUnpaid.quote.checkoutParams = "{}"; automaticUnpaid.quote.checkoutExpiresAt = Date.now() - 1000; automaticUnpaid.quote.updatedAt = Date.now() - 6 * 60 * 1000;
  stripeSession = recoveryEvidence(automaticUnpaid, "automatic-unpaid", "unpaid", "expired"); listedSessions = [stripeSession];
  await delivery.reconcile.handler(actionContext, {});
  assert.equal(automaticUnpaid.quote.status, "expired"); assert.equal(automaticUnpaid.reservation.state, "released", "scheduled recovery releases credit only on verified expired unpaid sessions");
  const automaticFailed = makePendingQuote("automatic-canceled-intent");
  automaticFailed.quote.status = "creating_checkout";
  automaticFailed.quote.checkoutSessionId = undefined;
  automaticFailed.quote.paymentUrl = undefined;
  automaticFailed.quote.checkoutExpiresAt = Date.now() + 10 * 60 * 1000;
  automaticFailed.quote.updatedAt = Date.now() - 6 * 60 * 1000;
  stripeSession = recoveryEvidence(automaticFailed, "automatic-canceled", "unpaid");
  automaticFailed.quote.checkoutParams = JSON.stringify({ metadata: stripeSession.metadata });
  recoverySession = stripeSession;
  expiryIntentStatus = "canceled";
  await delivery.reconcile.handler(actionContext, {});
  assert.equal(automaticFailed.quote.status, "failed", "the worker closes an unbound session after verifying its failed intent");
  assert.equal(automaticFailed.reservation.state, "released");
  assert.equal(automaticFailed.booking.activeDeliveryQuoteId, undefined);
  expiryIntentStatus = undefined;
  recoverySession = undefined;
  const ambiguousBatch = ["one", "two", "three"].map(suffix => makePendingQuote(`automatic-ambiguous-${suffix}`));
  for (const fixture of ambiguousBatch) { fixture.quote.status = "creating_checkout"; fixture.quote.checkoutSessionId = undefined; fixture.quote.paymentUrl = undefined; fixture.quote.checkoutParams = "{}"; fixture.quote.checkoutExpiresAt = Date.now() - 1000; fixture.quote.updatedAt = Date.now() - 6 * 60 * 1000; }
  listedSessions = []; const listCallsBeforeBatch = listCalls; await delivery.reconcile.handler(actionContext, {});
  assert.equal(listCalls - listCallsBeforeBatch, 2, "each scheduled run performs at most two bounded recovery searches");
  assert.equal(ambiguousBatch.filter(fixture => fixture.quote.recoveryAutoCheckedAt).length, 2);
  const underReview = ambiguousBatch.find(fixture => fixture.quote.recoveryAutoCheckedAt);
  const customerArgs = { token: account.sessionToken, id: underReview.quote._id };
  const renterView = await state.customerQuote.handler(stateContext, customerArgs);
  assert.equal(renterView.paymentReviewRequired, true, "The renter sees that payment needs team review");
  assert.equal(renterView.hasPaymentSession, false);
  const stripeCallsBeforeRetry = [recoveryCreates, listCalls, retrievedIds.length];
  assert.deepEqual(await delivery.accept.handler(actionContext, {
    ...customerArgs, accepted: true, useAccountCredit: true,
  }), { url: null, paid: false, review: true }, "Resuming a payment under review cannot initiate another payment");
  assert.deepEqual([recoveryCreates, listCalls, retrievedIds.length], stripeCallsBeforeRetry);
  await delivery.reconcile.handler(actionContext, {}); assert.equal(listCalls - listCallsBeforeBatch, 3, "remaining cases progress next run without retrying reviewed ambiguities");
  await delivery.reconcile.handler(actionContext, {}); assert.equal(listCalls - listCallsBeforeBatch, 3, "ambiguous cases wait for admin rather than repeated provider reads");
  assert(ambiguousBatch.every(fixture => fixture.reservation.state === "reserved"));
  stripeSession = recoveryEvidence(underReview, "resolved-after-review", "paid"); listedSessions = [stripeSession];
  assert.equal((await delivery.recoverQuotePayment.handler(actionContext, { token: process.env.ADMIN_TOKEN, id: underReview.quote._id })).status, "paid");
  const resolvedView = await state.customerQuote.handler(stateContext, customerArgs);
  assert.equal(resolvedView.status, "paid", "Provider settlement now shows confirmed in the renter’s chat");
  assert.equal(resolvedView.paymentReviewRequired, false);
  for (const mode of ['unpaid','paid-race']) {
    const suspended=makePendingQuote(`source-${mode}`);
    const source=put('bookings',{accountId:account._id,verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:suspended.booking.idVerifiedAt,diditSessionId:`source-${mode}`,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},diditProviderPendingRevision:1});
    Object.assign(suspended.booking,{idVerificationSource:'reused_didit',verificationReusedFrom:source._id});
    stripeSession={id:suspended.quote.checkoutSessionId,mode:'payment',status:'open',payment_status:'unpaid',amount_total:suspended.quote.cardDuePence,currency:'gbp',payment_intent:`pi_${mode}`,metadata:{purpose:'rental_delivery',rentalDeliveryQuoteId:suspended.quote._id,bookingId:suspended.booking._id,cardDuePence:String(suspended.quote.cardDuePence),creditAppliedPence:String(suspended.quote.creditAppliedPence)}};
    recoverySession=undefined; expirationMode=mode; expireCalls=0;
    const isolated={...actionContext,runQuery:async(ref,args)=>String(ref).endsWith('rentalDeliveryState.pendingReconcile')?[suspended.quote]:actionContext.runQuery(ref,args)};
    const oldError=console.error; console.error=()=>{};
    try { await delivery.reconcile.handler(isolated,{}); } finally { console.error=oldError; }
    assert.equal(expireCalls,1,'a suspended source triggers a provider expiration attempt');
    assert.equal(suspended.booking.fulfilment,'pickup');
    if(mode==='unpaid'){
      assert.equal(suspended.quote.status,'expired','only an attested unpaid expiration closes the quote');
      assert.equal(suspended.reservation.state,'released');
    }else{
      assert.equal(suspended.quote.status,'checkout_open','a payment race stays available for reconciliation, not blindly closed');
      assert.equal(suspended.reservation.state,'reserved','a payment race does not release its funding');
      assert.equal(suspended.booking.activeDeliveryQuoteId,suspended.quote._id);
    }
  }
  expirationMode='legacy';
  tables.get("rental_delivery_quotes").length = 0;
  const batch = Array.from({length:101}, (_, index) => makePendingQuote(`fairness-${index}`));
  for (const [index, fixture] of batch.entries()) fixture.quote.updatedAt = Date.now() - 100000 + index;
  const originalQuery = db.query;
  db.query = table => {
    const query = originalQuery(table);
    if (table === "rental_delivery_quotes") {
      query.take = async count => (await query.collect()).sort((left, right) => left.updatedAt - right.updatedAt || left._creationTime - right._creationTime).slice(0, count);
    }
    return query;
  };
  stripeSession = { status: "complete", payment_status: "unpaid" }; retrievedIds = [];
  await delivery.reconcile.handler(actionContext, {});
  assert.equal(new Set(retrievedIds).size, 100, "provider rechecks stay within the 100-session batch");
  assert(!retrievedIds.includes(batch[100].quote.checkoutSessionId), "the first bounded run cannot reach the newest session");
  retrievedIds = []; await delivery.reconcile.handler(actionContext, {});
  assert(retrievedIds.includes(batch[100].quote.checkoutSessionId), "still-processing sessions rotate so newer paid sessions cannot starve");
  assert(batch.every(fixture => fixture.reservation.state === "reserved" && fixture.booking.activeDeliveryQuoteId === fixture.quote._id), "rotation never releases account credit or unlocks rentals");
  const raced = batch[0].quote, previousUpdatedAt = raced.updatedAt;
  raced.status = "paid";
  assert.equal(await state.rotateOpenReconcile.handler(stateContext, { id: raced._id, sessionId: raced.checkoutSessionId }), false);
  assert.equal(raced.updatedAt, previousUpdatedAt, "a concurrent settlement is not overwritten by a stale reconciliation result");
  raced.status = "checkout_open";
  assert.equal(await state.rotateOpenReconcile.handler(stateContext, { id: raced._id, sessionId: "cs_other" }), false, "a stale session cannot rotate a different payment");
  for (const [index, fixture] of batch.entries()) fixture.quote.updatedAt = Date.now() - 100000 + index;
  failedRetrievals = new Set(batch.slice(0, 100).map(fixture => fixture.quote.checkoutSessionId));
  const originalError = console.error; console.error = () => {};
  try {
    await delivery.reconcile.handler(actionContext, {}); retrievedIds = [];
    await delivery.reconcile.handler(actionContext, {});
    assert(retrievedIds.includes(batch[100].quote.checkoutSessionId), "provider errors do not permanently starve newer sessions");
  } finally { console.error = originalError; failedRetrievals.clear(); }
  db.query = originalQuery;
  console.log("PASS delivery async payment: completed/unpaid stays pending and locked; verified later settlement applies delivery exactly once.");
})().catch(error => { console.error(error); process.exitCode = 1; });
