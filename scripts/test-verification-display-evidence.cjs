const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { rentalStageLabel } = load('shared/rentalReadiness.ts');
const { verificationJourney } = load('shared/verificationJourney.ts');
const now = Date.now();
const booking = { status:'confirmed', paidConfirmedAt:now-1000, idVerifyStatus:'verified', verificationProvider:'didit', idVerificationSource:'didit', idVerifiedAt:now-1000, verificationArchiveReady:true,
  depositHoldAmount:0, verificationChecks:{identity:'approved',selfie:'approved',address:'approved'} };
assert.equal(rentalStageLabel(booking),'Verification approved');
assert.equal(verificationJourney(booking,now).ready,true);
for (const paidConfirmedAt of [undefined,null,0,now+1]) assert.equal(verificationJourney({...booking,paidConfirmedAt},now).ready,false,'missing or future payment evidence cannot show ready');
for (const paidConfirmedAt of [undefined,null,0,now+1]) assert.equal(verificationJourney({...booking,paidConfirmedAt},now).paid,false,'confirmed payment requires a valid nonfuture confirmation timestamp');
for (const checkoutPaidAt of [undefined,null,0,now+1]) assert.equal(verificationJourney({...booking,status:'pending_verification',checkoutPaidAt},now).paid,false,'pending payment evidence cannot be invented');
const paidPending=verificationJourney({...booking,status:'pending_verification',checkoutPaidAt:now-500},now);
assert.equal(paidPending.paid,true);assert.equal(paidPending.ready,false,'paid pending verification does not imply a confirmed booking');
for (const verificationChecks of [undefined,null,{identity:'approved',selfie:'approved'}, {identity:'approved',selfie:'approved',address:'review'}]) {
  const incomplete={...booking,verificationChecks};
  assert.equal(rentalStageLabel(incomplete),'Awaiting verification');
  assert.equal(verificationJourney(incomplete,now).ready,false);
  assert.notEqual(rentalStageLabel({...incomplete,status:'pending_verification'}),'Verification passed · confirmation pending');
}
for (const changes of [{idVerifiedAt:undefined,verificationExpiresAt:now+86400000},{idVerifiedAt:now+10000},{idVerifiedAt:0},{verificationProvider:'stripe'},{verificationProvider:null},{idVerificationSource:'manual'},{idVerificationSource:null}]) {
  const incomplete={...booking,...changes};
  assert.equal(rentalStageLabel(incomplete),'Awaiting verification');
  assert.equal(verificationJourney(incomplete,now).ready,false);
  assert.notEqual(rentalStageLabel({...incomplete,status:'pending_verification'}),'Verification passed · confirmation pending');
}
assert.equal(rentalStageLabel({...booking,status:'pending_verification'}),'Verification passed · confirmation pending');
const providerChecking=verificationJourney({...booking,diditProviderPendingRevision:2},now);
assert.deepEqual(providerChecking.steps.find(step=>step.label==='Documents'),{label:'Documents',detail:'Checking result',done:false},'A complete older document decision is not displayed while a newer one is being checked');
console.log('PASS verification display requires all approved Didit checks.');
