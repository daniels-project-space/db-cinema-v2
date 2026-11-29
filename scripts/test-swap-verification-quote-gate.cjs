const assert = require('node:assert/strict');
const { load, db, put, setMock } = require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN = 'swap-gate-owner';
process.env.RENTAL_ITEM_SWAP_ENABLED = 'true';
process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL = 'true';
setMock('./lib/rentalSwapAuthority', { assertSwapAuthorityAvailable:()=>{}, swapAuthorityAvailable:()=>true });
setMock('./lib/shared_stock_sync', { assertFreshSharedStock:async()=>{} });
const state = load('convex/rentalSwapState.ts');
const now = Date.now(), day = Math.floor(now / 86400000) * 86400000 + 14 * 86400000;
const booking = put('bookings',{status:'confirmed',paidConfirmedAt:now-1000,verificationProvider:'didit',idVerificationSource:'didit',idVerifyStatus:'verified',idVerifiedAt:now-1000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[{listingId:'fixture',title:'Fixture',qty:1,start:day,end:day,pickupTime:'09:00',returnTime:'18:00',lineTotal:10}]});
const ctx = {db,scheduler:{runAfter:async()=>{}}};
const single = {token:process.env.ADMIN_TOKEN,bookingId:booking._id,lineIndex:4,newListingId:'replacement'};
const basket = {token:process.env.ADMIN_TOKEN,bookingId:booking._id,changes:[{lineIndex:4,action:'remove'}]};
(async()=>{
  await assert.rejects(state.preview.handler(ctx,single),/Choose an item/, 'a properly verified fixture reaches item validation');
  for (const patch of [{paidConfirmedAt:undefined},{idVerifyStatus:'requires_input'},{verificationChecks:{identity:'approved',selfie:'approved',address:'waiting'}},{idVerifiedAt:now-91*86400000}]) {
    const before={...booking};Object.assign(booking,patch);
    await assert.rejects(state.preview.handler(ctx,single),/Payment and current verification covering pickup/, 'single-item quotes fail closed');
    const combined=await state.previewBasketForAdmin.handler(ctx,basket);assert.equal(combined.ok,false,'basket quotes fail closed');
    Object.assign(booking,before);
  }
  console.log('Swap quote gates: paid verification at pickup is required for single and basket changes.');
})().catch(error=>{console.error(error);process.exitCode=1;});
