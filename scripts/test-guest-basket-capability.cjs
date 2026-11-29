const assert=require('node:assert/strict');
const {load}=require('./lib/rentalTestHarness.cjs');
const {issueGuestBasketCapability,verifyGuestBasketCapability}=load('shared/guestBasketCapability.ts');
const {newGuestBasketNonce}=load('src/lib/guestBasketNonce.ts');
(async()=>{
  const secret='s'.repeat(48),otherSecret='t'.repeat(48),now=Date.now(),nonce=newGuestBasketNonce(globalThis.crypto);
  assert.match(nonce,/^[a-f0-9]{64}$/);assert.notEqual(nonce,newGuestBasketNonce(globalThis.crypto));
  assert.throws(()=>newGuestBasketNonce(undefined),/unavailable/);
  const issued=await issueGuestBasketCapability(secret,nonce,now);
  assert.deepEqual(await verifyGuestBasketCapability(secret,issued.capability,now),{nonce,expiresAt:issued.expiresAt});
  assert.equal(await verifyGuestBasketCapability(secret,issued.capability,issued.expiresAt),null,'an expired signed capability cannot be resurrected after row cleanup');
  assert.equal(await verifyGuestBasketCapability(otherSecret,issued.capability,now),null);
  assert.equal(await verifyGuestBasketCapability(secret,issued.capability.replace(nonce,'a'.repeat(64)),now),null);
  assert.equal(await verifyGuestBasketCapability(secret,issued.capability.replace(String(issued.expiresAt),String(issued.expiresAt+1)),now),null);
  assert.equal(await verifyGuestBasketCapability(secret,'malformed',now),null);
  await assert.rejects(()=>issueGuestBasketCapability('short',nonce,now),/signing is unavailable/);
  console.log('PASS isolated signed-expiry guest basket capability: random nonce, secret binding, tampering and expiry; no public ingress or checkout cutover.');
})().catch(error=>{console.error(error);process.exitCode=1});
