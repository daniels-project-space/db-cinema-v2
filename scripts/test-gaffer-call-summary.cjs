const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root, "src/lib/gafferCallSummary.ts"), "utf8");
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const moduleObject = { exports: {} };
new Function("module", "exports", compiled)(moduleObject, moduleObject.exports);
const { callSummaryPoints, preferredCallSummaryPoints, groupCallSummaryPoints } = moduleObject.exports;

assert.deepEqual(callSummaryPoints("Gaffer greeted the caller. The caller requested an FX3 for Friday. Gaffer quoted £120."), ["The caller requested an FX3 for Friday.", "Gaffer quoted £120."]);
assert.deepEqual(callSummaryPoints("Gaffer greeted them. The renter asked about an FX3 for Friday."), ["The renter asked about an FX3 for Friday."], "a pronoun-only greeting is removed while the substantive renter request remains");
assert.deepEqual(callSummaryPoints("Gaffer welcomed her."), [], "pronoun-only greetings do not appear in the call summary");
assert.deepEqual(callSummaryPoints("- **Gaffer greeted the caller.**\n- **The caller requested an FX3.**\n- The caller requested an FX3."), ["The caller requested an FX3."], "provider emphasis must not expose social-only points or defeat deduplication");
assert.deepEqual(callSummaryPoints("- The customer asked about delivery.\n- Gaffer sent a quote.\n- The customer will confirm."), ["The customer asked about delivery.", "Gaffer sent a quote.", "The customer will confirm."]);
assert.deepEqual(callSummaryPoints("1.5 days remain on the rental.\n-£50 adjustment requested.\n2. The renter will confirm."), ["1.5 days remain on the rental.", "-£50 adjustment requested.", "The renter will confirm."], "list formatting must not change decimal durations or signed amounts");
assert.deepEqual(callSummaryPoints("Gaffer greeted the caller and confirmed the booking was cancelled."), ["Gaffer confirmed the booking was cancelled."]);
assert.deepEqual(callSummaryPoints("Gaffer greeted the caller and the caller requested a refund."), ["The caller requested a refund."], "removing a greeting must not wrongly attribute the renter's request to Gaffer");
assert.deepEqual(callSummaryPoints("Gaffer welcomed the customer and they asked for delivery."), ["They asked for delivery."], "a pronoun-led second clause must keep its original subject");
assert.deepEqual(callSummaryPoints("The assistant welcomed the customer and explained the return time."), ["The assistant explained the return time."]);
const namedActor = "Gaffer greeted the caller and Alex requested a £50 refund.";
const teamActor = "Gaffer greeted the caller and the accounts team confirmed the refund was pending.";
assert.deepEqual(callSummaryPoints(namedActor), ["Alex requested a £50 refund."], "remove greeting narration while preserving the named renter's request");
assert.deepEqual(callSummaryPoints(teamActor), ["The accounts team confirmed the refund was pending."], "remove greeting narration while preserving the team's explicit action");
const ambiguousContinuation = "Gaffer greeted the caller and confirmed bookings were discussed.";
assert.deepEqual(callSummaryPoints(ambiguousContinuation), [ambiguousContinuation], "do not turn a possible adjective into an action by Gaffer");
assert.deepEqual(callSummaryPoints("Gaffer greeted the caller. Mr. Jones asked about the Sony FX3."), ["Mr. Jones asked about the Sony FX3."]);
assert.deepEqual(callSummaryPoints("The caller asked about lenses, e.g. Sony GM. Gaffer offered a quote."), ["The caller asked about lenses, e.g. Sony GM.", "Gaffer offered a quote."], "abbreviations do not split an actionable summary point");
assert.deepEqual(callSummaryPoints("The call began with a greeting."), []);
assert.deepEqual(callSummaryPoints("The caller greeted Gaffer. Gaffer thanked the customer. The caller asked to extend until Friday."), ["The caller asked to extend until Friday."], "social-only statements are omitted without dropping the request");
assert.deepEqual(callSummaryPoints("The caller thanked Gaffer for confirming the £50 refund."), ["The caller thanked Gaffer for confirming the £50 refund."], "a meaningful fact in a social sentence is retained");
assert.deepEqual(callSummaryPoints("The caller said goodbye to Gaffer. Gaffer ended the call. The caller requested a refund."), ["The caller requested a refund."], "closing pleasantries do not clutter the summary");
assert.deepEqual(callSummaryPoints("The caller ended the call after requesting a refund."), ["The caller ended the call after requesting a refund."], "a substantive closing sentence is retained");
assert.deepEqual(callSummaryPoints("Gaffer greeted the caller and introduced itself."), []);
assert.deepEqual(callSummaryPoints("Gaffer greeted the caller and introduced themselves."), [], "a neutral-pronoun introduction is not an actionable summary");
assert.deepEqual(callSummaryPoints("Gaffer introduced themselves to the caller. The caller requested an FX3."), ["The caller requested an FX3."], "standalone introductions do not clutter call summaries");
assert.deepEqual(callSummaryPoints("Gaffer introduced themselves and quoted £120."), ["Gaffer introduced themselves and quoted £120."], "an introduction containing a quote is retained");
assert.deepEqual(callSummaryPoints("Gaffer greeted the caller and introduced themselves and confirmed the booking."), ["Gaffer confirmed the booking."], "keep the substantive update after an introduction");
assert.deepEqual(callSummaryPoints("- The caller requested an FX3.\n- The caller requested an FX3.\n- The caller asked about delivery."), ["The caller requested an FX3.", "The caller asked about delivery."], "repeated provider summary points are displayed once");
assert.deepEqual(callSummaryPoints("- The caller requested an FX3.\n- the caller requested an fx3\n- Was the FX3 available?\n- The FX3 was available."), ["The caller requested an FX3.", "Was the FX3 available?", "The FX3 was available."], "formatting variants are deduplicated without conflating a question and a statement");
assert.deepEqual(callSummaryPoints("### Overview\n- Gaffer greeted Alex and introduced itself.\n- They asked about an FX3 kit.\n- The caller thanked Gaffer for the help."), ["They asked about an FX3 kit."], "generic headings and complete social-only observations are omitted");
assert.deepEqual(callSummaryPoints("**Call summary:**\n1. The assistant welcomed Dr. Jones.\n- The caller thanked the agent for their time.\n- **The customer requested Saturday at 10:00.**"), ["The customer requested Saturday at 10:00."], "bold headings and named greetings leave the actual request intact");
assert.deepEqual(callSummaryPoints("### Resolution: payment has not cleared.\n### Rental timing\nGaffer greeted Alex and quoted £120.\nThe caller thanked Gaffer for help with the £50 refund.\nThe caller thanked Gaffer for the help and asked to return on Sunday.\nGaffer welcomed Alex at 10:00 before confirming pickup."), ["Resolution: payment has not cleared.", "Rental timing", "Gaffer greeted Alex and quoted £120.", "The caller thanked Gaffer for help with the £50 refund.", "The caller thanked Gaffer for the help and asked to return on Sunday.", "Gaffer welcomed Alex at 10:00 before confirming pickup."], "substantive headings, timing, pricing, rental changes and resolution are kept verbatim");
assert.deepEqual(callSummaryPoints("Gaffer greeted Alex and Priya about delivery.\nGaffer greeted First Rental.\nThe time remained unconfirmed."), ["Gaffer greeted Alex and Priya about delivery.", "Gaffer greeted First Rental.", "The time remained unconfirmed."], "ambiguous and operational nouns in a candidate name are kept");
assert.deepEqual(callSummaryPoints(null), []);
assert.deepEqual(callSummaryPoints({ text: "Malformed provider value" }), [], "unexpected provider data cannot crash the call history");
assert.deepEqual(preferredCallSummaryPoints("The renter requested an FX3.", undefined), ["The renter requested an FX3."], "the list summary remains visible before detail loads");
assert.deepEqual(preferredCallSummaryPoints("The renter requested an FX3.", null), [], "a loaded empty summary does not revive an older list summary");
assert.deepEqual(preferredCallSummaryPoints("The renter requested an FX3.", "Gaffer greeted the caller."), [], "a greeting-only detailed summary does not revive an older list summary");
assert.deepEqual(preferredCallSummaryPoints("The renter requested an FX3.", "Gaffer quoted £120."), ["Gaffer quoted £120."], "a substantive detailed summary takes precedence");
const groupedSummary = groupCallSummaryPoints([
  "The renter requested an FX3 for Friday.",
  "The booking is for one camera and a 24–70mm lens.",
  "Gaffer checked availability and quoted £120.",
  "The renter will send their proof of address tomorrow.",
  "Agreed next step: renter to provide the pickup time.",
  "The pickup time is still unconfirmed.",
  "Caller prefers a text reply.",
]);
assert.deepEqual(groupedSummary.map(({ id }) => id), ["intent", "facts", "actions", "next", "open", "notes"], "only populated summary sections are shown in a stable order");
assert.deepEqual(groupedSummary.map(({ points }) => points).flat().sort(), [
  "The renter requested an FX3 for Friday.",
  "The booking is for one camera and a 24–70mm lens.",
  "Gaffer checked availability and quoted £120.",
  "The renter will send their proof of address tomorrow.",
  "Agreed next step: renter to provide the pickup time.",
  "The pickup time is still unconfirmed.",
  "Caller prefers a text reply.",
].sort(), "grouping preserves each substantive point exactly once, including unmatched notes");
assert.deepEqual(groupedSummary.find(({ id }) => id === "next").points, [
  "The renter will send their proof of address tomorrow.",
  "Agreed next step: renter to provide the pickup time.",
], "future and explicitly agreed renter actions get a dedicated Next steps section");
assert.equal(groupedSummary.find(({ id }) => id === "open").points[0], "The pickup time is still unconfirmed.", "pending facts are surfaced under Still open");
assert.equal(groupCallSummaryPoints(["Alex requested a £50 refund."])[0].id, "intent", "named renter requests are separated from booking facts");
const resolvedPickup = groupCallSummaryPoints([
  "The pickup time is still unconfirmed.",
  "Gaffer confirmed the pickup time for 10:00.",
]);
assert(!resolvedPickup.some(({ id }) => id === "open"), "a later matching confirmation must not leave a stale pickup warning under Still open");
assert(resolvedPickup.find(({ id }) => id === "facts").points.includes("The pickup time is still unconfirmed."), "superseded status remains available as history without implying it is current");
const currentOpen = groupCallSummaryPoints([
  "The pickup time is unconfirmed.",
  "Gaffer confirmed the pickup time, but the delivery payment is still pending.",
]);
assert.deepEqual(currentOpen.find(({ id }) => id === "open").points, ["Gaffer confirmed the pickup time, but the delivery payment is still pending."], "a later open state remains visible while an older resolved state is kept out of Still open");
assert(!groupCallSummaryPoints(["The payment is no longer pending."]).some(({ id }) => id === "open"), "negated pending state is not presented as unresolved");
assert(groupCallSummaryPoints(["The booking is not yet confirmed."]).some(({ id }) => id === "open"), "not-yet-confirmed state remains actionable");
const unrelatedBookingUpdate = groupCallSummaryPoints([
  "The booking payment is still pending.",
  "Gaffer confirmed the booking pickup time for 10:00.",
]);
assert.deepEqual(unrelatedBookingUpdate.find(({ id }) => id === "open")?.points, [
  "The booking payment is still pending.",
], "confirmation of a booking's pickup time does not clear a pending payment");
const unrelatedPaymentUpdate = groupCallSummaryPoints([
  "The refund payment is still pending.",
  "The original rental payment has been confirmed.",
]);
assert.deepEqual(unrelatedPaymentUpdate.find(({ id }) => id === "open")?.points, [
  "The refund payment is still pending.",
], "confirmation of the original payment does not clear a pending refund");
const mixedStatus = "The refund is still pending, but Gaffer confirmed the pickup time.";
assert.deepEqual(groupCallSummaryPoints([mixedStatus]).find(({ id }) => id === "open")?.points, [mixedStatus],
  "a confirmed pickup in the same summary point does not clear the open refund");
