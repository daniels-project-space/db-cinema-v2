const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const source = path => fs.readFileSync(path, "utf8");
const backend = source("convex/adminGaffer.ts");
const scope = source("convex/adminGafferScope.ts");
const ui = source("src/components/admin/GafferDiditReviewDraft.tsx");
const parent = source("src/components/admin/AdminGaffer.tsx");
const didit = source("convex/didit.ts");
const check = (text, pattern) => assert.match(text, pattern);
check(backend, /selectedDiditReview/);
check(backend, /result\.decision !== "In Review"/);
check(backend, /current\.sessionId !== target\.sessionId/);
check(scope, /assertAdminGafferRentalScope\(ctx, \{ \.\.\.args, includeArchive: true \}\)/);
check(scope, /booking\.idVerifyStatus !== "manual_review"/);
check(scope, /hasValidPaidCheckoutTimestamp\(booking\)/);
check(ui, /useAction\(api\.didit\.adminReview\)/);
check(ui, /useAction\(api\.didit\.adminResubmissionOptions\)/);
check(ui, /expectedReviewEvent: draft\.event/);
check(ui, /resubmissionSessionId: draft\.sessionId/);
check(ui, /inFlight\.current \|\| locked/);
check(ui, /setLocked\(true\)/);
check(parent, /validGafferDiditReviewDraft\(result\.diditReviewDraft\)/);
check(didit, /assertDisplayedReviewSession\(expectedSessionId, sessionId, expectedReviewEvent/);
check(didit, /validatedResubmissionNodes\(preview, session, booking\.guestEmail, requestedNodes\)/);
// Exercise the actual draft validator without loading React or the application.
const validator = ui.slice(ui.indexOf("export type GafferDiditReviewDraft"), ui.indexOf("type Step ="));
const js = ts.transpile(validator, { module: ts.ModuleKind.CommonJS });
const exportsObject = {};
new Function("exports", js)(exportsObject);
const valid = exportsObject.validGafferDiditReviewDraft;
assert.equal(valid({ decision: "approve", sessionId: "session", event: { id: null, at: null } }), true);
assert.equal(valid({ decision: "resubmit", sessionId: "session", event: { id: "event", at: 123 } }), true);
for (const value of [null, {}, { decision: "approve", sessionId: "", event: {} },
  { decision: "approve", sessionId: "session", event: { id: null, at: -1 } },
  { decision: "other", sessionId: "session", event: { id: null, at: null } }]) assert.equal(valid(value), false);
console.log("Admin Gaffer Didit review checks passed.");
