// Didit auto-audit: fixable flags get tailored chat + email retry guidance,
// exhausted/unresolvable failures get the fallback options, and risk flags
// stay with the team. Runs the real setDiditResult/notify handlers on the
// in-memory harness; no provider, mail or Convex network calls.
const assert = require('node:assert/strict');
const harness = require('./lib/rentalTestHarness.cjs');
harness.setMock('./lib/rentalExposure', { attachRenterPerson: async () => {}, assertRenterExposure: async () => {}, renterExposure: async () => {}, replacementValues: async () => {} });
harness.setMock('./verificationArchive', { queueVerificationArchive: async () => {}, assertVerificationArchive: async () => {}, saveAccountDiditVerificationWithArchive: async () => {} });
harness.setMock('./lib/restrictedIdentityMatch', { sameAccountApprovedDiditSource: async () => null, notifyRestrictedIdentityMatch: async () => false });
const bookings = harness.load('convex/bookings.ts');
const notify = harness.load('convex/notify.ts');
const R = harness.load('shared/diditFailureReason.ts');
const A = harness.load('shared/diditAutoAudit.ts');
harness.put('normalized_account_email_migrations', { key: 'accounts-v1', cursor: null, complete: true, updatedAt: Date.now() });
const ctx = { db: harness.db, scheduler: { runAfter: async () => {} } };

const auto = (rows, extra = {}) => ({ decision_trace: { decided_by: 'automatic' }, id_verifications: [{ node_id: 'id', status: 'Approved' }], poa_verifications: [{ node_id: 'poa', status: 'Approved' }], liveness_checks: [{ node_id: 'live', status: 'Approved' }], ...rows, ...extra });
const warn = (risk, status = 'Declined', node_id = 'n') => [{ node_id, status, warnings: [{ risk, log_type: 'error' }] }];
let clock = Date.now() - 60_000;
const rows = (table, bookingId, pred = () => true) => (harness.tables.get(table) ?? []).filter(row => row.bookingId === bookingId && pred(row));
const chat = id => rows('messages', id, row => row.meta?.kind === 'verification_update');
const emails = id => rows('rental_email_deliveries', id, row => row.kind === 'verification');
const render = async id => {
  const b = harness.tables.get('bookings').find(row => row._id === id);
  const view = { status: 'pending_verification', checkoutPaidAt: 100, idVerifyStatus: b.idVerifyStatus, guestEmail: b.guestEmail, verificationNote: b.verificationNote, verificationChecks: b.verificationChecks };
  return notify.verificationEmail.handler({ runQuery: async () => view }, { bookingId: id, status: b.idVerifyStatus, prepareOnly: true });
};
const rental = name => {
  const account = harness.put('accounts', { email: name + '@example.invalid', name });
  return harness.put('bookings', { accountId: account._id, guestEmail: account.email, status: 'pending_verification', checkoutPaidAt: Date.now(), verificationProvider: 'didit', diditSessionId: name + '-session', idVerifyStatus: 'processing', lineItems: [] });
};
// Mirrors convex/didit.ts mapDecision for a Declined/Expired webhook.
const decide = (booking, rawStatus, decision, eventId) => {
  const status = rawStatus === 'Declined' ? 'rejected' : 'requires_input';
  const note = rawStatus === 'Declined' ? R.diditFailureReason(decision) : R.diditSessionRestartNote(rawStatus);
  return bookings.setDiditResult.handler(ctx, { bookingId: booking._id, sessionId: booking.diditSessionId, eventId, eventAt: clock += 1000, status, providerStatus: rawStatus, note, poaPostcodes: [], autoAudit: A.diditAuditSignals(rawStatus, decision) });
};
const current = id => harness.tables.get('bookings').find(row => row._id === id);

