const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, db, put, setMock, tables } = require("./lib/rentalTestHarness.cjs");
process.env.ADMIN_TOKEN = "rental-delivery-test-owner";

const source = file => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const adminPanelSource = source("src/components/admin/RentalDeliveryQuotePanel.tsx");
const rentalToolsSource = source("src/components/admin/RentalOrderTools.tsx");
const renterConversationSource = source("src/components/rentals/RentalConversation.tsx");
const renterApprovalSource = source("src/components/rentals/RentalDeliveryQuoteApproval.tsx");
const deliveryActionSource = source("convex/rentalDelivery.ts");
const scope = load("shared/deliveryScope.ts").DELIVERY_SCOPE_NOTE;
assert.match(scope, /transport only.*setup is not included/i, "delivery scope clearly excludes equipment setup");
for (const file of ["src/app/checkout/page.tsx", "src/app/legal/[slug]/page.tsx", "src/components/legal/LegalAlternate.tsx", "src/components/rentals/GafferDeliveryQuoteCard.tsx", "src/components/rentals/RentalDeliveryQuoteApproval.tsx"]) {
  assert.match(source(file), /DELIVERY_SCOPE_NOTE/, `${file} displays the delivery scope`);
}
assert.match(adminPanelSource, /api\.rentalDelivery\.createQuote/, "admins create delivery quotes through the server calculator");
assert.match(adminPanelSource, /value="one_way"/, "admins can quote one-way delivery");
assert.match(adminPanelSource, /value="round_trip"/, "admins can quote delivery and collection");
assert.match(adminPanelSource, /const deliveryAddress = addressDraft !== null && addressDraft\.bookingId === booking\._id && addressDraft\.sourceAddress === \(booking\.address \?\? ""\) && addressDraft\.requestId === approvedDeliveryRequest\?\._id/, "the quote address is keyed to the selected rental and request before effects run");
assert.match(adminPanelSource, /requestedAddress \?\? booking\.address \?\? ""/, "approved request addresses prefill the quote with a booking-address fallback");
assert.match(adminPanelSource, /useEffect\(\(\) => \{ setAddressDraft\(null\); \}, \[booking\._id, booking\.address\]\)/, "switching rentals resets the delivery address instead of leaking the prior renter's address");
assert.match(adminPanelSource, /requestRef\.current\?\.key === requestKey \? requestRef\.current\.id : crypto\.randomUUID\(\)/, "retrying an unchanged admin quote reuses its idempotency key instead of creating a second quote");
assert.match(adminPanelSource, /!booking\.activeItemSwapId/, "the admin quote control is disabled while an item swap is pending");
assert.match(adminPanelSource, /requestAllowsQuote = !latestDeliveryRequest \|\| latestDeliveryRequest\.status === "approved"/, "a typed renter request must be manually approved before its quote can be prepared");
assert.match(deliveryActionSource, /hasBlockingRentalOperation\(booking\)/, "the quote action uses the shared operation fence before calculating delivery");
assert.match(deliveryActionSource, /context\.deliveryRequest\.status !== "approved"/, "the server blocks a quote while the latest renter delivery request is pending or declined");
assert.match(deliveryActionSource, /renterHandoverDetailsReady\(booking\)/, "the quote action uses the shared paid, verified handover gate");
assert.match(rentalToolsSource, /<RentalDeliveryQuotePanel\s+token=\{token\}\s+booking=\{b\}\s*\/>/, "the quote control is available in the rental manager panel");
assert.match(renterConversationSource, /const deliveryQuoteId = !admin && bookingId && \(m\.sender === "system" \|\| m\.sender === "bot"\) && m\.meta\?\.kind === "delivery_quote" && typeof m\.meta\.quoteId === "string"/, "rental chat renders scoped system and Gaffer delivery quotes");
assert.match(renterConversationSource, /latestDeliveryQuoteMessages\.get\(deliveryQuoteId\) !== String\(m\._id\)/, "the current delivery card supersedes older copies of the same quote");
assert.match(renterApprovalSource, /checked=\{termsAccepted\}/, "renter must explicitly accept delivery terms");
assert.match(renterApprovalSource, /accepted:\s*true/, "terms acceptance is sent to the server before payment creation");
assert.match(renterApprovalSource, /quote\.deliveryLegs === "one_way"[\s\S]*?Return details are shown in your rental conversation/, "one-way renter copy points to the gated current return details");
assert.match(renterApprovalSource, /approvedStripeCheckoutUrl\(result\.url\)/, "the server-checked payment link must pass the approved Stripe URL check");
assert.match(renterApprovalSource, /data-testid="delivery-quote-payment-link"\s+onClick=\{[^\n]*?void proceed\(true\)/, "resuming checkout rechecks the provider before navigation");
assert.match(renterApprovalSource, /quote\.amountPence\s*\/\s*100/, "the renter sees the calculated amount");
assert.match(renterApprovalSource, /quote\.checkoutExpiresAt\s*\?\?\s*quote\.expiresAt/, "the renter UI uses Stripe's checkout expiry, not only the longer quote expiry");
assert.match(source("src/components/rentals/RenterRentalTools.tsx"), /data-testid="renter-delivery-request"/, "the renter can request one-way or round-trip delivery from rental controls");
assert.match(source("src/components/rentals/RentalRequestHistory.tsx"), /Approve request · quote separately/, "the admin sees that approving a delivery request does not create its quote");

const messages = [];
const queuedRentalSyncs = [];
setMock("./lib/rentalAccount", {
  accountForRental: async (_ctx, booking) => tables.get("accounts").find(account => booking.accountId ? account._id === booking.accountId : account.email === booking.guestEmail),
});
setMock("./lib/rentalChat", {
  accountForToken: async (_ctx, token) => tables.get("accounts").find(account => account.sessionToken === token) ?? null,
  ownedBooking: async (_ctx, account, bookingId) => {
    const booking = await db.get(bookingId);
    if (!booking || (booking.accountId ? booking.accountId !== account._id : booking.guestEmail !== account.email)) throw Error("This rental is not available to your account.");
    return booking;
  },
  postRentalMessage: async (ctx, message) => {
    messages.push(message);
    return await ctx.db.insert("messages", message);
  },
});
setMock("./lib/rmv2SyncQueue", { queueRmv2Sync: async (_ctx, bookingId) => { queuedRentalSyncs.push(bookingId); } });

const quoteMath = load("shared/rentalDeliveryQuote.ts");
assert.equal(quoteMath.deliveryLineItemLabel("one_way"), "One-way delivery", "Stripe describes one-way quotes without claiming a courier collection");
assert.equal(quoteMath.deliveryLineItemLabel("round_trip"), "Delivery & collection", "Stripe describes two-leg quotes accurately");
assert.equal(quoteMath.deliveryLineItemLabel(undefined), "Delivery & collection", "an omitted leg selection keeps the round-trip default");
assert.match(source("convex/checkout.ts"), /deliveryLineItemLabel\(a\.deliveryLegs\)/, "Stripe delivery line items use the selected leg label");
quoteMath.supportsDeliveryQuoteTerms = load("convex/lib/legacyDeliveryTerms.ts").supportsDeliveryQuoteTerms;
const agreement = load("shared/rentalAgreement.ts");
const memberDelivery = load("convex/lib/memberDelivery.ts");
const state = load("convex/rentalDeliveryState.ts");
const delivery = load("convex/rentalDelivery.ts");
const paymentSources = load("convex/lib/rentalPaymentSources.ts");
const checkoutProof = load("convex/lib/cleanCompletedRental.ts");
const reviewEligibility = load("convex/lib/reviewEligibility.ts");
const rmv2Sync = load("convex/rmv2_sync.ts");
const account = put("accounts", { email: "delivery-test@rental.invalid", blockedAt: null, sessionToken: "renter-session" });
const listing = put("listings", { title: "Camera kit", reviewedImageUrls: ["https://cdn.example.invalid/camera-reviewed.webp"], sourceImages: ["https://cdn.example.invalid/camera-old-import.webp"] });
const start = Math.floor(Date.now() / 86400000) * 86400000 + 2 * 86400000;
const scheduled = [];
const context = { db, scheduler: { runAfter: async (delay, target, args) => { scheduled.push({ delay, target, args }); } } };

async function testCheckoutDeliveryQuoteLegs() {
  const deliveryModule = load("convex/delivery.ts");
  const previousFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ result: { latitude: 51.5095, longitude: -0.1281, region: "London" } }) });
  try {
    const checkoutDeliveryContext = {
      runQuery: async (reference, args) => {
        if (reference === "settings.get") return { deliveryMaxKm: 30, deliveryMarginPct: 10 };
        if (reference === "delivery.specsFor") return await deliveryModule.specsFor.handler(context, args);
        throw Error(`unexpected delivery quote query ${reference}`);
      },
    };
    const groups = [{ start, end: start + 86400000, listingIds: [listing._id] }];
    const defaultQuote = await deliveryModule.quote.handler(checkoutDeliveryContext, { postcode: "SW1A 1AA", groups });
    const oneWayQuote = await deliveryModule.quote.handler(checkoutDeliveryContext, { postcode: "SW1A 1AA", groups, deliveryLegs: "one_way" });
    assert.equal(defaultQuote.deliveryLegs, "round_trip", "legacy checkout callers default to courier delivery and collection");
    assert.equal(oneWayQuote.deliveryLegs, "one_way");
    assert.equal(oneWayQuote.groups[0].fee, oneWayQuote.groups[0].oneWayFee, "one-way checkout quotes charge only one courier leg");
    assert.equal(defaultQuote.groups[0].fee, defaultQuote.groups[0].roundTripFee, "round-trip checkout quotes preserve both courier legs");
    assert(oneWayQuote.fee < defaultQuote.fee, "a one-way checkout quote is lower than the same round-trip quote");

    global.fetch = async (_url, { signal }) => {
      assert(signal instanceof AbortSignal, "Every postcode request has a bounded timeout");
      return new Response(null, { status: 404 });
    };
    const missing = await deliveryModule.quote.handler(checkoutDeliveryContext, { postcode: "SW1A 1AA", groups });
    assert.deepEqual(missing, { ok: false, reason: "We couldn't find that postcode" });
    for (const status of [429, 503]) {
      global.fetch = async () => new Response(null, { status });
      const unavailable = await deliveryModule.quote.handler(checkoutDeliveryContext, { postcode: "SW1A 1AA", groups });
      assert.deepEqual(unavailable, { ok: false, retryable: true, reason: "Postcode lookup is temporarily unavailable. Try again or choose pickup." });
    }
    global.fetch = async () => { throw new DOMException("Provider timed out", "TimeoutError"); };
    const timeout = await deliveryModule.quote.handler(checkoutDeliveryContext, { postcode: "SW1A 1AA", groups });
    assert.deepEqual(timeout, { ok: false, retryable: true, reason: "Postcode lookup is temporarily unavailable. Try again or choose pickup." });
  } finally {
    global.fetch = previousFetch;
  }
}

assert.equal(quoteMath.deliveryAmountPence([{ oneWayFee: 22, roundTripFee: 44 }, { oneWayFee: 33, roundTripFee: 66 }], "round_trip"), 11000);
assert.equal(quoteMath.deliveryAmountPence([{ oneWayFee: 22, roundTripFee: 44 }], "one_way"), 2200);
assert.throws(() => quoteMath.deliveryAmountPence([{ oneWayFee: NaN, roundTripFee: 44 }], "one_way"), /unavailable/i);
assert.equal(quoteMath.deliveryDiscountPence(4400, 15), 660);
const oneWayTerms = quoteMath.deliveryQuoteTerms(agreement.DELIVERY_ACCEPTANCE_TEXT, "one_way");
const roundTripTerms = quoteMath.deliveryQuoteTerms(agreement.DELIVERY_ACCEPTANCE_TEXT, "round_trip");
assert.match(oneWayTerms, /Trafalgar Square/i);
assert.match(oneWayTerms, /exact meeting point after payment, verification and booking confirmation/i);
assert.doesNotMatch(oneWayTerms, /Waterstones|Grand Building|WC2N 5EJ/i, "checkout quote terms do not disclose the exact handover point before booking confirmation");
assert.doesNotMatch(roundTripTerms, /Waterstones|Trafalgar Square/i, "courier collection quotes do not imply an in-person return leg");
assert.match(roundTripTerms, /courier collection/);
assert.equal(quoteMath.deliveryQuoteTermsVersion("delivery-v2"), "delivery-v2+2026-11-chat-delivery-v4");
for (const [leg, originalLegText] of [
  ["one_way", "This quote covers delivery to your address only. Return the equipment at the agreed time in Trafalgar Square. We will share the exact meeting point after payment, verification and booking confirmation."],
  ["round_trip", "This quote covers courier delivery to your address and courier collection at the agreed return time."],
  ["collection_only", "This quote covers courier collection from your existing delivery address at the agreed return time. Your existing delivery remains unchanged."],
]) {
  const current = quoteMath.deliveryQuoteTerms(agreement.DELIVERY_ACCEPTANCE_TEXT, leg);
  const original = `${agreement.DELIVERY_ACCEPTANCE_TEXT} ${originalLegText}`;
  assert.match(current, /Equipment setup is not included\./);
  assert(quoteMath.supportsDeliveryQuoteTerms("2026-10-delivery-v2", agreement.DELIVERY_ACCEPTANCE_TEXT, "2026-10-delivery-v2+2026-11-chat-delivery-v3", original, leg), "previously issued v3 terms remain valid unchanged");
  assert(!quoteMath.supportsDeliveryQuoteTerms("2026-10-delivery-v2", agreement.DELIVERY_ACCEPTANCE_TEXT, quoteMath.deliveryQuoteTermsVersion("2026-10-delivery-v2"), original, leg), "new quotes require the no-setup wording");
  assert(!quoteMath.supportsDeliveryQuoteTerms("2026-10-delivery-v2", agreement.DELIVERY_ACCEPTANCE_TEXT, "2026-10-delivery-v2+2026-11-chat-delivery-v3", `${original} altered`, leg), "historical terms cannot be modified");
}
assert(quoteMath.supportsDeliveryQuoteTerms("2026-10-delivery-v2", agreement.DELIVERY_ACCEPTANCE_TEXT, quoteMath.deliveryQuoteTermsVersion("2026-10-delivery-v2"), oneWayTerms, "one_way"), "new one-way terms are accepted for the correct delivery leg");
assert(quoteMath.supportsDeliveryQuoteTerms("2026-10-delivery-v2", agreement.DELIVERY_ACCEPTANCE_TEXT, "2026-10-delivery-v2+2026-11-chat-delivery-v2", `${agreement.DELIVERY_ACCEPTANCE_TEXT} This quote covers delivery to your address only. You must return the equipment at the agreed return time to The Grand Building, Trafalgar Square, London, WC2N 5EJ. Please meet us at the confirmed time outside the Waterstones bookstore in Trafalgar Square.`, "one_way"), "previously issued v2 agreements remain valid without rewriting their exact accepted wording");
assert(quoteMath.supportsDeliveryQuoteTerms("2026-10-delivery-v2", agreement.DELIVERY_ACCEPTANCE_TEXT, "2026-10-delivery-v2+2026-11-chat-delivery-v1", `${agreement.DELIVERY_ACCEPTANCE_TEXT} This quote covers delivery to your address only. Return the equipment at the agreed time in Trafalgar Square. The exact meeting point is shared after payment, verification and booking confirmation.`, "one_way"), "previously issued one-way terms remain acceptable without being rewritten");
assert(quoteMath.supportsDeliveryQuoteTerms("2026-10-delivery-v2", agreement.DELIVERY_ACCEPTANCE_TEXT, "2026-10-delivery-v2+2026-11-chat-delivery-v1", `${agreement.DELIVERY_ACCEPTANCE_TEXT} This quote covers delivery to your address only. You must return the equipment at the agreed return time to The Grand Building, Trafalgar Square, London, WC2N 5EJ. Please meet us outside the Waterstones bookstore at Trafalgar Square at the confirmed time.`, "one_way"), "checked-in v1 wording also remains valid when already issued");
assert(!quoteMath.supportsDeliveryQuoteTerms("2026-10-delivery-v2", agreement.DELIVERY_ACCEPTANCE_TEXT, quoteMath.deliveryQuoteTermsVersion("2026-10-delivery-v2"), roundTripTerms, "one_way"), "terms cannot be accepted under a different delivery leg");

function makeBooking(owner = account) {
  return put("bookings", {
    accountId: owner._id,
    guestEmail: owner.email,
    status: "confirmed",
    idVerifyStatus: "verified",
    verificationProvider: "didit",
    idVerificationSource: "didit",
    idVerifiedAt: Date.now(),
    verificationChecks: { identity: "approved", selfie: "approved", address: "approved" },
    paidConfirmedAt: Date.now(),
    pickupTime: "09:00",
    returnTime: "18:00",
    fulfilment: "pickup",
    address: "",
    deliveryFee: 0,
    total: 100,
    rentalPaidPence: 10000,
    lineItems: [{ listingId: listing._id, title: "Camera kit", start, end: start + 86400000, qty: 1, lineTotal: 100 }],
  });
}

async function prepare(booking, requestId, legs = "one_way", overrides = {}) {
  return await state.prepareQuote.handler(context, {
    token: process.env.ADMIN_TOKEN,
    expectedAccountId: booking.accountId,
    bookingId: booking._id,
    expectedSourceAddress: booking.address ?? "",
    requestId,
    deliveryLegs: legs,
    deliveryAddress: "10 Example Street, London, WC2N 5EJ",
    postcode: "WC2N 5EJ",
    baseAmountPence: 4400,
    discountPence: 0,
    amountPence: 4400,
    isStudioBenefit: false,
    termsVersion: quoteMath.deliveryQuoteTermsVersion("2026-10-delivery-v2"),
    termsText: quoteMath.deliveryQuoteTerms(agreement.DELIVERY_ACCEPTANCE_TEXT, legs),
    expectedFingerprint: quoteMath.rentalDeliveryBookingFingerprint(booking),
    expectedDeliveryRequestSnapshot: null,
    ...overrides,
  });
}

