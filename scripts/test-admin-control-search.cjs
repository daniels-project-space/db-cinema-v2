const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const { buildSync } = require("esbuild");
const path = require("node:path");
const filename = path.resolve(__dirname, "../src/components/admin/accountControlSearch.ts");
const loaded = new Module(filename, module);
loaded._compile(buildSync({ entryPoints: [filename], bundle: true, platform: "node", format: "cjs", write: false }).outputFiles[0].text, filename);
const { accountControls, findAccountControls, findInteractiveAccountControls, findSuggestedAccountControls, isPickupStockReviewRequest } = loaded.exports;
const ids = query => findAccountControls(query).map(control => control.id);
for (const query of [
  "Subscription credit recovery",
  "Check subscription credit sync",
  "Review missing membership invoice credit",
  "Recover the plan credit for an invoice",
]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const controls = search(query);
    assert.deepEqual(controls.map(control => control.id), ["subscription-credit-recovery"], query);
    assert.equal(controls[0].section, "billing");
    assert.equal(controls[0].view, "invoices");
    assert.equal(controls[0].profileSelector, "membership-invoice-recovery");
    assert(!controls[0].rental, "Recovery is scoped to the selected account");
  }
}
for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
  assert.deepEqual(search("Do not check subscription credit sync"), []);
  assert.deepEqual(search("Check subscription credit sync and refund the rental"), []);
  assert.deepEqual(search("Check subscription credit sync and change the rental dates"), []);
  assert.equal(search("Check account credit balance")[0]?.id, "credits");
  assert.equal(search("Change subscription")[0]?.id, "membership");
}
for (const query of ["Check in gear", "Check in the equipment", "Check in rented items", "Check in this rental"]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const controls = search(query);
    assert.deepEqual(controls.map(control => control.id), ["record-return"], query);
    assert.equal(controls[0].selector, "rental-action-return", query);
  }
}
assert.deepEqual(findInteractiveAccountControls("Do not check in gear"), []);
for (const query of ["Reconcile paid stock", "Check paid rental stock", "Paid stock recovery"]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const [control, ...rest] = search(query);
    assert.equal(control?.id, "paid-stock-recovery", query);
    assert.equal(control.selector, "paid-rental-stock-reconcile");
    assert.equal(control.focusOnly, true);
    assert.deepEqual(rest, []);
  }
}
assert.deepEqual(findSuggestedAccountControls("Reconcile paid stock and refund the rental"), []);
assert.deepEqual(findInteractiveAccountControls("Do not reconcile paid stock"), []);
for (const [id, queries] of [
  ["addition-review", ["Check equipment addition payment recovery", "View equipment addition status", "Review the item addition"]],
  ["swap-review", ["Equipment change needs review", "Review equipment change", "Check swap payment", "View exchange status"]],
]) {
  for (const query of queries) for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const controls = search(query);
    assert.deepEqual(controls.map(control => control.id), [id], query);
    assert.equal(controls[0].focusOnly, true, query);
    assert.equal(controls[0].rental, true, query);
  }
}
assert.deepEqual(findInteractiveAccountControls("Review equipment change and refund the rental"), []);
assert.deepEqual(findInteractiveAccountControls("Do not review equipment addition"), []);
assert.equal(new Set(accountControls.map(control => control.id)).size, accountControls.length);
assert.equal(ids("")[0], "refund");
assert.equal(ids("return money")[0], "refund");
for (const query of ["Rental Manager sync", "Has this rental synced to Rental Manager?", "Open the Rental Manager delivery receipt"]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const [control, ...rest] = search(query);
    assert.equal(control?.id, "manager-sync-status");
    assert.equal(control.selector, "rental-manager-sync-status");
    assert.equal(control.focusOnly, true);
    assert.deepEqual(rest, []);
  }
}
assert.deepEqual(findInteractiveAccountControls("Check Rental Manager sync and refund the rental"), []);
for (const query of ["Checkout payment status", "Was this booking paid for?", "Did the payment go through?"]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const controls = search(query);
    assert.deepEqual(controls.map(control => control.id), ["checkout-payment-status"], query);
    assert.equal(controls[0].selector, "rental-checkout-payment-status");
    assert.equal(controls[0].focusOnly, true);
  }
}
assert.deepEqual(findInteractiveAccountControls("Check checkout payment status and refund the rental"), []);
for (const query of ["Customer requests", "Review customer requests", "Show pending renter requests", "Review the rental change requests", "Open the renter's requests"]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const controls = search(query);
    assert.deepEqual(controls.map(control => control.id), ["customer-requests"], query);
    assert.equal(controls[0].selector, "rental-customer-requests");
    assert.equal(controls[0].rental, true);
    assert.equal(controls[0].focusOnly, true);
  }
}
assert.deepEqual(findInteractiveAccountControls('Request a review').map(control => control.id), ['review-request']);
assert.deepEqual(findSuggestedAccountControls('Customer requests a refund').map(control => control.id), ['refund']);
assert.deepEqual(findSuggestedAccountControls('Review customer requests and refund the rental'), []);
assert.deepEqual(findInteractiveAccountControls('Do not review customer requests'), []);
for (const query of ["pickup stock review", "stock blocking collection", "why is pickup blocked", "check stock before collection", "open pickup stock review panel"]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const controls = search(query);
    assert.deepEqual(controls.map(control => control.id), ["pickup-stock-review"], query);
    assert.equal(controls[0].selector, "rental-pickup-stock-review");
    assert.equal(controls[0].focusOnly, true);
    assert.equal(controls[0].rental, true);
  }
}
assert.deepEqual(findSuggestedAccountControls("check stock before pickup and cancel this rental"), []);
for (const query of [
  "Insurance capacity review",
  "Recheck the insurance limit for this booking",
  "Where can I check the overlapping rentals' equipment value?",
  "Review renter exposure",
]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const controls = search(query);
    assert.deepEqual(controls.map(control => control.id), ["insurance-capacity"], query);
    assert.equal(controls[0].selector, "rental-insurance-capacity-review");
    assert.equal(controls[0].focusOnly, true);
    assert.equal(controls[0].rental, true);
  }
}
for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
  assert.deepEqual(search("Recheck insurance capacity and cancel this rental"), []);
  assert.deepEqual(search("Do not recheck insurance capacity"), []);
  assert.equal(search("Open an insurance claim")[0]?.id, "internal-case");
}
for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
  for (const query of [
    "Retry booking confirmation",
    "Recover failed rental confirmation",
    "Didit passed but the booking still needs confirmation",
    "Retry confirmation for this booking",
  ]) {
    const controls = search(query);
    assert.deepEqual(controls.map(control => control.id), ["booking-confirmation-retry"], query);
    assert.equal(controls[0].selector, "paid-didit-confirmation-retry");
    assert.equal(controls[0].focusOnly, true);
    assert.equal(controls[0].rental, true);
  }
  assert.deepEqual(search("Retry booking confirmation and refund this rental"), []);
  assert.deepEqual(search("Do not retry booking confirmation"), []);
  assert.equal(search("Restart Didit verification")[0]?.id, "verification");
}
assert.equal(isPickupStockReviewRequest("Can I reschedule this rental to 2030-01-15 with current stock, and will verification cover pickup?"), false,
  "Mentioning stock and pickup separately does not intercept an existing date preview");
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
for (const query of [
  "Check available account credit balance",
  "How much credit does this customer have?",
  "Show available credit",
  "Check credit balance",
  "Check credit expiry",
]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    assert.deepEqual(search(query).map(control => control.id), ["credits"], query);
  }
}
for (const [id, queries] of [
  ["credit-history", ["Show account credit history", "Open credit ledger"]],
  ["membership-access", ["Change rental access tier", "Open Encore level override"]],
  ["subscription-billing", ["Open subscription billing", "Open billing portal"]],
  ["retention-history", ["Review document retention history", "Check verification retention history"]],
]) {
  for (const query of queries) for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    assert.deepEqual(search(query).map(control => control.id), [id], query);
    assert.deepEqual(search(`Do not ${query}`), [], query);
  }
}
for (const query of [
  "Check account credit balance and refund the rental",
  "Check credit balance and change pickup time",
  "Do not check account credit balance",
]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    assert.deepEqual(search(query), [], query);
  }
}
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
for (const query of [
  "Send them a link to pay the price difference",
  "Pay the difference",
  "Send a payment link for the £15 difference",
]) {
  assert.deepEqual(findInteractiveAccountControls(query).map(control => control.id), ["price-adjustment"], `${query} should open the rental price-adjustment control`);
  assert.deepEqual(findSuggestedAccountControls(query).map(control => control.id), ["price-adjustment"], `${query} should suggest only the rental price-adjustment control`);
}
assert(!findSuggestedAccountControls("Should I refund the price difference?").some(control => control.id === "price-adjustment"), "A refund question must not be routed into the extra-payment form");
for (const query of ["Cancel the proposed extra payment", "Withdraw the price proposal", "Void the extra payment link"]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const matches = search(query);
    assert.deepEqual(matches.map(control => control.id), ["price-adjustment"], `${query} opens only the rental price panel`);
    assert(matches[0].focusOnly, "Opening the panel does not cancel the proposal");
  }
}
assert.deepEqual(ids("cancel the rental"), ["cancel"], "A rental cancellation stays separate from a price proposal cancellation");
for (const query of ["Close without pickup", "Open the no-handover closure panel", "How do I close this rental without pickup?", "Review no-show closure"]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const [control, ...others] = search(query);
    assert.deepEqual(others, [], query);
    assert.equal(control?.id, "no-handover-closure", query);
    assert.equal(control.selector, "no-handover-assessment");
    assert.equal(control.focusOnly, true);
  }
}
for (const query of ["Do not close without pickup", "Close without pickup and refund the rental", "Close the rental without paperwork"]) {
  assert.deepEqual(findSuggestedAccountControls(query), [], query);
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
  assert.deepEqual(findInteractiveAccountControls(query).map(control => control.id), ["rental-refund-status"], `${query} must open the existing refund, not initiate another`);
}
for (const query of ["where is my refund", "where has the refund gone", "has my refund arrived", "how long will the refund take", "when will refund arrive", "why is refund taking so long"]) {
  assert.deepEqual(findInteractiveAccountControls(query).map(control => control.id), ["rental-refund-status"], `${query} checks an existing refund`);
}
assert.equal(findInteractiveAccountControls("where is the deposit refund")[0]?.id, "deposit-refund-status");
assert.equal(findInteractiveAccountControls("please refund renter")[0]?.id, "refund");
assert.equal(findInteractiveAccountControls("deposit refund not received")[0]?.id, "deposit-refund-status");
assert.deepEqual(findInteractiveAccountControls("not received"), [], "A missing subject must not list arbitrary actions");
assert.deepEqual(findInteractiveAccountControls("don't refund, customer has not received it"), [], "A separately negated action remains blocked");
for (const query of ["no refund", "not refund", "stop the refund", "do not cancel"]) {
  assert.deepEqual(findInteractiveAccountControls(query), [], `Negated action must not be suggested: ${query}`);
  assert.deepEqual(findSuggestedAccountControls(query), [], `Negated fallback must not be suggested: ${query}`);
}
assert.deepEqual(findSuggestedAccountControls("Should I refund the delivery fee because the lens arrived late?"), [], "Ambiguous intents must not choose a control automatically");
for (const query of [
  "refund and change pickup time",
  "mark returned and change return time",
  "change delivery and pickup time",
  "extend rental and request a refund",
  "change pickup time then change return time",
  "refund or cancel the rental",
  "upgrade membership and change pickup time",
  "downgrade their plan then swap the camera",
  "change pickup time and open an insurance case",
  "move return time and request a renter review",
  "change pickup time then restart verification",
  "change pickup time and issue £20 account credit",
  "restrict their account and swap the camera",
  "extend rental and request a review",
  "cancel the price proposal and refund the rental",
  "cancel the rental and void the extra payment link",
]) {
  assert.deepEqual(findAccountControls(query), [], `${query} must not silently route to its first action`);
  assert.deepEqual(findInteractiveAccountControls(query), [], `${query} must not present only its first action in the finder`);
  assert.deepEqual(findSuggestedAccountControls(query), [], `${query} must not suggest only its first action`);
}
assert.deepEqual(ids("change pickup and return dates"), ["dates"], "A single reschedule can cover both dates");
for (const query of ["change the return date", "move the drop-off date", "update the return day"]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    assert.deepEqual(search(query).map(control => control.id), ["dates"], `${query} uses the date editor, not the clock-time editor`);
  }
}
assert.deepEqual(ids("change the return date and refund the rental"), [], "The date route must not hide a second financial action");
assert.equal(findInteractiveAccountControls("change pickup time")[0]?.id, "pickup", "Single-action pickup intent is unchanged");
assert.equal(findInteractiveAccountControls("change return time")[0]?.id, "return-time", "Single-action return intent is unchanged");
for (const [question, id] of [
  ["Move the collection earlier", "pickup"],
  ["Push the pickup back", "pickup"],
  ["Change the drop-off to 6pm", "return-time"],
  ["Set the return to 18:30", "return-time"],
  ["What is their phone number?", "contact"],
  ["Cancel the unpaid delivery quote", "delivery"],
]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const matches = search(question);
    assert.deepEqual(matches.map(control => control.id), [id], question);
    if (id === "delivery") assert.equal(matches[0].focusOnly, true);
  }
}
for (const question of [
  "Do not move the collection earlier",
  "Move pickup earlier and push return later",
  "Change drop-off to 6pm and refund £20",
  "Cancel the rental and void the delivery payment link",
  "Cancel the delivery quote and refund the rental",
]) {
  assert.deepEqual(findInteractiveAccountControls(question), [], question);
  assert.deepEqual(findSuggestedAccountControls(question), [], question);
}
for (const query of [
  "upgrade membership",
  "downgrade their plan",
  "upgrade to Encore II",
  "extend the customer's subscription",
  "upgrade the membership, please",
]) {
  for (const search of [findAccountControls, findInteractiveAccountControls, findSuggestedAccountControls]) {
    assert.deepEqual(search(query).map(control => control.id), ["membership"], query);
  }
}
assert.deepEqual(ids("upgrade the camera"), ["swap"], "Explicit equipment upgrades still open the equipment-change control");
assert(ids("the rental is late").includes("late-offer"));
assert(ids("where is the delivery quote for this renter").includes("delivery"));
for (const query of ["delivery address", "pickup location", "courier postcode", "handover schedule"]) {
  assert(ids(query).includes("handover-plan"), `${query} finds the selected rental's handover details`);
}
for (const query of ["copy the delivery address", "show me their return address", "find the courier postcode", "view pickup meeting point"]) {
  for (const search of [findAccountControls, findInteractiveAccountControls, findSuggestedAccountControls]) {
    assert.deepEqual(search(query).map(control => control.id), ["handover-plan"], query);
  }
}
assert.deepEqual(findSuggestedAccountControls("copy the delivery address and refund the rental"), []);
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
for (const query of ["check deposit refund", "deposit refund status", "has the deposit been refunded", "check Stripe approval for their deposit refund", "refund deposit"]) {
  assert.deepEqual(findInteractiveAccountControls(query).map(control => control.id), ["deposit-refund-status"], query);
  assert.deepEqual(findSuggestedAccountControls(query).map(control => control.id), ["deposit-refund-status"], query);
}
for (const query of ["check if refund went through", "status of their rental refund", "check Stripe approval for the rental refund"]) {
  assert.deepEqual(findInteractiveAccountControls(query).map(control => control.id), ["rental-refund-status"], query);
  assert.deepEqual(findSuggestedAccountControls(query).map(control => control.id), ["rental-refund-status"], query);
}
assert.equal(accountControls.find(control => control.id === "deposit-refund-status").focusOnly, true);
assert.equal(accountControls.find(control => control.id === "rental-refund-status").focusOnly, true);
assert.deepEqual(findSuggestedAccountControls("Check the deposit refund and change pickup time"), []);
for (const query of ["switch lenses", "swap the camera", "change the lens", "replace a lens"]) {
  assert.equal(findInteractiveAccountControls(query)[0]?.id, "swap", `${query} should open the equipment-change control`);
}
assert.deepEqual(findInteractiveAccountControls("camera"), [], "An item name alone must not choose an action");
assert.deepEqual(findInteractiveAccountControls("do not switch lenses"), [], "Negated equipment changes must not suggest an action");
assert.equal(accountControls.find(control => control.id === "swap").focusOnly, true, "Searching opens the equipment control without submitting a change");
assert(ids("reimburse").includes("refund"));
assert.deepEqual(ids("extend"), ["extension"], "A clear extension intent opens one focused control, not the broad rental overview");
assert.deepEqual(ids("change delivery quote"), ["delivery"], "A delivery quote change must open its quote panel");
assert.deepEqual(ids("manage rental"), ["manage-rental"], "An exact broad-action label must not match unrelated controls");
assert(ids("blacklist").includes("restriction"));
assert(ids("subscrption").includes("membership"));
assert(ids("mark picked up").includes("record-pickup"));
assert(ids("mark the equipment as picked up").includes("record-pickup"), "Natural equipment pickup wording must find the pickup control");
assert(ids("mark returned").includes("record-return"));
for (const [query, control] of [
  ["copy pickup instructions", "handover-plan"],
  ["where should they collect", "handover-plan"],
  ["review failed verification", "verification"],
  ["approve identity check", "verification"],
  ["issue goodwill credit", "credits"],
  ["extend the pickup time", "pickup"],
  ["update their phone number", "contact"],
]) {
  assert.deepEqual(findInteractiveAccountControls(query).map(result => result.id), [control], query);
  assert.deepEqual(findSuggestedAccountControls(query).map(result => result.id), [control], query);
}
assert.deepEqual(findSuggestedAccountControls("issue goodwill credit and approve identity check"), []);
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
for (const query of ["finish return statement", "resume the rental return statement", "continue this return form"]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    assert.deepEqual(search(query).map(control => [control.id, control.selector]), [["record-return", "rental-action-return"]], query);
  }
}
assert.deepEqual(findSuggestedAccountControls("finish the return statement and refund the rental"), []);
assert.deepEqual(findInteractiveAccountControls("do not finish the return statement"), []);
for (const [id, selector] of [["review-request", "admin-review-request"], ["internal-case", "admin-rental-case"]]) {
  const control = accountControls.find(item => item.id === id);
  assert.equal(control.selector, selector);
  assert.equal(control.focusOnly, true, 'search opens the control without sending or submitting');
}
assert.deepEqual(ids("courier quote"), ["delivery"], "A courier quote must not be duplicated by the broad rental overview");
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
const rentalToolsSource = fs.readFileSync(path.resolve(__dirname, "../src/components/admin/RentalOrderTools.tsx"), "utf8");
assert.match(rentalToolsSource, /<details[^>]*data-testid="no-handover-assessment"/, "The closure target is the disclosure, with confirmation as a separate button");
assert.match(rentalToolsSource, /verificationConfirmationIssue === "renter_exposure_review" && <div[^>]*data-testid="rental-insurance-capacity-review"[^>]*tabIndex=\{-1\}/,
  "Insurance capacity search focuses the separate review container only while this selected rental has that issue");
