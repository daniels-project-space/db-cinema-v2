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
  const alternative = listing("Cinema camera kit", "Cameras", "camera-body", inventory("FX3 body", 1), 45, "/images/management/documents-kit-spotlight.webp", { mount: "E" });
  const retainedLens = listing("Sony 24-70mm lens", "Lenses", "lens", inventory("24-70 lens", 1), 20, "/fixtures/sony-24-70.webp", { mount: "E" });
  const unavailableId = String(unavailable._id), alternativeId = String(alternative._id), retainedLensId = String(retainedLens._id);
  const start = Date.UTC(2030, 1, 1), end = start + 2 * 86_400_000;
  const items = [
    { key: "unavailable-body", listingId: unavailable._id, start, end, pickupTime: "09:00", returnTime: "18:00", qty: 1, title: unavailable.title, heroImage: "/images/management/documents-kit-spotlight.webp" },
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
  const fullBasketItems = [...items, ...Array.from({ length: 98 }, (_, index) => ({
    ...items[1], key: `expired-${index}`, start: start - 3650 * 86_400_000, end: end - 3650 * 86_400_000,
  }))];
  unknownRetainedScenarios["?full-basket"] = {
    items: fullBasketItems,
    sets: await replacements.sets.handler({ db }, { ...queryArgs, items: fullBasketItems }),
  };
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

  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{ReplacementSets}from'./src/components/cart/ReplacementSets';import{CartReplacements}from'./src/components/cart/CartReplacements';const mode=location.search;const item=window.__initialItems[mode==='?disjoint-single'?2:0];createRoot(document.getElementById('root')).render(<main>{['?single','?single-stale','?single-stalled','?single-error','?kit-check','?overlapping-single','?disjoint-single'].includes(mode)?<CartReplacements item={item}/>:<ReplacementSets item={item} onSourceRecovered={()=>{window.__sourceRecoveryCount=(window.__sourceRecoveryCount||0)+1}} onReviewComponent={['?duplicate','?review','?component-price-changed','?overlapping-unknown','?disjoint-unknown'].includes(mode)?()=>{window.__reviewClicked=true}:undefined}/>}</main>);`;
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
        args.path === "convex/react" ? `import{useState}from'react';export const useQuery=(ref,args)=>{if(args==='skip')return undefined;if(!window.__stockRecovered&&(location.search==='?single-stalled'&&ref==='cartReplacements.forCart'||location.search==='?component-stalled'&&ref==='componentReplacementPreview.basketPreview'))return undefined;if(!window.__stockRecovered&&(location.search==='?set-error'&&ref==='cartReplacements.sets'||location.search==='?component-error'&&ref==='componentReplacementPreview.basketPreview'||location.search==='?single-error'&&ref==='cartReplacements.forCart'))throw Error('Internal replacement query failure');if(!window.__stockRecovered&&location.search==='?single-stale'&&ref==='cartReplacements.forCart')return{status:'refresh_required'};if(!window.__stockRecovered&&(['?set-refresh','?source-recovered-refresh'].includes(location.search)&&ref==='cartReplacements.sets'||location.search==='?component-stale'&&ref==='componentReplacementPreview.basketPreview'))return{status:'refresh_required'};return window.__fixtureQuery(ref,args)};export const useQueries=requests=>Object.fromEntries(Object.entries(requests).map(([name,{query,args}])=>{try{return[name,useQuery(query,args)]}catch(error){return[name,error]}}));export const useMutation=()=>async()=>({ok:true});export const useAction=ref=>async args=>{if(ref==='sync.refreshCartStock'){window.__refreshCount=(window.__refreshCount||0)+1;window.__refreshArgs=args;if(window.__holdRefresh)await new Promise(resolve=>window.__releaseRefresh=resolve);window.__stockRecovered=true;}return{}};export const useConvex=()=>({query:async(ref,args)=>window.__freshFixtureQuery(ref,args)});` :
        args.path === "@cvx/_generated/api" ? `const path=a=>new Proxy({}, {get:(_,b)=>a+'.'+String(b)});export const api=new Proxy({}, {get:(_,a)=>path(String(a))});` :
        args.path === "next/link" ? `import React from'react';export default function Link({href,children,...props}){return React.createElement('a',{href,...props},children)}` :
        args.path === "@/components/SmartImage" ? `import React from'react';export function SmartImage({src,fallbackSources,alt,...props}){return React.createElement('img',{src:src||fallbackSources?.[0],alt,...props})}` :
        args.path === "@/lib/demandTracking" ? `export function recordReplacement(){window.__replacementTracked=(window.__replacementTracked||0)+1}` :
        args.path === "@/lib/dates" ? `export const dayMs=value=>new Date(value+'T00:00:00Z').getTime()` :
        args.path === "@/lib/pricing" ? `export const formatGbp=value=>'£'+Number(value).toFixed(2)` :
        `import { useState } from 'react';
        export function useCart() {
          const [items,setItems] = useState(window.__initialItems);
          window.__cartSnapshot = items;
          function apply(next) {
            window.__cartSnapshot = next;
            setItems(next);
          }
          async function checkDispatch(isCurrent) {
            window.__replacementAttempts = (window.__replacementAttempts || 0) + 1;
            if (window.__stallReplacement === 'before') await new Promise(resolve => { window.__settleReplacement = resolve });
            if (!isCurrent()) throw Error('This change is no longer current.');
            window.__replacementDispatches = (window.__replacementDispatches || 0) + 1;
            if (window.__stallReplacement === 'after') await new Promise(resolve => { window.__settleReplacement = resolve });
          }
          return {
            items,
            async switchSetAsync(expected, keys, replacements, isCurrent) {
              if (JSON.stringify(items) !== expected) throw Error('Your basket changed. Refresh before applying replacements.');
              await checkDispatch(isCurrent);
              apply([...items.filter(item => !keys.includes(item.key)), ...replacements.map((item, index) => ({...item, key:'replacement-' + index}))]);
            },
            async addReplacementAsync(expected, sourceKey, replacement, isCurrent) {
              if (JSON.stringify(items) !== expected || !items.some(item => item.key === sourceKey)) throw Error('Your basket changed. Refresh before adding replacements.');
              await checkDispatch(isCurrent);
              apply([...items, {...replacement, key:'replacement-0'}]);
            },
            async switchItemAsync(key, replacement) {
              apply(items.map(item => item.key === key ? {...replacement, key:'replacement-0'} : item));
            },
          };
        }`
      }));
    }}],
  });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css.css); }
    if (request.url === "/images/management/documents-kit-spotlight.webp") { response.setHeader("content-type", "image/webp"); return response.end(fs.readFileSync(path.join(root, "public/images/management/documents-kit-spotlight.webp"))); }
    response.setHeader("Cache-Control", "no-store"); response.setHeader("content-type", "text/html");
    const unknownRetained = unknownRetainedScenarios[new URL(request.url, "http://localhost").search];
    const initialItems = (unknownRetained?.items ?? items).map(item => ({ ...item, start: new Date(item.start).toISOString().slice(0, 10), end: new Date(item.end).toISOString().slice(0, 10), days: 3, perDay: 40, total: 120, deposit: 0 }));
    const mixedWindowData = unknownRetained?.singles ?? null;
    response.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;padding:12px;background:#141616;color:#eee;font:14px Arial"><div id="root"></div><script>window.__initialItems=${JSON.stringify(initialItems)};if(location.search==='?duplicate')window.__initialItems.push({...window.__initialItems[0],key:'duplicate-body'});const multi=${JSON.stringify(initialData)};multi.options[0].items.push({...multi.options[0].items[0]});multi.options[0].total*=2;const partial={...multi,options:[],singles:[multi.options[0].items[0]],coverage:'partial'};const mixedWindowData=${JSON.stringify(mixedWindowData)};window.__fixtureQuery=(ref,args)=>{window.__queryArgs={ref,args};if(ref==='cartReplacements.sets'&&location.search==='?source-recovered-refresh'&&window.__stockRecovered)return {...${JSON.stringify(initialData)},sourceAvailable:true,options:[]};return ref==='componentReplacementPreview.basketPreview'?${JSON.stringify(unknownRetained?.component ?? componentData)}:mixedWindowData??(location.search==='?kit-check'?{status:'ready',results:{},coverageByKey:{[window.__initialItems[0].key]:'review_required'}}:location.search==='?partial'?partial:location.search==='?missing'?null:['?single','?single-stale','?single-stalled','?single-error'].includes(location.search)?${JSON.stringify(initialSingleData)}:location.search==='?multi'?multi:${JSON.stringify(unknownRetained?.sets ?? initialData)})};window.__freshFixtureQuery=(ref,args)=>{window.__freshQueryArgs={ref,args};if(ref==='componentReplacementPreview.basketPreview'){const result=${JSON.stringify(componentData)};if(location.search==='?component-price-changed'){result.options[0].equipmentPricePence+=100;result.options[0].priceAdjustmentPence+=100;}return result}return mixedWindowData??(['?single','?single-stale','?single-stalled','?single-error'].includes(location.search)?${JSON.stringify(freshSingleData)}:location.search==='?multi'?multi:${JSON.stringify(freshData)})};</script><script src="/bundle.js"></script>`);
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-cart-replacement-browser-"));
  const chrome = spawn(process.env.DBC_CHROME_PATH || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--remote-debugging-port=0", `--user-data-dir=${profile}`], { stdio: "ignore" });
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
    for (const width of [320, 390, 768, 1280, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: 1, mobile: width < 600 });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?viewport=${width}` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`(() => {
        const image = document.querySelector('[data-testid=replacement-set-listing-image]');
        if (location.search !== "?viewport=${width}" || !image) return false;
        image.scrollIntoView({block:'nearest'});
        return image.complete && image.naturalWidth > 0;
      })()`); attempt++) await wait(50);
      const before = await browser.evaluate(`(()=>{const panel=document.querySelector('section'),img=panel?.querySelector('[data-testid=replacement-set-listing-image]'),button=panel?.querySelector('[data-testid=replacement-apply]');return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,panel:panel?.getBoundingClientRect().toJSON(),image:{src:img?.getAttribute('src'),alt:img?.alt,loaded:img?.complete&&img?.naturalWidth>0},copy:panel?.innerText,button:button?.innerText,disabled:button?.disabled,actionHeight:button?.getBoundingClientRect().height}})()`);
      assert(before.panel && before.scrollWidth <= width && before.panel.right <= width + 1, `Replacement cards fit ${width}px: ${JSON.stringify(before)}`);
      assert.equal(before.image.src, "/images/management/documents-kit-spotlight.webp", "The rendered alternative uses its listing photo");
      assert.equal(before.image.loaded, true, `The listing photo loads as a real image in the browser: ${JSON.stringify(before.image)}`);
      assert.equal(before.image.alt, 'Cinema camera kit', 'The alternative image has a clear accessible name');
      assert(before.copy.includes('Alternatives for Unavailable Sony camera'), 'The original item has a clear name');
      assert.doesNotMatch(before.copy, /Search tags/, 'Replacement set cards hide internal search tags');
      assert(before.copy.includes(`£${Number(initialTotal).toFixed(2)}`), "The displayed card has the original query price before selection");
      assert.match(before.copy,/before member discounts and delivery/i, "The comparison makes its equipment-only scope clear");
      assert.match(before.copy,/1[–\s]+3 Feb 2030|1 Feb 2030[–\s]+3 Feb 2030/, "The replacement keeps its rental dates in a readable UK format");
      assert.doesNotMatch(before.copy,/2030-02-01|Same dates|same rental period/, "Raw dates and redundant period badges stay out of the card");
      assert(before.actionHeight >= 44, `Replace has an accessible touch target at ${width}px`);
      const preview=await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid=component-replacement-preview]');return {text:card?.innerText,rect:card?.getBoundingClientRect().toJSON(),buttons:card?.querySelectorAll('button').length,teamLink:card?.querySelector('a')?.getAttribute('href'),comparison:[...card.querySelectorAll('dd')].map(node=>node.textContent),delta:card?.querySelector('[data-testid="component-replacement-price-change"]')?.textContent}})()`);
      assert(preview.rect && preview.rect.right<=width && preview.text.includes('Not bookable online yet') && preview.text.includes('Stock not reserved'));
      assert.equal(preview.delta,'+£5.00', 'The component preview prominently shows the exact equipment price difference');
      assert.deepEqual(preview.comparison,['unavailable camera','FX3 substitute'],'The removed and replacement parts are both visible');
      assert.equal(preview.teamLink,'/contact','Unavailable online booking gives renters a direct support path');
      const componentPhoto = await browser.evaluate(`(()=>{const image=document.querySelector('[data-testid=component-replacement-source-image]');return image&&{src:image.getAttribute('src'),alt:image.alt,loaded:image.complete&&image.naturalWidth>0,rect:image.getBoundingClientRect().toJSON()}})()`);
      assert.equal(componentPhoto.src, "/images/management/documents-kit-spotlight.webp", "A component swap retains the actual source listing photo as visual context");
      assert.equal(componentPhoto.loaded, true, `The source listing photo loads at ${width}px`);
      assert.equal(componentPhoto.alt, "Listing photo for Unavailable Sony camera", "The source photo is labeled as the existing listing, not the replacement component");
      assert(componentPhoto.rect.width > 0 && componentPhoto.rect.height > 0 && componentPhoto.rect.right <= width, `The listing photo stays inside the component tile at ${width}px`);
      assert.equal(preview.buttons,0,'read-only component preview cannot imply acceptance or payment');
      assert.equal(await browser.evaluate("window.__queryArgs.args.scope"), 'single', 'The preview checks the same single row that checkout will review');
      fs.writeFileSync(`/tmp/dbc-component-preview-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      assert.equal(before.button, "Replace this item");
      if (width === 320) {
        await browser.evaluate(`window.__replacementAttempts=0;window.__freshFixtureQuery=()=>{window.__replacementAttempts++;return new Promise((_resolve,reject)=>{window.__failReplacement=()=>reject(Error('Internal stock provider error'));});};const button=document.querySelector('[data-testid=replacement-apply]');button.click();button.click();`);
        assert.equal(await browser.evaluate("window.__replacementAttempts"), 1, "One pair of rapid clicks starts one stock check");
        await browser.evaluate("window.__failReplacement()");
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(50);
        assert.match(await browser.evaluate("document.querySelector('[role=alert]')?.innerText"), /Couldn’t check that replacement/);
        assert.equal(await browser.evaluate("document.querySelector('[data-testid=replacement-apply]').disabled"), false, "A stock provider error leaves the action available for retry");
        await browser.evaluate(`window.__freshFixtureQuery=async()=>({status:'refresh_required'});document.querySelector('[data-testid=replacement-apply]').click()`);
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-stock-refresh]')"); attempt++) await wait(50);
        assert(await browser.evaluate("!!document.querySelector('[data-testid=replacement-stock-refresh]') && !document.querySelector('[data-testid=replacement-apply]')"), "A click-time stale receipt hides the outdated replacement and presents a stock refresh");
        assert.deepEqual(await browser.evaluate("window.__cartSnapshot"), await browser.evaluate("window.__initialItems"), "Stale click-time stock leaves the original basket untouched");
        await browser.evaluate("document.querySelector('[data-testid=replacement-stock-refresh]').click()");
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-apply]')"); attempt++) await wait(50);
        assert(await browser.evaluate("!!window.__refreshArgs && !!document.querySelector('[data-testid=replacement-apply]')"), "Refreshing shared stock restores the replacement on the same screen");
        await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?viewport=${width}` });
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-apply]')"); attempt++) await wait(50);
        await browser.evaluate(`window.__freshFixtureQuery=async()=>({... ${JSON.stringify(initialData)},sourceAvailable:true,options:[]});document.querySelector('[data-testid=replacement-apply]').click()`);
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("document.querySelector('[role=status]')?.innerText.includes('available again')"); attempt++) await wait(50);
        assert.match(await browser.evaluate("document.querySelector('[role=status]')?.innerText"), /original item is available again/);
        assert.equal(await browser.evaluate("!!document.querySelector('[data-testid=replacement-apply]')"), false);
        assert.equal(await browser.evaluate("window.__sourceRecoveryCount"), 1, "The original item recovery requests one fresh basket stock check");
        assert.deepEqual(await browser.evaluate("window.__cartSnapshot"), await browser.evaluate("window.__initialItems"), "Recovered stock preserves the original basket");
        await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?viewport=${width}` });
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-apply]')"); attempt++) await wait(50);
        await browser.evaluate(`window.__fixtureOriginalQuery=window.__freshFixtureQuery;window.__freshFixtureQuery=async()=>({... ${JSON.stringify(initialData)},keys:["retained-lens"]});document.querySelector('[data-testid=replacement-apply]').click()`);
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("document.querySelector('[role=alert]')?.innerText.includes('items this replacement')"); attempt++) await wait(50);
        assert.match(await browser.evaluate("document.querySelector('[role=alert]')?.innerText"), /items this replacement would change couldn’t be confirmed/i);
        assert.deepEqual(await browser.evaluate("window.__cartSnapshot"), await browser.evaluate("window.__initialItems"), "An unchanged alternative cannot replace a different basket line");
        assert.equal(await browser.evaluate("window.__replacementTracked || 0"), 0, "A rejected replacement does not count as a switch");
        await browser.evaluate("window.__freshFixtureQuery=window.__fixtureOriginalQuery");
      }
      await browser.evaluate(`document.querySelector('[data-testid=replacement-apply]').click()`);
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(50);
      const stale = await browser.evaluate(`({copy:document.querySelector('[role=alert]')?.innerText,items:window.__cartSnapshot})`);
      assert.match(stale.copy, /price or included equipment changed/i, "A changed price must be reviewed rather than silently applied");
      assert(stale.items.some(item => item.listingId === unavailableId), "A stale offer leaves the original basket untouched");
      assert.match(await browser.evaluate("document.body.innerText"),new RegExp("Equipment total £"+freshTotal.toFixed(2).replace(".","[.]")),"The customer sees the rechecked set price without reloading");
      await browser.evaluate(`window.__freshFixtureQuery=async(ref,args)=>{window.__freshQueryArgs={ref,args};const value=${JSON.stringify(initialData)};value.options[0].items[0].included=['Different lens'];return value};document.querySelector('[data-testid=replacement-apply]').click()`);
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(50);
      assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(unavailableId)})`), "Changed kit contents also leave the basket untouched");
      await browser.evaluate(`window.__freshFixtureQuery=async(ref,args)=>{window.__freshQueryArgs={ref,args};const value=${JSON.stringify(initialData)};value.originalTotal+=5;return value};document.querySelector('[data-testid=replacement-apply]').click()`);
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("document.querySelector('[role=alert]')?.innerText.includes('original equipment rate')"); attempt++) await wait(50);
      assert.match(await browser.evaluate("document.querySelector('[role=alert]')?.innerText"), /original equipment rate changed/i, "A changed comparison must be reviewed before switching");
      assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(unavailableId)})`), "A stale original rate leaves the basket untouched");
      await browser.evaluate(`window.__freshFixtureQuery=async()=>(${JSON.stringify(unknownRetainedScenarios["?overlapping-unknown"].sets)});document.querySelector('[data-testid=replacement-apply]').click()`);
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=status] a[href=\"/contact\"]')"); attempt++) await wait(50);
      assert.match(await browser.evaluate("document.querySelector('[role=status]')?.innerText"), /needs a team check/i);
      assert(await browser.evaluate("!document.querySelector('[data-testid=replacement-apply]') && !document.querySelector('[data-testid=component-replacement-preview]')"),
        "A retained-stock conflict retires the stale replacement and component actions");
      assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(unavailableId)})`), "A mapping block at click time leaves the original basket untouched");
      if (width === 320) fs.writeFileSync("/tmp/dbc-replacement-retained-recheck-320.png", Buffer.from((await browser.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?viewport=${width}&stock-rechecked=1` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("location.search.includes('stock-rechecked') && !!document.querySelector('[data-testid=replacement-apply]')"); attempt++) await wait(50);
      await browser.evaluate(`window.__freshFixtureQuery=async(ref,args)=>{window.__freshQueryArgs={ref,args};return ${JSON.stringify(initialData)}};document.querySelector('[data-testid=replacement-apply]').click()`);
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
    assert.equal(await browser.evaluate("document.querySelector('[data-testid=replacement-apply]')"), null, "A missing listing cannot be silently replaced without an offer");
    assert.equal(await browser.evaluate("document.querySelector('[data-testid=component-replacement-preview]')"), null, "A missing listing does not display a stale component offer");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?set-refresh` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=component-replacement-preview]')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.querySelector('[data-testid=component-replacement-preview]')?.innerText"), /not bookable online yet/i, "A separately checked component remains visible if the broader alternatives search needs a refresh");
    assert.equal(await browser.evaluate("document.querySelector('[data-testid=component-replacement-preview] button')"), null, "An independently checked preview still cannot initiate an unsupported booking");
    for (const [mode, recovered] of [["set-refresh", "Suggested alternative"], ["component-stale", "Possible kit change"]]) {
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?${mode}` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-stock-refresh]')"); attempt++) await wait(50);
      assert(await browser.evaluate("!!document.querySelector('[data-testid=replacement-stock-refresh]')"), "Shared-stock retry appears for either stale replacement source");
      await browser.evaluate("document.querySelector('[data-testid=replacement-stock-refresh]').click()");
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`document.body.innerText.includes(${JSON.stringify(recovered)})`); attempt++) await wait(50);
      assert(await browser.evaluate(`document.body.innerText.includes(${JSON.stringify(recovered)})`), "Refresh recovers the stale replacement source");
      assert.deepEqual(await browser.evaluate("window.__refreshArgs?.items.map(item=>item.listingId)"), await browser.evaluate("window.__initialItems.map(item=>item.listingId)"));
    }
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?source-recovered-refresh` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-stock-refresh]')"); attempt++) await wait(50);
    await browser.evaluate(`(() => {
      window.__holdRefresh=true;
      const button=document.querySelector('[data-testid=replacement-stock-refresh]');
      button.click();
      button.click();
    })()`);
    assert.equal(await browser.evaluate("window.__refreshCount"),1,'Rapid activation starts only one stock refresh');
    await browser.evaluate("window.__releaseRefresh()");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.__sourceRecoveryCount===1"); attempt++) await wait(50);
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?source-recovered-refresh` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("document.readyState==='complete' && !!document.querySelector('[data-testid=replacement-stock-refresh]')"); attempt++) await wait(50);
    await browser.evaluate("document.querySelector('[data-testid=replacement-stock-refresh]').focus()");
    await browser.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:" ",code:"Space",windowsVirtualKeyCode:32,nativeVirtualKeyCode:32});
    await browser.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:" ",code:"Space",windowsVirtualKeyCode:32,nativeVirtualKeyCode:32});
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("document.body.innerText.includes('Your original item is available again')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.body.innerText"), /Your original item is available again/);
    assert.equal(await browser.evaluate("window.__sourceRecoveryCount || 0"),1,'A live stock refresh also rechecks the parent basket when the original item recovers');
    assert.match(await browser.evaluate("document.activeElement?.textContent"),/Your original item is available again/);
    assert.deepEqual(await browser.evaluate("window.__cartSnapshot"), await browser.evaluate("window.__initialItems"));
    for (const kind of ["set", "alongside"]) for (const stall of ["before", "after"]) {
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?multi` });
      const applyButton = kind === "set" ? "document.querySelector('[data-testid=replacement-apply]')"
        : "[...document.querySelectorAll('button')].find(button => button.textContent === 'Add alongside')";
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`location.search === '?multi' && !!(${applyButton})`); attempt++) await wait(50);
      assert(await browser.evaluate(`!!(${applyButton})`), `The ${kind} control is present`);
      await browser.evaluate(`(() => {
        const timer = window.setTimeout.bind(window);
        window.setTimeout = (fn, ms, ...args) => timer(fn, ms === 45000 ? 250 : ms, ...args);
        window.__stallReplacement = ${JSON.stringify(stall)};
        (${applyButton}).click();
      })()`);
      const checking = "document.body.innerText.includes('Still checking whether your basket changed')";
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(checking); attempt++) await wait(30);
      assert(await browser.evaluate(checking), `A stalled ${kind} commit explains the uncertainty`);
      assert(await browser.evaluate(`(${applyButton}).disabled`));
      assert(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), "The pending basket status fits the mobile layout");
      if (kind === "set" && stall === "after") {
        fs.writeFileSync("/tmp/dbc-replacement-pending-390.png", Buffer.from((await browser.cmd("Page.captureScreenshot", {format: "png"})).data, "base64"));
      }
      await browser.evaluate(`(${applyButton}).click()`);
      assert.equal(await browser.evaluate("window.__replacementAttempts"), 1);
      assert.deepEqual(await browser.evaluate("window.__cartSnapshot"), await browser.evaluate("window.__initialItems"));
      await browser.evaluate("window.__settleReplacement()");
      if (stall === "before") {
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(30);
        assert.match(await browser.evaluate("document.querySelector('[role=alert]')?.innerText"), /couldn’t confirm the basket change/i);
        assert.equal(await browser.evaluate("window.__replacementDispatches || 0"), 0);
        assert.deepEqual(await browser.evaluate("window.__cartSnapshot"), await browser.evaluate("window.__initialItems"));
        assert(await browser.evaluate(`!(${applyButton}).disabled`));
      } else {
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.__replacementTracked === 1"); attempt++) await wait(30);
        assert.equal(await browser.evaluate("window.__replacementDispatches"), 1);
        assert.equal(await browser.evaluate("window.__replacementTracked"), 1);
        assert.equal(await browser.evaluate("window.__cartSnapshot.filter(item => item.key.startsWith('replacement-')).length"), kind === "set" ? 2 : 1);
      }
      assert.equal(await browser.evaluate(checking), false);
    }
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?full-basket` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate(`[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Replace this item')`); attempt++) await wait(50);
    assert(await browser.evaluate(`[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Replace this item')`),'A replacement remains available at the basket limit');
    assert.equal(await browser.evaluate(`[...document.querySelectorAll('button')].some(button => button.textContent.trim() === 'Add alongside')`),false,'The full basket has no impossible add-alongside action');
    for (const [mode, canReview] of [["overlapping-unknown", false], ["disjoint-unknown", true], ["stale-stock", false]]) {
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?${mode}` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate(`location.search === "?${mode}" && !!document.querySelector('section')`); attempt++) await wait(50);
      assert.equal(await browser.evaluate("!!document.querySelector('[data-testid=component-replacement-preview] button')"), canReview,
        "The review action remains available only when the unknown retained stock cannot share the window");
      assert.equal(await browser.evaluate(`!!document.querySelector('section > div > [role=status] a[href="/contact"]')`), mode === "overlapping-unknown","Only the blocked retained-stock status asks for a team check");
      if (mode === "overlapping-unknown") assert.match(await browser.evaluate("document.querySelector('section').innerText"), /needs a team check/i);
      if (mode === "stale-stock") assert.match(await browser.evaluate("document.querySelector('section').innerText"), /stock needs a fresh check/i);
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
        assert.match(explanation, /Not bookable online yet/, 'Disabled checkout experiment is explained before review');
      }
      if (mode === "review") {
        await browser.evaluate(`window.__readyComponentQuery=window.__freshFixtureQuery;window.__freshFixtureQuery=async()=>({status:'refresh_required',options:[]});document.querySelector('[data-testid=component-replacement-preview] button').click()`);
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-stock-refresh]')"); attempt++) await wait(50);
        assert(await browser.evaluate("!!document.querySelector('[data-testid=replacement-stock-refresh]') && !document.querySelector('[data-testid=component-replacement-preview] button') && !window.__reviewClicked"), "Stale component stock exposes refresh without opening a stale quote");
        await browser.evaluate("window.__freshFixtureQuery=window.__readyComponentQuery;document.querySelector('[data-testid=replacement-stock-refresh]').click()");
        for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=component-replacement-preview] button')"); attempt++) await wait(50);
      }
      await browser.evaluate("document.querySelector('[data-testid=component-replacement-preview] button').click()");
      for (let attempt = 0; attempt < 100 && !await browser.evaluate('window.__reviewClicked === true'); attempt++) await wait(50);
      assert.equal(await browser.evaluate('window.__reviewClicked'), true, 'The review action opens for the selected basket line');
    }
    await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.search.includes('stalled')){const timer=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>timer(fn,ms===20000?250:ms,...args);}`});
    for (const [mode, label, expected] of [['single-stalled', 'Retry availability', 'Closest available match'], ['component-stalled', 'Retry kit changes', 'Possible kit change']]) {
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${mode}`});
      const retry=`[...document.querySelectorAll('button')].find(button=>button.innerText===${JSON.stringify(label)})`;
      for(let attempt=0;attempt<100&&!await browser.evaluate(`!!(${retry})`);attempt++)await wait(50);
      assert(await browser.evaluate(`!!(${retry})`), `Silent ${mode} read shows a recovery action`);
      await browser.evaluate(`window.__stockRecovered=true;(${retry}).click()`);
      for(let attempt=0;attempt<100&&!await browser.evaluate(`document.body.innerText.includes(${JSON.stringify(expected)})`);attempt++)await wait(50);
      assert(await browser.evaluate(`document.body.innerText.includes(${JSON.stringify(expected)})`), 'Retry loads the verified replacement');
    }
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?single-error` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=cart-replacement-retry]')"); attempt++) await wait(50);
    const unavailableText = await browser.evaluate("document.body.innerText");
    assert.match(unavailableText, /Available alternatives for your dates/, "A single-item lookup failure keeps the rental context visible");
    assert.match(unavailableText, /dates stay selected/);
    assert.doesNotMatch(unavailableText, /Internal replacement query failure/);
    await browser.evaluate("window.__stockRecovered=true;document.querySelector('[data-testid=cart-replacement-retry]').click()");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-card]')"); attempt++) await wait(50);
    assert(await browser.evaluate("!!document.querySelector('[data-testid=replacement-card]')"), "Retry restores the stock-checked single-item alternative");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?single-stale` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=cart-replacement-retry]')"); attempt++) await wait(50);
    await browser.evaluate("document.querySelector('[data-testid=cart-replacement-retry]').click()");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-card]')"); attempt++) await wait(50);
    assert.deepEqual(await browser.evaluate("window.__refreshArgs?.items.map(item=>item.listingId)"), await browser.evaluate("window.__initialItems.map(item=>item.listingId)"),
      "Retry refreshes shared stock for the whole basket");
    assert(await browser.evaluate("!!document.querySelector('[data-testid=replacement-card]')"), "A stock refresh recovers stale alternatives");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?set-error` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-set-retry]')"); attempt++) await wait(50);
    assert(await browser.evaluate("!!document.querySelector('[data-testid=component-replacement-preview]')&&!!document.querySelector('[data-testid=replacement-set-retry]')"),
      "A whole-set lookup failure keeps the separately verified component option and its retry visible");
    assert.doesNotMatch(await browser.evaluate("document.body.innerText"),/Internal replacement query failure/);
    await browser.evaluate("window.__stockRecovered=true;document.querySelector('[data-testid=replacement-set-retry]').click()");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("document.body.innerText.includes('Suggested alternative')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.body.innerText"),/Suggested alternative/,"Retry restores full-set results without discarding the component offer");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?component-error` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("document.body?.innerText.includes('Retry kit changes')"); attempt++) await wait(50);
    assert(await browser.evaluate("document.body.innerText.includes('Suggested alternative')&&document.body?.innerText.includes('Retry kit changes')"),"A component lookup failure leaves full-set alternatives usable");
    await browser.evaluate("window.__stockRecovered=true;[...document.querySelectorAll('button')].find(button=>button.innerText==='Retry kit changes').click()");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=component-replacement-preview]')"); attempt++) await wait(50);
    assert(await browser.evaluate("!!document.querySelector('[data-testid=component-replacement-preview]')"),"Retry restores the individually checked component");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?component-price-changed` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=component-replacement-preview] button')"); attempt++) await wait(50);
    await browser.evaluate("document.querySelector('[data-testid=component-replacement-preview] button').click()");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]') || window.__reviewClicked===true"); attempt++) await wait(50);
    assert.equal(await browser.evaluate("Boolean(window.__reviewClicked)"),false,"A different live component price cannot open review from the old displayed terms");
    assert.match(await browser.evaluate("document.body.innerText"),/kit change price has changed/i);
    assert.equal(await browser.evaluate("document.querySelector('[data-testid=component-replacement-price-change]').textContent"),"+£6.00");
    await browser.evaluate("document.querySelector('[data-testid=component-replacement-preview] button').click()");
    for (let attempt=0;attempt<80&&!await browser.evaluate("window.__reviewClicked===true");attempt++)await wait(30);
    assert.equal(await browser.evaluate("window.__reviewClicked"),true,"The second deliberate review opens the freshly displayed price without reloading");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?multi` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-apply]')"); attempt++) await wait(50);
    assert.equal(await browser.evaluate("document.querySelector('[data-testid=replacement-apply]').innerText"), "Replace with 2-item kit", "the control names its actual replacement action");
    fs.writeFileSync("/tmp/dbc-cart-multi-replacement-390.png", Buffer.from((await browser.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await browser.evaluate("document.querySelector('[data-testid=replacement-apply]').click()");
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
        gearHref: document.querySelector('a[href^="/gear/"]')?.getAttribute("href"),
        fits: document.documentElement.scrollWidth <= innerWidth,
      })`);
      assert(visible.text.includes(copy), "the basket explains the evidence gap");
      assert(!/Switch to this|Replace this item|Replace with/.test(visible.text), "no incomplete kit can be switched in");
      assert.equal(visible.source, "unavailable-body");
      assert.equal(visible.gearLinks, scenario === "partial" ? 1 : 0);
      if (scenario === "partial") {
        const target = new URL(visible.gearHref, "https://example.test");
        assert.deepEqual(Object.fromEntries(target.searchParams), {start:"2030-02-01",end:"2030-02-03"}, "A separately available item opens with the checked rental dates and without pickup or return times");
        assert.equal(target.hash,"#rental-booking-panel","The link jumps directly to the new listing's booking controls");
      }
      assert(visible.fits, "the notice fits the basket");
    }

    for (const width of [320, 1280]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: 1, mobile: width < 600 });
      await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?single` });
      for (let attempt = 0; attempt < 100 && !await browser.evaluate("location.search === '?single' && (()=>{const image=document.querySelector('[data-testid=replacement-card] img');return !!image&&image.complete&&image.naturalWidth>0})()"); attempt++) await wait(50);
      const single = await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid=replacement-card]'), image=card?.querySelector('img');return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,rect:card?.getBoundingClientRect().toJSON(),price:card?.querySelector('[data-testid=replacement-price-delta]')?.innerText,total:card?.innerText,image:{src:image?.getAttribute('src'),loaded:image?.complete&&image?.naturalWidth>0}}})()`);
      assert(single.rect && single.scrollWidth <= width && single.rect.right <= width + 1, `Single-item replacement fits ${width}px: ${JSON.stringify(single)}`);
      assert.equal(single.price, '£14.00 more than current · before member savings', `The renter sees the difference against the current item before member savings: ${JSON.stringify(single)}`);
      assert(single.total.includes('£122.00 for 3 days'), 'The alternative period total uses the established whole-pound checkout rounding');
      assert.equal(single.image.src, '/images/management/documents-kit-spotlight.webp');
      assert.equal(single.image.loaded, true, 'The single-item offer keeps using the actual listing image');
      fs.writeFileSync(`/tmp/dbc-cart-single-replacement-${width}.png`, Buffer.from((await browser.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 860, deviceScaleFactor: 1, mobile: true });
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?single` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-card] button')"); attempt++) await wait(50);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="replacement-card"] a.block').textContent`), 'Cinema camera kit', 'The displayed alternative omits internal search tags');
    assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="replacement-card"] button').getAttribute('aria-label')`), /Search tags/, 'The switch action also uses the clean accessible title');
    await browser.evaluate("document.querySelector('[data-testid=replacement-card] button').click()");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.querySelector('[role=alert]')?.innerText"), /price or included equipment changed/i, "Single-item switch rejects a newly changed price");
    assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(unavailableId)})`), "A stale single-item offer leaves the basket unchanged");
    const revisedSingleTotal = freshSingleData.results["unavailable-body"][0].total.toFixed(2);
    assert.match(await browser.evaluate("document.querySelector('[data-testid=replacement-card]').innerText"), new RegExp(`£${revisedSingleTotal.replace(".", "[.]")} for 3 days`));
    await browser.evaluate(`window.__freshFixtureQuery=async()=>{const value=${JSON.stringify(initialSingleData)};value.results['unavailable-body'][0].included=['Different lens'];return value};document.querySelector('[data-testid=replacement-card] button').click()`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(50);
    assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(unavailableId)})`), "A changed single-item bundle is not silently accepted");
    await browser.evaluate(`window.__freshFixtureQuery=async()=>{const value=${JSON.stringify(initialSingleData)};value.results['unavailable-body'][0].priceDeltaPence+=100;return value};document.querySelector('[data-testid=replacement-card] button').click()`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[role=alert]')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.querySelector('[role=alert]')?.innerText"), /price or included equipment changed/i, "A changed price-difference disclosure must be reviewed before switching");
    assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(unavailableId)})`), "A stale disclosed price difference leaves the basket unchanged");
    await browser.evaluate(`window.__freshFixtureQuery=async()=>(${JSON.stringify(initialSingleData)});document.querySelector('[data-testid=replacement-card] button').click()`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("document.querySelector('[role=alert]')?.innerText.includes('updated alternative')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.querySelector('[data-testid=replacement-price-delta]').innerText"), /£14[.]00 more/);
    await browser.evaluate("document.querySelector('[data-testid=replacement-card] button').click()");
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("window.__cartSnapshot?.some(item=>item.key==='replacement-0')"); attempt++) await wait(50);
    assert(await browser.evaluate(`window.__cartSnapshot.some(item=>item.listingId===${JSON.stringify(alternativeId)})`), "An unchanged, available single-item offer can be switched");
    await browser.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?single` });
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("!!document.querySelector('[data-testid=replacement-card] button')"); attempt++) await wait(50);
    await browser.evaluate(`window.__freshFixtureQuery=async()=>({status:"ready",results:{},lineStatusByKey:{"unavailable-body":"available"}});document.querySelector('[data-testid=replacement-card] button').click()`);
    for (let attempt = 0; attempt < 100 && !await browser.evaluate("document.querySelector('[role=status]')?.innerText.includes('available again')"); attempt++) await wait(50);
    assert.match(await browser.evaluate("document.querySelector('[role=status]')?.innerText"), /original item is available again/i);
    assert.equal(await browser.evaluate("!!document.querySelector('[data-testid=replacement-card]')"), false);
    assert.deepEqual(await browser.evaluate("window.__cartSnapshot"), await browser.evaluate("window.__initialItems"));
    console.log("PASS replacement UI browser: glass product cards, catalogue photos, explicit rate difference, click-time stock/price recheck, and partial swaps work without overflow at 320, 390, 768, 1280, and 1440px.");
  } finally {
    if (browser) browser.close();
    await new Promise(resolve => server.close(resolve));
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; }
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
