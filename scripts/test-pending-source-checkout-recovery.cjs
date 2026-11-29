const assert=require('node:assert/strict');
const {load}=require('./lib/rentalTestHarness.cjs');
const {recoverPaidCheckoutReadOnly}=load('convex/lib/pendingSourceCheckoutRecovery.ts');
const args={createdAt:1000000,metadataKey:'priceAdjustmentId',operationId:'price-one',amountPence:500};
const paid={id:'cs_paid',metadata:{priceAdjustmentId:'price-one'},currency:'gbp',amount_total:500,status:'complete',payment_status:'paid'};
function client(rows){return {checkout:{sessions:{retrieve:async()=>rows[0],list:()=>({async *[Symbol.asyncIterator](){for(const row of rows)yield row;}}),create:()=>{throw Error('must not create');}}}};}
(async()=>{
 assert.equal((await recoverPaidCheckoutReadOnly(client([paid]),args)).id,'cs_paid');
 assert.equal((await recoverPaidCheckoutReadOnly(client([paid]),{...args,sessionId:'cs_paid'})).id,'cs_paid');
 await assert.rejects(recoverPaidCheckoutReadOnly(client([{...paid,status:'open',payment_status:'unpaid',url:'https://example.invalid'}]),args),/remains locked/);
 await assert.rejects(recoverPaidCheckoutReadOnly(client([]),args),/no new payment link/);
 await assert.rejects(recoverPaidCheckoutReadOnly(client([paid,paid]),args),/no new payment link/);
 await assert.rejects(recoverPaidCheckoutReadOnly(client([{...paid,amount_total:501}]),args),/receipt needs review/);
 await assert.rejects(recoverPaidCheckoutReadOnly(client(Array.from({length:101},()=>({metadata:{}}))),args),/history needs review/);
 console.log('PASS pending-source checkout recovery is bounded, read-only and paid-only.');
})().catch(error=>{console.error(error);process.exitCode=1});