const refundPending = "The refund is still pending.";
assert.deepEqual(groupCallSummaryPoints([refundPending, "The refund will be approved after the team checks it."]).find(({ id }) => id === "open")?.points, [refundPending],
  "an expected future approval does not settle a pending refund");
const firstRefundPending = "The £50 refund for DBC-AAAA1234 is still pending.";
const cameraRefundPending = "The £50 refund for the camera on DBC-AAAA1234 is still pending.";
for (const update of [
  "The £50 refund for the tripod on DBC-AAAA1234 was confirmed.",
  "The £50 refund on DBC-AAAA1234 was confirmed.",
  "The £50 refund for the camera and tripod on DBC-AAAA1234 was confirmed.",
]) {
  assert.deepEqual(groupCallSummaryPoints([cameraRefundPending, update]).find(({ id }) => id === "open")?.points, [cameraRefundPending],
    `A different, missing or multi-item scope must not resolve the camera refund: ${update}`);
}
assert(!groupCallSummaryPoints([cameraRefundPending, "The camera refund of £50 on DBC-AAAA1234 was confirmed."]).some(({ id }) => id === "open"),
  "The same explicitly named item can resolve despite word order");
const pendingCameraPickup = "The pickup for the FX3 is still pending.";
assert.deepEqual(groupCallSummaryPoints([pendingCameraPickup, "The pickup for the tripod was confirmed."]).find(({ id }) => id === "open")?.points, [pendingCameraPickup],
  "Confirming a different item's pickup must not hide an open pickup");
