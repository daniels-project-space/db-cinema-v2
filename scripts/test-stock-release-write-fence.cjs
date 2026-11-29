const assert = require("node:assert/strict");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");
const { wrapStockReleaseDatabase } = load("convex/lib/stockReleaseWriteFence.ts");

(async () => {
  db.replace = async (id, value) => db.patch(id, value);
  delete process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL;
  assert.equal(wrapStockReleaseDatabase(db), db, "the fence must default off");
  process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
  const guarded = wrapStockReleaseDatabase(db);
  await assert.rejects(guarded.insert("bookings", { status: "pending_payment" }), /needs reconciliation/, "missing state fails closed");
  const state = put("shared_stock_release_write_fence", { key: "shared-stock", state: "open", generation: 1, updatedAt: 1 });
  const id = await guarded.insert("bookings", { status: "pending_payment" });
  await guarded.patch(id, { status: "confirmed" });
  assert.equal((await guarded.get(id)).status, "confirmed");
  state.state = "locked";
  for (const write of [() => guarded.insert("reservations", {}), () => guarded.patch(id, { status: "active" }), () => guarded.replace(id, {}), () => guarded.delete(id)])
    await assert.rejects(write, /recovery is in progress/);
  assert.equal((await guarded.get(id)).status, "confirmed", "a rejected write leaves booking state unchanged");
  state.state = "open"; state.generation = 0;
  await assert.rejects(guarded.patch(id, {}), /needs reconciliation/);
  state.generation = 1;
  const duplicate = put("shared_stock_release_write_fence", { key: "shared-stock", state: "open", generation: 1, updatedAt: 1 });
  await assert.rejects(guarded.patch(id, {}), /needs reconciliation/);
  await db.delete(duplicate._id);
  await guarded.delete(id);
  assert.equal(await guarded.get(id), null);
  delete process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL;
  console.log("Experimental stock release database wrapper fails closed on missing, locked or ambiguous state; default remains off.");
})().catch(error => { console.error(error); process.exitCode = 1; });
