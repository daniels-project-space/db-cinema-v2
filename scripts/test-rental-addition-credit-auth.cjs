const assert = require("node:assert/strict");
const { load, db, put, tables, setMock, paidDiditFixture, putFreshSharedStock } = require("./lib/rentalTestHarness.cjs");

let providerSession;
let providerIntent;
let expireCalls=0, retrieveCalls=0, expireHook=()=>{};
setMock("stripe", { __esModule: true, default: class StripeFixture { checkout = { sessions: { retrieve: async () => { retrieveCalls++; return providerSession; }, expire: async () => { expireCalls++; expireHook(); return { ...providerSession, status:"expired" }; } } }; paymentIntents = { retrieve: async () => providerIntent }; } });
const state = load("convex/rentalAdditionState.ts");
const selectCredit = state.selectAccountCredit.handler;
state.selectAccountCredit.handler = async (context, args) => {
  const addition = await context.db.get(args.additionId);
  return selectCredit(context, { expectedRentalCharge: addition.lineTotal, expectedSecurityCharge: addition.securityCharge, ...args });
};
const actions = load("convex/rentalAdditions.ts");
const owner = put("accounts", { email: "owner@rental-test.invalid" });
const other = put("accounts", { email: "other@rental-test.invalid" });
put("sessions", { accountId: owner._id, token: "owner-token", expiresAt: Date.now() + 60000 });
put("sessions", { accountId: other._id, token: "other-token", expiresAt: Date.now() + 60000 });
const unit = put("inventory_units", { title: "Rental item", quantityOwned: 3 });
const listing = put("listings", { title: "Rental item", active: true, reviewedImageUrls: [], components: [{ inventoryUnitId: unit._id, qty: 1 }] });
const start = new Date().setUTCHours(0, 0, 0, 0) + 86400000;
const end = start + 86400000;
const booking = put("bookings", {
  ...paidDiditFixture(start), accountId: owner._id, status: "confirmed",
  lineItems: [{ listingId: listing._id, qty: 1, start, end, pickupTime: "10:00", returnTime: "18:00" }],
});
putFreshSharedStock();
const addition = put("rental_additions", {
  bookingId: booking._id,
  listingId: listing._id,
  status: "prepared",
  start,
  end,
  title: listing.title,
  qty: 1,
  lineTotal: 20,
  securityCharge: 0,
  checkoutProtocolVersion: 2,
  createdAt: Date.now(),
});
booking.activeAdditionId = addition._id;

const queryCtx = { db, scheduler: { runAfter: async () => {} } };
let writes = 0;
const actionCtx = {
  runQuery: async (reference, args) => {
    if (reference === "rentalAdditionState.customerState") return state.customerState.handler(queryCtx, args);
    if (reference === "rentalAdditionState.customerAppliedOutcome") return state.customerAppliedOutcome.handler(queryCtx, args);
    if (reference === "rentalAdditionState.context") return state.context.handler(queryCtx, args);
    if (reference === "diditShadow.bookingSourceAllowed") return true;
    throw new Error(`Unexpected query ${reference}`);
  },
  runMutation: async () => {
    writes += 1;
    throw new Error("An unauthorized credit request reached a write.");
  },
};
const creditArgs = (row, token = "owner-token", overrides = {}) => ({
  token,
  bookingId: row.bookingId,
  additionId: row._id,
  expectedAmount: row.lineTotal + row.securityCharge,
  expectedRentalCharge: row.lineTotal,
  expectedSecurityCharge: row.securityCharge,
  ...(row.sessionId ? { expectedSessionId: row.sessionId } : {}),
  ...overrides,
});

