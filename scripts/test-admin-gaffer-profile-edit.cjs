const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");
process.env.ADMIN_TOKEN = "qa-profile-admin";
for (const key of ["ADMIN_SESSION_CUSTOMER_READ_V2", "ADMIN_SESSION_CUSTOMER_WRITE_V2",
  "ADMIN_SESSION_RENTAL_CASES_V2", "ADMIN_SESSION_BILLING_PORTAL_V2", "ADMIN_SESSION_VERIFICATION_V2"])
  delete process.env[key];
const { parseAdminGafferProfileEdit: parse, validAdminGafferProfileDraft: valid } = h.load("shared/adminGafferProfileDraft.ts");
const { selectedProfileEdit } = h.load("convex/adminGafferScope.ts");
const { updateProfile } = h.load("convex/accountAdmin.ts");
const owner = h.put("accounts", { email: "owner@example.invalid", name: "Alex Carter", phone: "+44 7700 900123", address: "1 Test Road" });
const other = h.put("accounts", { email: "other@example.invalid" });
const booking = h.put("bookings", { accountId: owner._id, guestEmail: owner.email, status: "confirmed" });
const ctx = { db: h.db };
(async () => {
  assert.deepEqual(parse("Change the customer phone number to +44 7700 900456"), { field: "phone", value: "+44 7700 900456" });
  assert.deepEqual(parse("Update billing address: 2 Test Road"), { field: "address", value: "2 Test Road" });
  assert.deepEqual(parse("Correct account name: Alex Smith"), { field: "name", value: "Alex Smith" });
  for (const q of ["Change phone number", "Change email to test@example.invalid", "Change phone to not a number", "Change name: X\nY"]) assert.equal(parse(q), null);
  const scope = { token: process.env.ADMIN_TOKEN, accountId: owner._id, bookingId: booking._id };
  await assert.rejects(() => selectedProfileEdit.handler(ctx, { ...scope, token: "bad" }), /unauthorized/);
  await assert.rejects(() => selectedProfileEdit.handler(ctx, { ...scope, accountId: other._id }), /Conversation unavailable/);
  const expected = await selectedProfileEdit.handler(ctx, scope);
  assert.deepEqual(expected, { name: owner.name, phone: owner.phone, address: owner.address });
  assert.equal(valid({ field: "phone", value: "+44 7700 900456", expected }), true);
  for (const draft of [null, {}, { field: "email", value: "x", expected }, { field: "phone", value: "x", expected: {} }])
    assert.equal(valid(draft), false);
  const args = { token: scope.token, accountId: owner._id, ...expected, phone: "+44 7700 900456", expected, reason: "Corrected by administrator" };
  await assert.rejects(() => updateProfile.handler(ctx, { ...args, token: "bad" }), /unauthorized|admin/i);
  await assert.rejects(() => updateProfile.handler(ctx, { ...args, expected: { ...expected, phone: "changed elsewhere" } }), /changed in another session/);
  assert.equal(owner.phone, expected.phone);
  assert.deepEqual(await updateProfile.handler(ctx, args), { updated: true });
  assert.equal(owner.phone, args.phone);
  assert.equal(owner.name, expected.name);
  assert.equal(owner.address, expected.address);
  await assert.rejects(() => updateProfile.handler(ctx, args), /changed in another session/);
  console.log("Admin Gaffer profile editing: scoped reads, explicit fields, authorization, stale snapshots and real account update passed.");
})().catch(error => { console.error(error); process.exitCode = 1; });
