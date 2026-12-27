const assert = require('node:assert/strict');
const { load, setMock } = require('./lib/rentalTestHarness.cjs');
let sessionStatus = 'paid', creates = 0, paidDuringExpire = false, fingerprintMatches = true, attemptMode = 'saved';
const trace = [];
setMock('../shared/rentalAgreementRelease', { RENTAL_DRAFT_RELEASE_READY: true });
setMock('./lib/rentalSwapAuthority', { checkoutStockAuthorityAvailable: () => true, swapAuthorityAvailable: () => true });
setMock('stripe', { default: class StripeFixture {
  checkout = { sessions: {
    retrieve: async id => { trace.push('stripe.retrieve'); return { id, status: sessionStatus === 'paid' ? 'complete' : sessionStatus, payment_status: sessionStatus === 'paid' ? 'paid' : 'unpaid', url: 'https://checkout.stripe.test/saved', amount_total: 10000, currency: 'gbp', payment_intent: sessionStatus === 'paid' ? 'pi-fixture' : null, metadata: { bookingId: 'bookings-saved' } }; },
    expire: async id => { trace.push('stripe.expire'); return paidDuringExpire ? {id,status:'complete',payment_status:'paid',amount_total:10000,currency:'gbp',payment_intent:'pi-fixture',metadata:{bookingId:'bookings-saved'}} : {id,status:'expired',payment_status:'unpaid',metadata:{bookingId:'bookings-saved'}}; },
    create: async () => { creates++; throw Error('Must not create a second payment session'); },
  } };
  paymentIntents = { retrieve: async id => ({ id, status: 'succeeded', amount_received: 10000, currency: 'gbp' }) };
} });
Object.assign(process.env, { SHARED_STOCK_PAIRED_CHECKOUT_ENABLED:'true', COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT:'true', COMPONENT_REPLACEMENT_BOOKING_EXPERIMENT:'true', RENTAL_CHECKOUT_ENABLED:'true', DIDIT_API_KEY:'fixture', DIDIT_WORKFLOW_ID:'fixture', DIDIT_WEBHOOK_SECRET:'fixture', DIDIT_APPLICATION_ID:'fixture', DIDIT_ENVIRONMENT:'sandbox', STRIPE_SECRET_KEY:'sk_test_fixture', STRIPE_WEBHOOK_SECRET:'fixture', STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID:'pmc_fixture', INVOICE_SECRET:'fixture', APP_URL:'https://fixture.invalid', BUSINESS_LEGAL_NAME:'Fixture', BUSINESS_INVOICE_ADDRESS:'London', RESEND_API_KEY:'fixture', RESEND_FROM:'DB Cinema Rentals <bookings@dbcinemarentals.com>', INBOUND_REPLY_ADDRESS: "gaffer@example.invalid" });
const checkout = load('convex/checkout.ts');
const security = load('shared/rentalSecurity.ts');
const activeSecurityPolicy = security.currentRentalSecurityPolicy(process.env);
const documents = load('src/lib/legal.ts').agreementsForSecurityPolicy(activeSecurityPolicy, false).map(({kind,version}) => ({kind,version}));
const args = {items:[{listingId:'listings-fixture',title:'Kit',start:Date.UTC(2040,0,1),end:Date.UTC(2040,0,2),qty:1,total:100,deposit:50}],customer:{email:'renter@example.invalid',name:'Fixture Renter',phone:'+447700900123',billingAddress:'123 Fixture Street, London'},fulfilment:'pickup',deliveryFee:0,expectedTotalDue:100,pickupTime:'10:00',returnTime:'18:00',agreement:{name:'Fixture Renter',requestId:'replacement-replay-request-01',securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,documents},replacementQuote:{quoteId:'quote-fixture',guestCapability:'ab'.repeat(32)}};
const ctx = {
  runQuery:async ref=>{trace.push(ref);if(ref==='settings.get')return {acceptingOrders:true};if(ref==='bookings.checkoutAttempt')return attemptMode==='missing'?null:{bookingId:'bookings-saved',sessionId:attemptMode==='unbound'?undefined:'cs-saved',fingerprintMatches,isReplacement:true};throw Error('Unexpected query '+ref)},
  runMutation:async ref=>{trace.push(ref);if(ref==='bookings.recordPaidCheckoutReceipt')return {requiresSavedCard:false,awaitingVerification:true};if(ref==='bookingStockClaims.prepare')return {ready:true,id:'claim-fixture'};if(ref==='bookings.confirm')return {awaitingVerification:true};if(ref==='bookings.expireUnpaidPending')return true;throw Error('Unexpected mutation '+ref)},
  runAction:async ref=>{trace.push(ref);if(ref==='replacementStockReservationActions.bindSession'||ref==='replacementStockReservationActions.releaseExpired')return {ok:true};if(ref==='sync.syncHyggloReservations')return {checkedAt:Date.now()};if(ref==='componentReplacementQuote.checkoutPricing')throw Error('quote expired');if(ref==='rmv2_webhook.push')return {ok:true};if(ref==='bookingStockClaims.advance')return {status:'executed'};throw Error('Unexpected action '+ref)},
};
function assertPaidStockReconciled() {
  const steps = ['bookings.recordPaidCheckoutReceipt', 'rmv2_webhook.push', 'sync.syncHyggloReservations', 'bookingStockClaims.prepare', 'bookingStockClaims.advance', 'bookings.confirm'];
  let position = -1;
  for (const step of steps) {
    position = trace.indexOf(step, position + 1);
    assert.notEqual(position, -1, `Missing or out-of-order paid checkout step: ${step}`);
  }
}
(async()=>{
  const paid=await checkout.start.handler(ctx,structuredClone(args));
  assert.deepEqual(paid,{bookingId:'bookings-saved',alreadyPaid:true,sessionId:'cs-saved'});
  assert(!trace.includes('componentReplacementQuote.checkoutPricing'),'Paid receipt must reconcile without revalidating an expired quote');
  assertPaidStockReconciled();
  trace.length=0;
  const legacyPaid=await checkout.start.handler(ctx,{...structuredClone(args),customer:{...args.customer,phone:'0000000000'}});
  assert.deepEqual(legacyPaid,{bookingId:'bookings-saved',alreadyPaid:true,sessionId:'cs-saved'},'A paid legacy session must reconcile its existing receipt without retroactively rejecting its saved phone');
  assertPaidStockReconciled();
  trace.length=0;fingerprintMatches=false;
  const changedPaid=await checkout.start.handler(ctx,{...structuredClone(args),customer:{...args.customer,phone:'0000000000'}});
  assert.deepEqual(changedPaid,{bookingId:'bookings-saved',alreadyPaid:true,sessionId:'cs-saved'},'An already-paid receipt is reconciled from the saved booking, not from altered checkout inputs');
  assertPaidStockReconciled();fingerprintMatches=true;
  for(const mode of ['missing','unbound']) {
    trace.length=0;attemptMode=mode;
    await assert.rejects(checkout.start.handler(ctx,{...structuredClone(args),customer:{...args.customer,phone:'0000000000'}}),/valid phone/i);
    assert(!trace.includes('stripe.retrieve'),'A missing or unbound attempt cannot reach payment recovery');
  }
  attemptMode='saved';
  trace.length=0;
  const paidOffHours=await checkout.start.handler(ctx,{...structuredClone(args),pickupTime:'07:00'});
  assert.deepEqual(paidOffHours,{bookingId:'bookings-saved',alreadyPaid:true,sessionId:'cs-saved'},'An existing paid receipt retains its agreed hours');
  assert(!trace.includes('stripe.expire'),'Replaying an off-hours paid receipt must not expire it');
  assertPaidStockReconciled();
  trace.length=0;sessionStatus='expired';
  await assert.rejects(checkout.start.handler(ctx,structuredClone(args)),error=>error?.data?.code==='CHECKOUT_CLOSED');
  assert(!trace.includes('componentReplacementQuote.checkoutPricing'),'Expired Stripe session closes before quote validation');
  trace.length=0;sessionStatus='open';
  fingerprintMatches=false;
  await assert.rejects(checkout.start.handler(ctx,{...structuredClone(args),customer:{...args.customer,phone:'0000000000'}}),error=>error?.data?.code==='CHECKOUT_RECONCILIATION_REQUIRED');
  assert(!trace.includes('stripe.expire'),'An altered legacy retry cannot retire an unpaid session');
  trace.length=0;
  await assert.rejects(checkout.start.handler(ctx,{...structuredClone(args),replacementQuote:undefined}),error=>error?.data?.code==='CHECKOUT_RECONCILIATION_REQUIRED'&&error.data.freshAcceptanceRequired===false);
  assert(!trace.includes('stripe.expire'),'An altered request cannot close the original replacement checkout');
  assert(!trace.includes('componentReplacementQuote.checkoutPricing'));
  trace.length=0;
  await assert.rejects(checkout.start.handler(ctx,structuredClone(args)),error=>error?.data?.code==='CHECKOUT_RECONCILIATION_REQUIRED');
  assert(!trace.includes('stripe.expire'),'A changed replacement request cannot close the saved checkout');
  trace.length=0;fingerprintMatches=true;
  await assert.rejects(checkout.start.handler(ctx,structuredClone(args)),error=>error?.data?.code==='CHECKOUT_TERMS_CHANGED');
  assert(trace.includes('componentReplacementQuote.checkoutPricing'),'An unpaid open checkout must recheck the quote');
  assert(trace.includes('stripe.expire'),'An invalidated quote closes its unpaid payment link');
  trace.length=0;paidDuringExpire=true;
  const raced=await checkout.start.handler(ctx,structuredClone(args));
  assert.deepEqual(raced,{bookingId:'bookings-saved',alreadyPaid:true,sessionId:'cs-saved'},'A payment racing quote invalidation is reconciled, not expired');
  assertPaidStockReconciled();
  assert.equal(creates,0);
  console.log('PASS replacement checkout paid, expired and open session replay ordering');
})().catch(error=>{console.error(error);process.exitCode=1});
