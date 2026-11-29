const assert = require('node:assert/strict');
const { load } = require('./lib/rentalTestHarness.cjs');
const { renterSafeMessage } = load('convex/lib/renterMessageDisclosure.ts');

const confirmation = { sender:'system', text:'Your booking is confirmed.', meta:{kind:'booking_confirmation',stage:'confirmed'} };
assert.equal(!!renterSafeMessage(confirmation,{status:'confirmed'},true).confirmationSuperseded,false,'A ready confirmed booking keeps its current confirmation');
for (const status of ['pending_verification','active','returned','cancelled']) assert.equal(renterSafeMessage(confirmation,{status},status==='active').confirmationSuperseded,true,`${status} cannot display an earlier confirmation as current`);
assert.equal(renterSafeMessage(confirmation,{status:'confirmed'},false).confirmationSuperseded,true,'A source or readiness block supersedes the current-looking confirmation');
assert.equal(renterSafeMessage(confirmation,null,false).confirmationSuperseded,true,'Missing booking state fails closed');

for (const prior of ['processing', 'verified', 'manual_review', 'requires_input', 'rejected']) {
  const message = { sender: 'system', text: 'Old verification update', meta: { kind: 'verification_update', status: prior, verificationRevision: 12 } };
  for (const current of ['processing', 'verified', 'manual_review', 'requires_input', 'rejected']) {
    const projected = renterSafeMessage(message, { idVerifyStatus: current, verificationEvidenceRevision: 12 }, false);
    assert.equal(!!projected.verificationSuperseded, prior !== current, `${prior} -> ${current}`);
  }
  assert.equal(renterSafeMessage(message, null, false).verificationSuperseded, true, 'missing rental state cannot present an old decision as current');
  assert.equal(renterSafeMessage(message, { idVerifyStatus: prior, verificationEvidenceRevision: 13 }, false).verificationSuperseded, true, 'same-status replay or return to a previous status invalidates the old revision');
  assert.equal(renterSafeMessage({...message,meta:{kind:'verification_update',status:prior}}, { idVerifyStatus: prior, verificationEvidenceRevision: 12 }, false).verificationSuperseded, true, 'legacy updates without a revision fail closed');
}
const oldApproval = { sender: 'system', text: 'Verification approved', meta: { kind: 'verification_update', status: 'verified', supportPhone: '+447933019849' } };
const afterRejection = renterSafeMessage(oldApproval, { idVerifyStatus: 'rejected' }, false);
assert.equal(afterRejection.verificationSuperseded, true);
assert.equal(afterRejection.meta.supportPhone, undefined, 'historical approval cannot expose protected contact details');
assert.equal(renterSafeMessage({ sender: 'renter', meta: { kind: 'verification_update', status: 'verified' } }, { idVerifyStatus: 'rejected' }, false).verificationSuperseded, undefined);
const now = Date.now();
const approval = { sender:'system', text:'Verification approved', meta:{kind:'verification_update',status:'verified',verificationRevision:12} };
const upcoming = { status:'confirmed', idVerifyStatus:'verified', verificationEvidenceRevision:12, idVerifiedAt:now-60*86400000, lineItems:[{start:now+86400000,pickupTime:'10:00'}] };
assert.equal(!!renterSafeMessage(approval,upcoming,false).verificationSuperseded,false,'the current covered pickup keeps its approval');
const moved = {...upcoming,lineItems:[{start:now+40*86400000,pickupTime:'10:00'}]};
assert.equal(renterSafeMessage(approval,moved,false).verificationSuperseded,true,'moving pickup beyond expiry makes the prior approval historical without a new Didit event');
const warning = {...approval,meta:{...approval.meta,pickupIssue:'expires'}};
assert.equal(!!renterSafeMessage(warning,moved,false).verificationSuperseded,false,'the current expiry warning remains actionable');
assert.equal(renterSafeMessage(warning,upcoming,false).verificationSuperseded,true,'moving pickup back within coverage makes the old expiry warning historical');
assert.equal(!!renterSafeMessage(approval,{...moved,status:'active'},false).verificationSuperseded,false,'an active rental does not acquire a new pre-pickup warning');
console.log('Verification message history follows current rental status');
