const assert=require('node:assert/strict');
const {createHmac}=require('node:crypto');
const {load,db,put,setMock}=require('../../lib/rentalTestHarness.cjs');
setMock('./lib/rmv2SyncQueue',{queueRmv2Sync:async(ctx,id)=>{const b=await ctx.db.get(id);await ctx.db.patch(id,{rmv2Revision:b.rmv2Revision+1});}});
const site=load('convex/activeExchangeDowngrade.ts');
const staging=load('convex/activeExchangeDowngradeStaging.ts');
const {apply}=load('convex/activeExchangeDowngradeApply.ts');
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const secret='local-test-receipt-secret-32-bytes';
process.env.ACTIVE_EXCHANGE_DOWNGRADE_STAGING_ENABLED='enabled';
process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROOF_PREPARATION_ENABLED='enabled';
process.env.ACTIVE_EXCHANGE_DOWNGRADE_RECEIPT_SECRET=secret;
process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROOF_SECRET='local-test-provider-proof-secret-32-bytes';
process.env.ACTIVE_EXCHANGE_DOWNGRADE_STRIPE_ACCOUNT_ID='acct_123';
process.env.STRIPE_SECRET_KEY='sk_test_fixture';
const account=put('accounts',{email:'test@example.invalid',emailVerifiedAt:Date.now()-1000,stripeCustomerId:'cus_Person1'});
const oldListing=put('listings',{title:'Camera'}),newListing=put('listings',{title:'Lens'});
const oldUnit=put('inventory_units',{}),newUnit=put('inventory_units',{});
const oldId='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',newId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const now=Date.now(),exchangeAt=now-10000,start=exchangeAt-100000,returnAt=now+100000;
const quote=JSON.stringify([null,null,null,null,{deltaPence:-1000},null]);
const oldLine={lineInstanceId:oldId,listingId:oldListing._id,title:'Camera',qty:1,start,end:returnAt,lineTotal:40};
const newLine={...oldLine,lineInstanceId:newId,listingId:newListing._id,title:'Lens',lineTotal:30};
const rawNew={...newLine,lineInstanceId:oldId};
const funding={listingId:newListing._id,start,end:returnAt,qty:1,gross:30,discount:0,membershipCredit:0,accountCredit:0,card:30};
const plan={version:1,acceptedAt:100,quoteSnapshot:quote,baseLines:[oldLine],changes:[{lineIndex:0,action:'replace',oldLine,newLine:rawNew}],lines:[rawNew],values:[],funding:{deltaPence:-1000,restore:[]},nextAllFunding:[funding],nextAllCreditSources:[],nextSubtotalPence:3000,nextDiscountPence:0,adjustmentTotals:{cardChargePence:0,cardRefundPence:1000,accountCreditRestoredPence:0},replacementIdentity:{version:1,lines:[{lineIndex:0,lineInstanceId:newId}]}};
const booking=put('bookings',{accountId:account._id,status:'active',rmv2Revision:3,invoiceSnapshot:{number:'INV-1'},lineItems:[oldLine],total:40,subtotal:40,discount:0,
 checkoutLineFunding:[{...funding,listingId:oldListing._id,gross:40,card:40}],itemPaymentLedgerVersion:1,itemPaymentLedger:[{listingId:oldListing._id,qty:1,sources:[{paymentIntentId:'pi_Payment1',amountPence:4000}]}],stripePaymentIntentId:'pi_Payment1',stripeCheckoutSessionId:'cs_test_Session1',checkoutPaymentStatus:'paid',checkoutPaymentCurrency:'GBP',checkoutPaymentAmountPence:5000,rentalPaidPence:4000});
const proposal=put('active_exchange_proposals',{_id:'1234567890',bookingId:booking._id,accountId:account._id,status:'accepted',lineIndex:0,acceptedAt:100,quoteSnapshot:quote,quote:{deltaPence:-1000,restore:[]},settlementPlan:plan,oldLine,newLine,replacementLineInstanceId:newId,evidence:[{kind:'old_return',lineInstanceId:oldId,quantity:1,occurredAt:exchangeAt},{kind:'replacement_pickup',lineInstanceId:newId,quantity:1,occurredAt:exchangeAt}]});
booking.activeExchangeProposalId=proposal._id;
const mapping=put('active_exchange_stock_mappings',{proposalId:proposal._id,bookingId:booking._id,bookingRevision:3,managerRequestId:'exchange_1234567890',exchangeAt,quoteSnapshot:quote,
 oldItems:[{itemId:'old',start,returnAt,quantity:1}],newItems:[{itemId:'old',start,returnAt:exchangeAt,quantity:1},{itemId:'new',start:exchangeAt,returnAt,quantity:1}],
 unitBindings:[{itemId:'old',inventoryUnitId:oldUnit._id},{itemId:'new',inventoryUnitId:newUnit._id}]});
