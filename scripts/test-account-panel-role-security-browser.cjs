/** Synthetic browser and local Convex authorization regression for renter/admin account separation. */
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn, execFileSync } = require("node:child_process");
const esbuild = require("esbuild");
const { ConvexHttpClient } = require("convex/browser");
const { makeFunctionReference } = require("convex/server");

const root = path.resolve(__dirname, "..");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const idempotent = fn => { let called = false; return async (...args) => { if (called) return; called = true; return fn(...args); }; };
const renterActionsSource = fs.readFileSync(path.join(root, "src/components/rentals/RenterRentalTools.tsx"), "utf8");
assert.match(renterActionsSource, /useMutation\(api\.rentalRequests\.submit\)/, "Renter-facing controls use the request-only API");
assert.doesNotMatch(renterActionsSource, /api\.rentalRequests\.(?:review|approveAndApply)|api\.rentalOperations\.(?:reschedule|changeHandoverTimes)/, "Renter controls cannot invoke admin review or direct-apply mutations");

async function browserRoleCheck() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-account-role-browser-"));
  const entry = `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { RentalConversation } from './src/components/rentals/RentalConversation';
    import { RenterChat } from './src/components/RenterChat';
    import { SavedCardCharges } from './src/components/rentals/SavedCardCharges';
    const params = new URLSearchParams(location.search);
    const adminMode = params.has('admin');
    if (params.has('admin-chat')) {
      createRoot(document.getElementById('root')).render(<RentalConversation
        token="synthetic-admin" accountId="synthetic-account" bookingId="booking-renter" title="Sony FX3 camera" stage="active" admin
      />);
    } else if (adminMode) {
      createRoot(document.getElementById('root')).render(<SavedCardCharges token="synthetic-admin" bookingId="booking-target" admin/>);
    } else if (params.has('identity') || params.has('attachment-upload')) {
      createRoot(document.getElementById('root')).render(<RentalConversation
        token="synthetic-renter-session" bookingId="booking-renter" title="Sony FX3 camera" stage="pending_verification" renterWorkspace
        workspaceIdentity={{name:'Synthetic leaked admin identity',phone:'+447700900000',privatePortrait:<span data-private-portrait>private portrait</span>,verified:true,membershipLabel:'Pro',encoreLabel:'Encore III'}}
        onStar={()=>window.__starCalls.push('starred')} bookingSummary={{dates:'2 Jan 2030 – 4 Jan 2030',count:1,items:[{title:'Sony FX3 camera',qty:1,imageSources:['/synthetic-camera.jpg']}]}}
      />);
    } else {
      createRoot(document.getElementById('root')).render(<RenterChat focusBookingId="booking-renter"/>);
    }
  `;
  const fixtureData = `
    const renterBooking = {_id:'booking-renter',status:'pending_verification',idVerifyStatus:'manual_review',verificationProvider:'didit',diditSessionId:'synthetic-didit-session',verificationNote:'Synthetic review case',verificationChecks:{identity:'approved',selfie:'review',address:'waiting'},securityPolicyVersion:'2026-11-immediate-claim-v2',savedCardStatus:'saved',savedCardLimit:100,savedCardChargePaidPence:1200,savedCardChargeReservedPence:0,depositAmount:0,depositRefundAmount:0,fulfilment:'pickup',lineItems:[]};
    const adminBooking = {...renterBooking,_id:'booking-target',status:'confirmed',actualReturnedAt:Date.UTC(2030,0,4),savedCardDamageAssessed:25,lateFeeAmount:0};
    const fixtureCharge = (id,state,extra={})=>({id,kind:'damage',claimBasis:'severe_cosmetic_damage',amount:12,reason:'Synthetic itemised fixture assessment',state,paid:12,createdAt:Date.UTC(2030,0,4),noticeAt:Date.UTC(2030,0,4),collectAfter:Date.UTC(2030,0,11),disputeReason:null,disputeResolution:null,disputeResolvedAt:null,refunded:0,refundStatus:null,refundReason:null,error:null,...extra});
    const renterCharges = {depositPaid:0,depositRetained:0,depositRefunded:0,remaining:88,limit:100,used:12,paid:12,reserved:0,cardStatus:'saved',damageAssessed:25,lateAssessed:0,returnedAt:adminBooking.actualReturnedAt,securityPolicyVersion:'2026-11-immediate-claim-v2',rows:[fixtureCharge('charge-paid','paid'),fixtureCharge('charge-bank','requires_action'),fixtureCharge('charge-uncertain','uncertain')]};
    const adminCharges = {...renterCharges,rows:[fixtureCharge('charge-paid','paid',{paid:12}),fixtureCharge('charge-bank','requires_action'),fixtureCharge('charge-uncertain','uncertain')]};
    const roleScenario = new URLSearchParams(window.location.search);
    const rentalStatus = roleScenario.has('active') ? 'active' : 'confirmed';
    const kitChangeReady = rentalStatus === 'confirmed';
    const bookingView = {_id:'booking-renter',status:rentalStatus,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),items:[{title:'Sony FX3 camera',qty:1,heroImage:'/synthetic-camera.jpg',imageSources:['/synthetic-camera.jpg']}],handoverDetails:null,escalated:false,unreadRenter:0};
    const requestContext = {status:rentalStatus,actionReady:true,canRequestKitChange:kitChangeReady,canRequestDelivery:kitChangeReady,canPrepareKitQuote:kitChangeReady&&!roleScenario.has('kit-change-closed'),locked:false,cancellationKind:'full_refund',cancellationTermsVersion:'2026-11-v21',cancellationFullRefundDays:7,direct:false,items:[{index:0,title:'Sony FX3 camera',qty:1,heroImage:'/synthetic-camera.jpg',imageSources:['/synthetic-camera.jpg']}],paymentsEnabled:true};
    const rentalMessages = [{_id:'message-fixture',sender:'renter',text:'Synthetic renter question',at:Date.UTC(2030,0,1),meta:{}},...(rentalStatus==='confirmed'?[{_id:'dates-action-fixture',sender:'bot',text:'Use this card to request a date change.',at:Date.UTC(2030,0,1)+1000,meta:{renterAction:{kind:'dates'}}},{_id:'delivery-action-fixture',sender:'bot',text:'Use this card to request delivery.',at:Date.UTC(2030,0,1)+2000,meta:{renterAction:{kind:'delivery'}}},...(requestContext.canRequestKitChange?[{_id:'items-action-fixture',sender:'bot',text:'Use this card to request an item change.',at:Date.UTC(2030,0,1)+3000,meta:{renterAction:{kind:'items'}}}]:[])]:[{_id:'return-action-fixture',sender:'bot',text:'Use this card to request a return-time change.',at:Date.UTC(2030,0,1)+1000,meta:{renterAction:{kind:'handover',handoverKind:'return'}}}])];
    if (roleScenario.has('admin-chat') || roleScenario.has('stale-owner-card')) rentalMessages.push({
      _id:'owner-stale-item-request', sender:'owner', text:'Request an item change below. Team approval is needed; nothing changes yet.',
      at:Date.UTC(2030,0,1)+4000, meta:{renterAction:{kind:'items'}},
    });

  `;
  const plugin = { name: "account-role-synthetic-fixture", setup(build) {
    build.onResolve({ filter: /^(convex\/react|@cvx\/_generated\/api|next\/link|@stripe\/stripe-js|@\/components\/SmartImage|@\/components\/account\/BookingReview|@\/lib\/pricing|@\/lib\/rentalPresentation|@\/lib\/chatImageCopy|@\/lib\/dates|\.\/account\/AccountProvider|\.\/(RentalAdditionApproval|RentalPricePanel|RentalCreditOffer|RentalExtensionPanel|RentalVerificationSummary|RentalDeliveryQuoteApproval|AttachmentAdminControls|RentalSwapApproval|HumanHandoffOffer|GafferExtensionOfferCard|ChatIdentity|VerificationProgress|useVerificationRefresh|RentalRequestHistory))$/ }, args => ({ path: args.path, namespace: "role-fixture" }));
    build.onLoad({ filter: /.*/, namespace: "role-fixture" }, args => {
      const module = (loader, contents) => ({ loader, contents, resolveDir: root });
      if (args.path === "convex/react") return module("jsx", `${fixtureData}
        export const useQuery=(ref,args)=>{if(args==='skip')return undefined;if(ref==='rentalChat.messages')return {page:rentalMessages,isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false}};if(ref==='rentalChat.ownerRenterActions')return [{kind:'handover',handoverKind:'return'},{kind:'refund'}];if(ref==='rentalChat.getConversation')return bookingView;if(ref==='rentalChat.unreadBreakdown')return {general:0};if(ref==='rentalRequests.context')return requestContext;if(ref==='rentalOperations.renterReschedulePreview')return {ok:true,start:args.start,end:args.start+(window.__changedSchedule?3:2)*86400000,controlsSnapshot:window.__changedSchedule?'updated-reschedule-snapshot':'synthetic-reschedule-snapshot'};if(ref==='cancellationRecovery.renterStatus')return null;if(ref==='rentalRequests.history')return [];if(ref==='bookings.verificationProgress')return renterBooking;if(ref==='rentalOperations.details')return adminBooking;if(ref==='securityChargeState.list')return args?.admin?adminCharges:renterCharges;return null;};
        export const useQueries=(queries)=>({current:queries?.current?useQuery(queries.current.query,queries.current.args):undefined});
        export const usePaginatedQuery_experimental=({query,args})=>{try{const result=usePaginatedQuery(query,args);const first=result.status==='LoadingFirstPage';return {data:first?undefined:result.results,status:first||result.status==='LoadingMore'?'pending':'success',canLoadMore:result.status==='CanLoadMore',loadMore:result.loadMore}}catch(error){return{data:[],status:'error',canLoadMore:false,loadMore:()=>{},error}}};export const usePaginatedQuery=()=>({results:[bookingView],status:'Exhausted',loadMore:()=>{}});
        export const useMutation=ref=>async args=>{window.__mutationCalls.push({ref,args});if(ref==='rentalRequests.submit'&&args.kind==='dates'&&window.__rejectDate){window.__rejectDate=false;window.__changedSchedule=true;throw Object.assign(Error('Stale proposal'),{data:{code:'DATE_PREVIEW_CHANGED'}})}return ref==='rentalChat.beginSendAttempt'?{requestId:'fixture-owner-return-card',state:'pending'}:ref==='rentalRequests.submit'?{ok:true,messageId:'fixture-rental-request'}:{status:'synthetic-only'};};
        import { useCallback } from 'react';
        export const useAction=ref=>useCallback(async args=>{window.__actionCalls.push({ref,args});return ref==='chatAttachments.availability'?true:{status:'synthetic-only'};},[ref]);
        export const useConvex=()=>({query:async(ref,args)=>{
          if(ref==='chatAttachments.uploadReceipt'){
            window.__receiptCalls=(window.__receiptCalls||[]).concat(args);
            const result=window.__receiptResults?.shift()??null;
            if(window.__holdReceiptCheck)await new Promise(resolve=>window.__releaseReceiptCheck=resolve);
            return result;
          }
          return {synthetic:true};
        }});
      `);
      if (args.path.endsWith("_generated/api")) return module("js", `export const api=new Proxy({}, {get:(_,group)=>new Proxy({}, {get:(_,method)=>String(group)+'.'+String(method)})});`);
      if (args.path === "next/link") return module("jsx", `import React from 'react';export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`);
      if (args.path === "@stripe/stripe-js") return module("js", `export const loadStripe=async()=>null;`);
      if (args.path === "@/components/SmartImage") return module("jsx", `import React from 'react';export const SmartImage=props=><img {...props}/>;`);
      if (args.path === "@/lib/pricing") return module("js", `export const formatGbp=value=>'£'+Number(value||0).toFixed(2);`);
      if (args.path === "@/lib/rentalPresentation") return module("js", `export const rentalTitle=value=>value;export const rentalDate=(start,end)=>'2 Jan 2030 – 4 Jan 2030';export const RENTAL_STAGE_LABELS={pending_verification:'Verification in progress',confirmed:'Confirmed'};`);
      if (args.path === "@/lib/chatImageCopy") return module("js", `export const createCleanChatImage=async(file)=>{window.__convertedSources=(window.__convertedSources||[]).concat([{name:file.name,size:file.size}]);return new File(['synthetic clean pixels'],'converted.png',{type:'image/png'})};`);
      if (args.path === "@/components/account/BookingReview") return module("jsx", `import React from 'react';export const BookingReview=()=>null;`);
      if (args.path === "@/lib/dates") return module("js", `export const dayMs=value=>new Date(value).getTime(); export const londonDateIso=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());`);
      if (args.path === "./account/AccountProvider") return module("js", `export const useAccount=()=>({token:'synthetic-renter-session'});`);
      if (args.path === "./ChatIdentity") return module("jsx", `import React from 'react';export const ChatAvatar=()=> <span aria-hidden="true">Avatar</span>;export const GafferIcon=()=> <span aria-hidden="true">Gaffer</span>;`);
      if (args.path === "./VerificationProgress") return module("jsx", `import React from 'react';export const VerificationBar=()=> <div>Verification progress</div>;`);
      if (args.path === "./useVerificationRefresh") return module("js", `export const useVerificationRefresh=()=>null;`);
      if (args.path === "./RentalRequestHistory") return module("jsx", `import React from 'react';export const RentalRequestHistory=()=> <div>Request history</div>;`);
      return module("jsx", `import React from 'react';export const RentalAdditionApproval=()=>null,RentalAdditionApprovalCard=()=>null,useRentalAdditionRead=()=>({}), RentalPricePanel=()=>null, RentalCreditOffer=()=>null, BookingReview=()=>null, RentalExtensionPanel=()=>null, RentalVerificationSummary=()=> <a href="/account/verification/booking-renter">Open verification and uploads ↗</a>, RentalDeliveryQuoteApproval=()=>null, AttachmentAdminControls=()=>null, RentalSwapApproval=()=>null, HumanHandoffOffer=()=>null, GafferExtensionOfferCard=()=>null;`);
    });
  }};
  let browser, client, server;
  try {
    const bundle = await esbuild.build({ stdin: { contents: entry, resolveDir: root, loader: "tsx" }, outfile: path.join(directory, "fixture.js"), bundle: true, platform: "browser", format: "iife", jsx: "automatic", loader: { ".css": "local-css" }, define: { "process.env.NODE_ENV": '"production"', "process.env": "{}", "process.env.NEXT_PUBLIC_CONVEX_URL": '"https://fixture.convex.cloud"' }, plugins: [plugin] });
    const cssPath = path.join(root, "src/app/globals.css");
    const globalCss = (await require("postcss")([require("@tailwindcss/postcss")()]).process(fs.readFileSync(cssPath, "utf8"), { from: cssPath })).css;
    server = http.createServer((request, response) => {
      if (request.url === "/fixture.js") { response.setHeader("content-type", "text/javascript"); return response.end(fs.readFileSync(path.join(directory, "fixture.js"))); }
      if (request.url === "/fixture.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync(path.join(directory, "fixture.css"))); }
      if (request.url === "/global.css") { response.setHeader("content-type", "text/css"); return response.end(globalCss); }
      const showStyledChat = /[?&](?:admin-chat|stale-owner-card)=1(?:&|$)/.test(request.url);
      const chatStyles = showStyledChat
        ? '<link rel="stylesheet" href="/global.css"><link rel="stylesheet" href="/fixture.css"><style>html,body,#root{min-height:100%;margin:0}body{background:#121314;color:#f5f1eb}#root{max-width:980px;margin:auto}</style>'
        : '';
      response.setHeader("content-type", "text/html"); response.end('<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' + chatStyles + '<main id="root"></main><script>window.__mutationCalls=[];window.__actionCalls=[];window.__starCalls=[];window.__errors=[];window.__attachmentRequests=[];window.__attachmentResponses=[];window.__renterRequestOpen=null;window.addEventListener("dbc:open-renter-request",event=>window.__renterRequestOpen=event.detail);const nativeFetch=window.fetch.bind(window);window.fetch=async(url,options)=>{if(String(url).includes("/chat-attachment?")){window.__attachmentRequests.push(String(url));if(window.__holdAttachmentResponse){window.__attachmentRequested=true;await new Promise(resolve=>window.__releaseAttachmentResponse=resolve);window.__holdAttachmentResponse=false}const result=window.__attachmentResponses.shift()??200;if(result===200)return Response.json({ok:true});if(typeof result==="number")return new Response("Attachment unavailable.",{status:result});return Response.json(result.body,{status:result.status})}return nativeFetch(url,options)};window.addEventListener("error",e=>window.__errors.push(String(e.error||e.message)))</script><script src="/fixture.js"></script>');
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const profile = path.join(directory, "chrome"); browser = spawn("/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", "--disable-background-networking", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
    let port; for (let attempt = 0; attempt < 100; attempt++) { try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port, "Synthetic headless browser starts"); process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    const helper = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
    const connect = new Function("require", helper.slice(0, helper.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
    client = await connect(); await client.cmd("Page.enable"); await client.cmd("Runtime.enable");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    await wait(250);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-role="renter"]')`); attempt++) await wait(50);
    const renter = await client.evaluate(`({role:document.querySelector('[data-role]')?.getAttribute('data-role'),body:document.body.innerText,labels:[...document.querySelectorAll('button,a,summary')].map(node=>({text:(node.innerText||'').trim(),label:node.getAttribute('aria-label'),href:node.getAttribute('href')})),errors:window.__errors})`);
    assert.equal(renter.role, "renter", "the real renter chat route mounts its rental conversation");
    assert.deepEqual(renter.errors, [], "renter chat components render without browser errors");
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Rental management controls"], [aria-label="Conversation actions"], [aria-label="Star customer"], [data-private-portrait]')`), false, "admin chat menu, management aside, star control and private portrait are absent");
    assert.equal(await client.evaluate(`!!document.querySelector('a[href^="https://business.didit.me"]')`), false, "renter cannot see the admin Didit case link");
    assert.equal(await client.evaluate(`!!document.querySelector('a[href^="/account/verification/"]')`), true, "renter still has their own verification/upload route");
    assert.equal(await client.evaluate(`!!document.querySelector('textarea[aria-label="Message"]')`), true, "renter retains the chat composer");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-button"]:not(:disabled)')`); attempt++) await wait(20);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="chat-attachment-button"]:not(:disabled)')?.getAttribute('aria-label')?.startsWith('Attach JPG')`), true, "renter retains an accessible image/text attachment control when the synthetic service is available");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-chat-controls"], [data-testid="renter-action-buttons"]')`), false, "Renter does not have a permanently visible rental-tools drawer");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="dates-action-fixture"] [data-testid="gaffer-renter-action-open"]')`), true, "Persisted Gaffer date card provides the request entry point");
    await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="dates-action-fixture"] [data-testid="gaffer-renter-action-open"]');card.focus();card.click()})()`); await wait(80);
    assert.deepEqual(await client.evaluate(`window.__renterRequestOpen`),{bookingId:'booking-renter',kind:'dates'},"The typed date card opens the request only for the selected renter booking");
    assert.equal(await client.evaluate(`!!document.querySelector('[role="dialog"][aria-modal="true"] [aria-label="New rental start date"]')`), true, "The renter action opens the date form in the same RenterChat route");
    assert.equal(await client.evaluate(`document.querySelector('[role="dialog"] #renter-request-dialog-label')?.textContent.trim()`), "Rental request", "The modal keeps one compact request header");
    assert.equal(await client.evaluate(`document.querySelector('[role="dialog"] [data-testid="renter-request-close"]')?.getAttribute('aria-label')`), "Close rental request", "The modal exposes one accessible close control");
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('[role="dialog"] button')).some(button=>button.textContent.trim()==='Close form')`), false, "The form does not duplicate the modal close action");
    assert.equal(await client.evaluate(`document.querySelector('[role="dialog"] #renter-request-dialog-title')?.textContent`), "Ask to change rental dates", "The specific request title names the form");
    await client.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]').hidden`), true, "Escape closes the request modal");
    assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`), "gaffer-renter-action-open", "Closing restores focus to the persisted action card");
    assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalRequests.submit').length`), 0, "Closing before submission does not cancel or create a request");
    await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="dates-action-fixture"] [data-testid="gaffer-renter-action-open"]');card.focus();card.click()})()`); await wait(60);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form h3')?.textContent`), "Ask to change rental dates", "Reschedule opens a request form, not a direct booking mutation");
    await client.evaluate(`(()=>{const date=document.querySelector('[aria-label="New rental start date"]'),reason=document.querySelector('[aria-label="Reschedule reason"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(date,'2030-01-05');date.dispatchEvent(new Event('input',{bubbles:true}));date.dispatchEvent(new Event('change',{bubbles:true}));Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot moved by one day.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(100);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form [role="status"]')?.textContent`), /Proposed return: 7 Jan 2030/);
    await client.evaluate(`window.__rejectDate=true; document.querySelector('[aria-label="Reschedule reason"]').closest('form').querySelector('button:not([type="button"])').click()`); await wait(100);
    assert.deepEqual(await client.evaluate(`window.__mutationCalls.at(-1).args.displayedDatePreview`), { end: Date.UTC(2030, 0, 7), snapshot: 'synthetic-reschedule-snapshot' }, 'The date request carries the exact reviewed booking snapshot and return date');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="New rental start date"]').value`), "", "A stale result requires a fresh date selection");
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="alert"]')?.textContent`), /review the new return date/i);
    assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalRequests.submit').length`), 1, "The changed schedule never automatically submits another request");
    await client.evaluate(`(()=>{const date=document.querySelector('[aria-label="New rental start date"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(date,'2030-01-05');date.dispatchEvent(new Event('input',{bubbles:true}));date.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(100);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form [role="status"]')?.textContent`), /Proposed return: 8 Jan 2030/, "The renter sees the new return date before submitting");
    await client.evaluate(`document.querySelector('[aria-label="Reschedule reason"]').closest('form').querySelector('button:not([type="button"])').click()`); await wait(100);
    const renterRequestCall = await client.evaluate(`window.__mutationCalls.at(-1)`);
    assert.equal(renterRequestCall.ref, "rentalRequests.submit", "Renter submission records a pending request only");
    assert.equal(renterRequestCall.args.kind, "dates");
    assert.equal(renterRequestCall.args.proposedStart, Date.UTC(2030, 0, 5));
    assert.deepEqual(renterRequestCall.args.displayedDatePreview, { end: Date.UTC(2030, 0, 8), snapshot: 'updated-reschedule-snapshot' }, 'Submitting after review carries the fresh booking snapshot and reviewed return date');

    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`), /team approval.*unchanged until the team approves and applies/i, "Renter is told the change waits for team approval");
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>/approveAndApply|rentalRequests\.review|rentalOperations\.reschedule/.test(String(call.ref)))`), false, "Renter UI never invokes direct approval or booking application");
    await client.evaluate(`(()=>{document.querySelector('[data-testid="renter-request-close"]').click();const card=document.querySelector('[data-message-id="delivery-action-fixture"] [data-testid="gaffer-renter-action-open"]');card.focus();card.click()})()`); await wait(60);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-delivery-request"]').textContent`), /details are sent privately in this chat/i);
    await client.evaluate(`(()=>{const address=document.querySelector('[data-testid="renter-delivery-address"]'),postcode=document.querySelector('[data-testid="renter-delivery-postcode"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(address,'123 Film Street');address.dispatchEvent(new Event('input',{bubbles:true}));Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(postcode,'sw1a 1aa');postcode.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-testid="renter-delivery-request"] input[value="one_way"]').click()})()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="renter-delivery-request"]').closest('form').querySelector('button:not([type="button"])').click()`); await wait(100);
    const deliveryRequest = await client.evaluate(`window.__mutationCalls.at(-1)`);
    assert.equal(deliveryRequest.ref, 'rentalRequests.submit');
    assert.equal(deliveryRequest.args.deliveryLegs, 'one_way');
    assert.equal(deliveryRequest.args.detail, 'Delivery address: 123 Film Street\nPostcode: SW1A 1AA');
    assert.doesNotMatch(deliveryRequest.args.detail, /saved rental address/i);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`), /request sent with your delivery details/i, 'the post-submit guidance remains visible');
    assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(node=>node.textContent.includes('Review and approve £12.00 with your bank'))`), true, "renter retains their bank authentication action");
    assert.equal(await client.evaluate(`!![...document.querySelectorAll('summary')].find(node=>node.textContent.includes('Question this charge'))`), true, "renter retains their dispute path");
    for (const text of ["Start a damage or late-fee claim", "Refund this card payment", "Check payment status", "Find the existing Stripe payment", "Download claim evidence and consent", "Restrict account", "Restore access", "Admin-only customer notes", "Account management", "Account details", "Verification needs review", "Restricted identity match", "View private archive"]) {
      assert.equal(renter.body.includes(text), false, `renter DOM excludes admin-only control: ${text}`);
    }
    for (const scenario of [
      {query:'?kit-change-closed=1',label:'closed stock authority'},
      {query:'?active=1',label:'active rental'}
    ]) {
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/${scenario.query}` }); await wait(180);
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-role="renter"]')`); attempt++) await wait(50);
      const state = await client.evaluate(`({role:document.querySelector('[data-role]')?.getAttribute('data-role'),labels:[...document.querySelectorAll('button,a,summary')].map(node=>({text:(node.innerText||'').trim(),label:node.getAttribute('aria-label')})),body:document.body.innerText})`);
      assert.equal(state.role, "renter", `${scenario.label} still renders renter-owned chat`);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-chat-controls"], [data-testid="renter-action-buttons"]')`), false, `${scenario.label} has no permanently visible request drawer`);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="dates-action-fixture"] [data-testid="gaffer-renter-action-open"]')`), scenario.query !== '?active=1', `${scenario.label} only surfaces a persisted Gaffer date card for an eligible confirmed rental`);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="items-action-fixture"] [data-testid="gaffer-items-open"]')`), scenario.query === '?kit-change-closed=1', `${scenario.label} exposes the item-request card only when the rental context allows a kit-change request`);
      for (const text of ["Start a damage or late-fee claim", "Refund this card payment", "Check payment status", "Restrict account", "Account management", "Verification needs review", "View private archive"])
        assert.equal(state.body.includes(text), false, `${scenario.label} renter DOM excludes admin-only control: ${text}`);
    }
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?identity=1` }); await wait(180);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-role="renter"]')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-chat-profile-name"], [data-testid="admin-chat-phone"], a[href="tel:+447700900000"], [aria-label="Star customer"], [data-private-portrait]')`), false, "RentalConversation discards an injected admin identity, phone, private portrait and star callback in renter mode");
    assert.equal(await client.evaluate(`document.body.innerText.includes('Synthetic leaked admin identity')`), false, "renter does not see the injected admin profile name");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?attachment-upload=1` }); await wait(180);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-button"]:not(:disabled)')`); attempt++) await wait(30);
    await client.evaluate(`(()=>{window.__attachmentRequests=[];window.__holdAttachmentResponse=true;window.__attachmentRequested=false;const input=document.querySelector('input[type="file"][aria-label="Choose a supported chat image or TXT file"]');for(const name of ['first.txt','second.txt']){const transfer=new DataTransfer();transfer.items.add(new File(['test'],name,{type:'text/plain'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));}})()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`window.__attachmentRequested`); attempt++) await wait(20);
    assert.equal(await client.evaluate(`window.__attachmentRequests.length`),1,'Two same-turn selections start only one attachment upload');
    await client.evaluate(`window.__releaseAttachmentResponse()`);
    for (let attempt = 0; attempt < 100 && await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-upload-status"]')`); attempt++) await wait(25);
    await client.evaluate(`window.__attachmentRequests=[]`);
    const selectSizedPhoto = (name, type, size) => client.evaluate(`(()=>{const input=document.querySelector('input[type="file"][aria-label="Choose a supported chat image or TXT file"]');const transfer=new DataTransfer();transfer.items.add(new File([new Uint8Array(${size})],${JSON.stringify(name)},{type:${JSON.stringify(type)}}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await selectSizedPhoto('large.heic', 'image/heic', 12 * 1024 * 1024);
    assert(await client.evaluate(`document.querySelector('[data-testid="phone-photo-option"]')?.textContent.includes('resize or compress')`), 'Phone users see the quality notice before sending');
    await client.evaluate(`(()=>{const link=document.createElement('link');link.rel='stylesheet';link.href='/fixture.css';document.head.appendChild(link);document.querySelector('[data-testid="phone-photo-option"]').scrollIntoView({block:'center'});})()`);
    await wait(200);
    fs.writeFileSync('/tmp/dbc-phone-photo-warning-390.png', Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert.equal(await client.evaluate(`window.__attachmentRequests.length`), 0, 'Choosing a phone photo does not send before confirmation');
    await client.evaluate(`document.querySelector('[aria-label="Cancel phone photo"]').click()`);
    assert.equal(await client.evaluate(`window.__attachmentRequests.length`), 0, 'Cancel leaves the photo unsent');
    await selectSizedPhoto('large.heic', 'image/heic', 12 * 1024 * 1024);
    await client.evaluate(`window.__attachmentResponses=[503,200];document.querySelector('[data-testid="phone-photo-send"]').click()`);
    for (let attempt = 0; attempt < 150 && !await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`); attempt++) await wait(25);
    assert.deepEqual(await client.evaluate(`window.__convertedSources`), [{name:'large.heic',size:12*1024*1024}], 'The real caller allows a bounded large phone source for conversion');
    await client.evaluate(`document.querySelector('[data-testid="chat-attachment-retry"]').click()`);
    for (let attempt = 0; attempt < 100 && await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-upload-status"]')`); attempt++) await wait(25);
    const phoneRequests = await client.evaluate(`window.__attachmentRequests`);
    assert.equal(phoneRequests.length,2); assert.equal(new URL(phoneRequests[0]).searchParams.get('key'),new URL(phoneRequests[1]).searchParams.get('key'),'Phone upload retry uses the same idempotency key');
    assert.equal(await client.evaluate(`window.__convertedSources.length`), 1, 'Retry reuses the exact prepared bytes');
    await selectSizedPhoto('huge.heic','image/heic',25 * 1024 * 1024 + 1);
    await selectSizedPhoto('large.png','image/png',10 * 1024 * 1024 + 1);
    assert.equal(await client.evaluate(`window.__attachmentRequests.length`), 2, 'Oversize phone inputs and ordinary images never reach the server');
    await client.evaluate(`window.__attachmentRequests=[]`);
    await client.evaluate(`window.__attachmentResponses=[503,200,422,409,200];window.__holdAttachmentResponse=true;window.__attachmentRequested=false`);
    const chooseFile = (name, type, body) => client.evaluate(`(()=>{const input=document.querySelector('input[type="file"][aria-label="Choose a supported chat image or TXT file"]');const transfer=new DataTransfer();transfer.items.add(new File([${JSON.stringify(body)}],${JSON.stringify(name)},{type:${JSON.stringify(type)}}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await chooseFile("retry-photo.png", "image/png", "synthetic image bytes");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`window.__attachmentRequested`); attempt++) await wait(20);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="chat-attachment-upload-status"]')?.textContent`), /Checking this file/, "the renter sees an in-progress check");
    await client.evaluate(`window.__releaseAttachmentResponse()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`); attempt++) await wait(25);
    const uncertainCopy = await client.evaluate(`document.querySelector('[data-testid="chat-attachment-upload-status"]').textContent`);
    assert.match(uncertainCopy,/sharing couldn’t be confirmed.*check the chat before retrying/i,'An uncertain upload response asks the renter to check the chat before retrying');
    assert.doesNotMatch(uncertainCopy,/was not shared|wasn’t shared|didn’t pass/i,'An uncertain upload response cannot prove the file was rejected');
    await client.evaluate(`document.querySelector('[data-testid="chat-attachment-retry"]').click()`);
    for (let attempt = 0; attempt < 100 && await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-upload-status"]')`); attempt++) await wait(25);
    const retried = await client.evaluate(`window.__attachmentRequests.slice(0,2)`);
    assert.equal(retried.length, 2); assert.equal(new URL(retried[0]).searchParams.get('key'), new URL(retried[1]).searchParams.get('key'), "a transient retry reuses its idempotency key");
    await chooseFile("rejected-photo.png", "image/png", "different synthetic image bytes");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('[data-testid="chat-attachment-upload-status"]')?.getAttribute('role')==='alert'`); attempt++) await wait(25);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="chat-attachment-upload-status"]')?.textContent`), /wasn’t shared.*didn’t pass security checks/i, "a security rejection confirms the file was not shared");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`), false, "a rejected file is not offered as a blind retry");
    await chooseFile("pending-note.txt", "text/plain", "synthetic note");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`); attempt++) await wait(25);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="chat-attachment-retry"]')?.textContent`), 'Retry same file', 'the retry names the exact file attempt');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="chat-attachment-upload-status"]')?.textContent`), /File check in progress/i, "an idempotent in-flight duplicate is shown as pending");
    await client.evaluate(`document.querySelector('[data-testid="chat-attachment-retry"]').click()`);
    for (let attempt = 0; attempt < 100 && await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-upload-status"]')`); attempt++) await wait(25);
    const attachmentRequests = await client.evaluate(`window.__attachmentRequests`);
    assert.equal(attachmentRequests.length, 5, "retry recovery performs bounded intentional requests only");
    assert.equal(new URL(attachmentRequests[3]).searchParams.get('key'), new URL(attachmentRequests[4]).searchParams.get('key'), "pending checks retry with the same request key");
    await client.evaluate(`window.__attachmentResponses=[403,200]`);
    await chooseFile("uncertain-note.txt", "text/plain", "uncertain synthetic note");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`); attempt++) await wait(25);
    const genericErrorCopy = await client.evaluate(`document.querySelector('[data-testid="chat-attachment-upload-status"]').textContent`);
    assert.match(genericErrorCopy, /file sharing couldn’t be confirmed/i, "A generic server error cannot prove publication failed");
    assert.doesNotMatch(genericErrorCopy, /file wasn’t shared|didn’t pass/i);
    const uncertainFirst = await client.evaluate(`window.__attachmentRequests.at(-1)`);
    await client.evaluate(`document.querySelector('[data-testid="chat-attachment-retry"]').click()`);
    for (let attempt = 0; attempt < 100 && await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-upload-status"]')`); attempt++) await wait(25);
    const uncertainRetry = await client.evaluate(`window.__attachmentRequests.at(-1)`);
    assert.equal(new URL(uncertainFirst).searchParams.get('key'), new URL(uncertainRetry).searchParams.get('key'), "A generic server error retains the same authoritative upload identity");
    await client.evaluate(`window.__attachmentResponses=[{status:200,body:{}}];window.__receiptResults=[null,{messageId:'published-existing-message'}]`);
    await chooseFile("receipt-note.txt", "text/plain", "synthetic note with an unconfirmed response");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-check-receipt"]')`); attempt++) await wait(25);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="chat-attachment-upload-status"]').textContent`), /file sharing couldn’t be confirmed/i, "A success status without a structured confirmation can still be checked");
    const receiptUrl = await client.evaluate(`window.__attachmentRequests.at(-1)`);
    const beforeReceipt = await client.evaluate(`window.__attachmentRequests.length`);
    await client.evaluate(`document.querySelector('[data-testid="chat-attachment-check-receipt"]').click()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('[data-testid="chat-attachment-receipt-result"]')?.textContent.includes('hasn’t been confirmed')`); attempt++) await wait(25);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="chat-attachment-receipt-result"]').textContent`), /hasn’t been confirmed/i);
    await client.evaluate(`(()=>{window.__holdReceiptCheck=true;const button=document.querySelector('[data-testid="chat-attachment-check-receipt"]');button.focus();button.click()})()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!window.__releaseReceiptCheck`); attempt++) await wait(25);
    const composerFocused = await client.evaluate(`(()=>{const composer=document.querySelector('textarea[aria-label="Message"]');composer.focus();return document.activeElement===composer;})()`);
    assert.equal(composerFocused, true, "The renter can move to the message composer while the receipt check is in progress");
    await client.evaluate(`window.__releaseReceiptCheck()`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('[data-testid="chat-attachment-receipt-result"]')?.textContent.includes('File shared')`); attempt++) await wait(25);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="chat-attachment-receipt-result"]').textContent`), "File shared in this conversation.");
    assert.equal(await client.evaluate(`window.__attachmentRequests.length`), beforeReceipt, "Receipt recovery never uploads the file again");
    assert.equal(await client.evaluate(`document.activeElement?.matches('textarea[aria-label="Message"]')`), true, "A completed receipt preserves focus when the renter has moved to the composer");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`), false, "A confirmed file no longer offers the upload retry");
    const receiptCalls = await client.evaluate(`window.__receiptCalls`);
    assert.equal(receiptCalls.length, 2);
    for (const call of receiptCalls) assert.deepEqual(call, {
      token: "synthetic-renter-session", bookingId: "booking-renter", admin: false, requestKey: new URL(receiptUrl).searchParams.get('key'),
    }, "Receipt checks keep the exact authenticated rental upload scope");
    await client.evaluate(`window.__attachmentResponses=[403]`);
    await chooseFile("stop-retry.txt", "text/plain", "uncertain second note");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`); attempt++) await wait(25);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="chat-attachment-upload-status"]').textContent`), /Stopping retries won’t remove a file already shared/i);
    const beforeStop = await client.evaluate(`window.__attachmentRequests.length`);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Stop retrying').click()`); await wait(30);
    assert.equal(await client.evaluate(`window.__attachmentRequests.length`), beforeStop, 'Stopping retries does not send or delete an attachment');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`), false, 'The local retry candidate is dismissed');
    await client.evaluate(`window.__attachmentRequests=[]`);
    await client.evaluate(`window.__attachmentResponses=[{status:409,body:{code:'published_upload_mismatch'}},200]`);
    await chooseFile("renamed-note.txt", "text/plain", "another synthetic note");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('[data-testid="chat-attachment-upload-status"]')?.textContent.includes('Check the chat')`); attempt++) await wait(25);
    assert.equal(await client.evaluate(`window.__attachmentRequests.length`), 1, "a mismatch never resends automatically");
    await client.evaluate(`document.querySelector('[data-testid="chat-attachment-retry"]').click()`);
    for (let attempt = 0; attempt < 100 && await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-upload-status"]')`); attempt++) await wait(25);
    const mismatchRequests = await client.evaluate(`window.__attachmentRequests.slice(0,2)`);
    assert.equal(mismatchRequests.length, 2);
    assert.notEqual(new URL(mismatchRequests[0]).searchParams.get('key'), new URL(mismatchRequests[1]).searchParams.get('key'), "explicit retry after a proven mismatch gets a new key");
    await client.evaluate(`window.__attachmentResponses=[410]`);
    await chooseFile("expired-note.txt", "text/plain", "synthetic note");
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.body.innerText.includes("attachment retention period has ended")`); attempt++) await wait(25);
    assert.equal(await client.evaluate(`document.body.innerText.includes("Please contact the team in account support instead.")`), true, "an expired rental explains where to send the file instead");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`), false, "an expired retention window is not presented as a retryable upload");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-upload-status"]')`), false, "an expired upload does not remain stuck showing a security check");
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth>innerWidth`), false, "attachment status and retry controls fit a phone screen");
    fs.writeFileSync("/tmp/dbc-renter-chat-attachment-390.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    assert.equal(await client.evaluate(`document.documentElement.scrollWidth>innerWidth`), false, "attachment status and retry controls fit desktop width");
    fs.writeFileSync("/tmp/dbc-renter-chat-attachment-desktop.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?admin=1` }); await wait(200);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.body.innerText.includes('Damage & late-fee collections')`); attempt++) await wait(50);
    const adminText = await client.evaluate("document.body.innerText");
    for (const text of ["Start a damage or late-fee claim", "Refund this card payment", "Check payment status", "Find the existing Stripe payment", "Download claim evidence and consent"]) assert(adminText.includes(text), `admin positive control renders ${text}`);
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?admin-chat=1&active=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-testid="admin-renter-action-choice"]')`); attempt++) await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-renter-action-choice"]')`), true, "The linked admin rental conversation renders its request-card picker");
    const availableOptions = await client.evaluate(`Array.from(document.querySelector('[data-testid="admin-renter-action-choice"]').options).map(option=>option.value)`);
    assert.deepEqual(availableOptions, ["", "handover:return", "refund"], "The admin picker only offers eligible requests");
    assert.equal(await client.evaluate(`document.querySelector('[data-message-id="owner-stale-item-request"] [data-testid="admin-renter-action-receipt"]').textContent.includes("Request card sent to renter")`), true, "Staff can see the persisted card receipt after eligibility changes");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-renter-action-receipt"] button')`), false, "The admin receipt never exposes a renter action");
    await client.evaluate(`(()=>{const composer=document.querySelector('[data-testid="admin-renter-action-composer"]');composer.open=true;const select=composer.querySelector('select');select.value='handover:return';select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="admin-renter-action-composer"]').scrollIntoView({block:'end'})`);
    await wait(100);
    fs.writeFileSync("/tmp/dbc-owner-card-admin-desktop.png", Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    await client.evaluate(`document.querySelector('[data-testid="admin-renter-action-send"]').click()`); await wait(100);
    const actionCalls = await client.evaluate(`window.__mutationCalls.filter(call=>['rentalChat.beginSendAttempt','rentalChat.sendOwner'].includes(call.ref))`);
    assert.deepEqual(actionCalls.map(call=>call.ref), ["rentalChat.beginSendAttempt", "rentalChat.sendOwner"], "Sending an eligible card uses the two existing recoverable calls");
    assert(actionCalls.every(call=>call.args.bookingId==="booking-renter" && call.args.renterAction?.kind==="handover" && call.args.renterAction?.handoverKind==="return"), "Both calls keep exact booking and action scope");
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?stale-owner-card=1&active=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-message-id="owner-stale-item-request"] [data-testid="owner-renter-action"]')`); attempt++) await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-message-id="owner-stale-item-request"] [data-testid="owner-renter-action"]')?.textContent || ''`), /currently unavailable/i, "The renter sees that a previously delivered item card no longer applies");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="owner-stale-item-request"] [data-testid="owner-renter-action-open"]')`), false, "The stale card never opens a dead-end request form");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-renter-action-composer"]')`), false, "The renter cannot see the admin composer");
    await client.evaluate(`document.querySelector('[data-message-id="owner-stale-item-request"]').scrollIntoView({block:'center'})`);
    await wait(100);
    fs.writeFileSync("/tmp/dbc-owner-card-unavailable-390.png", Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    console.log("PASS synthetic browser role separation: renter chat, verification route, renter card approval/dispute, and admin-only payment controls.");
  } finally {
    if (client) client.close();
    if (browser && browser.exitCode === null) { const done = new Promise(resolve => browser.once("exit", resolve)); browser.kill(); await done; }
    if (server) await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

async function backendRoleCheck() {
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-account-role-convex-"));
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, CONVEX_AGENT_MODE: "anonymous", XDG_CONFIG_HOME: path.join(workspace, "config") };
  const cli = path.join(root, "node_modules/.bin/convex");
  let child;
  try {
    for (const name of ["convex", "shared", "src/lib"]) fs.cpSync(path.join(root, name), path.join(workspace, name), { recursive: true });
    fs.mkdirSync(path.join(workspace, "src/components/admin"), {recursive:true});
    fs.copyFileSync(path.join(root, "src/components/admin/accountControlSearch.ts"), path.join(workspace, "src/components/admin/accountControlSearch.ts"));
    for (const name of ["package.json", "tsconfig.json"]) fs.copyFileSync(path.join(root, name), path.join(workspace, name));
    fs.symlinkSync(path.join(root, "node_modules"), path.join(workspace, "node_modules"), "dir");
    fs.writeFileSync(path.join(workspace, "convex/role_security_fixture.ts"), `
      import { mutation, query } from './_generated/server'; import { v } from 'convex/values';
      export const seed = mutation({args:{},handler:async ctx=>{
        const now=Date.now(), email='renter@example.invalid';
        const renter=await ctx.db.insert('accounts',{email,createdAt:now});
        const other=await ctx.db.insert('accounts',{email:'other@example.invalid',createdAt:now});
        const token='synthetic-renter-session'; await ctx.db.insert('sessions',{token,accountId:renter,createdAt:now,expiresAt:now+3600000});
        const fields={status:'confirmed',guestEmail:email,lineItems:[],fulfilment:'pickup',deliveryFee:0,subtotal:0,discount:0,depositAmount:0,total:0,currency:'GBP'};
        const ownedBooking=await ctx.db.insert('bookings',{...fields,accountId:renter,securityPolicyVersion:'2026-11-immediate-claim-v2',savedCardLimit:100,savedCardStatus:'saved',savedCardChargePaidPence:1200,savedCardChargeReservedPence:0});
        const otherBooking=await ctx.db.insert('bookings',{...fields,accountId:other,guestEmail:'other@example.invalid'});
        const requestMessage=await ctx.db.insert('messages',{accountId:renter,bookingId:ownedBooking,sender:'renter',text:'Please move my rental by one day.',at:now});
        const renterRequest=await ctx.db.insert('rental_change_requests',{requestId:'synthetic-date-request-01',accountId:renter,bookingId:ownedBooking,kind:'dates',detail:'Move my rental by one day.',messageId:requestMessage,createdAt:now,status:'pending'});
        const archiveId=await ctx.db.insert('verification_archives',{bookingId:ownedBooking,accountId:renter,sessionId:'synthetic-session',email,status:'complete',attempts:0,dueAt:now,createdAt:now});
        const ownCharge=await ctx.db.insert('rental_security_charges',{bookingId:ownedBooking,accountId:renter,requestId:'synthetic-own-charge',kind:'damage',amountPence:1200,reason:'Synthetic own renter fixture',customerId:'cus_synthetic',paymentMethodId:'pm_synthetic',consentSnapshot:'synthetic',state:'paid',createdAt:now,updatedAt:now,paidPence:1200,attemptedAt:now,intentId:'pi_synthetic_own',receiptNoticeAt:now,refundReceipt:{paymentIntentId:'pi_synthetic_own',amountPence:1200,attemptedAt:now,approvalRequestId:'apreq_synthetic',approvalUrl:'https://dashboard.stripe.com/settings/approvals/requests/apreq_synthetic',status:'awaiting_approval'}});
        const charge=await ctx.db.insert('rental_security_charges',{bookingId:otherBooking,accountId:other,requestId:'synthetic-charge-request',kind:'damage',amountPence:1200,reason:'Synthetic fixture only',customerId:'cus_synthetic',paymentMethodId:'pm_synthetic',consentSnapshot:'synthetic',state:'paid',createdAt:now,updatedAt:now,paidPence:1200,attemptedAt:now,intentId:'pi_synthetic'});
        return {renter,other,token,ownedBooking,otherBooking,renterRequest,archiveId,ownCharge,charge};
      }});
      export const inspect = query({args:{accountId:v.id('accounts')},handler:async(ctx,{accountId})=>{const a=await ctx.db.get(accountId);return {blocked:!!a?.blockedAt,notes:await ctx.db.query('account_admin_notes').withIndex('by_account',q=>q.eq('accountId',accountId)).collect()};}});
      export const inspectControls = query({args:{accountId:v.id('accounts')},handler:async(ctx,{accountId})=>{const a=await ctx.db.get(accountId);const credits=await ctx.db.query('credits').collect(),issues=await ctx.db.query('credit_issues').collect();return {rentalTier:a?.adminMembershipTier??null,encoreTier:a?.adminEncoreLevel??null,credits:credits.filter(row=>String(row.accountId)===String(accountId)).length,creditIssues:issues.filter(row=>String(row.accountId)===String(accountId)).length};}});
      export const inspectRequest = query({args:{id:v.id('rental_change_requests')},handler:async(ctx,{id})=>{const row=await ctx.db.get(id);return {status:row?.status,execution:row?.execution??null};}});
    `);
    child = spawn(cli, ["dev", "--typecheck", "disable", "--codegen", "disable", "--tail-logs", "disable"], { cwd: workspace, env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "", exited = false; child.stdout.on("data", data => { output += data; }); child.stderr.on("data", data => { output += data; }); child.on("exit", () => { exited = true; });
    for (let attempt = 0; attempt < 180 && !output.includes("Convex functions ready!") && !exited; attempt++) await wait(1000);
    assert(output.includes("Convex functions ready!"), `isolated local Convex starts: ${output.slice(-1000)}`);
    const endpoint = output.match(/http:\/\/127\.0\.0\.1:(\d+)/)?.[0];
    assert(endpoint && output.includes("[Local]"), "test refuses any non-loopback Convex deployment");
    const localConfig = fs.readFileSync(path.join(workspace, ".env.local"), "utf8"); assert(localConfig.includes(endpoint) && /CONVEX_DEPLOYMENT=anonymous:/.test(localConfig), "Convex config is isolated anonymous localhost");
    const adminToken = crypto.randomBytes(32).toString("hex"); execFileSync(cli, ["env", "set", "ADMIN_TOKEN", adminToken], { cwd: workspace, env, stdio: "pipe" });
    const client = new ConvexHttpClient(endpoint); const ref = name => makeFunctionReference(name);
    const fixture = await client.mutation(ref("role_security_fixture:seed"), {});
    assert.equal(await client.query(ref("accountAdmin:directoryAccess"), {token:adminToken}), true, "admin positive control is authorized");
    assert.equal(await client.query(ref("accountAdmin:detail"), {token:adminToken,accountId:fixture.renter}) !== null, true, "admin positive control can read its account panel");
    const renterToken = fixture.token;
    assert.equal(await client.query(ref("accountAdmin:directoryAccess"), {token:renterToken}), false, "renter session cannot enter the customer directory");
    await assert.rejects(client.query(ref("accountAdmin:detail"), {token:renterToken,accountId:fixture.renter}), "renter session cannot read admin account detail/notes");
    await assert.rejects(client.mutation(ref("accountAdmin:addNote"), {token:renterToken,accountId:fixture.renter,text:'forged internal note'}), "renter session cannot create an admin note");
    await assert.rejects(client.mutation(ref("accountAdmin:setBlocked"), {token:renterToken,accountId:fixture.renter,blocked:true,reason:'forged restriction',expected:{blockedAt:null,noticeId:null,reason:'',revision:0}}), "renter session cannot restrict an account");
    await assert.rejects(client.mutation(ref("accountAdmin:setRentalAccess"), {token:renterToken,accountId:fixture.renter,level:'pro',expectedLevel:'automatic',encoreLevel:3,expectedEncoreLevel:'automatic',reason:'forged membership change'}), "renter session cannot change membership or Encore access");
    await assert.rejects(client.mutation(ref("rentalRequests:review"), {token:renterToken,bookingId:fixture.ownedBooking,id:fixture.renterRequest,decision:'approved',note:'Forged approval attempt'}), "renter can submit requests but cannot approve one");
    await assert.rejects(client.action(ref("rentalRequests:approveAndApply"), {token:renterToken,bookingId:fixture.ownedBooking,id:fixture.renterRequest,note:'Forged direct apply attempt'}), "renter cannot execute or admin-approve a pending request");
    assert.deepEqual(await client.query(ref("role_security_fixture:inspectRequest"), {id:fixture.renterRequest}), {status:'pending',execution:null}, "forged approval/apply attempts leave the renter request pending and unapplied");
    await assert.rejects(client.mutation(ref("accountCredits:grantAdmin"), {token:renterToken,accountId:fixture.renter,amount:12.5,requestId:'renter-forged-credit-0001',expectedRevision:0,reason:'forged credit grant'}), "renter session cannot grant account credit");
    await assert.rejects(client.query(ref("accountCredits:adminHistory"), {token:renterToken,accountId:fixture.renter}), "renter session cannot read admin credit history");
    await assert.rejects(client.action(ref("checkout:adminBillingPortal"), {token:renterToken,accountId:fixture.renter}), "renter session cannot open the Stripe billing portal");
    await assert.rejects(client.action(ref("checkout:adminRefreshMembership"), {token:renterToken,accountId:fixture.renter}), "renter session cannot refresh Stripe membership");
    await assert.rejects(client.action(ref("rentalDelivery:createQuote"), {token:renterToken,bookingId:fixture.ownedBooking,requestId:'renter-forged-delivery-0001',deliveryLegs:'one_way',deliveryAddress:'10 Downing Street, London SW1A 2AA'}), "renter session cannot create an admin delivery quote");
    assert.deepEqual(await client.query(ref("role_security_fixture:inspect"), {accountId:fixture.renter}), {blocked:false,notes:[]}, "forged restriction and note attempts made no changes");
    assert.deepEqual(await client.query(ref("role_security_fixture:inspectControls"), {accountId:fixture.renter}), {rentalTier:null,encoreTier:null,credits:0,creditIssues:0}, "forged membership, credit and payment-console attempts made no account or balance changes");
    assert.deepEqual(await client.query(ref("accountAdmin:possibleRestrictedIdentityMatches"), {token:renterToken,bookingId:fixture.ownedBooking}), {matches:[],more:false}, "renter token receives no restricted-account match data");
    assert.deepEqual(await client.query(ref("accountAdmin:possibleRestrictedIdentityMatchesForAccount"), {token:renterToken,accountId:fixture.renter}), {matches:[],more:false}, "renter token receives no account-level restricted-identity match data");
    await assert.rejects(client.query(ref("verificationArchive:accountDocuments"), {token:renterToken,accountId:fixture.renter}), "renter session cannot list archived IDs");
    await assert.rejects(client.mutation(ref("verificationArchive:retry"), {token:renterToken,archiveId:fixture.archiveId}), "renter session cannot invoke archive retry mutation");
    await assert.rejects(client.action(ref("didit:adminReview"), {token:renterToken,bookingId:fixture.ownedBooking,decision:'approve',note:'Forged renter approval attempt',requestId:'renter-forged-review-0001'}), "renter cannot approve a Didit verification case");
    await assert.rejects(client.mutation(ref("securityChargeState:prepare"), {token:renterToken,bookingId:fixture.ownedBooking,requestId:'synthetic-forged-claim-1234',kind:'damage',amount:12,reason:'forged itemised claim from renter'}), "renter session cannot create an admin assessment");
    const ownPaymentView=await client.query(ref("securityChargeState:list"),{token:renterToken,bookingId:fixture.ownedBooking});
    assert.equal(ownPaymentView.rows[0].refundApprovalUrl,undefined,"renter's own payment history omits the private Stripe approval URL");
    assert.equal(ownPaymentView.rows[0].receiptNoticeAt,undefined,"renter's own payment history omits admin email operational metadata");
    const adminPaymentView=await client.query(ref("securityChargeState:list"),{token:adminToken,bookingId:fixture.ownedBooking,admin:true});
    assert.equal(adminPaymentView.rows[0].refundApprovalUrl,'https://dashboard.stripe.com/settings/approvals/requests/apreq_synthetic',"admin payment view retains its Stripe approval link");
    assert.equal(await client.query(ref("securityChargeState:list"), {token:renterToken,bookingId:fixture.otherBooking,admin:true}), null, "renter cannot request admin payment projection");
    await assert.rejects(client.query(ref("securityChargeState:list"), {token:renterToken,bookingId:fixture.otherBooking}), "renter cannot read another account's payment history");
    assert.equal(await client.query(ref("rentalChat:messages"), {token:renterToken,bookingId:fixture.otherBooking,admin:true,paginationOpts:{numItems:10,cursor:null}}), null, "renter token cannot impersonate admin chat access");
    await assert.rejects(client.query(ref("rentalChat:messages"), {token:renterToken,bookingId:fixture.otherBooking,paginationOpts:{numItems:10,cursor:null}}), "renter cannot read another account's conversation");
    for (const [name,args] of [
      ["securityCharges:collect",{token:renterToken,id:fixture.charge}],
      ["securityCharges:refundPayment",{token:renterToken,id:fixture.charge,reason:'forged refund'}],
      ["securityCharges:reconcileReference",{token:renterToken,id:fixture.charge,paymentIntentId:'pi_synthetic'}],
    ]) await assert.rejects(client.action(ref(name),args), `renter session cannot call ${name}`);
    const final = await client.query(ref("role_security_fixture:inspect"), {accountId:fixture.renter}); assert.deepEqual(final,{blocked:false,notes:[]},"all denied admin attempts left synthetic account unchanged");
    console.log("PASS isolated Convex renter-token denials and field filtering: account detail/notes/restriction, membership and Encore changes, credit grants/history, Stripe portal/refresh, delivery quotes, identity matches, archived documents, cross-account rental/chat/payment reads, Stripe approval metadata, assessment, collection, refund and reconciliation. Synthetic localhost only.");
  } finally {
    if (child?.pid) {
      try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
      for (let attempt=0;attempt<50&&child.exitCode===null&&child.signalCode===null;attempt++) await wait(100);
      try { process.kill(-child.pid,"SIGKILL"); } catch (error) { if(error.code!=="ESRCH") throw error; }
    }
    fs.rmSync(workspace,{recursive:true,force:true});
  }
}

(async()=>{await browserRoleCheck();await backendRoleCheck();})().catch(error=>{console.error(error);process.exitCode=1;});
