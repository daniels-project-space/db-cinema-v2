const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { load } = require("./lib/rentalTestHarness.cjs");
const { buildGafferMembershipContext, buildGafferRenterBookingFacts, focusGafferRenterBookings, gafferHandoverDisclosureReady, gafferNeedsRenterBookingContext, selectGafferCancellationBooking, selectGafferRenterBooking } = load("shared/gafferBookingContext.ts");
const { gafferBookingLineItemHasOrderedDates, gafferBookingLineItemsHaveOrderedDates } = load("shared/gafferBookingContext.ts");
const { gafferCancellationFacts } = load("convex/lib/gafferCancellationFacts.ts");
const { addRequestedHandoverDetails, bookingRecovery, cancellationEligibilityRecovery, combineBookingRecoveryAnswers, gafferBookingStatus, paymentRecovery } = load("convex/lib/gafferBookingGuidance.ts");
const { accountIdentityVerified } = load("shared/verificationProgress.ts");

for (const question of ["Has my payment gone through?", "When does my verification expire?", "Where is my invoice?"]) {
  const thread = [{ role: "user", content: "Which camera do you recommend?" }, { role: "assistant", content: "I recommend a Canon R5 instead." }, { role: "user", content: question }];
  const owned = [{ _id: "booking-one", status: "confirmed" }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `Explicit personal question needs current account context: ${question}`);
  assert.equal(selectGafferRenterBooking(owned, thread), owned[0], `Single owned rental may be selected after a subject change: ${question}`);
  assert.equal(selectGafferRenterBooking([...owned, { _id: "booking-two", status: "confirmed" }], thread), null, `Multiple rentals require clarification: ${question}`);
}
for (const question of ["Has the payment gone through?", "When does verification expire?", "Where is her invoice?"]) {
  const thread = [{ role: "user", content: "Which camera do you recommend?" }, { role: "assistant", content: "I recommend a Canon R5 instead." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), false, `An ambiguous or third-party question must not load a rental: ${question}`);
}

for (const invalidTimestamp of [Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER, 253402300800000, -62167219200001]) {
  const line = { title: "Camera", qty: 1, start: invalidTimestamp, end: invalidTimestamp };
  assert.equal(gafferBookingLineItemHasOrderedDates(line), false, "unrepresentable dates cannot be considered a usable rental line");
  assert.equal(gafferBookingLineItemsHaveOrderedDates([line]), false, "invalid dates cannot make a booking complete for chat, email, or extension actions");
  const facts = buildGafferRenterBookingFacts([{lineItems:[line]}])[0];
  assert.doesNotMatch(facts, /\+\d{5}|-\d{5}/, "extended ISO years must not be displayed as rental dates");
}
assert.equal(gafferBookingLineItemsHaveOrderedDates([{ title: "Camera", qty: 1, start: Date.UTC(2026, 10, 1), end: Date.UTC(2026, 10, 2) }]), true);

for (const question of ["Why is my proof of address still pending?", "Has our selfie been rejected?", "Why is my identity document waiting?", "Was my liveness check declined?"]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), true, question);
}
for (const question of ["Why was her proof of address rejected?", "Why do identity documents fail verification?"]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, question);
}

const combinedRecovery = combineBookingRecoveryAnswers('Payment not confirmed; do not pay again.', 'ID is under review.', 'Rental is not confirmed.');
assert.match(combinedRecovery, /Payment not confirmed/);
assert.match(combinedRecovery, /ID is under review/);
assert.match(combinedRecovery, /Rental is not confirmed/);
assert.equal(combineBookingRecoveryAnswers(null, 'Same answer', 'Same answer'), 'Same answer');
assert.equal(combineBookingRecoveryAnswers(null, undefined), null);
const gafferHandler = fs.readFileSync(path.resolve(__dirname, '../convex/gaffer.ts'), 'utf8');
const publicGafferHandler = fs.readFileSync(path.resolve(__dirname, '../src/lib/gaffer.ts'), 'utf8');
assert.match(publicGafferHandler, /DELIVERY SCOPE: DB Cinema transports rental equipment; staff do not set it up[\s\S]{0,180}setup is not included/,
  'public Gaffer must never promise on-site setup with delivery');
assert.match(gafferHandler, /7A\. DELIVERY SCOPE: DB Cinema transports rental equipment; staff do not set it up[\s\S]{0,180}setup is not included/,
  'rental-chat Gaffer must never promise on-site setup with delivery');
assert.match(publicGafferHandler, /A reused verification must remain valid at the new rental's pickup/,
  'public chat and email guidance must not promise that an approval expiring before pickup covers a new rental');
assert.doesNotMatch(publicGafferHandler, /The 90-day reuse window applies to future bookings, not an already-approved rental/,
  'public guidance must not suggest that approving a future booking overrides expiry before pickup');
const recoveryInputs = gafferHandler.slice(
  gafferHandler.indexOf("const bookingAnswers = combineBookingRecoveryAnswers("),
  gafferHandler.indexOf("const offerVerification ="),
);
assert.match(recoveryInputs, /latestRenter \? \(bookingId \? paymentFollowUpRecovery\(cx\.messages, cx\.booking\) : null\)\s*\?\? paymentRecovery\(latestRenter\.text, bookingId \? cx\.booking : null\)/);
assert.match(recoveryInputs, /rentalPaymentStatusRecovery\(latestRenter\.text, requestEvidence \? cx\.booking : null, !!bookingId\)/);
assert.match(recoveryInputs, /verificationAnswer,\s*statusRecovery,/);

