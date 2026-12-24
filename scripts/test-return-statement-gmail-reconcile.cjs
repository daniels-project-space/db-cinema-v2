/** Exercise the real Gmail ledger, sync and inbox with a synthetic PDF and provider. */
const assert = require('node:assert/strict');
const {load,db,put,tables} = require('./lib/rentalTestHarness.cjs');
const {encryptGmailRefreshToken} = load('shared/gmailOAuth.ts');
const ledger=load('convex/gmailSendAttempts.ts'), connection=load('convex/gmailConnection.ts');
const inbox=load('convex/emailInbox.ts'), bookings=load('convex/bookings.ts');
const transport=load('convex/gmailTransport.ts'), sync=load('convex/gmailSync.ts'), invoice=load('convex/invoice.ts');
const {returnStatementDeliverySnapshot}=load('convex/lib/returnStatementDelivery.ts');
const encryptionKey=Buffer.alloc(32,7).toString('base64');
Object.assign(process.env,{GMAIL_OUTBOUND_ENABLED:'true',GMAIL_INBOUND_ENABLED:'true',GMAIL_TRANSACTIONAL_ENABLED:'true',GMAIL_CHAT_REPLY_ENABLED:'true',GMAIL_SENT_RECONCILIATION_ENABLED:'true',GMAIL_TOKEN_ENCRYPTION_KEY:encryptionKey,GMAIL_DELIVERY_FINGERPRINT_KEY:Buffer.alloc(32,9).toString('base64'),GOOGLE_OAUTH_CLIENT_ID:'client',GOOGLE_OAUTH_CLIENT_SECRET:'secret',INBOUND_REPLY_ADDRESS:'support@resend-inbox.example.invalid',INBOUND_EMAIL_SECRET:'fixture',INVOICE_SECRET:'fixture-invoice-secret',APP_URL:'https://fixture.invalid'});
const modules={gmailSendAttempts:ledger,gmailConnection:connection,emailInbox:inbox,bookings};
const jobs=[];
let capturedMail,beforeReconcile;
const ctx={db,scheduler:{runAfter:async(...args)=>jobs.push(args)},runQuery:async(ref,args)=>modules[ref.split('.')[0]][ref.split('.')[1]].handler(ctx,args),runMutation:async(ref,args)=>{if(ref==='emailInbox.reconcileGmailSent')await beforeReconcile?.();return modules[ref.split('.')[0]][ref.split('.')[1]].handler(ctx,args)},runAction:async(ref,args)=>{assert.equal(ref,'gmailTransport.send');capturedMail=args.mail;return transport.send.handler(ctx,args)}};
const mailbox='info@dbcinemarentals.com', recipient='renter@example.invalid', replyKey='a'.repeat(24), replyTo=`gaffer+${replyKey}@resend-inbox.example.invalid`;
const conn=put('gmail_connections',{email:mailbox,encryptedRefreshToken:encryptGmailRefreshToken('refresh',encryptionKey),senderAliasEmail:mailbox,senderAliasVerifiedAt:Date.now(),historyId:'100',syncGeneration:0});
const count=put('gmail_sent_staging_counts',{mailbox,count:0});
let sends=0,currentMessage,attachmentFetches=0,workerPdf,expectedSendingPdf,dispatchHook;
global.fetch=async(url,options={})=>{
 const path=String(url);
 if(path==='https://oauth2.googleapis.com/token')return Response.json({access_token:'token',token_type:'Bearer'});
 if(path.endsWith('/settings/sendAs'))return Response.json({sendAs:[{sendAsEmail:mailbox,verificationStatus:'accepted'}]});
 if(path.endsWith('/messages/send')){
  const mime=Buffer.from(JSON.parse(options.body).raw,'base64url').toString();
  const attachment=mime.match(/Content-Type:\s*application\/pdf[^\r\n]*\r?\nContent-Transfer-Encoding:\s*base64\r?\nContent-Disposition:\s*attachment;\s*filename=[^\r\n]+\r?\n\r?\n([A-Za-z0-9+/=\r\n]+)/i);
  assert(attachment,'Gmail request contains the statement as a PDF attachment');
  assert.deepEqual(Buffer.from(attachment[1].replace(/\s/g,''),'base64'),expectedSendingPdf,'the exact PDF evidenced by the ledger was placed in the outgoing MIME');
  sends++;await dispatchHook?.();throw Error('response lost after dispatch');
 }
 if(path.startsWith('https://fixture.invalid/api/invoice/'))return new Response(workerPdf,{headers:{'content-type':'application/pdf'}});
 if(path.includes('/history?'))return Response.json({history:[],historyId:'100'});
 if(path.includes('/attachments/')){attachmentFetches++;return Response.json({data:currentMessage.pdf.toString('base64url'),size:currentMessage.pdf.length});}
 if(path.includes(`/messages/${currentMessage.id}?`))return Response.json(currentMessage.payload);
 throw Error(`Unexpected synthetic provider call: ${path}`);
};
async function scenario(id){
 const statement={number:`DBC-R-${id}`,issuedAt:Date.now()-1000,customerEmail:recipient,rentalRefunded:0};
 const booking=put('bookings',{status:'returned',guestEmail:recipient,returnStatement:statement,returnStatementEmailStatus:'sending',returnStatementEmailGeneration:1,returnStatementEmailAttemptAt:Date.now()});
 const thread=put('email_threads',{email:recipient,bookingId:booking._id,replyKey,subject:'Return statement',status:'open',lastAt:0,lastDirection:'in',lastText:'Question',createdAt:0,updatedAt:0,unreadOwner:1});
 const outbound=put('email_messages',{threadId:thread._id,bookingId:booking._id,direction:'out',chatSender:'bot',sender:mailbox,recipient,subject:'Return statement',text:'Return statement',at:Date.now(),providerId:`return-statement:${booking._id}`,transport:'gmail',state:'processing',leaseUntil:Date.now()+120000,humanRequested:false});
 const snapshot=(await returnStatementDeliverySnapshot(ctx,booking)).snapshot;
 const pdf=Buffer.from(`%PDF-1.7\nSynthetic ${id}\n%%EOF`), filename=`DbCinema-return-${String(booking._id).slice(-8)}.pdf`;
 expectedSendingPdf=pdf;
 const mail={deliveryKey:`return-statement:${booking._id}`,to:recipient,subject:'Return statement',text:'Return statement',html:'Return statement',replyTo,attachments:[{filename,content:pdf.toString('base64'),contentType:'application/pdf'}]};
 const result=await transport.send.handler(ctx,{mail,returnStatement:{bookingId:booking._id,generation:1,statementSnapshot:snapshot}});
 assert.equal(result.status,'uncertain');
 await inbox.finishReturnStatementEmail.handler(ctx,{bookingId:booking._id,generation:1,result:'uncertain'});
 await bookings.markReturnStatementEmail.handler(ctx,{bookingId:booking._id,generation:1,sent:false,ambiguous:true});
 const attempt=(await db.query('gmail_send_attempts').collect()).find(row=>row.returnStatement?.bookingId===booking._id);
 assert(attempt && attempt.state==='uncertain');
 assert.doesNotMatch(JSON.stringify(attempt),/renter@example|resend-inbox|Synthetic/, 'attempt ledger contains no private recipient, route or PDF');
 return {booking,thread,outbound,attempt,pdf,filename,mail,snapshot};
}
function stage(record,id,alter={}){
 const data=alter.pdf??record.pdf;
 currentMessage={id,pdf:data,payload:{id,threadId:'thread1',labelIds:['SENT'],internalDate:String(Date.now()),payload:{mimeType:'multipart/mixed',headers:[{name:'From',value:alter.sender??mailbox},{name:'To',value:alter.recipient??recipient},{name:'Subject',value:alter.subject??record.mail?.subject??'Return statement'},{name:'Message-ID',value:record.attempt.messageId}],parts:[{mimeType:'text/plain',body:{data:Buffer.from(alter.text??record.mail?.text??'Return statement').toString('base64url')}},{mimeType:'application/pdf',filename:alter.filename??record.filename,body:{size:alter.size??record.pdf.length,attachmentId:'pdf-part'}},...(alter.extra?[{mimeType:'application/pdf',filename:'other.pdf',body:{size:5,attachmentId:'other'}}]:[])]}}};
 const row=put('gmail_sent_staging',{mailbox,messageId:id,stagedAt:Date.now(),dueAt:Date.now()-1});count.count++;return row;
}
(async()=>{
 const valid=await scenario('valid');
 const staged=stage(valid,'good-pdf');await sync.sync.handler(ctx);
 assert.equal(await db.get(staged._id),null,'exact issued PDF clears the staging row');
 assert.equal(valid.attempt.state,'accepted');assert.equal(valid.outbound.state,'sent');assert.equal(valid.booking.returnStatementEmailStatus,'sent');
 assert.equal(valid.outbound.gmailMessageId,'good-pdf');assert.equal(sends,1);assert.equal(attachmentFetches,1);
 const replay=stage(valid,'good-pdf');const beforeReplay=attachmentFetches;await sync.sync.handler(ctx);assert.equal(await db.get(replay._id),null,'an exact receipt replay clears without triage');assert.equal(attachmentFetches,beforeReplay,'a confirmed replay does not download the private PDF again');assert.equal(sends,1,'provider replay cannot send a second statement');
 assert.equal(await ledger.finish.handler(ctx,{id:valid.attempt._id,generation:valid.attempt.generation,owner:valid.attempt.owner,outcome:'accepted',providerMessageId:'good-pdf',providerThreadId:'thread1'}),true,'a late matching send response agrees with Sent reconciliation');
 assert.equal(await ledger.finish.handler(ctx,{id:valid.attempt._id,generation:valid.attempt.generation,owner:valid.attempt.owner,outcome:'accepted',providerMessageId:'other-id',providerThreadId:'thread1'}),false,'a conflicting late receipt cannot replace the accepted Gmail identity');
 const conflictingReplay=stage(valid,'conflicting-provider-id');await sync.sync.handler(ctx);
 assert.equal(conflictingReplay.triageReason,'Return statement evidence needs review');assert.equal(valid.outbound.gmailMessageId,'good-pdf');assert.equal(valid.booking.returnStatementEmailStatus,'sent','a conflicting stale replay cannot overwrite an accepted delivery');
 const retry=await scenario('newer-worker');retry.booking.returnStatementEmailGeneration=2;retry.booking.returnStatementEmailStatus='sending';
 const retryStage=stage(retry,'newer-worker-pdf');await sync.sync.handler(ctx);
 assert.equal(await db.get(retryStage._id),null,'the same bound send can reconcile after the booking retry generation advances');
 await bookings.markReturnStatementEmail.handler(ctx,{bookingId:retry.booking._id,generation:1,sent:false,ambiguous:true});
 assert.equal(retry.booking.returnStatementEmailStatus,'sent','an old worker outcome cannot overwrite a reconciled newer generation');
 const lateChange=await scenario('changed-after-fetch');const changed=stage(lateChange,'changed-after-fetch');
 beforeReconcile=()=>{lateChange.booking.returnStatement.rentalRefunded=3};await sync.sync.handler(ctx);beforeReconcile=undefined;
 assert.equal(changed.triageReason,'Return statement evidence needs review','snapshot is rechecked after the PDF is fetched');assert.equal(lateChange.outbound.state,'uncertain');
 const wrong=await scenario('wrong');const altered=Buffer.from(wrong.pdf);altered[10]^=1;
 const badStage=stage(wrong,'wrong-pdf',{pdf:altered});await sync.sync.handler(ctx);
 assert.equal(badStage.triageReason,'Return statement evidence needs review');assert.equal(wrong.attempt.state,'uncertain');assert.equal(wrong.booking.returnStatementEmailStatus,'failed');
 const multiple=await scenario('multiple');const before=attachmentFetches;const many=stage(multiple,'many-pdf',{extra:true});await sync.sync.handler(ctx);
 assert.equal(many.triageReason,'Return statement evidence needs review');assert.equal(attachmentFetches,before,'multiple attachments are never downloaded');assert.equal(multiple.outbound.state,'uncertain');
 for(const [label,alter,mutate] of [
  ['oversize',{size:20_000_000},()=>{}],
  ['wrong-recipient',{recipient:'other@example.invalid'},()=>{}],
  ['wrong-sender',{sender:'other@example.invalid'},()=>{}],
  ['wrong-body',{text:'A different statement'},()=>{}],
  ['wrong-filename',{filename:'other.pdf'},()=>{}],
  ['changed-snapshot',{},r=>{r.booking.returnStatement.rentalRefunded=2}],
  ['changed-account',{},r=>{r.booking.accountId=put('accounts',{email:'other@example.invalid'})._id}],
  ['changed-outbox-booking',{},r=>{r.outbound.bookingId=put('bookings',{status:'returned'})._id}],
  ['changed-route',{},r=>{r.thread.replyKey='b'.repeat(24)}],
  ['changed-provider',{},()=>{conn.credentialGeneration=1}],
 ]){
  const record=await scenario(label);const originalFetchCount=attachmentFetches;mutate(record);
  const pending=stage(record,`sent-${label}`,alter);await sync.sync.handler(ctx);
  assert.match(pending.triageReason,/^(?:Return statement evidence needs review|Message needs manual matching)$/,`${label} must remain in review`);
  assert.equal(record.attempt.state,'uncertain',`${label} cannot confirm the Gmail attempt`);
  assert.equal(record.outbound.state,'uncertain',`${label} cannot confirm the outbox`);
  assert.equal(record.booking.returnStatementEmailStatus,'failed',`${label} cannot mark the statement sent`);
  if(label==='oversize'||label==='wrong-filename'||label==='changed-provider')assert.equal(attachmentFetches,originalFetchCount,`${label} must not download the PDF`);
  conn.credentialGeneration=0;
 }
 const stale=await scenario('stale-lease');const staleStage=stage(stale,'stale-lease');
 conn.syncGeneration=20;conn.syncLeaseUntil=Date.now()-1;
 assert.equal(await ledger.returnStatementEvidenceCandidate.handler(ctx,{keyDigest:stale.attempt.keyDigest,mailbox,generation:20,gmailId:'stale-lease'}),null,'expired sync leases cannot read attachment candidates');
 await assert.rejects(()=>inbox.reconcileGmailSent.handler(ctx,{generation:20,mailbox,gmailId:'stale-lease',rfcId:stale.attempt.messageId,sender:mailbox,recipients:[recipient],subject:'Return statement',text:'Return statement',at:Date.now(),references:[],skippedAttachments:true}),/lease lost/);
 assert.equal(stale.outbound.state,'uncertain');assert.equal(staleStage.triageReason,undefined);
 await db.delete(staleStage._id);count.count--;
 const legacy=await scenario('legacy');delete legacy.attempt.returnStatement;
 const legacySendCount=sends;
 assert.equal((await transport.send.handler(ctx,{mail:legacy.mail,returnStatement:{bookingId:legacy.booking._id,generation:1,statementSnapshot:legacy.snapshot}})).status,'uncertain');
 assert.equal(sends,legacySendCount,'an old uncertain attempt without PDF proof cannot be retried or upgraded');
 legacy.attempt.state='failed_before_dispatch';legacy.booking.returnStatementEmailStatus='sending';legacy.outbound.state='processing';legacy.outbound.leaseUntil=Date.now()+120000;
 expectedSendingPdf=legacy.pdf;
 assert.equal((await transport.send.handler(ctx,{mail:legacy.mail,returnStatement:{bookingId:legacy.booking._id,generation:1,statementSnapshot:legacy.snapshot}})).status,'uncertain');
 assert.equal(sends,legacySendCount+1,'an old attempt proved never dispatched can safely retry with new PDF evidence');
 assert(legacy.attempt.returnStatement?.pdfDigest,'safe legacy retry records its new evidence before dispatch');
 // Exercise the real completion worker and its evidence handoff to Gmail.
 const statement={number:'DBC-R-WORKER',issuedAt:Date.now()-1000,actualReturnedAt:Date.now()-1000,supplierName:'DB Cinema Rentals',customerName:'Synthetic renter',customerEmail:recipient,lineItems:[],subtotal:100,discount:0,deliveryFee:0,creditApplied:0,checkoutPaid:100,securityPaid:0,securityRefunded:0,depositKept:0,damageTotal:0,damageAssessed:0,damageFromHold:0,lateAssessed:0,lateWaived:0,lateBreakdown:[],rentalRefunded:0};
 const booking=put('bookings',{status:'returned',guestEmail:recipient,returnStatement:statement,returnStatementEmailStatus:'pending'});
 workerPdf=Buffer.from('%PDF-1.7\nSynthetic worker statement\n%%EOF');expectedSendingPdf=workerPdf;capturedMail=undefined;
 await invoice.returnSettlementEmail.handler(ctx,{bookingId:booking._id});
 const attempt=(await db.query('gmail_send_attempts').collect()).find(row=>row.returnStatement?.bookingId===booking._id);
 const outbound=(await db.query('email_messages').withIndex('by_provider',q=>q.eq('providerId',`return-statement:${booking._id}`)).unique());
 assert(attempt&&capturedMail&&outbound);assert.equal(attempt.state,'uncertain');assert.equal(booking.returnStatementEmailAmbiguous,true);
 const sendCount=sends;await invoice.returnSettlementEmail.handler(ctx,{bookingId:booking._id});
 assert.equal(sends,sendCount,'a worker retry while Gmail is uncertain cannot send a second statement');
 const workerRecord={booking,attempt,outbound,pdf:workerPdf,filename:capturedMail.attachments[0].filename,mail:capturedMail};
 conn.syncLeaseUntil=undefined;const workerStage=stage(workerRecord,'worker-pdf');await sync.sync.handler(ctx);
 assert.equal(await db.get(workerStage._id),null,'the real worker’s exact PDF reconciles from Gmail');
 assert.equal(booking.returnStatementEmailStatus,'sent');assert.equal(outbound.state,'sent');
 const raceBooking=put('bookings',{status:'returned',guestEmail:recipient,returnStatement:{...statement,number:'DBC-R-RACE'},returnStatementEmailStatus:'pending'});
 workerPdf=Buffer.from('%PDF-1.7\nSynthetic racing worker\n%%EOF');expectedSendingPdf=workerPdf;capturedMail=undefined;
 dispatchHook=async()=>{
  const raceAttempt=(await db.query('gmail_send_attempts').collect()).find(row=>row.returnStatement?.bookingId===raceBooking._id);
  const raceOut=(await db.query('email_messages').withIndex('by_provider',q=>q.eq('providerId',`return-statement:${raceBooking._id}`)).unique());
  const raceStage=stage({booking:raceBooking,attempt:raceAttempt,outbound:raceOut,pdf:workerPdf,filename:capturedMail.attachments[0].filename,mail:capturedMail},'racing-pdf');
  await sync.sync.handler(ctx);assert.equal(await db.get(raceStage._id),null,'Gmail Sent may reconcile while the original send awaits a response');
 };
 await invoice.returnSettlementEmail.handler(ctx,{bookingId:raceBooking._id});dispatchHook=undefined;
 assert.equal(raceBooking.returnStatementEmailStatus,'sent','a late uncertain transport outcome cannot overwrite a concurrently reconciled statement');
 assert.equal(raceBooking.returnStatementEmailAmbiguous,false);
 const blocked=await scenario('blocked-account');
 const blockedAccount=put('accounts',{email:recipient,blockedAt:Date.now()});
 blocked.booking.accountId=blockedAccount._id;
 const {currentReturnStatementGmail}=load('convex/lib/returnStatementGmail.ts');
 blocked.booking.returnStatementEmailStatus='sending';blocked.outbound.state='processing';blocked.outbound.leaseUntil=Date.now()+120000;
 assert.equal(await currentReturnStatementGmail(ctx,blocked.attempt.returnStatement),null,'A blocked account fences a new Gmail dispatch');
 blocked.booking.returnStatementEmailStatus='failed';blocked.booking.returnStatementEmailAmbiguous=true;blocked.outbound.state='uncertain';
 assert(await currentReturnStatementGmail(ctx,blocked.attempt.returnStatement,true),'An already uncertain Gmail receipt remains reconcilable after blocking');
 conn.syncLeaseUntil=undefined;const blockedStage=stage(blocked,'blocked-account-pdf');await sync.sync.handler(ctx);
 assert.equal(await db.get(blockedStage._id),null,'A previously dispatched Gmail receipt reconciles after the account is blocked');
 assert.equal(blocked.booking.returnStatementEmailStatus,'sent');
 const blockedFresh=put('bookings',{status:'returned',accountId:blockedAccount._id,guestEmail:recipient,returnStatement:{number:'DBC-R-BLOCKED',issuedAt:Date.now(),customerEmail:recipient,rentalRefunded:0},returnStatementEmailStatus:'sending',returnStatementEmailGeneration:1});
 const freshThread=put('email_threads',{email:recipient,bookingId:blockedFresh._id,replyKey,subject:'Return statement',status:'open'});
 put('email_messages',{threadId:freshThread._id,bookingId:blockedFresh._id,direction:'out',recipient,subject:'Return statement',text:'Return statement',providerId:`return-statement:${blockedFresh._id}`,transport:'gmail',state:'processing',leaseUntil:Date.now()+120000});
 const freshSnapshot=(await returnStatementDeliverySnapshot(ctx,blockedFresh)).snapshot;
 const freshMail={deliveryKey:`return-statement:${blockedFresh._id}`,to:recipient,subject:'Return statement',text:'Return statement',html:'Return statement',replyTo,attachments:[{filename:`DbCinema-return-${String(blockedFresh._id).slice(-8)}.pdf`,content:Buffer.from('%PDF-1.7 synthetic').toString('base64'),contentType:'application/pdf'}]};
 const sentBeforeBlocked=sends;
 const blockedResult=await transport.send.handler(ctx,{mail:freshMail,returnStatement:{bookingId:blockedFresh._id,generation:1,statementSnapshot:freshSnapshot}});
 assert.equal(blockedResult.status,'failed_before_dispatch');assert.equal(sends,sentBeforeBlocked,'The Gmail ledger rejects blocked accounts before a provider call');
 console.log('PASS return-statement Gmail lost-response, exact PDF proof, replay and negative identity/attachment/lease cases');
})().catch(error=>{console.error(error);process.exitCode=1});
