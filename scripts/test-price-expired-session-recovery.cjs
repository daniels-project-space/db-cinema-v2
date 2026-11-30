const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
let sessions=[],bound=[],created=0;
h.setMock('stripe',{default:class{constructor(){this.checkout={sessions:{list:()=>({async *[Symbol.asyncIterator](){yield* sessions;}}),create:async()=>{created++;throw Error('must not create');}}};}}});
process.env.STRIPE_SECRET_KEY='sk_test_fixture';
const action=h.load('convex/rentalPricePayments.ts').accept;
const request={_id:'price-one',bookingId:'booking-one',status:'accepted',acceptedAt:Date.now()-3600000,expiresAt:Date.now()-1000,delta:5};
const ctx={runQuery:async ref=>{if(ref==='diditShadow.bookingSourceAllowed')return true;throw Error(`unexpected query ${ref}`)},runMutation:async(ref,args)=>{if(ref==='rentalPriceState.accept')return {...request};if(ref==='rentalPriceState.bindRecoveredSession'){bound.push(args);return}throw Error(`unexpected mutation ${ref}`)}};
const valid={id:'cs_original',metadata:{priceAdjustmentId:'price-one'},currency:'gbp',amount_total:500,status:'expired',payment_status:'unpaid'};
const args={token:'fixture',id:'price-one',expectedNewTotal:10,expectedDelta:5};
(async()=>{
 sessions=[{...valid,amount_total:501}];await assert.rejects(action.handler(ctx,args),/receipt needs review/);assert.equal(bound.length,0);
 sessions=[{...valid,currency:'usd'}];await assert.rejects(action.handler(ctx,args),/receipt needs review/);assert.equal(bound.length,0);
 sessions=[valid,{...valid,id:'cs_duplicate'}];await assert.rejects(action.handler(ctx,args),/receipt needs review/);assert.equal(bound.length,0);
 sessions=[valid,...Array.from({length:100},()=>({metadata:{}}))];await assert.rejects(action.handler(ctx,args),/history needs receipt review/);assert.equal(bound.length,0,'the first matching session is not bound before the bounded scan completes');
 sessions=[valid];assert.equal((await action.handler(ctx,args)).id,'cs_original');assert.equal(bound.length,1);assert.equal(created,0);
 console.log('PASS price session recovery checks amount, currency, ambiguity and bounded history before binding.');
})().catch(error=>{console.error(error);process.exitCode=1});
