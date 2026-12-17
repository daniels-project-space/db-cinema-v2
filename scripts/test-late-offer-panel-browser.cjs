const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const {spawn} = require('node:child_process');
const esbuild = require('esbuild');
const postcss = require('postcss');
const source = fs.readFileSync(path.join(__dirname, 'test-membership-browser.cjs'), 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + ';return connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, '..');
  const bundle = await esbuild.build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{RentalExtensionPanel}from'./src/components/rentals/RentalExtensionPanel';const root=createRoot(document.getElementById('root'));window.showBooking=id=>root.render(<RentalExtensionPanel token="admin-token" bookingId={id} admin/>);window.showBooking('booking');`,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',plugins:[{name:'fixture',setup(build){build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/lib\/pricing|@\/lib\/site|@\/components\/SmartImage|\.\/AdminLateExtensionPreview)$/},args=>({path:args.path,namespace:'fixture'}));build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'js',contents:args.path==='convex/react'?`export const useQuery=(ref,args)=>args==='skip'?undefined:window.fixture;export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query}])=>[key,query==='rentalExtensions:state'?window.fixture:undefined]));export const useMutation=()=>async()=>{};export const useAction=()=>async()=>{};`:args.path==='@cvx/_generated/api'?`export const api={rentalExtensions:{state:'rentalExtensions:state',quote:'rentalExtensions:quote',request:3,decline:4,renterAlternatives:'rentalExtensions:renterAlternatives'},rentalExtensionPayments:{approve:5,withdraw:6},cartReplacements:{forCart:7}};`:args.path==='@/lib/pricing'?`export const formatGbp=n=>'£'+Number(n).toFixed(2);`:args.path==='@/lib/site'?`export const PICKUP_SLOTS=['17:00'];export const HOURS_LABEL='09:00–22:00';export const isAllowedReturnTime=time=>time==='17:00';`:args.path==='./AdminLateExtensionPreview'?`export function AdminLateExtensionPreview(){return null}`:`export const SmartImage=()=>null;`}));}}]});
  const css=await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
  const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].text)}if(req.url==='/style.css'){res.setHeader('content-type','text/css');return res.end(css.css)}res.setHeader('content-type','text/html; charset=utf-8');res.end(`<meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/style.css"><body style="margin:0;background:#141616;color:#eee;font:14px Arial"><div id="root"></div><script>window.onerror=(message)=>{window.fixtureError=message};window.fixture={serverNow:Date.now(),status:'confirmed',actionReady:true,locked:false,items:[],requests:[{id:'late',decisionSnapshot:'fixture-snapshot',adminLateOffer:!location.search.includes('renter-request'),status:'pending',expiresAt:Date.now()+60000,items:[],amount:27,cardDuePence:2700,creditAppliedPence:0}],paymentsEnabled:true}</script><script src="/bundle.js"></script>`)});
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-late-panel-'));
  const chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});
  let client;
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    let port;for(let attempt=0;attempt<300;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];if(/^\d+$/.test(port))break;port=undefined}catch{}if(chrome.exitCode!==null)break;await wait(100)}
    assert(port,`Temporary Chrome did not open its debugging port (exit ${chrome.exitCode})`);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:700,deviceScaleFactor:1,mobile:true});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelector('[data-testid="extension-request-status"]')?.innerText.includes('Awaiting renter acceptance')`);attempt++)await wait(50);
    const status=await client.evaluate(`({text:document.querySelector('[data-testid="extension-request-status"]')?.innerText,review:!!document.querySelector('[data-testid="extension-review"]'),error:window.fixtureError})`);
    assert.equal(status.error,undefined,JSON.stringify(status));
    assert.match(status.text,/Awaiting renter acceptance/);assert.equal(status.review,false);assert.match(status.text,/original return time remains in place until the extension is confirmed/i);
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-request`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="extension-review"]')`);attempt++)await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="extension-review"]').click()`);await wait(100);
    const label=await client.evaluate(`document.querySelector('[data-testid="extension-decision-reason"]')?.closest('label')?.innerText`);
    assert.match(label,/required only when declining/i,'admins know when a decision note is required');
    assert.match(label,/Decline notes are sent to the renter; approval notes are internal/i,'admins see which notes are shared');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-decision-reason"]').placeholder`),'Add a note (at least 5 characters)');
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`),true,'the decision form fits a narrow screen');
    fs.writeFileSync('/tmp/dbc-extension-decline-reason-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`window.showBooking('another-booking')`);await wait(100);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-owner-review"]')`),false,'switching rentals closes the previous booking’s decision form');
    console.log('PASS admin late-offer panel: awaiting renter acceptance, no misleading review action');
  } finally {if(client)client.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}server.close();await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error);process.exitCode=1});
