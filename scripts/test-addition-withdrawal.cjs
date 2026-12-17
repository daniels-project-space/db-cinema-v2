const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN='withdrawal-fixture-owner';process.env.STRIPE_SECRET_KEY='sk_test_fixture';process.env.STRIPE_WEBHOOK_SECRET='whsec_fixture';
let refundCreates=0,refundStatus='pending',lostResponse=false,providerFailure=false,refundMutation=null,hideRefunds=false;
const sessions=new Map(),refunds=new Map(),refundKeys=new Map(),refundParams=new Map(),partialRefunds=new Map(),intents=new Map(),cancels=[],subscriptions=new Map();let subscriptionCancels=0,loseCancellation=false,failCancellation=false,unconfirmedCancellation=false;
const securityKeys=new Map(),runningSecurity=new Set();let securityCreates=0,securityBarrier=null,securityStarted=null,securityLoseResponse=false;
class Stripe{
 webhooks={constructEvent:(body,signature,secret)=>{assert.equal(signature,'fixture-signature');assert.equal(secret,'whsec_fixture');return JSON.parse(body)}};
 subscriptions={retrieve:async id=>{assert(subscriptions.has(id));return subscriptions.get(id)},cancel:async(id,p)=>{assert.deepEqual(p,{invoice_now:false,prorate:false});subscriptionCancels++;if(failCancellation)throw Error("Cancellation unavailable");const sub=subscriptions.get(id);if(!unconfirmedCancellation)sub.status="canceled";if(loseCancellation){loseCancellation=false;throw Error("Accepted cancellation response lost")}return sub}};
 checkout={sessions:{retrieve:async id=>{assert(sessions.has(id));return sessions.get(id)},expire:async id=>{const s=sessions.get(id);s.status='expired';return s},list:async()=>({data:[...sessions.values()],has_more:false})}};
 refunds={list:async function*({payment_intent}){if(providerFailure)throw Error('Provider unavailable');if(!hideRefunds)for(const r of refunds.values())if(r.payment_intent===payment_intent)yield r},retrieve:async id=>{if(providerFailure)throw Error('Provider unavailable');const r=refunds.get(id);assert(r);return refundMutation?refundMutation({...r}):r},create:async(p,o)=>{assert.equal(o.idempotencyKey,`dbc-addition-withdraw-${p.metadata.rentalAdditionWithdrawalId}`);if(refundKeys.has(o.idempotencyKey)){assert.deepEqual(p,refundParams.get(o.idempotencyKey));return refunds.get(refundKeys.get(o.idempotencyKey))}const session=[...sessions.values()].find(s=>s.payment_intent===p.payment_intent),remaining=session.amount_total-(partialRefunds.get(p.payment_intent)??0);if(p.amount!==undefined&&p.amount>remaining)throw Error('Refund amount exceeds remaining charge');refundCreates++;const r={id:'re_withdraw_'+refundCreates,payment_intent:p.payment_intent,currency:'gbp',amount:p.amount??remaining,status:refundStatus,metadata:p.metadata};refunds.set(r.id,r);refundKeys.set(o.idempotencyKey,r.id);refundParams.set(o.idempotencyKey,p);if(lostResponse){lostResponse=false;throw Error('Accepted refund response lost')}return r}};
 paymentIntents={retrieve:async id=>intents.get(id),list:async function*({customer}){for(const intent of intents.values())if(intent.customer===customer)yield intent},create:async(p,o)=>{assert(o.idempotencyKey.startsWith('dbc-addition-security-'));if(runningSecurity.has(o.idempotencyKey))throw Error('Security request is still running');if(securityKeys.has(o.idempotencyKey))return intents.get(securityKeys.get(o.idempotencyKey));runningSecurity.add(o.idempotencyKey);try{if(securityBarrier){securityStarted();await securityBarrier;securityBarrier=null}securityCreates++;const id='pi_security_'+securityCreates,intent={...p,id,status:'requires_capture',latest_charge:{payment_method_details:{card:{capture_before:Math.floor(Date.now()/1000)+7*86400}}}};intents.set(id,intent);securityKeys.set(o.idempotencyKey,id);if(securityLoseResponse){securityLoseResponse=false;throw Error('Accepted security response lost')}return intent}finally{runningSecurity.delete(o.idempotencyKey)}},cancel:async(id,_a,o)=>{assert(o.idempotencyKey);cancels.push(id);intents.get(id).status='canceled';return intents.get(id)}};
}
h.setMock('stripe',{__esModule:true,default:Stripe});const state=h.load('convex/rentalAdditionState.ts'),payments=h.load('convex/rentalAdditions.ts'),bookings=h.load('convex/bookings.ts'),availability=h.load('convex/availability.ts');const modules={rentalAdditionState:state,rentalAdditions:payments,accounts:h.load("convex/accounts.ts"),membershipBenefits:h.load("convex/membershipBenefits.ts")};const jobs=[];
const ctx={db:h.db,scheduler:{runAfter:async(...a)=>jobs.push(a)},runQuery:async(ref,a)=>{const[m,f]=ref.split('.');return modules[m][f].handler(ctx,a)},runMutation:async(ref,a)=>{if(ref==='adminAuth.assertAdminInternal'){assert.equal(a.token,process.env.ADMIN_TOKEN);return}const[m,f]=ref.split('.');return modules[m][f].handler(ctx,a)},runAction:async(ref,a)=>{const[m,f]=ref.split('.');return modules[m][f].handler(ctx,a)}};
const checkout=h.load('convex/checkout.ts'),securityPolicy=h.load('shared/rentalSecurity.ts');
const account=h.put('accounts',{email:'withdrawal@qa.invalid',normalizedEmail:'withdrawal@qa.invalid',emailVerifiedAt:Date.now()});h.put('normalized_account_email_migrations',{key:'accounts-v1',complete:true});h.put('sessions',{accountId:account._id,token:'renter',expiresAt:Date.now()+10*86400000});const unit=h.put('inventory_units',{quantityOwned:1,name:'Camera'}),listing=h.put('listings',{title:'Camera',active:true,components:[{inventoryUnitId:unit._id,qty:1}],pricing:{daily:20}});const start=new Date().setUTCHours(0,0,0,0)+10*86400000,end=start+86400000;
function fixture(paid=true){const b=h.put('bookings',{guestEmail:account.email,status:'confirmed',lineItems:[],total:80,subtotal:50,depositAmount:30});const r=h.put('rental_additions',{bookingId:b._id,requestId:'withdrawal-'+b._id,listingId:listing._id,title:'Camera',qty:1,start,end,lineTotal:20,securityCharge:10,holdTotal:0,status:'awaiting_payment',createdAt:Date.now(),updatedAt:Date.now(),paymentUrl:'https://fixture.invalid/pay'});b.activeAdditionId=r._id;r.sessionId='cs_test_'+r._id;const session={id:r.sessionId,url:`https://checkout.stripe.com/c/pay/${r.sessionId}`,mode:'payment',status:paid?'complete':'open',payment_status:paid?'paid':'unpaid',currency:'gbp',amount_total:3000,payment_intent:paid?'pi_'+r._id:null,metadata:{rentalAdditionId:r._id,additionBookingId:b._id}};sessions.set(session.id,session);if(paid)intents.set(session.payment_intent,{id:session.payment_intent,status:'succeeded',amount_received:3000,currency:'gbp'});const hold=h.put('reservations',{bookingId:b._id,inventoryUnitId:unit._id,listingId:listing._id,externalRef:`addition:${r._id}`,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:Date.now()-1});return {b,r,session,hold}}
function prepareUnfundedDraft(x,duePence=11000){
  x.b.status='pending_payment';x.b.stripeCheckoutSessionId=x.session.id;
  Object.assign(x.r,{draftReplacement:true,baseTotal:x.b.total,baseSecurity:x.b.depositAmount,cardDuePence:duePence,creditAppliedPence:0,
    draftFundingPreflight:{version:1,amountTotalPence:duePence,creditAppliedPence:0,createdAt:Date.now(),sessionId:x.session.id}});
  x.session.metadata={bookingId:x.b._id,pendingAdditionId:x.r._id};x.session.amount_total=duePence;
  if(x.session.payment_intent)intents.get(x.session.payment_intent).amount_received=duePence;
  return x;
}
const withdraw=x=>payments.withdrawByOwner.handler(ctx,{token:process.env.ADMIN_TOKEN,id:x.r._id});
(async()=>{
 {
  const blocked=fixture(false);blocked.b.status='pending_payment';blocked.b.accountId=account._id;blocked.b.creditApplied=10;blocked.b.savedCardLimit=0;blocked.b.depositAmount=50;blocked.b.securityPolicyVersion=securityPolicy.REFUNDABLE_DEPOSIT_POLICY_VERSION;blocked.b.stripeCheckoutSessionId=blocked.session.id;
  Object.assign(blocked.r,{draftReplacement:true,securityCharge:0,baseSessionId:blocked.session.id,baseTotal:blocked.b.total,baseSecurity:blocked.b.depositAmount,sessionId:undefined,status:'prepared',reason:'fixture',requestIdentityVersion:1,requestedComplimentary:false,securityPolicyVersion:securityPolicy.REFUNDABLE_DEPOSIT_POLICY_VERSION,priorSavedCardLimit:0,proposedSavedCardLimit:0,customerAcceptedAt:Date.now(),customerAccountId:account._id,customerConsentText:h.load("shared/savedCardSecurity.ts").securityAmendmentConsentText(0,50,0,blocked.r.baseSecurity??blocked.b.depositAmount,securityPolicy.REFUNDABLE_DEPOSIT_POLICY_VERSION)});
  await assert.rejects(state.markSessionCreation.handler(ctx,{id:blocked.r._id,creditOptIn:false,creditAppliedPence:0}),/(account-credit review|Incomplete booking funding)/i);
  assert.equal(blocked.r.sessionCreationPending,undefined);
  await assert.rejects(payments.start.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:blocked.b._id,requestId:blocked.r.requestId,listingId:listing._id,qty:1,reason:'fixture'}),/(account-credit review|Incomplete booking funding)/i);
  await assert.rejects(payments.acceptEquipmentSecurity.handler(ctx,{token:'renter',bookingId:blocked.b._id,additionId:blocked.r._id,expectedDeposit:50,expectedLimit:0,expectedTerms:JSON.stringify([blocked.r.baseSecurity,50,0,0,blocked.r.securityPolicyVersion]),confirmed:true}),/Incomplete booking funding/i);
  assert.equal(blocked.session.status,'open','Blocked replacement must not expire the original checkout');
  const customer=await state.customerState.handler(ctx,{token:'renter',bookingId:blocked.b._id});assert.equal(customer.url,null,'An already-saved unsafe replacement URL is not offered again');
  await h.db.delete(blocked.hold._id);blocked.r.status='expired';blocked.b.status='cancelled';blocked.b.creditApplied=undefined;
 }
 {
  const stale=fixture(false);
  Object.assign(stale.b,{accountId:account._id,securityPolicyVersion:securityPolicy.REFUNDABLE_DEPOSIT_POLICY_VERSION,savedCardLimit:200});
  Object.assign(stale.r,{securityPolicyVersion:stale.b.securityPolicyVersion,customerAccountId:account._id,customerAcceptedAt:Date.now(),baseSecurity:30,priorSavedCardLimit:90,proposedSavedCardLimit:250});
  await withdraw(stale);
  assert.equal(stale.session.status,'expired','A withdrawn bound session still closes at Stripe when consent is stale');
  assert.equal(stale.r.status,'expired');
 }
 for(const corruption of [intent=>intent.status='processing',intent=>intent.amount_received=2999,intent=>intent.currency='usd']){
   const invalid=fixture(),intent=intents.get(invalid.session.payment_intent),before=refundCreates;corruption(intent);
   await assert.rejects(payments.finalizePaid.handler(ctx,{id:invalid.r._id,sessionId:invalid.session.id}),/payment amount or currency/);
   assert.equal(invalid.r.paymentIntentId,undefined);assert.equal(invalid.r.status,'awaiting_payment');
   await assert.rejects(withdraw(invalid),/payment amount or currency/);
   assert.equal(invalid.r.paymentIntentId,undefined);assert.equal(refundCreates,before);assert(await h.db.get(invalid.hold._id));
   await h.db.delete(invalid.hold._id);invalid.r.status='expired';
 }
 for(const draft of [false,true])for(const corruption of ['booking','addition','mode','amount']){
   const invalid=fixture(),before=refundCreates;
   if(draft)prepareUnfundedDraft(invalid);
   else invalid.session.metadata={rentalAdditionId:invalid.r._id,additionBookingId:invalid.b._id,bookingId:invalid.b._id,pendingAdditionId:invalid.r._id};
   if(corruption==='booking')invalid.session.metadata[draft?'bookingId':'additionBookingId']='foreign';
   if(corruption==='addition')invalid.session.metadata[draft?'pendingAdditionId':'rentalAdditionId']='foreign';
   if(corruption==='mode')invalid.session.mode='subscription';
   if(corruption==='amount')invalid.session.amount_total=2999;
   await assert.rejects(payments.finalizePaid.handler(ctx,{id:invalid.r._id,sessionId:invalid.session.id}),/identity or mode|amount/);
   await assert.rejects(withdraw(invalid),/identity or mode|saved order/);
   assert.equal(invalid.r.paymentIntentId,undefined);assert.equal(refundCreates,before);assert(await h.db.get(invalid.hold._id));
   await h.db.delete(invalid.hold._id);invalid.r.status='expired';
 }
 {
  const draft=prepareUnfundedDraft(fixture()),before=refundCreates,originalRunMutation=ctx.runMutation;
  const baseHold=h.put('reservations',{bookingId:draft.b._id,inventoryUnitId:unit._id,listingId:listing._id,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:Date.now()-1}),{reservationOccupancy}=h.load('convex/lib/reservationOccupancy.ts');
  assert.equal(await reservationOccupancy(ctx,baseHold),null);
  ctx.runMutation=async(ref,args)=>{if(ref==='rentalAdditionState.apply')throw Error('simulated crash after payment receipt');return originalRunMutation(ref,args)};
  try{for(let attempt=0;attempt<2;attempt++)await assert.rejects(payments.finalizePaid.handler(ctx,{id:draft.r._id,sessionId:draft.session.id}),/simulated crash/)}finally{ctx.runMutation=originalRunMutation}
  assert.equal(draft.r.draftPaymentReceipt.sessionId,draft.session.id);assert.equal(draft.r.draftPaymentReceipt.paymentIntentId,draft.session.payment_intent);assert(await reservationOccupancy(ctx,baseHold));assert(await reservationOccupancy(ctx,draft.hold));
  assert.equal(draft.b.checkoutPaidAt,undefined);assert.equal(refundCreates,before);assert.equal(draft.r.recoveryNeedsReview,undefined);
  await assert.rejects(state.markPaid.handler(ctx,{id:draft.r._id,paymentIntentId:draft.session.payment_intent,amountPence:11000,receiptSessionId:'cs_wrong'}),/session mismatch/);
  await h.db.delete(baseHold._id);await h.db.delete(draft.hold._id);draft.r.status='expired';draft.b.status='cancelled';draft.b.creditApplied=undefined;
 }
 {
  const draft=prepareUnfundedDraft(fixture()),before=refundCreates;
  const baseHold=h.put('reservations',{bookingId:draft.b._id,inventoryUnitId:unit._id,listingId:listing._id,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:Date.now()-1}),{reservationOccupancy}=h.load('convex/lib/reservationOccupancy.ts');
  providerFailure=true;try{await assert.rejects(withdraw(draft),/Provider unavailable/)}finally{providerFailure=false}
  assert.equal(draft.r.draftPaymentReceipt.sessionId,draft.session.id);assert(draft.r.withdrawalRequestedAt);assert(await reservationOccupancy(ctx,baseHold));assert(await reservationOccupancy(ctx,draft.hold));assert.equal(refundCreates,before);
  await h.db.delete(baseHold._id);await h.db.delete(draft.hold._id);draft.r.status='expired';draft.b.status='cancelled';
 }
 {
  const draft=prepareUnfundedDraft(fixture(false),0),before=refundCreates,originalRunMutation=ctx.runMutation;draft.session.mode='subscription';
  Object.assign(draft.b,{accountId:account._id,creditApplied:80});Object.assign(draft.r,{membershipCheckoutId:'membership-fixture'});Object.assign(draft.session,{status:'complete',payment_status:'no_payment_required',amount_total:0});
  const baseHold=h.put('reservations',{bookingId:draft.b._id,inventoryUnitId:unit._id,listingId:listing._id,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:Date.now()-1}),{reservationOccupancy}=h.load('convex/lib/reservationOccupancy.ts');
  assert.equal(await reservationOccupancy(ctx,baseHold),null);
  ctx.runMutation=async(ref,args)=>{if(ref==='rentalAdditionState.apply')throw Error('simulated zero-due processing crash');return originalRunMutation(ref,args)};
  try{for(let attempt=0;attempt<2;attempt++)await assert.rejects(payments.finalizePaid.handler(ctx,{id:draft.r._id,sessionId:draft.session.id}),/simulated zero-due processing crash/)}finally{ctx.runMutation=originalRunMutation}
  assert.equal(draft.r.draftPaymentReceipt.paymentStatus,'no_payment_required');assert.equal(draft.r.draftPaymentReceipt.paymentIntentId,undefined);assert(await reservationOccupancy(ctx,baseHold));assert(await reservationOccupancy(ctx,draft.hold));assert.equal(draft.b.checkoutPaidAt,undefined);assert.equal(refundCreates,before);
  assert.equal(await state.markZeroDraftReceipt.handler(ctx,{id:draft.r._id,sessionId:'cs_wrong'}),false);assert.equal(draft.r.draftPaymentReceipt.sessionId,draft.session.id);
  await h.db.delete(baseHold._id);await h.db.delete(draft.hold._id);draft.r.status='expired';draft.b.status='cancelled';draft.b.creditApplied=undefined;
 }
 const replay=fixture();replay.r.status='applied_draft';intents.get(replay.session.payment_intent).status='processing';
 await assert.rejects(payments.finalizePaid.handler(ctx,{id:replay.r._id,sessionId:replay.session.id}),/payment amount or currency/);
 await h.db.delete(replay.hold._id);replay.r.status='expired';
 {
 const paid=prepareUnfundedDraft(fixture()),zero=prepareUnfundedDraft(fixture(false),0),calls=[],originalRunAction=ctx.runAction,before=refundCreates;
  for(const item of [paid,zero])item.r.createdAt=Date.now()-25*3600000;
  zero.r.membershipCheckoutId='membership-fixture';zero.session.mode='subscription';zero.session.status='complete';zero.session.payment_status='no_payment_required';zero.session.amount_total=0;
  ctx.runAction=async(ref,args)=>{if(ref==='checkout.finalize'){calls.push(args.sessionId);return {paid:true}}return originalRunAction(ref,args)};
  try{await payments.reconcile.handler(ctx,{});assert.deepEqual(new Set(calls),new Set([paid.session.id,zero.session.id]));assert.equal(refundCreates,before,'A delayed paid or zero-due draft is never withdrawn because of age');assert.equal(paid.r.withdrawalRequestedAt,undefined);assert.equal(zero.r.withdrawalRequestedAt,undefined)}finally{ctx.runAction=originalRunAction;for(const item of [paid,zero]){await h.db.delete(item.hold._id);item.r.status='expired';item.b.status='cancelled'}}
 }
 for(const credit of [10,80]){
   const paidDraft=prepareUnfundedDraft(fixture()),before=refundCreates;Object.assign(paidDraft.b,{accountId:account._id,creditApplied:credit});
   await assert.rejects(payments.finalizePaid.handler(ctx,{id:paidDraft.r._id,sessionId:paidDraft.session.id}),/(credit allocation needs reconciliation|Incomplete booking funding)/i);
   assert.equal(paidDraft.r.status,'paid');assert.equal(paidDraft.r.paymentIntentId,paidDraft.session.payment_intent);assert.equal(paidDraft.r.recoveryNeedsReview,true);assert.equal(paidDraft.b.lineItems.length,0);assert.equal(refundCreates,before,'Unsupported paid credit draft must not auto-refund');
   assert.equal(await state.markPaidDraftCreditReview.handler(ctx,{id:paidDraft.r._id,sessionId:paidDraft.session.id,paymentIntentId:'pi_wrong',amountTotalPence:11000,paymentStatus:'paid'}),false);
   await assert.rejects(payments.finalizePaid.handler(ctx,{id:paidDraft.r._id,sessionId:paidDraft.session.id}),/(credit allocation needs reconciliation|Incomplete booking funding)/i);assert.equal((h.tables.get('admin_notifications')??[]).filter(row=>row.eventKey===`paid-draft-credit-review:${paidDraft.r._id}`).length,1,'Paid credit review alerts only once');
   await h.db.delete(paidDraft.hold._id);paidDraft.r.status='expired';paidDraft.b.status='cancelled';paidDraft.b.creditApplied=undefined;
 }
 {
  const zero=prepareUnfundedDraft(fixture(false),0),before=refundCreates;zero.session.mode='subscription';
  Object.assign(zero.b,{accountId:account._id,creditApplied:80});
  Object.assign(zero.r,{membershipCheckoutId:'membership-fixture',creditOptIn:true,creditAppliedPence:11000,createdAt:Date.now()-25*3600000,
    draftFundingPreflight:{version:1,amountTotalPence:0,creditAppliedPence:11000,createdAt:Date.now(),sessionId:zero.session.id}});
  Object.assign(zero.session,{metadata:{...zero.session.metadata,cardDuePence:'0',creditAppliedPence:'11000'},status:'complete',payment_status:'no_payment_required',amount_total:0});
  for(let attempt=0;attempt<2;attempt++)await assert.rejects(payments.finalizePaid.handler(ctx,{id:zero.r._id,sessionId:zero.session.id}),/(credit allocation needs reconciliation|Incomplete booking funding|paid draft payment binding needs reconciliation)/i);
   assert.equal(zero.r.recoveryNeedsReview,true);assert.equal(zero.r.paymentIntentId,undefined);assert.equal(zero.r.draftPaymentReceipt.paymentStatus,'no_payment_required');assert.equal(zero.r.draftPaymentReceipt.paymentIntentId,undefined,'A zero-payment session is never forged into a paid-intent marker');assert.equal(zero.b.lineItems.length,0);assert.equal(refundCreates,before);
   assert.equal((h.tables.get('admin_notifications')??[]).filter(row=>row.eventKey===`paid-draft-credit-review:${zero.r._id}`).length,1);
   await h.db.delete(zero.hold._id);zero.r.status='expired';zero.b.status='cancelled';zero.b.creditApplied=undefined;
 }
 for(const paid of [true,false]){
   const draft=prepareUnfundedDraft(fixture(paid),paid?11000:0),before=refundCreates;
   Object.assign(draft.b,{accountId:account._id,creditApplied:80});
   Object.assign(draft.r,{createdAt:Date.now()-25*3600000});
   if(paid)draft.r.recoveryNeedsReview=true;
   else{
     Object.assign(draft.r,{membershipCheckoutId:'membership-fixture',creditOptIn:true,creditAppliedPence:11000,
       draftFundingPreflight:{version:1,amountTotalPence:0,creditAppliedPence:11000,createdAt:Date.now(),sessionId:draft.session.id}});
     Object.assign(draft.session,{mode:'subscription',metadata:{...draft.session.metadata,cardDuePence:'0',creditAppliedPence:'11000'},status:'complete',payment_status:'no_payment_required',amount_total:0});
   }
   const baseHold=h.put('reservations',{bookingId:draft.b._id,inventoryUnitId:unit._id,listingId:listing._id,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:Date.now()-1});
   const {reservationOccupancy}=h.load('convex/lib/reservationOccupancy.ts');
   assert.equal(await reservationOccupancy(ctx,baseHold),null);assert(await reservationOccupancy(ctx,draft.hold),'An expired addition hold remains occupied while its payment is unresolved');
   const body=JSON.stringify({id:`evt_${draft.r._id}`,type:'checkout.session.completed',data:{object:draft.session}});
   for(let attempt=0;attempt<2;attempt++)await assert.rejects(checkout.stripeWebhook.handler(ctx,{body,sig:'fixture-signature'}),/(credit allocation needs reconciliation|saved-credit preflight|paid draft payment binding needs reconciliation|Incomplete booking funding)/i);
   assert.equal(draft.r.recoveryNeedsReview,true);assert.equal(draft.b.lineItems.length,0);assert.equal(refundCreates,before);
   assert(await reservationOccupancy(ctx,baseHold),'The verified replacement checkout retains the base hold during credit review');
   assert(await reservationOccupancy(ctx,draft.hold),'The verified replacement checkout retains the addition hold during credit review');
   assert.equal(draft.b.checkoutPaidAt,undefined,'Credit review must not mark the booking paid or confirmed');
   draft.b.status='pending_verification';assert(await reservationOccupancy(ctx,baseHold),'An expired base hold stays occupied after a verification state transition');assert(await reservationOccupancy(ctx,draft.hold));
   draft.b.status='pending_payment';draft.r.withdrawalRequestedAt=Date.now();assert(await reservationOccupancy(ctx,baseHold),'A withdrawal request alone does not establish refund or release');assert(await reservationOccupancy(ctx,draft.hold));delete draft.r.withdrawalRequestedAt;
   draft.b.stripeCheckoutSessionId='cs_wrong';assert.equal(await reservationOccupancy(ctx,baseHold),null,'A receipt for a different checkout cannot bind the hold');draft.b.stripeCheckoutSessionId=draft.session.id;
   assert.equal((h.tables.get('admin_notifications')??[]).filter(row=>row.eventKey===`paid-draft-credit-review:${draft.r._id}`).length,1);
   await h.db.delete(baseHold._id);await h.db.delete(draft.hold._id);draft.r.status='expired';draft.b.status='cancelled';draft.b.creditApplied=undefined;
 }
 {
  const paidDraft=fixture(),draftUnit=h.put('inventory_units',{name:'Draft camera',quantityOwned:2}),draftListing=h.put('listings',{title:'Draft camera',active:true,depositAmount:100,components:[{inventoryUnitId:draftUnit._id,qty:1}]});
  await h.db.delete(paidDraft.hold._id);Object.assign(paidDraft.b,{status:'pending_payment',stripeCheckoutSessionId:paidDraft.session.id,currency:'GBP',checkoutExpectedAmountPence:8000,lineItems:[{listingId:draftListing._id,title:'Draft camera',start,end,qty:1,lineTotal:50}]});Object.assign(paidDraft.r,{draftReplacement:true,baseTotal:80,baseSecurity:30,listingId:draftListing._id,title:'Draft camera'});
  h.putFreshSharedStock();await bookings.placeHolds.handler(ctx,{bookingId:paidDraft.b._id,ttlMs:60000});await h.db.insert('reservations',{bookingId:paidDraft.b._id,listingId:draftListing._id,inventoryUnitId:draftUnit._id,start,end,qty:1,status:'hold',source:'site',externalRef:`addition:${paidDraft.r._id}`,holdExpiresAt:Date.now()+60000});
  paidDraft.session.amount_total=11000;paidDraft.session.metadata={bookingId:paidDraft.b._id,pendingAdditionId:paidDraft.r._id};intents.get(paidDraft.session.payment_intent).amount_received=11000;paidDraft.r.createdAt=Date.now()-25*3600000;
  const refundCount=refundCreates,jobCount=jobs.length,messageCount=(h.tables.get('messages')??[]).length;
  assert.equal((await payments.finalizePaid.handler(ctx,{id:paidDraft.r._id,sessionId:paidDraft.session.id})).status,'draft_applied');
  assert.equal((await payments.finalizePaid.handler(ctx,{id:paidDraft.r._id,sessionId:paidDraft.session.id})).status,'draft_applied','A verified replay still identifies the replacement draft as applied');
  assert.equal(paidDraft.b.checkoutPaymentAmountPence,11000);assert.equal(paidDraft.b.checkoutExpectedAmountPence,11000);assert.equal(paidDraft.b.checkoutLocalStockStatus,'allocated_local');assert.equal(paidDraft.r.status,'applied_draft');assert.equal(paidDraft.b.lineItems.length,2);
  assert.equal(refundCreates,refundCount,'Delayed provider fulfillment must not refund an already-paid draft');assert.equal((h.tables.get('messages')??[]).length,messageCount,'Pending draft does not send a premature item-added chat message');assert(!jobs.slice(jobCount).some(job=>job[1]==='notify.changeEmail'),'Pending draft does not send an item-added email');
  const allocation=(h.tables.get('reservations')??[]).filter(row=>row.bookingId===paidDraft.b._id);assert.equal(allocation.length,2);assert(allocation.every(row=>row.status==='hold'&&!row.externalRef&&row.holdExpiresAt===undefined));
  const paidAt=paidDraft.b.checkoutPaidAt;await payments.finalizePaid.handler(ctx,{id:paidDraft.r._id,sessionId:paidDraft.session.id});assert.equal(paidDraft.b.checkoutPaidAt,paidAt,'A provider replay does not duplicate the receipt');
  for(const row of allocation)await h.db.delete(row._id);paidDraft.b.status='cancelled';
 }
 const unstarted=fixture(false);unstarted.b.accountId=account._id;unstarted.r.sessionId=undefined;unstarted.r.paymentUrl=undefined;unstarted.r.creditOptIn=true;unstarted.r.checkoutProtocolVersion=2;
 h.put('credits',{accountId:account._id,kind:'refund',currency:'GBP',amount:10,remaining:10,reason:'fixture',createdAt:Date.now(),expiresAt:Date.now()+86400000,status:'active'});
 const credit=h.load('convex/lib/rentalCreditFunding.ts');const reservation=await credit.reserveRentalCredit(ctx,{accountId:account._id,bookingId:unstarted.b._id,operationType:'addition',operationId:String(unstarted.r._id),requestedPence:500,expiresAt:Date.now()+3600000});
 unstarted.r.creditReservationId=reservation._id;unstarted.r.creditAppliedPence=500;unstarted.r.customerAccountId=account._id;unstarted.r.createdAt=Date.now()-24*3600000;
 assert.equal((await state.withdrawUnstartedCreditSwitch.handler(ctx,{id:unstarted.r._id,creditReservationId:reservation._id})).scheduled,true);
 assert.equal(unstarted.r.withdrawalRefundExactAmount,true,'unstarted credit-switch withdrawal freezes full-refund protocol');
 const expiredSwitch=fixture(false);assert.equal((await state.withdrawExpiredCreditSwitch.handler(ctx,{id:expiredSwitch.r._id,sessionId:expiredSwitch.session.id})).scheduled,true);assert.equal(expiredSwitch.r.withdrawalRefundExactAmount,true,'expired card-to-credit switch freezes full-refund protocol');await h.db.delete(expiredSwitch.hold._id);expiredSwitch.r.status='expired';
 await payments.reconcile.handler(ctx,{});assert.equal(unstarted.r.status,'expired','The worker prioritizes withdrawal over no-session recovery even after the cutoff');assert.equal(unstarted.b.activeAdditionId,undefined);assert.equal((await h.db.get(reservation._id)).state,'released');
 assert.equal((await withdraw(unstarted)).pending,false,'Withdrawal replay remains complete');assert.equal((await h.db.get(reservation._id)).state,'released','Replay does not re-reserve credit');
 {
  const draft=prepareUnfundedDraft(fixture(false));
  const original={id:'cs_test_original_ambiguous_draft',status:'open',payment_status:'unpaid',metadata:{bookingId:draft.b._id}};
  sessions.set(original.id,original);
  Object.assign(draft.b,{stripeCheckoutSessionId:original.id});
  Object.assign(draft.r,{sessionId:undefined,sessionCreationPending:true,createdAt:Date.now()-25*3600000,baseSessionId:original.id,
   draftFundingPreflight:{version:1,amountTotalPence:11000,creditAppliedPence:0,createdAt:Date.now()-25*3600000}});
  const unrelated={...draft.session,id:'cs_test_cross_booking',metadata:{...draft.session.metadata,bookingId:'other-booking'}};
  sessions.set(unrelated.id,unrelated);
  await assert.rejects(withdraw(draft),/provider reconciliation/i,'Recovery must reject a second session claiming the same addition');
  assert.equal(draft.r.sessionId,undefined);assert.equal(draft.session.status,'open');assert(await h.db.get(draft.hold._id));
  sessions.delete(unrelated.id);
  await withdraw(draft);
  assert.equal(draft.r.sessionId,draft.session.id,'The exact Stripe replacement session is recovered without publishing its link');
  assert.equal(draft.session.status,'expired');
  assert.equal(draft.r.status,'expired');
  assert.equal(draft.b.status,'pending_payment','A viable original checkout survives recovery of an unbound draft');
  assert.equal(draft.b.stripeCheckoutSessionId,original.id);
  assert.equal(original.status,'open');
 }
 const uncertain=fixture(false);uncertain.r.sessionId=undefined;uncertain.r.sessionCreationPending=true;uncertain.r.createdAt=Date.now()-25*3600000;
 uncertain.session.mode='payment';uncertain.session.status='expired';uncertain.session.metadata.cardDuePence='3000';uncertain.session.metadata.creditAppliedPence='0';
 sessions.delete(uncertain.session.id);
 await assert.rejects(withdraw(uncertain),/provider reconciliation/,'Missing provider evidence keeps an ambiguous create locked');assert.equal(uncertain.r.status,'withdrawing');assert.equal(uncertain.b.activeAdditionId,uncertain.r._id);assert(await h.db.get(uncertain.hold._id));
 sessions.set(uncertain.session.id,uncertain.session);
 assert.equal((await withdraw(uncertain)).pending,false,'A unique attested unpaid expired session can be recovered and closed');assert.equal(uncertain.r.status,'expired');assert.equal(uncertain.b.activeAdditionId,undefined);
 const backlog=Array.from({length:30},()=>{const item=fixture(false);sessions.delete(item.session.id);item.r.sessionId=undefined;item.r.sessionCreationPending=true;item.r.createdAt=Date.now()-25*3600000;item.r.updatedAt=Date.now()-30000;item.r.status='withdrawing';item.r.withdrawalRequestedAt=Date.now()-30000;return item});
 const healthy=fixture(false);healthy.r.updatedAt=Date.now();const originalError=console.error;console.error=()=>{};
 try{await payments.reconcile.handler(ctx,{})}finally{console.error=originalError}
 assert(backlog.every(item=>item.r.recoveryNeedsReview),'Ambiguous withdrawals move out of the automatic queue without releasing evidence');
 assert(backlog.every(item=>item.b.activeAdditionId===item.r._id),'Ambiguous withdrawals retain the rental lock');
 assert((await state.open.handler(ctx,{})).some(row=>row._id===healthy.r._id),'A healthy operation is not starved behind reviewed withdrawals');
 assert.equal((h.tables.get('admin_notifications')??[]).filter(row=>String(row.eventKey).startsWith('addition-withdrawal-recovery:')).length,30,'Each ambiguous withdrawal receives one actionable owner alert');
 assert((h.tables.get('admin_notifications')??[]).filter(row=>String(row.eventKey).startsWith('addition-withdrawal-recovery:')).every(row=>/check Stripe and availability/i.test(row.body)&&!/stock (?:is |stays )?(?:held|protected|reserved)/i.test(row.body)),'Alerts do not imply that expired inventory holds remain available');
 const retried=backlog[0];retried.session.status='expired';retried.session.mode='payment';retried.session.metadata.cardDuePence='3000';retried.session.metadata.creditAppliedPence='0';sessions.set(retried.session.id,retried.session);
 assert.equal((await withdraw(retried)).pending,false,'An owner can retry after provider evidence arrives');assert.equal(retried.r.status,'expired');
 const x=fixture();await assert.rejects(payments.withdrawByOwner.handler(ctx,{token:'renter',id:x.r._id}));assert(!x.r.withdrawalRequestedAt);
 await assert.rejects(payments.withdrawByOwner.handler(ctx,{token:process.env.ADMIN_TOKEN,id:'rental_additions-missing'}),/could not be found/i);assert.equal(refundCreates,0,'Missing proposal never initiates a refund');
 const result=await withdraw(x);assert(result.pending);assert.equal(result.outcome,'pending');assert.equal(x.r.status,'refund_pending');assert.equal(x.b.activeAdditionId,x.r._id);assert.equal(x.b.total,80);assert.equal(x.b.lineItems.length,0);assert.equal(refundCreates,1);assert.equal(x.r.withdrawalRefundStatus,'pending');
 assert.equal(x.r.withdrawalRefundExactAmount,true);assert.equal(refundParams.get(`dbc-addition-withdraw-${x.r._id}`).amount,x.session.amount_total,'a new withdrawal requests the full attested cash payment');
 assert.equal((await state.apply.handler(ctx,{id:x.r._id})).closed,true,'Withdrawal decision prevents racing attachment');await state.markPaid.handler(ctx,{id:x.r._id,paymentIntentId:x.session.payment_intent,amountPence:x.session.amount_total});await state.bindHold.handler(ctx,{id:x.r._id,intentId:'pi_new_hold',status:'held'});assert.equal(x.r.status,'refund_pending','Late payment/hold updates preserve withdrawal');intents.set('pi_new_hold',{id:'pi_new_hold',status:'requires_capture'});x.r.oldHoldId='pi_original_hold';
 await assert.rejects(state.close.handler(ctx,{id:x.r._id,refunded:true}),/confirmed/);await bookings.releaseExpiredHolds.handler(ctx,{});assert(await h.db.get(x.hold._id));assert.equal((await availability.forListing.handler(ctx,{listingId:listing._id,start,end})).available,0);
 const customer=await state.customerState.handler(ctx,{token:'renter',bookingId:x.b._id});assert.equal(customer.url,null);assert.equal(customer.sessionId,null);
 const callback=await payments.finalizePaid.handler(ctx,{id:x.r._id,sessionId:x.session.id});assert.equal(callback.status,'refund_pending');assert.equal(callback.closed,false);assert.equal(x.b.lineItems.length,0);assert.equal(refundCreates,1);
 providerFailure=true;await assert.rejects(withdraw(x),/unavailable/);providerFailure=false;assert.equal(x.b.activeAdditionId,x.r._id);
 for(const status of ['failed','canceled','requires_action']){refunds.get(x.r.withdrawalRefundId).status=status;const r=await withdraw(x);assert(r.pending);assert(r.needsAttention);assert.equal(r.outcome,'needs_review');assert.equal(x.b.activeAdditionId,x.r._id);assert(await h.db.get(x.hold._id));}
 refunds.get(x.r.withdrawalRefundId).status='pending';for(const mutation of [r=>({...r,payment_intent:'pi_wrong'}),r=>({...r,amount:1}),r=>({...r,currency:'usd'}),r=>({...r,id:'re_wrong'})]){refundMutation=mutation;await assert.rejects(withdraw(x),/match/);assert.equal(x.b.activeAdditionId,x.r._id)}refundMutation=null;
 refunds.get(x.r.withdrawalRefundId).status='succeeded';await payments.reconcile.handler(ctx,{});assert.equal(x.r.status,'refunded');assert.equal(x.b.activeAdditionId,undefined);assert.equal(await h.db.get(x.hold._id),null);assert.deepEqual(cancels,['pi_new_hold']);assert.equal(x.b.total,80);assert.equal(x.b.lineItems.length,0);assert.equal((await withdraw(x)).outcome,'refunded');assert.equal(refundCreates,1);
 const oldRefund=fixture();oldRefund.r.status='refunded';assert.equal((await withdraw(oldRefund)).outcome,'closed','Historical refunded status without an attested receipt is not presented as a confirmed refund');assert.equal(refundCreates,1);await h.db.delete(oldRefund.hold._id);oldRefund.b.status='cancelled';
 const y=fixture();lostResponse=true;await assert.rejects(withdraw(y),/lost/);assert(y.r.withdrawalRequestedAt);assert.equal(y.r.withdrawalRefundId,undefined);assert.equal((await state.apply.handler(ctx,{id:y.r._id})).closed,true);const before=refundCreates;const realNow=Date.now;Date.now=()=>realNow()+2*86400000;try{assert((await withdraw(y)).pending);assert.equal(refundCreates,before,'Provider metadata recovers lost refund beyond idempotency window')}finally{Date.now=realNow}refunds.get(y.r.withdrawalRefundId).status='succeeded';await payments.reconcile.handler(ctx,{});assert.equal(y.r.status,'refunded');
 const prior=fixture();Object.assign(prior.r,{withdrawalRequestedAt:Date.now()-1000,withdrawalRefundAttemptWindowStartedAt:Date.now()-1000,status:'withdrawing'});await withdraw(prior);assert.equal(refundParams.get(`dbc-addition-withdraw-${prior.r._id}`).amount,undefined,'an in-flight legacy attempt retains the old idempotency parameters');refunds.get(prior.r.withdrawalRefundId).status='succeeded';await withdraw(prior);
 const partial=fixture(),partialCount=refundCreates;partialRefunds.set(partial.session.payment_intent,100);await assert.rejects(withdraw(partial),/exceeds remaining/);assert.equal(refundCreates,partialCount,'external partial refunds must not lead to an automatic partial remainder refund');assert.equal(partial.b.activeAdditionId,partial.r._id);assert.equal(partial.r.withdrawalRefundExactAmount,true);await h.db.delete(partial.hold._id);partial.r.status='expired';
 const duplicate=fixture();lostResponse=true;await assert.rejects(withdraw(duplicate),/lost/);const duplicateRefund=[...refunds.values()].find(row=>row.metadata?.rentalAdditionWithdrawalId===duplicate.r._id);refunds.set('re_duplicate_fixture',{...duplicateRefund,id:'re_duplicate_fixture'});const duplicateCount=refundCreates;await assert.rejects(withdraw(duplicate),/Multiple withdrawal refunds/);assert.equal(duplicate.r.status,'refund_review');assert.equal(duplicate.b.activeAdditionId,duplicate.r._id);assert.equal(refundCreates,duplicateCount,'ambiguous provider matches never create another refund');refunds.delete('re_duplicate_fixture');assert((await withdraw(duplicate)).pending);refunds.get(duplicate.r.withdrawalRefundId).status='succeeded';await withdraw(duplicate);
 const hidden=fixture();lostResponse=true;await assert.rejects(withdraw(hidden),/lost/);const hiddenCount=refundCreates;hideRefunds=true;Date.now=()=>realNow()+24*3600000;try{await assert.rejects(withdraw(hidden),/provider reconciliation/);assert.equal(refundCreates,hiddenCount,'An invisible old refund cannot trigger a duplicate');assert.equal(hidden.r.status,'refund_review');assert.equal(hidden.b.activeAdditionId,hidden.r._id);assert(await h.db.get(hidden.hold._id));assert.equal((h.tables.get('admin_notifications')??[]).filter(n=>n.eventKey===`addition-refund-review:${hidden.r._id}`).length,1);await assert.rejects(withdraw(hidden),/provider reconciliation/);assert.equal((h.tables.get('admin_notifications')??[]).filter(n=>n.eventKey===`addition-refund-review:${hidden.r._id}`).length,1,'Repeated review raises only one owner alert')}finally{Date.now=realNow;hideRefunds=false}assert((await withdraw(hidden)).pending);assert.equal(refundCreates,hiddenCount,'A later provider match safely recovers the original refund');
 const early=fixture();lostResponse=true;await assert.rejects(withdraw(early),/lost/);const earlyCount=refundCreates;hideRefunds=true;try{assert((await withdraw(early)).pending);assert.equal(refundCreates,earlyCount,'Within the safe window retries reuse the same provider key')}finally{hideRefunds=false}
 const legacy=fixture();legacy.r.withdrawalRequestedAt=Date.now()-1000;legacy.r.status='withdrawing';const legacyCount=refundCreates;await assert.rejects(withdraw(legacy),/provider reconciliation/);assert.equal(refundCreates,legacyCount,'Legacy attempts without a durable start remain locked');assert.equal(legacy.b.activeAdditionId,legacy.r._id);
 const z=fixture(false);const count=refundCreates;const unpaidResult=await withdraw(z);assert.equal(unpaidResult.pending,false);assert.equal(unpaidResult.outcome,'closed');assert.equal(z.r.status,'expired');assert.equal(z.session.status,'expired');assert.equal(refundCreates,count);assert.equal(z.b.activeAdditionId,undefined);

 const terminal = fixture(false);
 Object.assign(terminal.r, { cardDuePence: 3000, creditAppliedPence: 0 });
 Object.assign(terminal.session.metadata, { cardDuePence: '3000', creditAppliedPence: '0' });
 terminal.session.status = 'expired';
 terminal.session.payment_intent = 'pi_addition_terminal';
 const terminalMetadata = { rentalAdditionId: terminal.r._id, bookingId: terminal.b._id, cardDuePence: '3000', creditAppliedPence: '0' };
 const canceledIntent = { id: terminal.session.payment_intent, status: 'canceled', amount_received: 0, amount: 3000, currency: 'gbp', metadata: terminalMetadata };
 terminal.session.payment_intent = {};
 await assert.rejects(withdraw(terminal), /outcome is not final/);
 terminal.session.payment_intent = canceledIntent.id;
 for (const mismatch of [{ rentalAdditionId: 'other-addition' }, { bookingId: 'other-booking' }, { cardDuePence: '2999' }, { creditAppliedPence: '1' }]) {
   intents.set(canceledIntent.id, { ...canceledIntent, metadata: { ...terminalMetadata, ...mismatch } });
   await assert.rejects(payments.reconcileExpiredCheckout.handler(ctx, { id: terminal.r._id, sessionId: terminal.session.id }), /outcome is not final/);
   await assert.rejects(withdraw(terminal), /outcome is not final/);
   assert.equal(terminal.b.activeAdditionId, terminal.r._id);
   assert(await h.db.get(terminal.hold._id), 'Mismatched canceled intents cannot release equipment stock');
 }
 intents.set(canceledIntent.id, canceledIntent);
 assert.equal((await withdraw(terminal)).outcome, 'closed');
 assert.equal(terminal.b.activeAdditionId, undefined);
 assert.equal(await h.db.get(terminal.hold._id), null);
 assert.equal(refundCreates, count);

 const legacyTerminal = fixture(false);
 legacyTerminal.session.status = 'expired';
 legacyTerminal.session.payment_intent = 'pi_addition_legacy_terminal';
 intents.set(legacyTerminal.session.payment_intent, { ...canceledIntent, id: legacyTerminal.session.payment_intent, metadata: {} });
 assert.equal((await withdraw(legacyTerminal)).outcome, 'closed', 'A pre-metadata card checkout can still close');
 assert.equal(await h.db.get(legacyTerminal.hold._id), null);

 const concurrent=fixture();Object.assign(concurrent.b,h.paidDiditFixture(start));concurrent.r.holdTotal=100;concurrent.r.oldHoldId='pi_original_hold';concurrent.b.depositHoldAmount=50;concurrent.b.stripeDepositIntentId='pi_original_hold';concurrent.session.customer='cus_security';Object.assign(intents.get(concurrent.session.payment_intent),{payment_method:'pm_security'});refundStatus='succeeded';
 let release;const started=new Promise(resolve=>securityStarted=resolve);securityBarrier=new Promise(resolve=>release=resolve);
 const finalize=payments.finalizePaid.handler(ctx,{id:concurrent.r._id,sessionId:concurrent.session.id});await started;
 assert.equal(concurrent.r.securityCreationPending,true);const prepared=JSON.parse(concurrent.r.securityCreationParams);assert.equal(prepared.amount,10000);
 await assert.rejects(withdraw(concurrent),/still running/);assert.equal(concurrent.b.activeAdditionId,concurrent.r._id);assert(await h.db.get(concurrent.hold._id));await assert.rejects(state.close.handler(ctx,{id:concurrent.r._id,refunded:true}),/security authorisation/);
 release();const finished=await finalize;assert.equal(finished.closed,true);assert.equal(concurrent.r.status,'refunded');assert.equal(concurrent.r.securityCreationPending,false);assert.equal(intents.get(concurrent.r.holdIntentId).status,'canceled');assert.equal(securityCreates,1,'The raced request creates one security object');assert.equal(concurrent.b.lineItems.length,1);
 const unknown=fixture();Object.assign(unknown.b,h.paidDiditFixture(start));unknown.r.holdTotal=100;unknown.session.customer='cus_unknown';Object.assign(intents.get(unknown.session.payment_intent),{payment_method:'pm_unknown'});securityLoseResponse=true;
 await assert.rejects(payments.finalizePaid.handler(ctx,{id:unknown.r._id,sessionId:unknown.session.id}),/response lost/);assert.equal(unknown.r.securityCreationPending,true);const countSecurity=securityCreates;const now=Date.now;Date.now=()=>now()+2*86400000;
 try{
 const securityId=securityKeys.get(`dbc-addition-security-${unknown.r._id}`),honest=JSON.parse(JSON.stringify(intents.get(securityId)));
 for(const corrupt of [p=>({...p,amount:1}),p=>({...p,currency:'usd'}),p=>({...p,capture_method:'automatic'}),p=>({...p,customer:'cus_other'}),p=>({...p,payment_method:'pm_other'}),p=>({...p,metadata:{...p.metadata,bookingId:'other-rental'}})]){
   intents.set(securityId,corrupt(JSON.parse(JSON.stringify(honest))));await assert.rejects(withdraw(unknown),/match|provider reconciliation/);assert.equal(unknown.b.activeAdditionId,unknown.r._id);assert.equal(unknown.r.securityCreationPending,true);assert.equal(securityCreates,countSecurity);
 }
 intents.set(securityId,honest);
 await withdraw(unknown);assert.equal(securityCreates,countSecurity,'After the idempotency window, recover by metadata without create');assert.equal(unknown.r.status,'refunded');assert.equal(intents.get(unknown.r.holdIntentId).status,'canceled')}finally{Date.now=now}
 const unproved=fixture();Object.assign(unproved.b,h.paidDiditFixture(start));unproved.r.holdTotal=100;await state.markPaid.handler(ctx,{id:unproved.r._id,paymentIntentId:unproved.session.payment_intent,amountPence:unproved.session.amount_total});const saved={amount:10000,currency:'gbp',capture_method:'manual',confirm:true,off_session:true,customer:'cus_missing',payment_method:'pm_missing',metadata:{bookingId:unproved.b._id,rentalAdditionId:unproved.r._id,purpose:'replacement_rental_security_hold'}};await state.beginSecurityAuthorization.handler(ctx,{id:unproved.r._id,params:JSON.stringify(saved)});unproved.r.securityCreationPreparedAt=Date.now()-25*3600000;
 const beforeSecurity=securityCreates;await assert.rejects(withdraw(unproved),/provider reconciliation/);assert.equal(securityCreates,beforeSecurity);assert.equal(unproved.b.activeAdditionId,unproved.r._id);assert(await h.db.get(unproved.hold._id));assert.equal(unproved.r.securityCreationPending,true);
 const captured=fixture();captured.r.holdTotal=100;captured.r.holdIntentId='pi_partly_captured';intents.set(captured.r.holdIntentId,{id:captured.r.holdIntentId,status:'requires_capture',amount_received:100});await assert.rejects(withdraw(captured),/captured replacement security/);assert.equal(captured.b.activeAdditionId,captured.r._id);assert(await h.db.get(captured.hold._id));assert(!cancels.includes(captured.r.holdIntentId),'Captured security is not described as an uncaptured release');
 const publicRows=await state.list.handler(ctx,{token:process.env.ADMIN_TOKEN,bookingId:unproved.b._id});assert(!('securityCreationParams' in publicRows[0]),'Frozen card/customer request stays internal');

 // Real membership state mutations, with controlled provider transport.
 function membershipFixture(paid=false){
   const x=fixture(paid);x.b.status='pending_payment';x.b.total=0;x.b.depositAmount=0;x.b.lineItems=[];x.b.stripeCheckoutSessionId=x.session.id;
   x.r.draftReplacement=true;x.r.baseTotal=0;x.r.baseSecurity=0;x.r.lineTotal=0;x.r.securityCharge=0;x.r.membershipFee=paid?99:0;x.r.cardDuePence=paid?9900:0;x.r.creditAppliedPence=0;
   x.r.draftFundingPreflight={version:1,amountTotalPence:paid?9900:0,creditAppliedPence:0,createdAt:Date.now(),sessionId:x.session.id};
   const member=h.put('membership_checkouts',{accountId:account._id,tier:'studio',intro:paid?'none':'trial',state:'open',bookingId:x.b._id,sessionId:x.session.id,createdAt:Date.now(),expiresAt:Date.now()+86400000});
   x.r.membershipCheckoutId=member._id;x.session.mode='subscription';x.session.metadata={bookingId:x.b._id,pendingAdditionId:x.r._id};x.session.status='complete';x.session.payment_status=paid?'paid':'no_payment_required';x.session.amount_total=paid?9900:0;x.session.customer='cus_member';x.session.subscription='sub_'+x.r._id;
   if(paid)intents.get(x.session.payment_intent).amount_received=9900;
   account.stripeCustomerId='cus_member';account.membershipActive=false;account.membershipSubscriptionCreatedAt=undefined;account.membershipPerksPendingBookingId=x.b._id;
   const sub={id:x.session.subscription,customer:'cus_member',status:paid?'active':'trialing',created:Math.floor(Date.now()/1000),cancel_at_period_end:false,metadata:{membershipCheckoutId:member._id,bookingId:x.b._id,membershipTier:'studio',accountEmail:account.email},items:{data:[]}};subscriptions.set(sub.id,sub);return {...x,member,sub};
 }
 const free=membershipFixture(),beforeFreeRefund=refundCreates,beforeFreeCancel=subscriptionCancels;
 loseCancellation=true;await withdraw(free);assert.equal(free.r.status,'expired');assert.equal(free.b.status,'cancelled');assert.equal(free.member.state,'expired');assert.equal(free.r.withdrawalMembershipSubscriptionId,free.sub.id);assert.equal(account.membershipStatus,'canceled');assert.equal(account.membershipActive,false);assert.equal(account.membershipIntroUsed,true);assert.equal(account.membershipPerksPendingBookingId,undefined);assert.equal(refundCreates,beforeFreeRefund,'Zero-payment withdrawal creates no cash refund');assert.equal(subscriptionCancels,beforeFreeCancel+1);assert.equal(await h.db.get(free.hold._id),null);await withdraw(free);assert.equal(subscriptionCancels,beforeFreeCancel+1,'Lost cancellation response recovered without canceling twice');
 await assert.rejects(modules.membershipBenefits.reserveCheckout.handler(ctx,{accountId:account._id,tier:'studio',intro:'trial',requestId:'another-trial',termsVersion:h.load('shared/membership.ts').MEMBERSHIP_TERMS_VERSION}),/once per customer/,'Canceled zero-payment trial cannot be repeated');
 const paidMember=membershipFixture(true);refundStatus='pending';await withdraw(paidMember);assert.equal(paidMember.r.status,'refund_pending');assert.equal(account.membershipActive,false);const canceledCount=subscriptionCancels;await withdraw(paidMember);assert.equal(subscriptionCancels,canceledCount,'Pending refund retries retrieve the canceled subscription');refunds.get(paidMember.r.withdrawalRefundId).status='succeeded';await withdraw(paidMember);assert.equal(paidMember.r.status,'refunded');assert.equal(paidMember.b.status,'cancelled');
 for(const flag of ['failure','unconfirmed']){const m=membershipFixture();failCancellation=flag==='failure';unconfirmedCancellation=flag==='unconfirmed';await assert.rejects(withdraw(m),/unavailable|not confirmed/);assert.equal(m.b.activeAdditionId,m.r._id);assert(await h.db.get(m.hold._id));assert.equal(m.member.state,'open');failCancellation=false;unconfirmedCancellation=false;await withdraw(m);assert.equal(m.r.status,'expired')}
 for(const corrupt of [m=>m.session.amount_total=1,m=>m.session.currency='usd',m=>m.session.customer='cus_other',m=>m.sub.metadata.bookingId='wrong',m=>m.sub.metadata.membershipCheckoutId='wrong',m=>m.sub.metadata.membershipTier='pro',m=>m.sub.metadata.accountEmail='other@qa.invalid',m=>m.member.subscriptionId='sub_other',m=>{account.membershipActive=true;account.stripeSubscriptionId='sub_other'}]){
   const m=membershipFixture(),count=subscriptionCancels;corrupt(m);await assert.rejects(withdraw(m),/match/);assert.equal(subscriptionCancels,count,'Foreign or inconsistent membership is never canceled');assert.equal(m.b.activeAdditionId,m.r._id);assert(await h.db.get(m.hold._id));
 }
 console.log('PASS actual addition withdrawal/provider/state/stock handlers: durable decision blocks attachment, pending/failed/action-required refunds retain locks and expired stock, callback/reconciliation/late-binding safety, private pay-link removal, provider ID/payment/amount/currency validation, original hold preserved/new hold canceled, terminal single release, lost-response recovery beyond idempotency, unpaid expiry and owner auth. Raced/unknown security creation remains locked until bound and canceled; aged unknown attempts recover only by provider evidence. Completed free and paid memberships attest the exact canceled subscription, expire receipts, preserve consumed trial offers, recover lost responses and reject foreign account/checkout/customer evidence. Controlled database/Stripe; no provider writes.');
})().catch(e=>{console.error(e);process.exitCode=1});
