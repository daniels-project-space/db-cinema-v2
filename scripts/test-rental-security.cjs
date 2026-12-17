const assert=require('node:assert/strict');
const {load,db,put,setMock}=require('./lib/rentalTestHarness.cjs');
for(const key of ['REFUNDABLE_DEPOSIT_POLICY_ENABLED','ASSESSMENT_SECURITY_POLICY_ENABLED','CANCELLATION_PROTECTION_POLICY_ENABLED','CARD_HOLD_SECURITY_POLICY_ENABLED','SETUP_INTENT_SECURITY_POLICY_ENABLED'])delete process.env[key];
const security=load('shared/rentalSecurity.ts');
const emailSecurity=load('shared/rentalSecurityEmail.ts');
process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED='false';
assert.equal(security.currentRentalSecurityPolicy({}),security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,'an unset rollout flag defaults new rentals to the current scaled policy');
assert.equal(security.currentRentalSecurityPolicy({SETUP_INTENT_SECURITY_POLICY_ENABLED:'false'}),security.SECURITY_POLICY_VERSION,'explicit false remains a legacy rollback');
assert.equal(security.currentRentalSecurityPolicy({CARD_HOLD_SECURITY_POLICY_ENABLED:'true'}),security.CARD_HOLD_SECURITY_POLICY_VERSION,'an explicit legacy card-hold policy remains selectable');
assert.equal(security.currentRentalSecurityPolicy({ASSESSMENT_SECURITY_POLICY_ENABLED:'true'}),security.ASSESSMENT_SECURITY_POLICY_VERSION,'an explicit legacy assessment policy remains selectable');
assert.equal(security.currentRentalSecurityPolicy({REFUNDABLE_DEPOSIT_POLICY_ENABLED:'true'}),security.REFUNDABLE_DEPOSIT_POLICY_VERSION,'an explicit legacy refundable-deposit policy remains selectable');
for(const policy of [security.PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION]) {
 const note=emailSecurity.rentalSecurityEmailNote({securityPolicyVersion:policy});
 assert.match(note,/damage or loss permitted by your signed terms/,'Email follows the individual rental agreement without narrowing or expanding its terms');
 assert.match(note,/no funds were reserved/i);
}
for(const [value,limit] of [[0,50],[999.99,50],[1000,100],[3999.99,100],[4000,200],[4000.05,200.01],[4500,250],[5000,300],[8000,600],[12345.67,1034.57]]) assert.equal(security.immediateClaimSecurityLimit(value),limit,`immediate-claim cap scales at ${value}`);
assert.equal(security.cardLimitForPolicy(security.PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,4500),200,'previous immediate-claim consent keeps the flat £200 ceiling');
assert.equal(security.cardLimitForPolicy(security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,4500),250,'new immediate-claim consent scales above £4,000');
assert.equal(security.isImmediateClaimSecurityPolicy(security.PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION),true,'previous policy retains its immediate-claim handling');
assert.equal(security.isScaledImmediateClaimSecurityPolicy(security.PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION),false,'previous policy does not inherit the new scaled cap');
assert.equal(security.cardLimitForPolicy(security.SETUP_INTENT_SECURITY_POLICY_VERSION,4500),200,'archived SetupIntent policy retains its fixed £200 tier');
assert.equal(security.cardHoldFor(4500),200,'existing card-hold authorisations keep their agreed tier');
assert.throws(()=>security.immediateClaimSecurityLimit(NaN),/Invalid/);
for(const invalid of [-1,Infinity,Number.MAX_SAFE_INTEGER]) assert.throws(()=>security.immediateClaimSecurityLimit(invalid),/Invalid/);
for(const protection of ['verify','deposit']) {
 for(const [value,deposit,hold] of [[0,100,0],[299.99,100,30],[300,100,30],[999.99,100,100],[2500,62.5,250],[10000,100,1000]]) assert.deepEqual(security.securityForPolicy(security.LEGACY_TEN_PERCENT_HOLD_POLICY,protection,value),protection==='deposit'&&value>=1000?{deposit:value/2,hold:value}:{deposit,hold});
}
assert.deepEqual(security.securityForPolicy(security.LEGACY_TEN_PERCENT_HOLD_POLICY,'verify',1000),{deposit:25,hold:100});
assert.deepEqual(security.securityForPolicy(security.LEGACY_TEN_PERCENT_HOLD_POLICY,'deposit',1000),{deposit:500,hold:1000});
assert.throws(()=>security.rentalSecurity('verify',NaN),/Invalid/);
assert.deepEqual(security.securityForPolicy('2026-10-value-bands-v1','verify',2500),{deposit:62.5,hold:125});
assert.deepEqual(security.securityForPolicy('2026-10-value-bands-v1','deposit',2500),{deposit:1250,hold:2500});
assert.deepEqual(security.securityForPolicy(undefined,'verify',2500),{deposit:62.5,hold:125});
let intentCalls=0;
class StripeFixture {
 checkout={sessions:{retrieve:async()=>({status:'complete',payment_status:'paid',metadata:{bookingId:'booking'},customer:'cus_test',payment_intent:'pi_paid'})}};
 paymentIntents={retrieve:async()=>({payment_method:'pm_card'}),create:async(args)=>{intentCalls++;assert.equal(args.amount,10000);assert.equal(args.capture_method,'manual');return {id:'pi_hold',status:'requires_capture',latest_charge:{payment_method_details:{card:{capture_before:Date.now()/1000+86400}}}}}};
}
setMock('stripe',{default:StripeFixture});
const checkout=load('convex/checkout.ts'),catalog=load('convex/catalog.ts');
const {calculateRentalPrice}=load('convex/lib/rentalPrice.ts');
const day=Date.UTC(2030,0,1);
const lens=put('listings',{active:true,title:'Lens',depositAmount:150,pricing:{daily:2000},components:[]});
let member=false;
const ctx={db,runQuery:async(ref,args)=>{
 if(ref==='catalog.repriceLines')return catalog.repriceLines.handler({db},args);
 if(ref==='accounts._byEmail')return load('convex/accounts.ts')._byEmail.handler({db},args);
 if(ref==='accounts._byToken')return member ? {_id:'account',email:'renter@example.invalid',membershipActive:true,membershipStatus:'active',membershipPaidThrough:Date.now()+86400000,membershipTier:'plus'} : null;
 if(ref==='bookings.availableCheckoutCredit')return 0;
 if(ref==='membershipBenefits.deliveryAvailable')return true;
 throw Error('Unexpected query '+ref);
}};
const line={listingId:lens._id,title:'forged',qty:1,start:day,end:day,total:1,deposit:999999};
(async()=>{
 let p=await calculateRentalPrice(ctx,{items:[line],customer:{email:'renter@example.invalid'},fulfilment:'pickup'});
 assert.equal(p.securityPolicyVersion,security.SECURITY_POLICY_VERSION);assert.equal(p.subtotal,2000);assert.equal(p.replacementSum,150);assert.equal(p.depositAmount,0);assert.equal(p.depositHoldAmount,0);assert.equal(p.savedCardLimit,15);
 p=await calculateRentalPrice(ctx,{items:[line,{...line,start:day+86400000,end:day+86400000}],customer:{email:'renter@example.invalid'},fulfilment:'pickup'});
 assert.equal(p.replacementSum,300);assert.equal(p.concurrentReplacementSum,150);assert.equal(p.depositAmount,0);assert.equal(p.depositHoldAmount,0);assert.equal(p.savedCardLimit,15,'Sequential-date lines do not inflate the per-rental simultaneous saved-card limit');
 await db.patch(lens._id,{depositAmount:2500});
 p=await calculateRentalPrice(ctx,{items:[line],customer:{email:'renter@example.invalid'},fulfilment:'pickup',protection:'verify'});assert.equal(p.depositHoldAmount,0);assert.equal(p.depositAmount,0);assert.equal(p.savedCardLimit,250);
 p=await calculateRentalPrice(ctx,{items:[line],customer:{email:'renter@example.invalid'},fulfilment:'pickup',protection:'deposit'});assert.equal(p.depositHoldAmount,0);assert.equal(p.depositAmount,0);assert.equal(p.savedCardLimit,250,'No former protection choice may create an upfront charge/hold');
 await db.patch(lens._id,{depositAmount:150});
 member=true;p=await calculateRentalPrice(ctx,{items:[line],token:'token',customer:{email:'renter@example.invalid'},fulfilment:'pickup'});assert.equal(p.depositAmount,0);assert.equal(p.depositHoldAmount,0);assert.equal(p.savedCardLimit,15);
 process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED='true';
 const camera=put('listings',{active:true,title:'Two camera bodies',depositAmount:6400,pricing:{daily:10000},components:[]});
 const sound=put('listings',{active:true,title:'Sound kit',depositAmount:700,pricing:{daily:1000},components:[]});
 const card=put('listings',{active:true,title:'Memory card',depositAmount:200,pricing:{daily:500},components:[]});
 const mulanItems=[camera,sound,card].map(item=>({...line,listingId:item._id,deposit:1}));
 p=await calculateRentalPrice(ctx,{items:mulanItems,customer:{email:'renter@example.invalid'},fulfilment:'pickup'});
 assert.equal(p.replacementSum,7300,'security uses all three authoritative listing values, not client-supplied amounts');
 assert.equal(p.securityPolicyVersion,security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION);
 assert.equal(p.savedCardLimit,530,'the current scaled policy quotes £530 for £7,300 of equipment');
 assert.equal(p.depositAmount,0);assert.equal(p.depositHoldAmount,0);
 await assert.rejects(()=>calculateRentalPrice(ctx,{items:[{...mulanItems[0],qty:2}],customer:{email:'renter@example.invalid'},fulfilment:'pickup'}),/Each rental line must be one item/,'multi-quantity lines are not accepted by checkout');
 const staggeredItems=mulanItems.map((item,index)=>({...item,start:day+index*86400000,end:day+index*86400000}));
 p=await calculateRentalPrice(ctx,{items:staggeredItems,customer:{email:'renter@example.invalid'},fulfilment:'pickup'});
 assert.equal(p.replacementSum,7300,'the signed rental still records the full equipment value across all dates');
 assert.equal(p.concurrentReplacementSum,6400,'different-date items are not incorrectly treated as concurrently out');
 assert.equal(p.savedCardLimit,530,'the scaled saved-card allowance follows the full £7,300 rental value even when items are used on separate dates');
 assert.equal(security.cardLimitForPolicy(security.SETUP_INTENT_SECURITY_POLICY_VERSION,7300),200,'the earlier signed setup-intent policy retains its £200 limit');
 delete process.env.SETUP_INTENT_SECURITY_POLICY_ENABLED;
 process.env.CARD_HOLD_SECURITY_POLICY_ENABLED='true';
 const sequentialHoldItems=[2500,2500,2500].map((value,index)=>{
  const listing=put('listings',{active:true,title:`Sequential hold fixture ${index}`,depositAmount:value,pricing:{daily:500},components:[]});
  return {...line,listingId:listing._id,deposit:1,start:day+index*86400000,end:day+index*86400000};
 });
 p=await calculateRentalPrice(ctx,{items:sequentialHoldItems,customer:{email:'renter@example.invalid'},fulfilment:'pickup'});
 assert.equal(p.replacementSum,7500,'all rented equipment remains recorded in the booking value');
 assert.equal(p.concurrentReplacementSum,2500,'only equipment simultaneously out contributes to the hold tier');
 assert.equal(p.depositHoldAmount,100,'the card hold uses the peak concurrent replacement value, not sequential items summed together');
 delete process.env.CARD_HOLD_SECURITY_POLICY_ENABLED;
 process.env.STRIPE_SECRET_KEY='sk_test_fixture';
 let amount=0;const writes=[];
 const holdCtx={runQuery:async()=>({amount,status:'confirmed'}),runMutation:async(_ref,args)=>writes.push(args)};
 assert.equal((await checkout.syncHold.handler(holdCtx,{sessionId:'cs_paid'})).status,'not_applicable');assert.equal(intentCalls,0);assert.equal(writes.length,0);
 amount=100;assert.equal((await checkout.syncHold.handler(holdCtx,{sessionId:'cs_paid'})).status,'held');assert.equal(intentCalls,1);assert.equal(writes[0].status,'held');
 console.log('PASS rental security: penny rounding, preserved prior policies, total-value saved-card allowance, peak-concurrent card-hold tiers, paid waiver and zero-hold Stripe skip.');
})().catch(e=>{console.error(e);process.exitCode=1;});
