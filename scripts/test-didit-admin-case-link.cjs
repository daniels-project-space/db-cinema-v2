const assert = require("node:assert/strict");
const { load, put, db, tables } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "didit-link-admin-fixture";
process.env.DIDIT_API_KEY = "didit-key-fixture";
process.env.DIDIT_WORKFLOW_ID = "workflow-fixture";
process.env.DIDIT_WEBHOOK_SECRET = "webhook-fixture";
process.env.DIDIT_APPLICATION_ID = "application-fixture";
process.env.DIDIT_ENVIRONMENT = "sandbox";
delete process.env.ADMIN_SESSION_DIDIT_REVIEW_V2;

const { adminVerificationLink, adminResubmissionOptions, adminReview, refreshProgress } = load("convex/didit.ts");
const bookings = load("convex/bookings.ts");
const notify = load("convex/notify.ts");
const claims = load("convex/diditReviewClaims.ts");
const scheduled = [];
const state = { db, scheduler: { runAfter: async (...job) => scheduled.push(job) } };
const booking = put("bookings", {
  _id: "bookings-didit-link-fixture",
  status: "pending_verification",
  idVerifyStatus: "manual_review",
  verificationProvider: "didit",
  diditSessionId: "session-fixture-123",
  guestEmail: "renter@example.invalid",
});
let currentBooking = booking;
let decision = {
  session_id: booking.diditSessionId,
  session_kind: "user",
  vendor_data: `dbc-booking-${booking._id}`,
  workflow_id: process.env.DIDIT_WORKFLOW_ID,
  status: "In Review",
  session_url: "https://verify.didit.me/session/session-fixture-123",
  contact_details: { email: booking.guestEmail },
  warnings: [{ feature: "POA", risk: "ADDRESS_MISMATCH", short_description: "Address differs", long_description: "<strong>Address</strong> does not match the document.", additional_data: { document_number: "private" } }],
  id_verifications: [{ document_number: "private" }],
};
let fetchCount = 0;
let fetchStatus = 200;
let duringProviderRead;
global.fetch = async () => {
  fetchCount++;
  duringProviderRead?.();
  return new Response(JSON.stringify(decision), { status: fetchStatus, headers: { "content-type": "application/json" } });
};

const ctx = {
  runMutation: async (reference, args) => {
    if (reference === "adminAuth.assertAdminInternal" || reference === "adminAccountSessionV2.authorizeDiditReview") {
      if (args.token !== process.env.ADMIN_TOKEN) throw new Error("unauthorized");
      return;
    }
    if (reference === "bookings.claimDiditProgressRefresh") return true;
    if (reference === "bookings.flagDiditProcessingFailure") return;
    if (reference === "bookings.setDiditResult")
      return bookings.setDiditResult.handler(state, args);
    if (reference.startsWith("diditReviewClaims.")) return claims[reference.split(".")[1]].handler(state,args);
    throw new Error(`Unexpected mutation ${reference}`);
  },
  runQuery: async (reference, args) => {
    assert.equal(reference, "bookings.verificationAccess");
    if(currentBooking?._id !== args.bookingId)return null;
    return args.bookingId === "bookings-didit-resubmit-address" ? bookings.verificationAccess.handler(state,args) : currentBooking;
  },
};

