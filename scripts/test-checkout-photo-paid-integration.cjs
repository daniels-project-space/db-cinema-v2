const assert = require("node:assert/strict");
const { createHash, randomBytes } = require("node:crypto");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });
const { agreementsForSecurityPolicy } = load("src/lib/legal.ts");
const { DELIVERY_TERMS_VERSION } = load("shared/rentalAgreement.ts");
const { IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION, cardLimitForPolicy } = load("shared/rentalSecurity.ts");
const photos = load("convex/checkoutPhotos.ts");
const { claimCheckoutPhoto } = load("convex/lib/checkoutPhoto.ts");
const bookings = load("convex/bookings.ts");
const claims = load("convex/accountClaims.ts");
const { currentAdminNotification } = load("convex/adminNotifications.ts");
const accountAccess = load("convex/accountAccess.ts");
const accounts = load("convex/accounts.ts");
const accountAdmin = load("convex/accountAdmin.ts");
const adoption = load("convex/checkoutPhotoAdoption.ts");
const files = new Map(), jobs = [];
let serial = 0;
const previousAdminToken = process.env.ADMIN_TOKEN;
db.system.get = async id => files.has(id) ? { _id: id, contentType: files.get(id).type, size: files.get(id).size } : null;
const storage = {
  store: async blob => { const id = `storage-${++serial}`; files.set(id, blob); return id; },
  delete: async id => files.delete(id),
  getUrl: async id => files.has(id) ? `https://storage.example.invalid/${id}` : null,
};
const ctx = { db, storage, scheduler: { runAfter: async (...args) => jobs.push(args), runAt: async (...args) => jobs.push(args) } };
const flag = process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED;
const docs = agreementsForSecurityPolicy(IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION);
const now = Date.now();
const rentalDay = Math.floor(now / 86400000) * 86400000 + 7 * 86400000;
const signer = "Paid Renter";
const email = "photo-paid@example.invalid";
const snapshot = JSON.stringify({ format: 1, version: docs.find(doc => doc.kind === "rental-agreement").version, acceptedAt: now, signer, documents: docs.map(doc => ({ ...doc, text: { title: doc.title, updated: "November 2026", sections: [] } })), particulars: { timeZone: "Europe/London", lineItems: [] } });