const compoundPaymentQuestion = "My payment failed but I was charged, and when do I return the camera?";
const paymentAnswer = paymentRecovery(compoundPaymentQuestion, { stage: "pending_payment" });
assert.ok(paymentAnswer);
for (const question of ["My team paid twice", "My manager says I was charged twice", "I paid twice and don't need a human"]) {
  assert.match(paymentRecovery(question, { stage: "pending_payment" }), /don't pay again/, `Incidental people and declined handoffs must not suppress payment guidance: ${question}`);
}
for (const question of ["My team needs the status of my rental", "My manager asked whether my booking is confirmed", "Is my booking confirmed? I don't need a human"]) {
  assert.match(bookingRecovery(question, { stage: "pending_payment" }), /not yet confirmed payment/, `Incidental people and declined handoffs must not suppress booking guidance: ${question}`);
}
for (const suffix of ["Please connect me to a human", "Please call me", "I need a refund", "I have an emergency"]) {
  assert.equal(paymentRecovery(`I paid twice. ${suffix}`, { stage: "pending_payment" }), null, `Sensitive matters cannot be hidden by routine payment guidance: ${suffix}`);
  assert.equal(bookingRecovery(`Is my booking confirmed? ${suffix}`, { stage: "pending_payment" }), null, `Sensitive matters cannot be hidden by routine booking guidance: ${suffix}`);
}
const compoundAnswer = addRequestedHandoverDetails(paymentAnswer, compoundPaymentQuestion, { lineItemsComplete: true, items: [{ title: "Camera", end: "2026-11-04", returnTime: "17:00" }] });
assert.match(compoundAnswer, /don't pay again/);
assert.match(compoundAnswer, /Camera: 2026-11-04 at 17:00 London time/);
assert.match(compoundAnswer, /not confirmation that the rental can proceed/);
assert.equal(addRequestedHandoverDetails(paymentAnswer, "My payment failed but I was charged", { items: [{ title: "Camera", end: "2026-11-04" }] }), paymentAnswer);
const deliveryBooking = { stage: 'confirmed', fulfilment: 'delivery', lineItemsComplete: true, items: [{ title: 'Camera', start: '2026-11-03', pickupTime: '10:00' }] };
for (const question of ['Is my booking confirmed and when will my delivery arrive?', 'Is my booking confirmed? When will my delivery arrive?']) {
  const answer = addRequestedHandoverDetails('Your booking is confirmed.', question, deliveryBooking);
  assert.match(answer, /Camera: 2026-11-03 at 10:00 London time/);
  assert.match(answer, /not a confirmed courier arrival window/);
}
for (const question of ['Is my booking confirmed and when would my delivery arrive?', 'Is my booking confirmed and when will my delivery arrive if I cancel?', 'Is my booking confirmed and when will my delivery arrive? I need a human.']) {
  assert.doesNotMatch(addRequestedHandoverDetails('Checking your booking.', question, deliveryBooking), /recorded rental start details/i);
}
assert.match(addRequestedHandoverDetails(paymentAnswer, compoundPaymentQuestion, null), /can't confirm the scheduled return/);

const refFirst = { _id: "j1234567abcdefgh", lineItems: [{ title: "Sony FX3", start: "2026-11-01", end: "2026-11-02" }] };
const insuranceOther = { _id: "j1234567insuranc", lineItems: [{ title: "Sony FX6", start: "2026-11-03", end: "2026-11-04" }] };
for(const question of ['What is the deadline for returning my camera?',"What's the deadline for returning our kit?"]){assert.equal(gafferNeedsRenterBookingContext([{role:'user',content:question}]),true,`A personal deadline question needs account-scoped rental facts: ${question}`);assert.equal(selectGafferRenterBooking([refFirst],[{role:'user',content:question}]),refFirst);assert.match(addRequestedHandoverDetails('Checking your rental.',question,{lineItemsComplete:true,items:[{title:'Camera',end:'2026-11-04',returnTime:'17:00'}]}),/Camera: 2026-11-04 at 17:00 London time/);}
assert.equal(gafferNeedsRenterBookingContext([{role:'user',content:'What is the deadline for returning a camera?'}]),false,'A general policy question does not select a private booking');
const insuranceHistory = [{ role: 'user', content: 'Can you check my Sony FX3 rental?' }, { role: 'assistant', content: 'I found your Sony FX3 rental.' }, { role: 'user', content: 'What does the insurance cover?' }];
for (const question of ['When is my pickup?', 'When do I need to return my gear?']) {
  const changedTopic = [insuranceHistory[0], { role: 'assistant', content: 'I recommend another camera. What date would you like the delivery?' }, { role: 'user', content: question }];
  assert.equal(gafferNeedsRenterBookingContext(changedTopic), true, `A new explicit personal handover question needs account facts: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst], changedTopic), refFirst, 'A unique owned rental can answer the question');
  assert.equal(selectGafferRenterBooking([refFirst, insuranceOther], changedTopic), null, 'Do not reuse an old rental after a subject change when the account has several');
}
assert.equal(selectGafferRenterBooking([refFirst, insuranceOther], insuranceHistory)?._id, refFirst._id, 'Insurance follow-ups retain the uniquely selected rental instead of losing context');
assert.equal(selectGafferRenterBooking([refFirst, insuranceOther], [insuranceHistory[2]]), null, 'A general insurance question does not pick a renter booking');
assert.equal(selectGafferRenterBooking([refFirst, insuranceOther], [insuranceHistory[0], { role: 'assistant', content: 'Would you like to rent a different camera?' }, insuranceHistory[2]]), null, 'A changed subject cannot inherit an earlier rental for insurance');
for (const question of ['Can I switch the lens?', 'Can I change the lens?']) {
  const changeHistory = [insuranceHistory[0], insuranceHistory[1], { role: 'user', content: question }];
  assert.equal(selectGafferRenterBooking([refFirst, insuranceOther], changeHistory)?._id, refFirst._id, `Equipment-change follow-up keeps the selected rental: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, insuranceOther], [changeHistory[2]]), null, `An isolated request does not select one of several rentals: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, insuranceOther], [changeHistory[0], { role: 'assistant', content: 'Would you like to rent a different camera?' }, changeHistory[2]]), null, `A subject change does not retain the previous rental: ${question}`);
}
assert.equal(gafferNeedsRenterBookingContext([insuranceHistory[0], insuranceHistory[1], { role: 'user', content: 'Can I change the camera settings?' }]), false, 'Camera operation is not an equipment-change request');
for (const question of ['Where do we meet?', 'Where do I go?', 'Who do I call?']) {
  const followUp = [insuranceHistory[0], insuranceHistory[1], { role: 'user', content: question }];
  assert.equal(selectGafferRenterBooking([refFirst, insuranceOther], followUp)?._id, refFirst._id, `Handover follow-up retains its selected rental: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, insuranceOther], [followUp[2]]), null, `An isolated question cannot choose a rental: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, insuranceOther], [followUp[0], { role: 'assistant', content: 'Would you like to rent a different camera?' }, followUp[2]]), null, `A subject switch prevents stale handover context: ${question}`);
}
const taggedCamera = { _id: "j1234567tagged01", lineItems: [{ title: "Sony FX3 camera | tags: Canon R5 lens", qty: 1, start: Date.UTC(2026, 10, 1), end: Date.UTC(2026, 10, 2) }] };
const actualCanon = { _id: "j1234567actual02", lineItems: [{ title: "Canon R5 camera", qty: 1, start: Date.UTC(2026, 10, 3), end: Date.UTC(2026, 10, 4) }] };
const partiallyRecordedRental = { _id: "j1234567partial3", lineItemsComplete: false, lineItems: [{ title: "Sony FX3 camera", qty: 1, start: "2026-11-01", end: "2026-11-02" }] };
for (const question of ["When is my Canon R5 rental due back?", "What is my rental status on 3 November?"]) {
  const thread = [{ role: "user", content: question }];
  assert.equal(selectGafferRenterBooking([actualCanon, partiallyRecordedRental], thread), null, `Incomplete lines cannot exclude a second rental: ${question}`);
  assert.equal(selectGafferCancellationBooking([actualCanon, partiallyRecordedRental], question), null, `Cancellation selection cannot exclude an incomplete rental: ${question}`);
}
assert.equal(selectGafferRenterBooking([actualCanon, partiallyRecordedRental], [{ role: "user", content: "What is the status of my rental DBC-ACTUAL02?" }]), actualCanon, "A unique booking reference still identifies the right rental");
for (const answer of ["the camera", "Canon"]) {
  const thread = [{ role: "user", content: "When is my rental due back?" }, { role: "assistant", content: "Which rental do you mean?" }, { role: "user", content: answer }];
  assert.equal(selectGafferRenterBooking([actualCanon, partiallyRecordedRental], thread), null, `An incomplete rental cannot be excluded by a category or brand clarification: ${answer}`);
}
assert.doesNotMatch(buildGafferRenterBookingFacts([taggedCamera])[0], /tags:|Canon R5/, "internal discovery tags are not booking facts for chat or email");
assert.equal(selectGafferRenterBooking([taggedCamera, actualCanon], [{ role: "user", content: "When is my Canon R5 rental due back?" }]), actualCanon, "internal search tags must not make an unrelated rental match the customer's item");
const longKitFacts = buildGafferRenterBookingFacts([{ lineItems: Array.from({ length: 52 }, (_, index) => ({ title: `Kit item ${index + 1}`, qty: 1 })) }])[0];
assert.match(longKitFacts, /Only 50 of 52 recorded item lines could be included/,
  "a long rental's truncated kit must never be presented as a complete booking");
assert.match(longKitFacts, /Kit item 9/, "Gaffer receives items beyond the former eight-line limit");
const malformedKitFacts = buildGafferRenterBookingFacts([{ lineItems: [{ title: "Camera", qty: 1 }, null, { qty: 1 }] }])[0];
for (const invalidAmount of [0.001, 1.999, Number.MAX_SAFE_INTEGER, Infinity, -1, "10"]) {
  const facts = buildGafferRenterBookingFacts([{ total: 10, depositAmount: 0, subtotal: invalidAmount, discount: invalidAmount, creditApplied: invalidAmount, membershipCreditApplied: invalidAmount, fulfilment: "delivery", deliveryFee: invalidAmount, lineItems: [{ title: "Camera", qty: 1, lineTotal: invalidAmount }] }])[0];
  assert.match(facts, /recorded delivery fee not recorded/, `Invalid delivery fee ${invalidAmount} must not be rounded into a quote`);
  assert.doesNotMatch(facts, /listed rental line amount|listed subtotal|discounts £|checkout credit applied/, `Invalid amount ${invalidAmount} must not be presented as a recorded price`);
}
const exactPricingFacts = buildGafferRenterBookingFacts([{ total: 10, depositAmount: 0, subtotal: 7.03, fulfilment: "delivery", deliveryFee: 2.97, lineItems: [{ title: "Camera", qty: 1, lineTotal: 7.03 }] }])[0];
assert.match(exactPricingFacts, /recorded delivery fee £2\.97/);
assert.match(exactPricingFacts, /listed rental line amount £7\.03/);
assert.match(exactPricingFacts, /listed subtotal £7\.03/);
for (const qty of [undefined, null, 0, -1, 1.5, "2", 101, Number.MAX_SAFE_INTEGER]) {
  const facts = buildGafferRenterBookingFacts([{ lineItems: [{ title: "Sony FX3", qty }] }])[0];
  assert.match(facts, /Sony FX3 \(quantity not recorded; do not guess\)/, `Invalid quantity ${qty} is never invented`);
  assert.doesNotMatch(facts, /1 × Sony FX3/);
}
assert.match(buildGafferRenterBookingFacts([{lineItems:[{title:"Sony FX3",qty:2}]}])[0], /2 × Sony FX3/);
assert.match(buildGafferRenterBookingFacts([{lineItems:[{title:"Sony FX3",qty:100}]}])[0], /100 × Sony FX3/);
const itemTimes = buildGafferRenterBookingFacts([{lineItems:[{title:'Camera',qty:1,pickupTime:'10:30',returnTime:'17:00'},{title:'Lens',qty:1,pickupTime:'13:00',returnTime:'18:30'}]}])[0];
const dateIntegrity = buildGafferRenterBookingFacts([{lineItems:[{title:'Camera',qty:1,end:'2026-11-08'},{title:'Lens',qty:1,start:'2026-11-09'},{title:'Light',qty:1,start:'2026-11-12',end:'2026-11-10'}]}])[0];
assert.match(dateIntegrity,/Camera.*pickup date not recorded; return date 2026-11-08/, 'a known return date must not disappear when the pickup date is missing');
assert.match(dateIntegrity,/Lens.*pickup date 2026-11-09; return date not recorded/, 'a missing return date is not presented as a one-day rental');
assert.match(dateIntegrity,/Light.*rental dates inconsistent; do not guess/, 'reversed dates are clearly marked unreliable');
assert.doesNotMatch(dateIntegrity,/2026-11-12 to 2026-11-10/, 'reversed dates must not be represented as a valid rental period');
assert.match(itemTimes,/pickup 10:30; due back 17:00.*pickup 13:00; due back 18:30/,'Owner-scoped rental facts include each item’s selected times');
assert.match(itemTimes,/selected times, not confirmation/,'Selected times alone never imply booking confirmation');
assert.match(malformedKitFacts, /Only 1 of 3 recorded item lines could be included/,
  "unreadable rental lines must not disappear silently from Gaffer's context");
const refSecond = { _id: "j1234567qrstuvwx", lineItems: [{ title: "Sony FX3", start: "2026-11-10", end: "2026-11-11" }] };
const paymentAfterRecommendation = [
  { role: "user", content: "What is the status of my hire DBC-QRSTUVWX?" },
  { role: "assistant", content: "Your hire is confirmed. I recommend a Canon R5 instead." },
  { role: "user", content: "Has my payment gone through?" },
];
assert.equal(selectGafferRenterBooking([refFirst, refSecond], paymentAfterRecommendation), null, "An explicit personal payment question cannot inherit a stale rental after a recommendation");
assert.equal(selectGafferRenterBooking([refFirst, refSecond], [...paymentAfterRecommendation.slice(0, -1), { role: "user", content: "Has my payment for DBC-QRSTUVWX gone through?" }]), refSecond, "An explicit owned reference still selects the correct rental after a topic change");
assert.equal(selectGafferRenterBooking([refFirst], [...paymentAfterRecommendation.slice(0, -1), { role: "user", content: "Has my payment for DBC-QRSTUVWX gone through?" }]), null, "A reference belonging to another account never selects the only owned rental");
for (const question of ["What is my late fee?", "Has our overdue charge been paid?", "Was I charged for a late return?"]) {
  const thread = [{ role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `personal late-charge questions need account-scoped rental context: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst], thread), refFirst, "a uniquely owned rental can supply facts");
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), null, "multiple rentals must not be guessed");
}
for (const question of ["What are late fees?", "Was she charged for a late return?"]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, "general or third-party questions must not select personal rentals");
}
for (const question of ["When is my equipment due?", "What time are our items due back?", "What date is my rented camera due?", "When do I need to bring my equipment back?", "What time should we bring our kit back?", "By when must I bring my rented camera back?"]) {
  const thread = [{ role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, question);
  assert.equal(selectGafferRenterBooking([refFirst], thread), refFirst, question);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), null, `Do not guess between rentals: ${question}`);
  assert.match(addRequestedHandoverDetails("Checking your rental.", question, { lineItemsComplete: true, items: [{ title: "Camera", end: "2026-11-04", returnTime: "17:00" }] }), /Camera: 2026-11-04 at 17:00 London time/);
}
for (const question of ["When is her equipment due?", "When are rental items normally due?", "What is your equipment return policy?", "When should she bring her equipment back?", "When do I need to bring the kit back?"]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, question);
}
for (const question of ["How many items are there?", "And how many items are included?", "How many pieces of equipment are there?"]) {
  const thread = [{ role: "user", content: "What is the status of my hire DBC-QRSTUVWX?" }, { role: "assistant", content: "Your hire is confirmed." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `Item-count follow-up needs rental facts: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `Item-count follow-up retains the chosen rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([thread[2]]), false, `An isolated count must not select a rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([thread[0], { role: "assistant", content: "Your rental is confirmed. I recommend a Canon R5 instead." }, thread[2]]), false, `A recommendation must not reuse rental facts: ${question}`);
}
for (const question of ["Show me my rentals", "Can I see my bookings?", "How many bookings have I made?", "Can you show my booking history?"]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), true, `personal rental history needs account context: ${question}`);
}
for (const question of ["How many rentals can a person make?", "Show me the hire options", "Can I see my hire choices?"]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `general catalogue questions must not load personal history: ${question}`);
}
for (const question of ["Has my ID been approved?", "Have I passed verification?", "Is my identity verified?"]) {
  const thread = [{ role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `personal verification questions need actual rental facts: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst], thread), refFirst, `a unique owned rental can provide verification facts: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), null, `multiple rentals must not be guessed: ${question}`);
}
for (const question of ["How does ID verification work?", "Can somebody else pass verification?", "Is an ID needed to rent?"]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `general verification questions must not select a private rental: ${question}`);
}
for (const answer of ["Tomorrow please.", "Next Monday", "Friday", "Friday please", "2026-11-14", "14 November"]) {
  const thread = [{ role: "user", content: "Can you deliver my rental DBC-QRSTUVWX instead?" }, { role: "assistant", content: "What date would you like the delivery?" }, { role: "user", content: answer }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `A delivery date answer retains booking context: ${answer}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `A requested delivery date is not mistaken for the rental's original dates: ${answer}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread.slice(1)), null, `A delivery date alone cannot select a rental: ${answer}`);
}
assert.equal(selectGafferRenterBooking([refFirst, refSecond], [{ role: "user", content: "Can you deliver my rental DBC-QRSTUVWX instead?" }, { role: "assistant", content: "When would you like it delivered?" }, { role: "user", content: "Tomorrow" }]), refSecond, "natural delivered wording preserves the selected booking");
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What is my rental status for DBC-QRSTUVWX?" }, { role: "assistant", content: "I recommend another camera. What date would you like the delivery?" }, { role: "user", content: "Tomorrow" }]), false, "a new recommendation cannot borrow a previous rental");
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What is my rental status for DBC-QRSTUVWX?" }, { role: "assistant", content: "I recommend another camera. What date would you like the delivery?" }, { role: "user", content: "Friday" }]), false, "a weekday response to a new recommendation must not borrow a previous rental");
assert.equal(selectGafferRenterBooking([refFirst, refSecond], [{ role: "user", content: "Can you deliver my rental instead?" }, { role: "assistant", content: "What date would you like the delivery?" }, { role: "user", content: "Friday" }]), null, "a weekday cannot resolve an ambiguous rental selection");
const pickupChange = [
  { role: "user", content: "Can you move my Sony FX3 pickup time for DBC-ABCDEFGH?" },
  { role: "assistant", content: "What time would you like to collect your Sony FX3 rental?" },
];
for (const answer of ["10:30 please", "At 10:30 please", "Tomorrow please", "Tomorrow at 10:30 please", "10 am on Friday"]) {
  const fragment = { role:"user", content:answer };
  assert.equal(gafferNeedsRenterBookingContext([...pickupChange, fragment]), true, `A pickup clarification keeps the current rental: ${answer}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], [...pickupChange, fragment]), refFirst);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], [fragment]), null, "The same fragment cannot choose a rental out of context");
}
assert.equal(selectGafferRenterBooking([refFirst, refSecond], [
  { role:"user", content:"Can you move my Sony FX3 pickup time?" }, ...pickupChange.slice(1), { role:"user", content:"10:30 please" },
]), null, "Even a matching model cannot choose between two rentals for the same camera");
for (const unrelated of [
  "What time would you like for pickup or return?",
  "What time would you like to collect your Sony FX6 rental?",
  "What time would you like to collect your Canon R5 rental?",
  "What time would you like to collect your rental? I recommend the Canon R5.",
  "What time would you like to decide on a new rental?",
]) {
  const thread=[pickupChange[0],{role:"assistant",content:unrelated},{role:"user",content:"10:30 please"}];
  assert.equal(selectGafferRenterBooking([refFirst, refSecond, insuranceOther],thread),null,`No private rental follows a different or compound subject: ${unrelated}`);
}
for (const question of ["Do I have an upcoming booking?", "Have I got a rental?", "Have we made any bookings?", "Did I make a reservation?"]) {
  const thread = [{ role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `A question about the renter's own bookings needs recorded facts: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst], thread), refFirst, `A unique owned rental can be checked: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), null, `Multiple owned rentals are never silently collapsed: ${question}`);
}
for (const question of ["Do you have any rentals?", "Can I make a booking?", "Does he have a rental?", "How do I make a booking?"]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `A general or third-party question must not select a private rental: ${question}`);
}
for (const question of ["How much did I pay for delivery?", "How much have we paid for collection?", "What was my delivery fee?", "How much is our shipping charge?", "What did my delivery cost?"]) {
  const thread = [{ role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `A personal delivery charge question needs recorded booking facts: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst], thread), refFirst, `A unique owned rental can provide the recorded delivery fee: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), null, `Ambiguous rentals require clarification: ${question}`);
}
for (const question of ["How much does delivery cost?", "What is your delivery fee?", "How much will I pay for delivery?", "What did his delivery cost?"]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `A general, future or third-party delivery question must not choose a rental: ${question}`);
}
for (const question of ["Can I add a day?", "Could we add another day?", "Please add two days.", "How many days have I booked?"]) {
  const thread = [{ role: "user", content: "What is the status of my rental DBC-QRSTUVWX?" }, { role: "assistant", content: "Your rental is confirmed." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `A duration follow-up keeps rental context: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `A duration follow-up keeps the selected rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `A standalone duration question does not select a rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What is the status of my rental DBC-QRSTUVWX?" }, { role: "assistant", content: "Your rental is confirmed. I recommend a Canon R5 instead." }, { role: "user", content: question }]), false, `A changed topic must not reuse rental facts: ${question}`);
}
for (const closing of ["Let me know if you need anything else.", "Please let me know if you need any further help."]) {
  const thread = [{ role: "user", content: "What is the status of my rental DBC-QRSTUVWX?" }, { role: "assistant", content: `Your rental is confirmed. ${closing}` }, { role: "user", content: "And the return time?" }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a generic support closing must not end the rental topic: ${closing}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `a support closing retains the selected rental: ${closing}`);
}
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What is the status of my rental DBC-QRSTUVWX?" }, { role: "assistant", content: "Your rental is confirmed. Let me know if you want to rent an FX6." }, { role: "user", content: "And the return time?" }]), false, "a closing that changes to another item cannot reuse rental facts");
for (const price of ["£25.50", "£120.00"]) {
  const thread = [{ role: "user", content: "What is the price of my rental DBC-QRSTUVWX?" }, { role: "assistant", content: `Your rental costs ${price}.` }, { role: "user", content: "And the return time?" }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a decimal price must not end the rental topic: ${price}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `a decimal price retains the selected rental: ${price}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What is the price of my rental DBC-QRSTUVWX?" }, { role: "assistant", content: `Your rental costs ${price}. I recommend a Canon R5 instead.` }, { role: "user", content: "And the return time?" }]), false, `a real topic change still clears rental context: ${price}`);
}
for (const question of ["When do I get my money back?"]) {
  const thread = [{ role: "user", content: "What is the status of my rental DBC-QRSTUVWX?" }, { role: "assistant", content: "Your rental is confirmed." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a money-back follow-up needs its prior rental: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `a money-back follow-up keeps the selected rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `an isolated question must not choose a rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What is the status of my rental DBC-QRSTUVWX?" }, { role: "assistant", content: "Your rental is confirmed. I recommend a Canon R5 instead." }, { role: "user", content: question }]), false, `a changed subject must not reuse rental facts: ${question}`);
}
for (const question of ["What did I order?", "What have I booked?", "Which items have I rented?"]) {
  const thread = [{ role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `A question about the renter's booked items needs booking facts: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst], thread), refFirst, `A unique booking supplies the answer: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), null, `Multiple bookings still require clarification: ${question}`);
}
for (const question of ["Can I extend my hire?", "What is the status of my hire?", "Can I cancel our current hire?"]) {
  const thread = [{ role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `UK hire wording should use owned booking facts: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst], thread), refFirst, `a unique owned hire is selected: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), null, `ambiguous hires require clarification: ${question}`);
}
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "How does camera hire work?" }]), false, "a general hire question must not load private booking context");
for (const question of ["What are my hire options for an FX3?", "What are our hire rates?", "Show me my hire choices."]) {
  const thread = [{ role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), false, `a general catalogue question must not select a hire: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst], thread), null, `a general catalogue question must not reveal a saved hire: ${question}`);
}
const hireClarification = [{ role: "user", content: "Can I extend my hire?" }, { role: "assistant", content: "Which rental do you mean?" }, { role: "user", content: "DBC-QRSTUVWX" }];
assert.equal(selectGafferRenterBooking([refFirst, refSecond], hireClarification), refSecond, "a reference resolves an ambiguous hire request");
assert.equal(selectGafferRenterBooking([refFirst, refSecond], [...hireClarification, { role: "assistant", content: "Let me check." }, { role: "user", content: "What is its return time?" }]), refSecond, "the selected hire remains in context for follow-ups");
for (const question of ["Has my card been charged?", "Was my card charged?", "And has our card been charged?"]) {
  const thread = [{ role: "user", content: "What is the status of my rental DBC-QRSTUVWX?" }, { role: "assistant", content: "Your rental is confirmed." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `Card-charge follow-up needs the selected rental: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `Card-charge follow-up retains the selected rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What camera do you recommend?" }, { role: "assistant", content: "I recommend an FX6." }, { role: "user", content: question }]), false, `An unrelated conversation must not acquire booking facts: ${question}`);
}
const hireSubjectFollowUp = [{ role: "user", content: "What is the status of my hire DBC-QRSTUVWX?" }, { role: "assistant", content: "Your hire is confirmed." }, { role: "user", content: "When does it end?" }];
assert.equal(selectGafferRenterBooking([refFirst, refSecond], hireSubjectFollowUp), refSecond, "an answer referring to the hire keeps the selected rental subject");
const hireTopicSwitch = [{ role: "user", content: "What is the status of my hire DBC-QRSTUVWX?" }, { role: "assistant", content: "Your hire is confirmed. I recommend a Canon R5 instead." }, { role: "user", content: "How much is it?" }];
assert.equal(gafferNeedsRenterBookingContext(hireTopicSwitch), false, "a recommendation after a hire answer remains a topic change");
for (const question of ["What do I owe?", "How much is left to pay?", "Have I been charged?", "How much was I charged?"]) {
  const thread = [{ role: "user", content: "What is the status of my hire DBC-QRSTUVWX?" }, { role: "assistant", content: "Your rental is confirmed." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a payment follow-up retains rental context: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `the payment follow-up keeps the selected rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `an isolated payment question does not guess a rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What is the status of my hire DBC-QRSTUVWX?" }, { role: "assistant", content: "Your rental is confirmed. I recommend a Canon R5 instead." }, { role: "user", content: question }]), false, `a change of subject must not reuse private rental facts: ${question}`);
}
for (const question of ["What will I get back?", "What would I get back if I cancel?", "Would I get any credit?", "When will I be refunded?", "How long until the money is back?", "When can I expect my money back?", "How much do I still owe?"]) {
  const thread=[{role:'user',content:'What is the status of my hire DBC-QRSTUVWX?'},{role:'assistant',content:'Your rental is confirmed.'},{role:'user',content:question}];
  assert.equal(gafferNeedsRenterBookingContext(thread),true,`a financial follow-up needs the selected rental: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst,refSecond],thread),refSecond,`the financial follow-up retains the correct rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{role:'user',content:question}]),false,`an isolated ambiguous financial question must not choose a rental: ${question}`);
}
for (const question of ["What happens if I cancel?", "What if I cancel now?", "What if I cancel tomorrow?", "How much would I get back?"]) {
  const thread = [{ role: "user", content: "What is the status of my hire DBC-QRSTUVWX?" }, { role: "assistant", content: "Your rental is confirmed." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a cancellation follow-up needs the selected rental: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `the follow-up keeps only the selected rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `an isolated question cannot silently select a rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([thread[0], { role: "assistant", content: "Your rental is confirmed. I recommend a Canon R5 instead." }, thread[2]]), false, `a recommendation changes the subject: ${question}`);
}
for (const question of ["Am I verified?", "Did I pass?", "Am I approved?", "Is everything approved?", "When will I be verified?", "Why am I being asked to verify again?", "Why is this not confirmed yet?", "Can I collect before verifying?", "Can I pick up before verification?", "Can I collect without completing verification?"]) {
  const thread = [{ role: "user", content: "What is the status of my hire DBC-QRSTUVWX?" }, { role: "assistant", content: "Your rental is awaiting verification." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a verification follow-up needs rental context: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `the verification follow-up retains the selected rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `an isolated ambiguous question must not choose a rental: ${question}`);
}
for (const response of ["Your rental DBC-ABCDEFGH is confirmed. Your rental DBC-QRSTUVWX is pending.", "Your rental is confirmed. Your other rental is pending."]) {
  const thread = [{ role: "user", content: "Is my rental DBC-ABCDEFGH confirmed?" }, { role: "assistant", content: response }, { role: "user", content: "When does it start?" }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, 'a follow-up about a rental still needs booking context');
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), null, 'multiple assistant-mentioned rentals make the pronoun ambiguous');
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], [...thread.slice(0, 2), { role: 'user', content: 'Thanks.' }, { role: 'assistant', content: 'Happy to help.' }, thread[2]]), null, 'an acknowledgement must not restore the stale rental selection');
}
for (const question of ["How much is the late fee?", "And the overdue charge?", "Will I be charged a late fee?"]) {
  const thread = [{ role: "user", content: "When is my hire DBC-QRSTUVWX due back?" }, { role: "assistant", content: "Your hire is due back tomorrow." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a late-fee follow-up needs rental context: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `a late-fee follow-up retains the selected rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `a general late-fee question must not select a rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What is the status of my hire DBC-QRSTUVWX?" }, { role: "assistant", content: "Your hire is confirmed. I recommend a Canon R5 instead." }, { role: "user", content: question }]), false, `a topic change must not reuse rental facts: ${question}`);
}
for (const question of ["Can I cancel?", "And could I still reschedule?", "Can I extend?", "Can I extend for two days?", "Could we extend by 3 days?", "Can we cancel?", "We need to reschedule.", "Please extend."]) {
  const thread = [{ role: "user", content: "What is the status of my hire DBC-QRSTUVWX?" }, { role: "assistant", content: "Your hire is confirmed." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a short action follow-up retains rental context: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `a short action follow-up selects the prior rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `an isolated action does not select a rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What is the status of my hire DBC-QRSTUVWX?" }, { role: "assistant", content: "Your hire is confirmed. I recommend a Canon R5 instead." }, { role: "user", content: question }]), false, `a changed subject must not reuse a rental for: ${question}`);
}
for (const question of ["When will my kit be ready?", "Is my camera ready for collection?", "What time is our equipment ready?"]) {
  const thread = [{ role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `rental readiness should use recorded booking facts: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst], thread), refFirst, `a unique owned rental is selected: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), null, `multiple rentals require clarification: ${question}`);
}
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "When is the camera ready?" }]), false, "a generic equipment question does not load private rentals");
const otherRentalThread = [
  { role: "user", content: "When is my DBC-ABCDEFGH rental due back?" },
  { role: "assistant", content: "Your rental is due back tomorrow." },
  { role: "user", content: "What about the other one?" },
];
for (const question of ["When is my other pickup?", "When is my other return?", "What about the second pickup?", "When is my latest booking?", "What about my first rental?"]) {
  const thread = [{role:'user',content:'When is rental DBC-ABCDEFGH due back?'},{role:'assistant',content:'Your rental is due back tomorrow.'},{role:'user',content:question}];
  assert.equal(gafferNeedsRenterBookingContext(thread),true,`another handover requires rental context: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst,refSecond],thread),null,`an unspecified other handover must not reuse the first booking: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst],thread),null,`a single visible booking must not be presented as another booking: ${question}`);
}
assert.equal(selectGafferRenterBooking([refFirst, refSecond], otherRentalThread), refSecond, "the other one refers to the other uniquely identifiable rental, not the previous rental");
assert.equal(selectGafferRenterBooking([refFirst, refSecond], [...otherRentalThread, { role: "assistant", content: "Let me check that rental." }, { role: "user", content: "And its return time?" }]), refSecond, "a follow-up stays on the other rental");
assert.equal(selectGafferRenterBooking([refFirst], otherRentalThread), null, "an absent other rental cannot reuse the original");
assert.equal(selectGafferRenterBooking([refFirst, refSecond, { _id: "j1234567zzzzzzzz" }], otherRentalThread), null, "multiple other rentals require clarification");
assert.equal(selectGafferRenterBooking([refFirst, refSecond], [{ role: "user", content: "What about the other one?" }]), null, "an other rental cannot be inferred without a prior selected rental");
assert.equal(selectGafferCancellationBooking([refFirst, refSecond], "Can I cancel DBC-QRSTUVWX?"), refSecond, "a booking reference identifies the owned rental");
for (const prompt of ["Can I cancel DBC-QRSTUVWX?", "What is the status of DBC-QRSTUVWX?", "DBC-QRSTUVWX"]) {
  const thread = [{ role: "user", content: prompt }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a booking reference loads relevant context: ${prompt}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `a booking reference selects the matching owned booking: ${prompt}`);
}
assert.equal(selectGafferRenterBooking([refFirst], [{ role: "user", content: "Can I cancel DBC-QRSTUVWX?" }]), null, "unknown references cannot select another owned rental");
assert.equal(selectGafferCancellationBooking([refFirst], "Can I cancel DBC-QRSTUVWX?"), null, "an unknown reference never selects the only booking");
const shortModelRental = { lineItems: [{ title: "Canon R5 camera", start: "2026-11-01", end: "2026-11-02" }] };
assert.equal(selectGafferCancellationBooking([refFirst, shortModelRental], "Can I cancel my R5 rental?"), shortModelRental, "a two-character camera model identifies its rental");
assert.equal(selectGafferCancellationBooking([shortModelRental], "Can I cancel my R6 rental?"), null, "a conflicting short model does not select the only saved rental");
assert.equal(selectGafferCancellationBooking([refFirst], "Can I cancel DBC-ABCDEFGH9?"), null, "a malformed reference must not select the only booking");
const refCanon = { _id: "otherqrstuvwx", lineItems: [{ title: "Canon cinema camera", start: "2026-11-10", end: "2026-11-11" }] };
assert.equal(selectGafferCancellationBooking([refFirst, refCanon], "Cancel my Canon cinema rental DBC-ABCDEFGH"), null, "a reference cannot override a different uniquely identified item");
assert.equal(selectGafferCancellationBooking([refFirst, refCanon], "Please cancel DBC-ABCDEFGH, thanks"), refFirst, "incidental words do not prevent an exact reference match");
assert.equal(selectGafferCancellationBooking([refFirst, refSecond], "Cancel DBC-QRSTUVWX from 1 November"), null, "conflicting date and reference do not select a booking");
assert.equal(selectGafferCancellationBooking([refSecond, { ...refSecond, _id: "otherqrstuvwx" }], "Cancel DBC-QRSTUVWX"), null, "colliding short references remain ambiguous");
const referenceClarification = [{ role: "user", content: "Can I get a refund for my rental?" }, { role: "assistant", content: "Which rental do you mean?" }, { role: "user", content: "DBC-QRSTUVWX" }];
assert.equal(selectGafferRenterBooking([refFirst, refSecond], referenceClarification), refSecond, "a reference answers a multi-turn clarification");
assert.equal(selectGafferRenterBooking([refFirst, refSecond], [...referenceClarification, { role: "assistant", content: "Let me check." }, { role: "user", content: "What about its return time?" }]), refSecond, "follow-ups retain the reference-selected booking");
for (const question of ["And the address?", "And the phone?", "phone?", "What about the phone number?", "And Leo's number?"]) {
  const thread = [{ role: "user", content: "What is the status of DBC-QRSTUVWX?" }, { role: "assistant", content: "Your rental is confirmed." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `handover follow-up requests its rental context: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, `handover follow-up keeps the selected rental: ${question}`);
}
for (const answer of ["Your Sony FX3 camera is due back tomorrow.", "Your rental is confirmed. Your Sony FX3 camera is due back tomorrow."]) {
  const thread = [{ role: "user", content: "What is the return time for DBC-QRSTUVWX?" }, { role: "assistant", content: answer }, { role: "user", content: "What time is that?" }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a handover answer retains its booking context: ${answer}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, "the follow-up selects the previously identified rental");
}
for (const answer of ["Your rental is confirmed. Pickup is at 10am.", "Your rental is active. Your return is at 6pm.", "Your booking is confirmed. Collection is in Trafalgar Square."]) {
  const thread = [{ role: "user", content: "What is the status of DBC-QRSTUVWX?" }, { role: "assistant", content: answer }, { role: "user", content: "Where is it?" }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a handover detail retains booking context: ${answer}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refSecond, "the handover follow-up retains the selected rental");
}
assert.equal(gafferNeedsRenterBookingContext([
  { role: "user", content: "What is the status of DBC-QRSTUVWX?" },
  { role: "assistant", content: "Your rental is confirmed. I recommend a different camera instead. Pickup is at 10am." },
  { role: "user", content: "Where is it?" },
]), false, "a recommendation remains ambiguous even when followed by a handover sentence");
assert.equal(gafferNeedsRenterBookingContext([
  { role: "user", content: "What is the return time for DBC-QRSTUVWX?" },
  { role: "assistant", content: "Your Sony FX3 camera is due back tomorrow, but I recommend a Canon R5 instead." },
  { role: "user", content: "What time is that?" },
]), false, "a recommendation after a handover statement remains a topic change");
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What camera do you recommend?" }, { role: "assistant", content: "The Sony FX3 is a good choice." }, { role: "user", content: "And the address?" }]), false, "an unrelated address follow-up does not select a rental");
assert.equal(selectGafferRenterBooking([refFirst], [{ role: "user", content: "What is my rental status for DBC-QRSTUVWX?" }]), null, "an unknown reference must not leak the only rental's status");

const accountCheckTime = Date.UTC(2026, 10, 25);
assert.equal(accountIdentityVerified({ rentalVerification: { verifiedAt: accountCheckTime + 1 } }, accountCheckTime), false, "a future approval is not an active account verification");
assert.equal(accountIdentityVerified({ rentalVerification: { expiresAt: accountCheckTime + 86400000 } }, accountCheckTime), false, "an expiry without an approval time cannot grant an account badge");
assert.equal(accountIdentityVerified({ rentalVerification: { verifiedAt: accountCheckTime - 1 } }, accountCheckTime), true);

const cancellationNow = Date.UTC(2026, 10, 21, 12);
const acceptedCancellationText = "This exact signed cancellation text must be used for this rental.";
const acceptedSnapshot = JSON.stringify({
  format: 1,
  version: "2026-11-v26",
  acceptedAt: cancellationNow - 86400000,
  signer: "Test renter",
  documents: [{
    kind: "cancellation",
    version: "2026-11-v26",
    text: { title: "Cancellation", updated: "November 2026", sections: [{ h: "Your cancellation", p: acceptedCancellationText }] },
  }],
  particulars: { timeZone: "Europe/London", lineItems: [] },
});
const cancellation = gafferCancellationFacts({
  agreementDocs: [{ kind: "cancellation", version: "2026-11-v26" }],
  agreementSnapshot: acceptedSnapshot,
  lineItems: [{ start: Date.UTC(2026, 11, 10), pickupTime: "12:00" }],
}, cancellationNow);
assert.equal(cancellation.termsVersion, "2026-11-v26");
assert.equal(cancellation.termsText, acceptedCancellationText, "personal eligibility uses the exact accepted snapshot, not just current terms");
assert.equal(cancellation.policy, "full_refund");
const missingPickup = gafferCancellationFacts({
  agreementDocs: [{ kind: "cancellation", version: "2026-11-v26" }],
  agreementSnapshot: acceptedSnapshot,
  lineItems: [{ start: Date.UTC(2026, 10, 23) }],
}, cancellationNow);
assert.equal(missingPickup.policy, null, "missing pickup time must not silently become midnight when assessing a 48-hour cutoff");
assert.match(cancellationEligibilityRecovery("Am I eligible for a refund?", {
  stage: "confirmed", verification: { approvalProven: true, status: "verified" }, cancellation: missingPickup,
}), /can't confirm.*pickup date and time/i, "both Gaffer channels must respond safely when timing is incomplete");
assert.equal(gafferCancellationFacts({
  agreementDocs: [{ kind: "cancellation", version: "2026-11-v26" }], agreementSnapshot: acceptedSnapshot,
  lineItems: [{ start: Number.NaN, pickupTime: "12:00" }],
}, cancellationNow).policy, null, "invalid saved dates must not crash or produce an eligibility claim");
assert.equal(cancellation.timingBasis, "Seven or more London calendar days before the earliest equipment start");
const historicalCancellation = gafferCancellationFacts({
  agreementDocs: [{ kind: "cancellation", version: "2026-10-v16" }],
  lineItems: [{ start: Date.UTC(2026, 11, 10), pickupTime: "12:00" }],
}, cancellationNow);
assert.equal(historicalCancellation.termsVersion, "2026-10-v16", "older rentals retain their signed agreement version");
assert.match(historicalCancellation.termsText, /seven or fewer London calendar days/i);
assert.equal(historicalCancellation.policy, "full_refund");
const fullyApprovedRental = {
  status: "confirmed", paidConfirmedAt: cancellationNow, idVerifyStatus: "verified", idVerifiedAt: cancellationNow, verificationProvider: "didit",
  idVerificationSource: "didit", verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  lineItems: [{ start: Math.floor(Date.now() / 86400000) * 86400000 + 2 * 86400000, pickupTime: "12:00" }],
  handoverDetails: { pickupAddress: "Trafalgar Square", phone: "+44 7000 000000" },
};
assert.equal(gafferHandoverDisclosureReady(fullyApprovedRental), true);
const pendingProviderFacts = buildGafferRenterBookingFacts([{ ...fullyApprovedRental, diditProviderPendingRevision: 1 }]).join("\n");
assert.match(pendingProviderFacts, /latest verification result is being checked/i);
assert.doesNotMatch(pendingProviderFacts, /marked approved|identity: approved|selfie: approved|address: approved|Approved handover details/i, "pending provider evidence must not expose stale approvals");
const futureApproval = { ...fullyApprovedRental, idVerifiedAt: Date.now() + 86400000 };
assert.equal(gafferHandoverDisclosureReady(futureApproval), false, "future provider approval cannot unlock handover details");
const futureApprovalFacts = buildGafferRenterBookingFacts([futureApproval]).join("\n");
assert.match(futureApprovalFacts, /approval time is invalid/);
assert.doesNotMatch(futureApprovalFacts, /passed and current|Approved handover details|contact Leo/,
  "Gaffer must not report a future-dated approval as current or disclose handover details");
const expiryAtPickup = { ...fullyApprovedRental, lineItems: [{ title: "Camera", start: Date.now() + 91 * 86400000, pickupTime: "12:00" }] };
assert.equal(gafferHandoverDisclosureReady(expiryAtPickup), false, "approval must still cover the future pickup");
assert.match(buildGafferRenterBookingFacts([expiryAtPickup]).join("\n"), /expires before pickup; re-verification is required before handover/,
  "email and account Gaffer context must not describe an approval expiring before pickup as sufficient");
assert.doesNotMatch(buildGafferRenterBookingFacts([expiryAtPickup]).join("\n"), /Approved handover details|contact Leo|\+44 7000 000000/,
  "an approval expiring before pickup never discloses the address or phone");
const unknownPickup = { ...fullyApprovedRental, lineItems: [{ title: "Camera", start: fullyApprovedRental.lineItems[0].start }] };
const unknownPickupFacts = buildGafferRenterBookingFacts([unknownPickup]).join("\n");
assert.match(unknownPickupFacts, /pickup verification coverage could not be confirmed/i,
  "a current approval does not prove verification will cover an unknown pickup time");
assert.doesNotMatch(unknownPickupFacts, /passed and current|Approved handover details|contact Leo/,
  "unknown pickup timing must not be presented as clearance or expose handover details");
for (const [fixture, expected] of [[expiryAtPickup, /expires before pickup/], [unknownPickup, /pickup verification coverage could not be confirmed/i]]) {
  const pendingFacts = buildGafferRenterBookingFacts([{ ...fixture, status: "pending_verification" }]).join("\n");
  assert.match(pendingFacts, expected, "pending bookings also need approval coverage at pickup");
  assert.doesNotMatch(pendingFacts, /passed and current|Approved handover details|contact Leo/);
}
for (const change of [
  { paidConfirmedAt: null },
  { status: "pending_verification" },
  { verificationChecks: { identity: "approved", selfie: "approved", address: "waiting" } },
  { verificationProvider: "manual" },
  { idVerifiedAt: null },
  { handoverDetails: null },
]) assert.equal(gafferHandoverDisclosureReady({ ...fullyApprovedRental, ...change }), false,
  "Gaffer disclosure requires payment, complete Didit approval and confirmed status");
const lateBlockedConfirmedRental = { ...fullyApprovedRental, verificationLateApprovalBlocked: true };
assert.equal(gafferHandoverDisclosureReady(lateBlockedConfirmedRental), false,
  "a stale confirmed status cannot override a Didit approval blocked by the rental cutoff");
const lateBlockedFacts = buildGafferRenterBookingFacts([lateBlockedConfirmedRental]).join("\n");
assert.match(lateBlockedFacts, /status not confirmed because Didit approved after this rental's verification cutoff/i,
  "the late approval marker overrides a stale confirmed status in renter-facing facts");
assert.match(lateBlockedFacts, /not cleared for handover/i,
  "a late approval is not described as a current handover pass");
assert.doesNotMatch(lateBlockedFacts, /Trafalgar Square|\+44 7000 000000/,
  "late-blocked stale-confirmed records never disclose saved pickup addresses or phone numbers");
for (const status of ["cancelled", "returned"]) {
  const facts = buildGafferRenterBookingFacts([{ ...lateBlockedConfirmedRental, status }]).join("\n");
  assert.match(facts, new RegExp(`status ${status}\\b`, "i"), "late verification must not hide a terminal rental status");
}
assert.match(buildGafferRenterBookingFacts([{ ...lateBlockedConfirmedRental, status: "active" }]).join("\n"), /status recorded as active, but late verification needs team review/i,
  "an active rental retains its recorded status without implying handover clearance");
for (const legs of ["one_way", "round_trip"]) {
  const facts = buildGafferRenterBookingFacts([{ ...fullyApprovedRental, fulfilment: "delivery", deliveryLegs: legs,
    handoverDetails: { pickupAddress: "PRIVATE DELIVERY ADDRESS", returnAddress: legs === "one_way" ? "Confirmed depot" : "PRIVATE DELIVERY ADDRESS", returnInstructions: "Meet outside Waterstones.", phone: "+44 7000 000000" },
    lineItems: [{ title: "Camera", start: fullyApprovedRental.lineItems[0].start, pickupTime: "12:00", end: fullyApprovedRental.lineItems[0].start + 86400000 }] }]).join("\n");
  assert.doesNotMatch(facts, /PRIVATE DELIVERY ADDRESS/, "the model never receives a renter's delivery address");
  if (legs === "one_way") {
    assert.match(facts, /return Confirmed depot/, "the approved one-way return location is supplied");
    assert.match(facts, /Return instructions: Meet outside Waterstones\./, "the bot gets explicit return guidance for one-way delivery");
  } else {
    assert.match(facts, /return collection address on file/, "round-trip collection is not a depot return");
    assert.doesNotMatch(facts, /Waterstones/, "courier collection does not get the in-person meeting instructions");
  }
}
assert.equal(gafferCancellationFacts({ lineItems: [{ start: Date.UTC(2026, 11, 10) }] }, cancellationNow).policy, null,
  "unsigned or missing agreement facts do not fall back to a guessed policy");
const eligibleMessage = cancellationEligibilityRecovery("Am I still eligible for a refund?", {
  stage: "confirmed",
  verification: { approvalProven: true, status: "verified", expired: false, lateApprovalBlocked: false },
  cancellation,
});
assert.match(eligibleMessage, /full-refund window.*2026-11-v26/i);
assert.match(eligibleMessage, /either a full refund or 100% account credit; they do not stack/i, "Current signed terms explain both choices without promising both");
assert.doesNotMatch(cancellationEligibilityRecovery("Am I eligible for a refund?", { stage: "confirmed", verification: { approvalProven: true, status: "verified" }, cancellation: {...cancellation, termsVersion: "2026-10-v16"} }), /100% account credit/, "Historical terms are not given a newer choice");
for (const question of ["What happens if I cancel?", "What if I cancel now?", "So what happens if I cancel today?", "What if I cancel my rental?", "What happens if I cancel my booking today?"]) {
  assert.match(cancellationEligibilityRecovery(question, { stage: "confirmed", verification: { approvalProven: true, status: "verified" }, cancellation }), /full-refund window.*nothing has been cancelled or refunded/i, `A current hypothetical uses signed booking terms without executing anything: ${question}`);
}
assert.match(cancellationEligibilityRecovery("What happens if I cancel tomorrow?", { stage: "confirmed", verification: { approvalProven: true, status: "verified" }, cancellation }), /can't confirm the cancellation outcome for that date/i, "Future timing must not be evaluated using the current cancellation window");
for (const question of ["Am I eligible for a refund if I cancel on Dec 24?", "Can I get a refund if I cancel on Fri?", "Am I eligible for a refund if I cancel 24 Dec?"]) {
  assert.match(cancellationEligibilityRecovery(question, { stage: "confirmed", verification: { approvalProven: true, status: "verified" }, cancellation }), /can't confirm the cancellation outcome for that date/i,
    `An abbreviated future date must not be evaluated using today's window: ${question}`);
}
assert.match(cancellationEligibilityRecovery("Can I get a refund if I cancelled last Fri?", { stage: "confirmed", verification: { approvalProven: true, status: "verified" }, cancellation }), /past cancellation from today.s window/i,
  "An abbreviated past weekday is not treated as a future cancellation");
for (const question of ["Would I get a refund if I cancel Friday?", "Can I get a refund if I cancel in 24h?", "Would I get a refund if I cancel in 1.5 hrs?"]) {
  assert.match(cancellationEligibilityRecovery(question, { stage: "confirmed", verification: { approvalProven: true, status: "verified" }, cancellation }), /can't confirm the cancellation outcome for that date/i, `A future cancellation must not reuse the current window: ${question}`);
}
assert.equal(cancellationEligibilityRecovery("What happens if I cancel within 48 hours?", { stage: "confirmed", verification: { approvalProven: true, status: "verified" }, cancellation }), null, "An explicitly different window must not reuse today's result");
assert.equal(cancellationEligibilityRecovery("Please cancel my booking", { stage: "confirmed", verification: { approvalProven: true, status: "verified" }, cancellation }), null, "An actual cancellation request is not handled as an informational question");
assert.match(cancellationEligibilityRecovery("Am I eligible for a refund?", null, 2), /Which rental do you mean\?.*item name or pickup date/i,
  "ambiguous multi-rental cancellation questions ask for a specific rental instead of guessing or prematurely handing off");
assert.match(cancellationEligibilityRecovery("Am I eligible for a refund?", null, 0), /need the rental selected/i,
  "accounts without a rental still receive a clear context requirement");
assert.equal(cancellationEligibilityRecovery("Can I use my account credit for an extension?", null, 2), null,
  "account-credit funding does not become a cancellation enquiry");
assert.match(cancellationEligibilityRecovery("Would I get account credit if I cancel today?", { stage: "confirmed", verification: { approvalProven: true, status: "verified" }, cancellation }), /full-refund window/i,
  "genuine cancellation credit questions still use the signed booking terms");
assert.equal(cancellationEligibilityRecovery("Am I still eligible for a refund?", {
  stage: "confirmed",
  verification: { approvalProven: true, status: "verified", expired: false },
  cancellation: { ...cancellation, termsText: null },
}), "I can't verify the signed cancellation terms saved for this rental, so I won't guess whether a refund or credit applies. No cancellation or refund has been made.");
const bookings = [
  {
    _id: "private-internal-id",
    at: 2,
    status: "pending_verification",
    idVerifyStatus: "pending",
    address: "PRIVATE HOME ADDRESS",
    total: 900,
    depositAmount: 0,
    depositHoldAmount: 200,
    pickupTime: "10:00",
    returnTime: "18:00",
    lineItems: [{ title: "Sony FX3", qty: 1, start: "2026-11-07", end: "2026-11-08" }],
  },
  { at: 1, status: "returned", idVerifyStatus: "verified", lineItems: [{ title: "Sony 24-70mm", start: "2026-10-01", end: "2026-10-02" }] },
];
const renterFacts = buildGafferRenterBookingFacts(bookings);
assert.deepEqual(focusGafferRenterBookings(bookings, "private-internal-id"), [bookings[0]]);
assert.deepEqual(focusGafferRenterBookings(bookings, "not-owned"), []);
assert.equal(focusGafferRenterBookings(bookings).length, 2);

const sonyRental = { lineItems: [{ title: "Sony FX3 cinema camera body", start: "2026-11-07", end: "2026-11-08" }] };
const stockReviewFacts = buildGafferRenterBookingFacts([{...sonyRental,status:"pending_verification",stockReviewPending:true}]);
assert.match(stockReviewFacts[0],/payment recorded; equipment needs team review and the rental is not confirmed/i);
const canonRental = { lineItems: [{ title: "Canon RF 24-70mm F2.8 lens", start: "2026-11-12", end: "2026-11-13" }] };
for (const question of ["Can I use a different ID?", "Could I upload another proof of address?", "Can we submit a new passport?"]) {
  const thread = [{ role: "user", content: "Has verification passed for my Sony FX3 rental?" }, { role: "assistant", content: "Your verification is pending." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `A document replacement follow-up retains verification context: ${question}`);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], thread), sonyRental, `The prior named rental stays selected: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `A standalone general question does not load private rental context: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([...thread.slice(0, 1), { role: "assistant", content: "I recommend a Canon lens instead." }, thread[2]]), false, `A subject switch does not reuse private rental context: ${question}`);
  const ambiguous = [{ role: "user", content: "Has verification passed for my rental?" }, thread[1], thread[2]];
  assert.equal(gafferNeedsRenterBookingContext(ambiguous), true);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], ambiguous), null, `An unnamed rental is not guessed when there are two: ${question}`);
  assert.equal(selectGafferRenterBooking([canonRental], thread), null, `A named rental outside the owning account is not selected: ${question}`);
}
for (const question of ["What are my options if I cancel?", "What are our options if we cancel?"]) {
  const thread = [{ role: "user", content: "What is the status of my Sony FX3 rental?" }, { role: "assistant", content: "Your rental is confirmed." }, { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `A cancellation-options follow-up retains the rental context: ${question}`);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], thread), sonyRental);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, "A general policy question does not load a private rental");
  assert.equal(gafferNeedsRenterBookingContext([thread[0], { role: "assistant", content: "I recommend a Canon lens instead." }, thread[2]]), false, "A topic switch does not reuse private booking facts");
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [{ role: "user", content: "What is the status of my rental?" }, thread[1], thread[2]]), null, "Two unnamed rentals require clarification");
  assert.equal(selectGafferRenterBooking([canonRental], thread), null, "A rental outside the owning account cannot be selected");
}
for (const request of ["I would like delivery instead.", "I'd prefer delivery instead.", "We want delivery instead."]) {
  const thread = [{ role: "user", content: "What is the status of my Sony FX3 rental?" }, { role: "assistant", content: "Your rental is confirmed." }, { role: "user", content: request }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `A delivery change follow-up retains the rental context: ${request}`);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], thread), sonyRental);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: request }]), false, "A standalone delivery preference does not load a rental");
  assert.equal(gafferNeedsRenterBookingContext([thread[0], { role: "assistant", content: "I recommend a Canon lens instead." }, thread[2]]), false, "A topic change does not revive private booking facts");
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [{ role: "user", content: "What is the status of my rental?" }, thread[1], thread[2]]), null, "Two unnamed rentals require clarification");
  assert.equal(selectGafferRenterBooking([canonRental], thread), null, "A rental outside the owning account cannot be selected");
}
const categoryClarification=[{role:'user',content:'When is my rental due back?'},{role:'assistant',content:'Which rental do you mean?'},{role:'user',content:'The camera.'}];
assert.equal(selectGafferRenterBooking([sonyRental,canonRental],categoryClarification),sonyRental,'a uniquely recorded camera can resolve a rental clarification');
assert.equal(selectGafferRenterBooking([sonyRental,{...sonyRental},canonRental],categoryClarification),null,'two matching cameras remain ambiguous');
assert.equal(selectGafferRenterBooking([{lineItems:[{title:'Sony FX3'}]},canonRental],categoryClarification),null,'an unlabelled listing does not prove the camera category');
assert.equal(selectGafferRenterBooking([{lineItems:[{title:'Sony FX3'}]},{lineItems:[{title:'Lens for Sony camera'}]}],categoryClarification),null,'a lens mentioning camera compatibility is not itself a camera booking');
const namedReturn = [{ role: "user", content: "Can I return my FX3 tomorrow?" }];
assert.equal(gafferNeedsRenterBookingContext(namedReturn), true, "a named-item return asks about an existing rental");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], namedReturn), sonyRental, "a named item selects only the matching rental");
assert.equal(selectGafferRenterBooking([canonRental], namedReturn), null, "a missing named item never selects an unrelated rental");
assert.equal(selectGafferRenterBooking([sonyRental, {...sonyRental}], namedReturn), null, "multiple matching rentals remain ambiguous");
const namedReturnAfterRecommendation = [{role:"user",content:"Do you recommend another camera?"},{role:"assistant",content:"The RED Komodo is another option."},...namedReturn];
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], namedReturnAfterRecommendation), sonyRental, "an explicit named return is not mistaken for a follow-up about a recommendation");
assert.equal(gafferNeedsRenterBookingContext([{role:"user",content:"Can I rent an FX3 tomorrow?"}]), false, "a new shopping enquiry does not pull private rental context");
const namedPayment = [{role:"user",content:"How much did I pay for my FX3?"}];
for (const item of ["camera", "lens", "kit", "gear"]) {
  const thread = [{ role: "user", content: `How much did I pay for my ${item}?` }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a past ${item} payment question requires rental facts`);
  assert.equal(selectGafferRenterBooking([sonyRental], thread), sonyRental, `a sole rental can answer a past ${item} payment question`);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], thread), null, `ambiguous ${item} payment questions cannot select an arbitrary rental`);
}
assert.equal(gafferNeedsRenterBookingContext(namedPayment),true,"a past payment question about a named item needs booking context");
assert.equal(selectGafferRenterBooking([sonyRental,canonRental],namedPayment),sonyRental,"a named payment question selects the matching owned rental");
assert.equal(selectGafferRenterBooking([sonyRental,canonRental],[{role:"user",content:"Recommend a different camera."},{role:"assistant",content:"The RED Komodo is another option."},...namedPayment]),sonyRental,"a named payment question remains about the renter's item after a recommendation");
assert.equal(selectGafferRenterBooking([canonRental],namedPayment),null,"a different rental is not used to answer a payment question");
assert.equal(selectGafferRenterBooking([sonyRental,{...sonyRental}],namedPayment),null,"ambiguous matching payment questions do not pick a rental");
assert.equal(gafferNeedsRenterBookingContext([{role:"user",content:"How much will I pay for an FX3?"}]),false,"a prospective quote does not retrieve unrelated rental facts");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel my Canon rental?"), canonRental, "a brand attached to a rental selects that rental");
assert.equal(selectGafferCancellationBooking([sonyRental], "Can I cancel my Canon rental?"), null, "an unmatched brand must not select the only rental");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel my Canon rental on 7 November?"), null, "conflicting brand and date cannot select another rental");
assert.equal(selectGafferRenterBooking([sonyRental], [{ role: "user", content: "When is my Canon rental due back?" }]), null, "renter chat must not narrate another brand's only booking");
assert.equal(selectGafferCancellationBooking([refFirst, refCanon], "Cancel my Canon rental DBC-ABCDEFGH"), null, "a conflicting rental brand and reference require clarification");
assert.equal(selectGafferCancellationBooking([sonyRental, { ...sonyRental }], "Can I cancel my Sony rental?"), null, "a brand shared across rentals remains ambiguous");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel my Sony or Canon rental?"), null, "alternative brands cannot silently select the latter rental");
const brandThread = [{ role: "user", content: "When is my Canon rental due back?" }, { role: "assistant", content: "I'll check your Canon rental." }];
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [...brandThread, { role: "user", content: "What about its price?" }]), canonRental, "a follow-up retains the selected brand rental");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [...brandThread, { role: "user", content: "What about my Sony rental on 12 November?" }]), null, "a conflicting brand and date cannot fall back to the previous rental");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [...brandThread, { role: "user", content: "What about my Sony rental on 7 November?" }]), sonyRental, "a matching brand and date selects the requested other rental");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "Can I extend my Sony FX3 rental to 12 November?" },
]), sonyRental, "the requested new end date must not be mistaken for an existing rental date");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel my Sony FX3 rental on 12 November?"), null,
  "an actual conflicting rental date still prevents selection");
const longerRental = { lineItems: [{ title: "Sony FX3 camera", start: "2026-11-07", end: "2026-11-10" }] };
assert.equal(selectGafferCancellationBooking([longerRental, canonRental], "Can I cancel my rental on 8 November?"), longerRental, "a date during a multi-day rental identifies it, not only its endpoints");
assert.equal(selectGafferCancellationBooking([longerRental, canonRental], "Can I cancel my rental on 2026-11-09?"), longerRental);
assert.equal(selectGafferRenterBooking([longerRental, canonRental], [
  { role: "user", content: "Can I cancel my rental?" },
  { role: "assistant", content: "Which rental do you mean?" },
  { role: "user", content: "The one on 8 November." },
]), longerRental, "a multi-turn clarification may identify a date within the rental");
assert.equal(selectGafferCancellationBooking([longerRental, { lineItems: [{ title: "Other", start: "2026-11-08", end: "2026-11-11" }] }], "My rental on 9 November"), null, "overlapping rental periods remain ambiguous");
assert.equal(selectGafferCancellationBooking([longerRental], "My rental on 8 November 2027"), null, "an explicit different year must not identify the rental");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "My rental on November 12"), canonRental, "month-first dates identify the correct rental");
assert.equal(selectGafferCancellationBooking([sonyRental], "My rental on November 7, 2027"), null, "a conflicting month-first year cannot select an unrelated rental");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "My Sony FX3 rental on November 12"), null, "conflicting month-first dates and equipment fail closed");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "Can I extend my Sony FX3 rental to November 12?" },
]), sonyRental, "a month-first requested extension is not the existing rental date");
assert.equal(selectGafferCancellationBooking([{ lineItems: [{ start: "2026-11-07" }] }], "My rental on 7 November")?.lineItems[0].start, "2026-11-07", "an incomplete legacy record still matches its known endpoint");
const rentalClarification = [
  { role: "user", content: "Can I get a refund for my rental?" },
  { role: "assistant", content: "Which rental do you mean? Please give the item name or pickup date." },
  { role: "user", content: "Sony FX3" },
];
for (const prompt of ["Which of your rentals do you mean?", "Which of the bookings are you asking about?", "Which of those reservations do you mean?"]) {
  const thread = [{ role: "user", content: "Can I get a refund for my rental?" }, { role: "assistant", content: prompt }, { role: "user", content: "Sony FX3" }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `plural clarification retains context: ${prompt}`);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], thread), sonyRental, `plural clarification selects the named rental: ${prompt}`);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [...thread, { role: "assistant", content: "I'll check that." }, { role: "user", content: "And the return time?" }]), sonyRental, `a later follow-up retains the clarified rental: ${prompt}`);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [...thread.slice(0, -1), { role: "user", content: "RED Komodo" }]), null, `unknown answers never guess a rental: ${prompt}`);
}
assert.equal(gafferNeedsRenterBookingContext(rentalClarification), true, "a direct answer to a rental clarification keeps booking context");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], rentalClarification), sonyRental, "the named rental is selected after clarification");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [...rentalClarification.slice(0, -1), { role: "user", content: "FX3" }]), sonyRental,
  "a distinctive model alone identifies the matching rental after clarification");
assert.equal(selectGafferRenterBooking([sonyRental, { lineItems: [{ title: "Sony FX3 camera", start: "2026-12-01", end: "2026-12-02" }] }], [...rentalClarification.slice(0, -1), { role: "user", content: "FX3" }]), null,
  "a model alone never guesses between repeated rentals of the same item");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [...rentalClarification.slice(0, -1), { role: "user", content: "70mm" }]), null,
  "a lens measurement is not treated as a distinctive model");
for (const answer of ["Sony FX3?", "Sony FX3!", "The Sony FX3."]) {
  const clarification = [...rentalClarification.slice(0, -1), { role: "user", content: answer }];
  assert.equal(gafferNeedsRenterBookingContext(clarification), true, `a punctuated rental answer keeps context: ${answer}`);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], clarification), sonyRental, `a punctuated rental answer selects its actual rental: ${answer}`);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [...clarification,
    { role: "assistant", content: "I'll check that rental." }, { role: "user", content: "And the return time?" }]), sonyRental,
  `the selected rental survives a later follow-up: ${answer}`);
}
assert.equal(gafferNeedsRenterBookingContext([...rentalClarification.slice(0, -1), { role: "user", content: "What about a Sony FX3?" }]), false,
  "a new question is not silently treated as an answer to a rental clarification");
const clarifiedRentalFollowUp = [...rentalClarification, { role: "assistant", content: "I'll check your Sony FX3 rental." }, { role: "user", content: "And the return time?" }];
assert.equal(gafferNeedsRenterBookingContext(clarifiedRentalFollowUp), true, "subsequent questions retain clarified rental context");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], clarifiedRentalFollowUp), sonyRental, "subsequent questions stay on the clarified rental");
const unknownClarificationFollowUp = [...rentalClarification.slice(0, -1), { role: "user", content: "RED Komodo" }, { role: "assistant", content: "I could not identify that rental." }, { role: "user", content: "And the return time?" }];
assert.equal(selectGafferRenterBooking([sonyRental], unknownClarificationFollowUp), null, "an unknown clarified rental cannot be guessed on a subsequent question");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [...rentalClarification.slice(0, -1), { role: "user", content: "12 November" }]), canonRental, "a pickup date can answer the same clarification");
const numericClarification = [...rentalClarification.slice(0, -1), { role: "user", content: "12/11/2026" }];
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], numericClarification), canonRental, "a numeric pickup date answers a rental clarification");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [...numericClarification, { role: "assistant", content: "I'll check that rental." }, { role: "user", content: "And its return time?" }]), canonRental, "the numeric-date selection persists on follow-up");
assert.equal(selectGafferRenterBooking([sonyRental], [...rentalClarification.slice(0, -1), { role: "user", content: "RED Komodo" }]), null, "an unknown named rental must not select even the only saved booking");
assert.equal(gafferNeedsRenterBookingContext([{ role: "assistant", content: "Which rental do you mean?" }, { role: "user", content: "Sony FX3" }]), false, "assistant text alone cannot create booking context");
assert.equal(gafferNeedsRenterBookingContext([...rentalClarification.slice(0, -1), { role: "user", content: "What lens is best for interviews?" }]), false, "an unrelated question does not answer the clarification");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel my Sony FX3 rental?"), sonyRental,
  "a distinct model reference safely selects the matching account-owned rental");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I get a refund for my camera rental?"), null,
  "generic wording never guesses among multiple rentals");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "What is the refund window for 7 November?"), sonyRental,
  "an unambiguous day-and-month reference can select the matching rental");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel the rental on 2026-11-12?"), canonRental,
  "an unambiguous ISO rental date can select the matching rental");
for (const date of ["12/11/2026", "12-11-2026", "12/11"]) {
  assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], `Can I cancel my rental on ${date}?`), canonRental,
    `a UK numeric date selects the correct rental: ${date}`);
  assert.equal(selectGafferCancellationBooking([sonyRental], `Can I cancel my rental on ${date}?`), null,
    `an unmatched UK numeric date cannot select the only rental: ${date}`);
}
assert.equal(selectGafferCancellationBooking([sonyRental], "Can I cancel my rental on 31/02/2026?"), null,
  "an invalid numeric date cannot silently select the only rental");
assert.equal(selectGafferCancellationBooking([sonyRental], "Can I cancel my rental on 07/11/26?"), null,
  "an abbreviated year asks for clarification instead of guessing the century");
assert.equal(selectGafferCancellationBooking([refFirst, refSecond], "Cancel DBC-QRSTUVWX from 01/11/2026"), null,
  "a numeric date cannot override a conflicting reference");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Extend my Sony FX3 rental until 12/11/2026"), sonyRental,
  "a requested numeric extension date is not mistaken for the existing rental date");
assert.equal(selectGafferCancellationBooking([canonRental], "Can I cancel my Canon 24-70 lens rental?"), canonRental,
  "a focal-length range without mm is not mistaken for a numeric date");
assert.equal(selectGafferCancellationBooking([canonRental], "Can I cancel my Canon 24-70 rental?"), canonRental,
  "a focal-length range without a lens label is not mistaken for a date");
assert.equal(selectGafferCancellationBooking([sonyRental], "Can I cancel my rental on 31-22?"), null,
  "an explicitly requested invalid hyphenated date does not select the only rental");
assert.equal(selectGafferCancellationBooking([
  sonyRental,
  { lineItems: [{ title: "Sony FX3 cinema camera", start: "2026-12-07", end: "2026-12-08" }] },
], "Can I cancel my Sony FX3 rental?"), null, "the same item in two rentals remains ambiguous without a date");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel my Sony FX3 rental on 12 November?"), null,
  "conflicting item and date references fail closed instead of selecting either rental");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel my Sony FX6 rental on 7 November?"), null,
  "a date cannot turn an unknown model into a different rented item");
assert.equal(selectGafferCancellationBooking([sonyRental], "Can I cancel my Sony FX6 rental?"), null,
  "a single saved rental does not override a conflicting model");
const fx30Rental = { lineItems: [{ title: "Sony FX-30 camera", start: "2026-11-07", end: "2026-11-08" }] };
const sonyA7Rental = { lineItems: [{ title: "Sony A7S III camera", start: "2026-11-07", end: "2026-11-08" }] };
for (const [model, booking] of [["FX 3", sonyRental], ["FX-30", fx30Rental], ["A7S III", sonyA7Rental]]) {
  const rentals = [sonyRental, fx30Rental, sonyA7Rental];
  assert.equal(selectGafferCancellationBooking(rentals, `Can I cancel my Sony ${model} rental?`), booking,
    `Booking matching recognises ${model} without selecting a different Sony camera`);
  assert.equal(selectGafferRenterBooking(rentals, [
    { role: "user", content: `Can you check my Sony ${model} rental?` },
    { role: "assistant", content: "I found that rental." },
    { role: "user", content: "And the return time?" },
  ]), booking, `A follow-up stays on the exact ${model} rental`);
}
assert.equal(selectGafferCancellationBooking([sonyRental], "Can I cancel my Sony FX 6 rental?"), null,
  "A spaced unknown model cannot select the sole Sony rental by brand");
assert.equal(selectGafferCancellationBooking([sonyRental], "Can I cancel a 3-day rental?"), sonyRental,
  "An article and rental length do not become an equipment model");
const multiItemRental = { lineItems: [
  { title: "Sony FX3 camera", start: "2026-11-07", end: "2026-11-08" },
  { title: "Sony FX6 camera", start: "2026-11-07", end: "2026-11-08" },
] };
assert.equal(selectGafferCancellationBooking([multiItemRental, sonyRental], "Can I cancel my FX3 and FX6 rental?"), multiItemRental,
  "models in separate line items identify the booking containing both");
assert.equal(selectGafferCancellationBooking([multiItemRental, sonyRental], "Can I cancel my FX3 and FX9 rental?"), null,
  "an unknown model cannot be ignored in a multi-item request");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "When is my Sony FX3 rental due back?" },
  { role: "assistant", content: "I can check that." },
  { role: "user", content: "Can I cancel my Sony FX6 rental?" },
]), null, "a new unknown model does not inherit the previous rental");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel my rental on 7th November at 10am?"), sonyRental,
  "ordinal dates and times are not treated as equipment models");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "Can I reschedule my Sony FX3 rental to 12 November?" },
]), sonyRental, "a requested reschedule date is not mistaken for the rental's existing date");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "Can I move my Sony FX3 rental to 12 November?" },
]), sonyRental, "a requested move date is not used to select an unrelated rental");
const secondSonyRental = { lineItems: [{ title: "Sony FX3 cinema camera body", start: "2026-11-12", end: "2026-11-13" }] };
assert.equal(selectGafferRenterBooking([sonyRental, secondSonyRental], [
  { role: "user", content: "Can I move my Sony FX3 rental from 7 November to 12 November?" },
]), sonyRental, "the existing date disambiguates the rental while the requested date does not");
assert.equal(selectGafferRenterBooking([sonyRental, secondSonyRental], [
  { role: "user", content: "Can I move my Sony FX3 rental to 12 November?" },
]), null, "a destination date cannot disambiguate two rentals of the same item");
assert.equal(selectGafferCancellationBooking([sonyRental, secondSonyRental, canonRental], "Can I cancel my Sony FX3 rental on 12 November?"), secondSonyRental,
  "an item and date together disambiguate repeated equipment and shared rental dates");
assert.equal(selectGafferRenterBooking([sonyRental, secondSonyRental, canonRental], [
  { role: "user", content: "Can you check my Sony FX3 rental on 12 November?" },
  { role: "assistant", content: "I can check that rental." },
  { role: "user", content: "What time is the return?" },
]), secondSonyRental, "follow-up questions retain the uniquely matched item and date");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel my Sony FX3 rental on 19 November?"), null,
  "an unknown rental date must not be ignored just because an item matches");
assert.equal(selectGafferCancellationBooking([sonyRental], "Can I cancel my rental on 7 November 2027?"), null,
  "even a sole rental cannot be selected for a different year");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel my rental on 7 November 2027?"), null,
  "an explicit year must match the saved rental year");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I cancel my Sony FX3 rental from 7 November to 19 November?"), null,
  "a matching date must not hide a contradictory rental date");
assert.equal(selectGafferCancellationBooking([sonyRental], "Can I cancel my Sony FX3 rental from 7 November 2026 to 7 November 2027?"), null,
  "a matching date must not hide a contradictory year for the same rental");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "Can you check my Sony FX3 rental?" },
  { role: "assistant", content: "I found the rental." },
  { role: "user", content: "Can I cancel the rental on 19 November?" },
]), null, "an unknown newly specified date must not inherit an earlier rental");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "Can you check my Sony FX3 rental?" },
  { role: "assistant", content: "I found the rental." },
  { role: "user", content: "Can I extend it until 12 November?" },
]), sonyRental, "a requested extension end date does not select another rental ending on that date");
for (const request of ["Can I extend it until the 12th November?", "Can I move it to the 12th November?"]) {
  assert.equal(selectGafferRenterBooking([sonyRental, secondSonyRental, canonRental], [
    { role: "user", content: "Can you check my Sony FX3 rental on 7 November?" },
    { role: "assistant", content: "I found the rental." },
    { role: "user", content: request },
  ]), sonyRental, `a destination date must not switch rentals: ${request}`);
}
assert.equal(selectGafferCancellationBooking([
  sonyRental,
  { lineItems: [{ title: "Canon RF 24-70mm F2.8 lens", start: "2026-11-07", end: "2026-11-09" }] },
], "Can I cancel my rental on 7 November?"), null, "a date shared by multiple rentals remains ambiguous");
assert.equal(selectGafferCancellationBooking([sonyRental], "Can I get a refund?"), sonyRental,
  "single-rental accounts keep the existing deterministic path");
assert.equal(selectGafferRenterBooking([sonyRental], [
  { role: "user", content: "Can you check delivery for my booking to SW1A 1AA?" },
]), sonyRental, "a delivery postcode must not be interpreted as an equipment model");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "Can you check delivery for my Sony FX3 rental to SW1A 1AA?" },
]), sonyRental, "a postcode must not mask an explicitly named rental model");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "Can you check delivery for my Sony FX3 rental to sw1a1aa?" },
]), sonyRental, "a lowercase postcode without a space also preserves model selection");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "Can you check delivery for my rental to SW1A 1AA?" },
]), null, "a postcode alone must not disambiguate multiple rentals");
assert.equal(selectGafferRenterBooking([sonyRental], [
  { role: "user", content: "Can you check delivery for my Sony FX6 rental to SW1A 1AA?" },
]), null, "stripping a postcode must not ignore a conflicting model");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "Can you check delivery for my Sony FX3 rental to SW1A 1AA?" },
  { role: "assistant", content: "I found that rental." },
  { role: "user", content: "And the return time?" },
]), sonyRental, "a postcode must not break the following turn's rental selection");
assert.equal(selectGafferCancellationBooking([sonyRental, canonRental], "Can I get a refund?"), null);
assert.equal(selectGafferRenterBooking([sonyRental], [
  { role: "user", content: "What is your general cancellation policy?" },
]), null, "a generic policy question must not inherit signed rental terms just because the account has one rental");
assert.equal(selectGafferRenterBooking([sonyRental], [
  { role: "user", content: "Can I get a refund for my rental?" },
]), sonyRental, "an explicit personal refund question still selects a sole rental");
const multiRentalFollowUp = [
  { role: "user", content: "Can you check the status of my Sony FX3 rental?" },
  { role: "assistant", content: "I found the rental." },
  { role: "user", content: "And the return time?" },
];
for (const question of ["What about the dates?", "How about the items?", "And what about the status?"]) {
  const thread = [...multiRentalFollowUp.slice(0, -1), { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `a natural detail follow-up retains rental facts: ${question}`);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], thread), sonyRental, `the follow-up keeps the previously selected rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `a standalone detail question cannot invent a rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([
    thread[0], { role: "assistant", content: "Your rental is active. I recommend the Sony FX6 as an alternative." }, thread[2],
  ]), false, `a follow-up after a recommendation does not reuse the earlier rental: ${question}`);
}
assert.equal(gafferNeedsRenterBookingContext(multiRentalFollowUp), true,
  "a short booking-detail fragment inherits only the immediately active rental topic");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], multiRentalFollowUp), sonyRental,
  "a multi-rental follow-up stays pinned to the renter's previously named booking");
const multiRentalItemsFollowUp = [
  { role: "user", content: "Can you check the status of my Sony FX3 rental?" },
  { role: "assistant", content: "I found the rental." },
  { role: "user", content: "And the items?" },
];
assert.equal(gafferNeedsRenterBookingContext(multiRentalItemsFollowUp), true,
  "a possessive item-list follow-up can inspect the selected rental contents");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], multiRentalItemsFollowUp), sonyRental,
  "a renter's item-list follow-up remains tied to the previously named booking");
const multiRentalCancellationFollowUp = [
  { role: "user", content: "Can you check the status of my Sony FX3 rental?" },
  { role: "assistant", content: "I found the rental." },
  { role: "user", content: "Can I get a refund for that?" },
];
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], multiRentalCancellationFollowUp), sonyRental,
  "a later booking question can use the last uniquely identified rental without guessing among other rentals");
const rescheduleFollowUp = [
  { role: "user", content: "Can you check my Sony FX3 rental?" },
  { role: "assistant", content: "I found that rental." },
  { role: "user", content: "I'd like to change the return time." },
];
assert.equal(gafferNeedsRenterBookingContext(rescheduleFollowUp), true, "a natural multi-turn rescheduling request retains booking context");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], rescheduleFollowUp), sonyRental);
for (const question of ['Can I collect an hour earlier?', 'Could we pick up a little later?', 'Can I drop off a bit earlier?']) {
  const thread = [...rescheduleFollowUp.slice(0, 2), { role: 'user', content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `${question}: retain the booking context`);
  assert.equal(selectGafferRenterBooking([sonyRental, canonRental], thread), sonyRental, `${question}: use only the selected booking`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: 'user', content: question }]), false, `${question}: never infer a booking without context`);
  assert.equal(gafferNeedsRenterBookingContext([
    { role: 'user', content: 'Can you check my Sony FX3 rental?' },
    { role: 'assistant', content: 'Your rental is booked. Would you like recommendations for another camera instead?' },
    { role: 'user', content: question },
  ]), false, `${question}: an intervening recommendation must not reuse stale private booking details`);
}
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "I'd like to change the return time." }]), false,
  "a context-free follow-up does not itself authorize selecting a rental");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], [
  { role: "user", content: "Can you check my Sony FX3 rental?" },
  { role: "assistant", content: "I found that rental." },
  { role: "user", content: "Can I get a refund for the Sony FX3 rental on 12 November?" },
]), null, "conflicting current item and date references must not inherit a previously selected rental");
assert.equal(selectGafferRenterBooking([
  sonyRental,
  { lineItems: [{ title: "Sony FX3 cinema camera", start: "2026-12-07", end: "2026-12-08" }] },
], [
  { role: "user", content: "Can you check my rental on 7 November?" },
  { role: "assistant", content: "I found that rental." },
  { role: "user", content: "Can I get a refund for my Sony FX3 rental?" },
]), null, "an explicitly named item shared by multiple rentals must not inherit the previously selected date");
const multiRentalPriceFollowUp = [
  { role: "user", content: "Can you check my Sony FX3 rental?" },
  { role: "assistant", content: "I found that rental." },
  { role: "user", content: "What did that cost?" },
];
for (const question of ["Can I add an item?", "Can I swap a lens?", "Please remove an accessory", "Could you replace the camera?"]) {
  const thread = [
    { role: "user", content: "When is my DBC-ABCDEFGH rental due back?" },
    { role: "assistant", content: "Your rental is due back tomorrow." },
    { role: "user", content: question },
  ];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `equipment changes need the active rental: ${question}`);
  assert.equal(selectGafferRenterBooking([refFirst, refSecond], thread), refFirst, `equipment changes retain the selected rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: question }]), false, `an isolated equipment question cannot choose a rental: ${question}`);
  assert.equal(gafferNeedsRenterBookingContext([thread[0], { role: "assistant", content: "Your rental is confirmed. I recommend a Canon R5 instead." }, thread[2]]), false, `a new recommendation does not inherit the rental: ${question}`);
}
const multiSentenceBookingFollowUp = [
  { role: "user", content: "Can you check my Sony FX3 rental?" },
  { role: "assistant", content: "Your rental is confirmed. Your payment was successful." },
  { role: "user", content: "And the return time?" },
];
assert.equal(gafferNeedsRenterBookingContext(multiSentenceBookingFollowUp), true, "a payment-status sentence does not switch away from the customer's rental");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], multiSentenceBookingFollowUp), sonyRental, "the return question remains tied to the named rental");
const twoRentalReply = [
  { role: "user", content: "Can you check my Sony FX3 rental?" },
  { role: "assistant", content: "Your Sony FX3 rental is confirmed. Your Canon 24-70mm rental is also confirmed." },
  { role: "user", content: "And the return time?" },
];
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], twoRentalReply), null, "a follow-up after discussing two different rentals must not guess which one");
const fx3PricedRental = {
  ...sonyRental,
  at: 2,
  total: 125,
  depositAmount: 0,
  subtotal: 140,
  discount: 10,
  creditApplied: 20,
  membershipCreditApplied: 5,
  deliveryFee: 15,
  fulfilment: "delivery",
  deliveryLegs: "one_way",
  lineItems: [{ ...sonyRental.lineItems[0], lineTotal: 140, qty: 1 }],
};
const canonPricedRental = {
  ...canonRental,
  at: 1,
  total: 240,
  subtotal: 240,
  lineItems: [{ ...canonRental.lineItems[0], lineTotal: 240, qty: 1 }],
};
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "How much did I pay for my rental?" }]), true,
  "first-person price questions load the renter's own booking facts");
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What did my rental cost?" }]), true,
  "natural cost wording is treated as a personal booking question");
