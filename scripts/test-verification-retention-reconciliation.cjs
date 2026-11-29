const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");
const reviewApi = h.load("convex/verificationRetentionReview.ts");
const archiveApi = h.load("convex/verificationArchive.ts");
const revisionApi = h.load("convex/lib/verificationRetentionRevision.ts");
process.env.ADMIN_TOKEN = "retention-reconciliation-fixture";
const now = Date.now();
const queued = [];
const ctx = {
  db: h.db,
  scheduler: { runAfter: async (_delay, reference, args) => queued.push({ reference: String(reference), args }) },
  storage: { delete: async () => { throw Error("retention review must not delete bytes"); } },
};

async function runNext() {
  const task = queued.shift();
  assert(task, "a paginated continuation is queued");
  assert.equal(task.reference, "verificationRetentionReview.run");
  await reviewApi.run.handler(ctx, task.args);
}

async function drain(limit = 1000) {
  let steps = 0;
  while (queued.length) {
    assert(++steps < limit, "retention scan terminates");
    await runNext();
  }
}

async function paginatedHistoryAndInvalidation() {
  const account = h.put("accounts", { email: "history@example.invalid" });
  const source = h.put("bookings", { accountId: account._id, status: "returned", returnedAt: now - 10 * 86400000, diditSessionId: "history-session" });
  const archive = h.put("verification_archives", { accountId: account._id, bookingId: source._id, sessionId: source.diditSessionId, status: "complete", createdAt: now - 100 * 86400000 });
  for (let index = 0; index < 33; index++) {
    const booking = h.put("bookings", { accountId: account._id, status: "returned", returnedAt: now - (20 + index) * 86400000, verificationReusedFrom: source._id });
    if (index === 0) {
      for (let caseIndex = 0; caseIndex < 101; caseIndex++) h.put("rental_damage_cases", { bookingId: booking._id, accountId: account._id, status: "closed", openedAt: now - 300000, closedAt: now - 200000 });
    }
  }
  const started = await reviewApi.start.handler(ctx, { token: process.env.ADMIN_TOKEN, archiveId: archive._id, accountId: account._id, reason: "Reconcile complete rental history" });
  assert.equal(started.state, "running");
  await runNext(); // source
  await runNext(); // first 25 reused rentals
  const firstGeneration = h.tables.get("verification_archive_retention_reviews")[0].generation;
  const activeBooking = h.put("bookings", { accountId: account._id, status: "active", verificationReusedFrom: source._id });
  await revisionApi.bumpVerificationRetentionRevision(ctx, activeBooking);
  await runNext(); // detects revision change and restarts from the first page
  const reviewRow = h.tables.get("verification_archive_retention_reviews")[0];
  assert.equal(reviewRow.generation, firstGeneration + 1, "new linked rental invalidates and restarts the paginated scan");
  assert.equal((await archiveApi.archiveRetention(ctx, archive)).viewable, false, "incomplete history remains fail-closed");

  while (!(reviewRow.stage === "cases" && reviewRow.casesScanned >= 25)) await runNext();
  h.put("rental_damage_cases", { bookingId: source._id, accountId: account._id, status: "open", openedAt: now - 1000 });
  await revisionApi.bumpVerificationRetentionRevision(ctx, source);
  await runNext(); // detects the open case and restarts
  assert(reviewRow.generation >= firstGeneration + 2, "new linked case invalidates and restarts the scan");
  await drain();
  assert.equal(reviewRow.state, "complete");
  assert.equal(reviewRow.linkedRentals, 35, "the scan includes the source, more than 30 reused rentals, and the active rental");
  assert.equal(reviewRow.casesScanned, 102, "the scan paginates all 101 closed cases and the newly opened case");
  assert.equal(reviewRow.activeRentals, 1);
  assert.equal(reviewRow.openCases, 1);
  const retention = await archiveApi.archiveRetention(ctx, archive);
  assert.equal(retention.status, "active-rental", "active linked rentals continue to hold copies");
  assert.equal(retention.viewable, true);
}

