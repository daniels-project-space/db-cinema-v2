const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const writers = {
  "convex/bookings.ts": {
    checkoutCreationRejected: "fencedInternalMutation", createPending: "fencedInternalMutation", placeHolds: "fencedInternalMutation",
    releaseExpiredHolds: "fencedInternalMutation", expireUnpaidPending: "fencedInternalMutation", recordPaidCheckoutReceipt: "fencedInternalMutation",
    restoreReleasedVerificationHold: "fencedInternalMutation", confirm: "fencedInternalMutation", attachAddon: "fencedInternalMutation",
    adminSetStatus: "fencedMutation", managerRecordHandover: "fencedInternalMutation", markReturnedStatus: "fencedInternalMutation", setDiditResult: "fencedInternalMutation", _finalizeCancellation: "fencedInternalMutation",
  },
  "convex/bookingStockClaims.ts": {
    prepare: "fencedInternalMutation", lease: "fencedInternalMutation", record: "fencedInternalMutation", releaseLease: "fencedInternalMutation",
    finishRecoveryAttempt: "fencedInternalMutation", deferFailedRecovery: "fencedInternalMutation",
  },
  "convex/diditShadow.ts": { recordProviderEvent: "fencedInternalMutation", markPromotedReconciled: "fencedInternalMutation" },
  "convex/rentalAdditionState.ts": {
    prepare: "fencedInternalMutation", bindSession: "fencedInternalMutation", markPaidDraftCreditReview: "fencedInternalMutation",
    markPaid: "fencedInternalMutation", markZeroDraftReceipt: "fencedInternalMutation", apply: "fencedInternalMutation", close: "fencedInternalMutation",
  },
  "convex/rentalSwapState.ts": {
    close: "fencedInternalMutation", finalizeAsyncPaymentFailure: "fencedInternalMutation", closeAcceptedWithoutPayment: "fencedInternalMutation",
    customerDecline: "fencedMutation", apply: "fencedInternalMutation",
  },
  "convex/operatorCancellationState.ts": { begin: "fencedInternalMutation" },
  "convex/sync.ts": {
    applyCatalog: "fencedInternalMutation", applySharedStock: "fencedInternalMutation", applyManagerMarketingTags: "fencedInternalMutation",
    setSuppressed: "fencedInternalMutation", suppressByIds: "fencedInternalMutation", setItemTypes: "fencedMutation", reclassify: "fencedMutation", applyClassification: "fencedMutation",
  },
  "convex/marketingAdmin.ts": { save: "fencedMutation", finishSave: "fencedInternalMutation", seedIdentified: "fencedInternalMutation" },
  "convex/rentalExtensions.ts": { prepare: "fencedInternalMutation", close: "fencedInternalMutation", applyPaid: "fencedInternalMutation" },
  "convex/changes.ts": { _applyReschedule: "fencedInternalMutation" },
  "convex/rentalOperations.ts": {
    changePickupTime: "fencedMutation",
    changeHandoverTimes: "fencedMutation",
    reschedule: "fencedMutation",
    finishDateStockTransferCommit: "fencedInternalMutation",
    finishDateStockTransferAbort: "fencedInternalMutation",
  },
};

for (const [file, expected] of Object.entries(writers)) {
  const full = path.join(__dirname, "..", file);
  const source = ts.createSourceFile(file, fs.readFileSync(full, "utf8"), ts.ScriptTarget.Latest, true);
  const found = new Map();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement) || !statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer || !ts.isCallExpression(declaration.initializer)) continue;
      if (ts.isIdentifier(declaration.initializer.expression)) found.set(declaration.name.text, declaration.initializer.expression.text);
    }
  }
  for (const [name, registration] of Object.entries(expected))
    assert.equal(found.get(name), registration, `${file}:${name} must retain the reviewed stock fence`);
}
console.log("PASS reviewed stock-affecting mutation registrations retain their experimental write fences; additional writers still require audit.");
