const assert = require('node:assert/strict');
const { load, db, put } = require('./lib/rentalTestHarness.cjs');
const emailMigration = put('normalized_account_email_migrations', { key: 'accounts-v1', complete: true, cursor: null, updatedAt: Date.now() });
const claims = load('convex/accountClaims.ts');
const rentalAccount = load('convex/lib/rentalAccount.ts');
const now = Date.now();
const ctx = { db };
function account(email, extra = {}) {
  const row = put('accounts', { email, normalizedEmail: email, emailVerifiedAt: now - 1000, ...extra });
  const token = `session-${row._id}`;
  put('sessions', { accountId: row._id, token, expiresAt: now + 60_000 });
  return { row, token };
}
function booking(owner, extra = {}) {
  return put('bookings', { accountId: owner._id, accountAccessRequired: false, status: 'confirmed', guestEmail: owner.email, checkoutPaidAt: now - 1000, paidConfirmedAt: now - 500, checkoutPaymentStatus: 'paid', checkoutPaymentCurrency: 'GBP', currency: 'GBP', checkoutExpectedAmountPence: 5000, checkoutPaymentAmountPence: 5000, stripePaymentIntentId: 'pi_fixture', ...extra });
}
(async () => {
  const matching = account('matching@example.invalid');
  booking(matching.row, { guestEmail: ' MATCHING@example.invalid ', guestPhone: '07712345678', billingAddress: '8 Example Street, London SW1A 1AA' });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: matching.token }), true);
  assert.equal(matching.row.phone, '07712345678');
  assert.equal(matching.row.address, '8 Example Street, London SW1A 1AA');
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: matching.token }), false);

  // A delivery destination belongs to the booking, not the renter's saved
  // profile address. Recover only the billing address or same-email saved address.
  const deliveryOnly = account('delivery-only@example.invalid');
  booking(deliveryOnly.row, { guestEmail: deliveryOnly.row.email, address: '99 One-off Delivery Road, London SW1A 1AA', guestPhone: undefined, billingAddress: undefined });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: deliveryOnly.token }), false);
  assert.equal(deliveryOnly.row.address, undefined, 'A one-off delivery destination is not copied into the renter profile');

  // A verified, pre-existing account can pay as a guest. Account bootstrap
  // intentionally leaves that booking unlinked until email ownership is
  // proved, but must still fill blank profile contact fields from the
  // attested checkout.
  const guestAccount = account('verified-guest@example.invalid');
  const guestBooking = booking(guestAccount.row, {
    accountId: undefined,
    accountAccessRequired: true,
    status: 'pending_verification',
    verificationProvider: 'didit',
    stripeCheckoutSessionId: 'cs_guest_contact_fixture',
    paidCheckoutRecipientEmail: guestAccount.row.email,
    checkoutRecipientEmail: guestAccount.row.email,
    guestPhone: '+44 7700 900123',
    billingAddress: '12 Verified Road, London SW1A 1AA',
  });
  const bootstrap = await claims.ensurePaidBookingAccount(ctx, guestBooking, true);
  assert.equal(bootstrap._id, guestAccount.row._id);
  assert.equal(guestAccount.row.phone, '+44 7700 900123');
  assert.equal(guestAccount.row.address, '12 Verified Road, London SW1A 1AA');
  assert.equal(guestBooking.accountId, undefined, 'guest booking must remain unlinked until email ownership is proven');

  const legacyGuest=account('legacy-phone-guest@example.invalid');
  const legacyBooking=booking(legacyGuest.row,{accountId:undefined,accountAccessRequired:true,status:'pending_verification',verificationProvider:'didit',stripeCheckoutSessionId:'cs_legacy_contact_fixture',paidCheckoutRecipientEmail:legacyGuest.row.email,checkoutRecipientEmail:legacyGuest.row.email,guestPhone:'0000000000'});
  await claims.ensurePaidBookingAccount(ctx,legacyBooking,true);
  assert.equal(legacyGuest.row.phone,'0000000000','Recovery preserves the original phone from an already paid legacy booking');

  const unverifiedGuest = account('unverified-guest@example.invalid', { emailVerifiedAt: undefined });
  const unverifiedBooking = booking(unverifiedGuest.row, {
    accountId: undefined,
    accountAccessRequired: true,
    status: 'pending_verification',
    verificationProvider: 'didit',
    stripeCheckoutSessionId: 'cs_unverified_contact_fixture',
    paidCheckoutRecipientEmail: unverifiedGuest.row.email,
    checkoutRecipientEmail: unverifiedGuest.row.email,
    guestPhone: '+44 7700 900124',
    billingAddress: '14 Verified Road, London SW1A 1AA',
  });
  await claims.ensurePaidBookingAccount(ctx, unverifiedBooking, true);
  assert.equal(unverifiedGuest.row.phone, undefined, 'do not copy checkout contact into an unverified profile');
  assert.equal(unverifiedGuest.row.address, undefined, 'do not copy checkout contact into an unverified profile');

  // A first-time guest's paid checkout creates the account with the same
  // validated phone and billing address captured on the booking. Account
  // creation still needs the exact signed Terms + Privacy snapshot and does
  // not grant login access until the email is verified.
  const firstTimeEmail = 'first-time-guest@example.invalid';
  const acceptedAt = now - 2_000;
  const acceptedDocs = [
    { kind: 'terms', version: 'terms-v1' },
    { kind: 'rental-agreement', version: 'terms-v1' },
    { kind: 'privacy', version: 'privacy-v1' },
  ];
  const checkoutCustomer = put('customers', {
    email: firstTimeEmail,
    name: 'First Time Guest',
    phone: '+44 7700 900129',
    savedAddress: '24 New Renter Road, London SW1A 1AA',
  });
  const firstTimeBooking = put('bookings', {
    accountAccessRequired: true,
    status: 'pending_verification',
    verificationProvider: 'didit',
    guestEmail: firstTimeEmail,
    checkoutRecipientEmail: firstTimeEmail,
    paidCheckoutRecipientEmail: firstTimeEmail,
    checkoutPaidAt: now - 1_000,
    checkoutPaymentStatus: 'paid',
    checkoutPaymentAmountPence: 5000,
    checkoutPaymentCurrency: 'GBP',
    checkoutExpectedAmountPence: 5000,
    stripeCheckoutSessionId: 'cs_first_time_contact',
    stripePaymentIntentId: 'pi_first_time_contact',
    currency: 'GBP',
    customerId: checkoutCustomer._id,
    guestName: 'First Time Guest',
    guestPhone: '+44 7700 900129',
    billingAddress: '24 New Renter Road, London SW1A 1AA',
    agreementName: 'First Time Guest',
    agreementSignedAt: acceptedAt,
    agreementDocs: acceptedDocs,
    agreementSnapshot: JSON.stringify({
      format: 1,
      acceptedAt,
      signer: 'First Time Guest',
      version: 'terms-v1',
      particulars: { timeZone: 'Europe/London', lineItems: [{ listingId: 'fx3', start: now + 86_400_000, end: now + 172_800_000 }] },
      documents: acceptedDocs,
    }),
    lineItems: [{ listingId: 'fx3', qty: 1, start: now + 86_400_000, end: now + 172_800_000 }],
  });
  const createdAccount = await claims.ensurePaidBookingAccount(ctx, firstTimeBooking, true);
  assert(createdAccount, 'a paid guest checkout with the accepted account setup creates its account');
  assert.equal(createdAccount.phone, '+44 7700 900129');
  assert.equal(createdAccount.address, '24 New Renter Road, London SW1A 1AA');
  assert.equal(createdAccount.emailVerifiedAt, undefined, 'checkout contact does not prove email ownership');
  assert.equal(firstTimeBooking.accountId, createdAccount._id);
  assert.equal(firstTimeBooking.accountCreatedAtCheckout, true);

  // If the renter verifies this email later in the same session, the account
  // client must still be able to run its first contact recovery afterwards.
  const delayedVerification = account('delayed-verification@example.invalid', { emailVerifiedAt: undefined });
  booking(delayedVerification.row, {
    accountId: undefined, accountAccessRequired: true, guestEmail: delayedVerification.row.email,
    guestPhone: '+44 7700 900128', billingAddress: '22 Verified Later Road, London SW1A 1AA',
    stripeCheckoutSessionId: 'cs_delayed_verification_contact',
    checkoutRecipientEmail: delayedVerification.row.email, paidCheckoutRecipientEmail: delayedVerification.row.email,
  });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: delayedVerification.token }), false,
    'checkout contact is withheld before email verification');
  delayedVerification.row.emailVerifiedAt = now;
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: delayedVerification.token }), true,
    'the same account session can recover checkout contact after email verification');
  assert.equal(delayedVerification.row.phone, '+44 7700 900128');
  assert.equal(delayedVerification.row.address, '22 Verified Later Road, London SW1A 1AA');

  // A verified account can recover its own checkout contact after a paid
  // guest rental has deliberately remained unlinked. This only fills profile
  // blanks; the booking stays unlinked and unavailable to the account UI.
  const unlinkedGuest = account('unlinked-guest@example.invalid');
  const unlinkedGuestBooking = booking(unlinkedGuest.row, {
    accountId: undefined, accountAccessRequired: true, guestEmail: unlinkedGuest.row.email,
    guestPhone: '+44 7700 900125', billingAddress: '16 Guest Road, London SW1A 1AA',
    stripeCheckoutSessionId: 'cs_unlinked_guest_contact',
    checkoutRecipientEmail: unlinkedGuest.row.email, paidCheckoutRecipientEmail: unlinkedGuest.row.email,
  });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: unlinkedGuest.token }), true);
  assert.equal(unlinkedGuest.row.phone, '+44 7700 900125');
  assert.equal(unlinkedGuest.row.address, '16 Guest Road, London SW1A 1AA');
  assert.equal(unlinkedGuestBooking.accountId, undefined, 'contact recovery must not link a guest rental');
  assert.equal((await rentalAccount.rentalsForAccount(ctx, unlinkedGuest.row, 100)).some(row => row._id === unlinkedGuestBooking._id), false,
    'profile contact recovery must not expose an unlinked guest rental even after the account email is verified');

  // Case-folded checkout lookup must reuse a unique legacy account without
  // linking its paid guest booking before the renter proves booking ownership.
  const mixedCaseOwner = account('MixedCase-Guest@example.invalid');
  mixedCaseOwner.row.normalizedEmail = mixedCaseOwner.row.email.toLowerCase();
  const mixedCaseBooking = booking(mixedCaseOwner.row, {
    accountId: undefined, accountAccessRequired: true,
    guestEmail: mixedCaseOwner.row.email.toLowerCase(),
    checkoutRecipientEmail: mixedCaseOwner.row.email.toLowerCase(),
    paidCheckoutRecipientEmail: mixedCaseOwner.row.email.toLowerCase(),
    stripeCheckoutSessionId: 'cs_mixed_case_contact',
    status: 'pending_verification', verificationProvider: 'didit',
  });
  const mixedCaseAccountsBefore = (await db.query('accounts').collect()).length;
  const reusedMixedCase = await claims.ensurePaidBookingAccount(ctx, mixedCaseBooking, true);
  assert.equal(reusedMixedCase._id, mixedCaseOwner.row._id, 'mixed-case account lookup reuses the normalized email owner');
  assert.equal(mixedCaseBooking.accountId, undefined, 'a case-insensitive email match alone never links a guest booking');
  assert.equal((await db.query('accounts').collect()).length, mixedCaseAccountsBefore, 'checkout never creates a duplicate lowercase account');

  const duplicateEmail = 'duplicate-case@example.invalid';
  const duplicateUpper = put('accounts', { email: 'Duplicate-Case@example.invalid', normalizedEmail: duplicateEmail, emailVerifiedAt: now - 1000 });
  put('accounts', { email: duplicateEmail, normalizedEmail: duplicateEmail, emailVerifiedAt: now - 1000 });
  const duplicateBooking = booking(duplicateUpper, {
    accountId: undefined, accountAccessRequired: true, guestEmail: duplicateEmail,
    checkoutRecipientEmail: duplicateEmail, paidCheckoutRecipientEmail: duplicateEmail,
    stripeCheckoutSessionId: 'cs_ambiguous_case_contact',
    status: 'pending_verification', verificationProvider: 'didit',
  });
  const duplicateCount = (await db.query('accounts').collect()).length;
  assert.equal(await claims.ensurePaidBookingAccount(ctx, duplicateBooking, true), null, 'ambiguous case-insensitive owners fail closed');
  assert.equal(duplicateBooking.accountId, undefined, 'ambiguous email evidence cannot assign a guest booking');
  assert.equal((await db.query('accounts').collect()).length, duplicateCount, 'ambiguous email lookup does not create a third account');

  const duplicateLower = (await db.query('accounts').collect()).find(row => row.email === duplicateEmail);
  await db.patch(duplicateBooking._id,{guestPhone:'+44 7700 900130',billingAddress:'10 Private Billing Road, London SW1A 1AA'});
  for (const duplicate of [duplicateUpper, duplicateLower]) {
    const token=`session-ambiguous-contact-${duplicate._id}`;
    put('sessions',{accountId:duplicate._id,token,expiresAt:now+60_000});
    assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx,{token}),false,'ambiguous verified accounts cannot copy an unlinked renter’s contact');
    const refreshed=await db.get(duplicate._id);
    assert.equal(refreshed.phone,undefined);
    assert.equal(refreshed.address,undefined);
  }

  const indexWasComplete = (await db.get(emailMigration._id)).complete;
  await db.patch(emailMigration._id, { complete: false });
  const freshWithoutIndex = booking(put('accounts', { email: 'fresh-email-index@example.invalid', emailVerifiedAt: now }), {
    accountId: undefined, accountAccessRequired: true, guestEmail: 'brand-new-case@example.invalid',
    checkoutRecipientEmail: 'brand-new-case@example.invalid', paidCheckoutRecipientEmail: 'brand-new-case@example.invalid',
    stripeCheckoutSessionId: 'cs_incomplete_email_index', status: 'pending_verification', verificationProvider: 'didit',
  });
  const beforeIndexGate = (await db.query('accounts').collect()).length;
  assert.equal(await claims.ensurePaidBookingAccount(ctx, freshWithoutIndex, true), null, 'checkout account creation waits for a complete normalized-email scan');
  assert.equal((await db.query('accounts').collect()).length, beforeIndexGate, 'partial email scan cannot create a possible duplicate');
  const incompleteIndexOwner=account('indexed-contact@example.invalid');
  booking(incompleteIndexOwner.row,{
    accountId:undefined,accountAccessRequired:true,guestEmail:incompleteIndexOwner.row.email,
    guestPhone:'+44 7700 900131',billingAddress:'14 Indexed Booking Road, London SW1A 1AA',
    checkoutRecipientEmail:incompleteIndexOwner.row.email,paidCheckoutRecipientEmail:incompleteIndexOwner.row.email,
    stripeCheckoutSessionId:'cs_incomplete_index_contact',
  });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx,{token:incompleteIndexOwner.token}),false,'unlinked guest contact waits for normalized email uniqueness');
  assert.equal(incompleteIndexOwner.row.address,undefined);
  await db.patch(emailMigration._id, { complete: indexWasComplete });

  // Recovery also works while Didit is pending, once email ownership and the
  // Stripe checkout recipient are attested, so contact data need not wait for
  // the verification decision to finish.
  const pendingGuest = account('pending-guest@example.invalid');
  booking(pendingGuest.row, {
    accountId: undefined, accountAccessRequired: true, status: 'pending_verification',
    verificationProvider: 'didit', guestEmail: pendingGuest.row.email, paidConfirmedAt: undefined,
    guestPhone: '+44 7700 900126', billingAddress: '18 Pending Road, London SW1A 1AA',
    stripeCheckoutSessionId: 'cs_pending_guest_contact',
    checkoutRecipientEmail: pendingGuest.row.email, paidCheckoutRecipientEmail: pendingGuest.row.email,
  });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: pendingGuest.token }), true);
  assert.equal(pendingGuest.row.phone, '+44 7700 900126');
  assert.equal(pendingGuest.row.address, '18 Pending Road, London SW1A 1AA');

  const mismatchedGuest = account('mismatched-guest@example.invalid');
  booking(mismatchedGuest.row, {
    accountId: undefined, accountAccessRequired: true, guestEmail: mismatchedGuest.row.email,
    guestPhone: '+44 7700 900127', billingAddress: '20 Mismatch Road, London SW1A 1AA',
    stripeCheckoutSessionId: 'cs_mismatched_guest_contact',
    checkoutRecipientEmail: mismatchedGuest.row.email, paidCheckoutRecipientEmail: 'someone-else@example.invalid',
  });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: mismatchedGuest.token }), false, 'a different Stripe recipient cannot populate this profile');
  assert.equal(mismatchedGuest.row.phone, undefined);
  assert.equal(mismatchedGuest.row.address, undefined);

  const wrong = account('wrong@example.invalid');
  const unrelatedCustomer = put('customers', { email: 'other@example.invalid', phone: '07787654321', savedAddress: '9 Other Road, London SW1A 1AA' });
  booking(wrong.row, { customerId: unrelatedCustomer._id });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: wrong.token }), false);
  assert.equal(wrong.row.phone, undefined);
  assert.equal(wrong.row.address, undefined);
  const matchingCustomer = put('customers', { email: wrong.row.email, phone: '07799998888', savedAddress: '20 Correct Road, London SW1A 1AA' });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: wrong.token }), true);
  assert.equal(wrong.row.phone, matchingCustomer.phone);
  assert.equal(wrong.row.address, matchingCustomer.savedAddress);

  const unpaid = account('unpaid@example.invalid');
  booking(unpaid.row, { paidConfirmedAt: undefined, guestPhone: '07712345678', billingAddress: '8 Example Street, London SW1A 1AA' });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: unpaid.token }), false);
  assert.equal(unpaid.row.phone, undefined);
  const mismatch = account('owner@example.invalid');
  booking(mismatch.row, { guestEmail: 'another@example.invalid', guestPhone: '07712345678', billingAddress: '8 Example Street, London SW1A 1AA' });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: mismatch.token }), false);
  const established = account('established@example.invalid', { phone: '07711112222' });
  booking(established.row, { guestPhone: '07712345678', billingAddress: '8 Example Street, London SW1A 1AA' });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: established.token }), true);
  assert.equal(established.row.phone, '07711112222');
  assert.equal(established.row.address, '8 Example Street, London SW1A 1AA');
  const invalid = account('invalid-contact@example.invalid');
  booking(invalid.row, { status: 'returned', guestPhone: '123', billingAddress: 'short' });
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: invalid.token }), false);
  assert.equal(invalid.row.phone, undefined);
  assert.equal(invalid.row.address, undefined);
  for (let attempt = 0; attempt < 8; attempt++) await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: invalid.token });
  assert.equal((await db.query('rate_limits').withIndex('by_key', q => q.eq('key', `account-contact-recovery:${invalid.row._id}`)).first()).count, 6);
  assert.equal(await claims.recoverMyConfirmedRentalContact.handler(ctx, { token: 'invalid' }), false);
  console.log('PASS authenticated paid-rental contact recovery');
})().catch(error => { console.error(error); process.exitCode = 1; });
