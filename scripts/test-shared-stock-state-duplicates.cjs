const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const sync = load('convex/sync.ts');
const freshness = load('convex/lib/shared_stock_sync.ts');
const windows = load('convex/lib/stockWindows.ts');
const ctx = { db, runQuery: async(ref,args)=>sync[ref.split('.')[1]].handler(ctx,args), runMutation: async(ref,args)=>sync[ref.split('.')[1]].handler(ctx,args) };
const saved = { flag: process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL, url: process.env.RMV2_WEBHOOK_URL, secret: process.env.RMV2_WEBHOOK_SECRET, fetch: global.fetch };
(async()=>{
 try {
  const now=Date.now(), snapshot={version:2,turnaroundBufferMinutes:60,checkedAt:now,stockReviewEpoch:2,units:[]};
  const row={key:'shared-stock-v1',status:'ok',lastSyncedAt:now,cursor:JSON.stringify({checkedAt:now,version:2,turnaroundBufferMinutes:60,stockReviewEpoch:2}),stockCheckSequence:1};
  put('rmv2_sync_state',row);put('rmv2_sync_state',row);
  process.env.RMV2_WEBHOOK_URL='https://fixture-manager.convex.site/dbcinema/booking-sync';process.env.RMV2_WEBHOOK_SECRET='fixture';
  global.fetch=async()=>({ok:true,json:async()=>({protocolVersion:1,status:'success',path:'items:sharedStockForStorefront',value:[snapshot]})});
  for(const enabled of [false,true]) {
   if(enabled)process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL='true';else delete process.env.SHARED_STOCK_QUARANTINE_EXPERIMENTAL;
   for(const operation of [()=>freshness.hasFreshSharedStock(ctx),()=>windows.stockTimePrecision(ctx),()=>sync.sharedStockSyncFreshness.handler(ctx,{maxAgeMs:300000}),()=>sync.beginSharedStockCheck.handler(ctx,{}),()=>sync.invalidateSharedStock.handler(ctx,{checkSequence:1}),()=>sync.applySharedStock.handler(ctx,{snapshot,checkSequence:1}),()=>sync.syncHyggloReservations.handler(ctx,{force:true})])
    await assert.rejects(operation(),/Duplicate shared stock sync state/);
  }
  console.log('PASS duplicate shared stock state fails closed across freshness, precision, sequence, apply and actual refresh handlers in both modes');
 } finally { global.fetch=saved.fetch;for(const [key,value] of [['SHARED_STOCK_QUARANTINE_EXPERIMENTAL',saved.flag],['RMV2_WEBHOOK_URL',saved.url],['RMV2_WEBHOOK_SECRET',saved.secret]])value===undefined?delete process.env[key]:process.env[key]=value; }
})().catch(error=>{console.error(error);process.exitCode=1});
