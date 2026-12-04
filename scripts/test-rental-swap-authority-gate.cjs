const assert = require("node:assert/strict");
require("./test-shared-stock-writer-inventory.cjs");
const { load, db, tables } = require("./lib/rentalTestHarness.cjs");

process.env.ADMIN_TOKEN = "swap-authority-fixture";
process.env.RENTAL_ITEM_SWAP_ENABLED = "true";
const state = load("convex/rentalSwapState.ts");
const { bookingClaimEnabled } = load("convex/bookingStockClaims.ts");
const { checkoutStockAuthorityAvailable, isCheckoutStockRequest, rentalItemSwapFeatureReady, swapAuthorityAvailable } = load("convex/lib/rentalSwapAuthority.ts");
const ctx = { db, scheduler: { runAfter: async () => {} } };
const args = { token: process.env.ADMIN_TOKEN, bookingId: "booking-fixture", lineIndex: 0, newListingId: "listing-fixture" };

(async () => {
  assert.equal(await state.readiness.handler(ctx,{token:process.env.ADMIN_TOKEN}),false,'A feature flag cannot expose the selector without shared authority');
  assert.equal(await state.readiness.handler(ctx,{token:'foreign'}),false,'The readiness check is admin-scoped');
  assert.equal((await state.previewForAdmin.handler(ctx,args)).ok,false,'The selector quote fails closed without shared authority');
  await assert.rejects(state.preview.handler(ctx, args), /temporarily unavailable.*stock coordination/);
  await assert.rejects(state.propose.handler(ctx, { ...args, requestId: "swap-fixture-123456", quoteSnapshot: "fixture", confirmed: true }), /temporarily unavailable.*stock coordination/);
  process.env.RMV2_OUTBOUND_ENABLED = "false";
  assert.equal(await state.readiness.handler(ctx,{token:process.env.ADMIN_TOKEN}),false,'Swap readiness requires outbound Rental Manager booking sync');
  assert.equal((await state.previewForAdmin.handler(ctx,args)).ok,false,'A paused outbound booking sync hides new swap quotes');
  await assert.rejects(state.preview.handler(ctx,args),/Rental Manager booking sync is paused/);
  await assert.rejects(state.propose.handler(ctx,{...args,requestId:"swap-outbound-paused-1234",quoteSnapshot:"fixture",confirmed:true}),/Rental Manager booking sync is paused/);
  assert.equal((tables.get("rental_item_swaps") ?? []).length, 0, 'A paused outbound sync cannot create a swap proposal');
  assert.equal((tables.get("reservations") ?? []).length, 0, 'A paused outbound sync cannot create a stock reservation');
  delete process.env.RMV2_OUTBOUND_ENABLED;
  assert.equal((tables.get("rental_item_swaps") ?? []).length, 0);
  assert.equal((tables.get("reservations") ?? []).length, 0);

  process.env.SHARED_STOCK_CHECKOUT_AUTHORITY_READY = "enabled";
  process.env.SHARED_STOCK_BRIDGE_EXPERIMENTAL = "true";
  process.env.RMV2_WEBHOOK_URL = "https://manager.convex.site/dbcinema/booking-sync";
  process.env.SHARED_STOCK_WEBSITE_SECRET = "s".repeat(32);
  delete process.env.SHARED_STOCK_AUTHORITY_READY;
  assert.equal(checkoutStockAuthorityAvailable(), true, "checkout uses its dedicated, configured manager authority");
  assert.equal(bookingClaimEnabled(), true, "paid checkout recovery uses the same dedicated authority");
  assert.equal(swapAuthorityAvailable(), false, "checkout readiness does not enable the separate swap authority");
  assert.equal(rentalItemSwapFeatureReady(), false, "swap actions stay closed without their own global authority flag");
  assert.equal(isCheckoutStockRequest({ operation: "acquire", args: { requestId: "booking_booking-fixture", items: [] } }), true);
  assert.equal(isCheckoutStockRequest({ operation: "acquire", args: { requestId: "swap-fixture-123456", items: [] } }), false);
  assert.equal(isCheckoutStockRequest({ operation: "beginExecution", args: { id: "booking_fixture", fingerprint: "fingerprint", executionKey: "booking_execution_fixture" } }), true);
  assert.equal(isCheckoutStockRequest({ operation: "beginExecution", args: { id: "swap_fixture", fingerprint: "fingerprint", executionKey: "execution_fixture" } }), false);
  assert.equal(isCheckoutStockRequest({ operation: "acquirePaidBooking", args: {} }), true);
  assert.equal(isCheckoutStockRequest({ operation: "releaseBooking", args: {} }), true);
  assert.equal(isCheckoutStockRequest({ operation: "acquireZero", args: {} }), false);
  console.log("PASS swap authority: enabling the feature flag alone cannot create a proposal or reservation.");
})().catch(error => { console.error(error); process.exitCode = 1; });
