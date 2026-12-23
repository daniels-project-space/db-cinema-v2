const assert = require('node:assert/strict');
const h = require('./lib/rentalTestHarness.cjs');
Object.assign(process.env, {
  ADMIN_TOKEN:'fixture-admin', DBCINEMA_DATE_STOCK_TRANSFER_ENABLED:'true', DBCINEMA_PAID_DATE_RECOVERY_ENABLED:'true',
  SHARED_STOCK_AUTHORITY_READY:'enabled', SHARED_STOCK_BRIDGE_EXPERIMENTAL:'true', RMV2_OUTBOUND_ENABLED:'true',
  RMV2_WEBHOOK_URL:'https://fixture-manager.convex.site/dbcinema/booking-sync', RMV2_WEBHOOK_SECRET:'fixture-booking-sync',
  SHARED_STOCK_WEBSITE_SECRET:'fixture-shared-stock-secret-over-32',
});
const ops=h.load('convex/rentalOperations.ts');
const {stockAllocationFingerprint}=h.load('convex/lib/rentalAllocation.ts');
const {paidPendingStockFingerprint}=h.load('convex/lib/paidPendingStockItems.ts');
const day=86400000, start=(Math.floor(Date.now()/day)+10)*day;
const account=h.put('accounts',{email:'recovery@example.invalid',emailVerifiedAt:Date.now()});
const unit=h.put('inventory_units',{name:'Camera',quantityOwned:3,rmv2ItemId:'items:1'});
const listing=h.put('listings',{title:'Camera kit',active:true,depositAmount:10,components:[{inventoryUnitId:unit._id,qty:1}]});
const paidAt=Date.now()-2000, verifiedAt=Date.now()-1000;
const booking=h.put('bookings',{accountId:account._id,guestEmail:account.email,status:'pending_verification',
  pickupTime:'10:00',returnTime:'18:00',lineItems:[{listingId:listing._id,title:listing.title,start,end:start+day,qty:1,lineTotal:50}],
  subtotal:50,total:50,rmv2Revision:4,rmv2DeliveredRevision:3,rmv2SyncStatus:'attention',cancellationPolicyStart:start,
  verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:verifiedAt,diditDecisionAt:verifiedAt,
  verificationExpiresAt:start+5*day,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},currency:'GBP',
  checkoutPaidAt:paidAt,checkoutPaymentAmountPence:5000,checkoutPaymentCurrency:'GBP',checkoutPaymentStatus:'paid',
  stripeCheckoutSessionId:'cs_paid_recovery',stripePaymentIntentId:'pi_paid_recovery'});
const hold=h.put('reservations',{bookingId:booking._id,inventoryUnitId:unit._id,listingId:listing._id,start,end:start+day,qty:1,source:'site',status:'hold'});
booking.stockHoldFingerprint=stockAllocationFingerprint(booking,[hold]);
// Manager acquired the same physical unit on the old dates before the website changed dates.
const oldItems=[{itemId:'items:1',start:start-day*10,returnAt:start-day*9,quantity:1}];
const claim=h.put('booking_stock_claims',{bookingId:booking._id,sessionId:booking.stripeCheckoutSessionId,paymentIntentId:booking.stripePaymentIntentId,
  state:'executed',managerRequestId:`booking_${booking._id}`,items:oldItems,fingerprint:paidPendingStockFingerprint(oldItems),attempts:0,createdAt:paidAt,updatedAt:paidAt});
h.put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',lastSyncedAt:Date.now(),cursor:JSON.stringify({checkedAt:Date.now()})});
const jobs=[];
const ctx={db:h.db,scheduler:{runAfter:async (...args)=>jobs.push(args)},
  runQuery:async (ref,args)=>ops[ref.split('.')[1]].handler(ctx,args),
  runMutation:async (ref,args)=>ops[ref.split('.')[1]].handler(ctx,args)};
