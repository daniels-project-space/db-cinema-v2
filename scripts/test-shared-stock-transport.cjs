const assert = require('node:assert/strict');
const {load} = require('./lib/rentalTestHarness.cjs');
const {sendSharedStockRequest} = load('convex/lib/sharedStockTransport.ts');
const {paidPendingStockFingerprint} = load('convex/lib/paidPendingStockItems.ts');
const bridge = load('convex/sharedStockBridge.ts');
const secret = 'synthetic-stock-secret-at-least-32-characters';
const config = {enabled:true,managerUrl:'https://fixture-manager.convex.site/dbcinema/booking-sync',secret};
const request = {operation:'acquire',args:{requestId:'website-request-000001',items:[{itemId:'camera-fixture',start:1000,returnAt:2000,quantity:1}]}};
const fingerprint = JSON.stringify([['camera-fixture',1000,3602000,1]]);
const body = {version:1,operation:'acquire',request:{source:'website',...request.args},result:{requestId:request.args.requestId,fingerprint,state:'prepared',replayed:false}};
(async()=>{
 const reserve={operation:'reserveBooking',args:{requestId:'booking_fixture',bookingId:'fixture',bookingRevision:2,items:request.args.items}};
 const reserved={version:1,operation:reserve.operation,request:{source:'website',...reserve.args},result:{requestId:'booking_fixture',fingerprint,holdsStock:true,replayed:false}};
 const send=(input,receipt)=>sendSharedStockRequest(input,{...config,fetcher:async()=>new Response(JSON.stringify(receipt))});
 assert.equal((await send(reserve,reserved)).status,'confirmed');
 assert.equal((await send(reserve,{...reserved,result:{...reserved.result,holdsStock:false}})).status,'unknown');
 const bindBooking={operation:'bindBookingReservation',args:{requestId:'booking_fixture',fingerprint,sessionId:'cs_fixture'}};
 const boundBooking={version:1,operation:bindBooking.operation,request:{source:'website',...bindBooking.args},result:{...bindBooking.args,replayed:false}};
 assert.equal((await send(bindBooking,boundBooking)).status,'confirmed');
 assert.equal((await send(bindBooking,{...boundBooking,result:{...boundBooking.result,sessionId:'cs_other'}})).status,'unknown');
 const releaseBooking={operation:'releaseBookingReservation',args:{...bindBooking.args,sessionStatus:'expired',paymentStatus:'unpaid'}};
 const releasedBooking={version:1,operation:releaseBooking.operation,request:{source:'website',...releaseBooking.args},result:{...bindBooking.args,released:true,replayed:false}};
 assert.equal((await send(releaseBooking,releasedBooking)).status,'confirmed');
 assert.equal((await send({...releaseBooking,args:{...releaseBooking.args,paymentStatus:'paid'}},releasedBooking)).status,'offline');
 const extension={operation:'reserveExtension',args:{requestId:'extension_synthetic_transport',bookingId:'extension-booking',sourceRevision:3,
  fundingSnapshot:'a'.repeat(64),cardDuePence:1000,creditAppliedPence:0,oldItems:request.args.items,newItems:[{...request.args.items[0],returnAt:3000}]}};
 const {requestId,bookingId,sourceRevision,fundingSnapshot}=extension.args;
 const extensionResult={requestId,bookingId,sourceRevision,fundingSnapshot,fingerprint:'b'.repeat(64),holdsStock:true,replayed:false};
 const extensionReceipt={version:1,operation:extension.operation,request:{source:'website',...extension.args},result:extensionResult};
 const sendExtension=receipt=>sendSharedStockRequest(extension,{...config,fetcher:async()=>new Response(JSON.stringify(receipt))});
 assert.deepEqual(await sendExtension(extensionReceipt),{status:'confirmed',result:extensionResult});
 for(const result of [{...extensionResult,holdsStock:false},{...extensionResult,fundingSnapshot:'c'.repeat(64)},{...extensionResult,sourceRevision:2}]) {
  assert.equal((await sendExtension({...extensionReceipt,result})).status,'unknown');
 }
 assert.equal((await sendExtension({...extensionReceipt,request:{...extensionReceipt.request,newItems:extension.args.oldItems}})).status,'unknown');
 assert.equal((await sendSharedStockRequest({...extension,args:{...extension.args,fundingSnapshot:'wrong'}},{...config})).status,'offline');
 assert.equal((await sendSharedStockRequest(extension,{...config,fetcher:async()=>new Response(JSON.stringify({version:1,operation:'reserveExtension',error:'capacity_conflict'}),{status:409})})).status,'capacity_conflict');
 const bound={operation:'bindExtensionPayment',args:{requestId,fingerprint:extensionResult.fingerprint,sessionId:'cs_test_extension_fixture'}};
 const bindingReceipt={version:1,operation:bound.operation,request:{source:'website',...bound.args},result:{...bound.args,replayed:true}};
 const bindingResponse=result=>sendSharedStockRequest(bound,{...config,fetcher:async()=>new Response(JSON.stringify({...bindingReceipt,result}))});
 assert.equal((await bindingResponse(bindingReceipt.result)).status,'confirmed');
 assert.equal((await bindingResponse({...bindingReceipt.result,sessionId:'cs_test_other'})).status,'unknown');
 const terminal={operation:'releaseExtension',args:{requestId,fingerprint:extensionResult.fingerprint,
  evidence:{kind:'expired_unpaid',sessionId:bound.args.sessionId,sessionStatus:'expired',paymentStatus:'unpaid'}}};
 const extensionReleaseReceipt={version:1,operation:terminal.operation,request:{source:'website',...terminal.args},
  result:{requestId,fingerprint:terminal.args.fingerprint,bookingId,released:true,paymentVerified:false,replayed:true}};
 const extensionReleaseResponse=result=>sendSharedStockRequest(terminal,{...config,fetcher:async()=>new Response(JSON.stringify({...extensionReleaseReceipt,result}))});
 assert.equal((await extensionReleaseResponse(extensionReleaseReceipt.result)).status,'confirmed');
 assert.equal((await extensionReleaseResponse({...extensionReleaseReceipt.result,paymentVerified:true})).status,'unknown');
 const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
 const active={operation:'acquireActiveSplit',args:{requestId:'exchange-fixture',bookingId:'booking-fixture',bookingRevision:2,exchangeAt:1500,oldItems:[{itemId:'camera-fixture',start:1000,returnAt:3000,quantity:1}],newItems:[{itemId:'camera-fixture',start:1000,returnAt:1500,quantity:1},{itemId:'lens-fixture',start:1500,returnAt:3000,quantity:1}],attestationIds:['manager-evidence']}};
 const activeReceipt={version:1,operation:active.operation,request:{source:'website',...active.args},result:{requestId:active.args.requestId,fingerprint:JSON.stringify(canonical(active)),state:'prepared',replayed:false}};
 const lookup={operation:'findActiveSplitEvidence',args:{bookingId:active.args.bookingId,bookingRevision:active.args.bookingRevision,exchangeAt:active.args.exchangeAt,oldItems:active.args.oldItems,newItems:active.args.newItems}};
 const lookupReceipt={version:1,operation:lookup.operation,request:{source:'website',...lookup.args},result:{bookingId:lookup.args.bookingId,bookingRevision:lookup.args.bookingRevision,attestationIds:['manager-evidence'],replayed:false}};
 assert.equal((await sendSharedStockRequest(lookup,{...config,fetcher:async()=>new Response(JSON.stringify(lookupReceipt))})).status,'confirmed');
 assert.equal((await sendSharedStockRequest(lookup,{...config,fetcher:async()=>new Response(JSON.stringify({...lookupReceipt,result:{...lookupReceipt.result,bookingRevision:3}}))})).status,'unknown');
 const handover={operation:'readActiveSplitHandover',args:{requestId:active.args.requestId,fingerprint:activeReceipt.result.fingerprint}};
 const handoverEvidence=JSON.stringify({version:1,claimRequestId:handover.args.requestId,fingerprint:handover.args.fingerprint,eventId:'event',occurredAt:1500,items:[{itemId:'lens-fixture',quantity:1}]});
 const handoverReceipt={version:1,operation:handover.operation,request:{source:'website',...handover.args},result:{requestId:handover.args.requestId,fingerprint:handover.args.fingerprint,bookingId:active.args.bookingId,bookingRevision:active.args.bookingRevision,receipt:handoverEvidence,stockRisk:false}};
 assert.equal((await sendSharedStockRequest(handover,{...config,fetcher:async()=>new Response(JSON.stringify(handoverReceipt))})).status,'confirmed');
 assert.equal((await sendSharedStockRequest(handover,{...config,fetcher:async()=>new Response(JSON.stringify({...handoverReceipt,result:{...handoverReceipt.result,receipt:'not-json'}}))})).status,'unknown');
 assert.equal((await sendSharedStockRequest(active,{...config,fetcher:async()=>new Response(JSON.stringify(activeReceipt))})).status,'confirmed');
 const prepayment={operation:'checkActiveSplit',args:{requestId:active.args.requestId,fingerprint:activeReceipt.result.fingerprint}};
 const prepaymentReceipt={version:1,operation:prepayment.operation,request:{source:'website',...prepayment.args},result:{requestId:prepayment.args.requestId,fingerprint:prepayment.args.fingerprint,bookingId:'booking-fixture',bookingRevision:2,checkedAt:Date.now(),stockRisk:false,paymentVerified:false}};
 assert.equal((await sendSharedStockRequest(prepayment,{...config,fetcher:async()=>new Response(JSON.stringify(prepaymentReceipt))})).status,'confirmed');
 for(const change of [{stockRisk:true},{paymentVerified:true},{fingerprint:'changed'},{bookingRevision:0},{checkedAt:0}])assert.equal((await sendSharedStockRequest(prepayment,{...config,fetcher:async()=>new Response(JSON.stringify({...prepaymentReceipt,result:{...prepaymentReceipt.result,...change}}))})).status,'unknown');
 const fence={operation:'fenceActiveSplitCompensation',args:{...prepayment.args,paymentAttemptId:'attempt-fixture'}};
 const observation=JSON.stringify({kind:'active_split_no_handover_v1',claimRequestId:fence.args.requestId,fingerprint:fence.args.fingerprint,bookingId:'booking-fixture',bookingRevision:2,eventId:'observation',observedAt:1500,actorIssuer:'manager',actorSubject:'owner'});
 const fenceEvidence=JSON.stringify({kind:'active_split_compensation_fence_v1',...fence.args,bookingId:'booking-fixture',bookingRevision:2,noHandoverEvidence:observation});
 const fenceReceipt={version:1,operation:fence.operation,request:{source:'website',...fence.args},result:{...fence.args,bookingId:'booking-fixture',bookingRevision:2,receipt:fenceEvidence,replayed:false,stockReleased:false,paymentVerified:false}};
 assert.equal((await sendSharedStockRequest(fence,{...config,fetcher:async()=>new Response(JSON.stringify(fenceReceipt))})).status,'confirmed');
 for(const change of [{paymentAttemptId:'other'},{stockReleased:true},{paymentVerified:true},{bookingRevision:3},{receipt:'invalid'}])assert.equal((await sendSharedStockRequest(fence,{...config,fetcher:async()=>new Response(JSON.stringify({...fenceReceipt,result:{...fenceReceipt.result,...change}}))})).status,'unknown');
 const convert={operation:'convertActiveSplit',args:{...prepayment.args,bookingRevision:3}};
 const conversionEvidence=JSON.stringify({kind:'active_split_conversion_v1',requestId:convert.args.requestId,fingerprint:convert.args.fingerprint,bookingId:'booking-fixture',bookingRevision:3,handoverEvidence:'handover',windows:[{managerItemId:'lens',start:1000,end:2000,quantity:1}]});
 const conversionReceipt={version:1,operation:convert.operation,request:{source:'website',...convert.args},result:{receipt:conversionEvidence,replayed:false,stockRisk:false,paymentVerified:false}};
 assert.equal((await sendSharedStockRequest(convert,{...config,fetcher:async()=>new Response(JSON.stringify(conversionReceipt))})).status,'confirmed');
 for(const change of [{stockRisk:true},{paymentVerified:true},{receipt:'invalid'}])assert.equal((await sendSharedStockRequest(convert,{...config,fetcher:async()=>new Response(JSON.stringify({...conversionReceipt,result:{...conversionReceipt.result,...change}}))})).status,'unknown');
 assert.equal((await sendSharedStockRequest(active,{...config,fetcher:async()=>new Response(JSON.stringify({...activeReceipt,result:{...activeReceipt.result,fingerprint:'wrong'}}))})).status,'unknown');
 assert.equal((await sendSharedStockRequest(active,{...config,fetcher:async()=>new Response(JSON.stringify({...activeReceipt,request:{...activeReceipt.request,bookingId:'other'}}))})).status,'unknown');
 assert.equal((await sendSharedStockRequest({...active,args:{...active.args,attestationIds:['same','same']}},{...config,fetcher:async()=>{throw Error('must not call');}})).status,'offline');
 let calls=[]; const fetcher=async(url,options)=>{calls.push({url,options});return new Response(JSON.stringify(body),{status:200})};
 assert.deepEqual(await sendSharedStockRequest(request,{...config,enabled:false,fetcher}),{status:'offline'});
 assert.deepEqual(await bridge.send.handler({}, {request}),{status:'offline'});
 for(const managerUrl of ['http://fixture-manager.convex.site/dbcinema/booking-sync','https://fixture-manager.convex.site.evil.test/dbcinema/booking-sync','https://fixture-manager.convex.site:444/dbcinema/booking-sync','https://user@fixture-manager.convex.site/dbcinema/booking-sync','https://fixture-manager.convex.site/dbcinema/booking-sync?secret=x','https://fixture-manager.convex.site/other']) assert.deepEqual(await sendSharedStockRequest(request,{...config,managerUrl,fetcher}),{status:'offline'});
 assert.equal(calls.length,0);
 assert.deepEqual(await sendSharedStockRequest(request,{...config,fetcher}),{status:'confirmed',result:body.result});
 assert.equal((await sendSharedStockRequest(request,{...config,fetcher:async()=>new Response(JSON.stringify({...body,result:{...body.result,requestId:'other-booking'}}))})).status,'unknown','an acquire response cannot redirect later execution to a different stock claim');
 assert.equal(calls.length,1); assert.equal(calls[0].url,'https://fixture-manager.convex.site/dbcinema/shared-stock'); assert.equal(calls[0].options.redirect,'error'); assert.equal(calls[0].options.headers['x-shared-stock-token'],secret); assert(!calls[0].options.body.includes(secret)); assert(calls[0].options.signal instanceof AbortSignal);
 const recoveryRequest={operation:'checkRecoveryFenceSet',args:{epoch:5,fences:[{bookingId:'booking-fixture',revision:3,fingerprint:'a'.repeat(64)}]}};
 const recoveryReceipt={version:1,ok:true,operation:'checkRecoveryFenceSet',epoch:5,fenceCount:1,allocationValidated:false};
 assert.deepEqual(await sendSharedStockRequest(recoveryRequest,{...config,fetcher:async()=>new Response(JSON.stringify(recoveryReceipt))}),{status:'confirmed',result:recoveryReceipt});
 for(const altered of [{...recoveryReceipt,epoch:4},{...recoveryReceipt,fenceCount:2},{...recoveryReceipt,allocationValidated:true},{...recoveryReceipt,extra:true}])
  assert.equal((await sendSharedStockRequest(recoveryRequest,{...config,fetcher:async()=>new Response(JSON.stringify(altered))})).status,'unknown','recovery preflight must not be mistaken for allocation approval');
 let invalidFenceCalls=0;
 for(const args of [{...recoveryRequest.args,epoch:0},{...recoveryRequest.args,fences:[recoveryRequest.args.fences[0],recoveryRequest.args.fences[0]]},{...recoveryRequest.args,fences:[null]}]) {
  assert.equal((await sendSharedStockRequest({...recoveryRequest,args},{...config,fetcher:async()=>{invalidFenceCalls++;return new Response(JSON.stringify(recoveryReceipt))}})).status,'offline');
 }
 assert.equal(invalidFenceCalls,0,'invalid fence sets never reach Manager');
 const reservationArgs={bookingId:'booking-fixture',bookingRevision:4,warningRevision:3,warningFingerprint:'a'.repeat(64),evidenceFingerprint:'b'.repeat(64),managerEpoch:5,items:request.args.items};
 const zeroDurationArgs={...reservationArgs,items:[{...request.args.items[0],returnAt:request.args.items[0].start}]};
 const invalidStockLines=[{returnAt:1000},{returnAt:999},{start:-1},{quantity:0},{quantity:1.5},{itemId:' '},{returnAt:Number.MAX_SAFE_INTEGER}];
 const paidAcquisition={operation:'acquirePaidBooking',args:{requestId:'booking_fixture',bookingId:'fixture',bookingRevision:1,verificationState:'pending',paymentEvidence:{status:'succeeded',paymentIntentId:'pi_fixture',paidAt:1},items:request.args.items}};
 const zeroAcquisition={operation:'acquireZero',args:{requestId:'swap_fixture',bookingId:'fixture',oldItems:request.args.items,newItems:request.args.items}};
 let invalidAcquisitionCalls=0;
 for(const changed of invalidStockLines){
  const items=[{...request.args.items[0],...changed}];
  for(const invalid of [
   {...request,args:{...request.args,items}},
   {...paidAcquisition,args:{...paidAcquisition.args,items}},
   {...zeroAcquisition,args:{...zeroAcquisition.args,oldItems:items}},
   {...zeroAcquisition,args:{...zeroAcquisition.args,newItems:items}},
  ]) assert.equal((await sendSharedStockRequest(invalid,{...config,fetcher:async()=>{invalidAcquisitionCalls++;return new Response('{}')}})).status,'offline','invalid stock windows must fail before Manager is called');
 }
 assert.equal(invalidAcquisitionCalls,0);
 const zeroDurationReceipt={version:1,ok:true,operation:'reserveRecoveryFirstImport',bookingId:reservationArgs.bookingId,bookingRevision:4,warningRevision:3,warningFingerprint:reservationArgs.warningFingerprint,evidenceFingerprint:reservationArgs.evidenceFingerprint,managerEpoch:5,stockFingerprint:JSON.stringify([['camera-fixture',1000,3601000,1]]),replayed:false,reservesStock:true,recoveryAuthorized:false};
 let invalidRecoveryCalls=0;
 assert.equal((await sendSharedStockRequest({operation:'reserveRecoveryFirstImport',args:zeroDurationArgs},{...config,fetcher:async()=>{invalidRecoveryCalls++;return new Response(JSON.stringify(zeroDurationReceipt))}})).status,'offline','zero-duration recovery fails before sending');
 assert.equal(invalidRecoveryCalls,0,'invalid recovery must not reach Manager');
 for(const operation of ['stageRecoveryFirstImport','reserveRecoveryFirstImport','ackRecoveryReservation','prepareRecoveryRelease']) {
  const validArgs={...reservationArgs,...(['ackRecoveryReservation','prepareRecoveryRelease'].includes(operation)?{siteGeneration:2}:{})};
  const invalidArgs=[{bookingId:''},{bookingRevision:2},{warningRevision:-1},{managerEpoch:0},{warningFingerprint:'bad'},{evidenceFingerprint:'bad'},...(['ackRecoveryReservation','prepareRecoveryRelease'].includes(operation)?[{siteGeneration:0}]:[])];
  for(const changed of invalidArgs) assert.equal((await sendSharedStockRequest({operation,args:{...validArgs,...changed}},{...config,fetcher:async()=>{invalidRecoveryCalls++;return new Response('{}')}})).status,'offline',`${operation} rejects invalid recovery evidence before sending`);
 }
 assert.equal(invalidRecoveryCalls,0,'invalid recovery evidence must never reach Manager');
 for(const operation of ['stageRecoveryFirstImport','reserveRecoveryFirstImport']) {
  const receipt={version:1,ok:true,operation,bookingId:reservationArgs.bookingId,bookingRevision:4,warningRevision:3,warningFingerprint:reservationArgs.warningFingerprint,evidenceFingerprint:reservationArgs.evidenceFingerprint,managerEpoch:5,stockFingerprint:fingerprint,replayed:false,reservesStock:operation==='reserveRecoveryFirstImport',recoveryAuthorized:false};
  assert.deepEqual(await sendSharedStockRequest({operation,args:reservationArgs},{...config,fetcher:async()=>new Response(JSON.stringify(receipt))}),{status:'confirmed',result:receipt});
  for(const altered of [{...receipt,stockFingerprint:'changed'},{...receipt,evidenceFingerprint:'c'.repeat(64)},{...receipt,recoveryAuthorized:true},{...receipt,reservesStock:!receipt.reservesStock}])
   assert.equal((await sendSharedStockRequest({operation,args:reservationArgs},{...config,fetcher:async()=>new Response(JSON.stringify(altered))})).status,'unknown');
 }
 const stagedReplay={version:1,ok:true,operation:'stageRecoveryFirstImport',bookingId:reservationArgs.bookingId,bookingRevision:4,warningRevision:3,warningFingerprint:reservationArgs.warningFingerprint,evidenceFingerprint:reservationArgs.evidenceFingerprint,managerEpoch:5,stockFingerprint:fingerprint,replayed:true,reservesStock:true,recoveryAuthorized:false};
 assert.deepEqual(await sendSharedStockRequest({operation:'stageRecoveryFirstImport',args:reservationArgs},{...config,fetcher:async()=>new Response(JSON.stringify(stagedReplay))}),{status:'confirmed',result:stagedReplay});
 for(const altered of [{...stagedReplay,replayed:false},{...stagedReplay,bookingId:'other-booking'},{...stagedReplay,stockFingerprint:'other-allocation'},{...stagedReplay,evidenceFingerprint:'c'.repeat(64)}])
  assert.equal((await sendSharedStockRequest({operation:'stageRecoveryFirstImport',args:reservationArgs},{...config,fetcher:async()=>new Response(JSON.stringify(altered))})).status,'unknown');
 const ackArgs={...reservationArgs,siteGeneration:2};
 const ackReceipt={version:1,ok:true,operation:'ackRecoveryReservation',bookingId:reservationArgs.bookingId,bookingRevision:4,warningRevision:3,warningFingerprint:reservationArgs.warningFingerprint,evidenceFingerprint:reservationArgs.evidenceFingerprint,managerEpoch:5,stockFingerprint:fingerprint,replayed:false,reservesStock:true,recoveryAuthorized:false,siteGeneration:2};
 assert.deepEqual(await sendSharedStockRequest({operation:'ackRecoveryReservation',args:ackArgs},{...config,fetcher:async()=>new Response(JSON.stringify(ackReceipt))}),{status:'confirmed',result:ackReceipt});
 assert.equal((await sendSharedStockRequest({operation:'ackRecoveryReservation',args:ackArgs},{...config,fetcher:async()=>new Response(JSON.stringify({...ackReceipt,siteGeneration:3}))})).status,'unknown');
 const preparation={...ackReceipt,operation:'prepareRecoveryRelease',releaseAuthorized:false};delete preparation.reservesStock;delete preparation.recoveryAuthorized;
 assert.deepEqual(await sendSharedStockRequest({operation:'prepareRecoveryRelease',args:ackArgs},{...config,fetcher:async()=>new Response(JSON.stringify(preparation))}),{status:'confirmed',result:preparation});
 assert.equal((await sendSharedStockRequest({operation:'prepareRecoveryRelease',args:ackArgs},{...config,fetcher:async()=>new Response(JSON.stringify({...preparation,releaseAuthorized:true}))})).status,'unknown');
 const basisFingerprint='c'.repeat(64);
 for(const operation of ['stageRecoveryFirstImport','reserveRecoveryFirstImport','ackRecoveryReservation']) {
  const args={...reservationArgs,basisFingerprint,...(operation==='ackRecoveryReservation'?{siteGeneration:2}:{})};
  const receipt={...ackReceipt,operation,basisFingerprint,...(operation==='stageRecoveryFirstImport'?{reservesStock:false}:{})};
  if(operation!=='ackRecoveryReservation')delete receipt.siteGeneration;
  assert.deepEqual(await sendSharedStockRequest({operation,args},{...config,fetcher:async()=>new Response(JSON.stringify(receipt))}),{status:'confirmed',result:receipt});
  assert.equal((await sendSharedStockRequest({operation,args},{...config,fetcher:async()=>new Response(JSON.stringify({...receipt,basisFingerprint:'d'.repeat(64)}))})).status,'unknown');
 }
 const successorArgs={...ackArgs,bookingRevision:5,receiptVersion:2,basisFingerprint,priorBookingRevision:4,priorEvidenceFingerprint:'d'.repeat(64)};
 const successorReceipt={...preparation,version:2,bookingRevision:5,basisFingerprint,priorBookingRevision:4,priorEvidenceFingerprint:successorArgs.priorEvidenceFingerprint};
 assert.deepEqual(await sendSharedStockRequest({operation:'prepareRecoveryRelease',args:successorArgs},{...config,fetcher:async()=>new Response(JSON.stringify(successorReceipt))}),{status:'confirmed',result:successorReceipt});
 for(const altered of [{basisFingerprint:'e'.repeat(64)},{priorBookingRevision:3},{priorEvidenceFingerprint:'e'.repeat(64)},{version:1},{releaseAuthorized:true}])
  assert.equal((await sendSharedStockRequest({operation:'prepareRecoveryRelease',args:successorArgs},{...config,fetcher:async()=>new Response(JSON.stringify({...successorReceipt,...altered}))})).status,'unknown');
 for(const altered of [{basisFingerprint:'invalid'},{priorBookingRevision:5},{priorEvidenceFingerprint:'invalid'},{receiptVersion:1}])
  assert.equal((await sendSharedStockRequest({operation:'prepareRecoveryRelease',args:{...successorArgs,...altered}},{...config,fetcher:async()=>{throw Error('Must not call Manager')}})).status,'offline');
 const paidRequest={operation:'acquirePaidBooking',args:{requestId:'booking_booking-fixture',bookingId:'booking-fixture',bookingRevision:7,verificationState:'pending',paymentEvidence:{status:'succeeded',paymentIntentId:'pi_fixture',paidAt:1700000000000},items:request.args.items}};
 const paidExecution={version:1,ok:true,operation:'acquirePaidBooking',outcome:'execution_started',bookingId:'booking-fixture',requestId:paidRequest.args.requestId,fingerprint,holdsStock:true,replayed:false,executionKey:'booking_execution_booking-fixture'};
 const paidConverted={...paidExecution,outcome:'converted',holdsStock:false,replayed:true};delete paidConverted.executionKey;
 for(const paidReceipt of [paidExecution,paidConverted]) assert.deepEqual(await sendSharedStockRequest(paidRequest,{...config,fetcher:async()=>new Response(JSON.stringify(paidReceipt))}),{status:'confirmed',result:paidReceipt},'both an active claim and its converted reservation prove stock is held');
 for(const altered of [{...paidExecution,holdsStock:false},{...paidExecution,fingerprint:'different-allocation'},{...paidConverted,fingerprint:'different-allocation'},{...paidConverted,holdsStock:true},{...paidConverted,bookingId:'other-booking'},{...paidConverted,extra:'untrusted'},{...paidConverted,version:2}]) assert.equal((await sendSharedStockRequest(paidRequest,{...config,fetcher:async()=>new Response(JSON.stringify(altered))})).status,'unknown','paid stock acknowledgements require the exact version, outcome/occupancy pair, identity and allocation');
 const alteredPaidRequest={...paidRequest,args:{...paidRequest.args,items:[{...paidRequest.args.items[0],quantity:2}]}};
 assert.equal((await sendSharedStockRequest(alteredPaidRequest,{...config,fetcher:async()=>new Response(JSON.stringify(paidExecution))})).status,'unknown','a receipt for a smaller allocation cannot acknowledge the current booking');
 const movedPaidRequest={...paidRequest,args:{...paidRequest.args,bookingRevision:8,items:paidRequest.args.items.map(item=>({...item,start:item.start+35*86400000,returnAt:item.returnAt+35*86400000}))}};
 assert.equal((await sendSharedStockRequest(movedPaidRequest,{...config,fetcher:async()=>new Response(JSON.stringify({...paidExecution,replayed:true}))})).status,'unknown','a held claim for the old dates cannot acknowledge a moved paid booking');
 const movedFingerprint=paidPendingStockFingerprint(movedPaidRequest.args.items);
 assert.deepEqual(await sendSharedStockRequest(movedPaidRequest,{...config,fetcher:async()=>new Response(JSON.stringify({...paidExecution,fingerprint:movedFingerprint,replayed:true}))}),{status:'confirmed',result:{...paidExecution,fingerprint:movedFingerprint,replayed:true}},'only an exact new-window receipt can acknowledge the moved booking');
 const paidConflict={version:1,operation:'acquirePaidBooking',error:'capacity_conflict'};
 assert.deepEqual(await sendSharedStockRequest(paidRequest,{...config,fetcher:async()=>new Response(JSON.stringify(paidConflict),{status:409})}),{status:'capacity_conflict'},'paid booking capacity conflicts are explicitly classified');
 const releaseRequest={operation:'releaseBooking',args:{bookingId:'booking-fixture',bookingRevision:8,eventId:'booking_booking-fixture_8_booking_returned',reason:'booking_returned'}};
 const releaseReceipt={version:1,ok:true,operation:'releaseBooking',bookingId:'booking-fixture',outcome:'released',releasedClaims:1,idempotent:false};
 assert.deepEqual(await sendSharedStockRequest(releaseRequest,{...config,fetcher:async()=>new Response(JSON.stringify(releaseReceipt))}),{status:'confirmed',result:releaseReceipt},'terminal booking releases require the exact manager envelope');
 const exactRequest={...releaseRequest,args:{...releaseRequest.args,receiptVersion:2}};
 const exactReceipt={...releaseReceipt,version:2,bookingRevision:8,eventId:releaseRequest.args.eventId,reason:'booking_returned'};
 const receiptResult=receipt=>sendSharedStockRequest(exactRequest,{...config,fetcher:async()=>new Response(JSON.stringify(receipt))});
 assert.deepEqual(await receiptResult(exactReceipt),{status:'confirmed',result:exactReceipt});
 for (const mismatch of [releaseReceipt,{...exactReceipt,bookingRevision:7},{...exactReceipt,eventId:'other-event'},{...exactReceipt,reason:'booking_cancelled'}]) {
   assert.equal((await receiptResult(mismatch)).status,'unknown');
 }
 for(const reason of ['verification_declined','verification_expired','unknown']) {
  let sent=0;
  const rejected=await sendSharedStockRequest({...releaseRequest,args:{...releaseRequest.args,reason}},{...config,fetcher:async()=>{sent++;return new Response(JSON.stringify(releaseReceipt))}});
  assert.deepEqual(rejected,{status:'offline'},'verification outcomes cannot use the generic stock-release protocol');
  assert.equal(sent,0,'an unsafe release must never reach Rental Manager');
 }
 for(const altered of [{...releaseReceipt,version:2},{...releaseReceipt,extra:'untrusted'},{...releaseReceipt,bookingId:'other-booking'}]) assert.equal((await sendSharedStockRequest(releaseRequest,{...config,fetcher:async()=>new Response(JSON.stringify(altered))})).status,'unknown','terminal releases reject malformed or rebound receipts');
 const associatedAcquire={operation:'acquire',args:{...request.args,bookingId:'booking-fixture'}};
 const associatedReceipt={...body,request:{...body.request,bookingId:'booking-fixture'}};
 assert.deepEqual(await sendSharedStockRequest(associatedAcquire,{...config,fetcher:async()=>new Response(JSON.stringify(associatedReceipt))}),{status:'confirmed',result:body.result},'positive swap claims retain the parent booking identity through transport');
 assert.equal((await sendSharedStockRequest(associatedAcquire,{...config,fetcher:async()=>new Response(JSON.stringify({...associatedReceipt,request:{...associatedReceipt.request,bookingId:'different-booking'}}))})).status,'unknown','a stock claim receipt cannot be rebound to another booking');
 const extraFieldReceipt={...body,request:{...body.request,bookingId:'booking-fixture'}};
 assert.equal((await sendSharedStockRequest(request,{...config,fetcher:async()=>new Response(JSON.stringify(extraFieldReceipt))})).status,'unknown','reject acquire receipts that include fields outside Rental Manager contract');
 const staleBookingRequest={operation:'acquire',args:{...request.args,bookingId:'booking-fixture'}};
 assert.equal((await sendSharedStockRequest(staleBookingRequest,{...config,fetcher:async(_url,options)=>{assert.equal(JSON.parse(options.body).args.bookingId,'booking-fixture');return new Response('',{status:409})}})).status,'unknown','manager rejection of a stale acquire payload remains ambiguous and fail-closed');
 const checkExecution={operation:'checkExecution',args:{id:'claim-fixture',fingerprint,executionKey:'provider-execution-0001'}};
 const capacityConflict={version:1,operation:'checkExecution',error:'capacity_conflict'};
 assert.deepEqual(await sendSharedStockRequest(checkExecution,{...config,fetcher:async()=>new Response(JSON.stringify(capacityConflict),{status:409})}),{status:'capacity_conflict'},'only the manager’s explicit, operation-matched capacity conflict is classified');
 for(const altered of [
   {...capacityConflict,operation:'beginExecution'},
   {...capacityConflict,error:'stock_request_not_accepted'},
   {...capacityConflict,extra:'untrusted'},
   {...capacityConflict,version:2},
 ]) assert.deepEqual(await sendSharedStockRequest(checkExecution,{...config,fetcher:async()=>new Response(JSON.stringify(altered),{status:409})}),{status:'unknown'},'malformed or mismatched conflicts remain ambiguous');
 for(const altered of [{...body,operation:'releasePrepared'}, {...body,result:{...body.result,fingerprint:'other'}}, {...body,result:{...body.result,state:'released'}}, {...body,result:{...body.result,replayed:'false'}}, {...body,request:{...body.request,source:'hygglo'}}, {...body,request:{...body.request,requestId:'different-website-request'}}, {...body,request:{...body.request,items:[{...request.args.items[0],quantity:2}]}}, {...body,request:{...body.request,untrusted:true}}]) assert.deepEqual(await sendSharedStockRequest(request,{...config,fetcher:async()=>new Response(JSON.stringify(altered))}),{status:'unknown'});
 const zero={operation:'acquireZero',args:{requestId:'swap_0123456789abcdef',bookingId:'booking-fixture',oldItems:request.args.items,newItems:request.args.items}};
 const zeroFingerprint=JSON.stringify(['zero-capacity-v1',zero.args.bookingId,[['camera-fixture',1000,2000,1]],[['camera-fixture',1000,2000,1]]]);
 const zeroReceipt={version:1,operation:'acquireZero',request:{source:'website',...zero.args},result:{requestId:zero.args.requestId,fingerprint:zeroFingerprint,state:'prepared',replayed:false}};
 assert.equal((await sendSharedStockRequest(zero,{...config,fetcher:async()=>new Response(JSON.stringify({...zeroReceipt,result:{...zeroReceipt.result,requestId:'other-swap'}}))})).status,'unknown','zero-capacity acquisition must retain its request identity');
 assert.equal((await sendSharedStockRequest(zero,{...config,fetcher:async()=>new Response(JSON.stringify(zeroReceipt))})).status,'confirmed');
 const convertedZero={...zeroReceipt,result:{...zeroReceipt.result,state:'converted',replayed:true,stockRisk:false}};
 assert.deepEqual(await sendSharedStockRequest(zero,{...config,fetcher:async()=>new Response(JSON.stringify(convertedZero))}),{status:'confirmed',result:convertedZero.result},'the original zero-delta acquisition remains replayable after conversion');
 assert.equal((await sendSharedStockRequest(zero,{...config,fetcher:async()=>new Response(JSON.stringify({...convertedZero,result:{...convertedZero.result,stockRisk:undefined}}))})).status,'unknown','a converted replay requires an explicit stock-risk result');
 assert.equal((await sendSharedStockRequest(zero,{...config,fetcher:async()=>new Response(JSON.stringify({...convertedZero,result:{...convertedZero.result,fingerprint:'other'}}))})).status,'unknown','a converted replay remains bound to its original fingerprint');
 const convertedAcquire={...body,result:{...body.result,state:'converted',replayed:true,stockRisk:true}};
 assert.deepEqual(await sendSharedStockRequest(request,{...config,fetcher:async()=>new Response(JSON.stringify(convertedAcquire))}),{status:'confirmed',result:convertedAcquire.result},'the original positive-delta acquisition remains replayable after conversion');
 for(const changed of [{bookingId:'other'}, {oldItems:[{...request.args.items[0],quantity:2}]}, {newItems:[{...request.args.items[0],quantity:2}]}])assert.equal((await sendSharedStockRequest(zero,{...config,fetcher:async()=>new Response(JSON.stringify({...zeroReceipt,request:{...zeroReceipt.request,...changed}}))})).status,'unknown');
 const conversion={operation:'checkConversion',args:{id:'claim-fixture',fingerprint,executionKey:'provider-execution-0001',receipt:{bookingId:'synthetic',windows:[{quantity:1}]}}};
 const converted={version:1,operation:'checkConversion',request:{source:'website',...conversion.args},result:{state:'converted',replayed:true,stockRisk:false}};
 assert.equal((await sendSharedStockRequest(conversion,{...config,fetcher:async()=>new Response(JSON.stringify(converted))})).status,'confirmed');
 assert.equal((await sendSharedStockRequest(conversion,{...config,fetcher:async()=>new Response(JSON.stringify({...converted,request:{...converted.request,receipt:{...conversion.args.receipt,windows:[{quantity:2}]}}}))})).status,'unknown');
 const compensated={operation:'releaseCompensated',args:{id:'claim-fixture',fingerprint,executionKey:'provider-execution-0001',evidence:{swapId:'swap-fixture',bookingId:'booking-fixture',bookingRevision:3,paymentIntentId:'pi_fixture',refundId:'re_fixture',refundStatus:'succeeded',amountPence:500,refundAttemptedAt:1000,windows:[{itemId:'camera-fixture',start:1000,end:3602000,quantity:1}]}}};
 const released={version:1,operation:'releaseCompensated',request:{source:'website',...compensated.args},result:{state:'compensated_released',replayed:false}};
 assert.equal((await sendSharedStockRequest(compensated,{...config,fetcher:async()=>new Response(JSON.stringify(released))})).status,'confirmed');
 assert.equal((await sendSharedStockRequest(compensated,{...config,fetcher:async()=>new Response(JSON.stringify({...released,request:{...released.request,evidence:{...compensated.args.evidence,refundId:'re_other'}}}))})).status,'unknown');
 const checkCompensated={operation:'checkCompensatedRelease',args:compensated.args};
 const unconfirmedRelease={version:1,operation:'checkCompensatedRelease',request:{source:'website',...checkCompensated.args},result:{state:'unconfirmed',replayed:true}};
 assert.equal((await sendSharedStockRequest(checkCompensated,{...config,fetcher:async()=>new Response(JSON.stringify(unconfirmedRelease))})).status,'unknown','An unconfirmed stock check remains ambiguous until exact release evidence is returned.');
 for(const [operation,state,args] of [['beginExecution','execution_started',{id:'claim-fixture',fingerprint,executionKey:'provider-execution-0001'}],['checkExecution','execution_started',{id:'claim-fixture',fingerprint,executionKey:'provider-execution-0001'}],['releasePrepared','released',{id:'claim-fixture',fingerprint,reason:'withdrawn_before_execution'}]]) {
  const payload={operation,args},receipt={version:1,operation,request:{...args,source:'website'},result:{state,replayed:true}};
  assert.deepEqual(await sendSharedStockRequest(payload,{...config,fetcher:async()=>new Response(JSON.stringify(receipt))}),{status:'confirmed',result:receipt.result});
  assert.deepEqual(await sendSharedStockRequest(payload,{...config,fetcher:async()=>new Response(JSON.stringify({...receipt,result:{...receipt.result,state:'prepared'}}))}),{status:'unknown'});
  for(const changed of [{id:'other-claim'},{fingerprint:'other-fingerprint'},{source:'hygglo'},operation==='beginExecution'?{executionKey:'other-execution'}:{reason:'abandoned_before_execution'}]) assert.deepEqual(await sendSharedStockRequest(payload,{...config,fetcher:async()=>new Response(JSON.stringify({...receipt,request:{...receipt.request,...changed}}))}),{status:'unknown'});
 }
 for(const response of [()=>new Response('bad'),()=>new Response('x'.repeat(16385)),()=>new Response('',{status:409}),()=>new Response('',{status:503})]) assert.deepEqual(await sendSharedStockRequest(request,{...config,fetcher:async()=>response()}),{status:'unknown'});
 for(const operation of ['acquire','beginExecution','releasePrepared']) {
  let attempts=0;
  const input=operation==='acquire'?request:operation==='beginExecution'?{operation,args:{id:'claim-fixture',fingerprint,executionKey:'provider-execution-0001'}}:{operation,args:{id:'claim-fixture',fingerprint,reason:'withdrawn_before_execution'}};
  const timeout=async(_url,options)=>{attempts++;assert(options.signal instanceof AbortSignal);throw new DOMException('timeout','TimeoutError')};
  assert.deepEqual(await sendSharedStockRequest(input,{...config,fetcher:timeout}),{status:'unknown'});assert.equal(attempts,1,'No automatic retry or fallback after an ambiguous transition');
 }
 console.log('PASS gated stock client: server-only entry, destination and response bounds, request identity, timeout uncertainty, and one attempt per transition; synthetic transport only.');
})().catch(error=>{console.error(error);process.exitCode=1});
