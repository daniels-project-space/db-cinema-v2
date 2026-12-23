const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { renterSafeMessage, gafferScheduleDisclosureWitness, gafferScheduleDependent } = load('convex/lib/renterMessageDisclosure.ts');
for (const clock of ['09:00', '9:00', '9am', '09:00 AM']) {
 assert.equal(gafferScheduleDependent('The recorded time is 9:00 am.', {lineItems:[{pickupTime:clock}]}),true,`A safe legacy numeric clock is recognised: ${clock}`);
}
assert.equal(gafferScheduleDependent('The appointment is 19:00.',{lineItems:[{pickupTime:'09:00'}]}),false,'A time must not match a numeric suffix');
assert.equal(gafferScheduleDependent('It starts at 12am.',{lineItems:[{pickupTime:'00:00'}]}),true,'Midnight uses the correct period');
assert.equal(gafferScheduleDependent('It starts at 12pm.',{lineItems:[{pickupTime:'12:00'}]}),true,'Noon uses the correct period');
const witnessedBooking={status:'confirmed',lineItems:[{listingId:'listing-a',qty:1,start:Date.now()+86400000,end:Date.now()+172800000,pickupTime:'09:00',returnTime:'17:00'}]};
const witness=gafferScheduleDisclosureWitness(witnessedBooking);
const witnessed={sender:'bot',text:'Recorded scheduled pickup details (not confirmation that the rental can proceed):\n• Camera: nine in the morning.',meta:{scheduleDisclosureV1:witness,renterAction:{kind:'handover',handoverKind:'pickup'}}};
const currentWitnessed=renterSafeMessage(witnessed,witnessedBooking,true);
assert.match(currentWitnessed.text,/nine in the morning/,'A cleared unchanged schedule retains its bot message');
assert.equal(currentWitnessed.meta.scheduleDisclosureV1,undefined,'The internal witness is never returned to the renter');
assert.deepEqual(currentWitnessed.meta.renterAction,witnessed.meta.renterAction,'A current message keeps its action');
assert.match(renterSafeMessage(witnessed,witnessedBooking,false).text,/nine in the morning/,'The renter keeps their selected time while clearance is pending');
assert.match(renterSafeMessage(witnessed,witnessedBooking,false).text,/Check your rental status/,'Pending clearance is made clear');
for(const [state, ready, blocked] of [[{...witnessedBooking,lineItems:[{...witnessedBooking.lineItems[0],pickupTime:'10:00'}]},true,false],[{...witnessedBooking,verificationEvidenceRevision:2},true,false],[{...witnessedBooking,fulfilment:'delivery',deliveryLegs:'one_way'},true,false],[null,true,false]]) {
 const projected=renterSafeMessage(witnessed,state,ready,blocked);
 assert.doesNotMatch(JSON.stringify(projected),/nine in the morning|09:00|scheduleDisclosureV1/,'Revocation, changed schedule, blocked pickup or missing booking hides witnessed data');
 assert.match(projected.text,/current schedule/i);
 assert.equal(projected.meta,undefined,'Unknown structured fields cannot reveal the superseded schedule');
}
assert.equal(witnessed.meta.scheduleDisclosureV1,witness,'Projection does not mutate stored metadata');
for(const sender of ['renter','owner']) {
 const human={...witnessed,sender};
 assert.equal(renterSafeMessage(human,witnessedBooking,false).text,human.text,'Human-authored content is never replaced by bot provenance');
}
const unrelated={sender:'bot',text:'Your camera includes a battery.',meta:{kind:'catalogue'}};
assert.equal(renterSafeMessage(unrelated,witnessedBooking,false).text,unrelated.text,'Unrelated bot history stays visible');
for (const prefix of ['Recorded scheduled pickup details', 'Recorded scheduled return details', 'Recorded rental start details']) {
 const text=`${prefix} (not confirmation that the rental can proceed):\n• Camera: 10:37`;
 assert.match(renterSafeMessage({sender:'bot',text}, {status:'confirmed'}, false).text,/10:37/, 'The selected schedule remains available during verification');
 assert.match(renterSafeMessage({sender:'renter',text}, {status:'confirmed'}, false).text,/10:37/, 'Renter-authored messages remain unchanged');
}
const clockBooking={status:'confirmed',pickupTime:'10:37',returnTime:'18:00',lineItems:[{pickupTime:'09:15',returnTime:'17:20'}]};
for (const text of ['Your pickup is at 10:37.', 'The kit return is scheduled for 6pm.', 'Collection of the kit is at 9:15 am.']) {
 assert.equal(renterSafeMessage({sender:'bot',text},clockBooking,false).text,text,'Owned historical selected times remain readable');
 assert.equal(renterSafeMessage({sender:'owner',text},clockBooking,false).text,text,'Human-authored staff text is not replaced');
 assert.equal(renterSafeMessage({sender:'renter',text},clockBooking,false).text,text,'Renter text is not replaced');
 assert.equal(renterSafeMessage({sender:'bot',text},clockBooking,true).text,text,'Cleared rentals retain their existing bot message');
}
const metadataMessage={sender:'bot',text:'Here are your options.',meta:{catalogueItems:[{title:'Camera',pickupTime:'10:37',returnTime:'18:00'}],renterAction:{kind:'handover',suggestedTime:'14:30'}}};
const projectedMetadata=renterSafeMessage(metadataMessage,clockBooking,false);
assert.match(JSON.stringify(projectedMetadata),/10:37|18:00/,'Owned selected clocks remain available in structured messages');
assert.equal(projectedMetadata.meta.renterAction.suggestedTime,'14:30','A renter-proposed change is preserved');
assert.equal(metadataMessage.meta.catalogueItems[0].pickupTime,'10:37','Stored message data is not mutated');

