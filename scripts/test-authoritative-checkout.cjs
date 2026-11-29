const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { prepareAuthoritativeCheckout } = load('src/lib/authoritativeCheckout.ts');
const line={key:'camera',listingId:'camera',start:'2030-01-01',end:'2030-01-03',pickupTime:'10:00',returnTime:'10:00'};
let basket={revision:1,fingerprint:'initial',snapshot:{items:[line],promo:null,membership:null}},accepted=[],current=true;
const input={items:[line],promo:null,membership:{tier:'pro',intro:'trial'},token:'account-token',quoteProof:'signed-quote',membershipRequestId:'membership-request',leaseId:'same-lease',termsVersion:'terms-v1',requestId:()=> 'mutation-request',isCurrent:()=>current,
  prepare:async()=>({capability:'',basket}),
  execute:async(_capability,revision,_requestId,command)=>{assert.equal(revision,basket.revision);basket={revision:revision+1,fingerprint:'selected',snapshot:{...basket.snapshot,membership:command.membership}};return {basket};},
  accept:async args=>{accepted.push(args)},
};
(async()=>{
  const lease=await prepareAuthoritativeCheckout(input);
  assert.deepEqual(lease,{capability:'',leaseId:'same-lease',revision:2,fingerprint:'selected'});
  assert.equal(accepted[0].quoteProof,'signed-quote');assert.equal(accepted[0].leaseId,'same-lease');
  const retry=await prepareAuthoritativeCheckout(input);
  assert.deepEqual(retry,lease,'an unchanged retry uses the same revision and lease');
  await assert.rejects(()=>prepareAuthoritativeCheckout({...input,token:null}),/Sign in/,'guest membership fails closed');
  await assert.rejects(()=>prepareAuthoritativeCheckout({...input,items:[{...line,end:'2030-01-04'}]}),/basket changed/i);
  current=false;await assert.rejects(()=>prepareAuthoritativeCheckout(input),/quote changed/i);
  current=true;await assert.rejects(()=>prepareAuthoritativeCheckout({...input,accept:async()=>{throw Error('uncertain acceptance')}}),/uncertain acceptance/);
  await assert.rejects(()=>prepareAuthoritativeCheckout({...input,accept:async()=>{current=false}}),/quote changed/i,'a change during acceptance cannot produce a checkout lease');
  current=true;basket={revision:1,fingerprint:'initial',snapshot:{items:[line],promo:null,membership:null}};
  await assert.rejects(()=>prepareAuthoritativeCheckout({...input,execute:async()=>{throw Error('stale revision')}}),/stale revision/,'a competing basket change cannot be accepted');
  console.log('PASS disabled checkout preparation: revision/quote/owner binding, exact retry and stale/error gates.');
})().catch(error=>{console.error(error);process.exitCode=1;});