assert(!groupCallSummaryPoints([pendingCameraPickup, "The FX3 pickup was confirmed."]).some(({ id }) => id === "open"),
  "The same explicitly named item's pickup can resolve");
const firstGenericRefund = "The £50 refund is still pending.";
const secondGenericRefund = "The £50 refund is awaiting approval.";
assert.deepEqual(groupCallSummaryPoints([firstGenericRefund, secondGenericRefund, "The £50 refund was confirmed."]).find(({ id }) => id === "open")?.points,
  [firstGenericRefund, secondGenericRefund], "One generic confirmation cannot identify which of two identical open refunds it resolved");
const unidentifiedRefund = "The refund is still pending.";
assert.deepEqual(groupCallSummaryPoints([unidentifiedRefund, firstGenericRefund, "The £50 refund was confirmed."]).find(({ id }) => id === "open")?.points,
  [unidentifiedRefund, firstGenericRefund], "An unspecified open refund may be the same issue and makes a same-amount confirmation ambiguous");
const cameraA = "The £50 refund for camera A is pending.";
assert.deepEqual(groupCallSummaryPoints([cameraA, "The £50 refund for the camera was confirmed."]).find(({ id }) => id === "open")?.points,
  [cameraA], "A missing item suffix must not resolve a specific camera's refund");
