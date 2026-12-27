const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const postcss = require("postcss");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const accountPage = fs.readFileSync(path.resolve(__dirname, "../src/app/account/page.tsx"), "utf8");
const messagesWrapper = accountPage.match(/<div className="([^"]*)" id="renter-chat">/);
assert(messagesWrapper, "The fixture uses the account Messages wrapper classes");

const camera = process.env.DBC_RENTER_LOCAL_IMAGES === '1' ? '/fixture-kit-request-camera.jpg' : "https://pub-761e4d18b3b84542809dddc11936a8df.r2.dev/listings/1011153/0.jpg";
const lens = process.env.DBC_RENTER_LOCAL_IMAGES === '1' ? '/fixture-extension-lens.jpg' : "https://hygglo.imgix.net/fat-llama/products/gmaster-lens-sony-2470mm-f28-21919134.jpeg?cs=strip&fm=pjpg&q=70";
const entry = `import React from 'react';
import {createRoot} from 'react-dom/client';
import {RenterChat} from './src/components/RenterChat';
import {LateExtensionOffer,RentalConversation} from './src/components/rentals/RentalConversation';
import {GafferCatalogueCards} from './src/components/rentals/GafferCatalogueCards';
const root=createRoot(document.getElementById('root'));
const query=new URLSearchParams(location.search);
if(query.has('verification-visual'))Date.now=()=>Date.UTC(2030,0,1);
const ownerConversation=query.get('attachment-recovery')==='owner'||query.get('list-actions')==='owner';
const render=(focus,revision)=>root.render(<><div className="renter-page"><div id="renter-chat" className={${JSON.stringify(messagesWrapper[1])}}><RenterChat focusBookingId={focus} focusRevision={revision}/></div></div>{query.has('link-audit')&&<div data-testid="admin-offer-fixture" hidden><LateExtensionOffer token="admin" admin meta={{requestId:'request-late',fingerprint:'a'.repeat(64),amount:27,latePence:1500,extensionPence:1200,discountPence:0,targetEnd:Date.UTC(2030,0,5),returnTime:'17:00',items:[{title:'Sony FX3 camera',qty:1,imageSources:[]}]}}/></div>}</>);
window.__setFocus=render;
if(query.has('standalone-catalogue'))root.render(<main><GafferCatalogueCards items={query.has('many-listings') ? Array.from({length:6},(_,i)=>({listingId:'fixture-'+i,slug:'fixture-'+i,title:'Fixture gear '+(i+1)})) : [{listingId:'fixture-camera',slug:'sony-fx3',title:'Sony FX3 camera'}]} token="synthetic-renter" bookingId="booking-camera" messageId="catalogue-standalone" /></main>);
else if(ownerConversation)root.render(<RentalConversation token="synthetic-owner" accountId="synthetic-renter-account" admin title="Owner chat"/>);
else render(query.has('kit-request-card')||query.has('later-pickup')||query.has('direct-old')||query.has('renter-action')||query.has('delivery-recovery')||query.has('exchange-layout')||query.has('credit-layout')||query.has('review-layout')||query.has('handover-gate')||query.has('verification-rejected')||query.has('verification-history-only')||query.has('verification-window-closed')||query.has('verification-window-closed-input')||query.has('verification-needs-input')||query.has('verification-visual')||query.has('board06')||query.has('link-audit')||query.has('stored-extension')||query.has('rental-locked')||query.has('cancel-progress')?'booking-camera':'general');`;

(async () => {
  const root = path.resolve(__dirname, "..");
  const globalCss = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const aliases = new Set([
    "./account/AccountProvider", "next/image", "./RentalAdditionApproval", "./RentalPricePanel", "./SavedCardCharges", "./ChatIdentity", "./RentalCreditOffer", "@/components/account/BookingReview", "./RentalVerificationSummary", "./RentalDeliveryQuoteApproval", "./AttachmentAdminControls", "./RentalSwapApproval", "./RentalRequestHistory", "./HumanHandoffOffer", "./GafferExtensionOfferCard", "convex/react", "@cvx/_generated/api",
  ]);
  if (process.env.DBC_EXTENSION_UNAVAILABLE_ONLY === '1' || process.env.DBC_STORED_EXTENSION_ONLY === '1' || process.env.DBC_EXTENSION_ESTIMATE_LAYOUT_ONLY === '1' || process.env.DBC_MALFORMED_EXTENSION_ONLY === '1') aliases.delete('./GafferExtensionOfferCard');
  aliases.delete('./HumanHandoffOffer');
  if (process.env.DBC_REQUEST_HISTORY_READ_ONLY === '1') aliases.delete('./RentalRequestHistory');
  if (process.env.DBC_PRICE_READ_RETRY_ONLY === '1') aliases.delete('./RentalPricePanel');
  if (process.env.DBC_VERIFY_SUMMARY_READ_ONLY === '1') aliases.delete('./RentalVerificationSummary');
  if (process.env.DBC_CARD_CLAIM_READ_RETRY_ONLY === '1') aliases.delete('./SavedCardCharges');
  if (process.env.DBC_RENTER_PRICE_CARD_ONLY === '1') aliases.delete('./RentalPricePanel');
  if (process.env.DBC_SWAP_READ_RETRY_ONLY === '1') aliases.delete('./RentalSwapApproval');
  if (process.env.DBC_ADDITION_READ_RETRY_ONLY === '1' || process.env.DBC_RENTER_ADDITION_NATIVE_ONLY === '1') aliases.delete('./RentalAdditionApproval');
  if (process.env.DBC_EQUIPMENT_STALLED_READ_ONLY === '1') {
    aliases.delete('./RentalSwapApproval');
    aliases.delete('./RentalAdditionApproval');
  }
  if (process.env.DBC_DELIVERY_RECOVERY_ONLY === '1' || process.env.DBC_LINKED_DELIVERY_QUOTE_ONLY === '1') aliases.delete('./RentalDeliveryQuoteApproval');
  if (process.env.DBC_CREDIT_LAYOUT_ONLY === '1') aliases.delete('./RentalCreditOffer');
  if (process.env.DBC_REVIEW_LAYOUT_ONLY === '1' || process.env.DBC_REVIEW_READ_RETRY_ONLY === '1' || process.env.DBC_REVIEW_SUBMISSION_RECOVERY_ONLY === '1' || process.env.DBC_REVIEW_COMMENT_REQUIREMENT_ONLY === '1') aliases.delete('@/components/account/BookingReview');
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", jsx: "automatic", loader: { ".css": "local-css" },
    define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_CONVEX_URL": '"https://fixture.invalid"', "process.env.NEXT_PUBLIC_CONVEX_SITE_URL": '"."', "process.env": "{}" },
    plugins: [{ name: "synthetic-renter-chat", setup(build) {
      build.onResolve({ filter: /.*/ }, args => aliases.has(args.path) ? { path: args.path, namespace: "renter-fixture" } : null);
      build.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path, { paths: [root] }) }));
      build.onLoad({ filter: /.*/, namespace: "renter-fixture" }, args => {
        if (args.path === "./account/AccountProvider") return { loader: "js", contents: `export const useAccount=()=>({token:window.__fixtureToken??'synthetic-renter',signOut:async()=>{if(window.__signOutMode==='fail')throw Error('Synthetic sign-out failure');if(window.__signOutMode==='superseded')return false;if(window.__signOutMode==='pending')return await new Promise(resolve=>window.__finishSignOut=resolve);return true;},me:{_id:'synthetic-renter-account',idVerified:new URLSearchParams(location.search).get('verification-visual')?.startsWith('approved')||false,verificationValidUntil:Date.UTC(2030,2,new URLSearchParams(location.search).get('verification-visual')==='approved-unrelated'?27:28)}});` };
        if (args.path === "next/image") return { loader: "jsx", contents: `export default function Image({src,alt,className,...props}){return <img src={src} alt={alt||''} className={className} {...props}/>} ` };
        if (args.path === "./ChatIdentity") return { loader: "jsx", contents: `import React from'react';export function GafferIcon({className}){return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M5 12h14M12 5v14M7 7l10 10M17 7 7 17"/></svg>}export function ChatAvatar({sender,name,photo}){return <span data-testid="chat-avatar" role="img" aria-label={name||sender} style={{display:'grid',placeItems:'center',width:38,height:38,borderRadius:'50%',flex:'0 0 38px',background:'#252b29',color:'#d9bd9d',overflow:'hidden'}}>{photo?<img src={photo} alt=""/>:sender==='bot'?<GafferIcon className="h-6 w-6"/>:(name||'R').slice(0,1)}</span>}` };
      if (args.path === "convex/react" && process.env.DBC_CATALOGUE_QUANTITY_ONLY === '1') return { loader:"js", contents:`import {useSyncExternalStore} from 'react';export const useQuery=(ref,args)=>{const selection=useSyncExternalStore(cb=>{window.addEventListener('fixture-selection',cb);return()=>window.removeEventListener('fixture-selection',cb)},()=>window.__selection??(window.__selection={revision:0,lines:[]}),()=>null);return args==='skip'?undefined:String(ref)==='gafferSelection.read'?selection:window.__query(String(ref),args)};export const useConvex=()=>({query:async(ref,args)=>window.__query(String(ref),args)});export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,request])=>[key,window.__query(String(request.query),request.args)]));export const usePaginatedQuery=(ref,args)=>window.__pages(String(ref),args);export const usePaginatedQuery_experimental=({query,args})=>{try{const result=usePaginatedQuery(query,args);const first=result.status==='LoadingFirstPage';return {data:first?undefined:result.results,status:first||result.status==='LoadingMore'?'pending':'success',canLoadMore:result.status==='CanLoadMore',loadMore:result.loadMore}}catch(error){return{data:[],status:'error',canLoadMore:false,loadMore:()=>{},error}}};const mutations=new Map();const actions=new Map();export const useMutation=ref=>{const key=String(ref);if(!mutations.has(key))mutations.set(key,async args=>{window.__mutations.push({ref:key,args});if(String(ref)==='gafferSelection.select'){if(window.__failSelection||args.expectedRevision!==window.__selection.revision)throw Error('stale');const lines=window.__selection.lines.filter(line=>line.listingId!==args.listingId);if(args.qty)lines.push({listingId:args.listingId,messageId:args.messageId,qty:args.qty});window.__selection={revision:args.expectedRevision+1,lines};window.dispatchEvent(new Event('fixture-selection'));return window.__selection}if(key==='rentalRequests.submit')return {ok:true,messageId:'fixture-request-message'};return {ok:true}});return mutations.get(key)};export const useAction=ref=>{const key=String(ref);if(!actions.has(key))actions.set(key,async args=>{window.__actions.push({ref:key,args});return String(ref)==='gafferSelection.quote'?{subtotal:100,discount:0,sameDayFee:0,security:0,securityPolicyVersion:'2026-11-immediate-claim-v3',holdAmount:0,savedCardLimit:250,total:100,cartPath:'/cart/quote/'+'Z'.repeat(43)}:true});return actions.get(key)};` };
        if (args.path === "convex/react") return { loader: "js", contents: `export const useQuery=(ref,args)=>args==='skip'?undefined:window.__query(String(ref),args);export const useQueries=queries=>Object.fromEntries(Object.entries(queries).map(([key,request])=>[key,window.__query(String(request.query),request.args)]));export const useConvex=()=>({query:async(ref,args)=>window.__query(String(ref),args)});export const usePaginatedQuery=(ref,args)=>window.__pages(String(ref),args);export const usePaginatedQuery_experimental=({query,args})=>{try{const result=usePaginatedQuery(query,args);const first=result.status==='LoadingFirstPage';return {data:first?undefined:result.results,status:first||result.status==='LoadingMore'?'pending':'success',canLoadMore:result.status==='CanLoadMore',loadMore:result.loadMore}}catch(error){return{data:[],status:'error',canLoadMore:false,loadMore:()=>{},error}}};export const useMutation=ref=>async args=>{if(String(ref)==='rentalChat.beginSendAttempt'){window.__sendAttempt??={state:'pending',requestId:args.proposedRequestId,textDigest:args.textDigest};if(window.__holdComposerReservation)await new Promise(resolve=>window.__releaseComposerReservation=resolve);return window.__sendAttempt}if(String(ref)==='rentalChat.reconcileScopeSendAttempt'){if(window.__holdComposerCheck)await new Promise(resolve=>window.__releaseComposerCheck=resolve);window.__sendAttempt=null;return {state:'abandoned'}}if(String(ref)==='rentalChat.ackSendAttempt'){window.__sendAttempt=null;return {cleared:true}}if(window.__failSend&&String(ref)==='chat.send')throw new Error('Uncaught Error: [CONVEX M(chat.send)] private provider token trace');if(window.__failCancel&&String(ref)==='rentalRequests.submit')throw Object.assign(new Error('Fixture server error'),{data:{code:'CANCELLATION_OPTIONS_CHANGED'}});window.__mutations.push({ref:String(ref),args});if(String(ref)==='chat.send'){if(window.__holdComposerSend)await new Promise(resolve=>window.__releaseComposerSend=resolve);return window.__incompleteComposerSend?{}:{messageId:'fixture-chat-message'}}if(String(ref)==='rentalRequests.requestAdditionReview'){if(!window.__dropEquipmentEnquiryReceipt){window.__dropEquipmentEnquiryReceipt=true;throw Error('Failed to fetch')}return {messageId:'equipment-enquiry-receipt'}}if(String(ref)==='rentalOperations.renterPrepareProposedVerification')return new Promise(resolve=>{window.__finishProposedVerification=resolve});if(String(ref)==='chat.resumeGaffer'&&window.__resumeFail)await new Promise((resolve,reject)=>{window.__finishResume=resolve;window.__rejectResume=reject});if(String(ref)==='chat.requestHuman'&&window.__handoffReceiptIncomplete)return {};if(String(ref)==='chat.requestHuman'&&window.__handoffFail)await new Promise((resolve,reject)=>{window.__finishHandoff=resolve;window.__rejectHandoff=reject});if(String(ref)==='reviews.submitNative'&&location.search.includes('review-layout=lost')){window.__reviewPublished=true;throw new Error('[CONVEX M(reviews.submitNative)] private fixture stack trace')}if(String(ref)==='reviews.submitNative'&&location.search.includes('review-layout=incomplete')&&!window.__retryReviewSubmit)return {};if(String(ref)==='reviews.submitNative'&&location.search.includes('review-layout=failed')&&!window.__retryReviewSubmit)throw new Error('[CONVEX M(reviews.submitNative)] private fixture stack trace');if(window.__failExtensionRequest&&String(ref)==='rentalExtensions.request')throw Error('Failed to fetch');if(window.__fixtureLoseRefundReceipt&&String(ref)==='rentalRequests.submit'&&args.kind==='refund')throw Error('Failed to fetch');if(window.__failReschedule&&String(ref)==='rentalRequests.submit'&&args.kind==='dates')throw Error('Failed to fetch');if(window.__loseCancellationResponse&&String(ref)==='rentalRequests.submit'&&args.kind==='cancel')throw Error('Failed to fetch');if(window.__fixtureLoseDeliveryReceipt&&String(ref)==='rentalRequests.submit'&&args.kind==='delivery')throw Error('Failed to fetch');if(window.__fixtureLoseHandoverReceipt&&String(ref)==='rentalRequests.submit'&&args.kind==='handover')throw Error('Failed to fetch');if(window.__fixtureLoseKitReceipt&&String(ref)==='rentalRequests.submit'&&args.kind==='items')throw Error('Failed to fetch');if(window.__holdRentalRequest&&String(ref)==='rentalRequests.submit')await new Promise(resolve=>window.__releaseRentalRequest=resolve);return String(ref)==='reviews.submitNative'?{ok:true,status:'pending'}:String(ref)==='rentalRequests.submit'?{ok:true,messageId:'fixture-request-message'}:String(ref)==='rentalExtensions.request'?{ok:true,requestId:'fixture-extension'}:{ok:true}};const actions=new Map();export const useAction=ref=>{const key=String(ref);if(!actions.has(key))actions.set(key,async args=>{window.__actions.push({ref:key,args});if(key==='rentalPricePayments.accept')return {paymentReviewRequired:true};if(key==='rentalExtensionPayments.acceptLateAndPay'){if(window.__holdLate)return await new Promise(resolve=>{window.__finishLate=resolve});if(window.__failLate)throw new Error('Failed to fetch');return {url:'https://checkout.stripe.com.evil.example/c/pay/cs_test_fake'}}const params=new URLSearchParams(location.search);return key==='chatAttachments.availability'&&!window.__scannerOffline&&!params.has('scanner-unavailable')&&(params.has('pdf-capability')&&args.includePdfCapability?{pdf:true}:true)});return actions.get(key)};` };
        if (args.path === "@cvx/_generated/api") return { loader: "js", contents: `const path=(a)=>new Proxy({}, {get:(_,b)=>a+'.'+String(b)});export const api=new Proxy({}, {get:(_,a)=>path(String(a))});` };
        if (args.path === "./RentalDeliveryQuoteApproval") return { loader: "jsx", contents: `export function RentalDeliveryQuoteApproval(){return <section data-testid="fixture-delivery-quote-card">Delivery quote</section>}` };
        if (args.path === "./RentalSwapApproval") return { loader: "jsx", contents: `export function RentalSwapApproval(){return <section data-testid="fixture-rental-swap-card">Equipment change</section>}` };
        if (args.path === "./RentalAdditionApproval") return { loader:"js", contents:"export const RentalAdditionApproval=()=>null,RentalAdditionApprovalCard=()=>null,useRentalAdditionRead=()=>({});" };
        const exports = args.path === "./RentalExtensionPanel" ? "RentalExtensionPanel" : args.path === "./RentalCreditOffer" ? "RentalCreditOffer" : args.path === "./GafferExtensionOfferCard" ? "GafferExtensionOfferCard" : args.path === "./HumanHandoffOffer" ? "HumanHandoffOffer" : args.path === "./RentalVerificationSummary" ? "RentalVerificationSummary" : args.path === "./RentalDeliveryQuoteApproval" ? "RentalDeliveryQuoteApproval" : args.path === "./RentalPricePanel" ? "RentalPricePanel" : args.path === "./SavedCardCharges" ? "SavedCardCharges" : args.path === "./RentalRequestHistory" ? "RentalRequestHistory" : args.path === "./RentalSwapApproval" ? "RentalSwapApproval" : args.path === "./AttachmentAdminControls" ? "AttachmentAdminControls" : args.path === "@/components/account/BookingReview" ? "BookingReview" : "";
        if (exports) return { loader: "jsx", contents: `export function ${exports}(){return null}` };
        return { loader: "js", contents: "export {};" };
      });
    }}],
  });
  const css = `${globalCss.css}\n${bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? ""}`;
  const script = bundle.outputFiles.find(file => file.path.endsWith(".js"))?.text;
  assert(script, "Renter chat fixture bundle contains JavaScript");
  const uploadedAttachments = [];
  const publishedAttachments = new Map();
  const receiptDownloads = [];
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    if (url.pathname === "/api/invoice/booking-camera" && url.searchParams.get("phase") === "delivery-receipt") {
      receiptDownloads.push({ authorization:request.headers.authorization, receiptId:url.searchParams.get("receiptId"), query:[...url.searchParams.keys()] });
      if (request.headers.authorization !== "Bearer synthetic-renter" || url.searchParams.get("receiptId") !== "fixture-delivery-receipt") {
        response.statusCode = 403;
        return response.end("Unauthorized");
      }
      response.setHeader("Content-Type","application/pdf");
      return response.end("%PDF-1.4\nFixture delivery receipt");
    }
    if (url.pathname === "/chat-attachment" && request.method === "POST" && url.searchParams.has("key")) {
      const key = url.searchParams.get("key");
      const admin = url.searchParams.get("admin") === "1";
      const account = url.searchParams.get("accountId");
      const booking = url.searchParams.get("bookingId");
      const token = request.headers.authorization;
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const file = {
        bytes: Buffer.concat(chunks).toString("base64"),
        type: request.headers["content-type"],
        name: request.headers["x-chat-filename"],
      };
      const scopedKey = JSON.stringify([admin, account, booking, token, key]);
      const published = publishedAttachments.get(scopedKey);
      uploadedAttachments.push({ key, file, admin, account, booking, token });
      response.setHeader("Content-Type", "application/json");
      if (published && JSON.stringify(published) !== JSON.stringify(file)) {
        response.statusCode = 409;
        return response.end(JSON.stringify({ code: "published_upload_mismatch" }));
      }
      publishedAttachments.set(scopedKey, file);
      return response.end(JSON.stringify({ ok: true }));
    }
    if (/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(request.url)) { response.setHeader("content-type", "font/woff2"); return response.end(fs.readFileSync(path.join(root, "public", request.url))); }
    if (request.url === "/fixture-kit-request-camera.jpg") { response.setHeader("Content-Type","image/jpeg"); return response.end(fs.readFileSync(path.join(root,"scripts/fixtures/listing-photos/sony-fx3-16-35mm-kit.jpg"))); }
    if (request.url === "/fixture-extension-lens.jpg") { response.setHeader("Content-Type","image/jpeg"); return response.end(fs.readFileSync(path.join(root,"scripts/fixtures/listing-photos/sony-24-70mm-lens.jpg"))); }
    if (request.url === "/site-fonts.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync(path.join(root, "src/app/fonts.css"), "utf8")); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(script); }
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><style>
      html,body,#root{width:100%;height:100%;margin:0;background:#101111;color:#f2ede4;font-family:Arial,sans-serif}*{box-sizing:border-box}.shell{height:100dvh;display:flex;flex-direction:column;overflow:hidden}.site-head{height:60px;flex:0 0 60px;display:flex;align-items:center;gap:12px;padding:0 18px;background:#070808;border-bottom:1px solid #292a29;color:#f1e6d7;font-size:13px}.site-head small{color:#a49f97}.renter-page{height:100%;min-height:0;overflow:hidden;padding:0 8px}.renter-page #renter-chat{height:100%;min-height:0;margin:0!important}.renter-page .renterInbox{height:100%;min-height:0}.renter-page .renterInbox .main{min-height:0}
      </style></head><body><div class="shell"><header class="site-head"><strong>DB CINEMA</strong><small>/ My account / Messages</small></header><main style="flex:1;min-height:0;overflow:hidden"><div id="root"></div></main></div><script>
      if(location.search.includes('read-visibility')){window.__fixtureVisibility='hidden';Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.__fixtureVisibility});}window.__mutations=[];window.__actions=[];window.__failSend=new URLSearchParams(location.search).has('send-error');window.__gafferOpen=null;window.__renterRequestOpen=null;window.addEventListener('dbc:open-gaffer-chat',event=>window.__gafferOpen=event.detail);window.addEventListener('dbc:open-renter-request',event=>window.__renterRequestOpen=event.detail);window.addEventListener('dbc:request-renter-notification-status',()=>window.dispatchEvent(new CustomEvent('dbc:renter-notification-status',{detail:{accountId:'synthetic-renter',status:'inactive'}})));
      const camera=${JSON.stringify(camera)},lens=${JSON.stringify(lens)},day=86400000,start=Date.UTC(2030,0,2),end=Date.UTC(2030,0,4);
      const items=[{index:0,listingId:'listing-camera',slug:'sony-fx3',title:'Sony FX3 camera',qty:1,start,end,returnTime:'17:00',heroImage:camera,imageSources:[camera]},{index:1,listingId:'listing-lens',slug:'sony-24-70',title:'Sony 24–70mm lens',qty:1,start,end,returnTime:'17:00',heroImage:lens,imageSources:[lens]}];
      const row={_id:'booking-camera',status:'confirmed',paidConfirmedAt:Date.now()-86400000,verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now()-86400000,verificationArchiveReady:true,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},start,end,items,unreadRenter:2,escalated:false,handoverDetails:{phone:'+44 7933 019849',pickupAddress:'The Grand Building, Trafalgar Square, London WC2N 5EJ',returnAddress:'The Grand Building, Trafalgar Square, London WC2N 5EJ',pickupInstructions:'Please meet outside Waterstones at Trafalgar Square.',fulfilment:'pickup'}};
      if(location.search.includes('handover-directions-distinct'))Object.assign(row.handoverDetails,{
        fulfilment:'delivery',deliveryLegs:'one_way',pickupAddress:'5 Film Street, London',returnAddress:'The Grand Building, Trafalgar Square, London WC2N 5EJ',
        pickupInstructions:'Meet the courier at the studio entrance.',returnInstructions:'Wait outside Waterstones for the team.'
      });
      if(location.search.includes('handover-courier-return'))Object.assign(row.handoverDetails,{
        fulfilment:'delivery',deliveryLegs:'round_trip',pickupAddress:'5 Film Street, London',returnAddress:'5 Film Street, London',
        pickupInstructions:null,returnInstructions:null
      });
      const handoverGateVariant=new URLSearchParams(location.search).get('handover-gate');
      const cancellationBooking=new URLSearchParams(location.search).has('cancel-progress')?{...row,status:'cancelled',handoverDetails:null}:null;
      const handoverGateBooking=handoverGateVariant&&{...row,
        status:handoverGateVariant==='unconfirmed'?'pending_verification':'confirmed',
        paidConfirmedAt:handoverGateVariant==='unpaid'?null:row.paidConfirmedAt,
        idVerifyStatus:handoverGateVariant==='unverified'?'processing':'verified',
        handoverDetails:null};
      const verificationVariant=new URLSearchParams(location.search).get('verification-visual');
      const visionBooking=verificationVariant&&{...row,status:verificationVariant==='approved-paid'?'confirmed':'pending_verification',idVerifyStatus:verificationVariant.startsWith('approved')?'verified':'processing',checkoutPaidAt:verificationVariant==='approved-paid'||verificationVariant.startsWith('paid-start')?Date.UTC(2029,11,28):null,stockReviewPending:verificationVariant==='paid-start-stock-conflict',paidConfirmedAt:verificationVariant==='approved-paid'?Date.UTC(2029,11,28):null,verificationWindowClosed:false,handoverDetails:null,idVerifiedAt:Date.UTC(2029,11,28),verificationReadinessExpiresAt:Date.UTC(2030,2,28)};
      const hideFirstAnswer=new URLSearchParams(location.search).has('without-first-answer');
      const noRequestIntent=new URLSearchParams(location.search).get('renter-action')==='ordinary';
      const firstRenterMessage={_id:'renter-message',sender:'renter',text:noRequestIntent?'Does the camera come with a battery?':'Could I extend the camera and move the return to Friday?',at:Date.UTC(2029,11,28)};
      const deliverySuggestion=new URLSearchParams(location.search).get('delivery-suggestion');
      const actionKind=new URLSearchParams(location.search).get('renter-action');
      const firstGafferAnswer={_id:'gaffer-reply',sender:'bot',text:actionKind==='verification'&&new URLSearchParams(location.search).has('gaffer-link-only')?'[Continue verification](https://verify.didit.me/old-only)':actionKind==='verification'&&new URLSearchParams(location.search).has('gaffer-stale-upload')?'Upload your proof of address now.':actionKind==='verification'?'Check your latest verification here. Please don’t send ID documents in chat.\\n\\n[Open verification](/account/verification/booking-camera)':noRequestIntent?'Yes, it comes with a battery.':'Yes. I can check stock and calculate the extension.',at:Date.UTC(2029,11,28)+60000,...(actionKind&&!noRequestIntent&&(actionKind!=='delivery'||deliverySuggestion)?{meta:{renterAction:{kind:actionKind,...(deliverySuggestion?{suggestedDeliveryLegs:deliverySuggestion}:{}),...(actionKind==='dates'?{suggestedStartDate:new URLSearchParams(location.search).get('date-suggestion')||undefined}:{}),...(actionKind==='handover'?{handoverKind:new URLSearchParams(location.search).get('handover-kind')||'return',suggestedTime:new URLSearchParams(location.search).get('handover-suggestion')||undefined}:{})}}}:{})};
      const ownerDelivery=actionKind==='delivery'?[{_id:'owner-delivery',sender:'owner',text:'You can request a delivery quote for this rental.',at:Date.UTC(2029,11,28)+90000,meta:{renterAction:{kind:'delivery'}}}]:[];
      const firstAnswerOutsidePage=new URLSearchParams(location.search).has('older-first-answer');
      const conversation={notificationScope:'synthetic-renter',notificationPromptMessageId:hideFirstAnswer?null:'gaffer-reply',page:hideFirstAnswer||firstAnswerOutsidePage?[firstRenterMessage]:[firstRenterMessage,firstGafferAnswer,...ownerDelivery],isDone:false,continueCursor:'older-page',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan Blake',phone:'+44 7700 900123',photo:null}};
      window.__query=(ref,args)=>{if(ref==='rentalChat.getSendAttempt'){if(window.__sendReadUnavailable&&!args.readAttempt)return undefined;return window.__sendAttempt??null;}if(ref==='rentalChat.getConversation'&&location.search.includes('fail-booking-read')&&!args.conversationReadAttempt)return new Error('Synthetic booking lookup failure');if(ref==='rentalChat.unreadBreakdown'&&location.search.includes('fail-unread')&&!args?.readAttempt)return new Error('Synthetic badge lookup failure');if(ref==='rentalChat.getConversation'&&location.search.includes('slow-target'))return undefined;if(ref==='rentalChat.getConversation')return cancellationBooking??handoverGateBooking??(new URLSearchParams(location.search).has('verification-rejected')?{...row,idVerifyStatus:'rejected',handoverDetails:null}:row);if(ref==='rentalChat.unreadBreakdown')return{general:1,rentals:2};if(ref==='rentalChat.messages'){if(new URLSearchParams(location.search).has('verification-rejected')&&args?.bookingId)return{...conversation,page:[...conversation.page,{_id:'verification-rejected',sender:'system',text:'Your verification was not approved. Contact the team here. The full provider review says the uploaded address evidence could not be matched against the submitted document, and you may need to retry with a clearer copy.',meta:{kind:'verification_update',status:'rejected',failureNote:'The address on your document did not match the address used for this check. Use a recent document that clearly shows your current address in the verification retry.'},at:Date.UTC(2029,11,28)+120000}]};return conversation;}if(ref==='rentalRequests.context')return{status:'confirmed',actionReady:true,canRequestKitChange:!new URLSearchParams(location.search).has('kit-change-closed'),start,end,items,cancellationKind:'full_refund',cancellationFullRefundDays:7,cancellationTermsVersion:'2026-11-v21',direct:true,selfService:true,locked:new URLSearchParams(location.search).has('rental-locked')};if(ref==='cancellationRecovery.renterStatus'){const status=new URLSearchParams(location.search).get('cancel-progress');return args?.bookingId==='booking-camera'&&status?(status==='succeeded'?{status,settlement:{refundPence:4500,...(location.search.includes('credit-offset')?{refundBreakdown:{rentalRefundPence:2500,securityRefundPence:2000}}:{}),creditPence:location.search.includes('credit-offset')?700:2000,...(location.search.includes('credit-offset')?{creditOffsetPence:1300}:{}),unpaid:false}}:status==='split-pending'?{status:'processing',settledBooking:{refundPence:4500,refundBreakdown:{rentalRefundPence:2500,securityRefundPence:2000},creditPence:700,refundState:'approval',holdState:'processing'}}:{status}):null;}if(ref==='rentalOperations.renterReschedulePreview')return{ok:true,start:args.start,end:args.start+2*day,controlsSnapshot:window.__datePreviewSnapshot??'synthetic'};if(ref==='rentalOperations.renterHandoverPreview')return{ok:true,controlsSnapshot:'synthetic-handover',lineIndexes:[...args.lineIndexes].sort((a,b)=>a-b),kind:args.kind,time:args.time};if(ref==='rentalExtensions.state')return{serverNow:(window.__extensionServerNow??=Date.now()),status:'confirmed',actionReady:true,locked:false,pickupTime:'09:00',returnTime:'17:00',items,requests:[],paymentsEnabled:true};if(ref==='rentalExtensions.quote'){const conflict=!args.lineItemIndexes||args.lineItemIndexes.length>1;const index=conflict?0:args.lineItemIndexes[0];return{requestedReturnTime:args.requestedReturnTime,available:true,partialAvailability:conflict,availableIndexes:conflict?[0]:args.lineItemIndexes,individuallyAvailableIndexes:[0,1],selectionConflictItems:conflict?[{lineIndex:1,title:'Sony 24–70mm lens',qty:1,reason:'Available alone'}]:[],unavailableItems:[],items:[{lineIndex:index,listingId:items[index].listingId,title:items[index].title,qty:1,start:end,end:end+day,lineTotal:24.68}],priceDelta:window.__extensionQuotePrice??24.68,baseLines:'synthetic-base',benefitSaving:0};}if(ref==='cartReplacements.forCart')return{status:'ready',results:{'1':[{slug:'sony-fx6',title:'Sony FX6 camera',heroImage:camera,imageSources:[camera],total:68}]}};return null};
      if(new URLSearchParams(location.search).has('later-pickup')){
        row.status='active';
        row.laterPickupStatus=new URLSearchParams(location.search).get('later-pickup');
        Object.assign(row.handoverDetails,{pickupAddress:null,pickupInstructions:null,returnInstructions:'Please meet outside Waterstones at Trafalgar Square.'});
      }
      if(new URLSearchParams(location.search).has('pickup-expiry')){const originalQuery=window.__query;window.__query=(ref,args)=>ref==='rentalChat.getConversation'?{...row,status:'pending_verification',checkoutPaidAt:Date.now()-86400000,paidConfirmedAt:undefined,pickupVerificationIssue:new URLSearchParams(location.search).get('pickup-expiry'),handoverDetails:null}:originalQuery(ref,args)}
      if(new URLSearchParams(location.search).has('link-audit')){const originalQuery=window.__query;const cartServerNow=Date.now();const cartExpiry=cartServerNow+(location.search.includes('cart-expired=soon')?2400:-1000);const extraMessages=[
        {_id:'pickup-expiry-audit',sender:'system',text:new URLSearchParams(location.search).get('pickup-expiry')==='unknown'?'Didit approved your documents, but we cannot confirm the pickup time. Your rental is not confirmed; please contact the team.':'Didit approved your documents, but this approval expires before pickup. Your rental is not confirmed; you will need to verify again closer to pickup.',meta:{kind:'verification_update',status:'verified',pickupIssue:new URLSearchParams(location.search).get('pickup-expiry')||'expires'},at:Date.UTC(2029,11,28)+123000},
        {_id:'stale-reminder-audit',sender:'system',text:'Scheduled pickup: 10:00 London time. Items: 2× Sony FX3 camera. Date: 2030-01-02. Please confirm your pickup plans.',reminderNeedsChecking:true,meta:{kind:'rental_chat_reminder',reminderKind:'pickup'},at:Date.UTC(2029,11,28)+124000},
        {_id:'delivery-reminder-copy-audit',sender:'system',text:'Scheduled delivery: 10:00 London time. Items: 1× Sony FX3 camera.',meta:{kind:'rental_chat_reminder',reminderKind:'pickup',...(new URLSearchParams(location.search).has('elapsed-delivery')?{reminderDueAt:cartServerNow-3600001}:{})},at:Date.UTC(2029,11,28)+124002},
        {_id:'pickup-title-reminder-audit',sender:'system',text:'Scheduled pickup: 11:00 London time. Items: 1× Scheduled delivery cart.',meta:{kind:'rental_chat_reminder',reminderKind:'pickup',reminderHandover:'pickup'},at:Date.UTC(2029,11,28)+124007},
        {_id:'return-care-reply-audit',sender:'bot',text:'Use the supplied case.',meta:{kind:'return_care_guidance'},at:Date.UTC(2029,11,28)+124005},
        {_id:'halfway-reminder-copy-audit',sender:'system',reminderNeedsChecking:new URLSearchParams(location.search).has('stale-midpoint'),text:'You’re halfway through your scheduled rental period. Have you had any issues, or is there anything we can help with?',meta:{kind:'rental_chat_reminder',reminderKind:'halfway'},at:Date.UTC(2029,11,28)+124003},
        {_id:'return-reminder-copy-audit',sender:'system',text:'Reminder: your scheduled return is at 18:00 London time. Items: 1× Sony FX3 camera.',meta:{kind:'rental_chat_reminder',reminderKind:'return'},at:Date.UTC(2029,11,28)+124004},
        {_id:'collection-reminder-copy-audit',sender:'system',text:'Courier collection: 18:00 London time. Items: 1× Sony FX3 camera. Date: Fri, 4 Jan 2030. Please confirm your collection plans and message us as soon as possible if anything changes.',reminderNeedsChecking:new URLSearchParams(location.search).has('stale-collection'),meta:{kind:'rental_chat_reminder',reminderKind:'return'},at:Date.UTC(2029,11,28)+124008},
        {_id:'stale-confirmation-audit',sender:'system',text:'Your booking details are being updated.',confirmationSuperseded:true,meta:{kind:'booking_confirmation',stage:'confirmed'},at:Date.UTC(2029,11,28)+124001},
        {_id:'extension-request-card-audit',sender:'renter',text:'Extension request · awaiting team approval. Original return times stay in place until approval and payment.',at:Date.UTC(2029,11,28)+125000,meta:{kind:'extension_request',requestId:'request-audit',amount:12,extraDays:1,returnTime:'17:00',items:[{lineIndex:0,title:'Sony FX3 camera',qty:1,end:end+day,originalEnd:end,originalReturnTime:'16:00',imageSources:[camera]}]}},
        {_id:'extension-request-fallback-audit',sender:'renter',text:'Extension request details are unavailable. Original return times stay unchanged.',at:Date.UTC(2029,11,28)+127000,meta:{kind:'extension_request',requestId:'request-no-items',items:[]}},
        {_id:'extension-payment-link-audit',sender:'system',text:'Extension approved · pay to confirm. Your original return times stay in place until the extension is confirmed. Link expires in 24 hours.',at:Date.UTC(2029,11,28)+130000,meta:{kind:'extension_payment',requestId:'request-audit',url:'https://checkout.stripe.com/c/pay/cs_test_stale',amount:12,extraDays:1,returnTime:'17:00',lateBreakdown:{latePence:500,extensionPence:600,discountPence:0,customFee:{description:'Additional case',amountPence:100}},items:[{lineIndex:0,title:'Sony FX3 camera',qty:1,end:end+day,originalEnd:end,originalReturnTime:'16:00',imageSources:[camera]}]}},
        ...(new URLSearchParams(location.search).has('extension-mixed') ? [
        {_id:'extension-payment-older-audit',sender:'system',text:'Extension approved · pay to confirm. Your original return times stay in place until the extension is confirmed. Link expires in 24 hours.',at:Date.UTC(2029,11,28)+129999,meta:{kind:'extension_payment',requestId:'request-audit',url:'https://checkout.stripe.com/c/pay/cs_test_stale',amount:12,extraDays:1,returnTime:'17:00',lateBreakdown:{latePence:500,extensionPence:600,discountPence:0,customFee:{description:'Additional case',amountPence:100}},items:[{lineIndex:0,title:'Sony FX3 camera',qty:1,end:end+day,originalEnd:end,originalReturnTime:'16:00',imageSources:[camera]}]}}
        ] : []),
        {_id:'late-offer-audit',sender:'system',text:'Late extension offer',at:Date.UTC(2029,11,28)+131000,meta:{kind:'late_extension_offer',requestId:'request-late',fingerprint:'a'.repeat(64),amount:27,lateDays:1,latePence:1500,extensionPence:1200,discountPence:0,targetEnd:end+day,returnTime:'17:00',items:[{lineIndex:0,title:'Sony FX3 camera',qty:1,coveredEnd:end,coveredTime:'17:00',imageSources:[camera]}]}},
        ...(new URLSearchParams(location.search).has('late-fallback-only') ? [] : [{_id:'malformed-late-payment-audit',sender:'system',text:'Payment details unavailable',at:Date.UTC(2029,11,28)+131001,meta:{kind:'extension_payment',requestId:'request-late',items:[]}}]),
        {_id:'delivery-quote-audit',sender:'system',text:'One-way delivery quote: £25.00. Review the delivery terms and accept this quote here before payment. Your rental remains collection-only until payment succeeds.',at:Date.UTC(2029,11,28)+132000,meta:{kind:'delivery_quote',quoteId:'quote-audit'}},
        {_id:'equipment-swap-audit',sender:'system',text:'The team proposed replacing 1 × Sony FX3 camera with 1 × Sony FX6 camera. Review the equipment and payment difference before accepting. Nothing has been charged or refunded yet.',at:Date.UTC(2029,11,28)+134000,meta:{kind:'rental_item_swap',swapId:'swap-audit'}},
        {_id:'attachment-copy-audit',sender:'renter',text:'Attachment: call-sheet.pdf',at:Date.UTC(2029,11,28)+135000,meta:{kind:'attachment',attachmentId:'attachment-audit',name:'call-sheet.pdf',contentType:'application/pdf'}},
        {_id:'attachment-pending-audit',sender:'renter',text:'Attachment: upload still processing',at:Date.UTC(2029,11,28)+137000,meta:{kind:'attachment',name:'upload still processing',contentType:'application/pdf'}},
        {_id:'paylink-link-audit',sender:'system',text:'Payment',at:Date.UTC(2029,11,28)+140000,meta:{kind:'paylink',url:'https://checkout.stripe.com/c/pay/cs_test_paylink',amount:'12.00'}},
        {_id:'legacy-paylink-link-audit',sender:'system',text:'Payment',at:Date.UTC(2029,11,28)+145000,meta:{kind:'paylink',url:'https://checkout.stripe.com/c/pay/cs_test_legacy'}},
        {_id:'evil-paylink-link-audit',sender:'system',text:'Unsafe payment',at:Date.UTC(2029,11,28)+150000,meta:{kind:'paylink',url:'https://checkout.stripe.com.evil.example/pay',amount:'12.00'}},
        {_id:'cart-link-audit',sender:'bot',text:'Kit ready',at:Date.UTC(2029,11,28)+160000,meta:{kind:'checkout_cart',path:'/cart/quote/'+'Q'.repeat(43),total:24,expiresAt:location.search.includes('cart-expired')?cartExpiry:cartServerNow+60000,items:[{title:'Sony FX3 camera',heroImage:camera,imageSources:[camera]}]}},
        {_id:'evil-cart-link-audit',sender:'bot',text:'Unsafe kit',at:Date.UTC(2029,11,28)+170000,meta:{kind:'checkout_cart',path:'https://evil.example/',items:[{title:'Sony FX3 camera',heroImage:camera,imageSources:[camera]}]}},
        {_id:'catalogue-link-audit',sender:'bot',text:'Gear suggestion',at:Date.UTC(2029,11,28)+180000,meta:{catalogueItems:[{listingId:'fixture-fx3',slug:'sony-fx3',title:'Sony FX3 camera',category:'Cameras',heroImage:camera,imageSources:[camera],availability:'available',availableUnits:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,3),pickupTime:'10:00',returnTime:'17:00',days:1,dates:'2030-01-02 → 2030-01-03',total:110,sameDayFee:10,memberTotal:99,memberSaving:11,memberSameDayFee:9},{slug:'../admin',title:'Unsafe listing',heroImage:camera,imageSources:[camera],availability:'available'},{title:'Missing route',heroImage:camera,imageSources:[camera],availability:'available'},{listingId:'fixture-unchecked',slug:'camera-unchecked',title:'Camera awaiting stock check',heroImage:camera,availability:'unchecked',total:90,days:1,memberTotal:'pending',memberSaving:9,memberSameDayFee:5,sameDayFee:6,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,3),pickupTime:'10:00',returnTime:'17:00'}]}},
        ...(new URLSearchParams(location.search).has('gear-edge-fixtures') ? [
          {_id:'duplicate-gear-audit',sender:'bot',text:'Ambiguous suggestions',at:Date.UTC(2029,11,28)+180100,meta:{catalogueItems:[{listingId:'duplicate-gear',slug:'duplicate-one',title:'One',availability:'unchecked'},{listingId:'duplicate-gear',slug:'duplicate-two',title:'Two',availability:'unchecked'}]}},
          {_id:'unavailable-gear-audit',sender:'bot',text:'Unavailable suggestion',at:Date.UTC(2029,11,28)+180200,meta:{catalogueItems:[{listingId:'unavailable-gear',slug:'unavailable-gear',title:'Unavailable camera',availability:'unavailable'}]}}
        ] : []),
        ...(new URLSearchParams(location.search).has('equipment-enquiry') ? [{_id:'equipment-enquiry-audit',sender:'bot',text:'Choose the listing you’d like to add. The team will check stock and price before confirming any changes.',at:Date.UTC(2029,11,28)+180500,meta:{catalogueItems:[{listingId:'fixture-fx3',slug:'sony-fx3',title:'Sony FX3 camera',category:'Cameras',imageSources:[camera],availability:'unchecked',additionEnquiryDate:Date.UTC(2030,0,2)}]}}] : []),
        {_id:'minimum-rental-audit',sender:'bot',text:'This kit has a three-day minimum. Would a longer rental work?',at:Date.UTC(2029,11,28)+181000,meta:{catalogueItems:[{slug:'sony-fx3',title:'Sony FX3 camera',category:'Cameras',daily:48,dates:'2030-01-02 → 2030-01-04',minimumRentalDays:3,heroImage:camera,imageSources:[camera],availability:'minimum_required'}]}},
        {_id:'catalogue-image-fallback-audit',sender:'bot',text:'A camera for your kit.',at:Date.UTC(2029,11,28)+182000,meta:{catalogueItems:[{slug:'sony-fx3',title:'Camera with alternate photo',heroImage:'/broken-listing-photo',imageSources:['data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%222%22 height=%222%22%3E%3C/svg%3E'],availability:'available'}]}},
        {_id:'cart-image-fallback-audit',sender:'bot',text:'Kit ready',at:Date.UTC(2029,11,28)+183000,meta:{kind:'checkout_cart',path:'/cart/quote/'+'Q'.repeat(43),total:24,expiresAt:cartServerNow+60000,items:[{title:'Camera with alternate photo',heroImage:'/broken-listing-photo',imageSources:['data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%222%22 height=%222%22%3E%3C/svg%3E']}]}},
        {_id:'link-audit',sender:'bot',text:['Get in touch.','[Open contact form](/contact)','[Email support](mailto:dbcinemarentals@gmail.com?subject=Rental%20support)','Email: dbcinemarentals@gmail.com','Unsafe: [external](//evil.example) [spoof](https://dbcinemarentals.com.evil.example) [other email](mailto:attacker@example.com) [script](javascript:alert(1))'].join(String.fromCharCode(10)),at:Date.UTC(2029,11,28)+190000},
      ];window.__query=(ref,args)=>ref==='rentalChat.messages'?{...conversation,serverNow:cartServerNow,page:[...conversation.page,...extraMessages]}:ref==='rentalExtensions.state'?(new URLSearchParams(location.search).get('extension-status')==='loading'?undefined:{...originalQuery(ref,args),requests:new URLSearchParams(location.search).get('extension-status')==='missing'?[]:[{id:'request-audit',items:[{lineIndex:1,title:'Sony 24–70mm lens',qty:1,end:end+2*day}],amount:12,cardDuePence:new URLSearchParams(location.search).has('extension-mixed')?700:1200,creditAppliedPence:new URLSearchParams(location.search).has('extension-mixed')?500:0,refundConfirmed:new URLSearchParams(location.search).has('extension-refund-verified'),creditReleasedPence:new URLSearchParams(location.search).has('extension-refund-verified')?500:null,status:new URLSearchParams(location.search).get('extension-status')||'awaiting_payment',quoteChanged:new URLSearchParams(location.search).has('extension-quote-changed'),url:'https://checkout.stripe.com/c/pay/cs_test_extension',expiresAt:cartServerNow+(new URLSearchParams(location.search).has('extension-expired')?-1000:new URLSearchParams(location.search).has('extension-expiring')?3300:86400000)},{id:'request-late',adminLateOffer:true,items:[{lineIndex:0,title:'Sony FX3 camera',qty:1,end:end+day}],amount:27,cardDuePence:2700,creditAppliedPence:0,status:new URLSearchParams(location.search).get('late-status')||'pending',quoteChanged:new URLSearchParams(location.search).has('late-quote-changed'),url:'https://checkout.stripe.com/c/pay/cs_test_late',expiresAt:window.__lateExpiresAt??=Date.now()+(new URLSearchParams(location.search).has('late-expired')?-1000:new URLSearchParams(location.search).has('late-expiring')?2000:86400000)}].filter(request=>!new URLSearchParams(location.search).has('only-late')||request.id==='request-late')}):originalQuery(ref,args)};
window.__pages=(ref,args)=>ref==='rentalChat.minePage'?{results:new URLSearchParams(location.search).has('direct-old')?[]:[visionBooking|| (new URLSearchParams(location.search).has('pickup-expiry')?{...row,status:'pending_verification',checkoutPaidAt:Date.now()-86400000,paidConfirmedAt:undefined,pickupVerificationIssue:new URLSearchParams(location.search).get('pickup-expiry'),handoverDetails:null}:new URLSearchParams(location.search).has('verification-window-closed')?{...row,status:'pending_verification',idVerifyStatus:'processing',verificationWindowClosed:true,handoverDetails:null}:new URLSearchParams(location.search).has('verification-window-closed-input')?{...row,status:'pending_verification',idVerifyStatus:'requires_input',verificationWindowClosed:true,handoverDetails:null}:new URLSearchParams(location.search).has('verification-needs-input')?{...row,status:'pending_verification',idVerifyStatus:'requires_input',verificationWindowClosed:false,diditProviderPendingRevision:new URLSearchParams(location.search).has('pending-revision')?4:null,handoverDetails:null}:new URLSearchParams(location.search).has('verification-rejected')?{...row,idVerifyStatus:'rejected',handoverDetails:null}:row)],status:'Exhausted',loadMore:()=>{}}:ref==='rentalRequests.list'?{results:[],status:'Exhausted',loadMore:()=>{}}:{results:[],status:'Exhausted',loadMore:()=>{}};
      const originalPages=window.__pages;
      if (location.search.includes("keyboard-rail")) {
        window.__pages=(ref,args)=>{
          const result=originalPages(ref,args);
          if(ref!=='rentalChat.minePage')return result;
          return {...result,results:[...result.results,...['Tripod','Recorder','Monitor','Lights'].map((title,index)=>({...row,_id:'keyboard-rental-'+index,items:[{...row.items[0],title,...(location.search.includes('missing-rail-photo')&&index<2?{heroImage:'/broken-listing-photo',imageSources:index===0?[]:[camera]}:{})}]}))]};
        };
      }
      const readFixturePages=window.__pages;
      window.__pages=(ref,args)=>{const result=readFixturePages(ref,args);if(ref==='rentalChat.minePage'&&location.search.includes('slow-directory'))return {...result,results:[],status:'LoadingFirstPage'};if(ref==='rentalChat.minePage'&&handoverGateBooking)return {...result,results:[handoverGateBooking]};return ref==='rentalChat.minePage'&&new URLSearchParams(location.search).has('more-rentals')?{...result,status:window.__slowMoreState??'CanLoadMore',loadMore:count=>{window.__loadMoreCount=count;window.__loadMoreHits=(window.__loadMoreHits??0)+1;if(location.search.includes('slow-more')){window.__slowMoreState='LoadingMore';window.__setFocus('general')}}}:result};
      if(location.search.includes('request-history-read')){
        const beforeHistory=window.__pages;
        window.__pages=(ref,args)=>{
          if(ref!=='rentalRequests.list')return beforeHistory(ref,args);
          if(!args?.readAttempt)throw Error('Private fixture history read error');
          const first={_id:'request-fixture',kind:'cancel',status:window.__fixtureCancellationProcessing?'approved':'pending',createdAt:Date.UTC(2029,11,28),detail:'Please cancel this rental.',cancellationKindAtRequest:'full_refund',cancellationTermsVersion:'2026-10-v10',execution:window.__fixtureCancellationProcessing?{operation:'cancellation',status:'processing'}:undefined};
          if(!location.search.includes('request-history-pagination'))return {results:[first],status:'Exhausted',loadMore:()=>{}};
          const last={...first,_id:'earlier-request-fixture',createdAt:Date.UTC(2029,11,20),detail:'Earlier rental request.'};
          return {results:window.__historyPage==='Exhausted'?[first,last]:[first],status:window.__historyPage??'CanLoadMore',loadMore:()=>{
            window.__historyPage='LoadingMore';window.__setFocus('booking-camera');
            window.__finishHistoryPage=()=>{window.__historyPage='Exhausted';window.__setFocus('booking-camera')};
          }};
        };
      }

      if(location.search.includes('silent-inbox-reads')){
        const beforeInboxReads=window.__query;
        window.__inboxReadAttempts={booking:[],unread:[]};
        window.__query=(ref,args)=>{
          if(ref==='rentalChat.getConversation'){
            const attempt=args.conversationReadAttempt??0;
            if(!window.__inboxReadAttempts.booking.includes(attempt)) window.__inboxReadAttempts.booking.push(attempt);
            if(attempt<2)return undefined;
          }
          if(ref==='rentalChat.unreadBreakdown'){
            const attempt=args?.readAttempt??0;
            if(!window.__inboxReadAttempts.unread.includes(attempt)) window.__inboxReadAttempts.unread.push(attempt);
            if(attempt<2)return undefined;
          }
          return beforeInboxReads(ref,args);
        };
      }
      if(location.search.includes('directory-read-fail')){
        const beforeDirectory=window.__pages;
        window.__pages=(ref,args)=>{
          if(ref!=='rentalChat.minePage')return beforeDirectory(ref,args);
          if(!args?.readAttempt)throw Error('Private directory read failure');
          return {results:[row],status:'Exhausted',loadMore:()=>{}};
        };
      }
      const historyQuery=window.__query;
      window.__query=(ref,args)=>{
        const result=historyQuery(ref,args),params=new URLSearchParams(location.search);
        if(ref==='rentalChat.messages'&&args?.bookingId&&(params.has('verification-rejected')||params.has('verification-history-only'))){
          const previousApproval={_id:'old-approved',sender:'system',text:'Verification approved',meta:{kind:'verification_update',status:'verified'},verificationSuperseded:true,at:Date.UTC(2029,11,28)+90000};
          if(!params.has('verification-history-only')) return {...result,page:[...result.page,previousApproval]};
          const previousRequest={...previousApproval,_id:'old-request',text:'Upload new ID [Complete verification](https://verify.fixture.invalid/stale)',meta:{kind:'verification_update',status:'requires_input'},at:previousApproval.at+1000};
          return {...result,page:[previousApproval,previousRequest]};
        }
        return result;
      };
      const listActionRole=new URLSearchParams(location.search).get('list-actions');
      if(listActionRole){
        const query=window.__query;
        const text=[
          'Next steps for your rental',
          '',
          '1. Read the [delivery terms](/legal/delivery-disclaimer) before continuing.',
          '2. [Continue verification](https://verify.didit.me/session/chat-listed)',
          '',
          'Other useful links',
          '- [Open map](https://maps.google.com/?q=Studio)',
        ].join(String.fromCharCode(10));
        window.__query=(ref,args)=>ref==='rentalChat.messages'
          ?{...conversation,notificationPromptMessageId:null,page:[{_id:'formatted-list-actions',sender:listActionRole==='owner'?'owner':'bot',text,at:start}],isDone:true}
          :query(ref,args);
      }
      const extensionFailureQuery=window.__query;
      window.__query=(ref,args)=>{const result=extensionFailureQuery(ref,args);return ref==='rentalChat.messages'&&args?.bookingId&&new URLSearchParams(location.search).has('extension-failed')?{...result,page:[...result.page,{_id:'extension-failed-message',sender:'bot',text:'I could not check that extension.',meta:{extensionOffer:{quoteStatus:'unavailable',items:[],availableItems:[],unavailableItems:[]}},at:Date.UTC(2029,11,28)+130000}]}:result};
      const originalRenterQuery=window.__query;
      const historyFixture={...conversation,notificationPromptMessageId:null,page:[firstRenterMessage,firstGafferAnswer]};
      const olderMessage={_id:'earlier-message',sender:'owner',text:'Here is the earlier equipment discussion.',at:firstRenterMessage.at-60000};
      const earlierFixture={...historyFixture,page:[olderMessage],continueCursor:'oldest-page'};
      const oldestFixture={...earlierFixture,page:[{...olderMessage,_id:'oldest-message',at:olderMessage.at-60000}],isDone:true};
      window.__query=(ref,args)=>{
        const params=new URLSearchParams(location.search);
        if(params.has('extension-payment-same-time')&&ref==='rentalChat.messages') {
          const time=Date.UTC(2029,11,28),old={_id:'tie-old',_creationTime:time+10,sender:'system',text:'Old payment',at:time,meta:{kind:'extension_payment',requestId:'request-1',items:[{title:'Sony FX3 camera',qty:1,end:Date.UTC(2030,0,5),imageSources:[camera]}],extraDays:1,returnTime:'17:00'}};
          const latest={_id:'tie-latest',_creationTime:time+20,sender:'system',text:'New update',at:time,meta:{kind:'extension_payment',requestId:'request-1',items:[],extraDays:1,returnTime:'17:00'}};
          const order=params.get('tie-order');
          if(order==='missing'){delete old._creationTime;delete latest._creationTime;latest.meta.items=old.meta.items;}
          if(order==='equal'){latest._creationTime=old._creationTime;latest.meta.items=old.meta.items;}
          const paginate=params.get('extension-payment-same-time')==='pages';
          if(order==='older-tie'||order==='older-missing') {
            latest.meta.items=old.meta.items;
            const other={...old,_id:'tie-other',...(order==='older-missing'?{_creationTime:undefined}:{})};
            return {...conversation,page:paginate?(args?.paginationOpts?.cursor?[old,other]:[latest]):[latest,old,other],continueCursor:paginate&&!args?.paginationOpts?.cursor?'same-time-page':'',isDone:!paginate||!!args?.paginationOpts?.cursor,notificationPromptMessageId:null};
          }
          return {...conversation,page:paginate?(args?.paginationOpts?.cursor?[old]:[latest]):[latest,old],continueCursor:paginate&&!args?.paginationOpts?.cursor?'same-time-page':'',isDone:!paginate||!!args?.paginationOpts?.cursor,notificationPromptMessageId:null};
        }
        if(params.has('extension-payment-same-time')&&ref==='rentalExtensions.state'){const serverNow=window.__tieServerNow??=Date.now();return {...originalRenterQuery(ref,args),serverNow,requests:[{id:'request-1',status:'awaiting_payment',items:[],amount:12,cardDuePence:1200,creditAppliedPence:0,expiresAt:serverNow+86400000,url:'https://checkout.stripe.com/c/pay/cs_test_example'}]};}
        if(params.has('malformed-extension-payment')&&ref==='rentalChat.messages') {
          const issue=params.get('malformed-extension-payment');
          const item=issue==='null'?null:{title:'Sony FX3 camera',qty:1,end:issue==='date'?8640000000000001:Date.UTC(2030,0,5),imageSources:issue==='image'?'bad-image-list':[camera]};
          const older={_id:'old-payment-audit',sender:'system',text:'Old payment https://checkout.stripe.com/c/pay/cs_test_stale',at:Date.UTC(2029,11,27),meta:{kind:'extension_payment',requestId:'request-1',items:[{title:'Sony FX3 camera',qty:1,end:Date.UTC(2030,0,5),imageSources:[camera]}],extraDays:1,returnTime:'17:00'}};
          return {...conversation,page:[...(['empty','missing'].includes(issue)?[older]:[]),{_id:'bad-payment-audit',sender:'system',text:'Extension approved. https://checkout.stripe.com/c/pay/cs_test_stale',at:Date.UTC(2029,11,28),meta:{kind:'extension_payment',requestId:'request-1',...(issue==='missing'?{}:{items:issue==='empty'?[]:[item]}),extraDays:issue==='days'?{bad:true}:1,returnTime:'17:00'}}],notificationPromptMessageId:null};
        }
        if(params.has('malformed-extension-payment')&&ref==='rentalExtensions.state')return {...originalRenterQuery(ref,args),serverNow:Date.now(),requests:[{id:'request-1',status:'awaiting_payment',items:[],amount:12,cardDuePence:1200,creditAppliedPence:0,expiresAt:Date.now()+60000,url:'https://checkout.stripe.com/c/pay/cs_test_example'}]};
        if(params.has('malformed-extension')&&ref==='rentalChat.messages')return {...conversation,page:[
          {_id:'bad-extension-audit',sender:'bot',text:'Here is your extension estimate.',at:Date.UTC(2029,11,28)+179000,meta:{extensionOffer:{bookingId:'booking-1',quoteStatus:'available',items:[null],total:42}}},
          {_id:'after-extension-audit',sender:'renter',text:'Can you check this?',at:Date.UTC(2029,11,28)+180000}
        ],notificationPromptMessageId:null};
        if(params.has('malformed-catalogue')&&ref==='rentalChat.messages')return {...conversation,page:[
          {_id:'bad-catalogue-audit',sender:'bot',text:'Here are your gear suggestions.',at:Date.UTC(2029,11,28)+179000,meta:{catalogueItems:[null,{title:{unexpected:true},slug:'bad'}, {title:'Usable camera',slug:'sony-fx3',listingId:{unexpected:true},category:{unexpected:true},imageSources:{unexpected:true},availability:'unchecked'},{title:'Unsafe route',slug:'../admin'}]}},
          {_id:'empty-catalogue-audit',sender:'bot',text:'I could not load that suggestion.',at:Date.UTC(2029,11,28)+179500,meta:{catalogueItems:[null,{}]}}
        ],notificationPromptMessageId:null};
        if(params.has('invalid-message-time')&&ref==='rentalChat.messages')return {...conversation,page:[firstRenterMessage,{_id:'bad-message-time',sender:'owner',text:'A message with unavailable time',at:8640000000000001},{_id:'nonfinite-message-time',sender:'renter',text:'A message with a non-finite time',at:NaN}],notificationPromptMessageId:null};
        if(params.has('gaffer-quote-summary')&&ref==='rentalChat.messages'){
          const quote='**Kit total: £1,240.00**'+String.fromCharCode(10)+'Delivery is £18.50.';
          return {...conversation,page:[{...firstGafferAnswer,text:quote},{...firstRenterMessage,text:quote}]};
        }
        if(params.has('kit-request-card')&&ref==='rentalChat.messages'&&args?.bookingId){
          const thread=originalRenterQuery(ref,args);
          const request={_id:'kit-request-sent',sender:'renter',text:'Change kit request: Please swap for a lighter camera. Selected items: Sony FX3 camera.',at:Date.now(),meta:{type:'rental_change_request',kind:'items',kitRequest:{detail:'Please swap for a lighter camera.',count:1,items:[{title:items[0].title,qty:1,end,returnTime:'17:00',imageSources:['/fixture-kit-request-camera.jpg']}]}}};
          const historical={...request,_id:'kit-request-historical',at:request.at-1,text:'An older kit request remains readable.',meta:{type:'rental_change_request',kind:'items'}};
          return {...thread,page:[request,historical,...thread.page]};
        }
        if(params.has('addition-native')&&ref==='rentalAdditionState.customerState'&&args?.bookingId==='booking-camera'){
          if(params.has('addition-stalled')&&!args?.readAttempt)return undefined;
          const now=window.__additionNativeNow??=Date.now();
          return {id:'addition-current',status:'awaiting_payment',title:'Sony 24–70mm lens',qty:1,rentalCharge:24.50,amount:24.50,serverNow:now,expiresAt:now+60000,requiresAcceptance:false,pickupVerificationRequired:params.has('addition-blocked'),url:'https://checkout.stripe.com/c/pay/cs_test_addition'};
        }
        if(params.has('addition-native')&&ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,...[
          {_id:'old-addition',sender:'system',meta:{kind:'equipment_enquiry_quote',additionId:'addition-old'}},
          {_id:'earlier-addition',sender:'system',meta:{kind:'equipment_enquiry_quote',additionId:'addition-current'}},
          {_id:'owner-copy-addition',sender:'owner',meta:{kind:'equipment_enquiry_quote',additionId:'addition-current'}},
          {_id:'current-addition-paylink',sender:'system',meta:{kind:'paylink',additionPaymentActionId:'addition-current'}},
        ].map((row,idx)=>({...row,text:'Equipment update',at:Date.UTC(2029,11,28)+150000+idx}))]};
        if(params.has('addition-read')&&ref==='rentalAdditionState.customerState'){
          if(params.get('addition-read')==='empty')return null;
          if(!args?.readAttempt)return new Error('Private fixture add-on state error');
          return {id:'fixture-addition',status:'awaiting_payment',title:'Sony 24–70mm lens',qty:1,rentalCharge:24.50,amount:24.50,serverNow:Date.now(),expiresAt:Date.now()+60000,requiresAcceptance:false};
        }
        if(params.has('swap-read')&&ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,{_id:'swap-read-row',sender:'system',text:'The team sent an equipment change proposal.',meta:{kind:'rental_item_swap',swapId:'fixture-swap'},at:Date.UTC(2029,11,28)+150000}]};
        if(params.has('swap-read')&&ref==='rentalSwapState.customerProposal'){
          if(params.get('swap-read')==='empty')return null;
          if(params.get('swap-read')==='stalled'&&!args?.readAttempt)return undefined;
          if(!args?.readAttempt)return new Error('Private fixture swap read failure');
          return {id:'fixture-swap',status:'awaiting_acceptance',oldTitle:'Sony FX3 camera',newTitle:'Sony FX6 camera',quantity:1,deltaPence:2450,serverNow:Date.now(),expiresAt:Date.now()+60000};
        }
        if(params.has('claim-read')&&ref==='bookings.verificationProgress'){
          if(params.get('claim-read')==='legacy')return {securityPolicyVersion:'legacy'};
          if(params.get('claim-read')==='booking'&&!args?.readAttempt)return new Error('Private fixture claim booking error');
          return {securityPolicyVersion:'2026-11-immediate-claim-v3'};
        }
        if(params.has('claim-read')&&ref==='securityChargeState.list'){
          if(params.get('claim-read')==='charges'&&!args?.readAttempt)return new Error('Private fixture claim list error');
          return {securityPolicyVersion:'2026-11-immediate-claim-v3',cardStatus:'saved',limit:250,remaining:250,paid:0,used:0,reserved:0,depositPaid:0,rows:[]};
        }
        if(params.has('verification-summary-read')&&ref==='bookings.verificationProgress'){
          const variant=params.get('verification-summary-read');
          if(variant==='missing')return null;
          if(!args?.readAttempt)return new Error('Private fixture verification status error');
          return {...row,status:'pending_verification',idVerifyStatus:'processing',checkoutPaidAt:variant==='unpaid'?null:Date.now()-4000,verificationWindowClosed:false,handoverDetails:null};
        }
        if(params.has('price-read')&&ref==='rentalPriceState.list'){
          if(params.get('price-read')==='empty')return [];
          if(!args?.readAttempt)return new Error('Private fixture price read error');
          return [{id:'fixture-price',status:'awaiting_acceptance',currentTotal:100,newTotal:125,delta:25,serverNow:Date.now(),expiresAt:Date.now()+60000}];
        }
        if(params.has('availability-read')&&['rentalOperations.renterReschedulePreview','rentalOperations.renterHandoverPreview'].includes(ref)&&!args?.readAttempt)return new Error('Private fixture availability error');
        if(params.has('proposed-verification')&&ref==='rentalOperations.renterReschedulePreview')return {
          ok:false, needsReverification:true, reason:'Verify for these dates before requesting the change. The new dates haven’t been checked or reserved.'
        };
        if(params.has('request-lock')&&window.__lockRenterRequest&&ref==='rentalRequests.context')return {...originalRenterQuery(ref,args),locked:true};
        if(params.has('request-refresh-failure')&&window.__failRequestRefresh&&ref==='rentalRequests.context')return new Error('Private fixture rental options failure');
        if(params.has('request-card-stalled')&&
           ((params.get('renter-action')==='extension'&&ref==='rentalExtensions.state')||
            (params.get('renter-action')==='dates'&&ref==='rentalRequests.context'))&&!args?.refreshKey)return undefined;
        if(params.has('cancel-progress-retry')&&ref==='cancellationRecovery.renterStatus'&&(!args?.readAttempt||window.__holdCancellationStatus))return undefined;
        if(params.has('return-download')&&ref==='rentalChat.getConversation'){
          const variant=params.get('return-download');
          return {...row,status:variant==='active'?'active':'returned',hasReturnStatement:variant!=='none',handoverDetails:null};
        }
        if(params.has('return-download')&&ref==='rentalChat.messages'&&args?.bookingId){
          const variant=params.get('return-download'),now=Date.now();
          if(variant==='gaffer')return {...conversation,page:[...conversation.page,{_id:'stale-gaffer-return',sender:'bot',text:'Earlier reply',at:now,meta:{kind:'gaffer_return_statement'}},{_id:'gaffer-return',sender:'bot',text:'Your return statement is ready in Invoices.',at:now+1,meta:{kind:'gaffer_return_statement'},returnStatementReady:true}]};
          const note=(id,ready,offset)=>({_id:id,sender:'system',text:'Your return statement is ready.',returnStatementReady:ready,meta:{kind:'return_statement_ready',issuedAt:now},at:now+offset});
          return {...conversation,page:[...conversation.page,note('old-return',false,0),...(variant==='fallback'?[]:[note('earlier-duplicate-return',variant==='issued'||variant==='refund',1),note('current-return',variant==='issued'||variant==='refund',2)]),...(variant==='refund'?[{_id:'stale-security-refund',sender:'system',at:now+3,text:'Stale £999.00 card refund.',meta:{kind:'security_refund_confirmed'}},{_id:'current-deposit-refund',sender:'system',at:now+3.5,text:'Current deposit refund.',meta:{kind:'security_refund_confirmed'},securityRefund:{source:'deposit',amountPence:5000}},{_id:'current-security-refund',sender:'system',at:now+4,text:'Current security refund.',meta:{kind:'security_refund_confirmed'},securityRefund:{source:'captured_hold',amountPence:2500}}]:[])]};
        }
        if(params.has('confirmation-invoice')&&ref==='rentalChat.messages'&&args?.bookingId){
          const variant=params.get('confirmation-invoice');
          if(variant==='gaffer')return {...conversation,page:[...conversation.page,...['booking-camera','another-rental'].map(bookingId=>({_id:'gaffer-invoice-'+bookingId,sender:'bot',text:'Open Invoices to view documents for this rental.',meta:{kind:'gaffer_rental_invoice',invoiceAvailable:true,bookingId},at:Date.UTC(2029,11,28)+150000}))]};
          return {...conversation,page:[...conversation.page,{_id:'confirmation-invoice-row',sender:'system',text:variant==='visual'?'Meet outside Waterstones at Trafalgar Square. The Grand Building, Trafalgar Square, London WC2N 5EJ.':'Your rental is confirmed.',confirmationSuperseded:variant==='stale'||variant==='historical',meta:{kind:'booking_confirmation',invoiceAvailable:['current','visual','historical','wrong'].includes(variant),bookingId:variant==='wrong'?'another-rental':'booking-camera',stage:'confirmed',...(variant==='visual'?{itemCount:items.length,items}: {})},at:Date.UTC(2029,11,28)+150000}]};
        }
        if(params.has('action-read-failure')&&ref==='rentalRequests.context'&&!args.refreshKey)return new Error('Temporary request state error');
        if(params.has('handoff-display')&&ref==='rentalChat.messages'){
          const offer={...firstGafferAnswer,text:'Would you like our team to join the conversation?',meta:{offerHuman:true}};
          const variant=params.get('handoff-display');
          const newReply={...firstRenterMessage,_id:'after-offer',text:'My issue is resolved now.',at:offer.at+1000};
          return {...conversation,escalated:variant==='escalated'&&!window.__fixtureHandoffResumed,notificationPromptMessageId:null,page:[firstRenterMessage,offer,...(variant==='answered'?[newReply]:[])]};
        }
        if(params.has('first-history-failure')&&ref==='rentalChat.messages'&&args?.bookingId&&!args.historyReadAttempt){
          if(params.get('first-history-failure')==='silent')return undefined;
          return params.get('first-history-failure')==='denied'?null:new Error('Synthetic first-page failure');
        }
        if(params.has('live-reply')&&ref==='rentalChat.messages'){
          const filler=Array.from({length:20},(_,i)=>({...firstGafferAnswer,_id:'filler-'+i,at:firstGafferAnswer.at-i*1000,text:'Earlier message '+(i+1)}));
          const incoming={...firstGafferAnswer,_id:'fixture-live-reply',at:firstGafferAnswer.at+1000,text:'Your latest reply is ready.'};
          return {...historyFixture,page:[...(window.__fixtureIncoming?[incoming]:[]),...filler,firstRenterMessage]};
        }
        if(params.has('read-visibility')&&ref==='rentalChat.messages'){
          return {...historyFixture,page:[{...firstGafferAnswer,text:Array.from({length:90},(_,i)=>'Message line '+(i+1)).join(String.fromCharCode(10)),at:firstGafferAnswer.at},firstRenterMessage]};
        }
        if(params.has('linked-gear-history')&&ref==='rentalChat.messages'){
          if(args?.paginationOpts?.cursor==='older-page')return earlierFixture;
          if(args?.paginationOpts?.cursor==='oldest-page'){
            if(params.has('history-failure')&&!args.historyReadAttempt)return new Error('Synthetic history failure');
            const gear=originalRenterQuery(ref,{...args,paginationOpts:{numItems:50,cursor:null}}).page.find(message=>message._id==='catalogue-link-audit');
            return {...oldestFixture,page:[gear]};
          }
          return historyFixture;
        }
        if(params.has('history-audit')&&ref==='rentalChat.messages'){
          if(args?.paginationOpts?.cursor==='older-page')return earlierFixture;
          if(args?.paginationOpts?.cursor==='oldest-page'){
            if(params.has('history-silent')&&!args.historyReadAttempt)return undefined;
            if(params.has('history-failure')&&!args.historyReadAttempt)return new Error('Synthetic history failure');
            if(params.has('history-empty-tail'))return {...oldestFixture,page:[]};
            return oldestFixture;
          }
          return historyFixture;
        }
        if(params.has('stored-extension')){
          const scenario=params.get('stored-extension');
          if(scenario==='partial'&&ref==='rentalChat.messages'&&args?.bookingId){
            const available={...items[0],imageSources:['/fixture-kit-request-camera.jpg'],originalEnd:end,originalReturnTime:'17:00',proposedEnd:end+2*day,lineTotal:24.68};
            const unavailable={...items[1],imageSources:['/fixture-extension-lens.jpg'],index:1,lineIndex:1,originalEnd:end,originalReturnTime:'17:00',stockBlocked:true,reason:'Already booked for the extra dates'};
            return {...conversation,page:[...conversation.page,{_id:'stored-extension',sender:'bot',text:'I checked your extension dates.',at:Date.UTC(2029,11,28)+140000,meta:{extensionOffer:{quoteStatus:'partial',total:24.68,extraDays:2,items:[available,unavailable],availableIndexes:[0],availableItems:[available],unavailableItems:[unavailable]}}}]};
          }
          if(ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,{_id:'stored-extension',sender:'bot',text:'Choose extension dates from this estimate.',at:Date.UTC(2029,11,28)+140000,meta:{extensionOffer:{quoteStatus:scenario.endsWith('-duration')?'duration_required':'available',...(scenario.endsWith('-duration')?{}:{total:24.68,extraDays:2}),items:[{...items[0],originalEnd:end,originalReturnTime:'17:00',proposedEnd:end+2*day,lineTotal:24.68}],availableIndexes:[0]}}}]};
          if(ref==='rentalExtensions.state')return {...originalRenterQuery(ref,args),locked:scenario.startsWith('locked')||scenario==='existing',actionReady:scenario!=='returned',status:scenario==='returned'?'returned':'confirmed',items:scenario==='changed'?[{...items[0],end:end+day},items[1]]:items,requests:scenario==='existing'?[{id:'current-extension',status:'pending',items:[],amount:24.68,cardDuePence:2468,creditAppliedPence:0,benefitSaving:0}]:[]};
        }
        if(params.has('stale-chat-booking-row')&&ref==='rentalChat.getConversation')return params.has('access-revoked')?null:{...row,status:'pending_verification',idVerifyStatus:'processing',verificationWindowClosed:true,handoverDetails:null};
        if(params.has('price-card')&&ref==='rentalPriceState.list')return args?.bookingId==='booking-camera'?[{id:'price-one',status:window.__priceCardStatus??'awaiting_acceptance',currentTotal:100,newTotal:125,delta:25,createdAt:(window.__priceCardNow??=Date.now()),expiresAt:window.__priceCardNow+60000,serverNow:window.__priceCardNow}]:[];
        if(params.has('price-card')&&ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,...['older-price','newer-price'].map(id=>({_id:id,sender:'system',text:'Rental price proposal',meta:{type:'rental_price_proposal',priceAdjustmentId:'price-one'},at:Date.UTC(2029,11,28)+50000})),{_id:'fake-renter-price',sender:'renter',text:'My message',meta:{type:'rental_price_proposal',priceAdjustmentId:'price-one'},at:Date.UTC(2029,11,28)+60000}]};
        if(params.has('collection-only')&&ref==='rentalChat.getConversation') return {...row,status:'active',handoverDetails:null};
        if(params.has('collection-only')&&ref==='rentalRequests.context') return {...originalRenterQuery(ref,args),status:'active',actionReady:true,canRequestCollection:!params.has('collection-ineligible'),canRequestDelivery:false};
        if(ref==='rentalRequests.context'&&['refund','delivery'].includes(actionKind)) return {...originalRenterQuery(ref,args),canRequestRefund:actionKind==='refund',canRequestDelivery:actionKind==='delivery'};
        if(params.has('unavailable-link')&&ref==='rentalChat.getConversation')return null;
        if(ref==='rentalExtensions.state'&&params.has('rental-locked')) return {...originalRenterQuery(ref,args),locked:true};
        if(params.has('cancellation-version')&&ref==='rentalRequests.context')return {
          ...originalRenterQuery(ref,args),
          cancellationTermsVersion:params.get('cancellation-version'),
          cancellationKind:window.__liveCancellationKind??params.get('cancellation-kind')??'full_refund'
        };
        if(params.has('delivery-recovery')&&ref==='rentalDeliveryState.customerQuote')return params.get('delivery-recovery')==='read-error'&&!args?.readAttempt?Error('Private fixture delivery quote read failed'):params.get('delivery-recovery')==='missing'?null:{
          status:params.get('delivery-recovery')==='failed'?'failed':'checkout_open',hasPaymentSession:params.get('delivery-recovery')!=='failed',serverNow:Date.now(),expiresAt:Date.now()+60000,checkoutExpiresAt:Date.now()+60000,
          paymentReviewRequired:params.get('delivery-recovery')!=='failed',amountPence:2500,discountPence:0,creditAppliedPence:params.get('delivery-recovery')==='failed'?1000:0,deliveryLegs:'one_way',deliveryAddress:'Trafalgar Square, London',
        };
        if(params.has('delivery-recovery')&&ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,{_id:'delivery-recovery-row',sender:'system',text:'One-way delivery quote: £25.00. Review and accept before payment.',meta:{kind:'delivery_quote',quoteId:'sample-delivery'},at:Date.UTC(2029,11,28)+150000},...(params.has('gaffer-recovered')?[{_id:'gaffer-delivery-recovery',sender:'bot',text:'Open the current delivery quote in this rental chat.',meta:{kind:'delivery_quote',quoteId:'sample-delivery'},at:Date.UTC(2029,11,28)+150001}]:[])]};
        if(params.has('exchange-layout')&&ref==='rentalSwapState.activeExchangeForRenter'){
          if(params.get('exchange-layout')==='missing')return null;
          if(params.get('exchange-layout')==='estimate-error'&&!args?.readAttempt)return new Error('Private fixture exchange estimate failure');
          if(params.get('exchange-layout')?.endsWith('-error'))return {oldTitle:'Camera',newTitle:'Lens',status:'accepted',available:true,deltaPence:3000,restoredPence:0,serverNow:Date.now(),expiresAt:Date.now()+60000};

          return {oldTitle:'Camera',newTitle:'Lens',status:'sent',available:false,deltaPence:3000,restoredPence:0,serverNow:Date.now(),expiresAt:Date.now()-1000};
        }
        if(params.has('exchange-layout')&&ref==='activeExchangeConsent.offer'){
          if(params.get('exchange-layout')==='settlement-error'){
            if(!args?.readAttempt)return new Error('Private fixture exchange payment failure');
            return {supported:true,paymentState:'ready',deltaPence:3000};
          }
          return null;
        }
        if(params.has('exchange-layout')&&ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,{_id:'exchange-layout-row',sender:'system',text:'The team has shared an equipment change estimate.',meta:{kind:'active_exchange_estimate',exchangeId:'sample-exchange'},at:Date.UTC(2029,11,28)+150000}]};
        if(params.has('credit-layout')&&ref==='rentalRequests.context')return {...originalRenterQuery(ref,args),cancellationTermsVersion:'2026-10-v10'};
        if(params.has('credit-layout')&&ref==='rentalCreditOffers.get'){
          if(params.get('credit-layout')==='read-error'&&!args?.readAttempt)return new Error('Synthetic offer read failure');
          if(params.get('credit-layout')==='missing')return null;
          const expired=params.get('credit-layout')==='expired';
          return {status:'offered',eligible:!expired,enabled:true,bookingId:'booking-camera',amountPence:params.get('credit-layout')==='large'?128650000:2500,serverNow:Date.now(),expiresAt:Date.now()+(expired?-1000:60000)};
        }
        if(params.has('credit-layout')&&ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,{_id:'credit-layout-row',sender:'bot',text:'The team can review a proposed £25.00 account-credit option for this cancellation.',meta:{kind:'full_credit_offer',offerId:'sample-offer'},at:Date.UTC(2029,11,28)+150000}]};
        if(params.has('review-layout')&&ref==='reviewInvitations.eligibility'){
          if(params.get('review-layout')==='error'&&!args?.readAttempt)return new Error('Synthetic review eligibility error');
          if(params.get('review-layout')==='lost'&&window.__reviewPublished&&args?.readAttempt)return {reviewed:true,reviewStatus:'pending'};
          if(params.get('review-layout')==='failed'&&window.__retryReviewSubmit&&args?.readAttempt)return {reviewed:true,reviewStatus:'pending'};
          if(params.get('review-layout')==='failed')return {eligible:true,reviewStatus:'rejected',rejectedReview:{rating:2,text:'This was my earlier review text.',showProfilePhoto:false}};


          return params.get('review-layout')==='received'?{reviewed:true,reviewStatus:'pending'}:params.get('review-layout')==='ineligible'?{eligible:false,canCheck:false}:{eligible:true};
        }
        if(params.has('review-layout')&&ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,...(params.has('legacy-duplicate')?[{_id:'legacy-review-duplicate',sender:'system',text:'Previous review request',meta:{kind:'review_invitation'},at:Date.UTC(2029,11,28)+140000}]:[]),{_id:'review-layout-row',sender:'system',text:'Your rental is complete. Leave an honest review, whatever your experience.',meta:{kind:'review_invitation'},at:Date.UTC(2029,11,28)+150000}]};
        if(params.has('board06')&&ref==='rentalChat.messages'&&args?.bookingId){
          if(params.get('board06')==='schedule-request')return {...conversation,page:[...conversation.page,
            {_id:'valid-schedule-request',sender:'renter',text:'Please return the kit after the shoot.',at:Date.UTC(2029,11,28)+150000,meta:{type:'rental_change_request',kind:'handover',requestedHandover:{kind:'return',time:'19:00',lineIndexes:[0,1]}}},
            {_id:'legacy-schedule-request',sender:'renter',text:'Please discuss dates from my earlier request.',at:Date.UTC(2029,11,28)+160000,meta:{type:'rental_change_request',kind:'dates'}},
            ...['one_way','round_trip','collection_only','unknown'].map((leg,index)=>({_id:'delivery-request-'+leg,sender:'renter',text:'Please check courier options.',at:Date.UTC(2029,11,28)+170000+index,meta:{type:'rental_change_request',kind:'delivery',requestedDeliveryLegs:leg}})),
            {_id:'cancel-no-credit',sender:'renter',text:'I need to cancel.',at:Date.UTC(2029,11,28)+180000,meta:{type:'rental_change_request',kind:'cancel',cancellationKindAtRequest:'no_refund'}},
            {_id:'cancel-credit-choice',sender:'renter',text:'Please cancel and review my credit choice.',at:Date.UTC(2029,11,28)+190000,meta:{type:'rental_change_request',kind:'cancel',cancellationKindAtRequest:'full_refund',cancellationChoice:'credit'}},
            {_id:'refund-request',sender:'renter',text:'Please review the payment.',at:Date.UTC(2029,11,28)+200000,meta:{type:'rental_change_request',kind:'refund'}},
            {_id:'different-refund-decision',sender:'system',text:'Another refund request was declined.',at:Date.UTC(2029,11,28)+210000,meta:{type:'rental_change_decision',requestKind:'refund',outcome:'declined',changeRequestId:'unrelated',requestMessageId:'another-request'}},
            {_id:'matching-cancel-decision',sender:'system',text:'The team approved a follow-up under your rental terms.',at:Date.UTC(2029,11,28)+220000,meta:{type:'rental_change_decision',requestKind:'cancel',outcome:'approved',changeRequestId:'cancellation-request',requestMessageId:'cancel-credit-choice'}},
            {_id:'applied-date-request',sender:'renter',text:'Please move the dates.',at:Date.UTC(2029,11,28)+230000,meta:{type:'rental_change_request',kind:'dates',requestedStart:Date.UTC(2030,0,9),requestedEnd:Date.UTC(2030,0,11)}},
            {_id:'applied-date-decision',sender:'system',text:'The team agreed to the proposed dates.',at:Date.UTC(2029,11,28)+240000,meta:{type:'rental_change_decision',requestKind:'dates',outcome:'approved',changeRequestId:'dates-request-1',requestMessageId:'applied-date-request'}},
            {_id:'applied-date-confirmation',sender:'system',text:'The dates have changed.',at:Date.UTC(2029,11,28)+250000,meta:{type:'rental_change_applied',kind:'rental_dates_updated',changeRequestId:'dates-request-1'},rentalDateUpdate:{current:true,pending:false,count:1,items:[{title:'Sony FX3',qty:1,start:Date.UTC(2030,0,9),end:Date.UTC(2030,0,11),imageSources:[]}]}},
            {_id:'valid-schedule-decision',sender:'system',text:'The team can arrange the return time.',at:Date.UTC(2029,11,28)+260000,meta:{type:'rental_change_decision',requestKind:'handover',outcome:'approved',changeRequestId:'clock-request',requestMessageId:'valid-schedule-request'}},
            {_id:'valid-schedule-applied',sender:'system',text:'The return time changed.',at:Date.UTC(2029,11,28)+270000,meta:{type:'rental_change_applied',kind:'rental_handover_applied',leg:'return',changeRequestId:'clock-request',changes:[{title:'Sony FX3',qty:1,date:'2030-01-11',fromTime:'17:00',toTime:'19:00'}]}},
            {_id:'declined-delivery-decision',sender:'system',text:'The courier is unavailable at that time.',at:Date.UTC(2029,11,28)+280000,meta:{type:'rental_change_decision',requestKind:'delivery',outcome:'declined',changeRequestId:'delivery-request-1',requestMessageId:'delivery-request-round_trip'}},
            {_id:'wrong-kind-delivery-decision',sender:'system',text:'An unrelated date request was closed.',at:Date.UTC(2029,11,28)+290000,meta:{type:'rental_change_decision',requestKind:'dates',outcome:'closed',changeRequestId:'dates-request-2',requestMessageId:'delivery-request-round_trip'}},
          ]};
          const sameText='Historical wording: time changed and refund confirmed.';
          const scenarios={
            'legacy-text':{text:sameText},
            'malformed':{text:sameText,meta:{kind:'rental_handover_applied',leg:'pickup',changes:[{title:'Camera',qty:1,date:'2030-02-31',toTime:'12:00'}]}},
            'handover-approved':{text:'The team approved your pickup / return time request for arrangement. Your rental is unchanged.',meta:{type:'rental_change_decision',requestKind:'handover',outcome:'approved'}},
            'handover-closed':{text:'The team closed the previously approved time change request. Your rental is unchanged.',meta:{type:'rental_change_decision',requestKind:'handover',outcome:'closed',changeRequestId:'handover-request'}},
            'handover-applied':{text:'Pickup time applied for the Sony FX3 camera.',meta:{kind:'rental_handover_applied',leg:'pickup',changes:[{title:'Sony FX3 camera',qty:1,date:'2030-01-02',fromTime:'10:00',toTime:'12:00',imageSources:['/fixture-kit-request-camera.jpg']}],changeCount:2}},
            'return-applied-all':{text:'The return time changed for the whole rental.',meta:{kind:'rental_handover_applied',leg:'return',changes:[{title:'Sony FX3 camera',qty:1,date:'2030-01-04',fromTime:'17:00',toTime:'19:00'}],changeCount:1,unchangedListingCount:0}},
            'return-applied-partial':{text:'The camera return time changed.',meta:{kind:'rental_handover_applied',leg:'return',changes:[{title:'Sony FX3 camera',qty:1,date:'2030-01-04',fromTime:'17:00',toTime:'19:00'}],changeCount:1,unchangedListingCount:1}},
            'refund-review':{text:'The team approved your refund request for follow-up.',meta:{type:'rental_change_decision',requestKind:'refund',outcome:'approved'}},
            'refund-processing':{text:'One part of the £15.00 rental refund is processing.',meta:{kind:'rental_refund_status',status:'processing',amountPence:1500,settledAmountPence:600}},
            'refund-confirmed':{text:'The payment provider confirmed the full £15.00 rental refund.',meta:{kind:'rental_refund_status',status:'provider_confirmed',amountPence:1500,refundId:'refund-one'}},
            'refund-failed':{text:'A partial refund went through, but the rest needs checking.',meta:{kind:'rental_refund_status',status:'needs_review',amountPence:1500,settledAmountPence:600}},
            'extension-confirmed':{text:'The complete extension receipt is available.',meta:{kind:'extension_confirmed'},rentalExtensionConfirmation:{items:[{title:'Sony FX3',qty:1,end:Date.UTC(2030,0,4),imageSources:['/fixture-kit-request-camera.jpg']}],count:1,returnTime:'18:00',cardPaidPence:2000,creditAppliedPence:1000}},
            'addition-confirmed':{text:'The complete addition receipt is available.',meta:{kind:'equipment_addition_applied'},rentalAdditionConfirmation:{title:'Sony 24–70mm',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),imageSources:['/fixture-kit-request-camera.jpg'],cardPaidPence:2000,creditAppliedPence:1000,securityChargePence:500}},
            'delivery-receipt':{text:'Earlier delivery receipt. Check your rental for current delivery details.',meta:{kind:'delivery_paid',deliveryOutcome:{status:'historical_receipt',receiptId:'fixture-delivery-receipt',legs:'collection_only',amountPence:1500,creditAppliedPence:1000,cardPaidPence:500}}},
            'refund-large':{text:'A partial refund went through, but the rest needs checking.',meta:{kind:'rental_refund_status',status:'needs_review',amountPence:128650000,settledAmountPence:60000}}
          };
          const scenario=scenarios[params.get('board06')];
          if(scenario)return {...conversation,page:[...conversation.page,{_id:'board06-update',sender:'system',at:Date.UTC(2029,11,28)+150000,...scenario},
            ...(params.get('board06') === 'handover-closed' ? [
              {_id:'decision-old-matching',sender:'system',at:Date.UTC(2029,11,28)+145000,text:scenarios['handover-approved'].text,meta:{...scenarios['handover-approved'].meta,changeRequestId:'handover-request'}},
              {_id:'decision-old-distinct',sender:'system',at:Date.UTC(2029,11,28)+146000,text:scenarios['handover-approved'].text,meta:{...scenarios['handover-approved'].meta,changeRequestId:'other-handover-request'}},
            ] : []),
            ...(params.get('board06') === 'refund-confirmed' ? [
              {_id:'refund-old-matching',sender:'system',at:Date.UTC(2029,11,28)+145000,text:scenarios['refund-failed'].text,meta:{...scenarios['refund-failed'].meta,refundId:'refund-one'}},
              {_id:'refund-old-distinct',sender:'system',at:Date.UTC(2029,11,28)+146000,text:scenarios['refund-failed'].text,meta:{...scenarios['refund-failed'].meta,refundId:'refund-two'}},
            ] : [])]};
        }
        if(visionBooking){
          if(ref==='rentalChat.getConversation')return visionBooking;
          if(ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,{
            _id:'verification-visual-message',sender:'system',text:'Latest verification update.',
            meta:{kind:'verification_update',status:visionBooking.idVerifyStatus,...(verificationVariant==='approved-attention'?{pickupIssue:'expires'}:{})},
            ...(verificationVariant==='checking'?{currentVerificationChecks:{identity:'processing'}}:{}),
            at:Date.UTC(2029,11,28)+120000
          }]};
        }
        if(params.has('verification-cancelled')){
          if(ref==='rentalChat.getConversation')return {...row,status:'cancelled',idVerifyStatus:'requires_input',verificationWindowClosed:true,handoverDetails:null};
          if(ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,{_id:'verification-cancelled-history',sender:'system',text:'Past verification update.',meta:{kind:'verification_update',status:'requires_input'},verificationSuperseded:true,at:Date.UTC(2029,11,28)+120000}]};
        }
        if(params.has('verification-window-closed')||params.has('verification-window-closed-input')||params.has('verification-needs-input')){
          const requiresInput=params.has('verification-window-closed-input')||params.has('verification-needs-input');
          if(ref==='rentalChat.getConversation')return {...row,status:'pending_verification',idVerifyStatus:requiresInput?'requires_input':'processing',verificationWindowClosed:!params.has('verification-needs-input'),diditProviderPendingRevision:params.has('pending-revision')?4:null,verificationRetryPending:params.has('retry-unconfirmed'),handoverDetails:null};
          if(ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,{_id:requiresInput?'verification-input-after-cutoff':'verification-processing-after-cutoff',sender:'system',text:requiresInput?'Didit needs a replacement document. Continue verification below.':'Verification is still processing. Continue verification here.',meta:{kind:'verification_update',status:requiresInput?'requires_input':'processing'},...(params.has('verification-needs-input')?{currentVerificationChecks:{identity:'approved',selfie:'approved',address:'requires_input'}}:{}),at:Date.UTC(2029,11,28)+120000}]};
        }
        return originalRenterQuery(ref,args);
      };
      </script><script src="/bundle.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-renter-chat-audit-"));
  const attached = !!process.env.DBC_CDP_URL;
  let chrome = attached ? null : (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: process.env.CHROME_BIN || "/opt/google/chrome/chrome", debuggingPort: process.env.CHROME_DEBUG_PORT || "0" })).chrome;
  let client;
  try {
    let port = process.env.CHROME_DEBUG_PORT || (attached ? new URL(process.env.DBC_CDP_URL).port : undefined);
    for (let i=0; !port && i<100; i++) { try { port=global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port, "Headless Chrome starts for the isolated renter fixture");
    if (!attached) process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;
    try {
      client=await connect();
    } catch (error) {
      if (!attached) throw error;
      console.error(`Shared Chrome debugger failed (${error.message}); launching a fresh browser.`);
      chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: process.env.CHROME_BIN || "/opt/google/chrome/chrome", debuggingPort: "0" })).chrome;
      process.env.DBC_CDP_URL=`http://127.0.0.1:${global.__dbcLaunch0.port}`;
      client=await connect();
    }
    await client.cmd("Page.enable");
    if (process.env.DBC_SAME_TIME_EXTENSION_PAYMENT_ONLY === '1') {
      for(const width of [320,1280]) for(const mode of ['same','pages']) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&extension-payment-same-time=${mode}#chat`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="tie-latest"]')`);i++)await wait(45);
        if(mode==='pages') {
          await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText.trim()==='Earlier messages')?.click()`);
          for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('All earlier messages loaded')`);i++)await wait(45);
        }
        const state=await client.evaluate(`({latest:!!document.querySelector('[data-message-id="tie-latest"] [data-testid="extension-payment-unavailable"]'),old:!!document.querySelector('[data-message-id="tie-old"]'),links:[...document.querySelectorAll('a[href*="checkout.stripe"]')].map(a=>a.href)})`);
        assert.equal(state.latest,true,`${width}px ${mode}: latest incomplete update must remain visible: ${JSON.stringify(state)}`);
        assert.equal(state.old,false,`${width}px ${mode}: equal timestamps must not revive an older payment card`);
        assert.deepEqual(state.links,[]);
      }
      for(const width of [320,1280]) for(const order of ['missing','equal','older-missing']) for(const mode of ['same','pages']) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&extension-payment-same-time=${mode}&tie-order=${order}#chat`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="tie-latest"]')`);i++)await wait(45);
        if(mode==='pages') {
          await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText.trim()==='Earlier messages')?.click()`);
          for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('All earlier messages loaded')`);i++)await wait(45);
        }
        const state=await client.evaluate(`({recovery:document.querySelectorAll('[data-testid="extension-payment-unavailable"]').length,pay:document.querySelectorAll('[data-testid="extension-payment-chat-link"]').length,old:!!document.querySelector('[data-message-id="tie-old"]'),latest:!!document.querySelector('[data-message-id="tie-latest"]')})`);
        assert.equal(state.recovery,1,`${width}px ${mode} ${order}: ambiguous timestamps must show recovery: ${JSON.stringify(state)}`);
        assert.equal(state.pay,0,`${width}px ${mode} ${order}: ambiguous timestamps cannot expose a payment link`);
        assert.notEqual(state.old,state.latest,'Only one recovery card remains');
      }
      for(const width of [320,1280]) for(const mode of ['same','pages']) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&link-audit=1&extension-payment-same-time=${mode}&tie-order=older-tie#chat`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="tie-latest"]')`);i++)await wait(45);
        if(mode==='pages') {
          await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText.trim()==='Earlier messages')?.click()`);
          for(let i=0;i<80&&!await client.evaluate(`document.body.innerText.includes('All earlier messages loaded')`);i++)await wait(45);
        }
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="tie-latest"] [data-testid="extension-payment-chat-link"]')`);i++)await wait(45);
        const state=await client.evaluate(`({latest:!!document.querySelector('[data-message-id="tie-latest"] [data-testid="extension-payment-chat-link"]'),recovery:document.querySelectorAll('[data-testid="extension-payment-unavailable"]').length,old:!!document.querySelector('[data-message-id="tie-old"]'),text:document.querySelector('[data-message-id="tie-latest"]')?.innerText,fixture:window.__query('rentalExtensions.state',{bookingId:'booking-camera'})})`);
        assert.equal(state.latest,true,`${width}px ${mode}: an unambiguous latest payment remains actionable: ${JSON.stringify(state)}`);
        assert.equal(state.recovery,0);assert.equal(state.old,false);
      }
      console.log('PASS equal-time extension updates use creation order across one or multiple pages.');return;
    }
    if (process.env.DBC_SUPERSEDED_MALFORMED_PAYMENT_ONLY === '1') {
      for (const width of [320, 1280]) for (const issue of ['empty', 'missing']) for (const target of ['old-payment-audit', 'bad-payment-audit']) {
        await client.cmd('Emulation.setDeviceMetricsOverride', {width, height:900, deviceScaleFactor:1, mobile:width<600});
        await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&malformed-extension-payment=${issue}&renter-action=ordinary&extensionPaymentMessage=${target}#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.getAttribute('data-testid')==='extension-payment-unavailable'`);i++)await wait(45);
        const state=await client.evaluate(`(()=>({focused:document.activeElement?.getAttribute('data-testid'),latest:document.querySelector('[data-message-id="bad-payment-audit"]')?.innerText??'',old:!!document.querySelector('[data-message-id="old-payment-audit"]'),paymentLinks:[...document.querySelectorAll('a[href*="checkout.stripe"]')].map(a=>a.href),overflow:document.documentElement.scrollWidth>innerWidth}))()`);
        assert.equal(state.focused,'extension-payment-unavailable',`${width}px ${issue} ${target}: ${JSON.stringify(state)}`);
        assert.match(state.latest,/payment details are unavailable/i);
        assert.equal(state.old,false,'A newer incomplete update supersedes the older payment card');
        assert.deepEqual(state.paymentLinks,[],'No stale payment link is exposed');
        assert.equal(state.overflow,false);
      }
      console.log('PASS incomplete latest extension updates supersede old cards and linked messages focus recovery.');return;
    }
    if (process.env.DBC_MALFORMED_EXTENSION_PAYMENT_ONLY === '1') {
      await client.cmd('Runtime.enable');const renderErrors=[];client.on(event=>{if(event.method==='Runtime.consoleAPICalled'&&event.params?.type==='error')renderErrors.push(event.params.args.map(arg=>arg.description??arg.value).join(' '))});
      for (const [width, height] of [[320, 667], [1280, 900]]) for (const role of ['renter', 'owner']) for (const issue of ['null', 'image', 'date', 'days']) {
        await client.cmd('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:width<600});
        await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/?malformed-extension-payment=${issue}&${role === 'owner' ? 'list-actions=owner' : 'renter-action=ordinary'}`});
        await wait(600);
        const result = await client.evaluate(`(()=>{const message=document.querySelector('[data-message-id="bad-payment-audit"]');return {text:document.body.innerText,message:message?.innerText??'',links:message?.querySelectorAll('a[href*="stripe"]').length??0,composer:!!document.querySelector('textarea'),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
        assert(result.composer&&!result.overflow, `${role} ${width}px ${issue} keeps the chat usable: ${JSON.stringify(result)} ${JSON.stringify(renderErrors)}`);
        assert.match(result.message, /payment details are unavailable/i, `${role} ${width}px ${issue}: ${JSON.stringify(result)}`);
        assert.equal(result.links,0,'Incomplete payment data must not expose a Stripe link');
        assert.doesNotMatch(result.text,/CHAT UNAVAILABLE|Something went wrong/);
        if(role==='renter' && issue==='null') {
          const interaction = await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="bad-payment-audit"]');const button=[...card.querySelectorAll('button')].find(el=>el.textContent.includes('Message the team'));const before={mutations:window.__mutations.length,actions:window.__actions.length};button?.click();return {exists:!!button,focused:document.activeElement?.tagName==='TEXTAREA',mutations:window.__mutations.length-before.mutations,actions:window.__actions.length-before.actions}})()`);
          assert.deepEqual(interaction,{exists:true,focused:true,mutations:0,actions:0},'Message the team focuses the composer without escalating or sending');
        }
        if(width===320&&issue==='null') {
          await client.evaluate(`document.querySelector('[data-message-id="bad-payment-audit"]').scrollIntoView({block:'center'})`);await wait(100);
          fs.writeFileSync(`/tmp/dbc-chat-malformed-payment-${role}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
      }
      console.log('PASS malformed extension-payment metadata keeps renter and owner chats usable without a payment link.');return;
    }
    if (process.env.DBC_MALFORMED_EXTENSION_ONLY === '1') {
      for (const [width, height] of [[320, 667], [1280, 900]]) {
        for (const role of ['renter', 'owner']) {
          await client.cmd('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:width<600});
          await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/?malformed-extension&${role === 'owner' ? 'list-actions=owner' : 'renter-action=ordinary'}`});
          await wait(600);
          const result = await client.evaluate(`(()=>{const message=document.querySelector('[data-message-id="bad-extension-audit"]');return {text:document.body.innerText,message:message?.innerText??'',actions:message?.querySelectorAll('button,a').length??0,composer:!!document.querySelector('textarea'),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
          assert(result.composer&&!result.overflow, `${role} ${width}px keeps a usable chat: ${JSON.stringify(result)}`);
          assert.match(result.message, /couldn.t load this extension/i, JSON.stringify(result));
          assert.equal(result.actions, 0, 'Damaged estimate exposes no price or action');
          assert.doesNotMatch(result.text, /CHAT UNAVAILABLE|Something went wrong/);
          if (width === 320) {
            await client.evaluate(`document.querySelector('[data-message-id="bad-extension-audit"]').scrollIntoView({block:'center'})`);
            await wait(100);
            fs.writeFileSync(`/tmp/dbc-chat-malformed-extension-${role}-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          }
        }
      }
      console.log('PASS malformed extension quote preserves renter and owner chats without actionable price.');return;
    }
    if (process.env.DBC_MALFORMED_CATALOGUE_ONLY === '1') {
      for (const [width, height] of [[320, 667], [1280, 900]]) {
        for (const role of ['renter', 'owner']) {
          await client.cmd('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:width<600});
          await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/?malformed-catalogue&${role === 'owner' ? 'list-actions=owner' : 'renter-action=ordinary'}`});
          await wait(600);
          const result = await client.evaluate(`(()=>{const partial=document.querySelector('[data-message-id="bad-catalogue-audit"]'),empty=document.querySelector('[data-message-id="empty-catalogue-audit"]'),cards=[...partial?.querySelectorAll('[data-testid="gaffer-catalogue-card"]')??[]],unsafe=cards.find(card=>card.innerText.includes('Unsafe route'));return {text:document.body.innerText,partial:partial?.innerText??'',empty:empty?.innerText??'',cards:cards.length,validHref:partial?.querySelector('[data-testid="gaffer-catalogue-card-link"]')?.getAttribute('href'),unsafeActions:unsafe?.querySelectorAll('a,button').length??-1,badIdAction:!!partial?.querySelector('[data-testid="gaffer-catalogue-request-change"]'),emptyActions:empty?.querySelectorAll('a,button').length??0,composer:!!document.querySelector('textarea'),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
          assert(result.composer&&!result.overflow, `${role} ${width}px keeps a usable chat: ${JSON.stringify(result)}`);
          assert.match(result.partial, /Here are your gear suggestions/, `${role} ${width}px should retain the suggestion: ${JSON.stringify(result)}`);
          assert.match(result.partial, /Usable camera/);
          assert.match(result.partial, /Some listing details are unavailable/);
          assert.equal(result.cards, 2, 'Only entries with a readable title become cards');
          assert.equal(result.validHref, '/gear/sony-fx3', 'The safe listing remains viewable');
          assert.equal(result.unsafeActions, 0, 'An unsafe listing path cannot create an action');
          assert.equal(result.badIdAction, false, 'A malformed listing ID cannot create a rental action');
          assert.match(result.empty, /I could not load that suggestion/);
          assert.match(result.empty, /Listing details are unavailable/);
          assert.equal(result.emptyActions, 0, 'Missing listing data does not produce an action');
          assert.doesNotMatch(result.text, /CHAT UNAVAILABLE|Something went wrong/);
          if (width === 320) {
            await client.evaluate(`document.querySelector('[data-message-id="empty-catalogue-audit"]').scrollIntoView({block:'center'})`);
            await wait(100);
            fs.writeFileSync(`/tmp/dbc-chat-malformed-catalogue-${role}-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          }
        }
      }
      console.log('PASS malformed Gaffer catalogue entries preserve renter and owner chats and usable listings.');return;
    }
    if (process.env.DBC_INVALID_MESSAGE_TIME_ONLY === '1') {
      for (const [width, height] of [[320, 667], [1280, 900]]) {
        for (const role of ['renter', 'owner']) {
          await client.cmd('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:width<600});
          await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/?invalid-message-time&${role === 'owner' ? 'list-actions=owner' : 'renter-action=ordinary'}`});
          await wait(600);
          const result = await client.evaluate(`({text:document.body.innerText, composer:!!document.querySelector('textarea'), overflow:document.documentElement.scrollWidth>innerWidth})`);
          assert.match(result.text, /A message with unavailable time/, `${role} ${width}px keeps a message with an invalid timestamp visible`);
          assert.match(result.text, /A message with a non-finite time/, `${role} ${width}px keeps a message with a non-finite timestamp visible`);
          assert.match(result.text, /Date unavailable/);
          assert.match(result.text, /Time unavailable/);
          assert(result.composer && !result.overflow, `${role} ${width}px retains a usable, fitting conversation: ${JSON.stringify(result)}`);
          assert.doesNotMatch(result.text, /Invalid Date|Something went wrong/);
          if (width === 320) fs.writeFileSync(`/tmp/dbc-chat-invalid-time-${role}-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
      }
      console.log('PASS invalid message timestamps leave renter and owner chats usable at phone and desktop widths.');return;
    }
    if (process.env.DBC_RENTER_ACCOUNT_SWITCH_ONLY === '1') {
      for (const [width, height] of [[320, 667], [1280, 900]]) {
        await client.cmd('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:width<600});
        await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/`});
        for (let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Your conversations"] button')`);i++) await wait(50);
        await client.evaluate(`window.__setFocus('booking-camera', 1)`);
        await wait(100);
        const before = await client.evaluate(`document.querySelector('[aria-label="Your conversations"] button[aria-current="true"]')?.innerText`);
        assert(before?.includes('Sony FX3'), `Initial account selection: ${before}`);
        await client.evaluate(`(()=>{const pages=window.__pages,query=window.__query;window.__newAccountBookingReads=[];window.__pages=(ref,args)=>window.__fixtureToken==='synthetic-renter-b'&&ref==='rentalChat.minePage'?{results:[],status:'Exhausted',loadMore:()=>{}}:pages(ref,args);window.__query=(ref,args)=>{if(window.__fixtureToken==='synthetic-renter-b'&&ref==='rentalChat.getConversation'){window.__newAccountBookingReads.push(args.bookingId);return null}return query(ref,args)};window.__fixtureToken='synthetic-renter-b';window.__setFocus(undefined,2)})()`);
        await wait(200);
        const after = await client.evaluate(`({selected:document.querySelector('[aria-label="Your conversations"] button[aria-current="true"]')?.innerText,bookingReads:window.__newAccountBookingReads})`);
        assert(after.selected?.includes('General conversation') && after.bookingReads.length===0, `${width}px new account starts with its own support chat without querying the previous rental: ${JSON.stringify(after)}`);
        fs.writeFileSync(`/tmp/dbc-renter-account-switch-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS renter account change resets conversation selection at phone and desktop widths.');return;
    }
    if (process.env.DBC_RENTER_NOTIFICATION_LAYOUT_ONLY === '1') {
      for (const [width, height, ios] of [[320, 667, true], [390, 844, true], [1280, 900, false]]) {
        await client.cmd('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: 1, mobile: ios});
        await client.cmd('Emulation.setUserAgentOverride', {userAgent: ios ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1' : 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130 Safari/537.36', platform: ios ? 'iPhone' : 'Linux x86_64'});
        await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/`});
        for (let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Chat notifications"]')`);i++) await wait(50);
        const layout=await client.evaluate(`(()=>{const card=document.querySelector('[aria-label="Chat notifications"]'),paragraph=card?.querySelector('p'),buttons=[...(card?.querySelectorAll('button')??[])],p=paragraph?.getBoundingClientRect();return {text:card?.innerText,wrapped:!!paragraph&&paragraph.scrollWidth<=paragraph.clientWidth+1,buttonsClear:buttons.length===2&&buttons.every(button=>{const r=button.getBoundingClientRect();return r.height>=44&&r.top>=p.bottom-1&&button.scrollWidth<=button.clientWidth+1}),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
        assert(layout.text&&layout.wrapped&&layout.buttonsClear&&!layout.overflow,`${width}px notification invitation: ${JSON.stringify(layout)}`);
        assert(ios ? layout.text.includes('Add to Home Screen') : layout.text.includes('Installing the app is optional'));
        fs.writeFileSync(`/tmp/dbc-notification-in-chat-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS renter chat notification invitation layout at 320px, 390px and 1280px.');
      return;
    }
    if (process.env.DBC_RENTER_SHORT_VIEWPORT_ONLY === '1') {
      for (const height of [480,568,640]) {
        const width=320;
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?kit-request-card&short=${height}`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Your conversations"]')&&!!document.querySelector('textarea')`);i++)await wait(50);
        await wait(300);
        const geometry=await client.evaluate(`(()=>{const root=document.querySelector('[aria-label="Your conversations"]')?.parentElement, messages=root?.querySelector('[class*="messages"]'),composer=root?.querySelector('textarea'),m=messages?.getBoundingClientRect(),c=composer?.getBoundingClientRect();return {width:document.documentElement.scrollWidth,messageTop:m?.top,messageBottom:m?.bottom,messageHeight:m?.height,composerTop:c?.top,composerBottom:c?.bottom}})()`);
        fs.writeFileSync(`/tmp/dbc-renter-short-${height}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert(geometry.width<=width&&geometry.messageHeight>=100&&geometry.messageBottom<=geometry.composerTop&&geometry.composerBottom<=height,`Renter chat and composer stay usable on ${width}×${height}: ${JSON.stringify(geometry)}`);
      }
      console.log('PASS renter chat transcript and composer at short phone heights.');return;
    }
    if (process.env.DBC_RENTER_CHAT_LAYOUT_AUDIT_ONLY === '1') {
      await client.cmd("Network.enable");
      await client.cmd("Network.setBlockedURLs", { urls: ["https://*"] });
      for (const width of [320,390,768,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 1, mobile: width<600 });
        for (const mode of ["general", "kit-request-card"]) {
          await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?${mode}` });
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Your conversations"]')`);i++)await wait(50);
          await wait(500);
          const geometry=await client.evaluate(`(()=>{const root=document.querySelector('[aria-label="Your conversations"]')?.parentElement,conversation=root?.querySelector('[class*="conversation"]'),messages=root?.querySelector('[class*="messages"]'),composer=root?.querySelector('textarea');const rect=e=>e?{top:e.getBoundingClientRect().top,bottom:e.getBoundingClientRect().bottom,width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth,scrollHeight:e.scrollHeight,clientHeight:e.clientHeight}:null;return {width:document.documentElement.scrollWidth,root:rect(root),conversation:rect(conversation),messages:rect(messages),composer:rect(composer),body:document.body.innerText.slice(0,250)}})()`);
          console.log(width,mode,JSON.stringify(geometry));
          assert(geometry.width<=width, 'Page must not overflow horizontally');
          if (width === 1280) {
            const directoryFit=await client.evaluate(`(()=>{const directory=document.querySelector('[aria-label="Your conversations"]'),label=directory?.querySelector('button strong');if(!directory||!label)return null;const original=label.textContent;label.textContent='Sony FX3 full-frame cinema camera and professional lens package with accessories';const d=directory.getBoundingClientRect(),button=label.closest('button').getBoundingClientRect(),result={fits:directory.scrollWidth<=directory.clientWidth+1,buttonFits:button.left>=d.left-1&&button.right<=d.right+1,documentFits:document.documentElement.scrollWidth<=innerWidth};label.textContent=original;return result})()`);
            assert(directoryFit?.fits&&directoryFit.buttonFits&&directoryFit.documentFits,`Long conversation names do not push controls outside the directory: ${JSON.stringify(directoryFit)}`);
          }
          fs.writeFileSync(`/tmp/dbc-renter-chat-layout-${mode}-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
          if (mode === "kit-request-card") {
            await client.evaluate(`(()=>{const e=document.querySelector('[class*="messages"]');e.scrollTop=e.scrollHeight;})()`);
            await wait(300);
            const kit=await client.evaluate(`(()=>{const grid=document.querySelector('[class*="rentalItemsGrid"]');if(!grid)return null;const p=grid.getBoundingClientRect();return {width:p.width,scrollWidth:grid.scrollWidth,clientWidth:grid.clientWidth,items:[...grid.children].map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom}}),left:p.left,right:p.right}})()`);
            assert(kit && kit.items.length>=2, "Fixture includes multiple rental items");
            if (process.env.DBC_RENTER_LOCAL_IMAGES === '1') {
              for(let i=0;i<60&&!await client.evaluate(`(()=>{const imgs=[...document.querySelectorAll('[data-testid="rental-items-in-chat"] img')];return imgs.length===2&&imgs.every(img=>img.complete&&img.naturalWidth>0)})()`);i++)await wait(50);
              const photos=await client.evaluate(`([...document.querySelectorAll('[data-testid="rental-items-in-chat"] img')].map(img=>({src:img.getAttribute('src'),loaded:img.complete&&img.naturalWidth>0})))`);
              assert.deepEqual(photos,[{src:'/fixture-kit-request-camera.jpg',loaded:true},{src:'/fixture-extension-lens.jpg',loaded:true}],`Real renter chat displays both supplied listing images: ${JSON.stringify(photos)}`);
            }
            if(width<=640) {
              assert(kit.scrollWidth<=kit.clientWidth+1, "Kit items must not scroll horizontally");
              assert(kit.items.every(item=>item.left>=kit.left-1&&item.right<=kit.right+1), "Each item fits the chat width");
              assert(kit.items[1].top>=kit.items[0].bottom-1, "Each kit item has its own row");
            }
            fs.writeFileSync(`/tmp/dbc-renter-chat-layout-scrolled-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
          }
        }
      }
      await client.cmd("Network.setBlockedURLs", { urls: [] });
      return;
    }
    if (process.env.DBC_REPEAT_NOTIFICATION_ONLY === '1') {
      await client.cmd('Network.enable');
      await client.cmd('Network.setBlockedURLs', { urls:['https://*'] });
      for (const width of [320, 1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/?direct-old=1&repeat-notification=${width}`});
        const selected = `document.querySelector('[aria-label="Your conversations"] button[aria-current="true"] strong')?.textContent`;
        for (let i=0;i<100&&!await client.evaluate(`(${selected})?.includes('Sony FX3')`);i++) await wait(35);
        assert.match(await client.evaluate(selected), /Sony FX3/);
        await client.evaluate(`document.querySelector('[aria-label="Your conversations"] button').click()`);
        for (let i=0;i<100&&await client.evaluate(selected)!=='General conversation';i++) await wait(35);
        assert.equal(await client.evaluate(selected), 'General conversation');
        // The account still has its original focus value when opening the same deep link again.
        await client.evaluate(`window.__setFocus('booking-camera', 1)`);
        for (let i=0;i<100&&!await client.evaluate(`(${selected})?.includes('Sony FX3')`);i++) await wait(35);
        assert.match(await client.evaluate(selected), /Sony FX3/, 'The same booking notification reopens its rental after switching to support in the warm tab');
      }
      console.log('PASS repeat push target restores the exact rental from another conversation.');
      return;
    }
    async function checkLaterPickupHandover() {
      await client.cmd("Network.enable");
      await client.cmd("Network.setBlockedURLs", { urls: ["https://*"] });
      const base = `http://127.0.0.1:${server.address().port}/`;
      for (const width of [320,390,768,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width<600 });
        for (const [status,copy,action,label] of [["needs_verification","New check required","Verify now","Verify before your next handover"],["unknown","Verification needs checking","Check status","Check verification for your next handover"]]) {
          const query=`?later-pickup=${status}`;
          await client.cmd("Page.navigate", { url: base + query });
          for(let index=0;index<100&&!await client.evaluate(`location.search===${JSON.stringify(query)} && !!document.querySelector('[data-testid="renter-handover-details"]')`);index++) await wait(50);
          await client.evaluate(`(()=>{const toggle=document.querySelector('[data-testid="renter-handover-details"] button');if(toggle?.getAttribute('aria-expanded')==='false'&&getComputedStyle(toggle).display!=='none')toggle.click()})()`);
          await wait(350);
          const outcome=await client.evaluate(`(()=>{
            const handover=document.querySelector('[data-testid="renter-handover-details"]');
            const verification=document.querySelector('[data-testid="renter-later-pickup-verification"]');
            const notice=verification?.parentElement, action=verification?.getBoundingClientRect(), panel=notice?.getBoundingClientRect();
            const returnMap=handover?.querySelector('[data-testid="renter-handover-return-map-link"]');
            return {body:document.body.innerText,width:document.documentElement.scrollWidth,
              verification:verification?.innerText,href:verification?.getAttribute('href'),actionLabel:verification?.getAttribute('aria-label'),
              status:notice?.innerText,scope:notice?.dataset.state,fits:!!action&&!!panel&&action.height>=44&&action.left>=panel.left&&action.right<=panel.right&&notice.scrollWidth<=notice.clientWidth,
              handoverLabel:handover?.getAttribute('aria-label'),phone:handover?.querySelector('a[href^="tel:"]')?.getAttribute('href'),
              returnLink:!!returnMap?.getBoundingClientRect().width,pickupLink:!!handover?.querySelector('[data-testid="renter-handover-map-link"]')};
          })()`);
          assert.match(outcome.body,/DB Cinema Rentals/);
          assert.equal(outcome.verification,action);
          assert.equal(outcome.actionLabel,label);
          assert.match(outcome.status??"",new RegExp(copy));
          assert.equal(outcome.scope,status);
          assert(outcome.fits,`Later handover status and action fit at ${width}px`);
          assert.equal(outcome.href,"/account/verification/booking-camera");
          assert.equal(outcome.handoverLabel,"Return and contact details");
          assert.match(outcome.body,/Please meet outside Waterstones/);
          assert(outcome.width<=width&&outcome.returnLink&&!outcome.pickupLink&&outcome.phone,JSON.stringify(outcome));
          const shot=await client.cmd("Page.captureScreenshot",{format:"png"});
          fs.writeFileSync(`/tmp/dbc-chat-later-pickup-${status}-${width}.png`,Buffer.from(shot.data,"base64"));
        }
      }
      await client.cmd("Network.setBlockedURLs", { urls: [] });
    }
    async function checkHandoverPrivacyGates() {
      await client.cmd("Network.enable");
      await client.cmd("Network.setBlockedURLs", { urls: ["https://*"] });
      const base = `http://127.0.0.1:${server.address().port}/`;
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width<600 });
        for (const gate of ["unpaid","unverified","unconfirmed"]) {
          const query=`?handover-gate=${gate}`;
          await client.cmd("Page.navigate", { url: base + query });
          for(let index=0;index<100&&!await client.evaluate(`location.search===${JSON.stringify(query)} && !!document.querySelector('[data-conversation-scope]')`);index++) await wait(50);
          await wait(100);
          const outcome=await client.evaluate(`(()=>({
            section:!!document.querySelector('[data-testid="renter-handover-details"]'),
            phoneLinks:[...document.querySelectorAll('a[href^="tel:"]')].map(link=>link.href),
            pageText:document.body.innerText,
            documentWidth:document.documentElement.scrollWidth,
            gate:new URLSearchParams(location.search).get('handover-gate')
          }))()`);
          assert.equal(outcome.gate,gate);
          assert.equal(outcome.section,false,`Pickup and return details stay hidden before the ${gate} gate at ${width}px`);
          assert(!outcome.phoneLinks.some(href=>href.includes("+447933019849")),`Leo's phone is not exposed before the ${gate} gate at ${width}px`);
          assert(!outcome.pageText.includes("The Grand Building")&&!outcome.pageText.includes("Please meet outside Waterstones"),`Pickup address and handover instructions stay private before the ${gate} gate at ${width}px`);
          assert(outcome.documentWidth<=width,`The gated renter conversation remains within ${width}px`);
          if(width===320&&gate==="unverified")fs.writeFileSync("/tmp/dbc-renter-handover-before-gates-320.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        }
      }
      await client.cmd("Network.setBlockedURLs", { urls: [] });
    }
    async function checkAuthorizedHandoverResponsive() {
      await client.cmd("Network.enable");
      await client.cmd("Network.setBlockedURLs", { urls: ["https://*"] });
      const base = `http://127.0.0.1:${server.address().port}/`;
      for (const width of [320,390,768,1023,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: width===768 ? 650 : 900, deviceScaleFactor: 1, mobile: width<600 });
        await client.cmd("Page.navigate", { url: base + "?renter-action=dates" });
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-handover-details"]')`);index++) await wait(50);
        const collapsed=await client.evaluate(`(()=>{const section=document.querySelector('[data-testid="renter-handover-details"]'),button=section?.querySelector('button'),call=section?.querySelector(':scope > a'),rect=call?.getBoundingClientRect(),number=call?.querySelector('strong')?.getBoundingClientRect();return{visible:!!section,expanded:button?.getAttribute('aria-expanded'),phone:call?.href,accessibleLabel:call?.getAttribute('aria-label'),callWidth:rect?.width,callHeight:rect?.height,numberWidth:number?.width,numberHeight:number?.height,text:section?.innerText,documentWidth:document.documentElement.scrollWidth}})()`);
        assert(collapsed.visible,`Authorized paid, verified and confirmed fixture shows renter handover details at ${width}px`);
        assert.equal(collapsed.phone,"tel:+447933019849");
        assert.match(collapsed.accessibleLabel,/Call Leo at \+44 7933 019849/);
        assert(collapsed.documentWidth<=width,`Authorized handover fits ${width}px`);
        if(width<1024){
          assert.equal(collapsed.expanded,"false");
          assert(collapsed.callWidth>=44&&collapsed.callHeight>=44,`Mobile call action remains tappable at ${width}px`);
          assert(collapsed.numberWidth<=1.5&&collapsed.numberHeight<=1.5,`Mobile header does not cram the phone number inline at ${width}px`);
          fs.writeFileSync(`/tmp/dbc-renter-handover-collapsed-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
          await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"] button').click()`);
        }
        const expanded=await client.evaluate(`(()=>{const section=document.querySelector('[data-testid="renter-handover-details"]'),address=section?.querySelector('[data-same-location] strong'),call=section?.querySelector(':scope > a'),number=call?.querySelector('strong'),map=section?.querySelector('[data-testid="renter-handover-map-link"]');return{expanded:section?.querySelector('button')?.getAttribute('aria-expanded'),address:address?.innerText,phone:number?.innerText,phoneHref:call?.href,numberRect:number?.getBoundingClientRect().toJSON(),mapRect:map?.getBoundingClientRect().toJSON(),callRect:call?.getBoundingClientRect().toJSON(),width:document.documentElement.scrollWidth}})()`);
        assert(expanded.address?.includes("The Grand Building")&&expanded.address.includes("WC2N 5EJ"),`Full pickup and return address is available after opening details at ${width}px: ${JSON.stringify(expanded)}`);
        assert.equal(expanded.phone,"+44 7933 019849");
        assert.equal(expanded.phoneHref,"tel:+447933019849");
        assert(expanded.width<=width,`Expanded handover remains within ${width}px`);
        if(width<1024)assert(expanded.numberRect.width>50&&expanded.numberRect.height>=12,`Leo's number becomes readable after opening details at ${width}px`);
        fs.writeFileSync(`/tmp/dbc-renter-handover-authorized-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      }
      await client.cmd("Network.setBlockedURLs", { urls: [] });
    }
    if(process.env.DBC_HANDOVER_PRIVACY_ONLY==="1"){
      await checkHandoverPrivacyGates();
      console.log("PASS renter handover address and phone remain private until the paid, verified and confirmed gates are met.");
      return;
    }
    if (process.env.DBC_RETURN_STATEMENT_DOWNLOAD_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        for (const variant of ['issued','refund','fallback','none','active','suppressed','gaffer']){
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&return-download=${variant}`});
          for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-stage"]')`);i++)await wait(30);
          const action=(variant==='gaffer'?'[data-message-id="gaffer-return"] ':'')+'button[aria-label="Download return statement"]';
          const count=await client.evaluate(`document.querySelectorAll(${JSON.stringify(action)}).length`);
          assert.equal(count,['issued','refund','fallback','suppressed','gaffer'].includes(variant)?1:0);
          if(variant==='gaffer')assert.equal(await client.evaluate(`document.querySelectorAll('button[aria-label="Download return statement"]').length`),1);
          if(!['issued','refund','fallback','suppressed','gaffer'].includes(variant))continue;
          if(variant==='issued'||variant==='refund'){
            assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(action)})?.closest('[data-message-id]')?.dataset.messageId`),variant==='issued'?'current-return':'current-security-refund');
            assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="earlier-duplicate-return"]')`),false);
            assert.match(await client.evaluate(`document.querySelector('[data-message-id="old-return"]')?.innerText??''`),/Past return statement update/);
          }else assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(action)})?.closest('[data-message-id]')`),variant==='gaffer');
          if(variant==='refund'){
            assert.match(await client.evaluate(`document.querySelector('[data-message-id="current-security-refund"]')?.innerText??''`),/Security refund confirmed[\s\S]*Captured security[\s\S]*£25\.00/);
            assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-message-id="stale-security-refund"]')?.innerText??''`),/£999\.00/);
            assert.match(await client.evaluate(`document.querySelector('[data-message-id="current-deposit-refund"]')?.innerText??''`),/Refundable deposit[\s\S]*£50\.00/);
          }
          await client.evaluate(`(()=>{
            const fetch=window.fetch;
            window.fetch=(url,options)=>{
              if(!String(url).startsWith('/api/invoice/'))return fetch(url,options);
              window.__returnFetch={url,authorization:options.headers.Authorization,cache:options.cache};
              return Promise.resolve(new Response('%PDF-test',{headers:{'content-type':'application/pdf'}}));
            };
            HTMLAnchorElement.prototype.click=function(){window.__returnFilename=this.download;};
            document.querySelector(${JSON.stringify(action)}).click();
          })()`);
          for(let i=0;i<80&&!await client.evaluate(`!!window.__returnFilename`);i++)await wait(30);
          assert.deepEqual(await client.evaluate('window.__returnFetch'),{url:'/api/invoice/booking-camera?phase=return',authorization:'Bearer synthetic-renter',cache:'no-store'});
          assert.match(await client.evaluate('window.__returnFilename'),/^DB-Cinema-return-.*\.pdf$/);
        }
      }
      console.log('PASS returned rental chats expose only an issued, authenticated return statement.');return;
    }
    if (process.env.DBC_CONFIRMATION_LAYOUT_ONLY==='1'){
      const card='[data-message-id="confirmation-invoice-row"] [data-message-kind="confirmation"]';
      for(const width of [320,390,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&confirmation-invoice=visual`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(card)})`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(card)}).scrollIntoView({block:'start',behavior:'instant'})`);
        await wait(350);
        fs.writeFileSync(`/tmp/dbc-confirmation-${process.env.DBC_CONFIRMATION_LAYOUT_LABEL||'after'}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const layout=await client.evaluate(`(()=>{
          const card=document.querySelector(${JSON.stringify(card)}),bounds=card.getBoundingClientRect(),copy=card.querySelector('[data-testid="automated-rental-message-detail"]'),photos=[...card.querySelectorAll('article img')];
          const sender=card.closest('[data-message-id]').querySelector('[data-testid="confirmation-sender"]'),aperture=sender?.querySelector('[data-testid="chat-aperture-blades"]');
          return {heading:card.querySelector('h4')?.textContent,eyebrow:card.querySelector('header p')?.textContent,sender:sender?.querySelector('strong')?.textContent,aperture:aperture?.getBoundingClientRect().width,copyTop:copy.getBoundingClientRect().top,gridWidth:photos[0]?.closest('article')?.parentElement?.clientWidth,photos:photos.map(photo=>({bounds:photo.getBoundingClientRect().toJSON(),src:photo.getAttribute('src'),fit:getComputedStyle(photo).objectFit})),photoLabels:[...card.querySelectorAll('article p')].map(label=>({text:label.innerText,fits:label.scrollWidth<=label.clientWidth+1})),fit:bounds.left>=0&&bounds.right<=innerWidth&&card.scrollWidth<=card.clientWidth+1,copy:copy.innerText,buttons:[...card.querySelectorAll('button')].map(button=>button.getBoundingClientRect().height),
            photosBottom:Math.max(...photos.map(photo=>photo.closest('article').getBoundingClientRect().bottom)),invoiceTop:card.querySelector('footer button[aria-label="Download rental invoice"]')?.getBoundingClientRect().top};
        })()`);
        assert.equal(layout.heading,'Booking confirmed');
        assert.equal(layout.eyebrow,'Booking confirmed');
        assert.equal(layout.sender,'Gaffer');
        assert(layout.aperture>=28,'Gaffer’s aperture appears alongside the confirmation sender');
        assert(layout.fit&&layout.photos.length===2&&layout.photos.every(photo=>photo.fit==='contain'&&photo.src.startsWith('https://')&&photo.bounds.width>=90)&&layout.photoLabels.every(label=>label.fits&&label.text));
        assert(layout.copyTop<layout.photos[0].bounds.top,'Approved confirmation presents the handover details before the listing photos');
        const sameRow = Math.abs(layout.photos[0].bounds.top-layout.photos[1].bounds.top) <= 1;
        assert(sameRow&&layout.photos[0].bounds.right<layout.photos[1].bounds.left,'Both rented items appear beside each other at the normal renter chat widths');
        assert(layout.copy.includes('Trafalgar Square')&&layout.buttons.every(height=>height>=44));
        assert(layout.invoiceTop>=layout.photosBottom+8,'Invoice action follows the rented items in its own footer');
        await client.evaluate(`document.querySelector(${JSON.stringify(card)}).querySelector('article').scrollIntoView({block:'center',behavior:'instant'})`);
        fs.writeFileSync(`/tmp/dbc-confirmation-${process.env.DBC_CONFIRMATION_LAYOUT_LABEL||'after'}-photos-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        if(width===1280){
          const constrainedLayout=await client.evaluate(`(()=>{
            const card=document.querySelector(${JSON.stringify(card)});
            card.style.maxWidth='210px';
            const [first,second]=[...card.querySelectorAll('article img')].map(img=>img.getBoundingClientRect());
            return {stacked:second.top>first.bottom&&Math.abs(first.left-second.left)<1,fits:card.scrollWidth<=card.clientWidth+1};
          })()`);
          assert.deepEqual(constrainedLayout,{stacked:true,fits:true});
        }
      }
      console.log('PASS renter confirmation matches handover-then-gear layout at 320px, 390px and 1280px.');return;
    }
    if (process.env.DBC_CONFIRMATION_INVOICE_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        for (const variant of ['current','stale','historical','wrong','unpaid','gaffer']){
          const query=`?direct-old&confirmation-invoice=${variant}${variant==='unpaid'?'&handover-gate=unpaid':''}`;
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/${query}`});
          if(variant==='gaffer'){
            const action=`document.querySelector('[data-message-id="gaffer-invoice-booking-camera"] button')`;
            for(let i=0;i<80&&!await client.evaluate(`!!${action}`);i++)await wait(30);
            assert.match(await client.evaluate(`${action}?.textContent`),/Download rental invoice/);
            assert.equal(await client.evaluate(`document.querySelector('[data-message-id="gaffer-invoice-another-rental"] button')===null`),true);
            continue;
          }
          for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="confirmation-invoice-row"]')`);i++)await wait(30);
          const action='[data-message-id="confirmation-invoice-row"] button[aria-label="Download rental invoice"]';
          assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(action)})`),['current','historical'].includes(variant));
          if(variant!=='current')continue;
          await client.evaluate(`(()=>{
            const fetch=window.fetch;
            window.fetch=(url,options)=>{
              if(!String(url).startsWith('/api/invoice/'))return fetch(url,options);
              window.__invoiceFetch={url,authorization:options.headers.Authorization,cache:options.cache};
              window.__invoiceFetchCount=(window.__invoiceFetchCount??0)+1;
              if(window.__invoiceFetchCount===1)return new Promise(resolve=>{window.__failInvoice=()=>resolve(new Response('temporary fixture error',{status:503}))});
              if(window.__invoiceFetchCount===2)return Promise.resolve(new Response('Unexpected document payload',{headers:{'content-type':'application/pdf'}}));
              return Promise.resolve(new Response('%PDF-test',{headers:{'content-type':'application/pdf'}}));
            };
            HTMLAnchorElement.prototype.click=function(){window.__invoiceFilename=this.download;};
            const button=document.querySelector(${JSON.stringify(action)});
            button.focus();button.click();button.click();
          })()`);
          assert.equal(await client.evaluate('window.__invoiceFetchCount'),1);
          await client.evaluate('window.__failInvoice()');
          for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="confirmation-invoice-row"] [role="alert"]')`);i++)await wait(30);
          assert.equal(await client.evaluate(`document.activeElement===document.querySelector(${JSON.stringify(action)})`),true,'A failed download keeps keyboard focus on the invoice action');
          await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});
          await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
          for(let i=0;i<80&&await client.evaluate(`document.querySelector(${JSON.stringify(action)})?.getAttribute('aria-busy')==='true'`);i++)await wait(30);
          assert.equal(await client.evaluate('window.__invoiceFilename??null'),null,'A mislabeled non-PDF response never triggers a download');
          assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="confirmation-invoice-row"] [role="alert"]')`),true);
          await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});
          await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
          for(let i=0;i<80&&!await client.evaluate(`!!window.__invoiceFilename`);i++)await wait(30);
          assert.equal(await client.evaluate('window.__invoiceFetchCount'),3);
          assert.deepEqual(await client.evaluate('window.__invoiceFetch'),{url:'/api/invoice/booking-camera',authorization:'Bearer synthetic-renter',cache:'no-store'});
          assert.match(await client.evaluate('window.__invoiceFilename'),/^DB-Cinema-invoice-.*\.pdf$/);
        }
      }
      console.log('PASS current and eligible historical renter confirmation invoices use the scoped authenticated download; unrelated and unpaid messages do not offer it.');return;
    }
    if (process.env.DBC_HANDOVER_INSTRUCTIONS_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=dates&handover-directions-distinct`});
        const card='[data-testid="renter-handover-details"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(card)})`);i++)await wait(30);
        if(width===320)await client.evaluate(`document.querySelector(${JSON.stringify(card)}+' button').click()`);
        const rendered=await client.evaluate(`(()=>{
          const card=document.querySelector(${JSON.stringify(card)}),groups=[...card.querySelectorAll('div > strong')].map(address=>address.parentElement.innerText);
          return {delivery:groups.find(copy=>copy.includes('5 Film Street')),return:groups.find(copy=>copy.includes('The Grand Building')&&copy.toLowerCase().includes('return / drop-off')),width:document.documentElement.scrollWidth};
        })()`);
        assert.match(rendered.delivery,/Meet the courier at the studio entrance/);
        assert.match(rendered.return,/Wait outside Waterstones for the team/);
        assert.doesNotMatch(rendered.return,/studio entrance/);
        assert(rendered.width<=width);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-handover-map-link"]')`),false,'The renter does not get directions to their own courier delivery address');
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-handover-return-map-link"]')`),true,'Directions still lead to the in-person return point');
        if(width===320)assert.equal(await client.evaluate(`(()=>{const address=[...document.querySelectorAll('[data-testid="renter-handover-details"] strong')].find(text=>text.innerText==='5 Film Street, London');const note=address.parentElement.querySelector(':scope > p');return note.getBoundingClientRect().top>=address.getBoundingClientRect().bottom-1;})()`),true,'Courier instructions sit below the address on narrow screens');
        fs.writeFileSync(`/tmp/dbc-renter-handover-one-way-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const copyReturn='button[aria-label="Copy return address"]';
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(copyReturn)})`),true,'The renter can copy the specific return location');
        await client.evaluate(`(()=>{
          window.__copiedAddresses=[];
          Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{if(window.__clipboardBlocked)throw Error('Clipboard blocked');window.__copiedAddresses.push(text);}}});
          document.querySelector(${JSON.stringify(copyReturn)}).click();
        })()`);
        assert.deepEqual(await client.evaluate('window.__copiedAddresses'),['The Grand Building, Trafalgar Square, London WC2N 5EJ']);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(copyReturn)}).parentElement.querySelector('[role="status"]').innerText`),/Return address copied/);
        await client.evaluate(`window.__clipboardBlocked=true;document.querySelector(${JSON.stringify(copyReturn)}).click()`);
        assert.equal(await client.evaluate('window.getSelection().toString()'),
          'The Grand Building, Trafalgar Square, London WC2N 5EJ',
          'When clipboard access is blocked, the copy action selects only the return address');
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(copyReturn)}).parentElement.querySelector('[role="status"]').innerText`),/address selected.*copy/i);
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=dates&handover-courier-return`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(card)})`);i++)await wait(30);
        if(width===320)await client.evaluate(`document.querySelector(${JSON.stringify(card)}+' button').click()`);
        const courier=await client.evaluate(`(()=>{const card=document.querySelector(${JSON.stringify(card)});return {copy:card.innerText,maps:card.querySelectorAll('a[href*="google.com/maps"]').length,width:document.documentElement.scrollWidth}})()`);
        assert.match(courier.copy,/Delivery & courier collection/i);
        assert.doesNotMatch(courier.copy,/drop-off|directions/i);
        assert.equal(courier.maps,0,'Round-trip delivery has no renter travel directions');
        assert(courier.width<=width);
        fs.writeFileSync(`/tmp/dbc-renter-handover-courier-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS renter handover keeps the delivery and return instructions with the correct addresses.');return;
    }
    if(process.env.DBC_HANDOVER_RESPONSIVE_ONLY==="1"){
      await checkHandoverPrivacyGates();
      await checkAuthorizedHandoverResponsive();
      console.log("PASS renter handover gates, responsive address disclosure and Leo call link at phone, tablet and desktop widths.");
      return;
    }
    if(process.env.DBC_LATER_PICKUP_CHAT_ONLY==="1"){
      await checkLaterPickupHandover();
      console.log("PASS renter chat later pickup verification routing, return directions and mobile/desktop layout.");
      return;
    }
    if(process.env.DBC_RECOMMENDATION_SCROLL_ONLY==="1"){
      await client.cmd("Network.enable");
      await client.cmd("Network.setBlockedURLs",{urls:["https://*"]});
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
      for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card"]')`);index++)await wait(50);
      await wait(300);
      const measure=()=>client.evaluate(`(()=>{const scope=document.querySelector('[data-conversation-scope]'),message=document.querySelector('[data-message-id="minimum-rental-audit"]'),pane=document.querySelector('[aria-label="Rental conversation"]'),meta=message?.querySelector('[class*="messageMeta"]'),card=message?.querySelector('[data-testid="gaffer-catalogue-card"]'),composer=document.querySelector('[data-testid="renter-chat-composer"]'),box=e=>e?.getBoundingClientRect().toJSON();return{viewport:{width:innerWidth,height:innerHeight},header:box(scope?.querySelector('header')),booking:box(scope?.querySelector('[data-testid="rental-stage"]')?.parentElement),pane:box(pane),paneScroll:{top:pane?.scrollTop,height:pane?.clientHeight,scrollHeight:pane?.scrollHeight},message:box(message),meta:box(meta),card:box(card),composer:box(composer),bodyScrollY:scrollY,document:{width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight}}})()`);
      const initial=await measure();
      fs.writeFileSync("/tmp/dbc-gaffer-recommendation-initial-390.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]'),message=document.querySelector('[data-message-id="minimum-rental-audit"]');document.querySelector('[data-testid="rental-extension-panel"]')?.style.setProperty('display','none');document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(node=>{if(node.dataset.messageId!=='minimum-rental-audit')node.style.display='none'});pane.scrollTop+=message.getBoundingClientRect().top-pane.getBoundingClientRect().top-12})()`);
      await wait(400);
      const scrolled=await measure();
      fs.writeFileSync("/tmp/dbc-gaffer-recommendation-scrolled-390.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      await client.evaluate(`document.querySelector('[data-message-id="minimum-rental-audit"]').scrollIntoView({block:'start',behavior:'instant'})`);await wait(250);
      const aligned=await measure();
      fs.writeFileSync("/tmp/dbc-gaffer-recommendation-aligned-390.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      console.log(JSON.stringify({initial,scrolled,aligned}));
      return;
    }
    async function checkAttachmentRecovery() {
      await client.cmd("Network.enable");
      await client.cmd("Network.setBlockedURLs", { urls: ["https://*"] });
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      const picker = '[data-conversation-scope] input[type="file"]';
      const send = '[data-testid="phone-photo-send"]';
      const retry = '[data-testid="chat-attachment-retry"]';
      const status = '[data-testid="chat-attachment-upload-status"]';
      async function until(expression) {
        for (let index = 0; index < 100; index++) {
          if (await client.evaluate(expression)) return;
          await wait(50);
        }
        assert.fail(`Attachment recovery timed out waiting for ${expression}`);
      }
      const exists = selector => `!!document.querySelector(${JSON.stringify(selector)})`;
      const click = selector => client.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
      async function choose(color, payload) {
        await until(exists(picker));
        await client.evaluate(`(()=>{
          window.createImageBitmap=async()=>{
            const canvas=document.createElement('canvas');
            canvas.width=2;canvas.height=2;
            const context=canvas.getContext('2d');
            context.fillStyle=${JSON.stringify(color)};
            context.fillRect(0,0,2,2);
            canvas.close=()=>{};
            return canvas;
          };
          const input=document.querySelector(${JSON.stringify(picker)}),transfer=new DataTransfer();
          transfer.items.add(new File([${JSON.stringify(payload)}],'photo.heic',{type:'image/heic'}));
          input.files=transfer.files;
          input.dispatchEvent(new Event('change',{bubbles:true}));
        })()`);
        await until(exists(send));
        await click(send);
      }
      async function loseReceipt() {
        await client.evaluate(`(()=>{
          const original=window.fetch;
          window.fetch=async(...args)=>{
            const response=await original(...args);
            if(args[1]?.method==='POST'&&String(args[0]).includes('chat-attachment')){
              window.fetch=original;
              if(response.ok){
                if(window.__replaceUploadReceipt) return new Response('<html>Temporarily unavailable</html>',{headers:{'Content-Type':'text/html'}});
                throw Error('Synthetic loss after successful publication');
              }
            }
            return response;
          };
        })()`);
      }
      for (const role of ["renter", "owner"]) {
        const target = `http://127.0.0.1:${server.address().port}/?attachment-recovery=${role}&pdf-capability=1`;
        const start = uploadedAttachments.length;
        const previouslyPublished = publishedAttachments.size;
        await client.cmd("Page.navigate", { url: target });
        await until(exists(picker));
        if (role === "renter") await client.evaluate('window.__replaceUploadReceipt=true');
        await loseReceipt();
        await choose("#cd0000", "Same source phone photo");
        await until(exists(retry));
        const recoveryCopy = await client.evaluate(`(()=>{
          const pane=document.querySelector('[data-conversation-scope]');
          const cards=[...pane.querySelectorAll('[role="alert"], [role="status"]')];
          return cards.filter(card=>/file sharing couldn’t be confirmed|confirm whether the file was shared|synthetic loss after successful publication/i.test(card.textContent)).map(card=>card.textContent.trim());
        })()`);
        assert.deepEqual(recoveryCopy,['File sharing couldn’t be confirmed. Check the chat before retrying.Stopping retries won’t remove a file already shared.Check if sharedRetry same fileStop retrying'],'The upload presents one actionable recovery message, explains that a shared file stays shared, and hides raw errors');
        assert.equal(publishedAttachments.size, previouslyPublished + 1);
        await client.evaluate("window.addEventListener('beforeunload',event=>event.stopImmediatePropagation(),true)");
        await client.cmd("Page.navigate", { url: `${target}&reload=1` });
        await choose("#cc0000", "Same source phone photo");
        await until(`document.querySelector(${JSON.stringify(status)})?.textContent.includes('A copy may already be in this chat')`);
        const mismatchState = await client.evaluate(`(()=>{const status=document.querySelector(${JSON.stringify(status)}),action=status?.querySelector('[data-testid="chat-attachment-retry"]');return {text:status?.innerText??"",action:action?.textContent.trim()??null}})()`);
        const mismatchScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(`/tmp/dbc-attachment-mismatch-${role}-390.png`, Buffer.from(mismatchScreenshot.data, "base64"));
        assert.match(mismatchState.text, /A copy may already be in this chat\. Check the chat before sending another copy\./, `The mismatch explains the uncertain prior upload clearly to ${role}s`);
        assert.equal(mismatchState.action, "Send a new copy", "A changed encoding requires an explicit new-copy action rather than retrying the original publication key");
        const [original, replay] = uploadedAttachments.slice(start);
        assert.deepEqual([original.admin, original.account, original.booking, original.token],
          [role === "owner", "synthetic-renter-account", null, `Bearer synthetic-${role}`]);
        assert.equal(replay.key, original.key, "The original source key survives reload");
        assert.notEqual(replay.file.bytes, original.file.bytes, "The reloaded platform sends a different encoding for the same source");
        assert.match(replay.file.type, /^image\/png$/);

        assert.deepEqual(await client.evaluate(`[...document.querySelector(${JSON.stringify(status)}).querySelectorAll('button')].map(button=>button.textContent.trim())`), ["Send a new copy", "Stop retrying"], "File recovery offers one way to leave the retry flow");
        await client.evaluate(`[...document.querySelector(${JSON.stringify(status)}).querySelectorAll('button')].find(button=>button.textContent.trim()==='Stop retrying').click()`);
        await until(`!${exists(status)}`);
        assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`), 'chat-attachment-button');
        assert.equal(await client.evaluate(`(()=>{const detail={blocked:false, attachmentsOnly:true};window.dispatchEvent(new CustomEvent('dbc:check-unsaved-chat',{detail}));return detail.blocked})()`), false, "Stopping retries removes the attachment navigation block");
        assert.equal(publishedAttachments.size, previouslyPublished + 1, "Stopping retries keeps the previously shared attachment");

        await client.cmd("Page.navigate", { url: `${target}&reload=2` });
        await choose("#cb0000", "Same source phone photo");
        await until(`document.querySelector(${JSON.stringify(status)})?.textContent.includes('A copy may already be in this chat')`);
        assert.equal(uploadedAttachments.at(-1).key, original.key, "The key also survives a second reload after mismatch");
        assert.equal(publishedAttachments.size, previouslyPublished + 1, "The conversation gets one message for the uncertain upload");

        await choose("#0000cc", "Different source phone photo");
        await until(`!${exists(status)}`);
        assert.notEqual(uploadedAttachments.at(-1).key, original.key, "A different source gets an independent key");
        assert.equal(publishedAttachments.size, previouslyPublished + 2, "A different source is sent when intentionally selected");

        await loseReceipt();
        await choose("#00cc00", "Repeat the exact prepared bytes");
        await until(exists(retry));
        const lost = uploadedAttachments.at(-1);
        await client.evaluate(`document.querySelector(${JSON.stringify(retry)}).focus()`);
        await click(retry);
        await until(`!${exists(status)}`);
        assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),'chat-attachment-button','The attachment picker receives focus when a retry confirms sharing');
        assert.deepEqual(uploadedAttachments.at(-1), lost, "An ordinary retry uses the same prepared bytes and key");
        assert.equal(publishedAttachments.size, previouslyPublished + 3);

        await client.evaluate(`(()=>{
          const original=window.fetch;
          window.fetch=async(...args)=>{
            if(args[1]?.method==='POST'&&String(args[0]).includes('chat-attachment')){
              window.fetch=original;
              window.__pendingAttachmentKey=new URL(args[0],location.href).searchParams.get('key');
              return new Response('Upload is processing.',{status:409});
            }
            return original(...args);
          };
        })()`);
        await choose("#cc9900", "Upload with an in-progress receipt");
        await until(exists(retry));
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(status)}).innerText`), /File check in progress/);
        const pendingKey = await client.evaluate("window.__pendingAttachmentKey");
        await click(retry);
        await until(`!${exists(status)}`);
        assert.equal(uploadedAttachments.at(-1).key, pendingKey, "An in-progress receipt keeps the original key");
        assert.equal(publishedAttachments.size, previouslyPublished + 4);

        await client.evaluate(`(()=>{
          const original=window.fetch;
          window.fetch=async(...args)=>{
            if(args[1]?.method==='POST'&&String(args[0]).includes('chat-attachment')){
              window.fetch=original;
              return new Response("Uploads are paused while this rental's file-retention dates are checked. Please contact the team.",{status:409});
            }
            return original(...args);
          };
        })()`);
        await choose("#00cc99", "Rental with missing retention date");
        const pausedCopy = role === 'owner' ? "File sharing is paused. Check this rental’s closure date." : "File sharing is paused for this rental. Message the team for help.";
        await until(`document.body.innerText.includes(${JSON.stringify(pausedCopy)})`);
        assert.equal(await client.evaluate(exists(retry)),false,'Paused file sharing does not offer a retry that cannot succeed');
        assert.equal(await client.evaluate(`(()=>{const detail={blocked:false, attachmentsOnly:true};window.dispatchEvent(new CustomEvent('dbc:check-unsaved-chat',{detail}));return detail.blocked})()`),false);
        assert.equal(publishedAttachments.size, previouslyPublished + 4);

        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(picker)}).accept`),/pdf/);
        await client.evaluate(`(()=>{
          const original=window.fetch;
          window.fetch=async(...args)=>{
            if(args[1]?.method==='POST'&&String(args[0]).includes('chat-attachment')){
              window.fetch=original;
              return new Response('PDF attachments are unavailable.',{status:415});
            }
            return original(...args);
          };
          const input=document.querySelector(${JSON.stringify(picker)}),transfer=new DataTransfer();
          transfer.items.add(new File(['fixture PDF'],'note.pdf',{type:'application/pdf'}));
          input.files=transfer.files;
          input.dispatchEvent(new Event('change',{bubbles:true}));
        })()`);
        await until(`document.body.innerText.includes('PDF sharing is temporarily unavailable. Choose an image or TXT file.')`);
        assert.doesNotMatch(await client.evaluate(`document.querySelector(${JSON.stringify(picker)}).accept`),/pdf/,'Other attachment formats stay available without offering the unsupported PDF option');
        assert.equal(await client.evaluate(exists(retry)),false);
        const rejectedFormats = [
          ['note.txt','text/plain',1024 * 1024 + 1,'Choose a TXT file up to 1 MB.'],
          ['photo.heic','image/heic',25 * 1024 * 1024 + 1,'Choose a phone photo up to 25 MB.'],
          ['picture.png','image/png',0,'This file is empty. Select a different file.'],
        ];
        for (const [fileName, type, size, message] of rejectedFormats) {
          await client.evaluate(`(()=>{
            const input=document.querySelector(${JSON.stringify(picker)}),transfer=new DataTransfer();
            transfer.items.add(new File([new Uint8Array(${size})],${JSON.stringify(fileName)},{type:${JSON.stringify(type)}}));
            input.files=transfer.files;
            input.dispatchEvent(new Event('change',{bubbles:true}));
          })()`);
          await until(`document.body.innerText.includes(${JSON.stringify(message)})`);
          const validationNotice = await client.evaluate(`(()=>{
            const notice=[...document.querySelectorAll('[data-conversation-scope] [role="alert"]')].find(card=>card.textContent.includes(${JSON.stringify(message)}));
            return {links:[...notice.querySelectorAll('a')].map(link=>link.textContent.trim()),replace:!![...notice.querySelectorAll('button')].find(button=>button.textContent.trim()==='Choose another file')};
          })()`);
          assert.deepEqual(validationNotice,{links:[],replace:true},'Local validation gives renters a direct replacement action instead of sending them to support');
        }
        assert.equal(publishedAttachments.size, previouslyPublished + 4,'Oversized or empty selections never publish an attachment');

        for (const stage of ['response', 'receipt']) {
          const beforeTimeout = publishedAttachments.size;
          await client.evaluate(`(() => {
            const original = window.fetch;
            const timeout = window.setTimeout;
            delete window.timedUploadSignal;
            window.setTimeout = (run, delay, ...args) => timeout(run, delay === 45000 && window.timedUploadSignal ? 600 : delay, ...args);
            window.restoreUploadTimer = () => { window.setTimeout = timeout; };
            window.fetch = async (...args) => {
              const isUpload = args[1]?.method === 'POST' && new URL(args[0], location.href).searchParams.has('key');
              if (!isUpload) return original(...args);
              window.fetch = original;
              window.timedUploadSignal = args[1].signal;
              const response = await original(...args);
              if (${JSON.stringify(stage)} === 'response') return new Promise(resolve => {
                window.releaseLateUpload = () => resolve(response);
              });
              response.json = () => new Promise(resolve => {
                window.releaseLateUpload = () => resolve({ ok: true });
              });
              return response;
            };
          })()`);
          await choose("#ce7300", `Delayed upload ${stage} for the ${role}`);
          await until("typeof window.releaseLateUpload === 'function'");
          await until(exists(retry));
          assert.equal(await client.evaluate("window.timedUploadSignal.aborted"), true,
            `The ${role} upload stops waiting for stalled ${stage}`);
          assert.equal(publishedAttachments.size, beforeTimeout + 1,
            "The request may already have published when the client times out");
          const timedUpload = uploadedAttachments.at(-1);
          await client.evaluate("window.releaseLateUpload(); delete window.releaseLateUpload; window.restoreUploadTimer()");
          assert.equal(await client.evaluate(exists(retry)), true, "The late response cannot clear the retry");
          await click(retry);
          await until(`!${exists(status)}`);
          assert.deepEqual(uploadedAttachments.at(-1), timedUpload, "Retry reuses the attachment's exact key and bytes");
          assert.equal(publishedAttachments.size, beforeTimeout + 1, "The retry does not publish a second attachment");
        }
      }
      await client.cmd("Network.setBlockedURLs", { urls: [] });
      console.log("PASS renter and owner attachment recovery after stalled response headers or receipts, lost responses, changed encoding and reload; same-file replay and unrelated uploads keep independent keys.");
    }
    if(process.env.DBC_CHAT_ATTACHMENT_PREPARATION_ONLY==='1'){
      const input='[data-conversation-scope] input[type="file"]';
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        const url=`http://127.0.0.1:${server.address().port}/?attachment-preparation-width=${width}`;
        await client.cmd("Page.navigate",{url});
        for(let i=0;i<100&&!await client.evaluate(`location.href===${JSON.stringify(url)}&&!!document.querySelector(${JSON.stringify(input)})`);i++)await wait(30);
        await client.evaluate(`(()=>{
          const setTimer=window.setTimeout;
          window.setTimeout=(fn,ms,...args)=>setTimer(fn,ms===45000?150:ms,...args);
          const read=File.prototype.arrayBuffer;
          File.prototype.arrayBuffer=function(){
            if(innerWidth>=600)return read.call(this);
            File.prototype.arrayBuffer=read;
            return new Promise(resolve=>window.finishOldPreparation=()=>resolve(new Uint8Array([1]).buffer));
          };
          window.createImageBitmap=async()=>{
            if(!window.finishOldPreparation&&innerWidth>=600)return new Promise(resolve=>window.finishOldPreparation=()=>resolve(null));
            const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;canvas.close=()=>{};
            return canvas;
          };
          const fetchOriginal=window.fetch;
          window.preparedUploads=[];
          window.fetch=async (url,args)=>{
            if(args?.method==='POST'&&String(url).includes('chat-attachment')){
              window.preparedUploads.push({name:args.body.name,type:args.body.type});
              return Response.json({ok:true});
            }
            return fetchOriginal(url,args);
          };
          const picker=document.querySelector(${JSON.stringify(input)}),data=new DataTransfer();
          data.items.add(new File(['fixture photo'],'test.heic',{type:'image/heic'}));
          picker.files=data.files;picker.dispatchEvent(new Event('change',{bubbles:true}));
          document.querySelector('[data-testid="phone-photo-send"]')?.click();
        })()`);
        const send='[data-testid="phone-photo-send"]';
        await client.evaluate(`document.querySelector(${JSON.stringify(send)})?.click()`);
        const retry='[data-testid="chat-attachment-retry"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(retry)})`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="chat-attachment-upload-status"]')?.innerText`),/Couldn’t prepare this file/);
        assert.deepEqual(await client.evaluate("window.preparedUploads"),[]);
        assert.equal(await client.evaluate("document.documentElement.scrollWidth>innerWidth"),false);
        fs.writeFileSync(`/tmp/dbc-attachment-preparation-retry-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`window.finishOldPreparation();document.querySelector(${JSON.stringify(retry)}).click()`);
        for(let i=0;i<100&&!await client.evaluate("window.preparedUploads.length");i++)await wait(30);
        assert.deepEqual(await client.evaluate("window.preparedUploads"),[{name:"test-converted.png",type:"image/png"}],"Only the retry can send the prepared file");
      }
      console.log("PASS stalled attachment reads and phone decodes return to same-file retry without sending the old attempt.");
      return;
    }
    if(process.env.DBC_CHAT_ATTACHMENT_RECEIPT_ONLY==='1'){
      const input='[data-conversation-scope] input[type="file"]';
      const action='[data-testid="chat-attachment-check-receipt"]';
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        const url=`http://127.0.0.1:${server.address().port}/?attachment-receipt-width=${width}`;
        await client.cmd("Page.navigate",{url});
        for(let i=0;i<100&&!await client.evaluate(`location.href===${JSON.stringify(url)}&&!!document.querySelector(${JSON.stringify(input)})`);i++)await wait(30);
        await client.evaluate(`(()=>{
          const query=window.__query;
          window.readReceipts=[];
          window.__query=(ref,args)=>{
            if(ref!=='chatAttachments.uploadReceipt')return query(ref,args);
            window.readReceipts.push(args);
            return window.receiptAvailable?{messageId:'published-private-file'}:null;
          };
          const fetchOriginal=window.fetch;
          window.uploadedKeys=[];
          window.fetch=async (url,args)=>{
            if(args?.method!=='POST'||!String(url).includes('chat-attachment'))return fetchOriginal(url,args);
            window.uploadedKeys.push(new URL(url,location.href).searchParams.get('key'));
            window.__scannerOffline=true;
            throw Error('Fixture lost the upload acknowledgement');
          };
          const picker=document.querySelector(${JSON.stringify(input)}),data=new DataTransfer();
          data.items.add(new File(['fixture private note'],'note.txt',{type:'text/plain'}));
          picker.files=data.files;picker.dispatchEvent(new Event('change',{bubbles:true}));
        })()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(action)})`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(action)}).click()`);
        await wait(60);
        assert.match(await client.evaluate("document.body.innerText"),/Sharing hasn’t been confirmed yet/);
        assert.equal(await client.evaluate("window.uploadedKeys.length"),1);
        await client.evaluate(`window.receiptAvailable=true;document.querySelector(${JSON.stringify(action)}).click()`);
        const result='[data-testid="chat-attachment-receipt-result"]';
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector(${JSON.stringify(result)})?.textContent==='File shared in this conversation.'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(result)})?.textContent`),"File shared in this conversation.");
        const requests=await client.evaluate(`({uploads:window.uploadedKeys,reads:window.readReceipts})`);
        assert.equal(requests.uploads.length,1,"Read-only recovery never sends private bytes a second time");
        assert.deepEqual(requests.reads.map(read=>read.requestKey),[requests.uploads[0],requests.uploads[0]]);
        assert(requests.reads.every(read=>read.token==="synthetic-renter"&&!read.admin));
        assert.equal(await client.evaluate("document.documentElement.scrollWidth>innerWidth"),false);
        fs.writeFileSync(`/tmp/dbc-attachment-shared-receipt-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      }
      console.log("PASS chat resolves a lost attachment acknowledgement without resending the private file.");
      return;
    }
    if(process.env.DBC_CHAT_ATTACHMENT_CANCEL_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
        const selector='[aria-label="Choose a supported chat image or TXT file"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(30);
        await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)}),data=new DataTransfer();data.items.add(new File(['fixture photo'],'test.heic',{type:'image/heic'}));input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));input.files=new DataTransfer().files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        for(let i=0;i<30&&!await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-option"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-option"]')`),true,'An empty replacement-picker event keeps the currently selected file');
        await client.evaluate(`document.querySelector('[aria-label="Cancel phone photo"]').focus();document.querySelector('[aria-label="Cancel phone photo"]').click()`);
        for(let i=0;i<30&&await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-option"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'chat-attachment-button','Explicit cancellation returns keyboard focus to the attachment button');
        assert.equal(await client.evaluate(`(()=>{const detail={blocked:false};window.dispatchEvent(new CustomEvent('dbc:check-unsaved-chat',{detail}));return detail.blocked})()`),false);
      }
      console.log('PASS cancelling a file selection keeps chat navigation and keyboard focus predictable.');return;
    }
    if(process.env.DBC_CHAT_ATTACHMENT_SWITCH_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
        const selector='[aria-label="Choose a supported chat image or TXT file"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(30);
        await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(selector)}),data=new DataTransfer();data.items.add(new File(['fixture photo'],'test.heic',{type:'image/heic'}));input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-option"]')`);i++)await wait(30);
        await client.evaluate(`window.__scannerOffline=true;window.dispatchEvent(new Event('focus'))`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="chat-attachments-unavailable"]')`);i++)await wait(30);
        const offline=await client.evaluate(`({cancel:!!document.querySelector('[aria-label="Cancel phone photo"]'),disabled:document.querySelector('[data-testid="phone-photo-send"]')?.disabled,composer:!!document.querySelector('[aria-label="Message"]')})`);
        assert.deepEqual(offline,{cancel:true,disabled:true,composer:true},'File service outages preserve a way to cancel the selected photo and keep chat accessible');
        const checkAgain='[data-testid="chat-attachment-check-again"]';
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(checkAgain)})`),true,'An outage offers a way to check recovery while staying in chat');
        await client.evaluate(`window.__scannerOffline=false;const check=document.querySelector(${JSON.stringify(checkAgain)});check.focus();check.click()`);
        for(let i=0;i<80&&await client.evaluate(`document.querySelector('[data-testid="phone-photo-send"]')?.disabled`);i++)await wait(25);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="phone-photo-send"]')?.disabled`),false,'Checking again makes the preserved photo sendable after the scanner recovers');
        assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),'chat-attachment-button','The recovered attachment picker receives focus when the check button goes away');
        await client.evaluate(`[...document.querySelectorAll('[aria-label="Your conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera')).click()`);
        assert.equal(await client.evaluate(`document.querySelector('[data-renter-support]').getAttribute('data-renter-support')`),'true','Changing scope still protects the selected photo');
        await client.evaluate(`document.querySelector('[data-testid="phone-photo-option"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(100);
        fs.writeFileSync(`/tmp/dbc-chat-attachment-outage-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));

        await client.evaluate(`document.querySelector('[aria-label="Cancel phone photo"]').click()`);
        await client.evaluate(`[...document.querySelectorAll('[aria-label="Your conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera')).click()`);
        for(let i=0;i<100&&await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')!=='false'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')`),'false','Cancelling unlocks conversation switching');
      }
      console.log('PASS attachment outages cannot trap renters in a chat.');return;
    }
    if (process.env.DBC_ATTACHMENT_RECOVERY_ONLY === "1") {
      await checkAttachmentRecovery();
      return;
    }
    if (process.env.DBC_ATTACHMENT_ABORT_SCOPE_ONLY === "1") {
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&abort-width=${width}`});
        const picker='[data-conversation-scope] input[type="file"]';
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(picker)})`);attempt++)await wait(30);
        await client.evaluate(`(() => {
          const fetchOriginal=window.fetch;
          window.fetch=async (url,options)=>{
            if(!String(url).includes('chat-attachment')) return fetchOriginal(url,options);
            window.uploadStarted=true;window.uploadSignal=options.signal;
            return await new Promise(resolve=>window.finishOldUpload=resolve);
          };
          const field=document.querySelector(${JSON.stringify(picker)}), selection=new DataTransfer();
          selection.items.add(new File(['Fixture note'],'note.txt',{type:'text/plain'}));
          field.files=selection.files;field.dispatchEvent(new Event('change',{bubbles:true}));
        })()`);
        for(let attempt=0;attempt<80&&!await client.evaluate('window.uploadStarted');attempt++)await wait(30);
        assert(await client.evaluate('window.uploadStarted'));
        await client.evaluate(`window.dispatchEvent(new Event('dbc:chat-scope-changing'))`);
        assert.equal(await client.evaluate('window.uploadSignal?.aborted??false'),true,'Invalidating a conversation aborts its in-flight upload');
        await client.evaluate(`window.finishOldUpload(new Response('temporarily unavailable',{status:503}))`);
        await wait(100);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`),false,'A late response cannot reopen the attachment controls in the new scope');
      }
      console.log("PASS renter chat invalidation aborts old upload requests and ignores late responses.");
      return;
    }
    async function checkChatListActions() {
      await client.cmd("Network.enable");
      await client.cmd("Network.setBlockedURLs", { urls: ["https://*"] });
      for (const role of ["renter", "owner"]) {
        for (const width of [320, 1280]) {
          await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 320 });
          const route = `/?list-actions=${role}`;
          await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}${route}` });
          const message = '[data-message-id="formatted-list-actions"]';
          for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector(${JSON.stringify(message)})`); attempt++) await wait(50);
          await client.evaluate(`(async()=>{
            const fonts=document.createElement('link');
            fonts.rel='stylesheet';
            fonts.href='/site-fonts.css';
            await new Promise((resolve,reject)=>{fonts.onload=resolve;fonts.onerror=reject;document.head.append(fonts)});
            const style=document.createElement('style');
            style.textContent='html,body,#root{font-family:Inter,"Inter Fallback",sans-serif!important}';
            document.head.append(style);
            await document.fonts.load('14px Inter');
            document.querySelector(${JSON.stringify(message)}).scrollIntoView({block:'center'});
          })()`);
          const layout = await client.evaluate(`(()=>{
            const card=document.querySelector(${JSON.stringify(message)});
            const inspect=link=>{
              const rect=link.getBoundingClientRect();
              const label=link.querySelector(':scope > span:not([aria-hidden])').firstChild;
              const wholeWords=[...label.textContent.matchAll(/[^ ]+/g)].every(word=>{
                const range=document.createRange();
                range.setStart(label,word.index);
                range.setEnd(label,word.index+word[0].length);
                return range.getClientRects().length===1;
              });
              return {label:link.innerText,height:rect.height,left:rect.left,right:rect.right,display:getComputedStyle(link).display,newTab:link.target,rel:link.rel,wholeWords};
            };
            const cardRect=card.getBoundingClientRect();
            return {
              identity:document.querySelector('.site-head strong')?.textContent,
              route:location.pathname+location.search,
              font:getComputedStyle(card).fontFamily,
              fontLoaded:[...document.fonts].some(face=>face.family==='Inter'&&face.status==='loaded'),
              documentWidth:document.documentElement.scrollWidth,
              cardLeft:cardRect.left,cardRight:cardRect.right,
              steps:[...card.querySelectorAll('ol li')].map(step=>step.value),
              terms:inspect(card.querySelector('a[href$="/legal/delivery-disclaimer"]')),
              verify:inspect(card.querySelector('ol a[href^="https://verify.didit.me/"]')),
              map:inspect(card.querySelector('ul a[href^="https://maps.google.com/"]')),
            };
          })()`);
          assert(layout.identity === "DB CINEMA" && layout.route === route && layout.font.includes("Inter") && layout.fontLoaded, JSON.stringify(layout));
          assert(layout.documentWidth <= width && layout.cardLeft >= 0 && layout.cardRight <= width, JSON.stringify(layout));
          assert.deepEqual(layout.steps, [1, 2]);
          assert.equal(layout.terms.label, "delivery terms");
          assert.equal(layout.terms.display, "inline", "A link in explanatory prose remains inline");
          for (const action of [layout.verify, layout.map]) {
            assert.equal(action.newTab, "_blank");
            assert.match(action.rel, /noopener/);
          }
          await client.evaluate(`document.querySelector(${JSON.stringify(message + ' ol a[href$="/legal/delivery-disclaimer"]')}).focus()`);
          await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
          await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
          assert(await client.evaluate(`document.activeElement?.href.includes('verify.didit.me') && document.activeElement.matches(':focus-visible')`));
          const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
          fs.writeFileSync(`/tmp/dbc-chat-list-actions-${process.env.DBC_CHAT_CAPTURE_STAGE || "after"}-${role}-${width}.png`, Buffer.from(screenshot.data, "base64"));
          for (const action of [layout.verify, layout.map]) {
            assert(action.display === "inline-flex" && action.height >= 44 && action.left >= layout.cardLeft && action.right <= layout.cardRight && action.wholeWords, `${role} ${width}px needs a touch-sized list action with readable text: ${JSON.stringify(action)}`);
          }
        }
      }
      await client.cmd("Network.setBlockedURLs", { urls: [] });
      console.log("PASS renter and owner chat list actions, inline terms, and keyboard focus at 320px and 1280px.");
    }
    if (process.env.DBC_CHAT_LIST_ACTION_ONLY === "1") {
      await checkChatListActions();
      return;
    }
    async function checkBoard06(width) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
      const outcomes=[
        ['legacy-text', null, /Historical wording/],
        ['malformed', null, /Historical wording/],
        ['handover-approved','approved',/Keep your original time/],
        ['handover-closed','closed',/Time change request closed/],
        ['handover-applied','applied-handover',/Original\s+10:00[\s\S]*Updated\s+12:00/],
        ['return-applied-all','applied-handover',/Return time changed[\s\S]*Updated\s+19:00[\s\S]*Rental charges are unchanged/],
        ['return-applied-partial','applied-handover',/Return time changed[\s\S]*Updated\s+19:00[\s\S]*1 listing keeps its previous return time/],
        ['refund-review','approved',/Follow-up only/],
        ['refund-processing','processing',/£15.00[\s\S]*Confirmed so far[\s\S]*£6.00/],
        ['refund-confirmed','provider_confirmed',/Confirmed by provider[\s\S]*£15.00/],
        ['refund-failed','needs_review',/Refund needs review[\s\S]*£15.00[\s\S]*£6.00/]
      ];
      for(const [scenario, outcome, expected] of outcomes){
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?board06=${scenario}`});
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="board06-update"]')`);index++)await wait(50);
        const view=await client.evaluate(`(()=>{
          const node=document.querySelector('[data-message-id="board06-update"]'),card=node.querySelector('[data-testid="rental-change-message-card"]'),heading=card?.querySelector('h4'),icon=card?.querySelector('[class*="_aperture"]');
          const bounds=card?.getBoundingClientRect();
          const h=heading?.getBoundingClientRect(),g=icon?.getBoundingClientRect();
          return {copy:node.innerText,outcome:card?.dataset.outcome??null,fits:!bounds||(bounds.left>=0&&bounds.right<=innerWidth&&card.scrollWidth<=card.clientWidth+1),separate:!g||!h||g.right<=h.left||g.left>=h.right||g.bottom<=h.top||g.top>=h.bottom};
        })()`);
        assert.equal(view.outcome,outcome,`The displayed state matches the authoritative event: ${scenario}`);
        assert.match(view.copy,expected);
        assert(view.fits&&view.separate,`The update fits with the custom glyph clear of the text: ${JSON.stringify(view)}`);
        const photoSelector='[data-message-id="board06-update"] [aria-label="Updated rental items"] img';
        if(scenario==='handover-applied'){
          await client.evaluate(`document.querySelector('[data-message-id="board06-update"]').scrollIntoView({block:'center',behavior:'instant'})`);
          for(let index=0;index<60&&!await client.evaluate(`(document.querySelector(${JSON.stringify(photoSelector)})?.naturalWidth??0)>0`);index++)await wait(50);
          const itemPhoto=await client.evaluate(`(()=>{const photo=document.querySelector(${JSON.stringify(photoSelector)});return {loaded:photo?.naturalWidth>0,alt:photo?.alt,path:new URL(photo?.src??location.href).pathname}})()`);
          assert.deepEqual(itemPhoto,{loaded:true,alt:'Sony FX3 camera listing photo',path:'/fixture-kit-request-camera.jpg'});
          const snapshot=await client.cmd('Page.captureScreenshot',{format:'png'});
          fs.writeFileSync(`/tmp/dbc-chat-handover-photo-${width}.png`,Buffer.from(snapshot.data,'base64'));
        }
        if(scenario==='return-applied-partial')assert.equal(await client.evaluate(`Boolean(document.querySelector(${JSON.stringify(photoSelector)}))`),false,'Legacy photo-free updates retain readable item times without a placeholder');
        if(scenario==='handover-approved')assert.doesNotMatch(view.copy,/time changed|Updated 12/i);
        if(scenario==='handover-closed'){
          const historical=await client.evaluate(`(() => {
            const matching=document.querySelector('[data-message-id="decision-old-matching"]');
            const distinct=document.querySelector('[data-message-id="decision-old-distinct"]');
            const details=matching.querySelector('details');
            return {summary:details?.querySelector('summary')?.innerText??null,open:details?.open??null,
              distinct:distinct.innerText.includes('Keep your original time')};
          })()`);
          assert.deepEqual(historical,{summary:'Earlier request decision',open:false,distinct:true},
            'Only an older decision for the same closed request is collapsed');
          await client.evaluate(`const details=document.querySelector('[data-message-id="decision-old-matching"] details');details.open=true;details.querySelector('button').click()`);
          assert.match(await client.evaluate('document.activeElement?.textContent?.trim()'),/Time change request closed/i);
        }
        if(scenario==='handover-applied'){
          assert.doesNotMatch(view.copy,/Other items keep|listings? keeps? its previous/i,'Historical updates without a listing count make no claim about unchanged items');
          const summary=await client.evaluate(`document.querySelector('[data-testid="rental-change-message-card"] summary')?.textContent.trim()`);
          assert.match(summary,/View all 2 changed listings/i);
          if(width===320){
            await client.evaluate(`document.querySelector('[data-testid="rental-change-message-card"]').scrollIntoView({block:'center'})`);
            fs.writeFileSync('/tmp/dbc-handover-update-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          }
        }
        if(scenario==='return-applied-all')assert.doesNotMatch(view.copy,/other items|listings? keeps? its previous/i,'Whole-rental updates make no claim about other items');

        if(scenario==='refund-review')assert.doesNotMatch(view.copy,/Refund confirmed|With payment provider/i);
        if(['refund-processing','refund-confirmed','refund-failed'].includes(scenario)){
          const layout=await client.evaluate(`(()=>{
            const card=document.querySelector('[data-message-id="board06-update"] [data-testid="rental-change-message-card"]'),header=card.querySelector('header'),panel=card.querySelector('[class*="refundPanel"]'),total=panel.querySelector('[class*="refundTotal"]'),amount=panel.querySelector('[class*="refundAmount"]'),currency=panel.querySelector('[class*="refundCurrency"]'),status=header.querySelector('[class*="refundStatus"]'),artwork=header.querySelector('[data-testid="chat-aperture-orbit"]');
            return {header:header.getBoundingClientRect().toJSON(),title:header.querySelector('h4').getBoundingClientRect().toJSON(),total:total.getBoundingClientRect().toJSON(),amount:amount.getBoundingClientRect().toJSON(),currency:currency.getBoundingClientRect().toJSON(),stateFont:parseFloat(getComputedStyle(status).fontSize),artwork:artwork.getBoundingClientRect().toJSON(),artworkMotion:getComputedStyle(artwork).animationName,overflow:panel.scrollWidth>panel.clientWidth+1};
          })()`);
          assert(!layout.overflow&&layout.artwork.width<=(width<640?60:132)&&layout.title.right<=layout.artwork.left&&layout.artwork.right<=layout.header.right+1&&layout.stateFont>=10&&layout.header.bottom<=layout.total.top&&layout.currency.right<=layout.amount.left,
            `The outcome rail gives the status, amount and symbol distinct space at ${width}px: ${JSON.stringify(layout)}`);
          const rentalLink = await client.evaluate(`(() => {
            const link=document.querySelector('[data-message-id="board06-update"] [data-testid="refund-view-rental"]');
            if(!link)return null;
            link.focus();
            return { href:link.getAttribute('href'), label:link.innerText.trim(), focused:document.activeElement===link,
              height:link.getBoundingClientRect().height };
          })()`);
          if(scenario==='refund-failed') assert.equal(rentalLink,null,'Attention keeps only the action to contact the team');
          else {
            assert.equal(rentalLink?.href,'/account?rental=booking-camera&view=rental#rentals');
            assert(rentalLink.focused&&rentalLink.height>=44&&rentalLink.label.startsWith('View rental'), 'Refund status links directly to the owned rental at a usable size');
            await client.evaluate(`document.querySelector('[data-message-id="board06-update"] [data-testid="refund-view-rental"]').blur()`);
          }
          assert.notEqual(layout.artworkMotion,'none');
          await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
          assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-message-id="board06-update"] [data-testid="chat-aperture-orbit"]')).animationName`),'none');
          await client.cmd('Emulation.setEmulatedMedia',{features:[]});
          await client.evaluate(`document.querySelector('[data-message-id="board06-update"] [data-testid="rental-change-message-card"]').scrollIntoView({block:'center',behavior:'instant'})`);
          await wait(180);
          fs.writeFileSync(`/tmp/dbc-${scenario}-settlement-rail-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
        if(scenario==='refund-confirmed'){
          const previous = await client.evaluate(`(() => {
            const matching = document.querySelector('[data-message-id="refund-old-matching"]');
            const distinct = document.querySelector('[data-message-id="refund-old-distinct"]');
            return {matching:matching.innerText,matchAction:matching.innerText.includes('Ask about this refund'),distinctAction:!!distinct.querySelector('button')};
          })()`);
          assert.match(previous.matching, /Earlier refund update/);
          assert.doesNotMatch(previous.matching,/partial refund went through/i,'The older failure details stay collapsed');
          assert.equal(previous.matchAction,false);
          assert.equal(previous.distinctAction,true,'A separate refund with the same amount keeps its support action');
          await client.evaluate(`document.querySelector('[data-message-id="refund-old-matching"] summary').click()`);
          assert.match(await client.evaluate(`document.querySelector('[data-message-id="refund-old-matching"]').innerText`),/partial refund went through/i,'The original payment update is still readable');
          await client.evaluate(`document.querySelector('[data-message-id="refund-old-matching"] button').click()`);
          assert.equal(await client.evaluate(`document.activeElement?.textContent`),'Refund confirmed','The history action focuses the latest matching refund status');
        }
        if(scenario==='refund-processing'||scenario==='refund-failed'){
          const part=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-change-message-card"]'),meter=card.querySelector('progress');return{copy:card.innerText,progress:meter?.value??null,total:meter?.max??null,label:meter?.getAttribute('aria-label')??null}})()`);
          assert.match(part.copy,scenario==='refund-failed'?/Still needs review\s*£9.00/:/Still processing\s*£9.00/,'The exact remaining portion is visible without arithmetic or opening details');
          assert.deepEqual({progress:part.progress,total:part.total,label:part.label},{progress:600,total:1500,label:'Refund confirmed so far'});
          assert(await client.evaluate(`(()=>{
            const panel=document.querySelector('[data-message-id="board06-update"] [class*="refundPanel"]');
            const amount=panel?.querySelector('[class*="refundValue"]')?.getBoundingClientRect();
            const details=[...panel.querySelectorAll('[class*="refundBreakdown"] p strong')].map(e=>e.getBoundingClientRect());
            return amount?.width>0 && details.length===2 && details.every(rect=>Math.abs(rect.right-amount.right)<1)
              && panel.scrollWidth<=panel.clientWidth+1;
          })()`), 'The total, confirmed amount and remaining amount have one aligned edge inside the panel');
          const refundReply = `document.querySelector('[data-testid="rental-change-message-card"] button')`;
          if (scenario === 'refund-failed') {
            assert.match(await client.evaluate(`${refundReply}?.textContent`) ?? '', /Ask about this refund/);
            await client.evaluate(`${refundReply}.click()`);
            assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`), 'Message');
            assert.equal(await client.evaluate(`window.__mutations.some(call=>call.ref==='chat.send')`), false);
          } else {
            assert.equal(await client.evaluate(`!!${refundReply}`), false, 'A processing refund keeps its normal status');
          }
          if(scenario==='refund-failed'){
            await client.evaluate(`document.querySelector('[data-testid="rental-change-message-card"]').scrollIntoView({block:'center'})`);
            fs.writeFileSync(`/tmp/dbc-partial-refund-chat-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          }
        }

      }
      for(const [version, kind, currentIndex, ranges, radios] of [
        ['2026-11-v21','full_refund',0,/More than 7 days[\s\S]*More than 48 hours[\s\S]*48 hours or less/,2],
        ['2026-11-v33','store_credit',1,/7\+ days[\s\S]*At least 48 hours[\s\S]*Under 48 hours/,0],
        ['2026-11-v34','no_refund',2,/7\+ days[\s\S]*More than 48 hours[\s\S]*48 hours or less/,0],
      ]){
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=cancel&cancellation-version=${version}&cancellation-kind=${kind}`});
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`);index++)await wait(50);
        await client.evaluate(`document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-cancellation-summary"]')`);index++)await wait(50);
        const terms=await client.evaluate(`(()=>{
          const card=document.querySelector('[data-testid="renter-cancellation-summary"]'),steps=[...card.querySelectorAll('ol li')],radios=[...card.querySelectorAll('input[type="radio"]')];
          return {copy:card.innerText,index:steps.findIndex(step=>step.getAttribute('aria-current')==='step'),radios:radios.length,selected:radios.some(input=>input.checked),href:card.querySelector('a').getAttribute('href'),scroll:document.documentElement.scrollWidth,rentalWrites:window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length};
        })()`);
        assert.match(terms.copy,ranges);
        assert(terms.index===currentIndex&&terms.radios===radios&&!terms.selected&&terms.href.endsWith(version)&&terms.scroll<=width&&terms.rentalWrites===0,JSON.stringify(terms));
      }
    }
    if(process.env.DBC_RENTER_DELIVERY_RECEIPT_ONLY==='1'){
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?board06=delivery-receipt`});
        const selector='[data-testid="rental-delivery-outcome"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${selector}')`);i++)await wait(30);
        const receipt=await client.evaluate(`(()=>{const card=document.querySelector('${selector}');return {text:card?.parentElement?.innerText,links:card?.querySelectorAll('button,a').length,fits:card?.scrollWidth<=card?.clientWidth}})()`);
        assert.match(receipt.text,/Return collection receipt[\s\S]*Earlier payment[\s\S]*Delivery total\s+£15\.00[\s\S]*Account credit used £10\.00[\s\S]*Paid by card £5\.00/);
        assert.doesNotMatch(receipt.text,/confirmed|checkout|Trafalgar Square/i);
        assert(receipt.fits&&receipt.links===1,JSON.stringify(receipt));
        const alreadyDownloaded=receiptDownloads.length;
        await client.evaluate(`document.querySelector('${selector} button').click()`);
        for(let i=0;i<80&&receiptDownloads.length===alreadyDownloaded;i++)await wait(30);
        assert.deepEqual(receiptDownloads.at(-1),{authorization:'Bearer synthetic-renter',receiptId:'fixture-delivery-receipt',query:['phase','receiptId']});
        for(let i=0;i<80&&await client.evaluate(`document.querySelector('${selector} button')?.getAttribute('aria-busy')==='true'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('${selector} [role="alert"]')?.innerText??null`),null);
        fs.writeFileSync(`/tmp/dbc-chat-delivery-receipt-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS historical delivery receipt in renter account chat at 320px and 1280px');return;
    }
    if(process.env.DBC_RENTER_EXTENSION_CONFIRMED_ONLY==='1'){
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?board06=extension-confirmed`});
        const selector='[data-testid="rental-extension-confirmed"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${selector}')`);i++)await wait(30);
        const receipt=await client.evaluate(`(()=>{const card=document.querySelector('${selector}');return {text:card?.innerText,photo:card?.querySelector('img')?.src, links:card?.querySelectorAll('a').length,fits:card?.scrollWidth<=card?.clientWidth}})()`);
        assert.match(receipt.text,/Extension confirmed[\s\S]*Sony FX3[\s\S]*4 Jan 2030 · 18:00 London time[\s\S]*Paid by card £20\.00[\s\S]*Account credit used £10\.00/);
        assert.match(receipt.photo,/fixture-kit-request-camera\.jpg/);
        assert(receipt.fits&&receipt.links===0,JSON.stringify(receipt));
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?board06=addition-confirmed`});
        const additionSelector='[data-testid="rental-addition-confirmed"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${additionSelector}')`);i++)await wait(30);
        const additionReceipt=await client.evaluate(`(()=>{const card=document.querySelector('${additionSelector}');return {text:card?.innerText,photo:card?.querySelector('img')?.src,links:card?.querySelectorAll('a').length,fits:card?.scrollWidth<=card?.clientWidth}})()`);
        assert.match(additionReceipt.text,/Equipment added[\s\S]*Sony 24–70mm[\s\S]*2[–-]4 Jan 2030[\s\S]*Paid by card £20\.00[\s\S]*Account credit used £10\.00[\s\S]*Includes refundable security £5\.00/);
        assert.match(additionReceipt.photo,/fixture-kit-request-camera\.jpg/);
        assert(additionReceipt.fits&&additionReceipt.links===0,JSON.stringify(additionReceipt));
      }
      console.log('PASS rental extension confirmation receipt at 320px and 1280px');return;
    }
    if(process.env.DBC_BOARD06_ONLY==='1'){
      for(const width of [320,390,1280])await checkBoard06(width);
      console.log('PASS board 06 renter states: actual timelines, applied handover and refund outcomes, and no payment or rental writes.');
      return;
    }
    if (process.env.DBC_DELIVERY_RECOVERY_ONLY === '1') {
      for (const width of [320,1440]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?delivery-recovery=read-error`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="delivery-quote-read-retry"]')`);i++)await wait(30);
        assert.match(await client.evaluate('document.body.innerText'),/Couldn’t load this delivery quote/);
        assert.doesNotMatch(await client.evaluate('document.body.innerText'),/Private fixture delivery quote/);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-chat-composer"] textarea')`),true);
        await client.evaluate(`document.querySelector('[data-testid="delivery-quote-read-retry"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`/payment needs checking/i.test(document.querySelector('[data-message-id="delivery-recovery-row"]')?.innerText??'')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="delivery-recovery-row"]').innerText`),/payment needs checking/i);
        assert.deepEqual(await client.evaluate(`window.__actions.filter(call=>call.ref.startsWith('rentalDelivery.'))`),[]);
      }
      for (const width of [320,1440]) for (const state of ['missing','review','failed']) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?delivery-recovery=${state}`});
        const selector='[data-testid="delivery-quote-message-team"]';
        for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(50);
        const layout=await client.evaluate(`(() => {
          const button=document.querySelector(${JSON.stringify(selector)}), row=button?.closest('[data-message-id]');
          if(!row)return null;
          const box=button.getBoundingClientRect();
          return { text:row.innerText,left:box.left,right:box.right,height:box.height,
            actions:[...row.querySelectorAll('button')].map(button=>button.textContent.trim()) };
        })()`);
        assert(layout && layout.left>=0 && layout.right<=width && layout.height>=44, `The ${state} quote offers a touch-sized support action at ${width}px: ${JSON.stringify(layout)}`);
        assert.match(layout.text,state==='missing'?/quote is unavailable/i:state==='failed'?/payment failed/i:/payment needs checking/i);
        if(state==='failed'){
          assert.match(layout.text,/account credit released: £10\.00/i);
          assert.match(layout.text,/ask the team for a fresh quote/i);
        }else assert.doesNotMatch(layout.text,/fresh quote/i);
        assert.doesNotMatch(layout.text,/accept quote|continue to secure payment/i);
        assert.deepEqual(layout.actions,['Message the team']);
        await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
        assert.equal(await client.evaluate("document.activeElement?.getAttribute('aria-label')"),'Message');
        assert.deepEqual(await client.evaluate(`window.__actions.filter(call=>call.ref.startsWith('rentalDelivery.'))`),[]);
        await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
        fs.writeFileSync(`/tmp/dbc-chat-delivery-${state}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS missing, failed and payment-review delivery quotes return to the renter chat composer.');return;
    }
    if (process.env.DBC_EXCHANGE_LAYOUT_ONLY === '1') {
      for (const [width,state] of [[320,'estimate-error'],[1440,'settlement-error']]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?exchange-layout=${state}`});
        const selector='[data-testid="active-exchange-read-error"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(30);
        const initial=await client.evaluate(`(()=>{
          const card=document.querySelector(${JSON.stringify(selector)}),box=card?.getBoundingClientRect();
          return {retry:card?.querySelector('button')?.innerText,fits:!!box&&box.left>=0&&box.right<=innerWidth,composer:!!document.querySelector('[aria-label="Message"]'),privateError:document.body.innerText.includes('Private fixture exchange')};
        })()`);
        assert.deepEqual(initial,{retry:state==='estimate-error'?'Retry equipment estimate':'Retry payment status',fits:true,composer:true,privateError:false});
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="exchange-layout-row"]').innerText.includes('Continue to secure payment')`),false);
        await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).querySelector('button').click()`);
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="exchange-layout-row"]').innerText.includes(${JSON.stringify(state==='estimate-error'?'£30.00':'Continue to secure payment')})`),true);
        assert.equal(await client.evaluate(`window.__actions.filter(call=>call.ref.startsWith('activeExchangeCheckout.')).length`),0);
      }

      for (const width of [320,1440]) for (const state of ['missing','expired']) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?exchange-layout=${state}`});
        const selector='[data-testid="active-exchange-unavailable"]';
        for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(50);
        const layout=await client.evaluate(`(() => {
          const card=document.querySelector(${JSON.stringify(selector)}), row=card?.closest('[data-message-id]');
          if(!row)return null;
          const box=card.getBoundingClientRect();
          return { text:row.innerText,left:box.left,right:box.right,bounds:card.querySelector('button').getBoundingClientRect().toJSON(),
            actions:[...row.querySelectorAll('button,a')].map(button=>button.textContent.trim()) };
        })()`);
        assert(layout && layout.left>=0 && layout.right<=width, `The ${state} exchange card remains visible and fits at ${width}px: ${JSON.stringify(layout)}`);
        assert.match(layout.text,/estimate is unavailable or expired/i);
        assert.doesNotMatch(layout.text,/£30\.00/);
        assert.deepEqual(layout.actions,['Message the team']);
        assert(layout.bounds.height>=44);
        await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).querySelector('button').click()`);
        assert.equal(await client.evaluate("document.activeElement?.getAttribute('aria-label')"),'Message');
        await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
        fs.writeFileSync(`/tmp/dbc-chat-exchange-${state}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS missing and expired equipment estimates give renter chat recovery on mobile and desktop.');return;
    }
    if (process.env.DBC_RENTER_REQUEST_CARD_RETRY_ONLY === '1') {
      await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`
        const schedule=window.setTimeout;
        window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?250:delay,...args);
      `});
      for (const [width,kind] of [[320,'dates'],[1280,'extension']]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=${kind}&request-card-stalled`});
        const retry='[data-testid="renter-action-retry-status"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(retry)})`);i++)await wait(30);
        assert(await client.evaluate(`!!document.querySelector(${JSON.stringify(retry)})`),`A stalled ${kind} card becomes retryable`);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`),false);
        await client.evaluate(`document.querySelector(${JSON.stringify(retry)}).scrollIntoView({block:'center',behavior:'instant'})`);
        if(width===320) fs.writeFileSync("/tmp/dbc-renter-request-card-retry-320.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`document.querySelector(${JSON.stringify(retry)}).focus()`);
        await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
        await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`);i++)await wait(30);
        assert(await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`),`A fresh ${kind} check restores its request action`);
        assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`), "gaffer-renter-action-open", "Keyboard focus returns to the restored action in the same card");
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0);
      }
      console.log('PASS renter request and extension cards retry a stalled eligibility check.');return;
    }
    if (process.env.DBC_RENTER_REQUEST_REFRESH_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=dates&request-refresh-failure`});
        const opener='[data-testid="gaffer-renter-action-open"]', reason='[aria-label="Reschedule reason"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(opener)})`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(opener)}).click()`);
        await client.evaluate(`(()=>{const reason=document.querySelector('[aria-label="Reschedule reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot moved and we need the kit later.');reason.dispatchEvent(new Event('input',{bubbles:true}));reason.focus();window.__failRequestRefresh=true;document.dispatchEvent(new Event('visibilitychange'));})()`);
        const error='[data-testid="renter-request-read-error"] button';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(error)})`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(reason)})?.value`),'The shoot moved and we need the kit later.','A temporary read failure keeps the draft visible');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="send-renter-rental-request"]').matches(':disabled')`),true,'Stale rental options cannot submit a request');
        await client.evaluate(`window.__failRequestRefresh=false;const retry=document.querySelector(${JSON.stringify(error)});retry.focus();retry.click()`);
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector(${JSON.stringify(error)})`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(reason)})?.value`),'The shoot moved and we need the kit later.');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(reason)}).matches(':disabled')`),false);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'renter-rental-tools','Focus stays within the recovered request');
      }
      console.log('PASS renter request stays visible across a temporary options outage at 320px and 1280px.');return;
    }
    if (process.env.DBC_RENTER_REQUEST_LOCK_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=dates&request-lock=1`});
        const opener='[data-testid="gaffer-renter-action-open"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(opener)})`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(opener)}).click()`);
        await client.evaluate(`(()=>{const reason=document.querySelector('[aria-label="Reschedule reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot moved and we need the kit later.');reason.dispatchEvent(new Event('input',{bubbles:true}));reason.focus();window.__lockRenterRequest=true;document.dispatchEvent(new Event('visibilitychange'));})()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-actions-temporarily-locked"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Reschedule reason"]')?.value`),'The shoot moved and we need the kit later.','A temporary booking lock preserves the renter’s in-progress request');
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Reschedule reason"]').matches(':disabled')`),true,'The form cannot be edited or submitted through a lock');
        await client.evaluate(`window.__lockRenterRequest=false;document.dispatchEvent(new Event('visibilitychange'))`);
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('[data-testid="renter-actions-temporarily-locked"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Reschedule reason"]')?.value`),'The shoot moved and we need the kit later.','The same draft is ready after the lock clears');
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Reschedule reason"]').matches(':disabled')`),false);
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0);
      }
      console.log('PASS renter request preserves draft across a temporary booking lock at 320px and 1280px.');return;
    }
    if (process.env.DBC_PROPOSED_VERIFICATION_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=dates&proposed-verification`});
        const findAction = `[...document.querySelectorAll('[data-testid="renter-rental-tools"] button')].find(button=>button.textContent==='Verify for these dates')`;
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`);i++)await wait(30);
        await client.evaluate(`document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);
        await client.evaluate(`(()=>{
          const date=document.querySelector('[aria-label="New rental start date"]'), reason=document.querySelector('[aria-label="Reschedule reason"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(date,'2030-01-08');
          date.dispatchEvent(new Event('input',{bubbles:true}));date.dispatchEvent(new Event('change',{bubbles:true}));
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot dates changed.');
          reason.dispatchEvent(new Event('input',{bubbles:true}));
          window.originalProposedTimer=window.setTimeout;
          window.setTimeout=(run,delay,...args)=>window.originalProposedTimer(run,delay===45000?200:delay,...args);
        })()`);
        for(let i=0;i<80&&!await client.evaluate(`!!(${findAction})`);i++)await wait(30);
        assert(await client.evaluate(`!!(${findAction})`),'The renter can start the proposed-date check');
        await client.evaluate(`(${findAction}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!(${findAction}) && !(${findAction}).disabled`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"]').innerText`),/Couldn’t confirm verification for these dates/);
        await client.evaluate(`window.__finishProposedVerification({prepared:true});window.setTimeout=window.originalProposedTimer`);
        await wait(120);
        assert.equal(await client.evaluate('location.pathname'),'/','A late receipt cannot redirect after timeout');
        await client.evaluate(`(${findAction}).click();window.__finishProposedVerification({ok:true})`);
        for(let i=0;i<80&&!await client.evaluate(`!!(${findAction}) && !(${findAction}).disabled`);i++)await wait(30);
        assert.equal(await client.evaluate('location.pathname'),'/','An incomplete receipt cannot redirect');
        const calls=await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalOperations.renterPrepareProposedVerification').map(call=>call.args)`);
        assert.equal(calls.length,2);
        assert.deepEqual(calls[0],calls[1],'Retry keeps the same rental and proposed start');
        assert.equal(calls[0].bookingId,'booking-camera');
        await client.evaluate(`(${findAction}).click();window.__finishProposedVerification({prepared:true})`);
        for(let i=0;i<80&&await client.evaluate("location.pathname==='/'");i++)await wait(30);
        assert.equal(await client.evaluate('location.pathname'),'/account/verification/booking-camera');
      }
      console.log('PASS proposed date verification retries preserve the proposed start, ignore late and incomplete receipts, and open the exact rental.');return;
    }
    if (process.env.DBC_REQUEST_AVAILABILITY_RETRY_ONLY === '1') {
      for (const [width,kind] of [[320,'handover'],[1280,'dates']]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=${kind}&availability-read${kind==='dates'?'&date-suggestion=2030-01-08':''}`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`);i++)await wait(30);
        await client.evaluate(`document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);
        const field=kind==='dates'?'[aria-label="New rental start date"]':'[data-testid="renter-handover-time"]';
        const reason=kind==='dates'?'[aria-label="Reschedule reason"]':'[data-testid="renter-handover-reason"]';
        if(kind==='dates'){
          for(let i=0;i<80&&!await client.evaluate(`document.querySelector(${JSON.stringify(field)})?.value==='2030-01-08'`);i++)await wait(30);
          assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(field)})?.value`),'2030-01-08','The chat opens with the explicitly requested date');
          assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"]').innerText`),/Add a short reason to check availability/);
        }
        const value=kind==='dates'?'2030-01-09':'19:00';
        await client.evaluate(`(()=>{
          const control=document.querySelector(${JSON.stringify(field)}),textarea=document.querySelector(${JSON.stringify(reason)});
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(control),'value').set.call(control,${JSON.stringify(value)});
          control.dispatchEvent(new Event('input',{bubbles:true}));control.dispatchEvent(new Event('change',{bubbles:true}));
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(textarea,'The shoot dates changed.');
          textarea.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
        const form='[data-testid="renter-rental-tools"] form';
        const retry='[data-testid="renter-request-preview-error"] button';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(retry)})`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('${form} button:not([type="button"])').disabled`),true);
        assert.equal(await client.evaluate(`document.querySelector('${form}').innerText.includes('Checking availability…')`),false,'The error replaces contradictory loading copy');
        await client.evaluate(`const control=document.querySelector(${JSON.stringify(retry)});control.focus();control.click()`);
        for(let i=0;i<80&&await client.evaluate(`document.querySelector('${form} button:not([type="button"])').disabled`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('${form} button:not([type="button"])').disabled`),false,'Retry fetches a fresh check and enables sending');
        assert.equal(await client.evaluate(`document.activeElement===document.querySelector('${form} button:not([type="button"])')`),true,'After availability is confirmed, focus moves from the disappearing retry control to the request action');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(field)}).value`),value);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(reason)}).value`),'The shoot dates changed.');
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0);
      }
      console.log('PASS renter pickup/return and date availability retry preserves the form without submitting.');return;
    }
    if (process.env.DBC_REQUEST_HISTORY_READ_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=cancel&request-history-read&request-history-pagination`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`),true,'History failure leaves the rental chat action available');
        await client.evaluate(`document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-request-history-read-error"]')`);i++)await wait(30);
        const initial=await client.evaluate(`(()=>{
          const card=document.querySelector('[data-testid="rental-request-history-read-error"]'),box=card?.getBoundingClientRect();
          return {retry:card?.querySelector('button')?.innerText,fits:!!box&&box.left>=0&&box.right<=innerWidth,form:!!document.querySelector('[data-testid="renter-rental-tools"] form'),privateError:document.body.innerText.includes('Private fixture history read error')};
        })()`);
        assert.deepEqual(initial,{retry:'Retry request history',fits:true,form:true,privateError:false});
        await client.evaluate(`(()=>{
          const field=document.querySelector('[aria-label="Cancellation request details"]');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Keep my cancellation draft.');
          field.dispatchEvent(new Event('input',{bubbles:true}));
          const retry=document.querySelector('[data-testid="rental-request-history-read-error"] button');
          retry.focus();retry.click();
        })()`);
        assert.match(await client.evaluate(`document.querySelector('[aria-label="Your rental requests"]')?.innerText??''`),/Please cancel this rental/);
        assert.equal(await client.evaluate(`document.activeElement?.matches('[aria-label="Your rental requests"] h3')`),true,'Recovered request history receives focus from its retry control');
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Cancellation request details"]')?.value`),'Keep my cancellation draft.');
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0);
        await client.evaluate(`window.__fixtureCancellationProcessing=true;window.__setFocus('booking-camera')`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[aria-label="Your rental requests"]')?.innerText.includes('Cancellation and settlement processing')`);i++)await wait(25);
        const historyHeader=await client.evaluate(`document.querySelector('[aria-label="Your rental requests"] header').innerText`);
        assert.match(historyHeader,/1 processing/i,'The request history summarizes the cancellation that is still processing');
        assert.doesNotMatch(historyHeader,/0 awaiting review/i);
        const more=`[...document.querySelector('[aria-label="Your rental requests"]').querySelectorAll('button')].find(button=>button.textContent.includes('earlier requests'))`;
        await client.evaluate(`const control=${more};control.focus();control.click()`);
        assert.equal(await client.evaluate(`document.activeElement===${more}`),true,'The earlier-requests control retains focus during pagination');
        await client.evaluate('window.__finishHistoryPage()');
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[aria-label="Your rental requests"]').textContent.includes('Earlier rental request.')`);i++)await wait(25);
        assert.equal(await client.evaluate(`document.activeElement?.matches('[aria-label="Your rental requests"] article') && document.activeElement.textContent.includes('Earlier rental request.')`),true,'The first additional request receives focus when pagination completes');
      }
      console.log('PASS renter request history retry and pagination preserve keyboard focus and the draft without submitting.');return;
    }
    if (process.env.DBC_PRICE_READ_RETRY_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&price-read=error`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-price-read-error"]')`);i++)await wait(30);
        const initial=await client.evaluate(`(()=>{
          const card=document.querySelector('[data-testid="renter-price-read-error"]'),box=card?.getBoundingClientRect();
          return {retry:card?.querySelector('button')?.innerText,fits:!!box&&box.left>=0&&box.right<=innerWidth,composer:!!document.querySelector('[aria-label="Message"]'),privateError:document.body.innerText.includes('Private fixture price read error')};
        })()`);
        assert.deepEqual(initial,{retry:'Retry price controls',fits:true,composer:true,privateError:false});
        await client.evaluate(`document.querySelector('[data-testid="renter-price-read-error"] button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[aria-label="Rental price"]')?.innerText.includes('£125.00')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental price"]')?.innerText.includes('£125.00')`),true);
        assert.equal(await client.evaluate(`window.__actions.filter(call=>call.ref.startsWith('rentalPricePayments.')).length`),0);
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&price-read=empty`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Message"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Rental price"]')`),false);
      }
      console.log('PASS renter chat retries a failed price change read without starting a payment.');return;
    }
    if (process.env.DBC_VERIFY_SUMMARY_READ_ONLY === '1') {
      for (const [width,variant] of [[320,'paid'],[1280,'unpaid']]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&verification-summary-read=${variant}`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="verification-summary-read-error"]')`);i++)await wait(30);
        const initial=await client.evaluate(`(()=>{
          const card=document.querySelector('[data-testid="verification-summary-read-error"]'),box=card?.getBoundingClientRect();
          return {retry:card?.querySelector('button')?.innerText,fits:!!box&&box.left>=0&&box.right<=innerWidth,composer:!!document.querySelector('[aria-label="Message"]'),privateError:document.body.innerText.includes('Private fixture verification status error')};
        })()`);
        assert.deepEqual(initial,{retry:'Retry verification status',fits:true,composer:true,privateError:false});
        await client.evaluate(`document.querySelector('[data-testid="verification-summary-read-error"] button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-verification-summary"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-verification-summary"]')`),true);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-verification-direct-link"]')?.getAttribute('aria-label')`),variant==='paid'?'Open rental verification':'View rental payment status');
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&verification-summary-read=missing`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Message"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-verification-summary"],[data-testid="verification-summary-read-error"]')`),false);
      }
      console.log('PASS renter chat retries verification status and preserves the payment gate.');return;
    }
    if (process.env.DBC_CARD_CLAIM_READ_RETRY_ONLY === '1') {
      for (const [width,variant] of [[320,'booking'],[1280,'charges']]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&claim-read=${variant}`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-card-claims-read-error"]')`);i++)await wait(30);
        const initial=await client.evaluate(`(()=>{
          const card=document.querySelector('[data-testid="renter-card-claims-read-error"]'),box=card?.getBoundingClientRect();
          return {retry:card?.querySelector('button')?.innerText,fits:!!box&&box.left>=0&&box.right<=innerWidth,composer:!!document.querySelector('[aria-label="Message"]'),privateError:document.body.innerText.includes('Private fixture claim')};
        })()`);
        assert.deepEqual(initial,{retry:'Retry card summary',fits:true,composer:true,privateError:false});
        await client.evaluate(`document.querySelector('[data-testid="renter-card-claims-read-error"] button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Your damage and late-fee assessments"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your damage and late-fee assessments"]')?.innerText.includes('£250.00')`),true);
        assert.equal(await client.evaluate(`window.__actions.filter(call=>call.ref.startsWith('securityCharges.')||call.ref==='checkout.retrySavedCard').length`),0);
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&claim-read=legacy`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Message"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Your damage and late-fee assessments"],[data-testid="renter-card-claims-read-error"]')`),false);
      }
      console.log('PASS renter chat retries saved-card status reads without executing payment actions.');return;
    }
    if (process.env.DBC_EQUIPMENT_STALLED_READ_ONLY === '1') {
      await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`
        const schedule=window.setTimeout;
        window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?300:delay,...args);
      `});
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        for (const [type,search,result] of [
          ['swap','swap-read=stalled','[data-testid="rental-swap-approval"]'],
          ['addition','addition-native&addition-stalled','[data-testid="rental-addition-card"]'],
        ]) {
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&${search}`});
          const error=type==='addition'
            ? '[data-message-id="current-addition-paylink"] [data-testid="rental-addition-read-error"]'
            : '[data-testid="rental-swap-read-error"]';
          for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(error)})`);i++)await wait(30);
          const unavailable=await client.evaluate(`(()=>{
            const card=document.querySelector(${JSON.stringify(error)}),button=card?.querySelector('button');
            card?.scrollIntoView({block:'center'});
            const box=button?.getBoundingClientRect();
            return { fits:!!box&&box.left>=0&&box.right<=innerWidth&&box.height>=44,
              timedOut:card?.textContent.includes('took too long'), noOffer:!document.querySelector(${JSON.stringify(result)}),
              composer:!!document.querySelector('[aria-label="Message"]'), box:box?.toJSON(), text:card?.textContent };
          })()`);
          assert(unavailable.fits&&unavailable.timedOut&&unavailable.noOffer&&unavailable.composer,`A silent ${type} read becomes retryable at ${width}px: ${JSON.stringify(unavailable)}`);
          if (type === 'addition') {
            assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-addition-read-error"]').length`),1,"Historical quote messages share one recovery card");
            assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="old-addition"]')`),false,"An older quote does not leave a blank row or ask the renter to retry");
          }
          fs.writeFileSync(`/tmp/dbc-chat-${type}-stalled-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          await client.evaluate(`document.querySelector(${JSON.stringify(error)}).querySelector('button').focus()`);
          await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
          await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter'});
          for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(result)})`);i++)await wait(30);
          const recovered=await client.evaluate(`(()=>{
            const card=document.querySelector(${JSON.stringify(result)}),active=document.activeElement;
            return {card:!!card,focus:!!card&&active!==document.body&&(card.contains(active)||active.contains(card)),
              active:active?.outerHTML.slice(0,200),writes:[...(window.__actions??[]),...(window.__mutations??[])].filter(call=>/rental(SwapPayments|Additions|SwapState|AdditionState)/.test(call.ref)),
              messages:[...document.querySelectorAll('[data-testid^="rental-addition"],[data-testid^="rental-swap"]')].map(node=>node.dataset.testid)};
          })()`);
          assert(recovered.card&&recovered.focus&&!recovered.writes.length,`Recovered ${type} displays the exact card, restores focus and makes no decision at ${width}px: ${JSON.stringify(recovered)}`);
          if (type === 'addition') {
            assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-addition-read-error"]').length`),0,"Success clears the whole conversation's recovery state");
            assert.equal(await client.evaluate(`document.querySelector('[data-message-id="old-addition"]')?.innerText.includes('no longer current')`),true,"The historical quote keeps its read-only outcome");
          }
        }
      }
      console.log('PASS stalled exact equipment reads recover in place with keyboard focus at 320px and 1280px.');return;
    }
    if (process.env.DBC_SWAP_READ_RETRY_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&swap-read=error`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-swap-read-error"]')`);i++)await wait(30);
        const initial=await client.evaluate(`(()=>{
          const card=document.querySelector('[data-testid="rental-swap-read-error"]'),box=card?.getBoundingClientRect();
          return {retry:card?.querySelector('button')?.innerText,fits:!!box&&box.left>=0&&box.right<=innerWidth,composer:!!document.querySelector('[aria-label="Message"]'),privateError:document.body.innerText.includes('Private fixture swap read failure')};
        })()`);
        assert.deepEqual(initial,{retry:'Retry equipment change check',fits:true,composer:true,privateError:false});
        await client.evaluate(`document.querySelector('[data-testid="rental-swap-read-error"] button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-swap-approval"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-swap-approval"]')?.innerText.includes('Sony FX6 camera')`),true);
        assert.equal(await client.evaluate(`window.__actions.filter(call=>call.ref.startsWith('rentalSwapPayments.')).length`),0);
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&swap-read=empty`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="swap-read-row"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-swap-approval"],[data-testid="rental-swap-read-error"]')`),false);
      }
      console.log('PASS renter chat retries a failed equipment change check locally without enabling missing proposals.');return;
    }
    if (process.env.DBC_RENTER_ADDITION_NATIVE_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&addition-native`});
        const payment = '[data-testid="addition-payment-link"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${payment}')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('${payment}')?.closest('[data-message-id]')?.dataset.messageId`),'current-addition-paylink');
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-addition-card"]').length`),1);
        assert.match(await client.evaluate(`document.querySelector('${payment}').innerText`),/Review & pay £24\.50/);
        assert.equal(await client.evaluate(`document.querySelector('${payment}').getAttribute('href')`),'https://checkout.stripe.com/c/pay/cs_test_addition');
        assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="earlier-addition"],[data-message-id="owner-copy-addition"] ${payment},[data-message-id="old-addition"] ${payment}')`),false);
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&addition-native&addition-blocked`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="addition-pickup-verification"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('${payment}')`),false);
        await client.evaluate(`document.querySelector('[data-testid="addition-pickup-verification"] button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.getAttribute('aria-label')==='Message'`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[aria-label="Message"]').value`),/check my verification.*confirm the pickup time/i);
        assert.equal(await client.evaluate(`window.__actions.filter(call=>/payment|stripe|checkout|refund|charge/i.test(call.ref)).length`),0);
      }
      console.log('PASS the exact equipment addition uses one native card in full rental chat, hides a blocked payment and drafts a verification request.');return;
    }
    if (process.env.DBC_ADDITION_READ_RETRY_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&addition-read=error`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-addition-read-error"]')`);i++)await wait(30);
        const initial=await client.evaluate(`(()=>{
          const card=document.querySelector('[data-testid="rental-addition-read-error"]'),box=card?.getBoundingClientRect();
          return {retry:card?.querySelector('button')?.innerText,fits:!!box&&box.left>=0&&box.right<=innerWidth,composer:!!document.querySelector('[aria-label="Message"]'),privateError:document.body.innerText.includes('Private fixture add-on state error')};
        })()`);
        assert.deepEqual(initial,{retry:'Retry equipment update',fits:true,composer:true,privateError:false});
        await client.evaluate(`document.querySelector('[data-testid="rental-addition-read-error"] button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-addition-card"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-addition-card"]')?.innerText.includes('Sony 24–70mm lens')`),true);
        assert.equal(await client.evaluate(`window.__actions.filter(call=>call.ref.startsWith('rentalAdditions.')).length`),0);
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&addition-read=empty`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Message"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-addition-card"],[data-testid="rental-addition-read-error"]')`),false);
      }
      console.log('PASS renter chat retries a failed equipment update check locally and hides unavailable proposals.');return;
    }
    if (process.env.DBC_RENTER_ALERT_PERMISSION_ONLY === '1') {
      await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
        if (location.search.includes('blocked-alerts')) Object.defineProperty(Notification,'permission',{configurable:true,value:'denied'});
        if (location.search.includes('installed-alerts')) Object.defineProperty(navigator,'standalone',{configurable:true,value:true});
      `});
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&blocked-alerts`});
        const prompt='[aria-label="Chat notifications"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(prompt)})`);i++)await wait(30);
        const copy=await client.evaluate(`document.querySelector(${JSON.stringify(prompt)})?.innerText`);
        assert.match(copy,/blocked in your browser settings. Allow them/i,'Denied notification permission exposes the steps that can actually restore it');
        assert.doesNotMatch(copy,/Installing the app is optional/i);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(prompt)}).previousElementSibling?.dataset.messageId`),'gaffer-reply');
        const publish = status => client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:renter-notification-status',{detail:{accountId:'synthetic-renter',status:${JSON.stringify(status)}}}));true`);
        await publish('active');
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector(${JSON.stringify(prompt)})`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(prompt)})`), false);
        await publish('inactive');
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(prompt)})`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(prompt)})`), true, 'An inactive formerly connected device receives the invitation again');
      }
      await client.cmd("Emulation.setUserAgentOverride",{userAgent:"Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",platform:"iPhone"});
      for (const installed of [false,true]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&blocked-alerts${installed?'&installed-alerts':''}`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Chat notifications"]')`);i++)await wait(30);
        const copy=await client.evaluate(`document.querySelector('[aria-label="Chat notifications"]')?.innerText`);
        assert.match(copy,installed?/Open iPhone or iPad Settings/i:/Add to Home Screen/i);
        assert.doesNotMatch(copy,installed?/Add to Home Screen/i:/blocked in your browser settings/i);
      }
      console.log('PASS renter alert onboarding explains denied browser permission after the initial answer.');return;
    }
    if (process.env.DBC_RENTER_ALERTS_FIT_ONLY === '1') {
      for (const [width,height] of [[320,640],[390,700],[768,700],[1280,900]]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&alert-layout=${width}`});
        const prompt='[aria-label="Chat notifications"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(prompt)})`);i++)await wait(30);
        await wait(300);
        fs.writeFileSync(`/tmp/dbc-renter-alerts-fit-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const layout = await client.evaluate(`(()=>{
          const prompt=document.querySelector(${JSON.stringify(prompt)});
          const pane=prompt.closest('[aria-label="Rental conversation"]').getBoundingClientRect();
          const composer=document.querySelector('[data-testid="renter-chat-composer"]').getBoundingClientRect();
          const controls=[...prompt.querySelectorAll('button')].map(button=>{
            const rect=button.getBoundingClientRect(),hit=document.elementFromPoint(rect.left+rect.width/2,rect.bottom-4);
            return {text:button.textContent,top:rect.top,bottom:rect.bottom,hit:button.contains(hit)};
          });
          return {controls,top:pane.top,bottom:Math.min(pane.bottom,composer.top),width:document.documentElement.scrollWidth};
        })()`);
        assert(layout.controls.length===2&&layout.width<=width&&layout.controls.every(button=>button.top>=layout.top-1&&button.bottom<=layout.bottom+1&&button.hit),`The initial alert actions are fully usable above the composer at ${width} × ${height}: ${JSON.stringify(layout)}`);
      }
      console.log('PASS renter alert actions fit on initial open at four breakpoints.');return;
    }
    if (process.env.DBC_CHAT_ALERT_DISMISS_FOCUS_ONLY === '1') {
      for (const width of [320,1440]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1`});
        await client.evaluate(`localStorage.removeItem('dbc_chat_notification_offer:synthetic-renter');window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-reset',{detail:'synthetic-renter'}))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Chat notifications"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Chat notifications"]').previousElementSibling?.getAttribute('data-message-id')`),'gaffer-reply');
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-dismissed',{detail:'other-renter'}))`);
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notifications"]')`),true);
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-dismissed',{detail:'synthetic-renter'}))`);
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notifications"]')`),false,'An already open conversation respects the widget dismissal immediately');
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:chat-notification-offer-reset',{detail:'synthetic-renter'}))`);
        await client.evaluate(`document.querySelector('[aria-label="Chat notifications"] button:last-child').focus()`);
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});
        await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notifications"]')`),false);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'renter-notification-settings','Dismissal returns focus to the remaining chat alerts control');
      }
      console.log('PASS renter notification prompt follows the first answer and returns focus to Alerts after dismissal.');return;
    }
    if (process.env.DBC_RENTER_ASK_GAFFER_FOCUS_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1`});
        const opener='[data-testid="rental-gaffer-gear-help"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(opener)})`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(opener)}).focus()`);
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});
        await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
        const forwarded=await client.evaluate(`({booking:window.__gafferOpen?.bookingId,origin:window.__gafferOpen?.returnFocus===document.querySelector(${JSON.stringify(opener)})})`);
        assert.deepEqual(forwarded,{booking:'booking-camera',origin:true},'The renter shortcut opens the selected rental and identifies its focus return control');
      }
      console.log('PASS renter Ask Gaffer sends the scoped widget opener for keyboard focus restoration.');return;
    }
    if (process.env.DBC_CREDIT_LAYOUT_ONLY === '1' && process.env.DBC_CREDIT_AMOUNTS_ONLY === '1') {
      for (const width of [320,390]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:true});
        for (const [scenario,selector] of [
          ['board06=refund-large','[data-testid="rental-change-message-card"] [class*="refundValue"]'],
          ['credit-layout=large','[data-testid="rental-credit-offer-amount"]'],
          ['board06=refund-failed','[data-testid="rental-change-message-card"] [class*="refundValue"]'],
        ]) {
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${scenario}`});
          for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);index++)await wait(40);
          await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',behavior:'instant'})`);
          const layout=await client.evaluate(`(()=>{
            const amount=document.querySelector(${JSON.stringify(selector)}),card=amount.closest('[data-message-id]'),panel=amount.closest('[class*="refundPanel"]')??amount.parentElement.parentElement;
            const label=panel.querySelector('[class*="refundLabel"] strong');
            const lines=node=>{const range=document.createRange();range.selectNodeContents(node);return [...range.getClientRects()].length};
            return {amount:amount.innerText,amountLines:lines(amount),label:label?.innerText,labelLines:label?lines(label):0,panelFits:panel.scrollWidth<=panel.clientWidth+1,cardFits:card.scrollWidth<=card.clientWidth+1,viewportFits:document.documentElement.scrollWidth<=innerWidth};
          })()`);
          fs.writeFileSync(`/tmp/dbc-chat-money-${scenario.replace('=','-')}-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
          assert.equal(layout.amount,scenario==='board06=refund-failed'?'£15.00':'£1,286,500.00');
          assert(layout.amountLines===1&&layout.labelLines<=2&&layout.panelFits&&layout.cardFits&&layout.viewportFits,`Long monetary status fits at ${width}px: ${JSON.stringify(layout)}`);
        }
      }
      console.log("PASS renter chat long refund and credit amounts and status labels.");
      return;
    }
    if (process.env.DBC_CREDIT_LAYOUT_ONLY === '1') {
      for (const width of [320,1440]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?credit-layout=read-error`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-credit-offer-read-error"]')`);i++)await wait(30);
        const failedOffer=await client.evaluate(`(()=>{
          const card=document.querySelector('[data-testid="rental-credit-offer-read-error"]'),box=card?.getBoundingClientRect();
          return {retry:card?.querySelector('button')?.textContent?.trim(),fits:!!box&&box.left>=0&&box.right<=innerWidth,composer:!!document.querySelector('[aria-label="Message"]'),leak:document.body.innerText.includes('Synthetic offer read failure')};
        })()`);
        assert.deepEqual(failedOffer,{retry:'Retry credit check',fits:true,composer:true,leak:false});
        await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer-read-error"] button').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-credit-offer-request-review"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer"]')?.innerText.includes('£25.00')`),true,'Retry returns the authoritative offer in the same conversation');
      }
      for (const width of [320,1440]) for (const state of ['available','expired','missing']) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&credit-layout=${state}&creditMessage=credit-layout-row#chat`});
        const selector=`[data-testid="rental-credit-offer${state==='available'?'':'-unavailable'}"]`;
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(50);
        const layout=await client.evaluate(`(() => {
          const card=document.querySelector(${JSON.stringify(selector)}), row=card?.closest('[data-message-id]');
          if(!row)return null;
          const box=card.getBoundingClientRect();
          return { echo:row.innerText.includes('The team can review a proposed'), left:box.left,right:box.right,
            amount:row.innerText.includes('£25.00'), buttons:[...row.querySelectorAll('button')].map(button=>button.textContent.trim()) };
        })()`);
        assert(layout && !layout.echo && layout.left>=0 && layout.right<=width, `The ${state} credit card fits and renders without a stale historical offer at ${width}px: ${JSON.stringify(layout)}`);
        assert.equal(layout.amount,state==='available');
        if(state==='available'){
          assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'linked-credit-offer');
          assert.equal(await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalRequests.submit')`),false);
          await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer-request-review"]').click()`);
          assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-credit-offer"] [role="status"]')?.textContent ?? null`),null,'The mounted request form acknowledges the click without a contradictory error');
          const review=await client.evaluate(`(()=>{
            const dialog=document.querySelector('[data-testid="renter-request-overlay"]'),summary=dialog?.querySelector('[data-testid="renter-cancellation-summary"]');
            return {open:!dialog?.hidden,message:summary?.innerText.includes('£25.00'),standardRefund:summary?.innerText.includes('Full refund under your accepted terms'),reason:!!dialog?.querySelector('[aria-label="Cancellation request details"]')};
          })()`);
          assert.deepEqual(review,{open:true,message:true,standardRefund:false,reason:false},'The offer opens an explicit account-credit review, without unrelated refund choices');
          await client.evaluate(`[...document.querySelectorAll('[data-testid="renter-request-overlay"] button')].find(button=>button.textContent.trim()==='Request cancellation with credit').click()`);
          const sent=await client.evaluate(`window.__mutations.find(call=>call.ref==='rentalRequests.submit')?.args`);
          assert.equal(sent?.creditOfferId,'sample-offer');
          assert.equal(sent?.displayedCancellationKind,'full_refund');
          assert.equal(sent?.cancellationChoice,undefined);
        }else{
          assert.deepEqual(layout.buttons,['Message the team']);
          await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).querySelector('button').click()`);
          assert.equal(await client.evaluate("document.activeElement?.getAttribute('aria-label')"),'Message');
        }
        if(state==='expired'){
          await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
          fs.writeFileSync(`/tmp/dbc-chat-credit-expired-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
      }
      console.log('PASS renter cancellation credit card uses one authoritative message with chat recovery on mobile and desktop.');return;
    }
    if(process.env.DBC_REVIEW_COMMENT_REQUIREMENT_ONLY==='1'){
      for (const width of [320,390,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?review-layout=pending`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-review-form"]')`);i++)await wait(30);
        const requirement = await client.evaluate(`(()=>{
          const field=document.querySelector('[data-testid="rental-review-form"] textarea');
          const label=field.labels[0];
          const hint=document.getElementById(field.getAttribute('aria-describedby'));
          return {label:label.textContent,hint:hint.textContent,visible:hint.getBoundingClientRect().height>2,required:field.required,minLength:field.minLength};
        })()`);
        assert.deepEqual(requirement,{label:'Your rental review',hint:'10 characters minimum',visible:true,required:true,minLength:10});
        const setComment=async value=>client.evaluate(`(()=>{
          const form=document.querySelector('[data-testid="rental-review-form"]'),field=form.querySelector('textarea');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(value)});
          field.dispatchEvent(new Event('input',{bubbles:true}));
          form.querySelector('[aria-label="4 stars"]').click();
        })()`);
        const disabled=()=>client.evaluate(`[...document.querySelectorAll('[data-testid="rental-review-form"] button')].find(button=>button.textContent==='Send review').disabled`);
        await setComment(' 123456789 '); assert.equal(await disabled(),true);
        await setComment(' 1234567890 '); assert.equal(await disabled(),false);
        const appearance=await client.evaluate(`(()=>{
          const form=document.querySelector('[data-testid="rental-review-form"]');
          const artwork=form.querySelector('[data-testid="review-aperture"]');
          const stars=[...form.querySelectorAll('[aria-label="Rental rating"] button svg path')];
          const center=el=>{const box=el.getBoundingClientRect();return (box.left+box.right)/2};
          artwork.scrollIntoView({block:'start',behavior:'instant'});
          return {
            centered:Math.abs(center(form)-center(artwork))<2,
            filled:stars.filter(star=>star.getAttribute('fill')!=='none').length,
            fits:form.scrollWidth<=form.clientWidth+1,
          };
        })()`);
        assert.deepEqual(appearance,{centered:true,filled:4,fits:true});
        fs.writeFileSync(`/tmp/dbc-renter-review-metal-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS renter review explains the required comment and enables submission at the server cutoff.');return;
    }
    if(process.env.DBC_REVIEW_SUBMISSION_RECOVERY_ONLY==='1'){
      for(const [width,variant] of [[320,'lost'],[1280,'failed'],[320,'incomplete']]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?review-layout=${variant}`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-review-form"]')`);i++)await wait(30);
        await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="rental-review-form"]'),field=form.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'The kit worked well for our shoot.');field.dispatchEvent(new Event('input',{bubbles:true}));form.querySelector('[aria-label="4 stars"]').click()})()`);
        await client.evaluate(`[...document.querySelectorAll('[data-testid="rental-review-form"] button')].find(button=>button.textContent.includes('Send review')).click()`);
        const expected=variant==='lost'?'[data-testid="rental-review-receipt"]':'[data-testid="rental-review-form"] [role="alert"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(expected)})`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(expected)})`),true,'An uncertain response resolves to a receipt or a safe retry');
        assert.equal(await client.evaluate(`document.body.textContent.includes('private fixture stack trace')`),false);
        if(variant!=='lost'){
          assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-review-form"] textarea')?.value`),'The kit worked well for our shoot.');
          assert.equal(await client.evaluate(`document.querySelector('[aria-label="4 stars"]').getAttribute('aria-pressed')`),'true');
          assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(expected)}).textContent`),/couldn’t confirm your review/i);
          await client.evaluate(`window.__retryReviewSubmit=true;[...document.querySelectorAll('[data-testid="rental-review-form"] button')].find(button=>button.textContent.includes('Send review')).click()`);
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-review-receipt"]')`);i++)await wait(30);
        }
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-review-receipt"]')`),true);
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='reviews.submitNative').length`),variant==='lost'?1:2);
      }
      console.log('PASS renter review recovers safely from interrupted submissions.');return;
    }
    if(process.env.DBC_REVIEW_READ_RETRY_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?review-layout=error`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="review-layout-row"],[data-testid="chat-load-error"]')`);i++)await wait(30);
        const initial=await client.evaluate(`({retry:document.querySelector('[data-testid="review-read-retry"]')?.textContent?.trim()??null,composer:!!document.querySelector('[aria-label="Message"]'),form:!!document.querySelector('[data-testid="rental-review-form"]')})`);
        assert.deepEqual(initial,{retry:'Retry review check',composer:true,form:false},'A failed eligibility check keeps chat usable and shows a retry without exposing the form');
        await client.evaluate(`document.querySelector('[data-testid="review-read-retry"]').click()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-review-form"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-review-form"]')`),true,'After eligibility loads, the same chat shows the real review form');
        assert.equal(await client.evaluate(`window.__mutations.some(call=>call.ref==='reviews.submitNative')`),false);
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?review-layout=ineligible`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="review-layout-row"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="rental-review-form"],[data-testid="review-read-retry"]')`),false,'A genuinely ineligible rental exposes no review submission or retry');
      }
      console.log('PASS renter review reads recover without closing chat or bypassing eligibility.');return;
    }
    if (process.env.DBC_REVIEW_LAYOUT_ONLY === '1') {
      for (const width of [320,390,768,1440]) for (const reviewState of ['pending','received']) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?review-layout=${reviewState}&legacy-duplicate`});
        const selector=`[data-testid="rental-review-${reviewState==='received'?'receipt':'form'}"]`;
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(50);
        const layout=await client.evaluate(`(()=>{const card=document.querySelector(${JSON.stringify(selector)}),heading=card?.querySelector('h3'),row=card?.closest('[data-message-id]'),box=card?.getBoundingClientRect(); if(!box||!heading)return null;const range=document.createRange();range.selectNodeContents(heading);const lines=[...range.getClientRects()];return {width:box.width,right:box.right,left:box.left,centered:lines.every(r=>Math.abs(r.left+r.width/2-box.left-box.width/2)<2),leftAligned:lines.every(r=>Math.abs(r.left-box.left-1-parseFloat(getComputedStyle(card).paddingLeft))<2),wide:row.dataset.wideMessageCard,copy:card.innerText,echo:row.innerText.includes('Leave an honest review'),starRows:new Set([...card.querySelectorAll('[aria-label="Rental rating"] button')].map(button=>button.getBoundingClientRect().top)).size}})()`);
        assert(layout&&layout.wide==='true'&&layout.left>=0&&layout.right<=width,`The actual renter chat gives the ${reviewState} review a wide card at ${width}px: ${JSON.stringify(layout)}`);
        assert.equal(layout.echo,false, 'An invitation renders only the purpose-built card to the renter');
        assert.equal(await client.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`),1,'Historical duplicate requests render one review card for the rental');
        assert.equal((layout.copy.match(/your feedback/gi)||[]).length,1);
        if(reviewState==='pending') {
          assert(layout.centered,`The review form heading stays centred at ${width}px`);
          assert.equal(layout.starRows,1,`The five rating controls fit on one row at ${width}px`);
        } else {
          assert(layout.centered,`The review receipt heading stays centred at ${width}px`);
          assert.doesNotMatch(layout.copy,/gaffer/i,'The receipt does not repeat the sender');
          assert.match(layout.copy,/Review received[\s\S]*team will check/i,'Receipt does not claim publication before moderation');
        }
        await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center'})`);
        fs.writeFileSync(`/tmp/dbc-chat-review-${reviewState}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS renter chat review form and receipt reference layouts at 320, 390, 768 and 1440 pixels.');return;
    }
    if (process.env.DBC_KIT_REQUEST_RECOVERY_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=items`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-items-open"]')`);i++)await wait(30);
        const submit='[data-testid="send-renter-rental-request"]';
        await client.evaluate(`document.querySelector('[data-testid="gaffer-items-open"]').click()`);
        await client.evaluate(`(()=>{
          const reason=document.querySelector('[data-testid="renter-item-change-request"]');
          document.querySelector('[data-testid="renter-item-change-0"] input').click();
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Please swap for a prime.');
          reason.dispatchEvent(new Event('input',{bubbles:true}));
          window.__fixtureLoseKitReceipt=true;
        })()`);
        await client.evaluate(`document.querySelector(${JSON.stringify(submit)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector(${JSON.stringify(submit)})?.textContent==='Retry same request'`);i++)await wait(30);
        const summary=await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').innerText`);
        assert.match(summary,/1× Sony 24–70mm lens/,'The original request identifies the booked item being changed');
        assert.match(summary,/Please swap for a prime\./);
        assert.doesNotMatch(summary,/Sony FX3 camera/,'The unselected kit stays out of the original request');
        await client.evaluate(`window.__fixtureLoseKitReceipt=false;document.querySelector(${JSON.stringify(submit)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-request-result"]')`);i++)await wait(30);
        const attempts=await client.evaluate(`window.__mutations.filter(entry=>entry.ref==='rentalRequests.submit').map(entry=>entry.args)`);
        assert.equal(attempts.length,2);
        assert.deepEqual(attempts[0].itemLineIndexes,[1]);
        assert.deepEqual(attempts[0],attempts[1],'Retry keeps the original items, note and request key');
      }
      console.log('PASS renter kit change summary and idempotent retry at 320px and 1280px.');return;
    }
    if (process.env.DBC_HANDOVER_REQUEST_RECOVERY_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=handover&handover-kind=return&handover-suggestion=19:00`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="gaffer-reply"]').innerText.split('Yes. I can check stock and calculate the extension.').length-1`),1,'The explanatory reply appears once in its request card');
        const submit='[data-testid="send-renter-rental-request"]';
        await client.evaluate(`document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-testid="renter-handover-time"]')?.value==='19:00'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-handover-time"]')?.value`),'19:00','The actual form retains the time Gaffer understood');
        assert.equal(await client.evaluate(`window.__mutations.filter(entry=>entry.ref==='rentalRequests.submit').length`),0,'Prefilling the time does not send a request');
        await client.evaluate(`(()=>{
          const time=document.querySelector('[data-testid="renter-handover-time"]'),reason=document.querySelector('[data-testid="renter-handover-reason"]');
          document.querySelector('[data-testid="renter-handover-item-0"]').click();
          time.value='20:00';time.dispatchEvent(new Event('change',{bubbles:true}));
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot wraps later.');
          reason.dispatchEvent(new Event('input',{bubbles:true}));
          window.__fixtureLoseHandoverReceipt=true;
        })()`);
        await client.evaluate(`const control=document.querySelector(${JSON.stringify(submit)});control.focus();control.click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector(${JSON.stringify(submit)})?.textContent==='Retry same request'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.textContent==='Retry same request'`),true,'Failed handover send keeps keyboard focus on the exact retry action');
        const summary=await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').innerText`);
        assert.match(summary,/Return at 20:00 London time/);
        assert.match(summary,/1× Sony 24–70mm lens/,'The original request identifies the affected line item');
        assert.doesNotMatch(summary,/Sony FX3 camera/,'The unselected kit stays out of the original request');
        await client.evaluate(`window.__fixtureLoseHandoverReceipt=false;document.querySelector(${JSON.stringify(submit)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-request-result"]')`);i++)await wait(30);
        const attempts=await client.evaluate(`window.__mutations.filter(entry=>entry.ref==='rentalRequests.submit').map(entry=>entry.args)`);
        assert.equal(attempts.length,2);
        assert.deepEqual(attempts[0].handoverLineIndexes,[1]);
        assert.equal(attempts[0].handoverTime,"20:00","The renter can adjust Gaffer’s initial time before sending");
        assert.deepEqual(attempts[0],attempts[1],'Retry keeps the original items, time and request key');
      }
      console.log('PASS renter handover request summary and idempotent retry at 320px and 1280px.');return;
    }
    if (process.env.DBC_COLLECTION_REQUEST_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        const collection = `http://127.0.0.1:${server.address().port}/?renter-action=delivery&collection-only`;
        await client.cmd('Page.navigate',{url:collection});
        const opener='[data-testid="owner-renter-action-open"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${opener}')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('${opener}')?.textContent`),/Request collection quote/);
        await client.evaluate(`document.querySelector('${opener}').click()`);
        const form='[data-testid="renter-delivery-request"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${form}')?.getClientRects().length`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('${form}')?.innerText`),/Collection address/);
        assert.equal(await client.evaluate(`document.querySelector('${form}').querySelectorAll('input[type="radio"]').length`),0);
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0);
        fs.writeFileSync(`/tmp/dbc-renter-collection-request-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`(()=>{
          const set=(selector,proto,value)=>{const input=document.querySelector(selector);Object.getOwnPropertyDescriptor(proto,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));};
          set('[data-testid="renter-delivery-address"]',HTMLTextAreaElement.prototype,'Studio 2, 1 Film Street, London SW1A 1AA');
          set('[data-testid="renter-delivery-postcode"]',HTMLInputElement.prototype,'SW1A 1AA');
          document.querySelector('[data-testid="send-renter-rental-request"]').click();
        })()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-request-result"]')`);i++)await wait(30);
        const requests=await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').map(call=>call.args)`);
        assert.equal(requests.length,1);
        assert.equal(requests[0].bookingId,'booking-camera');
        assert.equal(requests[0].deliveryLegs,'collection_only');
        assert.equal(await client.evaluate(`window.__actions.filter(call=>/payment|stripe|checkout|refund|charge/i.test(call.ref)).length`),0);
        await client.cmd('Page.navigate',{url:collection+'&collection-ineligible'});
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-testid="owner-renter-action"]')?.textContent.includes('currently unavailable')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('${opener}')`),false);
      }
      console.log('PASS active one-way renters can request return collection only; the two-width form sends one owned request without payment.');return;
    }
    if (process.env.DBC_RENTER_PRICE_CARD_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&price-card`});
        const card='[data-testid="renter-price-proposal"]', button=card+' button';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${button}')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('${card}')?.closest('[data-message-id]')?.dataset.messageId`),'newer-price');
        assert.equal(await client.evaluate(`document.querySelectorAll('aside[aria-label="Rental price"]').length`),1);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="older-price"],[data-message-id="fake-renter-price"] ${card}')`),false);
        assert.match(await client.evaluate(`document.querySelector('${card}').innerText`),/£100\.00 → £125\.00.*£25\.00/s);
        assert.equal(await client.evaluate(`window.__actions.filter(call=>call.ref==='rentalPricePayments.accept').length`),0);
        await client.evaluate(`document.querySelector('${button}').click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('${card}')?.textContent.includes('team is checking your payment')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('${card}').innerText`),/team is checking your payment/i);
        assert.equal(await client.evaluate(`!!document.querySelector('${button}')`), false, "A pending provider review cannot lead to another payment");
        assert.deepEqual(await client.evaluate(`window.__actions.filter(call=>call.ref==='rentalPricePayments.accept').map(call=>call.args)`),[{token:'synthetic-renter',id:'price-one',expectedNewTotal:125,expectedDelta:25}]);
      }
      console.log('PASS the full renter chat has one native card per current price proposal and explicitly submits the displayed amount.');return;
    }
    if (process.env.DBC_REFUND_REVIEW_RETRY_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=refund`});
        const opener='[data-testid="gaffer-renter-action-open"]';
        const submit='[data-testid="send-renter-rental-request"]';
        const reason='[aria-label="Refund review reason"]';
        const text="Please review the rental charge on this booking.";
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${opener}')`);i++)await wait(30);
        await client.evaluate(`document.querySelector('${opener}').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${reason}')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('${submit}').disabled`),true);
        await client.evaluate(`(()=>{const input=document.querySelector('${reason}');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(text)});input.dispatchEvent(new Event('input',{bubbles:true}));${width===320 ? "window.__holdRentalRequest=true;const original=window.setTimeout;window.setTimeout=(fn,ms,...args)=>original(fn,ms===45000?100:ms,...args);" : "window.__fixtureLoseRefundReceipt=true;"}})()`);
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0);
        await client.evaluate(`document.querySelector('${submit}').focus();document.querySelector('${submit}').click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('${submit}')?.textContent==='Retry same request'`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').innerText`),/Original refund review request.*Please review the rental charge.*Any refund is confirmed separately/s);
        assert.equal(await client.evaluate(`!!document.querySelector('${reason}')`),false);
        if (width === 320) {
          await client.evaluate(`window.__holdRentalRequest=false;window.__releaseRentalRequest()`);
          for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-request-result"]')`);i++)await wait(30);
          assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-request-result"]')?.innerText`),/Refund review request sent.*approval does not send money/i);
          assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),1,"A late receipt confirms the existing request without retrying its write");
          assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),"renter-request-result");
          continue;
        }
        await client.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]').hidden`);i++)await wait(30);
        await client.evaluate(`document.querySelector('${opener}').focus();document.querySelector('${opener}').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!document.querySelector('[data-testid="renter-request-overlay"]').hidden&&document.querySelector('${submit}')?.textContent==='Retry same request'`);i++)await wait(30);
        await client.evaluate(`window.__fixtureLoseRefundReceipt=false;document.querySelector('${submit}').focus();document.querySelector('${submit}').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-request-result"]')`);i++)await wait(30);
        const calls=await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').map(call=>call.args)`);
        assert.equal(calls.length,2);
        assert.deepEqual(calls[0],calls[1]);
        assert.equal(calls[0].kind,'refund');
        assert.equal(calls[0].bookingId,'booking-camera');
        assert.equal(calls[0].detail,text);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-request-result"]')?.innerText`),/Refund review request sent.*approval does not send money/i);
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.getAttribute('data-testid')==='renter-request-result'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'renter-request-result');
        assert.equal(await client.evaluate(`window.__actions.filter(call=>/payment|stripe|checkout|refund|charge/i.test(call.ref)).length`),0);
      }
      console.log('PASS refund review retry preserves the exact owned request and requires a separate refund at 320px and 1280px.');return;
    }
    if (process.env.DBC_DELIVERY_REQUEST_RECOVERY_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=delivery&delivery-suggestion=one_way`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`);i++)await wait(30);
        const submit='[data-testid="send-renter-rental-request"]';
        await client.evaluate(`(()=>{
          document.querySelector('[data-testid="gaffer-renter-action-open"]').click();
        })()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('input[value="one_way"]:checked')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('input[value="one_way"]:checked')`),true,'The renter’s one-way choice is prefilled');
        assert.equal(await client.evaluate(`window.__mutations.filter(entry=>entry.ref==='rentalRequests.submit').length`),0,'Opening the delivery form never sends a request');
        await client.evaluate(`(()=>{
          const set=(selector,proto,value)=>{const input=document.querySelector(selector);Object.getOwnPropertyDescriptor(proto,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));};
          set('[data-testid="renter-delivery-address"]',HTMLTextAreaElement.prototype,'Studio 2, 1 Film Street, London SW1A 1AA');
          set('[data-testid="renter-delivery-postcode"]',HTMLInputElement.prototype,'SW1A 1AA');
          document.querySelector('input[value="round_trip"]').click();
          window.__fixtureLoseDeliveryReceipt=true;
        })()`);
        await client.evaluate(`document.querySelector(${JSON.stringify(submit)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector(${JSON.stringify(submit)})?.textContent==='Retry same request'`);i++)await wait(30);
        const summary=await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').innerText`);
        assert.match(summary,/Delivery and collection/i,'Original request names the exact delivery option before retry');
        assert.match(summary,/Studio 2, 1 Film Street, London SW1A 1AA/);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-delivery-address"]')`),false);
        await client.evaluate(`window.__fixtureLoseDeliveryReceipt=false;document.querySelector(${JSON.stringify(submit)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-request-result"]')`);i++)await wait(30);
        const attempts=await client.evaluate(`window.__mutations.filter(entry=>entry.ref==='rentalRequests.submit').map(entry=>entry.args)`);
        assert.equal(attempts.length,2);
        assert.equal(attempts[0].deliveryLegs,"round_trip","The renter can change the proposed option before sending");
        assert.deepEqual(attempts[0],attempts[1],'Retry keeps the original delivery choice, address and request key');
        assert.equal(await client.evaluate(`window.__actions.filter(call=>/payment|stripe|checkout|refund|charge/i.test(call.ref)).length`),0);
      }
      console.log('PASS renter delivery request exact-retry summary and idempotent retry at 320px and 1280px.');return;
    }
    if (process.env.DBC_CANCEL_REQUEST_RECOVERY_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=cancel&cancellation-version=2026-11-v34&cancellation-kind=full_refund`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`);i++)await wait(50);
        await client.evaluate(`document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-cancellation-summary"] input[type="radio"]')`);i++)await wait(50);
        const cancellationLayout = await client.evaluate(`(() => {
          const note = document.querySelector('[data-testid="renter-cancellation-next-step"]');
          const reason = document.querySelector('[aria-label="Cancellation request details"]');
          note.scrollIntoView({block:'center',behavior:'instant'});
          const dialog = note.closest('[role="dialog"]').getBoundingClientRect();
          const noteBounds = note.getBoundingClientRect();
          return { copy: note.innerText, expanded: !note.closest('details'), font: parseFloat(getComputedStyle(reason).fontSize),
            fits: noteBounds.left >= dialog.left && noteBounds.right <= dialog.right };
        })()`);
        assert.deepEqual(cancellationLayout,{copy:'Your booking stays unchanged until the team processes the cancellation.',expanded:true,font:16,fits:true});
        fs.writeFileSync(`/tmp/dbc-cancellation-next-step-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`window.__liveCancellationKind='store_credit';document.dispatchEvent(new Event('visibilitychange'))`);
        for(let i=0;i<100&&!await client.evaluate(`document.body?.innerText.includes('Your cancellation options changed')`);i++)await wait(50);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-summary"] [aria-current="step"]')?.innerText`),/100% account credit only/);
        assert.equal(await client.evaluate(`window.__mutations.filter(entry=>entry.ref==='rentalRequests.submit').length`),0);
        await client.evaluate(`window.__liveCancellationKind='full_refund';document.dispatchEvent(new Event('visibilitychange'))`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-cancellation-summary"] input[type="radio"]')`);i++)await wait(50);
        await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="renter-rental-tools"] form');form.querySelector('input[type="radio"]').click();const input=form.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Please cancel this booking.');input.dispatchEvent(new Event('input',{bubbles:true}));window.__failCancel=true;})()`);
        await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').requestSubmit()`);
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="alert"]')?.textContent.includes('options changed')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] input[type="radio"]:checked')`),null);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] textarea').value`),'Please cancel this booking.');
        await client.evaluate(`window.__failCancel=false;window.__holdRentalRequest=true;window.cancelTimer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>window.cancelTimer(fn,ms===45000?100:ms,...args);document.querySelector('[data-testid="renter-rental-tools"] input[type="radio"]').click()`);
        await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').requestSubmit()`);await wait(190);
        const first=await client.evaluate(`window.__mutations.find(entry=>entry.ref==='rentalRequests.submit')?.args`);
        assert.equal(first?.cancellationChoice,'refund');
        assert.equal(first?.displayedCancellationKind,'full_refund');
        const recovery=await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="renter-rental-tools"] form');return {button:form.querySelector('button:not([type="button"])')?.textContent,locked:!form.querySelector('textarea')||form.querySelector('textarea').matches(':disabled')}})()`);
        assert.deepEqual(recovery,{button:'Retry same cancellation request',locked:true},'A lost cancellation response offers an exact retry rather than an editable new request');
        await client.evaluate(`window.setTimeout=window.cancelTimer;window.__holdRentalRequest=false;window.__releaseRentalRequest()`);
        await wait(60);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form')?.innerText`),/Retry same cancellation request/,'A late cancellation receipt cannot replace explicit recovery');
        await client.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);await wait(80);
        await client.evaluate(`window.__liveCancellationKind='store_credit';window.__loseCancellationResponse=false;document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);await wait(100);
        const original=await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').innerText`);
        assert.match(original,/original request.*refund to the original payment method, with any used account credit restored/is,'Recovery keeps the original refund choice and explains mixed credit and card payments');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form a')?.getAttribute('href')`),'/legal/cancellation?version=2026-11-v34','Retry retains a link to the original cancellation terms');
        await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').requestSubmit()`);await wait(100);
        const attempts=await client.evaluate(`window.__mutations.filter(entry=>entry.ref==='rentalRequests.submit').map(entry=>entry.args)`);
        assert.deepEqual(attempts,[first,first],'Retry sends only the same booking, original cancellation choice and idempotency key');
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/team approval.*unchanged/i);
        assert.equal(await client.evaluate(`window.__actions.filter(call=>/payment|stripe|refund|cancel/i.test(call.ref)).length`),0,'Cancellation request and retry do not charge, refund or cancel directly');
      }
      console.log('PASS cancellation request exact retry at 320px and 1280px.');return;
    }
    if (process.env.DBC_RENTER_CHAT_LIVE_BOOKING_ONLY === '1') {
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=verification&stale-chat-booking-row=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-verification-action"]')`);i++)await wait(50);
        const live=await client.evaluate(`({gaffer:document.querySelector('[data-testid="gaffer-verification-action"]')?.innerText,handover:!!document.querySelector('[data-testid="renter-handover-details"]')})`);
        assert.match(live.gaffer,/verification window closed/i,'A newly closed verification uses the selected booking result even while the directory keeps its earlier projection');
        assert.equal(live.handover,false,'An outdated directory row cannot keep exposing previous handover details');
        const verificationLayout=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-verification-action"]'),message=card.closest('[data-message-id]'),copy=message.querySelector('.management-conversation-message-copy'),rect=card.getBoundingClientRect();return{actionFits:[...card.querySelectorAll('button,a')].every(action=>{const box=action.getBoundingClientRect();return box.left>=rect.left&&box.right<=rect.right&&box.height>=44}),copyIsTransparent:getComputedStyle(copy).backgroundColor==='rgba(0, 0, 0, 0)',answerInsideCard:card.textContent.includes('Please don’t send ID documents in chat.'),statusLinks:card.querySelectorAll('a[href^="/account/verification/"]').length,timestamps:message.querySelectorAll('time').length}})()`);
        assert.deepEqual(verificationLayout,{actionFits:true,copyIsTransparent:true,answerInsideCard:true,statusLinks:1,timestamps:1},`Verification is one frosted surface with the original reply and usable actions at ${width}px`);
        await client.evaluate(`document.querySelector('[data-testid="gaffer-verification-action"]').scrollIntoView({block:'center',behavior:'instant'})`);
        await wait(100);
        fs.writeFileSync(`/tmp/dbc-gaffer-verification-action-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));

        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=verification&stale-chat-booking-row=1&access-revoked=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.body && (document.body.innerText.includes('This rental conversation isn’t available')||!!document.querySelector('[data-conversation-scope]'))`);i++)await wait(50);
        const denied=await client.evaluate(`({copy:document.body.innerText,conversation:!!document.querySelector('[data-conversation-scope]')})`);
        assert.match(denied.copy,/this rental conversation isn’t available/i);
        assert.equal(denied.conversation,false,'A denied booking read closes the conversation even before the directory refreshes');
      }
      console.log('PASS renter chat follows the selected booking’s live status at 320px and 1280px.');return;
    }
    if (process.env.DBC_LATE_ACCEPT_EXPIRY_ONLY === '1') {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
      await client.cmd('Network.enable');
      await client.cmd('Network.setBlockedURLs',{urls:['https://checkout.stripe.com/*']});
      const requestedStripe=[];
      client.on(event=>{if(event.method==='Network.requestWillBeSent'&&event.params.request.url.startsWith('https://checkout.stripe.com/'))requestedStripe.push(event.params.request.url)});
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
      const lateAccept = 'document.querySelector(\'[data-message-id="late-offer-audit"] [data-testid="late-extension-accept"]\')';
      for(let i=0;i<100&&!await client.evaluate(`!!${lateAccept}`);i++)await wait(30);
      await client.evaluate(`(() => {
        const schedule=window.setTimeout.bind(window);
        window.setTimeout=(run,delay,...args)=>schedule(run,delay===45000?150:delay,...args);
        window.__holdLate=true;
        ${lateAccept}.click();
      })()`);
      await wait(240);
      assert.equal(await client.evaluate(`${lateAccept}?.disabled`),false,'A valid offer is actionable again after its stalled payment acknowledgement');
      assert.equal(await client.evaluate(`${lateAccept}?.innerText`),'Retry the same offer');
      assert.match(await client.evaluate(`document.querySelector('[data-message-id="late-offer-audit"] [role=alert]')?.innerText`),/couldn't confirm whether the offer was accepted or a payment link was created/i);
      assert.equal(await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="late-offer-audit"]');const button=[...card.querySelectorAll('button')].find(item=>item.textContent==='Message the team');button?.click();return document.activeElement?.getAttribute('aria-label')})()`),'Message','An uncertain payment response offers direct help in this conversation');
      await client.evaluate(`window.__finishLate({url:'https://checkout.stripe.com/c/pay/cs_test_late_ack_fixture'});window.__holdLate=false`);
      await wait(100);
      assert.deepEqual(requestedStripe,[],'An acknowledgement returned after timeout cannot navigate even while the offer is open');
      await client.evaluate(`${lateAccept}.click()`);
      await wait(100);
      const retryCalls = await client.evaluate(`window.__actions.filter(call=>call.ref==='rentalExtensionPayments.acceptLateAndPay').map(call=>call.args)`);
      assert.equal(retryCalls.length,2);
      assert.deepEqual(retryCalls[1],retryCalls[0],'Retry uses the exact quoted fingerprint and request');
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
      for(let i=0;i<100&&!await client.evaluate(`!!${lateAccept}`);i++)await wait(30);
      await client.evaluate(`window.__holdLate=true;${lateAccept}.click()`);
      for(let i=0;i<80&&!await client.evaluate(`typeof window.__finishLate==='function'`);i++)await wait(30);
      await client.evaluate(`window.__finishLate({paymentReviewRequired:true})`);
      for(let i=0;i<80&&await client.evaluate(`!!${lateAccept}`);i++)await wait(30);
      const review = '[data-message-id="late-offer-audit"] [data-testid="late-extension-offer"]';
      assert.match(await client.evaluate(`document.querySelector('${review}').innerText`),/checking your extension payment.*original return time still applies/i);
      assert.equal(await client.evaluate(`!!${lateAccept}`),false);
      await client.evaluate(`[...document.querySelectorAll('${review} button')].find(button=>button.textContent==='Message the team').click()`);
      assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message');
      assert.deepEqual(requestedStripe,[]);
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&late-expiring=1`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-accept"]')`);i++)await wait(30);
      await client.evaluate(`window.__holdLate=true;const button=document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-accept"]');button.click();button.click()`);
      assert.equal(await client.evaluate(`window.__actions.filter(call=>call.ref==='rentalExtensionPayments.acceptLateAndPay').length`),1,'A repeated immediate click submits one acceptance');
      for(let i=0;i<120&&!await client.evaluate(`document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-status"]')?.textContent.includes('expired')`);i++)await wait(30);
      assert.match(await client.evaluate(`document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-status"]').textContent`),/expired/i,'The offer closes while acceptance is still pending');
      const expiredCard='[data-message-id="late-offer-audit"] [data-testid="late-extension-offer"]';
      assert.doesNotMatch(await client.evaluate(`document.querySelector(${JSON.stringify(expiredCard)}).innerText`),/£|Proposed return/i,'An expired offer no longer displays actionable quote details');
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(expiredCard)}).querySelector('button')?.textContent`),'Message the team');
      assert.equal(await client.evaluate(`(()=>{document.querySelector(${JSON.stringify(expiredCard)}).querySelector('button').click();return document.activeElement?.tagName})()`),'TEXTAREA');
      await client.evaluate(`window.__finishLate({url:'https://checkout.stripe.com/c/pay/cs_test_expired_fixture'})`);await wait(150);
      assert.deepEqual(requestedStripe,[],'A late checkout URL after the quoted deadline cannot navigate the renter away from this chat');
      assert.equal(await client.evaluate(`location.hostname`),'127.0.0.1');
      for (const [width, mode, label] of [[320,'late-expired=1','expired'],[1440,'extension-status=missing','Status unavailable']]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&${mode}`});
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector(${JSON.stringify(expiredCard)})?.innerText.includes(${JSON.stringify(label)})`);i++)await wait(30);
        const closed=await client.evaluate(`(()=>{const card=document.querySelector(${JSON.stringify(expiredCard)});card.scrollIntoView({block:'center',behavior:'instant'});return {text:card.innerText,width:document.documentElement.scrollWidth,buttons:[...card.querySelectorAll('button,a')].map(button=>button.textContent)}})()`);
        assert(closed.text.includes(label)&&closed.width<=width);
        assert.doesNotMatch(closed.text,/£|Proposed return/i);
        assert.deepEqual(closed.buttons,['Message the team']);
        const clip=await client.evaluate(`(()=>{const card=document.querySelector(${JSON.stringify(expiredCard)});card.closest('[data-message-id]').scrollIntoView({block:'center',behavior:'instant'});const r=card.getBoundingClientRect();return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1}})()`);
        fs.writeFileSync(`/tmp/dbc-chat-late-recovery-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',clip})).data,'base64'));
      }
      console.log('PASS expired late-offer acceptance stays inside the renter chat.');return;
    }
    if(process.env.DBC_GAFFER_ACTION_READ_RETRY_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=items&action-read-failure=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-items-action"],[data-testid="chat-load-error"]')`);i++)await wait(30);
        const initial=await client.evaluate(`({copy:document.querySelector('[data-testid="gaffer-items-action"]')?.textContent??'',retry:document.querySelector('[data-testid="renter-action-retry-status"]')?.textContent?.trim()??null,composer:!!document.querySelector('[aria-label="Message"]'),action:!!document.querySelector('[data-testid="gaffer-items-open"]')})`);
        assert.match(initial.copy,/Couldn’t check this request/);
        assert.equal(initial.retry,'Retry request check');assert.equal(initial.composer,true);assert.equal(initial.action,false);
        await client.evaluate(`document.querySelector('[data-testid="renter-action-retry-status"]').click()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-items-open"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="gaffer-items-open"]')`),true,'The card becomes actionable only after a successful eligibility check');
        assert.equal(await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalRequests.submit')`),false);
      }
      console.log('PASS renter request reads recover without closing chat.');return;
    }
    if(process.env.DBC_GAFFER_ACTION_RECOVERY_ONLY==='1'){
      for(const width of [320,1440]) for(const query of ['renter-action=items&kit-change-closed=1','renter-action=delivery&rental-locked=1']){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${query}`});
        const selector=query.includes('items')?'[data-testid="gaffer-items-action"]':'[data-testid="owner-renter-action"]';
        for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(50);
        const state=await client.evaluate(`(() => {
          const card=document.querySelector(${JSON.stringify(selector)}), action=card?.querySelector('button');
          return {copy:card?.innerText,action:action?.textContent.trim(),height:action?.getBoundingClientRect().height,
            right:card?.getBoundingClientRect().right, width:card?.getBoundingClientRect().width, dedicated:card?.closest('.management-conversation-message-copy')?.style.borderWidth==='0px',
            wide:card?.closest('[data-message-id]')?.dataset.wideMessageCard, composer:document.querySelector('textarea[aria-label="Message"]')?.value};
        })()`);
        assert.match(state.copy,/request is currently unavailable/i);
        assert.equal(state.action,'Message the team','An unavailable historical request has a recovery action instead of opening a disabled form');
        assert(state.height>=44&&state.right<=width);
        assert(state.wide==='true'&&state.dedicated&&state.width>=(width===320?210:500),`The native request card is not boxed inside a message bubble at ${width}px: ${JSON.stringify(state)}`);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).closest('[data-message-id]').innerText.includes(${JSON.stringify(query.includes('items')?'Yes. I can check stock':'You can request a delivery quote')})`),true,'The card preserves the text that accompanied the request');
        await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).querySelector('button').click()`);
        assert.equal(await client.evaluate("document.activeElement?.getAttribute('aria-label')"),'Message');
        assert.equal(await client.evaluate("window.__renterRequestOpen"),null,'Support does not open the unavailable request');
        assert.equal(await client.evaluate("window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length"),0,'Recovering an unavailable chat action does not submit a request');
        if(query.includes('items')){
          await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',behavior:'instant'})`);
          fs.writeFileSync(`/tmp/dbc-gaffer-closed-request-recovery-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
      }
      console.log('PASS unavailable Gaffer and team chat actions recover in place on mobile and desktop.');return;
    }
    if(process.env.DBC_LINKED_LATE_EXTENSION_ONLY==='1'){
      for(const width of [320,390,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:width>=1280?1200:900,deviceScaleFactor:1,mobile:width<600});
        const base=`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&link-audit=1&only-late=1`;
        await client.cmd('Page.navigate',{url:`${base}&lateExtensionMessage=late-offer-audit#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.dataset.testid==='late-extension-offer'&&!!document.querySelector('[data-testid="late-extension-accept"]')`);i++)await wait(45);
        assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),'late-extension-offer');
        assert.match(await client.evaluate(`document.activeElement?.innerText??''`),/Late charge & extension[\s\S]*Overdue rental time[\s\S]*£15\.00[\s\S]*Additional extension[\s\S]*£12\.00[\s\S]*£27\.00/);
        assert.deepEqual(await client.evaluate(`window.__actions.filter(call=>/extension/i.test(call.ref))`),[]);
        const quoteLayout=await client.evaluate(`(() => {
          const card=document.activeElement,header=card.querySelector('header'),iris=header.querySelector('[data-testid="chat-aperture-orbit"]'),heading=header.querySelector('h4'),photo=card.querySelector('img');
          const amount=card.querySelector('[class*="_total"]'),accept=card.querySelector('[data-testid="late-extension-accept"]');
          const photoBounds=photo.getBoundingClientRect(),totalBounds=amount.getBoundingClientRect(),buttonBounds=accept.getBoundingClientRect();
          return {markAbove:iris.getBoundingClientRect().bottom<=heading.getBoundingClientRect().top,centered:getComputedStyle(heading).textAlign==='center',
            photo:photoBounds.width,actualPhoto:photo.getAttribute('src')===${JSON.stringify(camera)},contain:getComputedStyle(photo).objectFit==='contain',
            actionBelow:buttonBounds.top>totalBounds.bottom,fullWidth:Math.abs(buttonBounds.width-totalBounds.width)<1,buttonHeight:buttonBounds.height,
            fits:card.scrollWidth<=card.clientWidth+1&&card.getBoundingClientRect().right<=innerWidth};
        })()`);
        assert(quoteLayout.markAbove&&quoteLayout.centered&&quoteLayout.actualPhoto&&quoteLayout.contain&&quoteLayout.photo>=74&&quoteLayout.actionBelow&&quoteLayout.fullWidth&&quoteLayout.buttonHeight>=44&&quoteLayout.fits,`Late offer fits its reference composition at ${width}px: ${JSON.stringify(quoteLayout)}`);
        await client.evaluate(`document.activeElement?.scrollIntoView({block:'center',behavior:'instant'})`);
        await wait(150);
        fs.writeFileSync(`/tmp/dbc-chat-late-current-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const reachable=await client.evaluate(`(() => {
          const button=document.querySelector('[data-testid="late-extension-accept"]');
          button.scrollIntoView({block:'center',behavior:'instant'});
          const bounds=button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2));
        })()`);
        assert(reachable,`Scrolling reaches the late-payment action without composer overlap at ${width}px`);
        for (const [mode, expected] of [['late-expired=1','expired'],['late-status=applied','confirmed']]){
          await client.cmd('Page.navigate',{url:`${base}&lateExtensionMessage=late-offer-audit&${mode}#chat`});
          for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.dataset.testid==='late-extension-offer'&&document.activeElement.innerText.includes('${expected}')`);i++)await wait(45);
          assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),'late-extension-offer');
          assert.equal(await client.evaluate(`!!document.activeElement?.querySelector('[data-testid="late-extension-accept"],[data-testid="late-extension-payment-link"]')`),false);
        }
        await client.cmd('Page.navigate',{url:`${base}&lateExtensionMessage=extension-payment-link-audit#chat`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="linked-late-extension-status"]')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="linked-late-extension-status"]')?.innerText??''`),/late extension offer.*fresh check/i);
      }
      console.log('PASS late extension exact-message focus, itemized amounts, expired/confirmed protections and unavailable recovery.');return;
    }
    if(process.env.DBC_LINKED_EXTENSION_PAYMENT_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        const base=`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&link-audit=1&extension-mixed=1`;
        for(const target of ['extension-payment-link-audit','extension-payment-older-audit']){
          await client.cmd('Page.navigate',{url:`${base}&extensionPaymentMessage=${target}#chat`});
          for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.dataset.messageId==='extension-payment-link-audit'`);i++)await wait(45);
          assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'extension-payment-chat-card');
          const approved=await client.evaluate(`(()=>{const card=document.activeElement;return {text:card.innerText,hrefs:[...card.querySelectorAll('a')].map(link=>link.href)}})()`);
          assert.match(approved.text,/Team approved your extension[\s\S]*Payment needed/);
          assert(approved.hrefs.some(href=>href.includes('cs_test_extension'))&&approved.hrefs.every(href=>!href.includes('cs_test_stale')));
          assert.deepEqual(await client.evaluate(`window.__mutations.filter(call=>/extension/i.test(call.ref))`),[]);
        }
        await client.cmd('Page.navigate',{url:`${base}&extensionPaymentMessage=extension-payment-link-audit&extension-expiring=1#chat`});
        const paymentCard = '[data-message-id="extension-payment-link-audit"] [data-testid="extension-payment-chat-card"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(paymentCard)})?.querySelector('[data-testid="extension-payment-chat-link"]')`);i++)await wait(30);
        assert(await client.evaluate(`!!document.querySelector(${JSON.stringify(paymentCard)})?.querySelector('[data-testid="extension-payment-chat-link"]')`),'The renter initially has a current payment link');
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement === document.querySelector(${JSON.stringify(paymentCard)})`);i++)await wait(15);
        assert(await client.evaluate(`document.activeElement === document.querySelector(${JSON.stringify(paymentCard)})`),'The deep link focuses the payment card before keyboard navigation');
        const focusedControl = await client.evaluate(`(() => {
          const card = document.querySelector(${JSON.stringify(paymentCard)});
          if (${width === 320}) {
            card.querySelector('[data-testid="extension-payment-chat-link"]').focus();
          } else {
            card.querySelector('[data-testid="extension-payment-chat-link"]').focus();
            const composer = [...document.querySelectorAll('textarea')].find(input => input.getClientRects().length);
            composer.focus();
            window.__extensionFocusTarget = composer;
          }
          return document.activeElement?.tagName;
        })()`);
        assert.equal(focusedControl, width === 320 ? 'A' : 'TEXTAREA');
        for(let i=0;i<160&&!await client.evaluate(`document.querySelector(${JSON.stringify(paymentCard)})?.innerText.includes('Payment link expired')`);i++)await wait(30);
        const expired=await client.evaluate(`(() => {
          const card = document.querySelector(${JSON.stringify(paymentCard)});
          return {status:card?.querySelector('[role="status"]')?.textContent,
            text:card?.innerText, hasLink:!!card?.querySelector('a[href*="checkout.stripe"]')};
        })()`);
        assert.match(expired.status,/original return time still applies.*new extension quote/i);
        assert.doesNotMatch(expired.text,/£|Proposed return|Pay extension securely/);
        assert.equal(expired.hasLink,false);
        await client.evaluate('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))');
        const focusAfterExpiry = await client.evaluate(`(() => {
          const active = document.activeElement;
          return {expected:active === (${width === 320} ? document.querySelector(${JSON.stringify(paymentCard)}) : window.__extensionFocusTarget), current:active?.tagName};
        })()`);
        assert(focusAfterExpiry.expected,`Expiration preserves a keyboard user’s place at ${width}px, received ${JSON.stringify(focusAfterExpiry)}`);
        const clip = await client.evaluate(`(() => {
          const card = document.querySelector(${JSON.stringify(paymentCard)});
          card.scrollIntoView({block:'center',behavior:'instant'});
          const rect = card.getBoundingClientRect();
          return {x:rect.left+scrollX,y:rect.top+scrollY,width:rect.width,height:rect.height,scale:1};
        })()`);
        assert(clip.x >= 0 && clip.x + clip.width <= width,'The expired quote fits inside the conversation');
        fs.writeFileSync(`/tmp/dbc-chat-extension-payment-expired-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png',clip})).data,'base64'));
        assert.equal(await client.evaluate(`(() => {
          document.querySelector(${JSON.stringify(paymentCard)}).querySelector('button').click();
          return document.activeElement?.tagName;
        })()`),'TEXTAREA');
        assert.deepEqual(await client.evaluate(`window.__mutations.filter(call=>/extension/i.test(call.ref))`),[]);
        await client.cmd('Page.navigate',{url:`${base}&extensionPaymentMessage=extension-payment-link-audit&extension-status=expired#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector(${JSON.stringify(paymentCard)})?.querySelector('[role="status"]')?.textContent.includes('original return time')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(paymentCard)})?.querySelector('[role="status"]')?.textContent??''`),/original return time still applies/i);
        await client.cmd('Page.navigate',{url:`${base}&extensionPaymentMessage=extension-payment-older-audit&extension-status=applied#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.dataset.messageId==='extension-payment-link-audit'`);i++)await wait(45);
        assert.match(await client.evaluate(`document.activeElement?.innerText??''`),/Extension confirmed/);
        assert.equal(await client.evaluate(`!!document.activeElement?.querySelector('a[href*="checkout.stripe"]')`),false);
        await client.cmd('Page.navigate',{url:`${base}&extensionPaymentMessage=malformed-late-payment-audit#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.getAttribute('data-testid')==='extension-payment-unavailable'`);i++)await wait(30);
        assert.match(await client.evaluate(`document.activeElement?.innerText??''`),/payment details are unavailable/i);
        assert.equal(await client.evaluate(`!!document.activeElement?.querySelector('a[href*="checkout.stripe"]')`),false);
      }
      console.log('PASS extension payment links focus current or superseding card, never revive old payment URLs, and recover unavailable messages.');return;
    }
    if(process.env.DBC_LINKED_DELIVERY_QUOTE_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        const base=`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&delivery-recovery=review`;
        await client.cmd('Page.navigate',{url:`${base}&deliveryMessage=delivery-recovery-row#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.dataset.messageId==='delivery-recovery-row'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'linked-delivery-quote');
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="delivery-recovery-row"]').innerText`),/payment needs checking/i);
        assert.deepEqual(await client.evaluate(`window.__actions.filter(call=>call.ref.startsWith('rentalDelivery.'))`),[]);
        for (const [parameters, status] of [['deliveryMessage=missing-delivery-quote',true],['deliveryMessage=delivery-recovery-row&extensionMessage=wrong',false]]) {
          await client.cmd('Page.navigate',{url:`${base}&${parameters}#chat`});
          for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="linked-delivery-quote"]')`);i++)await wait(30);
          assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="linked-delivery-status"]')`),status);
          if(status)assert.match(await client.evaluate(`document.querySelector('[data-testid="linked-delivery-status"]').innerText`),/delivery quote.*fresh check/i);
          assert.notEqual(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'linked-delivery-quote');
          assert.deepEqual(await client.evaluate(`window.__actions.filter(call=>call.ref.startsWith('rentalDelivery.'))`),[]);
        }
        await client.cmd('Page.navigate',{url:`${base}&gaffer-recovered=1&deliveryMessage=delivery-recovery-row#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.dataset.messageId==='gaffer-delivery-recovery'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.dataset.messageId`),'gaffer-delivery-recovery');
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="linked-delivery-quote"]').length`),1);
        assert.match(await client.evaluate(`document.activeElement?.innerText??''`),/payment needs checking/i);
        assert.deepEqual(await client.evaluate(`window.__actions.filter(call=>call.ref.startsWith('rentalDelivery.'))`),[]);
      }
      console.log('PASS exact renter delivery quote link, active focus, safe fallback and no payment or consent writes.');return;
    }
    if(process.env.DBC_LINKED_GEAR_MESSAGE_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        const base=`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&link-audit=1`;
        for(const listing of ['fixture-fx3','fixture-unchecked']){
          await client.cmd('Page.navigate',{url:`${base}&gearMessage=catalogue-link-audit&gearListing=${listing}#chat`});
          for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.dataset.listingId===${JSON.stringify(listing)}`);i++)await wait(30);
          assert.equal(await client.evaluate(`document.activeElement?.dataset.listingId`),listing,'The exact selected listing receives focus');
          assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0,'Opening a selected listing never submits a request');
        }
        for(const params of ['gearMessage=catalogue-link-audit&gearListing=foreign-listing','gearMessage=missing-gear-message&gearListing=fixture-fx3','gearMessage=catalogue-link-audit&gearListing=fixture-fx3&gearListing=fixture-unchecked']){
          await client.cmd('Page.navigate',{url:`${base}&${params}#chat`});
          for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="catalogue-link-audit"]')`);i++)await wait(30);
          assert.notEqual(await client.evaluate(`document.activeElement?.dataset.listingId`),'fixture-fx3','Foreign, missing or ambiguous links do not select a listing');
          assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0);
        }
        for(const [url,listing] of [
          [`${base}&gear-edge-fixtures=1&gearMessage=duplicate-gear-audit&gearListing=duplicate-gear#chat`,'duplicate-gear'],
          [`http://127.0.0.1:${server.address().port}/account?rental=wrong-booking&link-audit=1&gearMessage=catalogue-link-audit&gearListing=fixture-fx3#chat`,'fixture-fx3'],
        ]){
          await client.cmd('Page.navigate',{url});
          for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Rental conversation"]')`);i++)await wait(30);
          await wait(150);
          assert.notEqual(await client.evaluate(`document.activeElement?.dataset.listingId`),listing,'Duplicate cards and links for another rental cannot select a listing');
          assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0);
        }
        await client.cmd('Page.navigate',{url:`${base}&gear-edge-fixtures=1&gearMessage=unavailable-gear-audit&gearListing=unavailable-gear#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.dataset.listingId==='unavailable-gear'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.dataset.listingId`),'unavailable-gear','The saved unavailable card can be reviewed');
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0,'Opening an unavailable suggestion cannot submit a request');
        assert.doesNotMatch(await client.evaluate(`document.activeElement?.innerText??''`),/\bavailable now\b/i);
        await client.cmd('Page.navigate',{url:`${base}&gearMessage=catalogue-link-audit#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.dataset.messageId==='catalogue-link-audit'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'gaffer-catalogue-label','The saved gear suggestion receives keyboard focus');
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0,'Opening the link does not send anything');
        await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-request-change"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-item-change-request"]')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[role="dialog"]')?.innerText??''`),/Sony FX3 camera/,'The exact suggestion opens its existing renter request control');
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0,'Opening the form still does not send anything');
        for(const target of ['link-audit','missing-gear-message']){
          await client.cmd('Page.navigate',{url:`${base}&gearMessage=${target}#chat`});
          for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-testid="linked-gear-status"]')?.innerText.includes('fresh check')`);i++)await wait(30);
          assert.match(await client.evaluate(`document.querySelector('[data-testid="linked-gear-status"]')?.innerText??''`),/gear suggestion.*fresh check/i);
          assert.notEqual(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'gaffer-catalogue-label');
        }
        await client.cmd('Page.navigate',{url:`${base}&linked-gear-history=1&gearMessage=catalogue-link-audit#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.dataset.messageId==='catalogue-link-audit'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'gaffer-catalogue-label','The same private recommendation opens after automatically searching earlier pages');
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="linked-gear-status"]')`),false);
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0);
        await client.cmd('Page.navigate',{url:`${base}&linked-gear-history=1&history-failure=1&gearMessage=catalogue-link-audit#chat`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="chat-history-retry"]')`);i++)await wait(30);
        await client.evaluate(`document.querySelector('[data-testid="chat-history-retry"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.getAttribute('data-testid')==='gaffer-catalogue-label'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'gaffer-catalogue-label','Retry restores focus to the recommendation after a failed history read');
      }
      console.log('PASS exact renter gear message focus, existing request controls and safe fallback.');return;
    }
    if(process.env.DBC_LINKED_RENTER_ACTION_ONLY==='1'){
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&requestMessage=gaffer-reply&renter-action=handover&handover-kind=return#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.hasAttribute('data-renter-action-title')`);i++)await wait(30);
        assert.match(await client.evaluate('document.activeElement?.textContent'),/Change return time/);
        assert.equal(await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.dataset.messageId`),'gaffer-reply');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]')?.hidden`),true);
        await client.evaluate(`document.querySelector('[data-message-id="gaffer-reply"] [data-testid="gaffer-renter-action-open"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-testid="renter-handover-kind"]')?.value==='return'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-handover-kind"]')?.value`),'return');
        assert.equal(await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalRequests.submit')`),false);
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&requestMessage=owner-delivery&renter-action=delivery#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.hasAttribute('data-renter-action-title')`);i++)await wait(30);
        assert.match(await client.evaluate('document.activeElement?.textContent'),/delivery/i);
        assert.equal(await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.dataset.messageId`),'owner-delivery','The widget link focuses the exact staff-sent action');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]')?.hidden`),true);
        await client.evaluate(`document.querySelector('[data-message-id="owner-delivery"] [data-testid="owner-renter-action-open"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!document.querySelector('[data-testid="renter-request-overlay"]')?.hidden`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('#renter-request-dialog-title')?.textContent`),/delivery/i);
        assert.equal(await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalRequests.submit')`),false);
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&requestMessage=renter-message&renter-action=delivery#chat`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="linked-request-status"]')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="linked-request-status"]')?.textContent`),/request isn’t/);
        assert.equal(await client.evaluate(`document.activeElement?.hasAttribute('data-renter-action-title')`),false,'A renter-authored message cannot become a request card');
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&requestMessage=gaffer-reply&renter-action=verification&stale-chat-booking-row=1#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.hasAttribute('data-gaffer-verification-title')`);i++)await wait(30);
        assert.match(await client.evaluate('document.activeElement?.textContent'),/Verification window closed/,'The exact verification answer follows the current booking cutoff');
        assert.deepEqual(await client.evaluate(`[...document.querySelectorAll('[data-testid="gaffer-verification-action"] a')].map(link=>link.getAttribute('href'))`),['/account/verification/booking-camera'],'Only the current local status page is linked');
        assert.equal(await client.evaluate(`window.__actions.some(call=>String(call.ref).startsWith('didit.'))`),false,'Opening the chat shortcut does not create a verification session');
      }
      console.log('PASS storefront booking request links focus the exact authorized Gaffer or staff card.');return;
    }
    if(process.env.DBC_RENTER_VERIFICATION_LINK_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=verification&gaffer-link-only=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-verification-action"] a')`);i++)await wait(50);
        const shortcut=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-verification-action"]');return {text:card?.innerText,hrefs:[...card?.querySelectorAll('a')??[]].map(link=>link.getAttribute('href'))}})()`);
        assert.match(shortcut.text,/Check the latest status and available next steps/);
        assert.deepEqual(shortcut.hrefs,['/account/verification/booking-camera']);
        assert.doesNotMatch(shortcut.text,/old-only|Continue verification/);
      }
      console.log('PASS provider-link-only renter messages show only the durable verification action.');return;
    }
    if(process.env.DBC_RENTER_ACTION_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=ordinary`});
        for(let i=0;i<100&&!await client.evaluate(`Boolean(document.querySelector('[data-conversation-scope="rental:booking-camera"] [data-message-id="gaffer-reply"]'))`);i++)await wait(50);
        const noIntent=await client.evaluate(`(()=>{window.scrollTo(0,0);const form=document.querySelector('[data-testid="renter-request-overlay"]');return{scrollY:window.scrollY,rental:!!document.querySelector('[data-conversation-scope="rental:booking-camera"] [data-message-id="gaffer-reply"]'),card:!!document.querySelector('[data-testid="gaffer-renter-action"],[data-testid="owner-renter-action"],[data-testid="gaffer-items-action"]'),generic:document.body.innerText.includes('Change dates or kit · delivery, refunds & cancellation'),formClosed:!!form&&form.hidden}})()`);
        assert.deepEqual(noIntent,{scrollY:0,rental:true,card:false,generic:false,formClosed:true},`No generic action card or request form is visible in an open rental without action intent at ${width}px`);
        fs.writeFileSync(`/tmp/dbc-gaffer-action-no-intent-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));

        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=dates`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`);i++)await wait(50);
        const closedCard=await client.evaluate(`(()=>{window.scrollTo(0,0);return{scrollY:window.scrollY,card:!!document.querySelector('[data-testid="gaffer-renter-action"]'),button:!!document.querySelector('[data-testid="gaffer-renter-action-open"]'),formHidden:document.querySelector('[data-testid="renter-request-overlay"]')?.hidden}})()`);
        assert.deepEqual(closedCard,{scrollY:0,card:true,button:true,formHidden:true},`A matching Gaffer message shows its closed action card at ${width}px`);
        fs.writeFileSync(`/tmp/dbc-gaffer-action-card-closed-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);await wait(150);
        const openCard=await client.evaluate(`(()=>{window.scrollTo(0,0);return{scrollY:window.scrollY,dialogOpen:!document.querySelector('[data-testid="renter-request-overlay"]')?.hidden,title:document.querySelector('#renter-request-dialog-title')?.textContent?.trim()}})()`);
        assert.equal(openCard.scrollY,0);assert.equal(openCard.dialogOpen,true,`The action opens its request form at ${width}px`);assert.equal(openCard.title,'Ask to change rental dates');
        fs.writeFileSync(`/tmp/dbc-gaffer-action-card-open-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      for(const width of [320,1280]) for(const [kind,handoverKind] of [['dates','return'],['handover','return'],['handover','pickup'],['extension','return'],['items','return'],['refund','return'],['delivery','return'],['verification','return']]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=${kind}&handover-kind=${handoverKind}`});
        const selector=kind==='items'?'[data-testid="gaffer-items-open"]':kind==='verification'?'[data-testid="gaffer-verification-open"]':kind==='delivery'?'[data-testid="owner-renter-action-open"]':'[data-testid="gaffer-renter-action-open"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(50);
        assert(await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`),`Actual conversation renders the Gaffer action for ${kind}`);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]')?.hidden`),true,'The renter request form stays closed until its matching chat tile is opened');
        assert.equal(await client.evaluate(`document.body.innerText.includes('Change dates or kit · delivery, refunds & cancellation')`),false,'The old permanently visible all-purpose change field is absent');
        if(kind!=='verification') assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent.replace(/\\s*↗$/, '').trim()`),kind==='handover'?`Choose a ${handoverKind} time`:{dates:'Choose rental dates',extension:'Choose extension dates',items:'Choose items',refund:'Review refund options',delivery:'Request delivery quote'}[kind],'The action describes the form it opens; its decorative arrow is ignored');
        if(kind==='verification'){
          const href=await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).getAttribute('href')`);
          assert.match(href,/^\/account\/verification\/[^/]+$/,'Verification points to this rental’s local status page');
          await client.evaluate(`document.querySelector('[data-testid="gaffer-verification-action"]').scrollIntoView({block:'center',behavior:'instant'})`);
          const shortcut = await client.evaluate(`(() => {
            const card = document.querySelector('[data-testid="gaffer-verification-action"]');
            const action = card.querySelector('footer a');
            const heading = card.querySelector('h4');
            return {duplicates:card.querySelectorAll('a[href^="/account/verification/"]').length, height:action.getBoundingClientRect().height, fits:card.scrollWidth<=card.clientWidth+1, heading:getComputedStyle(heading).textAlign, hasGlyph:!!action.querySelector('svg[aria-hidden="true"]')};
          })()`);
          assert(shortcut.duplicates===1&&shortcut.height>=44&&shortcut.fits&&shortcut.heading==='left'&&shortcut.hasGlyph,`The Gaffer follow-up uses one contained verification action at ${width}px`);
          fs.writeFileSync(`/tmp/dbc-gaffer-verification-shortcut-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          assert.equal(await client.evaluate(`window.__mutations.filter(call=>/didit|verification/i.test(call.ref)).length + window.__actions.filter(call=>/didit|verification/i.test(call.ref)).length`),0,'Showing the verification link creates no provider session');
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=verification&verification-needs-input=1&pending-revision=1&gaffer-stale-upload=1`});
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="verification-input-after-cutoff"]')`);i++)await wait(50);
          const checking=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="verification-input-after-cutoff"]'),gaffer=document.querySelector('[data-testid="gaffer-verification-action"]');return{card:card?.innerText,gaffer:gaffer?.innerText,href:card?.querySelector('a')?.getAttribute('href')}})()`);
          assert.match(checking.card,/checking your latest result/i,'The previously actionable document card changes while Didit reconciles a newer result');
          assert.doesNotMatch(checking.card,/replace proof|step required|update needed/i);
          assert.match(checking.gaffer,/checking the latest result/i);
          assert.doesNotMatch(checking.gaffer,/upload your proof of address now/i,'Current provider checking must replace older upload instructions');
          assert.equal(checking.href,href);
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=verification&verification-window-closed=1&gaffer-stale-upload=1`});
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="verification-window-closed-card"]')`);i++)await wait(50);
          const cutoffAction=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-verification-action"]');return{closed:card?.textContent?.includes('Verification window closed'),button:card?.querySelector('button')?.textContent.trim(),statusLink:card?.querySelector('a')?.getAttribute('href')}})()`);
          assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="gaffer-verification-action"]').innerText`),/upload your proof of address now/i,'A closed window must not tell the renter to upload');
          assert.deepEqual(cutoffAction,{closed:true,button:'Message the team',statusLink:href},`Gaffer’s existing verification card gives a direct recovery action after cutoff at ${width}px`);
          await client.evaluate(`document.querySelector('[data-testid="gaffer-verification-action"] button').click()`);
          assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message','Recovery focuses the composer without leaving this rental');
          assert.equal(await client.evaluate(`window.__mutations.filter(call=>/didit|verification/i.test(call.ref)).length + window.__actions.filter(call=>/didit|verification/i.test(call.ref)).length`),0,'Recovery only focuses the composer and does not start verification');
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=verification&verification-cancelled=1&gaffer-stale-upload=1`});
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="verification-history-card"]')`);i++)await wait(50);
          assert.match(await client.evaluate(`document.querySelector('[data-testid="verification-history-card"]').innerText`),/Past verification update/);
          assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="gaffer-verification-action"]').innerText`),/upload your proof/i);
          assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="verification-resubmit-link"]')`),false);
          continue;
        }
        await client.evaluate(`(()=>{const button=document.querySelector(${JSON.stringify(selector)});button.focus();button.click()})()`);await wait(150);
        if(kind!=='extension'){
          const dialog=await client.evaluate(`(()=>{const root=document.querySelector('[data-testid="renter-request-overlay"]'),dialog=root?.querySelector('[role="dialog"]'),label=document.getElementById('renter-request-dialog-label'),title=document.getElementById('renter-request-dialog-title');return{visible:!!root&&!root.hidden,label:label?.textContent?.trim(),title:title?.textContent?.trim(),namedBy:dialog?.getAttribute('aria-labelledby'),closeControls:dialog?.querySelectorAll('[data-testid="renter-request-close"]').length,duplicateClose:!!dialog&&Array.from(dialog.querySelectorAll('button')).some(button=>button.textContent.trim()==='Close form'),genericHeading:dialog?.textContent.includes('What would you like to change?')}})()`);
          assert(dialog.visible&&dialog.label==='Rental request'&&dialog.title&&dialog.namedBy==='renter-request-dialog-label renter-request-dialog-title'&&dialog.closeControls===1&&!dialog.duplicateClose&&!dialog.genericHeading,`The modal has one close control and names the specific request: ${JSON.stringify(dialog)}`);
          assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'renter-request-close','Opening the request moves keyboard focus to the sole close control');
          const submitsBeforeClose=await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`);
          await client.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);await wait(100);
          assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]').hidden`),true,'Escape closes the request dialog');
          assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),selector.slice(selector.indexOf('"')+1,selector.lastIndexOf('"')),'Closing returns focus to the action that opened the dialog');
          assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),submitsBeforeClose,'Closing the form does not submit or cancel a request');
          await client.evaluate(`(()=>{const button=document.querySelector(${JSON.stringify(selector)});button.focus();button.click()})()`);await wait(100);
          assert.equal(await client.evaluate(`!document.querySelector('[data-testid="renter-request-overlay"]').hidden`),true,'The same typed card can reopen its booking-scoped request form');
        }
        if(kind==='dates'){
          assert(await client.evaluate(`!!document.querySelector('[aria-label="New rental start date"]')&&!!document.querySelector('textarea[placeholder="Why do you need to move the rental?"]')`),'The date action opens the real all-items date-change form');
          assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0,'Opening the date form does not change or submit the rental');
          if(width===320){
            await client.evaluate(`(()=>{const date=document.querySelector('[aria-label="New rental start date"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(date,'2030-01-08');date.dispatchEvent(new Event('input',{bubbles:true}));date.dispatchEvent(new Event('change',{bubbles:true}));const reason=document.querySelector('textarea[placeholder="Why do you need to move the rental?"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot has moved to next week.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);
            for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])')?.disabled===false`);i++)await wait(30);
            const availability=await client.evaluate(`({message:document.querySelector('[data-testid="renter-rental-tools"] form [role="status"]')?.innerText,disabled:document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])')?.disabled,writes:window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length})`);
            assert(availability.message?.includes('Available now, but not reserved')&&!availability.disabled&&availability.writes===0,`The real date preview enables a request without reserving or changing the rental: ${JSON.stringify(availability)}`);

            await client.evaluate(`window.__failReschedule=true;document.querySelector('[data-testid="renter-rental-tools"] form').requestSubmit()`);await wait(150);
            const recovery=await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="renter-rental-tools"] form');return {button:form.querySelector('button:not([type="button"])')?.textContent,locked:form.querySelector('[aria-label="New rental start date"]')?.matches(':disabled')}})()`);
            assert.deepEqual(recovery,{button:'Retry same date request',locked:true},'A lost response offers a protected retry of the original date request');
            await client.evaluate(`window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
            await wait(100);
            await client.evaluate(`window.__datePreviewSnapshot='updated-preview';window.__failReschedule=false;document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);
            await wait(100);
            assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])')?.textContent`),'Retry same date request','Reopening this rental’s date card preserves recovery');
            await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').requestSubmit()`);await wait(150);
            const dateAttempts=await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').map(call=>call.args)`);
            assert.equal(dateAttempts.length,2,'Only the explicit retry issues a second attempt');
            assert.deepEqual(dateAttempts[0],dateAttempts[1],'Retry keeps the original reviewed dates, availability snapshot and request ID');

            const sent=await client.evaluate(`window.__mutations.find(call=>call.ref==='rentalRequests.submit')?.args`);
            assert.equal(sent?.bookingId,'booking-camera','The submitted date request stays bound to the selected rental');
            assert.equal(sent?.kind,'dates');assert.equal(new Date(sent.proposedStart).toISOString().slice(0,10),'2030-01-08','The submitted start date matches the availability preview');
            assert.equal(sent?.detail,'Reschedule all items together to 2030-01-08. Reason: The shoot has moved to next week.','The submitted request preserves the selected all-items date and explanation');
            assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/team approval.*rental.*unchanged/i,'Submitting records only a date request and keeps the rental unchanged pending approval');
          }
        }
        else if(kind==='handover') {
          const request=await client.evaluate(`({formKind:document.querySelector('[data-testid="renter-handover-kind"]')?.value,event:window.__renterRequestOpen})`);
          assert.equal(request.formKind,handoverKind,`Chat button opens the actual ${handoverKind}-time request`);
          assert.deepEqual(request.event,{bookingId:'booking-camera',kind:'handover',handoverKind},'The request stays bound to the authenticated selected rental and requested handover leg');
          assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0,'Choosing a time only opens the review form; it does not change the booking');
          if(width===320&&handoverKind==='return'){
            await client.evaluate(`(()=>{const time=document.querySelector('[data-testid="renter-handover-time"]');time.value='19:00';time.dispatchEvent(new Event('change',{bubbles:true}));const reason=document.querySelector('[data-testid="renter-handover-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The shoot is running late.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);
            for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])')?.disabled===false`);i++)await wait(30);
            assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button:not([type="button"])').disabled`),false,'A valid handover request becomes sendable only after its availability preview resolves');
            assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0,'Selecting items and a time never writes rental changes before the renter submits');
            await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').requestSubmit()`);await wait(150);
            const sent=await client.evaluate(`window.__mutations.find(call=>call.ref==='rentalRequests.submit')?.args`);
            assert.equal(sent?.bookingId,'booking-camera','The submitted request remains bound to the selected rental');
            assert.equal(sent?.kind,'handover');assert.equal(sent?.handoverKind,'return');assert.equal(sent?.handoverTime,'19:00');
            assert.deepEqual(sent?.handoverLineIndexes,[0,1],'The submitted request includes the exact selected rental lines');
            assert.equal(sent?.detail,'The shoot is running late.','The submitted request preserves the renter explanation');
            assert.equal(sent?.expectedItemKeys?.length,2,'The submission carries the current item snapshot for stale-booking protection');
            assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/team approval.*booking stays unchanged/i,'Submitting records only a request and keeps the rental unchanged pending approval');
          }
        }
        else if(kind==='items') assert(await client.evaluate(`!!document.querySelector('[data-testid="renter-item-change-items"]')`),'Chat button opens the actual item selector');
        else if(kind==='refund') {
          assert(await client.evaluate(`!!document.querySelector('[data-testid="renter-request-overlay"] textarea[aria-label="Refund review reason"]')`),'The renter can open the refund-review form from its message');
          if(width===320){
            const form='[data-testid="renter-request-overlay"] [data-testid="renter-rental-tools"] form';
            const submitButton=`${form} button:not([type="button"])`;
            assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(submitButton)}).disabled`),true,'Refund review cannot be submitted without a reason');
            await client.evaluate(`(()=>{const reason=document.querySelector('[data-testid="renter-request-overlay"] textarea[aria-label="Refund review reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'The case arrived with visible damage.');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);
            assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(submitButton)}).disabled`),false,'A clear reason enables a refund-review request');
            await client.evaluate(`document.querySelector(${JSON.stringify(form)}).requestSubmit()`);await wait(150);
            const sent=await client.evaluate(`window.__mutations.find(call=>call.ref==='rentalRequests.submit')?.args`);
            assert.equal(sent?.bookingId,'booking-camera');assert.equal(sent?.kind,'refund');assert.equal(sent?.detail,'The case arrived with visible damage.','The chat sends the renter’s reason with the selected rental');
            assert.deepEqual(await client.evaluate(`window.__actions.filter(call=>/payment|stripe|checkout|refund|credit|charge/i.test(call.ref)).map(call=>call.ref)`),[],'A refund-review request does not call a payment, refund or credit action');
            assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"] [data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/approval does not send money/i,'The request remains a manual review with no direct refund');
          }
        }
        else if(kind==='delivery') {
          assert(await client.evaluate(`!!document.querySelector('[data-testid="renter-request-overlay"] [data-testid="renter-delivery-postcode"]')`),'The team-supplied delivery card opens this rental’s delivery form');
          if(width===320){
            const form='[data-testid="renter-request-overlay"] [data-testid="renter-rental-tools"] form';
            const submitButton=`${form} button:not([type="button"])`;
            await client.evaluate(`(()=>{const set=(selector,prototype,value)=>{const field=document.querySelector(selector);Object.getOwnPropertyDescriptor(prototype,'value').set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));};set('[data-testid="renter-delivery-address"]',HTMLTextAreaElement.prototype,'Studio 2, 1 Film Street, London SW1A 1AA');set('[data-testid="renter-delivery-postcode"]',HTMLInputElement.prototype,'EC1A 1BB');})()`);
            assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(submitButton)}).disabled`),false,'The fields are complete; the address/postcode mismatch must be caught by the delivery guard');
            await client.evaluate(`document.querySelector(${JSON.stringify(form)}).requestSubmit()`);await wait(100);
            assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"] [role="alert"]')?.textContent||''`),/valid UK postcode.*matches the delivery address/i,'A postcode that conflicts with the address is rejected in the actual renter form');
            assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0,'A postcode mismatch cannot create a quote request');
            await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="renter-delivery-postcode"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'SW1A 1AA');field.dispatchEvent(new Event('input',{bubbles:true}));field.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('input[name="renter-delivery-legs-booking-camera"][value="one_way"]').click();})()`);
            assert.equal(await client.evaluate(`document.querySelector('input[name="renter-delivery-legs-booking-camera"][value="one_way"]').checked`),true,'The renter can choose a one-way return-to-Trafalgar-Square quote');
            assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),0,'Address and delivery choice alone do not request, book, or charge');
            await client.evaluate(`document.querySelector(${JSON.stringify(form)}).requestSubmit()`);await wait(150);
            const sent=await client.evaluate(`window.__mutations.find(call=>call.ref==='rentalRequests.submit')?.args`);
            assert.equal(sent?.bookingId,'booking-camera');assert.equal(sent?.kind,'delivery');assert.equal(sent?.deliveryLegs,'one_way');
            assert.equal(sent?.detail,'Delivery address: Studio 2, 1 Film Street, London SW1A 1AA\nPostcode: SW1A 1AA','The exact address is sent only in the selected rental’s private request');
            assert.deepEqual(await client.evaluate(`window.__actions.filter(call=>/payment|stripe|checkout|refund|credit|charge|deliveryQuote.*accept/i.test(call.ref)).map(call=>call.ref)`),[],'Requesting a delivery quote does not create a payment session');
            assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"] [data-testid="renter-rental-tools"] [role="status"]')?.textContent||''`),/team will prepare a quote.*nothing is booked or charged yet/i,'The delivery quote still requires team approval and a later payment step');
          }
        }
        else {
          assert(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`),'Chat button opens the actual extension form');
          assert(await client.evaluate(`document.querySelector('[data-testid="extension-return-time"]').getBoundingClientRect().width >= 120`),'Return-time placeholder has room at narrow widths');
          await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="extension-extra-days"]');select.value='3';select.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('[data-testid="gaffer-renter-action-open"]').click()})()`);await wait(100);
          assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-extra-days"]')?.value`),'3','Reopening the card preserves the extension draft');
          await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="extension-request-form"]'); const time=form.querySelector('[data-testid="extension-return-time"]');time.value='19:00';time.dispatchEvent(new Event('change',{bubbles:true}));form.querySelector('input[type="checkbox"]').click();window.__failExtensionRequest=true;})()`);
          for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]')?.disabled===false`);i++)await wait(30);
          await client.evaluate(`document.querySelector('[data-testid="extension-send-request"]').click()`);
          for(let i=0;i<100&&!await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalExtensions.request')`);i++)await wait(30);
          const recovery=await client.evaluate(`({button:document.querySelector('[data-testid="extension-send-request"]')?.textContent,locked:document.querySelector('[data-testid="extension-extra-days"]')?.matches(':disabled'),calls:window.__mutations.filter(call=>call.ref==='rentalExtensions.request').length})`);
          assert.deepEqual(recovery,{button:'Retry same request',locked:true,calls:1},'An interrupted extension send offers an explicit retry and keeps the original request intact');
          await client.evaluate(`window.__extensionQuotePrice=50;document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);
          await wait(100);
          await client.evaluate(`window.__failExtensionRequest=false;document.querySelector('[data-testid="extension-send-request"]').click()`);
          const attempts=await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalExtensions.request').map(call=>call.args)`);
          assert.equal(attempts.length,2,'Retry submits exactly once when selected');
          assert.deepEqual(attempts[1],attempts[0],'The retry checks the same extension, amount and idempotency key');

        }
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),width===320&&kind==='dates'?2:width===320&&(kind==='handover'&&handoverKind==='return'||kind==='refund'||kind==='delivery')?1:0,'Opening other chat actions never submits; only explicit date, handover, refund-review or delivery submissions send a request');
        fs.writeFileSync(`/tmp/dbc-gaffer-renter-action-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS real renter chat actions at mobile and desktop; date, handover, delivery and refund requests require explicit submit.');return;
    }
    async function checkVerificationVisuals(widths, screenshot = false) {
      for (const width of widths) {
        for (const [variant, testId] of [['processing','verification-continue-card'],['paid-start','verification-continue-card'],['paid-start-stock-conflict','verification-continue-card'],['checking','verification-continue-card'],['approved','verification-verified-card'],['approved-paid','verification-verified-card'],['approved-unrelated','verification-verified-card'],['approved-attention','verification-verified-card']]) {
          await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:width<1024});
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?verification-visual=${variant}`});
          const selector=JSON.stringify(`[data-testid="${testId}"]`);
          for(let index=0;index<100&&!await client.evaluate(`location.search === ${JSON.stringify("?verification-visual="+variant)} && !!document.querySelector(${selector} + " h4")`);index++)await wait(50);
          const card=await client.evaluate(`(()=>{
            const card=document.querySelector(${selector}),box=card.getBoundingClientRect(),heading=card.querySelector('h4').getBoundingClientRect(),action=card.querySelector('footer a');
            const sender=card.closest('[data-message-id]').querySelector('[data-testid="verification-approval-sender"]');
            const glyph=(sender??card).querySelector('[data-testid="chat-aperture-orbit"], [class*="artOrbit"]'),icon=glyph?.getBoundingClientRect();
            return {copy:card.innerText,left:box.left,right:box.right,headTop:heading.top,iconBottom:icon?.bottom,centerOffset:icon?Math.abs((icon.left+icon.right-box.left-box.right)/2):null,button:action?.getBoundingClientRect().height,href:action?.getAttribute('href'),motion:glyph?getComputedStyle(glyph).animationName:null,tone:card.dataset.tone,composition:card.dataset.composition,timeline:card.querySelector('ol')?.innerText??'',stage:document.querySelector('[data-testid="rental-stage"]')?.innerText??'',bookingStatus:window.__query('rentalChat.getConversation')?.status,checkoutPaidAt:window.__query('rentalChat.getConversation')?.checkoutPaidAt,paidConfirmedAt:window.__query('rentalChat.getConversation')?.paidConfirmedAt,sender:sender?.querySelector('strong')?.textContent,messageTimes:card.closest('[data-message-id]').querySelectorAll('time:not(ol time)').length,titleAlignment:getComputedStyle(card.querySelector('h4')).textAlign};
          })()`);
          assert(card.left>=0&&card.right<=width,`Verification fits at ${width}px: ${JSON.stringify(card)}`);
          if(variant==='paid-start'){
            assert.equal(card.composition,'paid-start');
            assert.equal(card.titleAlignment,'left');
            assert.match(card.copy,/Payment received[\s\S]*Finish verification[\s\S]*before we can confirm your rental[\s\S]*Continue verification/i);
            assert.equal(card.motion,null,'The paid starter card leaves the heading first without an extra decorative banner');
          }else{
            assert(card.iconBottom!==undefined&&card.motion!=='none',`Verification has animated artwork: ${JSON.stringify(card)}`);
            assert.doesNotMatch(card.copy,/Payment received/,'An unqualified state never borrows paid starter copy');
          }
          assert.doesNotMatch(card.copy,/rental is paid|confirming your rental/i);
          if (variant==='approved'||variant==='approved-paid') {
            const validity=await client.evaluate(`(() => {
              const approval=document.querySelector('[data-testid="verification-verified-card"]'),timeline=approval.querySelector('ol'),rect=timeline.getBoundingClientRect(),line=getComputedStyle(timeline,'::before');
              const points=[...timeline.querySelectorAll('li > span[aria-hidden]')].map(node=>{const box=node.getBoundingClientRect();return {x:box.left+box.width/2,y:box.top+box.height/2,check:!!node.querySelector('svg')}});
              return {underFirst:Math.abs(rect.left+parseFloat(line.left)-points[0].x)<1,
                underLast:Math.abs(rect.right-parseFloat(line.right)-points[1].x)<1,
                level:points[0].y===points[1].y,firstComplete:points[0].check,lastComplete:points[1].check};
            })()`);
            assert.deepEqual(validity,{underFirst:true,underLast:true,level:true,firstComplete:true,lastComplete:false},'The approval card connects the approved and expiry markers without treating expiry as a second completed check');
          }
          if(variant==='approved'){
            assert.equal(card.tone,'approved');
            assert.match(card.timeline,/28 Dec 2029[\s\S]*28 Mar 2030/);
            assert.equal(card.href,undefined);
            assert.equal(card.bookingStatus,'pending_verification');
            assert.equal(card.checkoutPaidAt,null);
            assert.equal(card.paidConfirmedAt,null);
            assert.equal(card.stage,'Verification passed · confirmation pending','An unpaid fixture must not imply the verified rental has been confirmed or remains verification-pending.');
            assert.match(card.copy,/booking confirmation is still pending/i,'The documents-only approval card explicitly preserves the booking confirmation gate');
          }else if(variant==='approved-unrelated'){
            assert.equal(card.tone,'approved');
            assert.equal(card.timeline,'','An unrelated booking approval cannot confer account-wide reuse.');
          }else if(variant==='approved-paid'){
            assert.equal(card.sender,'Gaffer');
            assert.equal(card.titleAlignment,'left');
            assert.equal(card.messageTimes,1);
            assert.equal(card.tone,'approved');
            assert.match(card.timeline,/28 Dec 2029[\s\S]*28 Mar 2030/);
            assert.equal(card.bookingStatus,'confirmed');
            assert.equal(card.checkoutPaidAt,Date.UTC(2029,11,28));
            assert.equal(card.paidConfirmedAt,Date.UTC(2029,11,28));
            assert.equal(card.stage,'Verification approved','A paid rental with a complete, in-window Didit pass must not remain labeled verification pending.');
            assert.doesNotMatch(card.copy,/booking confirmation is still pending/i);
          }else{
            assert.equal(card.tone,'gold');
            assert.equal(card.timeline,'');
            assert.equal(card.href,'/account/verification/booking-camera');
            assert(card.button>=43.99,'The real account-scoped route has a touch-sized action.');
          }
          if(variant==='processing')assert.doesNotMatch(card.copy,/checking documents/i);
          if(variant==='checking')assert.match(card.copy,/checking documents/i);
          if(variant==='approved-attention')assert.match(card.copy,/verification needs attention/i);
          await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
          assert.equal(await client.evaluate(`(()=>{const card=document.querySelector(${selector}),sender=card.closest('[data-message-id]').querySelector('[data-testid="verification-approval-sender"]'),glyph=(sender??card).querySelector('[data-testid="chat-aperture-orbit"], [class*="artOrbit"]');return glyph?getComputedStyle(glyph).animationName:'none'})()`),'none');
          await client.cmd('Emulation.setEmulatedMedia',{features:[]});
          if(screenshot){
            await client.evaluate(`document.querySelector(${selector}).scrollIntoView({block:'center'})`);
            await wait(550);
            fs.writeFileSync(`/tmp/dbc-verification-chat-${variant}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          }
        }
      }
    }
    if(process.env.DBC_GAFFER_QUOTE_SUMMARY_ONLY==='1'){
      for(const width of [320,1440]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?gaffer-quote-summary=1&width=${width}`});
        for(let attempt=0;attempt<100&&!await client.evaluate(`location.search.includes('width=${width}')&&!!document.querySelector('[data-testid="chat-quote-summary"]')`);attempt++)await wait(50);
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="chat-quote-summary"]').length`),1);
        assert(await client.evaluate(`(()=>{const quote=document.querySelector('[data-message-id="gaffer-reply"] [data-testid="chat-quote-summary"]');return quote?.innerText.includes('£1,240.00')&&quote.getBoundingClientRect().right<=innerWidth})()`),`Bot quote retains its formatted amount at ${width}px`);
      }
      console.log('PASS quote summary is scoped to the Gaffer reply in the actual renter conversation.');return;
    }
    if(process.env.DBC_KIT_REQUEST_CARD_ONLY==='1'){
      for(const width of [320,390,768,1440]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?kit-request-card=1&width=${width}`});
        for(let attempt=0;attempt<100&&!await client.evaluate(`location.search.includes('width=${width}')&&!!document.querySelector('[data-testid="rental-kit-request-card"]')`);attempt++)await wait(50);
        await client.evaluate(`document.querySelector('[data-testid="rental-kit-request-card"]').scrollIntoView({block:'center',behavior:'instant'})`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelector('[data-testid="rental-kit-request-card"] img')?.naturalWidth>0`);attempt++)await wait(50);
        const state=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-kit-request-card"]'),box=card.getBoundingClientRect();return{copy:card.innerText,photo:card.querySelector('img')?.naturalWidth,buttons:card.querySelectorAll('button,a').length,fits:box.left>=0&&box.right<=innerWidth&&card.scrollWidth<=card.clientWidth+1,history:document.querySelector('[data-message-id="kit-request-historical"]').innerText}})()`);
        assert(state.fits&&state.photo>0&&state.buttons===0,`Informational kit request fits with a real photo at ${width}px: ${JSON.stringify(state)}`);
        assert.match(state.copy,/Please swap for a lighter camera[\s\S]*Sony FX3 camera[\s\S]*4 Jan · 17:00 London time/);
        assert.match(state.history,/An older kit request remains readable/);
        fs.writeFileSync(`/tmp/dbc-renter-kit-request-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS structured equipment-change request and legacy fallback in renter chat at four widths.');return;
    }
    if(process.env.DBC_VERIFICATION_HISTORY_ONLY==='1'){
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        for (const variant of ['verification-rejected','verification-history-only']) {
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?${variant}=1`});
          for(let index=0;index<100&&!await client.evaluate(`location.search===${JSON.stringify('?'+variant+'=1')}&&!!document.querySelector('[data-testid="verification-history-card"]')`);index++)await wait(50);
          const state=await client.evaluate(`(()=>{
            const cards=[...document.querySelectorAll('[data-testid="verification-history-card"]')],historicalActions=cards.flatMap(card=>[...card.querySelectorAll('a,button')]);
            return {overflow:document.documentElement.scrollWidth>innerWidth,count:cards.length,copies:cards.map(card=>card.textContent),
              excerpts:cards.some(card=>card.querySelector('details')),timestamps:cards.map(card=>card.closest('[data-message-id]').querySelectorAll('time').length),action:historicalActions.map(link=>({href:link.getAttribute('href'),height:link.getBoundingClientRect().height})),
              rejected:!!document.querySelector('[data-testid="verification-rejected-card"]')};
          })()`);
          assert(!state.overflow&&!state.excerpts&&state.copies.every(copy=>copy.includes('The status has changed.')&&!/Verification approved|Upload new ID|Complete verification/.test(copy)),
            `Historical messages keep no previous instructions or actions at ${width}: ${JSON.stringify(state)}`);
          assert(state.timestamps.every(count=>count===1),'Verification history shows one message timestamp per update');
          if (variant==='verification-rejected') {
            assert.equal(state.count,1);
            assert(state.rejected,'The current verification remains actionable');
            assert.deepEqual(state.action,[],'The older card does not duplicate the current verification link');
          } else {
            assert.equal(state.count,2);
            assert.equal(state.action.length,1);
            assert.equal(state.action[0].href,'/account/verification/booking-camera');
            assert(state.action[0].height>=44,'The fallback action is touch-sized');
          }
          await client.evaluate(`document.querySelector('[data-testid="verification-history-card"]').scrollIntoView({block:'center',behavior:'instant'})`);
          await wait(100);
          fs.writeFileSync(`/tmp/dbc-renter-${variant}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
      }
      console.log('PASS renter chat verification history keeps older statuses passive and one current link where needed.');return;
    }
    if(process.env.DBC_VERIFICATION_PENDING_RETRY_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?verification-needs-input&retry-unconfirmed&width=${width}`});
        const message='[data-message-id="verification-input-after-cutoff"]';
        for(let attempt=0;attempt<100&&!await client.evaluate(`location.search.includes('width=${width}')&&!!document.querySelector('${message} h4')`);attempt++)await wait(50);
        const card=await client.evaluate(`(()=>{const card=document.querySelector('${message}');return{copy:card?.innerText,hrefs:[...card?.querySelectorAll('a')??[]].map(link=>link.getAttribute('href')),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
        assert.match(card.copy,/checking your latest result/i,'An older upload card does not invite another upload while the renter retry is uncertain');
        assert.doesNotMatch(card.copy,/replace proof of address|upload needed|update only/i);
        assert.deepEqual(card.hrefs,['/account/verification/booking-camera']);
        assert.equal(card.overflow,false);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-stage"]')?.innerText??''`),/verification being checked/i,'The booking header agrees with the status-only card');
        assert.equal(await client.evaluate(`window.__actions?.some(call=>String(call.ref).startsWith('didit.'))??false`),false);
        await client.evaluate(`document.querySelector('${message}').scrollIntoView({block:'center',behavior:'instant'})`);
        await wait(100);
        fs.writeFileSync(`/tmp/dbc-renter-retry-chat-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS renter chat pending retry keeps only the exact booking status link at 320px and 1280px.');return;
    }
    if(process.env.DBC_VERIFICATION_CARD_ONLY==='1'){
      for(const width of [320,390,768,1440]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:1500,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?verification-needs-input=1`});
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-testid="verification-requires_input-card"]')`);index++)await wait(50);
        await client.evaluate(`(()=>{const fonts=document.createElement('link');fonts.rel='stylesheet';fonts.href='/site-fonts.css';document.head.append(fonts);const style=document.createElement('style');style.textContent='html,body,#root{font-family:Inter,"Inter Fallback",sans-serif!important}';document.head.append(style);document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(node=>{if(node.dataset.messageId!=='verification-input-after-cutoff')node.style.display='none'});document.querySelector('[data-testid="verification-requires_input-card"]').scrollIntoView({block:'center'})})()`);await wait(200);
        await client.evaluate(`document.fonts.ready`);
        const layout=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-requires_input-card"]'),link=card.querySelector('[data-testid="verification-resubmit-link"]'),rect=card.getBoundingClientRect(),button=link.getBoundingClientRect(),reason=card.querySelector('[data-testid="verification-recovery-reason"]'),reasonRect=reason?.getBoundingClientRect(),heading=card.querySelector('h4').getBoundingClientRect(),description=card.querySelector('[class*="description"]')?.getBoundingClientRect();return {identity:document.querySelector('.site-head strong')?.textContent,route:location.pathname,font:getComputedStyle(card).fontFamily,fontLoaded:document.fonts.check('14px Inter'),text:card.innerText,left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:document.documentElement.scrollWidth,buttonHeight:button.height,href:link.getAttribute('href'),reasonText:reason?.innerText,reasonLeft:reasonRect?.left,headingLeft:heading.left,descriptionLeft:description?.left,descriptionRight:description?.right}})()`);
        assert(layout.identity==='DB CINEMA'&&layout.route==='/'&&layout.font.includes('Inter')&&layout.fontLoaded&&layout.left>=0&&layout.right<=width&&layout.top>=0&&layout.bottom<=1500&&layout.width<=width&&layout.buttonHeight>=43.99&&layout.href==='/account/verification/booking-camera'&&layout.text.includes('Upload needed')&&layout.text.includes('Verification status')&&layout.text.includes('Replace proof of address')&&layout.text.includes('Ask the team')&&(!layout.reasonText||layout.reasonLeft>=layout.left)&&(!layout.descriptionLeft||layout.descriptionRight<=layout.right),`Verification card gives a clear, aligned recovery step and safe actions: ${JSON.stringify(layout)}`);
        assert.match(layout.text,/Photo ID[\s\S]*Passed[\s\S]*Selfie & face match[\s\S]*Passed[\s\S]*Proof of address[\s\S]*Upload needed/,'Only projected provider check states are presented in consistent document order');
        assert.deepEqual(await client.evaluate(`(() => {
          const card = document.querySelector('[data-testid="verification-requires_input-card"]');
          const row = card.closest('[data-message-id]');
          return {
            composition: card.dataset.composition,
            apertureCount: row.querySelectorAll('[data-testid="chat-aperture-orbit"]').length,
            sender: row.querySelector('strong').textContent,
            titleAlignment: getComputedStyle(card.querySelector('h4')).textAlign,
          };
        })()`), {composition:'document', apertureCount:1, sender:'Gaffer', titleAlignment:'left'}, 'The replacement card uses a single sender aperture and left-aligned document composition');
        await client.evaluate(`document.querySelector('[data-testid="verification-resubmit-link"]').focus()`);
        fs.writeFileSync(`/tmp/dbc-renter-sweep-verification-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert(await client.evaluate(`document.activeElement===document.querySelector('[data-testid="verification-resubmit-link"]')`),'verification link can receive keyboard focus');
        fs.writeFileSync(`/tmp/dbc-verification-card-full-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      await checkVerificationVisuals([320,390,768,1440],true);
      console.log('PASS verification status cards at 320px, 390px, 768px and 1440px, paid/unpaid approval labels, scoped actions, account reuse dates and reduced motion.');return;
    }
    if(process.env.DBC_EXTENSION_UNAVAILABLE_ONLY==='1'){
      for(const width of [320,390,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&extension-failed=1`});
        for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-extension-card"]')`);attempt++)await wait(50);
        const card=await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]')?.textContent || ''`);
        assert.match(card,/Availability not confirmed/,`An empty failed quote still shows its explanatory card: ${await client.evaluate(`JSON.stringify({message:document.querySelector('[data-message-id="extension-failed-message"]')?.outerHTML,errors:window.errors})`)}`);
        assert.match(card,/original return times still apply/i,'The card retains the original deadline guidance');
        assert.doesNotMatch(card,/No items available/i,'The card does not invent a stock shortage');
        const action=await client.evaluate(`document.querySelector('[data-message-id="extension-failed-message"] [data-testid="gaffer-extension-open"]')?.textContent?.trim()??null`);
        assert(action===null||action==='View extension request','A failed quote never offers a new request but can link to an existing one');
        await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]').scrollIntoView({block:'center'})`);await wait(50);
        fs.writeFileSync(`/tmp/dbc-gaffer-extension-unconfirmed-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS empty failed Gaffer extension quote displays safe guidance in the real chat component; synthetic browser fixture.');
      return;
    }
    if(process.env.DBC_EXTENSION_ESTIMATE_LAYOUT_ONLY==='1'){
      for (const width of [320,390,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:width>=1280?1200:844,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&stored-extension=partial&extensionMessage=stored-extension#chat`});
        const card='[data-message-id="stored-extension"] [data-testid="gaffer-extension-card"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(card)})`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(card)}).scrollIntoView({block:'start',behavior:'instant'})`);
        for(let i=0;i<80&&!await client.evaluate(`[...document.querySelector(${JSON.stringify(card)}).querySelectorAll('img')].every(image=>image.complete&&image.naturalWidth>0)`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(card)}).innerText`),/Some items available[\s\S]*Sony FX3[\s\S]*Available to request[\s\S]*Original return[\s\S]*Sony 24[\s\S]*Keep original return[\s\S]*Due[\s\S]*£24\.68/i);
        const layout=await client.evaluate(`(() => {
          const offer=document.querySelector(${JSON.stringify(card)}),bounds=offer.getBoundingClientRect();
          const rows=[...offer.querySelectorAll('[data-testid="extension-offer-item"]')].map(row=>{
            const hero=row.dataset.featured==='true',photo=hero?offer.querySelector('[data-testid="extension-offer-hero-photo"] img'):row.querySelector('img'),text=row.querySelector('strong'),box=photo?.getBoundingClientRect();
            return {status:row.dataset.offerStatus,title:text?.textContent,placed:!!box&&(hero?box.bottom<=row.getBoundingClientRect().top+1:box.right<=text.getBoundingClientRect().left),width:box?.width??0,loaded:!!photo&&photo.complete&&photo.naturalWidth>0,source:photo?.getAttribute('src')};
          });
          return {width:bounds.width,fit:offer.scrollWidth<=offer.clientWidth+1&&bounds.right<=innerWidth,rows,
            wide:offer.closest('[data-message-id]').dataset.wideMessageCard==='true',
            request:offer.querySelector('[data-testid="gaffer-extension-open"]').getBoundingClientRect().height};
        })()`);
        assert(layout.fit&&layout.wide&&layout.width>=(width===320?230:width===390?290:600)&&layout.request>=44&&layout.rows.every(row=>row.placed&&row.loaded&&row.width>=68),`The real rental chat keeps the featured photo above its item, the other photo beside its item, and uses the available width at ${width}px: ${JSON.stringify(layout)}`);
        assert.deepEqual(layout.rows.map(row=>row.source),['/fixture-kit-request-camera.jpg','/fixture-extension-lens.jpg']);
        assert.deepEqual(layout.rows.map(row=>row.status),['available','unavailable']);
        assert.match(layout.rows[0].title,/Sony FX3/);assert.match(layout.rows[1].title,/Sony 24/);
        fs.writeFileSync(`/tmp/dbc-chat-extension-estimate-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const reachesRequest=await client.evaluate(`(() => {
          const button=document.querySelector('[data-testid="gaffer-extension-open"]');
          button.scrollIntoView({block:'center',behavior:'instant'});
          const box=button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
        })()`);
        assert(reachesRequest,`The estimate's action is reachable above the composer at ${width}px`);
        await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-open"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`),true);
        assert.equal(await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalExtensions.request')`),false);
      }
      console.log('PASS partial extension estimate uses exact loaded photos and the full renter chat width at 320, 390 and 1280 px.');
      return;
    }
    if(process.env.DBC_STORED_EXTENSION_ONLY==='1'){
      for(const width of [320,1280]) for(const scenario of ['locked','locked-duration','current','current-duration','changed','returned','existing']){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?stored-extension=${scenario}`});
        const card='[data-message-id="stored-extension"] [data-testid="gaffer-extension-card"]';
        for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('${card}')`);attempt++)await wait(50);
        const copy=await client.evaluate(`document.querySelector('${card}')?.textContent || ''`);
        const canStart=['current','current-duration'].includes(scenario);
        assert.match(copy,scenario.endsWith('-duration')?/Extension check/:scenario==='changed'?/Estimate out of date/:/Estimated extension total/,'The historical card remains in the conversation with its current status');
        if(scenario==='changed'){
          assert.doesNotMatch(copy,/Available to request|Availability checked|£24\.68/,'An estimate for replaced booking details no longer advertises dates, availability or its old total');
          const refresh=`${card} [data-testid="gaffer-extension-refresh"]`;
          assert.equal(await client.evaluate(`!!document.querySelector('${refresh}')`),true,'An eligible rental can start a fresh extension after a stale estimate');
          await client.evaluate(`document.querySelector('${refresh}').click()`);await wait(100);
          assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`),true,'A fresh form opens without stale item or quote data');
        }
        if(scenario==='locked-duration'){
          assert.match(copy,/extension is currently unavailable/i);
          assert.doesNotMatch(copy,/choose how many extra days in the request form/i,'A locked historical card no longer points to a form it cannot open');
        }
        if(scenario==='current-duration')assert.match(copy,/choose how many extra days in the request form/i,'An eligible duration card still tells the renter how to check prices');
        const button=`${card} [data-testid="gaffer-extension-open"]`;
        assert.equal(await client.evaluate(`!!document.querySelector('${button}')`), canStart||scenario==='existing', `${scenario}: only valid current offers and existing requests have an action`);
        if(canStart||scenario==='existing'){
          assert.match(await client.evaluate(`document.querySelector('${button}').textContent`),scenario==='existing'?/View extension request/:/Choose extension dates/);
          await client.evaluate(`document.querySelector('${button}').click()`);
          await wait(100);
        }
        if(scenario==='locked'){
          await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-extension',{detail:{bookingId:'booking-camera'}}))`);
          await wait(100);
        }
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`),canStart||scenario==='changed');
        if(scenario==='existing')assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-request-expander"]')?.open`),true,'The renter can see their existing request when new requests are locked');
        assert.equal(await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalExtensions.request')`),false);
      }
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&stored-extension=current&extensionMessage=stored-extension#chat`});
        for(let i=0;i<80&&!await client.evaluate(`document.activeElement?.closest('[data-message-id]')?.dataset.messageId==='stored-extension'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'extension-offer-title','The widget link focuses the exact authorized estimate');
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`),false,'Following the link does not start an extension');
        await client.evaluate(`document.querySelector('[data-message-id="stored-extension"] [data-testid="gaffer-extension-open"]').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`),true,'The focused estimate opens the existing authorized request form');
        assert.equal(await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalExtensions.request')`),false,'Reopening the estimate and form does not submit');
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/account?rental=booking-camera&stored-extension=current&extensionMessage=foreign-offer#chat`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="linked-extension-status"]')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="linked-extension-status"]')?.textContent`),/estimate isn’t/i);
        assert.notEqual(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`),'extension-offer-title','Unknown IDs cannot focus another estimate');
      }
      console.log('PASS historical Gaffer extension cards use current rental state at 320px and 1280px.');return;
    }
    if(process.env.DBC_EXTENSION_FULL_CARD_ONLY==='1'){
      const photos = new Map([
        [camera, fs.readFileSync(path.join(root, 'public/arri-deconstruct-poster.jpg')).toString('base64')],
        [lens, fs.readFileSync(path.join(root, 'public/gear-loop-poster.jpg')).toString('base64')],
      ]);
      let photoReplayError;
      client.on(({method,params}) => {
        if (method !== 'Fetch.requestPaused') return;
        const body = photos.get(params.request.url);
        const command = body
          ? client.cmd('Fetch.fulfillRequest', {requestId:params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'image/jpeg'}],body})
          : client.cmd('Fetch.continueRequest', {requestId:params.requestId});
        void command.catch(error => { photoReplayError = error; });
      });
      await client.cmd('Fetch.enable', {patterns:[...photos.keys()].map(urlPattern=>({urlPattern,resourceType:'Image'}))});
      for(const width of [320,390,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:1500,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-testid="extension-payment-chat-link"]')`);index++)await wait(50);
        await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(node=>{if(node.dataset.messageId!=='extension-payment-link-audit')node.style.display='none'});document.querySelector('[data-testid="extension-payment-chat-card"]').scrollIntoView({block:'center'})})()`);await wait(150);
        const layout=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="extension-payment-chat-card"]'),link=card.querySelector('[data-testid="extension-payment-chat-link"]'),rect=card.getBoundingClientRect(),button=link.getBoundingClientRect();return {identity:document.querySelector('.site-head strong')?.textContent,route:location.pathname,font:getComputedStyle(card).fontFamily,text:card.innerText,left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,scroll:card.scrollWidth,width:card.clientWidth,linkHeight:button.height,href:link.href}})()`);
        assert(layout.identity==='DB CINEMA'&&layout.route==='/'&&layout.font.includes('Arial')&&layout.left>=0&&layout.right<=width&&layout.top>=0&&layout.bottom<=1500&&layout.scroll<=layout.width+1&&layout.linkHeight>=43.99&&layout.href.startsWith('https://checkout.stripe.com/')&&layout.text.includes('Offer total')&&layout.text.includes('£12.00')&&layout.text.includes('Original return 4 Jan 2030 · 16:00 London')&&layout.text.includes('Proposed return 5 Jan 2030 · 17:00 London')&&layout.text.includes('Team approved your extension'),`Complete extension payment card fits and retains its action: ${JSON.stringify(layout)}`);
        const approved = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="extension-payment-chat-card"]'),photo=card.querySelector('img'),glyph=card.querySelector('[data-testid="extension-payment-glyph"]'),header=card.querySelector('header'),button=card.querySelector('a').getBoundingClientRect(),width=card.getBoundingClientRect().width,sidePadding=parseFloat(getComputedStyle(card).paddingLeft);return {images:card.querySelectorAll('img').length,source:photo?.getAttribute('src'),photoBelowTitle:photo?.getBoundingClientRect().top>=header.getBoundingClientRect().bottom,glyphLeft:glyph.getBoundingClientRect().right<=card.querySelector('h4').getBoundingClientRect().left,fullWidth:Math.abs(width-button.width-sidePadding*2)<=3};})()`);
        assert.equal(approved.images,1,'A one-item extension displays a single listing photo');
        assert(approved.photoBelowTitle&&approved.glyphLeft&&approved.fullWidth,'The approval glyph precedes the heading, with the listing beneath and a full-width payment action');
        assert.equal(approved.source,camera,'The extension image uses its exact listing source');
        const priceLayout = await client.evaluate(`(() => {
          const card = document.querySelector('[data-testid="extension-payment-chat-card"]');
          const guidance = card.querySelector('header [data-testid="extension-payment-guidance"]');
          const breakdown = card.querySelector('[data-testid="late-extension-payment-breakdown"]');
          const total = card.querySelector('[data-testid="extension-payment-amounts"]');
          return { copy:guidance?.innerText, together:breakdown?.parentElement===total?.parentElement,
            divider:getComputedStyle(total).borderTopWidth, abovePhoto: guidance?.getBoundingClientRect().bottom<=card.querySelector('img').getBoundingClientRect().top };
        })()`);
        assert.deepEqual(priceLayout, {copy:'Pay for the extension. Keep your original return time until we confirm the change.',together:true,divider:'1px',abovePhoto:true}, `Approved extension shows one combined price panel below clear payment guidance at ${width}px`);
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="extension-payment-link-audit"]').querySelectorAll('time').length`),1,'The extension card has one message timestamp');
        await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="extension-payment-glyph"]'), '::after').animationName`),'none');
        await client.cmd('Emulation.setEmulatedMedia',{features:[]});
        fs.writeFileSync(`/tmp/dbc-extension-payment-full-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const clickPrevented = await client.evaluate(`(() => {
          const link=document.querySelector('[data-testid="extension-payment-chat-link"]');
          const actualNow=Date.now;
          Date.now=()=>actualNow()+30*86400000;
          let blocked=false;
          document.addEventListener('click',event=>{blocked=event.defaultPrevented;event.preventDefault()},{once:true});
          link.click();
          Date.now=actualNow;
          return blocked;
        })()`);
        assert.equal(clickPrevented,true,`A link still painted at cutoff cannot open Stripe at ${width}px`);
      }
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&extension-status=applied`});
      for(let index=0;index<100&&!await client.evaluate(`document.querySelector('[data-testid="extension-payment-status"]')?.textContent==='Confirmed'`);index++)await wait(50);
      const confirmed = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="extension-payment-chat-card"]');return {text:card?.innerText??'',payment:!!card?.querySelector('[data-testid="extension-payment-chat-link"]')}})()`);
      assert.match(confirmed.text,/Extension confirmed/);
      assert.match(confirmed.text,/Paid by card/);
      assert.match(confirmed.text,/Extension return 5 Jan 2030/);
      assert.doesNotMatch(confirmed.text,/Original return/);
      assert.equal(confirmed.payment,false);
      const fundingCases = [
        ['mixed', '', 'Payment needed', 'Account credit reserved', 'Pay by card', true],
        ['pending', '&extension-status=refund_pending', 'Refund processing', 'Account credit reserved', 'Original card payment', false],
        ['refunded', '&extension-status=refunded&extension-refund-verified=1', 'Refunded', 'Account credit reservation released', 'Refunded to card', false],
        ['unverified', '&extension-status=refunded', 'Refund needs checking', null, 'Original card payment', false],
      ];
      for (const width of [320,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:1024,deviceScaleFactor:1,mobile:width<600});
        for (const [name,query,status,creditLabel,cardLabel,canPay] of fundingCases) {
          const search = '?link-audit=1&extension-mixed=1'+query;
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/${search}`});
          for (let i=0;i<100&&!await client.evaluate(`location.search===${JSON.stringify(search)} && document.querySelector('[data-testid="extension-payment-status"]')?.textContent===${JSON.stringify(status)}`);i++) await wait(50);
          await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(node=>{if(node.dataset.messageId!=='extension-payment-link-audit')node.style.display='none'});document.querySelector('[data-testid="extension-payment-chat-card"]').scrollIntoView({block:'center'})})()`);
          assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="extension-payment-chat-card"]').length`),1,'A repeated quote renders one extension card');
          const result = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="extension-payment-chat-card"]'),rect=card.getBoundingClientRect();return {status:card.querySelector('[data-testid="extension-payment-status"]')?.textContent,labels:[...card.querySelectorAll('[data-testid="extension-payment-amounts"] dt')].map(node=>node.textContent),amounts:[...card.querySelectorAll('[data-testid="extension-payment-amounts"] dd')].map(node=>node.textContent),pay:card.querySelectorAll('[data-testid="extension-payment-chat-link"]').length,proposed:card.innerText.includes('Proposed return'),help:[...card.querySelectorAll('button')].some(button=>button.textContent==='Message the team'),fits:rect.left>=0&&rect.right<=${width}&&card.scrollWidth<=card.clientWidth+1}})()`);
          assert.deepEqual(result, {status,labels:creditLabel?[creditLabel,cardLabel]:[cardLabel],amounts:creditLabel?['£5.00','£7.00']:['£7.00'],pay:canPay?1:0,proposed:canPay,help:name==='unverified',fits:true}, `${name} uses evidenced funding and the right action at ${width}px`);
          fs.writeFileSync(`/tmp/dbc-extension-funding-${name}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
      }
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&only-late=1&late-fallback-only=1&late-status=awaiting_payment`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="late-extension-payment-link"]')`);i++)await wait(50);
      assert.equal(await client.evaluate(`(() => {
        const link=document.querySelector('[data-testid="late-extension-payment-link"]');
        const actualNow=Date.now;
        Date.now=()=>actualNow()+30*86400000;
        let blocked=false;
        document.addEventListener('click',event=>{blocked=event.defaultPrevented;event.preventDefault()},{once:true});
        link.click();
        Date.now=actualNow;
        return blocked;
      })()`),true,'The late-offer fallback also blocks activation at the cutoff before paint');
      assert.ifError(photoReplayError);
      console.log('PASS extension date and payment presentation in real chat at 320px, 390px and 1280px.');return;
    }
    async function checkEarlierChatMessages(){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
        const query=`?history-audit=${width}`;
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/${query}`});
        for(let i=0;i<100&&!await client.evaluate(`location.search===${JSON.stringify(query)} && !!document.querySelector('[data-message-id="gaffer-reply"]')`);i++)await wait(50);
        const earlier=`[...document.querySelectorAll('[aria-label="Rental conversation"] button')].find(button=>button.textContent.trim()==='Earlier messages')`;
        for(const id of ['earlier-message','oldest-message']){
          for(let i=0;i<100&&!await client.evaluate(`!!(${earlier})`);i++)await wait(50);
          assert(await client.evaluate(`!!(${earlier})`),`Earlier messages are available before loading ${id} at ${width}px`);
          await client.evaluate(`(()=>{const button=${earlier};button.focus();button.click()})()`);
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="${id}"]')`);i++)await wait(50);
          assert.equal(await client.evaluate(`document.activeElement?.dataset.messageId`),id,`Loading history moves keyboard focus to the newly loaded message at ${width}px`);
          assert.equal(await client.evaluate(`document.querySelectorAll('[data-message-id="${id}"]').length`),1,'History renders each message once');
          const visible = await client.evaluate(`(()=>{
            const pane=document.querySelector('[aria-label="Rental conversation"]').getBoundingClientRect();
            const message=document.activeElement.getBoundingClientRect();
            return message.top>=pane.top-1 && message.bottom<=pane.bottom+1;
          })()`);
          assert(visible,`The newly loaded message is in view at ${width}px`);
        }
        assert.equal(await client.evaluate(`!!(${earlier})`),false,'The final page removes the earlier-messages control');
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-message-id]').length`),4,'Previously loaded pages remain in the conversation');
      }
      console.log('PASS renter history keeps loaded pages and keyboard focus at 320px and 1280px.');
    }
    if(process.env.DBC_CHAT_LIVE_REPLY_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:640,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?live-reply=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="filler-0"]')`);i++)await wait(30);
        await wait(100);
        await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]');pane.scrollTop=0;pane.dispatchEvent(new Event('scroll'));window.__fixtureIncoming=true;window.__setFocus('general')})()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="fixture-live-reply"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental conversation"]').scrollTop`),0,'New replies do not move a renter reading older history');
        const action='[data-testid="renter-chat-show-new-reply"]';
        assert.match((await client.evaluate(`document.querySelector(${JSON.stringify(action)})?.textContent?.trim()`))??'',/^View new message/);
        await client.evaluate(`document.querySelector(${JSON.stringify(action)}).click()`);
        for(let i=0;i<100&&!await client.evaluate(`document.activeElement?.dataset.messageId==='fixture-live-reply'`);i++)await wait(30);
        const shown=await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]').getBoundingClientRect(),message=document.activeElement.getBoundingClientRect();return{focused:document.activeElement.dataset.messageId,visible:message.top>=pane.top-1&&message.bottom<=pane.bottom+1,action:!!document.querySelector(${JSON.stringify(action)})}})()`);
        assert.deepEqual(shown,{focused:'fixture-live-reply',visible:true,action:false});
      }
      console.log('PASS new replies remain reachable while reading renter chat history.');return;
    }
    if(process.env.DBC_CHAT_READ_VISIBILITY_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:640,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?read-visibility=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="gaffer-reply"]')`);i++)await wait(30);
        await wait(250);
        await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]');pane.scrollTop=pane.scrollHeight})()`);
        await wait(200);
        await client.evaluate(`window.__fixtureVisibility='visible';document.dispatchEvent(new Event('visibilitychange'))`);
        await wait(100);
        const initial=await client.evaluate(`(()=>{const row=document.querySelector('[data-message-id="gaffer-reply"]').getBoundingClientRect(),pane=document.querySelector('[aria-label="Rental conversation"]').getBoundingClientRect();return{top:row.top,paneTop:pane.top,rowBottom:row.bottom,paneBottom:pane.bottom,marked:window.__mutations.some(call=>call.ref==='rentalChat.markRead')}})()`);
        assert(initial.top+20<initial.paneTop&&initial.rowBottom>initial.paneTop,`The long latest reply starts with only a tail visible: ${JSON.stringify(initial)}`);
        assert.equal(initial.marked,false,`A tail fragment cannot clear an unread message before its start is visible: ${JSON.stringify(initial)}`);
        await client.evaluate(`document.querySelector('[data-message-id="gaffer-reply"]').scrollIntoView({block:'start',behavior:'instant'})`);
        for(let i=0;i<100&&!await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalChat.markRead')`);i++)await wait(25);
        assert.equal(await client.evaluate(`window.__mutations.find(call=>call.ref==='rentalChat.markRead')?.args.through`),'gaffer-reply','Seeing the start clears the current message marker');
      }
      console.log('PASS renter read markers wait for the top of a long reply.');return;
    }
    if(process.env.DBC_CHAT_READ_REQUEST_OVERLAY_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:640,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?read-visibility=1&direct-old=1`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="gaffer-reply"]')`);i++)await wait(30);
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:show-renter-request',{detail:{bookingId:'booking-camera'}}))`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-request-overlay"]:not([hidden])')`);i++)await wait(30);
        assert(await client.evaluate(`!!document.querySelector('[data-testid="renter-request-overlay"]:not([hidden])')`));
        await client.evaluate(`
          document.querySelector('[data-message-id="gaffer-reply"]').scrollIntoView({block:'start',behavior:'instant'});
          window.__fixtureVisibility='visible';document.dispatchEvent(new Event('visibilitychange'));
        `);
        await wait(150);
        assert.equal(await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalChat.markRead')`),false,
          'A reply behind the rental request overlay remains unread');
        await client.evaluate(`document.querySelector('[data-testid="renter-request-close"]').click()`);
        for(let i=0;i<100&&!await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalChat.markRead')`);i++)await wait(25);
        assert.equal(await client.evaluate(`window.__mutations.find(call=>call.ref==='rentalChat.markRead')?.args.through`),'gaffer-reply',
          'The visible reply can be marked read when the request overlay closes');
      }
      console.log('PASS renter read markers wait for the rental request overlay to close.');return;
    }
    if(process.env.DBC_CHAT_FIRST_READ_RETRY_ONLY==='1'||process.env.DBC_CHAT_HISTORY_RETRY_ONLY==='1'){
      await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
        const normalTimeout = window.setTimeout;
        window.setTimeout = (callback, delay, ...args) =>
          normalTimeout(callback, delay === 15000 ? 150 : delay, ...args);
      `});
    }
    if(process.env.DBC_CHAT_FIRST_READ_RETRY_ONLY==='1'){
      for(const width of [320,1280]){
        for(const failure of ['transient','silent']){
          await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&first-history-failure=${failure}`});
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="chat-history-unavailable"]')`);i++)await wait(30);
          const retry='[data-testid="chat-first-page-retry"]';
          assert(await client.evaluate(`!!document.querySelector(${JSON.stringify(retry)})`),'The first page can be retried from its current conversation');
          if(failure==='silent'&&width===320)fs.writeFileSync('/tmp/dbc-chat-first-page-timeout-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          await client.evaluate(`(()=>{const field=document.querySelector('[aria-label="Message"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(field,'Keep my draft');field.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector(${JSON.stringify(retry)}).focus();document.querySelector(${JSON.stringify(retry)}).click()})()`);
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="gaffer-reply"]')`);i++)await wait(30);
          const recovered=await client.evaluate(`({draft:document.querySelector('[aria-label="Message"]').value,reply:!!document.querySelector('[data-message-id="gaffer-reply"]'),error:!!document.querySelector('[data-testid="chat-history-unavailable"]'),focused:document.activeElement?.getAttribute('aria-label')})`);
          assert.deepEqual(recovered,{draft:'Keep my draft',reply:true,error:false,focused:'Rental conversation'});
          await client.evaluate(`(()=>{const field=document.querySelector('[aria-label="Message"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(field,'');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        }
        const retry='[data-testid="chat-first-page-retry"]';
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&first-history-failure=denied`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="chat-history-unavailable"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(retry)})`),false,'A denied read does not advertise an ordinary network retry');
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-message-id]').length`),0);
      }
      console.log('PASS first-page chat retry preserves the booking and draft; denied reads remain closed.');return;
    }
    if(process.env.DBC_CHAT_HISTORY_RETRY_ONLY==='1'){
      for(const width of [320,1280]){
        for(const failure of ['failure','silent']){
          await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?history-audit=1&history-${failure}=1`});
          const olderButton=`[...document.querySelectorAll('[aria-label="Rental conversation"] button')].find(button=>button.textContent.trim()==='Earlier messages')`;
          for(let i=0;i<100&&!await client.evaluate(`!!(${olderButton})`);i++)await wait(30);
          await client.evaluate(`(${olderButton}).click()`);
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="earlier-message"]')`);i++)await wait(30);
          await client.evaluate(`(${olderButton}).click()`);
          for(let i=0;i<100&&!await client.evaluate(`document.body?.textContent.includes('Earlier messages couldn’t load.')`);i++)await wait(30);
          const retry=`document.querySelector('[data-testid="chat-history-retry"]')`;
          assert(await client.evaluate(`!!(${retry})`),'Older-message query failure has an inline retry');
          if(failure==='silent'&&width===1280)fs.writeFileSync('/tmp/dbc-chat-earlier-page-timeout-1280.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          assert.equal(await client.evaluate(`document.querySelectorAll('[data-message-id="earlier-message"]').length`),1,'Already loaded history remains usable after the failed request');
          await client.evaluate(`(${retry}).focus();(${retry}).click()`);
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="oldest-message"]')`);i++)await wait(30);
          assert.equal(await client.evaluate(`document.activeElement?.dataset.messageId`),'oldest-message','A successful retry moves keyboard focus to the recovered page');
          assert.equal(await client.evaluate(`document.querySelectorAll('[data-message-id]').length`),4,'The recovered page merges with existing history without duplicates');
        }
      }
      console.log('PASS older-message retry recovers in the current renter conversation.');return;
    }
    if(process.env.DBC_CHAT_HISTORY_ONLY==='1'){
      await checkEarlierChatMessages();return;
    }
    if(process.env.DBC_CHAT_HISTORY_EMPTY_TAIL_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?history-audit=1&history-empty-tail=1`});
        const earlier=`[...document.querySelectorAll('[aria-label="Rental conversation"] button')].find(button=>button.textContent.trim()==='Earlier messages')`;
        for(let i=0;i<80&&!await client.evaluate(`!!(${earlier})`);i++)await wait(30);
        await client.evaluate(`(${earlier}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-message-id="earlier-message"]')`);i++)await wait(30);
        await client.evaluate(`const control=(${earlier});control.focus();control.click()`);
        for(let i=0;i<80&&await client.evaluate(`!!(${earlier})`);i++)await wait(30);
        assert.equal(await client.evaluate('document.activeElement?.textContent?.trim()'),'All earlier messages loaded.',
          'An empty final page confirms completion and keeps keyboard focus in chat');
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-message-id]').length`),3,'The already loaded conversation stays visible');
      }
      console.log('PASS renter history empty final page completes with focused status at 320px and 1280px.');return;
    }
    async function checkHandoffDisplay(){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
        for(const variant of ['current','answered','escalated']){
          const query=`?handoff-display=${variant}&width=${width}`;
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/${query}`});
          const message=`document.querySelector('[data-message-id="gaffer-reply"] .management-conversation-message-copy')`;
          for(let i=0;i<100&&!await client.evaluate(`location.search===${JSON.stringify(query)} && !!${message}`);i++)await wait(50);
          const display=await client.evaluate(`(()=>{const reply=${message};return {text:reply.textContent.trim(),offer:!!reply.querySelector('[data-testid="human-handoff-offer"]')}})()`);
          if(variant==='current') {
            assert(display.offer,`The latest offer has a handoff action at ${width}px`);
            assert.doesNotMatch(display.text,/Would you like/,'The current card replaces its duplicate prose');
            const button='[data-testid="human-handoff-offer"] button';
            const pressEnter=async()=>{
              await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});
              await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
            };
            await client.evaluate(`window.__handoffReceiptIncomplete=true;document.querySelector(${JSON.stringify(button)}).focus()`);
            await pressEnter();
            for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector('[data-testid="human-handoff-offer"] [role="alert"]')`);i++)await wait(30);
            assert.equal(await client.evaluate('document.activeElement?.textContent?.trim()'),'Retry team request','An incomplete receipt keeps the same handoff retry visible');
            await client.evaluate(`window.__handoffReceiptIncomplete=false;window.__handoffFail=true`);
            await pressEnter();
            for(let i=0;i<60&&!await client.evaluate(`!!window.__rejectHandoff`);i++)await wait(30);
            await pressEnter();
            await client.evaluate(`window.__handoffFail=false;window.__rejectHandoff(Error('private fixture detail'))`);
            for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector('[data-testid="human-handoff-offer"] [role="alert"]')`);i++)await wait(30);
            assert.equal(await client.evaluate(`document.activeElement?.textContent?.trim()`),'Retry team request','Keyboard focus stays on the retry after the request fails');
            assert.equal(await client.evaluate(`document.querySelector('[data-testid="human-handoff-offer"]').innerText.includes('private fixture detail')`),false);
            await pressEnter();
            for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector('[data-testid="human-handoff-offer"] [role="status"]')`);i++)await wait(30);
            assert.equal(await client.evaluate(`document.activeElement?.textContent?.trim()`),'Request sent. The team can reply here.');
            const requests=await client.evaluate(`window.__mutations.filter(call=>call.ref==='chat.requestHuman').map(call=>call.args)`);
            assert.equal(requests.length,3,'Only the initial request and two explicit retries are submitted');
            assert.deepEqual(requests,[requests[0],requests[0],requests[0]],'Retries keep the same conversation and offer');

          } else {
            assert.match(display.text,/Would you like our team to join the conversation\?/,`An inactive handoff remains readable in history at ${width}px (${variant})`);
            assert.equal(display.offer,false,'An inactive handoff cannot offer another request');
            if(variant==='escalated'){
              const resume=`[...document.querySelectorAll('header button')].find(button=>button.textContent.includes('Return chat to Gaffer'))`;
              await client.evaluate(`window.__resumeFail=true;const button=${resume};button.focus();button.click();`);
              for(let i=0;i<60&&!await client.evaluate(`!!window.__rejectResume`);i++)await wait(30);
              await client.evaluate(`window.__rejectResume(Error('Private fixture failure'))`);
              for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-gaffer-resume-error"]')`);i++)await wait(30);
              assert.equal(await client.evaluate(`document.activeElement?.textContent?.trim().slice(0,60)`),'Retry return to Gaffer');
              assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-gaffer-resume-error"]').innerText`),/Couldn’t confirm the switch/);
              assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-chat-error"]')`),false);
              await client.evaluate(`window.__resumeFail=false;document.activeElement.click()`);
              for(let i=0;i<60&&!await client.evaluate(`window.__mutations.filter(call=>call.ref==='chat.resumeGaffer').length===2`);i++)await wait(30);
              const calls=await client.evaluate(`window.__mutations.filter(call=>call.ref==='chat.resumeGaffer').map(call=>call.args)`);
              assert.equal(calls.length,2);
              assert.deepEqual(calls[0],calls[1],'Retry returns to Gaffer in precisely the same conversation');
              await client.evaluate(`window.__fixtureHandoffResumed=true;window.__setFocus('general')`);
              for(let i=0;i<60&&await client.evaluate(`!!(${resume})`);i++)await wait(30);
              assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message','When the server confirms the return to Gaffer, focus moves from the disappearing control to chat');
            }

          }
        }
      }
      console.log('PASS renter handoff offers keep historical replies readable without stale actions at 320px and 1280px.');
    }
    if(process.env.DBC_HANDOFF_TIMEOUT_ONLY==='1'){
      const ownerAction='[data-testid="human-handoff-offer"] button';
      for (const width of [320,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        for (const [variant,ref,hold,finish,label] of [
          ['current','chat.requestHuman','__handoffFail','__finishHandoff','Retry team request'],
          ['escalated','chat.resumeGaffer','__resumeFail','__finishResume','Retry return to Gaffer'],
        ]) {
          const query=`?handoff-display=${variant}&width=${width}&timeout=1`;
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/${query}`});
          const control=variant==='current'?`document.querySelector(${JSON.stringify(ownerAction)})`:`[...document.querySelectorAll('header button')].find(button=>/Return chat to Gaffer|Retry return to Gaffer/.test(button.textContent))`;
          for(let i=0;i<100&&!await client.evaluate(`location.search===${JSON.stringify(query)}&&!!(${control})`);i++)await wait(30);
          await client.evaluate(`(()=>{const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?250:ms,...args);window[${JSON.stringify(hold)}]=true;const button=${control};button.focus();button.click();button.click()})()`);
          for(let i=0;i<100&&!await client.evaluate(`(${control})?.textContent.trim()===${JSON.stringify(label)}`);i++)await wait(30);
          assert.equal(await client.evaluate(`(${control})?.textContent.trim()`),label,"The stalled action recovers in the current chat");
          assert.equal(await client.evaluate(`document.activeElement===(${control})`),true,"The same keyboard action stays focused");
          assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref===${JSON.stringify(ref)}).length`),1,"Rapid activation does not duplicate the original request");
          await client.evaluate(`window[${JSON.stringify(finish)}]({ok:true});window[${JSON.stringify(hold)}]=false`);
          assert.equal(await client.evaluate(`(${control})?.textContent.trim()`),label,"Late acknowledgement cannot change the timed-out result");
          assert.equal(await client.evaluate("document.documentElement.scrollWidth>innerWidth"),false);
          fs.writeFileSync(`/tmp/dbc-chat-handoff-timeout-${variant}-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
          await client.evaluate(`(${control}).click()`);
          for(let i=0;i<100&&!await client.evaluate(`window.__mutations.filter(call=>call.ref===${JSON.stringify(ref)}).length===2`);i++)await wait(30);
          const calls=await client.evaluate(`window.__mutations.filter(call=>call.ref===${JSON.stringify(ref)}).map(call=>call.args)`);
          assert.equal(calls.length,2);
          assert.deepEqual(calls[0],calls[1],"Retry keeps the original chat and offer");
        }
      }
      console.log("PASS renter team handoff and return to Gaffer recover from stalled acknowledgements at 320px and 1280px.");
      return;
    }
    if(process.env.DBC_HANDOFF_DISPLAY_ONLY==='1'){
      await checkHandoffDisplay();return;
    }
    if(process.env.DBC_COMPOSER_STATUS_RETRY_ONLY==='1'){
      const width=Number(process.env.DBC_COMPOSER_STATUS_VIEWPORT)||390;
      await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:width<600});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});
      const field = '[data-conversation-scope] textarea[aria-label="Message"]';
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(field)})`);i++)await wait(50);
      await client.evaluate(`(()=>{
        const input=document.querySelector(${JSON.stringify(field)});
        const schedule=window.setTimeout;
        window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?150:delay,...args);
        window.__sendReadUnavailable=true;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(input,"Draft still here");
        input.dispatchEvent(new Event("input",{bubbles:true}));
      })()`);
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="chat-send-read-error"]')`);i++)await wait(50);
      assert(await client.evaluate(`!!document.querySelector('[data-testid="chat-send-read-error"]')`),'The composer isolates a send status failure');
      assert(await client.evaluate(`document.querySelector('button[aria-label="Send message"]').disabled`),'Uncertain send status blocks sending');
      await client.evaluate(`(() => { const button=document.querySelector('[data-testid="chat-send-read-error"] button'); button.focus(); button.click(); })()`);
      for(let i=0;i<100&&await client.evaluate(`document.querySelector('button[aria-label="Send message"]')?.disabled`);i++)await wait(50);
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(field)})?.value`),'Draft still here');
      assert.equal(await client.evaluate(`document.querySelector('button[aria-label="Send message"]')?.disabled`),false);
      assert.equal(await client.evaluate(`document.activeElement===document.querySelector(${JSON.stringify(field)})`),true,'Retrying a lost message-status read returns focus to the composer');
      const send = 'document.querySelector(\'button[aria-label="Send message"]\')';
      const draft = `document.querySelector(${JSON.stringify(field)})?.value`;
      const error = `document.querySelector('[data-testid="renter-chat-error"]')`;
      const awaitSendError = async () => {
        for(let i=0;i<100&&!await client.evaluate(`!!${error} && !${send}.disabled`);i++)await wait(30);
        assert(await client.evaluate(`!!${error} && !${send}.disabled`),'The composer error restores the send control');
        assert.equal(await client.evaluate(draft),'Draft still here');
      };
      await client.evaluate(`
        const schedule=window.setTimeout;
        window.setTimeout=(run,delay,...args)=>schedule(run,delay===45000?150:delay,...args);
        window.__holdComposerReservation=true;
        ${send}.click();
      `);
      await awaitSendError();
      const reservedId = await client.evaluate(`window.__sendAttempt.requestId`);
      await client.evaluate(`window.__holdComposerReservation=false;window.__releaseComposerReservation();`);
      assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='chat.send').length`),0,'A late reservation does not send the draft');
      await client.evaluate(`window.__holdComposerSend=true;${send}.click();`);
      await awaitSendError();
      await client.evaluate(`window.__holdComposerSend=false;window.__releaseComposerSend();`);
      await client.evaluate(`window.__incompleteComposerSend=true;${send}.click();`);
      await awaitSendError();
      await client.evaluate(`window.__incompleteComposerSend=false;${send}.click();`);
      for(let i=0;i<100&&await client.evaluate(`${draft}!==''`);i++)await wait(30);
      assert.equal(await client.evaluate(draft),'','Only a real message receipt clears the draft');
      assert.deepEqual(await client.evaluate(`window.__mutations.filter(call=>call.ref==='chat.send').map(call=>call.args.requestId)`),[reservedId,reservedId,reservedId],'Timed-out and incomplete requests keep the original message ID');
      const check = `document.querySelector('[data-testid="chat-pending-send-status"] button')`;
      await client.evaluate(`window.__holdComposerCheck=true;${check}.focus();${check}.click()`);
      assert.equal(await client.evaluate(`${check}?.getAttribute('aria-disabled')`),'true','The in-flight button is disabled without removing its keyboard focus');
      for(let i=0;i<100&&!await client.evaluate(`!!${error} && ${check}?.getAttribute('aria-disabled')==='false'`);i++)await wait(30);
      assert.match(await client.evaluate(`${error}?.innerText ?? ""`),/Couldn’t check the earlier message/);
      assert.equal(await client.evaluate(`${check}?.getAttribute('aria-disabled')`),'false','A stalled recovery check can be retried');
      assert.equal(await client.evaluate(`document.activeElement===${check}`),true,'A failed check keeps focus on its retry action');
      await client.evaluate(`window.__holdComposerCheck=false;${check}.click();`);
      const notice = `document.querySelector('[data-testid="chat-send-recovery-notice"]')`;
      for(let i=0;i<100&&!await client.evaluate(`!!${notice}`);i++)await wait(30);
      assert.match(await client.evaluate(`${notice}?.innerText ?? ""`),/earlier message wasn’t sent/);
      assert.equal(await client.evaluate(`${notice}?.getAttribute('role')`),'status','A successful check uses a neutral status, separate from errors');
      assert.equal(await client.evaluate(`document.activeElement===document.querySelector(${JSON.stringify(field)})`),true,'Successful recovery restores focus to the composer');
      assert(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`),'Recovery fits the viewport');
      fs.writeFileSync(`/tmp/dbc-chat-message-recovery-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`window.__releaseComposerCheck();`);
      console.log('PASS renter composer restores send controls and preserves the draft through status, reservation, and acknowledgement failures.');
      return;
    }
    if(process.env.DBC_COMPOSER_ENTER_ONLY==='1'){
      for(const width of [320,1280]){
        const mobile=width===320;
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile});
        await client.cmd('Emulation.setTouchEmulationEnabled',{enabled:mobile});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?verification-needs-input=1`});
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-chat-composer"] textarea')`);index++)await wait(50);
        await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="renter-chat-composer"] textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Hello');field.dispatchEvent(new Event('input',{bubbles:true}));field.focus()})()`);
        await client.cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
        await client.cmd('Input.dispatchKeyEvent',{type:'char',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
        await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await wait(150);
        const result=await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="renter-chat-composer"] textarea');return {value:field.value,coarse:matchMedia('(hover: none) and (pointer: coarse)').matches,identity:document.querySelector('.site-head strong')?.textContent,font:getComputedStyle(document.body).fontFamily,width:document.documentElement.scrollWidth,mutations:window.__mutations.length}})()`);
        assert(result.identity==='DB CINEMA'&&result.font.includes('Arial')&&result.width<=width,`Correct fixture and layout: ${JSON.stringify(result)}`);
        assert.equal(result.coarse,mobile,`Expected input mode: ${JSON.stringify(result)}`);
        if(mobile){assert.equal(result.value,'Hello\n','Phone Return inserts a newline without sending');assert.equal(result.mutations,0,'Phone Return does not send a message');}
        else assert(result.mutations>0,'Desktop Enter still sends');
        fs.writeFileSync(`/tmp/dbc-chat-enter-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        if(mobile){await client.evaluate(`document.querySelector('[data-testid="renter-chat-composer"] button[aria-label="Send message"]').click()`);await wait(150);assert(await client.evaluate(`window.__mutations.length>0`),'The phone send button still submits the draft');}
      }
      await client.cmd('Emulation.setTouchEmulationEnabled',{enabled:false});
      console.log('Chat composer Enter behaviour passed on touch and desktop fixture');return;
    }
    if(process.env.DBC_COMPOSER_ATTACHMENT_KEYBOARD_ONLY==='1'){
      const base = `http://127.0.0.1:${server.address().port}/`;
      await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`
        const viewport=new EventTarget();
        Object.assign(viewport,{height:844,offsetTop:0,scale:1});
        Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport});
      `});
      for (const [width,visibleHeight] of [[320,400],[390,420],[768,460]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:true});
        await client.cmd("Page.navigate",{url:base+`?renter-action=dates&attachment-keyboard=${width}`});
        const composerSelector='[data-testid="renter-chat-composer"] textarea';
        for(let i=0;i<100&&!await client.evaluate(`location.search.includes('attachment-keyboard=${width}')&&!!document.querySelector(${JSON.stringify(composerSelector)})`);i++)await wait(30);
        await client.evaluate(`(()=>{
          const field=document.querySelector(${JSON.stringify(composerSelector)}),picker=field.form.querySelector('input[type=file]'),originalFetch=window.fetch;
          window.fetch=async (url,args)=>{
            if(args?.method!=='POST'||!String(url).includes('chat-attachment'))return originalFetch(url,args);
            throw Error('Fixture lost the upload acknowledgement');
          };
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Keep this chat draft');
          field.dispatchEvent(new Event('input',{bubbles:true}));
          const data=new DataTransfer();
          data.items.add(new File(['fixture private note'],'note.txt',{type:'text/plain'}));
          picker.files=data.files;picker.dispatchEvent(new Event('change',{bubbles:true}));
        })()`);
        const feedback='[data-testid="chat-attachment-upload-status"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(feedback)}+' [data-testid="chat-attachment-retry"]')`);i++)await wait(30);
        await client.evaluate(`document.querySelector(${JSON.stringify(composerSelector)}).focus({preventScroll:true});visualViewport.height=${visibleHeight};visualViewport.dispatchEvent(new Event('resize'))`);
        await wait(100);
        const chat=await client.evaluate(`(()=>{
          const field=document.querySelector(${JSON.stringify(composerSelector)}),footer=field.closest('footer'),chat=document.querySelector('[aria-label="Rental conversation"]'),feedback=document.querySelector(${JSON.stringify(feedback)}),send=field.form.querySelector('button[aria-label="Send message"]');
          const viewport=chat.getBoundingClientRect();
          return {field:field.getBoundingClientRect().toJSON(),footer:footer.getBoundingClientRect().toJSON(),chat:viewport.toJSON(),send:send.getBoundingClientRect().toJSON(),feedback:chat.contains(feedback),draft:field.value,width:document.documentElement.scrollWidth};
        })()`);
        fs.writeFileSync(`/tmp/dbc-renter-attachment-keyboard-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(chat.feedback&&chat.draft==='Keep this chat draft'&&chat.width<=width&&chat.field.bottom<=visibleHeight+1&&chat.send.bottom<=visibleHeight+1&&chat.chat.height>=44,`Attachment recovery, draft and chat fit the shortened view at ${width}px: ${JSON.stringify(chat)}`);
        const reachable=await client.evaluate(`(()=>{
          const update=document.querySelector('[data-testid="renter-chat-attachment-update"]'),history=update.closest('[aria-label="Rental conversation"]');
          const title=update.querySelector('p');title.scrollIntoView({block:'start'});
          const heading=title.getBoundingClientRect(),start=history.getBoundingClientRect();
          const titleFits=heading.top>=start.top-1&&heading.bottom<=start.bottom+1;
          const stop=[...update.querySelectorAll('button')].find(button=>button.textContent==='Stop retrying');
          stop.scrollIntoView({block:'end'});
          const button=stop.getBoundingClientRect(),port=history.getBoundingClientRect();
          return titleFits&&button.height>=44&&button.bottom<=port.bottom+1&&button.top>=port.top-1;
        })()`);
        assert(reachable,"The renter can scroll to the final attachment recovery action");
      }
      console.log("PASS renter chat attachment recovery keeps the keyboard-open composer visible.");
      return;
    }
    if(process.env.DBC_COMPOSER_VISUAL_VIEWPORT_ONLY==='1'){
      const base = `http://127.0.0.1:${server.address().port}/`;
      await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`
        const viewport=new EventTarget();
        Object.assign(viewport,{height:844,offsetTop:0,scale:1});
        Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport});
      `});
      for (const width of [320,390]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:true});
        await client.cmd("Page.navigate",{url:base+"?renter-action=dates"});
        const composerSelector='[data-testid="renter-chat-composer"] textarea';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(composerSelector)})`);i++)await wait(50);
        const draft=Array(20).fill("A long message about the current rental").join("\n");
        await client.evaluate(`(()=>{
          const field=document.querySelector(${JSON.stringify(composerSelector)});
          field.focus();
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(draft)});
          field.dispatchEvent(new Event('input',{bubbles:true}));
          visualViewport.height=440;visualViewport.dispatchEvent(new Event('resize'));
        })()`);
        await wait(100);
        const chat=await client.evaluate(`(()=>{
          const field=document.querySelector(${JSON.stringify(composerSelector)}),footer=field.closest('footer'),chat=document.querySelector('[aria-label="Rental conversation"]');
          return {field:field.getBoundingClientRect().toJSON(),footer:footer.getBoundingClientRect().toJSON(),chat:chat.getBoundingClientRect().toJSON(),area:visualViewport.height,layout:innerHeight,draft:field.value,width:document.documentElement.scrollWidth};
        })()`);
        fs.writeFileSync(`/tmp/dbc-chat-keyboard-fit-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(chat.area<chat.layout&&chat.footer.bottom<=chat.area+1&&chat.chat.height>=82&&chat.chat.bottom<=chat.footer.top+1&&chat.width<=width,`Keyboard leaves the composer and message timeline accessible at ${width}px: ${JSON.stringify({...chat,draft:undefined})}`);
        assert.equal(chat.draft,draft,"Resizing preserves the full draft");
        await client.evaluate(`document.querySelector('[aria-label="Add an emoji"]').click()`);
        const emoji=await client.evaluate(`(()=>{
          const picker=document.querySelector('[aria-label="Choose an emoji"]'),rect=picker.getBoundingClientRect();
          return {inside:rect.top>=0&&rect.bottom<=visualViewport.height&&rect.left>=0&&rect.right<=innerWidth,targets:picker.querySelectorAll('button').length};
        })()`);
        assert.deepEqual(emoji,{inside:true,targets:6},"The emoji picker remains usable with the keyboard open");
        await client.evaluate(`document.querySelector('[aria-label="Add an emoji"]').click()`);
        await client.evaluate(`document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);
        for(let i=0;i<100&&!await client.evaluate(`!document.querySelector('[data-testid="renter-request-overlay"]')?.hidden`);i++)await wait(40);
        await client.evaluate(`(()=>{
          const reason=document.querySelector('[aria-label="Reschedule reason"]');
          reason.focus({preventScroll:true});
          visualViewport.height=412;
          visualViewport.offsetTop=28;
          visualViewport.dispatchEvent(new Event('resize'));
          reason.scrollIntoView({block:'end'});
        })()`);
        await wait(100);
        const drawer=await client.evaluate(`(()=>{
          const toBox=element=>element?.getBoundingClientRect().toJSON();
          return {overlay:toBox(document.querySelector('[data-testid="renter-request-overlay"]')),dialog:toBox(document.querySelector('[role="dialog"]')),close:toBox(document.querySelector('[data-testid="renter-request-close"]')),reason:toBox(document.activeElement),scrollY};
        })()`);
        fs.writeFileSync(`/tmp/dbc-chat-request-keyboard-fit-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(drawer.overlay.top>=27&&drawer.overlay.bottom<=441&&drawer.dialog.bottom<=441&&drawer.close.top>=27&&drawer.close.bottom<=441&&drawer.reason.bottom<=441,`The active drawer and focused input fit the shifted visual viewport at ${width}px: ${JSON.stringify(drawer)}`);
        await client.evaluate(`document.querySelector('[data-testid="renter-request-close"]').click();visualViewport.height=844;visualViewport.offsetTop=0;visualViewport.dispatchEvent(new Event('resize'))`);
        await wait(100);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(composerSelector)}).value`),draft,"Closing the request leaves the original message draft intact");
        assert.equal(await client.evaluate(`document.querySelector('[data-renter-support]').hasAttribute('data-chat-keyboard')`),false,"Dismissing the keyboard restores the normal conversation height");
        await client.evaluate(`visualViewport.height=440;visualViewport.scale=2;visualViewport.dispatchEvent(new Event('resize'))`);
        assert.equal(await client.evaluate(`document.querySelector('[data-renter-support]').hasAttribute('data-chat-keyboard')`),false,"Pinch zoom keeps normal browser behavior");
      }
      console.log("PASS short visual viewport: renter chat and request drawer stay accessible without losing the draft.");
      return;
    }
    if(process.env.DBC_COMPOSER_GROW_ONLY==='1'){
      for(const width of [320,390,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?verification-needs-input=1`});
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-chat-composer"] textarea')`);index++)await wait(50);
        const setDraft = async value => { await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="renter-chat-composer"] textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(100); await client.evaluate(`document.querySelector('[data-testid="renter-chat-composer"] textarea').scrollIntoView({block:'end'})`); };
        const measure = () => client.evaluate(`(()=>{const input=document.querySelector('[data-testid="renter-chat-composer"] textarea'),composer=input.closest('footer'),chat=document.querySelector('[aria-label="Rental conversation"]'),rect=input.getBoundingClientRect(),chatRect=chat.getBoundingClientRect();return {product:document.querySelector('.site-head strong')?.textContent,route:location.pathname,font:getComputedStyle(document.body).fontFamily,height:rect.height,bottom:rect.bottom,chatHeight:chatRect.height,width:document.documentElement.scrollWidth,overflow:getComputedStyle(input).overflowY,value:input.value}})()`);
        await setDraft('Hello'); const initial=await measure();
        await setDraft('First line\nSecond line\nThird line\nFourth line'); const expanded=await measure();
        assert(initial.product==='DB CINEMA'&&initial.route==='/'&&initial.font.includes('Arial'),`Synthetic fixture identity: ${JSON.stringify(initial)}`);
        assert(expanded.height>initial.height&&expanded.height<=145&&expanded.chatHeight>=100&&expanded.bottom<=844&&expanded.width<=width,`Multiline composer grows without hiding chat at ${width}px: ${JSON.stringify({initial,expanded})}`);
        fs.writeFileSync(`/tmp/dbc-chat-composer-grow-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await setDraft(Array(25).fill('A longer message line').join('\n')); const capped=await measure();
        assert(capped.height<=145&&capped.overflow==='auto'&&capped.value.split('\n').length===25,`Long drafts scroll rather than consuming the chat at ${width}px: ${JSON.stringify(capped)}`);
        await setDraft('Short'); const shrunk=await measure();
        assert(shrunk.height===initial.height&&shrunk.overflow==='hidden',`Composer shrinks again at ${width}px: ${JSON.stringify(shrunk)}`);
      }
      console.log('Multiline renter composer fixture passed');
      return;
    }
    if(process.env.DBC_CATALOGUE_ALL_ITEMS_ONLY==='1'){
      for(const width of [320,1440]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?standalone-catalogue=1&many-listings=1`});
        for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-catalogue-card"]')`);i++)await wait(50);
        const result=await client.evaluate(`(()=>{const section=document.querySelector('[data-testid="gaffer-catalogue-message-card"]'),cards=[...section.querySelectorAll('[data-testid="gaffer-catalogue-card"]')];return {count:cards.length,titles:cards.map(card=>card.querySelector('h4')?.textContent),text:section.textContent,width:document.documentElement.scrollWidth}})()`);
        assert.equal(result.count,6,'Every suggested listing is visible');
        assert.match(result.text,/6 listings/);
        assert.match(result.titles[5],/Fixture gear 6/);
        assert(result.width<=width,`Suggestions fit the ${width}px viewport`);
        fs.writeFileSync(`/tmp/dbc-gaffer-all-suggestions-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS all Gaffer gear suggestions appear at mobile and desktop widths.');return;
    }
    if(process.env.DBC_CATALOGUE_STANDALONE_ONLY==='1'){
      for(const width of [320,1440]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?standalone-catalogue=1`});
        for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-catalogue-card"]')`);i++)await wait(50);
        const routed=await client.evaluate(`(() => {
          const card=document.querySelector('[data-testid="gaffer-catalogue-card"]'),action=card.querySelector('[data-testid="gaffer-catalogue-request-change"]');
          return {href:action?.getAttribute('href'),label:action?.textContent.trim(),height:action?.getBoundingClientRect().height,
            right:action?.getBoundingClientRect().right};
        })()`);
        assert.equal(routed.href,'/account?rental=booking-camera#chat','A suggestion outside the rental workspace must have a real way into the exact rental chat');
        assert.equal(routed.label,'Open rental chat');
        assert(routed.height>=44&&routed.right<=width);
        fs.writeFileSync(`/tmp/dbc-gaffer-catalogue-standalone-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS catalogue outside the rental workspace offers an exact-rental navigation action.');return;
    }
    if(process.env.DBC_EQUIPMENT_ENQUIRY_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&equipment-enquiry=1`});
        const card='[data-message-id="equipment-enquiry-audit"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('${card} [data-testid="gaffer-catalogue-card"]')`);i++)await wait(50);
        const visual=await client.evaluate(`(()=>{const card=document.querySelector('${card}'),button=card?.querySelector('button'),img=card?.querySelector('img');card?.scrollIntoView({block:'center',behavior:'instant'});return {text:card?.textContent,button:button?.textContent.trim(),height:button?.getBoundingClientRect().height,right:card?.getBoundingClientRect().right,image:img?.getAttribute('src'),cart:card?.querySelector('[role="group"],[data-testid="gaffer-catalogue-request-change"]')!==null}})()`);
        assert.equal(visual.button,'Ask to add 1 unit');
        assert.match(visual.text,/2 Jan 2030.*For review/);
        assert(visual.height>=44&&visual.right<=width&&visual.image&&!visual.cart,'The exact listing photo and enquiry action fit without exposing a new-cart or swap control');
        await wait(600);
        await client.evaluate(`(()=>{const card=document.querySelector('${card} [data-testid="gaffer-catalogue-message-card"]'),pane=card?.closest('[aria-label="Rental conversation"]');if(card&&pane)pane.scrollTop+=card.getBoundingClientRect().top-pane.getBoundingClientRect().top-6;})()`);
        await wait(180);
        const rendered = await client.evaluate(`(()=>{const card=document.querySelector('${card} [data-testid="gaffer-catalogue-message-card"]'),pane=card.closest('[aria-label="Rental conversation"]'),a=card.getBoundingClientRect(),b=pane.getBoundingClientRect(),img=card.querySelector('img');return {top:a.top,bottom:a.bottom,paneTop:b.top,paneBottom:b.bottom,imageLoaded:img.complete&&img.naturalWidth>0}})()`);
        assert(rendered.imageLoaded&&rendered.top>=rendered.paneTop-1&&rendered.bottom<=rendered.paneBottom+1,JSON.stringify(rendered));
        fs.writeFileSync(`/tmp/dbc-gaffer-equipment-enquiry-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('${card} button').focus()`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector('${card} [role="alert"]')`);i++) await wait(30);
        assert.match(await client.evaluate(`document.querySelector('${card} [role="alert"]')?.textContent`),/Couldn’t confirm the request was sent/);
        fs.writeFileSync(`/tmp/dbc-gaffer-equipment-enquiry-focus-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert.equal(await client.evaluate(`document.activeElement===document.querySelector('${card} button')`),true,`Sending an enquiry keeps focus on its retry action at ${width}px`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        for(let i=0;i<60&&!await client.evaluate(`document.querySelector('${card} button')?.textContent==='Request sent'`);i++) await wait(30);
        assert.equal(await client.evaluate(`document.activeElement===document.querySelector('${card} button')`),true,`The completed enquiry keeps keyboard focus at ${width}px`);
        assert.equal(await client.evaluate(`document.querySelector('${card} button')?.getAttribute('aria-disabled')`),"true");
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        const enquired=await client.evaluate(`window.__mutations.filter(row=>row.ref==='rentalRequests.requestAdditionReview').map(row=>row.args)`);
        assert.equal(enquired.length,2);
        assert.deepEqual(enquired[0],enquired[1],'A lost enquiry response retries exactly the same rental, listing, date and idempotency key');
        assert.equal(enquired[0].token,'synthetic-renter');
        assert.match(enquired[0].requestId,/^[a-f0-9]{64}$/);
        assert.deepEqual(enquired[0].lines,[{listingId:'fixture-fx3',start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,2)}]);
      }
      console.log('PASS renter chat Gaffer equipment enquiry at 320px and 1280px, real listing, exact-day scope and lost-response retry.');return;
    }
    if(process.env.DBC_CATALOGUE_QUANTITY_ONLY==='1'){
      for(const width of [320,390,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]')`);index++)await wait(50);
        await client.evaluate(`(()=>{const fonts=document.createElement('link');fonts.rel='stylesheet';fonts.href='/site-fonts.css';document.head.append(fonts);const style=document.createElement('style');style.textContent='html,body,#root{font-family:Inter,"Inter Fallback",sans-serif!important}';document.head.append(style)})()`);await wait(150);await client.evaluate(`document.fonts.ready`);
        await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]'),scroller=card.closest('[aria-label="Rental conversation"]');if(scroller)scroller.scrollTop+=card.getBoundingClientRect().top-scroller.getBoundingClientRect().top;else card.scrollIntoView({block:'start'});})()`);await wait(500);
        const result=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]'),image=card.querySelector('img'),badge=card.querySelector('[data-testid="gaffer-catalogue-availability"]'),rect=card.getBoundingClientRect();return {identity:document.body.innerText.includes('DB CINEMA'),route:location.pathname,font:getComputedStyle(card).fontFamily,text:card.innerText,badge:badge.innerText,width:document.documentElement.scrollWidth,cardLeft:rect.left,cardRight:rect.right,imageLoaded:image?.complete&&image?.naturalWidth>0}})()`);
        assert(result.identity&&result.route==='/'&&result.font.includes('Inter')&&await client.evaluate(`document.fonts.check('14px Inter')`)&&result.width<=width&&result.cardLeft>=0&&result.cardRight<=width&&result.badge==='1 available'&&result.text.includes('MEMBER PRICE')&&result.text.includes('£99.00')&&result.text.includes('for 1 day · saves £11.00'),`Catalogue quantity card at ${width}px: ${JSON.stringify(result)}`);
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:1500,deviceScaleFactor:1,mobile:width<1024});await wait(100);
        await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(100);
        const fullBounds=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]'),rect=card.getBoundingClientRect();return {top:rect.top,bottom:rect.bottom}})()`);
        assert(fullBounds.top>=0&&fullBounds.bottom<=1500,`Complete recommendation card is visible at ${width}px: ${JSON.stringify(fullBounds)}`);
        if(width===1280)assert(await client.evaluate(`(()=>{const cards=[...document.querySelectorAll('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]')];return cards.length>=2&&cards[1].getBoundingClientRect().height+100<cards[0].getBoundingClientRect().height})()`),'short unavailable recommendation does not stretch to the height of a longer adjacent card');
        fs.writeFileSync(`/tmp/dbc-catalogue-card-font-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});await wait(100);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]').textContent`), /£99\.00 for 1 day · saves £11\.00/, 'member price, period and savings remain separated in the text exposed to assistive technology');
        const unchecked = await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [aria-label="View Camera awaiting stock check"]').closest('article');return{badge:card.querySelector('[data-testid="gaffer-catalogue-availability"]').textContent.trim(),quantity:!!card.querySelector('[role="group"]')}})()`);
        assert.deepEqual(unchecked,{badge:'Stock not confirmed',quantity:false},'an unchecked result stays visible without a misleading kit quantity control');
        const recheckSelector='[data-testid="gaffer-catalogue-recheck"]';
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(recheckSelector)})?.textContent.trim()`),'Ask Gaffer to check','Unchecked timed results offer an immediate recovery action');
        await client.evaluate(`document.querySelector(${JSON.stringify(recheckSelector)}).click()`);await wait(100);
        const recheck=await client.evaluate(`({draft:document.querySelector('[aria-label="Message"]').value,focused:document.activeElement?.getAttribute('aria-label'),sent:window.__mutations.some(call=>call.ref==='chat.send')})`);
        assert.match(recheck.draft,/Camera awaiting stock check.*2030-01-02 at 10:00.*2030-01-03 at 17:00/,'The editable request carries the exact listing and checked dates');
        assert.equal(recheck.focused,'Message');
        assert.equal(recheck.sent,false,'The recovery only prepares a draft');
        await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);

        const timeScope = await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [aria-label="View Sony FX3 camera"]').closest('article'), unchecked=document.querySelector('[data-message-id="catalogue-link-audit"] [aria-label="View Camera awaiting stock check"]').closest('article');return{checked:card.querySelector('[data-testid="gaffer-catalogue-time-scope"]')?.textContent.trim(),unchecked:unchecked.querySelector('[data-testid="gaffer-catalogue-time-scope"]')?.textContent.trim()}})()`);
        assert.deepEqual(timeScope,{checked:'Pickup 10:00 · Return 17:00 (London)',unchecked:'Pickup 10:00 · Return 17:00 (London)'},'A dated suggestion discloses the exact times its stock or price was checked against');
        const recoveredDates = await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [aria-label="View Camera awaiting stock check"]').closest('article').textContent`);
        assert.match(recoveredDates,/Dates: 2 Jan 2030 – 3 Jan 2030/,'A suggestion carrying structured dates shows its window even without a separate dates label');
        assert.match(recoveredDates,/£90\.00 for 1 day.*Same-day charge £6\.00/,'Invalid historical member data falls back to the standard quote and matching fee');
        assert.doesNotMatch(recoveredDates,/NaN|undefined|Member price|saves £9/);


        const actionsFit = await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [aria-label="View Sony FX3 camera"]').closest('article'),bounds=card.getBoundingClientRect();return [...card.querySelectorAll('button,a')].every(action=>{const box=action.getBoundingClientRect();return box.left>=bounds.left&&box.right<=bounds.right&&box.height>=44})})()`);
        assert(actionsFit,`Every listing action fits the visible recommendation card at ${width}px`);


        const beforeRequest = await client.evaluate(`window.__mutations.length`);
        await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-request-change"]').click()`); await wait(150);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-items"]').innerText`), /Suggested replacement: Sony FX3 camera/i, 'the change button opens the real kit-change form with the proposed item');
        assert.equal(await client.evaluate(`window.__mutations.length`), beforeRequest, 'preparing a request must not send a message or mutate a booking');
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid^="renter-item-change-"] input:checked').length`), 0, 'the renter chooses which booked item is affected');
        const formVisibility = await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="renter-item-change-request"]').closest('form'),heading=form.querySelector('h3'),box=heading.getBoundingClientRect(),hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);return {top:box.top,bottom:box.bottom,visible:hit===heading||heading.contains(hit)}})()`);
        assert(formVisibility.visible && formVisibility.top >= 0 && formVisibility.bottom <= 844, `Kit-change heading must not be hidden by chat controls at ${width}px: ${JSON.stringify(formVisibility)}`);
        fs.writeFileSync(`/tmp/dbc-gaffer-alternative-request-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[data-testid="renter-item-change-0"] input').click()`); await wait(50);
        await client.evaluate(`(()=>{
          const field=document.querySelector('[data-testid="renter-item-change-request"]');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'I need a lighter setup.');
          field.dispatchEvent(new Event('input',{bubbles:true}));
          document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-request-change"]').click();
        })()`);
        await wait(70);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-request"]')?.value`),'I need a lighter setup.','Reselecting a suggestion does not edit the renter’s draft');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-0"] input').checked`),true,'Reselecting a suggestion preserves reviewed booked items');
        assert.equal(await client.evaluate(`(()=>{const remove=[...document.querySelectorAll('[data-testid="renter-item-change-items"] button')].find(button=>button.textContent==='Remove suggestion');remove.focus();const focused=document.activeElement===remove;remove.click();return focused;})()`),true);
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-items"]').innerText`),/Suggested replacement/);
        assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),'renter-item-change-request','Removing the focused suggestion moves focus to the request field');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-request"]').value`),'I need a lighter setup.','Removing the suggestion leaves the renter’s own words alone');
        await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-request-change"]').click()`);
        await wait(70);
        await client.evaluate(`document.querySelector('[data-testid="renter-item-change-request"]').closest('form').requestSubmit()`); await wait(150);
        const request = await client.evaluate(`window.__mutations.findLast(call=>call.ref==='rentalRequests.submit')?.args`);
        assert.equal(request?.kind, 'items'); assert.deepEqual(request?.itemLineIndexes, [0]); assert.match(request?.detail ?? '', /I need a lighter setup\.[\s\S]*Sony FX3 camera/);
        assert.equal((request.detail.match(/Sony FX3 camera/g)??[]).length,1,'The selected alternative appears once in the sent request');
        assert.equal(request.requestedAlternativeMessageId,'catalogue-link-audit','The submitted alternative stays bound to its source suggestion');
        const requestOverlay = `document.querySelector('[data-testid="renter-request-overlay"]')`;
        for(let i=0;i<80&&!await client.evaluate(`!!${requestOverlay}?.querySelector('[data-testid="renter-request-result"]')`);i++)await wait(30);
        assert.match(await client.evaluate(`${requestOverlay}?.querySelector('[data-testid="renter-request-result"]')?.textContent ?? ''`),/Request sent/,'The kit change receives its saved receipt');
        await client.evaluate(`${requestOverlay}.querySelector('[data-testid="renter-request-close"]').click()`);
        for(let i=0;i<80&&await client.evaluate(`!${requestOverlay}.hidden`);i++)await wait(30);
        assert(await client.evaluate(`${requestOverlay}.hidden`),'The request dialog is closed before using the underlying kit controls');
        const increment='[data-message-id="catalogue-link-audit"] [aria-label="Add one Sony FX3 camera"]';
        await client.evaluate(`{const button=document.querySelector(${JSON.stringify(increment)});button.scrollIntoView({block:'center',behavior:'instant'});button.focus({preventScroll:true})}`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        await wait(100);
        fs.writeFileSync(`/tmp/dbc-gaffer-quantity-focus-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert.equal(await client.evaluate(`document.activeElement?.matches(${JSON.stringify(increment)})`),true,`The kit stepper retains focus when one unit reaches the checked limit at ${width}px`);
        await client.evaluate(`document.activeElement.click()`);
        assert.equal(await client.evaluate(`window.__selection.lines[0]?.qty`),1,'the add control submits the selected listing quantity');
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='gafferSelection.select').length`),1,'A second activation at the checked limit cannot mutate quantity');
        const quantityAccessibility=await client.evaluate(`(()=>{const group=document.querySelector('[role="group"][aria-label="Quantity of Sony FX3 camera in your kit"]');return {status:group?.querySelector('[role="status"]')?.textContent,atomic:group?.querySelector('[role="status"]')?.getAttribute('aria-atomic'),remove:!!group?.querySelector('[aria-label="Remove one Sony FX3 camera"][aria-disabled="false"]') }})()`);
        assert.deepEqual(quantityAccessibility,{status:'1 selected',atomic:'true',remove:true},'selected quantity is announced and the remove action becomes available');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(increment)}).getAttribute('aria-disabled')`),"true",'The card does not offer a second camera when Gaffer checked only one in stock');
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="gaffer-selection-summary"]').length`),1,'one conversation-wide kit summary');
        await client.evaluate(`(()=>{const button=[...document.querySelectorAll('[data-testid="gaffer-selection-summary"] button')].find(button=>button.textContent.includes('Check selected kit'));button.click();button.click()})()`);await wait(200);
        assert.equal(await client.evaluate(`window.__actions.filter(action=>action.ref==='gafferSelection.quote').length`),1,'two same-turn clicks create only one quote');
        const link=await client.evaluate(`document.querySelector('[data-testid="gaffer-selection-summary"] a[href^="/cart/quote/"]')?.getAttribute('href')`);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="gaffer-selection-summary"]').textContent`),/Saved-card claim limit: £250\.00\. This amount is not charged or held/i,'The estimate distinguishes the saved-card claim limit from money due');
        assert.equal(link,`/cart/quote/${'Z'.repeat(43)}`,'a checked selection displays its exact fixture cart link');
        await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]'),scroller=card.closest('[aria-label="Rental conversation"]');scroller.scrollTop+=card.getBoundingClientRect().top-scroller.getBoundingClientRect().top;})()`);await wait(100);
        fs.writeFileSync(`/tmp/dbc-gaffer-quantity-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(width < 1024 ? `(()=>{const link=document.querySelector('[data-testid="gaffer-selection-summary"] a[href^="/cart/quote/"]'),scroller=link.closest('[aria-label="Rental conversation"]');scroller.scrollTop+=link.getBoundingClientRect().bottom-scroller.getBoundingClientRect().bottom+12;})()` : `document.querySelector('[data-testid="gaffer-selection-summary"]').scrollIntoView({block:'center'})`);await wait(150);
        const controls=await client.evaluate(`(()=>{const summary=document.querySelector('[data-testid="gaffer-selection-summary"]'),link=summary.querySelector('a[href^="/cart/quote/"]'),rect=link.getBoundingClientRect(),box=summary.getBoundingClientRect();return{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,height:rect.height,summaryHeight:box.height,summaryBottom:box.bottom,scrollWidth:document.documentElement.scrollWidth}})()`);
        assert(controls.left>=0&&controls.right<=width&&controls.top>=0&&controls.bottom<=844&&controls.height>=44&&controls.summaryHeight>=200&&controls.summaryBottom>=controls.bottom&&controls.scrollWidth<=width,`Quote action fits at ${width}px: ${JSON.stringify(controls)}`);
        fs.writeFileSync(`/tmp/dbc-gaffer-quantity-controls-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const previousActionCount=await client.evaluate(`window.__actions.filter(action=>action.ref==='gafferSelection.quote').length`);
        const quoteControl = '[data-testid="gaffer-selection-summary"] button';
        await client.evaluate(`document.querySelector(${JSON.stringify(quoteControl)}).focus({preventScroll:true})`);
        assert.equal(await client.evaluate(`document.activeElement===document.querySelector(${JSON.stringify(quoteControl)})`),true,'quote button receives keyboard focus');
        await client.cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
        await client.cmd('Input.dispatchKeyEvent',{type:'char',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
        await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await wait(100);
        assert.equal(await client.evaluate(`window.__actions.filter(action=>action.ref==='gafferSelection.quote').length`),previousActionCount+1,'keyboard activation checks the kit');
        fs.writeFileSync(`/tmp/dbc-gaffer-quote-focus-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert.equal(await client.evaluate(`document.activeElement?.matches(${JSON.stringify(quoteControl)})`),true,`Checking the kit retains focus so the checkout link is next at ${width}px`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('href')`),link,'One Tab reaches the current quoted kit checkout');
        await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [aria-label="Remove one Sony FX3 camera"]').click()`);await wait(100);
        assert.equal(await client.evaluate(`document.querySelector('[role="group"][aria-label="Quantity of Sony FX3 camera in your kit"] [role="status"]').textContent`),'0 selected','removal announces the updated quantity');
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="gaffer-selection-summary"]').length`),0,'removing the final item clears the kit summary');
        await client.evaluate(`window.__selection={revision:11,lines:[{listingId:'fixture-fx3',messageId:'earlier-suggestion',qty:2}]};window.dispatchEvent(new Event('fixture-selection'))`);await wait(150);
        assert(await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"]');return [...card.querySelectorAll('button')].find(button=>button.textContent.includes('Use these dates'))?.disabled&&card.textContent.includes('enough stock for your selected quantity')})()`),'A date change explains why two selected units cannot move to dates with one available');
        await client.evaluate(`window.__selection={revision:12,lines:[{listingId:'fixture-fx3',messageId:'earlier-suggestion',qty:1}]};window.dispatchEvent(new Event('fixture-selection'))`);await wait(150);
        await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]'),scroller=card.closest('[aria-label="Rental conversation"]');scroller.scrollTop+=card.getBoundingClientRect().top-scroller.getBoundingClientRect().top})()`);await wait(150);
        const dateControl=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]'),button=[...card.querySelectorAll('button')].find(node=>node.textContent.includes('Use these dates')),rect=button.getBoundingClientRect();return {text:button.textContent,left:rect.left,right:rect.right,height:rect.height,width:document.documentElement.scrollWidth,quantityGroups:card.querySelectorAll('[role="group"]').length}})()`);
        assert(dateControl.text.includes('1 selected')&&dateControl.left>=0&&dateControl.right<=width&&dateControl.height>=44&&dateControl.width<=width&&dateControl.quantityGroups===0,`Date action fits and has no misleading zero quantity at ${width}px: ${JSON.stringify(dateControl)}`);
        await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"]'),button=[...card.querySelectorAll('button')].find(node=>node.textContent.includes('Use these dates')),scroller=card.closest('[aria-label="Rental conversation"]');scroller.scrollTop+=button.getBoundingClientRect().bottom-scroller.getBoundingClientRect().bottom+24})()`);await wait(150);
        fs.writeFileSync(`/tmp/dbc-gaffer-date-change-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`window.__failSelection=true;[...document.querySelector('[data-message-id="catalogue-link-audit"]').querySelectorAll('button')].find(node=>node.textContent.includes('Use these dates')).click()`);await wait(150);
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [role="alert"]')?.textContent`),'We couldn’t update your kit. Check the selection and try again.','an unknown selection failure is announced without exposing internal errors');
        assert.equal(await client.evaluate(`window.__selection.lines[0].messageId`),'earlier-suggestion','failed mutation leaves selection unchanged');
        await client.evaluate(`window.__failSelection=false;[...document.querySelector('[data-message-id="catalogue-link-audit"]').querySelectorAll('button')].find(node=>node.textContent.includes('Use these dates')).click()`);await wait(150);
        const changed=await client.evaluate(`({selection:window.__selection,action:window.__mutations.at(-1).args,error:document.querySelector('[data-message-id="catalogue-link-audit"] [role="alert"]')?.textContent??null})`);
        assert.equal(changed.action.replaceDates,true);assert.equal(changed.action.expectedRevision,12);assert.equal(changed.action.qty,1);assert.equal(changed.selection.lines[0].messageId,'catalogue-link-audit');assert.equal(changed.error,null);
        console.log(`Catalogue ${width}px fixture: ${JSON.stringify(result)}`);
      }
      return;
    }
    if(process.env.DBC_COMPOSER_FONT_ONLY==='1'){
      for(const width of [320,390]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:640,deviceScaleFactor:1,mobile:true});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1`});
        for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')`);attempt++)await wait(50);
        const result=await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]'),send=document.querySelector('[aria-label="Send message"]'),emoji=document.querySelector('[aria-label="Add an emoji"]'),box=field.getBoundingClientRect(),sendBox=send.getBoundingClientRect(),emojiBox=emoji.getBoundingClientRect();return{identity:document.querySelector('.site-head strong')?.textContent,route:location.pathname,font:getComputedStyle(field).fontSize,width:document.documentElement.scrollWidth,field:box.toJSON(),send:sendBox.toJSON(),emoji:emojiBox.toJSON()}})()`);
        assert.equal(result.identity,'DB CINEMA');assert.equal(result.route,'/');
        assert(parseFloat(result.font)>=16&&result.width<=width&&result.field.left>=0&&result.send.right<=width&&result.emoji.right<=result.field.right+1,`Composer is readable without iOS input zoom and fits at ${width}px: ${JSON.stringify(result)}`);
        await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'');field.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[aria-label="Add an emoji"]').click()})()`);
        const picker=await client.evaluate(`(()=>{const picker=document.querySelector('[aria-label="Choose an emoji"]'),rect=picker.getBoundingClientRect(),buttons=[...picker.querySelectorAll('button')].map(button=>button.getBoundingClientRect());return{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,targets:buttons.map(box=>({width:box.width,height:box.height,left:box.left,right:box.right,top:box.top,bottom:box.bottom}))}})()`);
        assert(picker.left>=0&&picker.right<=width&&picker.top>=0&&picker.targets.length===6&&picker.targets.every(box=>box.width>=43.99&&box.height>=43.99&&box.left>=picker.left&&box.right<=picker.right&&box.top>=picker.top&&box.bottom<=picker.bottom),`Emoji picker fits with usable touch targets at ${width}px: ${JSON.stringify(picker)}`);
        fs.writeFileSync(`/tmp/dbc-renter-emoji-picker-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[aria-label="Insert 😊"]').click()`);await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]').value`),'😊','Selecting an emoji inserts it into the message');
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Choose an emoji"]')`),false,'Selecting an emoji closes the picker');
        await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'x'.repeat(2000));field.dispatchEvent(new Event('input',{bubbles:true}));field.setSelectionRange(2000,2000);document.querySelector('[aria-label="Add an emoji"]').click()})()`);
        await client.evaluate(`document.querySelector('[aria-label="Insert 😊"]').click()`);await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]').value`),'x'.repeat(2000),'A full draft is preserved when an emoji does not fit');
        assert.match(await client.evaluate(`document.querySelector('[data-conversation-scope]').innerText`),/This message is full\. Shorten it to add an emoji\./,'The customer gets a clear explanation instead of a silent failure');
        await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');field.setSelectionRange(0,2);document.querySelector('[aria-label="Add an emoji"]').click()})()`);
        await client.evaluate(`document.querySelector('[aria-label="Insert 😊"]').click()`);await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]').value`),'😊'+'x'.repeat(1998),'An emoji can replace selected text in a full draft');
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-conversation-scope]').innerText`),/This message is full/,'The limit notice clears after a successful insertion');
        fs.writeFileSync(`/tmp/dbc-renter-composer-font-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');field.setSelectionRange(field.value.length,field.value.length);document.querySelector('[aria-label="Add an emoji"]').click()})()`);
        await client.evaluate(`document.querySelector('[aria-label="Insert 😊"]').click()`);
        assert.match(await client.evaluate(`document.querySelector('[data-conversation-scope]').innerText`),/This message is full/);
        const send='[aria-label="Send message"]';
        for(let i=0;i<80&&await client.evaluate(`document.querySelector(${JSON.stringify(send)}).disabled`);i++)await wait(25);
        await client.evaluate(`document.querySelector(${JSON.stringify(send)}).click()`);
        for(let i=0;i<80&&await client.evaluate(`document.querySelector('textarea[aria-label="Message"]').value!==''`);i++)await wait(25);
        assert.equal(await client.evaluate(`document.querySelector('textarea[aria-label="Message"]').value`),'','Sending clears the previous draft');
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-conversation-scope]').innerText`),/This message is full/,'The next empty draft does not display the old draft’s limit notice');
      }
      console.log('PASS renter composer font and layout at 320px and 390px; synthetic fixture');
      return;
    }
    if(process.env.DBC_CHAT_DIRECTORY_PAGINATION_ONLY==='1'){
      for(const width of [320,390,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?keyboard-rail=1&more-rentals=1&slow-more=1`});
        for(let i=0;i<100&&!await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.textContent.includes('Older rental conversations'))`);i++)await wait(30);
        await client.evaluate(`document.querySelector('[aria-label="Your conversations"] button:nth-last-of-type(2)').focus()`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        await wait(150);
        const paging=await client.evaluate(`(()=>{
          const button=document.activeElement,box=button.getBoundingClientRect();
          return {label:button.innerText.trim(),left:button.contains(document.elementFromPoint(box.left+4,box.y+box.height/2)),right:button.contains(document.elementFromPoint(box.right-4,box.y+box.height/2))};
        })()`);
        fs.writeFileSync(`/tmp/dbc-renter-pagination-focus-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert.deepEqual(paging,{label:'Older rental conversations',left:true,right:true},`The focused pagination control is fully exposed at ${width}px`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        for(let i=0;i<100&&!await client.evaluate(`window.__slowMoreState==='LoadingMore'`);i++)await wait(30);
        await wait(100);
        const busy=await client.evaluate(`({label:document.activeElement?.textContent?.trim(),disabled:document.activeElement?.getAttribute('aria-disabled'),status:document.querySelector('[aria-label="Your conversations"] [aria-live="polite"]')?.textContent})`);
        assert.deepEqual(busy,{label:'Loading older conversations…',disabled:'true',status:'Loading older rental conversations…'},'Older conversations announce progress and keep keyboard focus during the fetch');
        await client.evaluate(`document.activeElement.click()`);
        assert.equal(await client.evaluate('window.__loadMoreHits'),1,'The focused loading action cannot queue an extra request');
        await client.evaluate(`window.__slowMoreState='CanLoadMore';window.__setFocus('general')`);await wait(100);
        assert.equal(await client.evaluate(`document.activeElement?.textContent?.trim()`),'Older rental conversations','When the next page arrives the same control retains focus');
        await client.evaluate(`window.__slowMoreState='Exhausted';window.__setFocus('general')`);await wait(100);
        assert.equal(await client.evaluate(`document.activeElement?.textContent?.trim()`),'All conversations loaded','The focused control confirms completion at the end of the directory');
        await client.evaluate(`document.querySelector('[aria-label="Your conversations"] button').focus()`);await wait(100);
        assert.equal(await client.evaluate(`document.activeElement?.textContent?.includes('General conversation')`),true,'The renter can move keyboard focus away from the completed control');

      }
      console.log('PASS renter directory loading preserves pagination focus.');return;
    }
    if(process.env.DBC_CHAT_BOOKING_READ_RETRY_ONLY==='1'){
      await client.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`
        if(location.search.includes('silent-inbox-reads')){
          const schedule=window.setTimeout;
          window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?450:delay,...args);
        }
      `});
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&fail-booking-read=1&fail-unread=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-chat-booking-retry"],[data-testid="chat-load-error"]')||document.body?.textContent.includes('Loading your conversation…')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-chat-booking-retry"]')`),true,'The renter can retry the failed booking read from the inbox');
        assert.equal(await client.evaluate(`!!document.querySelector('[data-conversation-scope]')`),false,'No booking chat appears when the lookup failed');
        await client.evaluate(`const control=document.querySelector('[data-testid="renter-chat-booking-retry"]');control.focus();control.click()`);
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-stage"]')`);i++)await wait(30);
        const data=await client.evaluate(`({stage:document.querySelector('[data-testid="rental-stage"]')?.textContent,selected:document.querySelector('[aria-label="Your conversations"] [aria-current="true"]')?.textContent})`);
        assert.match(data.stage??'',/verification approved/i);
        assert.match(data.selected??'',/sony fx3/i,'The previously requested authorized rental opens even if unread badges fail');
        assert.match(await client.evaluate(`document.activeElement?.closest('[aria-label="Your conversations"]') ? document.activeElement.innerText : ''`),
          /Sony FX3/i,'A successful retry moves keyboard focus to the selected rental');
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-unread-retry"]')`),true,'Failed unread lookup offers a local retry');
        await client.evaluate(`(()=>{const retry=document.querySelector('[data-testid="renter-unread-retry"]');retry.focus();retry.click()})()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Your conversations"] [aria-label="1 unread message"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Your conversations"] [aria-label="1 unread message"]')`),true);
        assert.match(await client.evaluate(`document.activeElement?.closest('[aria-label="Your conversations"]') ? document.activeElement.textContent : ""`), /General conversation/, 'Unread recovery focuses the support conversation carrying the recovered badge');
        assert.match(await client.evaluate(`document.querySelector('[aria-label="Your conversations"] [aria-current="true"]')?.innerText`),/Sony FX3/);

        await client.evaluate(`[...document.querySelectorAll('[aria-label="Your conversations"] button')].find(button=>button.textContent.includes('General conversation')).click()`);
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')==='true'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')`),'true');

        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&silent-inbox-reads`});
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="renter-chat-booking-retry"]')?.getAttribute('aria-disabled')==='false'`);i++)await wait(25);
        assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope]')`),null,'No other chat replaces a silent selected rental read');
        for(const [testId,readyCopy,pendingCopy] of [
          ['renter-unread-retry','Retry unread count','Checking unread count…'],
          ['renter-chat-booking-retry','Retry rental chat','Checking rental chat…'],
        ]){
          const control=`document.querySelector('[data-testid="${testId}"]')`;
          const enabled=`${control}?.getAttribute('aria-disabled')==='false'`;
          for(let i=0;i<100&&!await client.evaluate(enabled);i++)await wait(25);
          assert.equal(await client.evaluate(`${control}?.textContent`),readyCopy);
          await client.evaluate(`(()=>{const button=${control};button.focus();button.click()})()`);
          for(let i=0;i<100&&!await client.evaluate(`${control}?.getAttribute('aria-disabled')==='true'`);i++)await wait(25);
          assert.equal(await client.evaluate(`document.activeElement?.textContent`),pendingCopy,'A silent retry has a focused checking state');
          await client.evaluate('document.activeElement.click()');
          for(let i=0;i<100&&!await client.evaluate(enabled);i++)await wait(25);
          assert.equal(await client.evaluate('document.activeElement?.textContent'),readyCopy,'After the retry deadline the same control returns to action');
          await client.evaluate('document.activeElement.click()');
        }
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-stage"]')`);i++)await wait(25);
        assert.deepEqual(await client.evaluate('window.__inboxReadAttempts'),{booking:[0,1,2],unread:[0,1,2]});
        assert.match(await client.evaluate('document.activeElement?.textContent'),/Sony FX3/,'Recovery still focuses the selected rental');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-chat-booking-retry"],[data-testid="renter-unread-retry"]')`),null);
      }
      console.log('PASS renter inbox retries thrown and silent booking/unread reads at 320px and 1280px.');return;
    }
    if(process.env.DBC_CHAT_DIRECTORY_READ_RETRY_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old&directory-read-fail`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-directory-read-retry"],[data-testid="chat-load-error"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-directory-read-retry"]')`),true);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-stage"]')?.textContent`),/verification approved/i);
        await client.evaluate(`(()=>{const retry=document.querySelector('[data-testid="renter-directory-read-retry"]');retry.focus();retry.click()})()`);
        for(let i=0;i<80&&await client.evaluate(`!!document.querySelector('[data-testid="renter-directory-read-retry"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-directory-read-retry"]')`),false);
        assert.match(await client.evaluate(`document.activeElement?.closest('[aria-label="Your conversations"]') ? document.activeElement.textContent : ""`), /Sony FX3/, 'Directory recovery focuses the selected rental instead of resetting keyboard position');
        assert.match(await client.evaluate(`document.querySelector('[aria-label="Your conversations"] [aria-current="true"]')?.innerText`),/Sony FX3/);
        await client.evaluate(`[...document.querySelectorAll('[aria-label="Your conversations"] button')].find(button=>button.textContent.includes('General conversation')).click()`);
        assert.equal(await client.evaluate(`document.querySelector('[data-renter-support]').getAttribute('data-renter-support')`),'true');
      }
      console.log('PASS renter directory read retry leaves selected chat and support available.');return;
    }
    if(process.env.DBC_RENTER_THREAD_IMAGE_FALLBACK_ONLY==='1'){
      const rail='[aria-label="Your conversations"]';
      for (const width of [320,390,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:620,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?keyboard-rail=${width}&missing-rail-photo`});
        const row=title=>`[...document.querySelectorAll('${rail} button')].find(item=>item.querySelector('strong')?.textContent.trim()===${JSON.stringify(title)})`;
        const missing=row("Tripod"), alternate=row("Recorder");
        for(let i=0;i<100&&!await client.evaluate(`!!(${missing})?.querySelector('[role="img"]')&&(${alternate})?.querySelector('img')?.naturalWidth>0`);i++)await wait(30);
        await client.evaluate(`(${missing})?.focus()`);
        await wait(100);
        const layout=await client.evaluate(`(()=>{
          const miss=${missing}, real=${alternate};
          const fallback=miss?.querySelector('[role="img"]'),photo=real?.querySelector('img');
          return {failed:!!fallback,hidden:!fallback?.parentElement?.parentElement?.getClientRects().length,decorative:fallback?.parentElement?.parentElement?.getAttribute('aria-hidden'),real:photo?.naturalWidth>0&&photo?.getClientRects().length===1,overflow:document.documentElement.scrollWidth>innerWidth};
        })()`);
        fs.writeFileSync(`/tmp/dbc-renter-thread-photo-fallback-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert.deepEqual(layout,{failed:true,hidden:true,decorative:"true",real:true,overflow:false},`A missing thumbnail releases room for the rental title and a catalogue alternate still displays at ${width}px`);
      }
      console.log("PASS renter conversation directory uses real alternate photos and gives missing-photo space to the title.");
      return;
    }
    if(process.env.DBC_RENTER_KEYBOARD_RAIL_ONLY==='1'){
      const rail='[aria-label="Your conversations"]';
      for (const width of [320,390,768,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:620,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?keyboard-rail=${width}`});
        for(let i=0;i<100&&!await client.evaluate(`location.search.includes('keyboard-rail=${width}')&&document.querySelectorAll('${rail} button').length===6`);i++)await wait(30);
        await client.evaluate(`document.querySelector('${rail} button').focus()`);
        for (const step of [1,2,3,4,5,4,3,2,1,0]) {
          const backwards=step===0||await client.evaluate(`[...document.querySelectorAll('${rail} button')].indexOf(document.activeElement)>${step}`);
          await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9,modifiers:backwards?8:0});
          await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9,modifiers:backwards?8:0});
          await wait(100);
          const layout=await client.evaluate(`(()=>{
            const rail=document.querySelector('${rail}'),active=document.activeElement,buttons=[...rail.querySelectorAll('button')],index=buttons.indexOf(active);
            const title=active.querySelector('strong'),box=title?.getBoundingClientRect();
            const visible=box&&[box.left+1,box.right-1].every(x=>active.contains(document.elementFromPoint(x,box.top+box.height/2)));
            return {index,visible:!!visible,title:title?.innerText,current:rail.querySelector('[aria-current=true]')?.querySelector('strong')?.innerText};
          })()`);
          if(step===4||!layout.visible)fs.writeFileSync(`/tmp/dbc-renter-keyboard-rail-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
          assert(layout.index===step&&layout.visible&&layout.current==="General conversation",`Keyboard focus stays visible without selecting a different thread at ${width}px: ${JSON.stringify(layout)}`);
        }
      }
      console.log("PASS renter conversation navigation exposes each keyboard-focused title.");
      return;
    }
    if(process.env.DBC_RENTER_SUPPORT_RAIL_ONLY==='1'){
      for (const width of [320,390,768,1280]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:700,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&support-rail-width=${width}`});
        const rail='[aria-label="Your conversations"]';
        const support=`[...document.querySelector(${JSON.stringify(rail)}).querySelectorAll('button')].find(button=>button.textContent.includes('General conversation'))`;
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(rail + ' button[aria-current="true"]')}) && !!document.querySelector('[data-testid="rental-stage"]')`);i++)await wait(25);
        await wait(450);
        fs.writeFileSync(`/tmp/dbc-renter-support-rail-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const layout = await client.evaluate(`(()=>{
          const rail=document.querySelector(${JSON.stringify(rail)}),support=${support},rental=rail.querySelector('button[aria-current="true"]');
          const panel=rail.getBoundingClientRect(),a=support.getBoundingClientRect(),b=rental.getBoundingClientRect();
          const label=support.querySelector('strong'),count=support.querySelector('[aria-label="1 unread message"]');
          const center=el=>{const r=el.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)};
          return {width:document.documentElement.scrollWidth,supportFits:a.left>=panel.left && a.right<=panel.right,labelFits:label.clientWidth>=label.scrollWidth,hasCount:count?.textContent==='1',rentalFits:b.left>=panel.left-1&&b.right<=panel.right+1,visible:support.contains(center(label))&&support.contains(center(count))&&rental.contains(center(rental.querySelector('strong'))),overlap:a.right>b.left+1&&a.bottom>b.top+1&&b.bottom>a.top+1,text:rental.textContent,heights:[a.height,b.height]};
        })()`);
        assert(layout.width<=width&&layout.supportFits&&layout.labelFits&&layout.hasCount&&layout.rentalFits&&layout.visible&&!layout.overlap&&layout.text.includes('Sony FX3 camera')&&layout.heights.every(height=>height>=44),`Support and the selected rental are visible and usable at ${width}px: ${JSON.stringify(layout)}`);
        if (width >= 769) {
          const handover = await client.evaluate(`(()=>{
            const section=document.querySelector('[data-testid="renter-handover-details"]');
            const controls=[section.querySelector('[data-testid="renter-handover-map-link"]'), section.querySelector('button[aria-label^="Copy "]'), section.querySelector('a[href^="tel:"]')];
            const boxes=controls.map(element=>element?.getBoundingClientRect());
            return {visible:controls.every((element,index)=>{const box=boxes[index];return box&&box.width>0&&box.height>=40&&element.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));}),overlap:boxes.some((box,index)=>boxes.slice(index+1).some(other=>box&&other&&box.left<other.right&&box.right>other.left&&box.top<other.bottom&&box.bottom>other.top))};
          })()`);
          assert(handover.visible&&!handover.overlap, `Desktop handover actions stay visible and distinct at ${width}px: ${JSON.stringify(handover)}`);
        }
        await client.evaluate(`${support}.click()`);
        for(let i=0;i<80&&await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')!=='true'`);i++)await wait(25);
        assert.equal(await client.evaluate(`${support}.getAttribute('aria-current')`),'true','Account support can be opened from the selected rental');
      }
      console.log('PASS renter account support and selected rental fit and work at 320px, 390px, 768px and 1280px.');return;
    }
    if(process.env.DBC_CHAT_DIRECT_LOADING_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&slow-directory=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope]')||document.body?.textContent.includes('Loading your conversations')`);i++)await wait(30);
        const first=await client.evaluate(`({rental:document.querySelector('[data-testid="rental-stage"]')?.textContent,selected:document.querySelector('[aria-label="Your conversations"] [aria-current="true"]')?.textContent})`);
        assert.match(first.rental??'',/verification approved/i,'An authorized direct rental opens even while the directory is loading');
        assert.match(first.selected??'',/sony fx3/i,'The current rental is shown in the directory while other entries load');
        await client.evaluate(`[...document.querySelectorAll('[aria-label="Your conversations"] button')].find(button=>button.textContent.includes('General conversation')).click()`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')==='true'`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')`),'true','Account support stays usable while the rental directory loads');
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&slow-directory=1&slow-target=1`});
        for(let i=0;i<100&&!await client.evaluate(`document.body?.textContent.includes('Loading your conversation…')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope]')`),null,'No booking chat renders before the selected booking read succeeds');
        await client.evaluate(`[...document.querySelectorAll('[aria-label="Your conversations"] button')].find(button=>button.textContent.includes('General conversation')).click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')`),'true');
        assert.equal(await client.evaluate(`!!document.querySelector('[data-conversation-scope]')`),true,'Renters can open account support while their direct rental is still being checked');

      }
      console.log('PASS renter deep link and account support while the directory is loading.');return;
    }
    if(process.env.DBC_CHAT_LINK_ONLY==='1'){
      for(const [width,height] of [[320,560],[390,844],[1280,844]]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&unavailable-link=1`});
        for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('isn’t available to this account')`);attempt++)await wait(50);
        const result=await client.evaluate(`(()=>{const status=document.querySelector('[role="status"]'),button=[...document.querySelectorAll('button')].find(item=>item.textContent.includes('Open account support')),box=status?.getBoundingClientRect();return {text:status?.innerText,width:document.documentElement.scrollWidth,box:box&&{left:box.left,right:box.right},button:!!button}})()`);
        assert.match(result.text,/isn’t available to this account/);assert.match(result.text,/checkout email/);assert(result.button&&result.width<=width&&result.box.left>=0&&result.box.right<=width,JSON.stringify(result));
        fs.writeFileSync(`/tmp/dbc-renter-link-unavailable-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`[...document.querySelectorAll('button')].find(item=>item.textContent.includes('Open account support')).focus()`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        for(let attempt=0;attempt<100&&!await client.evaluate(`!document.body.innerText.includes('isn’t available to this account')`);attempt++)await wait(50);
        assert.equal(await client.evaluate(`document.body.innerText.includes('isn’t available to this account')`),false,'Account support remains accessible');
        for(let attempt=0;attempt<20&&!await client.evaluate(`document.activeElement?.matches('[aria-label="Your conversations"] button[aria-current="true"]')`);attempt++)await wait(25);
        assert.match(await client.evaluate(`document.activeElement?.matches('[aria-label="Your conversations"] button[aria-current="true"]') ? document.activeElement.textContent : document.activeElement?.tagName`),/General conversation/,'Opening support transfers keyboard focus to the selected conversation');
        fs.writeFileSync(`/tmp/dbc-renter-support-recovery-focus-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));

        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&unavailable-link=1`});
        const switchButton=`[...document.querySelectorAll('button')].find(button=>/^(Switch account|Signing out…)$/.test(button.textContent))`;
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!(${switchButton})`);attempt++)await wait(50);
        assert(await client.evaluate(`(${switchButton})?.getBoundingClientRect().height>=44`),'The account switch is a touch-sized action on the unavailable card');
        await client.evaluate(`window.__signOutMode='fail';(${switchButton}).click()`);
        for(let attempt=0;attempt<80&&!await client.evaluate(`document.body.innerText.includes('Couldn’t sign out')`);attempt++)await wait(50);
        assert.match(await client.evaluate('document.body.innerText'),/Couldn’t sign out/);
        await client.evaluate(`window.__signOutMode='superseded';(${switchButton}).click()`);
        for(let attempt=0;attempt<80&&!await client.evaluate(`document.body.innerText.includes('kept your more recent sign-in')`);attempt++)await wait(50);
        assert.match(await client.evaluate('document.body.innerText'),/kept your more recent sign-in/);
        assert.match(await client.evaluate('location.search'),/unavailable-link=1/,'A newer sign-in is kept without redirecting the tab');
        await client.evaluate(`window.__signOutMode='pending';(${switchButton}).click()`);
        for(let attempt=0;attempt<80&&!await client.evaluate(`typeof window.__finishSignOut==='function'`);attempt++)await wait(50);
        assert.equal(await client.evaluate(`(${switchButton})?.disabled`),true,'The same account switch cannot run twice');
        await client.evaluate('window.__finishSignOut(true)');
        for(let attempt=0;attempt<80&&!await client.evaluate(`location.pathname==='/account' && location.hash==='#chat'`);attempt++)await wait(50);
        assert.equal(await client.evaluate('location.pathname+location.search+location.hash'),'/account?rental=booking-camera#chat','Switching accounts preserves only the exact requested rental, with no credential or arbitrary redirect');
      }
      console.log('PASS renter unavailable deep-link fallback and support keyboard focus at 320px, 390px and 1280px.');
      return;
    }
    if(process.env.DBC_EXPIRY_CARD_ONLY==='1'){
      for(const [width,issue] of [[320,'expires'],[1280,'expires'],[320,'unknown'],[1280,'unknown']]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&pickup-expiry=${issue}`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="pickup-expiry-audit"]')`);i++)await wait(50);
        await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>{if(message.dataset.messageId!=='pickup-expiry-audit')message.style.display='none'});document.querySelector('[data-message-id="pickup-expiry-audit"]').scrollIntoView({block:'center'})})()`);await wait(100);
        const data=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="pickup-expiry-audit"] [data-testid="verification-verified-card"]'),link=card?.querySelector('a'),heading=card?.querySelector('h4'),body=card?.querySelector('p:last-child'),cr=card?.getBoundingClientRect(),hr=heading?.getBoundingClientRect(),br=body?.getBoundingClientRect(),lr=link?.getBoundingClientRect();return{identity:document.querySelector('.site-head strong')?.textContent,route:location.pathname,font:getComputedStyle(document.body).fontFamily,text:card?.innerText,href:link?.getAttribute('href'),width:document.documentElement.scrollWidth,buttonHeight:lr?.height,inside:!!(cr&&hr&&br&&lr&&hr.bottom<=br.top+1&&br.bottom<=lr.top+1&&lr.left>=cr.left&&lr.right<=cr.right)}})()`);
        assert(data.identity==='DB CINEMA'&&data.route==='/'&&data.font.includes('Arial')&&data.text.includes('Verification needs attention')&&data.text.includes(issue==='unknown'?'cannot confirm the pickup time':'expires before pickup')&&data.text.includes('not confirmed')&&data.href==='/account/verification/booking-camera'&&data.width<=width&&data.buttonHeight>=44&&data.inside,`Synthetic pickup-expiry fixture at ${width}px: ${JSON.stringify(data)}`);
        const stage=await client.evaluate(`document.querySelector('[data-testid="rental-stage"]')?.innerText`);assert.equal(stage,issue==='expires'?'Verify again before pickup':'Pickup time needs review',`Header reflects ${issue} at ${width}px`);
        fs.writeFileSync(`/tmp/dbc-verification-pickup-${issue}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[data-testid="verification-pickup-attention-link"]').click()`);
        for(let i=0;i<50&&!await client.evaluate(`location.pathname==='/account/verification/booking-camera'`);i++)await wait(50);
        assert.equal(await client.evaluate('location.pathname'),'/account/verification/booking-camera','The action navigates to this rental’s verification route');
      }
      console.log('PASS pickup-expiry card synthetic chat fixture: 320px and 1280px; mocked backend, not the live application');
      return;
    }
    if(process.env.DBC_CANCELLATION_PROGRESS_ONLY==='1'){
      const {identifier} = await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`
        const schedule=window.setTimeout;
        window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?400:delay,...args);
      `});
      for(const width of [320,1440]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?cancel-progress=succeeded&cancel-progress-retry`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-cancellation-status-retry"]')`);i++)await wait(30);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-cancellation-status-retry"]')`),true,'Stalled settlement read is recoverable');
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Message"]')`),true);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-progress"]')?.innerText.includes('£45.00 refunded')??false`),false);
        if(width===320) fs.writeFileSync("/tmp/dbc-renter-cancellation-status-retry-320.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`window.__holdCancellationStatus=true;document.querySelector('[data-testid="renter-cancellation-status-retry"]').focus()`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        for(let i=0;i<80&& !await client.evaluate(`document.body.innerText.includes('Checking your cancellation status…')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.activeElement?.textContent.trim()`),'Checking cancellation status…','The original retry action keeps keyboard focus during the read');
        await client.evaluate(`window.__holdCancellationStatus=false`);
        for(let i=0;i<80&&!await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-progress"]')?.innerText.includes('£45.00 refunded')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-progress"]')?.innerText.includes('£45.00 refunded')`),true);
        assert.equal(await client.evaluate(`document.activeElement===document.querySelector('[data-testid="renter-cancellation-progress"] [role="status"]')`),true,'The exact settlement result receives focus after a keyboard retry');
        assert.equal(await client.evaluate(`window.__actions.filter(call=>call.ref.includes('Cancellation')).length`),0);
        for(const [status,label] of [['attention','reviewing your cancellation'],['processing','cancellation is processing'],['succeeded','£45.00 refunded to your original payment method']]){
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?cancel-progress=${status}`});
          for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-cancellation-progress"]')`);i++)await wait(30);
          const info=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="renter-cancellation-progress"]');return {text:card?.innerText??'',height:card?.querySelector('button')?.getBoundingClientRect().height,documentWidth:document.documentElement.scrollWidth}})()`);
          assert(info.text.includes(label)&&info.documentWidth<=width,JSON.stringify(info));
          assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-stage"]').textContent`),'Cancelled','Booking status stays separate from settlement progress');
          if(status==='attention'){
            assert(info.height>=44);
            assert.equal(await client.evaluate(`(()=>{document.querySelector('[data-testid="renter-cancellation-progress"] button').click();return document.activeElement?.tagName})()`),'TEXTAREA');
          }else assert.equal(info.height,undefined);
          if(status==='succeeded')assert.match(info.text,/£20\.00 account credit issued/);
        }
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?cancel-progress=split-pending`});
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-progress"]')?.innerText.includes('awaiting approval')`);i++)await wait(30);
        const partial = await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-progress"]')?.innerText??''`);
        assert.match(partial,/Rental cancelled[\s\S]*£45\.00 card refund awaiting approval[\s\S]*£7\.00 account credit issued[\s\S]*Card hold release is processing/);
        assert.doesNotMatch(partial,/refunded|Cancellation complete/);
        assert.equal(await client.evaluate('document.documentElement.scrollWidth'),width);
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?cancel-progress=succeeded&credit-offset=1`});
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-progress"]')?.innerText.includes('£13.00 applied')`);i++)await wait(30);
        const split = await client.evaluate(`document.querySelector('[data-testid="renter-cancellation-progress"]')?.innerText??''`);
        assert.match(split,/£45\.00 refunded/);
        assert.match(split,/Rental refund\s+£25\.00[\s\S]*Refundable security\s+£20\.00/);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="cancellation-receipt-breakdown"]')?.children.length`),4);
        assert.match(split,/£7\.00 account credit issued/);
        assert.match(split,/£13\.00 applied to a previous membership credit reversal/);
        assert.doesNotMatch(split,/£20\.00 account credit issued/);
      }
      await client.cmd("Page.removeScriptToEvaluateOnNewDocument",{identifier});
      console.log('PASS cancellation settlement stays visible in the selected renter conversation.');
      return;
    }
    if(process.env.DBC_CHAT_CART_EXPIRY_ONLY==='1'){
      for(const [width,variant] of [[320,'past'],[1280,'soon']]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&cart-expired=${variant}`});
        const card='[data-message-id="cart-link-audit"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(card)})`);i++)await wait(30);
        if(variant==='soon'){
          for(let i=0;i<30&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(card)}+' [data-testid="customer-checkout-cart-link"]')`);i++)await wait(25);
          assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(card)}+' [data-testid="customer-checkout-cart-link"]')`),true,'A valid dated basket link is initially usable');
        }
        for(let i=0;i<120&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(card)}+' [data-testid="chat-checkout-cart-expired"]')`);i++)await wait(30);
        const ended=await client.evaluate(`(()=>{const row=document.querySelector(${JSON.stringify(card)}),recovery=row.querySelector('[data-testid="chat-checkout-cart-expired"]');return{text:recovery?.textContent?.trim()??'',links:row.querySelectorAll('a[href^="/cart/quote/"]').length,image:!!row.querySelector('img')}})()`);
        assert.match(ended.text,/Kit link expired.*Message the team/i,'Expired checkout cards provide a recovery action before sending the renter to a dead link');
        assert.equal(ended.links,0);assert.equal(ended.image,true,'Existing photos remain visible as context');
        await client.evaluate(`document.querySelector(${JSON.stringify(card)}+' [data-testid="chat-checkout-cart-expired"] button').click()`);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message');
      }
      console.log('PASS dated quote links expire in place with a recovery action.');return;
    }
    if(process.env.DBC_CHAT_PAYLINK_RECOVERY_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
        const selector='[data-message-id="evil-paylink-link-audit"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(30);
        const unavailable=await client.evaluate(`(()=>{const row=document.querySelector(${JSON.stringify(selector)}),button=row.querySelector('button'),rect=button?.getBoundingClientRect();return{label:button?.textContent?.trim()??null,height:rect?.height??0,links:row.querySelectorAll('a').length}})()`);
        assert.equal(unavailable.label,'Message the team','A missing payment link gives renters a way to ask for a replacement');
        assert.equal(unavailable.links,0,'The unapproved payment destination is never a link');
        assert(unavailable.height>=44,'The recovery action has a usable touch target');
        await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Message"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(input,'I have a question about this payment.');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector(${JSON.stringify(selector)}+' button').click()})()`);
        const recovery=await client.evaluate(`({focused:document.activeElement?.getAttribute('aria-label'),draft:document.activeElement?.value,calls:window.__mutations.filter(entry=>/send/i.test(entry.ref)).length,validLinks:document.querySelectorAll('[data-message-id="paylink-link-audit"] a[href^="https://checkout.stripe.com/"]').length})`);
        assert.deepEqual(recovery,{focused:'Message',draft:'I have a question about this payment.',calls:0,validLinks:1});
        const label = id => client.evaluate(`document.querySelector('[data-message-id="${id}"] [data-testid="chat-paylink-button"]')?.textContent?.trim()`);
        assert.equal(await label('paylink-link-audit'), 'Review payment · £12.00');
        assert.equal(await label('legacy-paylink-link-audit'), 'Review payment', 'A historical payment link with no amount stays usable without inventing a charge');
      }
      console.log('PASS unavailable chat payment recovery at 320px and 1280px.');return;
    }
    if(process.env.DBC_EXTENSION_PAYMENT_RECOVERY_ONLY==='1'){
      const card='[data-message-id="extension-payment-link-audit"] [data-testid="extension-payment-chat-card"]';
      for (const [width, mode, label] of [[320,'extension-expired=1','Payment link expired'],[1440,'extension-status=missing','Status unavailable'],[320,'extension-quote-changed=1','Quote needs updating']]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&${mode}`});
        for(let i=0;i<100&&!await client.evaluate(`document.querySelector(${JSON.stringify(card)})?.innerText.includes(${JSON.stringify(label)})`);i++)await wait(30);
        const closed=await client.evaluate(`(()=>{const card=document.querySelector(${JSON.stringify(card)});return {text:card.innerText,width:document.documentElement.scrollWidth,buttons:[...card.querySelectorAll('button,a')].map(button=>button.textContent)}})()`);
        assert(closed.text.includes(label)&&closed.width<=width);
        assert.doesNotMatch(closed.text,/£|Proposed return/i);
        assert.deepEqual(closed.buttons,['Message the team']);
        if (mode==='extension-quote-changed=1') {
          assert.match(closed.text, /Your rental changed.*fresh extension quote before paying/);
          const previousRequest = await client.evaluate(`(() => {
            const request = document.querySelector('[data-testid="extension-request-chat-card"]');
            return { status:request?.querySelector('[data-testid="extension-request-status"]')?.textContent, copy:request?.innerText };
          })()`);
          assert.equal(previousRequest.status,'Quote needs updating');
          assert.doesNotMatch(previousRequest.copy,/£|Proposed return/i,'The request message also retires stale terms');
          assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-pay-link"],[data-testid="extension-payment-in-chat"]')`),false);
          await client.evaluate(`document.querySelector(${JSON.stringify(card)}).scrollIntoView({block:'center',behavior:'instant'})`);
          fs.writeFileSync(`/tmp/dbc-extension-stale-payment-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
        assert.equal(await client.evaluate(`(()=>{document.querySelector(${JSON.stringify(card)}).querySelector('button').click();return document.activeElement?.tagName})()`),'TEXTAREA');
      }
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&only-late=1&late-quote-changed=1`});
      const late='[data-testid="late-extension-offer"]';
      for(let i=0;i<100&&!await client.evaluate(`document.querySelector(${JSON.stringify(late)})?.innerText.includes('Quote needs updating')`);i++)await wait(30);
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(late)})?.querySelector('[data-testid="late-extension-accept"],[data-testid="late-extension-payment-link"]')===null`),true,'A stale late offer suppresses acceptance and payment');
      assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(late)})?.innerText`), /Quote needs updating[\s\S]*Message the team/);
      console.log('PASS expired and unavailable extension payment recovery on the renter route.');
      return;
    }
    if(process.env.DBC_RETURN_CARE_CONTACT_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
        const selector='[data-testid="return-care-team-reply"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(30);
        const fit=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="return-care-guidance-card"]');const button=card.querySelector(${JSON.stringify(selector)});card.scrollIntoView({block:'center',behavior:'instant'});return card.scrollWidth<=card.clientWidth+1&&button.getBoundingClientRect().height>=44&&card.querySelectorAll('header+div p svg').length===2})()`);
        assert(fit,'Return care fits the thread and keeps both illustrations and the touch target visible');
        fs.writeFileSync(`/tmp/dbc-return-care-polish-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`(()=>{const field=document.querySelector('[aria-label="Message"]'),setter=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setter.call(field,'I already have a note.');field.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector(${JSON.stringify(selector)}).click()})()`);
        for(let i=0;i<100&&!await client.evaluate(`document.activeElement?.getAttribute('aria-label')==='Message'`);i++)await wait(30);
        const first=await client.evaluate(`({draft:document.activeElement?.value??'',focus:document.activeElement?.getAttribute('aria-label'),sent:window.__mutations.some(call=>call.ref==='chat.send')})`);
        assert.match(first.draft,/I already have a note\.[\s\S]*I need help with damaged or missing gear in this rental\./,'The return-care action gives the renter a clear, editable request and keeps their existing draft');
        assert.equal(first.focus,'Message');assert.equal(first.sent,false,'No support request is submitted automatically');
        await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);await wait(100);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Message"]').value`),first.draft,'Clicking again does not duplicate the return concern in the draft');
      }
      console.log('PASS return-care contact prepares a scoped editable message at mobile and desktop widths.');return;
    }
    if(process.env.DBC_STALE_REMINDER_HISTORY_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
        const card='[data-message-id="stale-reminder-audit"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(card)})`);i++)await wait(30);
        const initial=await client.evaluate(`(()=>{const row=document.querySelector(${JSON.stringify(card)}),history=row.querySelector('details');return {copy:row.innerText,originalAvailable:history?.textContent.includes('10:00 London time')??false,expanded:history?.open??null}})()`);
        assert.match(initial.copy,/Check your pickup time/);
        assert.doesNotMatch(initial.copy,/10:00 London time|Please confirm your pickup plans/,'A superseded reminder does not continue to advertise its previous pickup or instructions');
        assert.equal(initial.originalAvailable,true);assert.equal(initial.expanded,false);
        await client.evaluate(`document.querySelector(${JSON.stringify(card)}+' summary').click()`);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(card)}).innerText`),/10:00 London time/,'The original reminder remains readable in its history');
        await client.evaluate(`document.querySelector(${JSON.stringify(card)}+' [data-testid="reminder-reply-button"]').click()`);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message');
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit&stale-midpoint`});
        const midpoint='[data-message-id="halfway-reminder-copy-audit"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(midpoint)}+' details')`);i++)await wait(30);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(midpoint)}+' details')?.open`),false);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(midpoint)}+' h4')?.textContent?.trim()`),'Earlier rental check-in');
        assert.doesNotMatch(await client.evaluate(`document.querySelector(${JSON.stringify(midpoint)}).innerText`), /How is everything going\?/, 'A past check-in does not ask a new question');
        assert.doesNotMatch(await client.evaluate(`document.querySelector(${JSON.stringify(midpoint)}).innerText`),/halfway through your scheduled rental period/i);
        await client.evaluate(`document.querySelector(${JSON.stringify(midpoint)}+' summary').click()`);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(midpoint)}).innerText`),/halfway through your scheduled rental period/i);

      }
      console.log('PASS stale reminders preserve history while keeping obsolete times and instructions collapsed.');return;
    }
    if(process.env.DBC_RETURN_CHECKLIST_KEYBOARD_ONLY==='1'){
      const card='[data-message-id="collection-reminder-copy-audit"]';
      for (const [width,height] of [[320,520],[390,680],[1280,844]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&checklist-width=${width}`});
        const check=`document.querySelector('${card} li input')`;
        for(let i=0;i<80&&!await client.evaluate(`!!(${check})`);i++)await wait(30);
        await client.evaluate(`{
          document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';
          document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(item=>{if(!item.matches('${card}'))item.style.display='none'});
          const listed=document.querySelector('${card} [data-testid="reminder-scheduled-items"]');
          listed.lastChild.textContent=' · 1× ProfessionalCameraZoomLensExtendedUnbrokenListingDescriptionAndOpticalModelNumber';
          const input=${check},label=input.closest('label'),pane=input.closest('[aria-label="Rental conversation"]');
          pane.scrollTop+=label.getBoundingClientRect().top-pane.getBoundingClientRect().top-(pane.clientHeight-label.clientHeight)/2;
          pane.dispatchEvent(new Event('scroll'));
          input.focus({preventScroll:true});
        }`);
        await wait(150);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:" ",code:"Space",text:" ",windowsVirtualKeyCode:32});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:" ",code:"Space",windowsVirtualKeyCode:32});
        await wait(320);
        const layout=await client.evaluate(`(()=>{
          const input=${check},label=input.closest('label'),glyph=label.querySelector('svg'),bounds=label.getBoundingClientRect();
          const pane=input.closest('[aria-label="Rental conversation"]'),outer=pane.getBoundingClientRect();
          const listed=document.querySelector('${card} [data-testid="reminder-scheduled-items"]');
          return {checked:input.checked,focused:document.activeElement===input,style:getComputedStyle(glyph).outlineStyle,mark:Number(getComputedStyle(glyph.querySelector('path')).opacity),hit:label.contains(document.elementFromPoint(bounds.left+bounds.width/2,bounds.top+bounds.height/2)),height:bounds.height,top:bounds.top,outerTop:outer.top,outerBottom:outer.bottom,itemsFit:listed.scrollWidth<=listed.clientWidth+1};
        })()`);
        fs.writeFileSync(`/tmp/dbc-renter-return-checklist-keyboard-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(layout.checked&&layout.focused&&layout.style!=="none"&&layout.mark===1&&layout.hit&&layout.height>=44,`Checking or focusing a return task is visible at ${width}px: ${JSON.stringify(layout)}`);
        assert(layout.itemsFit,`Long booked listing titles remain inside the scheduled reminder at ${width}px: ${JSON.stringify(layout)}`);
      }
      console.log("PASS renter return checklist shows checked and keyboard focus states.");
      return;
    }
    if(process.env.DBC_REMINDER_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="stale-reminder-audit"]')`);i++)await wait(50);
        const reminderCopy=await client.evaluate(`(()=>['stale-reminder-audit','delivery-reminder-copy-audit','halfway-reminder-copy-audit','return-reminder-copy-audit'].map(id=>{const message=document.querySelector('[data-message-id="'+id+'"]'),card=message?.querySelector('[data-testid="automated-rental-message-card"]'),title=card?.querySelector('h4')?.textContent.trim(),labels=[card?.querySelector('header p')?.textContent.trim(),card?.querySelector('[data-testid="reminder-timing"] span:last-child')?.textContent.trim()];return{id,title,labels,aperture:!!card?.querySelector('[data-testid="reminder-artwork"] [data-testid="chat-aperture-blades"]')}}))()`);
        assert.deepEqual(reminderCopy.map(({id,title,labels,aperture})=>({id,title,labels,aperture})),[
          {id:'stale-reminder-audit',title:'Check your pickup time',labels:['Pickup reminder','Check latest details'],aperture:true},
          {id:'delivery-reminder-copy-audit',title:'Your delivery is coming up',labels:['Delivery reminder','10:00 London time'],aperture:true},
          {id:'halfway-reminder-copy-audit',title:'How is everything going?',labels:['Mid-rental check-in',null],aperture:true},
          {id:'return-reminder-copy-audit',title:'Return checklist',labels:['Return reminder','18:00 London time'],aperture:true},
        ],'reminder tiles use the right pickup, delivery, halfway and return wording with the animated brand mark');
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="pickup-title-reminder-audit"] h4')?.textContent?.trim()`),'Your pickup is coming up','An item title cannot change the confirmed handover method');
        const earlierReturn='[data-message-id="return-reminder-copy-audit"]';
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(earlierReturn)}+' [data-testid="reminder-scheduled-items"]')?.textContent??''`),/Items · 1× Sony FX3 camera/);
        assert.doesNotMatch(await client.evaluate(`document.querySelector(${JSON.stringify(earlierReturn)}+' [data-testid="reminder-message-copy"]')?.textContent??''`),/Reminder: your scheduled return|London time/);
        await client.evaluate(`{const message=document.querySelector(${JSON.stringify(earlierReturn)}),pane=message.closest('[aria-label="Rental conversation"]');pane.scrollTop+=message.getBoundingClientRect().top-pane.getBoundingClientRect().top-6;pane.dispatchEvent(new Event('scroll'))}`);
        await wait(100);
        fs.writeFileSync(`/tmp/dbc-renter-earlier-return-reminder-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        const collection='[data-message-id="collection-reminder-copy-audit"]';
        const collectionCard=await client.evaluate(`(()=>{const card=document.querySelector(${JSON.stringify(collection)});const list=card.querySelector('[data-testid="rental-return-checklist"]');return{copy:card.innerText,checklist:list?.getAttribute('aria-label'),timing:card.querySelector('[data-testid="reminder-timing"] time')?.dateTime}})()`);
        assert.match(collectionCard.copy,/Courier collection checklist/);
        assert.match(collectionCard.copy,/Have the kit ready for the courier at the agreed collection address/);
        assert.doesNotMatch(collectionCard.copy,/Return to the agreed handover point/);
        assert.equal(collectionCard.checklist,'Courier collection checklist');
        assert.equal(collectionCard.timing,'18:00');
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="stale-confirmation-audit"]')?.innerText??''`),/Past booking update.*rental status may have changed/is,'A superseded booking confirmation is presented as history');
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-message-id="stale-confirmation-audit"]')?.innerText??''`),/Your booking is confirmed/,'Old confirmation metadata must not override a readiness block');
        await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>{if(message.dataset.messageId!=='stale-reminder-audit')message.style.display='none'});document.querySelector('[data-message-id="stale-reminder-audit"]').scrollIntoView({block:'center'})})()`);await wait(100);
        const data=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="stale-reminder-audit"]'),warning=card?.querySelector('[data-testid="reminder-history-warning"]'),r=warning?.getBoundingClientRect(),b=card?.getBoundingClientRect();return{identity:document.querySelector('.site-head strong')?.textContent,route:location.pathname,font:getComputedStyle(document.body).fontFamily,text:card?.innerText,width:document.documentElement.scrollWidth,warningWidth:warning?.scrollWidth,warningClient:warning?.clientWidth,inside:r&&b&&r.left>=b.left&&r.right<=b.right}})()`);
        assert(data.identity==='DB CINEMA'&&data.route==='/'&&data.font.includes('Arial')&&data.text.includes('Check latest details')&&data.text.includes('Details may have changed')&&data.text.includes('See original reminder')&&!data.text.includes('10:00 London time')&&data.width<=width&&data.warningWidth<=data.warningClient+1&&data.inside,`Synthetic reminder fixture at ${width}px: ${JSON.stringify(data)}`);
        fs.writeFileSync(`/tmp/dbc-reminder-warning-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit&stale-collection`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(collection)}+' [data-testid="reminder-history-warning"]')`);i++)await wait(30);
        const staleCollection=await client.evaluate(`(()=>{const card=document.querySelector(${JSON.stringify(collection)});return{copy:card.innerText,history:card.querySelector('details').textContent}})()`);
        assert.match(staleCollection.copy,/Check your collection time/);
        assert.doesNotMatch(staleCollection.copy,/18:00|Have the kit ready/);
        assert.match(staleCollection.history,/Courier collection: 18:00/);
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit&elapsed-delivery`});
        const elapsed='[data-message-id="delivery-reminder-copy-audit"]';
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(elapsed)}+' h4')`);i++)await wait(30);
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(elapsed)}).innerText`),/Check your delivery time/,'An elapsed delivery slot no longer appears as an upcoming delivery when viewing chat later');
        assert.doesNotMatch(await client.evaluate(`document.querySelector(${JSON.stringify(elapsed)}).innerText`),/Your delivery is coming up|10:00 London time/);
      }
      console.log('PASS reminder warning synthetic chat fixture: 320px and 1280px');
      return;
    }
    const checkRenterPrefill = async () => {
      await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'My existing draft');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await wait(100);
      assert.equal(await client.evaluate(`(()=>{const detail={blocked:false};window.dispatchEvent(new CustomEvent('dbc:check-unsaved-chat',{detail}));return detail.blocked})()`),true,'A real unsent renter draft blocks a notification-driven chat switch');
      await wait(50);
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:prefill-rental-message',{detail:{bookingId:'other-booking',text:'Wrong rental'}}))`);
      await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]').value`),'My existing draft','another booking cannot change this draft');
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:prefill-rental-message',{detail:{bookingId:'booking-camera',text:'Please check the alternative.'}}))`);
      await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]').value`),'My existing draft\n\nPlease check the alternative.','an alternative request preserves the existing draft');
      await client.evaluate(`(()=>{for(const text of ['Please check camera A.','Please check lens B.'])window.dispatchEvent(new CustomEvent('dbc:prefill-rental-message',{detail:{bookingId:'booking-camera',text}}))})()`);
      await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]').value`),'My existing draft\n\nPlease check the alternative.\n\nPlease check camera A.\n\nPlease check lens B.','Same-turn alternative requests preserve both additions and the original draft');
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:prefill-rental-message',{detail:{bookingId:'booking-camera',text:'Please check camera A.'}}))`);
      await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]').value`),'My existing draft\n\nPlease check the alternative.\n\nPlease check camera A.\n\nPlease check lens B.','Reopening a card that already contributed to the draft does not repeat the same text');
      await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'x'.repeat(1990));field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await wait(50);
      await client.evaluate(`document.activeElement?.blur()`);
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:prefill-rental-message',{detail:{bookingId:'booking-camera',text:'Please check the alternative.'}}))`);
      await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]').value`),'x'.repeat(1990),'an oversized addition never truncates the unsent draft');
      assert.match(await client.evaluate(`document.body.innerText`),/draft is too long/i);
      assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Message','An oversized draft moves focus to the composer so the renter can shorten it');
      await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    };
    if (process.env.DBC_SCHEDULE_REQUEST_CARD_ONLY === '1') {
      for (const width of [320,390,768,1280,1440]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?board06=schedule-request&width=${width}`});
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-schedule-request-card"]')`);attempt++)await wait(30);
        const cardState=await client.evaluate(`(() => {
          const card=document.querySelector('[data-message-id="valid-schedule-request"] [data-testid="rental-schedule-request-card"]');
          const legacy=document.querySelector('[data-message-id="legacy-schedule-request"]');
          if(!card||!legacy)return null;
          card.scrollIntoView({block:'center',behavior:'instant'});
          const closed=card.innerText;
          card.querySelector('summary').click();
          const delivery=[...document.querySelectorAll('[data-message-id^="delivery-request-"]')].map(row=>{
            const quote=row.querySelector('[data-testid="rental-schedule-request-card"]');
            return {title:quote?.querySelector('h4')?.innerText??null,service:quote?.querySelector('dd')?.innerText??null,copy:row.innerText,fit:!quote||quote.scrollWidth<=quote.clientWidth+1};
          });
          const finance=['cancel-no-credit','cancel-credit-choice','refund-request'].map(id=>{
            const quote=document.querySelector('[data-message-id="'+id+'"] [data-testid="rental-schedule-request-card"]');
            const progress=quote?.querySelector('[aria-label="Cancellation request progress"]');
            return {title:quote?.querySelector('h4')?.innerText,value:quote?.querySelector('dl > dd:last-child')?.innerText,copy:quote?.innerText,fit:quote&&quote.scrollWidth<=quote.clientWidth+1,
              steps:[...progress?.querySelectorAll('li')??[]].map(step=>step.lastChild?.textContent), current:progress?.querySelector('[aria-current="step"]')?.lastChild?.textContent??null};
          });
          return {closed,expanded:card.innerText,legacy:legacy.innerText,legacyCard:!!legacy.querySelector('[data-testid="rental-schedule-request-card"]'),delivery,finance,fits:card.scrollWidth<=card.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth};
        })()`);
        assert(cardState?.fits,`Schedule request fits at ${width}px`);
        assert.match(cardState.closed,/19:00 London time/);
        assert.doesNotMatch(cardState.closed,/Please return the kit after the shoot/);
        assert.match(cardState.expanded,/Please return the kit after the shoot/);
        assert.match(cardState.legacy,/Please discuss dates from my earlier request/);
        assert.equal(cardState.legacyCard,false);
        assert.deepEqual(cardState.delivery.map(row=>row.service),["One-way delivery · return in person","Delivery and courier collection","Courier collection for your return",null]);
        assert.equal(cardState.delivery[2].title,"Collection quote requested");
        assert.ok(cardState.delivery.every(row=>row.fit));
        assert.match(cardState.delivery[2].copy,/Your current handover stays in place/);
        assert.doesNotMatch(cardState.delivery[2].copy,/will send a quote/, 'Receipt does not promise that staff will approve or send a quote');
        assert.match(cardState.delivery[1].copy,/Declined.*See why/s);
        const declinedDeliveryFocus = await client.evaluate(`(() => {
          document.querySelector('[data-message-id="delivery-request-round_trip"] button')?.click();
          return document.activeElement?.closest('[data-message-id]')?.dataset.messageId;
        })()`);
        assert.equal(declinedDeliveryFocus,"declined-delivery-decision", `The received tile links to its exact same-kind decision at ${width}px`);
        assert.match(cardState.delivery[3].copy,/Please check courier options/);
        assert.deepEqual(cardState.finance.map(row=>row.value),["No refund or credit under your terms","Account credit","Sent to the team"]);
        assert.deepEqual(cardState.finance.map(row=>[row.current,row.steps]),[
          ["Request received",["Request received","Team review","Outcome"]],
          ["Decision posted",["Request received","Team review","Decision posted"]],
          [null,[]],
        ],'Only a scoped decision advances the cancellation receipt. A refund request does not show cancellation steps.');
        assert.ok(cardState.finance.every(row=>row.fit));
        assert.match(cardState.finance[2].copy,/If a refund is approved/);
        assert.doesNotMatch(cardState.finance[1].copy,/Check the latest update/);
        assert.match(cardState.finance[1].copy,/See the team’s decision/);
        for(const [suffix,selector] of [['pending','cancel-no-credit'],['decision','cancel-credit-choice']]){
          await client.evaluate(`document.querySelector('[data-message-id="${selector}"]').scrollIntoView({block:'center',behavior:'instant'})`);
          fs.writeFileSync(`/tmp/dbc-chat-cancellation-receipt-${suffix}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
        const focusedDecision = await client.evaluate(`(() => {
          document.querySelector('[data-message-id="cancel-credit-choice"] button').click();
          return document.activeElement?.closest('[data-message-id]')?.dataset.messageId;
        })()`);
        assert.equal(focusedDecision,"matching-cancel-decision",`The request links to its decision and skips another request at ${width}px`);
        const appliedDate = await client.evaluate(`(() => {
          const button=document.querySelector('[data-message-id="applied-date-request"] button');
          button?.click();
          return {label:button?.innerText, focused:document.activeElement?.closest('[data-message-id]')?.dataset.messageId};
        })()`);
        assert.match(appliedDate.label,/See updated dates/);
        assert.equal(appliedDate.focused,"applied-date-confirmation",`The live applied schedule supersedes an earlier date decision at ${width}px`);
        const appliedHandover = await client.evaluate(`(() => {
          const button=document.querySelector('[data-message-id="valid-schedule-request"] button');
          button?.click();
          return {label:button?.innerText,focused:document.activeElement?.closest('[data-message-id]')?.dataset.messageId};
        })()`);
        assert.match(appliedHandover.label,/See the applied time change/);
        assert.equal(appliedHandover.focused,"valid-schedule-applied",`The receipt wins over an earlier time decision at ${width}px`);
        if(width===390) {
          await client.evaluate(`document.querySelector('[data-message-id="delivery-request-collection_only"]').scrollIntoView({block:'center',behavior:'instant'})`);
          fs.writeFileSync('/tmp/dbc-renter-delivery-request-chat-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          await client.evaluate(`document.querySelector('[data-message-id="delivery-request-round_trip"]').scrollIntoView({block:'center',behavior:'instant'})`);
          fs.writeFileSync('/tmp/dbc-renter-delivery-declined-request-chat-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          await client.evaluate(`document.querySelector('[data-message-id="refund-request"]').scrollIntoView({block:'center',behavior:'instant'})`);
          fs.writeFileSync('/tmp/dbc-renter-refund-request-chat-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
      }
      console.log('PASS actual renter conversation shows structured time and delivery requests and preserves older unstructured requests at five widths.');
      return;
    }
    if (process.env.DBC_RENTER_PREFILL_ONLY === '1') {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1`});
      for(let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')`);attempt++)await wait(30);
      await checkRenterPrefill();
      const requestText = "Could you check whether the Sony lens can be added to my rental?";
      const draftKey = "dbc-chat-draft-v1:renter:synthetic-renter-account:booking-camera";
      const requestKey = "dbc-gaffer-addon-draft-v1:synthetic-renter-account:booking-camera";
      const existing = `My notes for this rental.\n\n${requestText}`;
      await client.evaluate(`(() => {
        sessionStorage.setItem(${JSON.stringify(draftKey)}, ${JSON.stringify(existing)});
        sessionStorage.setItem(${JSON.stringify(requestKey)}, JSON.stringify({version:1,accountId:'synthetic-renter-account',bookingId:'booking-camera',createdAt:Date.now(),text:${JSON.stringify(requestText)}}));
      })()`);
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&addon-reopen=1`});
      const composer = `document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')`;
      for(let attempt=0;attempt<80&&!await client.evaluate(`location.search.includes('addon-reopen')&& (${composer})?.value.includes('My notes') && !sessionStorage.getItem(${JSON.stringify(requestKey)}) && document.activeElement===(${composer})`);attempt++)await wait(30);
      assert.deepEqual(await client.evaluate(`({text:(${composer})?.value,focused:document.activeElement===(${composer}),sends:window.__mutations.filter(item=>item.ref==='chat.send').length})`),
        {text:existing,focused:true,sends:0},'Reopening the same Gaffer request preserves existing text and focuses one editable copy without sending');
      await client.evaluate(`(() => {
        sessionStorage.setItem(${JSON.stringify(draftKey)}, 'x'.repeat(1995));
        sessionStorage.setItem(${JSON.stringify(requestKey)}, JSON.stringify({version:1,accountId:'synthetic-renter-account',bookingId:'booking-camera',createdAt:Date.now(),text:${JSON.stringify(requestText)}}));
      })()`);
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&addon-full=1`});
      const insert = `document.querySelector('[data-testid="gaffer-request-waiting"] button')`;
      for(let attempt=0;attempt<80&&!await client.evaluate(`!!(${insert})`);attempt++)await wait(30);
      assert.deepEqual(await client.evaluate(`({disabled:(${insert})?.disabled,length:(${composer})?.value.length,pending:!!sessionStorage.getItem(${JSON.stringify(requestKey)})})`),
        {disabled:true,length:1995,pending:true},'A full draft keeps both the existing message and the unresolved equipment request');
      await client.evaluate(`(() => {const input=${composer};Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'My shorter notes.');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.equal(await client.evaluate(`(${insert})?.disabled`),false);
      await client.evaluate(`(${insert}).click()`);
      assert.deepEqual(await client.evaluate(`({text:(${composer})?.value,focused:document.activeElement===(${composer}),pending:sessionStorage.getItem(${JSON.stringify(requestKey)}),sends:window.__mutations.filter(item=>item.ref==='chat.send').length})`),
        {text:`My shorter notes.\n\n${requestText}`,focused:true,pending:null,sends:0},'The renter can insert the request once after shortening the draft');
      console.log('PASS renter chat prefill preserves the draft, avoids duplicate prompts, and focuses the composer for recovery.');
      return;
    }
    for (const width of [390, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:width<768});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?more-rentals=1`});
      for(let i=0;i<100&&!await client.evaluate(`location.search.includes('more-rentals=1')&&!!document.querySelector('[aria-label="Your conversations"] button')&&[...document.querySelectorAll('button')].some(button=>button.textContent.includes('Older rental conversations'))`);i++)await wait(50);
      assert(await client.evaluate(`location.search.includes('more-rentals=1')&&!!document.querySelector('[aria-label="Your conversations"] button')&&[...document.querySelectorAll('button')].some(button=>button.textContent.includes('Older rental conversations'))`), 'The current page must finish rendering its conversation directory before the keyboard check');
      await wait(500);
      if (!await client.evaluate(`!!document.querySelector('[aria-label="Your conversations"] button:last-of-type')`)) {
        fs.writeFileSync(`/tmp/dbc-renter-directory-missing-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        throw Error(`The conversation directory disappeared after loading: ${await client.evaluate(`JSON.stringify({url:location.href,text:document.body.innerText.slice(0,1200)})`)}`);
      }
      await client.evaluate(`document.querySelector('[aria-label="Your conversations"] button:last-of-type').focus()`);
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8});
      await wait(500);
      const more=await client.evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(item=>item.textContent.includes('Older rental conversations')),rect=button.getBoundingClientRect(),rail=button.parentElement.getBoundingClientRect();return{height:rect.height,focused:document.activeElement===button,outline:getComputedStyle(button).outlineStyle,visible:rect.left>=rail.left-1&&rect.right<=rail.right+1,rect:rect.toJSON(),rail:rail.toJSON(),scroll:button.parentElement.scrollLeft}})()`);
      assert(more.height>=44&&more.focused&&more.visible&&more.outline!=='none',`Older conversations button is fully visible and touch and keyboard usable at ${width}px: ${JSON.stringify(more)}`);
      fs.writeFileSync(`/tmp/dbc-older-conversations-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      assert.equal(await client.evaluate('window.__loadMoreCount'),30,'Older conversations invokes the actual pagination action');
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?direct-old=1`});
      for(let i=0;i<100&&!await client.evaluate(`new URLSearchParams(location.search).has('direct-old')&&!!document.querySelector('[aria-label="Your conversations"] [aria-current="true"]')`);i++)await wait(50);
      const pinned=await client.evaluate(`(()=>({selected:[...document.querySelectorAll('[aria-label="Your conversations"] [aria-current="true"]')].map(button=>button.innerText),width:document.documentElement.scrollWidth}))()`);
      await client.evaluate(`document.querySelector('[aria-label="Your conversations"] button').click()`);await wait(100);
      assert.match(await client.evaluate(`document.querySelector('[aria-label="Your conversations"] [aria-current="true"]')?.innerText`),/General conversation/);
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-chat',{detail:{bookingId:'booking-camera'}}))`);await wait(100);
      assert.match(await client.evaluate(`document.querySelector('[aria-label="Your conversations"] [aria-current="true"]')?.innerText`),/Sony FX3 camera/,'A repeated focus on the same URL reselects the requested rental after the user switched chats');
      if(pinned.selected.length!==1)fs.writeFileSync(`/tmp/dbc-directory-selection-failure-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      assert.equal(pinned.selected.length,1,`Exactly one directory conversation is selected at ${width}px`);
      assert(pinned.selected[0].includes('Sony FX3 camera')&&pinned.width<=width,`A directly opened older rental is visible and selected without overflow at ${width}px: ${JSON.stringify(pinned)}`);
      if (width === 390) await checkRenterPrefill();
      fs.writeFileSync(`/tmp/dbc-renter-direct-old-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    }
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    const addonDraftKey='dbc-gaffer-addon-draft-v1:synthetic-renter-account:booking-camera';
    const addonDraftText='Could you check whether Sony 24–70mm lens can be added to my rental for 2030-01-02 to 2030-01-04, with pickup at 09:00 and return at 17:00? Please confirm this still matches my current rental, is available, and let me know the added price before anything changes. I understand this is only a request.';
    await client.evaluate(`sessionStorage.setItem(${JSON.stringify(addonDraftKey)},JSON.stringify({version:1,accountId:'synthetic-renter-account',bookingId:'booking-camera',createdAt:Date.now(),text:${JSON.stringify(addonDraftText)}}))`);
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')`);i++)await wait(50);
    await wait(150);
    const addonPrefill=await client.evaluate(`(()=>({text:document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')?.value,pending:sessionStorage.getItem(${JSON.stringify(addonDraftKey)}),sends:window.__mutations.filter(item=>item.ref==='chat.send').length}))()`);
    assert.deepEqual(addonPrefill,{text:addonDraftText,pending:null,sends:0},'Gaffer item/date/time context becomes a one-time editable draft in the exact rental chat and is never sent automatically');
    await client.evaluate(`sessionStorage.removeItem('dbc-chat-draft-v1:renter:synthetic-renter-account:booking-camera');sessionStorage.setItem('dbc-gaffer-addon-draft-v1:other-account:booking-camera',JSON.stringify({version:1,accountId:'other-account',bookingId:'booking-camera',createdAt:Date.now(),text:'Private request for another renter'}))`);
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')`);i++)await wait(50);
    await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')?.value`),'','a draft scoped to another account never appears in this renter conversation');
    await client.evaluate(`sessionStorage.removeItem('dbc-gaffer-addon-draft-v1:other-account:booking-camera')`);
    for (const [width,height] of [[320,640],[320,667],[390,844],[430,932],[768,900],[1280,900],[1440,900]]) {
      await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<768});
      await client.evaluate(`try{localStorage.clear()}catch{}`);
      if(width===390){
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?without-first-answer`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope]')`);i++)await wait(50);
        await wait(200);
        const beforeAnswer=await client.evaluate(`(()=>({invite:!!document.querySelector('[aria-label="Chat notifications"]'),messages:[...document.querySelectorAll('[data-message-id]')].map(message=>message.getAttribute('data-message-id'))}))()`);
        assert.deepEqual(beforeAnswer,{invite:false,messages:['renter-message']},`The notification invitation stays absent until the first Gaffer answer exists: ${JSON.stringify(beforeAnswer)}`);
      }
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope]')`);i++)await wait(50);
      await wait(250);
      if(width===320){
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?rental-locked=1&renter-action=extension`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action"]')`);i++)await wait(50);
        const lockedExtensionAction=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-renter-action"]');return{hasAction:!!card?.querySelector('[data-testid="gaffer-renter-action-open"]'),message:card?.textContent.includes('This request is currently unavailable'),sent:window.__mutations.some(call=>call.ref==='rentalExtensions.request')};})()`);
        assert.deepEqual(lockedExtensionAction,{hasAction:false,message:true,sent:false},'An open rental operation leaves the old extension card visible and unavailable without a dead-end button');
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope]')`);i++)await wait(50);
        await wait(250);
      }
      const general=await client.evaluate(`(()=>{const pane=document.querySelector('[data-conversation-scope]'),composer=pane?.querySelector('footer'),messages=pane?.querySelector('[aria-label="Rental conversation"]'),inbox=document.querySelector('[data-renter-support]'),directory=inbox?.querySelector('[aria-label="Your conversations"]'),main=pane?.querySelector('[class*="RentalConversation_main"]'),c=composer?.getBoundingClientRect(),m=messages?.getBoundingClientRect(),first=messages?.querySelector('[data-message-id]'),f=first?.getBoundingClientRect(),header=pane?.querySelector('header')?.getBoundingClientRect(),ask=pane?.querySelector('[data-testid="rental-gaffer-gear-help"]'),a=ask?.getBoundingClientRect(),handover=pane?.querySelector('[data-testid="renter-handover-details"]'),rect=element=>{const r=element?.getBoundingClientRect();return r&&{top:r.top,bottom:r.bottom,height:r.height}},style=element=>{if(!element)return null;const s=getComputedStyle(element);return{height:s.height,minHeight:s.minHeight,flex:s.flex,flexBasis:s.flexBasis,marginTop:s.marginTop,marginBottom:s.marginBottom,paddingTop:s.paddingTop,paddingBottom:s.paddingBottom,boxSizing:s.boxSizing}};return{width:innerWidth,viewport:innerHeight,visualViewportHeight:visualViewport?.height,windowScrollY:window.scrollY,documentWidth:document.documentElement.scrollWidth,conversationWidth:pane?.getBoundingClientRect().width,conversation:rect(pane),conversationStyle:style(pane),composer:rect(composer),composerStyle:style(composer),composerBottom:c?.bottom,messages:rect(messages),messagesStyle:style(messages),messagesHeight:m?.height,messagesTop:m?.top,messageScrollTop:messages?.scrollTop,firstMessageTop:f?.top,firstMessageBottom:f?.bottom,firstMessageVisible:!!m&&!!f&&f.top>=m.top-1,askGafferInHeader:!!a&&!!header&&a.top>=header.top&&a.bottom<=header.bottom,hasNotification:!!pane?.querySelector('[aria-label="Chat notifications"]'),hasAttachmentButton:!!pane?.querySelector('[data-testid="chat-attachment-button"]'),hasDefaultHumanHandoff:!!pane?.querySelector('[data-testid="human-handoff-offer"]'),handover:{visible:!!handover,addressText:handover?.innerText??'',maps:[...(handover?.querySelectorAll('[data-testid="renter-handover-map-link"],[data-testid="renter-handover-return-map-link"]')??[])].map(link=>({href:link.href,label:link.getAttribute('aria-label'),height:link.getBoundingClientRect().height}))},inboxClass:inbox?.className,inboxData:inbox?.getAttribute('data-renter-support'),inboxDisplay:inbox?getComputedStyle(inbox).display:null,inbox:rect(inbox),inboxStyle:style(inbox),directory:rect(directory),directoryStyle:style(directory),inboxHeight:inbox?.getBoundingClientRect().height,rootHeight:document.querySelector('.renter-page')?.getBoundingClientRect().height,main:rect(main),mainHeight:document.querySelector('main')?.getBoundingClientRect().height}})()`);
      if(general.composerBottom>height+1)fs.writeFileSync(`/tmp/dbc-renter-audit-${width}x${height}-composer-overflow.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      assert(general&&general.documentWidth<=width,`Pass 1 general chat fits at ${width}px: ${JSON.stringify(general)}`);
      const composerFontSize=await client.evaluate(`parseFloat(getComputedStyle(document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')).fontSize)`);
      assert(composerFontSize>=16,`The message composer stays at least 16px at ${width}px so iOS Safari does not zoom on focus; got ${composerFontSize}px`);
      const composerHint=await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');return {placeholder:field.placeholder,clientHeight:field.clientHeight,scrollHeight:field.scrollHeight}})()`);
      assert(composerHint.placeholder==='Message…'&&(width>360||composerHint.scrollHeight<=composerHint.clientHeight+1),`The composer hint fits without clipping at ${width}px: ${JSON.stringify(composerHint)}`);
      assert(general.composerBottom<=height&&general.messagesHeight>80,`Pass 1 general chat keeps a usable message area and docked composer at ${width}px: ${JSON.stringify(general)}`);
      assert.equal(await client.evaluate('getComputedStyle(document.getElementById("renter-chat")).animationName'), "none", "Account Messages does not translate its docked composer below the viewport on entry");
      assert(general.hasNotification,`Pass 1 first Gaffer answer gets an immediate chat-alert prompt even when history has older pages at ${width}px`);
      assert(general.hasAttachmentButton,`Pass 1 attachment control appears after the authenticated scanner-readiness check succeeds at ${width}px`);
      const attachmentAction=await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Choose a supported chat image or TXT file"]'),button=document.querySelector('[data-testid="chat-attachment-button"]');let opened=false;input.addEventListener('click',event=>{opened=true;event.preventDefault()},{once:true});button.click();return {tabIndex:input.tabIndex,hidden:input.getAttribute('aria-hidden'),opened}})()`);
      assert(attachmentAction.tabIndex===-1&&attachmentAction.hidden==='true'&&attachmentAction.opened,`Attachment has one accessible keyboard action and still opens the file picker at ${width}px: ${JSON.stringify(attachmentAction)}`);
      if (width === 390) {
        await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Choose a supported chat image or TXT file"]');const transfer=new DataTransfer();transfer.items.add(new File(['synthetic phone image'],'photo.heic',{type:'image/heic'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-option"]')`);attempt++)await wait(50);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-option"]')`),true,'A selected phone photo enters the real attachment preparation flow');
        assert.equal(await client.evaluate(`(()=>{const detail={blocked:false};window.dispatchEvent(new CustomEvent('dbc:check-unsaved-chat',{detail}));return detail.blocked})()`),true,'A selected unsent file blocks notification-driven chat switching');
        await client.evaluate(`Array.from(document.querySelectorAll('[aria-label="Your conversations"] button')).find(button=>button.textContent.includes('Sony FX3 camera')).click()`);
        await wait(100);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-option"]')`),true,'Changing conversations cannot discard an unprepared attachment');
        assert.match(await client.evaluate(`document.querySelector('[data-testid="chat-switch-blocked"]')?.textContent||''`),/finish or cancel your upload/i,'The renter sees why switching is blocked');
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-chat',{detail:{bookingId:'booking-camera'}}))`);
        await wait(100);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-option"]')`),true,'A programmatic chat-open event cannot discard an unprepared attachment');
        await client.evaluate(`window.__setFocus('booking-camera')`);
        await wait(100);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-option"]')`),true,'A changed focus prop cannot discard an unprepared attachment');
        assert.equal(await client.evaluate(`(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented})()`),true,'Leaving the page requests the browser’s unsaved-upload confirmation');
        fs.writeFileSync('/tmp/dbc-renter-attachment-switch-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[aria-label="Cancel phone photo"]').click()`);
        for(let attempt=0;attempt<100&&await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-option"]')`);attempt++)await wait(50);
        assert.equal(await client.evaluate(`(()=>{const detail={blocked:false};window.dispatchEvent(new CustomEvent('dbc:check-unsaved-chat',{detail}));return detail.blocked})()`),false,'Discarding the selected photo permits switching when no draft or send remains');
        assert.equal(await client.evaluate(`(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented})()`),false,'The unload warning is removed when the pending photo is cancelled');
        await client.evaluate(`(()=>{const originalDigest=crypto.subtle.digest.bind(crypto.subtle),originalBitmap=window.createImageBitmap,originalFetch=window.fetch;window.__preparedUpload=null;Object.defineProperty(crypto.subtle,'digest',{configurable:true,value:async(...args)=>{Object.defineProperty(crypto.subtle,'digest',{configurable:true,value:originalDigest});throw Error('Synthetic hash interruption')}});window.createImageBitmap=async()=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;canvas.close=()=>{};return canvas};window.fetch=async(url,options)=>{if(options?.method==='POST'&&String(url).includes('chat-attachment')){window.__preparedUpload={type:options.body.type,name:options.body.name};window.createImageBitmap=originalBitmap;window.fetch=originalFetch;return Response.json({ok:true})}return originalFetch(url,options)};const input=document.querySelector('[aria-label="Choose a supported chat image or TXT file"]'),transfer=new DataTransfer();transfer.items.add(new File(['synthetic phone image'],'retry.heic',{type:'image/heic'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        await client.evaluate(`document.querySelector('[data-testid="phone-photo-send"]').click()`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`);attempt++)await wait(50);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`),true,'An interrupted source hash offers a retry');
        await client.evaluate(`document.querySelector('[data-testid="chat-attachment-retry"]').click()`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`!!window.__preparedUpload`);attempt++)await wait(50);
        assert.deepEqual(await client.evaluate(`window.__preparedUpload`),{type:'image/png',name:'retry-converted.png'},'Retry converts a phone photo when the first attempt failed before preparation');
        await client.evaluate(`Array.from(document.querySelectorAll('[aria-label="Your conversations"] button')).find(button=>button.textContent.includes('Sony FX3 camera')).click()`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')==='false'`);attempt++)await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')`),'false','The rental opens after the attachment is cancelled');
        await client.evaluate(`Array.from(document.querySelectorAll('[aria-label="Your conversations"] button')).find(button=>button.textContent.includes('General conversation')).click()`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')==='true'`);attempt++)await wait(50);
        await client.evaluate(`(()=>{const input=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Please keep this draft');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        await wait(100);
        await client.evaluate(`Array.from(document.querySelectorAll('[aria-label="Your conversations"] button')).find(button=>button.textContent.includes('Sony FX3 camera')).click()`);
        for(let attempt=0;attempt<100&&await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')!=='false'`);attempt++)await wait(50);
        await client.evaluate(`Array.from(document.querySelectorAll('[aria-label="Your conversations"] button')).find(button=>button.textContent.includes('General conversation')).click()`);
        for(let attempt=0;attempt<100&&await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')!=='true'`);attempt++)await wait(50);
        for(let attempt=0;attempt<100&&await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')?.value!=='Please keep this draft'`);attempt++)await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')?.value`),'Please keep this draft','Text drafts remain available after switching conversations');
        await client.evaluate(`(()=>{const input=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      }
      assert.equal(general.hasDefaultHumanHandoff,false,`Pass 1 does not show a human-request control by default at ${width}px`);
      assert(!general.handover.visible&&general.handover.maps.length===0,`Account-support chat does not inherit private pickup details from a rental at ${width}px`);
      assert(general.firstMessageVisible,`Pass 1 keeps the opening renter message entirely below the header at ${width}x${height}: ${JSON.stringify(general)}`);
      assert(general.askGafferInHeader,`Pass 1 places the Gaffer shortcut in the chat header, clear of the message thread at ${width}x${height}: ${JSON.stringify(general)}`);
      if(width<=767){
        const targets=await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="rental-gaffer-gear-help"],[data-testid="renter-notification-settings"],[data-testid="chat-attachment-button"]')].map(element=>{const rect=element.getBoundingClientRect();return {name:element.dataset.testid,width:rect.width,height:rect.height,left:rect.left,right:rect.right}}))()`);
        assert(targets.length>=2&&targets.every(target=>target.width>=43.99&&target.height>=43.99&&target.left>=0&&target.right<=width),`Chat header and attachment actions have visible 44px touch targets at ${width}px: ${JSON.stringify(targets)}`);
      }
      await client.evaluate(`document.querySelector('[data-testid="rental-gaffer-gear-help"]').click()`);
      const gafferHandoff=await client.evaluate(`({prompt:window.__gafferOpen?.prompt,bookingId:window.__gafferOpen?.bookingId})`);
      assert(gafferHandoff?.prompt?.includes('account support chat'),`Pass 1 Gaffer header shortcut opens the account-aware prompt at ${width}x${height}: ${JSON.stringify(gafferHandoff)}`);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Chat notifications"]').previousElementSibling?.getAttribute('data-message-id')`),"gaffer-reply",`Pass 1 notification prompt follows Gaffer's answer at ${width}px`);
      const alertButtons=await client.evaluate(`(()=>[...document.querySelectorAll('[aria-label="Chat notifications"] button')].map(button=>({text:button.textContent.trim(),width:button.getBoundingClientRect().width,height:button.getBoundingClientRect().height,minHeight:getComputedStyle(button).minHeight})))()`);
      if(width===320&&height===640)console.log(`Pass 1 alert target measurements: ${JSON.stringify(alertButtons)}`);
      assert(alertButtons.length===2&&alertButtons.every(button=>button.height>=44),`Pass 1 alert controls meet the 44px touch size at ${width}px: ${JSON.stringify(alertButtons)}`);
      fs.writeFileSync(`/tmp/dbc-renter-audit-${width}x${height}-pass1-general.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));

      if(width===390){await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Please keep this draft while chat reconnects.');field.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(100);const draftState=await client.evaluate(`(()=>({value:document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')?.value,stored:Object.keys(sessionStorage).map(key=>[key,sessionStorage.getItem(key)])}))()`);assert(draftState.value==='Please keep this draft while chat reconnects.'&&draftState.stored.some(([key,value])=>key.endsWith(':support')&&value===draftState.value),`Support draft is isolated and saved in tab-scoped storage before a chat reload: ${JSON.stringify(draftState)}`);}
      await client.evaluate(`document.querySelector('[aria-label="Your conversations"] button:not([aria-current="true"])').click()`); await wait(width===390?120:420);
      if(width===390){
        await client.evaluate(`(()=>{const original=window.__query;window.__failGeneralChat=true;window.__query=(ref,args)=>{window.__lastChatQuery={ref,args,fail:window.__failGeneralChat};if(window.__failGeneralChat&&ref==='rentalChat.messages'&&!args?.bookingId)throw Error('synthetic general chat read failure');return original(ref,args)};document.querySelector('[aria-label="Your conversations"] button:not([aria-current="true"])').click();})()`); await wait(120);
        const failedChat=await client.evaluate(`(()=>{const alert=document.querySelector('[data-testid="chat-load-error"]');return{inline:!!alert,copy:alert?.innerText??'',contactHref:alert?.querySelector('[data-testid="chat-contact-fallback"]')?.getAttribute('href'),globalError:document.body.innerText.includes('Something went wrong'),selected:document.querySelector('[aria-label="Your conversations"] button[aria-current="true"]')?.innerText,lastQuery:window.__lastChatQuery}})()`);
        assert(failedChat.inline&&!failedChat.globalError&&failedChat.contactHref==='/contact',`General support read errors stay inside a retryable chat panel: ${JSON.stringify(failedChat)}`);
        fs.writeFileSync('/tmp/dbc-renter-audit-general-retry.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`window.__failGeneralChat=false;document.querySelector('[data-testid="chat-load-retry"]').click()`); await wait(300);
        const recoveredChat=await client.evaluate(`(()=>({inlineError:!!document.querySelector('[data-testid="chat-load-error"]'),conversation:!!document.querySelector('[aria-label="Rental conversation"]'),replyPresent:document.querySelector('[aria-label="Rental conversation"]')?.innerText.includes('Yes. I can check stock and calculate the extension.')??false,draft:document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')?.value}))()`);
        assert(!recoveredChat.inlineError&&recoveredChat.conversation&&recoveredChat.replyPresent&&recoveredChat.draft==='Please keep this draft while chat reconnects.',`Retry recovers the general support conversation and preserves its unsent draft without reloading the account page: ${JSON.stringify(recoveredChat)}`);
        await client.evaluate(`document.querySelector('[aria-label="Your conversations"] button:not([aria-current="true"])').click()`); await wait(180);
      }
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-chat-controls"], [data-testid="gaffer-renter-action-open"], [data-testid="owner-renter-action-open"]')`),false,`An ordinary conversation does not display rental action controls without a contextual message at ${width}x${height}`);
      const booking=await client.evaluate(`(()=>{const pane=document.querySelector('[data-conversation-scope]'),composer=pane?.querySelector('footer'),scroller=pane?.querySelector('[aria-label="Rental conversation"]'),card=pane?.querySelector('[data-testid="rental-items-in-chat"]'),rail=card?.querySelector('[data-count]'),handover=pane?.querySelector('[data-testid="renter-handover-details"]'),c=composer?.getBoundingClientRect(),s=scroller?.getBoundingClientRect(),cardBox=card?.getBoundingClientRect(),images=[...pane.querySelectorAll('[data-testid="rental-items-in-chat"] img')],maps=[...(handover?.querySelectorAll('[data-testid="renter-handover-map-link"],[data-testid="renter-handover-return-map-link"]')??[])].map(link=>({href:link.href,label:link.getAttribute('aria-label'),height:link.getBoundingClientRect().height}));return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,composerBottom:c?.bottom,itemsVisible:!!card&&cardBox.top>=s.top-1&&cardBox.bottom<=s.bottom+1,scrollerBounds:s&&{top:s.top,bottom:s.bottom,height:s.height},itemBounds:cardBox&&{top:cardBox.top,bottom:cardBox.bottom,height:cardBox.height},itemRail:rail&&{clientWidth:rail.clientWidth,scrollWidth:rail.scrollWidth,scrollSnap:getComputedStyle(rail).scrollSnapType},handover:{visible:!!handover,addressText:handover?.innerText??'',maps},images:images.map(image=>({alt:image.alt,src:image.getAttribute('src'),width:image.getBoundingClientRect().width,height:image.getBoundingClientRect().height,naturalWidth:image.naturalWidth}))}})()`);
      assert(booking&&booking.documentWidth<=width,`Pass 2 rental conversation fits at ${width}px: ${JSON.stringify(booking)}`);
      assert.deepEqual(await client.evaluate(`(()=>{const heading=document.querySelector('[data-testid="rental-items-in-chat"]')?.firstElementChild;return [heading?.querySelector('strong')?.textContent,heading?.querySelector('span')?.textContent]})()`),['Your kit','2 listings'],`The kit card identifies its contents without repeating the booking dates or status at ${width}px`);
      const kitCue=await client.evaluate(`(()=>{const cue=document.querySelector('[data-testid="rental-items-scroll-cue"]');return {visible:!!cue&&getComputedStyle(cue).display!=='none',decorative:cue?.getAttribute('aria-hidden')}})()`);
      assert.equal(kitCue.visible,false,`The stacked kit has no swipe cue at ${width}px`);
      assert.equal(kitCue.decorative,'true','The visual cue does not duplicate the accessible scroll-region label');
      assert(booking.handover.visible&&booking.handover.maps.length===1&&booking.handover.maps[0].href.includes(encodeURIComponent('The Grand Building, Trafalgar Square, London WC2N 5EJ')),`Confirmed renter handover includes directions for the exact shown address at ${width}px: ${JSON.stringify(booking.handover)}`);
      if (booking.handover.maps[0].height < 40) {
        await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"] button[aria-expanded="false"]').click()`);
        await wait(50);
        assert(await client.evaluate(`document.querySelector('[data-testid="renter-handover-map-link"]').getBoundingClientRect().height>=40`), `The compact handover details expose usable directions at ${width}px`);
        await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"] button[aria-expanded="true"]').click()`);
      }
      assert.match(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.innerText??''`),/Verification approved/, 'the synthetic confirmed, paid and Didit-approved booking must not display a pending-verification badge');
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-stage"]')?.dataset.tone`),'positive','Approved verification uses the positive badge');
      if(width===390){
        const longKit=await client.evaluate(`(()=>{const grid=document.querySelector('[data-testid="rental-items-in-chat"] [data-count]'),title=grid.querySelector('strong'),original=title.textContent;title.textContent='AnExceptionallyLongUnbrokenProfessionalCameraListingNameForThisRental';const cards=[...grid.querySelectorAll('article')].map(card=>card.getBoundingClientRect());const result={fits:title.scrollWidth<=title.clientWidth+1,visible:title.scrollHeight<=title.clientHeight+1,contained:grid.scrollWidth<=grid.clientWidth+1,stacked:cards.length===2&&cards[1].top>=cards[0].bottom-1};title.textContent=original;return result})()`);
        assert(longKit.fits&&longKit.visible&&longKit.contained&&longKit.stacked,`Stacked rental items show complete listing names without a nested carousel: ${JSON.stringify(longKit)}`);
      }
      if(width<=430){
        const collapsedHandover=await client.evaluate(`(()=>{const section=document.querySelector('[data-testid="renter-handover-details"]'),button=section?.querySelector('button'),call=section?.querySelector(':scope > a'),b=button?.getBoundingClientRect(),c=call?.getBoundingClientRect(),icon=call?.querySelector('svg')?.getBoundingClientRect(),number=call?.querySelector('strong')?.getBoundingClientRect();return {expanded:button?.getAttribute('aria-expanded'),height:section?.getBoundingClientRect().height,callVisible:!!c&&getComputedStyle(call).display!=='none',callWidth:c?.width,callHeight:c?.height,iconCentered:!!c&&!!icon&&Math.abs((c.left+c.right-icon.left-icon.right)/2)<1,numberCompact:!!number&&number.width<=1.5&&number.height<=1.5,separate:!!b&&!!c&&b.right<=c.left+1,callHref:call?.getAttribute('href'),callLabel:call?.getAttribute('aria-label'),address:button?.innerText}})()`);
        assert(collapsedHandover.expanded==='false'&&collapsedHandover.height<=65&&collapsedHandover.callVisible&&collapsedHandover.callWidth>=44&&collapsedHandover.callHeight>=44&&collapsedHandover.iconCentered&&collapsedHandover.numberCompact&&collapsedHandover.separate&&collapsedHandover.callHref==='tel:+447933019849'&&collapsedHandover.callLabel.includes('Call Leo')&&collapsedHandover.address.includes('Grand Building'),`Compact handover keeps the call target accessible without forcing the phone number inline: ${JSON.stringify(collapsedHandover)}`);
        assert(collapsedHandover.address.includes('Details'),'Collapsed handover clearly offers its details');
        await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"] button').focus()`);
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13});
        await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13}); await wait(80);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"] button').getAttribute('aria-expanded')`),'true','Handover details expand with the keyboard');
        assert(await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"] button').innerText.includes('Close')`),'Expanded handover clearly offers to close the details');
        const handoverLayout=await client.evaluate(`(()=>{const handover=document.querySelector('[data-testid="renter-handover-details"]'),address=handover?.querySelector('[data-same-location] strong'),call=handover?.querySelector(':scope > a'),a=address?.getBoundingClientRect(),c=call?.getBoundingClientRect();return{address:{width:a?.width,height:a?.height,text:address?.innerText},call:{width:c?.width,height:c?.height},map:handover?.querySelector('[data-testid="renter-handover-map-link"]')?.getBoundingClientRect().toJSON()}})()`);
        assert(handoverLayout.address.width>=width*(width<=360?.65:.45)&&handoverLayout.address.height<=60,`Pickup address keeps readable, non-vertical lines on narrow phones at ${width}px: ${JSON.stringify(handoverLayout)}`);
        assert(handoverLayout.call.width>=100&&handoverLayout.call.height>=44,`Call action remains easy to identify and tap on narrow phones at ${width}px: ${JSON.stringify(handoverLayout)}`);
        assert(handoverLayout.map.height>=44,'Directions are reachable with a 44px touch target after expanding handover details');
        const expandedText=await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"]').innerText`);
        assert.equal(expandedText.split('The Grand Building').length-1,1,'Expanded handover shows the address once');
        assert.equal((expandedText.match(/pickup & return/ig)??[]).length,1,'Expanded handover does not repeat its section heading');
        if(width===390){
          const layout=await client.evaluate(`(()=>{const strip=document.querySelector('[data-testid="renter-handover-details"]'),rect=element=>element.getBoundingClientRect(),address=rect(strip.querySelector('[data-same-location] strong')),map=rect(strip.querySelector('[data-testid="renter-handover-map-link"]')),call=rect(strip.querySelector(':scope > a')),overlaps=(first,second)=>first.left<second.right&&first.right>second.left&&first.top<second.bottom&&first.bottom>second.top;return{address:address.toJSON(),map:map.toJSON(),call:call.toJSON(),separate:!overlaps(address,map)&&!overlaps(address,call)&&!overlaps(map,call),fits:document.documentElement.scrollWidth<=innerWidth}})()`);
          assert(layout.separate&&layout.fits,`Expanded pickup details, directions and phone never overlap at 390px: ${JSON.stringify(layout)}`);
          fs.writeFileSync('/tmp/dbc-renter-handover-expanded-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
        if(width===320){
          const compact=await client.evaluate(`(()=>{const strip=document.querySelector('[data-testid="renter-handover-details"]'),map=strip.querySelector('[data-testid="renter-handover-map-link"]').getBoundingClientRect(),call=strip.querySelector(':scope > a').getBoundingClientRect();return{height:strip.getBoundingClientRect().height,separate:map.right<=call.left||call.right<=map.left||map.bottom<=call.top||call.bottom<=map.top,callText:strip.querySelector(':scope > a').innerText}})()`);
          assert(compact.separate&&compact.callText.includes('Call Leo')&&compact.callText.includes('+44'),`Expanded handover preserves clear, non-overlapping directions and phone actions: ${JSON.stringify(compact)}`);
          const handoverReadability=await client.evaluate(`(()=>{const strip=document.querySelector('[data-testid="renter-handover-details"]'),number=strip.querySelector(':scope > a strong'),meeting=strip.querySelector('[class*="handoverLocations"] p'),numberBox=number.getBoundingClientRect(),toggle=strip.querySelector('button').getBoundingClientRect();return{phoneFont:parseFloat(getComputedStyle(number).fontSize),meetingFont:parseFloat(getComputedStyle(meeting).fontSize),numberVisible:numberBox.width>50&&numberBox.height>=12,numberFits:number.scrollWidth<=number.clientWidth+1,separate:numberBox.left>=toggle.right-1,documentFits:document.documentElement.scrollWidth<=innerWidth}})()`);
          assert(handoverReadability.phoneFont>=12&&handoverReadability.meetingFont>=12&&handoverReadability.numberVisible&&handoverReadability.numberFits&&handoverReadability.separate&&handoverReadability.documentFits,`Expanded pickup details show Leo's full phone number readably without clipping at 320px: ${JSON.stringify(handoverReadability)}`);
          fs.writeFileSync('/tmp/dbc-renter-handover-320-fixed.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          const longAddress=await client.evaluate(`(()=>{const strip=document.querySelector('[data-testid="renter-handover-details"]'),address=strip.querySelector('[data-same-location] strong');window.__savedHandoverAddress=address.textContent;address.textContent='The Grand Building, A Significantly Longer Location Description, Trafalgar Square, London WC2N 5EJ';const a=address.getBoundingClientRect(),map=strip.querySelector('[data-testid="renter-handover-map-link"]').getBoundingClientRect();return{fits:address.scrollWidth<=address.clientWidth+1,separate:a.right<=map.left||map.right<=a.left||a.bottom<=map.top||map.bottom<=a.top,documentFits:document.documentElement.scrollWidth<=innerWidth}})()`);
          assert(longAddress.fits&&longAddress.separate&&longAddress.documentFits,`A long address wraps without overlapping the map action: ${JSON.stringify(longAddress)}`);
          await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"] [data-same-location] strong').textContent=window.__savedHandoverAddress`);
        }
        await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"] button').click()`); await wait(80);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"] button').getAttribute('aria-expanded')`),'false','Handover details collapse again');
      }
      await client.evaluate(`document.querySelector('[aria-label="Chat notifications"]')?.scrollIntoView({block:'nearest',behavior:'instant'})`);
      const notification=await client.evaluate(`(()=>{const pane=document.querySelector('[data-conversation-scope]'),card=pane?.querySelector('[aria-label="Chat notifications"]'),messages=pane?.querySelector('[aria-label="Rental conversation"]'),composer=pane?.querySelector('footer');const cardBox=card?.getBoundingClientRect(),messageBox=messages?.getBoundingClientRect(),footerBox=composer?.getBoundingClientRect();const buttons=[...(card?.querySelectorAll('button')??[])].map(button=>{const box=button.getBoundingClientRect();return button.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));});return {visible:!!cardBox&&!!messageBox&&cardBox.top>=messageBox.top-1&&cardBox.bottom<=messageBox.bottom+1,clearOfComposer:!!messageBox&&!!footerBox&&messageBox.bottom<=footerBox.top+1,cardDoesNotCoverComposer:!!cardBox&&!!footerBox&&cardBox.bottom<=footerBox.top+1,buttons,pageScroll:window.scrollY,cardTop:cardBox?.top,cardBottom:cardBox?.bottom,composerTop:footerBox?.top};})()`);
      if(width===320){const copy=await client.evaluate(`(()=>{const paragraph=document.querySelector('[aria-label="Chat notifications"] p');return paragraph&&{width:paragraph.clientWidth,scrollWidth:paragraph.scrollWidth,whiteSpace:getComputedStyle(paragraph).whiteSpace,text:paragraph.innerText}})()`);assert(copy&&copy.scrollWidth<=copy.width+1&&copy.whiteSpace==='normal'&&copy.text.includes('Installing the app is optional.'),`Notification instructions wrap without clipping at 320px: ${JSON.stringify(copy)}`);}
      assert(notification.visible&&notification.clearOfComposer&&notification.cardDoesNotCoverComposer&&notification.buttons.length===2&&notification.buttons.every(Boolean)&&notification.pageScroll===0,`Pass 2 notification actions are reachable by scrolling only the chat, above the composer at ${width}x${height}: ${JSON.stringify(notification)}`);
      if(notification.visible)fs.writeFileSync(`/tmp/dbc-renter-audit-${width}x${height}-notification.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      await client.evaluate(`document.querySelector('[aria-label="Chat notifications"] button:last-child')?.click()`); await wait(180);
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notifications"]')`),false,`“Not now” dismisses the invitation for the active renter at ${width}x${height}`);
      assert(await client.evaluate(`!!document.querySelector('[data-testid="renter-notification-settings"]')`),`Pass 2 keeps notification settings reachable in the chat header after dismissal at ${width}x${height}`);
      await client.evaluate(`(()=>{const scroller=document.querySelector('[aria-label="Rental conversation"]'),card=scroller?.querySelector('[data-testid="rental-items-in-chat"]'),viewport=scroller?.getBoundingClientRect(),bounds=card?.getBoundingClientRect();if(scroller&&viewport&&bounds&&bounds.top<viewport.top)scroller.scrollTop-=viewport.top-bounds.top;else if(scroller&&viewport&&bounds&&bounds.bottom>viewport.bottom)scroller.scrollTop+=bounds.bottom-viewport.bottom;})()`); await wait(100);
      const itemsLayout=await client.evaluate(`(()=>{const p=document.querySelector('[data-conversation-scope]'),card=p?.querySelector('[data-testid="rental-items-in-chat"]'),scroller=p?.querySelector('[aria-label="Rental conversation"]'),composer=p?.querySelector('footer'),main=p?.querySelector('[class*="RentalConversation_main"]'),inbox=document.querySelector('[data-renter-support]'),directory=document.querySelector('[aria-label="Your conversations"]'),workspace=p?.querySelector('[class*="RentalConversation_workspace"]'),describe=element=>{const r=element?.getBoundingClientRect();return element&&r?{top:r.top,bottom:r.bottom,height:r.height,clientHeight:element.clientHeight,scrollHeight:element.scrollHeight,overflow:getComputedStyle(element).overflowY,flex:getComputedStyle(element).flex,heightStyle:getComputedStyle(element).height}:null},children=main?[...main.children].map(element=>({testid:element.getAttribute('data-testid'),className:typeof element.className==='string'?element.className:'',text:(element.innerText||'').trim().slice(0,48),...describe(element)})):[],r=card?.getBoundingClientRect(),s=scroller?.getBoundingClientRect(),f=composer?.getBoundingClientRect();return{width:innerWidth,height:innerHeight,visible:!!r&&!!s&&!!f&&r.top>=s.top-1&&r.bottom<=s.bottom+1&&s.bottom<=f.top+1,card:r&&{top:r.top,bottom:r.bottom,height:r.height},scroller:s&&{top:s.top,bottom:s.bottom,height:s.height,scrollTop:scroller.scrollTop,scrollHeight:scroller.scrollHeight},composer:f&&{top:f.top,bottom:f.bottom},main:describe(main),children,inbox:describe(inbox),directory:describe(directory),workspace:describe(workspace)}})()`);
      if(width===320&&height===640&&(!itemsLayout.visible||itemsLayout.composer.bottom>height))fs.writeFileSync('/tmp/dbc-renter-audit-320x640-pass2-failure.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      assert(itemsLayout.visible,`Pass 2 selected rental card can be reached above the composer at ${width}x${height}: ${JSON.stringify(itemsLayout)}`);
      if(width<1024) assert(itemsLayout.composer.bottom<=height+1,`Pass 2 mobile composer remains fully visible at ${width}x${height}: ${JSON.stringify(itemsLayout.composer)}`);
      else {
        const composerActions=await client.evaluate(`(()=>{const composer=document.querySelector('[data-testid="renter-chat-composer"]');return [...composer.querySelectorAll('textarea,button')].flatMap(element=>{const box=element.getBoundingClientRect();if(!box.height)return [];const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);return {visibleHeight:Math.max(0,Math.min(box.bottom,innerHeight)-Math.max(box.top,0)),clickable:element.contains(hit)};});})()`);
        assert(composerActions.length>=3&&composerActions.every(control=>control.visibleHeight>=40&&control.clickable),`Pass 2 desktop composer controls remain usable at ${width}x${height}: ${JSON.stringify(composerActions)}`);
      }
      assert(booking.images.length===2&&booking.images.every(image=>/^https:\/\//.test(image.src)&&image.width>=48&&image.height>=48),`Pass 2 uses readable real listing photos at ${width}px: ${JSON.stringify(booking.images)}`);
      if(width<=640) assert(booking.itemRail?.scrollWidth<=booking.itemRail?.clientWidth+1&&booking.images.every(image=>image.width>=60),`Mobile listing photos fit stacked cards without widening the page at ${width}px: ${JSON.stringify({rail:booking.itemRail,images:booking.images,documentWidth:booking.documentWidth})}`);
      fs.writeFileSync(`/tmp/dbc-renter-audit-${width}x${height}-pass2-rental.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));

      if(width<1024){
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?renter-action=extension`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`);i++)await wait(50);
        assert(await client.evaluate(`(()=>{const action=document.querySelector('[data-testid="gaffer-renter-action-open"]');return !!action&&action.getBoundingClientRect().height>=44&&action.textContent.includes('Choose extension dates')})()`),`Pass 3 the extension message provides one touch-sized action at ${width}px`);
        await client.evaluate(`document.querySelector('[data-testid="gaffer-renter-action-open"]').click()`);
        await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="extension-return-time"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'16:00');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(120);
        await client.evaluate(`Promise.allSettled((document.querySelector('#renter-chat')?.getAnimations()??[]).map(animation=>animation.finished)).then(()=>undefined)`);
        const extension=await client.evaluate(`(()=>{const main=document.querySelector('[data-conversation-scope] [class*="RentalConversation_main"]'),content=main?.querySelector('[class*="mainContent"]'),scrollport=content&&getComputedStyle(content).display!=='contents'?content:main,form=document.querySelector('[data-testid="extension-request-form"]'),button=document.querySelector('[data-testid="extension-send-request"]'),composer=document.querySelector('[data-testid="renter-chat-composer"]');return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,mainHeight:scrollport?.clientHeight,mainScrollHeight:scrollport?.scrollHeight,mainOverflow:scrollport?getComputedStyle(scrollport).overflowY:null,formHeight:form?.getBoundingClientRect().height,sendPresent:!!button,composerBottom:composer?.getBoundingClientRect().bottom,realImages:[...form.querySelectorAll('img')].filter(image=>image.getAttribute('src')?.startsWith('https://')).length}})()`);
        assert(extension.documentWidth<=width&&extension.sendPresent&&extension.composerBottom<=height+1,`Pass 3 extension form remains operable with the composer visible at ${width}px: ${JSON.stringify(extension)}`);
        assert(extension.mainOverflow==='auto'||extension.mainScrollHeight<=extension.mainHeight,`Pass 3 expanded extension content has a usable scroll area at ${width}px: ${JSON.stringify(extension)}`);
        assert(extension.realImages>=2,`Pass 3 extension selection shows real listing photos at ${width}px`);
        fs.writeFileSync(`/tmp/dbc-renter-audit-${width}x${height}-pass3-extension-top.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`(()=>{const main=document.querySelector('[data-conversation-scope] [class*="RentalConversation_main"]'),content=main?.querySelector('[class*="mainContent"]'),scrollport=content&&getComputedStyle(content).display!=='contents'?content:main,button=document.querySelector('[data-testid="extension-send-request"]'),composer=document.querySelector('[data-testid="renter-chat-composer"]'),b=button?.getBoundingClientRect(),p=scrollport?.getBoundingClientRect(),c=composer?.getBoundingClientRect();if(scrollport&&b&&p&&c){if(b.top<p.top)scrollport.scrollTop-=p.top-b.top;else if(b.bottom>Math.min(p.bottom,c.top)-8)scrollport.scrollTop+=b.bottom-(Math.min(p.bottom,c.top)-8);}})()`); await wait(150);
        const extensionAction=await client.evaluate(`(()=>{const main=document.querySelector('[data-conversation-scope] [class*="RentalConversation_main"]'),content=main?.querySelector('[class*="mainContent"]'),scrollport=content&&getComputedStyle(content).display!=='contents'?content:main,button=document.querySelector('[data-testid="extension-send-request"]'),composer=document.querySelector('[data-testid="renter-chat-composer"]'),header=document.querySelector('[data-conversation-scope] header'),handover=document.querySelector('[data-testid="renter-handover-details"]'),m=scrollport?.getBoundingClientRect(),b=button?.getBoundingClientRect(),c=composer?.getBoundingClientRect(),h=header?.getBoundingClientRect(),r=handover?.getBoundingClientRect();return{main:{top:m?.top,bottom:m?.bottom},handover:{top:r?.top,bottom:r?.bottom},button:{top:b?.top,bottom:b?.bottom},composer:{top:c?.top,bottom:c?.bottom},headerTop:h?.top,pageScrollY:window.scrollY,reachable:!!m&&!!b&&b.top>=m.top-1&&b.bottom<=Math.min(m.bottom,c.top)+1&&Math.abs(innerHeight-c.bottom)<=2&&window.scrollY===0,mainStartsAfterHandover:!r||m.top>=r.bottom-1}})()`);
        assert(extensionAction.reachable,`Pass 3 extension submit is reachable by scrolling only the chat pane while the composer stays at the viewport bottom at ${width}x${height}: ${JSON.stringify(extensionAction)}`);
        assert(extensionAction.main.bottom<=extensionAction.composer.top+1,`Pass 3 the composer does not cover the extension scroll area at ${width}x${height}: ${JSON.stringify(extensionAction)}`);
        assert(extensionAction.mainStartsAfterHandover,`Pass 3 scrollable rental tools start below the fixed pickup details at ${width}x${height}: ${JSON.stringify(extensionAction)}`);
        const focusAudit=await client.evaluate(`(async()=>{const form=document.querySelector('[data-testid="extension-request-form"]'),main=document.querySelector('[data-conversation-scope] [class*="RentalConversation_main"]'),content=main.querySelector('[class*="mainContent"]'),port=getComputedStyle(content).display==='contents'?main:content,composer=document.querySelector('[data-testid="renter-chat-composer"]'),results=[];for(const field of form.querySelectorAll('input:not(:disabled),select:not(:disabled),button:not(:disabled),textarea:not(:disabled)')){if(!field.getClientRects().length)continue;field.focus();await new Promise(resolve=>setTimeout(resolve,30));const f=field.getBoundingClientRect(),p=port.getBoundingClientRect(),c=composer.getBoundingClientRect();results.push({name:field.getAttribute('aria-label')||field.textContent.trim()||field.name,visible:f.top>=p.top-1&&f.bottom<=Math.min(p.bottom,c.top)+1,focused:document.activeElement===field});}return results})()`);
        assert(focusAudit.length>0&&focusAudit.every(field=>field.focused&&field.visible),`Pass 3 every enabled extension field is reachable by keyboard focus at ${width}x${height}: ${JSON.stringify(focusAudit)}`);
        await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="extension-send-request"]'),main=document.querySelector('[data-conversation-scope] [class*="RentalConversation_main"]'),content=main.querySelector('[class*="mainContent"]'),port=getComputedStyle(content).display==='contents'?main:content,b=button.getBoundingClientRect(),p=port.getBoundingClientRect();port.scrollTop+=Math.max(0,b.bottom-p.bottom+8)})()`); await wait(100);
        fs.writeFileSync(`/tmp/dbc-renter-audit-${width}x${height}-pass3-extension-bottom.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      }

      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?renter-action=cancel`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="gaffer-renter-action-open"]')`);i++)await wait(50);
      const cancellationCard=await client.evaluate(`(()=>{const action=document.querySelector('[data-testid="gaffer-renter-action-open"]');const history=action?.closest('[aria-label="Rental conversation"]');if(!history||!action)return null;action.scrollIntoView({block:'center',behavior:'instant'});action.focus({preventScroll:true});return {visible:action.getBoundingClientRect().height>=44,label:action.textContent.trim()};})()`);
      assert(cancellationCard?.visible&&cancellationCard.label.includes('View cancellation options'),`Pass 4 cancellation is available through its message at ${width}px`);
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
      await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      await wait(180);
      const cancellationStart=await client.evaluate(`(()=>{
        const dialog=document.querySelector('[data-testid="renter-request-overlay"]:not([hidden]) [role="dialog"]');
        const body=dialog?.querySelector('[class*="renterRequestBody"]'), bounds=body?.getBoundingClientRect();
        const policy=body?.querySelector('[data-testid="renter-cancellation-policy-line"]'), terms=body?.querySelector('a[href^="/legal/cancellation?"]');
        const input=body?.querySelector('[aria-label="Cancellation request details"]');
        const visible=element=>{const r=element?.getBoundingClientRect();return !!r&&!!bounds&&r.top>=bounds.top-1&&r.bottom<=bounds.bottom+1};
        return {policyVisible:visible(policy),termsVisible:visible(terms),termsVersion:terms?.getAttribute('href'),font:input&&parseFloat(getComputedStyle(input).fontSize),focused:dialog?.contains(document.activeElement)};
      })()`);
      fs.writeFileSync(`/tmp/dbc-renter-audit-${width}x${height}-pass4-cancellation-start.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      assert(cancellationStart.policyVisible&&cancellationStart.focused&&cancellationStart.termsVersion.endsWith('2026-11-v21'),`Pass 4 the focused dialog contains the accepted terms ${width}px: ${JSON.stringify(cancellationStart)}`);
      await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]:not([hidden]) a[href^="/legal/cancellation?"]').scrollIntoView({block:'nearest'})`); await wait(50);
      assert(await client.evaluate(`(()=>{const body=document.querySelector('[data-testid="renter-request-overlay"]:not([hidden]) [class*="renterRequestBody"]'),terms=body.querySelector('a[href^="/legal/cancellation?"]'),r=terms.getBoundingClientRect(),b=body.getBoundingClientRect();return r.top>=b.top-1&&r.bottom<=b.bottom+1})()`),`The accepted terms link can be reached in the dialog at ${width}px`);
      assert(cancellationStart.font>=(width<=767?16:12),`Pass 4 cancellation input remains readable at ${width}px: ${JSON.stringify(cancellationStart)}`);
      const cancellation=await client.evaluate(`(()=>{
        const dialog=document.querySelector('[data-testid="renter-request-overlay"]:not([hidden]) [role="dialog"]');
        const body=dialog.querySelector('[class*="renterRequestBody"]'),form=body.querySelector('form');
        const submit=form.querySelector('button[type="submit"]')??[...form.querySelectorAll('button')].find(button=>button.textContent.trim()==='Request cancellation');
        const summary=form.querySelector('[data-testid="renter-cancellation-summary"] legend');
        const nextStep=form.querySelector('[data-testid="renter-cancellation-next-step"]');
        const composer=document.querySelector('[data-testid="renter-chat-composer"]').getBoundingClientRect();
        const bounds=dialog.getBoundingClientRect();
        submit.scrollIntoView({block:'end',behavior:'instant'});
        const button=submit.getBoundingClientRect(),scroll=body.getBoundingClientRect();
        return {fits:bounds.top>=0&&bounds.left>=0&&bounds.right<=innerWidth&&bounds.bottom<=innerHeight,
          submitReachable:button.top>=scroll.top-1&&button.bottom<=scroll.bottom+1,submitHeight:button.height,backgroundFits:composer.bottom<=innerHeight+1,
          policyLength:form.querySelector('[data-testid="renter-cancellation-policy-line"]').textContent.trim().length,
          nextStep:nextStep?.innerText,nextStepVisible:!!nextStep?.getClientRects().length&&!nextStep.closest('details'),
          choice:summary?.textContent,dialogOverflow:getComputedStyle(body).overflowY,pageScroll:window.scrollY,documentWidth:document.documentElement.scrollWidth};
      })()`);
      assert(cancellation.fits&&cancellation.documentWidth<=width&&(width>=1024||cancellation.backgroundFits),`Pass 4 cancellation dialog and underlying composer fit at ${width}x${height}: ${JSON.stringify(cancellation)}`);
      assert(cancellation.submitReachable&&cancellation.submitHeight>=(width>=1024?32:40)&&cancellation.dialogOverflow==='auto'&&cancellation.pageScroll===0,`Pass 4 scrolls only the cancellation dialog to reach Submit at ${width}px: ${JSON.stringify(cancellation)}`);
      assert(cancellation.policyLength<150&&cancellation.nextStepVisible&&cancellation.nextStep==='Your booking stays unchanged until the team processes the cancellation.'&&cancellation.choice==='Choose a refund or account credit',`Pass 4 cancellation terms and outcome controls stay concise at ${width}px: ${JSON.stringify(cancellation)}`);
      fs.writeFileSync(`/tmp/dbc-renter-audit-${width}x${height}-pass4-cancellation.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      if(width===320&&height===640){
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
        await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
        await wait(100);
        assert(await client.evaluate(`(()=>{const action=document.querySelector('[data-testid="gaffer-renter-action-open"]'),button=action?.getBoundingClientRect(),history=action?.closest('[aria-label="Rental conversation"]')?.getBoundingClientRect();return !!button&&!!history&&button.top>=history.top-1&&button.bottom<=history.bottom+1&&document.activeElement===action&&document.querySelector('[data-testid="renter-request-overlay"]').hidden;})()`),'Closing cancellation restores focus to its visible chat card on the shortest phone');
      }
      if(width===390){
        await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="renter-rental-tools"] form');form.querySelector('input[type="radio"]').click();const input=form.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Please cancel this booking.');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(150);
        await client.evaluate(`window.__failCancel=true;document.querySelector('[data-testid="renter-rental-tools"] form').requestSubmit()`); await wait(150);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] [role="alert"]')?.textContent||''`),/options changed.*review the refreshed/i,'a stale outcome tells the renter to review the refreshed terms');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] input[type="radio"]:checked')`),null,'the stale settlement choice requires renewed confirmation');
        await client.evaluate(`window.__failCancel=false;document.querySelector('[data-testid="renter-rental-tools"] input[type="radio"]').click()`); await wait(100);
        await client.evaluate(`(()=>{window.__holdRentalRequest=true;const form=document.querySelector('[data-testid="renter-rental-tools"] form');form.requestSubmit();form.requestSubmit();})()`); await wait(100);
        assert.equal(await client.evaluate(`window.__mutations.filter(entry=>entry.ref==='rentalRequests.submit').length`),1,'Rapid submissions create only one renter request');
        await client.evaluate(`window.__holdRentalRequest=false;window.__releaseRentalRequest()`); await wait(200);
        const sent=await client.evaluate(`window.__mutations.find(entry=>entry.ref==='rentalRequests.submit')?.args`);
        assert.equal(sent?.displayedCancellationKind,'full_refund','the visible cancellation outcome is bound to the request');
        assert.equal(sent?.displayedCancellationVersion,'2026-11-v21','the accepted terms version is bound to the request');
        assert.equal(sent?.cancellationChoice,'refund');
      }
      if(width===390){
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope] [data-message-id="link-audit"]')`);i++)await wait(50);
        await wait(120);
        for(const reminderWidth of [320,1280]){
          await client.cmd('Emulation.setDeviceMetricsOverride',{width:reminderWidth,height:844,deviceScaleFactor:1,mobile:reminderWidth<1024});
          await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>{if(message.dataset.messageId!=='stale-reminder-audit')message.style.display='none'});document.querySelector('[data-message-id="stale-reminder-audit"]').scrollIntoView({block:'center'})})()`);await wait(100);
          const reminder=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="stale-reminder-audit"]'),warning=card?.querySelector('[data-testid="reminder-history-warning"]'),rect=warning?.getBoundingClientRect(),bounds=card?.getBoundingClientRect();return{product:document.querySelector('.site-head strong')?.textContent,route:location.pathname,bodyFont:getComputedStyle(document.body).fontFamily,text:card?.innerText,width:document.documentElement.scrollWidth,warningWidth:warning?.scrollWidth,warningClient:warning?.clientWidth,rect:rect&&{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom},bounds:bounds&&{left:bounds.left,right:bounds.right}}})()`);
          assert(reminder.product==='DB CINEMA'&&reminder.route==='/'&&reminder.bodyFont.includes('Arial')&&reminder.text.includes('Check latest details')&&reminder.text.includes('Details may have changed')&&reminder.text.includes('See original reminder')&&!reminder.text.includes('10:00 London time')&&reminder.width<=reminderWidth&&reminder.warningWidth<=reminder.warningClient+1&&reminder.rect.left>=reminder.bounds.left&&reminder.rect.right<=reminder.bounds.right,`Reminder warning is legible in the explicit synthetic DB Cinema chat fixture at ${reminderWidth}px: ${JSON.stringify(reminder)}`);
          fs.writeFileSync(`/tmp/dbc-reminder-warning-${reminderWidth}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>message.style.display='')})()`);
        }
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait(50);
        const offer=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-offer"]');return{text:card?.innerText??'',image:card?.querySelector('img')?.getAttribute('src'),button:!!card?.querySelector('[data-testid="late-extension-accept"]')}})()`);
        assert(offer.button&&offer.text.includes('£27.00')&&offer.text.includes('original return time')&&offer.text.includes('Late charge covers through')&&offer.text.includes('Proposed return')&&offer.text.includes('Offer total')&&offer.text.includes('Overdue rental time · 1 day')&&offer.image,`Late offer shows proposed boundaries, item photo, total, and payment gate: ${JSON.stringify(offer)}`);
        for(const offerWidth of [320,1280]){
          await client.cmd('Emulation.setDeviceMetricsOverride',{width:offerWidth,height:844,deviceScaleFactor:1,mobile:offerWidth<1024});await wait(50);
          const feeLayout=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-offer"]'),row=card.querySelector('dl div'),label=row.querySelector('dt'),amount=row.querySelector('dd'),original=label.textContent;label.textContent='AReallyLongUnbrokenCustomFeeDescriptionForTheRentalEquipment';const text=label.getBoundingClientRect(),price=amount.getBoundingClientRect(),bounds=row.getBoundingClientRect(),result={width:document.documentElement.scrollWidth,textRight:text.right,amountLeft:price.left,amountRight:price.right,rowRight:bounds.right,textFits:label.scrollWidth<=label.clientWidth+1,amount:amount.textContent};label.textContent=original;return result})()`);
          assert(feeLayout.width<=offerWidth&&feeLayout.textFits&&feeLayout.textRight<=feeLayout.amountLeft&&feeLayout.amountRight<=feeLayout.rowRight&&feeLayout.amount==='£15.00',`Late-fee labels wrap without obscuring the actual amount at ${offerWidth}px: ${JSON.stringify(feeLayout)}`);
          await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>{if(message.dataset.messageId!=='late-offer-audit')message.style.display='none'});document.querySelector('[data-message-id="late-offer-audit"]').scrollIntoView({block:'center'})})()`);await wait(50);
          fs.writeFileSync(`/tmp/dbc-late-offer-refined-${offerWidth}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>message.style.display='' )})()`);
        }
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait(50);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-offer-fixture"] [data-testid="late-extension-accept"]')`),false,'Admin cannot accept a renter offer from the chat');
        await client.evaluate(`document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-offer"]').scrollIntoView({block:'center'})`);await wait(100);
        fs.writeFileSync('/tmp/dbc-late-offer-renter-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-accept"]').click()`);await wait(100);
        assert.equal(await client.evaluate(`window.__actions.filter(row=>row.ref==='rentalExtensionPayments.acceptLateAndPay'&&row.args.requestId==='request-late'&&row.args.expectedFingerprint==='a'.repeat(64)).length`),1);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="late-offer-audit"] [role=alert]')?.innerText??''`),/secure payment link is unavailable/i,'Untrusted payment URL cannot trigger navigation');
        assert(await client.evaluate(`Array.from(document.querySelectorAll('[data-message-id="late-offer-audit"] button')).some(button=>button.textContent.trim()==='Message the team')`),'A failed payment link offers a direct route to the chat composer');
        await client.evaluate(`window.__failLate=true;document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-accept"]').click()`);await wait(100);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="late-offer-audit"] [role=alert]')?.innerText??''`),/couldn't confirm whether the offer was accepted or a payment link was created.*retry the same offer/i,'A lost response does not imply acceptance or payment-link creation failed');
        await client.evaluate(`window.__failLate=false`);
        const linkAudit=await client.evaluate(`(()=>{const message=document.querySelector('[data-message-id="link-audit"]'),copy=message?.querySelector('p'),anchors=[...(message?.querySelectorAll('a')??[])].map(a=>({text:a.textContent.trim(),href:a.getAttribute('href'),label:a.getAttribute('aria-label'),height:a.getBoundingClientRect().height,target:a.getAttribute('target'),rel:a.getAttribute('rel')})),text=message?.innerText??'';return{anchors,whiteSpace:copy&&getComputedStyle(copy).whiteSpace,lineBreaks:copy?.querySelectorAll('br').length??0,unsafeText:['external','spoof','other email','script'].every(label=>text.includes(label))&&!text.includes('[external](')&&!text.includes('[spoof](')&&!text.includes('[other email](')&&!text.includes('[script](')&&!text.includes('evil.example')&&!text.includes('attacker@example.com'),duplicatedEmail:text.includes('Email: dbcinemarentals@gmail.com'),documentWidth:document.documentElement.scrollWidth}})()`);
        assert(linkAudit.anchors.length===2,`Pass 6 only the contact-form and one email action render as buttons: ${JSON.stringify(linkAudit)}`);
        assert(linkAudit.anchors[0].href==='https://dbcinemarentals.com/contact'&&!linkAudit.anchors[0].target&&!linkAudit.anchors[0].rel&&linkAudit.anchors[0].label==='Open contact form',`Pass 6 root-relative contact route is normalized to a first-party same-tab action: ${JSON.stringify(linkAudit.anchors[0])}`);
        assert(linkAudit.anchors[1].href==='mailto:info@dbcinemarentals.com?subject=Rental%20support'&&!linkAudit.anchors[1].target&&linkAudit.anchors[1].label==='Email support',`Pass 6 the historical support link opens the current mailbox without a new tab: ${JSON.stringify(linkAudit.anchors[1])}`);
        assert(linkAudit.anchors[0].height>=43.5&&linkAudit.anchors.every(anchor=>anchor.label)&&linkAudit.anchors[1].height>=16&&!linkAudit.duplicatedEmail,`Pass 6 the contact action has a touch-friendly target, the email remains an accessible link, and a repeated address is omitted: ${JSON.stringify(linkAudit)}`);
        assert(linkAudit.unsafeText&&linkAudit.whiteSpace==='normal'&&linkAudit.lineBreaks>=3&&linkAudit.documentWidth<=390,`Pass 6 unsafe links show readable labels without targets, semantic line breaks remain intact, and the message fits mobile width: ${JSON.stringify(linkAudit)}`);
        await client.evaluate(`(()=>{const cards=['catalogue-image-fallback-audit','cart-image-fallback-audit'].map(id=>document.querySelector('[data-message-id="'+id+'"]')).filter(Boolean);cards.forEach(card=>card.scrollIntoView({block:'center'}));document.querySelectorAll('[data-message-id="catalogue-image-fallback-audit"] img,[data-message-id="cart-image-fallback-audit"] img').forEach(img=>{img.loading='eager'})})()`);
        for(let attempt=0;attempt<30;attempt++){await wait(100);const loaded=await client.evaluate(`['catalogue-image-fallback-audit','cart-image-fallback-audit'].every(id=>{const img=document.querySelector('[data-message-id="'+id+'"] img');return img?.getAttribute('src')?.startsWith('data:image/svg+xml,')&&img.complete&&img.naturalWidth>0})`);if(loaded)break;await client.evaluate(`document.querySelectorAll('[data-message-id="catalogue-image-fallback-audit"] img,[data-message-id="cart-image-fallback-audit"] img').forEach(img=>{img.loading='eager'})`)}
        const fallbackImages=await client.evaluate(`(()=>['catalogue-image-fallback-audit','cart-image-fallback-audit'].map(id=>{const img=document.querySelector('[data-message-id="'+id+'"] img');return {src:img?.getAttribute('src'),width:img?.naturalWidth,complete:img?.complete}}))()`);
        assert(fallbackImages.every(img=>img.src?.startsWith('data:image/svg+xml,')&&img.complete&&img.width>0),`A failed hero photo falls back to the first valid listing image for catalogue and kit cards: ${JSON.stringify(fallbackImages)}`);
        const actionLinkAudit=await client.evaluate(`(()=>{const link=id=>document.querySelector('[data-message-id="'+id+'"]'),anchors=id=>[...(link(id)?.querySelectorAll('a')??[])].map(a=>({href:a.getAttribute('href'),target:a.getAttribute('target'),rel:a.getAttribute('rel'),height:a.getBoundingClientRect().height})),catalogue=[...(link('catalogue-link-audit')?.querySelectorAll('[data-testid="gaffer-catalogue-card"]')??[])].map(card=>({title:card.querySelector('h4')?.textContent.trim(),availability:card.querySelector('[data-testid="gaffer-catalogue-availability"]')?.textContent.trim(),href:card.querySelector('[data-testid="gaffer-catalogue-card-link"]')?.getAttribute('href')??null,quotes:card.textContent.includes('Choose dates for a quote'),actionHeight:card.querySelector('[data-testid="gaffer-catalogue-card-link"]')?.getBoundingClientRect().height})),extensionRequest=link('extension-request-card-audit'),extensionPayment=link('extension-payment-link-audit'),attachment=link('attachment-copy-audit'),extensionFallback=link('extension-request-fallback-audit'),delivery=link('delivery-quote-audit'),swap=link('equipment-swap-audit');return{extension:anchors('extension-payment-link-audit'),paylink:anchors('paylink-link-audit'),evilPaylink:anchors('evil-paylink-link-audit'),cart:anchors('cart-link-audit'),evilCart:!!link('evil-cart-link-audit')?.querySelector('[data-testid="customer-checkout-cart-card"]'),catalogue,extensionRequest:{text:extensionRequest?.innerText??'',card:!!extensionRequest?.querySelector('[data-testid="extension-request-chat-card"]'),copyStyle:extensionRequest?.querySelector('.management-conversation-message-copy')?.getAttribute('style')},extensionPayment:{text:extensionPayment?.innerText??'',card:!!extensionPayment?.querySelector('[data-testid="extension-payment-chat-card"]'),expiryCount:(extensionPayment?.innerText.match(/24 hours/g)??[]).length},deliveryQuote:{text:delivery?.innerText??'',card:!!delivery?.querySelector('[data-testid="fixture-delivery-quote-card"]'),details:delivery?.querySelector('[data-testid="structured-message-details"]')?.textContent??'',detailsOpen:delivery?.querySelector('[data-testid="structured-message-details"]')?.open??false},equipmentSwap:{text:swap?.innerText??'',card:!!swap?.querySelector('[data-testid="fixture-rental-swap-card"]'),details:swap?.querySelector('[data-testid="structured-message-details"]')?.textContent??'',detailsOpen:swap?.querySelector('[data-testid="structured-message-details"]')?.open??false},attachment:{text:attachment?.innerText??'',filenameCount:(attachment?.innerText.match(/call-sheet\\.pdf/g)??[]).length},pendingAttachment:link('attachment-pending-audit')?.innerText??'',extensionFallback:{text:extensionFallback?.innerText??'',card:!!extensionFallback?.querySelector('[data-testid="extension-request-chat-card"]')}}})()`);
        assert(actionLinkAudit.extensionRequest.card&&actionLinkAudit.extensionRequest.text.includes('Extension request')&&!actionLinkAudit.extensionRequest.text.includes('awaiting team approval')&&!actionLinkAudit.extensionRequest.text.includes('until approval and payment'),`Pass 6 the extension request appears once as a structured card, with its timeline in the card rather than duplicated prose: ${JSON.stringify(actionLinkAudit.extensionRequest)}`);
        for(const requestWidth of [320,1280]){
          await client.cmd('Emulation.setDeviceMetricsOverride',{width:requestWidth,height:844,deviceScaleFactor:1,mobile:requestWidth<1024});await wait(50);
          const requestLayout=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="extension-request-card-audit"] [data-testid="extension-request-chat-card"]'),article=card.querySelector('article'),title=article.querySelector('p'),status=card.querySelector('[data-testid="extension-request-status"]'),originalTitle=title.textContent,originalStatus=status.textContent;title.textContent='AnExtremelyLongUnbrokenCameraListingTitleForTheRequestedExtension';status.textContent='AwaitingAnExceptionallyLongStatusUpdateWithoutSpaces';const bounds=card.getBoundingClientRect(),item=article.getBoundingClientRect(),label=title.getBoundingClientRect(),badge=status.getBoundingClientRect(),result={width:document.documentElement.scrollWidth,cardRight:bounds.right,itemWidth:item.width,cardWidth:bounds.width,titleRight:label.right,badgeRight:badge.right,titleFits:title.scrollWidth<=title.clientWidth+1,badgeFits:status.scrollWidth<=status.clientWidth+1};title.textContent=originalTitle;status.textContent=originalStatus;return result})()`);
          assert(requestLayout.width<=requestWidth&&requestLayout.titleFits&&requestLayout.badgeFits&&requestLayout.titleRight<=requestLayout.cardRight&&requestLayout.badgeRight<=requestLayout.cardRight&&requestLayout.itemWidth>requestLayout.cardWidth*.80,`Extension request text wraps and a single listing fills the card at ${requestWidth}px: ${JSON.stringify(requestLayout)}`);
          const paymentLayout=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="extension-payment-link-audit"] [data-testid="extension-payment-chat-card"]'),item=card.querySelector('article'),title=item.querySelector('p'),row=card.querySelector('[data-testid="late-extension-payment-breakdown"] div:last-child'),label=row.querySelector('dt'),amount=row.querySelector('dd'),oldTitle=title.textContent,oldLabel=label.textContent;title.textContent='AnExtremelyLongUnbrokenCameraListingNameForThisPayment';label.textContent='AnExtremelyLongUnbrokenAdditionalFeeDescriptionForThisRental';const itemBox=item.getBoundingClientRect(),cardBox=card.getBoundingClientRect(),textBox=label.getBoundingClientRect(),amountBox=amount.getBoundingClientRect(),result={width:document.documentElement.scrollWidth,titleFits:title.scrollWidth<=title.clientWidth+1,labelFits:label.scrollWidth<=label.clientWidth+1,labelRight:textBox.right,amountLeft:amountBox.left,amountRight:amountBox.right,cardRight:cardBox.right,itemWidth:itemBox.width,cardWidth:cardBox.width,amount:amount.textContent,link:card.querySelector('a')?.getAttribute('href')};title.textContent=oldTitle;label.textContent=oldLabel;return result})()`);
          assert(paymentLayout.width<=requestWidth&&paymentLayout.titleFits&&paymentLayout.labelFits&&paymentLayout.labelRight<=paymentLayout.amountLeft&&paymentLayout.amountRight<=paymentLayout.cardRight&&paymentLayout.itemWidth>paymentLayout.cardWidth*.8&&paymentLayout.amount==='£1.00'&&paymentLayout.link==='https://checkout.stripe.com/c/pay/cs_test_extension',`Payment details stay readable and retain the current secure payment link at ${requestWidth}px: ${JSON.stringify(paymentLayout)}`);
          await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>{if(message.dataset.messageId!=='extension-payment-link-audit')message.style.display='none'});document.querySelector('[data-message-id="extension-payment-link-audit"]').scrollIntoView({block:'center'})})()`);await wait(50);
          fs.writeFileSync(`/tmp/dbc-extension-payment-isolated-${requestWidth}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>message.style.display='')})()`);
          await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>{if(message.dataset.messageId!=='extension-request-card-audit')message.style.display='none'});document.querySelector('[data-message-id="extension-request-card-audit"]').scrollIntoView({block:'center'})})()`);await wait(50);
          fs.writeFileSync(`/tmp/dbc-extension-request-refined-${requestWidth}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>message.style.display='')})()`);
        }
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait(50);
        assert(actionLinkAudit.extensionPayment.card&&actionLinkAudit.extensionPayment.text.includes('Team approved your extension')&&actionLinkAudit.extensionPayment.text.includes('Payment needed')&&!actionLinkAudit.extensionPayment.text.includes('Extension approved · pay to confirm'),`The extension card shows the current payment state without duplicated prose: ${JSON.stringify(actionLinkAudit.extensionPayment)}`);
        assert(actionLinkAudit.deliveryQuote.card&&!actionLinkAudit.deliveryQuote.text.includes('One-way delivery quote')&&!actionLinkAudit.deliveryQuote.detailsOpen&&actionLinkAudit.deliveryQuote.details.includes('remains collection-only'),`Pass 6 delivery quotes use one stage card while preserving the original note in collapsed details: ${JSON.stringify(actionLinkAudit.deliveryQuote)}`);
        assert(actionLinkAudit.equipmentSwap.card&&!actionLinkAudit.equipmentSwap.text.includes('proposed replacing')&&!actionLinkAudit.equipmentSwap.detailsOpen&&actionLinkAudit.equipmentSwap.details.includes('Nothing has been charged or refunded'),`Pass 6 equipment changes use one stage card while keeping the original decision text available on demand: ${JSON.stringify(actionLinkAudit.equipmentSwap)}`);
        assert(actionLinkAudit.attachment.filenameCount===1&&!actionLinkAudit.attachment.text.includes('Attachment:')&&actionLinkAudit.pendingAttachment.includes('Attachment: upload still processing'),`Pass 6 published files show one filename in the preview while incomplete uploads retain the fallback message: ${JSON.stringify({attachment:actionLinkAudit.attachment,pending:actionLinkAudit.pendingAttachment})}`);
        assert(actionLinkAudit.extensionFallback.text.includes('Extension request details are unavailable')&&!actionLinkAudit.extensionFallback.card,`Pass 6 missing structured extension data keeps its ordinary fallback copy visible: ${JSON.stringify(actionLinkAudit.extensionFallback)}`);
        assert(actionLinkAudit.extension.some(anchor=>anchor.href==='https://checkout.stripe.com/c/pay/cs_test_extension'&&anchor.target==='_blank'&&anchor.rel==='noopener noreferrer'),`Pass 6 a valid Stripe extension checkout remains clickable from its action card: ${JSON.stringify(actionLinkAudit)}`);
        assert(actionLinkAudit.paylink.some(anchor=>anchor.href==='https://checkout.stripe.com/c/pay/cs_test_paylink'&&anchor.target==='_blank'&&anchor.rel==='noopener noreferrer'),`Pass 6 a valid Stripe paylink remains clickable: ${JSON.stringify(actionLinkAudit)}`);
        assert(actionLinkAudit.extension.every(anchor=>anchor.height>=44)&&actionLinkAudit.paylink.every(anchor=>anchor.height>=44)&&actionLinkAudit.cart.every(anchor=>anchor.height>=44)&&actionLinkAudit.catalogue.filter(item=>item.href).every(item=>item.actionHeight>=43.9),`Pass 6 payment, checkout and catalogue actions meet the 44px touch target within fractional pixel rounding: ${JSON.stringify(actionLinkAudit)}`);
        const cardBeforeDetails=await client.evaluate(`['delivery-quote-audit','equipment-swap-audit'].map(id=>{const message=document.querySelector('[data-message-id="'+id+'"]'),card=message?.querySelector('[data-testid="fixture-delivery-quote-card"],[data-testid="fixture-rental-swap-card"]'),details=message?.querySelector('[data-testid="structured-message-details"]');return !!card&&!!details&&!!(card.compareDocumentPosition(details)&Node.DOCUMENT_POSITION_FOLLOWING)})`);
        assert.deepEqual(cardBeforeDetails,[true,true],'Delivery and swap cards precede their optional original message details');
        assert(actionLinkAudit.evilPaylink.length===0,`Pass 6 a Stripe lookalike host never becomes a payment button: ${JSON.stringify(actionLinkAudit)}`);
        assert(actionLinkAudit.cart.some(anchor=>anchor.href==='/cart/quote/'+'Q'.repeat(43))&&!actionLinkAudit.evilCart,`Pass 6 only valid opaque first-party cart paths render: ${JSON.stringify(actionLinkAudit)}`);
        const kitLayout=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="cart-link-audit"] [data-testid="customer-checkout-cart-card"]'),item=card.querySelector('article'),title=item.querySelector('p'),image=item.querySelector('img'),link=card.querySelector('a'),original=title.textContent;title.textContent='A very long professional cinema camera and lens rental listing name that must remain readable on a small screen';const bounds=card.getBoundingClientRect(),row=item.getBoundingClientRect(),picture=image.getBoundingClientRect(),text=title.getBoundingClientRect(),button=link.getBoundingClientRect(),result={text:card.innerText,image:image.getAttribute('src'),documentWidth:document.documentElement.scrollWidth,cardLeft:bounds.left,cardRight:bounds.right,rowWidth:row.width,cardWidth:bounds.width,imageRight:picture.right,titleLeft:text.left,titleRight:text.right,titleHeight:title.clientHeight,titleScroll:title.scrollHeight,buttonHeight:button.height,buttonWidth:button.width};title.textContent=original;return result})()`);
        assert(kitLayout.image&&kitLayout.text.includes('£24.00')&&/does not reserve stock/i.test(kitLayout.text),`Kit card retains its listing image, indicative total and stock disclosure: ${JSON.stringify(kitLayout)}`);
        assert(kitLayout.documentWidth<=390&&kitLayout.rowWidth>kitLayout.cardWidth*.85&&kitLayout.imageRight<=kitLayout.titleLeft&&kitLayout.titleRight<=kitLayout.cardRight&&kitLayout.titleScroll<=kitLayout.titleHeight+1&&kitLayout.buttonHeight>=44,`Single-item kit card uses its width without clipping long names or overlapping: ${JSON.stringify(kitLayout)}`);
        const kitImageFit=await client.evaluate(`getComputedStyle(document.querySelector('[data-message-id="cart-link-audit"] [data-testid="customer-checkout-cart-card"] img')).objectFit`);
        assert(kitImageFit==='contain',`Kit listing photographs must remain fully visible rather than cropped: ${kitImageFit}`);
        await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>{if(message.dataset.messageId!=='cart-link-audit')message.style.display='none'});document.querySelector('[data-message-id="cart-link-audit"]').scrollIntoView({block:'center'})})()`);await wait(100);
        fs.writeFileSync('/tmp/dbc-chat-kit-checkout-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        for(const width of [320,768]){
          await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600}); await wait(100);
          const geometry=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="cart-link-audit"] [data-testid="customer-checkout-cart-card"]'),button=card.querySelector('a'),title=card.querySelector('article p'),rect=card.getBoundingClientRect(),action=button.getBoundingClientRect();return{documentWidth:document.documentElement.scrollWidth,cardLeft:rect.left,cardRight:rect.right,cardWidth:card.clientWidth,contentWidth:card.scrollWidth,titleWidth:title.getBoundingClientRect().width,buttonHeight:action.height}})()`);
          assert(geometry.documentWidth<=width&&geometry.cardLeft>=0&&geometry.cardRight<=width&&geometry.contentWidth<=geometry.cardWidth+1&&geometry.titleWidth>=45&&geometry.buttonHeight>=44,`Kit card remains readable and its action usable at ${width}px: ${JSON.stringify(geometry)}`);
          fs.writeFileSync(`/tmp/dbc-chat-kit-checkout-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait(100);
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
        const kitFocus=await client.evaluate(`(()=>{const link=document.querySelector('[data-message-id="cart-link-audit"] [data-testid="customer-checkout-cart-card"] a');link.focus();return{focused:document.activeElement===link,visible:link.matches(':focus-visible'),outline:getComputedStyle(link).outlineStyle}})()`);
        assert(kitFocus.focused&&kitFocus.visible&&kitFocus.outline!=='none',`Kit action exposes keyboard focus: ${JSON.stringify(kitFocus)}`);
        await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>message.style.display='')})()`);
        assert(actionLinkAudit.catalogue.some(item=>item.title==='Sony FX3 camera'&&item.availability==='1 available'&&item.href==='/gear/sony-fx3'),`Pass 6 valid catalog listings retain their checked quantity and safe first-party action: ${JSON.stringify(actionLinkAudit.catalogue)}`);
        const minimumCard=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card"]');const badge=card?.querySelector('[data-testid="gaffer-catalogue-availability"]');return {text:card?.innerText??'',badge:badge?.innerText??'',href:card?.querySelector('a')?.getAttribute('href'),overflow:document.documentElement.scrollWidth>innerWidth,identity:document.querySelector('.site-head strong')?.innerText,font:getComputedStyle(card).fontFamily}})()`);
        assert.match(minimumCard.text,/Dates: 2 Jan 2030 – 4 Jan 2030/, 'Gear suggestions show human-readable quoted dates');
        assert.equal(minimumCard.identity,'DB CINEMA');
        assert.match(minimumCard.font,/Arial/i);
        assert.equal(minimumCard.badge,'3-day minimum');
        assert.equal(minimumCard.href,'/gear/sony-fx3');
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card-link"]').getAttribute('aria-label')`),'View Sony FX3 camera','The link identifies its listing without claiming it immediately adds to the basket');
        assert.match(minimumCard.text,/View listing/);
        assert(!minimumCard.overflow&&!minimumCard.text.includes('Open for dates')&&!minimumCard.text.includes('for 1 day'));
        const longCategoryLayout=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card"]'),badge=card.querySelector('[data-testid="gaffer-catalogue-availability"]'),category=badge.previousElementSibling,original=category.textContent;category.textContent='ProfessionalCameraAccessoriesAndLongUnbrokenCategoryName';const first=category.getBoundingClientRect(),second=badge.getBoundingClientRect(),bounds=card.getBoundingClientRect(),result={left:first.left,right:first.right,top:first.top,bottom:first.bottom,badgeLeft:second.left,badgeRight:second.right,badgeTop:second.top,badgeBottom:second.bottom,cardLeft:bounds.left,cardRight:bounds.right};category.textContent=original;return result})()`);
        assert(longCategoryLayout.left>=longCategoryLayout.cardLeft-1&&longCategoryLayout.right<=longCategoryLayout.cardRight+1&&(longCategoryLayout.right<=longCategoryLayout.badgeLeft+1||longCategoryLayout.bottom<=longCategoryLayout.badgeTop+1||longCategoryLayout.badgeBottom<=longCategoryLayout.top+1),`Long category and badge never overlap or leave the card: ${JSON.stringify(longCategoryLayout)}`);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="minimum-rental-audit"]').innerText`),/Not reserved · final price confirmed at checkout/);
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-message-id="minimum-rental-audit"]').innerText`),/Availability is a live check/);
        await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelector('[data-testid="rental-items-in-chat"]')?.style.setProperty('display','none');document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>{if(message.dataset.messageId!=='minimum-rental-audit')message.style.display='none'});document.querySelector('[data-message-id="minimum-rental-audit"]').scrollIntoView({block:'start',behavior:'instant'})})()`);await wait(180);
        const recommendationLayout=await client.evaluate(`(()=>{const message=document.querySelector('[data-message-id="minimum-rental-audit"]'),pane=document.querySelector('[aria-label="Rental conversation"]'),meta=message.querySelector('[class*="messageMeta"]'),card=message.querySelector('[data-testid="gaffer-catalogue-card"]'),composer=document.querySelector('[data-testid="renter-chat-composer"]'),m=meta.getBoundingClientRect(),p=pane.getBoundingClientRect(),c=card.getBoundingClientRect(),f=composer.getBoundingClientRect();return {metaTop:m.top,paneTop:p.top,paneBottom:p.bottom,composerTop:f.top,cardLeft:c.left,cardRight:c.right,cardWidth:c.width,viewport:innerWidth,copyBackground:getComputedStyle(message.querySelector('.management-conversation-message-copy')).backgroundColor}})()`);
        assert(recommendationLayout.metaTop>=recommendationLayout.paneTop-1&&recommendationLayout.paneBottom<=recommendationLayout.composerTop+1&&recommendationLayout.cardLeft>=0&&recommendationLayout.cardRight<=recommendationLayout.viewport&&recommendationLayout.cardWidth>=200,`Recommendation must fit between the conversation header and composer: ${JSON.stringify(recommendationLayout)}`);
        const chrome=await client.evaluate(`(()=>{const scope=document.querySelector('[data-conversation-scope]'),measure=element=>element.getBoundingClientRect().height;return {header:measure(scope.querySelector('header')),handover:measure(scope.querySelector('[data-testid="renter-handover-details"]')),booking:measure(scope.querySelector('[data-testid="rental-stage"]').parentElement),messages:measure(scope.querySelector('[aria-label="Rental conversation"]'))}})()`);
        assert(chrome.header<=60&&chrome.handover<=52&&chrome.booking<=58&&chrome.messages>=180,`Mobile rental context stays compact without sacrificing the chat: ${JSON.stringify(chrome)}`);
        assert.equal(recommendationLayout.copyBackground,'rgba(0, 0, 0, 0)');
        assert(await client.evaluate(`(()=>{const message=document.querySelector('[data-message-id="minimum-rental-audit"]'),surface=message.querySelector('[data-testid="gaffer-catalogue-message-card"]'),intro=message.querySelector('[data-testid="gaffer-catalogue-intro"]'),listing=message.querySelector('[data-testid="gaffer-catalogue-card"]');return !!surface&&!!intro&&!!listing&&intro.innerText.includes('three-day minimum')&&surface.contains(intro)&&surface.contains(listing)&&getComputedStyle(surface).borderTopStyle!=='none'})()`),'The original recommendation text and real listing card share one branded frosted response');
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:true});await wait(100);
        const suggestionDetails=await client.evaluate(`(()=>{const suggestion=document.querySelector('[data-message-id="minimum-rental-audit"] [aria-label="Gaffer gear suggestions"]'),details=suggestion.querySelector('details'),image=suggestion.querySelector('img'),box=image.getBoundingClientRect();return{hasDetails:!!details,availability:suggestion.innerText,imageAlt:image.alt,imageWidth:box.width,imageHeight:box.height,ratio:box.width/box.height}})()`);
        fs.writeFileSync('/tmp/dbc-gaffer-minimum-rental-card-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert(!suggestionDetails.hasDetails&&suggestionDetails.availability.includes('Not reserved · final price confirmed at checkout.')&&suggestionDetails.imageAlt==='Sony FX3 camera listing photo'&&Math.abs(suggestionDetails.ratio-1)<0.05,`At 320px the concise card shows its real listing photo in a compact square tile, with availability and checkout caveat visible: ${JSON.stringify(suggestionDetails)}`);
        const catalogueHeader=await client.evaluate(`(()=>{const label=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-label"]'),box=label.getBoundingClientRect();return{text:label.innerText,height:box.height,lineHeight:parseFloat(getComputedStyle(label).lineHeight)}})()`);
        assert(catalogueHeader.text.toLowerCase()==='gear match'&&catalogueHeader.height<=catalogueHeader.lineHeight+1,`The branded catalogue header remains on one line at 320px: ${JSON.stringify(catalogueHeader)}`);
        const imageLayout=await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]').getBoundingClientRect(),image=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card"] img').getBoundingClientRect();return {top:image.top,bottom:image.bottom,paneTop:pane.top,paneBottom:pane.bottom}})()`);
        assert(imageLayout.top>=imageLayout.paneTop-1&&imageLayout.bottom<=imageLayout.paneBottom+1,`The listing image is not hidden behind the chat header or composer: ${JSON.stringify(imageLayout)}`);
        fs.writeFileSync('/tmp/dbc-gaffer-minimum-rental-intro-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait(100);
        fs.writeFileSync('/tmp/dbc-gaffer-minimum-rental-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]'),button=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card-link"]');pane.scrollTop+=button.getBoundingClientRect().bottom-pane.getBoundingClientRect().bottom+8})()`);await wait(100);
        const visibleGearAction=await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]'),button=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card-link"]'),bounds=button.getBoundingClientRect(),viewport=pane.getBoundingClientRect();return{top:bounds.top,bottom:bounds.bottom,height:bounds.height,paneTop:viewport.top,paneBottom:viewport.bottom,href:button.getAttribute('href')}})()`);
        assert(visibleGearAction.height>=43.9&&visibleGearAction.top>=visibleGearAction.paneTop-1&&visibleGearAction.bottom<=visibleGearAction.paneBottom+1&&visibleGearAction.href==='/gear/sony-fx3',`The real listing action scrolls fully above the composer: ${JSON.stringify(visibleGearAction)}`);
        fs.writeFileSync('/tmp/dbc-gaffer-minimum-rental-action-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`(()=>{const button=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card-link"]');button.addEventListener('click',event=>{window.fixtureGearLink=event.currentTarget.getAttribute('href');event.preventDefault()},{once:true});button.click()})()`);assert.equal(await client.evaluate('window.fixtureGearLink'),'/gear/sony-fx3','The visible gear action activates its first-party listing link');
        assert(actionLinkAudit.catalogue.some(item=>item.title==='Unsafe listing'&&item.availability==='Listing unavailable'&&!item.href&&!item.quotes)&&actionLinkAudit.catalogue.some(item=>item.title==='Missing route'&&item.availability==='Listing unavailable'&&!item.href&&!item.quotes),`Pass 6 malformed or missing listing paths have no availability claim, quote copy, or action link: ${JSON.stringify(actionLinkAudit.catalogue)}`);
        const pricedSuggestion=await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]')?.innerText??''`);
        assert.match(pricedSuggestion,/Dates: 2 Jan 2030 – 3 Jan 2030/,'A historical quote shows the dates it applies to');
        assert.match(pricedSuggestion,/Same-day charge £9\.00/,'A member quote displays its own same-day fee rather than the standard fee');
        fs.writeFileSync('/tmp/dbc-renter-chat-link-buttons-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:640,deviceScaleFactor:1,mobile:true});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="extension-payment-link-audit"]')`);i++)await wait(50);
        await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>{if(message.dataset.messageId!=='minimum-rental-audit')message.style.display='none'});document.querySelector('[data-message-id="minimum-rental-audit"]').scrollIntoView({block:'start'})})()`);await wait(100);
        const compactIntro=await client.evaluate(`(()=>{const message=document.querySelector('[data-message-id="minimum-rental-audit"]'),intro=message.querySelector('[data-testid="gaffer-catalogue-intro"]'),card=message.querySelector('[data-testid="gaffer-catalogue-card"]'),text=intro.getBoundingClientRect(),listing=card.getBoundingClientRect();return{width:document.documentElement.scrollWidth,introRight:text.right,introBottom:text.bottom,cardTop:listing.top,cardRight:listing.right,copyPadding:getComputedStyle(message.querySelector('.management-conversation-message-copy')).paddingLeft}})()`);
        assert(compactIntro.width<=320&&compactIntro.introRight<=320&&compactIntro.cardRight<=320&&compactIntro.introBottom<=compactIntro.cardTop&&compactIntro.copyPadding==='0px',`At 320px intro and real listing do not overlap or nest a duplicate bubble: ${JSON.stringify(compactIntro)}`);
        const compactHeader=await client.evaluate(`(()=>{const header=document.querySelector('[data-conversation-scope] header'),title=header.querySelector('h3'),range=document.createRange();range.selectNodeContents(title);const titleRect=title.getBoundingClientRect(),line=range.getBoundingClientRect(),headerRect=header.getBoundingClientRect();return {text:title.innerText,titleLeft:titleRect.left,titleRight:titleRect.right,textRight:line.right,titleHeight:titleRect.height,lineHeight:parseFloat(getComputedStyle(title).lineHeight),headerHeight:headerRect.height}})()`);
        assert(compactHeader.text==='DB Cinema Rentals'&&compactHeader.textRight<=compactHeader.titleRight+1&&compactHeader.titleHeight<=compactHeader.lineHeight+1&&compactHeader.headerHeight<=69,`The complete business name fits on one line without expanding the 320px chat header: ${JSON.stringify(compactHeader)}`);
        const longBookingHeader=await client.evaluate(`(()=>{const strip=document.querySelector('[data-conversation-scope] [class*="RentalConversation_bookingStrip"]'),title=strip.querySelector('h4'),stage=strip.querySelector('[class*="RentalConversation_stage"]');title.dataset.originalText=title.textContent;title.textContent='2x Sony FX3 Full Frame Cinema Cameras with 24–70mm GM Lenses and Tripods';const t=title.getBoundingClientRect(),s=stage.getBoundingClientRect(),b=strip.getBoundingClientRect();return {titleLeft:t.left,titleRight:t.right,stageLeft:s.left,stageRight:s.right,stripRight:b.right,titleHeight:t.height,stripHeight:b.height,scrollWidth:document.documentElement.scrollWidth}})()`);
        assert(longBookingHeader.titleRight<=longBookingHeader.stageLeft+1&&longBookingHeader.stageRight<=longBookingHeader.stripRight&&longBookingHeader.scrollWidth<=320&&longBookingHeader.stripHeight<=80,`A long booking title does not crowd the status or consume the conversation: ${JSON.stringify(longBookingHeader)}`);
        fs.writeFileSync('/tmp/dbc-long-booking-title-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`(()=>{const title=document.querySelector('[data-conversation-scope] [class*="RentalConversation_bookingStrip"] h4');title.textContent=title.dataset.originalText;delete title.dataset.originalText})()`);
        fs.writeFileSync('/tmp/dbc-gaffer-minimum-rental-refined-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]'),button=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card-link"]');pane.scrollTop+=button.getBoundingClientRect().bottom-pane.getBoundingClientRect().bottom+8})()`);await wait(100);
        const narrowAction=await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]'),button=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card-link"]'),rect=button.getBoundingClientRect(),viewport=pane.getBoundingClientRect(),hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);return{top:rect.top,bottom:rect.bottom,height:rect.height,paneTop:viewport.top,paneBottom:viewport.bottom,reachable:!!hit&&button.contains(hit),href:button.getAttribute('href')}})()`);
        assert(narrowAction.height>=43.9&&narrowAction.top>=narrowAction.paneTop-1&&narrowAction.bottom<=narrowAction.paneBottom+1&&narrowAction.reachable&&narrowAction.href==='/gear/sony-fx3',`At 320px the real listing action is fully visible and not covered by the composer: ${JSON.stringify(narrowAction)}`);
        const categoryFit=await client.evaluate(`(()=>{const badge=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-availability"]'),category=badge.previousElementSibling,rect=category.getBoundingClientRect();return{text:category.innerText,height:rect.height,lineHeight:parseFloat(getComputedStyle(category).lineHeight)}})()`);
        assert(categoryFit.text.toLowerCase()==='cameras'&&categoryFit.height<=categoryFit.lineHeight+1,`A short category label stays on one line at 320px: ${JSON.stringify(categoryFit)}`);
        fs.writeFileSync('/tmp/dbc-gaffer-minimum-rental-action-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>message.style.display='')})()`);
        await client.evaluate(`(()=>{const pane=document.querySelector('[data-conversation-scope] [class*="RentalConversation_messages"]'),message=document.querySelector('[data-message-id="extension-request-card-audit"]');if(pane&&message)pane.scrollTop+=message.getBoundingClientRect().top-pane.getBoundingClientRect().top-12})()`); await wait(100);
        const compactCards=await client.evaluate(`(()=>{const message=id=>document.querySelector('[data-message-id="'+id+'"]'),request=message('extension-request-card-audit'),payment=message('extension-payment-link-audit'),attachment=message('attachment-copy-audit'),delivery=message('delivery-quote-audit'),swap=message('equipment-swap-audit'),pane=document.querySelector('[data-conversation-scope] [class*="RentalConversation_messages"]');return{viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,requestCard:request?.querySelector('[data-testid="extension-request-chat-card"]')?.getBoundingClientRect().toJSON(),paymentCard:payment?.querySelector('[data-testid="extension-payment-chat-card"]')?.getBoundingClientRect().toJSON(),deliveryCard:delivery?.querySelector('[data-testid="fixture-delivery-quote-card"]')?.getBoundingClientRect().toJSON(),swapCard:swap?.querySelector('[data-testid="fixture-rental-swap-card"]')?.getBoundingClientRect().toJSON(),attachment:attachment?.innerText,scrollPane:pane?.getBoundingClientRect().toJSON()}})()`);
        assert(compactCards.viewport===320&&compactCards.documentWidth<=320&&compactCards.requestCard?.width>=250&&compactCards.paymentCard?.width>0&&compactCards.requestCard.right<=320&&compactCards.paymentCard.right<=320,`Pass 6 structured extension cards fit the narrow 320px mobile viewport and leave room for item details: ${JSON.stringify(compactCards)}`);
        assert(compactCards.deliveryCard?.width>0&&compactCards.swapCard?.width>0&&compactCards.deliveryCard.right<=320&&compactCards.swapCard.right<=320,`Pass 6 stage-specific system cards stay inside the 320px renter chat: ${JSON.stringify(compactCards)}`);
        assert((compactCards.attachment.match(/call-sheet\.pdf/g)??[]).length===1,`Pass 6 the attachment preview stays single-copy at 320px: ${JSON.stringify(compactCards)}`);
        await client.evaluate(`(()=>{const pane=document.querySelector('[data-conversation-scope] [class*="RentalConversation_messages"]'),message=document.querySelector('[data-message-id="delivery-quote-audit"]');if(pane&&message)pane.scrollTop+=message.getBoundingClientRect().top-pane.getBoundingClientRect().top-12})()`);await wait(100);
        fs.writeFileSync('/tmp/dbc-renter-stage-cards-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        fs.writeFileSync('/tmp/dbc-renter-chat-structured-cards-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="extension-payment-glyph"]'), '::after').animationName`),'none','extension payment ornament respects reduced motion');
        await client.cmd('Emulation.setEmulatedMedia',{features:[]});
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-payment-chat-link"]').textContent.trim()`),'Pay extension securely','Opening Stripe must not promise that the extension is already confirmed');
        const paymentFocus=await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="extension-payment-chat-link"]');link.focus();return {height:link.getBoundingClientRect().height,href:link.href,target:link.target,rel:link.rel}})()`);
        assert(paymentFocus.height>=44&&paymentFocus.href.startsWith('https://checkout.stripe.com/')&&paymentFocus.target==='_blank'&&paymentFocus.rel.includes('noopener'),'payment target remains safe and touch-sized');
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9,modifiers:8});
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
        assert(await client.evaluate(`(()=>{const link=document.querySelector('[data-testid="extension-payment-chat-link"]');return document.activeElement===link&&link.matches(':focus-visible')&&getComputedStyle(link).outlineStyle!=='none'})()`),'extension payment has visible keyboard focus');
        await client.evaluate(`(()=>{const pane=document.querySelector('[data-conversation-scope] [class*="RentalConversation_messages"]'),message=document.querySelector('[data-message-id="extension-payment-link-audit"]');if(pane&&message)pane.scrollTop+=message.getBoundingClientRect().top-pane.getBoundingClientRect().top-12})()`);await wait(100);
        fs.writeFileSync('/tmp/dbc-extension-payment-chat-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[data-testid="extension-payment-chat-link"]').scrollIntoView({block:'center'})`);await wait(100);
        fs.writeFileSync('/tmp/dbc-extension-payment-chat-action-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
    }
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="extension-payment-chat-link"]')`);i++)await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-message-id="extension-payment-link-audit"]').innerText`), /keep your original return time until we confirm the change/i, 'Payment alone must not be presented as confirmation');
    assert.match(await client.evaluate(`document.querySelector('[data-message-id="extension-payment-link-audit"]').textContent`),/Proposed return[\s\S]*Offer total/i,'An unpaid offer presents its date and amount as a proposal');
    assert.equal(await client.evaluate(`document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-availability"]')?.innerText`),'3-day minimum');
    await client.evaluate(`document.querySelector('[data-message-id="minimum-rental-audit"]').scrollIntoView({block:'center'})`);await wait(100);
    fs.writeFileSync('/tmp/dbc-gaffer-minimum-rental-1280.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`(()=>{const pane=document.querySelector('[data-conversation-scope] [class*="RentalConversation_messages"]'),message=document.querySelector('[data-message-id="extension-payment-link-audit"]');if(pane&&message)pane.scrollTop+=message.getBoundingClientRect().top-pane.getBoundingClientRect().top-12})()`);await wait(100);
    fs.writeFileSync('/tmp/dbc-extension-payment-chat-desktop.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="extension-payment-chat-link"]').scrollIntoView({block:'center'})`);await wait(100);
    fs.writeFileSync('/tmp/dbc-extension-payment-chat-action-desktop.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    for (const [query, expected] of [['extension-status=applied','Confirmed'],['extension-status=withdrawn','Withdrawn'],['extension-status=declined','Declined'],['extension-status=refund_pending','Refund processing'],['extension-expired=1','Payment link expired'],['extension-status=loading','Checking status'],['extension-status=missing','Status unavailable']]) {
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&${query}`});
      for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="extension-payment-status"]')`);attempt++)await wait(50);
      if(query==='extension-expired=1') for(let attempt=0;attempt<100&&await client.evaluate(`document.querySelector('[data-testid="extension-payment-status"]')?.textContent==='Checking status'`);attempt++)await wait(50);
      const state=await client.evaluate(`({payment:document.querySelector('[data-message-id="extension-payment-link-audit"] [data-testid="extension-payment-status"]')?.textContent,card:document.querySelector('[data-message-id="extension-payment-link-audit"] [data-testid="extension-payment-chat-card"]')?.textContent,request:document.querySelector('[data-message-id="extension-request-card-audit"] [data-testid="extension-request-status"]')?.textContent,link:document.querySelector('[data-testid="extension-payment-chat-link"]')?.getAttribute('href')})`);
      assert.equal(state.payment,expected,`The payment card reflects ${query}`);
      assert.equal(state.request,expected,`The request card reflects ${query}`);
      assert.equal(state.link,undefined,`A ${query} extension has no payment action`);
      const showsPaymentDetails=['extension-status=applied','extension-status=refund_pending'].includes(query);
      if (query==='extension-status=applied') assert.match(state.card,/Extension return/);
      else if (query==='extension-status=refund_pending') assert.doesNotMatch(state.card,/Proposed return/,'Refund processing hides the superseded return proposal');
      else assert.doesNotMatch(state.card,/£|Proposed return/,`${query} hides the unavailable quote`);
      if(query==='extension-status=applied')assert.match(state.card,/Earlier extension/i,'A confirmed older payment card is distinguished from the other current request');
      if(showsPaymentDetails)assert.match(state.card,query==='extension-status=applied'?/Paid by card/:/Original card payment/);assert.doesNotMatch(state.card,/Amount due/,`${query} does not assert a current outstanding amount`);
      if(query==='extension-status=applied'){
        for(const width of [320,390]){
          await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:true});
          await client.evaluate(`document.querySelector('[data-message-id="extension-payment-link-audit"] [data-testid="extension-payment-status"]').scrollIntoView({block:'center'})`);await wait(500);
          const layout=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="extension-payment-link-audit"] [data-testid="extension-payment-chat-card"]'),bounds=card.getBoundingClientRect();return{width:document.documentElement.scrollWidth,cardWidth:card.scrollWidth,clientWidth:card.clientWidth,left:bounds.left,right:bounds.right}})()`);
          assert(layout.width<=width&&layout.cardWidth<=layout.clientWidth+1&&layout.left>=0&&layout.right<=width,`Applied payment card fits at ${width}px: ${JSON.stringify(layout)}`);
          fs.writeFileSync(`/tmp/dbc-extension-payment-history-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
      }
    }
    await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
    for(const [suffix,expected,accept,payment] of [['late-status=applied','Your extension is confirmed.',false,false],['late-status=withdrawn','Withdrawn',false,false],['late-status=declined','Declined',false,false],['late-expired=1','This offer has expired',false,false],['late-status=approved','original return time',true,false],['late-status=awaiting_payment','original return time',false,false],['extension-status=loading','Checking status',false,false],['extension-status=missing','Status unavailable',false,false]]) {
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&${suffix}`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-status"]')`);i++)await wait(50);
      if(suffix.startsWith('late-')) for(let i=0;i<100&&await client.evaluate(`document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-status"]')?.textContent.includes('Checking')`);i++)await wait(50);
      const state=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-offer"]');return {text:card?.innerText??'',accept:!!card?.querySelector('[data-testid="late-extension-accept"]'),payment:!!card?.querySelector('[data-testid="late-extension-payment-link"]'),width:document.documentElement.scrollWidth}})()`);
      assert(state.text.includes(expected)&&state.accept===accept&&state.payment===payment&&state.width<=390,`Late offer follows authorized request state ${suffix}: ${JSON.stringify(state)}`);
      if (suffix === 'late-status=awaiting_payment') {
        const recovery = await client.evaluate(`document.querySelector('[data-message-id="malformed-late-payment-audit"] [data-testid="extension-payment-unavailable"]')?.innerText ?? ''`);
        assert.match(recovery, /payment details are unavailable/i, 'A malformed newer payment instruction fails closed and offers recovery instead of an older payment link');
      }
      const showsQuote=accept||payment||suffix==='late-status=applied'||suffix==='late-status=awaiting_payment';
      assert.equal(state.text.includes('Offer total'),showsQuote,'Only an actionable or confirmed offer displays quote details');
      assert.doesNotMatch(state.text,/Amount to pay/,'A completed, expired or unchecked offer does not falsely imply an outstanding payment');
      if(showsQuote)assert.match(state.text,suffix==='late-status=applied'?/Extension return/:/Proposed return/,'The new return is not presented as confirmed before application');
      else assert.doesNotMatch(state.text,/£|Proposed return/,'Unavailable quote details stay hidden');
      if (suffix === 'late-status=approved' || suffix === 'late-status=awaiting_payment') assert.match(state.text, /original return time remains in place until the extension is confirmed/i);
      if(suffix==='late-status=applied'){
        for(const multiWidth of [320,390]){
          await client.cmd('Emulation.setDeviceMetricsOverride',{width:multiWidth,height:844,deviceScaleFactor:1,mobile:true});
          await client.evaluate(`document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-status"]').scrollIntoView({block:'center'})`);await wait(500);
          const multi=await client.evaluate(`(()=>{const expander=document.querySelector('[data-testid="extension-request-expander"]'),summary=expander.querySelector('summary'),card=document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-offer"]'),chat=document.querySelector('[aria-label="Rental conversation"]'),panel=expander.getBoundingClientRect(),body=chat.getBoundingClientRect();return{open:expander.open,summary:summary.innerText,card:card.innerText,panelBottom:panel.bottom,chatTop:body.top,chatHeight:body.height,docWidth:document.documentElement.scrollWidth}})()`);
          assert(!multi.open&&multi.summary.includes('Current extension request')&&multi.summary.includes('payment required')&&multi.summary.includes('Sony 24–70mm lens')&&/earlier extension/i.test(multi.card)&&multi.card.includes('Sony FX3 camera')&&multi.card.includes('Your extension is confirmed')&&multi.panelBottom<=multi.chatTop+1&&multi.chatHeight>=180&&multi.docWidth<=multiWidth,`Independent current and earlier requests remain identifiable without obscuring chat at ${multiWidth}px: ${JSON.stringify(multi)}`);
          const compactExtension=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="rental-extension-panel"]'),summary=panel.querySelector('summary');return{height:panel.getBoundingClientRect().height,text:panel.innerText,summaryHeight:summary.getBoundingClientRect().height}})()`);
          assert(compactExtension.height<=100&&compactExtension.summaryHeight>=44&&!compactExtension.text.includes('Extend rental'),`Current extension controls avoid a duplicate header and leave room for chat at ${multiWidth}px: ${JSON.stringify(compactExtension)}`);
          fs.writeFileSync(`/tmp/dbc-extension-multiple-requests-${multiWidth}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
        await client.evaluate(`document.querySelector('[data-testid="extension-request-expander"] summary').click()`);await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-request-expander"]').open`),true,'The current payment request expands accessibly');
        assert.match(await client.evaluate(`document.querySelector('[data-testid="extension-request-status"]').innerText`),/payment link is in the chat above/i,'Opening the summary retains the current payment route');
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
      }
    }
    for(const [suffix,panelText,cardText,action] of [['','Awaiting your acceptance','original return time',true],['&late-expired=1','Offer expired or unavailable','This offer has expired',false],['&late-status=applied','Extension confirmed','Your extension is confirmed',false]]) {
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&only-late=1${suffix}`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="rental-extension-panel"] [data-testid="extension-request-status"]')`);i++)await wait(50);
      await client.evaluate(`document.querySelector('[data-testid="extension-request-expander"] summary').click()`);await wait(50);
      const state=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="rental-extension-panel"] [data-testid="extension-request-status"]'),card=document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-offer"]');return {panel:panel?.innerText??'',card:card?.innerText??'',action:!!card?.querySelector('[data-testid="late-extension-accept"]')}})()`);
      assert(state.panel.includes(panelText)&&state.card.includes(cardText)&&state.action===action,`A single offer has consistent panel and chat status ${suffix}: ${JSON.stringify(state)}`);
    }
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?verification-needs-input=1`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="verification-requires_input-card"]')`);i++)await wait(50);
    const updateCard=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-requires_input-card"]'),bubble=card?.closest('.management-conversation-message-copy');return{visible:card?.innerText,details:!!card?.querySelector('[data-testid="verification-update-details"]'),padding:getComputedStyle(bubble).paddingLeft,border:getComputedStyle(bubble).borderTopWidth,link:card?.querySelector('[data-testid="verification-resubmit-link"]')?.getAttribute('href'),help:card?.querySelector('[data-testid="verification-help-reply"]')?.innerText,width:document.documentElement.scrollWidth}})()`);
    assert(updateCard.visible?.includes('Verification status')&&updateCard.visible?.includes('Proof of address')&&updateCard.visible?.includes('Upload needed')&&updateCard.visible?.includes('Complete the requested checks to continue')&&updateCard.visible?.includes('Replace proof of address')&&!updateCard.details&&updateCard.padding==='0px'&&updateCard.border==='0px'&&updateCard.link==='/account/verification/booking-camera'&&updateCard.help==='Ask the team'&&updateCard.width<=390,`Verification updates clearly identify the required replacement and recovery actions: ${JSON.stringify(updateCard)}`);
    const verificationLayout=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-requires_input-card"]'),action=card.querySelector('[data-testid="verification-resubmit-link"]'),bounds=card.getBoundingClientRect(),button=action.getBoundingClientRect();return{fits:card.scrollWidth<=card.clientWidth+1,actionHeight:button.height,actionLeft:button.left,actionRight:button.right,cardLeft:bounds.left,cardRight:bounds.right}})()`);
    assert(verificationLayout.fits&&verificationLayout.actionHeight>=43.99&&verificationLayout.actionLeft>=verificationLayout.cardLeft-1&&verificationLayout.actionRight<=verificationLayout.cardRight+1,`Verification action is touch-sized and contained: ${JSON.stringify(verificationLayout)}`);
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    const reducedMotionGlyph=await client.evaluate(`(()=>{const glyph=document.querySelector('[data-testid="verification-requires_input-card"] [data-testid="verification-recovery-reason"] svg');return !glyph||getComputedStyle(glyph).display==='none'||getComputedStyle(glyph).animationName==='none'})()`);
    assert(reducedMotionGlyph,'Any visible verification glyph stays still under reduced motion');
    await client.cmd('Emulation.setEmulatedMedia',{features:[]});
    fs.writeFileSync('/tmp/dbc-renter-verification-update-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="verification-help-reply"]').click()`);
    assert(await client.evaluate(`document.activeElement===document.querySelector('textarea[aria-label="Message"]')`),'Ask the team opens the existing chat composer without sending a message');
    await checkVerificationVisuals([390]);
    await checkBoard06(390);
    await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?send-error=1`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')`);i++)await wait(50);
    await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Please help');field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await client.evaluate(`document.querySelector('[data-conversation-scope] button[aria-label="Send message"]').click()`);
    for(let i=0;i<60&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-chat-error"]')`);i++)await wait(50);
    const safeSendError=await client.evaluate(`(()=>{const error=document.querySelector('[data-testid="renter-chat-error"]'),links=[...(error?.querySelectorAll('a')??[])].map(link=>({text:link.innerText.trim(),href:link.href,height:link.getBoundingClientRect().height}));return{copy:error?.innerText??'',links,width:document.documentElement.scrollWidth,draft:document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')?.value}})()`);
    assert(safeSendError.copy.includes('We couldn’t confirm whether your message was sent. Check the conversation before sending again.')&&!/CONVEX|provider|token|trace/i.test(safeSendError.copy),`Renter chat errors disclose uncertainty and hide internal details: ${JSON.stringify(safeSendError)}`);
    assert(safeSendError.links.length===2&&safeSendError.links.every(link=>link.height>=44)&&safeSendError.width<=390,`Renter failure recovery actions remain touch-friendly and fit mobile: ${JSON.stringify(safeSendError)}`);
    assert(safeSendError.draft==='Please help',`A failed send keeps the renter's message available to retry: ${JSON.stringify(safeSendError)}`);
    const reservedId=await client.evaluate(`window.__sendAttempt.requestId`);
    await client.evaluate(`window.__failSend=false;window.__originalSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(){throw Error('storage denied')};Object.defineProperty(navigator,'locks',{value:undefined,configurable:true});document.querySelector('[data-conversation-scope] button[aria-label="Send message"]').click()`);
    for(let i=0;i<60&&await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')?.value!==''`);i++)await wait(50);
    assert(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]')?.value===''`),'A successful retry clears the renter draft');
    assert.equal(await client.evaluate(`window.__mutations.filter(call=>String(call.ref)==='chat.send').at(-1)?.args.requestId`),reservedId,'Retry uses the original server-reserved ID without browser storage or Web Locks');
    await client.evaluate(`Storage.prototype.setItem=window.__originalSetItem;delete navigator.locks`);
    fs.writeFileSync('/tmp/dbc-renter-audit-safe-error-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?verification-rejected=1`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="verification-rejected-card"]')`);i++)await wait(50);
    const oldApproval=await client.evaluate(`(()=>{const message=document.querySelector('[data-message-id="old-approved"]');return {history:message?.querySelector('[data-testid="verification-history-card"]')?.innerText,approved:!!message?.querySelector('[data-testid="verification-verified-card"]'),link:message?.querySelector('a')?.getAttribute('href')}})()`);
    assert(oldApproval.history?.includes('status has changed')&&!oldApproval.approved&&oldApproval.link===undefined,`A previous approval is clearly historical and the current card owns the action: ${JSON.stringify(oldApproval)}`);
    await wait(180);
    const rejectedCard=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-rejected-card"]'),details=card?.querySelector('[data-testid="verification-rejected-details"]'),visibleCopy=card?.cloneNode(true),reply=card?.querySelector('[data-testid="verification-rejected-reply"]'),nextSteps=card?.querySelector('[data-testid="verification-rejected-next-steps"]'),conversation=card?.closest('[data-message-id]'),scroll=card?.closest('[aria-label="Rental conversation"]');visibleCopy?.querySelector('[data-testid="verification-rejected-details"]')?.remove();return{heading:card?.querySelector('h4')?.innerText,copy:visibleCopy?.innerText,detailsOpen:details?.open,fullCopyPreserved:details?.textContent.includes('provider review says the uploaded address evidence'),replyText:reply?.innerText,replyHeight:reply?.getBoundingClientRect().height,nextStepsText:nextSteps?.innerText,nextStepsHref:nextSteps?.getAttribute('href'),nextStepsHeight:nextSteps?.getBoundingClientRect().height,cardTop:card?.getBoundingClientRect().top,cardBottom:card?.getBoundingClientRect().bottom,scrollTop:scroll?.getBoundingClientRect().top,scrollBottom:scroll?.getBoundingClientRect().bottom,rentalStatus:document.querySelector('[data-testid="rental-items-in-chat"]')?.innerText,documentWidth:document.documentElement.scrollWidth,messageText:conversation?.innerText}})()`);
    assert(rejectedCard.heading==='Didit did not approve verification'&&rejectedCard.copy.includes('address on your document did not match')&&!rejectedCard.copy.includes('provider review says'),`Rejected verification shows an actionable, customer-safe failure reason while hiding raw provider detail: ${JSON.stringify(rejectedCard)}`);
    assert(!rejectedCard.detailsOpen&&rejectedCard.replyText==='Ask the team'&&rejectedCard.replyHeight>=43.99&&rejectedCard.nextStepsText.replace(/↗/g,'').trim()==='Try verification again'&&rejectedCard.nextStepsHref==='/account/verification/booking-camera'&&rejectedCard.nextStepsHeight>=43.99,`Rejected verification keeps team help and a touch-sized link to secure retry options: ${JSON.stringify(rejectedCard)}`);
    assert(rejectedCard.documentWidth<=390&&rejectedCard.cardTop<rejectedCard.scrollBottom&&rejectedCard.cardBottom>rejectedCard.scrollTop,`Rejected verification remains in the vertically scrollable mobile conversation without horizontal clipping: ${JSON.stringify(rejectedCard)}`);
    const rejectedStage=await client.evaluate(`(()=>{const stage=document.querySelector('[data-testid="rental-stage"]'),box=stage?.getBoundingClientRect(),style=stage&&getComputedStyle(stage);return {text:stage?.innerText,visible:!!box&&box.width>0&&box.height>0&&box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight&&style.visibility==='visible'&&style.display!=='none'}})()`);
    assert(rejectedStage.visible&&rejectedStage.text.includes('Verification needs attention')&&!rejectedStage.text.includes('Verification approved'),`Rejected verification remains visible in the booking header: ${JSON.stringify(rejectedStage)}`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-stage"]')?.dataset.tone`),'attention','Rejected verification must never use the approved green badge');
    fs.writeFileSync('/tmp/dbc-renter-verification-rejected-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    assert(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="verification-rejected-reply"]');button.focus();return button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),'Verification reply action exposes keyboard focus');
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await client.evaluate(`(()=>{window.savedScrollIntoView=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(options){window.verificationScrollBehavior=options?.behavior}})()`);
    await client.evaluate(`document.querySelector('[data-testid="verification-rejected-reply"]').click()`); await wait(120);
    assert(await client.evaluate(`document.activeElement?.getAttribute('aria-label')==='Message'`),'Rejected verification reply action focuses the chat composer');
    assert.equal(await client.evaluate('window.verificationScrollBehavior'),'auto','Reply does not force smooth scrolling for reduced motion');
    await client.evaluate(`Element.prototype.scrollIntoView=window.savedScrollIntoView`);await client.cmd('Emulation.setEmulatedMedia',{features:[]});
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="verification-rejected-card"]').scrollIntoView({block:'center'})`);await wait(80);
    fs.writeFileSync('/tmp/dbc-renter-verification-rejected-1280.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    for(const [width,height] of [[320,640],[390,844],[1280,900]]){
      await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<1024});
      await client.evaluate(`try{localStorage.clear()}catch{}`);
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?verification-window-closed=1`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="verification-window-closed-card"]')`);i++)await wait(50);
      await wait(180);
      await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-window-closed-card"]'),scroll=document.querySelector('[aria-label="Rental conversation"]');if(card&&scroll)scroll.scrollTop+=card.getBoundingClientRect().top-scroll.getBoundingClientRect().top;})()`); await wait(80);
      const cutoff=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-window-closed-card"]'),item=document.querySelector('[data-testid="rental-items-in-chat"]'),stage=document.querySelector('[data-conversation-scope] [class*="stage"]'),scroll=document.querySelector('[aria-label="Rental conversation"]'),reply=card?.querySelector('[data-testid="verification-window-closed-reply"]'),r=card?.getBoundingClientRect(),s=scroll?.getBoundingClientRect();return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,summary:item?.innerText,stage:stage?.innerText,cardText:card?.innerText,hasClosedCard:!!card,hasContinueCard:!!document.querySelector('[data-testid="verification-continue-card"]'),hasDiditLink:!!document.querySelector('[data-testid="verification-continue-link"]'),hasHandover:!!document.querySelector('[data-testid="renter-handover-details"]'),hasMap:!!document.querySelector('[data-testid="renter-handover-map-link"],[data-testid="renter-handover-return-map-link"]'),replyText:reply?.innerText,replyHeight:reply?.getBoundingClientRect().height,cardWidth:r?.width,cardLeft:r?.left,cardRight:r?.right,scrollLeft:s?.left,scrollRight:s?.right}})()`);
      assert(cutoff.hasClosedCard&&cutoff.stage.includes('Verification window passed')&&!cutoff.stage.includes('Verification pending'),`Late verification shows the actual cutoff state in the rental summary at ${width}px: ${JSON.stringify(cutoff)}`);
      assert(!cutoff.hasContinueCard&&!cutoff.hasDiditLink&&cutoff.cardText.includes('Online verification is closed')&&cutoff.replyText==='Message the team',`A closed verification window removes stale Didit actions and offers the correct next step at ${width}px: ${JSON.stringify(cutoff)}`);
      assert(!cutoff.hasHandover&&!cutoff.hasMap,`Pickup/return address and directions remain hidden while gated handover details are absent at ${width}px: ${JSON.stringify(cutoff)}`);
      assert(cutoff.cardWidth>=Math.min(220,width*.7),`Structured renter notices use the available mobile chat width at ${width}px: ${JSON.stringify(cutoff)}`);
      assert(cutoff.documentWidth<=width&&cutoff.cardLeft>=cutoff.scrollLeft&&cutoff.cardRight<=cutoff.scrollRight&&cutoff.replyHeight>=43.99,`Cutoff notice fits the mobile chat width and keeps a touch-sized support action at ${width}px: ${JSON.stringify(cutoff)}`);
      await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-window-closed-card"]'),scroll=document.querySelector('[aria-label="Rental conversation"]'),reply=card?.querySelector('[data-testid="verification-window-closed-reply"]');if(reply&&scroll)scroll.scrollTop+=reply.getBoundingClientRect().bottom-scroll.getBoundingClientRect().bottom;})()`); await wait(80);
      const reachable=await client.evaluate(`(()=>{const reply=document.querySelector('[data-testid="verification-window-closed-reply"]'),scroll=document.querySelector('[aria-label="Rental conversation"]'),r=reply?.getBoundingClientRect(),s=scroll?.getBoundingClientRect();return{height:r?.height,top:r?.top,bottom:r?.bottom,scrollTop:s?.top,scrollBottom:s?.bottom}})()`);
      assert(reachable.height>=43.99&&reachable.top>=reachable.scrollTop-1&&reachable.bottom<=reachable.scrollBottom+1,`Closed-window support action scrolls fully into view at ${width}px: ${JSON.stringify(reachable)}`);
      if(width>=1024){await client.evaluate(`document.querySelector('[data-testid="verification-window-closed-card"]').scrollIntoView({block:'center'})`);await wait(80)}
      fs.writeFileSync(`/tmp/dbc-renter-verification-window-closed-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
      assert(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="verification-window-closed-reply"]');button.focus();return button.matches(':focus-visible')&&getComputedStyle(button).outlineStyle!=='none'})()`),`Closed-window support action has visible keyboard focus at ${width}px`);
      await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await client.evaluate(`(()=>{window.savedScrollIntoView=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(options){window.verificationScrollBehavior=options?.behavior}})()`);
      await client.evaluate(`document.querySelector('[data-testid="verification-window-closed-reply"]').click()`); await wait(100);
      assert(await client.evaluate(`document.activeElement?.getAttribute('aria-label')==='Message'`),`Late-verification support action focuses the chat composer at ${width}px`);
      assert.equal(await client.evaluate('window.verificationScrollBehavior'),'auto',`Closed-window reply respects reduced motion at ${width}px`);await client.evaluate(`Element.prototype.scrollIntoView=window.savedScrollIntoView`);await client.cmd('Emulation.setEmulatedMedia',{features:[]});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?verification-window-closed-input=1`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="verification-requires_input-card"]')`);i++)await wait(50);
      const closedResubmission=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-requires_input-card"]'),reply=card?.querySelector('[data-testid="verification-expired-reply"]');return{copy:card?.innerText,hasUpload:!!card?.querySelector('[data-testid="verification-resubmit-link"]'),reply:reply?.innerText,height:reply?.getBoundingClientRect().height,width:document.documentElement.scrollWidth}})()`);
      assert(closedResubmission.copy.includes('Window passed')&&closedResubmission.copy.includes('Online verification is closed')&&!closedResubmission.hasUpload&&closedResubmission.reply==='Message the team',`A late document-resubmission request removes the stale upload action and offers support at ${width}px: ${JSON.stringify(closedResubmission)}`);
      assert(closedResubmission.width<=width&&closedResubmission.height>=43.99,`The closed resubmission action remains touch-friendly and fits the viewport at ${width}px`);
      await client.evaluate(`document.querySelector('[data-testid="verification-expired-reply"]').click()`); await wait(100);
      assert(await client.evaluate(`document.activeElement?.getAttribute('aria-label')==='Message'`),`Expired resubmission support action focuses the chat composer at ${width}px`);
    }
    await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await client.cmd("Emulation.setUserAgentOverride",{userAgent:"Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",platform:"iPhone"});
    await client.evaluate(`try{localStorage.clear()}catch{}`);
    await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope]')`);i++)await wait(50);
    await wait(200);
    const iosPrompt=await client.evaluate(`(()=>{const card=document.querySelector('[aria-label="Chat notifications"]'),share=card?.querySelector('[class*="notificationShareIcon"]'),add=card?.querySelector('[class*="notificationAddIcon"]'),buttons=card?[...card.querySelectorAll('button')]:[];return{copy:card?.innerText??null,hasShareIcon:!!share&&share.getBoundingClientRect().width>0,hasAddIcon:!!add&&add.getBoundingClientRect().width>0,buttonHeights:buttons.map(button=>button.getBoundingClientRect().height),documentWidth:document.documentElement.scrollWidth}})()`);
    assert(iosPrompt?.copy.includes("Add to Home Screen")&&iosPrompt.hasShareIcon&&iosPrompt.hasAddIcon&&iosPrompt.buttonHeights.length===2&&iosPrompt.buttonHeights.every(height=>height>=44)&&iosPrompt.documentWidth<=390,`Pass 5 iPhone chat prompt shows Safari Share and Add symbols plus usable actions: ${JSON.stringify(iosPrompt)}`);
    await client.cmd("Emulation.setDeviceMetricsOverride",{width:1024,height:900,deviceScaleFactor:1,mobile:true});
    await wait(100);
    assert(await client.evaluate(`document.querySelector('[aria-label="Chat notifications"]').innerText.includes('Add to Home Screen')`),'A wide Apple device still needs the Home Screen instructions');

    const origin = await client.evaluate('location.origin');
    await client.cmd('Page.navigate',{url:`${origin}/?older-first-answer=1`});
    for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[aria-label="Chat notifications"]')?.innerText.includes('Add to Home Screen')`);i++)await wait(50);
    const fallbackInvitation=await client.evaluate(`(()=>{const cards=document.querySelectorAll('[aria-label="Chat notifications"]'),card=cards[0];return {count:cards.length,share:!!card?.querySelector('[class*="notificationShareIcon"]'),add:!!card?.querySelector('[class*="notificationAddIcon"]'),copy:card?.innerText}})()`);
    assert(fallbackInvitation.count===1&&fallbackInvitation.share&&fallbackInvitation.add&&fallbackInvitation.copy.includes('Open DB Cinema from there to enable alerts'),'The paginated invitation gives the same Apple steps and shows only once');
    await client.cmd('Page.navigate',{url:`${origin}/`});
    for(let i=0;i<100&&!await client.evaluate(`document.querySelector('[aria-label="Chat notifications"]')?.innerText.includes('Add to Home Screen')`);i++)await wait(50);
    await client.cmd("Emulation.setDeviceMetricsOverride",{width:320,height:667,deviceScaleFactor:1,mobile:true});await wait(100);
    const readablePrompt=await client.evaluate(`(()=>{const card=document.querySelector('[aria-label="Chat notifications"]'),paragraph=card?.querySelector('p'),heading=card?.querySelector('strong'),buttons=[...(card?.querySelectorAll('button')??[])],p=paragraph?.getBoundingClientRect(),h=heading?.getBoundingClientRect();return{font:parseFloat(getComputedStyle(paragraph).fontSize),headingVisible:h?.height>0,wrapped:paragraph.scrollWidth<=paragraph.clientWidth+1,buttonsClear:buttons.every(button=>button.getBoundingClientRect().top>=p.bottom-1&&button.scrollWidth<=button.clientWidth+1),documentWidth:document.documentElement.scrollWidth}})()`);
    assert(readablePrompt.font>=13&&readablePrompt.headingVisible&&readablePrompt.wrapped&&readablePrompt.buttonsClear&&readablePrompt.documentWidth<=320,`iPhone instructions remain readable and do not overlap their buttons: ${JSON.stringify(readablePrompt)}`);
    fs.writeFileSync('/tmp/dbc-renter-ios-instructions-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait(100);
    await client.evaluate(`(()=>{const scroller=document.querySelector('[aria-label="Rental conversation"]'),filler=document.createElement('div');filler.style.cssText='height:1800px;flex:none';filler.dataset.scrollTest='true';scroller.prepend(filler)})()`);await wait(150);
    await client.evaluate(`(()=>{const scroller=document.querySelector('[aria-label="Rental conversation"]');scroller.scrollTop=0;scroller.dispatchEvent(new Event('scroll'));const marker=document.createElement('div');marker.style.height='2px';marker.dataset.scrollTest='true';scroller.appendChild(marker)})()`);await wait(200);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental conversation"]').scrollTop`),0,'A visible notification invitation does not pull someone away from older messages when content changes');
    await client.evaluate(`document.querySelectorAll('[data-scroll-test]').forEach(node=>node.remove())`);
    fs.writeFileSync("/tmp/dbc-renter-audit-ios-notification.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    await client.evaluate(`document.querySelector('[aria-label="Chat notifications"] button:last-child')?.click()`); await wait(150);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notifications"]')`),false,'Choosing “Not now” hides the invitation');
    const dismissedUrl=await client.evaluate('location.href');
    await client.cmd('Page.navigate',{url:dismissedUrl});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope]')`);i++)await wait(50);
    await wait(200);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Chat notifications"]')`),false,'A dismissed notification invitation stays dismissed after reload');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?scanner-unavailable=1`});
    for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-testid="chat-attachments-unavailable"]')`);i++)await wait(50);
    const attachmentGate=await client.evaluate(`(()=>({button:!!document.querySelector('[data-testid="chat-attachment-button"]'),input:!!document.querySelector('[aria-label="Choose a supported chat image or TXT file"]'),notice:document.querySelector('[data-testid="chat-attachments-unavailable"]')?.innerText}))()`);
    assert(!attachmentGate.button&&!attachmentGate.input&&attachmentGate.notice==='File sharing is temporarily unavailable.',`Attachment upload UI stays absent until the authenticated scanner health action is ready: ${JSON.stringify(attachmentGate)}`);
    for (const pdfCapability of [false, true]) {
      await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/?${pdfCapability ? 'pdf-capability=1' : 'legacy-scanner=1'}`});
      for (let i=0; i<100 && !await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-button"]')`); i++) await wait(50);
      const accept = await client.evaluate(`document.querySelector('[data-conversation-scope] input[type="file"]')?.getAttribute('accept')`);
      assert(accept?.includes('text/plain'), 'The picker keeps plain text on both scanner versions');
      assert.equal(accept.includes('application/pdf'), pdfCapability, 'Only the verified PDF-capable scanner offers PDFs');
    }
    await checkAttachmentRecovery();
    await checkChatListActions();
    await checkEarlierChatMessages();
    await checkHandoffDisplay();
    console.log("PASS renter chat viewport audit: 320x640, 320x667, 390x844, 430x932, 768x900, 1280x900, 1440x900 plus iPhone Safari instructions; keyboard/touch actions, alert prompt, real listing photos, cancellation and extension flows, safe errors, rejected verification and closed verification window; synthetic data only.");
  } finally {
    if(client){client.close();try{await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`,{signal:AbortSignal.timeout(5000)})}catch{}}
    if(chrome&&chrome.exitCode===null){const done=new Promise(resolve=>chrome.once("exit",resolve));chrome.kill();await done;}
    server.close(); await wait(80); await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
