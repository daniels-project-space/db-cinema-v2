const assert=require('node:assert/strict');
const {load,db,put}=require('./lib/rentalTestHarness.cjs');
const repeat=load('convex/repeatRentals.ts');
const {revokeChangedProfileVerification}=load('convex/lib/profileVerification.ts');
const {linkVerificationCopies}=load('convex/lib/verificationOwnership.ts');

(async()=>{
 const now=Date.now(),email='owner-entitlement@example.invalid';
 const account=put('accounts',{email,normalizedEmail:email,emailVerifiedAt:now-1000,emailVerificationRequired:false,name:'Original Name'});
 put('sessions',{accountId:account._id,token:'owner-entitlement-token',expiresAt:now+60000});
 const ctx={db,scheduler:{runAfter:async()=>{}}};
 const kit=[{listingId:'camera',qty:1}],legacy=put('bookings',{guestEmail:email,status:'returned',actualReturnedAt:now,lineItems:kit});
 const args={token:'owner-entitlement-token',kit};
 assert.equal(await repeat.candidate.handler(ctx,args),null,'Legacy history requires the completed unique-email migration');
 await assert.rejects(()=>linkVerificationCopies(ctx,legacy._id,account._id),/do not belong/,'Archive binding requires the same migration');
 const migration=put('normalized_account_email_migrations',{key:'accounts-v1',complete:true});
 assert.equal((await repeat.candidate.handler(ctx,args)).booking._id,legacy._id,'A unique verified mailbox may recover legacy repeat history');
 const duplicate=put('accounts',{email,normalizedEmail:email,emailVerifiedAt:now-1000,emailVerificationRequired:false});
 assert.equal(await repeat.candidate.handler(ctx,args),null,'Ambiguous mailbox cannot claim a repeat benefit');
 await assert.rejects(()=>linkVerificationCopies(ctx,legacy._id,account._id),/do not belong/,'Ambiguous mailbox cannot claim archived verification files');
 const pending=put('bookings',{guestEmail:email,status:'pending_verification',verificationReusedFrom:'other-rental',idVerifyStatus:'verified'});
 await revokeChangedProfileVerification(ctx,account,'Changed Name');
 assert.equal(pending.idVerifyStatus,'verified','Changing a profile cannot modify an ambiguously owned guest rental');
 const linked=put('bookings',{accountId:account._id,guestEmail:'old@example.invalid',status:'returned',actualReturnedAt:now+1,lineItems:kit});
 assert.equal((await repeat.candidate.handler(ctx,args)).booking._id,linked._id,'An explicit immutable account link remains usable even if the mailbox is ambiguous');
 await linkVerificationCopies(ctx,linked._id,account._id);
 await db.delete(duplicate._id);await db.delete(migration._id);
 console.log('PASS rental ownership: repeat history, verification archive and profile mutation enforce unique legacy ownership while preserving explicit account links.');
})().catch(error=>{console.error(error);process.exitCode=1});
