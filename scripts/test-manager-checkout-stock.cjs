const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs');
const stock=h.load('convex/managerCheckoutStock.ts'),push=h.load('convex/managerCheckoutStockPush.ts');
const {currentAdminNotification}=h.load('convex/adminNotifications.ts');
const {beforeDelivery}=h.load('convex/managerNotifications.ts');
const u=h.put('inventory_units',{rmv2ItemId:'physical-battery'}),b=h.put('bookings',{status:'pending_payment'}),now=Date.now();
const hold=h.put('reservations',{inventoryUnitId:u._id,bookingId:b._id,start:now+86400000,end:now+86400000+3600000,qty:2,source:'site',status:'hold',holdExpiresAt:now+600000,endExclusive:true,turnaroundBufferMinutes:60});
const previousRows=JSON.stringify([{bookingId:String(b._id),masterItemId:u.rmv2ItemId,start:hold.start,end:hold.end,qty:hold.qty,expiresAt:hold.holdExpiresAt,endExclusive:true,bufferMinutes:60}]);
const prior=h.put('manager_checkout_stock',{key:'website',revision:1,payload:previousRows,generatedAt:now-120000,deliveredRevision:1,attempts:0,dueAt:now});
const priorRevision=prior.revision;
const scheduled=[];
const ctx={db:h.db,scheduler:{runAfter:async(...args)=>{scheduled.push(args)}},runMutation:(ref,args)=>stock[ref.split('.')[1]].handler(ctx,args)};
(async()=>{
 const first=await stock.snapshot.handler(ctx,{leaseToken:'first'});assert.deepEqual(first.rows,[],'Pending checkouts are never exported as inventory reservations');assert(first.revision>priorRevision,'The empty snapshot clears legacy basket reservations from Rental Manager');assert.equal(h.tables.get('manager_checkout_stock')[0].payload,'[]');
 await stock.record.handler(ctx,{revision:first.revision,leaseToken:'first',ok:true});assert.equal(await stock.snapshot.handler(ctx,{leaseToken:'second'}),null);
 const old=Date.now;Date.now=()=>now+61000;assert.equal(await stock.snapshot.handler(ctx,{leaseToken:'heartbeat'}),null,'Unchanged empty checkout stock no longer heartbeats every minute');Date.now=old;
 await h.db.patch(prior._id,{revision:first.revision+1,deliveredRevision:first.revision,generatedAt:now,dueAt:now,leaseToken:undefined,leaseUntil:undefined});
 const heartbeat=await stock.snapshot.handler(ctx,{leaseToken:'retry-open'});assert.equal(heartbeat.revision,first.revision+1);
 await h.db.patch(b._id,{status:'confirmed'});assert.deepEqual((await stock.snapshot.handler(ctx,{}))?.rows??[],[],'Confirmed rentals use the authoritative booking-sync feed, never checkout basket occupancy');
 await h.db.patch(b._id,{status:'pending_payment'});await h.db.patch(hold._id,{holdExpiresAt:now-1});assert.deepEqual((await stock.snapshot.handler(ctx,{})??{rows:[]}).rows,[],'Expired checkout holds do not return to the Rental Manager feed');
 await h.db.patch(hold._id,{holdExpiresAt:now+600000});await h.db.patch(u._id,{rmv2ItemId:undefined});assert.deepEqual((await stock.snapshot.handler(ctx,{})??{rows:[]}).rows,[],'Pending checkout inventory identity is irrelevant because it is not exported');
 await h.db.patch(prior._id,{attempts:11,leaseToken:'last-attempt'});
 await stock.record.handler(ctx,{revision:heartbeat.revision,leaseToken:'last-attempt',ok:false,reason:'timeout'});
 const notice=h.tables.get('admin_notifications').find(row=>row.eventKey===`checkout-stock-sync:${heartbeat.revision}`);
 assert.match((await currentAdminNotification(ctx,notice)).body,/most recent receipt/);
 for (const [error,title,action] of [
   ['http_403',/rejected the stock connection/,/sync credentials/],
   ['http_404',/endpoint unavailable/,/stock sync address/],
   ['invalid_receipt',/could not confirm the stock update/,/checkout stock revision/],
 ]) {
   await h.db.patch(prior._id,{error});
   const current=await currentAdminNotification(ctx,notice);
   assert.match(current.title,title);
   assert.match(current.body,action);
 }
 assert.equal(await currentAdminNotification(ctx,{...notice,bookingId:b._id}),null,'The shared feed failure cannot be attached to a specific renter');
 await h.db.patch(notice._id,{managerStatus:'sending',managerGeneration:1});
 assert(await beforeDelivery.handler(ctx,{notificationId:notice._id,generation:1}));
 await h.db.patch(prior._id,{error:'http_403',dueAt:now-1});
 const retried=await stock.snapshot.handler(ctx,{leaseToken:'retry-after-rejection'});
 assert.equal(retried?.revision,heartbeat.revision,'The same revision is retried after backoff so corrected settings can recover');
 await stock.record.handler(ctx,{revision:heartbeat.revision,leaseToken:'retry-after-rejection',ok:false,reason:'http_403'});
 assert.equal(h.tables.get('admin_notifications').filter(row=>row.eventKey===notice.eventKey).length,1,'Continuing retry does not repeat the admin alert');
 await h.db.patch(prior._id,{dueAt:now-1});
 assert.equal((await stock.snapshot.handler(ctx,{leaseToken:'recovered'}))?.revision,heartbeat.revision);
 await stock.record.handler(ctx,{revision:heartbeat.revision,leaseToken:'recovered',ok:true});
 assert.equal(await currentAdminNotification(ctx,notice),null,'The exact Manager receipt clears the alert');
 assert.equal(await beforeDelivery.handler(ctx,{notificationId:notice._id,generation:1}),null,'An acknowledged feed has no pending webhook warning');
 assert(await h.db.get(notice._id),'The receipt preserves the audit record');
 let recorded;
 const previousFetch=global.fetch;
 const previousEnv={enabled:process.env.RMV2_OUTBOUND_ENABLED,url:process.env.RMV2_WEBHOOK_URL,secret:process.env.RMV2_WEBHOOK_SECRET};
 try {
  process.env.RMV2_OUTBOUND_ENABLED='true';
  process.env.RMV2_WEBHOOK_URL='https://manager.fixture.invalid';
  process.env.RMV2_WEBHOOK_SECRET='fixture';
  global.fetch=async()=>new Response('not json',{status:200});
  await push.push.handler({runMutation:async (ref,args)=>{
   if(ref.endsWith('.snapshot')) return {revision:42,rows:[]};
   recorded=args;
  }});
  assert.equal(recorded?.reason,'invalid_receipt','A successful HTTP response with unreadable content is a receipt failure');
  assert.equal(recorded?.ok,false);
 } finally {
  global.fetch=previousFetch;
  for(const [key,value] of [['RMV2_OUTBOUND_ENABLED',previousEnv.enabled],['RMV2_WEBHOOK_URL',previousEnv.url],['RMV2_WEBHOOK_SECRET',previousEnv.secret]]) {
   if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
 }
 // A delivered, unchanged snapshot must still be renewed for Rental Manager's
 // bounded freshness contract. A failed heartbeat retries the same revision.
 const realNow=Date.now;
 try {
  await h.db.patch(prior._id,{revision:100,deliveredRevision:100,payload:'[]',generatedAt:now,dueAt:now,attempts:0,leaseToken:undefined,leaseUntil:undefined});
  Date.now=()=>now+539_999;
  assert.equal(await stock.snapshot.handler(ctx,{leaseToken:'too-early'}),null);
  Date.now=()=>now+540_000;
  const renewed=await stock.snapshot.handler(ctx,{leaseToken:'heartbeat-renew'});
  assert(renewed && renewed.revision>100,'A delivered unchanged snapshot must heartbeat after ten minutes');
  assert.deepEqual(renewed.rows,[]);
  assert.equal(await stock.snapshot.handler(ctx,{leaseToken:'concurrent'}),null,'A live lease prevents duplicate heartbeat sends');
  scheduled.length=0;
  await stock.record.handler(ctx,{revision:renewed.revision,leaseToken:'heartbeat-renew',ok:false,reason:'timeout'});
  assert(scheduled.some(([delay,ref])=>delay===60_000&&ref==='managerCheckoutStockPush.push'),'A transient failure schedules its bounded retry');
  assert.equal(await stock.snapshot.handler(ctx,{leaseToken:'early-retry'}),null,'Backoff applies to failed heartbeat');
  Date.now=()=>now+600_001;
  const retry=await stock.snapshot.handler(ctx,{leaseToken:'retry-heartbeat'});
  assert.equal(retry?.revision,renewed.revision,'A failed heartbeat retries the same revision');
  await stock.record.handler(ctx,{revision:retry.revision,leaseToken:'retry-heartbeat',ok:true});
  assert.equal(await stock.snapshot.handler(ctx,{leaseToken:'already-delivered'}),null);
 } finally { Date.now=realNow; }
 const cronSource=require('node:fs').readFileSync(require('node:path').join(__dirname,'../convex/crons.ts'),'utf8');
 assert.match(cronSource,/reconcile-manager-checkout-stock[^\n]*minutes:\s*10/,'The producer must run at the approved ten-minute cadence');
 console.log('PASS manager checkout outbox clears prior basket holds and never exports pending checkout reservations; revisions remain fenced. No provider writes.');
})().catch(e=>{console.error(e);process.exitCode=1});
