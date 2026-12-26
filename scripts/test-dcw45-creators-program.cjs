// DCW-45 Creators Program & affiliate codes — exercises the real handlers via the rental test harness.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const h = require("./lib/rentalTestHarness.cjs");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

h.setMock("./adminAuth", { assertAdmin: async () => {}, checkAdminToken: (t) => t === "admin" });

const creators = h.load("convex/creators.ts");
const checks = h.load("convex/creatorChecks.ts");
const mail = h.load("convex/creatorMail.ts");
const promo = h.load("convex/promo.ts");
const affiliate = h.load("convex/lib/creatorAffiliate.ts");
const store = h.load("convex/lib/creatorStore.ts");
const program = h.load("shared/creatorProgram.ts");
const cli = require("./check-creator-posts-persistence.cjs");

const IG = "https://www.instagram.com/dbcinemarentalslondon/";
const scheduled = [];
const ctx = {
  db: h.db,
  scheduler: { runAfter: async (_delay, ref, args) => { scheduled.push({ ref, args }); } },
  storage: { generateUploadUrl: async () => "https://upload.example.invalid", getUrl: async (id) => "https://files.example.invalid/" + id },
};

function account(email, token, extra = {}) {
  const row = h.put("accounts", { email, name: "Test Creator", ...extra });
  h.put("sessions", { token, accountId: row._id, expiresAt: Date.now() + 3600_000 });
  return row;
}

const rows = (table) => h.tables.get(table) ?? [];

