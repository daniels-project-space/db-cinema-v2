/** Actual completion worker and claims; delivery is captured, never sent. */
const assert = require('node:assert/strict');
const { load, db, docs, put, setMock, tables } = require('./lib/rentalTestHarness.cjs');
const deliveries = [];
let deliver = false, ambiguous = true, rejectPdf = false, fetches = 0, failFinish = false, beforeProviderReply, duringPdf, afterOutboxClaim;
process.env.INBOUND_REPLY_ADDRESS = 'support@resend-inbox.example.invalid';
process.env.OWNER_EMAIL = 'info@dbcinemarentals.com';
setMock('./lib/mailer', {
  sendMail: async (...args) => { deliveries.push(args.at(-1)); return deliver; },
  sendBusinessMailTracked: async mail => {
    deliveries.push(mail);
    await beforeProviderReply?.(mail);
    return { sent: deliver, ambiguous: deliver ? false : ambiguous, ...(deliver ? { resendEmailId: `resend-${deliveries.length}` } : {}) };
  },
});
const bookings = load('convex/bookings.ts'), invoice = load('convex/invoice.ts'), inbox = load('convex/emailInbox.ts');
process.env.INVOICE_SECRET = 'fixture-private-invoice-key';
process.env.APP_URL = 'https://completion.example.invalid';
const statement = { number:'DBC-R-FIXTURE', issuedAt:Date.now(), actualReturnedAt:Date.now(),
  supplierName:'DB Cinema Rentals', customerName:'Synthetic renter', customerEmail:'fixture@example.invalid',
  lineItems:[], subtotal:100, discount:0, deliveryFee:0, creditApplied:0, checkoutPaid:200,
  securityPaid:100, securityRefunded:75, securityRefundedConfirmed:75, depositRefundState:'succeeded', savedCardLimit:400,
  securityPolicyVersion:'2026-10-refundable-deposit-v1', depositKept:25,
  damageTotal:25, damageAssessed:150, damageFromHold:0,
  damageNote:'Inspected casing damage; repair estimate recorded.', lateAssessed:0, lateWaived:0, lateBreakdown:[] };
const row = put('bookings', { status:'returned', guestEmail:statement.customerEmail, returnStatement:statement });
let pdf;
global.fetch = async (url, options) => {
  fetches++;
  assert.match(url, new RegExp(`^${process.env.APP_URL}/api/invoice/bookings-[^?]+\\?phase=return$`));
  assert.equal(options.headers['x-invoice-key'],process.env.INVOICE_SECRET);
  await duringPdf?.();
  return new Response(rejectPdf ? 'not a PDF' : pdf, { headers:{'content-type':rejectPdf?'text/html':'application/pdf'} });
};
const ctx = { db, scheduler:{runAfter:async()=>{}}, runMutation:async(ref,args)=>{
    if (ref === 'emailInbox.prepareReturnStatementEmail') {
      const claim = await inbox.prepareReturnStatementEmail.handler(ctx,args);
      if (claim.state === 'claimed') await afterOutboxClaim?.();
      return claim;
    }
    if (ref === 'emailInbox.finishReturnStatementEmail') {
      if (failFinish) { failFinish = false; throw Error('synthetic outbox failure'); }
      return inbox.finishReturnStatementEmail.handler(ctx,args);
    }
    return bookings[ref.split('.')[1]].handler(ctx,args);
  }, runQuery:async(ref,args)=>ref==='emailInbox.returnStatementDispatchCurrent'?inbox.returnStatementDispatchCurrent.handler(ctx,args):bookings[ref.split('.')[1]].handler(ctx,args) };
