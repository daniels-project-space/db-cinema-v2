const assert=require("node:assert/strict"),h=require("./lib/rentalTestHarness.cjs");
const sent=[],jobs=[],blobs=new Map(),threadFinishes=[];let serial=0,gmailStatus="accepted",preexistingSent=false,blobReads=0;
process.env.GMAIL_TRANSACTIONAL_ENABLED="true";
process.env.GMAIL_OUTBOUND_ENABLED="true";process.env.GOOGLE_OAUTH_CLIENT_ID="fixture";process.env.GOOGLE_OAUTH_CLIENT_SECRET="fixture";
process.env.GMAIL_TOKEN_ENCRYPTION_KEY=Buffer.alloc(32,7).toString("base64");process.env.GMAIL_DELIVERY_FINGERPRINT_KEY=Buffer.alloc(32,9).toString("base64");
h.setMock("./lib/mailer",{sendBusinessMailTracked:async mail=>{sent.push({provider:"resend",mail});return {sent:true,resendEmailId:"resend-1"}}});
const queue=h.load("convex/lib/rentalEmailQueue.ts"),delivery=h.load("convex/rentalEmailDelivery.ts"),worker=h.load("convex/rentalEmailMail.ts");
const pdf=Buffer.from("%PDF-1.7\nfixture bytes\n%%EOF");
const {encryptGmailRefreshToken}=h.load("shared/gmailOAuth.ts");
h.put("gmail_connections",{email:"dbcinemarentals@gmail.com",encryptedRefreshToken:encryptGmailRefreshToken("fixture",process.env.GMAIL_TOKEN_ENCRYPTION_KEY),senderAliasEmail:"info@dbcinemarentals.com",senderAliasVerifiedAt:Date.now()});
const ctx={db:h.db,scheduler:{runAfter:async(ms,ref,args)=>jobs.push({ref,args})},storage:{store:async blob=>{const id=`blob-${++serial}`;blobs.set(id,blob);return id},get:async id=>{blobReads++;return blobs.get(id)??null},delete:async id=>blobs.delete(id)},
 runQuery:async(ref,args)=>{if(ref==="rentalEmailDelivery.ready")return delivery.ready.handler(ctx,args);if(ref==="rentalEmailDelivery.preparedVerificationClaimValid")return delivery.preparedVerificationClaimValid.handler(ctx,args);throw Error(ref)},
 runMutation:async(ref,args)=>{
  if(ref==="rentalEmailDelivery.prepare")return delivery.prepare.handler(ctx,args);
  if(ref==="rentalEmailDelivery.finish")return delivery.finish.handler(ctx,args);
  if(ref==="rentalEmailDelivery.fallbackGmailToResendAfterRejection")return delivery.fallbackGmailToResendAfterRejection.handler(ctx,args);
  if(ref==="rentalEmailDelivery.deferReviewIfNotDueForDelivery")return false;
  if(ref==="emailInbox.prepareRentalEmailThread")return {ok:true,tracked:true,replyTo:"gaffer+aaaaaaaaaaaaaaaaaaaaaaaa@reply.example.invalid",...(preexistingSent?{alreadySent:true,gmailMessageId:"gmail-recovered",gmailThreadId:"thread-recovered",gmailRfcMessageId:"<recovered@example.invalid>"}:{})};
  if(ref==="emailInbox.finishRentalEmailThread"){threadFinishes.push(args);return true}
  throw Error(ref);
 },
 runAction:async(ref,args)=>{
  if(ref==="notify.cancellationEmail")return {to:"renter@example.invalid",subject:"Cancellation",html:"<p>Rental cancelled</p>",deliveryKey:args.deliveryKey,attachments:[{filename:"invoice.pdf",content:pdf.toString("base64")}]};
  if(ref==="notify.paidVerificationEmail"){
   const booking=await h.db.get(args.bookingId),secret=(args.reminder?'B':'A').repeat(43),hash=require('node:crypto').createHash('sha256').update(secret).digest('hex');
   h.put('account_access_links',{accountId:booking.accountId,bookingId:booking._id,secretHash:hash,createdAt:Date.now(),expiresAt:Date.now()+86400000});
   return {to:"renter@example.invalid",subject:"Verification",html:`<a href="https://dbcinemarentals.com/account/access?next=verification#${secret}">Verify</a>`,deliveryKey:args.deliveryKey};
  }
  if(ref==="operatorCancellation.prepareEmail")return {to:"renter@example.invalid",subject:"Choose your cancellation outcome",html:"<p>Choose an option</p>",deliveryKey:args.deliveryKey};
  if(ref==="gmailTransport.send"){sent.push({provider:"gmail",mail:args.mail});return gmailStatus==="accepted"?{status:"accepted",providerMessageId:"gmail-1",providerThreadId:"thread-1",messageId:"<rental-fixture@dbcinemarentals.com>"}:{status:gmailStatus};}
  throw Error(ref);
 }};
