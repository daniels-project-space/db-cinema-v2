const assert = require('node:assert/strict');
const {load} = require('./lib/rentalTestHarness.cjs');
const notify = load('convex/notify.ts'), invoice = load('convex/invoice.ts'), settings = load('convex/settings.ts');
const {SECURITY_POLICY_VERSION} = load('shared/rentalSecurity.ts');
const booking = {guestEmail:'fixture@example.invalid',status:'confirmed',paidConfirmedAt:Date.now(),handoverEmailAllowed:true,total:100,subtotal:100,depositAmount:0,depositHoldAmount:0,securityPolicyVersion:SECURITY_POLICY_VERSION,savedCardLimit:250,verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now(),verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[{title:'Cinema camera',start:Date.now()+86400000,end:Date.now()+172800000,pickupTime:'10:00',lineTotal:100}]};
const ctx = {runQuery:async ref=>ref==='bookings.receiptContext'?{...booking,invoiceSnapshot:{...booking}}:booking};
delete process.env.INVOICE_SECRET;
(async()=>{
 await assert.rejects(invoice.invoiceEmail.handler({runQuery:async()=>booking},{bookingId:'owned-fixture',prepareOnly:true}),/original invoice is unavailable/i,'A missing invoice snapshot must not be silently reconstructed without the authorised invoice source');
 const originalTitle=booking.lineItems[0].title;
 booking.lineItems[0].title='Cinema camera | tags: red, camera';
 const confirmationWithTags=await notify.bookingAlert.handler(ctx,{bookingId:'owned-fixture',prepareOnly:true});
 assert.match(confirmationWithTags.html,/Cinema camera/);
 assert.doesNotMatch(confirmationWithTags.html,/tags: red, camera/i,'Customer confirmation hides internal search tags');
 assert.equal(booking.lineItems[0].title,'Cinema camera | tags: red, camera','Rendering does not alter the booked title');
 const pendingTitleCtx={runQuery:async()=>({...booking,status:'pending_verification',checkoutPaidAt:Date.now(),idVerifyStatus:'required'}),runMutation:async()=>({email:booking.guestEmail})};
 const pendingWithTags=await notify.preparePaidVerificationEmail(pendingTitleCtx,{bookingId:'owned-fixture',prepareOnly:true,reminder:false});
 assert.match(pendingWithTags.html,/Cinema camera/);
 assert.doesNotMatch(pendingWithTags.html,/tags: red, camera/i,'Pending-verification email hides internal search tags');
 booking.lineItems[0].title=originalTitle;
 const pickupCtx={db:{query:()=>({first:async()=>null})}};
 const defaultPickup=await settings.pickupAddress.handler(pickupCtx,{});
 assert.match(defaultPickup.businessAddress,/The Grand Building[\s\S]*WC2N 5EJ[\s\S]*outside the Waterstones bookstore at Trafalgar Square/);
 pickupCtx.db.query=()=>({first:async()=>({businessAddress:"  "})});
 assert.deepEqual(await settings.pickupAddress.handler(pickupCtx,{}),defaultPickup,'blank stored settings keep the reliable pickup address');
 for (const action of [notify.bookingAlert,invoice.invoiceEmail]) {
  const payload=await action.handler(ctx,{bookingId:'owned-fixture',prepareOnly:true});
  assert.equal(payload.to,booking.guestEmail);
  if(action===notify.bookingAlert){assert.match(payload.html,/Ask Gaffer about your rental/);assert.match(payload.html,/account\?rental=owned-fixture#chat/);}
  assert.match(payload.html,/Saved-card collection permission/);
  assert.match(payload.html,/£250\.00/);
  assert.match(payload.html,/No security money was taken or blocked/);
  assert(!/Refundable deposit|card authorisation/.test(payload.html),'A new-policy receipt cannot imply that security funds were paid or held');
  assert.match(payload.html,/£100\.00/,'The permission must not inflate the payment total');
 }
 booking.securityPolicyVersion=undefined;booking.depositAmount=25;booking.depositHoldAmount=100;
 for (const action of [notify.bookingAlert,invoice.invoiceEmail]) {
  const payload=await action.handler(ctx,{bookingId:'owned-fixture',prepareOnly:true});
  assert.match(payload.html,/Refundable deposit paid/);
  assert.match(payload.html,/£25\.00/);
  assert.match(payload.html,/card authorisation is separate/);
  assert(!payload.html.includes('Saved-card collection permission'),'Historical accepted security terms remain intact');
 }
let address='The Grand Building\nMeet outside <Waterstones> & wait';
const verifiedAt=Date.now()-86400000;
const expectedExpiry=new Intl.DateTimeFormat('en-GB',{dateStyle:'long',timeZone:'Europe/London'}).format(new Date(verifiedAt+90*86400000));
const expectedExpiryTime=new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'Europe/London'}).format(new Date(verifiedAt+90*86400000));
const verificationCtx={runQuery:async ref=>ref==='settings.pickupAddress'?{businessAddress:address}:{...booking,fulfilment:'pickup',paidConfirmedAt:Date.now(),verificationProvider:'didit',idVerificationSource:'didit',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},idVerifiedAt:verifiedAt,idVerifyStatus:'verified'},
  runAction:async()=>({attachments:[{filename:'receipt.pdf',content:'fixture'}]})};
 const verification=await notify.verificationEmail.handler(verificationCtx,{bookingId:'owned-fixture',status:'verified',prepareOnly:true});
 booking.lineItems[0].title='Cinema camera | tags: red, camera';
 const verificationWithTags=await notify.verificationEmail.handler(verificationCtx,{bookingId:'owned-fixture',status:'verified',prepareOnly:true});
 assert.match(verificationWithTags.html,/Cinema camera/);
 assert.doesNotMatch(verificationWithTags.html,/tags: red, camera/i,'Pickup details hide internal search tags');
 booking.lineItems[0].title=originalTitle;
if(process.env.DBC_EMAIL_PREVIEW)require('node:fs').writeFileSync(process.env.DBC_EMAIL_PREVIEW,verification.html);
assert.equal(verification.subject,"Your rental is confirmed");
assert.match(verification.html,/Gaffer can use this rental’s details and equipment list to help with your questions/);
assert.match(verification.html,/href="https:\/\/dbcinemarentals\.com\/account\?rental=owned-fixture#chat"/,'confirmation opens the exact rental chat without embedding access credentials');
assert.match(verification.html,/Ask Gaffer about your rental/);
assert.match(verification.html,/Payment and verification passed\./);
assert(verification.html.includes(`Your verification approval is valid for 90 days from approval, until ${expectedExpiry} at ${expectedExpiryTime} London time. Eligible rentals on this account can reuse it if it is still valid at pickup.`),'the automated email states the exact London deadline and pickup validity requirement');
assert.match(verification.html,/href="mailto:info@dbcinemarentals\.com"[^>]*>email DB Cinema<\/a>/,'every branded transaction email gives a clickable support email');
 assert.doesNotMatch(verification.html,/remaining document checks and approval before handover/);
 assert.match(verification.html,/The Grand Building, Trafalgar Square, London, WC2N 5EJ/);
 assert.doesNotMatch(verification.html,/Meet outside &lt;Waterstones&gt; &amp; wait/,'Billing address copy cannot replace the pickup directions');
 assert.match(verification.html,/href="tel:\+447933019849">\+44 7933 019849</,'the post-verification approval email includes Leo’s clickable support number');
 assert.match(verification.html,/Open pickup point in Google Maps/,'The map points to the approved pickup location even with a different billing address');
 assert.match(verification.html,/rental invoice is attached as a PDF/,'verification emails describe the attached PDF as an invoice');
 assert.doesNotMatch(verification.html,/payment receipt is attached/);
 assert.match(verification.html,/info@dbcinemarentals\.com/,'verified renters receive the current support address');
 address='Updated location';
 const updated=await notify.verificationEmail.handler(verificationCtx,{bookingId:'owned-fixture',status:'verified',prepareOnly:true});
 assert.doesNotMatch(updated.html,/Updated location/,'A billing address edit cannot change the approved pickup address');
 assert.match(updated.html,/The Grand Building, Trafalgar Square, London, WC2N 5EJ/);
 for (const deliveryLegs of ['one_way','round_trip']) {
   const deliveryContext = {...verificationCtx, runQuery: async ref => ({
     ...await verificationCtx.runQuery(ref), fulfilment:'delivery', deliveryLegs,
   })};
   const confirmation = await notify.verificationEmail.handler(deliveryContext, {bookingId:'owned-fixture',status:'verified',prepareOnly:true});
   const address = /The Grand Building, Trafalgar Square, London, WC2N 5EJ/;
   if (deliveryLegs === 'one_way') {
     assert.match(confirmation.html, /Return details/);
     assert.match(confirmation.html, address);
     assert.match(confirmation.html, /Open return point in Google Maps/);
   } else {
     assert.doesNotMatch(confirmation.html, address, 'Courier collection does not give the renter a separate return location');
   }
 }
 address='The Grand Building\nTrafalgar Square\nLondon WC2N 5EJ';
 const exactPickup=await notify.verificationEmail.handler(verificationCtx,{bookingId:'owned-fixture',status:'verified',prepareOnly:true});
 assert.match(exactPickup.html,/Please meet us at the confirmed time outside the Waterstones bookstore at Trafalgar Square\./,'the approved pickup email includes the handover meeting instruction');
 assert.match(exactPickup.html,/Open pickup point in Google Maps/,'the exact approved pickup address adds the map link');
 const processingBooking={...booking,status:'pending_verification',checkoutPaidAt:Date.now(),idVerifyStatus:'processing'};
 const unflagged=await notify.verificationEmail.handler({runQuery:async()=>processingBooking,runAction:async()=>({attachments:[]})},{bookingId:'owned-fixture',status:'processing',prepareOnly:true});
 assert.equal(unflagged,null,'An ordinary processing check does not send a document concern email');
 const beforeVerification=await notify.verificationEmail.handler({runQuery:async()=>({...processingBooking,verificationChecks:{identity:'approved',selfie:'approved',address:'review'}}),runAction:async()=>({attachments:[]})},{bookingId:'owned-fixture',status:'processing',prepareOnly:true});
 assert.match(beforeVerification.html,/No action is needed while the check continues/);
 assert.doesNotMatch(beforeVerification.html,/Ask Gaffer about your rental/,'pending verification keeps its verification action');
 assert.doesNotMatch(beforeVerification.html,/tel:\+447933019849|\+44 7933 019849/,'the Leo contact is hidden until verification and confirmation gates pass');
 const pending=await notify.verificationEmail.handler({runQuery:async()=>({...booking,idVerifyStatus:'requires_input'}),runAction:async()=>{throw Error('Invoice must not run');}},{bookingId:'owned-fixture',status:'verified',prepareOnly:true});
 assert.equal(pending,null,'An outdated approval email cannot send while verification needs input');
 const expired=await notify.verificationEmail.handler({runQuery:async()=>({...booking,status:'confirmed',paidConfirmedAt:Date.now(),verificationProvider:'didit',idVerificationSource:'didit',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},idVerifyStatus:'verified',idVerifiedAt:Date.now()-91*86400000,verificationExpiresAt:Date.now()-1}),runAction:async()=>{throw Error('Invoice must not run');}},{bookingId:'owned-fixture',status:'verified',prepareOnly:true});
 assert.equal(expired,null,'An outdated approval email cannot send after verification expires');
 const future=await notify.verificationEmail.handler({runQuery:async()=>({...booking,idVerifyStatus:'verified',idVerifiedAt:Date.now()+86400000}),runAction:async()=>{throw Error('Invoice must not run');}},{bookingId:'owned-fixture',status:'verified',prepareOnly:true});
 assert.equal(future,null,'A future-dated approval cannot trigger a confirmation email');
 console.log('PASS actual confirmation and receipt renderers: new saved-card permission outside paid total, no obsolete deposit/hold copy, historical deposit/hold preserved. No emails sent.');
})().catch(e=>{console.error(e);process.exitCode=1});