async function prepareStudio(booking, requestId) {
  return await state.prepareQuote.handler(context, {
    token: process.env.ADMIN_TOKEN,
    expectedAccountId: booking.accountId,
    bookingId: booking._id,
    expectedSourceAddress: booking.address ?? "",
    requestId,
    deliveryLegs: "one_way",
    deliveryAddress: "10 Example Street, London, WC2N 5EJ",
    postcode: "WC2N 5EJ",
    baseAmountPence: 4400,
    discountPence: 4400,
    amountPence: 0,
    membershipTier: "studio",
    benefitMonth: memberDelivery.londonMonth(),
    isStudioBenefit: true,
    termsVersion: quoteMath.deliveryQuoteTermsVersion("2026-10-delivery-v2"),
    termsText: quoteMath.deliveryQuoteTerms(agreement.DELIVERY_ACCEPTANCE_TEXT, "one_way"),
    expectedFingerprint: quoteMath.rentalDeliveryBookingFingerprint(booking),
    expectedDeliveryRequestSnapshot: null,
  });
}

function checkoutParams(quote) {
  const cardDuePence = quote.cardDuePence ?? quote.amountPence;
  const metadata = { rentalDeliveryQuoteId: String(quote._id) };
  if (quote.creditOptIn) {
    metadata.cardDuePence = String(cardDuePence);
    metadata.creditAppliedPence = String(quote.creditAppliedPence ?? 0);
  }
  return JSON.stringify({
    line_items: [{ quantity: 1, price_data: { unit_amount: cardDuePence } }],
    metadata,
  });
}

async function assertPendingSwapBlocksQuoteAction() {
  const booking = makeBooking();
  let deliveryPriceCalls = 0;
  const actionContext = {
    runMutation: async () => undefined,
    runQuery: async (ref, args) => ref === "rentalDeliveryState.retryQuote" ? state.retryQuote.handler(context, args) : ({ booking, account }),
    runAction: async () => { deliveryPriceCalls++; throw Error("delivery pricing should not run"); },
  };
  for (const field of ['cancellationDecision','returnDecision','activeAdditionId','activeDeliveryQuoteId','activeExtensionId','activePriceAdjustmentId','activeItemSwapId']) {
  booking[field] = 'pending-operation';
  await assert.rejects(delivery.createQuote.handler(actionContext, {
    token: process.env.ADMIN_TOKEN,
    expectedAccountId: account._id,
    bookingId: booking._id,
    expectedSourceAddress: booking.address ?? "",
    expectedBookingFingerprint: quoteMath.rentalDeliveryBookingFingerprint(booking),
    requestId: "pending-swap-delivery-quote",
    deliveryLegs: "one_way",
    deliveryAddress: "10 Example Street, London, WC2N 5EJ",
  }), /Only a paid, verified, confirmed rental with pickup selected/);
  assert.equal(deliveryPriceCalls, 0, "a pending swap is rejected before the delivery calculator is called");
  await assert.rejects(prepare(booking, "pending-swap-state-quote"), /Only a paid, verified, confirmed rental with pickup selected/);
  assert.equal((tables.get("rental_delivery_quotes") ?? []).some(row => row.bookingId === booking._id), false, "the authoritative quote state creates no quote while a swap is pending");
  delete booking[field];
  }
}

