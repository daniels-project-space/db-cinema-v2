const assert=require('node:assert/strict');
const path=require('node:path');
const {build}=require('esbuild');
const {load,db,put,setMock}=require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN='isolated-return-review';process.env.STRIPE_SECRET_KEY='sk_test_fixture';process.env.INVOICE_SECRET='private-invoice-fixture';process.env.APP_URL='https://pdf.example.invalid';process.env.OWNER_RETURN_CLAIM_TOKEN='a'.repeat(64);process.env.INBOUND_REPLY_ADDRESS='support@resend-inbox.example.invalid';
let status='requires_capture',capturable=8100,received=0,holdAmount=8100,reads=0,pdfCalls=0,events=[],refundReads=0;const refundReceipts=new Map();let observedRefundStatus='failed';
class StripeFixture {
 paymentIntents={retrieve:async id=>{reads++;return {id,status,currency:'gbp',amount_capturable:capturable,amount_received:received,amount:holdAmount}},capture:async(id,args)=>{events.push(['capture',args.amount_to_capture]);received=args.amount_to_capture;capturable=0;status='succeeded';return {id,status}},cancel:async id=>{events.push(['cancel',id]);status='canceled';capturable=0;return {id,status}}};
 refunds={retrieve:async id=>{refundReads++;const found=refundReceipts.get(id);if(!found)throw Error('Unknown fixture refund');return {...found,status:observedRefundStatus}},list:({payment_intent})=>{const data=[...refundReceipts.values()].filter(r=>r.payment_intent===payment_intent).map(r=>({...r,status:observedRefundStatus}));const page=Promise.resolve({data,has_more:false});page[Symbol.asyncIterator]=async function*(){yield* data};return page},create:async args=>{events.push(['refund',args.amount]);const result={id:'re_fixture',payment_intent:args.payment_intent,amount:args.amount,currency:'gbp',status:'succeeded',metadata:args.metadata};refundReceipts.set(result.id,result);return result}};
}
setMock('stripe',{default:StripeFixture});setMock('./mailer',{sendBusinessMailTracked:async mail=>{events.push(['email',mail]);return {sent:true,ambiguous:false,resendEmailId:`resend-${mail.deliveryKey}`}}});setMock('./lib/mailer',{sendMail:async()=>{events.push(['email']);return true}});
const checkout=load('convex/checkout.ts'),bookings=load('convex/bookings.ts'),inspections=load('convex/returnInspections.ts'),securityState=load('convex/securityChargeState.ts'),admin=load('convex/adminAuth.ts'),emailInbox=load('convex/emailInbox.ts');
const {ASSESSMENT_SECURITY_POLICY_VERSION,CARD_HOLD_SECURITY_POLICY_VERSION,REFUNDABLE_DEPOSIT_POLICY_VERSION}=load('shared/rentalSecurity.ts');
const at=Date.now(),day=Date.UTC(new Date(at).getUTCFullYear(),new Date(at).getUTCMonth(),new Date(at).getUTCDate());
const account=put('accounts',{email:'client@example.invalid',emailVerifiedAt:Date.now(),name:'Client'});
const holdOnlyAccount=put('accounts',{email:'hold-only@example.invalid',emailVerifiedAt:Date.now(),name:'Hold Only'});
function addEvidence(booking,id){const messageId=`messages-${Math.random()}`;put('messages',{_id:messageId,accountId:booking.accountId,bookingId:booking._id,sender:'owner',text:'Attachment: damage.jpg',meta:{kind:'attachment',attachmentId:id},at});put('chat_attachment_attempts',{_id:id,accountId:booking.accountId,bookingId:booking._id,admin:true,requestKey:`evidence-${Math.random()}`,marker:'image/jpeg',createdAt:at,status:'published',storageId:`storage-${Math.random()}`,messageId,name:'damage.jpg',contentType:'image/jpeg',sha256:'a'.repeat(64),size:1024});return id;}
const b=put('bookings',{status:'active',accountId:account._id,guestEmail:'client@example.invalid',guestName:'Client',fulfilment:'pickup',lineItems:[{title:'Camera <script>',qty:1,start:day,end:day,lineTotal:100}],subtotal:100,total:140.5,depositAmount:40.5,depositHoldAmount:81,depositHoldStatus:'held',stripePaymentIntentId:'pi_private_rental',stripeDepositIntentId:'pi_private_hold'});
const evidenceId=addEvidence(b,'attachment-valid-review');
const ctx={db,scheduler:{runAfter:async()=>{}},runQuery:async(ref,args)=>{if(ref==='bookings.getForRefund')return bookings.getForRefund.handler({db},args);if(ref==='bookings.assertReturnRefundObservationAccess')return bookings.assertReturnRefundObservationAccess.handler({db},args);if(ref==='bookings.invoiceData')return bookings.invoiceData.handler({db},args);if(ref==='returnInspections.validate')return inspections.validate.handler({db},args);if(ref==='securityChargeState.evidenceOptions')return securityState.evidenceOptions.handler({db},args);throw Error('Unexpected query '+ref)},runMutation:async(ref,args)=>{if(ref==='adminAuth.assertAdminInternal')return admin.assertAdminInternal.handler({db},args);if(ref==='emailInbox.prepareRentalContextEmail')return emailInbox.prepareRentalContextEmail.handler(ctx,args);if(ref==='emailInbox.finishRentalContextEmail')return emailInbox.finishRentalContextEmail.handler(ctx,args);const name=ref.split('.')[1];assert(ref.startsWith('bookings.'),ref);return bookings[name].handler(ctx,args)}};
const args={token:process.env.ADMIN_TOKEN,ownerClaimToken:process.env.OWNER_RETURN_CLAIM_TOKEN,bookingId:b._id,actualReturnedAt:at,damageKept:25,damageNote:'Recorded casing damage and repair evidence <script>',claimItemKey:'legacy:0:0',claimEvidenceIds:[evidenceId],chargeLate:false,inspection:[{key:'legacy:0:0',condition:'issue',details:'Damaged casing with evidence <script>',openCase:true}]};
global.fetch=async(url,options)=>{pdfCalls++;assert.equal(options.method,'POST');assert.equal(options.headers['x-invoice-key'],'private-invoice-fixture');const body=JSON.parse(options.body);assert.equal(body.statement.customerEmail,b.guestEmail);assert.equal(body.draft,!b.returnStatement);return {ok:true,arrayBuffer:async()=>Buffer.from('%PDF-1.7\nfixture')}};
const review=(extra={})=>checkout.previewReturned.handler(ctx,{...args,...extra});