assert.equal(gafferNeedsRenterBookingContext(multiRentalPriceFollowUp), true,
  "a multi-turn cost follow-up stays in the authenticated booking context");
for (const question of ["And how much did I pay?", "How much have I paid?", "How much have we spent?", "And the price?", "What was the total?", "What about the total?", "And what about the price?"]) {
  const thread = [...multiRentalPriceFollowUp.slice(0, -1), { role: "user", content: question }];
  assert.equal(gafferNeedsRenterBookingContext(thread), true, `booking price follow-up keeps context: ${question}`);
  assert.equal(selectGafferRenterBooking([fx3PricedRental, canonPricedRental], thread), fx3PricedRental,
    `booking price follow-up selects the previously identified rental: ${question}`);
}
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "How much have I paid?" }]), false,
  "a standalone payment question must not select a rental without context");
assert.equal(gafferNeedsRenterBookingContext([
  ...multiRentalPriceFollowUp.slice(0, -1),
  { role: "assistant", content: "Your rental is active. I recommend a Sony FX6 instead." },
  { role: "user", content: "How much have I paid?" },
]), false, "a changed topic cannot revive earlier rental facts for a payment follow-up");
assert.equal(gafferNeedsRenterBookingContext([
  ...multiRentalPriceFollowUp.slice(0, -1),
  { role: "assistant", content: "Your rental is active. I can recommend a Sony FX6 instead." },
  { role: "user", content: "What about the price?" },
]), false, "a price follow-up about a newly recommended item must not inherit the earlier rental");
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "And how much did I pay?" }]), false,
  "a price follow-up cannot invent an earlier rental context");
