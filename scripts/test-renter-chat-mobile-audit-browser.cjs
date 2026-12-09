const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const esbuild = require("esbuild");
const postcss = require("postcss");
const source = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", source.slice(0, source.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const camera = "https://pub-761e4d18b3b84542809dddc11936a8df.r2.dev/listings/1011153/0.jpg";
const lens = "https://hygglo.imgix.net/fat-llama/products/gmaster-lens-sony-2470mm-f28-21919134.jpeg?cs=strip&fm=pjpg&q=70";
const entry = `import React from 'react';
import {createRoot} from 'react-dom/client';
import {RenterChat} from './src/components/RenterChat';
import {LateExtensionOffer,RentalConversation} from './src/components/rentals/RentalConversation';
const root=createRoot(document.getElementById('root'));
const query=new URLSearchParams(location.search);
const ownerConversation=query.get('attachment-recovery')==='owner'||query.get('list-actions')==='owner';
const render=(focus)=>root.render(<><div className="renter-page"><div id="renter-chat" className="tab-in mt-6"><RenterChat focusBookingId={focus}/></div></div>{query.has('link-audit')&&<div data-testid="admin-offer-fixture" hidden><LateExtensionOffer token="admin" admin meta={{requestId:'request-late',fingerprint:'a'.repeat(64),amount:27,latePence:1500,extensionPence:1200,discountPence:0,targetEnd:Date.UTC(2030,0,5),returnTime:'17:00',items:[{title:'Sony FX3 camera',qty:1,imageSources:[]}]}}/></div>}</>);
window.__setFocus=render;
if(ownerConversation)root.render(<RentalConversation token="synthetic-owner" accountId="synthetic-renter-account" admin title="Owner chat"/>);
else render(query.has('later-pickup')||query.has('direct-old')||query.has('renter-action')||query.has('verification-rejected')||query.has('verification-window-closed')||query.has('verification-window-closed-input')||query.has('verification-needs-input')||query.has('verification-visual')||query.has('board06')||query.has('link-audit')||query.has('stored-extension')||query.has('rental-locked')?'booking-camera':'general');`;

