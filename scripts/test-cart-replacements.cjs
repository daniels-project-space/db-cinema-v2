const assert = require('node:assert/strict');
const {load,db,put,tables,putFreshSharedStock}=require('./lib/rentalTestHarness.cjs');
const availability=load('convex/availability.ts'),replacements=load('convex/cartReplacements.ts'),{assertRentalInventory}=load('convex/lib/rentalInventory.ts'),{marketingRedirect}=load('convex/lib/marketingInventory.ts');
const ctx={db,scheduler:{runAfter:async()=>{}}},start=Date.UTC(2030,1,1),end=start+2*86400000;
const unit=name=>put('inventory_units',{name,quantityOwned:1});
const listing=(title,u,extra={})=>put('listings',{title,slug:title.toLowerCase().replaceAll(' ','-'),category:'Cameras',itemType:'camera-body',active:true,components:[{inventoryUnitId:u._id,qty:1}],pricing:{daily:40},depositAmount:1000,...extra});
const lines=l=>[{key:'source',listingId:l._id,start,end}];
(async()=>{
 putFreshSharedStock();
 const phantom=listing('Sony FX6 camera kit',unit('fake')),fx3=listing('Sony FX3 camera kit',unit('FX3')),a7=listing('Sony A7 V camera kit',unit('A7V'));
 assert.deepEqual((await replacements.forCart.handler(ctx,{items:lines(fx3)})).results.source,[], 'A recovered source has a completed replacement result rather than an indefinite loading state');
 assert.deepEqual((await replacements.forCart.handler(ctx,{items:[{...lines(fx3)[0],listingId:'listings:missing'}]})).results.source,[], 'A deleted source has a completed replacement result rather than an indefinite loading state');
 const twoLegacyCopies=[lines(phantom)[0],{...lines(phantom)[0],key:'legacy-copy',pickupTime:null,returnTime:''}];
 const samePeriodReplacement=await replacements.sets.handler(ctx,{items:twoLegacyCopies,sourceKey:'source'});
 assert.deepEqual(samePeriodReplacement.keys,['source','legacy-copy'],'All representations of missing times belong to the same replacement group');
 assert.equal(samePeriodReplacement.requested,2);
 const separatelyScheduled=await replacements.sets.handler(ctx,{items:[twoLegacyCopies[0],{...twoLegacyCopies[1],pickupTime:'09:00',returnTime:'17:00'}],sourceKey:'source'});
 assert.deepEqual(separatelyScheduled.keys,['source'],'A real pickup or return time still distinguishes another rental');
 const catalog=load('convex/catalog.ts');
 await db.patch(phantom._id,{suppressed:true});
 const marketingDetail=await catalog.getListingBySlug.handler(ctx,{slug:phantom.slug});
 assert.equal(marketingDetail,null,'Suppressed marketing listings are hidden from the public detail page');
 await db.patch(phantom._id,{suppressed:false});
 const ordinaryDisplay=listing('Reference accessory',unit('reference'),{suppressed:true});
 assert.equal(await catalog.getListingBySlug.handler(ctx,{slug:ordinaryDisplay.slug}),null,'Suppressed reference listings are hidden from public detail pages');
 await load('convex/analytics.ts').track.handler(ctx,{type:'add_to_cart',listingId:phantom._id,title:phantom.title,path:phantom.slug,sessionId:'marketing-demand-fixture',qty:1});
 const demandEvents=await db.query('events').collect();
 assert(demandEvents.some(e=>e.type==='add_to_cart'&&e.listingId===phantom._id&&e.qty===1),'Marketing additions retain real first-party demand records');
 const activeMarketing=await availability.forCart.handler(ctx,{items:lines(phantom)});assert.equal(activeMarketing[phantom._id].ok,false);assert.equal(activeMarketing[phantom._id].available,0);
 await assert.rejects(assertRentalInventory(ctx,[{...lines(phantom)[0],qty:1}]),/no longer available/);
 assert.equal(marketingRedirect({title:'Sony FX 3 Cinema Camera Full Frame Mirrorless 4k Sony fx3 (same sensor as a7siii',itemType:'camera-body'}),undefined);
for(const title of ['Cannon r5 c cinema camera','Sigma art 24-70mm f2.8 lens','Sigma 14–24mm f/2.8 lens','2x Aputure 300 d ii lights','Aputure 600X PRO','Aputure pro Lighting LED light set 2x 300d ii + 1x 600 d pro'])assert(marketingRedirect({title}),title);
 for(const title of ['Nanlite forza 300 Lighting Kit (aputure 300d)','Nanlite 500 bi Color LED light (like Aputure 600x)','2x Nanlite 500 bi color + 1x 300 Light with Aputure dmx control'])assert(!marketingRedirect({title,itemType:'light'}),title);
 assert(!marketingRedirect({title:'DZOFilm Vespid 3-Lens Set'}));
 assert(!marketingRedirect({title:'Sony FX3 camera body'}));assert(!marketingRedirect({title:'Battery for Sony FX6',itemType:'battery'}));assert(!marketingRedirect({title:'Sony A7 IV compatible cage',itemType:'accessory'}));
 const booking=put('bookings',{lineItems:[{...lines(phantom)[0],qty:1,title:phantom.title}],status:'pending_payment'});
 await assert.rejects(load('convex/bookings.ts').placeHolds.handler(ctx,{bookingId:booking._id,ttlMs:60000}),/no longer available/);assert.equal((tables.get('reservations')??[]).length,0);
 const opts=await replacements.forCart.handler(ctx,{items:lines(phantom)});assert.equal(opts.results.source.length,2);assert.equal(opts.results.source[0].listingId,fx3._id);assert(opts.results.source.every(c=>c.days===3&&c.total>0));assert.equal(opts.results.source[0].originalTotal,108);assert.equal(opts.results.source[0].priceDeltaPence,0);
 const expiredDate = Date.UTC(2020, 0, 1);
 const expiredRequest = [{...lines(phantom)[0], start: expiredDate, end: expiredDate}];
 const expiredSingles = await replacements.forCart.handler(ctx,{items:expiredRequest});
 assert.equal(expiredSingles.lineStatusByKey.source,'expired','A past pickup cannot expose single-listing alternatives');
 assert.deepEqual(expiredSingles.results.source,[]);
 const expiredSets = await replacements.sets.handler(ctx,{items:expiredRequest,sourceKey:'source'});
 assert.equal(expiredSets.status,'expired','A past pickup cannot expose replacement sets');
 const expiredBookable = {...lines(fx3)[0],start:expiredDate,end:expiredDate};
 const restoredClock = Date.now;
 Date.now = () => start + 11 * 3600000;
 try {
  putFreshSharedStock();
  const expiredAndFuture = await availability.forCartLines.handler(ctx,{items:[
   expiredBookable,
   {...lines(fx3)[0],pickupTime:'09:00',returnTime:'17:00'},
   {...lines(fx3)[0],pickupTime:'12:00',returnTime:'17:00'},
  ]});
  assert.deepEqual(expiredAndFuture.lines.map(line=>line.ok),[false,false,true],
   'Expired dates and elapsed same-day pickup times cannot pass stock while future timed copies stay available');
  const elapsedBasket = [{...lines(fx3)[0],pickupTime:'09:00',returnTime:'17:00'}];
  const laterSlots = await availability.forTimeSlots.handler(ctx,{listingId:fx3._id,start,end,items:elapsedBasket});
  assert(laterSlots.validPairs.some(pair=>pair.pickupTime==='12:00'),'An elapsed basket proposal cannot hide available pickup slots on the same listing');
  const laterCalendar = await availability.forCalendar.handler(ctx,{listingId:fx3._id,monthStart:start,items:elapsedBasket});
  assert.equal(laterCalendar['2030-02-01'].ok,true,'The listing calendar also ignores expired basket proposals');
  const laterLine = {...lines(fx3)[0],pickupTime:'12:00',returnTime:'17:00'};
  const nextDates = await availability.nextAvailableForCart.handler(ctx,{items:[...elapsedBasket,laterLine],lineIndices:[1]});
  assert.equal(nextDates[0].currentlyAvailable,true,'The next-date finder keeps an available future pickup when another saved proposal has expired');
  const laterReplacement = {...lines(phantom)[0],key:'later-source',pickupTime:'12:00',returnTime:'17:00'};
  const replacementBasket = [{...elapsedBasket[0],key:'elapsed'},laterReplacement];
  const laterSingles = await replacements.forCart.handler(ctx,{items:replacementBasket});
  assert(laterSingles.results['later-source'].some(item=>item.listingId===fx3._id),'An elapsed basket proposal cannot hide a valid replacement');
  const laterSets = await replacements.sets.handler(ctx,{items:replacementBasket,sourceKey:'later-source'});
  assert(laterSets.options.some(option=>option.items.some(item=>item.listingId===fx3._id)),'An elapsed basket proposal cannot hide a valid complete set');



 } finally { Date.now = restoredClock; putFreshSharedStock(); }
 const brokenUnit=unit('Candidate with missing capacity');
 await db.patch(brokenUnit._id,{quantityOwned:undefined});
 const brokenAlternative=listing('Sony FX3 camera package with unconfirmed stock',brokenUnit);
 const healthyAlternatives=await replacements.forCart.handler(ctx,{items:lines(phantom),limit:8});
 assert.equal(healthyAlternatives.status,'ready','An unchecked alternative cannot suppress independently checked replacements');
 assert.ok(healthyAlternatives.results.source.some(option=>option.listingId===fx3._id));
 assert.ok(!healthyAlternatives.results.source.some(option=>option.listingId===brokenAlternative._id));
 const parallelLines=[{...lines(brokenAlternative)[0],key:'unconfirmed',start:start+10*86400000,end:end+10*86400000},...lines(phantom)];
 for(const items of [parallelLines,[...parallelLines].reverse()]){
  const independent=await replacements.forCart.handler(ctx,{items,limit:8});
  assert.equal(independent.status,'ready','An unavailable physical fact on one source does not erase unrelated alternatives');
  assert.equal(independent.lineStatusByKey.unconfirmed,'unconfirmed');
  assert.ok(independent.results.source.some(option=>option.listingId===fx3._id),'The verified FX3 alternative remains selectable for the other rental');
 }
 const healthySets=await replacements.sets.handler(ctx,{items:lines(phantom),sourceKey:'source',limit:8});
 assert.equal(healthySets.status,'ready','A complete checked set is still offered when another candidate has missing stock');
 assert.ok(healthySets.options.some(option=>option.items.some(item=>item.listingId===fx3._id)));
 assert.ok(!healthySets.options.some(option=>option.items.some(item=>item.listingId===brokenAlternative._id)));
 await db.patch(fx3._id,{active:false});
 await db.patch(a7._id,{active:false});
 const uncheckedAlternatives=await replacements.forCart.handler(ctx,{items:lines(phantom)});
 assert.equal(uncheckedAlternatives.lineStatusByKey?.source,'unconfirmed');
 assert.deepEqual(uncheckedAlternatives.results.source,[]);
 assert.equal((await replacements.sets.handler(ctx,{items:lines(phantom),sourceKey:'source'})).status,'refresh_required');
 await db.patch(fx3._id,{active:true});
 await db.patch(a7._id,{active:true});
 await db.patch(brokenAlternative._id,{active:false});
 await db.patch(a7._id,{pricing:{daily:60}});const pricedAlternatives=await replacements.forCart.handler(ctx,{items:lines(phantom)});const a7Offer=pricedAlternatives.results.source.find(c=>c.listingId===a7._id);assert.equal(a7Offer.originalTotal,108);assert.equal(a7Offer.total,162);assert.equal(a7Offer.priceDeltaPence,5400,'Each live alternative carries its exact equipment-only difference for the selected rental period');await db.patch(a7._id,{pricing:{daily:40}});
 const longIndependent=listing('Independent long hire',unit('independent long hire'));
 const boundaryLines=[...lines(phantom),{key:'long',listingId:longIndependent._id,start,end:start+365*86400000}];
 for(const handler of [replacements.forCart,replacements.sets]) assert.equal((await handler.handler(ctx,{items:boundaryLines,sourceKey:'source'})).status,'ready','a valid 365-day retained line is supported with healthy catalogue data');
 await db.patch(longIndependent._id,{active:false});
 await db.patch(fx3.components[0].inventoryUnitId,{quantityOwned:2});
 const repeatedLines=[...lines(phantom),{...lines(phantom)[0],key:'source-copy'}];
 const repeatedCart=await replacements.forCart.handler(ctx,{items:repeatedLines});
 assert.equal(repeatedCart.status,'ready','repeated listings with distinct keys remain valid');
 assert.ok(repeatedCart.results.source && repeatedCart.results['source-copy']);
 const repeatedSet=await replacements.sets.handler(ctx,{items:repeatedLines,sourceKey:'source'});
 assert.equal(repeatedSet.status,'ready');
 assert.deepEqual(repeatedSet.keys,['source','source-copy']);
 assert.equal(repeatedSet.requested,2,'both copies are counted when finding a replacement set');
 const twoUnits=await replacements.forCart.handler(ctx,{items:[{...lines(phantom)[0],qty:2}]});
 const twoUnitOption=twoUnits.results.source.find(option=>option.listingId===fx3._id);
 assert(twoUnitOption,'A replacement must have enough physical units for the full requested quantity');
 assert.equal(twoUnitOption.total,opts.results.source[0].total*2,'The displayed estimate includes both units for all three days');
 assert.equal(twoUnitOption.perDay,Math.round(twoUnitOption.total/3*100)/100,'The displayed daily estimate includes both units');
 await db.patch(fx3.components[0].inventoryUnitId,{quantityOwned:1});
 const insufficient=await replacements.forCart.handler(ctx,{items:[{...lines(phantom)[0],qty:2}]});
 assert(!insufficient.results.source.some(option=>option.listingId===fx3._id),'One available unit must not be offered for two');
 const timedStart=start,timedEnd=start+86400000;
 for(const [returnTime,expectedDays,expectedTotal] of [['11:59',1,40],['12:01',2,80]]){
  const timedLine={key:'timed-source',listingId:phantom._id,start:timedStart,end:timedEnd,pickupTime:'12:00',returnTime};
  const timedCart=await replacements.forCart.handler(ctx,{items:[timedLine]});
  assert(timedCart.results['timed-source'].length>0);
  assert(timedCart.results['timed-source'].every(item=>item.days===expectedDays&&item.total===expectedTotal),
   `cart replacement prices use elapsed time for ${returnTime} return`);
  const timedSets=await replacements.sets.handler(ctx,{items:[timedLine],sourceKey:'timed-source'});
  assert(timedSets.singles.length>0);
  assert(timedSets.singles.every(item=>item.days===expectedDays&&item.total===expectedTotal),
   `checkout replacement-set prices use elapsed time for ${returnTime} return`);
 }
 // Every unavailable line remains represented, including deleted/inactive/empty mappings.
 const dead=listing('Retired body',unit('dead'),{active:false}),empty=listing('Missing inventory',unit('unused'),{components:[]});
 for(const l of [dead,empty,{_id:'listings:missing'}])assert.equal((await availability.forCart.handler(ctx,{items:lines(l)}))[l._id].ok,false);
 for(const components of [undefined,null,[null],[{qty:1}],[{inventoryUnitId:fx3.components[0].inventoryUnitId,qty:0}]]){
  const malformed=listing('Malformed legacy camera',unit('legacy malformed'));malformed.components=components;
  const item=lines(malformed)[0],single=await availability.forListing.handler(ctx,item),cartLine=await availability.forCartLines.handler(ctx,{items:[item]});
  assert.equal(single.available,0,'a malformed mapping fails closed for the listing');
  assert.equal(cartLine.lines[0].ok,false,'a malformed mapping cannot crash or become available in cart stock');
  const mixed=await availability.forCartLines.handler(ctx,{items:[item,...lines(a7)]});assert.equal(mixed.lines[0].ok,false);assert.equal(mixed.lines[1].ok,null,'unknown overlapping demand cannot falsely promise the healthy listing');
  const separate=await availability.forCartLines.handler(ctx,{items:[item,{...lines(a7)[0],start:start+10*86400000,end:end+10*86400000}]});assert.equal(separate.lines[1].ok,true,'a healthy non-overlapping period remains independently available');
  const next=await availability.nextAvailableForCart.handler(ctx,{items:[item,...lines(a7)],lineIndices:[0,1]});assert.equal(next[0].stockStatus,'listing_unconfirmed');assert.equal(next[1].currentlyAvailable,false);assert(next[1].suggestion&&next[1].suggestion.start>end,'next availability cannot suggest an overlapping uncertain period');
  const calendar=await availability.forCalendar.handler(ctx,{listingId:a7._id,monthStart:start,items:[item]});assert.equal(calendar['2030-02-01'].ok,false,'calendar cannot promise availability over unknown demand');
  assert((await availability.forTimeSlots.handler(ctx,{...lines(a7)[0],items:[item]})).validPairs.length,'individual item times remain selectable while the malformed item is unresolved');
  assert.deepEqual((await availability.forCheckoutTimeSlots.handler(ctx,{items:[item,...lines(a7)]})).validPairs,[],'whole-basket time and checkout remain blocked by the malformed item');
  assert.equal((await availability.forCart.handler(ctx,{items:[item]}))[malformed._id].ok,false);
  assert.equal((await availability.forTimeSlots.handler(ctx,{...item,items:[]})).available,0,'time slots fail closed for malformed mapping');
  assert.equal((await replacements.forCart.handler(ctx,{items:[item]})).results.source.length,0,'a malformed source is not offered as a confirmed replacement');
  const unknownRetained=await replacements.forCart.handler(ctx,{items:[...lines(phantom),{...item,key:'retained'}]});
  assert.equal(unknownRetained.lineStatusByKey?.source,'unconfirmed','unknown retained demand cannot yield falsely available suggestions');
  assert.deepEqual(unknownRetained.results.source,[]);
  assert.equal((await replacements.sets.handler(ctx,{items:[...lines(phantom),{...item,key:'retained'}],sourceKey:'source'})).status,'refresh_required');
  await assert.rejects(assertRentalInventory(ctx,[{...item,qty:1}]),/mapping/i,'authoritative checkout rejects malformed physical mapping');
  await db.patch(malformed._id,{active:false});
 }
 const incomplete=listing('Unmapped source camera',unit('incomplete'),{stockMappingStatus:'incomplete'}),incompleteLine={...lines(incomplete)[0],key:'incomplete'};
 const incompleteMixed=await availability.forCartLines.handler(ctx,{items:[incompleteLine,...lines(a7)]});assert.equal(incompleteMixed.lines[0].ok,false);assert.equal(incompleteMixed.lines[1].ok,null,'An incomplete retained mapping cannot produce a verified overlapping availability');
 const incompleteDisjoint=await availability.forCartLines.handler(ctx,{items:[incompleteLine,{...lines(a7)[0],start:start+10*86400000,end:end+10*86400000}]});assert.equal(incompleteDisjoint.lines[1].ok,true,'Incomplete mapping does not affect a disjoint period');
 assert.equal((await availability.forTimeSlots.handler(ctx,{...lines(a7)[0],items:[incompleteLine]})).unknownCartDemand,true,'Provisional picker flags incomplete physical demand to recommendation callers');
 assert.equal((await availability.forCalendar.handler(ctx,{listingId:a7._id,monthStart:start,items:[incompleteLine]}))['2030-02-01'].ok,false,'Calendar cannot promise stock against an incomplete overlapping mapping');
 const incompleteNext=await availability.nextAvailableForCart.handler(ctx,{items:[incompleteLine,...lines(a7)],lineIndices:[0,1]});assert.equal(incompleteNext[0].stockStatus,'listing_unconfirmed');assert.equal(incompleteNext[1].currentlyAvailable,false);assert(incompleteNext[1].suggestion&&incompleteNext[1].suggestion.start>end,'Next-date suggestions avoid an incomplete overlapping mapping');
 const incompleteAlternatives=await replacements.forCart.handler(ctx,{items:[...lines(phantom),incompleteLine]});
 assert.equal(incompleteAlternatives.lineStatusByKey?.source,'unconfirmed');
 assert.deepEqual(incompleteAlternatives.results.source,[]);
 assert.equal((await replacements.sets.handler(ctx,{items:[...lines(phantom),incompleteLine],sourceKey:'source'})).status,'refresh_required');
 assert.deepEqual((await availability.forCheckoutTimeSlots.handler(ctx,{items:[incompleteLine,...lines(a7)]})).validPairs,[],'Full checkout remains blocked');
 const invalidSavedClock = {...lines(fx3)[0],key:'invalid-clock',pickupTime:'9am',returnTime:'17:00'};
 const invalidClockBasket = await availability.forCartLines.handler(ctx,{items:[invalidSavedClock,...lines(a7)]});
 assert.deepEqual(invalidClockBasket.lines.map(line=>line.ok),[false,true],'A malformed legacy clock blocks its own line without hiding stock for unrelated gear');
 const notOwned=listing('Not owned camera',unit('not owned'),{stockMappingStatus:'not_owned'}),notOwnedLine={...lines(notOwned)[0],key:'not-owned'};
 assert.equal((await availability.forCartLines.handler(ctx,{items:[notOwnedLine,...lines(a7)]})).lines[1].ok,true,'Confirmed non-owned listings do not introduce unknown basket demand');
 const missing={key:'missing',listingId:'listings:missing',start,end};const missingMixed=await availability.forCartLines.handler(ctx,{items:[missing,...lines(a7)]});assert.equal(missingMixed.lines[1].ok,null,'a missing retained listing is unknown stock demand');
 const missingAlternatives=await replacements.forCart.handler(ctx,{items:[...lines(phantom),missing]});
 assert.equal(missingAlternatives.lineStatusByKey?.source,'unconfirmed');
 assert.deepEqual(missingAlternatives.results.source,[]);
 // Live blocks, holds, shared kit capacity, and an expired hold.
 await db.patch(fx3._id,{unavailableDates:['2030-02-02']});assert.equal((await replacements.forCart.handler(ctx,{items:lines(phantom)})).results.source[0].listingId,a7._id);assert.equal((await availability.forCart.handler(ctx,{items:lines(fx3)}))[fx3._id].ok,false);await db.patch(fx3._id,{unavailableDates:[]});
 const held=put('reservations',{inventoryUnitId:fx3.components[0].inventoryUnitId,start,end,qty:1,status:'hold',holdExpiresAt:Date.now()+60000});assert(!(await replacements.forCart.handler(ctx,{items:lines(phantom)})).results.source.some(c=>c.listingId===fx3._id));await db.patch(held._id,{holdExpiresAt:Date.now()-1});assert.equal((await replacements.forCart.handler(ctx,{items:lines(phantom)})).results.source[0].listingId,fx3._id);
 const competing=listing('Another FX3 kit',await db.get(fx3.components[0].inventoryUnitId));const basket=[...lines(phantom),{key:'keep',listingId:competing._id,start,end}];assert(!(await replacements.forCart.handler(ctx,{items:basket})).results.source.some(c=>c.listingId===fx3._id));
 await db.patch(competing._id,{unavailableDates:['invalid retained block']});
 for (const [request, expected] of [[basket,false],[[basket[0],{...basket[1],start:start+7*86400000,end:end+7*86400000}],true]]) {
  const singleQuote = await replacements.forCart.handler(ctx,{items:request,limit:20});
  assert.equal(singleQuote.results.source.some(item=>item.listingId===fx3._id),expected,'A shared pool with unknown catalogue dates only affects an overlapping replacement');
  const setQuote = await replacements.sets.handler(ctx,{items:request,sourceKey:'source',limit:20});
  assert.equal(setQuote.options.some(option=>option.items.some(item=>item.listingId===fx3._id)),expected);
  assert(singleQuote.results.source.some(item=>item.listingId===a7._id),'A verified independent pool remains usable');
 }
 await db.patch(competing._id,{unavailableDates:[]});
 const impossibleRetained=[...lines(phantom),{...basket[1],qty:3}];
 const recoverableSingles=await replacements.forCart.handler(ctx,{items:impossibleRetained});
 assert(recoverableSingles.results.source.some(candidate=>[fx3._id,competing._id].includes(candidate.listingId)),'A known impossible retained quantity cannot hide a valid replacement from the shared pool');
 const recoverableSets=await replacements.sets.handler(ctx,{items:impossibleRetained,sourceKey:'source'});
 assert(recoverableSets.singles.some(candidate=>[fx3._id,competing._id].includes(candidate.listingId))||recoverableSets.options.some(option=>option.items.some(candidate=>[fx3._id,competing._id].includes(candidate.listingId))));
 for (const handler of [replacements.forCart, replacements.sets]) {
  await assert.rejects(handler.handler(ctx,{items:[...lines(phantom),{key:'source',listingId:competing._id,start,end}],sourceKey:'source'}),/unique.*key/i,'duplicate keys must not hide retained stock demand or overwrite results');
  await assert.rejects(handler.handler(ctx,{items:[...lines(phantom),{key:'oversized',listingId:competing._id,start,end:start+366*86400000}],sourceKey:'source'}),/invalid basket stock request/i,'every retained line must satisfy the same 365-day stock limit as the authoritative stock APIs');
 }
 assert.doesNotThrow(()=>load('convex/lib/stockRequest.ts').validateCartStockItems([{start,end:start+365*86400000}]),'the shared validator preserves the 365-day boundary');
 await db.patch(a7._id,{minimumRentalDays:4});assert.equal((await replacements.forCart.handler(ctx,{items:basket})).results.source.length,0);await db.patch(a7._id,{minimumRentalDays:1});
 const longSource=listing('Sony FX3 body long hire',unit('long-hire body'),{minimumRentalDays:4});
 const shortSource=lines(longSource);
 const sourceSingles=await replacements.forCart.handler(ctx,{items:shortSource});
 assert.equal(sourceSingles.lineStatusByKey?.source,'unavailable','A physically stocked source that fails its minimum is correctly marked unavailable for these rental dates');
 const sourceSets=await replacements.sets.handler(ctx,{items:shortSource,sourceKey:'source'});
 assert.notEqual(sourceSets.sourceAvailable,true,'Grouped alternatives must not hide a minimum-duration mismatch behind a bare stock pass');
 const extra=listing('Another available camera',unit('extra-body'));
 const expanded=await replacements.forCart.handler(ctx,{items:lines(phantom),limit:8});assert(expanded.results.source.length>2,'Show more returns additional genuinely available replacements');assert.equal((await replacements.forCart.handler(ctx,{items:lines(phantom)})).results.source.length,2,'Initial result stays at two');await db.patch(extra._id,{active:false});
 // Fresh recheck removes a choice when a reservation wins the race.
 put('reservations',{inventoryUnitId:fx3.components[0].inventoryUnitId,start,end,qty:1,status:'confirmed'});assert(!(await replacements.forCart.handler(ctx,{items:lines(phantom)})).results.source.some(c=>c.listingId===fx3._id));
 // Do not substitute a known incompatible body into a kit with E glass.
 await db.patch(a7._id,{specs:{mount:'EF'}});const glass=listing('Sony lens',unit('lens'),{category:'Lenses',itemType:'lens',specs:{mount:'E'}});assert.equal((await replacements.forCart.handler(ctx,{items:[...lines(phantom),{key:'lens',listingId:glass._id,start,end}]})).results.source.length,0);
 const separateGlass={key:'lens',listingId:glass._id,start:end+86400000,end:end+86400000};
 for(const handler of [replacements.forCart,replacements.sets]) await assert.rejects(handler.handler(ctx,{items:[...lines(phantom),{...separateGlass,start:undefined}],sourceKey:'source'}),/invalid basket stock request/i,'Missing retained dates cannot bypass compatibility or stock checks');
 for(const handler of [replacements.forCart,replacements.sets]) await assert.rejects(handler.handler(ctx,{items:[...lines(phantom),{...separateGlass,start:end+3600000,end:end+7200000}],sourceKey:'source'}),/UTC-midnight/i,'Non-midnight date labels cannot bypass compatibility checks');
 assert((await replacements.forCart.handler(ctx,{items:[...lines(phantom),separateGlass]})).results.source.some(option=>option.listingId===a7._id),'A lens rented on a separate day does not suppress an otherwise available camera alternative');
 const separateSet=await replacements.sets.handler(ctx,{items:[...lines(phantom),separateGlass],sourceKey:'source'});
 assert(separateSet.options.some(option=>option.items.some(item=>item.listingId===a7._id)),'Set suggestions also ignore incompatible glass on a separate rental day');
 const sameDayGlass={...separateGlass,start:end,end,pickupTime:'20:00',returnTime:'22:00'};
 assert(!(await replacements.forCart.handler(ctx,{items:[...lines(phantom),sameDayGlass]})).results.source.some(option=>option.listingId===a7._id),'Same-day compatibility remains conservative even when clock labels differ');
 assert(!(await replacements.sets.handler(ctx,{items:[...lines(phantom),sameDayGlass],sourceKey:'source'})).options.some(option=>option.items.some(item=>item.listingId===a7._id)),'Set compatibility also remains conservative at a same-day boundary');
 const earlySource={...lines(phantom)[0],end:start,pickupTime:'09:00',returnTime:'12:00'};
 const laterGlass={...separateGlass,start,end:start,pickupTime:'15:00',returnTime:'18:00'};
 assert((await replacements.forCart.handler(ctx,{items:[earlySource,laterGlass]})).results.source.some(option=>option.listingId===a7._id),'Complete non-overlapping same-day clocks allow an otherwise incompatible replacement');
 assert((await replacements.sets.handler(ctx,{items:[earlySource,laterGlass],sourceKey:'source'})).options.some(option=>option.items.some(item=>item.listingId===a7._id)),'Set suggestions use the same exact-window compatibility rule');
 const overlappingGlass={...laterGlass,pickupTime:'11:00'};
 assert(!(await replacements.forCart.handler(ctx,{items:[earlySource,overlappingGlass]})).results.source.some(option=>option.listingId===a7._id),'Overlapping exact windows still reject incompatible equipment');
 assert(!(await replacements.forCart.handler(ctx,{items:[earlySource,{...laterGlass,pickupTime:undefined}]})).results.source.some(option=>option.listingId===a7._id),'A missing clock remains conservative');
 const otherMountBody=listing('Sony E-mount camera',unit('independent Sony camera'),{specs:{mount:'E'}});
 const separateKitLines=[{...earlySource,key:'shared-dates-source'},{...earlySource,key:'sony-camera',listingId:otherMountBody._id},{...overlappingGlass,key:'sony-lens',pickupTime:'09:00',returnTime:'12:00'}];
 await db.patch(phantom._id,{specs:{mount:'EF'}});
 const independentlyCompatible=await replacements.forCart.handler(ctx,{items:separateKitLines,limit:12});
 assert(independentlyCompatible.results['shared-dates-source'].some(item=>item.listingId===a7._id),'A Canon body can be replaced without having to fit the lens already paired with another Sony body');
 const independentlyCompatibleSets=await replacements.sets.handler(ctx,{items:separateKitLines,sourceKey:'shared-dates-source',limit:12});
 assert(independentlyCompatibleSets.options.some(option=>option.items.some(item=>item.listingId===a7._id)),'An independently compatible setup does not hide a complete replacement set');
 const withoutSonyBody=separateKitLines.filter(item=>item.key!=='sony-camera');
 assert(!(await replacements.forCart.handler(ctx,{items:withoutSonyBody,limit:12})).results['shared-dates-source'].some(item=>item.listingId===a7._id),'An incompatible extra lens is still protected when it has no other compatible body');
 const brieflyRetained=separateKitLines.map(item=>item.key==='sony-camera'?{...item,returnTime:'10:00'}:item);
 assert(!(await replacements.forCart.handler(ctx,{items:brieflyRetained,limit:12})).results['shared-dates-source'].some(item=>item.listingId===a7._id),'A body that returns before its lens cannot attest independent coverage');
 await db.patch(phantom._id,{specs:undefined});
 await db.patch(otherMountBody._id,{active:false});
 for(const clockChange of [Date.UTC(2030,2,31),Date.UTC(2030,9,27)]) {
  const first={...earlySource,start:clockChange,end:clockChange},second={...laterGlass,start:clockChange,end:clockChange};
  assert((await replacements.forCart.handler(ctx,{items:[first,second]})).results.source.some(option=>option.listingId===a7._id),'London daylight-saving transitions preserve separate valid same-day windows');
  assert((await replacements.sets.handler(ctx,{items:[first,second],sourceKey:'source',limit:20})).options.some(option=>option.items.some(item=>item.listingId===a7._id)),'Set suggestions use London windows across both clock changes');
 }
 const replacementPool=await db.get(a7.components[0].inventoryUnitId);replacementPool.quantityOwned=2;
 const twoSources=[...lines(phantom),{...lines(phantom)[0],key:'source-copy'},separateGlass];
 const twoSourceSet=await replacements.sets.handler(ctx,{items:twoSources,sourceKey:'source'});
 assert.equal(twoSourceSet.keys.length,2,'Matching source lines remain a single replacement set');
 assert(twoSourceSet.options.some(option=>option.items.some(item=>item.listingId===a7._id)),'Separate-day glass does not suppress a multi-line replacement set');
 replacementPool.quantityOwned=1;
 // Independent periods sharing one physical pool must not inherit a shortage
 // on another cart line or during the gap between their requested dates.
 const periodUnit=unit('Period-specific camera'),firstPeriod=listing('Early camera hire',periodUnit),laterPeriod=listing('Later camera hire',periodUnit);
 const day=86400000,early={listingId:firstPeriod._id,start,end:start},late={listingId:laterPeriod._id,start:start+10*day,end:start+10*day};
 const laterHold=put('reservations',{inventoryUnitId:periodUnit._id,start:late.start,end:late.end,qty:1,status:'confirmed'});
 let periods=await availability.forCart.handler(ctx,{items:[early,late]});
 assert.deepEqual(periods[firstPeriod._id],{available:1,demanded:1,ok:true},'A later occupied date must not mark the earlier hire unavailable');
 assert.deepEqual(periods[laterPeriod._id],{available:0,demanded:1,ok:false});
 await db.patch(laterHold._id,{start:start+5*day,end:start+5*day,qty:2});
 periods=await availability.forCart.handler(ctx,{items:[early,late]});
 assert(Object.values(periods).every(p=>p.ok&&p.available===1),'Even an overbooked gap outside both hires cannot block their selected dates');
 const overlapping={...late,start:early.start,end:early.end};
 periods=await availability.forCart.handler(ctx,{items:[early,overlapping]});
 assert(Object.values(periods).every(p=>!p.ok),'Overlapping shared basket demand still blocks both conflicting hires');
 const sameListingPeriods=await availability.forCartLines.handler(ctx,{items:[early,{...late,listingId:firstPeriod._id}]});
 assert.deepEqual(sameListingPeriods.lines.map(line=>line.ok),[true,true],'Repeated listings are evaluated for each independent period');
 await db.patch(laterHold._id,{start:late.start,end:late.end,qty:1});
 const sameListingShortage=await availability.forCartLines.handler(ctx,{items:[early,{...late,listingId:firstPeriod._id}]});
 assert.deepEqual(sameListingShortage.lines.map(line=>line.ok),[true,false],'A blocked date for one copy must not falsely block its earlier copy');
 assert.equal(sameListingShortage.grouped[firstPeriod._id].ok,false,'Grouped stock remains conservative for callers that do not distinguish lines');
 await db.patch(laterHold._id,{start:start+5*day,end:start+5*day,qty:2});
 await assertRentalInventory(ctx,[{...early,qty:1},{...late,qty:1}]);
 await assert.rejects(assertRentalInventory(ctx,[{...early,qty:1},{...overlapping,qty:1}]),/already reserved/);
 console.log('Cart replacement handlers: marketing and missing lines blocked; ranked maximum two, exact period/pricing, date blocks, expired/live holds, retained shared inventory, minimum duration, stock races, and mount compatibility pass.');
})().catch(e=>{console.error(e);process.exitCode=1});
