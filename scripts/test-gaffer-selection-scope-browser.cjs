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
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {GafferSelectionSummary,GafferSelectionControls} from './src/components/rentals/GafferSelectionControls';const root=createRoot(document.getElementById('root'));window.render=(token,bookingId,messageId='message-1')=>root.render(<><GafferSelectionSummary token={token} bookingId={bookingId}/><GafferSelectionControls token={token} bookingId={bookingId} messageId={messageId} item={{listingId:'item-1',title:'Camera', availability:'available',availableUnits:2}}/></>);window.render('token-1','booking-1');`, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, outdir: path.join(root, '.tmp-gaffer-scope'), platform: 'browser', format: 'iife', jsx: 'automatic', plugins: [{ name: 'fixtures', setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'js', contents: args.path === 'convex/react' ? `export const useQuery=()=>({revision:1,lines:[{listingId:'item-1',messageId:'message-1',qty:1}]});export const useMutation=()=>async args=>{if(window.holdSelection)return new Promise(resolve=>window.releaseSelection=resolve);if(window.retrySelection){window.retriedSelection=args;return {revision:args.expectedRevision+1}}throw {data:{code:'KIT_DATES_REQUIRED'}}};export const useAction=()=>args=>new Promise((resolve,reject)=>window.pending.push({args,resolve,reject}));` : `export const api={gafferSelection:{read:'read',select:'select',quote:'quote'}};` }));
  } }] });
  const javascript = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const server = http.createServer((request, response) => {
    if (request.url === '/bundle.js') { response.setHeader('content-type', 'text/javascript'); return response.end(javascript); }
    response.setHeader('content-type', 'text/html'); response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script>window.pending=[]</script><script src="/bundle.js"></script>');
  });
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-gaffer-scope-'));
  const chrome = spawn(process.env.CHROME_BIN || '/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${directory}`], { stdio: 'ignore' });
  let client;
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    let port;
    for (let attempt = 0; !port && attempt < 100; attempt++) { try { port = fs.readFileSync(path.join(directory, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect();
    await client.cmd('Page.enable'); await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="gaffer-selection-summary"]')`); attempt++) await wait(50);
    await client.evaluate(`document.querySelector('[aria-label="Add one Camera"]').click()`); await wait(30);
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]').textContent`), /rental dates and times/i, 'A missing-date error explains how to proceed');
    await client.evaluate(`document.querySelector('[data-testid="gaffer-selection-summary"] button').click()`); await wait(30);
    await client.evaluate(`window.pending[0].reject({data:{code:'KIT_UNAVAILABLE'}})`); await wait(30);
    const availabilityMessage = await client.evaluate(`document.querySelector('[data-testid="gaffer-selection-summary"] [role="alert"]').textContent`);
    assert.match(availabilityMessage, /couldn’t confirm availability/i, 'An unchecked or unavailable stock result does not assert a confirmed shortage');
    assert.doesNotMatch(availabilityMessage, /no longer available|sold out/i);
    await client.evaluate(`document.querySelector('[data-testid="gaffer-selection-summary"] button').click()`); await wait(30);
    await client.evaluate(`window.render('token-1','booking-2')`); await wait(30);
    assert.equal(await client.evaluate(`!!document.querySelector('[role="alert"]')`), false, 'Selection errors do not cross rental scopes');
    await client.evaluate(`window.pending[1].resolve({total:100,security:0,securityPolicyVersion:'2026-11-immediate-claim-v3',holdAmount:0,savedCardLimit:250,cartPath:'/cart/quote/'+'A'.repeat(43)})`); await wait(30);
    assert.equal(await client.evaluate(`!!document.querySelector('a[href^="/cart/quote/"]')`), false, 'A late quote cannot appear in another rental even with the same revision');
    await client.evaluate(`document.querySelector('[data-testid="gaffer-selection-summary"] button').click()`); await wait(30);
    await client.evaluate(`window.pending[2].resolve({total:110,security:0,securityPolicyVersion:'2026-11-immediate-claim-v3',holdAmount:0,savedCardLimit:250,cartPath:'/cart/quote/'+'B'.repeat(43)})`); await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('a[href^="/cart/quote/"]')?.getAttribute('href')`), `/cart/quote/${'B'.repeat(43)}`, 'The current rental gets its own checked quote');
    await client.evaluate(`window.render('token-2','booking-2')`); await wait(30);
    assert.equal(await client.evaluate(`!!document.querySelector('a[href^="/cart/quote/"]')`), false, 'Changing the session removes a previously completed quote');
    await client.evaluate(`(() => {
      const schedule=window.setTimeout;
      window.setTimeout=(run,delay,...args)=>schedule(run,delay===45000?100:delay,...args);
      document.querySelector('[data-testid="gaffer-selection-summary"] button').click();
    })()`);
    const summary = `document.querySelector('[data-testid="gaffer-selection-summary"]')`;
    const retryReady = `${summary}.querySelector('[role="alert"]') && !${summary}.querySelector('button').disabled`;
    for (let attempt=0; attempt<100 && !await client.evaluate(`!!(${retryReady})`); attempt++) await wait(30);
    assert(await client.evaluate(`!!(${retryReady})`),'A timed-out check restores its retry action');
    await client.evaluate(`window.pending[3].resolve({total:120,security:0,securityPolicyVersion:'2026-11-immediate-claim-v3',holdAmount:0,savedCardLimit:250,cartPath:'/cart/quote/'+'C'.repeat(43)})`);
    assert.equal(await client.evaluate(`!!document.querySelector('a[href^="/cart/quote/"]')`), false, 'An answer for a timed-out check cannot show a link');
    await client.evaluate(`(() => { ${summary}.querySelector('button').click();window.pending[4].resolve({total:120}); })()`);
    for (let attempt=0; attempt<100 && !await client.evaluate(`!!(${retryReady})`); attempt++) await wait(30);
    assert(await client.evaluate(`!!(${retryReady}) && !document.querySelector('a[href^="/cart/quote/"]')`),'An incomplete quote can be retried without exposing checkout');
    const add = `document.querySelector('[aria-label="Add one Camera"]')`;
    await client.evaluate(`window.holdSelection=true;${add}.click()`);
    for (let attempt=0; attempt<100 && await client.evaluate(`${add}.disabled`); attempt++) await wait(30);
    assert.equal(await client.evaluate(`${add}.disabled`),false,'A silent selection response does not lock the quantity control');
    assert.equal(await client.evaluate(`${add}.closest('[role="group"]').querySelector('[role="status"]').textContent`),'1 selected','The quantity stays bound to the authoritative read');
    await client.evaluate(`window.holdSelection=false;window.retrySelection=true;window.releaseSelection({revision:2});${add}.click()`);
    assert.equal(await client.evaluate(`window.retriedSelection.expectedRevision`),1,'A quantity retry stays fenced to the current revision');
    console.log('PASS Gaffer kit scope: late and completed quotes and errors stay in their own account and rental; synthetic browser fixture.');
  } finally {
    if (client) client.close();
    if (chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; }
    await new Promise(resolve => server.close(resolve)); await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