assert.equal(gafferNeedsRenterBookingContext([
  ...multiRentalPriceFollowUp.slice(0, -1),
  { role: "user", content: "What lens suits an interview?" },
  { role: "assistant", content: "A portrait lens may help." },
  { role: "user", content: "And the price?" },
]), false, "a price follow-up after a topic switch must not reuse old rental details");
const selectedFx3 = selectGafferRenterBooking([fx3PricedRental, canonPricedRental], multiRentalPriceFollowUp);
assert.equal(selectedFx3, fx3PricedRental,
  "the named rental is selected before building price facts for a deictic follow-up");
const selectedFx3Facts = buildGafferRenterBookingFacts([selectedFx3])[0];
const {gafferRecordedRentalAmount}=load('shared/gafferBookingContext.ts');
assert.equal(gafferRecordedRentalAmount(120,20),100,'refundable cash security is not part of the rental figure');
assert.equal(gafferRecordedRentalAmount(150,0),150,'a saved-card authorization is not subtracted as cash security');
for (const [total,security] of [[120,undefined],[20,21],[120,0.001],[Infinity,0],[-1,0]])
  assert.equal(gafferRecordedRentalAmount(total,security),null,'unknown or inconsistent security fails closed');
assert.match(buildGafferRenterBookingFacts([{...fx3PricedRental,total:145,depositAmount:20}])[0],/Recorded booking figure excluding refundable security: £125\.00.*not the original checkout total, an outstanding balance, or proof of payment/,'later changes cannot be described as an original checkout or cash settlement');
assert.match(selectedFx3Facts, /Sony FX3.*listed rental line amount £140\.00/,
  "the actual item's saved rental line amount is provided rather than an inferred price");
