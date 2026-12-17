const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");

const root = path.resolve(__dirname, "..");
const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", `${helper.slice(0, helper.indexOf("const { ConvexHttpClient }"))};return connect;`)(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const entry = `
  import React from 'react';
  import {createRoot} from 'react-dom/client';
  import {RentalConversation} from './src/components/rentals/RentalConversation';
  import {RenterRentalTools} from './src/components/rentals/RenterRentalTools';
  import {RentalRequestHistory} from './src/components/rentals/RentalRequestHistory';
  const root = createRoot(document.getElementById('root'));
  window.fixtureRender = (token = 'fixture-renter', bookingId = 'booking-handover') => {
    const scenario = new URLSearchParams(location.search);
    if (scenario.has('admin')) {
      root.render(<RentalRequestHistory token="fixture-admin" bookingId={bookingId} admin onPrepareItemChange={request => { window.preparedQuote = request; }} />);
      return;
    }
    root.render(<RentalConversation key={JSON.stringify([token, bookingId])}
      token={token}
      bookingId={bookingId}
      title="Camera and lens rental"
      stage={scenario.get('status') ?? 'confirmed'}
      tools={<RenterRentalTools token={token} bookingId={bookingId} embeddedInDialog />}
    />);
  };
  window.fixtureRender();
`;

(async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-renter-handover-"));
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" },
    bundle: true, write: false, outdir: "fixture", platform: "browser", format: "iife", jsx: "automatic", loader: { ".css": "local-css" },
    define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_CONVEX_URL": '"https://fixture.invalid"', "process.env": "{}" },
    plugins: [{ name: "renter-handover-fixture", setup(build) {
      build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/SmartImage|@\/lib\/pricing|@\/lib\/rentalPresentation)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path, { paths: [root] }) }));
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => {
        if (args.path === "convex/react") return { loader: "jsx", contents: `export const useQuery=(ref,args)=>args==='skip'?undefined:window.fixtureQuery(String(ref),args);export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,{query,args}])=>[key,useQuery(query,args)]));export const useConvex=()=>({query:async(ref,args)=>{if(String(ref)!=="rentalRequests.customerReceipt")return null;(window.receiptReads??=[]).push(args);return window.receiptResult??null}});export const usePaginatedQuery=(ref,args)=>window.fixturePages(String(ref),args);export const useMutation=ref=>async args=>{if(String(ref).startsWith('rentalChat.'))return {ok:true};window.fixtureCalls.push({ref:String(ref),args});if(window.fixtureRejectHandover&&String(ref)==='rentalRequests.submit'&&args.kind==='handover')throw Object.assign(Error('Fixture handover check changed'),{data:{code:'HANDOVER_PREVIEW_CHANGED'}});if(window.fixtureRejectAlternative&&String(ref)==='rentalRequests.submit'&&args.requestedAlternativeListingId)throw Object.assign(Error('[CONVEX M(rentalRequests.submit)] Fixture error'),{data:{code:'KIT_ALTERNATIVE_UNAVAILABLE'}});if(window.failRequest){const failure=window.failRequest;window.failRequest=false;throw Error(typeof failure==='string'?failure:'Failed to fetch')}if(String(ref)==='rentalRequests.submit'&&!window.missingRequestReceipt)return {ok:true,messageId:'fixture-request-message'};return {ok:true}};import {useCallback} from 'react';export const useAction=ref=>useCallback(async args=>{if(String(ref).startsWith('chatAttachments.'))return false;window.fixtureCalls.push({ref:String(ref),args});return String(ref)==='rentalRequests.approveAndApply'?{status:'applied',detail:'Updated'}:String(ref)==='checkout.cancelUnpaidByCustomer'&&!window.missingCancelReceipt?{ok:true,mode:'none',refundAmount:0,creditAmount:0}:{ok:true}},[ref]);` };
        if (args.path === "@cvx/_generated/api") return { loader: "js", contents: `const path=(a)=>new Proxy({}, {get:(_,b)=>a+'.'+String(b)});export const api=new Proxy({}, {get:(_,a)=>path(String(a))});` };
        if (args.path === "@/lib/pricing") return { loader: "js", contents: `export const formatGbp=value=>'£'+Number(value||0).toFixed(2);` };
        if (args.path === "@/lib/rentalPresentation") return { loader: "js", resolveDir: root, contents: `export { rentalTitle, requestDate, RENTAL_STAGE_LABELS } from './src/lib/rentalPresentation';` };
        return { loader: "jsx", contents: `import React from 'react';export function SmartImage({src,alt,className}){return <img src={src||''} alt={alt||''} className={className||''}/>} ` };
      });
    }}],
  });
  const script = bundle.outputFiles.find(file => file.path.endsWith(".js"))?.text;
  assert(script, "Renter handover fixture bundle contains JavaScript");
  const globalCss = (await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") })).css;
  const moduleCss = bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "";
  const photo = "/fixture-camera.webp";
  const server = http.createServer((req, res) => {
    if (req.url === "/fixture.js") { res.setHeader("content-type", "application/javascript"); return res.end(script); }
    if (req.url === "/fixture.css") { res.setHeader("content-type", "text/css"); return res.end(`${globalCss}\n${moduleCss}`); }
    if (req.url === "/fixture-camera.webp") { res.setHeader("content-type", "image/webp"); return res.end(fs.readFileSync(path.join(root, "public/images/home/ready-to-shoot-kit-20261028.webp"))); }
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>html,body,#root{margin:0;min-height:100%;background:#101111;color:#f2ede4;font-family:Arial,sans-serif}*{box-sizing:border-box}#root{max-width:720px;margin:0 auto;padding:12px}</style></head><body><div id="root"></div><script>
      window.fixtureCalls=[];const photo=${JSON.stringify(photo)},start=Date.UTC(2030,4,1,15),end=start+86400000;
      const items=[{index:0,listingId:'camera',title:'Sony FX3 camera',qty:1,start,end,pickupTime:'10:00',returnTime:'18:00',heroImage:photo,imageSources:[photo]},{index:1,listingId:'lens',title:'Sony 24–70mm lens',qty:2,start,end,pickupTime:'10:00',returnTime:'18:00',heroImage:photo,imageSources:[photo]}];
      items.forEach(item=>item.selectionKey=JSON.stringify([item.listingId,item.title,item.qty,item.start,item.end,null,null,item.pickupTime,item.returnTime]));
      window.fixtureNow=Date.now();window.fixtureQuery=(ref,args)=>{const params=new URLSearchParams(location.search),status=params.get('status')||'confirmed',cancellationKind=params.get('cancel')||'full_refund',cancellationTermsVersion=params.get('version')||(params.has('credit')?'2026-10-v10':'2026-11-v26');if(ref==='rentalChat.messages'){
        const context=window.fixtureQuery('rentalRequests.context',args);
        const kinds=context.status==='confirmed'
          ? [...(context.actionReady?['handover','items','dates','extension']:[]),'cancel','refund']
          : context.status==='active' ? ['handover',...(context.actionReady?['refund','extension']:[])] : ['cancel'];
        const page=kinds.map((kind,index)=>({_id:'request-'+kind,sender:'bot',text:'Choose how to continue.',at:start+index,meta:{renterAction:{kind,...(kind==='handover'&&context.status==='active'?{handoverKind:'return'}:{}),...(kind==='items'&&params.has('gaffer-draft')?{suggestedItemRequest:'Can I swap my FX3 for an FX6?'}:{})}}}));
        if(params.get('credit')==='1')page.push({_id:'credit-offer',sender:'owner',text:'Credit offer',at:start+20,meta:{kind:'full_credit_offer',offerId:'fixture-credit'}});
        return {page,isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false}};
      }if(ref==='rentalCreditOffers.get')return{status:'offered',eligible:true,enabled:!params.has('credit-disabled'),processing:params.has('credit-processing'),serverNow:window.fixtureNow,expiresAt:window.fixtureNow+(params.has('credit-expiring')?500:60000),bookingId:'booking-handover',amountPence:2500,securityPolicyVersion:'2026-11-setup-intent-v1'};if(ref==='rentalRequests.context')return{status,actionReady:['confirmed','active'].includes(status),canRequestPaidPendingCancellation:status==='pending_verification',canRequestRefund:['confirmed','active'].includes(status),canRequestKitChange:status==='confirmed',canPrepareKitQuote:status==='confirmed'&&params.get('kit-change')!=='offline',start,end,items,cancellationKind,cancellationFullRefundDays:7,cancellationTermsVersion,direct:true,selfService:true,locked:false};if(ref==='rentalOperations.renterReschedulePreview')return{ok:true,start:args.start,end:args.start+86400000,controlsSnapshot:'fixture-date-snapshot'};if(ref==='rentalOperations.renterHandoverPreview')return{ok:true,controlsSnapshot:'fixture-snapshot',lineIndexes:[...args.lineIndexes].sort((a,b)=>a-b),kind:args.kind,time:args.time};if(ref==='rentalOperations.details')return{_id:'booking-handover',status:'confirmed',lineItems:items,cancellationKind,cancellationTermsVersion};if(ref==='rentalExtensions.state')return{status,actionReady:['confirmed','active'].includes(status),locked:false,requests:[],items,start,end,pickupTime:'10:00',returnTime:'18:00',paymentsEnabled:true};if(ref==='rentalExtensions.quote')return{available:true,items:[],priceDelta:15,baseLines:[],benefitSaving:0,unavailableItems:[],selectionConflictItems:[]};if(ref==='cartReplacements.forCart')return{items:[]};return null;};
      window.fixturePages=(ref,args)=>{const admin=new URLSearchParams(location.search).get('admin');if(ref==='rentalRequests.list'&&args.admin){if(admin==='item-pending'||admin==='item-approved'){const status=admin==='item-approved'?'approved':'pending';return{results:[{_id:'rental_change_requests-item-1',requestId:'browser-item-request-01',kind:'items',detail:'Please replace the camera with a lighter body.',createdAt:Date.UTC(2030,4,1),requestedItems:{lineIndexes:[0]},itemChangeItems:[{lineIndex:0,title:'Sony FX3 camera',qty:1}],currentLineIndexes:[0],itemSelectionStale:false,itemQuoteUnavailable:true,status,decisionNote:status==='approved'?'Approved for a later live quote.':undefined}],status:'Exhausted',loadMore:()=>{}};}const status=admin==='approved'?'approved':'pending';return{results:[{_id:'rental_change_requests-browser-1',requestId:'browser-handover-request-01',kind:'handover',detail:'The shoot is running late.',createdAt:Date.UTC(2030,4,1),requestedSnapshot:'fixture-snapshot',requestedHandover:{lineIndexes:[1],kind:'return',time:'19:00'},handoverItems:[{lineIndex:1,title:'Sony 24–70mm lens',qty:2}],status,decisionNote:status==='approved'?'Approved for 19:00 return.':undefined}],status:'Exhausted',loadMore:()=>{}};}return{results:[],status:'Exhausted',loadMore:()=>{}};};
    </script><script src="/fixture.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(temp, "chrome-"));
  const attached = !!process.env.DBC_CDP_URL;
  const chrome = attached ? null : spawn(process.env.CHROME_BIN || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  let client;
  try {
    let port = attached ? new URL(process.env.DBC_CDP_URL).port : undefined;
    for (let i=0; !port && i<100; i++) { try { port=fs.readFileSync(path.join(profile,"DevToolsActivePort"),"utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port,"Headless Chrome starts for the isolated renter fixture");
    if(!attached)process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;
    client=await connect(); await client.cmd("Page.enable");
    if(process.env.DBC_OPEN_CREDIT_OFFER_EXPIRY_ONLY==="1"){
      const offerButton='[data-testid="rental-credit-offer-request-review"]';
      const submit='[data-testid="send-renter-rental-request"]';
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed&credit=1`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(offerButton)})`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(offerButton)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector(${JSON.stringify(submit)})?.disabled===false`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(submit)})?.disabled`),false,"A current credit offer can be submitted after opening its review");
        await client.evaluate(`document.querySelector(${JSON.stringify(submit)}).focus()`);
        await client.evaluate(`(() => {
          const now=Date.now.bind(Date);
          Date.now=()=>now()+120000;
          document.dispatchEvent(new Event('visibilitychange'));
        })()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-summary"]')?.innerText.includes('no longer available')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-summary"]')?.innerText??''`),/credit offer is no longer available/i,"An already-open dialog retires its expired offer");
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-summary"]').innerText`),/£25\.00/);
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(submit)})`),false,"The expired offer removes its obsolete request button");
        assert.match(await client.evaluate(`document.activeElement?.textContent??''`),/credit offer is no longer available/i,"An expired focused action transfers focus to its status");
        fs.writeFileSync(`/tmp/dbc-open-credit-offer-expired-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-summary"]').closest('form').requestSubmit()`);
        await wait(50);
        assert.equal(await client.evaluate(`window.fixtureCalls.filter(call=>call.ref==='rentalRequests.submit').length`),0);
        await client.evaluate(`[...document.querySelectorAll('[data-testid="renter-cancellation-summary"] button')].find(button=>button.textContent.includes('standard cancellation')).click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.dataset.testid==='renter-cancellation-summary'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),'renter-cancellation-summary','The fallback focuses the standard cancellation review');
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Cancellation request details"]').value`),'','The expired credit wording never carries into the standard request');
      }
      console.log("PASS an open cancellation dialog retires an expired credit offer at mobile and desktop widths.");
      return;
    }
    if(process.env.DBC_RENTER_LOCKED_REQUEST_RECEIPT_ONLY==="1"){
      const check='[data-testid="renter-request-receipt-check"]';
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        const url=`http://127.0.0.1:${server.address().port}/?receipt-width=${width}`;
        await client.cmd("Page.navigate",{url});
        const action='[data-message-id="request-handover"] button';
        for(let i=0;i<100&&!await client.evaluate(`location.href===${JSON.stringify(url)}&&!!document.querySelector(${JSON.stringify(action)})`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(action)}).click()`);
        await wait(60);
        await client.evaluate(`(()=>{const time=document.querySelector('[data-testid="renter-handover-time"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(time,'19:00');time.dispatchEvent(new Event('change',{bubbles:true}));const reason=document.querySelector('[data-testid="renter-handover-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot is running late.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await wait(80);
        await client.evaluate(`window.failRequest='[CONVEX M(rentalRequests:submit)] [Request ID: fixture] Server Error';document.querySelector('[data-testid="send-renter-rental-request"]').click()`);
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="send-renter-rental-request"]')?.textContent==='Retry same request'`);i++)await wait(30);
        await client.evaluate(`const original=window.fixtureQuery;window.fixtureQuery=(ref,args)=>{const context=original(ref,args);return ref==='rentalRequests.context'?{...context,...(innerWidth<600?{locked:true}:{status:'returned',actionReady:false,canRequestKitChange:false,canRequestRefund:false})}:context};window.fixtureRender()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(check)})`);i++)await wait(30);
        assert(await client.evaluate(`!!document.querySelector(${JSON.stringify(check)})`), "A rental lock or closure still lets the renter check the original request");
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="send-renter-rental-request"]')`),false,"Recovery cannot send a new request");
        await client.evaluate(`document.querySelector(${JSON.stringify(check)}).click()`);
        await wait(60);
        assert.match(await client.evaluate("document.body.innerText"),/couldn’t find the original request/i);
        fs.writeFileSync(`/tmp/dbc-renter-original-request-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`window.receiptResult={messageId:'fixture-request-message'};const control=document.querySelector(${JSON.stringify(check)});control.focus();control.click()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-request-result"]')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-request-result"]')?.innerText`),/team received your request/i);
        assert.equal(await client.evaluate("document.activeElement?.dataset.testid"),"renter-request-result");
        assert.equal(await client.evaluate("document.documentElement.scrollWidth>innerWidth"),false);
        const calls=await client.evaluate(`({writes:window.fixtureCalls.filter(call=>call.ref==='rentalRequests.submit').map(call=>call.args.requestId),reads:window.receiptReads.map(receipt=>receipt.requestId)})`);
        assert.equal(calls.writes.length,1);
        assert.deepEqual(calls.reads,[calls.writes[0],calls.writes[0]],"Both checks look up the original request without resending");
      }
      console.log("PASS renter can recover the original request receipt after a rental lock or closure.");
      return;
    }
    if(process.env.DBC_RENTER_EXTENSION_STATE_RETRY_ONLY==="1"){
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:Number(process.env.DBC_EXTENSION_STATE_WIDTH || 320),height:900,deviceScaleFactor:1,mobile:!process.env.DBC_EXTENSION_STATE_WIDTH});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-extension"] button')`);i++)await wait(30);
      await client.evaluate(`(()=>{
        const original=window.fixtureQuery;
        window.extensionReads=[];
        window.fixtureQuery=(ref,args)=>{
          const current=original(ref,args);
          if(ref==='rentalChat.messages'&&args?.bookingId&&current?.page)return {...current,page:[...current.page,{_id:'priced-extension-retry',sender:'bot',text:'Choose extension dates from this estimate.',at:Date.UTC(2029,11,30),meta:{extensionOffer:{bookingId:'booking-handover',quoteStatus:'available',total:15,extraDays:1,items:[{index:0,listingId:'listing-camera',title:'Camera',qty:1,originalEnd:Date.UTC(2030,0,4),originalReturnTime:'18:00',returnTime:'18:00'}],availableIndexes:[0]}}}]};
          if(ref!=='rentalExtensions.state')return current;
          window.extensionReads.push({bookingId:args.bookingId,token:args.token,refreshKey:args.refreshKey});
          if(!args.refreshKey)return Error('[CONVEX Q(rentalExtensions.state)] fixture error');
          return window.allowExtensionRead?current:undefined;
        };
        window.fixtureRender('extension-retry-renter');
      })()`);
      const card='[data-message-id="request-extension"]';
      const pricedCard='[data-message-id="priced-extension-retry"]';
      const retryButton=pricedCard+' [data-testid="gaffer-extension-retry-status"]';
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(retryButton)})`);i++)await wait(30);
      assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(pricedCard)})?.innerText`),/couldn’t check your extension status/i);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-chat-composer"] textarea')`),true);
      assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(pricedCard)}+' [data-testid="gaffer-extension-open"]')`),false);
      await client.evaluate(`const retry=document.querySelector(${JSON.stringify(retryButton)});retry.focus();retry.click()`);
      await wait(100);
      assert.equal(await client.evaluate('document.activeElement?.textContent'),'Checking status…');
      assert.equal(await client.evaluate('document.activeElement?.getAttribute("aria-disabled")'),'true');
      await client.evaluate(`window.allowExtensionRead=true;window.fixtureRender('extension-retry-renter')`);
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(card)}+' [data-testid="gaffer-renter-action-open"]')`);i++)await wait(30);
      assert.equal(await client.evaluate('document.activeElement?.getAttribute("data-testid")'),'extension-offer-title','The restored estimate keeps keyboard context');
      assert(await client.evaluate(`window.extensionReads.some(read=>read.bookingId==='booking-handover'&&read.token==='extension-retry-renter'&&read.refreshKey)`),'The card only refreshes its authorized rental');
      await client.evaluate(`document.querySelector(${JSON.stringify(card)}+' [data-testid="gaffer-renter-action-open"]').click()`);
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`);i++)await wait(30);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`),true);
      assert.deepEqual(await client.evaluate('window.fixtureCalls'),[]);
      console.log('PASS renter chat survives an extension status failure and retries into the same rental form.');
      return;
    }
    if(process.env.DBC_RENTER_GAFFER_ITEM_DRAFT_ONLY==="1"){
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed&gaffer-draft=1`});
        const action='[data-message-id="request-items"] [data-testid="gaffer-items-open"]';
        const editor='[data-testid="renter-item-change-request"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(action)})`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(action)}).click()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(editor)})?.value`);i++)await wait(30);
        const draft=await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(editor)}),form=input.closest('form');return {note:input.value,selected:form.querySelectorAll('label[data-testid^="renter-item-change-"] input:checked').length,sendDisabled:form.querySelector('button:not([type="button"])').disabled}})()`);
        assert.deepEqual(draft,{note:'Can I swap my FX3 for an FX6?',selected:0,sendDisabled:true});
        assert.deepEqual(await client.evaluate('window.fixtureCalls'),[]);
      }
      console.log('PASS Gaffer equipment wording reaches the editable request on both widths, with no items automatically selected or submitted.');
      return;
    }
    if(process.env.DBC_RENTER_RESET_KIT_DRAFT_ONLY==="1"){
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-items"] button')`);i++)await wait(30);
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:request-rental-alternative',{detail:{bookingId:'booking-handover',title:'Suggested camera',listingId:'listing-alternative',messageId:'message-alternative'}}))`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-item-change-request"]')`);i++)await wait(30);
        await client.evaluate(`(()=>{
          const note=document.querySelector('[data-testid="renter-item-change-request"]');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(note,'This is an earlier request draft.');
          note.dispatchEvent(new Event('input',{bubbles:true}));
          document.querySelector('[data-testid="renter-item-change-0"] input').click();
        })()`);
        const reset='[data-testid="reset-kit-request-draft"]';
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(reset)})`),true,'A renter can explicitly reset a filled draft');
        await client.evaluate(`document.querySelector(${JSON.stringify(reset)}).click()`);
        const card=await client.evaluate(`(()=>{
          const draft=document.querySelector('[data-testid="renter-item-change-request"]'),form=draft.closest('form');
          return{note:draft.value,focus:document.activeElement===draft,suggestion:form.innerText.includes('Suggested replacement:'),selected:form.querySelectorAll('label[data-testid^="renter-item-change-"] input:checked').length,send:form.querySelector('button:not([type="button"])').disabled};
        })()`);
        assert.deepEqual(card,{note:'',focus:true,suggestion:false,selected:0,send:true});
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(reset)})`),false);
        assert.deepEqual(await client.evaluate('window.fixtureCalls'),[]);
      }
      console.log('PASS renter can reset an equipment change draft without submitting or affecting the booking.');
      return;
    }
    if(process.env.DBC_RENTER_KIT_DRAFT_ONLY==="1"){
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
        const action='[data-message-id="request-items"] button',editor='[data-testid="renter-item-change-request"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(action)})`);i++)await wait(30);
        const open=async()=>{
          await client.evaluate(`document.querySelector(${JSON.stringify(action)}).click()`);
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(editor)})`);i++)await wait(30);
        };
        const close=async()=>{
          await client.evaluate(`document.querySelector('[data-testid="renter-request-close"]').click()`);
          for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]').hidden`);i++)await wait(30);
        };
        await open();
        await client.evaluate(`(()=>{
          document.querySelector('[data-testid="renter-item-change-1"] input').click();
          const note=document.querySelector(${JSON.stringify(editor)});
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(note,'I need a lighter camera.');
          note.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
        await close();
        await open();
        const state=`({reason:document.querySelector(${JSON.stringify(editor)}).value,selected:[...document.querySelectorAll('label[data-testid^="renter-item-change-"] input:checked')].map(input=>input.closest('label').dataset.testid)})`;
        assert.deepEqual(await client.evaluate(state),{reason:'I need a lighter camera.',selected:['renter-item-change-0']});
        assert.deepEqual(await client.evaluate('window.fixtureCalls'),[]);
        await client.evaluate(`document.querySelector(${JSON.stringify(editor)}).closest('form').querySelector('button:not([type="button"])').click()`);
        for(let i=0;i<100&&!await client.evaluate('window.fixtureCalls.length===1');i++)await wait(30);
        await close();
        await open();
        assert.deepEqual(await client.evaluate(state),{reason:'',selected:['renter-item-change-0','renter-item-change-1']},'The successful submission clears the recovered draft');
      }
      console.log('PASS renter kit draft survives dismissal and is cleared by a confirmed submission.');
      return;
    }
    if(process.env.DBC_RENTER_ALTERNATIVE_RECOVERY_ONLY==="1"){
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:320,height:900,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-items"] button')`);i++)await wait(30);
      await client.evaluate(`window.fixtureRejectAlternative=true;window.dispatchEvent(new CustomEvent('dbc:request-rental-alternative',{detail:{bookingId:'booking-handover',title:'Suggested camera',listingId:'listing-alternative',messageId:'message-alternative'}}))`);
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-item-change-request"]')`);i++)await wait(30);
      await client.evaluate(`(()=>{
        document.querySelector('[data-testid="renter-item-change-0"] input').click();
        const note=document.querySelector('[data-testid="renter-item-change-request"]');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(note,'I need a lighter camera.');
        note.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      const submit=`document.querySelector('[data-testid="renter-item-change-request"]').closest('form').querySelector('button:not([type="button"])').click()`;
      await client.evaluate(submit);
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-rental-tools"] [role="alert"]')`);i++)await wait(30);
      const result=await client.evaluate(`({
        notice:document.querySelector('[data-testid="renter-rental-tools"] [role="alert"]').innerText,
        copy:document.querySelector('[data-testid="renter-item-change-items"]').innerText,
        note:document.querySelector('[data-testid="renter-item-change-request"]').value,
        selected:document.querySelector('[data-testid="renter-item-change-0"] input').checked,
      })`);
      assert.match(result.notice,/suggested replacement is no longer available/i);
      assert.doesNotMatch(result.copy,/Suggested replacement:/);
      assert.equal(result.note,'I need a lighter camera.');
      assert.equal(result.selected,true);
      assert.equal(await client.evaluate('window.fixtureCalls.length'),1);
      await client.evaluate(submit);
      for(let i=0;i<100&&!await client.evaluate('window.fixtureCalls.length===2');i++)await wait(30);
      const [oldRequest,newRequest]=await client.evaluate('window.fixtureCalls.map(call=>call.args)');
      assert.equal(oldRequest.requestedAlternativeListingId,'listing-alternative');
      assert.equal(newRequest.requestedAlternativeListingId,undefined);
      assert.equal(newRequest.detail,'I need a lighter camera.');
      assert.deepEqual(newRequest.itemLineIndexes,[0]);
      assert.notEqual(newRequest.requestId,oldRequest.requestId,'Changing the requested kit starts a distinct idempotent request');
      console.log('PASS renter can recover from a retired equipment suggestion without rewriting the draft.');
      return;
    }
    if(process.env.DBC_RENTER_STALE_KIT_HISTORY_ONLY==="1"){
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-handover"] button')`);i++)await wait(30);
        await client.evaluate(`(()=>{
          const original=window.fixturePages;
          window.fixturePages=(ref,args)=>ref==='rentalRequests.list'&&!args.admin?{results:[{_id:'stale-history',kind:'items',status:'pending',detail:'Swap the original camera',requestedItems:{lineIndexes:[0]},itemSelectionStale:true,itemChangeItems:[{title:'Original camera',qty:1}]},{_id:'finished-history',kind:'items',status:'approved',detail:'Prior completed change',requestedItems:{lineIndexes:[0]},itemSelectionStale:true,execution:{status:'applied',detail:'Completed earlier'}}],status:'Exhausted'}:original(ref,args);
          window.fixtureRender('stale-history-renter');
          window.dispatchEvent(new CustomEvent('dbc:show-renter-request',{detail:{bookingId:'booking-handover'}}));
        })()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="requested-item-lines-stale-history"]')`);i++)await wait(30);
        const stale='[data-testid="requested-item-lines-stale-history"]';
        const finished='[data-testid="requested-item-lines-finished-history"]';
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(stale)}).closest('article').innerText`),/Items changed[\s\S]*Select the current items/);
        assert.doesNotMatch(await client.evaluate(`document.querySelector(${JSON.stringify(finished)}).closest('article').innerText`),/Items changed|Select the current items/);
        await client.evaluate(`document.querySelector(${JSON.stringify(stale)}+' button').click()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-item-change-request"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid^="renter-item-change-"] input:checked').length`),0,'The refreshed request never auto-selects replacement items');
        assert.deepEqual(await client.evaluate('window.fixtureCalls'),[]);
      }
      console.log('PASS renter request history explains stale kit selections and opens an explicit fresh selection.');
      return;
    }
    if(process.env.DBC_RENTER_REQUEST_FOCUS_TRAP_ONLY==="1"){
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
        const opener='[data-message-id="request-handover"] button';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(opener)})`);i++)await wait(30);
        await client.evaluate(`(()=>{const opener=document.querySelector(${JSON.stringify(opener)});opener.focus();opener.click()})()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-handover-reason"]')`);i++)await wait(30);
        const key=async(name,code,modifiers=0)=>{
          await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:name,code:name,windowsVirtualKeyCode:code,modifiers});
          await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:name,code:name,windowsVirtualKeyCode:code,modifiers});
        };
        await client.evaluate(`document.querySelector('[data-testid="renter-handover-reason"]').focus()`);
        await key('Tab',9);
        assert.equal(await client.evaluate('document.activeElement?.dataset.testid'),'renter-request-close','The last enabled form control wraps to Close');
        await key('Tab',9,8);
        assert.equal(await client.evaluate('document.activeElement?.dataset.testid'),'renter-handover-reason','Reverse Tab avoids the disabled submit button');
        await client.evaluate(`document.activeElement.blur()`);
        await key('Tab',9);
        assert.equal(await client.evaluate('document.activeElement?.dataset.testid'),'renter-request-close','Tab stays in the dialog after focus is lost on a live update');
        await client.evaluate(`(()=>{
          const extra=document.createElement('details');
          extra.innerHTML='<summary id="history-disclosure">Show history</summary><button type="button" id="hidden-history-action">History action</button>';
          document.querySelector('[data-testid="renter-handover-reason"]').closest('form').after(extra);
        })()`);
        await key('Tab',9,8);
        assert.equal(await client.evaluate('document.activeElement?.id'),'history-disclosure','Reverse Tab reaches the history disclosure and skips its collapsed action');
        await key('Tab',9);
        assert.equal(await client.evaluate('document.activeElement?.dataset.testid'),'renter-request-close','Tab wraps from a visible history disclosure');
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:show-renter-request',{detail:{bookingId:'booking-handover'}}))`);
        await key('Escape',27);
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]').hidden`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement===document.querySelector(${JSON.stringify(opener)})`),true,'Repeated open events from inside the form preserve its originating chat action');
        await client.evaluate(`document.querySelector(${JSON.stringify(opener)}).click()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-handover-reason"]')`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(opener)}).disabled=true`);
        await key('Escape',27);
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]').hidden`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement===document.querySelector('[data-testid="renter-chat-composer"] textarea')`),true,'A closed dialog returns focus to the current chat composer if the opening action is no longer available');
      }
      console.log('PASS renter request dialog keyboard focus remains within the open form and restores to its action on close.');
      return;
    }
    if(process.env.DBC_HANDOVER_PREVIEW_SNAPSHOT_ONLY==="1"){
      const status = '[data-testid="renter-rental-tools"] form [role="status"]';
      const submit = '[data-testid="send-renter-rental-request"]';
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-handover"] button')`);i++)await wait(30);
        await client.evaluate(`(() => {
          const query=window.fixtureQuery;
          window.previewVariant='old';
          window.fixtureQuery=(ref,args)=>{
            const result=query(ref,args);
            if(ref!=='rentalOperations.renterHandoverPreview')return result;
            if(window.previewVariant==='old')return {...result,time:'16:00',lineIndexes:[0]};
            if(window.previewVariant==='waiting')return undefined;
            return {...result,controlsSnapshot:window.previewVariant};
          };
          window.changeHandoverTime=value=>{
            const time=document.querySelector('[data-testid="renter-handover-time"]');
            Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(time,value);
            time.dispatchEvent(new Event('change',{bubbles:true}));
          };
          document.querySelector('[data-message-id="request-handover"] button').click();
        })()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-handover-reason"]')`);i++)await wait(30);
        await client.evaluate(`(() => {
          window.changeHandoverTime('19:00');
          const reason=document.querySelector('[data-testid="renter-handover-reason"]');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Please move the pickup after the meeting.');
          reason.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(status)})?.innerText??''`),/Checking availability/i);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(submit)}).disabled`),true,'An available result for the wrong time and items cannot enable submit');
        await client.evaluate(`window.previewVariant='first-reviewed';window.changeHandoverTime('20:00')`);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(submit)}).disabled`),false);
        await client.evaluate(`window.fixtureRejectHandover=true;window.previewVariant='waiting';document.querySelector(${JSON.stringify(submit)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('Review the refreshed check')`);i++)await wait(30);
        assert.match(await client.evaluate('document.body.innerText'),/Review the refreshed check/);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-handover-time"]').value`),'20:00','Refreshing preserves the proposed time');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(submit)}).disabled`),true);
        await client.evaluate(`window.fixtureRejectHandover=false;window.previewVariant='second-reviewed';window.changeHandoverTime('21:00');window.changeHandoverTime('20:00')`);
        await client.evaluate(`document.querySelector(${JSON.stringify(submit)}).click()`);
        const writes=await client.evaluate(`window.fixtureCalls.filter(call=>call.ref==='rentalRequests.submit').map(call=>call.args)`);
        assert.equal(writes.length,2);
        assert.deepEqual(writes.map(write=>write.displayedHandoverSnapshot),['first-reviewed','second-reviewed']);
        assert.notEqual(writes[0].requestId,writes[1].requestId,'A definite stale quote starts a fresh request after review');
      }
      console.log("PASS handover changes require a matching availability result and retain the draft when the result changes.");
      return;
    }
    if(process.env.DBC_HANDOVER_LIVE_ITEMS_ONLY==="1"){
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:320,height:844,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-handover"] button')`);i++)await wait(30);
      await client.evaluate(`(()=>{
        const original=window.fixtureQuery;
        window.fixtureQuery=(ref,args)=>{
          const result=original(ref,args);
          if(ref!=='rentalRequests.context'||!window.fixtureNewKit)return result;
          return {...result,items:result.items.map((row,index)=>index===1?{...row,title:'Replacement camera',selectionKey:'updated-camera'}:row)};
        };
        document.querySelector('[data-message-id="request-handover"] button').click();
      })()`);
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-handover-reason"]')`);i++)await wait(30);
      await client.evaluate(`(()=>{
        const time=document.querySelector('[data-testid="renter-handover-time"]');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(time,'19:00');
        time.dispatchEvent(new Event('change',{bubbles:true}));
        const reason=document.querySelector('[data-testid="renter-handover-reason"]');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Please move the pickup after the meeting.');
        reason.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      await wait(50);
      await client.evaluate(`window.fixtureNewKit=true;window.fixtureRender()`);
      await wait(100);
      const state=await client.evaluate(`(()=>{
        const reason=document.querySelector('[data-testid="renter-handover-reason"]'),form=reason?.closest('form');
        return {draft:reason?.value,time:form?.querySelector('[data-testid="renter-handover-time"]').value,
          title:form?.querySelector('[data-testid="renter-handover-item-1"]').closest('label').innerText,
          selected:form?.querySelectorAll('[data-testid^="renter-handover-item-"]:checked').length,
          notice:form?.querySelector('[role="status"]')?.textContent,
          disabled:form?.querySelector('button:not([type="button"])').disabled};
      })()`);
      assert.equal(state.draft,'Please move the pickup after the meeting.','An updated kit never closes the draft or erases the renter’s reason');
      assert.equal(state.time,'19:00');
      assert.match(state.title,/Replacement camera/);
      assert.equal(state.selected,0);
      assert.match(state.notice,/Booked items changed. Select the items again/);
      assert.equal(state.disabled,true);
      assert.deepEqual(await client.evaluate('window.fixtureCalls'),[]);
      await client.evaluate(`document.querySelector('[data-testid="renter-handover-item-1"]').click()`);
      for(let i=0;i<100&&!await client.evaluate(`!document.querySelector('[data-testid="renter-handover-time"]').closest('form').querySelector('button:not([type="button"])').disabled`);i++)await wait(30);
      await client.evaluate(`document.querySelector('[data-testid="renter-handover-time"]').closest('form').querySelector('button:not([type="button"])').click()`);
      for(let i=0;i<100&&!await client.evaluate('window.fixtureCalls.length===1');i++)await wait(30);
      const call=await client.evaluate('window.fixtureCalls[0]');
      assert.equal(call.ref,'rentalRequests.submit');
      assert.deepEqual(call.args.handoverLineIndexes,[1]);
      assert.deepEqual(call.args.expectedItemKeys,['updated-camera']);
      console.log('PASS renter reviews freshly changed items without losing the handover request draft.');
      return;
    }
    if(process.env.DBC_DELIVERY_REQUEST_LIVE_LEGS_ONLY==="1"){
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:320,height:844,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-handover"] button')`);i++)await wait(30);
      await client.evaluate(`(()=>{
        const original=window.fixtureQuery;
        window.fixtureQuery=(ref,args)=>{
          const result=original(ref,args);
          if(ref!=='rentalRequests.context')return result;
          return {...result,canRequestDelivery:!window.fixtureCollectionOnly,canRequestCollection:!!window.fixtureCollectionOnly};
        };
        window.fixtureRender();
        window.dispatchEvent(new CustomEvent('dbc:open-renter-request',{detail:{bookingId:'booking-handover',kind:'delivery'}}));
      })()`);
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-delivery-address"]')`);i++)await wait(30);
      const updateAddress=`(address,postcode)=>[["renter-delivery-address",HTMLTextAreaElement.prototype,address],["renter-delivery-postcode",HTMLInputElement.prototype,postcode]].forEach(([testId,prototype,value])=>{
        const field=document.querySelector('[data-testid="'+testId+'"]');
        Object.getOwnPropertyDescriptor(prototype,'value').set.call(field,value);
        field.dispatchEvent(new Event('input',{bubbles:true}));
      })`;
      await client.evaluate(`(${updateAddress})('Original delivery address','SW1A 1AA')`);
      await client.evaluate(`window.fixtureCollectionOnly=true;window.fixtureRender()`);
      await wait(100);
      const fields=await client.evaluate(`(()=>{
        const address=document.querySelector('[data-testid="renter-delivery-address"]');
        const postcode=document.querySelector('[data-testid="renter-delivery-postcode"]');
        const submit=address.closest('form').querySelector('button:not([type="button"])');
        return {address:address.value,postcode:postcode.value,label:address.labels[0].textContent,submit:submit.textContent};
      })()`);
      assert.equal(fields.address,'','The original delivery address cannot silently become the collection address');
      assert.equal(fields.postcode,'');
      assert.match(fields.label,/Collection address/);
      assert.match(fields.submit,/Request collection quote/);
      assert.deepEqual(await client.evaluate('window.fixtureCalls'),[]);
      await client.evaluate(`(${updateAddress})('New collection address','EC1A 1BB')`);
      await client.evaluate(`document.querySelector('[data-testid="renter-delivery-address"]').closest('form').querySelector('button:not([type="button"])').click()`);
      for(let i=0;i<100&&!await client.evaluate('window.fixtureCalls.length===1');i++)await wait(30);
      const call=await client.evaluate('window.fixtureCalls[0]');
      assert.equal(call.ref,'rentalRequests.submit');
      assert.equal(call.args.deliveryLegs,'collection_only');
      assert.match(call.args.detail,/New collection address\nPostcode: EC1A 1BB/);
      assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"]').innerText`),/Request sent with your collection details/);
      console.log('PASS delivery quote draft cannot silently transfer its saved address to a newly available collection quote.');
      return;
    }
    if(process.env.DBC_HANDOVER_LIVE_STATUS_ONLY==="1"){
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:320,height:844,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-handover"] button')`);i++)await wait(30);
      await client.evaluate(`(()=>{
        const original=window.fixtureQuery;
        window.fixtureQuery=(ref,args)=>{
          const result=original(ref,args);
          return ref==='rentalRequests.context'&&window.fixtureNowActive?{...result,status:'active',actionReady:false,canRequestActiveReturnTime:true}:result;
        };
        document.querySelector('[data-message-id="request-handover"] button').click();
      })()`);
      for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="renter-handover-kind"]')?.value==='pickup'`);i++)await wait(30);
      await client.evaluate(`(()=>{
        document.querySelector('[data-testid="renter-handover-item-0"]').click();
        const time=document.querySelector('[data-testid="renter-handover-time"]');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(time,'19:00');
        time.dispatchEvent(new Event('change',{bubbles:true}));
        const reason=document.querySelector('[data-testid="renter-handover-reason"]');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Please move the handover around the shoot.');
        reason.dispatchEvent(new Event('input',{bubbles:true}));
        window.fixtureNowActive=true;
        window.fixtureRender();
      })()`);
      await wait(120);
      const state=await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="renter-handover-kind"]').closest('form');return{
        title:form.querySelector('h3').textContent,kind:form.querySelector('[data-testid="renter-handover-kind"]').value,
        time:form.querySelector('[data-testid="renter-handover-time"]').value,reason:form.querySelector('textarea').value,
        picked:[...form.querySelectorAll('[data-testid^="renter-handover-item-"]:checked')].map(input=>input.dataset.testid),
        canSubmit:!form.querySelector('button:not([type="button"])').disabled,note:form.querySelector('[role="status"]')?.textContent,
      }})()`);
      assert.match(state.title,/Ask to change return time/);
      assert.equal(state.kind,'return');
      assert.equal(state.time,'','An old pickup time is never treated as a proposed return time');
      assert.equal(state.reason,'Please move the handover around the shoot.');
      assert.deepEqual(state.picked,['renter-handover-item-1']);
      assert.equal(state.canSubmit,false);
      assert.match(state.note,/Pickup time can no longer be changed/);
      assert.deepEqual(await client.evaluate('window.fixtureCalls'),[]);
      await client.evaluate(`(()=>{
        const time=document.querySelector('[data-testid="renter-handover-time"]');
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(time,'20:00');
        time.dispatchEvent(new Event('change',{bubbles:true}));
      })()`);
      for(let i=0;i<80&&!await client.evaluate(`!document.querySelector('[data-testid="renter-handover-time"]').closest('form').querySelector('button:not([type="button"])').disabled`);i++)await wait(30);
      await client.evaluate(`document.querySelector('[data-testid="renter-handover-time"]').closest('form').querySelector('button:not([type="button"])').click()`);
      for(let i=0;i<80&&!await client.evaluate('window.fixtureCalls.length===1');i++)await wait(30);
      const request=await client.evaluate('window.fixtureCalls[0]');
      assert.equal(request.ref,'rentalRequests.submit');
      assert.equal(request.args.handoverKind,'return');
      assert.equal(request.args.handoverTime,'20:00');
      assert.deepEqual(request.args.handoverLineIndexes,[1]);
      console.log('PASS an open pickup request safely transitions to a return request after handover.');
      return;
    }
    if(process.env.DBC_HANDOVER_ITEM_SCHEDULE_ONLY==="1"){
      for(const width of [320,1280]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-handover"] button')`);i++)await wait(30);
        await client.evaluate(`(()=>{const original=window.fixtureQuery;window.fixtureQuery=(ref,args)=>{
          const result=original(ref,args);
          if(ref!=='rentalRequests.context')return result;
          return {...result,items:result.items.map((item,index)=>({...item,title:'SonyCinemaCameraWithExtraordinarilyLongListingNameSuffix',qty:1,start:item.start+index*86400000,end:item.end+index*86400000,returnTime:index ? undefined : '18:00'}))};
        };window.fixtureRender('split-schedule-renter')})()`);
        await wait(100);
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-renter-request',{detail:{bookingId:'booking-handover',kind:'handover',handoverKind:'return'}}))`);
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="renter-handover-kind"]')?.value==='return'`);i++)await wait(30);
        const rows=`[...document.querySelectorAll('[data-testid^="renter-handover-item-"]')].map(input=>{const row=input.closest('label'),title=row.querySelector('span span');return {copy:row.innerText,fits:title.scrollWidth<=title.clientWidth+1}})`;
        const returns=await client.evaluate(rows);
        assert.match(returns[0].copy,/Return · Thu, 2 May 2030 · 18:00 London time/);
        assert.match(returns[1].copy,/Return · Fri, 3 May 2030 · Time to confirm/);
        assert(returns.every(row=>row.fits),JSON.stringify(returns));
        await client.evaluate(`(()=>{const choice=document.querySelector('[data-testid="renter-handover-kind"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(choice,'pickup');choice.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        const pickups=await client.evaluate(rows);
        assert.match(pickups[0].copy,/Pickup · Wed, 1 May 2030 · 10:00 London time/);
        assert.match(pickups[1].copy,/Pickup · Thu, 2 May 2030 · 10:00 London time/);
        assert.equal(await client.evaluate('window.fixtureCalls.length'),0);
      }
      console.log('PASS renter handover writes no changes while showing each listing’s distinct pickup and return schedule.');
      return;
    }
    for(const device of [{width:320,height:760,mobile:true,status:"confirmed"},{width:390,height:844,mobile:true,status:"confirmed"},{width:430,height:932,mobile:true,status:"confirmed"},{width:768,height:1024,mobile:false,status:"confirmed"},{width:1280,height:900,mobile:false,status:"active"},{width:1440,height:960,mobile:false,status:"confirmed"}]){
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:device.width,height:device.height,deviceScaleFactor:1,mobile:device.mobile});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=${device.status}`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-handover"] button')`);i++)await wait(50);
      assert.equal(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`),true,`No horizontal overflow at ${device.width}px`);
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-renter-request',{detail:{bookingId:'other-booking',kind:'handover',handoverKind:'return'}}))`); await wait(50);
      assert.equal(await client.evaluate(`!document.querySelector('[data-testid="renter-request-overlay"]').hidden`),false,'A different booking cannot open this request');
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-renter-request',{detail:{bookingId:'booking-handover',kind:'handover',handoverKind:'return'}}))`); await wait(100);
      assert.equal(await client.evaluate(`!document.querySelector('[data-testid="renter-request-overlay"]').hidden`),true,'Chat action opens rental controls');
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-handover-kind"]')?.value`),'return','Chat action opens the requested return form');
      assert.equal(await client.evaluate(`window.fixtureCalls.length`),0,'Opening a form does not submit a request');
      assert.equal(await client.evaluate(`document.querySelector('[role="dialog"]')?.getAttribute('aria-modal')`), 'true', 'The request opens in the real accessible chat dialog');
      if (device.width === 320 || device.width === 1440) {
        fs.writeFileSync(`/tmp/dbc-renter-actions-open-${device.width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      }
      await client.evaluate(`document.querySelector('[data-testid="renter-request-close"]').click()`); await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]').hidden`), true, 'Closing the dialog hides the request');
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'another-booking'}}))`);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`), false, "Another booking cannot open the extension form");
      await client.evaluate(`document.querySelector('[data-message-id="request-extension"] button').click()`); await wait(80);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`), true, 'The chat card opens the real extension form');
      await client.evaluate(`document.querySelector('[data-message-id="request-handover"] button').click()`); await wait(80);
      assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid^="renter-handover-item-"]').length`),2);
      assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid^="renter-handover-item-"]:checked').length`),2,"All lines are selected by default");
      assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="renter-handover-items"] img').length`),2,"Selected listings use their real supplied photos");
      const kinds=await client.evaluate(`Array.from(document.querySelector('[data-testid="renter-handover-kind"]').options).map(option=>option.value)`);
      assert(device.status==="confirmed"?kinds.includes("pickup")&&kinds.includes("return"):!kinds.includes("pickup")&&kinds.includes("return"),"Confirmed rentals can request pickup or return; active rentals can request return only");
      await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="renter-handover-kind"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'return');select.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('[data-testid="renter-handover-item-0"]').click();const time=document.querySelector('[data-testid="renter-handover-time"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(time,'19:00');time.dispatchEvent(new Event('change',{bubbles:true}));const reason=document.querySelector('[data-testid="renter-handover-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot is running late.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(100);
      if(device.status==='confirmed'){
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-renter-request',{detail:{bookingId:'booking-handover',kind:'items'}}));window.dispatchEvent(new CustomEvent('dbc:request-rental-alternative',{detail:{bookingId:'booking-handover',title:'Alternative camera',listingId:'alternative',messageId:'message'}}));window.dispatchEvent(new CustomEvent('dbc:open-rental-cancellation',{detail:{bookingId:'booking-handover',offerId:'offer',proposedCreditPence:2500}}))`); await wait(80);
        assert.match(await client.evaluate(`document.querySelector('[role="dialog"] [role="alert"]')?.textContent||''`),/details are unchanged/i,'The conflict is announced inside the dialog');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-handover-reason"]')?.value`),'The shoot is running late.','Other cards preserve the current request draft');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-handover-time"]')?.value`),'19:00','Other cards preserve selected time');
        assert.match(await client.evaluate(`document.body.textContent`),/Finish or close your current request/,'The renter is told why another request did not open');
        assert.equal(await client.evaluate(`(()=>{const dialog=document.querySelector('[role="dialog"]'),alert=dialog.querySelector('[role="alert"]').getBoundingClientRect(),form=dialog.querySelector('form').getBoundingClientRect();return alert.bottom<=form.top&&document.documentElement.scrollWidth<=innerWidth})()`),true,'The alert does not obscure the form');
        if(device.width===320)fs.writeFileSync('/tmp/dbc-renter-request-draft-conflict-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/available now, but not reserved.*time changes only when the team approves and confirms/i);
      await client.evaluate(`document.querySelector('[data-testid="renter-handover-reason"]').closest('form').querySelector('button:not([type="button"])').click()`); await wait(120);
      const call=(await client.evaluate("window.fixtureCalls")).at(-1);
      assert.equal(call.ref,"rentalRequests.submit");assert.equal(call.args.kind,"handover");assert.equal(call.args.handoverKind,"return");assert.equal(call.args.handoverTime,"19:00");assert.deepEqual(call.args.handoverLineIndexes,[1]);assert.equal(JSON.parse(call.args.expectedItemKeys[0])[0],"lens");assert.equal(call.args.detail,"The shoot is running late.");
      if(device.status==="confirmed"){
        await client.evaluate(`document.querySelector('[data-testid="renter-request-close"]').click()`); await wait(50);
        await client.evaluate(`document.querySelector('[data-message-id="request-items"] button').click()`);await wait(80);
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="renter-item-change-0"],[data-testid="renter-item-change-1"]').length`),2,"The kit-change form lists each booked item");
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="renter-item-change-0"] input:checked,[data-testid="renter-item-change-1"] input:checked').length`),2,"All booked lines start selected");
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="renter-item-change-items"] img').length`),2,"Each selected item has its supplied listing photo");
        for(let attempt=0;attempt<100&&!await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="renter-item-change-items"] img')).every(image=>image.complete&&image.naturalWidth>0)`);attempt++)await wait(30);
        assert(await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="renter-item-change-items"] img')).every(image=>image.complete&&image.naturalWidth>0)`),'Kit-change fixture photographs decode, not just image elements');
        const longTitle=await client.evaluate(`(()=>{const row=document.querySelector('[data-testid="renter-item-change-0"]'),title=row.querySelector('span span'),original=title.textContent;title.textContent='AReallyLongUnbrokenCameraListingNameForTheRequestedKitChange';const bounds=row.getBoundingClientRect(),text=title.getBoundingClientRect(),result={page:document.documentElement.scrollWidth,right:text.right,rowRight:bounds.right,fits:title.scrollWidth<=title.clientWidth+1,vertical:title.scrollHeight<=title.clientHeight+1};title.textContent=original;return result})()`);
        assert(longTitle.page<=device.width&&longTitle.fits&&longTitle.vertical&&longTitle.right<=longTitle.rowRight,`Long booked listing names remain readable at ${device.width}px: ${JSON.stringify(longTitle)}`);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-items"]').textContent`),/Original return · 2 May · 18:00/);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-items"]').textContent`),/Return the current items at the original booked time/);
        await client.evaluate(`(()=>{document.querySelector('[data-testid="renter-item-change-1"] input').click();const reason=document.querySelector('[data-testid="renter-item-change-request"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Please swap the camera for a lighter body.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
        assert(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="renter-item-change-request"]').closest('form').querySelector('button:not([type="button"])');button.focus();return button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'&&button.getBoundingClientRect().height>=44})()`),'The kit-change submit action is touch-sized and has visible keyboard focus');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])').disabled`),false,"The request can be sent once an item and a reason are supplied");
        const itemChangeScreenshot=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync(`/tmp/dbc-renter-item-change-${device.width}.png`,Buffer.from(itemChangeScreenshot.data,"base64"));
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-items"]').getBoundingClientRect().width > 0`),true,'The captured kit-change form is visible');
        await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])').click()`);await wait(120);
        const itemChangeCall=(await client.evaluate("window.fixtureCalls")).at(-1);assert.equal(itemChangeCall.ref,"rentalRequests.submit");assert.equal(itemChangeCall.args.kind,"items");assert.deepEqual(itemChangeCall.args.itemLineIndexes,[0],"The selected camera line is sent as structured request data");assert.equal(itemChangeCall.args.detail,"Please swap the camera for a lighter body.","The renter’s explanation stays short and free of duplicated listing text");
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/team will check availability and price.*Nothing changes until you accept/i);
      }else{
        assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-items"] [data-testid="gaffer-items-open"]')`),false,"Active rentals do not expose the pre-pickup kit-change form");
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-renter-request',{detail:{bookingId:'booking-handover',kind:'replacement'}}))`);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="active-replacement-form"]')`),false,"An active rental without eligible collected items cannot open a replacement form");
      }
      if(device.width===1440){
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="request-dates"] button').textContent`),/Choose rental dates/i,"The date action makes the approval request explicit before opening");
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="request-cancel"] button').textContent`),/View cancellation options/i,"The initial control describes reviewing options rather than submitting a cancellation");
        await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="request-dates"] button');card.focus();card.click()})()`);await wait(80);
        await client.evaluate(`document.querySelector('[data-testid="renter-request-close"]').click()`);await wait(40);
        assert.equal(await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.getAttribute('data-message-id')`),'request-dates','Closing a request form returns keyboard focus to its opening action');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]').hidden`),true,'The dialog is closed before the next request');
        await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="request-dates"] button');card.focus();card.click()})()`);await wait(80);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Reschedule reason"]').closest('form').querySelector('button:not([type="button"])').textContent`),'Send date change request','The action states exactly what will be sent');
        await client.evaluate(`(()=>{const reason=document.querySelector('[aria-label="Reschedule reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot moved to Monday.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Reschedule reason"]').value`),'The shoot moved to Monday.','The reason is retained even when entered before the date');
        await client.evaluate(`(()=>{const date=document.querySelector('[aria-label="New rental start date"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(date,'2030-05-05');date.dispatchEvent(new Event('input',{bubbles:true}));date.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(60);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Reschedule reason"]').value`),'The shoot moved to Monday.','Choosing a date does not erase the reason');
        await client.evaluate(`(()=>{const reason=document.querySelector('[aria-label="Reschedule reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/Add a short reason to check availability/i,'A missing reason is explained instead of displaying a misleading check result');
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Reschedule reason"]').closest('form').querySelector('button:not([type="button"])').disabled`),true,'The request stays disabled until the reason is supplied');
        await client.evaluate(`(()=>{const date=document.querySelector('[aria-label="New rental start date"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(date,'2030-05-05');date.dispatchEvent(new Event('input',{bubbles:true}));date.dispatchEvent(new Event('change',{bubbles:true}));const reason=document.querySelector('[aria-label="Reschedule reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot moved to Monday.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(120);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/available now, but not reserved.*dates change only when the team approves and confirms/i,"Availability is not a reservation and dates remain unchanged until team approval");
        await client.evaluate(`document.querySelector('[aria-label="Reschedule reason"]').closest('form').querySelector('button:not([type="button"])').click()`);await wait(100);
        const dateChangeCall=(await client.evaluate("window.fixtureCalls")).at(-1);assert.equal(dateChangeCall.ref,"rentalRequests.submit");assert.equal(dateChangeCall.args.kind,"dates");assert.equal(dateChangeCall.args.proposedStart,Date.UTC(2030,4,5));assert.match(dateChangeCall.args.detail,/Reason: The shoot moved to Monday\./,'The full reason reaches the team');
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/team approval.*unchanged until the team approves and applies/i,"Rescheduling remains pending until a team decision");
      }
      if(device.width===1280){
        assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-refund"] button')`),true,"A paid active rental exposes a separate refund-review request");
        await client.evaluate(`document.querySelector('[data-message-id="request-refund"] button').click()`);await wait(80);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Refund review reason"]').closest('form').querySelector('button:not([type="button"])').textContent`),'Send refund request','The action does not imply that a refund is automatic');
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').textContent`),/team will review your rental charge.*Any refund will be confirmed separately/i,"The refund form clearly separates a request from a cancellation or payment");
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Refund review reason"]').closest('form').querySelector('button:not([type="button"])').disabled`),true,"A refund review cannot be sent without a reason");
        await client.evaluate(`(()=>{const field=document.querySelector('[aria-label="Refund review reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'The case arrived damaged.');field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Refund review reason"]').closest('form').querySelector('button:not([type="button"])').disabled`),false,"A short reason enables the request without selecting an amount");
        await client.evaluate(`document.querySelector('[aria-label="Refund review reason"]').closest('form').querySelector('button:not([type="button"])').click()`);await wait(100);
        const refundCall=(await client.evaluate("window.fixtureCalls")).at(-1);assert.equal(refundCall.ref,"rentalRequests.submit");assert.equal(refundCall.args.kind,"refund");assert.equal(refundCall.args.detail,"The case arrived damaged.");
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/approval does not send money/i);
      }
      assert.equal(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`),true,`Request stays within ${device.width}px`);
      const screenshot=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync(`/tmp/dbc-renter-handover-${device.width}.png`,Buffer.from(screenshot.data,"base64"));
    }
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed&credit=1`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-credit-offer-request-review"]')`);i++)await wait(50);
    assert.equal(await client.evaluate(`!document.querySelector('[data-testid="renter-request-overlay"]').hidden`),false,"Rental request controls remain compact before the renter asks to review the offer");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer-request-review"]').textContent.trim()`),'Review cancellation and credit','The offer button describes opening the credit and cancellation review form, not submitting it');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer"]').textContent`), /open the cancellation form.*rental stays booked.*no credit is issued until the team processes it/i, 'The offer explains that the button opens a form and does not immediately cancel or issue credit');
    await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-cancellation',{detail:{bookingId:'another-booking',offerId:'wrong-offer',proposedCreditPence:2500}}))`);await wait(50);
    assert.equal(await client.evaluate(`!document.querySelector('[data-testid="renter-request-overlay"]').hidden`),false,"A credit offer for a different rental cannot open the selected rental’s controls");
    await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer-request-review"]').click()`);await wait(100);
    assert.equal(await client.evaluate(`window.fixtureCalls.filter(call=>call.ref==='rentalRequests.submit').length`),0,'Opening the offer does not submit a cancellation request');
    assert.equal(await client.evaluate(`!document.querySelector('[data-testid="renter-request-overlay"]').hidden`),true,"The credit offer opens the existing rental request controls");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-cancellation-summary"]')`),true,"The handoff displays the booking’s accepted cancellation terms");
    assert.equal(await client.evaluate(`document.querySelector('[role="dialog"]').contains(document.activeElement)`),true,'The offer moves keyboard focus inside the cancellation dialog');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-request-close"]').getAttribute('aria-label')`), 'Close rental request', 'Closing the dialog is separate from cancelling the rental');
    await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer-request-review"]').focus();document.querySelector('[data-testid="rental-credit-offer-request-review"]').click()`);await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[role="dialog"]').contains(document.activeElement)`),true,'The handoff focuses the dialog when it is already open');
    fs.writeFileSync('/tmp/dbc-credit-review-focus-fixture.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-summary"]').innerText`),/Proposed account credit[\s\S]*£25\.00/i,"The review summary shows the proposed account credit");
    await client.evaluate(`[...document.querySelectorAll('[data-testid="renter-rental-tools"] form button')].find(button=>button.textContent.trim()==='Request cancellation with credit').click()`);await wait(100);
    const creditReviewCall=(await client.evaluate("window.fixtureCalls")).at(-1);
    assert.equal(creditReviewCall.ref,"rentalRequests.submit","The offer uses the standard owner-bound cancellation request API");
    assert.equal(creditReviewCall.args.kind,"cancel");assert.equal(creditReviewCall.args.cancellationChoice,undefined);assert.equal(creditReviewCall.args.creditOfferId,"fixture-credit","The exact offer identity reaches the authoritative request API");
    assert.match(creditReviewCall.args.detail,/£25\.00 account-credit option/i);
    assert.doesNotMatch((await client.evaluate("window.fixtureCalls")).map(call=>call.ref).join(" "),/checkout\.acceptFullCredit/,"The renter-facing offer never calls the direct settlement action");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/team approval.*unchanged until the team approves/i,"The request remains pending and does not change the booking");
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?status=pending_payment`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-cancel"] button')`);i++)await wait(50);
    await client.evaluate(`document.querySelector('[data-message-id="request-cancel"] button').click()`);await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form input[type="checkbox"]').click();document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])').click()`);await wait(100);
    assert.equal((await client.evaluate('window.fixtureCalls')).at(-1).ref,'checkout.cancelUnpaidByCustomer');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]').textContent`),/Unpaid checkout cancelled\./);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]').textContent`),/settlement details.*conversation/i,'An unpaid checkout does not promise a settlement message');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?status=pending_payment`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-cancel"] button')`);i++)await wait(50);
    await client.evaluate(`window.missingCancelReceipt=true;document.querySelector('[data-message-id="request-cancel"] button').click()`);await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form input[type="checkbox"]').click();document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])').click()`);await wait(100);
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Checkout cancellation status"] [role="status"]')?.textContent??''`),/couldn’t confirm whether checkout was cancelled/i);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="unpaid-cancellation-receipt-check"]')`),true,'An uncertain cancellation is followed by a read-only receipt check');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[aria-label="Checkout cancellation status"]').innerText`),/Unpaid checkout cancelled\./,'A missing receipt cannot show a successful cancellation');
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?status=confirmed&credit=1&credit-expiring=1`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-credit-offer-request-review"]')`);i++)await wait(20);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-credit-offer-request-review"]')`),true,'A current credit offer is actionable');await wait(650);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-credit-offer-request-review"]')`),false,'The offer stops accepting review requests when its deadline passes');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer-unavailable"]')?.textContent||''`),/no longer available/i);
    fs.writeFileSync('/tmp/dbc-renter-credit-expired-fixture.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?status=confirmed&credit=1&credit-processing=1`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-credit-offer-processing"]')`);i++)await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-credit-offer-request-review"]')`),false,'An in-progress settlement cannot generate a duplicate request');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer-processing"]')?.textContent||''`),/being processed/i);
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?status=confirmed&credit=1&credit-disabled=1`});await wait(100);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-credit-offer-request-review"]')`),false,'Disabled booking actions cannot be offered as clickable');
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed&kit-change=offline`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-handover"] button')`);i++)await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-items"] button')`),true,"A confirmed renter can still submit a manual kit-change request while shared-stock authority is closed");
    await client.evaluate(`document.querySelector('[data-message-id="request-items"] button').click()`);await wait(60);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-items"] [role="note"]')?.textContent||document.querySelector('[data-testid="renter-item-change-items"]')?.textContent||''`),/temporarily unavailable/i,"The form explains that a live stock quote is unavailable but the request can still reach the team");
    await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="renter-item-change-request"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Please swap the camera for a lighter body.');field.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-testid="renter-item-change-0"] input').click();})()`);await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="renter-item-change-items"]').closest('form').querySelector('button:not([type="button"])').click()`);await wait(100);
    const offlineItemCall=(await client.evaluate("window.fixtureCalls")).at(-1);assert.equal(offlineItemCall.ref,"rentalRequests.submit");assert.equal(offlineItemCall.args.kind,"items");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/team review.*shared stock coordination is offline/i,"The renter is told the request is pending and no rental change occurs while authority is closed");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-dates"] button')&&!!document.querySelector('[data-message-id="request-handover"] button')&&!!document.querySelector('[data-message-id="request-cancel"] button')`),true,"Stock-gated kit changes do not hide date, handover or cancellation requests");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-extension"] button')`),true,"The independent extension quote flow stays available");

    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=pending_verification`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-cancel"] button')`);i++)await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-items"] button,[data-message-id="request-handover"] button,[data-message-id="request-dates"] button')`),false,"Pending Didit exposes cancellation only, not rental-change actions");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-extension-panel"]')`),false,"The separate extension panel also stays hidden until verification completes");
    await client.evaluate(`document.querySelector('[data-message-id="request-cancel"] button').click()`);await wait(80);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').textContent`),/Original payment method.*used account credit is restored/i,"The accepted refund option explains the original payment method and credit restoration");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').textContent`),/100% account credit/i,"The accepted credit option shows the full account-credit amount");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-summary"]').textContent`),/7\+ days before first item/i,"The current v26 full-refund boundary is visible in the renter cancellation UI");
    const cancellationLayout = await client.evaluate(`(()=>{const summary=document.querySelector('[data-testid="renter-cancellation-summary"]'),choices=[...summary.querySelectorAll('fieldset label')],terms=summary.querySelector('a'),box=summary.getBoundingClientRect();return{fits:summary.scrollWidth<=summary.clientWidth+1,choices:choices.map(choice=>{const rect=choice.getBoundingClientRect();return{height:rect.height,left:rect.left,right:rect.right}}),bounds:{left:box.left,right:box.right},terms:terms.getAttribute('href'),disabled:document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])').disabled}})()`);
    assert(cancellationLayout.fits&&cancellationLayout.choices.length===2&&cancellationLayout.choices.every(choice=>choice.height>=44&&choice.left>=cancellationLayout.bounds.left-1&&choice.right<=cancellationLayout.bounds.right+1),`Cancellation choices remain contained and touch-sized: ${JSON.stringify(cancellationLayout)}`);
    assert.match(cancellationLayout.terms,/version=2026-11-v26/,'The accepted policy link keeps the booking’s terms version');
    assert.equal(cancellationLayout.disabled,true,'The redesign does not bypass the settlement choice');
    const pendingCancellationShot=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync("/tmp/dbc-renter-pending-cancellation.png",Buffer.from(pendingCancellationShot.data,"base64"));
    await client.evaluate(`(()=>{const reason=document.querySelector('[aria-label="Cancellation request details"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Please cancel my rental under the accepted terms.');reason.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-testid="renter-rental-tools"] input[type="radio"]').click();})()`);await wait(60);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])').disabled`),false,"The renter can send the cancellation choice and reason for team review");
    await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])').click()`);await wait(100);
    const pendingCancellationCall=(await client.evaluate("window.fixtureCalls")).at(-1);assert.equal(pendingCancellationCall.ref,"rentalRequests.submit");assert.equal(pendingCancellationCall.args.kind,"cancel");assert.equal(pendingCancellationCall.args.cancellationChoice,"refund");assert.match(pendingCancellationCall.args.detail,/Please cancel my rental/);
    for (const [cancel, expected, timing] of [["store_credit", /100% account credit only/i, /More than 48 hours before pickup.*Fewer than 7 calendar days before first item/i], ["no_refund", /No refund or account credit/i, /48 hours or less before pickup/i]]) {
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=pending_verification&cancel=${cancel}&version=2026-11-v26`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-cancel"] button')`);i++)await wait(50);
      await client.evaluate(`document.querySelector('[data-message-id="request-cancel"] button').click()`);await wait(80);
      const summary=await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-summary"] [aria-current="step"]')?.textContent||''`);
      assert.match(summary,expected,`${cancel} displays the current accepted policy window`);
      assert.match(summary,timing,`${cancel} shows its correct timing boundary`);
      assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="renter-rental-tools"] input[type="radio"]').length`),0,`${cancel} does not offer unavailable settlement choices`);
      await client.evaluate(`(()=>{const reason=document.querySelector('[aria-label="Cancellation request details"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Please cancel under the accepted terms.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(50);
      await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])').click()`);await wait(100);
      const call=(await client.evaluate("window.fixtureCalls")).at(-1);
      assert.equal(call.ref,"rentalRequests.submit");assert.equal(call.args.kind,"cancel");assert.equal(call.args.cancellationChoice,undefined,`${cancel} submits no ineligible refund/credit choice`);
      assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/team approval/i,`${cancel} remains a request for team approval`);
    }
    for (const width of [390, 1440]) for (const [kind, outcome, timing, radios] of [
      ['full_refund', /Full refund or 100% account credit/i, /7\+ days before first item/i, 2],
      ['store_credit', /100% account credit only/i, /More than 48 hours before pickup/i, 0],
      ['no_refund', /No refund or account credit/i, /48 hours or less before pickup/i, 0],
    ]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<768});
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?status=confirmed&cancel=${kind}&version=2026-11-v34`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-cancel"] button')`);i++)await wait(50);
      await client.evaluate(`document.querySelector('[data-message-id="request-cancel"] button').click()`);await wait(80);
      const layout=await client.evaluate(`(()=>{const summary=document.querySelector('[data-testid="renter-cancellation-summary"]'),box=summary.getBoundingClientRect();return{text:summary.querySelector('[aria-current="step"]')?.innerText,link:summary.querySelector('a').getAttribute('href'),radios:summary.querySelectorAll('input[type="radio"]').length,overflow:document.documentElement.scrollWidth>innerWidth||summary.scrollWidth>summary.clientWidth+1,visible:box.width>0&&box.height>0}})()`);
      assert.match(layout.text,outcome,`${width}px ${kind} explains the accepted outcome`);
      assert.match(layout.text,timing,`${width}px ${kind} explains its v34 timing`);
      assert.equal(layout.radios,radios,`${width}px ${kind} only offers applicable choices`);
      assert.match(layout.link,/version=2026-11-v34/);
      assert(layout.visible&&!layout.overflow,`${width}px ${kind} is visible without horizontal clipping`);
      fs.writeFileSync(`/tmp/dbc-renter-cancellation-v34-${width}-${kind}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
    }
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed&cancel=full_refund&version=2026-11-v32`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-cancel"] button')`);i++)await wait(50);
    await client.evaluate(`document.querySelector('[data-message-id="request-cancel"] button').click()`);await wait(80);
    await client.evaluate(`document.querySelectorAll('[data-testid="renter-rental-tools"] input[type="radio"]')[1].click()`);await wait(40);
    await client.evaluate(`(()=>{const previous=window.fixtureQuery;window.fixtureCancellationKind='store_credit';window.fixtureQuery=(ref,args)=>{const value=previous(ref,args);return ref==='rentalRequests.context'?{...value,cancellationKind:window.fixtureCancellationKind}:value};const field=document.querySelector('[aria-label="Cancellation request details"]');const setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(field,'Please cancel under the accepted terms.');field.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(80);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-policy-line"]')?.textContent||''`),/100% account credit only/i,"The live cancellation terms update while the request form remains open");
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="renter-rental-tools"] input[type="radio"]').length`),0,"A newly ineligible refund/credit choice is removed");
    await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])').click()`);await wait(100);
    const refreshedCancellationCall=(await client.evaluate("window.fixtureCalls")).at(-1);assert.equal(refreshedCancellationCall.ref,"rentalRequests.submit");assert.equal(refreshedCancellationCall.args.kind,"cancel");assert.equal(refreshedCancellationCall.args.cancellationChoice,undefined,"A stale choice is not submitted after the live policy window changes");
    for (const [token, bookingId] of [["fixture-renter", "another-booking"], ["another-renter", "booking-handover"]]) {
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-items"] button')`);i++)await wait(50);
      await client.evaluate(`document.querySelector('[data-message-id="request-items"] button').click()`);await wait(60);
      await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="renter-item-change-request"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Please swap this camera.');field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-item-change-items"]')`),true);
      await client.evaluate(`window.fixtureRender(${JSON.stringify(token)},${JSON.stringify(bookingId)})`);await wait(80);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-item-change-items"]')`),false,'Switching identity or booking clears the old form even when item snapshots are identical');
      assert.equal(await client.evaluate(`window.fixtureCalls.length`),0,'A stale request is not submitted during the switch');
    }
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-items"] button')`);i++)await wait(50);
    await client.evaluate(`(()=>{const original=window.fixtureQuery;window.fixtureQuery=(ref,args)=>{const result=original(ref,args);return ref==='rentalRequests.context'?{...result,items:result.items.map((item,index)=>index===0?{...item,title:'Sony FX3 camera | tags: cinema video camera'}:item)}:result};window.fixtureRender('tagged-title-renter')})()`);await wait(80);
    await client.evaluate(`document.querySelector('[data-message-id="request-items"] button').click()`);await wait(60);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-0"]').textContent`),/Sony FX3 camera/);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-0"]').textContent`),/tags:/i,'Search tags are not shown in renter item controls');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-0"] img').alt`),/tags:/i,'Image descriptions use the clean listing title');
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-refund"] button')`);i++)await wait(50);
    await client.evaluate(`(()=>{const original=window.fixtureQuery;window.fixtureQuery=(ref,args)=>{const result=original(ref,args);return ref==='rentalRequests.context'?{...result,actionReady:false,canRequestKitChange:false}:result};window.fixtureRender('expired-verification-renter')})()`);await wait(100);

    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-refund"] button')`),true,'A paid rental keeps refund review available when verification is no longer current');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-dates"] button')`),false,'Expired verification still blocks ordinary rental changes');
    await client.evaluate(`document.querySelector('[data-message-id="request-refund"] button').click()`);await wait(50);
    await client.evaluate(`(()=>{const field=document.querySelector('[aria-label="Refund review reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Please review this charge.');field.dispatchEvent(new Event('input',{bubbles:true}));field.closest('form').querySelector('button:not([type="button"])').click()})()`);await wait(100);
    const expiredVerificationRefund=(await client.evaluate('window.fixtureCalls')).at(-1);
    assert.equal(expiredVerificationRefund.ref,'rentalRequests.submit');assert.equal(expiredVerificationRefund.args.kind,'refund');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?status=confirmed`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-extension"] button')`);i++)await wait(50);
    await client.evaluate(`(()=>{const original=window.fixtureQuery;window.fixtureQuery=(ref,args)=>{const result=original(ref,args);return ref==='rentalExtensions.state'?{...result,requests:[{id:'extension-existing',status:'pending',items:[]}]}:result};window.fixtureRender('pending-extension-renter')})()`);await wait(100);
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});

    assert.match(await client.evaluate(`document.querySelector('[data-message-id="request-extension"] button').textContent.trim()`), /View extension request/, 'The same card now opens the existing extension request');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-request-expander"]').open`),false);
    await client.evaluate(`document.querySelector('[data-message-id="request-extension"] button').click()`);await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-request-expander"]').open`),true,'The shortcut opens the existing request details');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-request-status"]').textContent`),/original return/i);
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`),true,'The existing extension details do not overflow on mobile');
    fs.writeFileSync('/tmp/dbc-existing-extension-request-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`),false,'An existing request does not open another request form');
    assert.equal(await client.evaluate('window.fixtureCalls.length'),0,'Viewing the existing request does not submit or change it');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?status=active`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-handover"] button')`);i++)await wait(50);
    await client.evaluate(`(()=>{const original=window.fixtureQuery;window.fixtureQuery=(ref,args)=>{const result=original(ref,args);return ref==='rentalRequests.context'?{...result,actionReady:false,canRequestActiveReturnTime:true,canRequestRefund:false}:result};window.fixtureRender('source-review-renter')})()`);await wait(80);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-handover"] button')`),true,'A paid active rental retains its return-time request during source review');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-extension"] button')`),false,'The return exception does not enable extension controls');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-dates"] button')`),false);
    await client.evaluate(`document.querySelector('[data-message-id="request-handover"] button').click()`);await wait(50);
    assert.deepEqual(await client.evaluate(`Array.from(document.querySelector('[data-testid="renter-handover-kind"]').options).map(option=>option.value)`),['return'],'Source review never exposes pickup changes');
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
    fs.writeFileSync('/tmp/dbc-source-review-return-request.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?admin=item-pending`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="approve-request-items-rental_change_requests-item-1"]')`);i++)await wait(50);
    await client.evaluate(`(()=>{const original=window.fixturePages;window.fixturePages=(ref,args)=>{const result=original(ref,args);return ref==='rentalRequests.list'?{...result,results:result.results.map(item=>({...item,itemChangeItems:item.itemChangeItems?.map(line=>({...line,title:line.title+' | tags: cinema camera'}))}))}:result};window.fixtureRender()})()`);await wait(80);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="requested-item-lines-rental_change_requests-item-1"]').textContent`),/tags:/i,'Request history shows clean item names without changing the request');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="approve-request-items-rental_change_requests-item-1"]').disabled`),false,"Admin can record a kit-change review even while shared stock is offline");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="item-quote-unavailable-rental_change_requests-item-1"]').textContent`),/approve the request for a later quote.*nothing changes/i,"The admin sees that approval is only for a later quote and does not change the rental");
    await client.evaluate(`document.querySelector('[data-testid="approve-request-items-rental_change_requests-item-1"]').click()`);await wait(50);
    await client.evaluate(`(()=>{const field=document.querySelector('[aria-label="Reply to request"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Approved to prepare a quote once stock is back.');field.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('form button:not([type="button"])').click()})()`);await wait(80);
    let itemAdminCall=(await client.evaluate("window.fixtureCalls")).at(-1);assert.equal(itemAdminCall.ref,"rentalRequests.review");assert.equal(itemAdminCall.args.decision,"approved");
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?admin=item-approved`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="item-quote-unavailable-rental_change_requests-item-1"]')`);i++)await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="prepare-item-quote-rental_change_requests-item-1"]')`),false,"The dead Prepare live quote action stays hidden while the stock bridge is offline");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="item-quote-unavailable-rental_change_requests-item-1"]').textContent`),/check the conversation for any existing quote or completed change/i,"An approved offline request directs staff to check for an existing outcome");
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?admin=pending`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="approve-request-handover-rental_change_requests-browser-1"]')`);i++)await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="approve-request-handover-rental_change_requests-browser-1"]').click()`);await wait(60);
    assert.equal(await client.evaluate('window.fixtureCalls.length'),0,'Opening approval details does not apply the time change');
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Reply to request"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Approved for 19:00 return time.');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('form button:not([type="button"])').click()})()`);await wait(100);
    let adminCalls=await client.evaluate("window.fixtureCalls");assert.equal(adminCalls.length,1,"One approval action owns the guarded review-and-apply flow");assert.equal(adminCalls[0].ref,"rentalRequests.approveAndApply");assert.equal(adminCalls[0].args.id,"rental_change_requests-browser-1");assert.equal(adminCalls[0].args.note,"Approved for 19:00 return time.");const approvalNotice=await client.evaluate("document.querySelector('[role=\"status\"]')?.textContent||''");assert.match(approvalNotice,/Approved and applied here/i);assert.match(approvalNotice,/Rental Manager sync is shown below/i);assert.doesNotMatch(approvalNotice,/Rental Manager are updated/i);
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?admin=pending`});
    for(let i=0;i<100&&!await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent==='Decline request')`);i++)await wait(50);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Decline request').click()`);await wait(60);
    assert.equal(await client.evaluate('window.fixtureCalls.length'),0,'Opening decline details does not decline the request');
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Reply to request"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'The 19:00 slot is not available.');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('form button:not([type="button"])').click()})()`);await wait(100);
    let adminCall=(await client.evaluate("window.fixtureCalls")).at(-1);assert.equal(adminCall.ref,"rentalRequests.review");assert.equal(adminCall.args.decision,"declined");
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?admin=approved`});
    for(let i=0;i<100&&!await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent==='Review requested return time')`);i++)await wait(50);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review requested return time').click()`);await wait(100);
    await client.evaluate(`document.querySelector('form button:not([type="button"])').click()`);await wait(100);
    adminCall=(await client.evaluate("window.fixtureCalls")).at(-1);assert.equal(adminCall.ref,"rentalOperations.changeHandoverTimes");assert.equal(adminCall.args.requestId,"browser-handover-request-01");assert.equal(adminCall.args.changeRequestId,"rental_change_requests-browser-1");assert.deepEqual(adminCall.args.lineIndexes,[1]);assert.equal(adminCall.args.kind,"return");assert.equal(adminCall.args.time,"19:00");assert.equal(adminCall.args.expectedSnapshot,"fixture-snapshot");
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-handover"] button')`);i++)await wait(50);
    await client.evaluate(`document.querySelector('[data-message-id="request-handover"] button').click()`);await wait(50);
    await client.evaluate(`(()=>{const time=document.querySelector('[data-testid="renter-handover-time"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(time,'19:00');time.dispatchEvent(new Event('change',{bubbles:true}));const reason=document.querySelector('[data-testid="renter-handover-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot is running late.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(80);
    await client.evaluate(`window.failRequest=true;document.querySelector('[data-testid="renter-handover-reason"]').closest('form').requestSubmit()`);await wait(80);
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]').textContent`),/couldn’t confirm whether your request was sent/i);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-handover-time"]')`),false,'An uncertain time request no longer exposes editable inputs');
    const retryButton=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry same request')`;
    await client.evaluate(`window.missingRequestReceipt=true;(${retryButton}).click()`);await wait(80);
    assert.equal(await client.evaluate(`!!(${retryButton})`),true,'An incomplete reply leaves the original request available to retry');
    await client.evaluate(`window.missingRequestReceipt=false;(${retryButton}).click()`);await wait(80);
    const retryCalls=await client.evaluate(`window.fixtureCalls.filter(call=>call.ref==='rentalRequests.submit')`);
    assert.equal(retryCalls.length,3);assert.deepEqual(retryCalls[1].args,retryCalls[0].args);assert.deepEqual(retryCalls[2].args,retryCalls[0].args,'Each retry sends the original request exactly');
      console.log("PASS renter/admin requests: date and handover changes remain approval requests; v26/v32 cancellation choices refresh safely across live timing changes; compact phone controls, image-backed kit selection, live availability, manual approve/decline, and exact approved application.");
  } finally {
    if(client){client.close();try{await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`)}catch{}}
    if(chrome&&chrome.exitCode===null){const done=new Promise(resolve=>chrome.once("exit",resolve));chrome.kill();await done;}
    await new Promise(resolve=>server.close(resolve));await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
