const assert = require("node:assert/strict");
const { spawn, execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { promisify } = require("node:util");
const { randomBytes, randomUUID } = require("node:crypto");
const { ConvexHttpClient } = require("convex/browser");
const { makeFunctionReference } = require("convex/server");
const { copySourceSnapshot, digestEntries, sourceEntries } = require("./lib/stockHarnessProvenance.cjs");
const fixturePostcodeLookup = require("./lib/fixturePostcodeLookup.cjs");
const { installHostedProviderFixtures, startHostedStripe } = require("./lib/localHostedStripeCheckout.cjs");

const root = path.resolve(__dirname, "..");
const run = promisify(execFile);
const expectConfigurationRejection = process.argv.includes("--stripe-sandbox-guard");
const hosted = process.argv.includes("--stripe-hosted") || expectConfigurationRejection;
const offline = process.env.DBC_CHECKOUT_OFFLINE === "1";
const browserOnlyFiles = ["next.config.ts", "postcss.config.mjs", "public", "scripts/lib/headlessChrome.cjs", "scripts/lib/localCheckoutDateBrowser.cjs", "scripts/test-membership-browser.cjs"];
const fixture = `
import { action, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
export const seed = mutation({
  args: {},
  handler: async (ctx) => {
    await ctx.db.insert("settings", { acceptingOrders: true, deliveryMarginPct: 0 });
    await ctx.db.insert("normalized_account_email_migrations", { key: "accounts-v1", cursor: null, complete: true, updatedAt: Date.now() });
    const inventoryUnitId = await ctx.db.insert("inventory_units", {
      sku: "synthetic-camera", name: "Synthetic camera", active: true, quantityOwned: 3, replacementCost: 800
      ${hosted ? ', rmv2ItemId: "synthetic-camera"' : ''}
    });
    const listing = {
      slug: "synthetic-camera", title: "Synthetic camera", category: "Cameras", active: true,
      pricing: { daily: 50 }, depositAmount: 800, components: [{ inventoryUnitId, qty: 1 }],
      sizeScore: 2, weightKg: 1
    };
    const standardId = await ctx.db.insert("listings", listing);
    const minimumId = await ctx.db.insert("listings", { ...listing, slug: "synthetic-three-day-camera", minimumRentalDays: 3 });
    const accessoryId = await ctx.db.insert("listings", {
      ...listing, slug: "synthetic-accessory", title: "Synthetic camera accessory", itemType: "accessory", pricing: { daily: 10 },
    });
    return { standardId, minimumId, accessoryId };
  },
});
export const effects = query({
  args: {},
  handler: async (ctx) => ({
    bookings: (await ctx.db.query("bookings").take(4)).length,
    reservations: (await ctx.db.query("reservations").take(1)).length,
    accounts: (await ctx.db.query("accounts").take(2)).length,
    stagedPhotos: (await ctx.db.query("checkout_profile_photos").take(3)).length,
  }),
});
export const hostedPayment = query({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const bookings = await ctx.db.query("bookings").take(4);
    const booking = bookings.find(row => row.stripeCheckoutSessionId === sessionId);
    if (!booking) return null;
    const holds = await ctx.db.query("reservations").withIndex("by_booking", q => q.eq("bookingId", booking._id)).take(20);
    const paidEmails = await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q => q.eq("bookingId", booking._id).eq("kind", "paid_verification")).take(3);
    return {
      bookingId: booking._id,
      status: booking.status,
      checkoutPaid: !!booking.checkoutPaidAt,
      hasHeldStock: holds.some(hold => hold.status === "hold" && hold.holdExpiresAt === undefined),
      savedCard: booking.savedCardStatus === "saved",
      bookingCount: bookings.length,
      reservationIds: holds.map(hold => hold._id),
      paidEmailIds: paidEmails.map(email => email._id),
    };
  },
});
export const guestPhotoState = query({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const booking = await ctx.db.get(bookingId);
    const account = booking?.accountId ? await ctx.db.get(booking.accountId) : null;
    const photo = await ctx.db.query("checkout_profile_photos").withIndex("by_booking", q => q.eq("bookingId", bookingId)).unique();
    return { staged: !!photo, hasAvatar: !!account?.avatarStorageId };
  },
});
export const guestMailState = query({
  args: { bookingId: v.id("bookings") },
  handler: async (ctx, { bookingId }) => {
    const row = await ctx.db.query("rental_email_deliveries").withIndex("by_booking_kind", q => q.eq("bookingId", bookingId).eq("kind", "paid_verification")).first();
    return row && { state: row.state, attempts: row.attempts, transport: row.transport, prepared: !!row.payloadStorageId };
  },
});
export const advanceBasketFixture = mutation({
  args: { id: v.id("checkout_recoveries"), expectedStage: v.union(v.literal("day_one"), v.literal("week_one")) },
  handler: async (ctx, { id, expectedStage }) => {
    const row = await ctx.db.get(id);
    if (!row || row.state !== "waiting" || row.leaseUntil || row.followupStage !== expectedStage)
      throw Error("No eligible synthetic basket reminder");
    const expectedDelay = (expectedStage === "day_one" ? 1 : 7) * 86400000;
    if (row.dueAt - row.updatedAt !== expectedDelay) throw Error("Unexpected interval on the real worker's reminder record");
    const shift = Math.max(0, row.dueAt - Date.now() + 1000);
    await ctx.db.patch(id, {
      updatedAt: row.updatedAt - shift,
      dueAt: row.dueAt - shift,
      ...(row.deliveredAt === undefined ? {} : { deliveredAt: row.deliveredAt - shift }),
    });
  },
});
export const processBasketFixture = action({
  args: {},
  handler: async (ctx): Promise<{ sent: number }> => ctx.runAction(internal.checkoutRecoveryMail.processDue, {}),
});
export const signedCheckout = query({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const booking = (await ctx.db.query("bookings").take(4)).find(row => row.stripeCheckoutSessionId === sessionId);
    return booking ? {
      acceptedAt: booking.agreementSignedAt,
      savedCardConsentAt: booking.laterChargeConsentAt,
      securityConsentAt: booking.securityHoldConsentAt,
      documents: booking.agreementDocs,
      snapshot: booking.agreementSnapshot,
    } : null;
  },
});
export const seedStockSnapshot = mutation({
  args: {},
  handler: async (ctx) => {
    const checkedAt = Date.now();
    const key = "shared-stock-v1";
    const existing = await ctx.db.query("rmv2_sync_state").withIndex("by_key", q => q.eq("key", key)).unique();
    const state = { key, status: "ok" as const, lastSyncedAt: checkedAt, cursor: JSON.stringify({ checkedAt }) };
    if (existing) return ctx.db.patch(existing._id, state);
    return ctx.db.insert("rmv2_sync_state", state);
  },
});
export const seedCheckoutAccount = mutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const profile = {
      email: "signed-in@example.invalid",
      name: "Signed-In Renter",
      phone: "+442079460001",
      address: "3 Fixture Street, London SW1A 2AA",
    };
    const accountId = await ctx.db.insert("accounts", {
      ...profile, normalizedEmail: profile.email, createdAt: now, emailVerifiedAt: now, referralCode: "DBC-LOCALCHECKOUT",
    });
    const token = "local-checkout-fixture-session";
    await ctx.db.insert("sessions", { token, accountId, createdAt: now, expiresAt: now + 86_400_000 });
    return { ...profile, token, accountId };
  },
});
export const seedCheckoutCredit = mutation({
  args: { accountId: v.id("accounts") },
  handler: async (ctx, { accountId }) => {
    const now = Date.now();
    return ctx.db.insert("credits", { accountId, amount: 50, remaining: 50, currency: "GBP", kind: "refund",
      reason: "Synthetic hosted checkout credit", createdAt: now, expiresAt: now + 86_400_000, status: "active" });
  },
});
`;

async function main() {
  if (offline) {
    assert(!hosted, "Hosted Stripe must run separately with an explicitly configured disposable sandbox");
    assert(process.platform === "linux" && fs.readlinkSync("/proc/self/ns/net") !== fs.readlinkSync("/proc/1/ns/net"),
      "Offline checkout requires a separate Linux network namespace");
  }
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-checkout-convex-"));
  let localBackend;
  let hostedStripe;
  let backendOutput = "";
  const stop = async () => {
    if (localBackend?.pid && localBackend.exitCode === null && localBackend.signalCode === null) {
      try { process.kill(-localBackend.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
      for (let attempt = 0; attempt < 30 && localBackend.exitCode === null && localBackend.signalCode === null; attempt++) await delay(100);
      if (localBackend.exitCode === null && localBackend.signalCode === null) {
        try { process.kill(-localBackend.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
      }
    }
    fs.rmSync(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]]) {
    process.once(signal, () => { stop().finally(() => process.exit(code)); });
  }
  try {
    console.log("CHECKOUT SOURCE", copySourceSnapshot(root, workspace));
    if (process.argv.includes("--browser") && !hosted) {
      const before = digestEntries(root, browserOnlyFiles);
      for (const entry of browserOnlyFiles) {
        const target = path.join(workspace, entry);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.cpSync(path.join(root, entry), target, { recursive: true });
      }
      assert.equal(digestEntries(workspace, browserOnlyFiles), before, "Checkout browser inputs changed while copying");
      assert.equal(digestEntries(root, browserOnlyFiles), before, "Checkout browser inputs changed during snapshot creation");
      assert.equal(digestEntries(root, sourceEntries), digestEntries(workspace, sourceEntries), "Checkout source changed while copying browser inputs");
      console.log("CHECKOUT BROWSER INPUTS", before);
    }
    fs.symlinkSync(path.join(root, "node_modules"), path.join(workspace, "node_modules"), "dir");
    fs.rmSync(path.join(workspace, "convex", "crons.ts"));
    fs.writeFileSync(path.join(workspace, "convex", "siteHttp.ts"), 'import { httpAction } from "./_generated/server";\nexport const siteRequest = httpAction(async () => new Response(null, { status: 404 }));\n');
    fs.writeFileSync(path.join(workspace, "convex", "siteHttpNode.ts"), '"use node";\nimport { v } from "convex/values";\nimport { internalAction } from "./_generated/server";\nexport const handleSiteRequest = internalAction({ args: { method: v.string(), url: v.string(), headers: v.array(v.array(v.string())), bodyBase64: v.optional(v.string()) }, handler: async () => ({ status: 404, headers: [], bodyBase64: "" }) });\n');
    fs.writeFileSync(path.join(workspace, "convex", "checkout_runtime_fixture.ts"), fixture);
    fixturePostcodeLookup(workspace, ["SW1A2AA"]);
    if (hosted) installHostedProviderFixtures(workspace);
    console.log("CHECKOUT FIXTURE", digestEntries(workspace, sourceEntries));
    const env = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      XDG_CONFIG_HOME: path.join(workspace, "config"),
      CONVEX_AGENT_MODE: "anonymous",
    };
    const cli = path.join(root, "node_modules", ".bin", "convex");
    const args = ["dev", "--typecheck", "disable", "--codegen", "disable", "--tail-logs", hosted ? "always" : "disable"];
    const backendCache = path.join(os.homedir(), ".cache", "convex", "binaries");
    const cachedBackend = fs.existsSync(backendCache) && fs.readdirSync(backendCache).sort().reverse().find(name =>
      /^precompiled-[\w.-]+$/.test(name) && fs.existsSync(path.join(backendCache, name, "convex-local-backend")));
    if (offline) {
      assert(cachedBackend, "Offline checkout requires a cached local Convex backend");
      const versionStub = path.join(workspace, "convex-version-stub.cjs");
      fs.writeFileSync(versionStub, `
const fetchOriginal = globalThis.fetch;
globalThis.fetch = (input, ...args) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.href === "https://version.convex.dev/v1/local_backend_version") {
    return Promise.resolve(Response.json({version:${JSON.stringify(cachedBackend)}}));
  }
  if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") {
    return Promise.reject(Error("External fetch blocked by checkout fixture"));
  }
  return fetchOriginal(input, ...args);
};
`);
      env.NODE_OPTIONS = `--require=${versionStub}`;
      args.push("--local-backend-version", cachedBackend);
    }
    localBackend = spawn(cli, args, { cwd: workspace, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    for (const stream of [localBackend.stdout, localBackend.stderr]) stream.on("data", data => {
      output += data;
      if (hosted) backendOutput = (backendOutput + data.toString()).slice(-40_000);
    });
    for (let attempt = 0; attempt < 180 && !output.includes("Convex functions ready!") && !output.includes("✘ [ERROR]") && localBackend.exitCode === null; attempt++) await delay(1000);
    const endpoint = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
    assert(endpoint && output.includes("Convex functions ready!") && fs.existsSync(path.join(workspace, ".convex", "local", "default", "config.json")), output.slice(-3000));
    const client = new ConvexHttpClient(endpoint);
    const set = (key, value) => run(cli, ["env", "set", key, value], { cwd: workspace, env, timeout: 15000 });
    const setSecret = async (key, value) => {
      const file = path.join(workspace, "provider-secret");
      try {
        fs.writeFileSync(file, value, { mode: 0o600, flag: "wx" });
        await run(cli, ["env", "set", key, "--from-file", file], { cwd: workspace, env, timeout: 15000 });
      } catch {
        throw Error(`Could not configure ${key} on the isolated Convex fixture`);
      } finally { fs.rmSync(file, { force: true }); }
    };
    const fixtureRef = operation => makeFunctionReference(`checkout_runtime_fixture:${operation}`);
    const { standardId: listingId, minimumId, accessoryId } = await client.mutation(fixtureRef("seed"), {});
    await set("RENTAL_CHECKOUT_ENABLED", "true");
    const dayMs = 86_400_000;
    const start = (Math.floor(Date.now() / dayMs) + 30) * dayMs;
    const item = { listingId, title: "Synthetic camera", start, end: start, qty: 1, total: 0, deposit: 0, pickupTime: "10:00", returnTime: "18:00" };
    const pickup = { items: [item], customerEmail: "", fulfilment: "pickup" };
    const payment = {
      items: [item], fulfilment: "pickup", deliveryFee: 0, expectedTotalDue: 50,
      customer: { email: "renter@example.invalid", name: "Synthetic Renter", phone: "+442079460000", billingAddress: "1 Test Street, London SW1A 2AA" },
    };
    const settings = () => client.query(makeFunctionReference("settings:get"), {});
    const quote = args => client.action(makeFunctionReference("checkout:priceQuote"), args);
    const pay = args => client.action(makeFunctionReference("checkout:start"), args);
    assert.equal((await settings()).rentalCheckoutEnabled, false);
    await assert.rejects(quote(pickup), /temporarily paused/i);
    await assert.rejects(pay(payment), /stock coordination is unavailable/i);

    await set("SHARED_STOCK_CHECKOUT_AUTHORITY_READY", "enabled");
    await set("SHARED_STOCK_BRIDGE_EXPERIMENTAL", "true");
    await set("RMV2_WEBHOOK_URL", "https://checkout-fixture.convex.site/dbcinema/booking-sync");
    await set("SHARED_STOCK_WEBSITE_SECRET", "synthetic-stock-secret-12345678901234567890");
    await set("INVOICE_SECRET", "synthetic-invoice-secret-12345678901234567890");
    assert.equal((await settings()).checkoutEnabled, true, "Standalone checkout need not be paused by the rental reply route");
    assert.equal((await settings()).rentalCheckoutEnabled, false, "Missing reply route pauses rental checkout even when Manager is ready");
    await assert.rejects(quote(pickup), error => error?.data?.code === "CHECKOUT_PAUSED");
    await set("INBOUND_REPLY_ADDRESS", "gaffer@example.invalid");
    assert.equal((await settings()).rentalCheckoutEnabled, true);
    assert.equal((await settings()).rentalPaymentReady, false, "Missing provider configuration blocks payment without turning off live pricing");
    const baseline = await quote(pickup);
    assert.equal(baseline.subtotal, 50, "Quote reprices the zero-price browser line from stored inventory");
    assert.equal(typeof baseline.quoteProof, "string", "Pickup receives a signed proof");
    for (const [pickupTime, returnTime] of [["07:00", "08:00"], ["10:00", "23:00"]]) {
      await assert.rejects(quote({ ...pickup, items: [{ ...item, pickupTime, returnTime }] }), error =>
        error?.data?.code === "RENTAL_TIME_OUTSIDE_HOURS" && /09:00–22:00/.test(error.data.message),
      "An off-hours basket returns a recovery message instead of signing a quote");
    }
    await assert.rejects(quote({ ...pickup, pickupTime: "07:00", items: [{ ...item, pickupTime: undefined }] }), error =>
      error?.data?.code === "RENTAL_TIME_OUTSIDE_HOURS", "Inherited booking times obey the same hours");
    const unscheduled = await quote({ ...pickup, items: [{ ...item, pickupTime: undefined, returnTime: undefined }] });
    assert.equal(unscheduled.subtotal, 50, "An incomplete basket can still preview its price");
    const quarterHour = await quote({ ...pickup, items: [{ ...item, pickupTime: "10:15" }] });
    assert.equal(typeof quarterHour.quoteProof, "string", "An in-hours historic quarter-hour preference remains quotable");
    const staleAccessory = { ...item, listingId: accessoryId, offerType: "checkout-accessory-v1" };
    await assert.rejects(quote({ ...pickup, items: [item, staleAccessory] }), error =>
      error?.data?.code === "ACCESSORY_OFFER_CHANGED" && JSON.stringify(error.data.lineIndices) === "[1]",
    "The production-shaped Convex client receives the exact stale offer index after the basket loses eligibility");
    assert.equal((await quote(pickup)).subtotal, 50, "An explicit removal restores the regular equipment quote");
    for (const promoCode of ["db10off", "DBC-INVALID"]) {
      await assert.rejects(quote({ ...pickup, promoCode }), error =>
        error?.data?.code === "CHECKOUT_PROMO_UNAVAILABLE" && error.data.message === "This code can’t be applied to this checkout.");
    }
    assert.equal((await quote(pickup)).subtotal, 50, "Clearing the stale code leaves the regular item and price intact");
    const minimumItem = { ...item, listingId: minimumId, end: start + 2 * dayMs, returnTime: item.pickupTime };
    await assert.rejects(quote({ ...pickup, items: [minimumItem] }), error =>
      error?.data?.code === "MINIMUM_RENTAL_DAYS" && /at least 3 rental days/i.test(error.data.message));
    const qualifiedMinimum = await quote({ ...pickup, items: [{ ...minimumItem, returnTime: "11:00" }] });
    assert.equal(qualifiedMinimum.subtotal, 135, "The started third day qualifies for the listing minimum and rate");
    const deliveryParams = { fulfilment: "delivery", deliveryPostcode: "SW1A 2AA", deliveryLegs: "round_trip" };
    const deliveryArgs = { ...pickup, ...deliveryParams };
    const missing = await quote(deliveryArgs);
    const postcodeOnly = await quote({ ...deliveryArgs, address: "SW1A     2AA" });
    const fragment = await quote({ ...deliveryArgs, address: "A, SW1A 2AA" });
    const wrong = await quote({ ...deliveryArgs, address: "10 Test Street, London W1A 1AA" });
    const matched = await quote({ ...deliveryArgs, address: "10 Test Street, London SW1A  2AA" });
    const oneWay = await quote({ ...deliveryArgs, deliveryLegs: "one_way", address: "10 Test Street, London SW1A 2AA" });
    assert(matched.deliveryFee > 0);
    assert.equal(missing.deliveryFee, matched.deliveryFee);
    assert.equal(postcodeOnly.deliveryFee, matched.deliveryFee);
    assert.equal(wrong.deliveryFee, matched.deliveryFee);
    assert.equal(missing.quoteProof, undefined);
    assert.equal(postcodeOnly.quoteProof, undefined, "A padded postcode receives an estimate but no payment proof");
    assert.equal(fragment.deliveryFee, matched.deliveryFee, "An incomplete street can still receive a delivery estimate");
    assert.equal(fragment.quoteProof, undefined, "A matching postcode does not make an incomplete street eligible for payment proof");
    assert.equal(wrong.quoteProof, undefined);
    assert.equal(typeof matched.quoteProof, "string");
    assert.equal(matched.deliveryFee, oneWay.deliveryFee * 2);
    const mixedItems = [item, { ...item, end: start + dayMs }];
    const mixedDelivery = {
      ...deliveryArgs, items: mixedItems, deliveryLegs: "one_way", address: "10 Test Street, London SW1A 2AA",
    };
    const dateOnlyDelivery = groups => client.action(makeFunctionReference("delivery:quote"), {
      postcode: mixedDelivery.deliveryPostcode, deliveryLegs: mixedDelivery.deliveryLegs, groups,
    });
    const byPeriod = await dateOnlyDelivery(mixedItems.map(line => ({
      start: line.start, end: line.end, listingIds: [line.listingId],
    })));
    assert.equal(byPeriod.ok, true);
    const timedInput = { ...mixedDelivery, deliveryPricingVersion: "timed-trips-v1" };
    const timed = await quote(timedInput);
    const versionless = await quote(mixedDelivery);
    assert(timed.quotedDeliveryFee < byPeriod.fee, "Timed quotes price one shared outward trip across two rental periods");
    assert.equal(versionless.quotedDeliveryFee, timed.quotedDeliveryFee, "Exact delivery pricing is independent of the client version");
    assert.equal(typeof timed.quoteProof, "string", "The actual timed fare can be signed for checkout");
    await assert.rejects(quote({ ...timedInput, deliveryFee: byPeriod.fee }), error => error?.data?.code === "DELIVERY_QUOTE_CHANGED");
    const changedPickup = await quote({ ...timedInput, items: [item, { ...mixedItems[1], pickupTime: "11:00" }] });
    assert.equal(changedPickup.quotedDeliveryFee, byPeriod.fee, "A different exact pickup requires a separate outbound trip");
    const incompleteTimed = await quote({ ...timedInput, items: [item, { ...mixedItems[1], returnTime: undefined }] });
    assert.equal(incompleteTimed.quotedDeliveryFee, byPeriod.fee);
    assert.equal(incompleteTimed.quoteProof, undefined, "A provisional timed estimate cannot authorize payment");
    const unversionedEstimate = await quote({ ...mixedDelivery, items: [item, { ...mixedItems[1], returnTime: undefined }] });
    assert.equal(unversionedEstimate.quoteProof, undefined, "Omitting a client version cannot turn an estimate into an accepted fare");
    await assert.rejects(
      quote({ ...mixedDelivery, items: [item, { ...mixedItems[1], returnTime: undefined }], deliveryFee: byPeriod.fee + 1 }),
      error => error?.data?.code === "DELIVERY_QUOTE_CHANGED",
      "An incomplete estimate does not need a page reload to refresh"
    );
    const splitPickup = { ...mixedDelivery, items: [item, { ...item, pickupTime: "11:00" }] };
    const groupedEstimate = await dateOnlyDelivery([{ start: item.start, end: item.end, listingIds: [item.listingId, item.listingId] }]);
    assert.equal(groupedEstimate.ok, true);
    assert((await quote(splitPickup)).quotedDeliveryFee > groupedEstimate.fee, "Different times on one date require separate trips");
    await assert.rejects(
      quote({ ...splitPickup, deliveryFee: groupedEstimate.fee }),
      error => error?.data?.code === "DELIVERY_PRICING_REFRESH" && /reload checkout/i.test(error.data.message),
      "An old checkout page with a stale date-only fare is prompted to reload"
    );
    for (const [deliveryLegs, current] of [["one_way", oneWay], ["round_trip", matched]]) {
      const request = { ...deliveryArgs, deliveryLegs, deliveryPricingVersion: "timed-trips-v1", address: "10 Test Street, London SW1A 2AA" };
      await assert.rejects(
        quote({ ...request, deliveryFee: current.quotedDeliveryFee + 1 }),
        error => error?.data?.code === "DELIVERY_QUOTE_CHANGED" && /refresh/i.test(error.data.message),
        "The Convex client receives the structured stale-fee error"
      );
      const refreshed = await quote({ ...request, deliveryFee: current.quotedDeliveryFee });
      assert.equal(typeof refreshed.quoteProof, "string");
    }
    await assert.rejects(quote({
      ...deliveryArgs, deliveryPostcode: "W1A 1AA", address: "10 Test Street, London W1A 1AA",
    }), error => error?.data?.code === "DELIVERY_QUOTE_UNAVAILABLE" && /find that postcode/i.test(error.data.message));

    for (const returnTime of ["10:00", "09:00"]) {
      const items = [{ ...item, returnTime }];
      const actionable = error => error?.data?.code === "RENTAL_TIME_ORDER_INVALID" && /return time must be later/i.test(error.data.message);
      await assert.rejects(quote({ ...pickup, items }), actionable);
      await assert.rejects(quote({ ...deliveryArgs, items }), actionable);
    }
    await assert.rejects(pay(payment), error => error?.data?.code === "VERIFICATION_UNAVAILABLE" &&
      /automatic identity and address verification is being configured/i.test(error.data.message));
    assert.deepEqual(await client.query(fixtureRef("effects"), {}), { bookings: 0, reservations: 0, accounts: 0, stagedPhotos: 0 });
    const configureSyntheticPayment = async () => {
      for (const [name, value] of Object.entries({
        DIDIT_API_KEY: "synthetic", DIDIT_WORKFLOW_ID: "synthetic", DIDIT_WEBHOOK_SECRET: "synthetic",
        DIDIT_APPLICATION_ID: "synthetic", DIDIT_ENVIRONMENT: "sandbox",
        STRIPE_SECRET_KEY: "sk_test_synthetic", STRIPE_RENTAL_PAYMENT_METHOD_CONFIGURATION_ID: "pmc_synthetic",
        STRIPE_WEBHOOK_SECRET: "whsec_synthetic", BUSINESS_LEGAL_NAME: "Synthetic Supplier",
        BUSINESS_INVOICE_ADDRESS: "Synthetic Address", RESEND_API_KEY: "synthetic",
        RESEND_FROM: "DB Cinema Rentals <info@dbcinemarentals.com>",
      })) await set(name, value);
    };
    if (offline && !process.argv.includes("--browser")) {
      await configureSyntheticPayment();
      await set("APP_URL", "https://checkout.fixture.invalid/wrong/base");
      assert.equal((await settings()).rentalCheckoutEnabled, true, "Invalid receipt origin leaves pricing available");
      assert.equal((await settings()).rentalPaymentReady, false, "Invalid receipt origin disables payment readiness");
      await assert.rejects(pay(payment), error => error?.data?.code === "RENTAL_CONFIRMATION_UNAVAILABLE");
      assert.deepEqual(await client.query(fixtureRef("effects"), {}), { bookings: 0, reservations: 0, accounts: 0, stagedPhotos: 0 });
      await set("APP_URL", "http://127.0.0.1:41209");
      assert.equal((await settings()).rentalPaymentReady, true, "A sandbox can use an explicit local checkout relay");
    }
    if (process.argv.includes("--browser") || hosted) {
      await set("SETUP_INTENT_SECURITY_POLICY_ENABLED", "true");
      assert.equal((await settings()).setupIntentSecurityEnabled, true);
      const config = JSON.parse(fs.readFileSync(path.join(workspace, ".convex", "local", "default", "config.json"), "utf8"));
      assert(Number.isInteger(config.ports?.site) && config.ports.site > 0, "Convex exposes a separate local HTTP actions port");
      const site = "http://127.0.0.1:" + config.ports.site;
      await client.mutation(fixtureRef("seedStockSnapshot"), {});
      const extendedQuote = await quote({ ...pickup, items: [{ ...item, end: start + 2 * dayMs, pickupTime: undefined, returnTime: undefined }] });
      assert.equal(extendedQuote.items[0].total, 135);
      const signedIn = await client.mutation(fixtureRef("seedCheckoutAccount"), {});
      await assert.rejects(quote({ ...pickup, token: signedIn.token, customerEmail: "other-renter@example.invalid" }), /use your signed-in account email/i);
      const signedInQuote = await quote({ ...pickup, token: signedIn.token, customerEmail: signedIn.email });
      assert.equal(signedInQuote.combinedTotalDue, 50, "The existing account can receive its own authoritative quote");
      if (hosted) {
        hostedStripe = await startHostedStripe(site, setSecret, set, { expectConfigurationRejection });
        await set("APP_URL", hostedStripe.origin);
        if (!expectConfigurationRejection) {
          await set("CHECKOUT_RECOVERY_ENABLED", "true");
          const saveBasket = makeFunctionReference("checkoutRecovery:sync");
          const lines = [{ listingId, start, end: start, qty: 1 }];
          const id = await client.mutation(saveBasket, { token: signedIn.token, lines, emailFollowupConsent: true });
          assert(id, "Authenticated basket opt-in must create a reminder record");
          const runReminders = () => client.action(fixtureRef("processBasketFixture"), {});
          assert.equal((await runReminders()).sent, 0, "No email should be sent immediately after opt-in");
          await client.mutation(fixtureRef("advanceBasketFixture"), { id, expectedStage: "day_one" });
          assert.equal((await runReminders()).sent, 1);
          assert.equal((await runReminders()).sent, 0, "The day-one send cannot replay");
          const [first] = hostedStripe.mailFor(signedIn.email);
          assert.match(first.subject, /kit is still saved/i);
          assert.match(first.html, /equipment is not reserved/i);
          assert(first.html.includes(`${hostedStripe.origin}/plan?recovery=${id}`));
          assert.doesNotMatch(first.html, /DBC10OFF/i);
          const savedBasket = await client.query(makeFunctionReference("checkoutRecovery:resume"), { token: signedIn.token, id });
          assert.equal(savedBasket.cartLines[0].listingId, listingId);
          await client.mutation(fixtureRef("advanceBasketFixture"), { id, expectedStage: "week_one" });
          assert.equal((await runReminders()).sent, 1);
          assert.equal((await runReminders()).sent, 0, "The week-one send cannot replay");
          const reminders = hostedStripe.mailFor(signedIn.email);
          assert.equal(reminders.length, 2);
          assert.match(reminders[1].html, /DBC10OFF/);
          assert(reminders[1].html.includes(`${hostedStripe.origin}/plan?recovery=${id}`));
          console.log("PASS real Convex basket worker dispatched two opt-in reminders to the local mail relay, with the coupon only in week one and an owned saved-kit link.");
        }
        const { load } = require("./lib/rentalTestHarness.cjs");
        const { agreementsForSecurityPolicy } = load("src/lib/legal.ts");
        const { DELIVERY_TERMS_VERSION, readAgreementSnapshot } = load("shared/rentalAgreement.ts");
        const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=", "base64");
        const address = "10 Test Street, London SW1A 2AA";
        const checkouts = [
          { label: "Guest one-way delivery", customer: { ...payment.customer, billingPostcode: "SW1A 2AA" },
            quoteInput: { ...deliveryArgs, address, deliveryLegs: "one_way" } },
          { label: "Signed-in pickup", token: signedIn.token,
            customer: { email: signedIn.email, name: signedIn.name, phone: signedIn.phone, billingAddress: signedIn.address, billingPostcode: "SW1A 2AA" },
            quoteInput: { ...pickup, items: [{ ...item, start: start + 2 * dayMs, end: start + 2 * dayMs }] } },
          { label: "Fully credit-funded pickup", token: signedIn.token, useAccountCredit: true,
            customer: { email: signedIn.email, name: signedIn.name, phone: signedIn.phone, billingAddress: signedIn.address, billingPostcode: "SW1A 2AA" },
            quoteInput: { ...pickup, items: [{ ...item, start: start + 4 * dayMs, end: start + 4 * dayMs }] } },
        ];
        for (const { label, customer, token, quoteInput, useAccountCredit } of checkouts) {
          const checkoutTimes = { pickupTime: item.pickupTime, returnTime: item.returnTime };
          if (useAccountCredit) await client.mutation(fixtureRef("seedCheckoutCredit"), { accountId: signedIn.accountId });
          const current = await quote({ ...quoteInput, ...checkoutTimes, customerEmail: customer.email, token, protection: "verify", useAccountCredit });
          if (useAccountCredit) assert.equal(current.combinedTotalDue, 0, "Credit must cover the whole third rental");
          assert.equal(typeof current.quoteProof, "string", "The actual quote must have signed payment proof");
          const upload = await fetch(site + "/checkout-profile-photo", {
            method: "POST",
            headers: { origin: hostedStripe.origin, "content-type": "image/png", "x-checkout-email": customer.email },
            body: photo,
          });
          assert.equal(upload.status, 200);
          const { capability } = await upload.json();
          const delivery = quoteInput.fulfilment === "delivery";
          const documents = agreementsForSecurityPolicy(current.securityPolicyVersion).map(({ kind, version }) => ({ kind, version }));
          if (delivery) documents.push({ kind: "delivery-disclaimer", version: DELIVERY_TERMS_VERSION });
          const checkout = {
            items: quoteInput.items, ...checkoutTimes, token, customer, fulfilment: quoteInput.fulfilment,
            address: quoteInput.address, deliveryLegs: quoteInput.deliveryLegs, deliveryPostcode: quoteInput.deliveryPostcode,
            protection: "verify", useAccountCredit, deliveryFee: current.quotedDeliveryFee, expectedTotalDue: current.combinedTotalDue,
            expectedSavedCardLimit: current.savedCardLimit, expectedQuoteProof: current.quoteProof, checkoutPhotoCapability: capability,
            checkoutPhotoProfileConsent: !token,
            agreement: { name: customer.name, requestId: randomUUID(), securityHoldConsent: true,
              laterChargeConsent: true, lossTheftSavedCardConsent: true, deliveryAccepted: delivery, documents },
          };
          if (expectConfigurationRejection) {
            await assert.rejects(() => pay(checkout), /payment configuration must use a reusable card/i);
            const effects = await client.query(fixtureRef("effects"), {});
            assert.equal(effects.bookings, 0);
            assert.equal(effects.reservations, 0);
            await hostedStripe.assertNoSessions();
            console.log("PASS exact checkout action rejected the disposable sandbox configuration before any booking, stock reservation or Stripe session was created.");
            break;
          }
          if (!token) {
            const before = await client.query(fixtureRef("effects"), {});
            await assert.rejects(() => pay({ ...checkout, agreement: undefined }), /sign the rental agreement/i);
            await assert.rejects(() => pay({ ...checkout, agreement: { ...checkout.agreement, laterChargeConsent: false } }), /sign the rental agreement/i);
            await assert.rejects(() => pay({ ...checkout, agreement: { ...checkout.agreement,
              documents: documents.filter(document => document.kind !== "privacy") } }),
            error => error?.data?.code === "CHECKOUT_TERMS_CHANGED");
            assert.deepEqual(await client.query(fixtureRef("effects"), {}), before);
          }
          const result = await pay(checkout);
          const signed = await client.query(fixtureRef("signedCheckout"), { sessionId: result.sessionId });
          const agreementSnapshot = readAgreementSnapshot(signed?.snapshot);
          assert(agreementSnapshot, "The valid checkout must persist readable signed terms before opening Stripe");
          assert.equal(agreementSnapshot.signer, customer.name);
          assert.equal(agreementSnapshot.acceptedAt, signed.acceptedAt);
          assert(Number.isSafeInteger(signed.securityConsentAt) && Number.isSafeInteger(signed.savedCardConsentAt));
          assert.deepEqual(signed.documents, documents);
          assert.deepEqual(agreementSnapshot.documents.map(({ kind, version }) => ({ kind, version })), documents);
          assert.equal(agreementSnapshot.particulars.fulfilment, quoteInput.fulfilment);
          assert.equal(agreementSnapshot.particulars.deliveryTermsAccepted, delivery);
          assert.equal(agreementSnapshot.particulars.deliveryLegs, quoteInput.deliveryLegs);
          assert.equal(agreementSnapshot.particulars.savedCardLimit, current.savedCardLimit);
          assert.equal(agreementSnapshot.particulars.total, current.combinedTotalDue);
          console.log(`PASS ${label}: local Convex created a real Stripe test-mode Checkout session for the accepted quote.`);
          await hostedStripe.pay(result.url, result.sessionId);
          await hostedStripe.assertPaid(result.sessionId, Math.round(current.combinedTotalDue * 100),
            () => client.query(fixtureRef("hostedPayment"), { sessionId: result.sessionId }));
          assert.deepEqual(await client.query(fixtureRef("signedCheckout"), { sessionId: result.sessionId }), signed,
            "Stripe payment and replay must preserve the customer's original consent");
          if (!token) {
            const { bookingId } = await client.query(fixtureRef("hostedPayment"), { sessionId: result.sessionId });
            assert.deepEqual(await client.query(fixtureRef("guestPhotoState"), { bookingId }), { staged: true, hasAvatar: false });
            const notice = await hostedStripe.guestAccessMail(customer.email).catch(async error => {
              const state = await client.query(fixtureRef("guestMailState"), { bookingId });
              throw Error(`${error.message}: ${JSON.stringify(state)}`);
            });
            assert.match(notice.text, /not confirmed yet/i);
            assert(!notice.attachments?.length, "The pending verification notice cannot include an invoice");
            const href = [...notice.html.matchAll(/href="([^"]+)"/g)]
              .map(([, url]) => url.replace(/&amp;/g, "&"))
              .find(url => url.startsWith(hostedStripe.origin + "/account/access?next=verification#"));
            assert(href, "The actual outgoing message must contain the local one-use verification link");
            const secret = new URL(href).hash.slice(1);
            assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
            const exchange = makeFunctionReference("accountAccess:exchange");
            const access = await client.action(exchange, { secret });
            assert.equal(access.bookingId, bookingId);
            await assert.rejects(() => client.action(exchange, { secret }));
            const me = makeFunctionReference("accounts:me");
            const deadline = Date.now() + 15_000;
            let profile;
            do {
              profile = await client.query(me, { token: access.token });
              if (!profile?.hasUploadedAvatar) await delay(150);
            } while (!profile?.hasUploadedAvatar && Date.now() < deadline);
            assert.equal(profile?.hasUploadedAvatar, true, "Paid guest photo must be adopted after email ownership is proved");
            assert.equal(profile.emailVerified, true);
            assert.equal(profile.idVerified, false, "Email ownership does not grant identity verification");
            assert.equal(profile.phone, customer.phone);
            assert.equal(profile.address, customer.billingAddress);
            assert.deepEqual(await client.query(fixtureRef("guestPhotoState"), { bookingId }), { staged: false, hasAvatar: true });
            const avatar = await fetch(profile.avatarUrl);
            assert.equal(avatar.status, 200);
            assert.deepEqual(Buffer.from(await avatar.arrayBuffer()), photo);
            const adminToken = randomBytes(32).toString("hex");
            await setSecret("ADMIN_TOKEN", adminToken);
            const directory = makeFunctionReference("accountAdmin:directory");
            const directoryArgs = { search: customer.email, filter: "all", tier: "all", paginationOpts: { cursor: null, numItems: 10 } };
            assert.deepEqual((await client.query(directory, { ...directoryArgs, token: access.token })).page, []);
            const { page } = await client.query(directory, { ...directoryArgs, token: adminToken });
            assert.equal(page.find(row => row.id === profile._id)?.avatarUrl, profile.avatarUrl);
            console.log("PASS paid guest email claim moved the staged photo into the renter profile and authenticated admin directory, with verified contact details and no identity badge.");
          }
        }
        if (!expectConfigurationRejection)
          assert.equal((await client.query(fixtureRef("effects"), {})).bookings, checkouts.length);
      } else {
        const addressFallbackOnly = !!process.env.DBC_TEST_ADDRESS_FALLBACK;
        await require(path.join(workspace, "scripts/lib/localCheckoutDateBrowser.cjs"))({
          root: workspace, workspace, endpoint, site, listingId, start, expectedTotal: extendedQuote.combinedTotalDue,
          signedIn: addressFallbackOnly ? undefined : signedIn,
          setPaymentReady: async ready => {
            await set("DIDIT_API_KEY", ready ? "synthetic" : "");
            assert.equal((await settings()).rentalPaymentReady, ready);
          },
          prepareBrowser: async origin => {
            await set("APP_URL", origin);
            await configureSyntheticPayment();
            assert.equal((await settings()).rentalPaymentReady, true, "The browser starts with synthetic provider configuration");
            await client.mutation(fixtureRef("seedStockSnapshot"), {});
            const fit = await client.query(makeFunctionReference("availability:forCartLines"), {
              items: [{ listingId, start, end: start + 2 * dayMs }],
            });
            assert.equal(fit.lines[0]?.ok, true, "Browser must start with a fresh authorised stock snapshot");
          },
        });
        assert.deepEqual(await client.query(fixtureRef("effects"), {}), {
          bookings: 0, reservations: 0, accounts: 1, stagedPhotos: 0,
        });
      }
    }
    console.log("PASS local Convex checkout transport: pickup, two delivery legs, postcode/proof gating, same-day time order and fail-closed provider preflight.");
  } catch (error) {
    if (hosted) {
      const failures = backendOutput.split("\n")
        .filter(line => /\b(error|uncaught|failure|failed)\b/i.test(line))
        .map(line => ({
          functions: [...new Set(line.match(/\b[a-zA-Z]+:[a-zA-Z][a-zA-Z0-9]+\b/g) ?? [])]
            .filter(name => ["checkout", "bookings", "rentalEmailMail", "rentalEmailDelivery", "rmv2_webhook", "sync", "accountClaims"].includes(name.split(":")[0])),
          codes: [...new Set(line.match(/\b[A-Z][A-Z_]{8,}\b/g) ?? [])],
          timeout: /timed out|timeout|deadline/i.test(line),
          refused: /connection refused|not allowed to connect|blocked address/i.test(line),
        })).slice(-15);
      console.error("Isolated checkout background failures", failures);
    }
    throw error;
  } finally {
    try { await hostedStripe?.close(); }
    finally { await stop(); }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
