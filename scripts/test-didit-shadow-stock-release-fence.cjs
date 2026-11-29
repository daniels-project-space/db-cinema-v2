const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const { load, db, put } = require("./lib/rentalTestHarness.cjs");

const source = ts.createSourceFile("diditShadow.ts", fs.readFileSync("convex/diditShadow.ts", "utf8"), ts.ScriptTarget.Latest, true);
const expected = new Set(["recordProviderEvent", "markPromotedReconciled"]);
for (const statement of source.statements) {
  if (!ts.isVariableStatement(statement)) continue;
  for (const declaration of statement.declarationList.declarations) {
    const name = declaration.name.getText(source);
    if (!expected.has(name)) continue;
    assert.ok(declaration.initializer && ts.isCallExpression(declaration.initializer));
    assert.equal(declaration.initializer.expression.getText(source), "fencedInternalMutation");
    expected.delete(name);
  }
}
assert.deepEqual([...expected], []);

process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL = "true";
const { wrapStockReleaseDatabase } = load("convex/lib/stockReleaseWriteFence.ts");
const shadowHandlers = load("convex/diditShadow.ts");
(async () => {
  put("shared_stock_release_write_fence", { key: "shared-stock", state: "locked", generation: 1, updatedAt: 1 });
  const booking = put("bookings", { diditSessionId: "session_123", diditProviderPendingRevision: 3 });
  const shadow = put("didit_shadow_verifications", { state: "promoted", sessionId: "session_123", providerEventRevision: 3, bookingId: booking._id });
  booking.diditShadowSourceId = shadow._id;
  await assert.rejects(shadowHandlers.markPromotedReconciled.handler({ db: wrapStockReleaseDatabase(db) }, { shadowId: shadow._id, sessionId: "session_123", eventRevision: 3 }), /recovery is in progress/);
  assert.equal(booking.diditProviderPendingRevision, 3);
  delete process.env.SHARED_STOCK_RELEASE_WRITE_FENCE_EXPERIMENTAL;
  console.log("PASS Didit shadow event registrations and promoted reconciliation release fence.");
})().catch(error => { console.error(error); process.exitCode = 1; });
