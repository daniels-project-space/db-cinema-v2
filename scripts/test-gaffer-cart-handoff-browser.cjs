const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const harness = require('./lib/rentalTestHarness.cjs');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let unavailable = false;
harness.setMock('./lib/rentalInventory', { assertRentalInventory: async (_ctx, lines) => { assert.equal(lines.length, 3); if (unavailable) throw Object.assign(Error('unavailable'), { code: 'RENTAL_INVENTORY_UNAVAILABLE' }); } });
harness.setMock('./lib/shared_stock_sync', { hasFreshSharedStock: async () => true });
harness.setMock('./lib/pricing', { quote: () => ({ total: 100 }) });
harness.setMock('../shared/rentalDuration', { rentalPricingDays: () => 2 });
harness.setMock('./lib/catalogImages', { listingImages: () => [] });
const data = harness.load('convex/checkoutCartData.ts');
const displayTitle = 'Fixture FX3 + 24–70mm lens';
const searchAlias = 'cameraalias448';
const listing = harness.put('listings', { title: `${displayTitle} | Search tags: ${searchAlias}`, slug: 'fixture-fx3', active: true, stockMappingStatus: 'complete', components: [{ inventoryUnitId: 'fixture-unit', qty: 1 }], pricing: { daily: 100 }, depositAmount: 50 });
const account = harness.put('accounts', { email: 'private@example.invalid' });
const key = 'Q'.repeat(43);
const expired = 'E'.repeat(43);
const undated = 'U'.repeat(43);
const start = Date.UTC(2030, 0, 2), end = Date.UTC(2030, 0, 3);
const lines = [{ listingId: listing._id, qty: 3, start, end, pickupTime: '10:00', returnTime: '17:00' }];
harness.put('checkout_carts', { shareKey: key, accountId: account._id, email: account.email, lines, createdAt: Date.now(), expiresAt: Date.now() + 60000 });
harness.put('checkout_carts', { shareKey: expired, accountId: account._id, email: account.email, lines, createdAt: Date.now() - 60000, expiresAt: Date.now() - 1 });
harness.put('checkout_carts', { shareKey: undated, accountId: account._id, email: account.email, lines: [{ listingId: listing._id }], createdAt: Date.now(), expiresAt: Date.now() + 60000 });