for (const update of [
  "The £25 refund for DBC-AAAA1234 was confirmed.",
  "The £50 refund for DBC-BBBB5678 was confirmed.",
  "The £50 refund was confirmed.",
  "The £50 refund for DBC-AAAA1234 and DBC-BBBB5678 was confirmed.",
]) {
  assert.deepEqual(groupCallSummaryPoints([firstRefundPending, update]).find(({ id }) => id === "open")?.points, [firstRefundPending],
    `A different or insufficiently identified settlement must not hide the first refund: ${update}`);
}
assert(!groupCallSummaryPoints([firstRefundPending, "The £50.00 refund for dbc-aaaa1234 was confirmed."]).some(({id}) => id === "open"),
  "Matching explicit amount and booking reference resolve the pending refund despite formatting differences");
const pendingGbp = "The 50 GBP refund for DBC-AAAA1234 is pending.";
for (const update of ["The 25 GBP refund for DBC-AAAA1234 was confirmed.", "The 25 pounds refund for DBC-AAAA1234 was confirmed."]) {
  assert.deepEqual(groupCallSummaryPoints([pendingGbp, update]).find(({id}) => id === "open")?.points, [pendingGbp],
    `A different amount written without a pound sign must not clear the open refund: ${update}`);
}
assert(!groupCallSummaryPoints([pendingGbp, "The £50 refund for DBC-AAAA1234 was confirmed."]).some(({id}) => id === "open"),
  "Equivalent GBP and pound-sign amounts resolve the same refund");
