const assert=require("node:assert/strict");
const h=require("./lib/rentalTestHarness.cjs");
// Exercise the worker lifecycle under the normal production-ready gate without altering that gate.
h.setMock("./lib/rentalCheckoutReadiness",{rentalCheckoutReady:()=>true});
const recovery=h.load("convex/checkoutRecovery.ts");
const recoveryLib=h.load("convex/lib/checkoutRecovery.ts");
const tokenLib=h.load("shared/checkoutRecoveryGuestToken.ts");
const ingressLib=h.load("shared/checkoutRecoveryIngress.ts");
const {randomBytes}=require("node:crypto");
const originalNow=Date.now;
let now=Date.parse("2026-10-09T12:00:00Z");
Date.now=()=>now;
process.env.CHECKOUT_RECOVERY_ENABLED="true";
process.env.RENTAL_CHECKOUT_ENABLED="true";
process.env.INVOICE_SECRET="test-only-key-not-a-provider-secret";
process.env.CHECKOUT_RECOVERY_TRUSTED_INGRESS="vercel-direct";
process.env.CHECKOUT_RECOVERY_INGRESS_SECRET="test-only-ingress-key-at-least-32-characters";
process.env.APP_URL="https://dbcinemarentals.com";
const sessionId="11111111-1111-4111-8111-111111111111";
const scheduled=[];
const ctx={db:h.db,scheduler:{runAfter:(delay,ref,args)=>{scheduled.push({delay,ref,args});return null;}}};
const listing=h.put("listings",{title:"Guest kit",active:true,marketingOnly:true,displayOnly:true,components:[],pricing:{daily:80},depositAmount:50});
const lines=[{listingId:listing._id,qty:1,start:Date.parse("2026-11-01T00:00Z"),end:Date.parse("2026-11-02T00:00Z"),pickupTime:"09:00",returnTime:"18:00"}];
const email="guest@example.invalid";
const mocks=new Map();
const trackedMessages=[];
let trackedResult={sent:true,resendEmailId:"test-message"};
let beforeTrackedMail;
const sendBusinessMailTracked=async message=>{
  if(beforeTrackedMail){const run=beforeTrackedMail;beforeTrackedMail=undefined;await run();}
  trackedMessages.push(message);mocks.set(message.deliveryKey,message);return trackedResult;
};
h.setMock("./lib/mailer",{
  sendMail:async(message)=>{mocks.set(message.deliveryKey,message);return true;},
  sendBusinessMailTracked,
  preferredBusinessMailTransport:async()=>"resend",
  sendBusinessMailOnTransport:async(_ctx,transport,message)=>{
    const result=await sendBusinessMailTracked(message);
    return result.sent
      ? {sent:true,provider:transport}
      : {sent:false,failure:{provider:transport,code:"synthetic_mail_failure",ambiguous:result.ambiguous===true}};
  },
});
const mail=h.load("convex/checkoutRecoveryMail.ts");
const readyCalls=[];
const worker={
  runQuery:(ref,args)=>{
    if(ref.split(".").at(-1)==="_ready")readyCalls.push(args);
    return recovery[ref.split(".").at(-1)].handler(ctx,args);
  },
  runMutation:(ref,args)=>recovery[ref.split(".").at(-1)].handler(ctx,args),
  runAction:(ref,args)=>mail[ref.split(".").at(-1)].handler(worker,args),
};
const rowById=id=>h.db.get(id);
const tokenFor=async row=>tokenLib.checkoutRecoveryGuestToken(row._id,row.consentAt,row.guestSessionId,row.guestEmail,tokenLib.checkoutRecoveryLinkSecret());
let ipSequence=1;
const makeProof=async(payload,ip)=>{
  const proofBase={issuedAt:now,nonce:randomBytes(16).toString("hex"),ipDigest:await ingressLib.checkoutRecoveryIpDigest(ip,process.env.CHECKOUT_RECOVERY_INGRESS_SECRET)};
  return {...proofBase,signature:await ingressLib.signCheckoutRecoveryIngress(payload,proofBase,process.env.CHECKOUT_RECOVERY_INGRESS_SECRET)};
};
const guestRequest=async payload=>{
  if(payload.operation)return payload;
  const state=await recovery.mineGuest.handler(ctx,{sessionId:payload.sessionId});
  return {...payload,operation:payload.emailFollowupConsent?"enable":"disable",consentVersion:state?.consentVersion??"none"};
};
const invokeGuestSync=async(payload,ip=`192.0.2.${ipSequence++}`)=>{
  const request=await guestRequest(payload);
  const proof=await makeProof(request,ip);
  return recovery.syncGuest.handler(ctx,{...request,proof});
};
const refreshGuest=async payload=>{
  const state=await recovery.mineGuest.handler(ctx,{sessionId:payload.sessionId});
  return syncGuest({...payload,operation:"refresh",consentVersion:state?.consentVersion??"none",basketVersion:state?.basketVersion??"none"});
};
const syncGuest=async payload=>{
  await invokeGuestSync(payload);
  const rows=await h.db.query("checkout_recoveries").withIndex("by_guest_session",q=>q.eq("guestSessionId",payload.sessionId)).collect();
  return rows.find(row=>row.state!=="stopped")?._id??null;
};

