/** Exercise the real pending-payment reconciler with inert Stripe responses. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');

const refs = new Proxy({}, {get: (_, group) => new Proxy({}, {get: (_, name) => `${String(group)}:${String(name)}`})});
const registered = {action: x => x, internalAction: x => x, query: x => x, internalQuery: x => x, mutation: x => x, internalMutation: x => x};
const modules = new Map();
const sessions = {
  paid: {id:'paid',status:'complete',payment_status:'paid',payment_intent:'pi_paid',amount_total:10000,currency:'gbp'},
  verification: {id:'verification',status:'complete',payment_status:'paid',payment_intent:'pi_verification',amount_total:10000,currency:'gbp'},
  expired: {id:'expired',status:'expired',payment_status:'unpaid'},
  open: {id:'open',status:'open',payment_status:'unpaid'},
  processing: {id:'processing',status:'complete',payment_status:'unpaid'},
};
class FakeStripe {
  checkout = {sessions: {
    retrieve: async id => {if(id==='failed')throw Error('provider temporarily unavailable');return sessions[id];},
    expire: async id => id==='pickup-race'?({...sessions[id],status:'complete',payment_status:'paid'}):({...sessions[id],status:'expired'}),
  }};
  paymentIntents = {retrieve: async id => {
    const session=Object.values(sessions).find(row=>row.payment_intent===id);
    return {id,status:'succeeded',amount_received:session?.amount_total??0,currency:session?.currency??'gbp'};
  }};
}
function load(file) {
  const filename = path.resolve(root, file);
  if (modules.has(filename)) return modules.get(filename).exports;
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {module: ts.ModuleKind.CommonJS,target: ts.ScriptTarget.ES2020,esModuleInterop:true},
  }).outputText;
  const mod = {exports:{}};
  modules.set(filename,mod);
  const mocks = {'./_generated/server':registered,'./_generated/api':{internal:refs,api:refs},stripe:FakeStripe};
  try { new Function('require','module','exports',source)((name) => {
    if(name in mocks)return mocks[name];
    if(name.startsWith('.')){
      let target=path.resolve(path.dirname(filename),name);
      if(!path.extname(target)&&fs.existsSync(`${target}.ts`))target+='.ts';
      if(target.endsWith('.ts'))return load(path.relative(root,target));
      return require(target);
    }
    return require(name);
  },mod,mod.exports); } catch(error) { modules.delete(filename); throw error; }
  return mod.exports;
}
process.env.STRIPE_SECRET_KEY='sk_test_inert';
const {reconcilePendingPayments}=load('convex/checkout.ts');
const {createPending,recordPaidCheckoutReceipt,confirm,expireUnpaidPending,releaseExpiredHolds}=load('convex/bookings.ts');
const {expire:expireCredits}=load('convex/credits.ts');
const {IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION}=load('shared/rentalSecurity.ts');
const {agreementsForSecurityPolicy}=load('src/lib/legal.ts');

(async()=>{
  const now=Date.now();
  const pending=['paid','verification','expired','open','processing','failed','unbound'].map(id=>({
    bookingId:id,sessionId:id==='unbound'?null:id,createdAt:now-60*60*1000,
  }));
  for(const name of Object.keys(sessions))sessions[name].metadata={bookingId:name};
  const mutations=[];
  const ctx={
    runQuery: async ref=>{
      if(ref==='bookings:pendingCheckoutSessions')return {page:pending,isDone:true,continueCursor:''};
      if(ref==='bookings:holdContext'||ref==='savedCardState:context')return null;
      throw Error(`Unexpected query ${ref}`);
    },
    runAction: async ref=>{
      if(ref==='sync:syncHyggloReservations')return {checkedAt:now};
      throw Error(`Unexpected action ${ref}`);
    },
    runMutation: async (ref,args)=>{
      mutations.push({ref,args});
      if(ref==='bookings:recordPaidCheckoutReceipt')return {recorded:true,requiresSavedCard:false};
      if(ref==='bookings:confirm')return args.bookingId==='verification'?{awaitingVerification:true}:{already:false};
      if(ref==='bookings:expireUnpaidPending')return true;
      throw Error(`Unexpected mutation ${ref}`);
    },
  };
  const originalError=console.error;
  console.error=()=>{}; // provider outage is expected in this fixture
  let result;
  try{result=await reconcilePendingPayments.handler(ctx,{});}finally{console.error=originalError;}
  assert.deepEqual(result,{checked:7,confirmed:1,expired:3,failures:1});
  const continuation=[];
  await reconcilePendingPayments.handler({...ctx,runQuery:async ref=>ref==='bookings:pendingCheckoutSessions'?{page:[],isDone:false,continueCursor:'next-page'}:ctx.runQuery(ref),scheduler:{runAfter:async (...args)=>continuation.push(args)}},{});
  assert.deepEqual(continuation,[[0,'checkout:reconcilePendingPayments',{cursor:'next-page'}]],'pending checkouts schedule the remaining page instead of starving behind unresolved entries');
  assert.deepEqual(mutations.filter(m=>m.ref==='bookings:confirm').map(m=>m.args.bookingId),['paid','verification']);
  assert.deepEqual(mutations.filter(m=>m.ref==='bookings:recordPaidCheckoutReceipt').map(m=>m.args.bookingId),['paid','verification']);
  assert.equal(result.confirmed,1,'paid rentals still waiting for Didit are not counted as confirmed');
  assert.deepEqual(mutations.filter(m=>m.ref==='bookings:expireUnpaidPending').map(m=>m.args.bookingId),['expired','open','unbound']);
  assert.ok(!mutations.some(m=>['processing','failed'].includes(m.args.bookingId)));
  sessions.pickup={id:'pickup',status:'open',payment_status:'unpaid',metadata:{bookingId:'pickup'}};
  sessions['pickup-race']={id:'pickup-race',status:'open',payment_status:'unpaid',payment_intent:'pi_pickup_race',amount_total:10000,currency:'gbp',metadata:{bookingId:'pickup-race'}};
  const cutoffCtx={...ctx,runQuery:async(ref,args)=>ref==='bookings:pendingCheckoutSessions'?{page:[{bookingId:'pickup',sessionId:'pickup',createdAt:now,pickupAt:now},{bookingId:'pickup-race',sessionId:'pickup-race',createdAt:now,pickupAt:now}],isDone:true,continueCursor:''}:ctx.runQuery(ref,args)};
  assert.deepEqual(await reconcilePendingPayments.handler(cutoffCtx,{}),{checked:2,confirmed:1,expired:1,failures:0},'Cron fallback expires an elapsed unpaid pickup and reconciles a payment racing expiry');
  assert(mutations.some(m=>m.ref==='bookings:recordPaidCheckoutReceipt'&&m.args.bookingId==='pickup-race'));
  assert(!mutations.some(m=>m.ref==='bookings:expireUnpaidPending'&&m.args.bookingId==='pickup-race'));
  const raceSteps=[];
  sessions['pickup-race'].metadata.pendingAdditionId='addition-race';
  const paidRaceCtx={
    ...ctx,
    runQuery:async(ref,args)=>ref==='bookings:pendingCheckoutSessions'?{page:[{bookingId:'pickup-race',sessionId:'pickup-race',createdAt:now,pickupAt:now}],isDone:true,continueCursor:''}:ctx.runQuery(ref,args),
    runAction:async(ref,args)=>{
      if(ref==='rentalAdditions:finalizePaid'){
        raceSteps.push({ref,args});
        return {closed:false,status:'needs_review'};
      }
      return ctx.runAction(ref,args);
    },
    runMutation:async (ref,args)=>{
      raceSteps.push({ref,args});
      return ctx.runMutation(ref,args);
    },
  };
  assert.deepEqual(await reconcilePendingPayments.handler(paidRaceCtx,{}),{checked:1,confirmed:0,expired:0,failures:1});
  assert.deepEqual(raceSteps,[{ref:'rentalAdditions:finalizePaid',args:{id:'addition-race',sessionId:'pickup-race'}}]);
  delete sessions['pickup-race'].metadata.pendingAdditionId;
  assert.deepEqual(await reconcilePendingPayments.handler({
    ...paidRaceCtx,
    runMutation:async(ref,args)=>ref==='bookings:confirm'?{awaitingVerification:true}:ctx.runMutation(ref,args),
  },{}),{checked:1,confirmed:0,expired:0,failures:0},'A paid session discovered during expiry still waits for Didit');
  await assert.rejects(createPending.handler({db:{get:async()=>({email:'owner@example.invalid'}),query:()=>({withIndex:()=>({unique:async()=>null,first:async()=>null})})}},
    {customerEmail:'other@example.invalid',customerName:'Other Customer',phone:'+447700900123',fulfilment:'pickup',deliveryFee:0,
      creditAccountId:'owner-account',lineItems:[{listingId:'fixture-listing',title:'Fixture listing',qty:1,lineTotal:100,start:Math.floor((now+3*86400000)/86400000)*86400000,end:Math.floor((now+3*86400000)/86400000)*86400000+86400000}],
      subtotal:100,depositAmount:0,depositHoldAmount:0,total:100,expectedTotalDue:100,currency:'GBP',
      securityPolicyVersion:IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,savedCardLimit:0,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,
      agreementName:'Other Customer',agreementRequestId:'stripe-reconcile-foreign-customer-0001',
      agreementDocs:agreementsForSecurityPolicy(IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION).map(({kind,version})=>({kind,version}))}),/different customer/);

  // A credit valid when checkout began remains reserved even when the webhook
  // arrives just after its expiry; it is not silently given away as a discount.
  const booking={_id:'booking-credit',_creationTime:now-10000,status:'pending_payment',verificationProvider:'didit',stripeCheckoutSessionId:'cs-booking-credit',checkoutExpectedAmountPence:9000,
    idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:now-1000,diditDecisionAt:now-1000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},
    guestEmail:'owner@example.invalid',subtotal:100,total:90,depositAmount:0,creditApplied:10,pickupTime:'10:00',returnTime:'17:00'};
  const listingId='listing-credit',inventoryUnitId='unit-credit';
  const start=Math.floor((now+3*86400000)/86400000)*86400000,end=start+86400000;
  const line={listingId,qty:1,start,end,pickupTime:'10:00',returnTime:'17:00'};
  booking.lineItems=[line];
  booking.replacementValues=[{listingId,unitPence:40_000}];
  const stockWindow=load('convex/lib/stockWindows.ts').stockWindow(line,true);
  const allocationHold={_id:'hold-credit',bookingId:booking._id,listingId,inventoryUnitId,qty:1,status:'hold',source:'site',...stockWindow};
  const physicalFingerprint=JSON.stringify([String(inventoryUnitId),String(listingId),allocationHold.start,allocationHold.end,allocationHold.qty,true,allocationHold.turnaroundBufferMinutes??0]);
  const lineFingerprint=JSON.stringify([String(listingId),start,end,'10:00','17:00',1]);
  booking.stockHoldFingerprint=JSON.stringify({lines:[lineFingerprint],physical:[physicalFingerprint]});
  const listing={_id:listingId,title:'Credit fixture listing',active:true,components:[{inventoryUnitId,qty:1}]};
  const unit={_id:inventoryUnitId,name:'Credit fixture unit',active:true,quantityOwned:1};
  const credit={_id:'credit-1',accountId:'owner-account',createdAt:now-100000,
    expiresAt:now-5000,status:'active',remaining:10};
  const patches=[],queuedEmails=[],confirmedReservations=[],reminderPlans=[];
  let holdDeleted=false,reservationSerial=0;
  const account={_id:'owner-account',email:'owner@example.invalid',normalizedEmail:'owner@example.invalid',emailVerifiedAt:now-1000};
  const {belongsToRentalAccount}=load('convex/lib/rentalAccount.ts');
  assert.equal(belongsToRentalAccount(booking,{_id:account._id,email:account.email}),false,'unverified email cannot claim a legacy rental or its credit');
  assert.equal(belongsToRentalAccount(booking,account),true,'verified email can claim its legacy rental');
  // Model Convex's indexed async stream, including its equality constraints.
  // The stock path must not see the same hold once per status-index query.
  const reservationQuery = build => {
    const equals=[];
    const range={eq:(field,value)=>{equals.push([field,value]);return range;}};
    if(build)build(range);
    const select=()=>[...(holdDeleted?[]:[allocationHold]),...confirmedReservations]
      .filter(row=>equals.every(([field,value])=>row[field]===value));
    const query={collect:async()=>select(),first:async()=>select()[0]??null,unique:async()=>{const rows=select();assert(rows.length<=1);return rows[0]??null;},take:async limit=>select().slice(0,limit),order:()=>query,
      async *[Symbol.asyncIterator](){for(const row of select())yield row;}};
    return query;
  };
  const db={
    get:async id=>id==='booking-credit'?booking:id==='owner-account'?account:id===listingId?listing:id===inventoryUnitId?unit:id===allocationHold._id?(holdDeleted?null:allocationHold):confirmedReservations.find(row=>row._id===id)??null,
    query:table=>({withIndex:(index,build)=>table==='reservations'?reservationQuery(build):({collect:async()=>table==='credits'?[credit]:[],first:async()=>table==='accounts'?account:table==='rental_chat_reminder_plans'?reminderPlans[0]??null:null,unique:async()=>table==='accounts'?account:null,take:async()=>table==='credits'?[credit]:table==='normalized_account_email_migrations'?[{_id:'normalized-email-v1',key:'accounts-v1',complete:true}]:table==='accounts'&&index==='by_normalized_email'?[account]:[],order:()=>({take:async()=>[]})})}),
    patch:async(id,patch)=>{patches.push({id,patch});if(id===booking._id)Object.assign(booking,patch);if(id===credit._id)Object.assign(credit,patch);if(id===allocationHold._id)Object.assign(allocationHold,patch);const reminder=reminderPlans.find(row=>row._id===id);if(reminder)Object.assign(reminder,patch);},
    delete:async id=>{if(id===allocationHold._id)holdDeleted=true;},
    insert:async(table,value)=>{if(table==="admin_notifications")return "notification-fixture";if(table==="rental_email_deliveries"){queuedEmails.push(value);return "delivery-fixture";}if(table==='rental_chat_reminder_plans'){const row={_id:'reminder-plan-fixture',...value};reminderPlans.push(row);return row._id;}assert.equal(table,"reservations");const row={_id:`reservation-${++reservationSerial}`,...value};confirmedReservations.push(row);return row._id;},
  };
  const bookingCtx={db,scheduler:{runAfter:async()=>{}}};
  const {assertPhysicalRentalInventory}=load('convex/lib/rentalInventory.ts');
  const competitor={_id:'competing-reservation',inventoryUnitId,listingId,bookingId:'other-booking',qty:1,status:'confirmed',source:'site',...stockWindow};
  const otherUnit={...competitor,_id:'other-unit-reservation',inventoryUnitId:'another-unit'};
  const cancelled={...competitor,_id:'cancelled-reservation',status:'cancelled'};
  confirmedReservations.push(otherUnit,cancelled);
  await assertPhysicalRentalInventory(bookingCtx,[{inventoryUnitId,...line}],booking._id);
  confirmedReservations.push(competitor);
  await assert.rejects(assertPhysicalRentalInventory(bookingCtx,[{inventoryUnitId,...line}],booking._id),/already reserved/,
    'a real overlapping confirmed reservation still blocks this checkout');
  confirmedReservations.length=0;
  const creditReceipt = await recordPaidCheckoutReceipt.handler(bookingCtx,{bookingId:'booking-credit',sessionId:'cs-booking-credit',paymentIntentId:'pi_paid',amountTotalPence:9000,currency:'GBP',paymentStatus:'paid'});
  const creditConfirmation = await confirm.handler(bookingCtx,{bookingId:'booking-credit',paymentIntentId:'pi_paid'});
  assert.equal(booking.status,'confirmed',JSON.stringify({creditReceipt,creditConfirmation,issue:booking.verificationConfirmationIssue}));
  assert.equal(reminderPlans.length,1,'confirmation queues one durable reminder plan despite repeated sync requests');
  assert.ok(patches.some(p=>p.id==='credit-1'&&p.patch.remaining===0&&p.patch.status==='spent'));
  assert.deepEqual(queuedEmails.map(x=>x.kind),["verification"],
    'A verified paid rental gets one confirmation email carrying invoice/pickup details, not duplicate payment/receipt messages');
  booking.status='confirmed';
  assert.equal(await expireUnpaidPending.handler(bookingCtx,{bookingId:'booking-credit'}),false);

  const hold={_id:'hold-1',bookingId:'booking-credit',status:'hold',holdExpiresAt:now-1000};
  booking.status='pending_payment';
  let deleted=false;
  const holdCtx={db:{
    get:async id=>id===hold._id?hold:db.get(id),
    query:()=>({withIndex:()=>({paginate:async()=>({page:[hold],isDone:true,continueCursor:''})})}),
    delete:async()=>{deleted=true;},
  }};
  assert.deepEqual(await releaseExpiredHolds.handler(holdCtx,{}),{released:0});
  assert.equal(deleted,false,'pending payment keeps the physical stock hold');
  let pendingCreditBooking=true;
  const expiryPatches=[];
  let expiryState=null;
  const expiryCtx={db:{
    get:async()=>({email:'owner@example.invalid'}),
    query:table=>({withIndex:()=>({
      unique:async()=>table==='credit_expiry_state'?expiryState:null,
      paginate:async()=>({page:table==='credits'?[credit]:[],isDone:true,continueCursor:'done'}),
      take:async()=>table==='bookings'&&pendingCreditBooking?[booking]:[],
      collect:async()=>table==='credits'?[credit]:table==='bookings'&&pendingCreditBooking?[booking]:[],
    })}),
    insert:async(table,value)=>{assert.equal(table,'credit_expiry_state');expiryState={...value,_id:'expiry-state'};return expiryState._id;},
    patch:async(id,patch)=>{if(id==='expiry-state')Object.assign(expiryState,patch);else expiryPatches.push({id,patch});},
  }};

  assert.deepEqual(await expireCredits.handler(expiryCtx,{}),{expired:0});
  pendingCreditBooking=false;
  assert.deepEqual(await expireCredits.handler(expiryCtx,{}),{expired:1});
  assert.deepEqual(expiryPatches,[{id:'credit-1',patch:{status:'expired'}}]);
  console.log('PASS: paid sessions confirmed, terminal unpaid sessions expired, processing/outage sessions preserved.');
})().catch(error=>{console.error(error);process.exitCode=1;});
