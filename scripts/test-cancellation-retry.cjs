const assert = require("node:assert/strict");
const { load, db, put, setMock } = require("./lib/rentalTestHarness.cjs");
const receipts = new Map();
let created = 0,
  refundListCalls = 0;
class Stripe {
  constructor() {
    this.checkout = {sessions:{retrieve:async id=>({id,status:"open",payment_status:"unpaid"}),expire:async id=>({id,status:"expired",payment_status:"unpaid"})}};
    this.paymentIntents = {
      retrieve: async (id) => ({ id, status:"succeeded", currency:"gbp", amount_received: id === "pi_didit_declined" ? 10000 : 12000, ...(id === "pi_wrong_owner" ? {metadata:{bookingId:"another-rental"}} : {}) }),
    };
    this.refunds = {
      retrieve: async id => [...receipts.values()].find(r => r.id === id),
      list: (args) => ({
        async *[Symbol.asyncIterator]() {
          refundListCalls++;
          for (const r of receipts.values()) if (r.payment_intent === args.payment_intent) yield r;
        },
      }),
      create: async (args, { idempotencyKey }) => {
        if (receipts.has(idempotencyKey)) {
          const prior = receipts.get(idempotencyKey);
          assert.equal(
            prior.amount,
            args.amount,
            "retry uses original frozen amount",
          );
          return prior;
        }
        created++;
        const r = {
          id: `re_fixture_${created}`,
          status: "succeeded",
          amount: args.amount,
          payment_intent: args.payment_intent,
          currency: "gbp", metadata: args.metadata ?? {},
        };
        receipts.set(idempotencyKey, r);
        return r;
      },
    };
  }
}
setMock("stripe", { default: Stripe });
process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
process.env.ADMIN_TOKEN = "fixture-owner";
const recovery = load("convex/cancellationRecovery.ts");
const bookings = load("convex/bookings.ts"),
  checkout = load("convex/checkout.ts");
