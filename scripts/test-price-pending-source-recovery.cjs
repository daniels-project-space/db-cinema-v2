const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
let sessions=[],created=0,bound=[];
h.setMock('stripe',{default:class{constructor(){this.checkout={sessions:{retrieve:async id=>sessions.find(row=>row.id===id),list:()=>({async *[Symbol.asyncIterator](){yield* sessions;}}),create:async()=>{created++;throw Error('unexpected create');}}};}}});
process.env.STRIPE_SECRET_KEY='sk_test_fixture';
const action=h.load('convex/rentalPricePayments.ts').accept;
const request={_id:'price-one',bookingId:'book-one',status:'accepted',acceptedAt:1000000,expiresAt:Date.now()+60000,delta:5};
const ctx={runQuery:async ref=>{assert.equal(ref,'diditShadow.bookingSourceAllowed');return false},runMutation:async(ref,args)=>{if(ref==='rentalPriceState.accept')return {...request};if(ref==='rentalPriceState.bindRecoveredSession'){bound.push(args);return}throw Error(`unexpected mutation ${ref}`)}};
const paid={id:'cs_paid',metadata:{priceAdjustmentId:'price-one'},currency:'gbp',amount_total:500,status:'complete',payment_status:'paid'};
const input={token:'fixture',id:'price-one',expectedNewTotal:10,expectedDelta:5};
(async()=>{
 sessions=[{...paid,url:'https://checkout.stripe.com/c/pay/cs_test_other'}];const recovered=await action.handler(ctx,input);assert.equal(recovered.id,'cs_paid');assert.equal(recovered.url,null,'already paid recovery never returns a payment link');assert.equal(bound.length,1);
 bound=[];sessions=[{...paid,status:'open',payment_status:'unpaid',url:'https://example.invalid'}];await assert.rejects(action.handler(ctx,input),/remains locked/);assert.equal(bound.length,0);
 sessions=[];await assert.rejects(action.handler(ctx,input),/no new payment link/);
 sessions=[paid,paid];await assert.rejects(action.handler(ctx,input),/no new payment link/);assert.equal(created,0);
 console.log('PASS actual price action recovers paid only without creating or exposing unpaid sessions.');
})().catch(error=>{console.error(error);process.exitCode=1});
