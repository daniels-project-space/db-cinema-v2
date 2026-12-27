const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path'),esbuild=require('esbuild'),postcss=require('postcss');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+';return connect;')(require),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
(async()=>{
 const bundle=await esbuild.build({stdin:{contents:`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {VerificationProgress,VerificationBar} from './src/components/rentals/VerificationProgress';import {RentalVerificationSummary} from './src/components/rentals/RentalVerificationSummary';import {BookingTile} from './src/components/account/BookingTile';import {IdVerify} from './src/components/IdVerify';const admin=location.search.includes('admin');function OpeningFixture(){const start=location.search.includes('replacement')?'rejected':location.search.includes('expired')?'requires_input':'required';const initialNote=start==='rejected'?'We could not complete the verification. You can retry the unsuccessful steps or contact the team from your rental conversation.':start==='requires_input'?'Your photo ID has expired. Upload a current ID to continue verification.':null;const [state,setState]=useState({status:start,note:initialNote});window.setVerificationOutcome=(status,note=null)=>setState({status,note});return <IdVerify bookingId="booking-fixture" status={state.status} note={state.note} uploadAttemptKey={state.status==='requires_input'?state.note:undefined}/>;}function TileFixture(){const [booking,setBooking]=useState(window.fixtureBooking);window.changeStatus=status=>setBooking(current=>({...current,laterPickupStatus:status}));return <main style={{maxWidth:900,margin:'auto'}}><BookingTile booking={booking} token="synthetic-token" featured={location.search.includes('featured')}/></main>}createRoot(document.getElementById('root')).render(<><header>DB CINEMA · Synthetic verification fixture</header>{location.search.includes('opening-race')?<OpeningFixture/>:location.search.includes('tile')?<TileFixture/>:location.search.includes('summary')?<main style={{maxWidth:admin?360:1000,margin:'auto'}}><RentalVerificationSummary bookingId="booking-fixture" token="synthetic-token" admin={admin}/></main>:location.search.includes('compact')?<VerificationBar booking={window.fixtureBooking} compact/>:<VerificationProgress bookingId="booking-fixture" presentation={location.search.includes("page") ? "page" : "embedded"} />}</>);`,resolveDir:root,loader:'tsx'},bundle:true,write:false,outdir:'out',platform:'browser',format:'iife',define:{'process.env':'{}'},jsx:'automatic',loader:{'.css':'local-css'},plugins:[{name:'fixture',setup(build){
  build.onResolve({filter:/^@\/components\/IdVerify$/},()=>({path:path.join(root,'src/components/IdVerify.tsx')}));
  build.onResolve({filter:/^@\/lib\/didit(Embed|RenterError)$/},args=>({path:path.join(root,'src',args.path.slice(2)+'.ts')}));
  build.onResolve({filter:/^@\/lib\/(bookingDisplay|rentalPresentation)$/},args=>({path:path.join(root,'src',args.path.slice(2)+'.ts')}));
  build.onResolve({filter:/^@\/components\/account\/BookingProgress$/},()=>({path:path.join(root,'src/components/account/BookingProgress.tsx')}));
  build.onResolve({filter:/^@\/components\/(account\/(BookingReview|StatusPill|CancelButton|PickupHold|HoldRenewal|LateFeeApproval|AuthenticatedBookingDownload)|rentals\/(RentalKit|RentalAdditionApproval))$/},args=>({path:args.path,namespace:'tilefixture'}));
  build.onLoad({filter:/.*/,namespace:'tilefixture'},args=>({loader:'jsx',resolveDir:root,contents:`import React from 'react';export const BookingReview=()=>null,StatusPill=()=> <span>On hire</span>,CancelButton=()=>null,PickupHold=()=>null,HoldRenewal=()=>null,LateFeeApproval=()=>null,AuthenticatedBookingDownload=()=>null,RentalKit=()=> <span>Synthetic equipment</span>,RentalAdditionApproval=()=>null;`}));
  build.onResolve({filter:/^(convex\/react|next\/navigation|next\/link|@cvx\/_generated\/api|@\/components\/account\/AccountProvider|@\/lib\/pricing|@\/components\/SmartImage|@\/components\/icons|@\/components\/management\/ManagementShell|\.\/DroneLicence|\.\/VerificationReuseClaim|\.\/useVerificationRefresh)$/},args=>({path:args.path,namespace:'fixture'}));
  build.onLoad({filter:/.*/,namespace:'fixture'},args=>{const modules={
   'convex/react':`export const useQuery=(ref,args)=>args==='skip'?undefined:ref==='laterHandoverAuthority.renterAvailability'?window.fixtureEligible:String(ref).startsWith('rentalExtensions.')?undefined:window.fixtureBooking;export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,useQuery(query,args)]));export const useAction=ref=>async args=>{window.actionCalls.push({ref,args});if(location.search.includes('opening-race'))return new Promise(resolve=>{window.finishVerificationOpening=()=>resolve({url:'https://verify.didit.me/fixture-session'})});if(ref==='checkout.cancelUnpaidByCustomer'){if(window.holdCancellation)return new Promise(resolve=>{window.finishCancellation=resolve});return window.cancelReceipt;}if(window.fixturePending)throw Error('Your verification link is being checked. Please do not start another.');if(location.search.includes('missing-link'))throw Error('The existing verification link is unavailable. Contact the team from your rental conversation.');if(window.fixtureFailure)throw Error('synthetic outage');return {updated:true,url:null}};export const useMutation=useAction;`,
   'next/navigation':`export const useRouter=()=>({push(){},refresh(){}});export const useSearchParams=()=>new URLSearchParams(location.search);`,
   'next/link':`import React from 'react';export default ({href,children,...props})=><a href={href} {...props}>{children}</a>;`,
   '@cvx/_generated/api':`const path=a=>new Proxy({}, {get:(_,b)=>a+'.'+String(b)});export const api=new Proxy({}, {get:(_,a)=>path(String(a))});`,
   '@/components/account/AccountProvider':`export const useAccount=()=>({token:window.fixtureAuth?'synthetic-token':null,me:window.fixtureAuth?{name:'Fixture renter'}:null,loading:false});`,
   '@/lib/pricing':`export const formatGbp=value=>'£'+value;`,
   '@/components/SmartImage':`import React from 'react';export const SmartImage=()=>null;`,
   '@/components/icons':`import React from 'react';export const IconCheck=()=>null,IconLock=()=>null;`,
   '@/components/management/ManagementShell':`import React from 'react';export const ManagementShell=({title,subtitle,children})=><main><h1 data-testid="verification-page-title">{title}</h1><p>{subtitle}</p>{children}</main>;`,
   './DroneLicence':`import React from 'react';export const DroneLicenceUpload=()=>null;`,
   './VerificationReuseClaim':`import React from 'react';export const VerificationReuseClaim=()=>null;`,
   './useVerificationRefresh':`export const useVerificationRefresh=()=>null;`};return {loader:'jsx',contents:modules[args.path],resolveDir:root};});
 }}]});
 const css=await postcss([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
 const js=bundle.outputFiles.find(file=>file.path.endsWith('.js')).text,moduleCss=bundle.outputFiles.filter(file=>file.path.endsWith('.css')).map(file=>file.text).join('\n');
 const now=Date.now(),booking={_id:'booking-fixture',status:'active',total:120,subtotal:120,depositAmount:0,verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:now-86400000,checkoutPaidAt:now-86400000,paidConfirmedAt:now-86400000,verificationAvailable:false,verificationSyncAvailable:false,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},lineItems:[{title:'Synthetic camera',images:[],qty:1,start:now+86400000,end:now+172800000,pickupTime:'10:00'}]};
 const server=http.createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(js)}if(req.url==='/style.css'){res.setHeader('content-type','text/css');return res.end(css.css+'\n'+moduleCss)}res.setHeader('content-type','text/html');res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="margin:0;background:#101112;color:white;font:14px Arial"><div id="root"></div><script>window.fixtureBooking=${JSON.stringify(booking)};if(location.search.includes('unpaid'))window.fixtureBooking.status='pending_payment';if(location.search.includes('paid-pending'))Object.assign(window.fixtureBooking,{status:'pending_verification',idVerifyStatus:'required',paidConfirmedAt:null});if(location.search.includes('incomplete-checks'))Object.assign(window.fixtureBooking,{status:'confirmed',verificationChecks:{identity:'approved',selfie:'approved',address:'review'}});if(location.search.includes('committed'))window.fixtureBooking.canCancelUnpaidCheckout=false;if(location.search.includes('needs'))window.fixtureBooking.laterPickupStatus='needs_verification';if(location.search.includes('unknown'))window.fixtureBooking.laterPickupStatus='unknown';if(location.search.includes('providercheck')){window.fixtureBooking.diditProviderPendingRevision=7;window.fixtureBooking.verificationChecks=null}window.fixtureAuth=!location.search.includes('unauth');window.fixtureEligible=!location.search.includes('ineligible');window.fixtureFailure=location.search.includes('failure');window.fixturePending=location.search.includes('pending');window.actionCalls=[]</script><script src="/bundle.js"></script>`)});
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-renewal-browser-')),chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: '/opt/google/chrome/chrome' })).chrome;let client;
 try{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));let port;for(let attempt=0;attempt<100;attempt++){try{port=global.__dbcLaunch0.port;break}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');
  const base=`http://127.0.0.1:${server.address().port}/`;
  // The synthetic provider is reachable through this fixture even when the
  // browser runs on loopback alone and reports no system network connection.
  await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(navigator,'onLine',{configurable:true,value:true})"});
  if(process.env.DBC_DIDIT_EXISTING_LINK_ONLY!=='1'){
    // Keep the entire check provider-free, including the rendered iframe.
    await client.cmd('Network.enable');
    await client.cmd('Network.setBlockedURLs',{urls:['https://verify.didit.me/*']});
    const waitFor = async predicate => {
      for(let attempt=0;attempt<80;attempt++){
        if(await client.evaluate(predicate))return true;
        await wait(50);
      }
      return false;
    };
    for(const [width,mode,nextStatus] of [[320,'new','processing'],[390,'replacement','requires_input'],[1280,'expired','requires_input'],[1280,'review','manual_review'],[390,'superseded','requires_input']]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await client.cmd('Page.navigate',{url:base+'?opening-race&'+mode});
      assert(await waitFor(`location.search.includes('${mode}') && !!document.querySelector('button')`));
      await client.evaluate("document.querySelector('button').click()");
      assert(await waitFor("typeof window.finishVerificationOpening === 'function'"));
      const superseded = mode === 'superseded';
      const nextNote = superseded ? 'The verification link expired. Start a new check before handover.' :
        nextStatus === 'requires_input' ? 'Upload the requested document.' : null;
      await client.evaluate(`window.setVerificationOutcome('${nextStatus}', ${JSON.stringify(nextNote)})`);
      await wait(180);
      if(mode==='review')assert.match(await client.evaluate('document.body.innerText'),/verification needs review/i);
      else assert.equal(await client.evaluate("document.querySelector('button').textContent"),superseded?'Restart verification':'Opening…','Only expected opening progress preserves the request');
      await client.evaluate('window.finishVerificationOpening()');
      if(mode==='review'||superseded){
        await wait(300);
        assert.equal(await client.evaluate("document.querySelectorAll('iframe').length"),0,'Review or a new restart requirement blocks a delayed verification URL');
        continue;
      }
      assert(await waitFor("!!document.querySelector('iframe')"),'The authorized URL opens without a second click');
      assert.match(await client.evaluate("document.querySelector('iframe').src"),/fixture-session[?]sdk_presentation=embedded$/);
      assert.equal(await client.evaluate('window.actionCalls.length'),1);
      assert.equal(await client.evaluate("document.querySelector('[data-testid=didit-mobile-standalone]').href"),'https://verify.didit.me/fixture-session');
      fs.writeFileSync(`/tmp/dbc-didit-opening-race-${mode}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    console.log('PASS Didit opening races across phone and desktop: first attempt, replacement, expired document and manual-review fence.');
    if(process.env.DBC_DIDIT_OPENING_RACE_ONLY==='1')return;
  }
  if(process.env.DBC_DIDIT_EXISTING_LINK_ONLY==='1'){
    for(const width of [320,1280]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await client.cmd('Page.navigate',{url:base+'?page&needs&missing-link'});
      const start=`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Continue verification')`;
      for(let i=0;i<80&&!await client.evaluate(`!!(${start})`);i++)await wait(30);
      await client.evaluate(`(${start}).click()`);
      for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[role="alert"]')`);i++)await wait(30);
      const result=await client.evaluate(`(()=>{
        const alert=document.querySelector('[role="alert"]'),link=alert.querySelector('a');
        return {message:alert.innerText,link:link.getAttribute('href'),height:link.getBoundingClientRect().height,overflow:document.documentElement.scrollWidth>innerWidth};
      })()`);
      assert.match(result.message,/Your existing verification link is unavailable/i);
      assert.doesNotMatch(result.message,/Try again|No new payment/i);
      assert.equal(result.link,'/account?rental=booking-fixture#chat');
      assert(result.height>=44&&!result.overflow);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Try again')`),false);
      await client.evaluate(`document.querySelector('[role="alert"]').scrollIntoView({block:'center'})`);
      await wait(450);
      fs.writeFileSync(`/tmp/dbc-renter-existing-verification-link-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    console.log('PASS renter verification existing-link recovery uses the rental chat at 320px and 1280px.');return;
  }
  for (const [query, expected, canContinue] of [
    ['?page&needs', 'Later pickup needs verification', true],
    ['?page&ineligible&needs', 'Later pickup needs verification', false],
    ['?page&unknown', 'Handover verification needs checking', false],
    ['?page&ineligible&unknown', 'Handover verification needs checking', false],
  ]) {
    await client.cmd('Emulation.setDeviceMetricsOverride', { width: 390, height: 900, deviceScaleFactor: 1, mobile: true });
    await client.cmd('Page.navigate', { url: base + query });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`location.search===${JSON.stringify(query)} && !!document.querySelector('[data-testid="verification-page-title"]')`); attempt++) await wait(50);
    const state = await client.evaluate(`({
      title: document.querySelector('[data-testid="verification-page-title"]')?.innerText,
      step: document.querySelector('[aria-label="Verification progress"] li:last-child')?.innerText,
      text: document.body.innerText,
      width: document.documentElement.scrollWidth,
      calls: window.actionCalls,
    })`);
    if (query === '?page&needs' || query === '?page&ineligible&unknown') {
      await wait(450);
      fs.writeFileSync(`/tmp/dbc-later-pickup-page-${query.includes('unknown') ? 'unknown' : 'needs'}-390.png`, Buffer.from((await client.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    assert(state.width <= 390, JSON.stringify(state));
    assert.match(state.text, /DB CINEMA · Synthetic verification fixture/);
    assert.match(state.step ?? "", /Verification needed|Needs checking/, JSON.stringify(state));
    assert.equal(state.title, expected, JSON.stringify(state));
    assert.match(state.text, /Review\s+(?:complete\s+)?Approved/i, 'original Didit approval remains visible');
    assert.equal(state.text.includes('Continue verification'), canContinue, 'a mobile action requires agreement with the later handover state');
    assert.deepEqual(state.calls, [], 'reading verification progress never starts a check');
  }
  for(const width of [320,1280])for(const view of ['', 'summary', 'tile']){const query=`?providercheck&ineligible&${view}`;await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});await client.cmd('Page.navigate',{url:base+query});for(let attempt=0;attempt<100&&!await client.evaluate(`location.search===${JSON.stringify(query)} && document.body?.innerText?.includes('DB CINEMA')`);attempt++)await wait(50);await wait(400);const state=await client.evaluate(`({text:document.body.innerText,width:document.documentElement.scrollWidth})`);assert(state.width<=width,JSON.stringify(state));assert.doesNotMatch(state.text,/Your documents are approved|Didit approved — booking finalizing|ID \+ address verified|View approved verification/i);if(!view)assert.match(state.text,/Verification is being checked/);fs.writeFileSync(`/tmp/dbc-provider-check-${view||'progress'}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true})).data,'base64'))}
  for(const width of [320,390,1280]){await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});await client.cmd('Page.navigate',{url:base});for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText?.includes('Complete a new check before your later pickup')`);attempt++)await wait(100);await wait(450);const state=await client.evaluate(`({text:document.body.innerText,width:document.documentElement.scrollWidth,font:getComputedStyle(document.body).fontFamily,url:location.href,last:document.querySelector('[aria-label="Verification progress"] li:last-child')?.innerText})`);assert.match(state.text,/DB CINEMA · Synthetic verification fixture/);assert.equal((state.text.match(/Complete a new check before your later pickup/g)||[]).length,1);assert.match(state.last,/Later pickup\s+Verification needed/);assert.doesNotMatch(state.last,/All set|complete/i);assert.doesNotMatch(state.text,/Verification is unavailable right now/);assert.match(state.text,/Continue verification/);assert(state.width<=width,JSON.stringify(state));assert(state.url.startsWith('http://127.0.0.1:'));assert(state.font);fs.writeFileSync(`/tmp/dbc-later-handover-fixture-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true})).data,'base64'));}
  await client.evaluate(`Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('Continue verification')).click()`);for(let attempt=0;attempt<100&&!await client.evaluate(`document.body.innerText.includes('rental progress is updating')`);attempt++)await wait(50);assert.deepEqual(await client.evaluate('window.actionCalls'),[{ref:'didit.laterHandoverSession',args:{bookingId:'booking-fixture',accountToken:'synthetic-token'}}]);assert.match(await client.evaluate('document.body.innerText'),/rental progress is updating/);
  for(const query of ['?ineligible','?unauth']){await client.cmd('Page.navigate',{url:base+query});await wait(400);assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Complete a new check before your later pickup/);assert.deepEqual(await client.evaluate('window.actionCalls'),[])}
  for(const [query,expected] of [['?ineligible&needs','Verification needed'],['?ineligible&unknown','Needs checking']]){await client.cmd('Page.navigate',{url:base+query});for(let attempt=0;attempt<100&&!await client.evaluate(`location.search===${JSON.stringify(query)} && document.querySelector('[aria-label="Verification progress"] li:last-child')?.innerText.includes(${JSON.stringify(expected)})`);attempt++)await wait(50);const last=await client.evaluate(`document.querySelector('[aria-label="Verification progress"] li:last-child')?.innerText`);assert.match(last,new RegExp(expected));assert.doesNotMatch(last,/All set|complete/i)}
  await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:640,deviceScaleFactor:1,mobile:true});for(const [query,expected] of [['?compact&needs','Verification needed'],['?compact&unknown','Needs checking']]){await client.cmd('Page.navigate',{url:base+query});for(let attempt=0;attempt<100&&!await client.evaluate(`location.search===${JSON.stringify(query)} && document.querySelector('[aria-label="Verification progress"] li:last-child')?.innerText.includes(${JSON.stringify(expected)})`);attempt++)await wait(50);const last=await client.evaluate(`document.querySelector('[aria-label="Verification progress"] li:last-child')?.innerText`);assert.match(last,new RegExp(expected));assert.doesNotMatch(last,/All set|complete/i);await wait(400);fs.writeFileSync(`/tmp/dbc-later-pickup-${query.includes('unknown')?'unknown':'needs'}-compact.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'))}
  for(const width of [320,1280])for(const admin of [false,true])for(const [status,expected] of [['needs','Verification needed'],['unknown','Needs checking']]){const query=`?summary&${admin?'admin&':''}${status}`;await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});await client.cmd('Page.navigate',{url:base+query});for(let attempt=0;attempt<100&&!await client.evaluate(`location.search===${JSON.stringify(query)} && !!document.querySelector('[aria-label="Rental verification progress"]')`);attempt++)await wait(50);if(!admin){const summary=await client.evaluate(`document.querySelector('[data-testid="renter-verification-summary"] summary')?.innerText`);assert.match(summary,status==='needs'?/Verify before later pickup/:/Handover verification needs checking/);await client.evaluate(`document.querySelector('[data-testid="renter-verification-summary"]').open=true`)}await wait(450);const page=await client.evaluate(`({last:document.querySelector('[aria-label="Verification progress"] li:last-child')?.innerText,width:document.documentElement.scrollWidth,text:document.body.innerText})`);assert.match(page.last,new RegExp(expected));assert.doesNotMatch(page.last,/All set|complete/i);assert(page.width<=width,JSON.stringify(page));fs.writeFileSync(`/tmp/dbc-renewal-${admin?'admin':'renter'}-${status}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true})).data,'base64'))}
  for(const width of [320,1280]){
    const query='?tile&unpaid';
    await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
    await client.cmd('Page.navigate',{url:base+query});
    for(let i=0;i<100&&!await client.evaluate(`location.search===${JSON.stringify(query)}&&document.body?.innerText.includes('Cancel unpaid checkout')`);i++)await wait(30);
    const cancel=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Cancel unpaid checkout')`;
    await client.evaluate(`window.cancelReceipt={ok:true};const cancel=${cancel};cancel.click();cancel.click()`);
    for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[role=alert]')?.textContent.includes('verify the checkout cancellation')`);i++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('[role=alert]')?.textContent??''`),/verify the checkout cancellation/i);
    assert.equal(await client.evaluate(`window.actionCalls.filter(call=>call.ref==='checkout.cancelUnpaidByCustomer').length`),1);
    await client.evaluate(`window.holdCancellation=true;window.cancelTimer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>window.cancelTimer(fn,ms===45000?100:ms,...args);(${cancel}).click()`);
    await wait(180);
    assert.match(await client.evaluate(`document.querySelector('[role=alert]')?.textContent??''`),/check your rental status/i);
    await client.evaluate(`window.setTimeout=window.cancelTimer;window.holdCancellation=false;window.finishCancellation({ok:true,mode:'none',refundAmount:0,creditAmount:0})`);
    await wait(50);
    const requestsAfterTimeout=await client.evaluate(`window.actionCalls.filter(call=>call.ref==='checkout.cancelUnpaidByCustomer').length`);
    for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[role=status]')?.textContent.includes('Unpaid checkout cancelled')`);i++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('[role=status]')?.textContent??''`),/Unpaid checkout cancelled/);
    assert.equal(await client.evaluate(`Boolean(${cancel})`),false);
    assert.equal(requestsAfterTimeout,2,'A late confirmed receipt settles the same checkout without another cancellation');
    assert.equal(await client.evaluate(`window.actionCalls.filter(call=>call.ref==='checkout.cancelUnpaidByCustomer').length`),2);
    await client.cmd('Page.navigate',{url:base+'?tile&unpaid&committed'});
    for(let i=0;i<100&&!await client.evaluate(`location.search.includes('committed')&&!!document.querySelector('[data-rental-actions]')`);i++)await wait(30);
    assert.equal(await client.evaluate(`Boolean(${cancel})`),false,'The account does not offer cancellation for committed stock');

  }
  for(const width of [320,1280])for(const [state,step] of [['paid-pending','Verify ID + address'],['incomplete-checks','Verification needs checking']]) {
    await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
    const query=`?tile&featured&${state}`;
    await client.cmd('Page.navigate',{url:base+query});
    for(let i=0;i<80&&!await client.evaluate(`location.search===${JSON.stringify(query)} && !!document.querySelector('[aria-label="Rental progress"] [aria-current="step"]')`);i++)await wait(50);
    const timeline=await client.evaluate(`(() => {const progress=document.querySelector('[aria-label="Rental progress"]');return {payment:progress?.firstElementChild?.textContent,current:progress?.querySelector('[aria-current="step"]')?.textContent,pickup:[...progress.querySelectorAll('li')].find(row=>row.textContent.includes('Pickup'))?.textContent,width:document.documentElement.scrollWidth}})()`);
    assert.match(timeline.payment,/Payment.*Completed/);
    assert(timeline.current.includes(step),JSON.stringify(timeline));
    assert.match(timeline.pickup,/Pickup.*Upcoming/);
    assert(timeline.width<=width);
  }
  for(const width of [320,1280])for(const featured of [false,true]){const query=`?tile&needs${featured?'&featured':''}`;await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});await client.cmd('Page.navigate',{url:base+query});for(let attempt=0;attempt<100&&!await client.evaluate(`location.search===${JSON.stringify(query)} && document.body?.innerText?.includes('Verify for later pickup')`);attempt++)await wait(50);let state=await client.evaluate(`({text:document.body.innerText,width:document.documentElement.scrollWidth})`);assert.match(state.text,/Verify for later pickup/);assert(state.width<=width,JSON.stringify(state));await wait(400);fs.writeFileSync(`/tmp/dbc-renewal-tile-${featured?'featured':'standard'}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true})).data,'base64'));await client.evaluate(`window.changeStatus('unknown')`);for(let attempt=0;attempt<50&&!await client.evaluate(`document.body.innerText.includes('Check handover verification')`);attempt++)await wait(50);assert.match(await client.evaluate('document.body.innerText'),/Check handover verification/);await client.evaluate(`window.changeStatus('needs_verification')`);for(let attempt=0;attempt<50&&!await client.evaluate(`document.body.innerText.includes('Verify for later pickup')`);attempt++)await wait(50);assert.match(await client.evaluate('document.body.innerText'),/Verify for later pickup/)}
  await client.cmd('Page.navigate',{url:base+'?failure'});for(let attempt=0;attempt<100&&!await client.evaluate(`window.fixtureFailure===true && !!Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('Continue verification'))`);attempt++)await wait(100);await client.evaluate(`Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('Continue verification')).click()`);for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[role=alert]')`);attempt++)await wait(50);const failure=await client.evaluate('document.body.innerText');assert.doesNotMatch(failure,/synthetic outage/);assert.match(failure,/try again|contact/i);assert.equal(await client.evaluate('window.actionCalls.length'),1);
  await client.cmd('Page.navigate',{url:base+'?pending'});for(let attempt=0;attempt<100&&!await client.evaluate(`window.fixturePending===true && !!Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('Continue verification'))`);attempt++)await wait(100);await client.evaluate(`Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('Continue verification')).click()`);for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText?.includes('Your verification is being checked')`);attempt++)await wait(50);const pending=await client.evaluate('document.body.innerText');assert.match(pending,/Your verification is being checked/);assert.match(pending,/Check again/);assert.doesNotMatch(pending,/couldn’t open verification/i);await client.evaluate(`Array.from(document.querySelectorAll('button')).find(x=>x.textContent.includes('Check again')).click()`);for(let attempt=0;attempt<100&&!await client.evaluate('window.actionCalls.length===2');attempt++)await wait(50);assert.deepEqual(await client.evaluate('window.actionCalls.map(call=>call.ref)'),['didit.laterHandoverSession','didit.laterHandoverSession']);
  console.log('PASS synthetic authenticated renewal fixture with real IdVerify: mobile, desktop, ownership visibility, action binding and failure.');
 }finally{if(client)client.close();if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once('exit',resolve));try{process.kill(-chrome.pid,'SIGTERM')}catch{}await Promise.race([done,wait(2000)])}await new Promise(resolve=>server.close(resolve));await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100})}
})().catch(error=>{console.error(error);process.exitCode=1});
