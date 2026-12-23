const assert = require("node:assert/strict");
const { db, load, put, setMock, tables, putFreshSharedStock, paidDiditFixture } = require("./lib/rentalTestHarness.cjs");
putFreshSharedStock();
process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
process.env.ADMIN_TOKEN = "recovery-admin";
let sessions = [], hasMore = false, lists = 0, paymentCalls = 0, raceWithdrawal = false, stockConflict = false, actualSettlement = false, withdrawalAfterApply = false, wrongIntentId = false;
let settleOnExpiry = null;
setMock("stripe", { __esModule: true, default: class StripeFixture {
  checkout = { sessions: {
    list: async () => { lists++; return { data: sessions, has_more: hasMore }; },
    retrieve: async id => sessions.find(session => session.id === id),
    expire: async id => {
      const session = sessions.find(session => session.id === id);
      if (settleOnExpiry === id) {
        Object.assign(session, { status: "complete", payment_status: "paid" });
        throw Error("Session is no longer open");
      }
      return Object.assign(session, { status: "expired", payment_status: "unpaid" });
    },
  } };
  paymentIntents = { retrieve: async id => ({ id: wrongIntentId ? "pi_other" : id, status: "succeeded", amount_received: 1500, currency: "gbp", metadata: currentIntentMetadata }) };
} });
setMock("./checkout", { verifiedCheckoutReceipt: async (_stripe, session) => ({ paymentIntentId: session.payment_intent, amountTotalPence: session.amount_total, paymentStatus: session.payment_status }), syncStripeMembership: async () => {} });
const state = load("convex/rentalAdditionState.ts"), actions = load("convex/rentalAdditions.ts");
const notifications = load("convex/adminNotifications.ts"), manager = load("convex/managerNotifications.ts");
const adminAuth = load("convex/adminAuth.ts");
const stateCtx = { db, scheduler: { runAfter: async () => {} } };
let currentIntentMetadata = {};
let scheduledRows = [];
const ctx = {
  runAction: async (ref, args) => {
    assert.equal(ref, "rentalAdditions.reconcileExpiredCheckout");
    return actions.reconcileExpiredCheckout.handler(ctx, args);
  },
  runQuery: async (ref, args) => ref === "rentalAdditionState.open" ? scheduledRows : ref === "rentalAdditionState.customerState" ? state.customerState.handler(stateCtx,args) : ref === "rentalAdditionState.customerAppliedOutcome" ? state.customerAppliedOutcome.handler(stateCtx,args) : state.context.handler(stateCtx, args),
  runMutation: async (ref, args) => {
    if (ref === "adminAuth.assertAdminInternal") return adminAuth.assertAdminInternal.handler(stateCtx, args);
    if (ref === "rentalAdditionState.bindRecoveredSession") return state.bindRecoveredSession.handler(stateCtx, args);
    if (ref === "rentalAdditionState.markSessionRecoveryReview") return state.markSessionRecoveryReview.handler(stateCtx, args);
    if (ref === "rentalAdditionState.markPaidRecoveryReview") return state.markPaidRecoveryReview.handler(stateCtx, args);
    if (ref === "rentalAdditionState.beginWithdrawal") return state.beginWithdrawal.handler(stateCtx, args);
    if (ref === "rentalAdditionState.touch") return;
    if (ref === "rentalAdditionState.markPaid") { paymentCalls++;if(actualSettlement)return state.markPaid.handler(stateCtx,args);const row=await db.get(args.id);Object.assign(row,{status:"paid",paymentIntentId:args.paymentIntentId,cardPaidPence:args.amountPence});if(raceWithdrawal)row.withdrawalRequestedAt=Date.now();return; }
    if (ref === "rentalAdditionState.apply") { if(actualSettlement){const result=await state.apply.handler(stateCtx,args);if(withdrawalAfterApply)(await db.get(args.id)).withdrawalRequestedAt=Date.now();return result;}if(stockConflict)return {closed:true,reason:"inventory_or_exposure_unavailable"};const row = await db.get(args.id); row.status = "applied"; return { applied: true, closed: false }; }
    if (ref === "rentalAdditionState.close") { if(actualSettlement)return state.close.handler(stateCtx,args);const row = await db.get(args.id); row.status = "expired"; row.closedWithoutPayment = true; return; }
    throw Error(`Unexpected mutation ${ref}`);
  },
};
const pickupStart = new Date().setUTCHours(0, 0, 0, 0) + 10 * 86400000;
function fixture(suffix, ageHours = 23.75) {
  const booking = put("bookings", { ...paidDiditFixture(pickupStart), status: "confirmed", depositHoldAmount: 0 });
  const addition = put("rental_additions", { bookingId: booking._id, start: pickupStart, status: "prepared", title: suffix, qty: 1, lineTotal: 20, securityCharge: 0, holdTotal: 0, creditOptIn: true, creditAppliedPence: 500, cardDuePence: 1500, sessionCreationPending: true, createdAt: Date.now() - ageHours * 3600000 });
  booking.activeAdditionId = addition._id;
  const metadata = { rentalAdditionId: addition._id, additionBookingId: booking._id, cardDuePence: "1500", creditAppliedPence: "500" };
  const session = { id: `cs_${suffix}`, mode: "payment", currency: "gbp", amount_total: 1500, status: "complete", payment_status: "paid", payment_intent: `pi_${suffix}`, metadata };
  return { booking, addition, session };
}
(async () => {
  const scheduledExpiry = fixture("scheduled-expiry-unresolved", 2);
  scheduledExpiry.addition.sessionId = scheduledExpiry.session.id;
  Object.assign(scheduledExpiry.session, { status: "expired", payment_status: "unpaid" });
  sessions = [scheduledExpiry.session];
  scheduledRows = [scheduledExpiry.addition];
  const logExpiry = console.error;
  console.error = () => {};
  try { await actions.reconcile.handler(ctx, {}); } finally { console.error = logExpiry; }
  assert.equal(scheduledExpiry.addition.status, "prepared", "scheduled expiry must retain the addition while its intent is unresolved");
  scheduledExpiry.session.payment_intent = null;
  await actions.reconcile.handler(ctx, {});
  assert.equal(scheduledExpiry.addition.status, "expired", "the scheduler can close the exact expired session without a payment intent");
  scheduledRows = [];
  const manualExpiry = fixture("withdrawal-expiry-unresolved", 2);
  manualExpiry.addition.sessionId = manualExpiry.session.id;
  Object.assign(manualExpiry.session, { status: "expired", payment_status: "unpaid" });
  sessions = [manualExpiry.session];
  const withdrawArgs = { token: process.env.ADMIN_TOKEN, id: manualExpiry.addition._id };
  await assert.rejects(actions.withdrawByOwner.handler(ctx, withdrawArgs), /payment outcome is not final/i);
  assert.equal(manualExpiry.addition.status, "withdrawing", "the request remains locked for reconciliation");
  manualExpiry.session.payment_intent = null;
  assert.equal((await actions.withdrawByOwner.handler(ctx, withdrawArgs)).outcome, "closed");
  const expiredReturn=fixture("expired-return");
  expiredReturn.addition.sessionId=expiredReturn.session.id;
  Object.assign(expiredReturn.session,{status:"expired",payment_status:"unpaid",payment_intent:null});
  sessions=[expiredReturn.session];
  const stock=put("reservations",{bookingId:expiredReturn.booking._id,status:"hold",externalRef:`addition:${expiredReturn.addition._id}`});
  const originalStock=put("reservations",{bookingId:expiredReturn.booking._id,status:"confirmed"});
  const creditOwner=put("accounts",{email:"addition-credit@example.invalid"});
  expiredReturn.booking.accountId=creditOwner._id;
  const credit=put("credits",{accountId:creditOwner._id,remaining:5,amount:5,currency:"GBP",kind:"refund",status:"active"});
  const reserved=put("rental_credit_reservations",{accountId:creditOwner._id,bookingId:expiredReturn.booking._id,operationType:"addition",operationId:String(expiredReturn.addition._id),amountPence:500,allocations:[{creditId:credit._id,amountPence:500,kind:"refund"}],state:"reserved"});
  Object.assign(expiredReturn.addition,{creditReservationId:reserved._id,customerAccountId:creditOwner._id});
  actualSettlement=true;
  try {
    const args={id:expiredReturn.addition._id,sessionId:expiredReturn.session.id};
    const paymentReceipt=put("rental_addition_payment_receipts",{additionId:expiredReturn.addition._id,sessionId:expiredReturn.session.id});
    await assert.rejects(actions.reconcileExpiredCheckout.handler(ctx,args),/needs review/);
    assert.equal(reserved.state,"reserved");
    await db.delete(paymentReceipt._id);
    expiredReturn.session.payment_intent="pi_unsettled";
    await assert.rejects(actions.reconcileExpiredCheckout.handler(ctx,args),/not final/);
    assert.equal(reserved.state,"reserved");
    expiredReturn.session.payment_intent=null;
    expiredReturn.session.metadata.creditAppliedPence="0";
    await assert.rejects(actions.reconcileExpiredCheckout.handler(ctx,args),/provider review/);
    expiredReturn.session.metadata.creditAppliedPence="500";
    assert.deepEqual(await actions.reconcileExpiredCheckout.handler(ctx,args),{bookingId:expiredReturn.booking._id});
    assert.equal(expiredReturn.addition.status,"expired");
    assert.equal(reserved.state,"released");
    assert.equal(credit.remaining,5);
    assert.equal(await db.get(stock._id),null);
    assert.equal((await db.get(originalStock._id)).status,"confirmed");
    assert.equal(expiredReturn.booking.status,"confirmed");
    assert.equal(expiredReturn.booking.activeAdditionId,undefined);
    assert.deepEqual(await actions.reconcileExpiredCheckout.handler(ctx,args),{bookingId:expiredReturn.booking._id});
  } finally {actualSettlement=false;}
  const realUnit=put('inventory_units',{name:'Recovery lens',quantityOwned:10});
  const realListing=put('listings',{title:'Recovery lens',active:true,pricing:{daily:30},depositAmount:100,components:[{inventoryUnitId:realUnit._id,qty:1}]});
  const realAccount=put('accounts',{email:'recovery@example.invalid',normalizedEmail:'recovery@example.invalid',emailVerifiedAt:Date.now()-1000});
  put('normalized_account_email_migrations',{key:'accounts-v1',complete:true});
  async function realConflict(suffix, race=false, stale=false){
    const start=pickupStart,end=start+86400000;
    const booking=put('bookings',{...paidDiditFixture(start),guestEmail:realAccount.email,status:'confirmed',subtotal:60,total:110,depositAmount:50,depositHoldAmount:100,protection:'verify',stripePaymentIntentId:'pi_original',stripeCheckoutSessionId:'cs_original',stripeDepositIntentId:'pi_hold',depositHoldExpiresAt:Date.now()+7*86400000,lineItems:[{listingId:realListing._id,title:realListing.title,qty:1,start,end,lineTotal:60}]});
    const addition=await state.prepare.handler(stateCtx,{token:process.env.ADMIN_TOKEN,bookingId:booking._id,requestId:`recovery-real-${suffix}`,listingId:realListing._id,qty:1,reason:'Add lens'});
    addition.sessionId=`cs_real_${suffix}`;addition.holdTotal=0;addition.status='prepared';
    const session={id:addition.sessionId,mode:'payment',currency:'gbp',amount_total:Math.round((addition.lineTotal+addition.securityCharge)*100),status:'complete',payment_status:'paid',payment_intent:`pi_real_${suffix}`,metadata:{rentalAdditionId:addition._id,additionBookingId:booking._id}};
    sessions=[session];realUnit.quantityOwned=0;actualSettlement=true;withdrawalAfterApply=race;
    try {
      if(stale){
        const sync=(tables.get('rmv2_sync_state')??[]).find(row=>row.key==='shared-stock-v1');sync.lastSyncedAt=Date.now()-600000;
        await assert.rejects(actions.finalizePaid.handler(ctx,{id:addition._id,sessionId:session.id}),/stock needs a fresh check/);
        assert.equal(addition.paymentIntentId,session.payment_intent,'verified payment persists before the failed stock check');
        assert.equal(booking.lineItems.length,1);assert.equal(addition.withdrawalRequestedAt,undefined);
        putFreshSharedStock();
      }
      if(race)await assert.rejects(actions.finalizePaid.handler(ctx,{id:addition._id,sessionId:session.id}),/changed while/);
      else {const result=await actions.finalizePaid.handler(ctx,{id:addition._id,sessionId:session.id});assert.equal(result.status,'needs_review');assert.equal(addition.withdrawalRequestedAt,undefined);assert.equal((await actions.finalizePaid.handler(ctx,{id:addition._id,sessionId:session.id})).status,'needs_review');}
      assert.equal(booking.lineItems.length,1);assert.equal(addition.paymentIntentId,session.payment_intent);
      const paymentAlerts=(tables.get('admin_notifications')??[]).filter(row=>row.eventKey===`addition-paid-recovery:${addition._id}`);
      assert.equal(paymentAlerts.length,race?0:1);
      if (stale) {
        const alert=paymentAlerts[0];
        assert.ok(await notifications.currentAdminNotification(stateCtx,alert));
        await db.patch(alert._id,{managerStatus:"queued",managerAttempts:0,managerDueAt:0});
        const claim=await manager.claim.handler(stateCtx,{notificationId:alert._id});
        assert.ok(claim?.generation);
        realUnit.quantityOwned=10;
        const recovered=await actions.finalizePaid.handler(ctx,{id:addition._id,sessionId:session.id});
        assert.ok(['paid','held'].includes(recovered.status),'The existing Stripe payment applies after stock returns');
        assert.equal(addition.status,'applied');
        assert.ok(addition.supplementalInvoice);
        assert.equal(await notifications.currentAdminNotification(stateCtx,alert),null,'The exact applied invoice retires the payment alert');
        assert.equal(await manager.beforeDelivery.handler(stateCtx,{notificationId:alert._id,generation:claim.generation}),null,'Recovery after claim skips obsolete delivery');
        await db.patch(addition._id,{supplementalInvoice:{...addition.supplementalInvoice,cardPaidPence:0}});
        assert.match((await notifications.currentAdminNotification(stateCtx,alert)).title,/receipt needs review/,'A mismatched receipt remains actionable');
      }
    } finally {realUnit.quantityOwned=10;actualSettlement=false;withdrawalAfterApply=false;}
  }
  await realConflict('rerecovery',false,true);await realConflict('replay');await realConflict('withdrawal',true);paymentCalls=0;
  put('sessions',{accountId:realAccount._id,token:'credit-conflict-token',expiresAt:Date.now()+86400000});
  const renterReview = fixture("renter-payment-review");
  Object.assign(renterReview.booking, { accountId: realAccount._id, guestEmail: realAccount.email });
  Object.assign(renterReview.addition, {
    listingId: realListing._id, paymentUrl: "https://checkout.stripe.com/c/pay/cs_test_previous",
  });
  await state.markSessionRecoveryReview.handler(stateCtx, { id: renterReview.addition._id });
  const customerArgs = { token: "credit-conflict-token", bookingId: renterReview.booking._id };
  const staleProjection = fixture("stale-customer-payment-projection", 25);
  Object.assign(staleProjection.booking, { accountId: realAccount._id, guestEmail: realAccount.email });
  Object.assign(staleProjection.addition, {
    status: "awaiting_payment", listingId: realListing._id, sessionId: staleProjection.session.id,
    paymentUrl: "https://checkout.stripe.com/c/pay/cs_test_projection",
  });
  const projectedExpiry = await state.customerState.handler(stateCtx, { ...customerArgs, bookingId: staleProjection.booking._id });
  assert.equal(projectedExpiry.url, null, "an expired cached Stripe URL is not exposed before the scheduler runs");
  assert.equal(projectedExpiry.sessionId, staleProjection.session.id, "recovery retains the session identity");
  const customerReview = await state.customerState.handler(stateCtx, customerArgs);
  assert.equal(customerReview.paymentReviewRequired, true, "Durable Stripe recovery is projected to the renter");
  assert.equal(customerReview.url, null, "The old card payment link is no longer offered");
  assert.equal(customerReview.sessionId, null);
  const expectedReview = { status: "payment_review" };
  const renterActionArgs = { ...customerArgs, additionId: renterReview.addition._id };
  const expiredCustomerLink = fixture("expired-credit-checkout-link", 2);
  Object.assign(expiredCustomerLink.addition, { status: "awaiting_payment", sessionId: expiredCustomerLink.session.id });
  Object.assign(expiredCustomerLink.session, {
    status: "expired", payment_status: "unpaid", url: "https://checkout.stripe.com/c/pay/cs_expired-credit-checkout-link",
  });
  sessions = [expiredCustomerLink.session];
  const expiredCreditContext = { ...ctx, runQuery: async (ref, args) => {
    if (ref === "rentalAdditionState.customerState") return {
      id: expiredCustomerLink.addition._id, status: "awaiting_payment", creditOptIn: true, cardDuePence: 1500,
      amount: 20, rentalCharge: 20, securityCharge: 0,
    };
    if (ref === "rentalAdditionState.context") return { ...await ctx.runQuery(ref, args), pickupReady: true, enquiryReady: true };
    return ctx.runQuery(ref, args);
  } };
  await assert.rejects(actions.useAccountCredit.handler(expiredCreditContext, {
    token: customerArgs.token, bookingId: expiredCustomerLink.booking._id, additionId: expiredCustomerLink.addition._id,
    expectedAmount: 20, expectedRentalCharge: 20, expectedSecurityCharge: 0,
  }), /secure payment link is unavailable/i);
  const resumeExpiredContext = { ...expiredCreditContext, runQuery: async (ref, args) => ref === "rentalAdditionState.customerState"
    ? { id: expiredCustomerLink.addition._id, sessionId: expiredCustomerLink.session.id, draftReplacement: false }
    : expiredCreditContext.runQuery(ref, args) };
  const resumeExpiredArgs = { token: customerArgs.token, bookingId: expiredCustomerLink.booking._id, additionId: expiredCustomerLink.addition._id, expectedSessionId: expiredCustomerLink.session.id };
  assert.deepEqual(await actions.resumeByCustomer.handler(resumeExpiredContext, resumeExpiredArgs), { status: "payment_review" });
  assert.equal(expiredCustomerLink.addition.status, "awaiting_payment");
  expiredCustomerLink.session.payment_intent = null;
  assert.deepEqual(await actions.resumeByCustomer.handler(resumeExpiredContext, resumeExpiredArgs), { status: "expired" });
  assert.equal(expiredCustomerLink.addition.status, "expired");
  const switchedLink = fixture("addition-link-switched", 2);
  switchedLink.session.id = "cs_test_addition_link_switched";
  Object.assign(switchedLink.addition, { status: "awaiting_payment", sessionId: switchedLink.session.id });
  Object.assign(switchedLink.session, { status: "open", payment_status: "unpaid", url: `https://checkout.stripe.com/c/pay/${switchedLink.session.id}` });
  sessions = [switchedLink.session];
  let contextReads = 0;
  let switchSessionDuringRead = true;
  const switchedContext = { ...ctx, runQuery: async (ref, args) => {
    if (ref === "rentalAdditionState.customerState") return {
      id: switchedLink.addition._id, status: "awaiting_payment", creditOptIn: true, cardDuePence: 1500,
      amount: 20, rentalCharge: 20, securityCharge: 0,
    };
    if (ref === "rentalAdditionState.context") {
      const state = await ctx.runQuery(ref, args);
      return { ...state, pickupReady: true, enquiryReady: true, addition: { ...state.addition, sessionId: ++contextReads > 1 && switchSessionDuringRead ? "new_checkout" : switchedLink.session.id } };
    }
    return ctx.runQuery(ref, args);
  } };
  const switchedArgs = {
    token: customerArgs.token, bookingId: switchedLink.booking._id, additionId: switchedLink.addition._id,
    expectedAmount: 20, expectedRentalCharge: 20, expectedSecurityCharge: 0,
  };
  await assert.rejects(actions.useAccountCredit.handler(switchedContext, switchedArgs), /payment session changed/i);
  switchSessionDuringRead = false;
  await db.patch(switchedLink.addition._id, { createdAt: Date.now() - 25 * 3600000 });
  await assert.rejects(actions.useAccountCredit.handler(switchedContext, switchedArgs), /payment link has expired/i);
  assert.deepEqual(await actions.resumeByCustomer.handler(ctx, { ...renterActionArgs, expectedSessionId: "cs_test_previous" }), expectedReview);
  assert.deepEqual(await actions.useAccountCredit.handler(ctx, { ...renterActionArgs, expectedAmount: 20, expectedRentalCharge: 20, expectedSecurityCharge: 0 }), expectedReview);
  assert.deepEqual(await actions.acceptEquipmentSecurity.handler(ctx, { ...renterActionArgs, expectedDeposit: 0, expectedLimit: 50, expectedTerms: "fixture", confirmed: true }), expectedReview);
  assert.equal(renterReview.booking.activeAdditionId, renterReview.addition._id, "The original rental remains linked for team reconciliation");
  const creditWallet=put('credits',{accountId:realAccount._id,amount:20,remaining:20,currency:'GBP',kind:'refund',reason:'rental_refund:recovery',status:'active',createdAt:Date.now(),expiresAt:Date.now()+86400000});
  const creditStart=pickupStart,creditBooking=put('bookings',{...paidDiditFixture(creditStart),accountId:realAccount._id,guestEmail:realAccount.email,status:'confirmed',subtotal:60,total:60,depositAmount:0,depositHoldAmount:0,securityPolicyVersion:load('shared/rentalSecurity.ts').SETUP_INTENT_SECURITY_POLICY_VERSION,idVerifyStatus:'verified',verificationProvider:'didit',idVerificationSource:'didit',idVerifiedAt:Date.now(),verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[{listingId:realListing._id,title:realListing.title,qty:1,start:creditStart,end:creditStart+86400000,lineTotal:60}]});
  const creditAddition=put('rental_additions',{bookingId:creditBooking._id,listingId:realListing._id,status:'awaiting_payment',title:realListing.title,qty:1,start:creditStart,end:creditStart+86400000,lineTotal:20,securityCharge:0,holdTotal:0,creditOptIn:true,creditAppliedPence:2000,cardDuePence:0,customerAccountId:realAccount._id,createdAt:Date.now()});
  const creditReservation=put('rental_credit_reservations',{accountId:realAccount._id,bookingId:creditBooking._id,operationType:'addition',operationId:String(creditAddition._id),amountPence:2000,allocations:[{creditId:creditWallet._id,amountPence:2000,kind:'refund'}],state:'reserved',createdAt:Date.now()});
  creditAddition.creditReservationId=creditReservation._id;creditBooking.activeAdditionId=creditAddition._id;
  const creditArgs={token:'credit-conflict-token',bookingId:creditBooking._id,additionId:creditAddition._id,expectedAmount:20,expectedRentalCharge:20,expectedSecurityCharge:0};
  realUnit.quantityOwned=0;actualSettlement=true;
  try {await assert.rejects(actions.useAccountCredit.handler(ctx,creditArgs),/credit was released/i);await assert.rejects(actions.useAccountCredit.handler(ctx,creditArgs),/not eligible/i);assert.equal(creditReservation.state,'released');assert.equal(creditWallet.remaining,20);assert.equal(creditAddition.status,'expired');assert.equal(creditBooking.lineItems.length,1);assert.equal((tables.get('admin_notifications')??[]).some(row=>row.eventKey===`addition-paid-recovery:${creditAddition._id}`),false);} finally {realUnit.quantityOwned=10;actualSettlement=false;}
  const creditVerificationRequired = put("rental_additions", {
    ...creditAddition, _id: "rental_additions-credit-verification", status: "awaiting_payment",
    checkoutProtocolVersion: 2, withdrawalRequestedAt: undefined, createdAt: Date.now(),
  });
  const pendingVerificationReservation = put("rental_credit_reservations", {
    ...creditReservation, _id: "rental_credit_reservations-credit-verification",
    operationId: creditVerificationRequired._id, state: "reserved",
  });
  creditVerificationRequired.creditReservationId = pendingVerificationReservation._id;
  creditBooking.activeAdditionId = creditVerificationRequired._id;
  creditBooking.diditProviderPendingRevision = 1;
  await assert.rejects(actions.useAccountCredit.handler(ctx, { ...creditArgs, additionId: creditVerificationRequired._id }), /credit remains reserved, not spent/i);
  assert.equal(pendingVerificationReservation.state, "reserved");
  assert.equal(creditWallet.remaining, 20);
  creditVerificationRequired.createdAt = Date.now() - 25 * 3600000;
  scheduledRows = [creditVerificationRequired];
  actualSettlement = true;
  try { await actions.reconcile.handler(ctx, {}); } finally { actualSettlement = false; }
  assert.equal(pendingVerificationReservation.state, "released");
  assert.equal(creditVerificationRequired.status, "expired");
  assert.equal(creditBooking.lineItems.length, 1);
  assert.equal(creditWallet.remaining, 20);
  scheduledRows = [];
  const conflict=fixture("recent-stock-conflict",1);conflict.addition.sessionId=conflict.session.id;sessions=[conflict.session];
  currentIntentMetadata={...conflict.session.metadata,bookingId:conflict.booking._id};stockConflict=true;
  const conflictResult=await actions.finalizePaid.handler(ctx,{id:conflict.addition._id,sessionId:conflict.session.id});stockConflict=false;
  assert.equal(conflictResult.status,"needs_review");assert.equal(conflict.addition.recoveryNeedsReview,true);
  assert.equal(conflict.addition.withdrawalRequestedAt,undefined,'stock conflict must not start withdrawal or refund');
  assert.equal((tables.get("admin_notifications")??[]).filter(row=>row.eventKey===`addition-paid-recovery:${conflict.addition._id}`).length,1);
  paymentCalls=0;
  const wrongIntent = fixture("wrong-intent"); wrongIntent.addition.sessionId=wrongIntent.session.id;sessions=[wrongIntent.session];
  currentIntentMetadata={...wrongIntent.session.metadata,bookingId:wrongIntent.booking._id};wrongIntentId=true;
  await assert.rejects(actions.finalizePaid.handler(ctx,{id:wrongIntent.addition._id,sessionId:wrongIntent.session.id}),/Stripe payment does not match/);
  wrongIntentId=false;assert.equal(wrongIntent.addition.paymentIntentId,undefined);assert.equal(wrongIntent.addition.status,"prepared");assert.equal(paymentCalls,0);
  const held = fixture("paid-overdue", 25);
  Object.assign(held.addition, { status: "paid", sessionId: held.session.id, paymentIntentId: held.session.payment_intent, cardPaidPence: 1500 });
  sessions = [held.session]; scheduledRows = [held.addition];currentIntentMetadata={...held.session.metadata,bookingId:held.booking._id};
  await actions.reconcile.handler(ctx, {});
  assert.equal(held.addition.status, "paid", "the scheduled expiry never withdraws an already-recorded payment");
  assert.equal(held.addition.recoveryNeedsReview, true, "the unresolved payment is flagged for team review");
  assert.equal((tables.get("admin_notifications") ?? []).filter(row => row.eventKey === `addition-paid-recovery:${held.addition._id}`).length, 1, "a visible admin notification is created");
  assert.equal(held.addition.withdrawalRequestedAt, undefined);
  const heldSecurity = fixture("paid-held-review",25);Object.assign(heldSecurity.addition,{status:"held",paymentIntentId:heldSecurity.session.payment_intent,cardPaidPence:1500});
  assert.equal(await state.markPaidRecoveryReview.handler(stateCtx,{id:heldSecurity.addition._id}),true,"a concurrent held state still surfaces its paid recovery alert");
  assert.equal(heldSecurity.addition.recoveryNeedsReview,true);
  await actions.reconcile.handler(ctx, {});
  assert.equal(held.addition.status, "paid", "repeated scheduled runs remain safe");
  assert.equal((tables.get("admin_notifications") ?? []).filter(row => row.eventKey === `addition-paid-recovery:${held.addition._id}`).length, 1, "review alerts do not duplicate on replay");
  scheduledRows = [];
  const lateReceipt = fixture("late-receipt", 25);
  lateReceipt.addition.sessionId = lateReceipt.session.id;
  sessions = [lateReceipt.session];
  currentIntentMetadata = { ...lateReceipt.session.metadata, bookingId: lateReceipt.booking._id };
  const heldResult = await actions.finalizePaid.handler(ctx, { id: lateReceipt.addition._id, sessionId: lateReceipt.session.id });
  assert.equal(heldResult.status, "needs_review");
  assert.equal(lateReceipt.addition.paymentIntentId, lateReceipt.session.payment_intent, "provider-verified payment is persisted before expiry handling");
  assert.equal(lateReceipt.addition.recoveryNeedsReview, true);
  assert.equal(lateReceipt.addition.withdrawalRequestedAt, undefined);
  const closedLateReceipt = fixture("closed-late-receipt", 25);
  closedLateReceipt.booking.status = "returned";
  closedLateReceipt.addition.sessionId = closedLateReceipt.session.id;
  sessions = [closedLateReceipt.session];
  currentIntentMetadata = { ...closedLateReceipt.session.metadata, bookingId: closedLateReceipt.booking._id };
  assert.equal((await actions.finalizePaid.handler(ctx, { id: closedLateReceipt.addition._id, sessionId: closedLateReceipt.session.id })).status, "needs_review");
  assert.equal(closedLateReceipt.addition.paymentIntentId, closedLateReceipt.session.payment_intent);
  assert.equal(closedLateReceipt.addition.withdrawalRequestedAt, undefined, "Late paid review still takes priority over automated withdrawal for a closed rental");
  paymentCalls = 0;
  const cronReceipt = fixture("cron-late-receipt", 25);
  cronReceipt.addition.sessionId = cronReceipt.session.id;
  sessions = [cronReceipt.session];scheduledRows = [cronReceipt.addition];
  currentIntentMetadata = { ...cronReceipt.session.metadata, bookingId: cronReceipt.booking._id };
  await actions.reconcile.handler(ctx, {});
  assert.equal(cronReceipt.addition.paymentIntentId, cronReceipt.session.payment_intent, "cron checks the provider and records paid money before any expiry action");
  assert.equal(cronReceipt.addition.recoveryNeedsReview, true);
  assert.equal(cronReceipt.addition.withdrawalRequestedAt, undefined);
  scheduledRows = [];paymentCalls = 0;
  const raced = fixture("withdrawal-race", 25);raced.addition.sessionId=raced.session.id;sessions=[raced.session];
  currentIntentMetadata={...raced.session.metadata,bookingId:raced.booking._id};raceWithdrawal=true;
  await assert.rejects(actions.finalizePaid.handler(ctx,{id:raced.addition._id,sessionId:raced.session.id}),/changed while/);
  raceWithdrawal=false;assert.equal(raced.addition.paymentIntentId,raced.session.payment_intent);
  assert.equal((tables.get("admin_notifications")??[]).filter(row=>row.eventKey===`addition-paid-recovery:${raced.addition._id}`).length,0,"an explicit withdrawal is not falsely reported as paid recovery");
  paymentCalls=0;
  const missing = fixture("missing");
  await assert.rejects(actions.recoverPayment.handler(ctx, { token: "renter", id: missing.addition._id }), /unauthorized/i); assert.equal(lists, 0);
  const complimentary = fixture("complimentary"); complimentary.addition.status = "applied"; complimentary.addition.lineTotal = 0; complimentary.addition.cardDuePence = 0;
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: complimentary.addition._id })).status, "paid", "An already-applied complimentary item shares the paid recovery outcome");
  assert.equal(lists, 0); assert.equal(paymentCalls, 0, "Recovery replay must not imply or initiate a card payment");
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: missing.addition._id })).status, "needs_review");
  assert.equal(missing.addition.sessionId, undefined);
  sessions = [fixture("other").session]; hasMore = true;
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: missing.addition._id })).status, "needs_review"); hasMore = false;
  const ambiguousExpiry = fixture("ambiguous-expiry", 25);
  Object.assign(ambiguousExpiry.session, { status: "open", payment_status: "unpaid", url: "https://checkout.stripe.com/c/pay/cs_test_ambiguous_expiry", id: "cs_test_ambiguous_expiry" });
  sessions = [ambiguousExpiry.session];
  const ambiguousCredit = put("rental_credit_reservations", { accountId: "account", bookingId: ambiguousExpiry.booking._id, operationType: "addition", operationId: String(ambiguousExpiry.addition._id), amountPence: 500, allocations: [{ creditId: credit._id, amountPence: 500, kind: "refund" }], state: "reserved" });
  Object.assign(ambiguousExpiry.addition, { creditReservationId: ambiguousCredit._id, customerAccountId: "account" });
  actualSettlement = true;
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: ambiguousExpiry.addition._id })).status, "needs_review");
  assert.equal(ambiguousCredit.state, "reserved", "Expired Checkout with a non-cancelled PaymentIntent must retain credit");
  actualSettlement = false;

  const expiryRace = fixture("expiry-race", 25);
  Object.assign(expiryRace.session, { status: "open", payment_status: "unpaid", url: "https://checkout.stripe.com/c/pay/cs_test_expiry_race", id: "cs_test_expiry_race" });
  sessions = [expiryRace.session];
  currentIntentMetadata = { ...expiryRace.session.metadata, bookingId: expiryRace.booking._id };
  settleOnExpiry = expiryRace.session.id;
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: expiryRace.addition._id })).status, "needs_review");
  settleOnExpiry = null;
  assert.equal(expiryRace.addition.paymentIntentId, expiryRace.session.payment_intent, "Paid race uses receipt reconciliation");
  assert.equal(expiryRace.addition.withdrawalRequestedAt, undefined);
  paymentCalls = 0;
  const expired = fixture("expired", 25); expired.session.status = "expired"; expired.session.payment_status = "unpaid"; expired.session.payment_intent = null; sessions = [expired.session];
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: expired.addition._id })).status, "closed"); assert(expired.addition.closedWithoutPayment);
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: expired.addition._id })).status, "closed");
  const paid = fixture("paid"); sessions = [paid.session, { ...paid.session, id: "cs_duplicate" }];
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: paid.addition._id })).status, "needs_review"); assert.equal(paymentCalls, 0);
  sessions = [{ ...paid.session, metadata: { ...paid.session.metadata, additionBookingId: "other" } }];
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: paid.addition._id })).status, "needs_review");
  const processing = fixture("processing"); processing.session.payment_status = "unpaid"; sessions = [processing.session];
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: processing.addition._id })).status, "processing"); assert.equal(processing.addition.status, "awaiting_payment"); assert.equal(paymentCalls, 0);
  const switched = fixture("credit-switch");
  switched.addition.previousPaymentSessionId="cs_original";
  switched.session.status="open";switched.session.payment_status="unpaid";switched.session.metadata.fundingAttempt="credit-500";
  switched.session.id = "cs_test_credit_switch";
  switched.session.url = "https://checkout.stripe.com/c/pay/cs_test_credit_switch";
  const original={...switched.session,id:"cs_original",amount_total:2000,status:"expired",payment_status:"unpaid",payment_intent:null,metadata:{...switched.session.metadata,cardDuePence:"2000",creditAppliedPence:"0",fundingAttempt:"card"}};
  sessions=[original,switched.session];
  for(const bad of [{...original,status:"open"},{...original,payment_status:"paid"},{...original,amount_total:1999},{...original,payment_intent:"pi_original_succeeded"},{...original,metadata:{...original.metadata,additionBookingId:"other"}}]){
    sessions=[bad,switched.session];assert.equal((await actions.recoverPayment.handler(ctx,{token:process.env.ADMIN_TOKEN,id:switched.addition._id})).status,"needs_review");assert.equal(switched.addition.sessionId,undefined);
  }
  sessions=[original,{...switched.session,metadata:{...switched.session.metadata,fundingAttempt:"credit-999"}}];
  assert.equal((await actions.recoverPayment.handler(ctx,{token:process.env.ADMIN_TOKEN,id:switched.addition._id})).status,"needs_review","A different funding attempt cannot be rebound");
  sessions=[original,switched.session,{...switched.session,id:"cs_duplicate_credit"}];
  assert.equal((await actions.recoverPayment.handler(ctx,{token:process.env.ADMIN_TOKEN,id:switched.addition._id})).status,"needs_review","Multiple candidate replacement sessions remain ambiguous");
  sessions=[original,switched.session];hasMore=true;
  assert.equal((await actions.recoverPayment.handler(ctx,{token:process.env.ADMIN_TOKEN,id:switched.addition._id})).status,"needs_review","Truncated Stripe history cannot prove uniqueness");hasMore=false;
  assert.equal((await actions.recoverPayment.handler(ctx,{token:process.env.ADMIN_TOKEN,id:switched.addition._id})).status,"processing");
  assert.equal(switched.addition.sessionId,switched.session.id,"Only the exact credit-funded replacement is rebound");
  assert.equal((await actions.recoverPayment.handler(ctx,{token:process.env.ADMIN_TOKEN,id:switched.addition._id})).status,"processing","Replaying the same bound session is harmless");
  sessions = [paid.session]; currentIntentMetadata = { rentalAdditionId: paid.addition._id, bookingId: paid.booking._id, cardDuePence: "1500", creditAppliedPence: "500" };
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: paid.addition._id })).status, "paid"); assert.equal(paymentCalls, 1);
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: paid.addition._id })).status, "paid"); assert.equal(paymentCalls, 1);
  const latePaid = fixture("late-paid", 25); sessions = [latePaid.session];
  currentIntentMetadata = { ...latePaid.session.metadata, bookingId: latePaid.booking._id };
  assert.equal((await actions.recoverPayment.handler(ctx, { token: process.env.ADMIN_TOKEN, id: latePaid.addition._id })).status, "needs_review");
  assert.equal(latePaid.addition.paymentIntentId, latePaid.session.payment_intent, "unbound late payments are recorded before review");
  assert.equal(latePaid.addition.recoveryNeedsReview, true);assert.equal(latePaid.addition.withdrawalRequestedAt, undefined);
  assert.equal(paymentCalls, 2, "late paid sessions preserve provider payment evidence");
  const batch = [fixture("batch1", 25), fixture("batch2", 25), fixture("batch3", 25)]; scheduledRows = batch.map(row => row.addition); sessions = [];
  const before = lists; await actions.reconcile.handler(ctx, {}); assert.equal(lists - before, 2); assert.equal(batch.filter(row => row.addition.recoveryNeedsReview).length, 2);
  for (const row of batch.slice(0, 2)) {
    const alertKey = `addition-session-recovery:${row.addition._id}`;
    assert.equal((tables.get("admin_notifications") ?? []).filter(alert => alert.eventKey === alertKey).length, 1, "ambiguous payment recovery alerts the team");
    await state.markSessionRecoveryReview.handler(stateCtx, { id: row.addition._id });
    assert.equal((tables.get("admin_notifications") ?? []).filter(alert => alert.eventKey === alertKey).length, 1, "replaying review does not duplicate alerts");
  }
  assert.equal((tables.get("admin_notifications") ?? []).some(alert => alert.eventKey === `addition-session-recovery:${batch[2].addition._id}`), false, "unprocessed sessions do not alert prematurely");
  const scheduledPaid = fixture("scheduled-paid"); scheduledRows = [scheduledPaid.addition]; sessions = [scheduledPaid.session];
  currentIntentMetadata = { rentalAdditionId: scheduledPaid.addition._id, bookingId: scheduledPaid.booking._id, cardDuePence: "1500", creditAppliedPence: "500" };
  await actions.reconcile.handler(ctx, {}); assert.equal(scheduledPaid.addition.status, "applied", "scheduled recovery uses the same attested paid path"); assert.equal(paymentCalls, 3);
  console.log("PASS addition recovery: auth, ambiguous evidence, bounded scheduling, unpaid closure, paid settlement and replay; synthetic data only.");
})().catch(error => { console.error(error); process.exitCode = 1; });
