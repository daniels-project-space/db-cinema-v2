const assert=require('node:assert/strict');
const h=require('./lib/rentalTestHarness.cjs');
const claims=h.load('convex/accountClaims.ts'),ledger=h.load('convex/gmailSendAttempts.ts');
const access=h.load('convex/accountAccess.ts'),oauth=h.load('shared/gmailOAuth.ts'),gmailConnection=h.load('convex/gmailConnection.ts');
const jobs=[],mutationArgs=[];
const key=Buffer.alloc(32,7).toString('base64');
Object.assign(process.env,{ACCOUNT_ACCESS_SIGNIN_OUTBOX_ENABLED:'true',ACCOUNT_ACCESS_OUTBOX_KEY_V1:key,GMAIL_TRANSACTIONAL_ENABLED:'true',GMAIL_OUTBOUND_ENABLED:'true',GMAIL_TOKEN_ENCRYPTION_KEY:key,GMAIL_DELIVERY_FINGERPRINT_KEY:Buffer.alloc(32,9).toString('base64'),GOOGLE_OAUTH_CLIENT_ID:'fixture',GOOGLE_OAUTH_CLIENT_SECRET:'fixture'});
const connection={email:'dbcinemarentals@gmail.com',encryptedRefreshToken:oauth.encryptGmailRefreshToken('fixture',key),senderAliasEmail:'info@dbcinemarentals.com',senderAliasVerifiedAt:Date.now()};
h.put('gmail_connections',connection);
const ctx={db:h.db,scheduler:{runAfter:async(delay,ref,args)=>jobs.push({delay,ref,args})},runQuery:async(ref,args)=>ref==='gmailConnection.getForWorker'?connection:ref==='gmailConnection.canSendTransactional'?gmailConnection.canUseGmailTransactional(connection):claims[ref.split('.')[1]].handler(ctx,args),runMutation:async(ref,args)=>{mutationArgs.push({ref,args});return (ref.startsWith('gmailSendAttempts.')?ledger:claims)[ref.split('.')[1]].handler(ctx,args);},runAction:async()=>{throw Error('secret must not cross an action boundary')}};
let tokenFail=false,onToken=null,sends=0,loseResponse=false,lastMime='';
global.fetch=async(url,options)=>{
 if(url==='https://oauth2.googleapis.com/token'){
  if(onToken){const callback=onToken;onToken=null;await callback();}
  return tokenFail?new Response('',{status:503}):new Response(JSON.stringify({access_token:'fixture',token_type:'Bearer'}));
 }
 if(url==='https://gmail.googleapis.com/gmail/v1/users/me/settings/sendAs')return new Response(JSON.stringify({sendAs:[{sendAsEmail:'info@dbcinemarentals.com',verificationStatus:'accepted'}]}));
 assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');sends++;lastMime=Buffer.from(JSON.parse(options.body).raw,'base64url').toString();
 if(loseResponse)throw Error('response lost');return new Response(JSON.stringify({id:'synthetic-provider-id'}));
};
async function create(email){const account=h.put('accounts',{email});await access.requestSignIn.handler(ctx,{email});return {account,job:jobs.at(-3)};}
(async()=>{
 const recover=await create('retry@example.invalid');tokenFail=true;await access.sendSignInOutbox.handler(ctx,recover.job.args);assert.equal(sends,0);
 let row=(await h.db.query('gmail_send_attempts').collect()).at(-1);assert.equal(row.state,'failed_before_dispatch');tokenFail=false;
 await access.sendSignInOutbox.handler(ctx,recover.job.args);assert.equal(sends,1,'a proven preparation failure can retry');assert.equal(row.state,'accepted');assert.equal(row.generation,2);
 const secret=lastMime.match(/#([A-Za-z0-9_-]{43})/)[1];assert.ok(!JSON.stringify(jobs).includes(secret));assert.ok(!JSON.stringify(mutationArgs).includes(secret),'mutations receive no link secret');
 const stale=await create('stale@example.invalid');onToken=async()=>{await h.db.patch(stale.account._id,{blockedAt:Date.now()})};await access.sendSignInOutbox.handler(ctx,stale.job.args);assert.equal(sends,1,'account blocked while OAuth prepares cannot dispatch');
 const changed=await create('changed@example.invalid');onToken=async()=>{await h.db.patch(changed.account._id,{email:'new@example.invalid'})};await access.sendSignInOutbox.handler(ctx,changed.job.args);assert.equal(sends,1,'recipient changes during preparation cannot dispatch');
 const superseded=await create('superseded@example.invalid');onToken=async()=>{await access.requestSignIn.handler(ctx,{email:superseded.account.email})};await access.sendSignInOutbox.handler(ctx,superseded.job.args);assert.equal(sends,1,'superseded claim cannot dispatch');
 const expired=await create('expired@example.invalid');onToken=async()=>{await h.db.patch(expired.job.args.linkId,{expiresAt:Date.now()})};await access.sendSignInOutbox.handler(ctx,expired.job.args);assert.equal(sends,1,'link expiring during preparation cannot dispatch');
 const oldWorker=await create('worker@example.invalid');const realNow=Date.now,initial=Date.now();
 try{onToken=async()=>{Date.now=()=>initial+6*60000;await access.sendSignInOutbox.handler(ctx,oldWorker.job.args)};await access.sendSignInOutbox.handler(ctx,oldWorker.job.args);}finally{Date.now=realNow;}
 assert.equal(sends,2,'only the current generation can dispatch after a stale preparation lease');
 const uncertain=await create('uncertain@example.invalid');loseResponse=true;await access.sendSignInOutbox.handler(ctx,uncertain.job.args);assert.equal(sends,3);loseResponse=false;await access.sendSignInOutbox.handler(ctx,uncertain.job.args);assert.equal(sends,3,'ambiguous provider acceptance never replays');
 connection.senderAliasEmail=undefined;connection.senderAliasVerifiedAt=undefined;
 process.env.RESEND_API_KEY='fixture-resend-key';process.env.RESEND_FROM='info@dbcinemarentals.com';
 const fallbackAccount=h.put('accounts',{email:'resend-fallback@example.invalid'});await access.requestSignIn.handler(ctx,{email:fallbackAccount.email});
 assert(jobs.some(job=>job.ref==='accountAccess.sendSignIn'&&job.args.email===fallbackAccount.email),'without a verified business alias, sign-in bypasses the Gmail-only outbox and queues the Resend worker');
 const fallbackLink=(await h.db.query('account_access_links').collect()).find(link=>link.accountId===fallbackAccount._id);
 assert.equal(fallbackLink.signInOutbox,undefined,'the fallback path does not leave a dead Gmail-only link in the outbox');
 console.log('PASS sign-in outbox real helper: preparation retry, atomic dispatch eligibility and uncertain-send fencing');
})().catch(error=>{console.error(error);process.exitCode=1;});
