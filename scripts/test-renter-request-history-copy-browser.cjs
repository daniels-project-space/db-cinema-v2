const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {RentalRequestHistory} from './src/components/rentals/RentalRequestHistory';createRoot(document.getElementById('root')).render(<RentalRequestHistory token="fixture-token" bookingId="booking-1" admin={location.search.includes('admin=1')}/>);`, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, outdir: path.join(root, '.tmp-request-copy-test'), platform: 'browser', format: 'iife', jsx: 'automatic', plugins: [{ name: 'fixtures', setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/lib\/cancellationPolicy|@\/lib\/renterFacingError|\.\/RentalRequestApply)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => {
      if (args.path === 'convex/react') return { loader: 'jsx', contents: `export const useMutation=()=>async()=>{};export const useAction=()=>async()=>{};export const usePaginatedQuery=()=>({results:[{_id:'delivery',kind:'delivery',status:'approved',detail:'Delivery completed',createdAt:1000000000000,requestedDeliveryLegs:'round_trip',execution:{status:'applied',detail:'Delivery is confirmed'}},{_id:'delivery-pending',kind:'delivery',status:'pending',detail:'Pending delivery',createdAt:1000000000000,requestedDeliveryLegs:'one_way'},{_id:'delivery-approved',kind:'delivery',status:'approved',detail:'Approved delivery',createdAt:1000000000000,requestedDeliveryLegs:'round_trip'},{_id:'delivery-declined',kind:'delivery',status:'declined',detail:'Declined delivery',createdAt:1000000000000,requestedDeliveryLegs:'round_trip'},{_id:'extension',kind:'extension',status:'approved',detail:'Extension completed',createdAt:1000000000000,execution:{status:'applied',detail:'Extension confirmed'}},{_id:'pending-extension',kind:'extension',status:'pending',detail:'Extension awaiting review',createdAt:1000000000000},{_id:'approved-kit',kind:'items',status:'approved',detail:'Kit review',createdAt:1000000000000,requestedItems:{lineIndexes:[0,1]},itemChangeItems:[{lineIndex:0,title:'Sony FX3 camera kit with a wide zoom',qty:1,imageSources:['/missing-camera.jpg','/sony-fx3-16-35mm-kit.jpg']},{lineIndex:1,title:'Sony 24–70mm lens',qty:2,imageSources:[]}]},{_id:'refund',kind:'refund',status:'approved',detail:'Review refund',createdAt:1000000000000}],status:'Exhausted',loadMore:()=>{}});` };
      if (args.path.endsWith('_generated/api')) return { loader: 'js', contents: `export const api={rentalRequests:{list:'list',review:'review',approveAndApply:'apply'}};` };
      if (args.path.endsWith('cancellationPolicy')) return { loader: 'js', contents: `export const cancellationTimingBasis=()=>'';export const isNoRefundWithin48HoursCancellationVersion=()=>false;` };
      if (args.path.endsWith('renterFacingError')) return { loader: 'js', contents: `export const renterFacingError=(_,fallback)=>fallback;` };
      return { loader: 'jsx', resolveDir: root, contents: `import React from 'react';export const RentalRequestApply=()=>null;` };
    });
  } }] });
  const javascript = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text || '';
  const server = http.createServer((request, response) => {
    if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(request.url)) { response.setHeader('content-type', 'font/woff2'); return response.end(fs.readFileSync(path.join(root, 'public', request.url))); }
    if (request.url === '/missing-camera.jpg') { response.statusCode = 404; return response.end(); }
    if (request.url === '/sony-fx3-16-35mm-kit.jpg') { response.setHeader('content-type', 'image/jpeg'); return response.end(fs.readFileSync(path.join(__dirname, 'fixtures/listing-photos/sony-fx3-16-35mm-kit.jpg'))); }
    if (request.url === '/bundle.js') { response.setHeader('content-type', 'text/javascript'); return response.end(javascript); }
    response.setHeader('content-type', 'text/html'); response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><style>${fs.readFileSync(path.join(root, 'src/app/fonts.css'), 'utf8')} ${css} body{margin:0;padding:12px;background:#101112;color:white;font-family:Inter,"Inter Fallback",sans-serif}</style><div id="root"></div><script src="/bundle.js"></script>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-renter-request-copy-'));
  const chrome = spawn(process.env.CHROME_BIN || '/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${directory}`], { stdio: 'ignore' });
  let client;
  try {
    let port;
    for (let attempt = 0; !port && attempt < 100; attempt++) { try { port = fs.readFileSync(path.join(directory, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect();
    await client.cmd('Page.enable'); await client.cmd('Emulation.setDeviceMetricsOverride', { width: 320, height: 844, deviceScaleFactor: 1, mobile: true });
    await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[aria-label="Your rental requests"]')`); attempt++) await wait(50);
    await client.evaluate(`document.fonts.ready`);assert.equal(await client.evaluate(`location.pathname`),'/', 'explicit local request history fixture');assert.match(await client.evaluate(`getComputedStyle(document.querySelector('[aria-label="Your rental requests"]')).fontFamily`),/Inter/,'site sans font role');assert.equal(await client.evaluate(`document.fonts.check('14px Inter')`),true,'vendored Inter loaded');
    const tones=await client.evaluate(`Object.fromEntries([...document.querySelectorAll('[aria-label="Your rental requests"] article')].map(card=>[card.querySelector('p')?.textContent,card.querySelector('[data-status]')?.getAttribute('data-status')]))`);
    assert.equal(tones['Delivery completed'],'completed','Completed delivery uses the success tone');assert.equal(tones['Approved delivery'],'pending','A request approval without execution must not look completed');assert.equal(tones['Review refund'],'pending','Refund review is not shown as a completed refund');
    await client.evaluate(`document.querySelector('[data-request-history-id="approved-kit"]').scrollIntoView({block:'center'})`);
    const cameraImage = '[data-request-history-id="approved-kit"] img';
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('${cameraImage}')?.naturalWidth > 0`); attempt++) await wait(50);
    const kit = await client.evaluate(`(() => {
      const row = document.querySelector('[data-request-history-id="approved-kit"]');
      const items = [...row.querySelectorAll('[aria-label="Selected equipment"] li')];
      const photo = row.querySelector('img');
      return { headings:items.map(item=>item.querySelector('span').textContent),
        quantities:items.map(item=>item.querySelector('strong').textContent),
        image:new URL(photo.src).pathname, decoded:photo.naturalWidth>0,
        fits:items.every(item=>item.scrollWidth<=item.clientWidth) };
    })()`);
    assert.deepEqual(kit,{headings:['Sony FX3 camera kit with a wide zoom','Sony 24–70mm lens'],quantities:['×1','×2'],image:'/sony-fx3-16-35mm-kit.jpg',decoded:true,fits:true});
    fs.writeFileSync('/tmp/dbc-request-history-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});await wait(100);
    assert(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`),'desktop request history fits');fs.writeFileSync('/tmp/dbc-request-history-desktop.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});await wait(100);
    const history = await client.evaluate(`document.querySelector('[aria-label="Your rental requests"]').textContent`);
    assert.match(history, /Delivery changes only after you accept a quote and any required payment succeeds/);
    assert.match(history, /Delivery is confirmed/);
    assert.match(history, /Extension confirmed/);
    assert.match(history, /Extension awaiting review/);
    assert.match(history, /Request approved/);
    assert.match(history, /Approval alone does not change your rental.*latest quote and outcome/i);
    assert.doesNotMatch(history, /quote needed|your rental stays unchanged until you accept/i, 'An approved history row does not claim a separately managed quote is still outstanding');
    assert.match(history, /Review approved · refund not confirmed/);
    assert.match(history, /not a refund confirmation/i);
    assert.doesNotMatch(history, /no refund sent|refund (?:was )?(?:sent|paid)/i, 'A review decision does not assert a separate refund outcome');
    assert.doesNotMatch(history, /rental remains pickup-only|Send a priced extension request|current return times stay in place/i);
    assert.equal(await client.evaluate('document.documentElement.scrollWidth<=innerWidth'), true);
    await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?admin=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[aria-label="Review customer requests"]')`); attempt++) await wait(50);
    const cards = await client.evaluate(`Object.fromEntries([...document.querySelectorAll('[aria-label="Review customer requests"] article')].map(card=>[card.querySelector('p')?.textContent,card.textContent]))`);
    await client.evaluate(`document.querySelector('[data-request-history-id="approved-kit"]').scrollIntoView({block:'center'})`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('${cameraImage}')?.naturalWidth > 0`); attempt++) await wait(50);
    assert(await client.evaluate(`document.querySelector('${cameraImage}')?.naturalWidth > 0`), 'Staff see the same saved listing photo');
    assert.match(cards['Pending delivery'], /Approve the request, then prepare a quote separately/);
    assert.match(cards['Approved delivery'], /Approval does not create a quote/);
    assert.doesNotMatch(cards['Delivery completed'], /Approve (?:to|the request)|Approval does not create/);
    assert.doesNotMatch(cards['Declined delivery'], /Approve (?:to|the request)|Approval does not create/);
    for (const selector of ['approve-request-delivery-delivery-pending', 'decline-request-delivery-pending']) {
      await client.evaluate(`document.querySelector('[data-testid="${selector}"]').click()`); await wait(50);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Reply to request"]')`), true, 'The selected decision opens its reply form');
      await client.evaluate(`Array.from(document.querySelectorAll('form button')).find(button => button.textContent === 'Back to request').click()`); await wait(50);
      assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`), selector, 'Returning from a decision restores focus to the action that opened it');
    }
    console.log('PASS renter request history uses timeless delivery wording and does not prompt duplicate extensions; synthetic browser fixture.');
  } finally {
    if (client) client.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await done; }
    await new Promise(resolve => server.close(resolve)); await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
