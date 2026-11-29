const assert = require('node:assert/strict'), fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path');
const { spawn } = require('node:child_process'), esbuild = require('esbuild');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{CheckoutCode}from'./src/components/cart/CheckoutCode';createRoot(document.getElementById('root')).render(<CheckoutCode/>);`, resolveDir: root, loader: 'tsx' }, bundle: true, write: false, jsx: 'automatic', plugins: [{ name: 'fixture', setup(build) {
    build.onResolve({ filter: /^\.\/(CartProvider|usePromo)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'tsx', resolveDir: root, contents: args.path.endsWith('CartProvider') ? `export const useCart=()=>({eligibleSubtotal:100});` : `import{useState}from'react';export function usePromo(){const[draft,setDraft]=useState(''),[applied,setApplied]=useState(null);return{draft,setDraft,applied,status:applied?{valid:true}:null,apply:()=>{window.actions.push(['apply',draft.trim()]);setApplied(draft.trim()||null)},remove:()=>{window.actions.push(['remove',applied]);setApplied(null);setDraft('')}}}` }));
  } }] });
  const server = http.createServer((req, res) => { if (req.url === '/bundle.js') { res.setHeader('content-type', 'text/javascript'); return res.end(bundle.outputFiles[0].text); } res.setHeader('content-type', 'text/html');res.end('<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script>window.actions=[]</script><script src="/bundle.js"></script>'); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-checkout-code-'));
  const chrome = spawn('/opt/google/chrome/chrome', ['--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${profile}`], { stdio: 'ignore' });
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(`${profile}/DevToolsActivePort`, 'utf8').split('\n')[0]; break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); const errors=[];client.on(event=>{if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.exception?.description??event.params.exceptionDetails.text)});await client.cmd('Runtime.enable');await client.cmd('Page.enable');
    await client.cmd('Emulation.setDeviceMetricsOverride', { width: 320, height: 700, deviceScaleFactor: 1, mobile: true });
    await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("summary")'); attempt++) await wait(50);
    assert(await client.evaluate('!!document.querySelector("summary")'),errors.join('\n'));
    await client.evaluate(`document.querySelector('summary').click();const input=document.querySelector('#checkout-code');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'FRIEND');input.dispatchEvent(new Event('input',{bubbles:true}))`); await wait(50);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Apply code').click()`); await wait(50);
    assert.deepEqual(await client.evaluate('window.actions'), [['apply', 'FRIEND']]);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Remove code').click()`); await wait(50);
    assert.deepEqual(await client.evaluate('window.actions'), [['apply', 'FRIEND'], ['remove', 'FRIEND']]);
    assert.equal(await client.evaluate('document.querySelector("#checkout-code").value'), '');
    console.log('PASS checkout code actions: specific labels apply and remove only the entered code; synthetic fixture.');
  } finally { if (client) client.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once('exit', resolve)); chrome.kill(); await done; } await new Promise(resolve => server.close(resolve)); await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