assert.match(selectedFx3Facts, /Recorded booking figure excluding refundable security: £125\.00/,
  "the renter receives the recorded amount with refundable security excluded");
assert.match(selectedFx3Facts, /listed subtotal £140\.00; discounts £10\.00; delivery fee £15\.00; checkout credit applied £20\.00 \(including £5\.00 plan credit\)/,
  "the booking facts explain price components without conflating delivery or plan credit");
assert.match(selectedFx3Facts, /may include later rental changes before their credit adjustments.*not the original checkout total, an outstanding balance, or proof of payment/,
  "price facts cannot be misrepresented as a capture, bank posting or refund balance");
assert.doesNotMatch(selectedFx3Facts, /Canon|£240\.00/,
  "a price follow-up never exposes another rental's line amount or checkout total");
assert.match(buildGafferRenterBookingFacts([{ status: "confirmed", lineItems: [{ title: "No price camera" }] }])[0],
  /recorded rental figure excluding refundable security is unavailable.*do not estimate/,
  "missing saved prices are described as unavailable rather than fabricated");
const invalidPriceFacts = buildGafferRenterBookingFacts([{
  total: -1,
  subtotal: Number.NaN,
  lineItems: [{ title: "Invalid-price lens", lineTotal: Number.POSITIVE_INFINITY }],
}])[0];
assert.match(invalidPriceFacts, /recorded rental figure excluding refundable security is unavailable/);
assert.doesNotMatch(invalidPriceFacts, /£/,
  "invalid monetary fields never leak as a fabricated rental price");
