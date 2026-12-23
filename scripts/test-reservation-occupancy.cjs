const assert = require('node:assert/strict');
require('node:child_process').execFileSync(process.execPath,[require('node:path').join(__dirname,'test-legacy-duplicate-reservation-windows.cjs')],{stdio:'inherit'});
const { load, db, put, tables, putFreshSharedStock } = require('./lib/rentalTestHarness.cjs');
const availability = load('convex/availability.ts'), replacements = load('convex/cartReplacements.ts');
const { assertRentalInventory, RentalCapacityConflictError, RentalInventoryUnavailableError } = load('convex/lib/rentalInventory.ts');
const { reservationOccupancy } = load('convex/lib/reservationOccupancy.ts');
const bookings = load('convex/bookings.ts'), sync = load('convex/sync.ts');
const realNow = Date.now, realFetch = global.fetch;
process.env.RMV2_WEBHOOK_URL='https://fixture-manager.convex.site/dbcinema/booking-sync';process.env.RMV2_WEBHOOK_SECRET='fixture-read-service';
const now = Date.UTC(2026, 9, 8, 12), day = 86400000, start = Math.floor((now + 90 * day)/day)*day, end = start + day;
Date.now = () => now;
putFreshSharedStock();
const ctx = { db, scheduler: { runAfter: async () => {} } }, owned = put('inventory_units', { name: 'Owned camera', quantityOwned: 1, rmv2ItemId: 'master-camera' });
const camera = put('listings', { title: 'Sony FX3 body', slug: 'sony-fx3', category: 'Cameras', itemType: 'camera-body', active: true, components: [{ inventoryUnitId: owned._id, qty: 1 }], pricing: { daily: 40 }, depositAmount: 1000 });
const lines = [{ listingId: camera._id, qty: 1, start, end }];
const proposed = put('bookings', { status: 'pending_payment', lineItems: lines });
const marketing = put('listings', { ...camera, _id: 'marketing-camera', title: 'Sony FX6 camera body', marketingOnly: true });
const requested = [{ key: 'replacement', listingId: marketing._id, start, end }];
async function blocked() {
  assert.equal((await availability.forListing.handler(ctx, { listingId: camera._id, start, end })).available, 0);
  assert.equal((await availability.forCart.handler(ctx, { items: lines }))[camera._id].ok, false);
  await assert.rejects(() => assertRentalInventory(ctx, lines), /already reserved/);
  await assert.rejects(() => bookings.placeHolds.handler(ctx, { bookingId: proposed._id, ttlMs: 60000 }), /already reserved/);
  assert.equal((await replacements.forCart.handler(ctx, { items: requested })).results.replacement.length, 0);
}
(async () => {
  try {
    const out = put('reservations', { inventoryUnitId: owned._id, start: now - 40 * day, end: now - 30 * day, qty: 1, status: 'active' });
    const plannedEnd = out.end;
    assert.equal((await availability.forCart.handler(ctx,{items:lines}))[camera._id].ok,true,'Availability returns after the booked period even while custody awaits review');
    await assertRentalInventory(ctx,lines);
    assert.equal(out.status,'active','Forecast availability must not record a physical return');
    assert.equal(out.end, plannedEnd, 'Stock checks must not rewrite a booked return date');
    assert.equal((await availability.forListing.handler(ctx,{listingId:camera._id,start:Math.floor(out.start/day)*day,end:Math.floor(out.end/day)*day})).available,0,'The same hire remains unavailable within its booked period');
    out.status = 'returned';
    assert.equal((await availability.forListing.handler(ctx, { listingId: camera._id, start, end })).available, 1);
    for (const pair of [
      {pickupTime:'9am',returnTime:'17:00'},
      {pickupTime:'18:00',returnTime:'17:00',end:start},
      {pickupTime:'26:10',returnTime:'17:00'},
    ]) {
      const request = {listingId:camera._id,start,end,...pair};
      if (pair.pickupTime === '9am' || pair.pickupTime === '26:10') {
        await assert.rejects(() => availability.forListing.handler(ctx,request), /Invalid rental time/,
          'Malformed clocks report an invalid-time error rather than falsely reporting no stock');
      } else {
        const listing = await availability.forListing.handler(ctx,request);
        assert.equal(listing.available,0,'A valid clock pair in invalid order cannot be available');
      }
      assert.equal((await availability.forCartLines.handler(ctx,{items:[request]})).lines[0].ok,false);
    }
    assert.equal((await replacements.forCart.handler(ctx, { items: requested })).results.replacement[0].listingId, camera._id);
    const pending = put('bookings', { status: 'pending_payment', lineItems: lines });
    const hold = put('reservations', { inventoryUnitId: owned._id, bookingId: pending._id, start, end, qty: 1, status: 'hold', holdExpiresAt: now - 1 });
    const otherPending = put('bookings', { status: 'pending_payment', lineItems: lines });
    const otherHold = put('reservations', { inventoryUnitId: owned._id, bookingId: otherPending._id, start, end, qty: 1, status: 'hold', holdExpiresAt: now + 60000 });
    assert.equal((await availability.forListing.handler(ctx, { listingId: camera._id, start, end })).available, 1, 'Neither stale nor fresh baskets reserve stock');
    assert.equal((await availability.forCart.handler(ctx, { items: lines }))[camera._id].ok, true, 'Another renter can still add equipment held in an unpaid basket');
    await assertRentalInventory(ctx, lines);
    assert.equal((await replacements.forCart.handler(ctx, { items: requested })).results.replacement[0].listingId, camera._id, 'Unpaid baskets do not hide replacement stock');
    pending.status = 'pending_verification'; hold.holdExpiresAt = now + 60000;
    assert.equal((await availability.forListing.handler(ctx, { listingId: camera._id, start, end })).available, 1, 'An unpaid rental awaiting verification does not reserve stock');
    assert.equal((await availability.forCart.handler(ctx, { items: lines }))[camera._id].ok, true, 'An unpaid verification hold remains advisory');
    await assertRentalInventory(ctx, lines);
    const calendarMonth = Date.UTC(new Date(start).getUTCFullYear(),new Date(start).getUTCMonth(),1);
    const pickupDate = new Date(start).toISOString().slice(0,10);
    const availabilitySurfaces = async () => {
      const pair = {pickupTime:'09:00',returnTime:'17:00'};
      const dated = lines.map(line=>({...line,...pair}));
      const local = await availability.forCartLines.handler(ctx,{items:dated});
      const picker = await availability.forTimeSlots.handler(ctx,{listingId:camera._id,start,end,items:[]});
      const calendar = await availability.forCalendar.handler(ctx,{listingId:camera._id,monthStart:calendarMonth,items:[]});
      const next = await availability.nextAvailableForCart.handler(ctx,{items:dated,lineIndices:[0]});
      return [local.lines[0].ok,picker.validPairs.length>0,calendar[pickupDate].ok,next[0].currentlyAvailable];
    };
    assert.deepEqual(await availabilitySurfaces(),[true,true,true,true],'Unpaid holds remain advisory across the checkout stock surfaces');
    pending.checkoutPaidAt = now - 1;
    assert.deepEqual(await availabilitySurfaces(),[false,false,false,false],'Payment pending verification reserves stock across the checkout stock surfaces');
    assert.equal((await availability.forListing.handler(ctx, { listingId: camera._id, start, end })).available, 0, 'A paid rental awaiting verification reserves stock');
    assert.equal((await availability.forCart.handler(ctx, { items: lines }))[camera._id].ok, false, 'The shared cart checker respects a paid verification hold');
    await assert.rejects(() => assertRentalInventory(ctx, lines), error => error instanceof RentalCapacityConflictError && error instanceof RentalInventoryUnavailableError && /already reserved/.test(error.message), 'Only proven capacity overage receives the typed conflict while preserving existing unavailable-error consumers');
    assert.equal((await replacements.forCart.handler(ctx, { items: requested })).results.replacement.length, 0, 'Paid pending verification cannot be offered as replacement stock');
    delete pending.checkoutPaidAt;
    assert.equal((await availability.forListing.handler(ctx, { listingId: camera._id, start, end })).available, 1, 'Removing the payment attestation restores advisory availability');
    await assertRentalInventory(ctx, lines);
    pending.status = 'confirmed'; hold.status = 'confirmed';
    await blocked();
    pending.status = 'pending_payment'; hold.status = 'cancelled'; otherPending.status = 'cancelled'; otherHold.status = 'cancelled';
    const pendingChange = put('booking_change_requests',{bookingId:pending._id,type:'extend',status:'awaiting_payment'});
    const pendingAmendment = put('reservations',{inventoryUnitId:owned._id,bookingId:pending._id,extensionRequestId:pendingChange._id,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
    await blocked();
    await bookings.releaseExpiredHolds.handler(ctx,{});
    assert(await db.get(pendingAmendment._id),'unresolved amendment on a pending booking remains reserved');
    pendingChange.status='expired';
    assert.equal((await availability.forCart.handler(ctx,{items:lines}))[camera._id].ok,true,'provider-attested expiry releases the amendment');
    await bookings.releaseExpiredHolds.handler(ctx,{});
    assert.equal(await db.get(pendingAmendment._id),null);
    const unknownPending = put('reservations',{inventoryUnitId:owned._id,bookingId:pending._id,externalRef:'',start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
    await blocked();
    await bookings.releaseExpiredHolds.handler(ctx,{});
    assert(await db.get(unknownPending._id),'an ambiguous amendment binding cannot be mistaken for an unpaid basket');
    unknownPending.status='cancelled'; pending.status = 'cancelled';
    assert.equal((await availability.forCart.handler(ctx, { items: lines }))[camera._id].ok, true, 'A terminal reconciled payment releases an expired hold');
    await assertRentalInventory(ctx, lines); hold.status = 'cancelled';
    const parent=put('bookings',{status:'confirmed'});
    const extension=put('booking_change_requests',{bookingId:parent._id,type:'extend',status:'approved'});
    const amendment=put('reservations',{inventoryUnitId:owned._id,bookingId:parent._id,extensionRequestId:extension._id,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
    for(const status of ['approved','awaiting_payment','refund_pending','pending','unknown']){
      extension.status=status;await blocked();await bookings.releaseExpiredHolds.handler(ctx,{});assert(await db.get(amendment._id),'Unresolved extension survives cleanup: '+status);
    }
    extension.status='expired';assert.equal((await availability.forCart.handler(ctx,{items:lines}))[camera._id].ok,true);await bookings.releaseExpiredHolds.handler(ctx,{});assert.equal(await db.get(amendment._id),null,'Provider-attested terminal extension permits cleanup');
    const earlyClosedExtension=put('booking_change_requests',{bookingId:parent._id,type:'extend',status:'awaiting_payment'});
    const earlyClosedHold=put('reservations',{inventoryUnitId:owned._id,bookingId:parent._id,extensionRequestId:earlyClosedExtension._id,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now+60000});
    await blocked();
    earlyClosedExtension.status='refunded';
    assert.deepEqual(await availabilitySurfaces(),[true,true,true,true],'A reconciled amendment releases availability even before the original hold expires');
    await assertRentalInventory(ctx,lines);
    assert.equal((await replacements.forCart.handler(ctx,{items:requested})).results.replacement[0].listingId,camera._id);
    assert.equal((await db.get(earlyClosedHold._id)).status,'hold','Availability checks do not modify historical reservation rows');
    earlyClosedHold.status='cancelled';
    const addition=put('rental_additions',{bookingId:parent._id,status:'prepared'});
    const added=put('reservations',{inventoryUnitId:owned._id,bookingId:parent._id,externalRef:`addition:${addition._id}`,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
    for(const status of ['prepared','awaiting_payment','paid','refund_pending','unknown']){
      addition.status=status;await blocked();await bookings.releaseExpiredHolds.handler(ctx,{});assert(await db.get(added._id),'Unresolved addition survives cleanup: '+status);
    }
    addition.status='refunded';assert.equal((await availability.forCart.handler(ctx,{items:lines}))[camera._id].ok,true);await bookings.releaseExpiredHolds.handler(ctx,{});assert.equal(await db.get(added._id),null);
    for (const status of ['expired','refunded']) {
      const swap=put('rental_item_swaps',{bookingId:parent._id,status});
      const swapHold=put('reservations',{inventoryUnitId:owned._id,bookingId:parent._id,externalRef:`swap:${swap._id}`,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
      put('swap_stock_operations',{swapId:swap._id,operation:'acquire',state:'confirmed',receipt:{requestId:`upstream-${swap._id}`,fingerprint:'original'}});
      await blocked();await bookings.releaseExpiredHolds.handler(ctx,{});assert(await db.get(swapHold._id),'terminal swap does not release stock without the manager release acknowledgement');
      const release=put('swap_stock_operations',{swapId:swap._id,operation:status==='refunded'?'releaseCompensated':'releasePrepared',state:'confirmed',request:{args:{id:`upstream-${swap._id}`,fingerprint:'wrong'}},receipt:{state:status==='refunded'?'compensated_released':'released',replayed:false}});
      await blocked();await bookings.releaseExpiredHolds.handler(ctx,{});assert(await db.get(swapHold._id),'mismatched manager release evidence preserves the hold');
      release.request.args.fingerprint='original';
      assert.equal((await availability.forCart.handler(ctx,{items:lines}))[camera._id].ok,true,'only a matching terminal stock release restores availability');
      await bookings.releaseExpiredHolds.handler(ctx,{});assert.equal(await db.get(swapHold._id),null,'matching release evidence permits hold cleanup');
    }
    const terminalExtension=put('booking_change_requests',{bookingId:parent._id,type:'extend',status:'expired'});
    const legacyApplied=put('rental_item_swaps',{bookingId:parent._id,status:'applied'});
    const foreignTable=put('rental_additions',{bookingId:parent._id,status:'expired'});
    for (const binding of [
      {externalRef:'unrecognized:legacy'},
      {externalRef:''},
      {externalRef:'swap:'},
      {externalRef:`swap:${foreignTable._id}`},
      {extensionRequestId:terminalExtension._id,externalRef:'unrecognized:legacy'},
      {externalRef:`swap:${legacyApplied._id}`},
    ]) {
      const uncertain=put('reservations',{inventoryUnitId:owned._id,bookingId:parent._id,...binding,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
      await blocked();await bookings.releaseExpiredHolds.handler(ctx,{});
      assert(await db.get(uncertain._id),'unknown, conflicting or stale-applied bindings remain occupied for review');
      uncertain.status='cancelled';
    }
    const orphan=put('reservations',{inventoryUnitId:owned._id,bookingId:parent._id,extensionRequestId:'missing-request',start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
    await blocked();await bookings.releaseExpiredHolds.handler(ctx,{});assert(await db.get(orphan._id),'Unknown binding requires reconciliation instead of stock release');orphan.status='cancelled';
    const foreign=put('booking_change_requests',{bookingId:'other-booking',type:'extend',status:'refunded'});
    const wrong=put('reservations',{inventoryUnitId:owned._id,bookingId:parent._id,extensionRequestId:foreign._id,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
    await blocked();await bookings.releaseExpiredHolds.handler(ctx,{});assert(await db.get(wrong._id),'Another rental\'s terminal amendment cannot free this reservation');wrong.status='cancelled';
    for (const bookingId of [undefined,'bookings-missing']) {
      const orphanBase=put('reservations',{inventoryUnitId:owned._id,...(bookingId?{bookingId}:{}),start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
      await blocked();await bookings.releaseExpiredHolds.handler(ctx,{});
      assert(await db.get(orphanBase._id),'a site hold with missing booking evidence remains occupied until reconciled');
      await blocked();orphanBase.status='cancelled';
    }
    const cancelledParent=put('bookings',{status:'cancelled',cancelledAt:now-1});
    const cancelledBase=put('reservations',{inventoryUnitId:owned._id,bookingId:cancelledParent._id,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
    assert.equal(await reservationOccupancy(ctx,cancelledBase),null,'a cancelled base rental no longer occupies stock');
    const oldConfirmed=put('reservations',{...cancelledBase,_id:'old-confirmed-stock',status:'confirmed',endExclusive:true});
    assert.deepEqual(await availabilitySurfaces(),[true,true,true,true],'A cancelled direct rental with a stale confirmed base row no longer occupies stock');
    await assertRentalInventory(ctx,lines);
    assert.equal((await replacements.forCart.handler(ctx,{items:requested})).results.replacement[0].listingId,camera._id);
    assert.equal((await db.get(oldConfirmed._id)).status,'confirmed','Availability does not rewrite stock history');
    delete cancelledParent.cancelledAt;
    await blocked();
    oldConfirmed.start=now-day;
    cancelledParent.cancelledAt=now-1;
    await blocked();
    oldConfirmed.start=start;
    oldConfirmed.status='active';
    await blocked();
    oldConfirmed.status='confirmed';
    oldConfirmed.externalRef='unknown:legacy';
    await blocked();
    delete oldConfirmed.externalRef;
    oldConfirmed.source='hygglo';
    await blocked();
    oldConfirmed.status='cancelled';
    const returnedBooking=put('bookings',{status:'returned',returnedAt:now-1});
    const staleReturnRow=put('reservations',{inventoryUnitId:owned._id,bookingId:returnedBooking._id,start,end,qty:1,status:'active',source:'site',endExclusive:true});
    assert.deepEqual(await availabilitySurfaces(),[true,true,true,true],'A completed website return releases a stale active base row');
    await assertRentalInventory(ctx,lines);
    assert.equal((await db.get(staleReturnRow._id)).status,'active','Stock reads preserve the stale row for reconciliation');
    returnedBooking.status='active';
    await blocked();
    returnedBooking.status='returned';
    delete returnedBooking.returnedAt;
    await blocked();
    returnedBooking.returnedAt=now-1;
    staleReturnRow.externalRef='unknown:legacy';
    await blocked();
    staleReturnRow.status='returned';
    const pendingAddition=put('rental_additions',{bookingId:cancelledParent._id,status:'refund_pending'});
    const paidChange=put('reservations',{inventoryUnitId:owned._id,bookingId:cancelledParent._id,externalRef:`addition:${pendingAddition._id}`,start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
    await blocked();await bookings.releaseExpiredHolds.handler(ctx,{});assert(await db.get(paidChange._id),'cancellation cannot release a payment still awaiting refund');
    await blocked();pendingAddition.status='refunded';
    assert.equal(await reservationOccupancy(ctx,paidChange),null,'the provider-attested terminal amendment releases availability');
    await bookings.releaseExpiredHolds.handler(ctx,{});assert.equal(await db.get(paidChange._id),null,'the reconciled amendment can be cleaned up on retry');
    const unknownChange=put('reservations',{inventoryUnitId:owned._id,bookingId:cancelledParent._id,externalRef:'unknown:legacy',start,end,qty:1,status:'hold',source:'site',holdExpiresAt:now-1});
    await blocked();await bookings.releaseExpiredHolds.handler(ctx,{});assert(await db.get(unknownChange._id),'a cancelled booking cannot hide an unknown amendment binding');unknownChange.status='cancelled';
    const invalidReservation=put('reservations',{inventoryUnitId:owned._id,start,end,qty:1,status:'confirmed',source:'site'});
    for (const badQty of [0,-1,1.5,NaN,Infinity]) {
      invalidReservation.qty=badQty;
      const listing = await availability.forListing.handler(ctx,{listingId:camera._id,start,end});
      assert.equal(listing.stockStatus,'refresh_required','Single-listing availability must not interpret unreadable reservation evidence as confirmed capacity');
      const cart = await availability.forCart.handler(ctx,{items:lines});
      assert.equal(cart[camera._id].ok,null,'The basket reports uncertainty for unreadable reservation evidence');
      assert.equal(cart[camera._id].stockStatus,'refresh_required');
      await assert.rejects(()=>assertRentalInventory(ctx,lines),error=>!(error instanceof RentalCapacityConflictError)&&/reservation needs reconciliation/.test(error.message),'Malformed evidence is uncertain, never a proven capacity conflict');
    }
    invalidReservation.qty=1;invalidReservation.end=start-1;
    await assert.rejects(()=>assertRentalInventory(ctx,lines),/reservation needs reconciliation/,'invalid historic dates cannot silently free inventory');
    invalidReservation.status='cancelled';
    assert.equal((await availability.forCart.handler(ctx,{items:lines}))[camera._id].ok,true,'a cancelled malformed row does not block a valid rental');
    const farStart = start + 140 * day, farEnd = farStart + day;
    const distantInvalidQuantity = put('reservations',{inventoryUnitId:owned._id,start:farStart,end:farEnd,qty:0,status:'confirmed',source:'site'});
    assert.deepEqual(await availabilitySurfaces(),[true,true,true,true],'Unreadable quantities outside the requested and search windows do not invalidate those windows');
    await assertRentalInventory(ctx,lines);
    assert.equal((await replacements.forCart.handler(ctx,{items:requested})).results.replacement[0].listingId,camera._id);
    assert.equal((await availability.forListing.handler(ctx,{listingId:camera._id,start:farStart,end:farEnd})).stockStatus,'refresh_required');
    await assert.rejects(()=>assertRentalInventory(ctx,[{...lines[0],start:farStart,end:farEnd}]),/reservation needs reconciliation/);
    distantInvalidQuantity.status='cancelled';
    const nearbyStart = start + 7 * day;
    const nearbyInvalidQuantity = put('reservations',{inventoryUnitId:owned._id,start:nearbyStart,end:nearbyStart+day,qty:0,status:'confirmed',source:'site'});
    const sharedStock = tables.get('rmv2_sync_state').find(row => row.key === 'shared-stock-v1');
    const preciseCursor = sharedStock.cursor;
    for (const version of [1,2]) {
      sharedStock.cursor = JSON.stringify({...JSON.parse(preciseCursor),version});
      const calendarArgs = {listingId:camera._id,monthStart:calendarMonth,items:[]};
      const calendar = await availability.forCalendar.handler(ctx,calendarArgs);
      assert.equal(calendar[pickupDate].ok,true,'A locally malformed reservation only affects potentially overlapping calendar days');
      assert.equal(calendar[new Date(nearbyStart).toISOString().slice(0,10)].stockStatus,'refresh_required');
      const rangedCalendar = await availability.forCalendar.handler(ctx,{...calendarArgs,rangeStart:start});
      assert.equal(rangedCalendar[new Date(nearbyStart+3*day).toISOString().slice(0,10)].stockStatus,'refresh_required','A requested hire spanning the uncertain stock remains blocked');
    }
    sharedStock.cursor = preciseCursor;
    nearbyInvalidQuantity.status='cancelled';
    const upstream={version:1,checkedAt:now+1,units:[{masterItemId:'master-camera',active:true,quantityOwned:1,windows:[{start:Date.parse('2026-08-01'),end:Date.parse('9999-12-31'),qty:1}]}]};
    global.fetch = async (_url, options) => ({ ok: true, json: async () => ({ protocolVersion: 1, path: JSON.parse(options.body).path, status: 'success', value: [upstream] }) });
    const result = await sync.syncHyggloReservations.handler({ ...ctx, runMutation: async (_ref, args) => sync.applySharedStock.handler(ctx, args) }, {});
    assert.equal(result.mirrored, 1);
    const mirrored = tables.get('reservations').find(r => r.source === 'hygglo');
    assert.equal(mirrored.status, 'confirmed'); assert.equal(mirrored.endExclusive,true);
    await blocked();
    upstream.units[0].windows=[];upstream.checkedAt=now+2;
    assert.equal((await sync.syncHyggloReservations.handler({ ...ctx, runMutation: async (_ref, args) => sync.applySharedStock.handler(ctx, args) }, {})).mirrored, 0);
    assert.equal((await availability.forListing.handler(ctx, { listingId: camera._id, start, end })).available, 1);
    console.log('PASS actual occupancy/feed/cart/replacement/hold handlers: booked-period availability restores without changing custody or settlement, planned dates intact, unresolved payment TTL retained, reconciled return/payment release and canonical shared-source release.');
  } finally { Date.now = realNow; global.fetch = realFetch; }
})().catch(error => { console.error(error); process.exitCode = 1; });
