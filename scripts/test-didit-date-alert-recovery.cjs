const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
harness.setMock('./lib/rentalExposure', { attachRenterPerson: async () => {}, assertRenterExposure: async () => {} });
harness.setMock('./verificationArchive', { queueVerificationArchive: async () => {}, saveAccountDiditVerificationWithArchive: async () => {} });
harness.setMock('./lib/restrictedIdentityMatch', { sameAccountApprovedDiditSource: async () => null, notifyRestrictedIdentityMatch: async () => false });
const bookings = harness.load('convex/bookings.ts');
const jobs = [];
const ctx = { db:harness.db, scheduler:{ runAfter:async (...args) => jobs.push(args) } };

(async () => {
  const booking = harness.put('bookings', {
    status:'pending_verification',verificationProvider:'didit',diditSessionId:'date-session',idVerifyStatus:'processing',
    guestEmail:'date@example.invalid',lineItems:[],checkoutPaidAt:Date.now()-60_000,checkoutPaymentStatus:'paid',
  });
  const update = (eventId,eventAt,extra={}) => bookings.setDiditResult.handler(ctx,{bookingId:booking._id,sessionId:'date-session',eventId,eventAt,status:'verified',providerStatus:'Approved',checks:{identity:'approved',selfie:'approved',address:'approved'},personKey:'a'.repeat(64),poaPostcodes:[],...extra});
  await update('undated',Date.now()-3000);
  const dateAlert = (harness.tables.get('admin_notifications')??[]).find(row=>row.bookingId===booking._id&&row.title==='Verification date needs checking');
  assert(dateAlert&&!dateAlert.read,'an undated approval creates an actionable alert');
  const approvalNotices = () => (harness.tables.get('admin_notifications') ?? []).filter(row =>
    row.bookingId === booking._id && row.title === 'Didit verification approved');
  const confirmations = () => jobs.filter(([, ref, args]) => String(ref) === 'checkout.confirmAfterVerification' && args.bookingId === booking._id);
  assert.equal(approvalNotices().length, 0, 'an undated approval must not send a competing success notice');
  assert.equal(confirmations().length, 0, 'an undated approval cannot proceed to paid booking confirmation');
  const unrelatedAlert = harness.put('admin_notifications',{bookingId:booking._id,kind:'verification_failure',read:false,title:'Verification date needs checking',eventKey:`didit-processing-failed:${booking._id}:other-session:missing_decision_time:1`,createdAt:Date.now()});
  await update('still-undated',Date.now()-2000);
  assert.equal(dateAlert.read,false,'an undated retry cannot resolve the warning');
  assert.equal(await bookings.setDiditResult.handler(ctx,{bookingId:booking._id,sessionId:'date-session',eventId:'stale',eventAt:1,status:'verified',providerStatus:'Approved',checks:{identity:'approved',selfie:'approved',address:'approved'},decisionAt:Date.now()-5000,poaPostcodes:[],reconciliation:true,requireApplied:true,expectedEventId:'different',expectedEventAt:1,expectedManualDecisionAt:null,expectedLateBlockedEventId:null,expectedLateBlockedEventAt:null}),false);
  assert.equal(dateAlert.read,false,'a stale provider read cannot resolve the warning');
  await update('dated',Date.now()-1000,{decisionAt:Date.now()-5000});
  assert.equal(dateAlert.read,true,'a provider-dated approval resolves the current session warning');
  assert.equal(unrelatedAlert.read,false,'an unrelated session warning is not changed');
  assert.equal(booking.verificationExpiresAt,booking.idVerifiedAt+90*86400000);
  assert.equal(approvalNotices().length, 1, 'recovering the provider decision time sends the approval notice');
  assert.equal(confirmations().length, 1, 'recovering the provider decision time wakes guarded confirmation');
  const other = harness.put('bookings',{status:'pending_verification',verificationProvider:'didit',diditSessionId:'retry-session',idVerifyStatus:'processing',guestEmail:'retry@example.invalid',lineItems:[]});
  const request = {bookingId:other._id,sessionId:'retry-session',eventId:'undated',eventAt:Date.now()-3000,status:'verified',providerStatus:'Approved',checks:{identity:'approved',selfie:'approved',address:'approved'},personKey:'b'.repeat(64),poaPostcodes:[]};
  await bookings.setDiditResult.handler(ctx,request);
  const superseded = (harness.tables.get('admin_notifications')??[]).find(row=>row.bookingId===other._id&&row.title==='Verification date needs checking');
  await bookings.setDiditResult.handler(ctx,{...request,eventId:'retry',eventAt:Date.now()-2000,status:'requires_input',providerStatus:'Resubmitted',checks:{identity:'requires_input',selfie:'approved',address:'approved'}});
  assert.equal(superseded.read,true,'resubmission supersedes the old approval and its warning');
  console.log('PASS Didit decision date warning recovery');
})().catch(error=>{console.error(error);process.exitCode=1;});