const staleRentalFollowUp = [
  { role: "user", content: "Can you check the status of my Sony FX3 rental?" },
  { role: "assistant", content: "I found the rental." },
  { role: "user", content: "What lens would suit an interview shoot?" },
  { role: "assistant", content: "A fast portrait lens may help." },
  { role: "user", content: "And the return time?" },
];
assert.equal(gafferNeedsRenterBookingContext(staleRentalFollowUp), false,
  "a new gear topic prevents old booking facts from leaking into a later ambiguous follow-up");
assert.equal(selectGafferRenterBooking([sonyRental, canonRental], staleRentalFollowUp), null,
  "a follow-up after a topic switch does not silently select an older rental");
assert.equal(gafferNeedsRenterBookingContext([
  { role: "user", content: "Can you check the status of my Sony FX3 rental?" },
  { role: "assistant", content: "I found the rental." },
  { role: "user", content: "Items for rent?" },
]), false, "a general inventory fragment does not inherit private rental facts");

const studioMembership = buildGafferMembershipContext({
  membershipActive: true,
  membershipTier: "studio",
  membershipStatus: "active",
  membershipPaidThrough: Date.UTC(2026, 11, 1),
  membershipCancelAtPeriodEnd: true,
  loyaltyEligible: true,
  loyaltyLevel: 2,
  loyaltyPercent: 4,
  loyaltyCompleted: 2,
  loyaltyAdminAssigned: false,
});
assert.equal(studioMembership.active, true);
assert.equal(studioMembership.rentalBenefitsActive, false, "an active plan without a clean returned rental does not grant rental perks");
const paidPlan = { membershipActive: true, membershipTier: "pro", membershipStatus: "active", membershipHasBillingSubscription: true,
  membershipPaidThrough: Date.now() + 86400000, membershipFirstCleanRentalCompletedAt: Date.now() - 86400000 };
assert.equal(buildGafferMembershipContext(paidPlan).weekendDealsActive, true, "paid eligible Pro receives weekend deals");
assert.equal(buildGafferMembershipContext({ ...paidPlan, membershipAdminGranted: true }).weekendDealsActive, false,
  "admin membership grants do not imply paid-subscription weekend deals");
assert.equal(buildGafferMembershipContext({ ...paidPlan, membershipIsCollectiveComp: true }).weekendDealsActive, false,
  "complimentary plans do not imply paid-subscription weekend deals");
assert.equal(buildGafferMembershipContext({ ...paidPlan, membershipPaidThrough: Date.now() - 1 }).weekendDealsActive, false,
  "expired billing cannot grant weekend deals");
assert.equal(buildGafferMembershipContext({membershipActive:true,membershipTier:'pro',membershipStatus:'trialing',membershipTrialEnd:Date.now()+86400000,membershipHasBillingSubscription:true,membershipFirstCleanRentalCompletedAt:Date.now()-86400000}).rentalBenefitsActive, false, "a returning renter's unpaid trial cannot be described as granting rental perks");
assert.equal(studioMembership.tier.name, "Studio");
assert.equal(studioMembership.tier.monthlyRentalCredit, 128.7);
assert.equal(studioMembership.tier.includesMonthlyLondonDelivery, true);
assert.equal(studioMembership.cancelsAtPeriodEnd, true);
assert.deepEqual(studioMembership.encore, { level: 2, percent: 4, assigned: false, completed: 2 }, "Gaffer receives earned Encore progress separately from benefit access");
assert.deepEqual(buildGafferMembershipContext({ membershipActive: false, loyaltyEligible: true, loyaltyLevel: 3, loyaltyPercent: 10, loyaltyCompleted: 0, loyaltyAdminAssigned: true }).encore,
  { level: 3, percent: 10, assigned: true, completed: 0 }, "Gaffer identifies an immediate admin-assigned benefit without describing it as earned progress");
