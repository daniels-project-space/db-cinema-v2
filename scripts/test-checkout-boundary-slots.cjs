const assert=require('node:assert/strict');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
const {RENTAL_TIME_SLOTS,londonRentalInstant}=load('shared/rentalWindow.ts');
const availability=load('convex/availability.ts'),ctx={db};
const day=86400000,date=Date.UTC(2030,5,8);
const unit=put('inventory_units',{name:'Shared camera',quantityOwned:1,active:true});
const listing=put('listings',{title:'Camera',active:true,components:[{inventoryUnitId:unit._id,qty:1}],unavailableDates:[]});
const checkedAt=Date.now();
const state=put('rmv2_sync_state',{key:'shared-stock-v1',status:'ok',lastSyncedAt:checkedAt,cursor:JSON.stringify({version:2,turnaroundBufferMinutes:60,checkedAt})});
const row=put('reservations',{source:'hygglo',stockWindowVersion:2,turnaroundBufferMinutes:60,inventoryUnitId:unit._id,start:londonRentalInstant(date,'12:00'),end:londonRentalInstant(date,'14:00'),qty:1,status:'cancelled',endExclusive:true});
const line=(start=date,end=date,extra={})=>({listingId:listing._id,start,end,...extra});
const slots=(items,extra={})=>availability.forCheckoutTimeSlots.handler(ctx,{items,...extra});
const has=(s,pickupTime,returnTime)=>s.validPairs.some(p=>p.pickupTime===pickupTime&&p.returnTime===returnTime);
(async()=>{
 let s=await slots([line()],{pickupTime:'21:00',returnTime:'20:00'});
 assert.deepEqual(s.pickupBoundarySlots,RENTAL_TIME_SLOTS,'No bookings: late pickup is stock-free independently of chosen return');
 assert.deepEqual(s.returnBoundarySlots,RENTAL_TIME_SLOTS,'No bookings: early return is stock-free independently of chosen pickup');
 assert.equal(s.validPairs.length,91);assert(!has(s,'21:00','20:00'));assert(has(s,'21:00','22:00'));
 assert(!s.pickupSlots.includes('21:00'),'Legacy selected-return projection remains unchanged');
 const reverse=await slots([line()],{pickupTime:'09:00',returnTime:'22:00'});assert.deepEqual(s.pickupBoundarySlots,reverse.pickupBoundarySlots);assert.deepEqual(s.returnBoundarySlots,reverse.returnBoundarySlots);assert.deepEqual(s.validPairs,reverse.validPairs);
 const individual=await availability.forTimeSlots.handler(ctx,{...line(),pickupTime:'21:00',returnTime:'20:00',items:[]});assert.deepEqual(individual.pickupBoundarySlots,RENTAL_TIME_SLOTS);assert.deepEqual(individual.returnBoundarySlots,RENTAL_TIME_SLOTS);
 const exactTimes={pickupTime:'09:30',returnTime:'12:30'};
 const exactIndividual=await availability.forTimeSlots.handler(ctx,{...line(),...exactTimes,items:[]});
 const exactShared=await slots([line()],exactTimes);
 for(const exact of [exactIndividual,exactShared]){
  assert(has(exact,'09:30','12:30'),'A known, valid exact-minute pair remains a checked option');
  assert(exact.pickupBoundarySlots.includes('09:30'));
  assert(exact.returnBoundarySlots.includes('12:30'));
 }
 assert.equal(exactIndividual.available,1,'Exact-minute checkout availability matches inventory');
 row.status='confirmed';row.start=londonRentalInstant(date-day,'09:00');row.end=londonRentalInstant(date,'18:00');
 const next=put('reservations',{...row,_id:undefined,start:londonRentalInstant(date+2*day,'16:00'),end:londonRentalInstant(date+3*day,'18:00')});
 s=await slots([line(date,date+2*day)]);assert.deepEqual(s.pickupBoundarySlots,['18:00','19:00','20:00','21:00','22:00']);assert.deepEqual(s.returnBoundarySlots,['09:00','10:00','11:00','12:00','13:00','14:00','15:00'],'Next hire16:00 requires our return no later than15:00');assert(has(s,'18:00','15:00'));assert(!has(s,'17:00','15:00'));assert(!has(s,'18:00','16:00'));

 for(const read of [args=>slots([line(date,date+2*day)],args),args=>availability.forTimeSlots.handler(ctx,{...line(date,date+2*day),...args,items:[]})]){
  const chosen=await read({pickupTime:'18:00',returnTime:'09:00'});
  assert(chosen.pickupBoundarySlots.includes('18:00'),'Previous hire ends at the buffered pickup boundary');
  assert(chosen.returnBoundarySlots.includes('09:00'),'A morning return two days later remains valid for an evening pickup');
  assert(!chosen.pickupBoundarySlots.includes('17:00'),'The actual earlier rental blocks pickup until its buffer ends');
  assert(!chosen.returnBoundarySlots.includes('16:00'),'The next scheduled pickup requires return plus the full one-hour buffer');
  if('available' in chosen)assert.equal(chosen.available,1,'Bookings before pickup and after return plus buffer do not consume this rental period');
 }
 const middle=put('reservations',{...row,_id:undefined,start:londonRentalInstant(date+day,'12:00'),end:londonRentalInstant(date+day,'14:00')});s=await slots([line(date,date+2*day)]);assert.deepEqual(s.pickupBoundarySlots,[]);assert.deepEqual(s.returnBoundarySlots,[]);assert.deepEqual(s.validPairs,[],'A booked interior window prevents every continuous rental pair');middle.status='cancelled';row.status='cancelled';next.status='cancelled';
 row.status='confirmed';row.start=londonRentalInstant(date,'12:00');row.end=londonRentalInstant(date,'14:00');s=await slots([line()]);assert(has(s,'09:00','11:00'));assert(!has(s,'09:00','15:00'),'Free endpoints cannot cross a same-day booked middle window');assert(s.pickupBoundarySlots.includes('14:00'));assert(!s.pickupBoundarySlots.includes('13:00'));assert(s.returnBoundarySlots.includes('11:00'));assert(!s.returnBoundarySlots.includes('12:00'));

 // Menus must honour the opposite selected clock, rather than another shorter pair.
 for(const read of [args=>slots([line()],args),args=>availability.forTimeSlots.handler(ctx,{...line(),...args,items:[]})]){
  const exactConflict=await read({pickupTime:'09:30',returnTime:'12:30'});
  assert(!has(exactConflict,'09:30','12:30'),'Restored exact clocks still block a pair crossing a confirmed hire');
  assert(!exactConflict.pickupBoundarySlots.includes('09:30'));
  assert(!exactConflict.returnBoundarySlots.includes('12:30'));
  const selected=await read({pickupTime:'09:00',returnTime:'18:00'});
  assert(!selected.pickupBoundarySlots.includes('09:00'),'Morning pickup cannot cross the booked middle period to the selected evening return');
  assert(!selected.returnBoundarySlots.includes('18:00'),'Evening return cannot cross the booked middle period from the selected morning pickup');
  assert(selected.pickupBoundarySlots.includes('14:00'),'Pickup after the actual earlier rental and its buffer remains selectable');
  assert(selected.returnBoundarySlots.includes('11:00'),'Return before the next rental, leaving the full buffer, remains selectable');
 }
 row.status='cancelled';
 for(const read of [args=>slots([line(date,date+2*day)],args),args=>availability.forTimeSlots.handler(ctx,{...line(date,date+2*day),...args,items:[]})]){
  const clear=await read({pickupTime:'18:00',returnTime:'09:00'});
  assert.deepEqual(clear.pickupBoundarySlots,RENTAL_TIME_SLOTS,'An uninterrupted multi-day rental has no arbitrary morning/evening stock restriction');
  assert.deepEqual(clear.returnBoundarySlots,RENTAL_TIME_SLOTS,'Return-day clocks are independent of clock order across different dates');
 }
 row.status='confirmed';
 unit.quantityOwned=2;s=await slots([line()]);assert(has(s,'09:00','15:00'),'One booked copy leaves one available');s=await slots([line(date,date,{qty:2})]);assert(!has(s,'09:00','15:00'),'Requested quantity uses shared physical capacity');listing.components.push({inventoryUnitId:unit._id,qty:1});s=await slots([line()]);assert(!has(s,'09:00','15:00'),'Duplicate BOM quantities aggregate');listing.components.pop();row.status='cancelled';
 s=await slots([line(),line()]);assert(has(s,'09:00','15:00'));unit.quantityOwned=1;s=await slots([line(),line()]);assert.deepEqual(s.validPairs,[],'Other cart lines compete for the same stock');
 const other=await availability.forTimeSlots.handler(ctx,{...line(),items:[line(date,date,{pickupTime:'09:00',returnTime:'22:00'})]});assert.deepEqual(other.validPairs,[],'Per-line masks retain other-cart allocations');
 const blockedNeighbour=put('listings',{title:'Shared camera kit with a blocked date',active:true,components:[{inventoryUnitId:unit._id,qty:1}],unavailableDates:['2030-06-08']});
 const blockedNeighbourLine=line(date,date,{listingId:blockedNeighbour._id,pickupTime:'09:00',returnTime:'22:00'});
 const checkedBasket=await availability.forCartLines.handler(ctx,{items:[line(date,date,{pickupTime:'09:00',returnTime:'12:00'}),blockedNeighbourLine]});
 assert.deepEqual(checkedBasket.lines.map(line=>line.ok),[true,false],'The blocked listing does not consume stock in basket availability');
 const availableDespiteBlocked=await availability.forTimeSlots.handler(ctx,{...line(),items:[blockedNeighbourLine]});
 assert(has(availableDespiteBlocked,'09:00','12:00'),'An individually unbookable kit cannot hide time choices for the usable camera');
 const reversedClock=line(date,date,{pickupTime:'18:00',returnTime:'09:00'});
 const timeDespiteReversed=await availability.forTimeSlots.handler(ctx,{...line(),items:[reversedClock]});
 assert(has(timeDespiteReversed,'09:00','12:00'),'A reversed neighbouring rental cannot crash the time menu for the selected item');
 assert.deepEqual((await slots([line(),reversedClock])).validPairs,[],'The shared picker still requires every rental to have an ordered window');
 const repairBasket=[line(date,date,{pickupTime:'09:00',returnTime:'12:00'}),reversedClock];
 assert.deepEqual((await availability.forCartLines.handler(ctx,{items:repairBasket})).lines.map(line=>line.ok),[true,false],'The other line of the same listing stays valid');
 const approaching=await availability.nextAvailableForCart.handler(ctx,{items:repairBasket,lineIndices:[0,1]});
 assert.equal(approaching[0].currentlyAvailable,true);
 assert.equal(approaching[1].currentlyAvailable,false);
 assert.equal(approaching[1].suggestion.start,date,'The invalid ordering can be repaired that day when capacity permits');
 s=await slots([line(),line(date,date,{pickupTime:'09:00',returnTime:'12:00'})]);assert(s.pickupBoundarySlots.includes('13:00'));assert(!s.pickupBoundarySlots.includes('12:00'));assert(has(s,'13:00','14:00'),'Fixed item clocks retain their own occupied window');
 s=await slots([line(date,date+2*day),line(date+day,date+day,{pickupTime:'12:00',returnTime:'13:00'})]);assert.deepEqual(s.pickupBoundarySlots,[]);assert.deepEqual(s.returnBoundarySlots,[]);assert.deepEqual(s.validPairs,[],'An overridden other-cart window in the interior cannot be shortened away');
 listing.unavailableDates=['2030-06-08'];
 const [nextExact]=await availability.nextAvailableForCart.handler(ctx,{items:[line(date,date+day,{pickupTime:'09:30',returnTime:'09:30'})],lineIndices:[0]});
 assert.equal(nextExact.currentlyAvailable,false);
 assert.deepEqual(nextExact.suggestion,{start:date+day,end:date+2*day,pickupTime:'09:30',returnTime:'09:30'},'An available replacement date keeps the renter’s exact 24-hour window and avoids changing the billed duration');
 const scheduledPickup=put('reservations',{...row,_id:undefined,start:londonRentalInstant(date+day,'09:45'),end:londonRentalInstant(date+day,'10:00'),status:'confirmed'});
 const [nextFallback]=await availability.nextAvailableForCart.handler(ctx,{items:[line(date,date+day,{pickupTime:'09:30',returnTime:'09:30'})],lineIndices:[0]});
 assert.equal(nextFallback.suggestion.start,date+day,'The search still prefers the earliest viable date');
 assert.notEqual(nextFallback.suggestion.pickupTime,'09:30','It never preserves a clock that crosses existing stock');
 assert.equal(nextFallback.suggestion.returnTime,'09:30','It retains the agreed return clock when a different pickup is needed');
 scheduledPickup.status='cancelled';
 listing.unavailableDates=[];
 const missingLine=line(date,date,{listingId:'missing-listing'});
 const missingMorning={...missingLine,pickupTime:'09:00',returnTime:'12:00'};
 const clearAfternoon=await availability.forTimeSlots.handler(ctx,{...line(),pickupTime:'13:00',returnTime:'15:00',items:[missingMorning]});
 assert.equal(clearAfternoon.unknownCartDemand,false,'The selected window begins after unresolved stock and its one-hour buffer');
 const edgeAfternoon=await availability.forTimeSlots.handler(ctx,{...line(),pickupTime:'12:59',returnTime:'15:00',items:[missingMorning]});
 assert.equal(edgeAfternoon.unknownCartDemand,true,'A selected window one minute inside the unresolved buffer remains provisional');
 const partialAfternoon=await availability.forTimeSlots.handler(ctx,{...line(),returnTime:'15:00',items:[missingMorning]});
 assert.equal(partialAfternoon.unknownCartDemand,true,'Missing pickup cannot prove that the window starts after unresolved demand');
 const [sameDateRecovery]=await availability.nextAvailableForCart.handler(ctx,{items:[line(date,date,{pickupTime:'10:00',returnTime:'11:00'}),missingMorning],lineIndices:[0]});
 assert.equal(sameDateRecovery.currentlyAvailable,false);
 assert.equal(sameDateRecovery.suggestion.start,date,'An unresolved morning basket line must not force a full-day shift when the same afternoon fits');
 assert.equal(sameDateRecovery.suggestion.pickupTime,'13:00','The new pickup must leave the full turnaround buffer after unresolved demand');
 listing.marketingOnly=true;s=await slots([missingLine,line()]);assert.deepEqual(s.validPairs,[]);assert.deepEqual(s.unavailableLineIndices,[0,1],'Each non-rentable line is reported independently');listing.marketingOnly=false;listing.unavailableDates=['2030-06-09'];s=await slots([line(),line(date,date+2*day)]);assert.deepEqual(s.pickupBoundarySlots,[],'Source date blocks remain authoritative');assert.deepEqual(s.unavailableLineIndices,[1],'The warning identifies only the blocked line');listing.unavailableDates=[];
 const validIndividual=await availability.forTimeSlots.handler(ctx,{...line(),items:[missingLine]});assert(validIndividual.validPairs.length,'An invalid neighbour does not prevent choosing an individual item time');assert.equal(validIndividual.unknownCartDemand,true,'Provisional slots must disclose unknown overlapping basket demand');
 const disjointUnknown=await availability.forTimeSlots.handler(ctx,{...line(),items:[line(date+3*day,date+3*day,{listingId:'missing-listing'})]});assert.equal(disjointUnknown.unknownCartDemand,false,'Disjoint unknown demand does not taint this window');
 const invalidListing=put('listings',{title:'Invalid kit',active:true,components:[{inventoryUnitId:unit._id,qty:-1}],unavailableDates:[]});
 const malformedNeighbour=await availability.forTimeSlots.handler(ctx,{...line(),items:[line(date,date,{listingId:invalidListing._id})]});assert.equal(malformedNeighbour.unknownCartDemand,true,'Malformed physical mappings are also unknown demand');
 const marketing=put('listings',{title:'Marketing only',active:true,marketingOnly:true,components:[]});
 const marketingNeighbour=await availability.forTimeSlots.handler(ctx,{...line(),items:[line(date,date,{listingId:marketing._id})]});assert.equal(marketingNeighbour.unknownCartDemand,false,'Non-rentable marketing listings do not consume physical stock');
 row.status='confirmed';row.start=londonRentalInstant(date,'09:00');row.end=londonRentalInstant(date,'22:00');
 const invalidNeighbour=await availability.forTimeSlots.handler(ctx,{...line(),items:[line(date,date,{listingId:invalidListing._id,pickupTime:'09:00',returnTime:'22:00'})]});
 assert.deepEqual(invalidNeighbour.validPairs,[],'An invalid neighbour must not cancel a real stock reservation');
 row.status='cancelled';
 const longKit=put('listings',{...listing,_id:undefined,title:'Three-day kit',minimumRentalDays:3});
 const shortRetained=line(date,date,{listingId:longKit._id,pickupTime:'09:00',returnTime:'12:00'});
 const availableCamera=line(date,date,{pickupTime:'09:00',returnTime:'12:00'});
 const combinedMinimum=await availability.forCartLines.handler(ctx,{items:[availableCamera,shortRetained]});
 assert.deepEqual(combinedMinimum.lines.map(item=>item.ok),[true,false],'An unbookable short item must not consume the valid camera line’s shared stock');
 const unaffectedPicker=await availability.forTimeSlots.handler(ctx,{...availableCamera,items:[shortRetained]});
 assert(has(unaffectedPicker,'09:00','12:00'),'An unbookable retained item cannot hide stock-backed pickup and return choices');
 const [unchangedRecovery]=await availability.nextAvailableForCart.handler(ctx,{items:[availableCamera,shortRetained],lineIndices:[0]});
 assert.equal(unchangedRecovery.currentlyAvailable,true,'Stock recovery must not move the valid basket line because another line fails its minimum');
 const sharedMinimum=await slots([availableCamera,shortRetained]);
 assert.deepEqual(sharedMinimum.unavailableLineIndices,[1],'The whole-basket time picker identifies the specific rental that needs longer dates');
 assert.deepEqual(sharedMinimum.validPairs,[],'A known short rental cannot be certified by selecting shared clocks');
 const invalidFixed=await slots([availableCamera,{...availableCamera,pickupTime:'25:00'}]);
 assert.deepEqual(invalidFixed.unavailableLineIndices,[1],'A malformed carried-forward clock identifies the affected line without failing the shared picker');
 const liveListing=await availability.forListing.handler(ctx,availableCamera);
 const tooShort=await availability.forListing.handler(ctx,shortRetained);
 assert.equal(liveListing.available,1);
 assert.equal(tooShort.available,0,'A public listing stock check cannot promise a kit below its pricing minimum');
 const elapsed=await availability.forListing.handler(ctx,line(Date.UTC(2020,0,1),Date.UTC(2020,0,1),{pickupTime:'09:00',returnTime:'12:00'}));
 assert.equal(elapsed.available,0,'A past pickup cannot appear in public listing stock');
 const existingRental=await availability.listingAvailability(ctx,{...shortRetained,excludeBookingId:'existing-booking'});
 assert.equal(existingRental.available,1,'Internal stock context for already-booked rentals remains available to staff');
 listing.minimumRentalDays=3;
 for (const precision of [true,false]) {
  state.cursor=JSON.stringify(precision ? {version:2,turnaroundBufferMinutes:60,checkedAt:Date.now()} : {version:1,checkedAt:Date.now()});
  const multiDay=line(date,date+2*day);
  for(const read of [args=>slots([multiDay],args),args=>availability.forTimeSlots.handler(ctx,{...multiDay,...args,items:[]})]){
   const minimum=await read({pickupTime:'18:00',returnTime:'18:00'});
   assert(!has(minimum,'18:00','18:00'),'Exactly 48 hours bills two days, below the three-day minimum');
   assert(has(minimum,'18:00','19:00'),'A 49-hour period qualifies for the three-day minimum');
   assert(!minimum.pickupBoundarySlots.includes('18:00') && minimum.pickupBoundarySlots.includes('17:00'));
   assert(!minimum.returnBoundarySlots.includes('18:00') && minimum.returnBoundarySlots.includes('19:00'));
  }
  assert.deepEqual((await slots([line(date,date+day)])).validPairs,[],'A two-date window cannot satisfy the three-day minimum');
  assert.deepEqual((await availability.forTimeSlots.handler(ctx,{...line(),items:[]})).pickupBoundarySlots,[],'Same-day fallback probes never bypass the minimum');
 }
 const [longerMinimum]=await availability.nextAvailableForCart.handler(ctx,{items:[line(date,date,{pickupTime:'09:00',returnTime:'12:00'})],lineIndices:[0]});
 assert.equal(longerMinimum.currentlyAvailable,false);
 assert.equal(longerMinimum.suggestion?.end,date+2*day,'A legacy one-day selection should get a replacement window that meets the new three-day minimum');
 assert(londonRentalInstant(longerMinimum.suggestion.end,longerMinimum.suggestion.returnTime)-londonRentalInstant(longerMinimum.suggestion.start,longerMinimum.suggestion.pickupTime)>2*day);
 listing.unavailableDates=['2030-06-09'];
 const [longerAfterBlock]=await availability.nextAvailableForCart.handler(ctx,{items:[line(date,date,{pickupTime:'09:00',returnTime:'12:00'})],lineIndices:[0]});
 assert.equal(longerAfterBlock.suggestion?.start,date+2*day,'The longer suggestion cannot bridge a newly included unavailable day');
 assert.equal(longerAfterBlock.suggestion?.end,date+4*day);
 listing.unavailableDates=[];
 const unrelated=put('listings',{...listing,_id:undefined,title:'Unrelated pool',minimumRentalDays:1});
 const gapUnit=put('inventory_units',{active:true,quantityOwned:1,name:'Gap camera'});
 const gapCamera=put('listings',{active:true,title:'Gap camera',components:[{inventoryUnitId:gapUnit._id,qty:1}]});
 const gapBooking=put('reservations',{inventoryUnitId:gapUnit._id,source:'site',status:'confirmed',qty:1,start:date+10*day});
 const separatePool=await slots([line(date,date,{listingId:gapCamera._id}),line(date+20*day,date+20*day,{listingId:unrelated._id})]);
 assert.equal(separatePool.stockStatus,'fresh','A later rental on another pool cannot make an earlier pool’s missing return relevant');
 assert(has(separatePool,'09:00','12:00'));
 const sharedPool=await slots([line(date,date,{listingId:gapCamera._id}),line(date+20*day,date+20*day,{listingId:gapCamera._id})]);
 assert.equal(sharedPool.stockStatus,'refresh_required','The later rental on the same pool still needs a check when the earlier booking return is unknown');
 await db.delete(gapBooking._id);
 listing.minimumRentalDays=2;
 state.cursor=JSON.stringify({version:2,turnaroundBufferMinutes:60,checkedAt:Date.now()});
 const autumn=Date.UTC(2030,9,26),spring=Date.UTC(2031,2,29);
 for(const [sample,qualifies] of [[autumn,true],[spring,false]]){
  const period=line(sample,sample+day);
  const shared=await slots([period]),individual=await availability.forTimeSlots.handler(ctx,{...period,items:[]});
  assert.equal(has(shared,'10:00','10:00'),qualifies,'Shared options bill real elapsed hours across London clock changes');
  assert.equal(has(individual,'10:00','10:00'),qualifies,'Individual options use the same elapsed-hour rule');
 }
 delete listing.minimumRentalDays;
 state.cursor=JSON.stringify({version:1,checkedAt:Date.now()});row.status='confirmed';s=await slots([line()]);assert.deepEqual(s.validPairs,[],'Unknown/legacy precision keeps full-day occupancy conservative');
 console.log('PASS actual checkout boundary handlers: independent endpoint masks, separate ordering, full continuous periods, buffered previous/next hires, interior conflicts, shared qty/BOM/other cart and conservative gates. No live writes.');
})().catch(e=>{console.error(e);process.exitCode=1});
