/** Actual handlers: server payment boundary, provider feature states, scoped reads and equipment cap. */
const assert = require('node:assert/strict');
const {load,db,put,setMock,tables}=require('./lib/rentalTestHarness.cjs');
const {peakRentalValue,RENTAL_VALUE_CAP_PENCE}=load('shared/rentalExposure.ts');
const {verificationChecks,securityReady,verificationCanStart,verificationExpired,bookingVerificationExpired,verificationSessionCanOpen,verificationDeadlineAt,diditApprovalWithinVerificationWindow,verificationPickupIssue,verificationWindowClosed}=load('shared/verificationProgress.ts');
const {renterVerificationNote}=load('shared/verificationProgress.ts');
const security=load('shared/rentalSecurity.ts');
const legalTerms=load('src/lib/legal.ts');
const activeSecurityPolicy=security.currentRentalSecurityPolicy(process.env);
const activeAgreementDocs=legalTerms.agreementsForSecurityPolicy(activeSecurityPolicy,process.env.CANCELLATION_PROTECTION_POLICY_ENABLED==='true')
 .map(({kind,version})=>({kind,version}));
assert.equal(renterVerificationNote('Didit requested a team review: address 42 Example Road did not match'), 'Didit has referred your verification to the team for review.');
assert.equal(renterVerificationNote('Didit requested a team review (internal fraud risk).'), 'Didit has referred your verification to the team for review.');
assert.equal(renterVerificationNote('Didit requested a team review of the proof of address.'), 'Didit requested a team review of the proof of address.');
for (const note of ['Didit requested a team review (internal fraud risk).','Didit requested a team review of the proof of address.']) {
 for (const status of ['required','processing','requires_input','rejected','verified','not_required','cancelled'])
  assert.equal(renterVerificationNote(note,status),null,`Historical review is hidden for ${status}`);
 assert.ok(renterVerificationNote(note,'manual_review'),'Current manual review is shown');
 assert.equal(renterVerificationNote(note,'manual_review',true),null,'A pending provider update hides an older review');
 assert.equal(renterVerificationNote(note,undefined,true),null,'A pending provider update hides a legacy review');
}
assert.equal(renterVerificationNote('Please resubmit your proof of address.'), 'Please resubmit your proof of address.');
const providerNotes=load('shared/diditFailureReason.ts');
for (const status of ['verified','rejected','processing','manual_review','required','not_required','cancelled'])
 assert.equal(renterVerificationNote(providerNotes.DIDIT_GENERIC_RESUBMISSION_NOTE,status),null,`Old generic resubmission prompt is hidden for ${status}`);
assert.equal(renterVerificationNote(providerNotes.DIDIT_GENERIC_RESUBMISSION_NOTE,'requires_input'),providerNotes.DIDIT_GENERIC_RESUBMISSION_NOTE);
assert.equal(renterVerificationNote(providerNotes.DIDIT_GENERIC_RESUBMISSION_NOTE,undefined),providerNotes.DIDIT_GENERIC_RESUBMISSION_NOTE,'Legacy missing status retains guidance');
for (const [note,status] of [
 [providerNotes.DIDIT_DOCUMENT_EXPIRED,'requires_input'],
 [providerNotes.DIDIT_UNREADABLE_ID,'rejected'],
 [providerNotes.diditSessionRestartNote('Expired'),'requires_input'],
 [providerNotes.diditAddressMismatchNotes.requires_input,'requires_input'],
 [providerNotes.DIDIT_GENERIC_RESUBMISSION_NOTE,'requires_input'],
 ['Please resubmit your proof of address.','requires_input'],
]) {
 assert.ok(renterVerificationNote(note,status), 'Current provider guidance remains visible');
 assert.equal(renterVerificationNote(note,status,true),null,'A pending provider update hides older guidance');
}
assert.equal(renterVerificationNote('Your account details changed. Complete a new identity and address check before handover.','requires_input',true),'Your account details changed. Complete a new identity and address check before handover.','Independent account guidance is retained');
const freshCheckNotes=[
 'Your previous verification changed. Please complete a new check before handover.',
 'Your account details changed. Complete a new identity and address check before handover.',
 'Your verification expired. Complete a new check before handover.',
];
const otherRentalNote='The other rental’s verification was not approved. You can complete verification separately for this rental.';
for(const note of freshCheckNotes){
 for(const status of ['verified','processing','manual_review','rejected','not_required']) assert.equal(renterVerificationNote(note,status),null,`Old fresh-check prompt hidden for ${status}`);
 for(const status of ['required','requires_input',undefined]) assert.equal(renterVerificationNote(note,status),note,`Fresh-check prompt shown for ${status}`);
}
assert.equal(renterVerificationNote(otherRentalNote,'verified'),null,'A verified rental hides the other rental failure');
assert.equal(renterVerificationNote(otherRentalNote,'processing'),otherRentalNote,'Dependent status is preserved when the other rental fails');
const historicalReuseNote='Your recent approved identity and address verification was reused for this rental.';
for(const status of ['requires_input','rejected','required','processing','manual_review',undefined])
 assert.equal(renterVerificationNote(historicalReuseNote,status),null,`An old reuse note must not imply approval while status is ${status}`);
