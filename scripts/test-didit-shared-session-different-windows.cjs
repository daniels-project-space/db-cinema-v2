const assert = require("node:assert/strict");
const { load, db, put, tables, setMock } = require("./lib/rentalTestHarness.cjs");
const { seedVerificationFiles } = require("./lib/verificationFiles.cjs");

setMock("./lib/rmv2SyncQueue", { queueRmv2Sync: async () => {} });
const archiveLink = load("convex/lib/verificationArchiveLink.ts");
setMock("./lib/verificationArchiveLink", { ...archiveLink, retainVerificationArchiveLink: async () => {} });
setMock("./lib/restrictedIdentityAlerts", { queueRestrictedIdentityCheck: async () => {}, notifyRestrictedIdentityMatch: async () => false });
setMock("./lib/adminPush", { queueOwnerNotification: async () => {} });
setMock("./rentalChat", { postRentalMessage: async () => null });

const bookings = load("convex/bookings.ts");
const archive = load("convex/verificationArchive.ts");
const accounts = load("convex/accounts.ts");
const didit = load("convex/didit.ts");
const { verificationReadSnapshot } = load("convex/lib/verificationReadProof.ts");
Object.assign(process.env, {
  DIDIT_API_KEY: "fixture", DIDIT_WORKFLOW_ID: "fixture-workflow", DIDIT_WEBHOOK_SECRET: "fixture",
  DIDIT_APPLICATION_ID: "fixture-app", DIDIT_ENVIRONMENT: "sandbox",
});
const claimSession = bookings.claimDiditSessionSlot.handler;
bookings.claimDiditSessionSlot.handler = (ctx, args) => claimSession(ctx, { protocolVersion: 1, ...args });

const now = Date.now();
const day = 86400000;
const owner = put("accounts", {
  email: "separate-windows@example.invalid",
  name: "Alex Example",
  address: "25 Example Road SW1A 1AA",
  emailVerifiedAt: now - 1000,
});
const listing = put("listings", { title: "Synthetic camera", active: true, depositAmount: 1000 });

function paidRental(label, start, account = owner) {
  return put("bookings", {
    accountId: account._id,
    accountAccessRequired: false,
    guestEmail: account.email,
    agreementName: account.name,
    billingAddress: account.address,
    status: "pending_verification",
    verificationProvider: "didit",
    idVerifyStatus: "required",
    checkoutPaidAt: now,
    stripeCheckoutSessionId: `cs_${label}`,
    stripePaymentIntentId: `pi_${label}`,
    lineItems: [{
      listingId: listing._id,
      title: listing.title,
      qty: 1,
      start,
      end: start + day,
      pickupTime: "10:00",
      returnTime: "10:00",
      lineTotal: 100,
    }],
    depositHoldAmount: 0,
  });
}

const today = Math.floor(now / day) * day;
const firstPickup = today + 5 * day;
const secondPickup = today + 35 * day;
const source = paidRental("source", firstPickup);
const dependent = paidRental("dependent", secondPickup);
assert(secondPickup - firstPickup >= 29 * day, "the two paid rentals use distinct, non-overlapping pickup windows within 90 days");

const scheduled = [];
const ctx = { db, scheduler: { runAfter: async (...args) => scheduled.push(args) } };