(async () => {
  // Schema + wiring
  const schema = read("convex/schema.ts");
  for (const table of ["creator_applications", "creator_profiles", "creator_posts", "creator_months", "creator_mail"])
    assert.match(schema, new RegExp("\\b" + table + ": defineTable"), table + " missing from schema");
  assert.match(read("convex/crons.ts"), /internal\.creatorChecks\.checkPersistence/);
  assert.match(read("convex/crons.ts"), /internal\.creatorMail\.processDue/);
  assert.match(JSON.parse(read("package.json")).scripts.test, /test-dcw45-creators-program\.cjs/);
  assert.match(read("src/app/join/page.tsx"), /href="\/creators"/, "/creators must be linked from Join the Collective");
  for (const page of ["src/app/creators/page.tsx", "src/app/creators/terms/page.tsx", "src/app/creators/hub/page.tsx"])
    assert.ok(fs.existsSync(path.join(root, page)), page + " missing");
  assert.match(read("src/app/sitemap.ts"), /"\/creators"/);
  assert.match(read("convex/lib/rentalPrice.ts"), /kind:"creator"/, "rentalPrice must include the creator benefit candidate");
  assert.match(read("src/components/cart/CartProvider.tsx"), /CREATOR-\[A-Z0-9-\]\{1,40\}/);

  // Emails carry the Instagram link
  for (const kind of ["application_received", "approved", "post_verified", "post_rejected", "milestone", "takedown", "monthly_reset", "other"]) {
    const content = mail.buildCreatorMail(kind, {});
    assert.ok(content.html.includes(IG), kind + " html missing Instagram link");
    assert.ok(content.text.includes(IG), kind + " text missing Instagram link");
  }

  // Application requires T&C acceptance and stores the version
  const creator = account("creator@example.invalid", "creator-token");
  await assert.rejects(
    creators.apply.handler(ctx, { token: "creator-token", instagram: "@lens.london", pitch: "I make short documentary films in London.", studentTrack: false, termsAccepted: false, termsVersion: program.CREATOR_TERMS_VERSION }),
    /accept the Creator Program Terms/,
  );
  await assert.rejects(
    creators.apply.handler(ctx, { token: "creator-token", instagram: "@lens.london", pitch: "I make short documentary films in London.", studentTrack: false, termsAccepted: true, termsVersion: "old" }),
    /Terms have been updated/,
  );
  const applied = await creators.apply.handler(ctx, { token: "creator-token", instagram: "https://instagram.com/Lens.London/", pitch: "I make short documentary films in London.", studentTrack: true, studentIdStorageId: undefined, termsAccepted: true, termsVersion: program.CREATOR_TERMS_VERSION });
  assert.equal(applied.status, "pending");
  const application = rows("creator_applications").find((a) => a._id === applied.applicationId);
  assert.equal(application.creatorTermsVersion, program.CREATOR_TERMS_VERSION);
  assert.ok(application.creatorTermsAcceptedAt > 0);
  assert.equal(application.instagramHandle, "lens.london");
  assert.ok(rows("creator_mail").some((m) => m.kind === "application_received" && m.accountId === creator._id));

  // Student ID decisions
  const now = Date.UTC(2026, 5, 15);
  assert.equal(program.decideStudentVerdict({ isStudentId: true, studentName: "Test Creator", institution: "LFS", expiryDate: "2027-09-01", confidence: 0.95, accountName: "Test Creator", now }).status, "verified");
  assert.equal(program.decideStudentVerdict({ isStudentId: false, confidence: 0.95, accountName: "Test Creator", now }).status, "rejected");
  assert.equal(program.decideStudentVerdict({ isStudentId: true, studentName: "Someone Else", confidence: 0.4, accountName: "Test Creator", now }).status, "needs_admin_review");
  assert.equal(program.decideStudentVerdict({ isStudentId: true, studentName: "Test Creator", expiryDate: "2020-01-01", confidence: 0.95, accountName: "Test Creator", now }).status, "rejected");

  // Admin approval grants profile + affiliate code capped at 10
  const listed = await creators.adminList.handler(ctx, { token: "admin" });
  assert.equal(listed.items.length, 1);
  await assert.rejects(creators.adminList.handler(ctx, { token: "nope" }), /unauthorized/);
  const approved = await creators.adminReview.handler(ctx, { token: "admin", id: application._id, action: "approve" });
  assert.equal(approved.status, "approved");
  const code = approved.affiliateCode;
  assert.match(code, /^creator-lens-london$/);
  const promoRow = rows("promo_codes").find((p) => p.code === code);
  assert.equal(promoRow.maxUses, 10);
  assert.equal(promoRow.usedCount, 0);
  assert.equal(promoRow.source, "creator_affiliate");
  assert.equal(promoRow.value, 10);
  const profile = rows("creator_profiles").find((p) => p.accountId === creator._id);
  assert.equal(profile.status, "approved");
  const mine = await creators.myCreator.handler(ctx, { token: "creator-token" });
  assert.equal(mine.badge, "Creator");
  assert.equal(mine.affiliate.maxUses, 10);
  assert.equal(mine.verifiedCountThisMonth, 0);

  // Proof validation
  await assert.rejects(creators.submitProof.handler(ctx, { token: "creator-token", method: "url" }), /Add the link/);
  await assert.rejects(creators.submitProof.handler(ctx, { token: "creator-token", method: "screenshot" }), /Upload a screenshot/);
  await assert.rejects(creators.submitProof.handler(ctx, { token: "creator-token", method: "combined", url: "https://www.instagram.com/p/abc/" }), /Upload a screenshot/);
  await assert.rejects(creators.submitProof.handler(ctx, { token: "creator-token", method: "url", url: "https://example.com/post" }), /Instagram, TikTok or YouTube/);
  const p1 = await creators.submitProof.handler(ctx, { token: "creator-token", method: "url", url: "https://www.instagram.com/p/AAA111/" });
  assert.equal(p1.status, "pending");
  await assert.rejects(creators.submitProof.handler(ctx, { token: "creator-token", method: "url", url: "https://instagram.com/p/AAA111/?igsh=x" }), /already been submitted/);
  const p2 = await creators.submitProof.handler(ctx, { token: "creator-token", method: "screenshot", screenshotStorageId: "storage-shot-1" });
  const p3 = await creators.submitProof.handler(ctx, { token: "creator-token", method: "combined", url: "https://www.tiktok.com/@lens.london/video/123", screenshotStorageId: "storage-shot-2" });
  assert.ok(scheduled.some((s) => s.args && s.args.postId === p1.postId), "proof submission schedules AI verification");
  const stranger = account("stranger@example.invalid", "stranger-token");
  await assert.rejects(creators.submitProof.handler(ctx, { token: "stranger-token", method: "url", url: "https://www.instagram.com/p/ZZZ/" }), /Only approved creators/);

  // Post verdict decisions
  assert.equal(program.decidePostVerdict({ creatorHandle: "lens.london", caption: "Shot on the FX3 from @dbcinemarentals #ad", urlFetchable: true }).status, "approved");
  assert.equal(program.decidePostVerdict({ creatorHandle: "lens.london", caption: "Nice day out", urlFetchable: true }).status, "rejected");
  assert.equal(program.decidePostVerdict({ creatorHandle: "lens.london", caption: "@dbcinemarentals", duplicate: true }).status, "rejected");
  assert.equal(program.decidePostVerdict({ creatorHandle: "lens.london", authorHandle: "other.person", caption: "@dbcinemarentals" }).status, "rejected");
  assert.equal(program.decidePostVerdict({ creatorHandle: "lens.london", url: "https://www.instagram.com/p/x/", urlFetchable: false, hasScreenshot: false }).status, "pending_admin");

  // Approve 5 posts this month
  const postIds = [p1.postId, p2.postId, p3.postId];
  for (let i = 4; i <= 5; i++) {
    const p = await creators.submitProof.handler(ctx, { token: "creator-token", method: "url", url: "https://www.youtube.com/shorts/vid" + i });
    postIds.push(p.postId);
  }
  for (const postId of postIds)
    await creators.recordPostVerdict.handler(ctx, { postId, status: "approved", reason: "Verified" });
  const month = program.londonMonthKey(Date.now());
  const afterFive = await creators.myCreator.handler(ctx, { token: "creator-token" });
  assert.equal(afterFive.verifiedCountThisMonth, 5);
  assert.equal(afterFive.benefit.activePercent, 0, "discount is not active in the qualifying month");
  const approvedPost = await ctx.db.get(postIds[0]);
  assert.equal(approvedPost.check24hStatus, "scheduled");
  assert.equal(approvedPost.check72hStatus, "scheduled");
  assert.equal(approvedPost.check24hAt - approvedPost.approvedAt, 24 * 3600_000);
  assert.equal(approvedPost.check72hAt - approvedPost.approvedAt, 72 * 3600_000);

  // Next-month activation: 20% normally, 30% for verified students
  const nextMonthTs = (m) => { const [y, mo] = m.split("-").map(Number); return Date.UTC(mo === 12 ? y + 1 : y, mo === 12 ? 0 : mo, 15, 12); };
  const months = rows("creator_months").filter((r) => r.accountId === creator._id);
  assert.ok(months.some((r) => r.month === month && r.qualifiedAt), "5/5 qualifies the month");
  const inMonth = program.creatorBenefitState({ profile, months, now: Date.now(), verifiedCountThisMonth: 5 });
  assert.equal(inMonth.activePercent, 0);
  const next = program.creatorBenefitState({ profile, months, now: nextMonthTs(month) });
  assert.equal(next.activePercent, 20);
  const studentNext = program.creatorBenefitState({ profile: { ...profile, studentVerified: true }, months, now: nextMonthTs(month) });
  assert.equal(studentNext.activePercent, 30);
  const benefitNow = await store.creatorBenefitFor(ctx, creator._id);
  assert.equal(benefitNow.percent, 0);

  // Persistence classification (shared + CLI agree)
  const cases = [
    [{ httpStatus: 404 }, "taken_down"],
    [{ httpStatus: 410 }, "taken_down"],
    [{ httpStatus: 200, body: "Sorry, this page isn't available." }, "taken_down"],
    [{ httpStatus: 500 }, "unknown"],
    [{ httpStatus: 200, finalUrl: "https://www.instagram.com/accounts/login/?next=/p/x" }, "unknown"],
    [{ httpStatus: 200, body: "<html>great post @dbcinemarentals</html>" }, "live"],
    [{}, "unknown"],
  ];
  for (const [input, expected] of cases) {
    assert.equal(program.classifyPostAvailability(input), expected, JSON.stringify(input));
    assert.equal(cli.classifyPostAvailability(input), expected, "cli " + JSON.stringify(input));
  }
  const auditFile = path.join(require("node:os").tmpdir(), "dcw45-persistence-" + process.pid + ".json");
  fs.writeFileSync(auditFile, JSON.stringify([{ url: "a", httpStatus: 404 }, { url: "b", httpStatus: 500 }, ""]));
  const audit = JSON.parse(execFileSync(process.execPath, [path.join(__dirname, "check-creator-posts-persistence.cjs"), "--file", auditFile], { encoding: "utf8" }));
  fs.unlinkSync(auditFile);
  assert.deepEqual(audit.map((r) => r.status), ["taken_down", "unknown", "unknown"]);

  // Unknown persistence stays retriable
  await checks.recordPersistence.handler(ctx, { postId: postIds[1], stage: "24h", status: "unknown", detail: "HTTP 500" });
  let due = await checks.postsDueForCheck.handler(ctx, { now: Date.now() + 25 * 3600_000 });
  assert.ok(due.some((d) => d._id === postIds[1] && d.stage === "24h"), "unknown 24h check is retried");

  // Takedown revokes the benefit month unlocked by the post, not the following month
  const revoked = await store.revokePostForTakedown(ctx, postIds[0], "persistence_24h", "gone");
  assert.equal(revoked.benefitMonth, program.nextMonthKey(month));
  assert.equal((await ctx.db.get(postIds[0])).status, "taken_down");
  const monthsAfter = rows("creator_months").filter((r) => r.accountId === creator._id);
  const revokedState = program.creatorBenefitState({ profile, months: monthsAfter, now: nextMonthTs(month) });
  assert.equal(revokedState.activePercent, 0, "takedown removes the benefit for that month");
  const followingMonth = program.nextMonthKey(program.nextMonthKey(month));
  const followingRow = monthsAfter.find((r) => r.month === followingMonth);
  assert.ok(!followingRow || !followingRow.revokedAt, "following month is not revoked");

  // Affiliate code: self-use, 10 uses first-come-first-served, 11th rejected, release restores
  const selfUse = await promo.validate.handler(ctx, { code: code.toUpperCase(), eligibleSubtotal: 100, token: "creator-token" });
  assert.equal(selfUse.valid, false);
  assert.equal(selfUse.reason, program.CREATOR_SELF_USE_MESSAGE);
  const ok = await promo.validate.handler(ctx, { code, eligibleSubtotal: 100, email: "buyer@example.invalid" });
  assert.equal(ok.valid, true);
  assert.equal(ok.discount, 10);

  const bookings = [];
  for (let i = 1; i <= 10; i++) {
    const booking = h.put("bookings", { promoCode: code, guestEmail: "buyer" + i + "@example.invalid" });
    bookings.push(booking);
    const r = await affiliate.reserveCreatorAffiliate(ctx, { code: code.toUpperCase(), email: booking.guestEmail, bookingId: booking._id });
    assert.equal(r.reserved, true);
    assert.equal(promoRow.usedCount, i);
  }
  assert.equal(promoRow.active, false);
  assert.equal(promoRow.status, "exhausted");
  assert.ok(promoRow.endedAt > 0);
  const exhausted = await promo.validate.handler(ctx, { code, eligibleSubtotal: 100, email: "buyer11@example.invalid" });
  assert.equal(exhausted.valid, false);
  assert.equal(exhausted.reason, program.CREATOR_AFFILIATE_LIMIT_MESSAGE);
  const eleventh = h.put("bookings", { promoCode: code, guestEmail: "buyer11@example.invalid" });
  await assert.rejects(affiliate.reserveCreatorAffiliate(ctx, { code, email: eleventh.guestEmail, bookingId: eleventh._id }), (e) => JSON.stringify(e.data ?? e.message).includes("10-use limit"));

  await affiliate.markCreatorAffiliatePaid(ctx, bookings[0]);
  assert.equal(rows("promo_redemptions").find((r) => r.bookingId === bookings[0]._id).state, "paid");
  await affiliate.releaseCreatorAffiliate(ctx, bookings[0]);
  assert.equal(promoRow.usedCount, 10, "a paid reservation is not released");
  await affiliate.releaseCreatorAffiliate(ctx, bookings[1]);
  assert.equal(promoRow.usedCount, 9, "cancelling an unpaid booking restores a use");
  assert.equal(promoRow.active, true);
  assert.equal(promoRow.status, "active");
  assert.equal(rows("promo_redemptions").filter((r) => r.code === code).length, 10, "every use is tracked");

  const adminCodes = await promo.adminList.handler(ctx, { token: "admin" });
  const creatorCode = adminCodes.items.find((i) => i.code === code);
  assert.equal(creatorCode.source, "creator_affiliate");
  assert.equal(creatorCode.creatorHandle, "lens.london");
  assert.equal(creatorCode.creatorEmail, "creator@example.invalid");
  assert.equal(creatorCode.maxUses, 10);
  assert.equal(creatorCode.redemptions.length, 10);
  assert.ok(creatorCode.redemptions.some((r) => r.state === "released"));

  console.log("PASS DCW-45 creators program: application terms, student ID verdicts, approval + affiliate code, proof validation, next-month 20/30% activation, 24h/72h persistence, takedown revocation, 10-use affiliate cap and admin codes.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
