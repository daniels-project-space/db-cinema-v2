const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path');
const { spawn } = require('node:child_process'), esbuild = require('esbuild');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{OperatorCancellationStatus}from'./src/components/admin/OperatorCancellationStatus';const root=createRoot(document.getElementById('root'));window.renderFixture=(choice)=>{window.choice=choice;root.render(<OperatorCancellationStatus key={String(choice)} token="admin-fixture" bookingId="rental-fixture"/>)};window.renderFixture(null);`, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, jsx: 'automatic', plugins: [{ name: 'fixture', setup(build) {
    build.onResolve({ filter: /^(convex\/react|convex\/server|@cvx\/_generated\/api)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'js', contents: args.path === 'convex/server' ? `export const getFunctionName=ref=>ref;` : args.path === 'convex/react' ? `const read=()=>({id:'offer-fixture',state:window.fixtureState??'review',choice:window.choice,decisionAfter:Date.UTC(2030,0,2,0,30)});export const useQueries=queries=>Object.fromEntries(Object.keys(queries).map(key=>[key,read()]));export const useMutation=()=>async args=>{window.calls.push(args);return {state:'waiting'}};` : `export const api={operatorCancellationState:{ownerStatus:'status',resumeAdmin:'resume'}};` }));
  } }] });
  const server = http.createServer((req, res) => { if (req.url === '/bundle.js') { res.setHeader('content-type', 'text/javascript'); return res.end(bundle.outputFiles[0].text); } res.setHeader('content-type', 'text/html');res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script>window.calls=[]</script><script src="/bundle.js"></script>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-cancellation-label-'));
  const chrome = spawn('/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`], { stdio: 'ignore' }); let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(`${profile}/DevToolsActivePort`, 'utf8').split('\n')[0]; break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd('Page.enable');
    await client.cmd('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("button")'); attempt++) await wait(50);
    await client.evaluate(`window.fixtureState='waiting';window.renderFixture('waiting')`);await wait(50);
    assert.match(await client.evaluate('document.body.textContent'),/settlement scheduled from 2 Jan 2030, 00:30 London time/i,'The one-hour waiting period shows the full London date, not a renter choice window');
    assert.doesNotMatch(await client.evaluate('document.body.textContent'),/Account decision window/i);
    await client.evaluate(`window.fixtureState='review'`);
    for (const [choice, label, description] of [[null, 'Queue choice email retry', /after the waiting period/], ['refund', 'Queue refund check and retry', /possible retry/], ['credit', 'Queue credit or refund recovery', /original-payment refund/]]) {
      await client.evaluate(`window.renderFixture(${JSON.stringify(choice)})`); await wait(50);
      assert.match(await client.evaluate('document.body.textContent'), description);
      assert.equal(await client.evaluate('document.querySelector("button").textContent'), label);
      assert.equal(await client.evaluate('document.querySelector("button").disabled'), true);
      await client.evaluate('document.querySelector("input").click();document.querySelector("button").click()'); await wait(50);
      assert.deepEqual(await client.evaluate('window.calls.at(-1)'), { token: 'admin-fixture', offerId: 'offer-fixture', confirmed: true, expectedChoice: choice });
    }
    console.log('PASS cancellation recovery wording: queued email, refund and credit paths preserve scoped confirmation; synthetic only.');
  } finally { if (client) client.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await done; } await new Promise(resolve => server.close(resolve)); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