async function exactAccountLinkAndAudit() {
  const owner = h.put("accounts", { email: "owner@example.invalid" });
  const stranger = h.put("accounts", { email: "stranger@example.invalid" });
  const missingBookingId = "bookings-deleted-source";
  const archive = h.put("verification_archives", { accountId: owner._id, bookingId: missingBookingId, sessionId: "source-session", status: "complete", createdAt: now });
  const sameAccount = h.put("bookings", { accountId: owner._id, status: "returned", actualReturnedAt: now - 100 * 86400000, returnedAt: now - 10 * 86400000, diditSessionId: "source-session" });
  const otherAccount = h.put("bookings", { accountId: stranger._id, status: "returned", returnedAt: now - 10 * 86400000, diditSessionId: "source-session" });
  await reviewApi.start.handler(ctx, { token: process.env.ADMIN_TOKEN, archiveId: archive._id, accountId: owner._id, reason: "Resolve missing source rental" });
  await runNext();
  const job = h.tables.get("verification_archive_retention_reviews").find(row => row.archiveId === archive._id);
  assert.equal(job.state, "needs_link");
  const candidatePage = await reviewApi.candidates.handler(ctx, { token: process.env.ADMIN_TOKEN, archiveId: archive._id, cursor: null });
  assert.deepEqual(candidatePage.candidates.map(row => row.bookingId), [sameAccount._id], "candidate search never crosses account ownership");
  const args = { token: process.env.ADMIN_TOKEN, archiveId: archive._id, generation: job.generation, missingBookingId, replacementBookingId: otherAccount._id, reason: "This other account owns the record" };
  await assert.rejects(() => reviewApi.repairLink.handler(ctx, args), /exact existing rental from this account/);
  await reviewApi.repairLink.handler(ctx, { ...args, replacementBookingId: sameAccount._id, reason: "The original Didit session matches exactly" });
  await drain();
  assert.equal(job.state, "complete");
  assert.equal(job.linkedRentals, 1);
  assert(h.tables.get("verification_retention_audits").some(row => row.event === "history_linked" && row.archiveId === archive._id && row.actorHash === "legacy-admin"), "the successful repair has a stable admin audit row");
  const retention = await archiveApi.archiveRetention(ctx, archive);
  assert.equal(retention.status, "expires");
  assert.equal(retention.expiresAt, sameAccount.returnedAt + 90 * 86400000, "the reconciled real closure timestamp controls retention");
}

