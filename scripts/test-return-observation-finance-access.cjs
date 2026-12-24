const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const harness = require('./lib/rentalTestHarness.cjs');
global.crypto ??= webcrypto;
const hash = value => createHash('sha256').update(value).digest('hex');
const identity='https://identity.example|observation-fixture', token='a'.repeat(64), legacy='legacy-admin-fixture';
let ready=true;
const access=harness.load('convex/adminAccountSessionV2.ts');
harness.setMock('./adminAccountSessionV2',{...access,adminSessionMigrationReady:()=>ready});
harness.setMock('../adminAccountSessionV2',{...access,adminSessionMigrationReady:()=>ready});
const sessions=harness.load('convex/adminSessionsV2.ts');
const {assertReturnRefundObservationAccess}=harness.load('convex/bookings.ts');
const ctx={db:harness.db,auth:{getUserIdentity:async()=>({tokenIdentifier:identity})}};
(async()=>{
 process.env.ADMIN_TOKEN=legacy;
 const scopes=['customers:read','rentals:read','payments:read'];
 process.env.ADMIN_SESSION_SCOPES_V2=JSON.stringify({[identity]:scopes});
 await sessions.createSession.handler(ctx,{tokenDigest:hash(token),principalId:`admin:${hash(identity)}`,scopes,expiresAt:Date.now()+60000});
 const restricted=[];
 for(const [index,missing] of scopes.entries()){
  const restrictedToken=String(index+1).repeat(64);
  await sessions.createSession.handler(ctx,{tokenDigest:hash(restrictedToken),principalId:`admin:${hash(identity)}`,scopes:scopes.filter(scope=>scope!==missing),expiresAt:Date.now()+60000});
  restricted.push({restrictedToken,missing});
 }
 assert.equal(await assertReturnRefundObservationAccess.handler(ctx,{token:legacy}),true);
 await assert.rejects(assertReturnRefundObservationAccess.handler(ctx,{token:'wrong'}),/unauthorized/);
 process.env.ADMIN_SESSION_CUSTOMER_READ_V2='enabled';
 assert.equal(await assertReturnRefundObservationAccess.handler(ctx,{token}),true);
 await assert.rejects(assertReturnRefundObservationAccess.handler(ctx,{token:legacy}),/unauthorized/);
 for(const {restrictedToken,missing} of restricted)await assert.rejects(assertReturnRefundObservationAccess.handler(ctx,{token:restrictedToken}),/unauthorized/,`Missing ${missing} must be denied`);
 await assert.rejects(assertReturnRefundObservationAccess.handler({...ctx,auth:{getUserIdentity:async()=>({tokenIdentifier:'other'})}},{token}),/unauthorized/);
 ready=false;await assert.rejects(assertReturnRefundObservationAccess.handler(ctx,{token}),/migration is not ready/);ready=true;
 await sessions.revoke.handler(ctx,{tokenDigest:hash(token)});await assert.rejects(assertReturnRefundObservationAccess.handler(ctx,{token}),/unauthorized/);
 console.log('PASS return observation finance scope: legacy, full scoped session, missing permission, readiness and revocation');
})().catch(error=>{console.error(error);process.exitCode=1});
