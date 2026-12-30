const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { load, put, db } = require("./lib/rentalTestHarness.cjs");
const root = path.resolve(__dirname, "..");
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);

async function main() {
  const homePage = fs.readFileSync(path.join(root, "src/app/page.tsx"), "utf8");
  const homeSearchComponent = fs.readFileSync(path.join(root, "src/components/HomeGearSearch.tsx"), "utf8");
  assert.match(homeSearchComponent, /select pickup and return times at checkout/, "Quick booking explains when exact times are chosen");
  assert.doesNotMatch(homeSearchComponent, /Pick your dates and times/, "Quick booking must not ask for times before checkout");
  const proofTiles = homePage.indexOf("London, on the label");
  const gearSearchSection = homePage.indexOf('aria-label="Find and book rental gear"');
  const proofTilesEnd = homePage.indexOf("</section>", proofTiles);
  const cameraDeconstruct = homePage.indexOf("<CameraDeconstruct />");
  const featuredGear = homePage.indexOf("<HomeGearSearch categories={categories} featured=");
  const categoryTiles = homePage.indexOf("<HomeCategoryGrid categories={categories} />");
  assert(proofTiles >= 0 && proofTilesEnd > proofTiles && proofTilesEnd < gearSearchSection && gearSearchSection < cameraDeconstruct && cameraDeconstruct < featuredGear && featuredGear < categoryTiles, "The general landing search follows the four proof tiles and precedes the camera animation and catalogue sections");
  assert(homeSearchComponent.includes('aria-label={featured ? "Search featured rental gear" : "Search rental gear"}'), "Homepage search labels distinguish featured gear from the general catalogue");
  assert(fs.readFileSync(path.join(root, "src/app/gear/GearCatalogueClient.tsx"), "utf8").includes('id="ai-item-assembly"'), "The AI kit-builder action has a real destination anchor");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-home-marketing-search-"));
  const categories = ["Cameras", "Lenses", "Lighting", "Audio", "Sound & DJ", "Drones", "Grip", "Packages"].map(name => ({ name, count: 3 }));
  const sourceListing = {
    _id: "fixture-red-komodo",
    slug: "red-komodo",
    title: "RED Komodo Cinema Camera | classicstudiofixture Aputure Nanlite camera lens",
    copyReview: { sourceTitle: "RED Komodo Kit | Search tags: classicstudiofixture" },
    category: "Cameras",
    itemType: "camera-body",
    active: true,
    marketingOnly: true,
    marketingOnlySource: "admin",
    stockMappingStatus: "complete",
    components: [{ inventoryUnitId: "fixture-red-unit", qty: 1 }],
    r2Images: ["/images/home/maintained-cinema-gear-20261028.webp"],
    pricing: { daily: 100 },
  };
  const publicMarketingListingTitle = load("src/lib/publicMarketingListingTitle.ts").publicMarketingListingTitle;
  assert.equal(publicMarketingListingTitle(sourceListing.title), "RED Komodo Cinema Camera", "the public card title drops noisy search tags");
  assert.equal(sourceListing.title, "RED Komodo Cinema Camera | classicstudiofixture Aputure Nanlite camera lens", "clean card copy does not mutate the searchable source title");
  const hiddenRedListing = {
    ...sourceListing,
    _id: "fixture-hidden-red-komodo",
    slug: "hidden-red-komodo",
    title: "RED Komodo hidden listing",
    suppressed: true,
    marketingOnly: false,
    marketingOnlySource: "admin",
  };
  const fx3Kit = {
    _id: "fixture-fx3-kit",
    slug: "2x-sony-fx3-24-70-tripods",
    title: "2x Sony FX3 Cameras, 24–70mm GM Lenses and Tripods",
    category: "Cameras",
    itemType: "camera-body",
    active: true,
    marketingOnly: false,
    marketingOnlySource: "admin",
    stockMappingStatus: "complete",
    components: [
      { inventoryUnitId: "fixture-sony-fx3", qty: 2 },
      { inventoryUnitId: "fixture-sony-gm-24-70", qty: 2 },
      { inventoryUnitId: "fixture-small-rig-tripod", qty: 2 },
    ],
    r2Images: ["/images/home/maintained-cinema-gear-20261028.webp"],
    pricing: { daily: 100 },
  };
  const a7vListing = {
    ...fx3Kit,
    _id: "fixture-sony-a7-v",
    slug: "sony-a7-v",
    title: "Sony A7 V Full-Frame Camera",
    components: [{ inventoryUnitId: "fixture-sony-a7-v", qty: 1 }],
  };
  const canonLensListing = {
    ...fx3Kit,
    _id: "fixture-canon-lens-set",
    slug: "canon-lens-set",
    title: "Canon 24–105mm and 16–35mm L-Series Lenses",
    category: "Lenses",
    itemType: "lens",
    components: [{ inventoryUnitId: "fixture-canon-lenses", qty: 1 }],
  };
  let fixtureListings = [sourceListing, hiddenRedListing, fx3Kit, a7vListing, canonLensListing];
  const searchDb = {
    query(table) {
      assert.equal(table, "listings");
      const query = {
        collect: async () => fixtureListings,
        withSearchIndex(name, build) {
          const fields = { search_title: "title", search_source_title: "copyReview.sourceTitle" };
          assert(Object.hasOwn(fields, name));
          const filters = {};
          const builder = {
            search(field, value) { assert.equal(field, fields[name]); filters.search = value; return builder; },
            eq(field, value) { filters[field] = value; return builder; },
          };
          build(builder);
          return {
            async *[Symbol.asyncIterator]() {
              const terms = String(filters.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
              for (const listing of fixtureListings) {
                if (listing.active === filters.active && (filters.category === undefined || listing.category === filters.category) && terms.some(term => (name === "search_title" ? listing.title : listing.copyReview?.sourceTitle ?? "").toLowerCase().includes(term))) yield listing;
              }
            },
          };
        },
        withIndex(name, build) {
          if (name === "by_active_itemType") return { take: async () => [] };
          assert(["by_category", "by_category_active_demand", "by_active"].includes(name), `Unexpected catalogue index: ${name}`);
          const filters = {};
          const builder = { eq(field, value) { filters[field] = value; return builder; } };
          build(builder);
          const matching = fixtureListings.filter(listing => (filters.category === undefined || listing.category === filters.category) && (filters.active === undefined || listing.active === filters.active));
          return {
            collect: async () => matching,
            order: () => ({ async *[Symbol.asyncIterator]() { for (const listing of matching) yield listing; } }),
          };
        },
      };
      return query;
    },
  };
  const gearSearchIntent = load("src/lib/gearSearchIntent.ts").gearSearchIntent;
  const intent = gearSearchIntent("RED cameras", categories);
  const searchHomeGear = load("convex/catalog.ts").searchHomeGear;
  const backendResult = await searchHomeGear.handler({ db: searchDb }, { search: intent.search, category: intent.categories[0] });
  assert.equal(backendResult.listings.length, 1, "The authoritative catalog search returns the active RED marketing listing");
  assert.equal(backendResult.listings[0].marketingOnly, true);
  assert.equal(backendResult.listings[0].bookable, false, "A completed stock mapping does not make a marketing-only item bookable");
  assert.match(backendResult.listings[0].title, /classicstudiofixture/, "the original catalogue title and its searchable alias remain intact in backend data");
  assert.deepEqual(backendResult.listings.map(listing => listing.slug), ["red-komodo"], "suppressed marketing-like rows stay hidden from homepage search");
  const aliasIntent = gearSearchIntent("classicstudiofixture cameras", categories);
  const aliasResult = await searchHomeGear.handler({ db: searchDb }, { search: aliasIntent.search, category: aliasIntent.categories[0] });
  assert.deepEqual(aliasResult.listings, backendResult.listings, "The legacy alias finds the same reviewed public card with no change to booking or visibility");
  const catalogueListings = await load("convex/catalog.ts").listListings.handler(
    { db: searchDb }, { category: "Cameras", search: "RED", limit: 20 },
  );
  assert.deepEqual(catalogueListings.map(listing => listing.slug), ["red-komodo"], "catalogue search includes active marketing listings but excludes suppressed listings");
  const modelListings = [
    { ...fx3Kit, _id: "fixture-fx3-spaced", slug: "fx3-spaced", title: "Sony FX 3 compact cinema camera" },
    { ...fx3Kit, _id: "fixture-fx30", slug: "fx30", title: "Sony FX30 cinema camera" },
    { ...a7vListing, _id: "fixture-a7v-joined", slug: "a7v-joined", title: "Sony A7V cinema camera" },
    { ...a7vListing, _id: "fixture-a7iv-joined", slug: "a7iv-joined", title: "Sony A7IV cinema camera" },
  ];
  fixtureListings.push(...modelListings);
  const browseByModel = async search => (await load("convex/catalog.ts").listListings.handler(
    { db: searchDb }, { category: "Cameras", search: gearSearchIntent(search, categories).search, limit: 20 },
  )).map(listing => listing.slug).sort();
  assert.deepEqual(await browseByModel("Sony FX3"), ["2x-sony-fx3-24-70-tripods", "fx3-spaced"], "The ordinary Gear search finds both FX3 spellings and excludes the FX30");
  assert.deepEqual(await browseByModel("Sony A7 V"), ["a7v-joined", "sony-a7-v"], "The ordinary Gear search finds both A7 V spellings and excludes A7 IV");
  assert.deepEqual((await load("convex/catalog.ts").listListings.handler(
    { db: searchDb }, { category: "Lenses", search: "Canon 16-35mm", limit: 20 },
  )).map(listing => listing.slug), ["canon-lens-set"], "Hyphens in renter searches match typographic range dashes in listing titles");
  fixtureListings = fixtureListings.filter(listing => !modelListings.includes(listing));
  const fx3Search = await searchHomeGear.handler({ db: searchDb }, { search: "2x Sony FX3 Cameras 24–70mm GM Lenses Tripods", category: "Cameras" });
  assert.equal(fx3Search.listings.length, 1, "the specifically reported multi-item Sony FX3 kit is discoverable when its canonical mapping is complete");
  assert.equal(fx3Search.listings[0].bookable, true, "the complete two-body/two-lens/two-tripod stock mapping is not classified as permanently unavailable");
  assert.deepEqual(fx3Search.listings[0].components.map(component => component.qty), [2, 2, 2], "the kit’s real component quantities remain explicit in the catalogue contract");
  const fullKitTerm = "2 × Sony FX3 Cameras, 24–70mm GM Lenses and Tripods";
  const fullKitIntent = gearSearchIntent(fullKitTerm, categories);
  assert.equal(fullKitIntent.search, "2x sony fx3 24-70mm gm tripod", "A spaced multiplication sign preserves the package quantity constraint");
  const packageKit = {...fx3Kit,_id:"fixture-packaged-fx3",slug:"sony-fx3-dual-package",category:"Packages",isPackage:true};
  const dozenKit = {...packageKit,_id:"fixture-dozen-fx3",slug:"sony-fx3-dozen-package",title:"12x Sony FX3 Cameras, 24–70mm GM Lenses and Tripods"};
  fixtureListings.push(packageKit, dozenKit);
  const mixedKit = await searchHomeGear.handler({ db: searchDb }, { search: fullKitIntent.search });
  assert.deepEqual(mixedKit.listings.map(listing => listing.slug).sort(), ["2x-sony-fx3-24-70-tripods","sony-fx3-dual-package"],"A search across camera, lens and grip terms also finds the complete package, regardless of its catalogue department");
  const detailedKit = await load("convex/catalog.ts").listListings.handler({ db: searchDb }, { search: fullKitIntent.search });
  assert.deepEqual(detailedKit.map(listing => listing.slug).sort(), ["2x-sony-fx3-24-70-tripods","sony-fx3-dual-package"],"Gear results preserve the exact quantity and exclude the 12-camera bundle");
  fixtureListings = fixtureListings.filter(listing => listing !== packageKit && listing !== dozenKit);
  const exactZoom = { ...canonLensListing, _id: "exact-sony-zoom", slug: "exact-sony-zoom", title: "Sony FE 24–70 mm GM Zoom Lens" };
  const splitZoom = { ...canonLensListing, _id: "false-sony-zoom", slug: "false-sony-zoom", title: "Sony FE 24–105mm GM Zoom and 70mm Prime" };
  fixtureListings.push(exactZoom, splitZoom);
  const zoomIntent = gearSearchIntent("Sony 24-70mm GM lens", categories);
  assert.deepEqual((await load("convex/catalog.ts").listListings.handler({ db: searchDb }, { search: zoomIntent.search, category: "Lenses" })).map(listing => listing.slug), ["exact-sony-zoom"], "Exact focal range excludes a different zoom plus a separate 70mm prime");
  assert.deepEqual((await searchHomeGear.handler({ db: searchDb }, { search: zoomIntent.search, category: "Lenses" })).listings.map(listing => listing.slug), ["exact-sony-zoom"], "Homepage exact focal range also excludes coincidental number matches and accepts a space before mm");
  fixtureListings = fixtureListings.filter(listing => listing !== exactZoom && listing !== splitZoom);
  const absentVenice = await searchHomeGear.handler({ db: searchDb }, { search: "Sony Venice", category: "Cameras" });
  assert.deepEqual(absentVenice.listings, [], "a product-specific Sony Venice query never falls back to unrelated Sony FX3 or A7 V items");
  const exactA7V = await searchHomeGear.handler({ db: searchDb }, { search: "Sony A7 V", category: "Cameras" });
  assert.deepEqual(exactA7V.listings.map(listing => listing.slug), ["sony-a7-v"], "model spacing normalization still finds the exact A7 V listing");
  const absentOrion = await searchHomeGear.handler({ db: searchDb }, { search: "Orion lenses", category: "Lenses" });
  assert.deepEqual(absentOrion.listings, [], "a product-specific Orion query never falls back to unrelated Canon lenses");
  const cameraCategory = await searchHomeGear.handler({ db: searchDb }, { search: "Cameras", category: "Cameras" });
  assert.deepEqual(cameraCategory.listings.map(listing => listing.slug), ["red-komodo", "2x-sony-fx3-24-70-tripods", "sony-a7-v"], "selecting a department returns its visible marketing and bookable listings for the homepage rail");
  fixtureListings = fixtureListings.filter(listing => listing._id !== sourceListing._id);
  const absentRed = await searchHomeGear.handler({ db: searchDb }, { search: "RED cameras", category: "Cameras" });
  assert.deepEqual(absentRed.listings, [], "a RED camera query shows no unrelated category bestsellers when no public RED listing exists");
  const redListing = backendResult.listings[0];
  const featuredProducts = [
    { hyggloProductId: 947433, slug: "sony-venice-947433", title: "Sony Venice 6K Full Frame Digital Cinema Camera" },
    { hyggloProductId: 1029181, slug: "atlas-orion-1029181", title: "Atlas Orion 40mm 65mm 100mm 2x Anamorphic Cine Cinema Prime Lens Set PL Camera" },
    { hyggloProductId: 1029213, slug: "red-komodo-1029213", title: "RED Komodo X 6K Digital Cinema Camera" },
  ];
  for (const product of featuredProducts) {
    put("listings", {
      ...product, active: true, category: "Cameras", itemType: "camera-body", marketingOnly: true,
      pricing: { daily: 100 }, sourceImages: [redListing.heroImage],
    });
  }
  const featured = await load("convex/catalog.ts").bestSellers.handler({ db }, { homeShowcase: true, limit: 3 });
  const entry = path.join(dir, "fixture.tsx");
  fs.writeFileSync(entry, `import React from "react";import{createRoot}from"react-dom/client";import{HomeGearSearch}from${JSON.stringify(path.join(root, "src/components/HomeGearSearch.tsx"))};import{HomeCategoryGrid}from${JSON.stringify(path.join(root, "src/components/HomeCategoryGrid.tsx"))};const categories=${JSON.stringify(categories)};createRoot(document.getElementById("root")!).render(new URLSearchParams(location.search).has("featured")?<HomeGearSearch categories={categories} featured={${JSON.stringify(featured)}}/>:<><HomeCategoryGrid categories={categories}/><HomeGearSearch categories={categories}/></>);`);
  const modules = {
    "next/link": `import React from "react";export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`,
    "next/navigation": `export function useRouter(){return{push(){}}}`,
    "convex/react": `export function useMutation(){return window.__trackFixtureMutation??=(async(event)=>{window.__searchEvents.push(event)})}export function useQuery(ref,args){return ref==="catalog.getListingBySlug"&&args.slug==="red-komodo"?${JSON.stringify(redListing)}:null}export function useQueries(requests){window.__searchRequests.push(requests);const entry=Object.entries(requests)[0];if(!entry)return{};const[key,request]=entry;if(request.query==="catalog.getListingBySlug")return{[key]:window.__quickBookFailure&&!request.args.readAttempt?(window.__quickBookFailure==="stalled"?undefined:new Error("Private listing fixture error")):request.args.slug==="red-komodo"?${JSON.stringify(redListing)}:{pricing:{daily:100},displayOnly:false,marketingOnly:true,bookable:true}};if(window.__failHomeSearch&&request.args.search==="red"&&!request.args.readAttempt)return{[key]:window.__failHomeSearch==="stalled"?undefined:new Error("Private catalogue fixture error")};if(request.args.search==="2x sony fx3 24-70mm gm tripod"&&!request.args.category)return{[key]:${JSON.stringify(mixedKit)}};if(request.args.search==="Cameras"&&request.args.category==="Cameras")return{[key]:${JSON.stringify(cameraCategory)}};if(request.args.search==="classicstudiofixture"&&request.args.category==="Cameras")return{[key]:${JSON.stringify(aliasResult)}};if(request.args.search!=="red"||request.args.category!=="Cameras")return{[key]:{mode:"empty",category:"Cameras",listings:[]}};return{[key]:${JSON.stringify(backendResult)}}}`,
    "@cvx/_generated/api": `export const api={catalog:{searchHomeGear:"catalog.searchHomeGear",getListingBySlug:"catalog.getListingBySlug"},analytics:{track:"analytics.track"}}`,
    "@/components/SmartImage": `import React from "react";export function SmartImage({src,fallbackSources,alt,className}){return <img src={src??fallbackSources?.[0]??""} alt={alt} className={className} data-testid="listing-photo"/>}`,
    "@/components/icons": `import React from "react";const Icon=props=><span aria-hidden="true" {...props}/>;export const IconArrowRight=Icon,IconSearch=Icon,IconX=Icon,IconHeart=Icon,IconCheck=Icon`,
    "@/components/account/AccountProvider": `export function useAccount(){return{me:null}}`,
    "@/components/gaffer/GafferFocus": `export function useGafferFocus(){return{focusedId:null,suggestedIds:[]}}`,
    "@/lib/firstPartyAnalytics": `export function firstPartySessionId(){return window.__analyticsConsent?"fixture-session":null}export async function trackFirstPartyEvent(track,event){if(!firstPartySessionId())return false;await track(event);return true}export function onAnalyticsConsentChange(listener){window.addEventListener("dbc:analytics-consent",listener);return()=>window.removeEventListener("dbc:analytics-consent",listener)}`,
    "@/lib/analytics": `export function trackGenerateLead(){throw new Error("Unexpected fixture tracking")}`,
    "@/components/Reveal": `import React from "react";export function Reveal({children,className}){return <div className={className}>{children}</div>}`,
    "@/components/booking/BookingPanel": `import React from "react";export function BookingPanel({listing,onAdded}){return <div data-testid="fixture-rental-options">{listing.title}<button type="button" data-testid="fixture-add-to-kit" onClick={onAdded}>Add to kit</button></div>}`,
    "@/lib/dateSelection": `export function pickRentalDates(){return{start:null,end:null}}`,
    "@/lib/pricing": `export function formatRate(value){return String(value)}export function quote(){return{perDay:0}}`,
    "./useCatalogRevisionRefresh": `export function useCatalogRevisionRefresh(){return{stale:false,refresh(){}}}`,
  };
  const plugin = {
    name: "home-marketing-search-fixture",
    setup(build) {
      build.onResolve({ filter: /.*/ }, args => modules[args.path] ? { path: args.path, namespace: "fixture" } : undefined);
      build.onResolve({ filter: /HomeGearSearch\.module\.css$/ }, () => ({ path: "styles", namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({
        loader: "jsx",
        resolveDir: root,
        contents: modules[args.path] ?? `export default new Proxy({}, {get:(_target,key)=>String(key)})`,
      }));
    },
  };
  await require("esbuild").build({ absWorkingDir: root, nodePaths: [path.join(root, "node_modules")], entryPoints: [entry], outfile: path.join(dir, "fixture.js"), bundle: true, platform: "browser", format: "iife", jsx: "automatic", tsconfig: path.join(root, "tsconfig.json"), plugins: [plugin], define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" } });
  const globalCss = await require("postcss")([require("@tailwindcss/postcss")({ base: root })]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const moduleCss = fs.readFileSync(path.join(root, "src/components/HomeGearSearch.module.css"), "utf8");
  const server = http.createServer((request, response) => {
    if (request.url === "/fixture.js") { response.setHeader("Content-Type", "application/javascript"); return response.end(fs.readFileSync(path.join(dir, "fixture.js"))); }
    if (request.url === "/fixture.css") { response.setHeader("Content-Type", "text/css"); return response.end(`${globalCss.css}\n${moduleCss}\n:root{--font-inter:Inter,sans-serif;--font-grotesk:"Space Grotesk",sans-serif}body{margin:0;background:#08080a;color:#fff;font-family:var(--font-inter)}`); }
    if (request.url === "/site-fonts.css") { response.setHeader("Content-Type", "text/css"); return response.end(fs.readFileSync(path.join(root, "src/app/fonts.css"))); }
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(request.url)) { response.setHeader("Content-Type", "font/woff2"); return response.end(fs.readFileSync(path.join(root, "public", request.url))); }
    if (request.url === redListing.heroImage) { response.setHeader("Content-Type", "image/webp"); return fs.createReadStream(path.join(root, "public", redListing.heroImage.slice(1))).pipe(response); }
    response.setHeader("Content-Type", "text/html");
    response.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DB Cinema rental gear search</title><link rel="stylesheet" href="/fixture.css"><link rel="stylesheet" href="/site-fonts.css"></head><body><div id="root"></div><script>window.__searchRequests=[];window.__searchEvents=[]</script><script src="/fixture.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-home-marketing-chrome-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  let browser;
  try {
    let port;
    for (let attempt = 0; attempt < 100 && !port; attempt++) {
      try { port = global.__dbcLaunch0.port; }
      catch { await wait(100); }
    }
    assert(port, "Temporary Chromium starts for the synthetic storefront test");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect("about:blank");
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    const screenshots = [];
    for (const [width, height] of [[320, 844], [390, 844], [768, 900], [1280, 900], [1440, 900]]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt = 0; attempt < 50 && !await browser.evaluate(`!!document.querySelector('input[type="search"]')`); attempt++) await wait(40);
      assert.equal(await browser.evaluate(`document.querySelector('input[type="search"]')?.getAttribute('aria-label')`), "Search rental gear", `The interactive search describes its visible section at ${width}px`);
      const gearFinderText = await browser.evaluate(`document.querySelector('section[aria-label="Find and book rental gear"]')?.innerText ?? ""`);
      assert.doesNotMatch(gearFinderText, /\b(?:cancellation|cancel|refund)\b/i, `The gear finder has no redundant cancellation notice at ${width}px`);
      let idlePlaceholder;
      for (let attempt = 0; attempt < 75; attempt++) {
        idlePlaceholder = await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]');const example=document.querySelector('[class*="examplePlaceholder"]');return{text:example?.textContent?.trim(),opacity:example&&getComputedStyle(example).opacity,placeholder:input?.placeholder}})()`);
        if (idlePlaceholder.text && Number(idlePlaceholder.opacity) > 0) break;
        await wait(40);
      }
      assert(idlePlaceholder.text && Number(idlePlaceholder.opacity) > 0, `The empty search overlays a visible animated catalog example at ${width}px: ${JSON.stringify(idlePlaceholder)}`);
      assert.equal(idlePlaceholder.placeholder, "", `The animated example replaces—not duplicates—the input placeholder at ${width}px`);
      await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'classicstudiofixture cameras');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!document.querySelector('[aria-label="Gear search results carousel"] button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]')`); attempt++) await wait(50);
      const aliasCard = await browser.evaluate(`(()=>{const card=document.querySelector('[aria-label="Gear search results carousel"] button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]');return{count:document.querySelectorAll('[aria-label="Gear search results carousel"] button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]').length,title:card?.querySelector('span.mt-4')?.textContent.trim(),text:card?.textContent.trim(),ariaLabel:card?.getAttribute('aria-label')}})()`);
      assert.equal(aliasCard.count, 1, `Noisy legacy search aliases still find their listing at ${width}px: ${JSON.stringify(aliasCard)}`);
      assert.equal(aliasCard.title, "RED Komodo Cinema Camera", `The alias search result shows the clean public title at ${width}px`);
      assert.equal(aliasCard.ariaLabel, "Choose rental dates for RED Komodo Cinema Camera", `The clean card keeps the ordinary date-selection action at ${width}px`);
      assert(!aliasCard.text.includes("classicstudiofixture"), `Search-only alias text stays out of the visible marketing card at ${width}px`);
      await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,' ');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      assert.equal(await browser.evaluate(`!!document.querySelector('[class*="examplePlaceholder"]')`),false,`Even a space removes the animated overlay immediately at ${width}px`);
      await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await wait(550);
      await browser.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await wait(100);
      for (let attempt = 0; attempt < 30 && !await browser.evaluate(`document.querySelector('[class*="examplePlaceholder"]')?.textContent.trim()==='Sony FX3 kits'`); attempt++) await wait(50);
      const reducedBefore=await browser.evaluate(`(()=>{const example=document.querySelector('[class*="examplePlaceholder"]');return{text:example.textContent.trim(),animation:getComputedStyle(example.querySelector('span')).animationName}})()`);
      await wait(700);
      assert.deepEqual(await browser.evaluate(`(()=>{const example=document.querySelector('[class*="examplePlaceholder"]');return{text:example.textContent.trim(),animation:getComputedStyle(example.querySelector('span')).animationName}})()`),reducedBefore,`Changing to reduced motion freezes the example at ${width}px`);
      assert.equal(reducedBefore.text,'Sony FX3 kits');assert.equal(reducedBefore.animation,'none');
      await browser.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});await wait(500);
      const rim = await browser.evaluate(`(()=>{const root=document.querySelector('input[type="search"]').closest('[class*="root"]'),edge=getComputedStyle(root,'::before'),inner=getComputedStyle(root,'::after');return{width:parseFloat(edge.paddingTop),opacity:Number(edge.opacity),animation:edge.animationName,innerBorder:parseFloat(inner.borderTopWidth),pointer:edge.pointerEvents}})()`);
      assert(rim.width>=2&&rim.opacity>=0.9&&rim.animation.includes('search-rim-turn')&&rim.innerBorder>=1&&rim.pointer==='none',`The search card has a visible animated lighting rim without intercepting input at ${width}px: ${JSON.stringify(rim)}`);
      const builder = await browser.evaluate(`document.querySelector('a[aria-label="Have AI assemble your kit"]')?.getAttribute('href')`);
      assert.equal(builder, "/gear#ai-item-assembly", `The AI kit-builder pill opens its real destination at ${width}px`);
      const builderBox=await browser.evaluate(`(()=>{const r=document.querySelector('a[aria-label="Have AI assemble your kit"]').getBoundingClientRect();return{width:r.width,height:r.height}})()`);
      assert(builderBox.width>=44&&builderBox.height>=44,`The AI builder target is easy to activate at ${width}px: ${JSON.stringify(builderBox)}`);
      const controls=await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]'),link=document.querySelector('a[aria-label="Have AI assemble your kit"]'),label=link.querySelector('span'),a=input.getBoundingClientRect(),b=link.getBoundingClientRect();return{label:label.textContent,visible:getComputedStyle(label).display!=='none',inputWidth:a.width,overlap:Math.min(a.right,b.right)>Math.max(a.left,b.left)&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
      assert(controls.visible&&controls.label==='Have AI assemble your kit'&&controls.inputWidth>=100&&!controls.overlap&&!controls.overflow,`The builder label and search remain visible and separate at ${width}px: ${JSON.stringify(controls)}`);
      const idleScreenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-home-search-idle-${width}.png`, Buffer.from(idleScreenshot.data, "base64"));
      await browser.evaluate(`document.querySelector('a[aria-label="Have AI assemble your kit"]').click()`);
      for(let attempt=0;attempt<80&&!await browser.evaluate(`location.pathname==='/gear'&&location.hash==='#ai-item-assembly'`);attempt++)await wait(40);
      assert.equal(await browser.evaluate(`location.pathname+location.hash`),'/gear#ai-item-assembly',`The AI builder control navigates on activation at ${width}px`);
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
      for(let attempt=0;attempt<80&&!await browser.evaluate(`!!document.querySelector('nav[aria-label="Browse gear categories"] button')`);attempt++)await wait(40);
      await browser.evaluate(`(() => { const category = document.querySelector('nav[aria-label="Browse gear categories"] button'); category.focus(); category.click(); })()`);
      assert.equal(await browser.evaluate(`document.activeElement?.matches('input[type="search"]')`), true, `Keyboard category selection moves focus to the search field at ${width}px`);
      for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!document.querySelector('button[aria-label="Choose rental dates for 2x Sony FX3 Cameras, 24–70mm GM Lenses and Tripods"]')`); attempt++) await wait(40);
      const categoryBrowse = await browser.evaluate(`(()=>({path:location.pathname,input:document.querySelector('input[type="search"]')?.value,items:[...document.querySelectorAll('[aria-label="Gear search results"] > *')].map(node=>node.textContent.replace(/\\s+/g,' ').trim())}))()`);
      assert.equal(categoryBrowse.path, "/", `Choosing a category does not navigate away from the landing page at ${width}px`);
      assert.equal(categoryBrowse.input, "Cameras", `The selected department is shown in the homepage search at ${width}px`);
      assert.equal(await browser.evaluate(`!!document.querySelector('[class*="examplePlaceholder"]')`), false, `Selecting a category immediately drops the prompt's visible state at ${width}px`);
      assert.equal(await browser.evaluate(`document.querySelector('nav[aria-label="Matching gear departments"] button')?.getAttribute('aria-pressed')`), "true", `The active category is exposed to assistive technology at ${width}px`);
      assert(categoryBrowse.items.some(text=>text.includes("2x Sony FX3 Cameras")), `The category expands into a matching inline rail at ${width}px: ${JSON.stringify(categoryBrowse)}`);
      assert(categoryBrowse.items.some(text=>text.includes("RED Komodo Cinema Camera") && text.includes("£100/day")), `The category rail presents the RED listing with normal price copy at ${width}px: ${JSON.stringify(categoryBrowse)}`);
      assert.equal(await browser.evaluate(`!!document.querySelector('[aria-label="Gear search results carousel"] button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]')`), true, `The visible RED result opens the standard date picker at ${width}px`);
      for (let attempt = 0; attempt < 50 && !await browser.evaluate(`document.querySelector('[aria-label="Gear search results carousel"] img[alt="RED Komodo Cinema Camera"]')?.naturalWidth > 0`); attempt++) await wait(40);
      assert(await browser.evaluate(`document.querySelector('[aria-label="Gear search results carousel"] img[alt="RED Komodo Cinema Camera"]')?.naturalWidth > 0`), `The marketing listing keeps its real catalogue photo at ${width}px`);
      assert(!categoryBrowse.items.some(text=>text.includes("Not available to rent")), `The catalogue card does not mark the interest item unavailable before the booking flow at ${width}px`);
      const categoryShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-home-category-search-${width}.png`, Buffer.from(categoryShot.data, "base64"));
      if (width <= 390) {
        await browser.evaluate(`(()=>{const rail=document.querySelector('[aria-label="Gear search results carousel"]');rail.focus();rail.scrollLeft=0;rail.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))})()`);
        for (let attempt = 0; attempt < 20 && !await browser.evaluate(`document.querySelector('[aria-label="Gear search results carousel"]')?.scrollLeft > 0`); attempt++) await wait(50);
        assert(await browser.evaluate(`document.querySelector('[aria-label="Gear search results carousel"]')?.scrollLeft > 0`), `The result carousel responds to arrow keys on mobile at ${width}px`);
      }
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt = 0; attempt < 50 && !await browser.evaluate(`!!document.querySelector('[data-testid="home-category-select"]')`); attempt++) await wait(40);
      const categoryGlyphs=await browser.evaluate(`(()=>[...document.querySelectorAll('[data-testid="home-category-select"]')].map(button=>({category:button.dataset.category,svg:!!button.querySelector('svg'),drawnParts:button.querySelectorAll('svg path,svg circle,svg rect').length})))()`);
      assert.equal(categoryGlyphs.length,categories.length,`Every department card retains its category glyph at ${width}px`);
      assert(categoryGlyphs.every(glyph=>glyph.svg&&glyph.drawnParts>=2),`Department cards render the actual custom category illustrations rather than empty image placeholders at ${width}px: ${JSON.stringify(categoryGlyphs)}`);
      const lowerCard = '[data-testid="home-category-select"][data-category="Cameras"]';
      await browser.evaluate(`document.querySelector(${JSON.stringify(lowerCard)}).focus()`);
      await browser.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:"\r"});
      await browser.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
      for (let attempt = 0; attempt < 80 && !await browser.evaluate(`document.querySelector('input[type="search"]')?.value==="Cameras"&&document.querySelector('[aria-label="Gear search results carousel"]')?.textContent.includes('2x Sony FX3 Cameras')`); attempt++) await wait(40);
      const categoryCardBrowse = await browser.evaluate(`(()=>({path:location.pathname,input:document.querySelector('input[type="search"]')?.value,carousel:!!document.querySelector('[aria-label="Gear search results carousel"]'),listing:document.querySelector('[aria-label="Gear search results carousel"]')?.textContent.includes('2x Sony FX3 Cameras'),cardIsButton:document.querySelector('[data-testid="home-category-select"][data-category="Cameras"]')?.tagName==='BUTTON'}))()`);
      assert.equal(categoryCardBrowse.path, "/", `Choosing a lower department card does not navigate away at ${width}px`);
      assert.equal(categoryCardBrowse.input, "Cameras", `A lower department card selects the same inline search at ${width}px`);
      assert.equal(categoryCardBrowse.carousel, true, `A lower department card reveals the in-place results carousel at ${width}px`);
      assert.equal(categoryCardBrowse.listing, true, `The in-place department carousel contains real matching inventory at ${width}px: ${JSON.stringify(categoryCardBrowse)}`);
      assert.equal(categoryCardBrowse.cardIsButton, true, `A category selector is keyboard-activatable rather than a navigation link at ${width}px`);
      const focusedResults=await browser.evaluate(`(async()=>{
        await Promise.all([document.fonts.load('14px Inter'),document.fonts.load('24px "Space Grotesk"')]);
        const search=document.querySelector('#home-gear-search'),input=search.querySelector('input');
        return {focused:document.activeElement===input,title:document.title,bodyFont:getComputedStyle(input).fontFamily,titleFont:getComputedStyle(search.querySelector('h2')).fontFamily,
          loaded:[...new Set([...document.fonts].filter(font=>font.status==='loaded').map(font=>font.family))]};
      })()`);
      assert(focusedResults.focused&&focusedResults.title==='DB Cinema rental gear search'&&focusedResults.bodyFont.includes('Inter')&&focusedResults.titleFont.includes('Space Grotesk')&&focusedResults.loaded.includes('Inter')&&focusedResults.loaded.includes('Space Grotesk'),JSON.stringify(focusedResults));
      const lowerCategoryShot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      fs.writeFileSync(`/tmp/dbc-home-category-grid-${width}.png`, Buffer.from(lowerCategoryShot.data, "base64"));
      await browser.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
      await browser.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
      assert.equal(await browser.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Clear gear search',`Tab continues to the revealed search controls at ${width}px`);
      const point=await browser.evaluate(`(()=>{
        const card=document.querySelector(${JSON.stringify(lowerCard)});card.scrollIntoView({block:'center',behavior:'instant'});
        card.addEventListener('click',event=>{window.__categoryClickDetail=event.detail},{once:true});
        const box=card.getBoundingClientRect();return {x:(box.left+box.right)/2,y:(box.top+box.bottom)/2};
      })()`);
      await browser.cmd("Input.dispatchMouseEvent",{type:"mousePressed",...point,button:"left",clickCount:1});
      await browser.cmd("Input.dispatchMouseEvent",{type:"mouseReleased",...point,button:"left",clickCount:1});
      assert.deepEqual(await browser.evaluate(`({clickDetail:window.__categoryClickDetail,inputFocused:document.activeElement?.matches('#home-gear-search input'),path:location.pathname})`),{clickDetail:1,inputFocused:false,path:'/'});
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt = 0; attempt < 50 && !await browser.evaluate(`!!document.querySelector('input[type="search"]')`); attempt++) await wait(40);
      if(width===390) await browser.evaluate(`(()=>{const schedule=window.setTimeout.bind(window);window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?150:delay,...args);window.__failHomeSearch='stalled'})()`);
      await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]');const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'RED cameras');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      assert.equal(await browser.evaluate(`!!document.querySelector('[class*="examplePlaceholder"]')`), false, `The animated prompt is removed immediately when the renter types at ${width}px`);
      if(width===390) {
        const retry=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry search')`;
        for(let attempt=0;attempt<80&&!await browser.evaluate(`!!(${retry})`);attempt++)await wait(40);
        assert(await browser.evaluate(`!!(${retry})`),"A transient catalogue failure offers a retry");
        assert.doesNotMatch(await browser.evaluate(`document.body.innerText`),/Private catalogue fixture error/);
        await browser.evaluate(`(${retry}).click()`);
        assert.equal(await browser.evaluate(`document.querySelector('input[type="search"]').value`),"RED cameras");
        assert.equal(await browser.evaluate(`document.activeElement===document.querySelector('input[type="search"]')`),true,"Keyboard focus returns to the preserved search query");
      }
      for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!document.querySelector('button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]')`); attempt++) await wait(40);
      for (let attempt = 0; attempt < 50 && !await browser.evaluate(`(()=>{const image=document.querySelector('button[aria-label="Choose rental dates for RED Komodo Cinema Camera"] img');return image?.complete&&image.naturalWidth>0})()`); attempt++) await wait(40);
      const result = await browser.evaluate(`(()=>{const card=document.querySelector('button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]');const image=card?.querySelector('img');return{text:card?.textContent?.replace(/\\s+/g,' ').trim(),imageSrc:image?.getAttribute('src'),imageAlt:image?.getAttribute('alt'),imageLoaded:!!image?.complete&&image.naturalWidth>0,requests:window.__searchRequests.flatMap(group=>Object.values(group)).map(request=>request.args),bookingDialog:!!document.querySelector('dialog'),bookingButtons:[...document.querySelectorAll('button')].map(button=>button.getAttribute('aria-label')).filter(label=>label?.includes('RED Komodo'))}})()`);
      assert(result.requests.length > 0 && result.requests.every(request => request.search === "red" && request.category === "Cameras"), `The typed query routes only to RED camera results at ${width}px: ${JSON.stringify(result)}`);
      assert.match(result.text, /£100\/day/, `The RED result shows its ordinary catalogue price at ${width}px`);
      assert.doesNotMatch(result.text, /Not available to rent|marketing only/i);
      assert.doesNotMatch(result.text, /marketing|display only|register interest/i);
      assert.match(await browser.evaluate(`document.querySelector('[aria-label="Gear search results"] [role="status"]')?.textContent`), /^1 matching item(?:\s|·|$)/, `A single result uses a singular label at ${width}px`);
      assert.equal(result.imageSrc, redListing.heroImage, `The exact listing photo is used, not an icon or category illustration, at ${width}px`);
      assert.equal(result.imageAlt, "RED Komodo Cinema Camera", `The photo uses a clean public title for alternative text at ${width}px`);
      assert.equal(result.imageLoaded, true, `The listing photograph loads in the rendered result at ${width}px`);
      assert.equal(result.bookingDialog, false, `The rental picker stays closed until activated at ${width}px`);
      assert.deepEqual(result.bookingButtons, ["Choose rental dates for RED Komodo Cinema Camera"], `The ordinary listing action opens date selection at ${width}px`);
      await wait(700);
      const bounds = await browser.evaluate(`(()=>{const card=document.querySelector('button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]'),region=document.querySelector('[aria-label="Gear search results"]');if(!card||!region)return null;const item=card.getBoundingClientRect(),area=region.getBoundingClientRect();return {itemBottom:item.bottom,areaBottom:area.bottom}})()`);
      assert(bounds && bounds.itemBottom <= bounds.areaBottom + 1, `The complete result remains visible once the reveal settles at ${width}px: ${JSON.stringify(bounds)}`);
      await browser.evaluate(`document.querySelector('button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]').scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})`);
      const visibleBounds = await browser.evaluate(`(()=>{const card=document.querySelector('button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]'),rect=card?.getBoundingClientRect();return rect?{top:rect.top,bottom:rect.bottom,viewport:innerHeight}:null})()`);
      assert(visibleBounds && visibleBounds.top >= 0 && visibleBounds.bottom <= visibleBounds.viewport, `The marketing listing and booking action are actually visible in the viewport at ${width}px: ${JSON.stringify(visibleBounds)}`);
      const screenshot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      const screenshotPath = `/tmp/dbc-home-marketing-search-${width}.png`;
      fs.writeFileSync(screenshotPath, Buffer.from(screenshot.data, "base64"));
      screenshots.push(screenshotPath);
      if (width === 320) await browser.evaluate(`(() => {
        window.__quickBookFailure='stalled';
        const nativeTimeout=window.setTimeout.bind(window);
        window.setTimeout=(callback,delay,...args)=>nativeTimeout(callback,delay===15000?50:delay,...args);
      })()`);
      if (width === 390) await browser.evaluate(`window.__quickBookFailure='error'`);
      await browser.evaluate(`document.querySelector('button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]').click()`);
      if (width === 320 || width === 390) {
        const retry = `[...document.querySelectorAll('dialog[open] button')].find(button=>button.textContent==='Retry rental options')`;
        for (let attempt = 0; attempt < 50 && !await browser.evaluate(`!!(${retry})`); attempt++) await wait(40);
        assert(await browser.evaluate(`!!(${retry})`), "An interrupted listing read offers an in-dialog retry");
        assert.equal(await browser.evaluate(`document.body.innerText.includes('Private listing fixture error')`), false);
        await browser.evaluate(`(${retry}).click()`);
      }
      for (let attempt = 0; attempt < 50 && !await browser.evaluate(`!!document.querySelector('dialog[open] [data-testid="fixture-rental-options"]')`); attempt++) await wait(40);
      assert.equal(await browser.evaluate(`document.querySelector('dialog[open] [data-testid="fixture-rental-options"]')?.textContent.includes('RED Komodo Cinema Camera')`), true, `The RED listing opens the standard date picker at ${width}px`);
      assert.equal(await browser.evaluate(`!!document.querySelector('dialog[open] [data-testid="fixture-add-to-kit"]')`), true, `The standard booking path offers Add to kit at ${width}px`);
      await browser.evaluate(`document.querySelector('dialog[open] [data-testid="fixture-add-to-kit"]').click()`);
      assert.equal(await browser.evaluate(`!!document.querySelector('dialog[open]')`), false, `Adding the listing returns from the picker at ${width}px`);
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      for (let attempt = 0; attempt < 50 && !await browser.evaluate(`!!document.querySelector('input[type="search"]')`); attempt++) await wait(40);
      if (width === 390) {
        await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'classicstudiofixture cameras');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        const aliasRendered = `window.__searchRequests.some(group=>Object.values(group).some(request=>request.args.search==='classicstudiofixture'&&request.args.category==='Cameras')) && !!document.querySelector('button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]')`;
        for (let attempt = 0; attempt < 80 && !await browser.evaluate(aliasRendered); attempt++) await wait(40);
        assert(await browser.evaluate(aliasRendered), "The typed alias reaches the backend before its result is inspected");
        const aliasCard = await browser.evaluate(`document.querySelector('button[aria-label="Choose rental dates for RED Komodo Cinema Camera"]')?.textContent`);
        assert.match(aliasCard, /RED Komodo Cinema Camera/);
        assert.doesNotMatch(aliasCard, /classicstudiofixture/);
        await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(fullKitTerm)});input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        const mixedRendered = `window.__searchRequests.some(group=>Object.values(group).some(request=>request.args.search==='2x sony fx3 24-70mm gm tripod'&&!request.args.category)) && document.querySelectorAll('button[aria-label="Choose rental dates for 2x Sony FX3 Cameras, 24–70mm GM Lenses and Tripods"]').length===2`;
        for (let attempt = 0; attempt < 80 && !await browser.evaluate(mixedRendered); attempt++) await wait(40);
        assert(await browser.evaluate(mixedRendered), `Typing the full kit opens both matching package cards even when they are filed in different departments: ${JSON.stringify(await browser.evaluate(`({requests:window.__searchRequests.slice(-3),text:document.querySelector('[aria-label="Gear search results carousel"]')?.innerText,labels:[...document.querySelectorAll('[aria-label="Gear search results carousel"] [aria-label]')].map(node=>node.getAttribute("aria-label"))})`))}`);
      }
      await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]');const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'R');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await wait(400);
      assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Gear search results carousel"]')?.children.length`), 0, `A one-character query never displays results from the previous search at ${width}px`);
      assert.equal(await browser.evaluate(`!!document.querySelector('nav[aria-label="Matching gear departments"]')`), false, `A one-character query does not show stale departments at ${width}px`);
      await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]');const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Cameras');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      for (let attempt = 0; attempt < 80 && !await browser.evaluate(`!!document.querySelector('button[aria-label="Choose rental dates for 2x Sony FX3 Cameras, 24–70mm GM Lenses and Tripods"]')`); attempt++) await wait(40);
      await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]');const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Orion');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Gear search results carousel"]')?.children.length`), 0, `Changing a query immediately hides old listings while the new search loads at ${width}px`);
    }
    // Search outcomes are only recorded after consent and a complete response.
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt=0;attempt<80&&!await browser.evaluate(`!!document.querySelector('input[type="search"]')`);attempt++) await wait(40);
    const setSearch = value => browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await setSearch("RED cameras");
    await wait(1200);
    assert.deepEqual(await browser.evaluate("window.__searchEvents"), [], "No search is recorded without consent");
    await browser.evaluate(`window.__analyticsConsent=true;window.dispatchEvent(new Event("dbc:analytics-consent"))`);
    for(let i=0;i<60&&!await browser.evaluate("window.__searchEvents.length===1");i++)await wait(50);
    assert.deepEqual(await browser.evaluate("window.__searchEvents"), [{type:"search_with_results",path:"RED cameras"}], "The completed homepage search records one result");
    await wait(900);
    assert.equal(await browser.evaluate("window.__searchEvents.length"),1,"Reactive rerenders do not duplicate the search");
    await setSearch("unmatched gear");
    for(let i=0;i<60&&!await browser.evaluate("window.__searchEvents.length===2");i++)await wait(50);
    assert.deepEqual((await browser.evaluate("window.__searchEvents"))[1],{type:"search_without_results",path:"unmatched gear"},"A completed empty result records a miss");
    await browser.evaluate(`window.__failHomeSearch="stalled";const schedule=window.setTimeout.bind(window);window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?150:delay,...args)`);
    await setSearch("RED cameras");
    await wait(1500);
    assert.equal(await browser.evaluate("window.__searchEvents.length"),2,"A stalled search is never recorded as a miss");
    for (const width of [390, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?featured=1` });
      const cardsSelector = '[aria-label="Featured rental gear carousel"] article';
      for (let attempt = 0; attempt < 50 && !await browser.evaluate(`document.querySelector(${JSON.stringify(cardsSelector)} + " img")?.naturalWidth > 0`); attempt++) await wait(40);
      const cards = await browser.evaluate(`Array.from(document.querySelectorAll(${JSON.stringify(cardsSelector)}), card => ({
        href: card.querySelector("a")?.getAttribute("href"),
        alt: card.querySelector("img")?.alt,
        text: card.textContent,
        photo: card.querySelector("img")?.naturalWidth > 0,
        width: card.getBoundingClientRect().width,
      }))`);
      assert.deepEqual(cards.map(card => card.href), featuredProducts.map(product => `/gear/${product.slug}`), `Featured homepage carousel resolves the exact three catalogue links at ${width}px`);
      assert.deepEqual(cards.map(card => card.alt), ["Sony VENICE 6K", "Atlas Orion Anamorphic Set", "RED KOMODO-X 6K"], `Featured image labels identify the actual catalogue cards at ${width}px`);
      assert.match(cards[1].text, /Lenses/i, "The reviewed Orion card shows its real equipment type");
      assert(cards.every(card => card.photo && card.text.includes("£100") && !/marketing|register interest/i.test(card.text)), `Featured catalogue cards show loaded photos and unaltered pricing at ${width}px: ${JSON.stringify(cards)}`);
      assert(cards.every(card => card.width <= (width >= 1024 ? 280 : 220) + 1), `Featured gear cards stay compact at ${width}px: ${JSON.stringify(cards.map(card => card.width))}`);
      const shot = await browser.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(`/tmp/dbc-home-verified-featured-${width}.png`, Buffer.from(shot.data, "base64"));
    }
    await browser.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 50 && !await browser.evaluate(`!!document.querySelector('input[type="search"]')`); attempt++) await wait(40);
    await wait(650);
    const reducedPrompt = await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]'),example=document.querySelector('[class*="examplePlaceholder"]'),cursor=document.querySelector('[class*="exampleCursor"]');return{reduced:matchMedia('(prefers-reduced-motion: reduce)').matches,text:example?.textContent?.trim(),opacity:example&&getComputedStyle(example).opacity,cursorAnimation:cursor&&getComputedStyle(cursor).animationName,transitionDuration:example&&getComputedStyle(example).transitionDuration}})()`);
    assert.equal(reducedPrompt.reduced, true, "The reduced-motion browser preference reaches the search component");
    assert.equal(reducedPrompt.text, "Sony FX3 kits", `Reduced motion keeps the search example static: ${JSON.stringify(reducedPrompt)}`);
    assert.equal(reducedPrompt.cursorAnimation, "none", `Reduced motion disables the cursor blink: ${JSON.stringify(reducedPrompt)}`);
    assert(reducedPrompt.opacity !== "0" && Number.parseFloat(reducedPrompt.transitionDuration) <= 0.001, `Reduced motion leaves the prompt readable without a perceptible fade: ${JSON.stringify(reducedPrompt)}`);
    await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]'),setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'Sony Venice');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await wait(500);
    const reducedTypedPrompt = await browser.evaluate(`(()=>{const input=document.querySelector('input[type="search"]'),example=document.querySelector('[class*="examplePlaceholder"]');return{value:input?.value,rendered:!!example}})()`);
    assert.equal(reducedTypedPrompt.value, "Sony Venice", `The typed query survives prompt cleanup under reduced motion: ${JSON.stringify(reducedTypedPrompt)}`);
    assert.equal(reducedTypedPrompt.rendered, false, `Typing clears the static prompt under reduced motion: ${JSON.stringify(reducedTypedPrompt)}`);
    console.log(`PASS homepage search and catalog discovery at 320px, 390px, 768px, 1280px and 1440px: inline category carousel, accessible category state, real listing image and non-bookable marketing result. Idle screenshots: ${screenshots.join(", ")}; category screenshots: /tmp/dbc-home-category-search-320.png, /tmp/dbc-home-category-search-390.png, /tmp/dbc-home-category-search-768.png, /tmp/dbc-home-category-search-1280.png, /tmp/dbc-home-category-search-1440.png`);
  } finally {
    browser?.close();
    if (chrome.exitCode === null) {
      try { process.kill(-chrome.pid, "SIGTERM"); } catch { chrome.kill("SIGTERM"); }
      await Promise.race([new Promise(resolve => chrome.once("exit", resolve)), wait(2000)]);
    }
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
