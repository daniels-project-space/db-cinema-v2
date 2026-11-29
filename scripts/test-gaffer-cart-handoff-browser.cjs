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
const listing = harness.put('listings', { title: 'Fixture FX3', slug: 'fixture-fx3', active: true, stockMappingStatus: 'complete', components: [{ inventoryUnitId: 'fixture-unit', qty: 1 }], pricing: { daily: 100 }, depositAmount: 50 });
const account = harness.put('accounts', { email: 'private@example.invalid' });
const key = 'Q'.repeat(43);
const expired = 'E'.repeat(43);
const start = Date.UTC(2030, 0, 2), end = Date.UTC(2030, 0, 3);
const lines = [{ listingId: listing._id, qty: 3, start, end, pickupTime: '10:00', returnTime: '17:00' }];
harness.put('checkout_carts', { shareKey: key, accountId: account._id, email: account.email, lines, createdAt: Date.now(), expiresAt: Date.now() + 60000 });
harness.put('checkout_carts', { shareKey: expired, accountId: account._id, email: account.email, lines, createdAt: Date.now() - 60000, expiresAt: Date.now() - 1 });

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
      if (args.path === 'convex/react') return { loader: 'jsx', contents: `import{useState,useEffect}from'react';export function useQuery(_ref,args){const [v,set]=useState();useEffect(()=>{fetch('/fixture-data?key='+encodeURIComponent(args.shareKey)).then(r=>r.json()).then(set)},[args.shareKey]);return v}` };
      if (args.path === '@cvx/_generated/api') return { loader: 'js', contents: `export const api={checkoutCartData:{get:'get'}}` };
      if (args.path === 'next/navigation') return { loader: 'js', contents: `export const useRouter=()=>({push:path=>{window.__destination=path;if(path==='/checkout')location.href=path}})` };
      if (args.path === './CartProvider') return { loader: 'js', contents: `export const useCart=()=>({async replaceAsync(items){window.__cart=items;sessionStorage.setItem('fixture-cart',JSON.stringify(items));window.__membership=null;window.__promo=null},setMembership:value=>window.__membership=value,setPromo:value=>window.__promo=value})` };
      if (args.path === './CheckoutStatus') return { loader: 'jsx', contents: `export const useCheckoutStatus=()=>({enabled:true});export const CheckoutPauseNotice=()=>null` };
      if (args.path === '@/components/SiteHeader') return { loader: 'jsx', contents: `export const SiteHeader=()=> <header>DB CINEMA</header>` };
      return { loader: 'jsx', contents: `export const SmartImage=()=>null` };
    });
  }}] });
  const script = bundle.outputFiles[0].text;
  const checkoutBundle = await esbuild.build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import CheckoutPage from './src/app/checkout/page';createRoot(document.getElementById('root')).render(<CheckoutPage/>);`, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, outdir: '/checkout-fixture', platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.module.css': 'local-css' }, define: { 'process.env.NEXT_PUBLIC_CONVEX_URL': '"https://fixture.invalid"' }, plugins: [{ name: 'checkout-fixture', setup(build) {
    build.onResolve({ filter: /^@actual\/checkout-status$/ }, () => ({ path: path.join(root, 'src/components/cart/CheckoutStatus.tsx') }));
    build.onResolve({ filter: /^@actual\/legal$/ }, () => ({ path: path.join(root, 'src/lib/legal.ts') }));
    build.onResolve({ filter: /^\.\/CartProvider$/ }, () => ({ path: '@/components/cart/CartProvider', namespace: 'checkout-fixture' }));
    build.onResolve({ filter: /^\.\/CheckoutStatus$/ }, () => ({ path: '@/components/cart/CheckoutStatus', namespace: 'checkout-fixture' }));
    build.onResolve({ filter: /^convex\/react$/ }, () => ({ path: 'convex/react', namespace: 'checkout-fixture' }));
    build.onResolve({ filter: /^@cvx\/_generated\/api$/ }, () => ({ path: 'api', namespace: 'checkout-fixture' }));
    build.onResolve({ filter: /.*/ }, args => Object.hasOwn(mocks, args.path) ? { path: args.path, namespace: 'checkout-fixture' } : null);
    build.onLoad({ filter: /.*/, namespace: 'checkout-fixture' }, args => ({ loader: 'jsx', resolveDir: root, contents: args.path === 'convex/react' ? `export const useQuery=(ref,args)=>window.__query(ref,args);export const useAction=ref=>window.__action(ref);export const useMutation=ref=>window.__action(ref);export const useConvex=()=>({query:async()=>null})` : args.path === 'api' ? `export const api=new Proxy({}, {get:(_,namespace)=>new Proxy({}, {get:(_,name)=>String(namespace)+'.'+String(name)})})` : mocks[args.path] }));
  }}] });
  const checkoutScript = checkoutBundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/bundle.js') { response.setHeader('content-type', 'text/javascript'); return response.end(script); }
    if (url.pathname === '/checkout.js') { response.setHeader('content-type', 'text/javascript'); return response.end(checkoutScript); }
    if (url.pathname === '/fixture-data') { response.setHeader('content-type', 'application/json'); return response.end(JSON.stringify(await data.get.handler({ db: harness.db }, { shareKey: url.searchParams.get('key') }))); }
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
    async function open(shareKey) { await client.cmd('Page.navigate', { url: `${base}/cart/quote/${shareKey}` }); for (let index = 0; index < 100 && !await client.evaluate(`!!document.body && document.body.innerText.includes('Your rental kit') && !document.body.innerText.includes('Checking your kit')`); index++) await wait(50); }
    await open(key);
    assert.equal(await client.evaluate(`location.pathname`), `/cart/quote/${key}`);
    assert.equal(await client.evaluate(`document.querySelectorAll('article').length`), 3, 'each unit is shown');
    assert.equal(await client.evaluate(`document.body.innerText.includes('private@example.invalid')`), false, 'the bearer link does not disclose email');
    const handoffText=await client.evaluate(`document.body.innerText`);
    if (!handoffText.includes('Continue to checkout')) throw Error(`The checked cart does not offer checkout: ${handoffText}`);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Continue to checkout')).click()`);
    for (let index = 0; index < 100 && !await client.evaluate(`location.pathname==='/checkout' && document.querySelectorAll('[data-testid="checkout-summary-item"]').length===3`); index++) await wait(50);
    const result = await client.evaluate(`({destination:location.pathname,cart:JSON.parse(sessionStorage.getItem('fixture-cart')||'[]'),summary:document.querySelectorAll('[data-testid="checkout-summary-item"]').length})`);
    assert.equal(result.destination, '/checkout'); assert.equal(result.summary, 3, `Checkout did not render: ${await client.evaluate('window.__fixtureError || document.body.innerText')}`); assert.equal(result.cart.length, 3);
    const checkoutText = await client.evaluate(`document.getElementById('root').textContent`);
    assert.equal((checkoutText.match(/2 Jan 2030 – 3 Jan 2030/g) || []).length, 3, 'checkout summaries show the selected dates for each unit');
    assert((checkoutText.match(/10:00 → 17:00/g) || []).length >= 3, 'checkout schedule preserves the selected pickup and return times');
    for (const item of result.cart) { assert.equal(item.listingId, listing._id); assert.equal(item.start, '2030-01-02'); assert.equal(item.end, '2030-01-03'); assert.equal(item.pickupTime, '10:00'); assert.equal(item.returnTime, '17:00'); }
    assert.equal(new Set(result.cart.map(item => item.key)).size, 3);
    unavailable = true; await open(key);
    assert.match(await client.evaluate(`document.body.innerText`), /Review alternatives/);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Review alternatives')).click()`);
    assert.equal(await client.evaluate(`window.__destination`), '/cart', 'stale stock routes to alternatives, not checkout');
    await open(expired); assert.match(await client.evaluate(`document.body.innerText`), /expired or is unavailable/);
    await open('X'.repeat(43)); assert.match(await client.evaluate(`document.body.innerText`), /expired or is unavailable/);
    console.log('PASS synthetic browser: actual cart handler, EmailedCart and checkout page preserve quantities, IDs, dates and times; expired/unknown links and stale stock fail safely. Cart provider, router, inventory and HTTP transport are isolated fixtures.');
  } finally { client?.close(); chrome.kill(); await new Promise(resolve => chrome.once('exit', resolve)); server.close(); await wait(1000); fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
