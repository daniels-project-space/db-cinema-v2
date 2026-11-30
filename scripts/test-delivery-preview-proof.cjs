const assert=require('node:assert/strict');
const {load}=require('./lib/rentalTestHarness.cjs');
const {issueDeliveryPreviewProof,verifyDeliveryPreviewProof}=load('shared/deliveryPreviewProof.ts');
(async()=>{
 const secret='s'.repeat(48),now=Date.now(),groups=[{start:1,end:2,listingIds:['camera','lens']}];
 const preview={postcode:'SW1A 1AA',groups,pricedGroups:[{start:1,end:2,oneWayFee:6,roundTripFee:12}],isLondon:true,issuedAt:now};
 const proof=await issueDeliveryPreviewProof(secret,preview),expected={postcode:preview.postcode,groups};
 assert.deepEqual(await verifyDeliveryPreviewProof(secret,proof,expected,now),preview);
 assert.equal(await verifyDeliveryPreviewProof(secret,proof,expected,now+60000),null,'expired proof is rejected');
 assert.equal(await verifyDeliveryPreviewProof(secret,proof,{...expected,postcode:'SW1A 2AA'},now),null,'postcode is bound');
 assert.equal(await verifyDeliveryPreviewProof(secret,proof,{...expected,groups:[{...groups[0],listingIds:['camera']}]},now),null,'listing quantity and identity are bound');
 assert.equal(await verifyDeliveryPreviewProof(secret,proof,{...expected,groups:[{...groups[0],end:3}]},now),null,'dates are bound');
 const parts=proof.split('.');assert.equal(await verifyDeliveryPreviewProof(secret,parts[0]+'.'+(parts[1][0]==='A'?'B':'A')+parts[1].slice(1),expected,now),null,'forgery is rejected');
 assert.equal(await verifyDeliveryPreviewProof(secret,proof,expected,now-1),null,'future issuance is rejected');
 console.log('PASS delivery preview proof: signed postcode, equipment, dates, expiry and forgery.');
})().catch(error=>{console.error(error);process.exitCode=1});
