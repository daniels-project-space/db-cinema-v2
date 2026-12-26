const assert = require("node:assert/strict");
const { createHash, randomBytes } = require("node:crypto");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
put("normalized_account_email_migrations", { key: "accounts-v1", complete: true });

const photos = load("convex/checkoutPhotos.ts");
const bookings = load("convex/bookings.ts");
const claims = load("convex/accountClaims.ts");
const accounts = load("convex/accounts.ts");
const accountAdmin = load("convex/accountAdmin.ts");
const adoption = load("convex/checkoutPhotoAdoption.ts");
const { agreementsForSecurityPolicy } = load("src/lib/legal.ts");
const { DELIVERY_TERMS_VERSION } = load("shared/rentalAgreement.ts");
const { currentRentalSecurityPolicy, cardLimitForPolicy } = load("shared/rentalSecurity.ts");

const now = Date.now();
const londonDay = Math.floor(now / 86_400_000) * 86_400_000;
const start = londonDay + 7 * 86_400_000;
const email = "guest-profile-flow@example.invalid";
const name = "Synthetic Guest Renter";
const phone = "+44 7700 900123";
const billingAddress = "12 Example Street, London SW1A 1AA";
const deliveryAddress = "14 Delivery Road, London SW1A 1AA";
const files = new Map();
const jobs = [];
let storageSequence = 0;
const ctx = {
  db,
  storage: {
    store: async blob => { const id = `synthetic-checkout-avatar-${++storageSequence}`; files.set(id, blob); return id; },
    delete: async id => files.delete(id),
    getUrl: async id => files.has(id) ? `https://storage.example.invalid/${id}` : null,
  },
  scheduler: {
    runAfter: async (...args) => jobs.push(args),
    runAt: async (...args) => jobs.push(args),
  },
};

db.system.get = async id => {
  const blob = files.get(id);
  return blob ? { _id: id, contentType: blob.type, size: blob.size } : null;
};