(async () => {
  await paginatedHistoryAndInvalidation();
  await exactAccountLinkAndAudit();
  const lateAccount=h.put('accounts',{email:'late-approval@example.invalid'});
  const lateBooking=h.put('bookings',{accountId:lateAccount._id,status:'returned',returnedAt:now-100*86400000,diditSessionId:'late-approval',idVerifiedAt:now-86400000});
  const lateArchive=h.put('verification_archives',{accountId:lateAccount._id,bookingId:lateBooking._id,sessionId:lateBooking.diditSessionId,status:'complete',createdAt:now-86400000});
  await reviewApi.start.handler(ctx,{token:process.env.ADMIN_TOKEN,archiveId:lateArchive._id,accountId:lateAccount._id,reason:'Reconcile approval after closure'});
  await drain();
  const lateRetention=await archiveApi.archiveRetention(ctx,lateArchive);
  assert.equal(lateRetention.expiresAt,lateBooking.idVerifiedAt+90*86400000,'reconciled history also preserves the complete verification validity window');
  assert.equal(lateRetention.viewable,true);
  lateBooking.diditSessionId='new-session';
  assert.equal((await archiveApi.archiveRetention(ctx,lateArchive)).viewable,false,'a different session approval cannot extend old archived copies');
  const account=h.put('accounts',{email:'missing-closure@example.invalid'});
  const booking=h.put('bookings',{accountId:account._id,status:'returned',actualReturnedAt:now-200*86400000,diditSessionId:'missing-closure-session'});
  const archive=h.put('verification_archives',{accountId:account._id,bookingId:booking._id,sessionId:booking.diditSessionId,status:'complete',createdAt:now-200*86400000});
  const directMissing=await archiveApi.archiveRetention(ctx,archive);
  assert.equal(directMissing.viewable,true);
  assert.equal(directMissing.reviewWindowEligible,false);
  for(let index=0;index<31;index++) h.put('bookings',{accountId:account._id,status:'returned',returnedAt:now-100*86400000,verificationReusedFrom:booking._id});
  assert.equal((await archiveApi.archiveRetention(ctx,archive)).viewable,false,'Unscanned large histories stay protected');
  await reviewApi.start.handler(ctx,{token:process.env.ADMIN_TOKEN,archiveId:archive._id,accountId:account._id,reason:'Investigate missing rental closure'});
  await drain();
  const missingJob=h.tables.get('verification_archive_retention_reviews').find(row=>row.archiveId===archive._id);
  assert.equal(missingJob.state,'complete','A complete history scan records missing closure without inferring a date');
  const missingRetention=await archiveApi.archiveRetention(ctx,archive);
  assert.equal(missingRetention.reviewWindowEligible,false);
  assert.equal(missingRetention.expiresAt,null,'Missing closure cannot trigger timed deletion');
  assert.equal(missingRetention.viewable,true,'A complete scan retains administrator access just like direct evaluation');
  booking.returnedAt=now-10*86400000;
  await revisionApi.bumpVerificationRetentionRevision(ctx,booking);
  assert.equal((await archiveApi.archiveRetention(ctx,archive)).viewable,false,'History changes invalidate the complete scan');
  await reviewApi.start.handler(ctx,{token:process.env.ADMIN_TOKEN,archiveId:archive._id,accountId:account._id,reason:'Reconcile corrected closure date'});
  await drain();
  assert.equal((await archiveApi.archiveRetention(ctx,archive)).expiresAt,booking.returnedAt+90*86400000,'Only the corrected closure date starts the retention clock');
  const completedJob=h.tables.get('verification_archive_retention_reviews').find(row=>row.archiveId===archive._id);
  delete completedJob.missingRentalClosure;
  assert.equal((await archiveApi.archiveRetention(ctx,archive)).viewable,false,'Legacy complete scans cannot establish safe retention');
  const oldGeneration=completedJob.generation;
  await reviewApi.start.handler(ctx,{token:process.env.ADMIN_TOKEN,archiveId:archive._id,accountId:account._id,reason:'Upgrade legacy retention scan'});
  assert.equal(completedJob.generation,oldGeneration+1);
  await runNext();
  delete completedJob.missingRentalClosure;
  const partialGeneration=completedJob.generation;
  await runNext();
  assert.equal(completedJob.generation,partialGeneration+1,'A partially scanned legacy job restarts rather than omitting earlier rentals');
  await drain();
  assert.equal(completedJob.state,'complete');
  assert.equal((await archiveApi.archiveRetention(ctx,archive)).expiresAt,booking.returnedAt+90*86400000);
  for(const fixture of [{status:'returned',returnedAt:now+86400000},{status:'returned',returnedAt:0},{status:'cancelled'},{status:'cancelled',cancelledAt:now+86400000},{status:'returned',returnedAt:now-120*86400000,_creationTime:now-86400000},{status:'cancelled',cancelledAt:now-120*86400000,_creationTime:now-86400000}]) {
    const owner=h.put('accounts',{email:'invalid-closure@example.invalid'});
    const rental=h.put('bookings',{accountId:owner._id,...fixture});
    const copy=h.put('verification_archives',{accountId:owner._id,bookingId:rental._id,status:'complete'});
    const direct=await archiveApi.archiveRetention(ctx,copy);
    assert.equal(direct.reviewWindowEligible,false,'Invalid rental closure cannot start a fallback deletion clock');
    assert.equal(direct.viewable,true);
    await reviewApi.start.handler(ctx,{token:process.env.ADMIN_TOKEN,archiveId:copy._id,accountId:owner._id,reason:'Check invalid closure history'});
    await drain();
    const reconciled=await archiveApi.archiveRetention(ctx,copy);
    assert.equal(reconciled.reviewWindowEligible,false);
    assert.equal(reconciled.expiresAt,null);
    assert.equal(reconciled.viewable,true);
  }
  const caseOwner=h.put('accounts',{email:'case-closure@example.invalid'});
  const caseRental=h.put('bookings',{accountId:caseOwner._id,status:'returned',returnedAt:now-200*86400000});
  const caseArchive=h.put('verification_archives',{accountId:caseOwner._id,bookingId:caseRental._id,status:'complete',retentionReviewStartedAt:now-200*86400000});
  h.put('rental_damage_cases',{accountId:caseOwner._id,bookingId:caseRental._id,status:'closed',openedAt:now-1000,closedAt:now-2000});
  const directCase=await archiveApi.archiveRetention(ctx,caseArchive);
  assert.equal(directCase.expiresAt,null,'Invalid case chronology cannot start a fallback deletion clock');
  assert.equal(directCase.viewable,true);
  await reviewApi.start.handler(ctx,{token:process.env.ADMIN_TOKEN,archiveId:caseArchive._id,accountId:caseOwner._id,reason:'Check case closure history'});
  await drain();
  const reconciledCase=await archiveApi.archiveRetention(ctx,caseArchive);
  assert.equal(reconciledCase.expiresAt,null);
  assert.equal(reconciledCase.reviewWindowEligible,false);
  assert.equal(reconciledCase.viewable,true);
  console.log("PASS admin-only full-history retention reconciliation: >30 rentals, >100 cases, mid-scan invalidation for new active rental/open case, fail-closed progress, exact same-account repair, audit, and real closure date.");
})().catch(error => { console.error(error); process.exitCode = 1; });
