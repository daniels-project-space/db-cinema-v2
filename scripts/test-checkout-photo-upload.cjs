const assert = require("node:assert/strict");
const { createHash, webcrypto } = require("node:crypto");
const { load, db, tables, put, setMock } = require("./lib/rentalTestHarness.cjs");
globalThis.crypto ??= webcrypto;
const routes = [];
setMock("convex/server", { ...require("convex/server"), httpRouter: () => ({ route: route => routes.push(route) }) });
load("convex/http.ts");
const photos = load("convex/checkoutPhotos.ts");
const endpoint = routes.find(route => route.path === "/checkout-profile-photo" && route.method === "POST").handler;
const previewEndpoint = routes.find(route => route.path === "/checkout-profile-photo-preview" && route.method === "POST").handler;
const files = new Map(), scheduled = [];
let serial = 0, failDelete = false;
db.system.get = async id => files.has(id) ? { _id: id, contentType: files.get(id).type, size: files.get(id).size } : null;
const storage = {
  store: async blob => { const id = `photo-${++serial}`; files.set(id, blob); return id; },
  delete: async id => { if (failDelete) throw Error("temporary failure"); files.delete(id); },
};
const inner = { db, storage, scheduler: { runAt: async (...args) => scheduled.push(args), runAfter: async (...args) => scheduled.push(args) } };
const context = { runMutation: async (ref, args) => photos[String(ref).split(".").pop()].handler(inner, args) };
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0x01]);
const request = (email, body = jpeg, type = "image/jpeg", origin = "https://dbcinemarentals.com") => new Request("https://fixture.convex.site/checkout-profile-photo", {
  method: "POST", headers: { Origin: origin, "X-Checkout-Email": email, "Content-Type": type }, body,
});
const digest = value => createHash("sha256").update(value).digest("hex");

