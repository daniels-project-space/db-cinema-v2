// Stage 15 P0 reliability: self-healing cart IDs, client crash capture and route boundaries,
// typed renter ConvexError codes, Stripe webhook event-ID ledger and failed-hold alerts.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { load, db, put, tables, setMock } = require("./lib/rentalTestHarness.cjs");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const rows = table => tables.get(table) ?? [];
const code = error => error && error.data && error.data.code;

(async () => {
  // ---------- P0-A: self-healing cart IDs ----------
  const catalog = load("convex/catalog.ts");
  const live = put("listings", { active: true, title: "Sony FX3" });
  const hidden = put("listings", { active: true, suppressed: true, title: "Retired lens" });
  const inactive = put("listings", { active: false, title: "Old kit" });
  const deleted = put("listings", { active: true, title: "Deleted" });
  await db.delete(deleted._id);
  const resolved = await catalog.resolveCartListings.handler({ db }, {
    listingIds: [live._id, live._id, hidden._id, inactive._id, deleted._id, "garbage", "", "bookings-1", "x".repeat(5000)],
  });
  assert.deepEqual(resolved.validIds, [live._id], "only live public listings stay in the basket");
  assert.deepEqual(new Set(resolved.droppedIds), new Set([hidden._id, inactive._id, deleted._id, "garbage", "", "bookings-1", "x".repeat(5000)]),
    "malformed, deleted, hidden, inactive and other-table IDs are dropped without throwing");
  const capped = await catalog.resolveCartListings.handler({ db }, { listingIds: Array.from({ length: 150 }, (_, i) => "bad-" + i) });
  assert.equal(capped.validIds.length + capped.droppedIds.length, 100, "resolution is bounded to the 100-line basket limit");

  const repair = load("src/lib/cartListingRepair.ts");
  assert.equal(repair.cartRemovalMessage(1), "Removed 1 unavailable item from your basket. It is no longer offered.");
  assert.equal(repair.cartRemovalMessage(3), "Removed 3 unavailable items from your basket. They are no longer offered.");

  const provider = read("src/components/cart/CartProvider.tsx");
  assert.match(provider, /cartListings: \{ query: api\.catalog\.resolveCartListings/, "the basket resolves saved IDs on the server");
  assert.match(provider, /cartResolutionFailed = cartResolutionResult instanceof Error/, "a failed lookup stays local to the basket");
  assert(repair.CART_LISTING_CHECK_TIMEOUT_MS <= 2000, "a slow lookup never holds the basket for long");
  assert.match(provider, /hydrated: hydrated && cartListingsChecked,/, "consumers wait for the listing check before using the basket");
  assert.match(provider, /items: cartItems,/, "dropped lines never reach checkout");
  assert.match(provider, /removeManyAsync\(keys\)\.then\(\(\) => setCartRemovalNotice\(cartRemovalMessage\(keys\.length\)\)/, "dropped lines are removed and the renter is told");
  assert.match(provider, /onClick=\{\(\) => setCartRemovalNotice\(null\)\}[^>]*>Dismiss</, "the removal notice is dismissible");
  assert.doesNotMatch(read("src/app/checkout/page.tsx"), /listingId ?: ?(?:item|i)\.listingId as any/, "checkout no longer casts cart listing IDs to any");

  // ---------- P0-B: client crash capture + boundaries ----------
  process.env.ADMIN_TOKEN = "stage15-admin-token-fixture";
  const clientErrors = load("convex/clientErrors.ts");
  const ctx = { db };
  const report = args => clientErrors.report.handler(ctx, { route: "/checkout", message: "boom", source: "route", ...args });
  assert.deepEqual(await report({ route: "/checkout?email=renter@example.com#pay", message: "Failed for renter@example.com on +44 7700 900123 with sk_live_abcdef123456 token " + "Z9".repeat(20), stack: "Error: x\n    at Checkout (page.js:12:3456)", userAgent: "Mozilla/5.0 Test" }), { stored: true });
  let stored = rows("client_errors");
  assert.equal(stored.length, 1);
  assert.equal(stored[0].route, "/checkout", "query strings and hashes are never stored");
  assert.doesNotMatch(JSON.stringify(stored[0]), /renter@example\.com|7700|sk_live|Z9Z9Z9/, "emails, phones, Stripe keys and tokens are scrubbed");
  assert.match(stored[0].message, /\[email\].*\[number\].*\[stripe-id\].*\[token\]/);
  assert.match(stored[0].stack, /page\.js:12:3456/, "stack line numbers survive scrubbing");
  await report({ route: "/checkout?step=2", message: "Failed for renter@example.com on +44 7700 900123 with sk_live_abcdef123456 token " + "Z9".repeat(20) });
  stored = rows("client_errors");
  assert.equal(stored.length, 1, "repeats of one crash share a row");
  assert.equal(stored[0].count, 2);
  await report({ route: "/gear/sony-fx3-full-frame-cinema-camera-kit", message: "x", source: "not-a-source" });
  const gearRow = rows("client_errors").find(row => row.route.startsWith("/gear"));
  assert.equal(gearRow.route, "/gear/sony-fx3-full-frame-cinema-camera-kit", "readable gear slugs are kept");
  assert.equal(gearRow.source, "window", "unknown sources are normalised");
  await report({ route: "/account/" + "k".repeat(32), message: "y".repeat(5000) });
  const longRow = rows("client_errors").find(row => row.route.startsWith("/account"));
  assert.equal(longRow.route, "/account/:id");
  assert(longRow.message.length <= 300, "messages are bounded");
  const denied = await clientErrors.recent.handler(ctx, { token: "wrong" });
  assert.deepEqual(denied, { authorized: false, rows: [] }, "the admin viewer requires the admin token");
  const viewer = await clientErrors.recent.handler(ctx, { token: process.env.ADMIN_TOKEN });
  assert.equal(viewer.authorized, true);
  assert.equal(viewer.rows.length, 3);
  let accepted = 0;
  for (let i = 0; i < 620; i++) if ((await report({ message: "flood " + i })).stored) accepted++;
  assert(accepted <= 600 - 4 + 1 && accepted >= 590, "ingestion is capped per hour (accepted " + accepted + ")");
  assert.deepEqual(await report({ message: "after cap" }), { stored: false });

  const sent = [];
  global.window = { location: { pathname: "/checkout" } };
  Object.defineProperty(globalThis, "navigator", { value: { userAgent: "Mozilla/5.0 renter@example.com" }, configurable: true, writable: true });
  global.fetch = async (url, init) => { sent.push({ url, body: JSON.parse(init.body) }); return { ok: true }; };
  process.env.NEXT_PUBLIC_CONVEX_URL = "https://fixture.convex.cloud/";
  const reporter = load("src/lib/reportClientError.ts");
  reporter.reportClientError("route", new Error("Checkout crashed for renter@example.com"), { digest: "123" });
  reporter.reportClientError("route", new Error("Checkout crashed for renter@example.com"));
  for (let i = 0; i < 20; i++) reporter.reportClientError("unhandledrejection", "reason " + i);
  assert.equal(sent.length, 8, "one page reports each crash once and at most 8 times");
  assert.equal(sent[0].url, "https://fixture.convex.cloud/api/mutation");
  assert.equal(sent[0].body.path, "clientErrors:report");
  assert.doesNotMatch(JSON.stringify(sent), /renter@example\.com/, "the browser scrubs before sending");
  delete global.window; delete globalThis.navigator; delete global.fetch;

  for (const route of ["src/app/error.tsx", "src/app/checkout/error.tsx", "src/app/cart/error.tsx", "src/app/account/error.tsx", "src/app/gear/[slug]/error.tsx"]) {
    const source = read(route);
    assert.match(source, /^"use client";/, route + " is a client boundary");
    assert.match(source, /<RouteErrorFallback/, route + " uses the shared reporting fallback");
  }
  assert.match(read("src/components/RouteErrorFallback.tsx"), /reportClientError\("route", error, \{ digest: error\.digest \}\)/);
  assert.match(read("src/app/global-error.tsx"), /reportClientError\("global", error/);
  const layout = read("src/app/layout.tsx");
  assert.match(read("src/components/DeferredSiteWidgets.tsx"), /<WidgetErrorBoundary name="BotBubble"><BotBubble \/><\/WidgetErrorBoundary>/, "a chat crash cannot blank the page");
  assert.match(read("src/components/DeferredSiteWidgets.tsx"), /<WidgetErrorBoundary name="GafferDock"><GafferDock \/><\/WidgetErrorBoundary>/);
  assert.match(layout, /<ClientErrorReporter \/>/);
  assert.match(read("src/components/ClientErrorReporter.tsx"), /addEventListener\("unhandledrejection"/);
  assert.match(read("src/components/WidgetErrorBoundary.tsx"), /getDerivedStateFromError[\s\S]*render\(\) \{\s*return this\.state\.failed \? null/);
  assert.match(read("src/app/admin/page.tsx"), /<ClientErrorsPanel token=\{token\} \/>/);
  assert.match(read("convex/schema.ts"), /client_errors: defineTable\([\s\S]*?\.index\("by_fingerprint", \["fingerprint"\]\)\.index\("by_last_seen", \["lastSeenAt"\]\)/);

  // ---------- P0-C: typed renter errors ----------
  const renter = load("shared/renterErrors.ts");
  for (const [key, message] of Object.entries(renter.RENTER_ERROR_MESSAGES)) {
    assert(message.length >= 15 && message.length <= 160 && /[.!]$/.test(message), key + " has plain-English copy");
    assert.doesNotMatch(message, /error|exception|convex|invalid|undefined/i, key + " avoids technical words");
    const error = renter.renterError(key);
    assert.equal(error.data.code, key);
    assert.equal(renter.renterErrorMessage(error), message);
  }
  const detailed = renter.renterError("BASKET_INVALID", undefined, "Invalid basket stock request");
  assert.equal(detailed.data.detail, "Invalid basket stock request");
  assert.match(detailed.message, /Invalid basket stock request/, "legacy string assertions still match the error message");
  assert.equal(renter.renterErrorMessage(new Error("Server Error")), null);
  assert.equal(renter.renterErrorMessage({ data: { code: "SOMETHING_ELSE", message: "x" } }), null);

  const sync = load("convex/sync.ts");
  await assert.rejects(sync.refreshCartStock.handler({ runAction: async () => { throw Error("Unexpected source effect"); } }, { items: [] }),
    error => code(error) === "BASKET_INVALID" && /Invalid basket stock request/.test(error.message) && /out of date/.test(error.data.message));

  setMock("stripe", { default: class {
    webhooks = { constructEvent: (body, signature) => { if (signature !== "fixture-signature") throw Error("bad signature"); return JSON.parse(body); } };
  } });
  process.env.STRIPE_SECRET_KEY = "sk_test_fixture";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_fixture";
  const checkout = load("convex/checkout.ts");
  await assert.rejects(checkout.start.handler({}, { items: [] }), error => code(error) === "BASKET_INVALID" && error.data.message === "Your basket is empty. Add an item before checking out.");

  const typedSites = ["convex/checkout.ts", "convex/sync.ts", "convex/availability.ts", "convex/cartReplacements.ts", "convex/checkoutCarts.ts"]
    .reduce((sum, file) => sum + (read(file).match(/throw renterError\("/g) ?? []).length, 0);
  assert(typedSites >= 39, "renter-facing throw sites use typed codes (" + typedSites + ")");

  // ---------- P0-D: Stripe event ledger + failed hold alert ----------
  const ledger = load("convex/stripeWebhookEvents.ts");
  const lctx = { db };
  assert.equal(await ledger.claim.handler(lctx, { eventId: "evt_a", type: "checkout.session.completed" }), "process");
  assert.equal(await ledger.claim.handler(lctx, { eventId: "evt_a", type: "checkout.session.completed" }), "in_flight", "a concurrent replay waits");
  await ledger.finish.handler(lctx, { eventId: "evt_a", ok: true });
  assert.equal(await ledger.claim.handler(lctx, { eventId: "evt_a", type: "checkout.session.completed" }), "duplicate", "a processed event is never re-run");
  assert.equal(await ledger.claim.handler(lctx, { eventId: "evt_b", type: "x" }), "process");
  await ledger.finish.handler(lctx, { eventId: "evt_b", ok: false });
  assert.equal(await ledger.claim.handler(lctx, { eventId: "evt_b", type: "x" }), "process", "a failed event may be retried");
  assert.equal(rows("stripe_webhook_events").find(row => row.eventId === "evt_b").attempts, 2);
  const stuck = rows("stripe_webhook_events").find(row => row.eventId === "evt_b");
  stuck.updatedAt = Date.now() - ledger.STRIPE_EVENT_LEASE_MS - 1;
  assert.equal(await ledger.claim.handler(lctx, { eventId: "evt_b", type: "x" }), "process", "an abandoned lease is reclaimed");

  const effects = [];
  const whctx = {
    runMutation: async (ref, args) => { effects.push(ref); const [module, fn] = ref.split("."); assert.equal(module, "stripeWebhookEvents"); return ledger[fn].handler(lctx, args); },
    runAction: async ref => { effects.push(ref); }, runQuery: async ref => { effects.push(ref); return null; },
    scheduler: { runAfter: async (_, ref) => { effects.push(ref); } },
  };
  const event = JSON.stringify({ id: "evt_stage15_replay", type: "customer.created", data: { object: {} } });
  assert.equal(await checkout.stripeWebhook.handler(whctx, { body: event, sig: "fixture-signature" }), true);
  assert.deepEqual(effects, ["stripeWebhookEvents.claim", "stripeWebhookEvents.finish"]);
  assert.equal(rows("stripe_webhook_events").find(row => row.eventId === "evt_stage15_replay").status, "done");
  effects.length = 0;
  assert.equal(await checkout.stripeWebhook.handler(whctx, { body: event, sig: "fixture-signature" }), true, "a replay is acknowledged");
  assert.deepEqual(effects, ["stripeWebhookEvents.claim"], "a replay runs no branch side effects");
  assert.equal(await checkout.stripeWebhook.handler(whctx, { body: event, sig: "bad" }), false, "unsigned bodies never touch the ledger");
  const outage = { ...whctx, runMutation: async () => { throw Error("ledger down"); } };
  const quiet = console.error; console.error = () => {};
  try { assert.equal(await checkout.stripeWebhook.handler(outage, { body: JSON.stringify({ id: "evt_outage", type: "customer.created", data: { object: {} } }), sig: "fixture-signature" }), true, "a ledger outage never drops a signed event"); }
  finally { console.error = quiet; }

  delete process.env.RMV2_WEBHOOK_URL; delete process.env.TELEGRAM_BOT_TOKEN;
  const alerts = load("convex/depositHoldAlerts.ts");
  const booking = put("bookings", { accountId: "accounts-1", status: "pending_verification" });
  const actx = { db, scheduler: { runAfter: async () => {} } };
  await alerts.record.handler(actx, { bookingId: booking._id, reason: "card_declined" });
  await alerts.record.handler(actx, { bookingId: booking._id, reason: "card_declined" });
  const holdAlerts = rows("admin_notifications").filter(row => row.eventKey === "deposit-hold-failed:" + booking._id);
  assert.equal(holdAlerts.length, 1, "one owner alert per booking");
  assert.equal(holdAlerts[0].kind, "checkout_failure");
  assert.match(holdAlerts[0].body, /card_declined/);
  assert.equal(await alerts.record.handler(actx, { bookingId: "garbage", reason: "x" }), null);
  const checkoutSource = read("convex/checkout.ts");
  assert.match(checkoutSource, /async function authorizeHold\(ctx: any, session: Stripe\.Checkout\.Session\): Promise<\{ status: string; clientSecret\?: string \}> \{\s*const hold = await placeSecurityHold\(ctx, session\);\s*if \(hold\.status === "failed"\) await alertSecurityHoldFailure\(ctx, session, "hold_failed"\);/, "every failed hold raises an owner alert");
  assert.match(checkoutSource, /Card hold authorization failed during reconciliation", error\); await alertSecurityHoldFailure\(ctx, session, "reconciliation_error"\)/);
  assert.match(read("convex/schema.ts"), /stripe_webhook_events: defineTable\([\s\S]*?\.index\("by_event", \["eventId"\]\)/);

  console.log("PASS stage 15 P0 reliability: self-healing cart IDs, scrubbed bounded client error capture and boundaries, typed renter errors (" + typedSites + " sites), Stripe event ledger and failed-hold alerts.");
})().catch(error => { console.error(error); process.exitCode = 1; });