async function settlementReviewRenderer() {
 const cwd = path.resolve(__dirname, '..');
 const { outputFiles } = await build({
  stdin: {
   contents: `
     import { createElement } from 'react';
     import { renderToStaticMarkup } from 'react-dom/server';
     import { ReturnSettlementReview } from './src/components/admin/ReturnSettlementReview';
     export const render = data => renderToStaticMarkup(createElement(ReturnSettlementReview, {
       data, busy: false, enabled: true, onReview: () => { throw Error('Unexpected browser action'); },
     }));
   `,
   resolveDir: cwd,
  },
  bundle: true, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', write: false,
  loader: { '.module.css': 'empty' },
 });
 const module = { exports: {} };
 new Function('require', 'module', 'exports', outputFiles[0].text)(require, module, module.exports);
 return module.exports.render;
}

(async()=>{
 const renderInvitation=await settlementReviewRenderer();
 const previewDefault=await review();
 assert.equal(previewDefault.reviewInvitation,'subject_to_eligibility');
 assert.match(renderInvitation(previewDefault),/Requested once the return and payment checks pass/);
 const previewDisabled=await review({sendReviewRequest:false});
 assert.equal(previewDisabled.reviewInvitation,'disabled');
 assert.match(renderInvitation(previewDisabled),/Disabled for this return/);
 await db.patch(b._id,{remindedReview:true});
 const previewAlreadyRequested=await review();
 assert.equal(previewAlreadyRequested.reviewInvitation,'already_requested');
 assert.match(renderInvitation(previewAlreadyRequested),/No duplicate will be sent/);
 await db.patch(b._id,{remindedReview:undefined});
 await db.patch(b._id,{sameDayFee:10});
 const before=JSON.stringify(b);const result=await review();assert.equal(result.financial.depositRefund,40.5);assert.equal(result.financial.damageFromHold,25);assert.equal(result.financial.damageFromDeposit,0);assert.equal(result.financial.holdRelease,56);assert.equal(result.draft,true);assert.equal(result.statement.sameDayFee,10,'The draft must include the same-day fee from the issued rental invoice');assert(result.email.html.includes('same-day booking fee £10.00'),'The draft email must itemise the same-day fee');assert.equal(JSON.stringify(b),before);assert.deepEqual(events,[]);assert.equal((await db.query('rental_damage_cases').collect()).length,0);assert.equal(result.email.to,b.guestEmail);assert(result.email.html.includes('&lt;script&gt;'));assert(!result.email.html.includes('<script>'));assert(result.email.html.includes('case selected for review'));assert(!JSON.stringify(result).includes('private-invoice-fixture'));assert(!JSON.stringify(result).includes('pi_private_'));assert.equal(Buffer.from(result.pdf.base64,'base64').subarray(0,5).toString(),'%PDF-');
 const overHold=await review({damageKept:100});assert.equal(overHold.financial.damageFromHold,81);assert.equal(overHold.financial.damageFromDeposit,19);assert.equal(overHold.financial.depositRefund,21.5);
 capturable=2000;await assert.rejects(()=>review({damageKept:70}),/cannot cover/);assert.deepEqual(events,[]);
 const partial=await review({damageKept:25});assert.equal(partial.financial.damageFromHold,20);assert.equal(partial.financial.damageFromDeposit,5);assert.equal(partial.financial.depositRefund,35.5);
 status='canceled';capturable=0;const expired=await review();assert.equal(expired.financial.damageFromHold,0);assert.equal(expired.financial.depositRefund,15.5);assert.equal(expired.financial.holdRelease,0);
 assert.equal(expired.statement.holdStatus,'released');
 const securityPlan=load('shared/returnSettlement.ts').returnSecurityPlan;
 assert.equal(securityPlan({deposit:40.5,capturedSecurity:10,damage:25,holdAvailable:20,holdUncaptured:20}).depositRefund,5);
 assert.throws(()=>securityPlan({deposit:40.5,capturedSecurity:10,damage:31,holdAvailable:20,holdUncaptured:20}),/cannot cover/);
 // Keep the paid rental identity for invoice authorization while modelling a
 // booking with no separately recorded refundable-security payment source.
 await db.patch(b._id,{depositAmount:0,total:100});status='requires_capture';capturable=8100;
 const noCash=await review();assert.equal(noCash.financial.depositRefund,0);assert.equal(noCash.financial.damageFromHold,25);
 await db.patch(b._id,{depositAmount:40.5,total:140.5,stripePaymentIntentId:'pi_private_rental'});
 await db.patch(b._id,{returnDecision:{actualReturnedAt:at,damageKept:25,damageNote:args.damageNote,claimItemKey:args.claimItemKey,claimEvidenceIds:args.claimEvidenceIds,chargeLate:false,inspection:[{key:'legacy:0:0',title:'Camera <script>',condition:'issue',details:'Damaged casing with evidence <script>',openCase:true}]}});
 const legacy=await review({inspection:undefined});assert.equal(legacy.statement.inspection[0].condition,'issue');
 await assert.rejects(()=>review({damageKept:26}),/saved return decision/);
 await db.patch(b._id,{returnDecision:undefined});
 status='requires_capture';capturable=NaN;await assert.rejects(()=>review(),/invalid security balance/);capturable=8100;
 await assert.rejects(()=>review({inspection:[]}),/every individual item/);
 const readsBefore=reads;await assert.rejects(()=>review({token:'wrong'}),/unauthorized/);assert.equal(reads,readsBefore);
 await db.patch(b._id,{returnTime:'00:00',lineItems:[{...b.lineItems[0],dailyRate:25}]});const late=await review({damageKept:0,inspection:[{key:'legacy:0:0',condition:'good',details:'',openCase:false}],damageNote:undefined,chargeLate:true,lateClaimReason:'Manually approved late return claim with recorded evidence.'});assert(late.financial.lateAssessed>0);assert.equal(late.financial.holdRelease,0);assert.equal(late.financial.holdRetainedForLate,81);assert(late.email.html.includes('not yet collected'));await db.patch(b._id,{returnTime:undefined,lineItems:[{...b.lineItems[0],dailyRate:undefined}]});
 global.fetch=async()=>({ok:true,arrayBuffer:async()=>Buffer.from('<html>invalid</html>')});await assert.rejects(()=>review(),/valid PDF/);assert.deepEqual(events,[]);
 // Real execution shares the same available provider balance and refund arithmetic.
 capturable=2000;status='requires_capture';const settled=await checkout.markReturned.handler(ctx,args);assert.equal(settled.released,35.5);assert.equal(settled.kept,25);assert(events.some(e=>e[0]==='capture'&&e[1]===2000));assert(events.some(e=>e[0]==='refund'&&e[1]===3550));assert(events.findIndex(e=>e[0]==='email')<events.findIndex(e=>e[0]==='capture'));assert.equal((await db.query('rental_damage_cases').collect()).length,1);
 const returned=await inspections.context.handler({db},{token:process.env.ADMIN_TOKEN,bookingId:b._id});assert.equal(returned.returnStatement.securityRefunded,35.5);assert.equal(returned.returnStatement.damageFromHold,20);assert.equal(returned.returnStatement.sameDayFee,result.statement.sameDayFee,'Draft and issued return statements retain the same fee');
 global.fetch=async(_url,options)=>{const body=JSON.parse(options.body);assert.equal(body.draft,false);return {ok:true,arrayBuffer:async()=>Buffer.from('%PDF-1.7\nfixture')}};
 const eventsBefore=events.length;const refundReadsBeforeIssued=refundReads;const issued=await review({lateClaimReason:undefined});assert(refundReads>refundReadsBeforeIssued,'Issued review checks the current original refund receipt');assert.equal(issued.refundObservation?.cash?.state,'failed','A provider failure is shown as a current observation rather than silently treating saved success as current');assert.equal(issued.draft,false);assert.equal(issued.alreadySettled,true);assert.equal(issued.securityAlreadySettled,true);assert.equal(issued.financial.holdRelease,0);assert.equal(issued.financial.depositRefund,35.5);assert.deepEqual(issued.emailDelivery,{status:'pending',ambiguous:false});assert.equal(events.length,eventsBefore);assert.equal((await db.query('rental_damage_cases').collect()).length,1);
 const beforeObserved=refundReads,beforeObservationEvents=events.length;const directObserved=await checkout.observeIssuedReturnRefunds.handler(ctx,{token:args.token,bookingId:b._id});assert.equal(directObserved.cash.state,'failed','Recorded returns expose the same live read-only provider observation');assert(refundReads>beforeObserved);assert.equal(events.length,beforeObservationEvents,'An explicit observation never sends email or moves money');
 const missingStatement=put('bookings',{...b,_id:'booking-unissued-fixture',returnStatement:undefined});const beforeMissing=refundReads;await assert.rejects(checkout.observeIssuedReturnRefunds.handler(ctx,{token:args.token,bookingId:missingStatement._id}),/issued return statement/i);assert.equal(refundReads,beforeMissing,'An unissued return cannot trigger the provider observation');
 const deniedReads=refundReads;const deniedContext={...ctx,runQuery:async(ref,params)=>{if(ref==='bookings.assertReturnRefundObservationAccess')throw Error('unauthorized');return ctx.runQuery(ref,params)}};await assert.rejects(checkout.previewReturned.handler(deniedContext,{...args,lateClaimReason:undefined}),/unauthorized/);assert.equal(refundReads,deniedReads,'A denied finance read never contacts the refund provider');
 await assert.rejects(checkout.observeIssuedReturnRefunds.handler(deniedContext,{token:args.token,bookingId:b._id}),/unauthorized/);assert.equal(refundReads,deniedReads,'The recorded-return action cannot bypass the finance scope');
 let refundSnapshotReads=0;const raceContext={...ctx,runQuery:async(ref,params)=>{const value=await ctx.runQuery(ref,params);if(ref==='bookings.getForRefund'&&++refundSnapshotReads===2)return {...value,depositReturnReceipts:[...(value.depositReturnReceipts??[]),{paymentIntentId:'pi_changed',amountPence:1}]};return value}};
 const staleIssued=await checkout.previewReturned.handler(raceContext,{...args,lateClaimReason:undefined});assert.equal(refundSnapshotReads,2);assert.equal(staleIssued.refundObservation.stale,true,'A changed receipt during provider reads invalidates the observation');assert.equal(staleIssued.refundObservation.cash.state,'unavailable');assert.deepEqual(staleIssued.statement,issued.statement,'The issued statement stays unchanged');assert.equal(events.length,eventsBefore,'A stale preview does not execute finance or send email');
 refundSnapshotReads=0;const staleDirect=await checkout.observeIssuedReturnRefunds.handler(raceContext,{token:args.token,bookingId:b._id});assert.equal(staleDirect.stale,true,'The recorded-return action also invalidates a concurrent receipt change');assert.equal(staleDirect.cash.state,'unavailable');assert.equal(events.length,eventsBefore);
 await db.patch(b._id,{returnStatementEmailStatus:'delivery_unknown',returnStatementEmailAmbiguous:true});
 const uncertainEmail=await review({lateClaimReason:undefined});assert.deepEqual(uncertainEmail.emailDelivery,{status:'delivery_unknown',ambiguous:true},'The admin settlement panel receives the terminal, ambiguous email-delivery state before a manual resend');
 const holdOnly=put('bookings',{status:'active',accountId:holdOnlyAccount._id,guestEmail:'hold-only@example.invalid',guestName:'Hold Only',fulfilment:'pickup',lineItems:[{title:'Camera',qty:1,start:day,end:day,lineTotal:100}],subtotal:100,total:100,depositAmount:0,depositHoldAmount:81,securityPolicyVersion:CARD_HOLD_SECURITY_POLICY_VERSION,depositHoldStatus:'held',stripePaymentIntentId:'pi_hold_only_rental',stripeDepositIntentId:'pi_card_only_hold'});
 const holdOnlyEvidenceId=addEvidence(holdOnly,'attachment-valid-hold-only');
 const holdOnlyArgs={...args,bookingId:holdOnly._id,claimEvidenceIds:[holdOnlyEvidenceId]};status='requires_capture';capturable=8100;received=0;holdAmount=8100;global.fetch=async(_url,options)=>{const body=JSON.parse(options.body);assert.equal(body.statement.customerEmail,holdOnly.guestEmail);return {ok:true,arrayBuffer:async()=>Buffer.from('%PDF-1.7\nfixture')}};
 const holdOnlyReview=await checkout.previewReturned.handler(ctx,holdOnlyArgs);assert.equal(holdOnlyReview.financial.damageFromHold,25);assert.equal(holdOnlyReview.financial.depositRefund,0);assert.equal(holdOnlyReview.financial.holdRelease,56);
 const beforeCardOnlyEvents=events.length,beforeCardOnlyRefunds=events.filter(event=>event[0]==='refund').length;const holdOnlySettlement=await checkout.markReturned.handler(ctx,holdOnlyArgs);assert.equal(holdOnlySettlement.kept,25);assert.equal(holdOnlySettlement.released,0);assert(events.slice(beforeCardOnlyEvents).some(event=>event[0]==='capture'&&event[1]===2500),'A documented manual claim captures only its approved amount from the new card hold');assert.equal(events.filter(event=>event[0]==='refund').length,beforeCardOnlyRefunds,'A card-hold claim creates no refund');assert.equal(holdOnly.depositHoldStatus,'captured');assert.equal(holdOnly.depositHoldCapturedForDamage,25);

 const render = await settlementReviewRenderer();
 const immediateClaimPreview=render({draft:true,financial:{depositRefund:0,damageAssessed:250,lateAssessed:50,savedCardLimit:200,immediateClaim:true},statement:{securityPolicyVersion:'2026-11-immediate-claim-v3'},email:{to:'client@example.invalid',subject:'Return preview',html:''}});
 assert.match(immediateClaimPreview,/We use the remaining saved-card allowance first\. Any documented excess is invoiced separately, due 7 days after issue\. If a card attempt is needed but fails or is uncertain, excess invoicing pauses until reconciliation\./,'Current immediate-claim rentals must explain allowance-first collection, the excess invoice due date, and failure handling');
 assert.doesNotMatch(immediateClaimPreview,/separate payment agreement/,'Current rentals must not suggest excess requires a second agreement when the documented excess invoice is automatic');
 const previewEventsBefore = events.length;
 const providerReadsBefore = reads;
 for (const version of [ASSESSMENT_SECURITY_POLICY_VERSION, REFUNDABLE_DEPOSIT_POLICY_VERSION]) {
  const isAssessmentPolicy = version === ASSESSMENT_SECURITY_POLICY_VERSION;
  const booking = put('bookings', {
   status: 'active', guestEmail: 'cash-review@example.invalid', fulfilment: 'pickup',
   lineItems: [{ listingId: 'camera', title: 'Camera', qty: 1, start: day, end: day, lineTotal: 100 }],
   subtotal: 100, total: 150, depositAmount: 50, depositHoldAmount: 0,
   stripePaymentIntentId: `pi_${version}`, securityPolicyVersion: version, savedCardStatus: 'saved',
   savedCardLimit: isAssessmentPolicy ? 0 : 100, replacementValues: [{ listingId: 'camera', unitPence: 100000 }],
  });
  const auditContext = {
   ...ctx,
   runMutation: async (ref, args) => {
    assert.equal(ref, 'adminAuth.assertAdminInternal', 'Review must only pass the admin authorization mutation');
    return ctx.runMutation(ref, args);
   },
  };
  global.fetch = async (_url, options) => {
   const { statement, draft } = JSON.parse(options.body);
   assert.equal(draft, true);
   assert.equal(statement.damageAssessed, 75);
   assert.equal(statement.damageTotal, 20);
   return { ok: true, arrayBuffer: async () => Buffer.from('%PDF-1.7\nfixture') };
  };
  const preview = await checkout.previewReturned.handler(auditContext, {
   token: process.env.ADMIN_TOKEN, bookingId: booking._id, actualReturnedAt: at,
   damageKept: 75, depositKept: 20, damageNote: 'Documented repair costs from the rental inspection.',
   claimItemKey: 'legacy:0:0', chargeLate: false,
   inspection: [{ key: 'legacy:0:0', condition: 'issue', details: 'Camera casing damage documented during inspection.', openCase: false }],
  });
  assert.equal(preview.financial.damageAssessed, 75);
  assert.equal(preview.financial.depositRefund, 30);
  const screen = render(preview);
  assert.match(screen, /<dt>Damage\/loss assessed<\/dt><dd>£75\.00<\/dd>/, `${version} must show the documented assessment on screen`);
  assert.match(screen, /<dt>Expected cash deposit refund<\/dt><dd>£30\.00<\/dd>/);
  assert.doesNotMatch(screen, /Damage from card hold/);
  if (isAssessmentPolicy) {
   assert.equal(preview.financial.savedCardLimit, undefined);
   assert.match(screen, /<dt>Deposit retained for this assessment<\/dt><dd>£20\.00<\/dd>/);
   assert.match(screen, /<dt>Remaining damage\/loss assessment<\/dt><dd>£55\.00<\/dd>/);
   assert.match(screen, /itemised notice and separate approval/);
   assert.doesNotMatch(screen, /Combined saved-card collection limit/);
  } else {
   assert.match(screen, /<dt>Combined saved-card collection limit<\/dt><dd>£100\.00<\/dd>/);
  }
  assert.equal(booking.returnDecision, undefined);
 }
 assert.match(render(holdOnlyReview), /<dt>Damage from card hold<\/dt><dd>£25\.00<\/dd>/, 'A real hold keeps the original hold breakdown');
 assert.equal(events.length, previewEventsBefore, 'Rendering both cash deposit reviews sends no email or provider write');
 assert.equal(reads, providerReadsBefore, 'Cash deposit review does not read a non-existent card hold');
 const capturedHold=put('bookings',{status:'active',accountId:holdOnlyAccount._id,guestEmail:'captured-hold@example.invalid',guestName:'Captured Hold',fulfilment:'pickup',lineItems:[{title:'Camera',qty:1,start:day,end:day,lineTotal:100}],subtotal:100,total:100,depositAmount:0,depositHoldAmount:81,securityPolicyVersion:CARD_HOLD_SECURITY_POLICY_VERSION,depositHoldStatus:'captured',stripePaymentIntentId:'pi_captured_hold_rental',stripeDepositIntentId:'pi_captured_hold'});
 const capturedHoldEvidence=addEvidence(capturedHold,'captured-hold-evidence');status='succeeded';capturable=0;received=8100;holdAmount=8100;
 global.fetch=async(_url,options)=>{const body=JSON.parse(options.body);assert.equal(body.draft,true);assert.equal(body.statement.customerEmail,capturedHold.guestEmail);return {ok:true,arrayBuffer:async()=>Buffer.from('%PDF-1.7\nfixture')}};
 const capturedHoldPreview=await checkout.previewReturned.handler(ctx,{...args,bookingId:capturedHold._id,claimEvidenceIds:[capturedHoldEvidence]});
 assert.equal(capturedHoldPreview.financial.holdRefund,56,'The preview must calculate the captured amount returned after a £25 claim');
 assert.equal(capturedHoldPreview.financial.holdRefundState,'processing');
 assert.match(render(capturedHoldPreview),/<dt>Captured hold refund to request on confirmation<\/dt><dd>£56\.00<\/dd>/,'The admin must see the actual captured-hold refund before confirming the return');
 assert.equal(events.length,previewEventsBefore,'A captured-hold refund preview must not issue a provider refund or email');
 console.log('PASS rendered settlement preview: £75 assessment, £20 retained, £30 cash refund and £55 remaining under the assessment policy, with legacy deposit limit and card-hold breakdown preserved. Rendering made no finance or email writes.');
 console.log('PASS actual return review and execution: issuer balances, hold/deposit split, midnight late retention, source ownership, frozen inspection, escaped shared email, private PDF, zero preview finance/email/case writes and matching final partial-hold settlement.');
})().catch(e=>{console.error(e);process.exitCode=1});