assert.match(rentalToolsSource, /verificationConfirmationIssue === "provider_confirmation_failed"[^\n]*<div[^>]*data-testid="paid-didit-confirmation-retry"[^>]*tabIndex=\{-1\}/,
  "Confirmation recovery search focuses the separate review container only while this selected rental has that issue");

const adminSource = fs.readFileSync(path.resolve(__dirname, "../src/app/admin/page.tsx"), "utf8");
const renterSource = fs.readFileSync(path.resolve(__dirname, "../src/components/RenterChat.tsx"), "utf8");
assert.match(adminSource, /if \(!token \|\| authed === false\)/);
assert.match(adminSource, /if \(authed !== true\)/);
assert.match(adminSource, /<AccountAdmin token=\{token\}/);
assert.doesNotMatch(renterSource, /AccountAdmin|admin-control-search/);
assert.match(accountSource, /button instanceof HTMLButtonElement && button\.disabled/);
assert.match(accountSource, /if \(controlIntent\.focusOnly\)\s*\{[\s\S]*?HTMLDetailsElement[\s\S]*?querySelector<HTMLElement>\("summary"\)[\s\S]*?focusOpenedRentalControl\(focusTarget, root\);\s*\}[\s\S]*?else if \(controlIntent\.refundDraft\)[\s\S]*?else if \(button\.getAttribute\("aria-expanded"\) !== "true"\) button\.click\(\)/, "details receive keyboard focus on their summary and already open controls are not closed");
assert.match(fs.readFileSync(path.resolve(__dirname, "../src/components/admin/accountControlSearch.ts"), "utf8"), /function focusOpenedRentalControl[\s\S]*focusTarget\.focus\(\)/, "opening a parent disclosure restores focus to the searched summary");
assert.match(accountSource, /group = group\.parentElement\?\.closest\("details"\)/, "all nested disclosure ancestors open before focusing the control");
assert.match(accountSource, /selected\.id !== controlIntent\.accountId/);
assert.match(accountSource, /managedRental\?\.id !== controlIntent\.bookingId/);
console.log("Admin control search: synonym, typo, scope and guarded-action checks passed.");

