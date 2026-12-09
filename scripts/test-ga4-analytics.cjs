const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const filename = path.resolve("src/lib/analytics.ts");
const source = fs.readFileSync(filename, "utf8");
const output = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function loadAnalytics() {
  const mod = new Module(filename);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  mod._compile(output, filename);
  return mod.exports;
}

function memoryStorage(initial) {
  const values = new Map(initial);
  return {
    values,
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
    removeItem(key) { values.delete(key); },
  };
}

function browser(search = "", pathname = "/gear/fx3", choice) {
  const local = memoryStorage(choice ? [["dbc_ga_consent", choice]] : []);
  const session = memoryStorage();
  const calls = [];
  const scripts = [];
  const window = {
    location: { pathname, search, origin: "https://dbcinemarentals.com" },
    localStorage: local,
    sessionStorage: session,
    dataLayer: { push(args) { calls.push(Array.from(args)); } },
    dispatchEvent() {},
  };
  const document = { title: "Sony FX3", referrer: "", createElement(tag) { return { tag }; }, head: { appendChild(element) { scripts.push(element); } } };
  return { window, document, calls, scripts, local, session };
}

function use(browser) {
  global.window = browser.window;
  global.document = browser.document;
}

const item = { item_id: "cam-1", item_name: "Sony FX3", price: 48, quantity: 1, rental_days: 3 };
const purchase = {
  transactionId: "book_1",
  dedupeId: "cs_test_1",
  value: 144,
  currency: "gbp",
  items: [{ item_id: "cam-1", item_name: "Sony FX3", price: 144, quantity: 1, rental_days: 3 }],
};

function purchaseCalls(calls) {
  return calls.filter((call) => call[0] === "event" && call[1] === "purchase");
}

const first = browser("?debug_mode=1&utm_source=newsletter&gclid=click-1");
use(first);
const analytics = loadAnalytics();

assert.equal(analytics.GA_MEASUREMENT_ID, "G-VX7TEF8207");
analytics.ensureGoogleAnalytics();
assert.deepEqual(first.scripts, [], "undecided browsers make no Google tag request");
assert.equal(first.window.gtag, undefined);
assert.equal(first.session.values.has("dbc_ga_campaign"), false, "undecided attribution is not stored");
assert.equal(analytics.trackAddToCart(item), false, "no choice yet does not send");
assert.equal(first.calls.filter((call) => call[0] === "event").length, 0);
assert.equal(first.session.values.get("dbc_ga_purchase:cs_test_1"), undefined);

analytics.applyConsent("denied");
assert.equal(analytics.trackAddToCart(item), false);
assert.equal(analytics.trackBeginCheckout({ value: 144, items: [item] }), false);
assert.equal(analytics.trackPurchase(purchase), false);
assert.equal(analytics.trackGenerateLead({ form_name: "enquiry", form_id: "contact" }), false);
assert.equal(analytics.trackContactClick({ link_type: "email", link_url: "mailto:info@dbcinemarentals.com" }), false);
assert.equal(analytics.trackPageView("/gear/fx3"), false);
assert.equal(first.calls.filter((call) => call[0] === "event").length, 0, "denied consent sends no events");
assert.equal(first.session.values.get("dbc_ga_purchase:cs_test_1"), undefined, "a denied purchase does not consume the dedupe key");
assert.deepEqual(first.scripts, [], "rejecting does not load the tag either");

analytics.applyConsent("granted");
assert.equal(first.scripts.length, 1, "explicit grant loads the tag once");
assert.match(first.scripts[0].src, /googletagmanager\.com\/gtag\/js\?id=G-VX7TEF8207/);
assert.equal(first.scripts[0].referrerPolicy, "no-referrer");
analytics.ensureGoogleAnalytics();
assert.equal(first.scripts.length, 1, "repeated rendering does not load another tag");
const [initial, updated] = first.calls;
assert.equal(initial[0], "consent");
assert.equal(initial[1], "default");
assert.equal(initial[2].analytics_storage, "denied");
assert.equal(updated[0], "consent");
assert.equal(updated[1], "update");
assert.equal(updated[2].analytics_storage, "granted");
for (const key of ["ad_storage", "ad_user_data", "ad_personalization"]) {
  assert.equal(initial[2][key], "denied", key);
  assert.equal(updated[2][key], "denied", key);
}
assert.equal(first.calls.find(call => call[0] === "config")[2].send_page_view, false);
assert.equal(first.calls.find(call => call[0] === "config")[2].page_location, "https://dbcinemarentals.com/gear/fx3");

assert.equal(analytics.trackAddToCart(item), true);
const added = first.calls.find((call) => call[1] === "add_to_cart");
assert.equal(added[2].currency, "GBP");
assert.equal(added[2].value, 48);
assert.deepEqual(added[2].items[0], item);
assert.equal(added[2].debug_mode, true);
assert.equal(added[2].campaign_source, "newsletter");
assert.equal(added[2].gclid, "click-1");

assert.equal(analytics.trackBeginCheckout({ value: 144.5, items: [item, { item_id: "", item_name: "skip", price: 1, quantity: 1 }] }), true);
const checkout = first.calls.find((call) => call[1] === "begin_checkout")[2];
assert.equal(checkout.currency, "GBP");
assert.equal(checkout.value, 144.5);
assert.equal(checkout.items.length, 1);
assert.equal(checkout.items[0].item_id, "cam-1");

