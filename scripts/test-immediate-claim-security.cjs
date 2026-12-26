/** Versioned v22 claims use a notice-first, one-attempt off-session flow.
 * This harness uses synthetic accounts/bookings and a fake Stripe client only. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {createHash}=require('node:crypto');
const h=require('./lib/rentalTestHarness.cjs');
const {load,db,put,tables,setMock}=h;
const security=load('shared/rentalSecurity.ts');
const consent=load('shared/savedCardSecurity.ts');
const legal=load('src/lib/legal.ts');
const currentLegal=load('src/lib/currentLegalVersion.ts');
const agreement=load('shared/rentalAgreement.ts');
const legalDocs=load('shared/legalDocuments.ts').LEGAL_ARCHIVE;
const owner='immediate-claim-admin-fixture';
const ownerClaimFixture='c'.repeat(64);
process.env.ADMIN_TOKEN=owner;
process.env.OWNER_RETURN_CLAIM_TOKEN=ownerClaimFixture;
process.env.APP_URL='https://fixture.invalid';
process.env.INVOICE_SECRET='fixture-invoice-secret';
process.env.STRIPE_SECRET_KEY='sk_test_fixture';
process.env.INBOUND_REPLY_ADDRESS='support@resend-inbox.example.invalid';
const account=put('accounts',{email:'renter@example.invalid',emailVerifiedAt:Date.now(),name:'Fixture renter'});
const line={listingId:'listing-immediate-fixture',title:'Cinema camera',qty:1,start:Date.now()-2*86400000,end:Date.now()-86400000,lineTotal:100,dailyRate:20};
const evidenceBytes=new Map();
const pdfBytes=Buffer.from('%PDF-fixture-assessment-invoice');
const originalFetch=global.fetch;
global.fetch=async input=>{
 const url=String(input);
 if(url.includes('/api/invoice/'))return new Response(pdfBytes,{status:200,headers:{'content-type':'application/pdf'}});
 const match=/\/evidence\/([^/?]+)/.exec(url);
 if(match&&evidenceBytes.has(match[1]))return new Response(evidenceBytes.get(match[1]),{status:200,headers:{'content-type':'image/jpeg'}});
 return new Response('not found',{status:404});
};
async function makeEvidence(booking,suffix){
 const storageId=`storage-${suffix}`,bytes=Buffer.from(`fixture damage photo ${suffix}`),sha256=createHash('sha256').update(bytes).digest('hex');
 const attempt=put('chat_attachment_attempts',{accountId:booking.accountId,bookingId:booking._id,admin:true,requestKey:`request-${suffix}`,marker:`application/vnd.dbcinema.chat-${suffix.padEnd(32,'0').slice(0,32)}`,createdAt:Date.now(),status:'published',sha256,contentType:'image/jpeg',size:bytes.length,storageId,name:`damage-${suffix}.jpg`});
 const message=put('messages',{accountId:booking.accountId,bookingId:booking._id,sender:'owner',text:`Attachment: damage-${suffix}.jpg`,meta:{kind:'attachment',attachmentId:attempt._id,name:`damage-${suffix}.jpg`,contentType:'image/jpeg'}});
 await db.patch(attempt._id,{messageId:message._id});evidenceBytes.set(storageId,bytes);return attempt._id;
}
let emailCalls=[];
let failClaimReceipt=false;
let assessmentReceiptOutcome="sent";
setMock('./mailer',{sendBusinessMailTracked:async message=>{emailCalls.push(message);if(message.subject.includes('assessment payment receipt')&&assessmentReceiptOutcome!=="sent")return {sent:false,ambiguous:assessmentReceiptOutcome==="uncertain"};if(failClaimReceipt&&message.subject.includes('invoice payment received'))return {sent:false,ambiguous:false};return {sent:true,ambiguous:false,resendEmailId:`resend-${message.deliveryKey}`};}});
setMock('./lib/mailer',{sendMail:async(...args)=>{emailCalls.push(args.at(-1));return true;}});
const noticeQueue=[];
const refundReservation = r => ({token:process.env.ADMIN_TOKEN,expectedBookingId:r.bookingId,expectedAccountId:r.accountId,expectedIntentId:r.intentId,expectedAttemptedAt:r.refundReceipt?.attemptedAt,expectedNonce:r.refundNonce??0});
const ctx={db,storage:{getUrl:async storageId=>`https://fixture.invalid/evidence/${storageId}`},scheduler:{runAfter:async(...args)=>noticeQueue.push(args)}};
const state=load('convex/securityChargeState.ts');
const emailInbox=load('convex/emailInbox.ts');
let bankMode='paid',createCalls=0,invoiceCreateCalls=0,invoiceItemCreateCalls=0,invoiceCreateFailureMode='none';
let afterInvoiceCreate;
const intents=new Map();
const invoices=new Map(),invoiceItems=new Map(),invoiceCreateKeys=new Map(),invoiceItemKeys=new Map();
const claimInvoicePayments = new Map();
class StripeFixture {
 paymentMethods={retrieve:async id=>({id,type:'card',customer:'cus_fixture'})};
 paymentIntents={
  create:async(args,options)=>{
   createCalls++;assert.equal(options.idempotencyKey,`dbc-security-charge-${args.metadata.securityChargeId}`);
   const id=`pi_${args.metadata.securityChargeId.replaceAll('-','_')}`;
   if(intents.has(id))return intents.get(id);
   const status=bankMode==='auth'?'requires_action':bankMode==='decline'?'requires_payment_method':'succeeded';
   const pi={id,...args,status,amount_received:status==='succeeded'?args.amount:0,payment_method:args.payment_method,client_secret:'fixture-client-secret',metadata:args.metadata};
   intents.set(id,pi);return pi;
  },
  retrieve:async id=>intents.get(id),
  list:async()=>({data:[...intents.values()],has_more:false}),
  cancel:async id=>{const pi={...intents.get(id),status:'canceled'};intents.set(id,pi);return pi;},
 };
 invoicesApi={
  create:async(args,options)=>{
   invoiceCreateCalls++;
   const existingId=invoiceCreateKeys.get(options.idempotencyKey);if(existingId)return invoices.get(existingId);
   const id=`in_${args.metadata.securityChargeId.replaceAll('-','_')}`,created=Math.floor(Date.now()/1000);
   const invoice={id,customer:args.customer,collection_method:args.collection_method,days_until_due:args.days_until_due,auto_advance:args.auto_advance,pending_invoice_items_behavior:args.pending_invoice_items_behavior,description:args.description,metadata:args.metadata,currency:'gbp',created,status:'draft'};
   invoices.set(id,invoice);invoiceCreateKeys.set(options.idempotencyKey,id);
   if(afterInvoiceCreate)await afterInvoiceCreate(invoice);
   if(invoiceCreateFailureMode==='after-create'){invoiceCreateFailureMode='none';const error=new Error('Synthetic Stripe response lost after invoice creation');error.statusCode=500;throw error;}
   return invoice;
  },
  retrieve:async id=>invoices.get(id),
  update:async(id,args)=>{const updated={...invoices.get(id),...args};invoices.set(id,updated);return updated;},
  finalizeInvoice:async(id,args,options)=>{
   const invoice=invoices.get(id);const items=[...invoiceItems.values()].filter(item=>item.invoice===id);const total=items.reduce((sum,item)=>sum+item.amount,0);
   const finalizedAt=Math.floor(Date.now()/1000);
   const open={...invoice,status:'open',amount_due:total,amount_remaining:total,amount_paid:0,hosted_invoice_url:`https://invoice.stripe.com/i/${id}`,due_date:invoice.due_date??invoice.created+invoice.days_until_due*86400,status_transitions:{finalized_at:finalizedAt}};
   invoices.set(id,open);return open;
  },
 };
 invoiceItemsApi={
  list:async({invoice})=>({data:[...invoiceItems.values()].filter(item=>item.invoice===invoice),has_more:false}),
  create:async(args,options)=>{
   invoiceItemCreateCalls++;
   const existingId=invoiceItemKeys.get(options.idempotencyKey);if(existingId)return invoiceItems.get(existingId);
   const id=`ii_${invoiceItemCreateCalls}`,item={id,...args};invoiceItems.set(id,item);invoiceItemKeys.set(options.idempotencyKey,id);return item;
  },
 };
 invoices=this.invoicesApi;
 invoicePayments={list:async ({invoice})=>({data:claimInvoicePayments.get(invoice)??[],has_more:false})};
 invoiceItems=this.invoiceItemsApi;
 refunds={list:async()=>({data:[],has_more:false}),create:async()=>{throw Error('No refund should be created in this test');}};
}
setMock('stripe',{default:StripeFixture});
const actions=load('convex/securityCharges.ts');
const actionCtx={
 runQuery:async(ref,args)=>{
  if(ref==='securityChargeState.missingAssessmentBalanceEvidence')return [];
  if(ref==='securityChargeState.pendingPaymentReceipts')return state.pendingPaymentReceipts.handler(ctx,args);
  if(['securityChargeState.pending','securityChargeState.pendingRefunds','securityChargeState.pendingRefundNotices'].includes(ref))return [];
  if(ref==='securityChargeState.pendingExcessInvoices')return state.pendingExcessInvoices.handler(ctx,args);
  if(ref==='securityChargeState.missingExcessInvoiceEvidence')return state.missingExcessInvoiceEvidence.handler(ctx,args);
  if(ref==='securityChargeState.byExcessInvoice')return state.byExcessInvoice.handler(ctx,args);
  if(ref==='securityChargeState.context')return state.context.handler(ctx,args);
  if(ref==='securityChargeState.noticeEvidence')return state.noticeEvidence.handler(ctx,args);
  if(ref==='securityChargeState.byIntent')return state.byIntent.handler(ctx,args);
  if(ref==='securityChargeState.refundNoticeContext')return state.refundNoticeContext.handler(ctx,args);
  throw Error('Unexpected query '+ref);
 },
 runMutation:async(ref,args)=>{
  if(ref==='securityChargeState.deferExcessInvoiceEvidence')return state.deferExcessInvoiceEvidence.handler(ctx,args);
  if(ref==='adminAuth.assertAdminInternal'){if(args.token!==owner)throw Error('Admin access denied');return;}
  if(ref==='emailInbox.prepareRentalContextEmail')return emailInbox.prepareRentalContextEmail.handler(ctx,args);
  if(ref==='emailInbox.finishRentalContextEmail')return emailInbox.finishRentalContextEmail.handler(ctx,args);
  const name=ref.split('.')[1];if(ref.startsWith('securityChargeState.')&&state[name])return state[name].handler(ctx,args);
  throw Error('Unexpected mutation '+ref);
 },
 runAction:async(ref,args)=>actions[ref.split('.')[1]].handler(actionCtx,args),
};
function rental(policyVersion,agreementVersion){
 const signed=Date.now()-86400000,limit=100;
 const consentText=security.isImmediateClaimSecurityPolicy(policyVersion)?consent.immediateClaimConsentText(limit,agreementVersion):consent.setupIntentConsentText(limit);
 const selectedDocs=legal.agreementsForSecurityPolicy(policyVersion).map(doc=>['terms','rental-terms','rental-agreement','cancellation','deposit-agreement','insurance'].includes(doc.kind)?{...doc,version:agreementVersion}:doc);
 const draft={customerName:'Fixture Renter',customerEmail:account.email,billingAddress:'12 Example Road, London',fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00',lineItems:[line],subtotal:100,discount:0,deliveryFee:0,depositAmount:0,depositHoldAmount:0,total:100,currency:'GBP',securityPolicyVersion:policyVersion,savedCardLimit:limit,savedCardConsentText:consentText,agreementName:'Fixture Renter',agreementDocs:selectedDocs,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true};
 const snapshot={format:1,version:agreementVersion,acceptedAt:signed,signer:'Fixture Renter',documents:selectedDocs.map(doc=>({...doc,text:legalDocs[agreementVersion]?.[doc.kind]??{title:doc.kind,updated:'Fixture',sections:[{h:'Fixture',p:'Archived fixture text'}]}})),particulars:{customerName:'Fixture Renter',email:account.email,billingAddress:'12 Example Road, London',fulfilment:'pickup',address:null,pickupArea:'Trafalgar Square',deliveryTermsAccepted:false,pickupTime:'10:00',returnTime:'18:00',timeZone:'Europe/London',lineItems:[line],subtotal:100,discount:0,deliveryFee:0,securityPayment:0,securityHold:0,total:100,creditApplied:0,currency:'GBP',securityPolicyVersion:policyVersion,securityWaiverReason:null,savedCardLimit:limit,savedCardConsent:consentText,serialConditionSchedule:'pending-agreed-handover'}};
 return put('bookings',{...draft,accountId:account._id,status:'returned',agreementSignedAt:signed,securityHoldConsentAt:signed,laterChargeConsentAt:signed,agreementSnapshot:JSON.stringify(snapshot),savedCardStatus:'saved',savedCardCustomerId:'cus_fixture',savedCardPaymentMethodId:'pm_fixture',savedCardSessionId:'cs_fixture',pickedUpAt:Date.now()-2*86400000,actualReturnedAt:Date.now()-86400000,replacementValues:[{listingId:line.listingId,unitPence:250000}],returnDecision:{damageKept:20,inspection:[{key:'fixture-item',title:line.title,listingId:line.listingId,condition:'issue',details:'Permanent casing damage',openCase:false}]},lateFeeAmount:0});
}
(async()=>{
 const v1=security.SETUP_INTENT_SECURITY_POLICY_VERSION;
 {
 const largeHistory=rental(security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);
 const target=put('rental_security_charges',{bookingId:largeHistory._id,accountId:account._id,kind:'damage',amountPence:1000,cardAmountPence:0,excessInvoicePence:1000,excessInvoiceStatus:'pending',state:'notice_sent',noticeAt:Date.now()-1000,collectAfter:Date.now()-500,consentSnapshot:largeHistory.agreementSnapshot,evidenceIds:['fixture-evidence']});
 for(let i=0;i<99;i++)put('rental_security_charges',{bookingId:largeHistory._id,accountId:account._id,kind:'damage',amountPence:1,state:'voided'});
 put('rental_security_charges',{bookingId:largeHistory._id,accountId:account._id,kind:'damage',amountPence:1,state:'voided',disputedAt:Date.now()});
 const context=await state.context.handler(ctx,{id:target._id});
 assert.equal(context.collectionPaused,true,'Oversized claim history pauses collection even if a dispute is beyond the first page');
 await assert.rejects(state.claim.handler(ctx,{id:target._id}),/history.*review|dispute/i,'Card collection cannot skip unscanned claims');
 assert.deepEqual(await actions.createExcessInvoice.handler(actionCtx,{id:target._id}),{status:'attention'},'An excess invoice cannot be created from unscanned claim history');
 assert.equal(invoiceCreateCalls,0,'The provider is not called for an oversized history');
 assert.equal(createCalls,0,'The card is not charged for an oversized history');
 assert.equal((await db.get(target._id)).excessInvoiceStatus,'attention','The invoice requires review instead of endlessly retrying');
 assert.equal((await db.get(target._id)).excessInvoiceNextAt,undefined);
 assert.equal(await state.claimExcessInvoice.handler(ctx,{id:target._id}),null,'A subsequent worker cannot restart the invoice');
 assert.equal(await state.recordExcessInvoice.handler(ctx,{id:target._id,status:'creating',invoiceId:'in_late_fixture',createdAt:Date.now(),retryAt:Date.now()}),'attention','A stale worker cannot clear the history review');
 assert.equal((await db.get(target._id)).excessInvoiceId,'in_late_fixture','A late provider identity is retained for reconciliation');
 assert.equal((await db.get(target._id)).excessInvoiceNextAt,undefined,'A stale worker cannot restart retries');
 const bounded=rental(security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);
 const eligible=put('rental_security_charges',{bookingId:bounded._id,accountId:account._id,kind:'damage',amountPence:1000,cardAmountPence:0,excessInvoicePence:1000,excessInvoiceStatus:'pending',state:'notice_sent',noticeAt:Date.now()-1000,consentSnapshot:bounded.agreementSnapshot});
 for(let i=0;i<99;i++)put('rental_security_charges',{bookingId:bounded._id,accountId:account._id,kind:'damage',amountPence:1,state:'voided'});
 assert.equal((await state.context.handler(ctx,{id:eligible._id})).collectionPaused,false,'A completely scanned 100-row history is not paused');
 assert.ok(await state.claimExcessInvoice.handler(ctx,{id:eligible._id}),'An eligible bounded history can proceed to invoice creation');
 }
 {
 const hybrid=rental(security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);
 const actualReturnedAt=hybrid.actualReturnedAt;
 const evidence=await makeEvidence(hybrid,'historical-hold-offset');
 const reason='Permanent casing damage and a documented repair estimate.';
 hybrid.depositHoldCapturedForDamage=25;
 hybrid.depositHoldRefundAmount=5;
 hybrid.depositHoldRefundState='succeeded';
 hybrid.depositHoldStatus='partially_refunded';
 hybrid.returnDecision={actualReturnedAt,damageKept:120,capturedHoldDamagePence:2500,capturedHoldRefunds:[{paymentIntentId:'pi_previous_hold',amountPence:500}],claimBasis:'severe_cosmetic_damage',damageNote:reason,claimItemKey:'fixture-item',claimEvidenceIds:[evidence],chargeLate:false,ownerClaimAuthorizedAt:Date.now(),inspection:[{key:'fixture-item',title:line.title,condition:'issue',details:reason,openCase:false}]};
 const savedCardState=load('convex/savedCardState.ts');
 await savedCardState.markReturn.handler(ctx,{bookingId:hybrid._id,damageNote:reason});
 assert.equal(hybrid.depositHoldCapturedForDamage,25,'Closing saved-card bookkeeping preserves finalized historical hold evidence');
 assert.equal(hybrid.depositHoldStatus,'partially_refunded');
 const claim={bookingId:hybrid._id,requestId:`return-${String(hybrid._id).replace(/[^A-Za-z0-9-]/g,'-').slice(-36)}-${Math.trunc(actualReturnedAt)}-combined`,kind:'damage',claimBasis:'severe_cosmetic_damage',itemKey:'fixture-item',evidenceIds:[evidence],returnAssessment:{damageAmountPence:12000,damageOffsetPence:2500,damageReason:reason,lateAmountPence:0,lateReason:''},amount:95,reason:`Damage/loss 120.00: ${reason}\nCaptured hold retained: -25.00`,immediate:true};
 await assert.rejects(state.prepareFromFrozenReturnDecision.handler(ctx,{...claim,amount:120,returnAssessment:{...claim.returnAssessment,damageOffsetPence:0}}),/does not match the frozen/);
 const id=await state.prepareFromFrozenReturnDecision.handler(ctx,claim);
 const prepared=await db.get(id);
 assert.equal(prepared.amountPence,9500);
 assert.equal(prepared.cardAmountPence,7500,'Prior captured funds reduce the combined accepted card ceiling');
 assert.equal(prepared.excessInvoicePence,2000);
 assert.equal(await state.prepareFromFrozenReturnDecision.handler(ctx,claim),id);
 assert.equal(createCalls,0,'Preparing a captured-hold residual cannot automatically charge the card');
 }
 {
 const delayedReturn=rental(v1,'2026-11-v21'),delayedAt=delayedReturn.actualReturnedAt;
 const delayedEvidence=await makeEvidence(delayedReturn,'delayed-return-frozen');
 const delayedReason='Permanent casing damage supported by the inspection.';
 delayedReturn.returnDecision={actualReturnedAt:delayedAt,damageKept:20,depositKept:0,claimBasis:'severe_cosmetic_damage',damageNote:delayedReason,claimItemKey:'fixture-item',claimEvidenceIds:[delayedEvidence],chargeLate:false,ownerClaimAuthorizedAt:Date.now(),inspection:[{key:'fixture-item',title:line.title,condition:'issue',details:delayedReason,openCase:false}]};
 const delayedKey=`return-${String(delayedReturn._id).replace(/[^A-Za-z0-9-]/g,'-').slice(-36)}-${Math.trunc(delayedAt)}-combined`;
 const delayedClaim={bookingId:delayedReturn._id,requestId:delayedKey,kind:'damage',claimBasis:'severe_cosmetic_damage',itemKey:'fixture-item',evidenceIds:[delayedEvidence],returnAssessment:{damageAmountPence:2000,damageOffsetPence:0,damageReason:delayedReason,lateAmountPence:0,lateReason:''},amount:20,reason:`Damage/loss 20.00: ${delayedReason}`,immediate:false};
 const delayedClaimId=await state.prepareFromFrozenReturnDecision.handler(ctx,delayedClaim);
 assert.equal((await db.get(delayedClaimId)).state,'notice_pending','Historical owner-authorized returns still prepare the seven-day notice');
 assert.equal(await state.prepareFromFrozenReturnDecision.handler(ctx,delayedClaim),delayedClaimId,'A delayed return retry reuses the same assessment');
 await assert.rejects(state.prepareFromFrozenReturnDecision.handler(ctx,{...delayedClaim,amount:19}),/combined claim does not match/,'A delayed retry cannot alter the authorized amount');
 }
 for(const version of ['2026-11-v20','2026-11-v21']){
  const old=rental(v1,version);
  assert.equal(consent.assertSavedCardConsent(old),100,`historical ${version} consent remains valid`);
  assert.doesNotThrow(()=>consent.assertSavedCardCollection(old));
  assert(legalDocs[version]['deposit-agreement'].sections.some(section=>/at least seven days/i.test(section.p)),`${version} preserves seven-day text`);
  const legacyRequestId=`legacy-${version}-claim-0001`,legacyReason='Permanent casing damage supported by the inspection.';
  await assert.rejects(state.prepare.handler(ctx,{token:owner,bookingId:old._id,requestId:legacyRequestId,kind:'damage',claimBasis:'severe_cosmetic_damage',amount:10,reason:legacyReason}),/supporting evidence file/,'legacy signed SetupIntent claims cannot skip the promised evidence');
  const legacyEvidence=await makeEvidence(old,`legacy-${version}`);
  const id=await state.prepare.handler(ctx,{token:owner,bookingId:old._id,requestId:legacyRequestId,kind:'damage',claimBasis:'severe_cosmetic_damage',evidenceIds:[legacyEvidence],amount:10,reason:legacyReason});
  assert.equal(await actions.sendNotice.handler(actionCtx,{id}),true,'the historical seven-day notice sends only after invoice and evidence attachments are validated');
  const legacyMail=emailCalls.at(-1);
  assert(legacyMail.html.includes(legacyReason));assert(legacyMail.html.includes('at least seven days'));assert.equal(legacyMail.attachments.length,2,'legacy SetupIntent notice includes its itemised invoice and selected evidence');
  const row=await db.get(id);assert.equal(row.collectAfter-row.noticeAt,7*86400000,`${version} still requires the full seven days`);
  await assert.rejects(state.claim.handler(ctx,{id}),/notice period finishes/);
  const willRelease=Object.fromEntries(["agreementName","agreementSignedAt","agreementDocs","agreementSnapshot","securityPolicyVersion","securityHoldConsentAt","laterChargeConsentAt"].map(key=>[key,old[key]]));
  assert.doesNotThrow(()=>agreement.assertAgreementBeforeRelease({...willRelease,securityHoldConsentAt:old.agreementSignedAt}), 'The historical signed agreement remains valid');
 }
 assert.equal(currentLegal.legalVersionForPolicy({setupIntentSecurityEnabled:true}),legal.IMMEDIATE_CLAIM_LEGAL_VERSION,'the feature flag selects the latest full agreement version for new checkouts');
 const immediate=security.IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION;
 assert(security.isSetupIntentSecurityPolicy(immediate));assert(security.isImmediateClaimSecurityPolicy(immediate));
 for(const version of ['2026-11-v22','2026-11-v23','2026-11-v24','2026-11-v25']){
  const historical=rental(security.PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,version);
  assert.equal(consent.assertSavedCardConsent(historical),100,`historical ${version} consent remains valid with its accepted cap`);
  assert.equal(JSON.parse(historical.agreementSnapshot).particulars.savedCardConsent,consent.immediateClaimConsentText(100,version));
 }
 assert.throws(()=>consent.assertSavedCardConsent(rental(security.PREVIOUS_IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,legal.IMMEDIATE_CLAIM_LEGAL_VERSION)),/missing or inconsistent/,'the previous flat-cap policy cannot claim the scaled agreement');
 assert.throws(()=>consent.assertSavedCardConsent(rental(immediate,legal.PREVIOUS_BOOKING_CONFIRMATION_LEGAL_VERSION)),/missing or inconsistent/,'the scaled policy cannot reuse previous flat-cap consent');
 for(const version of legal.SCALED_IMMEDIATE_CLAIM_LEGAL_VERSIONS){
  const retained=rental(immediate,version),snapshot=JSON.parse(retained.agreementSnapshot);
  assert.equal(snapshot.version,version,`${version} keeps its own versioned agreement snapshot`);
  assert.equal(snapshot.documents.find(doc=>doc.kind==='rental-agreement').version,version,`${version} snapshot retains its accepted document version`);
  assert.deepEqual(snapshot.documents.find(doc=>doc.kind==='deposit-agreement').text,legalDocs[version]['deposit-agreement'],`${version} security text is not rewritten`);
  assert.equal(consent.assertSavedCardConsent(retained),100,`${version} accepted scaled cap remains valid`);
  assert.doesNotThrow(()=>agreement.assertAgreementBeforeRelease(retained),`${version} remains accepted with its original signed terms`);
 }
 const clean= rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);
 assert.equal(consent.assertSavedCardConsent(clean),100);consent.assertSavedCardCollection(clean);
 const freshSnapshot=JSON.parse(agreement.snapshotAgreement({...clean,agreementReplacementValues:clean.replacementValues},clean.agreementSignedAt,100,0));
 assert.deepEqual(freshSnapshot.particulars.replacementValues,clean.replacementValues,'new signatures retain the authoritative original replacement values');
 const highValue=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);
 highValue.replacementValues=[{listingId:line.listingId,unitPence:450000}];
 highValue.savedCardLimit=250;
 const highSnapshot=JSON.parse(highValue.agreementSnapshot);
 highSnapshot.particulars.savedCardLimit=250;
 highSnapshot.particulars.savedCardConsent=consent.immediateClaimConsentText(250,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);
 highValue.savedCardConsentText=highSnapshot.particulars.savedCardConsent;
 highValue.agreementSnapshot=JSON.stringify(highSnapshot);
 assert.equal(consent.assertSavedCardConsent(highValue),250,'v27 validates the scaled cap against the saved equipment value');
 const signedOriginal=JSON.parse(highValue.agreementSnapshot);
 signedOriginal.particulars.replacementValues=[{listingId:line.listingId,unitPence:450000}];
 const amended={...highValue,agreementSnapshot:JSON.stringify(signedOriginal),lineItems:[{...line,listingId:'replacement-fixture'}],replacementValues:[{listingId:'replacement-fixture',unitPence:300000}]};
 assert.equal(consent.assertSavedCardConsent(amended),250,'a lower-value equipment swap preserves the signed original ceiling');
 assert.doesNotThrow(()=>consent.assertScaledEquipmentChangeConsent(amended,4000),'an addition below the retained signed ceiling is permitted');
 assert.throws(()=>consent.assertScaledEquipmentChangeConsent(amended,5000),/separate renter consent/,'an addition cannot silently increase the signed ceiling');
 assert.throws(()=>consent.assertScaledEquipmentChangeConsent(highValue,4000),/separate renter consent/,'legacy consent without original values cannot be reinterpreted after a lower-value change');
 assert.throws(()=>consent.assertSavedCardConsent({...amended,replacementValues:[{listingId:'replacement-fixture',unitPence:500000}]}),/missing or inconsistent/,'an equipment update above the signed cap fails closed');
 const missingSignedValue=JSON.parse(amended.agreementSnapshot);missingSignedValue.particulars.replacementValues=[];
 assert.throws(()=>consent.assertSavedCardConsent({...amended,agreementSnapshot:JSON.stringify(missingSignedValue)}),/missing or inconsistent/,'missing signed equipment values cannot establish consent');
 assert.throws(()=>consent.assertSavedCardConsent({...highValue,savedCardLimit:200}),/missing or inconsistent/,'v27 rejects a mismatched equipment-value cap');
 const historicalHighValue=rental(immediate,'2026-11-v26');historicalHighValue.replacementValues=[{listingId:line.listingId,unitPence:450000}];historicalHighValue.savedCardLimit=250;
 const historicalHighSnapshot=JSON.parse(historicalHighValue.agreementSnapshot);historicalHighSnapshot.particulars.savedCardLimit=250;historicalHighSnapshot.particulars.savedCardConsent=consent.immediateClaimConsentText(250,'2026-11-v26');historicalHighValue.savedCardConsentText=historicalHighSnapshot.particulars.savedCardConsent;historicalHighValue.agreementSnapshot=JSON.stringify(historicalHighSnapshot);
 assert.equal(consent.assertSavedCardConsent(historicalHighValue),250,'a previously accepted v26 rental retains its exact scaled cap validation');
 const forgedOld={...clean,securityPolicyVersion:v1};assert.throws(()=>consent.assertSavedCardConsent(forgedOld),/missing or inconsistent/,'a v22 signature cannot be reinterpreted as the old seven-day policy');
 await assert.rejects(actions.submitClaim.handler(actionCtx,{token:owner,ownerClaimToken:ownerClaimFixture,confirmed:true,bookingId:rental(v1,'2026-11-v21')._id,requestId:'wrong-version-immediate-0001',kind:'damage',claimBasis:'severe_cosmetic_damage',amount:10,reason:'Permanent casing damage supported by the inspection.'}),/Immediate collection is not permitted/);
 await assert.rejects(actions.submitClaim.handler(actionCtx,{token:'foreign',ownerClaimToken:ownerClaimFixture,confirmed:true,bookingId:clean._id,requestId:'foreign-immediate-claim-0001',kind:'damage',claimBasis:'severe_cosmetic_damage',amount:10,reason:'Permanent casing damage supported by the inspection.'}),/unauthorized/i);
 await assert.rejects(actions.submitClaim.handler(actionCtx,{token:owner,ownerClaimToken:ownerClaimFixture,confirmed:true,bookingId:clean._id,requestId:'zero-immediate-claim-0001',kind:'damage',claimBasis:'severe_cosmetic_damage',amount:0,reason:'Permanent casing damage supported by the inspection.'}),/positive penny-accurate/);
 const reason='Screen housing has a measured permanent split. Repair quote £20; recovered value and avoided costs are deducted.';
 const cleanEvidence=await makeEvidence(clean,'main001');
 const evidenceOptions=await state.evidenceOptions.handler(ctx,{token:owner,bookingId:clean._id});assert.deepEqual(evidenceOptions.map(file=>file.id),[cleanEvidence]);assert.equal('storageId' in evidenceOptions[0],false,'admin picker exposes only the file identity and display metadata');
 await assert.rejects(state.evidenceOptions.handler(ctx,{token:'foreign',bookingId:clean._id}),/unauthorized/i,'customers cannot enumerate admin claim evidence');
 const args={token:owner,ownerClaimToken:ownerClaimFixture,confirmed:true,bookingId:clean._id,requestId:'v22-immediate-claim-request-001',kind:'damage',claimBasis:'severe_cosmetic_damage',itemKey:'fixture-item',evidenceIds:[cleanEvidence],amount:20,reason};
 const delayed=rental(security.SETUP_INTENT_SECURITY_POLICY_VERSION,'2026-11-v21'),delayedEvidence=await makeEvidence(delayed,'delayed-v21');
 await assert.rejects(actions.prepareClaim.handler(actionCtx,{...args,bookingId:delayed._id,requestId:'v21-owner-authorized-notice-no-evidence-001',evidenceIds:undefined}),/supporting evidence file/,'the public admin notice action cannot bypass the shared evidence check');
 const delayedResult=await actions.prepareClaim.handler(actionCtx,{...args,bookingId:delayed._id,requestId:'v21-owner-authorized-notice-001',evidenceIds:[delayedEvidence]});
 assert.equal(delayedResult.status,'notice_pending','the separate owner-authorized delayed-notice route prepares a claim');
 assert.equal(await actions.sendNotice.handler(actionCtx,{id:delayedResult.id}),true,'the v21 notice includes a delivered itemised invoice and selected evidence');
 const delayedRow=await db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',delayed._id)).first();
 assert.equal(delayedRow.state,'notice_sent');assert.equal('ownerClaimToken' in delayedRow,false,'the owner code is never stored in the claim record');assert.equal(delayedRow.collectAfter-delayedRow.noticeAt,7*86400000,'legacy notice retains the full seven-day dispute window');
 const delayedMail=emailCalls.at(-1);assert(delayedMail.html.includes(args.reason));assert.equal(delayedMail.attachments.length,2,'the delayed notice attaches invoice and evidence');
 assert.equal(createCalls,0,'a seven-day notice does not charge the card at preparation');
 await assert.rejects(actions.prepareClaim.handler(actionCtx,{...args,ownerClaimToken:''}),/Only the account owner can authorize/,'the delayed-notice path also requires the separate owner secret');
 await assert.rejects(actions.prepareClaim.handler(actionCtx,{...args,confirmed:false}),/Confirm the itemised claim/,'the delayed-notice path checks confirmation on the server');
 await assert.rejects(actions.submitClaim.handler(actionCtx,{...args,ownerClaimToken:''}),/Only the account owner can authorize/,'the regular admin token cannot satisfy the separate owner-claim secret');
 await assert.rejects(actions.submitClaim.handler(actionCtx,{...args,ownerClaimToken:'d'.repeat(64)}),/Only the account owner can authorize/,'a wrong owner secret is rejected');
 await assert.rejects(actions.submitClaim.handler(actionCtx,{...args,confirmed:false}),/Confirm the itemised claim/,'server-side confirmation is required');
 assert.equal(createCalls,0,'invalid owner credentials and missing confirmation never call Stripe');
 const missingEvidence=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);
 await assert.rejects(actions.submitClaim.handler(actionCtx,{...args,bookingId:missingEvidence._id,requestId:'v26-claim-without-evidence-001',evidenceIds:undefined}),/supporting evidence file/,'damage claim cannot be charged without attached supporting files');
 assert.equal(createCalls,0,'missing evidence never reaches Stripe');
 const invoiceFailure=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION),invoiceFailureEvidence=await makeEvidence(invoiceFailure,'invoicefail001'),fetchBeforeInvoiceFailure=global.fetch,createsBeforeInvoiceFailure=createCalls;
 global.fetch=async input=>String(input).includes('/api/invoice/')?new Response('unavailable',{status:502}):fetchBeforeInvoiceFailure(input);
 let failedInvoiceResult;
 try{failedInvoiceResult=await actions.submitClaim.handler(actionCtx,{...args,bookingId:invoiceFailure._id,requestId:'v26-invoice-generation-failure-001',itemKey:'fixture-item',evidenceIds:[invoiceFailureEvidence]});}
 finally{global.fetch=fetchBeforeInvoiceFailure;}
 assert.equal(failedInvoiceResult.status,'notice_failed','a claim invoice generation failure stops the payment path');
 assert.equal(createCalls,createsBeforeInvoiceFailure,'no card attempt follows a failed invoice attachment');

 const returnRetry=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION),returnTime=Date.now()-3600000,returnEvidence=await makeEvidence(returnRetry,'retry001');
 const returnReason='Permanent casing split measured at 18mm; repair quote £20 and item inspection attached.';
 const returnRequestId=`return-${String(returnRetry._id).replace(/[^A-Za-z0-9-]/g,'-').slice(-36)}-${Math.trunc(returnTime)}-combined`;
 await db.patch(returnRetry._id,{actualReturnedAt:returnTime,returnDecision:{actualReturnedAt:returnTime,damageKept:20,claimBasis:'severe_cosmetic_damage',damageNote:returnReason,claimItemKey:'fixture-item',claimEvidenceIds:[returnEvidence],chargeLate:false,lateClaimPolicyVersion:'owner-claim-v1',ownerClaimAuthorizedAt:Date.now(),inspection:[{key:'fixture-item',title:line.title,condition:'issue',details:returnReason,openCase:false}],startedAt:Date.now()}});
 const returnAssessment={damageAmountPence:2000,damageOffsetPence:0,damageReason:returnReason,lateAmountPence:0,lateReason:''};
 const returnItemisation=`Damage/loss 20.00: ${returnReason}`;
 const ownerTokenDuringRetry=process.env.OWNER_RETURN_CLAIM_TOKEN;delete process.env.OWNER_RETURN_CLAIM_TOKEN;
 let returnRetryResult;
 try{
  await assert.rejects(actions.submitReturnDecisionClaim.handler(actionCtx,{token:owner,bookingId:returnRetry._id,requestId:returnRequestId,kind:'damage',claimBasis:'severe_cosmetic_damage',itemKey:'fixture-item',returnAssessment,amount:20,reason:returnItemisation}),/combined claim does not match the frozen owner-authorized return decision/,'the automatic saved-return retry cannot omit its frozen evidence');
  assert.equal(createCalls,0,'a return retry without its frozen admin-selected evidence never reaches Stripe');
  returnRetryResult=await actions.submitReturnDecisionClaim.handler(actionCtx,{token:owner,bookingId:returnRetry._id,requestId:returnRequestId,kind:'damage',claimBasis:'severe_cosmetic_damage',itemKey:'fixture-item',evidenceIds:[returnEvidence],returnAssessment,amount:20,reason:returnItemisation});
 }
 finally{process.env.OWNER_RETURN_CLAIM_TOKEN=ownerTokenDuringRetry;}
 assert.equal(returnRetryResult.status,'paid','An immutable owner-authorized return claim can resume without the owner secret.');
 assert.equal(createCalls,1,'The frozen return retry makes one idempotent payment attempt.');
 await assert.rejects(actions.submitReturnDecisionClaim.handler(actionCtx,{token:owner,bookingId:returnRetry._id,requestId:returnRequestId,kind:'damage',claimBasis:'severe_cosmetic_damage',returnAssessment,amount:19,reason:returnItemisation}),/combined claim does not match the frozen owner-authorized return decision/,'A prior receipt cannot authorize a changed amount.');
 const unapprovedReturn=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);
 await assert.rejects(actions.submitReturnDecisionClaim.handler(actionCtx,{token:owner,bookingId:unapprovedReturn._id,requestId:'return-unapproved-decision-damage',kind:'damage',claimBasis:'severe_cosmetic_damage',amount:20,reason:returnReason}),/frozen owner-authorized returned decision/,'The internal retry path rejects a new claim without a persisted owner receipt.');
 assert.equal(createCalls,1,'Changed or new return claims never reach Stripe.');

 const lateReturn=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION),lateReturnAt=Date.now()-3600000;
 const lateReason='The rental was returned after the agreed time; the itemised late-period calculation is attached.';
 const lateEvidence=await makeEvidence(lateReturn,'return-late-evidence');
 lateReturn.lateFeeAmount=20;
 lateReturn.actualReturnedAt=lateReturnAt;
 lateReturn.returnDecision={actualReturnedAt:lateReturnAt,damageKept:0,chargeLate:true,lateClaimReason:lateReason,claimEvidenceIds:[lateEvidence],ownerClaimAuthorizedAt:Date.now(),inspection:[{key:'fixture-item',title:line.title,condition:'good',details:'',openCase:false}]};
 const lateRequestId=`return-${String(lateReturn._id).replace(/[^A-Za-z0-9-]/g,'-').slice(-36)}-${Math.trunc(lateReturnAt)}-combined`;
 const lateAssessment={damageAmountPence:0,damageOffsetPence:0,damageReason:'',lateAmountPence:2000,lateReason};
 const lateItemisation=`Late fee 20.00: ${lateReason}`;
 const beforeLateEvidenceFailure=createCalls;
 await assert.rejects(state.prepare.handler(ctx,{token:owner,bookingId:lateReturn._id,requestId:'late-claim-without-evidence-0001',kind:'late',amount:20,reason:lateReason,immediate:true}),/one combined, frozen itemised/,'the shared saved-card claim boundary rejects a second standalone return claim');
 await db.patch(lateReturn._id,{lineItems:[{...line,dailyRate:undefined}]});
 await assert.rejects(state.prepareFromFrozenReturnDecision.handler(ctx,{token:owner,bookingId:lateReturn._id,requestId:lateRequestId,kind:'late',evidenceIds:[lateEvidence],returnAssessment:lateAssessment,amount:20,reason:lateItemisation,immediate:true}),/late rate needs reconciliation/,'a combined claim still fails closed when the saved late rate is ambiguous');
 await db.patch(lateReturn._id,{lineItems:[line]});
 await assert.rejects(actions.submitReturnDecisionClaim.handler(actionCtx,{token:owner,bookingId:lateReturn._id,requestId:lateRequestId,kind:'late',returnAssessment:lateAssessment,amount:20,reason:lateItemisation}),/combined claim does not match the frozen owner-authorized return decision/,'a return replay cannot omit evidence frozen with its late claim');
 await assert.rejects(actions.submitReturnDecisionClaim.handler(actionCtx,{token:owner,bookingId:lateReturn._id,requestId:lateRequestId,kind:'late',evidenceIds:[cleanEvidence],returnAssessment:lateAssessment,amount:20,reason:lateItemisation}),/combined claim does not match the frozen owner-authorized return decision/,'a return replay cannot substitute a different evidence file');
 assert.equal(createCalls,beforeLateEvidenceFailure,'missing or substituted late-claim evidence never reaches Stripe');
 const lateClaimResult=await actions.submitReturnDecisionClaim.handler(actionCtx,{token:owner,bookingId:lateReturn._id,requestId:lateRequestId,kind:'late',evidenceIds:[lateEvidence],returnAssessment:lateAssessment,amount:20,reason:lateItemisation});
 assert.equal(lateClaimResult.status,'paid','an authorized frozen late claim proceeds with its selected rental evidence');
 const lateClaimRow=await db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',lateReturn._id)).first();
 assert.deepEqual(lateClaimRow.evidenceIds,[lateEvidence],'the saved late claim retains the exact evidence used for its invoice and audit');
 assert.equal(lateClaimRow.amountPence,2000);assert.equal(lateClaimRow.consentSnapshot,lateReturn.agreementSnapshot);
 assert.equal(createCalls,beforeLateEvidenceFailure+1,'the accepted late claim creates exactly one provider attempt');
 const lateReplay=await actions.submitReturnDecisionClaim.handler(actionCtx,{token:owner,bookingId:lateReturn._id,requestId:lateRequestId,kind:'late',evidenceIds:[lateEvidence],returnAssessment:lateAssessment,amount:20,reason:lateItemisation});
 assert.equal(lateReplay.status,'paid');assert.equal(createCalls,beforeLateEvidenceFailure+1,'an exact return replay does not create a second provider attempt');

 const combinedReturn=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION),combinedAt=Date.now()-1800000;
 await db.patch(combinedReturn._id,{savedCardChargePaidPence:8000});
 const combinedEvidence=await makeEvidence(combinedReturn,'combined-return-evidence');
 const combinedDamageReason='Body seam split confirmed in the return inspection; repair quote attached.';
 const combinedLateReason='Return occurred after the agreed time; the late period is itemised.';
 combinedReturn.lateFeeAmount=20;combinedReturn.actualReturnedAt=combinedAt;
 combinedReturn.returnDecision={actualReturnedAt:combinedAt,damageKept:30,depositKept:0,claimBasis:'severe_cosmetic_damage',damageNote:combinedDamageReason,claimItemKey:'fixture-item',claimEvidenceIds:[combinedEvidence],chargeLate:true,lateClaimReason:combinedLateReason,ownerClaimAuthorizedAt:Date.now(),inspection:[{key:'fixture-item',title:line.title,condition:'issue',details:combinedDamageReason,openCase:false}]};
 const combinedRequestId=`return-${String(combinedReturn._id).replace(/[^A-Za-z0-9-]/g,'-').slice(-36)}-${Math.trunc(combinedAt)}-combined`;
 const combinedAssessment={damageAmountPence:3000,damageOffsetPence:0,damageReason:combinedDamageReason,lateAmountPence:2000,lateReason:combinedLateReason};
 const combinedReason=`Damage/loss 30.00: ${combinedDamageReason}\nLate fee 20.00: ${combinedLateReason}`;
 const combinedClaim={token:owner,bookingId:combinedReturn._id,requestId:combinedRequestId,kind:'damage',claimBasis:'severe_cosmetic_damage',itemKey:'fixture-item',evidenceIds:[combinedEvidence],returnAssessment:combinedAssessment,amount:50,reason:combinedReason};
 const beforeCombined=createCalls;
 await assert.rejects(actions.submitReturnDecisionClaim.handler(actionCtx,{...combinedClaim,evidenceIds:undefined}),/combined claim does not match the frozen owner-authorized return decision/,'combined claim cannot omit the owner-selected evidence');
 await assert.rejects(actions.submitReturnDecisionClaim.handler(actionCtx,{...combinedClaim,amount:49}),/combined claim does not match the frozen owner-authorized return decision/,'combined claim cannot alter the total after owner approval');
 assert.equal(createCalls,beforeCombined,'invalid combined-return attempts never reach the payment provider');
 invoiceCreateFailureMode='after-create';
 const combinedResult=await actions.submitReturnDecisionClaim.handler(actionCtx,combinedClaim);
 assert.equal(combinedResult.status,'paid','one frozen combined return assessment can complete');
 assert.equal(createCalls,beforeCombined+1,'damage and late fees share exactly one card attempt');
 const combinedRow=await db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',combinedReturn._id)).first();
 assert.equal(combinedRow.amountPence,5000);assert.equal(combinedRow.cardAmountPence,2000);assert.equal(combinedRow.excessInvoicePence,3000);assert.equal(combinedRow.excessInvoiceDamagePence,1000);assert.equal(combinedRow.excessInvoiceLatePence,2000);assert.deepEqual(combinedRow.returnAssessment,combinedAssessment);assert.equal(combinedRow.reason,combinedReason);
 assert.equal(combinedRow.excessInvoiceStatus,'uncertain','a lost provider response is recorded as uncertain without fabricating a receipt');
 assert.equal(invoices.size,1,'the provider fixture created only one invoice despite the lost response');assert.equal(invoiceCreateCalls,1);
 const delayedDraft=[...invoices.values()][0];delayedDraft.created-=2*86400;invoices.set(delayedDraft.id,delayedDraft);
 await state.recordExcessInvoice.handler(ctx,{id:combinedRow._id,status:'creating',invoiceId:delayedDraft.id,createdAt:delayedDraft.created*1000,retryAt:Date.now()});
 const emailCountBeforeDispute=emailCalls.length;
 await db.patch(combinedRow._id,{disputedAt:Date.now()});
 await actions.createExcessInvoice.handler(actionCtx,{id:combinedRow._id});
 assert.equal(invoices.get(delayedDraft.id).status,'draft','a dispute pauses issuance of a previously created Stripe draft');
 assert.equal(invoiceItemCreateCalls,0,'a paused claim does not add provider invoice lines');
 assert.equal(emailCalls.length,emailCountBeforeDispute,'a paused claim does not send an invoice email');
 await db.patch(combinedRow._id,{disputeResolvedAt:Date.now()});
 await db.patch(combinedReturn._id,{cancellationDecision:{startedAt:Date.now()}});
 await actions.createExcessInvoice.handler(actionCtx,{id:combinedRow._id});
 assert.equal(invoices.get(delayedDraft.id).status,'draft','a cancellation likewise pauses a recovered Stripe draft');
 assert.equal(invoiceItemCreateCalls,0,'a cancelled rental does not add provider invoice lines');
 assert.equal(emailCalls.length,emailCountBeforeDispute,'a cancelled rental does not send an invoice email');
 await db.patch(combinedReturn._id,{cancellationDecision:undefined});
 const retryInvoiceResult=await actions.createExcessInvoice.handler(actionCtx,{id:combinedRow._id});
 assert.equal(retryInvoiceResult.status,'open','reconciliation retries the same idempotent invoice creation');
 const retriedCombinedRow=await db.get(combinedRow._id);
 assert.equal(retriedCombinedRow.excessInvoiceStatus,'open');assert.match(retriedCombinedRow.excessInvoiceHostedUrl,/^https:\/\/invoice\.stripe\.com\//);assert.equal(Math.round((retriedCombinedRow.excessInvoiceDueAt-Date.now())/86400000),7,'the Stripe hosted invoice is due seven days after issue');
 assert.equal(invoices.size,1,'invoice retry does not create a duplicate provider invoice');assert.equal(invoiceCreateCalls,1,'a persisted draft invoice ID is retrieved instead of creating another invoice');assert.equal(invoiceItemCreateCalls,2,'the invoice has separate damage and late-fee lines');
 const combinedStripeInvoice=invoices.get(retriedCombinedRow.excessInvoiceId),combinedInvoiceLines=[...invoiceItems.values()].filter(item=>item.invoice===retriedCombinedRow.excessInvoiceId);
 assert.equal(combinedStripeInvoice.collection_method,'send_invoice');assert.equal(combinedStripeInvoice.days_until_due,7);assert.equal(combinedStripeInvoice.auto_advance,false);assert.equal(combinedStripeInvoice.amount_due,3000);
 assert(Math.abs(combinedStripeInvoice.due_date*1000-(combinedStripeInvoice.status_transitions.finalized_at*1000+7*86400000))<5000,'a recovered draft is due seven days after its actual issue, even when created two days earlier');
 assert.deepEqual(combinedInvoiceLines.map(item=>[item.metadata.component,item.amount]).sort(),[['damage',1000],['late',2000]],'invoice lines preserve their damage and late allocations');
 assert(emailCalls.some(mail=>mail.subject.includes('itemised claim invoice')&&mail.html.includes('£30.00')&&mail.html.includes(retriedCombinedRow.excessInvoiceHostedUrl)),'the renter receives the hosted excess invoice through the tracked email route');
 assert(tables.get('messages').some(message=>message.bookingId===combinedReturn._id&&message.text.includes(retriedCombinedRow.excessInvoiceHostedUrl)),'the hosted excess invoice is also posted in the rental chat');
 assert.equal(combinedReturn.lateFeePaidFromCard??0,0,'the card allowance is allocated to damage first; the late-fee excess stays on the invoice');
 assert(emailCalls.some(mail=>mail.html?.includes('Damage/loss: £30.00')&&mail.html.includes('Late fee: £20.00')&&mail.html.includes('Total: £50.00')),'the notice itemises damage, late fee and one combined total');
 const combinedReplay=await actions.submitReturnDecisionClaim.handler(actionCtx,combinedClaim);
 assert.equal(combinedReplay.status,'paid');assert.equal(createCalls,beforeCombined+1,'a replay with the stable combined request key does not charge again');assert.equal(invoiceCreateCalls,1,'a replay does not create another Stripe invoice');assert.equal(invoiceItemCreateCalls,2,'a replay does not duplicate invoice lines');
 await assert.rejects(actions.submitClaim.handler(actionCtx,{...args,bookingId:combinedReturn._id,requestId:'later-second-claim-attempt-01',amount:1}),/one combined, frozen itemised/,'the generic admin claim route cannot create a second assessment after return');
 assert.equal(createCalls,beforeCombined+1,'a second distinct request ID never creates a second return charge');
 emailCalls=[];

 const legacyHighValue=rental(immediate,legal.PREVIOUS_EXCESS_INVOICE_LEGAL_VERSION);
 legacyHighValue.replacementValues=[{listingId:line.listingId,unitPence:450000}];legacyHighValue.savedCardLimit=250;
 const legacyHighSnapshot=JSON.parse(legacyHighValue.agreementSnapshot);legacyHighSnapshot.particulars.savedCardLimit=250;legacyHighSnapshot.particulars.savedCardConsent=consent.immediateClaimConsentText(250,legal.PREVIOUS_EXCESS_INVOICE_LEGAL_VERSION);legacyHighValue.savedCardConsentText=legacyHighSnapshot.particulars.savedCardConsent;legacyHighValue.agreementSnapshot=JSON.stringify(legacyHighSnapshot);legacyHighValue.returnDecision.damageKept=300;
 const legacyHighEvidence=await makeEvidence(legacyHighValue,'legacyhighcap');
 const legacyHighClaim={token:owner,ownerClaimToken:ownerClaimFixture,confirmed:true,bookingId:legacyHighValue._id,requestId:'v35-scaled-cap-claim-001',kind:'damage',claimBasis:'severe_cosmetic_damage',itemKey:'fixture-item',evidenceIds:[legacyHighEvidence],amount:251,reason:'Documented permanent camera damage exceeds the signed £250 saved-card allowance.'};
 const chargesBeforeLegacyHigh=createCalls;
 await assert.rejects(actions.submitClaim.handler(actionCtx,legacyHighClaim),/combined damage and late-fee card limit/,'a v35 rental keeps its accepted £250 card cap and cannot create a new excess invoice');
 assert.equal(createCalls,chargesBeforeLegacyHigh,'the historical v35 over-cap claim never reaches Stripe');

 highValue.returnDecision.damageKept=300;await db.patch(highValue._id,{savedCardChargePaidPence:24900});
 const highValueEvidence=await makeEvidence(highValue,'highcap001');
 const highValueClaim={token:owner,ownerClaimToken:ownerClaimFixture,confirmed:true,bookingId:highValue._id,requestId:'v36-scaled-cap-claim-001',kind:'damage',claimBasis:'severe_cosmetic_damage',itemKey:'fixture-item',evidenceIds:[highValueEvidence],amount:251,reason:'Documented permanent camera damage exceeds the £1 remaining saved-card allowance.'};
 const chargesBeforeHighValue=createCalls,invoiceCountBeforeHighValue=invoiceCreateCalls;
 const highValueResult=await actions.submitClaim.handler(actionCtx,highValueClaim);
 assert.equal(highValueResult.status,'paid','a v36 claim uses the remaining allowance then invoices the supported excess');
 const highValueRow=await db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',highValue._id)).first();
 assert.equal(highValueRow.cardAmountPence,100);assert.equal(highValueRow.excessInvoicePence,25000);assert.equal(highValueRow.state,'paid');
 assert.equal(createCalls,chargesBeforeHighValue+1,'only one card attempt is made for the remaining £1 allowance');assert.equal(invoiceCreateCalls,invoiceCountBeforeHighValue+1,'the supported excess is billed separately');
 assert.equal(highValue.savedCardChargePaidPence,25000,'the card ledger never exceeds the scaled equipment-value allowance');
 await assert.rejects(actions.submitClaim.handler(actionCtx,{...highValueClaim,requestId:'v36-second-return-claim-must-not-charge',kind:'late',claimBasis:undefined,itemKey:undefined,amount:1,reason:'A later distinct claim must not trigger another card attempt.'}),/already has its single combined claim or saved-card attempt/,'a second return claim cannot trigger another card attempt after the first claim is paid');
 assert.equal(createCalls,chargesBeforeHighValue+1,'a second distinct request never creates another off-session charge');assert.equal(invoiceCreateCalls,invoiceCountBeforeHighValue+1,'a second distinct request never creates another invoice');

 const noAllowance=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);noAllowance.returnDecision.damageKept=20;await db.patch(noAllowance._id,{savedCardChargePaidPence:10000});
 const noAllowanceEvidence=await makeEvidence(noAllowance,'noallowance001'),noAllowanceBefore=createCalls,noAllowanceInvoicesBefore=invoiceCreateCalls;
 const noAllowanceResult=await actions.submitClaim.handler(actionCtx,{...args,bookingId:noAllowance._id,requestId:'v36-no-allowance-invoice-only',evidenceIds:[noAllowanceEvidence],amount:20,reason:'Documented repair amount due after the saved-card allowance was used.'});
 assert.equal(noAllowanceResult.status,'open','a documented claim with no allowance creates a payable invoice after the admin claim action');
 assert.equal(createCalls,noAllowanceBefore,'zero remaining allowance never creates a zero-value or extra card attempt');assert.equal(invoiceCreateCalls,noAllowanceInvoicesBefore+1);
 const noAllowanceRow=await db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',noAllowance._id)).first();
 assert.equal(noAllowanceRow.cardAmountPence,0);assert.equal(noAllowanceRow.excessInvoicePence,2000);assert.equal(noAllowanceRow.excessInvoiceStatus,'open');

 const declineWithExcess=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);declineWithExcess.returnDecision.damageKept=30;await db.patch(declineWithExcess._id,{savedCardChargePaidPence:9000});
 const declineWithExcessEvidence=await makeEvidence(declineWithExcess,'declineexcess');bankMode='decline';
 const invoiceCountBeforeDecline=invoiceCreateCalls,chargeCountBeforeDecline=createCalls;
 const declineWithExcessResult=await actions.submitClaim.handler(actionCtx,{...highValueClaim,bookingId:declineWithExcess._id,requestId:'v36-card-failure-no-excess-invoice',evidenceIds:[declineWithExcessEvidence],amount:30,reason:'Documented damage claim with a card attempt that the bank declines.'});
 assert.equal(declineWithExcessResult.status,'failed','a declined card attempt leaves the claim unresolved');
 const declineWithExcessRow=await db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',declineWithExcess._id)).first();
 assert.equal(declineWithExcessRow.excessInvoiceStatus,'blocked');assert.equal(invoiceCreateCalls,invoiceCountBeforeDecline,'a failed capped card attempt does not issue an excess-only invoice');assert.equal(createCalls,chargeCountBeforeDecline+1);
 bankMode='paid';
 emailCalls=[];

 const createsBeforePublicSubmit=createCalls;
 const retentionRevision=load('convex/lib/verificationRetentionRevision.ts');const retentionScope=retentionRevision.verificationRetentionScopeKey(clean.accountId);const beforeCaseRevision=await retentionRevision.verificationRetentionRevision(ctx,retentionScope);
 const first=await actions.submitClaim.handler(actionCtx,args);
 assert.equal(first.status,'paid');assert.equal(createCalls,createsBeforePublicSubmit+1,'One submit makes one idempotent off-session attempt');
 const archivedCase=tables.get('rental_damage_cases').find(row=>row.bookingId===clean._id&&row.itemKey==='fixture-item');assert(archivedCase,'a claimed damaged item opens a rental case');assert(tables.get('chat_case_archives').some(row=>row.caseId===archivedCase._id&&row.bookingId===clean._id),'claim evidence chat is permanently archived for the case');
 assert.equal(await retentionRevision.verificationRetentionRevision(ctx,retentionScope),beforeCaseRevision+1,'opening a claim case invalidates completed verification retention scans');
 const notice=emailCalls.find(message=>message.subject.includes('assessment'));
 assert(notice.html.includes('£20.00'));assert(notice.html.includes(reason),'notice email includes the exact recorded reason');
 assert(notice.html.includes('attached itemised claim invoice'));assert.equal(notice.attachments.length,2,'claim email attaches the pre-charge PDF and selected evidence');assert.match(notice.attachments[0].filename,/claim-invoice/);assert.match(notice.attachments[1].filename,/damage-main001/);assert.equal(notice.deliveryKey,`rental-context:rental-security:charge-${String(first.id)}`,'notice email has a durable booking-thread idempotency key');
 const chatNotice=tables.get('messages').find(message=>message.bookingId===clean._id&&message.text.includes(reason));
 assert(chatNotice?.text.includes('£20.00'),'renter chat has the same amount and reason as the email');
 const assessmentRefund=await state.beginRefund.handler(ctx,{id:first.id,...refundReservation(await db.get(first.id)),amountPence:1000,reason:'We corrected the repair estimate after review.'});
 await state.recordRefund.handler(ctx,{id:first.id,receipt:{...assessmentRefund.receipt,stripeRefundId:'re_fixture_assessment',status:'succeeded'},refundedPence:1000});
 const refundNotice=tables.get('rental_security_refund_notices').find(row=>row.chargeId===first.id);assert(refundNotice,'Confirmed refund creates a durable email event');
 const originalFetch=global.fetch;
 try{
  global.fetch=async(url)=>{assert.match(String(url),/phase=assessment/);return new Response(Buffer.from('%PDF-fixture-assessment-statement'),{status:200,headers:{'content-type':'application/pdf'}});};
  await actions.sendRefundNotice.handler(actionCtx,{noticeId:refundNotice._id});
 }finally{global.fetch=originalFetch;}
 const refundEmail=emailCalls.at(-1);assert.match(refundEmail.subject,/refund confirmed/i);assert.match(refundEmail.html,/£10\.00/);assert.match(refundEmail.html,/corrected the repair estimate/);assert.match(refundEmail.html,/not account credit/);assert.equal(refundEmail.deliveryKey,`rental-context:rental-security:refund-${String(refundNotice._id)}`);assert.match(refundEmail.attachments[0].filename,/assessment-update/);
 assert.equal((await db.get(refundNotice._id)).status,'sent');assert.equal((await db.get(first.id)).refundEmailStatus,'sent');
 const replay=await actions.submitClaim.handler(actionCtx,args);
 assert.equal(replay.status,'paid');assert.equal(createCalls,createsBeforePublicSubmit+1,'Replaying the same request does not make a second charge');
 const paid=await db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',clean._id)).first();
 assert.equal(paid.state,'paid');assert.equal(paid.paidPence,2000);assert.equal(paid.reason,reason);
 const receiptCount=()=>emailCalls.filter(mail=>mail.subject.includes('assessment payment receipt')).length;
 const baselineReceiptCount=receiptCount();
 const baselineAttempts=createCalls;
 const statementFetch=async url=>{const parsed=new URL(url);assert.equal(parsed.searchParams.get('phase'),'assessment');assert.equal(parsed.searchParams.get('assessment'),String(paid._id));return new Response('%PDF-fixture',{status:200,headers:{'content-type':'application/pdf'}});};
 global.fetch=async()=>new Response('temporarily unavailable',{status:503});
 await actions.sendReceipt.handler(actionCtx,{id:paid._id});
 assert.equal(receiptCount(),baselineReceiptCount,'No assessment receipt is sent without the statement');
 let retryRow=await db.get(paid._id);
 assert(retryRow.receiptRetryAt>Date.now(),'A temporary PDF failure persists a retry');
 assert.equal(retryRow.receiptNoticeAt,undefined);
 global.fetch=statementFetch;
 assessmentReceiptOutcome="failed";
 await db.patch(paid._id,{receiptRetryAt:Date.now()-1});
 await actions.processPending.handler(actionCtx,{});
 assert.equal(receiptCount(),baselineReceiptCount+1,'The sweep retries the exact receipt');
 retryRow=await db.get(paid._id);
 assert(retryRow.receiptRetryAt>Date.now(),'A definitive mail failure can retry');
 assessmentReceiptOutcome="sent";
 await db.patch(paid._id,{receiptRetryAt:Date.now()-1});
 await actions.processPending.handler(actionCtx,{});
 await actions.sendReceipt.handler(actionCtx,{id:paid._id});
 global.fetch=originalFetch;
 assert.equal(receiptCount(),baselineReceiptCount+2,'A successful receipt clears the job and suppresses a replay');
 assert.equal(createCalls,baselineAttempts,'Receipt recovery cannot make another charge');
 retryRow=await db.get(paid._id);
 assert(retryRow.receiptNoticeAt);
 assert.equal(retryRow.receiptRetryAt,undefined);
 const interrupted=put('rental_security_charges',{
  state:'paid',bookingId:paid.bookingId,accountId:paid.accountId,
  receiptAttempts:4,receiptRetryAt:Date.now()-1,
 });
 const finalLease=await state.claimNotice.handler(ctx,{id:interrupted._id,receipt:true});
 await state.noticeResult.handler(ctx,{id:interrupted._id,receipt:true,receiptLease:finalLease-1,sent:true});
 assert.equal((await db.get(interrupted._id)).receiptNoticeAt,undefined,'An older worker cannot complete a newer receipt lease');
 await db.patch(interrupted._id,{receiptLeaseUntil:Date.now()-1,receiptRetryAt:Date.now()-1});
 assert.equal(await state.claimNotice.handler(ctx,{id:interrupted._id,receipt:true}),false,'An interrupted final attempt cannot start an unlimited retry loop');
 assert.equal((await db.get(interrupted._id)).receiptRetryAt,undefined);
 assert(tables.get('admin_notifications').some(row=>row.eventKey===`security-payment-receipt-review:${interrupted._id}`),'Staff receive one exact assessment alert when recovery stops');
 const receipt=emailCalls.filter(mail=>mail.subject.includes('assessment payment receipt')).at(-1);assert(receipt.html.includes('£20.00'));assert(receipt.html.includes(reason));assert.equal(receipt.attachments[0].filename,`DbCinema-assessment-${String(paid._id).slice(-8)}.pdf`);
 // A reconciliation worker may have read an open invoice just before the paid handler completes.
 const settledId=combinedRow._id,settledInvoice=retriedCombinedRow.excessInvoiceId,paidAt=Date.now();
 await db.patch(settledId,{excessInvoiceEmailSentAt:undefined,excessInvoiceEmailLeaseUntil:paidAt+120000});
 await state.markExcessInvoicePaid.handler(ctx,{id:settledId,invoiceId:settledInvoice,paidAt});
 const paidMessages=tables.get('messages').length;
 const paidRetryAt=(await db.get(settledId)).excessInvoiceNextAt;
 await state.recordExcessInvoice.handler(ctx,{id:settledId,status:'open',invoiceId:settledInvoice,hostedUrl:retriedCombinedRow.excessInvoiceHostedUrl,dueAt:retriedCombinedRow.excessInvoiceDueAt,retryAt:paidAt});
 await state.recordExcessInvoice.handler(ctx,{id:settledId,status:'uncertain',invoiceId:settledInvoice,retryAt:paidAt,error:'Older reconciliation failed'});
 await state.finishExcessInvoiceEmail.handler(ctx,{id:settledId,sent:true});
 assert.equal((await db.get(settledId)).excessInvoiceStatus,'paid','Stale reconciliation may never reopen a paid excess invoice');
 assert.equal((await db.get(settledId)).excessInvoiceNextAt,paidRetryAt,'Stale reconciliation cannot alter the separate receipt schedule');
 await state.markExcessInvoicePaid.handler(ctx,{id:settledId,invoiceId:settledInvoice,paidAt});
 assert.equal(tables.get('messages').length,paidMessages,'The stale read cannot produce a duplicate payment receipt');
 const invoiceId=noAllowanceRow.excessInvoiceId;
 const payableInvoice=invoices.get(invoiceId);
 invoices.set(invoiceId,{...payableInvoice,status:'paid',amount_paid:2000,amount_remaining:0,status_transitions:{...payableInvoice.status_transitions,paid_at:Math.floor(paidAt/1000)}});
 const payment={id:'inpay_claim_invoice',invoice:invoiceId,status:'paid',currency:'gbp',amount_paid:2000};
 claimInvoicePayments.set(invoiceId,[{...payment,payment:{type:'payment_record',payment_record:'pr_external'}}]);
 await actions.reconcileExcessInvoicePayment.handler(actionCtx,{invoiceId});
 assert.equal((await db.get(noAllowanceRow._id)).excessInvoiceStatus,'open','Marking an invoice paid externally cannot generate a Stripe payment receipt');
 claimInvoicePayments.set(invoiceId,[{...payment,livemode:false,status_transitions:{paid_at:Math.floor(paidAt/1000)},payment:{type:'payment_intent',payment_intent:'pi_claim_invoice'}}]);
 failClaimReceipt=true;
 await actions.reconcileExcessInvoicePayment.handler(actionCtx,{invoiceId});
 const paidInvoiceRow=await db.get(noAllowanceRow._id);
 assert.equal(paidInvoiceRow.excessInvoiceStatus,'paid','A matching Stripe payment settles its bound claim invoice even when email fails');
 assert.deepEqual(paidInvoiceRow.excessInvoicePayments,[{paymentId:'inpay_claim_invoice',paymentIntentId:'pi_claim_invoice',amountPence:2000,paidAt:Math.floor(paidAt/1000)*1000,livemode:false}]);
 assert(paidInvoiceRow.excessInvoiceNextAt>Date.now(),'Failed paid-invoice receipt email must remain scheduled');
 const messagesAfterInvoicePayment=tables.get('messages').length;
 failClaimReceipt=false;
 await db.patch(noAllowanceRow._id,{excessInvoiceNextAt:Date.now()-1});
 assert((await state.pendingExcessInvoices.handler(ctx,{})).includes(noAllowanceRow._id),'Paid invoices with a due receipt are included in scheduled recovery');
 await actions.createExcessInvoice.handler(actionCtx,{id:noAllowanceRow._id});
 const receiptRow=await db.get(noAllowanceRow._id);
 assert.equal(receiptRow.excessInvoiceNextAt,undefined);
 assert(receiptRow.excessInvoiceReceiptSentAt>0);
 const emailsAfterInvoicePayment=emailCalls.length;
 await actions.reconcileExcessInvoicePayment.handler(actionCtx,{invoiceId});
 await actions.reconcileExcessInvoicePayment.handler(actionCtx,{invoiceId:'in_unbound'});
 assert.equal(tables.get('messages').length,messagesAfterInvoicePayment);
 assert.equal(emailCalls.length,emailsAfterInvoicePayment);
 await db.patch(settledId,{excessInvoiceNextAt:paidAt});
 await state.finishExcessInvoiceReceipt.handler(ctx,{id:settledId,status:'review'});
 assert.equal((await db.get(settledId)).excessInvoiceNextAt,undefined,'An uncertain mail outcome stops retries');
 assert.match((await db.get(settledId)).excessInvoiceError,/check receipt email delivery/i);
 const pdfSource=fs.readFileSync('src/lib/invoice/InvoiceDocument.tsx','utf8');assert(pdfSource.includes('{assessment.reason}'));assert(pdfSource.includes('Proposed itemised claim · not yet collected'));assert(pdfSource.includes('Supporting evidence attached'));assert(pdfSource.includes('does not replace the original rental invoice'));
 assert.equal((await db.get(clean._id)).savedCardChargePaidPence,2000,'successful charge is recorded on the rental ledger');
 const authentication=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION),authEvidence=await makeEvidence(authentication,'auth001');bankMode='auth';const createsBeforeAuthentication=createCalls;
 const authResult=await actions.submitClaim.handler(actionCtx,{...args,bookingId:authentication._id,requestId:'v22-sca-claim-request-001',amount:10,itemKey:'fixture-item',evidenceIds:[authEvidence]});
 assert.equal(authResult.status,'requires_action');assert.equal((await db.get(authentication._id)).savedCardChargePaidPence??0,0);assert.equal((await db.get(authentication._id)).savedCardChargeReservedPence,1000);
 const authRow=await db.query('rental_security_charges').withIndex('by_booking',q=>q.eq('bookingId',authentication._id)).first();assert(tables.get('messages').some(message=>message.bookingId===authentication._id&&message.text.includes('bank requires an extra approval')));
 const authRetry=await actions.submitClaim.handler(actionCtx,{...args,bookingId:authentication._id,requestId:'v22-sca-claim-request-001',amount:10,itemKey:'fixture-item',evidenceIds:[authEvidence]});assert.equal(authRetry.status,'requires_action');assert.equal(createCalls,createsBeforeAuthentication+1,'SCA replay does not create a second payment intent');
 assert.equal((await actions.refresh.handler(actionCtx,{token:owner,id:authRow._id,admin:true})).clientSecret,undefined,'admin does not receive renter SCA secret');
 bankMode='decline';const declined=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION),declineEvidence=await makeEvidence(declined,'decline001');const createsBeforeDecline=createCalls;
 const declineResult=await actions.submitClaim.handler(actionCtx,{...args,bookingId:declined._id,requestId:'v22-decline-claim-request-1',amount:10,itemKey:'fixture-item',evidenceIds:[declineEvidence]});assert.equal(declineResult.status,'failed');
 assert.equal((await db.get(declined._id)).savedCardChargePaidPence??0,0);assert.equal((await db.get(declined._id)).savedCardChargeReservedPence,0);
 const declineReplay=await actions.submitClaim.handler(actionCtx,{...args,bookingId:declined._id,requestId:'v22-decline-claim-request-1',amount:10,itemKey:'fixture-item',evidenceIds:[declineEvidence]});assert.equal(declineReplay.status,'failed');assert.equal(createCalls,createsBeforeDecline+1,'a declined payment is not retried automatically');
 const issueFree=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);await db.patch(issueFree._id,{returnDecision:{damageKept:0,inspection:[{listingId:line.listingId,condition:'good',note:''}]},lateFeeAmount:0});
 await assert.rejects(actions.submitClaim.handler(actionCtx,{...args,bookingId:issueFree._id,requestId:'v22-clean-return-claim-01',amount:1}),/item-specific inspected issue/,'clean return cannot create a damage claim');
 const issueFreeEvidence=await makeEvidence(issueFree,'cleanlate001');
 await assert.rejects(actions.submitClaim.handler(actionCtx,{...args,bookingId:issueFree._id,requestId:'v22-clean-late-claim-001',kind:'late',claimBasis:undefined,itemKey:undefined,evidenceIds:[issueFreeEvidence],amount:1}),/remaining recorded assessment/,'clean return cannot create a late-fee claim');
 {
 const race=rental(immediate,legal.IMMEDIATE_CLAIM_LEGAL_VERSION);
 const target=put('rental_security_charges',{bookingId:race._id,accountId:account._id,kind:'damage',amountPence:1000,cardAmountPence:0,excessInvoicePence:1000,excessInvoiceStatus:'pending',state:'notice_sent',noticeAt:Date.now()-1000,consentSnapshot:race.agreementSnapshot,customerId:'cus_fixture',reason:'Synthetic damage'});
 const emailCount=emailCalls.length,itemCount=invoiceItemCreateCalls;
 afterInvoiceCreate=async()=>{
  for(let i=0;i<100;i++)put('rental_security_charges',{bookingId:race._id,accountId:account._id,kind:'damage',amountPence:1,state:'voided',...(i===99?{disputedAt:Date.now()}: {})});
  assert.equal(await state.claimExcessInvoice.handler(ctx,{id:target._id}),null);
 };
 const result=await actions.createExcessInvoice.handler(actionCtx,{id:target._id});afterInvoiceCreate=undefined;
 const row=await db.get(target._id);
 assert.deepEqual(result,{status:'attention'},'A newly oversized history stops a worker already creating a draft');
 assert.equal(row.excessInvoiceStatus,'attention');assert.equal(row.excessInvoiceNextAt,undefined);
 assert.equal(invoices.get(row.excessInvoiceId).status,'draft','The created draft stays unfinalized for reconciliation');
 assert.equal(invoiceItemCreateCalls,itemCount);assert.equal(emailCalls.length,emailCount,'The renter is not sent an invoice');
 }
 console.log('PASS saved-card claims: legacy v20-v35 terms remain versioned; v36 uses one capped card attempt plus a 7-day itemized Stripe invoice; invoice and payment retries are idempotent; zero allowance skips card collection; declines block excess invoicing; historical notices, SCA, refunds, and clean-return safeguards remain intact.');
})().catch(async error=>{
 console.error(error);process.exitCode=1;
});
