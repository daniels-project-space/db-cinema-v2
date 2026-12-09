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
  const moduleStyles = [];
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" },
    bundle: true, write: false, outdir: "fixture", platform: "browser", format: "iife", jsx: "automatic", loader: { ".css": "local-css" },
    define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_CONVEX_URL": '"https://fixture.invalid"', "process.env": "{}" },
    plugins: [{ name: "renter-handover-fixture", setup(build) {
      build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|@\/components\/SmartImage|@\/lib\/pricing|@\/lib\/rentalPresentation)$/ }, args => ({ path: args.path, namespace: "fixture" }));
      build.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path, { paths: [root] }) }));
      build.onLoad({ filter: /\.module\.css$/ }, args => {
        const css = fs.readFileSync(args.path, "utf8"); moduleStyles.push(css);
        const names = [...new Set([...css.matchAll(/\.([A-Za-z_][A-Za-z0-9_-]*)/g)].map(match => match[1]))];
        return { loader: "js", contents: `export default ${JSON.stringify(Object.fromEntries(names.map(name => [name, name])))};` };
      });
      build.onLoad({ filter: /.*/, namespace: "fixture" }, args => {
        if (args.path === "convex/react") return { loader: "jsx", contents: `export const useQuery=(ref,args)=>args==='skip'?undefined:window.fixtureQuery(String(ref),args);export const useQueries=()=>({});export const useConvex=()=>({query:async()=>null});export const usePaginatedQuery=(ref,args)=>window.fixturePages(String(ref),args);export const useMutation=ref=>async args=>{if(String(ref).startsWith('rentalChat.'))return {ok:true};window.fixtureCalls.push({ref:String(ref),args});if(window.failRequest){window.failRequest=false;throw Error('Failed to fetch')}return {ok:true}};import {useCallback} from 'react';export const useAction=ref=>useCallback(async args=>{if(String(ref).startsWith('chatAttachments.'))return false;window.fixtureCalls.push({ref:String(ref),args});return String(ref)==='rentalRequests.approveAndApply'?{status:'applied',detail:'Updated'}:{ok:true}},[ref]);` };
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
  const photo = "/fixture-camera.webp";
  const server = http.createServer((req, res) => {
    if (req.url === "/fixture.js") { res.setHeader("content-type", "application/javascript"); return res.end(script); }
    if (req.url === "/fixture.css") { res.setHeader("content-type", "text/css"); return res.end(`${globalCss}\n${moduleStyles.join("\n")}`); }
    if (req.url === "/fixture-camera.webp") { res.setHeader("content-type", "image/webp"); return res.end(fs.readFileSync(path.join(root, "public/images/home/ready-to-shoot-kit-20261028.webp"))); }
    res.setHeader("content-type", "text/html");
    res.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><style>html,body,#root{margin:0;min-height:100%;background:#101111;color:#f2ede4;font-family:Arial,sans-serif}*{box-sizing:border-box}#root{max-width:720px;margin:0 auto;padding:12px}</style></head><body><div id="root"></div><script>
      window.fixtureCalls=[];const photo=${JSON.stringify(photo)},start=Date.UTC(2030,4,1,15),end=start+86400000;
      const items=[{index:0,listingId:'camera',title:'Sony FX3 camera',qty:1,start,end,pickupTime:'10:00',returnTime:'18:00',heroImage:photo,imageSources:[photo]},{index:1,listingId:'lens',title:'Sony 24–70mm lens',qty:2,start,end,pickupTime:'10:00',returnTime:'18:00',heroImage:photo,imageSources:[photo]}];
      items.forEach(item=>item.selectionKey=JSON.stringify([item.listingId,item.title,item.qty,item.start,item.end,null,null,item.pickupTime,item.returnTime]));
      window.fixtureNow=Date.now();window.fixtureQuery=(ref,args)=>{const params=new URLSearchParams(location.search),status=params.get('status')||'confirmed',cancellationKind=params.get('cancel')||'full_refund',cancellationTermsVersion=params.get('version')||'2026-11-v26';if(ref==='rentalChat.messages'){
        const context=window.fixtureQuery('rentalRequests.context',args);
        const kinds=context.status==='confirmed'
          ? [...(context.actionReady?['handover','items','dates','extension']:[]),'cancel','refund']
          : context.status==='active' ? ['handover',...(context.actionReady?['refund','extension']:[])] : ['cancel'];
        const page=kinds.map((kind,index)=>({_id:'request-'+kind,sender:'bot',text:'Choose how to continue.',at:start+index,meta:{renterAction:{kind,...(kind==='handover'&&context.status==='active'?{handoverKind:'return'}:{})}}}));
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
        assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-items"] button')`),false,"Active rentals do not expose an unapprovable kit-change request");
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-kit-change-chat-route"]')?.textContent||''`),/in-rental replacement.*reviewed as a rental case/i,"Active replacement requests route safely to team chat");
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
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Cancellation request details"]').value`),/£25\.00 account-credit option/i,"The suggested credit amount is carried as a review note, not a decision");
    await client.evaluate(`document.querySelectorAll('[data-testid="renter-rental-tools"] input[type="radio"]')[1].click()`);await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])').click()`);await wait(100);
    const creditReviewCall=(await client.evaluate("window.fixtureCalls")).at(-1);
    assert.equal(creditReviewCall.ref,"rentalRequests.submit","The offer uses the standard owner-bound cancellation request API");
    assert.equal(creditReviewCall.args.kind,"cancel");assert.equal(creditReviewCall.args.cancellationChoice,"credit");assert.equal(creditReviewCall.args.creditOfferId,"fixture-credit","The exact offer identity reaches the authoritative request API");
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
    for (const [cancel, expected, timing] of [["store_credit", /100% account credit only/i, /More than 48 hours before pickup.*Fewer than 7 days before first item/i], ["no_refund", /No refund or account credit/i, /48 hours or less before pickup/i]]) {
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
      fs.writeFileSync(`/tmp/dbc-renter-cancellation-v34-${width}-${kind}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true})).data,'base64'));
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
    assert.match(await client.evaluate(`document.querySelector('[role="alert"]').textContent`),/couldn’t confirm the result.*check this conversation/i,'A lost response does not claim the request failed');
    await client.evaluate(`document.querySelector('[data-testid="renter-handover-reason"]').closest('form').requestSubmit()`);await wait(80);
    const retryCalls=await client.evaluate(`window.fixtureCalls.filter(call=>call.ref==='rentalRequests.submit')`);
    assert.equal(retryCalls.length,2);assert.equal(retryCalls[0].args.requestId,retryCalls[1].args.requestId,'A retry of the same request keeps its idempotency key');
      console.log("PASS renter/admin requests: date and handover changes remain approval requests; v26/v32 cancellation choices refresh safely across live timing changes; compact phone controls, image-backed kit selection, live availability, manual approve/decline, and exact approved application.");
  } finally {
    if(client){client.close();try{await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`)}catch{}}
    if(chrome&&chrome.exitCode===null){const done=new Promise(resolve=>chrome.once("exit",resolve));chrome.kill();await done;}
    await new Promise(resolve=>server.close(resolve));await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
