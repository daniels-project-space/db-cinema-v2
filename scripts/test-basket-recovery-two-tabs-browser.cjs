const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process'),esbuild=require('esbuild');
const h=require('./lib/rentalTestHarness.cjs');
const recovery=h.load('convex/checkoutRecovery.ts'),ctx={db:h.db};
const account=h.put('accounts',{email:'two-tabs@example.invalid'});
h.put('sessions',{token:'fixture',accountId:account._id,expiresAt:Date.now()+86400000});
const listing=h.put('listings',{title:'Camera',active:true,pricing:{daily:50}});
const startDay=Math.floor(Date.now()/86400000)*86400000+90*86400000;
const startDate=new Date(startDay).toISOString().slice(0,10),nextDate=new Date(startDay+86400000).toISOString().slice(0,10),endDate=new Date(startDay+2*86400000).toISOString().slice(0,10);
const initial=[{listingId:listing._id,qty:1,start:startDay,end:startDay+2*86400000,pickupTime:'10:00',returnTime:'12:00'}];
const source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient'))+';return connect;')(require),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const root=path.resolve(__dirname,'..');
 await recovery.sync.handler(ctx,{token:'fixture',lines:initial,emailFollowupConsent:true});
 const entry=`import React from 'react';import{createRoot}from'react-dom/client';import{CartProvider,useCart}from'./src/components/cart/CartProvider';import{BasketRecoveryConsent}from'./src/components/cart/BasketRecoveryConsent';function Probe(){window.cart=useCart();return <BasketRecoveryConsent/>}createRoot(document.getElementById('root')).render(<CartProvider><Probe/></CartProvider>);`;
 const bundle=await esbuild.build({stdin:{contents:entry,resolveDir:root,loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',banner:{js:"var process={env:{NODE_ENV:'development',NEXT_PUBLIC_CONVEX_URL:'https://fixture.convex.cloud',NEXT_PUBLIC_CONVEX_SITE_URL:'https://fixture.convex.site'}};"},plugins:[{name:'fixtures',setup(build){
  build.onResolve({filter:/^(convex\/react|next\/link|@cvx\/_generated\/api|@\/components\/account\/AccountProvider|@\/lib\/session|@\/lib\/dates)$/},args=>({path:args.path,namespace:'fixture'}));
  build.onLoad({filter:/.*/,namespace:'fixture'},args=>({loader:'jsx',resolveDir:root,contents:
   args.path==='convex/react'?`import{useCallback,useEffect,useState}from'react';window.calls=[];window.frozen=false;export function useQuery(ref,args){const[value,setValue]=useState(undefined);useEffect(()=>{if(ref!=='checkoutRecovery.mine'||args==='skip')return;let alive=true;const poll=async()=>{if(window.frozen)return;try{const result=await fetch('/state').then(r=>r.json());if(alive)setValue(previous=>JSON.stringify(previous)===JSON.stringify(result)?previous:result)}catch{}};poll();const timer=setInterval(poll,100);return()=>{alive=false;clearInterval(timer)}},[ref,args==='skip']);return ref==='catalog.listingsByIds'?[]:value}export function useQueries(requests){const request=requests.recovery;const recovery=useQuery(request?.query,request?.args??'skip');return request?{recovery}:{}}export const useAction=()=>async()=>({});export const useConvex=()=>({query:async()=>[]});export function useMutation(ref){return useCallback(async args=>{if(ref!=='checkoutRecovery.sync')return null;window.calls.push(args);if(window.holdNext){window.holdNext=false;await new Promise(resolve=>window.releaseHeld=resolve)}const response=await fetch('/sync',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)});const result=await response.json();if(!response.ok)throw Error(result.error);return result.value},[ref])}`:
   args.path==='next/link'?`import React from'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}`:
   args.path==='@cvx/_generated/api'?`export const api=new Proxy({}, {get:(_,group)=>new Proxy({}, {get:(_,name)=>String(group)+'.'+String(name)})});`:
   args.path==='@/components/account/AccountProvider'?`const account={token:'fixture',me:{_id:${JSON.stringify(account._id)}}};export const useAccount=()=>account;`:
   args.path==='@/lib/session'?`export const getSessionId=()=>'fixture';export const getCheckoutRecoverySessionId=()=>'fixture-checkout-session';`:
   `export const dayMs=v=>Date.parse(v+'T00:00:00Z');export const rentalDayMs=v=>Date.parse(String(v).slice(0,10)+'T00:00:00Z');export const daysInclusive=(a,b)=>Math.round((dayMs(b)-dayMs(a))/86400000)+1;`}));
 }}]});
 const server=http.createServer(async(req,res)=>{try{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].text)}if(req.url==='/state'){res.setHeader('content-type','application/json');return res.end(JSON.stringify(await recovery.mine.handler(ctx,{token:'fixture'})))}if(req.url==='/sync'){let body='';for await(const chunk of req)body+=chunk;const value=await recovery.sync.handler(ctx,JSON.parse(body));res.setHeader('content-type','application/json');return res.end(JSON.stringify({value}))}res.end('<div id="root"></div><script>window.addEventListener("error",event=>window.fixtureError=event.message)</script><script src="/bundle.js"></script>')}catch(error){res.statusCode=400;res.setHeader('content-type','application/json');res.end(JSON.stringify({error:String(error.message)}))}});
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-recovery-tabs-')),chrome=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore'});let first,second;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${profile}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;
  first=await connect();second=await connect();for(const tab of [first,second]){await tab.cmd('Page.enable');await tab.cmd('Runtime.enable');}
  const url=`http://127.0.0.1:${server.address().port}/`;await first.cmd('Page.navigate',{url});
  const item={key:'one',listingId:listing._id,slug:'camera',title:'Camera',heroImage:null,start:startDate,end:endDate,pickupTime:'10:00',returnTime:'12:00',days:3,perDay:50,total:150,deposit:0};
  await first.evaluate(`localStorage.setItem('dbc_cart_v1',${JSON.stringify(JSON.stringify([item]))})`);await first.cmd('Page.reload');await second.cmd('Page.navigate',{url});
  const until=async(tab,expression,label)=>{for(let attempt=0;attempt<120;attempt++){if(await tab.evaluate(expression))return;await wait(50)}throw Error(`${label}: ${JSON.stringify(await tab.evaluate('({error:window.fixtureError,hydrated:window.cart?.hydrated,items:window.cart?.items.length})'))}`)};
  for(const tab of [first,second]){await until(tab,'!!window.cart?.hydrated && window.cart.items.length===1','cart not ready');await until(tab,`document.querySelector('[data-testid="basket-reminder-consent"]')?.checked`,'initial consent not loaded')}
  await second.evaluate('window.frozen=true;window.holdNext=true');
  await second.evaluate(`window.cart.updateDates(window.cart.items[0].key,${JSON.stringify(startDate)},${JSON.stringify(endDate)},150,'10:00','14:00')`);
  try{await until(second,`typeof window.releaseHeld==='function'`,'old tab save not held')}catch(error){throw Error(`${error.message}: ${JSON.stringify(await second.evaluate('({calls:window.calls,cart:window.cart,html:document.body.innerText})'))}`)}
  await until(first,`window.cart?.items[0]?.returnTime==='14:00'`,'newer basket edit did not reach the other tab');
  await first.evaluate(`window.cart.updateDates(window.cart.items[0].key,${JSON.stringify(startDate)},${JSON.stringify(endDate)},150,'10:00','13:00')`);
  for(let attempt=0;attempt<100&&(await recovery.mine.handler(ctx,{token:'fixture'})).lines[0].returnTime!=='13:00';attempt++)await wait(50);
  assert.equal((await recovery.mine.handler(ctx,{token:'fixture'})).lines[0].returnTime,'13:00','first tab saved newer edit');
  await second.evaluate('window.releaseHeld();window.frozen=false');
  await until(second,`!!Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Save this basket and enable reminders')`,'stale tab did not show conflict');
  assert.equal((await recovery.mine.handler(ctx,{token:'fixture'})).lines[0].returnTime,'13:00','stale save did not overwrite the newer basket');
  await second.evaluate(`window.cart.updateDates(window.cart.items[0].key,${JSON.stringify(startDate)},${JSON.stringify(endDate)},150,'10:00','14:00')`);
  await until(second,`!!Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Save this basket and enable reminders')`,'explicit basket edit lost the conflict action');
  await wait(300);await second.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Save this basket and enable reminders').click()`);
  for(let attempt=0;attempt<100&&(await recovery.mine.handler(ctx,{token:'fixture'})).lines[0].returnTime!=='14:00';attempt++)await wait(50);
  assert.equal((await recovery.mine.handler(ctx,{token:'fixture'})).lines[0].returnTime,'14:00',`deliberate resolution updates the basket: ${JSON.stringify(await second.evaluate('({calls:window.calls,html:document.body.innerText})'))}`);
  await until(second,`document.querySelector('[data-testid="basket-reminder-consent"]')?.checked`,'resolved consent not shown');
  await second.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]').click()`);
  for(let attempt=0;attempt<100&&(await recovery.mine.handler(ctx,{token:'fixture'})).emailFollowupConsentAt;attempt++)await wait(50);
  assert.equal((await recovery.mine.handler(ctx,{token:'fixture'})).emailFollowupConsentAt,undefined,'explicit opt-out stops reminders');
  await until(second,`!document.querySelector('[data-testid="basket-reminder-consent"]')?.checked`,'opt-out not reflected');
  await wait(500);
  await second.evaluate(`window.frozen=true;window.holdNext=true;window.releaseHeld=undefined;document.querySelector('[data-testid="basket-reminder-consent"]').click()`);
  await until(second,`typeof window.releaseHeld==='function'`,'new opt-in not held');
  await second.evaluate(`window.releaseHeld()`);
  for(let attempt=0;attempt<100&&!(await recovery.mine.handler(ctx,{token:'fixture'})).emailFollowupConsentAt;attempt++)await wait(50);
  assert.ok((await recovery.mine.handler(ctx,{token:'fixture'})).emailFollowupConsentAt,`opt-in committed before the stale client sees it: ${JSON.stringify(await second.evaluate('({calls:window.calls,html:document.body.innerText})'))}`);
  await second.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]').click()`);await wait(400);
  assert.equal((await recovery.mine.handler(ctx,{token:'fixture'})).emailFollowupConsentAt,undefined,'explicit opt-out wins even if an earlier opt-in committed first');
  await second.evaluate('window.frozen=false');await wait(500);
  await second.evaluate(`window.frozen=true;window.holdNext=true;window.releaseHeld=undefined;document.querySelector('[data-testid="basket-reminder-consent"]').click()`);
  await until(second,`typeof window.releaseHeld==='function'`,'second opt-in not held');
  const beforeStop=(await recovery.mine.handler(ctx,{token:'fixture'})).consentRevision??0;
  await second.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]').click()`);
  for(let attempt=0;attempt<100&&((await recovery.mine.handler(ctx,{token:'fixture'})).consentRevision??0)===beforeStop;attempt++)await wait(50);
  assert.ok(((await recovery.mine.handler(ctx,{token:'fixture'})).consentRevision??0)>beforeStop,'early opt-out records a consent fence');
  await second.evaluate('window.releaseHeld()');await wait(400);
  assert.equal((await recovery.mine.handler(ctx,{token:'fixture'})).emailFollowupConsentAt,undefined,'late opt-in cannot undo an earlier opt-out');
  await second.evaluate('window.frozen=false');await wait(500);
  await second.evaluate(`window.frozen=true;window.holdNext=true;window.releaseHeld=undefined;document.querySelector('[data-testid="basket-reminder-consent"]').click()`);
  await until(second,`typeof window.releaseHeld==='function'`,'opt-in before basket edit not held');
  const beforeEdit=(await recovery.mine.handler(ctx,{token:'fixture'})).consentRevision??0;
  await second.evaluate(`window.cart.updateDates(window.cart.items[0].key,${JSON.stringify(nextDate)},${JSON.stringify(endDate)},100,'10:00','14:00')`);
  for(let attempt=0;attempt<100&&((await recovery.mine.handler(ctx,{token:'fixture'})).consentRevision??0)===beforeEdit;attempt++)await wait(50);
  assert.ok(((await recovery.mine.handler(ctx,{token:'fixture'})).consentRevision??0)>beforeEdit,'material edit fences pending consent at the real handler');
  await second.evaluate('window.releaseHeld()');await wait(400);
  assert.equal((await recovery.mine.handler(ctx,{token:'fixture'})).emailFollowupConsentAt,undefined,'pending opt-in does not extend to the changed basket');
  assert.equal(await second.evaluate(`document.querySelector('[data-testid="basket-reminder-consent"]').checked`),false);
  console.log('PASS two real tabs, real recovery handlers: stale update rejected, conflict requires explicit resolution, opt-out reaches authoritative state.');
 }finally{for(const tab of [first,second])try{tab?.close()}catch{}server.closeAllConnections();await new Promise(resolve=>server.close(resolve));if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));chrome.kill();await done}await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error.stack??error);process.exitCode=1});
