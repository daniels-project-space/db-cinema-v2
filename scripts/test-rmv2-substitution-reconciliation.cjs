const assert = require('node:assert/strict');
const {load,db,put} = require('./lib/rentalTestHarness.cjs');
process.env.ADMIN_TOKEN = 'reconciliation-fixture';
const feeds = load('convex/rmv2_sync.ts');
const {stockWindow} = load('convex/lib/stockWindows.ts');

(async () => {
  const unit = put('inventory_units',{name:'Lens',rmv2ItemId:'master-lens',quantityOwned:1});
  const listing = put('listings',{title:'Kit',components:[{inventoryUnitId:unit._id,qty:1}]});
  const start = Date.UTC(2030,0,2), end = Date.UTC(2030,0,3);
  const allocation = {version:'component-allocation-v1',id:'quote',replacementValuePence:10000,components:[{inventoryUnitId:unit._id,qty:1}],substitution:{originalName:'Old lens',replacementName:'New lens',priceAdjustmentPence:500,weightGrams:800}};
  const line = {listingId:listing._id,title:'Kit',start,end,qty:1,pickupTime:'10:00',returnTime:'15:00',physicalAllocation:allocation};
  const snapshot = {format:1,version:'fixture',acceptedAt:1,signer:'Renter',documents:[{kind:'rental-agreement',version:'fixture',text:{sections:[]}}],particulars:{timeZone:'Europe/London',lineItems:[line]}};
  const booking = put('bookings',{status:'confirmed',lineItems:[line],agreementSnapshot:JSON.stringify(snapshot)});
  const row = put('reservations',{bookingId:booking._id,listingId:listing._id,inventoryUnitId:unit._id,qty:1,source:'site',status:'confirmed',...stockWindow(line,true)});
  const other = put('bookings',{status:'confirmed',lineItems:[{listingId:listing._id,title:'Other kit',start,end,qty:1}]});
  const projections = async () => [
    await feeds.forRmv2SyncOne.handler({db},{bookingId:booking._id}),
    await feeds.forRmv2SyncBooking.handler({db},{token:process.env.ADMIN_TOKEN,bookingId:booking._id}),
    (await feeds.forRmv2Sync.handler({db},{token:process.env.ADMIN_TOKEN})).bookings.find(item=>item.id===booking._id),
    (await feeds.forRmv2SyncPage.handler({db},{token:process.env.ADMIN_TOKEN,paginationOpts:{cursor:null,numItems:100}})).bookings.find(item=>item.id===booking._id),
  ];
  for (const projection of await projections()) {
    assert.equal(projection.stockReconciliation,undefined,'A signed, exact allocation stays eligible for the normal flow');
    assert.equal(projection.lineItems[0].title,'Kit · New lens instead of Old lens','Every Manager feed identifies the actual substitution for handover');
  }
  const ordinary = {...line}; delete ordinary.physicalAllocation;
  for (const lines of [[line,ordinary],[ordinary,line]]) {
    const projected = feeds.mapBookingForSync({...booking,lineItems:lines},new Map([[String(listing._id),listing]]),new Map([[String(unit._id),unit]]),new Map());
    assert.deepEqual(projected.lineItems.map(item=>item.title),lines.map(item=>item.physicalAllocation?'Kit · New lens instead of Old lens':'Kit'),
      'An ordinary duplicate never inherits its sibling’s substitution label');
  }
  await db.patch(row._id,{qty:2});
  const mismatched = await projections();
  for (const projection of mismatched) {
    assert.equal(projection.stockReconciliation,'needs_review','Every feed identifies a mismatched physical allocation');
    assert.equal(projection.physicalReservations[0].qty,2,'The evidence is retained rather than rewritten or represented as empty');
    assert.match(projection.stockReviewFingerprint,/^[a-f0-9]{64}$/);
    assert.equal(projection.stockReviewFingerprint,mismatched[0].stockReviewFingerprint,'All feeds bind identical evidence');
  }
  await db.patch(row._id,{qty:1,status:'cancelled'});
  for (const projection of await projections()) {
    assert.equal(projection.stockReconciliation,'needs_review','A missing saved reservation is never treated as reconciled');
    assert.notEqual(projection.stockReviewFingerprint,mismatched[0].stockReviewFingerprint,'Changed ledger changes the evidence fingerprint');
  }
  await db.patch(row._id,{status:'confirmed'});
  const stripped = {...line}; delete stripped.physicalAllocation;
  await db.patch(booking._id,{lineItems:[stripped]});
  for (const projection of await projections()) assert.equal(projection.stockReconciliation,'needs_review','Stripping the allocation does not erase signed substitution evidence');
  await db.patch(booking._id,{lineItems:[line]});
  const page = await feeds.forRmv2SyncPage.handler({db},{token:process.env.ADMIN_TOKEN,paginationOpts:{cursor:null,numItems:100}});
  assert(page.bookings.some(item=>item.id===other._id),'An affected booking does not suppress other page records');
  await db.patch(row._id,{qty:1,status:'hold'});
  await db.patch(booking._id,{status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'processing',checkoutPaidAt:123456,stripeCheckoutSessionId:'cs_fixture',stripePaymentIntentId:'pi_fixture'});
  for (const projection of await projections()) assert.equal(projection.stockReconciliation,undefined,'A matching paid pending hold is reconciled as stock');
  await db.patch(row._id,{qty:2});
  for (const projection of await projections()) assert.equal(projection.stockReconciliation,'needs_review','Every feed reports an inconsistent paid pending hold');
  console.log('PASS substituted rental reconciliation across all four feed handlers; synthetic records only');
})().catch(error=>{console.error(error);process.exitCode=1});