(async () => {
  process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED = "true";
  const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0x01]);
  const capabilityHash = "a".repeat(64);
  const stageId = (await photos.stage.handler(ctx, { capabilityHash, email, contentType: "image/jpeg", chunks: [bytes.buffer] })).id;
  const stage = await db.get(stageId);
  const listing = put("listings", { title: "Synthetic camera", active: true, pricing: { daily: 1 }, depositAmount: 2500 });
  const { bookingId } = await bookings.createPending.handler(ctx, {
    customerEmail: email, customerName: signer, phone: "07700123456", billingAddress: "12 Example Street, London SW1A 1AA",
    fulfilment: "delivery", address: "14 Delivery Road, London SW1A 1AA", deliveryAccepted: true, pickupTime: "10:00", returnTime: "18:00",
    lineItems: [{ listingId: listing._id, title: listing.title, qty: 1, start: rentalDay, end: rentalDay, lineTotal: 1 }],
    subtotal: 1, deliveryFee: 0, depositAmount: 0, depositHoldAmount: 0, total: 1, expectedTotalDue: 1, expectedCheckoutAmountPence: 100,
    currency: "GBP", verificationProvider: "didit", accountAccessRequired: true, checkoutPhotoCapabilityHash: capabilityHash,
    checkoutPhotoProfileConsent: true, agreementName: signer, agreementRequestId: "paid-photo-fixture-booking-01",
    securityPolicyVersion: IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION,
    savedCardLimit: cardLimitForPolicy(IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION, listing.depositAmount), securityHoldConsent: true, laterChargeConsent: true, lossTheftSavedCardConsent: true,
    agreementDocs: [...docs.map(({ kind, version }) => ({ kind, version })), { kind: "delivery-disclaimer", version: DELIVERY_TERMS_VERSION }],
  });
  const booking = await db.get(bookingId);
  assert.equal(stage.bookingId, bookingId, "The booking mutation binds the staged upload atomically");
  assert.equal(booking.accountId, undefined, "An unpaid guest checkout does not bootstrap an account");
  const customer = await db.get(booking.customerId);
  assert.equal(customer.phone, "07700123456");
  assert.equal(customer.savedAddress, "12 Example Street, London SW1A 1AA");
  await bookings.bindCheckoutSession.handler(ctx, { bookingId, sessionId: "cs_photo" });
  await bookings.recordPaidCheckoutReceipt.handler(ctx, { bookingId: booking._id, sessionId: "cs_photo", paymentIntentId: "pi_photo", amountTotalPence: 100, currency: "GBP", paymentStatus: "paid", checkoutRecipientEmail: email });
  const unconsentedEmail = "no-consent@example.invalid";
  const unconsentedDocs = docs.filter(doc => doc.kind !== "privacy");
  const unconsentedBooking = put("bookings", {
    ...booking,
    _id: "bookings-no-account-consent",
    accountId: undefined,
    guestEmail: unconsentedEmail,
    checkoutRecipientEmail: unconsentedEmail,
    paidCheckoutRecipientEmail: unconsentedEmail,
    agreementDocs: unconsentedDocs.map(({ kind, version }) => ({ kind, version })),
    agreementSnapshot: JSON.stringify({ ...JSON.parse(snapshot), documents: unconsentedDocs.map(doc => ({ ...doc, text: { title: doc.title, updated: "November 2026", sections: [] } })) }),
  });
  assert.equal(await claims.ensurePaidBookingAccount(ctx, unconsentedBooking, true), null, "A paid checkout without accepted Privacy terms cannot bootstrap an account");
  assert.equal(unconsentedBooking.accountId, undefined, "Missing account consent leaves the booking as a guest rental");
  assert.equal(await db.query("accounts").withIndex("by_email", query => query.eq("email", unconsentedEmail)).unique(), null, "No account is created for a renter who did not accept the account Privacy Notice");
  assert.equal(booking.checkoutLocalStockStatus, "unknown", "A missing allocation enters stock review");
  assert.equal(booking.status, "pending_verification", "A paid stock-review booking still enters the account-bootstrap state");
  const bootstrap = jobs.find(job => String(job[1]) === "accountClaims.bootstrapPaid" && job[2].bookingId === booking._id);
  assert(bootstrap, "Paid receipt schedules account bootstrap independently of the verification email");
  booking.accountBootstrapDueAt = Date.now() - 1;
  await claims.recoverPaidBootstraps.handler(ctx, {});
  assert.equal(booking.accountBootstrapAttempts, 1, "An uncompleted bootstrap is retried after its durable due time");
  assert.equal(jobs.filter(job => String(job[1]) === "accountClaims.bootstrapPaid" && job[2].bookingId === booking._id).length, 2);
  await claims.recoverPaidBootstraps.handler(ctx, {});
  assert.equal(booking.accountBootstrapAttempts, 1, "The retry delay prevents repeated scheduling");
  assert.equal(await claims.bootstrapPaid.handler(ctx, bootstrap[2]), true);
  assert.equal(booking.accountBootstrapDueAt, undefined, "Successful bootstrap clears durable recovery");
  const guestAccount = await db.get(booking.accountId);
  assert.equal(booking.guestPhone, "07700123456", "The required phone remains on the paid guest booking");
  assert.equal(booking.billingAddress, "12 Example Street, London SW1A 1AA", "The billing address remains on the paid guest booking");
  assert.equal(booking.address, "14 Delivery Road, London SW1A 1AA", "The separate delivery destination remains on the paid guest booking");
  assert.equal(guestAccount.phone, "07700123456", "Guest checkout copies the required checkout phone to the automatically created account");
  assert.equal(guestAccount.address, "12 Example Street, London SW1A 1AA", "Guest checkout copies the billing address to the automatically created account");
  assert.notEqual(guestAccount.address, booking.address, "A one-off delivery destination is not substituted for the renter's billing/profile address");
  const exhausted = put("bookings", { accountBootstrapDueAt: Date.now() - 1, accountBootstrapAttempts: 5 });
  await claims.recoverPaidBootstraps.handler(ctx, {});
  assert.equal(exhausted.accountBootstrapDueAt, undefined, "An exhausted retry is stopped");
  assert((await db.query("admin_notifications").withIndex("by_event", query => query.eq("eventKey", `account-bootstrap:${exhausted._id}`)).first()), "Exhausted recovery alerts the team");
  const bootstrappedAccountId = booking.accountId;
  assert.equal(await claims.bootstrapPaid.handler(ctx, bootstrap[2]), true, "Repeated paid receipt jobs are idempotent");
  assert.equal(booking.accountId, bootstrappedAccountId);
  const mismatch = put("bookings", { ...booking, _id: "bookings-mismatch", accountId: undefined, guestEmail: "other@example.invalid" });
  assert.equal(await claims.bootstrapPaid.handler(ctx, { bookingId: mismatch._id }), false, "A mismatched receipt cannot bootstrap an account");
  assert.equal(mismatch.accountId, undefined);
  for (const [label, changes] of [
    ["unpaid", {checkoutPaidAt: undefined, checkoutPaymentStatus: undefined, stripePaymentIntentId: undefined}],
    ["failed", {checkoutPaymentStatus: "failed"}],
    ["wrong-recipient", {paidCheckoutRecipientEmail: "other@example.invalid"}],
    ["wrong-amount", {checkoutPaymentAmountPence: 99}],
  ]) {
    const invalid = put("bookings", { ...booking, _id: `bookings-confirmed-${label}`, accountId: undefined, status: "confirmed", ...changes });
    const linksBefore = (await db.query("account_access_links").withIndex("by_booking", query => query.eq("bookingId", invalid._id)).collect()).length;
    assert.equal(await claims.ensurePaidBookingAccount(ctx, invalid), null, `${label} confirmed status cannot bootstrap an account`);
    assert.equal(await claims.prepare.handler(ctx, { bookingId: invalid._id, secretHash: `confirmed-${label}` }), null, `${label} confirmed status cannot issue an access link`);
    assert.equal((await db.query("account_access_links").withIndex("by_booking", query => query.eq("bookingId", invalid._id)).collect()).length, linksBefore);
    assert.equal(await adoption.autoAdopt.handler(ctx, { accountId: bootstrappedAccountId, bookingId: invalid._id }), false, `${label} cannot adopt a checkout photo`);
  }
  const confirmedPaid = put("bookings", { ...booking, _id: "bookings-confirmed-paid", status: "confirmed" });
  assert.equal((await claims.ensurePaidBookingAccount(ctx, confirmedPaid))._id, bootstrappedAccountId, "An attested paid confirmed booking remains replayable");
  const mismatchAlert = await db.query("admin_notifications").withIndex("by_event", query => query.eq("eventKey", `account-bootstrap:${mismatch._id}`)).first();
  assert.match((await currentAdminNotification(ctx,mismatchAlert)).body,/paid checkout email/, "A paid receipt mismatch directs staff to the relevant evidence");
  assert.equal(await currentAdminNotification(ctx,{...mismatchAlert,bookingId:booking._id}),null,"A mismatched alert cannot redirect staff to another renter");
  await db.patch(mismatch._id,{guestEmail:booking.guestEmail,accountId:bootstrappedAccountId});
  assert.equal(await claims.bootstrapPaid.handler(ctx,{bookingId:mismatch._id}),true,"The repaired checkout can prepare the correctly linked account");
  assert.equal(await currentAdminNotification(ctx,mismatchAlert),null,"A correctly linked paid account clears the old alert");
  const missingAccount = put("bookings", { ...booking, _id: "bookings-missing-account", accountId: "accounts_missing" });
  assert.equal(await claims.bootstrapPaid.handler(ctx, { bookingId: missingAccount._id }), false);
  const missingAccountAlert = await db.query("admin_notifications").withIndex("by_event", query => query.eq("eventKey", `account-bootstrap:${missingAccount._id}`)).first();
  assert(await currentAdminNotification(ctx,missingAccountAlert), "A missing linked account is reported safely");
  await db.patch(missingAccount._id,{status:"cancelled"});
  assert.equal(await currentAdminNotification(ctx,missingAccountAlert),null,"Closed rentals cannot send an old account setup warning");
  const closed = put("bookings", { ...booking, _id: "bookings-closed", accountId: undefined, status: "returned" });
  assert.equal(await claims.bootstrapPaid.handler(ctx, { bookingId: closed._id }), false);
  assert.equal(await db.query("admin_notifications").withIndex("by_event", query => query.eq("eventKey", `account-bootstrap:${closed._id}`)).first(), null, "A stale job after closure does not alert");
  const existing = put("accounts", { email: "existing@example.invalid", normalizedEmail: "existing@example.invalid", emailVerifiedAt: now - 1000, name: "Original owner", avatarStorageId: "existing-avatar", avatarOwnedStorageId: "existing-avatar" });
  files.set("existing-avatar", new Blob(["existing"], {type:"image/png"}));
  const legacy = put("bookings", { status: "confirmed", accountId: existing._id, accountAccessRequired: true, accountAccessEmailVerifiedAt: now - 500, guestEmail: existing.email });
  assert.equal((await claims.ensurePaidBookingAccount(ctx, legacy))._id, existing._id, "Previously verified historical guest ownership remains usable without modern receipt fields");
  assert.ok(await claims.prepare.handler(ctx, { bookingId: legacy._id, secretHash: "legacy-verified" }));
  assert.equal((await claims.exchange.handler(ctx, { secretHash: "legacy-verified", sessionToken: "legacy-session" })).bookingId, legacy._id);
  const legacyUnverified = put("bookings", { ...legacy, _id: "legacy-unverified", accountAccessEmailVerifiedAt: undefined });
  assert.equal(await claims.ensurePaidBookingAccount(ctx, legacyUnverified), null, "An unverified historical email is not payment or ownership evidence");
  const conflictingLegacy = put("bookings", { ...legacy, _id: "legacy-conflicting", checkoutPaymentStatus: "failed" });
  assert.equal(await claims.ensurePaidBookingAccount(ctx, conflictingLegacy), null, "Contradictory modern receipt evidence cannot use the legacy exception");
  const creditOnly = put("bookings", { ...booking, _id: "bookings-credit-only", status: "confirmed", checkoutExpectedAmountPence: 0, checkoutPaymentAmountPence: 0, checkoutPaymentStatus: "no_payment_required", stripePaymentIntentId: undefined });
  assert.equal((await claims.ensurePaidBookingAccount(ctx, creditOnly))._id, bootstrappedAccountId, "An attested zero-payment credit checkout remains eligible");
  put("sessions", { accountId: existing._id, token: "receipt-owner", expiresAt: now + 60000 });
  const unpaidLinked = put("bookings", { ...booking, _id: "bookings-unpaid-linked", status: "confirmed", accountId: existing._id, guestEmail: existing.email, checkoutRecipientEmail: existing.email, paidCheckoutRecipientEmail: existing.email, checkoutPaidAt: undefined });
  assert.equal(await claims.prepareGuestRecovery.handler(ctx, { token: "receipt-owner", bookingId: unpaidLinked._id, secretHash: "e".repeat(64) }), null, "Recovery cannot issue a link for an unpaid linked booking");
  put("account_access_links", { accountId: existing._id, bookingId: unpaidLinked._id, secretHash: "f".repeat(64), expiresAt: now + 60000 });
  await assert.rejects(() => claims.exchange.handler(ctx, { secretHash: "f".repeat(64), sessionToken: "unpaid-session" }), /no longer valid/, "A previously issued rental link cannot grant access after payment evidence disappears");
  const existingBooking = put("bookings", { ...booking, _id: "bookings-existing", accountId: undefined, accountCreatedAtCheckout: false, guestEmail: existing.email, checkoutRecipientEmail: existing.email, paidCheckoutRecipientEmail: existing.email });
  const existingStageId = (await photos.stage.handler(ctx, { capabilityHash: "c".repeat(64), email: existing.email, contentType: "image/jpeg", chunks: [bytes.buffer] })).id;
  const existingStage = await db.get(existingStageId);
  existingBooking.status = "pending_payment";
  await claimCheckoutPhoto(ctx, { capabilityHash: "c".repeat(64), email: existing.email, bookingId: existingBooking._id, now: Date.now() });
  existingBooking.status = "pending_verification";
  assert.equal(await claims.bootstrapPaid.handler(ctx, { bookingId: existingBooking._id }), true);
  assert.equal(existingBooking.accountId, undefined, "A paid guest must prove ownership before linking an existing account");
  assert.equal(existing.name, "Original owner");
  assert(!(await accounts.myBookings.handler(ctx, { token: "receipt-owner" })).some(row => row._id === existingBooking._id),
    "A signed-in account does not see an unclaimed guest checkout sharing its email");
  assert.equal(await adoption.autoAdopt.handler(ctx, { accountId: existing._id, bookingId: existingBooking._id }), false, "An unrelated guest cannot attach a photo to an existing account");
  assert.equal(existing.avatarStorageId, "existing-avatar");
  await claims.preparePendingVerification.handler(ctx, { bookingId: existingBooking._id, secretHash: "d".repeat(64) });
  assert.equal(existingBooking.accountId, undefined, "Preparing an email link does not grant rental access");
  await claims.exchange.handler(ctx, { secretHash: "d".repeat(64), sessionToken: "existing-owner-session" });
  assert.equal(existingBooking.accountId, existing._id, "Only the email-link exchange links the rental to its existing owner");
  assert((await accounts.myBookings.handler(ctx, { token: "existing-owner-session" })).some(row => row._id === existingBooking._id),
    "The existing owner sees the claimed rental in their signed-in workspace");
  assert.equal(existingBooking.checkoutPhotoExpectedAvatarRevision, 0, "Ownership claim captures the current avatar revision");
  assert.equal(await adoption.autoAdopt.handler(ctx, { accountId: existing._id, bookingId: existingBooking._id }), false, "Even verified ownership cannot overwrite an existing profile photo");
  assert.equal(existing.avatarStorageId, "existing-avatar");
  delete existing.avatarStorageId; delete existing.avatarOwnedStorageId;
  existing.avatarUploadRevision = 1;
  await claims.ensurePaidBookingAccount(ctx, existingBooking, true);
  assert.equal(existingBooking.checkoutPhotoExpectedAvatarRevision, 0, "A retry must not reset the revision fence");
  assert.equal(await adoption.autoAdopt.handler(ctx, { accountId: existing._id, bookingId: existingBooking._id }), false, "A later explicit avatar removal cannot be undone by delayed adoption");
  existing.avatarUploadRevision = 0;
  assert.equal(await adoption.autoAdopt.handler(ctx, { accountId: existing._id, bookingId: existingBooking._id }), true, "A verified existing owner without a photo receives the checkout photo");
  assert.equal(existing.avatarStorageId, existingStage.storageId);
  const secret = randomBytes(32).toString("base64url");
  const secretHash = createHash("sha256").update(secret).digest("hex");
  await claims.preparePendingVerification.handler(ctx, { bookingId: booking._id, secretHash });
  const account = await db.get(booking.accountId);
  assert.equal(booking.checkoutPhotoExpectedAvatarRevision, 0, "New guest account bootstrap fences later avatar changes");
  assert(account && account.emailVerificationRequired === true, `Paid bootstrap does not authenticate an unverified email: ${JSON.stringify(booking)}`);
  assert.equal(account.avatarStorageId, undefined, "The photo is not attached before email ownership verification");
  const bootstrapJob = jobs.find(job => String(job[1]) === "checkoutPhotoAdoption.autoAdopt" && job[2].bookingId === booking._id);
  assert(bootstrapJob, "The paid bootstrap schedules adoption safely");
  assert.equal(await adoption.autoAdopt.handler(ctx, bootstrapJob[2]), false, "The pre-verification job cannot attach the photo");
  booking.status = "returned"; booking.returnedAt = Date.now() - 1000;
  stage.expiresAt = Date.now() - 1;
  await photos.expire.handler(ctx, { id: stage._id, storageId: stage.storageId });
  assert(stage.cleanupDueAt > Date.now() + 88 * 86400000, "An unverified closed rental is deferred until its retention deadline");
  const exchangeContext = { runMutation: async (method, args) => {
    assert.equal(method, "accountClaims.exchange");
    return claims.exchange.handler(ctx, args);
  } };
  const access = await accountAccess.exchange.handler(exchangeContext, { secret });
  assert.equal(access.bookingId, booking._id);
  assert(account.emailVerifiedAt, "Access-link exchange proves email ownership");
  assert((await accounts.myBookings.handler(ctx, { token: access.token })).some(row => row._id === booking._id),
    "The new renter can load the checkout booking with the session returned by the public action");
  const accountProfile = await accounts.me.handler(ctx, { token: access.token });
  assert.equal(accountProfile.phone, "07700123456", "The verified guest account profile displays the phone collected at checkout");
  assert.equal(accountProfile.address, "12 Example Street, London SW1A 1AA", "The verified guest account profile displays the billing address collected at checkout");
  const existingVerifiedAccount = put("accounts", { email: "verified-existing@example.invalid", normalizedEmail: "verified-existing@example.invalid", name: "Saved profile name", emailVerifiedAt: Date.now() - 1000, emailVerificationRequired: false, phone: "", address: "Saved profile address" });
  const existingAccountBooking = put("bookings", { status: "confirmed", accountId: existingVerifiedAccount._id, accountAccessRequired: false, guestEmail: existingVerifiedAccount.email, guestName: "Checkout name", guestPhone: "07700987654", billingAddress: "New checkout address, London SW1A 1AA", checkoutPaidAt: Date.now() - 2000, paidConfirmedAt: Date.now() - 1000, checkoutPaymentStatus: "paid", checkoutPaymentCurrency: "GBP", currency: "GBP", checkoutExpectedAmountPence: 5000, checkoutPaymentAmountPence: 5000, stripePaymentIntentId: "pi-existing-contact" });
  const existingAccountConfirmation = await bookings.confirm.handler(ctx, { bookingId: existingAccountBooking._id, paymentIntentId: "pi-existing-contact" });
  assert.equal(existingAccountConfirmation.already, true, "The confirmed-rental retry runs the existing-account confirmation bootstrap");
  assert.equal(existingVerifiedAccount.phone, "07700987654", "Confirmation fills the existing verified account's blank phone from its paid checkout");
  assert.equal(existingVerifiedAccount.address, "Saved profile address", "Confirmation preserves a nonblank address rather than replacing it with a checkout value");
  assert.equal(existingVerifiedAccount.name, "Saved profile name", "Checkout contact recovery never replaces the renter's profile name");
  const secondVerifiedAccount = put("accounts", { email: "verified-second@example.invalid", normalizedEmail: "verified-second@example.invalid", name: "Second profile", emailVerifiedAt: Date.now() - 1000, emailVerificationRequired: false, phone: "+44 7000 111222", address: "" });
  const secondAccountBooking = put("bookings", { status: "confirmed", accountId: secondVerifiedAccount._id, accountAccessRequired: false, guestEmail: secondVerifiedAccount.email, guestPhone: "+44 7000 999888", billingAddress: "Second checkout address, London SW1A 1AA", checkoutPaidAt: Date.now() - 2000, paidConfirmedAt: Date.now() - 1000, checkoutPaymentStatus: "paid", checkoutPaymentCurrency: "GBP", currency: "GBP", checkoutExpectedAmountPence: 5000, checkoutPaymentAmountPence: 5000, stripePaymentIntentId: "pi-second-contact" });
  await bookings.confirm.handler(ctx, { bookingId: secondAccountBooking._id, paymentIntentId: "pi-second-contact" });
  assert.equal(secondVerifiedAccount.phone, "+44 7000 111222", "Confirmation preserves a renter-entered phone");
  assert.equal(secondVerifiedAccount.address, "Second checkout address, London SW1A 1AA", "Confirmation fills an existing verified account's blank address from its paid checkout");
  const adminToken = "a".repeat(64);
  process.env.ADMIN_TOKEN = adminToken;
  const verifiedGuestAdminDetail = await accountAdmin.detail.handler(ctx, { token: adminToken, accountId: guestAccount._id });
  assert.equal(verifiedGuestAdminDetail.phone, "07700123456", "Admin profile reads the new guest's phone after email verification");
  assert.equal(verifiedGuestAdminDetail.address, "12 Example Street, London SW1A 1AA", "Admin profile reads the saved billing address after email verification");
  const verifiedGuestAdminRental = verifiedGuestAdminDetail.rentals.find(row => row.id === booking._id);
  assert.equal(verifiedGuestAdminRental?.phone, "07700123456", "Admin rental history reads the paid booking phone");
  assert.equal(verifiedGuestAdminRental?.address, "12 Example Street, London SW1A 1AA", "Admin rental history keeps billing contact separate from the one-off delivery destination");
  const adminDetail = await accountAdmin.detail.handler(ctx, { token: adminToken, accountId: existingVerifiedAccount._id });
  assert.equal(adminDetail.phone, "07700987654", "Admin account detail exposes the saved phone");
  assert.equal(adminDetail.address, "Saved profile address", "Admin account detail exposes the saved address");
  const legacyContactAccount = put("accounts", { email: "legacy-contact@example.invalid", normalizedEmail: "legacy-contact@example.invalid", name: "Legacy Contact", phone: "", address: "" });
  const legacyContactCustomer = put("customers", { email: legacyContactAccount.email, phone: "020 7946 0123", savedAddress: "44 Example Road, London SW1A 1AA" });
  const legacyContactBooking = put("bookings", { accountId: legacyContactAccount._id, customerId: legacyContactCustomer._id, guestEmail: legacyContactAccount.email, status: "confirmed", lineItems: [{ title: "Legacy camera", listingId: "missing-listing-for-contact-fixture", qty: 1, start: Date.now() + 86400000, end: Date.now() + 172800000 }], total: 25 });
  const legacyAdminDetail = await accountAdmin.detail.handler(ctx, { token: adminToken, accountId: legacyContactAccount._id });
  assert.equal(legacyAdminDetail.rentals.find(row => row.id === legacyContactBooking._id)?.phone, "020 7946 0123", "Admin rental projection falls back to the matching guest-checkout customer phone when a legacy booking omitted it");
  assert.equal(legacyAdminDetail.rentals.find(row => row.id === legacyContactBooking._id)?.address, "44 Example Road, London SW1A 1AA", "Admin rental projection falls back to the matching guest-checkout billing address when a legacy booking omitted it");
  const unlinkedLegacyAccount = put("accounts", { email: "unlinked-legacy@example.invalid", normalizedEmail: "unlinked-legacy@example.invalid", name: "Unlinked Legacy", phone: "", address: "" });
  put("customers", { email: unlinkedLegacyAccount.email, phone: "020 7946 0999", savedAddress: "45 Legacy Road, London SW1A 1AA" });
  const unlinkedLegacyBooking = put("bookings", { accountId: unlinkedLegacyAccount._id, guestEmail: unlinkedLegacyAccount.email, status: "confirmed", lineItems: [{ title: "Older lens", listingId: "missing-listing-for-unlinked-contact-fixture", qty: 1, start: Date.now() + 86400000, end: Date.now() + 172800000 }], total: 25 });
  const unlinkedLegacyDetail = await accountAdmin.detail.handler(ctx, { token: adminToken, accountId: unlinkedLegacyAccount._id });
  assert.equal(unlinkedLegacyDetail.phone, "020 7946 0999", "Admin profile recovers the phone from the same-email customer row when a legacy account and booking omitted it");
  assert.equal(unlinkedLegacyDetail.address, "45 Legacy Road, London SW1A 1AA", "Admin profile recovers the address from the same-email customer row when a legacy account and booking omitted it");
  assert.equal(unlinkedLegacyDetail.rentals.find(row => row.id === unlinkedLegacyBooking._id)?.phone, "020 7946 0999", "Admin rental history resolves the matching customer contact without a legacy customerId");
  assert.equal(unlinkedLegacyDetail.rentals.find(row => row.id === unlinkedLegacyBooking._id)?.address, "45 Legacy Road, London SW1A 1AA", "Admin rental history resolves the matching customer address without a legacy customerId");
  assert(stage.cleanupDueAt <= Date.now() + 86400000, "Verified ownership wakes retry even if earlier cleanup was deferred for 90 days");
  const adoptionJob = jobs.filter(job => String(job[1]) === "checkoutPhotoAdoption.autoAdopt" && job[2].bookingId === booking._id).at(-1);
  assert(adoptionJob, "Verified access schedules adoption");
  assert.equal(await adoption.autoAdopt.handler(ctx, adoptionJob[2]), true);
  assert.equal(account.avatarStorageId, stage.storageId);
  assert.equal(account.avatarOwnedStorageId, stage.storageId);
  assert(files.has(stage.storageId));
  assert.equal((await accounts.me.handler(ctx, { token: access.token })).avatarUrl, `https://storage.example.invalid/${stage.storageId}`, "The renter profile displays the separately stored checkout photo after email ownership is verified");
  const adminDirectory = await accountAdmin.search.handler(ctx, { token: adminToken, email });
  assert.equal(adminDirectory.items.find(row => row.id === account._id)?.avatarUrl, `https://storage.example.invalid/${stage.storageId}`, "The admin customer directory displays the renter-owned checkout photo after email verification");
  assert.equal(await adoption.autoAdopt.handler(ctx, adoptionJob[2]), false, "A duplicate job cannot replace the avatar");
  await assert.rejects(() => accountAccess.exchange.handler(exchangeContext, { secret }), /already been used|expired/i);
  console.log("PASS synthetic paid checkout photo: staged claim, paid receipt, account bootstrap, verified access and idempotent adoption.");
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => { if (flag === undefined) delete process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED; else process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED = flag; if (previousAdminToken === undefined) delete process.env.ADMIN_TOKEN; else process.env.ADMIN_TOKEN = previousAdminToken; });
