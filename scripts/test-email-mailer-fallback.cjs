const assert=require('node:assert/strict');
const h=require('./lib/rentalTestHarness.cjs');
process.env.GMAIL_CHAT_REPLY_ENABLED='true';
const resend=[];
h.setMock('./lib/mailer',{sendBusinessMailTracked:async mail=>{resend.push(mail);return{sent:true,resendEmailId:`resend-${resend.length}`};}});
const mailer=h.load('convex/emailMailer.ts');
let gmailReady=true,gmailStatus='failed_before_dispatch',gmailCalls=0;
const ctx={
 runQuery:async ref=>{assert.equal(String(ref),'gmailConnection.canSendTransactional');return gmailReady;},
 runAction:async(ref,args)=>{assert.equal(String(ref),'gmailTransport.send');assert.match(args.mail.deliveryKey,/^email-reply:/);gmailCalls++;return{status:gmailStatus};},
};
const input={deliveryKey:'email-reply:fixture',to:'renter@example.invalid',subject:'Rental update',html:'<p>Ready</p>',replyTo:'reply+thread@dbcinemarentals.com',references:[]};
(async()=>{
 const fallback=await mailer.sendBusinessReply.handler(ctx,input);
 assert.equal(fallback.sent,true);assert.equal(fallback.resendEmailId,'resend-1');assert.equal(resend.length,1,'confirmed Gmail pre-dispatch failure safely uses Resend');
 gmailStatus='uncertain';
 const uncertain=await mailer.sendBusinessReply.handler(ctx,{...input,deliveryKey:'email-reply:uncertain'});
 assert.equal(uncertain.sent,false);assert.equal(uncertain.ambiguous,true);assert.equal(resend.length,1,'ambiguous Gmail result never sends a duplicate through Resend');
 gmailReady=false;
 const unavailable=await mailer.sendBusinessReply.handler(ctx,{...input,deliveryKey:'email-reply:unavailable'});
 assert.equal(unavailable.sent,true);assert.equal(resend.length,2,'missing Gmail sender readiness uses the configured business sender');
 assert.equal(gmailCalls,2,'Resend-only mode does not contact Gmail');
 const linkedOwnerReply={threadId:'fixture-thread',accountId:'fixture-account',bookingId:'fixture-rental',replyKey:'fixture-reply-key'};
 let linkedChecks=0;
 const changedDuringFallback=await mailer.sendBusinessReply.handler({
  runQuery:async(ref,args)=>{
   if(String(ref)==='gmailConnection.canSendTransactional')return true;
   assert.equal(String(ref),'emailInbox.rentalOwnerEmailRecipientCurrent');
   assert.deepEqual(args,{...linkedOwnerReply,expectedEmail:input.to,outboundId:'fixture-outbox'});
   return ++linkedChecks===1;
  },
  runAction:async()=>({status:'failed_before_dispatch'}),
 },{...input,ownerReplyId:'fixture-outbox',linkedOwnerReply});
 assert.deepEqual(changedDuringFallback,{sent:false,recipientChanged:true});
 assert.equal(linkedChecks,2);
 assert.equal(resend.length,2,'The fallback does not send if the verified recipient changes after Gmail fails');

 // Owner alerts and other automatic site mail use sendMail(ctx, mail), not
 // sendBusinessReply. Exercise that exact route because a human-request alert
 // must still reach the canonical inbox when Gmail has no verified info@ alias.
 process.env.RESEND_API_KEY='fixture';
 process.env.RESEND_FROM='DB Cinema Rentals <info@dbcinemarentals.com>';
 let resendPosts=0, lastResendBody;
 global.fetch=async(url,options)=>{
  assert.equal(url,'https://api.resend.com/emails');
  resendPosts++;
  lastResendBody=JSON.parse(options.body);
  return new Response(JSON.stringify({id:`site-mail-${resendPosts}`}),{status:200});
 };
 const siteMailer=h.load('convex/lib/mailer.ts');
 const receipts=[];
 const humanAlertMail={deliveryKey:'human-request:email_messages-fixture',to:'info@dbcinemarentals.com',subject:'URGENT: Human requested — Rental question',html:'<p>A renter asked for a person.</p>'};
 const sentByFallback=await siteMailer.sendMail({runQuery:async()=>false},humanAlertMail,id=>receipts.push(id));
 assert.equal(sentByFallback,true,'automatic human-request mail succeeds through the canonical Resend sender when Gmail is not ready');
 assert.equal(resendPosts,1);
 assert.equal(lastResendBody.from,'DB Cinema Rentals <info@dbcinemarentals.com>');
 assert.equal(lastResendBody.to,'info@dbcinemarentals.com');
 assert.equal(receipts[0],'resend:site-mail-1','the durable caller receives the actual provider receipt');
 const detailedFallback=await siteMailer.sendMailWithOutcome({runQuery:async()=>false},humanAlertMail);
 assert.deepEqual(detailedFallback,{sent:true,provider:'resend'},'the tracked route reports that the verified Resend sender delivered the fallback');
 assert.equal(resendPosts,2);

 // A timeout/unknown Gmail outcome must not retry through Resend, since the
 // first provider may already have accepted the message. Retries reuse the
 // same delivery key at Gmail instead of creating a cross-provider duplicate.
 const uncertainSiteMail=await siteMailer.sendMail({
  runQuery:async()=>true,
  runAction:async()=>({status:'uncertain'}),
 },{...humanAlertMail,deliveryKey:'human-request:uncertain-fixture'});
 assert.equal(uncertainSiteMail,false);
 assert.equal(resendPosts,2,'an uncertain Gmail result never causes a second copy via Resend');
 const detailedUncertain=await siteMailer.sendMailWithOutcome({
  runQuery:async()=>true,
  runAction:async()=>({status:'uncertain'}),
 },{...humanAlertMail,deliveryKey:'human-request:uncertain-fixture-2'});
 assert.deepEqual(detailedUncertain,{sent:false,failure:{provider:'gmail',code:'gmail_outcome_uncertain',ambiguous:true}});
 assert.match(siteMailer.formatMailFailure(detailedUncertain.failure),/No fallback was sent to avoid a duplicate/);
 assert.equal(resendPosts,2,'the classified uncertain Gmail result still does not fall back');

 // Provider rejection metadata is safe to show an administrator: retain only
 // the HTTP status and never include a response body or mail content.
 global.fetch=async()=>new Response(JSON.stringify({message:'synthetic detail only'}),{status:401});
 const rejected=await siteMailer.sendMailWithOutcome({runQuery:async()=>false},{...humanAlertMail,deliveryKey:'human-request:rejected-fixture'});
 assert.equal(rejected.sent,false);
 assert.equal(rejected.failure.provider,'resend');
 assert.equal(rejected.failure.code,'resend_http_rejected');
 assert.equal(rejected.failure.httpStatus,401);
 assert.match(siteMailer.formatMailFailure(rejected.failure),/HTTP 401/);
 assert.doesNotMatch(siteMailer.formatMailFailure(rejected.failure),/synthetic detail|A renter asked/);
 console.log('PASS Gaffer business reply routes to the verified provider and falls back only on proven pre-dispatch failure.');
})().catch(error=>{console.error(error);process.exitCode=1;});
