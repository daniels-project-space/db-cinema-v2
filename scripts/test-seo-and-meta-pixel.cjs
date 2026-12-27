#!/usr/bin/env node
/** SEO fix queue + env-gated Meta Pixel. Run after npm run build:cloudflare for the static-output checks. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const assets = path.resolve(root, process.env.CF_ASSETS_DIR || "cloudflare-assets");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "seo-pixel-"));
const { legacyRedirects } = require("../shared/legacyRedirects.cjs");
let checks = 0;
const ok = (value, message) => { assert.ok(value, message); checks++; };

function bundle(entry, name, define = {}) {
  const outfile = path.join(tmp, name + ".cjs");
  esbuild.buildSync({ entryPoints: [path.join(root, entry)], outfile, bundle: true, platform: "node", format: "cjs", define, logLevel: "silent" });
  return require(outfile);
}

const decode = (s) => s.replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const meta = (html, attr, key) => { const m = html.match(new RegExp("<meta " + attr + '="' + key + '" content="([^"]*)"')); return m ? decode(m[1]) : null; };
const pageTitle = (html) => { const m = html.match(/<title>([^<]*)<\/title>/); return m ? decode(m[1]) : null; };
const jsonLd = (html) => [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const routeHtml = (route) => { const file = path.join(assets, route === "/" ? "index.html" : route.slice(1) + ".html"); return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null; };

(async () => {
  // 1. P0 legacy gear URLs: 301 at the Worker, before any static asset or gear shell.
  const worker = bundle("cloudflare-production-worker.ts", "worker").default;
  const proxied = [];
  global.fetch = async (url) => { proxied.push(String(url)); return new Response("proxied", { status: 200 }); };
  const env = { ASSETS: { fetch: async () => new Response("missing", { status: 404 }) }, NEXT_PUBLIC_CONVEX_SITE_URL: "https://example.convex.site" };
  ok(Object.keys(legacyRedirects).length === 3, "three legacy redirects");
  for (const [from, to] of Object.entries(legacyRedirects)) {
    ok(from !== to && (to.startsWith("/hire/") || from.split("-").pop() === to.split("-").pop()), from + " goes to the same listing or its category");
    for (const [suffix, query] of [["", ""], ["/", ""], ["", "?utm_source=google"]]) {
      const res = await worker.fetch(new Request("https://dbcinemarentals.com" + from + suffix + query), env);
      ok(res.status === 301, from + suffix + query + " returns 301, got " + res.status);
      ok(res.headers.get("location") === "https://dbcinemarentals.com" + to + query, "location for " + from + suffix + query + ": " + res.headers.get("location"));
    }
    const www = await worker.fetch(new Request("https://www.dbcinemarentals.com" + from), env);
    ok(www.status === 301 && www.headers.get("location") === "https://dbcinemarentals.com" + from, "www still goes to the apex first");
  }
  const live = await worker.fetch(new Request("https://dbcinemarentals.com" + Object.values(legacyRedirects)[0]), env);
  ok(live.status !== 301, "current gear slug is not redirected");
  const nextConfig = fs.readFileSync(path.join(root, "next.config.ts"), "utf8");
  ok(/legacyRedirects\.cjs/.test(nextConfig) && /statusCode: 301/.test(nextConfig), "next.config mirrors the redirects as 301 for the Vercel origin");

  // 2. P0 /legal/membership: the route exists and is static, so every link resolves.
  const membershipPage = fs.readFileSync(path.join(root, "src/app/legal/membership/page.tsx"), "utf8");
  ok(!/searchParams|notFound\(/.test(membershipPage) && /force-static/.test(membershipPage), "membership terms no longer depend on the query string");
  const linkers = ["src/app/membership/page.tsx", "src/components/CheckoutMembership.tsx"];
  for (const file of linkers) ok(/\/legal\/membership\?version=\$\{MEMBERSHIP_TERMS_VERSION\}/.test(fs.readFileSync(path.join(root, file), "utf8")), file + " links to the static terms page");

  const built = fs.existsSync(path.join(assets, "index.html"));
  if (!built) throw new Error("Build output missing at " + assets + ": run npm run build:cloudflare first");
  const membership = routeHtml("/legal/membership");
  ok(membership, "/legal/membership is emitted as static HTML");
  ok(membership.includes('data-membership-terms="2026-12-membership-v12"') && membership.includes('data-membership-terms="2026-11-membership-v11"'), "both accepted versions are on the static page");
  for (const to of Object.values(legacyRedirects)) ok(routeHtml(to), to + " is a built page");

  // 3. P1 metadata and schema across all public static pages.
  const rewrites = {
    "/hire/lens-hire-london": ["Lens Hire London | Camera Lens Rental | DB Cinema", "Hire camera lenses in London by focal length, aperture and mount. Compare kits, check included accessories and book collection 09:00–22:00 daily."],
    "/hire/camera-hire-london": ["Camera Hire London | Cinema Camera Rental | DB Cinema", "Compare cinema and video camera hire in London. Check body, included lenses, media and batteries, then choose dates for collection or local delivery."],
    "/hire/lighting-hire-london": ["Lighting Hire London | Film & Photo Lighting | DB Cinema", "Find film and photography lighting for hire in London. Compare lights and kits, with included stands, modifiers and power accessories shown per listing."],
    "/contact": ["Contact DB Cinema Rentals | London Kit Hire", "Ask about cinema cameras, lenses, lighting or sound hire in London. Contact the team for kit advice, collection and local delivery."],
    [Object.values(legacyRedirects)[0]]: ["Sony 90mm f/2.8 Macro Lens Hire London | DB Cinema", "Hire the Sony 90mm f/2.8 Macro lens in London. Check mount, included accessories and daily rates, then book collection 09:00–22:00 or local delivery."],
  };
  for (const [route, [title, description]] of Object.entries(rewrites)) {
    const html = routeHtml(route);
    ok(html, route + " built");
    ok(pageTitle(html) === title, route + " title: " + pageTitle(html));
    ok(meta(html, "name", "description") === description, route + " description");
    ok(title.length <= 60 && description.length <= 160, route + " copy within limits");
  }
  const pages = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (!["_next", "cf-shell", "images", "data"].includes(entry.name)) walk(full); }
      else if (entry.name.endsWith(".html")) pages.push(full);
    }
  })(assets);
  let crumbPages = 0;
  const problems = [];
  for (const file of pages) {
    const rel = path.relative(assets, file).replace(/\\/g, "/");
    if (/^google[0-9a-f]+\.html$/.test(rel)) continue;
    const html = fs.readFileSync(file, "utf8");
    const route = rel === "index.html" ? "/" : "/" + rel.replace(/\.html$/, "");
    if (/<meta name="robots" content="noindex/.test(html) && !/^\/(gear|hire|legal|guides)\b/.test(route)) continue;
    // Redirect shells (e.g. /reviews -> /#reviews) carry no page metadata of their own.
    if (route !== "/" && html.includes("NEXT_REDIRECT;")) continue;
    const title = pageTitle(html) || "";
    if (title.length > 60) problems.push("title>60 " + route + " (" + title.length + ") " + title);
    if (!meta(html, "property", "og:image")) problems.push("og:image missing " + route);
    let blocks;
    try { blocks = jsonLd(html); } catch (error) { problems.push("invalid JSON-LD " + route); continue; }
    const crumbs = blocks.flatMap((b) => (b["@graph"] ? b["@graph"] : [b])).filter((b) => b["@type"] === "BreadcrumbList");
    const isGear = route.startsWith("/gear/");
    if (route !== "/" && !isGear && route !== "/legal/data-processing" && !/unsubscribe/.test(route)) {
      if (crumbs.length !== 1) problems.push("BreadcrumbList x" + crumbs.length + " " + route);
      else {
        const items = crumbs[0].itemListElement;
        const valid = items.length >= 2 && items.every((it, i) => it["@type"] === "ListItem" && it.position === i + 1 && it.name && /^https:\/\/dbcinemarentals\.com/.test(it.item)) && items[items.length - 1].item === "https://dbcinemarentals.com" + route;
        if (!valid) problems.push("bad BreadcrumbList " + route + " " + JSON.stringify(items));
        else crumbPages++;
      }
    }
  }
  ok(problems.length === 0, problems.length + " metadata problems:\n" + problems.slice(0, 40).join("\n"));
  ok(crumbPages >= 20, "BreadcrumbList on " + crumbPages + " non-gear pages");

  // 4. Meta Pixel: off unless a numeric Pixel ID is configured; consent-gated; Purchase once per booking.
  function fakeBrowser({ consent = "granted", pathname = "/" } = {}) {
    const store = new Map(consent ? [["dbc_ga_consent", consent]] : []);
    const appended = [];
    global.window = { location: { pathname }, localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) } };
    global.document = { createElement: () => ({}), head: { appendChild: (el) => appended.push(el) }, referrer: "", title: "" };
    return { appended, store };
  }
  const off = bundle("src/lib/metaPixel.ts", "pixel-off", { "process.env.NEXT_PUBLIC_META_PIXEL_ID": '""' });
  let browser = fakeBrowser();
  ok(off.META_PIXEL_ID === "", "pixel id empty by default");
  ok(!off.trackMetaEvent("PageView") && !off.trackMetaLead("contact") && !off.trackMetaPurchase({ bookingId: "b1", value: 10 }), "no events when unset");
  ok(browser.appended.length === 0 && global.window.fbq === undefined, "no script and no fbq when unset");
  ok(off.metaPixelId("abc") === "" && off.metaPixelId(" 123 ") === "" && off.metaPixelId("1234567890123456") === "1234567890123456", "only numeric Pixel IDs enable it");
  for (const file of pages) ok(!/connect\.facebook\.net|fbevents/.test(fs.readFileSync(file, "utf8")), "no Meta script in " + path.relative(assets, file));

  const ID = "1234567890123456";
  const on = bundle("src/lib/metaPixel.ts", "pixel-on", { "process.env.NEXT_PUBLIC_META_PIXEL_ID": JSON.stringify(ID) });
  browser = fakeBrowser({ consent: "denied" });
  ok(!on.trackMetaLead("contact") && browser.appended.length === 0, "denied consent: no pixel");
  browser = fakeBrowser({ consent: null });
  ok(!on.trackMetaLead("contact") && browser.appended.length === 0, "no consent choice yet: no pixel");
  browser = fakeBrowser({ pathname: "/admin/bookings" });
  ok(!on.trackMetaEvent("PageView") && browser.appended.length === 0, "admin pages: no pixel");
  browser = fakeBrowser();
  ok(on.trackMetaEvent("PageView"), "PageView sent after consent");
  ok(browser.appended.length === 1 && browser.appended[0].src === "https://connect.facebook.net/en_US/fbevents.js" && browser.appended[0].async === true, "fbevents.js loaded once");
  ok(on.trackMetaLead("contact"), "Lead sent");
  ok(on.trackMetaPurchase({ bookingId: "booking_123", value: 183.456 }), "Purchase sent");
  ok(!on.trackMetaPurchase({ bookingId: "booking_123", value: 183.456 }), "Purchase deduped by booking id");
  ok(!on.trackMetaPurchase({ bookingId: "", value: 10 }) && !on.trackMetaPurchase({ bookingId: "b2", value: NaN }), "invalid purchases rejected");
  ok(browser.appended.length === 1, "script still loaded once");
  const calls = global.window.fbq.queue.map((args) => JSON.parse(JSON.stringify(args)));
  assert.deepEqual(calls, [
    ["init", ID],
    ["track", "PageView", {}],
    ["consent", "grant"],
    ["track", "Lead", { content_name: "contact" }],
    ["consent", "grant"],
    ["track", "Purchase", { value: 183.46, currency: "GBP" }, { eventID: "purchase:booking_123" }],
  ]); checks++;
  browser.store.set("dbc_ga_consent", "denied");
  ok(!on.trackMetaLead("contact") && JSON.stringify(global.window.fbq.queue.at(-1)) === '["consent","revoke"]', "withdrawn consent revokes and stops events");

  console.log("test-seo-and-meta-pixel: " + checks + " checks passed (" + pages.length + " static pages scanned)");
})().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
