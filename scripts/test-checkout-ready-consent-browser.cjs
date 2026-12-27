const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const esbuild = require('esbuild');
const source = fs.readFileSync('scripts/test-membership-browser.cjs', 'utf8');
const connect = new Function('require', source.slice(0, source.indexOf('const { ConvexHttpClient }')) + '\nreturn connect;')(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const fixture = `import React,{useSyncExternalStore} from 'react';
const noop=()=>{};
const listeners=new Set();let membership=null;let items=JSON.parse(localStorage.getItem('dbc_cart_v1')||'null')||[{key:'fixture',listingId:'fixture',title:'Fixture camera | Search tags: cinema, FX',start:'2030-11-06',end:'2030-11-07',pickupTime:'10:00',returnTime:'18:00',days:2,total:100,deposit:800}];
function save(next){items=next;localStorage.setItem('dbc_cart_v1',JSON.stringify(items));listeners.forEach(listener=>listener())}const subscribe=listener=>{listeners.add(listener);return()=>listeners.delete(listener)};
export const useCart=()=>{const value=useSyncExternalStore(subscribe,()=>items);window.changeKit=()=>save(items.map(x=>({...x,total:120})));window.markUnavailable=()=>save(items.map(x=>({...x,fixtureUnavailable:true})));window.markAvailable=()=>save(items.map(x=>({...x,fixtureUnavailable:false})));window.selectMembership=value=>{membership=value;save([...items])};return {hydrated:true,checkoutBasketIsCurrent:()=>!window.checkoutBasketChanged,checkoutScope:'guest',items:value,subtotal:100,eligibleSubtotal:100,depositTotal:value.reduce((sum,item)=>sum+item.deposit,0),membership,setMembership:value=>{membership=value;save([...items])},remove:key=>save(items.filter(x=>x.key!==key)),clear:()=>save([]),duplicateItem:noop,updateDatesAsync:async (key,start,end,total,pickupTime,returnTime)=>save(items.map(x=>x.key===key?{...x,start,end,total,pickupTime,returnTime}:x)),updateAllTimesAsync:async (pickupTime,returnTime,totals)=>save(items.map((x,index)=>({...x,pickupTime,returnTime,total:totals[index]})))}};
export const useAccount=()=>({loading:false,me:null,token:null});
export const useCreditBalance=()=>null;export const usePromo=()=>({applied:null});
export const useCheckoutStatus=()=>({settings:useQuery('settings',{}),enabled:true,loading:false,cancellationProtection:true,cancellationPolicyVersion:'2026-12-v35'});
export const useBasketPrice=()=>({quote:null,recommendations:[],unavailableListingIndices:[]});
export const useCartStockCheck=()=>({ready:true,needsTimes:items.some(item=>!item.pickupTime||!item.returnTime),availability:{fixture:{ok:true}},lineAvailability:items.map(item=>({ok:!item.fixtureUnavailable})),recheck:async()=>{window.cartStockRefreshCount=(window.cartStockRefreshCount??0)+1;if(window.refreshStockAsUnavailable){window.refreshStockAsUnavailable=false;window.markUnavailable()}return {availability:{fixture:{ok:!items[0]?.fixtureUnavailable}}}}});
export const CartQuoteActions=()=>null;export const SaveShootKitButton=()=>null;export const SharedKitLoader=()=>null;export const CartMismatchWarnings=()=>null;export const ShootKitAddedNotice=()=>null;export const ClosedDayNotice=()=>null;export const ProductionBillingFields=()=>null;export const CheckoutEquipmentEnquiry=()=>null;export const useFreshVerification=()=>false;export const getSessionId=()=>null;export const getCheckoutRecoverySessionId=()=>"synthetic-checkout-session";
const slots=Array.from({length:14},(_,i)=>String(i+9).padStart(2,'0')+':00');const pairs=slots.flatMap(pickupTime=>slots.map(returnTime=>({pickupTime,returnTime})));const availability={fixture:{ok:true,available:1}};const availabilityLines=args=>{window.lastDateAvailability=args.items;return {grouped:{fixture:{ok:args.items.length===1,available:0}},lines:args.items.map((item,index)=>({ok:index===0,available:index===0?1:0}))}};export const useQuery=(key,args)=>key==='settings'?{checkoutProfilePhotoRequired:false}:(key==='slots'||key==='single-slots')?(key==='slots'&&location.search.includes('shared-slots-delayed')&&!args?.readAttempt?undefined:key==='slots'&&location.search.includes('shared-slots-delayed')&&!window.sharedStockRefreshArgs?{stockStatus:'refresh_required'}:{stockStatus:'fresh',available:true,validPairs:pairs,pickupSlots:slots,returnSlots:slots}):key==='cart-stock'?availability:key==='cart-stock-lines'&&args!=='skip'?availabilityLines(args):undefined;export const useQueries=requests=>Object.fromEntries(Object.entries(requests).map(([name,{query,args}])=>[name,useQuery(query,args)]));export const useConvex=()=>({query:async(key,args)=>key==='cart-stock-lines'?availabilityLines(args):availability});const quote=async args=>{window.priceQuoteCalls=(window.priceQuoteCalls??0)+1;if(window.failCourierOrderQuote){window.failCourierOrderQuote=false;throw courierUnavailable()}if(window.holdNextPriceQuote&&args.items.every(item=>item.pickupTime==='11:00')){window.holdNextPriceQuote=false;window.heldQuoteArgs=args;await new Promise(resolve=>window.releaseHeldQuote=resolve)}if(window.holdProofRenewal)await new Promise(resolve=>window.releaseProofRenewal=resolve);if(window.failProofRenewal){window.failProofRenewal=false;throw Error('Network failed during quote renewal')}return {items:args.items,quoteProof:location.search==='?pickup-renewal'?String(Date.now()+15*60*1000)+'.'+'a'.repeat(64):'fixture-proof',quoteSemantic:sessionStorage.getItem('quote-semantic')||'fixture-a',combinedTotalDue:args.items[0].total+(args.deliveryFee??0),subtotal:args.items[0].total,quotedDeliveryFee:args.deliveryFee,replacementValue:800,securityPolicyVersion:location.search==='?signed-handoff'?'2026-11-immediate-claim-v3':'2026-11-setup-intent-v1',savedCardLimit:50,depositAmount:0,depositHoldAmount:0,recommendations:[],cancellationProtectionEnabled:true}};
const courierUnavailable=()=>{const error=Error('Courier temporarily unreachable');error.data={code:'DELIVERY_QUOTE_UNAVAILABLE',message:error.message,retryable:true};return error};
const deliveryQuote=async args=>{
  if(window.holdDeliveryRefresh)await new Promise(resolve=>window.releaseDeliveryRefresh=resolve);
  const failure=window.courierRenewalFailure;
  window.courierRenewalFailure=undefined;
  if(failure==='transport')throw Error('Courier network request failed');
  if(failure==='provider')return {ok:false,reason:'Courier temporarily unreachable',retryable:true};
  if(failure==='postcode')return {ok:false,reason:'This postcode is outside the delivery area'};
  const fee=window.deliveryFare??12;
  return {ok:true,fee,groups:args.groups.map(group=>({...group,oneWayFee:fee/2,roundTripFee:fee,fee}))};
};
export const useAction=key=>key==='checkout.priceQuote'?quote:key==='start'?async args=>{window.checkoutAttempt=args;if(location.search==='?signed-handoff')return fetch('/fixture-signed-handoff',{method:'POST',body:JSON.stringify(args)}).then(async response=>{if(!response.ok)throw Error(await response.text());return response.json()});if(window.rejectPaymentReadiness){const error=Error('private provider diagnostic');error.data={code:window.rejectPaymentReadiness};window.rejectPaymentReadiness=null;throw error}if(window.failCourierPayment){window.failCourierPayment=false;throw courierUnavailable()}if(Number(args.expectedQuoteProof?.split('.')[0])<=Date.now()){const error=Error('Quote expired');error.data={code:'CHECKOUT_TERMS_CHANGED',freshAcceptanceRequired:true,message:'Review the updated quote'};throw error}if(window.rejectNextStock){window.rejectNextStock=false;const error=Error('Equipment no longer available');error.data={code:'CHECKOUT_STOCK_REJECTED',freshAcceptanceRequired:true,lineIndex:0,message:'Equipment no longer available. Review your basket.'};throw error}if(window.failNextStockCheck){window.failNextStockCheck=false;const error=Error('Stock read unavailable');error.data={code:'STOCK_CHECK_UNAVAILABLE',message:'We could not check equipment availability.'};throw error}if(window.expireNextQuote){window.expireNextQuote=false;const error=Error('Quote expired');error.data={code:'CHECKOUT_TERMS_CHANGED',freshAcceptanceRequired:true,message:'Review the updated quote'};throw error}throw Error('Synthetic payment stopped')}:key==='delivery'?deliveryQuote:key==='refresh-stock'?async args=>{window.sharedStockRefreshArgs=args;return {checkedAt:Date.now(),availability:{},lines:[]}}:async()=>{throw Error('Unexpected synthetic action: '+key)};const mutate=async()=>{};const analyticsTrack=async event=>{await fetch('/fixture-analytics',{method:'POST',body:JSON.stringify(event)});};export const useMutation=key=>key==='track'?analyticsTrack:mutate;
export const api={rentalRequests:{checkoutOverlap:'rentalRequests.checkoutOverlap'},settings:{get:'settings'},checkout:{start:'start',priceQuote:'checkout.priceQuote'},accountBasketSnapshot:{acceptMembership:'accept-membership'},accountCodes:{request:'request'},delivery:{quote:'delivery'},analytics:{track:'track'},availability:{forCheckoutTimeSlots:'slots',forTimeSlots:'single-slots',forCart:'cart-stock',forCartLines:'cart-stock-lines'},sync:{refreshCartStock:'refresh-stock'},accounts:{checkoutVerification:'verification'},bookings:{recoveryStock:'recovery'}};
export const RENTAL_DRAFT_RELEASE_READY=true;
export const IconLock=()=>null,IconCheck=()=>null,IconPin=()=>null,IconArrowRight=()=>null,IconX=()=>null,SiteHeader=({checkoutProgress})=>checkoutProgress??null,CheckoutMembership=()=>null,CheckoutLoopBanner=()=>null,GearLoopBanner=()=>null,CartPlanning=()=>null,KitCompatibility=()=>null,Recommendations=()=>null,CartThirdDayOffer=()=>null,BasketRecoveryStatus=()=>null,CheckoutPauseNotice=()=>null,CancellationProtectionSummary=()=>null,CheckoutCode=()=>null,CartStockNotice=()=>null,AvatarUpload=()=>null,SmartImage=()=>null,CheckoutAccessoryOffers=()=>null,NextAvailableRentalOptions=()=>null,CancellationPolicyQuickGuide=()=>null,AccountProfileReadRecovery=()=>null;
export const ReplacementSets=({item,onReviewComponent})=><button data-testid="fixture-replacement" onClick={()=>onReviewComponent(item.key,'alternative')}>Review replacement</button>;
export const ComponentReplacementReview=({onClose})=><button data-testid="fixture-close-replacement" onClick={()=>{onClose();window.markAvailable()}}>Close replacement</button>;
export const CHECKOUT_PAUSED_MESSAGE='paused';`;
  const bundle = await esbuild.build({ stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: `import React from 'react';import{createRoot}from'react-dom/client';import Checkout from './src/app/checkout/page';import Cart from './src/app/cart/page';import {applyConsent} from './src/lib/analytics';window.applyFixtureConsent=applyConsent;createRoot(document.getElementById('root')).render(location.pathname==='/cart'?<Cart/>:<Checkout/>);` }, bundle: true, write: false, outdir:'/tmp/dbc-ready-bundle', jsx:'automatic', define:{'process.env.NODE_ENV':'"production"','process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_REVIEW':'"true"','process.env':'{}'}, plugins: [{ name:'synthetic-checkout', setup(build) {
    build.onResolve({filter:/^\.\.\/\.\.\/\.\.\/shared\/rentalAgreementRelease$/},()=>({path:'fixture',namespace:'fixture'}));
    build.onResolve({filter:/^@\/components\/cart\/CartItemTimes$/},()=>({path:path.resolve('src/components/cart/CartItemTimes.tsx')}));
    build.onResolve({filter:/^@\/components\/cart\/CartItemDates$/},()=>({path:path.resolve('src/components/cart/CartItemDates.tsx')}));
    build.onResolve({filter:/^@\/components\/checkout\/(CheckoutAccessoryRecovery|CheckoutPhotoPreview|CheckoutRemoveUnavailable|CheckoutStepGlyph|DeliveryAddressLookup|DeliveryPostcodeSelector|CheckoutParts)$/},args=>({path:path.resolve('src',args.path.slice(2)+'.tsx')}));
    build.onResolve({filter:/^@\/components\/cart\/CancellationProtection$/},()=>({path:path.resolve('src/components/cart/CancellationProtection.tsx')}));
    build.onResolve({filter:/^@\/lib\/convexHttpSite$/},()=>({path:'fixture-convex-site',namespace:'fixture'}));
    build.onLoad({filter:/^fixture-convex-site$/,namespace:'fixture'},()=>({contents:'export const convexHttpSiteUrl=()=>location.origin;',loader:'js'}));
    build.onResolve({filter:/^@\/components\/cart\/useLondonRentalDay$/},()=>({path:path.resolve('src/components/cart/useLondonRentalDay.ts')}));
    build.onResolve({filter:/^@\/components\/cart\/useAsyncCartAction$/},()=>({path:path.resolve('src/components/cart/useAsyncCartAction.ts')}));
    build.onResolve({filter:/^\.\/CartProvider$/},()=>({path:'fixture',namespace:'fixture'}));
    build.onResolve({filter:/^(convex\/react|@cvx\/_generated\/api|@\/components\/|@\/lib\/session)/},()=>({path:'fixture',namespace:'fixture'}));
    build.onResolve({filter:/^next\/link$/},()=>({path:'link',namespace:'fixture'}));
    build.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'fixture'}));
    build.onResolve({filter:/^@\/lib\//},args=>({path:path.resolve('src/lib',args.path.slice(6)+'.ts'),namespace:'file'}));
    build.onLoad({filter:/fixture/,namespace:'fixture'},()=>({contents:fixture,loader:'jsx',resolveDir:process.cwd()}));
    build.onLoad({filter:/link/,namespace:'fixture'},()=>({contents:`import React from 'react';export default function Link({children,...props}){return <a {...props}>{children}</a>}`,loader:'jsx',resolveDir:process.cwd()}));
    build.onLoad({filter:/navigation/,namespace:'fixture'},()=>({contents:`export const useRouter=()=>({push:path=>{location.href=path}});`,loader:'js'}));
  }}] });
  const globalStyles = path.resolve('src/app/globals.css');
  const globalCss = await require('postcss')([require('@tailwindcss/postcss')()]).process(fs.readFileSync(globalStyles, 'utf8'), { from: globalStyles });
  const js = bundle.outputFiles.find(file => file.path.endsWith('.js')).text;
  const css = `${globalCss.css}\n${bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? ''}`;
  const analyticsNetwork=[];
  const server=http.createServer((req,res)=>{if(req.url==='/fixture-signed-handoff'&&req.method==='POST'){
    let body='';
    req.on('data',chunk=>{body+=chunk});
    req.on('end',()=>{
      try {
        const output=execFileSync(process.execPath,[path.join(__dirname,'test-assessment-deposit-checkout.cjs')],{
          input:body,encoding:'utf8',env:{...process.env,DBC_ASSERT_BROWSER_CHECKOUT_HANDOFF:'1'},
        });
        const payment=JSON.parse(output);
        const destination=new URL(payment.url);
        assert.equal(destination.origin,'https://fixture.invalid');
        res.setHeader('content-type','application/json');
        res.end(JSON.stringify({...payment,url:new URL(destination.pathname,`http://127.0.0.1:${server.address().port}`).href}));
      } catch(error) {
        res.statusCode=500;
        res.end(error.stderr?.toString()||String(error));
      }
    });
    return;
  }
  if(req.url?.startsWith('/payment/')){res.end('Synthetic payment destination');return;}
  if(req.url==='/fixture-analytics'){let body='';req.on('data',chunk=>{body+=chunk});req.on('end',()=>{analyticsNetwork.push(JSON.parse(body));res.writeHead(204);res.end()});return;}if(req.url==='/checkout-profile-photo'&&req.method==='POST'){res.setHeader('content-type','application/json');return res.end(JSON.stringify({capability:'a'.repeat(43)}));}if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(js)}if(req.url==='/bundle.css'){res.setHeader('content-type','text/css');return res.end(css)}res.setHeader('content-type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/bundle.css"><div id="root"></div><script src="/bundle.js"></script>')});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-ready-consent-'));
  const chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: temporary, binary: '/opt/google/chrome/chrome' })).chrome;
  let client;
  try {
    let port;for(let attempt=0;attempt<100;attempt++){try{port=global.__dbcLaunch0.port;break}catch{await wait(100)}}assert(port);
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Runtime.enable');
    client.on(event=>{if(event.method==='Runtime.exceptionThrown')console.error(event.params.exceptionDetails.exception?.description||event.params.exceptionDetails.text)});
    const until=async expr=>{for(let attempt=0;attempt<120;attempt++){if(await client.evaluate(expr))return;await wait(50)}console.error(await client.evaluate(`document.body.innerText.slice(-1800)`));throw Error('Timed out: '+expr)};
    const fill=async(id,value)=>client.evaluate(`(()=>{const e=document.getElementById(${JSON.stringify(id)}),p=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    const uploadPhoto=()=>client.evaluate(`(()=>{const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['fixture-photo'],'profile.png',{type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await client.cmd('Network.enable');
    await client.cmd('Network.setBlockedURLs',{urls:['*://*.googletagmanager.com/*','*://*.google-analytics.com/*','*://*.analytics.google.com/*']});
    await client.cmd('Network.setUserAgentOverride',{userAgent:'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36'});
    await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`Object.defineProperty(navigator,'webdriver',{get:()=>false,configurable:true})`});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    if (process.env.DBC_TEST_LEGACY_PHONE_PAYMENT_LINK === '1') {
      await fill('co-phone','0000000000');
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="checkout-existing-payment-details"]')`), false, 'An invalid phone alone must not create a payment link');
      await client.evaluate(`(() => {
        const basket = JSON.stringify([['fixture','fixture','2030-11-06','2030-11-07','10:00','18:00','']]);
        sessionStorage.setItem('dbc_checkout_payment_v1', JSON.stringify({sessionId:'cs_test_fixture',basket:JSON.stringify({basket,membership:null,promo:null,scope:'guest'}),scope:'guest',savedAt:Date.now()}));
        window.dispatchEvent(new Event('dbc:checkout-payment-binding'));
      })()`);
      for (const width of [1280, 390]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await until(`(()=>{const e=document.querySelector('[data-testid="checkout-existing-payment-details"]');return !!e && e.getClientRects().length>0})()`);
        const href=await client.evaluate(`document.querySelector('[data-testid="checkout-existing-payment-details"]').getAttribute('href')`);
        assert.equal(href,'/checkout/success?session_id=cs_test_fixture');
        assert.equal(await client.evaluate(`(()=>{const e=document.querySelector('[data-testid="checkout-existing-payment-details"]'),r=document.createRange();r.selectNodeContents(e);return r.getClientRects().length})()`),1,'Recovery link text fits on one line');
      }
      await client.evaluate(`sessionStorage.removeItem('dbc_checkout_payment_v1');window.dispatchEvent(new Event('dbc:checkout-payment-binding'))`);
      await until(`!document.querySelector('[data-testid="checkout-existing-payment-details"]')`);
      console.log('PASS invalid legacy phone exposes only its bound existing payment on desktop and mobile; fixture providers only.');
      return;
    }
    await fill('co-email','fixture@example.invalid');await fill('co-name','Fixture Renter');await fill('co-phone','07000000000');await fill('co-billing-address','123 Fixture Street, London');await fill('co-billing-postcode','SW1A 1AA');
    await client.evaluate(`(() => {
      window.originalPhotoTimeout=window.setTimeout.bind(window);
      window.setTimeout=(callback,delay,...args)=>window.originalPhotoTimeout(callback,delay===20000?140:delay,...args);
      window.originalBitmap=window.createImageBitmap.bind(window);
      window.createImageBitmap=()=>new Promise(resolve=>window.releasePhotoBitmap=()=>{
        const canvas=document.createElement('canvas');
        canvas.width=2;canvas.height=2;
        resolve(window.originalBitmap(canvas));
      });
      const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();
      files.items.add(new File(['phone-photo'],'profile.avif',{type:'image/avif'}));
      input.files=files.files;
      input.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await until(`!!window.releasePhotoBitmap && document.body.innerText.includes('Preparing your photo')`);
    await until(`document.getElementById('co-checkout-photo-error')?.textContent.includes('could not prepare')`);
    assert.equal(await client.evaluate(`document.getElementById('co-checkout-photo').value`),'','A stalled conversion can be replaced');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'Unprepared photo stays ineligible');
    await client.evaluate(`window.setTimeout=window.originalPhotoTimeout;window.createImageBitmap=window.originalBitmap;window.releasePhotoBitmap()`);
    await wait(120);
    assert.doesNotMatch(await client.evaluate(`document.body.innerText`),/Photo ready/,'A late converted photo cannot reappear');
    await uploadPhoto();
    await until(`document.querySelector('[data-testid="checkout-progress-03"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-progress-03"]').closest('li').getAttribute('aria-current')==='step'`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);await fill('co-sig','Fixture Renter');
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked&&document.getElementById('co-sig').value==='Fixture Renter'`),true,'Ready fixture accepts terms and signature');
    for (const width of [1440, 390]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await client.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').click()`);
      await until(`document.querySelector('[data-testid="checkout-progress-02"]').closest('li').getAttribute('aria-current')==='step'`);
      if(width===390){
        const cta=await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="checkout-step-continue-02"]'),full=document.querySelector('[data-testid="checkout-step-continue-full-02"]'),compact=document.querySelector('[data-testid="checkout-step-continue-compact-02"]');return{label:compact?.textContent.trim(),fullDisplay:full&&getComputedStyle(full).display,compactDisplay:compact&&getComputedStyle(compact).display,accessibleName:button?.getAttribute('aria-label'),box:button?.getBoundingClientRect().toJSON()}})()`);
        assert.equal(cta.label,'Continue','390px checkout CTA uses the compact visible label');
        assert.equal(cta.fullDisplay,'none','390px checkout CTA hides the wrapping full label visually');
        assert.notEqual(cta.compactDisplay,'none','390px checkout CTA shows its compact label');
        assert.equal(cta.accessibleName,'Continue to agreements','390px checkout CTA keeps the full accessible action name');
        fs.writeFileSync('/tmp/dbc-checkout-cta-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      await client.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
      await until(`document.querySelector('[data-testid="checkout-progress-03"]').closest('li').getAttribute('aria-current')==='step'`);
      const agreements=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="rental-consent"]');return {labels:[...panel.querySelectorAll('[data-testid="checkout-agreement-title"]')].map(e=>e.textContent.trim()),links:[...panel.querySelectorAll('[data-testid="checkout-agreement-bundle-link"]')].map(e=>e.getAttribute('href')),checkboxes:panel.querySelectorAll('input[type="checkbox"]').length}})()`);
      assert.deepEqual(agreements.labels,['Rental terms','Cancellation & refunds','Saved card & return claims','Privacy & account terms'],`${width}px shows the four named agreement links`);
      const linkNames = await client.evaluate(`[...document.querySelectorAll('[data-testid="checkout-agreement-bundle-link"]')].map(link=>({title:link.querySelector('[data-testid="checkout-agreement-title"]').textContent.trim(),name:link.getAttribute('aria-label'),target:link.target}))`);
      assert(linkNames.every(link=>link.target==='_blank'&&link.name===`${link.title} (opens in a new tab)`), 'Screen readers announce each visible agreement title and the new tab');
      assert.equal(agreements.checkboxes,1,`${width}px has one agreement checkbox and no separate claim checkbox`);
      assert.equal(agreements.links.length,4);
      assert(agreements.links.every(href=>href&&href.startsWith('/')),`${width}px agreement links point to site documents`);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked&&document.getElementById('co-sig').value==='Fixture Renter'`),true,`${width}px navigating between Fulfilment and Agreements does not ask for accepted terms or signature again`);
    }
    await client.evaluate(`window.selectMembership({tier:'pro',intro:'trial',termsAccepted:true})`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false && !document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`);
    await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);await fill('co-sig','Fixture Renter');await wait(450);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked&&document.getElementById('co-sig').value==='Fixture Renter'`),true,'Signing after rental and account consent does not undo acceptance for a new membership');
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),true,'The renter can continue after accepting once and typing their signature; signing does not require a second acceptance');
    await client.evaluate(`window.selectMembership(null)`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false && !document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`);
    await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);await fill('co-sig','Fixture Renter');
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await client.evaluate(`window.markUnavailable()`);await until(`!!document.querySelector('[data-testid="fixture-replacement"]')`);
    await client.evaluate(`document.querySelector('[data-testid="fixture-replacement"]').click()`);
    await until(`!!document.querySelector('[data-testid="fixture-close-replacement"]')&&document.getElementById('co-sig').value===''`);
    assert.deepEqual(await client.evaluate(`({consent:document.querySelector('[data-testid="rental-agreement-checkbox"]').checked,consentDisabled:document.querySelector('[data-testid="rental-agreement-checkbox"]').disabled,signatureDisabled:document.getElementById('co-sig').disabled,payDisabled:document.querySelector('[data-testid="checkout-pay-button"]').disabled,originalTotal:!!document.querySelector('[data-testid="checkout-due"]'),pending:!!document.querySelector('[data-testid="replacement-summary-pending"]')})`),{consent:false,consentDisabled:true,signatureDisabled:true,payDisabled:true,originalTotal:false,pending:true},'A replacement never inherits or presents the original agreement, price or security terms');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="saved-card-consent-text"]').textContent`), /review updated security terms before confirming this kit change/i, 'Changed kits clearly require fresh security-term review without repeating the old allowance');
    await client.evaluate(`document.querySelector('[data-testid="fixture-close-replacement"]').click()`);await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),false,'Removing the change still requires fresh consent');
    await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);await fill('co-sig','Fixture Renter');
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await client.evaluate(`document.querySelector('[aria-label="Clear signature"]').click()`);
    await until(`document.getElementById('co-sig').value===''&&document.querySelector('[data-testid="checkout-pay-button"]').disabled`);
    assert.deepEqual(await client.evaluate(`({empty:document.getElementById('co-sig').value==='',accepted:document.querySelector('[data-testid="rental-agreement-checkbox"]').checked,disabled:document.querySelector('[data-testid="checkout-pay-button"]').disabled})`),{empty:true,accepted:true,disabled:true},'Clearing the signature preserves accepted terms and disables payment');
    await fill('co-sig','Fixture Renter');
    await fill('co-billing-postcode','WC2N 5EJ');await until(`document.getElementById('co-sig').value===''`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    if (!await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`)) await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await fill('co-sig','Fixture Renter');
    assert.equal(await client.evaluate(`document.getElementById('co-billing-postcode').value`),'WC2N 5EJ','Billing postcode is independently editable');
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    assert.deepEqual(analyticsNetwork,[],'Loading and completing the real checkout form sends no analytics request before consent');
    assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_analytics_attempt_v1')`),null);
    assert.equal(await client.evaluate(`!!document.querySelector('script[src*="googletagmanager.com"]')`),false,'The Google tag is absent before consent');
    await client.evaluate(`window.applyFixtureConsent('denied')`);
    assert.deepEqual(analyticsNetwork,[],'Rejecting analytics leaves the ready checkout untracked');
    await client.evaluate(`window.applyFixtureConsent('granted')`);
    for(let i=0;i<80&&analyticsNetwork.length<2;i++)await wait(50);
    assert.deepEqual(analyticsNetwork.map(({type})=>type),['checkout_opened','checkout_form_ready'],'Granting consent on the ready checkout starts a real first-party attempt and records its current stage');
    assert.match(analyticsNetwork[0].sessionId,/^checkout-attempt:/);
    assert.equal(analyticsNetwork[0].sessionId,analyticsNetwork[1].sessionId);
    assert.equal(await client.evaluate(`document.querySelector('script[src*="googletagmanager.com"]')?.referrerPolicy`),'no-referrer','The opt-in tag cannot carry a referrer with checkout data');
    await client.evaluate(`window.applyFixtureConsent('denied')`);
    assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_analytics_attempt_v1')`),null,'Revoking analytics releases the checkout attempt');
    assert.equal(await client.evaluate(`window['ga-disable-G-VX7TEF8207']`),true,'Withdrawal disables a previously loaded Google tag');
    const basket = await client.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))`) ?? [
      {key:'fixture',listingId:'fixture',start:'2030-11-06',end:'2030-11-07',pickupTime:'10:00',returnTime:'18:00'},
    ];
    const { checkoutPaymentFingerprint } = require('./lib/rentalTestHarness.cjs').load('src/lib/checkoutResume.ts');
    const paymentBinding = JSON.stringify(JSON.stringify({sessionId:'cs_fixture_existing',basket:checkoutPaymentFingerprint(basket,null,null,'guest'),savedAt:Date.now()}));
    await client.evaluate(`sessionStorage.setItem('dbc_checkout_payment_v1',${paymentBinding});document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-existing-payment"] a')?.getAttribute('href')==='/checkout/success?session_id=cs_fixture_existing'`);
    assert.equal(await client.evaluate('!!window.checkoutAttempt'),false,'A saved session discovered on click blocks a second payment start');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'A matching existing checkout disables the new payment action');
    await client.evaluate(`sessionStorage.removeItem('dbc_checkout_payment_v1');window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))`);
    await until(`!document.querySelector('[data-testid="checkout-existing-payment"]')&&document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    if (!await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`)) await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await fill('co-sig','Fixture Renter');
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    await client.evaluate(`window.checkoutBasketChanged=true;document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`document.body.innerText.includes('Your basket changed in another tab')`);
    assert.equal(await client.evaluate('!!window.checkoutAttempt'),false,'A basket edit in another tab blocks payment before it reaches the booking API');
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await client.evaluate(`{
      window.checkoutBasketChanged=false;
      window.rejectPaymentReadiness='RENTAL_PAYMENT_UNAVAILABLE';
      const pay=document.querySelector('[data-testid="checkout-pay-button"]');
      pay.focus();
      pay.click();
    }`);
    await until(`document.querySelector('#checkout-payment-error')?.textContent.includes('Card checkout is temporarily unavailable')`);
    await until(`document.activeElement?.id==='checkout-payment-error'`);
    const alertFits = await client.evaluate(`(() => {
      const alert=document.activeElement.getBoundingClientRect();
      const controls=document.querySelector('[data-testid="checkout-step-actions-03"]').getBoundingClientRect();
      return { alert:alert.toJSON(), controls:controls.toJSON(), width:innerWidth, height:innerHeight };
    })()`);
    fs.writeFileSync('/tmp/dbc-checkout-payment-error-focused-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert(alertFits.alert.top>=0 && alertFits.alert.bottom<=Math.min(alertFits.controls.top,alertFits.height) &&
      alertFits.alert.left>=0 && alertFits.alert.right<=alertFits.width,
    `Payment failure is visible above the mobile actions: ${JSON.stringify(alertFits)}`);
    const firstProviderAttempt = await client.evaluate(`window.checkoutAttempt.agreement.requestId`);
    assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'Fixture Renter','Provider readiness failure preserves the signed checkout draft');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('#checkout-payment-error').textContent`),/diagnostic|Server Error/);
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`);
    await client.evaluate(`window.rejectPaymentReadiness='RENTAL_CONFIRMATION_UNAVAILABLE';document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`document.querySelector('#checkout-payment-error')?.textContent.includes('can’t send rental confirmations right now')`);
    assert.equal(await client.evaluate(`window.checkoutAttempt.agreement.requestId`),firstProviderAttempt,'Readiness recovery uses the same checkout attempt');

    assert.equal(await client.evaluate(`window.checkoutAttempt.customer.billingAddress`),'123 Fixture Street, London, WC2N 5EJ','Payment and signed booking receive the same complete address');
    assert.equal(await client.evaluate(`window.checkoutAttempt.expectedQuoteProof`),'fixture-proof','payment submits the displayed server quote proof');
    assert.deepEqual(analyticsNetwork.map(({type})=>type),['checkout_opened','checkout_form_ready'],'Payment remains available after withdrawal without issuing an analytics network request');
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    const refreshBeforePayment = await client.evaluate('window.cartStockRefreshCount??0');
    await client.evaluate(`window.failNextStockCheck=true;document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`document.querySelector('#checkout-payment-error')?.textContent.includes('couldn’t verify stock before opening payment')`);
    assert.equal(await client.evaluate('window.cartStockRefreshCount'),refreshBeforePayment+1,'An inconclusive payment stock check refreshes the exact basket');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked && document.querySelector('#co-sig').value === 'Fixture Renter'`),true,'An inconclusive check retains the existing review and signature');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-step="03"]:not([hidden])')`),true);
    assert.equal(await client.evaluate(`window.checkoutAttempt.agreement.requestId`),firstProviderAttempt);
    await client.evaluate(`window.expireNextQuote=true;document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.checked===false&&document.getElementById('co-sig').value===''`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);await fill('co-sig','Fixture Renter');
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    await client.evaluate(`window.refreshStockAsUnavailable=true;window.rejectNextStock=true;document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`!!document.querySelector('[data-step="02"]:not([hidden])')&&document.querySelector('[data-testid="rental-agreement-checkbox"]')?.checked===false&&document.getElementById('co-sig').value===''&&document.body.innerText.includes('Equipment no longer available')`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Stale stock requires a fresh review and signature before payment');
    await until(`!!document.querySelector('[data-testid="checkout-item-replacements"] [data-testid="fixture-replacement"]')`);
    assert.equal(await client.evaluate(`window.checkoutAttempt.items.length===1`),true,'Checkout offers a same-page alternative without removing and re-adding the item');
    assert.equal(await client.evaluate(`document.activeElement?.matches('[id^="checkout-schedule-item-"]') && document.activeElement.contains(document.querySelector('[data-testid="checkout-item-replacements"]'))`),true,'The payment-time shortage focuses the affected schedule row and its alternatives');
    fs.writeFileSync('/tmp/dbc-checkout-payment-stock-focus-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`window.markAvailable()`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);await fill('co-sig','Fixture Renter');
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await fill('co-billing-address','123 Fixture Street, London, EC1A 1BB');await until(`document.getElementById('co-billing-postcode').getAttribute('aria-invalid')==='true'`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Conflicting UK postcodes cannot be submitted');
    await fill('co-billing-address','123 Fixture Street, WC2N 5EJ, EC1A 1BB');await until(`document.getElementById('co-billing-postcode').getAttribute('aria-invalid')==='true'`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'A matching first postcode cannot hide a second conflicting postcode');
    await fill('co-billing-address','123 Fixture Street, London');await fill('co-sig','Fixture Renter');
    await fill('co-billing-postcode','X');await client.evaluate(`document.getElementById('co-billing-postcode').dispatchEvent(new FocusEvent('focusout',{bubbles:true}))`);
    await until(`document.getElementById('co-billing-postcode').getAttribute('aria-invalid')==='true'`);
    assert.match(await client.evaluate(`document.getElementById('co-billing-postcode-error').textContent`),/at least 2 letters or numbers/,'Invalid billing postcodes have a clear associated error');
    assert.equal(await client.evaluate(`document.getElementById('co-billing-postcode').getAttribute('aria-describedby')`),'co-billing-postcode-error');
    await fill('co-billing-postcode','WC2N 5EJ');await until(`document.getElementById('co-billing-postcode').getAttribute('aria-invalid')==='false'`);
    assert.equal(await client.evaluate(`!!document.getElementById('co-billing-postcode-error')`),false,'Correcting the postcode clears the error');
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    if (!await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`)) await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await fill('co-sig','Fixture Renter');
    const cancellationLink = await client.evaluate(`(() => {
      const link = document.querySelector('[data-testid="checkout-free-cancellation"] a');
      return { href: link.getAttribute('href'), target: link.target };
    })()`);
    assert.deepEqual(cancellationLink, { href: '/legal/cancellation?version=2026-11-v21', target: '_blank' }, 'The rundown links to the quoted agreement, even when site settings advertise a different version');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),true,'Viewing the cancellation link leaves the signed checkout available');
    await client.evaluate(`window.changeKit()`);await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.checked===false&&document.getElementById('co-sig').value===''`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);await fill('co-sig','Fixture Renter');
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-progress-03"]').closest('li').getAttribute('aria-current')==='step'`);
    await wait(200);await client.cmd('Page.reload');await until(`!!document.querySelector('[data-testid="checkout-step-continue-01"]')`);
    // The local upload capability is intentionally session-scoped, so a reload
    // returns to Details and asks for the private photo again before payment.
    await until(`!!document.getElementById('co-checkout-photo')`);
    await uploadPhoto();await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-progress-03"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-progress-03"]')?.closest('li').getAttribute('aria-current')==='step'`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),true,'Current terms consent restores after reload');
    assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'','Signature never restores after reload');
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-01"]').click()`);
    await client.evaluate(`(()=>{const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['different-photo'],'other.png',{type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),true,'Changing the profile photo keeps agreement to the same general photo-use and rental terms');
    assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'','Changing the photo requires a fresh signature');
    await fill('co-sig','Fixture Renter');await fill('co-phone','07111111111');
    await until(`document.getElementById('co-sig').value===''`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),true,'Contact edits clear the signature but preserve unchanged terms');
    const draft=await client.evaluate(`sessionStorage.getItem('dbc_checkout_draft_v1:guest')`);
    assert(draft&&!draft.includes('signature')&&!draft.includes('requestId'),'Draft excludes signature and request credentials');
    assert(!JSON.parse(draft).fields.securityConsentContext.includes('fixture@example.invalid'),'Consent fingerprint excludes contact data');
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').click()`);
    await client.evaluate(`document.querySelectorAll('[data-checkout-item-times]>button[aria-expanded="false"]').forEach(button=>button.click())`);
    await until(`document.querySelectorAll('[role="combobox"][aria-haspopup="listbox"]').length>=2`);
    const pickup=await client.evaluate(`document.querySelector('[role="combobox"][aria-haspopup="listbox"]').id`);
    await client.evaluate(`document.getElementById(${JSON.stringify(pickup)}).focus()`);
    for(const key of ['ArrowDown','End','Enter']){await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key});if(key==='ArrowDown')await until(`!!document.querySelector('[role="listbox"]')`);if(key==='End')await until(`document.getElementById(${JSON.stringify(pickup)}).getAttribute('aria-activedescendant')?.endsWith('-13')`)}
    await until(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].pickupTime==='22:00'`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.checked===false`);
    for(const width of [1440,390]){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<600});
      // Selecting a valid pickup/return pair intentionally collapses the time
      // editor. Reopen it at each viewport and query the fresh control instead
      // of retaining a DOM id for an element that has been unmounted.
      await client.evaluate(`document.querySelector('[data-checkout-item-times]>button[aria-expanded="false"]')?.click()`);
      await until(`!!document.querySelector('[role="combobox"][aria-haspopup="listbox"]')`);
      const currentPickup=await client.evaluate(`document.querySelector('[role="combobox"][aria-haspopup="listbox"]').id`);
      await until(`!!document.getElementById(${JSON.stringify(currentPickup)})&&!document.getElementById(${JSON.stringify(currentPickup)}).disabled`);
      await client.evaluate(`document.getElementById(${JSON.stringify(currentPickup)}).scrollIntoView({block:'center'});document.getElementById(${JSON.stringify(currentPickup)}).focus();document.getElementById(${JSON.stringify(currentPickup)}).click()`);
      await until(`!!document.querySelector('[role="listbox"]')`);
      const geometry=await client.evaluate(`(()=>{const r=document.querySelector('[role="listbox"]').parentElement.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,w:innerWidth,h:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth}})()`);
      assert.equal(geometry.w,width,'The checkout fixture uses the intended viewport width');
      assert(!geometry.overflow&&geometry.left>=0&&geometry.right<=geometry.w&&geometry.top>=0&&geometry.bottom<=geometry.h,'Time menu fits the viewport: '+JSON.stringify(geometry));
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape'});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape'});await until(`!document.querySelector('[role="listbox"]')`);
    }
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-01"]').click()`);
    await until(`!!document.querySelector('[data-testid="checkout-step-back-01"]')`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-step-back-01"]').click()`);await until(`location.pathname==='/cart'&&!!document.querySelector('[data-cart-dates]')`);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-checkout-item-times],[role="combobox"]').length`),0,'Cart date editor does not request exact times');
    await client.evaluate(`document.querySelector('[data-cart-dates] button').click()`);await until(`!!document.querySelector('input[aria-label^="Return date for"]')`);
    assert.equal(await client.evaluate(`document.querySelector('input[aria-label^="Return date for"]').getAttribute('aria-label')`),'Return date for Fixture camera','Date controls announce the clean item title');
    await client.evaluate(`(()=>{const e=document.querySelector('input[aria-label^="Return date for"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'2030-11-08');e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.querySelector('[data-cart-date-save]')&&!document.querySelector('[data-cart-date-save]').disabled`);await client.evaluate(`document.querySelector('[data-cart-date-save]').click()`);
    await until(`(()=>{const item=JSON.parse(localStorage.getItem('dbc_cart_v1'))[0];return item.end==='2030-11-08'&&!item.pickupTime&&!item.returnTime})()`);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Secure checkout')&&!button.disabled).click()`);await until(`location.pathname==='/checkout'&&document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    assert.deepEqual(await client.evaluate(`['co-email','co-name','co-phone','co-billing-address','co-billing-postcode','co-sig'].map(id=>document.getElementById(id).value)`),['fixture@example.invalid','Fixture Renter','07111111111','123 Fixture Street, London','WC2N 5EJ',''],'Contact draft survives cart edit without signature');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),false,'Changed dates require fresh terms consent');
    assert.equal(await client.evaluate(`document.querySelector('[data-checkout-item-times]').innerText.includes('Times needed')`),true,'Changed dates require new handover times');
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').click();document.querySelectorAll('[data-checkout-item-times]>button[aria-expanded="false"]').forEach(button=>button.click())`);
    await until(`document.querySelectorAll('[role="combobox"][aria-haspopup="listbox"]').length>=2`);
    for(const [index,time] of [[0,'10:00'],[1,'18:00']]){
      await client.evaluate(`document.querySelector('[data-checkout-item-times]>button[aria-expanded="false"]')?.click()`);
      await until(`document.querySelectorAll('[role="combobox"][aria-haspopup="listbox"]').length>=2`);
      const id=await client.evaluate(`document.querySelectorAll('[role="combobox"][aria-haspopup="listbox"]')[${index}].id`);await until(`!document.getElementById(${JSON.stringify(id)}).disabled`);
      await client.evaluate(`document.getElementById(${JSON.stringify(id)}).click()`);await until(`!!document.querySelector('[role="listbox"]')`);await client.evaluate(`[...document.querySelectorAll('[role="option"]')].find(option=>option.innerText===${JSON.stringify(time)}).click()`);
      await until(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].${index===0?'pickupTime':'returnTime'}===${JSON.stringify(time)}`);
    }
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),false);
    assert.deepEqual(await client.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1')).map(({pickupTime,returnTime})=>({pickupTime,returnTime}))`),[{pickupTime:'10:00',returnTime:'18:00'}]);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="refundable-security"]')`),false,'No duplicate saved-card tile accompanies consent');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="saved-card-consent-text"]').textContent`),'I agree to all terms and conditions above. I have read them.','One checkbox accepts the concise linked agreement set');assert.equal(await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="checkout-agreement-bundle-link"][data-agreement-group="equipment"]');return new URL(link.href,location.origin).searchParams.get('documents').split(',').some(entry=>entry.startsWith('deposit-agreement@'))})()`),true,'The equipment bundle links the detailed saved-card terms');
    await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);await fill('co-sig','Fixture Renter');await wait(200);await client.cmd('Page.reload');
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),true,'Updated quote consent restores after reload');
    assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'','Updated signature is not persisted');
    await client.evaluate(`sessionStorage.setItem('quote-semantic','fixture-same-total-changed-lines')`);await client.cmd('Page.reload');
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),false,'a changed quote breakdown invalidates stored consent even with the same total');
    assert.deepEqual(await client.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1')).map(({pickupTime,returnTime})=>({pickupTime,returnTime}))`),[{pickupTime:'10:00',returnTime:'18:00'}]);
    await client.evaluate(`localStorage.setItem('dbc_cart_v1',JSON.stringify([{key:'early',listingId:'fixture',title:'Fixture camera',start:'2030-11-06',end:'2030-11-07',pickupTime:'10:00',returnTime:'18:00',days:2,total:100,deposit:800},{key:'late',listingId:'fixture',title:'Fixture camera',start:'2030-11-10',end:'2030-11-11',pickupTime:'10:00',returnTime:'18:00',days:2,total:100,deposit:800}]))`);
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/cart`});await until(`document.querySelectorAll('[data-cart-dates]').length===2`);
    await client.evaluate(`document.querySelector('[data-cart-dates="early"] button').click()`);
    await until(`document.querySelector('[data-cart-dates="early"] [data-cart-date-save]')&&!document.querySelector('[data-cart-dates="early"] [data-cart-date-save]').disabled`);
    assert.deepEqual(await client.evaluate(`window.lastDateAvailability.map(({pickupTime,returnTime})=>({pickupTime,returnTime}))`),[{pickupTime:'10:00',returnTime:'18:00'},{pickupTime:'10:00',returnTime:'18:00'}],'Unchanged dates preserve exact clocks during the check');
    await client.evaluate(`document.querySelector('[data-cart-dates="early"] [data-cart-date-save]').click()`);
    await until(`!document.querySelector('[data-cart-dates="early"] [data-cart-date-save]')`);
    assert.equal(await client.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].pickupTime`),'10:00','An unavailable later copy does not block saving the available earlier copy');
    await client.evaluate(`(()=>{const lines=JSON.parse(localStorage.getItem('dbc_cart_v1'));lines[1]={...lines[1],start:lines[0].start,end:lines[0].end};localStorage.setItem('dbc_cart_v1',JSON.stringify(lines))})()`);
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?shared-slots-delayed`});
    // A fresh checkout page requires the session-scoped profile photo again;
    // do not try to open Fulfilment until the Details gate is actually ready.
    await until(`!!document.getElementById('co-checkout-photo')`);await uploadPhoto();
    await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-progress-02"]')?.disabled===false`);
    await until(`!!document.querySelector('[data-testid="checkout-shared-times"]')`);
    await wait(200);
    await client.evaluate(`if(!document.querySelector('[data-testid="checkout-shared-times"]').checked)document.querySelector('[data-testid="checkout-shared-times"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-shared-times"]')?.checked===true`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').click();document.querySelector('[data-checkout-item-times]>button[aria-expanded="false"]')?.click()`);
    await client.evaluate(`(() => {
      const nativeTimeout=window.setTimeout.bind(window);
      window.setTimeout=(callback,delay,...args)=>nativeTimeout(callback,delay===20000?300:delay,...args);
      const setting=document.querySelector('[data-testid="checkout-shared-times"]');
      setting.click();
    })()`);
    await until(`document.querySelector('[data-testid="checkout-shared-times"]').checked===false`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-shared-times"]').click()`);
    const retryShared = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry shared times')`;
    await until(`!!(${retryShared})`);
    assert.match(await client.evaluate('document.body.innerText'),/Couldn’t load shared pickup and return times/);
    await client.evaluate(`(${retryShared}).click()`);
    await until(`!!(${retryShared})&&document.body.innerText.includes('Check stock before choosing shared times')`);
    assert.equal(await client.evaluate('window.sharedStockRefreshArgs ?? null'),null,'A stalled read retries the subscription before requesting shared stock');
    await client.evaluate(`(${retryShared}).click()`);
    await until(`!!document.querySelector('[data-checkout-item-times] [role="combobox"]:not(:disabled)')`);
    const sharedRefresh = await client.evaluate(`({request:window.sharedStockRefreshArgs,cart:JSON.parse(localStorage.getItem('dbc_cart_v1'))})`);
    assert.equal(Object.hasOwn(sharedRefresh.request,'lineIndex'),false);
    assert.deepEqual(sharedRefresh.request.items.map(({listingId,start,end,qty})=>[listingId,start,end,qty]),
      sharedRefresh.cart.map(({listingId,start,end})=>[listingId,Date.parse(start),Date.parse(end),1]),
      'A stale shared schedule refreshes all exact basket windows without editing the basket');
    await wait(500);
    await client.evaluate(`window.holdNextPriceQuote=true;document.querySelector('[data-checkout-item-times] [role="combobox"]').click()`);
    await until(`!!document.querySelector('[role="listbox"]')`);
    await client.evaluate(`[...document.querySelectorAll('[role="option"]')].find(option=>option.innerText==='11:00').click()`);
    await until(`!!window.releaseHeldQuote`);
    assert.equal(await client.evaluate(`window.heldQuoteArgs.items.every(item=>item.pickupTime==='11:00')`),true,'The pending quote contains the new shared pickup time');
    const before=await client.evaluate(`localStorage.getItem('dbc_cart_v1')`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-shared-times"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-shared-times"]').checked===false`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-shared-times"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-shared-times"]').checked===true`);
    await client.evaluate(`window.releaseHeldQuote()`);
    await until(`document.body.innerText.includes('Schedule setting changed while checking the price')`);
    assert.equal(await client.evaluate(`localStorage.getItem('dbc_cart_v1')`),before,'A stale quote cannot mutate the basket after switching away and back');
    await client.evaluate(`localStorage.setItem('dbc_cart_v1',JSON.stringify([{key:'early',listingId:'fixture',title:'Fixture camera',start:'2030-11-06',end:'2030-11-07',pickupTime:'10:15',returnTime:'18:00',days:2,total:100,deposit:800}]))`);
    await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
      if (location.search === '?expiry-on-agreements') {
        let now=Date.parse('2030-11-06T10:14:17Z');
        Date.now=()=>now;
        const schedule=window.setTimeout.bind(window);
        window.setTimeout=(callback,delay,...args)=>{
          if (delay===43_000) window.runPickupExpiry=()=>{now+=43_000;callback(...args)};
          return schedule(callback,delay,...args);
        };
      }
      if (location.search === '?pickup-renewal') {
        let now=Date.parse('2030-11-06T09:00:00Z');
        Date.now=()=>now;
        window.advancePickupQuote=()=>{
          window.holdProofRenewal=true;
          window.releaseProofRenewal=undefined;
          now+=14*60*1000;
        };
      }
    `});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?expiry-on-agreements`});
    await until(`!!window.runPickupExpiry&&document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    await fill('co-email','fixture@example.invalid');await fill('co-name','Fixture Renter');await fill('co-phone','07000000000');await fill('co-billing-address','123 Fixture Street, London');await fill('co-billing-postcode','SW1A 1AA');
    await until(`!!document.getElementById('co-checkout-photo')`);await uploadPhoto();
    await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]')?.disabled`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
    await until(`!!document.querySelector('[data-step="03"]:not([hidden])')&&document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    if (!await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`)) await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await fill('co-sig','Fixture Renter');
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    await client.evaluate(`window.runPickupExpiry()`);
    await until(`!!document.querySelector('[data-step="02"]:not([hidden])')&&JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].pickupTime===undefined`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),false,'The expiry invalidates the signed agreement');
    assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'','The expired schedule clears the signature');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'No payment is possible before selecting another pickup');
    assert.equal(await client.evaluate(`JSON.parse(localStorage.getItem('dbc_cart_v1'))[0].returnTime`),'18:00','The selected return stays intact');
    console.log('PASS synthetic ready checkout: date edits and scope races preserve the basket correctly, fresh consent is required, and exact pickup expiry reopens Fulfilment from Agreements.');
    await client.evaluate(`(() => {
      const row = JSON.parse(localStorage.getItem('dbc_cart_v1'))[0];
      localStorage.setItem('dbc_cart_v1', JSON.stringify([{...row,pickupTime:'10:00'}]));
      sessionStorage.clear();
    })()`);
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?delivery-renewal`});
    await until(`!!document.getElementById('co-email')`);
    await fill('co-email','fixture@example.invalid');await fill('co-name','Fixture Renter');await fill('co-phone','07000000000');await fill('co-billing-address','123 Fixture Street, London');await fill('co-billing-postcode','SW1A 1AA');
    await until(`!!document.getElementById('co-checkout-photo')`);await uploadPhoto();
    await until(`document.querySelector('[data-testid="checkout-step-continue-01"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await client.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-delivery-postcode-source"]')?.innerText.includes('SW1A 1AA')`);
    assert.equal(await client.evaluate(`document.getElementById('co-billing-postcode').value`),'SW1A 1AA','Delivery reuses the supplied Details postcode');
    await until(`!!document.getElementById('co-delivery-address')`);
    await fill('co-delivery-address','55 Fixture Street, London SW1A 1AA');
    await until(`document.querySelector('[data-testid="checkout-delivery-terms"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').click()`);
    await client.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').click()`);
    await until(`document.querySelector('[data-testid="fulfilment-pickup"]').getAttribute('aria-pressed')==='true' && !document.getElementById('co-delivery-address')`);
    assert.equal(await client.evaluate(`document.getElementById('co-billing-address').value`), '123 Fixture Street, London');
    assert.equal(await client.evaluate(`document.getElementById('co-billing-postcode').value`), 'SW1A 1AA');
    await client.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').click()`);
    await until(`document.getElementById('co-delivery-address')?.value==='55 Fixture Street, London SW1A 1AA' && document.querySelector('[data-testid="checkout-delivery-terms"]')?.disabled===false`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`), false, 'Changing fulfilment retains details but requires fresh delivery consent');
    await client.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-step-continue-02"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').click()`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await fill('co-sig','Fixture Renter');
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    await client.evaluate(`(() => {
      let now=Date.now();
      Date.now=()=>now;
      window.renewDeliveryFare=()=>{
        window.releaseDeliveryRefresh=undefined;
        window.holdDeliveryRefresh=true;
        now+=61_000;
        window.dispatchEvent(new Event('focus'));
      };
    })()`);
    await client.evaluate(`window.renewDeliveryFare()`);
    await until(`!!window.releaseDeliveryRefresh&&document.querySelector('[data-testid="checkout-pay-button"]').disabled`);
    assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'Fixture Renter','Payment pauses for fresh proof without losing the signature');
    await client.evaluate(`window.holdDeliveryRefresh=false;window.releaseDeliveryRefresh()`);
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'Fixture Renter','An unchanged delivery fare preserves the signature and enables payment again');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-due"]').textContent`),'£112.00');

    const retryDelivery = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry delivery price')`;
    const resumeCourierQuote = async () => {
      await until(`!!(${retryDelivery})?.getClientRects().length`);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-step="03"]:not([hidden])')`),true,'Courier retry is available without leaving Agreements');
      assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'Fixture Renter','A transient courier outage preserves the signature');
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Pay remains disabled without a current delivery and rental quote');
      await client.evaluate(`window.checkoutAttempt=null;window.holdProofRenewal=true;window.releaseProofRenewal=undefined;(${retryDelivery}).click()`);
      await until(`!!window.releaseProofRenewal`);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'An identical courier fee does not restore an old rental proof while a fresh quote is pending');
      await client.evaluate(`window.holdProofRenewal=false;window.releaseProofRenewal()`);
      await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
      assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'Fixture Renter','The identical courier retry restores readiness without re-signing');
      assert.equal(await client.evaluate(`window.checkoutAttempt`),null,'Retry delivery price does not start payment');
    };
    for (const failure of ['transport','provider','order']) {
      await client.evaluate(`window.renewDeliveryFare();window.courierRenewalFailure=${JSON.stringify(failure)};window.failCourierOrderQuote=${failure==='order'}`);
      await until(`!!window.releaseDeliveryRefresh`);
      await client.evaluate(`window.holdDeliveryRefresh=false;window.releaseDeliveryRefresh()`);
      await resumeCourierQuote();
    }
    await client.evaluate(`window.failCourierPayment=true;document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`!!window.checkoutAttempt`);
    await resumeCourierQuote();
    console.log('PASS delivery courier retry retains the signature and blocks stale payment through transport, courier, order-price and payment-preflight failures.');

    await client.evaluate(`window.renewDeliveryFare()`);
    await until(`!!window.releaseDeliveryRefresh&&document.querySelector('[data-testid="checkout-pay-button"]').disabled`);
    await client.evaluate(`window.deliveryFare=16;window.holdDeliveryRefresh=false;window.releaseDeliveryRefresh()`);
    await until(`document.querySelector('[data-testid="checkout-due"]').textContent==='£116.00'&&document.getElementById('co-sig').value===''`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`),false,'A changed delivery fare requires fresh delivery consent');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'The changed fare cannot be paid before review and signature');
    console.log('PASS delivery quote renewal preserves unchanged consent and signature, and invalidates a changed fare.');
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-delivery-terms"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-step-continue-02"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').click()`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await fill('co-sig','Fixture Renter');
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    await client.evaluate(`window.renewDeliveryFare();window.courierRenewalFailure='postcode'`);
    await until(`!!window.releaseDeliveryRefresh`);
    await client.evaluate(`window.holdDeliveryRefresh=false;window.releaseDeliveryRefresh()`);
    await until(`document.getElementById('co-sig').value===''&&document.querySelector('[data-testid="checkout-pay-button"]').disabled`);
    assert.equal(await client.evaluate(`!!(${retryDelivery})`),false,'A hard courier rejection does not offer a same-scope Agreements retry');

    await client.evaluate(`sessionStorage.clear()`);
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?pickup-renewal`});
    await until(`!!document.getElementById('co-email')`);
    await fill('co-email','fixture@example.invalid');await fill('co-name','Fixture Renter');await fill('co-phone','07000000000');await fill('co-billing-address','123 Fixture Street, London');await fill('co-billing-postcode','SW1A 1AA');
    await until(`!!document.getElementById('co-checkout-photo')`);await uploadPhoto();
    await until(`document.querySelector('[data-testid="checkout-progress-03"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-progress-03"]').closest('li').getAttribute('aria-current')==='step'`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await fill('co-sig','Fixture Renter');
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    await client.evaluate(`(() => {
      const nativeTimeout=window.setTimeout.bind(window);
      window.setTimeout=(callback,delay,...args)=>nativeTimeout(callback,delay===45000?700:delay,...args);
      window.advancePickupQuote();
      // A suspended tab may reach a click before its overdue timeout runs.
      document.querySelector('[data-testid="checkout-pay-button"]').click();
    })()`);
    await until(`!!window.releaseProofRenewal&&document.querySelector('[data-testid="checkout-pay-button"]').disabled`);
    assert.equal(await client.evaluate(`!!window.checkoutAttempt`),false,'A click before timer renewal cannot submit the expiring proof');
    assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'Fixture Renter','Pickup proof renewal retains the signature while payment waits');
    await client.evaluate(`window.releaseExpiredProofRenewal=window.releaseProofRenewal`);
    const retryRentalPrice = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry rental price')`;
    await until(`!!(${retryRentalPrice})`);
    assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'Fixture Renter','A transient price error preserves the current signature');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Pay stays disabled when there is no fresh proof');
    const failedQuoteCalls = await client.evaluate(`window.priceQuoteCalls`);
    await client.evaluate(`window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'))`);
    await wait(350);
    assert.equal(await client.evaluate(`window.priceQuoteCalls`),failedQuoteCalls,'Focus does not repeatedly retry a failed price');
    await client.evaluate(`window.holdProofRenewal=true;window.releaseProofRenewal=undefined;(${retryRentalPrice}).click()`);
    await until(`!!window.releaseProofRenewal`);
    await client.evaluate(`window.releaseExpiredProofRenewal()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Late price cannot enable payment during the new request');
    assert.equal(await client.evaluate(`!!window.checkoutAttempt`),false,'Retrying only requests a price, and never starts payment');
    await client.evaluate(`window.holdProofRenewal=false;window.releaseProofRenewal()`);
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    assert.equal(await client.evaluate(`document.getElementById('co-sig').value`),'Fixture Renter','A new matching pickup proof restores readiness without re-signing');
    await client.evaluate(`window.advancePickupQuote();sessionStorage.setItem('quote-semantic','changed-pickup-terms');window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'))`);
    await until(`!!window.releaseProofRenewal&&document.querySelector('[data-testid="checkout-pay-button"]').disabled`);
    await client.evaluate(`window.holdProofRenewal=false;window.releaseProofRenewal()`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false&&document.getElementById('co-sig').value===''`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),false,'A changed authoritative quote invalidates pickup consent even at the same total');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'The changed pickup terms require fresh acceptance and signature');
    console.log('PASS pickup proof renewal gates a suspended-tab click, supports a manual retry, preserves identical consent, and invalidates changed terms.');

    await client.evaluate(`sessionStorage.removeItem('dbc_checkout_draft_v1:guest');localStorage.removeItem('dbc_cart_v1')`);
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?signed-handoff`});
    await until(`location.search==='?signed-handoff'&&!!document.getElementById('co-checkout-photo')`);
    await fill('co-email','fixture@example.invalid');
    await fill('co-name','Fixture Renter');
    await fill('co-phone','07000000000');
    await fill('co-billing-address','123 Fixture Street, London');
    await fill('co-billing-postcode','SW1A 1AA');
    await uploadPhoto();
    await until(`document.querySelector('[data-testid="checkout-progress-03"]')?.disabled===false`);
    await client.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),false);
    await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await fill('co-sig','Fixture Renter');
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),true);
    await client.evaluate(`(()=>{const originalFetch=window.fetch;window.fetch=(url,options)=>{if(!String(url).endsWith('/checkout-profile-photo'))return originalFetch(url,options);window.fetch=originalFetch;return new Promise(resolve=>window.finishChangedPhotoUpload=()=>resolve(Response.json({capability:'a'.repeat(43)})))};document.querySelector('[data-testid="checkout-pay-button"]').click()})()`);
    await until(`!!window.finishChangedPhotoUpload`);
    await client.evaluate(`(()=>{const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['substituted'],'other.png',{type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));window.finishChangedPhotoUpload()})()`);
    await until(`document.querySelector('[data-testid="checkout-pay-button"]').disabled && document.getElementById('co-sig').value===''`);
    await wait(200);
    assert.equal(await client.evaluate(`!!window.checkoutAttempt`),false,'A photo substituted during upload cannot start payment');
    await fill('co-sig','Fixture Renter');
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    await client.evaluate(`(() => {
      const originalSetTimeout = window.setTimeout;
      const originalFetch = window.fetch;
      window.setTimeout = (callback, delay, ...args) =>
        originalSetTimeout(callback, delay === 20000 || (delay === 45000 && window.shortenPaymentWait) ? 500 : delay, ...args);
      window.fetch = (url, options) => {
        if (!String(url).endsWith('/checkout-profile-photo')) return originalFetch(url, options);
        window.fetch = originalFetch;
        return Promise.resolve({
          ok: true,
          json: () => new Promise(resolve => {
            window.completeLatePhoto = () => resolve({capability:'b'.repeat(43)});
            options.signal.addEventListener('abort', () => { window.photoUploadAborted = true; });
          }),
        });
      };
      document.querySelector('[data-testid="checkout-pay-button"]').click();
    })()`);
    await until(`window.photoUploadAborted && document.querySelector('#checkout-payment-error')?.textContent.includes('photo upload is taking too long')`);
    assert.equal(await client.evaluate(`!!window.checkoutAttempt`),false,'A stalled upload cannot start payment');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked && document.querySelector('#co-sig').value === 'Fixture Renter'`),true,'The retry preserves the signed checkout and photo selection');
    await client.evaluate(`window.completeLatePhoto()`);
    await client.evaluate(`(() => {
      const originalFetch = window.fetch;
      window.fetch = (url, options) => {
        if (!String(url).endsWith('/checkout-profile-photo')) return originalFetch(url, options);
        window.fetch = originalFetch;
        return Promise.resolve(new Response('private rate limit detail', { status: 429 }));
      };
      document.querySelector('[data-testid="checkout-pay-button"]').click();
    })()`);
    await until(`document.querySelector('#checkout-payment-error')?.textContent.includes('Too many photo uploads')`);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('#checkout-payment-error').textContent`),/private rate limit detail/);
    await client.evaluate(`(() => {
      const originalFetch = window.fetch;
      window.fetch = (url, options) => {
        if (!String(url).endsWith('/checkout-profile-photo')) return originalFetch(url, options);
        window.fetch = originalFetch;
        return new Promise(resolve => {
          window.finishPhotoAfterExistingPayment = () => resolve(Response.json({capability:'a'.repeat(43)}));
        });
      };
      document.querySelector('[data-testid="checkout-pay-button"]').click();
    })()`);
    await until(`!!window.finishPhotoAfterExistingPayment`);
    await client.evaluate(`sessionStorage.setItem('dbc_checkout_payment_v1',${paymentBinding});window.finishPhotoAfterExistingPayment()`);
    await until(`!!document.querySelector('[data-testid="checkout-existing-payment"]')`);
    assert.equal(await client.evaluate(`!!window.checkoutAttempt`),false,'A saved checkout discovered after photo preparation still blocks a new Stripe request');
    await client.evaluate(`sessionStorage.removeItem('dbc_checkout_payment_v1');document.dispatchEvent(new Event('visibilitychange'))`);
    await until(`!document.querySelector('[data-testid="checkout-existing-payment"]')&&document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`);
    if (!await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`)) await client.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);
    await client.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await fill('co-sig','Fixture Renter');
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`);
    await client.evaluate(`(() => {
      const originalFetch = window.fetch;
      window.fetch = (url, options) => {
        if (url !== '/fixture-signed-handoff') return originalFetch(url, options);
        window.fetch = originalFetch;
        return new Promise(resolve => {
          window.completeChangedBasketPayment = () => resolve(Response.json({sessionId:'cs_fixture_changed',url:'/payment/old-basket'}));
        });
      };
      document.querySelector('[data-testid="checkout-pay-button"]').click();
    })()`);
    await until(`!!window.completeChangedBasketPayment`);
    await client.evaluate(`window.checkoutBasketChanged=true;window.completeChangedBasketPayment()`);
    await until(`document.querySelector('#checkout-payment-error')?.textContent.includes('Your checkout changed while payment was being prepared')`);
    assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null,'A session for a changed basket cannot bind or redirect the current checkout');
    await client.evaluate(`window.checkoutBasketChanged=false`);
    await client.evaluate(`(() => {
      const originalFetch = window.fetch;
      window.fetch = (url, options) => {
        if (url !== '/fixture-signed-handoff') return originalFetch(url, options);
        window.fetch = originalFetch;
        window.unknownPaymentAttempt = JSON.parse(options.body);
        return new Promise((_,reject) => {
          window.failUnknownPayment=()=>reject(Error('[CONVEX A(checkout:start)] [Request ID: opaque-fixture] Server Error Called by client'));
        });
      };
      const pay=document.querySelector('[data-testid="checkout-pay-button"]');
      pay.focus();
      pay.click();
    })()`);
    await until(`!!window.failUnknownPayment`);
    const movedFocus = `[...document.querySelectorAll('[data-testid="checkout-step-back-03"],[data-testid="checkout-summary-back-03"]')].find(button=>button.getClientRects().length)`;
    await client.evaluate(`(${movedFocus}).focus()`);
    assert.equal(await client.evaluate(`document.activeElement===(${movedFocus})`),true,'The renter can move focus while payment is being checked');
    await client.evaluate('window.failUnknownPayment()');
    await until(`!!window.unknownPaymentAttempt && !document.querySelector('[data-testid="checkout-pay-button"]').disabled && !!document.querySelector('#checkout-payment-error')`);
    assert.equal(await client.evaluate(`document.activeElement===(${movedFocus})`),true,'A late payment failure leaves focus where the renter moved it');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').textContent`),/Check payment attempt/,'An unconfirmed write offers recovery of the same payment attempt');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('#checkout-payment-error').textContent`),/opaque-fixture|Server Error/);
    const disconnectedAction = JSON.stringify('[CONVEX A(checkout:start)] Connection lost while action was in flight\n  Called by client');
    await client.evaluate(`(() => {
      const originalFetch = window.fetch;
      window.fetch = (url, options) => {
        if (url !== '/fixture-signed-handoff') return originalFetch(url, options);
        window.fetch = originalFetch;
        window.disconnectedPaymentAttempt = JSON.parse(options.body);
        return Promise.reject(Error(${disconnectedAction}));
      };
      document.querySelector('[data-testid="checkout-pay-button"]').click();
    })()`);
    await until(`document.querySelector('#checkout-payment-error')?.textContent.includes('Check the same payment attempt')`);
    assert.equal(await client.evaluate(`JSON.stringify(window.unknownPaymentAttempt) === JSON.stringify(window.disconnectedPaymentAttempt)`),true,'Retrying an opaque error reuses the exact signed payload');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').textContent`),/Check payment attempt/);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('#checkout-payment-error').textContent`),/CONVEX|Called by client/);
    assert.equal(await client.evaluate(`sessionStorage.getItem('dbc_checkout_payment_v1')`),null,'A disconnected response cannot bind a payment destination');
    await client.evaluate(`(() => {
      const originalFetch = window.fetch;
      window.shortenPaymentWait = true;
      window.fetch = (url, options) => {
        if (url !== '/fixture-signed-handoff') return originalFetch(url, options);
        window.fetch = originalFetch;
        window.stalledPaymentAttempt = JSON.parse(options.body);
        return new Promise(resolve => {
          window.completeLatePayment = () => resolve(Response.json({sessionId:'cs_fixture_stale',url:'/payment/late'}));
        });
      };
      document.querySelector('[data-testid="checkout-pay-button"]').click();
    })()`);
    await until(`document.querySelector('#checkout-payment-error')?.textContent.includes('Retry to check the same attempt')`);
    assert.equal(await client.evaluate(`JSON.stringify(window.disconnectedPaymentAttempt) === JSON.stringify(window.stalledPaymentAttempt)`),true,'Retry after reconnect uses the exact signed payment request');
    assert.equal(await client.evaluate(`document.querySelector('#co-sig').value`),'Fixture Renter');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').textContent`),/Check payment attempt/);
    await client.evaluate(`(() => {
      const originalFetch = window.fetch;
      window.fetch = (url, options) => {
        if (url === '/fixture-signed-handoff' && JSON.stringify(JSON.parse(options.body)) !== JSON.stringify(window.stalledPaymentAttempt)) {
          throw Error('Retry changed the signed payment attempt');
        }
        return originalFetch(url, options);
      };
      window.shortenPaymentWait = false;
      window.completeLatePayment();
      document.querySelector('[data-testid="checkout-pay-button"]').click();
    })()`);
    await until(`location.pathname==='/payment/1'&&document.body.innerText==='Synthetic payment destination'`);
    console.log('PASS accepting once and signing persists the exact signed documents and saved-card consent through booking creation, then opens the synthetic payment destination.');
  } finally {if(client)client.close();if(chrome.exitCode===null&&chrome.signalCode===null){process.kill(-chrome.pid,'SIGTERM');await new Promise(resolve=>chrome.once('exit',resolve))}server.close();await fs.promises.rm(temporary,{recursive:true,force:true,maxRetries:30,retryDelay:200})}
})().catch(error=>{console.error(error);process.exitCode=1});
