const assert = require("node:assert/strict");
const h = require("./lib/rentalTestHarness.cjs");
const marketingUnavailable = (index = 0) => error => error?.data?.code === "CHECKOUT_LISTING_UNAVAILABLE" &&
  Array.isArray(error.data.lineIndices) && error.data.lineIndices.length === 1 && error.data.lineIndices[0] === index;
let sessionParams;
class StripeFixture {
  static errors = { StripeInvalidRequestError: class extends Error {} };
  paymentMethodConfigurations = { retrieve: async () => ({ active: true, card: { display_preference: { value: "on" } }, apple_pay: { display_preference: { value: "off" } }, google_pay: { display_preference: { value: "off" } }, link: { display_preference: { value: "off" } } }) };
  checkout = { sessions: { create: async params => { sessionParams = params; return { id: "cs-test", url: "https://fixture.invalid/pay", status: "open", payment_status: "unpaid", payment_method_types: ["card"], metadata: params.metadata }; } } };
}
h.setMock("stripe", { default: StripeFixture });
h.setMock("../shared/rentalAgreementRelease", { RENTAL_DRAFT_RELEASE_READY: true });
h.setMock("./rentalAgreementRelease", { RENTAL_DRAFT_RELEASE_READY: true });
const checkout = h.load("convex/checkout.ts"), bookings = h.load("convex/bookings.ts"), catalog = h.load("convex/catalog.ts"), availability = h.load("convex/availability.ts"), sync = h.load("convex/sync.ts");
const legal = h.load("src/lib/legal.ts"), security = h.load("shared/rentalSecurity.ts");
const activeSecurityPolicy = security.currentRentalSecurityPolicy(process.env);
const activeAgreements = legal.agreementsForSecurityPolicy(activeSecurityPolicy, process.env.CANCELLATION_PROTECTION_POLICY_ENABLED === "true")
  .map(({ kind, version }) => ({ kind, version }));