mapping.lineWindows=[{lineIndex:0,oldLineInstanceId:oldId,replacementLineInstanceId:newId,oldItems:structuredClone(mapping.oldItems),newItems:structuredClone(mapping.newItems)}];
put('active_exchange_manager_operations',{proposalId:proposal._id,bookingId:booking._id,state:'confirmed',fingerprint:'manager',mappingId:mapping._id});
const consent=put('active_exchange_settlement_consents',{proposalId:proposal._id,bookingId:booking._id,accountId:account._id,quoteSnapshot:quote,deltaPence:-1000,restoredPence:0});
const managerRoot=process.env.DBC_PAIRED_MANAGER_CONVEX+'/';
setMock('./owner_functions',{requireOwner:async()=>{}});
const manager=load(managerRoot+'sharedStockCoordinator.ts');
const mirror=load(managerRoot+'activeExchangeProposalMirror.ts');
const handover=load(managerRoot+'activeExchangeHandover.ts');
const actor={issuer:'urn:rental-manager:deployment-service',subject:'rental-manager-service'};
// A separate synthetic Manager database prevents accidental sharing of website rows.
function makeManagerDb() {
 const tables=new Map(), documents=new Map();let sequence=0;
 function add(table,data) {const row={_id:data._id??table+':'+(++sequence),_creationTime:++sequence,...data};
   if(!tables.has(table))tables.set(table,[]);tables.get(table).push(row);documents.set(row._id,row);return row;}
 const database={
   normalizeId:(table,id)=>tables.get(table)?.some(row=>row._id===id)?id:null,
   get:async id=>structuredClone(documents.get(id)??null),
   insert:async (table,data)=>add(table,data)._id,
   patch:async (id,patch)=>{const row=documents.get(id);if(!row)throw Error('Missing Manager row');
     for(const [key,value] of Object.entries(patch)){if(value===undefined)delete row[key];else row[key]=structuredClone(value);}},
   query(table){let rows=[...(tables.get(table)??[])];const query={
     withIndex(_name,build){const range={
       eq(k,v){rows=rows.filter(r=>r[k]===v);return range;},
       gt(k,v){rows=rows.filter(r=>r[k]>v);return range;},
       gte(k,v){rows=rows.filter(r=>r[k]>=v);return range;},
       lte(k,v){rows=rows.filter(r=>r[k]<=v);return range;}
     };build?.(range);return query;},
     collect:async()=>structuredClone(rows),first:async()=>structuredClone(rows[0]??null),
     take:async n=>structuredClone(rows.slice(0,n)),
     unique:async()=>{if(rows.length>1)throw Error('Duplicate Manager index');return structuredClone(rows[0]??null);},
     order:()=>query
   };return query;}
 };
 return {db:database,add};
}
const managerStore=makeManagerDb();
const managerCtx={db:managerStore.db,auth:{getUserIdentity:async()=>actor}};
const requestId=mapping.managerRequestId;
const managerBooking=managerStore.add('reservations',{_id:'managerBooking',account_slug:'dbcinema_web',hygglo_order_id:booking._id,status:'confirmed',booking_status:'active',site_revision:3,site_item_windows:[{item_id:'old',lineInstanceId:oldId,start,end:returnAt+3600000,qty:1,endExclusive:true,stockWindowVersion:2,turnaroundBufferMinutes:60}]});
managerStore.add('items',{_id:'old',name_canonical:'Camera',name_input:'Camera',slug:'camera',kind:'camera',unit_kind:'unit',status:'active',qty:1,is_marketing_only:false,aliases:[]});
const newStock=managerStore.add('items',{_id:'new',name_canonical:'Lens',name_input:'Lens',slug:'lens',kind:'lens',unit_kind:'unit',status:'active',qty:1,is_marketing_only:false,aliases:[]});
for(const k of ['ACTIVE_EXCHANGE_PROPOSAL_MIRROR_PERSIST_ENABLED','ACTIVE_EXCHANGE_FULL_HANDOVER_ENABLED','ACTIVE_EXCHANGE_DOWNGRADE_DECISION_ENABLED','ACTIVE_EXCHANGE_DOWNGRADE_EXECUTION_DECISION_ENABLED','ACTIVE_EXCHANGE_DOWNGRADE_STATUS_ENABLED','ACTIVE_EXCHANGE_DOWNGRADE_CONVERSION_QUALIFIED','ACTIVE_EXCHANGE_DOWNGRADE_CONVERSION_STATUS_ENABLED','ACTIVE_SPLIT_CLAIMS_ENABLED','ACTIVE_SPLIT_HANDOVER_ATTESTATION_ENABLED','ACTIVE_SPLIT_HANDOVER_RECORDING_ENABLED','ACTIVE_SPLIT_CONVERSION_ENABLED','SHARED_STOCK_WRITERS_READY'])process.env[k]='enabled';
process.env.ACTIVE_EXCHANGE_DOWNGRADE_STRIPE_MODE='test';
const ctx={db};
(async()=>{
 const evidence=await handover.attestOriginalReturn.handler({...managerCtx},{requestId:'manager-attestation-paired',bookingId:booking._id,bookingRevision:3,itemId:'old',quantity:1,occurredAt:exchangeAt,reason:'Original camera returned at exchange',confirmed:true});
 const request={operation:'acquireActiveSplit',args:{requestId,bookingId:booking._id,bookingRevision:3,exchangeAt,oldItems:mapping.oldItems,newItems:mapping.newItems,attestationIds:[evidence.id]}};
 const acquisition=await manager.dispatch.handler({...managerCtx},{request});
 
 assert.equal(acquisition.status,'confirmed');
 const fingerprint=acquisition.result.fingerprint;

 const physical=await manager.recordActiveSplitHandover({...managerCtx},{claimRequestId:requestId,fingerprint,eventId:'physical_1',occurredAt:exchangeAt,items:[{itemId:'new',quantity:1}],actorIssuer:actor.issuer,actorSubject:actor.subject});
 assert.equal(physical.status,'recorded');
 await mirror.persist.handler({...managerCtx},{mirror:{version:1,requestId,bookingId:booking._id,bookingRevision:3,quoteFingerprint:quote,replacementLineInstanceId:newId,lines:[{lineInstanceId:oldId,original:[{itemId:'old',start,end:returnAt+3600000,quantity:1}],replacement:[{itemId:'new',start:exchangeAt,end:returnAt+3600000,quantity:1}]}]},expectedQuoteFingerprint:quote});
 const hr=await mirror.attestFullHandover.handler({...managerCtx},{requestId,eventId:'full_1',occurredAt:exchangeAt,confirmed:true});
 const consent=put('active_exchange_settlement_consents',{proposalId:proposal._id,bookingId:booking._id,accountId:account._id,quoteSnapshot:quote,deltaPence:-1000,restoredPence:0});
 const op=put('active_exchange_downgrade_operations',{proposalId:proposal._id,bookingId:booking._id,accountId:account._id,bookingRevision:3,consentId:consent._id,quoteSnapshot:quote,planSnapshot:JSON.stringify(canonical(plan)),refundPence:1000,refundSources:[{paymentIntentId:'pi_Payment1',amountPence:1000}],creditRestoredPence:0,state:'prepared',handoverReceipt:hr.receipt,refundIntent:{key:'active-exchange-downgrade-'+proposal._id,amountPence:1000,sources:[{paymentIntentId:'pi_Payment1',amountPence:1000}]},createdAt:now,refundAttempts:[{paymentIntentId:'pi_Payment1',amountPence:1000,stripeRefundId:'re_123',status:'succeeded',attemptedAt:now}]});
 const original=put('reservations',{bookingId:booking._id,inventoryUnitId:oldUnit._id,listingId:oldListing._id,lineInstanceId:oldId,source:'site',status:'active',start,end:returnAt+3600000,endExclusive:true,turnaroundBufferMinutes:60,qty:1});
 const provisional=put('reservations',{bookingId:booking._id,inventoryUnitId:newUnit._id,listingId:newListing._id,source:'site',status:'active',start:exchangeAt,end:returnAt+3600000,endExclusive:true,turnaroundBufferMinutes:60,qty:1,externalRef:`active-exchange:${proposal._id}`});
 put('active_exchange_local_claims',{proposalId:proposal._id,bookingId:booking._id,mappingId:mapping._id,reservationIds:[provisional._id],reservationSnapshot:[{inventoryUnitId:newUnit._id,start:exchangeAt,end:returnAt+3600000,qty:1}]});
 put('rental_handover_receipts',{bookingId:booking._id,items:[{lineInstanceId:oldId,quantity:1}]});
 (await db.query('active_exchange_manager_operations').first()).fingerprint=fingerprint;
 const fundingCommitment=await site.fundingCommitment(op,booking,mapping);
 const fence=await mirror.fenceDowngrade.handler({...managerCtx},{requestId,fingerprint,intentKey:'active-exchange-downgrade-'+proposal._id,refundPence:1000,fundingCommitment});
 op.managerDecision=fence.receipt;
 const execution=await mirror.beginDowngradeExecution.handler({...managerCtx},{requestId,fingerprint,executionKey:'active-exchange-downgrade-'+proposal._id+'-0'});
 put('active_exchange_downgrade_manager_execution',{operationId:op._id,sourceIndex:0,needsReview:false,executionReceipt:execution.executionReceipt});
 const decision=await mirror.readDowngradeDecision.handler({...managerCtx},{requestId,fingerprint});
 assert.equal(decision.needsReview,false);
 op.conversionGeneration=2;op.conversionLeaseUntil=Date.now()+60000;
 await staging.stage.handler(ctx,{id:op._id,stockRevision:decision.stockRevision,generation:2});
 const {frozen:f}=await staging.read.handler(ctx,{id:op._id});
 const proof={version:1,kind:'active_exchange_downgrade_refund_proof',requestId:f.requestId,fingerprint:f.fingerprint,bookingId:f.bookingId,bookingRevision:f.bookingRevision,stockRevision:decision.stockRevision,decisionReceipt:f.decisionReceipt,executionReceipt:f.executionReceipt,quoteFingerprint:f.quoteFingerprint,handoverReceipt:f.handoverReceipt,operationId:f.operationId,refundId:f.refundId,paymentIntentId:f.paymentIntentId,amountPence:f.amountPence,currency:'gbp',livemode:false,merchantAccountId:'acct_123',issuedAt:Date.now(),expiresAt:Date.now()+60000};
 const signed=await load('convex/lib/activeExchangeDowngradeProof.ts').signDowngradeProof(proof,process.env.ACTIVE_EXCHANGE_DOWNGRADE_PROOF_SECRET);
 const convert=()=>manager.convertDowngrade.handler({...managerCtx},{requestId,fingerprint,proof:signed});
 const response=await convert();
 // Simulate a lost response after Manager committed.
 const replay=await convert();
 assert.equal(replay.replayed,true);assert.equal(replay.receipt,response.receipt);assert.equal(replay.signature,response.signature);
 await staging.recordReceipt.handler(ctx,{id:op._id,proof,response,generation:2});
 const status=()=>manager.readDowngradeConversionStatus.handler({...managerCtx},{requestId,fingerprint,receipt:response.receipt,signature:response.signature});
 const health=await status();assert.equal(health.payload.bookingState,'original');
 const args={id:op._id,providerProof:signed,managerHealth:health,conversionGeneration:2};
 for(const k of ['ACTIVE_EXCHANGE_DOWNGRADE_ATOMIC_APPLY_QUALIFIED','ACTIVE_EXCHANGE_DOWNGRADE_SETTLEMENT_QUALIFIED'])process.env[k]='enabled';
 // A stock reduction after conversion must prevent fresh status and site application.
 newStock.qty=0;
 await assert.rejects(status,/review/);
 newStock.qty=1;
 managerBooking.site_revision=4;
 await assert.rejects(status,/review/);
 managerBooking.site_revision=3;
 const fresh=await status();
 await assert.rejects(apply.handler(ctx,{...args,managerHealth:{...fresh,signature:'0'.repeat(64)}}),/review/);
 const result=await apply.handler(ctx,{...args,managerHealth:fresh});
 assert.equal(result.applied,true);
 // Simulate a lost website response after its atomic application.
 const replayApply=await apply.handler(ctx,{...args,managerHealth:fresh});
 assert.equal(replayApply.replayed,true);
 assert.equal((await db.query('rental_refunds').collect()).length,1);
 managerBooking.site_revision=4;
 managerBooking.site_item_windows=JSON.parse(response.receipt).windows.map(w=>({item_id:w.managerItemId,start:w.start,end:w.end,qty:w.quantity,endExclusive:true,stockWindowVersion:2,turnaroundBufferMinutes:60}));
 const synced=await status();assert.equal(synced.payload.bookingState,'applied');
 console.log('PASS paired actual Manager and website handlers, lost-response replay, drift, signed status, apply and post-sync');
})().catch(error=>{console.error(error);process.exitCode=1;});