assert.equal(studioMembership.trialEnds, null, "an absent trial date is not invented");
assert.equal(buildGafferMembershipContext({ membershipActive: false, membershipTier: "studio" }).tier, null,
  "an inactive account never inherits tier entitlements from a stale tier key");
assert.equal(buildGafferMembershipContext({ membershipTier: "studio" }), null,
  "unknown membership activity is not promoted to an entitlement");
assert.equal(buildGafferMembershipContext({ membershipActive: true, membershipTier: "not-a-plan" }).tier, null,
  "an unknown plan cannot create guessed benefits");
assert.equal(buildGafferMembershipContext({ membershipActive: false, loyaltyEligible: false, loyaltyLevel: 0, loyaltyPercent: 0 }).encore, null,
  "an ineligible first-time account has no Encore entitlement");
assert.equal(buildGafferMembershipContext({ membershipActive: false, loyaltyEligible: true, loyaltyLevel: 2, loyaltyPercent: 10 }).encore, null,
  "a mismatched Encore percentage is not presented as a real entitlement");

const oneWayDeliveryFacts = buildGafferRenterBookingFacts([{
  status: "confirmed",
  idVerifyStatus: "verified",
  verificationExpiresAt: Date.now() + 86400000,
  fulfilment: "delivery",
  deliveryLegs: "one_way",
  deliveryFee: 25.5,
  address: "PRIVATE DELIVERY ADDRESS",
  lineItems: [{ title: "Sony FX3", start: "2026-11-21", end: "2026-11-22" }],
}]);
assert.match(oneWayDeliveryFacts[0], /Fulfilment: delivery \(one way\); recorded delivery fee £25\.50/);
assert.doesNotMatch(oneWayDeliveryFacts[0], /PRIVATE DELIVERY ADDRESS/,
  "delivery context includes the selected leg and stored fee, never the customer's private address");
const roundTripDeliveryFacts = buildGafferRenterBookingFacts([{
  status: "confirmed",
  fulfilment: "delivery",
  deliveryLegs: "round_trip",
  lineItems: [{ title: "Sony FX3", start: "2026-11-21", end: "2026-11-22" }],
}]);
assert.match(roundTripDeliveryFacts[0], /Fulfilment: delivery \(delivery and collection\)/,
  "an explicitly recorded round trip is described accurately");
for (const deliveryLegs of [undefined, "unknown"]) {
  const unknownDeliveryFacts = buildGafferRenterBookingFacts([{
    status: "confirmed",
    fulfilment: "delivery",
    deliveryLegs,
    lineItems: [{ title: "Sony FX3", start: "2026-11-21", end: "2026-11-22" }],
  }]);
  assert.match(unknownDeliveryFacts[0], /Fulfilment: delivery \(leg not recorded\)/,
    "missing or invalid delivery-leg data is not silently described as round trip");
  assert.doesNotMatch(unknownDeliveryFacts[0], /delivery and collection/);
}
const authorizedUnknownDeliveryFacts = buildGafferRenterBookingFacts([{
  ...fullyApprovedRental,
  fulfilment: "delivery",
  deliveryLegs: undefined,
  handoverDetails: { pickupAddress: "PRIVATE DELIVERY ADDRESS", returnAddress: "PRIVATE DELIVERY ADDRESS", phone: "+44 7000 000000" },
}]).join("\n");
assert.match(authorizedUnknownDeliveryFacts, /Fulfilment: delivery \(leg not recorded\)/);
assert.match(authorizedUnknownDeliveryFacts, /return leg\/address not recorded/,
  "an authorized booking with no recorded delivery leg cannot imply a collection address");
assert.doesNotMatch(authorizedUnknownDeliveryFacts, /return collection address on file/,
  "a stored address is not proof that the booked service includes collection");
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "What delivery did I choose?" }]), true);
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "How much is delivery to my area?" }]), false,
  "general delivery questions do not pull unrelated personal rental facts");

assert.equal(renterFacts.length, 2);
assert.match(renterFacts[0], /awaiting verification and not confirmed/);
assert.match(renterFacts[0], /Sony FX3/);
assert.match(renterFacts[0], /2026-11-07 to 2026-11-08/);
assert.match(renterFacts[0], /pickup 10:00; due back 18:00/);
assert.match(renterFacts[0], /selected times, not confirmation/);
assert.match(renterFacts[0], /Verification state: in progress/);
assert.doesNotMatch(renterFacts.join("\n"), /private-internal-id|PRIVATE HOME ADDRESS|£200\.00/,
  "internal IDs, private addresses, and the separately stored security amount stay out of renter-facing Gaffer context");
assert.match(renterFacts[0], /Recorded booking figure excluding refundable security: £900\.00/,
  "the token-scoped renter may receive their recorded booking figure without calling it a payment");
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "Can you check my booking status?" }]), true);
assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content: "About my rental: Sony FX3 camera. Help me choose extra gear." }]), true);
for (const content of [
  "Am I still eligible for a refund?",
  "Would I qualify for account credit?",
  "Can I get a refund for this booking?",
]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content }]), true, `personal refund eligibility should load signed-in booking facts for: ${content}`);
}
for (const content of [
  "When do I need to return the kit?",
  "Which items am I currently renting?",
  "What gear are we hiring?",
  "What cameras do I have on hire?",
  "Which lenses do we have on rent?",
  "What time is my camera due back?",
  "Can I keep this until Friday?",
  "Can I keep the camera 3 more days?",
  "Can I hold the lens for two more nights?",
  "Can I keep my rental for one week?",
  "Can I extend this?",
  "What did I rent?",
  "When's pickup?",
  "Where do I collect?",
]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content }]), true, `booking context should be supplied for: ${content}`);
}
assert.equal(gafferNeedsRenterBookingContext([{ role: "assistant", content: "Your rental is confirmed." }]), false);
for (const content of [
  "What camera should I use for a night shoot?",
  "Which items are available to rent?",
  "What cameras do you have for hire?",
  "What gear is she renting?",
  "Do you rent extension cords?",
  "Can I extend my lens mount?",
  "Can you extend my lens mount by 2 days?",
  "What's the best return for this camera?",
  "What is the cancellation and refund policy?",
  "Would a renter qualify for a refund?",
]) {
  assert.equal(gafferNeedsRenterBookingContext([{ role: "user", content }]), false, `catalogue/general questions must not pull personal booking context: ${content}`);
}

const numericDates = buildGafferRenterBookingFacts([{
  status: "confirmed",
  idVerifyStatus: "verified",
  idVerificationSource: "didit",
  verificationProvider: "didit",
  idVerifiedAt: Date.now() - 1000,
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  handoverDetails: { pickupAddress: "Trafalgar Square" },
  verificationExpiresAt: Date.now() + 86400000,
  paidConfirmedAt: Date.now(),
  pickupTime: "10:00",
  returnTime: "17:00",
  lineItems: [
    { title: "Sony FX3", qty: 1, start: Date.UTC(2026, 10, 21), end: Date.UTC(2026, 10, 22), returnTime: "16:00" },
    { title: "Sony 24-70mm", qty: 1, start: Date.UTC(2026, 10, 21), end: Date.UTC(2026, 10, 22), returnTime: "17:00" },
  ],
}]);
assert.match(numericDates[0], /status confirmed/);
assert.match(numericDates[0], /2026-11-21 to 2026-11-22/, "the account API returns epoch-millisecond rental dates");
assert.match(numericDates[0], /Sony FX3 \(2026-11-21 to 2026-11-22; pickup 10:00; due back 16:00\)/);
assert.match(numericDates[0], /Sony 24-70mm \(2026-11-21 to 2026-11-22; pickup 10:00; due back 17:00\)/);
assert.match(numericDates[0], /Verification state: passed and current/);

const expiredVerification = buildGafferRenterBookingFacts([{
  status: "confirmed",
  idVerifyStatus: "verified",
  verificationExpiresAt: Date.now() - 1,
  lineItems: [{ title: "Sony FX3", qty: 1, start: Date.UTC(2026, 10, 21), end: Date.UTC(2026, 10, 22) }],
}]);
assert.match(expiredVerification[0], /not ready for collection/);
assert.match(expiredVerification[0], /provider approval evidence could not be confirmed/);
assert.doesNotMatch(expiredVerification[0], /status confirmed/);

const verificationFollowUp = [
  { role: "user", content: "Can you check the verification for my rental?" },
  { role: "assistant", content: "I'll check the saved result." },
  { role: "user", content: "Which document is still waiting?" },
];
assert.equal(gafferNeedsRenterBookingContext(verificationFollowUp), true,
  "a short verification follow-up retains the account-owned rental context from the earlier turn");
assert.equal(gafferNeedsRenterBookingContext([
  { role: "user", content: "Can you check my booking status?" },
  { role: "assistant", content: "I can help with the rental." },
  { role: "user", content: "What time is pickup?" },
]), true, "a specific pickup-time follow-up retains the earlier booking context");
const delayedBookingFollowUp = [
  { role: "user", content: "Can you check my booking status?" },
  { role: "assistant", content: "Your Sony FX3 rental is confirmed." },
  { role: "user", content: "Thanks, that helps." },
  { role: "assistant", content: "Glad to help." },
  { role: "user", content: "Makes sense." },
  { role: "assistant", content: "Anything else for your shoot?" },
  { role: "user", content: "One more thing." },
  { role: "assistant", content: "Sure." },
  { role: "user", content: "What time was that?" },
  { role: "assistant", content: "I can check that for you." },
  { role: "user", content: "And what time was that again?" },
];
assert.equal(gafferNeedsRenterBookingContext(delayedBookingFollowUp), true,
  "a deictic follow-up within the 12-message Gaffer context window retains the earlier account-owned booking facts");
assert.equal(gafferNeedsRenterBookingContext([
  { role: "assistant", content: "Your Sony FX3 rental is confirmed." },
  { role: "user", content: "What time was that?" },
]), false, "an ambiguous follow-up without an earlier renter booking question does not load personal booking facts");
assert.equal(gafferNeedsRenterBookingContext([
  ...delayedBookingFollowUp.slice(0, -1),
  { role: "user", content: "What camera should I use for a night shoot?" },
]), false, "an unrelated general gear question does not inherit a stale booking context");
const directGearTopicSwitch = [
  { role: "user", content: "Can you check my Sony FX3 booking status?" },
  { role: "assistant", content: "Your Sony FX3 rental is confirmed." },
  { role: "user", content: "What lens works best for a portrait interview?" },
];
assert.equal(gafferNeedsRenterBookingContext(directGearTopicSwitch), false,
  "a direct gear question after booking turns does not inherit personal booking facts");
assert.equal(gafferNeedsRenterBookingContext([
  ...directGearTopicSwitch,
  { role: "assistant", content: "Your booking includes a Sony FX3." },
]), false, "assistant-authored booking text cannot re-enable context after the renter switches topics");
assert.equal(gafferNeedsRenterBookingContext([
  { role: "user", content: "What lens works best for a portrait interview?" },
  { role: "assistant", content: "Your rental is confirmed." },
]), false, "assistant-authored booking claims do not create renter booking intent");
assert.equal(gafferNeedsRenterBookingContext([
  { role: "user", content: "Can you check my booking status?" },
  { role: "assistant", content: "Your booking is confirmed." },
]), true, "assistant replies do not erase the renter's latest booking request");
const partialDiditApproval = {
  status: "confirmed",
  idVerifyStatus: "verified",
  idVerificationSource: "didit",
  paidConfirmedAt: Date.now(),
  verificationExpiresAt: Date.now() + 86400000,
  verificationChecks: { identity: "approved", selfie: "approved", address: "waiting" },
  lineItems: [{ title: "Sony FX3", qty: 1, start: Date.UTC(2026, 10, 21), end: Date.UTC(2026, 10, 22) }],
};
const partialDiditFacts = buildGafferRenterBookingFacts([partialDiditApproval]);
assert.match(partialDiditFacts[0], /not ready for collection/,
  "an aggregate approved flag cannot clear a Didit rental while any required check is pending");
assert.match(partialDiditFacts[0], /Didit document checks: Photo ID: passed; Selfie and face match: passed; Proof of address: waiting for documents/,
  "the multi-turn account answer receives the precise pending document from token-scoped booking facts");
assert.doesNotMatch(partialDiditFacts[0], /Verification state: passed and current/);
assert.match(gafferBookingStatus(partialDiditApproval), /required Didit document checks are not all approved/,
  "rental-chat status matches the same handover check invariant");
assert.match(gafferBookingStatus({ ...partialDiditApproval, idVerificationSource: "manual" }), /not confirmed for handover/,
  "manual approval is not represented as confirmed while the shared manual approval gate is closed");
const confirmedRentalPastReuseExpiry = {
  status: "confirmed",
  idVerifyStatus: "verified",
  idVerificationSource: "didit",
  verificationProvider: "didit",
  paidConfirmedAt: Date.now(),
  idVerifiedAt: Date.now() - 91 * 86400000,
  verificationExpiresAt: Date.now() - 86400000,
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  lineItems: [{ start: Date.now() - 3 * 86400000, pickupTime: "12:00" }],
};
assert.match(gafferBookingStatus(confirmedRentalPastReuseExpiry), /not confirmed.*evidence could not be confirmed/i,
  "a confirmed but uncollected rental with expired approval must not be represented as ready for handover");
assert.match(gafferBookingStatus({ ...confirmedRentalPastReuseExpiry, status: "active", idVerifiedAt: Date.now() + 86400000 }), /recorded as active.*evidence needs checking/i,
  "an active status must not imply handover readiness if its approval evidence is invalid");
for (const booking of [
  { ...confirmedRentalPastReuseExpiry, status: "active", idVerifiedAt: Date.now() + 86400000 },
  { ...confirmedRentalPastReuseExpiry, status: "active", paidConfirmedAt: undefined },
  { ...confirmedRentalPastReuseExpiry, status: "active", verificationChecks: { identity: "approved", selfie: "approved", address: "pending" } },
]) {
  assert.match(buildGafferRenterBookingFacts([booking])[0], /status recorded as active, but payment or verification evidence needs checking/,
    "account and email context must not imply an active rental is ready without verified payment and identity evidence");
}
assert.match(buildGafferRenterBookingFacts([{ ...confirmedRentalPastReuseExpiry, status: "active" }])[0], /status active\./,
  "missing contact details must not falsely imply valid payment or identity evidence is unconfirmed");

const currentVerificationFromApprovalDate = buildGafferRenterBookingFacts([{
  status: "confirmed",
  idVerifyStatus: "verified",
  idVerificationSource: "didit",
  verificationProvider: "didit",
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  idVerifiedAt: Date.now() - 10 * 86400000,
  paidConfirmedAt: Date.now(),
  handoverDetails: { pickupAddress: "Trafalgar Square", returnAddress: "Trafalgar Square", phone: "+44 7000 000000" },
  lineItems: [{ title: "Verified camera", start: Date.now() + 2 * 86400000, pickupTime: "12:00", end: Date.now() + 3 * 86400000 }],
}]);
assert.match(currentVerificationFromApprovalDate[0], /Verification state: passed and current/,
  "Gaffer recognizes the same canonical 90-day window used for the verification badge when a stored expiry is absent");
assert.match(currentVerificationFromApprovalDate[0], /Approved handover details/,
  "current approval date can authorize sharing handover details after the normal payment and booking gates");
const expiredVerificationFromApprovalDate = buildGafferRenterBookingFacts([{
  status: "active",
  idVerifyStatus: "verified",
  idVerificationSource: "didit",
  verificationProvider: "didit",
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  idVerifiedAt: Date.now() - 91 * 86400000,
  verificationExpiresAt: Date.now() + 10 * 86400000,
  paidConfirmedAt: Date.now(),
  handoverDetails: { pickupAddress: "Trafalgar Square", returnAddress: "Trafalgar Square", phone: "+44 7000 000000" },
  lineItems: [{ title: "Renewal camera", start: Date.now() - 3 * 86400000, pickupTime: "12:00", end: Date.now() + 86400000 }],
}]);
assert.match(expiredVerificationFromApprovalDate[0], /passed for this rental; re-verification is required for future rentals/,
  "the expired account reuse badge does not invalidate an already-approved rental");