(async()=>{
  const React=require('react'), {Document,Page,Text,renderToBuffer}=await import('@react-pdf/renderer');
  pdf=await renderToBuffer(React.createElement(Document,null,React.createElement(Page,null,
    React.createElement(Text,null,'Fixture completion: £100 paid; £25 retained; £75 refunded. '+statement.damageNote))));
  const blockedAccount=put('accounts',{email:'blocked-fixture@example.invalid',blockedAt:Date.now(),emailVerifiedAt:Date.now()-1000});
  const blockedBooking=put('bookings',{status:'returned',accountId:blockedAccount._id,guestEmail:blockedAccount.email,pickedUpAt:Date.now()-86400000,returnStatement:{...statement,customerEmail:blockedAccount.email}});
  const beforeBlocked=deliveries.length;
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:blockedBooking._id});
  assert.equal(deliveries.length,beforeBlocked,'Blocked rental accounts do not receive automated return statements');
  const newlyBlockedAccount=put('accounts',{email:'newly-blocked@example.invalid',emailVerifiedAt:Date.now()-1000});
  const newlyBlockedBooking=put('bookings',{status:'returned',accountId:newlyBlockedAccount._id,guestEmail:newlyBlockedAccount.email,pickedUpAt:Date.now()-86400000,returnStatement:{...statement,customerEmail:newlyBlockedAccount.email}});
  afterOutboxClaim=async()=>await db.patch(newlyBlockedAccount._id,{blockedAt:Date.now()});
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:newlyBlockedBooking._id});
  afterOutboxClaim=undefined;
  assert.equal(deliveries.length,beforeBlocked,'Blocking an account after outbox claim fences dispatch');
  await db.patch(blockedAccount._id,{blockedAt:undefined});
  deliver=true;
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:blockedBooking._id});
  assert.equal(deliveries.length,beforeBlocked+1,'A later retry can send after the account is unblocked');
  assert.equal(blockedBooking.returnStatementEmailStatus,'sent');
  await db.patch(blockedAccount._id,{blockedAt:Date.now()});
  await db.patch(blockedBooking._id,{returnStatementEmailStatus:'failed',returnStatementEmailAmbiguous:false});
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:blockedBooking._id});
  assert.equal(deliveries.length,beforeBlocked+1,'A saved sent receipt never sends again after blocking');
  assert.equal(blockedBooking.returnStatementEmailStatus,'sent','A saved sent receipt can finalize after blocking');
  deliveries.length=beforeBlocked;deliver=false;
  const tasks=[];
  const localCtx={...ctx,scheduler:{runAfter:async(...args)=>tasks.push(args)}};
  const noShowAccount=put('accounts',{email:'no-show@example.invalid'});
  const noticeAccount=put('accounts',{email:'notice@example.invalid'});
  const noticeBooking=put('bookings',{status:'returned',accountId:noticeAccount._id,guestEmail:noticeAccount.email,returnStatement:{...statement,customerEmail:noticeAccount.email},returnStatementEmailStatus:'sending',returnStatementEmailGeneration:1,returnStatementEmailAttemptAt:Date.now()});
  await bookings.markReturnStatementEmail.handler(localCtx,{bookingId:noticeBooking._id,generation:1,sent:false,ambiguous:false});
  for(let generation=2;generation<=3;generation++){
    await db.patch(noticeBooking._id,{returnStatementEmailStatus:'sending',returnStatementEmailGeneration:generation,returnStatementEmailAttemptAt:Date.now()+generation});
    await bookings.markReturnStatementEmail.handler(localCtx,{bookingId:noticeBooking._id,generation,sent:false,ambiguous:true});
  }
  assert.equal((tables.get('admin_notifications')??[]).filter(n=>n.bookingId===noticeBooking._id&&n.title==='Return statement delivery uncertain').length,1,'Repeated uncertain results for one statement produce one owner alert');
  assert.equal((tables.get('admin_notifications')??[]).filter(n=>n.bookingId===noticeBooking._id&&n.title==='Return statement email needs attention').length,1,'A definite rejection and an uncertain result remain distinct');
  await db.patch(noticeBooking._id,{returnStatementEmailStatus:'sending',returnStatementEmailGeneration:4});
  await bookings.markReturnStatementEmail.handler(localCtx,{bookingId:noticeBooking._id,generation:4,sent:true});
  assert.equal((tables.get('admin_notifications')??[]).filter(n=>n.bookingId===noticeBooking._id&&n.title==='Return statement emailed').length,1,'A later accepted delivery still reports the changed outcome');
  const noShow=put('bookings',{status:'returned',accountId:noShowAccount._id,verificationProvider:'didit',idVerifyStatus:'required',checkoutPaidAt:Date.now()-5*86400000,guestEmail:noShowAccount.email,pickupTime:'10:00',returnTime:'20:00',depositAmount:0,subtotal:100,total:100,lineItems:[{title:'Camera',qty:1,start:Date.now()-4*86400000,end:Date.now()-3*86400000,lineTotal:100}]});
  await bookings.recordLateFee.handler(localCtx,{bookingId:noShow._id,actualReturnedAt:Date.now()-86400000,amount:0,breakdown:[]});
  assert.equal(noShow.returnStatementEmailStatus,'suppressed','No-show return statement stays available without scheduling an unnecessary email');
  assert(!tasks.some(([,ref])=>ref==='invoice.returnSettlementEmail'),'No routine no-show statement is queued');
  assert(!(tables.get('renter_notifications')??[]).some(event=>event.bookingId===noShow._id),'A no-show does not get the routine return push either');
  const returned=put('bookings',{...noShow,_id:'bookings-collected-return-alert',returnStatement:undefined,actualReturnedAt:undefined,pickedUpAt:Date.now()-4*86400000});
  const returnArgs={bookingId:returned._id,actualReturnedAt:Date.now()-86400000,amount:0,breakdown:[]};
  await bookings.recordLateFee.handler(localCtx,returnArgs);
  await bookings.recordLateFee.handler(localCtx,returnArgs);
  const returnedAlerts=tables.get('renter_notifications').filter(event=>event.bookingId===returned._id);
  assert.equal(returnedAlerts.length,1,'Recorded return retries produce one statement notice');
  assert.equal(returnedAlerts[0].notice,'return_statement_ready');
  assert.equal((await db.get(returnedAlerts[0].messageId)).meta.issuedAt,returned.returnStatement.issuedAt);
  const chat = load('convex/chat.ts');
  put('sessions',{token:'return-fixture-token',accountId:noShowAccount._id,expiresAt:Date.now()+60000});
  const returnMessage = async () => (await chat.myThread.handler(localCtx, {token:'return-fixture-token',bookingId:returned._id}))
    .find(message=>message._id===returnedAlerts[0].messageId);
  assert.equal((await returnMessage()).returnStatementReady,true);
  const sourceIssuedAt = returned.returnStatement.issuedAt;
  returned.returnStatement.issuedAt = sourceIssuedAt - 1;
  assert.equal((await returnMessage()).returnStatementReady,undefined,'An older statement notice is informational only');
  returned.returnStatement.issuedAt = sourceIssuedAt;
  returned.returnStatementEmailStatus = 'suppressed';
  assert.equal((await returnMessage()).returnStatementReady,undefined,'The suppressed notice cannot expose an action');
  returned.returnStatementEmailStatus = 'pending';
  noShow.returnStatementEmailStatus='pending';
  const deliveriesBeforeNoShow=deliveries.length,fetchesBeforeNoShow=fetches;
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:noShow._id});
  assert.equal(noShow.returnStatementEmailStatus,'suppressed','A previously queued statement is rechecked at claim time');
  assert.equal(deliveries.length,deliveriesBeforeNoShow);assert.equal(fetches,fetchesBeforeNoShow,'Suppressed retry never fetches or emails a statement');
  const staleNoShow = put('bookings',{...noShow,_id:undefined,idVerifyStatus:'verified',idVerificationSource:undefined,
    returnStatementEmailStatus:'pending',returnStatementEmailGeneration:0});
  assert.equal(await bookings.claimReturnStatementEmail.handler(ctx,{bookingId:staleNoShow._id}),false,
    'A legacy verified label without Didit approval evidence cannot enable a no-show follow-up');
  const changedDuringPdf = put('bookings',{...noShow,_id:undefined,pickedUpAt:Date.now()-2*86400000,
    returnStatementEmailStatus:'pending',returnStatementEmailGeneration:0});
  const obsoleteGeneration = await bookings.claimReturnStatementEmail.handler(ctx,{bookingId:changedDuringPdf._id});
  const statementSnapshot = async bookingId => (await bookings.returnStatementContext.handler(ctx,{bookingId})).snapshot;
  const obsoleteSnapshot = await statementSnapshot(changedDuringPdf._id);
  assert.equal(obsoleteGeneration,1);
  await db.patch(changedDuringPdf._id,{pickedUpAt:undefined});
  assert.equal((await inbox.prepareReturnStatementEmail.handler(ctx,{bookingId:changedDuringPdf._id,generation:obsoleteGeneration,
    statementSnapshot:obsoleteSnapshot,recipientEmail:changedDuringPdf.guestEmail,subject:'Return statement',text:'Return statement'})).ok,false,
    'Pickup removed during PDF work invalidates delivery before an outbox row is created');
  assert.equal(changedDuringPdf.returnStatementEmailStatus,'suppressed');
  const stoppedAfterClaim=put('bookings',{...noShow,_id:'bookings-no-show-after-outbox',pickedUpAt:Date.now()-2*86400000,
    returnStatementEmailStatus:'pending',returnStatementEmailGeneration:0});
  afterOutboxClaim=async()=>await db.patch(stoppedAfterClaim._id,{pickedUpAt:undefined});
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:stoppedAfterClaim._id});
  afterOutboxClaim=undefined;
  assert.equal(stoppedAfterClaim.returnStatementEmailStatus,'suppressed','A confirmed-unsent no-show leaves the retry queue');
  assert.equal(deliveries.length,deliveriesBeforeNoShow);
  const ambiguousNoShow=put('bookings',{...noShow,_id:'bookings-no-show-ambiguous',returnStatementEmailStatus:'sending',
    returnStatementEmailAttemptAt:Date.now()-25*3600000,returnStatementEmailIdempotencyStartedAt:Date.now()-25*3600000,
    returnStatementEmailAmbiguous:true});
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:ambiguousNoShow._id});
  assert.equal(ambiguousNoShow.returnStatementEmailStatus,'delivery_unknown','An expired ambiguous send leaves the retry queue for review even if the rental is now suppressed');
  assert(!(await bookings.dueReturnStatementEmails.handler(ctx,{})).includes(ambiguousNoShow._id));
  noShow.returnStatement.securityRefunded=10;
  assert.equal(await bookings.claimReturnStatementEmail.handler(ctx,{bookingId:noShow._id}),1,'A later real financial settlement is not suppressed');
  const collected={...noShow,_id:undefined,pickedUpAt:Date.now()-2*86400000,returnStatementEmailStatus:'pending',returnStatementEmailGeneration:0,returnStatement:{...noShow.returnStatement,securityRefunded:0}};
  const collectedBooking=put('bookings',collected);
  assert.equal(await bookings.claimReturnStatementEmail.handler(ctx,{bookingId:collectedBooking._id}),1,'Actual pickup remains eligible for a transactional statement');
  const verifiedBooking=put('bookings',{...collected,_id:undefined,pickedUpAt:undefined,idVerifyStatus:'verified',idVerificationSource:'didit',
    idVerifiedAt:Date.now()-5*86400000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}});
  assert.equal(await bookings.claimReturnStatementEmail.handler(ctx,{bookingId:verifiedBooking._id}),1,'A verified booking is not classified as never verified');
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:row._id});
  assert.equal(row.returnStatementEmailStatus,'failed');
  assert.equal(row.returnStatementEmailAmbiguous,true,'A lost/uncertain provider response remains retryable while the idempotency window is valid');
  assert.equal(deliveries.length,1);
  const mail=deliveries[0]; assert.equal(mail.to,statement.customerEmail);
  assert.equal(mail.deliveryKey,`return-statement:${row._id}`,'Return statement retries use a deterministic Resend idempotency key');
  const outbound=tables.get('email_messages').find(message=>message.providerId===`return-statement:${row._id}`);
  const emailThread=docs.get(outbound.threadId);
  assert.equal(outbound.transport,'resend','Return statements use the business Resend sender unless the Gmail reply transport is fully enabled and connected');
  assert.equal(outbound.sender,'info@dbcinemarentals.com','The public return-statement sender is the configured info@ address');
  assert.equal(outbound.state,'uncertain','An ambiguous provider result remains visible in the central inbox');
  assert.equal(emailThread.bookingId,row._id,'The tracked return statement is linked to its rental');
  assert.equal(mail.replyTo,`gaffer+${emailThread.replyKey}@resend-inbox.example.invalid`,'Return statement delivery is routed through a tracked Gaffer reply alias');
  assert(mail.html.includes('Deposit retained £25.00')); assert(mail.html.includes(statement.damageNote));
  assert(mail.html.includes('original payment method')); assert(mail.html.includes('5–10 business days')); assert(mail.html.includes('Refunds confirmed by Stripe')); assert(!mail.html.includes('Confirmed bank refunds'));
  assert.equal(Buffer.from(mail.attachments[0].content,'base64').compare(pdf),0);
  row.returnStatementEmailStatus='sending'; row.returnStatementEmailAttemptAt=Date.now();
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:row._id});
  assert.equal(deliveries.length,1,'Active delivery claim excludes another worker');
  row.returnStatementEmailAttemptAt=Date.now()-16*60000; deliver=true; ambiguous=false;
  beforeProviderReply = async () => {
    const text = 'I have a new question about the equipment return.';
    const received = put('email_messages', { threadId: emailThread._id, bookingId: row._id, direction: 'in', sender: row.guestEmail, text, state:'received', at: Date.now() });
    await db.patch(emailThread._id, { lastAt: received.at, lastText: text, lastDirection: 'in', latestInboundMessageId: received._id, unreadOwner: 1 });
  };
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:row._id});
  beforeProviderReply = undefined;
  assert.equal(row.returnStatementEmailStatus,'sent'); assert(row.returnStatementEmailedAt);
  assert.match(emailThread.lastText,/new question about the equipment return/,'Return email completion cannot hide an inbound received after the document was queued');
  assert.equal(emailThread.lastDirection,'in'); assert.equal(emailThread.unreadOwner,1);
  assert.equal(deliveries.at(-1).deliveryKey,mail.deliveryKey,'Failed retries reuse the original Resend idempotency key');
  assert.equal(deliveries.at(-1).replyTo,mail.replyTo,'Retries preserve the tracked Gaffer reply address');
  assert.equal(tables.get('email_messages').filter(message=>message.providerId===`return-statement:${row._id}`).length,1,'Retries reuse one central outbox row');
  assert.equal(outbound.state,'sent');
  const before=fetches; await invoice.returnSettlementEmail.handler(ctx,{bookingId:row._id});
  assert.equal(fetches,before,'Sent statements neither regenerate nor resend');

  const concurrentEmail='concurrent-return@example.invalid';
  const concurrent=put('bookings',{status:'returned',guestEmail:concurrentEmail,returnStatement:{...statement,number:'DBC-R-CONCURRENT',customerEmail:concurrentEmail}});
  const beforeConcurrent=deliveries.length;
  await Promise.all([
    invoice.returnSettlementEmail.handler(ctx,{bookingId:concurrent._id}),
    invoice.returnSettlementEmail.handler(ctx,{bookingId:concurrent._id}),
  ]);
  assert.equal(concurrent.returnStatementEmailStatus,'sent');
  assert.equal(deliveries.length,beforeConcurrent+1,'Concurrent claims send a return statement once');
  assert.equal(tables.get('email_messages').filter(message=>message.providerId===`return-statement:${concurrent._id}`).length,1,'Concurrent retries retain one central outbox row');

  const raceEmail='outbox-race@example.invalid';
  const race=put('bookings',{status:'returned',guestEmail:raceEmail,returnStatement:{...statement,number:'DBC-R-OUTBOX',customerEmail:raceEmail}});
  const raceCount=deliveries.length;
  afterOutboxClaim=async()=>await db.patch(race._id,{returnStatement:{...race.returnStatement,depositRefundState:'pending',securityRefundedConfirmed:0}});
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:race._id});
  afterOutboxClaim=undefined;
  assert.equal(deliveries.length,raceCount,'The mailer never receives a PDF superseded after the outbox claim');
  assert.equal(race.returnStatementEmailStatus,'failed');
  const raceOutbox=tables.get('email_messages').find(message=>message.providerId===`return-statement:${race._id}`);
  assert.equal(raceOutbox.state,'failed');
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:race._id});
  assert.equal(deliveries.length,raceCount+1,'A confirmed-unsent attempt can retry with the updated statement');
  assert.equal(raceOutbox.state,'sent');

  const routingEmail='route-race@example.invalid';
  const routing=put('bookings',{status:'returned',guestEmail:routingEmail,returnStatement:{...statement,number:'DBC-R-ROUTE',customerEmail:routingEmail}});
  const beforeRouteChange=deliveries.length;
  let routingOutbox;
  afterOutboxClaim=async()=>{
    routingOutbox=tables.get('email_messages').find(message=>message.providerId===`return-statement:${routing._id}`);
    await db.patch(routingOutbox.threadId,{email:'invalidated@example.invalid'});
  };
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:routing._id});
  afterOutboxClaim=undefined;
  assert.equal(deliveries.length,beforeRouteChange);
  assert.equal(routingOutbox.state,'failed','A route change cannot leave a confirmed-unsent outbox lease active');
  assert.equal(routingOutbox.leaseUntil,undefined);
  await db.patch(routingOutbox.threadId,{email:routingEmail});
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:routing._id});
  assert.equal(deliveries.length,beforeRouteChange+1,'Correcting the thread allows an immediate safe retry');
  assert.equal(routingOutbox.state,'sent');

  const changingEmail = 'updated-settlement@example.invalid';
  const changing = put('bookings',{status:'returned',guestEmail:changingEmail,returnStatement:{...statement,number:'DBC-R-CHANGING',customerEmail:changingEmail,
    depositRefundState:'pending',securityRefundedConfirmed:0}});
  const changingSnapshot = await statementSnapshot(changing._id), beforeChange = deliveries.length;
  duringPdf = async () => {
    await db.patch(changing._id,{returnStatement:{...changing.returnStatement,depositRefundState:'succeeded',securityRefundedConfirmed:75}});
    duringPdf = undefined;
  };
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:changing._id});
  assert.notEqual(await statementSnapshot(changing._id),changingSnapshot,'Settlement can change without a new issue time');
  assert.equal(deliveries.length,beforeChange,'A statement changed during PDF work never reaches the transport');
  assert.equal(changing.returnStatementEmailStatus,'failed','A pre-dispatch change can be retried safely');
  assert.equal(tables.get('email_messages').filter(message=>message.providerId===`return-statement:${changing._id}`).length,0);
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:changing._id});
  assert.equal(deliveries.length,beforeChange+1,'A fresh copy of the complete return statement is delivered once');
  assert.match(deliveries.at(-1).html,/Refunds confirmed by Stripe/);
  assert.equal(changing.returnStatementEmailStatus,'sent');

  const fenced=put('bookings',{status:'returned',guestEmail:'fenced@example.invalid',returnStatement:{...statement,customerEmail:'fenced@example.invalid'}});
  const firstGeneration=await bookings.claimReturnStatementEmail.handler(ctx,{bookingId:fenced._id});assert.equal(firstGeneration,1);
  const fenceArgs={bookingId:fenced._id,generation:firstGeneration,statementSnapshot:await statementSnapshot(fenced._id),recipientEmail:fenced.guestEmail,subject:'Return statement',text:'Return statement'};
  assert.equal((await inbox.prepareReturnStatementEmail.handler(ctx,fenceArgs)).state,'claimed');
  fenced.returnStatementEmailAttemptAt=Date.now()-16*60_000;
  const nextGeneration=await bookings.claimReturnStatementEmail.handler(ctx,{bookingId:fenced._id});assert.equal(nextGeneration,2);
  await bookings.markReturnStatementEmail.handler(ctx,{bookingId:fenced._id,generation:firstGeneration,sent:false});assert.equal(fenced.returnStatementEmailStatus,'sending','An expired worker cannot overwrite a later claim');
  assert.equal((await inbox.prepareReturnStatementEmail.handler(ctx,fenceArgs)).ok,false,'An expired worker cannot prepare a new delivery');
  assert.equal(await inbox.finishReturnStatementEmail.handler(ctx,{bookingId:fenced._id,generation:firstGeneration,result:'failed'}),false,'An expired worker cannot finalize the central outbox');

  const staleGmail=put('bookings',{status:'returned',guestEmail:'stale-gmail@example.invalid',returnStatement:{...statement,customerEmail:'stale-gmail@example.invalid'},returnStatementEmailStatus:'sending',returnStatementEmailGeneration:1});
  const staleArgs={bookingId:staleGmail._id,generation:1,statementSnapshot:await statementSnapshot(staleGmail._id),recipientEmail:staleGmail.guestEmail,subject:'Return statement',text:'Return statement'};
  const firstGmail=await inbox.prepareReturnStatementEmail.handler(ctx,staleArgs);assert.equal(firstGmail.state,'claimed');
  const staleOutbox=tables.get('email_messages').find(message=>message.providerId===`return-statement:${staleGmail._id}`);staleOutbox.transport='gmail';staleOutbox.leaseUntil=Date.now()-1;
  assert.equal((await inbox.prepareReturnStatementEmail.handler(ctx,staleArgs)).state,'uncertain','An expired Gmail send may have succeeded and must not be sent again automatically');
  assert.equal(staleOutbox.state,'uncertain');

  const recoveryEmail='outbox-recovery@example.invalid';
  const recovery=put('bookings',{status:'returned',guestEmail:recoveryEmail,returnStatement:{...statement,number:'DBC-R-RECOVERY',customerEmail:recoveryEmail}});
  failFinish=true;
  const originalLog=console.error; console.error=()=>{};
  try { await invoice.returnSettlementEmail.handler(ctx,{bookingId:recovery._id}); } finally { console.error=originalLog; }
  assert.equal(recovery.returnStatementEmailStatus,'failed','A failed outbox commit must not mark the booking email sent');
  assert.equal(recovery.returnStatementEmailAmbiguous,true,'Provider acceptance is uncertain until the outbox commit succeeds');
  const originalKey=deliveries.at(-1).deliveryKey;
  const outbox=tables.get('email_messages').find(message=>message.providerId===originalKey);
  outbox.leaseUntil=Date.now()-1;
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:recovery._id});
  assert.equal(recovery.returnStatementEmailStatus,'sent');
  assert.equal(outbox.state,'sent','A retry reconciles the central outbox');
  assert.equal(deliveries.at(-1).deliveryKey,originalKey,'Recovery reuses the provider idempotency key');

  const changedEmail='old-return-contact@example.invalid';
  const changed=put('bookings',{status:'returned',guestEmail:'new-return-contact@example.invalid',returnStatement:{...statement,number:'DBC-R-CHANGED',customerEmail:changedEmail}});
  const beforeChanged=deliveries.length;
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:changed._id});
  assert.equal(changed.returnStatementEmailStatus,'failed');
  assert.equal(deliveries.length,beforeChanged,'A recipient changed after return fails closed without sending');
  assert.equal(tables.get('email_messages').some(message=>message.providerId===`return-statement:${changed._id}`),false,'A stale recipient cannot claim an inbox outbox row');

  row.returnStatementEmailStatus='failed'; rejectPdf=true;
  const count=deliveries.length;
  const originalError=console.error; console.error=()=>{};
  try { await invoice.returnSettlementEmail.handler(ctx,{bookingId:row._id}); } finally { console.error=originalError; }
  assert.equal(row.returnStatementEmailStatus,'failed'); assert.equal(deliveries.length,count,'Invalid attachment cannot be delivered');

  const now=Date.now(), unknown=put('bookings',{status:'returned',returnStatement:{...statement,number:'DBC-R-UNKNOWN',issuedAt:now-26*60*60_000},returnStatementEmailStatus:'failed',returnStatementEmailAttemptAt:now-25*60*60_000,returnStatementEmailIdempotencyStartedAt:now-25*60*60_000,returnStatementEmailAmbiguous:true});
  const beforeUnknown=deliveries.length;
  assert.equal(await bookings.claimReturnStatementEmail.handler(ctx,{bookingId:unknown._id}),false);
  assert.equal(unknown.returnStatementEmailStatus,'delivery_unknown','An unresolved ambiguous send past 24h stops automatic resending');
  assert(tables.get('admin_notifications').some(n=>n.eventKey===`return-statement-delivery-unknown:${unknown._id}`),'Unknown delivery alerts the owner even for guest rentals');
  assert.equal(deliveries.length,beforeUnknown,'Unknown delivery is never retried automatically');

  const rejected=put('bookings',{status:'returned',returnStatement:{...statement,number:'DBC-R-REJECTED'},returnStatementEmailStatus:'failed',returnStatementEmailAttemptAt:now-30*60*60_000,returnStatementEmailIdempotencyStartedAt:now-30*60*60_000,returnStatementEmailAmbiguous:false});
  assert.equal(await bookings.claimReturnStatementEmail.handler(ctx,{bookingId:rejected._id}),1,'A definite provider rejection remains retryable after 24h');
  assert.equal(rejected.returnStatementEmailStatus,'sending');
  assert.equal(rejected.returnStatementEmailIdempotencyStartedAt,rejected.returnStatementEmailAttemptAt,'A definite rejection gets a fresh idempotency window before retry');

  const crashed=put('bookings',{status:'returned',returnStatement:{...statement,number:'DBC-R-CRASHED',issuedAt:now-26*60*60_000},returnStatementEmailStatus:'sending',returnStatementEmailAttemptAt:now-30*60_000});
  assert.equal(await bookings.claimReturnStatementEmail.handler(ctx,{bookingId:crashed._id}),false,'A crashed send beyond the provider window is never repeated');
  assert.equal(crashed.returnStatementEmailStatus,'delivery_unknown');
  rejectPdf=false;process.env.GMAIL_TRANSACTIONAL_ENABLED='true';delete process.env.GMAIL_CHAT_REPLY_ENABLED;
  const flagOnlyEmail='gmail-flag-only@example.invalid',flagOnly=put('bookings',{status:'returned',guestEmail:flagOnlyEmail,returnStatement:{...statement,number:'DBC-R-GMAIL-FLAG-ONLY',customerEmail:flagOnlyEmail}});
  const beforeFlagOnly=deliveries.length;
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:flagOnly._id});
  assert.equal(flagOnly.returnStatementEmailStatus,'sent');
  assert.equal(deliveries.length,beforeFlagOnly+1,'GMAIL_TRANSACTIONAL_ENABLED alone does not bypass the separately controlled chat-reply transport');
  const flagOnlyOutbox=tables.get('email_messages').find(message=>message.providerId===`return-statement:${flagOnly._id}`);
  assert.equal(flagOnlyOutbox.transport,'resend','A missing Gmail reply flag or connection safely selects the configured business Resend sender');
  assert.equal(flagOnlyOutbox.sender,'info@dbcinemarentals.com');

  process.env.GMAIL_CHAT_REPLY_ENABLED='true';process.env.GMAIL_OUTBOUND_ENABLED='true';
  process.env.GOOGLE_OAUTH_CLIENT_ID='fixture';process.env.GOOGLE_OAUTH_CLIENT_SECRET='fixture';
  process.env.GMAIL_TOKEN_ENCRYPTION_KEY=Buffer.alloc(32,5).toString('base64');
  process.env.GMAIL_DELIVERY_FINGERPRINT_KEY=Buffer.alloc(32,6).toString('base64');
  put('gmail_connections',{email:'dbcinemarentals@gmail.com',encryptedRefreshToken:'fixture-encrypted-token',senderAliasEmail:'info@dbcinemarentals.com',senderAliasVerifiedAt:Date.now()});
  const gmailMessages=[];let gmailOutcome='accepted';
  ctx.runAction=async(ref,args)=>{assert.equal(ref,'gmailTransport.send');gmailMessages.push(args.mail);return gmailOutcome==='accepted'?{status:'accepted',providerMessageId:'gmail-return',providerThreadId:'gmail-thread',messageId:'<return@example.invalid>'}:{status:gmailOutcome}};
  const gmailEmail='gmail-return@example.invalid',gmailBooking=put('bookings',{status:'returned',guestEmail:gmailEmail,returnStatement:{...statement,number:'DBC-R-GMAIL',customerEmail:gmailEmail}});
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:gmailBooking._id});assert.equal(gmailBooking.returnStatementEmailStatus,'sent');assert.equal(gmailMessages.length,1);assert.deepEqual(Buffer.from(gmailMessages[0].attachments[0].content,'base64'),pdf);
  const gmailOutbox=tables.get('email_messages').find(message=>message.providerId===`return-statement:${gmailBooking._id}`);assert.equal(gmailOutbox.transport,'gmail');assert.equal(gmailOutbox.gmailMessageId,'gmail-return');assert.equal(gmailOutbox.messageId,'<return@example.invalid>');assert.equal(gmailOutbox.providerThreadId,'gmail-thread');
  const uncertainEmail='gmail-uncertain@example.invalid',gmailUncertain=put('bookings',{status:'returned',guestEmail:uncertainEmail,returnStatement:{...statement,number:'DBC-R-GMAIL-UNCERTAIN',customerEmail:uncertainEmail}});gmailOutcome='uncertain';
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:gmailUncertain._id});assert.equal(gmailUncertain.returnStatementEmailAmbiguous,true);
  const guestAlerts=(tables.get('admin_notifications')??[]).filter(n=>n.bookingId===gmailUncertain._id&&n.title==='Return statement delivery uncertain');
  assert.equal(guestAlerts.length,1,'A guest rental also alerts the owner about an uncertain statement');
  assert.equal(guestAlerts[0].accountId,undefined,'Guest alerts do not invent an account association');
  const gmailCount=gmailMessages.length;delete process.env.GMAIL_TRANSACTIONAL_ENABLED;
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:gmailUncertain._id});assert.equal(gmailMessages.length,gmailCount,'an uncertain Gmail return statement is never resent or switched to Resend');
  assert.equal((tables.get('admin_notifications')??[]).filter(n=>n.bookingId===gmailUncertain._id&&n.title==='Return statement delivery uncertain').length,1,'A guest retry does not repeat the same alert');
  process.env.GMAIL_TRANSACTIONAL_ENABLED='true';gmailOutcome='failed_before_dispatch';const retryEmail='gmail-retry@example.invalid',gmailRetry=put('bookings',{status:'returned',guestEmail:retryEmail,returnStatement:{...statement,number:'DBC-R-GMAIL-RETRY',customerEmail:retryEmail}});
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:gmailRetry._id});assert.equal(gmailRetry.returnStatementEmailAmbiguous,false);delete process.env.GMAIL_TRANSACTIONAL_ENABLED;gmailOutcome='accepted';const beforeRetry=gmailMessages.length;
  await invoice.returnSettlementEmail.handler(ctx,{bookingId:gmailRetry._id});assert.equal(gmailRetry.returnStatementEmailStatus,'sent');assert.equal(gmailMessages.length,beforeRetry+1,'a definite failure retries on its pinned Gmail provider after a config change');
  console.log('PASS completion email worker: captured delivery with genuine rendered PDF, retention reason, failed delivery retry, exclusive claim, stale-claim recovery, sent dedupe and invalid PDF rejection. No real recipient contacted.');
})().catch(error=>{console.error(error);process.exitCode=1});
