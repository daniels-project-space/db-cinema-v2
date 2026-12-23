const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), http = require('node:http'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..'), source = fs.readFileSync(root + '/scripts/test-membership-browser.cjs', 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const { launchHeadlessChrome } = require('./lib/headlessChrome.cjs');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-revision-guard-'));
  await require('esbuild').build({ entryPoints: [root + '/scripts/fixtures/catalog-revision-guard.tsx'], outfile: dir + '/fixture.js', bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' }, plugins: [{ name: 'fixture', setup(build) {
    build.onResolve({ filter: /^(convex\/react|next\/navigation|next\/link|@cvx\/_generated\/api)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: args.path === 'convex/react'
      ? `import {useSyncExternalStore} from 'react';let revision='v1:0',listeners=new Set();window.fixture={refreshes:0,setRevision(value){revision=value;listeners.forEach(fn=>fn())}};export function useQuery(){return useSyncExternalStore(fn=>{listeners.add(fn);return()=>listeners.delete(fn)},()=>revision,()=>revision)}`
      : args.path === 'next/navigation' ? `export function useRouter(){return {refresh(){window.fixture.refreshes++}}}` : args.path === 'next/link' ? `import React from 'react';export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}` : `export const api={catalog:{publicRevision:{}}}`, loader: 'tsx', resolveDir: root }));
  } }] });
  const server = http.createServer((request, response) => { if (request.url === '/fixture.js') { response.setHeader('Content-Type', 'application/javascript'); response.end(fs.readFileSync(dir + '/fixture.js')); } else { response.setHeader('Content-Type', 'text/html'); response.end('<style>.fixed{position:fixed;bottom:16px;right:16px}</style><div id="root"></div><script src="/fixture.js"></script>'); } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser, chrome;
  try {
    if (!process.env.DBC_CDP_URL) { chrome = await launchHeadlessChrome(); process.env.DBC_CDP_URL = `http://127.0.0.1:${chrome.port}`; }
    browser = await connect('about:blank'); await browser.cmd('Page.enable'); await browser.cmd('Runtime.enable');
    await browser.cmd('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port });
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    for (let attempt = 0; attempt < 100 && !(await browser.evaluate(`!!window.fixture?.finishRefresh`)); attempt++) await wait(50);
    assert(await browser.evaluate(`!!window.fixture?.finishRefresh`));
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="static-directory"]')`),true,'Matching revision shows the directory');
    await browser.evaluate(`document.querySelector('input').value='Sony FX3';window.scrollTo(0,500);window.fixture.setRevision('v1:1')`);
    await wait(1200);
    assert.equal(await browser.evaluate(`window.fixture.refreshes`), 0, 'A stale static catalogue must never reload the page');
    assert.equal(await browser.evaluate(`document.querySelector('input').value`), 'Sony FX3', 'The existing input remains intact');
    assert.equal(await browser.evaluate(`window.scrollY`), 500, 'The page keeps its scroll position');
    assert.equal(await browser.evaluate(`document.querySelector('[role="status"] a')?.getAttribute('href')`), '/gear');
    assert.equal(await browser.evaluate(`document.querySelector('input').closest('[inert]')`), null, 'The live catalogue remains accessible');
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="static-directory"]')`),false,'Stale directory is hidden rather than presented as current');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="directory-stale"] a')?.getAttribute('href')`),'#gear-toolbar','Directory recovery points to the live catalogue, not the stale static page');
    await browser.evaluate(`window.fixture.finishRefresh('v1:1')`); await wait(50);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="static-directory"]')`),true,'Directory returns after a matching render');
    console.log('PASS stale static catalogue shows a live catalogue link without reloading or losing input');
  } finally {
    if (browser) { browser.close(); await fetch((process.env.DBC_CDP_URL || 'http://localhost:9224') + '/json/close/' + browser.tabId, { signal: AbortSignal.timeout(3000) }).catch(() => {}); }
    await chrome?.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
