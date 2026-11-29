const assert = require("node:assert/strict");
const { load } = require("./lib/rentalTestHarness.cjs");
const { identifyExistingBookingLines, identifyNewBookingLines, withNewBookingLineIdentity, assertBookingLineIdentities, reservedBookingLineIdentities } = load("convex/lib/bookingLineIdentity.ts");
const { rentalControlsSnapshot, assertUnambiguousLineSelection } = load("convex/lib/rentalControlsSnapshot.ts");
const { bookingStockLines } = load("shared/rentalWindow.ts");

const original = { listingId: "listing", title: "Camera", start: 1, end: 2, qty: 1, lineTotal: 10 };
const created = identifyNewBookingLines([{ ...original }, { ...original }]);
assert.notEqual(created[0].lineInstanceId, created[1].lineInstanceId);
assert.deepEqual(bookingStockLines({ lineItems: created, pickupTime: "10:00" }).map(line => line.lineInstanceId), created.map(line => line.lineInstanceId));
const added = withNewBookingLineIdentity(original, created);
const migrated = identifyExistingBookingLines([created[0], original, original], [created[1].lineInstanceId]);
assert.equal(migrated[0].lineInstanceId, created[0].lineInstanceId, "existing identities are retained");
assert.equal(new Set(migrated.map(line => line.lineInstanceId)).size, 3, "identical legacy lines receive distinct identities");
assert(!migrated.some(line => line.lineInstanceId === created[1].lineInstanceId), "retired identities remain reserved");
assert.deepEqual(identifyExistingBookingLines(migrated, [created[1].lineInstanceId]), migrated, "migration retries preserve identities");
assert.deepEqual(migrated.map(({ lineInstanceId, ...line }) => line), [original, original, original], "migration preserves line details");
assert(!created.some(line => line.lineInstanceId === added.lineInstanceId));
assert.throws(() => assertBookingLineIdentities([created[0], created[0]]), /identities need review/);
assert.throws(() => assertBookingLineIdentities([{ lineInstanceId: "not-an-identity" }]), /identities need review/);
assert.doesNotThrow(() => assertBookingLineIdentities([original, added]));
assert.throws(() => reservedBookingLineIdentities([created[0]], [created[0].lineInstanceId]), /identities need review/, "a retired identity cannot be reused by an active line");
assert.throws(() => reservedBookingLineIdentities([], [created[0].lineInstanceId, created[0].lineInstanceId]), /identities need review/, "duplicate retirement evidence is rejected");
assert.throws(() => reservedBookingLineIdentities([], ["invalid"]), /identities need review/, "invalid retirement evidence is rejected");
assert.doesNotThrow(() => reservedBookingLineIdentities([created[0]], [created[1].lineInstanceId]));
const random = Math.random;
try {
  Math.random = () => 0;
  assert.throws(() => withNewBookingLineIdentity(original, reservedBookingLineIdentities([], ["00000000-0000-4000-8000-000000000000"])), /identities need review/, "a new line cannot reuse a retired identity even if generation collides");
} finally {
  Math.random = random;
}
const booking = { status: "confirmed", lineItems: [created[0]] };
const replaced = { ...booking, lineItems: [withNewBookingLineIdentity(original, created)] };
assert.notEqual(rentalControlsSnapshot(booking, []), rentalControlsSnapshot(replaced, []), "identical item replacement changes the controls snapshot");
assert.equal(rentalControlsSnapshot({ ...booking, lineItems: [original] }, []), rentalControlsSnapshot({ ...booking, lineItems: [{ ...original }] }, []), "legacy lines stay usable without invented identities");
assert.notEqual(rentalControlsSnapshot({ ...booking, lineItems: [{ ...original, physicalAllocation: { allocation: 'first' } }] }, []), rentalControlsSnapshot({ ...booking, lineItems: [{ ...original, physicalAllocation: { allocation: 'second' } }] }, []), 'Handover and date previews become stale when the physical allocation changes');
assert.notEqual(rentalControlsSnapshot({ ...booking, lineItems: [original] }, []), rentalControlsSnapshot({ ...booking, lineItems: [{ ...original, title: 'Different camera' }] }, []), 'Handover previews become stale when a line title changes');
assert.notEqual(rentalControlsSnapshot({ ...booking, lineItems: [original] }, []), rentalControlsSnapshot({ ...booking, lineItems: [{ ...original, dailyRate: 30 }] }, []), 'Handover previews become stale when a line rate changes');
assert.throws(() => assertUnambiguousLineSelection([original, { ...original }], [1]), /cannot be distinguished/, 'A single legacy duplicate cannot be targeted');
assert.doesNotThrow(() => assertUnambiguousLineSelection([original, { ...original }], [0, 1]), 'All indistinguishable duplicates may be selected together');
assert.doesNotThrow(() => assertUnambiguousLineSelection(created, [1]), 'Stable unique line identities permit individual selection');
console.log("PASS booking-line identities: duplicate lines, legacy compatibility, time mapping and stale controls");
