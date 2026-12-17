const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

const { claimCheckoutPhoto } = load("convex/lib/checkoutPhoto.ts");
const { canReuseCheckoutPhotoStage, checkoutPhotoStageExpiry } = load("src/lib/checkoutPhotoStage.ts");
const now = 2_000_000;
const files = new Set(["photo-valid", "photo-expired", "photo-missing-booking", "photo-spoof", "photo-missing", "photo-paid", "photo-new-attempt"]);
db.system.get = async id => files.has(id) ? { _id: id } : null;
const ctx = { db, storage: { get: async id => files.has(id) ? new Blob(["image"]) : null } };
const hash = character => character.repeat(64);
const booking = put("bookings", { guestEmail: "renter@example.invalid", status: "pending_payment" });
const otherBooking = put("bookings", { guestEmail: "renter@example.invalid", status: "pending_payment" });
const otherEmailBooking = put("bookings", { guestEmail: "other@example.invalid", status: "pending_payment" });
const verifiedAccount = put("accounts", { email: "renter@example.invalid", emailVerifiedAt: now - 1000, avatarStorageId: "owned-avatar", avatarOwnedStorageId: "owned-avatar" });
const stage = (character, storageId, expiresAt = now + 60_000) => put("checkout_profile_photos", {
  capabilityHash: hash(character), email: "renter@example.invalid", storageId, expiresAt,
});
const args = (capabilityHash, bookingId = booking._id, email = "renter@example.invalid", time = now) => ({ capabilityHash, email, bookingId, now: time });

(async () => {
  const valid = stage("a", "photo-valid");
  const expired = stage("b", "photo-expired", now - 1);
  const noBooking = stage("c", "photo-missing-booking");
  const spoof = stage("d", "photo-spoof");
  const missing = stage("e", "photo-missing");
  const paid = stage("f", "photo-paid");

  await assert.rejects(() => claimCheckoutPhoto(ctx, args(hash("z"))), "Unknown capabilities cannot bind a photo");
  await assert.rejects(() => claimCheckoutPhoto(ctx, args("invalid")), "Malformed capability hashes cannot bind a photo");
  await assert.rejects(() => claimCheckoutPhoto(ctx, args(expired.capabilityHash)), "An unbound expired stage cannot be claimed");
  await assert.rejects(() => claimCheckoutPhoto(ctx, args(noBooking.capabilityHash, "bookings-absent")), "A missing booking cannot claim a staged photo");
  await assert.rejects(() => claimCheckoutPhoto(ctx, args(spoof.capabilityHash, otherEmailBooking._id)), "A different booking email cannot claim the stage");
  await assert.rejects(() => claimCheckoutPhoto(ctx, args(spoof.capabilityHash, booking._id, "other@example.invalid")), "An arbitrary caller email cannot claim the stage");
  assert.equal(spoof.bookingId, undefined, "Rejected claims leave the stage unbound");
  files.delete("photo-missing");
  await assert.rejects(() => claimCheckoutPhoto(ctx, args(missing.capabilityHash)), "Missing storage bytes must not count as a valid photo");
  assert.equal(missing.bookingId, undefined);

  assert.equal(await claimCheckoutPhoto(ctx, args(valid.capabilityHash, booking._id, "RENTER@example.invalid")), valid._id, "The matching booking can bind its stage");
  assert.equal(valid.bookingId, booking._id);
  assert.equal(verifiedAccount.avatarStorageId, "owned-avatar", "Staging cannot overwrite an existing verified account's profile photo");
  booking.status = "confirmed";
  assert.equal(await claimCheckoutPhoto(ctx, args(valid.capabilityHash, booking._id, "renter@example.invalid", now + 120_000)), valid._id, "Identical booking replay survives stage expiry");
  await assert.rejects(() => claimCheckoutPhoto(ctx, args(paid.capabilityHash)), "A new stage cannot be attached retroactively to a paid booking");
  assert.equal(booking.status, "confirmed", "A rejected photo cannot alter an already-paid booking");
  await assert.rejects(() => claimCheckoutPhoto(ctx, args(valid.capabilityHash, otherBooking._id)), "The same photo cannot be rebound to another booking");
  assert.equal(valid.bookingId, booking._id, "Cross-booking attempts cannot change the original binding");
  const selectedPhoto = {};
  const cache = { photo: selectedPhoto, email: "renter@example.invalid", attempt: "old-attempt", capability: "old-capability", expiresAt: now + 60_000 };
  assert.equal(canReuseCheckoutPhotoStage(cache, selectedPhoto, cache.email, "old-attempt", now), true, "Retrying an unchanged attempt preserves its unexpired idempotent capability");
  assert.equal(canReuseCheckoutPhotoStage(cache, selectedPhoto, cache.email, "new-attempt"), false, "Fresh acceptance reuploads the photo instead of trying to bind the old booking's stage");
  assert.equal(canReuseCheckoutPhotoStage(cache, selectedPhoto, "other@example.invalid", "old-attempt"), false, "A changed email cannot reuse the stage");
  assert.equal(canReuseCheckoutPhotoStage(cache, {}, cache.email, "old-attempt"), false, "A changed file cannot reuse the stage");
  assert.equal(canReuseCheckoutPhotoStage(cache, selectedPhoto, cache.email, "old-attempt", cache.expiresAt), false, "A selected photo is uploaded again instead of reusing an expired server capability");
  assert.equal(canReuseCheckoutPhotoStage({ ...cache, expiresAt: now + 2_000 }, selectedPhoto, cache.email, "old-attempt", now), false, "A capability inside the clock-skew safety margin is refreshed early");
  assert.equal(checkoutPhotoStageExpiry(now + 20_000, now), now + 20_000, "An exact server expiry is preserved");
  assert.equal(checkoutPhotoStageExpiry(undefined, now), now + 23 * 60 * 60_000, "Older servers get a conservative reuse window shorter than the 24-hour stage TTL");
  assert.equal(checkoutPhotoStageExpiry(now - 1, now), now, "An explicitly expired capability is rejected instead of extending its lifetime");
  const fresh = stage("0", "photo-new-attempt");
  assert.equal(await claimCheckoutPhoto(ctx, args(fresh.capabilityHash, otherBooking._id)), fresh._id, "A newly staged copy can be claimed by the fresh booking");
  assert.equal(fresh.bookingId, otherBooking._id);
  booking.guestEmail = "changed@example.invalid";
  await assert.rejects(() => claimCheckoutPhoto(ctx, args(valid.capabilityHash)), "A changed booking email invalidates the old capability");
  booking.guestEmail = "renter@example.invalid";
  files.delete("photo-valid");
  await assert.rejects(() => claimCheckoutPhoto(ctx, args(valid.capabilityHash)), "Replay fails closed if the underlying photo disappeared");
  assert.equal(valid.bookingId, booking._id, "A missing file must not rewrite the existing booking binding");
  assert.equal(booking.status, "confirmed", "A missing file or failed replay cannot change paid booking state");
  console.log("PASS staged checkout photo: capability, email and booking ownership, expiry, replay and missing storage.");
})().catch(error => { console.error(error); process.exitCode = 1; });
