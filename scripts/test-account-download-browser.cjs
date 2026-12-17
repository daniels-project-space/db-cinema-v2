const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const esbuild = require('esbuild');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const entry = `import React from 'react';import{createRoot}from'react-dom/client';import{AuthenticatedBookingDownload as Download}from'./src/components/account/AuthenticatedBookingDownload';const root=createRoot(document.getElementById('root'));function Invoice({booking,token,probe}){React.useLayoutEffect(()=>{if(probe){const button=document.querySelector('button');window.firstCommitBusy=button.getAttribute('aria-busy');button.click()}},[probe]);return <Download bookingId={booking} token={token} kind="invoice" label="Invoice"/>}window.renderDownloads=(token='synthetic-secret',booking='rental-owned',probe=false)=>root.render(<><Invoice booking={booking} token={token} probe={probe}/><Download bookingId="rental-owned" token="synthetic-secret" kind="return" label="Return statement"/><Download bookingId="rental-owned" token="synthetic-secret" kind="calendar" label="Calendar"/><Download bookingId="rental-foreign" token="synthetic-secret" kind="invoice" label="Foreign invoice"/></>);window.renderDelivery=()=>root.render(<Download bookingId="rental-owned" token="synthetic-admin" kind="delivery" receiptId="receipt-current" label="Delivery receipt" fetchIdentityToken={() => window.delayReceiptIdentity ? new Promise(resolve => {window.releaseReceiptIdentity=resolve}) : Promise.resolve('fixture-attestation')}/>);window.clearDownloads=()=>root.render(null);window.renderDownloads();`;
  const bundle = await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic'});
  const requests = [];
  const server = http.createServer((request, response) => {
    if (request.url === '/bundle.js') { response.setHeader('content-type','text/javascript'); return response.end(bundle.outputFiles[0].text); }
    if (request.url.startsWith('/api/')) {
      requests.push({url:request.url,authorization:request.headers.authorization,admin:request.headers["x-dbc-admin-session"]});
      return setTimeout(() => {
        if (request.headers.authorization === 'Bearer expired-session') { response.writeHead(401); return response.end('expired'); }
        if (request.url.includes('phase=staff-delivery-receipt') && request.headers.authorization === 'Bearer fixture-attestation' && request.headers['x-dbc-admin-session'] === 'synthetic-admin') {
          response.writeHead(200,{'content-type':'application/pdf'});
          return response.end('%PDF-1.7\nSynthetic delivery receipt');
        }
        if (request.headers.authorization !== 'Bearer synthetic-secret' || request.url.includes('rental-foreign')) {response.writeHead(403);return response.end('unauthorized');}
        const calendar = request.url.includes('booking-ics');
        response.writeHead(200,{'content-type':calendar?'text/calendar; charset=utf-8':'application/pdf'});
        response.end(calendar ? 'BEGIN:VCALENDAR\r\nEND:VCALENDAR' : '%PDF-1.7\nSynthetic document');
      },150);
    }
    response.end('<div id="root"></div><script>window.downloads=[];HTMLAnchorElement.prototype.click=function(){window.downloads.push({href:this.href,name:this.download})}</script><script src="/bundle.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-download-'));
  const chromePath=process.env.DBC_CHROME_PATH||(fs.existsSync('/opt/google/chrome/chrome')?'/opt/google/chrome/chrome':'google-chrome');
  const chrome=spawn(chromePath,['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});let client;
  try {
    let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}assert(port);
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Runtime.enable');await client.cmd('Page.enable');await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate('document.querySelectorAll("button").length===4');attempt++)await wait(100);
    assert.equal(await client.evaluate('document.body.innerHTML.includes("synthetic-secret")'),false,'The session secret is absent from rendered markup');
    await client.evaluate('document.querySelectorAll("button")[0].click()');await wait(50);
    assert.equal(await client.evaluate('document.querySelectorAll("button")[0].getAttribute("aria-busy")'),'true','The loading state is accessible');await wait(250);
    await client.evaluate('document.querySelectorAll("button")[1].click()');await wait(250);
    await client.evaluate('document.querySelectorAll("button")[2].click()');await wait(250);
    await client.evaluate('document.querySelectorAll("button")[3].click()');await wait(250);
    assert.deepEqual(requests.map(item=>item.url),['/api/invoice/rental-owned','/api/invoice/rental-owned?phase=return','/api/booking-ics/rental-owned','/api/invoice/rental-foreign']);
    assert(requests.every(item=>item.authorization==='Bearer synthetic-secret'&&!item.url.includes('synthetic-secret')),'Authentication is sent only in headers');
    const downloads=await client.evaluate('window.downloads');assert.equal(downloads.length,3,'Only owned successful documents download');assert(downloads.every(item=>item.href.startsWith('blob:')&&!item.href.includes('synthetic-secret')));assert(downloads[2].name.endsWith('.ics'));
    assert.equal(await client.evaluate('document.querySelectorAll("[role=alert]").length'),1,'A denied download displays an accessible error');
    assert.match(await client.evaluate('document.querySelector("[role=alert]").textContent'),/file is unavailable/i);
    await client.evaluate(`(() => {
      const fetchDocument = window.fetch;
      const schedule = window.setTimeout;
      window.setTimeout = (run, delay, ...args) => {
        if (delay !== 20000) return schedule(run, delay, ...args);
        window.setTimeout = schedule;
        return schedule(run, 120, ...args);
      };
      window.fetch = (...args) => {
        window.fetch = fetchDocument;
        return Promise.resolve(new Response(new ReadableStream({
          start(stream) {
            window.finishOldDocument = () => {
              stream.enqueue(new TextEncoder().encode('%PDF-1.7'));
              stream.close();
            };
          },
        }), { headers: { 'content-type': 'application/pdf' } }));
      };
      document.querySelectorAll('button')[0].click();
    })()`);
    await wait(250);
    assert.equal(await client.evaluate('document.querySelectorAll("button")[0].getAttribute("aria-busy")'),'false','Stalled document body releases the download button');
    assert.equal(await client.evaluate('document.querySelectorAll("[role=alert]").length'),2,'Stalled document body offers a retry');
    assert.match(await client.evaluate('document.querySelector("[role=alert]").textContent'),/download timed out/i);
    await client.evaluate('window.finishOldDocument(); document.querySelectorAll("button")[0].click()');
    await wait(300);
    assert.equal(await client.evaluate('window.downloads.length'),4,'Only the explicit retry downloads after a stalled response');
    await client.evaluate('document.querySelectorAll("button")[0].click()');await wait(25);await client.evaluate(`window.renderDownloads('new-session','another-rental',true)`);await wait(300);
    assert.equal(await client.evaluate('window.firstCommitBusy'),'false','The incoming rental starts ready on its first commit, even if the previous download was pending');
    assert(requests.some(item=>item.url==='/api/invoice/another-rental'&&item.authorization==='Bearer new-session'),'The first activation uses the new rental and credential');
    assert.equal(await client.evaluate('window.downloads.length'),4,'Switching account and booking cancels the previous download');
    assert.equal(await client.evaluate('document.querySelectorAll("button")[0].disabled'),false,'The replacement account can initiate its own download');
    await client.evaluate('document.querySelectorAll("button")[0].click()');await wait(25);await client.evaluate('window.clearDownloads()');await wait(300);
    assert.equal(await client.evaluate('window.downloads.length'),4,'Unmounting during logout cancels the pending download');
    await client.evaluate("window.renderDownloads('expired-session')");
    for(let attempt=0;attempt<80&&!await client.evaluate('!!document.querySelector("button")');attempt++)await wait(25);
    await client.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<80&&!await client.evaluate('!!document.querySelector("[role=alert]")');attempt++)await wait(25);
    assert.match(await client.evaluate('document.querySelector("[role=alert]").textContent'),/Sign in again before downloading/);
    assert.equal(await client.evaluate('window.downloads.length'),4,'An expired session never produces a download');
    await client.evaluate(`(() => {
      const schedule=window.setTimeout;
      window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===45000?90:delay,...args);
      window.delayReceiptIdentity=true;
      window.renderDelivery();
    })()`);
    for(let attempt=0;attempt<80&&!await client.evaluate('document.querySelector("button")?.textContent==="Delivery receipt"');attempt++)await wait(25);
    await client.evaluate('document.querySelector("button").click()');
    for(let attempt=0;attempt<80&&!await client.evaluate('document.querySelector("[role=alert]")?.textContent.includes("timed out")');attempt++)await wait(25);
    assert.match(await client.evaluate('document.querySelector("[role=alert]")?.textContent??""'),/timed out/i,'Stalled identity refresh releases the protected receipt button');
    assert.equal(requests.filter(item=>item.url.includes('staff-delivery-receipt')).length,0,'A pending identity check never starts a document request');
    await client.evaluate("window.releaseReceiptIdentity('obsolete-attestation');window.delayReceiptIdentity=false;document.querySelector('button').click()");
    for(let attempt=0;attempt<80&&await client.evaluate('window.downloads.length')!==5;attempt++)await wait(25);
    assert.equal(await client.evaluate('window.downloads.length'),5,'The explicit retry downloads one receipt');
    assert.deepEqual(requests.filter(item=>item.url.includes('staff-delivery-receipt')),[{url:'/api/invoice/rental-owned?phase=staff-delivery-receipt&receiptId=receipt-current',authorization:'Bearer fixture-attestation',admin:'synthetic-admin'}]);
    console.log('PASS authenticated booking downloads: header-only token, loading and error states, return statement, calendar, and denied foreign document. Synthetic server.');
  } finally {
    if(client)client.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}server.close();await wait(100);await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error=>{console.error(error);process.exitCode=1});
