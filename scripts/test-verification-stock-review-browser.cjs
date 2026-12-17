const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process'),esbuild=require('esbuild');
const source=fs.readFileSync('scripts/test-membership-browser.cjs','utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+'\nreturn connect;')(require),wait=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));
(async()=>{
 const bundle=await esbuild.build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {VerificationProgress,VerificationLink} from './src/components/rentals/VerificationProgress';createRoot(document.getElementById('root')).render(<><header>DB CINEMA</header>{location.search.includes('unrecorded-link')?<VerificationLink booking={{_id:'booking-fixture',status:'pending_verification',idVerifyStatus:'required',checkoutPaidAt:null}} compact/>:location.search.includes('closed-link')?<VerificationLink booking={{_id:'booking-fixture',status:'pending_verification',idVerifyStatus:'requires_input',checkoutPaidAt:Date.now()-1000,verificationWindowClosed:true}} compact/>:location.search.includes('expired-link')?<VerificationLink booking={{_id:'booking-fixture',status:'pending_verification',idVerifyStatus:'verified',checkoutPaidAt:Date.now()-1000,idVerifiedAt:Date.now()-91*86400000,requiresDroneLicence:true,droneLicenceStatus:'required'}} compact/>:<VerificationProgress bookingId="booking-fixture" checkoutSessionId="cs-fixture" presentation={location.search.includes("full-page")?"page":"embedded"} />}</>);`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,outdir:'/fixture',loader:{'.module.css':'local-css'},write:false,plugins:[{name:'fixture',setup(build){
  build.onResolve({filter:/^(convex\/react|next\/navigation|next\/link|@cvx\/_generated\/api|@\/components\/account\/AccountProvider|@\/components\/IdVerify|@\/lib\/pricing|@\/components\/SmartImage|@\/components\/icons|@\/components\/management\/ManagementShell|\.\/DroneLicence|\.\/VerificationReuseClaim|\.\/useVerificationRefresh)$/},args=>({path:args.path,namespace:'fixture'}));
  build.onLoad({filter:/.*/,namespace:'fixture'},args=>{const modules={
   'convex/react':`export const useQuery=ref=>ref==='progress'?window.fixtureBooking:undefined;export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,useQuery(query,args)]));export const useAction=ref=>async args=>{if(ref!=="card")return {};window.cardCalls??=[];window.cardCalls.push(args);return await new Promise(resolve=>{(window.cardReplies??=[]).push(resolve)})};`,
   'next/navigation':`export const useRouter=()=>({push(){},refresh(){}});`,
   'next/link':`import React from 'react';export default ({href,children,...props})=><a href={href} {...props}>{children}</a>;`,
   '@cvx/_generated/api':`export const api={laterHandoverAuthority:{renterAvailability:'laterHandoverAuthority.renterAvailability'},bookings:{verificationProgress:'progress'},checkout:{retrySavedCard:'card'}};`,
   '@/components/account/AccountProvider':`export const useAccount=()=>({token:location.search.includes("saved-card")?"fixture-token":null,me:null,loading:false});`,
   '@/components/IdVerify':`import React from 'react';export const IdVerify=()=> <button>Open verification</button>;`,
   '@/lib/pricing':`export const formatGbp=value=>'£'+value;`,
   '@/components/SmartImage':`import React from 'react';export const SmartImage=({className,alt})=><span className={className} role='img' aria-label={alt} style={{display:'block',background:'#3b3028'}}/>;`,
   '@/components/icons':`import React from 'react';export const IconCheck=()=>null,IconLock=()=>null;`,
   '@/components/management/ManagementShell':`import React from 'react';export const ManagementShell=({children,title,subtitle})=><main><h1>{title}</h1><p>{subtitle}</p>{children}</main>;`,
   './DroneLicence':`import React from 'react';export const DroneLicenceUpload=()=>null;`,
   './VerificationReuseClaim':`import React from 'react';export const VerificationReuseClaim=()=>null;`,
   './useVerificationRefresh':`export const useVerificationRefresh=()=>null;`};return {loader:'jsx',contents:modules[args.path],resolveDir:process.cwd()};});
 }}]});
 const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
 const css = bundle.outputFiles.find(file => file.path.endsWith('.css')).text;
 const listingTitle = 'SonyPXWFX9DocumentaryProductionAndCinemaCameraKitWithExtendedCinemaLensPackage';
 const start=Date.UTC(2030,0,1), verifiedPickup=Date.now()+86400000, base={_id:'booking-fixture',status:'pending_verification',verificationProvider:'didit',idVerifyStatus:'required',checkoutPaidAt:Date.now(),checkoutLocalStockStatus:'capacity_conflict',verificationWindowClosed:false,verificationAvailable:false,verificationSyncAvailable:false,depositHoldAmount:0,pickupTime:'10:00',lineItems:[{start,end:start+86400000,title:'Camera',qty:1,images:[],pickupTime:'10:00'}],verificationChecks:{identity:'waiting',selfie:'waiting',address:'waiting'}};
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(js)}if(req.url==='/fixture.css'){res.setHeader('content-type','text/css');return res.end(css)}res.setHeader('content-type','text/html');const booking=req.url.includes('saved-card') ? {...base,checkoutLocalStockStatus:'reserved',securityPolicyVersion:'2026-11-setup-intent-v1',savedCardStatus:'needs_setup',savedCardLimit:100,depositAmount:0,subtotal:150,total:150} : req.url.includes('verified-long-listing') ? { ...base, status: 'confirmed', idVerifyStatus: 'verified', idVerificationSource: 'didit', idVerifiedAt: Date.now()-86400000, paidConfirmedAt: Date.now()-1000, checkoutLocalStockStatus: 'reserved', verificationChecks: { identity: 'approved', selfie: 'approved', address: 'approved' }, subtotal: 150, total: 150, lineItems: [{ ...base.lineItems[0], start: verifiedPickup, end: verifiedPickup+86400000, title: listingTitle }] } : req.url.includes('incomplete-provider-approval')?{...base,checkoutLocalStockStatus:'reserved',verificationAvailable:true,verificationSyncAvailable:true,idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now()-86400000,verificationChecks:{identity:'approved',selfie:'approved',address:'review'},lineItems:[{...base.lineItems[0],start:verifiedPickup,end:verifiedPickup+86400000}]}:req.url.includes('reservation-sync')?{...base,checkoutLocalStockStatus:'reserved',verificationAvailable:req.url.includes('with-verification'),rentalManagerSyncPending:true}:req.url.includes('requested-step-blocked')?{...base,checkoutLocalStockStatus:'reserved',idVerifyStatus:'requires_input'}:req.url.includes('unrecorded-payment')?{...base,checkoutPaidAt:null,rentalManagerSyncPending:true}:req.url.includes('unknown-validity')?{...base,idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:null,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'}}:req.url.includes('existing')?{...base,idVerifyStatus:'processing',verificationAvailable:true,verificationSyncAvailable:true}:req.url.includes('uncertain-stock')?{...base,checkoutLocalStockStatus:'unknown'}:base;res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>*{box-sizing:border-box}body{margin:0}</style><body style="background:#111;color:white"><div id="root"></div><script>window.fixtureBooking=${JSON.stringify(booking)}</script><script src="/bundle.js"></script>`)});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-verification-review-ui-'));
 const chrome=spawn(process.env.DBC_CHROME_PATH||'/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${temporary}`],{stdio:'ignore',detached:true});let client;
 try{let port;for(let attempt=0;attempt<100;attempt++){try{port=fs.readFileSync(`${temporary}/DevToolsActivePort`,'utf8').split('\n')[0];break}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText?.includes('stock review')`);attempt++)await wait(100);
  const text=await client.evaluate('document.body.innerText');assert.match(text,/DB CINEMA/);assert.match(text,/Payment received — stock review/);assert.match(text,/not confirmed yet/);assert.doesNotMatch(text,/Open verification/);assert.match(text,/do not pay again/i);
  assert.match(text,/We couldn’t reserve all the equipment you requested/i,'Known capacity conflicts are explained as such');
  const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-verification-stock-review-fixture.png',Buffer.from(screenshot.data,'base64'));
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?uncertain-stock`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText?.includes('stock review')`);attempt++)await wait(100);
  const uncertain=await client.evaluate('document.body.innerText');
  assert.match(uncertain,/checking your equipment reservation/i);
  assert.doesNotMatch(uncertain,/couldn’t reserve all the equipment/i,'An uncertain reservation must not be presented as a proven stock conflict');
  assert.match(uncertain,/do not pay again/i);
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?existing`});for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText?.includes('Open verification')`);attempt++)await wait(100);assert.match(await client.evaluate('document.body.innerText'),/Open verification/,'An existing session remains usable');
  for (const withVerification of [false,true]) {
   const search = `?reservation-sync${withVerification?'&with-verification':''}`;
   await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/${search}`});
   for(let attempt=0;attempt<100&&!await client.evaluate(
     `location.search === ${JSON.stringify(search)} && document.body?.innerText?.includes('reservation syncing')`
   );attempt++)await wait(100);
   const syncing=await client.evaluate('document.body.innerText');
   assert.match(syncing,/payment is recorded/i);
   assert.match(syncing,/do not pay again/i);
   if (withVerification) {
    assert.match(syncing,/continue verification below/i);
    assert.match(syncing,/Open verification/i);
   } else {
    assert.doesNotMatch(syncing,/continue verification below|open verification/i,'The paid sync state cannot promise an unavailable verification action');
    assert.match(syncing,/verification will appear here when it’s available/i);
    const waitingState=await client.cmd('Page.captureScreenshot',{format:'png'});
    fs.writeFileSync('/tmp/dbc-verification-awaiting-reservation-390.png',Buffer.from(waitingState.data,'base64'));
   }
  }
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?requested-step-blocked`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Rental verification"] h2')`);attempt++)await wait(100);
  const requestedStepBlocked=await client.evaluate('document.body.innerText');
  assert.match(requestedStepBlocked,/requested verification steps will appear here/i);
  assert.doesNotMatch(requestedStepBlocked,/follow Didit’s instructions below|open verification/i);
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?expired-link`});for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText?.includes('Verification expired')`);attempt++)await wait(100);assert.equal(await client.evaluate(`document.querySelector('a[href="/account/verification/booking-fixture"]')?.textContent.includes('Verification expired')`),true,'Expired identity approval is clear even when a drone licence also needs attention');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?unknown-validity`});for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText?.includes('Pickup verification needs checking')`);attempt++)await wait(100);const unknownText=await client.evaluate('document.body.innerText');assert.match(unknownText,/cannot confirm that your verification covers pickup/i);assert.doesNotMatch(unknownText,/cannot confirm the pickup time/i,'A known pickup time is not blamed for missing verification validity');assert.match(unknownText,/rental remains unconfirmed/i);
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?incomplete-provider-approval`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Rental verification"] h2')`);attempt++)await wait(100);
  const incompleteApproval=await client.evaluate('document.body.innerText');
  assert.match(incompleteApproval,/Verification needs a team check/i,'A legacy verified flag cannot claim a complete Didit approval');
  assert.match(incompleteApproval,/couldn’t confirm every verification check/i);
  assert.doesNotMatch(incompleteApproval,/Didit approved|Didit has approved|Open verification/i);
  for (const [width, layout] of [[390,"embedded"],[1280,"full-page"]]) {
    await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?unrecorded-payment&${layout}`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Rental verification"] h2')`);attempt++)await wait(100);
    const unrecorded=await client.evaluate('document.body.innerText');
    assert.match(unrecorded,/payment hasn’t been confirmed/i,'Without a valid paid timestamp, show the uncertainty and how to get help');
    assert.doesNotMatch(unrecorded,/payment received|payment is recorded|continue verification below|open verification/i,'A pending legacy row cannot claim payment or offer verification before payment is verified');
    assert(await client.evaluate(`[...document.querySelectorAll('a[href="/account?rental=booking-fixture#chat"]')].some(link=>link.textContent.trim()==='Message the team')`),'The renter can open the same booking’s chat for help');
  }
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?unrecorded-link`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('a')`);attempt++)await wait(100);
  const paymentLink=await client.evaluate(`({href:document.querySelector('a')?.getAttribute('href'),label:document.querySelector('a')?.textContent})`);
  assert.equal(paymentLink.href,'/account/verification/booking-fixture');
  assert.match(paymentLink.label,/payment needs checking.*view status/i,'Pending rental without confirmed payment should not tell the renter to open an upload');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?closed-link`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('a')`);attempt++)await wait(100);
  const closedLink=await client.evaluate(`({href:document.querySelector('a')?.getAttribute('href'),label:document.querySelector('a')?.textContent})`);
  assert.equal(closedLink.href,'/account/verification/booking-fixture');
  assert.match(closedLink.label,/verification window passed.*view status/i,'An ended window links to the read-only status without instructing a now-impossible upload');
  for (const width of [320, 390, 768]) {
    await client.cmd('Emulation.setDeviceMetricsOverride', { width, height: 844, mobile: width < 768, deviceScaleFactor: 1 });
    await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?verified-long-listing&full-page` });
    const summary = '[aria-label="Your rental summary"]';
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector(${JSON.stringify(summary)})`); attempt++) await wait(50);
    await client.evaluate(`Promise.all(document.getAnimations().map(animation => animation.finished))`);
    const layout = await client.evaluate(`(() => {
      const summary = document.querySelector('[aria-label="Your rental summary"]');
      summary.scrollIntoView({ block: 'center', behavior: 'instant' });
      const item = summary.querySelector('h3');
      const text = document.createRange();
      text.selectNodeContents(item);
      const body = document.body.innerText;
      return { title: item.textContent.trim(), approved: body.includes('Your identity and address checks are complete.'),
        misleadingAction: /Verification is unavailable|card hold below|Open verification/i.test(body),
        href: summary.querySelector('a').getAttribute('href'), pageWidth: document.documentElement.scrollWidth,
        panelRight: summary.getBoundingClientRect().right, textRight: text.getBoundingClientRect().right };
    })()`);
    const shot = await client.cmd('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(`/tmp/dbc-verified-checkout-long-listing-${width}.png`, Buffer.from(shot.data, 'base64'));
    assert.equal(layout.title, listingTitle);
    assert.equal(layout.approved, true, 'An already verified renter sees the approval state');
    assert.equal(layout.misleadingAction, false, 'A verified receipt does not ask the renter to verify again or check a nonexistent card hold');
    assert.equal(layout.href, '/account?rental=booking-fixture&view=rental', 'The renter can open the same booking');
    assert(layout.pageWidth <= width && layout.textRight < layout.panelRight, `Long listing name stays inside the verified receipt at ${width}px: ${JSON.stringify(layout)}`);
  }
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?saved-card&full-page`});
  const card = `document.querySelector('[aria-label="Rental saved-card setup"]')`;
  const cardButton = `${card}?.querySelector('button')`;
  const cardBusy = `(${cardButton})?.getAttribute('aria-disabled') === 'true'`;
  for(let attempt=0;attempt<100&&!await client.evaluate(`!!(${cardButton})`);attempt++)await wait(50);
  assert(await client.evaluate(`!!(${cardButton})`));
  await client.evaluate(`(() => {
    const nativeTimeout=window.setTimeout.bind(window);
    window.setTimeout=(callback,delay,...args)=>delay===45000
      ? nativeTimeout(callback,1000,...args)
      : nativeTimeout(callback,delay,...args);
    (${cardButton}).click();
  })()`);
  for(let attempt=0;attempt<100&&!await client.evaluate(cardBusy);attempt++)await wait(25);
  assert(await client.evaluate(cardBusy),'The original card check is marked busy');
  for(let attempt=0;attempt<100&&!await client.evaluate(`(${cardButton})?.textContent === 'Refresh card status'`);attempt++)await wait(50);
  assert.match(await client.evaluate(`${card}?.innerText`),/original card check is still pending/i);
  assert.equal(await client.evaluate(cardBusy),false);
  await client.evaluate(`(${cardButton}).click()`);
  assert.deepEqual(await client.evaluate('window.cardCalls'),[{token:'fixture-token',bookingId:'booking-fixture'}],
    'Refreshing a stalled check must not start a second payment action');
  await client.evaluate('window.cardReplies[0]()');
  for(let attempt=0;attempt<100&&!await client.evaluate(`${card}?.innerText.includes('Check finished')`);attempt++)await wait(50);
  assert.match(await client.evaluate(`${card}?.innerText`),/Check finished/i);
  assert.doesNotMatch(await client.evaluate(`${card}?.innerText`),/Checkout card saved/i,'Only updated booking evidence can confirm setup');
  console.log('PASS actual verification UI: stock review, existing sessions and the verified receipt at 320px, 390px and 768px.');
 }finally{if(client){try{await Promise.race([client.cmd('Browser.close'),wait(2000)])}catch{}client.close()}if(chrome.exitCode===null){try{process.kill(-chrome.pid,'SIGTERM')}catch{}await Promise.race([new Promise(resolve=>chrome.once('exit',resolve)),wait(2000)])}try{process.kill(-chrome.pid,'SIGKILL')}catch{}await new Promise(resolve=>server.close(resolve));await fs.promises.rm(temporary,{recursive:true,force:true,maxRetries:20,retryDelay:200});}
})().catch(error=>{console.error(error);process.exitCode=1});
