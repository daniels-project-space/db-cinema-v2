const assert=require('node:assert/strict');
const {load,db,put,setMock,putFreshSharedStock}=require('./lib/rentalTestHarness.cjs');
const {options}=load('convex/liveRecommendations.ts'),policy=load('shared/recommendationPolicy.ts'),ui=load('src/lib/liveRecommendations.ts');
const start=Date.UTC(2030,5,3),end=start+86400000,window={start,end,pickupTime:'10:00',returnTime:'17:00'},ctx={db};
const unit=name=>put('inventory_units',{name,quantityOwned:1});
const listing=(type,name,extra={})=>put('listings',{active:true,itemType:type,category:type,title:name,slug:name.replaceAll(' ','-'),components:[{inventoryUnitId:unit(name)._id,qty:1}],pricing:{daily:20},depositAmount:500,r2Images:['https://example.invalid/gear.jpg'],...extra});
const line=l=>({listingId:l._id,...window});
(async()=>{
 putFreshSharedStock();
 const types=Object.keys(load('convex/lib/taxonomy.ts').COMPLEMENTS);
 const rows=types.map(type=>listing(type,'Owned '+type,{specs:type==='camera-body'?{mount:'EF',coverage:'s35'}:type==='lens'?{mount:'EF',coverage:'ff',lensFocal:'50'}:{}}));
 const query=extra=>options.handler(ctx,{groups:rows.slice(0,16).map(r=>({key:r.itemType,types:[r.itemType],listingId:r._id,...window})),basket:[],...extra});
 const queryAllGroups=async(basket=[])=>{const snapshot={groups:{},basket:[]};for(let i=0;i<rows.length;i+=16){const next=await options.handler(ctx,{groups:rows.slice(i,i+16).map(r=>({key:r.itemType,types:[r.itemType],listingId:r._id,...window})),basket});Object.assign(snapshot.groups,next.groups);snapshot.basket=next.basket;}return snapshot;};
 let snapshot=await query();const tail=await query({groups:rows.slice(16).map(r=>({key:r.itemType,types:[r.itemType],listingId:r._id,...window}))});Object.assign(snapshot.groups,tail.groups);
 for(const r of rows)assert.equal(snapshot.groups[r.itemType].preferred.available,true,`${r.itemType} uses its physical stock, not an FX3 rule`);
 for(const r of rows){const alias={...r,_id:r._id+'-alias'};assert(!policy.automaticRecommendation(alias,[r]),`all ${r.itemType} physical aliases are already supplied`);}
 assert(policy.alreadySupplied({components:[...rows[3].components,...rows[4].components]},[rows[3],rows[4]]),'bundle contents supplied by separate basket lines are combined across every equipment type');
 const light=rows.find(r=>r.itemType==='light'),pool=light.components[0].inventoryUnitId;
 const alternative=listing('light','Alternative light',{demandScore:100});
 const held=put('reservations',{inventoryUnitId:pool,start,end,qty:1,status:'hold',holdExpiresAt:Date.now()+20000});
 snapshot=await query();assert.equal(snapshot.groups.light.preferred.available,false);assert.equal(snapshot.groups.light.options[0]._id,alternative._id);assert(snapshot.nextRefreshAt<=held.holdExpiresAt+50,'time-only hold expiry schedules a fresh evaluation');
 await db.patch(held._id,{holdExpiresAt:Date.now()-1});snapshot=await query();assert.equal(snapshot.groups.light.preferred.available,true,'expired hold frees the item');
 await db.patch(pool,{quantityOwned:0});snapshot=await query();assert.equal(snapshot.groups.light.preferred.available,false,'quantity change invalidates a prior positive choice');await db.patch(pool,{quantityOwned:1});
 for (const fields of [{unavailableDates:['invalid source date']},{components:[{inventoryUnitId:'missing pool',qty:1}]}]) {
  const original = {unavailableDates:light.unavailableDates,components:light.components};
  await db.patch(light._id,fields);
  snapshot=await query({selectedIds:[light._id]});
  assert.equal(snapshot.groups.light.preferred.available,null,'Unreadable stock stays unconfirmed');
  assert.equal(snapshot.groups.light.preferred.availabilityStatus,'refresh_required');
  assert.equal(snapshot.selectionOk,null,'An unchecked selection cannot be addable');
  const [unconfirmed, checkedAlternative] = ui.liveChatChoices({kind:'add',item:{...line(light),title:light.title}},snapshot.groups.light,snapshot);
  assert.equal(unconfirmed.item.requestable,false,'Gaffer cannot offer another cart path for unconfirmed exact stock');
  assert.match(unconfirmed.reason,/could not confirm stock/i);
  assert.equal(checkedAlternative.item.available,true);
  assert(snapshot.groups.light.options.some(item=>item._id===alternative._id&&item.available===true),'Independent checked alternatives remain usable');
  await db.patch(light._id,original);
 }
 await db.patch(light._id,{pricing:{daily:73},inventoryFacts:{contents:['External monitor']}});snapshot=await query();assert.equal(snapshot.groups.light.preferred.total,146);assert.equal(snapshot.groups.light.preferred.inventoryFacts.contents[0],'External monitor','current kit contents replace old metadata');
 const shortWindow={start,end,pickupTime:'10:00',returnTime:'09:00'};
 snapshot=await options.handler(ctx,{groups:[{key:'light',types:['light'],listingId:light._id,...shortWindow}],basket:[]});
 assert.equal(snapshot.groups.light.preferred.days,1,'checkout recommendations bill a 23-hour rental as one day');
 assert.equal(snapshot.groups.light.preferred.total,73);
 const overDayWindow={start,end,pickupTime:'10:00',returnTime:'10:01'};
 snapshot=await options.handler(ctx,{groups:[{key:'light',types:['light'],listingId:light._id,...overDayWindow}],basket:[]});
 assert.equal(snapshot.groups.light.preferred.available,true,'Valid exact-minute recommendations receive the actual stock verdict');
 assert.equal(snapshot.groups.light.preferred.days,2,'a started 24-hour period bills a second day');
 assert.equal(snapshot.groups.light.preferred.total,146);
 const booking=put('reservations',{inventoryUnitId:pool,start,end,qty:1,status:'confirmed'});snapshot=await query();assert.equal(snapshot.groups.light.preferred.available,false);await db.patch(booking._id,{status:'cancelled'});
 await db.patch(light._id,{active:false});snapshot=await query();assert.equal(snapshot.groups.light.preferred.available,false);assert(!snapshot.groups.light.options.find(r=>r._id===light._id).bookable);await db.patch(light._id,{active:true});
 const alias=listing('light','Shared pool alternative',{components:light.components});snapshot=await query({basket:[line(alias)]});assert.equal(snapshot.groups.light.preferred.available,false,'basket demand across offers sharing physical stock is included');
 const swapGroup={key:'swap',listingId:light._id,replaceListingId:alias._id,...window};
 for (const basket of [[line(alias),line(alias)],[{...line(alias),qty:2}]]) {
  const ambiguousSwap=await options.handler(ctx,{groups:[swapGroup],basket});
  assert.equal(ambiguousSwap.groups.swap.preferred.available,false,'An ambiguous source cannot free all copies in a swap stock preview');
  const [card] = ui.liveChatChoices({kind:'swap',added:{...line(light),title:light.title},removed:{listingId:alias._id}},ambiguousSwap.groups.swap,ambiguousSwap);
  assert.equal(card.added.requestable,false);
  assert.match(card.reason,/exact item and rental dates/);
 }
 const singleSwap=await options.handler(ctx,{groups:[swapGroup],basket:[line(alias)]});
 assert.equal(singleSwap.groups.swap.preferred.available,true,'One matching basket line can still be replaced');
 const laterWindow={...window,start:start+7*86400000,end:end+7*86400000};
 const disjointSwap=await options.handler(ctx,{groups:[swapGroup],basket:[line(alias),{listingId:alias._id,...laterWindow}]});
 assert.equal(disjointSwap.groups.swap.preferred.available,true,'The exact window identifies the one source line among separate bookings of a repeated listing');
 const staleSwap=await options.handler(ctx,{groups:[swapGroup],basket:[{listingId:alias._id,...laterWindow}]});
 assert.equal(staleSwap.groups.swap.replacementSourceUnconfirmed,true,'A changed basket window cannot reuse an earlier swap');
 const separatePeriods=await options.handler(ctx,{groups:[
  {key:'first',listingId:light._id,...window},{key:'second',listingId:alias._id,...laterWindow},
 ],basket:[],selectedIds:[light._id,alias._id]});
 assert.equal(separatePeriods.groups.first.preferred.available,true,'A separate selected rental period cannot consume the first card’s stock');
 assert.equal(separatePeriods.groups.second.preferred.available,true,'Both checked windows can use the same physical pool on separate dates');
 assert.equal(separatePeriods.selectionOk,true,'The combined checkout inventory check uses each selected item’s own dates');
 const laterReservation=put('reservations',{inventoryUnitId:pool,start:laterWindow.start,end:laterWindow.end,qty:1,status:'confirmed'});
 const conflictingLater=await options.handler(ctx,{groups:[
  {key:'first',listingId:light._id,...window},{key:'second',listingId:alias._id,...laterWindow},
 ],basket:[],selectedIds:[light._id,alias._id]});
 assert.equal(conflictingLater.groups.first.preferred.available,true);
 assert.equal(conflictingLater.groups.second.preferred.available,false);
 assert.equal(conflictingLater.selectionOk,false,'A real later stock conflict still blocks adding the combined selection');
 snapshot=await query({basket:[{listingId:alias._id,...laterWindow}]});
 assert.equal(snapshot.groups.light.preferred.available,true,'A separate basket window that needs recovery cannot hide independently available gear');
 await db.patch(laterReservation._id,{status:'cancelled'});
 snapshot=await query({basket:[{...line(alias),start:start+10*86400000,end:end+10*86400000}]});assert.equal(snapshot.groups.light.preferred.available,true,'another hire window does not block this period');
 const incompleteRetained = listing('light','Unknown physical pool',{stockMappingStatus:'incomplete',components:[]});
 for (const { basket, expected } of [
  {basket:[line(incompleteRetained)],expected:null},
  {basket:[{listingId:'missing retained listing',...window}],expected:null},
  {basket:[{listingId:incompleteRetained._id,...laterWindow}],expected:true},
 ]) {
  snapshot=await query({basket});
  assert.equal(snapshot.groups.light.preferred.available,expected,'Unknown retained component demand is only relevant for overlapping rental periods');
  if (expected===null) assert.equal(snapshot.groups.light.preferred.availabilityStatus,'refresh_required');
 }
 const camera=rows.find(r=>r.itemType==='camera-body'),ef=rows.find(r=>r.itemType==='lens');
 const sony=listing('camera-body','Sony body',{specs:{mount:'E',coverage:'ff'}}),eLens=listing('lens','Sony FE 90mm f/2.8 Macro G OSS',{specs:{mount:'E',coverage:'ff',lensFocal:'90'}});
 snapshot=await query({basket:[line(camera)]});assert.equal(snapshot.groups.lens.preferred.automaticEligible,true);assert.equal(snapshot.groups.lens.options.find(o=>o._id===eLens._id).automaticEligible,false);
 snapshot=await query({basket:[line(sony)]});assert.equal(snapshot.groups.lens.preferred.automaticEligible,false);assert.equal(snapshot.groups.lens.options.find(o=>o._id===eLens._id).automaticEligible,true,'basket camera edit changes the eligible native lenses');
 snapshot=await query({selectedIds:[light._id,alias._id]});assert.equal(snapshot.selectionOk,false,'whole assembly cannot add an over-allocated kit');
 snapshot=await options.handler(ctx,{groups:[{key:'light',types:['light'],listingId:light._id,start,end}],basket:[]});assert.equal(snapshot.groups.light.preferred.available,null);assert.equal(snapshot.groups.light.preferred.total,146,'pricing dates do not require a false stock verdict');
 assert.equal(snapshot.groups.light.ready,false);
 const noClockCard={kind:'add',item:{listingId:light._id,title:light.title,start:'2030-06-03',end:'2030-06-04'}};
 const unmapped=listing('light','Unmapped light',{components:[]});
 const malformed=listing('light','Malformed light',{components:[{inventoryUnitId:'',qty:1}]});
 for(const item of [unmapped,malformed]){
  const result=await options.handler(ctx,{groups:[{key:'light',types:['light'],listingId:item._id,start,end}],basket:[]});
  const choice=result.groups.light.preferred;
  assert.equal(choice.available,false,'missing physical mappings cannot claim availability before exact times');
  assert.equal(choice.bookable,false);assert.equal(choice.automaticEligible,false);
  assert(!result.groups.light.options.some(option=>option._id===item._id&&option.automaticEligible));
 }
 const deferredCard=ui.liveChatChoices(noClockCard,snapshot.groups.light,snapshot)[0];
 assert.equal(deferredCard.item.checkoutTimeCheckPending,true,'A compatible dated Gaffer card can be added without asking for exact clocks');
 assert.equal(deferredCard.item.needsTimes,false,'Missing exact clocks no longer force a detour to the listing page');
 assert.equal(deferredCard.item.available,false,'Deferring a stock check never falsely presents the item as available');
 assert.match(deferredCard.reason,/Exact times and the live stock check happen at checkout/);
 const dateLess=await options.handler(ctx,{groups:[{key:'light',types:['light'],listingId:light._id}],basket:[]});
 assert.equal(ui.liveChatChoices(noClockCard,dateLess.groups.light,dateLess)[0].item.checkoutTimeCheckPending,false,'A card without selected rental dates stays blocked');
 const oneClock=await options.handler(ctx,{groups:[{key:'light',types:['light'],listingId:light._id,start,end,pickupTime:'10:00'}],basket:[]});
 assert.equal(ui.liveChatChoices(noClockCard,oneClock.groups.light,oneClock)[0].item.checkoutTimeCheckPending,false,'An incomplete time pair is not silently discarded');
 const incompatibleGroup={...snapshot.groups.light,preferred:{...snapshot.groups.light.preferred,requestCompatible:false}};
 assert.equal(ui.liveChatChoices(noClockCard,incompatibleGroup,snapshot)[0].item.checkoutTimeCheckPending,false,'A fit-incompatible item cannot use the deferred checkout path');
 const swapCard={kind:'swap',added:noClockCard.item,removed:{listingId:'old-kit'}};
 assert.equal(ui.liveChatChoices(swapCard,snapshot.groups.light,snapshot)[0].added.checkoutTimeCheckPending,false,'Swaps remain blocked until their exact stock window can be checked');
 const original={kind:'add',item:{listingId:light._id,title:light.title,start:'2030-06-03',end:'2030-06-04',pickupTime:'10:00',returnTime:'17:00',followBasketWindow:true}};
 const pending=ui.liveChatChoices(original,null,null);assert.equal(pending[0].refreshing,true);assert.equal(pending[0].item.available,false,'pending query never leaves an actionable stale card');
 snapshot=await query();let choices=ui.liveChatChoices(original,snapshot.groups.light,snapshot);assert.equal(choices[0].item.total,146);assert(choices.slice(1).some(c=>c.item.listingId===alternative._id),'live alternatives use new catalogue records');
 const retiredOriginal={...original,item:{...original.item,total:999,pricing:{daily:333},available:true}};
 await db.patch(light._id,{active:false});
 const retiredSnapshot=await query();
 assert.equal(retiredSnapshot.groups.light.preferred.bookable,false);
 const retiredChoices=ui.liveChatChoices(retiredOriginal,retiredSnapshot.groups.light,retiredSnapshot);
 assert.equal(retiredChoices[0].item.availabilityStatus,"listing_unavailable");
 assert.equal(retiredChoices[0].item.total,undefined,"Retired listings must not display their old dated total");
 assert.equal(retiredChoices[0].item.pricing,undefined,"Retired listings must not display their old daily rate");
 assert.equal(retiredChoices[0].item.requestable,false,"Retired listings cannot be requested even with a compatible fit");
 assert(retiredChoices.slice(1).some(card=>card.item.listingId===alternative._id),"Available alternatives keep their independent cards");
 await db.patch(light._id,{active:true});
 await db.patch(light._id,{minimumRentalDays:3});
 const minimumSnapshot=await query();
 const shortHire=ui.liveChatChoices(original,minimumSnapshot.groups.light,minimumSnapshot)[0];
 assert.equal(shortHire.item.availabilityStatus,"minimum_required");
 assert.equal(shortHire.item.minimumRentalDays,3);
 assert.equal(shortHire.item.requestable,false,"A minimum rental cannot be bypassed with a stock request");
 assert.equal(shortHire.item.total,undefined,"A shorter rental has no valid equipment total");
 assert.match(shortHire.reason,/3.day minimum/i);
 const dateOnlyMinimum=await options.handler(ctx,{groups:[{key:'light',types:['light'],listingId:light._id,start,end}],basket:[]});
 const shortHireDateOnly=ui.liveChatChoices(noClockCard,dateOnlyMinimum.groups.light,dateOnlyMinimum)[0];
 assert.equal(shortHireDateOnly.item.checkoutTimeCheckPending,false,"A too-short dated suggestion cannot defer the minimum to checkout");
 await db.patch(light._id,{minimumRentalDays:1});
 await db.patch(pool,{quantityOwned:0});snapshot=await query();choices=ui.liveChatChoices(original,snapshot.groups.light,snapshot);assert.equal(choices[0].item.available,false);assert(choices.slice(1).every(c=>c.item.available===true));
 for(const r of rows)await db.patch(r.components[0].inventoryUnitId,{quantityOwned:0});
 const stockChanged=await queryAllGroups();
 for(const r of rows)assert.equal(stockChanged.groups[r.itemType].preferred.available,false,`${r.itemType} recommendation reacts when its physical inventory reaches zero`);
 const wholeAssembly=await options.handler(ctx,{groups:rows.slice(0,16).map(r=>({key:r.itemType,types:[r.itemType],listingId:r._id,...window})),basket:[],selectedIds:rows.map(r=>r._id)});
 assert.equal(wholeAssembly.selectionOk,false,'AI assembly rechecks every selected item against live stock before add-to-kit');
 for(const r of rows)await db.patch(r.components[0].inventoryUnitId,{quantityOwned:1});
 const basketAliases=rows.map(r=>listing(r.itemType,'Basket alias '+r.itemType,{components:r.components,specs:r.specs}));
 const basketChanged=await queryAllGroups(basketAliases.map(line));
 for(const r of rows){const group=basketChanged.groups[r.itemType];assert.equal(group.preferred.available,false,`${r.itemType} recommendation reacts when the basket consumes its shared physical unit`);const card={kind:'add',item:{listingId:r._id,title:r.title,start:'2030-06-03',end:'2030-06-04',pickupTime:'10:00',returnTime:'17:00',followBasketWindow:true}};const fresh=ui.liveChatChoices(card,group,basketChanged);assert.equal(fresh[0].item.available,false,`Gaffer refreshes the ${r.itemType} card after a basket change`);}
 const changed=ui.liveWindow(original.item,[{start:'2030-07-01',end:'2030-07-02',pickupTime:'11:00',returnTime:'18:00'}]);assert.equal(changed.start,Date.UTC(2030,6,1));assert.equal(changed.pickupTime,'11:00');
 assert.equal(ui.liveWindow({...original.item,start:'2030-06-03T00:00:00Z'}).start,start,'older chat UTC midnight dates remain reactive');
 assert.equal(ui.stockLines([{listingId:light._id,start:'2030-06-03T00:00:00.000Z',end:'2030-06-04'}])[0].start,start);
 assert.equal(ui.liveWindow({...original.item,start:'2030-02-30'}).start,undefined,'impossible dates are not silently rolled into another day');
 assert.equal(ui.liveWindow({...original.item,start:'2030-06-03T23:00:00-01:00'}).start,undefined,'arbitrary instants must not shift the rental day');
 assert.equal(ui.liveWindow({...original.item,estimated:true}).start,undefined,'placeholder dates plus explicit clocks cannot become confirmed availability');
 assert.equal(ui.liveWindow({...original.item,estimated:true},[{start:'2030-07-01',end:'2030-07-02',pickupTime:'11:00',returnTime:'18:00'}]).start,Date.UTC(2030,6,1),'a real basket window can replace the placeholder when linked');
 const legacyCommonPeriod = ui.liveWindow({...original.item,estimated:true},[
  {start:'2030-07-01',end:'2030-07-02'},
  {start:'2030-07-01T00:00:00Z',end:'2030-07-02T00:00:00.000Z',pickupTime:null,returnTime:''},
 ]);
 assert.equal(legacyCommonPeriod.start,Date.UTC(2030,6,1),'Equivalent legacy date-only rows are still one common real rental window');
 assert.equal(legacyCommonPeriod.pickupTime,undefined);
 assert.equal(ui.liveWindow({...original.item,estimated:true},[
  {start:'2030-07-01',end:'2030-07-02'},{start:'2030-07-01',end:'2030-07-02',pickupTime:'09:00'},
 ]).start,undefined,'Actual time differences keep the basket ambiguous');
 assert.equal(ui.liveWindow({...original.item,followBasketWindow:false},[{start:'2030-07-01',end:'2030-07-02'}]).start,start,'an explicitly different request retains its requested window');
 await assert.rejects(options.handler(ctx,{groups:Array.from({length:17},(_,i)=>({key:String(i),types:['light'],...window})),basket:[]}),/Too many/);
 console.log('PASS live recommendations and basket/inventory refresh across all 19 equipment types in AI Assembly and Gaffer: indexed authoritative catalogue, quantities, confirmed bookings, hold expiry, dates/clocks, shared basket pools, price/contents changes, native EF/E switching, assembly capacity and stale chat/alternative safety. No provider writes.');
})().catch(e=>{console.error(e);process.exitCode=1});
