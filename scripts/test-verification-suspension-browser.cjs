const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const assert = require('node:assert/strict');
const esbuild = require('esbuild');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));

(async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dbc-suspension-'));
  const booking = {_id:'booking-fixture', status:'returned', idVerifyStatus:'verified', diditSessionId:'didit-fixture', identityRiskNotice:'Matching needs attention.', guestEmail:'fixture@example.invalid', total:100, depositAmount:0, lineItems:[{title:'Synthetic camera', start:Date.UTC(2030,0,1), end:Date.UTC(2030,0,2), qty:1}]};
  const entry = `import React from 'react'; import {createRoot} from 'react-dom/client'; import {RentalWorkspace} from './src/components/admin/RentalWorkspace'; window.fixtureCalls=[]; window.chatOpened=0; const managerSync=new URLSearchParams(location.search).has("managerSync"); createRoot(document.getElementById('root')).render(<RentalWorkspace token="test-token" bookingId="booking-fixture" initialAction={managerSync?"manager-sync":undefined} onClose={()=>{}} onChat={()=>{window.chatOpened++}}/>);`;
  await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},outfile:path.join(directory,'fixture.js'),bundle:true,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"','process.env':'{}'},plugins:[{name:'synthetic-only',setup(build){
    build.onResolve({filter:/(_generated\/api|convex\/react|RentalKit|RentalOrderTools|DroneLicence|RentalVerificationSummary|AccountDocuments)$/},args=>({path:args.path,namespace:'fixture'}));
    build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'tsx',resolveDir:root,contents:args.path.endsWith('_generated/api')?`const refs=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,method)=>String(group)+'.'+String(method)})});export const api=refs;`:args.path==='convex/react'?`const mode=new URLSearchParams(location.search).get('reuse');const data=${JSON.stringify(booking)};if(mode){data.idVerifyStatus=mode==='pending'?'verified':mode==='internal'?'requires_input':mode;data.diditProviderPendingRevision=mode==='pending'?1:undefined;data.verificationNote=mode==='internal'?'Internal provider review detail':'Your recent approved identity and address verification was reused for this rental.';}export const useQuery=ref=>ref==='rmv2Delivery.status'?{status:'attention',attempts:12,revision:8,deliveredRevision:7}:data;export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query}])=>[key,query==='rmv2Delivery.status'?useQuery(query):null]));export const useMutation=ref=>async args=>{window.fixtureCalls.push({ref,args})};export const useAction=useMutation;`:`export const RentalKit=()=>null,RentalOrderTools=()=>null,AdminDroneLicence=()=>null,RentalVerificationSummary=()=>null,AccountDocuments=()=>null;`}));
  }}]});
  const cssDir=path.join(root,'.next/static/chunks');
  const css=fs.existsSync(cssDir)?fs.readdirSync(cssDir).filter(file=>file.endsWith('.css')).map(file=>fs.readFileSync(path.join(cssDir,file),'utf8')).join('\n'):'';
  const server=http.createServer((request,response)=>{if(request.url==='/fixture.js'){response.setHeader('Content-Type','application/javascript');response.end(fs.readFileSync(path.join(directory,'fixture.js')))}else if(request.url==='/fixture.css'){response.setHeader('Content-Type','text/css');response.end(css)}else{response.setHeader('Content-Type','text/html');response.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body style="background:#111"><main id="root"></main><script src="/fixture.js"></script>')}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const origin='http://127.0.0.1:'+server.address().port;
  let client; const errors=[];
  try {
    client=await connect('about:blank'); await client.cmd('Page.enable'); await client.cmd('Runtime.enable');
    client.on(event=>{if(event.method==='Runtime.exceptionThrown')errors.push(event.params.exceptionDetails.text)});
    for(const device of [{name:'desktop',width:1440,height:1000,mobile:false},{name:'mobile',width:390,height:844,mobile:true}]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{...device,deviceScaleFactor:1});
      await client.cmd('Page.navigate',{url:origin});
      for(let attempts=0;attempts<100 && !(await client.evaluate(`document.body?.textContent.includes('Matching needs attention.')`));attempts++)await wait(100);
      const notice=await client.evaluate(`document.querySelector('[role="alert"]')?.textContent`);assert.equal(notice,'Team notice: Matching needs attention.','a risk notice does not claim Didit approval without complete provenance');
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Open rental conversation')).click()`);assert.equal(await client.evaluate('window.chatOpened'),1,'The labelled button opens this rental conversation');
      for(let attempts=0;attempts<100 && !(await client.evaluate(`!![...document.querySelectorAll('summary')].find(summary=>summary.textContent==='Verification files & controls')`));attempts++)await wait(100);
      await client.evaluate(`[...document.querySelectorAll('summary')].find(summary=>summary.textContent==='Verification files & controls').click()`); await wait(100);
      await client.evaluate(`[...document.querySelectorAll('summary')].find(summary=>summary.textContent==='Verification controls').click()`); await wait(100);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Suspend verification reuse').disabled`),true);
      assert.equal(await client.evaluate(`document.body.textContent.includes('Stops reuse for future rentals; it does not delete saved documents.')`),true);
      await client.evaluate(`(()=>{const element=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(element,'Privacy request received');element.dispatchEvent(new Event('input',{bubbles:true}))})()`); await wait(100);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Suspend verification reuse').disabled`),false);
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Suspend verification reuse').scrollIntoView({block:'center'})`); await wait(100);
      const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'}); fs.writeFileSync('/tmp/dbc-verification-suspension-'+device.name+'.png',Buffer.from(screenshot.data,'base64'));
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Suspend verification reuse').click()`); await wait(100);
      assert.deepEqual(await client.evaluate('window.fixtureCalls'),[{ref:'bookings.adminSuspendVerificationReuse',args:{token:'test-token',bookingId:'booking-fixture',reason:'Privacy request received'}}]);
      assert.equal(await client.evaluate(`document.querySelector('textarea').value`),'','A successful suspension clears the submitted reason');
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Suspend verification reuse').disabled`),true,'An unchanged form cannot resubmit the same suspension');
      assert.match(await client.evaluate(`document.querySelector('[data-testid="verification-reuse-suspension-status"]')?.textContent`),/Verification reuse suspended/,'The panel confirms the saved action');
      assert.equal(await client.evaluate('document.documentElement.scrollWidth <= window.innerWidth'),true,'Horizontal overflow on '+device.name);
      console.log(device.name+': reason gate, warning, exact synthetic mutation and layout passed');
      await client.cmd('Page.navigate',{url:origin+'/?managerSync'});
      for(let attempts=0;attempts<100 && !(await client.evaluate(`document.body?.textContent.includes('Queue another sync')`));attempts++)await wait(100);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].filter(button=>button.textContent==='Queue another sync').length`),1,'The deep link shows one active sync control');
      assert.deepEqual(await client.evaluate('window.fixtureCalls'),[],'Opening the alert does not attempt another sync');
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Queue another sync').click()`);
      assert.deepEqual(await client.evaluate('window.fixtureCalls'),[{ref:'rmv2Delivery.retry',args:{token:'test-token',bookingId:'booking-fixture',expectedRevision:8}}],'The sync button targets only the opened rental');

      const expectedStatus={requires_input:'More information needed',rejected:'Not approved',required:'Verification required',processing:'In progress',manual_review:'Needs review',pending:'Checking latest result',verified:'Marked approved',not_required:'Not required',canceled:'Session cancelled',mystery:'Status unavailable',internal:'More information needed'};
      for (const mode of Object.keys(expectedStatus)) {
        await client.cmd('Page.navigate',{url:origin+'/?reuse='+mode});
        for(let attempts=0;attempts<100 && !(await client.evaluate(`!![...document.querySelectorAll('summary')].find(summary=>summary.textContent==='Verification files & controls')`));attempts++)await wait(50);
        await client.evaluate(`[...document.querySelectorAll('summary')].find(summary=>summary.textContent==='Verification files & controls').click()`);
        await wait(50);
        const text=await client.evaluate('document.body.textContent');
        const status=await client.evaluate(`[...document.querySelectorAll('h3')].find(heading=>heading.textContent.startsWith('Identity & address'))?.textContent`);
        assert.equal(status,`Identity & address · ${expectedStatus[mode]}`,`Admin sees a clear status for ${mode}`);
        assert.equal(text.includes('Your recent approved identity and address verification was reused for this rental.'),mode==='verified',`Admin workspace must not show a stale reuse approval for ${mode}`);
        if(mode==='internal')assert(text.includes('Internal provider review detail'),'Other staff-only verification notes remain visible');
        assert.deepEqual(await client.evaluate('window.fixtureCalls'),[],'Viewing the status never changes a verification decision');
        if(mode==='requires_input'||mode==='verified'){
          await client.evaluate(`[...document.querySelectorAll('h3')].find(heading=>heading.textContent.startsWith('Identity & address'))?.scrollIntoView({block:'center'})`);
          await wait(50);
          const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});
          fs.writeFileSync(`/tmp/dbc-verification-reuse-${mode}-${device.name}.png`,Buffer.from(screenshot.data,'base64'));
        }
      }

    }
    assert.deepEqual(errors,[]);
  } finally {
    if(client){client.close();await fetch(`${process.env.DBC_CDP_URL||'http://localhost:9224'}/json/close/${client.tabId}`)}
    await new Promise(resolve=>server.close(resolve)); fs.rmSync(directory,{recursive:true,force:true});
  }
})().catch(error=>{console.error(error);process.exitCode=1});