assert(!groupCallSummaryPoints(["The payment of GBP 1,050.50 for DBC-AAAA1234 is pending.", "The payment of 1050.5 pounds for DBC-AAAA1234 was confirmed."]).some(({id}) => id === "open"),
  "Currency words retain amount matching for formatted payments");
assert(!groupCallSummaryPoints(["The £1,050.50 refund for DBC-AAAA1234 is pending.", "The refund confirmed for DBC-AAAA1234 was £1050.5."]).some(({id}) => id === "open"),
  "Grouping separators and sentence-ending punctuation preserve the amount match");
const pendingPickup = "The pickup for DBC-AAAA1234 is still unconfirmed.";
for (const update of [
  "Pickup was confirmed for DBC-BBBB5678.",
  "Pickup was confirmed.",
  "Pickup was confirmed for DBC-AAAA1234 and DBC-BBBB5678.",
]) {
  assert.deepEqual(groupCallSummaryPoints([pendingPickup, update]).find(({ id }) => id === "open")?.points, [pendingPickup],
    `A different or insufficiently identified pickup must not hide a booking's open item: ${update}`);
}
assert(!groupCallSummaryPoints([pendingPickup, "Pickup was confirmed for dbc-aaaa1234."]).some(({ id }) => id === "open"),
  "The same booking’s later confirmed pickup resolves its open item");
assert.deepEqual(groupCallSummaryPoints(["The payment is still pending.", "The payment for DBC-AAAA1234 cleared."]).find(({ id }) => id === "open")?.points,
  ["The payment is still pending."], "A new booking reference does not identify a previously unspecified pending payment");
const outstandingPayment = "The £200.00 payment for DBC-AAAA1234 is still pending.";
for (const status of ["The £25 payment for DBC-AAAA1234 cleared.", "The payment for DBC-AAAA1234 cleared."]) {
  assert.deepEqual(groupCallSummaryPoints([outstandingPayment, status]).find(({ id }) => id === "open")?.points,
    [outstandingPayment], "An unrelated or unidentified payment must leave the original amount open");
}
assert(!groupCallSummaryPoints([outstandingPayment, "The £200 payment for DBC-AAAA1234 cleared."]).some(({ id }) => id === "open"),
  "A later payment with the same amount and reference clears the open item");
