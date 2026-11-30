const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { extensionDecisionSnapshot } = load('shared/extensionDecisionSnapshot.ts');
const extensions = load('convex/rentalExtensions.ts');
const payments = load('convex/rentalExtensionPayments.ts');
process.env.ADMIN_TOKEN = 'decision-fixture-admin';
process.env.STRIPE_SECRET_KEY = 'sk_test_decision_fixture';
const request = { _id:'extension-1', bookingId:'booking-1', accountId:'account-1', type:'extend', status:'pending', priceDelta:10, quoteItems:[{title:'Camera',qty:1,lineTotal:10}], requestedReturnTime:'17:00' };
const reviewed = extensionDecisionSnapshot(request);
let writes = 0;
const changed = { ...request, priceDelta:20, quoteItems:[{title:'Camera',qty:1,lineTotal:20}] };
const ctx = {
  db: { get:async()=>changed, patch:async()=>{writes++}, insert:async table=>{if(table!=='admin_audit_log')writes++} },
  runMutation:async(ref)=>{if(ref==='adminAuth.assertAdminInternal')return; writes++; throw Error('Unexpected mutation')},
  runQuery:async()=>({request:changed}),
};
(async()=>{
  await assert.rejects(extensions.prepare.handler(ctx,{requestId:request._id,reason:'Approve request',expectedDecisionSnapshot:reviewed}),/changed.*review/i);
  await assert.rejects(extensions.decline.handler(ctx,{token:process.env.ADMIN_TOKEN,requestId:request._id,reason:'Unable to extend',expectedDecisionSnapshot:reviewed}),/changed.*review/i);
  await assert.rejects(payments.approve.handler(ctx,{token:process.env.ADMIN_TOKEN,requestId:request._id,reason:'Approve request',expectedDecisionSnapshot:reviewed}),/changed.*review/i);
  await assert.rejects(payments.approve.handler(ctx,{token:process.env.ADMIN_TOKEN,requestId:request._id,reason:'Approve request'}),/review.*first/i);
  const racing = { ...ctx, runQuery:async()=>({request}), runMutation:async(ref,args)=>ref==='adminAuth.assertAdminInternal'?undefined:extensions.prepare.handler(ctx,args) };
  await assert.rejects(payments.approve.handler(racing,{token:process.env.ADMIN_TOKEN,requestId:request._id,reason:'Approve request',expectedDecisionSnapshot:reviewed}),/changed.*review/i,'A change between the action read and atomic prepare is rejected');
  assert.equal(writes,0,'stale decisions cause no reservation, payment, decline or message');
  console.log('PASS stale extension decision rejected at approval, prepare and decline boundaries');
})().catch(error=>{console.error(error);process.exitCode=1});
