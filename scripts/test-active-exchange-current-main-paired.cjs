// Real website and Rental Manager handlers with isolated in-memory data and transport.
const assert = require('node:assert/strict');
const path = require('node:path');
const h = require('./lib/rentalTestHarness.cjs');
if (!process.env.SYNTHETIC_MANAGER_REPO) throw Error('Set SYNTHETIC_MANAGER_REPO to the Rental Manager checkout under test.');
const routes=[];
h.setMock('convex/server', { ...require('convex/server'), httpRouter: () => ({ route(route) {routes.push(route)} }) });
h.setMock('./auth', { authComponent: { registerRoutes() {}, safeGetAuthUser() {} }, createAuth() {} });
h.setMock('./owner_functions', { mutation: x => x, query: x => x, requireOwner: async () => {} });
const root = path.resolve(process.env.SYNTHETIC_MANAGER_REPO);
const stock = h.load(path.join(root, 'convex/dbcinema_shared_stock.ts'));
const custody = h.load(path.join(root, 'convex/dbcinema_exchange_plans.ts'));
h.load(path.join(root, 'convex/http.ts'));
const stockRoute=routes.find(route=>route.path==='/dbcinema/shared-stock'&&route.method==='POST').handler;
const handoverRoute=routes.find(route=>route.path==='/dbcinema/active-exchange-handover'&&route.method==='POST').handler;
const dispatch = h.load('convex/activeExchangeManagerDispatch.ts');
const full = h.load('convex/activeExchangeFullHandover.ts');
const tables = { items: [], reservations: [], hygglo_product_index: [], listing_resolution_override: [], insurance_claims: [], owner_unavailability: [], vacation_periods: [], stock_approval_claims: [], dbcinema_shared_stock_claims: [], dbcinema_shared_stock_authority_state:[],dbcinema_shared_stock_booking_releases:[],storefront_checkout_stock:[],stock_input_cache_state:[],stock_input_cache_blobs:[],hygglo_products:[],online_listings:[],dbcinema_exchange_plan_evidence: [], dbcinema_exchange_pending_plans: [], dbcinema_exchange_observations: [] };
let serial=0;
const managerDb = {
 query(table) { let rows=[...(tables[table]??[])]; const q={withIndex(_name,fn){const filter={eq(key,value){rows=rows.filter(row=>row[key]===value);return filter;},gte(key,value){rows=rows.filter(row=>row[key]>=value);return filter;},lte(key,value){rows=rows.filter(row=>row[key]<=value);return filter;}};fn?.(filter);return q;},collect:async()=>rows,take:async count=>rows.slice(0,count),first:async()=>rows[0]??null,unique:async()=>{if(rows.length>1)throw Error('not unique');return rows[0]??null;}};return q; },
 normalizeId:(table,id)=>tables[table]?.some(row=>row._id===id)?id:null,
 get:async id=>Object.values(tables).flat().find(row=>row._id===id)??null,
 insert:async(table,value)=>{const id=`manager-${++serial}`;(tables[table]??=[]).push({...value,_id:id});return id;},
 patch:async(id,value)=>{const row=Object.values(tables).flat().find(item=>item._id===id);if(!row)throw Error('missing');Object.assign(row,value);},
};
const managerCtx={db:managerDb,auth:{getUserIdentity:async()=>({issuer:'issuer',subject:'owner'})},scheduler:{runAfter:async()=>{}}};
const previousFetch=global.fetch, previousNow=Date.now;
const envKeys=['ACTIVE_EXCHANGE_MANAGER_ENABLED','ACTIVE_EXCHANGE_MANAGER_BOUND_HANDOVER_ENABLED','ACTIVE_EXCHANGE_MANAGER_DISPATCH_ENABLED','ACTIVE_EXCHANGE_FULL_HANDOVER_INGEST_ENABLED','ACTIVE_EXCHANGE_HANDOVER_READ_SECRET','DBCINEMA_SHARED_STOCK_SECRET','DBCINEMA_SHARED_STOCK_ENABLED','SHARED_STOCK_AUTHORITY_EXPERIMENTAL','RMV2_WEBHOOK_URL'];
const previous=Object.fromEntries(envKeys.map(key=>[key,process.env[key]]));
(async()=>{
 Object.assign(process.env,{ACTIVE_EXCHANGE_MANAGER_ENABLED:'enabled',ACTIVE_EXCHANGE_MANAGER_BOUND_HANDOVER_ENABLED:'enabled',ACTIVE_EXCHANGE_MANAGER_DISPATCH_ENABLED:'enabled',ACTIVE_EXCHANGE_FULL_HANDOVER_INGEST_ENABLED:'enabled',ACTIVE_EXCHANGE_HANDOVER_READ_SECRET:'paired-handover-secret-0123456789',DBCINEMA_SHARED_STOCK_SECRET:'paired-stock-secret-012345678901',DBCINEMA_SHARED_STOCK_ENABLED:'true',SHARED_STOCK_AUTHORITY_EXPERIMENTAL:'true',RMV2_WEBHOOK_URL:'https://manager.convex.site'});
 const at=Date.parse('2027-01-01T10:00:00Z'), exchangeAt=at+1000, end=at+86400000;Date.now=()=>exchangeAt+1000;
 const oldItems=[{itemId:'lens',start:at,returnAt:end,quantity:1},{itemId:'monitor',start:at,returnAt:end,quantity:1}], replacement={itemId:'camera',start:exchangeAt,returnAt:end,quantity:1},newItems=[{...oldItems[0],returnAt:exchangeAt},oldItems[1],replacement];
 const account=h.put('accounts',{}),booking=h.put('bookings',{accountId:account._id,status:'active',rmv2Revision:3});
 const proposal=h.put('active_exchange_proposals',{bookingId:booking._id,accountId:account._id,status:'accepted',quoteSnapshot:'quote',lineIndex:0,replacementLineInstanceId:'line',newLine:{qty:1}});booking.activeExchangeProposalId=proposal._id;
 const mapping=h.put('active_exchange_stock_mappings',{bookingId:booking._id,proposalId:proposal._id,bookingRevision:3,managerRequestId:'exchange_pair',exchangeAt,quoteSnapshot:'quote',oldItems,newItems,lineWindows:[{replacementLineInstanceId:'line',newItems:[newItems[0],replacement]},{newItems:[oldItems[1]]}],unitBindings:[]});
 const localClaim=h.put('active_exchange_local_claims',{mappingId:mapping._id,proposalId:proposal._id,reservationIds:[],reservationSnapshot:[]});
 const manager=h.put('active_exchange_manager_operations',{bookingId:booking._id,proposalId:proposal._id,mappingId:mapping._id,localClaimId:localClaim._id,state:'evidence',attempts:0});
 const siteCtx={db:h.db,scheduler:{runAfter:async()=>{}},runQuery:async(ref,args)=>{assert.equal(ref,'activeExchangeFullHandover.request');return full.request.handler(siteCtx,args);},runMutation:async(ref,args)=>{assert.equal(ref,'activeExchangeFullHandover.ingest');return full.ingest.handler(siteCtx,args);}};
 tables.items.push({_id:'lens',name_canonical:'Lens',status:'active',is_marketing_only:false,qty:1},{_id:'camera',name_canonical:'Camera',status:'active',is_marketing_only:false,qty:1},{_id:'monitor',name_canonical:'Monitor',status:'active',is_marketing_only:false,qty:1});
 tables.reservations.push({_id:'rental',account_slug:'dbcinema_web',hygglo_order_id:String(booking._id),site_revision:3,status:'confirmed',booking_status:'active',site_item_windows:[{item_id:'lens',start:at,end:end+3600000,qty:1,endExclusive:true,stockWindowVersion:2,turnaroundBufferMinutes:60},{item_id:'monitor',start:at,end:end+3600000,qty:1,endExclusive:true,stockWindowVersion:2,turnaroundBufferMinutes:60}]});
 const evidenceLease=await dispatch.lease.handler(siteCtx,{operationId:manager._id,token:'evidence-lease'});
 const stockRequest=new Request('https://manager.convex.site/dbcinema/shared-stock',{method:'POST',headers:{'x-shared-stock-token':process.env.DBCINEMA_SHARED_STOCK_SECRET},body:JSON.stringify({version:1,...evidenceLease.request})});
 const stockHttpCtx={runMutation:async(ref,args)=>ref==='dbcinema_exchange_plans.stageAndFind'?custody.stageAndFind.handler(managerCtx,args):stock.dispatch.handler(managerCtx,args)};
 assert.equal((await stockRoute(stockHttpCtx,stockRequest)).status,503,'The unreviewed plan is not attested');
 const view=await custody.pending.handler(managerCtx,{reservationId:'rental'});
 assert.equal(view.length,1);assert.equal(view[0].attested,false);
 await custody.attest.handler(managerCtx,{eventId:'plan-confirmed',planId:view[0].id,confirmed:true});
 const evidence=await custody.stageAndFind.handler(managerCtx,evidenceLease.request.args);
 await dispatch.finish.handler(siteCtx,{operationId:manager._id,token:'evidence-lease',state:'evidence',request:evidenceLease.request,result:{status:'confirmed',result:evidence}});
 assert.equal(manager.state,'acquire');
 const lease=await dispatch.lease.handler(siteCtx,{operationId:manager._id,token:'lease'});
 assert.equal(lease.request.args.handoverBinding.quoteFingerprint,'quote');
 const acquired=await stock.dispatch.handler(managerCtx,{request:lease.request});
 await dispatch.finish.handler(siteCtx,{operationId:manager._id,token:'lease',state:'acquire',request:lease.request,result:{status:'confirmed',result:acquired.result}});
 assert.equal(manager.state,'confirmed');
 const readyView=await custody.pending.handler(managerCtx,{reservationId:'rental'});
 assert.equal(readyView[0].attested,true);
 const consent=h.put('active_exchange_settlement_consents',{bookingId:booking._id,accountId:account._id,proposalId:proposal._id,quoteSnapshot:'quote',deltaPence:100,restoredPence:0});
 const payment=h.put('active_exchange_checkout_attempts',{bookingId:booking._id,accountId:account._id,proposalId:proposal._id,consentId:consent._id,state:'paid',settlementDecision:'apply',amountPence:100,quoteSnapshot:'quote',paymentIntentId:'pi',sessionId:'cs',managerFingerprint:manager.fingerprint,managerRequestId:mapping.managerRequestId,bookingRevision:3,paidObservedAt:at});
 const operation=h.put('active_exchange_settlement_operations',{state:'prepared',proposalId:proposal._id,bookingId:booking._id,mappingId:mapping._id,managerOperationId:manager._id,consentId:consent._id,checkoutAttemptId:payment._id,bookingRevision:3,quoteSnapshot:'quote',deltaPence:100,restoredPence:0,paymentIntentId:'pi',paymentSessionId:'cs'});
 let networkCalls=0; global.fetch=async(url,options)=>{networkCalls++;assert.equal(url,'https://manager.convex.site/dbcinema/active-exchange-handover');return handoverRoute({runMutation:async(_ref,args)=>stock.dispatch.handler(managerCtx,args)},new Request(url,options));};
 await assert.rejects(full.fetch.handler(siteCtx,{id:operation._id}),/could not be verified/,'No handover receipt exists before team observation');
 const observedAt=exchangeAt+500;
 proposal.evidence=[{kind:'replacement_pickup',lineInstanceId:'line',quantity:1,occurredAt:observedAt}];
 await custody.recordObservation.handler(managerCtx,{eventId:'observed',requestId:mapping.managerRequestId,fingerprint:manager.fingerprint,kind:'handover',observedAt,items:[{itemId:'monitor',quantity:1},{itemId:'camera',quantity:1}],confirmed:true});
 await dispatch.requestHandover.handler(siteCtx,{proposalId:proposal._id});
 const handoverLease=await dispatch.lease.handler(siteCtx,{operationId:manager._id,token:'handover-lease'});
 const handover=await stock.dispatch.handler(managerCtx,{request:handoverLease.request});
 await dispatch.finish.handler(siteCtx,{operationId:manager._id,token:'handover-lease',state:'handover',request:handoverLease.request,result:{status:'confirmed',result:handover.result}});
 assert.equal(manager.handoverState,'confirmed','Manager and website agree on the replacement camera and the retained monitor, excluding the returned lens');
 assert.deepEqual(await full.fetch.handler(siteCtx,{id:operation._id}),{recorded:true,replayed:false});
 const receipt=JSON.parse(operation.fullHandoverReceipt);assert.equal(receipt.actorSubject,'owner');assert.equal(receipt.occurredAt,observedAt);assert.equal(receipt.quoteFingerprint,'quote');assert.equal(receipt.replacementLineInstanceId,'line');assert.deepEqual(receipt.items,[{itemId:'camera',start:exchangeAt,end:end+3600000,quantity:1}]);
 assert.deepEqual(await full.fetch.handler(siteCtx,{id:operation._id}),{recorded:true,replayed:true});
 tables.dbcinema_exchange_observations[0].actor_subject='';
 await assert.rejects(full.fetch.handler(siteCtx,{id:operation._id}),/could not be verified/,'An observation without a team identity is not evidence');
 tables.dbcinema_exchange_observations[0].actor_subject='owner';
 booking.rmv2Revision=4;
 await assert.rejects(full.fetch.handler(siteCtx,{id:operation._id}),/needs review/,'A stale booking revision cannot reuse a receipt');
 assert.equal(tables.dbcinema_shared_stock_claims[0].status,'prepared');assert.equal(booking.status,'active');assert.equal(networkCalls,4);
 console.log('PASS paired active-exchange claim, authenticated handover and paid website receipt (synthetic data; no external services)');
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{global.fetch=previousFetch;Date.now=previousNow;for(const key of envKeys)previous[key]===undefined?delete process.env[key]:process.env[key]=previous[key];});