(async()=>{
  assert.equal(await syncGuest({email,sessionId,emailFollowupConsent:false,lines}),null,"No explicit opt-in creates no guest row");
  for(const row of await h.db.query("checkout_recoveries").collect()){
    assert.equal(row.state,"stopped");
    assert.equal(row.guestEmail,undefined);
    assert.deepEqual(row.lines,[]);
    await h.db.delete(row._id);
  }
  assert.equal(await syncGuest({email:"not-an-email",sessionId,emailFollowupConsent:true,lines}),null,"Malformed addresses receive no special response or reminder");
  await assert.rejects(()=>recovery.syncGuest.handler(ctx,{email,sessionId,emailFollowupConsent:true,lines,proof:{issuedAt:now,nonce:"0".repeat(32),ipDigest:"0".repeat(64),signature:"0".repeat(64)}}),/temporarily unavailable/i,"The public Convex mutation rejects calls without server ingress HMAC");
  const replayPayload={email:"replay@example.invalid",sessionId:"ffffffff-ffff-4fff-8fff-ffffffffffff",emailFollowupConsent:true,operation:"enable",consentVersion:"none",lines};
  const replayProof=await makeProof(replayPayload,"192.0.2.250"),scheduledBeforeReplay=scheduled.length;
  const replayResponse=await recovery.syncGuest.handler(ctx,{...replayPayload,proof:replayProof});
  assert.deepEqual(await recovery.syncGuest.handler(ctx,{...replayPayload,proof:replayProof}),replayResponse,"Ingress nonce replay returns the same generic response");
  assert.equal(scheduled.length,scheduledBeforeReplay+1,"A replayed signed request cannot enqueue a duplicate confirmation");
  for(const row of await h.db.query("checkout_recoveries").withIndex("by_guest_session",q=>q.eq("guestSessionId",replayPayload.sessionId)).collect())await h.db.delete(row._id);

  const registeredEmail="registered@example.invalid";
  h.put("accounts",{email:registeredEmail});
  const invalidDates=[{...lines[0],start:now-86400000}];
  await assert.rejects(()=>invokeGuestSync({email:registeredEmail,sessionId:"11111111-1111-4111-8111-111111111112",emailFollowupConsent:true,lines:invalidDates}),/valid upcoming dates/i,"A registered address cannot bypass checkout validation");
  await assert.rejects(()=>invokeGuestSync({email:"invalid-date@example.invalid",sessionId:"11111111-1111-4111-8111-111111111113",emailFollowupConsent:true,lines:invalidDates}),/valid upcoming dates/i,"Invalid basket data is rejected before any account lookup");
  const registeredSession="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const registeredResponse=await invokeGuestSync({email:registeredEmail,sessionId:registeredSession,emailFollowupConsent:true,lines});
  const unregisteredResponse=await invokeGuestSync({email:"fresh@example.invalid",sessionId:"eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",emailFollowupConsent:true,lines});
  assert.deepEqual(registeredResponse,unregisteredResponse,"Registered and unregistered addresses receive the same generic ingress response");
  for(const row of await h.db.query("checkout_recoveries").withIndex("by_guest_session",q=>q.eq("guestSessionId","eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee")).collect())await h.db.delete(row._id);
  const abuseIp="198.51.100.77";
  for(let index=0;index<10;index++)await invokeGuestSync({email:`abuse-${index}@example.invalid`,sessionId:`00000000-0000-4000-8000-${String(index).padStart(12,"0")}`,emailFollowupConsent:true,lines},abuseIp);
  await invokeGuestSync({email:"abuse-over-limit@example.invalid",sessionId:"00000000-0000-4000-8000-000000000010",emailFollowupConsent:true,lines},abuseIp);
  assert.equal((await h.db.query("checkout_recoveries").withIndex("by_guest_session",q=>q.eq("guestSessionId","00000000-0000-4000-8000-000000000010")).collect()).length,0,"Per-IP quotas prevent arbitrary mailboxes from flooding confirmation requests");
  for(let index=0;index<10;index++)for(const row of await h.db.query("checkout_recoveries").withIndex("by_guest_session",q=>q.eq("guestSessionId",`00000000-0000-4000-8000-${String(index).padStart(12,"0")}`)).collect())await h.db.delete(row._id);
  assert.equal(await syncGuest({email:registeredEmail,sessionId:registeredSession,emailFollowupConsent:true,lines}),null,"Existing-account addresses are suppressed behind the same generic accepted result");
  assert.equal((await h.db.query("checkout_recoveries").collect()).length,0,"Rejected account-email requests create no guest recovery row");

  const fencedSession="90123456-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const fencedEmail="fenced-consent@example.invalid";
  const request={email:fencedEmail,sessionId:fencedSession,emailFollowupConsent:true,lines};
  const beforeFence=scheduled.length;
  await invokeGuestSync({...request,operation:"refresh",consentVersion:"none",basketVersion:"none"});
  assert.equal(scheduled.length,beforeFence,"An automatic refresh cannot create consent or queue an initial confirmation");
  assert.equal(await recovery.mineGuest.handler(ctx,{sessionId:fencedSession}),null);
  const choose={...request,operation:"enable",consentVersion:"none"};
  await invokeGuestSync({...request,operation:"disable",emailFollowupConsent:false,lines:[]});
  assert.deepEqual(await invokeGuestSync(choose),{accepted:true,retry:true},"The stale explicit choice can tell this same session to retry");
  const stopped=await recovery.mineGuest.handler(ctx,{sessionId:fencedSession});
  assert.equal(stopped.state,"stopped","A first opt-out fences an already in-flight explicit opt-in");
  assert.equal(scheduled.length,beforeFence);
  const fresh={...choose,consentVersion:stopped.consentVersion};
  const fencedId=await syncGuest(fresh);
  assert(fencedId,"A fresh explicit opt-in that observed the stop can queue a new confirmation");
  await invokeGuestSync(fresh);
  assert.equal(scheduled.length,beforeFence+1,"Duplicate explicit requests queue exactly one confirmation");
  const original=await recovery.mineGuest.handler(ctx,{sessionId:fencedSession});
  assert.equal(original.state,"pending_confirmation");
  assert.equal(original.guestEmail,undefined,"Pending confirmation does not expose a stored address");
  const update={...request,operation:"refresh",consentVersion:original.consentVersion,basketVersion:original.basketVersion};
  const freshLines=[{...lines[0],returnTime:"19:00"}];
  await invokeGuestSync({...update,lines:freshLines});
  assert.deepEqual(await invokeGuestSync(update),{accepted:true,retry:true},"The stale basket save asks this session to retry");
  assert.deepEqual((await rowById(fencedId)).lines,freshLines,"A stale save cannot overwrite a newer basket revision");
  const fencedToken=await tokenFor(await rowById(fencedId));
  assert.equal(await recovery.disableGuestFollowups.handler(ctx,{id:fencedId,token:fencedToken}),true);
  await invokeGuestSync({...update,lines:freshLines});
  assert.equal(await rowById(fencedId),null,"Opt-out deletes the original address and basket row");
  assert.equal(scheduled.length,beforeFence+1,"A late refresh after email opt-out cannot queue a new confirmation");
  assert.equal((await recovery.mineGuest.handler(ctx,{sessionId:fencedSession})).state,"stopped");
  const legacy={...request};
  await recovery.syncGuest.handler(ctx,{...legacy,proof:await makeProof(legacy,"192.0.2.251")});
  assert.equal(scheduled.length,beforeFence+1,"Legacy automatic-positive requests cannot override revocation");
  const expiringSession="90123456-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const expiring={...request,email:"expired-consent@example.invalid",sessionId:expiringSession};
  const expiringId=await syncGuest(expiring);
  const expiredRow=await rowById(expiringId);
  expiredRow.expiresAt=now-1;
  const expiredState=await recovery.mineGuest.handler(ctx,{sessionId:expiringSession});
  assert.equal(expiredState.state,"stopped");
  const beforeExpiredRefresh=scheduled.length;
  await refreshGuest({...expiring,lines:freshLines});
  assert.equal((await rowById(expiringId)).expiresAt,now-1,"An automatic save cannot extend expired consent");
  assert.equal(scheduled.length,beforeExpiredRefresh);
  await h.db.delete(expiringId);

  const recoveryPayload={email:"lost-confirmation@example.invalid",sessionId:"cccccccc-cccc-4ccc-8ccc-cccccccccccc",emailFollowupConsent:true,lines};
  const lostId=await syncGuest(recoveryPayload);
  assert.equal((await rowById(lostId)).guestConfirmationDueAt,now,"Confirmation intent is durable before the scheduled action runs");
  await refreshGuest({...recoveryPayload,lines:[{...lines[0],pickupTime:"10:00"}]});
  assert.equal((await rowById(lostId)).emailFollowupConsentAt,undefined,"Updating a pending guest basket cannot confirm its email");
  const beforeConfirmation=trackedMessages.length;
  const interruptedWorker={...worker,runAction:async()=>{throw Error("Synthetic failure before claim");}};
  await mail.recoverGuestConfirmations.handler(interruptedWorker,{});
  assert.equal(trackedMessages.length,beforeConfirmation);
  const nextConfirmation=(await rowById(lostId)).guestConfirmationDueAt;
  assert(nextConfirmation>now,"Interrupted confirmation rotates for retry");
  now=nextConfirmation;
  await mail.recoverGuestConfirmations.handler(worker,{});
  await mail.recoverGuestConfirmations.handler(worker,{});
  assert.equal(trackedMessages.length,beforeConfirmation+1,"The missed action is recovered once");
  assert.equal(trackedMessages.at(-1).to,recoveryPayload.email);
  assert.equal((await rowById(lostId)).emailFollowupConsentAt,undefined,"Provider acceptance does not opt a mailbox in");
  await h.db.delete(lostId);

  const changeSession="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const changeId=await syncGuest({email:"before-change@example.invalid",sessionId:changeSession,emailFollowupConsent:true,lines});
  const beforeChange=await rowById(changeId),beforeChangeToken=await tokenFor(beforeChange);
  assert.equal(await syncGuest({email:"after-change@example.invalid",sessionId:changeSession,emailFollowupConsent:true,lines}),changeId,"Changing the guest email replaces the same scoped recovery row");
  const afterChange=await rowById(changeId),afterChangeToken=await tokenFor(afterChange);
  assert.equal(await recovery.resumeGuest.handler(ctx,{id:changeId,token:beforeChangeToken}),null,"Changing email immediately invalidates the old email capability");
  assert.equal((await recovery.resumeGuest.handler(ctx,{id:changeId,token:afterChangeToken})).confirmationRequired,true,"A replacement address must confirm mailbox ownership before it can see the kit");
  assert.equal((await recovery.confirmGuest.handler(ctx,{id:changeId,token:afterChangeToken})).confirmed,true);
  assert((await recovery.resumeGuest.handler(ctx,{id:changeId,token:afterChangeToken})),"The confirmed replacement email has its own valid capability");
  now+=86400000;
  const duplicateSession="cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd";
  const duplicateId=await syncGuest({email:"after-change@example.invalid",sessionId:duplicateSession,emailFollowupConsent:true,lines});
  assert(duplicateId,"The address can receive a later confirmation request after its mailbox rate window");
  assert.equal((await rowById(changeId)).state,"waiting","An unconfirmed repeat request cannot revoke previously confirmed reminders");
  const duplicateToken=await tokenFor(await rowById(duplicateId));
  assert.equal((await recovery.confirmGuest.handler(ctx,{id:duplicateId,token:duplicateToken})).confirmed,true);
  assert.equal((await rowById(changeId)).state,"stopped","A replacement reminder supersedes the previous row only after mailbox ownership is reconfirmed");
  assert.equal(await recovery.resumeGuest.handler(ctx,{id:changeId,token:afterChangeToken}),null,"A superseded row's capability is invalidated");
  assert.equal(await recovery.disableGuestFollowups.handler(ctx,{id:changeId,token:afterChangeToken}),false,"A superseded row cannot be changed through its stale capability");
  assert.equal(await recovery.disableGuestFollowups.handler(ctx,{id:duplicateId,token:duplicateToken}),true,"The replacement row can still revoke its own reminders");

  const accountUpgradeSession="abababab-abab-4bab-8bab-abababababab";
  const accountUpgradeId=await syncGuest({email:"new-account@example.invalid",sessionId:accountUpgradeSession,emailFollowupConsent:true,lines});
  const accountUpgradeToken=await tokenFor(await rowById(accountUpgradeId));
  h.put("accounts",{email:"new-account@example.invalid"});
  assert.equal((await recovery.confirmGuest.handler(ctx,{id:accountUpgradeId,token:accountUpgradeToken})).confirmed,false,"Creating an account after opt-in suppresses guest confirmation and recovery");
  assert.equal((await rowById(accountUpgradeId)).state,"stopped");

  const limitedSession="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const limitedId=await syncGuest({email:"limited@example.invalid",sessionId:limitedSession,emailFollowupConsent:true,lines});
  const secondLimitedSession="dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  assert.equal(await syncGuest({email:"limited@example.invalid",sessionId:secondLimitedSession,emailFollowupConsent:true,lines}),null,"Email-address rate limiting prevents cross-session confirmation spam without revealing the block");
  assert.equal((await rowById(limitedId)).state,"pending_confirmation","Unconfirmed addresses never enter the reminder queue");
  assert.equal(await recovery.disableGuestFollowups.handler(ctx,{id:limitedId,token:await tokenFor(await rowById(limitedId))}),true,"A valid opt-out removes the rate-limit fixture before delivery tests");

  const id=await syncGuest({email,sessionId,emailFollowupConsent:true,lines});
  let row=await rowById(id);
  assert.equal(row.accountId,undefined,"Guest rows do not impersonate or attach to accounts");
  assert.equal(row.guestEmail,email);
  assert.equal(row.state,"pending_confirmation");
  assert.equal(row.emailFollowupConsentAt,undefined,"A guest opt-in does not become reminder consent until mailbox confirmation");
  assert.equal(row.dueAt,now+86400000,"The first reminder is staged one day after eventual mailbox confirmation");
  assert.equal(row.purgeAt,row.expiresAt+7*86400000,"Guest details have a bounded expiry-plus-seven-day retention");
  assert.equal((await recovery.mineGuest.handler(ctx,{sessionId})).state,"pending_confirmation","Pending mailbox confirmation is not exposed as an active reminder");
  const token=await tokenFor(row);
  assert.equal((await recovery.resumeGuest.handler(ctx,{id,token})).confirmationRequired,true,"A valid but unconfirmed capability cannot read the guest basket");
  assert.equal(await recovery.resumeGuest.handler(ctx,{id,token:"0".repeat(64)}),null,"An invalid capability cannot read guest basket details");
  assert.equal(await recovery.resumeGuest.handler(ctx,{id:"checkout_recoveries-other",token}),null,"A capability cannot be replayed against another row");

  const confirmation=await mail.sendGuestConfirmation.handler(worker,{id});
  assert.equal(confirmation.sent,true,"The mailbox-confirmation email is delivered through the tracked provider path");
  const confirmationMessage=[...mocks.values()].at(-1);
  assert(confirmationMessage.html.includes("Confirm email and reminders"));
  assert(!confirmationMessage.html.includes(email),"The confirmation message body does not expose the recipient address");
  assert(confirmationMessage.html.includes(`#guest=${token}`),"Confirmation link carries only a fragment capability");
  const ambiguousSession="abababab-cdcd-4efe-8abc-abcdabcdabcd";
  const ambiguousId=await syncGuest({email:"ambiguous@example.invalid",sessionId:ambiguousSession,emailFollowupConsent:true,lines});
  trackedResult={sent:false,ambiguous:true};
  const beforeAmbiguousSend=trackedMessages.length;
  await mail.sendGuestConfirmation.handler(worker,{id:ambiguousId});
  assert.equal((await rowById(ambiguousId)).guestConfirmationAmbiguousAt,now,"A possibly accepted send is durably marked ambiguous");
  await mail.sendGuestConfirmation.handler(worker,{id:ambiguousId});
  assert.equal(trackedMessages.length,beforeAmbiguousSend+1,"Ambiguous confirmation is not blindly resent, preventing duplicate mail");
  trackedResult={sent:true,resendEmailId:"test-message"};
  assert.equal(await recovery._due.handler(ctx,{}).then(rows=>rows.some(item=>item._id===id)),false,"Unconfirmed guests cannot enter the reminder worker");
  assert.equal((await recovery.confirmGuest.handler(ctx,{id,token})).confirmed,true,"An explicit click confirms mailbox control");
  row=await rowById(id);
  assert.equal(row.state,"waiting");
  assert.equal(row.dueAt,now+86400000,"Day-one timing begins from explicit mailbox confirmation");
  const active=await recovery.mineGuest.handler(ctx,{sessionId});
  assert.equal(active.state,"active","A confirmed browser can manage its reminder");
  assert.equal(active.guestEmail,undefined,"Guest recovery lookup never exposes the mailbox");
  assert.equal(active.lines,undefined,"Guest recovery lookup never exposes basket contents");
  assert.equal((await recovery.resumeGuest.handler(ctx,{id,token})).lines[0].listingId,listing._id,"A confirmed capability restores only its own guest basket");

  assert.equal(await syncGuest({email,sessionId,emailFollowupConsent:true,lines}),id,"Repeated consent sync deduplicates to one row");
  assert.equal((await h.db.query("checkout_recoveries").withIndex("by_guest_session",q=>q.eq("guestSessionId",sessionId)).collect()).length,1,"Repeated sync retains exactly one row for this browser session");
  const edited=[{...lines[0],returnTime:"20:00"}];
  assert.equal(await refreshGuest({email,sessionId,emailFollowupConsent:true,lines:edited}),id,"Basket edits update the same scoped reminder row");
  row=await rowById(id);
  assert.equal(row.followupStage,"day_one");
  assert.equal(row.dueAt,now+86400000,"A meaningful basket edit restarts the one-day schedule");
  assert.equal((await recovery.resumeGuest.handler(ctx,{id,token})).lines[0].returnTime,"20:00","An existing private link remains scoped to the same guest row");

  now=row.dueAt;
  let claim=await recovery._claim.handler(ctx,{id});
  assert(claim?.guestToken,"The email worker receives a signed, row-bound token without storing a bearer token");
  assert.equal(await recovery._ready.handler(ctx,claim),true);
  await recovery._finish.handler(ctx,{id,leaseUntil:claim.leaseUntil,sent:false,stage:claim.stage,updatedAt:claim.updatedAt,emailFollowupConsentAt:claim.emailFollowupConsentAt});
  row=await rowById(id);
  now=row.dueAt;
  const first=await mail.processDue.handler(worker,{});
  assert.equal(first.sent,1);
  assert.deepEqual(Object.keys(readyCalls.at(-1)).sort(),["codeAvailable","email","emailFollowupConsentAt","id","leaseUntil","stage","transport","updatedAt"],"The worker passes exactly the release _ready validator fields, never its private guest token");
  const firstMessage=[...mocks.values()].at(-1);
  assert(firstMessage.html.includes(`#guest=${claim.guestToken}`),"Guest capability is carried in a fragment rather than server query logs");
  assert(!firstMessage.html.includes("DBC10OFF"),"The first guest email does not include the later-use code");
  assert.match(firstMessage.html,/private link opens your saved kit without an account/i);
  row=await rowById(id);
  assert.equal(row.followupStage,"week_one");
  assert(!firstMessage.html.includes(email),"Guest email address is not copied into the email capability link or message body");
  assert(!firstMessage.html.includes("saved card")&&!firstMessage.html.includes("identity"),"Recovery email contains no payment or identity data");
  const secondStageEdit=[{...edited[0],returnTime:"21:00"}];
  await refreshGuest({email,sessionId,emailFollowupConsent:true,lines:secondStageEdit});
  assert.equal(row.followupStage,"week_one","A basket edit after the first reminder cannot start a second day-one sequence");
  assert.equal(row.dueAt,now+7*86400000,"The week-one reminder stays tied to the latest basket activity");
  now=row.dueAt;
  const inFlightGuestEdit=[{...secondStageEdit[0],returnTime:"22:00"}];
  beforeTrackedMail=async()=>{
    const leaseUntil=row.leaseUntil;
    await refreshGuest({email,sessionId,emailFollowupConsent:true,lines:secondStageEdit});
    assert.equal(row.leaseUntil,leaseUntil,"An unchanged guest basket refresh preserves the in-flight delivery");
    now+=60_000;
    await refreshGuest({email,sessionId,emailFollowupConsent:true,lines:inFlightGuestEdit});
    assert.equal(row.leaseUntil,leaseUntil,"An edited guest basket also preserves the committed delivery identity");
  };
  const second=await mail.processDue.handler(worker,{});
  assert.equal(second.sent,1);
  const secondMessage=[...mocks.values()].at(-1);
  assert(secondMessage.html.includes("DBC10OFF"),"The code appears only in the second guest reminder");
  assert.equal(row.state,"sent");
  assert.deepEqual(row.lines,inFlightGuestEdit);
  assert.equal(row.activityDuringDispatchAt,undefined,"The accepted final reminder clears deferred activity");
  const completedState=await recovery.mineGuest.handler(ctx,{sessionId});
  await refreshGuest({email,sessionId,emailFollowupConsent:true,lines:secondStageEdit});
  assert.equal((await rowById(id)).state,"sent","A completed cycle cannot restart from automatic activity");
  assert.deepEqual(await recovery.mineGuest.handler(ctx,{sessionId}),completedState);

  const disableToken=await tokenFor(row);
  assert.equal(await recovery.disableGuestFollowups.handler(ctx,{id,token:disableToken}),true,"The capability can revoke its own remaining reminders");
  assert.equal(await rowById(id),null,"Opt-out immediately deletes the guest email, basket, and capability row");
  assert.equal(await recovery.resumeGuest.handler(ctx,{id,token:disableToken}),null,"A revoked email capability cannot be replayed");

  // The provider may accept the final email after an opt-out deletes the guest
  // row. The offer in that email must still be redeemable, with no more mail.
  const raceEmail="offer-optout@example.invalid";
  const raceSession="34343434-3434-4343-8343-343434343434";
  const raceStart=Math.ceil((now+30*86400000)/86400000)*86400000;
  const raceLines=[{...lines[0],start:raceStart,end:raceStart+86400000}];
  const raceId=await syncGuest({email:raceEmail,sessionId:raceSession,emailFollowupConsent:true,lines:raceLines});
  const raceRow=await rowById(raceId);
  const raceToken=await tokenFor(raceRow);
  await recovery.confirmGuest.handler(ctx,{id:raceId,token:raceToken});
  now=raceRow.dueAt;
  assert.equal((await mail.processDue.handler(worker,{})).sent,1);
  now=raceRow.dueAt;
  beforeTrackedMail=async()=>{
    assert.equal(await recovery.disableGuestFollowups.handler(ctx,{id:raceId,token:raceToken}),true);
    assert.equal(await rowById(raceId),null);
  };
  assert.equal((await mail.processDue.handler(worker,{})).sent,1);
  assert([...mocks.values()].at(-1).html.includes("DBC10OFF"));
  const recoveryCode=h.load("convex/lib/recoveryCode.ts");
  assert.equal(await recoveryCode.recoveryCodeAvailable(ctx,raceEmail),true,"A delivered offer survives a concurrent opt-out");
  assert.equal((await mail.processDue.handler(worker,{})).sent,0,"Opt-out still prevents future reminders");

  now+=86400000;
  const paidSession="22222222-2222-4222-8222-222222222222";
  const paidId=await syncGuest({email:"paid@example.invalid",sessionId:paidSession,emailFollowupConsent:true,lines});
  const paidToken=await tokenFor(await rowById(paidId));
  await recovery.confirmGuest.handler(ctx,{id:paidId,token:paidToken});
  const paidRow=await rowById(paidId);
  const paidBooking=h.put("bookings",{guestEmail:"paid@example.invalid",lineItems:lines,status:"pending_payment"});
  await recoveryLib.linkMatchingRecovery(ctx,"paid@example.invalid",lines,paidBooking._id);
  now=paidRow.dueAt;
  assert.equal(await recovery._claim.handler(ctx,{id:paidId}),null,"A pending checkout defers the reminder rather than sending during payment");
  assert.equal((await rowById(paidId)).dueAt,now+15*60000);
  now+=15*60000;
  paidBooking.status="pending_verification";
  paidBooking.checkoutPaidAt=now;
  assert.equal(await recovery._claim.handler(ctx,{id:paidId}),null,"A paid guest booking awaiting verification never receives abandonment mail");
  assert.equal((await rowById(paidId)).state,"stopped");
  assert.equal((await rowById(paidId)).guestEmail,undefined,"Paid-booking suppression clears guest email immediately");
  const paidStop=await recovery.mineGuest.handler(ctx,{sessionId:paidSession});
  const beforePaidRefresh=scheduled.length;
  await refreshGuest({email:"paid@example.invalid",sessionId:paidSession,emailFollowupConsent:true,lines});
  await invokeGuestSync({email:"paid@example.invalid",sessionId:paidSession,emailFollowupConsent:true,operation:"enable",consentVersion:paidStop.consentVersion,lines});
  assert.equal(scheduled.length,beforePaidRefresh,"Neither automatic activity nor explicit re-opt-in can queue a confirmation for the matching paid basket");

  const leaseSession="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const leaseId=await syncGuest({email:"lease@example.invalid",sessionId:leaseSession,emailFollowupConsent:true,lines});
  const leaseToken=await tokenFor(await rowById(leaseId));
  await recovery.confirmGuest.handler(ctx,{id:leaseId,token:leaseToken});
  const leaseRow=await rowById(leaseId);
  now=leaseRow.dueAt;
  const lease=await recovery._claim.handler(ctx,{id:leaseId});
  assert(lease,"A due guest reminder receives a worker lease");
  assert.equal(await recovery._claim.handler(ctx,{id:leaseId}),null,"A concurrent worker cannot claim and send the same guest stage twice");
  const paidDuringLease=h.put("bookings",{guestEmail:"lease@example.invalid",lineItems:lines,status:"confirmed",checkoutPaidAt:now});
  assert.equal(await recovery._ready.handler(ctx,lease),false,"A paid booking created after claim but before send fences the guest reminder");
  assert.equal((await recovery._claim.handler(ctx,{id:leaseId})),null,"A paid booking race cannot reacquire the leased stage");
  assert.equal(paidDuringLease.status,"confirmed");

  const confirmationCrashSession="12121212-1212-4121-8121-121212121212";
  const confirmationCrashStart=Math.ceil((now+30*86400000)/86400000)*86400000;
  const confirmationCrashLines=[{...lines[0],start:confirmationCrashStart,end:confirmationCrashStart+86400000}];
  const schedulesBeforeConfirmationCrash=scheduled.length;
  const confirmationCrashId=await syncGuest({email:"confirmation-crash@example.invalid",sessionId:confirmationCrashSession,emailFollowupConsent:true,lines:confirmationCrashLines});
  const confirmationCrashRow=await rowById(confirmationCrashId);
  const initialConfirmationJob=scheduled[schedulesBeforeConfirmationCrash];
  assert(initialConfirmationJob&&initialConfirmationJob.delay===0,"A guest confirmation is durably enqueued after opt-in");
  let failAfterConfirmationAccepted=true;
  const confirmationCrashWorker={
    runQuery:worker.runQuery,
    runMutation:(ref,args)=>{
      if(ref.endsWith("._finishGuestConfirmation")&&failAfterConfirmationAccepted){failAfterConfirmationAccepted=false;throw new Error("simulated confirmation worker crash after provider accepted");}
      return worker.runMutation(ref,args);
    },
  };
  const confirmationMessagesBeforeCrash=trackedMessages.length;
  await assert.rejects(()=>mail.sendGuestConfirmation.handler(confirmationCrashWorker,initialConfirmationJob.args),/simulated confirmation worker crash after provider accepted/);
  const acceptedConfirmation=trackedMessages.at(-1);
  assert.equal(confirmationCrashRow.guestConfirmationStartedAt,now,"Confirmation first-send initiation is persisted before provider submission");
  assert.equal(trackedMessages.length,confirmationMessagesBeforeCrash+1);
  const confirmationWatchdog=scheduled.at(-1);
  assert.equal(confirmationWatchdog.delay,10*60*1000+1000,"Claim transaction schedules a watchdog after the send lease expires");
  now=confirmationCrashRow.guestConfirmationLeaseUntil+1;
  assert.equal((await mail.sendGuestConfirmation.handler(worker,confirmationWatchdog.args)).sent,true,"The captured lease watchdog recovers a crashed confirmation inside the provider idempotency window");
  assert.equal(trackedMessages.at(-1).deliveryKey,acceptedConfirmation.deliveryKey,"Confirmation crash retry uses the same provider idempotency key");
  assert.equal(confirmationCrashRow.guestConfirmationStartedAt,undefined,"Successful confirmation clears its retry-window timestamp");

  const expiredConfirmationSession="13131313-1313-4131-8131-131313131313";
  const schedulesBeforeExpiredConfirmation=scheduled.length;
  const expiredConfirmationId=await syncGuest({email:"confirmation-expired@example.invalid",sessionId:expiredConfirmationSession,emailFollowupConsent:true,lines:confirmationCrashLines});
  const expiredConfirmationRow=await rowById(expiredConfirmationId);
  const initialExpiredConfirmationJob=scheduled[schedulesBeforeExpiredConfirmation];
  let failAfterExpiredConfirmationAccepted=true;
  const expiredConfirmationCrashWorker={
    runQuery:worker.runQuery,
    runMutation:(ref,args)=>{
      if(ref.endsWith("._finishGuestConfirmation")&&failAfterExpiredConfirmationAccepted){failAfterExpiredConfirmationAccepted=false;throw new Error("simulated confirmation worker crash after provider accepted");}
      return worker.runMutation(ref,args);
    },
  };
  await assert.rejects(()=>mail.sendGuestConfirmation.handler(expiredConfirmationCrashWorker,initialExpiredConfirmationJob.args),/simulated confirmation worker crash after provider accepted/);
  const confirmationMessagesBeforeExpiredRetry=trackedMessages.length;
  const expiredConfirmationWatchdog=scheduled.at(-1);
  assert.equal(expiredConfirmationWatchdog.delay,10*60*1000+1000);
  now=expiredConfirmationRow.guestConfirmationStartedAt+23*60*60*1000;
  assert.deepEqual(await mail.sendGuestConfirmation.handler(worker,expiredConfirmationWatchdog.args),{sent:false},"Confirmation is not blindly resubmitted after provider idempotency expires");
  assert.equal(expiredConfirmationRow.guestConfirmationAmbiguousAt,now,"A crash beyond the safe retry window is durably marked ambiguous");
  assert.equal(trackedMessages.length,confirmationMessagesBeforeExpiredRetry,"No confirmation email is submitted after the safe retry window closes");

  const backoffSession="14141414-1414-4141-8141-141414141414";
  const backoffId=await syncGuest({email:"confirmation-backoff@example.invalid",sessionId:backoffSession,emailFollowupConsent:true,lines:confirmationCrashLines});
  const backoffRow=await rowById(backoffId);
  const initialBackoffJob=scheduled.at(-1);
  trackedResult={sent:false,ambiguous:false};
  let beforeAttemptSchedules=scheduled.length;
  await mail.sendGuestConfirmation.handler(worker,initialBackoffJob.args);
  const firstAttemptSchedules=scheduled.slice(beforeAttemptSchedules);
  const staleFirstWatchdog=firstAttemptSchedules.find(job=>job.delay===10*60*1000+1000);
  const firstBackoffRetry=firstAttemptSchedules.find(job=>job.delay===5*60*1000);
  assert(staleFirstWatchdog&&firstBackoffRetry,"A definite failure schedules both retry backoff and a lease watchdog");
  now=backoffRow.guestConfirmationDueAt;
  beforeAttemptSchedules=scheduled.length;
  await mail.sendGuestConfirmation.handler(worker,firstBackoffRetry.args);
  const secondAttemptSchedules=scheduled.slice(beforeAttemptSchedules);
  const secondBackoffRetry=secondAttemptSchedules.find(job=>job.delay===10*60*1000);
  assert(secondBackoffRetry,"The second definite failure preserves exponential retry timing");
  const sendsBeforeStaleWatchdog=trackedMessages.length;
  now=backoffRow.guestConfirmationStartedAt+10*60*1000+1001;
  assert.deepEqual(await mail.sendGuestConfirmation.handler(worker,staleFirstWatchdog.args),{sent:false},"An older lease watchdog cannot bypass the persisted later retry time");
  assert.equal(backoffRow.guestConfirmationAttempts,2,"The stale watchdog does not claim an early extra attempt");
  assert.equal(trackedMessages.length,sendsBeforeStaleWatchdog,"The stale watchdog does not submit an early duplicate confirmation");
  const deferredWatchdog=scheduled.at(-1);
  assert.equal(deferredWatchdog.delay,backoffRow.guestConfirmationDueAt-now,"The stale watchdog reschedules itself at the persisted retry due time");
  now=backoffRow.guestConfirmationDueAt;
  trackedResult={sent:true,resendEmailId:"test-message"};
  assert.equal((await mail.sendGuestConfirmation.handler(worker,deferredWatchdog.args)).sent,true,"The confirmation proceeds when the persisted retry delay has elapsed");
  assert.equal(backoffRow.guestConfirmationAttempts,3,"The bounded confirmation retry count remains intact");

  const purgeSession="33333333-3333-4333-8333-333333333333";
  const purgeId=await syncGuest({email:"purge@example.invalid",sessionId:purgeSession,emailFollowupConsent:true,lines});
  now=(await rowById(purgeId)).purgeAt;
  const purged=await recovery._purgeExpiredGuests.handler(ctx,{});
  assert(purged.purged>=1,"Scheduled retention purge deletes expired guest recovery records");
  assert.equal(await rowById(purgeId),null);

  const delayedStart=Math.ceil((now+30*86400000)/86400000)*86400000;
  const delayedLines=[{...lines[0],start:delayedStart,end:delayedStart+86400000}];
  const delayedId=await syncGuest({email:"delayed-confirmation@example.invalid",sessionId:"44444444-4444-4444-8444-444444444444",emailFollowupConsent:true,lines:delayedLines});
  const delayedRow=await rowById(delayedId);
  const originalExpiry=delayedRow.expiresAt;
  const delayedToken=await tokenFor(delayedRow);
  now+=2*86400000;
  assert.equal((await recovery.confirmGuest.handler(ctx,{id:delayedId,token:delayedToken})).confirmed,true);
  assert.equal(delayedRow.expiresAt,originalExpiry+2*86400000,"Delayed confirmation preserves the full reminder window");
  assert.equal(delayedRow.purgeAt,delayedRow.expiresAt+7*86400000,"Retention follows the adjusted expiry");
  now=delayedRow.dueAt;
  assert.equal((await mail.processDue.handler(worker,{})).sent,1);
  now=delayedRow.dueAt;
  assert(now<delayedRow.expiresAt,"The week-one reminder remains eligible after delayed confirmation");
  assert.equal((await mail.processDue.handler(worker,{})).sent,1);
  assert.equal(delayedRow.state,"sent");
  assert([...mocks.values()].at(-1).html.includes("DBC10OFF"),"The delayed week-one email includes the offer");

  const soonStart=Math.ceil((now+3*86400000)/86400000)*86400000;
  const soonId=await syncGuest({email:"soon-confirmation@example.invalid",sessionId:"55555555-5555-4555-8555-555555555555",emailFollowupConsent:true,lines:[{...lines[0],start:soonStart,end:soonStart+86400000}]});
  const soonRow=await rowById(soonId);
  assert.equal((await recovery.confirmGuest.handler(ctx,{id:soonId,token:await tokenFor(soonRow)})).confirmed,true);
  assert.equal(soonRow.expiresAt,soonStart+86400000,"Confirmation cannot extend retention past the pickup cap");

  console.log("PASS guest basket recovery: explicit consent, account isolation, signed row-bound links, no PII in the link, deduplication, privacy-safe revocation, crash-window send fencing, retry stages, one-week-only code, pending/paid checkout suppression, and bounded cleanup. No provider writes.");
})().finally(()=>{Date.now=originalNow;});
