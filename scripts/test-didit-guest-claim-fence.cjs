const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const bookings = load('convex/bookings.ts');
const { recordGuestDiditFence } = load('convex/lib/diditGuestClaimFence.ts');
const { diditCreationSnapshot } = load('shared/verificationProgress.ts');
const now = Date.now(), account = put('accounts', { email: 'guest-fence@example.invalid', name: 'Alex Example', emailVerifiedAt: now });
const rental = fields => put('bookings', { accountId: account._id, accountAccessRequired: false, guestEmail: account.email, agreementName: account.name, billingAddress: '1 Example Road SW1A 1AA', status: 'pending_verification', verificationProvider: 'didit', idVerifyStatus: 'required', checkoutPaidAt: now, lineItems: [{ start: now + 86400000, end: now + 2 * 86400000, pickupTime: '10:00' }], depositHoldAmount: 0, ...fields });
const ctx = { db, scheduler: { runAfter: async () => {} } };

(async () => {
  process.env.GUEST_VERIFICATION_REUSE_ENABLED = 'true';
  const restricted = put('accounts', { email: 'restricted-dispatch@example.invalid', name: 'Restricted Test', emailVerifiedAt: now });
  for (const guestOrigin of [true, false]) {
    const target = rental({ accountId: restricted._id, accountAccessRequired: guestOrigin, guestEmail: restricted.email, agreementName: restricted.name });
    const args = { bookingId: target._id, claimId: guestOrigin ? 'restricted-guest' : 'restricted-signed', protocolVersion: 1 };
    const recoveryRequests = [];
    const context = {...ctx, scheduler: { runAfter: async (...args) => recoveryRequests.push(args) }};
    assert.equal((await bookings.claimDiditSessionSlot.handler(context, args)).kind, 'owner');
    restricted.blockedAt = now;
    assert.equal((await bookings.verificationAccess.handler(context, { bookingId: target._id })).verificationOwnerAllowed, false);
    assert.equal(await bookings.markDiditSessionCreationUnknown.handler(context, { bookingId: target._id, claimId: args.claimId }), false,
      `An account restriction that wins before dispatch prevents a verification request (${guestOrigin ? 'guest' : 'signed in'})`);
    assert.equal(target.diditCreationUnknown, undefined);
    assert.equal(recoveryRequests.length, 0, 'No provider recovery is queued for an attempt that did not start');
    assert.equal(await bookings.releaseDiditSessionClaim.handler(context, { bookingId: target._id, claimId: args.claimId }), true);
    assert.equal((await bookings.claimDiditSessionSlot.handler(context, args)).kind, 'unavailable', 'Restricted linked accounts cannot reserve a new claim');
    restricted.blockedAt = undefined;
    assert.equal((await bookings.claimDiditSessionSlot.handler(context, args)).kind, 'owner');
    if (!guestOrigin) {
      restricted.emailVerifiedAt = undefined;
      restricted.emailVerificationRequired = true;
      assert.equal(await bookings.markDiditSessionCreationUnknown.handler(context, { bookingId: target._id, claimId: args.claimId }), false,
        'Revoking signed-in email proof before dispatch also prevents a verification request');
      assert.equal(recoveryRequests.length, 0);
      restricted.emailVerifiedAt = now;
      restricted.emailVerificationRequired = false;
    }
    assert.equal(await bookings.markDiditSessionCreationUnknown.handler(context, { bookingId: target._id, claimId: args.claimId }), true,
      'The same qualified claim can start after access is restored');
    assert.equal(recoveryRequests.length, 1);
    restricted.blockedAt = now;
    assert.equal(await bookings.releaseDiditSessionClaim.handler(context, { bookingId: target._id, claimId: args.claimId }), false,
      'A restriction after dispatch preserves the original claim for provider recovery');
    restricted.blockedAt = undefined;
    target.diditCreationUnknown = undefined;
    if (guestOrigin) target.diditSessionClaim = undefined;
    else restricted.activeDiditVerification = undefined;
  }
  const staleContact = rental({ accountAccessRequired: true });
  const changing = { bookingId: staleContact._id, claimId: 'stale-contact', protocolVersion: 1 };
  const authorizedContact = await bookings.verificationAccess.handler(ctx, { bookingId: staleContact._id });
  const expectedSnapshot = await diditCreationSnapshot(authorizedContact);
  assert.equal((await bookings.claimDiditSessionSlot.handler(ctx, changing)).kind, 'owner');
  staleContact.billingAddress = '2 Updated Road SW1A 1AA';
  const launch = { bookingId: staleContact._id, claimId: changing.claimId };
  assert.equal(await bookings.markDiditSessionCreationUnknown.handler(ctx, {...launch, expectedSnapshot}), false,
    'An address edit before dispatch cannot send the stale contact snapshot to Didit');
  assert.equal(staleContact.diditCreationUnknown, undefined);
  const updatedContact = await bookings.verificationAccess.handler(ctx, { bookingId: staleContact._id });
  assert.equal(await bookings.markDiditSessionCreationUnknown.handler(ctx, {...launch, expectedSnapshot: await diditCreationSnapshot(updatedContact)}), true);
  staleContact.diditCreationUnknown = undefined;
  staleContact.diditSessionClaim = undefined;
  const futurePaymentOwner = put('accounts',{email:'future-payment-source@example.invalid',name:'Future Payment',emailVerifiedAt:now});
  const futurePaymentSource = rental({accountId:futurePaymentOwner._id,guestEmail:futurePaymentOwner.email,agreementName:futurePaymentOwner.name,
    checkoutPaidAt:now+60_000,diditSessionId:'future-payment-session',idVerifyStatus:'processing'});
  const actualPaid = rental({accountId:futurePaymentOwner._id,guestEmail:futurePaymentOwner.email,agreementName:futurePaymentOwner.name});
  futurePaymentOwner.activeDiditVerification={bookingId:futurePaymentSource._id,sessionId:futurePaymentSource.diditSessionId};
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx,{bookingId:actualPaid._id,claimId:'actual-paid',protocolVersion:1}),
    {kind:'busy'},'A future-dated receipt cannot be used as a linked source, or permit a second provider session');
  assert.equal(actualPaid.verificationInProgressFrom,undefined);
  assert.equal(futurePaymentOwner.activeDiditVerification.bookingId,futurePaymentSource._id);
  const guestPaid = rental({accountId:futurePaymentOwner._id,guestEmail:futurePaymentOwner.email,agreementName:futurePaymentOwner.name,
    accountAccessRequired:true,accountAccessEmailVerifiedAt:now});
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx,{bookingId:guestPaid._id,claimId:'guest-actual-paid',protocolVersion:1}),
    {kind:'busy'},'The same unusable source cannot become a recovery link for a guest checkout');
  assert.equal(guestPaid.verificationInProgressFrom,undefined);
  futurePaymentSource.checkoutPaidAt=now;
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx,{bookingId:actualPaid._id,claimId:'actual-paid',protocolVersion:1}),
    {kind:'waiting',sourceBookingId:futurePaymentSource._id},'When payment timing is valid the same bound source can be reused');
  const legacyAccount = put('accounts', { email: 'legacy-flight@example.invalid', name: 'Legacy Flight', emailVerifiedAt: now });
  const legacyGuest = rental({ accountId: legacyAccount._id, accountAccessRequired: true, accountAccessEmailVerifiedAt: now, guestEmail: legacyAccount.email, agreementName: legacyAccount.name, diditSessionClaim: { claimId: 'old-worker', leaseUntil: now - 1 } });
  const legacySigned = rental({ accountId: legacyAccount._id, guestEmail: legacyAccount.email, agreementName: legacyAccount.name });
  await recordGuestDiditFence(ctx, legacyAccount._id, legacyGuest._id);
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: legacySigned._id, claimId: 'competing-worker' }), { kind: 'waiting', sourceBookingId: legacyGuest._id }, 'expired legacy provider work still blocks an account session');
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: legacyGuest._id, claimId: 'guest-retry' }), { kind: 'uncertain', attemptId: 'old-worker' }, 'an expired legacy guest claim cannot be replaced');
  assert.equal(await bookings.releaseDiditSessionClaim.handler(ctx, { bookingId: legacyGuest._id, claimId: 'old-worker' }), false, 'a legacy catch after an uncertain POST cannot clear the fence');
  assert.equal(await bookings.markDiditSessionCreationUnknown.handler(ctx, { bookingId: legacyGuest._id, claimId: 'old-worker' }), false, 'a stale new worker cannot acquire the pre-dispatch marker');
  assert.equal(legacyGuest.diditSessionClaim.claimId, 'old-worker', 'the original claim survives a simulated late legacy POST');
  legacyAccount.emailVerifiedAt = undefined;
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: legacySigned._id, claimId: 'unverified-account' }), { kind: 'waiting', sourceBookingId: legacyGuest._id }, 'missing email proof cannot bypass a linked legacy provider attempt');
  legacyAccount.emailVerifiedAt = now; legacyAccount.emailVerificationRequired = true;
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: legacySigned._id, claimId: 'revoked-account-proof' }), { kind: 'waiting', sourceBookingId: legacyGuest._id }, 'revoked email proof cannot bypass a linked legacy provider attempt');
  legacyGuest.accountAccessEmailVerifiedAt = undefined;
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: legacySigned._id, claimId: 'ambiguous-guest-owner' }), { kind: 'waiting', sourceBookingId: legacyGuest._id }, 'ambiguous guest ownership remains fenced, not silently treated as unrelated');
  assert.equal(await bookings.reuseVerificationCandidate.handler(ctx, { bookingId: legacyGuest._id }), null, 'an unverified guest and first-time account cannot reuse verification');
  legacyAccount.emailVerificationRequired = false;
  const versionedAccount = put('accounts', { email: 'v1-flight@example.invalid', name: 'V One', emailVerifiedAt: now });
  const versionedGuest = rental({ accountId: versionedAccount._id, accountAccessRequired: true, accountAccessEmailVerifiedAt: now, guestEmail: versionedAccount.email, agreementName: versionedAccount.name });
  const versionedSigned = rental({ accountId: versionedAccount._id, guestEmail: versionedAccount.email, agreementName: versionedAccount.name });
  assert.equal((await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: versionedGuest._id, claimId: 'v1-before-dispatch', protocolVersion: 1 })).kind, 'owner');
  versionedGuest.diditSessionClaim.leaseUntil = now - 1;
  assert.equal((await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: versionedSigned._id, claimId: 'v1-account-after-expiry', protocolVersion: 1 })).kind, 'owner', 'an expired fenced claim with no dispatch marker can be reclaimed');
  assert.equal(await bookings.markDiditSessionCreationUnknown.handler(ctx, { bookingId: versionedGuest._id, claimId: 'v1-before-dispatch' }), false, 'an expired worker cannot mark the provider boundary after another claim wins');
  await bookings.releaseDiditSessionClaim.handler(ctx, { bookingId: versionedSigned._id, claimId: 'v1-account-after-expiry' });
  assert.equal((await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: versionedGuest._id, claimId: 'v1-replacement', protocolVersion: 1 })).kind, 'owner');
  assert.equal(await bookings.markDiditSessionCreationUnknown.handler(ctx, { bookingId: versionedGuest._id, claimId: 'v1-before-dispatch' }), false, 'a replaced worker cannot dispatch under the old generation');
  assert.equal(await bookings.releaseDiditSessionClaim.handler(ctx, { bookingId: versionedGuest._id, claimId: 'v1-replacement' }), true, 'a versioned pre-dispatch failure can release its own claim');
  const oldAccount = put('accounts', { email: 'old-account-flight@example.invalid', name: 'Old Account', emailVerifiedAt: now });
  const oldSigned = rental({ accountId: oldAccount._id, guestEmail: oldAccount.email, agreementName: oldAccount.name });
  const oldGuest = rental({ accountId: oldAccount._id, accountAccessRequired: true, accountAccessEmailVerifiedAt: now, guestEmail: oldAccount.email, agreementName: oldAccount.name });
  oldAccount.activeDiditVerification = { bookingId: oldSigned._id, claimId: 'old-signed-worker', leaseUntil: now - 1 };
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: oldGuest._id, claimId: 'guest-against-old-account', protocolVersion: 1 }), { kind: 'waiting', sourceBookingId: oldSigned._id });
  assert.equal((await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: oldSigned._id, claimId: 'new-signed-worker', protocolVersion: 1 })).kind, 'uncertain', 'expired account-level legacy creation cannot be replaced');
  assert.equal(await bookings.releaseDiditSessionClaim.handler(ctx, { bookingId: oldSigned._id, claimId: 'old-signed-worker' }), false, 'late legacy account worker cannot release an uncertain provider request');
  assert.equal(await bookings.reuseVerificationCandidate.handler(ctx, { bookingId: oldSigned._id }), null, 'stored verification cannot clear a potentially in-flight account claim');
  const reclaimAccount = put('accounts', { email: 'account-v1-expiry@example.invalid', name: 'V One Account', emailVerifiedAt: now });
  const reclaimSigned = rental({ accountId: reclaimAccount._id, guestEmail: reclaimAccount.email, agreementName: reclaimAccount.name });
  const reclaimGuest = rental({ accountId: reclaimAccount._id, accountAccessRequired: true, accountAccessEmailVerifiedAt: now, guestEmail: reclaimAccount.email, agreementName: reclaimAccount.name });
  assert.equal((await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: reclaimSigned._id, claimId: 'account-pre-dispatch', protocolVersion: 1 })).kind, 'owner');
  reclaimAccount.activeDiditVerification.leaseUntil = now - 1;
  assert.equal((await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: reclaimGuest._id, claimId: 'guest-after-account-expiry', protocolVersion: 1 })).kind, 'owner', 'a guest can atomically replace an expired account v1 claim that never dispatched');
  assert.equal(await bookings.markDiditSessionCreationUnknown.handler(ctx, { bookingId: reclaimSigned._id, claimId: 'account-pre-dispatch' }), false, 'the losing account worker cannot dispatch after guest admission');
  await bookings.releaseDiditSessionClaim.handler(ctx, { bookingId: reclaimGuest._id, claimId: 'guest-after-account-expiry' });
  reclaimAccount.activeDiditVerification = { bookingId: reclaimSigned._id, claimId: 'account-unknown', leaseUntil: now - 1, protocolVersion: 1 };
  reclaimSigned.diditCreationUnknown = true;
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: reclaimGuest._id, claimId: 'guest-against-unknown', protocolVersion: 1 }), { kind: 'waiting', sourceBookingId: reclaimSigned._id }, 'an unknown provider outcome cannot be reclaimed');
  reclaimSigned.diditCreationUnknown = undefined;
  reclaimAccount.activeDiditVerification = { bookingId: 'missing-source', claimId: 'unproven-source', leaseUntil: now - 1, protocolVersion: 1 };
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: reclaimGuest._id, claimId: 'guest-against-missing', protocolVersion: 1 }), { kind: 'waiting', sourceBookingId: 'missing-source' }, 'missing source cannot prove no provider dispatch');
  const signed = rental({}), guest = rental({ accountAccessRequired: true, accountAccessEmailVerifiedAt: now });
  assert.equal((await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: signed._id, claimId: 'signed-first', protocolVersion: 1 })).kind, 'owner');
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: guest._id, claimId: 'guest-second' }), { kind: 'waiting', sourceBookingId: signed._id });
  assert.equal(guest.diditSessionClaim, undefined, 'a guest cannot start a second provider creation while an account claim is active');
  await bookings.releaseDiditSessionClaim.handler(ctx, { bookingId: signed._id, claimId: 'signed-first' });
  assert.equal((await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: guest._id, claimId: 'guest-first' })).kind, 'owner');
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: signed._id, claimId: 'signed-second' }), { kind: 'waiting', sourceBookingId: guest._id });
  assert.equal(await bookings.markDiditSessionCreationUnknown.handler(ctx, { bookingId: guest._id, claimId: 'guest-first' }), true);
  guest.diditSessionClaim.leaseUntil = now - 1;
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: signed._id, claimId: 'signed-retry' }), { kind: 'waiting', sourceBookingId: guest._id }, 'an unknown guest creation remains fenced after its lease');
  assert.equal(await bookings.releaseDiditSessionClaim.handler(ctx, { bookingId: guest._id, claimId: 'guest-first' }), false, 'unknown provider creation cannot be released');
  assert.equal(await bookings.setDiditSession.handler(ctx, { bookingId: guest._id, sessionId: 'recovered-guest-session', claimId: 'guest-first', recovered: true }), true, 'the original guest namespace can attach its recovered provider session');
  assert.equal(guest.diditSessionId, 'recovered-guest-session');
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: signed._id, claimId: 'after-guest-recovery' }), { kind: 'waiting', sourceBookingId: guest._id });
  await recordGuestDiditFence(ctx, account._id, guest._id);
  const fences = await db.query('didit_guest_claim_fences').collect();
  assert.equal(fences.filter(fence => fence.accountId === account._id).length, 1, 'replaying a guest link does not duplicate its durable fence');
  guest.diditCreationUnknown = false; guest.diditSessionId = 'guest-approved-session'; guest.idVerifyStatus = 'verified'; guest.idVerifiedAt = now; guest.idVerificationSource = 'didit'; guest.verificationChecks = { identity: 'approved', selfie: 'approved', address: 'approved' };
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: signed._id, claimId: 'archive-wait' }), { kind: 'waiting', sourceBookingId: guest._id }, 'approval stays fenced until the account archive is linked');
  account.rentalVerification = { sourceBookingId: guest._id, verifiedAt: now };
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: signed._id, claimId: 'record-without-archive' }), { kind: 'waiting', sourceBookingId: guest._id }, 'an account record alone cannot prove the archive');
  const guestArchive = put('verification_archives', { accountId: account._id, bookingId: guest._id, sessionId: guest.diditSessionId, status: 'complete' });
  require('./lib/verificationFiles.cjs').seedVerificationFiles(put, guestArchive);
  assert.equal((await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: signed._id, claimId: 'after-archive', protocolVersion: 1 })).kind, 'owner');
  await bookings.releaseDiditSessionClaim.handler(ctx, { bookingId: signed._id, claimId: 'after-archive' });
  account.rentalVerification = { sourceBookingId: 'newer-source', verifiedAt: now + 1 };
  await recordGuestDiditFence(ctx, account._id, guest._id);
  assert.equal((await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: signed._id, claimId: 'after-source-replacement', protocolVersion: 1 })).kind, 'owner', 'a replayed fence for a historically archived approval must not block a new source');
  await bookings.releaseDiditSessionClaim.handler(ctx, { bookingId: signed._id, claimId: 'after-source-replacement' });
  guestArchive.status = 'attention';
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: signed._id, claimId: 'after-archive-revocation' }), { kind: 'waiting', sourceBookingId: guest._id }, 'revoked historical archive proof cannot clear the conflict');
  guestArchive.status = 'complete';
  guest.verificationReuseBlockedSessionId = guest.diditSessionId;
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: signed._id, claimId: 'after-session-revocation' }), { kind: 'waiting', sourceBookingId: guest._id }, 'revoked provider evidence cannot clear the conflict');
  guest.verificationReuseBlockedSessionId = undefined;
  put('normalized_account_email_migrations', { key: 'accounts-v1', complete: true });
  const exchangeAccount = put('accounts', { email: 'exchange-fence@example.invalid', normalizedEmail: 'exchange-fence@example.invalid', name: 'Exchange Person', emailVerifiedAt: now });
  const prelinked = put('bookings', { accountAccessRequired: true, guestEmail: exchangeAccount.email, agreementName: exchangeAccount.name, status: 'pending_verification', verificationProvider: 'didit', idVerifyStatus: 'processing', checkoutPaidAt: now, lineItems: [{ start: now + 86400000, end: now + 2 * 86400000, pickupTime: '10:00' }], depositHoldAmount: 0, diditCreationUnknown: true, diditCreationAttemptId: 'original-guest-attempt', diditSessionClaim: { claimId: 'original-guest-attempt', leaseUntil: now - 1 } });
  const competing = put('bookings', { accountId: exchangeAccount._id, accountAccessRequired: false, guestEmail: exchangeAccount.email, agreementName: exchangeAccount.name, status: 'pending_verification', verificationProvider: 'didit', idVerifyStatus: 'processing', checkoutPaidAt: now, lineItems: prelinked.lineItems, depositHoldAmount: 0 });
  exchangeAccount.activeDiditVerification = { bookingId: competing._id, claimId: 'existing-account-attempt', leaseUntil: now + 60000 };
  put('account_access_links', { recipientEmail:exchangeAccount.email.trim().toLowerCase(),accountId: exchangeAccount._id, bookingId: prelinked._id, secretHash: 'exchange-proof', expiresAt: now + 60000, createdAt: now });
  const claims = load('convex/accountClaims.ts');
  await assert.rejects(claims.exchange.handler(ctx, { secretHash: 'exchange-proof', sessionToken: 'unattested-session' }), /sign-in link is no longer valid/, 'a timestamp alone cannot bind a guest booking to an account');
  assert.equal(prelinked.accountId,undefined,'rejected exchange leaves guest ownership untouched');
  Object.assign(prelinked,{checkoutRecipientEmail:exchangeAccount.email,paidCheckoutRecipientEmail:exchangeAccount.email,stripeCheckoutSessionId:'cs_exchange_fixture',stripePaymentIntentId:'pi_exchange_fixture',checkoutExpectedAmountPence:100,checkoutPaymentAmountPence:100,checkoutPaymentCurrency:'GBP',checkoutPaymentStatus:'paid',currency:'GBP'});
  await claims.exchange.handler(ctx, { secretHash: 'exchange-proof', sessionToken: 'exchange-session' });
  assert.equal(prelinked.accountId, exchangeAccount._id);
  assert.equal(prelinked.diditCreationAttemptId, 'original-guest-attempt', 'exchange preserves the guest provider attempt');
  assert.equal(exchangeAccount.activeDiditVerification.claimId, 'existing-account-attempt', 'exchange never overwrites the competing account claim');
  const third = put('bookings', { ...competing, _id: 'third-conflict-rental', idVerifyStatus: 'required' });
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: third._id, claimId: 'third-attempt' }), { kind: 'waiting', sourceBookingId: prelinked._id }, 'the linked unknown guest attempt blocks a third provider request');
  await assert.rejects(claims.exchange.handler(ctx, { secretHash: 'exchange-proof', sessionToken: 'replay' }));
  const many = put('accounts', { email: 'many@example.invalid', name: 'Many Rentals', emailVerifiedAt: now });
  const closedOwner=put('accounts',{email:'closure-owner@example.invalid',name:'Closure Owner',emailVerifiedAt:now});
  const closingSource=rental({accountId:closedOwner._id,guestEmail:closedOwner.email,accountAccessRequired:true,
   idVerifyStatus:'requires_input',diditSessionId:'closing-session',
   noHandoverClosureFence:{decisionId:'closing',decidedAt:now,evidence:{providerSessionId:'unrelated-session'}}});
  const newGuest=rental({accountId:closedOwner._id,guestEmail:closedOwner.email,accountAccessRequired:true,
   verificationInProgressFrom:closingSource._id});
  await recordGuestDiditFence(ctx,closedOwner._id,closingSource._id);
  closedOwner.activeDiditVerification={bookingId:closingSource._id,sessionId:'closing-session'};
  const newGuestArgs={bookingId:newGuest._id,claimId:'new-guest',protocolVersion:1};
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx,newGuestArgs),{kind:'waiting',sourceBookingId:closingSource._id},
   'a different provider session cannot retire the existing slot');
  closingSource.noHandoverClosureFence.evidence.providerSessionId=closingSource.diditSessionId;
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx,newGuestArgs),{kind:'owner'},
   'an exact fenced terminal source does not block the next paid guest rental');
  assert.equal(newGuest.verificationInProgressFrom,undefined);
  assert.equal(closedOwner.activeDiditVerification,undefined);
  for (let index = 0; index < 51; index++) put('bookings', { accountId: many._id, accountAccessRequired: false, status: 'confirmed', verificationProvider: 'didit', idVerifyStatus: 'verified' });
  const manyRental = put('bookings', { accountId: many._id, accountAccessRequired: false, guestEmail: many.email, agreementName: many.name, status: 'pending_verification', verificationProvider: 'didit', idVerifyStatus: 'required', checkoutPaidAt: now, lineItems: prelinked.lineItems, depositHoldAmount: 0 });
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: manyRental._id, claimId: 'many-signed', protocolVersion: 1 }), { kind: 'owner' }, 'the enabled legacy scan does not count unrelated signed-in rentals');
  await bookings.releaseDiditSessionClaim.handler(ctx, { bookingId: manyRental._id, claimId: 'many-signed' });
  for (let index = 0; index < 51; index++) put('bookings', { accountId: many._id, accountAccessRequired: true, status: 'confirmed', verificationProvider: 'didit', idVerifyStatus: 'verified' });
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: manyRental._id, claimId: 'legacy-overflow' }), { kind: 'busy' }, 'a bounded legacy guest overflow fails closed instead of skipping unknown older attempts');
  process.env.GUEST_VERIFICATION_REUSE_ENABLED = 'false';
  const legacy = put('accounts', { email: 'flag-off@example.invalid', name: 'Flag Off', emailVerifiedAt: now });
  for (let index = 0; index < 51; index++) put('bookings', { accountId: legacy._id, accountAccessRequired: false, status: 'confirmed', idVerifyStatus: 'verified', verificationProvider: 'didit' });
  const staleGuest = put('bookings', { accountId: legacy._id, accountAccessRequired: true, status: 'active', verificationProvider: 'didit', idVerifyStatus: 'verified', diditSessionId: 'stale-guest-session' });
  await recordGuestDiditFence(ctx, legacy._id, staleGuest._id);
  const flagOffRental = put('bookings', { accountId: legacy._id, accountAccessRequired: false, guestEmail: legacy.email, agreementName: legacy.name, status: 'pending_verification', verificationProvider: 'didit', idVerifyStatus: 'required', checkoutPaidAt: now, lineItems: prelinked.lineItems, depositHoldAmount: 0 });
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: flagOffRental._id, claimId: 'flag-off' }), { kind: 'owner' }, 'disabled guest migration cannot block signed-in verification because of unrelated bookings or stale guest fences');
  await bookings.releaseDiditSessionClaim.handler(ctx, { bookingId: flagOffRental._id, claimId: 'flag-off' });
  legacy.emailVerifiedAt = undefined; legacy.emailVerificationRequired = true;
  assert.deepEqual(await bookings.claimDiditSessionSlot.handler(ctx, { bookingId: flagOffRental._id, claimId: 'flag-off-unverified' }), { kind: 'unavailable' }, 'a linked rental requires a verified account email even when guest migration is disabled');
  console.log('PASS guest/account Didit admission fence: competing claims, unknown creation, lease expiry and replay.');
})().catch(error => { console.error(error); process.exitCode = 1; });
