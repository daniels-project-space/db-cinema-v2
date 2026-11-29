const assert = require('node:assert/strict');
const { load, db, tables } = require('./lib/rentalTestHarness.cjs');
const revisions = load('convex/guestBasketRevision.ts');
const ctx = { db };
const first = '1'.repeat(64), second = '2'.repeat(64);
const input = { capability:first, expectedRevision:0, fingerprint:'a'.repeat(64), requestId:'first-request-0001' };

(async () => {
  assert.equal(await revisions.read.handler(ctx,{capability:first}),null);
  assert.deepEqual(await revisions.commit.handler(ctx,input),{revision:1,fingerprint:input.fingerprint});
  assert.deepEqual(await revisions.commit.handler(ctx,input),{revision:1,fingerprint:input.fingerprint},'identical retry replays safely');
  await assert.rejects(()=>revisions.commit.handler(ctx,{...input,fingerprint:'b'.repeat(64)}),/does not match/);
  await assert.rejects(()=>revisions.commit.handler(ctx,{...input,requestId:'second-request-001',fingerprint:'b'.repeat(64)}),/changed in another session/,'a competing stale client cannot overwrite the first');
  assert.equal(await revisions.read.handler(ctx,{capability:second}),null,'a different capability cannot access the first basket');
  assert.deepEqual(await revisions.commit.handler(ctx,{...input,capability:second,fingerprint:'c'.repeat(64)}),{revision:1,fingerprint:'c'.repeat(64)});
  await assert.rejects(()=>revisions.read.handler(ctx,{capability:'short'}),/Invalid basket capability/);
  for(const changes of [{expectedRevision:-1},{expectedRevision:1.5},{fingerprint:'x'.repeat(64)},{requestId:'short'}]) await assert.rejects(()=>revisions.commit.handler(ctx,{...input,...changes}),/Invalid basket revision/);
  assert.deepEqual(await revisions.commit.handler(ctx,{...input,expectedRevision:1,requestId:'next-request-0001',fingerprint:'d'.repeat(64)}),{revision:2,fingerprint:'d'.repeat(64)});
  await assert.rejects(()=>revisions.commit.handler(ctx,input),/changed in another session/,'an older request cannot replay after a later revision');
  const rows=tables.get('guest_basket_revisions');assert.equal(rows.length,2);assert(rows.every(row=>row.capabilityHash!==first&&row.capabilityHash!==second),'raw guest capabilities are not stored');
  const realNow=Date.now;try{Date.now=()=>rows[0].expiresAt;assert.equal(await revisions.read.handler(ctx,{capability:first}),null);await assert.rejects(()=>revisions.commit.handler(ctx,{...input,expectedRevision:2,requestId:'expired-request-01'}),/expired/);}finally{Date.now=realNow;}
  console.log('PASS isolated guest basket revision: hashed capability, ownership, expiry, stale client and retry checks; checkout remains unchanged.');
})().catch(error=>{console.error(error);process.exitCode=1;});
