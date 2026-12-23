const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const esbuild = require("esbuild");
const postcss = require("postcss");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

(async () => {
  const root = path.resolve(__dirname, "..");
  const css = await postcss([require("@tailwindcss/postcss")({ base: root })])
    .process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const entry = `import React from 'react';
import { createRoot } from 'react-dom/client';
import { RentalExtensionPanel } from './src/components/rentals/RentalExtensionPanel';
import { GafferExtensionOfferCard } from './src/components/rentals/GafferExtensionOfferCard';
const root=createRoot(document.getElementById('root'));
const offerHost=document.createElement('div');offerHost.id='offer';offerHost.style.cssText='max-width:480px;margin:16px auto';document.body.insertBefore(offerHost,document.getElementById('root'));
const offerRoot=createRoot(offerHost);
window.renderFixture=()=>{window.fixture.state.serverNow=window.fixture.serverClockOverride??Date.now();root.render(<RentalExtensionPanel token="renter-token" bookingId="fixture-booking"/>)};
window.renderAdminFixture=()=>{window.fixture.state.serverNow=window.fixture.serverClockOverride??Date.now();window.fixture.state.requests=window.fixture.state.requests.map(request=>({...request,decisionSnapshot:JSON.stringify([request.id,request.status,request.amount])}));root.render(<RentalExtensionPanel token="admin-token" bookingId="fixture-booking" admin={true}/>)};
window.renderTwoFixture=()=>root.render(<><div id="first-panel"><RentalExtensionPanel token="renter-token" bookingId="first-booking"/></div><div id="second-panel"><RentalExtensionPanel token="renter-token" bookingId="second-booking"/></div></>);
window.renderOfferFixture=()=>offerRoot.render(<GafferExtensionOfferCard offer={{quoteStatus:'partial',extraDays:2,total:12.34,availableIndexes:[0],items:[{lineIndex:0,listingId:'body',title:'Camera body',qty:1,originalEnd:1896134400000,originalReturnTime:'17:00',proposedEnd:1896307200000,returnTime:window.showLongerDuration?'19:00':'16:30',days:2,chargeDays:window.showLongerDuration?3:2,lineTotal:12.34}],unavailableItems:[{lineIndex:1,title:'Lens kit',qty:1,originalEnd:1896134400000,originalReturnTime:'17:00',reason:'Availability has not been checked yet.',alternatives:[{title:'AnExceptionallyLongUnbrokenAlternativeLensNameForTesting',availability:'available',lineTotal:10}]}]}} bookingItems={[{index:0,title:'Camera body',imageSources:['https://img.hygglo.com/products/274ac078-e211-4269-ab0e-c607b8cc8c28.png?cs=strip&fm=pjpg&q=70']},{index:1,title:'Lens kit',imageSources:['https://pub-761e4d18b3b84542809dddc11936a8df.r2.dev/listings/1048233/0.jpg']}]}/>);
window.renderFixture();`;
  const bundle = await esbuild.build({
    stdin: { contents: entry.replace('<GafferExtensionOfferCard offer=', '<GafferExtensionOfferCard bookingId="fixture-booking" offer='), resolveDir: root, loader: "tsx" },
    bundle: true,
    write: false,
    outfile: path.join(os.tmpdir(), "dbc-extension-selection-fixture.js"),
    platform: "browser",
    format: "iife",
    jsx: "automatic",
    plugins: [{
      name: "rental-extension-fixture",
      setup(build) {
        build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/lib\/pricing|@\/lib\/site|@\/lib\/rentalPresentation|@\/components\/SmartImage)$/ }, args => ({ path: args.path, namespace: "fixture" }));
        build.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({
          loader: "js",
          resolveDir: root,
          contents: args.path === "convex/react"
            ? `const read=(ref,args)=>ref==='rentalExtensions.state'?(window.fixture.loadingState?undefined:window.fixture.state):args==='skip'?undefined:ref==='renterAlternatives'?(window.replacementArgs=args,typeof window.fixture.alternatives==='function'?window.fixture.alternatives(args):window.fixture.alternatives):window.fixture.quote(args);
               export const useQuery=(ref,args)=>{const result=read(ref,args);if(result instanceof Error)throw result;return result};
               export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,read(query,args)]));
               export const useMutation=ref=>async args=>{window.requests.push(args);if(window.failNextRequest){window.failNextRequest=false;return await new Promise((resolve,reject)=>{window.failRequest=reject})}if(window.incompleteRequest){window.incompleteRequest=false;return {ok:true}}return {ok:true,requestId:"fixture-extension"}};
               export const useAction=ref=>async args=>{window.actionCalls.push({ref,args});if(ref==='approve'&&window.hangApproval)return new Promise(resolve=>{window.resolveApproval=resolve});if(ref==='withdraw'&&window.hangWithdrawal)return new Promise(resolve=>{window.resolveWithdrawal=resolve});if(ref==='approve'&&window.failApproval)throw Error('Response lost');return {ok:true}};`
            : args.path === "@/lib/pricing"
              ? `export const formatGbp=value=>'£'+Number(value).toFixed(2);`
              : args.path === "@/lib/site"
                ? `export const PICKUP_SLOTS=['10:00','12:00','16:00','17:00'];export const HOURS_LABEL='10:00–18:00';export {isAllowedReturnTime} from './shared/rentalWindow';`
                : args.path === "@/lib/rentalPresentation"
                  ? `export const rentalTitle=value=>value;`
                  : args.path === "@/components/SmartImage"
                    ? `import{createElement}from'react';export function SmartImage({src,alt,className}){return createElement('img',{src,alt,className})}`
                    : `export const api={rentalExtensions:{state:'rentalExtensions.state',quote:'rentalExtensions.quote',request:'request',decline:'decline',renterAlternatives:'renterAlternatives'},rentalExtensionPayments:{approve:'approve',withdraw:'withdraw',confirmReplacementRefund:'confirmReplacementRefund',retryInvalidatedDiscovery:'retryInvalidatedDiscovery'}};`,
        }));
      },
    }],
  });
  const server = http.createServer((request, response) => {
    if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(request.url)) { response.setHeader('content-type', 'font/woff2'); return response.end(fs.readFileSync(path.join(root,'public',request.url))); }
    if (request.url === "/style.css") {
      response.setHeader("content-type", "text/css");
      return response.end(fs.readFileSync(path.join(root,'src/app/fonts.css'),'utf8')+'\n'+css.css+'\n'+(bundle.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? '')+'\nbody{font-family:Inter,"Inter Fallback",sans-serif}');
    }
    if (request.url === "/bundle.js") {
      response.setHeader("content-type", "text/javascript");
      return response.end(bundle.outputFiles.find(file => file.path.endsWith('.js')).text);
    }
    response.setHeader("content-type", "text/html");
  response.end('<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="background:#151515;color:#eee"><div id="root"></div><script>window.requests=[];window.actionCalls=[];window.quoteCalls=[];window.fixture={state:{status:"active",actionReady:true,locked:false,pickupTime:"10:00",returnTime:"17:00",items:[{index:0,listingId:"body",title:"Camera body",qty:1,start:1896048000000,end:1896134400000,returnTime:"17:00",imageSources:["https://hygglo.imgix.net/products/73d7d0_sony-fx-3-4k-mirrorless-full-frame-cinema-camera-audio-handle-24-70mm-f28-g-master-zoom-lens-set-gmaster-g-master-sony-fx3-fx3-a7siii-a7s-iii-a7-siii-alpha-camera-cannon-nikon-fuji.jpg?cs=strip&fm=pjpg&q=70"]},{index:1,listingId:"lens",title:"Lens kit",qty:1,start:1896048000000,end:1896134400000,returnTime:"17:00",imageSources:["https://hygglo.imgix.net/fat-llama/products/gmaster-lens-sony-2470mm-f28-21919134.jpeg?cs=strip&fm=pjpg&q=70"]}],requests:[],paymentsEnabled:true},quote(args){const indexes=args.lineItemIndexes??[0,1];window.quoteCalls.push({indexes,requestedReturnTime:args.requestedReturnTime});const conflict=indexes.length===2;const index=conflict?0:indexes[0];return {available:true,requestedReturnTime:args.requestedReturnTime,partialAvailability:conflict,availableIndexes:conflict?[0]:indexes,individuallyAvailableIndexes:conflict?[0,1]:indexes,selectionConflictItems:conflict?[{lineIndex:1,title:"Lens kit",qty:1,reason:"This item can be extended on its own."}]:[],unavailableItems:[],items:[{lineIndex:index,title:index===0?"Camera body":"Lens kit",qty:1,start:1896220800000,end:1896307200000,lineTotal:index===0?12.34:24.68}],priceDelta:index===0?12.34:24.68,baseLines:"fixture-base",benefitSaving:0}}};</script><script src="/bundle.js"></script>');
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-extension-selection-"));
  const attachedBrowser = !!process.env.DBC_CDP_URL;
  const chrome = attachedBrowser ? null : (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: process.env.CHROME_BIN || "/opt/google/chrome/chrome", debuggingPort: process.env.CHROME_DEBUG_PORT || "0" })).chrome;
  let client;
  try {
    let port = process.env.CHROME_DEBUG_PORT || (attachedBrowser ? new URL(process.env.DBC_CDP_URL).port : undefined);
    for (let attempt = 0; !port && attempt < 100; attempt++) {
      try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); }
    }
    assert(port);
    if (!attachedBrowser) process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.addScriptToEvaluateOnNewDocument", { source: "window.errors=[];window.addEventListener('error',event=>window.errors.push(event.message));" });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="request-extension-open"]')`); attempt++) await wait(50);
    if(process.env.DBC_EXTENSION_RECEIPT_MATCH_ONLY==="1"){
      const requestForm = `document.querySelector('[data-testid="extension-request-form"]')`;
      const submit = `${requestForm}?.querySelector('[data-testid="extension-send-request"]')`;
      const receipt = `document.querySelector('[data-testid="extension-request-receipt"]')`;
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:790,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?match-receipt=${width}`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="request-extension-open"]')`);i++)await wait(30);
        await client.evaluate(`(() => {
          const quote=window.fixture.quote;
          window.fixture.quote=args=>({...quote(args),selectionConflictItems:[],partialAvailability:false});
          window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'fixture-booking',extraDays:2,proposedReturnTime:'17:00'}}));
        })()`);
        for(let i=0;i<80&&!await client.evaluate(`${submit}?.disabled===false`);i++)await wait(30);
        await client.evaluate(`window.failNextRequest=true;${submit}.focus();${submit}.click()`);
        for(let i=0;i<80&&!await client.evaluate('typeof window.failRequest==="function"');i++)await wait(30);
        const opaqueResponse = "[CONVEX M(rentalExtensions:request)] [Request ID: fixture] Server Error Called by client";
        await client.evaluate(`window.failRequest(Error(${JSON.stringify(width === 320 ? opaqueResponse : "Failed to fetch")}))`);
        for(let i=0;i<80&&!await client.evaluate(`${submit}?.textContent==='Retry same request'`);i++)await wait(30);
        assert.equal(await client.evaluate(`${submit}?.textContent`),"Retry same request","An opaque server error or a lost connection preserves the exact retry");
        await client.evaluate(`(() => {
          const row={id:'someone-else-request',requestKey:'other-request',status:'pending',items:[],amount:15,benefitSaving:0};
          window.fixture.state={...window.fixture.state,locked:true,items:window.fixture.state.items.slice(0,1),requests:[row]};
          window.renderFixture();
        })()`);
        await wait(80);
        assert(await client.evaluate(`${submit}?.textContent==='Retry same request' && !${submit}.disabled`),'Another active request and a changed kit do not discard the exact recovery action');
        assert(await client.evaluate(`!${receipt}`),'An unrelated request cannot be reported as a receipt');
        await client.evaluate(`(() => {
          const row={...window.fixture.state.requests[0],id:'own-extension',requestKey:window.requests[0].requestKey,status:'applied'};
          window.fixture.state={...window.fixture.state,requests:${width === 320 ? "[row,window.fixture.state.requests[0]]" : "[window.fixture.state.requests[0],row]"}};
          window.renderFixture();
        })()`);
        for(let i=0;i<80&&!await client.evaluate(`!!${receipt}`);i++)await wait(30);
        assert.match(await client.evaluate(`${receipt}?.textContent ?? ''`),/Extension request recorded/,'A matching historic status restores the exact receipt');
        assert.equal(await client.evaluate(`!!${requestForm}`),false);
        assert.equal(await client.evaluate(`window.requests.length`),1,'A live receipt does not submit another request');
        assert(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`));
      }
      console.log("PASS extension receipt recovery across rental kit changes, unrelated requests and the exact saved key.");
      return;
    }
    if(process.env.DBC_EXTENSION_ALTERNATIVES_RETRY_ONLY==="1"){
      await client.evaluate(`(()=>{
        const quote=window.fixture.quote;
        window.fixture.quote=args=>({...quote(args),selectionConflictItems:[],unavailableItems:[{lineIndex:1,title:'Lens kit',qty:1,stockBlocked:true}],partialAvailability:true});
        window.fixture.alternatives=args=>args.refreshKey ? {unavailableItems:[{index:1,alternatives:[{slug:'alternative-lens',title:'Alternative lens',total:10}]}]} : Error('[CONVEX Q(rentalExtensions.renterAlternatives)] fixture server trace');
        window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'fixture-booking',extraDays:2,proposedReturnTime:'17:00'}}));
      })()`);
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="extension-retry-alternatives"]')`);i++)await wait(30);
      assert.match(await client.evaluate('document.body.innerText'),/Couldn’t load replacement options/);
      assert.match(await client.evaluate('document.body.innerText'),/Lens kit[\s\S]*Return by/);
      assert.doesNotMatch(await client.evaluate('document.body.innerText'),/No suitable alternative|Checking for alternatives|fixture server trace/);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').disabled`),false);
      await client.evaluate(`document.querySelector('[data-testid="extension-retry-alternatives"]').click()`);
      for(let i=0;i<100&&!await client.evaluate(`document.body.innerText.includes('Alternative lens')`);i++)await wait(30);
      assert.match(await client.evaluate('document.body.innerText'),/Alternative lens.*£10.00/s);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').disabled`),false);
      assert.deepEqual(await client.evaluate('window.requests'),[]);
      console.log('PASS failed replacement lookup preserves a valid partial extension and retries separately.');
      return;
    }
    if(process.env.DBC_EXTENSION_QUOTE_READ_RETRY_ONLY==="1"){
      await client.evaluate(`(()=>{
        const schedule=window.setTimeout;
        window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?250:delay,...args);
        const quote=window.fixture.quote;
        window.failedQuoteArgs=[];
        window.fixture.quote=args=>{
          window.failedQuoteArgs.push(args);
          return args.refreshKey ? quote(args) : undefined;
        };
        window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'fixture-booking',extraDays:2,lineItemIndexes:[0],proposedReturnTime:'17:00',expectedItems:[{index:0,listingId:'body',qty:1,end:1896134400000,returnTime:'17:00'}]}}));
      })()`);
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="extension-retry-quote"]')`);i++)await wait(30);
      assert.match(await client.evaluate('document.body.innerText'),/Couldn’t check extension availability/);
      assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Checking dates and price/,"The retry notice replaces the loading copy");
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').disabled`),true);
      const requestValues=`({days:document.querySelector('[data-testid="extension-extra-days"]').value,time:document.querySelector('[data-testid="extension-return-time"]').value})`;
      assert.deepEqual(await client.evaluate(requestValues),{days:'2',time:'17:00'});
      assert.deepEqual(await client.evaluate('window.requests'),[]);
      fs.writeFileSync("/tmp/dbc-extension-availability-read-retry-320.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data,"base64"));
      await client.evaluate(`document.querySelector('[data-testid="extension-retry-quote"]').click()`);
      for(let i=0;i<100&&!await client.evaluate(`!document.querySelector('[data-testid="extension-send-request"]').disabled`);i++)await wait(30);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').disabled`),false);
      assert.deepEqual(await client.evaluate(requestValues),{days:'2',time:'17:00'});
      assert.deepEqual(await client.evaluate('window.failedQuoteArgs.at(-1).lineItemIndexes'),[0]);
      assert.deepEqual(await client.evaluate('window.requests'),[]);
      console.log('PASS the renter keeps the extension draft and can recheck a failed quote without submitting.');
      return;
    }
    await client.evaluate(`window.fixture.state={...window.fixture.state,actionReady:false};window.renderFixture()`);
    await wait(100);
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'fixture-booking'}}))`);
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"] [role="alert"]')?.textContent.includes('not available')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-extension-panel"] [role="alert"]') && !document.querySelector('[data-testid="extension-request-form"]')`), true, 'An outdated chat extension button explains when the rental is no longer eligible');
    await client.evaluate(`window.fixture.state={...window.fixture.state,actionReady:true};window.renderFixture()`);
    await wait(100);
    const hasEntry = await client.evaluate(`!!document.querySelector('[data-testid="request-extension-open"]')`);
    const diagnostics = await client.evaluate(`JSON.stringify({errors:window.errors,fixture:!!window.fixture,root:!!document.getElementById('root'),body:document.body.textContent.slice(-200)})`);
    assert.equal(hasEntry, true, `extension entry point should render; ${diagnostics}`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="request-extension-open"]').textContent`), 'Choose extension dates', 'opening the form must not imply a request was sent');
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'other-booking',extraDays:2,lineItemIndexes:[0]}}))`);
    await wait(50);
    assert.notEqual(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').getAttribute('data-open')`), 'true', 'an offer from another booking must not open this booking’s request form');
    await client.evaluate("window.showLongerDuration=true;window.renderOfferFixture()");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="gaffer-extension-card"]')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="gaffer-extension-card"] img').length`), 2, "chat extension cards reuse the real catalog photos from the booking summary when an older offer has no image payload");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]').textContent`),/Needs a fresh check/,'An older offer without a verified conflict asks for a fresh availability check');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-offer-unavailable-items"]').textContent`),/Availability has not been checked yet/,'A stale offer does not imply the item is reserved');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"] img[alt="Camera body listing photo"]').getAttribute('src')`), "https://img.hygglo.com/products/274ac078-e211-4269-ab0e-c607b8cc8c28.png?cs=strip&fm=pjpg&q=70");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"] img[alt="Lens kit listing photo"]').getAttribute('src')`), "https://pub-761e4d18b3b84542809dddc11936a8df.r2.dev/listings/1048233/0.jpg");
    const offerMobile = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-extension-card"]'),rect=card.getBoundingClientRect();return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,cardWidth:rect.width,cardHeight:rect.height,x:rect.x,y:rect.y}})()`);
    assert.equal(offerMobile.scrollWidth <= offerMobile.width, true, `the Gaffer extension card fits a 320px phone: ${JSON.stringify(offerMobile)}`);
    assert.match(await client.evaluate("document.querySelector('[data-testid=\"gaffer-extension-card\"]').textContent"), /Original return times still apply/);
    assert.match(await client.evaluate("document.querySelector('[data-testid=\"extension-offer-unavailable-items\"]').textContent"), /17:00/);
    assert.match(await client.evaluate("document.querySelector('[data-testid=\"gaffer-extension-card\"]').textContent"), /£12\.34/);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-offer-available-items"]').textContent`), /3 chargeable days/, 'A single-line chat quote explains the chargeable duration even when price is shown as a total');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="gaffer-extension-card"] a[href*="checkout.stripe.com"]')`), false, "a Gaffer estimate never exposes a payment action before team approval");
    const alternativeLayout=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-extension-card"]'),button=card.querySelector('[data-testid="extension-offer-ask-alt-0"]'),row=button.parentElement,title=row.querySelector('p'),bounds=row.getBoundingClientRect(),text=title.getBoundingClientRect(),action=button.getBoundingClientRect();return{scroll:document.documentElement.scrollWidth,textFits:title.scrollWidth<=title.clientWidth+1,textRight:text.right,rowRight:bounds.right,buttonRight:action.right,height:action.height,label:button.getAttribute('aria-label')}})()`);
    assert(alternativeLayout.scroll<=320&&alternativeLayout.textFits&&alternativeLayout.textRight<=alternativeLayout.rowRight&&alternativeLayout.buttonRight<=alternativeLayout.rowRight&&alternativeLayout.height>=44&&alternativeLayout.label.includes('AlternativeLensName'),`Long alternative titles and action remain accessible on a phone: ${JSON.stringify(alternativeLayout)}`);
    await client.evaluate(`window.addEventListener('dbc:prefill-rental-message',event=>window.alternativeRequest=event.detail,{once:true});document.querySelector('[data-testid="extension-offer-ask-alt-0"]').click()`);
    const alternativeRequest=await client.evaluate('window.alternativeRequest');assert.equal(alternativeRequest.bookingId,'fixture-booking');assert.match(alternativeRequest.text,/not reserved.*original return deadline stays in place/);
    fs.writeFileSync("/tmp/dbc-gaffer-extension-card-mobile.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png", clip: { x: offerMobile.x, y: offerMobile.y, width: offerMobile.cardWidth, height: offerMobile.cardHeight, scale: 1 }, captureBeyondViewport: true })).data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    const offerDesktop = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-extension-card"]'),rect=card.getBoundingClientRect();return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,cardWidth:rect.width,cardHeight:rect.height,x:rect.x,y:rect.y}})()`);
    assert.equal(offerDesktop.scrollWidth <= offerDesktop.width, true, `the Gaffer extension card fits desktop: ${JSON.stringify(offerDesktop)}`);
    fs.writeFileSync("/tmp/dbc-gaffer-extension-card-desktop.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png", clip: { x: offerDesktop.x, y: offerDesktop.y, width: offerDesktop.cardWidth, height: offerDesktop.cardHeight, scale: 1 }, captureBeyondViewport: true })).data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 740, deviceScaleFactor: 1, mobile: true });
    await client.evaluate("window.showLongerDuration=false;window.renderOfferFixture()");
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'fixture-booking',lineItemIndexes:[0]}}))`);await wait(50);
    assert.notEqual(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').getAttribute('data-open')`),'true','Any shortcut that supplies indexes must also identify the corresponding booking items');
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'fixture-booking',lineItemIndexes:['bad'],expectedItems:[]}}))`);await wait(50);
    assert.notEqual(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').getAttribute('data-open')`),'true','Malformed indexes cannot silently become an all-items request');
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'fixture-booking',extraDays:2,lineItemIndexes:[0],expectedItems:[{index:0,listingId:'old-camera',qty:1,end:1896134400000,returnTime:'17:00'}]}}))`);await wait(50);
    assert.notEqual(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').getAttribute('data-open')`),'true','An old offer cannot select an item replaced at the same index');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').textContent`),/rental items or return dates changed/i,'The renter is told to request a fresh check');
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'fixture-booking',extraDays:2,lineItemIndexes:[0],expectedItems:[{index:0,listingId:'body',qty:1,end:1896134400000-86400000,returnTime:'17:00'}]}}))`);await wait(50);
    assert.notEqual(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').getAttribute('data-open')`),'true','An old return date cannot preselect an extension');
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'fixture-booking',extraDays:2,lineItemIndexes:[0],expectedItems:[{index:0,listingId:'body',qty:1,end:1896134400000,returnTime:'16:00'}]}}))`);await wait(50);
    assert.notEqual(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').getAttribute('data-open')`),'true','An old return time cannot preselect an extension');
    await client.evaluate(`window.fixture.loadingState=true;window.renderFixture()`);
    for (let attempt = 0; attempt < 100 && await client.evaluate(`!!document.querySelector('[data-testid="rental-extension-panel"]')`); attempt++) await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-open"]').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-action-loading"]')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-action-loading"]')?.textContent`), "Checking your rental…", "An early click waits for authoritative rental context");
    assert.equal(await client.evaluate("window.requests.length"), 0, "Opening a request never submits it");
    await client.evaluate(`window.fixture.loadingState=false;window.renderFixture()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]')?.getAttribute('data-open')==='true'`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').getAttribute('data-open')`), "true", "the Gaffer chat action opens the real renter extension request form");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-return-time"]').value`), "16:30", "the form carries the exact clock displayed in the verified chat preview");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-extra-days"]').value`), "2", "the request form keeps the duration from Gaffer's live quote");
    assert.deepEqual(await client.evaluate(`Array.from(document.querySelectorAll('fieldset input[type="checkbox"]')).map(input=>input.checked)`), [true, false], "the form preselects only Gaffer's available line while leaving the unavailable line out");
    assert.equal(await client.evaluate("window.quoteCalls.at(-1)?.requestedReturnTime"), "16:30", "the previewed clock still triggers a fresh authoritative quote");
    await client.evaluate(`window.beforeReplacement=window.fixture.state.items;window.fixture.state={...window.fixture.state,items:window.fixture.state.items.map(item=>item.index===0?{...item,listingId:'replacement-body',title:'Replacement body'}:item)};window.renderFixture()`);
    for (let attempt = 0; attempt < 100 && await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`), false, "A live kit replacement closes a draft before its selected index can target a different listing");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"] [role="alert"]')?.textContent`), /rental items or return dates changed/i);
    assert.equal(await client.evaluate("window.requests.length"), 0);
    await client.evaluate(`window.fixture.state={...window.fixture.state,items:window.beforeReplacement};window.renderFixture()`);
    await wait(100);
    await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-open"]').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`); attempt++) await wait(50);
    const extensionTargets = await client.evaluate(`(()=>{const height=selector=>document.querySelector(selector)?.getBoundingClientRect().height;return{days:height('[data-testid="extension-extra-days"]'),returnTime:height('[data-testid="extension-return-time"]'),submit:height('[data-testid="extension-send-request"]')}})()`);
    assert(extensionTargets.days >= 44 && extensionTargets.returnTime >= 44 && extensionTargets.submit >= 44, `The renter extension form has comfortable 44px date, time, and submit targets: ${JSON.stringify(extensionTargets)}`);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="extension-return-time"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'16:00');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-live-quote"]')`); attempt++) await wait(50);
    assert.equal(await client.evaluate("window.quoteCalls.at(-1)?.requestedReturnTime"), "16:00", "the live availability query includes the renter's selected return time");
    assert.deepEqual(await client.evaluate("window.quoteCalls.at(-1)?.indexes"), [0], "the first availability recheck uses the quoted available subset only");
    await client.evaluate(`(()=>{window.durationOriginalQuote=window.fixture.quote;window.fixture.quote=args=>({...window.durationOriginalQuote(args),chargeDaysByLine:{0:3}});window.renderFixture()})()`); await wait(80);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-live-quote"]').textContent`), /3 chargeable days/, 'The live quote explains a priced duration that differs from the selected calendar days');
    await client.evaluate(`(()=>{window.fixture.quote=window.durationOriginalQuote;window.renderFixture()})()`); await wait(80);
    await client.evaluate(`(()=>{window.creditOriginalQuote=window.fixture.quote;window.fixture.quote=args=>({...window.creditOriginalQuote(args),availableAccountCreditPence:500});window.renderFixture()})()`); await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="extension-use-credit"]').click()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-use-credit"]').checked`), true);
    await client.evaluate(`(()=>{window.fixture.quote=args=>({...window.creditOriginalQuote(args),availableAccountCreditPence:0});window.renderFixture()})()`); await wait(80);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-use-credit"]')`), false, 'Credit is not offered when the refreshed balance is zero');
    await client.evaluate(`(()=>{window.fixture.quote=args=>({...window.creditOriginalQuote(args),availableAccountCreditPence:500});window.renderFixture()})()`); await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-use-credit"]').checked`), false, 'A previously hidden credit selection must not silently return when credit becomes available again');
    await client.evaluate(`(()=>{window.fixture.quote=window.creditOriginalQuote;window.renderFixture()})()`); await wait(80);
    await client.evaluate(`(()=>{window.originalQuote=window.fixture.quote;window.fixture.quote=args=>({...window.originalQuote(args),unavailableItems:[{lineIndex:1,title:'Lens kit',qty:1,stockBlocked:false}],partialAvailability:true});window.renderFixture()})()`);await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').textContent.trim()`), 'Request extension for available items', 'The partial-availability action identifies this as an extension request');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-unavailable-items"]').textContent`),/couldn’t check this item.*ask the team/i,'Unknown availability is not described as booked');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="extension-unavailable-items"]').textContent`),/No suitable alternative|Checking for alternatives/,'Unknown availability does not suggest stock alternatives');
    await client.evaluate(`(()=>{window.fixture.quote=args=>({...window.originalQuote(args),unavailableItems:[{lineIndex:1,title:'Lens kit',qty:1,stockBlocked:true}],partialAvailability:true});window.renderFixture()})()`);await wait(80);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-unavailable-items"]').textContent`),/Unavailable for these dates/,'A confirmed stock conflict stays explicitly unavailable');
    assert.deepEqual(await client.evaluate(`({bookingId:window.replacementArgs.bookingId,extraDays:window.replacementArgs.extraDays,lineItemIndexes:window.replacementArgs.lineItemIndexes,requestedReturnTime:window.replacementArgs.requestedReturnTime})`),{bookingId:'fixture-booking',extraDays:2,lineItemIndexes:[0],requestedReturnTime:'16:00'}, 'The authenticated server derives the original items and return times from the booking');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-unavailable-items"]').textContent`),/Checking for alternatives/,"A pending alternatives query must not claim no alternative exists");
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="extension-unavailable-items"]').textContent`),/No suitable alternative/);
    await client.evaluate(`(()=>{window.fixture.alternatives={unavailableItems:[{index:1,alternatives:[{slug:'alternative-lens',title:'Alternative lens',total:10}]}]};window.renderFixture()})()`);await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-unavailable-items"] button').textContent`), 'Write swap message', 'The alternative action identifies the draft without implying that a request was sent');
    await client.evaluate(`window.addEventListener('dbc:prefill-rental-message',event=>window.extensionAlternative=event.detail,{once:true});document.querySelector('[data-testid="extension-unavailable-items"] button').click()`);
    assert.equal(await client.evaluate('window.extensionAlternative.bookingId'),'fixture-booking');
    assert.match(await client.evaluate('window.extensionAlternative.text'),/Alternative lens.*Lens kit.*not change my booking/i);
    assert.match(await client.evaluate('window.extensionAlternative.text'),/until the change is agreed and completed/i);
    assert.equal(await client.evaluate('window.requests.length'),0,'Preparing a message does not send a rental change request');
    await client.evaluate(`(()=>{window.fixture.alternatives={unavailableItems:[]};window.renderFixture()})()`);await wait(80);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-unavailable-items"]').textContent`),/No suitable alternative/,"An empty completed check can explain that no alternative was found");
    await client.evaluate(`(()=>{window.fixture.quote=window.originalQuote;window.renderFixture()})()`);await wait(80);
    await client.evaluate(`document.querySelectorAll('fieldset input[type="checkbox"]')[1].click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-selection-conflicts"]')`); attempt++) await wait(50);
    assert.match(await client.evaluate("document.body.textContent"), /These items can be extended separately, but not together/);
    assert.deepEqual(await client.evaluate("window.replacementArgs.lineItemIndexes"), [0, 1], "A joint stock conflict checks replacements against the whole requested selection");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-selection-conflicts"]').textContent`),/due .*17:00 London/,'The original return deadline includes the booking clock');
    await client.evaluate(`(()=>{window.fixture.alternatives={unavailableItems:[{index:1,alternatives:[{slug:'compatible-lens',title:'Compatible lens',total:11.5,imageSources:['https://cdn.example.invalid/compatible-lens.jpg']}]}]};window.renderFixture()})()`);await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="extension-selection-conflicts"] summary').click()`);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-selection-conflicts"]').textContent`),/Compatible lens.*£11.50/,'A checked replacement is shown for a joint stock conflict');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-selection-conflicts"] img[alt="Compatible lens"]').getAttribute('src')`),'https://cdn.example.invalid/compatible-lens.jpg','The replacement uses the listing image from the stock check');
    await client.evaluate(`window.addEventListener('dbc:prefill-rental-message',event=>window.conflictAlternative=event.detail,{once:true});document.querySelector('[data-testid="extension-selection-conflicts"] button[aria-label^="Write a message"]').click()`);
    assert.match(await client.evaluate("window.conflictAlternative.text"),/Compatible lens.*Lens kit/,'The replacement only prepares an explanatory chat draft');
    assert.equal(await client.evaluate("window.requests.length"),0);
    await client.evaluate(`document.querySelector('[data-testid="extension-selection-conflicts"] summary').click()`);

    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="extension-live-quote"]').textContent`), /£12\.34/, 'A conflicting selection must not display a partial quote as the total');
    assert.match(await client.evaluate("document.body.textContent"), /Can extend alone · selection conflict/);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-unavailable-items"]')`), false, "an individually available line is not placed in the unavailable section");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').disabled`), true, "a conflicted selection cannot submit an underquoted subset");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').textContent.trim()`), 'Change item selection', 'The disabled action explains what must change before submitting');
    assert.equal(await client.evaluate(`document.querySelectorAll('fieldset input[type="checkbox"]')[1].disabled`), false, "the individually available conflict line remains toggleable");
    assert(await client.evaluate(`document.querySelector('[data-testid="extension-quote-line-1"]').getBoundingClientRect().height >= 44`), "the select-this-item-only quote action is touch sized");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-quote-line-1"]').textContent.trim()`),'Select this','The control selects the named item');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-quote-line-1"]').getAttribute('aria-label')`),/select only .* and check its extension price/i);
    const conflictLayout = await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="rental-extension-panel"]'),form=document.querySelector('[data-testid="extension-request-form"]'),r=panel.getBoundingClientRect(),f=form.getBoundingClientRect();return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,panelHeight:r.height,formHeight:f.height}})()`);
    assert.equal(conflictLayout.scrollWidth<=conflictLayout.width,true,`The 320px extension request stays within the screen: ${JSON.stringify(conflictLayout)}`);
    fs.writeFileSync("/tmp/dbc-extension-selection-conflict.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    assert(conflictLayout.formHeight < 680, `The quote stays concise enough for a phone: ${JSON.stringify(conflictLayout)}`);
    await client.evaluate(`document.querySelector('[data-testid="extension-quote-line-1"]').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]')&&!document.querySelector('[data-testid="extension-send-request"]').disabled`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelectorAll('fieldset input[type="checkbox"]')[0].checked`), false);
    assert.match(await client.evaluate(`document.querySelectorAll('fieldset input[type="checkbox"]')[0].closest('label').textContent`),/Due .*17:00 London/,'An unselected item retains its original date and time');

    assert.equal(await client.evaluate(`document.querySelectorAll('fieldset input[type="checkbox"]')[1].checked`), true);
    assert.match(await client.evaluate("document.body.textContent"), /£24\.68/);
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,locked:true};window.renderFixture()})()`);await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').disabled`),true,'A newly locked rental cannot submit an open extension form');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-request-form"]').textContent`),/another rental change is in progress/i,'The renter can see why the request is unavailable');
    await client.evaluate(`document.querySelector('[data-testid="extension-request-form"]').requestSubmit()`);await wait(30);
    assert.equal(await client.evaluate('window.requests.length'),0,'The form handler also refuses submission after a lock');
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,locked:false};window.renderFixture()})()`);await wait(80);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-selection-conflicts"]')`), false, "the re-quote now prices the selected line by itself");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').textContent.trim()`), 'Send extension request', 'The action states that it sends a request, not a confirmed booking change');
    await client.evaluate(`document.fonts.ready`);assert.equal(await client.evaluate(`location.pathname`),'/', 'explicit local extension fixture route');assert.match(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="extension-request-form"]')).fontFamily`),/Inter/,'site sans font role');assert.equal(await client.evaluate(`document.fonts.check('14px Inter')`),true,'vendored Inter loaded');
    assert(await client.evaluate(`['extension-extra-days','extension-return-time'].every(id=>{const input=document.querySelector('[data-testid="'+id+'"]');return parseFloat(getComputedStyle(input).fontSize)>=16&&input.getBoundingClientRect().height>=44})`),'extension selectors are touch-sized and avoid iOS focus zoom');
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`), true, "the selected-line quote has no phone-width overflow");
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="extension-send-request"]');button.focus();return button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'An available extension request has visible keyboard focus');
    fs.writeFileSync("/tmp/dbc-extension-selection-quoted.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await wait(80);
    const desktopPanel=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="rental-extension-panel"]'),rect=panel.getBoundingClientRect();return {width:rect.width,left:rect.left,right:rect.right,viewport:innerWidth,overflow:document.documentElement.scrollWidth}})()`);
    assert(desktopPanel.width<=720&&desktopPanel.left>=0&&desktopPanel.right<=desktopPanel.viewport&&desktopPanel.overflow<=desktopPanel.viewport,`The renter's extension form stays readable and inside the desktop viewport: ${JSON.stringify(desktopPanel)}`);
    await client.evaluate(`document.querySelector('[data-testid="extension-request-form"]').scrollIntoView({block:'center'})`);await wait(50);
    fs.writeFileSync('/tmp/dbc-extension-request-form-1440.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:740,deviceScaleFactor:1,mobile:true});await wait(50);
    await client.evaluate(`(()=>{const oldQuote=window.fixture.quote;window.fixture.quote=args=>({...oldQuote(args),availableAccountCreditPence:3000});window.failNextRequest=true;window.renderFixture()})()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('input[type="checkbox"][class*="accent-emerald"]')`); attempt++) await wait(50);
    await client.evaluate(`const form=document.querySelector('[data-testid="extension-request-form"]');form.querySelector('[data-testid="extension-send-request"]').focus();form.requestSubmit();form.requestSubmit()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate("window.requests.length"); attempt++) await wait(50);
    assert.equal(await client.evaluate('window.requests.length'),1,'Rapid repeat submission sends only one request while its result is pending');
    assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`), "extension-send-request", "Checking the request keeps keyboard focus on the submit action");
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'fixture-booking',extraDays:9,lineItemIndexes:[0]}}))`);await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-extra-days"]').value`),'2','A chat shortcut cannot change the request while it is being sent');
    assert.deepEqual(await client.evaluate(`Array.from(document.querySelectorAll('fieldset input[type="checkbox"]:not([data-testid="extension-use-credit"])')).map(input=>input.checked)`),[false,true],'A pending request retains its selected items');
    await client.evaluate(`window.failRequest(Error('Failed to fetch'))`);await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"] [role="alert"]').textContent`),/couldn.t confirm whether your request was sent.*check this chat/i,'A lost response is not presented as proof that the request failed');
    await client.evaluate(`window.failNextRequest=true;window.originalActionTimer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>window.originalActionTimer(fn,ms===45000?100:ms,...args);document.querySelector('[data-testid="extension-send-request"]').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate("window.requests.length===2"); attempt++) await wait(50);
    assert.equal(await client.evaluate('window.requests[0].requestKey'),await client.evaluate('window.requests[1].requestKey'),'Retrying the unchanged request after an uncertain response preserves its idempotency key');
    for (let attempt=0;attempt<30&&!await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]')?.textContent==='Retry same request'`);attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]')?.textContent`),'Retry same request','A stalled extension request restores its exact retry action');
    await client.evaluate(`window.setTimeout=window.originalActionTimer;window.failRequest(Error('Late failed response'))`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-request-form"] fieldset').disabled`),true,'Uncertain submission locks editable quote inputs');
    await client.evaluate(`window.incompleteRequest=true;document.querySelector('[data-testid="extension-send-request"]').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate("window.requests.length===3"); attempt++) await wait(50);
    assert.deepEqual(await client.evaluate('window.requests[2]'),await client.evaluate('window.requests[1]'),'Retry retains the exact request, including its credit choice');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').textContent`),'Retry same request','An incomplete response keeps the request open for recovery');
    await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate("window.requests.length===4"); attempt++) await wait(50);
    assert.deepEqual(await client.evaluate('window.requests[3]'),await client.evaluate('window.requests[2]'));
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"] [role="status"]').textContent`),/team approves and any required payment succeeds/i);
    assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`), "extension-request-receipt", "Success moves focus to the receipt after the form closes");
    for (const width of [320, 1440]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 320 });
      await wait(50);
      const receipt = await client.evaluate(`(()=>{const node=document.querySelector('[data-testid="extension-request-receipt"]'),rect=node.getBoundingClientRect();return {left:rect.left,right:rect.right,focused:document.activeElement===node,outline:getComputedStyle(node).outlineStyle}})()`);
      assert(receipt.left >= 0 && receipt.right <= width && receipt.focused && receipt.outline !== "none", `Focused extension receipt fits at ${width}px: ${JSON.stringify(receipt)}`);
      fs.writeFileSync(`/tmp/dbc-extension-request-receipt-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    }
    const request = await client.evaluate("window.requests[3]");
    assert.deepEqual(request.lineItemIndexes, [1], "only the renter-selected, re-quoted line is submitted");
    assert.equal(request.expectedAmount, 24.68);
    assert.equal(await client.evaluate("window.fixture.state.items[0].end"), 1896134400000, "the other line retains its original deadline");
    assert.equal(await client.evaluate("window.fixture.state.items[1].end"), 1896134400000, "selection changes do not mutate booking deadlines");
    for (const status of ['pending','awaiting_payment','declined','expired','withdrawn','refund_pending','refunded','applied']) {
      await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{id:'deadline-fixture',status:${JSON.stringify(status)},items:[{lineIndex:0,title:'Camera body',qty:1,end:1896307200000}],amount:12.34,requestedReturnTime:'16:00',benefitSaving:0}]};window.renderFixture()})()`);
      await wait(30);
      const text=await client.evaluate(`document.querySelector('[data-testid="extension-request-status"]').textContent`);
      if(status==='applied') assert.match(text,/Return 3 Feb 2030 · 16:00/,'a confirmed extension shows the agreed deadline');
      else {
        assert.match(text,/Requested return 3 Feb 2030 · 16:00/,`${status} labels the extended date as requested rather than confirmed`);
        assert.match(text,/Current return 1 Feb 2030 · 17:00/,`${status} preserves the actual current deadline on the requested item`);
      }
    }
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{id:'pending-extension-credit',status:'pending',items:[{lineIndex:0,title:'Camera body',qty:1,end:1896134400000}],amount:26,requestedReturnTime:'17:00',benefitSaving:0,creditAppliedPence:500,cardDuePence:2100}],paymentsEnabled:true};window.renderFixture()})()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-credit-summary"]')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-credit-summary"]').textContent`), "£5.00 credit reserved · £21.00 if approved", "a pending request explains credit is reserved, not spent, and payment is conditional on approval");
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{...window.fixture.state.requests[0],status:'awaiting_payment',url:'https://checkout.stripe.com/c/pay/cs_test_example',expiresAt:Date.now()+60000}]};window.renderFixture()})()`);await wait(80);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-card-amount"]').textContent`),/Card payment\s*£21\.00/,'The payment card shows the card amount after credit, not the gross extension total');
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{...window.fixture.state.requests[0],cardDuePence:null}]};window.renderFixture()})()`);await wait(80);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-pay-link"]')`),false,'An unverified card amount cannot expose a payment link');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-request-status"]').textContent`),/Secure payment link unavailable/);
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{...window.fixture.state.requests[0],status:'applied',cardDuePence:2100}]};window.renderFixture()})()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-credit-summary"]').textContent`), "£5.00 credit used · £21.00 paid by card", "a settled request distinguishes spent credit and captured card payment");
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{...window.fixture.state.requests[0],cardDuePence:null}]};window.renderFixture()})()`);await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-credit-summary"]').textContent`), "£5.00 credit used · card amount unavailable", "a missing card amount does not falsely report that no card payment was made");
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{...window.fixture.state.requests[0],amount:5,cardDuePence:0}]};window.renderFixture()})()`);await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-credit-summary"]').textContent`), "£5.00 credit used · no card payment", "a validated zero card amount is described accurately");
    await client.evaluate(`(()=>{window.realDateNow=Date.now;Date.now=()=>2000000500;window.fixture.state={...window.fixture.state,requests:[{id:'second-boundary',status:'awaiting_payment',items:[],amount:12.34,benefitSaving:0,url:'https://checkout.stripe.com/c/pay/cs_test_example',expiresAt:2000000999}]};window.renderFixture()})()`); await wait(80);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-pay-link"]')`), false, 'a sub-second remainder does not outlive Stripe’s floored expiry');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-request-status"]').textContent`), /Payment link expired/);
    await client.evaluate(`Date.now=window.realDateNow`);
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{id:'payment-expiry',status:'awaiting_payment',items:[{lineIndex:0,title:'Camera body',qty:1,end:1896134400000}],amount:12.34,benefitSaving:0,url:'https://checkout.stripe.com/c/pay/cs_test_example',expiresAt:Date.now()+1500}]};window.renderFixture()})()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-pay-link"]')`); attempt++) await wait(20);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-pay-link"]')`), true, 'a valid approved payment remains available before expiry');
    const clickedAtCutoff = await client.evaluate(`(() => {
      const link=document.querySelector('[data-testid="extension-pay-link"]');
      const originalNow=Date.now;
      Date.now=()=>originalNow()+2000;
      let blocked=false;
      document.addEventListener('click', event=>{blocked=event.defaultPrevented;event.preventDefault()},{once:true});
      link.click();
      Date.now=originalNow;
      return blocked;
    })()`);
    assert.equal(clickedAtCutoff,true,'The fallback payment link blocks a click at the cutoff before the next render');
    await wait(1700);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-pay-link"]')`), false, 'an open panel removes its payment link when its deadline passes without a provider update');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-request-status"]').textContent`), /Payment link expired/);
    fs.writeFileSync('/tmp/dbc-extension-expired-payment-320.png', Buffer.from((await client.cmd('Page.captureScreenshot', {format:'png'})).data, 'base64'));
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{...window.fixture.state.requests[0],expiresAt:undefined}]};window.renderFixture()})()`); await wait(80);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-pay-link"]')`), false, 'a missing deadline fails closed');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-request-status"]').textContent`), /Payment status unavailable/);
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{...window.fixture.state.requests[0],status:'applied',expiresAt:Date.now()+60000}]};window.renderFixture()})()`); await wait(80);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-pay-link"]')`), false, 'a stale URL is never offered after an extension is confirmed');
    await client.evaluate(`(()=>{const server=window.realDateNow();window.fixture.serverClockOverride=server;Date.now=()=>server+86400000;window.fixture.state={...window.fixture.state,requests:[{id:'fast-clock',status:'awaiting_payment',items:[],amount:12.34,benefitSaving:0,url:'https://checkout.stripe.com/c/pay/cs_test_example',expiresAt:server+60000}]};window.renderFixture()})()`); await wait(100);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-pay-link"]')`), true, 'a fast phone clock cannot hide a server-current payment link');
    await client.evaluate(`(()=>{const server=window.realDateNow();window.fixture.serverClockOverride=server;Date.now=()=>server-86400000;window.fixture.state={...window.fixture.state,requests:[{...window.fixture.state.requests[0],id:'slow-clock',expiresAt:server-60000}]};window.renderFixture()})()`); await wait(100);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-pay-link"]')`), false, 'a slow phone clock cannot revive an expired payment link');
    await client.evaluate(`(()=>{Date.now=window.realDateNow;delete window.fixture.serverClockOverride})()`);
    await client.evaluate(`(()=>{window.actionCalls=[];window.fixture.state={...window.fixture.state,requests:[{id:'recover-extension',status:'approved',items:[],amount:12.34,cardDuePence:1234,requestedReturnTime:'17:00',approvedReturnTime:'17:00'}],paymentsEnabled:true};window.renderAdminFixture()})()`);await wait(80);
    const recoveryButton=await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Review approved extension')?.textContent`);
    assert.equal(recoveryButton,'Review approved extension','The recovery entry action opens a review rather than immediately contacting Stripe');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-withdraw"]').textContent`),'Cancel unpaid extension offer');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-withdraw"]').parentElement.textContent`),/Checks payment first.*Paid extensions cannot be cancelled here/);
    await client.evaluate(`window.hangWithdrawal=true;window.withdrawTimer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>window.withdrawTimer(fn,ms===45000?100:ms,...args);const button=document.querySelector('[data-testid="extension-withdraw"]');button.click();button.click()`);
    await wait(180);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-withdraw"]').disabled`),false);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').textContent`),/Check the current extension status before retrying/i);
    assert.deepEqual(await client.evaluate(`window.actionCalls`),[{ref:'withdraw',args:{token:'admin-token',requestId:'recover-extension'}}]);
    await client.evaluate(`window.resolveWithdrawal({ok:true});window.hangWithdrawal=false;window.setTimeout=window.withdrawTimer;window.actionCalls=[]`);
    await wait(50);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').textContent`),/Unpaid extension offer cancelled/i);
    await client.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent==='Review approved extension').click()`);await wait(50);
    assert.equal(await client.evaluate('window.actionCalls.length'),0,'Opening recovery review makes no provider or approval call');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-approved-time"]').disabled`),true);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-owner-review"]').textContent`),/approved time cannot be changed/i,'Recovery describes the disabled approved time accurately');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-decline"]')`),false,'An already-approved extension uses recovery or safe withdrawal, without offering an invalid decline');
    await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="extension-owner-review"] button')).find(button=>button.textContent==='Back to extension').click()`);await wait(50);
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{id:'credit-extension',status:'pending',items:[{lineIndex:0,title:'Camera body',qty:1,end:1896134400000}],amount:12.34,creditAppliedPence:1234,cardDuePence:0,requestedReturnTime:'17:00'}],paymentsEnabled:false};window.renderAdminFixture()})()`);await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="extension-review"]').click()`);await wait(50);
    assert.equal(await client.evaluate('window.actionCalls.length'),0,'Opening the native exact-request form makes no write');
    const creditConsequence=await client.evaluate(`document.querySelector('[data-testid="extension-approval-consequence"]').textContent`);
    assert.match(creditConsequence,/confirms the extension immediately.*£12\.34 of reserved account credit will be used.*no card payment/i,'The review must disclose that approval consumes the reserved credit and applies the extension');
    assert.doesNotMatch(creditConsequence,/reserves the extra dates for up to 24 hours/i);
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{...window.fixture.state.requests[0],amount:24.68,cardDuePence:1234}]};window.renderAdminFixture()})()`);await wait(80);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-owner-review"]')`),false,'A changed price closes the stale decision form');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').textContent`),/extension changed.*review the current request/i);
    assert.equal(await client.evaluate('window.actionCalls.length'),0,'The stale review does not submit a decision');
    await client.evaluate(`document.querySelector('[data-testid="extension-review"]').click()`);await wait(50);
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{...window.fixture.state.requests[0],id:'another-extension'}]};window.renderAdminFixture()})()`);await wait(80);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-owner-review"]')`),false,'A different request cannot inherit the old decision form');
    assert.equal(await client.evaluate('window.actionCalls.length'),0);
    await client.evaluate(`document.querySelector('[data-testid="extension-review"]').click()`);await wait(50);
    await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="extension-owner-review"] button')).find(button=>button.textContent==='Back to extension').click()`);await wait(50);
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{id:'zero-extension-request',status:'pending',items:[{lineIndex:0,title:'Camera body',qty:1,end:1896134400000}],amount:0,requestedReturnTime:'17:30',benefitSaving:0}],paymentsEnabled:false};window.renderAdminFixture()})()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-review"]')`); attempt++) await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="extension-review"]').click()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-approved-time"]').value`), '17:30', 'Admin review displays the exact requested return time');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-decline"]').disabled`), true, 'Declining still requires a reason for the renter');
    await client.evaluate(`(()=>{const reason=document.querySelector('[data-testid="extension-decision-reason"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(reason,'abc');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-approve"]').disabled`), true, 'A short typed note cannot be silently discarded');
    await client.evaluate(`(()=>{const reason=document.querySelector('[data-testid="extension-decision-reason"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(reason,'');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-approve"]').disabled`), false, "a zero-balance extension remains manually approvable when rental payment links are disabled");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-approve"]').textContent`), /Approve & confirm extension/);
    assert.equal(await client.evaluate(`document.body.textContent.includes('Live rental payments have not been enabled yet.')`), false, "zero-balance approval does not show an irrelevant Stripe/payment warning");
    await client.evaluate(`window.hangApproval=true;window.actionDeadlineTimer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>window.actionDeadlineTimer(fn,ms===45000?100:ms,...args);document.querySelector('[data-testid="extension-approve"]').click()`);
    await wait(180);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').textContent`),/couldn’t confirm the decision.*check the current extension status and chat/i);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-approve"]').disabled`),false);
    await client.evaluate(`window.resolveApproval({ok:true});window.hangApproval=false;window.setTimeout=window.actionDeadlineTimer`);
    await wait(50);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').textContent`),/Approval submitted/,'A late response cannot overwrite the uncertain decision');
    await client.evaluate(`window.failApproval=true;document.querySelector('[data-testid="extension-approve"]').click()`);await wait(80);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').textContent`),/couldn’t confirm the decision.*check the current extension status and chat/i,'A lost response is not presented as an unchanged rental');
    await client.evaluate(`(()=>{window.failApproval=false;window.actionCalls=[];const button=document.querySelector('[data-testid="extension-approve"]');button.click();button.click()})()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`window.actionCalls.length`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`window.actionCalls.length`),1,'Same-turn approval clicks call the extension action only once');
    assert.deepEqual(await client.evaluate(`window.actionCalls[0]`), { ref: "approve", args: { token: "admin-token", requestId: "zero-extension-request", reason: "Approved by team", approvedReturnTime: "17:30", expectedDecisionSnapshot: JSON.stringify(["zero-extension-request","pending",0]) } }, "approval without a note sends a truthful audit label and the reviewed request version");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]').textContent`),/Approval submitted.*check the extension status/i,'Approval success does not infer payment or applied state from a stale quote');
    await client.evaluate(`(()=>{window.actionCalls=[];window.fixture.state={...window.fixture.state,requests:[{id:'paid-extension-request',status:'pending',items:[{lineIndex:0,title:'Camera body',qty:1,end:1896134400000}],amount:12.34,requestedReturnTime:'17:00',benefitSaving:0}],paymentsEnabled:false};window.renderAdminFixture()})()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="extension-review"]')`); attempt++) await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="extension-review"]').click()`);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="extension-approved-time"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'17:00');select.dispatchEvent(new Event('change',{bubbles:true}));const reason=document.querySelector('[data-testid="extension-decision-reason"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(reason,'Approved paid extension');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-approve"]').disabled`), true, "a positive-balance extension remains gated while payment configuration is unavailable");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-approve"]').textContent`), /Approve & send payment link/);
    assert.match(await client.evaluate(`document.body.textContent`), /Payments are unavailable for this extension/);
    assert.equal(await client.evaluate(`window.actionCalls.length`), 0, "the payment-disabled positive quote cannot call the approval action");
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{id:'unknown-extension-request',status:'pending',items:[],amount:null,cardDuePence:null,requestedReturnTime:'17:00'}],paymentsEnabled:true};window.renderAdminFixture()})()`);await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="extension-review"]').click()`);await wait(50);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="extension-approved-time"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'17:00');select.dispatchEvent(new Event('change',{bubbles:true}));const reason=document.querySelector('[data-testid="extension-decision-reason"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(reason,'Check missing extension quote');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-approve"]').disabled`),true,'An absent saved price cannot be approved as free');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-approve"]').textContent`),/Quote unavailable/);
    assert.equal(await client.evaluate(`window.actionCalls.length`),0,'Unknown price does not invoke settlement');
    await client.evaluate(`document.querySelector('[data-testid="extension-approve"]').scrollIntoView({block:'center'})`);await wait(50);
    fs.writeFileSync('/tmp/dbc-extension-unknown-quote-fixture.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,requests:[{id:'refund-request',status:'refund_pending',refundRecovery:true,refundId:'re_original',items:[],amount:12.34,benefitSaving:0}]};window.renderAdminFixture()})()`);await wait(60);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-refund-recovery"]')`),true,'admin sees refund recovery');
    await client.evaluate(`document.querySelector('[data-testid="extension-refund-recovery"] summary').click();const input=document.querySelector('[data-testid="extension-refund-id"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'re_replacement');input.dispatchEvent(new Event('input',{bubbles:true}))`);await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-refund-confirm"]').textContent.trim()`), 'Check refund in Stripe', 'The action says it checks an existing refund rather than sending a new one');
    await client.evaluate(`document.querySelector('[data-testid="extension-refund-recovery"]').scrollIntoView({block:'center'})`);await wait(60);
    fs.writeFileSync('/tmp/dbc-extension-refund-recovery-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="extension-refund-confirm"]').click()`);await wait(60);
    assert.deepEqual(await client.evaluate(`window.actionCalls.at(-1)`),{ref:'confirmReplacementRefund',args:{token:'admin-token',requestId:'refund-request',refundId:'re_replacement'}},'only an explicit check asks the server to confirm the existing refund');
    await client.evaluate(`window.renderFixture()`);await wait(60);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-refund-recovery"]')`),false,'renter does not see admin recovery controls');
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,locked:true,requests:[{id:'discovery-request',status:'approved',discoveryInvalidated:true,discoveryRecovery:true,items:[],amount:12.34,cardDuePence:1234,creditAppliedPence:0,benefitSaving:0}]};window.renderAdminFixture()})()`);await wait(60);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-discovery-recovery"]').innerText`),/Payment status unknown.*rental remains locked/is);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-withdraw"]')`),false,'the uncertain payment cannot be treated as unpaid');
    await client.evaluate(`document.querySelector('[data-testid="extension-discovery-retry"]').click()`);await wait(60);
    assert.deepEqual(await client.evaluate(`window.actionCalls.at(-1)`),{ref:'retryInvalidatedDiscovery',args:{token:'admin-token',requestId:'discovery-request'}});
    await client.evaluate(`window.renderFixture()`);await wait(60);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-discovery-recovery"]')`),false,'renter cannot see admin recovery controls');
    await client.evaluate(`(()=>{window.fixture.state={...window.fixture.state,locked:false,requests:[]};window.scrolledPanel=null;Element.prototype.scrollIntoView=function(){window.scrolledPanel=this.closest('#first-panel,#second-panel')?.id??null};window.renderTwoFixture()})()`);await wait(60);
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'second-booking'}}))`);await wait(60);
    assert.equal(await client.evaluate(`window.scrolledPanel`),'second-panel','Opening the second rental scrolls its own extension panel, not the first rental');
    assert.equal(await client.evaluate(`document.querySelector('#first-panel [data-testid="rental-extension-panel"]').dataset.open`),'false','The first rental stays closed');
    assert.equal(await client.evaluate(`document.querySelector('#second-panel [data-testid="rental-extension-panel"]').dataset.open`),'true','Only the requested rental opens');
    console.log("PASS rental extension selection: individually available conflict stays toggleable, re-quotes, and submits only the selected line; synthetic fixtures only.");
  } finally {
    if (client) { client.close(); try { await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`); } catch {} }
    if (chrome && chrome.exitCode === null) {
      const done = new Promise(resolve => chrome.once("exit", resolve));
      chrome.kill();
      await done;
    }
    server.close();
    await wait(100);
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