const confirmation = { sender:'system', text:'Your booking is confirmed.', meta:{kind:'booking_confirmation',stage:'confirmed'} };
assert.equal(!!renterSafeMessage(confirmation,{status:'confirmed'},true).confirmationSuperseded,false,'A ready confirmed booking keeps its current confirmation');
for (const status of ['pending_verification','active','returned','cancelled']) assert.equal(renterSafeMessage(confirmation,{status},status==='active').confirmationSuperseded,true,`${status} cannot display an earlier confirmation as current`);
assert.equal(renterSafeMessage(confirmation,{status:'confirmed'},false).confirmationSuperseded,true,'A source or readiness block supersedes the current-looking confirmation');
assert.equal(renterSafeMessage(confirmation,null,false).confirmationSuperseded,true,'Missing booking state fails closed');

const pendingUpdate={sender:'system',text:'Upload a new document.',meta:{kind:'verification_update',status:'requires_input',verificationRevision:12}};
const gafferUpload={sender:'bot',text:'Upload your proof of address now.',meta:{renterAction:{kind:'verification'}}};
const activeVerification={status:'pending_verification',idVerifyStatus:'requires_input',lineItems:[{start:Date.now()+86400000,pickupTime:'10:00'}]};
const approvalEvidence = { verificationProvider: 'didit', idVerificationSource: 'didit', idVerifiedAt: Date.now() - 1000, verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' }, lineItems: activeVerification.lineItems };
assert.equal(renterSafeMessage(gafferUpload,activeVerification,false).text,gafferUpload.text,'Current verification guidance remains readable');
assert.doesNotMatch(renterSafeMessage(gafferUpload,{...activeVerification,diditProviderPendingRevision:4},false).text,/upload your proof/i,'Pending provider checks suppress the older Gaffer upload instruction');
const uncertainRetry={...activeVerification,diditSessionId:'existing-case',verificationEvidenceRevision:12,diditReviewClaim:{sessionId:'existing-case',decision:'renter-resubmit',outcomeUnknown:true}};
assert.match(renterSafeMessage(gafferUpload,uncertainRetry,false).text,/checking whether Didit accepted your retry/,'Gaffer history received by the renter replaces stale upload guidance');
assert.match(renterSafeMessage(pendingUpdate,uncertainRetry,false).text,/checking whether Didit accepted your retry/,'The system message copy itself cannot still request an upload');
assert.doesNotMatch(renterSafeMessage(gafferUpload,{...activeVerification,status:'cancelled'},false).text,/upload your proof/i,'Closed rentals suppress the older Gaffer upload instruction');
for(const bookingState of [{status:'cancelled'},{status:'returned'},{status:'confirmed',cancellationDecision:{}},{status:'active',returnDecision:{}},{status:'pending_verification',noHandoverClosureFence:{}}]){
  assert.equal(renterSafeMessage(pendingUpdate,{...bookingState,idVerifyStatus:'requires_input',verificationEvidenceRevision:12},false).verificationSuperseded,true,
    'An ended or closing rental cannot offer another verification action when its provider revision is unchanged');
}

for (const prior of ['processing', 'verified', 'manual_review', 'requires_input', 'rejected']) {
  const message = { sender: 'system', text: 'Old verification update', meta: { kind: 'verification_update', status: prior, verificationRevision: 12 } };
  for (const current of ['processing', 'verified', 'manual_review', 'requires_input', 'rejected']) {
    const projected = renterSafeMessage(message, { ...approvalEvidence, status: "confirmed", idVerifyStatus: current, verificationEvidenceRevision: 12 }, false);
    assert.equal(!!projected.verificationSuperseded, prior !== current, `${prior} -> ${current}`);
  }
  assert.equal(renterSafeMessage(message, null, false).verificationSuperseded, true, 'missing rental state cannot present an old decision as current');
  assert.equal(renterSafeMessage(message, { status: "confirmed", idVerifyStatus: prior, verificationEvidenceRevision: 13 }, false).verificationSuperseded, true, 'same-status replay or return to a previous status invalidates the old revision');
  assert.equal(renterSafeMessage({...message,meta:{kind:'verification_update',status:prior}}, { status: "confirmed", idVerifyStatus: prior, verificationEvidenceRevision: 12 }, false).verificationSuperseded, true, 'legacy updates without a revision fail closed');
}
const oldApproval = { sender: 'system', text: 'Verification approved', meta: { kind: 'verification_update', status: 'verified', supportPhone: '+447933019849' } };
const afterRejection = renterSafeMessage(oldApproval, { idVerifyStatus: 'rejected' }, false);
assert.equal(afterRejection.verificationSuperseded, true);
assert.equal(afterRejection.meta.supportPhone, undefined, 'historical approval cannot expose protected contact details');
assert.equal(renterSafeMessage({ sender: 'renter', meta: { kind: 'verification_update', status: 'verified' } }, { idVerifyStatus: 'rejected' }, false).verificationSuperseded, undefined);
const now = Date.now();
const approval = { sender:'system', text:'Verification approved', meta:{kind:'verification_update',status:'verified',verificationRevision:12} };
const upcoming = { ...approvalEvidence, status:'confirmed', idVerifyStatus:'verified', verificationEvidenceRevision:12, idVerifiedAt:now-60*86400000, lineItems:[{start:now+86400000,pickupTime:'10:00'}] };
assert.equal(!!renterSafeMessage(approval,upcoming,false).verificationSuperseded,false,'the current covered pickup keeps its approval');
const moved = {...upcoming,lineItems:[{start:now+40*86400000,pickupTime:'10:00'}]};
assert.equal(renterSafeMessage(approval,moved,false).meta.pickupIssue,'expires','moving pickup beyond expiry updates the current card without requiring another Didit event');
assert.equal(renterSafeMessage(approval,{...upcoming,lineItems:[]},false).meta.pickupIssue,'unknown','a missing pickup schedule makes the current card prompt for clarification');
assert.equal(renterSafeMessage(approval,{...upcoming,verificationChecks:{...approvalEvidence.verificationChecks,address:'review'}},false).verificationSuperseded,true,'approval without all evidence cannot be displayed as current');
const warning = {...approval,meta:{...approval.meta,pickupIssue:'expires'}};
assert.equal(!!renterSafeMessage(warning,moved,false).verificationSuperseded,false,'the current expiry warning remains actionable');
assert.equal(renterSafeMessage(warning,upcoming,false).verificationSuperseded,true,'moving pickup back within coverage makes the old expiry warning historical');
assert.equal(!!renterSafeMessage(approval,{...moved,status:'active'},false).verificationSuperseded,false,'an active rental does not acquire a new pre-pickup warning');
console.log('Verification message history follows current rental status');