const { londonRentalInstant } = h.load("shared/rentalWindow.ts");
Object.assign(process.env, { RMV2_WEBHOOK_URL: "https://fixture-manager.convex.site/dbcinema/booking-sync", RMV2_WEBHOOK_SECRET: "fixture-secret", RENTAL_CHECKOUT_ENABLED: "true", DIDIT_API_KEY: "test", DIDIT_WORKFLOW_ID: "test", DIDIT_WEBHOOK_SECRET: "test", DIDIT_APPLICATION_ID: "test", DIDIT_ENVIRONMENT: "sandbox", STRIPE_WEBHOOK_SECRET: "test", STRIPE_SECRET_KEY: "sk_test_fixture", STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: "pmc_fixture", INVOICE_SECRET: "test", APP_URL: "https://fixture.invalid", BUSINESS_LEGAL_NAME: "Fixture supplier", BUSINESS_INVOICE_ADDRESS: "Fixture address", RESEND_API_KEY: "test", RESEND_FROM: "DB Cinema Rentals <bookings@dbcinemarentals.com>", INBOUND_REPLY_ADDRESS: "gaffer@example.invalid", PRIVATE_VERIFICATION_EMAIL_ENABLED: "false", SHARED_STOCK_AUTHORITY_READY: "disabled", SHARED_STOCK_CHECKOUT_AUTHORITY_READY: "enabled", SHARED_STOCK_BRIDGE_EXPERIMENTAL: "true", SHARED_STOCK_WEBSITE_SECRET: "synthetic-stock-secret-at-least-32-characters" });
const unit = h.put("inventory_units", { name: "Camera", sku: "mi-24h", rmv2ItemId: "camera", quantityOwned: 1, active: true, replacementCost: 1000 });
const listing = h.put("listings", { title: "Camera", slug: "camera", category: "Cameras", itemType: "camera-body", active: true, stockMappingStatus: "complete", components: [{ inventoryUnitId: unit._id, qty: 1 }], pricing: { daily: 400 }, depositAmount: 1000 });
let checkedAt = Date.now();
global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ protocolVersion: 1, status: "success", path: "items:sharedStockForStorefront", value: [{ version: 2, turnaroundBufferMinutes: 60, checkedAt: ++checkedAt, units: [{ masterItemId: "camera", active: true, quantityOwned: 1, windows: [] }] }] }) });
const ctx = { db: h.db, scheduler: { runAfter: async () => {} },
  runAction: async (ref, args) => { assert.equal(ref, "sync.syncHyggloReservations"); return sync.syncHyggloReservations.handler(ctx, args); },
  runQuery: async (ref, args) => { if (ref === "settings.get") return { acceptingOrders: true, rentalCheckoutEnabled: true }; if (ref === "gmailConnection.canSendTransactional") return false; if (ref === "accounts._byEmail" || ref === "membershipBenefits.byRequest") return null; if (ref.startsWith("bookings.")) return bookings[ref.split(".")[1]].handler(ctx, args); if (ref === "catalog.repriceLines") return catalog.repriceLines.handler(ctx, args); if (ref.startsWith("availability.")) return availability[ref.split(".")[1]].handler(ctx, args); throw Error(`Unexpected query ${ref}`); },
  runMutation: async (ref, args) => { if (ref === "sync.applySharedStock") return sync.applySharedStock.handler(ctx, args); if (ref.startsWith("bookings.")) return bookings[ref.split(".")[1]].handler(ctx, args); throw Error(`Unexpected mutation ${ref}`); },
};
const gmailUnavailableCtx = { ...ctx, runQuery: async (ref, args) => {
  if (ref === "gmailConnection.canSendTransactional") throw Error("Synthetic Gmail bridge outage");
  return ctx.runQuery(ref, args);
} };
(async () => {
  const start = Date.UTC(2030, 0, 25), end = Date.UTC(2030, 0, 26);
  const items = [{ listingId: listing._id, title: listing.title, start, end, qty: 1, total: 800, deposit: 1000 }];
  for (const badDate of [0, 1, 8640000000000001]) {
    await assert.rejects(checkout.priceQuote.handler(ctx, { items: [{ ...items[0], start: badDate, end: badDate }], customerEmail: "fixture@example.invalid", fulfilment: "pickup" }), /valid dates/i);
  }
  const marketing = h.put("listings", { ...listing, _id: undefined, title: "Marketing camera", marketingOnly: true, marketingOnlySource: "admin" });
  const requested = [{ ...items[0], listingId: marketing._id, title: marketing.title }];
  const marketingArgs = { items: requested, customer: { email: "fixture@example.invalid", name: "Fixture Renter", phone: "+447700900123", billingAddress: "123 Fixture Street, London SW1A 1AA", billingPostcode: "SW1A 1AA" }, fulfilment: "pickup", deliveryFee: 0, expectedTotalDue: 400, expectedSavedCardLimit: 0, pickupTime: "10:00", returnTime: "10:00", agreement: { name: "Fixture Renter", requestId: "fixture-marketing-acceptance", securityHoldConsent: true, laterChargeConsent: true, lossTheftSavedCardConsent: true, documents: activeAgreements } };
  const many = { ...marketingArgs, items: Array.from({length:21},()=>({...items[0]})), selectedMembership: { tier:'plus', intro:'none', termsVersion:h.load('shared/membership.ts').MEMBERSHIP_TERMS_VERSION, requestId:'fixture-membership-checkout-request-1234567890' }, agreement: { ...marketingArgs.agreement, requestId:'fixture-line-limit-acceptance' } };
  const bookingsBefore=(h.tables.get('bookings')??[]).length, holdsBefore=(h.tables.get('reservations')??[]).length;
  await assert.rejects(checkout.start.handler(ctx,many),error=>/too many separate charges/i.test(error?.data?.message??error?.message??''),'The real payment action rejects subscription carts over the provider line limit');
  assert.equal((h.tables.get('bookings')??[]).length,bookingsBefore,'No pending booking is created for an unrepresentable cart');
  assert.equal((h.tables.get('reservations')??[]).length,holdsBefore,'No stock holds are created for an unrepresentable cart');
  assert.equal(sessionParams,undefined,'Stripe session creation is never attempted');
  process.env.PRIVATE_VERIFICATION_EMAIL_ENABLED = "true";
  await assert.rejects(checkout.start.handler(gmailUnavailableCtx,many),error=>error?.data?.code==="RENTAL_CONFIRMATION_UNAVAILABLE",
    "Gmail outage still blocks checkout when private verification email is explicitly Gmail-only");
  process.env.PRIVATE_VERIFICATION_EMAIL_ENABLED = "false";
  await assert.rejects(checkout.priceQuote.handler(ctx, { items: requested, customerEmail: marketingArgs.customer.email, fulfilment: "pickup", pickupTime: "10:00", returnTime: "10:00" }), marketingUnavailable());
  await assert.rejects(checkout.start.handler(ctx, marketingArgs), marketingUnavailable());
  await assert.rejects(checkout.start.handler(ctx, marketingArgs), marketingUnavailable(), "retry remains blocked");
  const mixed = { ...marketingArgs, items: [items[0], requested[0]], agreement: { ...marketingArgs.agreement, requestId: "fixture-mixed-marketing-acceptance" } };
  await assert.rejects(checkout.priceQuote.handler(ctx, { items: mixed.items, customerEmail: mixed.customer.email, fulfilment: "pickup", pickupTime: "10:00", returnTime: "10:00" }), marketingUnavailable(1));
  await assert.rejects(checkout.start.handler(ctx, mixed), marketingUnavailable(1), "adding valid equipment cannot launder an unavailable request");
  assert.equal(sessionParams, undefined, "a forged marketing request cannot reach Stripe");
  assert.equal((h.tables.get("reservations") ?? []).length, 0, "a marketing request cannot reserve physical stock");
  const quote = await checkout.priceQuote.handler(ctx, { items, customerEmail: "fixture@example.invalid", fulfilment: "pickup", pickupTime: "10:00", returnTime: "10:00" });
  assert.equal(quote.items[0].total, 400);
  const duplicateQuote = await checkout.priceQuote.handler(ctx, { items: [{...items[0],pickupTime:'10:00',returnTime:'10:00'},{...items[0],pickupTime:'10:00',returnTime:'11:00'}], customerEmail: 'fixture@example.invalid', fulfilment: 'pickup' });
  assert.deepEqual(duplicateQuote.items.map(line=>line.total),[400,800], 'Duplicate quantities retain independent timed prices on the authoritative quote');
  await assert.rejects(checkout.priceQuote.handler(ctx, {items:[{...items[0],qty:2}],customerEmail:'fixture@example.invalid',fulfilment:'pickup',pickupTime:'10:00',returnTime:'10:00'}), /one item|quantity|line/i, 'A forged multi-quantity line cannot bypass per-unit pricing');
  const secondUnit = h.put("inventory_units", { name: "Lens", sku: "mi-24h-lens", rmv2ItemId: "lens", quantityOwned: 1, active: true, replacementCost: 1000 });
  const secondListing = h.put("listings", { title: "Lens", slug: "lens", category: "Lenses", active: true, stockMappingStatus: "complete", components: [{ inventoryUnitId: secondUnit._id, qty: 1 }], pricing: { daily: 200 }, depositAmount: 1000 });
  const mixedClocks = await checkout.priceQuote.handler(ctx, { items: [
    { ...items[0], pickupTime: "10:00", returnTime: "10:00" },
    { ...items[0], listingId: secondListing._id, title: secondListing.title, pickupTime: "10:00", returnTime: "11:00" },
  ], customerEmail: "fixture@example.invalid", fulfilment: "pickup", pickupTime: "10:00", returnTime: "10:00" });
  assert.deepEqual(mixedClocks.items.map(item => item.total), [400, 400], "each item's selected time independently determines whether a second day is charged");
  const sameClocks = await checkout.priceQuote.handler(ctx, { items: [
    { ...items[0], pickupTime: "10:00", returnTime: "10:00" },
    { ...items[0], listingId: secondListing._id, title: secondListing.title, pickupTime: "10:00", returnTime: "10:00" },
  ], customerEmail: "fixture@example.invalid", fulfilment: "pickup", pickupTime: "10:00", returnTime: "10:00" });
  assert.deepEqual(sameClocks.items.map(item => item.total), [400, 200], "bringing one item back within 24 hours changes only that item's price");
  const consentLines=[{...items[0],pickupTime:'10:00',returnTime:'10:00'},{...items[0],listingId:secondListing._id,title:secondListing.title,pickupTime:'10:00',returnTime:'10:00'}];
  await h.db.patch(listing._id,{pricing:{daily:350}});await h.db.patch(secondListing._id,{pricing:{daily:250}});
  let consentWrite;
  const consentCtx={...ctx,runQuery:async(ref,params)=>ref==='availability.forCartLines'?{lines:consentLines.map(()=>({ok:true}))}:ctx.runQuery(ref,params),runMutation:async(ref,params)=>{if(ref==='bookings.createPending'){consentWrite=params;throw Error('synthetic-stop-before-write')}return ctx.runMutation(ref,params)}};
  await assert.rejects(checkout.start.handler(consentCtx,{items:consentLines,customer:{email:'fixture@example.invalid',name:'Fixture Renter',phone:'+447700900123',billingAddress:'123 Fixture Street, London SW1A 1AA',billingPostcode:'SW1A 1AA'},fulfilment:'pickup',deliveryFee:0,expectedTotalDue:sameClocks.combinedTotalDue,expectedSavedCardLimit:sameClocks.savedCardLimit,expectedQuoteProof:sameClocks.quoteProof,pickupTime:'10:00',returnTime:'10:00',agreement:{name:'Fixture Renter',requestId:'fixture-equal-total-test-01',securityHoldConsent:true,laterChargeConsent:true,lossTheftSavedCardConsent:true,documents:activeAgreements}}),error=>error?.data?.code==='CHECKOUT_TERMS_CHANGED');
  assert.equal(consentWrite,undefined,'changed line prices cannot reach booking creation despite an equal total');
  await h.db.patch(listing._id,{pricing:{daily:400}});await h.db.patch(secondListing._id,{pricing:{daily:200}});
  const args = { items, checkoutPhotoCapability: require('./lib/checkoutPhotoFixture.cjs').stagePhoto(h, 'fixture@example.invalid').capability, customer: { email: "fixture@example.invalid", name: "Fixture Renter", phone: "+447700900123", billingAddress: "123 Fixture Street, London SW1A 1AA", billingPostcode: "SW1A 1AA" }, fulfilment: "pickup", deliveryFee: 0, expectedTotalDue: quote.combinedTotalDue, expectedSavedCardLimit: quote.savedCardLimit, expectedQuoteProof:quote.quoteProof, pickupTime: "10:00", returnTime: "10:00", agreement: { name: "Fixture Renter", requestId: "fixture-24-hour-acceptance", securityHoldConsent: true, laterChargeConsent: true, lossTheftSavedCardConsent: true, documents: activeAgreements } };
  for(const proof of [undefined,`${Date.now()+60000}.${'0'.repeat(64)}`,`${Date.now()-1}.${quote.quoteProof.split('.')[1]}`]) {
    await assert.rejects(checkout.start.handler(ctx,{...args,expectedQuoteProof:proof}),error=>error?.data?.code==='CHECKOUT_TERMS_CHANGED'&&error.data.freshAcceptanceRequired===true);
    assert.equal((h.tables.get('bookings')??[]).length,bookingsBefore,'stale clients and forged or expired proofs cannot write bookings');
  }
  assert((await checkout.start.handler(gmailUnavailableCtx, args)).url,
    "ordinary checkout still succeeds through configured Resend when the optional Gmail readiness query fails");
  const booking = (h.tables.get("bookings") ?? []).find(row => row.agreementRequestId === args.agreement.requestId);
  assert(booking);
  assert.equal(booking.lineItems[0].lineTotal, 400);
  assert.equal(booking.lineItems[0].returnTime, "10:00");
  const agreement = JSON.parse(booking.agreementSnapshot);
  assert.equal(agreement.particulars.lineItems[0].lineTotal, 400);
  assert.equal(agreement.particulars.lineItems[0].returnTime, "10:00");
  const hold = (h.tables.get("reservations") ?? []).find(row => row.bookingId === booking._id && row.status === "hold");
  assert.equal(hold.start, londonRentalInstant(start, "10:00"));
  assert.equal(hold.end, londonRentalInstant(end, "10:00") + 3600000);
  assert.equal(sessionParams.line_items.reduce((sum, item) => sum + item.price_data.unit_amount * item.quantity, 0), quote.combinedTotalDue * 100);
  console.log("PASS 24-hour global-clock quote, checkout, signed agreement, stock and synthetic Stripe parity with staged photo");
})().catch(error => { console.error(error); process.exitCode = 1; });
