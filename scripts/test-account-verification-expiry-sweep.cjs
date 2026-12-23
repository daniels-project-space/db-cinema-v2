const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");

const accounts = load("convex/accounts.ts");
const now = Date.now();
const rows = [];
const byId = new Map();
const queued = [];
const pageCaps = [];
const raceId = "accounts-000-race";
let raceOnce = true;
function add(id, expiresAt, verifiedAt = expiresAt - 90 * 86400000) {
  const row = { _id: id, idVerified: true, rentalVerification: { sourceBookingId: `bookings-${id}`, verifiedAt, expiresAt } };
  rows.push(row);
  byId.set(id, row);
  return row;
}

// More than one bounded batch, including an exactly-expired badge.
const race = add(raceId, now - 1);
for (let index = 1; index < 51; index++) add(`accounts-${String(index).padStart(3, "0")}`, now - 1);
const exact = add("accounts-051-exact", now);
const legacyCapped = add("accounts-052-capped", now, now - 30 * 86400000);
const future = add("accounts-053-future", now + 86400000);
const legacyOverlong = add("accounts-054-overlong", now + 10 * 86400000, now - 90 * 86400000);
const futureApproval = add("accounts-055-future-approval", now + 20 * 86400000, now + 86400000);
const missingExpiry = add("accounts-056-missing-expiry", undefined, now - 90 * 86400000);
const invalidExpiry = add("accounts-057-invalid-expiry", NaN, now - 91 * 86400000);
const activeBooking = { _id: "bookings-active", status: "active", idVerifyStatus: "verified", verificationExpiresAt: now - 1 };
const confirmedBooking = { _id: "bookings-confirmed", status: "confirmed", idVerifyStatus: "verified", verificationExpiresAt: now - 1 };

function expiry(row) { return row.rentalVerification?.expiresAt; }
function compare(left, right) { return expiry(left) - expiry(right) || String(left._id).localeCompare(String(right._id)); }
const db = {
  query(table) {
    assert.equal(table, "accounts", "the cleanup reads accounts only");
    let candidates = [...rows];
    return {
      withIndex(name, filter) {
        assert(["by_rental_verification_expiry", "by_rental_verification_approved"].includes(name), "the query must use a bounded verification index");
        const fieldName = name === "by_rental_verification_expiry" ? "rentalVerification.expiresAt" : "rentalVerification.verifiedAt";
        this.key = row => fieldName.endsWith("expiresAt") ? expiry(row) : row.rentalVerification?.verifiedAt;
        const predicate = {
          gt(field, value) { assert.equal(field, fieldName); candidates = candidates.filter(row => thisKey(row) > value); return predicate; },
          lte(field, value) { assert.equal(field, fieldName); candidates = candidates.filter(row => thisKey(row) <= value); return predicate; },
        };
        const thisKey = this.key;
        filter(predicate);
        return this;
      },
      order(direction) { assert.equal(direction, "asc"); candidates.sort((a,b) => this.key(a)-this.key(b) || String(a._id).localeCompare(String(b._id))); return this; },
      async paginate({ cursor, numItems, maximumRowsRead }) {
        pageCaps.push({ numItems, maximumRowsRead });
        const boundary = cursor ? JSON.parse(cursor) : null;
        const afterBoundary = boundary ? candidates.filter(row => this.key(row) > boundary[0] || this.key(row) === boundary[0] && String(row._id).localeCompare(String(boundary[1])) > 0) : candidates;
        const page = afterBoundary.slice(0, numItems).map(row => ({ ...row, rentalVerification: { ...row.rentalVerification } }));
        const last = page.at(-1);
        return {
          page,
          isDone: afterBoundary.length <= numItems,
          continueCursor: last ? JSON.stringify([this.key(last), last._id]) : cursor ?? "",
        };
      },
    };
  },
  async get(id) {
    if (id === raceId && raceOnce) {
      raceOnce = false;
      // Simulate an approved renewal landing after the indexed page snapshot.
      race.rentalVerification = { ...race.rentalVerification, verifiedAt: now, expiresAt: now + 90 * 86400000 };
    }
    return byId.get(id) ?? null;
  },
  async patch(id, patch) { Object.assign(byId.get(id), patch); },
};
const ctx = { db, scheduler: { runAfter: async (_delay, reference, args) => queued.push({ reference: String(reference), args }) } };

(async () => {
  let result = await accounts.purgeExpiredRentalVerification.handler(ctx, {});
  assert.equal(result.hasMore, true, "large cleanup continues in another bounded page");
  assert.equal(result.cleared, 49, "expired records from page one are deleted; the concurrently renewed grant is preserved");
  assert.equal(race.rentalVerification.expiresAt, now + 90 * 86400000, "a renewed grant cannot be cleared by a stale page snapshot");
  assert.equal(race.idVerified, true);
  assert.equal(queued.length, 1);
  assert.match(queued[0].reference, /accounts\.purgeExpiredRentalVerification/);
  while (queued.length) {
    const job = queued.shift();
    result = await accounts.purgeExpiredRentalVerification.handler(ctx, job.args);
  }

  assert.equal(exact.rentalVerification, undefined, "an expiry at the exact cutoff is no longer reusable");
  assert.equal(exact.idVerified, false);
  assert.equal(legacyCapped.rentalVerification.expiresAt, now + 60 * 86400000, "a legacy document-expiry-capped row is normalized to the approval's full 90-day window");
  assert.equal(legacyCapped.idVerified, true, "normalizing a still-valid legacy pass does not clear its badge");
  assert.equal(future.rentalVerification.expiresAt, now + 86400000, "future grants remain available");
  assert.equal(future.idVerified, true);
  assert.equal(legacyOverlong.rentalVerification, undefined, "legacy future expiry cannot extend the 90-day approval window");
  assert.equal(legacyOverlong.idVerified, false);
  assert.equal(missingExpiry.rentalVerification, undefined, "canonical approval expires even if the stored expiry is missing");
  assert.equal(invalidExpiry.rentalVerification, undefined, "canonical approval expires even if the stored expiry is invalid");
  assert.equal(futureApproval.idVerified, true, "future-dated malformed approvals are never cleared early");
  assert.equal(rows.filter(row => row.rentalVerification === undefined).length, 54, "all truly expired records are eventually removed across pages; concurrent and canonical future grants are retained");
  assert.equal(activeBooking.idVerifyStatus, "verified", "the active rental's own provider approval is preserved");
  assert.equal(activeBooking.verificationExpiresAt, now - 1);
  assert.equal(confirmedBooking.idVerifyStatus, "verified", "the confirmed rental's own provider approval is preserved");
  assert(pageCaps.every(cap => cap.numItems === 50 && cap.maximumRowsRead === 50), "every page has an explicit 50-row bound");
  console.log("PASS expired account verification cleanup: indexed 50-row pages, canonical 90-day cutoff, renewal concurrency guard, legacy capped grants, future grants, and unchanged confirmed/active booking approvals.");
})().catch(error => { console.error(error); process.exitCode = 1; });