assert.equal(renterVerificationNote(historicalReuseNote,'verified'),historicalReuseNote,'Current verified reuse retains its explanatory note');
assert.equal(renterVerificationNote(historicalReuseNote,'verified',true),null,'A newer pending provider result cannot display an older reuse approval');
assert.equal(renterVerificationNote('Provider diagnostic: suspected fraud; ID AB123456; DOB 01/01/1990','requires_input'),null,'unknown provider diagnostics never reach renters');
assert.equal(renterVerificationNote('A new check is required before handover: internal fraud signal 42 Example Road','requires_input'),'A new check is required before handover. Open verification to continue.','admin reasons are not copied into renter responses');
const {verificationJourney}=load('shared/verificationJourney.ts');
const {rentalStageLabel}=load('shared/rentalReadiness.ts');
const {rentalProgress}=load('shared/rentalProgress.ts');
const journeyNow=Date.UTC(2026,9,8);
const verificationDay=86400000;
const scheduledVerification={lineItems:[{start:Date.UTC(2026,11,1),pickupTime:'10:00'}],pickupTime:'10:00'};
const scheduledDeadline=verificationDeadlineAt(scheduledVerification);
assert.equal(verificationDeadlineAt({...scheduledVerification,pickupTime:'25:00'}),scheduledDeadline,'an explicit valid item pickup overrides the unused booking-wide clock');
assert.equal(verificationDeadlineAt({lineItems:[{start:Date.UTC(2026,11,1)}]}),null,'a missing pickup clock never invents a default cutoff');
assert.equal(verificationDeadlineAt({lineItems:[{start:Date.UTC(2026,11,1),pickupTime:'25:00'}]}),null,'an invalid pickup clock has no usable cutoff');
assert.equal(verificationDeadlineAt({lineItems:[{start:NaN,pickupTime:'10:00'}]}),null,'an invalid rental date has no usable cutoff');
assert.equal(verificationDeadlineAt({lineItems:[],pickupTime:'10:00'}),null,'an empty rental schedule has no usable cutoff');
assert.equal(diditApprovalWithinVerificationWindow(scheduledVerification,scheduledDeadline-1,scheduledDeadline-1),true,'the trusted provider decision immediately before the cutoff passes');
assert.equal(diditApprovalWithinVerificationWindow(scheduledVerification,scheduledDeadline,scheduledDeadline+1),false,'a provider decision at the exact cutoff is late');
assert.equal(diditApprovalWithinVerificationWindow(scheduledVerification,scheduledDeadline-1,scheduledDeadline-2),false,'a future-dated provider decision is never trusted');
assert.equal(diditApprovalWithinVerificationWindow({lineItems:[{start:Date.UTC(2026,11,1)}],verificationLateOverrideAt:Date.now()},Date.now()),false,'an override cannot compensate for a missing or invalid schedule');
const overriddenVerification={...scheduledVerification,verificationLateOverrideAt:scheduledDeadline};
assert.equal(diditApprovalWithinVerificationWindow(overriddenVerification,scheduledDeadline+1,scheduledDeadline+1),true,'a permitted late verification accepts an actual late approval');
assert.equal(diditApprovalWithinVerificationWindow({...scheduledVerification,verificationLateOverrideAt:scheduledDeadline+1000},scheduledDeadline+1,scheduledDeadline+1),false,'a future-dated override does not authorize a late approval');
assert.equal(verificationWindowClosed({...scheduledVerification,verificationLateOverrideAt:scheduledDeadline+1000},scheduledDeadline+1),true,'a future-dated override cannot reopen a closed verification window');
for(const missingOrFuture of [undefined,null,0,NaN,scheduledDeadline+2])assert.equal(diditApprovalWithinVerificationWindow(overriddenVerification,missingOrFuture,scheduledDeadline+1),false,'a late override never substitutes for a valid provider approval time');
assert.equal(verificationExpired({idVerifiedAt:journeyNow-89*verificationDay,documentExpiresAt:journeyNow-1},journeyNow),false,'an ID expiry date does not shorten the 90-day approved verification window');
assert.equal(verificationExpired({idVerifiedAt:journeyNow-89*verificationDay,verificationExpiresAt:journeyNow-1},journeyNow),false,'legacy stored ID-capped expiry is normalized to the successful approval date');
assert.equal(verificationExpired({idVerifiedAt:journeyNow-90*verificationDay,documentExpiresAt:journeyNow+verificationDay},journeyNow),true,'a complete approval expires at 90 days');
assert.equal(verificationSessionCanOpen({status:'confirmed',depositHoldAmount:0,idVerifyStatus:'verified',verificationProvider:'didit',idVerificationSource:'didit',verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},idVerifiedAt:journeyNow-89*verificationDay,documentExpiresAt:journeyNow-1,...scheduledVerification},journeyNow),false,'a still-valid approval does not require reverification just because the ID expiry passed');
assert.equal(verificationSessionCanOpen({status:'pending_verification',checkoutPaidAt:journeyNow,depositHoldAmount:0,idVerifyStatus:'verified',idVerifiedAt:journeyNow-91*verificationDay,...scheduledVerification},journeyNow),true,'a paid rental pending approval can reopen verification after its 90-day pass expires');
assert.equal(verificationCanStart({status:'pending_verification',checkoutPaidAt:journeyNow,depositHoldAmount:0,...scheduledVerification},journeyNow),true,'a paid rental with a valid future pickup schedule can start verification');
for(const checkoutPaidAt of [undefined,0,journeyNow+1])assert.equal(verificationCanStart({status:'pending_verification',checkoutPaidAt,depositHoldAmount:0,...scheduledVerification},journeyNow),false,'missing or future payment evidence cannot start verification');
assert.equal(verificationCanStart({status:'pending_verification',depositHoldAmount:0,lineItems:[{start:Date.UTC(2026,10,1)}]},journeyNow),false,'a missing pickup schedule fails closed before verification starts');
const approvedExpiredBooking={status:'confirmed',idVerifyStatus:'verified',verificationProvider:'didit',idVerificationSource:'didit',idVerifiedAt:journeyNow-91*verificationDay,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},...scheduledVerification};
const expiredAfterPickup={...approvedExpiredBooking,status:'pending_verification',lineItems:[{start:Date.UTC(2026,9,1),pickupTime:'10:00'}]};
assert.equal(verificationPickupIssue(expiredAfterPickup,journeyNow),'expires','a pending rental cannot present an expired approval as current just because pickup was before expiry');
assert.equal(verificationPickupIssue({...expiredAfterPickup,status:'active'},journeyNow),null,'an active rental is not told to reverify after pickup');
assert.equal(verificationExpired(approvedExpiredBooking,journeyNow),true,'the source approval still expires for future account reuse');
assert.equal(bookingVerificationExpired(approvedExpiredBooking,journeyNow),false,'an already approved rental keeps its booking-bound approval after the account reuse window ends');
assert.equal(bookingVerificationExpired({...approvedExpiredBooking,status:'active'},journeyNow),false,'an active rental is not retroactively expired');
assert.equal(bookingVerificationExpired({...approvedExpiredBooking,status:'pending_verification'},journeyNow),true,'an unconfirmed rental cannot use the expired account pass');
assert.equal(verificationSessionCanOpen(approvedExpiredBooking,journeyNow),false,'an approved confirmed rental cannot be reopened for verification after the account reuse window ends');
for(const [state,detail] of [['required','Awaiting checks'],['processing','Verification in progress'],['manual_review','Review needed'],['requires_input','Action needed'],['rejected','Needs attention']]) {
 const result=verificationJourney({status:'confirmed',idVerifyStatus:state},journeyNow);
 assert.equal(result.steps.find(step=>step.label==='Review').detail,detail);
 if(state==='processing')assert.equal(result.steps.find(step=>step.label==='Documents').detail,'Verification in progress');
 assert.equal(result.ready,false);
}
const journeyBooking={status:'confirmed',paidConfirmedAt:journeyNow-1000,idVerifyStatus:'verified',verificationProvider:'didit',idVerificationSource:'didit',idVerifiedAt:journeyNow-20*verificationDay,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},verificationArchiveReady:true,verificationExpiresAt:journeyNow+3600000,depositHoldAmount:100,depositHoldStatus:'scheduled',requiresDroneLicence:false};
const clockedJourney={...journeyBooking,idVerifiedAt:journeyNow-89*verificationDay,depositHoldAmount:0,lineItems:[{start:Date.UTC(2026,9,1),pickupTime:'10:00'}]};
assert.equal(verificationJourney(clockedJourney,journeyNow).ready,true,'the journey evaluates pickup validity against the same supplied clock as its other checks');
assert.equal(verificationJourney(clockedJourney,journeyNow+verificationDay).ready,false,'the journey expires the approval exactly at its 90-day boundary');
const undatedApproval={...journeyBooking,idVerifiedAt:undefined,verificationExpiresAt:journeyNow+verificationDay,...scheduledVerification,depositHoldAmount:0};
assert.equal(verificationSessionCanOpen(undatedApproval,journeyNow),false,'a complete undated provider approval must be reconciled rather than replaced by a new session');
assert.equal(verificationJourney(undatedApproval,journeyNow).ready,false,'an undated provider approval cannot authorize handover');
const {verificationValidUntil,verificationCoversPickups}=load('shared/verificationPickupValidity.ts');
const {renterRentalActionReady}=load('shared/renterRentalActionGate.ts');
const currentTime=Date.now(), nextDay=Math.floor(currentTime/verificationDay)*verificationDay+verificationDay;
const undatedLegacy={...journeyBooking,status:'confirmed',paidConfirmedAt:currentTime-1000,idVerifiedAt:undefined,diditConfirmedUndatedApproval:true,verificationExpiresAt:currentTime+10*verificationDay,lineItems:[{start:nextDay,pickupTime:'10:00'}],depositHoldAmount:0};
assert.equal(verificationValidUntil(undatedLegacy),null,'an expiry without a provider approval time cannot establish the 90-day period');
assert.equal(verificationCoversPickups(undatedLegacy),false,'a legacy expiry alone cannot establish valid coverage at pickup');
assert.equal(renterRentalActionReady(undatedLegacy),false,'an undated approval cannot expose handover details or rental changes using a stale stored expiry');
for (const invalid of [{idVerifiedAt:journeyNow+1000},{idVerificationSource:null},{verificationChecks:null}]) {
 const broken={...journeyBooking,...invalid,...scheduledVerification,depositHoldAmount:0};
 assert.equal(verificationSessionCanOpen(broken,journeyNow),true,'invalid approval evidence can be repaired before the deadline');
 assert.equal(verificationSessionCanOpen(broken,scheduledDeadline),false,'invalid evidence cannot bypass the late verification cutoff');
}
for (const verificationChecks of [undefined, null, {identity:'approved',selfie:'approved'}]) {
 const incomplete={...journeyBooking,verificationChecks,depositHoldAmount:0};
 assert.equal(verificationJourney(incomplete,journeyNow).ready,false,'a verified flag without all Didit checks cannot show ready');
 assert.equal(rentalStageLabel(incomplete),'Awaiting verification','a verified flag without all Didit checks cannot show approved');
 assert.notEqual(rentalStageLabel({...incomplete,status:'pending_verification'}),'Verification passed · confirmation pending','an incomplete check cannot show confirmation pending');
 for(const status of ['pending_verification','confirmed']){const pending={...incomplete,status,idVerifyStatus:'verified',diditProviderPendingRevision:1};assert.equal(rentalStageLabel(pending),'Verification being checked');assert.doesNotMatch(rentalProgress(pending).caption,/approved|passed/i,'pending provider result must not display a stale pass');}
}
for(const state of ['requires_input','rejected'])assert.equal(verificationJourney({...journeyBooking,idVerifyStatus:state},journeyNow).documents,false,'Stale per-check passes cannot hide a replacement or rejection');
assert.equal(verificationJourney(journeyBooking,journeyNow).ready,false,'approved documents do not bypass scheduled card security');
assert.equal(verificationJourney({...journeyBooking,depositHoldStatus:'held',depositHoldExpiresAt:journeyNow+3600000},journeyNow).ready,true);
assert.equal(verificationJourney({...journeyBooking,depositHoldStatus:'held',depositHoldExpiresAt:journeyNow-1},journeyNow).ready,false,'expired card holds never count as ready');
assert.equal(verificationJourney({...journeyBooking,depositHoldAmount:0,verificationArchiveReady:undefined},journeyNow).ready,true,'a Didit-approved confirmed rental does not wait for archive availability');
const archivePending=verificationJourney({...journeyBooking,verificationArchiveReady:false},journeyNow);
assert.equal(archivePending.reviewed,true,'archive status does not revoke this rental’s Didit approval');
assert.equal(archivePending.steps.find(step=>step.label==='Review').detail,'Approved');
assert.equal(verificationJourney({...journeyBooking,depositHoldAmount:0,requiresDroneLicence:true,droneLicenceStatus:'review'},journeyNow).ready,false);
assert.equal(verificationJourney({...journeyBooking,depositHoldAmount:0,verificationExpiresAt:journeyNow},journeyNow).ready,true,'an old stored expiry does not hide a complete pass inside its original 90-day window');
assert.equal(verificationJourney({...journeyBooking,depositHoldAmount:0,idVerifiedAt:journeyNow-91*verificationDay,verificationExpiresAt:journeyNow+verificationDay},journeyNow).ready,true,'an approved rental stays ready after the account reuse period, despite a later stored expiry');
assert.equal(verificationJourney({...journeyBooking,status:'pending_verification',depositHoldAmount:0,idVerifiedAt:journeyNow-91*verificationDay,verificationExpiresAt:journeyNow+verificationDay},journeyNow).ready,false,'a pending rental cannot become ready from an expired pass');
assert.equal(rentalStageLabel({...journeyBooking,depositHoldAmount:0,verificationExpiresAt:journeyNow-1}),'Verification approved','rental-manager labels normalize a legacy short expiry');
assert.equal(rentalStageLabel({...journeyBooking,depositHoldAmount:0,idVerifiedAt:journeyNow-91*verificationDay,verificationExpiresAt:journeyNow+verificationDay}),'Verification approved','the rental manager keeps an already approved rental valid after account reuse expiry');
assert.equal(rentalStageLabel({...journeyBooking,status:'pending_verification',depositHoldAmount:0,idVerifiedAt:journeyNow-91*verificationDay,verificationExpiresAt:journeyNow+verificationDay}),'Verification expired','the rental manager does not treat a stale pass as current on a pending rental');
assert.equal(verificationJourney({...journeyBooking,depositHoldAmount:0,cancellationPending:true},journeyNow).current,-1,'cancellation preparation closes the upload journey');
assert.equal(verificationJourney({...journeyBooking,depositHoldAmount:0},journeyNow).steps.some(step=>step.label==='Drone licence'),false,'non-drone rentals never display drone progress');
assert.equal(verificationJourney({...journeyBooking,idVerifiedAt:undefined,verificationExpiresAt:undefined,depositHoldAmount:0},journeyNow).ready,false,'unknown verification approval lifetime cannot authorize pickup');
const activeJourneyBooking={...journeyBooking,status:'active',depositHoldAmount:0};
for (const laterPickupStatus of [null,'ready']) {
 assert.equal(verificationJourney({...activeJourneyBooking,laterPickupStatus},journeyNow).ready,true,'a completed or covered later handover keeps existing readiness');
}
for (const laterPickupStatus of ['needs_verification','unknown']) {
 const laterJourney=verificationJourney({...activeJourneyBooking,laterPickupStatus},journeyNow);
 assert.equal(laterJourney.ready,false,'an active booking with outstanding later handover evidence must not display as ready');
 assert.equal(laterJourney.reviewed,true,'the original approval is preserved');
 assert.equal(laterJourney.documents,true,'the original document checks are preserved');
 assert.equal(laterJourney.steps.at(-1).done,false);
}
const {assertRenterExposure,renterExposure,attachRenterPerson}=load('convex/lib/rentalExposure.ts');
const day=Date.UTC(2030,0,1),D=86400000;
assert.equal(RENTAL_VALUE_CAP_PENCE,1200000);
assert.equal(peakRentalValue([{start:day,end:day,valuePence:1000000},{start:day+D,end:day+D,valuePence:1000000}]),1000000,'adjacent rental days do not overlap');
assert.equal(peakRentalValue([{start:day,end:day+D,valuePence:800000},{start:day+D,end:day+2*D,valuePence:400000}]),1200000,'inclusive same-day overlap counts');
assert.throws(()=>peakRentalValue([{start:day,end:day,valuePence:NaN}]),/replacement value/);
assert.equal(securityReady({status:'pending_payment'}),false);
for(const s of ['awaiting_payment','requires_action','failed','released',null])assert.equal(securityReady({status:'confirmed',depositHoldAmount:250,depositHoldStatus:s}),false);
assert.equal(securityReady({status:'confirmed',depositHoldAmount:0}),true);
assert.equal(securityReady({status:'confirmed',depositHoldAmount:250,depositHoldStatus:'held'}),true);
const pickupPaid={status:'confirmed',depositHoldAmount:100,depositHoldStatus:'scheduled',securityHoldPolicyVersion:'2026-10-pickup-hold-v1'};
const {verificationLinkLabel}=load('shared/verificationJourney.ts');
assert.equal(verificationJourney({status:'confirmed',fulfilment:'delivery'}).steps.at(-1).label,'Ready for delivery');
assert.equal(verificationJourney({status:'confirmed',fulfilment:'pickup'}).steps.at(-1).label,'Ready for pickup');
assert.equal(verificationJourney({status:'confirmed'}).steps.at(-1).label,'Ready for pickup');
for(const state of [undefined,'required'])assert.equal(verificationLinkLabel({status:'confirmed',idVerifyStatus:state},false),'Open verification and uploads');
for(const [state,label] of [['processing','View verification progress'],['manual_review','Verification needs review · view progress'],['requires_input','Continue verification · view progress'],['rejected','Verification needs attention · view progress'],['verified','View verification progress']])assert.equal(verificationLinkLabel({status:'confirmed',idVerifyStatus:state},false),label);
assert.equal(verificationLinkLabel({status:'confirmed',idVerifyStatus:'verified'},true),'View approved verification');
assert.equal(verificationLinkLabel({status:'pending_verification',checkoutPaidAt:1,idVerifyStatus:'required',stockReviewPending:true},false,2),'Equipment reservation under review · view status');
assert.equal(verificationLinkLabel({status:'pending_verification',idVerifyStatus:'required',stockReviewPending:true},false,2),'Payment needs checking · view status');
assert.equal(rentalStageLabel({status:'pending_verification',checkoutPaidAt:1,idVerifyStatus:'required',stockReviewPending:true}),'Equipment reservation under review');
assert.equal(rentalStageLabel({status:'pending_payment',checkoutPaidAt:1,stockReviewPending:true}),'Equipment reservation under review','Legacy paid pending-payment rentals also display the existing stock review');
assert.equal(rentalStageLabel({status:'pending_payment',stockReviewPending:true}),'Awaiting payment','A stale stock marker cannot claim payment');
assert.equal(verificationLinkLabel({status:'pending_verification',checkoutPaidAt:1,idVerifyStatus:'verified',idVerifiedAt:1,requiresDroneLicence:true,droneLicenceStatus:'required'},false,90*86400000+2),'Verification expired · view next steps');
assert.equal(verificationLinkLabel({status:'confirmed',idVerifyStatus:'verified',idVerifiedAt:1},true,90*86400000+2),'View approved verification','An already-confirmed rental retains its accepted verification');
assert.equal(verificationLinkLabel({status:'confirmed',idVerifyStatus:'not_required'},false),'View verification progress');
for(const [state,label] of [['review','Drone licence review · view progress'],['requires_input','Replace drone licence · view progress'],['required','Upload drone licence · view progress']])assert.equal(verificationLinkLabel({status:'confirmed',idVerifyStatus:'verified',requiresDroneLicence:true,droneLicenceStatus:state},true),label);
assert.equal(verificationCanStart({...pickupPaid,...scheduledVerification},journeyNow),true,'paid new-policy rental must allow document onboarding before pickup when its schedule is valid');
assert.equal(securityReady(pickupPaid),false,'document onboarding must never approve security handover');
assert.equal(verificationCanStart({...pickupPaid,...scheduledVerification,status:'pending_payment'}),false);
assert.equal(verificationCanStart({...pickupPaid,...scheduledVerification,cancellationDecision:{kind:'full_refund'}}),false);
assert.equal(verificationCanStart({...pickupPaid,...scheduledVerification,securityHoldPolicyVersion:'older-policy'}),false);