const creditOffers = load("convex/rentalCreditOffers.ts");
const { creditOfferFingerprint } = load("convex/lib/rentalCreditPolicy.ts");
const { bookingRentalRevenueBreakdown } = load("convex/lib/rentalRevenue.ts");
const account=put("accounts", { email: "cancellation@rental-test.invalid", normalizedEmail: "cancellation@rental-test.invalid", emailVerifiedAt: Date.now()-1000 });
put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
put("sessions",{token:"request-renter",accountId:account._id,expiresAt:Date.now()+600000});
const b = put("bookings", {
  status: "pending_verification",
  siteOnly: true,
  verificationProvider: "didit",
  idVerifyStatus: "requires_input",
  checkoutPaidAt: Date.now(),
  checkoutPaymentStatus: "paid",
  agreementDocs: [{ kind: "cancellation", version: "2026-11-v25" }],
  pickupTime: "10:00",
  guestEmail: "cancellation@rental-test.invalid",
  paidConfirmedAt: Date.now(),
  verificationProvider: "didit",
  idVerifyStatus: "verified",
  idVerificationSource: "didit",
  idVerifiedAt: Date.now(),
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  stripePaymentIntentId: "pi_fixture",
  total: 120,
  depositAmount: 20,
  currency: "GBP",
  lineItems: [
    {
      listingId: "fixture-listing",
      title: "Camera",
      qty: 1,
      lineTotal: 100,
      start: Date.UTC(2030, 10, 1),
      end: Date.UTC(2030, 10, 2),
    },
  ],
});
const pendingReservation = put("reservations", {
  bookingId: b._id, listingId: "fixture-listing", source: "site", status: "hold",
  qty: 1, start: Date.UTC(2030, 10, 1), end: Date.UTC(2030, 10, 2),
});
const requests = load("convex/rentalRequests.ts");
const accounts = load("convex/accounts.ts");
let failFinalize = true;
let beforeCancellationFreeze;
const ctx = {
  db,
  scheduler: { runAfter: async () => {} },
  runQuery: async (ref, args) => {
    if (ref === "rentalCreditOffers.byId") return creditOffers.byId.handler(ctx, args);
    if (ref === "bookings.getForCancel")
      return bookings.getForCancel.handler(ctx, args);
    if (ref === "rentalRequests.blockingActionsInternal")
      return requests.blockingActionsInternal.handler(ctx, args);
    if (ref.startsWith("accounts.")) return accounts[ref.split(".")[1]].handler(ctx, args);
    throw Error(ref);
  },
  runMutation: async (ref, args) => {
    if (ref === "bookings.prepareCancellation" && beforeCancellationFreeze) {
      const inject=beforeCancellationFreeze;beforeCancellationFreeze=undefined;await inject();
    }
    if(ref.startsWith("cancellationRecovery.")) return recovery[ref.split(".")[1]].handler(ctx,args);
    if (ref === "adminAuth.assertAdminInternal")
      return load("convex/adminAuth.ts").assertAdminInternal.handler(ctx, args);
    if (ref === "bookings._finalizeCancellation" && failFinalize) {
      failFinalize = false;
      throw Error("Simulated database outage after Stripe success");
    }
    if (ref.startsWith("bookings."))
      return bookings[ref.split(".")[1]].handler(ctx, args);
    throw Error(ref);
  },
};
(async () => {
  const cancellationBoundaryClock=Date.now;
  try {
    const start=Date.UTC(2030,10,10), pickup=Date.UTC(2030,10,10,10);
    for (const [version,now,kind] of [
      ['2026-11-v34',Date.UTC(2030,10,3,10),'full_refund'],
      ['2026-11-v34',pickup-48*3600000-1,'store_credit'],
      ['2026-11-v34',pickup-48*3600000,'no_refund'],
      ['2026-11-v33',pickup-48*3600000,'store_credit'],
    ]) {
      Date.now=()=>now;
      const scheduled=put('bookings',{status:'confirmed',guestEmail:account.email,accountId:account._id,agreementDocs:[{kind:'cancellation',version}],pickupTime:'10:00',currency:'GBP',total:100,depositAmount:0,lineItems:[{listingId:'fixture-listing',title:'Camera',qty:1,lineTotal:100,start,end:start+86400000}]});
      const decision=await bookings.prepareCancellation.handler(ctx,{bookingId:scheduled._id,expectedAccountId:account._id});
      assert.equal(decision.kind,kind,`${version}: authoritative cancellation preserves the exact accepted window`);
      assert.deepEqual(await bookings.prepareCancellation.handler(ctx,{bookingId:scheduled._id,expectedAccountId:account._id}),decision,`${version}: replay preserves the original decision`);
    }
  } finally { Date.now=cancellationBoundaryClock; }
  const signedTerms = b.agreementDocs;
  b.agreementDocs = [{kind:"cancellation",version:"2026-12-v99"}];
  await assert.rejects(requests.submit.handler(ctx,{token:"request-renter",bookingId:b._id,requestId:"unknown-terms-cancel-01",kind:"cancel",detail:"Please cancel this booking."}),/terms are unavailable or conflicting/);
  const originalStatus = b.status;
  b.status = "confirmed";
  await assert.rejects(bookings.prepareCancellation.handler(ctx,{bookingId:b._id,expectedAccountId:account._id}),/terms are unavailable or conflicting/,"The authoritative settlement boundary must reject unknown terms");
  b.status = originalStatus;
  b.agreementDocs = signedTerms;
  assert.equal(created,0,"Unknown terms never reach Stripe");
  const pickupTime = b.pickupTime;
  b.pickupTime = undefined;
  await assert.rejects(requests.submit.handler(ctx,{token:"request-renter",bookingId:b._id,requestId:"missing-pickup-time-01",kind:"cancel",detail:"Please cancel this booking.",cancellationChoice:"refund"}),/scheduled pickup time/,
    "A current-policy cancellation cannot assume a missing pickup time");
  assert.equal(created,0,"Missing pickup time never triggers a refund");
  b.pickupTime = pickupTime;
  await requests.submit.handler(ctx,{token:"request-renter",bookingId:b._id,requestId:"retry-linked-cancellation-01",kind:"cancel",detail:"Please cancel and refund the booking under its agreed terms.",cancellationChoice:"refund",displayedCancellationKind:"full_refund",displayedCancellationVersion:"2026-11-v25"});
  const linked=await db.query("rental_change_requests").withIndex("by_booking",q=>q.eq("bookingId",b._id)).first();
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:b._id,reason:"Unapproved cancellation attempt"}),/renter request is still awaiting/,
    "A paid pending-verification booking cannot settle until its renter request is approved");
  await assert.rejects(bookings.prepareCancellation.handler(ctx,{bookingId:b._id,expectedAccountId:account._id}),/Only an unstarted rental/,
    "The internal cancellation mutation cannot bypass the matching approved request");
  assert.equal(created,0,"An unapproved cancellation request never reaches Stripe");
  assert.equal(b.status,"pending_verification");
  await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:b._id,id:linked._id,decision:"approved",note:"We agree to arrange the cancellation under the accepted terms."});
  const args = { changeRequestId:linked._id,
    token: process.env.ADMIN_TOKEN,
    bookingId: b._id,
    reason: "Owner cancellation request",
  };
  const approvedCancellationArgs = { ...args, customerChoice: "refund" };
  b.activeDeliveryQuoteId='delivery-payment-in-progress';
  await assert.rejects(bookings.prepareCancellation.handler(ctx,{bookingId:b._id,expectedAccountId:account._id,changeRequestId:linked._id,customerChoice:'refund'}),/delivery payment before cancellation/i,'The settlement boundary rejects an active delivery payment');
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,approvedCancellationArgs),/delivery|rental change/i,'The admin action cannot bypass the delivery-payment fence');
  assert.equal(created,0);assert.equal(b.cancellationDecision,undefined);assert.equal(pendingReservation.status,'hold');
  delete b.activeDeliveryQuoteId;
  await assert.rejects(
    checkout.cancelByAdmin.handler(ctx, approvedCancellationArgs),
    /database outage/,
  );
  assert.equal(created, 1);assert.equal(linked.execution.status,"processing","Lost database finalisation cannot complete the request");
  assert.equal(b.status, "pending_verification", "A paid booking stays pending until the approved cancellation settlement succeeds");
  assert.equal(pendingReservation.status, "hold", "Stock stays reserved if the provider refund succeeded but finalisation has not completed");
  assert.equal(b.cancellationDecision.quote.refundAmount, 120);
  b.activeDeliveryQuoteId='delivery-payment-in-progress';
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,approvedCancellationArgs),/delivery|rental change/i,'A frozen cancellation replay also waits for a conflicting delivery payment');
  assert.equal(created,1);assert.equal(b.status,'pending_verification');assert.equal(pendingReservation.status,'hold');
  delete b.activeDeliveryQuoteId;
  await checkout.cancelByAdmin.handler(ctx, approvedCancellationArgs);
  assert.equal(created, 1, "one provider refund across retry");
  assert.equal(
    refundListCalls,
    2,
    "retry does not reprice against already refunded balance",
  );
  assert.equal(b.status, "cancelled");
  assert.equal(await db.get(pendingReservation._id), null, "Finalized cancellation deletes the pending-verification stock hold");
  assert.equal(b.refundAmount, 120);assert.equal(linked.execution.status,"applied");
  const member = put("accounts", {email:"credit-only@rental-test.invalid"});
  const originalCredit=put('credits',{accountId:member._id,kind:'earned',currency:'GBP',amount:53,remaining:0,status:'used',createdAt:Date.now()-1000,expiresAt:Date.now()+86400000});
  const checkoutCreditAllocation=[{creditId:originalCredit._id,kind:'earned',amount:53}];
  const creditOnly = put("bookings", {status:"confirmed", guestEmail:member.email,
    accountId:member._id, currency:"GBP", total:0, creditApplied:53, creditAllocations:checkoutCreditAllocation, depositAmount:0,
    lineItems:[{listingId:"fixture-listing",title:"Camera",qty:1,lineTotal:53,
      start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2)}]});
  const restored=await checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:creditOnly._id});
  assert.equal(restored.refundAmount,0);
  assert.equal(restored.creditAmount,53,"setup-only booking restores tender despite having no payment intent");
  assert.equal(created,1,"credit-only cancellation does not create a cash refund");
  assert.equal(creditOnly.status,"cancelled");
  const restoredCredits=await db.query("credits").collect();
  assert.equal(restoredCredits.filter(c=>c.bookingId===creditOnly._id).length,1);
  await bookings._finalizeCancellation.handler(ctx,{bookingId:creditOnly._id,accountId:member._id,
    mode:"refund",refundAmount:0,creditAmount:53,currency:"GBP"});
  assert.equal((await db.query("credits").collect()).filter(c=>c.bookingId===creditOnly._id).length,1);
  const operationOnly = put('bookings', { status:'confirmed', guestEmail:member.email, accountId:member._id, currency:'GBP', total:0, creditApplied:0, depositAmount:0,
    lineItems:[{listingId:'fixture-listing',title:'Camera',qty:1,lineTotal:25,start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2)}] });
  const sourceCredit = put('credits', { accountId:member._id, kind:'refund', amount:25, remaining:0, status:'used', currency:'GBP', createdAt:Date.now()-1000, expiresAt:Date.now()+86400000 });
  const creditExtension = put('booking_change_requests', { bookingId:operationOnly._id, accountId:member._id, type:'extend', status:'applied', useAccountCredit:true, creditAppliedPence:2500, priceDelta:25 });
  const creditReservation = put('rental_credit_reservations', { accountId:member._id, bookingId:operationOnly._id, operationType:'extension', operationId:creditExtension._id, state:'consumed', amountPence:2500, allocations:[{creditId:sourceCredit._id,amountPence:2500,kind:'refund'}], createdAt:Date.now()-1000, updatedAt:Date.now() });
  await db.patch(creditExtension._id, { creditReservationId:creditReservation._id });
  failFinalize = true;
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:operationOnly._id}),/Simulated database outage/);
  assert.equal(operationOnly.cancellationDecision.quote.creditAmount,25,'the frozen quote includes operation credit before retry');
  const onlyOperationResult = await checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:operationOnly._id});
  assert.equal(onlyOperationResult.creditAmount,25,'a fully credit-funded extension is restored even without checkout credit or card sources');
  assert.equal(onlyOperationResult.refundAmount,0);
  assert.equal((await db.query('credits').collect()).filter(credit=>credit.bookingId===operationOnly._id).reduce((sum,credit)=>sum+credit.amount,0),25,'operation credit is issued exactly once');
  const corruptOwner=put('accounts',{email:'foreign-credit-owner@example.invalid'});
  const corruptBooking=put('bookings',{accountId:corruptOwner._id,guestEmail:corruptOwner.email,siteOnly:true,status:'confirmed',currency:'GBP',stripePaymentIntentId:'pi_corrupt_credit_source',total:120,creditApplied:0,depositAmount:0,lineItems:[{title:'Camera',qty:1,lineTotal:120,start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2)}]});
  const corruptExtension=put('booking_change_requests',{bookingId:corruptBooking._id,accountId:corruptOwner._id,type:'extend',status:'applied',useAccountCredit:true,creditAppliedPence:2500,priceDelta:25});
  const corruptReservation=put('rental_credit_reservations',{accountId:corruptOwner._id,bookingId:corruptBooking._id,operationType:'extension',operationId:corruptExtension._id,state:'consumed',amountPence:2500,allocations:[{creditId:sourceCredit._id,amountPence:2500,kind:'refund'}],createdAt:Date.now()-1000,updatedAt:Date.now()});
  await db.patch(corruptExtension._id,{creditReservationId:corruptReservation._id});
  const beforeCorrupt=created;
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:corruptBooking._id}),/credit source is missing or no longer matches/i,'foreign operation credit is rejected before any provider refund');
  assert.equal(created,beforeCorrupt);assert.equal(corruptBooking.cancellationDecision,undefined);assert.equal(corruptBooking.status,'confirmed');
  const mixed = put("bookings", {status:"confirmed", guestEmail:member.email,
    accountId:member._id, currency:"GBP", total:120, creditApplied:53, creditAllocations:checkoutCreditAllocation, depositAmount:0,
    lineItems:[{listingId:"fixture-listing",title:"Camera",qty:1,lineTotal:53,
      start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2)}]});
  put("booking_change_requests", {bookingId:mixed._id,accountId:member._id,type:"extend",status:"applied",paymentIntentId:"pi_later_extension",priceDelta:120,cardPaidPence:12000});
  const beforeMixed = created;
  failFinalize = true;
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:mixed._id}),/Simulated database outage/);
  assert.equal(mixed.cancellationDecision.quote.refundAmount,120,"A later card payment remains refundable without an original payment intent");
  assert.equal(mixed.cancellationDecision.quote.creditAmount,53,"Original account credit is restored separately");
  assert.equal(receipts.get(`dbc-cancel-refund-${mixed._id}-pi_later_extension`).amount,12000);
  const mixedResult = await checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:mixed._id});
  assert.equal(mixedResult.refundAmount,120);
  assert.equal(created,beforeMixed+1,"A retry never refunds the extension twice");
  assert.equal((await db.query("credits").collect()).filter(c=>c.bookingId===mixed._id).length,1);
  const legacyMixed = put("bookings", {status:"confirmed",guestEmail:member.email,accountId:member._id,
    currency:"GBP",total:120,creditApplied:53,creditAllocations:checkoutCreditAllocation,depositAmount:0,
    lineItems:[{listingId:"fixture-listing",title:"Camera",qty:1,lineTotal:53,start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2)}],
    cancellationDecision:{kind:"full_refund",createdAt:Date.now(),quote:{mode:"refund",refundAmount:0,creditAmount:53,allocations:[]}}});
  put("booking_change_requests",{bookingId:legacyMixed._id,accountId:member._id,type:"extend",status:"applied",paymentIntentId:"pi_legacy_extension",priceDelta:120,cardPaidPence:12000});
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:legacyMixed._id}),/older cancellation quote may omit later payments/,
    "An older frozen underquote is never resumed as if it included later payments");
  assert.equal(legacyMixed.status,"confirmed");
  assert.equal(created,beforeMixed+1,"Legacy recovery issues no unreviewed payment");
  const legacyJob=(await db.query("rental_cancellations").collect()).find(row=>row.bookingId===legacyMixed._id);
  assert.equal(legacyJob.status,"attention","The unsafe frozen quote is flagged for review");
  assert.equal(legacyJob.retryAt,undefined,"Scheduled recovery does not repeatedly retry an unsafe quote");
  const raced=put("bookings",{status:"confirmed",guestEmail:member.email,accountId:member._id,currency:"GBP",total:0,creditApplied:53,creditAllocations:checkoutCreditAllocation,depositAmount:0,
    lineItems:[{listingId:"fixture-listing",title:"Camera",qty:1,lineTotal:53,start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2)}]});
  beforeCancellationFreeze=async()=>{
    put("booking_change_requests",{bookingId:raced._id,accountId:member._id,type:"extend",status:"applied",paymentIntentId:"pi_race_extension",priceDelta:120,cardPaidPence:12000});
    raced.total=120;
  };
  failFinalize=true;
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:raced._id}),/Simulated database outage/);
  assert.equal(raced.cancellationDecision.quote.refundAmount,120,"The post-freeze snapshot includes an operation that settled after the initial read");
  const beforeRaceRetry=created;
  await checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:raced._id});
  assert.equal(created,beforeRaceRetry,"A retry does not issue the concurrent source refund twice");
  const foreignPayment=put("bookings",{status:"confirmed",guestEmail:member.email,accountId:member._id,currency:"GBP",total:120,depositAmount:0,stripePaymentIntentId:"pi_wrong_owner",
    lineItems:[{listingId:"fixture-listing",title:"Camera",qty:1,lineTotal:120,start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2)}]});
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:foreignPayment._id}),/payment does not match this rental's captured currency or ownership/,
    "A standard cancellation cannot refund a provider payment attributed to a different rental");
  assert.equal(created,beforeRaceRetry,"Foreign provider metadata never triggers a refund");
  const originalCustomerActions=process.env.CUSTOMER_BOOKING_ACTIONS;process.env.CUSTOMER_BOOKING_ACTIONS="true";
  const makeLegacyCheckout=()=>put("bookings",{guestEmail:account.email,status:"pending_payment",siteOnly:true,currency:"GBP",total:0,depositAmount:0,stripeCheckoutSessionId:`cs_guest_${Math.random()}`,
    lineItems:[{listingId:"fixture-listing",title:"Camera",qty:1,lineTotal:0,start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2)}]});
  for(const handler of [checkout.cancelUnpaidByCustomer.handler,checkout.cancelByCustomer.handler]){
    const guest=makeLegacyCheckout();
    assert.equal((await handler(ctx,{token:"request-renter",bookingId:guest._id})).ok,true,"Unique verified legacy guest can abandon their own checkout");
    const transferred=makeLegacyCheckout(),other=put("accounts",{email:`transfer-${transferred._id}@example.invalid`});
    beforeCancellationFreeze=async()=>{transferred.accountId=other._id;};
    await assert.rejects(handler(ctx,{token:"request-renter",bookingId:transferred._id}),/ownership changed/);
    assert.equal(transferred.cancellationDecision,undefined,"An ownership transfer cannot freeze another account's booking");
    const ambiguous=makeLegacyCheckout();let duplicate;
    beforeCancellationFreeze=async()=>{duplicate=put("accounts",{email:account.email,normalizedEmail:account.email,emailVerifiedAt:Date.now()});};
    await assert.rejects(handler(ctx,{token:"request-renter",bookingId:ambiguous._id}),/ownership changed/);
    assert.equal(ambiguous.cancellationDecision,undefined,"A newly ambiguous legacy email cannot freeze a booking");
    await db.delete(duplicate._id);
  }
  if(originalCustomerActions===undefined)delete process.env.CUSTOMER_BOOKING_ACTIONS;else process.env.CUSTOMER_BOOKING_ACTIONS=originalCustomerActions;
  assert.equal(created,beforeRaceRetry,"Customer ownership races issue no refunds");
  for(const binding of [{stripeCheckoutSessionId:"cs_bound"},{stripePaymentIntentId:"pi_bound"}]){
    const bound=put("bookings",{status:"pending_payment",...binding});
    await bookings.checkoutCreationRejected.handler(ctx,{bookingId:bound._id});
    assert.equal(bound.status,"pending_payment","a bound provider checkout cannot be released as a create rejection");
  }
  const memberReservation=put("membership_checkouts",{state:"creating"});
  const rejected=put("bookings",{status:"pending_payment",membershipCheckoutId:memberReservation._id});
  const held=put("reservations",{bookingId:rejected._id,status:"hold",holdExpiresAt:Date.now()+10000});
  await bookings.checkoutCreationRejected.handler(ctx,{bookingId:rejected._id});
  assert.equal(rejected.status,"cancelled");assert.equal(held.status,"cancelled");
  assert.equal(memberReservation.state,"expired");
  const originalNow=Date.now;
  Date.now=()=>Date.UTC(2030,9,15,12);
  try {
    for(const [label,version,days,refundAmount,creditAmount] of [
      ['fourteen','2026-10-v11',14,120,0],
      ['thirteen','2026-10-v11',13,20,100],
      ['accepted-old-policy','2026-10-v10',3,120,0],
    ]) {
      const paymentIntentId='pi_'+label;
      const start=Date.now()+days*86400000;
      const rental=put('bookings',{status:'confirmed',guestEmail:b.guestEmail,
        stripePaymentIntentId:paymentIntentId,total:120,depositAmount:20,currency:'GBP',
        agreementDocs:[{kind:'cancellation',version}],
        lineItems:[{listingId:'fixture-listing',title:'Camera',qty:1,lineTotal:100,start,end:start+86400000}]});
      const result=await checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:rental._id});
      assert.equal(result.refundAmount,refundAmount,label);
      assert.equal(result.creditAmount,creditAmount,label);
      assert.equal(rental.status,'cancelled');
      assert.equal(receipts.get(`dbc-cancel-refund-${rental._id}`).payment_intent,paymentIntentId,'Refund uses this rental’s original payment transaction');
    }
    const declinedDidit=put('bookings',{status:'pending_verification',siteOnly:true,guestEmail:b.guestEmail,accountId:account._id,checkoutPaidAt:Date.now(),checkoutPaymentAmountPence:10000,checkoutPaymentCurrency:'GBP',checkoutPaymentStatus:'paid',checkoutExpectedAmountPence:10000,stripeCheckoutSessionId:'cs_didit_declined',verificationProvider:'didit',diditSessionId:'didit-session-declined',diditEventId:'didit-event-declined',idVerifyStatus:'rejected',idVerificationSource:'didit',stripePaymentIntentId:'pi_didit_declined',rentalPaidPence:10000,total:120,depositAmount:20,creditApplied:20,currency:'GBP',pickupTime:'10:00',agreementDocs:[{kind:'cancellation',version:'2026-11-v24'}],lineItems:[{listingId:'fixture-listing',title:'Camera',qty:1,lineTotal:100,start:Date.now()+14*86400000,end:Date.now()+15*86400000}]});
    const declinedCredit=put('credits',{accountId:account._id,kind:'earned',currency:'GBP',amount:20,remaining:0,status:'used',createdAt:Date.now()-1000,expiresAt:Date.now()+86400000});
    declinedDidit.creditAllocations=[{creditId:declinedCredit._id,kind:'earned',amount:20}];
    const rejectedReservation=put('reservations',{bookingId:declinedDidit._id,source:'site',status:'confirmed',qty:1,start:Date.now()+14*86400000,end:Date.now()+15*86400000});
    const beforeDeclinedRefund=created;
    const priorProtectionPolicy=process.env.CANCELLATION_PROTECTION_POLICY_ENABLED;
    process.env.CANCELLATION_PROTECTION_POLICY_ENABLED='true';
    assert.equal(declinedDidit.status,'pending_verification','a provider rejection remains pending until an administrator decides');
    assert.equal(rejectedReservation.status,'confirmed','the paid booking allocation is retained pending that decision');
    assert.equal(created,beforeDeclinedRefund,'Didit rejection alone does not refund the payment');
    const declinedResult=await checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:declinedDidit._id,reason:'Administrator reviewed Didit rejection'});
    if(priorProtectionPolicy===undefined)delete process.env.CANCELLATION_PROTECTION_POLICY_ENABLED;
    else process.env.CANCELLATION_PROTECTION_POLICY_ENABLED=priorProtectionPolicy;
    assert.equal(declinedResult.refundAmount,100,'an administrator can settle only the captured card amount after review');
    assert.equal(declinedResult.creditAmount,20,'credit used on the originally confirmed booking is restored after an explicit decline');
    assert.equal(declinedDidit.status,'cancelled','the rejected booking closes only after the administrator acts');
    assert.equal(rejectedReservation.status,'cancelled','stock is released only after the administrator settlement succeeds');
    assert.equal(created,beforeDeclinedRefund+1,'one original-payment refund is issued for the declined booking');
    assert.equal(declinedDidit.cancellationDecision.quote.bonusCreditAmount,undefined,'Didit rejection never awards a 130% cancellation bonus');
    assert.equal(declinedDidit.paidConfirmedAt,undefined,'the exception does not depend on final booking confirmation');
    const invalidReceiptCases=[
      ['paidConfirmedAt without receipt',{checkoutPaidAt:undefined,checkoutPaymentAmountPence:undefined,checkoutPaymentCurrency:undefined,checkoutPaymentStatus:undefined,checkoutExpectedAmountPence:undefined,stripeCheckoutSessionId:undefined}],
      ['amount differs from succeeded receipt',{checkoutPaymentAmountPence:9999}],
      ['expected amount differs from receipt',{checkoutExpectedAmountPence:9999}],
      ['currency differs from booking',{checkoutPaymentCurrency:'USD'}],
      ['missing checkout session',{stripeCheckoutSessionId:undefined}],
      ['missing payment intent',{stripePaymentIntentId:undefined}],
      ['zero-payment receipt',{checkoutPaymentStatus:'no_payment_required'}],
    ];
    for(let i=0;i<invalidReceiptCases.length;i++){
      const [label,overrides]=invalidReceiptCases[i];
      const invalid=put('bookings',{status:'pending_verification',guestEmail:b.guestEmail,accountId:account._id,paidConfirmedAt:Date.now(),checkoutPaidAt:Date.now(),checkoutPaymentAmountPence:10000,checkoutPaymentCurrency:'GBP',checkoutPaymentStatus:'paid',checkoutExpectedAmountPence:10000,stripeCheckoutSessionId:`cs_invalid_${i}`,verificationProvider:'didit',idVerifyStatus:'rejected',stripePaymentIntentId:`pi_invalid_${i}`,total:120,depositAmount:20,currency:'GBP',lineItems:[{listingId:'fixture-listing',title:'Camera',qty:1,lineTotal:100,start:Date.now()+14*86400000,end:Date.now()+15*86400000}],...overrides});
      await assert.rejects(checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:invalid._id}),/Only unstarted direct bookings/,label);
      await assert.rejects(bookings.prepareCancellation.handler(ctx,{bookingId:invalid._id,expectedAccountId:account._id}),/Only an unstarted rental/,`${label} cannot bypass the admin eligibility gate`);
      assert.equal(invalid.status,'pending_verification',`${label} cannot cancel or refund`);
    }
    const mismatchedStripeAmount=put('bookings',{status:'pending_verification',guestEmail:b.guestEmail,accountId:account._id,checkoutPaidAt:Date.now(),checkoutPaymentAmountPence:10000,checkoutPaymentCurrency:'GBP',checkoutPaymentStatus:'paid',checkoutExpectedAmountPence:10000,stripeCheckoutSessionId:'cs_stripe_amount_mismatch',verificationProvider:'didit',idVerifyStatus:'rejected',stripePaymentIntentId:'pi_stripe_amount_mismatch',rentalPaidPence:10000,total:120,depositAmount:20,creditApplied:20,currency:'GBP',lineItems:[{listingId:'fixture-listing',title:'Camera',qty:1,lineTotal:100,start:Date.now()+14*86400000,end:Date.now()+15*86400000}]});
    mismatchedStripeAmount.creditAllocations=[{creditId:declinedCredit._id,kind:'earned',amount:20}];
    const refundsBeforeMismatchedStripeAmount=created;
    await assert.rejects(checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:mismatchedStripeAmount._id}),/payment does not match this rental's captured currency or ownership/,'the live captured payment must equal the persisted checkout receipt');
    assert.equal(mismatchedStripeAmount.status,'pending_verification','a mismatched Stripe amount stays pending for review');
    assert.equal(created,refundsBeforeMismatchedStripeAmount,'no refund is issued for a mismatched Stripe amount');
    const notDidit=put('bookings',{status:'pending_verification',guestEmail:b.guestEmail,paidConfirmedAt:Date.now(),checkoutPaidAt:Date.now(),checkoutPaymentAmountPence:10000,checkoutPaymentCurrency:'GBP',checkoutPaymentStatus:'paid',checkoutExpectedAmountPence:10000,stripeCheckoutSessionId:'cs_manual_rejected',verificationProvider:'manual',idVerifyStatus:'rejected',stripePaymentIntentId:'pi_manual_rejected',total:120,depositAmount:20,currency:'GBP',lineItems:[{listingId:'fixture-listing',title:'Camera',qty:1,lineTotal:100,start:Date.now()+14*86400000,end:Date.now()+15*86400000}]});
    await assert.rejects(checkout.cancelByAdmin.handler(ctx,{...args,changeRequestId:undefined,bookingId:notDidit._id}),/Only unstarted direct bookings/,'the rejected-Didit cancellation exception does not apply to other verification providers');
    assert.equal(notDidit.status,'pending_verification');
  } finally {Date.now=originalNow;}
  const offerBooking=put('bookings',{status:'confirmed',siteOnly:true,accountId:account._id,guestEmail:account.email,paidConfirmedAt:Date.now()-1000,checkoutPaidAt:Date.now()-1000,checkoutPaymentStatus:'paid',checkoutPaymentCurrency:'GBP',checkoutPaymentAmountPence:12000,stripePaymentIntentId:'pi_credit_retry',total:120,depositAmount:0,currency:'GBP',lineItems:[{listingId:'fixture-listing',title:'Camera',qty:1,lineTotal:120,start:Date.now()+20*86400000,end:Date.now()+21*86400000}]});
  const selectedOffer=put('rental_credit_offers',{accountId:account._id,bookingId:offerBooking._id,amountPence:12000,fingerprint:creditOfferFingerprint(offerBooking),expiresAt:Date.now()+600000,status:'offered'});
  const selectedRequest=put('rental_change_requests',{accountId:account._id,bookingId:offerBooking._id,kind:'cancel',status:'pending',detail:'Please accept this credit offer.',creditOfferId:selectedOffer._id,createdAt:Date.now(),cancellationKindAtRequest:'full_refund',cancellationTermsVersion:'2026-10-v10'});
  const reviewedOffer=await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:offerBooking._id,id:selectedRequest._id,decision:'approved',note:'Approved credit offer'});
  assert.equal(selectedRequest.status,'approved');
  assert.equal((await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:offerBooking._id,id:selectedRequest._id,decision:'approved',note:'Approved credit offer'})).messageId,reviewedOffer.messageId,'approval replay keeps a single decision message');
  const beforeOfferRefunds=created;
  failFinalize=true;
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:offerBooking._id,changeRequestId:selectedRequest._id,expectedCancellationKind:'full_refund',reason:'Approved credit offer'}),/Simulated database outage/);
  assert.equal(offerBooking.status,'confirmed');assert.equal(selectedOffer.status,'offered');
  assert.equal((await db.query('credit_issues').withIndex('by_booking',q=>q.eq('bookingId',offerBooking._id)).collect()).length,0,'failed finalization creates no credit issue');
  offerBooking.depositAmount=20;
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:offerBooking._id,changeRequestId:selectedRequest._id,expectedCancellationKind:'full_refund',reason:'Approved credit offer'}),/includes refundable security/,'A frozen legacy offer cannot convert security into credit during retry');
  assert.equal((await db.query('credit_issues').withIndex('by_booking',q=>q.eq('bookingId',offerBooking._id)).collect()).length,0);
  offerBooking.depositAmount=0;
  receipts.set('external-offer-refund',{id:'external-offer-refund',payment_intent:'pi_credit_retry',status:'succeeded',currency:'gbp',amount:1000});
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:offerBooking._id,changeRequestId:selectedRequest._id,expectedCancellationKind:'full_refund',reason:'Approved credit offer'}),/balance or credit offer changed/,'a provider refund after quote freezing blocks issuance on retry');
  assert.equal(offerBooking.status,'confirmed');assert.equal(selectedOffer.status,'offered');
  assert.equal((await db.query('credit_issues').withIndex('by_booking',q=>q.eq('bookingId',offerBooking._id)).collect()).length,0);
  receipts.delete('external-offer-refund');
  const offerResult=await checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:offerBooking._id,changeRequestId:selectedRequest._id,expectedCancellationKind:'full_refund',reason:'Approved credit offer'});
  assert.equal(offerResult.mode,'credit');assert.equal(offerResult.creditAmount,120);assert.equal(offerResult.refundAmount,0);
  assert.equal(offerBooking.cancellationDecision.fullCreditOfferId,selectedOffer._id);assert.equal(selectedOffer.status,'accepted','offer acceptance is committed in the same mutation as cancellation and credit issuance');
  assert.equal(selectedRequest.execution.status,'applied');assert.equal(created,beforeOfferRefunds,'credit settlement creates no cash refund');
  assert.deepEqual(await bookingRentalRevenueBreakdown(ctx,offerBooking),{complete:true,cashPence:12000,creditPence:0},'the original paid cash remains revenue after a real cancellation converts it into account credit');
  const issueCount=(await db.query('credit_issues').withIndex('by_booking',q=>q.eq('bookingId',offerBooking._id)).collect()).length;
  await checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:offerBooking._id,changeRequestId:selectedRequest._id,expectedCancellationKind:'full_refund',reason:'Approved credit offer'});
  assert.equal((await db.query('credit_issues').withIndex('by_booking',q=>q.eq('bookingId',offerBooking._id)).collect()).length,issueCount,'replaying the completed offer cannot issue credit twice');
  assert.deepEqual(await bookingRentalRevenueBreakdown(ctx,offerBooking),{complete:true,cashPence:12000,creditPence:0},'cancellation replay does not change recognized cash revenue');
  const timedOwner=put('accounts',{email:'timed-cancel@example.invalid'});
  put('sessions',{token:'timed-cancel-session',accountId:timedOwner._id,expiresAt:Date.now()+8*86400000});
  const timedDay=Math.floor(Date.now()/86400000)*86400000+4*86400000;
  const timedPickup=load('shared/rentalWindow.ts').londonRentalInstant(timedDay,'12:00');
  const timedBooking=put('bookings',{accountId:timedOwner._id,guestEmail:timedOwner.email,siteOnly:true,status:'confirmed',paidConfirmedAt:Date.now()-1000,verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now()-1000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},pickupTime:'12:00',agreementDocs:[{kind:'cancellation',version:'2026-11-v26'}],currency:'GBP',stripePaymentIntentId:'pi_timed_fixture',total:120,depositAmount:0,lineItems:[{listingId:'fixture-listing',title:'Camera',qty:1,lineTotal:120,start:timedDay,end:timedDay+86400000}]});
  const timedArgs={token:'timed-cancel-session',bookingId:timedBooking._id,requestId:'timed-cancel-request-0001',kind:'cancel',detail:'Please cancel under the agreed terms.',displayedCancellationKind:'store_credit',displayedCancellationVersion:'2026-11-v26'};
  const realNow=Date.now;
  try {
    Date.now=()=>timedPickup-48*3600000-1000;
    await requests.submit.handler(ctx,timedArgs);
    const timedRequest=await db.query('rental_change_requests').withIndex('by_request',q=>q.eq('requestId',timedArgs.requestId)).first();
    Date.now=()=>timedPickup-48*3600000+1000;
    await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:timedBooking._id,id:timedRequest._id,decision:'approved',note:'Approved under the request-time terms.'});
    const timedResult=await checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:timedBooking._id,changeRequestId:timedRequest._id,expectedCancellationKind:'store_credit',reason:'Approved request-time outcome'});
    assert.equal(timedResult.mode,'credit');assert.equal(timedResult.creditAmount,120,'approval after the cutoff honours the submitted credit-only window');
    assert.equal(timedRequest.execution.status,'applied');
  } finally { Date.now=realNow; }
  const partialOwner=put('accounts',{email:'partial-security@example.invalid'});
  put('sessions',{token:'partial-security-session',accountId:partialOwner._id,expiresAt:Date.now()+8*86400000});
  const partialBooking=put('bookings',{accountId:partialOwner._id,guestEmail:partialOwner.email,siteOnly:true,status:'confirmed',paidConfirmedAt:Date.now()-1000,verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now()-1000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},pickupTime:'12:00',agreementDocs:[{kind:'cancellation',version:'2026-11-v26'}],currency:'GBP',stripePaymentIntentId:'pi_partial_security',rentalPaidPence:12000,total:120,depositAmount:20,lineItems:[{listingId:'fixture-listing',title:'Camera',qty:1,lineTotal:100,start:timedDay,end:timedDay+86400000}]});
  const partialArgs={token:'partial-security-session',bookingId:partialBooking._id,requestId:'partial-security-request-0001',kind:'cancel',detail:'Please cancel under the agreed terms.',displayedCancellationKind:'store_credit',displayedCancellationVersion:'2026-11-v26'};
  receipts.set('prior-security-unknown',{id:'prior-security-unknown',payment_intent:'pi_partial_security',status:'succeeded',currency:'gbp',amount:2000});
  try {
    Date.now=()=>timedPickup-48*3600000-1000;
    await requests.submit.handler(ctx,partialArgs);
    const partialRequest=await db.query('rental_change_requests').withIndex('by_request',q=>q.eq('requestId',partialArgs.requestId)).first();
    await requests.review.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:partialBooking._id,id:partialRequest._id,decision:'approved',note:'Approved under the request-time terms.'});
    const beforePartial=created;
    await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:partialBooking._id,changeRequestId:partialRequest._id,expectedCancellationKind:'store_credit',reason:'Approved request-time outcome'}),/previous refund may include security/i,'an unattributed earlier refund cannot cause security to be returned twice');
    assert.equal(created,beforePartial);assert.equal(partialBooking.status,'confirmed');assert.equal(partialBooking.cancellationDecision.quote,undefined);
    const proof=put('rental_refunds',{bookingId:partialBooking._id,expectedAccountId:partialOwner._id,requestId:'proven-rental-only-refund',status:'prepared',amountPence:2000,reason:'Rental price correction',createdAt:Date.now()-1000,updatedAt:Date.now()});
    await load('convex/rentalOperations.ts').bindRefundAllocations.handler(ctx,{id:proof._id,allocations:[{paymentIntentId:'pi_partial_security',amountPence:2000}]});
    assert.equal(proof.allocationPolicy,'rental_only_v1','the real allocation binding records rental-only provenance');
    const unsafeProof=put('rental_refunds',{bookingId:partialBooking._id,requestId:'unsafe-security-allocation',status:'prepared',amountPence:11000,reason:'Fixture only',createdAt:Date.now(),updatedAt:Date.now()});
    await load('convex/rentalOperations.ts').bindRefundAllocations.handler(ctx,{id:unsafeProof._id,allocations:[{paymentIntentId:'pi_partial_security',amountPence:11000}]});
    assert.equal(unsafeProof.allocationPolicy,undefined,'an allocation exceeding the rental-only cap cannot receive the provenance marker');
    await db.patch(unsafeProof._id,{status:'failed'});
    await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:partialBooking._id,changeRequestId:partialRequest._id,expectedCancellationKind:'store_credit',reason:'Approved request-time outcome'}),/refund is still processing/i,'a failed refund remains fenced because a later provider success is possible');
    await db.delete(unsafeProof._id);
    await db.patch(proof._id,{status:'succeeded',parts:[{paymentIntentId:'pi_partial_security',stripeRefundId:'prior-security-unknown',status:'succeeded',amountPence:2000}],refundReceipts:[{paymentIntentId:'pi_partial_security',stripeRefundId:'prior-security-unknown',status:'succeeded',amountPence:2000,attemptedAt:Date.now()-1000}]});
    const evidence=load('convex/lib/rentalOnlyRefundEvidence.ts').rentalOnlyRefundEvidence;
    assert.equal(evidence([proof],partialBooking._id,partialOwner._id).length,1);
    assert.equal(evidence([proof,{...proof}],partialBooking._id,partialOwner._id).length,0,'duplicate provider IDs cannot establish allocation');
    assert.equal(evidence([proof],partialBooking._id,'other-account').length,0,'another account cannot supply rental-refund evidence');
    assert.equal(evidence([{...proof,refundAmbiguity:{}}],partialBooking._id,partialOwner._id).length,0,'an unresolved retry ambiguity cannot establish allocation');
    assert.equal(evidence([{...proof,allocationPolicy:undefined}],partialBooking._id,partialOwner._id).length,0,'legacy allocations without a verified rental-only policy cannot establish allocation');
    const multipart={...proof,amountPence:3000,allocations:[...proof.allocations,{paymentIntentId:'pi_second',amountPence:1000}],parts:[...proof.parts,{paymentIntentId:'pi_second',stripeRefundId:'refund_second',status:'succeeded',amountPence:1000}]};
    assert.equal(evidence([multipart],partialBooking._id,partialOwner._id).length,0,'a multipart job with one missing receipt proves no allocations');
    const mismatch=proof.refundReceipts[0].amountPence;proof.refundReceipts[0].amountPence=1999;
    await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:partialBooking._id,changeRequestId:partialRequest._id,expectedCancellationKind:'store_credit',reason:'Approved request-time outcome'}),/previous refund may include security/i,'a mismatched local receipt is not trusted');
    proof.refundReceipts[0].amountPence=mismatch;
    const proven=await checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:partialBooking._id,changeRequestId:partialRequest._id,expectedCancellationKind:'store_credit',reason:'Approved request-time outcome'});
    assert.equal(proven.refundAmount,20,'the separate security is returned once when the earlier refund is proven rental-only');
    assert.equal(proven.creditAmount,80,'only the remaining rental payment becomes credit');
  } finally { Date.now=realNow;receipts.delete('prior-security-unknown'); }
  const fullOwner=put('accounts',{email:'partial-full-refund@example.invalid'});
  const fullBooking=put('bookings',{accountId:fullOwner._id,guestEmail:fullOwner.email,siteOnly:true,status:'confirmed',currency:'GBP',stripePaymentIntentId:'pi_partial_full',total:120,depositAmount:20,lineItems:[{listingId:'fixture-listing',title:'Camera',qty:1,lineTotal:100,start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2)}]});
  receipts.set('prior-full-refund',{id:'prior-full-refund',payment_intent:'pi_partial_full',status:'succeeded',currency:'gbp',amount:2000});
  const fullResult=await checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:fullBooking._id,reason:'Refund the remaining balance'});
  assert.equal(fullResult.refundAmount,100,'a full-refund cancellation still returns the remaining provider balance');
  receipts.delete('prior-full-refund');
  const integrityOwner=put('accounts',{email:'checkout-credit-integrity@example.invalid'});
  const integrityBooking=put('bookings',{accountId:integrityOwner._id,guestEmail:integrityOwner.email,siteOnly:true,status:'confirmed',currency:'GBP',stripePaymentIntentId:'pi_integrity',total:120,creditApplied:10,membershipCreditApplied:10,creditAllocations:[],depositAmount:0,lineItems:[{title:'Camera',start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2),qty:1}]});
  const foreignGrant=put('membership_credit_grants',{accountId:fullOwner._id,subscriptionId:'sub_fixture',invoiceId:'in_fixture',paidMembershipPence:1000,creditPence:1000,bonusPence:0,revokedPence:0,periodEnd:Date.now()+86400000,createdAt:Date.now(),initialCreditAppliedPence:1000});
  const beforeIntegrity=created;
  for(const grantId of [undefined,'deleted-grant',foreignGrant._id]){
    await db.patch(integrityBooking._id,{membershipCreditGrantId:grantId});
    await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:integrityBooking._id,reason:'Cancellation integrity check'}),/membership credit grant needs reconciliation/i,'missing, deleted and foreign grants stop before provider execution');
    await assert.rejects(bookings._finalizeCancellation.handler(ctx,{bookingId:integrityBooking._id,accountId:integrityOwner._id,mode:'refund',refundAmount:120,creditAmount:10,currency:'GBP'}),/membership credit grant needs reconciliation/i,'direct finalisation applies the same source check');
    assert.equal(created,beforeIntegrity);assert.equal(integrityBooking.cancellationDecision,undefined);assert.equal(integrityBooking.status,'confirmed');
  }
  const validGrant=put('membership_credit_grants',{accountId:integrityOwner._id,subscriptionId:'sub_valid_fixture',invoiceId:'in_valid_fixture',paidMembershipPence:1000,creditPence:1000,bonusPence:0,revokedPence:0,periodEnd:Date.now()+86400000,createdAt:Date.now(),initialCreditAppliedPence:1000});
  await db.patch(integrityBooking._id,{membershipCreditGrantId:validGrant._id});
  failFinalize=true;
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:integrityBooking._id,reason:'Cancellation integrity check'}),/Simulated database outage/);
  const validResult=await checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:integrityBooking._id,reason:'Cancellation integrity check'});
  assert.equal(validResult.creditAmount,10);assert.equal(created,beforeIntegrity+1,'repair and retry do not duplicate the card refund');
  await db.delete(validGrant._id);
  assert(await bookings.getForCancel.handler(ctx,{bookingId:integrityBooking._id}),'completed cancellation remains readable after a historical grant is deleted');
  const completedRetry=await bookings._finalizeCancellation.handler(ctx,{bookingId:integrityBooking._id,accountId:integrityOwner._id,mode:'refund',refundAmount:120,creditAmount:10,currency:'GBP'});
  assert.equal(completedRetry.already,true,'completed finalisation replay does not require deleted historical source evidence');
  const underAllocated=put('bookings',{accountId:integrityOwner._id,guestEmail:integrityOwner.email,siteOnly:true,status:'confirmed',currency:'GBP',stripePaymentIntentId:'pi_underallocated',total:120,creditApplied:10,membershipCreditApplied:0,creditAllocations:[],depositAmount:0,lineItems:[{title:'Camera',start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2),qty:1}]});
  const beforeUnderAllocated=created;
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:underAllocated._id,reason:'Cancellation integrity check'}),/credit allocation needs reconciliation/i);
  await assert.rejects(bookings._finalizeCancellation.handler(ctx,{bookingId:underAllocated._id,accountId:integrityOwner._id,mode:'refund',refundAmount:120,creditAmount:10,currency:'GBP'}),/credit allocation needs reconciliation/i);
  await db.patch(underAllocated._id,{creditAllocations:undefined});
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:underAllocated._id,reason:'Cancellation integrity check'}),/credit sources are missing/i,'legacy aggregates without source proof are not minted as new credit');
  await db.patch(underAllocated._id,{creditAllocations:[{creditId:originalCredit._id,kind:'earned',amount:10}]});
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:underAllocated._id,reason:'Cancellation integrity check'}),/credit source needs reconciliation/i,'foreign checkout credit cannot be restored');
  await db.patch(underAllocated._id,{creditAllocations:[{creditId:'deleted-credit',kind:'earned',amount:10}]});
  await assert.rejects(checkout.cancelByAdmin.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:underAllocated._id,reason:'Cancellation integrity check'}),/credit source needs reconciliation/i,'deleted checkout credit cannot be restored');
  assert.equal(created,beforeUnderAllocated);assert.equal(underAllocated.status,'confirmed');
  const overflowBooking=put('bookings',{accountId:fullOwner._id,guestEmail:fullOwner.email,status:'confirmed',currency:'GBP',total:0,depositAmount:0,lineItems:[{title:'Camera',start:Date.UTC(2030,10,1),end:Date.UTC(2030,10,2),qty:1}]});
  for(let index=0;index<101;index++)put('rental_refunds',{bookingId:overflowBooking._id,requestId:`history-overflow-${index}`,status:'failed',amountPence:1,reason:'Historical fixture',createdAt:Date.now(),updatedAt:Date.now()});
  await assert.rejects(bookings.getForCancel.handler(ctx,{bookingId:overflowBooking._id}),/refund history needs review/i,'an oversized refund ledger fails closed before allocation or provider calls');
  console.log(
    "PASS cancellation: Stripe succeeded/database failed; original quote reused; one cash refund; retry finalizes once.",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
