const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const { transformSync } = require("esbuild");
const path = require("node:path");
const filename = path.resolve(__dirname, "../src/components/admin/accountControlSearch.ts");
const loaded = new Module(filename, module);
loaded._compile(transformSync(fs.readFileSync(filename, "utf8"), { loader: "ts", format: "cjs" }).code, filename);
const { accountControls, findAccountControls, findInteractiveAccountControls, findSuggestedAccountControls } = loaded.exports;
const ids = query => findAccountControls(query).map(control => control.id);
assert.equal(new Set(accountControls.map(control => control.id)).size, accountControls.length);
assert.equal(ids("")[0], "refund");
assert.equal(ids("return money")[0], "refund");
assert.equal(ids("refnd")[0], "refund");
assert.deepEqual(findInteractiveAccountControls("please refund").map(control => control.id), ["refund"], "An exact refund request must not include a fuzzy delivery match");
assert(findInteractiveAccountControls("refnd").some(control => control.id === "refund"), "Typo matching remains available when no direct match exists");
assert(ids("how do i refund this rental").includes("refund"));
assert.equal(ids("how can i give the customer a refund")[0], "refund");
assert.equal(ids("refund £20")[0], "refund", "An amount must not hide the refund control");
assert.equal(findInteractiveAccountControls("refund for a damaged camera")[0].id, "refund", "A natural request must not hide its matching control");
assert.equal(findInteractiveAccountControls("change their email")[0].id, "contact");
assert.equal(findInteractiveAccountControls("charge the card")[0]?.id, "payments", "Charging a saved card must not lead to the refund form");
assert.equal(findInteractiveAccountControls("charge card")[0]?.id, "payments", "Card charges should find the saved-card claim controls");
assert.deepEqual(findInteractiveAccountControls("£20"), [], "An amount alone must not show unrelated controls");
assert.deepEqual(findInteractiveAccountControls("refund the delivery fee because the lens arrived late"), [], "Ambiguous requests must not suggest a single action");
assert.equal(findInteractiveAccountControls("")[0].id, "refund", "The default list remains visible on focus");
assert.equal(ids("add £15 account credit")[0], "credits", "An amount must not hide the credit control");
assert.deepEqual(findSuggestedAccountControls("£20"), [], "An amount alone must not suggest an action");
for (const query of [
  "Request an additional rental payment",
  "Raise the rental price",
  "Change rental total",
  "Send a payment link for an extra charge",
  "£25 additional payment",
  "additonal paymnt",
]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const [control, ...other] = search(query);
    assert.equal(control?.id, "price-adjustment", query);
    assert.deepEqual(other, [], query);
    assert.equal(control.selector, "rental-price-adjustment-tools");
    assert.equal(control.rental, true);
    assert.equal(control.focusOnly, true);
  }
}
for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
  assert.deepEqual(search("Don't request an additional payment"), []);
  assert.deepEqual(search("Should I refund or request an additional payment?"), []);
  assert(!search("Request an additional payment for an overdue fee").some(control => control.id === "price-adjustment"));
  assert(!search("Request an additional payment for delivery").some(control => control.id === "price-adjustment"));
  assert(!search("Charge the saved card for an additional payment").some(control => control.id === "price-adjustment"));
}
assert.equal(ids("how do i refund this booking")[0], "refund", "Generic booking context must not hide the specific refund control");
assert(ids("change the booking dates").includes("dates"), "Booking context must not hide the date control");
assert.deepEqual(findSuggestedAccountControls("show this booking"), [], "Generic booking context alone must not suggest a privileged action");
assert(ids("can you show me his invoices").includes("invoices"));
assert(ids("where can I see her verification").includes("verification"));
assert(ids("please open their delivery quote").includes("delivery"));
assert(findSuggestedAccountControls("can you show me his invoices").some(control => control.id === "invoices"));
assert.deepEqual(findSuggestedAccountControls("can you show me"), [], "generic requests must not suggest arbitrary actions");
assert.deepEqual(findSuggestedAccountControls("show his pterodactyl"), [], "unknown intents must not suggest arbitrary actions");
for (const [question, id] of [
  ["How can I refund £15 because the lens arrived late?", "refund"],
  ["Where can I download the PDF invoice for this customer?", "invoices"],
  ["Why is their Didit verification still waiting for documents?", "verification"],
  ["Can we extend this rental until Friday afternoon?", "extension"],
  ["Can I create a delivery quote to their home in London?", "delivery"],
]) {
  assert(findSuggestedAccountControls(question).some(control => control.id === id), `${question} must suggest ${id}`);
}
assert.deepEqual(findSuggestedAccountControls("Do not refund £15 because the lens arrived late"), []);
assert.deepEqual(findSuggestedAccountControls("don't refund"), [], "A negated refund request must not suggest a refund action");
assert.deepEqual(findSuggestedAccountControls("don’t cancel"), [], "Curly apostrophes must not turn a negated request into an action");
assert.deepEqual(findSuggestedAccountControls("never issue credit"), [], "Negated exact matches must not bypass the safety check");
assert.deepEqual(findInteractiveAccountControls("don't refund"), [], "The search bar must also respect negated actions");
for (const query of ["refund not received", "customer hasn't received refund", "refund has not yet received"]) {
  assert.equal(findInteractiveAccountControls(query)[0]?.id, "refund", `${query} must find the refund control`);
}
assert.deepEqual(findInteractiveAccountControls("not received"), [], "A missing subject must not list arbitrary actions");
assert.deepEqual(findInteractiveAccountControls("don't refund, customer has not received it"), [], "A separately negated action remains blocked");
for (const query of ["no refund", "not refund", "stop the refund", "do not cancel"]) {
  assert.deepEqual(findInteractiveAccountControls(query), [], `Negated action must not be suggested: ${query}`);
  assert.deepEqual(findSuggestedAccountControls(query), [], `Negated fallback must not be suggested: ${query}`);
}
assert.deepEqual(findSuggestedAccountControls("Should I refund the delivery fee because the lens arrived late?"), [], "Ambiguous intents must not choose a control automatically");
assert(ids("the rental is late").includes("late-offer"));
assert(ids("where is the delivery quote for this renter").includes("delivery"));
for (const query of ["delivery address", "pickup location", "courier postcode", "handover schedule"]) {
  assert(ids(query).includes("handover-plan"), `${query} finds the selected rental's handover details`);
}
assert.equal(accountControls.find(control => control.id === "handover-plan").selector, "admin-handover-summary");
assert.equal(accountControls.find(control => control.id === "handover-plan").focusOnly, true, "Opening the handover plan must not change the rental");
assert(ids("how can i help with the verification").includes("verification") === false, "unmapped intent words do not cause a misleading match");
assert(ids("send them a delivery quote").includes("delivery"));
assert(ids("how do i mark the renter returned").includes("record-return"));
assert(ids("mark it as returned").includes("record-return"), "Natural return wording must find the return form");
assert.deepEqual(ids("return").slice(0, 2), ["record-return", "return-time"], "A bare return search should put the return form ahead of the time editor");
assert.equal(findInteractiveAccountControls("return")[0]?.id, "record-return", "The first action for a bare return search must be the canonical return form");
assert.equal(findInteractiveAccountControls("return time")[0]?.id, "return-time", "Explicit time intent must keep the return-time editor first");
assert.equal(findInteractiveAccountControls("change return time")[0]?.id, "return-time", "Explicit return-time wording must remain unchanged");
assert(ids("reschedule the pickup time").includes("pickup"), "Pickup rescheduling should find the pickup control");
assert(ids("refund a specific item").includes("refund"), "Item refund requests should find the rental refund control");
for (const query of ["switch lenses", "swap the camera", "change the lens", "replace a lens"]) {
  assert.equal(findInteractiveAccountControls(query)[0]?.id, "swap", `${query} should open the equipment-change control`);
}
assert.deepEqual(findInteractiveAccountControls("camera"), [], "An item name alone must not choose an action");
assert.deepEqual(findInteractiveAccountControls("do not switch lenses"), [], "Negated equipment changes must not suggest an action");
assert.equal(accountControls.find(control => control.id === "swap").focusOnly, true, "Searching opens the equipment control without submitting a change");
assert(ids("reimburse").includes("refund"));
assert(ids("extend").includes("manage-rental"));
assert(ids("blacklist").includes("restriction"));
assert(ids("subscrption").includes("membership"));
assert(ids("mark picked up").includes("record-pickup"));
assert(ids("mark the equipment as picked up").includes("record-pickup"), "Natural equipment pickup wording must find the pickup control");
assert(ids("mark returned").includes("record-return"));
assert(ids("request a renter review").includes("review-request"));
for (const query of ["resubmit verification", "restart verification", "document resubmission"]) {
  assert(ids(query).includes("verification"), `${query} finds verification review without submitting a provider decision`);
  assert.equal(accountControls.find(control => control.id === "verification").section, "verification");
}
assert.equal(findInteractiveAccountControls("send review")[0]?.id, "review-request", "A review invitation should not be confused with reviewing an extension");
assert.equal(findInteractiveAccountControls("request feedback")[0]?.id, "review-request");
assert(ids("open an insurance case").includes("internal-case"));
for (const query of ["insurance claim", "report lost item", "open damage claim"]) {
  assert.equal(findInteractiveAccountControls(query)[0]?.id, "internal-case", `${query} opens the case control, not a card charge`);
}
assert.equal(findInteractiveAccountControls("mark item returned")[0]?.id, "record-return");
for (const [id, selector] of [["review-request", "admin-review-request"], ["internal-case", "admin-rental-case"]]) {
  const control = accountControls.find(item => item.id === id);
  assert.equal(control.selector, selector);
  assert.equal(control.focusOnly, true, 'search opens the control without sending or submitting');
}
assert(ids("courier quote").includes("manage-rental"));
for (const [query, id, selector] of [["courier quote", "delivery", "admin-delivery-panel"], ["extend rental", "extension", "rental-extension-panel"], ["late fee", "late-offer", "admin-late-extension-open"], ["item swap", "swap", "admin-equipment-change"]]) {
  assert(ids(query).includes(id), `${query} finds its specific control`);
  assert.equal(accountControls.find(control => control.id === id).selector, selector);
}
assert.equal(accountControls.find(control => control.id === "record-pickup").focusOnly, true, "search must not mark a rental picked up without an explicit admin action");
assert.deepEqual(ids("pterodactyl"), []);
const accountSource = fs.readFileSync(path.resolve(__dirname, "../src/components/admin/AccountAdmin.tsx"), "utf8");
const reviewSource = fs.readFileSync(path.resolve(__dirname, "../src/components/admin/RentalReviewRequest.tsx"), "utf8");
const caseSource = fs.readFileSync(path.resolve(__dirname, "../src/components/admin/RentalCasePanel.tsx"), "utf8");
assert.match(reviewSource, /<details[^>]*data-testid="admin-review-request"/);
assert.match(caseSource, /<details[^>]*data-testid="admin-rental-case"/);
const adminSource = fs.readFileSync(path.resolve(__dirname, "../src/app/admin/page.tsx"), "utf8");
const renterSource = fs.readFileSync(path.resolve(__dirname, "../src/components/RenterChat.tsx"), "utf8");
assert.match(adminSource, /if \(!token \|\| authed === false\)/);
assert.match(adminSource, /if \(authed !== true\)/);
assert.match(adminSource, /<AccountAdmin token=\{token\}/);
assert.doesNotMatch(renterSource, /AccountAdmin|admin-control-search/);
assert.match(accountSource, /button instanceof HTMLButtonElement && button\.disabled/);
assert.match(accountSource, /if \(controlIntent\.focusOnly\)\s*\{[\s\S]*?HTMLDetailsElement[\s\S]*?querySelector<HTMLElement>\("summary"\)[\s\S]*?focusTarget\.focus\(\);\s*\}\s*else if \(button\.getAttribute\("aria-expanded"\) !== "true"\) button\.click\(\)/, "details receive keyboard focus on their summary and already open controls are not closed");
assert.match(accountSource, /group = group\.parentElement\?\.closest\("details"\)/, "all nested disclosure ancestors open before focusing the control");
assert.match(accountSource, /selected\.id !== controlIntent\.accountId/);
assert.match(accountSource, /managedRental\?\.id !== controlIntent\.bookingId/);
console.log("Admin control search: synonym, typo, scope and guarded-action checks passed.");
