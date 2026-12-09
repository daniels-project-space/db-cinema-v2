const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");
const rentalHarness = require("./lib/rentalTestHarness.cjs");
const connectSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", connectSource.slice(0, connectSource.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, "..");
  const { db, put, putFreshSharedStock, load } = rentalHarness;
  const syncState = putFreshSharedStock();
  const inventory = (name, quantityOwned) => put("inventory_units", { name, active: true, quantityOwned });
  const listing = (title, category, itemType, unit, pricing, r2Images, specs = {}) => put("listings", {
    title,
    slug: title.toLowerCase().replaceAll(" ", "-"),
    category,
    itemType,
    active: true,
    stockMappingStatus: "complete",
    components: [{ inventoryUnitId: unit._id, qty: 1 }],
    pricing: { daily: pricing },
    depositAmount: 0,
    r2Images: [r2Images],
    specs,
  });
  const unavailable = listing("Unavailable Sony camera", "Cameras", "camera-body", inventory("unavailable camera", 0), 40, "/fixtures/sony-camera.webp", { mount: "E" });
  const alternative = listing("Cinema camera kit", "Cameras", "camera-body", inventory("FX3 body", 1), 40, "/images/management/documents-kit-spotlight.webp", { mount: "E" });
  const retainedLens = listing("Sony 24-70mm lens", "Lenses", "lens", inventory("24-70 lens", 1), 20, "/fixtures/sony-24-70.webp", { mount: "E" });
  const unavailableId = String(unavailable._id), alternativeId = String(alternative._id), retainedLensId = String(retainedLens._id);
  const start = Date.UTC(2030, 1, 1), end = start + 2 * 86_400_000;
  const items = [
    { key: "unavailable-body", listingId: unavailable._id, start, end, pickupTime: "09:00", returnTime: "18:00", qty: 1, title: unavailable.title },
    { key: "retained-lens", listingId: retainedLens._id, start, end, pickupTime: "09:00", returnTime: "18:00", qty: 1, title: retainedLens.title },
  ];
  const replacements = load("convex/cartReplacements.ts");
  const queryArgs = { items, sourceKey: "unavailable-body", limit: 3 };
  const originalUnit=await db.get(unavailable.components[0].inventoryUnitId), replacementUnit=inventory('FX3 substitute',2);
  await db.patch(originalUnit._id,{rmv2ItemId:'original-camera',replacementCost:1000});
  await db.patch(replacementUnit._id,{rmv2ItemId:'replacement-camera',replacementCost:1000});
  await db.patch(unavailable._id,{componentReplacementEvidence:{version:1,checkoutAvailable:false,reviewedSubstitutions:[{originalMasterItemId:'original-camera',replacementMasterItemId:'replacement-camera',quantityPerKit:1,priceAdjustmentPence:500,replacementSizeScore:2,reviewedAt:1,weights:[{masterItemId:'original-camera',weightGrams:1000},{masterItemId:'replacement-camera',weightGrams:1000}],replacementInventory:{masterItemId:'replacement-camera',active:true,quantityOwned:2,replacementCost:1000}}]}});
  const componentPreview = load("convex/componentReplacementPreview.ts").basketPreview;
  const componentData = await componentPreview.handler({ db }, { items, sourceKey: "unavailable-body" });
  assert.equal(componentData.options.length,1,'browser fixture uses the actual public stock-backed preview result');
  await db.patch(retainedLens._id, { stockMappingStatus: "incomplete" });
  const unknownRetainedScenarios = {};
  for (const [scenario, dayOffset] of [["?overlapping-unknown", 0], ["?disjoint-unknown", 7]]) {
    const scenarioItems = [items[0], { ...items[1], start: start + dayOffset * 86_400_000, end: end + dayOffset * 86_400_000 }];
    const args = { ...queryArgs, items: scenarioItems };
    unknownRetainedScenarios[scenario] = {
      items: scenarioItems,
      sets: await replacements.sets.handler({ db }, args),
      component: await componentPreview.handler({ db }, { items: scenarioItems, sourceKey: args.sourceKey, scope: "single" }),
    };
  }
  const laterItem = { ...items[0], key: "later-body", start: start + 7 * 86_400_000, end: end + 7 * 86_400_000 };
  const mixedWindowItems = [...items, laterItem];
  const mixedWindowSingles = {
    items: mixedWindowItems,
    singles: await replacements.forCart.handler({ db }, { items: mixedWindowItems, limit: 3 }),
  };
  unknownRetainedScenarios["?overlapping-single"] = mixedWindowSingles;
  unknownRetainedScenarios["?disjoint-single"] = mixedWindowSingles;
  await db.patch(syncState._id, { lastSyncedAt: 0 });
  unknownRetainedScenarios["?stale-stock"] = {
    items,
    sets: await replacements.sets.handler({ db }, queryArgs),
    component: await componentPreview.handler({ db }, { items, sourceKey: queryArgs.sourceKey, scope: "single" }),
  };
  putFreshSharedStock();
  await db.patch(retainedLens._id, { stockMappingStatus: "complete" });
  const initialData = await replacements.sets.handler({ db }, queryArgs);
  const initialSingleData = await replacements.forCart.handler({ db }, { items, limit: 3 });
  assert.equal(initialData.status, "ready");
  assert.equal(initialData.options.length, 1, "The real stock query finds a complete replacement for the unavailable line");
  assert.equal(initialData.options[0].items.length, 1);
  assert.equal(initialData.options[0].items[0].heroImage, "/images/management/documents-kit-spotlight.webp", "The replacement uses the listing photo, not a generated item icon");
  const initialTotal = initialData.options[0].items[0].total;
  await db.patch(alternative._id, { pricing: { daily: 60 } });
  const freshData = await replacements.sets.handler({ db }, queryArgs);
  const freshSingleData = await replacements.forCart.handler({ db }, { items, limit: 3 });
  items[0].title += ' | Search tags: FX 3, cinema';
  initialData.options[0].items[0].title += ' | Search tags: FX 3, cinema';
  freshData.options[0].items[0].title += ' | Search tags: FX 3, cinema';
  initialSingleData.results['unavailable-body'][0].title += ' | Search tags: FX 3, cinema';
  freshSingleData.results['unavailable-body'][0].title += ' | Search tags: FX 3, cinema';
  const freshTotal = freshData.options[0].items[0].total;
  assert.notEqual(freshTotal, initialTotal, "The live recheck carries the updated rental quote");

  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{ReplacementSets}from'./src/components/cart/ReplacementSets';import{CartReplacements}from'./src/components/cart/CartReplacements';const mode=location.search;const item=window.__initialItems[mode==='?disjoint-single'?2:0];createRoot(document.getElementById('root')).render(<main>{['?single','?kit-check','?overlapping-single','?disjoint-single'].includes(mode)?<CartReplacements item={item}/>:<ReplacementSets item={item} onReviewComponent={['?duplicate','?review','?overlapping-unknown','?disjoint-unknown'].includes(mode)?()=>{window.__reviewClicked=true}:undefined}/>}</main>);`;
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" },
    bundle: true,
    write: false,
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    define: { "process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT": JSON.stringify(process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT || "false") },
    plugins: [{ name: "replacement-browser-fixture", setup(build) {
      build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|next\/link|@\/components\/SmartImage|@\/lib\/demandTracking|@\/lib\/dates|@\/lib\/pricing|\.\/CartProvider)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({ loader: "js", resolveDir: root, contents:
        args.path === "convex/react" ? `import{useState}from'react';export const useQuery=(ref,args)=>args==='skip'?undefined:location.search==='?set-refresh'&&ref==='cartReplacements.sets'?{status:'refresh_required'}:window.__fixtureQuery(ref,args);export const useMutation=()=>async()=>({ok:true});export const useAction=()=>async()=>({});export const useConvex=()=>({query:async(ref,args)=>window.__freshFixtureQuery(ref,args)});` :
        args.path === "@cvx/_generated/api" ? `const path=a=>new Proxy({}, {get:(_,b)=>a+'.'+String(b)});export const api=new Proxy({}, {get:(_,a)=>path(String(a))});` :
        args.path === "next/link" ? `import React from'react';export default function Link({href,children,...props}){return React.createElement('a',{href,...props},children)}` :
        args.path === "@/components/SmartImage" ? `import React from'react';export function SmartImage({src,fallbackSources,alt,...props}){return React.createElement('img',{src:src||fallbackSources?.[0],alt,...props})}` :
        args.path === "@/lib/demandTracking" ? `export function recordReplacement(){window.__replacementTracked=(window.__replacementTracked||0)+1}` :
        args.path === "@/lib/dates" ? `export const dayMs=value=>new Date(value+'T00:00:00Z').getTime()` :
        args.path === "@/lib/pricing" ? `export const formatGbp=value=>'£'+Number(value).toFixed(2)` :
        `import{useState}from'react';export function useCart(){const[items,setItems]=useState(window.__initialItems);window.__cartSnapshot=items;return{items,async switchSetAsync(expected,keys,replacements){if(JSON.stringify(items)!==expected)throw Error('Your basket changed. Refresh before applying replacements.');const next=[...items.filter(item=>!keys.includes(item.key)),...replacements.map((item,index)=>({...item,key:'replacement-'+index}))];window.__cartSnapshot=next;setItems(next)},async switchItemAsync(key,replacement){const next=items.map(item=>item.key===key?{...replacement,key:'replacement-0'}:item);window.__cartSnapshot=next;setItems(next)}}}`
      }));
    }}],
  });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css.css); }
    if (request.url === "/images/management/documents-kit-spotlight.webp") { response.setHeader("content-type", "image/webp"); return response.end(fs.readFileSync(path.join(root, "public/images/management/documents-kit-spotlight.webp"))); }
    response.setHeader("content-type", "text/html");
    const unknownRetained = unknownRetainedScenarios[new URL(request.url, "http://localhost").search];
    const initialItems = (unknownRetained?.items ?? items).map(item => ({ ...item, start: new Date(item.start).toISOString().slice(0, 10), end: new Date(item.end).toISOString().slice(0, 10), days: 3, perDay: 40, total: 120, deposit: 0 }));
    const mixedWindowData = unknownRetained?.singles ?? null;
    response.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;padding:12px;background:#141616;color:#eee;font:14px Arial"><div id="root"></div><script>window.__initialItems=${JSON.stringify(initialItems)};if(location.search==='?duplicate')window.__initialItems.push({...window.__initialItems[0],key:'duplicate-body'});const multi=${JSON.stringify(initialData)};multi.options[0].items.push({...multi.options[0].items[0]});multi.options[0].total*=2;const partial={...multi,options:[],singles:[multi.options[0].items[0]],coverage:'partial'};const mixedWindowData=${JSON.stringify(mixedWindowData)};window.__fixtureQuery=(ref,args)=>{window.__queryArgs={ref,args};return ref==='componentReplacementPreview.basketPreview'?${JSON.stringify(unknownRetained?.component ?? componentData)}:mixedWindowData??(location.search==='?kit-check'?{status:'ready',results:{},coverageByKey:{[window.__initialItems[0].key]:'review_required'}}:location.search==='?partial'?partial:location.search==='?missing'?null:location.search==='?single'?${JSON.stringify(initialSingleData)}:location.search==='?multi'?multi:${JSON.stringify(unknownRetained?.sets ?? initialData)})};window.__freshFixtureQuery=(ref,args)=>{window.__freshQueryArgs={ref,args};return mixedWindowData??(location.search==='?single'?${JSON.stringify(freshSingleData)}:location.search==='?multi'?multi:${JSON.stringify(freshData)})};</script><script src="/bundle.js"></script>`);
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-cart-replacement-browser-"));
  const chrome = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: "ignore" });
  let browser;
  try {
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(`${profile}/DevToolsActivePort`, "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port, "Temporary Chromium exposes a local inspection port");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    browser = await connect();
    await browser.cmd("Page.enable");
    await browser.cmd("Runtime.enable");
    for (const width of [390, 1280]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: 1, mobile: width < 600 });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?viewport=${width}` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`location.search === "?viewport=${width}" && document.querySelector("section img")?.naturalWidth > 0`); attempt++) await wait(50);
      const before = await browser.evaluate(`(()=>{const panel=document.querySelector('section'),img=panel?.querySelector('img'),button=panel?.querySelector('button.btn-primary');return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,panel:panel?.getBoundingClientRect().toJSON(),image:{src:img?.getAttribute('src'),alt:img?.alt,loaded:img?.complete&&img?.naturalWidth>0},copy:panel?.innerText,button:button?.innerText,disabled:button?.disabled}})()`);
      assert(before.panel && before.scrollWidth <= width && before.panel.right <= width + 1, `Replacement cards fit ${width}px: ${JSON.stringify(before)}`);
      assert.equal(before.image.src, "/images/management/documents-kit-spotlight.webp", "The rendered alternative uses its listing photo");
      assert.equal(before.image.loaded, true, "The listing photo loads as a real image in the browser");
      assert.equal(before.image.alt, 'Cinema camera kit', 'The alternative image has a clear accessible name');
      assert(before.copy.includes('Alternatives for Unavailable Sony camera'), 'The original item has a clear name');
      assert.doesNotMatch(before.copy, /Search tags/, 'Replacement set cards hide internal search tags');
      assert(before.copy.includes(`£${Number(initialTotal).toFixed(2)}`), "The displayed card has the original query price before selection");
      assert(before.copy.includes('before discounts and fees'), "The comparison makes its equipment-only scope clear");
      const preview=await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid=component-replacement-preview]');return {text:card?.innerText,rect:card?.getBoundingClientRect().toJSON(),buttons:card?.querySelectorAll('button,a').length}})()`);
      assert(preview.rect && preview.rect.right<=width && preview.text.includes('cannot be booked online yet') && preview.text.includes('Stock is not reserved'));
      assert(preview.text.includes('+£5.00 equipment price'), 'The component preview explains the equipment price difference');
      assert.equal(preview.buttons,0,'read-only component preview cannot imply acceptance or payment');
      assert.equal(await browser.evaluate("window.__queryArgs.args.scope"), 'single', 'The preview checks the same single row that checkout will review');
      fs.writeFileSync(`/tmp/dbc-component-preview-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      assert.equal(before.button, "Replace this item");
      await browser.evaluate(`document.querySelector('button.btn-primary').click()`);
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(50);
      const stale = await browser.evaluate(`({copy:document.querySelector('[role=alert]')?.innerText,items:window.__cartSnapshot})`);
      assert.match(stale.copy, /price or included equipment changed/i, "A changed price must be reviewed rather than silently applied");
      assert(stale.items.some(item => item.listingId === unavailableId), "A stale offer leaves the original basket untouched");
      await browser.evaluate(`window.__freshFixtureQuery=async(ref,args)=>{window.__freshQueryArgs={ref,args};const value=${JSON.stringify(initialData)};value.options[0].items[0].included=['Different lens'];return value};document.querySelector('button.btn-primary').click()`);
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(50);
      assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(unavailableId)})`), "Changed kit contents also leave the basket untouched");
      await browser.evaluate(`window.__freshFixtureQuery=async(ref,args)=>{window.__freshQueryArgs={ref,args};const value=${JSON.stringify(initialData)};value.originalTotal+=5;return value};document.querySelector('button.btn-primary').click()`);
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("document.querySelector('[role=alert]')?.innerText.includes('original equipment rate')"); attempt++) await wait(50);
      assert.match(await browser.evaluate("document.querySelector('[role=alert]')?.innerText"), /original equipment rate changed/i, "A changed comparison must be reviewed before switching");
      assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(unavailableId)})`), "A stale original rate leaves the basket untouched");
      await browser.evaluate(`window.__freshFixtureQuery=async()=>(${JSON.stringify(unknownRetainedScenarios["?overlapping-unknown"].sets)});document.querySelector('button.btn-primary').click()`);
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert] a[href=\"/contact\"]')"); attempt++) await wait(50);
      assert.match(await browser.evaluate("document.querySelector('[role=alert]')?.innerText"), /needs a team check/i);
      assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(unavailableId)})`), "A mapping block at click time leaves the original basket untouched");
      await browser.evaluate(`window.__freshFixtureQuery=async(ref,args)=>{window.__freshQueryArgs={ref,args};return ${JSON.stringify(initialData)}};document.querySelector('button.btn-primary').click()`);
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.__cartSnapshot?.some(item=>item.key==='replacement-0')"); attempt++) await wait(50);
      const after = await browser.evaluate(`(()=>({items:window.__cartSnapshot.map(({key,listingId,title,start,end,total})=>({key,listingId,title,start,end,total})),freshRef:window.__freshQueryArgs?.ref,tracked:window.__replacementTracked||0,copy:document.body.innerText}))()`);
      assert.equal(after.items.length, 2, "Switching one unavailable line does not discard or duplicate another basket line");
      assert(after.items.some(item => item.key === "retained-lens" && item.listingId === retainedLensId), "The unrelated lens remains in the basket");
      assert(after.items.some(item => item.listingId === alternativeId && item.total === initialTotal), "The selected alternative matches the price the customer reviewed");
      assert(!after.items.some(item => item.listingId === unavailableId), "The unavailable source is replaced, not left alongside the selected item");
      assert.equal(after.freshRef, "cartReplacements.sets", "The UI rechecks choices through the authoritative replacement query on click");
      assert.equal(after.tracked, 1, "The selected replacement records one demand event");
      fs.writeFileSync(`/tmp/dbc-cart-replacement-${width}.png`, Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 860, deviceScaleFactor: 1, mobile: true });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?missing` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=status]')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.querySelector('[role=status]')?.innerText"), /couldn’t find this item/i, "A deleted listing must not appear to load forever");
    assert.equal(await browser.evaluate("document.querySelector('button.btn-primary')"), null, "A missing listing cannot be silently replaced without an offer");
    assert.equal(await browser.evaluate("document.querySelector('[data-testid=component-replacement-preview]')"), null, "A missing listing does not display a stale component offer");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?set-refresh` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=component-replacement-preview]')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.querySelector('[data-testid=component-replacement-preview]')?.innerText"), /cannot be booked online yet/i, "A separately checked component remains visible if the broader alternatives search needs a refresh");
    assert.equal(await browser.evaluate("document.querySelector('[data-testid=component-replacement-preview] button')"), null, "An independently checked preview still cannot initiate an unsupported booking");
    for (const [mode, canReview] of [["overlapping-unknown", false], ["disjoint-unknown", true], ["stale-stock", false]]) {
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?${mode}` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`location.search === "?${mode}" && !!document.querySelector('section')`); attempt++) await wait(50);
      assert.equal(await browser.evaluate("!!document.querySelector('[data-testid=component-replacement-preview] button')"), canReview,
        "The review action remains available only when the unknown retained stock cannot share the window");
      assert.equal(await browser.evaluate(`!!document.querySelector('section a[href="/contact"]')`), mode === "overlapping-unknown");
      if (mode === "overlapping-unknown") assert.match(await browser.evaluate("document.querySelector('section').innerText"), /needs a team check/i);
      if (mode === "stale-stock") assert.match(await browser.evaluate("document.querySelector('section').innerText"), /checking the latest stock/i);
      fs.writeFileSync(`/tmp/dbc-component-replacement-${mode}-390.png`, Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }
    for (const [mode, canSwitch] of [["overlapping-single", false], ["disjoint-single", true]]) {
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?${mode}` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`location.search === "?${mode}" && !!document.querySelector('[data-testid=cart-replacements]')`); attempt++) await wait(50);
      assert.equal(await browser.evaluate("!!document.querySelector('[data-testid=cart-replacements] button.btn-primary')"), canSwitch);
      fs.writeFileSync(`/tmp/dbc-cart-replacement-${mode}-390.png`, Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      if (canSwitch) {
        await browser.evaluate("document.querySelector('[data-testid=cart-replacements] button.btn-primary').click()");
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.__cartSnapshot?.some(item=>item.key==='replacement-0')"); attempt++) await wait(50);
        assert.deepEqual(await browser.evaluate("window.__cartSnapshot.map(item=>item.key)"), ["unavailable-body", "retained-lens", "replacement-0"],
          "The click-time stock query keeps the disjoint switch while preserving the unresolved window");
        assert.equal(await browser.evaluate("window.__freshQueryArgs.ref"), "cartReplacements.forCart");
      } else {
        assert.match(await browser.evaluate("document.querySelector('[data-testid=cart-replacements]').innerText"), /stock for this rental window needs a team check/i);
        assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid=cart-replacements] a[href="/contact"]')`), true);
      }
    }
    for (const mode of ['review', 'duplicate']) {
      await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?${mode}` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=component-replacement-preview]')"); attempt++) await wait(50);
      assert.equal(await browser.evaluate("window.__queryArgs.args.scope"), 'single', 'The displayed estimate and review describe the same single cart line');
      const reviewButton = await browser.evaluate("!!document.querySelector('[data-testid=component-replacement-preview] button')");
      assert.equal(reviewButton, true, 'Both ordinary and duplicate listing baskets can review the single-line replacement');
      const explanation = await browser.evaluate("document.querySelector('[data-testid=component-replacement-preview]').innerText");
      if (process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT === "true") {
        assert.match(explanation, /Review the full quote/, 'Enabled checkout experiment presents the quote accurately');
        assert.doesNotMatch(explanation, /Online payment is not available/, 'Enabled checkout is not described as unavailable');
      } else {
        assert.match(explanation, /Online payment is not available/, 'Disabled checkout experiment is explained before review');
      }
      await browser.evaluate("document.querySelector('[data-testid=component-replacement-preview] button').click()");
      assert.equal(await browser.evaluate('window.__reviewClicked'), true, 'The review action opens for the selected basket line');
    }
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?multi` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('button.btn-primary')"); attempt++) await wait(50);
    assert.equal(await browser.evaluate("document.querySelector('button.btn-primary').innerText"), "Replace with 2-item kit", "the control names its actual replacement action");
    fs.writeFileSync("/tmp/dbc-cart-multi-replacement-390.png", Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await browser.evaluate("document.querySelector('button.btn-primary').click()");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.__cartSnapshot?.length===3"); attempt++) await wait(50);
    const multiItems = await browser.evaluate("window.__cartSnapshot");
    assert.equal(multiItems.length, 3);
    assert(!multiItems.some(item => item.listingId === unavailableId), "the selected set replaces the old request rather than adding beside it");
    assert(multiItems.some(item => item.key === "retained-lens"), "unrelated kit remains in the basket");
    for (const [scenario, copy] of [
      ["partial", "These items are available separately"],
      ["kit-check", "A complete replacement kit needs a team check"],
    ]) {
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?${scenario}` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`document.body?.innerText.includes(${JSON.stringify(copy)})`); attempt++) await wait(40);
      const visible = await browser.evaluate(`({
        text: document.body.innerText,
        source: window.__cartSnapshot[0].key,
        gearLinks: document.querySelectorAll('a[href^="/gear/"]').length,
        fits: document.documentElement.scrollWidth <= innerWidth,
      })`);
      assert(visible.text.includes(copy), "the basket explains the evidence gap");
      assert(!/Switch to this|Replace this item|Replace with/.test(visible.text), "no incomplete kit can be switched in");
      assert.equal(visible.source, "unavailable-body");
      assert.equal(visible.gearLinks, scenario === "partial" ? 1 : 0);
      assert(visible.fits, "the notice fits the basket");
    }

    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?single` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-card] button')"); attempt++) await wait(50);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="replacement-card"] a.block').textContent`), 'Cinema camera kit', 'The displayed alternative omits internal search tags');
    assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="replacement-card"] button').getAttribute('aria-label')`), /Search tags/, 'The switch action also uses the clean accessible title');
    await browser.evaluate("document.querySelector('[data-testid=replacement-card] button').click()");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.querySelector('[role=alert]')?.innerText"), /price or included equipment changed/i, "Single-item switch rejects a newly changed price");
    assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(unavailableId)})`), "A stale single-item offer leaves the basket unchanged");
    await browser.evaluate(`window.__freshFixtureQuery=async()=>{const value=${JSON.stringify(initialSingleData)};value.results['unavailable-body'][0].included=['Different lens'];return value};document.querySelector('[data-testid=replacement-card] button').click()`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(50);
    assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(unavailableId)})`), "A changed single-item bundle is not silently accepted");
    await browser.evaluate(`window.__freshFixtureQuery=async()=>(${JSON.stringify(initialSingleData)});document.querySelector('[data-testid=replacement-card] button').click()`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.__cartSnapshot?.some(item=>item.key==='replacement-0')"); attempt++) await wait(50);
    assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(alternativeId)})`), "An unchanged, available single-item offer can be switched");
    console.log("PASS replacement UI browser: real stock-backed suggestion, actual listing photo, click-time stock/price recheck, and partial swap preserves unaffected basket lines at 390px and 1280px.");
  } finally {
    if (browser) browser.close();
    await new Promise(resolve => server.close(resolve));
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
