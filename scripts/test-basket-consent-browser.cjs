const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process'),{createHash}=require('node:crypto'),esbuild=require('esbuild');
const source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient'))+';return connect;')(require);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const {RENTAL_DRAFT_RELEASE_READY}=require('./lib/rentalTestHarness.cjs').load('shared/rentalAgreementRelease.ts');
(async()=>{
 const root=path.resolve(__dirname,'..');
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{CartProvider,useCart}from'./src/components/cart/CartProvider';import{BasketRecoveryConsent}from'./src/components/cart/BasketRecoveryConsent';function Probe(){window.cart=useCart();return <main><a href="/checkout">Continue checkout</a><BasketRecoveryConsent/></main>}createRoot(document.getElementById('root')).render(<CartProvider><Probe/></CartProvider>);`;
 const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',banner:{js:"var process={env:{NODE_ENV:'development',NEXT_PUBLIC_CONVEX_URL:'https://fixture.convex.cloud',NEXT_PUBLIC_CONVEX_SITE_URL:'https://fixture.convex.site'}};"},plugins:[{name:'fixtures',setup(build){
  build.onResolve({filter:/^(convex\/react|next\/link|@cvx\/_generated\/api|@\/components\/account\/AccountProvider|@\/lib\/session|@\/lib\/dates)$/},args=>({path:args.path,namespace:'fixture'}));
  build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'jsx',resolveDir:root,contents:
   args.path==='convex/react'?`
     import{useCallback,useRef,useSyncExternalStore}from'react';
     window.calls=[];window.queries=[];window.recovery=undefined;window.listeners=new Set();
     window.unstableRecoveryRequests=[];window.stableRecoveryRerenders=[];
     window.setRecovery=value=>{window.recovery=value;for(const fn of window.listeners)fn()};
     const empty=[];
     const failedGuestLookup=new Error("Could not find public function checkoutRecovery:mineGuest");
     const mode=new URLSearchParams(location.search).get('visitor');
     const guestLookupFails=mode==='guest-failure';
     const accountLookupFails=mode==='account-failure';
     const expiredAccountLookup=new Error("Please sign in again");
     const useRecoveryState=()=>useSyncExternalStore(fn=>{window.listeners.add(fn);return()=>window.listeners.delete(fn)},()=>window.recovery,()=>undefined);
     export const useQuery=(ref,args)=>{
       window.queries.push([String(ref),args]);
       const state=useRecoveryState();
       if(ref==='checkoutRecovery.mineGuest'&&args!=='skip'&&guestLookupFails)throw failedGuestLookup;
       if(ref==='checkoutRecovery.mine'&&args!=='skip'&&accountLookupFails)throw expiredAccountLookup;
       return ref==='catalog.listingsByIds'?empty:state;
     };
     export function useQueries(requests){
       const state=useRecoveryState();
       const previousRequest=useRef();
       const entries=Object.entries(requests);
       const requestKey=JSON.stringify(entries.map(([key,{query,args}])=>[key,String(query),args]));
       if(previousRequest.current?.key===requestKey){
         const names=entries.map(([,request])=>String(request.query));
         const observations=previousRequest.current.requests===requests?window.stableRecoveryRerenders:window.unstableRecoveryRequests;
         observations.push(names.length?names.join(', '):'empty request');
       }
       previousRequest.current={key:requestKey,requests};
       return Object.fromEntries(entries.map(([key,{query,args}])=>{
         window.queries.push([String(query),args]);
         return[key,query==='checkoutRecovery.mine'?(accountLookupFails?expiredAccountLookup:state):(guestLookupFails?failedGuestLookup:state??null)];
       }));
     }
     export const useAction=()=>async()=>({});export const useConvex=()=>({query:async()=>[]});
     export function useMutation(){return useCallback(async args=>{window.calls.push(args);if(window.holdConsent&&args.emailFollowupConsent===true){window.holdConsent=false;await new Promise(resolve=>window.resolveConsent=resolve)}if(window.holdStop&&args.emailFollowupConsent===false){window.holdStop=false;await new Promise(resolve=>window.resolveStop=resolve)}if(window.rejectBasket){window.rejectBasket=false;throw Error('Your saved basket changed. Review it before saving again.')}if(window.rejectNext){window.rejectNext=false;throw Error('Basket reminder consent changed')}return{}},[])}
   `:
   args.path==='next/link'?`import React from'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}`:
   args.path==='@cvx/_generated/api'?`export const api=new Proxy({}, {get:(_,group)=>new Proxy({}, {get:(_,name)=>String(group)+'.'+String(name)})});`:
   args.path==='@/components/account/AccountProvider'?`const mode=new URLSearchParams(location.search).get('visitor');const account=mode==='hydrating'?{token:'fixture',me:null,loading:true}:mode?.startsWith('guest-')?{token:null,me:null,loading:false}:{token:'fixture',me:{_id:'account'},loading:false};export const useAccount=()=>account;`:
   args.path==='@/lib/session'?`export const getSessionId=()=>'fixture';export const getCheckoutRecoverySessionId=()=>'fixture-checkout-session';`:
   `export const dayMs=v=>Date.parse(v+'T00:00:00Z');export const rentalDayMs=v=>Date.parse(String(v).slice(0,10)+'T00:00:00Z');export const daysInclusive=(a,b)=>Math.round((dayMs(b)-dayMs(a))/86400000)+1;`}));
 }}]});
 const guestPosts=[];
 let rejectGuestVersion=false;
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].text)}
  if(req.url==='/api/checkout-recovery/guest'&&req.method==='POST'){
   let body='';for await(const chunk of req)body+=chunk;
   guestPosts.push(JSON.parse(body));
   if(rejectGuestVersion){rejectGuestVersion=false;res.statusCode=409;}
   return res.end('{}');
  }
  res.setHeader('content-type','text/html');res.end('<div id="root"></div><script src="/bundle.js"></script>');
 });
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-consent-ui-')),chrome=spawn(process.env.DBC_CHROME_PATH||process.env.CHROME_BIN||'/usr/bin/google-chrome',['--headless=new','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});let browser;
 let chromeError;chrome.on('error',error=>{chromeError=error});
 const chromeClosed=new Promise(resolve=>chrome.once('close',resolve));
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let port;for(let attempt=0;attempt<100;attempt++){if(chromeError||chrome.exitCode!==null||chrome.signalCode!==null)break;try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}if(chromeError)throw chromeError;assert(port,'The isolated browser starts');process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
  for(let attempt=0;attempt<100&&!await browser.evaluate('!!window.cart');attempt++)await wait(50);
  await browser.evaluate(`window.cart.replace([{key:'one',listingId:'listing',slug:'one',title:'Camera',heroImage:null,start:'2030-11-06',end:'2030-11-08',days:3,perDay:100,total:300,deposit:0}])`);
  await wait(200);assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="basket-reminder-consent"]')`),false,'The toggle waits for server consent state');
  assert.equal(await browser.evaluate(`window.queries.some(([query,args])=>query==='checkoutRecovery.mineGuest'&&args!=='skip')`),false,'Signed-in accounts never query guest basket recovery, even when release is enabled');
  await browser.evaluate('window.unstableRecoveryRequests.length=0;window.stableRecoveryRerenders.length=0;');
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
  assert.equal(await browser.evaluate(`window.stableRecoveryRerenders.includes('checkoutRecovery.mine')`),true,'The same signed-in recovery subscription survives a rerender');
  assert.deepEqual(await browser.evaluate('window.unstableRecoveryRequests'),[],'Signed-in state and skipped guest subscriptions must reuse the same request objects');
  async function visit(mode){
   await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visitor=${mode}`});
   for(let attempt=0;attempt<100;attempt++){
    if(await browser.evaluate(`location.search===${JSON.stringify('?visitor='+mode)}&&!!window.cart?.hydrated&&window.cart.items.length===1`))return;
    await wait(50);
   }
   assert.fail(`${mode} basket and checkout link must render`);
  }
  const guestLookup=`window.queries.some(([query,args])=>query==='checkoutRecovery.mineGuest'&&args!=='skip')`;
  await visit('account-failure');await wait(100);
  assert.equal(await browser.evaluate(`window.queries.some(([query,args])=>query==='checkoutRecovery.mine'&&args!=='skip')`),true,'An account with a hydrated profile reaches the optional account lookup');
  assert.equal(await browser.evaluate(`document.querySelector('main a[href="/checkout"]')?.textContent`),'Continue checkout','The expired account recovery query leaves checkout reachable');
  assert.equal(await browser.evaluate(`!!document.querySelector('input[data-testid="basket-reminder-consent"]')`),false,'The rejected account lookup leaves reminder state unloaded');
  assert.equal(await browser.evaluate(guestLookup),false,'The expired account lookup never falls back to guest recovery');
  assert.equal(await browser.evaluate('window.calls.length'),0,'A failed account lookup cannot update reminder consent');
  await visit('hydrating');await wait(100);
  assert.equal(await browser.evaluate(guestLookup),false,'A signed-in session hydrating its profile never queries guest recovery');
  await visit('guest-failure');
  for(let attempt=0;attempt<100&&!await browser.evaluate(guestLookup);attempt++)await wait(50);
  assert.equal(await browser.evaluate(guestLookup),true,'A guest with items actually reaches the optional lookup');
  assert.equal(await browser.evaluate(`document.querySelector('main a[href="/checkout"]')?.textContent`),'Continue checkout','The failed optional lookup leaves checkout reachable');
  assert.equal(await browser.evaluate(`!!document.querySelector('input[data-testid="guest-basket-reminder-consent"]')`),false,'No opt-in is offered when recovery status is unavailable');
  assert.equal(guestPosts.length,0,'A failed lookup cannot opt a basket into emails');
  await visit('guest-available');
  const guestCheckbox='input[data-testid="guest-basket-reminder-consent"]';
  for(let attempt=0;attempt<100&&!await browser.evaluate(`!!document.querySelector(${JSON.stringify(guestCheckbox)})`);attempt++)await wait(50);
  assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(guestCheckbox)})?.checked`),false,'Working recovery remains explicitly opt-in');
  assert.equal(guestPosts.length,0,'A successful empty lookup does not send an email request');
  await browser.evaluate('window.unstableRecoveryRequests.length=0;window.stableRecoveryRerenders.length=0;');
  await browser.evaluate(`(()=>{const input=document.querySelector('input[type="email"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'guest@example.invalid');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await browser.evaluate(`document.querySelector(${JSON.stringify(guestCheckbox)}).click()`);
  for(let attempt=0;attempt<100&&!guestPosts.length;attempt++)await wait(50);
  assert.equal(guestPosts[0]?.email,'guest@example.invalid');
  assert.equal(guestPosts[0]?.emailFollowupConsent,true,'Only explicit guest opt-in posts consent');
  assert.equal(guestPosts[0]?.operation,'enable');
  assert.equal(guestPosts[0]?.consentVersion,'none');
  for(let attempt=0;attempt<100&&!await browser.evaluate(`document.querySelector('[role="status"]')?.textContent.includes('Reminder request received')`);attempt++)await wait(50);
  assert.match(await browser.evaluate(`document.querySelector('[role="status"]')?.textContent||''`),/Reminder request received/,"Generic HTTP acknowledgement makes no delivery claim");
  assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(guestCheckbox)}).checked`),false,"Only the authoritative state enables the checkbox");
  assert.equal(await browser.evaluate(`window.stableRecoveryRerenders.includes('checkoutRecovery.mineGuest')`),true,'Typing a guest email and changing consent retain the same lookup');
  assert.deepEqual(await browser.evaluate('window.unstableRecoveryRequests'),[],'Guest form state and skipped account subscriptions must reuse the same request objects');
  const guestBasketFingerprint=lines=>createHash('sha256').update(JSON.stringify(lines.map(line=>[line.listingId,line.start,line.end,line.pickupTime??null,line.returnTime??null,line.qty,line.offerType??null]))).digest('hex');
  const observed={state:'pending_confirmation',consentVersion:'guest-consent-1',basketVersion:'guest-basket-1',basketFingerprint:guestBasketFingerprint(guestPosts[0].lines)};
  await browser.evaluate(`window.setRecovery(${JSON.stringify(observed)})`);
  await wait(100);
  assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(guestCheckbox)}).checked`),true);
  assert.match(await browser.evaluate(`document.querySelector('[role="status"]')?.textContent||''`),/check your email to confirm/i,"Only an authoritative pending confirmation gets the email prompt");
  assert.equal(await browser.evaluate(`!!document.querySelector('input[type="email"]')`),false,"Pending browser status never needs the mailbox");
  await browser.evaluate(`window.cart.updateDates(window.cart.items[0].key,'2030-11-06','2030-11-08',300,'10:00','12:00')`);
  for(let attempt=0;attempt<100&&guestPosts.length<2;attempt++)await wait(50);
  assert.equal(guestPosts[1]?.operation,'refresh');
  assert.equal(guestPosts[1]?.email,'',"Automatic saves carry no editable recipient");
  assert.equal(guestPosts[1]?.consentVersion,'guest-consent-1');
  assert.equal(guestPosts[1]?.basketVersion,'guest-basket-1');
  const afterSave={...observed,basketVersion:'guest-basket-2',basketFingerprint:guestBasketFingerprint(guestPosts[1].lines)};
  await browser.evaluate(`window.setRecovery(${JSON.stringify(afterSave)})`);
  await wait(100);
  await browser.evaluate(`window.cart.updateDates(window.cart.items[0].key,'2030-11-06','2030-11-08',300,'11:00','12:00')`);
  await browser.evaluate(`window.setRecovery({state:'stopped',consentVersion:'guest-stop-1',basketVersion:'none'})`);
  await wait(650);
  assert.equal(guestPosts.length,2,'A remote stop cancels this tab’s queued automatic refresh');
  assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(guestCheckbox)}).checked`),false);
  await browser.evaluate(`(()=>{const input=document.querySelector('input[type="email"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'guest@example.invalid');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  rejectGuestVersion=true;
  await browser.evaluate(`document.querySelector(${JSON.stringify(guestCheckbox)}).click()`);
  for(let attempt=0;attempt<100&&guestPosts.length<3;attempt++)await wait(50);
  assert.equal(guestPosts[2]?.operation,'enable');
  assert.equal(guestPosts[2]?.consentVersion,'guest-stop-1');
  for(let attempt=0;attempt<100&&!await browser.evaluate(`document.querySelector('[role="alert"]')?.textContent.includes('Please select the option again')`);attempt++)await wait(50);
  assert.equal(await browser.evaluate(`document.querySelector(${JSON.stringify(guestCheckbox)}).checked`),false,"Revision conflict does not show guest consent as enabled");
  assert.match(await browser.evaluate(`document.querySelector('[role="alert"]')?.textContent||''`),/settings changed.*select the option again/i,"Revision conflict tells the guest what to do next");
  await browser.evaluate(`window.setRecovery({state:'stopped',consentVersion:'guest-stop-2',basketVersion:'none'})`);
  await wait(100);
  await browser.evaluate(`document.querySelector(${JSON.stringify(guestCheckbox)}).click()`);
  for(let attempt=0;attempt<100&&guestPosts.length<4;attempt++)await wait(50);
  assert.equal(guestPosts[3]?.operation,'enable');
  assert.equal(guestPosts[3]?.consentVersion,'guest-stop-2','Explicit retry observes the newer revocation');
  console.log('PASS isolated real CartProvider and consent checkbox: loading, completed-cycle opt-in version, stale error and rapid opt-out.');
  console.log('PASS optional guest and expired account recovery failures preserve checkout, signed-in hydration skips guest lookup, and guest reminders remain explicit opt-in.');
 }finally{if(browser)browser.close();const closed=new Promise(resolve=>server.close(resolve));server.closeAllConnections();if(chrome.exitCode===null&&chrome.signalCode===null)chrome.kill();await Promise.all([closed,chromeClosed]);await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error.stack);process.exitCode=1});