for (const [pending, update] of [
  ["The verification failed.", "Gaffer sent a verification link."],
  ["The pickup time is still unconfirmed.", "Gaffer sent a pickup reminder."],
  ["The refund is pending.", "Gaffer sent a refund request."],
  ["The invoice is pending.", "Gaffer sent an invoice reminder."],
  ["The invoice is pending.", "The invoice link was sent."],
]) {
  const sections = groupCallSummaryPoints([pending, update]);
  assert.deepEqual(sections.find(({ id }) => id === "open")?.points, [pending], `A communication does not resolve its underlying issue: ${update}`);
}
for (const point of [
  "The payment failed and Gaffer sent a new payment link.",
  "The refund is pending and Gaffer sent the invoice.",
]) {
  assert.deepEqual(groupCallSummaryPoints([point]).find(({ id }) => id === "open")?.points, [point],
    `The open issue stays visible when the same bullet also reports a communication: ${point}`);
}
for (const [pending, update] of [
  ["The invoice is pending.", "Gaffer sent the invoice."],
  ["The invoice is pending.", "The invoice has been sent."],
  ["The follow-up is pending.", "The follow-up email was sent."],
  ["The courier delivery is pending.", "The courier delivered the equipment."],
]) {
  assert(!groupCallSummaryPoints([pending, update]).some(({ id }) => id === "open"), `A completed delivery clears its own open issue: ${update}`);
}
const ui = fs.readFileSync(path.join(root, "src/components/admin/GafferCalls.tsx"), "utf8");
const pendingConfirmation = "The pickup for DBC-AAAA1234 is pending.";
for (const [pending, update] of [
  ["Proof of address for DBC-AAAA1234 is pending.", "The passport for DBC-AAAA1234 was approved."],
  ["The selfie for DBC-AAAA1234 is pending.", "The identity document for DBC-AAAA1234 was approved."],
  ["Verification for DBC-AAAA1234 is pending.", "The proof of address for DBC-AAAA1234 was approved."],
  ["Verification for DBC-AAAA1234 is pending.", "Verification of proof of address for DBC-AAAA1234 was approved."],
]) {
  assert.deepEqual(groupCallSummaryPoints([pending, update]).find(({id}) => id === "open")?.points, [pending],
    `A different verification component must not close the outstanding issue: ${update}`);
}
assert(!groupCallSummaryPoints(["Proof of address for DBC-AAAA1234 is pending.", "Address proof for DBC-AAAA1234 was approved."]).some(({id}) => id === "open"),
  "Approval of the same document resolves its pending status");
