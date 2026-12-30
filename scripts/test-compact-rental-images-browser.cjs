const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict"), fs = require("node:fs"), http = require("node:http"), os = require("node:os"), path = require("node:path");
const esbuild = require("esbuild"), postcss = require("postcss");
const source = fs.readFileSync("scripts/test-membership-browser.cjs", "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const cameraListingPhoto="/listing-photos/sony-fx3-16-35mm-kit.jpg";
const lensListingPhoto="/listing-photos/sony-24-70mm-lens.jpg";
const catalogItems=[{listingId:"listing-camera",title:"Sony FX3 camera",qty:1,heroImage:cameraListingPhoto,imageSources:[cameraListingPhoto]},{listingId:"listing-lens",title:"Sony 24–70mm lens",qty:2,heroImage:lensListingPhoto,imageSources:[lensListingPhoto]},{listingId:"listing-camera",title:"Duplicate camera row",qty:1,heroImage:cameraListingPhoto,imageSources:[cameraListingPhoto]}];

(async () => {
  const bundle = await esbuild.build({ stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';import {CompactRentalImages} from './src/components/admin/CompactRentalImages';import {RentalKit} from './src/components/rentals/RentalKit';const items=Array.from({length:10},(_,index)=>({listingId:'item-'+index,title:'Equipment '+index,heroImage:'/equipment-'+(index===9?0:index)+'.jpg',qty:index===1?2:1}));const fallbackItems=[{listingId:'missing',title:'Fixture camera without photo',qty:2,heroImage:'/missing-listing-photo'},... ${JSON.stringify(catalogItems)}];const pending=location.search.includes('schedule-pending');const kit=${JSON.stringify(catalogItems)}.map(x=>pending?{...x,start:Date.UTC(2030,0,1),end:Date.UTC(2030,0,2),pickupTime:'09:00',returnTime:'16:00'}:x);createRoot(document.getElementById('root')).render(<div style={{width:'min(100%,320px)',margin:'auto',padding:'12px'}}><button type="button">Fixture renter</button><CompactRentalImages items={location.search.includes('photo-fallback')?fallbackItems:items}/><section style={{marginTop:24}}><h2>Rental workspace kit</h2><RentalKit items={kit} allPhotos schedulePending={pending}/></section></div>);`, resolveDir: process.cwd(), loader: "jsx" }, bundle: true, write: false });
  const items = Array.from({ length: 10 }, (_, index) => ({ listingId:`item-${index}`,title:index===0?"A deliberately long camera title to test the actual admin inbox layout":"Equipment "+index,heroImage:`/equipment-${index===9?0:index}.jpg`,qty:index===1?2:1 }));
  const rentalItems=[{listingId:"listing-camera",title:"Sony FX3 camera",qty:1,heroImage:cameraListingPhoto,imageSources:[cameraListingPhoto]},{listingId:"listing-lens",title:"Sony 24–70mm lens",qty:2,heroImage:lensListingPhoto,imageSources:[lensListingPhoto]}];
  const rental = { _id:"fixture-rental",name:"Fixture renter",guestEmail:"fixture@example.invalid",lastMessage:"Could you help with the matte box?",status:"confirmed",items:rentalItems,unreadOwner:2,updatedAt:1,start:Date.UTC(2030,0,1),end:Date.UTC(2030,0,2),total:100 };
  const olderRental = {...rental, _id:"fixture-older-rental", name:"Older renter", guestEmail:"older@example.invalid", lastMessage:"Most recent unrelated message"};
  const inboxBundle = await esbuild.build({ stdin: { contents:`import React from 'react';import {createRoot} from 'react-dom/client';import {RentalInbox} from './src/components/admin/RentalInbox';createRoot(document.getElementById('root')).render(<RentalInbox token="synthetic-token" focusBookingId="fixture-rental"/>);`,resolveDir:process.cwd(),loader:"jsx" },bundle:true,write:false,loader:{".css":"local-css"},outfile:"/tmp/dbc-inbox-fixture.js",plugins:[{name:"history-inbox",setup(build){
    build.onResolve({filter:/^convex\/react$/},()=>({path:"convex/react",namespace:"history-fixture"}));
    build.onLoad({filter:/.*/,namespace:"history-fixture"},()=>({loader:"jsx",resolveDir:process.cwd(),contents:`import {useMemo,useState,useEffect} from 'react';
const fixtureClient={query:async ref=>{throw Error('Unexpected imperative Convex query: '+ref)}};
export const useConvex=()=>fixtureClient;
export const useQueries=requests=>{const [key,request]=Object.entries(requests)[0]??[];const value=useQuery(request?.query,request?.args??'skip');return key?{[key]:value}:{}};export const useQuery=(ref,args)=>{
  const cursor=args?.paginationOpts?.cursor;
  const queryKey=JSON.stringify([ref,args]);
  const [completed,setCompleted]=useState(null);
  useEffect(()=>{if(ref!=='rentalChat.messages'||!cursor)return;window.__historyFetches=(window.__historyFetches||[]).concat([queryKey]);const timer=setTimeout(()=>setCompleted(queryKey),150);return()=>clearTimeout(timer)},[ref,queryKey,cursor]);
  return useMemo(()=>ref==='rentalChat.unreadTotals'?2:ref==='rentalChat.unreadBreakdown'?{rentals:2,general:0}:ref==='adminNotifications.latest'?[{_id:'system-alert',kind:'verification_failure',title:'Didit webhook rejected',body:'Synthetic warning',rentalStage:'general'}]:ref==='emailInbox.adminInboxStatus'?{authorized:false,unread:0,replyConfigured:false,replySetupStatus:'missing_reply_route',outboundSenderAddress:null,outboundTransport:null,replyToAddress:'info@dbcinemarentals.com',inboundForwardingAddress:null}:ref==='rentalChat.getConversation'?(args?.bookingId==='fixture-older-rental'?${JSON.stringify(olderRental)}:${JSON.stringify(rental)}):ref==='rentalChat.messages'&&args!=='skip'?(cursor?(completed!==queryKey?undefined:Number(cursor)===6?{page:[{_id:'old-message',sender:'renter',at:1,text:'A historic problem from an earlier message',meta:{}}],isDone:true,continueCursor:null}:{page:[{_id:'old-page-'+cursor,sender:'renter',at:Number(cursor)+1,text:'Earlier message '+cursor,meta:{}}],isDone:false,continueCursor:String(Number(cursor)+1)}):{page:[{_id:'message-fixture',sender:'renter',at:${Date.UTC(2030,0,1)},text:'Can you confirm my booked kit?',meta:{}}],isDone:args?.bookingId!=='fixture-older-rental',continueCursor:args?.bookingId==='fixture-older-rental'?'1':null}):null,[ref,queryKey,completed]);
};export const usePaginatedQuery=(ref,args)=>({results:args==='skip'?[]:ref==='adminNotifications.unreadPage'?[{_id:'system-alert',kind:'verification_failure',title:'Didit webhook rejected',body:'Synthetic warning',rentalStage:'general'}]:ref==='rentalChat.searchOwnerMessageHistory'?(args.search.toLowerCase()==='historic problem'?[{id:'old-message',accountId:'old-account',bookingId:'fixture-older-rental',name:'Older renter',snippet:'A historic problem from an earlier message',at:1}]:[]):[${JSON.stringify(rental)}],status:'Exhausted',loadMore:()=>{}});export function usePaginatedQuery_experimental({query,args}) {
  try {
    const page=usePaginatedQuery(query,args);
    const loading=page.status==="LoadingFirstPage"||page.status==="LoadingMore";
    return {data:page.results,status:loading?"pending":"success",canLoadMore:page.status==="CanLoadMore",loadMore:page.loadMore};
  } catch(error) {
    return {data:[],status:"error",canLoadMore:false,loadMore:()=>{},error};
  }
}
export const useMutation=(ref)=>async(args)=>{if(ref==='adminNotifications.acknowledge')window.__acknowledged=args.id};export const useAction=useMutation;`}));
  }},{name:"isolated-inbox",setup(build){
    build.onResolve({filter:/\/RentalOrderTools$/},args=>({path:args.path,namespace:"inbox-rental-tools"}));
    build.onLoad({filter:/.*/,namespace:"inbox-rental-tools"},()=>({loader:"jsx",resolveDir:process.cwd(),contents:`import React from "react";
export function RentalOrderTools({compactControls,showPriceTools}) {
  return compactControls && showPriceTools ? <details data-testid="rental-action-group-payment"><summary>Adjust rental payment</summary><details data-testid="rental-price-adjustment-tools"><summary>Change rental total</summary><label>New rental total<input type="number" /></label></details></details> : null;
}`}));
    build.onResolve({filter:/(_generated\/api|^convex\/react$|\/RentalKit$|\/RentalOrderTools$|\/AccountDocuments$|\/DroneLicence$|\/RestrictedIdentityAlertFailures$|\/PossibleRestrictedIdentityMatch$|\/ChatAttachmentPreview$|\/RentalAdditionApproval$|\/RentalPricePanel$|\/SavedCardCharges$|\/ChatIdentity$|\/RentalCreditOffer$|\/BookingReview$|\/RentalExtensionPanel$|\/RentalVerificationSummary$|\/RentalDeliveryQuoteApproval$|\/AttachmentAdminControls$|\/RentalSwapApproval$|\/HumanHandoffOffer$|\/GafferExtensionOfferCard$|chatImageCopy$)/},args=>({path:args.path,namespace:"fixture"}));
    build.onLoad({filter:/.*/,namespace:"fixture"},args=>({loader:"jsx",contents:args.path.endsWith("_generated/api")?`const refs=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,name)=>String(group)+'.'+String(name)})});export const api=refs;`:args.path==="convex/react"?`export const useQuery=(ref)=>ref==='rentalChat.unreadTotals'?2:ref==='rentalChat.unreadBreakdown'?{rentals:2,general:0}:ref==='adminNotifications.latest'?[{_id:'system-alert',kind:'verification_failure',title:'Didit webhook rejected',body:'Synthetic warning',rentalStage:'general'}]:ref==='emailInbox.adminInboxStatus'?{authorized:false,unread:0,replyConfigured:false,replySetupStatus:'missing_reply_route',outboundSenderAddress:null,outboundTransport:null,replyToAddress:'info@dbcinemarentals.com',inboundForwardingAddress:null}:ref==='rentalChat.getConversation'?${JSON.stringify(rental)}:ref==='rentalChat.messages'?{page:[{_id:'message-fixture',sender:'renter',at:${Date.UTC(2030,0,1)},text:'Can you confirm my booked kit?',meta:{}}],isDone:true,continueCursor:null}:null;export const usePaginatedQuery=(ref,args)=>({results:args==='skip'?[]:[${JSON.stringify(rental)}],status:'Exhausted',loadMore:()=>{}});export function usePaginatedQuery_experimental({query,args}) {
  try {
    const page=usePaginatedQuery(query,args);
    const loading=page.status==="LoadingFirstPage"||page.status==="LoadingMore";
    return {data:page.results,status:loading?"pending":"success",canLoadMore:page.status==="CanLoadMore",loadMore:page.loadMore};
  } catch(error) {
    return {data:[],status:"error",canLoadMore:false,loadMore:()=>{},error};
  }
}
export const useMutation=(ref)=>async(args)=>{if(ref==='adminNotifications.acknowledge')window.__acknowledged=args.id};export const useAction=useMutation;`:`export const RentalKit=()=>null,RentalOrderTools=()=>null,AccountDocuments=()=>null,AdminDroneLicence=()=>null,RestrictedIdentityAlertFailures=()=>null,PossibleRestrictedIdentityMatch=()=>null,ChatAttachmentPreview=()=>null,RentalAdditionApproval=()=>null,RentalAdditionApprovalCard=()=>null,useRentalAdditionRead=()=>({}),RentalPricePanel=()=>null,SavedCardCharges=()=>null,ChatAvatar=()=>null,GafferIcon=()=>null,RentalCreditOffer=()=>null,BookingReview=()=>null,RentalExtensionPanel=()=>null,RentalVerificationSummary=()=>null,RentalDeliveryQuoteApproval=()=>null,AttachmentAdminControls=()=>null,RentalSwapApproval=()=>null,HumanHandoffOffer=()=>null,GafferExtensionOfferCard=()=>null,createCleanChatImage=async()=>null;`}));
  }}],banner:{js:"var process={env:{NODE_ENV:'development',NEXT_PUBLIC_CONVEX_URL:'https://fixture.convex.cloud',NEXT_PUBLIC_CONVEX_SITE_URL:'https://fixture.convex.site'}};"} });
  const css = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync("src/app/globals.css", "utf8"), { from: path.resolve("src/app/globals.css") });
  const server = http.createServer((request, response) => {
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(bundle.outputFiles[0].text); }
    if (request.url === "/inbox.js") { response.setHeader("content-type", "text/javascript"); return response.end(inboxBundle.outputFiles.find(file=>file.path.endsWith(".js")).text); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css.css + (inboxBundle.outputFiles.find(file=>file.path.endsWith(".css"))?.text ?? "")); }
    if (request.url === "/missing-listing-photo") { response.writeHead(404); return response.end(); }
    if (request.url === cameraListingPhoto || request.url === lensListingPhoto) {
      response.setHeader("content-type", "image/jpeg");
      return response.end(fs.readFileSync(path.join(__dirname, "fixtures", request.url)));
    }
    if (request.url.startsWith("/equipment-")) { response.setHeader("content-type", "image/svg+xml"); return response.end('<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><rect width="48" height="48" fill="#847d6c"/></svg>'); }
    response.setHeader("content-type", "text/html"); response.end(`<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body style="background:#111;color:white;--management-site-header-height:61px"><div ${request.url==="/inbox"?'data-management-screen="messages"':""}><div id="root"></div></div><script src="${request.url==="/inbox"?"/inbox.js":"/bundle.js"}"></script>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-compact-kit-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: temporary, binary: "/opt/google/chrome/chrome" })).chrome;
  let client;
  try {
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`; client = await connect(); const browserErrors=[]; client.on(event=>{if(event.method==="Runtime.exceptionThrown")browserErrors.push(event.params.exceptionDetails.exception?.description??event.params.exceptionDetails.text)}); await client.cmd("Runtime.enable"); await client.cmd("Page.enable"); await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    if (process.env.DBC_PENDING_SCHEDULE_ONLY === "1") {
      for (const width of [320,390,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:width<768});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?schedule-pending=${width}`});
        for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('Selected times · booking not confirmed')`);i++)await wait(50);
        await client.evaluate(`document.querySelector('section details').open=true`);
        const state=await client.evaluate(`(()=>{const section=document.querySelector('section'), label=[...section.querySelectorAll('p')].find(p=>p.textContent.includes('Selected times · booking not confirmed')),rect=label.getBoundingClientRect();return {text:section.innerText,fit:rect.left>=0&&rect.right<=innerWidth&&!((document.documentElement.scrollWidth>innerWidth)),labelHeight:rect.height}})()`);
        assert(state.fit&&state.labelHeight>0,`The pending label stays within the ${width}px viewport`);
        assert.match(state.text,/Selected times · booking not confirmed/);
        assert.match(state.text,/Pickup 09:00 · Return 16:00/);
        fs.writeFileSync(`/tmp/dbc-pending-schedule-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS selected pending schedule is clearly unconfirmed, retains clocks and fits mobile/desktop.');
      return;
    }
    if (process.env.DBC_COMPACT_PHOTO_FALLBACK_ONLY === "1") {
      for (const [width,height] of [[320,420],[390,590],[1280,760]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<768});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?photo-fallback=${width}`});
        for(let i=0;i<80&&!await client.evaluate(`location.search.includes('=${width}')&&!!document.querySelector('[aria-label="Booked equipment images"] [role="img"]')`);i++)await wait(30);
        const layout=await client.evaluate(`(()=>{
          const strip=document.querySelector('[aria-label="Booked equipment images"]'),fallback=strip.querySelector('[role="img"]'),label=fallback.innerText,quantity=strip.firstElementChild.lastElementChild;
          return {label,accessible:fallback.getAttribute('aria-label'),labelFits:fallback.scrollHeight<=fallback.clientHeight+1&&fallback.scrollWidth<=fallback.clientWidth+1,qtyClear:!!quantity&&fallback.firstElementChild.getBoundingClientRect().bottom<=quantity.getBoundingClientRect().top,photos:[...strip.querySelectorAll('img')].map(img=>img.alt),overflow:document.documentElement.scrollWidth>innerWidth};
        })()`);
        fs.writeFileSync(`/tmp/dbc-compact-photo-fallback-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert.deepEqual(layout,{label:"No photo",accessible:"Fixture camera without photo — photo unavailable",labelFits:true,qtyClear:true,photos:["Sony FX3 camera","Sony 24–70mm lens"],overflow:false},`Unavailable photo is legible alongside the quantity and remaining actual images at ${width}px`);
      }
      console.log("PASS missing admin rental photo uses compact fallback and preserves quantity and real photos.");
      return;
    }
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[aria-label=\\"Booked equipment images\\"]")'); attempt++) await wait(100);
    for (let attempt = 0; attempt < 100 && !await client.evaluate('document.querySelectorAll("[aria-label=\\"Booked equipment images\\"] img").length===10&&[...document.querySelectorAll("[aria-label=\\"Booked equipment images\\"] img")].every(image=>image.complete&&image.naturalWidth>0)'); attempt++) await wait(50);
    for (let attempt = 0; attempt < 100 && !await client.evaluate('document.querySelectorAll("[aria-label=\\"Equipment in this rental\\"] img").length===2&&[...document.querySelectorAll("[aria-label=\\"Equipment in this rental\\"] img")].every(image=>image.complete&&image.naturalWidth>0)'); attempt++) await wait(100);
    for (const width of [320, 390, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: width < 768 }); await wait(200);
      const state = await client.evaluate(`(()=>{const strip=document.querySelector('[aria-label="Booked equipment images"]');strip.focus();return{images:[...strip.querySelectorAll('img')].map(image=>image.alt),sources:[...strip.querySelectorAll('img')].map(image=>image.getAttribute('src')),focus:document.activeElement===strip,scrollable:strip.scrollWidth>strip.clientWidth,overflow:document.documentElement.scrollWidth>innerWidth,quantity:strip.textContent.includes('×2')}})()`);
      assert.equal(state.images.length, 10); assert.equal(state.sources[0], state.sources[9]); assert.notEqual(state.images[0], state.images[9]); assert(state.focus && state.quantity && state.scrollable && !state.overflow);
      const kit=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Equipment in this rental"]');return{titles:[...panel.querySelectorAll('img')].map(image=>image.alt),sources:[...panel.querySelectorAll('img')].map(image=>image.getAttribute('src')),loaded:[...panel.querySelectorAll('img')].every(image=>image.complete&&image.naturalWidth>0),quantity:panel.textContent.includes('×2'),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
      assert.deepEqual(kit.titles,['Sony FX3 camera','Sony 24–70mm lens']);assert.deepEqual(kit.sources,[cameraListingPhoto,lensListingPhoto]);assert(kit.loaded&&kit.quantity&&!kit.overflow,`RentalWorkspace kit uses one real image per distinct listing at ${width}px: ${JSON.stringify(kit)}`);
      await client.evaluate('document.querySelector("[aria-label=\\"Booked equipment images\\"]").scrollLeft=0');
      await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 });
      await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 }); await wait(300);
      assert(await client.evaluate('document.querySelector("[aria-label=\\"Booked equipment images\\"]").scrollLeft>0'), "Keyboard users can scroll the image strip");
      await client.evaluate(`document.querySelector('section details summary').focus()`);
      const disclosure=await client.evaluate(`(()=>{const control=document.querySelector('section details summary'),rect=control.getBoundingClientRect();return {height:rect.height,fit:rect.left>=0&&rect.right<=innerWidth,focused:document.activeElement===control,outline:getComputedStyle(control).outlineStyle}})()`);
      assert(disclosure.height>=44&&disclosure.fit&&disclosure.focused&&disclosure.outline!=='none',`Kit disclosure is accessible at ${width}px: ${JSON.stringify(disclosure)}`);
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('section details').open`),true,'Keyboard opens the real kit details');
      assert.match(await client.evaluate(`document.querySelector('section details ul').innerText`),/Sony FX3 camera/);
      fs.writeFileSync(`/tmp/dbc-rental-kit-disclosure-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('section details').open`),false,'Keyboard closes the kit details');
      const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(`/tmp/dbc-admin-compact-${width}.png`, Buffer.from(screenshot.data, "base64"));
    }
    for (const width of [320, 390, 1151, 1280, 1500]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
      await client.cmd("Page.navigate", { url:`http://127.0.0.1:${server.address().port}/inbox` });
      for (let attempt = 0; attempt < 300 && !await client.evaluate('location.pathname === "/inbox" && document.querySelectorAll("[aria-label=\\"Booked equipment images\\"] img").length === 2 && document.querySelectorAll("[data-testid=\\"rental-items-in-chat\\"] img").length === 2'); attempt++) await wait(100);
      const listingPhotos = '(()=>{const strip=document.querySelector("[aria-label=\\"Booked equipment images\\"]"),rect=strip?.getBoundingClientRect();return{stage:document.querySelector("#messages")?.dataset.stage,conversationOpen:document.querySelector("#messages")?.dataset.conversationOpen,selectedRenter:document.querySelector(".management-conversation-main header h3")?.textContent,body:document.body.innerText.slice(0,500),readyState:document.readyState,stripVisible:!!rect&&rect.width>0&&rect.height>0&&rect.right>0&&rect.left<innerWidth&&rect.bottom>0&&rect.top<innerHeight&&getComputedStyle(strip).display!=="none",strip:[...(strip?.querySelectorAll("img")??[])].map(image=>({alt:image.alt,opacity:Number(getComputedStyle(image).opacity),width:image.naturalWidth,pending:image.dataset.imagePending})),chat:[...document.querySelectorAll("[data-testid=\\"rental-items-in-chat\\"] img")].map(image=>({alt:image.alt,opacity:Number(getComputedStyle(image).opacity),width:image.naturalWidth,pending:image.dataset.imagePending}))}})()';
      const visiblePhotosReady = ({chat, strip, stripVisible}) => {
        const ready = images => images.length === 2 && images.every(image => image.width > 0 && !image.pending && image.opacity > .95);
        return ready(chat) && (!stripVisible || ready(strip));
      };
      let renderedImages = await client.evaluate(listingPhotos);
      for (let attempt = 0; attempt < 200 && !visiblePhotosReady(renderedImages); attempt++) {
        await wait(50);
        renderedImages = await client.evaluate(listingPhotos);
      }
      assert(visiblePhotosReady(renderedImages), `Visible listing photos render in the selected chat and any on-screen renter strip at ${width}px: ${JSON.stringify(renderedImages)}`);
      const state = await client.evaluate(`(()=>{const strip=document.querySelector('[aria-label="Booked equipment images"]'),button=[...document.querySelectorAll('button')].find(item=>item.textContent.includes('Fixture renter'));return{images:strip?.querySelectorAll('img').length,sources:[...(strip?.querySelectorAll('img')??[])].map(image=>image.getAttribute('src')),insideButton:!!strip?.closest('button'),button:!!button,overflow:document.documentElement.scrollWidth>innerWidth,body:document.body.innerText.slice(0,1200),html:document.documentElement.innerHTML.slice(0,1000),readyState:document.readyState,location:location.href,bundle:performance.getEntriesByType('resource').map(x=>x.name).filter(x=>x.endsWith('.js')),errors:${JSON.stringify(browserErrors)}}})()`);
      assert.equal(state.images,2,`RentalInbox directory strip state at ${width}px: ${JSON.stringify(state)}`);assert.deepEqual(state.sources,[cameraListingPhoto,lensListingPhoto]);assert(state.button&&!state.insideButton&&!state.overflow);
      const chatState=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-items-in-chat"]'),images=[...(card?.querySelectorAll('img')??[])],rect=card?.getBoundingClientRect();return{titles:[...(card?.querySelectorAll('[data-rental-item-title]')??[])].map(item=>item.getAttribute('data-rental-item-title')),sources:images.map(image=>image.getAttribute('src')),loaded:images.every(image=>image.naturalWidth>0),insideChat:!!card?.closest('.management-conversation-messages'),outsideHeader:!document.querySelector('.bookingStrip [data-rental-item-title]'),visible:!!rect&&rect.width>0&&rect.bottom<=innerHeight&&rect.top>=0}})()`);
      assert.deepEqual(chatState.titles,['Sony FX3 camera','Sony 24–70mm lens']);assert.deepEqual(chatState.sources,[cameraListingPhoto,lensListingPhoto]);assert(chatState.loaded&&chatState.insideChat&&chatState.outsideHeader&&chatState.visible,`RentalInbox renders loaded listing photos in the selected booking’s message timeline at ${width}px: ${JSON.stringify(chatState)}`);
      assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Rental management controls"] img').length`),0,'Booking details do not duplicate the photos already shown in chat');
      assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Rental management controls"] [data-testid="rental-price-adjustment-tools"]').length`),1,"The real conversation drawer shows a single price control");
      assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="inbox-manage-rental"] [data-testid="rental-action-group-payment"] [data-testid="rental-price-adjustment-tools"]').length`),1,"The single price control is inside the payments group");
      assert.equal(await client.evaluate(`document.querySelector('.management-conversation-main')?.parentElement?.querySelector('header h3')?.textContent`),'Fixture renter','Admin inbox identifies the selected renter even when the message response lacks profile details');
      const screenshot=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync(`/tmp/dbc-admin-inbox-${width}.png`,Buffer.from(screenshot.data,"base64"));
      if(width===390){
        await client.evaluate(`document.querySelector('[aria-label="Rental management controls"]').scrollIntoView({block:'start'})`);await wait(100);
        const rail=await client.evaluate(`(()=>{const box=document.querySelector('[aria-label="Rental management controls"]'),control=document.querySelector('[data-testid="inbox-manage-rental"] summary');return {count:box.querySelectorAll('img').length,control:!!control,overflow:document.documentElement.scrollWidth>innerWidth}})()`);
        assert(rail.count===0&&rail.control&&!rail.overflow,'Mobile keeps images in chat without duplicating them in booking details, and retains management controls');
        const mobileRail=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-inbox-pass5-mobile-rail.png',Buffer.from(mobileRail.data,'base64'));
        await client.evaluate('window.scrollTo(0,0)');await wait(100);
      }
      await client.evaluate(`document.querySelector('button[aria-label^="Open review queue"]')?.click()`);await wait(100);
      const systemAlert=await client.evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(item=>item.textContent.includes('Didit webhook rejected'));return {text:button?.textContent,accessibleName:button?.getAttribute('aria-label'),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
      assert.match(systemAlert.text,/Didit webhook rejected/);assert.match(systemAlert.accessibleName,/Open alert and mark as read/);assert(!systemAlert.text.includes('General support')&&!systemAlert.overflow);
      const alertScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-admin-system-alert-${width}.png`,Buffer.from(alertScreenshot.data,'base64'));
      await client.evaluate(`[...document.querySelectorAll('button')].find(item=>item.textContent.includes('Didit webhook rejected')).click()`);await wait(100);assert.equal(await client.evaluate('window.__acknowledged'),'system-alert');
      await client.evaluate(`[...document.querySelectorAll('button')].find(item=>item.textContent.includes('Fixture renter')).click()`);await wait(100);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('button')].find(item=>item.textContent.includes('Fixture renter')).getAttribute('aria-current')`),"true");
      const navigation = await client.evaluate(`(()=>{const tabs=[...document.querySelectorAll('[aria-label="Rental inbox navigation"] button[aria-pressed]')].filter(button=>['Rentals','Unread','Support','Email'].some(label=>button.textContent.trim().startsWith(label)));const select=document.querySelector('[aria-label="Filter rentals"]');return{labels:tabs.map(button=>button.textContent.trim().replace(/\\d+$/,'')),options:[...select.options].map(option=>option.value),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
      assert.deepEqual(navigation.labels,['Rentals','Support','Email']);
      assert(navigation.options.includes('unread'),'Unread rentals are available in the existing rental filter without a duplicate tab');
      assert(navigation.options.length>1&&!navigation.overflow,'All rental stages remain available without adding extra tabs or overflow');
      await client.evaluate(`(()=>{const select=document.querySelector('[aria-label="Filter rentals"]');select.value=select.options[1].value;select.dispatchEvent(new Event('change',{bubbles:true}))})()`);await wait(100);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental inbox navigation"] button[aria-pressed="true"]')?.textContent.trim().replace(/\\d+$/,'')`),'Rentals','Stage filtering keeps Rentals selected');
      await client.evaluate(`[...document.querySelectorAll('[aria-label="Rental inbox navigation"] button')].find(button=>button.textContent.trim()==='Support').click()`);await wait(100);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Filter rentals"]')`),false,'Rental filter is hidden outside rentals');
      await client.evaluate(`[...document.querySelectorAll('[aria-label="Rental inbox navigation"] button')].find(button=>button.textContent.trim().startsWith('Rentals')).click()`);await wait(100);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Filter rentals"]').value`),'all','Returning to rentals resets the stage');
      const channelStatus = await client.evaluate(`[...document.querySelectorAll('[aria-label="Message channels"] button')].find(button=>button.textContent.trim().startsWith('Rentals'))?.getAttribute('aria-label')`);
      const attentionStatus = await client.evaluate(`document.querySelector('[aria-haspopup="dialog"][aria-label^="Open review queue"]')?.getAttribute('aria-label')`);
      assert.match(channelStatus,/2 unread messages/,'The Rentals tab describes unread chats');
      assert.equal(attentionStatus,'Open review queue','The simplified review queue action does not duplicate unread chat counts');
      assert.doesNotMatch(attentionStatus,/up to date/i,'An outstanding alert must not be described as up to date');
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental inbox navigation"] button[aria-current="true"]')`),null,'Changing sections must not silently select the first conversation');
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-items-in-chat"]')`),false,'An unselected conversation must not mount and mark messages read');
      if(width===1280){const emptyScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-inbox-unselected-desktop.png',Buffer.from(emptyScreenshot.data,'base64'));}
      const filterLayout=await client.evaluate(`(()=>{const search=document.querySelector('[aria-label="Search rental conversations"]'),filter=document.querySelector('[aria-label="Filter rentals"]'),searchBox=search.getBoundingClientRect(),filterBox=filter.getBoundingClientRect();return {overlap:searchBox.left<filterBox.right&&searchBox.right>filterBox.left&&searchBox.top<filterBox.bottom&&searchBox.bottom>filterBox.top,overflow:document.documentElement.scrollWidth>innerWidth}})()`);
      assert(!filterLayout.overlap&&!filterLayout.overflow,`Search and stage controls remain usable at ${width}px`);
      await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Search rental conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'  MATTE BOX  ');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await wait(100);
      assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Fixture renter'))`),true,'Search finds the latest message case-insensitively and ignores surrounding whitespace');
      await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Search rental conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'no such customer');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await wait(100);
      assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Fixture renter'))`),false,'Search filters the loaded directory');
      const emptyHistoryState = await client.evaluate(`document.querySelector('[aria-label="Website message history results"]')?.innerText`);
      assert.match(emptyHistoryState, /all conversations/i, 'The search labels the indexed scope');
      assert.match(emptyHistoryState, /No website messages found\./, 'Indexed search shows a single relevant empty result');
      await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Search rental conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'historic problem');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await wait(100);
      const historyState=await client.evaluate(`(()=>{const section=document.querySelector('[aria-label="Website message history results"]'),button=section?.querySelector('button'),rect=button?.getBoundingClientRect();return{matches:section?.innerText,visible:!!rect&&rect.width>0&&rect.right<=innerWidth+1,overflow:document.documentElement.scrollWidth>innerWidth,loadedPreview:!![...document.querySelectorAll('button')].find(item=>item.textContent.includes('Fixture renter'))}})()`);
      assert.match(historyState.matches,/historic problem from an earlier message/);assert(historyState.visible&&!historyState.overflow&&!historyState.loadedPreview,`An older message appears independently of loaded previews at ${width}px: ${JSON.stringify(historyState)}`);
      if(width===390||width===1280){const shot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-inbox-history-${width}.png`,Buffer.from(shot.data,'base64'));}
      await client.evaluate(`document.querySelector('[aria-label="Website message history results"] button').click()`);await wait(100);
      assert.equal(await client.evaluate(`document.querySelector('.management-conversation-main')?.parentElement?.querySelector('header h3')?.textContent`),'Older renter','Opening an off-page match loads its booking conversation');
      assert.match(await client.evaluate('location.href'),/fixture-older-rental/,'Opening the match updates the conversation route');
      await client.evaluate(`[...document.querySelectorAll('button')].find(item=>item.textContent.includes('Fixture renter')).click()`);await wait(350);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="old-message"], [data-message-id^="old-page-"]')`),false,'A pending older-page response must not appear in the newly selected conversation');
      await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Search rental conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'historic problem');input.dispatchEvent(new Event('input',{bubbles:true}));window.__historyFetches=[]})()`);await wait(100);
      await client.evaluate(`document.querySelector('[aria-label="Website message history results"] button').click()`);
      for (let attempt=0; attempt<40 && !await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Search more older messages'))`); attempt++) await wait(100);
      assert.equal(await client.evaluate(`window.__historyFetches.length`),5,'Automatic history navigation must stop after five older pages');
      assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="old-message"]')`),false,'An unsearched result must not be presented as found');
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Search more older messages')).click()`);
      for (let attempt=0; attempt<50 && !await client.evaluate(`!!document.querySelector('[data-message-id="old-message"].ring-2')`); attempt++) await wait(100);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="old-message"].ring-2')`),true,'Opening a history match loads and highlights its older message page');
      await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Search rental conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await wait(100);
      assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Fixture renter'))`),true,'Clearing search restores the directory');
      const navigationScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-inbox-navigation-${width}.png`,Buffer.from(navigationScreenshot.data,'base64'));
    }
    console.log("PASS actual rental images: RentalKit and CompactRentalImages use exact listing photos, collapse duplicate rows, retain distinct shared-photo items, and stay horizontally contained at 320/390/1280px. Synthetic data only.");
  } finally { if (client) client.close(); if (chrome.exitCode === null) { const done = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await done; } server.close(); await wait(300); await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