(async () => {
  const args = { token: process.env.ADMIN_TOKEN, bookingId: booking._id };
  const result = await adminVerificationLink.handler(ctx, args);
  assert.deepEqual(result, {
    url: decision.session_url,
    issues: [{ feature: "POA", risk: "ADDRESS_MISMATCH", summary: "Address differs", detail: "Address does not match the document." }],
  }, "only the provider URL and sanitized warnings are returned to the admin");
  assert.equal(JSON.stringify(result).includes("private"), false, "document data never enters the browser response");
  assert.equal(fetchCount, 1);
  const originalDecision = decision;
  decision = { ...decision, warnings: [], decision_trace: { status_warnings: [{ feature: 'POA', risk: 'DOCUMENT_BLURRED', short_description: '<b>Blurry bill</b>', long_description: 'Upload a clearer bill.', additional_data: { document_number: 'private' } }] },
    id_verifications: [{ document_number: 'private', warnings: [{ risk: 'IMAGE_TOO_BLURRY' }] }],
    poa_verifications: [{ address: 'PRIVATE ADDRESS', warnings: [{ risk: 'ADDRESS_MISMATCH', short_description: '<i>Address mismatch</i>', long_description: 'Please inspect the address.' }] }],
    face_matches: [{ source_image: 'https://private.invalid/portrait', warnings: [{ risk: 'FACE_MISMATCH', short_description: 'Face match needs review' }] }] };
  const nested = await adminVerificationLink.handler(ctx, args);
  assert.deepEqual(nested.issues, [
    { feature: 'POA', risk: 'DOCUMENT_BLURRED', summary: 'Blurry bill', detail: 'Upload a clearer bill.' },
    { feature: 'Photo ID', risk: 'IMAGE_TOO_BLURRY', summary: 'IMAGE TOO BLURRY', detail: '' },
    { feature: 'Face match', risk: 'FACE_MISMATCH', summary: 'Face match needs review', detail: '' },
    { feature: 'Proof of address', risk: 'ADDRESS_MISMATCH', summary: 'Address mismatch', detail: 'Please inspect the address.' },
  ], 'decision-trace and individual check warnings appear without raw documents or identity data');
  assert.doesNotMatch(JSON.stringify(nested), /PRIVATE ADDRESS|private\.invalid|document_number/);
  decision = originalDecision;

  currentBooking = {...booking,diditEventId:"latest-review",diditEventAt:120};
  const beforeStaleReview = fetchCount;
  await assert.rejects(adminVerificationLink.handler(ctx,{...args,expectedSessionId:booking.diditSessionId,
    expectedReviewEvent:{id:"previous-review",at:110}}),/case changed/i);
  assert.equal(fetchCount,beforeStaleReview,"An old review cannot load findings for a newer event");
  duringProviderRead = () => { currentBooking={...currentBooking,idVerifyStatus:"verified",diditEventAt:121}; };
  await assert.rejects(adminVerificationLink.handler(ctx,{...args,expectedSessionId:booking.diditSessionId,
    expectedReviewEvent:{id:"latest-review",at:120}}),/case changed/i,"A review that closes during retrieval does not return the earlier link");
  duringProviderRead=undefined;
  const pendingReview = {...booking,diditEventId:"options-before",diditEventAt:210};
  currentBooking = pendingReview;
  decision = {...originalDecision,poa_verifications:[{node_id:"proof-of-address",status:"In Review"}]};
  const optionsArgs = {...args,expectedSessionId:booking.diditSessionId,expectedReviewEvent:{id:"options-before",at:210}};
  assert.deepEqual(await adminResubmissionOptions.handler(ctx,optionsArgs),[
    {node_id:"proof-of-address",feature:"POA",label:"proof of address"},
  ]);
  duringProviderRead = () => { currentBooking={...pendingReview,diditEventId:"options-after",diditEventAt:211}; };
  await assert.rejects(adminResubmissionOptions.handler(ctx,optionsArgs),/case changed/i,
    "newer proof or a newer review event must invalidate the options being loaded");
  duringProviderRead=undefined;
  decision=originalDecision;
  currentBooking=booking;
  const beforeClosure = fetchCount;
  currentBooking={...booking,cancellationDecision:{}};
  await assert.rejects(adminVerificationLink.handler(ctx,args),/open Didit review/);
  assert.equal(fetchCount,beforeClosure,"A closing rental cannot request fresh case links");
  currentBooking=booking;
  const beforeUnauthorized = fetchCount;
  await assert.rejects(adminVerificationLink.handler(ctx, { ...args, token: "wrong" }), /unauthorized/);
  assert.equal(fetchCount, beforeUnauthorized, "unauthorized callers never contact Didit");

  currentBooking = { ...booking, idVerifyStatus: "verified" };
  await assert.rejects(adminVerificationLink.handler(ctx, args), /open Didit review/);
  currentBooking = booking;

  decision = { ...decision, vendor_data: "dbc-booking-another-rental" };
  await assert.rejects(adminVerificationLink.handler(ctx, args), /does not match this rental/);
  decision = { ...decision, vendor_data: `dbc-booking-${booking._id}` };

  decision = { ...decision, workflow_id: "another-workflow" };
  await assert.rejects(adminVerificationLink.handler(ctx, args), /workflow does not match/);
  decision = { ...decision, workflow_id: process.env.DIDIT_WORKFLOW_ID };

  decision = { ...decision, session_url: "https://attacker.example/session/session-fixture-123" };
  await assert.rejects(adminVerificationLink.handler(ctx, args), /valid verification link/);
  decision = { ...decision, session_url: "https://verify.didit.me/session/session-fixture-123" };

  process.env.ADMIN_SESSION_DIDIT_REVIEW_V2 = "enabled";
  const modernAuth = await adminVerificationLink.handler(ctx, args);
  assert.deepEqual(modernAuth, result, "the scoped admin-session permission also works");
  const approvedBooking = put("bookings", {
    ...booking, _id: "bookings-didit-reviewed-in-provider", diditSessionId: "session-approved-in-provider", lineItems: [],
    checkoutPaidAt: Date.now()-60_000, checkoutPaymentStatus: "paid", diditEventId: "website-review-event", diditEventAt: Date.now()-20_000,
  });
  currentBooking = approvedBooking;
  const originalApprovedAt = Date.now()-10_000;
  decision = {
    ...decision, session_id: approvedBooking.diditSessionId, vendor_data: `dbc-booking-${approvedBooking._id}`,
    status:"Approved", decision_trace:{ decided_by:"manual", automatic_status:"In Review" },
    status_override:{ overridden_at:new Date(originalApprovedAt).toISOString() },
    face_matches:[{status:"In Review"}], liveness_checks:[{status:"In Review"}], poa_verifications:[{status:"In Review"}],
  };
  await assert.rejects(adminVerificationLink.handler(ctx, { ...args, bookingId: approvedBooking._id }),
    error => error.data?.code === "DIDIT_REVIEW_STATUS_CHANGED" && /website status was updated/i.test(error.data.message),
    "a provider-final case cannot return a stale manual-review link");
  assert.equal(approvedBooking.idVerifyStatus, "verified", "opening the case reconciles the already-approved provider state");
  assert.equal(approvedBooking.diditDecisionAt, originalApprovedAt);
  assert(scheduled.some(([,ref,job])=>ref==="checkout.confirmAfterVerification" && job.bookingId===approvedBooking._id),
    "the manual approval enters the guarded paid confirmation path");
  delete process.env.ADMIN_SESSION_DIDIT_REVIEW_V2;
  const renter = put("accounts",{email:"resubmit-address@example.invalid",name:"Renter",emailVerifiedAt:Date.now()-1_000});
  const future = Math.ceil(Date.now()/86_400_000)*86_400_000+86_400_000;
  const resubmit = put("bookings",{
    ...booking,_id:"bookings-didit-resubmit-address",diditSessionId:"session-resubmit-address",
    guestEmail:renter.email,accountId:renter._id,accountAccessRequired:false,
    checkoutPaidAt:Date.now()-60_000,checkoutPaymentStatus:"paid",lineItems:[{start:future,end:future+86_400_000,pickupTime:"10:00"}],
    diditEventId:"website-address-review",diditEventAt:Date.now()-20_000,
    verificationChecks:{identity:"approved",selfie:"approved",address:"review"},
  });
  currentBooking=resubmit;
  const selected=[{node_id:"address-file",feature:"POA"}];
  const pickerArgs={...args,bookingId:resubmit._id,expectedSessionId:resubmit.diditSessionId,
    expectedReviewEvent:{id:resubmit.diditEventId,at:resubmit.diditEventAt}};
  const initialRead = {
    ...originalDecision,session_id:resubmit.diditSessionId,vendor_data:`dbc-booking-${resubmit._id}`,status:"In Review",
    contact_details:{email:renter.email},id_verifications:[{status:"Approved"}],liveness_checks:[{status:"Approved"}],
    face_matches:[{status:"Approved"}],poa_verifications:[{node_id:"address-file",status:"In Review"}],
  };
  let providerStatus="In Review";
  let providerWrites=0;
  const realFetch=global.fetch;
  global.fetch=async (url,options={})=>{
    assert(String(url).includes(resubmit.diditSessionId));
    if (options.method==="POST") {
      assert.match(String(url),/resubmission-preview/);
      assert.deepEqual(JSON.parse(options.body).nodes_to_resubmit,selected);
      return new Response(JSON.stringify({recipient:renter.email,requires_user_action:true,nodes_to_resubmit:selected}),{status:200});
    }
    if (options.method==="PATCH") {
      assert.match(String(url),/update-status/);
      const request=JSON.parse(options.body);
      assert.equal(request.new_status,"Resubmitted");
      assert.equal(request.send_email,false);
      assert.deepEqual(request.nodes_to_resubmit,selected);
      providerWrites++;
      providerStatus=request.new_status;
      return new Response(JSON.stringify({session_id:resubmit.diditSessionId}),{status:200});
    }
    return new Response(JSON.stringify({
      ...initialRead,status:providerStatus,...(providerStatus==="Resubmitted"?{resubmit_info:{nodes_to_resubmit:selected}}:{}),
    }),{status:200});
  };
  try {
    assert.deepEqual(await adminResubmissionOptions.handler(ctx,pickerArgs),[{...selected[0],label:"proof of address"}]);
    assert.deepEqual(await adminReview.handler(ctx,{
      ...pickerArgs,decision:"resubmit",note:"Replace the blurry proof of address",requestId:"fixture-address-resubmission",
      resubmissionSessionId:resubmit.diditSessionId,resubmissionNodes:selected,
    }),{status:"requires_input",providerStatus:"Resubmitted"});
    assert.equal(providerWrites,1);
    assert.equal(resubmit.diditReviewClaim,undefined,"the exact confirmed resubmission clears the review claim");
    assert.deepEqual(resubmit.verificationChecks,{identity:"approved",selfie:"approved",address:"requires_input"});
    const emailRows=(tables.get("rental_email_deliveries")??[]).filter(row=>row.bookingId===resubmit._id);
    assert.equal(emailRows.length,1,"the site queues one renter notice");
    const notice=await notify.verificationEmail.handler({
      runQuery: async (ref,queryArgs) => {
        assert.equal(ref,"bookings.get");
        return bookings.get.handler(state,queryArgs);
      },
    },{bookingId:resubmit._id,status:emailRows[0].verificationStatus,prepareOnly:true});
    assert.equal(notice.to,renter.email);
    assert.match(notice.text,/resubmit your proof of address/i);
    assert.match(notice.text,new RegExp(`/account/verification/${resubmit._id}`));
    assert.doesNotMatch(notice.text,/replace the blurry|fixture-address-resubmission/i);
    const chatUpdates=(tables.get("messages")??[]).filter(message=>message.bookingId===resubmit._id);
    assert.equal(chatUpdates.length,1);
    assert.match(chatUpdates[0].text,/proof of address/i);
  } finally { global.fetch=realFetch; }
  process.env.ADMIN_SESSION_DIDIT_REVIEW_V2="enabled";
  currentBooking = booking;
  decision = originalDecision;
  const appId = process.env.DIDIT_APPLICATION_ID;
  delete process.env.DIDIT_APPLICATION_ID;
  await assert.rejects(adminVerificationLink.handler(ctx, args), /Didit is not configured.*API key, workflow, application ID, webhook secret and environment/,
    "admin errors identify missing provider configuration instead of displaying a customer checkout prompt");
  process.env.DIDIT_APPLICATION_ID = appId;
  fetchStatus = 403;
  await assert.rejects(adminVerificationLink.handler(ctx, args), /Didit denied the session read.*session-read permission.*no decision was changed/,
    "provider permission errors point admins to the server key scope instead of asking them to retry blindly");
  await assert.rejects(refreshProgress.handler(ctx, { bookingId: booking._id, accountToken: process.env.ADMIN_TOKEN, admin: true }),
    /Didit denied the session read.*session-read permission.*no decision was changed/,
    "admin refresh surfaces the same actionable provider permission error without changing verification state");
  fetchStatus = 404;
  await assert.rejects(adminVerificationLink.handler(ctx, args), /Didit returned 404.*Check the session ID in Didit Business Console.*not approved or reset/,
    "a stale session is identified distinctly and never treated as an approval or reset");
  fetchStatus = 422;
  await assert.rejects(adminVerificationLink.handler(ctx, args), /Didit rejected the session read \(HTTP 422\).*Check the session and workflow.*no decision was changed/,
    "other provider read failures tell admins to inspect the bound session without mutating the rental");
  fetchStatus = 200;
  const providerFetch = global.fetch;
  global.fetch = async () => new Response("{invalid JSON", { status: 200 });
  try {
    await assert.rejects(adminVerificationLink.handler(ctx, args), /Didit returned an unreadable session result.*no decision was changed/,
      "malformed provider responses have a safe, actionable admin explanation");
    await assert.rejects(refreshProgress.handler(ctx, { bookingId: booking._id, accountToken: process.env.ADMIN_TOKEN, admin: true }),
      /Didit returned an unreadable session result.*no decision was changed/,
      "malformed provider responses cannot reconcile or approve a rental");
  } finally { global.fetch = providerFetch; }
  console.log("PASS Didit admin case link: authenticated, bound to the open rental/workflow, allowlisted URL only.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
