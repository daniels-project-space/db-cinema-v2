/** Actual return, refund callbacks and failed-retry handlers; controlled bank transport. */
const fs=require('node:fs'),assert=require('node:assert/strict');
const source=fs.readFileSync(__dirname+'/test-refundable-deposit-return.cjs','utf8');
const h=new Function('require',('let approvalRequired=false;'+source.slice(0,source.indexOf('(async()=>')).replace('create:async(args,options)=>{calls.push','create:async(args,options)=>{if(approvalRequired){const e=Error("Approve at https://dashboard.stripe.com/settings/approvals/requests/apreq_fixture");e.raw={approval_request:"apreq_fixture",message:e.message};throw e;}calls.push'))+'return {setApproval:value=>approvalRequired=value,Bank,ctx,checkout,bookings,inspections,rental,selection,provider,calls,scheduled,setStatus:value=>status=value};')(name=>name==='./lib/rentalTestHarness.cjs'?require('./lib/rentalTestHarness.cjs'):require(name));
let returnedBalance,balanceReadFails=false;h.Bank.prototype.balanceTransactions={retrieve:async()=>{if(balanceReadFails)throw Error('Synthetic Stripe balance read failed');return returnedBalance}};
const webhook=new (require('stripe'))('sk_test_fixture').webhooks;h.Bank.prototype.webhooks=webhook;h.Bank.prototype.rawRequest=async(method,path)=>{assert.equal(method,'GET');assert.equal(path,'/v2/core/approval_requests/apreq_fixture');return {id:'apreq_fixture',object:'v2.core.approval_request',action:'refund.create',status:'pending',dashboard_url:'https://dashboard.stripe.com/settings/approvals/requests/apreq_fixture'}};h.Bank.prototype.paymentIntents={retrieve:async()=>{throw Error('Deposit-return refunds must not enter membership reconciliation.')}};process.env.STRIPE_WEBHOOK_SECRET='whsec_local_fixture';process.env.DEPOSIT_REFUND_RETRY_REASON_ENFORCED='enabled';
h.ctx.runAction=async(ref,a)=>{if(ref.startsWith('checkout.'))return h.checkout[ref.split('.')[1]].handler(h.ctx,a);if(ref==='securityCharges.refundWebhook'||ref==='filmFundPayments.reconcileRefund'||ref==='filmFundChallengePayments.reconcileRefund')return null;throw Error('Unexpected fixture action '+ref)};
const {depositRefundState,depositRefundStatementFields,cashDepositSettlementConfirmed}=require('./lib/rentalTestHarness.cjs').load('shared/depositRefundStatus.ts');
(async()=>{
 assert.equal(depositRefundState([],0),'succeeded');assert.equal(depositRefundState([],5000),'not_started');assert.equal(depositRefundState([{amountPence:5000,status:'awaiting_approval'}],5000),'awaiting_approval');assert.equal(depositRefundState([{amountPence:2500,status:'succeeded'}],5000),'processing');
 const receipt={status:'succeeded',amountPence:2500,paymentIntentId:'pi_first',stripeRefundId:'re_first'};
 for(const receipts of [[receipt,receipt],[receipt,{...receipt,paymentIntentId:'pi_second'}],[{...receipt,amountPence:5000,stripeRefundId:''}]]){
  const booking={depositAmount:50,depositKept:0,depositRefundAmount:50,depositRefunded:true,depositReturnReceipts:receipts};
  assert.equal(depositRefundState(receipts,5000),'processing');assert.equal(depositRefundStatementFields(booking).securityRefundedConfirmed,0);assert.equal(cashDepositSettlementConfirmed(booking),false);
 }
 const validReceipts=[receipt,{...receipt,paymentIntentId:'pi_second',stripeRefundId:'re_second'}];
 assert.equal(depositRefundState(validReceipts,5000),'succeeded');assert.equal(depositRefundStatementFields({depositAmount:50,depositReturnReceipts:validReceipts}).securityRefundedConfirmed,50);
 const b=h.rental(50);h.setStatus('pending');const selection=h.selection(b,0,0);const first=await h.checkout.markReturned.handler(h.ctx,selection);assert.equal(first.refundState,'pending');assert(b.depositRefunded);const old=[...h.provider.values()][0];
 async function event(snapshot,sigOverride,type='refund.updated'){const body=JSON.stringify({id:'evt_fixture',type,object:'event',data:{object:snapshot}});const sig=sigOverride??webhook.generateTestHeaderString({payload:body,secret:process.env.STRIPE_WEBHOOK_SECRET});return h.checkout.stripeWebhook.handler(h.ctx,{body,sig})}
 old.status='failed';assert.equal(await event({...old,status:'pending'},'invalid signature'),false);assert(b.depositRefunded,'unsigned callback cannot change data');
 assert.equal(await event({...old,status:'pending'}),true);assert(!b.depositRefunded,'provider current failed receipt wins over delayed pending snapshot');assert.equal(b.depositReturnReceipts[0].status,'failed');assert.equal(b.returnStatement.depositRefundState,'failed');assert.equal(b.returnStatement.securityRefundedConfirmed,0);
 const alerts=require('./lib/rentalTestHarness.cjs').tables.get('admin_notifications').filter(row=>row.kind==='deposit_refund_failure'&&row.bookingId===b._id);assert.equal(alerts.length,1,'A failed original-card refund immediately alerts the team');await event({...old,status:'pending'});assert.equal(require('./lib/rentalTestHarness.cjs').tables.get('admin_notifications').filter(row=>row.kind==='deposit_refund_failure'&&row.bookingId===b._id).length,1,'Repeated provider callbacks do not repeat the alert');
 const fixtures=require('./lib/rentalTestHarness.cjs');
 const account=fixtures.put('accounts',{email:'deposit-confirmation@example.invalid',emailVerifiedAt:Date.now()});
 await fixtures.db.patch(b._id,{accountId:account._id});
 const info=await h.bookings.depositSettlementStatus.handler(h.ctx,{token:process.env.ADMIN_TOKEN,bookingId:b._id});assert.equal(info.state,'failed');const before=h.calls.length;
 const retry={token:process.env.ADMIN_TOKEN,bookingId:b._id,refundId:old.id,requestId:'fixture-refund-retry-01234',expectedSnapshot:info.snapshot,confirmed:true,reason:'  Original transfer returned by bank  '};
 await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,{...retry,token:'wrong-admin-token'}));assert.equal(h.calls.length,before,'Unauthorised retry never reaches the provider');
 await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,{...retry,confirmed:false}),/Review and confirm/);assert.equal(h.calls.length,before);
 await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,{...retry,reason:undefined}),/refresh.*reason/i,'A new legacy-client retry is fenced before provider access');assert.equal(h.calls.length,before);
 await assert.rejects(h.bookings.beginDepositRefundRetry.handler(h.ctx,{token:retry.token,bookingId:b._id,refundId:old.id,requestId:retry.requestId,expectedSnapshot:info.snapshot}),/refresh.*reason/i,'The internal transition also requires a reason on new retries');
 await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,{...retry,reason:'short'}),/reason/i,'Invalid reasons fail before provider access');assert.equal(h.calls.length,before);
 await assert.rejects(h.bookings.beginDepositRefundRetry.handler(h.ctx,{token:retry.token,bookingId:b._id,refundId:old.id,requestId:retry.requestId,expectedSnapshot:info.snapshot,reason:'short'}),/reason/i,'The internal transition independently validates the reason');
 old.status='pending';await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,retry),/not confirmed failed/);assert.equal(h.calls.length,before);old.status='failed';
 await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,retry),/returned.*balance|returned.*funds/i,'A failed status alone cannot authorize a replacement refund');
 assert.equal(h.calls.length,before,'Missing returned-funds proof never issues a replacement refund');
 await assert.rejects(h.bookings.beginDepositRefundRetry.handler(h.ctx,{token:retry.token,bookingId:b._id,refundId:old.id,requestId:retry.requestId,expectedSnapshot:info.snapshot,reason:retry.reason}),/returned.*balance|returned.*funds/i,'The internal transition also requires proof');
 for(const verifiedAt of [Date.now()-121000,Date.now()+60000])
  await assert.rejects(h.bookings.beginDepositRefundRetry.handler(h.ctx,{token:retry.token,bookingId:b._id,refundId:old.id,requestId:retry.requestId,expectedSnapshot:info.snapshot,reason:retry.reason,failureBalanceTransactionId:'txn_fixture',failureBalanceVerifiedAt:verifiedAt}),/returned.*balance|returned.*funds/i,'Stale or future proof cannot reserve a retry');
 old.failure_balance_transaction='txn_fixture';
 balanceReadFails=true;await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,retry),/Synthetic Stripe balance read failed/);balanceReadFails=false;
 assert.equal(h.calls.length,before,'A balance read failure cannot create a replacement refund');assert.equal(b.depositReturnReceiptHistory?.length??0,0);
 const validBalance={id:'txn_fixture',source:old.id,type:'refund_failure',currency:'gbp',amount:5000,status:'available'};
 for(const change of [{status:'pending'},{source:'re_other'},{amount:4999},{currency:'usd'},{type:'charge'},{id:'txn_other'}]){
  returnedBalance={...validBalance,...change};await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,retry),/returned.*balance|returned.*funds/i);assert.equal(h.calls.length,before);
 }
 returnedBalance=validBalance;
 old.failure_balance_transaction={id:'txn_fixture'};
 const rolloutMutation=h.ctx.runMutation;
 process.env.DEPOSIT_REFUND_RETRY_REASON_ENFORCED='disabled';
 h.ctx.runMutation=async(ref,args)=>{if(ref==='bookings.beginDepositRefundRetry')process.env.DEPOSIT_REFUND_RETRY_REASON_ENFORCED='enabled';return rolloutMutation(ref,args)};
 try{await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,{...retry,reason:undefined}),/refresh.*reason/i,'The authoritative reservation rechecks enforcement after the provider read');}finally{h.ctx.runMutation=rolloutMutation;process.env.DEPOSIT_REFUND_RETRY_REASON_ENFORCED='enabled';}
 assert.equal(h.calls.length,before,'A flag change during preparation cannot issue a refund without the reason');
 const originalMutation=h.ctx.runMutation,validToken=process.env.ADMIN_TOKEN;
 h.ctx.runMutation=async(ref,args)=>{if(ref==='bookings.beginDepositRefundRetry')process.env.ADMIN_TOKEN='revoked-fixture';return originalMutation(ref,args)};
 try{await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,retry),/unauthorized/i,'Authority is rechecked in the atomic reservation');}finally{h.ctx.runMutation=originalMutation;process.env.ADMIN_TOKEN=validToken;}
 assert.equal(h.calls.length,before);
 const otherAccount=fixtures.put('accounts',{email:'other-renter@example.invalid'});
 h.ctx.runMutation=async(ref,args)=>{if(ref==='bookings.beginDepositRefundRetry')await fixtures.db.patch(b._id,{accountId:otherAccount._id});return originalMutation(ref,args)};
 try{await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,retry),/refund changed after review/i,'A changed renter invalidates the provider proof');}finally{h.ctx.runMutation=originalMutation;await fixtures.db.patch(b._id,{accountId:account._id});}
 assert.equal(h.calls.length,before);
 h.setStatus('succeeded');await h.checkout.retryDepositRefund.handler(h.ctx,retry);assert.equal(h.calls.length,before+1);assert(b.depositRefunded);assert.equal(b.depositReturnReceiptHistory.length,1);assert.equal(b.depositReturnReceiptHistory[0].stripeRefundId,old.id);assert.notEqual(b.depositReturnReceipts[0].stripeRefundId,old.id);assert.equal(b.depositReturnReceipts[0].attemptKey,retry.requestId);assert.equal(b.returnStatement.depositRefundState,'succeeded');assert.equal(b.returnStatement.securityRefundedConfirmed,50);
 assert.equal(b.depositReturnReceiptHistory[0].failureBalanceTransactionId,'txn_fixture');
 const auditEntry=fixtures.tables.get('deposit_refund_retry_audit').find(row=>row.bookingId===b._id);
 await fixtures.db.delete(auditEntry._id);
 await h.checkout.retryDepositRefund.handler(h.ctx,{...retry,reason:undefined});assert.equal(h.calls.length,before+1,'An already-reserved legacy retry can resume without creating another refund');
 await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,retry),/reason|earlier/i,'A reason cannot be retroactively attached to an old retry');
 fixtures.put('deposit_refund_retry_audit',auditEntry);
 assert.equal(b.depositRefundRetryAudit,undefined,'Internal reasons are not embedded in renter booking records');
 const audited=await h.bookings.depositSettlementStatus.handler(h.ctx,{token:process.env.ADMIN_TOKEN,bookingId:b._id});assert.equal(audited.retryAudit[0].reason,'Original transfer returned by bank');
 await assert.rejects(h.bookings.depositSettlementStatus.handler(h.ctx,{token:'wrong-admin-token',bookingId:b._id}),/unauthorized/i,'Only finance-authorized readers can access retry notes');
 assert.deepEqual(fixtures.tables.get("deposit_refund_retry_audit")?.filter(row=>row.bookingId===b._id).map(({requestId,refundId,reason,capturedHold})=>({requestId,refundId,reason,capturedHold})),[{requestId:retry.requestId,refundId:old.id,reason:'Original transfer returned by bank',capturedHold:false}],'Reviewed retry reason is stored with its original receipt and request');
 await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,{...retry,reason:'A different recovery explanation'}),/reason|reused|match/i,'A replay cannot change the approved reason');
 delete b.depositReturnReceiptHistory[0].failureBalanceTransactionId;delete b.depositReturnReceiptHistory[0].failureBalanceVerifiedAt;
 returnedBalance=undefined;await h.checkout.retryDepositRefund.handler(h.ctx,retry);assert.equal(h.calls.length,before+1,'A pre-existing reviewed retry without new proof never creates a second refund or requires a fresh balance read');
 await assert.rejects(h.checkout.retryDepositRefund.handler(h.ctx,{...retry,requestId:'fixture-different-retry-5678'}));assert.equal(h.calls.length,before+1,'A different request cannot retry the superseded refund, even with stale review state');
 assert((await h.checkout.reconcileDepositRefund.handler(h.ctx,{refundId:old.id})).ignored,'obsolete old attempt cannot replace the new receipt');assert.equal((await h.bookings.depositSettlementStatus.handler(h.ctx,{token:process.env.ADMIN_TOKEN,bookingId:b._id})).state,'succeeded');
 const updates=()=>h.scheduled.filter(([,ref,args])=>ref==='invoice.depositRefundSettledEmail'&&args.bookingId===b._id);
 assert.equal(updates().length,1,'Final settlement after a pending return statement queues one customer update');
 await event({...b.depositReturnReceipts[0],id:b.depositReturnReceipts[0].stripeRefundId,metadata:{dbc_deposit_return_booking:b._id}});
 assert.equal(updates().length,1,'Duplicate provider updates do not queue another customer receipt');
 // A stale mapper may complete after a newer bank receipt, even though
 // both started with valid provider responses.
 await h.bookings.recordDepositReturnReceipt.handler(h.ctx,{bookingId:b._id,receipt:{...b.depositReturnReceipts[0],status:'failed'}});
 assert.equal(b.depositReturnReceipts[0].status,'succeeded','Stale failed observation cannot undo a verified deposit refund');
 assert.equal(b.returnStatement.depositRefundState,'succeeded');
 const chatReceipts=()=>fixtures.tables.get('messages')?.filter(row=>row.bookingId===b._id&&row.text?.includes('Stripe confirmed your £50.00 security refund'))??[];
 assert.equal(chatReceipts().length,1,'Final settlement posts exactly one confirmation in the rental conversation');
 assert.deepEqual(chatReceipts()[0].meta,{kind:'security_refund_confirmed',source:'deposit',amountPence:5000,returnStartedAt:b.returnDecision.startedAt});
 assert.equal(fixtures.tables.get('renter_notifications').find(row=>row.messageId===chatReceipts()[0]._id).notice,'security_refund_confirmed');
 const other=h.rental(50);old.metadata.dbc_deposit_return_booking=other._id;assert((await h.checkout.reconcileDepositRefund.handler(h.ctx,{refundId:old.id})).ignored);assert.equal(other.status,'active');
 const paused=h.rental(50);h.setApproval(true);await assert.rejects(h.checkout.markReturned.handler(h.ctx,h.selection(paused,0,0)),e=>e.data?.code==='DEPOSIT_REFUND_REVIEW');
 const awaiting=await h.bookings.depositSettlementStatus.handler(h.ctx,{token:process.env.ADMIN_TOKEN,bookingId:paused._id});assert.equal(awaiting.state,'awaiting_approval');assert.equal(awaiting.receipts[0].approvalUrl,'https://dashboard.stripe.com/settings/approvals/requests/apreq_fixture');assert(!paused.returnStatement,'approval delay never issues a misleading completion statement');
 const beforeApprovalCheck=h.calls.length;await h.checkout.recoverDepositReturn.handler(h.ctx,{bookingId:paused._id,attempt:0});assert.equal(h.calls.length,beforeApprovalCheck,'Background checks never approve or create another refund while Stripe approval is outstanding');assert.equal(paused.depositReturnReceipts[0].status,'awaiting_approval');
 h.setApproval(false);const approved={id:'re_approved_fixture',status:'succeeded',currency:'gbp',amount:5000,payment_intent:paused.stripePaymentIntentId,metadata:{dbc_deposit_return_booking:paused._id,dbc_deposit_return_source:paused.stripePaymentIntentId,dbc_deposit_return_pence:'5000'}};h.provider.set('approved-fixture',approved);const count=h.calls.length;assert.equal(await event({...approved,status:'pending'}),true);assert(paused.depositRefunded);assert(paused.returnStatement);assert.equal(h.calls.length,count,'approved original receipt callback resumes without creating another refund');assert.equal(paused.depositReturnReceipts[0].approvalRequestId,'apreq_fixture');
 const sent=[];
 let mailResult={sent:false,state:'failed'};
 fixtures.setMock('./lib/rentalContextEmail',{sendRentalContextEmail:async(...args)=>{sent.push(args.slice(1));return mailResult;}});
 const invoice=fixtures.load('convex/invoice.ts');
 const mailCtx={scheduler:h.ctx.scheduler,runQuery:(ref,args)=>{
  assert.equal(ref,'bookings.depositRefundSettledContext');
  return h.bookings.depositRefundSettledContext.handler(h.ctx,args);
 }};
 const mailArgs={bookingId:b._id,source:'deposit',attempt:0};
 await invoice.depositRefundSettledEmail.handler(mailCtx,mailArgs);
 assert.equal(sent.length,1);
 assert.equal(sent[0][2].to,account.email);
 assert.match(sent[0][2].html,/Stripe confirmed your £50.00 security refund to the original payment method/);
 assert.equal(sent[0][3],account._id);
 assert.equal(updates().length,2,'A definite delivery failure schedules the same receipt again');
 mailResult={sent:true,state:'sent'};
 await invoice.depositRefundSettledEmail.handler(mailCtx,{...mailArgs,attempt:1});
 assert.equal(sent[0][1],sent[1][1],'Delivery retries use a single tracked email key');
 assert.equal(updates().length,2,'Accepted delivery stops scheduled retries');
 await invoice.depositRefundSettledEmail.handler(mailCtx,{...mailArgs,bookingId:other._id});
 assert.equal(sent.length,2,'An unsettled rental cannot send a confirmation');
 const postedRefund=[...h.provider.values()].find(row=>row.id===b.depositReturnReceipts[0].stripeRefundId);
 const beforeProviderFailure=h.calls.length;
 postedRefund.status='failed';
 assert.equal(await event(postedRefund,'invalid signature','refund.failed'),false);
 assert.equal(b.depositReturnReceipts[0].status,'succeeded');
 assert.equal(await event(postedRefund,undefined,'refund.failed'),true);
 assert.equal(b.depositReturnReceipts[0].status,'failed','A signed failure confirmed by a fresh Stripe read supersedes its earlier success');
 assert.equal(b.returnStatement.securityRefundedConfirmed,0);
 assert.equal(b.depositRefunded,false);
 assert.equal(h.calls.length,beforeProviderFailure,'A reversal updates the record and never initiates another refund');
 const corrections=()=>fixtures.tables.get('messages').filter(row=>row.bookingId===b._id&&row.meta?.kind==='security_refund_failed');
 assert.equal(corrections().length,1,'The renter receives one correction after an earlier confirmed refund fails');
 assert.equal(await sent[1][5](),false,'A queued email rechecks the exact settled receipt after its outbox claim');
 assert.match(corrections()[0].text,/£50\.00 security refund.*failed.*team will review/i);
 assert.equal(corrections()[0].accountId,account._id,'A correction reaches only the original rental account');
 assert.equal(alerts.length,1,'The initial failure created one admin alert before the scoped retry');
 assert.equal(fixtures.tables.get('admin_notifications').filter(row=>row.kind==='deposit_refund_failure'&&row.bookingId===b._id).length,2,'The newly failed retry has its own admin alert');
 assert.equal(await event(postedRefund,undefined,'refund.failed'),true);
 assert.equal(corrections().length,1,'Replayed failure cannot post another correction');
 const manual=h.rental(50);h.setApproval(false);h.setStatus('pending');
 await h.checkout.markReturned.handler(h.ctx,h.selection(manual,0,0));
 const manualReceipt=[...h.provider.values()].find(row=>row.payment_intent===manual.stripePaymentIntentId);
 manualReceipt.status='succeeded';
 const checkCtx={...h.ctx,runQuery:(ref,args)=>ref==='bookings.depositSettlementStatus'
   ?h.bookings.depositSettlementStatus.handler(h.ctx,args):h.ctx.runQuery(ref,args)};
 const checkArgs={token:process.env.ADMIN_TOKEN,bookingId:manual._id,capturedHold:false};
 const beforeCheck=h.calls.length;
 await assert.rejects(h.checkout.refreshDepositRefund.handler(checkCtx,{...checkArgs,token:'foreign-renter'}),/unauthorized/);
 assert.deepEqual(await h.checkout.refreshDepositRefund.handler(checkCtx,{...checkArgs,capturedHold:true}),{ok:true,checked:0});
 assert.equal(manual.depositReturnReceipts[0].status,'pending','Captured-hold check cannot refresh the cash deposit receipt');
 assert.deepEqual(await h.checkout.refreshDepositRefund.handler(checkCtx,checkArgs),{ok:true,checked:1});
 assert.equal(manual.depositReturnReceipts[0].status,'succeeded');
 assert.equal(manual.returnStatement.securityRefundedConfirmed,50);
 assert.equal(h.calls.length,beforeCheck,'Explicit Stripe status check does not create, resume, or retry a refund');
 console.log('PASS actual signed refund webhook and retry: invalid signature denied, fresh bank receipt defeats stale events, failures visible, operator confirmation + fresh failure attestation, original-card retry history/identity, replay and foreign/obsolete receipt guards. No real provider/data/messages.');
})().catch(e=>{console.error(e);process.exitCode=1});