(async () => {
  const sourceClaimId = "source-session-claim";
  assert.deepEqual(
    await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: source._id, claimId: sourceClaimId }),
    { kind: "owner" },
    "the first paid rental owns the account's pending Didit request",
  );
  assert.equal(
    await bookings.setDiditSession.handler(ctx, { bookingId: source._id, sessionId: "source-didit-session", claimId: sourceClaimId }),
    true,
    "one provider session is bound to the source rental",
  );

  assert.deepEqual(
    await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: dependent._id, claimId: "dependent-session-claim" }),
    { kind: "waiting", sourceBookingId: source._id },
    "a separate-date paid rental waits on the same account's active verification source",
  );
  assert.equal(dependent.verificationInProgressFrom, source._id, "the dependent rental remains linked to the source booking");
  assert.equal(dependent.diditSessionId, undefined, "the dependent rental never creates or binds a second Didit session");
  assert.equal(dependent.diditSessionClaim, undefined, "the waiting rental receives no session-creation claim");
  assert.equal(dependent.idVerifyStatus, "required", "sharing a pending request does not falsely mark the second rental approved");
  assert.equal(source.diditSessionId, "source-didit-session", "the original Didit session remains the sole active source");
  assert.equal(
    (tables.get("admin_notifications") ?? []).filter(row => row.bookingId === dependent._id && row.kind === "identity_match").length,
    0,
    "same-account separate-date verification reuse does not create a false identity-match review",
  );
  const approvalAt = now - 60_000;
  assert.equal(await bookings.setDiditResult.handler(ctx, {
    bookingId: source._id, sessionId: source.diditSessionId, eventId: "source-approved",
    eventAt: now, decisionAt: approvalAt, providerStatus: "Approved", status: "verified",
    checks: { identity: "approved", selfie: "approved", address: "approved" },
    personKey: "a".repeat(64), poaPostcodes: [],
  }), true);
  assert.equal(owner.rentalVerification?.verifiedAt, approvalAt);
  assert.equal(owner.rentalVerification?.expiresAt, approvalAt + 90 * day);
  assert.equal(dependent.idVerifyStatus, "required", "the dependent waits while the verification archive is being read");
  assert.equal(await bookings.reuseVerificationCandidate.handler(ctx, {bookingId:dependent._id}), null);

  const queuedArchive = (tables.get("verification_archives") ?? []).find(row => row.bookingId === source._id);
  assert(queuedArchive, "the provider approval queued a private copy of the exact source's documents");
  await db.patch(queuedArchive._id, {status:"complete", generation:1, readProofActiveGeneration:1, readProofGeneration:1, readProofDueAt:now + 60_000});
  seedVerificationFiles(put, queuedArchive);
  await db.patch(queuedArchive._id, {readVerifiedAt:undefined});
  const copyCandidate = await archive.reuseReadCandidate.handler(ctx,{bookingId:source._id});
  assert(copyCandidate);
  assert.equal(await archive.recordReadProof.handler(ctx,{
    archiveId:queuedArchive._id, generation:1, proofGeneration:1, snapshot:verificationReadSnapshot(copyCandidate.documents),
  }),true);
  for (let index = 0; index < scheduled.length; index++) {
    const [, ref, args] = scheduled[index];
    if (ref === "verificationArchive.resumeReuses") await archive.resumeReuses.handler(ctx,args);
  }
  const wakeDependent = scheduled.find(([,ref,args]) => ref === "didit.reuseVerification" && args.bookingId === dependent._id);
  assert(wakeDependent,"the archive wakes the other paid rental automatically");
  const previousFetch = global.fetch;
  let reads = 0;
  global.fetch = async (url, options) => {
    assert.match(String(url), /source-didit-session\/decision\//);
    assert.equal(options?.method ?? "GET", "GET");
    reads++;
    return new Response(JSON.stringify({
      session_id: source.diditSessionId, session_kind: "user", vendor_data: `dbc-booking-${source._id}`,
      workflow_id: "fixture-workflow", status: "Approved", contact_details: {email:owner.email},
      decision_trace: {decided_at:new Date(approvalAt).toISOString()},
      id_verifications:[{status:"Approved"}], liveness_checks:[{status:"Approved"}],
      face_matches:[{status:"Approved"}], poa_verifications:[{status:"Approved"}],
    }), {status:200});
  };
  try {
    await didit.reuseVerification.handler({
      runQuery: async (ref,args) => {
        assert.equal(ref,"bookings.reuseVerificationCandidate");
        return bookings.reuseVerificationCandidate.handler(ctx,args);
      },
      runMutation: async (ref,args) => {
        assert.equal(ref,"bookings.applyVerificationReuse");
        return bookings.applyVerificationReuse.handler(ctx,args);
      },
    },wakeDependent[2]);
  } finally { global.fetch = previousFetch; }
  assert.equal(reads,1);
  assert.equal(dependent.idVerificationSource,"reused_didit");
  assert.equal(dependent.idVerifiedAt,approvalAt);
  assert.equal(dependent.verificationExpiresAt,approvalAt + 90 * day);
  assert.equal(dependent.diditSessionId,undefined);
  assert(scheduled.some(([,ref,args])=>ref==="checkout.confirmAfterVerification" && args.bookingId===dependent._id));
  assert.equal((tables.get("admin_notifications") ?? []).filter(row=>row.kind==="identity_match").length,0);

  const realNow = Date.now;
  try {
    Date.now = () => approvalAt + 90 * day - 1;
    assert.equal((await accounts.purgeExpiredRentalVerification.handler(ctx,{})).cleared,0);
    assert.equal(owner.idVerified,true);
    Date.now = () => approvalAt + 90 * day;
    assert.equal((await accounts.purgeExpiredRentalVerification.handler(ctx,{})).cleared,1);
    assert.equal(owner.idVerified,false);
    assert.equal(owner.rentalVerification,undefined);
    assert.equal(dependent.idVerifyStatus,"verified","expiry affects future reuse, not stored historical evidence");
  } finally { Date.now = realNow; }

  const secondOwner = put("accounts", {
    email: "shared-decline@example.invalid", name: owner.name, address: owner.address, emailVerifiedAt: now - 1000,
  });
  const declinedSource = paidRental("declined-source", firstPickup, secondOwner);
  const waitingRental = paidRental("waiting-after-decline", secondPickup, secondOwner);
  const claim = {bookingId:declinedSource._id,claimId:"declined-source-claim"};
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx,claim),{kind:"owner"});
  const declinedSession = "declined-source-session";
  assert.equal(await bookings.setDiditSession.handler(ctx,{...claim,sessionId:declinedSession}),true);
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx,{bookingId:waitingRental._id,claimId:"waiting-claim"}),
    {kind:"waiting",sourceBookingId:declinedSource._id});
  const reviewResult = {
    bookingId:declinedSource._id,sessionId:declinedSession,
    checks:{identity:"approved",selfie:"approved",address:"requires_input"},poaPostcodes:[],
  };
  assert.equal(await bookings.setDiditResult.handler(ctx,{
    ...reviewResult,eventId:"requires-new-address",eventAt:now-5_000,status:"requires_input",providerStatus:"Resubmitted",
  }),true);
  assert.equal(waitingRental.verificationInProgressFrom,declinedSource._id,"a request for documents keeps both rentals on one case");
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx,{bookingId:waitingRental._id,claimId:"waiting-again"}),
    {kind:"waiting",sourceBookingId:declinedSource._id});
  assert.equal(await bookings.setDiditResult.handler(ctx,{
    ...reviewResult,eventId:"final-provider-decline",eventAt:now-1000,status:"rejected",providerStatus:"Declined",
    checks:{...reviewResult.checks,address:"rejected"},
  }),true);
  const release = scheduled.find(([,ref,args])=>ref==="bookings.releaseVerificationDependents" && args.sourceBookingId===declinedSource._id);
  assert(release,"a final decline releases the unverified dependent through the scheduler");
  await bookings.releaseVerificationDependents.handler(ctx,{...release[2],sessionId:"another-session"});
  assert.equal(waitingRental.verificationInProgressFrom,declinedSource._id,"an unrelated session cannot release the dependent");
  await bookings.releaseVerificationDependents.handler(ctx,release[2]);
  assert.equal(waitingRental.verificationInProgressFrom,undefined);
  assert.equal(waitingRental.idVerifyStatus,"required");
  assert.equal(waitingRental.status,"pending_verification");
  assert.equal(waitingRental.checkoutPaidAt,now,"a second paid rental keeps its receipt when the older verification declines");
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx,{bookingId:waitingRental._id,claimId:"new-renter-attempt"}),
    {kind:"owner"},"the renter can now start a separate check for the other paid rental");

  console.log("PASS shared paid Didit: one source, archive-gated reuse, exact 90-day expiry, and independent recovery after a final decline.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