function booking(){return h.put("bookings",{status:"cancelled",guestEmail:"renter@example.invalid",lineItems:[]})}
async function dispatch(row){assert(await delivery.dispatchOne.handler(ctx,{deliveryId:row._id}),JSON.stringify({kind:row.kind,state:row.state,dueAt:row.dueAt,now:Date.now(),attempts:row.attempts}));await worker.deliver.handler(ctx,jobs.at(-1).args)}
(async()=>{
 const rental=booking(),id=await queue.queueRentalEmail(ctx,rental._id,"cancellation",{mode:"refund",refundAmount:0,creditAmount:0}),row=h.docs.get(id);
 await dispatch(row);assert.equal(row.transport,"gmail");assert.equal(row.state,"sent");assert.equal(row.gmailMessageId,"gmail-1");assert.equal(row.providerDeliveryStatus,"accepted");assert.equal(row.providerCheckDueAt,undefined,"Gmail acceptance is not queried as a Resend id");
 assert.deepEqual(Buffer.from(sent[0].mail.attachments[0].content,"base64"),pdf);assert.equal(threadFinishes[0].gmailRfcMessageId,"<rental-fixture@dbcinemarentals.com>");assert.equal(threadFinishes[0].gmailThreadId,"thread-1");
 assert.equal(await delivery.providerCheckContext.handler(ctx,{deliveryId:id,generation:0}),null);assert.equal(await delivery.recordProviderStatus.handler(ctx,{deliveryId:id,generation:0,status:"delivered"}),false);
 const recoveryRental=booking(),recoveryId=await queue.queueRentalEmail(ctx,recoveryRental._id,"cancellation",{mode:"refund",refundAmount:0,creditAmount:0}),recovery=h.docs.get(recoveryId);preexistingSent=true;const beforeRecovery=sent.length;await dispatch(recovery);preexistingSent=false;assert.equal(sent.length,beforeRecovery,"a recorded Gmail acceptance is recovered without another provider call");assert.equal(recovery.gmailMessageId,"gmail-recovered");assert.equal(recovery.state,"sent");
 const uncertainRental=booking(),uncertainId=await queue.queueRentalEmail(ctx,uncertainRental._id,"cancellation",{mode:"refund",refundAmount:0,creditAmount:0}),uncertain=h.docs.get(uncertainId);gmailStatus="uncertain";await dispatch(uncertain);assert.equal(uncertain.state,"uncertain");process.env.GMAIL_TRANSACTIONAL_ENABLED="false";assert.equal(await delivery.dispatchOne.handler(ctx,{deliveryId:uncertainId}),false,"ambiguous Gmail send never falls back to Resend");
 const legacyRental=booking(),legacyId=await queue.queueRentalEmail(ctx,legacyRental._id,"cancellation",{mode:"refund",refundAmount:0,creditAmount:0}),legacy=h.docs.get(legacyId);legacy.attempts=1;process.env.GMAIL_TRANSACTIONAL_ENABLED="true";await dispatch(legacy);assert.equal(legacy.transport,"resend","attempted legacy rows keep the original provider");assert.equal(sent.at(-1).provider,"resend");
 const retryRental=booking(),retryId=await queue.queueRentalEmail(ctx,retryRental._id,"cancellation",{mode:"refund",refundAmount:0,creditAmount:0}),retry=h.docs.get(retryId);gmailStatus="failed_before_dispatch";await dispatch(retry);assert.equal(retry.state,"sent","a definite Gmail pre-dispatch failure safely uses Resend");assert.equal(retry.transport,"resend");assert.equal(sent.at(-1).provider,"resend");const beforeNoReplay=sent.length;retry.dueAt=Date.now();assert.equal(await delivery.dispatchOne.handler(ctx,{deliveryId:retry._id}),false,"a successful Resend fallback is not replayed");assert.equal(sent.length,beforeNoReplay);
 const missingAlias=booking(),missingAliasId=await queue.queueRentalEmail(ctx,missingAlias._id,"cancellation",{mode:"refund",refundAmount:0,creditAmount:0}),missingAliasRow=h.docs.get(missingAliasId);const mailbox=(await h.db.query("gmail_connections").collect())[0];mailbox.senderAliasVerifiedAt=undefined;gmailStatus="accepted";await dispatch(missingAliasRow);assert.equal(missingAliasRow.transport,"resend","an unverified Gmail alias routes new notices through the business Resend sender");assert.equal(sent.at(-1).provider,"resend");mailbox.senderAliasVerifiedAt=Date.now();
 process.env.GMAIL_TRANSACTIONAL_ENABLED="true";
 const account=h.put("accounts",{email:"renter@example.invalid"}),choiceRental=booking();choiceRental.accountId=account._id;
 const offer=h.put("operator_cancellation_offers",{bookingId:choiceRental._id,accountId:account._id,recipientEmail:account.email,state:"email_pending",choiceLinkVersion:2});choiceRental.cancellationDecision={operatorOfferId:offer._id};
 const choiceId=await queue.queueRentalEmail(ctx,choiceRental._id,"cancellation_choice"),choice=h.docs.get(choiceId);offer.emailDeliveryId=choiceId;
 assert.equal(offer.choiceDeadline,undefined);await dispatch(choice);assert.equal(choice.transport,"resend","choice notices retain bounce-checkable transport until Gmail has equivalent evidence");assert.equal(sent.at(-1).provider,"resend");assert(offer.choiceDeadline>Date.now(),"only an accepted choice notice starts the deadline");assert.equal(choice.providerDeliveryStatus,"accepted");assert(choice.providerCheckDueAt,"Resend bounce reconciliation remains scheduled");
 for(const kind of ['paid_verification','verification_reminder']){
  const verificationRental=h.put('bookings',{accountId:account._id,status:'pending_verification',guestEmail:'renter@example.invalid',checkoutPaidAt:Date.now(),verificationLateOverrideAt:Date.now(),lineItems:[]});
  const verificationId=await queue.queueRentalEmail(ctx,verificationRental._id,kind),verification=h.docs.get(verificationId);await dispatch(verification);
  assert.equal(verification.transport,'resend',`${kind} uses the existing Resend route even when Gmail is enabled`);assert.equal(sent.at(-1).provider,'resend');assert.equal(verification.state,'sent');
  const pinnedRental=h.put('bookings',{status:'pending_verification',guestEmail:'renter@example.invalid',checkoutPaidAt:Date.now(),verificationLateOverrideAt:Date.now(),lineItems:[]});
  const pinnedId=await queue.queueRentalEmail(ctx,pinnedRental._id,kind),pinned=h.docs.get(pinnedId);pinned.transport='gmail';
  if(kind==='verification_reminder'){pinned.payloadStorageId='legacy-secret';blobs.set('legacy-secret',new Blob(['private bearer payload']));}
  const sentBefore=sent.length,blobsBefore=blobs.size,readsBefore=blobReads,threadsBefore=threadFinishes.length;await dispatch(pinned);
  assert.equal(sent.length,sentBefore,'a previously Gmail-pinned secret notice is not sent or switched to Resend');assert.equal(blobs.size,blobsBefore,'no new bearer secret is prepared or stored');assert.equal(blobReads,readsBefore,'an existing secret payload is not read');assert.equal(threadFinishes.length,threadsBefore,'no conversation send is finalized');assert.equal(pinned.state,'uncertain','a previously attempted pinned job is quarantined');
 }
 console.log("PASS transactional Gmail transport pinning, PDF bytes, acceptance, uncertainty and provider isolation");
})().catch(error=>{console.error(error);process.exitCode=1});