const checks=verificationChecks({id_verifications:[{status:'Approved'}],liveness_checks:[{status:'Approved'}],face_matches:[{status:'In Progress'}],poa_verifications:[{status:'Resubmitted'}]});
const {resubmissionChecksChanged}=load('convex/lib/verificationReuse.ts');
assert.equal(resubmissionChecksChanged({identity:'processing',selfie:'approved',address:'approved'},{identity:'requires_input',selfie:'approved',address:'approved'}),true,'clearing the last document-specific request must replace stale renter guidance');
assert.equal(resubmissionChecksChanged({identity:'processing',selfie:'approved',address:'approved'},{identity:'processing',selfie:'approved',address:'approved'}),false,'unchanged provider checks do not repeat a message');
assert.deepEqual(checks,{identity:'approved',selfie:'processing',address:'requires_input'});
assert.deepEqual(verificationChecks({}),{identity:'waiting',selfie:'waiting',address:'waiting'});
for (const field of ['id_verifications','liveness_checks','face_matches','poa_verifications']) {
 const evidence={id_verifications:[{status:'Approved'}],liveness_checks:[{status:'Approved'}],face_matches:[{status:'Approved'}],poa_verifications:[{status:'Approved'}]};
 evidence[field]=[{status:'Skipped'}];
 const mapped=verificationChecks(evidence);
 assert.notEqual(mapped[field==='id_verifications'?'identity':field==='poa_verifications'?'address':'selfie'],'approved',`${field}: a skipped required check cannot approve verification`);
}
assert.equal(verificationChecks({id_verifications:[{status:'Kyc Expired'},{status:'Declined'}]}).identity,'rejected','a declined ID check must not be hidden by another expired check');
assert.equal(verificationChecks({liveness_checks:[{status:'Kyc Expired'}],face_matches:[{status:'Declined'}]}).selfie,'rejected','a declined face match must not be hidden by an expired liveness check');
const account=put('accounts',{email:'progress@qa.invalid',emailVerifiedAt:1}),foreign=put('accounts',{email:'foreign@qa.invalid',emailVerifiedAt:1});
put('sessions',{accountId:account._id,token:'own',expiresAt:Date.now()+60000});put('sessions',{accountId:foreign._id,token:'foreign',expiresAt:Date.now()+60000});
const camera=put('listings',{title:'Camera',depositAmount:8000}),lens=put('listings',{title:'Lens',depositAmount:4000});
const line=(item,start=day,end=start,qty=1)=>({listingId:item._id,title:item.title,start,end,qty,lineTotal:1,pickupTime:'10:00'});
const b=put('bookings',{accountId:account._id,guestEmail:account.email,status:'confirmed',lineItems:[line(camera)],depositHoldAmount:1000,depositHoldStatus:'held',stripeCheckoutSessionId:'cs_exact',diditSessionId:'fixture-verification-session',idVerifyStatus:'requires_input',verificationChecks:checks});
const ctx={db,scheduler:{runAfter:async()=>{}}};
(async()=>{
 let proposed={guestEmail:account.email,status:'pending_payment',lineItems:[line(lens)]};
 assert.equal((await assertRenterExposure(ctx,proposed)).peakPence,1200000,'same-day camera and lens rentals reach £12,000 concurrent exposure');
 const pending=put('bookings',{...proposed});
 await assert.rejects(assertRenterExposure(ctx,{...proposed,lineItems:[line(lens,day,day,2)]}),/£12,000/);
 await assert.rejects(assertRenterExposure(ctx,{...proposed,lineItems:[line(camera)]}),/£12,000/);
 assert.equal((await assertRenterExposure(ctx,{...proposed,lineItems:[line(camera,day+D)]})).peakPence,800000,'a next-day rental does not add to the existing rental’s concurrent exposure');
 await db.patch(pending._id,{status:'cancelled'});
 assert.equal((await assertRenterExposure(ctx,proposed)).peakPence,1200000,'cancelled payment releases allocation');
 const pendingAddition=put('rental_additions',{bookingId:b._id,listingId:lens._id,start:day,end:day,qty:1,status:'awaiting_payment'});
 await db.patch(b._id,{activeAdditionId:pendingAddition._id});
 await assert.rejects(assertRenterExposure(ctx,proposed),/£12,000/);await db.patch(b._id,{activeAdditionId:undefined});
 const replacement=await load('convex/lib/rentalExposure.ts').replacementValues(ctx,b);await db.patch(b._id,{replacementValues:replacement});await db.patch(camera._id,{depositAmount:1});
 assert.equal((await renterExposure(ctx,b)).bookingPeakPence,800000,'catalogue decreases cannot erase accepted replacement value');
 await db.patch(camera._id,{depositAmount:10000});
 await attachRenterPerson(ctx,b,'attested-person');assert.equal(account.renterPersonKey,'attested-person');
 const other=put('bookings',{guestEmail:foreign.email,status:'confirmed',renterPersonKey:'attested-person',lineItems:[line(lens)]});
 await assert.rejects(assertRenterExposure(ctx,proposed),/£12,000/,'same verified person across different emails counts');
 await db.patch(other._id,{status:'returned'});
 const old=put('bookings',{guestEmail:account.email,status:'active',lineItems:[line(lens,Date.UTC(2020,0,1))]});
 assert.equal((await renterExposure(ctx,b)).currentPence,400000,'overdue collected kit stays counted');await db.patch(old._id,{status:'returned'});
 const bookings=load('convex/bookings.ts');
 const partialBooking=put('bookings',{accountId:account._id,guestEmail:account.email,status:'confirmed',lineItems:[],verificationProvider:'didit',diditSessionId:'partial-session',idVerifyStatus:'processing'});
 await bookings.setDiditResult.handler(ctx,{bookingId:partialBooking._id,sessionId:'partial-session',eventId:'partial-upload-event',eventAt:Date.now(),status:'processing',providerStatus:'In Progress',poaPostcodes:[],checks:{identity:'approved',selfie:'processing',address:'waiting'}});
 assert((tables.get('verification_archives')??[]).some(a=>a.bookingId===partialBooking._id),'Actual in-progress provider updates queue document capture before address completion');
 assert.equal(partialBooking.idVerifyStatus,'processing','Partial documents never approve the rental');
 assert.equal(await bookings.verificationProgress.handler(ctx,{bookingId:b._id}),null);
 assert.equal(await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'foreign'}),null);
 assert.equal(await bookings.verificationProgress.handler(ctx,{bookingId:b._id,checkoutSessionId:'cs_wrong'}),null);
 const progress=await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'});assert.deepEqual(progress.verificationChecks,checks);assert(!('exposure'in progress),'internal equipment limits never reach renter response');assert(!('guestEmail'in progress));assert(!('renterPersonKey'in progress));assert.equal(progress.lineItems.length,b.lineItems.length);assert.equal(progress.lineItems[0].title,b.lineItems[0].title);
 const retryWindowStart=Date.now()-1000;
 await db.patch(b._id,{diditRetryWindowAt:retryWindowStart,diditRetryAttempts:3});
 const limited=await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'});
 assert.equal(limited.verificationRetryLimitUntil,retryWindowStart+86400000,'The authorized renter receives the active retry expiry');
 assert.equal('diditRetryAttempts' in limited,false,'Internal attempt counts stay private');
 assert.equal(await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'foreign'}),null);
 await db.patch(b._id,{diditRetryWindowAt:Date.now()-86400000,diditRetryAttempts:3});
 assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationRetryLimitUntil,null,'A completed retry window no longer blocks the controls');
 await db.patch(b._id,{diditRetryWindowAt:undefined,diditRetryAttempts:undefined});
 await db.patch(b._id,{diditReviewClaim:{sessionId:b.diditSessionId,requestId:'private-request',decision:'renter-resubmit',startedAt:Date.now(),outcomeUnknown:true,auditMarker:'f'.repeat(32)}});
 const awaitingRetry=await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'});
 assert.equal(awaitingRetry.verificationRetryPending,true,'A dispatched renter retry awaiting Didit proof projects a renter-safe pending flag');
 assert.equal('diditReviewClaim' in awaitingRetry,false,'The private provider audit claim never reaches the renter');
 await db.patch(b._id,{diditReviewClaim:undefined});
 await db.patch(b._id,{verificationNote:'Didit requested a team review (internal fraud risk).',idVerifyStatus:'manual_review'});
 assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationNote,'Didit has referred your verification to the team for review.','the verification page does not expose provider risk codes');
 assert.equal((await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===b._id).verificationNote,'Didit has referred your verification to the team for review.','the rental account also hides provider risk codes');
 for (const status of ['required','processing','requires_input','rejected','verified','not_required','cancelled']) {
  await db.patch(b._id,{idVerifyStatus:status});
  assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationNote,null,`Verification page hides historical review for ${status}`);
  assert.equal((await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===b._id).verificationNote,null,`Account hides historical review for ${status}`);
  assert.equal(b.verificationNote,'Didit requested a team review (internal fraud risk).','Stored evidence is unchanged');
  assert.equal(b.idVerifyStatus,status,'Provider status is unchanged');
 }
 await db.patch(b._id,{idVerifyStatus:'manual_review',diditProviderPendingRevision:1});
 assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationNote,null,'Verification page hides review during provider refresh');
 assert.equal((await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===b._id).verificationNote,null,'Account hides review during provider refresh');
 await db.patch(b._id,{idVerifyStatus:'requires_input',diditProviderPendingRevision:undefined});
 for(const status of ['verified','rejected','processing','manual_review','required','requires_input',undefined]) {
  await db.patch(b._id,{verificationNote:providerNotes.DIDIT_GENERIC_RESUBMISSION_NOTE,idVerifyStatus:status});
  const expected=status===undefined||status==='requires_input'?providerNotes.DIDIT_GENERIC_RESUBMISSION_NOTE:null;
  assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationNote,expected,`Verification page generic prompt respects ${status}`);
  assert.equal((await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===b._id).verificationNote,expected,`Account generic prompt respects ${status}`);
  assert.equal(b.verificationNote,providerNotes.DIDIT_GENERIC_RESUBMISSION_NOTE,'Stored evidence is unchanged');
  assert.equal(b.idVerifyStatus,status,'Provider status is unchanged');
 }
 await db.patch(b._id,{idVerifyStatus:'requires_input',diditProviderPendingRevision:1});
 assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationNote,null,'Pending update hides generic prompt in verification');
 assert.equal((await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===b._id).verificationNote,null,'Pending update hides generic prompt in account');
 await db.patch(b._id,{diditProviderPendingRevision:undefined});
 for(const note of [...freshCheckNotes,otherRentalNote]) {
  for(const status of ['verified','processing','manual_review','requires_input',undefined]) {
   await db.patch(b._id,{verificationNote:note,idVerifyStatus:status});
   const expected=note===otherRentalNote?(status==='verified'?null:note):(['requires_input',undefined].includes(status)?note:null);
   assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationNote,expected,`Verification page fresh guidance respects ${status}`);
   assert.equal((await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===b._id).verificationNote,expected,`Account fresh guidance respects ${status}`);
   assert.equal(b.verificationNote,note,'Stored fresh-check evidence remains unchanged');
   assert.equal(b.idVerifyStatus,status,'Fresh-check projection preserves provider status');
  }
 }
 await db.patch(b._id,{idVerifyStatus:'requires_input'});
 await db.patch(b._id,{verificationNote:providerNotes.DIDIT_DOCUMENT_EXPIRED,diditProviderPendingRevision:1});
 assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationNote,null,'Verification page hides old failure guidance during refresh');
 assert.equal((await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===b._id).verificationNote,null,'Account view hides old failure guidance during refresh');
 assert.equal(b.verificationNote,providerNotes.DIDIT_DOCUMENT_EXPIRED,'Refresh projection preserves stored evidence');
 assert.equal(b.idVerifyStatus,'requires_input','Refresh projection preserves provider status');
 await db.patch(b._id,{diditProviderPendingRevision:undefined});
 await db.patch(b._id,{verificationNote:'Your overlapping equipment allocation needs a team review against the £12,000 per-person limit.'});assert.doesNotMatch((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationNote,/12,000|15,000|per-person|equipment allocation/);
 await db.patch(b._id,{verificationNote:'Raw provider diagnostic: suspected fraud; document AB123456; DOB 01/01/1990'});
 assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationNote,null,'the verification API excludes raw provider diagnostics');
 assert.equal((await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===b._id).verificationNote,null,'the account API excludes raw provider diagnostics');
 for(const status of ['requires_input','rejected','required','processing','verified']) {
  await db.patch(b._id,{verificationNote:historicalReuseNote,idVerifyStatus:status});
  const expected=status==='verified'?historicalReuseNote:null;
  assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationNote,expected,`Verification page reuse note respects ${status}`);
  assert.equal((await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===b._id).verificationNote,expected,`Account view reuse note respects ${status}`);
  assert.equal(b.idVerifyStatus,status,'The renter projection never mutates the provider result');
 }
 await db.patch(b._id,{idVerifyStatus:'verified',diditProviderPendingRevision:1,verificationNote:historicalReuseNote});
 assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationNote,null,'Verification page hides the older approval while the provider refreshes');
 assert.equal((await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===b._id).verificationNote,null,'Account view hides the older approval while the provider refreshes');
 await db.patch(b._id,{diditProviderPendingRevision:undefined});
 await db.patch(b._id,{idVerifyStatus:'requires_input',verificationNote:'Raw provider diagnostic: suspected fraud; document AB123456; DOB 01/01/1990'});
 assert(await bookings.verificationProgress.handler(ctx,{bookingId:b._id,checkoutSessionId:'cs_exact'}));
 const purchaseBooking=put('bookings',{...b,_id:'booking-purchase-fixture',stripeCheckoutSessionId:'cs_purchase_original',status:'confirmed',paidConfirmedAt:Date.now(),total:240,currency:'GBP',invoiceSnapshot:{total:150,lineItems:[line(camera)]}});
 const originalCheckout={bookingId:purchaseBooking._id,checkoutSessionId:'cs_purchase_original',includePurchase:true};
 assert.equal((await bookings.verificationProgress.handler(ctx,originalCheckout)).purchase.total,150,'A subsequent rental change cannot replace the original purchase amount');
 const signedSnapshot=JSON.stringify({format:1,version:'fixture',signer:'Fixture renter',acceptedAt:Date.now(),documents:[{kind:'rental-agreement',version:'fixture',text:{sections:[{h:'Rental',p:'Fixture'}]}}],particulars:{timeZone:'Europe/London',lineItems:[{...line(camera),lineTotal:150}]}});
 await db.patch(purchaseBooking._id,{lineItems:[line(lens)],agreementSnapshot:signedSnapshot,invoiceSnapshot:{total:150,currency:'GBP',lineItems:[{title:'Camera',qty:1,lineTotal:150,start:day,end:day}]}});
 const originalItems=(await bookings.verificationProgress.handler(ctx,originalCheckout)).purchase.items;
 assert.equal(originalItems[0].itemId,camera._id,'The original signed item retains its catalogue identity after a swap');
 assert.equal(originalItems[0].total,150);
 await db.patch(purchaseBooking._id,{agreementSnapshot:undefined,invoiceSnapshot:{total:150,lineItems:[{title:'Camera',qty:1,lineTotal:-150}]}});
 assert.equal((await bookings.verificationProgress.handler(ctx,originalCheckout)).purchase,null,'Malformed legacy invoice data cannot create a purchase event');
 assert.equal((await bookings.verificationProgress.handler(ctx,{...originalCheckout,includePurchase:false})).purchase,null);
 assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:purchaseBooking._id,token:'own',includePurchase:true})).purchase,null,'Purchase data requires the matching checkout receipt');
 assert.equal(await bookings.verificationProgress.handler(ctx,{...originalCheckout,checkoutSessionId:'cs_other'}),null);
 await db.patch(purchaseBooking._id,{invoiceSnapshot:undefined,deliveryQuoteId:'amended-delivery'});
 assert.equal((await bookings.verificationProgress.handler(ctx,originalCheckout)).purchase,null,'A changed legacy rental without its original invoice cannot report the altered total');
 await db.patch(purchaseBooking._id,{deliveryQuoteId:undefined,status:'pending_verification'});
 assert.equal((await bookings.verificationProgress.handler(ctx,originalCheckout)).purchase,null);
 await db.patch(b._id,{status:'pending_payment'});assert.equal(await bookings.verificationProgress.handler(ctx,{bookingId:b._id,checkoutSessionId:'cs_exact'}),null);await db.patch(b._id,{status:'confirmed'});
 Object.assign(process.env,{DIDIT_API_KEY:'fixture',DIDIT_WORKFLOW_ID:'workflow',DIDIT_WEBHOOK_SECRET:'fixture',DIDIT_APPLICATION_ID:'app',DIDIT_ENVIRONMENT:'sandbox'});
 const didit=load('convex/didit.ts');let fetched=0;const original=global.fetch;global.fetch=async()=>{fetched++;throw Error('unexpected network')};
 try {for(const depositHoldStatus of ['failed','requires_action','awaiting_payment'])await assert.rejects(didit.bookingSession.handler({runQuery:async()=>({...b,verificationProvider:'didit',idVerifyStatus:'required',depositHoldStatus})},{bookingId:b._id,accountToken:'own'}),/not ready for verification/);assert.equal(fetched,0);}finally{global.fetch=original;}
 // A signed provider decision links different account emails to the same attested identity.
 process.env.INVOICE_SECRET='identity-fixture-stable-secret';
 await db.patch(b._id,{verificationProvider:'didit',diditSessionId:'session-progress',billingAddress:'25 Whitcomb Street WC2H 7ER',renterPersonKey:undefined});await db.patch(account._id,{renterPersonKey:undefined});
 const {createHmac}=require('node:crypto');
 const now=Math.floor(Date.now()/1000);
 const event={event_id:'identity-progress-1',webhook_type:'status.updated',timestamp:now,created_at:now,application_id:'app',environment:'sandbox',workflow_id:'workflow',session_id:'session-progress',vendor_data:'dbc-booking-'+b._id,status:'Approved',decision:{status:'Approved',decision_trace:{decided_at:new Date(now*1000).toISOString()},id_verifications:[{status:'Approved',full_name:'Alex Example',date_of_birth:'1990-01-01'}],liveness_checks:[{status:'Approved'}],face_matches:[{status:'Approved'}],poa_verifications:[{status:'Approved',poa_parsed_address:{postal_code:'WC2H 7ER'}}]}};
 const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 const signed=e=>({body:JSON.stringify(e),signature:createHmac('sha256',process.env.DIDIT_WEBHOOK_SECRET).update(JSON.stringify(canonical(e))).digest('hex'),timestamp:String(e.timestamp)});
 const webCtx={runMutation:async(ref,args)=>{assert.equal(ref,'bookings.setDiditResult');return bookings.setDiditResult.handler(ctx,args)}};
 const reviewRental=put('bookings',{accountId:account._id,guestEmail:account.email,status:'confirmed',
   verificationProvider:'didit',diditSessionId:'address-review-session',idVerifyStatus:'processing',lineItems:[line(lens)]});
 const mismatchReview={...event,event_id:'address-review-progress',status:'In Review',session_id:reviewRental.diditSessionId,
   vendor_data:'dbc-booking-'+reviewRental._id,decision:{...event.decision,poa_verifications:[{
     status:'In Review',warnings:[{risk:'ADDRESS_MISMATCH',short_description:'42 Example Road'}],
   }]}};
 assert.equal(await didit.webhook.handler(webCtx,signed(mismatchReview)),true);
 assert.equal(reviewRental.idVerifyStatus,'manual_review');
 const mismatchProgress=await bookings.verificationProgress.handler(ctx,{bookingId:reviewRental._id,token:'own'});
 assert.equal(mismatchProgress.verificationChecks.address,'review');
 assert.match(mismatchProgress.verificationNote,/mismatch on your proof of address.*team is reviewing/);
 assert.doesNotMatch(JSON.stringify(mismatchProgress),/42 Example Road|ADDRESS_MISMATCH|address-review-session/);
 assert.equal(verificationJourney(mismatchProgress).reviewed,false);
 const mismatchBooking=(await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===reviewRental._id);
 assert.equal(mismatchBooking.verificationNote,mismatchProgress.verificationNote);
 assert.equal(await bookings.verificationProgress.handler(ctx,{bookingId:reviewRental._id,token:'foreign'}),null);
 await db.patch(reviewRental._id,{idVerifyStatus:'processing'});
 assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:reviewRental._id,token:'own'})).verificationNote,null,'stale review notes do not accompany changed status');
 assert.equal(await didit.webhook.handler(webCtx,signed(event)),true);assert.equal(b.idVerifyStatus,'verified');assert.match(b.renterPersonKey,/^[a-f0-9]{64}$/);assert(!b.renterPersonKey.includes('1990'));assert.deepEqual(b.verificationChecks,{identity:'approved',selfie:'approved',address:'approved'});
 const approvedProgress=await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'});
 assert.equal(approvedProgress.idVerifiedAt,b.idVerifiedAt);assert.equal(approvedProgress.verificationProvider,'didit');assert.equal(approvedProgress.idVerificationSource,'didit');
 assert.equal('diditSessionId' in approvedProgress,false,'renter progress never exposes the provider session identifier');
 assert.equal(await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'foreign'}),null,'approval evidence stays private from another account');
 b.diditProviderPendingRevision=7;
 const pendingProgress=await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'});
 assert.equal(pendingProgress.diditProviderPendingRevision,7);assert.equal(pendingProgress.verificationChecks,null,'provider reconciliation hides stale passed document checks');
 assert.equal(verificationJourney(pendingProgress).reviewed,false,'a pending provider decision cannot display as approved');
 const pendingAccount=(await load('convex/accounts.ts').myBookings.handler(ctx,{token:'own'})).find(row=>row._id===b._id);
 assert.equal(pendingAccount.diditProviderPendingRevision,7);assert.equal(pendingAccount.verificationChecks,null,'account bookings hide stale passed checks too');
 const pendingSteps=load('src/lib/bookingDisplay.ts').bookingSteps(pendingAccount).steps;assert(!pendingSteps.some(step=>step.label==='ID + address verified'));assert(pendingSteps.some(step=>step.label==='Verification being checked'&&step.state!=='done'));
 delete b.diditProviderPendingRevision;
 assert.deepEqual((await bookings.verificationProgress.handler(ctx,{bookingId:b._id,token:'own'})).verificationChecks,b.verificationChecks,'a reconciled decision restores current checks');
 const partial=put('bookings',{...b,_id:'booking-partial-projection',status:'active',pickedUpAt:Date.now()-1000,paidConfirmedAt:Date.now()-1000,lineItems:[{...line(lens),lineInstanceId:'partial-first',pickupTime:'10:00'},{...line(lens,day+D),lineInstanceId:'partial-next',pickupTime:'10:00'}]});
 put('rental_handover_receipts',{bookingId:partial._id,items:[{lineInstanceId:'partial-first',quantity:1}]});
 assert.equal((await bookings.verificationProgress.handler(ctx,{bookingId:partial._id,token:'own'})).laterPickupStatus,'unknown','disabled source fencing never projects a later pickup as ready');
 assert.equal(await bookings.verificationProgress.handler(ctx,{bookingId:partial._id,token:'foreign'}),null,'another account cannot inspect the later pickup status');
 const previousAdminToken=process.env.ADMIN_TOKEN;process.env.ADMIN_TOKEN='synthetic-admin-token';
 try{const operations=load('convex/rentalOperations.ts');assert.equal(await operations.details.handler(ctx,{bookingId:partial._id,token:'wrong-admin-token'}),null,'unauthorized admin callers cannot inspect the projection');assert.equal((await operations.details.handler(ctx,{bookingId:partial._id,token:'synthetic-admin-token'})).laterPickupStatus,'unknown','admin detail uses the same fail-closed projection');}finally{if(previousAdminToken===undefined)delete process.env.ADMIN_TOKEN;else process.env.ADMIN_TOKEN=previousAdminToken;}
 const mine=load('convex/accounts.ts').myBookings;
 const closing=put('bookings',{...b,_id:'booking-closing-without-pickup',status:'pending_verification',
  idVerifyStatus:'rejected',noHandoverClosureFence:{decisionId:'booking-closure',decidedAt:Date.now()}});
 const closingRow=(await mine.handler(ctx,{token:'own'})).find(row=>row._id===closing._id);
 assert.equal(closingRow.noHandoverClosurePending,true);
 assert.equal('noHandoverClosureFence' in closingRow,false,'the public account list shows the closure state without exposing internal evidence');
 assert.equal(load('shared/rentalReadiness.ts').rentalStageLabel(closingRow),'Closing without pickup');
 assert.equal((await mine.handler(ctx,{token:'own'})).find(row=>row._id===partial._id)?.laterPickupStatus,'unknown','account booking cards use the same fail-closed projection');
 assert.equal((await mine.handler(ctx,{token:'foreign'})).some(row=>row._id===partial._id),false,'another account cannot see the rental through its account list');
 const pages=load('convex/accounts.ts').myBookingsPage,page=async(token)=>pages.handler(ctx,{token,paginationOpts:{numItems:50,cursor:null}}),status=async()=>(await page('own')).page.find(row=>row._id===partial._id)?.laterPickupStatus;
 assert.equal(await status(),'unknown','paginated account UI sees the same partial-handover status');assert.equal((await page('foreign')).page.some(row=>row._id===partial._id),false,'a foreign account cannot read the paginated status');
 const cutoffRental=put('bookings',{...b,_id:'booking-passed-upload-cutoff',status:'pending_verification',idVerifyStatus:'requires_input',idVerifiedAt:null,checkoutPaidAt:Date.now()-4000,verificationLateOverrideAt:undefined,lineItems:[{...line(lens,Math.floor(Date.now()/D)*D-2*D),pickupTime:'10:00'}]});
 const accountCutoff=async()=> (await page('own')).page.find(row=>row._id===cutoffRental._id);
 assert.equal((await accountCutoff()).verificationWindowClosed,true,'account cards receive the authoritative elapsed verification window');
 assert.equal(verificationLinkLabel(await accountCutoff(),false),'Verification window passed · view status');
 assert.equal((await page('foreign')).page.some(row=>row._id===cutoffRental._id),false,'the account list never exposes a foreign cutoff');
 await db.patch(cutoffRental._id,{verificationLateOverrideAt:Date.now()});
 assert.equal((await accountCutoff()).verificationWindowClosed,false,'a valid override applies to the actual account card');
 const completion=put('rental_handover_receipts',{bookingId:partial._id,items:[{lineInstanceId:'partial-next',quantity:1}]});
 assert.equal(await status(),null,'a completed handover removes the later-pickup warning');assert.equal(await status(),null,'re-reading the same evidence is stable');
 completion.items=[];assert.equal(await status(),'unknown','a corrected receipt immediately restores the conservative warning');assert.equal(await status(),'unknown','replaying the corrected evidence stays stable');
 let ownSummary=(await mine.handler(ctx,{token:'own'})).find(row=>row._id===b._id);
 assert.equal(ownSummary.verificationArchiveReady,false,'account cards cannot approve a missing archive');assert.equal(ownSummary.verificationExpiresAt,b.verificationExpiresAt);assert.deepEqual(ownSummary.verificationChecks,b.verificationChecks);
 await db.patch(b._id,{diditConfirmedUndatedApproval:true,verificationLateBlockedProviderStatus:'Approved',verificationLateBlockedAt:Date.now()});
 ownSummary=(await mine.handler(ctx,{token:'own'})).find(row=>row._id===b._id);
 assert.equal(Object.hasOwn(ownSummary,'diditConfirmedUndatedApproval'),false,'renter account projections do not expose internal undated-approval provenance');
 assert.equal(Object.hasOwn(ownSummary,'verificationLateApprovalBlocked'),false,'renter account projections do not expose internal late-approval gate flags');
 await db.patch(b._id,{diditConfirmedUndatedApproval:undefined,verificationLateBlockedProviderStatus:undefined,verificationLateBlockedAt:undefined});
 const archived=put('verification_archives',{accountId:account._id,bookingId:b._id,sessionId:b.diditSessionId,status:'complete'});require('./lib/verificationFiles.cjs').seedVerificationFiles(put,archived);
 ownSummary=(await mine.handler(ctx,{token:'own'})).find(row=>row._id===b._id);assert.equal(ownSummary.verificationArchiveReady,true,'real completed archive is reflected in account cards');await db.patch(archived._id,{status:'pending'});
 await db.patch(archived._id,{status:'complete'});await db.patch(b._id,{diditShadowSourceId:'shadow-fixture'});
 const staleReuse=put('bookings',{accountId:account._id,accountAccessRequired:false,guestEmail:account.email,status:'confirmed',lineItems:[line(camera)],verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'reused_didit',verificationReusedFrom:b._id,idVerifiedAt:b.idVerifiedAt-1});
 const sharedSourceSummaries=await mine.handler(ctx,{token:'own'});
 assert.equal(sharedSourceSummaries.find(row=>row._id===b._id).verificationArchiveReady,true,'the approved source retains its own archive status');
 assert.equal(sharedSourceSummaries.find(row=>row._id===staleReuse._id).verificationArchiveReady,false,'a reused rental with stale source evidence must not inherit another rental’s cached archive result');
 await db.patch(staleReuse._id,{idVerifiedAt:b.idVerifiedAt});
 assert.equal((await mine.handler(ctx,{token:'own'})).find(row=>row._id===staleReuse._id).verificationArchiveReady,true,'matching source evidence restores the reused rental’s archive status');
 await db.patch(archived._id,{status:'pending'});await db.patch(b._id,{diditShadowSourceId:undefined});
 const second=put('bookings',{guestEmail:foreign.email,status:'confirmed',verificationProvider:'didit',diditSessionId:'session-second',billingAddress:b.billingAddress,lineItems:[line(camera)],idVerifyStatus:'processing'});
 assert.equal(await didit.webhook.handler(webCtx,signed({...event,event_id:'identity-progress-2',session_id:'session-second',vendor_data:'dbc-booking-'+second._id})),true);
 assert.equal(second.renterPersonKey,b.renterPersonKey);assert.equal(second.idVerifyStatus,'verified');assert.match(second.identityRiskNotice,/allocation/);assert.equal(b.idVerifyStatus,'verified','Didit approval remains separate from the combined person cap enforced at handover');
 const noKeyAccount=put('accounts',{email:'no-key@qa.invalid',name:'Alex Example',address:'25 Whitcomb Street WC2H 7ER'});put('sessions',{token:'no-key-owner',accountId:noKeyAccount._id,expiresAt:Date.now()+86400000});
 const noKey=put('bookings',{accountId:noKeyAccount._id,accountAccessRequired:false,guestEmail:noKeyAccount.email,agreementName:noKeyAccount.name,billingAddress:noKeyAccount.address,status:'confirmed',verificationProvider:'didit',diditSessionId:'session-no-key',lineItems:[line(lens)],idVerifyStatus:'processing'});
 const priorReuse=put('bookings',{accountId:noKeyAccount._id,guestEmail:noKeyAccount.email,status:'confirmed',idVerifyStatus:'verified',verificationReusedFrom:noKey._id,lineItems:[]});
 const noKeyEvent={...event,event_id:'identity-no-key',session_id:'session-no-key',vendor_data:'dbc-booking-'+noKey._id,decision:{...event.decision,id_verifications:[{status:'Approved'}]}};
 assert.equal(await didit.webhook.handler(webCtx,signed(noKeyEvent)),true);assert.equal(noKey.idVerifyStatus,'verified');assert.match(noKey.identityRiskNotice,/matching is unavailable/);assert.equal(noKey.renterPersonKey,undefined);
 assert.equal(noKeyAccount.rentalVerification,undefined,'An unverified email cannot create a reusable verification badge');
 assert.notEqual(noKeyAccount.idVerified,true,'An unverified email cannot grant general account identity privileges');
 const bound=put('accounts',{email:'bound-no-key@qa.invalid',name:'Alex Example',address:'25 Whitcomb Street WC2H 7ER',emailVerifiedAt:Date.now()-1000});
 const boundBooking=put('bookings',{accountId:bound._id,accountAccessRequired:false,guestEmail:bound.email,agreementName:bound.name,billingAddress:bound.address,status:'confirmed',verificationProvider:'didit',diditSessionId:'bound-no-key-session',lineItems:[line(lens)],idVerifyStatus:'processing'});
 await bookings.setDiditResult.handler(ctx,{bookingId:boundBooking._id,sessionId:boundBooking.diditSessionId,eventId:'bound-no-key-approved',eventAt:Date.now(),decisionAt:now*1000,status:'verified',providerStatus:'Approved',poaPostcodes:[],checks:{identity:'approved',selfie:'approved',address:'approved'}});
 assert.equal(boundBooking.idVerifyStatus,'verified');assert.match(boundBooking.identityRiskNotice,/matching is unavailable/);assert.equal(bound.idVerified,true,'An approved rental owned by a verified-email account grants general identity');assert.equal(bound.rentalVerification?.sourceBookingId,boundBooking._id,'The approved source can support archive-backed reuse');
 const guestAccount=put('accounts',{email:'guest-unlinked@qa.invalid',name:'Alex Example',emailVerifiedAt:Date.now()-1000});
 const guestBooking=put('bookings',{guestEmail:guestAccount.email,agreementName:guestAccount.name,status:'confirmed',verificationProvider:'didit',diditSessionId:'unlinked-guest-session',lineItems:[line(lens)],idVerifyStatus:'processing'});
 await bookings.setDiditResult.handler(ctx,{bookingId:guestBooking._id,sessionId:guestBooking.diditSessionId,eventId:'unlinked-guest-approved',eventAt:Date.now(),decisionAt:now*1000,status:'verified',providerStatus:'Approved',poaPostcodes:[],checks:{identity:'approved',selfie:'approved',address:'approved'}});
 assert.equal(guestBooking.idVerifyStatus,'verified');assert.notEqual(guestAccount.idVerified,true,'A matching email alone cannot grant identity without an owned rental');
 assert.equal(priorReuse.idVerifyStatus,'verified');assert.equal(priorReuse.verificationReusedFrom,noKey._id);assert(!(tables.get('messages')??[]).some(row=>row.bookingId===priorReuse._id),'An advisory never downgrades or messages an existing reused rental');
 const renterView=await bookings.verificationProgress.handler(ctx,{bookingId:noKey._id,token:'no-key-owner'});assert(!('identityRiskNotice' in renterView),'Internal identity notice is never returned to the renter');assert(!/cross-account|matching is unavailable/.test(renterView.verificationNote??''));
 assert((tables.get('admin_notifications')??[]).some(row=>row.bookingId===noKey._id&&row.kind==='verification_failure'),'Missing cross-account matching creates a staff notification');
 const noKeyJob=(tables.get('restricted_identity_alert_jobs')??[]).find(row=>row.bookingId===noKey._id);assert.equal(noKeyJob,undefined,'A missing provider identity key already has an actionable staff alert; it must not start a futile retry job');
 const noticeCount=(tables.get('admin_notifications')??[]).filter(row=>row.bookingId===noKey._id&&row.kind==='verification_failure').length;
 await bookings.setDiditResult.handler(ctx,{bookingId:noKey._id,sessionId:noKey.diditSessionId,eventId:'identity-no-key-repeat',eventAt:Date.now()+1000,status:'verified',providerStatus:'Approved',poaPostcodes:[],checks:{identity:'approved',selfie:'approved',address:'approved'}});
 assert.equal((tables.get('admin_notifications')??[]).filter(row=>row.bookingId===noKey._id&&row.kind==='verification_failure').length,noticeCount,'An unchanged advisory does not spam staff');assert.equal(priorReuse.idVerifyStatus,'verified');
 assert.equal((tables.get('admin_notifications')??[]).filter(row=>row.bookingId===noKey._id&&row.kind==='identity_match').length,0,'Missing provider identity data does not generate a duplicate retry alert');
 assert.equal((tables.get('restricted_identity_alert_jobs')??[]).some(row=>row.bookingId===noKey._id),false,'Repeated missing-signal updates stay visible through the original warning without scheduling a retry');
 await bookings.setDiditResult.handler(ctx,{bookingId:noKey._id,sessionId:noKey.diditSessionId,eventId:'identity-no-key-again',eventAt:Date.now()+2000,status:'verified',providerStatus:'Approved',poaPostcodes:[],checks:{identity:'approved',selfie:'approved',address:'approved'}});
 assert.equal(noKeyJob,undefined,'Repeated provider updates do not create an unprocessable retry job');assert.equal(noKey.idVerifyStatus,'verified','A missing match signal does not revoke provider approval');
 const collisionAccount=put('accounts',{email:'collision@qa.invalid',renterPersonKey:'different-existing-person',idVerified:true});
 const collision=put('bookings',{accountId:collisionAccount._id,guestEmail:collisionAccount.email,status:'confirmed',verificationProvider:'didit',diditSessionId:'session-collision',lineItems:[line(lens)],idVerifyStatus:'processing'});
 assert.equal(await didit.webhook.handler(webCtx,signed({...event,event_id:'identity-collision',session_id:'session-collision',vendor_data:'dbc-booking-'+collision._id})),true);assert.equal(collision.idVerifyStatus,'verified');assert.match(collision.identityRiskNotice,/could not be linked/);assert.equal(collisionAccount.renterPersonKey,'different-existing-person');assert.equal(collisionAccount.rentalVerification,undefined);assert.equal(collisionAccount.idVerified,true,'An advisory does not clear independent existing identity status');
 assert.equal((tables.get('restricted_identity_alert_jobs')??[]).some(row=>row.bookingId===collision._id),false,'A failed identity link is already reported by the booking alert and cannot be retried without an attached identity key');
 assert.equal(await bookings.setDiditResult.handler(ctx,{bookingId:collision._id,sessionId:collision.diditSessionId,eventId:'older-decline',eventAt:now-1,status:'rejected',providerStatus:'Declined',poaPostcodes:[]}),true);assert.equal(collision.idVerifyStatus,'verified','Older provider events cannot replace the newer decision');
 const missing=put('bookings',{guestEmail:'missing@qa.invalid',status:'confirmed',verificationProvider:'didit',diditSessionId:'session-missing',lineItems:[line(lens)],idVerifyStatus:'processing'});
 const oldFetch=global.fetch,oldRunQuery=webCtx.runQuery;webCtx.runQuery=async(ref,args)=>{assert.equal(ref,'bookings.verificationAccess');return bookings.verificationAccess.handler(ctx,args);};
 global.fetch=async()=>({ok:true,json:async()=>({...event.decision,poa_verifications:[],session_id:missing.diditSessionId,session_kind:'user',vendor_data:'dbc-booking-'+missing._id,workflow_id:'workflow',contact_details:{email:missing.guestEmail},status:'Approved'})});
 try {assert.equal(await didit.webhook.handler(webCtx,signed({...event,event_id:'identity-missing',session_id:'session-missing',vendor_data:'dbc-booking-'+missing._id,decision:{...event.decision,poa_verifications:[]}})),true);} finally {global.fetch=oldFetch;webCtx.runQuery=oldRunQuery;}
 assert.equal(missing.idVerifyStatus,'verified','Didit final Approved is authoritative even when a refresh omits the address feature row');assert.deepEqual(missing.verificationChecks,{identity:'approved',selfie:'approved',address:'approved'},'Didit final Approved represents passing all checks when a feature row is omitted');
 const race=put('bookings',{guestEmail:'race@qa.invalid',status:'confirmed',verificationProvider:'didit',idVerifyStatus:'required',pickupTime:'10:00',lineItems:[line(lens)],depositHoldAmount:0,diditSessionClaim:{claimId:'claim-first',leaseUntil:Date.now()+60000}});
 assert.equal(await bookings.setDiditSession.handler(ctx,{bookingId:race._id,sessionId:'first-session',claimId:'claim-first'}),true);
 assert.equal(await bookings.setDiditSession.handler(ctx,{bookingId:race._id,sessionId:'second-session'}),false,'a concurrent start cannot replace the bound upload session');assert.equal(race.diditSessionId,'first-session');
 assert.equal(await bookings.setDiditSession.handler(ctx,{bookingId:race._id,sessionId:'first-session'}),true,'same binding is idempotent');
 await db.patch(race._id,{diditSessionClaim:{claimId:'claim-restart',leaseUntil:Date.now()+60000}});
 assert.equal(await bookings.setDiditSession.handler(ctx,{bookingId:race._id,sessionId:'restart-session',previousSessionId:'first-session',claimId:'claim-restart'}),true,'an attested expired session can be replaced');
 const capItem=put('listings',{title:'Exact cap kit',depositAmount:12000});
 let checkoutAttempt=0;
 const pendingArgsFor=(customerEmail,lineItems)=>{
  const equipmentValue=lineItems.reduce((sum,itemLine)=>sum+((tables.get('listings')??[]).find(item=>item._id===itemLine.listingId)?.depositAmount??0)*itemLine.qty,0);
  return {customerEmail,customerName:'Fixture Renter',agreementName:'Fixture Renter',phone:'+447700900123',billingAddress:'Fixture address, London',fulfilment:'pickup',pickupTime:'10:00',returnTime:'18:00',deliveryFee:0,lineItems,subtotal:1,depositAmount:0,depositHoldAmount:0,total:1,expectedTotalDue:1,currency:'GBP',securityPolicyVersion:activeSecurityPolicy,savedCardLimit:security.cardLimitForPolicy(activeSecurityPolicy,equipmentValue),agreementDocs:activeAgreementDocs,agreementRequestId:`verification-cap-attempt-${String(++checkoutAttempt).padStart(4,'0')}`,securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true};
 };
 const pendingArgs=pendingArgsFor('atomic-cap@qa.invalid',[line(capItem)]);
 const previousPhotoPolicy=process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED;
 process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED='false';
 try {
 const firstPending=await bookings.createPending.handler(ctx,{...pendingArgs,checkoutPhotoCapabilityHash:require('./lib/checkoutPhotoFixture.cjs').stagePhoto({put},pendingArgs.customerEmail).capabilityHash});assert(await db.get(firstPending.bookingId));
 const unpaidParallelArgs=pendingArgsFor(pendingArgs.customerEmail,[line(lens)]);
 const unpaidParallel=await bookings.createPending.handler(ctx,{...unpaidParallelArgs,checkoutPhotoCapabilityHash:require('./lib/checkoutPhotoFixture.cjs').stagePhoto({put},pendingArgs.customerEmail).capabilityHash});
 const unpaidParallelBooking=await db.get(unpaidParallel.bookingId);
 assert.equal(unpaidParallelBooking.status,'pending_payment','an unpaid pending checkout does not count as renter exposure or block another checkout');
 assert.equal(unpaidParallelBooking.checkoutPaidAt,undefined,'only payment-verified pending rentals count toward the threshold');
 const nextDayArgs=pendingArgsFor(pendingArgs.customerEmail,[line(capItem,day+D)]);
 const nextDayPending=await bookings.createPending.handler(ctx,{...nextDayArgs,checkoutPhotoCapabilityHash:require('./lib/checkoutPhotoFixture.cjs').stagePhoto({put},pendingArgs.customerEmail).capabilityHash});assert(await db.get(nextDayPending.bookingId));
 const paidPendingAccount=put('accounts',{email:'paid-pending-cap@qa.invalid'});
 put('bookings',{accountId:paidPendingAccount._id,guestEmail:paidPendingAccount.email,status:'pending_verification',checkoutPaidAt:Date.now(),verificationProvider:'didit',idVerifyStatus:'required',lineItems:[line(capItem)],replacementValues:[{listingId:capItem._id,unitPence:1200000}]});
 const paidPendingArgs=pendingArgsFor(paidPendingAccount.email,[line(lens)]);
 await assert.rejects(bookings.createPending.handler(ctx,{...paidPendingArgs,checkoutPhotoCapabilityHash:require('./lib/checkoutPhotoFixture.cjs').stagePhoto({put},paidPendingAccount.email).capabilityHash}),/£12,000/,'a paid booking awaiting Didit approval still counts toward cross-booking exposure');
 } finally {
  if(previousPhotoPolicy===undefined)delete process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED;else process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED=previousPhotoPolicy;
 }
 for(let i=0;i<201;i++)put('bookings',{guestEmail:'too-many@qa.invalid',status:'confirmed',lineItems:[]});
 await assert.rejects(assertRenterExposure(ctx,{guestEmail:'too-many@qa.invalid',status:'pending_payment',lineItems:[]}),/team review/);
 console.log('PASS verification progress: payment/hold boundary, actual per-feature results, own-account/exact-paid-session access, £12k inclusive overlap, quantities, pending/proposals, returns, overdue kit, immutable values, cross-account identity and bounded fail-closed queries.');
})().catch(e=>{console.error(e);process.exitCode=1});
