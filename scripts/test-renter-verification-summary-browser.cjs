const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const postcss = require('postcss');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const bundle = await esbuild.build({
    stdin: { contents: `import React from 'react';import{createRoot}from'react-dom/client';import{RentalVerificationSummary}from './src/components/rentals/RentalVerificationSummary';createRoot(document.getElementById('root')).render(<RentalVerificationSummary bookingId="fixture-booking" token="fixture"/>);`, resolveDir: root, loader: 'tsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.css': 'local-css' },
    plugins: [{ name: 'fixture', setup(build) {
      build.onResolve({ filter: /^(next\/link|convex\/react|@cvx\/_generated\/api|\.\/VerificationProgress|\.\/useVerificationRefresh)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'jsx', resolveDir: root, contents:
        args.path === 'next/link' ? `import React from'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}` :
        args.path === 'convex/react' ? `export const useQuery=(_ref,args)=>args==='skip'?undefined:{status:'pending_verification',idVerifyStatus:'processing',verificationWindowClosed:false,verificationChecks:{}};export const useAction=()=>async()=>({});export const useMutation=()=>async()=>({});` :
        args.path === '@cvx/_generated/api' ? `const path=a=>new Proxy({}, {get:(_,b)=>a+'.'+String(b)});export const api=new Proxy({}, {get:(_,a)=>path(String(a))});` :
        args.path === './VerificationProgress' ? `import React from'react';export const VerificationBar=()=> <p>Verification steps</p>;` : `export const useVerificationRefresh=()=>null;`
      }));
    }}],
  });
  const css = await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root, 'src/app/globals.css'), 'utf8'), { from: path.join(root, 'src/app/globals.css') });
  const server = http.createServer((request, response) => {
    if (request.url === '/bundle.js') { response.setHeader('content-type','text/javascript'); return response.end(bundle.outputFiles[0].text); }
    if (request.url === '/style.css') { response.setHeader('content-type','text/css'); return response.end(css.css); }
    response.setHeader('content-type','text/html; charset=utf-8'); response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;background:#101112;color:white;font:14px Arial"><div id="root"></div><script src="/bundle.js"></script>');
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-verification-summary-'));
  const chrome = spawn('/opt/google/chrome/chrome', ['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`], { stdio: 'ignore', detached: true });
  let client;
  try {
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    let port; for (let attempt=0;attempt<100;attempt++) { try { port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`; client=await connect(); await client.cmd('Page.enable');
    for (const width of [320,390]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:640,deviceScaleFactor:1,mobile:true});
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
      for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-verification-summary"]')`);attempt++)await wait(50);
      const state=await client.evaluate(`(()=>{const details=document.querySelector('[data-testid="renter-verification-summary"]'),summary=details?.querySelector('summary'),link=document.querySelector('[data-testid="renter-verification-direct-link"]'),text=summary?.querySelector('span.min-w-0'),a=summary?.getBoundingClientRect(),b=link?.getBoundingClientRect(),t=text?.getBoundingClientRect();return {open:details?.open,status:summary?.innerText,href:link?.getAttribute('href'),label:link?.getAttribute('aria-label'),separate:!!(link&&!details.contains(link)),height:b?.height,clear:!!(a&&b&&t&&t.right<=b.left&&b.right<=a.right),width:document.documentElement.scrollWidth}})()`);
      assert.equal(state.open,false); assert.match(state.status,/Verification/); assert.equal(state.href,'/account/verification/fixture-booking'); assert.equal(state.label,'Open rental verification'); assert(state.separate && state.height>=44 && state.clear && state.width<=width,JSON.stringify(state));
      fs.writeFileSync(`/tmp/dbc-verification-summary-final-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`document.querySelector('[data-testid="renter-verification-summary"] summary').focus()`);
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'}); await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-verification-summary"]').open`),true);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-verification-direct-link"]')?.getAttribute('href')`),'/account/verification/fixture-booking');
      console.log(`PASS actual verification summary fixture ${width}px: separate direct link, no overlap and keyboard disclosure`);
    }
  } finally { if(client)client.close(); if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));try { process.kill(-chrome.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; } await done;} await new Promise(resolve=>server.close(resolve)); await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100}); }
})().catch(error=>{console.error(error);process.exitCode=1});
