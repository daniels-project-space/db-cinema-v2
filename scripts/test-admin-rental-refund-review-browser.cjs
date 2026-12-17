const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const postcss = require('postcss');
const root = path.resolve(__dirname, '..');
const helper = fs.readFileSync(root + '/scripts/test-membership-browser.cjs', 'utf8');
const connect = new Function('require', helper.slice(0, helper.indexOf('const { ConvexHttpClient')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import {AdminRentalRefundReview} from './src/components/admin/AdminRentalRefundReview';function App(){return <form onSubmit={event=>{event.preventDefault();window.confirmed=(window.confirmed||0)+1}}><AdminRentalRefundReview review={{itemTitle:'Sony FX3 with 24–70mm GM lens',quantity:1,settlement:'split',cardRefundPence:3450,accountCreditPence:2000,totalPence:5450,remainingAfterPence:3250,reason:'The original rental could not be fulfilled — Sony FX3 with 24–70mm GM lens'}} busy={false} onEdit={()=>window.edited=(window.edited||0)+1}/></form>}createRoot(document.getElementById('root')).render(<App/>);`;
  const bundle = await esbuild.build({ stdin: { contents: entry, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' } });
  const css = (await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(root + '/src/app/globals.css', 'utf8'), { from: root + '/src/app/globals.css' })).css;
  const server = http.createServer((req, res) => {
    if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(req.url)) { res.setHeader('content-type', 'font/woff2'); return res.end(fs.readFileSync(path.join(root, 'public', req.url))); }
    if (req.url === '/bundle.js') { res.setHeader('content-type', 'application/javascript'); return res.end(bundle.outputFiles[0].text); }
    if (req.url === '/style.css') { res.setHeader('content-type', 'text/css'); return res.end(fs.readFileSync(root + '/src/app/fonts.css', 'utf8') + '\n' + css); }
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><style>body{margin:0;padding:16px;background:#0d0e10;color:white;font:14px Inter,"Inter Fallback",sans-serif}main{max-width:680px;margin:auto}</style><main><div id="root"></div></main><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-admin-refund-review-'));
  const chrome = spawn(process.env.DBC_CHROME_PATH || '/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`], { stdio: 'ignore' });
  let client;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(profile + '/DevToolsActivePort', 'utf8').split('\n')[0]; break; } catch { await wait(100); } }
    assert(port, 'headless browser launched');
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd('Page.enable');
    for (const width of [320, 390, 768, 1280]) {
      await client.cmd('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?width=${width}` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="admin-rental-refund-review"]')`); attempt++) await wait(40);
      const state = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="admin-rental-refund-review"]');return {page:document.documentElement.scrollWidth,card:card?.scrollWidth,client:card?.clientWidth,text:card?.innerText,buttons:[...card.querySelectorAll('button')].map(button=>({text:button.innerText,width:button.getBoundingClientRect().width,height:button.getBoundingClientRect().height,overflow:button.scrollWidth>button.clientWidth+1}))}})()`);
      assert(state.card, `review appears at ${width}px`);
      assert(state.page <= width && state.card <= state.client + 1 && state.buttons.every(button => !button.overflow && button.height >= 44), JSON.stringify({ width, ...state }));
      assert.match(state.text, /Sony FX3 with 24–70mm GM lens/);
      assert.match(state.text, /Refund to card/);
      assert.match(state.text, /New account credit/);
      assert.match(state.text, /£54\.50/);
      if (width === 320) assert(await client.evaluate(`(()=>{const buttons=[...document.querySelectorAll('[data-testid="admin-rental-refund-review"] button')];return buttons.length===2&&buttons[0].getBoundingClientRect().bottom<=buttons[1].getBoundingClientRect().top+1})()`), 'actions wrap cleanly on a narrow phone');
      const screenshot = await client.cmd('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(`/tmp/dbc-admin-rental-refund-review-${width}.png`, Buffer.from(screenshot.data, 'base64'));
    }
    await client.evaluate(`document.querySelector('[data-testid="confirm-rental-refund"]').click()`);
    assert.equal(await client.evaluate('window.confirmed'), 1, 'confirm submits the itemized review form');
    await client.evaluate(`document.querySelector('[data-testid="edit-rental-refund"]').click()`);
    assert.equal(await client.evaluate('window.edited'), 1, 'edit returns to the form without submitting');
    console.log('PASS admin refund review browser: itemized refund/credit review fits 320, 390, tablet and desktop; confirm and edit actions behave correctly.');
  } finally {
    if (client) client.close();
    server.close();
    if (chrome.exitCode === null && chrome.signalCode === null) {
      const exited = new Promise(resolve => chrome.once('exit', resolve));
      chrome.kill('SIGTERM');
      await exited;
    }
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
