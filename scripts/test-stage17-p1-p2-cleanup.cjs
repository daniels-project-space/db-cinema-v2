// Stage 17: checkout race guards, in-process /api Convex calls, typed provider
// metadata ids, extracted backend helpers, dead cron/file removal and the
// browse -> cart -> checkout -> account contract.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { load } = require("./lib/rentalTestHarness.cjs");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const exists = file => fs.existsSync(path.join(root, file));
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const BASE = "a28954b4";
let passed = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); passed++; };
const eq = (a, b, msg) => { assert.deepEqual(a, b, msg); passed++; };

(async () => {
  // ---------- P1-D: monotonic request guard ----------
  const { createRequestSequence } = load("src/lib/requestSequence.ts");
  const seq = createRequestSequence();
  const first = seq.begin(), second = seq.begin();
  ok(!seq.isCurrent(first) && seq.isCurrent(second), "a newer request supersedes an older one");
  seq.invalidate();
  ok(!seq.isCurrent(second), "invalidate (effect cleanup) retires the in-flight request");

  // Two quote reads resolve out of order: only the latest may write state.
  const quotes = createRequestSequence();
  let shown = null;
  const later = ms => new Promise(resolve => setTimeout(resolve, ms));
  const fetchQuote = async (value, delay) => {
    const request = quotes.begin();
    await later(delay);
    if (quotes.isCurrent(request)) shown = value;
  };
  await Promise.all([fetchQuote("stale £120", 40), fetchQuote("fresh £96", 5)]);
  eq(shown, "fresh £96", "a slow stale quote cannot overwrite the fresher one");
  const unmount = createRequestSequence();
  let wrote = false;
  const pending = (async () => { const r = unmount.begin(); await later(5); if (unmount.isCurrent(r)) wrote = true; })();
  unmount.invalidate();
  await pending;
  ok(!wrote, "a response after cleanup never writes");

  const page = read("src/app/checkout/page.tsx");
  for (const name of ["quoteRequests", "deliveryRequests", "deliveryBenefitRequests"])
    ok(new RegExp("const \\[" + name + "\\] ?= ?useState\\(createRequestSequence\\)").test(page), name + " uses the shared sequence");
  ok(!/let cancelled = false|deliveryRequest\.current|let current=true/.test(page), "ad-hoc flags and counters are gone from the async reads");
  ok((page.match(/quoteRequests\.isCurrent\(request\)/g) ?? []).length === 2, "both quote success and failure paths are guarded");
  const baseLines = git("show", BASE + ":src/app/checkout/page.tsx").split("\n").length;
  ok(page.split("\n").length < baseLines - 150, "checkout/page.tsx is meaningfully slimmer (" + baseLines + " -> " + page.split("\n").length + ")");
  for (const [file, names] of [
    ["src/components/checkout/CheckoutParts.tsx", ["AgreementBundleLink", "DetailsIcon", "StepCard", "CheckoutHelpButton", "CancellationProtectionLink", "Row"]],
    ["src/components/checkout/CheckoutEquipmentEnquiry.tsx", ["CheckoutEquipmentEnquiry"]],
    ["src/lib/checkoutQuoteTiming.ts", ["quoteProofRefreshDelay"]],
  ]) {
    const source = read(file);
    for (const name of names) ok(new RegExp("export (function|type|const) " + name + "\\b").test(source) && !new RegExp("^function " + name + "\\b", "m").test(page), name + " lives in " + file);
  }
  ok(/STEPS|"01"|"02"|"03"/.test(page) && page.includes('setOpenStep(step => step === "03" ? "02" : step)'), "the existing step flow is untouched");

  // ---------- P1-F: typed provider metadata ids ----------
  const meta = load("convex/lib/providerMetadata.ts");
  const id = "k17abcdefghjkmnpqrstvwxyz0123456";
  eq(meta.metaId("bookings", id), id, "a well-formed Convex id parses");
  for (const bad of [undefined, null, "", 42, {}, [id], "k17 abc def", " " + id, id + "\n", "x".repeat(129)])
    eq(meta.metaId("bookings", bad), null, "malformed metadata " + JSON.stringify(bad) + " is rejected without throwing");
  assert.throws(() => meta.requireMetaId("rental_additions", " "), /no valid rental_additions id/); passed++;
  eq(meta.requireMetaId("bookings", id), id, "requireMetaId returns the typed id");
  const db = { normalizeId: (table, raw) => table === "bookings" && raw === id ? raw : null };
  eq(meta.normalizeMetaId(db, "bookings", id), id, "normalizeMetaId confirms the table");
  eq(meta.normalizeMetaId(db, "listings", id), null, "normalizeMetaId rejects another table's id");
  eq(meta.normalizeMetaId(db, "bookings", undefined), null, "normalizeMetaId tolerates missing metadata");

  const checkout = read("convex/checkout.ts"), bookings = read("convex/bookings.ts");
  ok(!/(metadata|\bm)\.\w+Id as any/.test(checkout) && !/\bbookingId as any/.test(checkout), "no metadata id is cast with as any");
  const anyCount = source => (source.match(/as any/g) ?? []).length;
  const baseCheckout = git("show", BASE + ":convex/checkout.ts"), baseBookings = git("show", BASE + ":convex/bookings.ts");
  ok(anyCount(checkout) <= anyCount(baseCheckout) - 40, "checkout.ts as any " + anyCount(baseCheckout) + " -> " + anyCount(checkout));

  // Every exported Convex function path in checkout.ts and bookings.ts is unchanged.
  const exportsOf = source => [...source.matchAll(/^export (?:const|async function|function) (\w+)/gm)].map(m => m[1]).sort();
  eq(exportsOf(checkout), exportsOf(baseCheckout), "checkout.ts exports are unchanged");
  eq(exportsOf(bookings), exportsOf(baseBookings), "bookings.ts exports are unchanged");

  const helpers = load("convex/lib/checkoutHelpers.ts");
  ok(helpers.checkoutStockRejected("gone", 2).data.code === "CHECKOUT_STOCK_REJECTED" && helpers.checkoutStockRejected("gone", 2).data.lineIndex === 2, "checkout errors keep their codes");
  ok(helpers.stripeEventId("evt_1A2b") && !helpers.stripeEventId("cs_123") && !helpers.stripeEventId(undefined), "Stripe event ids are shape-checked");
  eq(helpers.tierKeyFromSub({ items: { data: [{ price: { lookup_key: "dbc_member_v5_pro" } }] }, metadata: {} }), "pro", "membership tier mapping moved intact");
  eq(helpers.observedHoldAmounts({ depositHoldAmount: 300 }, { status: "requires_capture", amount_capturable: 25000 }), { available: 250, uncaptured: 250 }, "hold balances moved intact");
  const patch = load("convex/lib/bookingPatch.ts");
  eq(patch.bookingPatchForWrite({ status: "paid", note: { a: 1, b: 2 } }, { status: "paid", note: { b: 2, a: 1 }, verificationUpdatedAt: 5 }), { changed: {}, feedsRmv2: false }, "no-op booking patches stay no-ops");
  eq(patch.bookingPatchForWrite({ status: "paid" }, { status: "confirmed", verificationUpdatedAt: 5 }).feedsRmv2, true, "real changes still feed Rental Manager");
  const didit = load("convex/lib/diditResultFingerprint.ts");
  eq(didit.lateDiditApprovalEventKey("b1", "s1", null), "didit-late-approval:b1:s1:approved-final", "Didit event keys moved intact");
  for (const [file, name] of [["convex/lib/bookingPatch.ts", "bookingPatchForWrite"], ["convex/lib/diditResultFingerprint.ts", "diditProviderResultFingerprint"], ["convex/lib/checkoutSuccessEvidence.ts", "matchesCheckoutSuccess"]])
    ok(read(file).includes("export function " + name) && bookings.includes("import { ") && !new RegExp("^function " + name + "\\b", "m").test(bookings), name + " moved out of bookings.ts");

  // ---------- P1-E: /api routes call Convex in-process ----------
  const caller = load("src/server/convexCaller.ts");
  const { ConvexHttpClient } = require("convex/browser");
  ok(caller.convexClient("https://example.convex.cloud") instanceof ConvexHttpClient, "outside Convex (Vercel, next dev) routes keep the HTTP client");
  const fake = { query: async () => "q", mutation: async () => "m", action: async () => "a" };
  const inside = await caller.withInProcessConvex(fake, async () => { await later(1); return caller.convexClient("https://example.convex.cloud"); });
  ok(inside === fake, "inside the Convex Node action routes use the action context");
  const [a, b] = await Promise.all([
    caller.withInProcessConvex({ ...fake, tag: "a" }, async () => { await later(5); return caller.convexClient("x").tag; }),
    caller.withInProcessConvex({ ...fake, tag: "b" }, async () => { await later(1); return caller.convexClient("x").tag; }),
  ]);
  eq([a, b], ["a", "b"], "concurrent requests never share a caller");
  ok(caller.convexClient("https://example.convex.cloud") instanceof ConvexHttpClient, "the caller does not leak past the request");
  const node = read("convex/siteHttpNode.ts");
  ok(/withInProcessConvex\(caller, \(\) => dispatchSiteRequest\(/.test(node) && /ctx\.runMutation\(mutation/.test(node), "siteHttpNode dispatches with the in-process caller");
  for (const file of ["src/app/api/basket-v2/route.ts", "src/app/api/checkout-recovery/guest/route.ts", "src/app/api/bot/route.ts", "src/app/api/kit-check/route.ts", "src/lib/ratelimit.ts", "src/lib/gaffer.ts"]) {
    const source = read(file);
    ok(source.includes("convexClient(") && !source.includes("new ConvexHttpClient("), file + " no longer bounces back over public HTTPS");
  }
  const dispatch = read("src/server/siteDispatch.ts");
  for (const route of ["/api/basket-v2", "/api/bot", "/api/checkout-recovery/guest", "/api/kit-check"])
    ok(dispatch.includes('"' + route + '"'), route + " is still dispatched");
  ok(/pathPrefix: "\/api\/"/.test(read("convex/http.ts")), "Convex HTTP still owns /api");

  // ---------- P2: crons and dead files ----------
  const cronNames = source => [...source.matchAll(/crons\.(?:interval|cron|daily|hourly|weekly|monthly)\(\s*"([^"]+)"/g)].map(m => m[1]).sort();
  const crons = read("convex/crons.ts"), baseCrons = git("show", BASE + ":convex/crons.ts");
  const removed = ["backfill-normalized-account-emails"];
  eq(cronNames(crons), cronNames(baseCrons).filter(name => !removed.includes(name)), "only the finished migration cron is removed");
  ok(cronNames(crons).length === 88, "88 active crons remain");
  for (const name of ["recover-didit-webhooks", "reconcile-booking-stock-claims", "recover-checkout-profile-photo-cleanup", "reconcile-unmatched-refunds"])
    ok(cronNames(crons).includes(name), name + " still runs");
  ok(!crons.includes("(internal as any)"), "every cron target is type-checked");
  ok(read("convex/normalizedAccountEmailMigration.ts").includes("export const backfill"), "the migration stays callable");
  for (const file of ["convex/admin_republish.ts", "_commitmsg.txt"]) ok(!exists(file), file + " is deleted");
  ok(!git("ls-files", "tsconfig.tsbuildinfo").trim() && /tsbuildinfo/.test(read(".gitignore")), "tsbuildinfo is untracked and ignored");
  ok(!read("scripts/admin-auth-inventory.txt").includes("admin_republish"), "auth inventory no longer lists the deleted module");

  // ---------- browse -> cart -> checkout -> account contract ----------
  for (const file of ["src/app/gear/page.tsx", "src/app/gear/[slug]/page.tsx", "src/app/cart/page.tsx", "src/app/checkout/page.tsx", "src/app/checkout/success/page.tsx", "src/app/account/page.tsx",
    "src/app/cart/error.tsx", "src/app/checkout/error.tsx", "src/app/account/error.tsx"])
    ok(exists(file), file + " exists");
  for (const [file, name] of [["convex/catalog.ts", "resolveCartListings"], ["convex/checkout.ts", "priceQuote"], ["convex/checkout.ts", "start"], ["convex/checkout.ts", "stripeWebhook"],
    ["convex/sync.ts", "refreshCartStock"], ["convex/availability.ts", "forCheckoutTimeSlots"], ["convex/delivery.ts", "quote"]])
    ok(new RegExp("export const " + name + "\\b").test(read(file)), file + ":" + name + " is exported");
  for (const call of ["api.checkout.start", "api.checkout.priceQuote", "api.sync.refreshCartStock", "api.availability.forCheckoutTimeSlots", "api.delivery.quote"])
    ok(page.includes(call), "checkout calls " + call);
  const worker = read("cloudflare-production-worker.ts");
  ok(worker.includes('"/cf-shell/gear"') && worker.includes('"/cf-shell/account"') && worker.includes("cloudflare-proxy"), "the Worker still serves shells and proxies /api");

  console.log("PASS stage 17 P1/P2 cleanup (" + passed + " checks)");
})().catch(error => { console.error(error); process.exitCode = 1; });
