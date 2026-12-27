const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const tile = read("src/components/account/BookingTile.tsx");
assert.doesNotMatch(tile, /Saved-card future-claim ceiling/);
assert.match(read("shared/legal-history/2026-12-v37.ts") + read("shared/legal-history/2026-12-v35.ts"), /Future-claim ceiling|cosmetic/i);

for (const file of ["src/app/checkout/page.tsx", "src/app/cart/page.tsx", "src/components/cart/CartDrawer.tsx"]) {
  assert.match(read(file), /Same-day charge \(10%\)/);
  assert.doesNotMatch(read(file), /Same-day booking fee \(10%\)/);
}

const { OWNER_EMAIL } = load("convex/lib/mailer.ts");
const previousOwner = process.env.OWNER_EMAIL;
process.env.OWNER_EMAIL = "dbcinemarentals@gmail.com";
assert.equal(OWNER_EMAIL(), "info@dbcinemarentals.com");
process.env.OWNER_EMAIL = "owner-alerts@example.invalid";
assert.equal(OWNER_EMAIL(), "owner-alerts@example.invalid");
delete process.env.OWNER_EMAIL;
assert.equal(OWNER_EMAIL(), "info@dbcinemarentals.com");
if (previousOwner === undefined) delete process.env.OWNER_EMAIL; else process.env.OWNER_EMAIL = previousOwner;

const consent = load("shared/savedCardSecurity.ts");
assert.match(consent.immediateClaimConsentText(250), /Cosmetic damage may also be claimed under our judgement/);
assert.doesNotMatch(consent.immediateClaimConsentText(250, "2026-12-v37"), /under our judgement/);

const gate = load("shared/renterRentalActionGate.ts");
const paidPending = { status: "pending_verification", checkoutPaidAt: Date.now() - 1000 };
assert.equal(gate.paidPendingVerificationDateRequestAllowed(paidPending), true);
assert.equal(gate.renterRentalActionReady(paidPending), false);
assert.equal(gate.paidPendingVerificationDateRequestAllowed({ status: "pending_verification" }), false);
assert.equal(gate.paidPendingVerificationDateRequestAllowed({ ...paidPending, cancellationDecision: { at: 1 } }), false);

const actions = load("shared/renterChatAction.ts");
assert.deepEqual(actions.availableRenterRequestActions({ status: "pending_verification", canRequestPendingDateChange: true }).map(a => a.kind), ["dates"]);
assert.equal(actions.availableRenterRequestActions({ status: "pending_verification" }).some(a => a.kind === "dates"), false);
assert.equal(actions.availableRenterRequestActions({ status: "pending_verification", canRequestPendingDateChange: true }).some(a => a.kind === "handover"), false);

assert.match(read("convex/chat.ts"), /export const send = mutation/);
assert.doesNotMatch(read("convex/chat.ts").slice(read("convex/chat.ts").indexOf("export const send = mutation"), read("convex/chat.ts").indexOf("export const send = mutation") + 1800), /pending_verification|assertRenterRentalActionReady/);

assert.match(read("src/components/rentals/RentalVerificationSummary.tsx"), /Reset stale state/);
assert.match(read("convex/bookings.ts"), /adminResetStaleDiditState/);
assert.match(read("src/components/admin/OrphanProposalRecovery.tsx"), /Array\.isArray\(page\.events\)/);

(async () => {
  const chat = load("convex/chat.ts");
  const now = Date.now();
  const account = put("accounts", { email: "pending-chat@example.invalid" });
  const booking = put("bookings", { accountId: account._id, guestEmail: account.email, status: "pending_verification", checkoutPaidAt: now - 1000, lineItems: [] });
  put("sessions", { token: "pending-chat-token", accountId: account._id, expiresAt: now + 60_000 });
  const ctx = { db, scheduler: { runAfter: async () => "scheduled", runAt: async () => "scheduled" } };
  const sent = await chat.send.handler(ctx, { token: "pending-chat-token", bookingId: booking._id, text: "Can I change my dates?", requestId: "pending-chat-request-0001" });
  assert.ok(sent && sent.messageId, "paid pending-verification renter can send a chat message");
  console.log("PASS stage 1 confirmed fixes: ceiling copy, same-day label, owner inbox, cosmetic judgement, pending date-change gate, chat send, Didit reset control.");
})().catch(error => { console.error(error); process.exitCode = 1; });
