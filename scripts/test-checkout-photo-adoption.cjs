const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const adoption = load("convex/checkoutPhotoAdoption.ts");
const accounts = load("convex/accounts.ts");
const accountAdmin = load("convex/accountAdmin.ts");
process.env.ADMIN_TOKEN = "fixture-admin";
const now = Date.now();
const owner = put("accounts", { email: "owner@example.invalid", emailVerifiedAt: now - 1000 });
const stranger = put("accounts", { email: "stranger@example.invalid", emailVerifiedAt: now - 1000 });
put("sessions", { token: "owner-token", accountId: owner._id, expiresAt: now + 60000 });
put("sessions", { token: "stranger-token", accountId: stranger._id, expiresAt: now + 60000 });
const booking = put("bookings", { accountId: owner._id, accountAccessRequired: true, accountAccessEmailVerifiedAt: now - 1000, accountCreatedAtCheckout: true, guestEmail: owner.email, paidCheckoutRecipientEmail: owner.email, checkoutPaidAt: now - 1000, stripeCheckoutSessionId: "cs_paid", stripePaymentIntentId: "pi_paid", checkoutPaymentStatus: "paid", checkoutExpectedAmountPence: 1000, checkoutPaymentAmountPence: 1000, checkoutPaymentCurrency: "gbp", currency: "GBP" });
const photo = put("checkout_profile_photos", { capabilityHash: "a".repeat(64), email: owner.email, bookingId: booking._id, storageId: "photo-storage", contentType: "image/png", size: 12, expiresAt: now + 1000 });
const files = new Map([[photo.storageId, { contentType: photo.contentType, size: photo.size }]]);
db.system.get = async id => files.get(id) ?? null;
const ctx = { db, storage: {
  delete: async id => files.delete(id),
  getUrl: async id => files.has(id) ? `https://fixture-storage.invalid/avatar/${id}` : null,
} };

(async () => {
  assert.equal(await adoption.preview.handler(ctx, { token: "stranger-token", bookingId: booking._id }), null, "Another account cannot preview a checkout photo");
  assert.equal(await adoption.preview.handler(ctx, { token: "owner-token", bookingId: booking._id }).then(result => result.storageId), photo.storageId);
  owner.email = " Owner@Example.Invalid ";
  assert.equal((await adoption.preview.handler(ctx, { token: "owner-token", bookingId: booking._id }))?.storageId, photo.storageId,
    "A verified legacy account can preview its staged photo through the canonical checkout email");
  owner.email = "different@example.invalid";
  assert.equal(await adoption.preview.handler(ctx, { token: "owner-token", bookingId: booking._id }), null,
    "Even a linked account cannot preview a staged photo for a different verified email");
  owner.email = photo.email;
  booking.checkoutPaymentAmountPence = 999;
  assert.equal(await adoption.preview.handler(ctx, { token: "owner-token", bookingId: booking._id }), null, "Unmatched payment evidence cannot reveal a photo");
  booking.checkoutPaymentAmountPence = 1000;
  const provider = fs.readFileSync(path.join(__dirname, "../src/components/account/AccountProvider.tsx"), "utf8");
  assert.match(provider, /\{token && meRes && <Fragment key=\{sessionGeneration\}>\s*<PendingCheckoutPhoto token=\{token\}/, "Authenticated accounts can resolve an existing pending photo even after checkout policy changes");
  assert.doesNotMatch(provider, /key=\{token\}/, "Account credentials must not become React keys or appear in React warnings");
  const previous = process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED;
  process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED = "true";
  assert.equal(await adoption.adoptCheckoutPhotoAfterOwnership(ctx, owner._id, booking._id), false, "Enabling the new policy cannot auto-adopt a legacy optional upload");
  booking.checkoutPhotoAutoAdopt = true;
  assert.equal(await adoption.adoptCheckoutPhotoAfterOwnership(ctx, owner._id, booking._id), false, "Legacy automatic-adoption flags cannot replace explicit profile consent");
  booking.checkoutPhotoProfileConsent = true;
  booking.accountCreatedAtCheckout = false;
  process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED = "false";
  assert.equal((await adoption.pending.handler(ctx, { token: "owner-token" })).bookingId, booking._id, "A pending photo remains available after the checkout policy is disabled");
  owner.avatarStorageId = "existing"; owner.avatarOwnedStorageId = "existing"; files.set("existing", { contentType: "image/png", size: 12 });
  assert.equal(await adoption.adoptCheckoutPhotoAfterOwnership(ctx, owner._id, booking._id), false, "Existing uploaded photos cannot be overwritten");
  files.delete("existing");
  assert.equal((await adoption.pending.handler(ctx, { token: "owner-token" })).bookingId, booking._id, "A missing prior avatar does not hide the staged photo");
  delete owner.avatarStorageId; delete owner.avatarOwnedStorageId;
  booking.accountAccessEmailVerifiedAt = undefined;
  assert.equal(await adoption.adoptCheckoutPhotoAfterOwnership(ctx, owner._id, booking._id), false, "Verified email alone does not prove guest rental ownership");
  booking.accountAccessEmailVerifiedAt = now - 1000;
  owner.email = " Owner@Example.Invalid ";
  assert.equal(await adoption.adoptCheckoutPhotoAfterOwnership(ctx, owner._id, booking._id), true, "An existing legacy account adopts a guest checkout photo after rental ownership is verified");
  owner.email = photo.email;
  assert.equal(owner.avatarStorageId, photo.storageId); assert.equal(owner.avatarOwnedStorageId, photo.storageId);
  const expectedAvatarUrl = `https://fixture-storage.invalid/avatar/${photo.storageId}`;
  const renterProfile = await accounts.me.handler(ctx, { token: "owner-token" });
  assert.equal(renterProfile.avatarUrl, expectedAvatarUrl, "The verified renter profile resolves the adopted checkout photo from owned storage");
  const adminDirectory = await accountAdmin.search.handler(ctx, { token: "fixture-admin", email: owner.email });
  assert.equal(adminDirectory.items[0]?.avatarUrl, expectedAvatarUrl, "The authorized admin customer directory resolves the same owned checkout photo");
  assert.equal((await accountAdmin.search.handler(ctx, { token: "owner-token", email: owner.email })).items.length, 0,
    "A renter token cannot read the admin avatar directory");
  owner.avatarOwnedStorageId = "another-account-storage";
  assert.equal((await accounts.me.handler(ctx, { token: "owner-token" })).avatarUrl, null,
    "The renter profile does not expose a storage object without matching ownership");
  assert.equal((await accountAdmin.search.handler(ctx, { token: "fixture-admin", email: owner.email })).items[0]?.avatarUrl, null,
    "The admin directory does not expose a storage object without matching ownership");
  owner.avatarOwnedStorageId = photo.storageId;
  assert.equal(await adoption.adoptCheckoutPhotoAfterOwnership(ctx, owner._id, booking._id), false, "Adoption replay is harmless");
  assert.equal(await db.get(photo._id), null, "Adopted stage is consumed while the owned file remains");
  assert(files.has(photo.storageId));
  if (previous === undefined) delete process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED; else process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED = previous;
  console.log("PASS checkout photo adoption: verified paid ownership, no overwrite, privacy and replay.");
})().catch(error => { console.error(error); process.exitCode = 1; });