assert.match(expiredVerificationFromApprovalDate[0], /Approved handover details: pickup Trafalgar Square/,
  "an active rental retains only the handover details already authorized by the shared booking gate");
assert.match(expiredVerificationFromApprovalDate[0], /contact Leo \+44 7000 000000/);
assert.doesNotMatch(expiredVerificationFromApprovalDate[0], /not ready for collection/);
const expiredPassNewRental = buildGafferRenterBookingFacts([{
  status: "pending_verification",
  idVerifyStatus: "verified",
  idVerificationSource: "didit",
  verificationProvider: "didit",
  verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
  idVerifiedAt: Date.now() - 91 * 86400000,
  verificationExpiresAt: Date.now() - 1,
  paidConfirmedAt: Date.now(),
  lineItems: [{ title: "New rental camera", start: "2030-01-01", end: "2030-01-02" }],
}]);
assert.match(expiredPassNewRental[0], /previously passed but expired; re-verification is required/,
  "an expired reusable pass does not approve a new pending rental");
assert.doesNotMatch(expiredPassNewRental[0], /Approved handover details|contact Leo \+44/,
  "new rentals without a shared-gate handover projection keep exact details hidden");
const missingVerificationExpiry = buildGafferRenterBookingFacts([{
  status: "confirmed",
  idVerifyStatus: "verified",
  documentExpiresAt: Date.now() + 86400000,
  lineItems: [{ title: "Test lens", start: "2030-01-01", end: "2030-01-02" }],
}]);
assert.match(missingVerificationExpiry[0], /provider approval evidence could not be confirmed/);
assert.match(missingVerificationExpiry[0], /not ready for collection/);

for (const change of [
  { verificationProvider: undefined },
  { verificationProvider: "unknown" },
  { idVerificationSource: undefined },
  { idVerificationSource: "manual" },
  { idVerifiedAt: undefined },
  { idVerifiedAt: Date.now() + 86400000 },
]) {
  const facts = buildGafferRenterBookingFacts([{ ...fullyApprovedRental, ...change }])[0];
  assert.doesNotMatch(facts, /passed and current|Approved handover details|contact Leo/, `incomplete or future provenance cannot grant approval: ${JSON.stringify(change)}`);
}
const attestedUndatedRental = { ...fullyApprovedRental, idVerifiedAt: null, diditConfirmedUndatedApproval: true };
const undatedFacts = buildGafferRenterBookingFacts([attestedUndatedRental])[0];
assert.match(undatedFacts, /previously passed, but current validity could not be confirmed/);
assert.doesNotMatch(undatedFacts, /Approved handover details|contact Leo/, "an undated approval cannot establish validity at a future pickup");
const unattestedUndated = buildGafferRenterBookingFacts([{ ...attestedUndatedRental, diditConfirmedUndatedApproval: false }])[0];
assert.match(unattestedUndated, /provider approval evidence could not be confirmed/);
assert.doesNotMatch(unattestedUndated, /Approved handover details|contact Leo/, "a replay without the attestation cannot unlock handover");

const unverifiedConfirmation = buildGafferRenterBookingFacts([{
  status: "confirmed",
  idVerifyStatus: "required",
  lineItems: [{ title: "Sony FX3", qty: 1, start: Date.UTC(2026, 10, 21), end: Date.UTC(2026, 10, 22) }],
}]);
assert.match(unverifiedConfirmation[0], /not ready for collection/);
assert.doesNotMatch(unverifiedConfirmation[0], /status confirmed/);

assert.equal(buildGafferRenterBookingFacts(null).length, 0);

const gafferEngineSource = fs.readFileSync(path.join(__dirname, "../src/lib/gaffer.ts"), "utf8");
assert.match(gafferEngineSource, /if \(body\?\.token\)[\s\S]*?const bk: any = await c\.query\(api\.accounts\.myBookings/, "only a verified account token may load personal booking facts");
assert.match(gafferEngineSource, /selectGafferRenterBooking\(ctx\.renterBookings, history\)/, "site Gaffer keeps account-owned rental context on a uniquely selected multi-turn booking");
assert.match(gafferEngineSource, /const cancellationBooking = selectGafferRenterBooking\(ctx\.renterBookings, history\)/,
  "cancellation guidance uses the same safe multi-turn booking selection as ordinary renter answers");
assert.match(gafferEngineSource, /cancellationEligibilityRecovery\(cancellationQuestion, cancellationBooking/, "cancellation guidance uses only the selected rental's signed facts");
assert.match(gafferEngineSource, /ctx\.renterBookings = bookingContext/, "the selected booking context comes only from the token-scoped account query");
assert.match(gafferEngineSource, /cancellationEligibilityRecovery\(cancellationQuestion, cancellationBooking[\s\S]{0,2600}ctx\.renterBookings\.length\);/, "multi-rental eligibility checks ask which rental instead of selecting one implicitly");
assert.match(gafferEngineSource, /question does not identify a saved rental uniquely or its stated date does not match[\s\S]{0,320}ask for its item name or pickup date/, "unmatched or ambiguous rental questions are clarified before Gaffer answers about one rental");
assert.match(gafferEngineSource, /Do not assume the only saved rental is the one they mean when its date conflicts/, "even a single rental is not treated as a match for a conflicting date");
assert.match(gafferEngineSource, /ctx\.membershipContext = buildGafferMembershipContext\(me\)/, "membership facts come from the token-scoped account query");
assert.match(gafferEngineSource, /PERSONAL RENTAL PRICES:[^\n]*never sum them[^\n]*not proof of Stripe settlement/,
  "the live narration path distinguishes saved booking amounts from item totals and payment settlement");
assert.match(gafferEngineSource, /No verified membership snapshot is available/, "anonymous Gaffer conversations cannot infer membership entitlements");
assert.match(gafferEngineSource, /ctx\.memberPct > 0 \? ` Apply their \$\{ctx\.memberPct\}% gear discount only where the quote cards show it\./, "membership discounts are mentioned only when a quote card actually computes a positive discount");
assert.doesNotMatch(gafferEngineSource, /Apply their 0% gear discount/, "Gaffer never describes a zero-percent membership discount as an entitlement");
assert.match(gafferEngineSource, /Never call a rental confirmed or ready for collection if its facts say verification is required, in progress, under review, expired, or not ready for collection/);
for (const route of [
  "../src/app/api/bot/route.ts",
  "../src/app/api/email/inbound/route.ts",
  "../src/app/api/voice/route.ts",
]) {
  const routeSource = fs.readFileSync(path.join(__dirname, route), "utf8");
  assert.match(routeSource, /import \{[^}]*\bhandleChat\b[^}]*\} from ["']@\/lib\/gaffer["']/);
}
const botRouteSource = fs.readFileSync(path.join(__dirname, "../src/app/api/bot/route.ts"), "utf8");
assert.match(botRouteSource, /const out = await handleChat\(body, customerMemory \? \{ customerMemory \} : undefined\)/, "contact and signed-in site chat use the shared engine");
assert.match(botRouteSource, /customerMemory\.mine/, "site chat memory is loaded server-side from the session token");
assert.match(botRouteSource, /handleChat\(body, customerMemory \? \{ customerMemory \} : undefined\)/, "public site chat only adds server-resolved customer memory");
assert.doesNotMatch(botRouteSource, /handleChat\(body,\s*\{/, "public site chat cannot supply privileged email rental context");
assert.match(gafferEngineSource, /async function loadContext\(body: any, trustedEmailContext\?/);
assert.match(gafferEngineSource, /\(body\?\.channel === "email" \|\| body\?\.channel === "rental-planner"\) && trustedEmailContext\?\.booking/, "trusted booking context is accepted for email and the authenticated rental planner");
const accountSource = fs.readFileSync(path.join(__dirname, "../convex/accounts.ts"), "utf8");
assert.match(accountSource, /const cancellation = gafferCancellationFacts\(b, cancellationAssessedAt\)/, "account Gaffer facts use the signed cancellation calculation");
assert.match(accountSource, /deliveryLegs: b\.deliveryLegs \?\? null/, "the account-owned booking projection exposes the selected delivery leg to Gaffer");
const rentalChatSourceFile = fs.readFileSync(path.join(__dirname, "../convex/chat.ts"), "utf8");
assert.match(rentalChatSourceFile, /const cancellationFacts=gafferCancellationFacts\(booking,Date\.now\(\)\)/, "rental-chat Gaffer uses the same signed cancellation calculation");
assert.match(rentalChatSourceFile, /cancellation:\{fullRefundDays:cancellationDaysForBooking\(booking\),\.\.\.cancellationFacts/, "rental-chat Gaffer still receives its full cancellation record");
assert.match(rentalChatSourceFile, /membership: await gafferMembershipSnapshot\(ctx, account, includeEncore\)/, "rental chat obtains membership facts through the shared account snapshot");
assert.match(rentalChatSourceFile, /const accountFacts=await gafferAccountFacts\(ctx,acct,creditRows/, "rental context loads those facts for the account owning the conversation");
assert.match(rentalChatSourceFile, /recordedFee: typeof pick\.deliveryFee === "number"/, "rental-chat delivery facts use the server-recorded fee only");
assert.match(rentalChatSourceFile, /const listedRentalLineAmount = safeMoney\(li\.lineTotal\)/, "rental-chat Gaffer receives each item's saved line amount from the owned booking");
assert.match(rentalChatSourceFile, /recordedAmountExcludingSecurity:gafferRecordedRentalAmount\(pick\.total,pick\.depositAmount\)/, "rental-chat Gaffer removes refundable security from the recorded booking figure");
assert.match(rentalChatSourceFile, /deliveryLegs:\s*booking\.fulfilment==="delivery"\?\(booking\.deliveryLegs==="one_way"\?"one_way":booking\.deliveryLegs==="round_trip"\?"round_trip":null\):null/, "unfocused account-rental summaries preserve only explicitly recorded delivery legs");
assert.match(rentalChatSourceFile, /legs: pick\.deliveryLegs === "one_way" \? "one_way" : pick\.deliveryLegs === "round_trip" \? "round_trip" : null/, "focused rental context does not guess an unknown delivery leg");
const gafferContextProjection = rentalChatSourceFile.slice(
  rentalChatSourceFile.indexOf("export const _gafferContext"),
  rentalChatSourceFile.indexOf("export const _gafferVerificationAccess"),
);
assert.doesNotMatch(gafferContextProjection, /address:\s*pick\.address|deliveryAddress|pickupAddress:\s*pick\./,
  "the private delivery address is excluded from Gaffer's context projection");
const convexGafferSource = fs.readFileSync(path.join(__dirname, "../convex/gaffer.ts"), "utf8");
assert.match(convexGafferSource, /delivery leg not recorded/, "Gaffer is told when the saved delivery leg is unknown");
assert.match(convexGafferSource, /PERSONAL RENTAL PRICES:.*not the original checkout total, an outstanding balance, or proof of payment.*Never add line amounts/, "rental-chat Gaffer does not misstate the mutable booking figure as an original payment");
assert.match(convexGafferSource, /items:promptItems,rentalPrice:b\.rentalPrice,payment:b\.payment/, "the rental-chat narration receives its price breakdown without booked clocks");
assert.match(convexGafferSource, /No usage state is provided for a monthly delivery benefit/, "rental-chat Gaffer cannot assume a monthly delivery benefit remains unused");
assert.match(convexGafferSource, /recorded delivery fee £\$\{b\.delivery\.recordedFee\.toFixed\(2\)\}/, "rental-chat Gaffer uses only the fee recorded on that rental");
assert.match(convexGafferSource, /Never imply an unconfirmed delivery quote is priced or paid/, "a recorded fee never becomes an unsupported payment claim");
assert.match(convexGafferSource, /generated offer tile states its exact value, expiry and security treatment[\s\S]*?Do not infer that security funds are included or a card hold is released/, "Gaffer defers credit-offer security treatment to the policy-specific consent tile");
const emailRouteSource = fs.readFileSync(path.join(__dirname, "../src/app/api/email/inbound/route.ts"), "utf8");
assert.match(emailRouteSource, /api\.emailInbox\.resolveReplyKey/);
assert.match(emailRouteSource, /resolved\?\.ok && \(!message\.replyThreadId \|\| resolved\.threadId === message\.replyThreadId\)[\s\S]{0,120}replyCapabilityKey = candidateReplyKey/,
  "the inbound route only forwards a capability after matching its sender and thread");
assert.match(emailRouteSource, /replyThreadId && replyCapabilityKey/);
assert.match(emailRouteSource, /claim\.rentalContext \?\? null/);
assert.match(emailRouteSource, /handleChat\([\s\S]{0,400}claim\.rentalContext \?\? null/);
const voiceRouteSource = fs.readFileSync(path.join(__dirname, "../src/app/api/voice/route.ts"), "utf8");
assert.match(voiceRouteSource, /handleChat\(\{[\s\S]{0,600}channel: "email",[\s\S]{0,100}emailSubject: "Follow-up to your phone enquiry"/);
assert.doesNotMatch(voiceRouteSource, /api\.accounts\.myBookings/, "unauthenticated voice sessions never look up or disclose personal rentals");

const contactSource = fs.readFileSync(path.join(__dirname, "../src/components/gaffer/OpenGafferChat.tsx"), "utf8");
const chatSource = fs.readFileSync(path.join(__dirname, "../src/components/BotBubble.tsx"), "utf8");
assert.match(contactSource, /label: "Build a kit"/);
assert.match(contactSource, /label: "Check availability"/);
assert.match(contactSource, /label: "Get a rental quote"/);
assert.match(contactSource, /label: "Check my booking"/);
assert.match(contactSource, /openGaffer\(action\.prompt\)/);
assert.match(contactSource, /detail: \{ prompt \}/);
assert.match(chatSource, /detail\?\.prompt/);
assert.match(chatSource, /const restored = rentalDrafts\.current\.get\(nextRental\) \?\? \(draftAccountId \? readGafferWidgetDraft\(draftAccountId, nextRental\)\?\.text[\s\S]{0,800}if \(!restored\?\.trim\(\)\) \{\s*rentalDrafts\.current\.set\(nextRental, prompt\.trim\(\)\);\s*setText\(prompt\.trim\(\)\);/,
  "contact prompts seed only an empty draft for the selected conversation");
assert.match(chatSource, /rentalBookingId: rentalBookingId \?\? undefined/);
const rentalChatSource = fs.readFileSync(path.join(__dirname, "../src/components/rentals/RentalConversation.tsx"), "utf8");
assert.match(rentalChatSource, /detail: \{ prompt, bookingId, returnFocus \}/);

async function checkMembershipSnapshot() {
  const { gafferMembershipSnapshot } = load("convex/lib/gafferMembershipSnapshot.ts");
  const now = Date.now();
  // The recorded clean rental avoids a database lookup, while exercising the
  // same snapshot and canonical membership code used by rental chat.
  const paid = { membershipActive: true, membershipTier: "pro", membershipStatus: "active", stripeSubscriptionId: "sub_fixture", membershipHasBillingSubscription: true, membershipPaidThrough: now + 86400000, firstCleanRentalCompletedAt: now - 86400000 };
  const active = await gafferMembershipSnapshot({}, paid);
  assert.equal(active.active, true);
  assert.equal(active.tier.key, "pro");
  assert.equal(active.rentalBenefitsActive, true, "a paid plan with a clean rental grants rental benefits");
  assert.equal(active.weekendDealsActive, true, "eligible paid Pro grants weekend deals");
  const expired = await gafferMembershipSnapshot({}, { ...paid, membershipPaidThrough: now - 1 });
  assert.equal(expired.active, false, "expired Stripe membership is not described as active");
  assert.equal(expired.tier, null, "an expired account does not retain tier perks");
  assert.equal(expired.rentalBenefitsActive, false);
  assert.equal(expired.weekendDealsActive, false);
  const trial = await gafferMembershipSnapshot({}, { ...paid, membershipStatus: "trialing", membershipPaidThrough: undefined, membershipTrialEnd: now + 86400000 });
  assert.equal(trial.active, true, "a valid trial is still reported as active");
  assert.equal(trial.rentalBenefitsActive, false, "an unpaid trial does not claim paid rental benefits");
  assert.equal(trial.weekendDealsActive, false);
}
checkMembershipSnapshot().then(() => console.log("PASS Gaffer booking facts stay account-scoped and exclude payment/address/internal IDs; contact quick starts open editable, wired chat prompts."), error => { console.error(error); process.exitCode = 1; });