for (const [id, queries] of [
  ["contact", ["Where is the customer phone number?", "Where's the renter email?"]],
  ["checkout-payment-status", ["Check whether the renter has paid", "See if the customer paid for this booking"]],
]) for (const query of queries) for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
  const controls = search(query);
  assert.deepEqual(controls.map(control => control.id), [id], query);
  assert.equal(controls[0].focusOnly === true || id === "contact", true, query);
}
assert.deepEqual(findInteractiveAccountControls("Check whether the renter has paid and refund the rental"), []);

for (const query of ["Check cancellation settlement", "Review cancellation refund choice", "Open cancellation choice email", "Check refund or credit choice"]) {
  for (const search of [findInteractiveAccountControls, findSuggestedAccountControls]) {
    const controls = search(query);
    assert.deepEqual(controls.map(control => control.id), ["cancellation-settlement"], query);
    assert.equal(controls[0].selector, "operator-cancellation-settlement");
    assert.equal(controls[0].focusOnly, true);
    assert.equal(controls[0].rental, true);
  }
}
assert.deepEqual(findInteractiveAccountControls("Do not check cancellation settlement"), []);
assert.deepEqual(findInteractiveAccountControls("Check cancellation settlement and refund the rental"), []);
const settlementSource = fs.readFileSync(path.resolve(__dirname, "../src/components/admin/OperatorCancellationStatus.tsx"), "utf8");
assert.match(settlementSource, /data-testid="operator-cancellation-settlement" tabIndex=\{-1\}/);