(async () => {
  const root = path.resolve(__dirname, '..');
  const checkoutFixture = fs.readFileSync(path.join(__dirname, 'test-checkout-visual-browser.cjs'), 'utf8');
  const mocks = new Function('shortNoticeListing', `${checkoutFixture.slice(checkoutFixture.indexOf('const mockModules='), checkoutFixture.indexOf('const bundleEntry='))};return mockModules;`)({ _id: 'fixture' });
  mocks['@/components/cart/CartProvider'] = `import React from 'react';const items=JSON.parse(sessionStorage.getItem('fixture-cart')||'[]');export function useCart(){const subtotal=items.reduce((sum,item)=>sum+item.total,0);return {items,subtotal,eligibleSubtotal:subtotal,depositTotal:0,hydrated:true,membership:null,setMembership(){},promo:null,setPromo(){},isOpen:false,close(){},remove(){},updateDates(){},updateAllTimes(){}}}`;
  const aliases = new Set(['convex/react', '@cvx/_generated/api', 'next/navigation', '@/components/SiteHeader', '@/components/SmartImage', './CartProvider', './CheckoutStatus']);
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{EmailedCart}from './src/components/cart/EmailedCart';createRoot(document.getElementById('root')).render(<EmailedCart shareKey={location.pathname.split('/').pop()}/>);`, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' }, plugins: [{ name: 'cart-fixture', setup(build) {
    build.onResolve({ filter: /.*/ }, args => aliases.has(args.path) ? { path: args.path, namespace: 'fixture' } : null);
    build.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path, { paths: [root] }) }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => {
      if (args.path === 'convex/react') return { loader: 'jsx', contents: `import{useState,useEffect}from'react';export function useQuery(_ref,args){const [v,set]=useState();useEffect(()=>{const url='/fixture-data?key='+encodeURIComponent(args.shareKey)+'&attempt='+(args.readAttempt??'')+'&start='+(args.start??'')+'&end='+(args.end??'');window.__quoteReads=(window.__quoteReads??[]).concat(url);fetch(url).then(r=>r.ok?r.json():new Error('Synthetic quote read failure')).then(set)},[args.shareKey,args.readAttempt,args.start,args.end]);return v}export function useQueries(requests){const result=useQuery(requests.current.query,requests.current.args);return {current:result}}` };
      if (args.path === '@cvx/_generated/api') return { loader: 'js', contents: `export const api={checkoutCartData:{get:'get'}}` };
      if (args.path === 'next/navigation') return { loader: 'js', contents: `export const useRouter=()=>({push:path=>{window.__destination=path;if(path==='/checkout')location.href=path}})` };
      if (args.path === './CartProvider') return { loader: 'js', contents: `import {useState,useEffect} from 'react';export function useCart(){const [basket,setBasket]=useState([]);useEffect(()=>{window.__setQuoteBasket=setBasket},[]);return {items:basket,async replaceAsync(items,options){(window.__quoteWrites??=[]).push(options?.expectedBasket);if(window.__holdQuoteWrite)await new Promise(resolve=>window.__releaseQuoteWrite=resolve);if(options?.isCurrent&&!options.isCurrent())throw Error('Stale quote');window.__cart=items;sessionStorage.setItem('fixture-cart',JSON.stringify(items));window.__membership=null;window.__promo=null},setMembership:value=>window.__membership=value,setPromo:value=>window.__promo=value}}` };
      if (args.path === './CheckoutStatus') return { loader: 'jsx', contents: `export const useCheckoutStatus=()=>({enabled:true});export const CheckoutPauseNotice=()=>null` };
      if (args.path === '@/components/SiteHeader') return { loader: 'jsx', contents: `export const SiteHeader=({checkoutProgress})=> <header>DB CINEMA{checkoutProgress}</header>` };
      return { loader: 'jsx', contents: `export const SmartImage=()=>null` };
    });
  }}] });
  const script = bundle.outputFiles[0].text;
  const checkoutBundle = await esbuild.build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import CheckoutPage from './src/app/checkout/page';createRoot(document.getElementById('root')).render(<CheckoutPage/>);`, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, outdir: '/checkout-fixture', platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.module.css': 'local-css' }, define: { 'process.env.NEXT_PUBLIC_CONVEX_URL': '"https://fixture.invalid"' }, plugins: [{ name: 'checkout-fixture', setup(build) {
    build.onResolve({ filter: /^@actual\/checkout-status$/ }, () => ({ path: path.join(root, 'src/components/cart/CheckoutStatus.tsx') }));
    build.onResolve({ filter: /^@actual\/legal$/ }, () => ({ path: path.join(root, 'src/lib/legal.ts') }));
    build.onResolve({ filter: /^\.\/CartProvider$/ }, () => ({ path: '@/components/cart/CartProvider', namespace: 'checkout-fixture' }));
    build.onResolve({ filter: /^\.\/CheckoutStatus$/ }, () => ({ path: '@/components/cart/CheckoutStatus', namespace: 'checkout-fixture' }));
    build.onResolve({ filter: /^\.\/account\/AccountProvider$/ }, () => ({ path: '@/components/account/AccountProvider', namespace: 'checkout-fixture' }));
    build.onResolve({ filter: /^convex\/react$/ }, () => ({ path: 'convex/react', namespace: 'checkout-fixture' }));
    build.onResolve({ filter: /^@cvx\/_generated\/api$/ }, () => ({ path: 'api', namespace: 'checkout-fixture' }));
    build.onResolve({ filter: /.*/ }, args => Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: 'checkout-fixture' } : null);
    build.onLoad({ filter: /.*/, namespace: 'checkout-fixture' }, args => ({ loader: 'jsx', resolveDir: root, contents: args.path === 'convex/react' ? `export const useQuery=(ref,args)=>window.__query(ref,args);export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([name,{query,args}])=>[name,window.__query(query,args)]));export const useAction=ref=>window.__action(ref);export const useMutation=ref=>window.__action(ref);export const useConvex=()=>({query:async()=>null})` : args.path === 'api' ? `export const api=new Proxy({}, {get:(_,namespace)=>new Proxy({}, {get:(_,name)=>String(namespace)+'.'+String(name)})})` : mocks[args.path] }));
  }}] });
  const checkoutScript = checkoutBundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  let simulateQuoteReadFailure = false;
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/bundle.js') { response.setHeader('content-type', 'text/javascript'); return response.end(script); }
    if (url.pathname === '/checkout.js') { response.setHeader('content-type', 'text/javascript'); return response.end(checkoutScript); }
    if (url.pathname === '/fixture-data') { if (simulateQuoteReadFailure && !url.searchParams.get('attempt')) { response.statusCode=503; return response.end('Fixture temporary failure'); } response.setHeader('content-type', 'application/json'); return response.end(JSON.stringify(await data.get.handler({ db: harness.db }, { shareKey: url.searchParams.get('key'), ...(url.searchParams.get('start') ? { start: Number(url.searchParams.get('start')), end: Number(url.searchParams.get('end')) } : {}) }))); }
    if (url.pathname === '/checkout') { response.setHeader('content-type', 'text/html'); return response.end(`<!doctype html><div id="root"></div><script>window.process={env:{}};window.onerror=(_message,_file,_line,_column,error)=>{window.__fixtureError=String(error?.stack||_message)};window.__query=(ref)=>ref==='settings.get'?{checkoutEnabled:true}:undefined;window.__action=()=>async()=>null;</script><script src="/checkout.js"></script>`); }
    response.setHeader('content-type', 'text/html'); response.end('<!doctype html><div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-cart-handoff-'));
  const chrome = spawn(process.env.CHROME_BIN || '/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`], { stdio: 'ignore' });
  let client;
  try {
    for (let index = 0; index < 100 && !fs.existsSync(path.join(profile, 'DevToolsActivePort')); index++) await wait(50);
    process.env.DBC_CDP_URL = `http://127.0.0.1:${fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]}`;
    client = await connect(); await client.cmd('Page.enable');
    const base = `http://127.0.0.1:${server.address().port}`;
    async function open(shareKey) {
      const path = `/cart/quote/${shareKey}`;
      const previousDocument = await client.evaluate('performance.timeOrigin');
      await client.cmd('Page.navigate', { url: base + path });
      for (let index = 0; index < 120; index++) {
        if (await client.evaluate(`performance.timeOrigin !== ${previousDocument} && location.pathname === ${JSON.stringify(path)} && document.body?.innerText.includes('Your rental kit') && !document.body?.innerText.includes('Checking your kit')`)) return;
        await wait(50);
      }
      assert.fail('The requested kit did not finish loading');
    }
    if(process.env.DBC_EMAILED_QUOTE_BASKET_ONLY==='1'){
      await open(key);
      await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
      const button=label=>`[...document.querySelectorAll('button')].find(button=>button.textContent.includes(${JSON.stringify(label)}))`;
      await client.evaluate(`window.__setQuoteBasket([{key:'first-basket'}])`);
      await client.evaluate(`(${button('Continue to checkout')}).click()`);
      for(let i=0;i<60&&!await client.evaluate(`!!(${button('Replace basket & continue')})`);i++)await wait(30);
      await client.evaluate(`window.__setQuoteBasket([{key:'new-basket'}])`);
      for(let i=0;i<60&&!await client.evaluate(`!!(${button('Continue to checkout')})`);i++)await wait(30);
      assert.equal(await client.evaluate('window.__quoteWrites'),undefined);
      await client.evaluate(`(${button('Continue to checkout')}).click()`);
      await client.evaluate(`window.__holdQuoteWrite=true;const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?200:ms,...args);(${button('Replace basket & continue')}).click()`);
      for(let i=0;i<80&&!await client.evaluate(`(${button('Checking basket…')})?.disabled`);i++)await wait(30);
      assert.equal(await client.evaluate(`(${button('Checking basket…')})?.disabled`),true);
      assert.match(await client.evaluate('window.__quoteWrites[0]'),/new-basket/);
      await client.evaluate('window.__releaseQuoteWrite()');
      for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('Couldn’t confirm this kit')`);i++)await wait(30);
      assert.equal(await client.evaluate('window.__cart'),undefined);
      assert.match(await client.evaluate('location.pathname'),/cart[/]quote/);
      console.log('PASS emailed quote requires current basket confirmation and ignores an expired queued update.');
      return;
    }
    await open(key);
    assert.equal(await client.evaluate(`location.pathname`), `/cart/quote/${key}`);
    assert.equal(await client.evaluate(`document.querySelectorAll('article').length`), 3, 'each unit is shown');
    assert.equal(await client.evaluate(`document.body.innerText.includes('private@example.invalid')`), false, 'the bearer link does not disclose email');
    const handoffText=await client.evaluate(`document.body.innerText`);
    assert(handoffText.includes(displayTitle),'The shared basket retains the meaningful package contents');
    assert(!handoffText.includes(searchAlias),'The shared basket only renders the clean display name');
    if (!handoffText.includes('Continue to checkout')) throw Error(`The checked cart does not offer checkout: ${handoffText}`);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Continue to checkout')).click()`);
    for (let index = 0; index < 100 && !await client.evaluate(`location.pathname==='/checkout' && document.querySelectorAll('[data-testid="checkout-summary-item"]').length===3`); index++) await wait(50);
    const result = await client.evaluate(`({destination:location.pathname,cart:JSON.parse(sessionStorage.getItem('fixture-cart')||'[]'),summary:document.querySelectorAll('[data-testid="checkout-summary-item"]').length})`);
    assert.equal(result.destination, '/checkout'); assert.equal(result.summary, 3, `Checkout did not render: ${await client.evaluate('window.__fixtureError || document.body.innerText')}`); assert.equal(result.cart.length, 3);
    const checkoutText = await client.evaluate(`document.getElementById('root').textContent`);
    assert(checkoutText.includes(displayTitle) && !checkoutText.includes(searchAlias),'Checkout uses the same clean kit name');
    assert(result.cart.every(item=>item.title===listing.title),'The cart handoff retains the canonical title and aliases');
    const datesPerUnit = await client.evaluate(`[...document.querySelectorAll('[data-testid="checkout-summary-item"]')].map(row=>row.querySelector('p')?.textContent.replace(/\\s+/g,' '))`);
    assert.equal(datesPerUnit.length, 3);
    for (const dates of datesPerUnit) assert.match(dates, /^2(?: Jan 2030)?\s*–\s*3 Jan 2030$/, 'checkout summaries show the selected dates for each unit');
    assert((checkoutText.match(/10:00 → 17:00/g) || []).length >= 3, 'checkout schedule preserves the selected pickup and return times');
    for (const item of result.cart) { assert.equal(item.listingId, listing._id); assert.equal(item.start, '2030-01-02'); assert.equal(item.end, '2030-01-03'); assert.equal(item.pickupTime, '10:00'); assert.equal(item.returnTime, '17:00'); }
    assert.equal(new Set(result.cart.map(item => item.key)).size, 3);
    unavailable = true; await open(key);
    assert.match(await client.evaluate(`document.body.innerText`), /Review alternatives/);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Review alternatives')).click()`);
    assert.equal(await client.evaluate(`window.__destination`), '/cart', 'stale stock routes to alternatives, not checkout');
    unavailable=false;
    simulateQuoteReadFailure=true;
    for(const width of [320,1280]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await open(key);
      const failure=await client.evaluate(`({retry:document.querySelector('[data-testid="quote-read-retry"]')?.textContent?.trim()??null,path:location.pathname,privateContent:document.body.textContent.includes('Fixture FX3')})`);
      assert.deepEqual(failure,{retry:'Retry kit',path:`/cart/quote/${key}`,privateContent:false},'A transient quote fetch error shows retry without exposing quote data');
      await client.evaluate(`document.querySelector('[data-testid="quote-read-retry"]').click()`);
      for(let index=0;index<100&&await client.evaluate(`document.querySelectorAll('article').length`)!==3;index++)await wait(30);
      assert.equal(await client.evaluate(`document.querySelectorAll('article').length`),3,'Retry loads the same kit in place');
      assert.equal(await client.evaluate(`location.pathname`),`/cart/quote/${key}`);
    }
    simulateQuoteReadFailure=false;
    await open(undated);
    await client.evaluate(`(()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;for(const [label,value] of [['Rental start date','2030-01-02'],['Rental return date','2032-01-02']]){const field=document.querySelector('[aria-label="'+label+'"]');set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}))}})()`);
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]')?.textContent??''`),/365 days apart/,'An unsupported date range stays editable');
    assert.equal(await client.evaluate(`window.__quoteReads.every(url=>url.includes('&start=&end='))`),true,'An invalid range never triggers a failing server query');
    await open(expired); assert.match(await client.evaluate(`document.body.innerText`), /expired or is unavailable/);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="quote-contact-fallback"]')?.getAttribute('href')`),'/contact','An expired link leads to the contact form');
    await open('X'.repeat(43)); assert.match(await client.evaluate(`document.body.innerText`), /expired or is unavailable/);
    console.log('PASS synthetic browser: actual cart handler, EmailedCart and checkout page preserve quantities, IDs, dates and times; expired/unknown links and stale stock fail safely. Cart provider, router, inventory and HTTP transport are isolated fixtures.');
  } finally { client?.close(); chrome.kill(); await new Promise(resolve => chrome.once('exit', resolve)); server.close(); await wait(1000); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
