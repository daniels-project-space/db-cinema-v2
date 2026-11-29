const assert=require('node:assert/strict'),crypto=require('node:crypto'),h=require('./lib/rentalTestHarness.cjs');
const state=h.load('convex/verificationReuseClaimState.ts'),inbox=h.load('convex/emailInbox.ts');
let outcome='accepted',resendCount=0;
h.setMock('./lib/mailer',{sendMail:async()=>{resendCount++;return true}});
const actions=h.load('convex/verificationReuseClaims.ts'),gmail=[];
const ctx={db:h.db,runMutation:async(ref,args)=>{
 if(ref==='verificationReuseClaimState.prepare'){
  const claim=h.put('verification_reuse_claims',{accountId:'accounts-fixture',bookingId:'bookings-fixture',recipientEmail:'renter@example.invalid',secretHash:args.secretHash,state:'prepared',transport:'gmail',createdAt:Date.now(),expiresAt:Date.now()+3600000});
  process.env.GMAIL_TRANSACTIONAL_ENABLED='false';return {claimId:claim._id,recipientEmail:claim.recipientEmail,transport:claim.transport};
 }
 if(ref==='verificationReuseClaimState.markDelivery')return state.markDelivery.handler(ctx,args);
 throw Error(ref);
},runAction:async(ref,args)=>{assert.equal(ref,'gmailTransport.send');gmail.push(args.mail);return outcome==='accepted'?{status:'accepted',providerMessageId:'gmail-fixture'}:{status:outcome}}};
(async()=>{
 process.env.GMAIL_TRANSACTIONAL_ENABLED='true';assert.deepEqual(await actions.request.handler(ctx,{token:'synthetic',bookingId:'bookings-fixture'}),{ok:true});
 assert.equal(resendCount,0,'a configuration flip cannot move a pinned Gmail claim to Resend');assert.equal(gmail[0].privacyClass,'account_security');
 const firstSecret=gmail[0].html.match(/verification-claim#([A-Za-z0-9_-]{43})/)[1],digest=value=>crypto.createHash('sha256').update(value).digest('hex');
 const first=h.tables.get('verification_reuse_claims').find(row=>row.secretHash===digest(firstSecret));assert.equal(first.state,'sent');assert.equal(gmail[0].deliveryKey,`verification-reuse:${first._id}`);
 outcome='uncertain';process.env.GMAIL_TRANSACTIONAL_ENABLED='true';await assert.rejects(actions.request.handler(ctx,{token:'synthetic',bookingId:'bookings-fixture'}),/could not be sent/);
 const secondSecret=gmail[1].html.match(/verification-claim#([A-Za-z0-9_-]{43})/)[1],second=h.tables.get('verification_reuse_claims').find(row=>row.secretHash===digest(secondSecret));assert.notEqual(first._id,second._id);assert.equal(second.state,'failed');
 await state.markDelivery.handler(ctx,{claimId:second._id,sent:true});assert.equal(second.state,'failed','a late success cannot activate an ambiguous claim');assert.equal(first.state,'sent','one claim cannot alter another');
 const mailbox='info@dbcinemarentals.com',key='a'.repeat(64);h.put('gmail_connections',{email:mailbox,syncGeneration:1,syncLeaseUntil:Date.now()+60000});const count=h.put('gmail_sent_staging_counts',{mailbox,count:1});h.put('gmail_sent_staging',{mailbox,messageId:'private-gmail',stagedAt:Date.now()});h.put('gmail_send_attempts',{keyDigest:key,payloadDigest:'b'.repeat(64),messageId:`<rental-${key}@dbcinemarentals.com>`,privacyClass:'account_security',state:'uncertain',generation:1,owner:'c'.repeat(64),leaseUntil:0,createdAt:Date.now(),updatedAt:Date.now()});
 const result=await inbox.reconcileGmailSent.handler(ctx,{generation:1,mailbox,gmailId:'private-gmail',rfcId:`<rental-${key}@dbcinemarentals.com>`,sender:mailbox,recipients:['renter@example.invalid'],subject:'Confirm reuse',text:`private verification-claim#${secondSecret}`,at:Date.now(),references:[]});
 assert.equal(result.state,'ignored');assert.equal(count.count,0);assert.equal((h.tables.get('email_messages')??[]).length,0,'private links are never mirrored into the central inbox');assert.equal(second.state,'failed','SENT history cannot activate a reuse claim');
 console.log('PASS verification reuse Gmail privacy, pinned provider and ambiguous claim fencing');
})().catch(error=>{console.error(error);process.exitCode=1});