(async () => {
  process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED = "true";
  // Synthetic checkout file upload; no real user image or external storage.
  const rawCapability = randomBytes(32).toString("base64url");
  const capabilityHash = createHash("sha256").update(rawCapability).digest("hex");
  const photoBytes = Uint8Array.from([0xff, 0xd8, 0xff, 0x01]);
  const stagedPhotoId = (await photos.stage.handler(ctx, {
    capabilityHash,
    email,
    contentType: "image/jpeg",
    chunks: [photoBytes.buffer],
  })).id;
  const stage = await db.get(stagedPhotoId);
  assert(stage && files.has(stage.storageId), "Checkout stores the uploaded profile photo before payment");

  const listing = put("listings", { title: "Synthetic FX3 body", active: true, depositAmount: 2500, pricing: { daily: 100 } });
  const securityPolicyVersion = currentRentalSecurityPolicy(process.env);
  const savedCardLimit = cardLimitForPolicy(securityPolicyVersion, listing.depositAmount);
  const requestId = "synthetic-guest-profile-checkout-0001";
  const checkout = await bookings.createPending.handler(ctx, {
    customerEmail: email,
    customerName: name,
    phone,
    billingAddress,
    billingPostcode: "SW1A 1AA",
    fulfilment: "delivery",
    address: deliveryAddress,
    pickupTime: "10:00",
    returnTime: "18:00",
    lineItems: [{ listingId: listing._id, title: listing.title, qty: 1, start, end: start + 86_400_000, lineTotal: 100 }],
    subtotal: 100,
    deliveryFee: 0,
    depositAmount: 0,
    depositHoldAmount: 0,
    securityPolicyVersion,
    savedCardLimit,
    total: 100,
    expectedTotalDue: 100,
    currency: "GBP",
    accountAccessRequired: true,
    agreementName: name,
    agreementDocs: [...agreementsForSecurityPolicy(securityPolicyVersion, process.env.CANCELLATION_PROTECTION_POLICY_ENABLED === "true"), { kind: "delivery-disclaimer", version: DELIVERY_TERMS_VERSION }],
    securityHoldConsent: true,
    laterChargeConsent: true, lossTheftSavedCardConsent: true,
    deliveryAccepted: true,
    agreementRequestId: requestId,
    checkoutPhotoCapabilityHash: capabilityHash,
    checkoutPhotoProfileConsent: true,
  });
  const booking = await db.get(checkout.bookingId);
  assert(booking, "Guest checkout creates the pending rental");
  assert.equal(booking.guestEmail, email);
  assert.equal(booking.guestName, name);
  assert.equal(booking.guestPhone, phone, "Required phone is recorded on the rental");
  assert.equal(booking.billingAddress, billingAddress, "Billing/profile address is distinct from a delivery destination");
  assert.equal(booking.address, deliveryAddress, "The one-off delivery address stays on the rental");
  assert.equal(booking.checkoutPhotoAutoAdopt, true, "Accepted guest checkout consent enables photo adoption after ownership proof");
  assert.equal(stage.bookingId, booking._id, "The checkout photo is bound atomically to the guest rental");

  // Replace only the payment provider boundary with a synthetic paid receipt.
  booking.stripeCheckoutSessionId = "cs_synthetic_guest_profile";
  const paid = await bookings.recordPaidCheckoutReceipt.handler(ctx, {
    bookingId: booking._id,
    sessionId: booking.stripeCheckoutSessionId,
    paymentIntentId: "pi_synthetic_guest_profile",
    amountTotalPence: booking.checkoutExpectedAmountPence,
    currency: "GBP",
    paymentStatus: "paid",
    checkoutRecipientEmail: email,
  });
  assert.equal(paid?.recorded, true, "The receipt is accepted against the pending booking");
  const bootstrap = jobs.find(job => String(job[1]) === "accountClaims.bootstrapPaid" && job[2]?.bookingId === booking._id);
  assert(bootstrap, "The paid checkout queues automatic account creation");
  assert.equal(await claims.bootstrapPaid.handler(ctx, bootstrap[2]), true, "Paid guest checkout creates the account");
  const account = await db.get(booking.accountId);
  assert(account && account.emailVerificationRequired === true && !account.emailVerifiedAt, "The new account remains unverified until the renter proves mailbox ownership");
  assert.equal(account.name, name);
  assert.equal(account.phone, phone);
  assert.equal(account.address, billingAddress);
  assert.equal(account.accountTermsVersion, booking.agreementDocs.find(doc => doc.kind === "terms")?.version, "Automatic account setup retains the accepted terms version");
  assert.equal(account.accountTermsAcceptedAt, booking.agreementSignedAt, "Automatic setup uses the checkout's recorded consent time");
  assert.equal(account.privacyNoticeVersion, booking.agreementDocs.find(doc => doc.kind === "privacy")?.version, "Account setup preserves the accepted privacy-notice version");
  assert.equal(account.privacyNoticeAcknowledgedAt, booking.agreementSignedAt, "Account setup records the privacy acknowledgment time");
  assert.equal(account.avatarStorageId, undefined, "The staged photo is not exposed before email ownership is proven");

  // Deterministic one-time link fixture: no email provider is invoked.
  const secretHash = "c".repeat(64);
  const accessClaim = await claims.preparePendingVerification.handler(ctx, { bookingId: booking._id, secretHash });
  assert(accessClaim, "A verified-payment booking can prepare a one-time email sign-in claim");
  const access = await claims.exchange.handler(ctx, { secretHash, sessionToken: "synthetic-guest-profile-session" });
  assert.equal(access.bookingId, booking._id);
  assert.equal((await db.get(account._id)).emailVerificationRequired, false, "Exchanging the one-time link verifies the email");
  assert(Number.isSafeInteger((await db.get(account._id)).emailVerifiedAt), "Email confirmation makes the seeded account ready to sign in");
  assert.equal((await db.get(booking._id)).accountId, account._id, "The email owner is linked to their rental");
  assert.equal((await db.get(account._id)).avatarStorageId, undefined, "Email proof alone does not substitute a verification portrait into the profile");

  const adoptionJob = jobs.filter(job => String(job[1]) === "checkoutPhotoAdoption.autoAdopt" && job[2]?.bookingId === booking._id).at(-1);
  assert(adoptionJob, "Email ownership queues the checkout photo adoption");
  assert.equal(await adoption.autoAdopt.handler(ctx, adoptionJob[2]), true, "Verified ownership attaches the checkout photo to the account");
  assert.equal((await db.get(account._id)).avatarStorageId, stage.storageId, "The avatar is exactly the renter-uploaded checkout profile photo, never a verification portrait");
  const renterProfile = await accounts.me.handler(ctx, { token: access.token });
  assert.equal(renterProfile.name, name);
  assert.equal(renterProfile.phone, phone);
  assert.equal(renterProfile.address, billingAddress);
  assert.equal(renterProfile.avatarUrl, `https://storage.example.invalid/${stage.storageId}`, "Renter profile displays the uploaded checkout photo after verification");

  const previousAdminToken = process.env.ADMIN_TOKEN;
  const adminToken = "d".repeat(64);
  process.env.ADMIN_TOKEN = adminToken;
  try {
    const adminProfile = await accountAdmin.detail.handler(ctx, { token: adminToken, accountId: account._id });
    assert.equal(adminProfile.name, name);
    assert.equal(adminProfile.phone, phone);
    assert.equal(adminProfile.address, billingAddress);
    const adminRental = adminProfile.rentals.find(row => row.id === booking._id);
    assert.equal(adminRental?.phone, phone);
    assert.equal(adminRental?.address, billingAddress);
    const directory = await accountAdmin.search.handler(ctx, { token: adminToken, email });
    assert.equal(directory.items.find(row => row.id === account._id)?.avatarUrl, renterProfile.avatarUrl, "Admin customer directory displays the same renter-owned photo");
  } finally {
    if (previousAdminToken === undefined) delete process.env.ADMIN_TOKEN;
    else process.env.ADMIN_TOKEN = previousAdminToken;
  }

  console.log("PASS synthetic guest checkout: pending booking, paid bootstrap, email-link verification/sign-in, and matching renter/admin profile contacts and photo.");
})().catch(error => { console.error(error); process.exitCode = 1; });
