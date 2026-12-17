const assert = require("node:assert/strict");
const { db, put, load, tables } = require("./lib/rentalTestHarness.cjs");

delete process.env.ADMIN_SESSION_CUSTOMER_READ_V2;
delete process.env.ADMIN_SESSION_CUSTOMER_WRITE_V2;
delete process.env.ADMIN_SESSION_IDENTITY_ALERTS_V2;
process.env.ADMIN_TOKEN = "fixture-admin-boundary";

const customerAdmin = load("convex/accountAdmin.ts");
const rentalChat = load("convex/rentalChat.ts");
const accountCredits = load("convex/accountCredits.ts");
const verificationArchive = load("convex/verificationArchive.ts");
const reviews = load("convex/reviews.ts");
const securityChargeState = load("convex/securityChargeState.ts");
const account = put("accounts", {
  email: "boundary-customer@example.invalid",
  name: "Synthetic customer",
  createdAt: Date.now(),
});
const customerToken = "valid-customer-session";
put("sessions", {
  accountId: account._id,
  token: customerToken,
  expiresAt: Date.now() + 60_000,
});
const ctx = { db };

(async () => {
  const directoryArgs = {
    token: customerToken,
    search: "",
    paginationOpts: { cursor: null, numItems: 20 },
    filter: "all",
    tier: "all",
    view: "all",
  };

  assert.equal(await customerAdmin.directoryAccess.handler(ctx, { token: customerToken }), false);
  assert.deepEqual(await customerAdmin.directory.handler(ctx, directoryArgs), {
    page: [],
    isDone: true,
    continueCursor: "",
  });
  assert.deepEqual(await customerAdmin.searchMessages.handler(ctx, {
    token: customerToken,
    search: "Synthetic customer",
    filter: "all",
    tier: "all",
    view: "all",
  }), { page: [], isDone: true, continueCursor: "" });
  assert.deepEqual(await customerAdmin.directoryMetrics.handler(ctx, {
    token: customerToken,
    accountIds: [account._id],
  }), []);
  await assert.rejects(
    customerAdmin.detail.handler(ctx, { token: customerToken, accountId: account._id }),
    /unauthorized/,
  );

  const otherAccount = put("accounts", {
    email: "boundary-other@example.invalid",
    name: "Other synthetic customer",
    createdAt: Date.now(),
  });
  const foreignBooking = put("bookings", {
    accountId: otherAccount._id,
    guestEmail: otherAccount.email,
    status: "confirmed",
    lineItems: [{ title: "Private fixture camera", qty: 1, start: Date.now(), end: Date.now() + 86400000 }],
  });
  put("messages", {
    accountId: otherAccount._id,
    bookingId: foreignBooking._id,
    sender: "renter",
    text: "Private message belonging to another account",
    at: Date.now(),
    meta: {},
  });

  await assert.rejects(accountCredits.grantStatus.handler(ctx, {
    token: customerToken,
    accountId: account._id,
  }), /unauthorized/i, "A renter session cannot inspect the account-credit admin panel.");
  await assert.rejects(accountCredits.adminHistory.handler(ctx, {
    token: customerToken,
    accountId: account._id,
  }), /unauthorized/i, "A renter session cannot inspect admin credit history.");
  await assert.rejects(accountCredits.history.handler(ctx, {
    token: customerToken,
    accountId: otherAccount._id,
    paginationOpts: { cursor: null, numItems: 20 },
    readAttempt: 1,
  }), /unauthorized/i, "A renter cannot use their valid session to read another account's credit history.");
  const foreignCredit = put("credits", {
    accountId: otherAccount._id,
    kind: "earned",
    currency: "GBP",
    amount: 25,
    remaining: 25,
    reason: "Synthetic private account credit",
    createdAt: Date.now(),
    expiresAt: Date.now() + 86400000,
    status: "active",
  });
  await assert.rejects(accountCredits.statement.handler(ctx, {
    token: customerToken,
    creditId: foreignCredit._id,
  }), /unauthorized/i, "A renter cannot open another account's credit statement by guessing its ID.");
  await assert.rejects(verificationArchive.accountDocuments.handler(ctx, {
    token: customerToken,
    accountId: account._id,
  }), /unauthorized/i, "A renter cannot list archived verification documents, even for their own account.");
  await assert.rejects(verificationArchive.downloadAccess.handler(ctx, {
    token: customerToken,
    documentId: "synthetic-private-document",
  }), /unauthorized/i, "A renter cannot obtain private verification document storage access.");

  await assert.rejects(rentalChat.messages.handler(ctx, {
    token: customerToken,
    bookingId: foreignBooking._id,
    accountId: otherAccount._id,
    paginationOpts: { cursor: null, numItems: 20 },
  }), /not available/i, "A renter cannot read another account's rental chat by supplying its booking and account IDs.");

  assert.deepEqual(await customerAdmin.history.handler(ctx, {
    token: customerToken,
    accountId: account._id,
  }), {accountId: account._id, items: []});
  assert.deepEqual(await customerAdmin.possibleRestrictedIdentityMatches.handler(ctx, {
    token: customerToken,
    bookingId: "synthetic-booking",
  }), { matches: [], more: false });
  await assert.rejects(customerAdmin.verificationReviews.handler(ctx, {
    token: customerToken,
    accountId: account._id,
  }), /unauthorized/);
  assert.deepEqual(await reviews.adminPendingNative.handler(ctx, { token: customerToken }), {
    authorized: false,
    items: [],
  }, "A renter session cannot read the admin review moderation queue.");
  await assert.rejects(reviews.moderateNative.handler(ctx, {
    token: customerToken,
    reviewId: "synthetic-review",
    decision: "approve",
  }), /unauthorized/, "A renter session cannot approve or reject a submitted review.");
  await assert.rejects(securityChargeState.evidenceOptions.handler(ctx, {
    token: customerToken,
    bookingId: "synthetic-booking",
  }), /unauthorized/, "A renter session cannot enumerate files for an admin card-claim assessment.");

  const beforeAccount = structuredClone(tables.get("accounts").find(row => row._id === account._id));
  const beforeAudits = (tables.get("account_admin_changes") ?? []).length;
  const beforeNotes = (tables.get("account_admin_notes") ?? []).length;
  const beforeNotices = (tables.get("account_restriction_notices") ?? []).length;
  const forbiddenWrites = [
    ["star", customerAdmin.setStarred, { token: customerToken, accountId: account._id, starred: true }],
    ["membership", customerAdmin.setLevel, { token: customerToken, accountId: account._id, level: "pro", expectedLevel: "automatic", reason: "Fixture" }],
    ["Encore", customerAdmin.setEncoreLevel, { token: customerToken, accountId: account._id, level: 3, expectedLevel: "automatic", reason: "Fixture" }],
    ["combined access", customerAdmin.setRentalAccess, { token: customerToken, accountId: account._id, level: "pro", expectedLevel: "automatic", encoreLevel: 3, expectedEncoreLevel: "automatic", reason: "Fixture" }],
    ["profile", customerAdmin.updateProfile, { token: customerToken, accountId: account._id, name: "Changed", phone: "", address: "", expected: { name: account.name, phone: null, address: null }, reason: "Fixture profile update" }],
    ["restriction", customerAdmin.setBlocked, { token: customerToken, accountId: account._id, blocked: true, reason: "Fixture restriction", expected: { blockedAt: null, noticeId: null, reason: "", revision: 0 } }],
    ["internal note", customerAdmin.addNote, { token: customerToken, accountId: account._id, text: "Forged internal note" }],
  ];
  for (const [name, mutation, args] of forbiddenWrites)
    await assert.rejects(mutation.handler(ctx, args), /unauthorized/, `A renter cannot use the admin ${name} control.`);
  assert.deepEqual(tables.get("accounts").find(row => row._id === account._id), beforeAccount, "Rejected customer-side controls leave the account unchanged.");
  assert.equal((tables.get("account_admin_changes") ?? []).length, beforeAudits, "Rejected customer-side controls create no admin audit rows.");
  assert.equal((tables.get("account_admin_notes") ?? []).length, beforeNotes, "Rejected customer-side controls create no internal notes.");
  assert.equal((tables.get("account_restriction_notices") ?? []).length, beforeNotices, "Rejected customer-side controls send no restriction notice.");

  const paginationOpts = { cursor: null, numItems: 20 };
  assert.deepEqual(await rentalChat.adminInbox.handler(ctx, { token: customerToken }), {
    authorized: false,
    items: [],
  });
  assert.deepEqual(await rentalChat.adminPage.handler(ctx, {
    token: customerToken,
    paginationOpts,
  }), { page: [], isDone: true, continueCursor: "" });
  assert.equal(await rentalChat.messages.handler(ctx, {
    token: customerToken,
    admin: true,
    accountId: account._id,
    paginationOpts,
  }), null);
  assert.deepEqual(await rentalChat.unreadBreakdown.handler(ctx, {
    token: customerToken,
    admin: true,
  }), { rentals: 0, general: 0 });
  await assert.rejects(rentalChat.sendOwner.handler(ctx, {
    token: customerToken,
    accountId: account._id,
    text: "Forged admin reply",
  }), /unauthorized/);

  console.log("PASS customer/admin boundary: renter sessions cannot read admin account/billing panels, verification archives/evidence, review or identity queues, or another renter's chat/credits; renter-owned rental actions stay request-only and forbidden writes leave account/audit state unchanged.");
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