(async () => {
  assert.equal((await endpoint(context, request("renter@example.invalid", jpeg, "image/jpeg", "https://evil.example"))).status, 403);
  assert.equal((await endpoint(context, request("renter@example.invalid", Buffer.from("fake")))).status, 400, "Magic bytes are checked");
  assert.equal((await endpoint(context, request("renter@example.invalid", jpeg, "image/png"))).status, 400, "MIME spoofing is rejected");
  assert.equal((await endpoint(context, request("renter@example.invalid", Buffer.alloc(5 * 1024 * 1024 + 1)))).status, 400, "Oversize streamed bodies are rejected");
  assert.equal((await endpoint(context, request("not-an-email"))).status, 422, "Invalid email is distinct from an invalid photo");
  const unavailableStorage = { runMutation: async (ref) => {
    if (String(ref).endsWith("reserveUpload")) return true;
    throw new Error("Fixture storage unavailable");
  } };
  assert.equal((await endpoint(unavailableStorage, request("renter@example.invalid"))).status, 503, "Valid photo staging failures are retryable");
  const response = await endpoint(context, request(" Renter@Example.invalid "));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const { capability, expiresAt } = await response.json();
  assert.match(capability, /^[A-Za-z0-9_-]{43}$/);
  assert(Number.isSafeInteger(expiresAt) && expiresAt > Date.now() && expiresAt <= Date.now() + 24 * 60 * 60_000, "The upload returns its actual server-side expiry so checkout can refresh an aged capability");
  const row = tables.get("checkout_profile_photos").at(-1);
  assert.equal(row.capabilityHash, digest(capability));
  assert.equal(JSON.stringify(row).includes(capability), false, "Raw capability is never stored");
  assert.equal(row.email, "renter@example.invalid");
  assert.equal(row.contentType, "image/jpeg");
  assert.equal(row.size, jpeg.length);
  assert(files.has(row.storageId));
  assert.equal(scheduled.at(-1)[2].id, row._id);
  const previewRequest = token => new Request("https://fixture.convex.site/checkout-profile-photo-preview", { method: "POST", headers: { Origin: "https://dbcinemarentals.com", Authorization: `Bearer ${token}`, "X-Checkout-Booking": "bookings-owner" } });
  let previewCalls = 0, revokeDuringRead = false;
  const previewContext = { storage: { get: async id => files.get(id) ?? null }, runQuery: async (_ref, args) => { previewCalls++; return args.token === "owner-token" && (!revokeDuringRead || previewCalls === 1) ? { storageId: row.storageId, contentType: row.contentType, size: row.size } : null; } };
  assert.equal((await previewEndpoint(previewContext, previewRequest("other-account"))).status, 404, "Another account cannot preview the staged image");
  previewCalls = 0;
  const preview = await previewEndpoint(previewContext, previewRequest("owner-token"));
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get("cache-control"), /no-store/);
  assert.equal(previewCalls, 2, "Ownership is checked again after loading the blob");
  previewCalls = 0; revokeDuringRead = true;
  assert.equal((await previewEndpoint(previewContext, previewRequest("owner-token"))).status, 404, "A revoked or changed owner cannot receive an in-flight preview");

  const previousNow = Date.now;
  Date.now = () => row.expiresAt + 1;
  try {
    row.bookingId = "bookings-paid";
    await photos.expire.handler(inner, { id: row._id, storageId: row.storageId });
    assert(files.has(row.storageId), "Bound photos are never deleted by the unbound expiry job");
    row.bookingId = undefined;
    failDelete = true;
    await photos.expire.handler(inner, { id: row._id, storageId: row.storageId });
    assert.equal(scheduled.at(-1)[2].attempt, 1, "Storage failure schedules bounded cleanup retry");
    assert(files.has(row.storageId));
    failDelete = false;
    await photos.expire.handler(inner, { id: row._id, storageId: row.storageId, attempt: 1 });
    assert(!files.has(row.storageId));
    assert.equal(await db.get(row._id), null);
  } finally { Date.now = previousNow; }

  const current = Date.now(), day = 24 * 60 * 60_000;
  const retained = async (label, bookingData, caseData, accountData) => {
    const file = `held-${label}`; files.set(file, new Blob([jpeg]));
    const booking = put("bookings", { guestEmail: "renter@example.invalid", ...bookingData });
    const stage = put("checkout_profile_photos", { capabilityHash: digest(label), email: "renter@example.invalid", storageId: file, expiresAt: current - day, cleanupDueAt: current - 1, bookingId: booking._id });
    if (caseData) put("rental_damage_cases", { bookingId: booking._id, ...caseData });
    if (accountData) put("accounts", { email: `${label}@example.invalid`, ...accountData(file) });
    await photos.expire.handler(inner, { id: stage._id, storageId: file });
    return { booking, stage, file };
  };
  for (const [label, bookingData, caseData, accountData] of [
    ["pending", { status: "pending_payment" }],
    ["expired-recent", { status: "cancelled", checkoutExpiredAt: current - 89 * day }],
    ["cancelled-without-expiry-proof", { status: "cancelled", cancelledAt: current - 120 * day }],
    ["rejection-with-session", { status: "cancelled", checkoutCreationRejectedAt: current - 120 * day, stripeCheckoutSessionId: "cs_uncertain" }],
    ["recent-rejection", { status: "cancelled", checkoutCreationRejectedAt: current - 89 * day }],
    ["expired-with-paid-evidence", { status: "cancelled", checkoutExpiredAt: current - 120 * day, checkoutPaidAt: current - 120 * day }],
    ["expired-with-payment-intent", { status: "cancelled", checkoutExpiredAt: current - 120 * day, stripePaymentIntentId: "pi_uncertain" }],
    ["expired-with-open-case", { status: "cancelled", checkoutExpiredAt: current - 120 * day }, { status: "open", openedAt: current - 110 * day }],
    ["uncertain", { status: "returned", returnedAt: current - 100 * day }],
    ["active", { status: "active", checkoutPaymentStatus: "paid" }],
    ["no-closure", { status: "returned", checkoutPaymentStatus: "paid" }],
    ["recent", { status: "returned", returnedAt: current - 89 * day, checkoutPaymentStatus: "paid" }],
    ["open-case", { status: "returned", returnedAt: current - 120 * day, checkoutPaymentStatus: "paid" }, { status: "open", openedAt: current - 110 * day }],
    ["recent-case", { status: "returned", returnedAt: current - 120 * day, checkoutPaymentStatus: "paid" }, { status: "closed", openedAt: current - 110 * day, closedAt: current - 30 * day }],
    ["invalid-case", { status: "returned", returnedAt: current - 120 * day, checkoutPaymentStatus: "paid" }, { status: "closed", openedAt: current - 110 * day }],
    ["owned-avatar", { status: "returned", returnedAt: current - 120 * day, checkoutPaymentStatus: "paid" }, null, file => ({ avatarOwnedStorageId: file })],
  ]) {
    const result = await retained(label, bookingData, caseData, accountData);
    assert(files.has(result.file), `${label} must retain the photo`);
    assert(result.stage.cleanupDueAt > current, `${label} is rescheduled for bounded recovery`);
  }
  const expiredUnpaid = await retained("expired-unpaid", { status: "cancelled", checkoutExpiredAt: current - 100 * day });
  assert(!files.has(expiredUnpaid.file), "An attested unpaid checkout can be cleaned 90 days after expiry");
  assert.equal(await db.get(expiredUnpaid.stage._id), null);
  const rejectedUnpaid = await retained("rejected-unpaid", { status: "cancelled", checkoutCreationRejectedAt: current - 100 * day });
  assert(!files.has(rejectedUnpaid.file), "An attested checkout-creation rejection can be cleaned after 90 days");
  const released = await retained("released", { status: "returned", returnedAt: current - 120 * day, checkoutPaymentStatus: "paid" }, { status: "closed", openedAt: current - 115 * day, closedAt: current - 100 * day });
  assert(!files.has(released.file), "A closed rental and closed case older than 90 days can be cleaned");
  assert.equal(await db.get(released.stage._id), null);
  const disputeBooking = put("bookings", { guestEmail: "renter@example.invalid", status: "returned", returnedAt: current - 120 * day, checkoutPaymentStatus: "paid" });
  const disputePhoto = put("checkout_profile_photos", { capabilityHash: digest("dispute"), email: "renter@example.invalid", storageId: "dispute-file", expiresAt: current - day, cleanupDueAt: current - 1, bookingId: disputeBooking._id });
  files.set("dispute-file", new Blob([jpeg]));
  const dispute = put("stripe_dispute_cases", { bookingId: disputeBooking._id, status: "needs_response", updatedAt: current - 110 * day });
  await photos.expire.handler(inner, { id: disputePhoto._id, storageId: disputePhoto.storageId });
  assert(files.has("dispute-file"), "An open payment dispute holds the photo");
  dispute.status = "won"; dispute.updatedAt = current - 30 * day;
  await photos.expire.handler(inner, { id: disputePhoto._id, storageId: disputePhoto.storageId });
  assert(files.has("dispute-file"), "The 90-day period also begins after a dispute closes");
  dispute.updatedAt = current - 100 * day;
  failDelete = true;
  await photos.expire.handler(inner, { id: disputePhoto._id, storageId: disputePhoto.storageId });
  assert(files.has("dispute-file"), "A transient storage failure retains bound photo and state");
  assert(scheduled.some(entry => entry[2]?.id === disputePhoto._id && entry[2]?.attempt === 1), "A bound deletion failure schedules a retry");
  failDelete = false;
  await photos.expire.handler(inner, { id: disputePhoto._id, storageId: disputePhoto.storageId });
  assert(!files.has("dispute-file"));
  await photos.expire.handler(inner, { id: disputePhoto._id, storageId: disputePhoto.storageId });
  assert.equal(await db.get(disputePhoto._id), null, "Replayed cleanup is idempotent");
  const adoption = load("convex/checkoutPhotoAdoption.ts");
  const raceFixture = label => {
    const account = put("accounts", { email: `${label}@example.invalid`, emailVerifiedAt: current - day });
    put("sessions", { accountId: account._id, token: `token-${label}`, expiresAt: current + day });
    const booking = put("bookings", { accountId: account._id, accountAccessRequired: false, guestEmail: account.email, paidCheckoutRecipientEmail: account.email, status: "returned", returnedAt: current - 120 * day, checkoutPaidAt: current - 121 * day, stripeCheckoutSessionId: "cs_fixture", stripePaymentIntentId: "pi_fixture", checkoutPaymentStatus: "paid", checkoutExpectedAmountPence: 100, checkoutPaymentAmountPence: 100, checkoutPaymentCurrency: "GBP", currency: "GBP" });
    const file = `race-${label}`; files.set(file, new Blob([jpeg], { type: "image/jpeg" }));
    const stage = put("checkout_profile_photos", { capabilityHash: digest(label), email: account.email, storageId: file, contentType: "image/jpeg", size: jpeg.length, expiresAt: current - day, bookingId: booking._id });
    return { account, booking, file, stage, token: `token-${label}` };
  };
  const adoptFirst = raceFixture("adopt-first");
  adoptFirst.booking.returnedAt = current - day;
  const ownedPreview = { storage: { get: async id => files.get(id) ?? null }, runQuery: async (_ref, args) => adoption.preview.handler(inner, args) };
  const racePreviewRequest = token => new Request("https://fixture.convex.site/checkout-profile-photo-preview", { method: "POST", headers: { Origin: "https://dbcinemarentals.com", Authorization: `Bearer ${token}`, "X-Checkout-Booking": adoptFirst.booking._id } });
  const outsider = put("accounts", { email: "outsider@example.invalid", emailVerifiedAt: current - day });
  put("sessions", { accountId: outsider._id, token: "outsider-token", expiresAt: current + day });
  assert.equal((await previewEndpoint(ownedPreview, racePreviewRequest("outsider-token"))).status, 404, "The real preview query rejects another verified account");
  assert.equal((await previewEndpoint(ownedPreview, racePreviewRequest(adoptFirst.token))).status, 200, "The verified paid-booking owner can preview their photo");
  await adoption.decide.handler(inner, { token: adoptFirst.token, bookingId: adoptFirst.booking._id, accept: true });
  await photos.expire.handler(inner, { id: adoptFirst.stage._id, storageId: adoptFirst.file });
  assert(files.has(adoptFirst.file), "Cleanup after adoption must preserve the owned avatar");
  assert.equal(adoptFirst.account.avatarOwnedStorageId, adoptFirst.file);
  const cleanupFirst = raceFixture("cleanup-first");
  await photos.expire.handler(inner, { id: cleanupFirst.stage._id, storageId: cleanupFirst.file });
  await assert.rejects(() => adoption.decide.handler(inner, { token: cleanupFirst.token, bookingId: cleanupFirst.booking._id, accept: true }), "Adoption after cleanup cannot reference removed bytes");
  assert.equal(cleanupFirst.account.avatarStorageId, undefined);
  const recovery = raceFixture("adoption-recovery");
  recovery.booking.returnedAt = current - day;
  recovery.booking.checkoutPhotoAutoAdopt = true;
  recovery.booking.checkoutPhotoProfileConsent = true;
  recovery.stage.cleanupDueAt = current - 1;
  const previousFlag = process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED;
  process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED = "true";
  try {
    await photos.recoverDue.handler(inner, {});
    assert.equal(await adoption.autoAdopt.handler(inner, { accountId: recovery.account._id, bookingId: recovery.booking._id }), false, "Duplicate adoption does not reapply or overwrite the avatar");
    assert.equal(recovery.account.avatarOwnedStorageId, recovery.file);
    assert(files.has(recovery.file));
  } finally {
    if (previousFlag === undefined) delete process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED; else process.env.CHECKOUT_PROFILE_PHOTO_REQUIRED = previousFlag;
  }
  const closedRecovery = raceFixture("closed-adoption-recovery");
  closedRecovery.booking.checkoutPhotoAutoAdopt = true;
  closedRecovery.booking.checkoutPhotoProfileConsent = true;
  closedRecovery.booking.returnedAt = current - day;
  closedRecovery.stage.cleanupDueAt = current - 1;
  await photos.expire.handler(inner, { id: closedRecovery.stage._id, storageId: closedRecovery.file });
  assert.equal(closedRecovery.account.avatarOwnedStorageId, closedRecovery.file, "Expiry atomically adopts an eligible owner's photo instead of racing deletion");
  assert(files.has(closedRecovery.file), "An adopted avatar is preserved");
  const expiredAdoption = raceFixture("expired-adoption");
  expiredAdoption.booking.checkoutPhotoAutoAdopt = true;
  expiredAdoption.booking.checkoutPhotoProfileConsent = true;
  assert.equal(await adoption.autoAdopt.handler(inner, { accountId: expiredAdoption.account._id, bookingId: expiredAdoption.booking._id }), false, "Direct automatic adoption cannot revive a photo past its retention deadline");
  await assert.rejects(() => adoption.decide.handler(inner, { token: expiredAdoption.token, bookingId: expiredAdoption.booking._id, accept: true }), /no longer available/);
  await photos.expire.handler(inner, { id: expiredAdoption.stage._id, storageId: expiredAdoption.file });
  assert(!files.has(expiredAdoption.file), "Expired eligible photos are deleted, not adopted");
  const caseHeld = raceFixture("case-held-adoption");
  caseHeld.booking.checkoutPhotoAutoAdopt = true;
  caseHeld.booking.checkoutPhotoProfileConsent = true;
  put("rental_damage_cases", { bookingId: caseHeld.booking._id, status: "open", openedAt: current - 110 * day });
  assert.equal(await adoption.autoAdopt.handler(inner, { accountId: caseHeld.account._id, bookingId: caseHeld.booking._id }), true, "An open case keeps the staged photo eligible before its extended deadline");
  const due = put("checkout_profile_photos", { capabilityHash: digest("recovery"), email: "renter@example.invalid", storageId: "recovery-file", expiresAt: current - day, cleanupDueAt: current - 1 });
  await photos.recoverDue.handler(inner, {});
  assert(scheduled.some(entry => entry[2]?.id === due._id), "Indexed recovery reschedules due cleanup");
  assert(due.cleanupDueAt > current, "Recovery advances the due time to avoid a hot loop");

  for (let index = 0; index < 8; index++) assert.equal(await photos.reserveUpload.handler(inner, { email: "limited@example.invalid" }), true);
  let bodyRead = false;
  const rejected = await endpoint(context, { headers: new Headers({ Origin: "https://dbcinemarentals.com", "X-Checkout-Email": "limited@example.invalid" }), body: { getReader() { bodyRead = true; throw Error("should not read"); } } });
  assert.equal(rejected.status, 429);
  assert.equal(bodyRead, false, "Rate limiting happens before reading the request body");
  console.log("PASS checkout photo upload: origin, rate, size and MIME gates, opaque capability, expiry and bound-stage preservation.");
})().catch(error => { console.error(error); process.exitCode = 1; });