assert.equal(analytics.trackPurchase(purchase), true);
assert.equal(analytics.trackPurchase(purchase), false, "strict-mode second call does not send again");
assert.equal(purchaseCalls(first.calls).length, 1);
const params = purchaseCalls(first.calls)[0][2];
assert.equal(params.currency, "GBP");
assert.equal(params.value, 144);
assert.equal(params.transaction_id, "book_1");
assert.deepEqual(params.items[0], purchase.items[0]);
assert.equal(first.session.values.get("dbc_ga_purchase:cs_test_1"), "1");
assert.equal(first.local.values.get("dbc_ga_purchase:cs_test_1"), "1");

use(first);
const reloaded = loadAnalytics();
assert.equal(reloaded.trackPurchase(purchase), false, "a later page load sees the stored purchase");
assert.equal(purchaseCalls(first.calls).length, 1);

first.window.location = { pathname: "/admin/bookings", search: "", origin: "https://dbcinemarentals.com" };
assert.equal(reloaded.trackPageView("/admin/bookings"), false);
assert.equal(first.calls.filter((call) => call[1] === "page_view").length, 0);

const links = analytics.contactLinkFromHref;
assert.deepEqual(links("mailto:info@dbcinemarentals.com"), { link_type: "email" });
assert.equal(links("tel:+442012345678").link_type, "phone");
assert.equal(links("https://wa.me/442012345678").link_type, "whatsapp");
assert.equal(links("https://instagram.com/dbcinemarentals").link_type, "social");
assert.equal(links("https://dbcinemarentals.com/gear"), null);

const denial = browser("?utm_source=ignored", "/gear", "denied");
use(denial);
analytics.ensureGoogleAnalytics();
assert.deepEqual(denial.scripts, []);
assert.equal(denial.session.values.has("dbc_ga_campaign"), false);
const admin = browser("", "/admin/customers", "granted");
use(admin);
analytics.ensureGoogleAnalytics();
assert.deepEqual(admin.scripts, [], "admin paths never load a Google tag");

const privateCheckout = browser("?session_id=cs_test_SYNTHETIC&flow_token=SYNTHETIC_FLOW&utm_campaign=launch", "/checkout/success", "granted");
privateCheckout.document.referrer = "https://dbcinemarentals.com/account/verification/booking_SYNTHETIC?session_id=cs_test_OLD";
privateCheckout.document.title = "Private customer name";
use(privateCheckout);
analytics.ensureGoogleAnalytics();
assert.equal(privateCheckout.scripts.length, 1, "persisted opt-in initializes on a fresh checkout result");
assert(analytics.trackPageView("/checkout/success?session_id=cs_test_SYNTHETIC"));
assert(analytics.trackContactClick(links("mailto:person@example.invalid?subject=private")));
assert(analytics.trackContactClick(links("tel:+440001234567")));
assert.equal(analytics.trackPurchase({ ...purchase, transactionId: "cs_test_SYNTHETIC", dedupeId: "cs_test_SYNTHETIC" }), false, "a Stripe capability cannot become the GA transaction ID");
assert(analytics.trackPurchase({ ...purchase, transactionId: "book_2", dedupeId: "cs_test_SYNTHETIC" }));
const checkoutPayloads = privateCheckout.calls.filter(call => call[0] === "config" || call[0] === "event");
for (const call of checkoutPayloads) {
  assert.equal(call[2].page_location, "https://dbcinemarentals.com/checkout/success");
  assert.equal(call[2].page_referrer, "https://dbcinemarentals.com/account/verification");
  assert.equal(call[2].page_title, "Checkout result");
  assert.equal(call[2].campaign_name, "launch");
}
assert.doesNotMatch(JSON.stringify(checkoutPayloads), /SYNTHETIC|cs_test_|person@example|1234567|Private customer name/i);

for (const [actual, sanitized] of [["/account/verification/private-booking", "/account/verification"], ["/kit/private-share-key", "/kit"], ["/cart/quote/private-quote-key", "/cart/quote"]]) {
  privateCheckout.window.location.pathname = actual;
  privateCheckout.window.location.search = "?email=private%40example.invalid";
  privateCheckout.document.referrer = "https://example.com/private-path?access=secret";
  assert(analytics.trackPageView(actual));
  const params = privateCheckout.calls.at(-1)[2];
  assert.equal(params.page_path, sanitized);
  assert.equal(params.page_location, `https://dbcinemarentals.com${sanitized}`);
  assert.equal(params.page_referrer, "https://example.com");
  assert.doesNotMatch(JSON.stringify(params), /private-share|private-quote|private-booking|access=secret|example.invalid/);
}
const recorded = privateCheckout.calls.filter(call => call[0] === "event").length;
analytics.applyConsent("denied");
assert.equal(privateCheckout.window["ga-disable-G-VX7TEF8207"], true);
assert.equal(privateCheckout.calls.at(-1)[2].analytics_storage, "denied");
assert.equal(privateCheckout.session.values.has("dbc_ga_campaign"), false);
assert.equal(analytics.trackPageView("/gear"), false);
assert.equal(analytics.trackContactClick({ link_type: "phone" }), false);
assert.equal(privateCheckout.calls.filter(call => call[0] === "event").length, recorded);
assert.equal(privateCheckout.scripts.length, 1, "denial does not load a new tag");

const storageFailure = browser("", "/gear", "granted");
use(storageFailure);
analytics.ensureGoogleAnalytics();
storageFailure.window.localStorage.setItem = () => { throw Error("storage disabled"); };
analytics.applyConsent("denied");
assert.equal(analytics.readConsent(), "denied", "a failed storage write does not re-enable a rejected visit");
assert.equal(analytics.trackPageView("/gear"), false);

console.log("PASS GA4 loads only for consent, withdrawal disables telemetry, and checkout, verification, private links, contact destinations and referrers stay out of analytics payloads.");
