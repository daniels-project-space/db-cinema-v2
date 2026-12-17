const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const source = fs.readFileSync('scripts/test-membership-browser.cjs', 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const bundle = await esbuild.build({
    stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{SmartImage}from './src/components/SmartImage';createRoot(document.getElementById('root')).render(<><SmartImage src="/listing.svg" alt="Camera"/><SmartImage src="/stable.svg" alt="Lens"/></>);`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
  });
  let attempts = 0, stableAttempts = 0;
  const server = http.createServer((request, response) => {
    if (request.url === '/bundle.js') { response.setHeader('content-type', 'text/javascript'); return response.end(bundle.outputFiles[0].text); }
    if (request.url === '/listing.svg' || request.url === '/stable.svg') {
      // Simulate an offline window long enough to exhaust SmartImage's
      // immediate retry. The image should recover only after reconnection.
      if (request.url === '/listing.svg' && ++attempts <= 2) { response.statusCode = 503; return response.end(); }
      if (request.url === '/stable.svg') stableAttempts++;
      response.setHeader('content-type', 'image/svg+xml'); response.setHeader('cache-control', 'no-store');
      return response.end('<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="gold"/></svg>');
    }
    response.setHeader('content-type', 'text/html'); response.end('<div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-image-reconnect-'));
  const chrome = spawn('/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`], { stdio: 'ignore', detached: true });
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(`${profile}/DevToolsActivePort`, 'utf8').split('\n')[0]; break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); await client.cmd('Page.enable');
    await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[aria-label="Camera — photo unavailable"]') && document.querySelector('img[alt="Lens"]')?.naturalWidth > 0`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Camera — photo unavailable"]')`), true);
    await client.evaluate(`window.dispatchEvent(new Event('online'))`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('img[alt="Camera"]')?.naturalWidth > 0`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('img[alt="Camera"]')?.naturalWidth > 0`), true, 'The failed listing image reloads on reconnection');
    assert.equal(attempts, 3); assert.equal(stableAttempts, 1, 'A healthy image is not reloaded');
    console.log('PASS listing image recovery after reconnection, without reloading healthy images');
  } finally {
    if (client) client.close();
    if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); try { process.kill(-chrome.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; } await done; }
    await new Promise(resolve => server.close(resolve)); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