const priorFetch=global.fetch;
(async()=>{
  const args={token:process.env.ADMIN_TOKEN,bookingId:booking._id};
  await assert.rejects(ops.recoverPaidDateStock.handler(ctx,{...args,token:'wrong'}));
  global.fetch=async()=>new Response('x'.repeat(200001));
  await assert.rejects(ops.recoverPaidDateStock.handler(ctx,args),/evidence could not be verified/);
  global.fetch=async()=>new Response('{bad json');
  await assert.rejects(ops.recoverPaidDateStock.handler(ctx,args),/evidence could not be verified/);
  let evidence;
  global.fetch=async (url,options)=>{
    assert.equal(new URL(url).pathname,'/dbcinema/paid-date-recovery-inspect');
    const body=JSON.parse(options.body), oldWindows=[{itemId:'items:1',start:oldItems[0].start,end:oldItems[0].returnAt+3600000,quantity:1}];
    if(process.env.DBC_RECOVERY_CONTRACT_FIXTURE) require('node:fs').writeFileSync(process.env.DBC_RECOVERY_CONTRACT_FIXTURE,JSON.stringify({inspect:body}));
    const newWindows=body.proposed.site_item_windows.map(row=>({itemId:row.item_id,start:row.start,end:row.end,quantity:row.qty}));
    const fingerprint=rows=>JSON.stringify(rows.map(r=>[r.itemId,r.start,r.end,r.quantity]));
    evidence={sourceRevision:3,sourceClaimFingerprint:body.sourceClaimFingerprint,oldWindows,newWindows,oldFingerprint:fingerprint(oldWindows),newFingerprint:fingerprint(newWindows)};
    return Response.json({version:1,evidence});
  };
  const result=await ops.recoverPaidDateStock.handler(ctx,args);
  assert.equal(result.status,'pending');
  const operation=h.tables.get('rental_date_stock_transfers').at(-1);
  assert.equal(operation.paidDateRecovery.managerSourceRevision,3);
  assert.equal(operation.targetRevision,5);
  assert.equal(hold.status,'hold'); assert.equal(claim.fingerprint,paidPendingStockFingerprint(oldItems));
  assert.equal(booking.status,'pending_verification'); assert.equal(booking.cancellationPolicyStart,start);
  assert(jobs.some(([,ref])=>ref==='rentalOperations.processDateStockTransfer'));
  await assert.rejects(ops.recoverPaidDateStock.handler(ctx,args));
  const {paidPendingStockItems}=h.load('convex/lib/paidPendingStockItems.ts');
  const phases=[];
  global.fetch=async (url,options)=>{
    const payload=JSON.parse(options.body).booking, transfer=payload.dateStockTransfer;
    if(process.env.DBC_RECOVERY_CONTRACT_FIXTURE) {
      const fs=require('node:fs'), file=process.env.DBC_RECOVERY_CONTRACT_FIXTURE, fixture=JSON.parse(fs.readFileSync(file,'utf8'));
      (fixture.transfers??=[]).push(payload); fs.writeFileSync(file,JSON.stringify(fixture));
    }
    assert.equal(transfer.version,4);
    assert.equal(transfer.managerSourceRevision,3);
    assert.equal(transfer.sourceClaimFingerprint,paidPendingStockFingerprint(oldItems));
    phases.push(transfer.phase);
    const state=({prepare:'prepared',commit:'committed',abort:'aborted'})[transfer.phase];
    return Response.json({ok:true,version:1,bookingId:booking._id,receivedRevision:5,
      appliedRevision:transfer.phase==='commit'?5:3,
      outcome:transfer.phase==='prepare'?'date_transfer_prepared':transfer.phase==='commit'?'applied':'date_transfer_aborted',
      dateStockTransferAcknowledgement:{version:4,state,operationId:operation.operationId,sourceRevision:4,managerSourceRevision:3,bookingRevision:5,
        paidClaimFingerprint:paidPendingStockFingerprint(paidPendingStockItems(payload.physicalReservations)),
        oldFingerprint:evidence.oldFingerprint,newFingerprint:evidence.newFingerprint}});
  };
  for(let i=0;i<4;i++) await ops.processDateStockTransfer.handler(ctx,{transferId:operation._id});
  assert.deepEqual(phases,['prepare','commit']);
  assert.equal(operation.status,'committed');
  assert.equal(hold.status,'hold'); assert.equal(booking.status,'pending_verification');
  assert.equal(booking.rmv2DeliveredRevision,5); assert.equal(booking.cancellationPolicyStart,start);
  assert.equal(claim.bookingRevision,5); assert.notEqual(claim.fingerprint,paidPendingStockFingerprint(oldItems));
  assert(jobs.some(([,ref])=>ref==='checkout.confirmAfterVerification'));
  console.log('PASS paid date recovery: authorization, bounded provider responses, legacy source evidence, staged hold and duplicate fence');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{global.fetch=priorFetch;});
