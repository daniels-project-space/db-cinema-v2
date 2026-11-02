const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'scripts/test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-chat-avatar-'));
  await require('esbuild').build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {ChatAvatar} from './src/components/rentals/ChatIdentity';createRoot(document.getElementById('root')).render(<><ChatAvatar sender="owner"/><ChatAvatar sender="bot"/><ChatAvatar sender="renter" name="Kevin"/><ChatAvatar sender="system"/></>);`, resolveDir: root, loader: 'tsx' }, outfile: path.join(dir, 'fixture.js'), bundle: true, platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
  const server = http.createServer((request, response) => {
    if (request.url === '/fixture.js') { response.setHeader('Content-Type', 'application/javascript'); response.end(fs.readFileSync(path.join(dir, 'fixture.js'))); }
    else if (request.url === '/db-cinema-aperture-blue.png') { response.setHeader('Content-Type', 'image/png'); response.end(fs.readFileSync(path.join(root, 'public/db-cinema-aperture-blue.png'))); }
    else { response.setHeader('Content-Type', 'text/html'); response.end('<div id="root"></div><script src="/fixture.js"></script>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await connect('about:blank');
    await browser.cmd('Page.enable'); await browser.cmd('Runtime.enable');
    await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
    let result;
    for (let attempt = 0; attempt < 100; attempt++) {
      result = await browser.evaluate(`(()=>{const owner=document.querySelector('img[alt="DB Cinema team"]');return {src:owner?.getAttribute('src'),loaded:!!owner?.complete&&owner.naturalWidth>0,bot:!!document.querySelector('[aria-label="Gaffer"]'),system:!!document.querySelector('[aria-label="Automatic rental update"]'),renter:document.querySelector('#root')?.textContent}})()`);
      if (result.loaded) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.deepEqual(result, { src: '/db-cinema-aperture-blue.png', loaded: true, bot: true, system: true, renter: 'K' });
    console.log('PASS rental chat owner avatar: blue aperture image loads; bot, renter and system identities stay distinct.');
  } finally {
    if (browser) { browser.close(); await fetch((process.env.DBC_CDP_URL || 'http://localhost:9224') + '/json/close/' + browser.tabId, { signal: AbortSignal.timeout(3000) }).catch(() => {}); }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
