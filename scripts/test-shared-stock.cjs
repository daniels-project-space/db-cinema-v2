const assert=require('node:assert/strict');const {load,db,put,tables}=require('./lib/rentalTestHarness.cjs');
const sync=load('convex/sync.ts'),availability=load('convex/availability.ts'),replacements=load('convex/cartReplacements.ts'),bookings=load('convex/bookings.ts');
const start=Date.UTC(2030,0,2),day=86400000,ctx={db,scheduler:{runAfter:async()=>{}}},stamp=Date.now();
const body=put('inventory_units',{name:'Sony FX3',sku:'mi-body',quantityOwned:2,active:true,rmv2ItemId:'body'}),alt=put('inventory_units',{name:'Sony A7 V',sku:'mi-alternative',quantityOwned:2,active:true,rmv2ItemId:'alternative'});
const listing=unit=>put('listings',{title:unit.name,slug:unit.name,category:'Cameras',itemType:'camera-body',active:true,components:[{inventoryUnitId:unit._id,qty:1}],pricing:{daily:50},depositAmount:1000});
const source=listing(body),alternative=listing(alt);source.hyggloProductId=10;const removed=put('inventory_units',{name:'Removed master',rmv2ItemId:'deleted-master',active:true,quantityOwned:20});let tick=0;
const snapshot=(windows,qty=2)=>({version:2,turnaroundBufferMinutes:60,checkedAt:stamp+(++tick),units:[{masterItemId:'body',active:true,quantityOwned:qty,windows},{masterItemId:'alternative',active:true,quantityOwned:2,windows:[]}]});
const apply=s=>sync.applySharedStock.handler(ctx,{snapshot:s}),cart=async(items=[{listingId:source._id,start,end:start}])=>availability.forCart.handler(ctx,{items});
(async()=>{
 // A legacy primary-only mirror is replaced; unrelated website holds survive.
 put('reservations',{source:'hygglo',inventoryUnitId:body._id,start,end:start,qty:100,status:'confirmed'});const web=put('reservations',{source:'site',inventoryUnitId:alt._id,start,end:start,qty:1,status:'confirmed'});
 const s=snapshot([{start:start-day,end:start+day,qty:2}]);assert.equal((await apply(s)).mirrored,1);assert.equal(removed.quantityOwned,0);assert.equal(removed.active,false,'Deleted masters do not leave stale rentable capacity');assert.equal((await cart())[source._id].ok,false);assert.equal((await availability.forListing.handler(ctx,{listingId:source._id,start,end:start})).available,0);
 const choices=await replacements.forCart.handler(ctx,{items:[{key:'body',listingId:source._id,start,end:start}]});assert.equal(choices.results.body[0].listingId,alternative._id,'Replacements use unaffected stock and retain website occupancy');assert(tables.get('reservations').some(r=>r._id===web._id));
 const booking=put('bookings',{status:'pending_payment',lineItems:[{listingId:source._id,start,end:start,qty:1}]});await assert.rejects(bookings.placeHolds.handler(ctx,{bookingId:booking._id,ttlMs:60000}),/already reserved/);
 const rows=JSON.stringify(tables.get('reservations'));
 const stockReads=[],stockWrites=[];
 const stockQuery=db.query.bind(db),stockPatch=db.patch.bind(db),stockInsert=db.insert.bind(db),stockDelete=db.delete.bind(db);
 db.query=(table)=>{stockReads.push(table);return stockQuery(table);};
 db.patch=async(id,patch)=>{stockWrites.push(id);return stockPatch(id,patch);};
 db.insert=async(table,data)=>{stockWrites.push(table);return stockInsert(table,data);};
 db.delete=async(id)=>{stockWrites.push(id);return stockDelete(id);};
 try{
  assert.equal((await apply(s)).alreadyApplied,true);
  assert.deepEqual(stockWrites,[],'An unchanged snapshot performs no writes');
  assert.deepEqual(stockReads,['rmv2_sync_state'],'An unchanged snapshot reads only the state row');
 }finally{db.query=stockQuery;db.patch=stockPatch;db.insert=stockInsert;db.delete=stockDelete;}
 assert.equal(JSON.stringify(tables.get('reservations')),rows,'Exact source replay leaves allocations untouched');
 const freshSame={...s,checkedAt:stamp+(++tick)};assert.equal((await apply(freshSame)).alreadyApplied,true);assert.equal(JSON.stringify(tables.get('reservations')),rows,'Newer identical live receipt advances freshness without reservation churn');
 assert.equal(JSON.parse((await db.query('rmv2_sync_state').withIndex('by_key',q=>q.eq('key','shared-stock-v1')).first()).cursor).checkedAt,freshSame.checkedAt);
 await assert.rejects(apply({...s,checkedAt:s.checkedAt-1}),/Stale/);await assert.rejects(apply({...freshSame,units:s.units.map(u=>({...u,windows:[]}))}),/Conflicting/);assert.equal(JSON.stringify(tables.get('reservations')),rows,'Old/conflicting responses cannot free current occupancy');
 const stockState=await db.query('rmv2_sync_state').withIndex('by_key',q=>q.eq('key','shared-stock-v1')).first();
 const priorCursor=JSON.parse(stockState.cursor);
 await db.patch(stockState._id,{cursor:JSON.stringify({...priorCursor,fingerprint:JSON.stringify({version:freshSame.version,turnaroundBufferMinutes:freshSame.turnaroundBufferMinutes,units:freshSame.units})})});
 const reordered={...freshSame,units:[...freshSame.units].reverse()};
 assert.equal((await apply(reordered)).alreadyApplied,true,'The same Manager receipt is idempotent even when physical pools arrive in another order');
 const newerReordered={...reordered,checkedAt:stamp+(++tick)};
 assert.equal((await apply(newerReordered)).alreadyApplied,true,'A newer receipt with reordered identical pools refreshes stock without writes to reservations');
 assert.equal(JSON.stringify(tables.get('reservations')),rows);
 const mirroredReservation=(await db.query('reservations').collect()).find(row=>row.source==='hygglo');
 await db.patch(mirroredReservation._id,{bookingId:booking._id});
 const trusted=await apply(newerReordered);
 assert.equal(trusted.alreadyApplied,true);assert.equal(trusted.mirrored,0);assert.equal((await db.get(mirroredReservation._id)).bookingId,booking._id,'An unchanged snapshot does not rescan local occupancy');
 const refreshState=await db.query('rmv2_sync_state').withIndex('by_key',q=>q.eq('key','shared-stock-v1')).first();
 await db.patch(refreshState._id,{stockMappingRefreshRequired:true});
 const repaired=await apply(newerReordered);
 assert.equal(repaired.mirrored,1,'A mapping refresh still reconciles local occupancy against the cached receipt');
 const repairedReservation=(await db.query('reservations').collect()).find(row=>row.source==='hygglo');
 assert.equal(repairedReservation.bookingId,undefined,'An external occupied window cannot be excluded as a website booking’s own stock');
 // Non-overlapping hires during one day use their peak, not their sum.
 await apply(snapshot([{start:start+3600000,end:start+7200000,qty:1},{start:start+10800000,end:start+14400000,qty:1}]));// Both one-hour hires end before 05:00 London, so every 09:00-22:00 handover slot has both units free.
 assert.equal((await availability.forListing.handler(ctx,{listingId:source._id,start,end:start})).available,2);assert.equal((await cart())[source._id].ok,true);assert.equal((await cart([{listingId:source._id,start,end:start},{listingId:source._id,start,end:start}]))[source._id].ok,true,'Two date-only lines fit when both units are free across handover hours');assert.equal((await cart([{listingId:source._id,start,end:start},{listingId:source._id,start,end:start},{listingId:source._id,start,end:start}]))[source._id].ok,false,'Three date-only lines exceed the two owned units');
 // Midnight release and a buffer crossing midnight are distinct.
 await apply(snapshot([{start:start-day,end:start,qty:2}]));assert.equal((await cart())[source._id].ok,true);
 await apply(snapshot([{start:start-day,end:start+1800000,qty:2}]));assert.equal((await cart())[source._id].ok,true,'A previous-day hire released at 00:30 London leaves every 09:00-22:00 handover slot free');await apply(snapshot([{start:start-day,end:start+22*3600000,qty:2}]));assert.equal((await cart())[source._id].ok,false,'A previous-day hire held until 22:00 London blocks every handover slot');
 await apply(snapshot([],1));assert.equal(body.quantityOwned,1,'Current master reductions update without waiting for a catalogue refresh');assert.equal((await cart())[source._id].ok,true);
 const catalogue=(id,slug,quantity)=>({hyggloProductId:id,slug,title:'Source camera',category:'Cameras',itemType:'camera-body',stockMappingStatus:'complete',stockComponents:[{masterItemId:id===10?'body':'later',name:'Source camera',qty:1,quantityOwned:quantity,active:true,replacementCost:1000}],sizeScore:1,weightKg:1,sourceImages:[],pricing:{daily:50},depositAmount:1000,minimumRentalDays:1,unavailableDates:[]});
 await sync.applyCatalog.handler(ctx,{items:[catalogue(10,source.slug,99)]});assert.equal(body.quantityOwned,1,'A slower catalogue must not overwrite newer authoritative capacity');

 await apply(snapshot([],0));assert.equal((await cart())[source._id].ok,false);
 const waiting=snapshot([]);waiting.units.push({masterItemId:'later',active:true,quantityOwned:1,windows:[{start,end:start+day,qty:1}]});await apply(waiting);await sync.applyCatalog.handler(ctx,{items:[catalogue(20,'later-listing',99)]});const later=await db.query('listings').withIndex('by_slug',q=>q.eq('slug','later-listing')).first();const newUnit=await db.get(later.components[0].inventoryUnitId);assert.equal(newUnit.quantityOwned,0,'A new mapping awaits verified shared capacity');assert.equal(newUnit.active,false);await apply(waiting);assert.equal(newUnit.quantityOwned,1,'A cached receipt must populate a newly mapped physical pool');assert.equal((await availability.forListing.handler(ctx,{listingId:later._id,start:start+day,end:start+day})).available,1);assert.equal((await availability.forListing.handler(ctx,{listingId:later._id,start,end:start})).available,0,'Cached receipt repairs its exact occupancy as well');
 const unmapped=put('inventory_units',{sku:'mi-discovered',name:'Legacy camera awaiting mapping',active:true,quantityOwned:7});
 const beforeMapping=snapshot([]);beforeMapping.units.push({masterItemId:'discovered',active:true,quantityOwned:1,windows:[{start,end:start+day,qty:1}]});
 await apply(beforeMapping);
 const sourceCatalogue=catalogue(30,'mapped-legacy-camera',99);
 sourceCatalogue.stockComponents[0].masterItemId='discovered';
 await sync.applyCatalog.handler(ctx,{items:[sourceCatalogue]});
 const mapped=await db.query('listings').withIndex('by_slug',q=>q.eq('slug','mapped-legacy-camera')).first();
 assert.equal(mapped.components[0].inventoryUnitId,unmapped._id,'Matching legacy SKUs reuse their physical record');
 assert.equal((await availability.forListing.handler(ctx,{listingId:mapped._id,start,end:start})).available,0,'A newly mapped legacy SKU cannot lend its unverified seven units before the Manager receipt is reconciled');
 assert.equal(await sync.sharedStockSyncFreshness.handler(ctx,{maxAgeMs:300000}),null,'A new physical mapping must invalidate the cached shortcut so the next cart refresh actually reconciles it');
 await apply(beforeMapping);
 assert.equal((await availability.forListing.handler(ctx,{listingId:mapped._id,start,end:start})).available,0,'Reconciliation restores the bound one-unit capacity and its occupied dates');
 assert.equal((await availability.forListing.handler(ctx,{listingId:mapped._id,start:start+day,end:start+day})).available,1);
 assert(await sync.sharedStockSyncFreshness.handler(ctx,{maxAgeMs:300000}),'The receipt makes the newly mapped inventory reusable again');
 const before=JSON.stringify([...tables]);for(const mutate of [s=>({...s,version:0}),s=>({...s,checkedAt:NaN}),s=>({...s,units:[...s.units,s.units[0]]}),s=>({...s,units:[{...s.units[0],quantityOwned:-1}]}),s=>({...s,units:[{...s.units[0],active:false}]}),s=>({...s,units:[{...s.units[0],windows:[{start,end:start,qty:1}]}]}),s=>({...s,units:[{...s.units[0],windows:[{start,end:start+day,qty:1},{start,end:start+day,qty:1}]}]})])await assert.rejects(apply(mutate(snapshot([]))),/Invalid shared/);assert.equal(JSON.stringify([...tables]),before,'Bad batches do not partially free stock or alter capacity');
 put('inventory_units',{...body,_id:'duplicate-body-pool'});const duplicateBefore=JSON.stringify([...tables]);await assert.rejects(apply(snapshot([])),/not unique/);assert.equal(JSON.stringify([...tables]),duplicateBefore,'Ambiguous physical pools reject before releasing any source holds');
 process.env.SHARED_STOCK_SNAPSHOT_GENERATION_EXPERIMENTAL='true';
 try{
  await db.delete('duplicate-body-pool');
  const stored=JSON.parse((await db.query('rmv2_sync_state').withIndex('by_key',q=>q.eq('key','shared-stock-v1')).first()).cursor);
  const seen=new Set();
  const units=(await db.query('inventory_units').collect()).flatMap(unit=>unit.rmv2ItemId&&!seen.has(unit.rmv2ItemId)?(seen.add(unit.rmv2ItemId),[{masterItemId:unit.rmv2ItemId,active:!!unit.active,quantityOwned:unit.quantityOwned??0,windows:[]}]) : []);
  const first={version:2,turnaroundBufferMinutes:60,checkedAt:Math.max(Date.now(),stored.checkedAt+1),stockGeneration:1,units};
  await apply(first);
  const generationReads=[],generationWrites=[];
  const generationQuery=db.query.bind(db),generationPatch=db.patch.bind(db),generationInsert=db.insert.bind(db),generationDelete=db.delete.bind(db);
  db.query=(table)=>{generationReads.push(table);return generationQuery(table);};
  db.patch=async(id,patch)=>{generationWrites.push(id);return generationPatch(id,patch);};
  db.insert=async(table,data)=>{generationWrites.push(table);return generationInsert(table,data);};
  db.delete=async(id)=>{generationWrites.push(id);return generationDelete(id);};
  try{
   assert.equal((await apply(first)).alreadyApplied,true);
   assert.deepEqual(generationWrites,[]);
   assert.deepEqual(generationReads,['rmv2_sync_state'],'A matching stock generation reads only the state row');
   generationReads.length=0;
   const nextGeneration={...first,stockGeneration:2,checkedAt:first.checkedAt+1};
   await apply(nextGeneration);
   assert(generationReads.includes('inventory_units')&&generationReads.includes('reservations'),'A new stock generation still reconciles local rows');
  }finally{db.query=generationQuery;db.patch=generationPatch;db.insert=generationInsert;db.delete=generationDelete;}
 }finally{delete process.env.SHARED_STOCK_SNAPSHOT_GENERATION_EXPERIMENTAL;}
 console.log('PASS actual shared stock sync/cart/replacements/holds: atomic canonical capacity and occupancy, website-ledger preservation, exact replay and cached mapping repair, stale/conflicting receipt rejection, slower-catalogue capacity protection, disjoint peak, midnight/cross-midnight buffers, exact reductions/deleted masters/zero, ambiguous pools and whole-batch validation. Synthetic source/database; no provider writes.');
})().catch(e=>{console.error(e);process.exitCode=1});
