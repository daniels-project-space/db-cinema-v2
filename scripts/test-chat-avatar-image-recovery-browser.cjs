const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const helper = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const root = path.resolve(__dirname, '..');
  const bundleOptions = {
    bundle: true, write: false, jsx: 'automatic',
    plugins: [{ name: 'next-image', setup(build) {
      build.onResolve({ filter: /^next\/image$/ }, () => ({ path: 'next-image', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ loader: 'jsx', resolveDir: root, contents: `import React from 'react';export default props=><img {...props}/>` }));
    } }],
  };
  const avatarImport = "import { ChatAvatar } from './src/components/rentals/ChatIdentity';";
  const bundle = await esbuild.build({
    ...bundleOptions,
    stdin: { contents: `
      import React from 'react';
      import { createRoot, hydrateRoot } from 'react-dom/client';
      ${avatarImport}
      const container = document.getElementById('root');
      const avatar = photo => <ChatAvatar sender="renter" name="Test Renter" photo={photo}/>;
      if (container.hasChildNodes()) {
        hydrateRoot(container, avatar('/good.png'));
      } else {
        const root = createRoot(container);
        window.show = photo => root.render(avatar(photo));
        window.show('/missing.png');
      }
    `, resolveDir: root, loader: 'tsx' },
    platform: 'browser', format: 'iife',
  });
  const ssr = await esbuild.build({
    ...bundleOptions,
    stdin: { contents: `${avatarImport} export { ChatAvatar };`, resolveDir: root, loader: 'tsx' },
    platform: 'node', format: 'cjs', packages: 'external',
  });
  const ssrModule = { exports: {} };
  new Function('require', 'module', 'exports', ssr.outputFiles[0].text)(require, ssrModule, ssrModule.exports);
  const preloadedAvatar = require('react-dom/server').renderToString(require('react').createElement(
    ssrModule.exports.ChatAvatar, { sender: 'renter', name: 'Test Renter', photo: '/good.png' }
  ));
  let recovered = false;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=', 'base64');
  const server = http.createServer((request, response) => {
    if (request.url === '/preloaded') return response.end(`<!doctype html><div id="root">${preloadedAvatar}</div>`);
    if (request.url === '/bundle.js') return response.end(bundle.outputFiles[0].text);
    if (request.url === '/good.png' || (request.url === '/missing.png' && recovered)) { response.setHeader('Content-Type', 'image/png'); return response.end(png); }
    if (request.url === '/missing.png') { response.statusCode = 404; return setTimeout(() => response.end(), 500); }
    response.end('<div id="root"></div><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-chat-avatar-'));
  const chrome = spawn('/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`], { stdio: 'ignore' });
  let browser;
  try {
    let port; for (let attempt = 0; attempt < 100 && !port; attempt++) { try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; browser = await connect();
    await browser.cmd('Runtime.enable'); await browser.cmd('Page.enable'); await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    const until = async expression => { for (let attempt = 0; attempt < 100; attempt++) { if (await browser.evaluate(expression)) return; await wait(50); } throw Error(`Timed out: ${expression}`); };
    await until(`document.querySelector('#root img')?.getAttribute('src')==='/missing.png'`);
    assert.equal(await browser.evaluate(`document.querySelector('#root img').style.opacity`), '0', 'An unresolved photo cannot display a broken-image icon');
    assert.equal(await browser.evaluate(`document.querySelector('#root').textContent`), 'T', 'The initial remains visible while the photo loads');
    await until(`document.querySelector('#root').textContent==='T'`);
    await browser.evaluate(`window.show('/good.png')`);
    await until(`document.querySelector('#root img')?.naturalWidth>0`);
    await until(`document.querySelector('#root img').style.opacity==='1'`);
    assert.equal(await browser.evaluate(`document.querySelector('#root img').getAttribute('referrerpolicy')`), 'no-referrer');
    recovered = true;
    await browser.evaluate(`window.show('/missing.png')`);
    await until(`document.querySelector('#root img')?.getAttribute('src')==='/missing.png'&&document.querySelector('#root img').naturalWidth>0`);
    await browser.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/preloaded` });
    await until(`location.pathname === '/preloaded' && document.querySelector('#root img')?.naturalWidth > 0`);
    assert.equal(await browser.evaluate(`document.querySelector('#root img').style.opacity`), '0');
    await browser.evaluate(`document.head.appendChild(Object.assign(document.createElement('script'), { src: '/bundle.js' })); true`);
    await until(`document.querySelector('#root img').style.opacity === '1'`);
    console.log('PASS chat avatar: missing, replaced, restored and already-loaded photos display correctly.');
  } finally {
    browser?.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await done; }
    await new Promise(resolve => server.close(resolve)); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