(async () => {
  const longHistoryBooking = makeBooking();
  const earlierOffer = await prepare(longHistoryBooking, "current-offer-before-history");
  for (let index = 0; index < 52; index++) put("rental_delivery_quotes", {
    ...earlierOffer, _id: undefined, requestId: `retired-delivery-offer-${index}`, status: "expired", expiresAt: Date.now() - 10_000,
  });
  const longHistory = await state.adminQuote.handler(context, { token: process.env.ADMIN_TOKEN, bookingId: longHistoryBooking._id });
  assert.equal(longHistory.quotes[0]._id, earlierOffer._id, "Staff can still see an open offer that predates the recent quote list");
  assert.equal(longHistory.lastClosedStatus, "expired");
  await assert.rejects(prepare(longHistoryBooking, "duplicate-after-history"), /already an active delivery quote/);
  await testCheckoutDeliveryQuoteLegs();
  await assertPendingSwapBlocksQuoteAction();

  const refundFencedBooking = makeBooking();
  const priorQuote = await prepare(refundFencedBooking, 'delivery-refund-prior-quote');
  const failedRefund = put('rental_refunds', {bookingId:refundFencedBooking._id,requestId:'delivery-failed-refund',amountPence:1000,status:'failed'});
  await assert.rejects(prepare(refundFencedBooking, 'delivery-refund-new-quote'), /refund before changing delivery/i, 'failed refunds fence new delivery quotes');
  assert.equal((await prepare(refundFencedBooking, 'delivery-refund-prior-quote'))._id, priorQuote._id, 'replaying an existing quote remains safe');
  await assert.rejects(state.accept.handler(context, {token:account.sessionToken,id:priorQuote._id,accepted:true}), /refund before changing delivery/i, 'an unaccepted quote cannot begin a new delivery settlement during refund reconciliation');
  await db.delete(failedRefund._id);

  const addressBooking = makeBooking();
  for (const [address, postcode] of [['10 Example Street, London, WC2N 5EJ', 'SW1A 1AA'], ['1 WC2N5EJ', 'WC2N 5EJ'], ['10 Example Street, London, XWC2N 5EJ', 'WC2N 5EJ'], ['10 Example Street, London WC2N 5EJ', 'WC2N 5EJ extra'], ['10 Example Street WC2N 5EJ or SW1A 1AA', 'WC2N 5EJ']]) {
    await assert.rejects(prepare(addressBooking, 'bad-address-request', 'one_way', { deliveryAddress: address, postcode }), /incomplete or invalid/i);
    assert.equal(await state.retryQuote.handler(context, { token: process.env.ADMIN_TOKEN, bookingId: addressBooking._id, requestId: 'bad-address-request', deliveryLegs: 'one_way', deliveryAddress: address, postcode }), null);
  }
  const addressRules = load('shared/deliveryPostcode.ts');
  for (const postcode of ['wc2n5ej', 'WC2N 5EJ', 'wc2n 5ej']) assert(addressRules.deliveryAddressMatchesPostcode('10 Example Street London WC2N 5EJ', postcode));
  assert(addressRules.deliveryAddressMatchesPostcode('10 Example Street WC2N 5EJ, London WC2N5EJ', 'wc2n 5ej'));
  assert(addressRules.deliveryAddressMatchesPostcode('10 Example Street, London WC2N\u00a0 5EJ', 'wc2n  5ej'), 'Pasted postcode spacing is normalized consistently');
  assert(!addressRules.deliveryAddressMatchesPostcode('10 Example Street WC2N  5EJ, London SW1A 1AA', 'WC2N 5EJ'), 'Conflicting postcodes still block the delivery address');
  const invalidOldBooking = makeBooking();
  const invalidOldQuote = await prepare(invalidOldBooking, 'legacy-invalid-unaccepted');
  invalidOldQuote.deliveryAddress = '10 Example Street WC2N 5EJ or SW1A 1AA';
  await assert.rejects(state.accept.handler(context, {token: account.sessionToken, id: invalidOldQuote._id, accepted: true}), /address needs review/i);
  const invalidOldArgs = {token: process.env.ADMIN_TOKEN, bookingId: invalidOldBooking._id, requestId: 'legacy-invalid-unaccepted', deliveryLegs: 'one_way', deliveryAddress: invalidOldQuote.deliveryAddress, postcode: invalidOldQuote.postcode};
  await assert.rejects(state.retryQuote.handler(context, invalidOldArgs), /create a fresh quote/i);
  await assert.rejects(prepare(invalidOldBooking, invalidOldArgs.requestId, 'one_way', {deliveryAddress:invalidOldArgs.deliveryAddress, postcode:invalidOldArgs.postcode}), /create a fresh quote/i);
  const invalidActionContext = {runMutation:async()=>undefined,runQuery:async(ref,args)=>ref==='rentalDeliveryState.retryQuote'?state.retryQuote.handler(context,args):ref==='rentalDeliveryState.bookingContext'?state.bookingContext.handler(context,args):Promise.reject(Error('Unexpected query')),runAction:async()=>{throw Error('Unexpected pricing');}};
  const {postcode:_invalidPostcode,...invalidActionArgs} = { ...invalidOldArgs, expectedAccountId: account._id, expectedSourceAddress: invalidOldBooking.address ?? "", expectedBookingFingerprint: quoteMath.rentalDeliveryBookingFingerprint(invalidOldBooking) };
  await assert.rejects(delivery.createQuote.handler(invalidActionContext, invalidActionArgs), /create a fresh quote/i);
  await assert.rejects(delivery.createQuote.handler(invalidActionContext, {...invalidActionArgs,requestId:"malformed-new-quote",deliveryAddress:"1 WC2N  5EJ"}), /full delivery address/i);
  await assert.rejects(delivery.createQuote.handler(invalidActionContext, {...invalidActionArgs,requestId:"conflicting-new-quote",deliveryAddress:"10 Example Street, WC2N 5EJ or SW1A 1AA"}), /one unambiguous UK postcode/i);
  assert.equal(invalidOldQuote.acceptedAt, undefined);
  const legacyAddressBooking = makeBooking();
  legacyAddressBooking.address = '1 Billing Street, London, SW1A 1AA';
  const legacyAddressQuote = await prepare(legacyAddressBooking, 'legacy-invalid-already-accepted');
  await state.accept.handler(context, {token: account.sessionToken, id: legacyAddressQuote._id, accepted: true});
  legacyAddressQuote.deliveryAddress = '10 Example Street WC2N 5EJ or SW1A 1AA';
  assert.equal((await state.accept.handler(context, {token: account.sessionToken, id: legacyAddressQuote._id, accepted: true}))._id, legacyAddressQuote._id);
  const legacyArgs = {token: process.env.ADMIN_TOKEN, bookingId: legacyAddressBooking._id, requestId: 'legacy-invalid-already-accepted', deliveryLegs: 'one_way', deliveryAddress: legacyAddressQuote.deliveryAddress, postcode: legacyAddressQuote.postcode};
  assert.equal((await state.retryQuote.handler(context, legacyArgs))._id, legacyAddressQuote._id);
  assert.equal((await prepare(legacyAddressBooking, legacyArgs.requestId, 'one_way', {deliveryAddress:legacyArgs.deliveryAddress, postcode:legacyArgs.postcode}))._id, legacyAddressQuote._id);
  const legacyActionContext = {runMutation:async()=>undefined,runQuery:async(ref,args)=>ref==='rentalDeliveryState.retryQuote'?state.retryQuote.handler(context,args):ref==='rentalDeliveryState.bookingContext'?state.bookingContext.handler(context,args):Promise.reject(Error('Unexpected quote query')),runAction:async()=>{throw Error('Unexpected repricing of an accepted quote');}};
  const {postcode:_postcode,...legacyActionArgs} = { ...legacyArgs, expectedAccountId: account._id, expectedSourceAddress: legacyAddressBooking.address ?? "", expectedBookingFingerprint: quoteMath.rentalDeliveryBookingFingerprint(legacyAddressBooking) };
  assert.equal((await delivery.createQuote.handler(legacyActionContext, legacyActionArgs)).id, legacyAddressQuote._id);
  await state.bindSession.handler(context, {id:legacyAddressQuote._id,sessionId:'cs_test_legacy_address',url:'https://checkout.stripe.com/c/pay/cs_test_legacy_address',sessionParams:checkoutParams(legacyAddressQuote)});
  assert.equal((await state.markPaid.handler(context, {id:legacyAddressQuote._id,sessionId:'cs_test_legacy_address',paymentIntentId:'pi_legacy_address',amountPence:4400})).paid, true);
  assert.equal(legacyAddressBooking.billingAddress, '1 Billing Street, London, SW1A 1AA', 'A legacy billing address remains available after delivery changes the destination');
  const paidLegacyActionArgs = { ...legacyActionArgs, expectedSourceAddress: legacyAddressBooking.address ?? "", expectedBookingFingerprint: quoteMath.rentalDeliveryBookingFingerprint(legacyAddressBooking) };
  assert.equal((await delivery.createQuote.handler(legacyActionContext, paidLegacyActionArgs)).id, legacyAddressQuote._id);
  assert.equal((await state.markPaid.handler(context, {id:legacyAddressQuote._id,sessionId:'cs_test_legacy_address',paymentIntentId:'pi_legacy_address',amountPence:4400})).paid, true);

  for (const [label, invalidFields] of [
    ["unpaid", { paidConfirmedAt: undefined }],
    ["incomplete Didit", { verificationChecks: { identity: "approved", selfie: "approved", address: "pending" } }],
    ["untrusted Didit source", { idVerificationSource: undefined }],
    ["existing one-way delivery", { fulfilment: "delivery", deliveryLegs: "one_way" }],
    ["existing round-trip delivery", { fulfilment: "delivery", deliveryLegs: "round_trip" }],
  ]) {
    const ineligibleBooking = makeBooking();
    await db.patch(ineligibleBooking._id, invalidFields);
    await assert.rejects(prepare(ineligibleBooking, `ineligible-${label}`), /Only a paid, verified, confirmed rental with pickup selected/,
      `${label} rentals cannot receive one-way terms containing the exact return point`);
    let quoteCalculatorCalls = 0;
    const actionContext = {
      runMutation: async () => undefined,
      runQuery: async (ref, args) => ref === "rentalDeliveryState.retryQuote" ? state.retryQuote.handler(context, args) : ({ booking: { ...ineligibleBooking, ...invalidFields }, account }),
      runAction: async () => { quoteCalculatorCalls++; throw Error("delivery pricing should not run"); },
    };
    await assert.rejects(delivery.createQuote.handler(actionContext, {
      token: process.env.ADMIN_TOKEN,
      expectedAccountId: ineligibleBooking.accountId,
      bookingId: ineligibleBooking._id,
      expectedSourceAddress: ineligibleBooking.address ?? "",
      expectedBookingFingerprint: quoteMath.rentalDeliveryBookingFingerprint(ineligibleBooking),
      requestId: `ineligible-action-${label}`,
      deliveryLegs: "one_way",
      deliveryAddress: "10 Example Street, London, WC2N 5EJ",
    }), /Only a paid, verified, confirmed rental with pickup selected/,
    `${label} rentals cannot reach the quote action's renter-facing terms`);
    assert.equal(quoteCalculatorCalls, 0, "ineligible rentals are rejected before delivery pricing or quote creation");
  }

  const gatedQuoteBooking = makeBooking();
  const gatedQuote = await prepare(gatedQuoteBooking, "quote-hidden-after-gate-loss");
  await db.patch(gatedQuoteBooking._id, { paidConfirmedAt: undefined });
  assert.equal(await state.customerQuote.handler(context, { token: "renter-session", id: gatedQuote._id }), null,
    "a renter cannot read a saved one-way quote with the exact return point after payment confirmation is lost");
  await db.patch(gatedQuote._id, { status: "paid", paymentUrl: "https://checkout.stripe.com/c/pay/cs_test_private" });
  for (const status of ["confirmed", "returned", "cancelled"]) {
    await db.patch(gatedQuoteBooking._id, { status });
    const history = await state.customerQuote.handler(context, { token: "renter-session", id: gatedQuote._id });
    assert.equal(history.historical, true, `${status} without the action gate returns only historical evidence`);
    assert.equal(history.status, "paid");
    assert.equal(history.paymentReviewRequired, true);
    assert.deepEqual(Object.keys(history).sort(), ["historical", "id", "paymentReviewRequired", "serverNow", "status"], "historical evidence omits addresses, items and payment links");
  }
  assert.equal(await state.customerQuote.handler(context, { token: "invalid-session", id: gatedQuote._id }), null, "historical evidence still requires an authenticated owner");
  const foreignHistoryAccount = put("accounts", { email: "foreign-history@rental.invalid", sessionToken: "foreign-history-session" });
  assert.equal(await state.customerQuote.handler(context, { token: foreignHistoryAccount.sessionToken, id: gatedQuote._id }), null, "another account cannot read historical evidence");

  for (const field of ["pickupTime", "returnTime"]) {
    for (const scope of ["booking", "line"]) {
      const timedBooking = makeBooking();
      timedBooking.pickupTime = "09:00";
      timedBooking.returnTime = "18:00";
      timedBooking.lineItems[0].pickupTime = "09:00";
      timedBooking.lineItems[0].returnTime = "18:00";
      const timedQuote = await prepare(timedBooking, `changed-${scope}-${field}`);
      if (scope === "booking") timedBooking[field] = "10:00";
      else timedBooking.lineItems[0][field] = "10:00";
      await assert.rejects(state.accept.handler(context, { token: account.sessionToken, id: timedQuote._id, accepted: true }), /rental changed/i,
        `a changed ${scope} ${field} cannot be accepted under an earlier delivery quote`);
      assert.equal(timedQuote.acceptedAt, undefined, "stale delivery terms do not start payment or reserve credit");
    }
  }
  const unknownAfterQuote = makeBooking();
  const earlierClockQuote = await prepare(unknownAfterQuote, "return-became-explicitly-unknown", "round_trip");
  unknownAfterQuote.lineItems[0].returnTime = null;
  const unknownQuoteState = await state.customerQuote.handler(context, { token: account.sessionToken, id: earlierClockQuote._id });
  assert.equal(unknownQuoteState.items[0].returnTime, null, "The renter sees that the recorded return time needs confirmation");
  assert.equal(unknownQuoteState.stale, true, "The previously quoted return slot is no longer authoritative");
  await assert.rejects(state.accept.handler(context, { token: account.sessionToken, id: earlierClockQuote._id, accepted: true }), /rental changed/i,
    "An explicit unknown return time cannot inherit the old booking-level clock at acceptance");
  assert.equal(earlierClockQuote.acceptedAt, undefined);

  const paymentWithChangedClock = makeBooking();
  const openClockQuote = await prepare(paymentWithChangedClock, "open-delivery-clock-changed", "round_trip");
  const acceptedClockQuote = await state.accept.handler(context, { token: account.sessionToken, id: openClockQuote._id, accepted: true });
  await state.bindSession.handler(context, {id:openClockQuote._id,sessionId:"cs_test_delivery_clock_change",url:"https://checkout.stripe.com/c/pay/cs_test_delivery_clock_change",sessionParams:checkoutParams(acceptedClockQuote)});
  paymentWithChangedClock.lineItems[0].returnTime = null;
  const changedClockState = await state.customerQuote.handler(context, { token: account.sessionToken, id: openClockQuote._id });
  assert.equal(changedClockState.stale, true);
  assert.equal(changedClockState.paymentUrl, undefined, "A stale payment link disappears from the delivery card");
  await assert.rejects(state.markPaid.handler(context, {id:openClockQuote._id,sessionId:"cs_test_delivery_clock_change",paymentIntentId:"pi_test_delivery_clock_change",amountPence:4400}), /rental changed/i,
    "A paid provider event cannot silently apply a stale delivery schedule");
  assert.equal(paymentWithChangedClock.activeDeliveryQuoteId,openClockQuote._id,"The payment lock stays attached for reconciliation");
  assert.equal(paymentWithChangedClock.fulfilment,"pickup");

  const previouslyUntimed = makeBooking();
  const previouslyUntimedQuote = await prepare(previouslyUntimed, "previously-untimed-delivery");
  previouslyUntimed.lineItems[0].pickupTime = "09:00";
  await assert.rejects(state.accept.handler(context, { token: account.sessionToken, id: previouslyUntimedQuote._id, accepted: true }), /rental changed/i,
    "adding a time after a new untimed quote is a material change");
  for (const [field, value] of [["address", "A different address"], ["deliveryFee", 25], ["deliveryQuoteId", "other-quote"]]) {
    const changedBooking = makeBooking();
    const changedQuote = await prepare(changedBooking, `changed-delivery-${field}`);
    changedBooking[field] = value;
    await assert.rejects(state.accept.handler(context, { token: account.sessionToken, id: changedQuote._id, accepted: true }), /rental changed/i,
      `changing ${field} cannot accept a quote for the previous booking state`);
    assert.equal(changedQuote.acceptedAt, undefined);
  }
  const priorFingerprintBooking = makeBooking();
  const priorFingerprintQuote = await prepare(priorFingerprintBooking, "prior-delivery-fingerprint");
  const { deliveryLegs: _legs, address: _address, deliveryFee: _fee, deliveryQuoteId: _quote, ...priorFingerprint } = JSON.parse(priorFingerprintQuote.bookingFingerprint);
  priorFingerprintQuote.bookingFingerprint = JSON.stringify(priorFingerprint);
  assert.equal((await state.accept.handler(context, { token: account.sessionToken, id: priorFingerprintQuote._id, accepted: true })).acceptedAt > 0, true,
    "an unchanged existing quote can still be accepted after the fingerprint upgrade");
  const legacyTimedBooking = makeBooking();
  legacyTimedBooking.pickupTime = "09:00";
  legacyTimedBooking.returnTime = "18:00";
  const legacyTimedQuote = await prepare(legacyTimedBooking, "legacy-delivery-time-fingerprint");
  legacyTimedQuote.bookingFingerprint = JSON.stringify({id:String(legacyTimedBooking._id),status:legacyTimedBooking.status,fulfilment:legacyTimedBooking.fulfilment,lineItems:legacyTimedBooking.lineItems.map(line=>({listingId:String(line.listingId),title:line.title,start:line.start,end:line.end,qty:line.qty}))});
  await assert.rejects(state.accept.handler(context, { token: account.sessionToken, id: legacyTimedQuote._id, accepted: true }), /rental changed/i,
    "an unaccepted legacy quote has no timing evidence and must be reissued");
  assert.equal((await state.customerQuote.handler(context, { token: account.sessionToken, id: legacyTimedQuote._id })).stale, true);
  legacyTimedQuote.acceptedAt = Date.now();
  legacyTimedQuote.status = "creating_checkout";
  legacyTimedBooking.activeDeliveryQuoteId = legacyTimedQuote._id;
  await assert.rejects(state.accept.handler(context, { token: account.sessionToken, id: legacyTimedQuote._id, accepted: true }), /rental changed/i,
    "a previously accepted legacy quote without timing evidence also needs reconciliation");
  Object.assign(legacyTimedQuote, { status: "checkout_open", checkoutSessionId: "cs_legacy", cardDuePence: legacyTimedQuote.amountPence });
  await assert.rejects(state.markPaid.handler(context, { id: legacyTimedQuote._id, sessionId: "cs_legacy", paymentIntentId: "pi_legacy", amountPence: legacyTimedQuote.cardDuePence }), /rental changed/i,
    "provider payment on an ambiguous legacy quote does not silently apply delivery");
  assert.equal(legacyTimedBooking.activeDeliveryQuoteId, legacyTimedQuote._id, "the payment lock stays in place for provider reconciliation");
  assert.equal(legacyTimedBooking.fulfilment, "pickup");

  const staleBooking = makeBooking();
  staleBooking.pickupTime = "09:00";
  const staleQuote = await prepare(staleBooking, "changed-open-delivery-quote");
  await state.accept.handler(context, { token: account.sessionToken, id: staleQuote._id, accepted: true });
  Object.assign(staleQuote, { status: "checkout_open", checkoutSessionId: "cs_stale", paymentUrl: "https://checkout.stripe.com/c/pay/cs_test_fixture" });
  staleBooking.pickupTime = "10:00";
  const staleCustomerQuote = await state.customerQuote.handler(context, { token: account.sessionToken, id: staleQuote._id });
  assert.equal(staleCustomerQuote.stale, true, "an open quote becomes stale when the rental timing changes");
  assert.equal(staleCustomerQuote.paymentUrl, undefined, "the renter query no longer discloses the stale Stripe link");
  await assert.rejects(state.accept.handler(context, { token: account.sessionToken, id: staleQuote._id, accepted: true }), /rental changed/i);
  await assert.rejects(state.markPaid.handler(context, { id: staleQuote._id, sessionId: "cs_stale", paymentIntentId: "pi_stale", amountPence: staleQuote.cardDuePence }), /rental changed/i,
    "a captured payment cannot apply delivery to a changed rental");
  assert.equal(staleBooking.fulfilment, "pickup");
  assert.equal(await state.expire.handler(context, { id: staleQuote._id }), false, "a stale no-session expiry cannot close a quote after a provider session binds");
  assert.equal(staleQuote.status, "checkout_open");
  assert.equal(staleBooking.activeDeliveryQuoteId, staleQuote._id, "a racing stale expiry keeps the booking locked for provider reconciliation");

  const booking = makeBooking();
  Object.assign(booking, {
    billingAddress: "2 Existing Billing Street, London, SW1A 1AA",
    stripePaymentIntentId: "pi_checkout_delivery_001",
    currency: "GBP",
    checkoutExpectedAmountPence: 10000,
    checkoutPaidAt: Date.now(),
    checkoutPaymentAmountPence: 10000,
    checkoutPaymentCurrency: "GBP",
    checkoutPaymentStatus: "paid",
  });
  await assert.rejects(
    prepare(booking, "delivery-forged-benefit", "one_way", { discountPence: 4400, amountPence: 0, membershipTier: "studio", benefitMonth: memberDelivery.londonMonth(), isStudioBenefit: true }),
    /delivery benefit changed/i,
    "the authoritative quote boundary rejects a forged member discount for a non-member",
  );
  await assert.rejects(
    prepare(booking, "delivery-forged-terms", "one_way", { termsText: "This one-way quote includes courier collection." }),
    /incomplete or invalid/i,
    "the quote mutation rejects noncanonical delivery terms before persisting renter-facing text",
  );
  const tamperedTermsBooking = makeBooking();
  const tamperedTermsQuote = await prepare(tamperedTermsBooking, "delivery-terms-mutated-after-creation");
  tamperedTermsQuote.termsText = "This quote now says courier collection is included.";
  await assert.rejects(
    state.accept.handler(context, { token: account.sessionToken, id: tamperedTermsQuote._id, accepted: true }),
    /delivery terms have changed/i,
    "renter acceptance fails closed if the stored quote terms no longer match the canonical accepted text",
  );
  assert.equal(tamperedTermsBooking.activeDeliveryQuoteId, undefined, "invalid terms do not lock the rental or start payment");
  const legacyTermsBooking = makeBooking();
  const legacyTermsQuote = await prepare(legacyTermsBooking, "delivery-legacy-terms");
  const originalLegacyTerms = "Delivery uses an agreed third-party courier. Times are estimates and may be affected by traffic. The final delivery price is shown in your accepted quotation. Courier delays do not remove statutory rights; tell us promptly so we can assess the delay and available remedy. This quote covers delivery to your address only. Return the equipment at the agreed time in Trafalgar Square. The exact meeting point is shared after payment, verification and booking confirmation.";
  legacyTermsQuote.termsVersion = "2026-10-delivery-v2+2026-11-chat-delivery-v1";
  legacyTermsQuote.termsText = originalLegacyTerms;
  const legacyAccepted = await state.accept.handler(context, { token: account.sessionToken, id: legacyTermsQuote._id, accepted: true });
  assert.equal(legacyAccepted.status, "creating_checkout", "previously issued, unchanged delivery terms remain usable after the new wording ships");
  assert.equal(legacyTermsQuote.termsText, originalLegacyTerms, "the renter's accepted quote text is never rewritten");
  const paidPlus = put("accounts", {
    email: "delivery-paid-plus@rental.invalid", sessionToken: "delivery-paid-plus-session",
    membershipActive: true, membershipTier: "plus", membershipStatus: "active",
    membershipPaidThrough: Date.now() + 30 * 86400000, stripeSubscriptionId: "sub-delivery-paid-plus", firstRentalPaidAt: Date.now() - 86400000, firstCleanRentalCompletedAt: Date.now() - 86400000, blockedAt: null,
  });
  const plusBooking = makeBooking(paidPlus);
  const adminQuoteContext = {
    runMutation: async (ref, args) => {
      if (ref === "adminAuth.assertAdminInternal") return;
      if (ref === "rentalDeliveryState.prepareQuote") return state.prepareQuote.handler(context, args);
      throw Error(`unexpected mutation ${ref}`);
    },
    runQuery: async (ref, args) => {
      if (ref === "rentalDeliveryState.retryQuote") return state.retryQuote.handler(context, args);
      if (ref === "rentalDeliveryState.bookingContext") return state.bookingContext.handler(context, args);
      if (ref === "settings.get") throw Error("The chat quote must not recalculate with later settings");
      throw Error(`unexpected query ${ref}`);
    },
    runAction: async (ref) => {
      if (ref !== "delivery.quote") throw Error(`unexpected action ${ref}`);
      return { ok: true, isLondon: false, groups: [{ start, end: start + 86400000, oneWay: 40, fee: 88, oneWayFee: 44, roundTripFee: 88 }] };
    },
  };
  const createAdminQuote = load("convex/rentalDelivery.ts").createQuote;
  const selectedGafferBooking = makeBooking();
  selectedGafferBooking.address = "Trafalgar Square, London, WC2N 5EJ";
  const unrelatedAccount = put("accounts", { email: "unrelated-delivery@rental.invalid", blockedAt: null, sessionToken: "unrelated-delivery-session" });
  const expectedSelectedFingerprint = quoteMath.rentalDeliveryBookingFingerprint(selectedGafferBooking);
  const scheduleBeforeGafferQuote = JSON.stringify({ lineItems: selectedGafferBooking.lineItems, pickupTime: selectedGafferBooking.pickupTime, returnTime: selectedGafferBooking.returnTime, fulfilment: selectedGafferBooking.fulfilment, deliveryLegs: selectedGafferBooking.deliveryLegs, deliveryFee: selectedGafferBooking.deliveryFee });
  let gafferPriceCalls = 0;
  const selectedQuoteContext = { ...adminQuoteContext, runAction: async (...args) => { gafferPriceCalls++; return adminQuoteContext.runAction(...args); } };
  const selectedQuoteBase = { token: process.env.ADMIN_TOKEN, expectedAccountId: account._id, bookingId: selectedGafferBooking._id, expectedSourceAddress: selectedGafferBooking.address, expectedBookingFingerprint: expectedSelectedFingerprint, deliveryLegs: "one_way", deliveryAddress: "10 Example Street, London, WC2N 5EJ" };
  await assert.rejects(createAdminQuote.handler(selectedQuoteContext, { ...selectedQuoteBase, expectedAccountId: unrelatedAccount._id, requestId: "gaffer-wrong-owner" }), /selected rental changed/i, "Gaffer cannot quote a rental owned by another account");
  await assert.rejects(createAdminQuote.handler(selectedQuoteContext, { ...selectedQuoteBase, expectedSourceAddress: "Different source address", requestId: "gaffer-stale-address" }), /selected rental changed/i, "Gaffer cannot use a proposal after the selected booking address changes");
  await assert.rejects(createAdminQuote.handler(selectedQuoteContext, { ...selectedQuoteBase, expectedBookingFingerprint: "stale-booking-snapshot", requestId: "gaffer-stale-schedule" }), /selected rental changed/i, "Gaffer cannot use a proposal after booked items or times change");
  assert.equal(gafferPriceCalls, 0, "Wrong-owner and stale Gaffer proposals fail before delivery pricing");
  await assert.rejects(prepare(selectedGafferBooking, "gaffer-atomic-wrong-owner", "one_way", { expectedAccountId: unrelatedAccount._id }), /no longer owns this rental/i, "The atomic quote writer repeats the selected-account ownership check");
  await assert.rejects(prepare(selectedGafferBooking, "gaffer-atomic-stale-address", "one_way", { expectedSourceAddress: "Different source address" }), /selected rental changed/i, "The atomic quote writer repeats the source-address freshness check");
  const preparedGafferQuote = await createAdminQuote.handler(selectedQuoteContext, { ...selectedQuoteBase, requestId: "gaffer-selected-rental-quote" });
  assert.equal(preparedGafferQuote.status, "awaiting_acceptance", "Gaffer posts a renter-acceptance quote through the existing quote state");
  assert.equal(gafferPriceCalls, 1, "The existing delivery calculator is used once for the selected quote");
  const replayedGafferQuote = await createAdminQuote.handler(selectedQuoteContext, { ...selectedQuoteBase, requestId: "gaffer-selected-rental-quote" });
  assert.equal(replayedGafferQuote.id, preparedGafferQuote.id);
  assert.equal(replayedGafferQuote.replayed, true, "The reply distinguishes recovery of an existing quote from a fresh post");
  assert.equal(gafferPriceCalls, 1, "Recovering the quote does not recalculate its price");
  assert.equal(JSON.stringify({ lineItems: selectedGafferBooking.lineItems, pickupTime: selectedGafferBooking.pickupTime, returnTime: selectedGafferBooking.returnTime, fulfilment: selectedGafferBooking.fulfilment, deliveryLegs: selectedGafferBooking.deliveryLegs, deliveryFee: selectedGafferBooking.deliveryFee }), scheduleBeforeGafferQuote, "Creating the chat quote does not change item schedule or delivery state");
  assert.equal(selectedGafferBooking.activeDeliveryQuoteId, undefined, "Preparing a quote does not lock or modify the booking");
  const gafferAcceptance = await state.accept.handler(context, { token: account.sessionToken, id: preparedGafferQuote.id, accepted: true });
  assert.equal(gafferAcceptance.status, "creating_checkout", "A priced quote waits for renter acceptance before preparing checkout");
  assert.equal(selectedGafferBooking.fulfilment, "pickup", "Even accepted terms do not switch fulfilment before payment succeeds");
  assert.equal(JSON.stringify({ lineItems: selectedGafferBooking.lineItems, pickupTime: selectedGafferBooking.pickupTime, returnTime: selectedGafferBooking.returnTime }), JSON.stringify({ lineItems: JSON.parse(scheduleBeforeGafferQuote).lineItems, pickupTime: JSON.parse(scheduleBeforeGafferQuote).pickupTime, returnTime: JSON.parse(scheduleBeforeGafferQuote).returnTime }), "The rental schedule remains unchanged while the renter is at payment");
  const explicitlyUnscheduled = makeBooking();
  explicitlyUnscheduled.lineItems[0].returnTime = null;
  let unknownClockPriceCalls = 0;
  const noKnownClockQuoteContext = { ...adminQuoteContext, runAction: async (...args) => { unknownClockPriceCalls++; return adminQuoteContext.runAction(...args); } };
  await assert.rejects(createAdminQuote.handler(noKnownClockQuoteContext, {
    token: process.env.ADMIN_TOKEN, expectedAccountId: account._id, bookingId: explicitlyUnscheduled._id, expectedSourceAddress: explicitlyUnscheduled.address ?? "", expectedBookingFingerprint: quoteMath.rentalDeliveryBookingFingerprint(explicitlyUnscheduled), requestId: "explicit-unknown-return-quote",
    deliveryLegs: "round_trip", deliveryAddress: "10 Example Street, London, WC2N 5EJ",
  }), /confirm.*handover/i, "The admin action does not quote courier collection at a time that the rental explicitly marks unknown");
  assert.equal(unknownClockPriceCalls, 0, "No delivery price is requested using inferred clocks");
  await assert.rejects(prepare(explicitlyUnscheduled, "explicit-unknown-return-prepare", "round_trip"), /confirm.*handover/i,
    "The authoritative quote writer must also reject the omitted courier time");
  for (const [label, clocks] of [
    ["empty", { returnTime: "" }],
    ["invalid", { pickupTime: "25:00" }],
    ["spring clock change", { start: Date.UTC(2027,2,28), end: Date.UTC(2027,2,29), pickupTime: "01:30" }],
    ["autumn clock change", { start: Date.UTC(2027,9,30), end: Date.UTC(2027,9,31), returnTime: "01:30" }],
    ["reversed", { end: start, pickupTime: "19:00", returnTime: "18:00" }],
  ]) {
    const invalidSchedule = makeBooking();
    Object.assign(invalidSchedule.lineItems[0], clocks);
    await assert.rejects(createAdminQuote.handler(noKnownClockQuoteContext, {
      token: process.env.ADMIN_TOKEN, expectedAccountId: account._id, bookingId: invalidSchedule._id,
      requestId: `invalid-clock-${label}`, deliveryLegs: "round_trip", deliveryAddress: "10 Example Street, London, WC2N 5EJ",
    }), /confirm.*handover/i, label);
    await assert.rejects(prepare(invalidSchedule, `invalid-clock-prepare-${label}`, "round_trip"), /confirm.*handover/i, label);
  }
  assert.equal(unknownClockPriceCalls, 0, "Invalid local times never reach the delivery calculator");
  const futureCollection = { lineItems: [{ start, end: start + 86400000, pickupTime: null, returnTime: "18:00" }] };
  assert.equal(quoteMath.hasUnconfirmedDeliveryHandover(futureCollection, "collection_only"), false, "Return collection uses the saved return time without demanding a past pickup time");
  const requestedBooking = makeBooking();
  const pendingDeliveryRequest = put("rental_change_requests", {
    bookingId: requestedBooking._id, accountId: account._id, requestId: "delivery-renter-request-01", kind: "delivery", detail: "Please quote delivery.",
    requestedDeliveryLegs: "one_way", messageId: "delivery-request-message", createdAt: Date.now(), status: "pending",
  });
  let deliveryCalculatorCalls = 0;
  const guardedQuoteContext = { ...adminQuoteContext, runAction: async (ref, args) => {
    if (ref !== "delivery.quote") throw Error(`unexpected action ${ref}`);
    deliveryCalculatorCalls += 1;
    return adminQuoteContext.runAction(ref, args);
  } };
  await assert.rejects(createAdminQuote.handler(guardedQuoteContext, {
    token: process.env.ADMIN_TOKEN, bookingId: requestedBooking._id, requestId: "delivery-pending-request-quote",
    deliveryLegs: "one_way", deliveryAddress: "10 Example Street, London, WC2N 5EJ",
  }), /Review the renter’s latest delivery request/i, "a pending request cannot be bypassed by using the admin quote panel");
  assert.equal(deliveryCalculatorCalls, 0, "a blocked request does not call the checkout delivery calculator");
  const pendingSnapshot = (await state.bookingContext.handler(context, {bookingId: requestedBooking._id})).deliveryRequest.snapshot;
  await assert.rejects(prepare(requestedBooking, "delivery-pending-request-direct", "one_way", { expectedDeliveryRequestSnapshot: pendingSnapshot }), /Review the renter’s latest delivery request/i,
    "the authoritative prepare mutation rechecks pending requests against action races");
  pendingDeliveryRequest.status = "approved";
  await assert.rejects(createAdminQuote.handler(adminQuoteContext, {
    token: process.env.ADMIN_TOKEN, bookingId: requestedBooking._id, requestId: "delivery-approved-leg-mismatch",
    deliveryLegs: "round_trip", deliveryAddress: "10 Example Street, London, WC2N 5EJ",
  }), /approved delivery type/i, "an admin quote must match the delivery type the renter requested and staff approved");
  const approvedSnapshot = (await state.bookingContext.handler(context, {bookingId: requestedBooking._id})).deliveryRequest.snapshot;
  const approvedDeliveryQuote = await prepare(requestedBooking, "delivery-approved-request-match", "one_way", { expectedDeliveryRequestSnapshot: approvedSnapshot });
  assert.equal(approvedDeliveryQuote.deliveryLegs, "one_way", "the exact approved request type can proceed to the separate quote/payment flow");
  assert.equal(requestedBooking.fulfilment, "pickup", "preparing an approved quote still does not activate delivery");
  const collectionBooking = makeBooking();
  collectionBooking.fulfilment = "delivery";
  collectionBooking.deliveryLegs = "one_way";
  put("rental_change_requests", { bookingId: collectionBooking._id, accountId: account._id, requestId: "collection-request-for-quote", kind: "delivery", detail: "Please collect.", requestedDeliveryLegs: "collection_only", messageId: "collection-request-message", createdAt: Date.now(), status: "approved" });
  await assert.rejects(createAdminQuote.handler(guardedQuoteContext, { token: process.env.ADMIN_TOKEN, bookingId: collectionBooking._id, requestId: "collection-wrong-full-quote", deliveryLegs: "round_trip", deliveryAddress: "10 Example Street, London, WC2N 5EJ" }), /approved delivery type/i, "A collection request cannot be charged for both legs by the pickup-only quote action");
  const collectionSnapshot = (await state.bookingContext.handler(context, { bookingId: collectionBooking._id })).deliveryRequest.snapshot;
  await assert.rejects(prepare(collectionBooking, "collection-wrong-full-direct", "round_trip", { expectedDeliveryRequestSnapshot: collectionSnapshot }), /pickup selected/i, "The state boundary independently rejects a second full delivery quote");
  for (const scenario of ["new request", "replacement request", "edited request"]) {
    const raceBooking = makeBooking();
    const original = scenario === "new request" ? null : put("rental_change_requests", {
      bookingId: raceBooking._id, accountId: account._id, requestId: `race-original-${scenario}`, kind: "delivery", detail: "Deliver to the agreed address.",
      requestedDeliveryLegs: "one_way", messageId: `race-original-message-${scenario}`, createdAt: Date.now(), status: "approved",
    });
    const cardsBefore = messages.filter(message => message.meta?.kind === "delivery_quote").length;
    const racedContext = { ...adminQuoteContext, runAction: async (ref, args) => {
      if (scenario === "edited request") await db.patch(original._id, { detail: "Deliver to a different address." });
      else put("rental_change_requests", {
        bookingId: raceBooking._id, accountId: account._id, requestId: `race-new-${scenario}`, kind: "delivery", detail: "Deliver to another address.",
        requestedDeliveryLegs: "one_way", messageId: `race-new-message-${scenario}`, createdAt: Date.now() + 1, status: "approved",
      });
      return adminQuoteContext.runAction(ref, args);
    } };
    await assert.rejects(createAdminQuote.handler(racedContext, {
      token: process.env.ADMIN_TOKEN, bookingId: raceBooking._id, requestId: `delivery-race-${scenario}`,
      deliveryLegs: "one_way", deliveryAddress: "10 Example Street, London, WC2N 5EJ",
    }), /delivery request changed/i, `${scenario} during calculation must invalidate the quote`);
    assert.equal(messages.filter(message => message.meta?.kind === "delivery_quote").length, cardsBefore, "a stale calculation never sends a quote card");
    assert.equal(raceBooking.fulfilment, "pickup", "a rejected quote never changes fulfilment");
  }
  const supersededBooking = makeBooking();
  const supersededQuote = await prepare(supersededBooking, "delivery-superseded-after-sending");
  put("rental_change_requests", {
    bookingId: supersededBooking._id, accountId: account._id, requestId: "later-delivery-request", kind: "delivery", detail: "Please deliver elsewhere.",
    requestedDeliveryLegs: "one_way", messageId: "later-delivery-message", createdAt: Date.now(), status: "pending",
  });
  assert.equal((await state.customerQuote.handler(context, {token: "renter-session", id: supersededQuote._id})).stale, true, "a newer request makes the displayed quote stale");
  await assert.rejects(state.accept.handler(context, {token: "renter-session", id: supersededQuote._id, accepted: true}), /delivery request changed/i, "a renter cannot pay an outdated delivery quote");
  assert.equal(supersededQuote.status, "awaiting_acceptance");
  assert.equal(supersededBooking.fulfilment, "pickup");
  const legacyBooking = makeBooking();
  const legacyQuote = await prepare(legacyBooking, "delivery-missing-request-snapshot");
  await db.patch(legacyQuote._id, { deliveryRequestSnapshot: undefined });
  await assert.rejects(state.accept.handler(context, {token: "renter-session", id: legacyQuote._id, accepted: true}), /earlier delivery quote needs review/i, "legacy quotes without evidence do not bypass request checks");
  const paymentRaceBooking = makeBooking();
  const paymentRaceQuote = await prepare(paymentRaceBooking, "delivery-request-after-acceptance");
  await state.accept.handler(context, {token: "renter-session", id: paymentRaceQuote._id, accepted: true});
  const paymentRaceParams = checkoutParams(paymentRaceQuote);
  await state.prepareCheckout.handler(context, {id: paymentRaceQuote._id, params: paymentRaceParams, expiresAt: Date.now() + 1800000});
  await state.bindSession.handler(context, {id: paymentRaceQuote._id, sessionId: "cs_test_delivery_request_race", url: "https://checkout.stripe.com/c/pay/cs_test_delivery_request_race", sessionParams: paymentRaceParams});
  put("rental_change_requests", {bookingId: paymentRaceBooking._id, accountId: account._id, requestId: "later-payment-delivery-request", kind: "delivery", detail: "Please deliver elsewhere.", requestedDeliveryLegs: "one_way", messageId: "later-payment-delivery-message", createdAt: Date.now(), status: "pending"});
  await assert.rejects(state.markPaid.handler(context, {id: paymentRaceQuote._id, sessionId: "cs_test_delivery_request_race", paymentIntentId: "pi_delivery_request_race", amountPence: 4400}), /delivery request changed/i, "a late paid callback cannot apply a superseded quote");
  assert.equal(paymentRaceBooking.fulfilment, "pickup", "a stale paid callback leaves fulfilment unchanged for reconciliation");
  const plusResult = await createAdminQuote.handler(adminQuoteContext, {
    token: process.env.ADMIN_TOKEN, bookingId: plusBooking._id, requestId: "delivery-paid-plus-quote",
    deliveryLegs: "one_way", deliveryAddress: "10 Example Street, London, WC2N 5EJ",
  });
  const plusQuote = await db.get(plusResult.id);
  assert.equal(plusQuote.baseAmountPence, 4400);
  assert.equal(plusQuote.discountPence, 440, "admin chat quote applies the same active Plus delivery discount as checkout");
  assert.equal(plusQuote.amountPence, 3960);
  assert.equal(plusQuote.membershipTier, "plus");
  const expiryBooking = makeBooking();
  const expiryQuote = await prepare(expiryBooking, "delivery-checkout-outlives-quote");
  await state.accept.handler(context, { token: "renter-session", id: expiryQuote._id, accepted: true });
  await db.patch(expiryQuote._id, { status: "checkout_open", checkoutSessionId: "cs_open_retry", expiresAt: Date.now() - 1000, checkoutExpiresAt: Date.now() + 60000 });
  await db.patch(expiryQuote._id, { checkoutParams: "{}" });
  assert.equal((await state.accept.handler(context, { token: "renter-session", id: expiryQuote._id, accepted: true }))._id, expiryQuote._id, "the owner may resume a bound session whose URL was lost");
  assert.equal((await state.customerQuote.handler(context, { token: "renter-session", id: expiryQuote._id })).hasPaymentSession, true, "the renter can recover a bound session without exposing its URL");
  await assert.rejects(state.accept.handler(context, { token: "other-renter", id: expiryQuote._id, accepted: true }), /tick the delivery-terms box|unavailable/, "another renter cannot recover this payment");
  await db.patch(expiryBooking._id, { cancellationDecision: { kind: "cancel" } });
  await assert.rejects(state.accept.handler(context, { token: "renter-session", id: expiryQuote._id, accepted: true }), /rental changed|no longer eligible/i, "a cancellation blocks recovery of its old delivery checkout");
  await db.patch(expiryBooking._id, { cancellationDecision: undefined });
  const expiryRetryArgs = { token: process.env.ADMIN_TOKEN, bookingId: expiryBooking._id, requestId: "delivery-checkout-outlives-quote", deliveryLegs: "one_way", deliveryAddress: "10 Example Street, London, WC2N 5EJ", postcode: "WC2N 5EJ" };
  assert.equal((await state.retryQuote.handler(context, expiryRetryArgs))._id, expiryQuote._id, "a valid checkout remains retryable after its original quote expiry");
  await db.patch(expiryQuote._id, { checkoutExpiresAt: Date.now() - 1000 });
  await assert.rejects(state.retryQuote.handler(context, expiryRetryArgs), /already closed/, "a checkout cannot be retried once its own expiry has passed");
  const deliveryQuoteMessageCount = messages.filter(message => message.meta?.kind === "delivery_quote").length;
  const plusReplay = await createAdminQuote.handler(adminQuoteContext, {
    token: process.env.ADMIN_TOKEN, bookingId: plusBooking._id, requestId: "delivery-paid-plus-quote",
    deliveryLegs: "one_way", deliveryAddress: "10 Example Street, London, WC2N 5EJ",
  });
  assert.equal(plusReplay.id, plusResult.id, "retrying a quote after a lost response returns the original quote row");
  assert.equal(messages.filter(message => message.meta?.kind === "delivery_quote").length, deliveryQuoteMessageCount, "a quote retry does not duplicate the chat card");
  const plusAccepted = await state.accept.handler(context, { token: paidPlus.sessionToken, id: plusQuote._id, accepted: true });
  assert.equal(plusAccepted.cardDuePence, 3960);
  const plusRetryArgs = { token: process.env.ADMIN_TOKEN, bookingId: plusBooking._id, requestId: "delivery-paid-plus-quote", deliveryLegs: "one_way", deliveryAddress: "10 Example Street, London, WC2N 5EJ" };
  const acceptedReplay = await createAdminQuote.handler(adminQuoteContext, plusRetryArgs);
  assert.equal(acceptedReplay.id, plusQuote._id, "a lost response can be retried after acceptance without creating another quote");
  const plusOverrides = { discountPence: 440, amountPence: 3960, membershipTier: "plus" };
  assert.equal((await prepare(plusBooking, plusRetryArgs.requestId, "one_way", plusOverrides))._id, plusQuote._id, "the mutation boundary also permits an unchanged accepted retry");
  await assert.rejects(prepare(plusBooking, plusRetryArgs.requestId, "one_way", { ...plusOverrides, discountPence: 441, amountPence: 3959 }), /different details/, "the mutation rejects changed financial terms for an existing request");
  await assert.rejects(state.retryQuote.handler(context, { ...plusRetryArgs, token: "not-admin", postcode: "WC2N 5EJ" }), /Unauthorized/, "the retry query requires administrator authorization");
  await assert.rejects(createAdminQuote.handler(adminQuoteContext, { ...plusRetryArgs, deliveryLegs: "round_trip" }), /different details/, "an accepted quote ID cannot be reused for different legs");
  await assert.rejects(createAdminQuote.handler(adminQuoteContext, { ...plusRetryArgs, deliveryAddress: "99 Other Street, London, WC2N 5EJ" }), /different details/, "an accepted quote ID cannot be reused for another address");
  const savedOwner = plusQuote.accountId;
  plusQuote.accountId = account._id;
  await assert.rejects(createAdminQuote.handler(adminQuoteContext, plusRetryArgs), /different details/, "a quote cannot be replayed for another renter");
  plusQuote.accountId = savedOwner;
  plusBooking.activeItemSwapId = "other-swap";
  await assert.rejects(createAdminQuote.handler(adminQuoteContext, plusRetryArgs), /no longer eligible/, "a conflicting rental operation blocks an unpaid quote replay");
  plusBooking.activeItemSwapId = undefined;
  const originalDeliveryOwner = plusBooking.accountId;
  plusBooking.accountId = account._id;
  await assert.rejects(state.bindSession.handler(context, { id: plusQuote._id, sessionId: "cs_test_delivery_paid_plus", url: "https://checkout.stripe.com/c/pay/cs_test_delivery_paid_plus", sessionParams: checkoutParams(plusAccepted) }), /no longer eligible/i, "an ownership transfer prevents binding the previous renter's delivery checkout");
  plusBooking.accountId = originalDeliveryOwner;
  const plusLinked = await state.bindSession.handler(context, { id: plusQuote._id, sessionId: "cs_test_delivery_paid_plus", url: "https://checkout.stripe.com/c/pay/cs_test_delivery_paid_plus", sessionParams: checkoutParams(plusAccepted) });
  assert.equal(JSON.parse(plusLinked.checkoutParams).line_items[0].price_data.unit_amount, 3960, "the saved payment-link snapshot charges the exact benefit-adjusted quote");
  plusBooking.idVerifyStatus = "rejected";
  await assert.rejects(state.markPaid.handler(context, { id: plusQuote._id, sessionId: "cs_test_delivery_paid_plus", paymentIntentId: "pi_delivery_paid_plus", amountPence: 3960 }), /no longer eligible/i, "a payment received after verification is revoked cannot apply delivery");
  assert.equal(plusBooking.fulfilment, "pickup", "verification revocation keeps the existing fulfilment until payment reconciliation");
  assert.equal(plusBooking.activeDeliveryQuoteId, plusQuote._id, "the paid-unapplied payment remains locked for reconciliation");
  plusBooking.idVerifyStatus = "verified";
  plusBooking.accountId = account._id;
  await assert.rejects(state.markPaid.handler(context, { id: plusQuote._id, sessionId: "cs_test_delivery_paid_plus", paymentIntentId: "pi_delivery_paid_plus", amountPence: 3960 }), /no longer eligible/i, "a paid delivery quote cannot change a different owner's rental");
  assert.equal(plusBooking.fulfilment, "pickup", "ownership changes leave the original fulfilment untouched for recovery");
  assert.equal(plusBooking.activeDeliveryQuoteId, plusQuote._id, "an ownership change keeps a paid-unapplied quote locked for reconciliation");
  plusBooking.accountId = originalDeliveryOwner;
  plusBooking.cancellationDecision = { kind: "pending" };
  await assert.rejects(state.markPaid.handler(context, { id: plusQuote._id, sessionId: "cs_test_delivery_paid_plus", paymentIntentId: "pi_delivery_paid_plus", amountPence: 3960 }), /no longer eligible/i, "a cancellation in progress prevents delivery settlement");
  plusBooking.cancellationDecision = undefined;
  await state.markPaid.handler(context, { id: plusQuote._id, sessionId: "cs_test_delivery_paid_plus", paymentIntentId: "pi_delivery_paid_plus", amountPence: 3960 });
  const paidReplay = await createAdminQuote.handler(adminQuoteContext, plusRetryArgs);
  assert.equal(paidReplay.id, plusQuote._id, "a lost response can be retried after settlement even though fulfilment changed");
  assert.equal(paidReplay.status, "paid");
  assert.equal((await prepare(plusBooking, plusRetryArgs.requestId, "one_way", plusOverrides))._id, plusQuote._id, "the state boundary replays the applied paid quote despite the fulfilment transition");
  assert.equal(messages.filter(message => message.meta?.kind === "delivery_quote").length, deliveryQuoteMessageCount, "acceptance and settlement retries never duplicate chat cards");
  const savedDeliveryId = plusBooking.deliveryQuoteId;
  plusBooking.deliveryQuoteId = "another-quote";
  await assert.rejects(createAdminQuote.handler(adminQuoteContext, plusRetryArgs), /no longer matches/, "settled replay must match the rental's applied delivery quote");
  plusBooking.deliveryQuoteId = savedDeliveryId;

  const trialAccount = put("accounts", {
    email: "delivery-first-trial@rental.invalid", sessionToken: "delivery-first-trial-session",
    membershipActive: true, membershipTier: "pro", membershipStatus: "trialing",
    membershipTrialEnd: Date.now() + 7 * 86400000, stripeSubscriptionId: "sub-delivery-first-trial", blockedAt: null,
  });
  const trialBooking = makeBooking(trialAccount);
  const trialQuoteContext = { ...adminQuoteContext,
    runQuery: async (ref, args) => ref === "rentalDeliveryState.retryQuote" ? state.retryQuote.handler(context, args) : ref === "rentalDeliveryState.bookingContext" ? state.bookingContext.handler(context, args) : ref === "settings.get" ? { deliveryMarginPct: 10 } : Promise.reject(Error(`unexpected query ${ref}`)),
    runMutation: async (ref, args) => ref === "adminAuth.assertAdminInternal" ? undefined : ref === "rentalDeliveryState.prepareQuote" ? state.prepareQuote.handler(context, args) : Promise.reject(Error(`unexpected mutation ${ref}`)),
  };
  const trialResult = await createAdminQuote.handler(trialQuoteContext, {
    token: process.env.ADMIN_TOKEN, bookingId: trialBooking._id, requestId: "delivery-first-trial-quote",
    deliveryLegs: "one_way", deliveryAddress: "10 Example Street, London, WC2N 5EJ",
  });
  const trialQuote = await db.get(trialResult.id);
  assert.equal(trialQuote.discountPence, 0, "a first paid or confirmed trial rental does not unlock delivery benefits before a clean return");
  assert.equal(trialQuote.amountPence, 4400);
  trialAccount.firstCleanRentalCompletedAt = Date.now();
  const returningTrialBooking = makeBooking(trialAccount);
  const returningTrialResult = await createAdminQuote.handler(trialQuoteContext, {
    token: process.env.ADMIN_TOKEN, bookingId: returningTrialBooking._id, requestId: "delivery-returning-trial-quote",
    deliveryLegs: "one_way", deliveryAddress: "10 Example Street, London, WC2N 5EJ",
  });
  const returningTrialQuote = await db.get(returningTrialResult.id);
  assert.equal(returningTrialQuote.discountPence, 0, "a clean completed rental alone does not unlock a trial member's subscription delivery benefit before its first paid invoice");
  assert.equal(returningTrialQuote.amountPence, 4400);
  trialAccount.membershipPaidThrough = Date.now() + 30 * 86400000;
  const paidTrialQuoteResult = await createAdminQuote.handler(trialQuoteContext, {
    token: process.env.ADMIN_TOKEN, bookingId: makeBooking(trialAccount)._id, requestId: "delivery-paid-trial-quote",
    deliveryLegs: "one_way", deliveryAddress: "10 Example Street, London, WC2N 5EJ",
  });
  const paidTrialQuote = await db.get(paidTrialQuoteResult.id);
  assert.equal(paidTrialQuote.discountPence, 1320, "delivery applies the subscription benefit after both clean completion and successful paid-through evidence");
  assert.equal(paidTrialQuote.amountPence, 3080);

  const quote = await prepare(booking, "delivery-one-way-001");
  const renterQuote = await state.customerQuote.handler(context, { token: account.sessionToken, id: quote._id });
  assert(Math.abs(renterQuote.serverNow-Date.now())<1000, "delivery quote provides authoritative server time");
  assert.deepEqual(renterQuote.items, [{ title: "Camera kit", qty: 1, start: booking.lineItems[0].start, end: booking.lineItems[0].end, pickupTime: "09:00", returnTime: "18:00", imageSources: ["https://cdn.example.invalid/camera-reviewed.webp"] }], "the renter delivery card receives each booked item's dates and canonical reviewed photo, not an old imported image");
  for (const quantity of [undefined, null, 0, -1, 1.5, "2"]) {
    booking.lineItems[0].qty = quantity;
    const partialQuote = await state.customerQuote.handler(context, { token: account.sessionToken, id: quote._id });
    assert.equal(partialQuote.items[0].qty, null, `an invalid quantity (${quantity}) is unknown, never a fabricated item count`);
  }
  booking.lineItems[0].qty = 1;
  booking.pickupTime = "09:00";
  booking.returnTime = "18:00";
  booking.lineItems[0].pickupTime = "10:00";
  const timedRenterQuote = await state.customerQuote.handler(context, { token: account.sessionToken, id: quote._id });
  assert.equal(timedRenterQuote.items[0].pickupTime, "10:00", "the booked item time takes precedence over the booking-wide time");
  assert.equal(timedRenterQuote.items[0].returnTime, "18:00", "older items inherit the booking-wide return time when missing");
  booking.pickupTime = "09:00";
  booking.returnTime = "18:00";
  delete booking.lineItems[0].pickupTime;
  const messagesAfterInitialQuote = messages.length;
  const retriedQuote = await prepare(booking, "delivery-one-way-001");
  assert.equal(retriedQuote._id, quote._id, "retrying the same quote request returns its original quote");
  assert.equal(messages.length, messagesAfterInitialQuote, "idempotent quote retries do not duplicate rental chat messages");
  await assert.rejects(prepare(booking, "delivery-one-way-001", "round_trip"), /already used with different details/);
  assert.equal(booking.activeDeliveryQuoteId, undefined, "an unaccepted proposal does not block booking edits");
  await assert.rejects(state.accept.handler(context, { token: "renter-session", id: quote._id, accepted: false }), /tick the delivery-terms box/);
  await state.accept.handler(context, { token: "renter-session", id: quote._id, accepted: true });
  assert.equal(booking.activeDeliveryQuoteId, quote._id, "accepted delivery locks overlapping operations until provider resolution");
  assert.equal(queuedRentalSyncs.includes(booking._id), false, "acceptance alone does not tell Rental Manager that delivery is confirmed");
  await state.prepareCheckout.handler(context, { id: quote._id, params: checkoutParams(quote), expiresAt: Date.now() + 60_000 });
  const beforeUnsafeLink = messages.length;
  await assert.rejects(state.bindSession.handler(context, { id: quote._id, sessionId: "cs_test_delivery_001", url: "https://checkout.stripe.com.attacker.invalid/c/pay/session", sessionParams: checkoutParams(quote) }), /does not match its Stripe Checkout session/);
  await assert.rejects(state.bindSession.handler(context, { id: quote._id, sessionId: "cs_test_delivery_001", url: "https://checkout.stripe.com/c/pay/cs_test_foreign", sessionParams: checkoutParams(quote) }), /does not match its Stripe Checkout session/, "a valid Stripe link for a different session cannot be posted or bound");
  assert.equal(messages.length, beforeUnsafeLink, "an unsafe provider URL is never posted into the renter chat");
  assert.equal(quote.checkoutSessionId, undefined, "rejecting the URL does not bind the session");
  const linked = await state.bindSession.handler(context, { id: quote._id, sessionId: "cs_test_delivery_001", url: "https://checkout.stripe.com/c/pay/cs_test_delivery_001", sessionParams: checkoutParams(quote) });
  assert.equal(linked.status, "checkout_open");
  assert.equal(await state.markPaymentReview.handler(context, { id: quote._id, sessionId: "cs_wrong" }), false, "another session cannot flag the quote");
  assert.equal(await state.markPaymentReview.handler(context, { id: quote._id, sessionId: "cs_test_delivery_001" }), true);
  const reviewQuote = await state.customerQuote.handler(context, { token: account.sessionToken, id: quote._id });
  assert.equal(reviewQuote.paymentReviewRequired, true, "provider review survives a fresh authenticated query");
  assert.equal(reviewQuote.paymentUrl, undefined, "the query withholds a payment link during review");
  const adminReview = await state.adminQuote.handler(context, { token: process.env.ADMIN_TOKEN, bookingId: booking._id });
  assert.equal(adminReview.quotes.find(row => row._id === quote._id).recoveryNeeded, true, "Admin and renter must agree that a saved delivery payment needs review even when the checkout URL remains attached");
  assert.equal(adminReview.quotes.find(row => row._id === quote._id).paymentCheckAvailable, true);
  const historicalQuotes = Array.from({ length: 10 }, (_, index) => put("rental_delivery_quotes", { ...quote, _id: undefined, requestId: `historical-${index}`, status: "expired" }));
  const withOlderActiveQuote = await state.adminQuote.handler(context, { token: process.env.ADMIN_TOKEN, bookingId: booking._id });
  assert.equal(withOlderActiveQuote.quotes[0]._id, quote._id, "Other quote history cannot hide the active financial review");
  for (const previous of historicalQuotes) await db.delete(previous._id);
  assert.equal(await state.customerQuote.handler(context, { token: "invalid-session", id: quote._id }), null);
  await db.patch(quote._id, { paymentReviewRequired: undefined });
  const originalQuoteExpiry = quote.expiresAt;
  quote.expiresAt = Date.now() - 1;
  const continued = await state.accept.handler(context, { token: "renter-session", id: quote._id, accepted: true });
  assert.equal(continued.checkoutSessionId, "cs_test_delivery_001", "an accepted quote can resume its existing payment after the offer deadline");
  await assert.rejects(state.accept.handler(context, { token: "other-renter", id: quote._id, accepted: true }), /tick the delivery-terms box|unavailable/, "resuming a payment still requires its owning account");
  quote.expiresAt = originalQuoteExpiry;
  await assert.rejects(state.markPaid.handler(context, { id: quote._id, sessionId: "cs_test_delivery_001", amountPence: 4400 }), /does not match/, "settlement requires a payment intent at the shared state boundary");
  await assert.rejects(state.markPaid.handler(context, { id: quote._id, sessionId: "cs_test_delivery_001", paymentIntentId: "  ", amountPence: 4400 }), /does not match/, "an empty payment intent cannot settle a delivery quote");
  const paid = await state.markPaid.handler(context, { id: quote._id, sessionId: "cs_test_delivery_001", paymentIntentId: "pi_delivery_001", amountPence: 4400 });
  assert.equal(paid.paid, true);
  await assert.rejects(state.markPaid.handler(context, { id: quote._id, sessionId: "cs_wrong", paymentIntentId: "pi_delivery_001", amountPence: 4400 }), /does not match/, "a different session cannot replay a paid quote");
  await assert.rejects(state.markPaid.handler(context, { id: quote._id, sessionId: "cs_test_delivery_001", paymentIntentId: "pi_wrong", amountPence: 4400 }), /does not match/, "a different payment cannot replay a paid quote");
  await assert.rejects(state.markPaid.handler(context, { id: quote._id, sessionId: "cs_test_delivery_001", paymentIntentId: "pi_delivery_001", amountPence: 1 }), /does not match/, "a different amount cannot replay a paid quote");
  assert.equal(tables.get("rental_delivery_receipts").filter(row => row.bookingId === booking._id && scheduled.some(job => job.target === "invoice.deliveryAdjustmentEmail" && job.args.receiptId === row._id)).length, 1, "card-funded delivery schedules one supplementary invoice");
  assert.equal(queuedRentalSyncs.filter(id => id === booking._id).length, 1, "verified payment queues one Rental Manager delivery update");
  assert.equal(booking.fulfilment, "delivery");
  assert.equal(booking.deliveryLegs, "one_way");
  assert.equal(booking.deliveryFee, 44);
  assert.equal(booking.total, 144);
  assert.equal(booking.rentalPaidPence, 10000, "a separately paid delivery quote never changes the checkout-only rental allocation");
  assert.equal(booking.address, "10 Example Street, London, WC2N 5EJ");
  assert.equal(booking.billingAddress, "2 Existing Billing Street, London, SW1A 1AA", "A separately recorded billing address is never replaced by the delivery address");
  assert.equal(booking.activeDeliveryQuoteId, undefined);
  assert.equal(tables.get("rental_delivery_quotes").find(row => row._id === quote._id).status, "paid");
  const oneWayEvidence = JSON.parse((await state.bookingContext.handler(context, { bookingId: booking._id })).paidOneWayEvidence);
  assert.equal(oneWayEvidence.quoteId, quote._id, "collection preparation identifies the paid original leg");
  assert.equal(oneWayEvidence.amountPence, 4400);
  assert.equal(oneWayEvidence.bookingFingerprint, quoteMath.rentalDeliveryBookingFingerprint(booking));
  const originalReceipt = tables.get("rental_delivery_receipts").find(row => row._id === oneWayEvidence.receiptId);
  originalReceipt.amountPence++;
  assert.equal((await state.bookingContext.handler(context, { bookingId: booking._id })).paidOneWayEvidence, null, "inconsistent receipt evidence cannot authorize a collection quote");
  originalReceipt.amountPence--;
  originalReceipt.cardPaidPence--;
  assert.equal((await state.bookingContext.handler(context, { bookingId: booking._id })).paidOneWayEvidence, null, "a receipt that does not account for its full payment cannot authorize collection quoting");
  originalReceipt.cardPaidPence++;
  const originalIntent = quote.paymentIntentId;
  quote.paymentIntentId = undefined;
  assert.equal((await state.bookingContext.handler(context, { bookingId: booking._id })).paidOneWayEvidence, null, "a card-funded delivery needs the confirmed payment reference");
  quote.paymentIntentId = originalIntent;
  const checkoutDelivery = put("bookings", { ...booking, _id: "checkout-one-way-evidence", deliveryQuoteId: undefined,
    checkoutPaidAt: Date.now(), checkoutPaymentStatus: "paid", checkoutPaymentCurrency: "gbp", checkoutPaymentAmountPence: 14400,
    checkoutExpectedAmountPence: 14400, stripeCheckoutSessionId: "cs_checkout_original", stripePaymentIntentId: "pi_checkout_original",
    invoiceSnapshot: { fulfilment: "delivery", address: booking.address, deliveryFee: booking.deliveryFee },
    agreementSnapshot: JSON.stringify({ format: 1, version: "test", signer: "Renter", acceptedAt: Date.now(),
      documents: [{ kind: "delivery", version: "test", text: { sections: [] } }],
      particulars: { timeZone: "Europe/London", lineItems: [], fulfilment: "delivery", deliveryLegs: "one_way", deliveryTermsAccepted: true, address: booking.address, deliveryFee: booking.deliveryFee } }) });
  assert.equal(JSON.parse((await state.bookingContext.handler(context, { bookingId: checkoutDelivery._id })).paidOneWayEvidence).source, "checkout", "checkout-origin delivery retains its signed, invoiced and paid leg evidence");
  checkoutDelivery.checkoutPaymentAmountPence--;
  assert.equal((await state.bookingContext.handler(context, { bookingId: checkoutDelivery._id })).paidOneWayEvidence, null, "a mismatched checkout amount cannot authorize collection quoting");
  const paidOneWaySnapshot = { fee: booking.deliveryFee, total: booking.total, quoteId: booking.deliveryQuoteId, address: booking.address };
  await assert.rejects(prepare(booking, "delivery-duplicate-round-trip", "round_trip"), /pickup selected/i, "an existing paid delivery cannot be re-quoted as a full round trip");
  assert.deepEqual({ fee: booking.deliveryFee, total: booking.total, quoteId: booking.deliveryQuoteId, address: booking.address }, paidOneWaySnapshot, "a rejected replacement quote preserves the paid leg and its accounting");
  assert(messages.some(message => message.meta?.kind === "paylink"), "the accepted quote payment link is posted inside the rental chat");
  assert(messages.some(message => message.meta?.kind === "delivery_paid"), "payment confirmation is posted inside the rental chat");
  const oneWayProjection = rmv2Sync.mapBookingForSync(booking, new Map(), new Map(), new Map());
  assert.equal(oneWayProjection.deliveryLegs, "one_way", "the Rental Manager projection carries the paid one-way choice");
  assert.equal(oneWayProjection.fulfilment, "delivery");
  const sources = await paymentSources.rentalPaymentSources(context, booking);
  assert(sources.some(source => source.paymentIntentId === "pi_checkout_delivery_001" && source.maxPaidPence === 10000), "the original checkout refund source remains capped at its recorded rental allocation");
  assert(sources.some(source => source.paymentIntentId === "pi_delivery_001" && source.maxPaidPence === 4400), "delivery payment is included in the rental's refundable payment sources");
  const duplicateDeliveryReceipt = put("rental_delivery_receipts", { ...originalReceipt, _id: "duplicate-delivery-funding-receipt" });
  await assert.rejects(paymentSources.rentalPaymentSources(context, booking), /delivery history needs manual review/i);
  await db.delete(duplicateDeliveryReceipt._id);
  const originalIssueTime = originalReceipt.issuedAt;
  originalReceipt.issuedAt = undefined;
  await assert.rejects(paymentSources.rentalPaymentSources(context, booking), /delivery history needs manual review/i);
  originalReceipt.issuedAt = originalIssueTime;
  const returnedAt = Date.now() - 86400000;
  const inspectedItems = [{ key: "legacy:0:0", title: "Camera kit", condition: "good", details: "", openCase: false }];
  const returnedBooking = {
    ...booking,
    status: "returned",
    pickedUpAt: returnedAt - 86400000,
    actualReturnedAt: returnedAt,
    returnedAt,
    returnDecision: { actualReturnedAt: returnedAt, chargeLate: false, lateClaimReason: "", damageKept: 0, depositKept: 0, inspection: inspectedItems },
    returnStatement: { actualReturnedAt: returnedAt, inspection: inspectedItems, damageTotal: 0, damageFromHold: 0, lateAssessed: 0, lateWaived: 0, rentalRefunded: 0 },
    depositAmount: 0,
    depositHoldAmount: 0,
    lineItems: [{ ...booking.lineItems[0], start: returnedAt - 2 * 86400000, end: returnedAt - 86400000 }],
  };
  assert.equal(checkoutProof.expectedCheckoutPaymentPence(returnedBooking), 10000, "clean-return accounting reads the persisted original checkout expectation, not aggregate rental totals");
  assert.equal(checkoutProof.hasCheckoutPaymentProof(returnedBooking, checkoutProof.expectedCheckoutPaymentPence(returnedBooking)), true, "a paid delivery ledger does not invalidate the verified checkout receipt");
  assert.equal(await checkoutProof.cleanCompletedRental(context, returnedBooking, account), true, "a clean return remains eligible when delivery was settled separately");
  const futurePaid = Date.now() + 86400000;
  assert.equal(checkoutProof.hasCheckoutPaymentProof({ ...returnedBooking, checkoutPaidAt: futurePaid }, checkoutProof.expectedCheckoutPaymentPence(returnedBooking)), false, "a future checkout timestamp is not a payment receipt");
  assert.equal(await checkoutProof.cleanCompletedRental(context, { ...returnedBooking, paidConfirmedAt: futurePaid }, account), false, "a future confirmation cannot qualify a clean rental");
  assert.equal(reviewEligibility.customerReviewGate({ ...returnedBooking, checkoutPaidAt: futurePaid }), "payment_unconfirmed", "a future checkout receipt cannot authorize a review");
  for (const pickedUpAt of [undefined, 0, -1, 1.5, returnedAt + 1, Date.now() + 86400000]) {
    assert.equal(await checkoutProof.cleanCompletedRental(context, { ...returnedBooking, pickedUpAt }, account), false, `invalid pickup evidence ${pickedUpAt} cannot qualify a clean rental`);
  }
  const futureReturn = Date.now() + 86400000;
  assert.equal(await checkoutProof.cleanCompletedRental(context, { ...returnedBooking, actualReturnedAt: futureReturn, returnDecision: { ...returnedBooking.returnDecision, actualReturnedAt: futureReturn }, returnStatement: { ...returnedBooking.returnStatement, actualReturnedAt: futureReturn } }, account), false, "a future return cannot qualify as completed");
  assert.equal(reviewEligibility.customerReviewGate(returnedBooking), null, "a paid delivery quote cannot block an otherwise eligible renter review");
  const cashReceipt = { paymentIntentId: "pi_cash", stripeRefundId: "re_cash", amountPence: 5000, status: "succeeded" };
  const cashReturnedBooking = { ...returnedBooking, securityPolicyVersion: load("shared/rentalSecurity.ts").REFUNDABLE_DEPOSIT_POLICY_VERSION,
    depositAmount: 50, depositKept: 0, depositRefunded: true, depositRefundAmount: 50, depositReturnReceipts: [cashReceipt],
    total: returnedBooking.total + 50, checkoutExpectedAmountPence: 15000, checkoutPaymentAmountPence: 15000,
    returnStatement: { ...returnedBooking.returnStatement, securityPaid: 50, securityRefunded: 50 } };
  assert.equal(await checkoutProof.cleanCompletedRental(context, cashReturnedBooking, account), true, "A completed return with confirmed deposit refund remains eligible.");
  assert.equal(await checkoutProof.cleanCompletedRental(context, { ...cashReturnedBooking, depositReturnReceipts: [{ ...cashReceipt, status: "pending" }] }, account), false, "A pending provider refund does not qualify as a clean return.");

  const partialCreditAccount = put("accounts", { email: "delivery-credit@rental.invalid", blockedAt: null, sessionToken: "delivery-credit-session" });
  const partialCredit = put("credits", { accountId: partialCreditAccount._id, kind: "refund", currency: "GBP", amount: 25, remaining: 25, reason: "rental_refund", createdAt: Date.now(), expiresAt: Date.now() + 86400000, status: "active" });
  const partialCreditBooking = makeBooking(partialCreditAccount);
  const partialCreditQuote = await prepare(partialCreditBooking, "delivery-partial-credit-001");
  const foreignCreditAccount = put("accounts", { email: "delivery-foreign-credit@rental.invalid", blockedAt: null, sessionToken: "delivery-foreign-credit-session" });
  const foreignCredit = put("credits", { accountId: foreignCreditAccount._id, kind: "earned", currency: "GBP", amount: 100, remaining: 100, reason: "earned_credit", createdAt: Date.now(), expiresAt: Date.now() + 86400000, status: "active" });
  await assert.rejects(state.accept.handler(context, { token: foreignCreditAccount.sessionToken, id: partialCreditQuote._id, accepted: true, useAccountCredit: true }), /quote is unavailable/);
  assert.equal(foreignCredit.remaining, 100, "a different account cannot reserve or spend its credit on this renter's delivery quote");
  assert.equal(partialCreditBooking.activeDeliveryQuoteId, undefined, "a foreign acceptance attempt does not lock the booking");
  assert.equal((tables.get("rental_credit_reservations") ?? []).some(row => row.operationType === "delivery" && row.operationId === String(partialCreditQuote._id)), false, "a foreign acceptance attempt creates no reservation");
  const partialAccepted = await state.accept.handler(context, { token: partialCreditAccount.sessionToken, id: partialCreditQuote._id, accepted: true, useAccountCredit: true });
  assert.equal(partialAccepted.creditAppliedPence, 2500, "only explicitly selected available wallet credit is reserved");
  assert.equal(partialAccepted.cardDuePence, 1900, "Stripe is charged only the amount remaining after wallet credit");
  assert.equal(partialCredit.remaining, 25, "credit remains unspent while the card payment is pending");
  const replayedAcceptance = await state.accept.handler(context, { token: partialCreditAccount.sessionToken, id: partialCreditQuote._id, accepted: true, useAccountCredit: true });
  assert.equal(replayedAcceptance.creditAppliedPence, 2500, "replayed quote acceptance preserves the original credit allocation");
  assert.equal((tables.get("rental_credit_reservations") ?? []).filter(row => row.operationType === "delivery" && row.operationId === String(partialCreditQuote._id)).length, 1, "acceptance replay reuses one reservation");
  await assert.rejects(state.accept.handler(context, { token: partialCreditAccount.sessionToken, id: partialCreditQuote._id, accepted: true, useAccountCredit: false }), /different account-credit choice/);
  const partialLinked = await state.bindSession.handler(context, { id: partialCreditQuote._id, sessionId: "cs_test_delivery_credit_001", url: "https://checkout.stripe.com/c/pay/cs_test_delivery_credit_001", sessionParams: checkoutParams(partialAccepted) });
  assert.equal(JSON.parse(partialLinked.checkoutParams).line_items[0].price_data.unit_amount, 1900);
  const partialReservation=(tables.get("rental_credit_reservations")??[]).find(row=>row.operationType==="delivery"&&row.operationId===String(partialCreditQuote._id));
  await db.delete(partialReservation._id);
  await assert.rejects(state.markPaid.handler(context,{id:partialCreditQuote._id,sessionId:"cs_test_delivery_credit_001",paymentIntentId:"pi_delivery_credit_001",amountPence:1900}),/account-credit reservation/,"a deleted reservation cannot fund delivery");
  assert.equal(partialCredit.remaining,25);assert.equal(partialCreditBooking.fulfilment,"pickup");
  put("rental_credit_reservations",partialReservation);
  const partialPaid = await state.markPaid.handler(context, { id: partialCreditQuote._id, sessionId: "cs_test_delivery_credit_001", paymentIntentId: "pi_delivery_credit_001", amountPence: 1900 });
  assert.equal(partialPaid.paid, true);
  assert.equal(partialCredit.remaining, 0, "wallet credit is consumed once only after the card charge is confirmed");
  const replayedPartial = await state.markPaid.handler(context, { id: partialCreditQuote._id, sessionId: "cs_test_delivery_credit_001", paymentIntentId: "pi_delivery_credit_001", amountPence: 1900 });
  assert.equal(replayedPartial.already, true, "replayed payment confirmation does not consume wallet credit twice");
  assert.equal(queuedRentalSyncs.filter(id => id === partialCreditBooking._id).length, 1, "payment reconciliation replay does not enqueue a duplicate Rental Manager delivery transition");
  assert.equal(tables.get("rental_delivery_receipts").filter(row => row.bookingId === partialCreditBooking._id && scheduled.some(job => job.target === "invoice.deliveryAdjustmentEmail" && job.args.receiptId === row._id)).length, 1, "partial-credit payment and replay schedule only one invoice");
  const partialReceipt = tables.get("rental_delivery_receipts").find(row => row.quoteId === partialCreditQuote._id);
  assert.equal(partialReceipt.originalInvoiceNumber, partialCreditBooking.invoiceSnapshot?.number, "an unissued original invoice number is not invented");
  assert.equal(partialReceipt.amountPence, 4400);
  assert.equal(partialReceipt.cardPaidPence, 1900);
  assert.equal(partialReceipt.creditAppliedPence, 2500);
  assert.equal(partialCredit.remaining, 0);
  const partialSources = await paymentSources.rentalPaymentSources(context, partialCreditBooking);
  assert(partialSources.some(source => source.paymentIntentId === "pi_delivery_credit_001" && source.maxPaidPence === 1900), "refund attribution records only the original card-paid portion, not wallet credit");

  const fullCreditAccount = put("accounts", { email: "delivery-full-credit@rental.invalid", blockedAt: null, sessionToken: "delivery-full-credit-session" });
  const fullCredit = put("credits", { accountId: fullCreditAccount._id, kind: "earned", currency: "GBP", amount: 44, remaining: 44, reason: "earned_credit", createdAt: Date.now(), expiresAt: Date.now() + 86400000, status: "active" });
  const fullCreditBooking = makeBooking(fullCreditAccount);
  const fullCreditQuote = await prepare(fullCreditBooking, "delivery-full-credit-001");
  const fullAccepted = await state.accept.handler(context, { token: fullCreditAccount.sessionToken, id: fullCreditQuote._id, accepted: true, useAccountCredit: true });
  assert.equal(fullAccepted.cardDuePence, 0, "full wallet coverage settles without creating a Stripe charge");
  assert.equal(fullCreditBooking.fulfilment, "delivery");
  assert.equal(queuedRentalSyncs.filter(id => id === fullCreditBooking._id).length, 1, "fully credit-funded accepted delivery queues its one settled Rental Manager update");
  await state.accept.handler(context, { token: fullCreditAccount.sessionToken, id: fullCreditQuote._id, accepted: true, useAccountCredit: true });
  assert.equal(tables.get("rental_delivery_receipts").filter(row => row.bookingId === fullCreditBooking._id && scheduled.some(job => job.target === "invoice.deliveryAdjustmentEmail" && job.args.receiptId === row._id)).length, 1, "fully credit-funded delivery and acceptance replay schedule one supplementary invoice");
  const fullCreditReceipt = tables.get("rental_delivery_receipts").find(row => row.quoteId === fullCreditQuote._id);
  assert.equal(fullCreditReceipt.cardPaidPence, 0);
  assert.equal(fullCreditReceipt.creditAppliedPence, fullCreditReceipt.amountPence);
  assert.equal(fullCredit.remaining, 0);
  const fullSources = await paymentSources.rentalPaymentSources(context, fullCreditBooking);
  assert(!fullSources.some(source => source.paymentIntentId === fullCreditQuote.paymentIntentId), "wallet-funded delivery is not represented as card revenue");

  const failedCreditAccount = put("accounts", { email: "delivery-failed-credit@rental.invalid", blockedAt: null, sessionToken: "delivery-failed-credit-session" });
  const failedCredit = put("credits", { accountId: failedCreditAccount._id, kind: "refund", currency: "GBP", amount: 10, remaining: 10, reason: "rental_refund", createdAt: Date.now(), expiresAt: Date.now() + 86400000, status: "active" });
  const failedCreditBooking = makeBooking(failedCreditAccount);
  const failedCreditQuote = await prepare(failedCreditBooking, "delivery-failed-credit-001");
  const failedCreditAccepted = await state.accept.handler(context, { token: failedCreditAccount.sessionToken, id: failedCreditQuote._id, accepted: true, useAccountCredit: true });
  assert.equal(failedCreditAccepted.cardDuePence, 3400);
  await state.bindSession.handler(context, { id: failedCreditQuote._id, sessionId: "cs_test_delivery_credit_failed", url: "https://checkout.stripe.com/c/pay/cs_test_delivery_credit_failed", sessionParams: checkoutParams(failedCreditAccepted) });
  const failedCreditEvidence = { paymentIntentId: "pi_delivery_credit_failed", amountPence: 3400, checkedAt: Date.now() };
  await assert.rejects(state.markFailed.handler(context, { id: failedCreditQuote._id, sessionId: "cs_test_delivery_credit_failed", evidence: { ...failedCreditEvidence, amountPence: 3399 } }), /evidence does not match/i, "incorrect provider evidence cannot release reserved credit");
  assert.equal(failedCreditQuote.status, "checkout_open", "invalid evidence leaves the payment open");
  await state.markFailed.handler(context, { id: failedCreditQuote._id, sessionId: "cs_test_delivery_credit_failed", evidence: failedCreditEvidence });
  assert.equal(failedCredit.remaining, 10, "failed card payment releases the wallet reservation without spending it");
  await state.markFailed.handler(context, { id: failedCreditQuote._id, sessionId: "cs_test_delivery_credit_failed", evidence: failedCreditEvidence });
  assert.equal(failedCredit.remaining, 10, "failure reconciliation replay does not debit or duplicate the released wallet balance");
  assert.equal(await state.expire.handler(context, { id: failedCreditQuote._id, sessionId: "cs_test_delivery_credit_failed" }), false, "a later expiry cannot rewrite the failed payment result");
  assert.equal(failedCreditQuote.status, "failed");
  assert.equal(failedCreditBooking.fulfilment, "pickup");
  assert.equal((await state.customerQuote.handler(context, { token: failedCreditAccount.sessionToken, id: failedCreditQuote._id })).availableAccountCreditPence, 1000, "released credit is available again after payment failure");
  const expiredCreditBooking = makeBooking(failedCreditAccount);
  const expiredCreditQuote = await prepare(expiredCreditBooking, "delivery-expired-credit-replay-001");
  const expiredCreditAccepted = await state.accept.handler(context, { token: failedCreditAccount.sessionToken, id: expiredCreditQuote._id, accepted: true, useAccountCredit: true });
  await state.bindSession.handler(context, { id: expiredCreditQuote._id, sessionId: "cs_test_delivery_credit_expired", url: "https://checkout.stripe.com/c/pay/cs_test_delivery_credit_expired", sessionParams: checkoutParams(expiredCreditAccepted) });
  assert.equal(await state.expire.handler(context, { id: expiredCreditQuote._id, sessionId: "cs_test_delivery_credit_expired" }), true);
  assert.equal(await state.markFailed.handler(context, { id: expiredCreditQuote._id, sessionId: "cs_test_delivery_credit_expired", evidence: { paymentIntentId: "pi_delivery_credit_expired", amountPence: expiredCreditAccepted.cardDuePence, checkedAt: Date.now() } }), false, "a later failure cannot rewrite the expired quote");
  assert.equal(expiredCreditQuote.status, "expired");assert.equal(failedCredit.remaining, 10, "terminal event reordering cannot spend or duplicate released credit");

  const emptyCreditAccount = put("accounts", { email: "delivery-empty-credit@rental.invalid", blockedAt: null, sessionToken: "delivery-empty-credit-session" });
  const emptyCreditBooking = makeBooking(emptyCreditAccount);
  const emptyCreditQuote = await prepare(emptyCreditBooking, "delivery-empty-credit-001");
  await assert.rejects(state.accept.handler(context, { token: emptyCreditAccount.sessionToken, id: emptyCreditQuote._id, accepted: true, useAccountCredit: true }), /No account credit is currently available/);
  assert.equal(emptyCreditBooking.activeDeliveryQuoteId, undefined, "an empty account cannot accept a delivery quote using nonexistent credit");
  assert.equal(emptyCreditQuote.acceptedAt, undefined, "insufficient credit leaves the quote available for a card-only choice");

  const declineBooking = makeBooking();
  const declineQuote = await prepare(declineBooking, "delivery-decline-001");
  const declined = await state.decline.handler(context, { token: "renter-session", id: declineQuote._id });
  assert.equal(declined.status, "declined");
  const declinedRetry = { token: process.env.ADMIN_TOKEN, expectedAccountId: account._id, bookingId: declineBooking._id, expectedSourceAddress: declineBooking.address ?? "", expectedBookingFingerprint: quoteMath.rentalDeliveryBookingFingerprint(declineBooking), requestId: declineQuote.requestId, deliveryLegs: declineQuote.deliveryLegs, deliveryAddress: declineQuote.deliveryAddress, postcode: declineQuote.postcode };
  assert.equal((await state.retryQuote.handler(context, declinedRetry)).status, "declined", "a lost response can identify a safely declined quote instead of trapping the same retry ID");
  const declinedReplayContext = { runMutation: async () => undefined, runQuery: async (ref, args) => ref === "rentalDeliveryState.retryQuote" ? state.retryQuote.handler(context, args) : ref === "rentalDeliveryState.bookingContext" ? state.bookingContext.handler(context, args) : Promise.reject(Error("A declined replay must not reprice")) };
  const { postcode: _declinedPostcode, ...declinedActionArgs } = declinedRetry;
  assert.equal((await delivery.createQuote.handler(declinedReplayContext, declinedActionArgs)).status, "declined", "the admin action returns the terminal result without creating another quote");
  await assert.rejects(state.retryQuote.handler(context, { ...declinedRetry, deliveryAddress: "11 Other Street, London WC2N 5EJ" }), /different details/, "a declined replay must still match the original address");
  await db.patch(declineQuote._id, { checkoutSessionId: "cs_inconsistent" });
  await assert.rejects(state.retryQuote.handler(context, declinedRetry), /already closed/, "a declined quote with provider evidence needs reconciliation instead of a fresh quote");
  await db.patch(declineQuote._id, { checkoutSessionId: undefined });
  assert.equal(declineBooking.activeDeliveryQuoteId, undefined, "declining leaves the rental collection-only and unlocked");
  assert.equal(messages.filter(message => message.meta?.kind === "delivery_quote_declined" && message.meta.deliveryQuoteId === declineQuote._id).length, 1, "the team receives one chat event when the renter declines");
  await state.decline.handler(context, { token: "renter-session", id: declineQuote._id });
  assert.equal(messages.filter(message => message.meta?.kind === "delivery_quote_declined" && message.meta.deliveryQuoteId === declineQuote._id).length, 1, "declining is idempotent");
  const declineOwner = declineBooking.accountId;
  declineBooking.accountId = "transferred-account";
  await assert.rejects(state.decline.handler(context, { token: "renter-session", id: declineQuote._id }), /not available to your account/i, "a decline replay must recheck current rental ownership");
  declineBooking.accountId = declineOwner;
  await assert.rejects(state.accept.handler(context, { token: "renter-session", id: declineQuote._id, accepted: true }), /expired|already|current/i);
  const declinedMessage = messages.find(message => message.meta?.kind === "delivery_quote_declined" && message.meta.deliveryQuoteId === declineQuote._id);
  assert.match(declinedMessage.text, /this quote made no changes.*latest rental details/i, "the message describes the declined quote, not all future arrangements");
  const laterDeliveryQuote = await prepare(declineBooking, "delivery-after-declined-001", "round_trip");
  await state.accept.handler(context, { token: "renter-session", id: laterDeliveryQuote._id, accepted: true });
  await state.bindSession.handler(context, { id: laterDeliveryQuote._id, sessionId: "cs_test_delivery_after_decline", url: "https://checkout.stripe.com/c/pay/cs_test_delivery_after_decline", sessionParams: checkoutParams(laterDeliveryQuote) });
  await state.markPaid.handler(context, { id: laterDeliveryQuote._id, sessionId: "cs_test_delivery_after_decline", paymentIntentId: "pi_delivery_after_decline", amountPence: 4400 });
  assert.equal(declineBooking.fulfilment, "delivery", "a later paid quote can change the same rental to delivery");
  assert.equal(declineBooking.deliveryLegs, "round_trip");
  assert.doesNotMatch(declinedMessage.text, /remains collection.only/i, "the earlier message cannot contradict later confirmed delivery");
  await state.decline.handler(context, { token: "renter-session", id: declineQuote._id });
  assert.equal(messages.filter(message => message.meta?.kind === "delivery_quote_declined" && message.meta.deliveryQuoteId === declineQuote._id).length, 1, "a decline replay after later delivery does not post a duplicate");

  // An unaccepted/expired Studio quote does not reserve the monthly benefit.
  const expiryAccount = put("accounts", {
    email: "studio-expiry@rental.invalid", sessionToken: "studio-expiry-session",
    membershipActive: true, membershipTier: "studio", firstCleanRentalCompletedAt: Date.now() - 86400000, blockedAt: null,
  });
  const expiredBooking = makeBooking(expiryAccount);
  const expiredQuote = await prepareStudio(expiredBooking, "studio-expired-quote-001");
  await state.expire.handler(context, { id: expiredQuote._id });
  const replacementBooking = makeBooking(expiryAccount);
  const replacementQuote = await prepareStudio(replacementBooking, "studio-replacement-quote-001");
  await state.accept.handler(context, { token: expiryAccount.sessionToken, id: replacementQuote._id, accepted: true });
  assert.equal(replacementBooking.deliveryBenefitConsumed, true, "expiring an unaccepted quote leaves the month's Studio benefit available");
  assert.equal(expiredBooking.deliveryBenefitConsumed, undefined);

  // Two independent quotes may both be prepared, but serialized acceptance
  // mutations can consume the account/month entitlement only once.
  const concurrentAccount = put("accounts", {
    email: "studio-concurrent@rental.invalid", sessionToken: "studio-concurrent-session",
    membershipActive: true, membershipTier: "studio", firstCleanRentalCompletedAt: Date.now() - 86400000, blockedAt: null,
  });
  const concurrentBookingA = makeBooking(concurrentAccount), concurrentBookingB = makeBooking(concurrentAccount);
  const concurrentQuoteA = await prepareStudio(concurrentBookingA, "studio-concurrent-quote-a");
  const concurrentQuoteB = await prepareStudio(concurrentBookingB, "studio-concurrent-quote-b");
  let mutationQueue = Promise.resolve();
  const acceptSerialized = id => {
    const result = mutationQueue.then(() => state.accept.handler(context, { token: concurrentAccount.sessionToken, id, accepted: true, useAccountCredit: true }));
    mutationQueue = result.catch(() => {});
    return result;
  };
  const competingAccepts = await Promise.allSettled([
    acceptSerialized(concurrentQuoteA._id), acceptSerialized(concurrentQuoteB._id),
  ]);
  assert.equal(competingAccepts.filter(result => result.status === "fulfilled").length, 1, "only one simultaneous quote acceptance consumes the Studio benefit");
  assert.equal(competingAccepts.filter(result => result.status === "rejected").length, 1);
  assert.equal([concurrentBookingA, concurrentBookingB].filter(row => row.deliveryBenefitConsumed).length, 1);
  const winningQuote = competingAccepts[0].status === "fulfilled" ? concurrentQuoteA : concurrentQuoteB;
  const deliveredBooking = competingAccepts[0].status === "fulfilled" ? concurrentBookingA : concurrentBookingB;
  const deliveryMessagesBeforeReplay = messages.filter(message => message.meta?.kind === "delivery_paid" && message.meta.deliveryQuoteId === winningQuote._id).length;
  const replay = await state.accept.handler(context, { token: concurrentAccount.sessionToken, id: winningQuote._id, accepted: true, useAccountCredit: true });
  assert.equal(replay._id, winningQuote._id, "replaying accepted free delivery returns the original result");
  const actionReplay = await delivery.accept.handler({ runMutation: async (_ref, args) => state.accept.handler(context, args) }, { token: concurrentAccount.sessionToken, id: winningQuote._id, accepted: true, useAccountCredit: true });
  assert.equal(actionReplay.paid, true, "the public acceptance action returns the existing free delivery without a Stripe payment");
  deliveredBooking.deliveryQuoteId = 'different-quote';
  await assert.rejects(state.accept.handler(context, { token: concurrentAccount.sessionToken, id: winningQuote._id, accepted: true, useAccountCredit: true }), /no longer matches/, 'a paid quote replay must not assert delivery on a changed rental');
  await assert.rejects(delivery.accept.handler({ runMutation: async (_ref, args) => state.accept.handler(context, args) }, { token: concurrentAccount.sessionToken, id: winningQuote._id, accepted: true, useAccountCredit: true }), /no longer matches/, 'the public action must not report stale paid delivery as active');
  deliveredBooking.deliveryQuoteId = winningQuote._id;
  assert.equal(messages.filter(message => message.meta?.kind === "delivery_paid" && message.meta.deliveryQuoteId === winningQuote._id).length, deliveryMessagesBeforeReplay, "replay does not duplicate delivery confirmation");
  assert.equal(tables.get("rental_delivery_receipts").filter(row => row.bookingId === deliveredBooking._id && scheduled.some(job => job.target === "invoice.deliveryAdjustmentEmail" && job.args.receiptId === row._id)).length, 1, "free Studio delivery and both acceptance replays schedule one supplementary invoice");
  assert.equal(deliveredBooking.deliveryBenefitConsumed, true);

  // Account ID, rather than the current email alone, preserves the monthly
  // check if a renter changes their account email after using the benefit.
  concurrentAccount.email = "studio-concurrent-new-email@rental.invalid";
  const renamedEmailBooking = makeBooking(concurrentAccount);
  await assert.rejects(
    prepareStudio(renamedEmailBooking, "studio-renamed-email-quote"),
    /delivery benefit changed/i,
    "the quote boundary rejects a repeated Studio benefit even after the renter changes email",
  );
  assert.equal(renamedEmailBooking.fulfilment, "pickup", "a second email cannot bypass the account's consumed entitlement");

  const roundTripBooking = makeBooking();
  const roundTripQuote = await prepare(roundTripBooking, "delivery-round-trip-001", "round_trip");
  await state.accept.handler(context, { token: "renter-session", id: roundTripQuote._id, accepted: true });
  await state.bindSession.handler(context, { id: roundTripQuote._id, sessionId: "cs_test_delivery_round_trip", url: "https://checkout.stripe.com/c/pay/cs_test_delivery_round_trip", sessionParams: checkoutParams(roundTripQuote) });
  await state.markPaid.handler(context, { id: roundTripQuote._id, sessionId: "cs_test_delivery_round_trip", paymentIntentId: "pi_delivery_round_trip", amountPence: 4400 });
  const roundTripProjection = rmv2Sync.mapBookingForSync(roundTripBooking, new Map(), new Map(), new Map());
  assert.equal(roundTripProjection.deliveryLegs, "round_trip", "the Rental Manager projection carries the paid round-trip choice");
  assert.equal(roundTripProjection.fulfilment, "delivery");

  const failedBooking = makeBooking();
  const failedQuote = await prepare(failedBooking, "delivery-failed-001", "round_trip");
  await state.accept.handler(context, { token: "renter-session", id: failedQuote._id, accepted: true });
  await state.bindSession.handler(context, { id: failedQuote._id, sessionId: "cs_test_delivery_002", url: "https://checkout.stripe.com/c/pay/cs_test_delivery_002", sessionParams: checkoutParams(failedQuote) });
  await state.markFailed.handler(context, { id: failedQuote._id, sessionId: "cs_test_delivery_002", evidence: { paymentIntentId: "pi_delivery_failed", amountPence: failedQuote.cardDuePence ?? failedQuote.amountPence, checkedAt: Date.now() } });
  assert.equal(failedBooking.fulfilment, "pickup", "a failed payment never changes booking fulfilment");
  assert.equal(failedBooking.deliveryLegs, undefined);
  assert.equal(failedBooking.activeDeliveryQuoteId, undefined, "failed payment releases the booking lock");
  assert.equal(tables.get("rental_delivery_quotes").find(row => row._id === failedQuote._id).status, "failed");
  booking.status = "active";
  booking.returnTime = "18:00";
  const collectionRequest = put("rental_change_requests", { bookingId: booking._id, accountId: account._id, requestId: "collection-lifecycle-request", kind: "delivery", detail: "Please collect the equipment.", requestedDeliveryLegs: "collection_only", messageId: "collection-lifecycle-message", createdAt: Date.now() + 500, status: "approved" });
  const collectionArgs = { token: process.env.ADMIN_TOKEN, bookingId: booking._id, requestId: "collection-lifecycle-quote", deliveryLegs: "collection_only", deliveryAddress: booking.address };
  delete process.env.RENTAL_COLLECTION_QUOTE_ENABLED;
  await assert.rejects(createAdminQuote.handler(adminQuoteContext, collectionArgs), /existing delivery needs checking/i, "collection creation is disabled by default");
  process.env.RENTAL_COLLECTION_QUOTE_ENABLED = "true";
  await assert.rejects(createAdminQuote.handler(adminQuoteContext, { ...collectionArgs, requestId: "collection-different-address", deliveryAddress: "20 Other Street, London, SW1A 1AA" }), /existing delivery needs checking/i, "return collection cannot silently change the original delivery address");
  let pricedCollectionGroups;
  const multiReturnBooking = { ...booking, returnTime: "18:00", lineItems: [
    { ...booking.lineItems[0], qty: 1, returnTime: "18:00" },
    { ...booking.lineItems[0], start: booking.lineItems[0].start - 86400000, qty: 2, returnTime: "18:00" },
    { ...booking.lineItems[0], qty: 1, returnTime: "19:00" },
  ] };
  const multiReturnContext = {
    runMutation: async (ref, args) => ref === "adminAuth.assertAdminInternal" ? undefined : { _id: "grouped-quote", status: "awaiting_acceptance", ...args },
    runQuery: async ref => ref === "rentalDeliveryState.retryQuote" ? null : { booking: multiReturnBooking, account, paidOneWayEvidence: '{"receipt":"paid"}', deliveryRequest: { status: "approved", requestedDeliveryLegs: "collection_only", snapshot: "approved" } },
    runAction: async (ref, args) => { pricedCollectionGroups = args.groups; return { ok: true, isLondon: false, groups: args.groups.map(group => ({ ...group, oneWayFee: 44, roundTripFee: 88 })) }; },
  };
  const multiReturnQuote = await createAdminQuote.handler(multiReturnContext, { ...collectionArgs, requestId: "collection-shared-return-group" });
  assert.deepEqual(pricedCollectionGroups.map(group => group.listingIds.length), [3, 1], "collection calculator combines matching return times across different pickup dates");
  assert.equal(multiReturnQuote.baseAmountPence, 8800, "only the two separate collection trips are charged");
  const futureReturns = booking.lineItems;
  booking.lineItems = futureReturns.map(line => ({ ...line, start: Date.UTC(2019, 11, 31), end: Date.UTC(2020, 0, 1) }));
  await assert.rejects(createAdminQuote.handler(adminQuoteContext, { ...collectionArgs, requestId: "collection-after-return" }), /confirmed rental/i, "a collection cannot be quoted after the return deadline");
  booking.lineItems = futureReturns;
  booking.status = "confirmed";
  booking.lineItems = futureReturns.map(line => ({ ...line, start: Date.UTC(2019, 11, 31), end: Date.UTC(2020, 0, 1) }));
  await assert.rejects(createAdminQuote.handler(adminQuoteContext, { ...collectionArgs, requestId: "confirmed-collection-after-return" }), /confirmed rental/i, "a stale confirmed rental cannot receive a collection quote after the return deadline");
  booking.lineItems = futureReturns;
  booking.status = "active";
  const collectionResult = await createAdminQuote.handler(adminQuoteContext, collectionArgs);
  const collectionQuote = await db.get(collectionResult.id);
  assert.equal(collectionQuote.amountPence, 4400, "the quote charges a single courier leg, not another round trip");
  assert.match(collectionQuote.termsText, /existing delivery remains unchanged/i);
  assert.equal(booking.deliveryLegs, "one_way", "sending a quote does not change the rental");
  const retiredCollectionQuotes = Array.from({ length: 12 }, (_, index) => put("rental_delivery_quotes", {
    ...collectionQuote, _id: undefined, requestId: `retired-collection-${index}`, status: "expired", expiresAt: Date.now() - 10_000,
  }));
  const unrelatedCurrentQuote = put("rental_delivery_quotes", {
    ...collectionQuote, _id: undefined, requestId: "foreign-collection", accountId: unrelatedAccount._id,
  });
  assert.deepEqual(await state.savedDeliveryPaymentStatus(context, booking, account._id), {
    state: "awaiting_acceptance", legs: "collection_only", amountPence: 4400,
  }, "a current owned collection proposal takes precedence even with many retired or unrelated quotes");
  const conflictingCollectionQuote = put("rental_delivery_quotes", {
    ...collectionQuote, _id: undefined, requestId: "conflicting-collection",
  });
  assert.deepEqual(await state.savedDeliveryPaymentStatus(context, booking, account._id), { state: "review" },
    "Gaffer never chooses between competing live offers");
  await db.delete(conflictingCollectionQuote._id);
  await db.delete(unrelatedCurrentQuote._id);
  for (const quote of retiredCollectionQuotes) await db.delete(quote._id);
  booking.lineItems = futureReturns.map(line => ({ ...line, end: Date.UTC(2020, 0, 1) }));
  await assert.rejects(state.accept.handler(context, { token: account.sessionToken, id: collectionQuote._id, accepted: true }), /changed|eligible/i, "collection cannot be accepted after the return deadline");
  booking.lineItems = futureReturns;
  booking.status = "confirmed";
  booking.lineItems = futureReturns.map(line => ({ ...line, end: Date.UTC(2020, 0, 1) }));
  await assert.rejects(state.accept.handler(context, { token: account.sessionToken, id: collectionQuote._id, accepted: true }), /changed|eligible/i, "confirmed status cannot bypass the return deadline on acceptance");
  booking.lineItems = futureReturns;
  booking.status = "active";
  const realNow = Date.now;
  try {
    Date.now = () => futureReturns[0].end + 2 * 86400000;
    assert.equal((await state.quoteContext.handler(context, { id: collectionQuote._id })).current, false, "a quote becomes stale when time passes the return deadline even if the booking did not change");
  } finally { Date.now = realNow; }
  await assert.rejects(state.accept.handler(context, { token: "other-renter", id: collectionQuote._id, accepted: true }), /unavailable|tick/i);
  collectionRequest.status = "pending";
  await assert.rejects(state.accept.handler(context, { token: account.sessionToken, id: collectionQuote._id, accepted: true }), /request changed/i, "approval must remain current at acceptance");
  collectionRequest.status = "approved";
  originalReceipt.cardPaidPence--;
  await assert.rejects(state.accept.handler(context, { token: account.sessionToken, id: collectionQuote._id, accepted: true }), /changed|eligible/i, "changed evidence invalidates the quote before acceptance");
  originalReceipt.cardPaidPence++;
  await state.accept.handler(context, { token: account.sessionToken, id: collectionQuote._id, accepted: true });
  assert.equal(booking.deliveryLegs, "one_way", "acceptance alone does not activate collection");
  await state.bindSession.handler(context, { id: collectionQuote._id, sessionId: "cs_test_collection", url: "https://checkout.stripe.com/c/pay/cs_test_collection", sessionParams: checkoutParams(collectionQuote) });
  assert.equal((await state.quoteContext.handler(context, { id: collectionQuote._id })).current, true, "reconciliation keeps a valid collection payment open");
  const stableQuery = db.query;
  db.query = table => { if (table === "rental_change_requests") throw Error("transient database failure"); return stableQuery(table); };
  assert.equal((await state.quoteContext.handler(context, { id: collectionQuote._id })).current, null, "an unknown database error cannot classify a payable quote as stale");
  db.query = stableQuery;
  originalReceipt.cardPaidPence--;
  assert.equal((await state.quoteContext.handler(context, { id: collectionQuote._id })).current, false, "reconciliation identifies changed original payment evidence as stale");
  originalReceipt.cardPaidPence++;
  await state.markPaid.handler(context, { id: collectionQuote._id, sessionId: "cs_test_collection", paymentIntentId: "pi_collection_test", amountPence: 4400 });
  assert.equal(booking.deliveryLegs, "round_trip", "only confirmed payment adds return collection");
  assert.equal(booking.deliveryFee, 88, "the original delivery charge is retained and only the new leg is added");
  assert.equal(booking.total, 188);
  const collectionProjection = rmv2Sync.mapBookingForSync(booking, new Map(), new Map(), new Map());
  assert.equal(collectionProjection.deliveryLegs, "round_trip", "the paid collection projects both legs to Rental Manager");
  const previousOneWayCard = await state.customerQuote.handler(context, { token: account.sessionToken, id: quote._id });
  assert.equal(previousOneWayCard.historical, true, "the settled one-way quote becomes historical when collection supersedes its return instructions");
  assert.deepEqual(Object.keys(previousOneWayCard).sort(), ["historical", "id", "serverNow", "status"], "superseded one-way quotes cannot display an active route, current items or a payment link");
  const currentCollectionCard = await state.customerQuote.handler(context, { token: account.sessionToken, id: collectionQuote._id });
  assert.equal(currentCollectionCard.historical, true, "an active rental without proven remaining-pickup clearance only exposes the paid receipt status");
  assert.equal(currentCollectionCard.deliveryLegs, undefined, "protected current details require the remaining-pickup fence");
  assert.equal(tables.get("rental_delivery_receipts").filter(row => row.quoteId === collectionQuote._id && row.deliveryLegs === "collection_only").length, 1);
  await state.markPaid.handler(context, { id: collectionQuote._id, sessionId: "cs_test_collection", paymentIntentId: "pi_collection_test", amountPence: 4400 });
  assert.equal(booking.total, 188, "payment replay cannot charge or add the leg twice");
  assert.equal((await db.get(quote._id)).status, "paid", "the original one-way quote is retained");
  assert.equal((await db.get(originalReceipt._id)).quoteId, quote._id, "the original one-way receipt remains linked to its original quote");
  booking.status = "confirmed";
  checkoutDelivery.checkoutPaymentAmountPence++;
  put("rental_change_requests", { bookingId: checkoutDelivery._id, accountId: account._id, requestId: "checkout-collection-request", kind: "delivery", detail: "Please collect.", requestedDeliveryLegs: "collection_only", messageId: "checkout-collection-message", createdAt: Date.now(), status: "approved" });
  const checkoutCollection = await createAdminQuote.handler(adminQuoteContext, { ...collectionArgs, bookingId: checkoutDelivery._id, requestId: "checkout-collection-quote", deliveryAddress: checkoutDelivery.address });
  assert.equal((await db.get(checkoutCollection.id)).amountPence, 4400, "checkout-origin paid one-way delivery can receive a collection quote");
  await state.accept.handler(context, { token: account.sessionToken, id: checkoutCollection.id, accepted: true });
  await state.bindSession.handler(context, { id: checkoutCollection.id, sessionId: "cs_test_checkout_collection", url: "https://checkout.stripe.com/c/pay/cs_test_checkout_collection", sessionParams: checkoutParams(await db.get(checkoutCollection.id)) });
  await state.markPaid.handler(context, { id: checkoutCollection.id, sessionId: "cs_test_checkout_collection", paymentIntentId: "pi_checkout_collection", amountPence: 4400 });
  assert.equal(checkoutDelivery.deliveryLegs, "round_trip");
  const creditTopup = put("credits", { accountId: fullCreditAccount._id, kind: "refund", currency: "GBP", amount: 44, remaining: 44, reason: "rental_refund", createdAt: Date.now(), expiresAt: Date.now() + 86400000, status: "active" });
  put("rental_change_requests", { bookingId: fullCreditBooking._id, accountId: fullCreditAccount._id, requestId: "credit-collection-request", kind: "delivery", detail: "Please collect.", requestedDeliveryLegs: "collection_only", messageId: "credit-collection-message", createdAt: Date.now(), status: "approved" });
  const creditCollection = await createAdminQuote.handler(adminQuoteContext, { ...collectionArgs, bookingId: fullCreditBooking._id, requestId: "credit-collection-quote", deliveryAddress: fullCreditBooking.address });
  const creditCollectionAccepted = await state.accept.handler(context, { token: fullCreditAccount.sessionToken, id: creditCollection.id, accepted: true, useAccountCredit: true });
  assert.equal(creditCollectionAccepted.status, "paid");
  assert.equal(fullCreditBooking.deliveryLegs, "round_trip", "full account credit confirms only the purchased collection leg");
  assert.equal(creditTopup.remaining, 0);
  await state.accept.handler(context, { token: fullCreditAccount.sessionToken, id: creditCollection.id, accepted: true, useAccountCredit: true });
  assert.equal(creditTopup.remaining, 0, "credit acceptance replay does not spend credit twice");

  const restrictedOwner = put("accounts", { email: "restricted-after-payment-start@rental.invalid", blockedAt: null, sessionToken: "restricted-after-start" });
  const restrictedRental = makeBooking(restrictedOwner);
  const restrictedQuote = await prepare(restrictedRental, "restricted-after-start", "one_way");
  await state.accept.handler(context, { token: restrictedOwner.sessionToken, id: restrictedQuote._id, accepted: true });
  await state.bindSession.handler(context, { id: restrictedQuote._id, sessionId: "cs_test_restricted_after_start", url: "https://checkout.stripe.com/c/pay/cs_test_restricted_after_start", sessionParams: checkoutParams(restrictedQuote) });
  restrictedOwner.blockedAt = Date.now();
  await assert.rejects(() => state.markPaid.handler(context, { id: restrictedQuote._id, sessionId: "cs_test_restricted_after_start", paymentIntentId: "pi_restricted_after_start", amountPence: 4400 }), /no longer eligible/i, "a restriction made while checkout is open must prevent delivery fulfilment on a later payment event");
  assert.equal(restrictedRental.fulfilment, "pickup");
  assert.equal(tables.get("rental_delivery_receipts").filter(row => row.quoteId === restrictedQuote._id).length, 0);

  async function collectionFixture(label) {
    const stripeLabel = label.replaceAll("-", "_");
    const owner = put("accounts", { email: `${label}@rental.invalid`, blockedAt: null, sessionToken: `${label}-session` });
    const rental = makeBooking(owner);
    const initial = await prepare(rental, `${label}-initial`, "one_way");
    await state.accept.handler(context, { token: owner.sessionToken, id: initial._id, accepted: true });
    await state.bindSession.handler(context, { id: initial._id, sessionId: `cs_test_${stripeLabel}_initial`, url: `https://checkout.stripe.com/c/pay/cs_test_${stripeLabel}_initial`, sessionParams: checkoutParams(initial) });
    await state.markPaid.handler(context, { id: initial._id, sessionId: `cs_test_${stripeLabel}_initial`, paymentIntentId: `pi_${stripeLabel}_initial`, amountPence: 4400 });
    put("rental_change_requests", { bookingId: rental._id, accountId: owner._id, requestId: `${label}-request`, kind: "delivery", detail: "Please collect.", requestedDeliveryLegs: "collection_only", messageId: `${label}-message`, createdAt: Date.now(), status: "approved" });
    return { owner, rental, initial };
  }

  const partialCollection = await collectionFixture("collection-partial");
  const collectionCredit = put("credits", { accountId: partialCollection.owner._id, kind: "refund", currency: "GBP", amount: 15, remaining: 15, reason: "rental_refund", createdAt: Date.now(), expiresAt: Date.now() + 86400000, status: "active" });
  const partialCollectionResult = await createAdminQuote.handler(adminQuoteContext, { ...collectionArgs, bookingId: partialCollection.rental._id, requestId: "partial-collection-quote", deliveryAddress: partialCollection.rental.address });
  const partialCollectionQuote = await db.get(partialCollectionResult.id);
  await state.accept.handler(context, { token: partialCollection.owner.sessionToken, id: partialCollectionQuote._id, accepted: true, useAccountCredit: true });
  assert.equal(partialCollectionQuote.creditAppliedPence, 1500);
  assert.equal(partialCollectionQuote.cardDuePence, 2900);
  assert.equal(partialCollection.rental.deliveryLegs, "one_way", "partial credit does not activate unpaid collection");
  assert.equal(collectionCredit.remaining, 15, "partial credit is reserved, not spent before card payment");
  await state.bindSession.handler(context, { id: partialCollectionQuote._id, sessionId: "cs_test_collection_partial", url: "https://checkout.stripe.com/c/pay/cs_test_collection_partial", sessionParams: checkoutParams(partialCollectionQuote) });
  await state.markPaid.handler(context, { id: partialCollectionQuote._id, sessionId: "cs_test_collection_partial", paymentIntentId: "pi_collection_partial", amountPence: 2900 });
  await state.markPaid.handler(context, { id: partialCollectionQuote._id, sessionId: "cs_test_collection_partial", paymentIntentId: "pi_collection_partial", amountPence: 2900 });
  assert.equal(partialCollection.rental.deliveryLegs, "round_trip");
  assert.equal(partialCollection.rental.deliveryFee, 88, "partial-credit collection adds the leg once");
  assert.equal(collectionCredit.remaining, 0, "payment replay cannot spend credit twice");
  const partialCollectionReceipts = tables.get("rental_delivery_receipts").filter(row => row.quoteId === partialCollectionQuote._id);
  assert.equal(partialCollectionReceipts.length, 1);
  assert.equal(partialCollectionReceipts[0].cardPaidPence, 2900);
  assert.equal(partialCollectionReceipts[0].creditAppliedPence, 1500);
  const collectionSources = await paymentSources.rentalPaymentSources(context, partialCollection.rental);
  assert(collectionSources.some(row => row.paymentIntentId === "pi_collection_partial_initial" && row.maxPaidPence === 4400), "the original delivery remains independently refundable after collection is added");
  assert(collectionSources.some(row => row.paymentIntentId === "pi_collection_partial" && row.maxPaidPence === 2900), "collection refunds attribute only its card-funded portion");

  const failedCollection = await collectionFixture("collection-failed");
  const failedCollectionCredit = put("credits", { accountId: failedCollection.owner._id, kind: "refund", currency: "GBP", amount: 10, remaining: 10, reason: "rental_refund", createdAt: Date.now(), expiresAt: Date.now() + 86400000, status: "active" });
  const failedCollectionResult = await createAdminQuote.handler(adminQuoteContext, { ...collectionArgs, bookingId: failedCollection.rental._id, requestId: "failed-collection-quote", deliveryAddress: failedCollection.rental.address });
  const failedCollectionQuote = await db.get(failedCollectionResult.id);
  await state.accept.handler(context, { token: failedCollection.owner.sessionToken, id: failedCollectionQuote._id, accepted: true, useAccountCredit: true });
  await state.bindSession.handler(context, { id: failedCollectionQuote._id, sessionId: "cs_test_collection_failed", url: "https://checkout.stripe.com/c/pay/cs_test_collection_failed", sessionParams: checkoutParams(failedCollectionQuote) });
  const failedCollectionEvidence = { paymentIntentId: "pi_collection_failed", amountPence: 3400, checkedAt: Date.now() };
  await state.markFailed.handler(context, { id: failedCollectionQuote._id, sessionId: "cs_test_collection_failed", evidence: failedCollectionEvidence });
  await state.markFailed.handler(context, { id: failedCollectionQuote._id, sessionId: "cs_test_collection_failed", evidence: failedCollectionEvidence });
  assert.equal(failedCollection.rental.deliveryLegs, "one_way", "failed collection payment preserves the original delivery");
  assert.equal(failedCollection.rental.deliveryFee, 44);
  assert.equal(failedCollectionCredit.remaining, 10, "failure and replay release, rather than spend, reserved credit");
  assert.equal(failedCollection.rental.activeDeliveryQuoteId, undefined);
  assert.equal(tables.get("rental_delivery_receipts").filter(row => row.quoteId === failedCollectionQuote._id).length, 0);

  const freeCollection = await collectionFixture("collection-free");
  const freeQuoteContext = { ...adminQuoteContext, runAction: async () => ({ ok: true, isLondon: false, groups: [{ start, end: start + 86400000, oneWayFee: 0, roundTripFee: 0 }] }) };
  const freeCollectionResult = await createAdminQuote.handler(freeQuoteContext, { ...collectionArgs, bookingId: freeCollection.rental._id, requestId: "free-collection-quote", deliveryAddress: freeCollection.rental.address });
  const freeCollectionQuote = await db.get(freeCollectionResult.id);
  const freeAccepted = await state.accept.handler(context, { token: freeCollection.owner.sessionToken, id: freeCollectionQuote._id, accepted: true });
  assert.equal(freeAccepted.status, "paid");
  assert.equal(freeCollection.rental.deliveryLegs, "round_trip");
  assert.equal(freeCollection.rental.deliveryFee, 44, "a free collection leaves the original delivery amount intact");
  await state.accept.handler(context, { token: freeCollection.owner.sessionToken, id: freeCollectionQuote._id, accepted: true });
  const freeReceipts = tables.get("rental_delivery_receipts").filter(row => row.quoteId === freeCollectionQuote._id);
  assert.equal(freeReceipts.length, 1, "free acceptance replay creates one receipt");
  assert.equal(freeReceipts[0].cardPaidPence, 0);
  assert.equal(freeReceipts[0].creditAppliedPence, 0);
  delete process.env.RENTAL_COLLECTION_QUOTE_ENABLED;
  console.log("PASS delivery quote calculation, terms acceptance, chat payment link, paid status, failed-payment rollback, and atomic Studio monthly entitlement/replay/expiry behavior.");
})().catch(error => { console.error(error); process.exitCode = 1; });
