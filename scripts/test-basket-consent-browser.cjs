const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process'),esbuild=require('esbuild');
const source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient'))+';return connect;')(require);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const {RENTAL_DRAFT_RELEASE_READY}=require('./lib/rentalTestHarness.cjs').load('shared/rentalAgreementRelease.ts');
(async()=>{
 const root=path.resolve(__dirname,'..');
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{CartProvider,useCart}from'./src/components/cart/CartProvider';import{BasketRecoveryConsent}from'./src/components/cart/BasketRecoveryConsent';function Probe(){window.cart=useCart();return <BasketRecoveryConsent/>}createRoot(document.getElementById('root')).render(<CartProvider><Probe/></CartProvider>);`;
 const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',banner:{js:"var process={env:{NODE_ENV:'development',NEXT_PUBLIC_CONVEX_URL:'https://fixture.convex.cloud',NEXT_PUBLIC_CONVEX_SITE_URL:'https://fixture.convex.site'}};"},plugins:[{name:'fixtures',setup(build){
  build.onResolve({filter:/^(convex\/react|next\/link|@cvx\/_generated\/api|@\/components\/account\/AccountProvider|@\/lib\/session|@\/lib\/dates)$/},args=>({path:args.path,namespace:'fixture'}));
  build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'jsx',resolveDir:root,contents:
   args.path==='convex/react'?`import{useCallback,useSyncExternalStore}from'react';window.calls=[];window.queries=[];window.recovery=undefined;window.listeners=new Set();window.setRecovery=value=>{window.recovery=value;for(const fn of window.listeners)fn()};const empty=[];export const useQuery=(ref,args)=>{window.queries.push([String(ref),args]);const state=useSyncExternalStore(fn=>{window.listeners.add(fn);return()=>window.listeners.delete(fn)},()=>window.recovery,()=>undefined);return ref==='catalog.listingsByIds'?empty:state};export const useAction=()=>async()=>({});export const useConvex=()=>({query:async()=>[]});export function useMutation(){return useCallback(async args=>{window.calls.push(args);if(window.holdConsent&&args.emailFollowupConsent===true){window.holdConsent=false;await new Promise(resolve=>window.resolveConsent=resolve)}if(window.holdStop&&args.emailFollowupConsent===false){window.holdStop=false;await new Promise(resolve=>window.resolveStop=resolve)}if(window.rejectBasket){window.rejectBasket=false;throw Error('Your saved basket changed. Review it before saving again.')}if(window.rejectNext){window.rejectNext=false;throw Error('Basket reminder consent changed')}return{}},[])}`:
   args.path==='next/link'?`import React from'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}`:
   args.path==='@cvx/_generated/api'?`export const api=new Proxy({}, {get:(_,group)=>new Proxy({}, {get:(_,name)=>String(group)+'.'+String(name)})});`:
   args.path==='@/components/account/AccountProvider'?`const account={token:'fixture',me:{_id:'account'}};export const useAccount=()=>account;`:
   args.path==='@/lib/session'?`export const getSessionId=()=>'fixture';export const getCheckoutRecoverySessionId=()=>'fixture-checkout-session';`:
   `export const dayMs=v=>Date.parse(v+'T00:00:00Z');export const rentalDayMs=v=>Date.parse(String(v).slice(0,10)+'T00:00:00Z');export const daysInclusive=(a,b)=>Math.round((dayMs(b)-dayMs(a))/86400000)+1;`}));
 }}]});
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].text)}res.setHeader('content-type','text/html');res.end('<div id="root"></div><script src="/bundle.js"></script>')});
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-consent-ui-')),chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});let browser;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
  for(let attempt=0;attempt<100&&!await browser.evaluate('!!window.cart');attempt++)await wait(50);
  await browser.evaluate(`window.cart.replace([{key:'one',listingId:'listing',slug:'one',title:'Camera',heroImage:null,start:'2030-11-06',end:'2030-11-08',days:3,perDay:100,total:300,deposit:0}])`);
  await wait(200);assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="basket-reminder-consent"]')`),false,'The toggle waits for server consent state');
  assert.equal(await browser.evaluate(`window.queries.some(([query,args])=>query==='checkoutRecovery.mineGuest'&&args!=='skip')`),false,'Signed-in accounts never query guest basket recovery, even when release is enabled');
  await browser.evaluate(`window.setRecovery({_id:'row',consentAt:10,consentRevision:2,state:'sent',followupStage:'complete',lines:[{listingId:'listing',start:Date.parse('2030-11-06T00:00Z'),end:Date.parse('2030-11-08T00:00Z'),qty:1}]})`);await wait(100);
  for(let attempt=0;attempt<60&&!await browser.evaluate(`!!document.querySelector('[data-testid="basket-reminder-consent"]')`);attempt++)await wait(50);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]')?.checked ?? null`),false,JSON.stringify(await browser.evaluate(`({items:window.cart?.items,recovery:window.recovery,html:document.body.innerHTML.slice(0,1500)})`)));
  fs.writeFileSync('/tmp/dbc-basket-consent-fixture.png',Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await browser.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]').click()`);await wait(850);
  let calls=await browser.evaluate('window.calls');assert.equal(calls.at(-1).emailFollowupConsent,true);assert.equal(calls.at(-1).optInVersion,JSON.stringify(['row',10,'sent','complete',2]),'A fresh toggle sends the observed completed version');
  await browser.evaluate(`window.rejectNext=true;window.cart.setRecoveryFollowupConsent(false)`);await wait(100);assert.match(await browser.evaluate(`document.querySelector('[role="alert"]')?.textContent||''`),/could not stop.*try again/i,'A failed opt-out gives a clear retry prompt');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]').disabled`),true,'A failed opt-out cannot be mistaken for an enabled choice');
  await browser.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Retry stopping reminders').click()`);await wait(100);
  await browser.evaluate(`window.cart.setRecoveryFollowupConsent(true);window.cart.setRecoveryFollowupConsent(false)`);await wait(850);calls=await browser.evaluate('window.calls');assert.equal(calls.at(-1).emailFollowupConsent,false,'Rapid uncheck sends an explicit opt-out');
  await browser.evaluate(`window.setRecovery({_id:'row',consentAt:10,consentRevision:2,basketRevision:4,state:'waiting',followupStage:'day_one',emailFollowupConsentAt:10,lines:[{listingId:'listing',start:Date.parse('2030-11-06T00:00Z'),end:Date.parse('2030-11-08T00:00Z'),qty:1}]})`);await wait(100);
  await browser.evaluate(`window.rejectBasket=true;window.cart.updateDates('one','2030-11-06','2030-11-08',300,'10:00','12:00')`);await wait(900);
  calls=await browser.evaluate('window.calls');assert.equal(calls.at(-1).basketVersion,JSON.stringify(['row',4]),'An edit sends the revision observed before the edit');
  assert.equal(await browser.evaluate(`!!Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Save this basket and enable reminders')`),true,'A conflicting save offers an explicit resolution');
  const before=await browser.evaluate('window.calls.length');await browser.evaluate(`window.setRecovery({...window.recovery,basketRevision:5})`);await wait(900);assert.equal(await browser.evaluate('window.calls.length'),before,'A changed remote revision is not silently adopted');
  await browser.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Save this basket and enable reminders').click()`);await wait(900);
  assert.equal((await browser.evaluate('window.calls')).at(-1).basketVersion,JSON.stringify(['row',5]),'Only deliberate resolution adopts the latest observed revision');
  await browser.evaluate(`window.setRecovery({...window.recovery,basketRevision:6,lines:[{listingId:'listing',start:Date.parse('2030-11-06T00:00Z'),end:Date.parse('2030-11-08T00:00Z'),pickupTime:'10:00',returnTime:'12:00',qty:1}]})`);await wait(200);
  await browser.evaluate(`window.cart.updateDates(window.cart.items[0].key,'2030-11-07','2030-11-08',200,'10:00','12:00')`);await wait(900);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]').checked`),false,'A materially different basket is not silently opted into reminders');
  assert.match(await browser.evaluate('document.body.textContent'),/basket changed.*turn.*reminders on again/i,'The renter can see why reminders stopped for the changed basket');
  assert.equal((await browser.evaluate('window.calls')).at(-1).emailFollowupConsent,false,'The previous basket reminder is stopped');
  await browser.evaluate(`window.setRecovery({...window.recovery,state:'sent',followupStage:'complete',emailFollowupConsentAt:undefined})`);await wait(200);
  assert.match(await browser.evaluate('document.body.textContent'),/basket changed.*turn.*reminders on again/i,'The explanation remains after the opt-out is confirmed');
  await browser.evaluate(`window.holdConsent=true;window.cart.setRecoveryFollowupConsent(true)`);await wait(850);
  assert.equal(await browser.evaluate('typeof window.resolveConsent'),'function','Fresh opt-in remains in flight');
  await browser.evaluate(`window.holdStop=true;window.cart.updateDates(window.cart.items[0].key,'2030-11-08','2030-11-09',200,'10:00','12:00')`);await wait(150);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]').checked`),false,'Editing a basket while opt-in is pending cancels the old choice');
  assert.equal((await browser.evaluate('window.calls')).at(-1).emailFollowupConsent,false,'The pending old choice is fenced by a real opt-out mutation');
  await browser.evaluate(`window.setRecovery({...window.recovery,state:'waiting',followupStage:'day_one',emailFollowupConsentAt:20})`);await wait(150);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]').checked`),false,'An old opt-in observed before cancellation completes cannot re-enable the checkbox');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]').disabled`),true,'New choices wait while cancellation is in flight');
  await browser.evaluate(`window.resolveStop();window.setRecovery({...window.recovery,state:'sent',followupStage:'complete',emailFollowupConsentAt:undefined})`);await wait(150);
  await browser.evaluate('window.resolveConsent()');await wait(900);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]').checked`),false,'A late opt-in response cannot opt the changed basket in');
  console.log('PASS isolated real CartProvider and consent checkbox: loading, completed-cycle opt-in version, stale error and rapid opt-out.');
 }finally{if(browser)browser.close();await new Promise(resolve=>server.close(resolve));if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error.stack);process.exitCode=1});
