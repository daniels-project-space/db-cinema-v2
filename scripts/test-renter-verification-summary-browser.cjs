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
      build.onResolve({ filter: /^(next\/link|convex\/react|@cvx\/_generated\/api|\.\/VerificationProgress)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'jsx', resolveDir: root, contents:
        args.path === 'next/link' ? `import React from'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}` :
        args.path === 'convex/react' ? `export const useQuery=(_ref,args)=>args==='skip'||(location.search.includes('stalled')&&(args.readAttempt??0)<2)?undefined:{status:'pending_verification',idVerifyStatus:/incomplete|card-pending/.test(location.search)?'verified':'processing',verificationProvider:'didit',idVerificationSource:'didit',idVerifiedAt:Date.now()-1000,verificationSyncAvailable:!location.search.includes("without-session"),noHandoverClosurePending:location.search.includes("closure-pending"),cancellationPending:location.search.includes("cancel-pending"),returnPending:location.search.includes("return-pending"),verificationConfirmationIssue:location.search.includes('manager-conflict')?'manager_capacity_conflict':null,checkoutPaidAt:location.search.includes('unrecorded')?null:Date.now()-1000,verificationWindowClosed:location.search.includes('closed'),verificationWaitingForBookingId:location.search.includes('linked')?'source-verified-rental':null,verificationChecks:location.search.includes('card-pending')?{identity:'approved',selfie:'approved',address:'approved'}:{},securityPolicyVersion:location.search.includes('card-pending')?'2026-11-immediate-claim-v3':null,savedCardStatus:location.search.includes('card-pending')?'awaiting_payment':null};export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,useQuery(query,args)]));const refresh=async args=>{window.refreshRequests??=[];window.refreshRequests.push(args);if(location.search.includes('refresh-error')){if(window.refreshRequests.length===1)throw Error('Synthetic stale provider result');return new Promise(resolve=>window.finishRefresh=()=>resolve({status:'updated'}));}return {status:'updated'};};export const useAction=()=>refresh;export const useMutation=()=>async()=>({});` :
        args.path === '@cvx/_generated/api' ? `const path=a=>new Proxy({}, {get:(_,b)=>a+'.'+String(b)});export const api=new Proxy({}, {get:(_,a)=>path(String(a))});` :
        `import React from'react';export const VerificationBar=()=> <p>Verification steps</p>;`
      }));
    }}],
  });
  const css = await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root, 'src/app/globals.css'), 'utf8'), { from: path.join(root, 'src/app/globals.css') });
  const server = http.createServer((request, response) => {
    if (request.url === '/bundle.js') { response.setHeader('content-type','text/javascript'); return response.end(bundle.outputFiles[0].text); }
    if (request.url === '/style.css') { response.setHeader('content-type','text/css'); return response.end(css.css); }
    response.setHeader('content-type','text/html; charset=utf-8'); response.end('<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;background:#101112;color:white;font:14px Arial"><div id="root"></div><script>Object.defineProperty(navigator,"onLine",{configurable:true,value:!location.search.includes("offline")});if(location.search.includes("stalled")){const realTimeout=window.setTimeout;window.setTimeout=(run,delay,...args)=>realTimeout(run,delay===15000?170:delay,...args)}</script><script src="/bundle.js"></script>');
  });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-verification-summary-'));
  const chrome = spawn(process.env.DBC_CHROME_PATH || '/opt/google/chrome/chrome', ['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`], { stdio: 'ignore', detached: true });
  let client;
  try {
    await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
    let port; for (let attempt=0;attempt<100;attempt++) { try { port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`; client=await connect(); await client.cmd('Page.enable');
    for (const width of [320,1280]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:640,deviceScaleFactor:1,mobile:width<768});
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?stalled`});
      const retryButton='[data-testid="verification-summary-read-error"] button';
      for(let attempt=0;attempt<80&&!await client.evaluate(`document.querySelector('${retryButton}')?.textContent.trim()==='Retry verification status'`);attempt++)await wait(30);
      const recovery=await client.evaluate(`(()=>{const button=document.querySelector('${retryButton}');return {size:button?.getBoundingClientRect().height,overflow:document.documentElement.scrollWidth>innerWidth}})()`);
      assert(recovery.size>=44&&!recovery.overflow,'A silent status query shows a reachable retry in chat');
      await client.evaluate(`document.querySelector('${retryButton}').click()`);await wait(60);
      assert.equal(await client.evaluate(`document.querySelector('${retryButton}')?.textContent.trim()`),'Checking…');
      for(let attempt=0;attempt<80&&!await client.evaluate(`document.querySelector('${retryButton}')?.textContent.trim()==='Retry verification status'`);attempt++)await wait(30);
      await client.evaluate(`document.querySelector('${retryButton}').click()`);await wait(100);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-verification-direct-link"]')?.getAttribute('href')`),'/account/verification/fixture-booking','A successful same-rental reread restores its own link');
    }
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
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?linked`});
      for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-verification-summary"]')`);attempt++)await wait(50);
      const linked=await client.evaluate(`(() => {
        const link=document.querySelector('[data-testid="renter-verification-direct-link"]'),
          summary=document.querySelector('[data-testid="renter-verification-summary"] summary');
        return {href:link?.getAttribute('href'),action:link?.getAttribute('aria-label'),status:summary?.innerText,height:link?.getBoundingClientRect().height};
      })()`);
      assert.equal(linked.href, '/account/verification/source-verified-rental', 'The existing same-account Didit session can be opened in one step');
      assert.equal(linked.action, 'Open verification on the other rental');
      assert.match(linked.status, /In progress on another rental/i);
      assert(linked.height>=44);
      fs.writeFileSync(`/tmp/dbc-verification-linked-summary-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?linked&closed`});
      for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-verification-summary"]')`);attempt++)await wait(50);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-verification-direct-link"]')`),false,'The cutoff remains the highest priority and hides the launcher');
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?linked&unrecorded`});
      for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-verification-summary"]')`);attempt++)await wait(50);
      const unrecorded=await client.evaluate(`(() => {
        const link=document.querySelector('[data-testid="renter-verification-direct-link"]'),
          summary=document.querySelector('[data-testid="renter-verification-summary"] summary');
        return {href:link?.getAttribute('href'),action:link?.textContent,status:summary?.innerText,clear:summary?.lastElementChild?.getBoundingClientRect().right<=link?.getBoundingClientRect().left-2};
      })()`);
      assert.equal(unrecorded.href,'/account/verification/fixture-booking','Unconfirmed payment opens this rental’s status even if a stale linked source is present');
      assert.match(unrecorded.status,/payment needs checking/i);
      assert.match(unrecorded.action,/status/i);
      assert(unrecorded.clear,'The Status button leaves room for the disclosure chevron');
      fs.writeFileSync(`/tmp/dbc-renter-verification-payment-status-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));

      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?manager-conflict&closed`});
      for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-verification-summary"]')`);attempt++)await wait(50);
      assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-verification-summary"] summary').innerText`),/equipment reservation needs review/i);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="View booking confirmation status"]')?.getAttribute('href')`),'/account/verification/fixture-booking','The conflict still has a safe status route after the upload window closes');

      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?incomplete`});
      for(let attempt=0;attempt<100&&!await client.evaluate(`location.search==='?incomplete' && window.refreshRequests?.some(request=>request.bookingId==='fixture-booking')`);attempt++)await wait(50);
      assert.deepEqual(await client.evaluate('window.refreshRequests'),[{bookingId:'fixture-booking',accountToken:'fixture',admin:false}],'An incomplete chat summary reads only the existing provider case');

      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?card-pending&closed`});
      for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-verification-summary"]')`);attempt++)await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Check the saved card for this rental"]')?.getAttribute('href')`),'/account/verification/fixture-booking#saved-card-setup','An expired upload window still lets a paid renter check the approved rental’s existing card');
      assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-verification-summary"] summary').innerText`),/saved card needs checking/i);

      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?refresh-error`});
      const progress = '[data-testid="renter-verification-summary"]';
      for (let attempt=0;attempt<80&&!await client.evaluate(`document.querySelector('${progress}')?.textContent.includes('Couldn’t refresh verification')`);attempt++) await wait(30);
      await client.evaluate(`document.querySelector('${progress} summary').click()`);
      const button = `[...document.querySelectorAll('${progress} button')].find(button=>button.textContent==='Check status again')`;
      assert.deepEqual(await client.evaluate(`({requests:window.refreshRequests.length,height:(${button})?.getBoundingClientRect().height,overflow:document.documentElement.scrollWidth>innerWidth})`),{requests:1,height:44,overflow:false});
      if(width===320)fs.writeFileSync('/tmp/dbc-chat-verification-retry-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`(${button}).focus();(${button}).click()`);
      for(let attempt=0;attempt<80&&!await client.evaluate(`!!window.finishRefresh`);attempt++)await wait(30);
      assert.equal(await client.evaluate(`(${button}).getAttribute('aria-disabled')`),'true');
      await client.evaluate(`(${button}).click()`);
      assert.equal(await client.evaluate('window.refreshRequests.length'),2,'A pending refresh cannot be sent twice');
      await client.evaluate('window.finishRefresh()');
      for(let attempt=0;attempt<80&&await client.evaluate(`!!(${button})`);attempt++)await wait(30);
      assert.equal(await client.evaluate(`document.activeElement===document.querySelector('${progress} summary')`),true,'After recovery, keyboard focus stays in the same verification panel');
      assert.deepEqual(await client.evaluate('window.refreshRequests'),Array.from({length:2},()=>({bookingId:'fixture-booking',accountToken:'fixture',admin:false})),'Retry reads the same owned verification scope');

      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?offline`});
      for(let attempt=0;attempt<80&&!await client.evaluate(`document.querySelector('${progress}')?.textContent.includes('You’re offline')`);attempt++)await wait(30);
      assert.equal(await client.evaluate(`!!(${button})`),false);
      assert.equal(await client.evaluate('window.refreshRequests?.length??0'),0);
      await client.evaluate(`Object.defineProperty(navigator,'onLine',{configurable:true,value:true});dispatchEvent(new Event('online'))`);
      for(let attempt=0;attempt<80&&!await client.evaluate('window.refreshRequests?.length');attempt++)await wait(30);
      assert.equal(await client.evaluate('window.refreshRequests?.length'),1,'Reconnecting refreshes the same existing case');

      for (const blocked of ['without-session','closure-pending','cancel-pending','return-pending','linked']) {
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${blocked}`});
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('${progress}')`);attempt++)await wait(30);
        assert.equal(await client.evaluate('window.refreshRequests?.length??0'),0,`The chat performs no provider sync for ${blocked}`);
      }

      console.log(`PASS actual verification summary fixture ${width}px: separate direct link, no overlap and keyboard disclosure`);
    }
  } finally { if(client)client.close(); if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));try { process.kill(-chrome.pid, 'SIGTERM'); } catch (error) { if (error.code !== 'ESRCH') throw error; } await done;} await new Promise(resolve=>server.close(resolve)); await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100}); }
})().catch(error=>{console.error(error);process.exitCode=1});
