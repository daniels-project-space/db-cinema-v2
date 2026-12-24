const assert = require('node:assert/strict');
const {load, db, put} = require('./lib/rentalTestHarness.cjs');
const {authorizeCheckoutRetryExposure, assertRenterExposure} = load('convex/lib/rentalExposure.ts');
const account = put('accounts',{email:'renter@example.invalid'});
const listing = put('listings',{depositAmount:7000});
const day = Math.floor(Date.now()/86400000)*86400000 + 14*86400000;
const lines = [{listingId:listing._id,start:day,end:day,qty:1}];
const checkout = {accountId:account._id,customerEmail:account.email,agreementRequestId:'retry-exposure-request-0001',lineItems:lines};
const fingerprint = load('shared/rentalAgreement.ts').agreementRequestFingerprint(checkout);
const booking = put('bookings',{accountId:account._id,guestEmail:account.email,status:'pending_payment',agreementRequestId:checkout.agreementRequestId,agreementRequestFingerprint:fingerprint,lineItems:lines});
const renter = {accountId:account._id,customerEmail:account.email,status:'pending_payment',lineItems:lines};
const ctx={db};
(async()=>{
  assert.equal((await assertRenterExposure(ctx,renter)).peakPence,700000,"an unpaid pending checkout does not reserve renter exposure");
  await db.patch(booking._id,{checkoutPaidAt:Date.now()});
  await assert.rejects(assertRenterExposure(ctx,renter),/£12,000.*limit/i,'An ordinary sibling caller cannot omit the pending booking');
  for (const untrusted of [booking._id, {}, null])
    await assert.rejects(assertRenterExposure(ctx,renter,lines,undefined,undefined,untrusted),/invalid checkout retry exposure/i,'Raw IDs and forged objects cannot exclude a booking');
  await assert.rejects(authorizeCheckoutRetryExposure(ctx,'bookings-other',checkout),/checkout retry needs review/i);
  for (const changed of [{agreementRequestId:'other-request'}, {customerEmail:'other@example.invalid'}, {accountId:'accounts-other'}, {lineItems:[{...lines[0],qty:2}]}])
    await assert.rejects(authorizeCheckoutRetryExposure(ctx,booking._id,{...checkout,...changed}),/checkout retry needs review/i);
  await db.patch(booking._id,{basketLeaseId:'lease-owned'});
  await assert.rejects(authorizeCheckoutRetryExposure(ctx,booking._id,checkout),/another basket session/i,'Direct exposure callers cannot omit an existing basket lease');
  await db.patch(booking._id,{basketLeaseId:undefined});
  const capability=await authorizeCheckoutRetryExposure(ctx,booking._id,checkout);
  assert.equal((await assertRenterExposure(ctx,renter,lines,undefined,undefined,capability)).peakPence,700000);
  await assert.rejects(assertRenterExposure({db},renter,lines,undefined,undefined,capability),/invalid checkout retry exposure/i,'Capabilities belong to their transaction context');
  await assert.rejects(assertRenterExposure(ctx,{...renter,customerEmail:'other@example.invalid'},lines,undefined,undefined,capability),/invalid checkout retry exposure/i);
  await assert.rejects(assertRenterExposure(ctx,renter,[{...lines[0],qty:2}],undefined,undefined,capability),/invalid checkout retry exposure/i);
  const other=put('bookings',{accountId:account._id,guestEmail:account.email,status:'confirmed',lineItems:lines});
  await assert.rejects(assertRenterExposure(ctx,renter,lines,undefined,undefined,capability),/£12,000.*limit/i,'A different overlapping booking always remains in the calculation');
  await db.patch(other._id,{status:'returned'});
  await db.patch(booking._id,{status:'confirmed'});
  await assert.rejects(authorizeCheckoutRetryExposure(ctx,booking._id,checkout),/checkout retry needs review/i,'Completed bookings cannot acquire a retry exclusion');
  console.log('PASS checkout exposure retry: authenticated transaction-bound exclusion and sibling-path protections');
})().catch(error=>{console.error(error);process.exitCode=1});