for (const update of [
  "The pickup hasn't been confirmed for DBC-AAAA1234.",
  "The pickup wasn’t confirmed for DBC-AAAA1234.",
  "The pickup will be confirmed for DBC-AAAA1234.",
  "The pickup is confirmed for DBC-AAAA1234 if payment clears.",
]) {
  assert(groupCallSummaryPoints([pendingConfirmation, update]).find(({ id }) => id === "open")?.points.includes(pendingConfirmation),
    `A negated or conditional confirmation cannot close the pending pickup: ${update}`);
}
assert.match(ui, /preferredCallSummaryPoints\(c\.summary,\s*hasCurrentDetail\s*\?\s*detail\.summary\s*:\s*undefined\)/);
assert.match(ui, /groupCallSummaryPoints\(summaryPoints\)/);
assert.match(ui, /section\.label/);
assert.match(ui, /Open the transcript for details/);
assert.match(ui, /detail\.turns\.map\(\(t, i\)\s*=>/);
assert.match(ui, /\{t\.message\}/, "the full provider transcript remains visible when an admin opens a call");
console.log("Gaffer call summary tests passed");

for (const [pending, update] of [
  ["The rental payment is pending.", "The deposit payment was confirmed."],
  ["The delivery refund is pending.", "The rental refund was confirmed."],
  ["The refund is pending.", "The refund was approved."],
  ["The refund is pending.", "The refund is not pending because it failed."],
  ["The membership payment is pending.", "The rental payment cleared."],
]) {
  assert.deepEqual(groupCallSummaryPoints([pending, update]).find(({ id }) => id === "open")?.points?.filter(point => point === pending), [pending],
    `A different payment or an uncompleted refund must not resolve the original issue: ${update}`);
}
assert(!groupCallSummaryPoints(["The rental payment is pending.", "The rental payment cleared."]).some(({id}) => id === "open"),
  "The matching settled payment resolves its own issue.");
assert.deepEqual(groupCallSummaryPoints(["The refund is pending.", "The refund is no longer pending if the bank accepts it."])
  .find(({id}) => id === "open")?.points?.filter(point => point === "The refund is pending."), ["The refund is pending."],
  "Conditional removal of a pending state cannot establish a settled refund.");
const pickupAtTen = "The pickup at 10:00 on Friday is pending.";
for (const update of ["The pickup at 11:00 on Friday was confirmed.", "The pickup at 10:00 on Saturday was confirmed.", "The pickup was confirmed."]) {
  assert.deepEqual(groupCallSummaryPoints([pickupAtTen, update]).find(({id}) => id === "open")?.points?.filter(point => point === pickupAtTen), [pickupAtTen],
    `A different or unidentified handover time must not clear the pending one: ${update}`);
}
assert(!groupCallSummaryPoints([pickupAtTen, "The pickup at 10am on Friday was confirmed."]).some(({id}) => id === "open"),
  "Equivalent handover times match across clock formats.");
// Providers may abbreviate references or include the full identifier. A
// different reference must not clear an outstanding issue just because it is
// longer or shorter than the public eight-character booking reference.
for (const [pending, update] of [
  ["The pickup for DBC-AAAA123456 is pending.", "The pickup for DBC-BBBB123456 was confirmed."],
  ["The £50 refund for DBC-ABC is pending.", "The £50 refund for DBC-XYZ was confirmed."],
  ["The £50 refund for DBC-R-AAAA123456 is pending.", "The £50 refund for DBC-R-BBBB123456 was confirmed."],
]) {
  assert.deepEqual(groupCallSummaryPoints([pending, update]).find(({ id }) => id === "open")?.points, [pending],
    `Different provider reference must not resolve the issue: ${update}`);
}
assert(!groupCallSummaryPoints(["The pickup for DBC-AAAA123456 is pending.", "The pickup for dbc-aaaa123456 was confirmed."])
  .some(({ id }) => id === "open"), "The same expanded reference still resolves its own issue.");

// A matching item and amount do not make different dated refunds the same
// issue; repeated descriptors can also describe more than one physical item.
for (const [pending, update] of [
  ["The £50 refund for the camera on Monday is pending.", "The £50 refund for the camera on Tuesday was confirmed."],
  ["The £50 refund for the camera on 2026-12-01 is pending.", "The £50 refund for the camera on 2026-12-02 was confirmed."],
  ["The £50 refund for the camera on Monday is pending.", "The £50 refund for the camera was confirmed."],
  ["The £50 refund for the camera is pending.", "The £50 refund for the camera on Monday was confirmed."],
  ["The pickup for the camera is pending.", "The pickup for the camera on Monday was confirmed."],
  ["The £50 refund for camera and camera is pending.", "The £50 refund for camera was confirmed."],
]) {
  assert.deepEqual(groupCallSummaryPoints([pending, update]).find(({ id }) => id === "open")?.points, [pending],
    `Different or incomplete date/item scope must not resolve the issue: ${update}`);
}
assert(!groupCallSummaryPoints(["The £50 refund for the camera on Monday is pending.", "The £50 refund for the camera on Monday was confirmed."])
  .some(({ id }) => id === "open"), "A matching item, amount and explicit day still resolve.");
assert(!groupCallSummaryPoints(["The £50 refund for the camera is pending.", "The £50 refund for the camera was confirmed."])
  .some(({ id }) => id === "open"), "An unambiguous matching item with no date on either side still resolves.");
const pendingTen = "The pickup for the camera at 10am is pending.";
assert.deepEqual(groupCallSummaryPoints([pendingTen, "The pickup for the camera was confirmed."])
  .find(({ id }) => id === "open")?.points, [pendingTen], "A confirmation without the recorded time cannot resolve a time-specific pickup.");
const pendingEleven = "The pickup for the camera at 11am is pending.";
assert.deepEqual(groupCallSummaryPoints([pendingTen, pendingEleven, "The pickup for the camera at 10am was confirmed."])
  .find(({ id }) => id === "open")?.points, [pendingTen, pendingEleven], "Two potentially related pickup issues remain visible without unique identities.");
assert(!groupCallSummaryPoints(["The pickup time is still unconfirmed.", "Gaffer confirmed the pickup time for 10:00."])
  .some(({ id }) => id === "open"), "A single generic unconfirmed pickup time may resolve when the time is supplied.");