(async () => {
  // 1. Pure classification of every fixable flag.
  const fixable = [
    ['proof-of-address name mismatch', auto({ poa_verifications: warn('POA_NAME_MISMATCH_BETWEEN_DOCUMENTS') }), R.DIDIT_FULL_NAME_UNCLEAR, 'full_name_unclear'],
    ['missing name on proof of address', auto({ poa_verifications: warn('POA_NAME_NOT_DETECTED') }), R.DIDIT_FULL_NAME_UNCLEAR, 'full_name_unclear'],
    ['cropped ID', auto({ id_verifications: warn('DOCUMENT_NOT_FULLY_VISIBLE') }), R.DIDIT_FULL_NAME_UNCLEAR, 'full_name_unclear'],
    ['blurry ID', auto({ id_verifications: warn('IMAGE_TOO_BLURRY') }), R.DIDIT_IMAGE_QUALITY, 'image_quality'],
    ['glare on ID', auto({ id_verifications: warn('IMAGE_TOO_BRIGHT') }), R.DIDIT_IMAGE_QUALITY, 'image_quality'],
    ['dark selfie', auto({ liveness_checks: warn('LOW_FACE_LUMINANCE') }), R.DIDIT_SELFIE_QUALITY, 'selfie_quality'],
    ['failed liveness', auto({ liveness_checks: warn('LOW_LIVENESS_SCORE') }), R.DIDIT_SELFIE_QUALITY, 'selfie_quality'],
    ['document type mismatch', auto({ id_verifications: warn('DOCUMENT_SIDES_MISMATCH') }), R.DIDIT_DOCUMENT_TYPE_MISMATCH, 'document_type'],
    ['address mismatch', auto({ poa_verifications: warn('ADDRESS_MISMATCH') }), R.diditAddressMismatchNotes.rejected, 'address_mismatch'],
  ];
  for (const [name, decision, note, issue] of fixable) {
    assert.equal(R.diditFailureReason(decision), note, name + ': tailored note');
    const signals = A.diditAuditSignals('Declined', decision);
    assert(signals.issues.includes(issue), name + ': audit issue ' + issue);
    assert.equal(signals.gated, false, name + ': not risk-gated');
    assert.equal(A.diditAutoAuditOutcome('rejected', note, signals), 'fixable', name + ': fixable outcome');
    assert(R.customerDiditRetryAvailable('rejected', note), name + ': retry stays available');
  }
  assert.match(R.DIDIT_FULL_NAME_UNCLEAR, /sharp, uncropped scan or photo.*full name clearly/);
  assert.match(R.DIDIT_IMAGE_QUALITY, /blurry.*glare/);
  assert.match(R.DIDIT_SELFIE_QUALITY, /light/);
  const expired = A.diditAuditSignals('Expired', {});
  assert(expired.issues.includes('session_expired'));
  assert.equal(A.diditAutoAuditOutcome('requires_input', R.diditSessionRestartNote('Expired'), expired), 'fixable');
  assert.equal(R.diditFailureReason(auto({ id_verifications: [{ status: 'Declined', warnings: [{ risk: 'IMAGE_TOO_BLURRY', log_type: 'information' }] }] })), R.DIDIT_FAILURE_SUPPORT, 'informational warnings do not invent a cause');
  console.log('PASS fixable Didit flags map to tailored retry instructions');

  // 2. High-risk flags stay gated; no retry link is ever offered.
  const risky = [
    ['document manipulation', auto({ id_verifications: warn('PORTRAIT_MANIPULATION_DETECTED') })],
    ['blocklist', auto({ id_verifications: warn('ID_DOCUMENT_IN_BLOCKLIST') })],
    ['duplicate identity', auto({ liveness_checks: warn('POSSIBLE_DUPLICATED_FACE') })],
    ['impersonation face mismatch', auto({ face_matches: warn('LOW_FACE_MATCH_SIMILARITY') })],
    ['name differs from provided', auto({ id_verifications: warn('FULL_NAME_MISMATCH_WITH_PROVIDED') })],
    ['injection attack', auto({ liveness_checks: warn('FRAME_INJECTION_SUSPECTED') })],
    ['fraud alongside a fixable blur', auto({ id_verifications: [{ status: 'Declined', warnings: [{ risk: 'IMAGE_TOO_BLURRY', log_type: 'error' }, { risk: 'SUSPECTED_DOCUMENT_MANIPULATION', log_type: 'information' }] }] })],
    ['watchlist screening', auto({ aml_screenings: [{ status: 'Declined' }] })],
    ['manual decline', auto({ id_verifications: warn('IMAGE_TOO_BLURRY') }, { decision_trace: { decided_by: 'manual' } })],
  ];
  for (const [name, decision] of risky) {
    const signals = A.diditAuditSignals('Declined', decision);
    assert.equal(signals.gated, true, name + ': gated');
    const note = name === 'watchlist screening' ? R.DIDIT_RETRY_UNAVAILABLE : R.diditFailureReason(decision);
    assert.equal(note, R.DIDIT_RETRY_UNAVAILABLE, name + ': no retry guidance');
    assert.equal(A.diditAutoAuditOutcome('rejected', note, signals), 'manual_review', name + ': manual review');
    assert.equal(A.diditDeclineChatGuidance(note, 'https://x/account/verification/b'), null, name + ': no chat retry link');
    assert.equal(A.diditRetryCapNote('rejected', note, true), note, name + ': fallback never replaces a gated decision');
  }
  console.log('PASS high-risk Didit flags stay gated for manual admin review');

  // 3. Fallback for exhausted retries.
  assert.equal(R.diditFailureReason(auto({ poa_verifications: warn('POA_MAX_ATTEMPTS_EXCEEDED') })), R.DIDIT_VERIFICATION_FALLBACK);
  assert.equal(A.diditRetryCapNote('rejected', R.DIDIT_IMAGE_QUALITY, true), R.DIDIT_VERIFICATION_FALLBACK);
  assert.equal(A.diditRetryCapNote('rejected', R.DIDIT_IMAGE_QUALITY, false), R.DIDIT_IMAGE_QUALITY);
  assert.equal(R.customerDiditRetryAvailable('rejected', R.DIDIT_VERIFICATION_FALLBACK), false);
  assert.match(R.DIDIT_VERIFICATION_FALLBACK, /wait for our team to review.*friend who can complete verification.*refund your original booking/);
  console.log('PASS exhausted retries switch to the fallback options');

  // 4. Integration: a fixable decline sends both chat and email with a retry link, once.
  const fix = rental('fixable');
  const blurry = auto({ poa_verifications: warn('POA_NAME_MISMATCH_BETWEEN_DOCUMENTS', 'Declined', 'poa') });
  await decide(fix, 'Declined', blurry, 'evt-fix-1');
  assert.equal(chat(fix._id).length, 1, 'one website chat message');
  assert.match(chat(fix._id)[0].text, /full name clearly.*Retry the requested steps here: https:\/\/[^ ]+\/account\/verification\//);
  assert.equal(emails(fix._id).length, 1, 'one verification email queued');
  const fixEmail = await render(fix._id);
  assert.match(fixEmail.html, /full name clearly/);
  assert.match(fixEmail.text, /\/account\/verification\//, 'email carries the retry link');
  assert.equal(current(fix._id).diditAutoAudit.outcome, 'fixable');
  assert.deepEqual(current(fix._id).diditAutoAudit.issues, ['full_name_unclear']);
  const adminFix = rows('admin_notifications', fix._id).at(-1);
  assert.match(adminFix.body, /Gaffer audit: fixable/);
  // Duplicate webhook delivery of the same event is a no-op.
  await decide(fix, 'Declined', blurry, 'evt-fix-1').catch(() => false);
  await decide(fix, 'Declined', blurry, 'evt-fix-1-redelivery');
  assert.equal(chat(fix._id).length, 1, 'duplicate decision does not double-message chat');
  assert.equal(emails(fix._id).length, 1, 'duplicate decision does not double-email');
  console.log('PASS fixable decline sends one chat message and one email with the retry link');

  // 5. Retry cap reached: the next decline sends the fallback once, without a retry link.
  harness.db.patch(fix._id, { diditRetryWindowAt: Date.now() - 1000, diditRetryAttempts: 3 });
  await decide(fix, 'Declined', auto({ id_verifications: warn('IMAGE_TOO_BLURRY', 'Declined', 'id') }), 'evt-fix-2');
  assert.equal(current(fix._id).verificationNote, R.DIDIT_VERIFICATION_FALLBACK);
  assert.equal(current(fix._id).diditAutoAudit.outcome, 'fallback');
  assert.equal(chat(fix._id).length, 2);
  const fallbackChat = chat(fix._id).at(-1).text;
  assert.match(fallbackChat, /wait for our team.*friend.*refund your original booking/);
  assert.doesNotMatch(fallbackChat, /\/account\/verification\//, 'fallback chat has no retry link');
  assert.equal(emails(fix._id).length, 2);
  const fallbackEmail = await render(fix._id);
  assert.match(fallbackEmail.text, /friend who can complete verification.*refund your original booking/);
  assert.match(fallbackEmail.text, /Message the team: https?:\/\/[^/]+\/account\?rental=/);
  assert.doesNotMatch(fallbackEmail.text, /\/account\/verification\//);
  await decide(fix, 'Declined', auto({ id_verifications: warn('IMAGE_TOO_DARK', 'Declined', 'id') }), 'evt-fix-3');
  assert.equal(chat(fix._id).length, 2, 'fallback is not repeated');
  assert.equal(emails(fix._id).length, 2, 'fallback email is not repeated');
  console.log('PASS retry cap sends the fallback once in chat and email');

  // 6. Unresolvable automatic decline (no actionable step) also gets the fallback copy.
  const nodes = rental('nodes');
  harness.db.patch(nodes._id, { idVerifyStatus: 'processing' });
  await bookings.setDiditResult.handler(ctx, { bookingId: nodes._id, sessionId: nodes.diditSessionId, eventId: 'evt-nodes', eventAt: clock += 1000, status: 'rejected', providerStatus: 'Declined', note: R.DIDIT_VERIFICATION_FALLBACK, poaPostcodes: [], autoAudit: A.diditAuditSignals('Declined', auto({})) });
  assert.match(chat(nodes._id).at(-1).text, /friend who can complete verification/);
  assert.equal(current(nodes._id).diditAutoAudit.outcome, 'fallback');

  // 7. Risk-gated decline: team review only, no retry link in chat or email.
  const risk = rental('risk');
  await decide(risk, 'Declined', auto({ face_matches: warn('LOW_FACE_MATCH_SIMILARITY') }), 'evt-risk');
  assert.equal(current(risk._id).diditAutoAudit.outcome, 'manual_review');
  assert(current(risk._id).diditAutoAudit.riskCodes.includes('LOW_FACE_MATCH_SIMILARITY'));
  assert.doesNotMatch(chat(risk._id).at(-1).text, /\/account\/verification\/|friend who can/);
  const riskEmail = await render(risk._id);
  assert.doesNotMatch(riskEmail.text, /\/account\/verification\/|LOW_FACE_MATCH|friend who can/);
  assert.match(rows('admin_notifications', risk._id).at(-1).body, /manual review required.*LOW_FACE_MATCH_SIMILARITY/);

  // 8. Expired session: restart guidance with the verification link.
  const exp = rental('expired');
  await decide(exp, 'Expired', {}, 'evt-expired');
  assert.equal(current(exp._id).diditAutoAudit.outcome, 'fixable');
  assert.deepEqual(current(exp._id).diditAutoAudit.issues, ['session_expired']);
  assert.equal(emails(exp._id).length, 1);
  assert.match((await render(exp._id)).text, /\/account\/verification\//);
  console.log('PASS integration: fallback, risk gating and expired-session restart');
})().catch(error => { console.error(error); process.exit(1); });
