const assert=require('node:assert/strict');
const Stripe = require('stripe');
const {load,setMock}=require('./lib/rentalTestHarness.cjs');
const {checkoutSessionState,expireUnpaidCheckoutSession}=load('convex/lib/checkoutSessionRecovery.ts');
const {checkoutStartDestination}=load('src/lib/checkoutStartResult.ts');

async function testOpenRentalResume() {
  process.env.STRIPE_SECRET_KEY = 'sk_test_fixture';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_checkout_expiry_fixture';
  process.env.INBOUND_REPLY_ADDRESS = 'gaffer@example.invalid';
  process.env.RENTAL_CHECKOUT_ENABLED = 'true';
  setMock('../../shared/rentalAgreementRelease', {RENTAL_DRAFT_RELEASE_READY: true});
  setMock('./rentalSwapAuthority', {checkoutStockAuthorityAvailable: () => true});
  const { currentRentalSecurityPolicy } = load('shared/rentalSecurity.ts');
  const { agreementsForSecurityPolicy } = load('src/lib/legal.ts');
  const securityPolicyVersion = currentRentalSecurityPolicy(process.env);
  const sessionId = 'cs_test_existing';
  const bookingId = 'booking_existing';
  const url = `https://checkout.stripe.com/c/pay/${sessionId}#fixture`;
  const open = { id:sessionId, status:'open', payment_status:'unpaid', mode:'payment', currency:'gbp',
    amount_total:12000, expires_at:Math.floor(Date.now()/1000)+600, url, payment_method_types:['card'],
    metadata:{bookingId,securityPolicyVersion} };
  let session = open;
  let paymentIntent = {id:'pi_fixture',status:'processing',amount:12000,amount_received:0,currency:'gbp',metadata:{bookingId}};
  let setupIntent = {id:'seti_fixture',status:'processing',metadata:{bookingId}};
  let invoice = {id:'in_processing',status:'open',amount_paid:0,currency:'gbp',total:12000,
    parent:{subscription_details:{subscription:'sub_fixture',metadata:{bookingId}}}};
  let invoicePayments = {has_more:false,data:[{invoice:invoice.id,status:'open',amount_paid:null,currency:'gbp'}]};
  setMock('stripe', { default: class {
    checkout = { sessions: { retrieve: async id => { assert.equal(id,sessionId); return session; } } };
    paymentIntents = {retrieve:async id=>{assert.equal(id,'pi_fixture');return paymentIntent}};
    setupIntents = {retrieve:async id=>{assert.equal(id,'seti_fixture');return setupIntent}};
    invoices = {retrieve:async id=>{assert.equal(id,invoice.id);return invoice}};
    invoicePayments = {list:async args=>{assert.deepEqual(args,{invoice:invoice.id,limit:100});return invoicePayments}};
    webhooks = Stripe.webhooks;
  } });
  const { finalize, reconcilePendingPayments, stripeWebhook } = load('convex/checkout.ts');
  const verified = {expectedAmountPence:12000,stockHoldFingerprint:'original-hold',currency:'GBP',securityPolicyVersion,fulfilment:'pickup',
    agreementName:'Fixture Renter',agreementDocs:agreementsForSecurityPolicy(securityPolicyVersion,process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==='true'),
    securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,deliveryAccepted:false,membershipAttached:false};
  let evidence = verified, accepting = true, rentalPaymentReady = true, refreshFails = false;
  const stockChecks = [];
  const ctx = {
    runAction: async (ref,args) => {
      assert.equal(ref,'sync.syncHyggloReservations');
      assert.deepEqual(args,{force:true});
      stockChecks.push('refresh');
      if (refreshFails) throw Error('Fixture inventory unreachable');
    },
    runQuery: async (ref,args) => {
      if (ref==='settings.get') return {acceptingOrders:accepting, rentalCheckoutEnabled:true, rentalPaymentReady};
      assert.equal(ref,'bookings.openCheckoutResumeEvidence');
      assert.deepEqual(args,{bookingId,sessionId});
      stockChecks.push('reservation');
      return evidence;
    },
    runMutation: async () => { throw Error('An open-session check cannot write any payment or booking'); },
  };
  const resume = () => finalize.handler(ctx,{sessionId,resumeUnpaid:true});
  for (const invalid of ['', 'pi_fixture', 'cs_test_bad space', 'cs_'+'x'.repeat(253)])
    await assert.rejects(finalize.handler(ctx,{sessionId:invalid}),/Invalid checkout reference/);
  session = {...open,status:'complete',payment_status:'paid',payment_intent:'pi_fixture'};
  paymentIntent = {...paymentIntent,status:'succeeded',amount_received:12000};
  for (const rentalReturned of [false,true]) {
    const closed = await finalize.handler({...ctx,runMutation:async (ref,args)=>{
      assert.equal(ref,'bookings.recordPaidCheckoutReceipt');
      assert.equal(args.bookingId,bookingId);
      assert.equal(args.sessionId,sessionId);
      return {closed:true,duplicatePayment:false,rentalReturned};
    }},{sessionId});
    assert.equal(closed.closed,true);
    assert.equal(closed.originalRentalCheckout,true,'A closed original rental identifies its matching checkout reference for cleanup');
    assert.equal(closed.rentalReturned,rentalReturned || undefined);
  }
  const dateReview = await finalize.handler({
    ...ctx,
    runAction: async (ref) => {
      assert.equal(ref,'sync.syncHyggloReservations');
      return {checkedAt:Date.now()};
    },
    runMutation: async (ref) => {
      if(ref==='bookings.recordPaidCheckoutReceipt') return {requiresSavedCard:false};
      assert.equal(ref,'bookings.confirm');
      return {awaitingDateCorrection:true};
    },
  },{sessionId});
  assert.deepEqual(dateReview,{bookingId,paid:true,verificationPending:true,dateCorrectionRequired:true,originalRentalCheckout:true});
  for(const [result,confirmationReview] of [[{awaitingCreditReview:true},'credit'],[{awaitingExposureReview:true},'insurance']]){
    const review = await finalize.handler({
      ...ctx,
      runAction: async (ref) => {
        assert.equal(ref,'sync.syncHyggloReservations');
        return {checkedAt:Date.now()};
      },
      runMutation: async (ref) => {
        if(ref==='bookings.recordPaidCheckoutReceipt') return {requiresSavedCard:false};
        assert.equal(ref,'bookings.confirm');
        return result;
      },
    },{sessionId});
    assert.deepEqual(review,{bookingId,paid:true,verificationPending:true,originalRentalCheckout:true,confirmationReview});
  }
  const transferring = await finalize.handler({
    ...ctx,
    runMutation: async (ref) => {
      assert.equal(ref,'bookings.recordPaidCheckoutReceipt');
      return {awaitingInventoryReview:true,dateStockTransferPending:true};
    },
  },{sessionId});
  assert.deepEqual(transferring,{bookingId,paid:true,verificationPending:true,dateStockTransferPending:true,originalRentalCheckout:true});
  const pendingCard = {status:'pending_verification',verificationProvider:'didit',stripeCheckoutSessionId:sessionId,checkoutPaidAt:Date.now()};
  const scheduledCardChecks = [];
  const cardReview = (booking) => finalize.handler({
    ...ctx,
    scheduler:{runAfter:async (...args)=>scheduledCardChecks.push(args)},
    runQuery: async (ref,args)=>{
      assert.equal(ref,'bookings.verificationAccess');
      assert.deepEqual(args,{bookingId});
      return booking;
    },
    runMutation: async (ref)=>{
      if(ref==='bookings.recordPaidCheckoutReceipt') return {requiresSavedCard:true};
      assert.equal(ref,'savedCardState.failed');
    },
  },{sessionId});
  assert.deepEqual(await cardReview(pendingCard),{bookingId,paid:true,verificationPending:true,originalRentalCheckout:true,savedCardReview:true});
  for(const delta of [{checkoutPaidAt:undefined},{stripeCheckoutSessionId:'cs_other'},{returnDecision:{}},{cancellationDecision:{}}])
    await assert.rejects(cardReview({...pendingCard,...delta}),/SAVED_CARD_SETUP_UNAVAILABLE/);
  assert.equal(scheduledCardChecks.length,5,'Each outcome schedules the existing reconciliation worker');
  session = open;
  paymentIntent = {...paymentIntent,status:'processing',amount_received:0};
  assert.equal((await finalize.handler(ctx,{sessionId})).resumeUrl,undefined);
  assert.deepEqual(stockChecks,[]);
  assert.deepEqual(await resume(),{bookingId,paid:false,resumeUrl:url});
  assert.deepEqual(stockChecks,['refresh','reservation','reservation']);
  const readyStockChecks = stockChecks.length;
  for (const paymentReady of [false, undefined]) {
    rentalPaymentReady = paymentReady;
    assert.deepEqual(await resume(),{bookingId,paid:false,checkoutPaused:true},'A quote-enabled site cannot reopen unpaid payment when payment readiness is false or unavailable');
    assert.equal(stockChecks.length,readyStockChecks,'Unready payment does not run the saved checkout’s stock refresh');
  }
  rentalPaymentReady = true;
  const paymentStoppedDuringRefresh = { ...ctx, runAction: async (...args) => {
    await ctx.runAction(...args);
    rentalPaymentReady = false;
  } };
  assert.deepEqual(await finalize.handler(paymentStoppedDuringRefresh,{sessionId,resumeUnpaid:true}),
    {bookingId,paid:false,checkoutPaused:true},'Recheck payment readiness after stock refresh and before returning the URL');
  rentalPaymentReady = true;
  assert.deepEqual(await resume(),{bookingId,paid:false,resumeUrl:url},'An unchanged saved session can resume once payment is ready again');
  for (const delta of [
    {status:'complete'}, {payment_intent:'pi_unknown'}, {payment_method_types:['card','revolut_pay']},
    {url:'https://checkout.stripe.com/c/pay/cs_test_foreign'}, {url:'https://example.invalid/c/pay/cs_test_existing'},
    {url:'invalid-url'}, {metadata:{...open.metadata,pendingAdditionId:'extra'}}, {expires_at:Math.floor(Date.now()/1000)-10},
  ]) {
    session = {...open,...delta};
    assert.equal((await resume()).resumeUrl,undefined);
  }
  session = open;
  for (const value of [null,{...verified,expectedAmountPence:11999},{...verified,agreementDocs:[]},{...verified,membershipAttached:true}]) {
    evidence = value;
    assert.equal((await resume()).resumeUrl,undefined);
  }
  evidence = verified;
  for (const changed of [null, {...verified,stockHoldFingerprint:'different-hold'}, {...verified,agreementName:'Different signer'}]) {
    let reads = 0;
    const changedReservation = {...ctx,runQuery:async (ref,args)=>{
      const current = await ctx.runQuery(ref,args);
      return ref==='bookings.openCheckoutResumeEvidence' && ++reads===2 ? changed : current;
    }};
    assert.deepEqual(await finalize.handler(changedReservation,{sessionId,resumeUnpaid:true}),{bookingId,paid:false,resumeReservationUnavailable:true},'An ended or changed exact reservation needs a separate receipt state');
  }
  for (const change of [{payment_intent:'pi_processing'}, {amount_total:11999}, {id:'cs_test_other'}]) {
    session = open;
    const changedDuringRefresh = { ...ctx, runAction: async (...args) => {
      await ctx.runAction(...args);
      session = {...open,...change};
    } };
    assert.equal((await finalize.handler(changedDuringRefresh,{sessionId,resumeUnpaid:true})).resumeUrl,undefined,'An intervening Stripe change cannot return the earlier URL');
  }
  session = open;
  assert.deepEqual(await finalize.handler({...ctx,runAction:async (...args)=>{
    await ctx.runAction(...args);
    rentalPaymentReady = false;
    session={...open,status:'complete',payment_status:'paid',payment_intent:'pi_fixture'};
    paymentIntent={...paymentIntent,status:'succeeded',amount_received:12000};
  },runMutation:async (ref,args)=>{
    assert.equal(ref,'bookings.recordPaidCheckoutReceipt');
    assert.equal(args.sessionId,sessionId);
    return {awaitingInventoryReview:true,localStockReview:true};
  }},{sessionId,resumeUnpaid:true}),{bookingId,paid:true,inventoryReview:true,originalRentalCheckout:true});
  session = open;
  rentalPaymentReady = true;
  assert.deepEqual(await finalize.handler({...ctx,runAction:async (...args)=>{
    await ctx.runAction(...args);
    rentalPaymentReady = false;
    session={...open,status:'expired'};
  },runMutation:async (ref,args)=>{
    assert.equal(ref,'bookings.expireUnpaidPending');
    assert.equal(args.sessionId,sessionId);
    return true;
  }},{sessionId,resumeUnpaid:true}),{bookingId:null,paid:false,expired:true,originalRentalCheckout:true});
  rentalPaymentReady = true;
  paymentIntent = {...paymentIntent,status:'processing',amount_received:0};
  session = open;
  accepting = false;
  assert.deepEqual(await resume(),{bookingId,paid:false,checkoutPaused:true});
  accepting = true;
  const stockChecksBeforeMissingReply = stockChecks.length;
  delete process.env.INBOUND_REPLY_ADDRESS;
  assert.deepEqual(await resume(),{bookingId,paid:false,checkoutPaused:true});
  assert.equal(stockChecks.length,stockChecksBeforeMissingReply,'A missing reply route never refreshes stock or exposes an unpaid link');
  process.env.INBOUND_REPLY_ADDRESS = 'gaffer@example.invalid';
  const replyRouteRemovedDuringRefresh = { ...ctx, runAction: async (...args) => {
    await ctx.runAction(...args);
    delete process.env.INBOUND_REPLY_ADDRESS;
  } };
  assert.deepEqual(await finalize.handler(replyRouteRemovedDuringRefresh,{sessionId,resumeUnpaid:true}),{bookingId,paid:false,checkoutPaused:true});
  process.env.INBOUND_REPLY_ADDRESS = 'gaffer@example.invalid';
  const pausedDuringRefresh = { ...ctx, runAction: async (...args) => {
    await ctx.runAction(...args);
    accepting = false;
  } };
  assert.deepEqual(await finalize.handler(pausedDuringRefresh,{sessionId,resumeUnpaid:true}),{bookingId,paid:false,checkoutPaused:true});
  accepting = true;
  refreshFails = true;
  await assert.rejects(resume(),/Fixture inventory unreachable/);
  const released = [];
  const expiredContext = { ...ctx, runMutation: async (ref,args) => {
    assert.equal(ref,'bookings.expireUnpaidPending');
    released.push(args);
    return true;
  } };
  const finish = () => finalize.handler(expiredContext,{sessionId});
  session = {...open,status:'expired',mode:'subscription',invoice:'in_processing',subscription:'sub_fixture'};
  assert.equal((await finish()).expired,undefined,'An invoice-backed payment cannot be inferred unpaid from a missing direct intent');
  invoice = {...invoice,status:'void'};
  assert.equal((await finish()).expired,undefined,'A still-open Invoice Payment keeps the hold even after the invoice is void');
  invoicePayments.data[0].status = 'canceled';
  invoicePayments.has_more = true;
  assert.equal((await finish()).expired,undefined,'A truncated history cannot prove release');
  invoicePayments.has_more = false;
  invoice.amount_paid = 50;
  assert.equal((await finish()).expired,undefined,'Any collected invoice amount still blocks release');
  invoice.amount_paid = 0;
  invoice.parent.subscription_details.subscription = 'sub_other';
  assert.equal((await finish()).expired,undefined,'An invoice for a different subscription cannot release stock');
  invoice.parent.subscription_details.subscription = 'sub_fixture';
  invoice.parent.subscription_details.metadata.bookingId = 'booking_other';
  assert.equal((await finish()).expired,undefined,'An invoice for a different booking cannot release stock');
  invoice.parent.subscription_details.metadata.bookingId = bookingId;
  assert.equal((await finish()).expired,true);
  assert.equal(released.pop().sessionId,sessionId);
  session = {...open,status:'expired',payment_intent:'pi_fixture'};
  assert.equal((await finish()).expired,undefined);
  for (const change of [{amount_received:1}, {amount:11999}, {metadata:{bookingId:'other'}}, {currency:'eur'}]) {
    paymentIntent = {...paymentIntent,status:'canceled',amount:12000,amount_received:0,currency:'gbp',metadata:{bookingId},...change};
    assert.equal((await finish()).expired,undefined);
  }
  assert.deepEqual(released,[],'Unresolved or foreign payment evidence cannot release stock');
  paymentIntent = {...paymentIntent,amount:12000,amount_received:0,currency:'gbp',metadata:{bookingId}};
  assert.equal((await finish()).expired,true);
  session = {...open,status:'expired',mode:'setup',payment_status:'no_payment_required',amount_total:null,setup_intent:'seti_fixture'};
  assert.equal((await finish()).expired,undefined);
  assert.equal(released.length,1);
  setupIntent = {...setupIntent,status:'canceled'};
  assert.equal((await finish()).expired,true);
  assert.equal(released.length,2);
  let closedReceipt = false;
  const fencedRelease = {
    ...ctx,
    runMutation: async () => { throw Error('Fixture stock lock'); },
    runQuery: async (ref,args) => {
      assert.equal(ref,'bookings.expiredCheckoutReleaseConfirmed');
      assert.deepEqual(args,{bookingId,sessionId});
      return closedReceipt;
    },
  };
  assert.equal((await finalize.handler(fencedRelease,{sessionId})).unpaidReleasePending,true);
  closedReceipt = true;
  assert.equal((await finalize.handler(fencedRelease,{sessionId})).expired,true);
  const cron = () => reconcilePendingPayments.handler({
    ...expiredContext,
    runQuery: async ref => {
      assert.equal(ref,'bookings.pendingCheckoutSessions');
      return {page:[{bookingId,sessionId,createdAt:Date.now()-3_600_000}],isDone:true};
    },
  },{});
  session = {...open,status:'expired',payment_intent:'pi_fixture'};
  paymentIntent = {...paymentIntent,status:'processing'};
  assert.equal((await cron()).expired,0);
  assert.equal(released.length,2);
  paymentIntent = {...paymentIntent,status:'canceled'};
  assert.equal((await cron()).expired,1);
  assert.equal(released.length,3);
  const webhook = (type, signed = true) => {
    const body = JSON.stringify({type,data:{object:{id:sessionId,metadata:{bookingId}}}});
    const sig = Stripe.webhooks.generateTestHeaderString({payload:body,secret:process.env.STRIPE_WEBHOOK_SECRET});
    return stripeWebhook.handler(expiredContext,{body,sig:signed?sig:'invalid'});
  };
  assert.equal(await webhook('checkout.session.expired',false),false);
  assert.equal(released.length,3);
  paymentIntent = {...paymentIntent,status:'processing'};
  assert.equal(await webhook('checkout.session.expired'),true);
  session = {...session,status:'complete'};
  assert.equal(await webhook('checkout.session.async_payment_failed'),true);
  assert.equal(released.length,3,'Neither signed event overrides an unresolved intent');
  paymentIntent = {...paymentIntent,status:'canceled'};
  assert.equal(await webhook('checkout.session.async_payment_failed'),true);
  assert.equal(released.length,4);
  assert.equal(released.at(-1).sessionStatus,'complete');
  session = {...session,status:'expired'};
  assert.equal(await webhook('checkout.session.expired'),true);
  assert.equal(released.length,5);
  assert.equal(released.at(-1).sessionStatus,'expired');
}

