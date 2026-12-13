const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

const { due } = load("convex/rmv2Delivery.ts");

(async () => {
  const now = Date.now();
  for (let index = 0; index < 50; index += 1) {
    put("bookings", {
      status: "confirmed",
      rmv2SyncStatus: "pending",
      rmv2SyncDueAt: now - 60_000 + index,
      activeDateStockTransferId: `date-transfer-${index}`,
    });
  }

  const ready = put("bookings", {
    status: "confirmed",
    rmv2SyncStatus: "pending",
    rmv2SyncDueAt: now,
  });

  const dueBookings = await due.handler({ db }, {});
  assert.deepEqual(
    dueBookings.map((booking) => booking._id),
    [ready._id],
    "in-flight date transfers cannot occupy the bounded batch and starve other due rentals",
  );

  console.log("RMV2 retry fairness regression passed");
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