(async () => {
  await assert.rejects(
    actions.useAccountCredit.handler(actionCtx, creditArgs(addition, "invalid")),
    /not eligible/,
  );
  await assert.rejects(
    actions.useAccountCredit.handler(actionCtx, creditArgs(addition, "other-token")),
    /not available to your account/,
  );
  assert.equal(writes, 0, "invalid and foreign-account requests must fail before any mutation");
  assert.equal((tables.get("rental_credit_reservations") ?? []).length, 0);

  const wallet = put("credits", {
    accountId: owner._id,
    amount: 20,
    remaining: 20,
    currency: "GBP",
    kind: "refund",
    reason: "rental_refund:fixture",
    status: "active",
    createdAt: Date.now(),
    expiresAt: Date.now() + 86400000,
  });
  addition.status = "awaiting_payment";
  addition.lineTotal = 16;
  addition.undiscountedLineTotal = 20;
  addition.benefitSaving = 4;
  addition.securityCharge = 5;
  await state.markSessionCreation.handler(queryCtx, { id: addition._id, creditOptIn: false, creditAppliedPence: 0 });
  await state.markSessionCreation.handler(queryCtx, { id: addition._id, creditOptIn: false, creditAppliedPence: 0 });
  await assert.rejects(state.selectAccountCredit.handler(queryCtx, { token: "owner-token", bookingId: booking._id, additionId: addition._id, expectedSessionId: undefined }), /existing card payment is being checked/, "an in-flight or lost-response checkout cannot switch funding");
  assert.equal((tables.get("rental_credit_reservations") ?? []).length, 0);
  addition.sessionCreationPending = false;
  await assert.rejects(state.selectAccountCredit.handler(queryCtx, { token: "owner-token", bookingId: booking._id, additionId: addition._id, expectedRentalCharge: 15, expectedSecurityCharge: 5 }), /quote changed/, "the atomic credit selection rejects a stale rental price");
  await assert.rejects(state.selectAccountCredit.handler(queryCtx, { token: "owner-token", bookingId: booking._id, additionId: addition._id, expectedRentalCharge: 16, expectedSecurityCharge: 4 }), /quote changed/, "the atomic credit selection rejects a stale security charge");
  assert.equal((tables.get("rental_credit_reservations") ?? []).length, 0, "stale quotes cannot reserve credit");
  const selected = await state.selectAccountCredit.handler(queryCtx, {
    token: "owner-token",
    bookingId: booking._id,
    additionId: addition._id,
    expectedSessionId: undefined,
  });
  assert.equal(selected.creditAppliedPence, 1600, "account credit applies to the saved discounted rental charge");
  assert.equal(selected.cardDuePence, 500, "separate security stays payable by card");
  assert.equal(wallet.remaining, 20, "choosing account credit reserves it without spending it");
  const selectedAgain = await state.selectAccountCredit.handler(queryCtx, {
    token: "owner-token",
    bookingId: booking._id,
    additionId: addition._id,
    expectedSessionId: undefined,
  });
  assert.equal(selectedAgain.creditReservationId, selected.creditReservationId, "reselecting credit reuses the same reservation");
  assert.equal((tables.get("rental_credit_reservations") ?? []).length, 1);
  await assert.rejects(state.markSessionCreation.handler(queryCtx, { id: addition._id, creditOptIn: false, creditAppliedPence: 0 }), /payment changed/, "a stale card-only creator cannot run after credit selection");
  const legacy = put("rental_additions", { start, bookingId: booking._id, listingId: listing._id, status: "prepared", title: listing.title, qty: 1, lineTotal: 5, securityCharge: 0, createdAt: Date.now() });
  booking.activeAdditionId = legacy._id;
  await assert.rejects(state.selectAccountCredit.handler(queryCtx, { token: "owner-token", bookingId: booking._id, additionId: legacy._id, expectedSessionId: undefined }), /existing card payment is being checked/, "an unbound legacy checkout is treated as an unknown provider outcome");
  legacy.sessionId = "cs_ambiguous"; legacy.status="awaiting_payment"; providerSession = { id: "cs_ambiguous", status: "expired", payment_status: "paid" }; process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
  await assert.rejects(actions.useAccountCredit.handler(actionCtx, creditArgs(legacy)), /still processing/, "conflicting provider status cannot release an old payment link for tender switching");
  assert.equal(writes, 0, "ambiguous provider status must not initiate a credit reservation");
  providerSession = { id: legacy.sessionId, status: "expired", payment_status: "unpaid", mode: "payment", currency: "gbp", amount_total: 500, payment_intent: "pi_ambiguous",
    metadata: { rentalAdditionId: legacy._id, additionBookingId: booking._id } };
  providerIntent = { id: "pi_ambiguous", status: "processing", currency: "gbp", amount: 500, amount_received: 0 };
  await assert.rejects(actions.useAccountCredit.handler(actionCtx, creditArgs(legacy)), /still checking the original equipment payment/);
  assert.equal(writes, 0, "A website-only funding switch cannot reserve credit while the original intent is processing");
  const late = put("rental_additions", { start, bookingId:booking._id, listingId:listing._id, status:"awaiting_payment", title:listing.title, qty:1, lineTotal:16, securityCharge:5, createdAt:Date.now()-23.75*3600000, checkoutProtocolVersion:2, sessionId:"cs_test_late", paymentUrl:"https://checkout.stripe.com/c/pay/fixture" });
  booking.activeAdditionId=late._id;
  providerSession={id:"cs_test_late",status:"open",payment_status:"unpaid",mode:"payment",currency:"gbp",amount_total:2100,url:"https://checkout.stripe.com/c/pay/cs_test_late",
    metadata:{rentalAdditionId:late._id,additionBookingId:booking._id}};
  await assert.rejects(actions.useAccountCredit.handler(actionCtx,creditArgs(legacy)),/not eligible for account credit/,"a stale action for an earlier un-applied item cannot target the later active addition");
  await assert.rejects(actions.useAccountCredit.handler(actionCtx,creditArgs(late,"owner-token",{expectedAmount:20,expectedRentalCharge:15})),/quote or payment changed/,"stale displayed quote amounts cannot authorize credit against a changed amount");
  assert.equal(expireCalls,0,"identity and quote mismatches do not contact or expire the checkout");
  await assert.rejects(actions.useAccountCredit.handler(actionCtx,creditArgs(late,"owner-token",{expectedSessionId:"cs_stale"})),/quote or payment changed/,"a stale checkout session cannot authorize a credit switch");
  late.status="refund_pending";
  const providerReadsBeforeRefundState=retrieveCalls;
  await assert.rejects(actions.useAccountCredit.handler(actionCtx,creditArgs(late)),/not eligible for account credit/,"a refund-pending addition cannot reopen a payment or credit choice");
  assert.equal(retrieveCalls,providerReadsBeforeRefundState,"ambiguous refund state is rejected before provider retrieval");
  late.status="awaiting_payment";
  const providerReadsBeforeResume=retrieveCalls;
  const resumed=await actions.resumeByCustomer.handler(actionCtx,{token:"owner-token",bookingId:booking._id,additionId:late._id,expectedSessionId:"cs_test_late"});
  assert.equal(resumed.status,"awaiting_payment","the exact displayed addition/session remains resumable");
  await assert.rejects(actions.resumeByCustomer.handler(actionCtx,{token:"owner-token",bookingId:booking._id,additionId:late._id,expectedSessionId:"cs_stale"}),/changed/,"bank continuation cannot follow a different checkout session");
  assert.equal(retrieveCalls,providerReadsBeforeResume+1,"a stale session is rejected before provider retrieval");
  await assert.rejects(actions.useAccountCredit.handler(actionCtx,creditArgs(late)),/too close to expiry/);
  assert.equal(expireCalls,0,"A late partial-credit switch does not expire the existing payable Stripe session");
  await assert.rejects(state.selectAccountCredit.handler(queryCtx,{token:"owner-token",bookingId:booking._id,additionId:late._id,expectedSessionId:late.sessionId}),/too close to expiry/,"Direct mutation cannot bypass the partial-credit deadline");
  assert.equal((tables.get("rental_credit_reservations") ?? []).length,1,"Rejected switch creates no additional credit reservation");
  const full = put("rental_additions", { start, bookingId:booking._id, listingId:listing._id, status:"prepared", title:listing.title, qty:1, lineTotal:4, securityCharge:0, createdAt:Date.now()-23.75*3600000, checkoutProtocolVersion:2 });
  booking.activeAdditionId=full._id;
  const fullSelected=await state.selectAccountCredit.handler(queryCtx,{token:"owner-token",bookingId:booking._id,additionId:full._id});
  assert.equal(fullSelected.cardDuePence,0,"A fully funded credit choice can still proceed before its 24-hour deadline");
  full.createdAt-=3600000;
  assert.equal((await state.selectAccountCredit.handler(queryCtx,{token:"owner-token",bookingId:booking._id,additionId:full._id})).creditReservationId,fullSelected.creditReservationId,"A previously accepted credit choice remains replayable after the deadline");
  wallet.remaining=100;
  const raceNow=Date.now(), race=put("rental_additions", { start, bookingId:booking._id, listingId:listing._id, status:"awaiting_payment", title:listing.title, qty:1, lineTotal:16, securityCharge:5, createdAt:raceNow-23.5*3600000+2000, checkoutProtocolVersion:2, sessionId:"cs_test_race" });
  booking.activeAdditionId=race._id;
  providerSession={id:"cs_test_race",status:"open",payment_status:"unpaid",mode:"payment",currency:"gbp",amount_total:2100,url:"https://checkout.stripe.com/c/pay/cs_test_race",
    metadata:{rentalAdditionId:race._id,additionBookingId:booking._id}};
  const originalNow=Date.now;let offset=0;Date.now=()=>originalNow()+offset;expireHook=()=>{offset=5000};
  const raceCtx={...actionCtx,runMutation:async(reference,args)=>{assert.equal(reference,"rentalAdditionState.withdrawExpiredCreditSwitch");return state.withdrawExpiredCreditSwitch.handler(queryCtx,args)}};
  try { await assert.rejects(actions.useAccountCredit.handler(raceCtx,creditArgs(race)),/too close to expiry/); } finally { Date.now=originalNow;expireHook=()=>{}; }
  assert.equal(race.status,"withdrawing","Crossing the cutoff after Stripe expires queues the original addition for safe withdrawal");
  assert.equal(booking.activeAdditionId,race._id,"The original rental remains intact while withdrawal is reconciled");
  assert.equal((await state.withdrawExpiredCreditSwitch.handler(queryCtx,{id:race._id,sessionId:"cs_test_race"})).scheduled,false,"Recovery replay cannot restart a closed or already-withdrawing operation");
  const concurrent=put("rental_additions",{start,bookingId:booking._id,status:"awaiting_payment",sessionId:"cs_concurrent",creditOptIn:true});
  assert.equal((await state.withdrawExpiredCreditSwitch.handler(queryCtx,{id:concurrent._id,sessionId:"cs_concurrent"})).scheduled,false,"Recovery cannot withdraw a concurrently accepted credit choice");
  const unstarted=put("rental_additions",{start,bookingId:booking._id,status:"awaiting_payment",creditOptIn:true,creditAppliedPence:400,creditReservationId:fullSelected.creditReservationId,checkoutProtocolVersion:2});
  booking.activeAdditionId=unstarted._id;
  unstarted.sessionCreationPending=true;
  assert.equal((await state.withdrawUnstartedCreditSwitch.handler(queryCtx,{id:unstarted._id,creditReservationId:fullSelected.creditReservationId})).scheduled,false,"An uncertain Stripe create is never withdrawn as unstarted");
  unstarted.sessionCreationPending=false;
  assert.equal((await state.withdrawUnstartedCreditSwitch.handler(queryCtx,{id:unstarted._id,creditReservationId:fullSelected.creditReservationId})).scheduled,true,"A provably unstarted credit switch is queued for safe release");
  await assert.rejects(state.markSessionCreation.handler(queryCtx,{id:unstarted._id,creditOptIn:true,creditAppliedPence:400}),/payment changed/,"No stale creator can start a Stripe session after withdrawal is fenced");
  const appliedPrior=put("rental_additions",{start,bookingId:booking._id,status:"applied",lineTotal:4,securityCharge:0,creditOptIn:true,creditAppliedPence:400});
  const appliedReservation=put("rental_credit_reservations",{accountId:owner._id,bookingId:booking._id,operationType:"addition",operationId:String(appliedPrior._id),amountPence:400,state:"consumed",createdAt:Date.now()});
  appliedPrior.creditReservationId=appliedReservation._id;
  assert.equal((await state.customerAppliedOutcome.handler(queryCtx,{token:"owner-token",bookingId:booking._id,additionId:appliedPrior._id})).creditApplied,true,"applied replay proof requires the matching consumed reservation");
  assert.equal(await state.customerAppliedOutcome.handler(queryCtx,{token:"invalid",bookingId:booking._id,additionId:appliedPrior._id}),null,"an invalid session cannot read an applied outcome");
  await assert.rejects(state.customerAppliedOutcome.handler(queryCtx,{token:"other-token",bookingId:booking._id,additionId:appliedPrior._id}),/not available to your account/,"another account cannot read the applied outcome");
  const otherBooking=put("bookings",{accountId:owner._id,status:"confirmed"});
  assert.equal(await state.customerAppliedOutcome.handler(queryCtx,{token:"owner-token",bookingId:otherBooking._id,additionId:appliedPrior._id}),null,"an addition cannot be replayed against a different rental even for the same account");
  await assert.rejects(actions.useAccountCredit.handler(actionCtx,creditArgs(appliedPrior,"other-token")),/not available to your account/,"an applied addition cannot be replayed by another account through the public action");
  await assert.rejects(actions.resumeByCustomer.handler(actionCtx,{token:"other-token",bookingId:booking._id,additionId:appliedPrior._id,expectedSessionId:"cs_applied"}),/not available to your account/,"the public resume action also rejects cross-account replays");
  const appliedRetry=await actions.useAccountCredit.handler(actionCtx,creditArgs(appliedPrior));
  assert.deepEqual(appliedRetry,{status:"applied",applied:true},"retrying the exact applied addition returns its saved outcome instead of targeting the current addition");
  const appliedResume=await actions.resumeByCustomer.handler(actionCtx,{token:"owner-token",bookingId:booking._id,additionId:appliedPrior._id,expectedSessionId:"cs_applied"});
  assert.equal(appliedResume.status,"held","a lost bank-continuation response can safely replay only an already-applied addition");
  const ambiguousPrior=put("rental_additions",{start,bookingId:booking._id,status:"refund_pending",lineTotal:4,securityCharge:0});
  assert.equal(await state.customerAppliedOutcome.handler(queryCtx,{token:"owner-token",bookingId:booking._id,additionId:ambiguousPrior._id}),null,"refund-pending is not reported as completed");
  await assert.rejects(actions.useAccountCredit.handler(actionCtx,creditArgs(ambiguousPrior)),/not eligible for account credit/,"ambiguous refund state is never reported as a successful application");
  const retryAccount=put("accounts",{email:"addition-credit-retry@rental-test.invalid"});
  put("sessions",{accountId:retryAccount._id,token:"credit-retry-token",expiresAt:Date.now()+60000});
  const retryBooking=put("bookings",{...paidDiditFixture(start),accountId:retryAccount._id,status:"confirmed"});
  const retryCredit=put("credits",{accountId:retryAccount._id,amount:5,remaining:5,currency:"GBP",kind:"refund",reason:"rental_refund:retry-fixture",status:"active",createdAt:Date.now(),expiresAt:Date.now()+86400000});
  const retryAddition=put("rental_additions",{start,bookingId:retryBooking._id,listingId:listing._id,status:"awaiting_payment",title:listing.title,qty:1,lineTotal:10,securityCharge:0,createdAt:Date.now(),checkoutProtocolVersion:2,sessionId:"cs_credit_original"});
  retryBooking.activeAdditionId=retryAddition._id;
  const retrySelection=await state.selectAccountCredit.handler(queryCtx,{token:"credit-retry-token",bookingId:retryBooking._id,additionId:retryAddition._id,expectedSessionId:"cs_credit_original"});
  assert.equal(retrySelection.cardDuePence,500,"partial credit leaves the unpaid card remainder intact");
  retryAddition.sessionId="cs_test_credit_retry";
  providerSession={id:retryAddition.sessionId,status:"open",payment_status:"unpaid",mode:"payment",currency:"gbp",amount_total:500,metadata:{rentalAdditionId:retryAddition._id,additionBookingId:retryBooking._id,cardDuePence:"500",creditAppliedPence:"500"},url:"https://checkout.stripe.com/c/pay/cs_test_credit_retry"};
  const retryResult=await actions.useAccountCredit.handler(actionCtx,creditArgs(retryAddition,"credit-retry-token",{expectedSessionId:"cs_credit_original"}));
  assert.deepEqual(retryResult,{status:"awaiting_payment",url:providerSession.url},"retrying the same credit choice resumes the exact saved partial-credit checkout");
  assert.equal(retryCredit.remaining,5,"a retry does not spend reserved credit before payment settles");
  assert.equal(writes,0,"stale, snapshot-mismatched, and idempotent replay paths do not issue a second mutation");
  const releasedBooking=put('bookings',{accountId:owner._id,status:'confirmed'});
  const releasedAddition=put('rental_additions',{bookingId:releasedBooking._id,status:'prepared',creditOptIn:true,creditAppliedPence:400,cardDuePence:0,customerAccountId:owner._id});
  const releasedReservation=put('rental_credit_reservations',{accountId:owner._id,bookingId:releasedBooking._id,operationType:'addition',operationId:String(releasedAddition._id),amountPence:400,allocations:[{creditId:wallet._id,amountPence:400,kind:'refund'}],state:'reserved',createdAt:Date.now()});
  releasedAddition.creditReservationId=releasedReservation._id;releasedBooking.activeAdditionId=releasedAddition._id;
  const balanceBefore=wallet.remaining;await state.close.handler(queryCtx,{id:releasedAddition._id,refunded:false});await state.close.handler(queryCtx,{id:releasedAddition._id,refunded:false});
  assert.equal(releasedReservation.state,'released','credit reservation is released, not consumed');assert.equal(wallet.remaining,balanceBefore,'credit release and replay do not debit the wallet');
  assert.equal(releasedAddition.status,'expired','credit-only closure is not a card refund');
  assert.equal((tables.get('admin_notifications')??[]).some(row=>row.eventKey===`addition-paid-recovery:${releasedAddition._id}`),false,'credit release creates no paid-card review alert');
  console.log("PASS rental-addition account-credit ownership, discounted charge allocation, separate security balance, and idempotent reservation; synthetic data only.");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