(async()=>{
  const expiredCalls=[],bookingCalls=[];
  const open={id:'cs-open',status:'open',payment_status:'unpaid'};
  assert.equal(checkoutSessionState(open),'open_unpaid');
  const expired=await expireUnpaidCheckoutSession({session:open,
    expireStripe:async id=>{expiredCalls.push(id);return {...open,status:'expired'};},
    retrieveStripe:async()=>{throw Error('expiry should succeed');},
    expireBooking:async id=>{bookingCalls.push(id);return true;},
  });
  assert.deepEqual(expired,{state:'expired_unpaid',session:{...open,status:'expired'},bookingExpired:true});
  assert.deepEqual(expiredCalls,['cs-open']);assert.deepEqual(bookingCalls,['cs-open']);

  const paidRace={id:'cs-open',status:'complete',payment_status:'paid',amount_total:12000,currency:'gbp'};
  const raced=await expireUnpaidCheckoutSession({session:open,
    expireStripe:async()=>paidRace,
    retrieveStripe:async()=>{throw Error('provider read is not needed after expiry succeeds');},
    expireBooking:async()=>{throw Error('an already-paid session must not be expired locally');},
  });
  assert.equal(raced.state,'paid');assert.equal(raced.session,paidRace);assert.equal(raced.bookingExpired,false);
  assert.equal(checkoutSessionState({id:'cs-already-paid',status:'complete',payment_status:'paid'}),'paid');
  for(const status of ['open','expired',null])assert.equal(checkoutSessionState({id:'cs-inconsistent',status,payment_status:'paid'}),'indeterminate');
  assert.equal(checkoutSessionState({id:'cs-zero-paid',status:'complete',payment_status:'no_payment_required'}),'paid');
  const openSetup={id:'cs-zero-setup',mode:'setup',status:'open',payment_status:'no_payment_required',amount_total:null};
  const expiredSetup={...openSetup,status:'expired'};
  const completedSetup={...openSetup,status:'complete',setup_intent:'seti-zero-setup'};
  assert.equal(checkoutSessionState(openSetup),'open_unpaid');
  assert.equal(checkoutSessionState(expiredSetup),'expired_unpaid');
  assert.equal(checkoutSessionState(completedSetup),'paid');
  for(const mode of ['payment','subscription']) {
    for(const session of [openSetup,expiredSetup]) {
      assert.equal(checkoutSessionState({...session,mode}),'indeterminate');
    }
  }
  const setupReleases=[];
  const expireSetup=await expireUnpaidCheckoutSession({session:openSetup,
    expireStripe:async id=>{assert.equal(id,openSetup.id);return expiredSetup;},
    retrieveStripe:async()=>{throw Error('Confirmed setup expiry needs no provider reread');},
    expireBooking:async (...args)=>{setupReleases.push(args);return true;},
  });
  assert.deepEqual(expireSetup,{state:'expired_unpaid',session:expiredSetup,bookingExpired:true});
  assert.deepEqual(setupReleases,[[openSetup.id,'expired','unpaid']]);
  const setupRace=await expireUnpaidCheckoutSession({session:openSetup,
    expireStripe:async()=>completedSetup,
    retrieveStripe:async()=>{throw Error('Confirmed setup completion needs no provider reread');},
    expireBooking:async()=>{throw Error('Completed setup must be reconciled, never expired');},
  });
  assert.deepEqual(setupRace,{state:'paid',session:completedSetup,bookingExpired:false});
  assert.equal(checkoutStartDestination({url:'https://checkout.example.test/session'}),'https://checkout.example.test/session');
  assert.equal(checkoutStartDestination({bookingId:'booking-fixture',alreadyPaid:true,sessionId:'cs-paid-race'}),'/checkout/success?session_id=cs-paid-race');
  assert.equal(checkoutStartDestination({bookingId:'booking-fixture',alreadyPaid:true,sessionId:'cs+paid/race'}),'/checkout/success?session_id=cs%2Bpaid%2Frace');

  let expiredBooking=false;
  const terminal=await expireUnpaidCheckoutSession({session:{id:'cs-expired',status:'expired',payment_status:'unpaid'},
    expireStripe:async()=>{throw Error('expired session should not be sent for expiry again');},
    retrieveStripe:async()=>{throw Error('expired session is already authoritative');},
    expireBooking:async()=>{expiredBooking=true;return true;},
  });
  assert.equal(terminal.state,'expired_unpaid');assert.equal(expiredBooking,true);

  let preserved=false;
  const processing=await expireUnpaidCheckoutSession({session:{id:'cs-processing',status:'complete',payment_status:'unpaid'},
    expireStripe:async()=>{throw Error('indeterminate completed session must not be expired');},
    retrieveStripe:async()=>{throw Error('no expiry attempt expected');},
    expireBooking:async()=>{preserved=true;return true;},
  });
  assert.equal(processing.state,'indeterminate');assert.equal(preserved,false);
  for(const response of [{id:'cs-other',status:'expired',payment_status:'unpaid'},{id:'cs-other',status:'complete',payment_status:'paid'}]){
    let touched=false;
    await assert.rejects(expireUnpaidCheckoutSession({session:open,expireStripe:async()=>response,retrieveStripe:async()=>{throw Error('unexpected');},expireBooking:async()=>{touched=true;return true;}}),/identity changed/);
    assert.equal(touched,false,'A mismatched provider session never changes the original booking');
  }
  let touched=false;
  await assert.rejects(expireUnpaidCheckoutSession({session:open,expireStripe:async()=>{throw Error('expiry race');},retrieveStripe:async()=>({id:'cs-other',status:'complete',payment_status:'paid'}),expireBooking:async()=>{touched=true;return true;}}),/identity changed/);
  assert.equal(touched,false,'A mismatched re-fetch never changes the original booking');
  await testOpenRentalResume();
  console.log('PASS checkout retry recovery: open unpaid expires, expiry race preserves completed payment, terminal unpaid releases only after provider state, processing remains untouched.');
})().catch(error=>{console.error(error);process.exitCode=1;});
