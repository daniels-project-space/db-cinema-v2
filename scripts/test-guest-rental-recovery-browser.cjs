const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const postcss = require('postcss');
const root = path.resolve(__dirname, '..');
const helper = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const css = await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root, 'src/app/globals.css'), 'utf8'), { from: path.join(root, 'src/app/globals.css') });
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{GuestRentalRecovery}from'./src/components/account/GuestRentalRecovery';const root=createRoot(document.getElementById('root'));window.renderRecovery=(token='fixture-token')=>root.render(<GuestRentalRecovery token={token}/>);window.renderRecovery();`, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', plugins: [{ name: 'fixtures', setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api)$/ }, args => ({ path: args.path, namespace: 'fixtures' }));
    build.onLoad({ filter: /.*/, namespace: 'fixtures' }, args => ({ loader: 'js', contents: args.path === 'convex/react' ? `export function useQuery(ref,args){window.queryArgs=args;return window.pending}export function useAction(){return async args=>{window.requests.push(args);await new Promise(resolve=>setTimeout(resolve,100));if(window.mode==='error')throw Error('fixture');return{sent:window.mode!=='unavailable'}}}` : `export const api={accountClaims:{pendingGuestRecoveries:'pending'},accountAccess:{requestGuestRecovery:'request'}}` }));
  }}] });
  const server = http.createServer((request, response) => { if (request.url === '/bundle.js') { response.setHeader('content-type', 'text/javascript'); return response.end(bundle.outputFiles[0].text); } if (request.url === '/style.css') { response.setHeader('content-type', 'text/css'); return response.end(css.css); } const rentals = [{ _id: 'rental-one', guestEmail: 'foreign@example.test', privateAddress: 'Private address' }, { _id: 'rental-two', guestEmail: 'other@example.test' }]; const pending = request.url.includes('empty') ? [] : request.url.includes('single') ? rentals.slice(0, 1) : rentals; response.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#111;color:white"><main id="root" style="margin:12px"></main><script>window.pending=${JSON.stringify(pending)};window.mode='sent';window.requests=[]</script><script src="/bundle.js"></script>`); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-recovery-browser-'));
  const attached = !!process.env.DBC_CDP_URL;
  const chrome = attached ? null : spawn(process.env.CHROME_BIN || '/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`], { stdio: 'ignore' });
  let client;
  try {
    let port = attached ? new URL(process.env.DBC_CDP_URL).port : null;
    for (let attempt = 0; !port && attempt < 100; attempt++) { try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await wait(100); } }
    assert(port, 'Chrome starts');
    if (!attached) process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect(); await client.cmd('Page.enable');
    await client.cmd('Emulation.setDeviceMetricsOverride', { width: 320, height: 780, deviceScaleFactor: 1, mobile: true });
    const navigate = async suffix => { await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/${suffix}` }); await wait(500); };
    await navigate('empty');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Restore rental access"]')`), null, 'No recoverable rentals produces no recovery control');
    await navigate('single');
    assert.equal(await client.evaluate(`document.querySelector('button')?.textContent`), 'Email confirmation link', 'Single rental has a clear email action');
    await navigate('eligible');
    assert.equal(await client.evaluate(`document.querySelectorAll('button').length`), 2);
    assert.equal(await client.evaluate(`document.body.innerText.includes('foreign@example.test')||document.body.innerText.includes('Private address')||document.body.innerText.includes('other@example.test')`), false, 'Recovery UI reveals no supplied foreign details');
    assert.deepEqual(await client.evaluate('window.queryArgs'), { token: 'fixture-token' });
    await client.evaluate(`document.querySelectorAll('button')[1].click()`); await wait(20);
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).every(button=>button.disabled)`), true, 'In-flight request disables both controls');
    await wait(200);
    assert.deepEqual(await client.evaluate('window.requests'), [{ token: 'fixture-token', bookingId: 'rental-two' }]);
    assert.match(await client.evaluate(`document.querySelector('[role=status]').innerText`), /Check your email/);
    await client.evaluate(`window.mode='unavailable';document.querySelector('button').click()`); await wait(200);
    assert.match(await client.evaluate(`document.querySelector('[role=status]').innerText`), /could not be requested/i);
    await client.evaluate(`window.mode='error';document.querySelector('button').click()`); await wait(200);
    assert.match(await client.evaluate(`document.querySelector('[role=status]').innerText`), /couldn’t confirm whether the email was sent.*check your inbox/i);
    await client.evaluate(`document.querySelector('button').click()`); await wait(20);
    await client.evaluate(`window.renderRecovery('other-token')`); await wait(200);
    assert.equal(await client.evaluate(`document.querySelector('[role=status]')`), null, 'A prior account response must not appear in the new session');
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('button')).every(button=>!button.disabled)`), true, 'A prior session must not leave the new session busy');
    assert.deepEqual(await client.evaluate('window.queryArgs'), { token: 'other-token' });
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`), true, 'Recovery controls fit a 320px phone');
    fs.writeFileSync('/tmp/dbc-guest-recovery-mobile.png', Buffer.from((await client.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`), true, 'Recovery controls fit the desktop');
    console.log('PASS guest recovery browser: empty and eligible states, authenticated selection, in-flight state, errors, privacy presentation and mobile width; synthetic fixtures.');
  } finally {
    if (client) { client.close(); try { await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`); } catch {} }
    if (chrome && chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await exited; }
    await new Promise(resolve => server.close(resolve)); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
