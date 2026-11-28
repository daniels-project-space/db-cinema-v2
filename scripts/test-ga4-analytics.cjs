const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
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

function browser(search = "") {
  const local = memoryStorage();
  const session = memoryStorage();
  const calls = [];
  const window = {
    location: { pathname: "/gear/fx3", search, origin: "https://dbcinemarentals.com" },
    localStorage: local,
    sessionStorage: session,
    dataLayer: [],
    gtag() { calls.push(Array.from(arguments)); },
    dispatchEvent() {},
  };
  return { window, calls, local, session };
}

function use(browserWindow) {
  global.window = browserWindow;
  global.document = { title: "Sony FX3" };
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
use(first.window);
const analytics = loadAnalytics();

assert.equal(analytics.GA_MEASUREMENT_ID, "G-VX7TEF8207");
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
assert.equal(first.calls.some((call) => call[0] === "consent" && call[1] === "update" && call[2].analytics_storage === "denied"), true);

delete first.window.gtag;
analytics.applyConsent("granted");
assert.equal(analytics.trackPurchase(purchase), false);
assert.doesNotThrow(() => analytics.trackAddToCart(item));
first.window.gtag = function () { first.calls.push(Array.from(arguments)); };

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

use(first.window);
const reloaded = loadAnalytics();
assert.equal(reloaded.trackPurchase(purchase), false, "a later page load sees the stored purchase");
assert.equal(purchaseCalls(first.calls).length, 1);

first.window.location = { pathname: "/admin/bookings", search: "", origin: "https://dbcinemarentals.com" };
assert.equal(reloaded.trackPageView("/admin/bookings"), false);
assert.equal(first.calls.filter((call) => call[1] === "page_view").length, 0);

const links = analytics.contactLinkFromHref;
assert.deepEqual(links("mailto:info@dbcinemarentals.com"), { link_type: "email", link_url: "mailto:info@dbcinemarentals.com" });
assert.equal(links("tel:+442012345678").link_type, "phone");
assert.equal(links("https://wa.me/442012345678").link_type, "whatsapp");
assert.equal(links("https://instagram.com/dbcinemarentals").link_type, "social");
assert.equal(links("https://dbcinemarentals.com/gear"), null);

function runBootstrap(pathname, search, stored) {
  const scripts = [];
  const context = {
    location: { pathname, search },
    localStorage: memoryStorage(stored),
    sessionStorage: memoryStorage(),
    scripts,
    URLSearchParams,
    encodeURIComponent,
    Date,
    JSON,
    Object,
  };
  context.window = context;
  context.document = {
    createElement() { return {}; },
    head: { appendChild(el) { scripts.push(el); } },
  };
  vm.runInNewContext(analytics.gaBootstrapScript(), context);
  return context;
}

const fresh = runBootstrap("/gear", "?debug_mode=1&utm_source=poster&gclid=g-1");
assert.equal(fresh.scripts.length, 1);
assert.match(fresh.scripts[0].src, /googletagmanager\.com\/gtag\/js\?id=G-VX7TEF8207/);
const queued = fresh.dataLayer.map((entry) => Array.from(entry));
assert.equal(queued[0][0], "consent");
assert.equal(queued[0][1], "default");
for (const key of ["ad_storage", "ad_user_data", "ad_personalization", "analytics_storage"]) {
  assert.equal(queued[0][2][key], "denied", key);
}
const config = queued.find((entry) => entry[0] === "config");
assert.ok(queued.indexOf(queued[0]) < queued.indexOf(config), "consent default is queued before config");
assert.equal(config[1], "G-VX7TEF8207");
assert.equal(config[2].send_page_view, false);
assert.equal(config[2].debug_mode, true);
assert.equal(config[2].campaign_source, "poster");
assert.equal(fresh.sessionStorage.values.get("dbc_ga_debug"), "1");
assert.equal(JSON.parse(fresh.sessionStorage.values.get("dbc_ga_campaign")).gclid, "g-1");
const scriptAt = analytics.gaBootstrapScript().indexOf("googletagmanager.com/gtag/js");
const consentAt = analytics.gaBootstrapScript().indexOf('analytics_storage:"denied"');
assert.ok(consentAt > -1 && consentAt < scriptAt);

const admin = runBootstrap("/admin", "");
assert.equal(admin.scripts.length, 0);
assert.equal(admin.dataLayer, undefined);

const returning = runBootstrap("/contact", "", [["dbc_ga_consent", "granted"]]);
const returningQueue = returning.dataLayer.map((entry) => Array.from(entry));
assert.equal(returningQueue[0][1], "default");
assert.equal(returningQueue[1][1], "update");
assert.equal(returningQueue[1][2].analytics_storage, "granted");
assert.equal(returningQueue[1][2].ad_user_data, "granted");
assert.ok(returningQueue.findIndex((entry) => entry[0] === "config") > 1);

console.log("ga4 analytics helper ok");
