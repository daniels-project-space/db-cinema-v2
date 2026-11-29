const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
const stock=h.load('convex/managerCheckoutStock.ts'),push=h.load('convex/managerCheckoutStockPush.ts');
const u=h.put('inventory_units',{rmv2ItemId:'physical-battery'}),b=h.put('bookings',{status:'pending_payment'}),now=Date.now();
const hold=h.put('reservations',{inventoryUnitId:u._id,bookingId:b._id,start:now+86400000,end:now+86400000+3600000,qty:2,source:'site',status:'hold',holdExpiresAt:now+600000,endExclusive:true,turnaroundBufferMinutes:60});
const previousRows=JSON.stringify([{bookingId:String(b._id),masterItemId:u.rmv2ItemId,start:hold.start,end:hold.end,qty:hold.qty,expiresAt:hold.holdExpiresAt,endExclusive:true,bufferMinutes:60}]);
const prior=h.put('manager_checkout_stock',{key:'website',revision:1,payload:previousRows,generatedAt:now-120000,deliveredRevision:1,attempts:0,dueAt:now});
const priorRevision=prior.revision;
const ctx={db:h.db,runMutation:(ref,args)=>stock[ref.split('.')[1]].handler(ctx,args)};
(async()=>{
 const first=await stock.snapshot.handler(ctx,{leaseToken:'first'});assert.deepEqual(first.rows,[],'Pending checkouts are never exported as inventory reservations');assert(first.revision>priorRevision,'The empty snapshot clears legacy basket reservations from Rental Manager');assert.equal(h.tables.get('manager_checkout_stock')[0].payload,'[]');
 await stock.record.handler(ctx,{revision:first.revision,leaseToken:'first',ok:true});assert.equal(await stock.snapshot.handler(ctx,{leaseToken:'second'}),null);
 const old=Date.now;Date.now=()=>now+61000;const heartbeat=await stock.snapshot.handler(ctx,{leaseToken:'heartbeat'});Date.now=old;assert(heartbeat.revision>first.revision);await stock.record.handler(ctx,{revision:first.revision,leaseToken:'first',ok:true});assert.notEqual(h.tables.get('manager_checkout_stock')[0].deliveredRevision,heartbeat.revision);
 await h.db.patch(b._id,{status:'confirmed'});assert.deepEqual((await stock.snapshot.handler(ctx,{}))?.rows??[],[],'Confirmed rentals use the authoritative booking-sync feed, never checkout basket occupancy');
 await h.db.patch(b._id,{status:'pending_payment'});await h.db.patch(hold._id,{holdExpiresAt:now-1});assert.deepEqual((await stock.snapshot.handler(ctx,{})??{rows:[]}).rows,[],'Expired checkout holds do not return to the Rental Manager feed');
 await h.db.patch(hold._id,{holdExpiresAt:now+600000});await h.db.patch(u._id,{rmv2ItemId:undefined});assert.deepEqual((await stock.snapshot.handler(ctx,{})??{rows:[]}).rows,[],'Pending checkout inventory identity is irrelevant because it is not exported');
 console.log('PASS manager checkout outbox clears prior basket holds and never exports pending checkout reservations; revisions remain fenced. No provider writes.');
})().catch(e=>{console.error(e);process.exitCode=1});
