/** DCW-42: v39 terms, saved-card attempts, payer link, evidence pack, extension, single basket nudge. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');

(async () => {
  // v38 historical snapshot stays byte-identical to the preserved source.
  const v38 = fs.readFileSync('shared/legal-history/2026-12-v38.ts');
  assert.equal(crypto.createHash('sha256').update(v38).digest('hex'), 'f1f8fc0c9536d9d182b7902cdee8a787c0b361aa20196d1d1ac68a9257056e97', 'v38 is immutable');

  const legal = load('src/lib/legal.ts');
  assert.equal(legal.IMMEDIATE_CLAIM_LEGAL_VERSION, '2026-12-v39');
  const docs = load('shared/legalDocuments.ts').LEGAL_ARCHIVE;
  const v39 = docs['2026-12-v39'];
  assert(docs['2026-12-v38'], 'v38 stays archived');
  const text = kind => v39[kind].sections.map(s => s.h + ' ' + s.p).join('\n');
  const terms = text('terms');
  for (const re of [
    /up to three off-session saved-card attempts up to that allowance, with no required spacing/,
    /do not replace or cap your full liability/,
    /professional assessment is sufficient/,
    /refunds any excess collected, together with any other reasonable refund claim you raise within 7 days \(one week\) after the saved-card charge/,
  ]) assert.match(text('deposit-agreement'), re, 'clause 1: ' + re);
  assert.match(terms, /jointly and severally liable/, 'clause 2');
  assert.match(terms, /own acceptance link/, 'clause 2 link');
  assert.match(terms, /pre-rental condition evidence video recorded up to 24 hours before pickup/, 'clause 4 pre');
  assert.match(terms, /post-rental condition evidence video recorded up to 7 days \(one week\) after return/, 'clause 4 post');
  assert.match(terms, /do not revoke that authority/, 'clause 5');
  assert.match(terms, /IP address, device and browser information/, 'clause 6');
  assert.match(terms, /refer or assign the unpaid balance to a debt collection agency/, 'clause 8');
  assert.match(terms, /Raw Didit biometric data is never shared/, 'clause 8 biometrics');
  assert.match(terms, /Late Payment of Commercial Debts/, 'clause 8 B2B');
  assert.match(terms, /procedure and enforcement costs where the law allows/, 'clause 8 procedure costs');
  assert.match(terms, /deemed served/, 'clause 9');
  assert.match(terms, /served by email/, 'clause 9 court service');
  assert.match(terms, /VAT is payable/, 'clause 10');
  assert.match(terms, /pounds sterling/, 'clause 10 GBP');
  assert.match(text('deposit-agreement') + terms, /15% of the net reasonable repair or replacement amount[\s\S]*actual evidenced extra handling costs/, 'clause 11');
  assert.match(terms, /booked daily rate of that damaged or out-of-action item only/, 'clause 12 daily rate');
  assert.match(terms, /capped at 14 days per item/, 'clause 12 cap');
  assert.match(terms, /Consumer Rights Act 2015 and, on request, will provide reasonable proof that the item was unavailable/, 'clause 12 mitigation and proof');
  assert.match(terms, /not returned within 24 hours after the scheduled return time and no extension has been approved/, 'clause 13 24h');
  assert.match(terms, /capped at 14 days \(two weeks\) of late fees if the equipment is reported lost or stolen, plus the full reasonable replacement value/, 'clause 13 amounts');
  assert(v39['loss-theft-authorisation'], 'separate Loss & Theft authorisation document exists');
  assert.match(v39['loss-theft-authorisation'].sections[0].p, /separate from the standard saved-card damage and late-fee allowance/);
  assert.doesNotMatch(JSON.stringify(v39), /dbcinemarentals@gmail\.com/i, 'retired email not used');
  for (const kind of ['terms', 'rental-terms', 'rental-agreement', 'deposit-agreement', 'insurance']) {
    assert(v39[kind].sections.some(s => s.h === 'Loss of hire'), kind + ' carries the v39 clauses');
  }
  assert.equal(load('shared/privacyNoticeVersion.ts').CURRENT_PRIVACY_NOTICE_VERSION, '2026-12-26');
  assert.match(JSON.stringify(load('shared/currentPrivacyNotice.ts').CURRENT_PRIVACY_NOTICE), /tracing agent or solicitor/);

  // Saved-card attempts: v39 allows 3, older versions keep 1.
  const attempts = load('shared/savedCardAttempts.ts');
  const agreement = load('shared/rentalAgreement.ts');
  const v39Booking = { agreementDocs: [{ kind: 'rental-agreement', version: '2026-12-v39' }] };
  const v38Booking = { agreementDocs: [{ kind: 'rental-agreement', version: '2026-12-v38' }] };
  assert.equal(attempts.savedCardAttemptLimit(v39Booking), 3);
  assert.equal(attempts.savedCardAttemptLimit(v38Booking), 1);
  assert.equal(attempts.canRetryFailedSavedCardAttempt(v39Booking, { state: 'failed', collectionAttempts: 1 }), true);
  assert.equal(attempts.canRetryFailedSavedCardAttempt(v39Booking, { state: 'failed', collectionAttempts: 2 }), true);
  assert.equal(attempts.canRetryFailedSavedCardAttempt(v39Booking, { state: 'failed', collectionAttempts: 3 }), false);
  assert.equal(attempts.canRetryFailedSavedCardAttempt(v38Booking, { state: 'failed', collectionAttempts: 1 }), false);
  assert.equal(attempts.canRetryFailedSavedCardAttempt(v39Booking, { state: 'failed', attemptedAt: 1 }), true, 'legacy row counts as one attempt');
  assert.equal(attempts.canRetryFailedSavedCardAttempt(v39Booking, { state: 'paid', collectionAttempts: 1 }), false);
  assert.equal(attempts.savedCardAttemptIdempotencyKey('c1', 1), 'dbc-security-charge-c1');
  assert.notEqual(attempts.savedCardAttemptIdempotencyKey('c1', 2), attempts.savedCardAttemptIdempotencyKey('c1', 3));
  void agreement;

  // Payer link helpers.
  const payer = load('shared/payerLink.ts');
  assert.equal(payer.PAYER_LINK_LEGAL_VERSION, '2026-12-v39');
  assert.equal(payer.isPayerTokenFormat('a'.repeat(64)), true);
  assert.equal(payer.isPayerTokenFormat('xyz'), false);
  assert.equal(payer.payerAcceptanceComplete({ acceptedTerms: true, savedCardAuthorisation: true, lossTheftSavedCardConsent: true }), true);
  assert.equal(payer.payerAcceptanceComplete({ acceptedTerms: true, savedCardAuthorisation: true, lossTheftSavedCardConsent: false }), false);
  const now = Date.now();
  assert.equal(payer.payerLinkState({ expiresAt: now + 1000 }, now), 'valid');
  assert.equal(payer.payerLinkState({ expiresAt: now - 1 }, now), 'expired');
  assert.equal(payer.payerLinkState({ expiresAt: now + 1000, revokedAt: now }, now), 'revoked');
  assert.equal(payer.payerLinkState({ expiresAt: now + 1000, paidAt: now }, now), 'paid');
  assert.throws(() => payer.normalisePayerIdentity('Al', 'a@b.c'));

  process.env.ADMIN_TOKEN = 'dcw42-admin-fixture';
  const links = load('convex/payerLinks.ts');
  const account = put('accounts', { email: 'payer-renter@example.invalid' });
  put('sessions', { token: 'payer-renter-session', accountId: account._id, expiresAt: now + 86400000 });
  const booking = put('bookings', { accountId: account._id, status: 'pending_payment', total: 120, currency: 'GBP', lineItems: [], stripeCheckoutSessionId: 'cs_test_dcw42', agreementName: 'Payer Renter' });
  const ctx = { db };
  const created = await links.create.handler(ctx, { token: 'payer-renter-session', bookingId: booking._id });
  assert.match(created.path, /^\/pay\/[a-f0-9]{64}$/);
  const stored = await db.query('payer_links').withIndex('by_booking', q => q.eq('bookingId', booking._id)).collect();
  assert.equal(stored.length, 1);
  assert.notEqual(stored[0].tokenHash, created.token, 'only the token hash is stored');
  let view = await links.view.handler(ctx, { payerToken: created.token });
  assert.equal(view.state, 'valid');
  assert.equal(view.summary.total, 120);
  await assert.rejects(links._accept.handler(ctx, { payerToken: created.token, payerName: 'Client Payer', payerEmail: 'client@example.invalid', acceptedTerms: true, savedCardAuthorisation: true, lossTheftSavedCardConsent: false }), /both Saved-Card/);
  const accepted = await links._accept.handler(ctx, { payerToken: created.token, payerName: ' Client  Payer ', payerEmail: 'Client@Example.invalid', acceptedTerms: true, savedCardAuthorisation: true, lossTheftSavedCardConsent: true, ip: '203.0.113.9', userAgent: 'UA' });
  assert.equal(accepted.sessionId, 'cs_test_dcw42', 'payer is handed the booking Stripe Checkout session');
  const afterAccept = await db.get(booking._id);
  assert.equal(afterAccept.payerAcceptances.length, 1);
  assert.equal(afterAccept.payerAcceptances[0].payerEmail, 'client@example.invalid');
  assert.equal(afterAccept.payerAcceptances[0].agreementVersion, '2026-12-v39');
  assert.equal(afterAccept.payerAcceptances[0].ip, '203.0.113.9');
  const replaced = await links.createByAdmin.handler(ctx, { token: 'dcw42-admin-fixture', bookingId: booking._id });
  assert.equal((await links.view.handler(ctx, { payerToken: created.token })).state, 'revoked', 'a new link revokes the previous one');
  assert.equal((await links.view.handler(ctx, { payerToken: replaced.token })).state, 'valid');
  await assert.rejects(links.createByAdmin.handler(ctx, { token: 'wrong', bookingId: booking._id }), /unauthorized/);
  await db.patch(booking._id, { status: 'confirmed' });
  assert.equal((await links.view.handler(ctx, { payerToken: replaced.token })).state, 'paid');
  await assert.rejects(links.create.handler(ctx, { token: 'payer-renter-session', bookingId: booking._id }), /awaiting payment/);

  // Evidence pack: generated on case open, excludes raw biometrics, admin-only reads.
  const packs = load('convex/caseEvidencePacks.ts');
  const caseId = put('rental_damage_cases', { bookingId: booking._id, accountId: account._id, itemKey: 'k', title: 'Camera', status: 'open', openedAt: now, requestId: 'r1' });
  const packId = await packs.generateCaseEvidencePack({ db }, booking._id, caseId._id);
  const pack = await db.get(packId);
  assert.equal(pack.accountId, account._id, 'pack is attached to the customer profile');
  assert.match(pack.markdown, /Case Evidence Pack/);
  assert.equal(JSON.parse(pack.json).identityVerification.rawBiometricsIncluded, false);
  assert.match(pack.json, /client@example\.invalid/, 'payer acceptance audit is included');
  const again = await packs.generateCaseEvidencePack({ db }, booking._id, caseId._id);
  assert.equal(again, packId, 'regeneration updates the same pack');
  assert.equal((await db.get(packId)).revision, 2);
  await assert.rejects(packs.forCase.handler({ db }, { token: "wrong", caseId: caseId._id }), /Admin access/);
  assert.equal((await packs.forCase.handler({ db }, { token: "dcw42-admin-fixture", caseId: caseId._id })).revision, 2);
  assert.match(fs.readFileSync('convex/returnInspections.ts', 'utf8'), /await generateCaseEvidencePack\(ctx, booking\._id, id\);/, 'case open generates the pack');

  // Single abandoned-basket nudge decision.
  const nudge = load('shared/abandonedBasketNudge.ts');
  const base = { updatedAt: now - 25 * 3600000, emailFollowupConsentAt: now - 26 * 3600000, email: 'basket@example.invalid', lineCount: 1, state: 'waiting' };
  assert.deepEqual(nudge.abandonedBasketNudgeDecision(base, now), { send: true });
  assert.equal(nudge.abandonedBasketNudgeDecision({ ...base, nudgeSentAt: now }, now).reason, 'already_sent');
  assert.equal(nudge.abandonedBasketNudgeDecision({ ...base, deliveredAt: now }, now).reason, 'already_sent');
  assert.equal(nudge.abandonedBasketNudgeDecision({ ...base, followupStage: 'complete' }, now).reason, 'already_sent');
  assert.equal(nudge.abandonedBasketNudgeDecision({ ...base, emailFollowupConsentAt: undefined }, now).reason, 'opted_out');
  assert.equal(nudge.abandonedBasketNudgeDecision({ ...base, completed: true }, now).reason, 'completed');
  assert.equal(nudge.abandonedBasketNudgeDecision({ ...base, state: 'stopped' }, now).reason, 'stopped');
  assert.equal(nudge.abandonedBasketNudgeDecision({ ...base, updatedAt: now - 3600000 }, now).reason, 'too_recent');
  assert.equal(nudge.abandonedBasketRestoreLink('https://dbcinemarentals.com/', 'abc'), 'https://dbcinemarentals.com/plan?recovery=abc');

  // 1-tap extend rental is wired into the renter booking view and reuses live availability + Stripe extension flow.
  const tile = fs.readFileSync('src/components/account/BookingTile.tsx', 'utf8');
  assert.match(tile, /data-testid="extend-rental"/);
  assert.match(tile, /<RentalExtensionPanel token=\{token\} bookingId=\{booking\._id\} compact \/>/);
  assert.match(tile, /<PayerLinkButton token=\{token\} bookingId=\{booking\._id\} \/>/);
  const panel = fs.readFileSync('src/components/rentals/RentalExtensionPanel.tsx', 'utf8');
  assert.match(panel, /extend-rental-plus-/);
  assert.match(panel, /extension-live-quote/);
  assert.match(fs.readFileSync('src/app/checkout/page.tsx', 'utf8'), /loss-theft-authorisation-checkbox/);
  assert.match(fs.readFileSync('src/app/pay/[token]/page.tsx', 'utf8'), /acceptance-audit/);
  // Mediation: case-opened email, fee/downtime maths, settlement, and handler behaviour.
  const mediation = load('shared/mediationCase.ts');
  const openedEmail = mediation.buildCaseOpenedEmail({ bookingRef: 'DBC-1042', items: ['Sony FX3'], issueSummary: 'Cracked rear screen', claimAmountPence: 12500, link: 'https://dbcinemarentals.com/account?rental=bk-1042#chat', deadlineAt: now + 48 * 3600000, payLink: 'https://dbcinemarentals.com/pay/mediation/' + 'a'.repeat(64) });
  for (const needle of ['DBC-1042', 'Sony FX3', 'Cracked rear screen', '£125.00', '/account?rental=bk-1042#chat', '48-hour', '15%', 'downtime', 'optional and is not the sole payment method', 'Stripe payment link', 'UK bank transfer', 'Accept & Pay Now', '/pay/mediation/' + 'a'.repeat(64)]) assert.ok(openedEmail.text.includes(needle), 'case-opened email: ' + needle);
  assert.equal(mediation.postMediationFeePence(10000, 5000), 1500);
  assert.equal(mediation.postMediationFeePence(10000, 800), 800);
  assert.equal(mediation.postMediationFeePence(10000, undefined), 0);
  assert.equal(mediation.downtimeChargePence(2500, 3), 7500);
  assert.equal(mediation.downtimeChargePence(2500, 20), 35000, 'downtime capped at 14 days');
  assert.equal(mediation.downtimeChargePence(null, 3), 0);
  const settleInput = { claimPence: 10000, evidencedExtraCostsPence: 5000, dailyRatePence: 2500, downtimeDays: 3 };
  assert.deepEqual(mediation.settlementForOutcome('resolved', settleInput), { feePence: 0, downtimePence: 0, totalPence: 10000 });
  assert.deepEqual(mediation.settlementForOutcome('unresolved', settleInput), { feePence: 1500, downtimePence: 7500, totalPence: 19000 });

  const mediationCases = load('convex/mediationCases.ts');
  const mctx = { db, scheduler: { runAfter: async () => null } };
  const admin = 'dcw42-admin-fixture';
  const mAccount = put('accounts', { email: 'mediation-renter@example.invalid' });
  put('sessions', { token: 'mediation-renter-session', accountId: mAccount._id, expiresAt: now + 86400000 });
  const mBooking = put('bookings', { accountId: mAccount._id, reference: 'DBC-2042', status: 'returned', customerEmail: 'mediation-renter@example.invalid', lineItems: [{ title: "Sony FX3", dailyRate: 25, qty: 1 }] });
  const mkCase = (extra) => put('rental_damage_cases', { bookingId: mBooking._id, accountId: mAccount._id, itemKey: 'legacy:0:0', title: 'Sony FX3', details: 'Cracked rear screen', status: 'open', openedAt: Date.now(), ...extra });

  const openCase = mkCase({});
  await mediationCases.startMediationForCase(mctx, openCase._id);
  const started = await db.get(openCase._id);
  assert.equal(started.mediationEmail.state, 'queued', 'startMediationForCase stores the mediation email payload');
  assert.match(started.mediationEmail.text, /DBC-2042/);
  assert.match(started.mediationEmail.text, /Cracked rear screen/);
  assert.ok(started.mediationEmail.subject && started.mediationEmail.html);
  await mediationCases.setClaimAmount.handler(mctx, { token: admin, bookingId: mBooking._id, caseId: openCase._id, claimAmountPence: 10000, downtimeDays: 3, evidencedExtraCostsPence: 5000 });
  await assert.rejects(mediationCases.setClaimAmount.handler(mctx, { token: 'wrong', bookingId: mBooking._id, caseId: openCase._id, claimAmountPence: 1 }), /unauthorized/);
  const renterView = await mediationCases.forRenter.handler(mctx, { token: 'mediation-renter-session', bookingId: mBooking._id });
  const renterCase = renterView.cases.find(c => c.caseId === openCase._id);
  assert.equal(renterCase.claimAmountPence, 10000, 'renter view returns the admin-set claim amount');
  assert.match(renterCase.payPath, /^\/pay\/mediation\/[a-f0-9]{64}$/);
  const earlyClose = await mediationCases.closeMediation.handler(mctx, { token: admin, bookingId: mBooking._id, caseId: openCase._id, outcome: 'unresolved', reason: 'Mediation failed' });
  assert.deepEqual({ fee: earlyClose.feePence, downtime: earlyClose.downtimePence, total: earlyClose.totalPence }, { fee: 1500, downtime: 7500, total: 19000 }, 'early unresolved close adds fee + downtime');
  assert.equal((await db.get(openCase._id)).mediationClosedEarly, true);

  const resolvedCase = mkCase({});
  await mediationCases.startMediationForCase(mctx, resolvedCase._id);
  await mediationCases.setClaimAmount.handler(mctx, { token: admin, bookingId: mBooking._id, caseId: resolvedCase._id, claimAmountPence: 10000, downtimeDays: 3, evidencedExtraCostsPence: 5000 });
  const resolvedClose = await mediationCases.closeMediation.handler(mctx, { token: admin, bookingId: mBooking._id, caseId: resolvedCase._id, outcome: 'resolved', reason: 'Paid within window' });
  assert.deepEqual({ fee: resolvedClose.feePence, downtime: resolvedClose.downtimePence, total: resolvedClose.totalPence }, { fee: 0, downtime: 0, total: 10000 }, 'resolved within 48h waives fee and downtime');

  const expiredCase = mkCase({ openedAt: Date.now() - 49 * 3600000, claimAmountPence: 10000, mediationDailyRatePence: 2500, mediationDowntimeDays: 3, mediationEvidencedExtraCostsPence: 5000 });
  await mediationCases.expireWindow.handler(mctx, { caseId: expiredCase._id });
  const expired = await db.get(expiredCase._id);
  assert.equal(expired.mediationOutcome, 'unresolved', 'expiry after 48h settles unresolved');
  assert.equal(expired.mediationFeePence, 1500);
  assert.equal(expired.mediationDowntimePence, 7500);
  assert.equal(expired.mediationTotalPence, 19000);
  const notYet = mkCase({});
  await mediationCases.expireWindow.handler(mctx, { caseId: notYet._id });
  assert.equal((await db.get(notYet._id)).mediationOutcome, undefined, 'expiry before 48h leaves mediation open');

  // v39 mediation and chargeback-defence clauses.
  const v39All = Object.values(v39).map(d => (d.sections ?? []).map(s => s.h + ' ' + s.p).join('\n')).join('\n');
  for (const re of [
    /48[- ]hour/i, /downtime/i, /15%/,
    /optional and is not the sole payment method/,
    /unscheduled merchant-initiated/,
    /DB CINEMA RENTALS/,
    /within 2 hours of pickup or delivery/,
    /not required to inspect the equipment on arrival/,
    /separate transaction from the underlying rental fee/,
    /within 10 business days of return/,
    /device fingerprint of at least 20 characters/,
    /London, UK is the collection and return location/,
    /International travel and export restriction/, /prior written permission/, /ATA or eATA Carnet/,
    /No sub-hiring, unattended vehicles or unapproved high-risk shoots/, /never be left unattended in any vehicle/,
    /No DIY repairs, modifications or firmware tampering/,
  ]) assert.match(v39All, re, 'v39 clause: ' + re);
  const v38Json = JSON.stringify(docs['2026-12-v38']);
  assert.doesNotMatch(v38Json, /International travel and export restriction|firmware tampering/, 'v38 archive unchanged by v39 clauses');
  assert.match(JSON.stringify(load('shared/currentPrivacyNotice.ts').CURRENT_PRIVACY_NOTICE), /device fingerprint of at least 20 characters/);

  // Source wiring checks.
  const src = f => fs.readFileSync(f, 'utf8');
  assert.match(src('src/app/checkout/page.tsx'), /saved-card-mit-disclosure/);
  assert.match(src('src/app/checkout/page.tsx'), /checkout-v39-summary/);
  assert.match(src('src/app/api/acceptance-audit/route.ts'), /deviceFingerprint/);
  assert.ok(src('convex/mediationCases.ts').includes('success_url", `${base}/pay/mediation/${args.payToken}?paid=1`'), 'Stripe success returns to the mediation pay page');
  assert.match(src('src/app/pay/mediation/[token]/page.tsx'), /autoConfirmed/);
  for (const f of ['convex/returnInspections.ts', 'convex/bookings.ts', 'convex/securityChargeState.ts']) assert.match(src(f), /generateCaseEvidencePack/, f + ' generates evidence pack');
  assert.equal((src('convex/bookings.ts').match(/await generateCaseEvidencePack\(/g) || []).length, 2, 'both bookings case-open paths generate the pack');
  const scs = src('convex/securityChargeState.ts');
  assert.ok(scs.indexOf('await startMediationForCase(ctx,caseId);') > scs.indexOf('if(!caseId){'), 'mediation starts only for a newly inserted case');
  assert.match(src('src/components/admin/MediationControls.tsx'), /Close mediation early: unresolved/);
  assert.match(src('src/components/admin/MediationControls.tsx'), /Save claim amount/);
  assert.match(src('src/components/rentals/MediationCaseStatus.tsx'), /mediation-case-status/);
  assert.match(src("src/components/rentals/MediationCaseStatus.tsx"), /Accept &(?:amp;)? Pay Now/);
  console.log('PASS DCW-42: v39 clauses, v38 immutability, saved-card attempts, payer link, evidence pack, single basket nudge, extend rental wiring');
})().catch(error => { console.error(error); process.exit(1); });
