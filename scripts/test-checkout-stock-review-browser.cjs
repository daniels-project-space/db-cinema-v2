const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert=require('node:assert/strict'),fs=require('node:fs'),http=require('node:http'),os=require('node:os'),path=require('node:path'),esbuild=require('esbuild');
const source=fs.readFileSync('scripts/test-membership-browser.cjs','utf8');
const connect=new Function('require',source.slice(0,source.indexOf('const { ConvexHttpClient }'))+'\nreturn connect;')(require);
const wait=milliseconds=>new Promise(resolve=>setTimeout(resolve,milliseconds));
(async()=>{
 const bundle=await esbuild.build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';import Page from './src/app/checkout/success/page';createRoot(document.getElementById('root')).render(location.search.includes('bank-approval-fixture') ? <React.StrictMode><Page/></React.StrictMode> : <Page/>);`,resolveDir:process.cwd(),loader:'jsx'},bundle:true,write:false,jsx:'automatic',define:{'process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY':JSON.stringify('pk_test_fixture'),'process.env.NEXT_PUBLIC_META_PIXEL_ID':'undefined'},plugins:[{name:'fixture',setup(build){
  build.onResolve({filter:/^(convex\/react|next\/navigation|next\/link|@stripe\/stripe-js|@cvx\/_generated\/api|@\/components\/icons|@\/components\/SiteHeader|@\/components\/cart\/CartProvider|@\/components\/account\/AccountProvider|@\/components\/rentals\/VerificationProgress|@\/lib\/membership|@\/lib\/analytics)$/},args=>({path:args.path,namespace:'fixture'}));
  build.onLoad({filter:/.*/,namespace:'fixture'},args=>{const modules={
   'convex/react':`const finalize=async args=>{(window.finalizeCalls??=[]).push(args);if(location.search.includes('restored-receipt')&&window.finalizeCalls.length===1){if(location.search.includes('failed-read'))throw Error('fixture status unavailable');return {paid:false,bookingId:null}};if(location.search.includes('bank-approval-fixture'))return {paid:true,bookingId:'booking-fixture',...(location.search.includes('renewal')?{cardSaved:true}:{additionId:'addition-fixture'}),...(location.search.includes('bank-retry-refunded')&&window.finalizeCalls.length>1?{holdStatus:'refunded'}:{holdStatus:'requires_action',holdClientSecret:'pi_fixture_secret_fixture'})};if(location.search.includes('malformed-receipt')&&window.finalizeCalls.length===1)return location.search.includes('expiry')?{expired:true,originalRentalCheckout:true,bookingId:null}:{paid:'true',bookingId:'booking-fixture',originalRentalCheckout:true};if(location.search.includes('amendment-refresh')){const kind=new URLSearchParams(location.search).get('amendment-refresh'), settled=window.finalizeCalls.length>1, outcome=kind==='delivery'?{deliveryStatus:settled?'confirmed':'review'}:kind==='swap'?{swapStatus:settled?'refunded':'refund_pending'}:kind==='exchange'?{swapStatus:settled?'applied':'exchange_pending'}:kind==='swap-review'?{swapStatus:settled?'applied':'pending'}:kind==='addition-review'?{additionId:'addition-fixture',holdStatus:settled?'held':'needs_review'}:{additionId:'addition-fixture',holdStatus:settled?'refunded':'refund_pending'};return {paid:true,bookingId:'booking-fixture',...outcome}};if(location.search.includes('recovered-card'))return {paid:true,bookingId:'booking-fixture',cardSaved:true,holdStatus:new URLSearchParams(location.search).get('recovered-card')};if(location.search.includes('paid-without-booking'))return window.finalizeCalls.length===1?{paid:true,bookingId:null}:{paid:true,bookingId:'booking-fixture',verificationPending:true};if(location.search.includes('membership-success')){if(location.search.includes('failed-finalize')&&window.finalizeCalls.length===1)throw Error('private payment diagnostic');return {paid:true,bookingId:null,membership:new URLSearchParams(location.search).get('membership-success')};}if(location.search.includes('review-clears'))return window.finalizeCalls.length===1?{paid:true,bookingId:'booking-fixture',originalRentalCheckout:true,...(location.search.includes('pickup-review')?{dateCorrectionRequired:true}:{inventoryReview:true})}:{paid:true,bookingId:'booking-fixture',verificationPending:true,originalRentalCheckout:true};if(location.search.includes('expiry-review'))return window.finalizeCalls.length===1?{paid:false,...(location.search.includes('release-pending')?{unpaidReleasePending:true}:{unpaidReview:true}),originalRentalCheckout:true,bookingId:null}:await new Promise(resolve=>window.finishExpiryReview=()=>resolve({paid:false,expired:true,originalRentalCheckout:true,bookingId:null}));if(location.search.includes('resume-open')){if(location.search.includes('scope-switch')&&window.finalizeCalls.length===2)return await new Promise(resolve=>window.finishSwitchResume=()=>resolve({paid:false,resumeUrl:'https://checkout.stripe.com/c/pay/cs_test_fixture#stale'}));if(location.search.includes('reservation-unavailable')&&window.finalizeCalls.length===1)return {paid:false,resumeReservationUnavailable:true,bookingId:'booking-fixture'};if(location.search.includes('paused-on-click')&&window.finalizeCalls.length===2)return {paid:false,checkoutPaused:true,resumeUrl:'https://checkout.stripe.com/c/pay/cs_test_fixture#stale'};if(window.finalizeCalls.length>1&&(location.search.includes('expires-on-click')||window.expireRestoredCheckout))return {paid:false,expired:true,originalRentalCheckout:true,bookingId:null};return {paid:false,resumeUrl:'https://checkout.stripe.com/c/pay/cs_test_'+(location.search.includes('foreign')?'foreign':'fixture')+'#original'}};if(/stalled-finalize|deadline-finalize/.test(location.search)&&window.finalizeCalls.length===1)return await new Promise(resolve=>window.releaseStalledFinalize=(result={paid:false,expired:true,originalRentalCheckout:true,bookingId:null})=>resolve(result));if(location.search.includes('delayed-finalize'))return await new Promise(resolve=>window.releaseFinalize=()=>resolve(window.fixtureResult));if(location.search.includes('pending-finalize')&&window.finalizeCalls.length<3)return {paid:false};if(location.search.includes('always-unpaid'))return {paid:false};if(location.search.includes('saved-card-review'))return window.finalizeCalls.length===1?{paid:true,bookingId:'booking-fixture',savedCardReview:true,originalRentalCheckout:true}:{paid:true,bookingId:'booking-fixture',verificationPending:true,originalRentalCheckout:true};if(location.search.includes('pending-date-transfer')&&window.finalizeCalls.length===1)return {paid:true,bookingId:'booking-fixture',dateStockTransferPending:true,originalRentalCheckout:true};if(location.search.includes('confirmation-review'))return {paid:true,bookingId:'booking-fixture',confirmationReview:new URLSearchParams(location.search).get('confirmation-review'),originalRentalCheckout:true};if(location.search.includes('date-correction'))return {paid:true,bookingId:'booking-fixture',verificationPending:true,dateCorrectionRequired:true,originalRentalCheckout:true};if(location.search.includes('closed-original'))return {paid:true,closed:true,bookingId:'booking-fixture',originalRentalCheckout:!location.search.includes('amendment'),rentalReturned:location.search.includes('returned')};if(location.search.includes('expired-finalize'))return {paid:false,expired:true,originalRentalCheckout:!location.search.includes('amendment'),bookingId:location.search.includes('amendment')?'booking-fixture':null};if(location.search.includes('failed-finalize')&&window.finalizeCalls.length===1)throw Error('private payment diagnostic');return window.fixtureResult;};const other=async(args)=>{(window.holdSyncCalls??=[]).push(args);return {status:'held'}};export const useAction=ref=>ref==='finalize'?finalize:other;const originalBooking={total:240,currency:'GBP',lineItems:[],status:'pending_verification',paidConfirmedAt:null,purchase:null};if(location.search.includes('confirmed-rental'))Object.assign(originalBooking,{status:'confirmed',paidConfirmedAt:1,purchase:/return-pending|cancellation-pending/.test(location.search)?null:{total:150,currency:'GBP',items:[{itemId:'camera-original',title:'Original camera',quantity:1,total:150,start:Date.UTC(2030,0,1),end:Date.UTC(2030,0,2)}]}});export const useQuery=(ref,args)=>args==='skip'?undefined:location.search.includes('analytics-read-error')?Error('fixture analytics read'):originalBooking;export const useMutation=()=>async()=>undefined;export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,useQuery(query,args)]));`,
   'next/navigation':`export const useSearchParams=()=>location.search.includes('test-reference')?new URLSearchParams(location.search):new URLSearchParams('session_id='+ (location.search.includes('resume-open')?'cs_test_fixture':'cs_fixture'));`,
   'next/link':`import React from 'react';export default ({href,children,...props})=><a href={href} {...props}>{children}</a>;`,
   '@stripe/stripe-js':`export const loadStripe=async()=>location.search.includes('bank-approval-fixture')&&!location.search.includes('no-browser-sdk')?{confirmCardPayment:async secret=>{(window.bankApprovalCalls??=[]).push(secret);return new Promise(resolve=>window.finishBankApproval=()=>resolve({}))}}:null;`,
   '@cvx/_generated/api':`export const api={checkout:{finalize:'finalize',syncHold:'hold'},rentalAdditions:{sync:'addition'},bookings:{verificationProgress:'verificationProgress'},productionBilling:{attachToBooking:'productionBilling.attachToBooking',forBooking:'productionBilling.forBooking',myDefault:'productionBilling.myDefault',saveDefault:'productionBilling.saveDefault'},forgotEssentials:{forBooking:'forgotEssentials.forBooking',requestAddOn:'forgotEssentials.requestAddOn'}};`,
   '@/components/icons':`import React from 'react';export const IconTicket=()=>null,IconArrowRight=()=>null;`,
   '@/components/SiteHeader':`import React from 'react';export const SiteHeader=({checkoutProgress})=> <header>DB CINEMA{checkoutProgress}</header>;`,
   '@/components/cart/CartProvider':`import React from 'react';const clearIfCheckoutFingerprintAsync=async (expected,isCurrent)=>{window.clearCalls=(window.clearCalls||0)+1;if(location.search.includes('exhaustcleanup')&&!window.allowCleanup)throw Error('not reconciled yet');if(location.search.includes('retrycleanup')&&window.clearCalls===1)throw Error('not reconciled yet');if(location.search.includes('queued')||window.holdManualRefresh)await new Promise(resolve=>window.releaseCleanup=resolve);if(!isCurrent())return false;window.clearedBasket=true;return expected===window.currentFingerprint};export const useCart=()=>{const[hydrated,setHydrated]=React.useState(window.startHydrated);const[scope,setScope]=React.useState(location.search.includes('accountloading')?null:'guest');window.finishHydration=()=>setHydrated(true);window.finishAccount=()=>setScope('guest');window.switchAccount=()=>setScope('account:another-account');return{hydrated,checkoutScope:scope,items:[],clearIfCheckoutFingerprintAsync}};`,
   '@/components/account/AccountProvider':`export const useAccount=()=>({token:null,me:null});`,
   '@/lib/analytics':`export const isAdminPath=()=>false,readConsent=()=>null;export const ANALYTICS_CONSENT_EVENT='analytics-consent';export const trackPurchase=details=>{window.purchaseEvents.push(details)};`,
   '@/components/rentals/VerificationProgress':`import React from 'react';export const VerificationProgress=()=> <a href='/verify'>Continue verification</a>;`,
   '@/lib/membership':`export { tierByKey } from './shared/membership';`};return {loader:'jsx',contents:modules[args.path],resolveDir:process.cwd()};});
 }}]});
 const css=await require('postcss')([require('@tailwindcss/postcss')({base:process.cwd()})]).process(fs.readFileSync('src/app/globals.css','utf8'),{from:'src/app/globals.css'});
 const server=http.createServer((req,res)=>{if(req.url==='/fixture.css'){res.setHeader('content-type','text/css');return res.end(css.css)}if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(bundle.outputFiles[0].text)}res.setHeader('content-type','text/html');const result=req.url.includes('verify')?{bookingId:'booking-fixture',paid:true,verificationPending:true,originalRentalCheckout:true}:req.url.includes('addition-return')?{bookingId:'booking-fixture',paid:true,additionId:'addition-fixture',holdStatus:new URL(req.url,'http://localhost').searchParams.get('status'),closed:req.url.includes('refunded')||req.url.includes('expired')}:req.url.includes('exchange-return')?{bookingId:'booking-fixture',paid:true,swapStatus:new URL(req.url,'http://localhost').searchParams.get('status')}:req.url.includes('price-change')?{bookingId:'booking-fixture',paid:true,priceAdjustmentStatus:req.url.includes('review')?'not_applied':'applied'}:req.url.includes('extension')?{bookingId:'booking-fixture',paid:true,extensionStatus:req.url.includes('review')?'not_applied':'applied'}:req.url.includes('delivery')?{bookingId:'booking-fixture',paid:true,deliveryStatus:req.url.includes('needs-review')?'review':'confirmed'}:{bookingId:'booking-fixture',paid:true,inventoryReview:true,originalRentalCheckout:true};const current=req.url.includes('changed')?'new-basket':'paid-basket';const bindingId=req.url.includes('resume-open')&&!req.url.includes('no-binding')?'cs_test_fixture':'cs_fixture';res.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><body style="background:#111;color:white"><div id="root"></div><script>window.fixtureResult=${JSON.stringify(result)};window.purchaseEvents=[];window.currentFingerprint=${JSON.stringify(current)};window.startHydrated=${!req.url.includes('hydrating')};sessionStorage.setItem('dbc_checkout_payment_v1',JSON.stringify({sessionId:${JSON.stringify(bindingId)},basket:location.search.includes('legacy-foreign')?JSON.stringify({scope:'account:another-account'}):'paid-basket',scope:location.search.includes('legacy-foreign')?undefined:location.search.includes('different-scope')?'account:another-account':'guest',savedAt:Date.now()}));sessionStorage.setItem('dbc_checkout_resume_v1','fixture');</script><script src="/bundle.js"></script>`)});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-stock-review-ui-'));
 const chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: temporary, binary: process.env.DBC_CHROME_PATH || '/opt/google/chrome/chrome' })).chrome;let client;
 try{let port;for(let attempt=0;attempt<100;attempt++){try{port=global.__dbcLaunch0.port;break}catch{await wait(100)}}assert(port);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();const browserErrors=[];client.on(event=>{if(event.method==='Runtime.exceptionThrown')browserErrors.push(event.params.exceptionDetails.exception?.description??event.params.exceptionDetails.text);if(event.method==='Runtime.consoleAPICalled'&&event.params.type==='error')browserErrors.push(event.params.args?.map(arg=>arg.value??arg.description).join(' '))});await client.cmd('Runtime.enable');await client.cmd('Page.enable');await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText?.includes('stock review')`);attempt++)await wait(100);
  const text=await client.evaluate('document.body.innerText');assert.match(text,/DB CINEMA/,`browser render errors: ${browserErrors.join(' | ')}`);assert.match(text,/Payment received · stock review/);assert.match(text,/not confirmed yet/);assert.match(text,/do not pay again/i);assert.doesNotMatch(text,/Continue verification/);assert.equal(await client.evaluate(`!!document.querySelector('a[href="/verify"]')`),false);assert.match(text,/Open rental conversation/);
  await wait(50);
  assert.deepEqual(await client.evaluate('window.purchaseEvents'),[],'A paid rental awaiting verification or stock review is not counted as confirmed');
  for(let attempt=0;attempt<100&&!await client.evaluate(`window.clearCalls`);attempt++)await wait(50);
  assert.equal(await client.evaluate(`window.clearCalls`),1,'A matching original rental clears its basket once');assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
  for (const pending of ['', '&return-pending', '&cancellation-pending']) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?verify&confirmed-rental${pending}`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('a[href="/verify"]')&&!!window.clearCalls`);i++)await wait(50);
    assert.deepEqual(await client.evaluate('window.purchaseEvents.map(event=>event.value)'),pending?[]:[150]);
  }
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?paid-without-booking`});
  for(let i=0;i<100&&!await client.evaluate(`window.finalizeCalls?.length&&!!document.querySelector('#checkout-result-heading')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Payment received.*rental is still unconfirmed.*don’t pay again/is);
  assert.equal(await client.evaluate(`document.querySelector('main a[href="/contact"]')?.textContent`),'Contact the team');
  assert.equal(await client.evaluate(`document.querySelector('main a[href="/account"]')?.textContent`),'Open your account');
  assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
  for(const width of [320,1440]) {
    await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth===innerWidth`),true);
    fs.writeFileSync(`/tmp/dbc-checkout-payment-no-booking-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  }
  await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await client.evaluate(`[...document.querySelectorAll('main button')].find(item=>item.textContent==='Check payment again').click()`);
  for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('a[href="/verify"]')`);i++)await wait(50);
  assert.equal(await client.evaluate(`!!document.querySelector('a[href="/verify"]')`),true);
  assert.deepEqual(await client.evaluate('window.finalizeCalls.map(call=>call.sessionId)'),['cs_fixture','cs_fixture']);
  assert.equal(await client.evaluate('window.clearCalls||0'),0);
  for (const [tier, name] of [['plus','Starter'],['pro','Pro'],['studio','Studio']]) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?membership-success=${tier}`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('a[href="/account#membership"]')`);i++)await wait(50);
    const receipt=await client.evaluate(`({
      heading:document.querySelector('main[aria-labelledby="checkout-result-heading"] [role="status"] h1')?.textContent?.trim(),
      text:document.body.innerText,
      link:document.querySelector('a[href="/account#membership"]')?.textContent?.trim(),
      purchaseEvents:window.purchaseEvents,
    })`);
    assert.equal(receipt.heading,`Welcome to ${name}`);
    assert.equal(receipt.link,'View membership');
    assert.doesNotMatch(receipt.text,/off every rental|free local delivery/i);
    assert.deepEqual(receipt.purchaseEvents,[]);
  }
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?membership-success=pro&failed-finalize`});
  const retryMembership = `[...document.querySelectorAll('main button')].find(button=>button.textContent==='Check payment again')`;
  for(let i=0;i<100&&!await client.evaluate(`!!(${retryMembership})`);i++)await wait(50);
  await client.evaluate(`{const button=(${retryMembership});button.focus();button.click()}`);
  for(let i=0;i<100&&!await client.evaluate(`document.activeElement?.textContent.trim()==='Welcome to Pro'`);i++)await wait(50);
  assert.equal(await client.evaluate('document.activeElement?.id'),'checkout-result-heading','Retry moves keyboard focus to the membership receipt');
  assert.equal(await client.evaluate('window.finalizeCalls.length'),2,'Membership receipt retry checks the existing payment');
  assert.equal(await client.evaluate('window.clearCalls||0'),0,'A membership receipt does not remove a rental basket');
  for (const [status, title, copy] of [
    ['requires_action', 'Bank approval still being checked', /check the same approval again/i],
    ['failed', 'Card hold needs attention', /could not be authorised/],
    ['held', 'Card saved', /hold is authorised/],
    ['scheduled', 'Card saved', /hold is scheduled or being checked/],
    ['none', 'Card saved', /current security status/],
  ]) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?recovered-card=${status}`});
    for(let i=0;i<100&&!await client.evaluate(`document.querySelector('h1')?.textContent === ${JSON.stringify(title)}`);i++)await wait(50);
    assert.equal(await client.evaluate("document.querySelector('h1')?.textContent"),title);
    assert.match(await client.evaluate('document.body.innerText'),copy);
    assert.equal(await client.evaluate(`document.querySelector('a[href="/account?rental=booking-fixture#chat"]')?.textContent`),'Open rental conversation');
    assert.equal(await client.evaluate('window.clearCalls||0'),0);
    assert.deepEqual(await client.evaluate('window.purchaseEvents'),[]);
  }
  for (const [kind, firstTitle, settledCopy] of [
    ['delivery','Delivery payment under review',/Delivery confirmed/],
    ['swap','Equipment change not completed',/extra payment has been refunded/],
    ['exchange','Equipment change payment received',/Equipment change confirmed/],
    ['addition','Equipment update not applied',/extra payment has been refunded/],
    ['swap-review','Equipment change being checked',/Equipment change confirmed/],
    ['addition-review','Equipment update under review',/Items added to your rental/],
  ]) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?amendment-refresh=${kind}`});
    for(let i=0;i<100&&!await client.evaluate(`document.querySelector('h1')?.textContent === ${JSON.stringify(firstTitle)}`);i++)await wait(50);
    assert.equal(await client.evaluate("document.querySelector('h1')?.textContent"),firstTitle);
    assert.equal(await client.evaluate(`!![...document.querySelectorAll('main button')].find(button=>button.textContent==='Check payment again')`),true);
    if(kind.endsWith('-review')) {
      fs.writeFileSync(`/tmp/dbc-checkout-${kind}-390.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await client.evaluate(kind==='swap'||kind==='addition-review'
      ? `window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))`
      : `[...document.querySelectorAll('main button')].find(button=>button.textContent==='Check payment again').click()`);
    for(let i=0;i<100&&!await client.evaluate(`${settledCopy}.test(document.body.innerText)`);i++)await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),settledCopy);
    assert.equal(await client.evaluate('window.finalizeCalls.length'),2);
    if(kind.endsWith('-review')) {
      assert.deepEqual(await client.evaluate('window.finalizeCalls.map(call=>call.sessionId)'),['cs_fixture','cs_fixture']);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('main button')].some(button=>button.textContent==='Check payment again')`),false);
    }
    assert.equal(await client.evaluate('window.clearCalls||0'),0);
    assert.deepEqual(await client.evaluate('window.purchaseEvents'),[]);
  }
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?bank-approval-fixture`});
  for(let i=0;i<100&&!await client.evaluate('!!window.finishBankApproval');i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Bank approval needed/);
  assert.deepEqual(await client.evaluate('window.bankApprovalCalls'),['pi_fixture_secret_fixture']);
  await client.evaluate('window.finishBankApproval()');
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Items added to your rental')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Items added to your rental/);
  assert.deepEqual(await client.evaluate('window.holdSyncCalls'),[{sessionId:'cs_fixture'}]);
  assert.equal(await client.evaluate('window.clearCalls||0'),0);
  const bankDeadline = await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    if(location.search.includes('stalled-bank')) {
      const timer=window.setTimeout;
      window.setTimeout=(callback,delay,...args)=>timer(callback,delay===45000?180:delay,...args);
    }
  `});
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?bank-approval-fixture&stalled-bank`});
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Bank approval still being checked')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Bank approval still being checked/);
  assert.equal(await client.evaluate(`document.querySelector('a[href="/account?rental=booking-fixture#chat"]')?.textContent`),'Open rental conversation');
  for (const width of [320,1440]) {
    await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
    assert(await client.evaluate(`document.documentElement.scrollWidth===innerWidth && [...document.querySelectorAll('main button, main a')].every(el=>el.getBoundingClientRect().height>=44)`));
    fs.writeFileSync(`/tmp/dbc-checkout-bank-approval-late-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  }
  await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await client.evaluate('window.finishBankApproval()');
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Items added to your rental')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Items added to your rental/,'The exact late confirmed approval updates the receipt');
  assert.deepEqual(await client.evaluate('window.holdSyncCalls'),[{sessionId:'cs_fixture'}]);
  assert.equal(await client.evaluate('window.bankApprovalCalls.length'),1);
  assert.equal(await client.evaluate('window.clearCalls||0'),0);
  for (const refunded of [false,true]) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?bank-approval-fixture&stalled-bank${refunded?'&bank-retry-refunded':''}`});
    const retry = `[...document.querySelectorAll('main button')].find(button=>button.textContent==='Check payment again')`;
    for(let i=0;i<100&&!await client.evaluate(`!!(${retry})`);i++)await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/Bank approval still being checked/);
    await client.evaluate(`(${retry}).click()`);
    const expected = refunded ? 'The extra payment has been refunded' : 'Bank approval still being checked';
    for(let i=0;i<100&&!await client.evaluate(`window.finalizeCalls.length===2&&document.body?.innerText.includes(${JSON.stringify(expected)})`);i++)await wait(50);
    assert.deepEqual(await client.evaluate('window.finalizeCalls.map(call=>call.sessionId)'),['cs_fixture','cs_fixture']);
    await client.evaluate('window.finishBankApproval()');
    const settled = refunded ? /The extra payment has been refunded/ : /Items added to your rental/;
    for(let i=0;i<100&&!await client.evaluate(`window.holdSyncCalls?.length&&${settled}.test(document.body.innerText)`);i++)await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),settled,'The latest receipt remains authoritative after a retry');
    assert.equal(await client.evaluate('window.bankApprovalCalls.length'),1);
    assert.equal(await client.evaluate('window.clearCalls||0'),0);
  }
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?bank-approval-fixture&stalled-bank&renewal`});
  const checkRenewal = `[...document.querySelectorAll('main button')].find(button=>button.textContent==='Check payment again')`;
  for(let i=0;i<100&&!await client.evaluate(`!!(${checkRenewal})`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Bank approval still being checked/);
  assert.doesNotMatch(await client.evaluate('document.body.innerText'),/pi_fixture_secret_fixture/);
  await client.evaluate(`(${checkRenewal}).click()`);
  for(let i=0;i<100&&!await client.evaluate(`window.finalizeCalls.length===2&&!!(${checkRenewal})`);i++)await wait(50);
  assert.deepEqual(await client.evaluate('window.finalizeCalls.map(call=>call.sessionId)'),['cs_fixture','cs_fixture']);
  await client.evaluate('window.finishBankApproval()');
  for(let i=0;i<100&&!await client.evaluate(`/hold is authorised/.test(document.body.innerText)`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/hold is authorised/);
  assert.equal(await client.evaluate('window.bankApprovalCalls.length'),1,'A renewal status retry does not repeat bank approval');
  assert.equal(await client.evaluate('window.clearCalls||0'),0,'A saved card renewal does not clear an unrelated basket');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?bank-approval-fixture&renewal&no-browser-sdk`});
  for(let i=0;i<100&&!await client.evaluate(`!!(${checkRenewal})`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Bank approval still being checked/);
  assert.equal(await client.evaluate('window.bankApprovalCalls?.length||0'),0);
  await client.cmd('Page.removeScriptToEvaluateOnNewDocument',{identifier:bankDeadline.identifier});
  const speedup=await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(/finalize|always-unpaid/.test(location.search)){const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?(location.search.includes('deadline-finalize')?400:10000):ms>=2000?30:ms,...args)}`});
  await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`window.bindingRefreshes=0;window.addEventListener('dbc:checkout-payment-binding',()=>window.bindingRefreshes++)`});
  for (const suffix of ['', '&expiry']) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?malformed-receipt${suffix}`});
    for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('couldn’t check your payment')`);i++)await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/couldn’t check your payment/i);
    assert.equal(await client.evaluate(`document.querySelector('a[href="/verify"], a[href="/cart"]')`),null);
    assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
    assert.equal(await client.evaluate('window.clearCalls||0'),0);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Check payment again').click()`);
    for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('stock review')`);i++)await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/Payment received · stock review/);
    assert.equal(await client.evaluate('window.finalizeCalls.length'),2);
  }
  for(const scenario of ['pending-finalize','delayed-finalize','always-unpaid']){
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${scenario}`});
    if(scenario==='delayed-finalize'){
      for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('taking longer')`);attempt++)await wait(50);
      assert.match(await client.evaluate('document.body.innerText'),/Payment check is taking longer/);
      assert.equal(await client.evaluate('window.finalizeCalls.length'),1,'A slow request does not start a competing status check');
      assert.equal(await client.evaluate(`document.querySelector('a[href="/contact"]')?.textContent`),'Contact the team');
      await client.evaluate('window.releaseFinalize()');
    }
    const exhausted=scenario==='always-unpaid';
    const heading=exhausted?'Check the payment status here':'stock review';
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes(${JSON.stringify(heading)})`);attempt++)await wait(50);
    assert.ok((await client.evaluate('document.body.innerText')).includes(heading));
    assert.deepEqual(await client.evaluate('window.finalizeCalls'),Array.from({length:exhausted?4:scenario==='pending-finalize'?3:1},()=>({sessionId:'cs_fixture',resumeUnpaid:true})));
    if(exhausted){
      assert.equal(await client.evaluate(`document.querySelector('a[href="/cart"]')`),null);
      assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
    }
  }
  for (const failed of [false,true]) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?restored-receipt${failed?'&failed-read':''}`});
    const before=failed?'We couldn’t check your payment':'Payment not confirmed yet';
    for(let i=0;i<100&&!await client.evaluate(`document.querySelector('h1')?.textContent === ${JSON.stringify(before)}`);i++)await wait(30);
    assert.equal(await client.evaluate("document.querySelector('h1')?.textContent"),before);
    await client.evaluate(`window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))`);
    for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('stock review')`);i++)await wait(30);
    assert.match(await client.evaluate('document.body.innerText'),/Payment received · stock review/);
    assert.equal(await client.evaluate('window.finalizeCalls.length'),2);
  }
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?stalled-finalize`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('taking longer')`);attempt++)await wait(50);
  assert.equal(await client.evaluate('window.finalizeCalls.length'),1,'A stuck check waits for an explicit retry');
  assert.equal(await client.evaluate(`document.querySelector('a[href="/cart"]')`),null,'No second payment is offered while the outcome is unknown');
  assert(await client.evaluate(`(()=>{const retry=[...document.querySelectorAll('button')].find(button=>button.textContent==='Check payment again');retry?.click();return !!retry})()`),'A stalled payment check can be retried in place');
  for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('stock review')`);attempt++)await wait(50);
  assert.deepEqual(await client.evaluate('window.finalizeCalls'),[{sessionId:'cs_fixture',resumeUnpaid:true},{sessionId:'cs_fixture',resumeUnpaid:true}]);
  await client.evaluate('window.releaseStalledFinalize()');
  await wait(100);
  assert.match(await client.evaluate('document.body.innerText'),/Payment received · stock review/,'The older response cannot overwrite the latest result');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?deadline-finalize`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('couldn’t check your payment')`);attempt++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/couldn’t check your payment/i,'A permanently stuck connection reaches a recoverable state');
  assert.equal(await client.evaluate(`document.querySelector('a[href="/cart"]')`),null);
  assert.deepEqual(await client.evaluate('window.finalizeCalls'),[{sessionId:'cs_fixture',resumeUnpaid:true}]);
  await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Check payment again').click()`);
  for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('stock review')`);attempt++)await wait(50);
  await client.evaluate('window.releaseStalledFinalize()');
  assert.match(await client.evaluate('document.body.innerText'),/Payment received · stock review/);
  assert.deepEqual(await client.evaluate('window.finalizeCalls'),[{sessionId:'cs_fixture',resumeUnpaid:true},{sessionId:'cs_fixture',resumeUnpaid:true}]);
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?deadline-finalize&late-paid`});
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('couldn’t check your payment')`);i++)await wait(30);
  assert.match(await client.evaluate('document.body.innerText'),/couldn’t check your payment/i);
  await client.evaluate('window.releaseStalledFinalize(window.fixtureResult)');
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('stock review')`);i++)await wait(30);
  assert.match(await client.evaluate('document.body.innerText'),/Payment received · stock review/,'A late confirmed payment replaces the timeout without another request');
  assert.equal(await client.evaluate('window.finalizeCalls.length'),1);
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?failed-finalize`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('couldn’t check your payment')`);attempt++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/couldn’t check your payment/i);
  assert.doesNotMatch(await client.evaluate('document.body.innerText'),/private payment diagnostic/);
  assert.equal(await client.evaluate(`document.querySelector('a[href="/cart"]')`),null);
  await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Check payment again').click()`);
  for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('stock review')`);attempt++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Payment received · stock review/);
  assert.deepEqual(await client.evaluate('window.finalizeCalls'),[{sessionId:'cs_fixture',resumeUnpaid:true},{sessionId:'cs_fixture',resumeUnpaid:true}]);
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?date-correction`});
  for(let i=0;i<100&&!await client.evaluate(`!!window.clearCalls && !!document.querySelector('#checkout-result-heading')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Pickup needs a new time.*scheduled pickup time has passed.*Please don’t pay again/s);
  assert.equal(await client.evaluate(`document.querySelector('a[href="/account?rental=booking-fixture#chat"]')?.textContent`),'Open rental conversation');
  assert.equal(await client.evaluate(`document.querySelector('a[href="/verify"], a[href="/cart"]')`),null);
  assert.equal(await client.evaluate('window.clearCalls'),1,'The paid original basket is retired once even while dates are under review');
  assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?saved-card-review`});
  for(let i=0;i<100&&!await client.evaluate(`!!window.clearCalls && !!document.querySelector('#checkout-result-heading')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Payment received · card check.*booking is still unconfirmed.*Please don’t pay again/s);
  assert.equal(await client.evaluate(`document.querySelector('a[href="/verify"], a[href="/cart"]')`),null);
  assert.equal(await client.evaluate('window.clearCalls'),1);
  await client.evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(button=>button.textContent==='Check payment again');button.focus();button.click()})()`);
  for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('a[href="/verify"]')`);i++)await wait(50);
  assert.equal(await client.evaluate(`!!document.querySelector('a[href="/verify"]')`),true,'After card recovery the same checkout opens verification');
  assert.equal(await client.evaluate(`document.activeElement.getAttribute('aria-label')`),'Rental verification','Focus follows an explicitly rechecked payment into verification');
  assert.deepEqual(await client.evaluate('window.finalizeCalls'),[{sessionId:'cs_fixture',resumeUnpaid:true},{sessionId:'cs_fixture'}]);
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?saved-card-review`});
  for(let i=0;i<100&&!await client.evaluate(`!!window.clearCalls && !!document.querySelector('#checkout-result-heading')`);i++)await wait(50);
  await client.evaluate(`window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))`);
  for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('a[href="/verify"]')`);i++)await wait(50);
  assert.equal(await client.evaluate(`!!document.querySelector('a[href="/verify"]')`),true,'History restore refreshes a paid review and can show recovered verification');
  assert.equal(await client.evaluate('window.finalizeCalls.length'),2);
  assert.notEqual(await client.evaluate(`document.activeElement.getAttribute('aria-label')`),'Rental verification','Automatic refresh leaves focus alone');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?pending-date-transfer&verify`});
  for(let i=0;i<100&&!await client.evaluate(`!!window.clearCalls && !!document.querySelector('#checkout-result-heading')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Checking your new rental dates.*Wait for confirmation before collecting the kit/s);
  assert.equal(await client.evaluate(`document.querySelector('a[href="/verify"], a[href="/cart"]')`),null);
  assert.equal(await client.evaluate(`document.querySelector('a[href="/account?rental=booking-fixture#chat"]')?.textContent`),'Open rental conversation');
  await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Check payment again').click()`);
  for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('a[href="/verify"]')`);i++)await wait(50);
  assert.equal(await client.evaluate(`!!document.querySelector('a[href="/verify"]')`),true);
  assert.deepEqual(await client.evaluate('window.finalizeCalls'),[{sessionId:'cs_fixture',resumeUnpaid:true},{sessionId:'cs_fixture'}]);
  for (const [scenario, title] of [['review-clears', 'Payment received · stock review'], ['review-clears&pickup-review', 'Pickup needs a new time']]) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${scenario}`});
    for(let i=0;i<100&&!await client.evaluate(`!!window.clearCalls && document.querySelector('h1')?.textContent === ${JSON.stringify(title)}`);i++)await wait(50);
    assert.equal(await client.evaluate("document.querySelector('h1')?.textContent"),title);
    assert.equal(await client.evaluate(`document.querySelector('a[href="/verify"], a[href="/cart"]')`),null);
    await client.evaluate(`{const retry=[...document.querySelectorAll('button')].find(button=>button.textContent==='Check payment again');retry.focus();retry.click()}`);
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('a[href="/verify"]')`);i++)await wait(50);
    assert.equal(await client.evaluate(`document.activeElement.getAttribute('aria-label')`),'Rental verification');
    assert.deepEqual(await client.evaluate('window.finalizeCalls'),[{sessionId:'cs_fixture',resumeUnpaid:true},{sessionId:'cs_fixture'}]);
  }
  for (const [review,title] of [['credit','Account credit under review'],['insurance','Insurance capacity under review']]) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?confirmation-review=${review}`});
    for(let i=0;i<100&&!await client.evaluate(`!!window.clearCalls && !!document.querySelector('#checkout-result-heading')`);i++)await wait(50);
    assert.equal(await client.evaluate("document.querySelector('h1')?.textContent"),title);
    assert.match(await client.evaluate('document.body.innerText'),/checkout is recorded.*booking is still unconfirmed.*Please don’t pay again/s);
    assert.equal(await client.evaluate(`document.querySelector('a[href="/verify"], a[href="/cart"]')`),null);
    assert.equal(await client.evaluate(`document.querySelector('a[href="/account?rental=booking-fixture#chat"]')?.textContent`),'Open rental conversation');
  }
  for (const returned of [false, true]) {
    const title = returned ? 'Rental completed' : 'This booking is closed';
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?closed-original${returned?'&returned':''}`});
    for(let i=0;i<100&&!await client.evaluate(`document.querySelector('h1')?.textContent === ${JSON.stringify(title)}`);i++)await wait(50);
    assert.equal(await client.evaluate("document.querySelector('h1')?.textContent"),title);
    assert.equal(await client.evaluate(`document.querySelector('a[href="/account?rental=booking-fixture#chat"]')?.textContent`),'Open rental conversation');
    assert.equal(await client.evaluate(`document.querySelector('a[href="/cart"]')`),null);
    assert.equal(await client.evaluate('window.purchaseEvents.length'),0);
    for(let i=0;i<100&&!await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')===null`);i++)await wait(50);
    assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null,'A closed original payment no longer blocks the current basket');
    assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_resume_v1')`),null,'Checking a closed payment preserves the saved checkout draft');
    assert.equal(await client.evaluate('window.clearCalls||0'),0,'A historical receipt never clears the current basket');
    if(returned) assert.doesNotMatch(await client.evaluate('document.body.innerText'),/refund|cancelled/i);
  }
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?closed-original&amendment`});
  for(let i=0;i<100&&!await client.evaluate(`document.querySelector('h1')?.textContent==='This booking is closed'`);i++)await wait(50);
  assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null,'A closed amendment never clears a rental checkout binding');
  for (const invalid of ['', '&session_id=pi_fixture', '&session_id=cs_fixture&session_id=cs_other', '&session_id=cs_'+ 'x'.repeat(253)]) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?test-reference${invalid}`});
    for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Payment link unavailable')`);i++)await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/Payment link unavailable/);
    assert.equal(await client.evaluate('window.finalizeCalls?.length||0'),0);
    assert.equal(await client.evaluate(`document.querySelector('a[href="/contact"]')?.textContent`),'Contact the team');
  }
  for(const amendment of [false,true]){
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?expired-finalize${amendment?'&amendment':''}`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('Checkout link expired')`);attempt++)await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),/Checkout link expired/);
    await wait(160);
    assert.deepEqual(await client.evaluate('window.finalizeCalls'),[{sessionId:'cs_fixture',resumeUnpaid:true}]);
    assert.equal(await client.evaluate(`document.querySelector('main a')?.getAttribute('href')`),amendment?'/account?rental=booking-fixture#chat':'/cart');
    assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')!==null`),amendment,'An expired amendment cannot retire a separate basket binding');
    assert.equal(await client.evaluate('window.bindingRefreshes'),amendment?0:1,'Only an expired original checkout refreshes the payment reference in this tab');
    assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_resume_v1')`),null,'An expired original checkout keeps its saved details');
    assert.equal(await client.evaluate('window.clearCalls||0'),0,'Expiry never clears the basket');
  }
  await client.cmd('Page.removeScriptToEvaluateOnNewDocument',{identifier:speedup.identifier});
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?expiry-review`});
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Payment status needs checking')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/checkout link has expired.*still checking the original payment/i);
  assert.equal(await client.evaluate(`document.querySelector('main a[href="/cart"]')`),null);
  assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
  for(const width of [320,390,768,1440]) {
    await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
    const layout=await client.evaluate(`(()=>{const main=document.querySelector('main'),status=main.querySelector('[role=status]');const boxes=[...main.querySelectorAll('button,a')].map(e=>{const b=e.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom,height:b.height}});return{screen:innerWidth,scrollWidth:document.documentElement.scrollWidth,heading:status.querySelector('h1').id,boxes}})()`);
    assert.equal(layout.heading,'checkout-result-heading');
    assert.equal(layout.boxes.length,3);
    assert.equal(layout.scrollWidth,layout.screen);
    assert(layout.boxes.every(box=>box.left>=0&&box.right<=layout.screen&&box.height>=44),`Targets fit and have readable size at ${width}px`);
    if(width<640)assert(layout.boxes[1].top>=layout.boxes[0].bottom);
    if(width===320||width===1440)fs.writeFileSync(`/tmp/dbc-checkout-expiry-review-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  }
  await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await client.evaluate(`{
    const timer=window.setTimeout;
    window.restorePaymentCheckTimer=()=>{window.setTimeout=timer};
    window.setTimeout=(fn,ms,...args)=>timer(fn,ms===12000?320:ms,...args);
  }`);
  await client.evaluate(`(()=>{const button=[...document.querySelectorAll('main button')].find(item=>item.textContent==='Check payment again');button.focus();button.click()})()`);
  for(let i=0;i<100&&!await client.evaluate(`document.activeElement.id==='checkout-result-checking'&&!!window.finishExpiryReview`);i++)await wait(50);
  assert.equal(await client.evaluate(`document.activeElement.id`),'checkout-result-checking');
  assert.match(await client.evaluate(`document.querySelector('main[aria-labelledby="checkout-result-checking"] [role="status"]')?.innerText`),/Confirming payment.*Please don’t pay again/is);
  for(let i=0;i<100&&!await client.evaluate(`document.activeElement.textContent==='Payment check is taking longer'`);i++)await wait(30);
  assert.equal(await client.evaluate(`document.activeElement.textContent`),'Payment check is taking longer','Focus follows the delayed status');
  fs.writeFileSync('/tmp/dbc-checkout-delayed-payment-status-focus-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await client.evaluate('window.restorePaymentCheckTimer()');
  await client.evaluate(`window.finishExpiryReview()`);
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Checkout link expired')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Checkout link expired/);
  assert.equal(await client.evaluate(`document.querySelector('main a[href="/cart"]')?.textContent.trim().startsWith('Back to kit')`),true);
  assert.equal(await client.evaluate(`document.activeElement.id`),'checkout-result-heading');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?expiry-review&release-pending`});
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Closing your expired checkout')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/releasing the equipment before you can start a new checkout/);
  assert.equal(await client.evaluate(`document.querySelector('main a[href="/cart"]')`),null);
  assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
  for (const releasePending of [false, true]) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?expiry-review${releasePending?'&release-pending':''}`});
    const heading=releasePending?'Closing your expired checkout':'Payment status needs checking';
    for(let i=0;i<100&&!await client.evaluate(`document.querySelector('h1')?.textContent === ${JSON.stringify(heading)}`);i++)await wait(50);
    await wait(2150);
    assert.equal(await client.evaluate("document.querySelector('h1')?.textContent"),heading,'The receipt stays readable while awaiting reconciliation');
    assert.equal(await client.evaluate('window.finalizeCalls.length'),1);
    await client.evaluate(`{document.querySelector('main a[href="/contact"]').focus();window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))}`);
    for(let i=0;i<100&&!await client.evaluate('!!window.finishExpiryReview');i++)await wait(50);
    assert.equal(await client.evaluate('window.finalizeCalls.length'),2,'Browser Back rechecks the same checkout');
    assert.equal(await client.evaluate(`document.querySelector('main a[href="/cart"]')`),null);
    await client.evaluate('window.finishExpiryReview()');
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('main a[href="/cart"]')`);i++)await wait(50);
    assert.equal(await client.evaluate("document.querySelector('h1')?.textContent"),'Checkout link expired');
    assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
    assert.equal(await client.evaluate('window.clearCalls||0'),0);
  }


  for (const [mode, resumable, hasBinding] of [
    ['resume-open&expires-on-click',true,true], ['resume-open&foreign',false,true], ['resume-open&no-binding',false,false],
  ]) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${mode}`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('#checkout-result-heading')`);i++)await wait(50);
    const result = await client.evaluate(`({heading:document.querySelector('main h1')?.textContent,
      action:[...document.querySelectorAll('main button')].some(item=>item.textContent==='Continue to Stripe'),
      calls:window.finalizeCalls})`);
    assert.equal(result.heading,resumable?'Your Stripe checkout is still open':'Payment not confirmed yet');
    assert.equal(result.action,resumable);
    assert.deepEqual(result.calls,[{sessionId:'cs_test_fixture',...(hasBinding?{resumeUnpaid:true}:{})}]);
    if (resumable) {
      for (const width of [320,1440]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
        assert.equal(await client.evaluate(`(() => {
          const action=[...document.querySelectorAll('main button')].find(item=>item.textContent==='Continue to Stripe');
          const bounds=action.getBoundingClientRect();
          return bounds.width>0&&bounds.left>=0&&bounds.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth;
        })()`),true,`Resume link fits at ${width}px`);
      }
      await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await client.evaluate(`[...document.querySelectorAll('main button')].find(item=>item.textContent==='Continue to Stripe').click()`);
      for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Checkout link expired')`);i++)await wait(50);
      assert.match(await client.evaluate('document.body.innerText'),/Checkout link expired/,'An expiry between first check and click cannot redirect');
      assert.deepEqual(await client.evaluate('window.finalizeCalls'),Array.from({length:2},()=>({sessionId:'cs_test_fixture',resumeUnpaid:true})));
    }
  }
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?resume-open`});
  const resumeAction = `[...document.querySelectorAll('main button')].find(item=>item.textContent==='Continue to Stripe')`;
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?resume-open&scope-switch`});
  for(let i=0;i<100&&!await client.evaluate(`!!(${resumeAction})`);i++)await wait(50);
  await client.evaluate(`(${resumeAction}).click()`);
  for(let i=0;i<100&&!await client.evaluate('!!window.finishSwitchResume');i++)await wait(50);
  await client.evaluate(`{sessionStorage.setItem('dbc_checkout_payment_v1',JSON.stringify({sessionId:'cs_test_fixture',basket:'new-basket',scope:'account:another-account',savedAt:Date.now()}));window.switchAccount()}`);
  await wait(50);
  await client.evaluate('window.finishSwitchResume()');
  for(let i=0;i<100&&!await client.evaluate(`!!(${resumeAction})`);i++)await wait(50);
  assert.equal(await client.evaluate('location.hostname'),'127.0.0.1','A previous account click cannot navigate after the account changes');
  assert.equal(await client.evaluate(`!!(${resumeAction})`),true,'The current account may explicitly continue its own matching checkout');
  assert.equal(await client.evaluate('window.finalizeCalls.length'),3,'The new account gets a fresh status check rather than reusing the old response');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?resume-open`});
  for(let i=0;i<100&&!await client.evaluate(`!!(${resumeAction})`);i++)await wait(50);
  await client.evaluate(`window.expireRestoredCheckout=true;window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))`);
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Checkout link expired')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Checkout link expired/,'Restoring a receipt from browser history refreshes the payment status');
  assert.deepEqual(await client.evaluate('window.finalizeCalls'),Array.from({length:2},()=>({sessionId:'cs_test_fixture',resumeUnpaid:true})));
  assert.equal(await client.evaluate(`!!(${resumeAction})`),false);
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?resume-open&paused-on-click`});
  for(let i=0;i<100&&!await client.evaluate(`!!(${resumeAction})`);i++)await wait(50);
  await client.evaluate(`(${resumeAction}).click()`);
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Checkout is paused')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Checkout is paused/);
  assert.equal(await client.evaluate(`!!(${resumeAction}) || !!document.querySelector('a[href="/cart"]')`),false);
  assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
  await client.evaluate(`[...document.querySelectorAll('main button')].find(item=>item.textContent==='Check payment again').click()`);
  for(let i=0;i<100&&!await client.evaluate(`!!(${resumeAction})`);i++)await wait(50);
  assert.equal(await client.evaluate(`!!(${resumeAction})`),true,'After reopening, a manual status check restores only the same checkout');
  assert.equal(await client.evaluate('window.finalizeCalls.length'),3);
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?resume-open&reservation-unavailable`});
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('original equipment reservation')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/couldn’t verify the original equipment reservation/);
  assert.equal(await client.evaluate(`!!(${resumeAction}) || !!document.querySelector('a[href="/cart"]')`),false);
  assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
  await client.evaluate(`Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copiedCheckoutReference=text}},configurable:true})`);
  const supportReference = `[...document.querySelectorAll('main button')].find(item=>item.textContent==='Copy checkout reference')`;
  assert(await client.evaluate(`!!(${supportReference})`),'The renter can copy the checkout reference for support');
  await client.evaluate(`(${supportReference}).click()`);
  for(let i=0;i<30&&!await client.evaluate('!!window.copiedCheckoutReference');i++)await wait(30);
  assert.equal(await client.evaluate('window.copiedCheckoutReference'),'cs_test_fixture');
  await client.evaluate(`navigator.clipboard.writeText=async()=>{throw new Error('Clipboard unavailable')}`);
  await client.evaluate(`(${supportReference}).click()`);
  for(let i=0;i<30&&!await client.evaluate(`!!document.querySelector('input[aria-label="Checkout reference"]')`);i++)await wait(30);
  assert.equal(await client.evaluate(`document.querySelector('input[aria-label="Checkout reference"]')?.value`),'cs_test_fixture');
  assert.equal(await client.evaluate(`document.activeElement?.selectionEnd`),'cs_test_fixture'.length,'The manual copy fallback focuses and selects the reference');
  assert.equal(await client.evaluate(`document.querySelector('main a[href^="/contact"]')?.getAttribute('href')`),'/contact','The reference stays out of navigated URLs');
  assert.equal(await client.evaluate('window.finalizeCalls.length'),1,'Copying the reference has no effect on payment');
  await client.evaluate(`[...document.querySelectorAll('main button')].find(item=>item.textContent==='Check payment again').click()`);
  for(let i=0;i<100&&!await client.evaluate(`!!(${resumeAction})`);i++)await wait(50);
  assert.equal(await client.evaluate(`!!(${resumeAction})`),true);
  assert.equal(await client.evaluate('window.finalizeCalls.length'),2);
  await client.cmd('Fetch.enable',{patterns:[{urlPattern:'https://checkout.stripe.com/*'}]});
  let interceptedStripePath;
  const stopWatchingStripe = client.on(event=>{
    if(event.method!=='Fetch.requestPaused')return;
    interceptedStripePath=event.params.request.url;
    void client.cmd('Fetch.failRequest',{requestId:event.params.requestId,errorReason:'Aborted'});
  });
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?resume-open`});
  const continueButton = `[...document.querySelectorAll('main button')].find(item=>item.textContent==='Continue to Stripe')`;
  for(let i=0;i<100&&!await client.evaluate(`!!(${continueButton})`);i++)await wait(50);
  assert.equal(interceptedStripePath,undefined,'Loading the receipt never navigates to Stripe automatically');
  await client.evaluate(`(() => {
    const resume = (${continueButton});
    const recheck = [...document.querySelectorAll('main button')].find(item=>item.textContent==='Check payment again');
    resume.click();
    recheck.click();
  })()`);
  for(let i=0;i<100&&!interceptedStripePath;i++)await wait(50);
  assert.match(interceptedStripePath,/^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_fixture(?:#original)?$/);
  assert.equal(await client.evaluate('window.finalizeCalls.length'),2,'Two actions in the same event batch keep a single recheck and the first intent');
  stopWatchingStripe();
  await client.cmd('Fetch.disable');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('stock review')`);attempt++)await wait(50);
  const screenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-checkout-stock-review-fixture.png',Buffer.from(screenshot.data,'base64'));
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?analytics-read-error&confirmed-rental`});
  for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('stock review')`);attempt++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Payment received · stock review/,'An optional analytics read cannot hide payment or stock status');
  assert.deepEqual(await client.evaluate('window.purchaseEvents'),[]);
  assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null,'Analytics failure does not stop reconciliation of the paid basket');
  await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const originalSet=Storage.prototype.setItem; Storage.prototype.setItem=function(key,value){if(key==='dbc_checkout_payment_v1'){const binding=JSON.parse(value);if(!location.search.includes('legacy-foreign'))binding.scope??='guest';binding.draft='paid-draft';originalSet.call(this,'dbc_checkout_draft_v1:guest',location.search.includes('newdraft')?'new-draft':'paid-draft');value=JSON.stringify(binding)}return originalSet.call(this,key,value)}`});
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?paid-draft`});for(let attempt=0;attempt<100&&!await client.evaluate(`window.clearCalls`);attempt++)await wait(50);assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_draft_v1:guest')`),null,'A paid original checkout removes its unchanged draft');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?newdraft`});for(let attempt=0;attempt<100&&!await client.evaluate(`window.clearCalls`);attempt++)await wait(50);assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_draft_v1:guest')`),'new-draft','A newer draft survives an older payment');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?delivery-draft`});for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText?.includes('Delivery confirmed')||!!document.querySelector('a[href="/verify"]')`);attempt++)await wait(50);assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_draft_v1:guest')`),'paid-draft','A delivery payment cannot remove a rental checkout draft');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?verify`});for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('a[href="/verify"]')`);attempt++)await wait(100);assert.equal(await client.evaluate(`!!document.querySelector('a[href="/verify"]')`),true,'A separate verification-pending result still reaches the verification component');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?delivery`});for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText?.includes('Delivery confirmed')||!!document.querySelector('a[href="/verify"]')`);attempt++)await wait(50);assert.equal(await client.evaluate(`window.clearCalls||0`),0,'A delivery payment cannot clear a separate basket');assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
  for(const [suffix,heading,notice] of [['delivery','Delivery confirmed',/rental conversation has the updated delivery details/i],['delivery-needs-review','Delivery payment under review',/delivery is not confirmed.*do not pay again/i]]){
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${suffix}`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('#checkout-result-heading')||!!document.querySelector('a[href="/verify"]')`);attempt++)await wait(50);
    const result=await client.evaluate(`({heading:document.querySelector('h1')?.textContent,copy:document.body.innerText,verify:!!document.querySelector('a[href="/verify"]'),href:document.querySelector('a[href*="#chat"]')?.getAttribute('href'),clearCalls:window.clearCalls||0})`);
    assert.equal(result.heading,heading,'A delivery-only checkout returns to an explicit delivery result');
    assert.match(result.copy,notice);
    assert.deepEqual({verify:result.verify,href:result.href,clearCalls:result.clearCalls},{verify:false,href:'/account?rental=booking-fixture#chat',clearCalls:0},'Delivery return links to the existing rental and leaves verification and the basket alone');
    await wait(50);
    assert.deepEqual(await client.evaluate('window.purchaseEvents'),[],'A delivery-only return does not report the full original rental again as a purchase');
  }
  for(const [suffix,heading,notice] of [['extension','Extension confirmed',/updated return dates/i],['extension-review','Extension not applied',/original return times still apply.*do not pay again/i]]){
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${suffix}`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('#checkout-result-heading')||!!document.querySelector('a[href="/verify"]')`);attempt++)await wait(50);
    const result=await client.evaluate(`({heading:document.querySelector('h1')?.textContent,copy:document.body.innerText,verify:!!document.querySelector('a[href="/verify"]'),href:document.querySelector('a[href*="#chat"]')?.getAttribute('href'),clearCalls:window.clearCalls||0})`);
    assert.equal(result.heading,heading,'An extension payment returns to its own settlement result');
    assert.match(result.copy,notice);
    assert.deepEqual({verify:result.verify,href:result.href,clearCalls:result.clearCalls},{verify:false,href:'/account?rental=booking-fixture#chat',clearCalls:0},'Extension checkout goes to the existing rental and leaves verification and the basket alone');
    assert.deepEqual(await client.evaluate('window.purchaseEvents'),[],'Extension checkout does not report the full original rental again as a purchase');
  }
  for (const [status,heading,copy] of [
    ['exchange_pending','Equipment change payment received',/existing rental remains in place/i],
    ['refund_pending','Equipment change not completed',/reconciled for a refund/i],
    ['refunded','Equipment change not completed',/has been refunded/i],
    ['applied','Equipment change confirmed',/updated equipment/i],
  ]) {
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?exchange-return&status=${status}`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('#checkout-result-heading')||!!document.querySelector('a[href="/verify"]')`);attempt++)await wait(50);
    const result=await client.evaluate(`({heading:document.querySelector('h1')?.textContent,copy:document.body.innerText,verify:!!document.querySelector('a[href="/verify"]'),href:document.querySelector('a[href*="#chat"]')?.getAttribute('href')})`);
    assert.equal(result.heading,heading);
    assert.match(result.copy,copy);
    assert.deepEqual({verify:result.verify,href:result.href},{verify:false,href:'/account?rental=booking-fixture#chat'});
    assert.deepEqual(await client.evaluate('window.purchaseEvents'),[]);
  }
  for(const [suffix,heading,notice] of [['price-change','Rental price updated',/updated price.*rental conversation/i],['price-change-review','Rental price change not applied',/original price still applies.*do not pay again/i]]){
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${suffix}`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('#checkout-result-heading')||!!document.querySelector('a[href="/verify"]')`);attempt++)await wait(50);
    const result=await client.evaluate(`({heading:document.querySelector('h1')?.textContent,copy:document.body.innerText,verify:!!document.querySelector('a[href="/verify"]'),href:document.querySelector('a[href*="#chat"]')?.getAttribute('href'),clearCalls:window.clearCalls||0})`);
    assert.equal(result.heading,heading,'A price adjustment payment returns to its own settlement result');
    assert.match(result.copy,notice);
    assert.deepEqual({verify:result.verify,href:result.href,clearCalls:result.clearCalls},{verify:false,href:'/account?rental=booking-fixture#chat',clearCalls:0},'Price-change checkout goes to the existing rental and leaves verification and the basket alone');
    assert.deepEqual(await client.evaluate('window.purchaseEvents'),[],'Price changes do not report the original rental again as a purchase');
  }
  for(const [status,heading,notice] of [
    ['scheduled','Items added to your rental',/now include the extra items/i],
    ['draft_applied','Equipment update saved',/rental conversation.*updated kit/i],
    ['needs_review','Equipment update under review',/checking equipment availability.*do not pay again/i],
    ['refund_pending','Equipment update not applied',/refund is processing/i],
    ['refunded','Equipment update not applied',/payment has been refunded/i],
    ['expired','Equipment update not applied',/payment link has closed/i],
  ]){
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?addition-return&status=${status}`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('#checkout-result-heading')`);attempt++)await wait(50);
    const result=await client.evaluate(`({heading:document.querySelector('h1')?.textContent,copy:document.body.innerText,href:document.querySelector('a[href*="#chat"]')?.getAttribute('href'),clearCalls:window.clearCalls||0})`);
    assert.equal(result.heading,heading,'An equipment add-on shows its own authoritative payment result');
    assert.match(result.copy,notice);
    assert.deepEqual({href:result.href,clearCalls:result.clearCalls},{href:'/account?rental=booking-fixture#chat',clearCalls:0},'An add-on return opens the rental chat without clearing a separate basket');
  }
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?changed`});for(let attempt=0;attempt<100&&!await client.evaluate(`window.clearCalls`);attempt++)await wait(50);assert.equal(await client.evaluate(`window.clearCalls`),1);assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null,'A mismatched payment binding is retired without clearing the new basket');assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_resume_v1')`),null,'A different basket keeps its resume state');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?hydrating`});for(let attempt=0;attempt<100&&!await client.evaluate(`typeof window.finishHydration==='function'&&document.body?.innerText?.includes('stock review')`);attempt++)await wait(50);assert.equal(await client.evaluate(`window.clearCalls||0`),0,'Paid completion waits for the basket to hydrate');await client.evaluate('window.finishHydration()');for(let attempt=0;attempt<100&&!await client.evaluate(`window.clearCalls`);attempt++)await wait(50);assert.equal(await client.evaluate(`window.clearCalls`),1,'The matching basket clears after hydration');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?accountloading`});for(let attempt=0;attempt<100&&!await client.evaluate(`typeof window.finishAccount==='function'&&document.body?.innerText?.includes('stock review')`);attempt++)await wait(50);assert.equal(await client.evaluate(`window.clearCalls||0`),0,'Paid completion waits for account identity to load');await client.evaluate('window.finishAccount()');for(let attempt=0;attempt<100&&!await client.evaluate(`window.clearCalls`);attempt++)await wait(50);assert.equal(await client.evaluate(`window.clearCalls`),1,'The matching basket clears after identity loads');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?queued`});for(let attempt=0;attempt<100&&!await client.evaluate(`typeof window.releaseCleanup==='function'`);attempt++)await wait(50);assert.equal(await client.evaluate(`typeof window.releaseCleanup`),'function');await client.evaluate(`sessionStorage.setItem('dbc_checkout_payment_v1',JSON.stringify({sessionId:'cs_new',basket:'paid-basket',savedAt:Date.now()}));window.releaseCleanup()`);await wait(100);assert.equal(await client.evaluate(`window.clearedBasket||false`),false,'A queued cleanup cannot clear a basket after a newer checkout begins');assert.equal(await client.evaluate(`JSON.parse(sessionStorage.getItem('dbc_checkout_payment_v1')).sessionId`),'cs_new','A newer checkout binding survives an older success page');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?retrycleanup`});for(let attempt=0;attempt<100&&await client.evaluate(`(window.clearCalls||0)<2`);attempt++)await wait(50);assert.equal(await client.evaluate(`window.clearCalls`),2,'a pending reconciliation is retried');assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null,'the checkout binding clears only after a successful retry');
  const accelerated=await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.search.includes('exhaustcleanup')){const original=window.setTimeout;window.setTimeout=(callback,delay,...args)=>original(callback,delay>=1000?1:delay,...args)}`});await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?exhaustcleanup`});for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('Retry basket refresh')`);attempt++)await wait(50);assert.match(await client.evaluate('document.body.innerText'),/payment is recorded.*don’t pay again/i);assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null,'exhaustion preserves the checkout binding');await client.evaluate(`{window.allowCleanup=true;window.holdManualRefresh=true;const button=[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry basket refresh');button.focus();button.click()}`);
  for(let i=0;i<100&&!await client.evaluate('!!window.releaseCleanup');i++)await wait(50);
  assert.equal(await client.evaluate("document.activeElement?.textContent"),'Refreshing…');
  assert.equal(await client.evaluate("document.activeElement?.getAttribute('aria-disabled')"),'true');
  await client.evaluate('window.releaseCleanup()');
  for(let i=0;i<100&&!await client.evaluate("document.activeElement?.id==='checkout-result-heading'");i++)await wait(50);
  assert.equal(await client.evaluate("document.activeElement?.id"),'checkout-result-heading');
  for(let attempt=0;attempt<100&&await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')!==null`);attempt++)await wait(50);assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null,'manual retry can finish the pending refresh');await client.cmd('Page.removeScriptToEvaluateOnNewDocument',{identifier:accelerated.identifier});
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?different-scope`});
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('stock review')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Payment received · stock review/);
  assert.equal(await client.evaluate('window.clearCalls||0'),0,'A signed-out receipt cannot retire another account’s payment reference');
  assert.equal(await client.evaluate(`JSON.parse(sessionStorage.getItem('dbc_checkout_payment_v1')).scope`),'account:another-account');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?resume-open&different-scope`});
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Payment not confirmed yet')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Payment not confirmed yet/);
  assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent==='Continue to Stripe')`),false);
  assert.deepEqual(await client.evaluate('window.finalizeCalls[0]'),{sessionId:'cs_test_fixture'},'A different account cannot request activation of the older payment link');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?expired-finalize&different-scope`});
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Checkout link expired')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Checkout link expired/);
  assert.equal(await client.evaluate(`JSON.parse(sessionStorage.getItem('dbc_checkout_payment_v1')).scope`),'account:another-account');
  assert.equal(await client.evaluate('window.bindingRefreshes'),0,'Expiry from another account does not clear or announce a changed local binding');
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?resume-open&legacy-foreign`});
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Payment not confirmed yet')`);i++)await wait(50);
  assert.match(await client.evaluate('document.body.innerText'),/Payment not confirmed yet/);
  assert.deepEqual(await client.evaluate('window.finalizeCalls[0]'),{sessionId:'cs_test_fixture'},'A legacy fingerprint owned by a different account cannot activate a payment link');
  assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Continue to Stripe')`),false);
  for (const expired of [false,true]) {
    const scenario=expired?'expired-finalize':'resume-open';
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${scenario}&accountloading`});
    const title=expired?'Checkout link expired':'Payment not confirmed yet';
    for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes(${JSON.stringify(title)})`);i++)await wait(50);
    assert.match(await client.evaluate('document.body.innerText'),new RegExp(title));
    assert.deepEqual(await client.evaluate('window.finalizeCalls'),[{sessionId:expired?'cs_fixture':'cs_test_fixture'}]);
    assert.notEqual(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
    await client.evaluate('window.finishAccount()');
    if (expired) {
      for(let i=0;i<100&&await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')!==null`);i++)await wait(50);
      assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null);
      assert.equal(await client.evaluate('window.finalizeCalls.length'),1);
    } else {
      for(let i=0;i<100&&!await client.evaluate(`!!(${resumeAction})`);i++)await wait(20);
      assert.equal(await client.evaluate(`!!(${resumeAction})`),true);
      assert.deepEqual(await client.evaluate('window.finalizeCalls'),[{sessionId:'cs_test_fixture'},{sessionId:'cs_test_fixture',resumeUnpaid:true}]);
    }
  }
  const expireCleanup = await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
    if(location.search.includes('exhaustcleanup')){
      const original=window.setTimeout;
      window.setTimeout=(callback,delay,...args)=>original(callback,delay>=1000?1:delay,...args);
    }
  `});
  await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?exhaustcleanup&superseded`});
  for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Retry basket refresh')`);i++)await wait(50);
  await client.evaluate(`{
    window.allowCleanup=true;window.holdManualRefresh=true;
    const button=[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry basket refresh');button.focus();button.click();
  }`);
  for(let i=0;i<100&&!await client.evaluate('!!window.releaseCleanup');i++)await wait(50);
  await client.evaluate(`sessionStorage.setItem('dbc_checkout_payment_v1',JSON.stringify({sessionId:'cs_new',basket:'new-basket',savedAt:Date.now()}));window.releaseCleanup()`);
  for(let i=0;i<100&&!await client.evaluate("document.activeElement?.id==='checkout-result-heading'");i++)await wait(50);
  assert.equal(await client.evaluate("document.activeElement?.id"),'checkout-result-heading');
  assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Refreshing the basket|Retry basket refresh/);
  assert.equal(await client.evaluate(`JSON.parse(sessionStorage.getItem('dbc_checkout_payment_v1')).sessionId`),'cs_new');
  assert.equal(await client.evaluate('window.clearedBasket||false'),false);
  await client.cmd('Page.removeScriptToEvaluateOnNewDocument',{identifier:expireCleanup.identifier});
  console.log('PASS actual checkout success component: paid stock-review result renders review message and conversation, not verification; verification-pending uses its own path. Synthetic action fixture.');
 }finally{
  if(client){try{await Promise.race([client.cmd('Browser.close'),wait(2000)])}catch{}client.close()}
  if(chrome.exitCode===null){try{process.kill(-chrome.pid,'SIGTERM')}catch{}await Promise.race([new Promise(resolve=>chrome.once('exit',resolve)),wait(2000)])}
  try{process.kill(-chrome.pid,'SIGKILL')}catch{}
  await new Promise(resolve=>server.close(resolve));
  await fs.promises.rm(temporary,{recursive:true,force:true,maxRetries:20,retryDelay:200});
 }
})().catch(error=>{console.error(error);process.exitCode=1});