(async () => {
  const root = path.resolve(__dirname, "..");
  const globalCss = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const aliases = new Set([
    "./account/AccountProvider", "next/image", "./RentalAdditionApproval", "./RentalPricePanel", "./SavedCardCharges", "./ChatIdentity", "./RentalCreditOffer", "@/components/account/BookingReview", "./RentalVerificationSummary", "./RentalDeliveryQuoteApproval", "./AttachmentAdminControls", "./RentalSwapApproval", "./RentalRequestHistory", "./HumanHandoffOffer", "./GafferExtensionOfferCard", "convex/react", "@cvx/_generated/api",
  ]);
  if (process.env.DBC_EXTENSION_UNAVAILABLE_ONLY === '1' || process.env.DBC_STORED_EXTENSION_ONLY === '1') aliases.delete('./GafferExtensionOfferCard');
  const bundle = await esbuild.build({
    stdin: { contents: entry, resolveDir: root, loader: "tsx" }, bundle: true, write: false, outdir: "out", platform: "browser", format: "iife", jsx: "automatic", loader: { ".css": "local-css" },
    define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_CONVEX_URL": '"https://fixture.invalid"', "process.env.NEXT_PUBLIC_CONVEX_SITE_URL": '"."', "process.env": "{}" },
    plugins: [{ name: "synthetic-renter-chat", setup(build) {
      build.onResolve({ filter: /.*/ }, args => aliases.has(args.path) ? { path: args.path, namespace: "renter-fixture" } : null);
      build.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path, { paths: [root] }) }));
      build.onLoad({ filter: /.*/, namespace: "renter-fixture" }, args => {
        if (args.path === "./account/AccountProvider") return { loader: "js", contents: `export const useAccount=()=>({token:'synthetic-renter',me:{_id:'synthetic-renter-account',idVerified:new URLSearchParams(location.search).get('verification-visual')?.startsWith('approved')||false,verificationValidUntil:Date.UTC(2030,2,new URLSearchParams(location.search).get('verification-visual')==='approved-unrelated'?27:28)}});` };
        if (args.path === "next/image") return { loader: "jsx", contents: `export default function Image({src,alt,className,...props}){return <img src={src} alt={alt||''} className={className} {...props}/>} ` };
        if (args.path === "./ChatIdentity") return { loader: "jsx", contents: `import React from'react';export function GafferIcon({className}){return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M5 12h14M12 5v14M7 7l10 10M17 7 7 17"/></svg>}export function ChatAvatar({sender,name,photo}){return <span data-testid="chat-avatar" role="img" aria-label={name||sender} style={{display:'grid',placeItems:'center',width:38,height:38,borderRadius:'50%',flex:'0 0 38px',background:'#252b29',color:'#d9bd9d',overflow:'hidden'}}>{photo?<img src={photo} alt=""/>:sender==='bot'?<GafferIcon className="h-6 w-6"/>:(name||'R').slice(0,1)}</span>}` };
        if (args.path === "convex/react" && process.env.DBC_CATALOGUE_QUANTITY_ONLY === '1') return { loader:"js", contents:`import {useSyncExternalStore} from 'react';export const useQuery=(ref,args)=>{const selection=useSyncExternalStore(cb=>{window.addEventListener('fixture-selection',cb);return()=>window.removeEventListener('fixture-selection',cb)},()=>window.__selection??(window.__selection={revision:0,lines:[]}),()=>null);return args==='skip'?undefined:String(ref)==='gafferSelection.read'?selection:window.__query(String(ref),args)};export const usePaginatedQuery=(ref,args)=>window.__pages(String(ref),args);export const useMutation=ref=>async args=>{window.__mutations.push({ref:String(ref),args});if(String(ref)==='gafferSelection.select'){if(window.__failSelection||args.expectedRevision!==window.__selection.revision)throw Error('stale');const lines=window.__selection.lines.filter(line=>line.listingId!==args.listingId);if(args.qty)lines.push({listingId:args.listingId,messageId:args.messageId,qty:args.qty});window.__selection={revision:args.expectedRevision+1,lines};window.dispatchEvent(new Event('fixture-selection'));return window.__selection}return {ok:true}};export const useAction=ref=>async args=>{window.__actions.push({ref:String(ref),args});return String(ref)==='gafferSelection.quote'?{subtotal:100,discount:0,sameDayFee:0,security:0,securityPolicyVersion:'2026-11-immediate-claim-v3',holdAmount:0,savedCardLimit:250,total:100,cartPath:'/cart/quote/'+'Z'.repeat(43)}:true};` };
        if (args.path === "convex/react") return { loader: "js", contents: `export const useQuery=(ref,args)=>args==='skip'?undefined:window.__query(String(ref),args);export const usePaginatedQuery=(ref,args)=>window.__pages(String(ref),args);export const useMutation=ref=>async args=>{if(String(ref)==='rentalChat.beginSendAttempt'){window.__sendAttempt??={state:'pending',requestId:args.proposedRequestId,textDigest:args.textDigest};return window.__sendAttempt}if(String(ref)==='rentalChat.reconcileScopeSendAttempt'){window.__sendAttempt=null;return {state:'abandoned'}}if(String(ref)==='rentalChat.ackSendAttempt'){window.__sendAttempt=null;return {cleared:true}}if(window.__failSend&&String(ref)==='chat.send')throw new Error('Uncaught Error: [CONVEX M(chat.send)] private provider token trace');if(window.__failCancel&&String(ref)==='rentalRequests.submit')throw new Error('[CONVEX M(rentalRequests.submit)] Cancellation options changed or need a refresh.');window.__mutations.push({ref:String(ref),args});if(window.__holdRentalRequest&&String(ref)==='rentalRequests.submit')await new Promise(resolve=>window.__releaseRentalRequest=resolve);return {ok:true}};const actions=new Map();export const useAction=ref=>{const key=String(ref);if(!actions.has(key))actions.set(key,async args=>{window.__actions.push({ref:key,args});if(key==='rentalExtensionPayments.acceptLateAndPay'){if(window.__failLate)throw new Error('Failed to fetch');return {url:'https://checkout.stripe.com.evil.example/c/pay/cs_test_fake'}}const params=new URLSearchParams(location.search);return key==='chatAttachments.availability'&&!params.has('scanner-unavailable')&&(params.has('pdf-capability')&&args.includePdfCapability?{pdf:true}:true)});return actions.get(key)};` };
        if (args.path === "@cvx/_generated/api") return { loader: "js", contents: `const path=(a)=>new Proxy({}, {get:(_,b)=>a+'.'+String(b)});export const api=new Proxy({}, {get:(_,a)=>path(String(a))});` };
        if (args.path === "./RentalDeliveryQuoteApproval") return { loader: "jsx", contents: `export function RentalDeliveryQuoteApproval(){return <section data-testid="fixture-delivery-quote-card">Delivery quote</section>}` };
        if (args.path === "./RentalSwapApproval") return { loader: "jsx", contents: `export function RentalSwapApproval(){return <section data-testid="fixture-rental-swap-card">Equipment change</section>}` };
        const exports = args.path === "./RentalExtensionPanel" ? "RentalExtensionPanel" : args.path === "./RentalCreditOffer" ? "RentalCreditOffer" : args.path === "./GafferExtensionOfferCard" ? "GafferExtensionOfferCard" : args.path === "./HumanHandoffOffer" ? "HumanHandoffOffer" : args.path === "./RentalVerificationSummary" ? "RentalVerificationSummary" : args.path === "./RentalDeliveryQuoteApproval" ? "RentalDeliveryQuoteApproval" : args.path === "./RentalAdditionApproval" ? "RentalAdditionApproval" : args.path === "./RentalPricePanel" ? "RentalPricePanel" : args.path === "./SavedCardCharges" ? "SavedCardCharges" : args.path === "./RentalRequestHistory" ? "RentalRequestHistory" : args.path === "./RentalSwapApproval" ? "RentalSwapApproval" : args.path === "./AttachmentAdminControls" ? "AttachmentAdminControls" : args.path === "@/components/account/BookingReview" ? "BookingReview" : "";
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
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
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
    if (request.url === "/site-fonts.css") { response.setHeader("content-type", "text/css"); return response.end(fs.readFileSync(path.join(root, "src/app/fonts.css"), "utf8")); }
    if (request.url === "/style.css") { response.setHeader("content-type", "text/css"); return response.end(css); }
    if (request.url === "/bundle.js") { response.setHeader("content-type", "text/javascript"); return response.end(script); }
    response.setHeader("content-type", "text/html");
    response.end(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><style>
      html,body,#root{width:100%;height:100%;margin:0;background:#101111;color:#f2ede4;font-family:Arial,sans-serif}*{box-sizing:border-box}.shell{height:100dvh;display:flex;flex-direction:column;overflow:hidden}.site-head{height:60px;flex:0 0 60px;display:flex;align-items:center;gap:12px;padding:0 18px;background:#070808;border-bottom:1px solid #292a29;color:#f1e6d7;font-size:13px}.site-head small{color:#a49f97}.renter-page{height:100%;min-height:0;overflow:hidden;padding:0 8px}.renter-page #renter-chat{height:100%;min-height:0;margin:0!important}.renter-page .renterInbox{height:100%;min-height:0}.renter-page .renterInbox .main{min-height:0}
      </style></head><body><div class="shell"><header class="site-head"><strong>DB CINEMA</strong><small>/ My account / Messages</small></header><main style="flex:1;min-height:0;overflow:hidden"><div id="root"></div></main></div><script>
      window.__mutations=[];window.__actions=[];window.__failSend=new URLSearchParams(location.search).has('send-error');window.__gafferOpen=null;window.__renterRequestOpen=null;window.addEventListener('dbc:open-gaffer-chat',event=>window.__gafferOpen=event.detail);window.addEventListener('dbc:open-renter-request',event=>window.__renterRequestOpen=event.detail);window.addEventListener('dbc:request-renter-notification-status',()=>window.dispatchEvent(new CustomEvent('dbc:renter-notification-status',{detail:{accountId:'synthetic-renter',status:'inactive'}})));
      const camera=${JSON.stringify(camera)},lens=${JSON.stringify(lens)},day=86400000,start=Date.UTC(2030,0,2),end=Date.UTC(2030,0,4);
      const items=[{index:0,listingId:'listing-camera',slug:'sony-fx3',title:'Sony FX3 camera',qty:1,start,end,returnTime:'17:00',heroImage:camera,imageSources:[camera]},{index:1,listingId:'listing-lens',slug:'sony-24-70',title:'Sony 24–70mm lens',qty:1,start,end,returnTime:'17:00',heroImage:lens,imageSources:[lens]}];
      const row={_id:'booking-camera',status:'confirmed',paidConfirmedAt:Date.now()-86400000,verificationProvider:'didit',idVerifyStatus:'verified',idVerificationSource:'didit',idVerifiedAt:Date.now()-86400000,verificationArchiveReady:true,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},start,end,items,unreadRenter:2,escalated:false,handoverDetails:{phone:'+44 7933 019849',pickupAddress:'The Grand Building, Trafalgar Square, London WC2N 5EJ',returnAddress:'The Grand Building, Trafalgar Square, London WC2N 5EJ',pickupInstructions:'Please meet outside Waterstones at Trafalgar Square.',fulfilment:'pickup'}};
      const verificationVariant=new URLSearchParams(location.search).get('verification-visual');
      const visionBooking=verificationVariant&&{...row,status:'pending_verification',idVerifyStatus:verificationVariant.startsWith('approved')?'verified':'processing',checkoutPaidAt:null,paidConfirmedAt:null,verificationWindowClosed:false,handoverDetails:null,idVerifiedAt:Date.UTC(2029,11,28),verificationReadinessExpiresAt:Date.UTC(2030,2,28)};
      const hideFirstAnswer=new URLSearchParams(location.search).has('without-first-answer');
      const firstRenterMessage={_id:'renter-message',sender:'renter',text:'Could I extend the camera and move the return to Friday?',at:Date.UTC(2029,11,28)};
      const actionKind=new URLSearchParams(location.search).get('renter-action');
      const firstGafferAnswer={_id:'gaffer-reply',sender:'bot',text:'Yes. I can check stock and calculate the extension.',at:Date.UTC(2029,11,28)+60000,...(actionKind&&actionKind!=='delivery'?{meta:{renterAction:{kind:actionKind,...(actionKind==='handover'?{handoverKind:new URLSearchParams(location.search).get('handover-kind')||'return'}:{})}}}:{})};
      const ownerDelivery=actionKind==='delivery'?[{_id:'owner-delivery',sender:'owner',text:'You can request a delivery quote for this rental.',at:Date.UTC(2029,11,28)+90000,meta:{renterAction:{kind:'delivery'}}}]:[];
      const conversation={notificationScope:'synthetic-renter',notificationPromptMessageId:hideFirstAnswer?null:'gaffer-reply',page:hideFirstAnswer?[firstRenterMessage]:[firstRenterMessage,firstGafferAnswer,...ownerDelivery],isDone:false,continueCursor:'older-page',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan Blake',phone:'+44 7700 900123',photo:null}};
      window.__query=(ref,args)=>{if(ref==='rentalChat.getSendAttempt')return window.__sendAttempt??null;if(ref==='rentalChat.getConversation')return new URLSearchParams(location.search).has('verification-rejected')?{...row,idVerifyStatus:'rejected',handoverDetails:null}:row;if(ref==='rentalChat.unreadBreakdown')return{general:1,rentals:2};if(ref==='rentalChat.messages'){if(new URLSearchParams(location.search).has('verification-rejected')&&args?.bookingId)return{...conversation,page:[...conversation.page,{_id:'verification-rejected',sender:'system',text:'Your verification was not approved. Contact the team here. The full provider review says the uploaded address evidence could not be matched against the submitted document, and you may need to retry with a clearer copy.',meta:{kind:'verification_update',status:'rejected'},at:Date.UTC(2029,11,28)+120000}]};return conversation;}if(ref==='rentalRequests.context')return{status:'confirmed',actionReady:true,canRequestKitChange:!new URLSearchParams(location.search).has('kit-change-closed'),start,end,items,cancellationKind:'full_refund',cancellationFullRefundDays:7,cancellationTermsVersion:'2026-11-v21',direct:true,selfService:true,locked:new URLSearchParams(location.search).has('rental-locked')};if(ref==='cancellationRecovery.renterStatus')return null;if(ref==='rentalOperations.renterReschedulePreview')return{ok:true,start:args.start,end:args.start+2*day,controlsSnapshot:'synthetic'};if(ref==='rentalOperations.renterHandoverPreview')return{ok:true,controlsSnapshot:'synthetic-handover',lineIndexes:[...args.lineIndexes].sort((a,b)=>a-b),kind:args.kind,time:args.time};if(ref==='rentalExtensions.state')return{serverNow:(window.__extensionServerNow??=Date.now()),status:'confirmed',actionReady:true,locked:false,pickupTime:'09:00',returnTime:'17:00',items,requests:[],paymentsEnabled:true};if(ref==='rentalExtensions.quote'){const conflict=!args.lineItemIndexes||args.lineItemIndexes.length>1;const index=conflict?0:args.lineItemIndexes[0];return{available:true,partialAvailability:conflict,availableIndexes:conflict?[0]:args.lineItemIndexes,individuallyAvailableIndexes:[0,1],selectionConflictItems:conflict?[{lineIndex:1,title:'Sony 24–70mm lens',qty:1,reason:'Available alone'}]:[],unavailableItems:[],items:[{lineIndex:index,listingId:items[index].listingId,title:items[index].title,qty:1,start:end,end:end+day,lineTotal:24.68}],priceDelta:conflict?24.68:24.68,baseLines:'synthetic-base',benefitSaving:0};}if(ref==='cartReplacements.forCart')return{status:'ready',results:{'1':[{slug:'sony-fx6',title:'Sony FX6 camera',heroImage:camera,imageSources:[camera],total:68}]}};return null};
      if(new URLSearchParams(location.search).has('later-pickup')){
        row.status='active';
        row.laterPickupStatus=new URLSearchParams(location.search).get('later-pickup');
        Object.assign(row.handoverDetails,{pickupAddress:null,pickupInstructions:null,returnInstructions:'Please meet outside Waterstones at Trafalgar Square.'});
      }
      if(new URLSearchParams(location.search).has('pickup-expiry')){const originalQuery=window.__query;window.__query=(ref,args)=>ref==='rentalChat.getConversation'?{...row,status:'pending_verification',checkoutPaidAt:Date.now()-86400000,paidConfirmedAt:undefined,pickupVerificationIssue:new URLSearchParams(location.search).get('pickup-expiry'),handoverDetails:null}:originalQuery(ref,args)}
      if(new URLSearchParams(location.search).has('link-audit')){const originalQuery=window.__query;const extraMessages=[
        {_id:'pickup-expiry-audit',sender:'system',text:new URLSearchParams(location.search).get('pickup-expiry')==='unknown'?'Didit approved your documents, but we cannot confirm the pickup time. Your rental is not confirmed; please contact the team.':'Didit approved your documents, but this approval expires before pickup. Your rental is not confirmed; you will need to verify again closer to pickup.',meta:{kind:'verification_update',status:'verified',pickupIssue:new URLSearchParams(location.search).get('pickup-expiry')||'expires'},at:Date.UTC(2029,11,28)+123000},
        {_id:'stale-reminder-audit',sender:'system',text:'Reminder: your scheduled pickup is at 10:00 London time. Items: 2× Sony FX3 camera.',reminderNeedsChecking:true,meta:{kind:'rental_chat_reminder',reminderKind:'pickup'},at:Date.UTC(2029,11,28)+124000},
        {_id:'stale-confirmation-audit',sender:'system',text:'Your booking details are being updated.',confirmationSuperseded:true,meta:{kind:'booking_confirmation',stage:'confirmed'},at:Date.UTC(2029,11,28)+124001},
        {_id:'extension-request-card-audit',sender:'renter',text:'Extension request · awaiting team approval. Original return times stay in place until approval and payment.',at:Date.UTC(2029,11,28)+125000,meta:{kind:'extension_request',requestId:'request-audit',amount:12,extraDays:1,returnTime:'17:00',items:[{lineIndex:0,title:'Sony FX3 camera',qty:1,end:end+day,imageSources:[camera]}]}},
        {_id:'extension-request-fallback-audit',sender:'renter',text:'Extension request details are unavailable. Original return times stay unchanged.',at:Date.UTC(2029,11,28)+127000,meta:{kind:'extension_request',requestId:'request-no-items',items:[]}},
        {_id:'extension-payment-link-audit',sender:'system',text:'Extension approved · pay to confirm. Your original return times stay in place until the extension is confirmed. Link expires in 24 hours.',at:Date.UTC(2029,11,28)+130000,meta:{kind:'extension_payment',requestId:'request-audit',url:'https://checkout.stripe.com/c/pay/cs_test_stale',amount:12,extraDays:1,returnTime:'17:00',lateBreakdown:{latePence:500,extensionPence:600,discountPence:0,customFee:{description:'Additional case',amountPence:100}},items:[{lineIndex:0,title:'Sony FX3 camera',qty:1,end:end+day,imageSources:[camera]}]}},
        {_id:'late-offer-audit',sender:'system',text:'Late extension offer',at:Date.UTC(2029,11,28)+131000,meta:{kind:'late_extension_offer',requestId:'request-late',fingerprint:'a'.repeat(64),amount:27,lateDays:1,latePence:1500,extensionPence:1200,discountPence:0,targetEnd:end+day,returnTime:'17:00',items:[{lineIndex:0,title:'Sony FX3 camera',qty:1,coveredEnd:end,coveredTime:'17:00',imageSources:[camera]}]}},
        {_id:'malformed-late-payment-audit',sender:'system',text:'Payment details unavailable',at:Date.UTC(2029,11,28)+131001,meta:{kind:'extension_payment',requestId:'request-late',items:[]}},
        {_id:'delivery-quote-audit',sender:'system',text:'One-way delivery quote: £25.00. Review the delivery terms and accept this quote here before payment. Your rental remains collection-only until payment succeeds.',at:Date.UTC(2029,11,28)+132000,meta:{kind:'delivery_quote',quoteId:'quote-audit'}},
        {_id:'equipment-swap-audit',sender:'system',text:'The team proposed replacing 1 × Sony FX3 camera with 1 × Sony FX6 camera. Review the equipment and payment difference before accepting. Nothing has been charged or refunded yet.',at:Date.UTC(2029,11,28)+134000,meta:{kind:'rental_item_swap',swapId:'swap-audit'}},
        {_id:'attachment-copy-audit',sender:'renter',text:'Attachment: call-sheet.pdf',at:Date.UTC(2029,11,28)+135000,meta:{kind:'attachment',attachmentId:'attachment-audit',name:'call-sheet.pdf',contentType:'application/pdf'}},
        {_id:'attachment-pending-audit',sender:'renter',text:'Attachment: upload still processing',at:Date.UTC(2029,11,28)+137000,meta:{kind:'attachment',name:'upload still processing',contentType:'application/pdf'}},
        {_id:'paylink-link-audit',sender:'system',text:'Payment',at:Date.UTC(2029,11,28)+140000,meta:{kind:'paylink',url:'https://checkout.stripe.com/c/pay/cs_test_paylink',amount:'12.00'}},
        {_id:'evil-paylink-link-audit',sender:'system',text:'Unsafe payment',at:Date.UTC(2029,11,28)+150000,meta:{kind:'paylink',url:'https://checkout.stripe.com.evil.example/pay',amount:'12.00'}},
        {_id:'cart-link-audit',sender:'bot',text:'Kit ready',at:Date.UTC(2029,11,28)+160000,meta:{kind:'checkout_cart',path:'/cart/quote/'+'Q'.repeat(43),total:24,items:[{title:'Sony FX3 camera',heroImage:camera,imageSources:[camera]}]}},
        {_id:'evil-cart-link-audit',sender:'bot',text:'Unsafe kit',at:Date.UTC(2029,11,28)+170000,meta:{kind:'checkout_cart',path:'https://evil.example/',items:[{title:'Sony FX3 camera',heroImage:camera,imageSources:[camera]}]}},
        {_id:'catalogue-link-audit',sender:'bot',text:'Gear suggestion',at:Date.UTC(2029,11,28)+180000,meta:{catalogueItems:[{listingId:'fixture-fx3',slug:'sony-fx3',title:'Sony FX3 camera',category:'Cameras',heroImage:camera,imageSources:[camera],availability:'available',availableUnits:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,3),pickupTime:'10:00',returnTime:'17:00',days:1,dates:'2030-01-02 → 2030-01-03',total:110,sameDayFee:10,memberTotal:99,memberSaving:11,memberSameDayFee:9},{slug:'../admin',title:'Unsafe listing',heroImage:camera,imageSources:[camera],availability:'available'},{title:'Missing route',heroImage:camera,imageSources:[camera],availability:'available'}]}},
        {_id:'minimum-rental-audit',sender:'bot',text:'This kit has a three-day minimum. Would a longer rental work?',at:Date.UTC(2029,11,28)+181000,meta:{catalogueItems:[{slug:'sony-fx3',title:'Sony FX3 camera',category:'Cameras',daily:48,dates:'2030-01-02 → 2030-01-04',minimumRentalDays:3,heroImage:camera,imageSources:[camera],availability:'minimum_required'}]}},
        {_id:'catalogue-image-fallback-audit',sender:'bot',text:'A camera for your kit.',at:Date.UTC(2029,11,28)+182000,meta:{catalogueItems:[{slug:'sony-fx3',title:'Camera with alternate photo',heroImage:'/broken-listing-photo',imageSources:['data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%222%22 height=%222%22%3E%3C/svg%3E'],availability:'available'}]}},
        {_id:'cart-image-fallback-audit',sender:'bot',text:'Kit ready',at:Date.UTC(2029,11,28)+183000,meta:{kind:'checkout_cart',path:'/cart/quote/'+'Q'.repeat(43),total:24,items:[{title:'Camera with alternate photo',heroImage:'/broken-listing-photo',imageSources:['data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%222%22 height=%222%22%3E%3C/svg%3E']}]}},
        {_id:'link-audit',sender:'bot',text:['Get in touch.','[Open contact form](/contact)','[Email support](mailto:dbcinemarentals@gmail.com?subject=Rental%20support)','Email: dbcinemarentals@gmail.com','Unsafe: [external](//evil.example) [spoof](https://dbcinemarentals.com.evil.example) [other email](mailto:attacker@example.com) [script](javascript:alert(1))'].join(String.fromCharCode(10)),at:Date.UTC(2029,11,28)+190000},
      ];window.__query=(ref,args)=>ref==='rentalChat.messages'?{...conversation,page:[...conversation.page,...extraMessages]}:ref==='rentalExtensions.state'?(new URLSearchParams(location.search).get('extension-status')==='loading'?undefined:{...originalQuery(ref,args),requests:new URLSearchParams(location.search).get('extension-status')==='missing'?[]:[{id:'request-audit',items:[{lineIndex:1,title:'Sony 24–70mm lens',qty:1,end:end+2*day}],amount:12,cardDuePence:1200,creditAppliedPence:0,status:new URLSearchParams(location.search).get('extension-status')||'awaiting_payment',url:'https://checkout.stripe.com/c/pay/cs_test_extension',expiresAt:Date.now()+(new URLSearchParams(location.search).has('extension-expired')?-1000:86400000)},{id:'request-late',adminLateOffer:true,items:[{lineIndex:0,title:'Sony FX3 camera',qty:1,end:end+day}],amount:27,cardDuePence:2700,creditAppliedPence:0,status:new URLSearchParams(location.search).get('late-status')||'pending',url:'https://checkout.stripe.com/c/pay/cs_test_late',expiresAt:Date.now()+(new URLSearchParams(location.search).has('late-expired')?-1000:86400000)}].filter(request=>!new URLSearchParams(location.search).has('only-late')||request.id==='request-late')}):originalQuery(ref,args)};
window.__pages=(ref,args)=>ref==='rentalChat.minePage'?{results:new URLSearchParams(location.search).has('direct-old')?[]:[visionBooking|| (new URLSearchParams(location.search).has('pickup-expiry')?{...row,status:'pending_verification',checkoutPaidAt:Date.now()-86400000,paidConfirmedAt:undefined,pickupVerificationIssue:new URLSearchParams(location.search).get('pickup-expiry'),handoverDetails:null}:new URLSearchParams(location.search).has('verification-window-closed')?{...row,status:'pending_verification',idVerifyStatus:'processing',verificationWindowClosed:true,handoverDetails:null}:new URLSearchParams(location.search).has('verification-window-closed-input')?{...row,status:'pending_verification',idVerifyStatus:'requires_input',verificationWindowClosed:true,handoverDetails:null}:new URLSearchParams(location.search).has('verification-needs-input')?{...row,status:'pending_verification',idVerifyStatus:'requires_input',verificationWindowClosed:false,handoverDetails:null}:new URLSearchParams(location.search).has('verification-rejected')?{...row,idVerifyStatus:'rejected',handoverDetails:null}:row)],status:'Exhausted',loadMore:()=>{}}:ref==='rentalRequests.list'?{results:[],status:'Exhausted',loadMore:()=>{}}:{results:[],status:'Exhausted',loadMore:()=>{}};
      const originalPages=window.__pages;
      window.__pages=(ref,args)=>{const result=originalPages(ref,args);return ref==='rentalChat.minePage'&&new URLSearchParams(location.search).has('more-rentals')?{...result,status:'CanLoadMore',loadMore:count=>{window.__loadMoreCount=count}}:result};
      const historyQuery=window.__query;
      window.__query=(ref,args)=>{const result=historyQuery(ref,args);if(ref==='rentalChat.messages'&&new URLSearchParams(location.search).has('verification-rejected')&&args?.bookingId)return {...result,page:[...result.page,{_id:'old-approved',sender:'system',text:'Verification approved',meta:{kind:'verification_update',status:'verified'},verificationSuperseded:true,at:Date.UTC(2029,11,28)+90000}]};return result};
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
      window.__query=(ref,args)=>{
        const params=new URLSearchParams(location.search);
        if(params.has('stored-extension')){
          const scenario=params.get('stored-extension');
          if(ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,{_id:'stored-extension',sender:'bot',text:'Choose extension dates from this estimate.',at:Date.UTC(2029,11,28)+140000,meta:{extensionOffer:{quoteStatus:scenario.endsWith('-duration')?'duration_required':'available',...(scenario.endsWith('-duration')?{}:{total:24.68,extraDays:2}),items:[{...items[0],originalEnd:end,originalReturnTime:'17:00',proposedEnd:end+2*day,lineTotal:24.68}],availableIndexes:[0]}}}]};
          if(ref==='rentalExtensions.state')return {...originalRenterQuery(ref,args),locked:scenario.startsWith('locked')||scenario==='existing',actionReady:scenario!=='returned',status:scenario==='returned'?'returned':'confirmed',items:scenario==='changed'?[{...items[0],end:end+day},items[1]]:items,requests:scenario==='existing'?[{id:'current-extension',status:'pending',items:[],amount:24.68,cardDuePence:2468,creditAppliedPence:0,benefitSaving:0}]:[]};
        }
        if(ref==='rentalRequests.context'&&['refund','delivery'].includes(actionKind)) return {...originalRenterQuery(ref,args),canRequestRefund:actionKind==='refund',canRequestDelivery:actionKind==='delivery'};
        if(params.has('unavailable-link')&&ref==='rentalChat.getConversation')return null;
        if(ref==='rentalExtensions.state'&&params.has('rental-locked')) return {...originalRenterQuery(ref,args),locked:true};
        if(params.has('cancellation-version')&&ref==='rentalRequests.context')return {
          ...originalRenterQuery(ref,args),
          cancellationTermsVersion:params.get('cancellation-version'),
          cancellationKind:params.get('cancellation-kind')||'full_refund'
        };
        if(params.has('board06')&&ref==='rentalChat.messages'&&args?.bookingId){
          const sameText='Historical wording: time changed and refund confirmed.';
          const scenarios={
            'legacy-text':{text:sameText},
            'malformed':{text:sameText,meta:{kind:'rental_handover_applied',leg:'pickup',changes:[{title:'Camera',qty:1,date:'2030-02-31',toTime:'12:00'}]}},
            'handover-approved':{text:'The team approved your pickup / return time request for arrangement. Your rental is unchanged.',meta:{type:'rental_change_decision',requestKind:'handover',outcome:'approved'}},
            'handover-applied':{text:'Pickup time applied for the Sony FX3 camera.',meta:{kind:'rental_handover_applied',leg:'pickup',changes:[{title:'Sony FX3 camera',qty:1,date:'2030-01-02',fromTime:'10:00',toTime:'12:00'}],changeCount:2}},
            'refund-review':{text:'The team approved your refund request for follow-up.',meta:{type:'rental_change_decision',requestKind:'refund',outcome:'approved'}},
            'refund-processing':{text:'One part of the £15.00 rental refund is processing.',meta:{kind:'rental_refund_status',status:'processing',amountPence:1500,settledAmountPence:600}},
            'refund-confirmed':{text:'The payment provider confirmed the full £15.00 rental refund.',meta:{kind:'rental_refund_status',status:'provider_confirmed',amountPence:1500}},
            'refund-failed':{text:'A partial refund went through, but the rest needs checking.',meta:{kind:'rental_refund_status',status:'needs_review',amountPence:1500,settledAmountPence:600}}
          };
          const scenario=scenarios[params.get('board06')];
          if(scenario)return {...conversation,page:[...conversation.page,{_id:'board06-update',sender:'system',at:Date.UTC(2029,11,28)+150000,...scenario}]};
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
        if(params.has('verification-window-closed')||params.has('verification-window-closed-input')||params.has('verification-needs-input')){
          const requiresInput=params.has('verification-window-closed-input')||params.has('verification-needs-input');
          if(ref==='rentalChat.getConversation')return {...row,status:'pending_verification',idVerifyStatus:requiresInput?'requires_input':'processing',verificationWindowClosed:!params.has('verification-needs-input'),handoverDetails:null};
          if(ref==='rentalChat.messages'&&args?.bookingId)return {...conversation,page:[...conversation.page,{_id:requiresInput?'verification-input-after-cutoff':'verification-processing-after-cutoff',sender:'system',text:requiresInput?'Didit needs a replacement document. Continue verification below.':'Verification is still processing. Continue verification here.',meta:{kind:'verification_update',status:requiresInput?'requires_input':'processing'},...(params.has('verification-needs-input')?{currentVerificationChecks:{identity:'approved',selfie:'approved',address:'requires_input'}}:{}),at:Date.UTC(2029,11,28)+120000}]};
        }
        return originalRenterQuery(ref,args);
      };
      </script><script src="/bundle.js"></script></body></html>`);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-renter-chat-audit-"));
  const attached = !!process.env.DBC_CDP_URL;
  const chrome = attached ? null : spawn(process.env.CHROME_BIN || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${process.env.CHROME_DEBUG_PORT || "0"}`, `--user-data-dir=${profile}`], { stdio: "ignore" });
  let client;
  try {
    let port = process.env.CHROME_DEBUG_PORT || (attached ? new URL(process.env.DBC_CDP_URL).port : undefined);
    for (let i=0; !port && i<100; i++) { try { port=fs.readFileSync(`${profile}/DevToolsActivePort`,"utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port, "Headless Chrome starts for the isolated renter fixture");
    if (!attached) process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;
    client=await connect(); await client.cmd("Page.enable");
    async function checkLaterPickupHandover() {
      await client.cmd("Network.enable");
      await client.cmd("Network.setBlockedURLs", { urls: ["https://*"] });
      const base = `http://127.0.0.1:${server.address().port}/`;
      for (const width of [320,390,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width<600 });
        for (const [status,label] of [["needs_verification","Verify before your next handover"],["unknown","Handover verification needs checking"]]) {
          const query=`?later-pickup=${status}`;
          await client.cmd("Page.navigate", { url: base + query });
          for(let index=0;index<100&&!await client.evaluate(`location.search===${JSON.stringify(query)} && !!document.querySelector('[data-testid="renter-handover-details"]')`);index++) await wait(50);
          await client.evaluate(`(()=>{const toggle=document.querySelector('[data-testid="renter-handover-details"] button');if(toggle?.getAttribute('aria-expanded')==='false'&&getComputedStyle(toggle).display!=='none')toggle.click()})()`);
          await wait(350);
          const outcome=await client.evaluate(`(()=>{
            const handover=document.querySelector('[data-testid="renter-handover-details"]');
            const verification=document.querySelector('[data-testid="renter-later-pickup-verification"]');
            const returnMap=handover?.querySelector('[data-testid="renter-handover-return-map-link"]');
            return {body:document.body.innerText,width:document.documentElement.scrollWidth,
              verification:verification?.innerText,href:verification?.getAttribute('href'),
              handoverLabel:handover?.getAttribute('aria-label'),phone:handover?.querySelector('a[href^="tel:"]')?.getAttribute('href'),
              returnLink:!!returnMap?.getBoundingClientRect().width,pickupLink:!!handover?.querySelector('[data-testid="renter-handover-map-link"]')};
          })()`);
          assert.match(outcome.body,/DB Cinema Rentals/);
          assert.match(outcome.verification??"",new RegExp(label));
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
    if(process.env.DBC_LATER_PICKUP_CHAT_ONLY==="1"){
      await checkLaterPickupHandover();
      console.log("PASS renter chat later pickup verification routing, return directions and mobile/desktop layout.");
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
              if(response.ok)throw Error('Synthetic loss after successful publication');
            }
            return response;
          };
        })()`);
      }
      for (const role of ["renter", "owner"]) {
        const target = `http://127.0.0.1:${server.address().port}/?attachment-recovery=${role}`;
        const start = uploadedAttachments.length;
        const previouslyPublished = publishedAttachments.size;
        await client.cmd("Page.navigate", { url: target });
        await until(exists(picker));
        await loseReceipt();
        await choose("#cd0000", "Same source phone photo");
        await until(exists(retry));
        assert.equal(publishedAttachments.size, previouslyPublished + 1);
        await client.evaluate("window.addEventListener('beforeunload',event=>event.stopImmediatePropagation(),true)");
        await client.cmd("Page.navigate", { url: `${target}&reload=1` });
        await choose("#cc0000", "Same source phone photo");
        await until(`document.querySelector(${JSON.stringify(status)})?.textContent.includes('An earlier attachment was shared')`);
        assert.equal(await client.evaluate(exists(retry)), false, "A changed encoding must not get a fresh key via Retry same file");
        const [original, replay] = uploadedAttachments.slice(start);
        assert.deepEqual([original.admin, original.account, original.booking, original.token],
          [role === "owner", "synthetic-renter-account", null, `Bearer synthetic-${role}`]);
        assert.equal(replay.key, original.key, "The original source key survives reload");
        assert.notEqual(replay.file.bytes, original.file.bytes, "The reloaded platform sends a different encoding for the same source");
        assert.match(replay.file.type, /^image\/png$/);

        await client.cmd("Page.navigate", { url: `${target}&reload=2` });
        await choose("#cb0000", "Same source phone photo");
        await until(`document.querySelector(${JSON.stringify(status)})?.textContent.includes('An earlier attachment was shared')`);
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
        await click(retry);
        await until(`!${exists(status)}`);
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
      }
      await client.cmd("Network.setBlockedURLs", { urls: [] });
      console.log("PASS renter and owner attachment recovery after a lost response, changed encoding and reload; same-file replay and unrelated uploads keep independent keys.");
    }
    if (process.env.DBC_ATTACHMENT_RECOVERY_ONLY === "1") {
      await checkAttachmentRecovery();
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
        ['handover-applied','applied-handover',/Original\s+10:00[\s\S]*Updated\s+12:00/],
        ['refund-review','approved',/Follow-up only/],
        ['refund-processing','processing',/£15.00[\s\S]*Confirmed so far[\s\S]*£6.00/],
        ['refund-confirmed','provider_confirmed',/Confirmed by provider[\s\S]*£15.00/],
        ['refund-failed','needs_review',/Refund needs review[\s\S]*£15.00[\s\S]*£6.00/]
      ];
      for(const [scenario, outcome, expected] of outcomes){
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?board06=${scenario}`});
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="board06-update"]')`);index++)await wait(50);
        const view=await client.evaluate(`(()=>{
          const node=document.querySelector('[data-message-id="board06-update"]'),card=node.querySelector('[data-testid="rental-change-message-card"]'),heading=card?.querySelector('h4'),icon=card?.querySelector('svg');
          const bounds=card?.getBoundingClientRect();
          return {copy:node.innerText,outcome:card?.dataset.outcome??null,fits:!bounds||(bounds.left>=0&&bounds.right<=innerWidth&&card.scrollWidth<=card.clientWidth+1),header:heading?.getBoundingClientRect().left,glyph:icon?.getBoundingClientRect().left};
        })()`);
        assert.equal(view.outcome,outcome,`The displayed state matches the authoritative event: ${scenario}`);
        assert.match(view.copy,expected);
        assert(view.fits&&(!outcome||view.header<view.glyph),`The update fits with the custom glyph clear of the text: ${JSON.stringify(view)}`);
        if(scenario==='handover-approved')assert.doesNotMatch(view.copy,/time changed|Updated 12/i);
        if(scenario==='refund-review')assert.doesNotMatch(view.copy,/Refund confirmed|With payment provider/i);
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
    if(process.env.DBC_BOARD06_ONLY==='1'){
      for(const width of [320,390,1280])await checkBoard06(width);
      console.log('PASS board 06 renter states: actual timelines, applied handover and refund outcomes, and no payment or rental writes.');
      return;
    }
    if(process.env.DBC_RENTER_ACTION_ONLY==='1'){
      for(const width of [320,1280]) for(const [kind,handoverKind] of [['dates','return'],['handover','return'],['handover','pickup'],['extension','return'],['items','return'],['refund','return'],['delivery','return'],['verification','return']]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter-action=${kind}&handover-kind=${handoverKind}`});
        const selector=kind==='items'?'[data-testid="gaffer-items-open"]':kind==='verification'?'[data-testid="gaffer-verification-open"]':kind==='delivery'?'[data-testid="owner-renter-action-open"]':'[data-testid="gaffer-renter-action-open"]';
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);i++)await wait(50);
        assert(await client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})`),`Actual conversation renders the Gaffer action for ${kind}`);
        if(kind!=='verification') assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent.replace(/\\s*↗$/, '').trim()`),kind==='handover'?`Choose a ${handoverKind} time`:{dates:'Choose rental dates',extension:'Choose extension dates',items:'Choose items',refund:'Review refund options',delivery:'Request delivery quote'}[kind],'The action describes the form it opens; its decorative arrow is ignored');
        if(kind==='verification'){
          const href=await client.evaluate(`document.querySelector(${JSON.stringify(selector)}).getAttribute('href')`);
          assert.match(href,/^\/account\/verification\/[^/]+$/,'Verification points to this rental’s local status page');
          assert.equal(await client.evaluate(`window.__mutations.filter(call=>/didit|verification/i.test(call.ref)).length + window.__actions.filter(call=>/didit|verification/i.test(call.ref)).length`),0,'Showing the verification link creates no provider session');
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
            await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form').requestSubmit()`);await wait(150);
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
        }
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='rentalRequests.submit').length`),width===320&&(kind==='dates'||kind==='handover'&&handoverKind==='return'||kind==='refund'||kind==='delivery')?1:0,'Opening other chat actions never submits; only explicit date, handover, refund-review or delivery submissions send a request');
        fs.writeFileSync(`/tmp/dbc-gaffer-renter-action-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS real renter chat actions at mobile and desktop; date, handover, delivery and refund requests require explicit submit.');return;
    }
    async function checkVerificationVisuals(widths, screenshot = false) {
      for (const width of widths) {
        for (const [variant, testId] of [['processing','verification-continue-card'],['checking','verification-continue-card'],['approved','verification-verified-card'],['approved-unrelated','verification-verified-card'],['approved-attention','verification-verified-card']]) {
          await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:width<1024});
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?verification-visual=${variant}`});
          const selector=JSON.stringify(`[data-testid="${testId}"]`);
          for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector(${selector})`);index++)await wait(50);
          const card=await client.evaluate(`(()=>{
            const card=document.querySelector(${selector}),box=card.getBoundingClientRect(),heading=card.querySelector('h4').getBoundingClientRect(),icon=card.querySelector('svg').getBoundingClientRect(),action=card.querySelector('footer a');
            return {copy:card.innerText,left:box.left,right:box.right,head:heading.left,icon:icon.left,button:action?.getBoundingClientRect().height,href:action?.getAttribute('href'),motion:getComputedStyle(card.querySelector('svg g')).animationName,tone:card.dataset.tone,timeline:card.querySelector('ol')?.innerText??''};
          })()`);
          assert(card.left>=0&&card.right<=width&&card.head<card.icon&&card.motion!=='none',`Verification fits and places its animated shield at top right: ${JSON.stringify(card)}`);
          assert.doesNotMatch(card.copy,/rental is paid|confirming your rental/i);
          if(variant==='approved'){
            assert.equal(card.tone,'approved');
            assert.match(card.timeline,/28 Dec 2029[\s\S]*28 Mar 2030/);
            assert.equal(card.href,undefined);
          }else if(variant==='approved-unrelated'){
            assert.equal(card.tone,'approved');
            assert.equal(card.timeline,'','An unrelated booking approval cannot confer account-wide reuse.');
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
          assert.equal(await client.evaluate(`getComputedStyle(document.querySelector(${selector}).querySelector('svg g')).animationName`),'none');
          await client.cmd('Emulation.setEmulatedMedia',{features:[]});
          if(screenshot){
            await client.evaluate(`document.querySelector(${selector}).scrollIntoView({block:'center'})`);
            await wait(550);
            fs.writeFileSync(`/tmp/dbc-verification-chat-${variant}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          }
        }
      }
    }
    if(process.env.DBC_VERIFICATION_CARD_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:1500,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?verification-needs-input=1`});
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-testid="verification-requires_input-card"]')`);index++)await wait(50);
        await client.evaluate(`(()=>{const fonts=document.createElement('link');fonts.rel='stylesheet';fonts.href='/site-fonts.css';document.head.append(fonts);const style=document.createElement('style');style.textContent='html,body,#root{font-family:Inter,"Inter Fallback",sans-serif!important}';document.head.append(style);document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(node=>{if(node.dataset.messageId!=='verification-input-after-cutoff')node.style.display='none'});document.querySelector('[data-testid="verification-requires_input-card"]').scrollIntoView({block:'center'})})()`);await wait(200);
        await client.evaluate(`document.fonts.ready`);
        const layout=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-requires_input-card"]'),link=card.querySelector('[data-testid="verification-resubmit-link"]'),rect=card.getBoundingClientRect(),button=link.getBoundingClientRect();return {identity:document.querySelector('.site-head strong')?.textContent,route:location.pathname,font:getComputedStyle(card).fontFamily,fontLoaded:document.fonts.check('14px Inter'),text:card.innerText,left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:document.documentElement.scrollWidth,buttonHeight:button.height,href:link.getAttribute('href')}})()`);
        assert(layout.identity==='DB CINEMA'&&layout.route==='/'&&layout.font.includes('Inter')&&layout.fontLoaded&&layout.left>=0&&layout.right<=width&&layout.top>=0&&layout.bottom<=1500&&layout.width<=width&&layout.buttonHeight>=43.99&&layout.href==='/account/verification/booking-camera'&&layout.text.includes('Didit needs a replacement document'),`Verification card preserves provider state, safe link and layout: ${JSON.stringify(layout)}`);
        assert.match(layout.text,/Photo ID[\s\S]*Passed[\s\S]*Selfie & face match[\s\S]*Passed[\s\S]*Proof of address[\s\S]*Upload needed/,'Only projected provider check states are presented');
        await client.evaluate(`document.querySelector('[data-testid="verification-resubmit-link"]').focus()`);
        assert(await client.evaluate(`document.activeElement===document.querySelector('[data-testid="verification-resubmit-link"]')`),'verification link can receive keyboard focus');
        fs.writeFileSync(`/tmp/dbc-verification-card-full-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      await checkVerificationVisuals([320,1280],true);
      console.log('PASS verification status cards at 320px and 1280px, scoped actions, account reuse dates and reduced motion.');return;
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
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="gaffer-extension-open"]')`),false,'A failed quote has no actionable request button');
        await client.evaluate(`document.querySelector('[data-testid="gaffer-extension-card"]').scrollIntoView({block:'center'})`);await wait(50);
        fs.writeFileSync(`/tmp/dbc-gaffer-extension-unconfirmed-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS empty failed Gaffer extension quote displays safe guidance in the real chat component; synthetic browser fixture.');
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
        assert.match(copy,scenario.endsWith('-duration')?/Extension check/:/Extension estimate/,'The historical card remains in the conversation');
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
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="extension-request-form"]')`),canStart);
        if(scenario==='existing')assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-request-expander"]')?.open`),true,'The renter can see their existing request when new requests are locked');
        assert.equal(await client.evaluate(`window.__mutations.some(call=>call.ref==='rentalExtensions.request')`),false);
      }
      console.log('PASS historical Gaffer extension cards use current rental state at 320px and 1280px.');return;
    }
    if(process.env.DBC_EXTENSION_FULL_CARD_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:1500,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-testid="extension-payment-chat-link"]')`);index++)await wait(50);
        await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(node=>{if(node.dataset.messageId!=='extension-payment-link-audit')node.style.display='none'});document.querySelector('[data-testid="extension-payment-chat-card"]').scrollIntoView({block:'center'})})()`);await wait(150);
        const layout=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="extension-payment-chat-card"]'),link=card.querySelector('[data-testid="extension-payment-chat-link"]'),rect=card.getBoundingClientRect(),button=link.getBoundingClientRect();return {identity:document.querySelector('.site-head strong')?.textContent,route:location.pathname,font:getComputedStyle(card).fontFamily,text:card.innerText,left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,scroll:card.scrollWidth,width:card.clientWidth,linkHeight:button.height,href:link.href}})()`);
        assert(layout.identity==='DB CINEMA'&&layout.route==='/'&&layout.font.includes('Arial')&&layout.left>=0&&layout.right<=width&&layout.top>=0&&layout.bottom<=1500&&layout.scroll<=layout.width+1&&layout.linkHeight>=43.99&&layout.href.startsWith('https://checkout.stripe.com/')&&layout.text.includes('Offer total')&&layout.text.includes('£12.00'),`Complete extension payment card fits and retains its action: ${JSON.stringify(layout)}`);
        fs.writeFileSync(`/tmp/dbc-extension-payment-full-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS complete extension payment card in real chat fixture at 320px and 1280px.');return;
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
    if(process.env.DBC_CATALOGUE_QUANTITY_ONLY==='1'){
      for(const width of [320,390,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
        for(let index=0;index<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]')`);index++)await wait(50);
        await client.evaluate(`(()=>{const fonts=document.createElement('link');fonts.rel='stylesheet';fonts.href='/site-fonts.css';document.head.append(fonts);const style=document.createElement('style');style.textContent='html,body,#root{font-family:Inter,"Inter Fallback",sans-serif!important}';document.head.append(style)})()`);await wait(150);await client.evaluate(`document.fonts.ready`);
        await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]'),scroller=card.closest('[aria-label="Rental conversation"]');if(scroller)scroller.scrollTop+=card.getBoundingClientRect().top-scroller.getBoundingClientRect().top;else card.scrollIntoView({block:'start'});})()`);await wait(500);
        const result=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]'),image=card.querySelector('img'),badge=card.querySelector('[data-testid="gaffer-catalogue-availability"]'),rect=card.getBoundingClientRect();return {identity:document.body.innerText.includes('DB CINEMA'),route:location.pathname,font:getComputedStyle(card).fontFamily,text:card.innerText,badge:badge.innerText,width:document.documentElement.scrollWidth,cardLeft:rect.left,cardRight:rect.right,imageLoaded:image?.complete&&image?.naturalWidth>0}})()`);
        assert(result.identity&&result.route==='/'&&result.font.includes('Inter')&&await client.evaluate(`document.fonts.check('14px Inter')`)&&result.width<=width&&result.cardLeft>=0&&result.cardRight<=width&&result.badge==='1 available'&&result.text.includes('per item')&&result.text.includes('£99.00'),`Catalogue quantity card at ${width}px: ${JSON.stringify(result)}`);
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:1500,deviceScaleFactor:1,mobile:width<1024});await wait(100);
        await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(100);
        const fullBounds=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]'),rect=card.getBoundingClientRect();return {top:rect.top,bottom:rect.bottom}})()`);
        assert(fullBounds.top>=0&&fullBounds.bottom<=1500,`Complete recommendation card is visible at ${width}px: ${JSON.stringify(fullBounds)}`);
        if(width===1280)assert(await client.evaluate(`(()=>{const cards=[...document.querySelectorAll('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]')];return cards.length>=2&&cards[1].getBoundingClientRect().height+100<cards[0].getBoundingClientRect().height})()`),'short unavailable recommendation does not stretch to the height of a longer adjacent card');
        fs.writeFileSync(`/tmp/dbc-catalogue-card-font-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});await wait(100);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]').textContent`), /£99\.00 for 1 day/, 'price and rental period remain separated in the text exposed to assistive technology');
        const beforeRequest = await client.evaluate(`window.__mutations.length`);
        await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-request-change"]').click()`); await wait(150);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-item-change-request"]')?.value`), /discuss using Sony FX3 camera for this rental.*price difference/i, 'the change button opens the real kit-change form with the proposed item');
        assert.equal(await client.evaluate(`window.__mutations.length`), beforeRequest, 'preparing a request must not send a message or mutate a booking');
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid^="renter-item-change-"] input:checked').length`), 0, 'the renter chooses which booked item is affected');
        const formVisibility = await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="renter-item-change-request"]').closest('form'),heading=form.querySelector('h3'),box=heading.getBoundingClientRect(),hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);return {top:box.top,bottom:box.bottom,visible:hit===heading||heading.contains(hit)}})()`);
        assert(formVisibility.visible && formVisibility.top >= 0 && formVisibility.bottom <= 844, `Kit-change heading must not be hidden by chat controls at ${width}px: ${JSON.stringify(formVisibility)}`);
        fs.writeFileSync(`/tmp/dbc-gaffer-alternative-request-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[data-testid="renter-item-change-0"] input').click()`); await wait(50);
        await client.evaluate(`document.querySelector('[data-testid="renter-item-change-request"]').closest('form').requestSubmit()`); await wait(150);
        const request = await client.evaluate(`window.__mutations.findLast(call=>call.ref==='rentalRequests.submit')?.args`);
        assert.equal(request?.kind, 'items'); assert.deepEqual(request?.itemLineIndexes, [0]); assert.match(request?.detail ?? '', /Sony FX3 camera/);
        await client.evaluate(`(()=>{const button=document.querySelector('[data-message-id="catalogue-link-audit"] [aria-label="Add one Sony FX3 camera"]');button.click();button.click()})()`);await wait(200);
        assert.equal(await client.evaluate(`window.__selection.lines[0]?.qty`),1,'the add control submits the selected listing quantity');
        assert.equal(await client.evaluate(`window.__mutations.filter(call=>call.ref==='gafferSelection.select').length`),1,'two same-turn clicks submit only one selection mutation');
        const quantityAccessibility=await client.evaluate(`(()=>{const group=document.querySelector('[role="group"][aria-label="Quantity of Sony FX3 camera in your kit"]');return {status:group?.querySelector('[role="status"]')?.textContent,atomic:group?.querySelector('[role="status"]')?.getAttribute('aria-atomic'),remove:!!group?.querySelector('[aria-label="Remove one Sony FX3 camera"]:not(:disabled)') }})()`);
        assert.deepEqual(quantityAccessibility,{status:'1 selected',atomic:'true',remove:true},'selected quantity is announced and the remove action becomes available');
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
        await client.cmd('Page.bringToFront');
        await client.evaluate(`document.querySelector('[data-testid="gaffer-selection-summary"] button').focus()`);
        assert.equal(await client.evaluate(`document.activeElement===document.querySelector('[data-testid="gaffer-selection-summary"] button')`),true,'quote button receives keyboard focus');
        await client.cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
        await client.cmd('Input.dispatchKeyEvent',{type:'char',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});
        await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await wait(100);
        assert.equal(await client.evaluate(`window.__actions.filter(action=>action.ref==='gafferSelection.quote').length`),previousActionCount+1,'keyboard activation checks the kit');
        await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [aria-label="Remove one Sony FX3 camera"]').click()`);await wait(100);
        assert.equal(await client.evaluate(`document.querySelector('[role="group"][aria-label="Quantity of Sony FX3 camera in your kit"] [role="status"]').textContent`),'0 selected','removal announces the updated quantity');
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="gaffer-selection-summary"]').length`),0,'removing the final item clears the kit summary');
        await client.evaluate(`window.__selection={revision:12,lines:[{listingId:'fixture-fx3',messageId:'earlier-suggestion',qty:2}]};window.dispatchEvent(new Event('fixture-selection'))`);await wait(150);
        await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]'),scroller=card.closest('[aria-label="Rental conversation"]');scroller.scrollTop+=card.getBoundingClientRect().top-scroller.getBoundingClientRect().top})()`);await wait(150);
        const dateControl=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]'),button=[...card.querySelectorAll('button')].find(node=>node.textContent.includes('Use these dates')),rect=button.getBoundingClientRect();return {text:button.textContent,left:rect.left,right:rect.right,height:rect.height,width:document.documentElement.scrollWidth,quantityGroups:card.querySelectorAll('[role="group"]').length}})()`);
        assert(dateControl.text.includes('2 selected')&&dateControl.left>=0&&dateControl.right<=width&&dateControl.height>=44&&dateControl.width<=width&&dateControl.quantityGroups===0,`Date action fits and has no misleading zero quantity at ${width}px: ${JSON.stringify(dateControl)}`);
        await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="catalogue-link-audit"]'),button=[...card.querySelectorAll('button')].find(node=>node.textContent.includes('Use these dates')),scroller=card.closest('[aria-label="Rental conversation"]');scroller.scrollTop+=button.getBoundingClientRect().bottom-scroller.getBoundingClientRect().bottom+24})()`);await wait(150);
        fs.writeFileSync(`/tmp/dbc-gaffer-date-change-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`window.__failSelection=true;[...document.querySelector('[data-message-id="catalogue-link-audit"]').querySelectorAll('button')].find(node=>node.textContent.includes('Use these dates')).click()`);await wait(150);
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [role="alert"]')?.textContent`),'We couldn’t update your kit. Check the selection and try again.','an unknown selection failure is announced without exposing internal errors');
        assert.equal(await client.evaluate(`window.__selection.lines[0].messageId`),'earlier-suggestion','failed mutation leaves selection unchanged');
        await client.evaluate(`window.__failSelection=false;[...document.querySelector('[data-message-id="catalogue-link-audit"]').querySelectorAll('button')].find(node=>node.textContent.includes('Use these dates')).click()`);await wait(150);
        const changed=await client.evaluate(`({selection:window.__selection,action:window.__mutations.at(-1).args,error:document.querySelector('[data-message-id="catalogue-link-audit"] [role="alert"]')?.textContent??null})`);
        assert.equal(changed.action.replaceDates,true);assert.equal(changed.action.expectedRevision,12);assert.equal(changed.action.qty,2);assert.equal(changed.selection.lines[0].messageId,'catalogue-link-audit');assert.equal(changed.error,null);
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
      }
      console.log('PASS renter composer font and layout at 320px and 390px; synthetic fixture');
      return;
    }
    if(process.env.DBC_CHAT_LINK_ONLY==='1'){
      for(const width of [390,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?direct-old=1&unavailable-link=1`});
        for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.innerText.includes('isn’t available to this account')`);attempt++)await wait(50);
        const result=await client.evaluate(`(()=>{const status=document.querySelector('[role="status"]'),button=[...document.querySelectorAll('button')].find(item=>item.textContent.includes('Open account support')),box=status?.getBoundingClientRect();return {text:status?.innerText,width:document.documentElement.scrollWidth,box:box&&{left:box.left,right:box.right},button:!!button}})()`);
        assert.match(result.text,/isn’t available to this account/);assert.match(result.text,/checkout email/);assert(result.button&&result.width<=width&&result.box.left>=0&&result.box.right<=width,JSON.stringify(result));
        fs.writeFileSync(`/tmp/dbc-renter-link-unavailable-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`[...document.querySelectorAll('button')].find(item=>item.textContent.includes('Open account support')).click()`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`!document.body.innerText.includes('isn’t available to this account')`);attempt++)await wait(50);
        assert.equal(await client.evaluate(`document.body.innerText.includes('isn’t available to this account')`),false,'Account support remains accessible');
      }
      console.log('PASS renter unavailable deep-link fallback at 390px and 1280px.');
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
    if(process.env.DBC_REMINDER_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<1024});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1`});
        for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="stale-reminder-audit"]')`);i++)await wait(50);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="stale-confirmation-audit"]')?.innerText??''`),/Past booking update.*rental status may have changed/is,'A superseded booking confirmation is presented as history');
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-message-id="stale-confirmation-audit"]')?.innerText??''`),/Your booking is confirmed/,'Old confirmation metadata must not override a readiness block');
        await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>{if(message.dataset.messageId!=='stale-reminder-audit')message.style.display='none'});document.querySelector('[data-message-id="stale-reminder-audit"]').scrollIntoView({block:'center'})})()`);await wait(100);
        const data=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="stale-reminder-audit"]'),warning=card?.querySelector('[data-testid="reminder-history-warning"]'),r=warning?.getBoundingClientRect(),b=card?.getBoundingClientRect();return{identity:document.querySelector('.site-head strong')?.textContent,route:location.pathname,font:getComputedStyle(document.body).fontFamily,text:card?.innerText,width:document.documentElement.scrollWidth,warningWidth:warning?.scrollWidth,warningClient:warning?.clientWidth,inside:r&&b&&r.left>=b.left&&r.right<=b.right}})()`);
        assert(data.identity==='DB CINEMA'&&data.route==='/'&&data.font.includes('Arial')&&data.text.includes('Check latest details')&&data.text.includes('Details may have changed')&&data.text.includes('2× Sony FX3 camera')&&data.width<=width&&data.warningWidth<=data.warningClient+1&&data.inside,`Synthetic reminder fixture at ${width}px: ${JSON.stringify(data)}`);
        fs.writeFileSync(`/tmp/dbc-reminder-warning-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS reminder warning synthetic chat fixture: 320px and 1280px');
      return;
    }
    for (const width of [390, 1280]) {
      await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:width<768});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?more-rentals=1`});
      for(let i=0;i<100&&!await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.includes('Older rental conversations'))`);i++)await wait(50);
      await wait(500);
      await client.evaluate(`document.querySelector('[aria-label="Your conversations"] button:last-child').focus()`);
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
      assert.match(await client.evaluate(`document.querySelector('[aria-label="Your conversations"] [aria-current="true"]')?.innerText`),/Account support/);
      await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-chat',{detail:{bookingId:'booking-camera'}}))`);await wait(100);
      assert.match(await client.evaluate(`document.querySelector('[aria-label="Your conversations"] [aria-current="true"]')?.innerText`),/Sony FX3 camera/,'A repeated focus on the same URL reselects the requested rental after the user switched chats');
      if(pinned.selected.length!==1)fs.writeFileSync(`/tmp/dbc-directory-selection-failure-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      assert.equal(pinned.selected.length,1,`Exactly one directory conversation is selected at ${width}px`);
      assert(pinned.selected[0].includes('Sony FX3 camera')&&pinned.width<=width,`A directly opened older rental is visible and selected without overflow at ${width}px: ${JSON.stringify(pinned)}`);
      if (width === 390) {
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
        await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'x'.repeat(1990));field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        await wait(50);
        await client.evaluate(`window.dispatchEvent(new CustomEvent('dbc:prefill-rental-message',{detail:{bookingId:'booking-camera',text:'Please check the alternative.'}}))`);
        await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]').value`),'x'.repeat(1990),'an oversized addition never truncates the unsent draft');
        assert.match(await client.evaluate(`document.body.innerText`),/draft is too long/i);
        await client.evaluate(`(()=>{const field=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      }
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
    for (const [width,height] of [[320,640],[320,667],[390,844],[430,932],[768,900],[1280,900]]) {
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
        await client.evaluate(`(()=>{const originalDigest=crypto.subtle.digest.bind(crypto.subtle),originalBitmap=window.createImageBitmap,originalFetch=window.fetch;window.__preparedUpload=null;Object.defineProperty(crypto.subtle,'digest',{configurable:true,value:async(...args)=>{Object.defineProperty(crypto.subtle,'digest',{configurable:true,value:originalDigest});throw Error('Synthetic hash interruption')}});window.createImageBitmap=async()=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;canvas.close=()=>{};return canvas};window.fetch=async(url,options)=>{if(options?.method==='POST'&&String(url).includes('chat-attachment')){window.__preparedUpload={type:options.body.type,name:options.body.name};window.createImageBitmap=originalBitmap;window.fetch=originalFetch;return new Response('{}',{status:200})}return originalFetch(url,options)};const input=document.querySelector('[aria-label="Choose a supported chat image or TXT file"]'),transfer=new DataTransfer();transfer.items.add(new File(['synthetic phone image'],'retry.heic',{type:'image/heic'}));input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
        await client.evaluate(`document.querySelector('[data-testid="phone-photo-send"]').click()`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`);attempt++)await wait(50);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`),true,'An interrupted source hash offers a retry');
        await client.evaluate(`document.querySelector('[data-testid="chat-attachment-retry"]').click()`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`!!window.__preparedUpload`);attempt++)await wait(50);
        assert.deepEqual(await client.evaluate(`window.__preparedUpload`),{type:'image/png',name:'retry-converted.png'},'Retry converts a phone photo when the first attempt failed before preparation');
        await client.evaluate(`Array.from(document.querySelectorAll('[aria-label="Your conversations"] button')).find(button=>button.textContent.includes('Sony FX3 camera')).click()`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')==='false'`);attempt++)await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')`),'false','The rental opens after the attachment is cancelled');
        await client.evaluate(`Array.from(document.querySelectorAll('[aria-label="Your conversations"] button')).find(button=>button.textContent.includes('Account support')).click()`);
        for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')==='true'`);attempt++)await wait(50);
        await client.evaluate(`(()=>{const input=document.querySelector('[data-conversation-scope] textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Please keep this draft');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        await wait(100);
        await client.evaluate(`Array.from(document.querySelectorAll('[aria-label="Your conversations"] button')).find(button=>button.textContent.includes('Sony FX3 camera')).click()`);
        for(let attempt=0;attempt<100&&await client.evaluate(`document.querySelector('[data-renter-support]')?.getAttribute('data-renter-support')!=='false'`);attempt++)await wait(50);
        await client.evaluate(`Array.from(document.querySelectorAll('[aria-label="Your conversations"] button')).find(button=>button.textContent.includes('Account support')).click()`);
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
      const gafferHandoff=await client.evaluate(`window.__gafferOpen`);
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
      assert.equal(kitCue.visible,width<=640,`The swipe cue appears only where the kit rail scrolls at ${width}px`);
      assert.equal(kitCue.decorative,'true','The visual cue does not duplicate the accessible scroll-region label');
      assert(booking.handover.visible&&booking.handover.maps.length===1&&booking.handover.maps[0].href.includes(encodeURIComponent('The Grand Building, Trafalgar Square, London WC2N 5EJ'))&&(width<=430||booking.handover.maps[0].height>=40),`Confirmed renter handover includes directions for the exact shown address at ${width}px: ${JSON.stringify(booking.handover)}`);
      assert.match(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.innerText??''`),/Verification approved/, 'the synthetic confirmed, paid and Didit-approved booking must not display a pending-verification badge');
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-stage"]')?.dataset.tone`),'positive','Approved verification uses the positive badge');
      if(width===390){
        const longKit=await client.evaluate(`(()=>{const rail=document.querySelector('[aria-label="Rental items, scroll for more"]'),title=rail.querySelector('strong'),original=title.textContent;title.textContent='AnExceptionallyLongUnbrokenProfessionalCameraListingNameForThisRental';const result={fits:title.scrollWidth<=title.clientWidth+1,visible:title.scrollHeight<=title.clientHeight+1,region:rail.getAttribute('role'),tabindex:rail.tabIndex,scrollable:rail.scrollWidth>rail.clientWidth};title.textContent=original;return result})()`);
        assert(longKit.fits&&longKit.visible&&longKit.region==='region'&&longKit.tabindex===0&&longKit.scrollable,`The kit strip exposes a keyboard-scrollable region and full long listing name: ${JSON.stringify(longKit)}`);
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
        assert(await client.evaluate(`(()=>{const rail=document.querySelector('[aria-label="Rental items, scroll for more"]');rail.focus();return rail.matches(':focus-visible')&&getComputedStyle(rail).outlineStyle!=='none'})()`),'The kit strip shows visible keyboard focus');
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'ArrowRight',code:'ArrowRight',windowsVirtualKeyCode:39});await wait(200);
        assert(await client.evaluate(`document.querySelector('[aria-label="Rental items, scroll for more"]').scrollLeft>0`),'Keyboard arrow scrolls the booked listing strip');
        fs.writeFileSync('/tmp/dbc-renter-kit-keyboard-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      if(width<=430){
        const collapsedHandover=await client.evaluate(`(()=>{const section=document.querySelector('[data-testid="renter-handover-details"]'),button=section?.querySelector('button'),call=section?.querySelector(':scope > a'),b=button?.getBoundingClientRect(),c=call?.getBoundingClientRect(),icon=call?.querySelector('svg')?.getBoundingClientRect();return {expanded:button?.getAttribute('aria-expanded'),height:section?.getBoundingClientRect().height,callVisible:!!c&&getComputedStyle(call).display!=='none',callWidth:c?.width,callHeight:c?.height,iconCentered:!!c&&!!icon&&Math.abs((c.left+c.right-icon.left-icon.right)/2)<1,separate:!!b&&!!c&&b.right<=c.left+1,callHref:call?.getAttribute('href'),callLabel:call?.getAttribute('aria-label'),address:button?.innerText}})()`);
        assert(collapsedHandover.expanded==='false'&&collapsedHandover.height<=65&&collapsedHandover.callVisible&&collapsedHandover.callWidth>=44&&collapsedHandover.callHeight>=44&&collapsedHandover.iconCentered&&collapsedHandover.separate&&collapsedHandover.callHref==='tel:+447933019849'&&collapsedHandover.callLabel.includes('Call Leo')&&collapsedHandover.address.includes('Grand Building'),`Compact handover retains the address and a separate accessible call action: ${JSON.stringify(collapsedHandover)}`);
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
          const handoverReadability=await client.evaluate(`(()=>{const strip=document.querySelector('[data-testid="renter-handover-details"]'),number=strip.querySelector(':scope > a strong'),meeting=strip.querySelector('[class*="handoverLocations"] p'),numberBox=number.getBoundingClientRect(),toggle=strip.querySelector('button').getBoundingClientRect();return{phoneFont:parseFloat(getComputedStyle(number).fontSize),meetingFont:parseFloat(getComputedStyle(meeting).fontSize),numberFits:number.scrollWidth<=number.clientWidth+1,separate:numberBox.left>=toggle.right-1,documentFits:document.documentElement.scrollWidth<=innerWidth}})()`);
          assert(handoverReadability.phoneFont>=12&&handoverReadability.meetingFont>=12&&handoverReadability.numberFits&&handoverReadability.separate&&handoverReadability.documentFits,`Pickup phone and meeting instructions remain readable and do not overlap at 320px: ${JSON.stringify(handoverReadability)}`);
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
      if(width<=640) assert(booking.itemRail?.scrollWidth>booking.itemRail?.clientWidth&&booking.itemRail.scrollSnap.includes('x')&&booking.images.every(image=>image.width>=60),`Pass 2 mobile listing photos use larger, swipeable snap cards without widening the page at ${width}px: ${JSON.stringify({rail:booking.itemRail,images:booking.images,documentWidth:booking.documentWidth})}`);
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
      assert(cancellationStart.policyVisible&&cancellationStart.termsVisible&&cancellationStart.focused&&cancellationStart.termsVersion.endsWith('2026-11-v21'),`Pass 4 the focused dialog shows the accepted terms ${width}px: ${JSON.stringify(cancellationStart)}`);
      assert(cancellationStart.font>=(width<=767?16:12),`Pass 4 cancellation input remains readable at ${width}px: ${JSON.stringify(cancellationStart)}`);
      const cancellation=await client.evaluate(`(()=>{
        const dialog=document.querySelector('[data-testid="renter-request-overlay"]:not([hidden]) [role="dialog"]');
        const body=dialog.querySelector('[class*="renterRequestBody"]'),form=body.querySelector('form');
        const submit=form.querySelector('button[type="submit"]')??[...form.querySelectorAll('button')].find(button=>button.textContent.trim()==='Request cancellation');
        const summary=form.querySelector('[data-testid="renter-cancellation-summary"] legend');
        const details=[...form.querySelectorAll('details')].find(panel=>panel.querySelector('summary')?.textContent.includes('What happens next'));
        const composer=document.querySelector('[data-testid="renter-chat-composer"]').getBoundingClientRect();
        const bounds=dialog.getBoundingClientRect();
        submit.scrollIntoView({block:'end',behavior:'instant'});
        const button=submit.getBoundingClientRect(),scroll=body.getBoundingClientRect();
        return {fits:bounds.top>=0&&bounds.left>=0&&bounds.right<=innerWidth&&bounds.bottom<=innerHeight,
          submitReachable:button.top>=scroll.top-1&&button.bottom<=scroll.bottom+1,submitHeight:button.height,backgroundFits:composer.bottom<=innerHeight+1,
          policyLength:form.querySelector('[data-testid="renter-cancellation-policy-line"]').textContent.trim().length,
          helpHeight:details?.querySelector('summary').getBoundingClientRect().height,helpCollapsed:!!details&&!details.open,
          choice:summary?.textContent,dialogOverflow:getComputedStyle(body).overflowY,pageScroll:window.scrollY,documentWidth:document.documentElement.scrollWidth};
      })()`);
      assert(cancellation.fits&&cancellation.documentWidth<=width&&(width>=1024||cancellation.backgroundFits),`Pass 4 cancellation dialog and underlying composer fit at ${width}x${height}: ${JSON.stringify(cancellation)}`);
      assert(cancellation.submitReachable&&cancellation.submitHeight>=(width>=1024?32:40)&&cancellation.dialogOverflow==='auto'&&cancellation.pageScroll===0,`Pass 4 scrolls only the cancellation dialog to reach Submit at ${width}px: ${JSON.stringify(cancellation)}`);
      assert(cancellation.policyLength<150&&cancellation.helpCollapsed&&cancellation.helpHeight>=44&&cancellation.choice==='Choose how to receive the rental value',`Pass 4 cancellation terms and outcome controls stay concise at ${width}px: ${JSON.stringify(cancellation)}`);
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
          assert(reminder.product==='DB CINEMA'&&reminder.route==='/'&&reminder.bodyFont.includes('Arial')&&reminder.text.includes('Check latest details')&&reminder.text.includes('Details may have changed')&&reminder.text.includes('2× Sony FX3 camera')&&reminder.width<=reminderWidth&&reminder.warningWidth<=reminder.warningClient+1&&reminder.rect.left>=reminder.bounds.left&&reminder.rect.right<=reminder.bounds.right,`Reminder warning is legible in the explicit synthetic DB Cinema chat fixture at ${reminderWidth}px: ${JSON.stringify(reminder)}`);
          fs.writeFileSync(`/tmp/dbc-reminder-warning-${reminderWidth}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>message.style.display='')})()`);
        }
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait(50);
        const offer=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-offer"]');return{text:card?.innerText??'',image:card?.querySelector('img')?.getAttribute('src'),button:!!card?.querySelector('[data-testid="late-extension-accept"]')}})()`);
        assert(offer.button&&offer.text.includes('£27.00')&&offer.text.includes('original return time')&&offer.text.includes('Proposed late time covers until')&&offer.text.includes('Proposed return')&&offer.text.includes('Offer total')&&offer.text.includes('Overdue rental time · 1 day')&&offer.image,`Late offer shows proposed boundaries, item photo, total, and payment gate: ${JSON.stringify(offer)}`);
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
        await client.evaluate(`window.__failLate=true;document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-accept"]').click()`);await wait(100);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="late-offer-audit"] [role=alert]')?.innerText??''`),/couldn't confirm whether the offer was accepted or a payment link was created.*check this chat or ask the team before trying again/i,'A lost response does not imply acceptance or payment-link creation failed');
        await client.evaluate(`window.__failLate=false`);
        const linkAudit=await client.evaluate(`(()=>{const message=document.querySelector('[data-message-id="link-audit"]'),copy=message?.querySelector('p'),anchors=[...(message?.querySelectorAll('a')??[])].map(a=>({text:a.textContent.trim(),href:a.getAttribute('href'),label:a.getAttribute('aria-label'),height:a.getBoundingClientRect().height,target:a.getAttribute('target'),rel:a.getAttribute('rel')})),text=message?.innerText??'';return{anchors,whiteSpace:copy&&getComputedStyle(copy).whiteSpace,lineBreaks:copy?.querySelectorAll('br').length??0,unsafeText:['external','spoof','other email','script'].every(label=>text.includes(label))&&!text.includes('[external](')&&!text.includes('[spoof](')&&!text.includes('[other email](')&&!text.includes('[script](')&&!text.includes('evil.example')&&!text.includes('attacker@example.com'),duplicatedEmail:text.includes('Email: dbcinemarentals@gmail.com'),documentWidth:document.documentElement.scrollWidth}})()`);
        assert(linkAudit.anchors.length===2,`Pass 6 only the contact-form and one email action render as buttons: ${JSON.stringify(linkAudit)}`);
        assert(linkAudit.anchors[0].href==='https://dbcinemarentals.com/contact'&&!linkAudit.anchors[0].target&&!linkAudit.anchors[0].rel&&linkAudit.anchors[0].label==='Open contact form',`Pass 6 root-relative contact route is normalized to a first-party same-tab action: ${JSON.stringify(linkAudit.anchors[0])}`);
        assert(linkAudit.anchors[1].href==='mailto:info@dbcinemarentals.com?subject=Rental%20support'&&!linkAudit.anchors[1].target&&linkAudit.anchors[1].label==='Email support',`Pass 6 the historical support link opens the current mailbox without a new tab: ${JSON.stringify(linkAudit.anchors[1])}`);
        assert(linkAudit.anchors[0].height>=43.5&&linkAudit.anchors.every(anchor=>anchor.label)&&linkAudit.anchors[1].height>=16&&!linkAudit.duplicatedEmail,`Pass 6 the contact action has a touch-friendly target, the email remains an accessible link, and a repeated address is omitted: ${JSON.stringify(linkAudit)}`);
        assert(linkAudit.unsafeText&&linkAudit.whiteSpace==='normal'&&linkAudit.lineBreaks>=3&&linkAudit.documentWidth<=390,`Pass 6 unsafe links show readable labels without targets, semantic line breaks remain intact, and the message fits mobile width: ${JSON.stringify(linkAudit)}`);
        await client.evaluate(`document.querySelectorAll('[data-message-id="catalogue-image-fallback-audit"] img,[data-message-id="cart-image-fallback-audit"] img').forEach(img=>{img.loading='eager'})`);await wait(500);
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
        assert(actionLinkAudit.extensionPayment.card&&actionLinkAudit.extensionPayment.text.includes('Extra time')&&actionLinkAudit.extensionPayment.text.includes('Payment needed')&&!actionLinkAudit.extensionPayment.text.includes('Extension approved · pay to confirm'),`The extension card shows the current payment state without duplicated prose: ${JSON.stringify(actionLinkAudit.extensionPayment)}`);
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
        assert.match(minimumCard.text,/Quoted dates: 2 Jan 2030 – 4 Jan 2030/, 'Gear suggestions show human-readable quoted dates');
        assert.equal(minimumCard.identity,'DB CINEMA');
        assert.match(minimumCard.font,/Arial/i);
        assert.equal(minimumCard.badge,'3-day minimum');
        assert.equal(minimumCard.href,'/gear/sony-fx3');
        assert.equal(await client.evaluate(`document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card-link"]').getAttribute('aria-label')`),'View Sony FX3 camera','The link identifies its listing without claiming it immediately adds to the basket');
        assert.match(minimumCard.text,/View item details/);
        assert(!minimumCard.overflow&&!minimumCard.text.includes('Open for dates')&&!minimumCard.text.includes('for 1 day'));
        const longCategoryLayout=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card"]'),badge=card.querySelector('[data-testid="gaffer-catalogue-availability"]'),category=badge.previousElementSibling,original=category.textContent;category.textContent='ProfessionalCameraAccessoriesAndLongUnbrokenCategoryName';const first=category.getBoundingClientRect(),second=badge.getBoundingClientRect(),bounds=card.getBoundingClientRect(),result={left:first.left,right:first.right,top:first.top,bottom:first.bottom,badgeLeft:second.left,badgeRight:second.right,badgeTop:second.top,badgeBottom:second.bottom,cardLeft:bounds.left,cardRight:bounds.right};category.textContent=original;return result})()`);
        assert(longCategoryLayout.left>=longCategoryLayout.cardLeft-1&&longCategoryLayout.right<=longCategoryLayout.cardRight+1&&(longCategoryLayout.right<=longCategoryLayout.badgeLeft+1||longCategoryLayout.bottom<=longCategoryLayout.badgeTop+1||longCategoryLayout.badgeBottom<=longCategoryLayout.top+1),`Long category and badge never overlap or leave the card: ${JSON.stringify(longCategoryLayout)}`);
        assert.match(await client.evaluate(`document.querySelector('[data-message-id="minimum-rental-audit"]').innerText`),/Availability can change and is not reserved/);
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-message-id="minimum-rental-audit"]').innerText`),/Availability is a live check/);
        await client.evaluate(`(()=>{document.querySelector('[data-testid="rental-extension-panel"]').style.display='none';document.querySelectorAll('[data-conversation-scope] [data-message-id]').forEach(message=>{if(message.dataset.messageId!=='minimum-rental-audit')message.style.display='none'});const pane=document.querySelector('[aria-label="Rental conversation"]'),message=document.querySelector('[data-message-id="minimum-rental-audit"]');pane.scrollTop+=message.getBoundingClientRect().top-pane.getBoundingClientRect().top-12})()`);await wait(100);
        const recommendationLayout=await client.evaluate(`(()=>{const message=document.querySelector('[data-message-id="minimum-rental-audit"]'),pane=document.querySelector('[aria-label="Rental conversation"]'),meta=message.querySelector('[class*="messageMeta"]'),card=message.querySelector('[data-testid="gaffer-catalogue-card"]'),composer=document.querySelector('[data-testid="renter-chat-composer"]'),m=meta.getBoundingClientRect(),p=pane.getBoundingClientRect(),c=card.getBoundingClientRect(),f=composer.getBoundingClientRect();return {metaTop:m.top,paneTop:p.top,paneBottom:p.bottom,composerTop:f.top,cardLeft:c.left,cardRight:c.right,cardWidth:c.width,viewport:innerWidth,copyBackground:getComputedStyle(message.querySelector('.management-conversation-message-copy')).backgroundColor}})()`);
        assert(recommendationLayout.metaTop>=recommendationLayout.paneTop-1&&recommendationLayout.paneBottom<=recommendationLayout.composerTop+1&&recommendationLayout.cardLeft>=0&&recommendationLayout.cardRight<=recommendationLayout.viewport&&recommendationLayout.cardWidth>=200,`Recommendation must fit between the conversation header and composer: ${JSON.stringify(recommendationLayout)}`);
        const chrome=await client.evaluate(`(()=>{const scope=document.querySelector('[data-conversation-scope]'),measure=element=>element.getBoundingClientRect().height;return {header:measure(scope.querySelector('header')),handover:measure(scope.querySelector('[data-testid="renter-handover-details"]')),booking:measure(scope.querySelector('[data-testid="rental-stage"]').parentElement),messages:measure(scope.querySelector('[aria-label="Rental conversation"]'))}})()`);
        assert(chrome.header<=60&&chrome.handover<=52&&chrome.booking<=58&&chrome.messages>=180,`Mobile rental context stays compact without sacrificing the chat: ${JSON.stringify(chrome)}`);
        assert.equal(recommendationLayout.copyBackground,'rgba(0, 0, 0, 0)');
        assert(await client.evaluate(`(()=>{const intro=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-intro"]');return !!intro&&intro.innerText.includes('three-day minimum')&&getComputedStyle(intro).borderTopStyle!=='none'})()`),'Recommendation intro is readable in its own frosted surface');
        const suggestionDetails=await client.evaluate(`(()=>{const suggestion=document.querySelector('[data-message-id="minimum-rental-audit"] [aria-label="Gaffer gear suggestions"]'),details=suggestion.querySelector('details'),image=suggestion.querySelector('img'),box=image.getBoundingClientRect();return{summary:details.querySelector('summary').innerText,open:details.open,text:details.innerText,availability:suggestion.innerText,imageWidth:box.width,imageHeight:box.height}})()`);
        assert(suggestionDetails.summary==='Pricing details'&&!suggestionDetails.open&&suggestionDetails.availability.includes('Availability can change and is not reserved.')&&Math.abs(suggestionDetails.imageWidth/suggestionDetails.imageHeight-1.5)<0.05,`The recommendation retains its 3:2 listing image and visible availability disclosure: ${JSON.stringify(suggestionDetails)}`);
        const imageLayout=await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]').getBoundingClientRect(),image=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card"] img').getBoundingClientRect();return {top:image.top,bottom:image.bottom,paneTop:pane.top,paneBottom:pane.bottom}})()`);
        assert(imageLayout.top>=imageLayout.paneTop-1&&imageLayout.bottom<=imageLayout.paneBottom+1,`The listing image is not hidden behind the chat header or composer: ${JSON.stringify(imageLayout)}`);
        fs.writeFileSync('/tmp/dbc-gaffer-minimum-rental-intro-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const pricingTarget=await client.evaluate(`(()=>{const summary=document.querySelector('[data-message-id="minimum-rental-audit"] details summary'),rect=summary.getBoundingClientRect();summary.focus();return{height:rect.height,focused:document.activeElement===summary}})()`);
        assert(pricingTarget.height>=44&&pricingTarget.focused,`Pricing details has a mobile-sized and keyboard-focusable target: ${JSON.stringify(pricingTarget)}`);
        fs.writeFileSync('/tmp/dbc-gaffer-pricing-details-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
        assert(await client.evaluate(`(()=>{const details=document.querySelector('[data-message-id="minimum-rental-audit"] details');return details.open&&details.innerText.includes('delivery and other checkout adjustments are separate')})()`),'Pricing details remain available on demand');
        await client.evaluate(`document.querySelector('[data-message-id="minimum-rental-audit"] details summary').click()`);
        fs.writeFileSync('/tmp/dbc-gaffer-minimum-rental-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]'),button=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card-link"]');pane.scrollTop+=button.getBoundingClientRect().bottom-pane.getBoundingClientRect().bottom+8})()`);await wait(100);
        const visibleGearAction=await client.evaluate(`(()=>{const pane=document.querySelector('[aria-label="Rental conversation"]'),button=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card-link"]'),bounds=button.getBoundingClientRect(),viewport=pane.getBoundingClientRect();return{top:bounds.top,bottom:bounds.bottom,height:bounds.height,paneTop:viewport.top,paneBottom:viewport.bottom,href:button.getAttribute('href')}})()`);
        assert(visibleGearAction.height>=43.9&&visibleGearAction.top>=visibleGearAction.paneTop-1&&visibleGearAction.bottom<=visibleGearAction.paneBottom+1&&visibleGearAction.href==='/gear/sony-fx3',`The real listing action scrolls fully above the composer: ${JSON.stringify(visibleGearAction)}`);
        fs.writeFileSync('/tmp/dbc-gaffer-minimum-rental-action-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`(()=>{const button=document.querySelector('[data-message-id="minimum-rental-audit"] [data-testid="gaffer-catalogue-card-link"]');button.addEventListener('click',event=>{window.fixtureGearLink=event.currentTarget.getAttribute('href');event.preventDefault()},{once:true});button.click()})()`);assert.equal(await client.evaluate('window.fixtureGearLink'),'/gear/sony-fx3','The visible gear action activates its first-party listing link');
        assert(actionLinkAudit.catalogue.some(item=>item.title==='Unsafe listing'&&item.availability==='Listing unavailable'&&!item.href&&!item.quotes)&&actionLinkAudit.catalogue.some(item=>item.title==='Missing route'&&item.availability==='Listing unavailable'&&!item.href&&!item.quotes),`Pass 6 malformed or missing listing paths have no availability claim, quote copy, or action link: ${JSON.stringify(actionLinkAudit.catalogue)}`);
        const pricedSuggestion=await client.evaluate(`document.querySelector('[data-message-id="catalogue-link-audit"] [data-testid="gaffer-catalogue-card"]')?.innerText??''`);
        assert.match(pricedSuggestion,/Quoted dates: 2 Jan 2030 – 3 Jan 2030/,'A historical quote shows the dates it applies to');
        assert.match(pricedSuggestion,/Includes £9\.00 same-day booking fee/,'A member quote displays its own included fee, not the standard fee');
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
        assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="extension-payment-chat-card"] svg[viewBox="0 0 100 100"]')).animationName`),'none','extension payment ornament respects reduced motion');
        await client.cmd('Emulation.setEmulatedMedia',{features:[]});
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="extension-payment-chat-link"]').textContent.trim()`),'Continue to secure payment','Opening Stripe must not promise that the extension is already confirmed');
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
    assert.match(await client.evaluate(`document.querySelector('[data-message-id="extension-payment-link-audit"]').innerText`), /original return time stays in place until the extension is confirmed/i, 'Payment alone must not be presented as confirmation');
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
      assert.match(state.card,query==='extension-status=applied'?/Extension return/:/Proposed return/,`${query} labels the date according to application`);
      if(query==='extension-status=applied')assert.match(state.card,/Earlier extension/i,'A confirmed older payment card is distinguished from the other current request');
      assert.match(state.card,/Offer total/);assert.doesNotMatch(state.card,/Amount to pay/,`${query} does not assert a current outstanding amount`);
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
    for(const [suffix,expected,accept,payment] of [['late-status=applied','Your extension is confirmed.',false,false],['late-status=withdrawn','Withdrawn',false,false],['late-status=declined','Declined',false,false],['late-expired=1','This offer has expired',false,false],['late-status=approved','original return time',true,false],['late-status=awaiting_payment','original return time',false,true],['extension-status=loading','Checking status',false,false],['extension-status=missing','Status unavailable',false,false]]) {
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?link-audit=1&${suffix}`});
      for(let i=0;i<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-status"]')`);i++)await wait(50);
      if(suffix.startsWith('late-')) for(let i=0;i<100&&await client.evaluate(`document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-status"]')?.textContent.includes('Checking')`);i++)await wait(50);
      const state=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="late-offer-audit"] [data-testid="late-extension-offer"]');return {text:card?.innerText??'',accept:!!card?.querySelector('[data-testid="late-extension-accept"]'),payment:!!card?.querySelector('[data-testid="late-extension-payment-link"]'),width:document.documentElement.scrollWidth}})()`);
      assert(state.text.includes(expected)&&state.accept===accept&&state.payment===payment&&state.width<=390,`Late offer follows authorized request state ${suffix}: ${JSON.stringify(state)}`);
      assert.match(state.text,/Offer total/,'The immutable quote total is not asserted to be a current amount due');
      assert.doesNotMatch(state.text,/Amount to pay/,'A completed, expired or unchecked offer does not falsely imply an outstanding payment');
      assert.match(state.text,suffix==='late-status=applied'?/Extension return/:/Proposed return/,'The new return is not presented as confirmed before application');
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
    const updateCard=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-requires_input-card"]'),bubble=card?.closest('.management-conversation-message-copy');return{visible:card?.innerText,details:!!card?.querySelector('[data-testid="verification-update-details"]'),padding:getComputedStyle(bubble).paddingLeft,border:getComputedStyle(bubble).borderTopWidth,link:card?.querySelector('[data-testid="verification-resubmit-link"]')?.getAttribute('href'),width:document.documentElement.scrollWidth}})()`);
    assert(updateCard.visible?.includes('Didit needs a replacement document')&&!updateCard.details&&updateCard.padding==='0px'&&updateCard.border==='0px'&&updateCard.link==='/account/verification/booking-camera'&&updateCard.width<=390,`Verification updates display the requested step without hiding it behind another control: ${JSON.stringify(updateCard)}`);
    const verificationLayout=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-requires_input-card"]'),action=card.querySelector('[data-testid="verification-resubmit-link"]'),bounds=card.getBoundingClientRect(),button=action.getBoundingClientRect();return{fits:card.scrollWidth<=card.clientWidth+1,actionHeight:button.height,actionLeft:button.left,actionRight:button.right,cardLeft:bounds.left,cardRight:bounds.right,icon:!!card.querySelector('svg[viewBox="0 0 100 100"]')}})()`);
    assert(verificationLayout.fits&&verificationLayout.icon&&verificationLayout.actionHeight>=43.99&&verificationLayout.actionLeft>=verificationLayout.cardLeft-1&&verificationLayout.actionRight<=verificationLayout.cardRight+1,`Verification action is touch-sized and contained: ${JSON.stringify(verificationLayout)}`);
    await client.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="verification-requires_input-card"] svg[viewBox="0 0 100 100"] g')).animationName`),'none','Verification aperture respects reduced motion');
    await client.cmd('Emulation.setEmulatedMedia',{features:[]});
    fs.writeFileSync('/tmp/dbc-renter-verification-update-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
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
    assert(oldApproval.history?.includes('status has changed')&&!oldApproval.approved&&oldApproval.link==='/account/verification/booking-camera',`A previous approval is clearly historical after rejection: ${JSON.stringify(oldApproval)}`);
    await wait(180);
    const rejectedCard=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="verification-rejected-card"]'),details=card?.querySelector('[data-testid="verification-rejected-details"]'),visibleCopy=card?.cloneNode(true),reply=card?.querySelector('[data-testid="verification-rejected-reply"]'),conversation=card?.closest('[data-message-id]'),scroll=card?.closest('[aria-label="Rental conversation"]');visibleCopy?.querySelector('[data-testid="verification-rejected-details"]')?.remove();return{heading:card?.querySelector('h4')?.innerText,copy:visibleCopy?.innerText,detailsOpen:details?.open,fullCopyPreserved:details?.textContent.includes('provider review says the uploaded address evidence'),replyText:reply?.innerText,height:reply?.getBoundingClientRect().height,cardTop:card?.getBoundingClientRect().top,cardBottom:card?.getBoundingClientRect().bottom,scrollTop:scroll?.getBoundingClientRect().top,scrollBottom:scroll?.getBoundingClientRect().bottom,rentalStatus:document.querySelector('[data-testid="rental-items-in-chat"]')?.innerText,documentWidth:document.documentElement.scrollWidth,messageText:conversation?.innerText}})()`);
    assert(rejectedCard.heading==='Not approved'&&rejectedCard.copy.includes('Message the team in this chat')&&!rejectedCard.copy.includes('provider review says'),`Rejected verification shows concise, stage-specific copy while collapsing the provider details: ${JSON.stringify(rejectedCard)}`);
    assert(!rejectedCard.detailsOpen&&rejectedCard.fullCopyPreserved&&rejectedCard.replyText==='Reply in this chat'&&rejectedCard.height>=43.99,`Rejected verification preserves full detail on demand and a touch-sized reply action: ${JSON.stringify(rejectedCard)}`);
    assert(rejectedCard.documentWidth<=390&&rejectedCard.cardTop>=rejectedCard.scrollTop&&rejectedCard.cardBottom<=rejectedCard.scrollBottom,`Rejected verification card remains within the mobile conversation viewport: ${JSON.stringify(rejectedCard)}`);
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
    console.log("PASS renter chat viewport audit: 320x640, 320x667, 390x844, 430x932, 768x900, 1280x900 plus iPhone Safari instructions; keyboard/touch actions, alert prompt, real listing photos, cancellation and extension flows, safe errors, rejected verification and closed verification window; synthetic data only.");
  } finally {
    if(client){client.close();try{await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`)}catch{}}
    if(chrome&&chrome.exitCode===null){const done=new Promise(resolve=>chrome.once("exit",resolve));chrome.kill();await done;}
    server.close(); await wait(80); await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
