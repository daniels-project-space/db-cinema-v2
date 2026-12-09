const assert=require('node:assert/strict');
const {load,db,put,putFreshSharedStock}=require('./lib/rentalTestHarness.cjs');
const {sets,forCart}=load('convex/cartReplacements.ts');
const {switchCartSet,addCartReplacement}=load('shared/cartReplacementSet.ts');
const start=Date.UTC(2030,1,1),end=start+2*86400000,ctx={db};
function make(title,capacity=1,extra={}){const unit=put('inventory_units',{name:title,quantityOwned:capacity});return put('listings',{title,slug:title,active:true,category:'Cameras',itemType:'camera-body',components:[{inventoryUnitId:unit._id,qty:1}],pricing:{daily:40},depositAmount:1000,...extra});}
(async()=>{
 putFreshSharedStock();
 const source=make('Unavailable camera',0),a=make('Camera A'),b=make('Camera B'),c=make('Camera C');
 const mixed=make('Sony FX3 camera + 2x lenses',0);
 const mixedLine=[{key:'mixed-request',listingId:mixed._id,start,end}];
 const mixedSets=await sets.handler(ctx,{items:mixedLine,sourceKey:'mixed-request'});
 assert.equal(mixedSets.status,'ready');assert.deepEqual(mixedSets.options,[],'A lens quantity must not be presented as a complete camera replacement');
 assert.equal(mixedSets.requested,null,'The requested primary quantity is not guessed from a secondary lens count');
 assert.equal(mixedSets.searchLimited,true,'An ambiguous kit count is disclosed as needing a team check');
 const mixedSingles=await forCart.handler(ctx,{items:mixedLine,limit:20});
 assert.deepEqual(mixedSingles.results['mixed-request'],[],'Ambiguous mixed-kit quantities must not produce unchecked single-item switches');
 const mixedAvailable=make('2x FX3 cameras + 2x lenses',2);
 const ambiguousCandidate=await forCart.handler(ctx,{items:[{key:'plain-request',listingId:source._id,start,end}],limit:20});
 assert(!ambiguousCandidate.results['plain-request'].some(item=>item.listingId===mixedAvailable._id),'An ambiguous replacement kit is not assumed to contain a particular camera count');
 const ambiguousSets=await sets.handler(ctx,{items:[{key:'plain-request',listingId:source._id,start,end}],sourceKey:'plain-request',limit:20});
 assert(!ambiguousSets.singles.some(item=>item.listingId===mixedAvailable._id),'Ambiguous candidate kits are excluded from separate suggestions too');
 const one=[{key:'one-request',listingId:source._id,start,end}];
 for(const badUnit of [source.components[0].inventoryUnitId,a.components[0].inventoryUnitId]){
  const flakyCtx={db:{...db,get:async id=>{if(id===badUnit)throw Error('Synthetic stock read failure');return db.get(id)}}};
  assert.equal((await sets.handler(flakyCtx,{items:one,sourceKey:'one-request'})).status,'refresh_required','An unknown stock read is not reported as a checked replacement set');
  assert.equal((await forCart.handler(flakyCtx,{items:one,limit:20})).status,'refresh_required',`An unknown stock read for ${badUnit} is not reported as a checked individual replacement`);
 }
 const timedSource={key:'morning-request',listingId:source._id,start,end:start,pickupTime:'09:00',returnTime:'10:00'};
 const laterSameListing={key:'later-camera',listingId:a._id,start,end:start,pickupTime:'14:00',returnTime:'16:00'};
 const sameDay=await forCart.handler(ctx,{items:[timedSource,laterSameListing],limit:20});
 assert.equal(sameDay.status,'ready');
 assert(sameDay.results[timedSource.key].some(item=>item.listingId===a._id),'A different same-day rental window can use the same physical replacement when stock and turnaround permit it');
 const overlapping=await forCart.handler(ctx,{items:[timedSource,{...laterSameListing,pickupTime:'10:00',returnTime:'12:00'}],limit:20});
 assert(!overlapping.results[timedSource.key].some(item=>item.listingId===a._id),'The same replacement is excluded when the periods overlap or violate turnaround');
 const unrelated=[{key:'available',listingId:a._id,start,end},{key:'unavailable',listingId:source._id,start,end}];
 let check=await sets.handler(ctx,{items:unrelated,sourceKey:'available'});
 assert.equal(check.sourceAvailable,true,'An available line is distinguishable from an unavailable line without alternatives');
 assert.deepEqual(check.options,[], 'An unrelated unavailable item must not cause replacement offers for an available item');
 assert.deepEqual(check.singles,[]);
 const competing=put('listings',{...a,_id:'competing-a',title:'Competing camera'});
 check=await sets.handler(ctx,{items:[unrelated[0],{key:'competing',listingId:competing._id,start,end}],sourceKey:'available'});
 assert(check.options.length, 'A retained kit competing for the same physical unit still needs alternatives');
 const items=Array.from({length:3},(_,i)=>({key:'request-'+i,listingId:source._id,start,end}));
 await db.patch(a.components[0].inventoryUnitId,{quantityOwned:2});
 let retainedMatch=await sets.handler(ctx,{items:[{key:'requested-one',listingId:source._id,start,end},{key:'already-in-kit',listingId:a._id,start,end}],sourceKey:'requested-one',limit:20});
 assert(retainedMatch.options.some(option=>option.items.some(item=>item.listingId===a._id)), 'An existing rental of the same listing does not prevent offering an independently available second unit');
 await db.patch(a.components[0].inventoryUnitId,{quantityOwned:1});
 retainedMatch=await sets.handler(ctx,{items:[{key:'requested-one',listingId:source._id,start,end},{key:'already-in-kit',listingId:a._id,start,end}],sourceKey:'requested-one',limit:20});
 assert(!retainedMatch.options.some(option=>option.items.some(item=>item.listingId===a._id)), 'The second unit is never offered when the retained rental consumes the only one');
 let result=await sets.handler(ctx,{items,sourceKey:items[0].key});
 assert.equal(result.requested,3);assert.equal(result.keys.length,3);assert(result.options.length);
 assert.equal(result.originalTotal,324,'Compare the full requested quantity at the same discounted rental duration');
 assert.equal(result.options[0].items.length,3);assert.equal(new Set(result.options[0].items.map(i=>i.listingId)).size,3);
 assert(result.options[0].items.every(i=>i.days===3));
 put('reservations',{inventoryUnitId:a.components[0].inventoryUnitId,start,end,qty:1,status:'confirmed'});
 result=await sets.handler(ctx,{items,sourceKey:items[0].key});assert.equal(result.options.length,0,'Never offer two available cameras as fulfillment of three');
 assert.equal(result.singles.length,2,'Still offer available individual alternatives when a complete set cannot fit');
 await db.patch(b.components[0].inventoryUnitId,{quantityOwned:2});
 result=await sets.handler(ctx,{items,sourceKey:items[0].key});assert.equal(result.options[0].items.length,3);assert.equal(result.options[0].items.filter(i=>i.listingId===b._id).length,2);
 const alias=put('listings',{...c,_id:'alias-c',title:'Another C kit'});
 const retained={key:'keep',listingId:alias._id,start,end};
 result=await sets.handler(ctx,{items:[...items,retained],sourceKey:items[0].key});assert.equal(result.options.length,0,'Retained aliased kit consumes the same physical camera');
 await db.patch(b._id,{unavailableDates:['2030-02-02']});
 result=await sets.handler(ctx,{items,sourceKey:items[0].key});assert.equal(result.options.length,0,'Date blocks are checked for complete sets');
 const current=[{key:'one',start:'2030-02-01',end:'2030-02-03'},{key:'keep',start:'2030-02-01',end:'2030-02-03'}];
 const replacement={key:'new',start:'2030-02-01',end:'2030-02-03'};
 assert.deepEqual(switchCartSet(current,JSON.stringify(current),['one'],[replacement]),[current[1],replacement]);
 const full=Array.from({length:100},(_,index)=>({key:`line-${index}`,start:'2030-02-01',end:'2030-02-03'}));
 assert.equal(switchCartSet(full,JSON.stringify(full),['line-0'],[replacement]).length,100,'A replacement can preserve a 100-line basket');
 assert.throws(()=>switchCartSet(full,JSON.stringify(full),['line-0'],[replacement,{...replacement,key:'extra'}]),/up to 100/,'A set replacement cannot exceed the checkout line limit');
 const oversized=[...full,{...replacement,key:'legacy-extra'}];
 assert.throws(()=>switchCartSet(oversized,JSON.stringify(oversized),['line-0'],[replacement]),/up to 100/,'Legacy oversized baskets must shrink before another set can be applied');
 assert.equal(switchCartSet(oversized,JSON.stringify(oversized),['line-0','line-1'],[replacement]).length,100,'A replacement can repair an oversized legacy basket');
 assert.throws(()=>addCartReplacement(full,JSON.stringify(full),'line-0',replacement),/no longer valid/,'An individual alternative cannot exceed the checkout line limit');
 assert.throws(()=>switchCartSet([...current,{key:'changed'}],JSON.stringify(current),['one'],[replacement]),/basket changed/);
 assert.throws(()=>switchCartSet(current,JSON.stringify(current),['one'],[{...replacement,end:'2030-02-04'}]),/dates/);
 assert.deepEqual(addCartReplacement(current,JSON.stringify(current),'one',replacement),[...current,replacement],'Individual additions preserve demand request');
 assert.throws(()=>addCartReplacement(current,JSON.stringify(current),'one',{...replacement,end:'2030-02-04'}),/dates/);
 assert.throws(()=>addCartReplacement([...current,replacement],JSON.stringify(current),'one',replacement),/basket changed/);
 const packSource=make('7x Unavailable camera pack',0,{category:'Pack cameras'});
 const packs=[2,3,4].map(size=>{
  const unit=put('inventory_units',{name:`${size} camera bodies`,quantityOwned:size});
  return put('listings',{title:`${size}x Camera pack`,slug:`pack-${size}`,active:true,category:'Pack cameras',itemType:'camera-body',components:[{inventoryUnitId:unit._id,qty:size}],pricing:{daily:40},depositAmount:1000});
 });
 const packed=[{key:'pack-request',listingId:packSource._id,start,end}];
 result=await sets.handler(ctx,{items:packed,sourceKey:'pack-request'});
 assert.equal(result.requested,7);assert.equal(result.options.length,1);
 assert.deepEqual(result.options[0].items.map(i=>i.listingId),[packs[1]._id,packs[2]._id],'Backtrack past the tempting two-camera pack to select three plus four');
 put('reservations',{inventoryUnitId:packs[2].components[0].inventoryUnitId,start,end,qty:1,status:'active'});
 result=await sets.handler(ctx,{items:packed,sourceKey:'pack-request'});
 assert.equal(result.options.length,0,'Query-local stock cache cannot hide a new reservation on the next request');
 const sellerKit=require('../data/rental-contents.json').find(record=>record.productId===1048266);
 assert(sellerKit?.contents.included.includes('2x tripod'));
 const quantities=[2,2,2,6,2,2,4];
 const components=sellerKit.contents.included.map((name,index)=>({
  inventoryUnitId:put('inventory_units',{name,quantityOwned:quantities[index]})._id,
  qty:quantities[index],
 }));
 const category='FX3 packages';
 const kit=make('2x Sony FX3 FX 3 4K Camera Kit Full Frame A7S III Video FX III Camera Package',0,{
  category,hyggloProductId:sellerKit.productId,rentalContents:sellerKit.contents,
  marketingOnlySource:'rental_manager',marketingOnly:false,
  stockMappingStatus:'incomplete',components:components.slice(0,4),
 });
 const body=make('Sony FX3 body only',0,{
  category,stockMappingStatus:'complete',components:[{...components[0],qty:1}],
 });
 const bodyPack=make('2x Sony FX3 bodies only',0,{
  category,stockMappingStatus:'complete',components:[components[0]],
 });
 const kitLine=[{key:'fx3-kit-1048266',listingId:kit._id,start,end}];
 const lookupKit=()=>sets.handler(ctx,{items:kitLine,sourceKey:kitLine[0].key,limit:10});
 const switchKit=()=>forCart.handler(ctx,{items:kitLine,limit:10});
 const incomplete=await lookupKit();
 assert.equal(incomplete.status,'ready');
 assert.deepEqual(incomplete.options,[],'Two camera bodies are never a complete replacement for the documented FX3 kit');
 assert.equal(incomplete.coverage,'partial');
 assert(incomplete.singles.some(item=>item.listingId===body._id));
 const incompleteSwitch=await switchKit();
 assert.deepEqual(incompleteSwitch.results[kitLine[0].key],[],'An individual switch cannot drop the lenses, tripods and media');
 assert.equal(incompleteSwitch.coverageByKey[kitLine[0].key],'review_required');
 assert.equal(incompleteSwitch.lineStatusByKey[kitLine[0].key],'unavailable');
 const otherDates={...kitLine[0],key:'fx3-1048266-later',start:start+5*86400000,end:end+5*86400000};
 const laterFx3=await sets.handler(ctx,{items:[...kitLine,otherDates],sourceKey:otherDates.key,limit:10});
 assert.equal(laterFx3.coverage,'partial');
 assert.deepEqual(laterFx3.keys,[otherDates.key]);
 assert.deepEqual(laterFx3.options,[]);
 assert(laterFx3.singles.some(item=>item.listingId===body._id),'The exact incomplete kit can show available separate gear for a disjoint rental');
 assert.equal((await sets.handler(ctx,{items:[...kitLine,{...otherDates,start:end}],sourceKey:otherDates.key,limit:10})).status,'refresh_required');
 const underfilled=make('2x Sony FX3 kit with one tripod',0,{
  category,stockMappingStatus:'complete',components:components.map((row,index)=>index===2?{...row,qty:1}:row),
 });
 const complete=make('2x Sony FX3 cinema package',0,{category,stockMappingStatus:'complete',components});
 const half=make('Sony FX3 single cinema kit',0,{
  category,stockMappingStatus:'complete',components:components.map(row=>({...row,qty:row.qty/2})),
 });
 assert.deepEqual((await lookupKit()).options,[],'An incomplete source cannot attest full coverage from a candidate title or provisional mapping');
 await db.patch(kit._id,{stockMappingStatus:'complete',components,unavailableDates:['2030-02-02']});
 const confirmed=await lookupKit();
 assert(confirmed.options.some(option=>option.items.length===1&&option.items[0].listingId===complete._id),'A fully mapped complete package remains eligible');
 assert(confirmed.options.some(option=>option.items.length===2&&option.items.every(item=>item.listingId===half._id)),'Two stock-checked half kits can cover every component quantity');
 assert(confirmed.options.every(option=>option.items.every(item=>![body._id,bodyPack._id,underfilled._id].includes(item.listingId))));
 assert.deepEqual((await switchKit()).results[kitLine[0].key].map(item=>item.listingId),[complete._id],'Only the fully verified single-listing switch qualifies');
 const availablePack=await forCart.handler(ctx,{items:[{...kitLine[0],listingId:complete._id}],limit:10});
 assert.equal(availablePack.lineStatusByKey[kitLine[0].key],'available');
 assert.deepEqual(availablePack.results[kitLine[0].key],[],'A checked available line has no replacement suggestions');
 const missingPack=await forCart.handler(ctx,{items:[{...kitLine[0],listingId:'missing-pack'}],limit:10});
 assert.equal(missingPack.lineStatusByKey[kitLine[0].key],'unconfirmed');
 await db.patch(components[2].inventoryUnitId,{quantityOwned:1});
 const limited=await lookupKit();
 assert.deepEqual(limited.options,[],'Exact component coverage also requires live quantity for every piece');
 assert.equal(limited.coverage,'partial');
 assert.deepEqual((await switchKit()).results[kitLine[0].key],[]);
 console.log('PASS replacement quantities, exact FX3 kit coverage, partial options, stock and stale basket checks.');
})().catch(e=>{console.error(e);process.exitCode=1});
