const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const postcss = require("postcss");
const { CHAT_ATTACHMENT_ACCEPT, CHAT_ATTACHMENT_HELP } = require("../shared/chatAttachmentPolicy.ts");

const root = path.resolve(__dirname, "..");
const connectSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", connectSource.slice(0, connectSource.indexOf("const { ConvexHttpClient }")) + "\nreturn connect;")(require);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
const waitForBrowserState = async (read, ready, description, timeoutMs = 5000) => {
  const deadline = Date.now() + timeoutMs;
  let lastState;
  while (Date.now() < deadline) {
    lastState = await read();
    if (ready(lastState)) return lastState;
    await wait(25);
  }
  assert.fail(`Timed out waiting for ${description}; last state: ${JSON.stringify(lastState)}`);
};
const accountPageSource = fs.readFileSync(path.join(root, "src/app/account/page.tsx"), "utf8");
const renterChatSource = fs.readFileSync(path.join(root, "src/components/RenterChat.tsx"), "utf8");
const checkoutPageSource = fs.readFileSync(path.join(root, "src/app/checkout/page.tsx"), "utf8");
const cartPageSource = fs.readFileSync(path.join(root, "src/app/cart/page.tsx"), "utf8");
assert.match(accountPageSource, /function RentalHistoryContent[\s\S]*?usePaginatedQuery\(api\.accounts\.myBookingsPage/,"Rental history is read inside the rental panels");
assert.doesNotMatch(accountPageSource.slice(0,accountPageSource.indexOf("function RentalHistoryContent")), /usePaginatedQuery\(api\.accounts\.myBookingsPage/,"The independent messages tab never starts the rental history query");
assert.match(accountPageSource, /api\.rentalChat\.unreadTotals,\s*account\.token\s*\?\s*\{ token: account\.token \}\s*:\s*"skip"/, "The account sidebar badge remains current on the messages tab");
assert.doesNotMatch(accountPageSource, /<RenterChat bookings=/, "The renter chat does not receive the unrelated booking-history result");
assert.doesNotMatch(renterChatSource, /bookings\??:/, "The renter chat has no unused booking-history dependency");
assert.match(checkoutPageSource, /<Row label=\{currentQuote\.reductionLabel \?\? "Rental discount"\}/, "Checkout displays the authoritative selected benefit label returned with its quote");
assert.match(cartPageSource, /label=\{quote\.reductionLabel \?\? "Rental discount"\}/, "The cart summary displays the same authoritative selected benefit label");
const rentalConversationSource = fs.readFileSync(path.join(root, "src/components/rentals/RentalConversation.tsx"), "utf8");
assert.match(rentalConversationSource, /Turn on chat alerts to get replies here\. Installing the app is optional\./, "Android and other browsers are not told installation is required for push");
assert.match(rentalConversationSource, /appleDevice \? installed \? "ios_installed" : "ios" : "browser"/, "An iPhone already opened from its Home Screen uses the installed notification flow");
assert.doesNotMatch(rentalConversationSource, /Android: Chrome ⋮ → Install app/, "The invitation does not misstate Android push requirements");


const cameraListingPhoto = "/fixtures/listing-photos/sony-fx3-16-35mm-kit.jpg";
const fx6ListingPhoto = "/fixtures/listing-photos/sony-fx6-alternative.jpg";
const syntheticAvatarSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><defs><linearGradient id="bg" x2="0" y2="1"><stop stop-color="#42616a"/><stop offset="1" stop-color="#263c42"/></linearGradient></defs><rect width="80" height="80" fill="url(#bg)"/><path d="M10 80c3-18 14-27 30-27s27 9 30 27" fill="#b77c5d"/><path d="M25 35c0-16 7-24 16-24s16 8 16 24v9c-3 10-9 16-16 16s-13-6-16-16z" fill="#d9ad8c"/><path d="M24 32c0-17 7-25 18-25 12 0 18 9 16 27l-4-7c-6 1-13-1-21-6-1 7-4 11-9 14z" fill="#292627"/><path d="M32 39h2m12 0h2" stroke="#483731" stroke-width="2" stroke-linecap="round"/><path d="M35 47c3 2 7 2 10 0" fill="none" stroke="#9b5f50" stroke-width="1.5" stroke-linecap="round"/></svg>');
const lensListingPhoto = "/fixtures/listing-photos/sony-24-70mm-lens.jpg";
const accounts = [
  { id: "account-jordan", email: "jordan@example.invalid", name: "Jordan Blake", tier: "pro", override: "automatic", encoreOverride: "3", accessRevision: 7, encoreLevel: 3, earnedEncoreLevel: 3, blocked: false, blockedReason: "", hasSubscription: true, subscriptionTier: "pro", verified: true, verifiedUntil: Date.UTC(2030, 1, 1), avatarUrl: "/synthetic-avatar.svg", visualTier: "subscriber" },
  { id: "account-riley", email: "riley@example.invalid", name: "Riley Chen", tier: "standard", override: "automatic", encoreOverride: "automatic", encoreLevel: 2, earnedEncoreLevel: 2, blocked: true, blockedAt: Date.UTC(2029, 0, 1), restrictionClass: "identity_safety_blacklist", blockedReason: "Prior identity-safety concern", hasSubscription: false, subscriptionTier: null, verified: false, avatarUrl: null, visualTier: "encore2" },
  { id: "account-casey", email: "casey@example.invalid", name: "Casey Morgan", tier: "standard", override: "automatic", encoreOverride: "automatic", encoreLevel: 1, earnedEncoreLevel: 1, blocked: false, blockedReason: "", hasSubscription: false, subscriptionTier: null, verified: true, verifiedUntil: Date.UTC(2030, 1, 1), avatarUrl: null, visualTier: "encore1" },
  { id: "account-taylor", email: "taylor@example.invalid", name: "Taylor Reed", tier: "standard", override: "automatic", encoreOverride: "automatic", encoreLevel: null, earnedEncoreLevel: null, blocked: false, blockedReason: "", hasSubscription: false, subscriptionTier: null, verified: false, avatarUrl: null, visualTier: "guest" },
  { id: "account-alex", email: "alex@example.invalid", name: "Alex Park", tier: "standard", override: "automatic", encoreOverride: "automatic", encoreLevel: 0, earnedEncoreLevel: 0, blocked: false, blockedReason: "", hasSubscription: false, subscriptionTier: null, verified: true, verifiedUntil: Date.UTC(2030, 1, 1), avatarUrl: null, visualTier: "guest" },
];
if (process.env.DBC_OWNER_INITIAL_MESSAGE_FIT_ONLY === "1") accounts[0].name = "Alexandra Montgomery-Wellington Smith";
const rentals = [
  { id: "booking-camera", status: "confirmed", total: 180, title: "Sony FX3 with 16–35mm GM Lens", start: Date.UTC(2030, 0, 2), end: Date.UTC(2030, 0, 4), imageSources: [cameraListingPhoto], quantity: 3, phone: "+44 7700 900123", address: "1 Synthetic Street, London, SW1A 1AA", items: [{title:"Sony FX3 with 16–35mm GM Lens",qty:1,heroImage:cameraListingPhoto,imageSources:[]},{title:"Sony 24–70mm GM + variable ND",qty:2,imageSources:[lensListingPhoto]}] },
  { id: "booking-lens", status: "returned", total: 80, title: "Sony 24–70mm GM + variable ND", start: Date.UTC(2029, 11, 20), end: Date.UTC(2029, 11, 22), imageSources: [lensListingPhoto], quantity: 1, items: [{title:"Sony 24–70mm GM + variable ND",qty:1,heroImage:lensListingPhoto,imageSources:[lensListingPhoto]}] },
  { id: "booking-review", status: "pending_verification", idVerifyStatus: "manual_review", verificationProvider: "didit", total: 45, title: "Verification case", start: Date.UTC(2030, 0, 5), end: Date.UTC(2030, 0, 6), imageSources: [cameraListingPhoto], quantity: 1 },
  { id: "booking-legacy", status: "confirmed", total: 90, title: "Sony 24–70mm GM + variable ND", start: Date.UTC(2029, 10, 2), end: Date.UTC(2029, 10, 4), imageSources: [lensListingPhoto], quantity: 1 },
];
const conversations = [
  { id: "thread-support", bookingId: null, lastMessage: "Can you help with my next shoot?", updatedAt: Date.UTC(2029, 11, 28), unread: 2 },
  { id: "thread-camera", bookingId: "booking-camera", lastMessage: "I need to extend by one day.", updatedAt: Date.UTC(2029, 11, 27), unread: 1 },
  { id: "thread-lens", bookingId: "booking-lens", lastMessage: "Thanks, everything arrived safely.", updatedAt: Date.UTC(2029, 11, 22), unread: 0 },
  { id: "thread-review", bookingId: "booking-review", lastMessage: "Please check my verification.", updatedAt: Date.UTC(2029, 11, 29), unread: 0 },
];

function detail(accountId) {
  const account = accounts.find(row => row.id === accountId) ?? accounts[0];
  return {
    id: account.id, name: account.name, phone: "+44 7700 900123", address: null, createdAt: Date.UTC(2029, 1, 1),
    hasBillingCustomer: account.id === "account-jordan",
    membershipStatus: account.hasSubscription ? "active" : null, membershipActive: account.hasSubscription,
    paidThrough: account.hasSubscription ? Date.UTC(2030, 1, 1) : null, cancelAtPeriodEnd: false,
    verificationExpiresAt: account.verified ? Date.UTC(2030, 1, 1) : null,
    credit: 12, refundCredit: 5, rentals: account.id === accounts[0].id ? rentals : [], rentalsMore: false,
    conversations: account.id === accounts[0].id ? conversations : [], notes: [],
  };
}

const source = `
import React from 'react';
import { OwnerNotificationBell } from './src/components/admin/OwnerNotificationBell';
import {createRoot} from 'react-dom/client';
import {AccountAdmin} from './src/components/admin/AccountAdmin';
import {AccountDocuments as RealDocuments} from './src/components/admin/AccountDocuments';
import {AccountCreditPanel as RealCreditPanel} from './src/components/admin/AccountCreditPanel';
import {ManagementShell} from './src/components/management/ManagementShell';
import {RentalInbox} from './src/components/admin/RentalInbox';
import {RentalWorkspace} from './src/components/admin/RentalWorkspace';
import {RentalOrderTools} from './src/components/admin/RentalOrderTools';
import {RentalConversation} from './src/components/rentals/RentalConversation';
import {AccountProvider} from './src/components/account/AccountProvider';
import {CartProvider} from './src/components/cart/CartProvider';
import rentalConversationStyles from './src/components/rentals/RentalConversation.module.css';
import {RenterChat} from './src/components/RenterChat';
import {RenterRentalTools} from './src/components/rentals/RenterRentalTools';
import {accountControls} from './src/components/admin/accountControlSearch';
window.__adminControlCatalogue=accountControls.map(({id,label,section,view,selector,profileSelector,rental})=>({id,label,section,view,selector,profileSelector,rental}));
window.__mutationCalls=[]; window.__queryCalls=[]; window.__lastDirectoryArgs=null; window.__lastSearchArgs=null; window.addEventListener('dbc:request-renter-notification-status',()=>window.dispatchEvent(new CustomEvent('dbc:renter-notification-status',{detail:{accountId:'fixture-renter-account',status:location.search.includes('notifications-active=1')?'active':location.search.includes('notifications-unavailable=1')?'unavailable':'inactive'}})));
window.__archives=location.search.includes('retention-review=1')||location.search.includes('retention-link=1')?[{_id:'archive-fixture',bookingId:'booking-fixture',status:'complete',source:'didit',retention:location.search.includes('retention-link=1')?{viewable:false,needsReview:true,expiresAt:null,activeRentals:0,openCases:0,status:'unknown-closure',reviewWindowEligible:false,reviewReason:'A linked rental record is missing'}:{viewable:true,needsReview:true,expiresAt:Date.now()+90*86400000,activeRentals:0,openCases:0,status:'unknown-closure',reviewWindowEligible:true,reviewStartedAt:Date.now(),reviewDetails:{kind:'case-chronology',bookingId:'linked-booking-fixture',caseId:'case-fixture',openedAt:1700000000000,closedAt:null}},retentionReview:location.search.includes('retention-link=1')?{state:'needs_link',generation:7,missingBookingId:'bookings-missing',linkedRentals:1,casesScanned:0}:undefined,documents:[{id:'document-fixture',kind:'id_front',contentType:'image/jpeg',size:2048,savedAt:Date.now(),available:false}],copiesReady:false,readProofExpiresAt:null}]:[{_id:'archive-fixture',bookingId:'booking-fixture',status:'complete',source:'didit',retentionHoldReason:'Open insurance claim',retentionHoldRevision:7,retention:{viewable:true,expiresAt:Date.now()+30*86400000,activeRentals:0,openCases:0,status:'expires',permanent:false},documents:[],copiesReady:false,readProofExpiresAt:null}];
if(location.search.includes('retention-closures=1'))window.__archives=[{_id:'archive-fixture',bookingId:'booking-fixture',status:'complete',source:'didit',retention:{viewable:true,needsReview:true,expiresAt:null,activeRentals:0,openCases:0,status:'unknown-closure',missingRentalClosure:true,invalidCaseClosure:true,reviewDetails:{kind:'case-chronology',bookingId:'booking-match',caseId:'case-fixture',openedAt:1700000000000,closedAt:null}},retentionReview:{state:'complete',generation:7,linkedRentals:1,casesScanned:1},documents:[],copiesReady:false,readProofExpiresAt:null}];
const renter = location.search.includes('renter=');
window.__renderItemCreditTools=()=>{const host=document.getElementById('root');const slot=document.createElement('div');slot.id='item-credit-tools-fixture';host.replaceChildren(slot);createRoot(slot).render(<AccountProvider><CartProvider><RentalOrderTools token="synthetic-admin" bookingId="booking-legacy"/></CartProvider></AccountProvider>);};
window.__renderHandoverWorkspace=()=>{
  const host=document.createElement('div');
  host.id='handover-workspace-root';
  host.style.cssText='position:fixed;inset:0;z-index:10000;overflow:auto;background:#111';
  document.body.appendChild(host);
  createRoot(host).render(<AccountProvider><CartProvider><RentalWorkspace token="synthetic-admin" bookingId="booking-camera" onClose={()=>{}} onChat={()=>{}}/></CartProvider></AccountProvider>);
};
window.__renderLinkedDocumentsWorkspace=()=>{
  const host=document.createElement('div');host.id='linked-documents-workspace';
  host.style.cssText='position:fixed;inset:0;z-index:10000;overflow:auto;background:#111';document.body.appendChild(host);
  createRoot(host).render(<AccountProvider><CartProvider><RentalWorkspace token="synthetic-admin" bookingId="booking-camera" onClose={()=>{}} onChat={()=>{}} onOpenAccountDocuments={target=>window.__linkedDocumentsTarget=target}/></CartProvider></AccountProvider>);
};
window.__renderOperatorInbox=(emailFocus=false)=>{
  const host=document.createElement('div');
  host.id='operator-root';
  host.style.cssText='position:fixed;inset:0;z-index:10000;overflow:auto;background:#111';
  document.body.appendChild(host);
  const operatorRoot=createRoot(host);
  const render=revision=>{
    const inbox=<RentalInbox
      token="synthetic-admin" focusBookingId={emailFocus?null:"booking-camera"}
      focusEmail={emailFocus?window.__inboxEmailFocusAddress??'linked@example.invalid':null} focusEmailBookingId={window.__inboxEmailFocusBookingId} focusEmailRevision={revision}
      focusRevision={1} onOpenAccountControl={target=>window.__accountControlTarget=target}
    />;
    operatorRoot.render(<AccountProvider><CartProvider>
      {window.__inboxFitFixture ? <ManagementShell role="admin" title="Messages" name="DB Cinema team" active="inbox" nav={[{key:"accounts",label:"Customers",icon:"people"},{key:"inbox",label:"Messages",icon:"chat"}]} onNavigate={()=>{}} actions={<><OwnerNotificationBell token="synthetic-admin"/><a href="/admin/reviews" className="rounded-lg border border-white/15 px-3 py-2 text-[10px] text-white/65">Renter reviews</a><button type="button" className="rounded-lg border border-white/15 px-3 py-2 text-[10px] text-white/65">Lock</button></>}>{inbox}</ManagementShell> : inbox}
    </CartProvider></AccountProvider>);
  };
  let revision=emailFocus?1:0;
  render(revision);
  window.__refreshEmailFixture=()=>render(revision);
  if(emailFocus)window.__openFocusedInboxEmailAgain=()=>render(++revision);
};
window.__renderEmailGuard=()=>{const host=document.createElement('div');host.id='email-guard-root';host.style.cssText='position:fixed;inset:0;z-index:10000;overflow:auto;background:#111';document.body.appendChild(host);const root=createRoot(host);window.__refreshEmailGuard=()=>root.render(<AccountProvider><CartProvider><RentalConversation token="synthetic-admin" accountId="account-jordan" bookingId={location.search.includes('owner-card-read=')?'booking-camera':undefined} admin title="Email conversation" stage="Support"/></CartProvider></AccountProvider>);window.__refreshEmailGuard();};
window.__renderFocusedAccount=target=>{const host=document.createElement('div');host.id='focused-account-root';host.style.cssText='position:fixed;inset:0;z-index:10001;overflow:auto;background:#111';document.body.appendChild(host);createRoot(host).render(<AccountProvider><CartProvider><AccountAdmin token="synthetic-admin" initialControlFocus={target}/></CartProvider></AccountProvider>);};
    createRoot(document.getElementById('root')).render(<AccountProvider><CartProvider>{location.search.includes('credit=1') ? <RealCreditPanel token="synthetic-admin" accountId="account-jordan"/> : location.search.includes('documents=1') ? <RealDocuments token="synthetic-admin" accountId="account-jordan" onRental={id=>window.__investigateRental=id}/> : renter ? <ManagementShell role="renter" title="Messages" name="Jordan Blake" active="chat" nav={[{key:'rentals',label:'My rentals'},{key:'chat',label:'Messages'}]} onNavigate={key=>window.__navigation=key}>{location.search.includes('extension=1') ? <div className={rentalConversationStyles.renterInbox}><RentalConversation token="synthetic-renter" bookingId="booking-camera" title="Sony FX3 with 16–35mm GM Lens" stage="confirmed" renterWorkspace bookingSummary={{dates:'2 Jan 2030 – 4 Jan 2030',count:2,items:[{title:'Sony FX3 with 16–35mm GM Lens',qty:1,imageSources:[${JSON.stringify(cameraListingPhoto)}]},{title:'Sony 24–70mm GM + variable ND',qty:2,imageSources:[${JSON.stringify(lensListingPhoto)}]}]}} tools={<RenterRentalTools token="synthetic-renter" bookingId="booking-camera" embeddedInDialog />} /></div> : location.search.includes('renter=2') ? <RentalConversation token="synthetic-renter" title="Account support" stage="Support" renterWorkspace workspaceIdentity={{name:'Private customer',privatePortrait:<span data-private-portrait/>}} onStar={()=>{}} /> : <div id="renter-chat" className="tab-in mt-6"><RenterChat focusBookingId="general"/></div>}</ManagementShell> : <ManagementShell role="admin" title="Customers & members" name="DB Cinema team" active="accounts" nav={[{key:'overview',label:'Dashboard',icon:'dashboard'},{key:'bookings',label:'Rentals',icon:'rentals'},{key:'accounts',label:'Customers & members',icon:'people'},{key:'inbox',label:'Messages',icon:'messages'}]} onNavigate={key=>window.__navigation=key} actions={<><button aria-label="Notifications">◌</button><button>Lock</button></>}><AccountAdmin token="synthetic-admin" onRental={id=>window.__investigateRental=id} onEmail={(email,bookingId)=>window.__openedRentalEmail={email,bookingId}} onConversation={(accountId,bookingId)=>window.__openedFullInbox={accountId,bookingId}}/></ManagementShell>}</CartProvider></AccountProvider>);
`;
const mocks = {
  name: "customer-workspace-synthetic-data",
  setup(build) {
    build.onResolve({ filter: /^(next\/(link|image|navigation)|convex\/react|@cvx\/_generated\/api|\.\/account\/AccountProvider|@\/components\/admin\/AccountCreditPanel|@\/components\/admin\/CustomerInvite|@\/components\/account\/BookingReview|\.\/(RentalAdditionApproval|SavedCardCharges|RentalVerificationSummary|RentalDeliveryQuoteApproval))$/ }, args =>
      args.path === "./RentalDeliveryQuoteApproval" && process.env.DBC_DELIVERY_SETTLED_HANDOVER_ONLY === "1" ? undefined : { path: args.path, namespace: "customer-fixture" });
    build.onLoad({ filter: /.*/, namespace: "customer-fixture" }, args => {
      if (args.path === "next/link") return { loader: "jsx", resolveDir: root, contents: `import React from 'react'; export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}` };
      if (args.path === "next/navigation") return { loader: "js", contents: `export const usePathname=()=>location.pathname;export const useRouter=()=>({push:url=>location.assign(url),replace:url=>location.replace(url),refresh:()=>{}});export const useSearchParams=()=>new URLSearchParams(location.search);` };
      if (args.path === "next/image") return { loader: "jsx", resolveDir: root, contents: `import React from 'react';export default function Image(props){return <img {...props}/>} ` };
      if (args.path === "./account/AccountProvider") return { loader: "js", contents: `export const useAccount=()=>({token:'synthetic-renter',me:{_id:'fixture-renter-account'}});` };
      if (args.path === "convex/react") return { loader: "jsx", resolveDir: root, contents: `
        const subscribeRentalContext=notify=>{
          window.addEventListener('fixture:resolve-rental-context',notify);
          return ()=>window.removeEventListener('fixture:resolve-rental-context',notify);
        };
        const rentalContextResolved=()=>!location.search.includes('delayed-rental-context=1')||window.__rentalContextResolved===true;
        const emailThreadResponse=args=>{
          const all=window.__inboxEmailMessages??[];
          if(args.historyCursor!==undefined) {
            if(window.__failOlderEmail)throw Error('Synthetic older email lookup outage');
            return {authorized:true,thread:window.__inboxEmailThread,messages:all.slice(0,all.length-40),historyCursor:null};
          }
          return {authorized:true,thread:window.__inboxEmailThread,rentalConversation:window.__inboxEmailThread.rentalConversation,rentalNavigation:window.__inboxEmailThread.rentalNavigation??window.__inboxEmailThread.rentalConversation,messages:all.slice(-40),historyCursor:all.length>40?'history-fixture':null,replyConfigured:true,outboundSenderAddress:'info@dbcinemarentals.com'};
        };
        export const useQueries=requests=>Object.fromEntries(Object.entries(requests).map(([key,{query,args}])=>{try{return [key,useQuery(query,args)]}catch(error){return [key,error]}}));
        export const useQuery=(ref,args)=>{
          if(args==='skip')return undefined;
          if(ref==='returnInspections.schedule'&&location.search.includes('control-catalogue='))return {items:[{key:'fixture-line',title:'Sony FX3'}],inspection:[{key:'fixture-line',title:'Sony FX3',condition:'good'}],cases:[]};
          if(ref==='rentalChat.ownerRenterActions'&&location.search.includes('owner-card-read=')){
            if(location.search.includes('owner-card-read=empty'))return [];
            if(location.search.includes('owner-card-read=conflict')||location.search.includes('owner-card-read=reconcile')||location.search.includes('owner-card-read=unconfirmed'))return [{kind:'extension'}];
            if(location.search.includes('owner-card-read=stale'))return args.refreshKey?[{kind:'dates'}]:[{kind:'extension'}];
            if(!args.refreshKey)throw Error('Temporary request-card status outage');
            return [{kind:'extension'}];
          }
          if(ref==='emailInbox.rentalOwnerEmailTarget'&&location.search.includes('owner-send-email=1')){
            window.__queryCalls.push({ref,args});
            if(window.__rentalEmailTargetReadFailed)throw Error('Temporary verified address lookup outage');
            return args.accountId==='account-jordan'&&args.bookingId==='booking-camera'?{email:window.__verifiedRentalAddress??'jordan@example.invalid'}:null;
          }
          if(ref==='rentalOperations.refundAttemptStatus'&&location.search.includes('refund-status-read=')){
            window.__queryCalls.push({ref,args});
            if(!args.readAttempt&&location.search.includes('refund-status-read=error'))throw Error('Private refund status failure');
            if(!args.readAttempt)return undefined;
            return {state:'found',status:location.search.includes('refund-status-read=conflict')?'review':'succeeded',amountPence:1500};
          }
          if(ref==='cancellationRecovery.ownerStatus'&&location.search.includes('admin-cancellation-start-stall=1')){
            window.__queryCalls.push({ref,args});
            return null;
          }
          if(ref==='cancellationRecovery.ownerStatus'&&location.search.includes('admin-cancellation-stall=1')){
            window.__queryCalls.push({ref,args});
            if(args.readAttempt&&!window.__cancellationReadRecovered)return undefined;
            return {status:'attention',refunds:[],adminSettlement:{id:'fixture-cancellation-settlement',state:'review',rentalRefundPence:1500,securityRefundPence:0,creditPence:0}};
          }
          if(ref==='rentalPriceState.preview')window.__queryCalls.push({ref,args});
          if(ref==='rentalChat.getSendAttempt'){
            if(location.search.includes('owner-card-read=reconcile'))return {state:window.__recoveredCard?'sent':'pending',requestId:'card-attempt-fixture',textDigest:'synthetic-digest',renterAction:{kind:'extension'}};
            if(window.__inboxFitFixture)window.__queryCalls.push({ref,args});
            return null;
          }
          if(ref==='adminNotifications.device'&&window.__inboxFitFixture)return {enabled:true,configured:false};
          if(ref==='adminNotifications.priorityUnread'&&window.__stallReviewPriority&&!args?.readAttempt)return undefined;
          if(ref==='restrictedIdentityAlerts.attention'&&window.__inboxFitFixture&&!window.__alertPaginationFixture)return Array.from({length:5},(_,i)=>({id:'job-'+i,bookingId:'booking-camera',attempts:i+1}));
          if(ref==='rentalChat.unreadBreakdown'&&window.__inboxChannelsFixture){window.__queryCalls.push({ref,args});return {rentals:2,general:1};}
          if(ref==='rentalChat.unreadTotals'&&window.__inboxChannelsFixture){window.__queryCalls.push({ref,args});return 3;}
          if((location.search.includes('inbox-aux-failure=1')||window.__inboxAuxFailure)&&!window.__auxiliaryRecovered&&[
            'emailInbox.adminInboxStatus','gmailConnection.status','rentalChat.unreadBreakdown',
            'adminNotifications.priorityUnread','restrictedIdentityAlerts.attention','restrictedIdentityAlerts.recheckAttention',
          ].includes(ref))throw new Error('Synthetic optional inbox query failed');
          if(window.__inboxAuxFailure && ['adminNotifications.priorityUnread','restrictedIdentityAlerts.attention','restrictedIdentityAlerts.recheckAttention'].includes(ref))return [];
          if(ref==='emailInbox.adminInboxStatus'&&window.__failInboxEmailStatus)throw Error('Synthetic email status service outage');
          if(ref==='emailInbox.adminInboxStatus'){
            const threads=[window.__inboxEmailThread,window.__secondInboxEmailThread].filter(Boolean);
            const unread=threads.reduce((sum,thread)=>sum+(thread.rentalConversation?0:(thread.unreadOwner||0)),0);
            return {authorized:true,unread,replyConfigured:true,replySetupStatus:"ready",outboundSenderAddress:"info@dbcinemarentals.com",outboundTransport:"resend",replyToAddress:"info@dbcinemarentals.com",inboundForwardingAddress:null};
          }
          if(ref==='emailInbox.adminThread'&&window.__inboxEmailThread)return emailThreadResponse(args);
          if(ref==='emailInbox.adminRentalEmailThread'){
            window.__queryCalls.push({ref,args});
            if(window.__stallRentalEmailLookup&&(window.__stallRentalEmailLookup==='all'||!args.readAttempt))return undefined;
            return window.__inboxEmailThread?.bookingId===args.bookingId&&window.__inboxEmailThread?.email===args.email?window.__inboxEmailThread:null;
          }
          if(ref==='rentalChat.getConversation'&&args.admin&&args.bookingId==='booking-unlinked')return {_id:'booking-unlinked',accountId:null,name:'Unlinked rental fixture',status:'confirmed',items:[],start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4)};
          if(ref==='rentalChat.getConversation'&&args.admin&&args.bookingId==='booking-camera')return {_id:'booking-camera',accountId:'account-jordan',name:'Jordan Blake',verifiedRenterEmail:'jordan@example.invalid',status:window.__activeCameraReturn?'active':'confirmed',total:180,items:[{title:'Sony FX3 with 16–35mm GM Lens',qty:1,imageSources:[${JSON.stringify(cameraListingPhoto)}]}],start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4)};
          if(ref==='rentalChat.getConversation'&&!args.admin)return window.__renterConversations?.find(booking=>booking._id===args.bookingId)??null;
          if(ref==='rentalChat.messages'&&location.search.includes('active-replacement=1')&&args.bookingId==='booking-camera'){
            const detail='The display will not turn on. Do you have a spare FX3?';
            const cards=[{_id:'gaffer-replacement-fixture',sender:'bot',text:'Choose the equipment you need replaced.',meta:{renterAction:{kind:'replacement'}},at:Date.UTC(2029,11,28)}];
            if(args.admin)cards.push({_id:'replacement-enquiry-fixture',sender:'renter',text:detail,meta:{kind:'active_replacement_enquiry',detail,gear:[{title:'Sony FX3 with 16–35mm GM Lens',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),imageSources:[${JSON.stringify(cameraListingPhoto)}]}],gearCount:1},at:Date.UTC(2029,11,28)+1000});
            return {notificationScope:null,page:cards,isDone:true,continueCursor:'',quickReplies:[]};
          }
          if(ref==='rentalRequests.activeReplacementReview'&&location.search.includes('active-replacement=1')){
            window.__queryCalls.push({ref,args});
            return args.bookingId==='booking-camera'&&args.messageId==='replacement-enquiry-fixture'&&!location.search.includes('stale-replacement=1')
              ? {state:'open',lineIndex:0,detail:'The display will not turn on. Do you have a spare FX3?'} : null;
          }
          if(ref==='rentalChat.messages'&&location.search.includes('equipment-enquiry=1')&&args.bookingId==='booking-camera'){
            return {notificationScope:null,page:[{_id:'equipment-enquiry-fixture',sender:'renter',text:'Can I add two Sony 24–70mm GM + variable ND listings to my rental?',meta:{kind:'equipment_addition_enquiry',items:[['listing-lens',Date.UTC(2030,0,3),Date.UTC(2030,0,4)],['listing-lens',Date.UTC(2030,0,3),Date.UTC(2030,0,4)]],...(location.search.includes('legacy-enquiry')?{}:{gear:[{title:'Sony 24–70mm GM + variable ND',qty:2,start:Date.UTC(2030,0,3),end:Date.UTC(2030,0,4),imageSources:[${JSON.stringify(lensListingPhoto)}]}],gearCount:1})},at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',quickReplies:[]};
          }
          if(ref==='rentalChat.messages'&&location.search.includes('owner-send-email=1')&&args.bookingId==='booking-camera'){
            return {page:[{_id:'mirrored-email-line',sender:'owner',text:'Previously sent rental email.',at:Date.UTC(2030,0,1),meta:{channel:'email',emailThreadId:'email-previously-sent',emailMessageId:'message-previously-sent'}},{_id:'renter-chat-line',sender:'renter',text:'Could you check my booking?',at:Date.UTC(2029,11,31)}],isDone:true,continueCursor:null,quickReplies:[],renter:{name:'Jordan Blake'}};
          }
          if(ref==='rentalChat.messages'&&location.search.includes('chat-message-error=1')&&!args.historyReadAttempt){window.__chatMessageErrorAttempts=(window.__chatMessageErrorAttempts??0)+1;throw Error('Synthetic chat query outage');}
          if(ref==='chatAttachments.availability')return true;
          if(ref==='catalog.adminListListings'&&location.search.includes('kit-modal=1'))return {page:[{_id:'listing-camera',title:'Sony FX3 with 16–35mm GM Lens',slug:'sony-fx3-camera',heroImage:${JSON.stringify(cameraListingPhoto)},bookable:true,displayOnly:false}],isDone:true,continueCursor:''};
          if(ref==='emailInbox.adminThread'&&location.search.includes('email-guard=')){const status=new URLSearchParams(location.search).get('email-guard');return status==='loading'?undefined:{authorized:true,thread:{_id:args.threadId},replyConfigured:true,replyDeliveryStatus:status==='ready'?null:status,messages:window.__emailGuardReceipts??[]};}
          if(ref==='rentalChat.messages'&&location.search.includes('handoff-loading=1')&&!args.readAttempt)return undefined;
          if(ref==='rentalChat.messages'&&location.search.includes('email-guard='))return {page:[{_id:'email-chat-fixture',sender:'renter',text:'Please help.',at:Date.now(),...(location.search.includes('cross-direct=1')?{}:{meta:{channel:'email',emailThreadId:'email-thread-fixture',emailMessageId:'email-message-fixture'}})}],isDone:true,continueCursor:'',escalated:!!window.__handoffTeamHandling,replyState:{awaitingTeam:true,awaitingReply:false},quickReplies:location.search.includes('draft-suggestion=1')?[{label:'Confirm details',text:'I will check your rental details.'}]:[],renter:{name:'Jordan'}};
          if(ref==='privateVerificationPortrait.availability')return true;
          if(ref==='verificationArchive.accountDocuments')return location.search.includes('documents-focus=1')?(window.__documentArchives?.[args.accountId]??[]):window.__archives;
          if(ref==='verificationRetentionReview.candidates')return {candidates:[{bookingId:'booking-match',status:'returned',title:'Sony FX3 with 16–35mm GM Lens'}],more:false,cursor:null};
          if(ref==='verificationRetentionReview.missingClosures')return {rentals:[{bookingId:'booking-match',status:'returned',title:'Sony FX3 with 16–35mm GM Lens'}],more:false,cursor:null};
          if(ref==='accountAdmin.directoryAccess')return true;
          if(ref==='caseIdentity.matchingCases'){window.__queryCalls.push({ref,args});return location.search.includes('case-match=1')?{page:[{caseId:'case-example',bookingId:'booking-legacy',title:'Sony lens',status:'closed',details:'Synthetic prior case details',resolution:'Reviewed and resolved',openedAt:Date.UTC(2029,0,1)}],isDone:true,continueCursor:''}:{page:[],isDone:true,continueCursor:''};}
          if(ref==='caseIdentity.backfillStatus'){window.__queryCalls.push({ref,args});return {needsAttention:location.search.includes('case-match=1')};}
          if(ref==='rentalRequests.blockingActions'){
            if(location.search.includes('approved-requests=1')&&args.bookingId==='booking-camera')return {ready:true,any:true,dates:true,cancel:false,handover:false,other:false};
            if(location.search.includes('approved-requests=1')&&args.bookingId==='booking-legacy')return {ready:true,any:true,dates:false,cancel:true,handover:false,other:false};
            return {ready:true,any:false,dates:false,cancel:false,handover:false,other:false};
          }
          if(ref==='bookings.invoiceData'){
            window.__queryCalls.push({ref,args});
            return {_id:args.bookingId,number:'DBC-CAMERA',customerName:'Jordan Blake',email:'jordan@example.invalid',issuedAt:Date.UTC(2030,0,1),status:'confirmed',lineItems:[{title:'Sony FX3 with 16–35mm GM Lens',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),lineTotal:180}],subtotal:180,discount:0,creditApplied:0,membershipCreditApplied:0,deliveryFee:0,total:180,rentalRefunded:0,accountCreditIssued:0,depositAmount:0,depositRefundAmount:0,depositHoldAmount:0,depositHoldStatus:null};
          }
          if(ref==='securityChargeState.list'){
            window.__queryCalls.push({ref,args});
            const created=window.__chargeCreated?.bookingId===args.bookingId?[window.__chargeCreated]:[];
            return location.search.includes('billing-children=1')&&args.admin?{depositPaid:0,depositRetained:0,depositRefunded:0,remaining:100,limit:100,used:0,paid:0,reserved:0,cardStatus:'saved',damageAssessed:0,lateAssessed:0,returnedAt:Date.UTC(2030,0,4),securityPolicyVersion:'2026-11-immediate-claim-v2',rows:created}:null;
          }
          if(ref==='rentalExtensions.state'){
            window.__queryCalls.push({ref,args});
            const paidExtension=location.search.includes('paid-extension=1')&&!args.admin;
            const request=args.admin&&['booking-camera','booking-legacy'].includes(args.bookingId)?[{id:args.bookingId==='booking-legacy'?'extension-legacy':'extension-camera',decisionSnapshot:'fixture-extension-decision-snapshot',reviewTarget:window.__liveExtensionReviewTarget??'e'.repeat(64),status:'pending',amount:24.68,cardDuePence:2468,creditAppliedPence:0,requestedReturnTime:'17:00',reason:'',items:[{lineIndex:0,title:args.bookingId==='booking-legacy'?'Legacy camera':'Sony FX3 with 16–35mm GM Lens',qty:1,end:Date.UTC(2030,0,5)}]}]:paidExtension?[{id:'extension-paid-fixture',status:'awaiting_payment',amount:24.68,cardDuePence:2468,creditAppliedPence:0,requestedReturnTime:'17:00',approvedReturnTime:'17:00',extraDays:1,url:'https://checkout.stripe.com/c/pay/cs_test_synthetic',expiresAt:Date.UTC(2030,0,2)+(location.search.includes('expiry-boundary=1')?999:0),items:[{lineIndex:0,title:'Sony FX3 with 16–35mm GM Lens',qty:1,end:Date.UTC(2030,0,5)}]}]:[];
            return {serverNow:(window.__extensionServerNow??=Date.now()),status:'confirmed',actionReady:!location.search.includes('gated=1'),locked:false,pickupTime:'09:00',returnTime:'17:00',items:[{index:0,listingId:'listing-camera',slug:'sony-fx3',title:'Sony FX3 with 16–35mm GM Lens',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),returnTime:'17:00',imageSources:[${JSON.stringify(cameraListingPhoto)}]},{index:1,listingId:'listing-lens',slug:'sony-24-70',title:'Sony 24–70mm GM + variable ND',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),returnTime:'17:00',imageSources:[${JSON.stringify(lensListingPhoto)}]}],requests:request,paymentsEnabled:true};
          }
          if(ref==='rentalExtensions.quote')return {available:true,partialAvailability:true,availableIndexes:[0],unavailableItems:[{lineIndex:1,title:'Sony 24–70mm GM + variable ND',qty:1,reason:'Unavailable for the extra dates',stockBlocked:true}],items:[{lineIndex:0,listingId:'listing-camera',title:'Sony FX3 with 16–35mm GM Lens',qty:1,start:Date.UTC(2030,0,5),end:Date.UTC(2030,0,6),lineTotal:24.68}],priceDelta:24.68,baseLines:'fixture-base',benefitSaving:0,requestedReturnTime:args.requestedReturnTime};
          if(ref==='rentalExtensions.renterAlternatives')return {unavailableItems:[{index:1,alternatives:[{slug:'fx6-alt',title:'Sony FX6 camera',heroImage:${JSON.stringify(fx6ListingPhoto)},imageSources:[${JSON.stringify(fx6ListingPhoto)}],total:68}]}]};
          if(ref==='rentalOperations.details'){
            window.__queryCalls.push({ref,args});
            const refundCase=new URLSearchParams(location.search).get('refund-case');
            const refundFixture=args.bookingId==='booking-legacy'?refundCase:null;
            const booking={_id:args.bookingId,status:args.bookingId==='booking-review'?'pending_verification':refundFixture==='active'||refundFixture==='conflict'?'active':refundFixture==='returned'?'returned':'confirmed',lineItems:[{title:'Sony FX3 with 16–35mm GM Lens',listingId:'listing-camera',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),lineTotal:180}],rentalRefunds:args.bookingId==='booking-legacy'&&window.__pendingRefundReceipt?[window.__pendingRefundReceipt]:[],fulfilment:'pickup',guestName:'Jordan Blake',guestEmail:'jordan@example.invalid',idVerifyStatus:args.bookingId==='booking-review'?'manual_review':'verified',verificationProvider:'didit',verificationNote:args.bookingId==='booking-review'?'A required check did not pass.':undefined,diditSessionId:'synthetic-session',total:180,depositAmount:0,activeAdditionId:refundFixture==='conflict'?'addition-in-progress':undefined,cancellationKind:refundFixture==='credit'?'store_credit':refundFixture==='active'||refundFixture==='conflict'?'no_refund':'full_refund',stripePaymentIntentId:'pi_synthetic',controlsSnapshot:'synthetic-snapshot'};
            if(location.search.includes('linked-documents=1'))Object.assign(booking,{documentAccountId:'account-jordan',documentAccountEmail:'jordan@example.invalid'});
            if(location.search.includes('admin-cancellation-stall=1'))Object.assign(booking,{status:'cancelled',cancellationDecision:{adminSettlementId:'fixture-cancellation-settlement'}});
            if(location.search.includes('refund-status-read=conflict'))booking.rentalRefunds=[
              {_id:'another-refund',requestId:'fixture-unrelated-refund-request',status:'pending',amountPence:1200,updatedAt:2},
              {_id:'saved-refund',requestId:'fixture-saved-refund-request',status:'pending',amountPence:1500,updatedAt:3},
            ];
            if(location.search.includes('latest-refund=1'))booking.rentalRefunds=[
              {_id:'older-refund',amountPence:1000,status:'succeeded',updatedAt:2},
              {_id:'earlier-pending-refund',amountPence:450,status:'pending',updatedAt:3,refundReceipts:[{status:'awaiting_approval'}]},
              {_id:'current-refund',amountPence:1200,status:'pending',refundStatusConflict:true,updatedAt:5},
            ];
            if(window.__activeCameraReturn&&args.bookingId==='booking-camera')booking.status='active';
            if(location.search.includes('pickup-stock-control=1')&&args.bookingId==='booking-camera')booking.pickupStockNeedsReview=true;
            if(location.search.includes('handover-draft=1')){booking.lineItems[0].lineInstanceId='fixture-handover-line';booking.handoverHistoryComplete=true;booking.handedOverByLine={};booking.controlsSnapshot=window.__handoverSnapshot??booking.controlsSnapshot;if(window.__handoverCorrection){booking.status='active';booking.lineItems[0].qty=3;booking.handedOverByLine={'fixture-handover-line':window.__handoverCorrection};}}
            if(args.bookingId==='booking-legacy'&&location.search.includes('visual=1'))Object.assign(booking,{itemRefundSourceUncertain:true,itemPaymentLedgerVersion:1,itemPaymentLedger:[{listingId:'listing-camera',qty:1,sources:[{paymentIntentId:'pi_synthetic',amountPence:12000},{paymentIntentId:'pi_upgrade',amountPence:6000}]}],checkoutLineFunding:[{listingId:'listing-camera',qty:1,card:180}]});
            if(location.search.includes('credit-ledger-updated=1'))booking.lineItems[0].lineInstanceId='fixture-credit-line';
            if(location.search.includes('item-credit=1'))Object.assign(booking,{documentAccountId:'account-jordan',checkoutLineFunding:[{listingId:'listing-camera',qty:1,card:180}],itemCreditEligible:[true],rentalItemCreditHistoryReady:true,...(window.__itemCreditReceipt?{controlsSnapshot:'updated-credit-snapshot',rentalItemCredits:[{amountPence:1000,lineAllocation:{lineIndex:0,listingId:'listing-camera',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4)}}]}:{})});
            if(args.bookingId==='booking-camera'&&window.__deliveryUnverified)booking.idVerifyStatus='manual_review';
            if(location.search.includes('billing-children=1')&&['booking-camera','booking-lens','booking-legacy','booking-riley'].includes(args.bookingId))Object.assign(booking,{securityPolicyVersion:'2026-11-immediate-claim-v2',savedCardStatus:'saved',savedCardLimit:100,savedCardChargeReservedPence:0,savedCardChargePaidPence:0,actualReturnedAt:Date.UTC(2030,0,4)});
            if(args.bookingId==='booking-camera')booking.lineItems=[{title:'Sony FX3 with 16–35mm GM Lens',listingId:'listing-camera',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),lineTotal:180,heroImage:${JSON.stringify(cameraListingPhoto)},imageSources:[${JSON.stringify(cameraListingPhoto)}]},{title:'Sony 24–70mm GM + variable ND',listingId:'listing-lens',qty:2,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),lineTotal:90,heroImage:${JSON.stringify(lensListingPhoto)},imageSources:[${JSON.stringify(lensListingPhoto)}]}]; window.__lastRentalDetails=booking;
            if(location.search.includes('handover-draft=1')&&window.__handoverCorrection&&args.bookingId==='booking-camera'){
              booking.lineItems.forEach((line,index)=>{line.lineInstanceId='camera-order-line-'+index;});
              booking.lineItems[1].qty=3;
              booking.handedOverByLine={'camera-order-line-1':2};
            }
            if(window.__workspaceHandover&&args.bookingId==='booking-camera'){
              booking.fulfilment='delivery';
              booking.deliveryLegs=window.__workspaceHandover;
              booking.address='1 Synthetic Street, London, SW1A 1AA';
              booking.lineItems[0].pickupTime='10:00';
              booking.lineItems[0].returnTime='17:00';
              booking.lineItems[1].pickupTime='12:30';
              booking.lineItems[1].returnTime='18:00';
            }
            return booking;
          }
          if(ref==='settings.adminGet'&&window.__workspaceHandover){
            window.__queryCalls.push({ref,args});
            return {authorized:true,config:{businessAddress:'Synthetic collection depot'},pickupAddress:'The Grand Building, Trafalgar Square, London, WC2N 5EJ',pickupInstructions:'Please meet us at the confirmed time outside the Waterstones bookstore at Trafalgar Square.'};
          }
          if(ref==='rentalDeliveryState.adminQuote'){
            window.__queryCalls.push({ref,args});
            return {authorized:true,quotes:(window.__deliveryQuotes??[]).filter(quote=>quote.bookingId===args.bookingId)};
          }
          if(ref==='rentalDeliveryState.customerQuote'&&args.id==='settled-delivery-fixture'){
            const status=location.search.includes('delivery-awaiting=1')?'checkout_open':'paid';
            const serverNow=Date.now();
            if(location.search.includes('delivery-history=1'))return {id:args.id,status:'paid',historical:true,serverNow};
            return {id:args.id,status,serverNow,deliveryLegs:'one_way',hasPaymentSession:status==='checkout_open',expiresAt:serverNow+60000,amountPence:2500,deliveryAddress:'1 Synthetic Street, London SW1A 1AA',items:[],termsText:'Courier delivery and return in Trafalgar Square.'};
          }
          if(ref==='rentalAdditionState.enquiryDraft'&&location.search.includes('equipment-enquiry=1')){
            window.__queryCalls.push({ref,args});
            if(location.search.includes('enquiry-pending=1'))return {ready:false,items:[],reason:'Wait for Didit verification before sending a quote.'};
            return {ready:true,items:[{listingId:'listing-lens',qty:2,start:Date.UTC(2030,0,3),end:Date.UTC(2030,0,4),title:'Sony 24–70mm GM + variable ND',imageSources:[${JSON.stringify(lensListingPhoto)}],availableToReview:true,pickupCovered:true,quoteStatus:null}]};
          }
          if(ref==='rentalAdditionState.preview'&&location.search.includes('equipment-enquiry=1')){
            window.__queryCalls.push({ref,args});
            return {ok:true,listingId:args.listingId,qty:args.qty,start:args.start,end:args.end,lineTotal:84,securityCharge:0,snapshot:'enquiry-booking-snapshot',quoteSnapshot:'enquiry-price-snapshot'};
          }
          if(ref==='rentalAdditionState.list')return window.__additionRecovery && args.bookingId==='booking-camera'?[{_id:'addition-recovery-fixture',bookingId:args.bookingId,title:'Sony lens',qty:1,lineTotal:20,securityCharge:0,status:'prepared',recoveryNeedsReview:true}]:[];
          if(ref==='rentalRequests.context'&&!useSyncExternalStore(subscribeRentalContext,rentalContextResolved))return undefined;
          if(ref==='rentalRequests.context'&&location.search.includes('active-replacement=1'))return {status:'active',actionReady:true,activeReplacementLineIndexes:[0],locked:false,
            items:[{index:0,selectionKey:'collected-camera-key',title:'Sony FX3 with 16–35mm GM Lens',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),imageSources:[${JSON.stringify(cameraListingPhoto)}]},
              {index:1,selectionKey:'uncollected-lens-key',title:'Uncollected lens',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),imageSources:[]}]};
          if(ref==='rentalRequests.context')return {status:'confirmed',actionReady:!location.search.includes('gated=1'),canRequestKitChange:!location.search.includes('gated=1'),canRequestDelivery:!location.search.includes('gated=1'),canRequestRefund:!location.search.includes('gated=1'),canPrepareKitQuote:!location.search.includes('gated=1')&&!location.search.includes('kit-change-offline=1'),start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),items:[{index:0,title:'Sony FX3 with 16–35mm GM Lens',start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),qty:1,heroImage:${JSON.stringify(cameraListingPhoto)},imageSources:[${JSON.stringify(cameraListingPhoto)}]},{index:1,title:'Sony 24–70mm GM + variable ND',start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),qty:1,heroImage:${JSON.stringify(lensListingPhoto)},imageSources:[${JSON.stringify(lensListingPhoto)}]}],cancellationKind:'full_refund',cancellationFullRefundDays:7,cancellationTermsVersion:'2026-11-v21',direct:true,selfService:true,locked:false};
          if(ref==='cancellationRecovery.renterStatus')return null;
          if(ref==='rentalOperations.renterReschedulePreview')return {ok:true,start:args.start,end:args.start+2*86400000,controlsSnapshot:'synthetic-snapshot'};
          if(ref==='accountCredits.adminHistory')return [{id:'credit-fixture',amount:5,reason:'Booking adjustment',createdAt:Date.UTC(2030,0,1),expiresAt:Date.UTC(2031,0,1)}];
          if(ref==='accountCredits.grantStatus'){window.__queryCalls.push({ref,args});if(location.search.includes('credit-read-failed')&&!args.readAttempt||window.__creditReceiptReadFailed&&args.requestId&&args.readAttempt===1)throw Error('Synthetic private credit read failure');const receipt=window.__creditStatusReceipt??window.__itemCreditReceipt;return {requestId:window.__simulateUnscopedCreditStatus?null:args.requestId??null,revision:receipt||window.__simulateUnscopedCreditStatus?1:0,latest:null,receipt:receipt?.requestId===args.requestId?receipt:null,availablePence:location.search.includes('large-credit=1')?128650000:1200};}
          if(ref==='accountAdmin.detail'){
            if(location.search.includes('customer-detail-retry=1')) {
              window.__queryCalls.push({ref,args});
              if(args.accountId==='account-jordan'&&!args.readAttempt)throw Error('Synthetic private customer detail lookup outage');
            }
            const result=window.__detailOverride??window.__details[args.accountId]??null;
            if(result&&location.search.includes('no-review=1'))return {...result,rentals:(result.rentals??[]).map(rental=>({...rental,status:'confirmed',idVerifyStatus:'verified'}))};
            return result;
          }
          if(ref==='rentalSwapState.readiness')return true;
          if(ref==='membershipInvoiceReviews.adminList')return args.accountId==='account-jordan'?[{invoiceId:'in_synthetic',reason:'processing_error',createdAt:Date.UTC(2030,0,1),retry:{state:'available'}}]:[];
          if(ref==='membershipRefundJobs.adminList')return args.accountId==='account-jordan'?[{invoiceId:'in_synthetic',refundId:'re_synthetic',updatedAt:Date.UTC(2030,0,1)}]:[];
          if(ref==='accountAdmin.verificationReviews'){const rentals=(window.__details[args.accountId]?.rentals??[]).map(rental=>location.search.includes('no-review=1')?{...rental,idVerifyStatus:'verified'}:rental);return window.__reviewOverride??{accountId:args.accountId,items:rentals.filter(rental=>rental.verificationProvider==='didit'&&rental.idVerifyStatus==='manual_review'&&['pending_verification','confirmed','active'].includes(rental.status)),more:false};}
          if(ref==='accountAdmin.possibleRestrictedIdentityMatchesForAccount'){window.__queryCalls.push({ref,args});const restricted=window.__accounts.find(account=>account.id==='account-riley'&&account.blocked&&account.restrictionClass==='identity_safety_blacklist');return args.accountId==='account-jordan'&&restricted?{matches:[{id:restricted.id,name:restricted.name,email:restricted.email,blockedReason:restricted.blockedReason,bookings:[{id:'booking-camera',title:'Sony FX3 with 16–35mm GM Lens',status:'confirmed',start:Date.UTC(2030,0,2)},{id:'booking-legacy',title:'Sony 24–70mm GM + variable ND',status:'confirmed',start:Date.UTC(2029,10,2)}]}],more:false}:{matches:[],more:false};}
          if(ref==='accountAdmin.history')return window.__historyOverride??{accountId:args.accountId,items:[
            {_id:'access-history-fixture',kind:'encore_level',before:'1',after:'2',reason:'Fixture access update',at:Date.UTC(2030,0,2)},
            {_id:'credit-history-fixture',kind:'credit_grant',before:'',after:'GBP 5.00',reason:'Fixture credit issue',at:Date.UTC(2030,0,1)},
            {_id:'credit-receipt-history-fixture',kind:'credit_grant_acknowledged',before:'',after:'',reason:'Fixture receipt',at:Date.UTC(2030,0,1)},
          ]};
          if(ref==='accountAdmin.directoryMetrics')return location.search.includes('access-check=1')?undefined:args.accountIds.map(id=>({id,activeRentals:id==='account-jordan'?1:0,activeRentalsMore:false,credit:12,unreadMessages:id==='account-jordan'?3:id==='account-riley'?1:0,lastMessage:({'account-jordan':'Can you confirm the camera kit?','account-riley':"Thanks! I will extend the rental through Friday.",'account-casey':'Do you have a matte box in stock?','account-taylor':'Great — confirmed for pickup at 9 AM.','account-alex':'What are the rental options for the new camera body?'})[id]??null}));
          if(ref==='rentalChat.messages'&&location.search.includes('message-links=1'))return {notificationScope:'fixture-renter-account',page:[{_id:'chat-safe-links',sender:'bot',text:'Payment:\\nhttps://checkout.stripe.com/c/pay/cs_live_approved.\\nDidit: [Continue verification](https://verify.didit.me/session/demo)\\nMap: https://www.google.com/maps/place/Trafalgar+Square\\nUnsafe: javascript:alert(1) https://checkout.stripe.com.evil.example/pay\\nWrong Stripe route: https://checkout.stripe.com/account/session',at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan',phone:'+44 7700 900123',photo:null}};
          if(ref==='rentalChat.messages'&&location.search.includes('message-links-user=1'))return {notificationScope:'fixture-renter-account',page:[{_id:'chat-safe-links-user',sender:'renter',text:'Wrong Stripe route: https://checkout.stripe.com/account/session',at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan',phone:'+44 7700 900123',photo:null}};
          if(ref==='rentalChat.messages'&&location.search.includes('delivery-safe-message=1'))return {notificationScope:'fixture-renter-account',page:[{_id:'delivery-safe-message',sender:'system',text:'Open your delivery quote in this conversation to continue.',meta:{kind:'paylink',deliveryPaymentCard:true},at:Date.UTC(2029,11,28)},{_id:'unrelated-paylink',sender:'system',text:'Addition',meta:{kind:'paylink',url:'https://checkout.stripe.com/c/pay/cs_test_addition',amount:'12.00'},at:Date.UTC(2029,11,29)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false},quickReplies:[],renter:{name:'Jordan'}};
          if(ref==='rentalChat.messages'&&args.bookingId==='renter-camera'&&location.search.includes('delivery-handover=1')){
            const pay=location.search.includes('delivery-pay-message=1'),origin={_id:'delivery-handover-message',sender:'system',text:'Your delivery quote',meta:{kind:'delivery_quote',quoteId:'settled-delivery-fixture'},at:Date.now()-4000};
            const page=!pay||location.search.includes('original-quote=1')?[origin]:[];
            if(pay)for(const [_id,at] of [['delivery-pay-earlier',Date.now()-3000],['delivery-pay-latest',Date.now()-2000]])page.push({_id,at,sender:'system',text:'Open the delivery quote in this conversation to continue.',meta:{kind:'paylink',deliveryPaymentCard:true,deliveryPaymentActionQuoteId:'settled-delivery-fixture'}});
            return {notificationScope:'fixture-renter-account',page,isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false},quickReplies:[],renter:{name:'Jordan'}};
          }
          if(ref==='rentalChat.messages'&&location.search.includes('paid-extension=1')){
            const paymentItem={lineIndex:0,title:'Sony FX3 with 16–35mm GM Lens',qty:1,end:Date.UTC(2030,0,5),imageSources:[${JSON.stringify(cameraListingPhoto)}]};
            return {notificationScope:'fixture-renter-account',page:[{_id:'extension-payment-message',sender:'system',text:'Extension approved · pay to confirm.',meta:{kind:'extension_payment',requestId:'extension-paid-fixture',url:'https://checkout.stripe.com/c/pay/cs_test_synthetic',amount:24.68,extraDays:1,returnTime:'17:00',items:[paymentItem]},at:Date.UTC(2029,11,29)},{_id:'message-booking-camera',sender:'renter',text:'Can you confirm the kit for my next shoot?',at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan',phone:'+44 7700 900123',photo:null}};
          }
          const requestCards=ref==='rentalChat.messages'&&args.bookingId&&location.search.includes('request-cards=1') ? [
            {kind:'dates'}, {kind:'items'}, {kind:'handover',handoverKind:'return'}, {kind:'cancel'}, {kind:'refund'}, {kind:'delivery'},
          ].map((renterAction,index)=>({_id:'request-'+renterAction.kind,bookingId:args.bookingId,sender:renterAction.kind==='delivery'?'owner':'bot',text:'Here are your rental options.',meta:{renterAction},at:Date.UTC(2029,11,28)+2000+index})) : [];
          if(ref==='rentalChat.messages'&&location.search.includes('extension=1')&&!location.search.includes('message-links=1')&&!location.search.includes('paid-extension=1')&&!location.search.includes('gated=1')){
            window.__extensionImageSources=[${JSON.stringify(cameraListingPhoto)},${JSON.stringify(lensListingPhoto)}];
            const fx3={index:0,lineIndex:0,listingId:'listing-camera',title:'Sony FX3 with 16–35mm GM Lens',qty:1,originalEnd:Date.UTC(2030,0,4),originalReturnTime:'17:00',proposedEnd:Date.UTC(2030,0,5),days:1,lineTotal:24.68,imageSources:[${JSON.stringify(cameraListingPhoto)}],availability:'available'};
            return {notificationScope:'fixture-renter-account',page:[...requestCards,{_id:'gaffer-extension',sender:'bot',text:'I checked the extra day. The FX3 is available; the lens stays on its original return time.',meta:{extensionOffer:{quoteStatus:'partial',extraDays:1,total:24.68,availableIndexes:[0],items:[fx3],unavailableItems:[{index:1,lineIndex:1,title:'Sony 24–70mm GM + variable ND',qty:2,originalEnd:Date.UTC(2030,0,4),originalReturnTime:'17:00',reason:'Unavailable for the extra day',imageSources:[${JSON.stringify(lensListingPhoto)}]}]}},at:Date.UTC(2029,11,28)+1000},{_id:'message-booking-camera',sender:'renter',text:'Can you confirm the kit for my next shoot?',at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan',phone:'+44 7700 900123',photo:null}};
          }
          if(ref==='rentalChat.messages'&&location.search.includes('extension=1'))window.__extensionImageSources=[${JSON.stringify(cameraListingPhoto)}];
          if(ref==='rentalChat.messages'&&location.search.includes('reminder-fixture=1'))return {notificationScope:args.admin?null:'fixture-renter-account',page:[{_id:'reminder-pickup',sender:'system',text:'Reminder: your scheduled pickup is at 11:00 London time. Items: 1× Sony FX3 with 16–35mm GM Lens.',meta:{kind:'rental_chat_reminder',reminderKind:'pickup'},at:Date.UTC(2030,0,1)},{_id:'reminder-halfway',sender:'system',text:'You’re halfway through your scheduled rental period. How is everything going?',meta:{kind:'rental_chat_reminder',reminderKind:'halfway'},at:Date.UTC(2030,0,2)},{_id:'reminder-return',sender:'system',text:'Reminder: your scheduled return is at 18:00 London time. Items: 1× Sony FX3 with 16–35mm GM Lens.',meta:{kind:'rental_chat_reminder',reminderKind:'return'},at:Date.UTC(2030,0,3)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false},quickReplies:[],renter:{name:'Jordan'}};

          if(ref==='rentalChat.messages'&&location.search.includes('automated-messages=1')){
            window.__rentalTargets.push({accountId:args.accountId??null,bookingId:args.bookingId??null});
            return {notificationScope:args.admin?null:'fixture-renter-account',page:[
              {_id:'automated-pending-verification',accountId:args.accountId,bookingId:args.bookingId??null,sender:'system',text:'Your rental is paid, but verification is still pending. It is not confirmed yet.',meta:{kind:'booking_confirmation',bookingId:'booking-pending-synthetic',stage:'pending_verification'},at:Date.UTC(2029,11,28)-240000},
              {_id:'automated-booking-confirmed',accountId:args.accountId,bookingId:args.bookingId??null,sender:'system',text:'Your rental is confirmed. Collection: 2 Jan 2030 at 09:00 (London time). Location: Trafalgar Square. For help, call Leo on +44 7700 900123.',meta:{kind:'booking_confirmation',bookingId:'booking-synthetic',stage:'confirmed',items:[{title:'Sony FX3 with 16–35mm GM Lens',qty:1,heroImage:${JSON.stringify(cameraListingPhoto)},imageSources:[${JSON.stringify(cameraListingPhoto)}]}],itemCount:1},at:Date.UTC(2029,11,28)-180000},
              {_id:'automated-date-change',accountId:args.accountId,bookingId:args.bookingId??null,sender:'system',text:'The team approved your date-change request for arrangement. Your rental is unchanged until the team confirms the actual update and any settlement separately.',meta:{type:'rental_change_decision',requestKind:'dates',decision:'approved',outcome:'approved',changeRequestId:'change-synthetic-1'},at:Date.UTC(2029,11,28)-120000},
              {_id:'automated-refund-declined',accountId:args.accountId,bookingId:args.bookingId??null,sender:'system',text:'The team declined your refund request: This request is outside the accepted refund window. No refund was issued.',meta:{type:'rental_change_decision',requestKind:'refund',decision:'declined',outcome:'declined',changeRequestId:'change-synthetic-2'},at:Date.UTC(2029,11,28)-60000},
              {_id:'message-'+(args.bookingId??'support'),accountId:args.accountId,bookingId:args.bookingId??null,sender:'renter',text:'Can you confirm the kit for my next shoot?',at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:true,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan',phone:'+44 7700 900123',photo:null}};
          }
          if(ref==='rentalChat.messages'&&args.bookingId==='booking-unlinked')return {page:[],isDone:true,continueCursor:'',quickReplies:[]};
          if(ref==='rentalChat.messages'){
            window.__rentalTargets.push({accountId:args.accountId??null,bookingId:args.bookingId??null});
            return {notificationScope:args.admin?null:"fixture-renter-account",notificationPromptMessageId:!args.admin&&location.search.includes('reply=1')?(location.search.includes('oldanchor=1')?'older-answer':location.search.includes('other=1')?'other-reply':'gaffer-first-answer'):null,page:[...requestCards,...(location.search.includes('catalogue=1')?[{_id:'gaffer-catalogue',sender:'bot',text:'Here is an FX3 option.',meta:{catalogueItems:[{title:'Sony FX3 with 16–35mm GM Lens',slug:'sony-fx3',category:'Cameras',daily:48,days:2,perDay:44,total:88,availability:'available',availableUnits:1,dates:'2030-01-02 → 2030-01-04',heroImage:${JSON.stringify(cameraListingPhoto)},imageSources:[${JSON.stringify(cameraListingPhoto)}]}]},at:Date.UTC(2029,11,28)+1000}]:[]),...(location.search.includes('handoff=1')?[{_id:'gaffer-offer',sender:'bot',text:'I can ask the team to help.',meta:{offerHuman:true},at:Date.UTC(2029,11,28)+2000}]:[]),...(location.search.includes('stale=1')?[{_id:'new-renter-message',sender:'renter',text:'Another question',at:Date.UTC(2029,11,28)+3000}]:[]),...(location.search.includes('reply=1')?[{_id:location.search.includes('other=1')?'other-reply':'gaffer-first-answer',sender:'bot',text:'Yes, I can help with that.',at:Date.UTC(2029,11,28)+1000}]:[]),...(location.search.includes('visual=1')&&args.admin?[{_id:'visual-renter-1',accountId:args.accountId,bookingId:args.bookingId??null,sender:'renter',text:'Could you confirm availability for the cine prime set this week?',at:Date.UTC(2029,11,28)-120000},{_id:'visual-owner-1',accountId:args.accountId,bookingId:args.bookingId??null,sender:'owner',text:'Yes, the set is available. Would you like me to reserve it for your upcoming shoot?',at:Date.UTC(2029,11,28)-60000}]:[]),{_id:'message-'+(args.bookingId??'support'),accountId:args.accountId,bookingId:args.bookingId??null,sender:'renter',text:'Can you confirm the kit for my next shoot?',at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',escalated:location.search.includes('team=1'),replyState:{awaitingTeam:true,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan',phone:'+44 7700 900123',photo:null}};
          }
          if(ref==='privateVerificationPortrait.selected')return args.accountId==='account-casey'?{documentId:'synthetic-private-selfie'}:null;
          return undefined;
        };
        import {useState,useSyncExternalStore} from 'react';
        export const usePaginatedQuery_experimental=({query,args})=>{try{const result=usePaginatedQuery(query,args);const first=result.status==='LoadingFirstPage';return {data:first?undefined:result.results,status:first||result.status==='LoadingMore'?'pending':'success',canLoadMore:result.status==='CanLoadMore',loadMore:result.loadMore}}catch(error){return{data:[],status:'error',canLoadMore:false,loadMore:()=>{},error}}};export const usePaginatedQuery=(ref,args)=>{
          const [messageSearchState,setMessageSearchState]=useState({key:'',page:0});
          if(ref==='adminNotifications.unreadPage'&&window.__alertPaginationFixture){
            const page=messageSearchState.page;
            const loading=messageSearchState.key==='alerts-loading';
            return {
              results:page===2?[{_id:'older-alert',kind:'renter_message',eventKey:'older-renter-message',title:'Rental request · Time change',body:'Older rental request fixture. '.repeat(40),bookingId:'booking-camera',accountId:'account-jordan',renterName:'Jordan',rentalStage:'confirmed'}]:[],
              status:loading?'LoadingMore':page===2?'Exhausted':'CanLoadMore',
              loadMore:count=>{
                window.__queryCalls.push({ref,args:{count}});
                setMessageSearchState({key:'alerts-loading',page});
                window.__completeInboxAlertPage=()=>setMessageSearchState({key:'alerts',page:page+1});
              }
            };
          }
          if(ref==='emailInbox.adminInboxPage'&&window.__inboxEmailThread){
            window.__emailDirectoryArgs=args;
            if(args!=='skip'&&!args?.readAttempt&&window.__stallEmailDirectory==='error')throw Error('Synthetic email directory fault');
            if(args!=='skip'&&!args?.readAttempt&&window.__stallEmailDirectory==='timeout')return {results:[],status:'LoadingFirstPage',loadMore:()=>{}};
            const threads=args==='skip'||window.__hideOpenEmailFromDirectory?[]:[...(window.__hideExactRentalEmail?[]:[window.__inboxEmailThread]),...(window.__secondInboxEmailThread?[window.__secondInboxEmailThread]:[])];
            return {results:args?.unreadOnly ? threads.filter(thread=>thread.unreadOwner>0) : threads,status:window.__emailPageMore?'CanLoadMore':'Exhausted',loadMore:()=>{}};
          }
          if(ref==='rentalChat.searchOwnerMessageHistory'&&window.__historyRecoveryFixture){
            window.__queryCalls.push({ref,args});
            if(args.search==='failed needle'&&!args.readAttempt)throw Error('Synthetic history outage');
            if(args.search==='stalled needle'&&!args.readAttempt)return {results:[],status:'LoadingFirstPage',loadMore:()=>{}};
            return {results:[{id:'history-result',accountId:'account-jordan',bookingId:'booking-camera',name:'Jordan',snippet:'Recovered '+args.search,at:1700000000000}],status:'Exhausted',loadMore:()=>{}};
          }
          if(ref==='rentalChat.generalOwnerPage'&&args!=='skip'&&window.__inboxChannelsFixture){
            window.__queryCalls.push({ref,args});
            if(window.__stallSupportDirectory&&!args.readAttempt)return {results:[],status:'LoadingFirstPage',loadMore:()=>{}};
            return {results:[{_id:'account-jordan',accountId:'account-jordan',name:'Support fixture',status:'support',items:[],lastMessage:'General question',unreadOwner:1,updatedAt:Date.UTC(2029,11,28)}],status:'Exhausted',loadMore:()=>{}};
          }
          if(ref==='rentalChat.minePage'&&args!=='skip'&&location.search.includes('chat-list-error=1')&&!args.readAttempt){window.__chatListErrorAttempts=(window.__chatListErrorAttempts??0)+1;throw Error('Synthetic conversation list outage');}
          if(ref==='rentalChat.adminPage'&&args!=='skip'){
            const inboxFixture=window.__inboxChannelsFixture;
            if(inboxFixture)window.__queryCalls.push({ref,args});
            if(window.__failRentalDirectory&&!args.readAttempt)throw Error('Synthetic rentals directory fault');
            const camera={_id:'booking-camera',accountId:'account-jordan',guestEmail:'jordan@example.invalid',name:'Jordan Blake',status:'confirmed',updatedAt:Date.UTC(2029,11,28),start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),total:180,items:[{listingId:'listing-camera',title:'Sony FX3 with 16–35mm GM Lens',qty:1,imageSources:[${JSON.stringify(cameraListingPhoto)}]}],unreadOwner:inboxFixture?2:0};
            const lens={...camera,_id:'booking-lens',name:'Read rental fixture',unreadOwner:0};
            const unlinked={...camera,_id:'booking-unlinked',name:'Unlinked rental fixture',accountId:null,unreadOwner:0};
            return {results:inboxFixture&&args.stage!=='unread'?[camera,lens,...(window.__inboxFitFixture?[unlinked]:[])]:[camera],status:'Exhausted',loadMore:()=>{}};
          }
          if(ref==='accountAdmin.searchMessages'){
            window.__lastSearchArgs=args;
            const key=JSON.stringify(args),pageIndex=messageSearchState.key===key?messageSearchState.page:0;
            const pages=String(args?.search??'').toLocaleLowerCase('en-GB')==='older needle' ? [[{id:'account-jordan',email:'jordan@example.invalid',name:'Jordan Blake',tier:'pro',override:'automatic',encoreOverride:'3',encoreLevel:3,earnedEncoreLevel:3,blocked:false,blockedReason:'',hasSubscription:true,subscriptionTier:'pro',verified:true,verifiedUntil:Date.UTC(2030,1,1),avatarUrl:'/synthetic-avatar.svg',visualTier:'subscriber',matchedMessage:'Latest message contains older needle'}],[{id:'account-casey',email:'casey@example.invalid',name:'Casey Morgan',tier:'standard',override:'automatic',encoreOverride:'automatic',encoreLevel:1,earnedEncoreLevel:1,blocked:false,blockedReason:'',hasSubscription:false,subscriptionTier:null,verified:true,verifiedUntil:Date.UTC(2030,1,1),avatarUrl:null,visualTier:'encore1',matchedMessage:'Older message contains older needle'}]] : [];
            if (pages.length) pages[1].push({...pages[0][0],matchedMessage:'Earlier message contains older needle'});
            if (String(args?.search??'').toLowerCase()==='only on page two') {
              pages.push([], [{
                id:'account-casey',email:'casey@example.invalid',name:'Casey Morgan',tier:'standard',override:'automatic',encoreOverride:'automatic',encoreLevel:1,earnedEncoreLevel:1,blocked:false,blockedReason:'',hasSubscription:false,subscriptionTier:null,verified:true,verifiedUntil:Date.UTC(2030,1,1),avatarUrl:null,visualTier:'encore1',matchedMessage:'Only on page two',
              }]);
            }
            const current=Math.min(pageIndex,pages.length);
            return {results:pages.slice(0,current+1).flat(),status:current+1<pages.length?'CanLoadMore':'Exhausted',loadMore:()=>setMessageSearchState({key,page:Math.min(current+1,pages.length-1)})};
          }
          if(ref==='membershipInvoiceReviews.adminList'){
            window.__queryCalls.push({ref,args});
            if(window.__failMembershipReviews)throw Error('Synthetic membership review list failure');
            return {results:args.accountId==='account-jordan'?[{invoiceId:'in_synthetic',reason:'processing_error',createdAt:Date.UTC(2030,0,1),retry:{state:'available'}}]:[],status:'Exhausted',loadMore:()=>{}};
          }
          if(ref==='bookings.adminInvoicePage'){
            window.__queryCalls.push({ref,args});
            return {results:args.accountId==='account-jordan'?[{_id:'booking-camera',at:Date.UTC(2030,0,1),status:'confirmed',total:180,guestEmail:'jordan@example.invalid',guestName:'Jordan Blake',hasPayment:true,lineItems:[{title:'Sony FX3 with 16–35mm GM Lens',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),lineTotal:180}]}]:[],status:'Exhausted',loadMore:()=>{}};
          }
          if(ref==='accountCredits.history'){window.__queryCalls.push({ref,args});return {results:[{id:'credit-fixture',amount:5,remaining:5,reason:'Booking adjustment',createdAt:Date.UTC(2030,0,1),expiresAt:Date.UTC(2031,0,1),status:'active'}],status:'Exhausted',loadMore:()=>{}};}
          if(ref==='rentalChat.minePage'&&args!=='skip'){
            const now=Date.now(),start=now+5*86400000,end=start+2*86400000;
            const booking=location.search.includes('authorized-handover=1')?{_id:'renter-camera',status:'confirmed',checkoutPaidAt:now-86400000,paidConfirmedAt:now-86400000,idVerifyStatus:'verified',verificationProvider:'didit',idVerificationSource:'didit',idVerifiedAt:now-86400000,verificationChecks:{identity:'approved',selfie:'approved',address:'approved'},start,end,handoverDetails:{phone:'+44 7933 019849',pickupAddress:'The Grand Building, Trafalgar Square, London WC2N 5EJ',returnAddress:'The Grand Building, Trafalgar Square, London WC2N 5EJ',pickupInstructions:'Please meet outside Waterstones at Trafalgar Square.',fulfilment:'pickup'},items:[{title:'Sony FX3 with 16–35mm GM Lens',imageSources:[${JSON.stringify(cameraListingPhoto)}]},{title:'Sony 24–70mm GM + variable ND',imageSources:[${JSON.stringify(lensListingPhoto)}]}],unreadRenter:2}:
              {_id:'renter-camera',status:'pending_verification',idVerifyStatus:'processing',checkoutPaidAt:now-86400000,paidConfirmedAt:null,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),handoverDetails:null,items:[{title:'Sony FX3 with 16–35mm GM Lens',imageSources:[${JSON.stringify(cameraListingPhoto)}]},{title:'Sony 24–70mm GM + variable ND',imageSources:[${JSON.stringify(lensListingPhoto)}]}],unreadRenter:2};
            if(location.search.includes('authorized-handover=1'))window.__authorizedHandoverFixture=booking;
            if(location.search.includes('delivery-handover=1')&&booking.handoverDetails){
              booking.handoverDetails={...booking.handoverDetails,fulfilment:'delivery',pickupAddress:'1 Synthetic Street, London SW1A 1AA'};
            }
            const results=[booking,
            {_id:'renter-lens',status:'returned',start:Date.UTC(2029,11,20),end:Date.UTC(2029,11,22),items:[{title:'Sony 24–70mm GM + variable ND',imageSources:[${JSON.stringify(lensListingPhoto)}]}],unreadRenter:0}
            ];
            window.__renterConversations=results;
            return {results,status:'Exhausted',loadMore:()=>{}};
          }
          if(ref==='rentalRequests.list'){
            const operatorExtensionDeduplication=location.search.includes('operator-extension-dedupe=1')&&args.admin&&args.bookingId==='booking-camera';
            const extensionDeduplication=location.search.includes('extension-dedupe=1')&&args.admin&&args.bookingId==='booking-legacy';
            const dateChange=location.search.includes('approved-requests=1')&&args.admin&&args.bookingId==='booking-camera';
            const cancellation=location.search.includes('approved-requests=1')&&args.admin&&args.bookingId==='booking-legacy';
            const results=operatorExtensionDeduplication?[
              {_id:'operator-current-extension',kind:'extension',detail:'Active extension should appear only in its dedicated panel.',createdAt:Date.UTC(2030,0,2),status:'pending',requestId:'extension-camera'},
              {_id:'operator-older-extension',kind:'extension',detail:'Older declined extension remains in history.',createdAt:Date.UTC(2029,10,2),status:'declined',requestId:'older-extension-operator-0001'},
              {_id:'operator-older-date',kind:'dates',detail:'Older date change remains in history.',createdAt:Date.UTC(2029,9,2),status:'declined',requestId:'older-date-operator-0001'},
            ]:extensionDeduplication?[
              {_id:'history-current-extension',kind:'extension',detail:'Current extension should appear only once.',createdAt:Date.UTC(2030,0,2),status:'pending',requestId:'extension-legacy'},
              {_id:'history-older-extension',kind:'extension',detail:'Older extension from November remains in history.',createdAt:Date.UTC(2029,10,2),status:'declined',requestId:'older-extension-request-0001'},
              {_id:'history-older-date',kind:'dates',detail:'Older date change remains in history.',createdAt:Date.UTC(2029,9,2),status:'declined',requestId:'older-date-request-0001'},
              {_id:'history-older-cancel',kind:'cancel',detail:'Older cancellation remains in history.',createdAt:Date.UTC(2029,8,2),status:'declined',requestId:'older-cancel-request-0001'},
            ]:dateChange?[{_id:'request-approved-date',kind:'dates',detail:'Move all rental dates by one day.',createdAt:Date.UTC(2029,11,29),status:'approved',requestId:'approved-date-request-0001',requestedStart:Date.UTC(2030,0,3),requestedEnd:Date.UTC(2030,0,5),requestedSnapshot:'synthetic-snapshot',decisionNote:'Availability checked.'}]
              :cancellation?[{_id:'request-approved-cancel',kind:'cancel',detail:'Please cancel the rental.',createdAt:Date.UTC(2029,11,29),status:'approved',requestId:'approved-cancel-request-0001',decisionNote:'Cancellation accepted.'}]:[];
            return {results,status:'Exhausted',loadMore:()=>{}};
          }
          if(ref==='rentalPriceState.adminHistory'&&args!=='skip')window.__queryCalls.push({ref,args});
          if(args==='skip'||ref==='adminNotifications.unreadPage'||ref==='catalog.adminListListings'||ref==='rentalPriceState.adminHistory')return {results:[],status:'Exhausted',loadMore:()=>{}};
          window.__lastDirectoryArgs=args;const search=String(args?.search??'').toLocaleLowerCase('en-GB');const page=window.__accounts.filter(account=>!search||\`${'${account.name} ${account.email}'}\`.toLocaleLowerCase('en-GB').includes(search));return {results:page,status:'Exhausted',loadMore:()=>{}};
        };
        const mutate=ref=>async args=>{
          if(ref!=='chatAttachments.availability')window.__mutationCalls.push({ref,args});
          if(ref==='rentalChat.setHandler'&&location.search.includes('handoff-retry=1')){
            if(window.__mutationCalls.filter(call=>call.ref===ref).length===1){
              if(location.search.includes('response-lost=1'))window.__handoffTeamHandling=!args.gaffer;
              throw Error('[CONVEX M(rentalChat:setHandler)] Server Error Called by client');
            }
            window.__handoffTeamHandling=!args.gaffer;
          }
          if(ref==='gaffer.ownerDrafts'&&location.search.includes('draft-suggestion=1')){
            if(window.__mutationCalls.filter(call=>call.ref===ref).length===1)throw Error('[CONVEX A(gaffer:ownerDrafts)] Server Error Called by client');
            return {messageId:'email-chat-fixture',drafts:[{label:'Follow up',text:'When do you need the kit?'}]};
          }
          if(ref==='checkoutCarts.adminShare'&&location.search.includes('kit-modal=1'))return new Promise(resolve=>{window.__finishKitShare=()=>resolve({url:'/cart/quote/synthetic-kit',chatSent:true,emailSent:null})});
          if(window.__failRetentionAction===ref){window.__failRetentionAction=null;throw new Error('Synthetic provider failure');}
          if(ref==='emailInbox.sendChatOwnerReply'&&location.search.includes('cross-email=1')&&!args.separateFromChatRequestId)throw Object.assign(new Error('Cross-channel review'),{data:{code:'OWNER_CROSS_CHANNEL_REVIEW',channel:'chat',requestId:'chat-request-fixture'}});
          if(ref==='rentalChat.beginSendAttempt'&&location.search.includes('owner-card-read=stale'))throw Object.assign(new Error('Action changed'),{data:{code:'RENTER_ACTION_UNAVAILABLE'}});
          if(ref==='rentalChat.reconcileScopeSendAttempt'&&location.search.includes('owner-card-read=reconcile')){window.__recoveredCard=true;return {state:'sent'};}
          if(ref==='rentalChat.sendOwner'&&location.search.includes('owner-card-read=conflict'))return {ok:true};
          if(ref==='rentalChat.sendOwner'&&location.search.includes('owner-card-read=unconfirmed'))return {ok:false};
          if(ref==='rentalChat.beginSendAttempt'&&location.search.includes('owner-card-read=unconfirmed'))return {state:'pending',requestId:args.proposedRequestId};
          if(ref==='rentalChat.beginSendAttempt'&&location.search.includes('admin-text-unconfirmed=1'))return {state:'pending',requestId:args.proposedRequestId};
          if(ref==='rentalChat.sendOwner'&&location.search.includes('admin-text-unconfirmed=1'))return {ok:false};
          if(ref==='rentalChat.sendOwner'&&location.search.includes('cross-direct=1'))return {ok:true};
          if(ref==='rentalChat.beginSendAttempt'&&location.search.includes('cross-direct=1')){if(!args.separateFromEmailMessageId)throw Object.assign(new Error('Cross-channel review'),{data:{code:'OWNER_CROSS_CHANNEL_REVIEW',channel:'email',messageId:'email-outbox-fixture'}});return {state:'pending',requestId:args.proposedRequestId};}
          if(ref==='accountCredits.grantAdmin'&&window.__stallCreditGrant){
            window.__stallCreditGrant=false;
            return new Promise(resolve=>{window.__finishStalledCreditGrant=resolve;});
          }
          if(ref==='accountCredits.grantAdmin'&&window.__creditResponse){if(location.search.includes('credit-ledger-updated=1'))window.__itemCreditReceipt={requestId:args.requestId,creditId:'fixture-item-credit',amount:args.amount};return window.__creditResponse;}
          if(ref==='checkout.registerRentalRefund'&&location.search.includes('card-refund-stall=registration')){
            return new Promise(resolve=>{window.__finishRefundRegistration=resolve;});
          }
          if(ref==='checkout.retryAdminCancellation'&&location.search.includes('admin-cancellation-stall=1')){
            return new Promise(resolve=>{window.__finishAdminCancellation=resolve;});
          }
          if(ref==='checkout.cancelByAdmin'&&location.search.includes('admin-cancellation-start-stall=1')){
            if(!window.__finishInitialCancellation)return new Promise(resolve=>{window.__finishInitialCancellation=resolve;});
            return {ok:true,status:'succeeded'};
          }
          if(ref==='checkout.registerRentalRefund'&&location.search.includes('card-refund-stall=provider')){
            window.__pendingRefundReceipt={requestId:args.requestId,status:'pending',amountPence:args.amountPence,reason:args.reason,refundReceipts:[]};
          }
          if(ref==='checkout.refundRental'&&location.search.includes('card-refund-stall=provider')&&!window.__finishProviderRefund){
            return new Promise(resolve=>{window.__finishProviderRefund=resolve;});
          }
          if(ref==='checkout.registerRentalRefund')return {status:'prepared',amountPence:args.amountPence};
          if(ref==='emailInbox.sendChatOwnerReply'&&location.search.includes('email-duplicate=1'))return args.forceRepeat?{ok:true}:{ok:false,alreadySent:true};
          if(ref==='emailInbox.sendChatOwnerReply'&&location.search.includes('email-send-uncertain=1'))return {ok:false,uncertain:true};
          if(ref==='emailInbox.sendRentalOwnerEmail'&&location.search.includes('owner-send-email=1')){
            if(window.__pendingDirectChatRequest&&!args.separateFromChatRequestId)throw {data:{code:'OWNER_CROSS_CHANNEL_REVIEW',channel:'chat',requestId:'pending-chat-fixture-request'}};
            if(window.__syntheticRecipientChanged)return {ok:false,recipientChanged:true};
            if(window.__syntheticRentalEmailError)throw Error('[CONVEX A(emailInbox:sendRentalOwnerEmail)] [Request ID: fixture-id] Server Error Called by client');
            if(window.__syntheticRentalEmailRejected)return {ok:false,retryable:true,emailThreadId:'email-rejected-attempt'};
            if(window.__syntheticRentalEmailUncertain)return {ok:false,uncertain:true,emailThreadId:'email-uncertain-attempt'};
            if(window.__deferRentalEmailReceipt)return new Promise(resolve=>{window.__finishRentalEmailReceipt=()=>resolve({ok:true,emailThreadId:'email-previous-draft'})});
            if(window.__syntheticRentalEmailReplayed)return {ok:true,duplicate:true,emailThreadId:'email-replayed-attempt'};
            return {ok:true,emailThreadId:'email-just-sent'};
          }
          if(ref==='caseIdentity.retryBackfill')return new Promise(resolve=>{window.__resolveCaseRetry=resolve});
          if(ref==='accountAdmin.setStarred'&&window.__deferStar)return new Promise((resolve,reject)=>{window.__rejectStar=reject});
          if(ref==='accountAdmin.addNote'&&window.__noteFail)throw Error('Simulated uncertain response');
          if(ref==='accountAdmin.addNote'&&window.__deferNote)return new Promise(resolve=>{window.__resolveNote=resolve});
          if(ref==='accountAdmin.setStarred'&&window.__failStar)throw Error('Simulated failure');
          if(ref==='emailInbox.markRead'&&window.__raceEmailRead){
            window.__emailReadAttempts=(window.__emailReadAttempts??0)+1;
            if(window.__emailReadAttempts===1)return {ok:true,stale:true};
            window.__inboxEmailThread={...window.__inboxEmailThread,unreadOwner:0};
            window.__refreshEmailFixture?.();
            return {ok:true,stale:false};
          }
          if(ref==='emailInbox.sendOwnerReply'){
            window.__emailReplyAttempts=[...(window.__emailReplyAttempts??[]),args];
            if(window.__rejectEmailReply)throw Error('[CONVEX A(emailInbox:sendOwnerReply)] [Request ID: test-invalid] Server Error Called by client');
            if(window.__repeatEmailReply)return {ok:false,alreadySent:true};
            if(window.__deferEmailReply)return new Promise(resolve=>{window.__finishEmailReply=()=>resolve({ok:true})});
            return {ok:true};
          }
          if(ref==='didit.refreshProgress'&&window.__rejectDiditRefresh||ref==='accountCredits.grantAdmin'&&window.__creditFail)throw Error('Simulated uncertain response');
          if(ref==='adminGaffer.answer'&&args.question==='Approve the extension request')return {answer:'Review this extension.',controlIds:[],extensionReviewTarget:'e'.repeat(64),checkedAt:Date.now()};
          if(ref==='adminGaffer.answer')return {answer:'Open the requested control.',controlIds:[args.question==='refund'?'refund':args.question==='request an additional rental payment'?'price-adjustment':args.question==='Open the pickup correction form'?'pickup-correction':args.question==='Open the equipment change form'?'swap':args.question==='Why is pickup blocked?'?'pickup-stock-review':'record-pickup'],checkedAt:Date.now()};
          if(ref==='securityCharges.submitClaim'&&location.search.includes('billing-children=1')){
            window.__chargeCreated={id:'security-charge-synthetic-legacy',bookingId:args.bookingId,kind:args.kind,claimBasis:args.claimBasis??null,amount:args.amount,reason:args.reason,state:'uncertain',paid:0,createdAt:Date.now(),noticeAt:Date.now(),collectAfter:Date.now()-1000,disputeReason:null,disputeResolution:null,disputeResolvedAt:null,refunded:0,refundStatus:null,refundReason:null,error:null};
            return {id:'security-charge-synthetic-legacy',status:'uncertain'};
          }
          if(ref==='rentalDelivery.createQuote'){
            const quote={_id:'delivery-quote-'+args.bookingId,bookingId:args.bookingId,deliveryLegs:args.deliveryLegs,amountPence:8750,status:'awaiting_acceptance'};
            window.__deliveryQuotes=[...(window.__deliveryQuotes??[]),quote];
            return {quoteId:quote._id,amountPence:quote.amountPence};
          }
          if(ref==='rentalRequests.resolveActiveReplacement')return {messageId:'replacement-outcome-fixture'};
          if(ref==='rentalRequests.requestActiveReplacement'){
            if(window.__mutationCalls.filter(call=>call.ref===ref).length===1)throw Error('[CONVEX M(rentalRequests:requestActiveReplacement)] [Request ID: replacement-fixture] Server Error Called by client');
            return {messageId:'replacement-enquiry-fixture'};
          }
          if(ref==='rentalRequests.submit'&&location.search.includes('request-retry=1'))return new Promise((resolve,reject)=>{
            window.__finishRentalRequest=failed=>failed?reject(Error('Failed to fetch')):resolve({ok:true,messageId:'requested-fixture'});
          });
          if(ref==='rentalRequests.submit')return {ok:true,messageId:'requested-fixture'};
          if(ref==='rentalExtensions.request')return {ok:true,requestId:'requested-extension-fixture'};
          if(ref==='rentalDelivery.recoverQuotePayment')return {status:'needs_review'};
          if(ref==='rentalAdditions.start'&&location.search.includes('equipment-enquiry=1'))return {id:'prepared-enquiry-quote',awaitingAcceptance:true,url:''};
          if(ref==='rentalAdditions.recoverPayment')return {status:'needs_review'};
          if(ref==='securityCharges.refresh'){
            if(window.__chargeCreated)Object.assign(window.__chargeCreated,{state:'paid',paid:window.__chargeCreated.amount,refunded:0});
            return {status:'paid'};
          }
          return ref==='chatAttachments.availability'?true:ref==='checkout.adminBillingPortal'?{url:'https://billing.stripe.com/p/session/fixture'}:ref==='checkout.adminRefreshMembership'?{status:'active'}:ref==='checkout.adminRetryMembershipInvoice'?{state:'resolved'}:ref==='checkout.adminInspectMembershipInvoice'?{invoice:{id:'in_synthetic',status:'paid',billingReason:'subscription_cycle',amountPaidPence:4900,currency:'gbp',createdAt:Date.UTC(2030,0,1)},receipt:{hasHistoricalPrice:true,creditPence:4900,bonusPence:0,revokedPence:500,paidMembershipPence:4900,createdAt:Date.UTC(2030,0,1)}}:ref==='checkout.refundRental'?(()=>{window.__pendingRefundReceipt={requestId:args.requestId,status:'pending',amountPence:1500,reason:args.reason,refundReceipts:[{paymentIntentId:'pi_synthetic',amountPence:1500,attemptedAt:Date.now(),approvalRequestId:'apreq_synthetic',approvalUrl:'https://dashboard.stripe.com/settings/approvals/requests/apreq_synthetic',status:'awaiting_approval'}]};return {amount:15,status:'awaiting_approval',approvalUrl:window.__pendingRefundReceipt.refundReceipts[0].approvalUrl};})():ref==='didit.refreshProgress'?{status:'unchanged'}:ref==='accountCredits.grantAdmin'?{creditId:'fixture-credit-record',amount:args.amount,expiresAt:Date.UTC(2030,1,1),replayed:false}:{ok:true};
        };
        const actionCache=new Map();
        export const useAction=ref=>{if(!actionCache.has(ref))actionCache.set(ref,mutate(ref));return actionCache.get(ref)},useMutation=ref=>ref==='emailInbox.markRead'?useAction(ref):mutate(ref),useConvex=()=>({query:async(ref,args)=>ref==='emailInbox.adminThread'?emailThreadResponse(args):null});
      ` };
      if (args.path === "@cvx/_generated/api") return { loader: "js", contents: `export const api=new Proxy({},{get:(_,group)=>new Proxy({},{get:(_,name)=>String(group)+'.'+String(name)})});` };
      const mockComponents = `
        import React from 'react';
        export function AccountDocuments({onBack}){return <section><button onClick={onBack}>Back from documents</button></section>}
        export function AccountDocumentSummary({verified}){return <p>{verified?'Verification passed':'Verification pending'}</p>}
        export function SmartImage({className='',alt='',src}){return <img className={className} alt={alt||'Renter image'} src={src??''} data-image-source={src??''} />}
        export function AccountCreditPanel(){return <section>Existing credit controls</section>}
        export function CustomerInvite(){return <button type="button">Add customer</button>}
        export function AdminInvoiceLibrary(){return <section>Existing invoices</section>}
        export function RentalAdditionApproval(){return null}
        export function RentalAdditionApprovalCard(){return null}
        export function useRentalAdditionRead(){return {}}
        export function RentalExtensionPanel(){return null}
        export function SavedCardCharges(){return null}
        export function BookingReview(){return null}
        export function RentalVerificationSummary(){return null}
        export function RentalDeliveryQuoteApproval(){return null}
        export function accountSignInRecoveryCopy(delivery){return delivery==='unavailable'?'We couldn’t start sign-in email delivery just now. Nothing has been changed. Please try again later or contact the team.':'If an account uses this email, we’ll send a private sign-in link. Check your spam folder too. If it doesn’t arrive or has expired, contact the team before requesting another link.'}
        export function ChatAvatar({sender,name,photo}){return <span data-avatar-sender={sender} data-avatar-name={name??''} data-avatar-photo={photo??''} className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-violet-300/15 text-xs font-semibold text-violet-200" aria-hidden="true">{sender==='owner'?'DB':name?.trim()[0]?.toUpperCase() ?? 'R'}</span>}
        export function GafferIcon(){return <span aria-hidden="true" />}
      `;
      return { loader: "jsx", resolveDir: root, contents: mockComponents };
    });
  },
};

(async () => {
  const imageBundle = await esbuild.build({ entryPoints: [path.join(root, "convex/lib/catalogImages.ts")], bundle: true, write: false, platform: "node", format: "cjs" });
  const imageModule = { exports: {} };
  new Function("module", "exports", imageBundle.outputFiles[0].text)(imageModule, imageModule.exports);
  assert.deepEqual(imageModule.exports.listingRentalImages({ reviewedImageUrls: ["https://cdn.example.invalid/listing-hero.jpg"], r2Images: ["https://cdn.example.invalid/listing-backup.jpg"], sourceImages: ["https://cdn.example.invalid/stale-source-variant.jpg", "//invalid.example/image.jpg", "/gear/lens.svg"], gallery: ["https://cdn.example.invalid/old-gallery.jpg"] }), ["https://cdn.example.invalid/listing-hero.jpg", "https://cdn.example.invalid/listing-backup.jpg"], "Rental cards use the exact listing's reviewed real photo and safe image fallback, never a stale source variant, unsafe URL or SVG drawing");
  assert.deepEqual(imageModule.exports.listingRentalImages({ reviewedImageUrls: [], r2Images: ["https://cdn.example.invalid/hidden-r2.jpg"], sourceImages: ["https://cdn.example.invalid/hidden-source.jpg"], gallery: ["/images/catalog.jpg"] }), [], "An explicitly cleared public gallery never leaks stale or unrelated image variants into a rental");
  const imageSources = imageModule.exports.listingImages({ r2Images: ["https://cdn.example.invalid/r2.jpg"], sourceImages: ["https://cdn.example.invalid/source.jpg", "//invalid.example/image.jpg"], gallery: ["https://cdn.example.invalid/source.jpg", "/images/catalog.jpg"] });
  assert.deepEqual(imageSources, ["https://cdn.example.invalid/r2.jpg", "https://cdn.example.invalid/source.jpg", "/images/catalog.jpg"], "A listing without an explicit reviewed-image override keeps safe migrated and gallery fallbacks without duplicates");
  assert.deepEqual(imageModule.exports.listingImages({ reviewedImageUrls: ["https://cdn.example.invalid/reviewed.jpg"], r2Images: ["https://cdn.example.invalid/r2.jpg"] }), ["https://cdn.example.invalid/reviewed.jpg", "https://cdn.example.invalid/r2.jpg"], "Reviewed photos remain preferred while valid fallback photos remain available");
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-customer-workspace-"));
  const bundle = await esbuild.build({ stdin: { contents: source, resolveDir: root, loader: "tsx" }, bundle: true, write: false, outdir: path.join(directory, "out"), platform: "browser", format: "iife", jsx: "automatic", loader: { ".css": "local-css" }, define: { "process.env.NODE_ENV": '"production"', "process.env.NEXT_PUBLIC_CONVEX_URL": '"https://fixture.convex.cloud"', "process.env.NEXT_PUBLIC_CONVEX_SITE_URL": '"."', "process.env": "{}" }, plugins: [mocks] });
  const globalCss = await postcss([require("@tailwindcss/postcss")()]).process(fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8"), { from: path.join(root, "src/app/globals.css") });
  const css = `${globalCss.css}\n${bundle.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? ""}`;
  const script = bundle.outputFiles.find(file => file.path.endsWith(".js"))?.text;
  assert(script, "The real AccountAdmin component bundles");
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body style="margin:0;background:#111;color:#eee"><main id="root"></main><script>window.__errors=[];window.addEventListener('error',event=>window.__errors.push(event.error?.stack||event.message));window.__accounts=${JSON.stringify(accounts)};window.__details=${JSON.stringify(Object.fromEntries(accounts.map(account=>[account.id,detail(account.id)])))};if(location.search.includes('access-check=1')){const jordan=window.__accounts.find(account=>account.id==='account-jordan');jordan.override='pro';jordan.encoreOverride='2';jordan.encoreLevel=2;jordan.earnedEncoreLevel=1;jordan.visualTier='subscriber';}window.__rentalTargets=[];window.__queryCalls=[];window.__mutationCalls=[];window.__invoiceFetchCalls=[];window.__invoicePdfAttempts=0;window.__chargeCreated=null;window.__deliveryQuotes=[];window.__deliveryUnverified=false;const originalFetch=window.fetch.bind(window);window.fetch=async(input,init={})=>{const url=String(input);if(location.search.includes('billing-children=1')&&url.startsWith('/api/invoice/')){window.__invoicePdfAttempts++;window.__invoiceFetchCalls.push({url,authorization:new Headers(init.headers??{}).get('authorization')??new Headers(init.headers??{}).get('Authorization')});if(window.__invoicePdfAttempts===1)return new Response('Synthetic invoice service outage',{status:503,headers:{'content-type':'text/plain'}});return new Response(new Blob(['%PDF-1.4 synthetic invoice'],{type:'application/pdf'}),{status:200,headers:{'content-type':'application/pdf'}});}return originalFetch(input,init);};</script><script src="/bundle.js"></script></body></html>`;
  const documentRequests = [];
  const server = http.createServer((request, response) => {
    response.setHeader("Cache-Control", "no-store");
    if (request.url === "/admin-verification-document" && request.method === "POST") {
      let body = "";
      request.on("data", chunk => { body += chunk; });
      request.on("end", () => {
        let documentId;
        try { documentId = JSON.parse(body)?.documentId; } catch {}
        documentRequests.push(documentId);
        const allowed = request.headers.authorization === "Bearer synthetic-admin" && documentId === "synthetic-id-front";
        setTimeout(() => {
          response.writeHead(allowed ? 200 : 403, { "Content-Type": allowed ? "image/png" : "text/plain" });
          response.end(allowed ? fs.readFileSync(path.join(root, "public/db-cinema-aperture-blue.png")) : "Forbidden");
        }, 330);
      });
      return;
    }
    if (request.url === "/site-fonts.css") { response.writeHead(200, { "Content-Type": "text/css" }); return response.end(fs.readFileSync(path.join(root, "src/app/fonts.css"))); }
    if (/^\/fonts\/[\w.-]+\.woff2$/.test(request.url)) { response.writeHead(200, { "Content-Type": "font/woff2" }); return response.end(fs.readFileSync(path.join(root, "public", request.url))); }
    if (request.url === "/admin-private-portrait" && request.method === "POST") { response.writeHead(request.headers.authorization === "Bearer synthetic-admin" ? 200 : 403, { "Content-Type": "image/svg+xml" }); response.end(syntheticAvatarSvg); return; }
    const listingPhotos = path.join(__dirname, "fixtures/listing-photos");
    const files = { "/": ["text/html", html], "/style.css": ["text/css", css], "/bundle.js": ["text/javascript", script], "/synthetic-avatar.png": ["image/png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64")], "/db-cinema-aperture-blue.png": ["image/png", fs.readFileSync(path.join(root, "public/db-cinema-aperture-blue.png"))], "/arri-deconstruct-poster.jpg": ["image/jpeg", fs.readFileSync(path.join(root, "public/arri-deconstruct-poster.jpg"))], "/fixture-fx3.webp": ["image/webp", fs.readFileSync(path.join(root, "public/images/home/ready-to-shoot-kit-20261028.webp"))], "/fixture-2470.webp": ["image/webp", fs.readFileSync(path.join(root, "public/images/home/maintained-cinema-gear-20261028.webp"))], [cameraListingPhoto]: ["image/jpeg", fs.readFileSync(path.join(listingPhotos, "sony-fx3-16-35mm-kit.jpg"))], [lensListingPhoto]: ["image/jpeg", fs.readFileSync(path.join(listingPhotos, "sony-24-70mm-lens.jpg"))], [fx6ListingPhoto]: ["image/jpeg", fs.readFileSync(path.join(listingPhotos, "sony-fx6-alternative.jpg"))] };
    files["/synthetic-avatar.svg"] = ["image/svg+xml", syntheticAvatarSvg];
    const item = files[new URL(request.url, "http://localhost").pathname]; response.writeHead(item ? 200 : 404, { "Content-Type": item?.[0] ?? "text/plain" }); response.end(item?.[1] ?? "Not found");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = path.join(directory, "chrome-profile");
  const debuggingPort = process.env.CHROME_DEBUG_PORT || "0";
  const attachedBrowser = !!process.env.DBC_CDP_URL;
  const chrome = attachedBrowser ? null : (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: process.env.CHROME_BIN || "/opt/google/chrome/chrome", debuggingPort: debuggingPort })).chrome;
  let client;
  try {
    let port = process.env.CHROME_DEBUG_PORT || (attachedBrowser ? new URL(process.env.DBC_CDP_URL).port : undefined); for (let attempt = 0; !port && attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port, "A headless Chrome endpoint is available for the isolated UI fixture"); if (!attachedBrowser) process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect(); await client.cmd("Page.enable"); await client.cmd("Runtime.enable");
    const verifyProfileDrawerKeyboard = async (width, capture = false) => {
      const opener = '[data-testid="admin-customer-profile-toggle"]';
      const closer = '[aria-label="Close customer profile"]';
      const focused = selector => client.evaluate(`document.activeElement?.matches(${JSON.stringify(selector)}) ?? false`);
      const press = async key => {
        if (process.env.DBC_PROFILE_FRAME_BEFORE_COMMIT === "1") await client.evaluate(`window.__originalProfileFrame=window.requestAnimationFrame;window.requestAnimationFrame=callback=>{callback(performance.now());return 0}`);
        await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode: key === "Enter" ? 13 : 27, ...(key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}) });
        await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key, code: key });
        if (process.env.DBC_PROFILE_FRAME_BEFORE_COMMIT === "1") await client.evaluate(`window.requestAnimationFrame=window.__originalProfileFrame`);
      };
      const readConversation = () => client.evaluate(`document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope')`);
      const conversation = await readConversation();
      assert(conversation, `A customer conversation is selected at ${width}px`);
      await client.evaluate(`document.querySelector(${JSON.stringify(opener)}).focus()`);
      await waitForBrowserState(() => focused(opener), Boolean, `The toolbar button can receive focus at ${width}px`);
      for (const dismiss of ["Escape", "Enter"]) {
        await press("Enter");
        await waitForBrowserState(() => focused(closer), Boolean, `focus enters the account drawer at ${width}px`);
        assert(await client.evaluate(`(() => {
          const button = document.activeElement.getBoundingClientRect();
          const rail = document.querySelector('[data-testid="admin-account-action-rail"]').getBoundingClientRect();
          return button.width >= 44 && button.height >= 44 && button.top >= rail.top + 4 && button.right <= rail.right - 4;
        })()`), `Close and its focus ring fit inside the profile pane at ${width}px`);
        if (capture && dismiss === "Escape") {
          const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
          fs.writeFileSync(`/tmp/dbc-profile-keyboard-${width}.png`, Buffer.from(screenshot.data, "base64"));
          if (width <= 1350) {
            const targets = await client.evaluate(`(() => {
              const close = document.activeElement;
              const call = document.querySelector('[data-testid="admin-profile-call"]');
              const closeRect = close.getBoundingClientRect();
              const callRect = call?.getBoundingClientRect();
              if (!callRect?.width || !callRect.height) return null;
              const hit = (element, x, y) => element.contains(document.elementFromPoint(x, y));
              return {
                gap: closeRect.left - callRect.right,
                callHit: hit(call, callRect.right - 2, callRect.top + callRect.height / 2),
                closeHit: hit(close, closeRect.left + 2, closeRect.top + closeRect.height / 2),
              };
            })()`);
            assert(targets && targets.gap >= 6 && targets.callHit && targets.closeHit,
              `Call and Close have distinct hit targets at ${width}px: ${JSON.stringify(targets)}`);
          }
        }
        await press(dismiss);
        await waitForBrowserState(() => focused(opener), Boolean, `focus returns after ${dismiss} at ${width}px`);
        assert.equal(await client.evaluate(`document.activeElement.getAttribute('aria-expanded')`), "false");
        assert.equal(await readConversation(), conversation, `Closing preserves the selected conversation at ${width}px`);
      }
    };
    const checkAdminControlCatalogue = async () => {
      // These controls need a confirmed rental or an existing account. Provider
      // recovery controls are conditional on evidence and are covered separately.
      const cases = [
        ["refund", "rental-action-refund", "expanded"],
        ["dates", "rental-action-reschedule", "expanded"],
        ["pickup", "rental-action-pickup-time", "expanded"],
        ["return-time", "rental-action-return-time", "expanded"],
        ["add-item", "rental-action-add-item", "expanded"],
        ["cancel", "rental-action-cancel", "expanded"],
        ["delivery", "admin-delivery-panel", "focus"],
        ["extension", "rental-extension-panel", "focus"],
        ["price-adjustment", "rental-price-adjustment-tools", "focus"],
        ["swap", "admin-equipment-change", "focus"],
        ["review-request", "admin-review-request", "focus"],
        ["internal-case", "admin-rental-case", "focus"],
        ["case-history", "admin-return-inspection-history", "focus"],
        ["customer-requests", "rental-customer-requests", "focus"],
        ["checkout-payment-status", "rental-checkout-payment-status", "focus"],
        ["rental-refund-status", "rental-financial-summary", "focus"],
        ["invoices", "admin-billing-view-invoices", "profile"],
        ["credits", "admin-billing-view-credits", "profile"],
        ["credit-history", "account-credit-history", "profile-focus"],
        ["membership-access", "admin-account-level", "profile-focus"],
        ["subscription-billing", "admin-membership-plan", "profile-focus"],
        ["retention-history", "verification-retention-history", "profile-focus"],
        ["notes", "admin-safety-view-notes", "profile"],
        ["restriction", "admin-safety-view-restriction", "profile"],
      ];
      for (const width of (process.env.DBC_ADMIN_CONTROL_WIDTH ? [Number(process.env.DBC_ADMIN_CONTROL_WIDTH)] : [320, 390, 1280, 1440])) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        for (const [id, target, kind] of cases.filter(([id]) => !process.env.DBC_ADMIN_CONTROL_ID || process.env.DBC_ADMIN_CONTROL_ID.split(",").includes(id))) {
          const visit = `http://127.0.0.1:${server.address().port}/?control-catalogue=${width}-${id}${id === "retention-history" ? "&retention-review=1" : ""}`;
          await client.cmd("Page.navigate", { url: visit });
          await waitForBrowserState(() => client.evaluate(`({url:location.href,ready:!!document.querySelector('[data-testid="admin-account-row"]')})`), value => value.url === visit && value.ready, "fresh customer directory");
          await client.evaluate(`document.querySelector('[data-testid="admin-account-row"]').click()`);
          const search = `document.querySelector('[data-testid="admin-control-search"]')`;
          await waitForBrowserState(() => client.evaluate(`!!${search}?.getClientRects().length&&!!document.querySelector('[data-conversation-scope]')`), Boolean, "selected customer and search");
          await client.evaluate(`(()=>{const thread=[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3'));if(!thread)throw Error('Missing rental thread');thread.click();})()`);
          await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-conversation-scope]')?.dataset.conversationScope`), value => value === "rental:booking-camera", "selected rental conversation");
          if (width < 600) await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Chat'))?.click()`);
          const label = await client.evaluate(`window.__adminControlCatalogue.find(control=>control.id===${JSON.stringify(id)})?.label`);
          assert(label, `Control ${id} is in the actual search catalogue`);
          await client.evaluate(`(()=>{const input=${search};input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(label)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
          const option = `[data-testid="admin-control-${id}"]`;
          await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(option)})`), Boolean, `${id} search result at ${width}px`);
          await client.evaluate(`document.querySelector(${JSON.stringify(option)}).click()`);
          const state = await waitForBrowserState(() => client.evaluate(`(()=>{
            const rail=document.querySelector('[data-testid="admin-account-action-rail"]');
            if(!rail)return {missingRail:true,nav:[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].map(b=>[b.textContent,b.getAttribute('aria-pressed')]),search:!!document.querySelector('[data-testid="admin-control-search"]'),text:document.body.innerText.slice(0,500),errors:window.__errors};
            const targets=[...rail.querySelectorAll('[data-testid="${target}"]')];
            const node=targets[0], focus=document.activeElement, box=rail.getBoundingClientRect();
            const rect=(${JSON.stringify(kind)}==='focus'?focus:node)?.getBoundingClientRect();
            return {count:targets.length,expanded:node?.getAttribute('aria-expanded'),pressed:node?.getAttribute('aria-pressed'),open:node instanceof HTMLDetailsElement?node.open:null,
              focused:!!node&&(node===focus||node.contains(focus)),visible:!!node?.getClientRects().length,ancestorsOpen:!node||!node.parentElement?.closest('details:not([open])'),
              fits:!!rect&&rect.width>0&&rect.left>=box.left-1&&rect.right<=box.right+1,
              geometry:{rail:[box.left,box.right],focus:[rect?.left,rect?.right],target:node?.getBoundingClientRect().toJSON()},
              missing:node?undefined:rail.innerText.slice(-2500),
              pageFits:document.documentElement.scrollWidth<=innerWidth+1,
              booking:rail.querySelector('[data-testid="admin-managed-rental-select"]')?.value,
              chat:document.querySelector('[data-conversation-scope]')?.dataset.conversationScope,
              writes:window.__mutationCalls.filter(call=>!['rentalChat.markRead','didit.refreshProgress'].includes(call.ref)).length};
          })()`), value => value.count === 1 && value.visible && value.ancestorsOpen && (kind === "expanded" ? value.expanded === "true" : kind === "profile" ? value.pressed === "true" : value.focused && value.open !== false), `${id} destination at ${width}px`);
          assert(state.fits && state.pageFits, `${width}px ${id}: ${JSON.stringify(state)}`);
          assert.equal(state.chat, "rental:booking-camera", `${id} preserves the selected conversation`);
          if (!kind.startsWith("profile")) assert.equal(state.booking, "booking-camera", `${id} targets the selected rental`);
          assert.equal(state.writes, 0, `${id} navigation does not change data`);
        }
      }
      console.log("PASS admin control catalogue destinations, selected rental scope and responsive bounds at 320/390/1280/1440px.");
    };
    if (process.env.DBC_ADMIN_CONTROL_CATALOGUE_ONLY === "1") {
      await checkAdminControlCatalogue();
      return;
    }
    if (process.env.DBC_DIRECTORY_VERIFICATION_FILTER_ONLY === "1") {
      for (const [width, height] of [[320, 568], [390, 740], [1280, 900]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-account-row"]')`), Boolean, "the customer directory");
        const result = await client.evaluate(`(()=>{
          const toggle=document.querySelector('[data-testid="account-mobile-filter-toggle"]');
          if (toggle.getClientRects().length) toggle.click();
          const actions=document.querySelector('[data-testid="admin-account-filter-actions"]');
          const summary=actions.querySelector('summary');
          summary.click();
          const select=actions.querySelector('select');
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'verified');
          select.dispatchEvent(new Event('change',{bubbles:true}));
          return select.value;
        })()`);
        assert.equal(result,'verified');
        const measurements = await client.evaluate(`(()=>{
          const actions=document.querySelector('[data-testid="admin-account-filter-actions"]');
          const directory=actions.closest('[data-testid="admin-customer-directory"]');
          const status=actions.querySelector('summary').getBoundingClientRect();
          const select=actions.querySelector('select').getBoundingClientRect();
          const clear=actions.querySelector('button').getBoundingClientRect();
          const pane=directory.getBoundingClientRect();
          return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,
            selectFits:select.left>=pane.left&&select.right<=pane.right,
            fieldUnderLabel:select.top>=status.bottom&&Math.abs(select.left-status.left)<=2,
            labelFits:status.width>=94,
            clearFits:clear.left>=pane.left&&clear.right<=pane.right,
            count:document.querySelector('[data-testid="account-mobile-filter-toggle"]').innerText};
        })()`);
        fs.writeFileSync(`/tmp/dbc-directory-verification-filter-${process.env.DBC_DIRECTORY_FILTER_CAPTURE || 'after'}-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(measurements.width===measurements.scrollWidth&&measurements.selectFits&&measurements.fieldUnderLabel&&measurements.labelFits&&measurements.clearFits, JSON.stringify(measurements));
        if (width<600) assert.match(measurements.count,/1 active/);
        await client.evaluate(`document.querySelector('[data-testid="admin-account-filter-actions"] button').click()`);
        await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="admin-account-filter-actions"] select').value`), value => value === 'all', 'Clear filters resets Verification status');
        assert.equal(await client.evaluate(`window.__mutationCalls.length`),0);
      }
      console.log("PASS customer directory verification filter at compact phone, regular phone and desktop widths");
      return;
    }
    if (process.env.DBC_CUSTOMER_PROFILE_SEARCH_FOCUS_ONLY === "1") {
      for (const width of [320, 1280, 1500]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 320 });
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-account-row"]')`), Boolean, "customer directory");
        await client.evaluate(`document.querySelector('[data-testid="admin-account-row"]').click()`);
        const search = `document.querySelector('[data-testid="admin-control-search"]')`;
        await waitForBrowserState(() => client.evaluate(`!!${search}?.getClientRects().length&&!!document.querySelector('[data-conversation-scope]')`), Boolean, "customer conversation and search");
        const chat = await client.evaluate(`document.querySelector('[data-conversation-scope]').dataset.conversationScope`);
        for (const [query, control, expected] of [["invoices","invoices","admin-billing-view-invoices"],["customer notes","notes","admin-safety-view-notes"]]) {
          await client.evaluate(`(()=>{const input=${search};input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(query)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
          await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="admin-control-${control}"]')?.getAttribute('aria-selected')==='true'`), Boolean, "matching keyboard option");
          await client.cmd("Input.dispatchKeyEvent", { type:"keyDown", key:"Enter", code:"Enter", windowsVirtualKeyCode:13, text:"\r", unmodifiedText:"\r" });
          await client.cmd("Input.dispatchKeyEvent", { type:"keyUp", key:"Enter", code:"Enter", windowsVirtualKeyCode:13 });
          await waitForBrowserState(() => client.evaluate(`document.activeElement?.dataset.testid===${JSON.stringify(expected)}`), Boolean, `focus moves to the requested existing control at ${width}px`);
          const target = await client.evaluate(`(()=>{const node=document.activeElement,box=node.getBoundingClientRect();return {pressed:node.getAttribute('aria-pressed'),fits:box.left>=0&&box.right<=innerWidth,chat:document.querySelector('[data-conversation-scope]').dataset.conversationScope};})()`);
          assert.deepEqual(target,{pressed:'true',fits:true,chat},'Opening profile controls preserves the current chat');
          if (control === "invoices") fs.writeFileSync(`/tmp/dbc-profile-search-focus-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          if (width < 1440) {
            // Exercise a frame callback arriving before the close state commits.
            await client.evaluate(`window.__originalProfileFrame=window.requestAnimationFrame;window.requestAnimationFrame=callback=>{callback(performance.now());return 0}`);
            await client.cmd("Input.dispatchKeyEvent", { type:"keyDown", key:"Escape", code:"Escape", windowsVirtualKeyCode:27 });
            await client.cmd("Input.dispatchKeyEvent", { type:"keyUp", key:"Escape", code:"Escape", windowsVirtualKeyCode:27 });
            await client.evaluate(`window.requestAnimationFrame=window.__originalProfileFrame`);
            await waitForBrowserState(() => client.evaluate(`document.activeElement===${search}`), Boolean, "Escape returns keyboard focus to the initiating search");
          }
        }
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref!=='rentalChat.markRead').length`),0);
      }
      console.log("PASS customer profile search focuses existing Billing and Notes controls and restores the current chat at phone, compact and desktop widths.");
      return;
    }
    if (process.env.DBC_CUSTOMER_PROFILE_KEYBOARD_ONLY === "1") {
      for (const width of [320, 768, 1100, 1101, 1280, 1350, 1351, 1439]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width === 320 });
        const visit = `http://127.0.0.1:${server.address().port}/?profile-keyboard-width=${width}`;
        await client.cmd("Page.navigate", { url: visit });
        await client.cmd("Page.bringToFront");
        await waitForBrowserState(() => client.evaluate(`({ url:location.href, row:!!document.querySelector('[data-testid="admin-account-row"]') })`), state => state.url === visit && state.row, "fresh customer directory");
        await client.evaluate(`document.querySelector('[data-testid="admin-account-row"]').click()`);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-customer-profile-toggle"]')?.getClientRects().length&&!!document.querySelector('[data-conversation-scope]')`), Boolean, "account drawer opener");
        if (width <= 768) {
          const touchTargets = await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-conversation-tools"] button')].map(button => button.getBoundingClientRect().height)`);
          assert(touchTargets.length === 2 && touchTargets.every(height => height >= 44), `Both chat navigation controls have a 44px touch target at ${width}px`);
          await waitForBrowserState(() => client.evaluate(`document.activeElement?.dataset.testid==='admin-back-to-customers'`), Boolean, "chat navigation receives focus on entry");
          await client.cmd("Input.dispatchKeyEvent", { type:"keyDown", key:"Enter", code:"Enter", windowsVirtualKeyCode:13, text:"\r", unmodifiedText:"\r" });
          await client.cmd("Input.dispatchKeyEvent", { type:"keyUp", key:"Enter", code:"Enter", windowsVirtualKeyCode:13 });
          await waitForBrowserState(() => client.evaluate(`document.activeElement?.matches('[data-testid="admin-account-row"][aria-current="true"]')`), Boolean, "directory restores focus to the selected customer");
          await client.evaluate(`document.activeElement.click()`);
          await waitForBrowserState(() => client.evaluate(`document.activeElement?.dataset.testid==='admin-back-to-customers'`), Boolean, "chat navigation receives focus after reopening");
        }
        await verifyProfileDrawerKeyboard(width, true);
      }
      console.log("PASS customer profile Call and Close targets, keyboard entry, focus restoration and chat preservation at mobile, tablet and desktop breakpoints.");
      return;
    }
    if (process.env.DBC_DIRECTORY_EMPTY_CHAT_PAGE === "1") {
      for (const width of [390,1440]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", {width, height:900, deviceScaleFactor:1, mobile:width===390});
        await client.cmd("Page.navigate", {url:`http://127.0.0.1:${server.address().port}/`});
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="account-email-search"]')`), Boolean, "customer search loads");
        await client.evaluate(`(() => {
          const input=document.querySelector('[data-testid="account-email-search"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'only on page two');
          input.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="load-older-chat-matches"]')`), Boolean, "older chat search is available");
        const directory = `document.querySelector('[data-testid="admin-customer-directory"]').innerText`;
        assert.match(await client.evaluate(directory), /No matches in the messages searched so far/);
        assert.doesNotMatch(await client.evaluate(directory), /No accounts match|0 results/);
        assert(await client.evaluate(`document.querySelector('[aria-label="Next customer page"]').disabled`));
        await client.evaluate(`document.querySelector('[data-testid="load-older-chat-matches"]').click()`);
        await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="admin-account-row"]')?.innerText.includes('Casey Morgan')`), Boolean, "later chat page finds the customer");
        assert.match(await client.evaluate(directory), /All matching chat messages searched/);
      }
      console.log("PASS customer search finds later chat matches after an empty cursor page at 390px and 1440px.");
      return;
    }
    const verifyIdentityMatchLayout = async () => {
      for (const width of [320, 390, 1360]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        await client.evaluate(`document.querySelector('[data-testid="admin-mobile-profile-tab"]')?.click()`);
        await wait(100);
        const collapsed = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="possible-restricted-identity-match"]'),details=card?.querySelector('details');return {closed:!!details&&!details.open,height:card?.getBoundingClientRect().height}})()`);
        assert(collapsed.closed, `Linked rental histories start collapsed at ${width}px`);
        if (width === 390) fs.writeFileSync(`/tmp/dbc-identity-match-collapsed-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"] details summary').click()`);
        const match = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="possible-restricted-identity-match"]');card?.scrollIntoView({block:'center',behavior:'instant'});const rows=[...(card?.querySelectorAll('article p')??[])].filter(row=>row.textContent.includes('Sony '));const action=card?.querySelector('button')?.getBoundingClientRect();return{visible:card?.getBoundingClientRect().width>0,height:card?.getBoundingClientRect().height,titles:rows.map(row=>({text:row.textContent,full:row.scrollWidth<=row.clientWidth})),actionHeight:action?.height}})()`);
        assert(match.visible && match.titles.length === 2 && match.titles.every(row => row.full) && match.actionHeight >= 44, `Both verification-match rental titles and dates fit beside a touch-sized Compare action at ${width}px: ${JSON.stringify(match)}`);
        if (width === 390) assert(collapsed.height <= 190, `The collapsed match stays compact at 390px: ${JSON.stringify(collapsed)}`);
        fs.writeFileSync(`/tmp/dbc-identity-match-layout-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"] details summary').click()`);
      }
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
      await wait(80);
    };
    if (process.env.DBC_RESTRICTED_IDENTITY_LAYOUT_ONLY === "1") {
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-account-row"]')`), Boolean, "customer directory");
      await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake'))?.click()`);
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="possible-restricted-identity-match"]')`), Boolean, "restricted identity card");
      await verifyIdentityMatchLayout();
      await client.evaluate(`window.__mutationCalls=[];document.querySelector('[data-testid="open-matched-account-chat"]').click()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="admin-account-row"][aria-current="true"]')?.textContent.includes('Riley Chen')`), Boolean, "matched customer profile");
      assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='accountAdmin.setBlocked')`), false);
      console.log("PASS customer identity comparison fits without clipping at 320px and narrow desktop.");
      return;
    }
    if (process.env.DBC_ADMIN_CREDIT_CURRENCY_ONLY === "1") {
      for (const width of [320,768]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?credit=1&large-credit=1`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Account credit controls"]')`);i++)await wait(40);
        await client.evaluate(`document.querySelector('[aria-label="Account credit controls"]').parentElement.style.maxWidth='224px'`);
        const layout=await client.evaluate(`(()=>{
          const panel=document.querySelector('[aria-label="Account credit controls"]'),heading=panel.querySelector('h3'),amount=panel.querySelector('[aria-label="Available account credit"] p:last-child'),submit=panel.querySelector('[data-testid="account-credit-submit"]');
          const parent=panel.getBoundingClientRect(),box=amount.getBoundingClientRect(),lines=node=>{const range=document.createRange();range.selectNodeContents(node);return range.getClientRects().length};
          return {amount:amount.innerText,amountLines:lines(amount),headingLines:lines(heading),amountFits:box.left>=parent.left&&box.right<=parent.right,actionHeight:submit.getBoundingClientRect().height,docFits:document.documentElement.scrollWidth<=innerWidth};
        })()`);
        fs.writeFileSync(`/tmp/dbc-admin-credit-large-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert.deepEqual(layout,{amount:"£1,286,500.00",amountLines:1,headingLines:1,amountFits:true,actionHeight:44,docFits:true},`Full credit balance, title and action fit at ${width}px`);
        await client.evaluate(`[...document.querySelectorAll('[aria-label="Account credit controls"] summary')].find(row=>row.textContent.includes('Credit history')).click()`);
        await waitForBrowserState(() => client.evaluate(`document.querySelector('[aria-label="Credit history"] li')?.getBoundingClientRect().width>0`),Boolean,"embedded credit history");
        const history=await client.evaluate(`(()=>{
          const panel=document.querySelector('[aria-label="Credit history"]'),row=panel.querySelector('li'),reason=row.querySelector('p'),receipt=row.querySelector('button');
          reason.textContent='long-unbroken-credit-reference-with-a-description-from-an-earlier-booking';
          const left=panel.getBoundingClientRect().left,right=panel.getBoundingClientRect().right;
          return {headings:panel.querySelectorAll('h3').length,descriptionFits:reason.scrollWidth<=reason.clientWidth+1,actionFits:receipt.getBoundingClientRect().left>=left&&receipt.getBoundingClientRect().right<=right&&receipt.getBoundingClientRect().height>=44,scope:window.__queryCalls.some(call=>call.ref==='accountCredits.history'&&call.args.accountId==='account-jordan')};
        })()`);
        assert.deepEqual(history,{headings:0,descriptionFits:true,actionFits:true,scope:true},`Credit history fits the compact rail at ${width}px and stays scoped to the selected account`);
        if (width === 320) {
          await client.evaluate(`document.querySelector('[aria-label="Credit history"]').scrollIntoView({block:'center',behavior:'instant'})`);
          fs.writeFileSync("/tmp/dbc-admin-embedded-credit-history-320.png",Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        }
      }
      console.log("PASS direct account credit controls with large balances on mobile and tablet.");
      return;
    }
    if (process.env.DBC_CUSTOMER_DETAIL_RETRY_ONLY === "1") {
      for (const width of [390,1440]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?customer-detail-retry=1`});
        await waitForBrowserState(() => client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent==='Retry customer details')`),Boolean,"isolated customer detail retry");
        assert(await client.evaluate(`Boolean(document.querySelector('[data-testid="admin-customer-conversation-pane"]')&&document.querySelector('[data-testid="admin-support-conversation"]'))`),"The directory and support conversation survive a failed control read");
        assert.doesNotMatch(await client.evaluate(`document.body.innerText`),/Synthetic private/);
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry customer details').click()`);
        await waitForBrowserState(() => client.evaluate(`!document.body.innerText.includes('Retry customer details')&&!!document.querySelector('[aria-label^="Open rental conversation"]')`),Boolean,"rental tabs recover after scoped retry");
        assert(await client.evaluate(`window.__queryCalls.some(({ref,args})=>ref==='accountAdmin.detail'&&args.accountId==='account-jordan'&&args.readAttempt===1)`),"Only the selected customer is retried");
      }
      console.log("PASS customer details retry keeps the workspace available at 390px and 1440px.");
      return;
    }
    if (process.env.DBC_LATEST_REFUND_ONLY === "1") {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width:320, height:844, deviceScaleFactor:1, mobile:true });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?credit=1&item-credit=1&latest-refund=1` });
      await waitForBrowserState(() => client.evaluate("typeof window.__renderItemCreditTools"), value => value === "function", "refund tools fixture");
      await client.evaluate("window.__renderItemCreditTools()");
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-latest-rental-refund-status"]')`), Boolean, "latest refund status");
      const state=await client.evaluate(`(() => {
        const row=document.querySelector('[data-testid="admin-latest-rental-refund-status"]');
        const copy=row.querySelector('dd');
        return {text:row.innerText,fits:copy.scrollWidth<=copy.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth};
      })()`);
      assert.match(state.text,/Latest refund · £12\.00/);
      assert.match(state.text,/Stripe reports conflicting results/);
      assert(state.fits,'Long Stripe status wraps within the mobile payment summary');
      await client.evaluate(`document.querySelector('[data-testid="admin-other-rental-refund-status"] summary').click()`);
      const earlier=await client.evaluate(`document.querySelector('[data-testid="admin-other-rental-refund-status"]').innerText`);
      assert.match(earlier,/£4\.50[\s\S]*requires approval in Stripe/);
      assert.doesNotMatch(earlier,/£10\.00|£12\.00/);
      console.log("PASS latest rental refund amount, conflict wording and mobile layout.");
      return;
    }
    if (process.env.DBC_ADMIN_CANCELLATION_START_TIMEOUT_ONLY === "1") {
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?300:ms,...args);`});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?admin-cancellation-start-stall=1`});
      await waitForBrowserState(() => client.evaluate("typeof window.__renderItemCreditTools"),value=>value==="function","rental tools fixture");
      await client.evaluate("window.__renderItemCreditTools()");
      const start="document.querySelector('[data-testid=rental-action-cancel]')";
      const submit="document.querySelector('[data-testid=rental-change-submit]')";
      const reason="document.querySelector('[data-testid=rental-operation-reason]')";
      const refresh="document.querySelector('[data-testid=admin-cancellation-draft-refresh]')";
      const calls="window.__mutationCalls.filter(call=>call.ref==='checkout.cancelByAdmin')";
      await waitForBrowserState(() => client.evaluate(`!!${start}&&!${start}.disabled`),Boolean,"confirmed rental ready");
      await client.evaluate(`${start}.click()`);
      await client.evaluate(`Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(${reason},'Fixture lost response');${reason}.dispatchEvent(new Event('input',{bubbles:true}));`);
      await client.evaluate(`${submit}.click();${submit}.click()`);
      await waitForBrowserState(() => client.evaluate(`!!${refresh}&&${submit}.disabled`),Boolean,"first cancellation becomes a status check");
      assert.equal(await client.evaluate(`${calls}.length`),1);
      assert(await client.evaluate(`${reason}.readOnly&&document.querySelector('[data-testid=admin-cancellation-choice]').disabled`));
      await client.evaluate(`${refresh}.click()`);
      await waitForBrowserState(() => client.evaluate(`!${submit}.disabled&&${reason}.value==='Fixture lost response'`),Boolean,"the original form can retry");
      assert(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='cancellationRecovery.ownerStatus'&&call.args.bookingId==='booking-legacy'&&call.args.readAttempt===1)`));
      assert.equal(await client.evaluate(`${calls}.length`),1);
      await client.evaluate(`${submit}.click()`);
      await waitForBrowserState(() => client.evaluate(`${calls}.length===2`),Boolean,"original request dispatched again");
      const requests=await client.evaluate(`${calls}.map(call=>call.args)`);
      assert(requests[0].adminSettlement.requestId);
      assert.deepEqual(requests[1],requests[0]);
      await client.evaluate(`window.__finishInitialCancellation({ok:true,status:'succeeded'})`);
      await wait(100);
      assert.equal(await client.evaluate(`${calls}.length`),2);
      console.log("PASS a slow first cancellation keeps the original reason, choice, and request ID on retry.");
      return;
    }
    if (process.env.DBC_ADMIN_CANCELLATION_TIMEOUT_ONLY === "1") {
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?300:ms,...args);`});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?admin-cancellation-stall=1`});
      await waitForBrowserState(() => client.evaluate("typeof window.__renderItemCreditTools"),value=>value==="function","rental tools fixture");
      await client.evaluate("window.__renderItemCreditTools()");
      const card="document.querySelector('[aria-label=\"Cancellation settlement\"]')";
      const retry="document.querySelector('[data-testid=admin-cancellation-retry]')";
      const refresh="document.querySelector('[data-testid=admin-cancellation-refresh]')";
      const calls="window.__mutationCalls.filter(call=>call.ref==='checkout.retryAdminCancellation')";
      await waitForBrowserState(() => client.evaluate(`!!${retry}`),Boolean,"saved settlement ready");
      await client.evaluate(`${card}.querySelector('input').click();${retry}.click();${retry}.click()`);
      await waitForBrowserState(() => client.evaluate(`!!${refresh}&&!${retry}`),Boolean,"only a read-only refresh is offered after timeout");
      assert.deepEqual(await client.evaluate(`${calls}.map(call=>call.args.expectedSettlementId)`),['fixture-cancellation-settlement']);
      await client.evaluate(`window.__finishAdminCancellation({ok:true});${refresh}.click()`);
      await waitForBrowserState(() => client.evaluate(`${card}.textContent.includes('Checking cancellation settlement')&&!${retry}`),Boolean,"cancellation write stays unavailable while refreshing");
      assert(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='cancellationRecovery.ownerStatus'&&call.args.bookingId==='booking-legacy'&&call.args.readAttempt===1)`));
      assert.equal(await client.evaluate(`${calls}.length`),1);
      assert(await client.evaluate(`!document.body.innerText.includes('The saved cancellation was checked')`));
      console.log("PASS stalled admin cancellation recovery offers only a fresh status read.");
      return;
    }
    if (process.env.DBC_ADMIN_CARD_REFUND_TIMEOUT_ONLY === "1") {
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?300:ms,...args);window.confirm=()=>true;`});
      const calls="window.__mutationCalls.filter(call=>call.ref==='checkout.refundRental')";
      for(const fault of ['registration','provider']){
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?item-credit=1&card-refund-stall=${fault}`});
        await waitForBrowserState(() => client.evaluate("typeof window.__renderItemCreditTools"),value=>value==="function","rental tools fixture");
        await client.evaluate("localStorage.removeItem('dbc-refund-attempt:booking-legacy');window.__renderItemCreditTools()");
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid=rental-action-refund]:enabled')`),Boolean,"refund action ready");
        await client.evaluate(`document.querySelector('[data-testid=rental-action-refund]').click()`);
        await client.evaluate(`(() => {
          const form=document.querySelector('[data-testid=owner-rental-tools] form');
          const amount=form.querySelector('input[type=number]'),reason=form.querySelector('textarea');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(amount,'15');
          amount.dispatchEvent(new Event('input',{bubbles:true}));
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Fixture refund timeout');
          reason.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
        await client.evaluate(`document.querySelector('[data-testid=owner-rental-tools] form').requestSubmit()`);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid=confirm-rental-refund]:enabled')`),Boolean,"refund reviewed");
        await client.evaluate(`document.querySelector('[data-testid=confirm-rental-refund]').click()`);
        await waitForBrowserState(() => client.evaluate(`document.body.innerText.includes('refund outcome needs checking')`),Boolean,"waiting ends without losing the refund");
        const request=await client.evaluate(`localStorage.getItem('dbc-refund-attempt:booking-legacy')`);
        assert(request);
        assert(await client.evaluate(`document.querySelector('[data-testid=rental-action-refund]').disabled`));
        if(fault==='registration'){
          await client.evaluate(`window.__finishRefundRegistration({status:'prepared',amountPence:1500})`);
          await wait(100);
          assert.equal(await client.evaluate(`${calls}.length`),0,"Late registration cannot automatically dispatch the card action");
        }else{
          const retry="[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Check or retry this refund')";
          await waitForBrowserState(() => client.evaluate(`!!(${retry})&&!((${retry}).disabled)`),Boolean,"saved refund is available to check");
          await client.evaluate(`(${retry}).click();(${retry}).click()`);
          await waitForBrowserState(() => client.evaluate(`${calls}.length===2`),Boolean,"checking refund reuses the saved attempt");
          assert.deepEqual(await client.evaluate(`${calls}.map(call=>call.args.requestId)`),[request,request]);
          await client.evaluate(`window.__finishProviderRefund({status:'succeeded',amount:15})`);
          await wait(100);
          assert.equal(await client.evaluate(`${calls}.length`),2);
        }
      }
      console.log("PASS stalled card refund registration and provider response preserve the saved attempt.");
      return;
    }
    if (process.env.DBC_ADMIN_REFUND_STATUS_RECOVERY_ONLY === "1") {
      await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?200:ms,...args);localStorage.setItem('dbc-refund-attempt:booking-legacy','fixture-saved-refund-request');`});
      for(const [width,fault] of [[320,'error'],[1440,'silent'],[390,'conflict']]){
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?item-credit=1&refund-status-read=${fault}`});
        await waitForBrowserState(() => client.evaluate("typeof window.__renderItemCreditTools"),value=>value==="function","rental tools fixture");
        await client.evaluate("window.__renderItemCreditTools()");
        const recovery="document.querySelector('[data-testid=refund-attempt-recovery]')";
        await waitForBrowserState(() => client.evaluate(`${recovery}?.querySelector('button')?.textContent==='Retry refund status'`),Boolean,"refund read exposes a retry");
        assert(await client.evaluate(`(() => {
          const button=${recovery}.querySelector('button');
          const box=button.getBoundingClientRect();
          return box.height>=44&&box.left>=0&&box.right<=innerWidth
            && document.querySelector('[data-testid=rental-action-refund]').disabled
            && !document.body.innerText.includes('Private refund status failure');
        })()`));
        await client.evaluate(`${recovery}.querySelector('button').focus()`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:String.fromCharCode(13)});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        const statusText=fault==='conflict'?'Stripe reports conflicting results':'Stripe confirms this refund';
        await waitForBrowserState(() => client.evaluate(`${recovery}.textContent.includes(${JSON.stringify(statusText)})&&document.activeElement===${recovery}`),Boolean,"same saved refund returns");
        assert(await client.evaluate(`![...document.querySelectorAll('button')].some(button=>button.textContent.trim()==='Check or retry this refund')`),"The saved refund result cannot expose retry for another or conflicting refund");
        const request=await client.evaluate(`window.__queryCalls.find(call=>call.ref==='rentalOperations.refundAttemptStatus'&&call.args.readAttempt===1)?.args`);
        assert.equal(request.bookingId,'booking-legacy');
        assert.equal(request.requestId,'fixture-saved-refund-request');
        assert(await client.evaluate(`!window.__mutationCalls.some(call=>call.ref==='checkout.refundRental'||call.ref==='checkout.registerRentalRefund')`));
      }
      console.log("PASS saved refund status recovers on mobile and desktop without dispatching a refund.");
      return;
    }
    if (process.env.DBC_ITEM_CREDIT_RECEIPT_ONLY === "1") {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:true });
      const withLedgerUpdate=process.env.DBC_ITEM_CREDIT_LEDGER_RECOVERY==="1";
      const withTimeout=process.env.DBC_ITEM_CREDIT_TIMEOUT==="1";
      if(withTimeout)await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?300:ms,...args);`});
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?credit=1&item-credit=1${withLedgerUpdate?'&credit-ledger-updated=1':''}` });
      await waitForBrowserState(() => client.evaluate("typeof window.__renderItemCreditTools"), value => value === "function", "item credit fixture");
      await client.evaluate("window.__renderItemCreditTools()");
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="rental-action-refund"]:enabled')`), Boolean, "item refund entry");
      await client.evaluate(`document.querySelector('[data-testid="rental-action-refund"]').click()`);
      async function change(selector,value,type) {
        await client.evaluate(`(()=>{const field=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,${JSON.stringify(value)});field.dispatchEvent(new Event(${JSON.stringify(type)},{bubbles:true}));})()`);
        await wait(50);
      }
      await change('[data-testid="refund-item-choice"]','0','change');
      await change('[data-testid="refund-item-settlement"]','split','change');
      await change('[data-testid="refund-item-credit-amount"]','10','input');
      await change('[data-testid="owner-rental-tools"] form input[type="number"]:not([data-testid="refund-item-credit-amount"])','15','input');
      await change('[data-testid="owner-rental-tools"] form textarea','Fixture split settlement','input');
      await client.evaluate(`window.__stallCreditGrant=${withTimeout};window.__creditResponse={};document.querySelector('[data-testid="owner-rental-tools"] form').requestSubmit()`);
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="confirm-rental-refund"]')`), Boolean, "split credit review");
      await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="confirm-rental-refund"]');button.click();button.click();})()`);
      if(withTimeout){
        await waitForBrowserState(() => client.evaluate(`typeof window.__finishStalledCreditGrant==='function'`),Boolean,"the item credit reached the server");
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='checkout.registerRentalRefund').length`),0);
        await waitForBrowserState(() => client.evaluate(`document.body.innerText.includes('The account credit may have started')&&!!document.querySelector('[data-testid="confirm-rental-refund"]:enabled')`),Boolean,"the timeout leaves the original credit retryable");
      }else {
        await waitForBrowserState(() => client.evaluate("window.__mutationCalls.filter(call=>call.ref==='accountCredits.grantAdmin').length"), value => value === 1, "the item credit reached the server");
        await wait(100);
      }
      const state=await client.evaluate(`({credit:window.__mutationCalls.filter(call=>call.ref==='accountCredits.grantAdmin'),refund:window.__mutationCalls.filter(call=>call.ref==='checkout.registerRentalRefund'||call.ref==='checkout.refundRental'),copy:document.querySelector('[data-testid="owner-rental-tools"]').innerText})`);
      assert.equal(state.credit.length,1,"Rapid confirmation submits the item credit once");
      assert.equal(state.refund.length,0,"The card leg waits for a verified item credit receipt");
      if(withLedgerUpdate){
        assert.match(state.copy,/£10\.00 account credit is recorded/i);
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Review remaining card refund').click()`);
        await wait(60);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="owner-rental-tools"] form').innerText`),/Refund to card/);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="owner-rental-tools"] form input[type="number"]').value`),"15");
        await change('[data-testid="owner-rental-tools"] form textarea','Fixture split settlement','input');
        await client.evaluate(`document.querySelector('[data-testid="owner-rental-tools"] form').requestSubmit()`);
        await wait(50);
        assert.equal(await client.evaluate("window.__mutationCalls.filter(call=>call.ref==='checkout.registerRentalRefund').length"),0,"Review makes no payment change");
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="confirm-rental-refund"]')`), Boolean, "remaining card refund review");
        await client.evaluate(`document.querySelector('[data-testid="confirm-rental-refund"]').click()`);
        await waitForBrowserState(() => client.evaluate("window.__mutationCalls.filter(call=>call.ref==='checkout.registerRentalRefund').length"), value => value === 1, "Only the card leg is submitted");
        assert.equal(await client.evaluate("window.__mutationCalls.filter(call=>call.ref==='accountCredits.grantAdmin').length"),1,"Recorded credit is not resubmitted");
        console.log("PASS item credit ledger recovery keeps the remaining card refund available. Synthetic data only.");
        return;
      }
      assert.match(state.copy,/account credit may have started.*retry the same/i);
      await client.evaluate(`window.__creditResponse={creditId:'fixture-item-credit',amount:10,expiresAt:Date.UTC(2030,1,1),replayed:true};document.querySelector('[data-testid="confirm-rental-refund"]').click()`);
      await wait(160);
      assert.deepEqual(await client.evaluate("window.__mutationCalls.filter(call=>call.ref==='accountCredits.grantAdmin').map(call=>call.args.requestId)"),Array(2).fill(state.credit[0].args.requestId));
      assert.equal(await client.evaluate("window.__mutationCalls.filter(call=>call.ref==='checkout.registerRentalRefund').length"),1,"A verified replay resumes exactly one card leg");
      if(withTimeout){
        await client.evaluate(`window.__finishStalledCreditGrant({creditId:'fixture-item-credit',amount:10,expiresAt:Date.UTC(2030,1,1),replayed:false})`);
        await wait(100);
        assert.equal(await client.evaluate("window.__mutationCalls.filter(call=>call.ref==='checkout.registerRentalRefund').length"),1,"The late credit response cannot start a second card refund");
      }
      console.log("PASS item credit receipt recovery and split settlement ordering at 390px. Synthetic data only.");
      return;
    }
    if (process.env.DBC_ADMIN_CREDIT_GRANT_TIMEOUT_ONLY === "1") {
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?300:ms,...args);`});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?credit=1`});
      const submit = "document.querySelector('[data-testid=account-credit-submit]')";
      const grants = "window.__mutationCalls.filter(call=>call.ref==='accountCredits.grantAdmin')";
      await waitForBrowserState(() => client.evaluate(`!!${submit}`),Boolean,"credit form opens");
      await client.evaluate(`(() => {
        const note=document.querySelector('[aria-label="Credit note"]');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(note,'Fixture wait then retry');
        note.dispatchEvent(new Event('input',{bubbles:true}));
        window.__stallCreditGrant=true;
      })()`);
      await waitForBrowserState(() => client.evaluate(`!${submit}.disabled`),Boolean,"credit form ready to issue");
      await client.evaluate(`${submit}.click();${submit}.click()`);
      await waitForBrowserState(() => client.evaluate(`document.body.innerText.includes('Credit is still being checked')&&!${submit}.disabled`),Boolean,"pending grant offers a scoped retry");
      const saved = await client.evaluate(`JSON.parse(sessionStorage.getItem('dbc-credit-request:account-jordan'))`);
      assert.equal(await client.evaluate(`${grants}.length`),1);
      assert(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='accountCredits.grantStatus'&&call.args.requestId===${JSON.stringify(saved.id)}&&call.args.readAttempt===1)`));
      await client.evaluate(`window.__creditResponse={creditId:'fixture-credit-record',amount:10,expiresAt:Date.UTC(2030,1,1),replayed:true};${submit}.click()`);
      await waitForBrowserState(() => client.evaluate(`document.body.innerText.includes('£10.00 already recorded')`),Boolean,"same grant confirms");
      assert.deepEqual(await client.evaluate(`${grants}.map(call=>call.args.requestId)`),[saved.id,saved.id]);
      await client.evaluate(`window.__finishStalledCreditGrant({creditId:'fixture-credit-record',amount:10,expiresAt:Date.UTC(2030,1,1),replayed:false})`);
      await wait(100);
      assert(await client.evaluate(`document.body.innerText.includes('£10.00 already recorded')&&!sessionStorage.getItem('dbc-credit-request:account-jordan')`));
      console.log("PASS slow admin credit grant resumes the exact request and ignores its late response at 390px.");
      return;
    }
    if (process.env.DBC_ACCOUNT_CREDIT_RECEIPT_ONLY === "1") {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:true });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?credit=1&credit-read-failed=1` });
      const creditSubmit = '[data-testid="account-credit-submit"]';
      for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(creditSubmit)})`);attempt++)await wait(100);
      await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Credit note"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Fixture goodwill');input.dispatchEvent(new Event('input',{bubbles:true}));window.__creditResponse={};})()`);
      await waitForBrowserState(() => client.evaluate(`document.body.innerText.includes('Couldn’t check the current balance')&&document.querySelector(${JSON.stringify(creditSubmit)}).disabled`),Boolean,"isolated credit balance error");
      assert.doesNotMatch(await client.evaluate("document.body.innerText"),/Synthetic private credit read failure/);
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry check').click()`);
      await waitForBrowserState(() => client.evaluate(`!document.querySelector(${JSON.stringify(creditSubmit)}).disabled&&document.querySelector('[aria-label="Credit note"]').value==='Fixture goodwill'`),Boolean,"a clean credit read restores the same form");
      for (const invalid of ["0", "1.001", "100000000000000"]) {
        await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Credit amount"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(invalid)});input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        await waitForBrowserState(() => client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Credit amount"]');return input.getAttribute('aria-invalid')==='true'&&!!document.getElementById(input.getAttribute('aria-describedby'))&&document.querySelector(${JSON.stringify(creditSubmit)}).disabled})()`),Boolean,"invalid credit guidance");
      }
      assert.equal(await client.evaluate("window.__mutationCalls.filter(call=>call.ref==='accountCredits.grantAdmin').length"),0);
      await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Credit amount"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'10');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await wait(50);
      await client.evaluate(`(()=>{window.__creditReceiptReadFailed=true;const button=document.querySelector(${JSON.stringify(creditSubmit)});button.click();button.click()})()`);
      await wait(150);
      assert.match(await client.evaluate("document.body.innerText"),/credit wasn’t confirmed.*check the credit history/i);
      assert.doesNotMatch(await client.evaluate("document.body.innerText"), /Invalid Date|NaN|£10\.00 added/i);
      const request = await client.evaluate("JSON.parse(sessionStorage.getItem('dbc-credit-request:account-jordan'))");
      assert(request?.id, "Unconfirmed receipt keeps the stable request identity");
      await waitForBrowserState(() => client.evaluate(`document.body.innerText.includes('Couldn’t check the saved credit request')`),Boolean,"independent receipt read failure");
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry check').click()`);
      await waitForBrowserState(() => client.evaluate(`window.__queryCalls.some(call=>call.ref==='accountCredits.grantStatus'&&call.args.requestId===${JSON.stringify(request.id)}&&call.args.readAttempt===2)&&!document.querySelector(${JSON.stringify(creditSubmit)}).disabled`),Boolean,"retry reads the exact saved request");
      await client.evaluate(`(()=>{window.__simulateUnscopedCreditStatus=true;const input=document.querySelector('[aria-label="Credit note"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Fixture goodwill ');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector(${JSON.stringify(creditSubmit)}).disabled`),Boolean,"the unscoped credit status disables retry");
      await wait(100);
      assert.equal(await client.evaluate("JSON.parse(sessionStorage.getItem('dbc-credit-request:account-jordan')).id"),request.id,"A newer revision from an unscoped query cannot discard the pending operation");
      await client.evaluate(`(()=>{window.__simulateUnscopedCreditStatus=false;const input=document.querySelector('[aria-label="Credit note"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Fixture goodwill');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await waitForBrowserState(() => client.evaluate(`!document.querySelector(${JSON.stringify(creditSubmit)}).disabled`),Boolean,"the scoped credit status restores retry");
      await client.evaluate(`window.__creditResponse={creditId:'fixture-credit-record',amount:10,expiresAt:Date.UTC(2030,1,1),replayed:true};document.querySelector(${JSON.stringify(creditSubmit)}).click()`);
      await wait(150);
      assert.match(await client.evaluate("document.body.innerText"), /£10\.00 already recorded/);
      assert.deepEqual(await client.evaluate("window.__mutationCalls.filter(call=>call.ref==='accountCredits.grantAdmin').map(call=>call.args.requestId)"), [request.id,request.id]);
      assert.equal(await client.evaluate("sessionStorage.getItem('dbc-credit-request:account-jordan')"),null);
      assert.equal(await client.evaluate("document.querySelector('[aria-label=\"Credit note\"]').value"),"","A confirmed grant clears the reason before another grant can be issued");
      console.log("PASS account credit receipt recovery at 390px. Synthetic data only.");
      return;
    }
    async function navigateToEmailGuard(search) {
      const navigation = await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/${search}` });
      assert(!navigation.errorText, `Could not navigate to the email fixture: ${JSON.stringify(navigation)}`);
      await waitForBrowserState(
        () => client.evaluate(`({search:location.search,renderType:typeof window.__renderEmailGuard,ready:document.readyState,errors:window.__errors?.slice(-3),scripts:[...document.scripts].map(script=>script.getAttribute('src')),bundle:performance.getEntriesByName(location.origin+'/bundle.js').map(entry=>({transfer:entry.transferSize,duration:entry.duration,status:entry.responseStatus}))})`),
        state => state.search === search && state.renderType === "function",
        `email guard fixture ${search}`,
      );
      await client.evaluate("window.__renderEmailGuard()");
    }
    async function checkListingPhotos(selector, sources, label) {
      assert.deepEqual(await client.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map(image=>image.getAttribute('src'))`), sources, `${label} uses the exact listing photos`);
      for (const [index, source] of sources.entries()) {
        // Listing photos lazy-load once their own row is visible inside the message scroller.
        await client.evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${index}].scrollIntoView({block:'center',behavior:'instant'})`);
        await waitForBrowserState(() => client.evaluate(`(()=>{
          const image=document.querySelectorAll(${JSON.stringify(selector)})[${index}];
          return { src:image?.getAttribute('src'), loaded:!!image?.complete&&image.naturalWidth>100&&image.naturalHeight>50 };
        })()`), state => state.src === source && state.loaded, `${label} listing photo ${source} after scrolling its row into view`);
      }
    }
    async function checkRenterExtensionPhotos() {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&extension=1&request-cards=1` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=gaffer-extension-card]")'); attempt++) await wait(100);
      assert.equal(await client.evaluate('!!document.querySelector("[data-testid=gaffer-extension-card]")'), true, `Gaffer presents the image-rich extension action in the renter chat: ${await client.evaluate('JSON.stringify({errors:window.__errors,targets:window.__rentalTargets,text:document.body.textContent.slice(-1200)})')}`);
      assert.equal(await client.evaluate('document.querySelector("[data-testid=gaffer-extension-card]").textContent.includes("Original return 4 Jan 2030")'), true, 'The Gaffer card formats the original due date for renters');
      assert.equal(await client.evaluate(`window.__extensionImageSources?.[0] === ${JSON.stringify(cameraListingPhoto)}`), true, `The renter message fixture carries the original FX3 listing image: ${await client.evaluate('JSON.stringify({sources:window.__extensionImageSources,errors:window.__errors,targets:window.__rentalTargets})')}`);
      await checkListingPhotos('[data-testid="gaffer-extension-card"] img', [cameraListingPhoto, lensListingPhoto], "Gaffer extension");
      const composerDockMeasurements=[];
      for (const width of [320, 390]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: true });
        // The shell observes its responsive header height asynchronously. Wait
        // for that real layout input before judging the composer position.
        await waitForBrowserState(() => client.evaluate(`(()=>{const shell=document.querySelector('[data-management-screen="messages"]'),root=shell?.parentElement,header=root?.firstElementChild;return {width:innerWidth,measured:parseFloat(shell?getComputedStyle(shell).getPropertyValue('--management-site-header-height'):'NaN'),actual:header?.getBoundingClientRect().height}})()`),
          state => state.width === width && Number.isFinite(state.measured) && Number.isFinite(state.actual) && Math.abs(state.measured-state.actual) < 0.5,
          `renter header measurement after resizing to ${width}px`);
        await client.evaluate('document.querySelector("[data-management-screen=messages]")?.scrollTo(0,0)');
        await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-extension-card"]'),scroller=card?.closest('[aria-label="Rental conversation"]');if(card&&scroller)scroller.scrollTop+=card.getBoundingClientRect().top-scroller.getBoundingClientRect().top;})()`);
        const mobileOffer = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-extension-card"]'),images=[...(card?.querySelectorAll('img')??[])],rect=card?.getBoundingClientRect(),title=card?.querySelector('[data-testid="extension-offer-title"]'),status=card?.querySelector('[data-testid="extension-offer-status"]'),titleRect=title?.getBoundingClientRect(),titleStyle=title&&getComputedStyle(title),statusRect=status?.getBoundingClientRect(),composer=document.querySelector('[data-conversation-scope] textarea')?.closest('form')?.parentElement,composerRect=composer?.getBoundingClientRect(),ancestors=[],chatAncestors=[];for(let node=card;node&&ancestors.length<18;node=node.parentElement){const bounds=node.getBoundingClientRect(),style=getComputedStyle(node);ancestors.push({tag:node.tagName,cls:typeof node.className==='string'?node.className:node.className?.baseVal,width:bounds.width,clientWidth:node.clientWidth,scrollWidth:node.scrollWidth,display:style.display,minWidth:style.minWidth,overflowX:style.overflowX})}for(let node=composer;node&&chatAncestors.length<12;node=node.parentElement){const bounds=node.getBoundingClientRect(),style=getComputedStyle(node);chatAncestors.push({tag:node.tagName,id:node.id,cls:typeof node.className==='string'?node.className:node.className?.baseVal,top:bounds.top,bottom:bounds.bottom,height:bounds.height,display:style.display,cssHeight:style.height,flex:style.flex,position:style.position,scrollTop:node.scrollTop})}return{width:innerWidth,viewportHeight:innerHeight,windowScrollY:window.scrollY,documentWidth:document.documentElement.scrollWidth,card:rect?.toJSON(),cardScrollWidth:card?.scrollWidth,cardClientWidth:card?.clientWidth,composer:{top:composerRect?.top,bottom:composerRect?.bottom,height:composerRect?.height},chatAncestors,heading:{text:title?.textContent,height:titleRect?.height,lineHeight:parseFloat(titleStyle?.lineHeight)||20,left:titleRect?.left,bottom:titleRect?.bottom},status:{top:statusRect?.top,left:statusRect?.left},ancestors,images:images.map(image=>({src:image.getAttribute('src'),loaded:image.complete&&image.naturalWidth>100&&image.naturalHeight>50})),copy:card?.innerText}})()`);
        assert(mobileOffer.documentWidth <= width && mobileOffer.card?.right <= width && mobileOffer.cardScrollWidth <= mobileOffer.cardClientWidth, `The Gaffer extension offer fits at ${width}px without horizontal overflow: ${JSON.stringify(mobileOffer)}`);
        assert(mobileOffer.heading.height <= mobileOffer.heading.lineHeight * 1.35 && mobileOffer.status.top >= mobileOffer.heading.bottom - 1 && mobileOffer.status.left >= mobileOffer.heading.left - 1, `The mobile offer keeps its full heading on row one and status beneath it: ${JSON.stringify(mobileOffer.heading)} ${JSON.stringify(mobileOffer.status)}`);
        assert(mobileOffer.composer.bottom >= mobileOffer.viewportHeight - 24 && mobileOffer.composer.bottom <= mobileOffer.viewportHeight + 1 && mobileOffer.chatAncestors.find(node=>node.tag==='DIV'&&node.cls?.includes('ManagementShell_shell'))?.scrollTop===0, `The renter composer is docked to the bottom of the ${width}px viewport without a blank tail: ${JSON.stringify({composer:mobileOffer.composer,viewport:mobileOffer.viewportHeight,chatAncestors:mobileOffer.chatAncestors})}`);
        composerDockMeasurements.push({width:mobileOffer.width,viewportHeight:mobileOffer.viewportHeight,composer:mobileOffer.composer});
        assert.deepEqual(mobileOffer.images.map(image => image.src), [cameraListingPhoto, lensListingPhoto]);
        assert(mobileOffer.images.every(image => image.loaded), `Both photographic listing fixtures decode at ${width}px: ${JSON.stringify(mobileOffer.images)}`);
        assert.match(mobileOffer.copy, /£24\.68/);
        assert.match(mobileOffer.copy, /Original return\s+4 Jan 2030 · 17:00/);
        assert.match(mobileOffer.copy, /Some items available/);
        assert.match(mobileOffer.copy, /Choose extension dates/);
        fs.writeFileSync(`/tmp/dbc-renter-extension-offer-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      }
      if (process.env.DBC_RENTER_EXTENSION_PHOTOS_ONLY === "1") console.log(`Composer dock measurements: ${JSON.stringify(composerDockMeasurements)}`);
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
    }
    async function checkRenterHandoverFixtureGate() {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&request-cards=1` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`!!document.querySelector('[data-conversation-scope]')`); attempt++) await wait(50);
      await client.evaluate(`([...document.querySelectorAll('aside button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))?.click())`);
      for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope')==='rental:renter-camera'`); attempt++) await wait(50);
      await wait(150);
      const state = await client.evaluate(`(()=>({stage:document.body.innerText.includes('Verification pending'),scope:document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope'),selected:[...document.querySelectorAll('aside button')].find(button=>button.getAttribute('aria-current')==='true')?.innerText,body:document.body.innerText.slice(0,600),handover:!!document.querySelector('[data-testid="renter-handover-details"]'),phone:!!document.querySelector('a[href^="tel:"]'),address:document.body.innerText.includes('The Grand Building'),supportNumber:document.body.innerText.includes('+44 7933 019849')}))()`);
      fs.writeFileSync("/tmp/dbc-renter-handover-after-fix-390.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      assert.equal(state.stage, true, `The synthetic rental remains pre-verification: ${JSON.stringify(state)}`);
      assert.deepEqual({ handover: state.handover, phone: state.phone, address: state.address, supportNumber: state.supportNumber }, { handover: false, phone: false, address: false, supportNumber: false }, `The pre-gate renter fixture does not reveal pickup details or Leo's number: ${JSON.stringify(state)}`);
    }
    if (process.env.DBC_RENTER_HANDOVER_FIXTURE_ONLY === "1") {
      await checkRenterHandoverFixtureGate();
      console.log("PASS the awaiting-verification customer-workspace fixture withholds pickup address and contact information.");
      return;
    }
    if (process.env.DBC_DELIVERY_SETTLED_HANDOVER_ONLY === "1") {
      const base = `http://127.0.0.1:${server.address().port}/?renter=1&delivery-handover=1`;
      const action = '[data-testid="delivery-quote-view-handover"]';
      const handover = '[data-testid="renter-handover-details"]';
      let visit = 0;
      const selectBooking = async (width, query) => {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        const url = base + query + `&width=${width}&visit=${++visit}`;
        await client.cmd("Page.navigate", { url });
        const camera = `[...document.querySelectorAll('aside button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`;
        await waitForBrowserState(() => client.evaluate(`({url:location.href,camera:!!(${camera}),errors:window.__errors})`), state=>state.url===url&&state.camera, "rental directory", 10000);
        await client.evaluate(`(${camera}).click()`);
        await waitForBrowserState(() => client.evaluate(`({card:!!document.querySelector('[data-testid="rental-delivery-quote-card"], [data-testid="delivery-quote-historical"]'),scope:document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope'),errors:window.__errors,text:document.body.innerText.slice(-600)})`), state => state.card, "renter delivery card");
      };
      for (const width of [320, 1280]) {
        await selectBooking(width, "&authorized-handover=1");
        const controls = await client.evaluate(`(()=>{const a=document.querySelector(${JSON.stringify(action)}),panel=document.querySelector(${JSON.stringify(handover)}),card=a?.closest('[data-testid="rental-delivery-quote-card"]'),scroll=card?.closest('[aria-label="Rental conversation"]');return {active:!!a,paid:!document.querySelector('[data-testid="delivery-quote-payment-link"]'),target:a?.getBoundingClientRect().toJSON(),targetHeight:a?.offsetHeight,cardWidth:card?.clientWidth,chatWidth:scroll?.clientWidth,collapsed:panel?.querySelector('button').getAttribute('aria-expanded'),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
        assert(controls.active && controls.paid && controls.collapsed === "false" && !controls.overflow, JSON.stringify(controls));
        assert(controls.targetHeight >= 44 && controls.target.right <= width, `Handover control fits at ${width}px: ${JSON.stringify(controls)}`);
        assert(controls.cardWidth >= controls.chatWidth * .75, `Delivery card uses the chat width at ${width}px: ${JSON.stringify(controls)}`);
        await client.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(action)});el.scrollIntoView({block:'center'});el.focus()})()`);
        fs.writeFileSync(`/tmp/dbc-paid-delivery-card-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
        await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
        await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        const result = await waitForBrowserState(() => client.evaluate(`(()=>{const panel=document.querySelector(${JSON.stringify(handover)}),toggle=panel?.querySelector('button'),target=toggle?.getClientRects().length?toggle:panel,rect=target?.getBoundingClientRect();return {expanded:toggle?.getAttribute('aria-expanded'),focused:document.activeElement===target,visible:rect?.top>=0&&rect?.bottom<=innerHeight,details:panel?.innerText}})()`), state => state.expanded === "true", "open current delivery panel");
        assert(result.focused && result.visible && result.details.includes("1 Synthetic Street") && result.details.includes("Trafalgar Square"), JSON.stringify(result));
        fs.writeFileSync(`/tmp/dbc-paid-delivery-handover-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      }
      for (const query of ["&authorized-handover=1&delivery-history=1", "&authorized-handover=1&delivery-awaiting=1", ""]) {
        await selectBooking(320, query);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(action)})`), null, "Current confirmed delivery and authorized details are both required");
      }
      for (const width of [320,1280]) {
        for (const [extra, expectedRow] of [["", "delivery-pay-latest"], ["&original-quote=1", "delivery-handover-message"]]) {
          await selectBooking(width, `&authorized-handover=1&delivery-awaiting=1&delivery-pay-message=1${extra}`);
          const resume = await waitForBrowserState(() => client.evaluate(`(()=>{const links=[...document.querySelectorAll('[data-testid="delivery-quote-payment-link"]')];return {count:links.length,row:links[0]?.closest('[data-message-id]')?.dataset.messageId,raw:!!document.querySelector('a[href^="https://checkout.stripe.com"]')}})()`), state=>state.count>0, "delivery payment resumes from an exact chat message");
          assert.deepEqual(resume,{count:1,row:expectedRow,raw:false},"One live quote remains when only the payment update is loaded, or the original is also visible");
          if (!extra) {
            await client.evaluate(`document.querySelector('[data-testid="delivery-quote-payment-link"]').scrollIntoView({block:'center',behavior:'instant'})`);
            fs.writeFileSync(`/tmp/dbc-chat-delivery-resume-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
          }
        }
      }
      console.log("PASS paid renter handover access and single scoped delivery payment recovery card at 320px and 1280px.");
      return;
    }
    if (process.env.DBC_RENTER_EXTENSION_PHOTOS_ONLY === "1") {
      await checkRenterExtensionPhotos();
      console.log("PASS Gaffer extension photos in actual renter chat at desktop and mobile widths.");
      return;
    }
    async function checkOwnerConversationHeader() {
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`;
      const sendKey = async (key, code, windowsVirtualKeyCode) => {
        await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode, ...(key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}) });
        await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode });
      };
      for (const width of [320, 390, 1440]) {
        for (const surface of ["inbox", "customers"]) {
          await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
          const target = `http://127.0.0.1:${server.address().port}/?visual=1`;
          const navigation = await client.cmd("Page.navigate", { url: target });
          assert(!navigation.errorText, JSON.stringify(navigation));
          await waitForBrowserState(() => client.evaluate("!!window.__renderOperatorInbox"), Boolean, "owner workspace fixture");
          await client.evaluate(`(async()=>{
            const fonts=document.createElement('link');
            fonts.rel='stylesheet';
            fonts.href='/site-fonts.css';
            await new Promise((resolve,reject)=>{fonts.onload=resolve;fonts.onerror=reject;document.head.append(fonts)});
            const css=document.createElement('style');
            css.textContent=':root{--font-inter:Inter,"Inter Fallback",sans-serif} body{font-family:var(--font-inter)}';
            document.head.append(css);
            await document.fonts.load('14px Inter');
          })()`);
          const ownerRoot = surface === "inbox" ? "#operator-root" : "#root";
          if (surface === "inbox") {
            await client.evaluate("window.__renderOperatorInbox()");
          } else {
            await waitForBrowserState(() => client.evaluate(`!!(${cameraChat})`), Boolean, "customer rental chat");
            await client.evaluate(`(${cameraChat}).click()`);
            if (width < 600) await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.startsWith('Chat'))?.click()`);
          }
          if (surface === "customers") {
            await client.evaluate(`window.__details['account-jordan'].rentals.find(rental=>rental.id==='booking-camera').phone='+44 7700 900123 ext 9';`);
            await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support'))?.click();(${cameraChat})?.click()`);
          }
          const selector = JSON.stringify(`${ownerRoot} [data-role="admin"][data-conversation-scope="rental:booking-camera"] > header`);
          await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${selector})?.querySelector('h3')?.getClientRects().length`), Boolean, "selected admin rental header");
          await client.evaluate(`document.querySelector(${selector}).scrollIntoView({block:'center',behavior:'instant'})`);
          const state = await client.evaluate(`(()=>{
            const header=document.querySelector(${selector}),heading=header.querySelector('h3'),actions=header.lastElementChild;
            const rect=node=>node.getBoundingClientRect();
            const identity=rect(header.firstElementChild),actionRow=rect(actions),bounds=rect(header);
            const controls=[...actions.children].flatMap(node=>node.matches('details')?[node.querySelector('summary')]:node.matches('button,a')?[node]:[]);
            const phone=actions.querySelector('a[href^="tel:"]');
            const name=heading.firstChild;
            const nameParts=[...name.textContent.matchAll(/[^ ]+/g)].map(word=>{
              const range=document.createRange();
              range.setStart(name,word.index);range.setEnd(name,word.index+word[0].length);
              return range.getClientRects().length;
            });
            return {
              route:location.pathname,hostname:location.hostname,brand:document.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent,headerText:header.innerText,
              font:getComputedStyle(heading).fontFamily,bodyFont:getComputedStyle(document.body).fontFamily,
              fontLoaded:[...document.fonts].some(face=>face.family==='Inter'&&face.status==='loaded'),
              width:document.documentElement.scrollWidth,headerHeight:bounds.height,nameParts,nameWidth:rect(heading).width,
              headerBox:{left:bounds.left,right:bounds.right,top:bounds.top,bottom:bounds.bottom},identityBox:{left:identity.left,right:identity.right,top:identity.top,bottom:identity.bottom,height:identity.height},actionBox:{left:actionRow.left,right:actionRow.right,top:actionRow.top,bottom:actionRow.bottom,height:actionRow.height},stackGap:actionRow.top-identity.bottom,
              stacked:identity.bottom<=actionRow.top+1,overlap:identity.bottom>actionRow.top+1&&identity.right>actionRow.left+1,
              phoneHref:phone.getAttribute('href'),phoneCount:header.querySelectorAll('a[href^="tel:"]').length,
              handoffCount:[...actions.querySelectorAll('button')].filter(button=>/Pause Gaffer|Resume Gaffer/.test(button.textContent)).length,
              targets:controls.map(node=>{const box=rect(node);return {width:box.width,height:box.height,fit:box.left>=bounds.left&&box.right<=bounds.right};}),
            };
          })()`);
          assert(state.route === "/" && state.hostname === "127.0.0.1" && state.brand.includes("DB CINEMA"), JSON.stringify(state));
          assert(state.font.includes("Georgia") && state.bodyFont.includes("Inter") && state.fontLoaded, JSON.stringify(state));
          fs.writeFileSync(`/tmp/dbc-owner-header-after-${surface}-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
          assert(state.width <= width && !state.overlap && state.nameParts.every(parts => parts === 1), `${surface} ${width}px fits the complete customer name: ${JSON.stringify(state)}`);
          const neededInlineWidth = state.identityBox.right - state.identityBox.left + state.actionBox.right - state.actionBox.left + 8;
          const availableInlineWidth = state.headerBox.right - state.headerBox.left;
          const expectedStacked = width < 600 || neededInlineWidth > availableInlineWidth;
          assert.equal(state.stacked, expectedStacked, `${surface} uses a second header row for the narrow inbox pane and phone layouts: ${JSON.stringify(state)}`);
          if (expectedStacked) assert(state.stackGap >= 0 && state.identityBox.bottom <= state.actionBox.top + 1, `${surface} stacks identity above actions without overlap: ${JSON.stringify(state)}`);
          else assert(state.actionBox.left >= state.identityBox.right - 1 && state.actionBox.top < state.identityBox.bottom && state.actionBox.bottom > state.identityBox.top, `${surface} keeps desktop identity and actions side-by-side without overlap: ${JSON.stringify(state)}`);
          assert(state.actionBox.left >= state.headerBox.left && state.actionBox.right <= state.headerBox.right && state.actionBox.bottom <= state.headerBox.bottom && state.targets.every(target => target.fit), `${surface} keeps every contact/action control inside the header at ${width}px: ${JSON.stringify(state)}`);
          if (width < 600) assert(state.targets.every(target => target.width >= 44 && target.height >= 44), JSON.stringify(state.targets));
          assert.deepEqual([state.phoneHref, state.phoneCount, state.handoffCount], ["tel:+447700900123", 1, 1]);
          if (surface === "customers") assert(state.headerText.includes("+44 7700 900123"), `The visible customer header shows the saved phone at ${width}px`);

          await client.evaluate(`document.querySelector(${selector}).querySelector('a[href^="tel:"]').focus()`);
          await sendKey("Tab", "Tab", 9);
          const focus = await client.evaluate(`(()=>{const active=document.activeElement;return {tag:active.tagName,text:active.textContent.trim(),keyboard:active.matches(':focus-visible'),outline:getComputedStyle(active).outlineStyle};})()`);
          assert(focus.keyboard && focus.outline !== "none", JSON.stringify(focus));
          if (surface === "customers") {
            assert.equal(focus.tag, "SUMMARY");
            await sendKey("Enter", "Enter", 13);
            assert(await client.evaluate(`document.querySelector(${selector}).querySelector('details').open`));
            await sendKey("Tab", "Tab", 9);
            assert.match(await client.evaluate("document.activeElement.textContent"), /Pause Gaffer for the team/);
          } else {
            assert.match(focus.text, /Pause Gaffer for the team/);
          }
          await sendKey("Enter", "Enter", 13);
          const calls = await waitForBrowserState(() => client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalChat.setHandler')`), records => records.length === 1, "one keyboard handoff in the selected rental");
          assert.deepEqual(calls[0].args, { token: "synthetic-admin", bookingId: "booking-camera", accountId: "account-jordan", gaffer: false });
          if (surface === "customers" && width < 1351) {
            if (width < 1101) {
              await client.evaluate(`document.querySelector('[data-testid="admin-mobile-profile-tab"]').click()`);
              await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-profile-phone"]')?.getClientRects().length`), Boolean, "selected customer profile on mobile");
            }
            const profileContact = await client.evaluate(`(()=>{
              const phone=document.querySelector('[data-testid="admin-profile-phone"]');
              const call=document.querySelector('[data-testid="admin-profile-call"]');
              const rect=phone?.getBoundingClientRect();
              return {
                text:phone?.textContent?.trim(),href:call?.getAttribute('href'),
                visible:!!phone?.getClientRects().length,withinViewport:!!rect&&rect.left>=0&&rect.right<=innerWidth,
                textFits:!!phone&&phone.scrollWidth<=phone.clientWidth+1,
              };
            })()`);
            assert.deepEqual(profileContact, {
              text: "+44 7700 900123", href: "tel:+447700900123", visible: true,
              withinViewport: true, textFits: true,
            }, `The selected admin profile shows the complete phone and a matching Call link at ${width}px: ${JSON.stringify(profileContact)}`);
            if (width === 320) {
              await client.evaluate(`window.__details['account-jordan'].rentals.find(rental=>rental.id==='booking-camera').phone='+44 (0)20 7946 0958';`);
              await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.startsWith('Chat'))?.click()`);
              await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support'))?.click();(${cameraChat})?.click()`);
              await client.evaluate(`document.querySelector('[data-testid="admin-mobile-profile-tab"]')?.click()`);
              await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="admin-profile-call"]')?.getAttribute('href')`), value => value === 'tel:+442079460958', 'profile call removes the optional UK trunk zero');
              assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-profile-phone"]')?.textContent?.trim()`), '+44 (0)20 7946 0958', 'the displayed contact number keeps its original formatting');
              await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.startsWith('Chat'))?.click()`);
              const callTarget = await waitForBrowserState(() => client.evaluate(`document.querySelector(${selector})?.querySelector('a[href^="tel:"]')?.getAttribute('href')`), value => value === 'tel:+442079460958', 'chat call removes the optional UK trunk zero');
              assert.equal(callTarget, 'tel:+442079460958');
            }
          }
          console.log(`PASS ${surface} ${width}px: ${state.headerHeight}px header, ${state.nameWidth}px name, intact words, one Call and Pause Gaffer, keyboard handoff.`);
        }
      }
    }
    if (process.env.DBC_OWNER_INITIAL_MESSAGE_FIT_ONLY === "1") {
      for (const width of [320,390]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", {width,height:900,deviceScaleFactor:1,mobile:true});
        await client.cmd("Page.navigate", {url:`http://127.0.0.1:${server.address().port}/?visual=1`});
        const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`;
        await waitForBrowserState(()=>client.evaluate(`!!(${cameraChat})`),Boolean,"customer rental chat");
        await client.evaluate(`(${cameraChat}).click();[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.startsWith('Chat'))?.click()`);
        const scrollport = `[data-role="admin"][data-conversation-scope="rental:booking-camera"] [aria-label="Rental conversation"]`;
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(scrollport)})?.querySelector('[data-message-id]')`),Boolean,"rental messages");
        await wait(600); // Allow the real resize observer to settle after opening.
        const state = await client.evaluate(`(()=>{const s=document.querySelector(${JSON.stringify(scrollport)}),m=[...s.querySelectorAll('[data-message-id]')].at(-1),v=s.getBoundingClientRect(),b=m.getBoundingClientRect();return {text:m.innerText,top:b.top,bottom:b.bottom,viewportTop:v.top,viewportBottom:v.bottom,scroll:s.scrollTop}})()`);
        assert(state.text.includes('Can you confirm the kit')&&state.top>=state.viewportTop-1&&state.bottom<=state.viewportBottom+1,`Latest message is fully visible when opening a long-name chat at ${width}px: ${JSON.stringify(state)}`);
        fs.writeFileSync(`/tmp/dbc-owner-initial-message-fit-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`(()=>{const s=document.querySelector(${JSON.stringify(scrollport)});s.scrollTop=s.scrollHeight;s.dispatchEvent(new Event('scroll'))})()`);
        assert(await client.evaluate(`(()=>{const s=document.querySelector(${JSON.stringify(scrollport)}),card=s.querySelector('[data-testid="rental-items-in-chat"]');return !!card&&card.getBoundingClientRect().bottom<=s.getBoundingClientRect().bottom+1})()`),`Rental items remain reachable by scrolling at ${width}px`);
      }
      console.log("PASS latest admin chat message fits on opening with a long customer name; rental items remain reachable at 320px and 390px.");
      return;
    }
    if (process.env.DBC_OWNER_LONG_NAME_LAYOUT_ONLY === "1") {
      for (const width of [320,390,1101,1280,1350,1440]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
        await client.cmd("Page.navigate", {url:`http://127.0.0.1:${server.address().port}/?visual=1`});
        const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`;
        await waitForBrowserState(() => client.evaluate(`!!(${cameraChat})`), Boolean, "customer rental chat");
        await client.evaluate(`(${cameraChat}).click()`);
        await client.evaluate(`(()=>{const button=[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.startsWith('Chat'));if(button?.getClientRects().length)button.click()})()`);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-chat-profile-name"]')?.getClientRects().length`), Boolean, "selected customer header");
        for (const [label, value] of [["long", "Alexandra Montgomery-Wellington Smith"], ["unbroken", "AlexandraMontgomeryWellingtonSmithCustomer"]]) {
          const state = await client.evaluate(`(()=>{const name=document.querySelector('[data-testid="admin-chat-profile-name"]');name.textContent=${JSON.stringify(value)};const header=name.closest('header'),identity=header.firstElementChild,actions=header.lastElementChild,range=document.createRange();range.selectNodeContents(name);const text=[...range.getClientRects()], h=header.getBoundingClientRect(), i=identity.getBoundingClientRect(), a=actions.getBoundingClientRect();return {text:text.map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom})),h:{left:h.left,right:h.right,top:h.top,bottom:h.bottom},i:{left:i.left,right:i.right,top:i.top,bottom:i.bottom},a:{left:a.left,right:a.right,top:a.top,bottom:a.bottom},scroll:document.documentElement.scrollWidth}})()`);
          if (label === "long") fs.writeFileSync(`/tmp/dbc-owner-long-name-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
          assert(state.scroll<=width && state.text.every(r=>r.left>=state.h.left-1&&r.right<=state.h.right+1&&r.bottom<=state.h.bottom+1 && !(r.right>state.a.left+1&&r.left<state.a.right-1&&r.bottom>state.a.top+1&&r.top<state.a.bottom-1)),`${label} customer name fits without overlapping actions at ${width}px: ${JSON.stringify(state)}`);
        }
      }
      console.log("PASS long customer names remain visible and avoid action controls at mobile, tablet and desktop widths.");
      return;
    }
    if (process.env.DBC_OWNER_CHAT_HEADER_ONLY === "1") {
      await checkOwnerConversationHeader();
      return;
    }
    async function checkOwnerKitModal() {
      const trigger = '[data-testid="admin-build-checkout-cart"]';
      const panel = '[data-testid="admin-checkout-basket-dialog"]';
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`;
      const press = async (key, code, windowsVirtualKeyCode) => {
        await client.cmd("Input.dispatchKeyEvent", { type:"keyDown", key, code, windowsVirtualKeyCode, ...(key==="Enter" ? {text:"\r",unmodifiedText:"\r"} : {}) });
        await client.cmd("Input.dispatchKeyEvent", { type:"keyUp", key, code, windowsVirtualKeyCode });
      };
      const openKit = async () => {
        await client.evaluate(`document.querySelector(${JSON.stringify(trigger)}).focus()`);
        await press("Enter","Enter",13);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(panel)})?.matches(':modal')`), Boolean, "kit builder native modal");
      };
      const hasRestoredFocus = () => client.evaluate(`!document.querySelector(${JSON.stringify(panel)}) && document.activeElement.matches(${JSON.stringify(trigger)})`);
      for (const width of [320,390,1440]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        const url = `http://127.0.0.1:${server.address().port}/?visual=1&kit-modal=1`;
        await client.cmd("Page.navigate",{url});
        await waitForBrowserState(() => client.evaluate(`!!(${cameraChat})`), Boolean, "customer rental chat");
        await client.evaluate(`(${cameraChat}).click()`);
        if (width<600) await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.startsWith('Chat'))?.click()`);
        await client.evaluate(`(async()=>{
          const fonts=document.createElement('link');
          fonts.rel='stylesheet';
          fonts.href='/site-fonts.css';
          await new Promise((resolve,reject)=>{fonts.onload=resolve;fonts.onerror=reject;document.head.append(fonts)});
          const css=document.createElement('style');css.textContent=':root{--font-inter:Inter,"Inter Fallback",sans-serif} body{font-family:var(--font-inter)}';document.head.append(css);
          await document.fonts.load('14px Inter');
        })()`);
        await openKit();
        const loaded = await client.evaluate(`(()=>{
          const dialog=document.querySelector(${JSON.stringify(panel)}),find=dialog.querySelector('[aria-label="Find gear"]'),close=dialog.querySelector('[aria-label="Close kit builder"]');
          const hit=node=>{const box=node.getBoundingClientRect();return node.contains(document.elementFromPoint((box.left+box.right)/2,(box.top+box.bottom)/2));};
          return {
            host:location.hostname,route:location.pathname,brand:document.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent,
            scope:dialog.closest('[data-conversation-scope]')?.dataset.conversationScope,
            font:getComputedStyle(document.body).fontFamily,fontLoaded:[...document.fonts].some(face=>face.family==='Inter'&&face.status==='loaded'),
            focused:document.activeElement===find,findHit:hit(find),closeHit:hit(close),width:dialog.getBoundingClientRect().width
          };
        })()`);
        assert(loaded.host==="127.0.0.1"&&loaded.route==="/"&&loaded.brand.includes("DB CINEMA")&&loaded.scope==="rental:booking-camera"&&loaded.fontLoaded&&loaded.font.includes("Inter"), JSON.stringify(loaded));
        assert(loaded.focused&&loaded.findHit&&loaded.closeHit&&loaded.width<=width,`Kit builder is unobscured and focuses search at ${width}px: ${JSON.stringify(loaded)}`);
        fs.writeFileSync(`/tmp/dbc-owner-kit-dialog-green-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`document.querySelector(${JSON.stringify(panel)}).querySelector('input[type="radio"]:checked').focus()`);
        await press("Tab","Tab",9);
        assert(await client.evaluate(`document.activeElement===document.body || !!document.activeElement.closest(${JSON.stringify(panel)})`),"Tab does not enter the background workspace");
        await press("Escape","Escape",27);
        await waitForBrowserState(hasRestoredFocus,Boolean,"Escape dismisses the modal and returns focus");

        if(width===390){
          await openKit();
          await client.evaluate(`document.querySelector(${JSON.stringify(panel)}).querySelector('[aria-label="Close kit builder"]').click()`);
          await waitForBrowserState(hasRestoredFocus,Boolean,"Close dismisses the modal and returns focus");
          await openKit();
          await client.evaluate(`document.querySelector('[aria-label="Add Sony FX3 with 16–35mm GM Lens to the kit"]').click()`);
          await client.evaluate(`document.querySelector('[data-testid="admin-send-checkout-cart"]').click()`);
          await waitForBrowserState(() => client.evaluate("typeof window.__finishKitShare==='function'"),Boolean,"synthetic share held in flight");
          await press("Escape","Escape",27);
          const busyState = await client.evaluate(`(()=>{
            const dialog=document.querySelector(${JSON.stringify(panel)}),close=dialog?.querySelector('[aria-label="Close kit builder"]');
            close?.click();dialog?.click();
            return {modal:dialog?.matches(':modal'),disabled:close?.disabled,shares:window.__mutationCalls.filter(call=>call.ref==='checkoutCarts.adminShare').map(call=>call.args)};
          })()`);
          assert(busyState.modal&&busyState.disabled,"Escape, Close, and backdrop cannot dismiss a busy share");
          assert.equal(busyState.shares.length,1);
          assert.equal(busyState.shares[0].bookingId,"booking-camera");
          assert.equal(busyState.shares[0].accountId,"account-jordan");
          assert.equal(busyState.shares[0].delivery,"chat");
          await client.evaluate("window.__finishKitShare()");
          await waitForBrowserState(hasRestoredFocus,Boolean,"finished synthetic share closes and returns focus");
        }
      }
      console.log("PASS owner chat kit builder top layer, focus containment, Escape, Close, and held synthetic share.");
    }
    if (process.env.DBC_OWNER_KIT_MODAL_ONLY === "1") {
      await checkOwnerKitModal();
      return;
    }
    async function checkChatEmojiOverlay() {
      const toggle = '[aria-label="Add an emoji"]';
      const picker = '[aria-label="Choose an emoji"]';
      const editor = '[data-conversation-scope] textarea[aria-label="Message"]';
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`;
      const draft = "Keep this draft\non multiple lines\nwhile choosing an emoji.";
      const press = async (key, windowsVirtualKeyCode) => {
        await client.cmd("Input.dispatchKeyEvent", { type:"keyDown", key, code:key, windowsVirtualKeyCode, ...(key==="Enter" ? {text:"\r",unmodifiedText:"\r"} : {}) });
        await client.cmd("Input.dispatchKeyEvent", { type:"keyUp", key, code:key, windowsVirtualKeyCode });
      };
      const tap = async selector => {
        const point = await client.evaluate(`(()=>{const box=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(box.left+box.width/3),y:Math.round(box.top+box.height/2)};})()`);
        await client.cmd("Input.dispatchMouseEvent", { type:"mousePressed", button:"left", clickCount:1, ...point });
        await client.cmd("Input.dispatchMouseEvent", { type:"mouseReleased", button:"left", clickCount:1, ...point });
      };
      const state = () => client.evaluate(`(()=>{
        const field=document.querySelector(${JSON.stringify(editor)}),button=document.querySelector(${JSON.stringify(toggle)});
        const active=document.activeElement;
        return {open:button.getAttribute('aria-expanded')==='true',active:active?.getAttribute('aria-label'),draft:field.value};
      })()`);
      for (const role of ["renter","owner"]) {
        for (const width of [320,1440]) {
          await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:width<600});
          const route = role === "renter" ? "/?renter=1" : "/?visual=1";
          await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}${route}`});
          if (role === "owner") {
            await waitForBrowserState(() => client.evaluate(`!!(${cameraChat})`),Boolean,"owner rental chat");
            await client.evaluate(`(${cameraChat}).click()`);
            await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.startsWith('Chat')&&button.getClientRects().length)?.click()`);
          }
          await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(editor)})?.getClientRects().length`),Boolean,"visible workspace composer");
          await client.evaluate(`(async()=>{
            const fonts=document.createElement('link');
            fonts.rel='stylesheet';
            fonts.href='/site-fonts.css';
            await new Promise((resolve,reject)=>{fonts.onload=resolve;fonts.onerror=reject;document.head.append(fonts)});
            const css=document.createElement('style');
            css.textContent=':root{--font-inter:Inter,"Inter Fallback",sans-serif} body{font-family:var(--font-inter)}';
            document.head.append(css);
            await document.fonts.load('14px Inter');
            const field=document.querySelector(${JSON.stringify(editor)});
            field.focus();field.select();
          })()`);
          await client.cmd("Input.insertText",{text:draft});
          await waitForBrowserState(() => client.evaluate(`document.querySelector(${JSON.stringify(editor)})?.value`), value => value === draft, "multiline draft retained");
          await client.evaluate(`document.querySelector(${JSON.stringify(toggle)}).scrollIntoView({block:'nearest',behavior:'instant'})`);
          await tap(toggle);
          await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(picker)})`),Boolean,"open emoji picker");
          const layout = await client.evaluate(`(()=>{
            const field=document.querySelector(${JSON.stringify(editor)}),popup=document.querySelector(${JSON.stringify(picker)});
            const bounds=popup.getBoundingClientRect(),editorBounds=field.getBoundingClientRect();
            return {
              host:location.hostname,route:location.pathname+location.search,brand:document.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent,
              role:field.closest('[data-conversation-scope]')?.dataset.role,font:getComputedStyle(field).fontFamily,
              loaded:[...document.fonts].some(face=>face.family==='Inter'&&face.status==='loaded'),
              editorHeight:editorBounds.height,gap:editorBounds.top-bounds.bottom,fits:bounds.left>=0&&bounds.right<=innerWidth
            };
          })()`);
          assert(layout.host==="127.0.0.1"&&layout.route===route&&layout.brand.includes("DB CINEMA")&&layout.font.includes("Inter")&&layout.loaded,JSON.stringify(layout));
          assert.equal(layout.role,role==="owner"?"admin":"renter");
          assert(layout.gap>=7&&layout.fits&&layout.editorHeight>=58,`The picker clears a multiline ${role} draft at ${width}px: ${JSON.stringify(layout)}`);
          fs.writeFileSync(`/tmp/dbc-chat-emoji-open-${role}-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
          await tap(editor);
          assert.deepEqual(await state(),{open:false,active:"Message",draft},"Pointer returns to the intact draft without leaving a popup");
          fs.writeFileSync(`/tmp/dbc-chat-emoji-editor-${role}-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
          await client.evaluate(`document.querySelector(${JSON.stringify(toggle)}).focus()`);
          await press("Enter",13);
          for(let index=0;index<6;index++) await press("Tab",9);
          assert.equal((await state()).active,"Insert ✨","Keyboard can reach the last emoji");
          await press("Tab",9);
          const sendLabel = layout.role === "admin" ? "Send message in chat" : "Send message";
          assert.deepEqual(await state(),{open:false,active:sendLabel,draft},"Tab dismisses the picker onto the role-appropriate send action while preserving the draft");
          await client.evaluate(`document.querySelector(${JSON.stringify(toggle)}).focus()`);
          await press("Enter",13);
          await press("Tab",9);
          await press("Escape",27);
          assert.deepEqual(await state(),{open:false,active:"Message",draft},"Escape closes the picker and returns to the draft");
          assert.equal(await client.evaluate("window.__mutationCalls.filter(call=>['chat.send','rentalChat.sendOwner'].includes(call.ref)).length"),0,"Dismissal never sends the draft");
          console.log(`PASS ${role} ${width}px emoji picker: ${layout.gap.toFixed(1)}px clear of the draft, with pointer, Tab and Escape dismissal.`);
        }
      }
    }
    if (process.env.DBC_CHAT_EMOJI_OVERLAY_ONLY === "1") {
      await checkChatEmojiOverlay();
      return;
    }
    async function checkEmbeddedDocumentsFocus() {
      const panel = '#customer-action-content [data-testid="retained-documents-page"]';
      const dialog = 'dialog[aria-label="Saved original document"]';
      const selectCustomer = name => client.evaluate(`(()=>{
        [...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes(${JSON.stringify(name)})).click();
        [...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.startsWith('Profile')&&button.getClientRects().length)?.click();
      })()`);
      const openDocuments = async () => {
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-verification-review-action"], [data-testid="admin-account-section-documents"]')?.getClientRects().length`),Boolean,"real profile Documents control");
        await client.evaluate(`(()=>{
          const button=document.querySelector('[data-testid="admin-verification-review-action"], [data-testid="admin-account-section-documents"]');
          if (button.getAttribute('aria-expanded')!=='true') button.click();
        })()`);
      };
      const press = async (key, windowsVirtualKeyCode) => {
        await client.cmd("Input.dispatchKeyEvent", { type:"keyDown", key, code:key, windowsVirtualKeyCode, ...(key==="Enter" ? {text:"\r",unmodifiedText:"\r"} : {}) });
        await client.cmd("Input.dispatchKeyEvent", { type:"keyUp", key, code:key, windowsVirtualKeyCode });
      };
      const expand = async () => {
        await client.evaluate(`(()=>{
          const button=[...document.querySelector(${JSON.stringify(panel)}).querySelectorAll('button')].find(node=>node.textContent.includes('Expand preview'));
          window.__privateDocumentOpener=button;
          button.scrollIntoView({block:'center',behavior:'instant'});
          button.focus();
        })()`);
        await press("Enter",13);
      };
      const returned = () => client.evaluate(`!document.querySelector(${JSON.stringify(dialog)})?.open && document.activeElement===window.__privateDocumentOpener`);
      for (const width of [320,390,1440]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?visual=1&documents-focus=1`});
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-account-row"]')`),Boolean,"admin Customers directory");
        await client.evaluate(`(async()=>{
          const fonts=document.createElement('link');
          fonts.rel='stylesheet';
          fonts.href='/site-fonts.css';
          await new Promise((resolve,reject)=>{fonts.onload=resolve;fonts.onerror=reject;document.head.append(fonts)});
          const css=document.createElement('style');
          css.textContent=':root{--font-inter:Inter,"Inter Fallback",sans-serif} body{font-family:var(--font-inter)}';
          document.head.append(css);
          await document.fonts.load('14px Inter');
          const archive=(id,kind,expiry,savedAt)=>({_id:'archive-'+id,bookingId:'booking-camera',status:'complete',source:'didit',completedAt:savedAt,copiesReady:true,
            retention:{viewable:true,expiresAt:expiry,permanent:false,activeRentals:0,openCases:0,status:'expires'},
            documents:[{id,kind,contentType:'image/png',size:10240,savedAt,available:true}]});
          const now=Date.now();
          window.__documentArchives={
            'account-jordan':[archive('synthetic-id-front','id_front',now+86400000,now-30000)],
            'account-riley':[archive('synthetic-expired','id_front',now-2000,now-60000),archive('synthetic-denied','id_back',now+86400000,now-30000)]
          };
        })()`);
        await selectCustomer("Jordan Blake");
        await openDocuments();
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(panel + ' [aria-label="Document preview"] img')})?.naturalWidth`),Boolean,"authorized original decodes in the embedded preview");
        const disclosure=await client.evaluate(`(()=>{const section=document.querySelector(${JSON.stringify(panel)}),timeline=section.querySelector('[aria-label="Document retention timeline"]'),details=timeline?.closest('details');return {collapsed:details?.open===false,steps:timeline?.querySelectorAll('li').length,duplicate:!!section.querySelector('[class*="stats"]')};})()`);
        assert(disclosure.collapsed&&disclosure.steps===5&&!disclosure.duplicate,"Embedded documents omit duplicate summary cards and collapse the retention timeline");
        await client.evaluate(`document.querySelector(${JSON.stringify(panel + ' details summary')}).click()`);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(panel + ' [aria-label="Document retention timeline"]')}).closest('details').open`),true,"Retention timeline remains available on demand");
        const geometry = await client.evaluate(`(()=>{
          const section=document.querySelector(${JSON.stringify(panel)}),footer=section.querySelector('footer');
          const buttons=[...section.querySelectorAll('button')].filter(button=>/Expand preview|Download copy/.test(button.textContent));
          return {
            host:location.hostname,route:location.pathname,brand:document.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent,
            profile:document.querySelector('[data-testid="admin-profile-name"]')?.textContent,font:getComputedStyle(section).fontFamily,
            loaded:[...document.fonts].some(face=>face.family==='Inter'&&face.status==='loaded'),
            width:section.clientWidth,scrollWidth:section.scrollWidth,footerWidth:footer.clientWidth,footerScroll:footer.scrollWidth,
            targets:buttons.map(button=>button.getBoundingClientRect().height),activity:footer.innerText
          };
        })()`);
        assert(geometry.host==="127.0.0.1"&&geometry.route==="/"&&geometry.brand.includes("DB CINEMA")&&geometry.profile==="Jordan Blake"&&geometry.font.includes("Inter")&&geometry.loaded,JSON.stringify(geometry));
        assert(geometry.scrollWidth<=geometry.width+1&&geometry.footerScroll<=geometry.footerWidth+1&&geometry.targets.length===2&&geometry.targets.every(height=>height>=44),JSON.stringify(geometry));
        assert.match(geometry.activity,/Document saved[\s\S]*Downloads are logged/);
        await expand();
        await waitForBrowserState(() => client.evaluate(`document.querySelector(${JSON.stringify(dialog)})?.matches(':modal')&&document.activeElement?.getAttribute('aria-label')==='Close original document'`),Boolean,"expanded original is modal and focuses Close");
        await press("Escape",27);
        await waitForBrowserState(returned,Boolean,"Escape restores the exact preview trigger");
        fs.writeFileSync(`/tmp/dbc-owner-documents-after-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await expand();
        await waitForBrowserState(() => client.evaluate(`document.querySelector(${JSON.stringify(dialog)})?.matches(':modal')`),Boolean,"same-customer viewer reopens");
        await press("Enter",13);
        await waitForBrowserState(returned,Boolean,"Close restores the exact preview trigger");

        if (width===1440) {
          const searchDocuments = value => client.evaluate(`(()=>{
            const input=document.querySelector(${JSON.stringify(panel + ' input[aria-label="Search documents"]')});
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});
            input.dispatchEvent(new Event('input',{bubbles:true}));
          })()`);
          await searchDocuments("no matching document");
          await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(panel)})?.textContent.includes('No documents match this search.')`),Boolean,"document search filters the list");
          assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(panel + ' [aria-label="Document preview"] img')}) || !!document.querySelector(${JSON.stringify(panel + ' button[aria-label^="Download"]')})`),false,"Hidden documents cannot remain in the preview or download controls");
          await searchDocuments("");
          await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(panel + ' [aria-label="Document preview"] img')})?.naturalWidth`),Boolean,"clearing search restores the selected private preview");
          await client.evaluate(`(()=>{
            const original=window.fetch;
            window.fetch=async(input,init)=>{
              const response=await original(input,init);
              if(!String(input).endsWith('/admin-verification-document')||JSON.parse(init?.body??'{}').documentId!=='synthetic-id-front')return response;
              window.fetch=original;
              const bytes=await response.blob();
              await new Promise(resolve=>{window.__releasePrivateOriginal=resolve;});
              window.__privateOriginalSignal=init.signal;
              return new Response(bytes,{status:response.status,headers:response.headers});
            };
          })()`);
          await expand();
          await waitForBrowserState(() => client.evaluate("typeof window.__releasePrivateOriginal==='function'"),Boolean,"authorized original response held in flight");
          await selectCustomer("Riley Chen");
          await openDocuments();
          await waitForBrowserState(() => client.evaluate(`document.querySelector(${JSON.stringify(panel)})?.textContent.includes('Retention ended')`),Boolean,"other customer has expired archive evidence");
          await client.evaluate("window.__releasePrivateOriginal()");
          await waitForBrowserState(() => client.evaluate("window.__privateOriginalSignal?.aborted===true"),Boolean,"switch aborts the old scope");
          assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(dialog)})?.open || window.__privateDocumentOpener.isConnected`),false,"Late original does not open or focus the old customer");
          await client.evaluate(`[...document.querySelector(${JSON.stringify(panel)}).querySelectorAll('button[aria-label^="Select"]')].find(button=>button.getAttribute('aria-label').includes('back')).click()`);
          await waitForBrowserState(() => client.evaluate(`document.querySelector(${JSON.stringify(panel + ' [role="alert"]')})?.textContent.includes('check admin access')`),Boolean,"Unauthorized archived file remains inaccessible");
          assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(panel + ' [aria-label="Document preview"] img')}) || !!document.querySelector(${JSON.stringify(dialog)})?.open`),false,"Expired and denied bytes are never displayed");
          assert(!documentRequests.includes("synthetic-expired"),"An expired original is never requested");
          assert(documentRequests.includes("synthetic-denied"),"The fixture exercised a fresh denied document request");
        }
        console.log(`PASS embedded private documents at ${width}px, ${geometry.width}px content, exact opener restored after Escape and Close.`);
      }
    }
    async function checkRetentionHistoryInAccountRail() {
      for (const width of [320,390,768,1024,1280,1440]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?visual=1&retention-closures=1`});
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-account-row"]')`),Boolean,"admin Customers directory for retention review");
        await client.evaluate(`(()=>{const row=[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(item=>item.textContent.includes('Jordan Blake'));if(!row)throw Error('Jordan fixture row missing');row.click()})()`);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-account-row"][aria-current="true"]')`),Boolean,"selected Jordan customer row");
        await client.evaluate(`document.querySelector('[data-testid="admin-mobile-profile-tab"]')?.click()`);
        await waitForBrowserState(() => client.evaluate(`(()=>{const docs=document.querySelector('[data-testid="admin-verification-review-action"], [data-testid="admin-account-section-documents"]'),rail=document.querySelector('[data-testid="admin-account-action-rail"]');return{docs:!!docs&&!!docs.getClientRects().length,selected:document.querySelector('[data-testid="admin-account-row"][aria-selected="true"]')?.textContent?.trim()??null,pane:document.querySelector('[data-testid="admin-accounts"]')?.dataset.mobilePane??null,rail:!!rail&&!!rail.getClientRects().length}})()`),state=>state.docs,"selected customer Documents control");
        await client.evaluate(`(()=>{const profile=document.querySelector('[data-testid="admin-mobile-profile-tab"]');if(profile?.getClientRects().length)profile.click();const documents=document.querySelector('[data-testid="admin-verification-review-action"], [data-testid="admin-account-section-documents"]');if(documents?.getAttribute('aria-expanded')!=='true')documents?.click()})()`);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-account-action-rail"] [data-testid="verification-retention-history"]')`),Boolean,"retention review inside actual AccountAdmin rail");
        await client.evaluate(`(async()=>{if(![...document.fonts].some(face=>face.family==='Inter'&&face.status==='loaded')){const fonts=document.createElement('link');fonts.rel='stylesheet';fonts.href='/site-fonts.css';await new Promise((resolve,reject)=>{fonts.onload=resolve;fonts.onerror=resolve;document.head.append(fonts)});const css=document.createElement('style');css.textContent=':root{--font-inter:Inter,"Inter Fallback",sans-serif} body{font-family:var(--font-inter)}';document.head.append(css);await document.fonts.load('14px Inter')}})()`);
        const outer = '[data-testid="admin-account-action-rail"] [data-testid="verification-retention-history"]';
        await client.evaluate(`document.querySelector(${JSON.stringify(outer)}).scrollIntoView({block:'start',behavior:'instant'})`);
        await client.evaluate(`document.querySelector(${JSON.stringify(outer)}+' > details > summary').click()`);
        await client.evaluate(`document.querySelector(${JSON.stringify(outer)}+' [data-testid="rental-closure-evidence"] summary').click()`);
        await client.evaluate(`document.querySelector(${JSON.stringify(outer)}+' [data-testid="case-closure-evidence"] summary').click()`);
        await wait(100);
        const geometry = await client.evaluate(`(()=>{const root=document.querySelector('[data-testid="admin-account-action-rail"]'),review=root?.querySelector('[data-testid="verification-retention-history"]'),rent=review?.querySelector('[data-testid="rental-closure-evidence"]'),caseBox=review?.querySelector('[data-testid="case-closure-evidence"]'),measure=element=>{const box=element?.getBoundingClientRect();return box?{left:box.left,right:box.right,top:box.top,bottom:box.bottom,width:box.width,height:box.height}:null},overflow=[...(review?.querySelectorAll('.reviewFacts dt,.reviewFacts dd')??[])].filter(element=>element.scrollWidth>element.clientWidth+2).map(element=>({label:element.textContent.trim(),client:element.clientWidth,scroll:element.scrollWidth})),placeholders=[...(review?.querySelectorAll('input[placeholder]')??[])].map(input=>input.placeholder);return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,rail:measure(root),review:measure(review),rental:measure(rent),case:measure(caseBox),factsOverflow:overflow,placeholders,rentalOpen:rent?.open,caseOpen:caseBox?.open,customerOnly:!document.querySelector('#renter-chat'),privateLabel:review?.textContent.includes('How document protection works'),errorCount:window.__errors.length}})()`);
        assert(geometry&&geometry.scrollWidth<=width&&geometry.review?.width>0&&geometry.review.left>=0&&geometry.review.right<=width,`Embedded retention history fits the ${width}px admin workspace: ${JSON.stringify(geometry)}`);
        assert.deepEqual(geometry.factsOverflow,[],`Rental and case facts fit without clipping at ${width}px`);
        const misplaced = await client.evaluate(`(() => {
          const review=document.querySelector('[data-testid="admin-account-action-rail"] [data-testid="verification-retention-history"]');
          return [...review.querySelectorAll('[data-testid="rental-closure-evidence"], [data-testid="case-closure-evidence"]')].flatMap(task=>{
            const limits=task.getBoundingClientRect();
            return [...task.querySelectorAll('input, select, button')].map(field=>({box:field.getBoundingClientRect(),label:field.getAttribute('aria-label')||field.textContent})).filter(({box})=>box.right>limits.right+1||box.left<limits.left-1||box.height<44).map(({box,label})=>[label,Math.round(box.width),Math.round(box.height),Math.round(box.right-limits.right)]);
          });
        })()`);
        assert.deepEqual(misplaced,[],`Expanded closure fields and actions stay inside the card with usable hit areas at ${width}px`);
        assert.deepEqual(geometry.placeholders,['Record or source','Record or source'],`Evidence prompts stay legible in the narrow admin rail at ${width}px`);
        assert(geometry.rentalOpen&&geometry.caseOpen&&geometry.customerOnly&&geometry.privateLabel,`Expanded evidence remains admin-only and readable at ${width}px: ${JSON.stringify(geometry)}`);
        assert.deepEqual(await client.evaluate(`window.__errors`),[],`Expanded retention controls render without browser errors at ${width}px`);
        const shot=await client.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(`/tmp/dbc-retention-account-rail-${width}.png`,Buffer.from(shot.data,'base64'));
        console.log(`PASS AccountAdmin retention rail ${width}px: ${geometry.review.width.toFixed(0)}px content, evidence cards expanded, page overflow ${geometry.scrollWidth-width}px.`);
      }
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:320,height:900,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?documents=1&retention-closures=1`});
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="verification-retention-history"]')`),Boolean,"private retention recovery fixture");
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="verification-retention-history"] > details')?.open`),false,"Recovery guidance starts collapsed in the standalone document view");
      await client.evaluate(`document.querySelector('[data-testid="verification-retention-history"] > details > summary').click()`);
      await client.evaluate(`document.querySelector('[data-testid="rental-closure-evidence"] summary').click()`);
      await client.evaluate(`document.querySelector('[data-testid="case-closure-evidence"] summary').click()`);
      await client.evaluate(`document.querySelector('[data-testid="verification-retention-history"]').scrollIntoView({block:'center',behavior:'instant'})`);
      await wait(50);
      fs.writeFileSync('/tmp/dbc-retention-recovery-expanded-320.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      const recovery = await client.evaluate(`(()=>{const review=document.querySelector('[data-testid="verification-retention-history"]'),copy=review.textContent;return{labels:[...review.querySelectorAll('label')].map(label=>label.textContent.trim()),save:[...review.querySelectorAll('button')].map(button=>button.textContent.trim()).filter(text=>text.startsWith('Save ')),rental:review.querySelector('[data-testid="rental-closure-evidence"]')?.open,case:review.querySelector('[data-testid="case-closure-evidence"]')?.open,duplicateCopy:(copy.match(/exact closure times set the 90-day deletion date/ig)||[]).length>1||copy.includes('Verified dates and open cases determine retention')}})()`);
      assert(recovery.rental&&recovery.case&&recovery.save.includes('Save rental date')&&recovery.save.includes('Save case date'),`Expanded recovery provides distinct save actions: ${JSON.stringify(recovery)}`);
      assert(recovery.labels.some(label=>label.startsWith('RentalChoose a rental'))&&recovery.labels.includes('Returned at · local time')&&recovery.labels.includes('Closed at · local time')&&recovery.labels.filter(label=>label==='Evidence checked').length===2,`Expanded recovery uses concise, distinct fields: ${JSON.stringify(recovery.labels)}`);
      assert.equal(recovery.duplicateCopy,false,"Expanded recovery does not repeat the retention explanation");
      const renterRoute=`http://127.0.0.1:${server.address().port}/?renter=1`;
      await client.cmd('Page.navigate',{url:renterRoute});
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('#renter-chat [data-conversation-scope]')`),Boolean,"renter view for retention privacy");
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="verification-retention-history"]')`),false,"Admin retention repair controls never appear in the renter workspace");
    }
    async function captureCustomerWorkspaceReferencePass(pass) {
      for (const width of [320,390,768,1024,1280,1351,1440,1500,1600]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:940,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?visual=1`});
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[data-testid="admin-account-row"]')`),Boolean,"customer directory for visual comparison");
        await client.evaluate(`(()=>{const row=[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(item=>item.textContent.includes('Jordan Blake'));if(!row)throw Error('Jordan fixture row missing');row.click()})()`);
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[data-testid="admin-account-row"][aria-current="true"]')`),Boolean,"selected customer for visual comparison");
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[data-testid="admin-customer-conversation-pane"]')`),Boolean,"customer chat pane");
        const nav=`[data-testid="admin-mobile-workspace-nav"] button`;
        const panes=width<1350?[["directory","Customers","[data-testid=admin-customer-directory]"],["chat","Chat","[data-testid=admin-customer-conversation-pane]"],["profile","Profile","[data-testid=admin-account-action-rail]"]]:[["workspace","","[data-testid=admin-customer-directory]"]];
        for(const [name,label,selector] of panes){
          if(label)await client.evaluate(`(()=>{const button=[...document.querySelectorAll(${JSON.stringify(nav)})].find(item=>item.textContent.trim().startsWith(${JSON.stringify(label)}));if(!button)throw Error('Missing '+${JSON.stringify(label)}+' pane tab');button.click()})()`);
          await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`),Boolean,`${name} pane at ${width}px`);
          await wait(60);
          if(name==="chat"||name==="workspace")await waitForBrowserState(()=>client.evaluate(`(()=>{const images=[...document.querySelectorAll('[data-testid="admin-customer-conversation-pane"] [data-testid="rental-items-in-chat"] img')];return images.length>0&&images.every(image=>image.complete&&image.naturalWidth>0)})()`),Boolean,`real listing photos at ${width}px/${name}`);
          const metrics=await client.evaluate(`(()=>{const root=document.querySelector('[data-testid="admin-accounts"]'),chatNode=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),railNode=document.querySelector('[data-testid="admin-account-action-rail"]'),box=e=>{const r=e?.getBoundingClientRect();return r?{left:Math.round(r.left),right:Math.round(r.right),top:Math.round(r.top),bottom:Math.round(r.bottom),width:Math.round(r.width),height:Math.round(r.height)}:null},composerNode=chatNode?.querySelector('[data-testid="renter-chat-composer"]')??chatNode?.querySelector('textarea[aria-label="Message"]'),chatRect=chatNode?.getBoundingClientRect(),composerRect=composerNode?.getBoundingClientRect(),rentalImages=[...(chatNode?.querySelectorAll('[data-testid="rental-items-in-chat"] img')??[])].map(image=>({src:image.currentSrc||image.src,complete:image.complete,width:image.naturalWidth})),reviewEntry=railNode?.querySelector('[data-testid="admin-verification-review-action"]'),verificationFilter=document.querySelector('[data-testid="admin-account-filter-actions"] summary'),visibleOverflow=[...document.querySelectorAll('[data-testid="admin-customer-directory"], [data-testid="admin-customer-conversation-pane"], [data-testid="admin-account-action-rail"]')].filter(e=>e.getClientRects().length&&e.scrollWidth>e.clientWidth+4).map(e=>({testid:e.dataset.testid,client:e.clientWidth,scroll:e.scrollWidth}));return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight,pane:root?.dataset.mobilePane,directory:box(document.querySelector('[data-testid="admin-customer-directory"]')),chat:box(chatNode),rail:box(railNode),composer:box(composerNode),composerWithinChat:!!chatRect&&!!composerRect&&composerRect.left>=chatRect.left-1&&composerRect.right<=chatRect.right+1,rentalImages,railNoHorizontalOverflow:!!railNode&&railNode.scrollWidth<=railNode.clientWidth+2,reviewLabel:reviewEntry?.textContent.trim()??null,reviewCount:reviewEntry?.querySelector('[data-testid="admin-verification-review-count"]')?.textContent??null,verificationFilter:verificationFilter?.textContent.trim()??null,overflows:visibleOverflow,chatText:chatNode?.innerText.slice(-160)??''}})()`);
          assert(metrics.scrollWidth<=width,`Workspace has no page-wide horizontal scroll at ${width}px/${name}: ${JSON.stringify(metrics)}`);
          if(name==="chat"||name==="workspace")assert(metrics.composerWithinChat&&metrics.rentalImages.length>=1&&metrics.rentalImages.every(image=>image.complete&&image.width>0),`Chat composer and real rental photos fit and render at ${width}px/${name}: ${JSON.stringify(metrics)}`);
          if(width>=1351&&name==="workspace"){
            if(width<1440)assert(metrics.directory?.width>=250&&metrics.chat?.width>=500&&metrics.rail?.width===0,`The ${width}px compact desktop keeps a roomy chat and opens account actions from its drawer: ${JSON.stringify(metrics)}`);
            else {
              const railControlsFit=await client.evaluate(`(()=>{
                const rail=document.querySelector('[data-testid="admin-account-action-rail"]'), bounds=rail.getBoundingClientRect();
                const controls=[...rail.querySelectorAll('[data-testid="admin-account-profile-sections"] > button')];
                return controls.length===5&&controls.every(button=>{
                  const box=button.getBoundingClientRect(),label=button.firstElementChild,indicator=button.lastElementChild;
                  return box.left>=bounds.left&&box.right<=bounds.right&&box.height>=38
                    &&label.scrollWidth<=label.clientWidth+1&&label.getBoundingClientRect().right<=indicator.getBoundingClientRect().left+1;
                });
              })()`);
              assert(metrics.directory?.width>=300&&metrics.chat?.width>=540&&metrics.chat.width>metrics.directory.width&&metrics.chat.width>metrics.rail?.width&&metrics.composer?.width>=400&&railControlsFit,`Desktop keeps chat widest and fits every profile control at ${width}px: ${JSON.stringify({ ...metrics, railControlsFit })}`);
            }
          }
          if(name==="profile"||(name==="workspace"&&width>=1440))assert(metrics.railNoHorizontalOverflow&&metrics.reviewLabel?.startsWith('Verification')&&metrics.reviewCount==='1'&&metrics.verificationFilter?.includes('Verification status'),`Verification review is consolidated into one profile section and remains distinct from the directory status filter at ${width}px/${name}: ${JSON.stringify(metrics)}`);
          fs.writeFileSync(`/tmp/dbc-admin-workspace-reference-${pass}-${width}-${name}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          console.log(`VISUAL ${pass} ${width}px ${name}: directory=${metrics.directory?.width??0}, chat=${metrics.chat?.width??0}, rail=${metrics.rail?.width??0}, viewport overflow=${metrics.scrollWidth-width}px`);
        }
      }
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:1440,height:940,deviceScaleFactor:1,mobile:false});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?visual=1`});
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[data-testid="admin-account-row"]')`),Boolean,"customer directory for expanded account panels");
      await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake'))?.click())()`);
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[data-testid="admin-account-action-rail"]')`),Boolean,"expanded account action rail");
      const captureExpandedPanel=async(key,label)=>{
        const toggle=key==="membership"?'[data-testid="admin-membership-summary"]':key==="documents"?'[data-testid="admin-verification-review-action"], [data-testid="admin-account-section-documents"]':`[data-testid="admin-account-section-${key}"]`;
        await client.evaluate(`document.querySelector(${JSON.stringify(toggle)})?.click()`);
        await waitForBrowserState(()=>client.evaluate(`document.querySelector('#customer-action-content')?.hidden===false`),Boolean,`${label} account panel`);
        await wait(60);
        const panel=await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),content=document.querySelector('#customer-action-content');return{railWidth:rail?.clientWidth,railScrollWidth:rail?.scrollWidth,contentWidth:content?.clientWidth,contentScrollWidth:content?.scrollWidth,section:content?.innerText.slice(0,240),bodyVisible:content?.hidden===false}})()`);
        assert(panel.bodyVisible&&panel.railScrollWidth<=panel.railWidth+2&&panel.contentScrollWidth<=panel.contentWidth+2,`${label} account panel fits its rail without horizontal overflow: ${JSON.stringify(panel)}`);
        fs.writeFileSync(`/tmp/dbc-admin-workspace-expanded-${pass}-${key}-1440.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        if(key==="rentals"){
          await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-actions"]')?.click()`);
          await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[data-testid="admin-selected-rental-actions"]')`),Boolean,"rental action controls");
          await wait(100);
          const actions=await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),content=document.querySelector('#customer-action-content'),images=[...content.querySelectorAll('img')].map(image=>({loaded:image.complete&&image.naturalWidth>0,alt:image.alt,src:image.currentSrc||image.src,complete:image.complete,loading:image.loading,visible:!!image.getClientRects().length})),late=content.querySelector('[data-testid="admin-late-offer"]'),trigger=late?.querySelector('[data-testid="admin-late-extension-open"]'),copy=trigger?.querySelector('span.min-w-0'),extension=content.querySelector('[data-testid="extension-request-expander"]');return{railWidth:rail.clientWidth,railScrollWidth:rail.scrollWidth,contentWidth:content.clientWidth,contentScrollWidth:content.scrollWidth,duplicateBookingFacts:!!content.querySelector('[aria-label="Booked equipment and handover"]'),images,lateOffer:late&&trigger?{containerWidth:late.getBoundingClientRect().width,triggerWidth:trigger.getBoundingClientRect().width,copyWidth:copy.getBoundingClientRect().width,copyScrollWidth:copy.scrollWidth,copyHeight:copy.getBoundingClientRect().height,writingMode:getComputedStyle(copy).writingMode}:null,extensionRequest:{open:extension?.open??null,summary:extension?.querySelector('summary')?.textContent.trim()??null},labels:[...content.querySelectorAll('button')].map(button=>button.textContent.trim()).filter(Boolean)}})()`);
          // Images in collapsed details are lazy-loaded only when opened.
          // Open each ancestor in the actual UI before asserting its photo.
          await client.evaluate(`(()=>{window.__openedPhotoDetails=[];for(const image of document.querySelectorAll('#customer-action-content img')){const ancestors=[];for(let p=image.parentElement;p&&p.id!=='customer-action-content';p=p.parentElement)if(p instanceof HTMLDetailsElement&&!p.open)ancestors.push(p);for(const detail of ancestors.reverse()){detail.querySelector(':scope > summary')?.click();window.__openedPhotoDetails.push(detail);}image.scrollIntoView({block:'center',behavior:'instant'});}})()`);
          await waitForBrowserState(()=>client.evaluate(`(()=>{const images=[...document.querySelectorAll('#customer-action-content img')];return images.length>0&&images.every(image=>image.complete&&image.naturalWidth>0)})()`),Boolean,"expanded rental listing photos");
          await client.evaluate(`window.__openedPhotoDetails.reverse().forEach(detail=>detail.querySelector(':scope > summary')?.click());delete window.__openedPhotoDetails`);
          assert(actions.railScrollWidth<=actions.railWidth+2&&actions.contentScrollWidth<=actions.contentWidth+2&&actions.duplicateBookingFacts===false,`Rental management uses the central booking summary without duplicated facts and fits the action rail: ${JSON.stringify(actions)}`);
          assert(actions.railScrollWidth<=actions.railWidth+2&&actions.contentScrollWidth<=actions.contentWidth+2&&actions.duplicateBookingFacts===false,`Rental management uses the central booking summary without duplicated facts and fits the action rail: ${JSON.stringify(actions)}`);
          assert(actions.lateOffer&&actions.lateOffer.copyWidth>=64&&actions.lateOffer.copyHeight<120&&actions.lateOffer.writingMode==='horizontal-tb',`Late-return controls retain readable horizontal copy in the narrow account rail: ${JSON.stringify(actions.lateOffer)}`);
          assert(actions.extensionRequest.open===false&&/Awaiting team approval/.test(actions.extensionRequest.summary??''),`The account rail keeps the active extension status visible but its secondary details collapsed: ${JSON.stringify(actions.extensionRequest)}`);
          fs.writeFileSync(`/tmp/dbc-admin-workspace-expanded-${pass}-rental-actions-1440.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
        if(key==="billing"){
          for(const [tab,testId] of [["invoices","admin-billing-view-invoices"],["credits","admin-billing-view-credits"]]){
            await client.evaluate(`document.querySelector('[data-testid="${testId}"]')?.click()`);
            await wait(100);
            const billing=await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),content=document.querySelector('#customer-action-content');return{railWidth:rail.clientWidth,railScrollWidth:rail.scrollWidth,contentWidth:content.clientWidth,contentScrollWidth:content.scrollWidth,active:[...content.querySelectorAll('[data-testid^="admin-billing-view-"][aria-pressed="true"]')].map(item=>item.textContent.trim()),copy:content.innerText.slice(0,320),photos:[...content.querySelectorAll('img')].map(image=>({loaded:image.complete&&image.naturalWidth>0,alt:image.alt}))}})()`);
            assert(billing.railScrollWidth<=billing.railWidth+2&&billing.contentScrollWidth<=billing.contentWidth+2&&billing.active.length===1&&billing.photos.every(image=>image.loaded),`${tab} billing view fits the rail and keeps one active view: ${JSON.stringify(billing)}`);
            fs.writeFileSync(`/tmp/dbc-admin-workspace-expanded-${pass}-billing-${tab}-1440.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          }
        }
        await client.evaluate(`document.querySelector(${JSON.stringify(toggle)})?.click()`);
        await waitForBrowserState(()=>client.evaluate(`document.querySelector('#customer-action-content')?.hidden===true`),Boolean,`${label} panel closes`);
      };
      for(const [key,label] of [["overview","Contact"],["rentals","Rentals"],["documents","Verification documents"],["billing","Billing"],["safety","Notes and safety"],["membership","Membership"]]) await captureExpandedPanel(key,label);
      await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter=1`});
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('#renter-chat [data-conversation-scope]')`),Boolean,'renter workspace for admin-control boundary comparison');
      await wait(350);
      const renterBoundary=await client.evaluate(`(()=>({adminRail:!!document.querySelector('[data-testid="admin-account-action-rail"]'),reviewAction:!!document.querySelector('[data-testid="admin-verification-review-action"]'),kitBuilder:!!document.querySelector('[data-testid="admin-build-checkout-cart"]'),width:innerWidth,scrollWidth:document.documentElement.scrollWidth}))()`);
      assert.equal(renterBoundary.adminRail||renterBoundary.reviewAction||renterBoundary.kitBuilder,false,`Customer chat never exposes admin profile controls: ${JSON.stringify(renterBoundary)}`);
      assert(renterBoundary.scrollWidth<=renterBoundary.width,`Customer chat has no page-wide horizontal overflow: ${JSON.stringify(renterBoundary)}`);
      fs.writeFileSync(`/tmp/dbc-admin-workspace-reference-${pass}-390-renter.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      console.log(`VISUAL ${pass} 390px renter boundary: no admin controls, viewport overflow=${renterBoundary.scrollWidth-renterBoundary.width}px`);
    }
    if (process.env.DBC_LINKED_DOCUMENTS_WORKSPACE_ONLY === "1") {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?linked-documents=1` });
      await waitForBrowserState(() => client.evaluate(`!!window.__renderLinkedDocumentsWorkspace`), Boolean, "linked documents fixture");
      await client.evaluate(`window.__renderLinkedDocumentsWorkspace()`);
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#linked-documents-workspace [aria-label="Rental workspace sections"]')`), Boolean, "rental workspace");
      await client.evaluate(`[...document.querySelectorAll('#linked-documents-workspace [aria-label="Rental workspace sections"] button')].find(button=>button.textContent.includes('Verification'))?.click()`);
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#linked-documents-workspace [data-testid="rental-open-customer-documents"]')`), Boolean, "customer documents link");
      assert.equal(await client.evaluate(`!!document.querySelector('#linked-documents-workspace [data-testid="retained-documents-page"]')`), false, "Linked rental avoids duplicating the archive");
      await client.evaluate(`document.querySelector('#linked-documents-workspace [data-testid="rental-open-customer-documents"]').click()`);
      assert.deepEqual(await client.evaluate('window.__linkedDocumentsTarget'), {accountId:"account-jordan",email:"jordan@example.invalid",bookingId:"booking-camera",controlId:"documents"});
      return;
    }
    if (process.env.DBC_EMBEDDED_DOCUMENTS_FOCUS_ONLY === "1") {
      await checkEmbeddedDocumentsFocus();
      return;
    }
    if (process.env.DBC_RETENTION_WORKSPACE_ONLY === "1") {
      await checkRetentionHistoryInAccountRail();
      return;
    }
    if (process.env.DBC_CUSTOMER_SCROLL_GEOMETRY_ONLY === "1") {
      for (const [width, height] of [[320, 568], [390, 844], [768, 900], [1280, 720], [1440, 900], [1600, 1000]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?scroll-geometry=${width}` });
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-account-row"]')`), Boolean, "customer directory");
        await client.evaluate(`document.querySelector('[data-testid="admin-account-row"]').click()`);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-customer-conversation-pane"]')`), Boolean, "customer conversation");
        if (width <= 1100) await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Chat')).click()`);
        await wait(100);
        const layout = await client.evaluate(`(()=>{const pane=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),composer=pane?.querySelector('[data-testid="renter-chat-composer"]')??pane?.querySelector('textarea[aria-label="Message"]'),messages=pane?.querySelector('.management-conversation-messages'),rect=node=>{const r=node?.getBoundingClientRect();return r&&{top:r.top,bottom:r.bottom,height:r.height}};return {viewport:innerHeight,document:document.documentElement.scrollHeight,pane:rect(pane),composer:rect(composer),messages:rect(messages),messageOverflow:messages&&getComputedStyle(messages).overflowY}})()`);
        assert(layout.pane && layout.composer && layout.messages, `Chat geometry exists at ${width}px`);
        assert(layout.composer.top >= layout.pane.top && layout.composer.bottom <= layout.pane.bottom + 1,
          `The composer stays inside the chat pane at ${width}×${height}: ${JSON.stringify(layout)}`);
        assert(layout.messages.height >= 80 && layout.messageOverflow === "auto",
          `The message list remains usable and scrollable at ${width}×${height}: ${JSON.stringify(layout)}`);
        console.log("SCROLL", width, height, JSON.stringify(layout));
      }
      return;
    }
    if (process.env.DBC_CUSTOMER_VISUAL_PASS === "1") {
      await captureCustomerWorkspaceReferencePass(process.env.DBC_CUSTOMER_VISUAL_PASS_NAME??"pass1");
      return;
    }
    if (process.env.DBC_ENQUIRY_WORKSPACE_ONLY === "1") {
      const tabs = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')]`;
      const button = `document.querySelector('[data-testid="admin-review-equipment-enquiry"]')`;
      const panel = `document.querySelector('[data-testid="admin-equipment-enquiry-review"]')`;
      const calls = `window.__mutationCalls.filter(x=>x.ref==='rentalAdditions.start')`;
      for (const [width, pending] of [[1500, false], [390, false], [390, true]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:940,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?equipment-enquiry=1${pending ? '&enquiry-pending=1' : ''}`});
        await waitForBrowserState(()=>client.evaluate('!!document.querySelector("[data-testid=admin-account-row]")'),Boolean,"customer directory");
        await client.evaluate('document.querySelector("[data-testid=admin-account-row]").click()');
        await waitForBrowserState(()=>client.evaluate(tabs+'.some(e=>e.textContent.includes("Sony FX3"))'),Boolean,"rental tabs");
        await client.evaluate(tabs+'.find(e=>e.textContent.includes("Sony FX3")).click()');
        await waitForBrowserState(()=>client.evaluate(`!!${button}`),Boolean,"staff enquiry action in owning chat");
        const chatCard = `document.querySelector('[data-testid="equipment-addition-enquiry"]')`;
        await client.evaluate(`${chatCard}.scrollIntoView({block:'center',behavior:'instant'})`);
        await waitForBrowserState(()=>client.evaluate(`(${chatCard}.querySelector('img')?.naturalWidth??0)>0`),Boolean,"the requested listing photo loads in the owning chat");
        assert.match(await client.evaluate(`${chatCard}.innerText`),/2 × Sony 24–70mm GM \+ variable ND[\s\S]*3.*4 Jan/);
        assert.equal(await client.evaluate(`${button}.closest('[data-testid="equipment-addition-enquiry"]')===${chatCard}`),true);
        assert.equal(await client.evaluate(`${calls}.length`),0);
        await client.evaluate(`${button}.click()`);
        await waitForBrowserState(()=>client.evaluate(`!!${panel}`),Boolean,"existing admin rental tools show the enquiry");
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-managed-rental-select"]')?.value`),"booking-camera");
        if (pending) {
          await waitForBrowserState(()=>client.evaluate(`${panel}.innerText.includes('Wait for Didit')`),Boolean,"paid pending verification message");
          assert.equal(await client.evaluate(`document.querySelector('[data-testid="rental-change-submit"]').disabled`),true);
          assert.equal(await client.evaluate(`window.__queryCalls.filter(x=>x.ref==='rentalAdditionState.preview').length`),0);
          continue;
        }
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[data-testid="admin-equipment-enquiry-price"]')`),Boolean,"exact price preview");
        assert.match(await client.evaluate(`${panel}.innerText`),/2× Sony 24–70mm GM \+ variable ND/);
        assert.match(await client.evaluate(`${panel}.innerText`),/3 Jan.*4 Jan/s);
        assert.match(await client.evaluate(`${panel}.innerText`),/£84.00/);
        assert.equal(await client.evaluate(`${panel}.querySelector('img')?.getAttribute('src')`),lensListingPhoto);
        assert(await client.evaluate(`${panel}.scrollWidth<=${panel}.clientWidth+1`),"Equipment quote fits the action rail");
        assert.equal(await client.evaluate(`${calls}.length`),0,"Review by itself sends no quote");
        await client.evaluate(`${panel}.scrollIntoView({block:'center',behavior:'instant'})`);
        const shot=await client.cmd("Page.captureScreenshot",{format:"png"});
        fs.writeFileSync(`/tmp/dbc-enquiry-handoff-${width}.png`,Buffer.from(shot.data,"base64"));
        if (width < 600) {
          await client.evaluate(tabs+'.find(e=>e.textContent.includes("Sony FX3")===false&&e.textContent.includes("24–70mm")).click()');
          await waitForBrowserState(()=>client.evaluate(`!${panel}`),Boolean,"changing rental removes the old enquiry");
          assert.equal(await client.evaluate(`${calls}.length`),0);
          continue;
        }
        await client.evaluate(`document.querySelector('[data-testid="rental-change-submit"]').click()`);
        await waitForBrowserState(()=>client.evaluate(`${calls}.length===1`),Boolean,"explicit staff quote send");
        const sent=await client.evaluate(`${calls}[0].args`);
        assert.equal(sent.bookingId,"booking-camera");
        assert.equal(sent.enquiryMessageId,"equipment-enquiry-fixture");
        assert.equal(sent.qty,2);
        assert.equal(sent.start,Date.UTC(2030,0,3));
        assert.equal(sent.end,Date.UTC(2030,0,4));
        assert.equal(sent.expectedQuote,"enquiry-price-snapshot");
        assert.equal(sent.expectedSnapshot,"enquiry-booking-snapshot");
        await waitForBrowserState(()=>client.evaluate(`document.body.innerText.includes('Equipment quote sent for the renter to review.')`),Boolean,"staff send acknowledgement");
      }
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:1500,height:940,deviceScaleFactor:1,mobile:false});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?equipment-enquiry=1`});
      await waitForBrowserState(()=>client.evaluate(`typeof window.__renderOperatorInbox==='function'`),Boolean,"operator workspace fixture");
      await client.evaluate(`window.__renderOperatorInbox()`);
      const inboxButton = `document.querySelector('#operator-root [data-testid="admin-review-equipment-enquiry"]')`;
      await waitForBrowserState(()=>client.evaluate(`!!${inboxButton}`),Boolean,"equipment enquiry in full inbox");
      await client.evaluate(`${inboxButton}.click()`);
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('#operator-root [data-testid="inbox-manage-rental"][open] [data-testid="admin-equipment-enquiry-price"]')`),Boolean,"full inbox opens existing selected rental tools with exact quote");
      assert.equal(await client.evaluate(`${calls}.length`),0,"Full inbox review also requires a separate send click");
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?renter=1&extension=1&equipment-enquiry=1`});
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[data-message-id="equipment-enquiry-fixture"]')`),Boolean,"renter can see their submitted enquiry");
      assert.equal(await client.evaluate(`!!${button} || !!${panel}`),false,"Renter does not get admin draft or send controls");
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[data-testid="equipment-addition-enquiry"] img[alt="Sony 24–70mm GM + variable ND listing photo"]')`),Boolean,"renter sees the real equipment enquiry card");
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?renter=1&extension=1&equipment-enquiry=1&legacy-enquiry=1`});
      await waitForBrowserState(()=>client.evaluate(`document.querySelector('[data-testid="equipment-addition-enquiry"]')?.innerText.includes('Can I add two Sony')`),Boolean,"legacy enquiries preserve the original message without a fabricated photo");
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="equipment-addition-enquiry"] img')||!!${button}`),false);
      console.log("PASS staff enquiry browser: Customers and full Inbox, exact items/dates, listing photo, manual send, scope reset, pending Didit, renter cannot review admin quote. Synthetic checkout transport only.");
      return;
    }
    if (process.env.DBC_ACTIVE_REPLACEMENT_ONLY === '1') {
      const base = `http://127.0.0.1:${server.address().port}/`;
      const check = (expression, label) => waitForBrowserState(() => client.evaluate(expression), Boolean, label, 15_000);
      for (const [width, stale] of [[320, false], [1280, true]]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`${base}?active-replacement=1${stale?'&stale-replacement=1':''}`});
        await check("typeof window.__renderOperatorInbox==='function'", 'inbox fixture');
        await client.evaluate('window.__activeCameraReturn=true;window.__renderOperatorInbox()');
        const reviewButton = "#operator-root [data-testid='admin-review-active-replacement']";
        const panel = "#operator-root [data-testid='active-exchange-quote'][open]";
        await check(`!!document.querySelector(${JSON.stringify(reviewButton)})`, 'replacement enquiry in staff chat');
        assert.equal(await client.evaluate("!!document.querySelector('#operator-root [data-testid=active-replacement-enquiry] img')"),true);
        await client.evaluate(`document.querySelector(${JSON.stringify(reviewButton)}).click()`);
        await check(`!!document.querySelector(${JSON.stringify(panel+' [data-testid=active-replacement-review]')})`, 'existing active exchange review');
        await check(`document.querySelector(${JSON.stringify(panel+' [data-testid=active-replacement-review] [role=status]')})?.textContent.includes(${JSON.stringify(stale?'can’t be matched':'display will not turn on')})`, 'current exact request state');
        const query = await client.evaluate("window.__queryCalls.find(call=>call.ref==='rentalRequests.activeReplacementReview')?.args");
        assert.deepEqual(query,{token:'synthetic-admin',bookingId:'booking-camera',messageId:'replacement-enquiry-fixture'});
        const applySelection=panel+" [data-testid=active-replacement-review] > button";
        if (!stale) await client.evaluate(`document.querySelector(${JSON.stringify(applySelection)}).click()`);
        else assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(applySelection)})`),false);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(panel+' [data-testid=exchange-current-item]')})?.value`),stale?'':'0');
        assert.deepEqual(await client.evaluate("window.__mutationCalls.filter(call=>call.ref!=='rentalChat.markRead').map(call=>call.ref)"),[]);
        if (!stale) {
          const outcomePanel = panel + " [data-testid=active-replacement-review] > details";
          await client.evaluate(`(()=>{
            const details=document.querySelector(${JSON.stringify(outcomePanel)}), input=details.querySelector('textarea');
            details.open=true;
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'No spare today. Please let us know if this is urgent.');
            input.dispatchEvent(new Event('input',{bubbles:true}));
          })()`);
          await check(`document.querySelector(${JSON.stringify(outcomePanel+' button[type=submit]')})?.disabled===false`, 'explicit staff response is ready');
          await client.evaluate(`document.querySelector(${JSON.stringify(outcomePanel+' button[type=submit]')}).click()`);
          const replies = await client.evaluate("window.__mutationCalls.filter(call=>call.ref==='rentalRequests.resolveActiveReplacement').map(call=>call.args)");
          assert.deepEqual(replies,[{token:'synthetic-admin',bookingId:'booking-camera',messageId:'replacement-enquiry-fixture',decision:'declined',note:'No spare today. Please let us know if this is urgent.'}]);
          assert.deepEqual(await client.evaluate("window.__mutationCalls.filter(call=>!['rentalRequests.resolveActiveReplacement','rentalChat.markRead'].includes(call.ref)).map(call=>call.ref)"),[]);
        }
      }
      await client.cmd('Page.navigate',{url:`${base}?active-replacement=1&renter=1&extension=1`});
      await check("!!document.querySelector('[data-testid=gaffer-renter-action-open]')", 'renter Gaffer replacement shortcut');
      await client.evaluate("document.querySelector('[data-testid=gaffer-renter-action-open]').click()");
      await check("!!document.querySelector('[data-testid=active-replacement-form]')", 'renter replacement form');
      assert.equal(await client.evaluate("document.querySelectorAll('[data-testid=active-replacement-form] input[type=radio]').length"),1);
      await client.evaluate(`(()=>{
        const form=document.querySelector('[data-testid=active-replacement-form]'), input=form.querySelector('textarea');
        form.querySelector('input').click();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'The display will not turn on.');
        input.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      const send = "document.querySelector('[data-testid=active-replacement-form] button[type=submit]')";
      await check(`(${send})?.disabled===false`, 'complete scoped request');
      await client.evaluate(`(${send}).click()`);
      await check(`(${send})?.textContent.includes('Retry same request')`, 'unknown receipt can retry');
      await client.evaluate(`(${send}).click()`);
      await check("document.querySelector('[data-testid=active-replacement-form] [role=status]')?.textContent.includes('Request sent')", 'acknowledgement');
      const attempts = await client.evaluate("window.__mutationCalls.filter(call=>call.ref==='rentalRequests.requestActiveReplacement').map(call=>call.args)");
      assert.equal(attempts.length,2);
      assert.deepEqual(attempts[0],attempts[1]);
      assert.equal(attempts[0].selectionKey,'collected-camera-key');
      assert.equal(attempts[0].bookingId,'booking-camera');
      assert.equal(await client.evaluate("window.__queryCalls.some(call=>call.ref==='rentalRequests.activeReplacementReview')"),false);
      console.log('PASS active replacement chat at 320px and 1280px: collected item, exact replay, current/stale staff review and no settlement writes.');
      return;
    }
    if (process.env.DBC_EQUIPMENT_SHORTCUT_ONLY === '1') {
      for (const [width, active] of [[320,true],[1280,true],[1280,false]]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
        await waitForBrowserState(()=>client.evaluate('typeof window.__renderOperatorInbox'),state=>state==='function','rental inbox fixture');
        await client.evaluate(`window.__activeCameraReturn=${active};window.__renderOperatorInbox()`);
        const gaffer = '#operator-root [aria-label="Question for Gaffer"]';
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(gaffer)})`),Boolean,'selected rental Gaffer');
        await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(gaffer)});input.closest('details').open=true;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Open the equipment change form');input.dispatchEvent(new Event('input',{bubbles:true}));input.closest('form').requestSubmit()})()`);
        const shortcut = `[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent==='Open Change equipment')`;
        await waitForBrowserState(()=>client.evaluate(`!!(${shortcut})`),Boolean,'Gaffer equipment shortcut');
        await client.evaluate(`(${shortcut}).click()`);
        const target = active ? 'active-exchange-quote' : 'admin-equipment-change';
        const lookupTarget = `document.querySelector('#operator-root [data-testid="${target}"]')`;
        await waitForBrowserState(()=>client.evaluate(`(${lookupTarget})?.open===true`),Boolean,`${width}px opens ${target}`,20);
        fs.writeFileSync(`/tmp/dbc-gaffer-equipment-shortcut-${width}-${active?'active':'confirmed'}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const state = await client.evaluate(`(()=>{const panel=${lookupTarget};const bounds=panel.getBoundingClientRect();return {focus:document.activeElement===panel.querySelector('summary'),fits:bounds.left>=0&&bounds.right<=innerWidth&&panel.scrollWidth<=panel.clientWidth+1,layout:{left:bounds.left,right:bounds.right,width:innerWidth,scroll:panel.scrollWidth,client:panel.clientWidth},booking:window.__mutationCalls.find(call=>call.ref==='adminGaffer.answer')?.args.bookingId,writes:window.__mutationCalls.filter(call=>!['adminGaffer.answer','rentalChat.markRead'].includes(call.ref)).map(call=>call.ref)}})()`);
        const {layout,...result} = state;
        assert.deepEqual(result,{focus:true,fits:true,booking:'booking-camera',writes:[]},`${width}px ${target} ${JSON.stringify(layout)}`);
      }
      console.log('PASS Gaffer equipment shortcut opens active and confirmed rentals without submitting a draft');
      return;
    }
    if (process.env.DBC_HANDOVER_DRAFT_ONLY === '1') {
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?handover-draft=1`});
      await waitForBrowserState(()=>client.evaluate('typeof window.__renderItemCreditTools'),state=>state==='function','rental actions bootstrap');
      await client.evaluate('window.__renderItemCreditTools()');
      const pickup='[data-testid="rental-action-pickup"]',confirm='[data-testid="confirm-item-handover"]',quantity='input[aria-label^="Quantity handed over"]';
      await waitForBrowserState(()=>client.evaluate(`document.querySelector(${JSON.stringify(pickup)})?.disabled===false`),Boolean,'pickup action');
      const toggle=()=>client.evaluate(`document.querySelector(${JSON.stringify(pickup)}).click()`);
      await toggle();
      await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(quantity)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'1');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(confirm)})?.disabled`),false);
      await toggle();
      await toggle();
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(quantity)})?.value`),'0','Reopening starts with fresh pickup quantities');
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(confirm)})?.disabled`),true,'An abandoned draft cannot be submitted');
      const setQuantity=value=>client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(quantity)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await setQuantity('1');
      await client.evaluate('window.__handoverSnapshot="new-handover-revision"');
      await setQuantity('');
      await setQuantity('1');
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(confirm)})?.disabled`),true,'A live rental change blocks an unsent pickup draft');
      assert.match(await client.evaluate('document.body.innerText'),/Rental details changed/);
      await toggle();
      await toggle();
      await setQuantity('1');
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(confirm)})?.disabled`),false,'A new draft uses the current rental revision');
      await toggle();
      await client.evaluate('window.__handoverCorrection=2;window.__renderItemCreditTools()');
      const correctionToggle=`document.querySelector('[data-testid="rental-action-pickup-correction"]')`;
      await waitForBrowserState(()=>client.evaluate(`!!(${correctionToggle})`),Boolean,'correction action');
      await client.evaluate(`(${correctionToggle}).click()`);
      const enterCorrection=(intendedQuantity,reason)=>client.evaluate(`(()=>{const quantity=document.querySelector('input[aria-label^="Incorrect quantity"]');const note=[...document.querySelectorAll('label')].find(label=>label.textContent.trim()==='Reason').querySelector('input');for(const [input,value] of [[quantity,${JSON.stringify(intendedQuantity)}],[note,${JSON.stringify(reason)}]]){Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}})()`);
      const saveCorrection=`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Save pickup correction'))`;
      await enterCorrection('1','One item was recorded twice');
      assert.equal(await client.evaluate(`(${saveCorrection})?.disabled`),false);
      await client.evaluate('window.__handoverCorrection=3');
      await enterCorrection('1','Checked one duplicate against the case');
      assert.equal(await client.evaluate(`(${saveCorrection})?.disabled`),true,'A live handover change blocks a stale correction');
      assert.match(await client.evaluate('document.body.innerText'),/Recorded quantities changed/);
      await client.evaluate(`(${correctionToggle}).click()`);
      await client.evaluate(`(${correctionToggle}).click()`);
      await enterCorrection('1','Checked one duplicate against the case');
      assert.equal(await client.evaluate(`(${saveCorrection})?.disabled`),false,'The refreshed totals can be corrected');
      await client.evaluate('window.__renderOperatorInbox()');
      const inboxGaffer = '#operator-root [aria-label="Question for Gaffer"]';
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(inboxGaffer)})`),Boolean,'full inbox Gaffer for selected rental');
      const beforeShortcut = await client.evaluate('window.__mutationCalls.filter(call=>call.ref==="bookings.adminSetStatus").length');
      await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(inboxGaffer)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Open the pickup correction form');input.dispatchEvent(new Event('input',{bubbles:true}));input.closest('form').requestSubmit();})()`);
      const shortcut = `[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent==='Open Pickup correction')`;
      await waitForBrowserState(()=>client.evaluate(`!!(${shortcut})`),Boolean,'Gaffer shortcut');
      await client.evaluate(`(${shortcut}).click()`);
      await waitForBrowserState(()=>client.evaluate(`document.querySelector('#operator-root [data-testid="rental-action-pickup-correction"]')?.getAttribute('aria-expanded')==='true'`),Boolean,'existing pickup correction form opens');
      assert.equal(await client.evaluate('window.__mutationCalls.filter(call=>call.ref==="bookings.adminSetStatus").length'),beforeShortcut,'The full inbox shortcut never writes a handover correction');
      assert.equal(await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent==='Save pickup correction')?.disabled`),true,'The selected rental still needs a quantity and a reason before confirmation');
      await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-inbox-open-documents"]').click()`);
      assert.deepEqual(await client.evaluate('window.__accountControlTarget'),{accountId:'account-jordan',email:'jordan@example.invalid',bookingId:'booking-camera',controlId:'documents'},'Messages routes documents to the selected Customers profile');
      await client.evaluate('window.__renderFocusedAccount(window.__accountControlTarget)');
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('#focused-account-root [data-testid="admin-account-section-documents"][aria-expanded="true"], #focused-account-root [data-testid="admin-verification-review-action"][aria-expanded="true"]')`),Boolean,'the customer verification documents section opens');
      console.log('PASS reopening a pickup form starts a fresh draft');
      return;
    }
    if (process.env.DBC_PICKUP_STOCK_CONTROL_ONLY === '1') {
      for (const width of [320, 1500]) {
        await client.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?pickup-stock-control=1`});
        await waitForBrowserState(()=>client.evaluate('typeof window.__renderOperatorInbox'),state=>state==='function','pickup stock inbox fixture');
        await client.evaluate('window.__renderOperatorInbox()');
        const finder = '#operator-root [data-testid="admin-control-search"]';
        const warning = '#operator-root [data-testid="rental-pickup-stock-review"]';
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(finder)})`),Boolean,'selected rental finder');
        await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(finder)});input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'stock blocking collection');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        const match = '#operator-root [data-testid="admin-control-pickup-stock-review"]';
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(match)})`),Boolean,'stock review result');
        await client.evaluate(`document.querySelector(${JSON.stringify(match)}).click()`);
        await waitForBrowserState(()=>client.evaluate(`document.activeElement?.dataset.testid==='rental-pickup-stock-review'`),Boolean,'real warning receives focus');
        const display = await client.evaluate(`(()=>{const row=document.querySelector(${JSON.stringify(warning)}), bounds=row.getBoundingClientRect();return {text:row.textContent,pickupBlocked:document.querySelector('#operator-root [data-testid="rental-action-pickup"]')?.disabled, fits:bounds.left>=0 && bounds.right<=innerWidth};})()`);
        assert.match(display.text,/Check this rental in Rental Manager before recording pickup/);
        assert.equal(display.pickupBlocked,true);
        assert.equal(display.fits,true);
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref!=='rentalChat.markRead').length`),0,'Opening the warning remains read-only');
        fs.writeFileSync(`/tmp/dbc-pickup-stock-control-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('#operator-root [aria-label="Close booking details and controls"]').click()`);
        await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Rental management controls"]').getAttribute('aria-hidden') === 'true'`), Boolean, 'blocked pickup search starts from closed drawer');
        await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(finder)});input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Mark picked up');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        const pickup = '#operator-root [data-testid="admin-control-record-pickup"]';
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(pickup)})`), Boolean, 'pickup search result');
        await client.evaluate(`document.querySelector(${JSON.stringify(pickup)}).click()`);
        await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root [role="status"]')].some(node=>!node.matches(${JSON.stringify(warning)}) && node.textContent.includes('Check this rental in Rental Manager before recording pickup'))`), Boolean, 'finder gives the existing stock blocker before recording pickup');
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref!=='rentalChat.markRead').length`), 0, 'Searching disabled pickup performs no handover or money operation');
      }
      console.log('PASS the admin inbox finds and focuses the selected rental stock warning without recording pickup.');
      return;
    }
    if (process.env.DBC_HANDOVER_WORKSPACE_ONLY === '1') {
      for (const [width, legs] of [[320,'one_way'],[1500,'round_trip']]) {
        await client.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/`});
        await waitForBrowserState(() => client.evaluate('typeof window.__renderHandoverWorkspace'), state => state==='function', 'rental workspace fixture bootstrap');
        await client.evaluate(`window.__workspaceHandover=${JSON.stringify(legs)};window.__renderHandoverWorkspace()`);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#handover-workspace-root [data-testid="admin-handover-summary"]')`), Boolean,'delivery handover facts');
        const view = await client.evaluate(`(()=>{
          const workspace=document.querySelector('#handover-workspace-root [aria-label="Rental workspace"]');
          const cards=[...workspace.querySelectorAll('[data-testid="admin-handover-summary"],[aria-label="Fulfilment details"]')];
          return {
            count:cards.length,
            text:cards.map(card=>card.innerText).join(' '),
            returnHeading:cards[0]?.querySelector('[data-testid="admin-handover-return-groups"] h5')?.innerText.trim().toLowerCase(),
            addressCopies:workspace.innerText.split('1 Synthetic Street').length-1,
            settings:window.__queryCalls.some(entry=>entry.ref==='settings.adminGet'),
            width:workspace.getBoundingClientRect().right,
            mutations:window.__mutationCalls.map(call=>call.ref).filter(ref=>!['rentalChat.markRead','didit.refreshProgress'].includes(ref)),
          };
        })()`);
        assert.equal(view.count,1,'Workspace has one authoritative handover panel');
        assert.equal(view.addressCopies,1,'Delivery address occurs once in the workspace');
        assert.match(view.text,/SW1A 1AA/);
        for(const clock of ['10:00','12:30','17:00','18:00'])assert(view.text.includes(clock),`Renter-selected time ${clock} remains visible`);
        assert.equal(view.returnHeading,legs==='round_trip'?'return collection':'in-person return',`The plan groups items under the correct return leg for ${legs}`);
        assert.equal(view.settings,legs==='one_way','Only an in-person leg reads the admin collection settings');
        assert.equal(view.text.includes('Synthetic collection depot'),false,'The business address cannot be shown as the pickup location');
        assert.equal(view.text.includes('The Grand Building'),legs==='one_way','One-way return uses the approved pickup point');
        assert.equal(view.text.includes('Waterstones'),legs==='one_way','The approved meeting instructions accompany an in-person return');
        assert(view.width<=width+1&&view.mutations.length===0,`Read-only handover fits ${width}px: ${JSON.stringify(view)}`);
        await client.evaluate(`document.querySelector('#handover-workspace-root [data-testid="admin-handover-summary"]').scrollIntoView({block:'center',behavior:'instant'})`);
        fs.writeFileSync(`/tmp/dbc-admin-workspace-handover-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));

        await client.evaluate('window.__renderOperatorInbox()');
        const inboxFinder = '#operator-root [data-testid="admin-control-search"]';
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(inboxFinder)})`),Boolean,'selected rental inbox');
        await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(inboxFinder)});input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'delivery address');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        const shortcut = '#operator-root [data-testid="admin-control-handover-plan"]';
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(shortcut)})`),Boolean,'handover details search result');
        await client.evaluate(`document.querySelector(${JSON.stringify(shortcut)}).click()`);
        const inboxCard = '#operator-root [data-testid="admin-handover-summary"]';
        await waitForBrowserState(()=>client.evaluate(`document.activeElement===document.querySelector(${JSON.stringify(inboxCard)})`),Boolean,'Messages shortcut focuses the booking handover panel');
        const inboxView = await client.evaluate(`(()=>{
          const card=document.querySelector(${JSON.stringify(inboxCard)}),rect=card.getBoundingClientRect();
          return {count:document.querySelectorAll(${JSON.stringify(inboxCard)}).length,text:card.innerText,
            addressLines:card.querySelector('[data-testid="admin-delivery-address"]')?.innerText.split('\\n'),
            postcode:card.querySelector('[data-testid="admin-delivery-postcode"]')?.innerText,
            fits:rect.left>=0&&rect.right<=innerWidth,booking:window.__queryCalls.filter(call=>call.ref==='rentalOperations.details').at(-1)?.args.bookingId,
            writes:window.__mutationCalls.filter(call=>!['rentalChat.markRead','didit.refreshProgress'].includes(call.ref)).length};
        })()`);
        assert.equal(inboxView.count,1,'Messages shows one authoritative handover panel without duplicate booking context');
        assert(inboxView.addressLines.includes('1 Synthetic Street'));
        assert.equal(inboxView.postcode,'SW1A 1AA');
        assert.match(inboxView.text,legs==='one_way'?/One-way delivery[\s\S]*Return address[\s\S]*Waterstones/i:/Delivery \+ return collection[\s\S]*Same as the delivery address above/i);
        for(const clock of ['10:00','12:30','17:00','18:00'])assert(inboxView.text.includes(clock),`Messages shows ${clock}`);
        assert.deepEqual({fits:inboxView.fits,booking:inboxView.booking,writes:inboxView.writes},{fits:true,booking:'booking-camera',writes:0});
        fs.writeFileSync(`/tmp/dbc-admin-inbox-handover-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS admin rental workspace and Messages show one exact handover panel with delivery legs, addresses and times at 320px and 1500px.');
      return;
    }
    if (process.env.DBC_INBOX_HISTORY_RETRY_ONLY === '1') {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?history-recovery=1`});
      await waitForBrowserState(()=>client.evaluate('typeof window.__renderOperatorInbox'),state=>state==='function','history fixture bootstrap');
      await client.evaluate(`(()=>{
        const schedule=window.setTimeout.bind(window);
        window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===15000?150:delay,...args);
        window.__inboxFitFixture=true;window.__inboxChannelsFixture=true;window.__historyRecoveryFixture=true;window.__renderOperatorInbox();
      })()`);
      await waitForBrowserState(()=>client.evaluate(`!![...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All rental conversations'))`),Boolean,'selected rental opens');
      await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All rental conversations')).click()`);
      const history='#operator-root [aria-label="Website message history results"]';
      for (const search of ['failed needle','stalled needle']) {
        await client.evaluate(`(()=>{
          const input=document.querySelector('#operator-root [aria-label="Search rental conversations"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(search)});
          input.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
        const retry=`document.querySelector(${JSON.stringify(history)})?.querySelector('button')`;
        await waitForBrowserState(()=>client.evaluate(`document.querySelector(${JSON.stringify(history)})?.innerText ?? document.querySelector('#operator-root #messages')?.innerText`),value=>value?.includes('Retry search'),`history offers local retry for ${search}`);
        await client.evaluate(`(${retry}).click()`);
        await waitForBrowserState(()=>client.evaluate(`document.querySelector(${JSON.stringify(history)})?.innerText`),value=>value?.includes('Recovered '+search),'retry returns results for the current term');
        assert(await client.evaluate(`window.__queryCalls.some(({ref,args})=>ref==='rentalChat.searchOwnerMessageHistory'&&args.search===${JSON.stringify(search)}&&args.readAttempt===1)`));
      }
      fs.writeFileSync('/tmp/dbc-inbox-message-history-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      console.log('PASS message history recovers both rejected and stalled searches without carrying a retry into the next search.');
      return;
    }
    if (process.env.DBC_INBOX_CHAT_DIRECTORY_RETRY_ONLY === '1') {
      for (const [channel,width] of [['Rentals',1280],['Support',320]]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
        await waitForBrowserState(()=>client.evaluate('typeof window.__renderOperatorInbox'),state=>state==='function','chat directory fixture bootstrap');
        await client.evaluate(`(()=>{
          const schedule=window.setTimeout.bind(window);
          window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===15000?150:delay,...args);
          window.__inboxFitFixture=true;window.__inboxChannelsFixture=true;
          window.__failRentalDirectory=${channel==='Rentals'};window.__stallSupportDirectory=${channel==='Support'};
          window.__inboxEmailThread={_id:'fallback-email',email:'jordan@example.invalid',subject:'Email still works',updatedAt:1700000000000,unreadOwner:1};
          window.__renderOperatorInbox();
        })()`);
        const tab=label=>`[...document.querySelectorAll('#operator-root [aria-label="Message channels"] button')].find(button=>button.textContent.includes(${JSON.stringify(label)}))`;
        await waitForBrowserState(()=>client.evaluate(`!!${tab(channel)}`),Boolean,'inbox channels available');
        if(channel==='Support')await client.evaluate(`${tab(channel)}.click()`);
        const label=channel==='Rentals'?'Retry rentals':'Retry support chats';
        const retry=`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent===${JSON.stringify(label)})`;
        await waitForBrowserState(()=>client.evaluate(`!!${retry}`),Boolean,'channel-specific retry appears');
        fs.writeFileSync(`/tmp/dbc-chat-directory-retry-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`${tab('Email')}.click()`);
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('#operator-root [data-email-thread-id="fallback-email"]')`),Boolean,'email remains available');
        await client.evaluate(`${tab(channel)}.click()`);
        await waitForBrowserState(()=>client.evaluate(`!!${retry}`),Boolean,'recovery stays with the failed channel');
        await client.evaluate(`${retry}.click()`);
        const preview=channel==='Rentals'?'Jordan Blake':'Support fixture';
        await waitForBrowserState(()=>client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]')?.innerText.includes(${JSON.stringify(preview)})&&!${retry}`),Boolean,'retry loads the conversation list');
        const endpoint=channel==='Rentals'?'rentalChat.adminPage':'rentalChat.generalOwnerPage';
        assert(await client.evaluate(`window.__queryCalls.some(({ref,args})=>ref===${JSON.stringify(endpoint)}&&args.readAttempt===1)`));
      }
      console.log('PASS isolated rental and support directory recovery.');
      return;
    }
    if (process.env.DBC_INBOX_EMAIL_DIRECTORY_RETRY_ONLY === '1') {
      for (const [failure,width] of [['error',1280],['timeout',320]]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/`});
        await waitForBrowserState(()=>client.evaluate('typeof window.__renderOperatorInbox'),state=>state==='function','email directory fixture bootstrap');
        await client.evaluate(`(()=>{
          const schedule=window.setTimeout.bind(window);
          window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===15000?150:delay,...args);
          window.__inboxFitFixture=true;window.__inboxChannelsFixture=true;window.__stallEmailDirectory=${JSON.stringify(failure)};
          window.__inboxEmailThread={_id:'recover-email',email:'jordan@example.invalid',subject:'Rental confirmation',updatedAt:1700000000000,unreadOwner:1};
          window.__renderOperatorInbox();
        })()`);
        const channel=label=>`[...document.querySelectorAll('#operator-root [aria-label="Message channels"] button')].find(button=>button.textContent.includes(${JSON.stringify(label)}))`;
        await waitForBrowserState(()=>client.evaluate(`!!${channel('Email')}`),Boolean,'channels available');
        await client.evaluate(`${channel('Email')}.click()`);
        const retry=`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent==='Retry email list')`;
        await waitForBrowserState(()=>client.evaluate(`!!${retry}`),Boolean,'email directory recovery appears');
        fs.writeFileSync(`/tmp/dbc-email-directory-retry-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`${channel('Support')}.click()`);
        await waitForBrowserState(()=>client.evaluate(`document.querySelector('#operator-root #messages')?.innerText.includes('Support fixture')`),Boolean,'support remains accessible');
        await client.evaluate(`${channel('Email')}.click()`);
        await waitForBrowserState(()=>client.evaluate(`!!${retry}`),Boolean,'email recovery is scoped to the email channel');
        await client.evaluate(`${retry}.click()`);
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('#operator-root [data-email-thread-id="recover-email"]')&&!${retry}`),Boolean,'retry loads the email directory');
        assert.equal(await client.evaluate('window.__emailDirectoryArgs.readAttempt'),1);
      }
      console.log('PASS isolated email-directory retry after query failure and silent timeout.');
      return;
    }
    if (process.env.DBC_INBOX_EMAIL_LAYOUT_ONLY === '1') {
      for (const width of [1600,1440,1280,768,390,320]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?email-layout=1`});
        await waitForBrowserState(()=>client.evaluate('typeof window.__renderOperatorInbox'),state=>state==='function','email inbox layout fixture bootstrap');
        await client.evaluate(`window.__inboxFitFixture=true;window.__inboxChannelsFixture=true;window.__inboxEmailThread={_id:'layout-email',email:'jordan@example.invalid',subject:'Booking details for your rental',lastText:'Thanks for the update — I have one question about collection.',updatedAt:1700000000000,unreadOwner:1};window.__renderOperatorInbox()`);
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('#operator-root [aria-label="Message channels"] button')`),Boolean,'owner message channels');
        await client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Message channels"] button')].find(button=>button.textContent.trim().startsWith('Email')).click()`);
        await waitForBrowserState(()=>client.evaluate(`!![...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('Booking details for your rental'))`),Boolean,'email thread in the list');
        const layout=await client.evaluate(`(()=>{const screen=document.querySelector('#operator-root #messages'),directory=screen?.querySelector('[aria-label="Rental inbox navigation"]'),list=directory?.querySelector('[class*="conversationList"]'),pane=screen?.querySelector('[class*="inboxConversationPane"]'),aux=screen?.querySelector('[data-testid="admin-inbox-auxiliary"]'),rect=node=>{const r=node?.getBoundingClientRect();return r&&{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}},scroll=node=>({height:node?.clientHeight??0,content:node?.scrollHeight??0,overflow:getComputedStyle(node??document.body).overflowY});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,stage:screen?.dataset.stage,selected:directory?.dataset.conversationOpen,list:rect(list),pane:rect(pane),notice:rect(aux),noticeOverflow:scroll(aux),emailCard:!!list?.querySelector('button[aria-current]'),subject:list?.innerText.includes('Booking details for your rental')}})()`);
        assert(layout.stage==='emails'&&layout.selected==='false'&&layout.emailCard&&layout.subject,JSON.stringify(layout));
        assert(layout.scrollWidth===width&&layout.noticeOverflow.overflow!=='auto'&&layout.noticeOverflow.overflow!=='scroll',`Email view has no horizontal page overflow or nested notice rail at ${width}px: ${JSON.stringify(layout)}`);
        if(width>=1151)assert(layout.list.width>=320&&layout.pane.width>0,`Desktop email list and reading pane get usable widths: ${JSON.stringify(layout)}`);
        await client.evaluate(`(()=>{
          window.__secondInboxEmailThread={...window.__inboxEmailThread,_id:'mirrored-email',subject:'Already counted in Rentals',rentalConversation:{accountId:'account-jordan',bookingId:'booking-camera'}};
          const filter=[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.trim()==='Unread');
          filter.click();
        })()`);
        const unreadLayout=await waitForBrowserState(() => client.evaluate(`(()=>{
          const filter=[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.trim()==='Unread');
          const box=filter?.getBoundingClientRect();
          return {active:filter?.getAttribute('aria-pressed'),fits:!!box&&box.right<=innerWidth&&box.left>=0&&box.height>=44,rows:[...document.querySelectorAll('#operator-root [data-testid="admin-email-thread-row"]')].map(node=>node.dataset.emailThreadId)};
        })()`),value=>value.active==='true',"unread filter is active");
        assert.deepEqual(unreadLayout,{active:"true",fits:true,rows:["layout-email"]},`Unread email stays distinct from rental chat and fits ${width}px`);
        assert.equal(await client.evaluate('window.__emailDirectoryArgs.unreadOnly'),true,'Unread is requested from the server before pagination');
        fs.writeFileSync(`/tmp/dbc-email-inbox-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const row = '#operator-root [data-testid="admin-email-thread-row"]';
        await client.evaluate(`document.querySelector(${JSON.stringify(row)}).focus()`);
        await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
        await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter" });
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#operator-root [aria-label="Email conversation"]')`), Boolean, `reader loads at ${width}px`);
        const focusSelector = '#operator-root [data-testid="admin-inbox-conversation-pane"]';
        await waitForBrowserState(() => client.evaluate(`document.activeElement?.matches(${JSON.stringify(focusSelector)})`), Boolean, `focus follows the email layout at ${width}px`);
        await client.evaluate(`window.__inboxEmailThread={...window.__inboxEmailThread,unreadOwner:0};window.__refreshEmailFixture()`);
        await waitForBrowserState(() => client.evaluate(`!document.querySelector(${JSON.stringify(row)}) && !!document.querySelector('#operator-root [aria-label="Email conversation"]')`), Boolean, 'reader remains open as the read row leaves the unread list');
        fs.writeFileSync(`/tmp/dbc-email-unread-reader-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('Back to unread emails')).focus()`);
        await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
        await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter" });
        await waitForBrowserState(() => client.evaluate(`document.activeElement?.textContent.trim()==='Unread' && document.activeElement?.getAttribute('aria-pressed')==='true' && !document.querySelector('#operator-root [aria-label="Email conversation"]')`), Boolean, 'back returns keyboard focus to the still-active unread filter');
        console.log(`PASS admin email inbox layout at ${width}px: ${layout.list.width}px list; notices outside list scroll.`);
      }
      return;
    }
    if (process.env.DBC_INBOX_EMAIL_ADDRESS_ONLY === '1') {
      for (const [width, height] of [[320, 850], [390, 844], [430, 480], [768, 900], [1280, 900]]) {
        await client.cmd('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/`});
        await waitForBrowserState(() => client.evaluate('typeof window.__renderOperatorInbox'), state => state==='function', 'operator inbox fixture bootstrap');
        await client.evaluate(`window.__inboxFitFixture=true;window.__inboxEmailFocusAddress='alexandria.international-production+booking-reference@example.invalid';window.__inboxEmailThread={_id:'linked-email',name:'Alexandria International Production Department',email:'alexandria.international-production+booking-reference@example.invalid',subject:'Pickup confirmation for the additional Sony FX3 camera package',lastText:'Synthetic thread',updatedAt:1700000000000,unreadOwner:0};window.__inboxEmailMessages=[{_id:'long-address-renter',direction:'in',state:'received',at:1700000000000,text:'Please confirm the longer address is correct before replying.'}];window.__renderOperatorInbox(true)`);
        const layout = await waitForBrowserState(() => client.evaluate(`(() => {
          const panel = document.querySelector('#operator-root [aria-label="Email conversation"]');
          const recipient = panel?.querySelector('[data-email-address="to"]');
          const submit = panel?.querySelector('button[type="submit"]');
          if (!recipient || !submit) return null;
          const status = recipient.getBoundingClientRect();
          const button = submit.getBoundingClientRect();
          const form = submit.form.getBoundingClientRect();
          const log = panel.querySelector('[aria-live="polite"]').getBoundingClientRect();
          return {
            recipient: recipient.textContent.trim(),
            recipientFits: recipient.scrollWidth <= recipient.clientWidth + 1,
            submitFits: button.right <= form.right && button.bottom <= form.bottom + 1 && button.width >= 44 && button.height >= 44,
            composerFits: form.bottom <= innerHeight + 1,
            noOverlap: button.left >= status.right || button.top >= status.bottom,
            messageHeight: log.height,
          };
        })()`), Boolean, `loaded email address layout at ${width}×${height}`);
        fs.writeFileSync(`/tmp/dbc-email-long-recipient-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert.equal(layout.recipient, 'To alexandria.international-production+booking-reference@example.invalid');
        assert(layout.recipientFits && layout.submitFits && layout.composerFits && layout.noOverlap && layout.messageHeight >= 55, `Full recipient, submit control and message fit at ${width}×${height}: ${JSON.stringify(layout)}`);
        const details = '#operator-root [aria-label="Email details"]';
        assert(await client.evaluate(`(() => {
          const button=document.querySelector(${JSON.stringify(details)}),box=button.getBoundingClientRect();
          const heading=button.closest('header').querySelector('h3').getBoundingClientRect();
          return box.height>=44&&box.left>=heading.right&&box.right<=innerWidth
            && button.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));
        })()`), `Email details has a clear 44px target beside the subject at ${width}px`);
        await client.evaluate(`document.querySelector(${JSON.stringify(details)}).focus()`);
        await client.cmd("Input.dispatchKeyEvent", { type:"keyDown", key:"Enter", code:"Enter", windowsVirtualKeyCode:13, text:"\r" });
        await client.cmd("Input.dispatchKeyEvent", { type:"keyUp", key:"Enter", code:"Enter" });
        await waitForBrowserState(() => client.evaluate(`(() => {
          const dialog=document.querySelector('#operator-root dialog[open]');
          return !!dialog?.innerText.includes('Pickup confirmation for the additional Sony FX3 camera package')
            && dialog?.innerText.includes('alexandria.international-production+booking-reference@example.invalid');
        })()`),Boolean,`complete email details remain available at ${width}px`);
        await client.cmd("Input.dispatchKeyEvent", { type:"rawKeyDown", key:"Escape", code:"Escape", windowsVirtualKeyCode:27 });
        await client.cmd("Input.dispatchKeyEvent", { type:"keyUp", key:"Escape", code:"Escape" });
        await waitForBrowserState(() => client.evaluate(`document.activeElement?.matches(${JSON.stringify(details)})`),Boolean,`closing details restores focus at ${width}px`);
      }
      console.log('PASS admin email recipient, composer and details remain accessible on phone, short phone, tablet and desktop.');
      return;
    }
    if (process.env.DBC_INBOX_HIDDEN_UNREAD_ONLY === '1') {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 850, deviceScaleFactor: 1, mobile: true });
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
      await waitForBrowserState(() => client.evaluate("typeof window.__renderOperatorInbox"), state => state === "function", "operator inbox fixture bootstrap");
      await client.evaluate(`
        window.__inboxEmailThread = { _id: 'linked-email', email: 'linked@example.invalid', subject: 'Unread question', updatedAt: 1700000000100, unreadOwner: 1, lastInboundMessageId: 'earlier-renter' };
        window.__inboxEmailMessages = [
          { _id: 'earlier-renter', direction: 'in', state: 'received', at: 1700000000000, text: 'Unread renter question before the recent updates' },
          ...Array.from({ length: 40 }, (_, index) => ({ _id: 'newer-out-' + index, direction: 'out', state: 'sent', at: 1700000000001 + index, text: 'Newer outgoing update ' + index })),
        ];
        window.__renderOperatorInbox(true);
      `);
      const readAttempts = () => client.evaluate(`window.__mutationCalls.filter(call => call.ref === "emailInbox.markRead" && call.args.inboundMessageId === "earlier-renter").length`);
      const earlier = '#operator-root [data-testid="load-older-emails"]';
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(earlier)}) && document.querySelectorAll('#operator-root [aria-label="Email conversation"] article').length === 40`), Boolean, "recent-only email history");
      await wait(100);
      assert.equal(await readAttempts(), 0, "Opening recent outbound messages cannot acknowledge an unseen inbound");
      await client.evaluate(`document.querySelector(${JSON.stringify(earlier)}).click()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"]').innerText.includes('Unread renter question before the recent updates')`), Boolean, "older unread renter message loads");
      await waitForBrowserState(readAttempts, count => count === 1, "loading the inbound makes its exact version eligible for acknowledgement");
      console.log("PASS inbox retains an unread renter email when only newer outbound messages are loaded.");
      return;
    }
    if (process.env.DBC_INBOX_RENTAL_EMAIL_RETRY_ONLY === '1') {
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});
      await waitForBrowserState(() => client.evaluate('typeof window.__renderOperatorInbox'),state=>state==='function',"operator inbox fixture bootstrap");
      await client.evaluate(`(()=>{
        const schedule=window.setTimeout.bind(window);
        window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===15000?150:delay,...args);
        window.__stallRentalEmailLookup=true;
        window.__hideExactRentalEmail=true;
        window.__inboxChannelsFixture=true;
        window.__inboxEmailFocusBookingId='booking-camera';
        window.__inboxEmailThread={_id:'linked-email',bookingId:'booking-camera',rentalReference:'DBC-G-CAMERA',email:'linked@example.invalid',subject:'Email for this rental',lastText:'Exact thread',updatedAt:1700000000000,unreadOwner:0};
        window.__secondInboxEmailThread={...window.__inboxEmailThread,_id:'email-other-rental',bookingId:'booking-lens',rentalReference:'DBC-ING-LENS',subject:'Email for another rental'};
        window.__inboxEmailMessages=[];
        window.__renderOperatorInbox(true);
      })()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [data-testid="admin-inbox-empty-state"]')?.innerText.includes('Retry finding rental email')`),Boolean,"the stalled booking lookup offers recovery");
      assert.equal(await client.evaluate("new URL(location.href).searchParams.has('emailThread')"),false,"A same-email booking cannot substitute for the stalled lookup");
      await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent==='Retry finding rental email').click()`);
      await waitForBrowserState(() => client.evaluate(`new URL(location.href).searchParams.get('emailThread')==='linked-email'&&!!document.querySelector('#operator-root [aria-label="Email conversation"]')`),Boolean,"retry opens only the originally requested rental email");
      assert.equal(await client.evaluate(`window.__queryCalls.some(({ref,args})=>ref==='emailInbox.adminRentalEmailThread'&&args.bookingId==='booking-camera'&&args.email==='linked@example.invalid'&&args.readAttempt===1)`),true);
      assert.deepEqual(await client.evaluate(`[...document.querySelectorAll('#operator-root [data-testid="admin-email-thread-row"]')].map(row=>row.textContent.includes('Email for this rental'))`),[true,false],"The exact rental email remains pinned beside the other same-address thread");
      assert.deepEqual(await client.evaluate(`[...document.querySelectorAll('#operator-root [data-testid="admin-email-rental-reference"]')].map(node=>node.textContent)`),["DBC-G-CAMERA","DBC-ING-LENS"],"Same-address threads can be distinguished by verified rental reference");
      await client.evaluate(`window.__stallRentalEmailLookup='all';window.__openFocusedInboxEmailAgain()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [data-testid="admin-inbox-empty-state"]')?.innerText.includes('Retry finding rental email')`),Boolean,"the second lookup is still pending");
      await client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Message channels"] button')].find(button=>button.textContent.includes('Support')).click()`);
      await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Message channels"] button')].map(button=>[button.textContent,button.getAttribute('aria-pressed')])`),channels=>channels.some(([label,active])=>label.includes("Support")&&active==="true"),"the operator switches away from email");
      await client.evaluate(`window.__stallRentalEmailLookup=false;window.__refreshEmailFixture()`);
      assert.equal(await client.evaluate(`new URL(location.href).searchParams.has('emailThread')`),false,"Late rental-email data cannot navigate away from another channel");
      console.log("PASS stalled rental email lookup retries to the exact booking thread.");
      return;
    }
    if (process.env.DBC_INBOX_EMAIL_FOCUS_ONLY === '1') {
      await client.cmd('Emulation.setDeviceMetricsOverride', {width:320,height:850,deviceScaleFactor:1,mobile:true});
      await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/`});
      await waitForBrowserState(() => client.evaluate('typeof window.__renderOperatorInbox'), state => state==='function', 'operator inbox fixture bootstrap');
      await client.evaluate(`window.__inboxEmailThread={_id:'linked-email',email:'linked@example.invalid',subject:'Email opened from Customers',lastText:'Synthetic thread',updatedAt:1700000000000,unreadOwner:0};window.__inboxEmailMessages=[{_id:'email-expired',direction:'out',state:'sent',at:1700000000000,text:'Expired provider check',resendEmailId:'provider-expired',deliveryCheckStatus:'unconfirmed'},{_id:'email-pending',direction:'out',state:'sent',at:1700000000001,text:'Active provider check',resendEmailId:'provider-pending'}];window.__renderOperatorInbox(true)`);
      await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root h3')].some(heading=>heading.textContent==='Email opened from Customers')`),Boolean,'selected email thread');
      const emailAddresses=await client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] form [data-email-address]')].map(element=>[element.dataset.emailAddress,element.textContent.trim()])`);
      assert.deepEqual(emailAddresses,[['to','To linked@example.invalid'],['from','From info@dbcinemarentals.com']],'The reply composer identifies the exact recipient and configured sender before sending');
      const deliveryLabels=await client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] article')].map(article=>article.textContent)`);
      assert.match(deliveryLabels[0],/Delivery unconfirmed.*Expired provider check/);
      assert.doesNotMatch(deliveryLabels[0],/Awaiting delivery status/);
      assert.match(deliveryLabels[1],/Awaiting delivery status.*Active provider check/);
      await client.evaluate(`window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'email-contact-link',direction:'out',state:'sent',at:1700000000002,text:'For help, use the contact form: https://dbcinemarentals.com/contact. An unrelated URL remains visible: https://other.example.invalid/contact.'},{_id:'email-contact-inbound',direction:'in',state:'received',at:1700000000003,text:'Renter sent this text: https://dbcinemarentals.com/contact'}];window.__openFocusedInboxEmailAgain()`);
      const emailContactAction=await waitForBrowserState(() => client.evaluate(`(()=>{const panel=document.querySelector('#operator-root [aria-label="Email conversation"]');const messages=[...panel?.querySelectorAll('article')??[]];const outbound=messages.find(article=>article.textContent.includes('For help, use the contact form'));const inbound=messages.find(article=>article.textContent.includes('Renter sent this text'));return outbound&&inbound?{href:outbound.querySelector('a')?.getAttribute('href')??null,label:outbound.querySelector('a')?.textContent??null,outbound:outbound.textContent,inboundLinks:inbound.querySelectorAll('a').length}:null})()`),Boolean,'the two email messages show in their own bubbles');
      assert.equal(emailContactAction.href,'https://dbcinemarentals.com/contact');
      assert.match(emailContactAction.label,/contact form/i);
      assert.match(emailContactAction.outbound,/https:\/\/other\.example\.invalid\/contact/);
      assert.equal(emailContactAction.inboundLinks,0,'Inbound emails remain literal and cannot inject a trusted action button');
      const baseMessages=await client.evaluate(`window.__inboxEmailMessages`);
      await client.evaluate(`window.__inboxEmailMessages=Array.from({length:42},(_,index)=>({_id:'thread-history-'+index,direction:'out',state:'sent',text:'Saved email '+index,at:1700000000000+index}));window.__openFocusedInboxEmailAgain()`);
      const loadHistory=await waitForBrowserState(() => client.evaluate(`(()=>{const log=document.querySelector('#operator-root [aria-label="Email conversation"] [aria-live="polite"]');if(log?.querySelectorAll('article').length!==40)return null;return [...log.querySelectorAll('button')].some(button=>button.textContent.includes('Load earlier emails'))})()`),value=>value!==null,'the initial email window is displayed');
      assert.equal(loadHistory,true,'A thread with earlier emails offers access to its full history');
      await client.evaluate(`window.__failOlderEmail=true`);
      await waitForBrowserState(() => client.evaluate(`(()=>{const button=document.querySelector('[data-testid="load-older-emails"]');if(!button||button.disabled)return false;button.scrollIntoView({block:'nearest'});button.click();return true})()`),Boolean,'load earlier emails pressed');
      await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="load-older-emails"]')?.textContent`),state=>state?.includes('Retry'),'older message failure stays local and offers a retry');
      const beforeOlder=await client.evaluate(`(()=>{window.__failOlderEmail=false;const log=document.querySelector('#operator-root [aria-label="Email conversation"] [aria-live="polite"]');log.scrollTop=0;const top=log.querySelector('article').getBoundingClientRect().top;document.querySelector('[data-testid="load-older-emails"]').click();return top})()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelectorAll('#operator-root [aria-label="Email conversation"] article').length`),count=>count===42,'older emails prepend without losing recent messages');
      const afterOlder=await client.evaluate(`document.querySelectorAll('#operator-root [aria-label="Email conversation"] article')[2].getBoundingClientRect().top`);
      assert(Math.abs(beforeOlder-afterOlder)<=2,'Loading older emails retains the first previously visible row at the same position');
      await client.evaluate(`(()=>{const log=document.querySelector('#operator-root [aria-label="Email conversation"] [aria-live="polite"]');log.scrollTop=0;log.dispatchEvent(new Event('scroll'));window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'latest-email-arrival',direction:'in',state:'received',text:'Latest email arrived while reading.',at:1700000000100},{_id:'outbound-at-same-time',direction:'out',state:'sent',text:'An outgoing update followed the renter email.',at:1700000000101}];window.__inboxEmailThread={...window.__inboxEmailThread,unreadOwner:1,updatedAt:1700000000101,lastInboundMessageId:'latest-email-arrival'};window.__refreshEmailFixture()})()`);
      const newEmailHint=await waitForBrowserState(() => client.evaluate(`(()=>{const panel=document.querySelector('#operator-root [aria-label="Email conversation"]');const log=panel?.querySelector('[aria-live="polite"]');if(!log?.textContent.includes('Latest email arrived while reading.'))return null;return [...panel.querySelectorAll('button')].some(button=>button.textContent.includes('Jump to latest email'))})()`),value=>value!==null,'the latest email arrives while earlier history is open');
      assert.equal(newEmailHint,true,'A new email offers a visible jump without disrupting the earlier reading position');
      assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.markRead'&&call.args.inboundMessageId==='latest-email-arrival').length`),0,'New off-screen email stays unread while reading older history');
      await client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] button')].find(button=>button.textContent.includes('Jump to latest email')).click()`);
      await waitForBrowserState(() => client.evaluate(`(()=>{const log=document.querySelector('#operator-root [aria-label="Email conversation"] [aria-live="polite"]');return log&&log.scrollHeight-log.scrollTop-log.clientHeight<8})()`),Boolean,'jump scrolls the email history to its newest message');
      await waitForBrowserState(() => client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.markRead'&&call.args.inboundMessageId==='latest-email-arrival').length`),count=>count===1,'opening the new email acknowledges its exact version');
      await client.evaluate(`Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'background-email-arrival',direction:'in',state:'received',text:'Latest email arrived in the background.',at:1700000000101}];window.__inboxEmailThread={...window.__inboxEmailThread,unreadOwner:1,updatedAt:1700000000101,lastInboundMessageId:'background-email-arrival'};window.__refreshEmailFixture()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] [aria-live="polite"]')?.textContent.includes('Latest email arrived in the background.')`),Boolean,'the hidden inbox receives a new email');
      assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.markRead'&&call.args.inboundMessageId==='background-email-arrival').length`),0,'A background tab does not acknowledge the new email');
      await client.evaluate(`delete document.visibilityState;document.dispatchEvent(new Event('visibilitychange'))`);
      await waitForBrowserState(() => client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.markRead'&&call.args.inboundMessageId==='background-email-arrival').length`),count=>count===1,'returning to the latest email acknowledges its exact version');
      await client.evaluate(`window.__inboxEmailMessages=${JSON.stringify(baseMessages)};document.querySelector('#operator-root').remove();window.__renderOperatorInbox(true)`);
      await waitForBrowserState(() => client.evaluate(`document.querySelectorAll('#operator-root [aria-label="Email conversation"] article').length`),count=>count===baseMessages.length,'the original inbox fixture is restored after the long conversation');
      await client.evaluate(`window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'email-long-sender',direction:'in',state:'received',subject:'Email opened from Customers',at:1700000000002,text:'A renter reply with a long address.'}];window.__inboxEmailThread={...window.__inboxEmailThread,name:'recipient'+('longword'.repeat(18))};window.__openFocusedInboxEmailAgain()`);
      const emailBubbleFit=await waitForBrowserState(() => client.evaluate(`(()=>{const row=[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] article')].find(article=>article.textContent.includes('A renter reply with a long address.'));return row?{width:row.clientWidth,scrollWidth:row.scrollWidth}:null})()`),Boolean,'long inbound sender message is visible');
      if (process.env.DBC_INBOX_LONG_SENDER_SCREENSHOT) fs.writeFileSync(process.env.DBC_INBOX_LONG_SENDER_SCREENSHOT,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      assert(emailBubbleFit.scrollWidth<=emailBubbleFit.width+1,`Long sender does not overflow the email bubble: ${JSON.stringify(emailBubbleFit)}`);
      await client.evaluate(`window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'bounced-reply',direction:'out',state:'sent',at:1700000000003,text:'A failed email reply.',recipient:'linked@example.invalid',recipientDeliveryStatuses:[{recipient:'linked@example.invalid',status:'bounced',eventId:'bounce-1',reason:'The recipient mailbox does not exist.'}]}];window.__openFocusedInboxEmailAgain()`);
      const deliveryReasonControl=await waitForBrowserState(() => client.evaluate(`(()=>{const row=[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] article')].find(article=>article.textContent.includes('A failed email reply.'));return row?!!row.querySelector('summary'):null})()`),value=>value!==null,'the bounced email is shown');
      assert.equal(deliveryReasonControl,true,'The delivery reason is available on touch and keyboard');
      const reason=await waitForBrowserState(() => client.evaluate(`(()=>{const summary=[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] article')].find(article=>article.textContent.includes('A failed email reply.'))?.querySelector('summary');if(!summary)return null;if(!summary.parentElement.open)summary.click();return summary.parentElement.open?summary.parentElement.innerText:null})()`),Boolean,'the reason expands in the failed email');
      assert.match(reason,/linked@example\.invalid.*mailbox does not exist/is);
      await client.evaluate(`window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'copy-delivered',direction:'out',state:'sent',at:1700000000004,text:'Only the copied address has a delivery receipt.',recipient:'LINKED@example.invalid',resendEmailId:'provider-fixture',recipientDeliveryStatuses:[{recipient:'copy@example.invalid',status:'delivered',eventId:'copy-delivery'}]}];window.__refreshEmailFixture()`);
      const deliveryCopy = await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] article')].find(article=>article.textContent.includes('Only the copied address'))?.innerText`),Boolean,'copied recipient delivery appears');
      assert.match(deliveryCopy,/Awaiting delivery status/,'Delivery to a copied address does not resolve the primary renter delivery');
      assert.match(deliveryCopy,/Delivered · copy@example\.invalid/);
      await client.evaluate(`window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'recipient-receipts',direction:'out',state:'sent',at:1700000000005,text:'Primary and copied addresses have distinct receipts.',recipient:'linked@example.invalid',recipientDeliveryStatuses:[{recipient:'copies-'+ 'x'.repeat(65)+'@example.invalid',status:'bounced',eventId:'copy-bounce'},{recipient:'linked@example.invalid',status:'delivered',eventId:'primary-delivery'}]}];window.__refreshEmailFixture()`);
      const distinct = await waitForBrowserState(() => client.evaluate(`(()=>{const row=[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] article')].find(article=>article.textContent.includes('Primary and copied addresses'));if(!row)return null;row.querySelector('summary')?.click();return {text:row.innerText,fits:row.scrollWidth<=row.clientWidth+1}})()`),Boolean,'distinct receipts render');
      assert.match(distinct.text,/Delivered · linked@example\.invalid[\s\S]*Bounced · copies-x+/);
      assert.match(distinct.text,/Check the copied address/);
      assert.doesNotMatch(distinct.text,/Contact the renter another way/);
      assert(distinct.fits,'The complete copied address wraps within the email bubble');
      await client.evaluate(`window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'accepted-gmail-reply',direction:'out',state:'sent',at:1700000000006,text:'Gmail accepted this reply.',transport:'gmail',recipient:'linked@example.invalid'}];window.__refreshEmailFixture()`);
      const gmailReceipt = await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] article')].find(article=>article.textContent.includes('Gmail accepted this reply.'))?.innerText`),Boolean,'Gmail acceptance appears in the thread');
      assert.match(gmailReceipt,/Accepted by Gmail · delivery unconfirmed/);
      if (process.env.DBC_INBOX_BOUNCE_SCREENSHOT) fs.writeFileSync(process.env.DBC_INBOX_BOUNCE_SCREENSHOT,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All emails')).focus()`);
      await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
      await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter" });
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]')?.dataset.conversationOpen`), state => state==='false','email directory stays open after pressing Back');
      await waitForBrowserState(() => client.evaluate(`!!document.activeElement?.matches('#operator-root [data-testid="admin-email-thread-row"]') && document.activeElement.textContent.includes('Email opened from Customers')`), Boolean, 'Back returns keyboard focus to the email thread row');
      await client.evaluate(`window.__failInboxEmailStatus=true;window.__refreshEmailFixture()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root').innerText.includes('Email status unavailable')`),Boolean,'the email status failure is shown');
      assert.equal(await client.evaluate(`!![...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('Retry email status'))`),true,'Email status can be retried from its local failure notice');
      await client.evaluate(`window.__failInboxEmailStatus=false;[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('Retry email status')).click()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root').innerText.includes('Email status unavailable')`),value=>!value,'email status retries without switching channels');
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Search email conversations"]')?.value`),'linked@example.invalid');
      await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'  LINKED@example.invalid  ');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]').textContent.includes('Email opened from Customers')`),true,'Email search ignores surrounding whitespace and case');
      await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'no-match');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      const emptyEmails=await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]').textContent`);
      assert.match(emptyEmails,/No matches in loaded emails/);assert.doesNotMatch(emptyEmails,/Load older emails to search further/,'Exhausted email results do not suggest an unavailable load action');
      await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'   ');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]').textContent.includes('Email opened from Customers')`),true,'Whitespace-only email search shows the directory');
      await client.evaluate(`(()=>{window.__inboxEmailThread={...window.__inboxEmailThread,rentalConversation:{accountId:'account-jordan',bookingId:'booking-camera'}};const input=document.querySelector('#operator-root [aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'  linked@example.invalid ');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('#operator-root [data-testid="admin-email-thread-row"]')].some(row=>row.textContent.includes('Email opened from Customers'))`),true,'Trimmed search also finds linked rental emails');
      await client.evaluate(`(()=>{window.__emailPageMore=true;const input=document.querySelector('#operator-root [aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'no-match');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.match(await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]').textContent`),/Load older emails to search further/,'The older-page suggestion appears only when another page is available');
      await client.evaluate('window.__emailPageMore=false;window.__openFocusedInboxEmailAgain()');
      await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root h3')].some(heading=>heading.textContent==='Email opened from Customers')`),Boolean,'a new navigation opens the exact email even when linked to a rental');
      assert.equal(await client.evaluate('new URL(location.href).searchParams.get("emailThread")'),'linked-email','Opening tracked email keeps an email deep link');
      assert.equal(await client.evaluate(`!!document.querySelector('#operator-root [aria-label="Email conversation"] button[type="submit"]')`),true,'The renter email reply control stays available for linked threads');
      await client.evaluate(`window.__hideOpenEmailFromDirectory=true;window.__refreshEmailFixture()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelectorAll('#operator-root [data-testid="admin-email-thread-row"]').length`), count => count === 0, 'deep-linked email is outside loaded rows');
      await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All emails')).focus()`);
      await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
      await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter" });
      await waitForBrowserState(() => client.evaluate(`!!document.activeElement?.matches('#operator-root [aria-label="Search email conversations"]')`), Boolean, 'Back focuses email search when no row matches');
      await client.evaluate(`window.__hideOpenEmailFromDirectory=false;window.__openFocusedInboxEmailAgain()`);
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#operator-root [aria-label="Email conversation"] [data-email-address="to"]')`), Boolean, 'reopened email composer');
      await client.evaluate(`window.__raceEmailRead=true;window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'newer-email',direction:'in',state:'received',at:1700000000001,text:'Newest unread renter message'}];window.__inboxEmailThread={...window.__inboxEmailThread,unreadOwner:1,updatedAt:1700000000001,lastInboundMessageId:'newer-email'};window.__refreshEmailFixture()`);
      await waitForBrowserState(() => client.evaluate('window.__emailReadAttempts'),count=>count===1,'unread email mark starts');
      const readRetry=await client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] button')].some(button=>button.textContent.includes('Mark as read'))`);
      assert.equal(readRetry,true,'A stale read acknowledgement exposes a retry');
      await client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] button')].find(button=>button.textContent.includes('Mark as read')).click()`);
      await waitForBrowserState(() => client.evaluate(`window.__emailReadAttempts===2 && ![...document.querySelectorAll('#operator-root [aria-label="Email conversation"] button')].some(button=>button.textContent.includes('Mark as read'))`),Boolean,'read retry clears the recovery prompt');
      await client.evaluate(`window.__secondInboxEmailThread={...window.__inboxEmailThread,_id:'another-email',subject:'A separate email from the same customer'};window.__emailPageMore=false;window.__openFocusedInboxEmailAgain()`);
      await wait(60);
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]')?.dataset.conversationOpen`),'false','Opening tracked emails with multiple matches lets the admin choose the thread');
      assert.equal(await client.evaluate(`document.querySelectorAll('#operator-root [data-testid="admin-email-thread-row"]').length`),2);
      await client.evaluate(`[...document.querySelectorAll('#operator-root [data-testid="admin-email-thread-row"]')].find(row=>row.textContent.includes('A separate email from the same customer')).focus()`);
      await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", unmodifiedText: "\r" });
      await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter" });
      await waitForBrowserState(() => client.evaluate(`!!document.activeElement?.matches('#operator-root [data-testid="admin-inbox-conversation-pane"]')`), Boolean, 'opening an email row transfers mobile keyboard focus into its reader');
      assert.equal(await client.evaluate('new URL(location.href).searchParams.get("emailThread")'),'another-email','Choosing a specific match keeps its exact email deep link');
      for (const [width, height] of [[320,568],[390,740],[768,850]]) {
        await client.cmd('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:width<768});
        await client.evaluate(`window.__secondInboxEmailThread=null;window.__inboxEmailThread={...window.__inboxEmailThread,subject:'Extended renter subject '.repeat(22),name:'A very long renter name '.repeat(6)};window.__openFocusedInboxEmailAgain()`);
        await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] h3')?.textContent?.startsWith('Extended renter subject')`),Boolean,'long email subject opens');
        const fit=await waitForBrowserState(() => client.evaluate(`(()=>{const panel=document.querySelector('#operator-root [aria-label="Email conversation"]');const log=panel?.querySelector('[aria-live="polite"]');const form=panel?.querySelector('form');return log&&form?{log:log.clientHeight,formBottom:form.getBoundingClientRect().bottom,panelBottom:panel.getBoundingClientRect().bottom}:null})()`),Boolean,'email panel fits after responsive navigation');
        assert(fit.log>=88 && fit.formBottom<=fit.panelBottom+1,`Long contact details should preserve the reply form and readable email history at ${width} × ${height}: ${JSON.stringify(fit)}`);
        if (process.env.DBC_INBOX_LONG_EMAIL_SCREENSHOT && width===320) fs.writeFileSync(process.env.DBC_INBOX_LONG_EMAIL_SCREENSHOT,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      await client.cmd('Emulation.setDeviceMetricsOverride', {width:320,height:568,deviceScaleFactor:1,mobile:true});
      const emailDetails = await client.evaluate(`document.querySelector('#operator-root [aria-label="Email details"]')?.textContent`);
      assert.equal(emailDetails?.trim(),'Details','A touch control exposes the full subject and contact details');
      await client.evaluate(`document.querySelector('#operator-root [aria-label="Email details"]').click()`);
      const fullDetails=await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root dialog[open]')?.textContent`),Boolean,'full email details open');
      assert(fullDetails.includes('Extended renter subject '.repeat(22).trim()));
      assert(fullDetails.includes('linked@example.invalid'));
      if (process.env.DBC_INBOX_EMAIL_DETAILS_SCREENSHOT) fs.writeFileSync(process.env.DBC_INBOX_EMAIL_DETAILS_SCREENSHOT,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`document.querySelector('#operator-root dialog[open] button').click()`);
      assert.equal(await client.evaluate(`document.querySelector('#operator-root dialog[open]') !== null`),false);
      await client.cmd('Emulation.setDeviceMetricsOverride', {width:320,height:420,deviceScaleFactor:1,mobile:true});
      const composer = await waitForBrowserState(() => client.evaluate(`(()=>{const form=document.querySelector('#operator-root [aria-label="Email conversation"] form');const button=form?.querySelector('button[type="submit"]');return button?{bottom:button.getBoundingClientRect().bottom,formBottom:form.getBoundingClientRect().bottom,toolbarScroll:form.scrollTop}:null})()`),Boolean,'email composer remains visible on short phone viewport');
      if (process.env.DBC_INBOX_SHORT_EMAIL_SCREENSHOT) fs.writeFileSync(process.env.DBC_INBOX_SHORT_EMAIL_SCREENSHOT,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      assert(composer.bottom<=composer.formBottom+1 && composer.toolbarScroll===0,`Send remains visible without scrolling the composer: ${JSON.stringify(composer)}`);
      await client.evaluate(`window.__rejectEmailReply=true;const input=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'I will check your rental.');input.dispatchEvent(new Event('input',{bubbles:true}));`);
      await client.evaluate(`document.querySelector('#email-owner-reply').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);
      assert.equal(await client.evaluate('window.__emailReplyAttempts?.length??0'),0,'Plain Enter leaves email sending alone');
      await client.evaluate(`document.querySelector('#email-owner-reply').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,isComposing:true,bubbles:true,cancelable:true}))`);
      assert.equal(await client.evaluate('window.__emailReplyAttempts?.length??0'),0,'Composition never triggers a send shortcut');
      await client.evaluate(`document.querySelector('#email-owner-reply').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',ctrlKey:true,bubbles:true,cancelable:true}))`);
      assert.equal(await client.evaluate('window.__emailReplyAttempts?.length??0'),1,'Ctrl+Enter submits the current reply');
      const emailError=await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] form [role="alert"]')?.textContent`),Boolean,'failed email reply is explained');
      assert.match(emailError,/couldn’t confirm the email was sent.*draft.*retry/i);
      assert.doesNotMatch(emailError,/CONVEX|Request ID|test-invalid/);
      assert.equal(await client.evaluate(`document.querySelector('#email-owner-reply').value`),'I will check your rental.');
      if (process.env.DBC_INBOX_EMAIL_ERROR_SCREENSHOT) fs.writeFileSync(process.env.DBC_INBOX_EMAIL_ERROR_SCREENSHOT,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      const errorFit=await client.evaluate(`(()=>{const form=document.querySelector('#operator-root [aria-label="Email conversation"] form');const error=form.querySelector('[role="alert"]').getBoundingClientRect();const button=form.querySelector('button[type="submit"]').getBoundingClientRect();const bounds=form.getBoundingClientRect();return {errorBottom:error.bottom,sendBottom:button.bottom,formBottom:bounds.bottom,formTop:bounds.top,errorTop:error.top}})()`);
      assert(errorFit.errorTop>=errorFit.formTop && errorFit.errorBottom<=errorFit.formBottom+1 && errorFit.sendBottom<=errorFit.formBottom+1,`The send error and retry control are both visible: ${JSON.stringify(errorFit)}`);
      for (const draft of ["I will check your rental soon.", "I will check your rental."]) {
        await client.evaluate(`(() => {const field=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(draft)});field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      }
      await client.evaluate(`window.__rejectEmailReply=false;document.querySelector('#operator-root [aria-label="Email conversation"] button[type="submit"]').click()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] form [role="status"]')?.textContent`),state=>state==='Email accepted by provider','retry sends the saved reply');
      assert.equal(await client.evaluate('window.__emailReplyAttempts[0].replyId === window.__emailReplyAttempts[1].replyId'),true,'Retrying the original wording after an edit and undo keeps the same send key');
      await client.evaluate(`(()=>{window.__rejectEmailReply=true;const input=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'The provider will confirm this later.');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#operator-root [aria-label="Email conversation"] button[type="submit"]').click()})()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] form [role="alert"]')?.textContent`), Boolean, "uncertain browser response");
      await client.evaluate(`window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'unrelated-send',direction:'out',state:'sent',providerId:'out:email-owner:another-thread:'+window.__emailReplyAttempts.at(-1).replyId,at:1700000000004,text:'The provider will confirm this later.'}];window.__refreshEmailFixture()`);
      await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root article')].some(article=>article.textContent.includes('The provider will confirm this later.'))`), Boolean, "an unrelated send is visible");
      assert.equal(await client.evaluate(`document.querySelector('#email-owner-reply').value`), "The provider will confirm this later.");
      await client.evaluate(`(()=>{const sent=window.__emailReplyAttempts.at(-1);window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'durable-send',direction:'out',state:'sent',providerId:'out:email-owner:'+sent.threadId+':'+sent.replyId,at:1700000000005,text:sent.text}];window.__refreshEmailFixture()})()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] form [role="status"]')?.textContent`), status => status === "Email accepted by provider", "late exact provider receipt resolves the warning");
      assert.equal(await client.evaluate(`document.querySelector('#email-owner-reply').value`), "");
      await client.evaluate(`(()=>{const input=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Another delayed email.');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#operator-root [aria-label="Email conversation"] button[type="submit"]').click()})()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] form [role="alert"]')?.textContent`), Boolean, "second uncertain browser response");
      await client.evaluate(`(()=>{const input=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'A different draft to keep.');input.dispatchEvent(new Event('input',{bubbles:true}));const sent=window.__emailReplyAttempts.at(-1);window.__inboxEmailMessages=[...window.__inboxEmailMessages,{_id:'second-durable-send',direction:'out',state:'sent',providerId:'out:email-owner:'+sent.threadId+':'+sent.replyId,at:1700000000006,text:sent.text}];window.__refreshEmailFixture()})()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] form [role="status"]')?.textContent`), status => status === "Previous reply accepted by email provider", "late exact receipt identifies the earlier email");
      assert.equal(await client.evaluate(`document.querySelector('#email-owner-reply').value`), "A different draft to keep.");
      await client.evaluate(`window.__rejectEmailReply=false`);
      await client.evaluate(`(()=>{window.__deferEmailReply=true;const input=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'The first reply in progress.');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] button[type="submit"]').click()`);
      await waitForBrowserState(() => client.evaluate(`typeof window.__finishEmailReply`),state=>state==='function','the first reply is in flight');
      await client.evaluate(`(()=>{const input=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'My updated follow-up draft.');input.dispatchEvent(new Event('input',{bubbles:true}));window.__deferEmailReply=false;window.__finishEmailReply()})()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] form [role="status"]')?.textContent`),state=>state==='Previous reply accepted by email provider','sending the older draft keeps a distinct visible receipt');
      assert.equal(await client.evaluate(`document.querySelector('#email-owner-reply').value`),'My updated follow-up draft.');
      await client.evaluate(`(()=>{window.__rejectEmailReply=true;const input=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'I will check your second rental.');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] button[type="submit"]').click()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] form [role="alert"]')?.textContent`),Boolean,'the next failed reply shows its error');
      await client.evaluate(`(()=>{const input=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'I can check both rentals.');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Email conversation"] form [role="alert"]')?.textContent??null`),null,'Editing the previous failed draft clears its stale send error');
      await client.evaluate(`window.__rejectEmailReply=false;window.__repeatEmailReply=true;document.querySelector('#operator-root [aria-label="Email conversation"] button[type="submit"]').click()`);
      await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] form button')].some(button=>button.textContent.includes('Send the same reply again'))`),Boolean,'duplicate-send confirmation opens');
      assert.equal(await client.evaluate('window.__emailReplyAttempts.at(-2).replyId !== window.__emailReplyAttempts.at(-1).replyId'),true,'Submitting genuinely different wording starts a different send attempt');
      const emailAttemptsBeforeCancel=await client.evaluate('window.__emailReplyAttempts.length');
      const cancelDuplicate=await client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] form [role="alert"] button')].some(button=>button.textContent.includes('Keep draft'))`);
      assert.equal(cancelDuplicate,true,'Duplicate reply confirmation gives an explicit way to keep the draft');
      const repeatFit=await client.evaluate(`(()=>{const form=document.querySelector('#operator-root [aria-label="Email conversation"] form');const warning=[...form.querySelectorAll('[role="alert"]')].find(element=>element.textContent.includes('Send the same reply again'));const warningRect=warning.getBoundingClientRect();const formRect=form.getBoundingClientRect();return {warningTop:warningRect.top,warningBottom:warningRect.bottom,formTop:formRect.top,formBottom:formRect.bottom,focused:document.activeElement?.textContent?.trim()}})()`);
      assert(repeatFit.warningTop>=repeatFit.formTop && repeatFit.warningBottom<=repeatFit.formBottom+1 && repeatFit.focused==='Keep draft',`Duplicate warning and its safest choice are visible and focused: ${JSON.stringify(repeatFit)}`);
      await client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] form [role="alert"] button')].find(button=>button.textContent.includes('Keep draft')).click()`);
      assert.equal(await client.evaluate(`document.querySelector('#email-owner-reply').value`),'I can check both rentals.');
      assert.equal(await client.evaluate('window.__emailReplyAttempts.length'),emailAttemptsBeforeCancel,'Dismissing the warning sends no email');
      assert.equal(await client.evaluate(`document.activeElement?.id`),'email-owner-reply','Keeping the draft returns focus to the composer');
      await client.evaluate(`window.__repeatEmailReply=false`);
      await client.evaluate(`window.__inboxEmailThread={...window.__inboxEmailThread,accountId:'account-jordan',bookingId:'booking-camera',status:'human_requested',rentalConversation:null,rentalNavigation:null};window.__openFocusedInboxEmailAgain()`);
      const linkedFit=await waitForBrowserState(() => client.evaluate(`(()=>{const panel=document.querySelector('#operator-root [aria-label="Email conversation"]');const log=panel?.querySelector('[aria-live="polite"]');const send=panel?.querySelector('button[type="submit"]');return panel?.textContent.includes('Human requested')&&log&&send?{history:log.clientHeight,sendBottom:send.getBoundingClientRect().bottom,paneBottom:panel.getBoundingClientRect().bottom}:null})()`),Boolean,'linked urgent email is shown');
      if (process.env.DBC_INBOX_LINKED_URGENT_SCREENSHOT) fs.writeFileSync(process.env.DBC_INBOX_LINKED_URGENT_SCREENSHOT,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      assert(linkedFit.history>=58&&linkedFit.sendBottom<=linkedFit.paneBottom+1,`Linked urgent email leaves its history and send button visible: ${JSON.stringify(linkedFit)}`);
      assert.equal(await client.evaluate(`[...document.querySelectorAll('#operator-root [aria-label="Email conversation"] button')].some(button=>/Open (rental conversation|renter chat)/.test(button.textContent))`),false,"An email carrying an unverified rental ID does not fall through to account support");
      await client.evaluate(`window.__inboxEmailThread={...window.__inboxEmailThread,rentalNavigation:{accountId:'account-jordan',bookingId:'booking-camera'}};window.__refreshEmailFixture()`);
      await waitForBrowserState(() => client.evaluate(`(()=>{const details=document.querySelector('#operator-root [aria-label="Email details"]');if(!details)return false;details.click();return true})()`),Boolean,'the urgent email details are ready');
      const openRental=await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root dialog[open] button')].find(button=>button.textContent.includes('Open rental conversation'))?.textContent`),Boolean,'the linked rental shortcut stays available in email details');
      assert.match(openRental,/open rental conversation/i);
      await client.evaluate(`[...document.querySelectorAll('#operator-root dialog[open] button')].find(button=>button.textContent.includes('Open rental conversation')).click()`);
      await waitForBrowserState(() => client.evaluate(`location.search.includes('booking-camera')&&!document.querySelector('#operator-root dialog[open]')`),Boolean,'the shortcut opens the selected rental');
      console.log('PASS customer email deep link opens once and returns to the inbox on mobile; synthetic data only.');
      return;
    }
    if(process.env.DBC_INBOX_AUX_FAILURE_ONLY==='1'){
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:900,deviceScaleFactor:1,mobile:true});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?inbox-aux-failure=1`});
      await waitForBrowserState(() => client.evaluate('typeof window.__renderOperatorInbox'), state => state==='function', 'operator inbox fixture bootstrap');
      await client.evaluate('window.__inboxAuxFailure=true;window.__renderOperatorInbox()');
      const opened=await waitForBrowserState(
        () => client.evaluate(`!!document.querySelector('#operator-root [data-role="admin"] [data-message-id]')`),
        Boolean,'rental messages after optional inbox queries fail',
      );
      assert(opened,'Gmail, alert and unread failures do not replace rental messages');
      await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All rental conversations')).click()`);
      const reviewQueue = '#operator-root [data-testid="admin-review-queue-dialog"]';
      await waitForBrowserState(
        () => client.evaluate(`document.querySelector('#operator-root [aria-label^="Open review queue"]')?.getClientRects().length>0`),
        Boolean,'review queue is visible after returning to the mobile inbox',
      );
      await client.evaluate(`document.querySelector('#operator-root [aria-label^="Open review queue"]').click()`);
      const fallback = `${reviewQueue} [role="status"]`;
      await waitForBrowserState(
        () => client.evaluate(`[...document.querySelectorAll(${JSON.stringify(fallback)})].some(node=>node.textContent.includes('Some review items couldn’t load'))`),
        Boolean,'the consolidated review queue exposes the alert read failure',
      );
      assert.match(await client.evaluate(`[...document.querySelectorAll(${JSON.stringify(fallback)})].map(node=>node.textContent).join(' ')`),/Some review items couldn’t load/);
      const retryDimensions = await client.evaluate(`(() => {
        const retry = [...document.querySelectorAll('[data-testid="admin-review-queue-dialog"] button')].find(button=>button.textContent==='Retry review items');
        return {height:retry.getBoundingClientRect().height,width:retry.getBoundingClientRect().width,minimum:getComputedStyle(retry).minHeight};
      })()`);
      assert(retryDimensions.height>=43.5 && retryDimensions.width>=43.5,`The review queue retry is touch-sized: ${JSON.stringify(retryDimensions)}`);
      await client.evaluate(`window.__auxiliaryRecovered=true;
        const schedule=window.setTimeout.bind(window);
        window.setTimeout=(callback,delay,...args)=>schedule(callback,delay===15000?150:delay,...args);
        [...document.querySelectorAll('[data-testid="admin-review-queue-dialog"] button')].find(button=>button.textContent==='Retry review items').click()`);
      await waitForBrowserState(
        () => client.evaluate(`[...document.querySelectorAll(${JSON.stringify(fallback)})].every(node=>!node.textContent.includes('Retry review items'))`),
        Boolean,'inbox alerts retry after the query recovers',
      );
      await client.evaluate(`document.querySelector('#operator-root [aria-label="Close review queue"]').click()`);
      await client.evaluate(`window.__stallReviewPriority=true;document.querySelector('#operator-root [aria-label^="Open review queue"]').click()`);
      await waitForBrowserState(
        () => client.evaluate(`document.querySelector(${JSON.stringify(reviewQueue)})?.textContent.includes('Retry review items')`),
        Boolean,'a silent priority alert stall offers recovery',
      );
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(reviewQueue)})?.textContent.includes('No current items need review.')`),false);
      fs.writeFileSync('/tmp/dbc-review-items-retry-390.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-review-queue-dialog"] button')].find(button=>button.textContent==='Retry review items').click()`);
      await waitForBrowserState(()=>client.evaluate(`document.querySelector(${JSON.stringify(reviewQueue)})?.textContent.includes('No current items need review.')`),Boolean,'empty is shown only after all feeds respond');
      await client.evaluate(`document.querySelector('#operator-root [aria-label="Close review queue"]').click()`);
      await client.evaluate('window.__failInboxEmailStatus=true');
      await client.evaluate(`document.querySelectorAll('#operator-root [aria-label="Message channels"] button')[2].click()`);
      await waitForBrowserState(
        () => client.evaluate(`document.querySelector('#operator-root').innerText.includes('Email status unavailable')`),
        Boolean,'email channel exposes the separate email status failure',
      );
      await client.evaluate(`window.__failInboxEmailStatus=false;[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent==='Retry email status').click()`);
      await waitForBrowserState(
        () => client.evaluate(`!document.querySelector('#operator-root').innerText.includes('Email status unavailable')&&!!document.querySelector('#operator-root [aria-label="Search email conversations"]')`),
        Boolean,'email status retries without leaving the email channel',
      );
      await client.evaluate(`document.querySelectorAll('#operator-root [aria-label="Message channels"] button')[0].click()`);
      assert(await client.evaluate(`!!document.querySelector('#operator-root [aria-label="Filter rentals"]')`));
      console.log('PASS admin inbox optional query errors preserve rental conversations and channel switching.');
      return;
    }
    if (process.env.DBC_REVIEW_QUEUE_SHORT_LAYOUT_ONLY === "1") {
      for (const [width, height] of [[320, 420], [390, 568], [1280, 900]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 600 });
        await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
        await waitForBrowserState(() => client.evaluate("typeof window.__renderOperatorInbox"), state => state === "function", "owner Messages");
        await client.evaluate("window.__inboxFitFixture=true;window.__inboxChannelsFixture=true;window.__renderOperatorInbox()");
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#operator-root [data-role="admin"] [data-message-id]')`), Boolean, "selected conversation");
        await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All rental conversations')).click()`);
        const trigger = '#operator-root [aria-label^="Open review queue"]';
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(trigger)})?.getClientRects().length`), Boolean, "review queue trigger");
        await client.evaluate(`(()=>{const opener=document.querySelector(${JSON.stringify(trigger)});opener.focus();opener.click()})()`);
        const dialog = '[data-testid="admin-review-queue-dialog"]';
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(dialog)})?.querySelector('[aria-label="Close review queue"]')`), Boolean, "review queue");
        const read = () => client.evaluate(`(()=>{
          const dialog=document.querySelector(${JSON.stringify(dialog)});
          const close=dialog.querySelector('[aria-label="Close review queue"]');
          const header=dialog.querySelector('header');
          const body=header.nextElementSibling;
          const area=dialog.getBoundingClientRect();
          const box=close.getBoundingClientRect();
          return {width:box.width,height:box.height,top:box.top,dialogTop:area.top,dialogBottom:area.bottom,
            closeHit:document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)===close,
            viewport:innerHeight,horizontal:body.scrollWidth>body.clientWidth+1,visibleBody:body.clientHeight,
            bodyScroll:getComputedStyle(body).overflowY};
        })()`);
        await waitForBrowserState(() => client.evaluate(`document.activeElement?.getAttribute('aria-label')==='Close review queue'`), Boolean, "initial focus on Close review queue");
        const start = await read();
        fs.writeFileSync(`/tmp/dbc-short-review-queue-${process.env.DBC_QUEUE_CAPTURE || 'after'}-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(start.width>=44&&start.height>=44&&start.closeHit&&start.dialogTop>=0&&start.dialogBottom<=start.viewport&&!start.horizontal&&start.visibleBody>110&&start.bodyScroll==="auto",JSON.stringify(start));
        const body = `${dialog} header + div`;
        await client.evaluate(`(()=>{for(const panel of document.querySelectorAll(${JSON.stringify(dialog + ' details')})) panel.open=true})()`);
        if (width===320) await waitForBrowserState(() => client.evaluate(`(()=>{const body=document.querySelector(${JSON.stringify(body)});return body.scrollHeight-body.clientHeight})()`), count => count > 0, "expanded queue has content to scroll on a short phone");
        const expanded = await read();
        await client.evaluate(`document.querySelector(${JSON.stringify(body)}).scrollTop=800`);
        if (width===320) assert(await client.evaluate(`document.querySelector(${JSON.stringify(body)}).scrollTop>0`),"The expanded queue can scroll inside the phone viewport");
        const scrolled = await read();
        assert(scrolled.closeHit&&scrolled.top===expanded.top,"The close button stays reachable while scrolling the review queue");
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
        await waitForBrowserState(() => client.evaluate(`({open:!!document.querySelector(${JSON.stringify(dialog)}),focused:document.activeElement?.getAttribute('aria-label'),expected:document.activeElement?.matches(${JSON.stringify(trigger)})})`), state => !state.open && state.expected, "closing returns focus to the queue trigger");
      }
      console.log("PASS review queue safe dismissal and content fit at 320×420, 390×568 and desktop");
      return;
    }
    if (process.env.DBC_INBOX_LAYOUT_FIT_ONLY === "1") {
      for (const width of [1600,1280,768,390,320]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?inbox-fit=1`});
        await waitForBrowserState(() => client.evaluate("typeof window.__renderOperatorInbox"),state=>state==="function","owner Messages entry");
        await client.evaluate("window.__inboxFitFixture=true;window.__inboxChannelsFixture=true;window.__renderOperatorInbox()");
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#operator-root [data-role="admin"] [data-message-id]')`),Boolean,"selected rental in owner Messages");
        await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Enable phone alerts"]')?.textContent.includes('Reconnect alerts')`),Boolean,"owner alert control loads its signed-in state");
        await client.evaluate(`(async()=>{
          const fonts=document.createElement('link');fonts.rel='stylesheet';fonts.href='/site-fonts.css';
          await new Promise((resolve,reject)=>{fonts.onload=resolve;fonts.onerror=reject;document.head.append(fonts)});
          const css=document.createElement('style');css.textContent=':root{--font-inter:Inter,"Inter Fallback",sans-serif} body{font-family:var(--font-inter)}';document.head.append(css);await document.fonts.load('14px Inter');
          document.querySelector('#operator-root').scrollTop=0;
        })()`);
        const selected=await client.evaluate(`(()=>{
          const root=document.querySelector('#operator-root'), inbox=root.querySelector('#messages');
          const header=root.querySelector('[class*="managementHeader"]');
          const controls=[...header.querySelectorAll('button,a')].filter(node=>node.getClientRects().length);
          return {
            host:location.hostname,route:location.pathname,brand:root.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent,
            shell:root.querySelector('[data-management-role="admin"]')?.getAttribute('data-management-screen'),
            font:getComputedStyle(inbox).fontFamily,fontLoaded:[...document.fonts].some(font=>font.family==='Inter'&&font.status==='loaded'),
            width:innerWidth,scrollWidth:document.documentElement.scrollWidth,headerWidth:header.clientWidth,headerScrollWidth:header.scrollWidth,
            controls:controls.map(node=>({name:node.getAttribute('aria-label')||node.textContent.trim(),left:node.getBoundingClientRect().left,right:node.getBoundingClientRect().right,top:node.getBoundingClientRect().top})),
            sendBottom:root.querySelector('[data-testid="admin-rental-send-chat"]').getBoundingClientRect().bottom,
            layout:(()=>{const screen=root.querySelector('#messages'),aux=screen.querySelector('[data-testid="admin-inbox-auxiliary"]'),pane=screen.querySelector('[class*="inboxConversationPane"]'),box=node=>{const r=node?.getBoundingClientRect();return r&&{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height,display:getComputedStyle(node).display,gridColumn:getComputedStyle(node).gridColumn,gridRow:getComputedStyle(node).gridRow}};return{screen:box(screen),screenRows:getComputedStyle(screen).gridTemplateRows,aux:box(aux),auxCols:getComputedStyle(aux).gridTemplateColumns,pane:box(pane)}})()
          };
        })()`);
        assert(selected.host==="127.0.0.1"&&selected.route==="/"&&selected.brand.includes("DB CINEMA")&&selected.shell==="messages"&&selected.font.includes("Inter")&&selected.fontLoaded,JSON.stringify(selected));
        assert(selected.width===width&&selected.scrollWidth===width&&selected.headerScrollWidth<=selected.headerWidth,
          `The owner header preserves its viewport width: ${JSON.stringify(selected)}`);
        const ownerControls = ["Enable phone alerts","Renter reviews","Lock"];
        const actionTops = [];
        for(const name of ownerControls) {
          const control=selected.controls.find(control=>control.name===name);
          assert(control&&control.left>=0&&control.right<=width,`${name} remains visible at ${width}px`);
          actionTops.push(control.top);
        }
        assert(Math.max(...actionTops)-Math.min(...actionTops)<3,"The three owner controls occupy a single action row");
        if (width>=1151) fs.writeFileSync(`/tmp/dbc-owner-inbox-fit-debug-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        await client.evaluate(`document.querySelector('#operator-root header a[href="/admin/reviews"]').focus()`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        assert.equal(await client.evaluate("document.activeElement?.textContent.trim()"),"Lock","Tab reaches Lock after Renter reviews");
        if (width>=1151) assert(selected.sendBottom<=900,`Desktop Send stays visible below search and booking controls: ${JSON.stringify(selected)}`);
        fs.writeFileSync(`/tmp/dbc-owner-inbox-fit-selected-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        if (width<1151) {
          await client.evaluate(`document.querySelector('#operator-root textarea[placeholder="Message…"]').focus()`);
          assert(await client.evaluate(`(()=>{const box=document.querySelector('#operator-root [data-testid="admin-rental-send-chat"]').getBoundingClientRect();return box.top>=0&&box.bottom<=innerHeight+1})()`),"Focusing the mobile composer brings Send into view");
        }
        await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All rental conversations')).click()`);
        await client.evaluate("document.querySelector('#operator-root').scrollTop=0");
        const directory=await client.evaluate(`(()=>{
          const root=document.querySelector('[aria-label="Rental inbox navigation"]'),
                list=root.querySelector('[class*="conversationList"]'),
                first=list.querySelector('[class*="directoryCardButton"]'),
                notices=document.querySelector('#operator-root [data-testid="admin-inbox-auxiliary"]');
          return {height:list.clientHeight,firstBottom:first.getBoundingClientRect().bottom,noticesHeight:notices.clientHeight,noticeContents:notices.scrollHeight,noticeOverflow:getComputedStyle(notices).overflowY,noticeMaxHeight:getComputedStyle(notices).maxHeight};
        })()`);
        assert(directory.height>=160&&directory.firstBottom<=900,JSON.stringify(directory));
        assert(directory.noticesHeight>0&&directory.noticeContents<=directory.noticesHeight+1&&directory.noticeOverflow!=='auto'&&directory.noticeOverflow!=='scroll'&&directory.noticeMaxHeight==='none',`Inbox notices stay in the normal page layout instead of a clipped side scroll: ${JSON.stringify(directory)}`);
        await client.evaluate(`document.querySelector('#operator-root [aria-haspopup="dialog"]').click()`);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-review-queue-dialog"]:modal [aria-label="Identity check delivery failures"]')`),Boolean,"identity check controls in the review queue");
        assert(await client.evaluate(`(()=>{
          const dialog=document.querySelector('[data-testid="admin-review-queue-dialog"]');
          const identity=dialog.querySelector('[aria-label="Identity check delivery failures"]');
          identity.querySelector('summary').click();
          const links=[...identity.querySelectorAll('button')];
          const last=links.at(-1);
          last?.focus();
          return links.length===10&&document.activeElement===last;
        })()`),"Expanding identity failures keeps every retry keyboard-accessible in the review queue");
        await client.evaluate(`document.querySelector('[aria-label="Close review queue"]').click()`);
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref.startsWith('restrictedIdentityAlerts.')).length`),0,"Viewing notifications and moving focus never retries an identity check");
        if (width===390) {
          await client.evaluate(`[...document.querySelectorAll('#operator-root [class*="directoryCardButton"]')].find(row=>row.textContent.includes('Unlinked rental fixture')).click()`);
          await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#operator-root [data-testid="admin-rental-chat-unlinked"]')`),Boolean,"unlinked rental opens with a helpful messaging state");
          const unlinked=await client.evaluate(`(()=>{
            const root=document.querySelector('#operator-root #messages');
            return {
              tools:!!root.querySelector('[aria-label="Rental management controls"]'),
              composer:!!root.querySelector('textarea[placeholder="Message…"]'),
              handoff:[...root.querySelectorAll('button')].some(button=>button.textContent.includes('Pause Gaffer')),
              sendAttempt:window.__queryCalls.some(call=>call.ref==='rentalChat.getSendAttempt'&&call.args.bookingId==='booking-unlinked')
            };
          })()`);
          assert.deepEqual(unlinked,{tools:true,composer:false,handoff:false,sendAttempt:false},"An unlinked rental keeps its booking controls and avoids out-of-scope messaging actions");
        }
        console.log(`PASS owner Messages at ${width}px, ${directory.height}px conversation list, visible composer and unclipped notices.`);
      }
      for (const width of [390,1440]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?inbox-alert-cursor=1`});
        await waitForBrowserState(() => client.evaluate("typeof window.__renderOperatorInbox"),state=>state==="function","owner Messages alert entry");
        await client.evaluate("window.__inboxFitFixture=true;window.__inboxChannelsFixture=true;window.__alertPaginationFixture=true;window.__renderOperatorInbox()");
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#operator-root [data-role="admin"] [data-message-id]')`),Boolean,"owner Messages rendered before opening alerts");
        await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All rental conversations')).click()`);
        const toggle = `document.querySelector('#operator-root [aria-haspopup="dialog"]')`;
        const loadOlder = `[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent==='Load older alerts')`;
        assert(await client.evaluate(`!!(${toggle})`), `An empty filtered alert page still allows pagination at ${width}px`);
        assert(!await client.evaluate(`(${toggle}).textContent.includes('0 to review')`),"No empty count is implied while the first visible alert is still ahead");
        await client.evaluate(`(${toggle}).focus()`);
        const enter = async () => {
          await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:"\r"});
          await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        };
        await enter();
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-review-queue-dialog"]:modal')`),Boolean,"review queue opens");
        for (let page=0;page<2;page++) {
          assert(await client.evaluate(`!!(${loadOlder})`), `Filtered page ${page+1} keeps the forward cursor reachable`);
          await client.evaluate(`(${loadOlder}).focus()`);
          await enter();
          await waitForBrowserState(() => client.evaluate(`document.querySelector('#rental-attention-list [role="status"]')?.textContent`),text=>text?.includes('Loading older alerts'),"the expanded panel remains visible during the next request");
          await client.evaluate("window.__completeInboxAlertPage()");
          await waitForBrowserState(() => client.evaluate(`!document.querySelector('#rental-attention-list [role="status"]')`),Boolean,"the requested alert page settles");
        }
        const history=await client.evaluate(`(()=>{
          const region=document.querySelector('#rental-attention-list');
          const summary=region?.querySelector('[data-testid="admin-inbox-attention-summary"]');
          const summaryStyle=summary&&getComputedStyle(summary);
          return {
            visible:region?.innerText.includes('Older rental request fixture'),
            countLabel:region?.parentElement.textContent.includes('1 to review'),
            summaryClamp:summaryStyle?.webkitLineClamp,
            summaryOverflow:!!summary&&summary.scrollHeight>summary.clientHeight,
            summaryLines:summary?Math.round(summary.clientHeight/(parseFloat(summaryStyle.lineHeight)||1)):0,
            loads:window.__queryCalls.filter(call=>call.ref==='adminNotifications.unreadPage').map(call=>call.args.count),
            acknowledgements:window.__mutationCalls.filter(call=>call.ref==='adminNotifications.acknowledge').length,
            exhausted:!(${loadOlder}),
          };
        })()`);
        assert.deepEqual(history,{visible:true,countLabel:true,summaryClamp:"1",summaryOverflow:true,summaryLines:1,loads:[30,30],acknowledgements:0,exhausted:true},"The review count is explicit and the alert summary is compact while older requests remain reachable without acknowledging them");
        const presentation=await client.evaluate(`(async()=>{
          const fonts=document.createElement('link');fonts.rel='stylesheet';fonts.href='/site-fonts.css';
          await new Promise((resolve,reject)=>{fonts.onload=resolve;fonts.onerror=reject;document.head.append(fonts)});
          const css=document.createElement('style');css.textContent=':root{--font-inter:Inter,"Inter Fallback",sans-serif} body{font-family:var(--font-inter)}';document.head.append(css);
          await document.fonts.load('14px Inter');
          const shell=document.querySelector('#operator-root [data-management-role="admin"]');
          document.querySelector('#rental-attention-list').scrollIntoView({block:'nearest'});
          return {host:location.hostname,view:shell?.dataset.managementScreen,font:getComputedStyle(shell).fontFamily,interLoaded:[...document.fonts].some(font=>font.family==='Inter'&&font.status==='loaded'),bodyWidth:document.documentElement.scrollWidth};
        })()`);
        assert(presentation.host==="127.0.0.1"&&presentation.view==="messages"&&presentation.font.includes("Inter")&&presentation.interLoaded&&presentation.bodyWidth===width,JSON.stringify(presentation));
        fs.writeFileSync(`/tmp/dbc-86-older-alerts-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        console.log(`PASS owner alert pagination at ${width}px: two empty filtered pages, older unread alert reachable via keyboard.`);
      }
      return;
    }
    if (process.env.DBC_INBOX_CHANNELS_ONLY === '1') {
      for (const width of [320, 1500]) {
        await client.cmd('Emulation.setDeviceMetricsOverride', {width, height:850, deviceScaleFactor:1, mobile:width<600});
        await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/?inbox-channels=1`});
        await waitForBrowserState(() => client.evaluate('typeof window.__renderOperatorInbox'), state => state==='function', 'operator inbox fixture bootstrap');
        await client.evaluate('window.__inboxChannelsFixture=true;window.__renderOperatorInbox()');
        await waitForBrowserState(() => client.evaluate(`!![...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All rental conversations'))`), Boolean,'open rental conversation');
        await client.evaluate(`(()=>{const input=document.querySelector('#operator-root textarea[placeholder="Message…"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Unsent fixture draft');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelectorAll('#operator-root [aria-label="Message channels"] button')[0].click();})()`);
        assert.equal(await client.evaluate(`document.querySelector('#operator-root textarea[placeholder="Message…"]')?.value`),'Unsent fixture draft','Clicking the active channel keeps the current conversation and unsent draft');
        await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All rental conversations')).click()`);
        const view = await client.evaluate(`(()=>{
          const inbox=document.querySelector('#operator-root #messages'), channels=inbox?.querySelector('[aria-label="Message channels"]'), filter=inbox?.querySelector('[aria-label="Filter rentals"]');
          return {channels:[...(channels?.querySelectorAll('button')??[])].map(button=>button.textContent.trim()), options:[...(filter?.options??[])].map(option=>option.value), width:channels?.clientWidth, scroll:channels?.scrollWidth};
        })()`);
        assert.deepEqual(view.channels.map(label=>label.replace(/\s*\d+$/,'')), ['Rentals','Support','Email']);
        assert(view.options.includes('all')&&view.options.includes('unread')&&view.options.includes('confirmed'));
        assert(view.width>0&&view.scroll<=view.width,`Message channels fit at ${width}px`);
        const filterLayout = await client.evaluate(`(()=>{const root=document.querySelector('#operator-root #messages'),search=root.querySelector('[aria-label="Search rental conversations"]'),filter=root.querySelector('[aria-label="Filter rentals"]'),a=search.getBoundingClientRect(),b=filter.getBoundingClientRect();return {search:a.toJSON(),filter:b.toJSON(),viewport:innerWidth}})()`);
        assert(filterLayout.search.left>=0&&filterLayout.filter.right<=width+1&&filterLayout.search.right<=width+1,`Inbox filters stay in the viewport at ${width}px`);
        if (width===320) assert(filterLayout.filter.top>=filterLayout.search.bottom,`Narrow inbox search and filter have separate full-width rows: ${JSON.stringify(filterLayout)}`);
        await client.evaluate(`(()=>{const filter=document.querySelector('#operator-root [aria-label="Filter rentals"]');filter.value='unread';filter.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        const unreadView = await waitForBrowserState(() => client.evaluate(`(()=>{const root=document.querySelector('#operator-root'), buttons=root.querySelectorAll('[aria-label="Message channels"] button'), conversation=root.querySelector('[aria-label="Rental inbox navigation"]');return {rentalActive:buttons[0].getAttribute('aria-pressed'),filter:root.querySelector('[aria-label="Filter rentals"]').value,stage:window.__queryCalls.filter(entry=>entry.ref==='rentalChat.adminPage').at(-1)?.args.stage,unread:conversation.innerText.includes('Jordan Blake'),read:conversation.innerText.includes('Read rental fixture')};})()`), state => state.stage==='unread'&&state.unread&&!state.read, 'indexed unread rental view');
        assert.deepEqual(unreadView, {rentalActive:'true',filter:'unread',stage:'unread',unread:true,read:false});
        assert.equal(await client.evaluate(`window.__queryCalls.some(entry=>entry.ref==='rentalChat.unreadTotals')`),false,'The inbox reuses the channel breakdown for its unread total');
        fs.writeFileSync(`/tmp/dbc-inbox-channel-filter-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelectorAll('#operator-root [aria-label="Message channels"] button')[1].click()`);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#operator-root [aria-label="Search support conversations"]')`), Boolean,'support channel directory');
        assert.equal(await client.evaluate(`!!document.querySelector('#operator-root [aria-label="Filter rentals"]')`),false);
        await client.evaluate(`document.querySelectorAll('#operator-root [aria-label="Message channels"] button')[2].click()`);
        assert.equal(await client.evaluate(`!!document.querySelector('#operator-root [aria-label="Search email conversations"]')`),true);
      }
      console.log('PASS admin inbox channels and unread rental filter at 320px and 1500px; synthetic data only.');
      return;
    }
    if (process.env.DBC_CARD_CLAIM_SCOPE === '1') {
      for (const width of [1500, 320]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visual=1&billing-children=1`});
        const lensChat=`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.getAttribute('aria-label')?.includes('Sony 24–70mm GM + variable ND'))`;
        for (let attempt=0;attempt<80&&!await client.evaluate(`!!(${lensChat})`);attempt++) await wait(50);
        assert.deepEqual(await client.evaluate(`(()=>{const section=document.querySelector('[data-testid="admin-accounts"]');return{route:location.pathname,local:location.hostname,brand:document.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent?.trim().includes('DB'),font:!!section&&getComputedStyle(section).fontFamily.length>0}})()`),{route:'/',local:'127.0.0.1',brand:true,font:true});
        const selector='[aria-label="Rental for payment controls"]';
        const paymentPickerValue=()=>client.evaluate(`document.querySelector(${JSON.stringify(selector)})?.value ?? null`);
        const showChatPane=()=>client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.trim()==='Chat')?.click()`);
        const openCardClaims=async()=>{
          await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'saved card');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
          await client.evaluate(`document.querySelector('[data-testid="admin-control-payments"]').click()`);
        };
        await client.evaluate("window.__queryCalls=[]");
        await openCardClaims();
        await waitForBrowserState(paymentPickerValue,value=>value==="","Unscoped card claims rental picker");
        assert.equal(await client.evaluate("window.__queryCalls.filter(call=>call.ref==='securityChargeState.list').length"),0,'Opening claims from general support does not load an arbitrary rental');
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Saved-card damage and late-fee controls"]')`),false);
        await showChatPane();
        await waitForBrowserState(()=>client.evaluate(`!!(${lensChat})`),Boolean,"Lens chat is visible after leaving the payment panel");
        await client.evaluate("window.__queryCalls=[]");
        await client.evaluate(`(${lensChat}).click()`);
        await openCardClaims();
        await waitForBrowserState(paymentPickerValue,value=>value==="booking-lens","Lens rental card claims");
        await waitForBrowserState(()=>client.evaluate("window.__queryCalls.filter(call=>call.ref==='securityChargeState.list'&&call.args.bookingId==='booking-lens').length"),count=>count>0,"Lens rental claim query");
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(selector)})?.value`),'booking-lens','Card claims from the lens conversation opens that exact rental');
        const queried=await client.evaluate(`window.__queryCalls.filter(call=>call.ref==='securityChargeState.list').map(({args})=>({id:args.bookingId,admin:args.admin,token:args.token}))`);
        assert(queried.length>0&&queried.every(call=>call.id==='booking-lens'&&call.admin===true&&call.token==='synthetic-admin'),JSON.stringify(queried));
        const geometry=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="admin-account-payments"]');panel.scrollIntoView({block:'center',behavior:'instant'});const box=panel.getBoundingClientRect();return{left:box.left,right:box.right,width:innerWidth,scrollWidth:document.documentElement.scrollWidth,headings:panel.querySelectorAll('h3').length,pickers:panel.querySelectorAll(${JSON.stringify(selector)}).length,amountBottoms:[...panel.querySelectorAll('[class*="metrics"] strong')].map(amount=>amount.getBoundingClientRect().bottom)};})()`);
        assert(geometry.left>=0&&geometry.right<=geometry.width&&geometry.scrollWidth<=geometry.width&&geometry.headings===1&&geometry.pickers===1,JSON.stringify(geometry));
        assert(geometry.amountBottoms.length===3&&Math.max(...geometry.amountBottoms)-Math.min(...geometry.amountBottoms)<=1,`The three amounts stay aligned even when their labels wrap: ${JSON.stringify(geometry)}`);
        await client.evaluate(`document.querySelector('[aria-label="Saved-card damage and late-fee controls"]')?.scrollIntoView({block:'center',behavior:'instant'})`);
        await wait(100);
        fs.writeFileSync(`/tmp/dbc-customer-card-claim-scope-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`(()=>{const picker=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(picker,'booking-camera');picker.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(selector)})?.value`),'booking-camera','Admins can still explicitly choose a different rental');
        await showChatPane();
        await client.evaluate("window.__queryCalls=[]");
        await openCardClaims();
        await waitForBrowserState(paymentPickerValue,value=>value==="booking-lens","Reopening claims from the lens conversation resets the payment rental");
        assert.deepEqual(await client.evaluate(`[...new Set(window.__queryCalls.filter(call=>call.ref==='securityChargeState.list').map(call=>call.args.bookingId))]`),['booking-lens'],'A repeated shortcut reads only the rental from its chat');
        await showChatPane();
        await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support')).click()`);
        await waitForBrowserState(paymentPickerValue,value=>value==="","Returning to support clears the prior rental selection");
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Saved-card damage and late-fee controls"]')`),false,'The previous claim form stays closed in unscoped support');

        await client.evaluate(`window.__renderFocusedAccount({accountId:'account-jordan',email:'jordan@example.invalid',bookingId:'booking-lens',controlId:'payments'})`);
        const linkedPicker=()=>client.evaluate(`document.querySelector('#focused-account-root '+${JSON.stringify(selector)})?.value ?? null`);
        await waitForBrowserState(linkedPicker,value=>value==="booking-lens","Exact card claims link from Messages");
        await client.evaluate(`[...document.querySelectorAll('#focused-account-root [aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support')).click()`);
        await waitForBrowserState(linkedPicker,value=>value==="","Explicit Support clears the incoming Messages booking target");
      }
      console.log('PASS saved-card claims follow the selected rental chat on desktop and mobile, with an explicit rental switch.');return;
    }
    if (process.env.DBC_GAFFER_EXTENSION_REVIEW_ONLY === '1') {
      for (const width of [320, 1500]) {
        for (const stale of [false, true]) {
          await client.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:width<600});
          await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?operator-extension-dedupe=1`});
          await waitForBrowserState(() => client.evaluate('typeof window.__renderOperatorInbox'), state => state==='function', 'operator inbox fixture bootstrap');
          await client.evaluate(`window.__activeCameraReturn=true;window.__liveExtensionReviewTarget=${JSON.stringify((stale?'a':'e').repeat(64))};window.__renderOperatorInbox()`);
          const gaffer = '#operator-root [aria-label="Question for Gaffer"]';
          await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(gaffer)})`),Boolean,'selected rental Gaffer');
          await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(gaffer)});input.closest('details').open=true;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Approve the extension request');input.dispatchEvent(new Event('input',{bubbles:true}));input.closest('form').requestSubmit()})()`);
          const shortcut = `[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent==='Review extension request'&&button.dataset.testid!=='extension-review')`;
          await waitForBrowserState(()=>client.evaluate(`!!(${shortcut})`),Boolean,'Gaffer request review shortcut');
          await client.evaluate(`(${shortcut}).click()`);
          const nativeReview = '#operator-root [data-testid="extension-owner-review"]';
          if (stale) {
            await waitForBrowserState(()=>client.evaluate(`document.querySelector('#operator-root')?.textContent.includes('unavailable for this rental')`),Boolean,'stale review stays closed',6500);
            assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(nativeReview)})`), false);
          } else {
            await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(nativeReview)})?.getClientRects().length`),Boolean,'native extension decision is open');
            assert.equal(await client.evaluate(`document.querySelector('#operator-root [data-testid="extension-approved-time"]')?.value`),'17:00');
          }
          assert.deepEqual(await client.evaluate(`window.__mutationCalls.filter(call=>!['adminGaffer.answer','rentalChat.markRead'].includes(call.ref))`), [], 'Gaffer has no write or payment side effects');
        }
      }
      console.log('PASS Gaffer exact extension handoff: current and stale review at 320px and 1500px with no writes.');
      return;
    }
    if (process.env.DBC_INBOX_DRAWER_TAB_ONLY === '1') {
      for (const [width,height] of [[320,420],[390,560],[768,640]]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?operator-extension-dedupe=1`});
        await waitForBrowserState(()=>client.evaluate('typeof window.__renderOperatorInbox'),state=>state==='function','operator inbox fixture bootstrap');
        await client.evaluate('window.__activeCameraReturn=true;window.__renderOperatorInbox()');
        const trigger='#operator-root button[aria-label="Booking controls"]';
        const drawer='#operator-root [aria-label="Rental management controls"]';
        const close=`${drawer} [aria-label="Close booking details and controls"]`;
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(trigger)})?.getClientRects().length`),Boolean,'booking controls trigger');
        await client.evaluate(`document.querySelector(${JSON.stringify(trigger)}).click()`);
        await waitForBrowserState(()=>client.evaluate(`document.activeElement?.matches(${JSON.stringify(close)})`),Boolean,'booking drawer is open and Close holds focus');
        await client.evaluate(`[...document.querySelectorAll(${JSON.stringify(`${drawer} details`)})].forEach(details=>{details.open=false})`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9,modifiers:8});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9,modifiers:8});
        const reverse=await client.evaluate(`document.activeElement?.tagName+":"+document.activeElement?.textContent.trim()`);
        fs.writeFileSync(`/tmp/dbc-admin-tools-expanded-tab-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert.equal(reverse,"SUMMARY:Extension requests",`Shift+Tab from Close wraps to the final visible control at ${width}px`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        assert.equal(await client.evaluate(`document.activeElement?.matches(${JSON.stringify(close)})`),true,`Tab from the final visible control wraps to Close at ${width}px`);
      }
      console.log('PASS admin booking drawer Tab and Shift+Tab skip closed details and wrap inside the drawer.');
      return;
    }
    if (process.env.DBC_INBOX_DRAWER_SCROLL_ONLY === '1') {
      for (const [width,height] of [[320,420],[390,560],[768,640]]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?operator-extension-dedupe=1`});
        await waitForBrowserState(()=>client.evaluate('typeof window.__renderOperatorInbox'),state=>state==='function','operator inbox fixture bootstrap');
        await client.evaluate('window.__activeCameraReturn=true;window.__renderOperatorInbox()');
        const trigger='#operator-root button[aria-label="Booking controls"]';
        const drawer='#operator-root [aria-label="Rental management controls"]';
        const close=`${drawer} [aria-label="Close booking details and controls"]`;
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(trigger)})?.getClientRects().length`),Boolean,'booking controls trigger');
        await client.evaluate(`document.querySelector(${JSON.stringify(trigger)}).click()`);
        await waitForBrowserState(()=>client.evaluate(`document.querySelector(${JSON.stringify(drawer)})?.getAttribute('role')==='dialog'`),Boolean,'booking drawer is open');
        const layout=await client.evaluate(`(()=>{
          const panel=document.querySelector(${JSON.stringify(drawer)});
          const close=document.querySelector(${JSON.stringify(close)});
          const extension=panel.querySelector('[data-testid="rental-extension-panel"]');
          extension.closest('details').open=true;
          const scroller=[panel,...panel.children].find(element=>element.scrollHeight>element.clientHeight+30&&getComputedStyle(element).overflowY==='auto');
          if(!scroller)return null;
          scroller.scrollTop=scroller.scrollHeight;
          const area=panel.getBoundingClientRect(),button=close.getBoundingClientRect();
          return {scrollTop:scroller.scrollTop,visible:button.top>=area.top&&button.bottom<=area.bottom&&close.contains(document.elementFromPoint(button.x+button.width/2,button.y+button.height/2)),insideViewport:area.left>=0&&area.right<=innerWidth};
        })()`);
        fs.writeFileSync(`/tmp/dbc-admin-tools-expanded-scroll-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        assert(layout?.scrollTop>30&&layout.visible&&layout.insideViewport,`Booking details remain easy to close from the expanded extension controls at ${width}px: ${JSON.stringify(layout)}`);
        await client.evaluate(`document.querySelector(${JSON.stringify(close)}).click()`);
        await waitForBrowserState(()=>client.evaluate(`document.activeElement?.matches(${JSON.stringify(trigger)})`),Boolean,'closing from below returns focus to the Booking controls button');
      }
      console.log('PASS admin booking drawer keeps Close visible after scrolling expanded controls at 320px, 390px and 768px.');
      return;
    }
    if (process.env.DBC_INBOX_CLOSED_DRAWER_FOCUS_ONLY === '1') {
      await client.cmd('Emulation.setDeviceMetricsOverride', {width:1500,height:900,deviceScaleFactor:1,mobile:false});
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?operator-extension-dedupe=1`});
      await waitForBrowserState(() => client.evaluate('typeof window.__renderOperatorInbox'), state => state==='function', 'operator inbox fixture bootstrap');
      await client.evaluate('window.__activeCameraReturn=true;window.__renderOperatorInbox()');
      await waitForBrowserState(() => client.evaluate(`(()=>{const root=document.querySelector('#operator-root');return !!root?.querySelector('[data-testid="admin-control-search"]')&&!!root.querySelector('[data-testid="rental-extension-panel"]')})()`), Boolean, 'RentalInbox control search and extension panel');
      const drawerBefore = await client.evaluate(`(()=>{const panel=document.querySelector('#operator-root [data-testid="rental-extension-panel"]'),drawer=panel?.closest('[aria-label="Rental management controls"]');return {hidden:drawer?.getAttribute('aria-hidden'),visible:!!panel?.getClientRects().length}})()`);
      assert.deepEqual(drawerBefore,{hidden:'true',visible:false},'At 1500px the rental tools drawer starts closed and hidden');
      const before = await client.evaluate('window.__mutationCalls.length');
      await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Review customer requests');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root [role="option"]')].map(option=>option.dataset.testid)`), results => results.length === 1 && results[0] === 'admin-control-customer-requests', 'exact customer request control');
      await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-customer-requests"]').click()`);
      await waitForBrowserState(() => client.evaluate(`document.activeElement?.matches('#operator-root [data-testid="rental-customer-requests"]') && !!document.activeElement.getClientRects().length`), Boolean, 'closed-drawer customer request heading receives focus', 4500);
      assert.match(await client.evaluate(`document.activeElement.closest('section').textContent`), /Older date change remains in history/);
      assert.deepEqual(await client.evaluate(`window.__mutationCalls.slice(${before}).filter(call=>call.ref!=='rentalChat.markRead')`),[],'Opening customer requests leaves decisions and payments untouched');
      await client.evaluate(`document.querySelector('#operator-root [aria-label="Close booking details and controls"]').click()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Rental management controls"]').getAttribute('aria-hidden') === 'true'`), Boolean, 'rental tools drawer closes before independent extension check');
      for (const [question, control] of [
        ['Move the collection earlier', 'pickup'],
        ['Change the drop-off to 6pm', 'return-time'],
        ['Cancel the unpaid delivery quote', 'delivery'],
      ]) {
        await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(question)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await waitForBrowserState(
          () => client.evaluate(`[...document.querySelectorAll('#operator-root [role="option"]')].map(option=>option.dataset.testid)`),
          results => results.length === 1 && results[0] === `admin-control-${control}`,
          `exact rental control for ${question}`,
        );
      }
      await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'extend rental');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await wait(60);
      await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-extension"]').click()`);
      const focused = await waitForBrowserState(() => client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),panel=root?.querySelector('[data-testid="rental-extension-panel"]'),drawer=panel?.closest('[aria-label="Rental management controls"]');return {focused:document.activeElement===panel,visible:!!panel?.getClientRects().length,drawerOpen:!!drawer&&drawer.getAttribute('aria-hidden')!=='true'}})()`), state => state.focused&&state.visible&&state.drawerOpen, 'closed-drawer extension panel to open and receive focus', 4500);
      assert.deepEqual(focused,{focused:true,visible:true,drawerOpen:true},'Searching Extension requests opens the closed tools drawer and focuses the actual extension panel');
      assert.equal(await client.evaluate(`document.querySelectorAll('#operator-root [data-testid="extension-request-status"]').length`),1,'The inbox displays a single active extension review');
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Review customer requests"]')?.textContent.includes('Active extension should appear only in its dedicated panel.')`),false,'The active extension is omitted from the generic request history');
      assert.deepEqual(await client.evaluate(`window.__mutationCalls.slice(${before}).filter(call=>call.ref!=='rentalChat.markRead')`),[],'Opening extension controls does not perform a financial or approval action');
      await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),group=root.querySelector('[data-testid="inbox-manage-rental"]');const original=group.querySelector('[data-testid="rental-action-cancel"]');original?.removeAttribute('data-testid');const button=document.createElement('button');button.dataset.testid='rental-action-cancel';button.disabled=true;button.title='Resolve the renter’s open request first';button.addEventListener('click',()=>window.__deferredCancellationOpened=true);group.append(button);const input=root.querySelector('[data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Cancel rental');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#operator-root [data-testid="admin-control-cancel"]')`), Boolean, 'blocked cancellation result');
      await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-cancel"]').click()`);
      await wait(100);
      await client.evaluate(`document.querySelector('#operator-root [data-testid="rental-action-cancel"]').disabled=false`);
      await wait(150);
      assert(!await client.evaluate('window.__deferredCancellationOpened'), 'A blocked finder selection must not open the operation if it later becomes eligible');
      assert.match(await client.evaluate(`[...document.querySelectorAll('#operator-root [role="status"]')].map(node=>node.textContent).join(' ')`), /Resolve the renter’s open request first/, 'The finder immediately explains the known blocker');
      await client.evaluate(`document.querySelector('#operator-root [data-testid="rental-action-cancel"]').remove()`);
      await client.evaluate(`document.querySelector('#operator-root [data-testid="inbox-manage-rental"]').open=true;`);
      const returnAction='#operator-root [data-testid="rental-action-return"]';
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(returnAction)})`),Boolean,'return inspection shortcut inside booking controls');
      await client.evaluate(`(()=>{const target=document.querySelector(${JSON.stringify(returnAction)});for(let group=target.closest('details');group;group=group.parentElement.closest('details'))group.open=true;target.focus();})()`);
      assert.equal(await client.evaluate(`document.activeElement?.matches(${JSON.stringify(returnAction)})`), true, 'Return control is keyboard reachable');
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
      await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      const inspection='#operator-root dialog[open][aria-labelledby="return-inspection-title"]';
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(inspection)})`),Boolean,'nested return inspection');
      const closeTarget = await client.evaluate(`(()=>{const box=document.querySelector(${JSON.stringify(inspection+' [aria-label="Close return inspection"]')}).getBoundingClientRect();return {width:box.width,height:box.height,fit:box.left>=0&&box.right<=innerWidth};})()`);
      assert(closeTarget.width>=44&&closeTarget.height>=44&&closeTarget.fit,'The return drawer Close control has a complete touch target');
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await waitForBrowserState(()=>client.evaluate(`!document.querySelector(${JSON.stringify(inspection)})`),Boolean,'Escape closes the nested inspection');
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental management controls"]')?.getAttribute('data-drawer-open')`),'true','Escape closes only the topmost return inspection');
      assert.equal(await client.evaluate(`document.activeElement?.matches(${JSON.stringify(returnAction)})`),true,'Closing return inspection restores focus to its initiating operation');
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
      await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(inspection)})`),Boolean,'return inspection can reopen with keyboard');
      await client.evaluate(`document.querySelector(${JSON.stringify(inspection+' [aria-label="Close return inspection"]')}).click()`);
      await waitForBrowserState(()=>client.evaluate(`document.activeElement?.matches(${JSON.stringify(returnAction)})`),Boolean,'Close button restores focus to return control');
      console.log('PASS closed-drawer extension search opens and focuses the panel without an action.');return;
    }
    if (process.env.DBC_EXTENSION_SHORTCUT_SCOPE === '1') {
      const selector = '[data-testid="rental-extension-panel"]';
      const shortcut = '[data-testid="admin-chat-extension-shortcut"]';
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`;
      for (const width of [320, 1500]) {
        await client.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visual=1`});
        for (let attempt=0;attempt<80&&!await client.evaluate(`!!(${cameraChat})`);attempt++) await wait(50);
        assert.match(await client.evaluate(`document.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent ?? ""`),/DB CINEMA/i);
        await client.evaluate(`(${cameraChat}).click()`);
        await client.evaluate(`document.querySelector('[data-testid="admin-account-section-rentals"]').click()`);
        await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-actions"]').click()`);
        await client.evaluate(`(()=>{const picker=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(picker,'booking-legacy');picker.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-managed-rental-select"]').value`),'booking-legacy');
        assert.equal(await client.evaluate(`document.querySelectorAll('${selector}').length`),1,'A selected rental chat and its action rail must never mount two extension forms');
        if(width<600) await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.startsWith('Chat')).click()`);
        const size = await client.evaluate(`(()=>{const button=document.querySelector('${shortcut}');button.scrollIntoView({block:'center',behavior:'instant'});button.focus();const rect=button.getBoundingClientRect();return {width:rect.width,height:rect.height,fits:rect.left>=0&&rect.right<=innerWidth};})()`);
        assert(size.width>=44&&size.height>=44&&size.fits,`The visible Extensions shortcut is keyboard reachable and fits at ${width}px`);
        fs.writeFileSync(`/tmp/dbc-customer-extension-header-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        const before = await client.evaluate('window.__mutationCalls.length');
        await client.evaluate(`window.__queryCalls=[]`);
        await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
        await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
        for(let attempt=0;attempt<80&&!await client.evaluate(`document.activeElement?.matches('${selector}')`);attempt++) await wait(50);
        const opened = await client.evaluate(`(()=>{const panel=document.querySelector('${selector}'),rail=panel?.closest('[data-testid="admin-account-action-rail"]');return {panels:document.querySelectorAll('${selector}').length,inRail:!!rail,visible:!!panel?.getClientRects().length,focused:document.activeElement===panel,booking:document.querySelector('[data-testid="admin-managed-rental-select"]').value,chat:document.querySelector('[data-conversation-scope]').dataset.conversationScope,request:panel?.querySelector('[data-testid="extension-request-status"]')?.textContent,latestQuery:window.__queryCalls.filter(call=>call.ref==='rentalExtensions.state'&&call.args.admin).at(-1)?.args.bookingId,writes:window.__mutationCalls.slice(${before}).filter(call=>call.ref!=='rentalChat.markRead'),overflow:document.documentElement.scrollWidth>innerWidth};})()`);
        assert.match(opened.request,/Awaiting team approval/);
        delete opened.request;
        assert.deepEqual(opened,{panels:1,inRail:true,visible:true,focused:true,booking:'booking-camera',chat:'rental:booking-camera',latestQuery:'booking-camera',writes:[],overflow:false},'Opening extensions follows the exact conversation and does not approve or send anything');
        fs.writeFileSync(`/tmp/dbc-customer-extension-shortcut-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS Customers extension shortcut keeps one live form, follows the selected chat at 320px and 1500px and performs no writes.');return;
    }
    if (process.env.DBC_PRICE_CONTROL_SCOPE === '1') {
      const question = 'request an additional rental payment';
      const target = '[data-testid="rental-price-adjustment-tools"]';
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`;
      for (const width of [1500, 320]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visual=1&operator-extension-dedupe=1`});
        for (let attempt=0;attempt<80&&!await client.evaluate(`!!(${cameraChat})`);attempt++) await wait(50);
        assert.match(await client.evaluate(`document.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent ?? ""`),/DB CINEMA/i);
        await client.evaluate(`(${cameraChat}).click()`);
        await client.evaluate(`document.querySelector('[data-testid="admin-account-section-rentals"]').click()`);
        await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-actions"]').click()`);
        await client.evaluate(`(()=>{const picker=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(picker,'booking-legacy');picker.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-managed-rental-select"]').value`),'booking-legacy');
        if(width<600) await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.startsWith('Chat')).click()`);
        for (const scope of ['#root', '#operator-root']) {
          if (scope==='#operator-root') await client.evaluate('window.__renderOperatorInbox()');
          for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('${scope} [aria-label="Question for Gaffer"]')`);attempt++) await wait(50);
          const before = await client.evaluate('window.__mutationCalls.length');
          const beforePreviews = await client.evaluate("window.__queryCalls.filter(call=>call.ref==='rentalPriceState.preview').length");
          await client.evaluate(`(()=>{const input=document.querySelector('${scope} [aria-label="Question for Gaffer"]');input.closest('details').open=true;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(question)});input.dispatchEvent(new Event('input',{bubbles:true}));input.closest('form').requestSubmit();})()`);
          const suggestion = `[...document.querySelectorAll('${scope} [aria-label="Gaffer conversation"] button')].find(button=>button.textContent==='Open Change rental total')`;
          for (let attempt=0;attempt<80&&!await client.evaluate(`!!(${suggestion})`);attempt++) await wait(50);
          await client.evaluate(`(${suggestion}).click()`);
          for (let attempt=0;attempt<80&&!await client.evaluate(`document.querySelector('${scope} ${target}')?.open===true`);attempt++) await wait(50);
          const state = await client.evaluate(`(()=>{const root=document.querySelector('${scope}'),target=root.querySelector('${target}'),input=target?.querySelector('[aria-label="New rental total"]');return {panels:root.querySelectorAll('aside[aria-label="Rental price"]').length,open:target?.open,focus:document.activeElement===target?.querySelector('summary'),visible:!!input?.getClientRects().length,value:input?.value,rental:window.__queryCalls.filter(call=>call.ref==='rentalPriceState.adminHistory').at(-1)?.args.bookingId,askedRental:window.__mutationCalls.filter(call=>call.ref==='adminGaffer.answer').at(-1)?.args.bookingId,previews:window.__queryCalls.filter(call=>call.ref==='rentalPriceState.preview').length-${beforePreviews},writes:window.__mutationCalls.slice(${before}).filter(call=>call.ref!=='rentalChat.markRead').map(call=>call.ref),manageOpen:root.querySelector('[data-testid="inbox-manage-rental"]')?.open??false};})()`);
          assert.deepEqual(state,{panels:1,open:true,focus:true,visible:true,value:'',rental:'booking-camera',askedRental:'booking-camera',previews:0,writes:['adminGaffer.answer'],manageOpen:false},`${scope} at ${width}px opens one empty guarded form for the active rental without a financial action`);
          fs.writeFileSync(`/tmp/dbc-price-control-${scope==='#root'?'customers':'inbox'}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          if (scope==='#root') {
            const writesBeforeSwitch=await client.evaluate('window.__mutationCalls.length');
            await client.evaluate(`(()=>{const input=document.querySelector('${target} input[aria-label="New rental total"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'215');input.dispatchEvent(new Event('input',{bubbles:true}));const picker=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(picker,'booking-legacy');picker.dispatchEvent(new Event('change',{bubbles:true}));})()`);
            for(let attempt=0;attempt<80&&!await client.evaluate(`window.__queryCalls.filter(call=>call.ref==='rentalPriceState.adminHistory').at(-1)?.args.bookingId==='booking-legacy'`);attempt++)await wait(50);
            assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-managed-rental-select"]').value`),'booking-legacy');
            assert.equal(await client.evaluate(`window.__queryCalls.filter(call=>call.ref==='rentalPriceState.adminHistory').at(-1)?.args.bookingId`),'booking-legacy','Price history follows the switched rental');
            assert.equal(await client.evaluate(`document.querySelector('${target}').open`),false,'The previous rental disclosure closes on switch');
            await client.evaluate(`document.querySelector('${target} summary').click()`);
            assert.equal(await client.evaluate(`document.querySelector('${target} input[aria-label="New rental total"]').value`),'','Price drafts do not carry to another booking');
            assert.deepEqual(await client.evaluate(`window.__mutationCalls.slice(${writesBeforeSwitch}).filter(call=>call.ref!=='rentalChat.markRead').map(call=>call.ref)`),[],'Switching and opening price controls makes no write');
          }
        }
      }
      console.log('PASS Private Gaffer price shortcut on both admin surfaces at 320px and 1500px. Scoped fixture only.');return;
    }
    if (process.env.DBC_RENTAL_OWNER_EMAIL_SCOPE === '1') {
      const base = `http://127.0.0.1:${server.address().port}/`;
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`;
      const composer = '[aria-label="Message"]';
      const emailControl = '[data-testid="admin-rental-send-email"]';
      const draft = 'Please call us about your rental.';
      const setDraft = (value = draft) => client.evaluate(`(() => {
        const input = document.querySelector(${JSON.stringify(composer)});
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
        input.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      for (const width of [320, 1440]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<500});
        await client.cmd('Page.navigate',{url:`${base}?owner-send-email=1`});
        for (let attempt=0;attempt<80&&!await client.evaluate(`!!(${cameraChat})`);attempt++) await wait(50);
        if (width < 500) await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer workspace views"] button')].find(button=>button.textContent.startsWith('Chat')).click()`);
        await client.evaluate(`(${cameraChat}).click()`);
        for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(composer)})`);attempt++) await wait(50);
        const mirroredLink=await client.evaluate(`document.querySelector('[data-message-id="mirrored-email-line"] [data-testid="admin-open-mirrored-email"]')?.getAttribute('href')`);
        assert.equal(mirroredLink,'/admin?emailThread=email-previously-sent#messages','Previously mirrored rental emails open the exact correspondence from chat history');
        await setDraft("");
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(emailControl)})`),false,'Empty drafts have no extra send control.');
        await client.evaluate(`window.__rentalEmailTargetReadFailed=true`);
        await setDraft();
        const addressRetry = await client.evaluate(`document.querySelector('[data-testid="admin-rental-retry-email-target"]')?.textContent?.trim()`);
        assert.equal(addressRetry,'Retry email address','A temporary lookup fault is recoverable from the rental chat');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(composer)}).value`),draft);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-rental-send-chat"]').disabled`),false,'Chat remains available if only the email address check failed');
        await client.evaluate(`window.__rentalEmailTargetReadFailed=false;document.querySelector('[data-testid="admin-rental-retry-email-target"]').click()`);
        for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(emailControl)})`);attempt++) await wait(50);
        const panel = await client.evaluate(`(() => {
          const button=document.querySelector(${JSON.stringify(emailControl)});
          button?.scrollIntoView({block:'end'});
          const rect=button?.getBoundingClientRect();
          return { copy:button?.parentElement.textContent, button:rect&&rect.width>0&&rect.right<=innerWidth+1&&rect.bottom<=innerHeight+1,
            rect:rect?.toJSON(), viewport:[innerWidth,innerHeight] };
        })()`);
        assert.match(panel.copy,/jordan@example\.invalid/);
        assert(panel.button,`The real composer button is usable at this width: ${JSON.stringify(panel)}`);
        fs.writeFileSync(`/tmp/dbc-rental-owner-email-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector(${JSON.stringify(emailControl)}).click()`);
        for (let attempt=0;attempt<80&&!await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='emailInbox.sendRentalOwnerEmail')`);attempt++) await wait(50);
        const calls = await client.evaluate(`window.__mutationCalls.filter(call=>['emailInbox.sendRentalOwnerEmail','rentalChat.sendOwner'].includes(call.ref))`);
        assert.equal(calls.length, 1, 'Email uses a single action instead of separately posting to chat.');
        assert.equal(calls[0].ref, 'emailInbox.sendRentalOwnerEmail');
        const {replyId, ...sent} = calls[0].args;
        assert.match(replyId,/^[a-f0-9-]{36}$/i);
        assert.deepEqual(sent,{token:'synthetic-admin',accountId:'account-jordan',bookingId:'booking-camera',expectedEmail:'jordan@example.invalid',text:draft});
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(composer)}).value`), '');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-rental-open-email-thread"]')?.textContent?.trim()`),'Open email thread','The sent rental-chat email offers a link to its correspondence');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-rental-open-email-thread"]')?.getAttribute('href')`),'/admin?emailThread=email-just-sent#messages');
        await setDraft();
        await client.evaluate(`window.__syntheticRentalEmailError=true;document.querySelector(${JSON.stringify(emailControl)}).click()`);
        await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('[role="alert"]')].map(node=>node.textContent).join(' ')`),Boolean,'interrupted rental send is explained');
        const sendError=await client.evaluate(`[...document.querySelectorAll('[role="alert"]')].map(node=>node.textContent).join(' ')`);
        assert.doesNotMatch(sendError,/CONVEX|fixture-id|Request ID/,'Standalone rental email send does not leak technical details');
        assert.match(sendError,/delivery is unclear.*check its email thread/i,'An interrupted send offers a way to check the email before retrying');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(composer)}).value`),draft);
        await client.evaluate(`document.querySelector('[data-testid="admin-rental-open-email-thread"]').click()`);
        assert.deepEqual(await client.evaluate('window.__openedRentalEmail'),{email:'jordan@example.invalid',bookingId:'booking-camera'});
        await client.evaluate(`window.__syntheticRentalEmailError=false;window.__syntheticRentalEmailRejected=true;document.querySelector(${JSON.stringify(emailControl)}).click()`);
        await waitForBrowserState(() => client.evaluate(`document.querySelector(${JSON.stringify(emailControl)})?.textContent`),text=>text?.includes('Retry email'),'The confirmed rejection offers a retry');
        assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-rental-email-status"]')?.textContent`),/provider rejected.*draft is ready to retry/);
        const rejectedAttempt=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendRentalOwnerEmail').at(-1).args.replyId`);
        await setDraft("Please call us today about your rental.");
        await setDraft();
        await client.evaluate(`window.__syntheticRentalEmailRejected=false;window.__syntheticRentalEmailUncertain=true;document.querySelector(${JSON.stringify(emailControl)}).click()`);
        await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="admin-rental-open-email-thread"]')?.getAttribute('href')`),href=>href==='/admin?emailThread=email-uncertain-attempt#messages','An uncertain rental send links to its exact recorded thread');
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendRentalOwnerEmail').at(-1).args.replyId`),rejectedAttempt,'Retry reuses the original request ID');
        await client.evaluate(`window.__syntheticRentalEmailUncertain=false;window.__syntheticRecipientChanged=true;document.querySelector(${JSON.stringify(emailControl)}).click()`);
        await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="admin-rental-email-status"]')?.textContent`),text=>text?.includes('No email was sent'),'A changed recipient gets a specific preflight message');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(emailControl)}).disabled`),true,'The stale registered address cannot be retried');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(composer)}).value`),draft);
        const changeRecovery=await client.evaluate(`document.querySelector('[data-testid="admin-rental-refresh-changed-address"]')?.textContent?.trim()`);
        assert.equal(changeRecovery,'Refresh email address','The changed destination can be refreshed from the message composer');
        const sendsBeforeRefresh=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendRentalOwnerEmail').length`);
        await client.evaluate(`window.__verifiedRentalAddress='new-jordan@example.invalid';window.__syntheticRecipientChanged=false;document.querySelector('[data-testid="admin-rental-refresh-changed-address"]').click()`);
        await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="admin-rental-email-option"]')?.textContent`),text=>text?.includes('new-jordan@example.invalid'),'The refreshed verified address is shown');
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(emailControl)}).disabled`),false);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(composer)}).value`),draft);
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendRentalOwnerEmail').length`),sendsBeforeRefresh,'Refreshing never sends the draft automatically');
        await client.evaluate(`window.__pendingDirectChatRequest=true;document.querySelector(${JSON.stringify(emailControl)}).click()`);
        const crossAction=await client.evaluate(`[...document.querySelectorAll('[data-testid="chat-cross-channel-confirmation"] button')].some(button=>button.textContent.includes('Send separate email'))`);
        assert.equal(crossAction,true,'A pending chat send offers an explicit separate-email confirmation');
        assert.match(await client.evaluate(`document.querySelector('[data-testid="chat-cross-channel-confirmation"]')?.textContent`),/To new-jordan@example\.invalid/,'The exact verified destination appears in the separate-email confirmation');
        assert.equal(await client.evaluate(`document.activeElement?.textContent?.trim().slice(0,40)`),'Keep draft without sending','Confirmation initially focuses the safe choice');
        await client.evaluate(`[...document.querySelectorAll('[data-testid="chat-cross-channel-confirmation"] button')].find(button=>button.textContent.includes('Send separate email')).click()`);
        await waitForBrowserState(() => client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendRentalOwnerEmail').at(-1)?.args.separateFromChatRequestId`),value=>value==='pending-chat-fixture-request','Confirmation sends the draft with the exact pending chat send ID');
        await client.evaluate(`window.__pendingDirectChatRequest=false;window.__deferRentalEmailReceipt=true`);
        await setDraft("The earlier draft to be sent.");
        await client.evaluate(`document.querySelector(${JSON.stringify(emailControl)}).click()`);
        await waitForBrowserState(() => client.evaluate("typeof window.__finishRentalEmailReceipt"), value => value === "function", "outbound rental email in progress");
        await setDraft("A different follow-up draft.");
        await client.evaluate(`window.__finishRentalEmailReceipt()`);
        const priorReceipt = await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="admin-rental-open-email-thread"]')?.getAttribute('href')`), href => href === '/admin?emailThread=email-previous-draft#messages', 'the receipt opens the completed email');
        assert(priorReceipt);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(composer)}).value`), "A different follow-up draft.");
        assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-rental-email-status"]')?.textContent`), /Earlier email accepted.*current draft is unsent/i);
        await client.evaluate(`window.__deferRentalEmailReceipt=false;window.__syntheticRentalEmailReplayed=true;document.querySelector(${JSON.stringify(emailControl)}).click()`);
        await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="admin-rental-email-status"]')?.textContent`), receipt => receipt?.includes("This email was already accepted"), "idempotent replay confirms the previous send");
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(composer)}).value`), "");
      }
      await client.cmd('Page.navigate',{url:`${base}?owner-send-email=1&renter=1&extension=1`});
      for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(composer)})`);attempt++) await wait(50);
      await setDraft();
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(emailControl)})`), null);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="mirrored-email-line"]')`),true,'The renter sees the normal email message mirrored in chat');
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-open-mirrored-email"]')`),false,'The renter does not get the admin email deep link');
      assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='emailInbox.rentalOwnerEmailTarget')`), false, 'Renter chat never asks for the email destination.');
      console.log('PASS admin rental email composer at 320px and 1440px with no renter capability; synthetic provider only.');
      return;
    }
    if (process.env.DBC_RETURN_SHORTCUT_SCOPE === '1') {
      for (const width of [390, 1440]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visual=1`});
        const cameraChat=`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.getAttribute('aria-label')?.includes('Sony FX3'))`;
        await waitForBrowserState(()=>client.evaluate(`!!(${cameraChat})`),Boolean,'camera chat');
        await client.evaluate(`window.__activeCameraReturn=true;window.__details['account-jordan'].rentals.find(rental=>rental.id==='booking-camera').status='active';(${cameraChat}).click()`);
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.trim()==='Profile')?.click()`);
        await client.evaluate(`document.querySelector('[data-testid="admin-account-section-rentals"]').click();`);
        await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-actions"]').click();`);
        const managedRental='[data-testid="admin-managed-rental-select"]';
        const quickReturn='[data-testid="admin-quick-mark-returned"]';
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(managedRental)})?.value`),'booking-camera');
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(quickReturn)})`),false,'The return shortcut is omitted while its own rental is already being managed');
        await client.evaluate(`(()=>{const picker=document.querySelector(${JSON.stringify(managedRental)});Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(picker,'booking-legacy');picker.dispatchEvent(new Event('change',{bubbles:true}));})()`);
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(quickReturn)})`),Boolean,'the active chat rental still has a direct return shortcut while managing another rental');
        await client.evaluate(`document.querySelector(${JSON.stringify(quickReturn)}).click()`);
        await waitForBrowserState(()=>client.evaluate(`document.querySelector(${JSON.stringify(managedRental)})?.value`),value=>value==='booking-camera','return shortcut restores the exact active rental');
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('dialog[open][aria-labelledby="return-inspection-title"]')`),Boolean,'return inspection opens for the exact rental');
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='checkout.markReturned').length`),0,'Opening the shortcut does not settle a return');
        const closeTarget = await client.evaluate(`(()=>{const dialog=document.querySelector('dialog[open][aria-labelledby="return-inspection-title"]'),node=dialog.querySelector('[aria-label="Close return inspection"]'),box=node.getBoundingClientRect();return {width:box.width,height:box.height,fit:box.left>=0&&box.right<=innerWidth,hit:node.contains(document.elementFromPoint(box.right-3,box.top+box.height/2))};})()`);
        assert(closeTarget.width>=44&&closeTarget.height>=44&&closeTarget.fit&&closeTarget.hit,`Return inspection Close has a usable target at ${width}px`);
        const amounts = await client.evaluate(`(()=>{const heading=[...document.querySelectorAll('dialog[open] h4')].find(node=>node.textContent==='Payment summary'),rows=[...heading.parentElement.querySelectorAll('dl > div')];return rows.map(row=>{const box=row.getBoundingClientRect(),label=row.querySelector('dt').getBoundingClientRect(),amount=row.querySelector('dd').getBoundingClientRect();return {top:box.top,bottom:box.bottom,amountRight:amount.right,gap:amount.left-label.right};})})()`);
        assert(amounts.length>=2 && amounts[1].top>=amounts[0].bottom && amounts.every(row=>row.gap>=8 && row.amountRight<=width),`Return payment labels and amounts have separate rows at ${width}px: ${JSON.stringify(amounts)}`);
        fs.writeFileSync(`/tmp/dbc-admin-return-inspection-close-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('dialog[open][aria-labelledby="return-inspection-title"] [aria-label="Close return inspection"]').click()`);
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.trim()==='Chat')?.click()`);
        await client.evaluate(`(() => {
          const input=document.querySelector('[data-testid="admin-control-search"]');
          input.focus();
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'resume the rental return statement');
          input.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
        const searchOption = '[data-testid="admin-control-record-return"]';
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector(${JSON.stringify(searchOption)})`),Boolean,'return statement search option');
        assert.deepEqual(await client.evaluate(`[...document.querySelectorAll('[role="listbox"] [role="option"]')].map(option=>option.dataset.testid)`),['admin-control-record-return']);
        await client.evaluate(`document.querySelector(${JSON.stringify(searchOption)}).click()`);
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('dialog[open][aria-labelledby="return-inspection-title"]')`),Boolean,'return statement search opens the rental form');
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='checkout.markReturned').length`),0,'Opening return from search does not submit it');
      }
      return;
    }
    if (process.env.DBC_REVIEW_CONTROL_SCOPE === '1') {
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visual=1`});
      for (let attempt=0;attempt<80&&!await client.evaluate(`!![...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Verification case'))`);attempt++) await wait(50);
      await client.evaluate(`(() => {
        const rentals = window.__details['account-jordan'].rentals;
        const current = rentals.find(rental => rental.id === 'booking-review');
        window.__reviewOverride = {accountId:'account-jordan', items:[{...current,id:'booking-other-review',title:'Other verification case'},current],more:false};
        [...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Verification case')).click();
      })()`);
      for (let attempt=0;attempt<80&&!await client.evaluate(`document.querySelector('[data-testid="admin-verification-review-count"]')?.textContent==='2'`);attempt++) await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-verification-review-count"]')?.textContent`), '2');
      await client.evaluate(`(() => {
        window.__mutationCalls=[];
        const input=document.querySelector('[data-testid="admin-control-search"]');
        input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'verification');input.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('[data-testid="admin-control-verification"]')`);attempt++) await wait(50);
      await client.evaluate(`document.querySelector('[data-testid="admin-control-verification"]').click()`);
      for (let attempt=0;attempt<80&&!await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='didit.refreshProgress')`);attempt++) await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental verification to check"]')?.value`), 'booking-review');
      assert.deepEqual(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='didit.refreshProgress').map(call=>call.args.bookingId)`), ['booking-review'], 'Verification from a rental chat opens that exact case, even if another open review comes first');
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-verification-review-action"]').getAttribute('aria-expanded')`), 'true', 'The shortcut opens the existing Documents and Verification panel');
      await client.evaluate(`document.querySelector('[data-testid="admin-verification-review-action"]').click()`);
      assert.equal(await client.evaluate(`document.querySelector('#customer-action-content').hidden`), true, 'The same section button closes the panel opened by the shortcut');
      console.log('PASS admin search opens the current rental’s verification case.');return;
    }
    if (process.env.DBC_BILLING_RECOVERY_BOUNDARY_ONLY === '1') {
      for (const width of [320, 1440]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visual=1`});
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[data-testid="admin-account-section-billing"]')`),Boolean,'customer billing controls');
        await client.evaluate(`(()=>{[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.trim()==='Profile')?.click();document.querySelector('[data-testid="admin-account-section-billing"]').click()})()`);
        await client.evaluate(`window.__failMembershipReviews=true;document.querySelector('[data-testid="admin-billing-view-invoices"]').click()`);
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[aria-label="Rental invoice library"]')`),Boolean,'rental invoices remain available during subscription review failure');
        const status='[data-testid="membership-invoice-recovery-error"]';
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(status)})?.innerText??''`),/Couldn’t load subscription credit reviews/);
        await client.evaluate(`window.__failMembershipReviews=false;document.querySelector(${JSON.stringify(status)}).querySelector('button').click()`);
        await waitForBrowserState(()=>client.evaluate(`!!document.querySelector('[data-testid="membership-invoice-recovery"]')`),Boolean,'subscription credit review recovers independently');
        assert.deepEqual(await client.evaluate(`window.__mutationCalls.filter(call=>/^checkout\.|^membershipInvoiceReviews\./.test(call.ref))`),[],'Reloading reviews does not run an invoice recovery mutation');
        assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Rental invoice library"]').length`),1);
        console.log(`PASS subscription credit read failure stays local at ${width}px`);
      }
      return;
    }
    if (process.env.DBC_RENTER_DELAYED_REQUEST === '1') {
      await checkDelayedRenterRequest();
      console.log('PASS delayed chat request: pending eligibility is visible and the rental-scoped action appears when it is confirmed.');
      return;
    }
    if (process.env.DBC_RENTER_REQUEST_RETRY === '1') {
      await checkRenterRequestRetry();
      console.log('PASS renter request retry: close controls respect in-flight submission and the same request retains its retry identity.');
      return;
    }
    if(process.env.DBC_OWNER_CARD_READ_ONLY==='1'){
      const composer='#email-guard-root [data-testid="admin-renter-action-composer"]';
      for(const state of ['empty','failed']){
        await navigateToEmailGuard(`?email-guard=ready&cross-direct=1&owner-card-read=${state}`);
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#email-guard-root textarea[aria-label="Message"]')`),Boolean,'the rental composer survives a request-card read');
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(composer)})`),false,'No empty request composer is shown');
        if(state==='failed'){
          await client.evaluate(`[...document.querySelectorAll('#email-guard-root button')].find(button=>button.textContent==='Retry request cards').click()`);
          await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(composer)})`),Boolean,'the request-card composer is restored');
          await client.evaluate(`document.querySelector(${JSON.stringify(composer+' summary')}).click()`);
          assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(composer+' select')}).textContent`),/extend/i);
        }
      }
      await navigateToEmailGuard('?email-guard=ready&cross-direct=1&owner-card-read=stale');
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(composer)})`),Boolean,'the request-card composer has initially available actions');
      await client.evaluate(`document.querySelector(${JSON.stringify(composer+' summary')}).click();(()=>{const picker=document.querySelector(${JSON.stringify(composer+' select')});picker.value='extension';picker.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await client.evaluate(`document.querySelector('[data-testid="admin-renter-action-send"]').click()`);
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#email-guard-root [role="alert"]')`),Boolean,'the rejected request is reported');
      assert.match(await client.evaluate(`document.querySelector('#email-guard-root [role="alert"]').textContent`),/option is no longer available/i);
      assert.doesNotMatch(await client.evaluate(`document.querySelector(${JSON.stringify(composer+' select')}).textContent`),/extend/i);
      assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalChat.sendOwner').length`),0);
      await navigateToEmailGuard('?email-guard=ready&cross-direct=1&owner-card-read=conflict');
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(composer)})`),Boolean,'the request-card composer is ready');
      await client.evaluate(`document.querySelector(${JSON.stringify(composer+' summary')}).click();(()=>{const picker=document.querySelector(${JSON.stringify(composer+' select')});picker.value='extension';picker.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await client.evaluate(`document.querySelector('[data-testid="admin-renter-action-send"]').click()`);
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#email-guard-root [role="alert"]')`),Boolean,'the email conflict is reported');
      const cardConflict = '#email-guard-root [data-testid="chat-cross-channel-confirmation"]';
      assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(cardConflict)})?.textContent ?? ''`),/separate request card/i);
      assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalChat.sendOwner').length`),0);
      await client.evaluate(`document.querySelector(${JSON.stringify(cardConflict+' button')}).click()`);
      await waitForBrowserState(() => client.evaluate(`window.__mutationCalls.find(call=>call.ref==='rentalChat.sendOwner')?.args.renterAction?.kind`),value=>value==='extension','confirming sends the selected card');
      assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalChat.beginSendAttempt').at(-1).args.separateFromEmailMessageId`),'email-outbox-fixture');
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#email-guard-root [data-testid="admin-request-card-receipt"]')?.textContent`),text=>/request card sent.*extend the rental/i.test(text??''),'the sent extension has a visible receipt');
      await navigateToEmailGuard('?email-guard=ready&cross-direct=1&owner-card-read=reconcile');
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(composer)})`),Boolean,'the request-card composer opens with a pending attempt');
      await client.evaluate(`document.querySelector(${JSON.stringify(composer+' summary')}).click();(()=>{const picker=document.querySelector(${JSON.stringify(composer+' select')});picker.value='extension';picker.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      assert.match(await client.evaluate(`document.querySelector('#email-guard-root [data-testid="chat-pending-send-status"]')?.textContent ?? ''`),/earlier request card needs checking/i);
      await client.evaluate(`[...document.querySelectorAll('#email-guard-root button')].find(button=>button.textContent==='Check earlier request card').click()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#email-guard-root [data-testid="chat-pending-send-status"]')?.textContent`),text=>/request card was sent/i.test(text??''),'the reconciliation result appears');
      assert.equal(await client.evaluate(`!!document.querySelector('#email-guard-root [role="alert"]')`),false,'The successful reconciliation has one status and no error alert');
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(composer+' select')}).value`),'','A reconciled send clears the matching choice');
      await navigateToEmailGuard('?email-guard=ready&cross-direct=1&owner-card-read=unconfirmed');
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(composer)})`),Boolean,'the request-card composer opens for an unconfirmed send');
      await client.evaluate(`document.querySelector(${JSON.stringify(composer+' summary')}).click();(()=>{const picker=document.querySelector(${JSON.stringify(composer+' select')});picker.value='extension';picker.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await client.evaluate(`document.querySelector('[data-testid="admin-renter-action-send"]').click()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#email-guard-root [role="alert"], #email-guard-root [data-testid="admin-request-card-receipt"]')?.textContent`),Boolean,'the send result is visible');
      assert.equal(await client.evaluate(`!!document.querySelector('#email-guard-root [data-testid="admin-request-card-receipt"]')`),false,'An unconfirmed mutation cannot show a success receipt');
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(composer+' select')}).value`),'extension','An unconfirmed send leaves the selection intact');
      console.log('PASS request-card availability recovers and updates stale choices; synthetic browser');return;
    }
    if(process.env.DBC_OWNER_HANDOFF_RETRY_ONLY==='1'){
      await navigateToEmailGuard('?email-guard=ready&handoff-loading=1');
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#email-guard-root textarea[aria-label="Message"]')`),Boolean,'the conversation shell is visible while loading');
      assert.equal(await client.evaluate(`[...document.querySelectorAll('#email-guard-root button')].some(button=>/pause|resume gaffer/i.test(button.textContent)&&!button.disabled)`),false,'Gaffer cannot be toggled before the current chat state is known');
      assert.match(await client.evaluate(`document.querySelector('#email-guard-root header')?.textContent ?? ''`),/checking who is handling this chat/i);
      await navigateToEmailGuard('?email-guard=ready&handoff-retry=1');
      const clickHandoff=label=>client.evaluate(`[...document.querySelectorAll('#email-guard-root button')].find(button=>button.textContent===${JSON.stringify(label)}).click()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#email-guard-root')?.textContent`),text=>text?.includes('Pause Gaffer for the team'),'the handoff control is ready');
      await clickHandoff('Pause Gaffer for the team');
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#email-guard-root [role="alert"]')`),Boolean,'the handoff failure appears');
      assert.match(await client.evaluate(`document.querySelector('#email-guard-root [data-testid="admin-gaffer-handoff-error"]')?.textContent??''`),/couldn’t confirm the switch/i);
      await clickHandoff('Retry pausing Gaffer');
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#email-guard-root')?.textContent`),text=>text?.includes('Resume Gaffer replies'),'the handoff retry succeeds');
      assert.equal(await client.evaluate(`!!document.querySelector('#email-guard-root [role="alert"]')`),false);
      await navigateToEmailGuard('?email-guard=ready&handoff-retry=1&response-lost=1');
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#email-guard-root')?.textContent`),text=>text?.includes('Pause Gaffer for the team'),'the handoff control is ready');
      await clickHandoff('Pause Gaffer for the team');
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#email-guard-root')?.textContent`),text=>text?.includes('Resume Gaffer replies'),'the saved switch prevails over a lost response');
      assert.equal(await client.evaluate(`!!document.querySelector('#email-guard-root [data-testid="admin-gaffer-handoff-error"]')`),false,'Confirmed handoff clears an ambiguous transport failure');
      console.log('PASS admin Gaffer handoff failure and retry; synthetic browser');return;
    }
    if(process.env.DBC_OWNER_TEXT_RECEIPT_ONLY==='1'){
      await navigateToEmailGuard('?email-guard=ready&cross-direct=1&admin-text-unconfirmed=1');
      const input='#email-guard-root textarea[aria-label="Message"]';
      await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(input)})`),Boolean,'the owner text composer is ready');
      await client.evaluate(`(()=>{const draft=document.querySelector(${JSON.stringify(input)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(draft,'Unconfirmed admin text');draft.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await client.evaluate(`document.querySelector('#email-guard-root button[aria-label="Send message"]').click()`);
      await waitForBrowserState(() => client.evaluate(`window.__mutationCalls.some(call=>call.ref==='rentalChat.sendOwner')`),Boolean,'the owner message send is attempted');
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(input)}).value`),'Unconfirmed admin text','An unconfirmed mutation preserves the admin draft');
      assert.match(await client.evaluate(`document.querySelector('#email-guard-root [role="alert"]')?.textContent??''`),/couldn’t confirm/i);
      console.log('PASS admin chat text is retained for unconfirmed send responses; synthetic browser');return;
    }
    if(process.env.DBC_SUGGESTED_DRAFT_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width<500});
        await navigateToEmailGuard("?email-guard=ready&draft-suggestion=1");
        for(let attempt=0;attempt<100&&!await client.evaluate(`!![...document.querySelectorAll('#email-guard-root button')].find(button=>button.textContent==='Confirm details')`);attempt++)await wait(50);
        const setDraft=value=>client.evaluate(`(()=>{const input=document.querySelector('#email-guard-root textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await setDraft('Existing unsent message');await wait(40);
        const requestSuggestions=label=>client.evaluate(`[...document.querySelectorAll('#email-guard-root button')].find(button=>button.textContent.includes(${JSON.stringify(label)})).click()`);
        await requestSuggestions('Get reply suggestions');
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#email-guard-root [role="alert"]')`),Boolean,'suggestion failure is visible');
        assert.match(await client.evaluate(`document.querySelector('#email-guard-root [role="alert"]').textContent`),/couldn’t get suggestions.*draft is still here/i);
        assert.equal(await client.evaluate(`document.querySelector('#email-guard-root textarea[aria-label="Message"]').value`),'Existing unsent message');
        await requestSuggestions('Retry reply suggestions');
        await waitForBrowserState(() => client.evaluate(`document.querySelector('#email-guard-root [aria-label="Suggested replies"]')?.textContent`),text=>text?.includes('Follow up'),'Gaffer suggestions are available after retrying');
        assert.equal(await client.evaluate(`!!document.querySelector('#email-guard-root [role="alert"]')`),false);
        await client.evaluate(`[...document.querySelectorAll('#email-guard-root button')].find(button=>button.textContent==='Confirm details').click()`);await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('#email-guard-root textarea[aria-label="Message"]').value`),'Existing unsent message\n\nI will check your rental details.','Suggestions preserve existing text');
        await client.evaluate(`[...document.querySelectorAll('#email-guard-root button')].find(button=>button.textContent==='Confirm details').click()`);await wait(40);
        assert.equal(await client.evaluate(`document.querySelector('#email-guard-root textarea[aria-label="Message"]').value`),'Existing unsent message\n\nI will check your rental details.','Repeated clicks do not duplicate the suggestion');
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendChatOwnerReply').length`),0,'Choosing a suggestion never sends a message');
        await setDraft('x'.repeat(1990));await wait(40);
        await client.evaluate(`[...document.querySelectorAll('#email-guard-root button')].find(button=>button.textContent==='Confirm details').click()`);await wait(50);
        assert.equal(await client.evaluate(`document.querySelector('#email-guard-root textarea[aria-label="Message"]').value`),'x'.repeat(1990),'An overlength suggestion does not truncate the draft');
        assert.match(await client.evaluate(`document.querySelector('#email-guard-root [role="alert"]').innerText`),/won't fit.*nothing was removed/i);
        assert(await client.evaluate('document.documentElement.scrollWidth<=innerWidth'),'No horizontal overflow');
        fs.writeFileSync(`/tmp/dbc-suggested-draft-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS suggested replies preserve drafts at 320px and 1280px; synthetic browser');return;
    }
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:true});
    for (const status of ['loading','uncertain','sending','ready']) {
      await navigateToEmailGuard(`?email-guard=${status}`);
      for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#email-guard-root textarea[aria-label=Message]")');attempt++)await wait(50);
      await client.evaluate(`(()=>{const input=document.querySelector('#email-guard-root textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'A reply');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(50);
      const disabled=await client.evaluate(`document.querySelector('#email-guard-root button[aria-label="Send email reply"]').disabled`);
      assert.equal(disabled,status!=='ready',`Email reply button reflects ${status} delivery state`);
      await client.evaluate(`document.querySelector('#email-guard-root textarea[aria-label="Message"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);await wait(70);
      const sends=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendChatOwnerReply').length`);
      assert.equal(sends,status==='ready'?1:0,`Enter respects the same ${status} email delivery gate as the button`);
      if(status==='uncertain'||status==='sending'){
        const recoveryHref=await client.evaluate(`document.querySelector('[data-testid="email-delivery-unclear"] a')?.getAttribute('href')`);
        assert.equal(recoveryHref,'/admin?emailThread=email-thread-fixture#messages',`A reopened ${status} reply points to its email thread`);
      }
      if(status==='uncertain'){
        await client.evaluate(`document.querySelector('#email-guard-root textarea[aria-label="Message"]').scrollIntoView({block:'end'})`);await wait(50);
        fs.writeFileSync('/tmp/dbc-email-reply-paused-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
    }
    await navigateToEmailGuard("?email-guard=ready&email-duplicate=1");
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#email-guard-root textarea[aria-label=Message]")');attempt++)await wait(50);
    await client.evaluate(`(()=>{const input=document.querySelector('#email-guard-root textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Repeat reply');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(50);
    await client.evaluate(`document.querySelector('#email-guard-root button[aria-label="Send email reply"]').click()`);await wait(100);
    assert.match(await client.evaluate(`document.querySelector('#email-guard-root [role="group"][aria-label="Repeat email confirmation"]').textContent`),/reply was accepted.*delivery is not confirmed/i);
    assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendChatOwnerReply').length`),1,'No repeat is sent without the explicit button');
    assert.equal(await client.evaluate(`document.querySelector('#email-guard-root [aria-label="Repeat email confirmation"] [data-keep-chat-draft]')?.textContent?.trim()`),'Keep draft','A linked email duplicate prompt can be dismissed without editing or resending');
    await client.evaluate(`document.querySelector('#email-guard-root [aria-label="Repeat email confirmation"] [data-keep-chat-draft]').click()`);
    assert.equal(await client.evaluate(`document.querySelector('#email-guard-root textarea[aria-label="Message"]').value`),'Repeat reply');
    assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendChatOwnerReply').length`),1,'Keeping the draft sends no repeat');
    await client.evaluate(`document.querySelector('#email-guard-root button[aria-label="Send email reply"]').click()`);
    await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#email-guard-root [aria-label="Repeat email confirmation"]')`),Boolean,'the duplicate gate still applies on a later send');
    await client.evaluate(`[...document.querySelectorAll('#email-guard-root [aria-label="Repeat email confirmation"] button')].find(button=>button.textContent.includes('Send this email again')).click()`);await wait(100);
    assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendChatOwnerReply').at(-1)?.args.forceRepeat`),true,'Repeat must be explicitly confirmed');
    const linkedReceipt=await client.evaluate(`(()=>{const receipt=document.querySelector('#email-guard-root [data-testid="admin-rental-email-status"]');return receipt?{text:receipt.textContent,href:receipt.querySelector('a')?.getAttribute('href')}:null})()`);
    assert.match(linkedReceipt?.text??'',/Email accepted by provider/i,'A successful linked reply has a visible send receipt');
    assert.equal(linkedReceipt?.href,'/admin?emailThread=email-thread-fixture#messages','The receipt opens the pinned email thread');
    await navigateToEmailGuard("?email-guard=ready&email-send-uncertain=1");
    const linkedDraft = '#email-guard-root textarea[aria-label="Message"]';
    await waitForBrowserState(() => client.evaluate(`!!document.querySelector(${JSON.stringify(linkedDraft)})`),Boolean,'the linked reply composer is ready');
    await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(linkedDraft)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Check delivery');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const linkedSend = '#email-guard-root button[aria-label="Send email reply"]';
    await waitForBrowserState(() => client.evaluate(`!document.querySelector(${JSON.stringify(linkedSend)}).disabled`),Boolean,'the linked reply is ready to send');
    await client.evaluate(`document.querySelector(${JSON.stringify(linkedSend)}).click()`);
    await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#email-guard-root [role="alert"]')`),Boolean,'the delivery warning is visible');
    const uncertainReply = await client.evaluate(`(()=>{const notice=document.querySelector('#email-guard-root [data-testid="admin-rental-email-status"][role="alert"]');return notice?{text:notice.textContent,href:notice.querySelector('a')?.getAttribute('href')}:null;})()`);
    assert.match(uncertainReply?.text??'',/delivery is unclear/i);
    assert.equal(uncertainReply?.href,'/admin?emailThread=email-thread-fixture#messages','An uncertain reply leads to its exact thread');
    assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(linkedDraft)}).value`),'Check delivery','The uncertain reply stays in the draft');
    await client.evaluate(`(()=>{const input=document.querySelector(${JSON.stringify(linkedDraft)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Keep this follow-up draft.');input.dispatchEvent(new Event('input',{bubbles:true}));const sent=window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendChatOwnerReply').at(-1).args;window.__emailGuardReceipts=[{providerId:'out:email-chat:'+sent.threadId+':another-email:'+sent.replyId,direction:'out',state:'sent',text:sent.text}];window.__refreshEmailGuard()})()`);
    await wait(100);
    assert.match(await client.evaluate(`document.querySelector('#email-guard-root [data-testid="admin-rental-email-status"]')?.textContent`),/delivery is unclear/i,'A different inbound email cannot reconcile the current attempt');
    await client.evaluate(`(()=>{const sent=window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendChatOwnerReply').at(-1).args;window.__emailGuardReceipts=[{providerId:'out:email-chat:'+sent.threadId+':'+sent.emailMessageId+':'+sent.replyId,direction:'out',state:'sent',text:sent.text}];window.__refreshEmailGuard()})()`);
    await waitForBrowserState(() => client.evaluate(`document.querySelector('#email-guard-root [data-testid="admin-rental-email-status"]')?.textContent`), receipt => /Earlier email accepted.*current draft is unsent/i.test(receipt ?? ''), 'linked email reconciles an exact durable receipt');
    assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(linkedDraft)}).value`),'Keep this follow-up draft.');
    for (const channel of ['email','direct']) {
      await navigateToEmailGuard(`?email-guard=ready&cross-${channel}=1`);
      for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#email-guard-root textarea[aria-label=Message]")');attempt++)await wait(50);
      const setDraft=value=>client.evaluate(`(()=>{const input=document.querySelector('#email-guard-root textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await setDraft('Separate test reply'); await wait(40);
      const sendButton=channel==='email'?'Send email reply':'Send message';
      await client.evaluate(`document.querySelector('#email-guard-root button[aria-label="${sendButton}"]').click()`); await wait(100);
      assert.equal(await client.evaluate(`!!document.querySelector('#email-guard-root [data-testid="chat-cross-channel-confirmation"]')`),true,`${channel} conflict requires an explicit decision`);
      assert.equal(await client.evaluate(`document.querySelector('#email-guard-root button[aria-label="${sendButton}"]').disabled`),true,'Ordinary send cannot bypass the confirmation');
      assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalChat.sendOwner').length`),0,'A conflict does not send a direct message');
      const callsBeforeKeepingDraft=await client.evaluate('window.__mutationCalls.length');
      assert.equal(await client.evaluate(`document.querySelector('#email-guard-root [data-testid="chat-cross-channel-confirmation"] button:last-child').textContent`),'Keep draft without sending');
      await client.evaluate(`document.querySelector('#email-guard-root [data-testid="chat-cross-channel-confirmation"] button:last-child').click()`); await wait(40);
      assert.equal(await client.evaluate(`document.querySelector('#email-guard-root textarea[aria-label="Message"]').value`),'Separate test reply','Keeping the draft does not discard its text');
      assert.equal(await client.evaluate('window.__mutationCalls.length'),callsBeforeKeepingDraft,'Keeping the draft does not initiate another send');
      await setDraft('Edited reply'); await wait(40);
      assert.equal(await client.evaluate(`!!document.querySelector('#email-guard-root [data-testid="chat-cross-channel-confirmation"]')`),false,'Changing the draft invalidates the confirmation');
      await client.evaluate(`document.querySelector('#email-guard-root button[aria-label="${sendButton}"]').click()`); await wait(100);
      await client.evaluate(`document.querySelector('#email-guard-root [data-testid="chat-cross-channel-confirmation"] button').click()`); await wait(100);
      const ref=channel==='email'?'emailInbox.sendChatOwnerReply':'rentalChat.beginSendAttempt', field=channel==='email'?'separateFromChatRequestId':'separateFromEmailMessageId', value=channel==='email'?'chat-request-fixture':'email-outbox-fixture';
      assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref===${JSON.stringify(ref)}).at(-1)?.args[${JSON.stringify(field)}]`),value,'Explicit confirmation names the exact competing operation');
      assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalChat.sendOwner').length`),channel==='direct'?1:0,'Only explicit confirmation dispatches the separate chat message');
    }
    if(process.env.DBC_EMAIL_GUARD_ONLY==='1'){console.log('PASS email delivery gate and explicit repeat confirmation; synthetic browser only.');return;}
    if(process.env.DBC_INBOX_SHORTCUT_ONLY==='1'){
      await client.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false});await wait(100);
      await client.evaluate(`history.replaceState(null,'','/?operator-extension-dedupe=1');window.__renderOperatorInbox()`);
      for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('#operator-root [data-testid="inbox-manage-rental"]')`);attempt++)await wait(50);
      const compactRentalContext=await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),kit=root?.querySelector('[data-testid="rental-items-in-chat"]'),tools=root?.querySelector('[data-testid="inbox-manage-rental"]'),rail=root?.querySelector('[aria-label="Rental management controls"]');return{chatKit:!!kit,chatItems:kit?.querySelectorAll('[data-rental-item-title]').length??0,chatImages:[...(kit?.querySelectorAll('img')??[])].length,duplicateEquipment:!!tools?.querySelector('[aria-label="Booked equipment and handover"]'),duplicateHandover:!!tools?.querySelector('[aria-label="Pickup and delivery details"]'),detailsInitiallyCollapsed:!!rail&&[...rail.querySelectorAll(':scope > details')].every(details=>!details.open)}})()`);
      assert(compactRentalContext.chatKit&&compactRentalContext.chatItems>0&&compactRentalContext.chatImages>0,`The selected booking's real listing images stay in the conversation: ${JSON.stringify(compactRentalContext)}`);
      assert.equal(compactRentalContext.duplicateEquipment,false,'The booking controls do not repeat equipment, dates, renter and verification already visible in chat');
      assert.equal(compactRentalContext.duplicateHandover,false,'The booking controls do not repeat the handover summary already visible in chat');
      assert.equal(compactRentalContext.detailsInitiallyCollapsed,true,'Secondary booking controls start collapsed so the conversation remains the focus');
      await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),existing=root.querySelector('[data-testid="admin-review-request"]');if(existing)existing.removeAttribute('data-testid');const parent=root.querySelector('[data-testid="inbox-manage-rental"]');const wrapper=document.createElement('details');wrapper.innerHTML='<summary>Nested group</summary><details data-testid="admin-review-request"><summary>Review invitation</summary><button>Send invitation</button></details>';parent.appendChild(wrapper);window.__reviewShortcutClicks=0;wrapper.querySelector('button').addEventListener('click',()=>window.__reviewShortcutClicks++);})()`);
      await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'send review');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
      await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-review-request"]').click()`);await wait(120);
      assert.deepEqual(await client.evaluate(`(()=>{const target=document.querySelector('#operator-root [data-testid="admin-review-request"]');return{targetOpen:target.open,parentOpen:target.parentElement.open,focus:document.activeElement===target.querySelector('summary'),sent:window.__reviewShortcutClicks}})()`),{targetOpen:true,parentOpen:true,focus:true,sent:0},'Inbox search expands all nested groups and focuses the review summary without sending');
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental management controls"]')?.dataset.drawerOpen`),"true",'The focused review summary is reached inside the 1440px booking-controls drawer');
      console.log('PASS nested admin inbox shortcut focuses safely without sending; synthetic browser only.');return;
    }
    await client.cmd('Emulation.clearDeviceMetricsOverride');
    async function verifyMobileRequestCard(width) {
      for (let attempt = 0; attempt < 40 && !await client.evaluate('!!document.querySelector("[data-testid=renter-rental-tools]")'); attempt++) await wait(50);
      const focused = await client.evaluate(`(()=>{const button=document.querySelector('[data-message-id="request-dates"] button'),history=document.querySelector('[aria-label="Rental conversation"]');button.scrollIntoView({block:'center',behavior:'instant'});button.focus();const target=button.getBoundingClientRect(),scroll=history.getBoundingClientRect();return document.activeElement===button&&target.top>=scroll.top&&target.bottom<=scroll.bottom})()`);
      assert(focused, `A scrolled request remains reachable by keyboard at ${width}px`);
      const image = await client.cmd("Page.captureScreenshot", { format: "png" });
      const suffix = width === 390 ? "" : `-${width}`;
      fs.writeFileSync(`/tmp/dbc-renter-rental-mobile${suffix}.png`, Buffer.from(image.data, "base64"));
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
      await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
      await wait(150);
      const opened=await client.evaluate(`(()=>{const dialog=document.querySelector('[data-testid="renter-request-overlay"]:not([hidden]) [role="dialog"]'),rect=dialog?.getBoundingClientRect(),close=dialog?.querySelector('[data-testid="renter-request-close"]');return {dialog:!!rect,rect:rect?.toJSON(),focused:close===document.activeElement,hasDuplicateClose:[...(dialog?.querySelectorAll('button')??[])].some(button=>button.textContent.trim()==='Close form'),active:document.activeElement?.outerHTML.slice(0,200),width:innerWidth,height:innerHeight}})()`);
      assert(opened.dialog&&opened.focused&&!opened.hasDuplicateClose&&opened.rect.left>=0&&opened.rect.right<=opened.width&&opened.rect.top>=0&&opened.rect.bottom<=opened.height, `The keyboard opens a fitted, focused request dialog at ${width}px: ${JSON.stringify(opened)}`);
      if(width===320){const image=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-renter-rental-actions-open-320.png',Buffer.from(image.data,'base64'));}
      await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});
      await wait(60);
      assert(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]').hidden&&document.activeElement===document.querySelector('[data-message-id="request-dates"] button')`), `Escape closes the request and restores focus at ${width}px`);
    }
    async function checkDelayedRenterRequest() {
      await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/?renter=1&extension=1&request-cards=1&delayed-rental-context=1`});
      for (let attempt=0;attempt<100&&!await client.evaluate(`location.search.includes('delayed-rental-context=1')&&!!document.querySelector('[data-message-id="request-dates"] [aria-label="Rental request"]')`);attempt++) await wait(50);
      const loading=await client.evaluate(`(()=>{const card=document.querySelector('[data-message-id="request-dates"] [aria-label="Rental request"]');return {status:card?.textContent??'',hasAction:!!card?.querySelector('button'),hasForm:!!document.querySelector('[data-testid="renter-request-overlay"] form')}})()`);
      assert.match(loading.status,/checking this request/i,'The persisted chat card shows loading feedback while eligibility is unknown');
      assert.equal(loading.hasAction,false,'An unresolved rental does not have a clickable request action yet');
      assert.equal(loading.hasForm,false,'The form waits for the server rental permissions');
      await client.evaluate(`window.__rentalContextResolved=true;window.dispatchEvent(new Event('fixture:resolve-rental-context'))`);
      for (let attempt=0;attempt<60&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-dates"] button')`);attempt++) await wait(50);
      await client.evaluate(`document.querySelector('[data-message-id="request-dates"] button').click()`);
      for (let attempt=0;attempt<60&&!await client.evaluate(`!!document.querySelector('[data-testid="renter-request-overlay"]:not([hidden]) [data-testid="renter-reschedule-items"]')`);attempt++) await wait(50);
      assert(await client.evaluate(`!!document.querySelector('[data-testid="renter-request-overlay"]:not([hidden]) [data-testid="renter-reschedule-items"]')`),'The same card opens the date form once the server confirms current eligibility');
      assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalRequests.submit').length`),0,'Opening the delayed form never submits it');
    }
    async function checkRenterRequestRetry() {
      const selector = '[data-testid="renter-request-overlay"]:not([hidden])';
      await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/?renter=1&extension=1&request-cards=1&request-retry=1`});
      for (let attempt=0;attempt<100&&!await client.evaluate(`location.search.includes('request-retry=1')&&!!document.querySelector('[data-message-id="request-dates"] button')`);attempt++) await wait(50);
      async function openDates() {
        await client.evaluate(`document.querySelector('[data-message-id="request-dates"] button').click()`);
        for (let attempt=0;attempt<60&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector+' form')})`);attempt++) await wait(50);
        assert(await client.evaluate(`!!document.querySelector(${JSON.stringify(selector+' form')})`),'The renter date request is open');
      }
      async function submitDates(count) {
        for (let attempt=0;attempt<60&&!await client.evaluate(`document.querySelector(${JSON.stringify(selector+' form button:not([type=button])')})?.disabled===false`);attempt++) await wait(50);
        await client.evaluate(`document.querySelector(${JSON.stringify(selector+' form button:not([type=button])')}).click()`);
        for (let attempt=0;attempt<60&&!await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalRequests.submit').length===${count}`);attempt++) await wait(50);
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalRequests.submit').length`),count,'Exactly one submission reaches the synthetic mutation per click');
      }
      await openDates();
      await client.evaluate(`(()=>{
        function change(selector,value) {
          const field=document.querySelector(selector);
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,value);
          field.dispatchEvent(new Event('input',{bubbles:true}));
        }
        change('[aria-label="New rental start date"]','2030-01-05');
        change('[aria-label="Reschedule reason"]','The shoot moved by one day');
      })()`);
      await submitDates(1);
      const closeAttempts = [
        `document.querySelector('[data-testid="renter-request-close"]').click()`,
        `window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`,
        `document.querySelector('[data-testid="renter-request-overlay"]').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))`,
      ];
      for (const close of closeAttempts) {
        await client.evaluate(close);
        assert(await client.evaluate(`!!document.querySelector(${JSON.stringify(selector+' form[aria-busy=true]')})`),'The form and pending mutation remain active when a close control is tried');
      }
      const pendingText=await client.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText??''`);
      assert.match(pendingText,/Please wait for your request to finish/i,'The request explains why it cannot be closed during submission');
      await client.evaluate('window.__finishRentalRequest(true)');
      for (let attempt=0;attempt<60&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector+' form[aria-busy=false]')})`);attempt++) await wait(50);
      await client.evaluate(`document.querySelector('[data-testid="renter-request-close"]').click()`);
      assert(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]').hidden`),'After a lost response the renter can close the dialog');
      await openDates();
      const restored=await client.evaluate(`(()=>({reason:document.querySelector('[aria-label="Reschedule reason"]').value,date:document.querySelector('[aria-label="New rental start date"]').value,text:document.querySelector('[data-testid="renter-rental-tools"]').innerText}))()`);
      assert.equal(restored.reason,'The shoot moved by one day','Reopening preserves the uncertain request reason');
      assert.equal(restored.date,'2030-01-05','Reopening preserves the checked date');
      assert.match(restored.text,/couldn.t confirm whether your request was sent/i,'Reopening preserves the uncertain response feedback');
      await submitDates(2);
      let calls=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalRequests.submit').map(call=>call.args)`);
      assert(calls[0].requestId,'The request has an idempotency key');
      assert.deepEqual(calls[1],calls[0],'The unchanged retry reuses the exact booking, key, date, and explanation');
      await client.evaluate('window.__finishRentalRequest(true)');
      for (let attempt=0;attempt<60&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector+' form[aria-busy=false]')})`);attempt++) await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Reschedule reason"]').matches(':disabled')`),true,'An uncertain request keeps its original fields locked until it is reconciled');
      await client.evaluate(`(()=>{
        const field=document.querySelector('[aria-label="Reschedule reason"]');
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,'The producer changed the filming schedule');
        field.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      await submitDates(3);
      calls=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalRequests.submit').map(call=>call.args)`);
      assert.deepEqual(calls[2],calls[1],'Editing a disabled field cannot race an uncertain request with a new one');
      await client.evaluate('window.__finishRentalRequest(false)');
      for (let attempt=0;attempt<60&&!await client.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText.includes('Request sent for team approval')`);attempt++) await wait(50);
      assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText??''`),/Request sent for team approval/,'Only confirmed submission shows success');
      await client.evaluate(`document.querySelector('[data-testid="renter-request-close"]').click()`);
      assert(await client.evaluate(`document.querySelector('[data-testid="renter-request-overlay"]').hidden`),'The completed request can close normally');
    }
    async function checkUnavailableKitRequest() {
      await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&extension=1&kit-change-offline=1&request-cards=1` });
      for (let attempt = 0; attempt < 100 && !await client.evaluate('location.search.includes("kit-change-offline=1") && !!document.querySelector("[data-testid=gaffer-items-open]") && !!document.querySelector("[data-testid=renter-rental-tools]")'); attempt++) await wait(100);
      await client.evaluate('document.querySelector("[data-testid=gaffer-items-open]").click()');
      for (let attempt = 0; attempt < 40 && !await client.evaluate('!!document.querySelector("[data-testid=renter-item-change-items] [role=note]")'); attempt++) await wait(50);
      const kitQuote = await client.evaluate(`(()=>{const root=document.querySelector('[data-testid="renter-request-overlay"]');return {url:location.search,hidden:root?.hidden,body:root?.innerText,note:root?.querySelector('[data-testid="renter-item-change-items"] [role="note"]')?.textContent,errors:window.__errors}})()`);
      assert.match(kitQuote.note??'', /temporarily unavailable/i, `The form distinguishes an unavailable live kit quote from a manual team request: ${JSON.stringify(kitQuote)}`);
      await client.evaluate('document.querySelector("[data-testid=renter-request-close]").click()');
      assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Rental request"] button').length`), 6, 'Saved request cards remain available separately when the kit quote is offline');
      assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=gaffer-extension-open], [data-testid=request-extension-open]").length'), 1, 'The existing Gaffer quote remains the single extension entry point');
    }
    if (process.env.DBC_RENTER_SHORT_REQUEST_ONLY === '1') {
      for (const [width,height] of [[320,420],[390,460],[768,360],[1024,430]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?renter=1&extension=1&request-cards=1&short=${width}`});
        const opener=`document.querySelector('[data-message-id="request-dates"] button')`;
        await waitForBrowserState(()=>client.evaluate(`location.search.includes('short=${width}')&&!!(${opener})`),Boolean,"the chat request card");
        await client.evaluate(`(${opener}).focus();(${opener}).click()`);
        const dialog=`document.querySelector('[data-testid="renter-request-overlay"]:not([hidden]) [role="dialog"]')`;
        await waitForBrowserState(()=>client.evaluate(`!!(${dialog})`),Boolean,"the renter request drawer");
        const dimensions=await client.evaluate(`(()=>{
          const dialog=${dialog},header=dialog.querySelector('header'),close=header.querySelector('button'),body=dialog.lastElementChild;
          body.scrollTop=body.scrollHeight;
          const box=dialog.getBoundingClientRect(),button=close.getBoundingClientRect();
          const submit=body.querySelector('[data-testid="send-renter-rental-request"]')?.getBoundingClientRect();
          return {inside:box.top>=0&&box.bottom<=innerHeight+1&&box.left>=0&&box.right<=innerWidth+1,closeHeight:button.height,closeInside:button.top>=box.top&&button.bottom<=box.bottom,bodyHeight:body.clientHeight,scrolled:body.scrollTop>0,submitInside:!!submit&&submit.top>=header.getBoundingClientRect().bottom&&submit.bottom<=box.bottom,overflow:dialog.scrollWidth>dialog.clientWidth+1};
        })()`);
        fs.writeFileSync(`/tmp/dbc-renter-short-request-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(dimensions.inside&&dimensions.closeInside&&dimensions.closeHeight>=44&&dimensions.bodyHeight>=height-90&&dimensions.scrolled&&dimensions.submitInside&&!dimensions.overflow,`The short chat drawer keeps Close and the form reachable at ${width}×${height}: ${JSON.stringify(dimensions)}`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
        await waitForBrowserState(()=>client.evaluate(`!(${dialog})&&document.activeElement===(${opener})`),Boolean,"Escape restores focus to the request card");
      }
      console.log("PASS short renter request drawer stays fitted and operable across phone and landscape viewports.");
      return;
    }
    if (process.env.DBC_RENTER_SCROLL_DIAGNOSTIC === '1') {
      await checkUnavailableKitRequest();
      for (let cycle = 0; cycle < 12; cycle++) {
        await client.cmd('Emulation.setDeviceMetricsOverride', { width: 320, height: 900, deviceScaleFactor: 1, mobile: true });
        await client.cmd('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/?renter=1&extension=1&request-cards=1` });
        for (let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-message-id="request-dates"] button')`);attempt++) await wait(100);
        await verifyMobileRequestCard(320);
      }
      console.log('PASS repeated renter scroll diagnostics'); return;
    }
    if(process.env.DBC_REMINDER_VISUAL==='1'){
      for(const width of [320,1500]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width===320});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter=1&reminder-fixture=1`});
        for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelectorAll('[data-message-kind="reminder"]').length===3`);attempt++)await wait(100);
        const cards=await client.evaluate(`(()=>[...document.querySelectorAll('[data-message-kind="reminder"]')].map(card=>({text:card.innerText,fit:card.scrollWidth<=card.clientWidth+1,width:card.getBoundingClientRect().width})))()`);
        assert.equal(cards.length,3);assert(cards.every(card=>card.fit&&card.width>0),JSON.stringify(cards));
        assert(cards[0].text.includes('11:00 London time')&&cards[2].text.includes('18:00 London time'));assert(cards[1].text.includes('scheduled rental period'));
        for(const kind of ['pickup','halfway','return']){await client.evaluate(`document.querySelector('[data-message-id="reminder-${kind}"]').scrollIntoView({block:'center'})`);await wait(80);fs.writeFileSync(`/tmp/dbc-chat-reminder-${kind}-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));}
        const reply=await client.evaluate(`(()=>{const button=document.querySelector('[data-message-id="reminder-pickup"] button');return {label:button?.textContent?.trim(),height:button?.getBoundingClientRect().height}})()`);
        assert.equal(reply.label,'Reply in chat');assert(reply.height>=44,'Reminder reply is touch-sized');
        await client.evaluate(`document.querySelector('[data-message-id="reminder-pickup"] button').click()`);await wait(50);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('placeholder')`),'Type a message…','Reminder reply focuses the real chat composer');
      }
      console.log('PASS renter reminder cards: actual conversation at 320px and desktop.');return;
    }
    if (process.env.DBC_DIRECTORY_PAGING === '1') {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false});
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visual=1`});
      for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=admin-account-row]")');attempt++)await wait(50);
      await client.evaluate(`(()=>{const source=window.__accounts[0];for(let index=0;index<7;index++)window.__accounts.push({...source,id:'paging-'+index,name:'Paging Customer '+index,email:'paging'+index+'@example.invalid'});const input=document.querySelector('[data-testid="account-email-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,' ');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await wait(400);
      await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="account-email-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await wait(400);
      assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]').length`),10);
      await client.evaluate(`document.querySelector('[data-testid="admin-account-section-safety"]').click()`); await wait(50);
      await client.evaluate(`document.querySelector('[data-testid="admin-safety-view-restriction"]').click()`); await wait(50);
      await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-account-restriction-class"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'identity_safety_blacklist');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(50);
      await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-account-restriction-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Unsaved restriction for Jordan');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-testid="admin-account-block"]').click();})()`); await wait(50);
      assert.match(await client.evaluate(`document.querySelector('[aria-label="Confirm account change"]')?.textContent??''`),/Jordan Blake/);
      await client.evaluate(`document.querySelector('[aria-label="Close customer profile"]').click()`); await wait(50);
      await client.evaluate(`document.querySelector('[data-testid="admin-account-row"]').click()`); await wait(100);
      await client.evaluate(`document.querySelector('[data-testid="admin-account-section-safety"]').click()`); await wait(50);
      await client.evaluate(`document.querySelector('[data-testid="admin-safety-view-restriction"]').click()`); await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-restriction-class"]')?.value`),'','Closing and reopening a profile clears an unsubmitted restriction type');
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Confirm account change"]')`),false,'Closing the profile clears an unsubmitted confirmation');
      await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-account-restriction-class"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'identity_safety_blacklist');select.dispatchEvent(new Event('change',{bubbles:true}));const input=document.querySelector('[data-testid="admin-account-restriction-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Unsaved restriction for Jordan');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
      await client.evaluate(`document.querySelector('[data-testid="admin-account-block"]').click()`); await wait(50);
      await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="account-email-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Casey');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('[data-testid="admin-chat-profile-name"]')?.textContent??''`), name => name.includes('Casey Morgan'), 'unrestricted customer after scope switch');
      await client.evaluate(`document.querySelector('[data-testid="admin-account-section-safety"]').click()`); await wait(50);
      await client.evaluate(`document.querySelector('[data-testid="admin-safety-view-restriction"]').click()`); await wait(50);
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-restriction-class"]')?.value`),'','An unsubmitted restriction type never carries to another customer');
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-restriction-reason"]')?.value`),'','The previous customer’s restriction reason is cleared');
      assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Confirm account change"]')`),false,'A previous customer’s confirmation cannot be reused');
      assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-block"]')?.disabled`),true,'A fresh restriction needs an explicit type and reason');
      fs.writeFileSync('/tmp/dbc-admin-restriction-customer-switch-1500.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="account-email-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(400);
      await client.evaluate(`document.querySelector('[aria-label="Customer conversations"] button:nth-child(2)').click()`);await wait(100);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Customer conversations"] button:nth-child(2)').getAttribute('aria-pressed')`),'true');
      await client.evaluate(`document.querySelector('[aria-label="Customer page 2"]').click()`);await wait(100);
      const state=await client.evaluate(`(()=>({selected:document.querySelector('[data-testid="admin-account-row"][aria-current="true"]')?.innerText,header:document.querySelector('[data-testid="admin-chat-profile-name"]')?.textContent,rows:document.querySelectorAll('[data-testid="admin-account-row"]').length}))()`);
      assert.equal(state.rows,2);assert.match(state.selected,/Paging Customer 5/);assert.match(state.header,/Paging Customer 5/);
      assert.equal(await client.evaluate(`document.querySelector('[aria-label="Customer conversations"] button:first-child').getAttribute('aria-pressed')`),'true','Changing pages resets the conversation to the new customer’s support thread');
      fs.writeFileSync('/tmp/dbc-admin-paging-1500.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[1].click()`);await wait(100);
      assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-chat-profile-name"]')?.textContent??''`),/Paging Customer 6/);
      await client.evaluate(`document.querySelector('[aria-label="Previous customer page"]').click()`);await wait(100);
      assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-chat-profile-name"]')?.textContent??''`),/Jordan Blake/);
      await client.evaluate(`document.querySelector('[aria-label="Next customer page"]').click()`);await wait(100);
      assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-chat-profile-name"]')?.textContent??''`),/Paging Customer 5/);
      console.log('PASS admin directory pagination keeps the selected chat in the visible customer page.');return;
    }
    if (process.env.DBC_CASE_MATCH_VISUAL === '1') {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter=1&case-match=1`});
      await wait(300);
      assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='caseIdentity.matchingCases')`),false,'Renter chat never requests admin case matches');
      assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='caseIdentity.backfillStatus')||window.__mutationCalls.some(call=>call.ref==='caseIdentity.retryBackfill')`),false,'Renter never requests or retries case backfill');
      for (const width of [1500,390]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visual=1&case-match=1`});
        for (let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Customer conversations"] button:nth-child(2)')`);attempt++) await wait(100);
        if(width<600){await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Chat')).click()`);await wait(100);}
        await client.evaluate(`document.querySelector('[aria-label="Customer conversations"] button:nth-child(2)').click()`);
        for (let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Possible rental case matches"]')`);attempt++) await wait(100);
        if(width<600){await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Profile')).click()`);await wait(100);}
        await client.evaluate(`document.querySelector('[aria-label="Possible rental case matches"] summary').click()`);
        await client.evaluate(`(()=>{const button=[...document.querySelectorAll('[aria-label="Possible rental case matches"] button')].find(element=>element.textContent.includes('Retry case history'));button.click();button.click()})()`);await wait(50);
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='caseIdentity.retryBackfill').length`),1,'Pending retry cannot be submitted twice');
        assert.equal(await client.evaluate(`[...document.querySelectorAll('[aria-label="Possible rental case matches"] button')].find(element=>element.textContent.includes('Retrying')).disabled`),true);
        await client.evaluate(`window.__resolveCaseRetry()`);await wait(50);
        await client.evaluate(`document.querySelector('[aria-label="Possible rental case matches"]').scrollIntoView({block:'center'})`);await wait(100);
        const visible=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Possible rental case matches"]'),link=panel.querySelector('a'),rect=panel.getBoundingClientRect();return {text:panel.innerText,href:link.getAttribute('href'),fits:rect.left>=0&&rect.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth+1}})()`);
        assert(visible.text.includes('Synthetic prior case details')&&visible.href==='/admin?rental=booking-legacy'&&visible.fits,JSON.stringify(visible));
        fs.writeFileSync(`/tmp/dbc-admin-case-match-${width}.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS admin case match: desktop/mobile details and case link; renter chat makes no admin query.');return;
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?visual=1&automated-messages=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=admin-account-action-rail]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=admin-account-action-rail]")'), true, `The real account action rail renders; browser errors: ${JSON.stringify(await client.evaluate('window.__errors'))}`);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=admin-customer-conversation-pane] [data-testid=rental-gaffer-gear-help]")'), false, "The renter-facing gear assistant shortcut stays out of the admin workspace");
    for (const width of [1700, 1672, 1500, 1351, 1350, 1200, 1101, 1100, 768, 390, 320]) {
      await client.cmd('Emulation.setDeviceMetricsOverride', {width, height:900, deviceScaleFactor:1, mobile:width < 768}); await wait(60);
      const navVisible = await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-mobile-workspace-nav"]')).display !== 'none'`);
      assert.equal(navVisible, width <= 1350, `The workspace switch appears while the profile rail is moved into its own view at ${width}px`);
      if (width >= 1601) {
        const paneWidths = await client.evaluate(`(()=>{const width=selector=>document.querySelector(selector)?.getBoundingClientRect().width??0;return{directory:width('[data-testid="admin-customer-directory"]'),chat:width('[data-testid="admin-customer-conversation-pane"]'),profile:width('[data-testid="admin-account-action-rail"]')}})()`);
        assert(paneWidths.chat > paneWidths.directory && paneWidths.profile <= 350, `Wide desktop gives the chat more room and keeps the profile rail compact: ${JSON.stringify(paneWidths)}`);
      }
      if (width >= 1351 && width <= 1600) {
        const paneWidths = await client.evaluate(`(()=>{const width=selector=>document.querySelector(selector)?.getBoundingClientRect().width??0,root=document.querySelector('[data-testid="admin-customer-directory"]'),search=root?.querySelector('[data-testid="admin-directory-search"] input'),searchBox=root?.querySelector('[data-testid="admin-directory-search"]')?.getBoundingClientRect(),viewsBox=root?.querySelector('[aria-label="Conversation views"]')?.getBoundingClientRect(),filters=[...(root?.querySelectorAll('#admin-account-filter-fields > label > select')??[])],views=[...document.querySelectorAll('[aria-label="Conversation views"] button')],avatar=document.querySelector('[data-testid="admin-chat-avatar"]'),name=document.querySelector('[data-testid="admin-chat-profile-name"]'),badgeList=avatar?.parentElement?.lastElementChild?.lastElementChild,badges=[...(badgeList?.children??[])].map(node=>node.getBoundingClientRect()),tabs=document.querySelector('[data-testid="admin-customer-conversation-pane"] [class*="threadTabs"]'),tabButtons=[...(tabs?.querySelectorAll('button')??[])];return{directory:width('[data-testid="admin-customer-directory"]'),chat:width('[data-testid="admin-customer-conversation-pane"]'),profile:width('[data-testid="admin-account-action-rail"]'),search:search?.clientWidth??0,searchBox:searchBox?.width??0,viewsBox:viewsBox?.width??0,toolbarInline:!!searchBox&&!!viewsBox&&searchBox.right<=viewsBox.left+1,filterWidths:filters.map(node=>node.getBoundingClientRect().width),viewLabelsFit:views.every(node=>node.scrollWidth<=node.clientWidth+1),viewLabelsNoWrap:views.every(node=>getComputedStyle(node).whiteSpace==='nowrap'),nameHeight:name?.getBoundingClientRect().height??0,nameWhiteSpace:name?getComputedStyle(name).whiteSpace:'',badgeCount:badges.length,badgesOneLine:badges.length<2||badges.every(box=>Math.abs(box.top-badges[0].top)<1),tabsScrollbar:tabs?getComputedStyle(tabs).scrollbarWidth:'',tabsOverflowX:tabs?getComputedStyle(tabs).overflowX:'',tabsKeyboardReachable:tabButtons.length>0&&tabButtons.every(button=>button.tabIndex>=0),page:document.documentElement.scrollWidth,viewport:innerWidth}})()`);
        assert(paneWidths.chat >= paneWidths.directory * (width >= 1450 ? 1.1 : 1.5) && paneWidths.profile <= 350 && paneWidths.page <= paneWidths.viewport && paneWidths.viewLabelsNoWrap, `Standard desktop prioritizes the chat while keeping the account rail compact and view labels on one line without horizontal overflow: ${JSON.stringify(paneWidths)}`);
        if (width === 1500) {
          assert(paneWidths.directory >= 397 && paneWidths.directory <= 416 && paneWidths.searchBox >= 160 && paneWidths.viewsBox >= 210 && paneWidths.toolbarInline && paneWidths.filterWidths.length >= 2 && paneWidths.filterWidths.every(value => value >= 180) && paneWidths.viewLabelsFit && paneWidths.nameHeight <= 24 && paneWidths.nameWhiteSpace === 'nowrap' && paneWidths.badgeCount === 2 && paneWidths.badgesOneLine && paneWidths.tabsScrollbar === 'none' && paneWidths.tabsOverflowX === 'auto' && paneWidths.tabsKeyboardReachable, `The 1500px directory keeps search and view controls on one line while leaving readable customer previews: ${JSON.stringify(paneWidths)}`);
          const image = await client.cmd("Page.captureScreenshot", { format: "png" });
          fs.writeFileSync(`/tmp/dbc-customer-workspace-${process.env.DBC_VISUAL_TAG || "latest"}-1500.png`, Buffer.from(image.data, "base64"));
          const automatedCards = await client.evaluate(`(()=>{const cards=[...document.querySelectorAll('[data-testid="automated-rental-message-card"]')],messages=document.querySelector('[aria-label="Rental conversation"]'),pending=document.querySelector('[data-message-id="automated-pending-verification"]'),photo=document.querySelector('[data-message-id="automated-booking-confirmed"] [data-testid="automated-rental-message-card"] img');return{count:cards.length,kinds:cards.map(card=>card.dataset.messageKind),fit:cards.every(card=>card.scrollWidth<=card.clientWidth+1),messageOverflow:!!messages&&messages.scrollWidth<=messages.clientWidth+1,statuses:cards.map(card=>card.querySelector('header > span')?.textContent.trim()),pendingStayedPlain:!!pending&&!pending.querySelector('[data-testid="automated-rental-message-card"]')&&pending.textContent.includes('not confirmed yet'),photoLoaded:!!photo&&photo.complete&&photo.naturalWidth>0,photoAlt:photo?.alt}})()`);
          assert.deepEqual(automatedCards.kinds.sort(), ['confirmation', 'decision', 'decision'], `Automated booking and decision updates use the custom visual cards: ${JSON.stringify(automatedCards)}`);
          assert.equal(automatedCards.count, 3, `The three system messages are rendered as cards: ${JSON.stringify(automatedCards)}`);
          assert(automatedCards.fit && automatedCards.messageOverflow, `Automated message cards fit their conversation column: ${JSON.stringify(automatedCards)}`);
          assert.equal(automatedCards.pendingStayedPlain,true,`A pending-verification booking is never visually mislabeled as confirmed: ${JSON.stringify(automatedCards)}`);
          assert.equal(automatedCards.photoLoaded,true,`The confirmation card renders the actual booked listing photo: ${JSON.stringify(automatedCards)}`);
          const automatedScreenshot = await client.cmd('Page.captureScreenshot', {format:'png'});
          fs.writeFileSync('/tmp/dbc-automated-rental-messages-desktop.png', Buffer.from(automatedScreenshot.data, 'base64'));
          await client.evaluate(`document.querySelector('[aria-label="Rental conversation"]').scrollTop=0`); await wait(30);
          const automatedTopScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-automated-rental-messages-desktop-top.png',Buffer.from(automatedTopScreenshot.data,'base64'));
          await client.evaluate(`document.querySelector('[aria-label="Rental conversation"]').scrollTop=document.querySelector('[aria-label="Rental conversation"]').scrollHeight`); await wait(30);
        }
      }
      if (width === 1672) {
        const referenceWidth = await client.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(`/tmp/dbc-customer-workspace-${process.env.DBC_VISUAL_TAG || "latest"}-1672.png`, Buffer.from(referenceWidth.data, "base64"));
      }
      if(width >= 1101 && width <= 1350){
        const directoryLayout=await client.evaluate(`(()=>{const rect=s=>document.querySelector(s)?.getBoundingClientRect(),shown=s=>getComputedStyle(document.querySelector(s)).display!=='none';return{directoryWidth:rect('[data-testid="admin-customer-directory"]')?.width,workWidth:rect('[data-testid="admin-accounts"]')?.width,directoryVisible:shown('[data-testid="admin-customer-directory"]'),chatVisible:shown('[data-testid="admin-customer-conversation-pane"]'),profileVisible:shown('[data-testid="admin-account-action-rail"]')}})()`);
        assert(directoryLayout.directoryVisible&&!directoryLayout.chatVisible&&!directoryLayout.profileVisible&&directoryLayout.directoryWidth>=directoryLayout.workWidth*.8,`The medium-width directory gets the full work area: ${JSON.stringify(directoryLayout)}`);
        if(width===1200){const mediumWorkspace=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync("/tmp/dbc-customer-workspace-medium.png",Buffer.from(mediumWorkspace.data,"base64"));}
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Chat')).click()`); await wait(60);
        const mediumChat=await client.evaluate(`(()=>{const rect=s=>document.querySelector(s)?.getBoundingClientRect(),shown=s=>getComputedStyle(document.querySelector(s)).display!=='none',name=document.querySelector('[data-testid="admin-chat-profile-name"]');return{chatWidth:rect('[data-testid="admin-customer-conversation-pane"]')?.width,chatBottom:rect('[data-testid="admin-customer-conversation-pane"]')?.bottom,workWidth:rect('[data-testid="admin-accounts"]')?.width,viewport:innerHeight,chatVisible:shown('[data-testid="admin-customer-conversation-pane"]'),directoryVisible:shown('[data-testid="admin-customer-directory"]'),profileVisible:shown('[data-testid="admin-account-action-rail"]'),height:rect('[data-testid="admin-customer-conversation-pane"]')?.height,nameHeight:name?.getBoundingClientRect().height,nameWhiteSpace:name&&getComputedStyle(name).whiteSpace}})()`);
        assert(mediumChat.chatVisible&&!mediumChat.directoryVisible&&!mediumChat.profileVisible&&mediumChat.chatWidth>=mediumChat.workWidth*.8&&mediumChat.height>=700&&mediumChat.chatBottom<=mediumChat.viewport&&mediumChat.nameHeight<=22&&mediumChat.nameWhiteSpace==='nowrap',`The medium-width chat uses the lower viewport, full work area, and one-line profile name: ${JSON.stringify(mediumChat)}`);
        const mediumCallVisibility=await client.evaluate(`(()=>{const visible=element=>{if(!element||getComputedStyle(element).display==='none'||getComputedStyle(element).visibility==='hidden')return false;const rect=element.getBoundingClientRect();return rect.width>0&&rect.height>0};const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),chat=document.querySelector('[data-testid="admin-customer-conversation-pane"]');return{railCall:visible(rail?.querySelector('[data-testid="admin-profile-call"]')),chatCall:visible(chat?.querySelector('header a[href^="tel:"]'))}})()`);
        assert.deepEqual(mediumCallVisibility,{railCall:false,chatCall:true},`The Chat pane keeps the sole Call action in its header at ${width}px`);
        if([1101,1200,1350].includes(width)){const mediumChatScreenshot=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync(`/tmp/dbc-customer-call-dedupe-chat-${width}.png`,Buffer.from(mediumChatScreenshot.data,"base64"));}
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-conversation-tools"] button')].find(button=>button.textContent.includes('Profile')).click()`); await wait(60);
        const mediumProfile=await client.evaluate(`(()=>{const rect=s=>document.querySelector(s)?.getBoundingClientRect(),shown=s=>getComputedStyle(document.querySelector(s)).display!=='none';return{profileWidth:rect('[data-testid="admin-account-action-rail"]')?.width,workWidth:rect('[data-testid="admin-accounts"]')?.width,profileVisible:shown('[data-testid="admin-account-action-rail"]'),directoryVisible:shown('[data-testid="admin-customer-directory"]'),chatVisible:shown('[data-testid="admin-customer-conversation-pane"]')}})()`);
        assert(mediumProfile.profileVisible&&!mediumProfile.directoryVisible&&!mediumProfile.chatVisible&&mediumProfile.profileWidth>=mediumProfile.workWidth*.8,`The medium-width profile controls remain a dedicated full-width view: ${JSON.stringify(mediumProfile)}`);
      }
      if(width <= 1350) await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Profile')).click()`);
      const callVisibility = await client.evaluate(`(()=>{const visible=element=>{if(!element||getComputedStyle(element).display==='none'||getComputedStyle(element).visibility==='hidden')return false;const rect=element.getBoundingClientRect();return rect.width>0&&rect.height>0};const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),chat=document.querySelector('[data-testid="admin-customer-conversation-pane"]');return{railCall:visible(rail?.querySelector('[data-testid="admin-profile-call"]')),chatCall:visible(chat?.querySelector('header a[href^="tel:"]'))}})()`);
      assert.equal(callVisibility.railCall && callVisibility.chatCall, false, `The profile rail and chat header never show duplicate Call actions at ${width}px: ${JSON.stringify(callVisibility)}`);
      if(width===1100) assert.deepEqual(callVisibility,{railCall:true,chatCall:false},'The phone-only Profile pane retains its Call action');
      if(width>=1101&&width<=1350) assert.deepEqual(callVisibility,{railCall:true,chatCall:false},`The medium-width Profile view keeps its Call action after the chat header is hidden at ${width}px`);
      if(width===1351) assert.deepEqual(callVisibility,{railCall:false,chatCall:true},'Wide desktop keeps the chat header as the sole Call action');
      if([1100,1101,1200,1350,1351].includes(width)){const callImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-customer-call-dedupe-${width}.png`,Buffer.from(callImage.data,'base64'));}
      const summaryLayout = await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="admin-account-summary"] > :is(button,[role="status"])')].map(button=>{const label=button.querySelector('span')?.getBoundingClientRect(),value=button.querySelector('strong')?.getBoundingClientRect(),bounds=button.getBoundingClientRect();return {name:button.textContent,labelLeft:label?.left,labelRight:label?.right,labelTop:label?.top,labelBottom:label?.bottom,valueLeft:value?.left,valueRight:value?.right,valueTop:value?.top,valueBottom:value?.bottom,rowRight:bounds.right}}))()`);
      assert.equal(summaryLayout.length,2,`Account summary combines access levels without repeating a separate Encore entry at ${width}px`);
      for (const row of summaryLayout) { assert(row.labelRight <= row.valueLeft || row.valueRight <= row.labelLeft || row.labelBottom <= row.valueTop || row.valueBottom <= row.labelTop, `Account summary label and value do not overlap at ${width}px: ${row.name}`); assert(row.valueRight <= row.rowRight, `Account summary values stay within the rail at ${width}px: ${row.name}`); }
      const subscriptionChip=await client.evaluate(`(()=>{const chip=document.querySelector('[data-testid="admin-subscription-summary"]'),rect=chip?.getBoundingClientRect(),row=chip?.closest('button')?.getBoundingClientRect();return{text:chip?.textContent.trim(),title:chip?.title,width:rect?.width,right:rect?.right,rowRight:row?.right,overflow:!!chip&&chip.scrollWidth>chip.clientWidth+1}})()`);
      assert(subscriptionChip.text&&subscriptionChip.title.startsWith('Paid plan · '),`The single Plan & billing entry shows a concise paid-plan status at ${width}px: ${JSON.stringify(subscriptionChip)}`);
      assert.equal(subscriptionChip.overflow,false,`The Stripe status chip does not clip at ${width}px`);
      assert(subscriptionChip.right<=subscriptionChip.rowRight+1,`The Stripe status chip stays inside the profile rail at ${width}px`);
      const membershipControls=await client.evaluate(`(()=>({summary:document.querySelectorAll('[data-testid="admin-membership-summary"]').length,duplicateSections:[...document.querySelectorAll('[data-testid="admin-account-profile-sections"] button')].filter(button=>/^(membership|subscription)\b/i.test(button.textContent.trim())).length}))()`);
      assert.deepEqual(membershipControls,{summary:1,duplicateSections:0},`One combined membership entry replaces duplicate membership/subscription sections at ${width}px`);
      assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').getAttribute('aria-label')`), /Encore III/, `The combined membership control announces the current Encore tier at ${width}px without duplicating it visually`);
      if(width===320){const railControls=await client.evaluate(`(()=>{const buttons=[...document.querySelectorAll('[data-testid="admin-account-profile-sections"] button')],bounds=button=>button.getBoundingClientRect(),rows=buttons.map(button=>{const label=button.querySelector('.actionLabel'),indicator=button.querySelector('span[aria-hidden]'),labelBox=label?.getBoundingClientRect(),indicatorBox=indicator?.getBoundingClientRect();return{text:button.textContent.trim(),labelRight:labelBox?.right,indicatorLeft:indicatorBox?.left,labelWidth:labelBox?.width,labelScroll:label?.scrollWidth,labelClient:label?.clientWidth,buttonWidth:bounds(button).width}});return{visible:buttons.every(button=>bounds(button).width>0&&bounds(button).left>=0&&bounds(button).right<=innerWidth),overlap:rows.filter(row=>row.labelRight>row.indicatorLeft+1||row.labelScroll>row.labelClient+1),count:buttons.length,rows}})()`);assert.equal(railControls.visible,true,`Profile controls stay within the 320px phone viewport: ${JSON.stringify(railControls)}`);assert.equal(railControls.overlap.length,0,`Profile labels do not collide with their expand/collapse controls on a narrow phone: ${JSON.stringify(railControls)}`);}
      if(width===320){const memberSummary=await client.evaluate(`(()=>({value:document.querySelector('[data-testid="admin-membership-summary-value"]')?.textContent??null,status:document.querySelector('[data-testid="admin-subscription-summary"]')?.textContent??null,encoreControl:!!document.querySelector('[data-testid="admin-account-encore-level"]')}))()`);assert.equal(memberSummary.value,null,`A positive Encore level already shown beside the chat profile is not repeated in the rail: ${JSON.stringify(memberSummary)}`);assert(memberSummary.status,`Subscription status remains visible in the compact rail: ${JSON.stringify(memberSummary)}`);}
      if(width>=1101&&width<=1250) await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Customers')).click()`);
      if(width>=1101&&width<=1250){
        const compactTools=await client.evaluate(`(()=>{const rect=s=>document.querySelector(s)?.getBoundingClientRect(),search=rect('[data-testid="admin-directory-search"]'),toolbar=rect('[data-testid="admin-directory-toolbar"]'),directory=rect('[data-testid="admin-customer-directory"]'),conversation=rect('[data-testid="admin-customer-conversation-pane"]'),rail=rect('[data-testid="admin-account-action-rail"]'),tabs=document.querySelector('[aria-label="Customer conversations"]'),membership=document.querySelector('[data-testid="admin-membership-summary-value"]'),membershipRect=membership?.getBoundingClientRect();return{searchWidth:search?.width,toolbarWidth:toolbar?.width,directoryWidth:directory?.width,conversationWidth:conversation?.width,railWidth:rail?.width,panelHeight:conversation?.height,tabsOverflow:!!tabs&&tabs.scrollWidth>tabs.clientWidth+1,membershipValueWidth:membershipRect?.width,membershipTextOverflow:!!membership&&membership.scrollWidth>membership.clientWidth+1}})()`);
        assert(compactTools.searchWidth>=compactTools.toolbarWidth*.92,`Medium-width search keeps a usable full row at ${width}px: ${JSON.stringify(compactTools)}`);
        assert(compactTools.directoryWidth>=compactTools.toolbarWidth*.8,`Medium-width directory has room for customer context at ${width}px: ${JSON.stringify(compactTools)}`);
        assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-account-action-rail"]')).display`),'none',`Profile controls are not squeezed beside the medium-width chat at ${width}px`);
      }
      if(width>=1101&&width<=1250){const compactContent=await client.evaluate(`(()=>{const directory=document.querySelector('[data-testid="admin-customer-directory"]')?.getBoundingClientRect(),rows=[...document.querySelectorAll('[data-testid="admin-account-row"]')].filter(row=>{const r=row.getBoundingClientRect(),hit=document.elementFromPoint(r.left+Math.min(24,r.width/2),r.top+r.height/2);return directory&&r.top>=directory.top&&r.bottom<=directory.bottom&&hit?.closest('[data-testid="admin-account-row"]')===row});return{visibleDirectoryRows:rows.length}})()`);assert(compactContent.visibleDirectoryRows>=5,`The directory uses its height to show all five account rows at ${width}px: ${JSON.stringify(compactContent)}`);}
      if(width===320){const memberProfileScreenshot=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync("/tmp/dbc-customer-workspace-mobile-profile.png",Buffer.from(memberProfileScreenshot.data,"base64"));}
      if(width===320){
        for(const [section,label] of [['rentals','Rental view'],['safety','Safety view']]){
          await client.evaluate(`document.querySelector('[data-testid="admin-account-section-${section}"]').click()`);await wait(80);
          const tabs=await client.evaluate(`(()=>{const nav=document.querySelector('[aria-label="${label}"]'),buttons=[...(nav?.querySelectorAll('button')??[])];return{columns:getComputedStyle(nav).gridTemplateColumns.split(' ').length,buttons:buttons.map(button=>({height:button.getBoundingClientRect().height,width:button.getBoundingClientRect().width,scroll:button.scrollWidth,client:button.clientWidth}))}})()`);
          assert(tabs.columns===2&&tabs.buttons.length===2&&tabs.buttons.every(button=>button.height>=44&&button.width>0&&button.scroll<=button.client+1),`${label} uses two readable touch-sized tabs at 320px: ${JSON.stringify(tabs)}`);
          await client.evaluate(`document.querySelector('[aria-label="${label}"]').scrollIntoView({block:'center'})`);await wait(40);
          fs.writeFileSync(`/tmp/dbc-admin-${section}-tabs-320.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
          await client.evaluate(`document.querySelector('[data-testid="admin-account-section-${section}"]').click()`);await wait(40);
        }
      }
      if(width <= 1350) await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Customers')).click()`);
      if(width<=600){
        const collapsedFilters=await client.evaluate(`(()=>{const toggle=document.querySelector('[data-testid="account-mobile-filter-toggle"]'),fields=document.querySelector('#admin-account-filter-fields'),list=document.querySelector('[data-testid="admin-customer-list"]'),footer=document.querySelector('[data-testid="admin-directory-footer"]'),visibleBottom=Math.min(list.getBoundingClientRect().bottom,footer.getBoundingClientRect().top),visibleRows=[...list.querySelectorAll('[data-testid="admin-account-row"]')].filter(row=>{const rect=row.getBoundingClientRect();return rect.top>=list.getBoundingClientRect().top&&rect.bottom<=visibleBottom}).length;return{visible:!!toggle&&getComputedStyle(toggle).display!=='none',expanded:toggle?.getAttribute('aria-expanded'),label:toggle?.innerText.trim().replace(/\\s+/g,' '),fieldsVisible:!!fields&&getComputedStyle(fields).display!=='none',visibleRows}})()`);
        const compactDirectory=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync(`/tmp/dbc-customer-workspace-local-mobile-${width}.png`,Buffer.from(compactDirectory.data,"base64"));
        assert(collapsedFilters.visible&&collapsedFilters.expanded==='false'&&!collapsedFilters.fieldsVisible&&collapsedFilters.label==='Filters +'&&collapsedFilters.visibleRows>=3,`Phone filters start compact and leave at least three renter rows visible: ${JSON.stringify(collapsedFilters)}`);
        await client.evaluate(`document.querySelector('[data-testid="account-mobile-filter-toggle"]').click()`);await wait(40);
        const phoneDirectory=await client.evaluate(`(()=>{const directory=document.querySelector('[data-testid="admin-customer-directory"]'),bounds=directory.getBoundingClientRect(),plan=directory.querySelector('select'),list=document.querySelector('[data-testid="admin-customer-list"]'),footer=document.querySelector('[data-testid="admin-directory-footer"]');return{bottom:bounds.bottom,height:bounds.height,viewport:innerHeight,filterLabel:plan.closest('label')?.querySelector('span')?.textContent,options:[...plan.options].map(option=>option.textContent),listBottom:list.getBoundingClientRect().bottom,footerTop:footer.getBoundingClientRect().top}})()`);
        assert(phoneDirectory.height>=600&&phoneDirectory.bottom<=phoneDirectory.viewport&&phoneDirectory.filterLabel==='Membership',`The compact phone filter opens and keeps the membership filter clearly named: ${JSON.stringify(phoneDirectory)}`);
        assert(phoneDirectory.listBottom<=phoneDirectory.footerTop+1,`The phone customer list ends above the pinned footer without overlap: ${JSON.stringify(phoneDirectory)}`);
        assert(phoneDirectory.options.join('|')==='All memberships|Standard · no paid plan|Starter plan|Pro plan|Studio plan',`The filter choices distinguish paid membership from standard access: ${JSON.stringify(phoneDirectory.options)}`);
      }
      const filterActions = await client.evaluate(`(()=>{const row=document.querySelector('[data-testid="admin-account-filter-actions"]'),clear=row?.querySelector('button')?.getBoundingClientRect(),verification=row?.querySelector('summary')?.getBoundingClientRect();return clear&&verification?{clearRight:clear.right,verificationLeft:verification.left,clearCenter:(clear.top+clear.bottom)/2,verificationCenter:(verification.top+verification.bottom)/2}:null})()`);
      assert(filterActions && filterActions.clearRight <= filterActions.verificationLeft && Math.abs(filterActions.clearCenter-filterActions.verificationCenter)<3, `Filter actions remain separated and aligned at ${width}px`);
      if(width<=600){const expandedFilters=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync(`/tmp/dbc-customer-workspace-local-mobile-${width}-filters.png`,Buffer.from(expandedFilters.data,"base64"));await client.evaluate(`document.querySelector('[data-testid="account-mobile-filter-toggle"]').click()`);await wait(30);}
    }
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake')).click()`); await wait(120);
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-customer-directory"]')).display`), 'none', 'Selecting a customer takes the narrow layout directly to their conversation');
    const mobileChatLayout = await client.evaluate(`(()=>{const pane=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),rect=pane?.getBoundingClientRect();return {display:pane&&getComputedStyle(pane).display,height:rect?.height,viewport:innerHeight}})()`);
    assert(mobileChatLayout.display !== 'none' && mobileChatLayout.height >= 440 && mobileChatLayout.height < mobileChatLayout.viewport, `The conversation uses the phone viewport without pushing the composer below the fold: ${JSON.stringify(mobileChatLayout)}`);
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:true}); await wait(60);
    const automatedPhoneCards=await client.evaluate(`(()=>{const pane=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),messages=pane?.querySelector('[aria-label="Rental conversation"]'),cards=[...(messages?.querySelectorAll('[data-testid="automated-rental-message-card"]')??[])],bounds=messages?.getBoundingClientRect();return{count:cards.length,width:bounds?.width,overflow:!!messages&&messages.scrollWidth>messages.clientWidth+1,fit:cards.every(card=>{const box=card.getBoundingClientRect(),parent=messages.getBoundingClientRect();return box.left>=parent.left-1&&box.right<=parent.right+1&&card.scrollWidth<=card.clientWidth+1}),heights:cards.map(card=>card.getBoundingClientRect().height)}})()`);
    assert.equal(automatedPhoneCards.count,3,`All automated cards remain visible on a narrow renter workspace: ${JSON.stringify(automatedPhoneCards)}`);
    assert(!automatedPhoneCards.overflow&&automatedPhoneCards.fit,`Automated cards fit the 360px phone chat without clipping: ${JSON.stringify(automatedPhoneCards)}`);
    await client.evaluate(`document.querySelector('[aria-label="Rental conversation"]').scrollTop=0`); await wait(30);
    const automatedPhoneScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-automated-rental-messages-mobile-360.png',Buffer.from(automatedPhoneScreenshot.data,'base64'));
    await client.evaluate(`document.querySelector('[aria-label="Rental conversation"]').scrollTop=document.querySelector('[aria-label="Rental conversation"]').scrollHeight`); await wait(30);
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:720,deviceScaleFactor:1,mobile:true}); await wait(30);
    const mobileChatScreenshot = await client.cmd("Page.captureScreenshot", {format:"png"}); fs.writeFileSync("/tmp/dbc-customer-workspace-mobile-chat.png", Buffer.from(mobileChatScreenshot.data,"base64"));
    const mobileHeaderLayout = await client.evaluate(`(()=>{const pane=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),chat=pane?.querySelector('[data-conversation-scope][data-role="admin"]'),header=chat?.querySelector(':scope > header'),identity=header?.children[0],actions=header?.children[1],name=header?.querySelector('[data-testid="admin-chat-profile-name"]'),box=element=>{const rect=element?.getBoundingClientRect();return rect?{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:rect.width,height:rect.height}:null};return{name:name?.textContent?.trim(),whiteSpace:name&&getComputedStyle(name).whiteSpace,heading:box(name),identity:box(identity),actions:box(actions),pane:box(pane),scrollWidth:name?.scrollWidth,clientWidth:name?.clientWidth}})()`);
    assert(mobileHeaderLayout.name === 'Jordan Blake' && mobileHeaderLayout.whiteSpace === 'nowrap' && mobileHeaderLayout.heading?.height <= 30 && mobileHeaderLayout.scrollWidth <= mobileHeaderLayout.clientWidth + 1 && mobileHeaderLayout.identity?.bottom <= mobileHeaderLayout.actions?.top + 1 && mobileHeaderLayout.actions?.left >= mobileHeaderLayout.pane?.left - 1 && mobileHeaderLayout.actions?.right <= mobileHeaderLayout.pane?.right + 1, `The phone chat header keeps the renter name on one line and places its actions below without clipping: ${JSON.stringify(mobileHeaderLayout)}`);
    const mobileProfileToggleLabel = await client.evaluate(`(()=>{const toggle=document.querySelector('[data-testid="admin-customer-profile-toggle"]');return [...(toggle?.querySelectorAll('span')??[])].filter(span=>getComputedStyle(span).display!=='none').map(span=>span.textContent.trim()).join(' ')})()`);
    assert.equal(mobileProfileToggleLabel, 'Profile', `The phone chat toolbar shows one compact profile label instead of duplicate text: ${JSON.stringify(mobileProfileToggleLabel)}`);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-conversation-tools"] button')].find(button=>button.textContent.includes('Profile')).click()`); await wait(60);
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-account-action-rail"]')).display !== 'none'`), true, 'The profile controls remain available in their own narrow-screen view');
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Customers')).click()`); await wait(60);
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-customer-directory"]')).display !== 'none'`), true, 'The customer directory remains one tap away from chat and profile');
    await client.cmd('Emulation.setDeviceMetricsOverride', {width:1500,height:900,deviceScaleFactor:1,mobile:false}); await wait(60);
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`document.querySelector('img[src="/arri-deconstruct-poster.jpg"]')?.naturalWidth > 0`); attempt++) await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('img[src="/arri-deconstruct-poster.jpg"]')?.naturalWidth > 0`), true, "The real sidebar image loads in the visual fixture");
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-account-row]").length'), 5, "The populated directory renders five synthetic customers");
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`document.querySelector('[data-testid="admin-account-row"] img[src="/synthetic-avatar.svg"]')?.naturalWidth > 0`); attempt++) await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-row"] img[src="/synthetic-avatar.svg"]')?.naturalWidth > 0`), true, 'A customer profile photo loads in the directory');
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-account-row"] img[src="/synthetic-avatar.svg"]')).objectFit`), 'cover', 'Customer directory photos fill and crop their round frames');
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`([...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Casey Morgan'))?.textContent.includes('Encore I'))`); attempt++) await wait(50);
    const encoreRows = await client.evaluate(`(()=>{const rows=[...document.querySelectorAll('[data-testid="admin-account-row"]')],read=name=>{const row=rows.find(item=>item.textContent.includes(name));return{label:row?.textContent,glow:row?getComputedStyle(row).boxShadow:null}};return{earnedOne:read('Casey Morgan'),earnedTwo:read('Riley Chen'),guest:read('Alex Park')}})()`);
    assert.match(encoreRows.earnedOne.label, /Encore I/, 'A live earned Encore I appears on the renter row without a manual override');
    assert.notEqual(encoreRows.earnedOne.glow, 'none', 'Earned Encore I receives its silver row treatment');
    assert.match(encoreRows.earnedTwo.label, /Encore II/, 'A live earned Encore II appears on the renter row');
    assert.notEqual(encoreRows.earnedTwo.glow, 'none', 'Earned Encore II receives its silver row treatment');
    assert.equal(encoreRows.guest.glow, 'none', 'Guests keep the clean, unlit row treatment');
    const encoreRings=await client.evaluate(`(()=>{const rows=[...document.querySelectorAll('[data-testid="admin-account-row"]')],read=name=>{const row=rows.find(item=>item.textContent.includes(name)),avatar=row?.querySelector('[role="img"]');return{level:row?.dataset.earnedEncore,ring:avatar?getComputedStyle(avatar).boxShadow:null}};return{one:read('Casey Morgan'),two:read('Riley Chen'),three:read('Jordan Blake'),guest:read('Alex Park')}})()`);
    assert.deepEqual([encoreRings.one.level,encoreRings.two.level,encoreRings.three.level,encoreRings.guest.level],['1','2','3','0'],'The directory exposes earned levels independently from the effective access assignment');
    assert.notEqual(encoreRings.one.ring,'none','Earned Encore I gets the light silver avatar ring');
    assert.notEqual(encoreRings.two.ring,encoreRings.one.ring,'Earned Encore II gets a stronger silver avatar ring');
    assert.notEqual(encoreRings.three.ring,encoreRings.two.ring,'Earned Encore III gets the strongest silver avatar ring, including for subscribers');
    assert.equal(encoreRings.guest.ring,'none','A guest receives no Encore avatar ring');
    fs.writeFileSync('/tmp/dbc-encore-directory-desktop.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await wait(80);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Customers'))?.click()`);await wait(100);
    const mobileEncoreGeometry=await client.evaluate(`(()=>{const rows=[...document.querySelectorAll('[data-testid="admin-account-row"]')],bounds=node=>{const r=node.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom}},rowFits=rows.every(row=>{const rowBounds=bounds(row),children=[...row.querySelectorAll('strong,small,small span,[role="img"]')];return children.every(child=>{const rect=bounds(child);return rect.left>=rowBounds.left-1&&rect.right<=rowBounds.right+1})});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,rowFits}})()`);
    assert(mobileEncoreGeometry.scrollWidth<=mobileEncoreGeometry.width+1&&mobileEncoreGeometry.rowFits,`Earned labels and avatar rings fit the 390px customer directory: ${JSON.stringify(mobileEncoreGeometry)}`);
    fs.writeFileSync('/tmp/dbc-encore-directory-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false});await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] header img[src="/synthetic-avatar.svg"]')?.naturalWidth > 0`), true, 'The same profile photo loads in the selected chat header');
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-chat-avatar"] img')).objectFit`), 'cover', 'The single selected-chat photo fills and crops its verification ring');
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] header a[href^="tel:"]')?.getAttribute('href')`), 'tel:+447700900123', 'The chat header offers the selected renter’s real phone number as a direct call');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-chat-phone"]')?.textContent`), '+44 7700 900123', 'The phone number is visible beside the call action');
    await client.cmd('Emulation.setDeviceMetricsOverride', {width:320,height:900,deviceScaleFactor:1,mobile:true}); await wait(80);
    await client.evaluate(`(()=>{const button=[...(document.querySelector('[data-testid="admin-mobile-workspace-nav"]')?.querySelectorAll('button')??[])].find(item=>item.textContent.includes('Chat'));button?.click()})()`); await wait(80);
    const narrowPhone = await client.evaluate(`(()=>{const visible=node=>{const rect=node.getBoundingClientRect(),style=getComputedStyle(node);return style.display!=='none'&&style.visibility!=='hidden'&&rect.width>0&&rect.height>0},phones=[...document.querySelectorAll('[data-testid="admin-chat-phone"]')].filter(visible),calls=[...document.querySelectorAll('[data-conversation-scope] header a[href^="tel:"]')].filter(visible),phone=phones[0],call=calls[0],bounds=phone?.getBoundingClientRect(),callBounds=call?.getBoundingClientRect();return{visible:!!phone,phoneText:phone?.textContent,callVisible:!!call,phoneCount:phones.length,callCount:calls.length,overlap:!!bounds&&!!callBounds&&bounds.left<callBounds.right&&bounds.right>callBounds.left&&bounds.top<callBounds.bottom&&bounds.bottom>callBounds.top}})()`);
    assert(narrowPhone.visible && narrowPhone.callVisible && !narrowPhone.overlap, `The renter phone and direct call remain visible without overlap on a 320px phone: ${JSON.stringify(narrowPhone)}`);
    await client.evaluate(`document.querySelector('[aria-label="Conversation actions"]')?.click()`); await wait(40);
    const handoffMenu=await client.evaluate(`(()=>{const menu=document.querySelector('[aria-label="Conversation actions"]')?.parentElement,button=menu?.querySelector('button'),bounds=menu?.querySelector('div')?.getBoundingClientRect();return{text:menu?.textContent,button:button?.textContent,left:bounds?.left,right:bounds?.right,width:innerWidth}})()`);
    assert(/Pause Gaffer for the team|Resume Gaffer replies/.test(handoffMenu.button??''),JSON.stringify(handoffMenu));assert.match(handoffMenu.text,/Gaffer may resume after four hours without team activity/);assert(handoffMenu.left>=0&&handoffMenu.right<=handoffMenu.width,JSON.stringify(handoffMenu));
    await client.evaluate(`document.querySelector('[aria-label="Conversation actions"]')?.click()`);
    const mobileWorkspaceSpacing = await client.evaluate(`(()=>{const element=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),header=document.querySelector('header [aria-label="DB Cinema Rentals home"]')?.closest('header')?.getBoundingClientRect(),pane=element?.getBoundingClientRect(),root=element?.parentElement,content=root?.closest('main');return {gap:pane&&header?pane.top-header.bottom:null,rootMargin:getComputedStyle(root).marginTop,contentPadding:getComputedStyle(content).paddingTop,rootTop:root?.getBoundingClientRect().top,paneTop:pane?.top,route:location.pathname,brand:document.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent,font:getComputedStyle(element).fontFamily}})()`);
    assert(mobileWorkspaceSpacing.brand?.includes('DB') && mobileWorkspaceSpacing.route === '/' && mobileWorkspaceSpacing.gap >= 0 && mobileWorkspaceSpacing.gap <= 12 && mobileWorkspaceSpacing.font, `The synthetic DB Cinema workspace keeps the chat near its header on a narrow phone: ${JSON.stringify(mobileWorkspaceSpacing)}`);
    fs.writeFileSync(`/tmp/dbc-customer-workspace-${process.env.DBC_VISUAL_TAG || "latest"}-320.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    if (process.env.DBC_VISUAL_ONLY === "1") {
      if (process.env.DBC_NEXT_RENTAL_ROUTE_ONLY === "1") {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false}); await wait(80);
        await client.evaluate(`(()=>{const row=[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(item=>item.textContent.includes('Jordan Blake'));row?.click();const support=[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(item=>item.textContent.includes('Account support'));support?.click();const rail=document.querySelector('[data-testid="admin-account-action-rail"]');for(const button of rail?.querySelectorAll('[data-testid^="admin-account-section-"]')??[])if(button.getAttribute('aria-pressed')==='true')button.click();for(const selector of ['[data-testid="admin-membership-summary"]','[data-testid="admin-verification-review-action"]']){const button=rail?.querySelector(selector);if(button?.getAttribute('aria-expanded')==='true'||button?.getAttribute('aria-pressed')==='true')button.click()}})()`); await wait(120);
        const contextRentalId = await client.evaluate(`document.querySelector('[data-testid="admin-account-profile-sections"]')?.dataset.contextRentalId`);
        assert(contextRentalId && contextRentalId !== 'none', 'The support conversation exposes its next rental context');
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-current-rental-card"]')`), false, 'The support chat owns the one upcoming rental summary');
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-current-rental-manage"]')`), false, 'The side rail has no duplicate Manage rental button');
        await client.evaluate(`document.querySelector('[data-testid="admin-account-section-rentals"]').click()`); await wait(60);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-history"]')?.getAttribute('aria-pressed')`), 'true', 'Rental history remains available alongside management');
        await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-actions"]').click()`); await wait(120);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-actions"]')?.getAttribute('aria-pressed')`), 'true', 'The Rentals section keeps the History / Manage rental choice');
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-managed-rental-select"]')?.value`), contextRentalId, 'Manage rental defaults to the upcoming rental shown in chat');
        assert.equal(await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support'))?.getAttribute('aria-pressed')`), 'true', 'Opening rental controls leaves the support conversation selected');
        console.log('PASS Support chat shows one upcoming rental summary; Rentals → Manage rental opens that booking.');
        return;
      }
      if (process.env.DBC_VISUAL_EXPANDED === "1") {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false}); await wait(80);
        await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]');rail.scrollTop=0;document.querySelector('[data-testid="admin-membership-summary"]')?.click()})()`); await wait(120);
        const membershipImage=await client.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(`/tmp/dbc-customer-workspace-${process.env.DBC_VISUAL_TAG || "latest"}-membership-expanded.png`,Buffer.from(membershipImage.data,'base64'));
        const membershipDesktop=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="admin-membership-controls"]'),fields=[...panel.querySelectorAll(':scope > label')],save=panel.querySelector('[data-testid="admin-account-save-access"]'),history=panel.querySelector('details'),box=panel.getBoundingClientRect();return {width:innerWidth,scrollWidth:document.documentElement.scrollWidth,fields:fields.map(field=>{const r=field.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}}),save:(()=>{const r=save.getBoundingClientRect();return{top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width}})(),historyTop:history.getBoundingClientRect().top,panelLeft:box.left,panelRight:box.right}})()`);
        assert(membershipDesktop.scrollWidth<=membershipDesktop.width&&membershipDesktop.fields.every(field=>field.left>=membershipDesktop.panelLeft&&field.right<=membershipDesktop.panelRight)&&membershipDesktop.save.left>=membershipDesktop.panelLeft&&membershipDesktop.save.right<=membershipDesktop.panelRight&&membershipDesktop.save.width>=140&&membershipDesktop.historyTop-membershipDesktop.save.bottom<=20,`Compact membership controls stay inside the desktop rail: ${JSON.stringify(membershipDesktop)}`);
        await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]');rail.scrollTop=0;document.querySelector('[data-testid="admin-account-section-billing"]')?.click()})()`); await wait(180);
        const billingImage=await client.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(`/tmp/dbc-customer-workspace-${process.env.DBC_VISUAL_TAG || "latest"}-billing-expanded.png`,Buffer.from(billingImage.data,'base64'));
        await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-invoices"]')?.click()`); await wait(180);
        const invoicesImage=await client.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(`/tmp/dbc-customer-workspace-${process.env.DBC_VISUAL_TAG || "latest"}-invoices-expanded.png`,Buffer.from(invoicesImage.data,'base64'));
        await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-credits"]')?.click()`); await wait(100);
        await client.evaluate(`document.querySelector('[aria-label="Account credit controls"]').scrollIntoView({block:'center'})`);await wait(100);
        const creditsImage=await client.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(`/tmp/dbc-customer-workspace-${process.env.DBC_VISUAL_TAG || "latest"}-credits-expanded.png`,Buffer.from(creditsImage.data,'base64'));
        const creditDesktop=await client.evaluate(`(()=>{const amount=document.querySelector('[aria-label="Credit amount"]').getBoundingClientRect(),note=document.querySelector('[aria-label="Credit note"]').getBoundingClientRect();return{amountWidth:amount.width,noteWidth:note.width,stacked:note.top>=amount.bottom,scrollWidth:document.documentElement.scrollWidth,width:innerWidth}})()`);
        assert(creditDesktop.stacked&&creditDesktop.amountWidth>=140&&creditDesktop.noteWidth>=140&&creditDesktop.scrollWidth<=creditDesktop.width,`Credit inputs use the rail width, not viewport width: ${JSON.stringify(creditDesktop)}`);
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:true});await wait(80);
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Profile')).click()`);await wait(80);
        await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="admin-membership-summary"]');if(button.getAttribute('aria-expanded')!=='true')button.click()})()`);await wait(100);
        await client.evaluate(`document.querySelector('[data-testid="admin-membership-controls"]').scrollIntoView({block:'start'})`);await wait(80);
        const mobilePanel=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="admin-membership-controls"]'),r=panel.getBoundingClientRect(),controls=[...panel.querySelectorAll('select,textarea,[data-testid="admin-account-save-access"]')];return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,left:r.left,right:r.right,controls:controls.map(node=>{const b=node.getBoundingClientRect();return{left:b.left,right:b.right,width:b.width}})}})()`);
        assert(mobilePanel.scrollWidth<=mobilePanel.width&&mobilePanel.left>=0&&mobilePanel.right<=mobilePanel.width&&mobilePanel.controls.length===4&&mobilePanel.controls.every(control=>control.left>=mobilePanel.left&&control.right<=mobilePanel.right&&control.width>=140),`Compact membership controls fit a narrow phone: ${JSON.stringify(mobilePanel)}`);
        fs.writeFileSync(`/tmp/dbc-customer-workspace-${process.env.DBC_VISUAL_TAG || "latest"}-membership-320.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.evaluate(`document.querySelector('[aria-label="Close membership controls"]').click()`);await wait(60);
        await client.evaluate(`document.querySelector('[data-testid="admin-account-section-billing"]').click()`);await wait(60);
        await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-credits"]').click()`);await wait(100);
        await client.evaluate(`document.querySelector('[aria-label="Account credit controls"]').scrollIntoView({block:'start'})`);await wait(80);
        const creditMobile=await client.evaluate(`(()=>{const amount=document.querySelector('[aria-label="Credit amount"]').getBoundingClientRect(),note=document.querySelector('[aria-label="Credit note"]').getBoundingClientRect();return{amountWidth:amount.width,noteWidth:note.width,stacked:note.top>=amount.bottom,scrollWidth:document.documentElement.scrollWidth,width:innerWidth}})()`);
        assert(creditMobile.stacked&&creditMobile.amountWidth>=140&&creditMobile.noteWidth>=140&&creditMobile.scrollWidth<=creditMobile.width,`Credit inputs remain usable on a narrow phone: ${JSON.stringify(creditMobile)}`);
        fs.writeFileSync(`/tmp/dbc-customer-workspace-${process.env.DBC_VISUAL_TAG || "latest"}-credits-320.png`,Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await client.cmd('Emulation.setDeviceMetricsOverride',{width:1000,height:900,deviceScaleFactor:1,mobile:false});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?credit=1`});
        for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Credit note"]')`);attempt++)await wait(50);
        const wideFields=await client.evaluate(`(()=>{const a=document.querySelector('[aria-label="Credit amount"]').getBoundingClientRect(),b=document.querySelector('[aria-label="Credit note"]').getBoundingClientRect();return{sameRow:Math.abs(a.top-b.top)<1,amountWidth:a.width,noteWidth:b.width}})()`);
        assert(wideFields.sameRow&&wideFields.amountWidth>=96&&wideFields.noteWidth>=200,`A wide credit panel keeps the efficient two-column layout: ${JSON.stringify(wideFields)}`);
      }
      console.log("PASS AccountAdmin visual capture: 1500px, 1672px and 320px synthetic workspace screenshots.");
      return;
    }
    await client.cmd('Emulation.setDeviceMetricsOverride', {width:1500,height:900,deviceScaleFactor:1,mobile:false}); await wait(80);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Select customers').click()`); await wait(30);
    await client.evaluate(`document.querySelector('input[aria-label="Select customers on this page"]').click()`); await wait(30);
    assert.match(await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.startsWith('Export '))?.textContent ?? ''`), /^Export [1-9]/, 'Selection exposes the actual number of visible customers for export');
    await client.evaluate(`document.querySelector('[aria-label="Conversation views"] button[aria-pressed="false"]').click()`); await wait(50);
    assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.textContent.startsWith('Export '))`), false, 'Changing conversation views clears the old customer export selection');
    await client.evaluate(`document.querySelector('[aria-label="Conversation views"] button').click()`); await wait(30);
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Done selecting').click()`); await wait(30);
    await client.evaluate(`(()=>{[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake'))?.click();[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support'))?.click()})()`); await wait(120);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('[data-testid="rental-items-in-chat"] img')?.naturalWidth > 0`); attempt++) await wait(100);
    const supportRentalImages = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-items-in-chat"]'),images=[...(card?.querySelectorAll('img')??[])],rect=card?.getBoundingClientRect(),tabs=[...document.querySelectorAll('[aria-label="Customer conversations"] button')];return{heading:card?.querySelector('strong')?.textContent,insideChat:!!card?.closest('.management-conversation-messages'),outsideHeader:!document.querySelector('.bookingStrip [data-rental-item-title]'),sources:images.map(image=>image.getAttribute('src')),alts:images.map(image=>image.alt),loaded:images.every(image=>image.naturalWidth>0),visible:!!rect&&rect.width>0&&rect.top>=0&&rect.bottom<=innerHeight,selected:document.querySelector('[data-testid="admin-chat-profile-name"]')?.textContent?.trim(),accountRow:[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.getAttribute('aria-current')==='true')?.textContent?.trim(),tabs:tabs.map(button=>[button.textContent.trim(),button.getAttribute('aria-pressed')]),contextRental:document.querySelector('[data-testid="admin-account-profile-sections"]')?.dataset.contextRentalId??null,managedRental:document.querySelector('[data-testid="admin-managed-rental-select"]')?.value??null,fixtureItems:window.__details['account-jordan']?.rentals.map(rental=>[rental.id,rental.items?.length??null]),errors:window.__errors}})()`);
    assert.equal(supportRentalImages.heading, 'Selected rental', `Account support labels its rental context separately from a booking conversation: ${JSON.stringify(supportRentalImages)}`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-support-conversation"]')?.dataset.conversationId`), 'thread-support', 'Account support is tested as a selected conversation with its own non-booking thread ID');
    assert.equal(supportRentalImages.insideChat, true, 'The selected rental photos appear in the center support-chat timeline');
    assert.equal(supportRentalImages.outsideHeader, true, 'Selected rental photos are not repeated in the chat header');
    assert.deepEqual(supportRentalImages.sources,[lensListingPhoto], 'The support chat uses the actual upcoming rental listing photo when legacy item rows are absent');
    assert(supportRentalImages.loaded&&supportRentalImages.visible, `Upcoming rental photo loads and remains visible in the support-chat viewport: ${JSON.stringify(supportRentalImages)}`);
    fs.writeFileSync('/tmp/dbc-customer-support-selected-rental.png',Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony 24–70mm GM + variable ND'))?.click()`); await wait(100);
    const otherRentalImages = await client.evaluate(`(()=>({active:[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.getAttribute('aria-pressed')==='true')?.textContent,heading:document.querySelector('[data-testid="rental-items-in-chat"] strong')?.textContent,sources:[...document.querySelectorAll('[data-testid="rental-items-in-chat"] img')].map(image=>image.getAttribute('src'))}))()`);
    assert.match(otherRentalImages.active,/Sony 24–70mm GM \+ variable ND/, 'The lens conversation is selected before checking its photo context');
    assert.deepEqual(otherRentalImages.sources,[lensListingPhoto], 'A different rental conversation receives only its own booking photo, never the selected rail rental images');
    await client.evaluate(`([...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))).click()`); await wait(100);
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`document.querySelector('[data-conversation-scope]')?.textContent.includes('Can you confirm the kit for my next shoot?')`); attempt++) await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.textContent.includes('Can you confirm the kit for my next shoot?')`), true, 'The selected conversation is populated before visual capture');
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="rental-items-in-chat"] img')).length === 2 && Array.from(document.querySelectorAll('[data-testid="rental-items-in-chat"] img')).every(image=>image.complete&&image.naturalWidth>0)`); attempt++) await wait(100);
    const bookingImageLayout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-items-in-chat"]'),cardRect=card?.getBoundingClientRect(),items=[...(card?.querySelectorAll('[data-rental-item-title]')??[])],images=items.map(item=>item.querySelector('img'));return{count:items.length,titles:items.map(item=>item.textContent.trim()),insideChat:!!card?.closest('.management-conversation-messages'),outsideHeader:!document.querySelector('.bookingStrip [data-rental-item-title]'),noHorizontalOverflow:!!card&&card.scrollWidth<=card.clientWidth+1,cardHeight:cardRect?.height,alts:images.map(image=>image?.alt),sources:images.map(image=>image?.getAttribute('src')),fits:images.map(image=>image&&getComputedStyle(image).objectFit),photoWidths:images.map(image=>image?.getBoundingClientRect().width),widths:items.map(item=>item.getBoundingClientRect().width),positions:items.map(item=>{const rect=item.getBoundingClientRect();return{left:rect.left,top:rect.top}}),loaded:images.every(image=>image?.naturalWidth>0)}})()`);
    assert.equal(bookingImageLayout.count, 2, 'The active rental shows one photo for each distinct listing');
    assert.equal(bookingImageLayout.insideChat, true, 'Listing photos appear in the message timeline rather than as header icons');
    assert.equal(bookingImageLayout.outsideHeader, true, 'The booking header stays clear of miniature product pictures');
    assert(bookingImageLayout.alts.some(alt=>alt.includes('Sony FX3 with 16–35mm GM Lens'))&&bookingImageLayout.alts.some(alt=>alt.includes('Sony 24–70mm GM + variable ND')), `The photos identify the actual camera and lens listings: ${JSON.stringify(bookingImageLayout)}`);
    assert(bookingImageLayout.titles.some(title=>title.includes('Sony 24–70mm GM + variable ND')), `The original listing title keeps its proper 24–70mm typography: ${JSON.stringify(bookingImageLayout.titles)}`);
    assert.equal(new Set(bookingImageLayout.sources).size, 2, 'A multi-item booking does not repeat one listing photo for every item');
    assert(bookingImageLayout.sources.some(source => source === cameraListingPhoto) && bookingImageLayout.sources.some(source => source === lensListingPhoto), `The chat uses the original FX3 and 24–70mm listing image sources, not icon placeholders: ${JSON.stringify(bookingImageLayout.sources)}`);
    assert(bookingImageLayout.positions[0].left < bookingImageLayout.positions[1].left && Math.abs(bookingImageLayout.positions[0].top-bookingImageLayout.positions[1].top) < 4, `The booked listings display side by side in the desktop chat: ${JSON.stringify(bookingImageLayout.positions)}`);
    assert(bookingImageLayout.photoWidths.every(width=>width>=70&&width<=80), `Real product photos stay recognizable in the compact chat cards: ${JSON.stringify(bookingImageLayout)}`);
    assert(bookingImageLayout.cardHeight<=145, `The item photo rail leaves room for conversation history: ${JSON.stringify(bookingImageLayout)}`);
    assert(bookingImageLayout.fits.every(fit => fit === 'contain'), 'Each real listing photo is shown uncropped inside the chat');
    assert(bookingImageLayout.sources.every(source => !/\.svg(?:$|[?#])/i.test(source) && !source.startsWith('data:image/')), 'Equipment cards never render illustrative SVG or data-URI placeholders');
    assert(bookingImageLayout.widths.every(width=>width>=190)&&bookingImageLayout.noHorizontalOverflow&&bookingImageLayout.loaded, `Compact rental photo cards load without clipping or horizontal hiding: ${JSON.stringify(bookingImageLayout)}`);
    await client.cmd('Emulation.setDeviceMetricsOverride', {width:390,height:844,deviceScaleFactor:1,mobile:true}); await wait(100);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Chat'))?.click()`); await wait(100);
    await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-items-in-chat"]'),messages=card?.closest('.management-conversation-messages');if(messages)messages.scrollTop=messages.scrollHeight;})()`); await wait(100);
    const mobileBookingImageLayout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-items-in-chat"]'),composer=document.querySelector('[data-testid="admin-customer-conversation-pane"] footer'),main=card?.closest('.management-conversation-main'),strip=main?.querySelector('[class*="bookingStrip"]'),messages=card?.closest('.management-conversation-messages'),items=[...(card?.querySelectorAll('[data-rental-item-title]')??[])],images=items.map(item=>item.querySelector('img')),cardRect=card?.getBoundingClientRect(),composerRect=composer?.getBoundingClientRect(),stripRect=strip?.getBoundingClientRect(),messagesRect=messages?.getBoundingClientRect();return{count:items.length,noHorizontalOverflow:!!card&&card.scrollWidth<=card.clientWidth+1,cardTop:cardRect?.top,cardBottom:cardRect?.bottom,composerTop:composerRect?.top,cardVisible:!!cardRect&&!!composerRect&&cardRect.top>=0&&cardRect.bottom<=composerRect.top,bookingBottom:stripRect?.bottom,messagesTop:messagesRect?.top,messagesDoNotOverlapBooking:!!stripRect&&!!messagesRect&&messagesRect.top>=stripRect.bottom-1,loaded:images.every(image=>image?.complete&&image?.naturalWidth>0),photoWidths:images.map(image=>image?.getBoundingClientRect().width),positions:items.map(item=>{const rect=item.getBoundingClientRect();return{left:rect.left,top:rect.top}})}})()`);
    assert.equal(mobileBookingImageLayout.count,2,`The phone chat keeps a photo for each booked listing: ${JSON.stringify(mobileBookingImageLayout)}`);
    assert(mobileBookingImageLayout.loaded&&mobileBookingImageLayout.noHorizontalOverflow&&mobileBookingImageLayout.cardVisible,`Both compact photo cards fit above the phone composer: ${JSON.stringify(mobileBookingImageLayout)}`);
    assert(mobileBookingImageLayout.messagesDoNotOverlapBooking,`The phone conversation never scrolls under the booking strip: ${JSON.stringify(mobileBookingImageLayout)}`);
    assert(mobileBookingImageLayout.photoWidths.every(width=>width>=44&&width<=52),`Phone photo thumbnails remain real and recognizable: ${JSON.stringify(mobileBookingImageLayout)}`);
    assert(mobileBookingImageLayout.positions[0].left<mobileBookingImageLayout.positions[1].left&&Math.abs(mobileBookingImageLayout.positions[0].top-mobileBookingImageLayout.positions[1].top)<4,`Both listing photos remain side by side on the phone: ${JSON.stringify(mobileBookingImageLayout.positions)}`);
    fs.writeFileSync('/tmp/dbc-customer-rental-images-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride', {width:1500,height:900,deviceScaleFactor:1,mobile:false}); await wait(80);
    const accountHeader = await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),heading=rail?.querySelector('[data-testid="admin-account-management-heading"]'),name=rail?.querySelector('[data-testid="admin-profile-name"]'),avatar=rail?.querySelector('[data-testid="admin-profile-avatar"]'),call=rail?.querySelector('[data-testid="admin-profile-call"]');if(!rail||!heading||!name||!avatar||!call)return null;const h=heading.getBoundingClientRect(),r=rail.getBoundingClientRect(),n=name.getBoundingClientRect(),c=call.getBoundingClientRect();return{heading:heading.textContent,name:name.textContent,phone:rail.querySelector('[data-testid="admin-profile-phone"]')?.textContent,avatarLabel:avatar.getAttribute('aria-label'),callHref:call.getAttribute('href'),headingHeight:h.height,headingRight:h.right,railRight:r.right,nameCallOverlap:!(n.right<=c.left||n.bottom<=c.top||n.top>=c.bottom)}})()`);
    assert(accountHeader && accountHeader.heading === 'Account management' && accountHeader.name === 'Jordan Blake' && accountHeader.phone === '+44 7700 900123' && accountHeader.avatarLabel === 'Verification current' && accountHeader.callHref === 'tel:+447700900123' && accountHeader.headingHeight <= 24 && accountHeader.headingRight <= accountHeader.railRight - 10 && !accountHeader.nameCallOverlap, `The compact tools rail shows the verified renter, phone and direct call without overlap: ${JSON.stringify(accountHeader)}`);
    const workspaceScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-customer-workspace-local-desktop.png", Buffer.from(workspaceScreenshot.data, "base64"));
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[2]?.querySelector('img[alt="Private verification portrait"]')?.naturalWidth > 0`); attempt++) await wait(100);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[2]?.querySelector('img[alt="Private verification portrait"]')?.naturalWidth > 0`), true, 'A consented private portrait appears in an unselected admin directory row');
    const directoryPortraitScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-private-directory-portraits.png", Buffer.from(directoryPortraitScreenshot.data, "base64"));
    await client.evaluate(`window.__deferStar=true;document.querySelector('[aria-label="Star customer"]').click()`); await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Star customer"]').disabled`),true,'A pending favourite update cannot be submitted twice');
    await client.evaluate(`document.querySelector('[aria-label="Star customer"]').click();document.querySelectorAll('[data-testid="admin-account-row"]')[1].click()`); await wait(50);
    await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[0].click()`); await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Star customer"]').disabled`),true,'Returning to the original customer cannot duplicate a pending update');
    await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[1].click();window.__rejectStar(Error('Delayed failure'))`); await wait(100);
    assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='accountAdmin.setStarred').length`),1,'Rapid clicks issue one update');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-customer-conversation-pane"]').textContent.includes('Could not confirm the favourite update')`),false,'A delayed failure cannot appear on another customer');
    await client.evaluate(`window.__deferStar=false;window.__failStar=true;document.querySelector('[aria-label="Star customer"]').click()`); await wait(100);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-customer-conversation-pane"] [role="alert"]').textContent`),/Could not confirm the favourite update/,'An update failure is visible in the conversation even when controls are closed');
    const favouriteErrorScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-favourite-error.png',Buffer.from(favouriteErrorScreenshot.data,'base64'));
    await client.evaluate(`window.__failStar=false;document.querySelectorAll('[data-testid="admin-account-row"]')[0].click()`); await wait(100);
    assert.match(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[1].textContent`),/Encore II/,'A verified earned Encore level is shown on the directory row');
    assert.match(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[3].textContent`),/Encore needs review/,'An incomplete bounded history is explicitly unknown');
    await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[3].click()`); await wait(50);
    for (const width of [320, 1500]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768}); await wait(50);
      if(width===320) await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Profile')).click()`);
      assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary-value"]').textContent`),/Encore needs review/,'An incomplete earned history is never presented as no Encore');
      assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').getAttribute('aria-label')`),/Encore needs review/,'Assistive technology receives the same unknown status');
      assert.equal(await client.evaluate(`(()=>{const value=document.querySelector('[data-testid="admin-membership-summary-value"]');return value.scrollWidth<=value.clientWidth+1})()`),true,`The unknown status stays readable at ${width}px`);
    }
    await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[4].click()`); await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary-value"]').textContent`),/No Encore/,'A confirmed zero level remains distinct from an unknown status');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').getAttribute('aria-label')`),/No Encore/,'The confirmed zero level is accessible');
    await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[1].click()`); await wait(50);
    const earnedEncorePlacement=await client.evaluate(`(()=>({chatHeader:document.querySelector('[data-testid="admin-customer-conversation-pane"] header')?.textContent??'',rail:document.querySelector('[data-testid="admin-account-summary"]')?.textContent??''}))()`);
    assert.match(earnedEncorePlacement.chatHeader,/Encore II/,'The chat profile shows the earned Encore level');
    assert.doesNotMatch(earnedEncorePlacement.rail,/Encore II/,'The rail does not repeat an Encore badge already shown in the chat profile');
    await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[0].click()`); await wait(80);
    assert.doesNotMatch(await client.evaluate('document.querySelector("[data-testid=admin-account-summary]").textContent'),/Free trial/,'Stripe trial details stay in Subscription, not duplicated in the summary');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=admin-membership-plan-summary]")'),null,'The always-visible rental-tier summary does not repeat Stripe plan status');
    assert.match(await client.evaluate('document.querySelector("[data-testid=admin-membership-summary]").getAttribute("aria-label")'),/subscription billing; plan Active/i,'The Plan & billing control exposes the separate Stripe status to screen readers');
    await client.evaluate('document.querySelector("[data-testid=admin-membership-summary]").click()'); await wait(80);
    assert.equal(await client.evaluate('document.querySelector("[data-testid=admin-subscription-summary]")?.textContent'),"Active",'Subscription status remains available in the single Plan & billing entry');
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-plan-detail-status]").length'),0,'Expanded plan billing does not repeat the summary status');
    await client.evaluate('document.querySelector("[data-testid=admin-membership-summary]").click()'); await wait(50);
    await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[2].click()`);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"][aria-current="true"]').length`), 1, 'Exactly one customer is visibly selected');
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-account-row"][aria-current="true"]')).outlineStyle`), 'solid', 'The selected row remains distinguishable from membership glows');
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`document.querySelector('[data-conversation-scope] header img[alt="Private verification portrait"]')?.naturalWidth > 0`); attempt++) await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] header img[alt="Private verification portrait"]')?.naturalWidth > 0`), true, 'A consented private portrait appears in the admin chat header when no profile photo exists');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-chat-avatar"] [aria-label="Verification current"]')`), true, 'The active 90-day verification badge stays with the single selected-chat portrait');
    const profilePortraitScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-private-portrait-profile.png", Buffer.from(profilePortraitScreenshot.data, "base64"));
    const privatePortraitScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-private-portrait-chat.png", Buffer.from(privatePortraitScreenshot.data, "base64"));
    await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[0].click()`); await wait(50);
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-account-row] [aria-label=" + JSON.stringify("Verification current") + "]").length'), 3, "Only current verification gets a badge");
    assert.equal(await client.evaluate('document.querySelector("a[aria-label=\\"DB Cinema Rentals home\\"]")?.getAttribute("href")'), "/", "The management logo links back to the website");
    assert.equal(await client.evaluate('document.querySelector("header")?.textContent.includes("FORM")'), false, "FORM 7 is absent from the management header");
    await client.evaluate(`document.querySelector('nav[aria-label="Breadcrumb"] button').click()`);
    assert.equal(await client.evaluate('window.__navigation'), 'overview', 'The management breadcrumb opens the dashboard');
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1672, height: 941, deviceScaleFactor: 1, mobile: false }); await wait(100);
    const initialScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-customer-shell-desktop.png", Buffer.from(initialScreenshot.data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false }); await wait(100);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=admin-customer-conversation-pane]")'), true, "The selected renter has a dedicated conversation pane");
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-account-row] small svg").length'), 5, 'Each populated customer conversation shows its own preview');
    assert(await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="admin-account-row"]')].every(row=>{const bounds=row.getBoundingClientRect();return [...row.querySelectorAll('strong,small,small span')].every(child=>{const box=child.getBoundingClientRect();return box.left>=bounds.left-1&&box.right<=bounds.right+1})}))()`), 'Customer names and previews remain within their rows');
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-customer-directory] input[type=search]").length'), 1, "Only one customer/chat directory search is present");
    assert.match(await client.evaluate('document.querySelector("[data-testid=admin-customer-directory]").textContent'), /Can you confirm the camera kit\?/, "Directory rows show a bounded latest-chat preview");
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="account-email-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'older needle');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await waitForBrowserState(() => client.evaluate(`window.__lastSearchArgs?.search ?? null`), search => search === 'older needle', 'chat phrase search reaches the paginated admin query');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]').length`), 1, 'The first matching chat page shows its account');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-account-row"]')?.textContent ?? ''`), /Latest message contains older needle/);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="load-older-chat-matches"]')`), true, 'The admin can request older indexed chat matches');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-customer-directory"]').textContent`), /limited; use a more specific search/i, 'The former truncation warning is gone');
    await client.evaluate(`document.querySelector('[data-testid="load-older-chat-matches"]').click()`);
    await waitForBrowserState(() => client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]').length`), count => count === 2, 'older chat matches');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]').length`), 2, 'Loading the next cursor reveals an account with an older message match');
    assert.match(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[0]?.textContent ?? ''`), /Latest message contains older needle/, 'Older matches must not replace the first matching preview for the same customer');
    assert.match(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[1]?.textContent ?? ''`), /Older message contains older needle/);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="load-older-chat-matches"]')`), false, 'The load control disappears once the indexed search is exhausted');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-customer-directory"]').textContent`), /All matching chat messages searched/);
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="account-email-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Jordan');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(350);
    await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),toggle=document.querySelector('[data-testid="admin-customer-profile-toggle"]');if(rail&&toggle&&rail.getBoundingClientRect().width>0)toggle.click()})()`); await wait(60);
    const desktop = await client.evaluate(`(()=>{const box=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width}};return{directory:box(document.querySelector('[data-testid="admin-customer-directory"]')),conversation:box(document.querySelector('[data-testid="admin-customer-conversation-pane"]')),rail:box(document.querySelector('[data-testid="admin-account-action-rail"]')),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
    assert(desktop.directory.right <= desktop.conversation.left + 1, "The 1500px workspace keeps the directory before the chat");
    assert(desktop.directory.width >= 397 && desktop.directory.width <= 416 && desktop.conversation.width >= 525 && desktop.rail.width >= 270 && desktop.rail.width <= 285 && !desktop.overflow, `The directory, roomy conversation and compact profile rail remain usable without an overlay: ${JSON.stringify(desktop)}`);
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-profile-contact"]')).display`), "none", "The wide profile rail does not duplicate the renter identity and call control already shown in the chat header");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-account-action-rail"] button[aria-label="Close customer profile"]')`), true, "The compact profile rail keeps its close control");
    assert.equal(await client.evaluate('document.querySelector("[data-conversation-scope]")?.getAttribute("data-conversation-scope")'), "support:account-jordan", "The default thread is account-wide support");
    const identityQueryState = await client.evaluate(`(()=>({calls:window.__queryCalls.filter(call=>call.ref.includes('possibleRestrictedIdentityMatches')),accountIds:[...new Set(window.__queryCalls.filter(call=>call.ref==='accountAdmin.possibleRestrictedIdentityMatchesForAccount').map(call=>call.args.accountId))]}))()`);
    assert(identityQueryState.calls.length>0&&identityQueryState.calls.every(call=>call.ref==='accountAdmin.possibleRestrictedIdentityMatchesForAccount'&&!('bookingId' in call.args))&&identityQueryState.accountIds.includes('account-jordan'), `The profile uses one account-level query shape, not one query per booking, while support chat is selected: ${JSON.stringify(identityQueryState)}`);
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`!!document.querySelector('[data-testid="possible-restricted-identity-match"]')`); attempt++) await wait(100);
    const supportIdentityAlert = await client.evaluate(`(()=>({matches:document.querySelector('[data-testid="possible-restricted-identity-match"]')?.textContent??null,calls:window.__queryCalls.filter(call=>call.ref==='accountAdmin.possibleRestrictedIdentityMatchesForAccount'),support:document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope'),rentals:window.__details['account-jordan']?.rentals?.map(rental=>({id:rental.id,status:rental.status,start:rental.start}))}))()`);
    assert.match(supportIdentityAlert.matches ?? '', /riley@example\.invalid/, `A restricted-account match is visible while staff view account-wide support chat: ${JSON.stringify(supportIdentityAlert)}`);
    assert.match(supportIdentityAlert.matches ?? '', /Sony FX3 with 16–35mm GM Lens.*Sony 24–70mm GM \+ variable ND/s, `The account alert includes context for multiple matched rentals: ${JSON.stringify(supportIdentityAlert)}`);
    assert(supportIdentityAlert.calls.some(call=>call.args.accountId==='account-jordan')&&supportIdentityAlert.calls.every(call=>!('bookingId' in call.args)), 'Rerenders keep the same account-level query shape instead of issuing per-booking reads');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter=1&chat-list-error=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=renter-directory-read-retry]")');attempt++)await wait(50);
    const renterListFailure=await client.evaluate('({fallback:!!document.querySelector("[data-testid=renter-directory-read-retry]"),attempts:window.__chatListErrorAttempts??0,errors:window.__errors})');
    assert.equal(renterListFailure.fallback,true,`A failed renter conversation list is contained in the chat area: ${JSON.stringify(renterListFailure)}`);
    fs.writeFileSync('/tmp/dbc-chat-error-fallback.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert.equal(await client.evaluate('document.body.textContent.includes("Messages")'),true,'A chat query failure does not replace the renter workspace');
    await client.evaluate('document.querySelector("[data-testid=renter-directory-read-retry]").click()');
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#renter-chat [data-conversation-scope]")');attempt++)await wait(50);
    assert.equal(await client.evaluate('!!document.querySelector("#renter-chat [data-conversation-scope]")'),true,'Retry remounts the conversation list after a transient query failure');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter=2&chat-message-error=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=chat-history-unavailable]")');attempt++)await wait(50);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=chat-history-unavailable]")'),true,'A failed message-history query is contained in its own conversation panel');
    await client.evaluate('document.querySelector("[data-testid=chat-first-page-retry]").click()');
    for(let attempt=0;attempt<100&&await client.evaluate('!!document.querySelector("[data-testid=chat-history-unavailable]")');attempt++)await wait(50);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=chat-history-unavailable]")'),false,'Retry recovers the chat after a transient message query failure');
    if(process.env.CHAT_BOUNDARY_ONLY==='1'){console.log('PASS renter and message-history errors stay inside the chat and recover on retry.');return;}
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visual=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=admin-account-action-rail]")');attempt++)await wait(50);
    await client.evaluate(`(()=>{const toggle=document.querySelector('[data-testid="admin-customer-profile-toggle"]');if(toggle?.getAttribute('aria-expanded')!=='true')toggle?.click()})()`); await wait(60);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-account-action-rail"] button')].find(button=>button.textContent.trim().startsWith('Rentals')).click()`); await wait(100);
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Booked equipment"]')[0].children.length`), 2, 'Both booked items appear in the rental history');
    const rentalHistoryLayout = await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="admin-rental-history-row"]')].map(row=>{const box=el=>{const r=el.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}},photos=row.querySelector('[data-testid="admin-rental-history-images"]'),title=row.querySelector('[data-testid="admin-rental-history-title"]'),status=row.querySelector('[data-testid="admin-rental-history-status"]');return{row:box(row),photos:box(photos),title:box(title),status:box(status),imageCount:photos?.querySelectorAll('img').length??0,overflow:row.scrollWidth>row.clientWidth+1}}))()`);
    assert(rentalHistoryLayout.length > 0 && rentalHistoryLayout.every(row => row.imageCount > 0 && row.photos.bottom <= row.title.top && row.title.width >= 72 && row.title.right <= row.status.left + 1 && !row.overflow), `Rental history keeps real item photos above readable, non-overlapping title and status rows in the narrow profile rail: ${JSON.stringify(rentalHistoryLayout)}`);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Booked equipment"]')?.querySelectorAll('img.loaded').length`), 2, 'Both booked-item photos load in rental history');
    assert.match(await client.evaluate(`document.querySelectorAll('[aria-label="Booked equipment"]')[0].textContent`), /×2/, 'Repeated units are grouped with their actual quantity');
    const multiItemScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-admin-multi-item-rental.png", Buffer.from(multiItemScreenshot.data, "base64"));
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-verification-review-action"]')`),true,'Didit manual review remains visible while account support is selected');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-verification-review-action"]')?.textContent.trim()`),/^Verification/,'Manual review stays consolidated with the renter’s verification documents');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-account-filter-actions"] summary')?.textContent??''`),/Verification status/,'The separate directory control is identified as a filter, not another review action');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-verification-review-action"]')?.getAttribute('aria-label')`),'Verification progress · 1 manual review needed','The compact verification action keeps its full accessible meaning');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-verification-review-count"]')?.textContent`),'1','The review badge counts only open Didit cases in manual review');
    await client.evaluate(`(()=>{const input=document.querySelector('input[type=search]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Jordan');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await wait(350); assert.equal(await client.evaluate('window.__lastDirectoryArgs?.search'), "Jordan", "Customer name search reaches the bounded directory query");
    await client.evaluate(`(()=>{const select=document.querySelector('[aria-label="Encore Tier"]');select.value='2';select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await wait(100); assert.equal(await client.evaluate('window.__lastDirectoryArgs?.encore'), "2", "Encore assignment filter reaches the server query");
    await client.evaluate(`(()=>{const select=document.querySelector('[aria-label="Encore Tier"]');select.value='all';select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(100);
    assert.equal(await client.evaluate(`!![...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake'))`), true, 'The filtered customer result is ready before opening its rental');
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake')).click()`); await wait(100);
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Verification case')).click()`); await wait(100);
    const verificationActionState = await client.evaluate(`(()=>({profile:document.querySelector('[data-testid="admin-chat-profile-name"]')?.textContent,threads:[...document.querySelectorAll('[aria-label="Customer conversations"] button')].map(button=>button.textContent),actions:[...document.querySelectorAll('[data-testid="admin-account-action-rail"] button')].map(button=>button.textContent)}))()`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-verification-review-action"]')`),true, `A Didit manual-review case receives a visible admin action: ${JSON.stringify(verificationActionState)}`);
    const adminReviewScreenshot = await client.cmd('Page.captureScreenshot',{format:'png'}); fs.writeFileSync('/tmp/dbc-admin-verification-review.png',Buffer.from(adminReviewScreenshot.data,'base64'));
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Rental verification progress"]')`),false,'Verification controls live in the dedicated profile tab, not duplicated in the collapsed chat controls');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-summary"]')?.textContent.includes('Available credit')`), false, 'The credit balance is not repeated in the summary');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"]')?.querySelector('[data-testid="admin-account-section-billing"]')?.textContent ?? ''`), /£12\.00/, 'The balance is not repeated beside Billing; it appears in the Credits view only');
    await client.evaluate(`(()=>{window.__mutationCalls=[];document.querySelector('[data-testid="admin-verification-review-action"]').click()})()`); await wait(100);
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='didit.refreshProgress'&&call.args.bookingId==='booking-review'&&call.args.admin===true&&call.args.accountToken==='synthetic-admin')`),true,'Opening a visible verification case starts the authenticated provider refresh');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental verification progress"]')?.textContent.includes('synthetic-session')`), true, 'The paid pending-verification case shows its Didit session');
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Rental verification progress"]').length`),1,'The selected Didit case appears once in the dedicated review panel');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental verification progress"]')?.textContent.includes('A required check did not pass.')`), true, 'The review panel shows the recorded verification reason');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental verification progress"]')?.textContent.includes('Not recorded')`), true, 'Absent individual provider checks are not presented as passed or missing uploads');
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:780,deviceScaleFactor:1,mobile:true}); await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="admin-mobile-profile-tab"]')?.click()`); await wait(80);
    const verificationPhoneGeometry = await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),panel=document.querySelector('[aria-label="Rental verification progress"]'),box=panel?.getBoundingClientRect(),controls=[...(panel?.querySelectorAll('button,a,summary,input,select,textarea')??[])].map(node=>{const rect=node.getBoundingClientRect();return{left:rect.left,right:rect.right,width:rect.width}});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,railWidth:rail?.getBoundingClientRect().width??0,panelWidth:box?.width??0,panelCount:document.querySelectorAll('[aria-label="Rental verification progress"]').length,overflow:!!box&&(panel.scrollWidth>panel.clientWidth+1||controls.some(rect=>rect.left<box.left-1||rect.right>box.right+1||rect.width>box.width+1))}})()`);
    assert(verificationPhoneGeometry.scrollWidth<=verificationPhoneGeometry.width&&verificationPhoneGeometry.panelWidth>0,`Expanded verification review stays visible at phone width: ${JSON.stringify(verificationPhoneGeometry)}`);
    assert.equal(verificationPhoneGeometry.panelCount,1,'The phone view shows one verification review panel');
    assert.equal(verificationPhoneGeometry.overflow,false,`Verification controls fit the phone profile rail: ${JSON.stringify(verificationPhoneGeometry)}`);
    const verificationPhoneImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-admin-verification-review-expanded-phone.png',Buffer.from(verificationPhoneImage.data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:900,deviceScaleFactor:1,mobile:false}); await wait(80);
    await client.evaluate(`(()=>{window.__mutationCalls=[];document.querySelector('[aria-label="Check Didit status"]').click()})()`);await wait(100);
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='didit.refreshProgress'&&call.args.bookingId==='booking-review'&&call.args.admin===true&&call.args.accountToken==='synthetic-admin')`),true,'The manual refresh checks the selected rental using the admin-scoped provider action');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental verification progress"]')?.textContent.includes('No change yet')`),true,'An unchanged or in-flight refresh does not claim a new provider decision');
    await client.evaluate(`window.__rejectDiditRefresh=true;document.querySelector('[aria-label="Check Didit status"]').click()`);await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental verification progress"]')?.textContent.includes('Simulated uncertain response')`),true,'An uncertain provider response is surfaced without claiming the decision was unchanged');
    await client.evaluate(`window.__rejectDiditRefresh=false`);
    await client.evaluate(`(()=>{window.__details['account-jordan'].rentals.find(r=>r.id==='booking-review').idVerifyStatus='processing';document.querySelector('[data-testid="admin-verification-review-action"]').click()})()`);await wait(100);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-verification-review-action"]')`),false,'A processing case without manual review does not show the manual-review-only control');
    await client.evaluate(`window.__details['account-jordan'].rentals.find(r=>r.id==='booking-review').idVerifyStatus='manual_review'`);
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens')).click()`); await wait(200);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-verification-review-action"]')`), true, 'A review remains visible when a different rental is selected');
    assert.equal(await client.evaluate('document.querySelector("[data-conversation-scope]")?.getAttribute("data-conversation-scope")'), "rental:booking-camera", "Selecting a rental thread keeps its own booking conversation");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-current-rental-card"]')`), false, 'The side tile is hidden in a booking conversation because the center pane already shows its rental summary');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-items-in-chat"] [data-rental-item-title]').length`), 2, 'The active rental conversation displays every booked item photo');
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.textContent.includes('2 listings')`), true, 'The booking header counts distinct listings, not physical quantity');
    assert.match(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.textContent ?? ''`), /2 Jan 2030.*4 Jan 2030.*confirmed/, 'The center booking header already carries its date range and status');
    const rentalImagesScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-customer-rental-images.png", Buffer.from(rentalImagesScreenshot.data, "base64"));
    await wait(120);
    const rentalImageState = await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="rental-items-in-chat"] img')).map(image => ({alt:image.alt,loaded:image.complete && image.naturalWidth > 0,src:image.currentSrc}))`);
    assert.deepEqual(rentalImageState.map(({alt,loaded}) => [alt,loaded]), [["Sony FX3 with 16–35mm GM Lens listing photo",true],["Sony 24–70mm GM + variable ND listing photo",true]], "Each booked listing shows its own exact listing photo");
    assert.equal(rentalImageState.some(image => image.src.includes("synthetic-avatar.svg")), false, "A renter portrait is never reused as an equipment thumbnail");
    assert.equal(await client.evaluate(`!!document.querySelector('.bookingStrip [data-rental-item-title]')`), false, "The rental header contains no repeated miniature product pictures");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-summary"]')?.querySelectorAll('button').length`), 1, 'Account status is a read-only indicator; membership has one action');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-summary"] [role="status"]')?.textContent.includes('Active')`), false, 'Account status does not imply verification, subscription, or rental approval');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-summary"] [role="status"]')?.getAttribute('aria-label')`), 'Account status: unrestricted', 'The account status clearly describes sign-in and booking restriction state');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"] h3')?.textContent`), 'Restricted identity match', 'The warning is explicitly a match to a restricted account, not ordinary same-person verification reuse');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"]')?.textContent ?? ''`), /Didit matched a restricted account.*review only/i, 'The short review card identifies why the warning exists and makes clear that it never auto-blocks');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"]')?.querySelectorAll('button').length`), 1, 'A possible match exposes only one manual-compare action');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="open-matched-account-chat"]').length`), 1, 'The review card has one direct manual-compare action');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"]')?.textContent.includes('riley@example.invalid')`), true, 'Admins can inspect the explicitly blacklisted account and its reason');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"]')?.textContent ?? ''`), /Sony FX3 with 16–35mm GM Lens.*Sony 24–70mm GM \+ variable ND/s, 'The alert identifies each affected booking');
    await verifyIdentityMatchLayout();
    const identityMatchScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-identity-match-expanded.png", Buffer.from(identityMatchScreenshot.data, "base64"));
    await client.evaluate(`window.__mutationCalls=[];document.querySelector('[data-testid="open-matched-account-chat"]').click()`); await wait(350);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-account-row"][aria-current="true"]')?.textContent ?? ''`), /Riley Chen/, 'Compare account opens the matched customer profile for human review');
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='accountAdmin.setBlocked')`), false, 'Comparing a possible match never restricts the account automatically');
    assert.equal(await client.evaluate(`window.__accounts.find(account=>account.id==='account-jordan')?.blocked`), false, 'A verified renter remains unrestricted when a separate blacklisted account matches');
    assert.equal(await client.evaluate(`window.__accounts.find(account=>account.id==='account-jordan')?.verified`), true, 'The renter’s active 90-day verification badge is preserved during the manual blacklist comparison');
    await client.evaluate(`(()=>{const riley=window.__accounts.find(account=>account.id==='account-riley');riley.blocked=false;riley.blockedAt=null;riley.restrictionClass=null;riley.blockedReason='';const jordan=[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake'));jordan?.click()})()`); await wait(100);
    const routineReuseMatch = await client.evaluate(`(()=>({warning:!!document.querySelector('[data-testid="possible-restricted-identity-match"]'),verified:window.__accounts.find(account=>account.id==='account-jordan')?.verified,verifiedBadge:!!document.querySelector('[data-testid="admin-chat-avatar"] [aria-label="Verification current"]'),blocked:window.__accounts.find(account=>account.id==='account-jordan')?.blocked}))()`);
    assert.deepEqual(routineReuseMatch,{warning:false,verified:true,verifiedBadge:true,blocked:false},'A valid 90-day same-account verification stays visible and produces no warning without a blacklist match');
    await client.evaluate(`(()=>{const riley=window.__accounts.find(account=>account.id==='account-riley');riley.blocked=true;riley.blockedAt=Date.UTC(2029,0,1);riley.restrictionClass='identity_safety_blacklist';riley.blockedReason='Prior identity-safety concern';[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Riley Chen'))?.click()})()`); await wait(60);
    await client.evaluate(`([...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake')))?.click()`); await wait(100);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="possible-restricted-identity-match"]')`),true,'Restoring the explicit blacklist fixture restores its manual-review warning');
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake')).click()`); await wait(80);
    await client.evaluate(`(()=>{const support=[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support'));if(!support)throw Error('Support conversation is missing');support.click();const access=document.querySelector('[data-testid="admin-membership-summary"]');if(access?.getAttribute('aria-expanded')==='true')access.click();const review=document.querySelector('[data-testid="admin-verification-review-action"]');if(review?.getAttribute('aria-pressed')==='true')review.click();for(const section of document.querySelectorAll('[data-testid^="admin-account-section-"][aria-pressed="true"]'))section.click()})()`); await wait(120);
    const supportNextRental = await client.evaluate(`(()=>({contextRentalId:document.querySelector('[data-testid="admin-account-profile-sections"]')?.dataset.contextRentalId,support:[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support'))?.getAttribute('aria-pressed')}))()`);
    assert.equal(supportNextRental.contextRentalId, 'booking-legacy', 'Support defaults Manage rental to the same nearest upcoming rental shown in chat');
    assert.equal(supportNextRental.support, 'true', 'The support thread remains selected while rental controls are opened');
    const nextRentalScreenshot = await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-next-rental-support.png',Buffer.from(nextRentalScreenshot.data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="admin-account-section-rentals"]').click()`); await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-section-rentals"]')?.getAttribute('aria-pressed')`), 'true', 'The Rentals section remains the single management entry point');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-history"]')?.getAttribute('aria-pressed')`), 'true', 'Rental history remains available alongside management');
    await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-actions"]').click()`); await wait(120);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-actions"]')?.getAttribute('aria-pressed')`), 'true', 'The Rentals section keeps the History / Manage rental choice');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-managed-rental-select"]')?.value`), 'booking-legacy', 'Manage rental preserves the upcoming rental shown in the contextual card');
    assert.equal(await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support'))?.getAttribute('aria-pressed')`), 'true', 'Opening rental controls does not switch away from the renter’s support conversation');
    await client.evaluate(`document.querySelector('[data-testid="admin-account-section-rentals"]').click()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="admin-account-section-overview"]').click()`); await wait(80);
    const contactOverview = await client.evaluate("(()=>{const section=document.querySelector('[aria-label=\"Account details\"]'),labels=[...(section?.querySelectorAll('dl dt')??[])].map(label=>label.textContent.trim());return{labels,headerName:document.querySelector('[data-testid=\"admin-profile-name\"]')?.textContent,headerPhone:document.querySelector('[data-testid=\"admin-profile-phone\"]')?.textContent,call:document.querySelector('[data-testid=\"admin-profile-call\"]')?.getAttribute('href')}})()");
    assert.deepEqual(contactOverview,{labels:['Email','Address','Account created'],headerName:'Jordan Blake',headerPhone:'+44 7700 900123',call:'tel:+447700900123'},'Contact overview avoids repeating the name and phone already visible in the profile header');
    await client.evaluate("document.querySelector('[aria-label=\"Account details\"]').scrollIntoView({block:'center'})"); await wait(40);
    fs.writeFileSync('/tmp/dbc-account-contact-summary-desktop.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Account details"] button')?.textContent.includes('Edit')`), true, 'Admins can edit the selected renter contact details from the account overview');
    await client.evaluate(`document.querySelector('[aria-label="Account details"] button').click()`); await wait(50);
    const profileEditDesktop=await client.evaluate(`(()=>{const section=document.querySelector('[aria-label="Account details"]'),form=section?.querySelector('form'),box=form?.getBoundingClientRect(),fields=[...(form?.querySelectorAll('input,textarea,button')??[])].map(field=>{const rect=field.getBoundingClientRect();return{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom}});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:!!box&&fields.some(rect=>rect.left<box.left-1||rect.right>box.right+1),fields:fields.length}})()`);
    assert.equal(profileEditDesktop.scrollWidth<=profileEditDesktop.width,true,'The account edit card does not create desktop horizontal overflow');
    assert.equal(profileEditDesktop.overflow,false,'Profile fields and actions stay within the management rail');
    const profileEditDesktopImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-account-details-edit-desktop.png',Buffer.from(profileEditDesktopImage.data,'base64'));
    await client.evaluate(`(()=>{const form=document.querySelector('[aria-label="Account details"] form');const labels=[...form.querySelectorAll('label')];const set=(prefix,value)=>{const field=labels.find(label=>label.textContent.trim().startsWith(prefix)).querySelector('input,textarea');const proto=field instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));};set('Name','Jordan Blake');set('Phone','+44 7700 900123');set('Address','2 Trafalgar Square');set('Reason','Corrected renter address');})()`); await wait(50);
    await client.evaluate(`document.querySelector('[aria-label="Account details"] form').requestSubmit()`); await wait(100);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.find(item=>item.ref==='accountAdmin.updateProfile');return call?{accountId:call.args.accountId,name:call.args.name,phone:call.args.phone,address:call.args.address,expected:call.args.expected,reason:call.args.reason}:null})()`),{accountId:'account-jordan',name:'Jordan Blake',phone:'+44 7700 900123',address:'2 Trafalgar Square',expected:{name:'Jordan Blake',phone:'+44 7700 900123',address:null},reason:'Corrected renter address'},'The profile form calls the account-bound update mutation with optimistic snapshot and audit reason');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"]')?.textContent ?? ''`), /Account details saved/, 'The admin receives a clear save result');
    await client.evaluate(`(()=>{const details=window.__detailOverride??window.__details['account-jordan'];details.phone='';details.address=null;details.rentals[0].phone='+44 7700 900123';details.rentals[0].address='1 Synthetic Street, London, SW1A 1AA';document.querySelector('[data-testid="admin-account-section-rentals"]').click();document.querySelector('[data-testid="admin-account-section-overview"]').click()})()`); await wait(100);
    const rentalContactFallback=await client.evaluate(`(()=>{const section=document.querySelector('[aria-label="Account details"]'),phone=document.querySelector('[data-testid="admin-profile-phone"]'),call=document.querySelector('[data-testid="admin-profile-call"]');return{phone:phone?.textContent?.trim(),call:call?.getAttribute('href'),address:section?.querySelector('dl dd:nth-of-type(2)')?.textContent?.trim()}})()`);
    assert.deepEqual(rentalContactFallback,{phone:'+44 7700 900123',call:'tel:+447700900123',address:'1 Synthetic Street, London, SW1A 1AA'},'A legacy account with blank saved contact fields falls back to its booked rental contact details');
    await client.evaluate(`window.__details['account-jordan'].membershipStatus='trialing';window.__details['account-jordan'].trialEnd=Date.UTC(2030,0,8);document.querySelector('[data-testid="admin-membership-summary"]').click()`); await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]')?.getAttribute('aria-label')?.includes('Trial')`), true, 'The single Plan & billing entry summarizes provider status for screen readers');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary-value"]')?.textContent ?? ''`), /Trial/, 'The access value stays focused on rental tier and Encore');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-subscription-summary"]').length`), 1, 'Stripe status appears once as a chip inside the existing access entry');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-subscription-summary"]')?.textContent`), 'Trial', 'The collapsed account rail exposes the current subscription state');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-account-summary"]').textContent`), /Plan & billing/, 'Rental access and paid-plan status share one concise entry');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-membership-controls"] h3')?.textContent`), 'Rental access', 'The expanded controls name the actual rental and Encore access setting');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-membership-plan"]').length`),1,'The single subscription card is inside the Membership panel');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-membership-panel"] [data-testid="admin-membership-plan"]')`),true,'The Stripe plan has one home beside access and Encore controls');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-membership-panel"] [data-testid="membership-invoice-recovery"]').length`),0,'The Membership panel stays focused on access and subscription controls');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-membership-panel"]')?.textContent ?? ''`), /Refund check|Refund reconciliation/, 'The membership panel does not repeat the separate rental refund controls');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-membership-plan"] h3')?.textContent`), 'Subscription billing', 'The recurring Stripe billing control is distinct from rental access tier');
    assert.deepEqual(await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="admin-membership-panel"]');return{plan:panel?.querySelector('[data-testid="admin-account-level"]')?.parentElement?.firstChild?.textContent?.trim(),encore:panel?.querySelector('[data-testid="admin-account-encore-level"]')?.parentElement?.firstChild?.textContent?.trim(),reason:panel?.querySelector('[data-testid="admin-account-access-reason"]')?.parentElement?.firstChild?.textContent?.trim()}})()`),{plan:'Rental access tier',encore:'Encore',reason:'Reason'},'Expanded membership clearly separates account access from the paid subscription');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-level"] option[value="automatic"]')?.textContent.trim()`),'Use paid plan','The automatic rental tier is explicitly tied to the paid plan');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-membership-plan"]')?.closest('[data-testid="admin-membership-controls"]') !== null`), true, 'Membership and billing are grouped under the single Membership control');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-plan-detail-status"]').length`), 0, 'Expanded Membership does not repeat the compact plan status chip');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-membership-plan"]')?.textContent ?? ''`), /Trial ends/, 'Expanded Membership retains the useful trial end date');
    await client.evaluate(`window.__details['account-jordan'].trialEnd=null;window.__details['account-jordan'].paidThrough=null;document.querySelector('[aria-label="Close membership controls"]').click()`);await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').click()`);await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-membership-plan"] [class*="billingStatusCard"]')`),null,'Missing provider dates do not leave an empty status tile');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-membership-refresh"]')`),true,'A missing date does not hide the Stripe refresh action');
    await client.evaluate(`window.__details['account-jordan'].trialEnd=Date.UTC(2030,0,8);window.__details['account-jordan'].paidThrough=Date.UTC(2030,1,1);document.querySelector('[aria-label="Close membership controls"]').click()`);await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').click()`);await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-membership-panel"] details summary')?.textContent`), 'Recent changes · 1', 'Membership history excludes credit events shown in Billing → Credits');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-membership-panel"] details')?.textContent ?? ''`), /Credit issued|Credit receipt reviewed/, 'Membership history does not duplicate credit issue or receipt rows');
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-account-level]").length'), 1, "Membership controls appear once inside the right rail");
    assert.deepEqual(await client.evaluate(`Array.from(document.querySelector('[data-testid="admin-account-encore-level"]').options).map(option=>[option.value,option.textContent.trim()])`), [['automatic','Automatic'],['1','Encore I · 2%'],['2','Encore II · 4%'],['3','Encore III · 10%']], 'The admin selector exposes Automatic and all three correct Encore percentages');
    const membershipSummaryText = await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').textContent`);
    assert.match(membershipSummaryText, /Plan & billing/, `The compact entry clearly opens rental access and payment status controls: ${membershipSummaryText}`);
    assert.doesNotMatch(membershipSummaryText, /Pro|Encore III/, `The summary does not repeat the plan and Encore badges already shown in the chat header: ${membershipSummaryText}`);
    assert.match(membershipSummaryText, /Trial/, `The compact Plan & billing entry shows the current Stripe status: ${membershipSummaryText}`);
    const membershipDesktopGeometry=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="admin-membership-panel"]'),rail=document.querySelector('[data-testid="admin-account-action-rail"]'),box=panel?.getBoundingClientRect(),buttons=[...(panel?.querySelectorAll('button,select,textarea,summary')??[])].map(node=>{const rect=node.getBoundingClientRect();return{label:node.getAttribute('aria-label')||node.dataset.testid||node.textContent.trim().slice(0,32),left:rect.left,right:rect.right,width:rect.width,panelLeft:box?.left,panelRight:box?.right}});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,railWidth:rail?.getBoundingClientRect().width??0,panelWidth:box?.width??0,overflow:!!box&&buttons.some(rect=>rect.left<box.left-1||rect.right>box.right+1),offenders:buttons.filter(rect=>rect.left<(box?.left??0)-1||rect.right>(box?.right??0)+1),controls:buttons.length}})()`);
    assert.equal(membershipDesktopGeometry.scrollWidth<=membershipDesktopGeometry.width,true,`Expanded Membership does not create desktop page overflow: ${JSON.stringify(membershipDesktopGeometry)}`);
    assert.equal(membershipDesktopGeometry.overflow,false,`Membership controls stay inside the management rail: ${JSON.stringify(membershipDesktopGeometry)}`);
    await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"]').scrollTop=0`); await wait(50);
    const expandedMembershipScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-customer-membership-expanded-desktop.png", Buffer.from(expandedMembershipScreenshot.data, "base64"));
    await client.evaluate(`window.open=()=>({opener:null,location:{replace:url=>window.__billingUrl=url},close:()=>{}});document.querySelector('[aria-label="Open Stripe billing settings"]').click()`); await wait(100);
    assert.equal(await client.evaluate('window.__billingUrl'), 'https://billing.stripe.com/p/session/fixture', 'The unified Membership panel opens the selected account’s Stripe portal');
    assert.equal(await client.evaluate(`window.__mutationCalls.find(call=>call.ref==='checkout.adminBillingPortal')?.args.accountId`), 'account-jordan', 'Stripe portal opens for the selected account');
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-refresh"]').click()`); await wait(100);
    assert.equal(await client.evaluate(`window.__mutationCalls.find(call=>call.ref==='checkout.adminRefreshMembership')?.args.accountId`), 'account-jordan', 'Refresh retrieves Stripe status for the selected account');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"]')?.textContent ?? ''`), /Subscription refreshed · active/, 'The admin receives refresh feedback inside the unified membership flow');
    await client.evaluate(`document.querySelector('[data-testid="admin-account-section-billing"]').click()`); await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-invoices"]').click()`); await wait(80);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="membership-invoice-recovery"]').length`),1,'Invoice credit recovery has one home in Billing → Invoices');
    const recoverySummary = await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"] summary')?.innerText ?? ''`);
    assert.match(recoverySummary,/Subscription credit/,'The compact recovery tile distinguishes paid-plan credit recovery from the account wallet');
    const planCreditDesktop=await client.evaluate(`(()=>{const label=document.querySelector('[data-testid="membership-invoice-recovery"] summary .truncate.font-medium');return{text:label?.textContent.trim()??'',scrollWidth:label?.scrollWidth??0,clientWidth:label?.clientWidth??0}})()`);
    assert.equal(planCreditDesktop.text,'Subscription credit','The compact desktop rail identifies paid-plan credit recovery');
    assert(planCreditDesktop.scrollWidth<=planCreditDesktop.clientWidth,'The subscription-credit label is not truncated in the desktop rail');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"] summary')?.getAttribute('aria-label')`),'Subscription invoice credit recovery','Screen readers get the single purpose of the compact invoice tile');
    assert.match(recoverySummary,/1/,'The tile shows the number of items needing attention');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"] summary span[aria-label]')?.getAttribute('aria-label')`),'1 subscription credit invoice to review','The compact count keeps its full meaning for assistive technology');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"]')?.textContent ?? ''`),/Refund check|Refund reconciliation/,'Invoice credit recovery contains no rental-refund diagnostics');
    const recoveryGeometry = await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="admin-account-action-rail"]'),card=document.querySelector('[data-testid="membership-invoice-recovery"]'),button=card?.querySelector('button'),box=card?.getBoundingClientRect();return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,cardWidth:box?.width??0,buttonCount:card?.querySelectorAll('button').length??0,buttonText:button?.textContent.trim()??'',cardText:card?.innerText??'',rowLabel:card?.querySelector('article strong')?.textContent.trim()??'',panelScrollWidth:panel?.scrollWidth??0,clientWidth:panel?.clientWidth??0}})()`);
    assert(recoveryGeometry.scrollWidth<=recoveryGeometry.width&&recoveryGeometry.cardWidth>0,'Invoice recovery fits the desktop action rail');
    assert.equal(recoveryGeometry.buttonCount,1,'Each recoverable invoice has one clear action');
    assert.equal(recoveryGeometry.buttonText,'Retry subscription credit','The action identifies the paid-plan credit being retried');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-action-rail"] [data-testid="membership-credit-sync-in_synthetic"]').length`),1,'The plan-credit invoice exposes exactly one retry action path in the admin rail');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="membership-credit-sync-state-in_synthetic"]')?.textContent`),'Ready','The badge shows retry readiness separately from the single action');
    assert.match(recoveryGeometry.rowLabel,/^Paid invoice · /,'The recovery record is clearly a paid subscription invoice, not wallet credit');
    assert(recoveryGeometry.cardText.length<240,'Invoice recovery keeps its visible summary concise');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="membership-credit-reference-in_synthetic"]').length`),1,'Each plan-credit retry row has one invoice reference area, not a second reference card');
    assert.deepEqual(await client.evaluate(`(()=>{const content=document.querySelector('#customer-action-content');const duplicateLabels=['Refund check','Refund reconciliation','Refund collected claim','Check or retry this refund'];const refundControls=[...(content?.querySelectorAll('button,summary')??[])].filter(node=>duplicateLabels.includes(node.textContent.trim()));return{receiptLibraries:content?.querySelectorAll('[aria-label="Rental invoice library"]').length??0,refundControls:refundControls.length}})()`),{receiptLibraries:1,refundControls:0},'Receipts & settlements is a separate read-only rental record, with no duplicate card-claim refund controls');
    await client.evaluate(`document.querySelector('[data-testid="membership-credit-reference-in_synthetic"] summary').click()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="membership-credit-reference-in_synthetic"] code')?.textContent`),'in_synthetic','The compact reference disclosure exposes the exact invoice identifier for audit');
    await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"] summary').click()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"]').scrollIntoView({block:'center',behavior:'instant'})`); await wait(50);
    const recoveryDesktopImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-invoice-recovery-desktop.png',Buffer.from(recoveryDesktopImage.data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="membership-credit-sync-in_synthetic"]').click()`); await wait(120);
    assert.deepEqual(await client.evaluate(`(()=>{const inspect=window.__mutationCalls.find(call=>call.ref==='checkout.adminInspectMembershipInvoice'),retry=window.__mutationCalls.find(call=>call.ref==='checkout.adminRetryMembershipInvoice');return{inspect:inspect?{accountId:inspect.args.accountId,invoiceId:inspect.args.invoiceId}:null,retry:retry?{accountId:retry.args.accountId,invoiceId:retry.args.invoiceId}:null}})()`),{inspect:{accountId:'account-jordan',invoiceId:'in_synthetic'},retry:{accountId:'account-jordan',invoiceId:'in_synthetic'}},'Invoice credit recovery runs the real inspect-then-retry UI handlers for only the selected customer and invoice');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"]')?.textContent ?? ''`), /£49\.00 subscription credit restored/, 'The admin sees a concise, specific result from synthetic invoice-credit recovery');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-membership-plan"], [data-testid="admin-membership-refresh"], [data-testid="admin-billing-controls"]').length`),0,'Billing does not repeat membership or subscription controls');
    const recoveryNotice=await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"] [role="status"]')?.textContent ?? ''`);
    assert(recoveryNotice.length<40,'Invoice recovery feedback is short and specific');
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-payments"]').click()`); await wait(50);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="membership-invoice-recovery"]').length`),0,'The invoice recovery action disappears when leaving the Invoices view');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-payments"]')?.textContent`), 'Card claims', 'Billing opens on payment and claim records');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-membership-plan"]').length`),0,'Card claims has no duplicate subscription card');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-payments"]').length`),1,'Card claims renders one rental selector and saved-card panel');
    const billingText = await client.evaluate(`document.querySelector('[data-testid="admin-account-payments"]')?.textContent ?? ''`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-payments"]')?.textContent`), 'Card claims', 'The tab says which payment controls it contains');
    assert.doesNotMatch(billingText, /Trial|Credit sync|Refund check|Invoice checks/, "Card claims stays focused without duplicate subscription or diagnostic tiles");
    const rentalSelector = await client.evaluate(`(()=>{const option=document.querySelector('[aria-label="Rental for payment controls"]')?.options[1];return{text:option?.textContent??'',full:option?.title??''}})()`);
    assert(rentalSelector.text.length<=44&&rentalSelector.full.includes('Sony FX3 with 16–35mm GM Lens')&&rentalSelector.full.length>rentalSelector.text.length&&!rentalSelector.text.includes('…'), `The saved-card rental selector keeps a readable date and the full exact listing title: ${JSON.stringify(rentalSelector)}`);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-billing-tools"], [aria-label="Subscription credit sync"], [aria-label="Subscription refund reviews"]').length`),0,"Duplicate diagnostic tiles are not rendered");
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Open Stripe billing settings"]').length`),0,"The separate Billing tabs do not expose another Stripe subscription action");
    assert.equal(await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="admin-account-profile-sections"] button')).filter(button=>/membership|encore|subscription/i.test(button.textContent)).length`),0,"Membership and Stripe subscription controls share the single summary entry");
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-payments"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(50);const billingClaimsImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-billing-claims-desktop.png',Buffer.from(billingClaimsImage.data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:780,deviceScaleFactor:1,mobile:true});await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="admin-mobile-profile-tab"]')?.click()`);await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').click()`); await wait(100);
    const membershipPhoneGeometry=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="admin-membership-panel"]'),box=panel?.getBoundingClientRect(),controls=[...(panel?.querySelectorAll('button,select,textarea,summary')??[])].map(node=>{const rect=node.getBoundingClientRect();return{left:rect.left,right:rect.right,width:rect.width}});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,panelWidth:box?.width??0,overflow:!!box&&controls.some(rect=>rect.left<box.left-1||rect.right>box.right+1||rect.width>box.width+1),controls:controls.length}})()`);
    assert.equal(membershipPhoneGeometry.scrollWidth<=membershipPhoneGeometry.width,true,`Expanded Membership does not create phone-width overflow: ${JSON.stringify(membershipPhoneGeometry)}`);
    assert.equal(membershipPhoneGeometry.overflow,false,`Membership controls fit the phone profile rail: ${JSON.stringify(membershipPhoneGeometry)}`);
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-panel"]').scrollIntoView({block:'start',behavior:'instant'})`);await wait(50);
    const membershipPhoneImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-membership-expanded-phone.png',Buffer.from(membershipPhoneImage.data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-plan"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(50);
    const membershipPlanPhoneImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-membership-subscription-phone.png',Buffer.from(membershipPlanPhoneImage.data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').click()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="admin-account-section-billing"]').click()`); await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-invoices"]').click()`); await wait(100);
    await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"] summary').click()`); await wait(60);
    const planCreditPhone=await client.evaluate(`(()=>{const label=document.querySelector('[data-testid="membership-invoice-recovery"] summary .truncate.font-medium');return{text:label?.textContent.trim()??'',scrollWidth:label?.scrollWidth??0,clientWidth:label?.clientWidth??0}})()`);
    assert.equal(planCreditPhone.text,'Subscription credit','The compact phone rail identifies paid-plan credit recovery');
    assert(planCreditPhone.scrollWidth<=planCreditPhone.clientWidth,'The plan-credit label is not truncated at phone width');
    const recoveryPhoneGeometry=await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="membership-invoice-recovery"]'),box=card?.getBoundingClientRect();return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,cardWidth:box?.width??0,buttonCount:card?.querySelectorAll('button').length??0,textLength:card?.innerText.length??0}})()`);
    assert(recoveryPhoneGeometry.scrollWidth<=recoveryPhoneGeometry.width&&recoveryPhoneGeometry.cardWidth>0,`Expanded invoice recovery fits the phone viewport: ${JSON.stringify(recoveryPhoneGeometry)}`);
    assert.equal(recoveryPhoneGeometry.buttonCount,1,'The phone view keeps one retry action');
    assert(recoveryPhoneGeometry.textLength<260,'The phone invoice recovery copy stays concise');
    assert.deepEqual(await client.evaluate(`(()=>{const content=document.querySelector('#customer-action-content');return{subscriptionCreditPanels:content?.querySelectorAll('[data-testid="membership-invoice-recovery"]').length??0,rentalInvoiceLibraries:content?.querySelectorAll('[aria-label="Rental invoice library"]').length??0}})()`),{subscriptionCreditPanels:1,rentalInvoiceLibraries:1},'The phone invoice view keeps the two distinct invoice functions once each');
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-invoices"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(50);
    const billingPhoneImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-billing-invoices-phone.png',Buffer.from(billingPhoneImage.data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-credits"]').click()`); await wait(100);
    assert.deepEqual(await client.evaluate(`(()=>{const content=document.querySelector('#customer-action-content');return{creditPanels:content?.querySelectorAll('[aria-label="Account credit controls"]').length??0,creditHistories:content?.querySelectorAll('[aria-label="Credit history"]').length??0,subscriptionCreditPanels:content?.querySelectorAll('[data-testid="membership-invoice-recovery"]').length??0,rentalInvoiceLibraries:content?.querySelectorAll('[aria-label="Rental invoice library"]').length??0}})()`),{creditPanels:1,creditHistories:1,subscriptionCreditPanels:0,rentalInvoiceLibraries:0},'The phone Credits view shows one direct-balance panel and one ledger, without invoice actions');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Credit note"]')?.placeholder`),'Why this credit?','The phone credit form uses a short reason prompt that fits its narrow rail');
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-credits"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(50);
    const billingCreditsPhoneImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-billing-credits-phone.png',Buffer.from(billingCreditsPhoneImage.data,'base64'));
    for (const width of [320,390,768,1024,1280,1440]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});await wait(60);
      const workspaceNavVisible=await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-mobile-workspace-nav"]')).display!=='none'`);
      if(workspaceNavVisible){await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.trim()==='Profile')?.click()`);await wait(80);}
      const railReady=await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]');return!!rail&&getComputedStyle(rail).display!=='none'&&rail.getBoundingClientRect().width>0})()`);
      assert.equal(railReady,true,`The account-management rail is available at ${width}px`);
      await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="admin-account-section-billing"]');if(button?.getAttribute('aria-pressed')!=='true')button?.click()})()`);await wait(80);
      for (const view of ['payments','invoices','credits']) {
        await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="admin-billing-view-${view}"]');if(button?.getAttribute('aria-pressed')!=='true')button?.click()})()`);await wait(80);
        const layout=await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),nav=document.querySelector('[aria-label="Billing view"]'),content=document.querySelector('#customer-action-content'),railBox=rail?.getBoundingClientRect(),navBox=nav?.getBoundingClientRect(),contentBox=content?.getBoundingClientRect(),tabs=[...(nav?.querySelectorAll('button')??[])],children=[...(content?.children??[])].filter(node=>getComputedStyle(node).display!=='none'),inside=(rect,box)=>rect.left>=box.left-1&&rect.right<=box.right+1;return{width:innerWidth,pageWidth:document.documentElement.scrollWidth,railWidth:railBox?.width??0,navOverflow:!nav||nav.scrollWidth>nav.clientWidth+1||tabs.some(tab=>!inside(tab.getBoundingClientRect(),navBox)),contentOverflow:!content||content.scrollWidth>content.clientWidth+1||children.some(node=>!inside(node.getBoundingClientRect(),contentBox)),tabs:tabs.map(tab=>tab.textContent.trim()),panels:{claims:content?.querySelectorAll('[data-testid="admin-account-payments"]').length??0,recovery:content?.querySelectorAll('[data-testid="membership-invoice-recovery"]').length??0,receipts:content?.querySelectorAll('[aria-label="Rental invoice library"]').length??0,accountCredit:content?.querySelectorAll('[aria-label="Account credit controls"]').length??0,creditHistory:content?.querySelectorAll('[aria-label="Credit history"]').length??0},creditSubmit:content?.querySelectorAll('[data-testid="account-credit-submit"]').length??0}})()`);
        assert(layout.pageWidth<=width+1&&!layout.navOverflow&&!layout.contentOverflow,`Billing ${view} content stays inside the ${width}px account rail without clipped rows or tabs: ${JSON.stringify(layout)}`);
        assert.deepEqual(layout.tabs,['Card claims','Invoices','Credits'],`Billing tabs remain distinct and readable at ${width}px`);
        if(view==='payments')assert.deepEqual(layout.panels,{claims:1,recovery:0,receipts:0,accountCredit:0,creditHistory:0},`Refund/claim actions appear once, without invoice or credit duplicates at ${width}px`);
        if(view==='invoices')assert.deepEqual(layout.panels,{claims:0,recovery:1,receipts:1,accountCredit:0,creditHistory:0},`Subscription-credit recovery and rental receipts each appear once at ${width}px`);
        if(view==='credits'){
          assert.deepEqual(layout.panels,{claims:0,recovery:0,receipts:0,accountCredit:1,creditHistory:1},`Internal account credit is a single direct action with one ledger, separate from Stripe refunds at ${width}px`);
          assert.equal(layout.creditSubmit,1,`Account credit can be issued directly without a Stripe review action at ${width}px`);
        }
        if(view!=='payments'){
          await client.evaluate(`document.querySelector('#customer-action-content')?.scrollIntoView({block:'center',behavior:'instant'})`);await wait(30);
          const image=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync(`/tmp/dbc-account-billing-${view}-${width}.png`,Buffer.from(image.data,'base64'));
        }
      }
    }
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:780,deviceScaleFactor:1,mobile:true});await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="admin-mobile-profile-tab"]')?.click()`);await wait(80);
    assert.equal(await client.evaluate('document.documentElement.scrollWidth<=innerWidth'),true,'Membership and Billing tabs do not cause phone-width overflow');
    await client.evaluate(`(()=>{const button=[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(item=>item.textContent.trim()==='Profile');button?.focus();button?.click()})()`); await wait(60);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-accounts"]')?.getAttribute('data-mobile-pane')`),'profile','The renter profile is reachable as a dedicated phone view');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-profile-contact"]')?.getBoundingClientRect().width > 0`), true, 'The mobile Profile view keeps its renter identity and call control');
    const phoneProfileTop = await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),avatar=rail?.querySelector('[data-testid="admin-profile-avatar"]'),call=rail?.querySelector('[data-testid="admin-profile-call"]'),nav=document.querySelector('[data-testid="admin-mobile-workspace-nav"]'),header=rail?.querySelector('[data-testid="admin-profile-name"]')?.closest('header'),summary=rail?.querySelector('[data-testid="admin-account-summary"]');if(!rail||!avatar||!call||!nav||!header||!summary)return null;const r=rail.getBoundingClientRect(),a=avatar.getBoundingClientRect(),c=call.getBoundingClientRect(),n=nav.getBoundingClientRect(),h=header.getBoundingClientRect(),s=summary.getBoundingClientRect();return{scrollTop:rail.scrollTop,windowScrollY:window.scrollY,railTop:r.top,avatarTop:a.top,avatarBottom:a.bottom,avatarHeight:a.height,callTop:c.top,callBottom:c.bottom,navBottom:n.bottom,headerTop:h.top,headerBottom:h.bottom,summaryTop:s.top,headerDisplay:getComputedStyle(header).display,headerPadding:getComputedStyle(header).padding,summaryMargin:getComputedStyle(summary).margin,headerOrder:getComputedStyle(header).order}})()`);
    assert(phoneProfileTop && phoneProfileTop.scrollTop === 0 && phoneProfileTop.avatarHeight === 40 && phoneProfileTop.headerBottom >= phoneProfileTop.avatarBottom && phoneProfileTop.summaryTop >= phoneProfileTop.headerBottom && phoneProfileTop.avatarTop >= phoneProfileTop.navBottom - 1 && phoneProfileTop.callTop >= phoneProfileTop.navBottom - 1, `Opening the phone profile resets the rail to show the renter identity and call control: ${JSON.stringify(phoneProfileTop)}`);
    fs.writeFileSync('/tmp/dbc-profile-identity-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="admin-account-section-overview"]').click()`); await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"]')?.textContent.includes('Stripe billing settings opened in a new tab.')`),false,'Billing feedback is cleared when the admin opens a different profile section');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Account details"] a[href^="tel:"]')`),null,'The contact details do not repeat the direct-call action from the profile header');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-profile-call"]')?.getAttribute('href')`),'tel:+447700900123','The profile keeps one direct-call action beside the renter identity');
    await client.evaluate(`document.querySelector('[aria-label="Account details"] button').click()`); await wait(50);
    const profileEditMobile=await client.evaluate(`(()=>{const section=document.querySelector('[aria-label="Account details"]'),form=section?.querySelector('form'),box=form?.getBoundingClientRect(),fields=[...(form?.querySelectorAll('input,textarea,button')??[])].map(field=>{const rect=field.getBoundingClientRect();return{left:rect.left,right:rect.right}});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,overflow:!!box&&fields.some(rect=>rect.left<box.left-1||rect.right>box.right+1),fields:fields.length}})()`);
    assert.equal(profileEditMobile.scrollWidth<=profileEditMobile.width,true,'The account edit card does not create mobile horizontal overflow');
    assert.equal(profileEditMobile.overflow,false,'Profile fields and actions stay within the mobile account panel');
    const profileEditMobileImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-account-details-edit-mobile.png',Buffer.from(profileEditMobileImage.data,'base64'));
    await client.evaluate(`document.querySelector('[aria-label="Account details"] form button[type="button"]').click()`); await wait(40);
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false});await wait(80);
    await client.evaluate(`window.__details['account-jordan'].membershipStatus='canceled'`);
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').click()`); await wait(50);
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-account-level]").length'), 1, "Membership controls open together");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-level"] option[value="automatic"]')?.textContent.trim()`), 'Use paid plan', 'The automatic rental tier is explicitly tied to the paid subscription');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-level-help"]')?.textContent`), 'Changes rental access and booking discounts only. Subscription charges and card holds stay the same.', 'The account access editor explains the rental benefits and Stripe/security scope');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-membership-plan"]').length`),1,'Subscription status is in the unified Membership panel');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-membership-plan"]')?.textContent ?? ''`), /Canceled/, 'Expanded Membership does not duplicate the canceled status chip');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]')?.getAttribute('aria-label')?.includes('Canceled')`), true, 'The compact Membership summary reports current provider status');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary-value"]')?.textContent ?? ''`), /Canceled/, 'Provider status stays separate from the rental-tier and Encore values');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-subscription-summary"]').length`), 1, 'The existing membership entry owns the only subscription status chip');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-subscription-summary"]')?.textContent`), 'Canceled', 'The compact subscription status updates when the provider state changes');
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-account-encore-level]").length'), 1, "Encore selection remains alongside subscription controls in Membership");
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-membership-summary"]').length`), 1, 'Membership and Encore controls have one clear entry point');
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').click()`); await wait(50);
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-account-level]").length'), 0, "The membership panel collapses cleanly");
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').click()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="admin-account-encore-level"]').focus()`);
    assert.equal(await client.evaluate(`document.activeElement?.getAttribute('data-testid')`), 'admin-account-encore-level', 'The Encore level remains directly editable in its expanded panel');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-level"]').length`), 1, 'Access panel controls do not duplicate');
    await wait(500);
    assert.equal(await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]').getBoundingClientRect(),close=document.querySelector('[aria-label="Close membership controls"]').getBoundingClientRect();return close.top>=rail.top&&close.bottom<=rail.bottom})()`), true, 'Close remains visible while the controls scroll');
    await client.evaluate(`document.querySelector('[aria-label="Close membership controls"]').click()`); await wait(50);
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-account-level]").length'), 0, 'The expanded controls can be closed without scrolling back to the summary');
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').click()`); await wait(50);
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-account-access-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Fixture check');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await wait(50);
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-account-save-access]").length'), 1, "Both membership selectors use one permission-checked save control");
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-account-level"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'pro');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(50);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-account-encore-level"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'2');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="admin-account-save-access"]').click()`); await wait(80);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.find(item=>item.ref==='accountAdmin.setRentalAccess');return call?{accountId:call.args.accountId,level:call.args.level,expectedLevel:call.args.expectedLevel,encoreLevel:call.args.encoreLevel,expectedEncoreLevel:call.args.expectedEncoreLevel,reason:call.args.reason}:null})()`),{accountId:'account-jordan',level:'pro',expectedLevel:'automatic',encoreLevel:2,expectedEncoreLevel:3,reason:'Fixture check'},'Both membership values reach one atomic, permission-checked mutation with stale-value guards and an audit reason');
    assert.equal(await client.evaluate(`window.__mutationCalls.find(item=>item.ref==='accountAdmin.setRentalAccess')?.args.expectedRevision`),7,'Access saves carry the selected account’s reviewed revision');
    assert.equal(await client.evaluate(`[...document.querySelectorAll('[role="status"]')].filter(element=>element.textContent==='Rental tier and Encore saved.').length`),1,'The access result is shown once, without a duplicate status');
    await client.evaluate(`(()=>{const button=[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support'));if(!button)throw Error('Account support conversation tab is missing');if(button.getAttribute('aria-pressed')!=='true')button.click()})()`); await wait(80);
    await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="admin-account-section-rentals"]');if(button.getAttribute('aria-pressed')!=='true')button.click()})()`); await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-history"]').click()`); await wait(50);
    const rentalTabsDesktop=await client.evaluate(`(()=>{const nav=document.querySelector('[aria-label="Rental view"]'),buttons=[...nav.querySelectorAll('button')];return{columns:getComputedStyle(nav).gridTemplateColumns.split(' ').length,heights:buttons.map(button=>button.getBoundingClientRect().height)}})()`);
    assert(rentalTabsDesktop.columns===2&&rentalTabsDesktop.heights.every(height=>height>=44),`Desktop rental tabs use available space with accessible targets: ${JSON.stringify(rentalTabsDesktop)}`);
    await client.evaluate(`document.querySelector('[aria-label="Rental view"]').scrollIntoView({block:'center'})`);await wait(40);fs.writeFileSync('/tmp/dbc-admin-rental-tabs-desktop.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert.equal(await client.evaluate(`document.querySelectorAll('#customer-action-content h3').length`),1,'The Rentals section shows one history panel before Manage rental is selected');
    await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-actions"]').click()`); await wait(50);
    await wait(100);
    const initialRentalChoice=await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]'),support=[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support')),rentals=document.querySelector('[data-testid="admin-account-section-rentals"]'),content=document.querySelector('#customer-action-content');return{value:select?.value??null,options:[...(select?.options??[])].map(option=>option.value),supportPressed:support?.getAttribute('aria-pressed')??null,supportTabs:document.querySelectorAll('[aria-label="Customer conversations"] button').length,rentalsPressed:rentals?.getAttribute('aria-pressed')??null,rentalsDisabled:rentals?.disabled??null,contentHidden:content?.hidden??null,selectedCustomer:document.querySelector('[data-testid="admin-account-row"][aria-current="true"]')?.textContent.trim()??null,railText:document.querySelector('[data-testid="admin-account-action-rail"]')?.innerText.slice(-500)??null,errors:window.__errors}})()`);
    assert.deepEqual({value:initialRentalChoice.value,options:initialRentalChoice.options,supportPressed:initialRentalChoice.supportPressed},{value:'booking-legacy',options:['booking-camera','booking-lens','booking-review','booking-legacy'],supportPressed:'true'},`The contextual Manage rental action retains its exact selection while every account rental remains selectable and support chat stays selected: ${JSON.stringify(initialRentalChoice)}`);
    assert.equal(initialRentalChoice.rentalsPressed,'true','The Rentals section is selected while its Manage rental control is in use');
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-managed-rental-select"]')?.value`),'booking-legacy','Manage rental switches independently to the chatless legacy booking');
    await client.evaluate(`history.replaceState(null,'','/?visual=1&extension-dedupe=1')`);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(60);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(100);
    const extensionHistoryDeduplication=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Review customer requests"]'),rows=[...(panel?.querySelectorAll('article')??[])];return{count:rows.length,headings:rows.map(row=>row.querySelector('h4')?.textContent),text:panel?.textContent??'',pendingLabel:panel?.querySelector('header span')?.textContent??'',extensionStatus:document.querySelector('[data-testid="extension-request-status"]')?.textContent??''}})()`);
    assert.equal(extensionHistoryDeduplication.count,3,`The current exact extension is filtered while older extension, date, and cancellation records remain: ${JSON.stringify(extensionHistoryDeduplication)}`);
    assert.deepEqual(extensionHistoryDeduplication.headings,['Extension','Date change','Cancellation'],'Only the duplicate current extension is removed; older request kinds remain in order');
    assert.doesNotMatch(extensionHistoryDeduplication.text,/Current extension should appear only once/,'The current extension request is absent from the legacy history list');
    assert.equal(extensionHistoryDeduplication.pendingLabel,'','The hidden current extension does not leave a duplicate pending-review count in customer history');
    assert.match(extensionHistoryDeduplication.text,/Older extension from November remains in history/,'An older extension remains accessible');
    assert.match(extensionHistoryDeduplication.text,/Older date change remains in history/,'An older date request remains accessible');
    assert.match(extensionHistoryDeduplication.text,/Older cancellation remains in history/,'An older cancellation request remains accessible');
    assert.match(extensionHistoryDeduplication.extensionStatus,/Awaiting team approval/,'The current extension remains visible in its dedicated live panel');
    assert.doesNotMatch(extensionHistoryDeduplication.text,/use the live extension panel/,'The older extension card avoids repeating the live-panel instruction');
    const wideRailOverflow=await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),profileBody=rail?.querySelector('#customer-action-content'),bounds=profileBody?.getBoundingClientRect();return{railWidth:rail?.clientWidth,railScrollWidth:rail?.scrollWidth,bodyWidth:profileBody?.clientWidth,bodyScrollWidth:profileBody?.scrollWidth,documentWidth:document.documentElement.clientWidth,documentScrollWidth:document.documentElement.scrollWidth,overflow:[...(profileBody?.querySelectorAll('*')??[])].map(el=>{const r=el.getBoundingClientRect();return{tag:el.tagName,testid:el.getAttribute('data-testid'),className:typeof el.className==='string'?el.className.slice(0,80):'',left:r.left,right:r.right,width:r.width,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth}}).filter(el=>el.right>bounds.right+1||el.scrollWidth>el.clientWidth+1).slice(0,10)}})()`);
    assert(wideRailOverflow.railScrollWidth<=wideRailOverflow.railWidth+1&&wideRailOverflow.bodyScrollWidth<=wideRailOverflow.bodyWidth+1&&wideRailOverflow.documentScrollWidth<=wideRailOverflow.documentWidth+1,`The 1500px profile rail and page have no horizontal overflow: ${JSON.stringify(wideRailOverflow)}`);
    fs.writeFileSync('/tmp/dbc-customer-extension-dedupe.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`document.querySelector('[aria-label="Review customer requests"]')?.scrollIntoView({block:'center',behavior:'instant'})`); await wait(50);
    fs.writeFileSync('/tmp/dbc-customer-extension-history.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true}); await wait(80);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Profile'))?.click()`); await wait(60);
    const mobileRailOverflow=await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),profileBody=rail?.querySelector('#customer-action-content');return{railWidth:rail?.clientWidth,railScrollWidth:rail?.scrollWidth,bodyWidth:profileBody?.clientWidth,bodyScrollWidth:profileBody?.scrollWidth,documentWidth:document.documentElement.clientWidth,documentScrollWidth:document.documentElement.scrollWidth}})()`);
    assert(mobileRailOverflow.railScrollWidth<=mobileRailOverflow.railWidth+1&&mobileRailOverflow.bodyScrollWidth<=mobileRailOverflow.bodyWidth+1&&mobileRailOverflow.documentScrollWidth<=mobileRailOverflow.documentWidth+1,`The 390px profile rail and page have no horizontal overflow: ${JSON.stringify(mobileRailOverflow)}`);
    fs.writeFileSync('/tmp/dbc-customer-extension-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false}); await wait(80);
    await client.evaluate(`history.replaceState(null,'','/?visual=1')`);
    assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='rentalOperations.details'&&call.args.bookingId==='booking-legacy')`),true,'Rental order tools load authoritative details for the selected legacy booking');
    assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='rentalExtensions.state'&&call.args.bookingId==='booking-legacy'&&call.args.admin)`),true,'The extension review child loads the selected legacy booking state');
    assert.deepEqual(await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),panels=[...document.querySelectorAll('[data-testid="rental-extension-panel"]')];return{count:panels.length,inActionRail:panels[0]?.closest('[data-testid="admin-account-action-rail"]')===rail,label:panels[0]?.getAttribute('aria-label')}})()`),{count:1,inActionRail:true,label:'Extension requests'},'The selected rental’s admin extension decisions appear once in the AccountAdmin Rental actions rail');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=owner-rental-tools]")'), true, `Selected rental actions open in the account rail: ${JSON.stringify(await client.evaluate('window.__errors'))}`);
    const rentalActionGroups=await client.evaluate(`(()=>{const labels=[...document.querySelectorAll('[data-testid^="rental-action-group-"]')].map(group=>group.querySelector('summary')?.innerText.replace(/[＋+]/g,'').replace(/\\s+/g,' ').trim());return{status:window.__lastRentalDetails?.status,labels}})()`);
    assert.deepEqual(rentalActionGroups.labels,['↗ Items & dates','↔ Pickup & return',...(rentalActionGroups.status==='active'?[]:['× Cancel rental']),'£ Adjust rental payment'],'Cancellation remains distinct from the shared refund/price-change entrypoint');
    const equipmentChangeActions = await client.evaluate(`(()=>{const tools=document.querySelector('[data-testid="owner-rental-tools"]');return{legacyRemove:!![...(tools?.querySelectorAll('button')??[])].find(button=>button.textContent.trim()==='Remove items'),atomicChange:!!tools?.querySelector('[data-testid="admin-equipment-change"]')}})()`);
    assert.deepEqual(equipmentChangeActions,{legacyRemove:false,atomicChange:true},'Item changes use the quote-and-renter-approval path instead of the unpriced legacy removal control');
    await client.evaluate(`document.querySelector('[data-testid="extension-review"]').click()`); await wait(40);
    await client.evaluate(`(()=>{const set=(selector,value,proto)=>{const field=document.querySelector(selector);Object.getOwnPropertyDescriptor(proto,'value').set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));};const select=document.querySelector('[data-testid="extension-approved-time"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'17:00');select.dispatchEvent(new Event('change',{bubbles:true}));set('[data-testid="extension-decision-reason"]','Fixture approve reason',HTMLInputElement.prototype);})()`); await wait(40);
    await client.evaluate(`document.querySelector('[data-testid="extension-approve"]').click()`); await wait(100);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.find(item=>item.ref==='rentalExtensionPayments.approve');return call?{requestId:call.args.requestId,reason:call.args.reason,approvedReturnTime:call.args.approvedReturnTime}:null})()`),{requestId:'extension-legacy',reason:'Fixture approve reason',approvedReturnTime:'17:00'},'Approving a chatless rental extension calls the payment-link action for that rental request');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]')?.textContent??''`),/check the extension status for confirmation or payment details/i,'The approval result does not assume payment or application succeeded');
    await client.evaluate(`document.querySelector('[data-testid="rental-action-group-payment"] summary')?.click()`);
    await client.evaluate(`document.querySelector('[data-testid="owner-rental-tools"] [data-testid="rental-action-refund"]')?.click()`); await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="refund-item-choice"] option[value="0"]')?.disabled`),false,'A swapped item with a verified two-payment ledger is selectable');
    await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="refund-item-choice"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(field,'0');field.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="owner-rental-tools"] form')?.scrollIntoView({block:'center',behavior:'instant'})`); await wait(80);
    fs.writeFileSync('/tmp/dbc-admin-rental-refund-form.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true}); await wait(80);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Profile'))?.click()`); await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="owner-rental-tools"] form')?.scrollIntoView({block:'center',behavior:'instant'})`); await wait(80);
    fs.writeFileSync('/tmp/dbc-admin-rental-refund-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false}); await wait(80);
    await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="refund-item-choice"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(field,'');field.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(50);
    await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="owner-rental-tools"] form');for(const [selector,value] of [['input[type=number]','15'],['textarea','Fixture refund reason']]){const input=form.querySelector(selector);Object.getOwnPropertyDescriptor(input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));}})()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="owner-rental-tools"] form').requestSubmit()`);
    await waitForBrowserState(
      () => client.evaluate(`!!document.querySelector('[data-testid="admin-rental-refund-review"]')`),
      Boolean,
      'the itemized rental refund review before confirmation',
    );
    await client.evaluate(`document.querySelector('[data-testid="confirm-rental-refund"]').click()`);
    const refundSubmission = await waitForBrowserState(
      () => client.evaluate(`(()=>{const calls=window.__mutationCalls;const registration=calls.find(item=>item.ref==='checkout.registerRentalRefund');const refund=calls.find(item=>item.ref==='checkout.refundRental');const link=document.querySelector('[data-testid=owner-rental-tools] [aria-label="Review rental refund in Stripe"]');const form=document.querySelector('[data-testid="owner-rental-tools"] form');return{registrationRequestId:registration?.args.requestId??null,refund:refund?{bookingId:refund.args.bookingId,amountPence:refund.args.amountPence,reason:refund.args.reason,requestId:refund.args.requestId}:null,approvalLink:link?{text:link.textContent,href:link.href}:null,formValid:form?.checkValidity()??null,validationMessage:form?.querySelector(':invalid')?.validationMessage??null}})()`),
      state => !!state.registrationRequestId && !!state.refund && !!state.approvalLink,
      'the registered rental refund and Stripe approval link',
    );
    assert.deepEqual({bookingId:refundSubmission.refund.bookingId,amountPence:refundSubmission.refund.amountPence,reason:refundSubmission.refund.reason},{bookingId:'booking-legacy',amountPence:1500,reason:'Fixture refund reason'},'Refund controls target the selected rental with the confirmed amount and reason');
    assert.equal(refundSubmission.refund.requestId,refundSubmission.registrationRequestId,'Refund registration and execution reuse the same idempotency request');
    assert.deepEqual(refundSubmission.approvalLink,{text:'Review refund in Stripe',href:'https://dashboard.stripe.com/settings/approvals/requests/apreq_synthetic'},'A Stripe-required refund approval link is shown immediately and uses the provider dashboard URL');
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(80);
    const selectedRentalImages=await client.evaluate(`(()=>{const strip=document.querySelector('[data-testid="owner-rental-tools"] [aria-label="Booked equipment images"]');return{alts:[...(strip?.querySelectorAll('img')??[])].map(image=>image.alt),sources:[...(strip?.querySelectorAll('img')??[])].map(image=>image.getAttribute('src')),quantity:strip?.textContent??''}})()`);
    assert.deepEqual(selectedRentalImages.alts,['Sony FX3 with 16–35mm GM Lens','Sony 24–70mm GM + variable ND'],'The selected booking shows a distinct real listing photo and accessible title for each booked item');
    assert.deepEqual(selectedRentalImages.sources,[cameraListingPhoto,lensListingPhoto],'Each selected-booking thumbnail uses the catalog image URL for that exact listing');
    assert.match(selectedRentalImages.quantity,/×2/,'The multi-quantity lens line keeps its booked quantity badge');
    await client.evaluate(`document.querySelector('[aria-label="Booked equipment images"]')?.scrollIntoView({block:'center',inline:'nearest'})`); await wait(80);
    fs.writeFileSync('/tmp/dbc-admin-selected-rental-images.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="owner-rental-tools"] [aria-label="Review rental refund in Stripe"]')?.getAttribute('href')`),'https://dashboard.stripe.com/settings/approvals/requests/apreq_synthetic','The pending refund still exposes its saved Stripe approval link after reopening the rental');
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(80);
    await client.evaluate(`document.querySelector('[data-testid="extension-review"]').click()`); await wait(40);
    await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="extension-decision-reason"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'Fixture decline reason');field.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(40);
    await client.evaluate(`document.querySelector('[data-testid="extension-decline"]').click()`); await wait(80);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.find(item=>item.ref==='rentalExtensions.decline');return call?{requestId:call.args.requestId,reason:call.args.reason}:null})()`),{requestId:'extension-camera',reason:'Fixture decline reason'},'Declining the switched rental calls the decline mutation for that rental request');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-extension-panel"]')?.textContent??''`),/Request declined/i,'The extension panel reports the synthetic decline result');
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-review');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Delivery quote"]')?.querySelectorAll('button').length??0`),0,'A pending, Didit-review booking exposes no delivery-quote action');
    assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='rentalDeliveryState.adminQuote'&&call.args.bookingId==='booking-review'&&call.args.token==='synthetic-admin')`),true,'The mounted delivery panel checks quote state for the selected booking under the admin session');
    await client.evaluate(`(()=>{window.__deliveryUnverified=true;const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(80);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(100);
    assert.equal(await client.evaluate(`([...document.querySelector('[aria-label="Delivery quote"]')?.querySelectorAll('button')??[]].some(button=>/quote delivery/i.test(button.textContent)))`),false,'A confirmed booking without a passing Didit status cannot open quote delivery');
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Delivery quote"]')?.textContent??''`),/Quote unavailable while verification/i,'The blocked control explains the required verification gate in concise copy');
    await client.evaluate(`(()=>{window.__deliveryUnverified=false;const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(80);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(100);
    const deliveryPanelVisible=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Delivery quote"]');return{panel:!!panel,openButton:[...(panel?.querySelectorAll('button')??[])].some(button=>/quote delivery/i.test(button.textContent)),handoverSummary:document.querySelector('[data-testid="admin-handover-summary"]')?.textContent??''}})()`);
    assert(deliveryPanelVisible.panel&&deliveryPanelVisible.openButton,`A confirmed pickup rental with verified documents can open the delivery quote panel: ${JSON.stringify(deliveryPanelVisible)}`);
    assert.match(deliveryPanelVisible.handoverSummary,/In-person collection/,'The booking remains an in-person collection rental before a delivery quote is accepted and paid');
    await client.evaluate(`([...document.querySelector('[aria-label="Delivery quote"]').querySelectorAll('button')].find(button=>/quote delivery/i.test(button.textContent))).click()`); await wait(50);
    const defaultDeliveryLeg=await client.evaluate(`document.querySelector('[aria-label="Delivery quote"] input[name="delivery-leg-booking-camera"][value="round_trip"]')?.checked`);
    assert.equal(defaultDeliveryLeg,true,'The delivery quote opens with the checkout-equivalent two-way option selected by default');
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Delivery quote"] textarea')`),true,'The eligible delivery editor is open before quote state changes');
    await client.evaluate(`(()=>{window.__deliveryQuotes=[{_id:'delivery-quote-arrived-while-editing',bookingId:'booking-camera',deliveryLegs:'one_way',amountPence:8750,status:'awaiting_acceptance'}];document.querySelector('[aria-label="Delivery quote"] input[value="one_way"]').click()})()`); await wait(100);
    const quoteArrivalTransition=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Delivery quote"]'),buttons=[...(panel?.querySelectorAll('button')??[])],projection=window.__lastRentalDetails??{};return{active:panel?.textContent.includes('Awaiting renter acceptance')??false,hasProjectionId:Object.prototype.hasOwnProperty.call(projection,'activeDeliveryQuoteId'),editorOpen:!!panel?.querySelector('textarea,fieldset input'),canStartAnother:buttons.some(button=>/quote delivery/i.test(button.textContent)),closeOnly:buttons.length===1&&/^cancel delivery quote$/i.test(buttons[0].textContent.trim())}})()`);
    assert.deepEqual(quoteArrivalTransition,{active:true,hasProjectionId:false,editorOpen:false,canStartAnother:false,closeOnly:true},`An awaiting quote arriving during an open editor closes it, even before the booking projection gains an active quote ID: ${JSON.stringify(quoteArrivalTransition)}`);
    await client.evaluate(`(()=>{window.__deliveryQuotes=[{_id:'delivery-recovery-fixture',bookingId:'booking-camera',deliveryLegs:'one_way',amountPence:8750,status:'creating_checkout',recoveryNeeded:true}];const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(80);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('[aria-label="Delivery quote"]')?.scrollIntoView({block:'center'});})()`); await wait(100);
    assert.equal(await client.evaluate(`!![...document.querySelector('[aria-label="Delivery quote"]').querySelectorAll('button')].find(button=>button.textContent.includes('Check and update delivery payment'))`),true,'Unbound delivery payment exposes the admin-only recovery action');
    await client.evaluate(`([...document.querySelector('[aria-label="Delivery quote"]').querySelectorAll('button')].find(button=>button.textContent.includes('Check and update delivery payment'))).click()`); await wait(80);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.find(item=>item.ref==='rentalDelivery.recoverQuotePayment');return call?{id:call.args.id,token:call.args.token}:null})()`),{id:'delivery-recovery-fixture',token:'synthetic-admin'},'Recovery checks the selected quote under the admin session');
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Delivery quote"]').innerText`),/Delivery payment needs review\. Check this rental and Stripe\./i,'Ambiguous payment evidence requires review without asserting an unverified credit balance');
    await client.evaluate(`document.querySelector('[aria-label="Delivery quote"]').scrollIntoView({block:'center'})`); await wait(50);fs.writeFileSync('/tmp/dbc-delivery-recovery-admin-desktop.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:true});await wait(100);await client.evaluate(`document.querySelector('[aria-label="Delivery quote"]').scrollIntoView({block:'center'})`);await wait(60);
    const recoveryMobile=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Delivery quote"]'),button=[...panel.querySelectorAll('button')].find(item=>item.textContent.includes('Check and update delivery payment')),rect=panel.getBoundingClientRect();return{documentWidth:document.documentElement.scrollWidth,viewport:innerWidth,left:rect.left,right:rect.right,button:!!button,notice:panel.innerText.includes('Delivery payment needs review. Check this rental and Stripe.')}})()`);
    assert(recoveryMobile.documentWidth<=recoveryMobile.viewport&&recoveryMobile.left>=0&&recoveryMobile.right<=recoveryMobile.viewport&&recoveryMobile.button&&recoveryMobile.notice,JSON.stringify(recoveryMobile));fs.writeFileSync('/tmp/dbc-delivery-recovery-admin-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false});await wait(100);
    await client.evaluate(`(()=>{window.__additionRecovery=true;const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(80);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(100);
    await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-addition-recovery"]');card.scrollIntoView({block:'center'});card.querySelector('button').click();})()`);await wait(80);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.find(item=>item.ref==='rentalAdditions.recoverPayment');return call?{id:call.args.id,token:call.args.token}:null})()`),{id:'addition-recovery-fixture',token:'synthetic-admin'},'Addition recovery is scoped to the selected addition and admin');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="rental-addition-recovery"]').innerText`),/checks Stripe and adds the item if payment is confirmed/is);
    assert.equal(await client.evaluate(`([...document.querySelectorAll('[role="status"]')].find(node=>node.textContent.includes('Payment or proposal needs review'))?.className??'').includes('text-amber-100')`),true,'Ambiguous addition recovery is an amber warning, not a success status');
    await client.evaluate(`document.querySelector('[data-testid="rental-addition-recovery"]').scrollIntoView({block:'center'})`);await wait(50);fs.writeFileSync('/tmp/dbc-addition-recovery-admin-desktop.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:360,height:800,deviceScaleFactor:1,mobile:true});await wait(100);await client.evaluate(`document.querySelector('[data-testid="rental-addition-recovery"]').scrollIntoView({block:'center'})`);await wait(60);
    const additionRecoveryMobile=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="rental-addition-recovery"]'),rect=panel.getBoundingClientRect();return{left:rect.left,right:rect.right,viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,text:panel.innerText}})()`);
    assert(additionRecoveryMobile.left>=0&&additionRecoveryMobile.right<=additionRecoveryMobile.viewport&&additionRecoveryMobile.documentWidth<=additionRecoveryMobile.viewport&&/Check payment and update item/.test(additionRecoveryMobile.text)&&/adds the item if payment is confirmed/.test(additionRecoveryMobile.text),JSON.stringify(additionRecoveryMobile));fs.writeFileSync('/tmp/dbc-addition-recovery-admin-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false});await wait(100);await client.evaluate(`window.__additionRecovery=false`);
    if(process.env.DBC_DELIVERY_RECOVERY_VISUAL_ONLY === '1') { console.log('PASS delivery recovery admin control: desktop and mobile layout, action, and ambiguity copy.'); return; }
    await client.evaluate(`(()=>{window.__deliveryQuotes=[];const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}))})()`); await wait(80);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}))})()`); await wait(100);
    await client.evaluate(`([...document.querySelector('[aria-label="Delivery quote"]').querySelectorAll('button')].find(button=>/quote delivery/i.test(button.textContent))).click()`); await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Delivery quote"] textarea')`),true,'Clearing the synthetic quote and returning to the eligible rental allows a fresh quote editor');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Delivery quote"] input[name="delivery-leg-booking-camera"][value="round_trip"]')?.checked`),true,'A fresh editor resets its quote legs to the default round trip');
    await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Delivery quote"]'),address=panel.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(address,'14 Example Street, London, SW1A 1AA');address.dispatchEvent(new Event('input',{bubbles:true}));const oneWay=panel.querySelector('input[value="one_way"]');oneWay.click();})()`); await wait(40);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Delivery quote"] input[name="delivery-leg-booking-camera"][value="one_way"]')?.checked`),true,'The admin can choose the distinct one-way delivery leg');
    await client.evaluate(`document.querySelector('[aria-label="Delivery quote"]').scrollIntoView({block:'center',behavior:'instant'})`); await wait(60);
    const deliveryQuoteDesktop=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Delivery quote"]'),box=panel?.getBoundingClientRect(),controls=[...(panel?.querySelectorAll('textarea,input,button')??[])].map(element=>{const rect=element.getBoundingClientRect();return{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,visible:rect.width>0&&rect.height>0}});return{width:box?.width,scrollWidth:panel?.scrollWidth,clientWidth:panel?.clientWidth,controlOverflow:!!box&&controls.some(rect=>rect.visible&&(rect.left<box.left-1||rect.right>box.right+1)),submitVisible:controls.some(rect=>rect.visible&&rect.bottom>box.top&&rect.top<box.bottom)}})()`);
    assert(deliveryQuoteDesktop.width>0&&deliveryQuoteDesktop.scrollWidth<=deliveryQuoteDesktop.clientWidth+1&&!deliveryQuoteDesktop.controlOverflow&&deliveryQuoteDesktop.submitVisible,`The expanded desktop quote form fits its panel without clipped controls: ${JSON.stringify(deliveryQuoteDesktop)}`);
    const deliveryQuoteDesktopScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-delivery-quote-expanded-desktop.png',Buffer.from(deliveryQuoteDesktopScreenshot.data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true}); await wait(100);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Profile'))?.click()`); await wait(100);
    await client.evaluate(`document.querySelector('[aria-label="Delivery quote"]').scrollIntoView({block:'center',behavior:'instant'})`); await wait(80);
    const deliveryQuotePhone=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Delivery quote"]'),box=panel?.getBoundingClientRect(),style=panel&&getComputedStyle(panel),controls=[...(panel?.querySelectorAll('textarea,input,button')??[])].map(element=>{const rect=element.getBoundingClientRect();return{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,visible:rect.width>0&&rect.height>0}});return{viewport:innerWidth,pageWidth:document.documentElement.scrollWidth,panelVisible:!!box&&style.display!=='none'&&box.width>0,panelWidth:box?.width,scrollWidth:panel?.scrollWidth,clientWidth:panel?.clientWidth,controlOverflow:!!box&&controls.some(rect=>rect.visible&&(rect.left<box.left-1||rect.right>box.right+1)),visibleControls:controls.filter(rect=>rect.visible).length}})()`);
    assert(deliveryQuotePhone.panelVisible&&deliveryQuotePhone.panelWidth<=deliveryQuotePhone.viewport&&deliveryQuotePhone.pageWidth<=deliveryQuotePhone.viewport+1&&deliveryQuotePhone.scrollWidth<=deliveryQuotePhone.clientWidth+1&&!deliveryQuotePhone.controlOverflow&&deliveryQuotePhone.visibleControls>=4,`The expanded phone quote form remains visible, unsqueezed and horizontally contained: ${JSON.stringify(deliveryQuotePhone)}`);
    const deliveryQuotePhoneScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-delivery-quote-expanded-phone.png',Buffer.from(deliveryQuotePhoneScreenshot.data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false}); await wait(80);
    const mutationCountBeforeDelivery=await client.evaluate(`window.__mutationCalls.length`);
    await client.evaluate(`([...document.querySelector('[aria-label="Delivery quote"]').querySelectorAll('button')].find(button=>/send quote|calculate/i.test(button.textContent))).click()`); await wait(120);
    const oneWayDeliveryCall=await client.evaluate(`window.__mutationCalls.slice(${mutationCountBeforeDelivery}).find(call=>call.ref==='rentalDelivery.createQuote')??null`);
    assert(oneWayDeliveryCall,`Sending an admin delivery quote calls the real quote action: ${JSON.stringify(await client.evaluate('window.__errors'))}`);
    assert.deepEqual({token:oneWayDeliveryCall.args.token,bookingId:oneWayDeliveryCall.args.bookingId,deliveryLegs:oneWayDeliveryCall.args.deliveryLegs,deliveryAddress:oneWayDeliveryCall.args.deliveryAddress},{token:'synthetic-admin',bookingId:'booking-camera',deliveryLegs:'one_way',deliveryAddress:'14 Example Street, London, SW1A 1AA'},'The one-way quote submits the selected rental, exact delivery legs, address and admin session');
    assert.match(oneWayDeliveryCall.args.requestId,/^[0-9a-f-]{36}$/i,'Each quote carries a fresh request ID for safe retries');
    const oneWayQuoteState=await client.evaluate(`(()=>({panel:document.querySelector('[aria-label="Delivery quote"]')?.textContent??'',booking:document.querySelector('[data-testid="admin-handover-summary"]')?.textContent??'',newMutations:window.__mutationCalls.slice(${mutationCountBeforeDelivery}).map(call=>call.ref)}))()`);
    assert.match(oneWayQuoteState.panel,/Awaiting renter acceptance/i,`The renter's quote is pending acceptance: ${JSON.stringify(oneWayQuoteState)}`);
    assert.match(oneWayQuoteState.booking,/Collection/,'Creating an unpaid quote does not change the rental from pickup to delivery');
    assert.deepEqual(oneWayQuoteState.newMutations,['rentalDelivery.createQuote'],'Before renter acceptance and successful payment, the quote flow does not mutate booking fulfilment/status');
    const activeQuoteControls=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Delivery quote"]'),buttons=[...(panel?.querySelectorAll('button')??[])],text=panel?.textContent??'';return{active:text.includes('Awaiting renter acceptance'),canClose:buttons.some(button=>/^cancel delivery quote$/i.test(button.textContent.trim())),canStartAnother:buttons.some(button=>/quote delivery/i.test(button.textContent)),formOpen:!!panel?.querySelector('textarea,fieldset input')}})()`);
    assert.deepEqual(activeQuoteControls,{active:true,canClose:true,canStartAnother:false,formOpen:false},`An active quote with no booking projection ID is shown as closable only, never as a second quote form: ${JSON.stringify(activeQuoteControls)}`);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(100);
    await client.evaluate(`([...document.querySelector('[aria-label="Delivery quote"]').querySelectorAll('button')].find(button=>/quote delivery/i.test(button.textContent))).click()`); await wait(40);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Delivery quote"] input[name="delivery-leg-booking-legacy"][value="round_trip"]')?.checked`),true,'A second rental also starts with round-trip courier legs selected');
    await client.evaluate(`(()=>{const address=document.querySelector('[aria-label="Delivery quote"] textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(address,'28 Example Road, London, SW1A 1AA');address.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(30);
    await client.evaluate(`([...document.querySelector('[aria-label="Delivery quote"]').querySelectorAll('button')].find(button=>/send quote|calculate/i.test(button.textContent))).click()`); await wait(120);
    const roundTripDeliveryCall=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalDelivery.createQuote').at(-1)??null`);
    assert.deepEqual({bookingId:roundTripDeliveryCall?.args.bookingId,deliveryLegs:roundTripDeliveryCall?.args.deliveryLegs,deliveryAddress:roundTripDeliveryCall?.args.deliveryAddress},{bookingId:'booking-legacy',deliveryLegs:'round_trip',deliveryAddress:'28 Example Road, London, SW1A 1AA'},'The two-way quote submits the correct second booking and delivery address');
    assert.match(roundTripDeliveryCall?.args.requestId??'',/^[0-9a-f-]{36}$/i,'A separate rental receives a separate quote request ID');
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens')).click()`); await wait(80);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-extension-panel"]').length`),1,'Opening a rental conversation while its rental actions rail is open does not duplicate the live extension form');
    const beforeControlSearch=await client.evaluate(`window.__mutationCalls.length`);
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));})()`); await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').getAttribute('role')`),'combobox');
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))`); await wait(30);
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))`); await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[role="listbox"] [aria-selected="true"]')?.dataset.testid`),'admin-control-dates','Arrow keys move the active command without running it');
    assert.equal(await client.evaluate(`(() => {
      const input=document.querySelector('[data-testid="admin-control-search"]');
      input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true,cancelable:true}));
      return input.getAttribute('aria-expanded')==='true'&&!!document.getElementById(input.getAttribute('aria-activedescendant'));
    })()`),true,'Committing composed text leaves the list open and does not select a command');
    assert.equal(await client.evaluate(`[...document.querySelectorAll('[role="listbox"] [role="option"]')].every(option=>option.tabIndex===-1)`),true,'Combobox options do not trap keyboard users in additional tab stops');
    assert.equal(await client.evaluate(`(()=>{const option=document.querySelector('[role="listbox"] [role="option"]');return !option.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}))})()`),true,'Pointer selection keeps keyboard focus on the combobox');
    await client.cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9}); await wait(30);
    assert.equal(await client.evaluate(`document.activeElement?.getAttribute('role')==='option'`),false,'Tab moves past the combobox rather than through its results');
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').focus()`); await wait(30);
    assert.equal(await client.evaluate(`window.__mutationCalls.length`),beforeControlSearch,'Navigating commands does not mutate a booking');
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').getAttribute('aria-expanded')`),'false','Escape closes the command list');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').hasAttribute('aria-controls')`),false,'The collapsed combobox does not reference an absent list');
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').click()`); await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').getAttribute('aria-expanded')`),'true','Clicking the still-focused field reopens the command list after Escape');
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'mark it as returned');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-record-return"]')`),true,'Natural wording finds the guarded return control');
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'no refund');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-refund"]')`),false,'A negated request must not suggest a refund');
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'customer has not received refund');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-rental-refund-status"]') && !document.querySelector('[data-testid="admin-control-refund"]')`),true,'A missing refund opens the existing status instead of offering a second refund');
    assert.equal(await client.evaluate(`window.__mutationCalls.length`),beforeControlSearch,'Searching never mutates a booking');
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]'); input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'return money');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-refund"]')`),true,'Synonyms locate the rental refund control');
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`); await wait(150);
    const refundFinderOutcome = await client.evaluate(`(() => {
      const panel=document.querySelector('#customer-action-content');
      const tools=panel.querySelector('[data-testid="owner-rental-tools"]');
      const refund=tools?.querySelector('[data-testid="rental-action-refund"]');
      const input=document.querySelector('[data-testid="admin-control-search"]');
      return {
        opened: [...panel.querySelectorAll('h4')].some(node=>node.textContent.trim()==='Refund rental charge'),
        booking:panel.querySelector('[data-testid="admin-managed-rental-select"]')?.value,
        active:tools?.dataset.activeControl,
        disabled:refund?.disabled,
        expanded:refund?.getAttribute('aria-expanded'),
        notice:input?.closest('label')?.parentElement?.querySelector('[role="status"]')?.textContent,
        selected:document.querySelector('[role="option"][aria-selected="true"]')?.dataset.testid,
      };
    })()`);
    assert.equal(refundFinderOutcome.opened,true,`Enter opens the currently highlighted renter-scoped control: ${JSON.stringify(refundFinderOutcome)}`);
    assert.equal(await client.evaluate(`window.__mutationCalls.length`),beforeControlSearch,'Keyboard selection opens the guarded form without issuing a refund');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').value`),'','Keyboard selection clears the search like pointer selection');

    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true}); await wait(80);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Chat'))?.click()`); await wait(80);
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'refnd');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(60);
    const mobileControlFinder=await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]'),list=document.querySelector('[role="listbox"]'),option=list?.querySelector('[role="option"]'),pane=input?.parentElement?.parentElement?.parentElement,rect=node=>node?.getBoundingClientRect();return{viewport:innerWidth,pageWidth:document.documentElement.scrollWidth,input:rect(input)?.toJSON(),list:rect(list)?.toJSON(),option:rect(option)?.toJSON(),pane:rect(pane)?.toJSON(),result:option?.dataset.testid}})()`);
    assert.equal(mobileControlFinder.result,'admin-control-refund',`A renter-scoped typo search remains available on mobile: ${JSON.stringify(mobileControlFinder)}`);
    assert(mobileControlFinder.option.height>=44,'Mobile results have a full touch target');
    assert(mobileControlFinder.list&&mobileControlFinder.pane&&mobileControlFinder.option&&mobileControlFinder.pageWidth<=mobileControlFinder.viewport&&mobileControlFinder.list.left>=mobileControlFinder.pane.left-1&&mobileControlFinder.list.right<=mobileControlFinder.pane.right+1&&mobileControlFinder.option.right<=mobileControlFinder.list.right+1,`The mobile result card stays inside the chat width without horizontal overflow: ${JSON.stringify(mobileControlFinder)}`);
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`); await wait(150);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-accounts"]')?.getAttribute('data-mobile-pane')`),'profile','Choosing a control on mobile opens the admin account panel');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-managed-rental-select"]')?.value`),'booking-camera','Mobile control search keeps the active rental conversation scope');
    assert.equal(await client.evaluate(`window.__mutationCalls.length`),beforeControlSearch,'Mobile keyboard selection cannot trigger a payment or rental mutation');
    const mobileControlFinderScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'}); fs.writeFileSync('/tmp/dbc-admin-control-search-mobile.png',Buffer.from(mobileControlFinderScreenshot.data,'base64'));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false}); await wait(80);
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'return money');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-refund"]')`),true,'The desktop finder can reopen after testing its mobile layout');
    const pickupAddressWidth = await client.evaluate(`document.querySelector('[data-testid="admin-pickup-address"]')?.getBoundingClientRect().width ?? 0`);
    assert(pickupAddressWidth > 100, `Pickup address must remain readable inside the narrow desktop rail, not a one-letter column: ${pickupAddressWidth}px`);
    const financialRows = await client.evaluate(`(()=>{const rows=[...document.querySelectorAll('[data-testid="rental-financial-summary"] > div')];return rows.slice(0,2).map(row=>row.getBoundingClientRect().top)})()`);
    assert(financialRows.length === 2 && financialRows[1] > financialRows[0], 'Financial summary rows stack instead of squeezing into narrow side-by-side columns');
    const controlSearchScreenshot = await client.cmd('Page.captureScreenshot', {format:'png'});
    fs.writeFileSync('/tmp/dbc-admin-control-search.png', Buffer.from(controlSearchScreenshot.data, 'base64'));
    await client.evaluate(`document.querySelector('[data-testid="admin-control-refund"]').click()`); await wait(150);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-managed-rental-select"]')?.value`),'booking-camera','Control search selects the rental from the current chat');
    assert.equal(await client.evaluate(`!![...document.querySelectorAll('#customer-action-content h4')].find(node=>node.textContent.trim()==='Refund rental charge')`),true,'Control search opens the existing guarded refund form');
    assert.equal(await client.evaluate(`window.__mutationCalls.length`),beforeControlSearch,'Finding and opening the refund form does not issue a refund');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').value`),'','Selecting a control clears the previous search');
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').click()`); await wait(30);
    assert((await client.evaluate(`document.querySelectorAll('[role="listbox"] [role="option"]').length`)) > 1,'Reopening the finder shows the default controls rather than the previous filtered results');
    for (const [query, id, target] of [['Has this rental synced to Rental Manager?','manager-sync-status','rental-manager-sync-status'],['courier quote','delivery','admin-delivery-panel'],['extend rental','extension','rental-extension-panel'],['item swap','swap','admin-equipment-change'],['request an additional rental payment','price-adjustment','rental-price-adjustment-tools'],['late fee','late-offer','admin-late-extension-open']]) {
      await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(query)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(60);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-${id}"]')`),true,`${query} finds its specific control`);
      await client.evaluate(`document.querySelector('[data-testid="admin-control-${id}"]').click()`); await wait(150);
      assert.equal(await client.evaluate(`(()=>{const target=document.querySelector('[data-testid="admin-account-action-rail"] [data-testid="${target}"]');return target instanceof HTMLDetailsElement ? (${JSON.stringify(id)}==='price-adjustment' ? target.querySelector('input[aria-label="New rental total"]') : target.querySelector('summary'))===document.activeElement : target===document.activeElement})()`),id !== 'late-offer',`${query} targets the matching rental control in the admin rail`);
      if (id === 'swap') assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-equipment-change"]').open`),true,'The swap disclosure opens');
      if (id === 'swap') assert.equal(await client.evaluate(`(()=>{let group=document.querySelector('[data-testid="admin-equipment-change"]');while(group){if(!group.open)return false;group=group.parentElement?.closest('details')}return true})()`),true,'Every enclosing disclosure opens before focus moves to the swap summary');
      if (id === 'late-offer') {
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"] [data-testid="admin-late-extension-open"]')?.getAttribute('aria-expanded')`),'true','The late-offer form opens without sending a payment link');
        await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'late fee');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(60);
        await client.evaluate(`document.querySelector('[data-testid="admin-control-late-offer"]').click()`); await wait(150);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"] [data-testid="admin-late-extension-open"]')?.getAttribute('aria-expanded')`),'true','Finding an already open late-offer form leaves it open');
      }
      assert.equal(await client.evaluate(`window.__mutationCalls.length`),beforeControlSearch,`${query} performs no financial or booking mutation`);
    }
    await client.evaluate(`document.querySelector('[data-testid="admin-verification-review-action"], [data-testid="admin-account-section-documents"]').click()`); await wait(100);
    const embeddedDocuments=await client.evaluate(`(()=>{const panel=document.querySelector('#customer-action-content [data-testid="retained-documents-page"]'),parentNav=document.querySelector('[data-testid="admin-account-profile-sections"]');return{panelVisible:!!panel&&panel.getBoundingClientRect().height>0,nestedNav:!!document.querySelector('#customer-action-content nav[aria-label="Customer profile sections"]'),nestedConversations:!![...document.querySelectorAll('#customer-action-content button')].find(button=>button.textContent.trim()==='Conversations'),nestedNotes:!![...document.querySelectorAll('#customer-action-content button')].find(button=>button.textContent.trim()==='Notes'),breadcrumb:!![...document.querySelectorAll('#customer-action-content *')].find(node=>node.children.length===0&&node.textContent.trim()==='Customers'),parentNavCount:document.querySelectorAll('[data-testid="admin-account-profile-sections"]').length,parentSections:['overview','rentals','documents','billing','safety'].map(key=>key==='documents'?!!parentNav?.querySelector('[data-testid="admin-account-section-documents"], [data-testid="admin-verification-review-action"]'):!!parentNav?.querySelector('[data-testid="admin-account-section-'+key+'"]'))}})()`);
    assert.equal(embeddedDocuments.panelVisible,true,'The real account documents panel mounts inside the parent profile');
    assert.equal(embeddedDocuments.nestedNav,false,'Embedded documents do not render a second profile navigation');
    assert.equal(embeddedDocuments.nestedConversations,false,'Embedded documents omit unsupported child Conversations navigation');
    assert.equal(embeddedDocuments.nestedNotes,false,'Embedded documents omit unsupported child Notes navigation');
    assert.equal(embeddedDocuments.breadcrumb,false,'Embedded documents omit a standalone Customers breadcrumb');
    assert.equal(embeddedDocuments.parentNavCount,1,'The parent profile navigation remains the only profile navigation');
    assert.deepEqual(embeddedDocuments.parentSections,[true,true,true,true,true],'Parent Overview, Rentals, Documents, Billing, and Safety remain available');
    await client.evaluate(`window.__accounts[0].blocked=true;window.__accounts[0].blockedAt=123;window.__accounts[0].restrictionNoticeId='notice-fixture';window.__details['account-jordan'].restrictionNotice={state:'attention',sentAt:null};document.querySelector('[data-testid="admin-account-section-safety"]').click()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="admin-safety-view-notes"]').click()`); await wait(30);
    await client.evaluate(`(()=>{window.__mutationCalls=[];window.__noteFail=true;const field=document.querySelector('[data-testid="admin-account-action-rail"] textarea[placeholder="Visible to admins only"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Fixture internal account note');field.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(40);
    await client.evaluate(`(()=>{const field=document.querySelector('[data-testid="admin-account-action-rail"] textarea[placeholder="Visible to admins only"]');field.closest('section')?.querySelector('button')?.click()})()`); await wait(80);
    await client.evaluate(`(()=>{window.__noteFail=false;const field=document.querySelector('[data-testid="admin-account-action-rail"] textarea[placeholder="Visible to admins only"]');field.closest('section')?.querySelector('button')?.click()})()`); await wait(80);
    const noteAttempts=await client.evaluate(`window.__mutationCalls.filter(item=>item.ref==='accountAdmin.addNote').map(item=>item.args)`);
    assert.equal(noteAttempts.length,2,'A failed note can be retried');
    assert.match(noteAttempts[0].requestId,/^[a-f0-9-]{36}$/i);
    assert.equal(noteAttempts[0].requestId,noteAttempts[1].requestId,'An uncertain retry carries the original idempotency key');
    await client.evaluate(`(()=>{window.__deferNote=true;const field=document.querySelector('[data-testid="admin-account-action-rail"] textarea[placeholder="Visible to admins only"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,'Fixture internal account note');field.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(40);
    await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="admin-account-action-rail"] textarea[placeholder="Visible to admins only"]').closest('section').querySelector('button');button.click();button.click()})()`); await wait(50);
    const distinctNoteAttempts=await client.evaluate(`window.__mutationCalls.filter(item=>item.ref==='accountAdmin.addNote').map(item=>item.args)`);
    assert.equal(distinctNoteAttempts.length,3,'Double-clicking while a note is pending submits only once');
    assert.notEqual(distinctNoteAttempts[2].requestId,noteAttempts[1].requestId,'A deliberate second note gets a new request ID even with identical text');
    await client.evaluate(`window.__deferNote=false;window.__resolveNote()`); await wait(50);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.find(item=>item.ref==='accountAdmin.addNote');return call?{accountId:call.args.accountId,text:call.args.text}:null})()`),{accountId:'account-jordan',text:'Fixture internal account note'},'The Notes control saves an internal note to the selected account');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"] textarea[placeholder="Visible to admins only"]')?.value`),'','A successful internal-note save clears its draft');
    await client.evaluate(`document.querySelector('[data-testid="admin-safety-view-restriction"]').click()`); await wait(50);
    assert.match(await client.evaluate('document.querySelector("[data-testid=admin-account-action-rail]").textContent'), /Notice needs attention/, 'A failed or uncertain restriction notice is visible to the administrator');
    await client.evaluate(`window.__accounts[0].blocked=false;window.__accounts[0].blockedAt=null;window.__accounts[0].restrictionNoticeId=null;document.querySelector('[data-testid="admin-account-section-safety"]').click()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="admin-account-section-safety"]').click()`); await wait(150);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-restriction-reason"]').value`),'','A reason from a different control is not reused for a restriction');
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-account-restriction-class"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'identity_safety_blacklist');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(30);
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-account-restriction-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Fixture restriction');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='accountAdmin.setBlocked')`),false,'Choosing a blacklist type and entering a reason do not restrict the account');
    await client.evaluate(`document.querySelector('[data-testid="admin-account-block"]').click()`); await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Confirm account change"]').textContent`),/Restrict Jordan Blake\?.*Reason: Fixture restriction/,'Review shows the selected customer and exact reason');
    const restrictionConfirmation = await client.evaluate("document.querySelector('[aria-label=\"Confirm account change\"]').textContent");
    assert.match(restrictionConfirmation,/reason is emailed to a verified address/i,'The restriction confirmation discloses the renter email behavior');
    assert.match(restrictionConfirmation,/future matches alert admins, never auto-block.*archives stay permanently/i,'The blacklist confirmation explains nonblocking alerts and permanent archive retention');
    assert(restrictionConfirmation.length<360,'Restriction confirmation stays concise and avoids repeated consequence copy ('+restrictionConfirmation.length+' characters)');
    await client.evaluate("document.querySelector('[aria-label=\"Confirm account change\"]').scrollIntoView({block:'center'})"); await wait(40);
    fs.writeFileSync('/tmp/dbc-account-restriction-confirm-desktop.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-account-restriction-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Revised fixture reason');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-account-confirm-block"]')`),false,'Changing the reason invalidates the earlier confirmation');
    await client.evaluate(`window.__mutationCalls=[];document.querySelector('[data-testid="admin-account-block"]').click()`); await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="admin-account-confirm-block"]').click()`); await wait(50);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.find(item=>item.ref==='accountAdmin.setBlocked');return call?{accountId:call.args.accountId,blocked:call.args.blocked,restrictionClass:call.args.restrictionClass,reason:call.args.reason}:null})()`),{accountId:'account-jordan',blocked:true,restrictionClass:'identity_safety_blacklist',reason:'Revised fixture reason'},'Only the reviewed account, blacklist class and revised reason are submitted');
    await client.evaluate(`window.__accounts[0].blocked=true;window.__accounts[0].blockedAt=456;window.__accounts[0].restrictionClass='identity_safety_blacklist';window.__accounts[0].restrictionNoticeId='notice-new'`); await wait(50);
    await wait(350);
    await client.evaluate(`document.querySelector('[data-testid="admin-safety-view-notes"]').click()`); await wait(40);
    await client.evaluate(`document.querySelector('[data-testid="admin-safety-view-restriction"]').click()`); await wait(100);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-account-restriction-class"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'access_only');select.dispatchEvent(new Event('change',{bubbles:true}));const input=document.querySelector('[data-testid="admin-account-restriction-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Fixture access-only reclassification');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    const typeChangeState=await client.evaluate(`(()=>({selected:document.querySelector('[data-testid="admin-account-restriction-class"]')?.value,disabled:document.querySelector('[data-testid="admin-account-restriction-class"]')?.disabled,button:document.querySelector('[data-testid="admin-account-block"]')?.textContent}))()`);
    assert.equal(typeChangeState.button,'Review type change',`A blocked account offers direct type reclassification: ${JSON.stringify(typeChangeState)}`);
    await client.evaluate(`window.__mutationCalls=[];document.querySelector('[data-testid="admin-account-block"]').click()`); await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Confirm account change"]').textContent`),/Access stays blocked; no new email is sent\./,'Reclassification confirmation states access and email behavior');
    await client.evaluate(`document.querySelector('[data-testid="admin-account-confirm-block"]').click()`); await wait(50);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.find(item=>item.ref==='accountAdmin.setBlocked');return call?{blocked:call.args.blocked,restrictionClass:call.args.restrictionClass,expectedClass:call.args.expected.restrictionClass}:null})()`),{blocked:true,restrictionClass:'access_only',expectedClass:'identity_safety_blacklist'},'Reclassification stays blocked and sends the expected class revision snapshot');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"]').textContent`),/Restriction type updated\. The account remains blocked\./,'Reclassification does not falsely report restoring account access');
    await client.evaluate(`window.__accounts[0].restrictionClass='access_only'`); await wait(350);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-restriction-reason"]')?.disabled`),false,'The restore reason is editable after the prior account update completes');
    await client.evaluate(`document.querySelector('[data-testid="admin-account-restriction-reason"]').focus()`); await client.cmd('Input.insertText',{text:'Fixture unblock'}); await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-restriction-reason"]')?.value`),'Fixture unblock','The restore reason is visible before review');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-block"]')?.disabled`),false,'The restore review button is enabled after a reason is entered');
    await client.evaluate(`window.__mutationCalls=[];document.querySelector('[data-testid="admin-account-block"]').click()`); await wait(50);
    assert.equal(await client.evaluate(`window.__mutationCalls.some(item=>item.ref==='accountAdmin.setBlocked')`),false,'Reviewing an unblock does not immediately change the account');
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Confirm account change"]').textContent`),/Restore Jordan Blake\?.*Reason: Fixture unblock/,'Unblocking has an explicit review with the customer and reason');
    await client.evaluate(`document.querySelector('[data-testid="admin-account-confirm-block"]').click()`); await wait(50);
    assert.equal(await client.evaluate(`window.__mutationCalls.find(item=>item.ref==='accountAdmin.setBlocked')?.args.blocked`),false,'Confirming the review requests an unblock');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.includes('Open chat in full inbox')).click()`);
    assert.deepEqual(await client.evaluate('window.__openedFullInbox'), { accountId: "account-jordan", bookingId: "booking-camera" }, "The existing full-inbox navigation retains selected account and rental IDs");
    for (const width of [320, 390, 1280, 1400, 1440, 1600]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 }); await wait(100);
      const state = await client.evaluate(`(()=>({overflow:document.documentElement.scrollWidth>innerWidth,panes:[...document.querySelectorAll('[data-testid="admin-customer-conversation-pane"],[data-testid="admin-account-action-rail"]')].map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width}})}))()`);
      assert(!state.overflow, `No horizontal overflow at ${width}px`);
      if (width >= 1351 && width <= 1439) {
        const closedState = await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),toggle=document.querySelector('[data-testid="admin-customer-profile-toggle"]');return{railDisplay:rail&&getComputedStyle(rail).display,toggle:!!toggle,expanded:toggle?.getAttribute('aria-expanded'),controls:toggle?.getAttribute('aria-controls'),chatWidth:document.querySelector('[data-testid="admin-customer-conversation-pane"]')?.getBoundingClientRect().width??0}})()`);
        assert(closedState.railDisplay === "none" && closedState.toggle && closedState.expanded === "false" && closedState.controls === "admin-account-action-rail", `At ${width}px the customer and chat panes get the width; account actions remain reachable from one labelled control: ${JSON.stringify(closedState)}`);
        assert(closedState.chatWidth >= 500, `The ${width}px workspace keeps the chat readable while the account rail is closed: ${JSON.stringify(closedState)}`);
        await client.evaluate(`document.querySelector('[data-testid="admin-customer-profile-toggle"]').click()`); await wait(60);
        const openState = await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]'),toggle=document.querySelector('[data-testid="admin-customer-profile-toggle"]'),r=rail?.getBoundingClientRect();return{display:rail&&getComputedStyle(rail).display,expanded:toggle?.getAttribute('aria-expanded'),left:r?.left??0,right:r?.right??0,width:r?.width??0,close:!!rail?.querySelector('[aria-label="Close customer profile"]'),controls:!!rail?.querySelector('[data-testid="admin-account-section-rentals"]')}})()`);
        assert(openState.display === "flex" && openState.expanded === "true" && openState.left >= 0 && openState.right <= width && openState.width >= 300 && openState.close && openState.controls, `The ${width}px account drawer opens within the viewport with its existing admin actions intact: ${JSON.stringify(openState)}`);
        await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"] [aria-label="Close customer profile"]').click()`); await wait(60);
        assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-account-action-rail"]')).display`), "none", `The ${width}px account drawer closes back to the full-width conversation`);
        await verifyProfileDrawerKeyboard(width);
      }
      if (width === 320) {
        assert.equal(await client.evaluate(`(()=>{const header=document.querySelector('header');return [...header.querySelectorAll('a,button')].every(item=>{const rect=item.getBoundingClientRect();return rect.left>=0&&rect.right<=innerWidth})})()`), true, 'Header controls stay within the narrow viewport');
        await client.evaluate(`document.querySelector('button[aria-label="Toggle account menu"]').click()`);
        assert.equal(await client.evaluate(`document.querySelector('button[aria-label="Toggle account menu"]').getAttribute('aria-expanded')`), 'true', 'The mobile account menu opens');
        await client.evaluate(`document.querySelector('button[aria-label="Close account menu"]').click()`);
      }
      if (width > 1600) assert(state.panes[0].right <= state.panes[1].left + 1, "Wide layout keeps the conversation before the action rail");
      if (width >= 1440 && width <= 1600) {
        const railLayout = await client.evaluate(`(()=>{const box=selector=>{const el=document.querySelector(selector),r=el?.getBoundingClientRect();return r?{left:r.left,right:r.right,width:r.width,display:getComputedStyle(el).display}:null};return{directory:box('[data-testid="admin-customer-directory"]'),chat:box('[data-testid="admin-customer-conversation-pane"]'),profile:box('[data-testid="admin-account-action-rail"]')}})()`);
        assert(railLayout.directory&&railLayout.chat&&railLayout.profile&&railLayout.profile.display==='flex', `At ${width}px the customer workspace uses a visible profile rail, not an overlay drawer: ${JSON.stringify(railLayout)}`);
        const [expectedDirectory,expectedProfile]=width===1440?[300,260]:width===1500?[400,280]:[360,300];
        const sidePaneBounds={directory:[expectedDirectory-1,expectedDirectory+1],profile:[expectedProfile-1,expectedProfile+1]};
        assert(railLayout.directory.width>=sidePaneBounds.directory[0]&&railLayout.directory.width<=sidePaneBounds.directory[1]&&railLayout.profile.width>=sidePaneBounds.profile[0]&&railLayout.profile.width<=sidePaneBounds.profile[1], `At ${width}px the directory and management rail stay compact while preserving usable controls: ${JSON.stringify(railLayout)}`);
        assert(railLayout.directory.right<=railLayout.chat.left+1&&railLayout.chat.right<=railLayout.profile.left+1&&railLayout.profile.right<=width, `At ${width}px all three panes remain separate and inside the viewport: ${JSON.stringify(railLayout)}`);
        assert(railLayout.chat.width>railLayout.directory.width&&railLayout.chat.width>railLayout.profile.width&&railLayout.chat.width>=(width===1440?500:525), `At ${width}px the conversation receives the dominant column: ${JSON.stringify(railLayout)}`);
        if (width === 1440) {
          const tabs = await client.evaluate(`(()=>{const strip=document.querySelector('[data-testid="admin-customer-conversation-pane"] [class*="threadTabs"]'),buttons=[...(strip?.querySelectorAll('button')??[])],r=strip?.getBoundingClientRect(),rentals=buttons.filter(button=>button.getAttribute('aria-label')?.startsWith('Open rental conversation:'));return{stripWidth:strip?.clientWidth,scrollWidth:strip?.scrollWidth,allVisible:!!r&&buttons.every(button=>{const b=button.getBoundingClientRect();return b.left>=r.left-1&&b.right<=r.right+1}),rentalTabsNamed:rentals.length>0&&rentals.every(button=>!!button.title&&!!button.getAttribute('aria-label'))}})()`);
          assert(tabs.allVisible&&tabs.scrollWidth<=tabs.stripWidth+1&&tabs.rentalTabsNamed, `At 1440px the support, rental and verification tabs fit and rental names remain accessible: ${JSON.stringify(tabs)}`);
        }
      }
      assert.equal(await client.evaluate(`(()=>{const chat=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),heading=chat?.querySelector('[data-testid="admin-chat-profile-name"]'),call=chat?.querySelector('header a[href^="tel:"]'),rail=document.querySelector('[data-testid="admin-account-action-rail"]'),close=rail?.querySelector('[aria-label="Close customer profile"]');if(!chat||!heading||!call||!rail)return false;const a=heading.getBoundingClientRect(),b=call.getBoundingClientRect(),d=close?.getBoundingClientRect(),closeHidden=!close||getComputedStyle(close).display==='none'||!d?.width;return(a.right<=b.left||a.bottom<=b.top||a.top>=b.bottom)&&(closeHidden||d.right<=rail.getBoundingClientRect().right)&&rail.querySelector('[data-testid="admin-profile-avatar"]')!==null&&rail.querySelector('[data-testid="admin-profile-call"]')!==null})()`),true,`The renter contact and profile controls stay separated and reachable at ${width}px`);
      assert.equal(await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="admin-account-action-rail"] button[aria-controls]');return !!document.getElementById(button?.getAttribute('aria-controls'))})()`),true,'Expandable actions reference their content');
      if (width === 390) {
        const warningLayout=await client.evaluate(`(()=>{const warning=document.querySelector('[data-testid="possible-restricted-identity-match"]'),tabs=document.querySelector('[aria-label="Customer profile sections"]'),next=tabs?.querySelector('button'),rect=element=>element?.getBoundingClientRect();const warningRect=rect(warning),nextRect=rect(next);return{exists:!!warning,height:warningRect?.height??0,scrollWidth:warning?.scrollWidth??0,clientWidth:warning?.clientWidth??0,bottom:warningRect?.bottom??0,nextTop:nextRect?.top??0,overlap:!!warningRect&&!!nextRect&&warningRect.bottom>nextRect.top+1,clipped:!!warning&&warning.scrollHeight>warning.clientHeight+1}})()`);assert(warningLayout.exists&&warningLayout.height<=190&&warningLayout.scrollWidth<=warningLayout.clientWidth+1&&!warningLayout.overlap&&!warningLayout.clipped,`The compact restricted-match card stays readable and gives space back to profile controls on phones: ${JSON.stringify(warningLayout)}`);
        await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"]').scrollTop=0`); await wait(40);
        const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-customer-workspace-mobile.png", Buffer.from(screenshot.data, "base64"));
        await client.cmd("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
        await client.evaluate(`window.scrollTo(0,0);window.__scrollOptions=null;const original=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(options){if(this.matches('[data-testid="admin-customer-conversation-pane"]'))window.__scrollOptions=options;return original.call(this,options)};document.querySelector('[data-testid="admin-account-row"]').click()`);
        await wait(250);
        assert.equal(await client.evaluate(`window.__scrollOptions?.behavior`), "auto", "Opening a mobile customer respects reduced motion");
        const visible = await client.evaluate(`(()=>{const paneElement=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),pane=paneElement.getBoundingClientRect(),header=document.querySelector('header').getBoundingClientRect(),root=document.querySelector('[data-testid="admin-accounts"]'),nav=document.querySelector('[data-testid="admin-mobile-workspace-nav"]'),tools=root?.querySelector('[data-testid="admin-page-tools"]');return {paneTop:pane.top,headerBottom:header.bottom,scrollY,scrollMargin:getComputedStyle(paneElement).scrollMarginTop,mobilePane:root?.dataset.mobilePane,navDisplay:nav&&getComputedStyle(nav).display,rootTop:root?.getBoundingClientRect().top,pageToolsDisplay:tools&&getComputedStyle(tools).display}})()`);
        const conversationGeometry = await client.evaluate(`(()=>{const pane=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),chat=pane?.querySelector('[data-conversation-scope]'),head=chat?.querySelector(':scope > header'),main=chat?.querySelector('.management-conversation-main'),messages=main?.querySelector('[aria-label="Rental conversation"]'),first=messages?.querySelector('[data-message-id]'),box=e=>{const r=e?.getBoundingClientRect();return r?{top:r.top,bottom:r.bottom,height:r.height}:null};return{pane:box(pane),chat:box(chat),header:box(head),main:box(main),messages:box(messages),first:box(first),scrollTop:messages?.scrollTop,scrollHeight:messages?.scrollHeight,clientHeight:messages?.clientHeight}})()`);
        assert(conversationGeometry?.messages && conversationGeometry.first && !(conversationGeometry.first.top < conversationGeometry.messages.top - 1 && conversationGeometry.first.bottom > conversationGeometry.messages.top + 1), `The mobile account chat never leaves a message clipped against the profile header: ${JSON.stringify(conversationGeometry)}`);
        assert(visible.paneTop >= visible.headerBottom - 1 && visible.paneTop < visible.headerBottom + 35, `Mobile customer navigation leaves the chat header visible below the site header: ${JSON.stringify(visible)}`);
        assert(await client.evaluate(`document.querySelector('[data-testid="admin-customer-conversation-pane"]').getBoundingClientRect().bottom >= innerHeight - 30`), "An opened mobile admin conversation uses the available screen height");
        assert(await client.evaluate(`(()=>{const box=document.querySelector('[data-testid="admin-customer-conversation-pane"] textarea').getBoundingClientRect();return box.top>=0&&box.bottom<=innerHeight})()`), "The mobile admin composer remains visible when the conversation opens");
        const openedChatScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-customer-opened-chat-mobile.png", Buffer.from(openedChatScreenshot.data, "base64"));
        await client.cmd("Emulation.setEmulatedMedia", { features: [] });
        await client.evaluate("window.scrollTo(0,0)");
      }
    }
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&extension=1&message-links=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-message-id=chat-safe-links]")'); attempt++) await wait(100);
    await client.evaluate(`document.querySelector('[data-testid="rental-items-in-chat"]')?.scrollIntoView({block:"end"})`);
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="rental-items-in-chat"] img')).length===2&&Array.from(document.querySelectorAll('[data-testid="rental-items-in-chat"] img')).every(image=>image.complete&&image.naturalWidth>0)`); attempt++) await wait(100);
    const rentalPhotoLoad = await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="rental-items-in-chat"] img')).map(image=>({src:image.getAttribute('src'),loaded:image.complete&&image.naturalWidth>0,alt:image.alt}))`);
    assert.deepEqual(rentalPhotoLoad.map(image=>image.src),[cameraListingPhoto,lensListingPhoto],'Each rental line uses its own canonical listing photo source');
    assert(rentalPhotoLoad.every(image=>image.loaded&&image.alt.endsWith('listing photo')),'Each photo in the chat item tile decodes and has listing-specific alternative text');
    const safeMessageLinksShot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-safe-message-links.png", Buffer.from(safeMessageLinksShot.data, "base64"));
    const renderedMessageLinks = await client.evaluate(`(()=>{const message=document.querySelector('[data-message-id="chat-safe-links"]'),body=message?.querySelector('p');return{links:[...(body?.querySelectorAll('a')??[])].map(link=>({href:link.href,label:link.textContent.trim(),target:link.target,rel:link.rel,ariaLabel:link.getAttribute('aria-label')})),text:body?.innerText??'',html:body?.innerHTML??''}})()`);
    assert.deepEqual(renderedMessageLinks.links.map(link=>link.href),[
      'https://checkout.stripe.com/c/pay/cs_live_approved',
      'https://verify.didit.me/session/demo',
      'https://www.google.com/maps/place/Trafalgar+Square',
    ],'Only approved secure payment, Didit, and Google Maps destinations become clickable');
    assert(renderedMessageLinks.links.every(link=>link.target==='_blank'&&link.rel.includes('noopener')&&link.rel.includes('noreferrer')&&link.ariaLabel),'Every message link opens safely in a new tab and has an accessible name');
    assert.match(renderedMessageLinks.links[0].label,/secure payment/i,'Payment URLs receive a clear button label instead of exposing a pasted URL');
    assert.match(renderedMessageLinks.links[1].label,/Continue verification/i,'Markdown links retain their renter-facing label');
    assert(renderedMessageLinks.text.includes('Payment:')&&renderedMessageLinks.links[0].label.includes('Open secure payment')&&renderedMessageLinks.links[1].label.includes('Continue verification')&&renderedMessageLinks.html.includes('<br'),'Multiline message layout and readable link labels are preserved');
    assert(!renderedMessageLinks.text.includes('javascript:')&&!renderedMessageLinks.text.includes('evil.example'),'Unapproved schemes and spoofed origins are omitted from renter-visible chat text');
    assert(!renderedMessageLinks.text.includes('Wrong Stripe route:')&&!renderedMessageLinks.text.includes('checkout.stripe.com/account/session'),'Assistant-only route diagnostics and the rejected Stripe URL are removed from renter-visible conversation text');
    assert(!renderedMessageLinks.text.includes('\n.\n'),'A standalone punctuation mark is not left after a chat action button');
    assert(!renderedMessageLinks.text.includes('evil.example')&&!renderedMessageLinks.text.includes('/account/session'),'Unapproved raw destinations are not exposed in renter-visible conversation text');
    assert(!renderedMessageLinks.links.some(link=>/evil\.example|javascript:/i.test(link.href)),'Unsafe message text never becomes an active link');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&message-links-user=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-message-id=chat-safe-links-user]")'); attempt++) await wait(100);
    const renterAuthoredRouteText = await client.evaluate(`document.querySelector('[data-message-id="chat-safe-links-user"] p')?.innerText??''`);
    assert(renterAuthoredRouteText.startsWith('Wrong Stripe route:'),'Renter-authored context remains visible while its unsafe destination is still blocked');
    assert(!renterAuthoredRouteText.includes('checkout.stripe.com/account/session'),'Renter-authored unsafe destinations are not rendered');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&delivery-safe-message=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-message-id=delivery-safe-message]")'); attempt++) await wait(100);
    const safeDeliveryMessage = await client.evaluate(`(()=>{const delivery=document.querySelector('[data-message-id="delivery-safe-message"]'),other=document.querySelector('[data-message-id="unrelated-paylink"]');return{copy:delivery?.innerText,deliveryLinks:delivery?.querySelectorAll('[data-testid="chat-paylink-button"]').length,otherLink:other?.querySelector('[data-testid="chat-paylink-button"]')?.href}})()`);
    assert.match(safeDeliveryMessage.copy, /delivery quote in this conversation/i);
    assert.doesNotMatch(safeDeliveryMessage.copy, /link unavailable/i);
    assert.equal(safeDeliveryMessage.deliveryLinks, 0, "delivery uses its live quote card, not an independent stale message link");
    assert.equal(safeDeliveryMessage.otherLink, "https://checkout.stripe.com/c/pay/cs_test_addition", "other chat payment links stay actionable");
    await checkRenterExtensionPhotos();
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=rental-items-in-chat] [data-rental-item-title]").length'),2,"The renter chat shows a separate photo tile for each booked listing");
    await checkListingPhotos('[data-testid="rental-items-in-chat"] img', [cameraListingPhoto, lensListingPhoto], "Renter chat");
    const renterRentalScreenshot=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync("/tmp/dbc-renter-rental-thread-photos.png",Buffer.from(renterRentalScreenshot.data,"base64"));
    await client.evaluate('document.querySelector("[data-message-id=request-dates] button").click()');
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=renter-reschedule-items]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=renter-reschedule-items]")'),true,`The reschedule request identifies the exact items that will move: ${await client.evaluate('JSON.stringify({tools:!!document.querySelector("[data-testid=renter-rental-tools]"),buttons:[...document.querySelectorAll("button")].map(button=>button.textContent.trim()).filter(Boolean),errors:window.__errors,targets:window.__rentalTargets})')}`);
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=renter-reschedule-items] article img").length'),2,"Every item in a multi-listing reschedule has its own real listing image");
    await checkListingPhotos('[data-testid="renter-reschedule-items"] img', [cameraListingPhoto, lensListingPhoto], "Reschedule");
    const rescheduleImages = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-reschedule-photos.png", Buffer.from(rescheduleImages.data, "base64"));
    await client.evaluate(`(()=>{const set=(element,value)=>{const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element),'value').set;setter.call(element,value);element.dispatchEvent(new Event('input',{bubbles:true}))};set(document.querySelector('[aria-label="New rental start date"]'),'2030-01-05');set(document.querySelector('[aria-label="Reschedule reason"]'),'The shoot moved by one day')})()`);
    for (let attempt = 0; attempt < 100 && await client.evaluate('document.querySelector("[data-testid=renter-rental-tools] form button:not([type=button])")?.disabled !== false'); attempt++) await wait(100);
    const rescheduleState = await client.evaluate(`(()=>{const form=document.querySelector('[data-testid="renter-rental-tools"] form'),date=form?.querySelector('[aria-label="New rental start date"]'),reason=form?.querySelector('[aria-label="Reschedule reason"]'),button=form?.querySelector('button:not([type="button"])');return{date:date?.value,reason:reason?.value,enabled:button?!button.disabled:null,text:form?.textContent,errors:window.__errors}})()`);
    assert.equal(rescheduleState.enabled,true,`Rescheduling waits for live availability before allowing the request: ${JSON.stringify(rescheduleState)}`);
    await client.evaluate('document.querySelector("[data-testid=renter-rental-tools] form button:not([type=button])").click()');
    for (let attempt = 0; attempt < 100 && !await client.evaluate('window.__mutationCalls.some(call=>call.ref==="rentalRequests.submit"&&call.args.kind==="dates")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('window.__mutationCalls.some(call=>call.ref==="rentalRequests.submit"&&call.args.kind==="dates")'),true,"Renter rescheduling creates a review request rather than changing rental dates directly");
    assert.equal(await client.evaluate('window.__mutationCalls.some(call=>call.ref==="rentalOperations.reschedule")'),false,"A renter cannot apply their own date change");
    assert.match(await client.evaluate('document.querySelector("[data-testid=renter-rental-tools]")?.textContent??""'),/Request sent for team approval/,"The renter is told the team must approve before the booking changes");
    await client.evaluate('document.querySelector("[data-testid=renter-request-close]").click()');
    await client.evaluate('document.querySelector("[data-message-id=request-cancel] button").click()');
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=renter-rental-tools] fieldset")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('document.querySelector("[data-testid=renter-rental-tools] fieldset")?.textContent.includes("Original payment method")&&document.querySelector("[data-testid=renter-rental-tools] fieldset")?.textContent.includes("100% account credit")'),true,"The renter can see the original-payment refund and one-year account-credit choices when eligible");
    await client.evaluate('document.querySelector("[data-testid=renter-request-close]").click()');
    const renterColumns = await client.evaluate('(()=>{const pane=document.querySelector("[data-conversation-scope]"),layout=document.querySelector(".renterInbox"),style=getComputedStyle(pane);return{width:pane.getBoundingClientRect().width,layoutWidth:layout?.getBoundingClientRect().width??innerWidth,viewport:innerWidth,display:style.display,hasDuplicateRail:!!pane.querySelector("aside")}})()');
    assert(renterColumns.width >= renterColumns.viewport * .45 && !renterColumns.hasDuplicateRail, `The renter conversation uses a substantial share of the viewport without a duplicate rail: ${JSON.stringify(renterColumns)}`);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=request-extension-open]")'), false, "The separate extension trigger is hidden when the Gaffer chat card already offers the same action");
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=gaffer-extension-open], [data-testid=request-extension-open]").length'), 1, "Only one extension entry point is shown");
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=extension-review], [data-testid=extension-withdraw], [data-testid=extension-approve]")'), false, 'Renter chat never exposes admin approval or withdrawal controls');
    const renterExtensionOffer = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-extension-offer.png", Buffer.from(renterExtensionOffer.data, "base64"));
    await client.evaluate('document.querySelector("[data-testid=gaffer-extension-open]").click()');
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=extension-request-form] input[type=checkbox]")[0]?.checked'), true, 'The identity-matched available item is preselected');
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=extension-request-form] input[type=checkbox]")[1]?.checked'), false, 'The unavailable item is not preselected');
    await client.evaluate(`document.querySelector("[data-testid=extension-request-form] select[data-testid=extension-return-time]").value="17:00";document.querySelector("[data-testid=extension-request-form] select[data-testid=extension-return-time]").dispatchEvent(new Event("change",{bubbles:true}))`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=extension-live-quote]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=extension-live-quote]")'), true, 'Opening the card reveals the live, itemised extension quote');
    await client.evaluate(`document.querySelectorAll('[data-testid="extension-live-quote"] img').forEach(image=>image.scrollIntoView({block:'center',behavior:'instant'}))`);
    for (let attempt = 0; attempt < 50 && !await client.evaluate('Array.from(document.querySelectorAll("[data-testid=extension-live-quote] img")).length===2&&Array.from(document.querySelectorAll("[data-testid=extension-live-quote] img")).every(image=>image.complete&&image.naturalWidth>100)'); attempt++) await wait(100);
    const liveExtensionPhotos = await client.evaluate('Array.from(document.querySelectorAll("[data-testid=extension-live-quote] img")).map(image=>({src:image.getAttribute("src"),alt:image.alt,loaded:image.complete&&image.naturalWidth>100,width:image.naturalWidth}))');
    assert.deepEqual(liveExtensionPhotos.map(image=>image.src),[cameraListingPhoto,fx6ListingPhoto],`The quote card uses the exact FX3 and FX6 alternative listing photos: ${JSON.stringify(liveExtensionPhotos)}`);
    assert(liveExtensionPhotos.every(image=>image.loaded),`The FX3 and FX6 listing photos decode in the chat card: ${JSON.stringify(liveExtensionPhotos)}`);
    assert.equal(await client.evaluate('document.querySelector("[data-testid=extension-live-quote]").textContent.includes("Available items · approval first")'), true, 'Partial availability and the approval gate are clearly labelled');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=extension-live-quote]").textContent.includes("Return by 4 Jan 2030 at 17:00")'), true, 'Unavailable items retain their original return deadline');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=extension-live-quote]").textContent.includes("Sony FX6 camera")'), true, 'A date-checked alternative is shown inline');
    assert.equal(await client.evaluate('(()=>{const input=document.querySelectorAll("[data-testid=extension-request-form] input[type=checkbox]")[1];return input?.disabled===true&&input.checked===false})()'), true, 'Unavailable items cannot be selected for an extension');
    await client.evaluate('document.querySelector("[data-testid=extension-live-quote] button").click()'); await wait(50);
    assert.match(await client.evaluate('document.querySelector("[data-conversation-scope] textarea")?.value??""'), /Sony FX6 camera/, 'Asking about an alternative prefills a renter message');
    assert.equal(await client.evaluate('window.__mutationCalls.some(call=>call.ref==="rentalChat.send")'), false, 'Alternative questions require the renter to send them');
    const renterExtensionImage = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-extension-flow.png", Buffer.from(renterExtensionImage.data, "base64"));
    await client.evaluate(`document.querySelector("[data-testid=extension-request-form] select[data-testid=extension-return-time]").value="17:00";document.querySelector("[data-testid=extension-request-form] select[data-testid=extension-return-time]").dispatchEvent(new Event("change",{bubbles:true}))`); await wait(50);
    await client.evaluate('document.querySelector("[data-testid=extension-send-request]").click()');
    for (let attempt = 0; attempt < 100 && !await client.evaluate('window.__mutationCalls.some(call=>call.ref==="rentalExtensions.request")'); attempt++) await wait(100);
    assert.deepEqual(await client.evaluate('window.__mutationCalls.find(call=>call.ref==="rentalExtensions.request")?.args.lineItemIndexes'), [0], 'The renter request includes only the live-available item');
    assert.equal(await client.evaluate('document.body.textContent.includes("Your original return dates remain in place")'), true, 'The chat confirms dates stay unchanged until approval and payment');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&extension=1&paid-extension=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=extension-payment-chat-card]")'); attempt++) await wait(100);
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=extension-payment-chat-link]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=extension-payment-chat-link]").length'),1,`An approved extension has one actionable payment link after its server clock is ready: ${await client.evaluate('document.querySelector("[data-testid=extension-payment-status]")?.textContent ?? "card missing"')}`);
    assert.equal(await client.evaluate('document.querySelector("[data-testid=extension-payment-chat-card] img")?.getAttribute("src")'),cameraListingPhoto,"The approved extension payment card shows the real image for its booked listing");
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=extension-pay-link]").length'),0,"The status panel does not duplicate the payment action already in chat");
    assert.equal(await client.evaluate('document.querySelector("[data-testid=extension-payment-in-chat]")?.textContent'),"Payment link is in the chat above.","The extension status points renters back to the single payment card");
    assert.equal(await client.evaluate('document.querySelector("[data-testid=extension-payment-chat-link]")?.getAttribute("href")'),"https://checkout.stripe.com/c/pay/cs_test_synthetic","The sole renter payment link stays bound to the stored Stripe session");
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&extension=1&paid-extension=1&expiry-boundary=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('location.search.includes("expiry-boundary=1") && !!document.querySelector("[data-testid=extension-payment-chat-card]")'); attempt++) await wait(100);
    await client.evaluate('Date.now=()=>Date.UTC(2030,0,2)+500'); await wait(1200);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=extension-payment-chat-link]")'),false,'The chat card honours Stripe’s floored second before the millisecond deadline');
    assert.match(await client.evaluate('document.querySelector("[data-testid=extension-payment-status]")?.textContent??""'),/expired/i);
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&extension=1&gated=1&request-cards=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('document.querySelector("[data-message-id=request-dates] [data-testid=gaffer-renter-action]")?.textContent.includes("currently unavailable")'); attempt++) await wait(100);
    assert.match(await client.evaluate('document.querySelector("[data-message-id=request-dates]")?.textContent??""'),/currently unavailable/i,'A saved card reflects the current paid Didit gate');
    assert.equal(await client.evaluate('!!document.querySelector("[data-message-id=request-dates] [data-testid=gaffer-renter-action-open]")'), false, 'A saved action card cannot bypass the current paid Didit gate');
    assert.match(await client.evaluate('document.querySelector("[data-message-id=request-dates] button")?.textContent ?? ""'), /Message the team/, 'An unavailable request retains a support action');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=renter-request-overlay] form")'), false, 'An unpaid or unverified booking does not get a renter request form');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=extension-request-form]")'), false, 'A gated renter cannot open an extension request form');
    assert.equal(await client.evaluate('window.__mutationCalls.some(call=>call.ref==="rentalExtensions.request"||call.ref==="rentalRequests.submit")'), false, 'The gated browser path sends no rental-change mutation');
    await checkDelayedRenterRequest();
    await checkRenterRequestRetry();
    await checkUnavailableKitRequest();
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&extension=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('location.search === "?renter=1&extension=1" && !!document.querySelector("[data-testid=gaffer-extension-open]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=renter-chat-controls], [data-testid=gaffer-renter-action-open], [data-testid=owner-renter-action-open]")'), false, 'No permanent action menu or unrelated request appears without a saved chat card');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&extension=1&request-cards=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-message-id=request-dates] button")'); attempt++) await wait(100);
    for (const width of [320, 390, 430]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: true }); await wait(120);
      const layout = await client.evaluate(`(()=>{const history=document.querySelector('[aria-label="Rental conversation"]'),buttons=[...history.querySelectorAll('[aria-label="Rental request"] button')];return{overflow:document.documentElement.scrollWidth>innerWidth,height:history.getBoundingClientRect().height,buttons:buttons.length,fit:buttons.every(button=>{const rect=button.getBoundingClientRect();return rect.width>0&&rect.left>=0&&rect.right<=innerWidth})}})()`);
      assert.equal(layout.overflow, false, `The rental thread has no horizontal page overflow at ${width}px`);
      assert(layout.height >= 220, `The message history keeps useful height above the composer at ${width}px: ${JSON.stringify(layout)}`);
      assert(layout.buttons===6&&layout.fit, `Six individual request cards fit within chat at ${width}px: ${JSON.stringify(layout)}`);
      await verifyMobileRequestCard(width);
    }
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?visual=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=admin-account-row]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]').length`), 5, 'The reference-size desktop comparison shows five synthetic customer tiers');
    await client.evaluate(`document.querySelector('[data-testid="admin-account-row"]').click()`); await wait(250);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-rental-thread-photo"]').length`), 0, 'Conversation tabs do not use tiny product pictures as icons');
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); await wait(150);
    const workspaceVisualLayout = await client.evaluate(`(()=>{const box=selector=>{const element=document.querySelector(selector);if(!element)return null;const rect=element.getBoundingClientRect();return{left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:rect.width}};const directory=box('[data-testid="admin-customer-directory"]'),chat=box('[data-testid="admin-customer-conversation-pane"]'),profile=box('[data-testid="admin-account-action-rail"]'),crumb=document.querySelector('nav[aria-label="Breadcrumb"]');return{directory,chat,profile,viewportHeight:innerHeight,scrollWidth:document.documentElement.scrollWidth,breadcrumb:!!crumb,brandLink:document.querySelector('a[aria-label="DB Cinema Rentals home"]')?.getAttribute('href')??null,mainTitleCount:[...document.querySelectorAll('h1')].filter(element=>element.getClientRects().length&&element.textContent.trim()==='Customers & members').length,addCustomerButtons:[...document.querySelectorAll('button')].filter(button=>button.getClientRects().length&&/^add customer$/i.test(button.textContent.trim())).length}})()`);
    assert(workspaceVisualLayout.directory&&workspaceVisualLayout.chat&&workspaceVisualLayout.profile,`The three desktop workspace zones render: ${JSON.stringify(workspaceVisualLayout)}`);
    assert(workspaceVisualLayout.directory.right<=workspaceVisualLayout.chat.left+1&&workspaceVisualLayout.chat.right<=workspaceVisualLayout.profile.left+1&&workspaceVisualLayout.profile.left>=0&&workspaceVisualLayout.profile.right<=1440,`The 1440px directory, chat and profile rail stay distinct and inside the viewport: ${JSON.stringify(workspaceVisualLayout)}`);
    assert(workspaceVisualLayout.directory.width>=295&&workspaceVisualLayout.directory.width<=305&&workspaceVisualLayout.chat.width>workspaceVisualLayout.directory.width&&workspaceVisualLayout.chat.width>=600&&workspaceVisualLayout.profile.width>=255&&workspaceVisualLayout.profile.width<=265,`The 1440px reference layout keeps a compact customer list, gives chat over 600px, and keeps the account rail compact: ${JSON.stringify(workspaceVisualLayout)}`);
    assert(workspaceVisualLayout.chat.bottom>=workspaceVisualLayout.viewportHeight-30&&workspaceVisualLayout.scrollWidth<=1440,`The chat uses the available desktop height without page overflow at 1440×900: ${JSON.stringify(workspaceVisualLayout)}`);
    assert.equal(workspaceVisualLayout.breadcrumb,true,'The page uses the clickable management breadcrumb instead of a second page heading');
    assert.equal(workspaceVisualLayout.brandLink,'/','The DB Cinema logo breadcrumb remains the route back to the website');
    assert.equal(workspaceVisualLayout.mainTitleCount,0,'The customer workspace does not repeat its title inside the main layout');
    assert.equal(workspaceVisualLayout.addCustomerButtons,0,'The redundant Add Customer action stays out of the cramped workspace header');
    const directoryToolbar1440 = await client.evaluate(`(()=>{const toolbar=document.querySelector('[data-testid="admin-directory-toolbar"]'),filters=toolbar?.querySelector('[aria-label="Conversation views"]'),buttons=[...(filters?.querySelectorAll('button')??[])],directory=document.querySelector('[data-testid="admin-customer-directory"]'),rect=directory?.getBoundingClientRect();return{toolbarWidth:toolbar?.clientWidth,toolbarScrollWidth:toolbar?.scrollWidth,filtersWidth:filters?.clientWidth,filtersScrollWidth:filters?.scrollWidth,labels:buttons.map(button=>button.textContent.trim()),buttonsFit:buttons.every(button=>{const r=button.getBoundingClientRect();return r.left>=rect.left&&r.right<=rect.right})}})()`);
    assert.deepEqual(directoryToolbar1440.labels,['All','Unread','Starred'],'The customer view filters remain available in the directory toolbar');
    assert(directoryToolbar1440.toolbarWidth>0&&directoryToolbar1440.toolbarScrollWidth<=directoryToolbar1440.toolbarWidth+1&&directoryToolbar1440.filtersScrollWidth<=directoryToolbar1440.filtersWidth+1&&directoryToolbar1440.buttonsFit,`At 1440px the directory toolbar and all filter buttons fit without clipping: ${JSON.stringify(directoryToolbar1440)}`);
    const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-customer-workspace-1440.png", Buffer.from(screenshot.data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false }); await wait(120);
    const wideWorkspaceLayout = await client.evaluate(`(()=>{const box=selector=>{const el=document.querySelector(selector),r=el?.getBoundingClientRect();return r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width}:null};return{directory:box('[data-testid="admin-customer-directory"]'),chat:box('[data-testid="admin-customer-conversation-pane"]'),profile:box('[data-testid="admin-account-action-rail"]'),scrollWidth:document.documentElement.scrollWidth,viewportHeight:innerHeight}})()`);
    assert(wideWorkspaceLayout.directory&&wideWorkspaceLayout.chat&&wideWorkspaceLayout.profile&&wideWorkspaceLayout.directory.width>=355&&wideWorkspaceLayout.directory.width<=365&&wideWorkspaceLayout.profile.width>=295&&wideWorkspaceLayout.profile.width<=305&&wideWorkspaceLayout.chat.width>=650,`At 1600px, directory previews remain readable, the chat stays spacious, and the account rail stays compact: ${JSON.stringify(wideWorkspaceLayout)}`);
    assert(wideWorkspaceLayout.directory.right<=wideWorkspaceLayout.chat.left+1&&wideWorkspaceLayout.chat.right<=wideWorkspaceLayout.profile.left+1&&wideWorkspaceLayout.profile.right<=1600&&wideWorkspaceLayout.chat.bottom>=wideWorkspaceLayout.viewportHeight-30&&wideWorkspaceLayout.scrollWidth<=1600,`The 1600px workspace has no overlapping panes or viewport overflow: ${JSON.stringify(wideWorkspaceLayout)}`);
    const directoryToolbar1600 = await client.evaluate(`(()=>{const toolbar=document.querySelector('[data-testid="admin-directory-toolbar"]'),filters=toolbar?.querySelector('[aria-label="Conversation views"]'),buttons=[...(filters?.querySelectorAll('button')??[])],directory=document.querySelector('[data-testid="admin-customer-directory"]'),rect=directory?.getBoundingClientRect();return{toolbarWidth:toolbar?.clientWidth,toolbarScrollWidth:toolbar?.scrollWidth,filtersWidth:filters?.clientWidth,filtersScrollWidth:filters?.scrollWidth,labels:buttons.map(button=>button.textContent.trim()),buttonsFit:buttons.every(button=>{const r=button.getBoundingClientRect();return r.left>=rect.left&&r.right<=rect.right})}})()`);
    assert.deepEqual(directoryToolbar1600.labels,['All','Unread','Starred'],'The customer view filters remain available at wide desktop sizes');
    assert(directoryToolbar1600.toolbarWidth>0&&directoryToolbar1600.toolbarScrollWidth<=directoryToolbar1600.toolbarWidth+1&&directoryToolbar1600.filtersScrollWidth<=directoryToolbar1600.filtersWidth+1&&directoryToolbar1600.buttonsFit,`At 1600px the directory toolbar and all filter buttons fit without clipping: ${JSON.stringify(directoryToolbar1600)}`);
    const wideScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-customer-workspace-1600.png", Buffer.from(wideScreenshot.data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false }); await wait(120);
    const compactWorkspaceLayout = await client.evaluate(`(()=>{const box=selector=>{const el=document.querySelector(selector),r=el?.getBoundingClientRect();return r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width}:null};return{directory:box('[data-testid="admin-customer-directory"]'),chat:box('[data-testid="admin-customer-conversation-pane"]'),profile:box('[data-testid="admin-account-action-rail"]'),nav:getComputedStyle(document.querySelector('[data-testid="admin-mobile-workspace-nav"]')).display,pane:document.querySelector('[data-testid="admin-accounts"]').dataset.mobilePane,scrollWidth:document.documentElement.scrollWidth,viewportHeight:innerHeight}})()`);
    assert(compactWorkspaceLayout.chat&&compactWorkspaceLayout.chat.width>=900&&compactWorkspaceLayout.profile.width===0&&compactWorkspaceLayout.directory.width===0&&compactWorkspaceLayout.scrollWidth<=1280,`At 1280×800, the responsive chat view is full-width and free of page overflow: ${JSON.stringify(compactWorkspaceLayout)}`);
    fs.writeFileSync("/tmp/dbc-customer-workspace-1280-chat.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
    if(compactWorkspaceLayout.nav==="none") await client.evaluate(`document.querySelector('[data-testid="admin-mobile-conversation-tools"] button:first-child')?.click()`);
    await wait(60);
    const compactDirectoryLayout = await client.evaluate(`(()=>{const nav=document.querySelector('[data-testid="admin-mobile-workspace-nav"]');const directory=document.querySelector('[data-testid="admin-customer-directory"]'),r=directory?.getBoundingClientRect();return{directory:r?{left:r.left,right:r.right,width:r.width}:null,nav:getComputedStyle(nav).display,scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth}})()`);
    assert(compactDirectoryLayout.nav!=="none"&&compactDirectoryLayout.directory?.width>900&&compactDirectoryLayout.scrollWidth<=1280,`At 1280×800, the customer view is available as a clean full-width pane: ${JSON.stringify(compactDirectoryLayout)}`);
    fs.writeFileSync("/tmp/dbc-customer-workspace-1280.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Profile')).click()`); await wait(60);
    const compactProfileLayout = await client.evaluate(`(()=>{const el=document.querySelector('[data-testid="admin-account-action-rail"]'),r=el?.getBoundingClientRect();return{profile:r?{left:r.left,right:r.right,width:r.width}:null,scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth}})()`);
    assert(compactProfileLayout.profile?.width>900&&compactProfileLayout.profile.right<=1280&&compactProfileLayout.scrollWidth<=1280,`At 1280×800, profile controls open in their own full-width pane: ${JSON.stringify(compactProfileLayout)}`);
    fs.writeFileSync("/tmp/dbc-customer-workspace-1280-profile.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 768, height: 1024, deviceScaleFactor: 1, mobile: true }); await wait(120);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Customers'))?.click()`); await wait(60);
    const tabletWorkspaceLayout = await client.evaluate(`(()=>{const box=selector=>{const el=document.querySelector(selector),r=el?.getBoundingClientRect();return r?{left:r.left,right:r.right,width:r.width}:null};return{directory:box('[data-testid="admin-customer-directory"]'),chat:box('[data-testid="admin-customer-conversation-pane"]'),profile:box('[data-testid="admin-account-action-rail"]'),nav:getComputedStyle(document.querySelector('[data-testid="admin-mobile-workspace-nav"]')).display,scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth}})()`);
    assert.equal(tabletWorkspaceLayout.nav,"grid",`At 768px the workspace switches to its explicit customer/chat/profile navigation: ${JSON.stringify(tabletWorkspaceLayout)}`);
    assert(tabletWorkspaceLayout.directory.width>0&&tabletWorkspaceLayout.scrollWidth<=768,`At 768px the customer list fits without horizontal page overflow: ${JSON.stringify(tabletWorkspaceLayout)}`);
    fs.writeFileSync("/tmp/dbc-customer-workspace-768.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-mobile-workspace-nav"] button')].find(button=>button.textContent.includes('Chat')).click()`); await wait(100);
    const tabletChatLayout = await client.evaluate(`(()=>{const el=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),r=el?.getBoundingClientRect();return{chat:r?{left:r.left,right:r.right,width:r.width,height:r.height}:null,scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth}})()`);
    assert(tabletChatLayout.chat&&tabletChatLayout.chat.width>0&&tabletChatLayout.chat.left>=0&&tabletChatLayout.chat.right<=768&&tabletChatLayout.scrollWidth<=768,`At 768px the selected chat uses the full readable pane without clipping or page overflow: ${JSON.stringify(tabletChatLayout)}`);
    fs.writeFileSync("/tmp/dbc-customer-workspace-768-chat.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1672, height: 941, deviceScaleFactor: 1, mobile: false }); await wait(120);
    const referenceWorkspaceLayout = await client.evaluate(`(()=>{const box=selector=>{const el=document.querySelector(selector),r=el?.getBoundingClientRect();return r?{left:r.left,right:r.right,bottom:r.bottom,width:r.width}:null};return{directory:box('[data-testid="admin-customer-directory"]'),chat:box('[data-testid="admin-customer-conversation-pane"]'),profile:box('[data-testid="admin-account-action-rail"]'),scrollWidth:document.documentElement.scrollWidth,viewportHeight:innerHeight}})()`);
    assert(referenceWorkspaceLayout.directory&&referenceWorkspaceLayout.chat&&referenceWorkspaceLayout.profile&&referenceWorkspaceLayout.directory.width>=445&&referenceWorkspaceLayout.chat.width>=625&&referenceWorkspaceLayout.profile.width>=300,`At the 1672×941 reference size all three zones keep readable proportions: ${JSON.stringify(referenceWorkspaceLayout)}`);
    assert(referenceWorkspaceLayout.directory.right<=referenceWorkspaceLayout.chat.left+1&&referenceWorkspaceLayout.chat.right<=referenceWorkspaceLayout.profile.left+1&&referenceWorkspaceLayout.profile.right<=1672&&referenceWorkspaceLayout.chat.bottom>=referenceWorkspaceLayout.viewportHeight-30&&referenceWorkspaceLayout.scrollWidth<=1672,`The 1672×941 reference layout has no overlapping panes or viewport overflow: ${JSON.stringify(referenceWorkspaceLayout)}`);
    fs.writeFileSync("/tmp/dbc-customer-workspace-1672x941.png", Buffer.from((await client.cmd("Page.captureScreenshot", {format:"png"})).data, "base64"));
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens')).click()`); await wait(200);
    assert.deepEqual(await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="rental-items-in-chat"] img')).map(image => image.getAttribute('src'))`), [cameraListingPhoto, lensListingPhoto], 'The selected multi-item rental chat displays the real photo for each exact rented listing');
    const rentalScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-customer-rental-thread-photos.png", Buffer.from(rentalScreenshot.data, "base64"));
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&request-cards=1` });
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-conversation-scope]')`);attempt++)await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-search"], [aria-label="Private Gaffer assistant"]')`),false,'Renter conversations never render admin search or private Gaffer');
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-conversation-scope]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('document.querySelector("[data-conversation-scope]")?.getAttribute("data-role")'), 'renter', 'The customer conversation retains its renter role');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-account-action-rail"], [data-testid="admin-membership-summary"], [data-testid="admin-account-block"], [data-testid="account-credit-submit"], [aria-label="Customer card claims"]')`), false, 'The renter-facing conversation never exposes admin account, membership, restriction, credit or card-claim controls');
    assert.equal(await client.evaluate('!!document.querySelector("aside button")'), true, 'The real renter conversation directory renders');
    assert.equal(await client.evaluate(`document.querySelector('aside button[aria-current="true"]')?.textContent.includes('Account support')`), true, 'The default support conversation is visibly selected');
    assert.equal(await client.evaluate(`document.body.textContent.includes('Sony FX3 with 16–35mm GM Lens') && document.body.textContent.includes('Sony 24–70mm GM + variable ND')`), true, 'The customer directory renders multiple synthetic rental conversations');
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Photo unavailable"]').length`), 0, 'The renter extension flow uses the available listing photos instead of symbol placeholders');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your conversations"] [aria-label="2 unread messages"]')?.textContent`), '2', 'Unread rental counts are labelled for assistive technology');
    for (const width of [320, 390, 768, 1023, 1100, 1500]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 }); await wait(100);
      assert.equal(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, `The renter workspace does not overflow at ${width}px`);
      assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(item=>item.textContent.includes('Request a human'))`), false, `No permanent human-request button appears at ${width}px`);
      if (width >= 768 && width <= 1023) {
        const cardWidth = await client.evaluate(`document.querySelector('[aria-label="Your conversations"] button').getBoundingClientRect().width`);
        assert(cardWidth >= 250 && cardWidth <= 270, `Tablet conversation cards use the designed 260px compact rail at ${width}px: ${cardWidth}`);
        assert(await client.evaluate(`document.querySelector('[data-conversation-scope]').getBoundingClientRect().bottom >= innerHeight - 35`), `The customer chat uses the available tablet height at ${width}px`);
        assert(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea').getBoundingClientRect().bottom <= innerHeight`), `The tablet composer stays visible at ${width}px`);
        if (width === 768) { const image = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-conversation-tablet.png", Buffer.from(image.data, "base64")); }
      }
      if (width === 390) { assert(await client.evaluate(`document.querySelector('[data-conversation-scope]').getBoundingClientRect().bottom >= innerHeight - 30`), 'The customer chat uses the available mobile height'); const image = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-conversation-mobile.png", Buffer.from(image.data, "base64")); }
      if (width === 1500) { const bounds = await client.evaluate(`(()=>{const chat=document.querySelector('[data-conversation-scope]'),parent=chat.parentElement;return {top:chat.getBoundingClientRect().top,bottom:chat.getBoundingClientRect().bottom,parentBottom:parent.getBoundingClientRect().bottom,viewport:innerHeight,border:getComputedStyle(chat).borderTopWidth}})()`); assert(bounds.bottom >= bounds.viewport - 30, `The renter chat uses the available height: ${JSON.stringify(bounds)}`); assert.equal(bounds.border,'1px','The customer chat has a framed workspace like the admin conversation'); }
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true }); await wait(120);
    await client.evaluate(`document.querySelector('[data-conversation-scope]') && [...document.querySelectorAll('aside button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens')).click()`);
    await wait(220);
    const selectedRentalMobile = await client.evaluate(`(()=>{const box=s=>{const e=document.querySelector(s);if(!e)return null;const r=e.getBoundingClientRect();return{top:r.top,bottom:r.bottom,height:r.height,left:r.left,right:r.right}};const directory=document.querySelector('[aria-label="Your conversations"]');return{overflow:document.documentElement.scrollWidth>innerWidth,directory:directory&&{scroll:directory.scrollWidth,client:directory.clientWidth,snap:getComputedStyle(directory).scrollSnapType},handover:box('[data-testid="renter-handover-details"]'),messages:box('[aria-label="Rental conversation"]'),composer:box('[data-testid="renter-chat-composer"]'),actions:box('[data-testid="renter-chat-controls"]'),address:!!document.querySelector('[data-testid="renter-handover-details"] strong'),phone:!!document.querySelector('[data-testid="renter-handover-details"] a[href^="tel:"]'),pickupAddressInText:document.body.innerText.includes('The Grand Building')}})()`);
    assert.equal(selectedRentalMobile.overflow, false, `Selected renter chat fits a 390px phone: ${JSON.stringify(selectedRentalMobile)}`);
    assert.equal(selectedRentalMobile.handover, null, `This synthetic booking has no verified provenance or pickup-valid verification, so its handover panel stays hidden: ${JSON.stringify(selectedRentalMobile)}`);
    assert.equal(selectedRentalMobile.address || selectedRentalMobile.phone || selectedRentalMobile.pickupAddressInText, false, `An awaiting-verification renter sees neither pickup address nor Leo's phone: ${JSON.stringify(selectedRentalMobile)}`);
    assert(selectedRentalMobile.messages && selectedRentalMobile.messages.height >= 200, `Rental messages keep useful height on mobile: ${JSON.stringify(selectedRentalMobile)}`);
    assert(selectedRentalMobile.composer && selectedRentalMobile.composer.top >= 0 && selectedRentalMobile.composer.bottom <= 900, `The message composer remains docked inside the phone viewport: ${JSON.stringify(selectedRentalMobile)}`);
    const selectedRentalMobileScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-selected-mobile.png", Buffer.from(selectedRentalMobileScreenshot.data, "base64"));
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=1&request-cards=1&authorized-handover=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`!![...document.querySelectorAll('aside button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`); attempt++) await wait(50);
    await client.evaluate(`([...document.querySelectorAll('aside button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))?.click())`);
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope')==='rental:renter-camera'&&!!document.querySelector('[data-testid="renter-handover-details"]')`); attempt++) await wait(50);
    const authorizedFixture = await client.evaluate(`(()=>{const booking=window.__authorizedHandoverFixture,now=Date.now();return{status:booking.status,paid:booking.paidConfirmedAt<=now,verified:booking.idVerifyStatus==='verified'&&booking.verificationProvider==='didit'&&booking.idVerificationSource==='didit'&&['identity','selfie','address'].every(key=>booking.verificationChecks?.[key]==='approved'),validAtPickup:booking.idVerifiedAt+90*86400000>booking.start,handover:!!booking.handoverDetails}})()`);
    assert.deepEqual(authorizedFixture,{status:'confirmed',paid:true,verified:true,validAtPickup:true,handover:true},`The positive contact screenshot uses a valid paid, verified and confirmed fixture: ${JSON.stringify(authorizedFixture)}`);
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false }); await wait(150);
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope')`), 'rental:renter-camera', 'Selecting a rental opens that rental conversation');
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Rental management controls"], [aria-label="Conversation actions"], [aria-label="Star customer"]')`), false, 'The selected rental does not expose admin controls');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-cancel"] button') && !document.querySelector('[data-testid="renter-chat-controls"]')`), true, 'Only the selected rental shows its saved chat action, with no permanent action menu');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"] a[href^="tel:"]')?.getAttribute('href')`), 'tel:+447933019849', 'The verified, paid, confirmed booking shows Leo’s call action');
    assert(await client.evaluate(`document.querySelector('[data-conversation-scope]').getBoundingClientRect().bottom >= innerHeight - 30`), 'The selected rental chat also fills the available desktop height');
    const renterScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-conversation-desktop.png", Buffer.from(renterScreenshot.data, "base64"));
    for (const width of [320, 390, 768, 1024, 1280, 1440]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 }); await wait(100);
      assert.equal(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, `The selected rental has no horizontal overflow at ${width}px`);
      assert.equal(await client.evaluate(`(()=>{const input=document.querySelector('[data-conversation-scope] textarea');const rect=input.getBoundingClientRect();return rect.width>150&&rect.left>=0&&rect.right<=innerWidth})()`), true, `The selected rental composer remains usable at ${width}px`);
      if (width <= 390) assert.equal(await client.evaluate(`(()=>{const rect=document.querySelector('[data-testid="renter-chat-composer"]')?.getBoundingClientRect();return !!rect&&rect.top>=0&&rect.bottom<=innerHeight})()`), true, `The selected renter composer remains vertically visible at ${width}px`);
      if (width === 1280) assert.equal(await client.evaluate(`(()=>{const shell=document.querySelector('[data-management-role="renter"][data-management-screen="messages"]'),composer=shell?.querySelector('[data-testid="renter-chat-composer"]'),rect=composer?.getBoundingClientRect(),controls=[...(composer?.querySelectorAll('textarea,button')??[])].map(element=>element.getBoundingClientRect()).filter(box=>box.height>0);return !!rect&&rect.top>=0&&rect.bottom<=innerHeight+1&&controls.length>=3&&controls.every(box=>box.top>=0&&box.bottom<=innerHeight+1);})()`), true, 'The renter ManagementShell keeps the complete desktop composer and all controls visible at 1280×900');
      if (width === 390) { const mobileRentalScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-rental-mobile.png", Buffer.from(mobileRentalScreenshot.data, "base64")); }
      const responsiveRentalScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(`/tmp/dbc-renter-rental-layout-${width}.png`, Buffer.from(responsiveRentalScreenshot.data, "base64"));
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 900, deviceScaleFactor: 1, mobile: true }); await wait(100);
    await client.evaluate(`document.querySelector('[data-message-id="request-cancel"] button').click()`); await wait(50);
    const cancellationText = await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"]')?.textContent ?? ''`);
    assert.equal(cancellationText.includes('More than 7 London calendar days before the first item starts.') && cancellationText.includes('Original payment method') && cancellationText.includes('Used account credit is restored.') && cancellationText.includes('100% account credit') && cancellationText.includes('Valid for 365 days.'), true, `The accepted v21 cancellation terms show the exact full-refund window and settlement options: ${cancellationText}`);
    const cancellationControlLayout = await client.evaluate(`(()=>{const root=document.querySelector('[data-testid="renter-rental-tools"]'),form=root?.querySelector('form'),submit=form?.querySelector('button[type="submit"],button:not([type])');const r=submit?.getBoundingClientRect();return{overflow:document.documentElement.scrollWidth>innerWidth,form:form&&{top:form.getBoundingClientRect().top,bottom:form.getBoundingClientRect().bottom,scrollHeight:form.scrollHeight,clientHeight:form.clientHeight,overflowY:getComputedStyle(form).overflowY},submit:r&&{top:r.top,bottom:r.bottom,left:r.left,right:r.right},height:innerHeight}})()`);
    assert.equal(cancellationControlLayout.overflow, false, `The cancellation request stays within a 320px phone without horizontal overflow: ${JSON.stringify(cancellationControlLayout)}`);
    await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button[type="submit"], [data-testid="renter-rental-tools"] form button:not([type])').scrollIntoView({block:'nearest',behavior:'instant'})`);
    const reachableCancellation = await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="renter-rental-tools"] form button[type="submit"], [data-testid="renter-rental-tools"] form button:not([type])'),rect=button.getBoundingClientRect(),scroller=document.querySelector('[aria-label="Rental conversation"]'),root=document.querySelector('[data-testid="renter-rental-tools"]'),scrollRect=scroller.getBoundingClientRect();return{visible:rect.top>=0&&rect.bottom<=innerHeight,button:{top:rect.top,bottom:rect.bottom},scroll:{top:scrollRect.top,bottom:scrollRect.bottom,scrollTop:scroller.scrollTop,scrollHeight:scroller.scrollHeight,clientHeight:scroller.clientHeight},actions:{top:root.getBoundingClientRect().top,bottom:root.getBoundingClientRect().bottom,open:root.open}}})()`);
    assert.equal(reachableCancellation.visible, true, `The cancellation action button can be brought into the 320px viewport: ${JSON.stringify({cancellationControlLayout,reachableCancellation})}`);
    const mobileCancellationScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-cancellation-options-mobile-320.png", Buffer.from(mobileCancellationScreenshot.data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true }); await wait(100);
    await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button[type="submit"], [data-testid="renter-rental-tools"] form button:not([type])').scrollIntoView({block:'nearest',behavior:'instant'})`);
    const reachableCancellation390 = await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="renter-rental-tools"] form button[type="submit"], [data-testid="renter-rental-tools"] form button:not([type])'),rect=button.getBoundingClientRect(),dialog=document.querySelector('[data-testid="renter-request-overlay"] [role="dialog"]')?.getBoundingClientRect();return{visible:rect.top>=0&&rect.bottom<=innerHeight,left:rect.left>=0,right:rect.right<=innerWidth,overflow:document.documentElement.scrollWidth>innerWidth,button:{top:rect.top,bottom:rect.bottom},dialog:dialog&&{top:dialog.top,bottom:dialog.bottom}}})()`);
    assert.equal(reachableCancellation390.visible && reachableCancellation390.left && reachableCancellation390.right && !reachableCancellation390.overflow, true, `The cancellation action remains reachable at 390px: ${JSON.stringify(reachableCancellation390)}`);
    const mobileCancellation390Screenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-cancellation-options-mobile-390.png", Buffer.from(mobileCancellation390Screenshot.data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 900, deviceScaleFactor: 1, mobile: true }); await wait(100);
    await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button[type="submit"], [data-testid="renter-rental-tools"] form button:not([type])').scrollIntoView({block:'nearest',behavior:'instant'})`);
    assert.equal(await client.evaluate(`!![...document.querySelectorAll('[data-testid="renter-rental-tools"] label')].find(label=>label.textContent.includes('100% account credit'))`), true, 'The renter can choose only the settlement options in the accepted terms');
    const cancellationOptionsScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-cancellation-options.png", Buffer.from(cancellationOptionsScreenshot.data, "base64"));
    await client.evaluate(`([...document.querySelectorAll('[data-testid="renter-rental-tools"] label')].find(label=>label.textContent.includes('100% account credit')).querySelector('input').click())`);
    await client.evaluate(`(()=>{const field=document.querySelector('[aria-label="Cancellation request details"]'),setValue=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;setValue.call(field,'My plans have changed');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await client.evaluate(`([...document.querySelectorAll('[data-testid="renter-rental-tools"] button')].find(button=>button.textContent.includes('Request cancellation')).click())`);
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='rentalRequests.submit'&&call.args.kind==='cancel')`); attempt++) await wait(50);
    const cancellationRequest = await client.evaluate(`window.__mutationCalls.find(call=>call.ref==='rentalRequests.submit'&&call.args.kind==='cancel')?.args`);
    assert.equal(cancellationRequest?.detail, 'My plans have changed', 'The request stores the renter reason separately from the settlement choice');
    assert.equal(cancellationRequest?.cancellationChoice, 'credit', 'The selected account-credit option is saved explicitly for admin settlement');
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='checkout.cancelByCustomer')`), false, 'A confirmed renter cancellation never calls the direct-cancel endpoint');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"]').textContent`), /team approval/i, 'The renter sees that their request is pending team approval');
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] header img[alt="DB Cinema team"]')?.getAttribute('src')`), '/db-cinema-aperture-blue.png', 'The customer-facing team avatar uses the team image, not the renter identity');
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true }); await wait(100);
    await client.evaluate(`window.__attachmentRequests=[];window.fetch=async(url)=>{const attachmentUrl=new URL(url,location.href);window.__attachmentUploadOrigin=attachmentUrl.origin;window.__attachmentRequests.push(attachmentUrl.searchParams.get('key'));return {ok:false,status:503}}`);
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope] input[type=file]').accept`), CHAT_ATTACHMENT_ACCEPT, 'The picker exposes only the authoritative supported image and plain-text types');
    await client.evaluate(`(()=>{const input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File(['Pickup note'], 'pickup.txt', {type:'text/plain'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await wait(100);
    assert.equal(await client.evaluate('window.__attachmentRequests.length'), 1, 'A TXT attachment reaches the server upload path');
    assert.equal(await client.evaluate('window.__attachmentUploadOrigin'), await client.evaluate('location.origin'), 'Uploads use the configured Convex HTTP site');
    await client.evaluate(`(()=>{const input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File(['%PDF-'],'fixture.pdf',{type:'application/pdf'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await wait(100);
    assert((await client.evaluate(`document.querySelector('[role=alert]').textContent`)).startsWith(CHAT_ATTACHMENT_HELP), 'Unsupported files show the shared attachment policy and available recovery links');
    assert.equal(await client.evaluate('window.__attachmentRequests.length'), 1, 'A PDF is rejected before any upload');
    await client.evaluate(`window.__uploadStatus=409;window.fetch=async()=>new Response(null,{status:window.__uploadStatus});(()=>{const input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File(['New pickup note'],'new-note.txt',{type:'text/plain'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    for(let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`);attempt++)await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="chat-attachment-upload-status"]')?.textContent`),/File check in progress.*Retry same file/);
    await client.evaluate(`window.__uploadStatus=413;document.querySelector('[data-testid="chat-attachment-retry"]').click()`);
    for(let attempt=0;attempt<50&&!await client.evaluate(`[...document.querySelectorAll('[data-conversation-scope] [role=alert]')].some(alert=>alert.textContent.includes('TXT file up to 1 MB'))`);attempt++)await wait(50);
    assert.match(await client.evaluate(`[...document.querySelectorAll('[data-conversation-scope] [role=alert]')].map(alert=>alert.textContent).join(' ')`),/Choose a TXT file up to 1 MB/);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="chat-attachment-retry"]')`),false,'A definite rejection ends the original retry');
    await client.evaluate(`window.fetch=async(url)=>{window.__attachmentRequests.push(new URL(url,location.href).searchParams.get('key'));return {ok:false,status:503}}`);
    await client.evaluate('window.__attachmentRequests=[]');
    const chooseAttachment = async content => { await client.evaluate(`(()=>{const input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File([${JSON.stringify(content)}],'same.png',{type:'image/png',lastModified:123}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`); for(let attempt=0;attempt<50 && await client.evaluate(`document.querySelector('[aria-label="Attach a JPG, PNG, WebP image or TXT file. 10 MB max; TXT up to 1 MB."]')?.disabled`);attempt++)await wait(50); await wait(100); };
    await chooseAttachment('first'); await chooseAttachment('other'); await chooseAttachment('first');
    const keys = await client.evaluate('window.__attachmentRequests');
    assert.equal(keys.length,3,'Each synthetic upload reaches the simulated transport');
    assert.notEqual(keys[0],keys[1],'Different file bytes do not reuse a pending retry key even with identical metadata');
    assert.equal(keys[0],keys[2],'Retrying identical bytes retains the original request key');
    await client.evaluate(`window.__phoneAttempts=[];window.__phoneDecodes=0;window.__savedBitmap=window.createImageBitmap;window.createImageBitmap=(...args)=>{window.__phoneDecodes++;return window.__savedBitmap(...args)};window.fetch=async(url,options)=>{window.__phoneAttempts.push({key:new URL(url,location.href).searchParams.get('key'),bytes:Array.from(new Uint8Array(await options.body.arrayBuffer())),type:options.body.type});return {ok:window.__phoneAttempts.length===3,status:window.__phoneAttempts.length===1?409:window.__phoneAttempts.length===2?503:200}}`);
    await client.evaluate(`(async()=>{const canvas=document.createElement('canvas');canvas.width=3;canvas.height=3;canvas.getContext('2d').fillRect(0,0,3,3);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));const input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File([blob],'phone.heic',{type:'image/heic'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    assert(await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-send"]')`),'Phone-photo conversion requires explicit renter consent');
    await client.evaluate(`document.querySelector('[data-testid="phone-photo-send"]').click()`);
    for(let attempt=0;attempt<50&&!await client.evaluate(`window.__phoneAttempts.length>=1 && !!document.querySelector('[data-testid="chat-attachment-retry"]')`);attempt++)await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="chat-attachment-retry"]').click()`);
    for(let attempt=0;attempt<50&&!await client.evaluate(`window.__phoneAttempts.length>=2 && !!document.querySelector('[data-testid="chat-attachment-retry"]:not(:disabled)')`);attempt++)await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="chat-attachment-retry"]').click()`);
    for(let attempt=0;attempt<50&&await client.evaluate('window.__phoneAttempts.length')<3;attempt++)await wait(50);
    const phoneRetries = await client.evaluate('({attempts:window.__phoneAttempts,decodes:window.__phoneDecodes})');
    assert.equal(phoneRetries.decodes,1,'A pending or uncertain retry does not decode the phone photo again');
    assert.equal(phoneRetries.attempts.length,3);
    assert(phoneRetries.attempts.every(attempt=>attempt.type==='image/png'&&attempt.key===phoneRetries.attempts[0].key&&JSON.stringify(attempt.bytes)===JSON.stringify(phoneRetries.attempts[0].bytes)),'All retries send the exact same normalized PNG and idempotency key');
    await client.evaluate('window.createImageBitmap=window.__savedBitmap');
    await client.evaluate(`window.__reloadAttempt=null;window.fetch=async(url,options)=>{window.__reloadAttempt={key:new URL(url,location.href).searchParams.get('key'),bytes:Array.from(new Uint8Array(await options.body.arrayBuffer()))};return {ok:false,status:503}}`);
    const reloadPhoto = await client.evaluate(`(async()=>{const canvas=document.createElement('canvas');canvas.width=4;canvas.height=4;canvas.getContext('2d').fillRect(0,0,4,4);return canvas.toDataURL('image/png').split(',')[1]})()`);
    const chooseReloadPhoto = async () => {await client.evaluate(`(()=>{const input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer(),bytes=Uint8Array.from(atob(${JSON.stringify(reloadPhoto)}),char=>char.charCodeAt(0));files.items.add(new File([bytes],'reload.heic',{type:'image/heic'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);assert(await client.evaluate(`!!document.querySelector('[data-testid="phone-photo-send"]')`),'The renter explicitly approves phone-photo preparation');await client.evaluate(`document.querySelector('[data-testid="phone-photo-send"]').click()`);};
    await chooseReloadPhoto();
    for(let attempt=0;attempt<50&&!await client.evaluate('!!window.__reloadAttempt');attempt++)await wait(50);
    const beforeReload = await client.evaluate('window.__reloadAttempt');
    await client.cmd('Page.reload');
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-conversation-scope] input[type=file]")');attempt++)await wait(100);
    for(let attempt=0;attempt<100&&!await client.evaluate(`[...document.querySelectorAll('aside button')].some(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`);attempt++)await wait(100);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('aside button')].some(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens'))`),true,'The renter rental selector is ready after reload');
    await client.evaluate(`[...document.querySelectorAll('aside button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens')).click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope')==='rental:renter-camera' && !!document.querySelector('[data-conversation-scope] input[type=file]')`);attempt++)await wait(100);
    const reloadConversation = await client.evaluate(`({url:location.href,visibility:document.visibilityState,scope:document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope')??null,attachment:!!document.querySelector('[data-conversation-scope] input[type=file]'),unavailable:!!document.querySelector('[data-testid="chat-attachments-unavailable"]'),alerts:[...document.querySelectorAll('[role=alert]')].map(node=>node.textContent),body:document.body.innerText.slice(0,800)})`);
    assert.equal(reloadConversation.scope,'rental:renter-camera',`The renter conversation must reopen after reload: ${JSON.stringify(reloadConversation)}`);
    assert.equal(reloadConversation.attachment,true,`The attachment control must be available after reload: ${JSON.stringify(reloadConversation)}`);
    await client.evaluate(`window.__reloadAttempt=null;window.fetch=async(url,options)=>{window.__reloadAttempt={key:new URL(url,location.href).searchParams.get('key'),bytes:Array.from(new Uint8Array(await options.body.arrayBuffer()))};return {ok:true,status:200}}`);
    await chooseReloadPhoto();
    for(let attempt=0;attempt<50&&!await client.evaluate('!!window.__reloadAttempt');attempt++)await wait(50);
    const afterReload = await client.evaluate('window.__reloadAttempt');
    assert.equal(afterReload.key,beforeReload.key,'The same pending source reuses its upload key after a same-tab reload');
    assert.deepEqual(afterReload.bytes,beforeReload.bytes,'The synthetic decoded photo produces the same normalized bytes across reload');
    await client.evaluate(`window.__cleanedUpload=null;window.__cleanCalls=0;window.fetch=async(url,options)=>{window.__cleanCalls++;if(window.__cleanCalls===1)return {ok:false,status:422};window.__cleanedUpload=options.body;return {ok:true,status:200}}`);
    await client.evaluate(`(async()=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;const context=canvas.getContext('2d');context.fillStyle='#cd3456';context.fillRect(0,0,2,2);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));const input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File([blob,'metadata-to-remove'],'photo.png',{type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    for(let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[data-testid="clean-copy-send"]')`);attempt++)await wait(50);
    assert.match(await client.evaluate('document.querySelector("[data-conversation-scope]").textContent'),/original stays unchanged/i,'The opt-in explains that the original image will not be altered');
    const cleanCardBounds = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="clean-copy-option"]'),button=document.querySelector('[data-testid="clean-copy-send"]'),rect=card?.getBoundingClientRect(),action=button?.getBoundingClientRect();return{cardHeight:rect?.height,actionVisible:!!action&&action.top>=0&&action.bottom<=innerHeight}})()`);
    assert(cleanCardBounds.actionVisible&&cleanCardBounds.cardHeight<=160,`The compact clean-copy card fits above the mobile composer: ${JSON.stringify(cleanCardBounds)}`);
    const mobileComposerBounds = await client.evaluate(`(()=>{const input=document.querySelector('[data-conversation-scope] textarea'),rect=input.getBoundingClientRect();return {top:rect.top,bottom:rect.bottom,innerHeight,visualHeight:visualViewport?.height,scrollY,documentHeight:document.documentElement.scrollHeight}})()`);
    assert(mobileComposerBounds.top >= 0 && mobileComposerBounds.bottom <= mobileComposerBounds.innerHeight, `The mobile composer remains visible with the cleaned-copy option: ${JSON.stringify(mobileComposerBounds)}`);
    const cleanOptionScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-chat-clean-copy-mobile.png", Buffer.from(cleanOptionScreenshot.data, "base64"));
    for (const height of [900, 700]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1440, height, deviceScaleFactor: 1, mobile: false }); await wait(100);
      await client.evaluate(`document.querySelector('[data-management-screen="messages"]')?.scrollTo(0,0)`); await wait(60);
      const desktopComposerBounds = await client.evaluate(`(()=>{const nodes=[...document.querySelectorAll('[data-testid="clean-copy-send"]')].concat(document.querySelector('[data-conversation-scope] textarea')),shell=document.querySelector('[data-management-screen="messages"]'),scope=document.querySelector('[data-conversation-scope]'),composer=document.querySelector('[data-conversation-scope] textarea')?.closest('form')?.parentElement,box=node=>{const rect=node?.getBoundingClientRect();return rect?{top:rect.top,bottom:rect.bottom,height:rect.height}:null},ancestors=[];for(let node=scope;node&&ancestors.length<8;node=node.parentElement)ancestors.push({tag:node.tagName,id:node.id,className:typeof node.className==='string'?node.className:'',box:box(node),display:getComputedStyle(node).display,overflow:getComputedStyle(node).overflow,minHeight:getComputedStyle(node).minHeight});return {innerHeight,visualHeight:visualViewport?.height,scrollY,documentHeight:document.documentElement.scrollHeight,shellScrollTop:shell?.scrollTop,shell:box(shell),conversation:box(scope),composer:box(composer),elements:nodes.map(box),ancestors}})()`);
      if (height === 900) { const cleanDesktopScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-chat-clean-copy-1440x900-debug.png", Buffer.from(cleanDesktopScreenshot.data, "base64")); }
      assert(desktopComposerBounds.elements.length === 2 && desktopComposerBounds.elements.every(rect=>rect&&rect.top>=0&&rect.bottom<=desktopComposerBounds.innerHeight) && desktopComposerBounds.shellScrollTop===0, `The cleaned-copy choice and composer fit at 1440×${height}: ${JSON.stringify(desktopComposerBounds)}`);
      const cleanDesktopScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(`/tmp/dbc-chat-clean-copy-1440x${height}.png`, Buffer.from(cleanDesktopScreenshot.data, "base64"));
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true }); await wait(100);
    await client.evaluate(`document.querySelector('[data-testid="clean-copy-send"]').click()`);
    for(let attempt=0;attempt<50&&!await client.evaluate('!!window.__cleanedUpload');attempt++)await wait(50);
    const cleaned = await client.evaluate(`(async()=>{const file=window.__cleanedUpload;if(!file)return null;const bytes=new Uint8Array(await file.arrayBuffer()),bitmap=await createImageBitmap(file),canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;const context=canvas.getContext('2d');context.drawImage(bitmap,0,0);const pixel=[...context.getImageData(0,0,1,1).data];bitmap.close();return {name:file.name,type:file.type,width:canvas.width,height:canvas.height,pixel,hasMetadata:new TextDecoder().decode(bytes).includes('metadata-to-remove')}})()`);
    assert.deepEqual(cleaned,{name:'photo-cleaned.png',type:'image/png',width:2,height:2,pixel:[205,52,86,255],hasMetadata:false},'The explicitly requested copy retains the rendered pixels and removes trailing metadata');
    const cleanedBytes = await client.evaluate(`(async()=>btoa(String.fromCharCode(...new Uint8Array(await window.__cleanedUpload.arrayBuffer()))))()`);
    await require('../services/chat-scanner/scanner.cjs').validateStructure(Buffer.from(cleanedBytes, 'base64'), '/dev/shm');
    await client.evaluate(`window.__originalBitmap=window.createImageBitmap;window.createImageBitmap=undefined;window.__cleanedUpload=null;window.__cleanCalls=0`);
    await client.evaluate(`(async()=>{const canvas=document.createElement('canvas');canvas.width=1;canvas.height=1;canvas.getContext('2d').fillRect(0,0,1,1);const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));const input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File([blob],'fallback.png',{type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    for(let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[data-testid="clean-copy-send"]')`);attempt++)await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="clean-copy-send"]').click()`);
    for(let attempt=0;attempt<50&&!await client.evaluate('!!window.__cleanedUpload');attempt++)await wait(50);
    assert.equal(await client.evaluate('window.__cleanedUpload?.name'),'fallback-cleaned.png','The image-element fallback works without createImageBitmap');
    await client.evaluate('window.createImageBitmap=window.__originalBitmap');
    const rotated = await require('sharp')({create:{width:2,height:3,channels:3,background:'#ad4b75'}}).jpeg().withMetadata({orientation:6}).toBuffer();
    await client.evaluate(`window.__cleanedUpload=null;window.__cleanCalls=0;(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(rotated.toString('base64'))}),char=>char.charCodeAt(0)),input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File([bytes],'rotated.jpg',{type:'image/jpeg'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    for(let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[data-testid="clean-copy-send"]')`);attempt++)await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="clean-copy-send"]').click()`);
    for(let attempt=0;attempt<50&&!await client.evaluate('!!window.__cleanedUpload');attempt++)await wait(50);
    assert.deepEqual(await client.evaluate(`(async()=>{const bitmap=await createImageBitmap(window.__cleanedUpload);const size=[bitmap.width,bitmap.height];bitmap.close();return size})()`),[3,2],'Cleaned copies apply EXIF orientation before removing metadata');
    await client.evaluate(`window.__cleanedUpload=null;window.__cleanCalls=0;window.createImageBitmap=undefined;(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(rotated.toString('base64'))}),char=>char.charCodeAt(0)),input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File([bytes],'rotated-fallback.jpg',{type:'image/jpeg'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    for(let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[data-testid="clean-copy-send"]')`);attempt++)await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="clean-copy-send"]').click()`);
    for(let attempt=0;attempt<50&&!await client.evaluate('!!window.__cleanedUpload');attempt++)await wait(50);
    await client.evaluate('window.createImageBitmap=window.__originalBitmap');
    assert.deepEqual(await client.evaluate(`(async()=>{const bitmap=await createImageBitmap(window.__cleanedUpload);const size=[bitmap.width,bitmap.height];bitmap.close();return size})()`),[3,2],'The image-element fallback also applies EXIF orientation');
    await client.evaluate(`window.__cleanCalls=0;window.__cleanUrls=[];window.fetch=async(url,options)=>{window.__cleanCalls++;window.__cleanUrls.push(String(url));return {ok:window.__cleanCalls>1,status:window.__cleanCalls>1?200:422}};window.__releaseBitmap=null;window.createImageBitmap=(...args)=>new Promise(resolve=>{window.__releaseBitmap=()=>window.__originalBitmap(...args).then(resolve)});(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(rotated.toString('base64'))}),char=>char.charCodeAt(0)),input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File([bytes],'scope.jpg',{type:'image/jpeg'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    for(let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[data-testid="clean-copy-send"]')`);attempt++)await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="clean-copy-send"]').click()`);
    for(let attempt=0;attempt<50&&!await client.evaluate('!!window.__releaseBitmap');attempt++)await wait(50);
    await client.evaluate(`[...document.querySelectorAll('aside button')].find(button=>button.textContent.includes('Account support')).click();window.__releaseBitmap();window.createImageBitmap=window.__originalBitmap`); await wait(300);
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope')`),'rental:renter-camera','Switching conversations is blocked while the renter upload is converting');
    assert.equal(await client.evaluate('window.__cleanCalls'),2,'The renter’s conversion continues in its original conversation');
    assert.equal(await client.evaluate(`new URL(window.__cleanUrls[1],location.href).searchParams.get('bookingId')`),'renter-camera','The converted image is uploaded only to its original rental');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visual=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Customer conversations"]')`);attempt++)await wait(100);
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 with 16–35mm GM Lens')).click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope')?.startsWith('rental:') && !!document.querySelector('[data-conversation-scope] input[type=file]')`);attempt++)await wait(100);
    await client.evaluate(`window.__adminCalls=0;window.__adminBitmap=window.createImageBitmap;window.__adminRelease=null;window.fetch=async()=>{window.__adminCalls++;return {ok:false,status:422}};window.createImageBitmap=(...args)=>new Promise(resolve=>{window.__adminRelease=()=>window.__adminBitmap(...args).then(resolve)});(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(rotated.toString('base64'))}),char=>char.charCodeAt(0)),input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File([bytes],'admin-scope.jpg',{type:'image/jpeg'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    for(let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[data-testid="clean-copy-send"]')`);attempt++)await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="clean-copy-send"]').click()`);
    for(let attempt=0;attempt<50&&!await client.evaluate('!!window.__adminRelease');attempt++)await wait(50);
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support')).click();window.__adminRelease();window.createImageBitmap=window.__adminBitmap`);await wait(300);
    assert.match(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope')`),/^support:/,'Admin switch opens account support');
    assert.equal(await client.evaluate('window.__adminCalls'),1,'Admin switch invalidates a conversion before its fetch can run');
    await client.evaluate(`window.__adminCalls=0;window.__adminRelease=null;window.createImageBitmap=(...args)=>new Promise(resolve=>{window.__adminRelease=()=>window.__adminBitmap(...args).then(resolve)});(()=>{const bytes=Uint8Array.from(atob(${JSON.stringify(rotated.toString('base64'))}),char=>char.charCodeAt(0)),input=document.querySelector('[data-conversation-scope] input[type=file]'),files=new DataTransfer();files.items.add(new File([bytes],'admin-customer.jpg',{type:'image/jpeg'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    for(let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[data-testid="clean-copy-send"]')`);attempt++)await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="clean-copy-send"]').click()`);
    for(let attempt=0;attempt<50&&!await client.evaluate('!!window.__adminRelease');attempt++)await wait(50);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-customer-list"] button')].find(button=>button.textContent.includes('Riley Chen')).click();window.__adminRelease();window.createImageBitmap=window.__adminBitmap`);await wait(300);
    assert.match(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope')`),/account-riley/,'Changing customer opens the new account');
    assert.equal(await client.evaluate('window.__adminCalls'),1,'Changing customer invalidates the old account’s conversion before fetch');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=2` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-conversation-scope]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Star customer"], [aria-label="Conversation actions"], [aria-label="Rental management controls"]')`), false, 'Even an incorrectly supplied admin identity cannot expose admin controls to a renter');
    assert.equal(await client.evaluate('document.body.textContent.includes("Private customer")'), false, 'The renter view does not render a supplied admin identity');
    assert.equal(await client.evaluate('!!document.querySelector("[data-private-portrait]")'), false, 'The renter view cannot render a supplied private portrait');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="renter-handover-details"]')`), false, 'Support chats never render gated rental handover details');
    assert.equal(await client.evaluate(`["The Grand Building","Trafalgar Square","+44 7933 019849"].some(value=>document.body.innerText.includes(value))`), false, 'Support chats do not leak a pickup address or renter-only call number');
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Add an emoji"]')`), true, 'The renter receives the shared chat presentation');
    assert.equal(await client.evaluate('document.querySelector("[data-conversation-scope]").textContent.includes("Request a human")'), false, 'A human-request button is not shown without an offer');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=2&catalogue=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=gaffer-catalogue-card]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=gaffer-catalogue-card]").length'), 1, 'A safe catalogue result renders as a chat card');
    const catalogueCopy = await client.evaluate('document.querySelector("[data-testid=gaffer-catalogue-card]").textContent');
    assert.match(catalogueCopy, /Sony FX3 with 16–35mm GM Lens/);
    assert.match(catalogueCopy, /1 available/);
    assert.match(catalogueCopy, /£88.00/, 'The renter card shows the verified date-window quote and availability');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=gaffer-catalogue-card-link]").getAttribute("href")'), '/gear/sony-fx3', 'The card links to the actual catalogue item');
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`(()=>{const image=document.querySelector('[data-testid="gaffer-catalogue-card"] img');return Boolean(image?.complete&&image.naturalWidth>0)})()`); attempt++) await wait(100);
    assert.equal(await client.evaluate(`(()=>{const image=document.querySelector('[data-testid="gaffer-catalogue-card"] img');return Boolean(image?.complete&&image.naturalWidth>0&&image.alt.startsWith('Sony FX3 with 16–35mm GM Lens'))})()`), true, 'A Gaffer catalogue suggestion displays the real listing photo, not a placeholder');
    const catalogueLayout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-catalogue-card"]').getBoundingClientRect();return {overflow:document.documentElement.scrollWidth>innerWidth,left:card.left,right:card.right,width:card.width}})()`);
    assert.equal(catalogueLayout.overflow, false, 'The catalogue card does not widen the chat page');
    const catalogueImage=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync("/tmp/dbc-gaffer-catalogue-card.png",Buffer.from(catalogueImage.data,"base64"));
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=2&handoff=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-testid=human-handoff-offer]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=human-handoff-offer]").length'), 1, 'A structured Gaffer offer produces one chat-native action');
    const handoffCopy = await client.evaluate(`(()=>{const offer=document.querySelector('[data-testid="human-handoff-offer"]'),bubble=offer?.closest('[data-message-id]')?.querySelector('.management-conversation-message-copy');return{copy:bubble?.innerText??'',title:offer?.querySelector('p')?.textContent??'',button:offer?.querySelector('button')?.textContent??''}})()`);
    assert(!handoffCopy.copy.includes('I can ask the team to help')&&handoffCopy.title==='Team support'&&handoffCopy.button.includes('Ask the team'), `A generic escalation sentence is not repeated beside its action: ${JSON.stringify(handoffCopy)}`);
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'), false, 'The chat does not infer the opening notification prompt from a recent Gaffer exchange without a persisted anchor');
    assert.equal(await client.evaluate('window.__mutationCalls.filter(call=>call.ref==="chat.requestHuman").length'), 0, 'Merely offering help never requests a human');
    await client.evaluate('document.querySelector("[data-testid=human-handoff-offer]").scrollIntoView({block:"center",behavior:"instant"})');await wait(80);const handoffImage=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync("/tmp/dbc-chat-human-offer.png",Buffer.from(handoffImage.data,"base64"));
    await client.evaluate('document.querySelector("[data-testid=human-handoff-offer] button").click()'); await wait(100);
    assert.equal(await client.evaluate('window.__mutationCalls.filter(call=>call.ref==="chat.requestHuman").length'), 1, 'The offer sends only after the renter clicks');
    assert.equal(await client.evaluate('window.__mutationCalls.find(call=>call.ref==="chat.requestHuman").args.token'), "synthetic-renter", 'The handoff uses the renter session');
    assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=human-handoff-offer] button").length'), 0, 'An accepted offer cannot be clicked twice');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=2&handoff=1&stale=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-conversation-scope]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=human-handoff-offer]")'), false, 'A newer customer message retires an old offer');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?renter=2&handoff=1&team=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('!!document.querySelector("[data-conversation-scope]")'); attempt++) await wait(100);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=human-handoff-offer]")'), false, 'A team-handled conversation cannot offer a duplicate handoff');
    assert.equal(await client.evaluate('document.querySelector("[data-conversation-scope]").textContent.includes("Return chat to Gaffer")'), true, 'Customers may resume Gaffer after team handoff');
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false});await wait(100);
    await client.cmd("Page.navigate", {url:`http://127.0.0.1:${server.address().port}/?billing-children=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="admin-account-action-rail"]')`);attempt++)await wait(100);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-account-row"][aria-current="true"]')?.textContent??''`),/Jordan Blake/,'The Billing child fixture selects the synthetic Jordan account');
    await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="admin-account-section-billing"]');if(button.getAttribute('aria-pressed')!=='true')button.click()})()`);await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental for payment controls"]')?.value`),'','Card claims do not assume one of Jordan’s multiple rentals');
    const previousAccountChargeQueryCount=await client.evaluate(`window.__queryCalls.filter(call=>call.ref==='securityChargeState.list').length`);
    await client.evaluate(`window.__details['account-riley'].rentals=[{...window.__details['account-jordan'].rentals[0],id:'booking-riley',title:'Riley private fixture rental'}];window.__details['account-jordan'].phone='+44 7700 123456';window.__detailOverride=window.__details['account-jordan'];window.__reviewOverride={accountId:'account-jordan',items:[{id:'booking-review',title:'Jordan verification',start:1}],more:false};window.__historyOverride={accountId:'account-jordan',items:[{_id:'stale-history',kind:'encore_level',before:'1',after:'2',reason:'Jordan private history',at:1}]};[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Riley Chen')).click()`);await wait(100);
    const staleConversation = await client.evaluate(`(()=>({tabs:document.querySelector('[aria-label="Customer conversations"]')?.textContent??'',phone:document.querySelector('[data-testid="admin-customer-conversation-pane"]')?.textContent??'',profilePhone:document.querySelector('[data-testid="admin-profile-contact"]')?.textContent??''}))()`);
    assert.doesNotMatch(staleConversation.tabs,/Sony FX3|Verification case/,'Previous-account rental conversations never appear under the newly selected customer');
    assert.doesNotMatch(staleConversation.phone,/07700 123456|\+44 7700 123456/,'Previous-account contact details are not shown in the new conversation');
    assert.doesNotMatch(staleConversation.profilePhone,/07700 123456|\+44 7700 123456/,'Previous-account contact details are not shown in the new profile');
    const staleProfileBilling=await client.evaluate(`(()=>({name:document.querySelector('[data-testid="admin-profile-name"]')?.textContent,customer:document.querySelector('[data-testid="admin-account-row"][aria-current="true"]')?.textContent,claims:!!document.querySelector('[data-testid="admin-account-payments"]'),selector:document.querySelector('[aria-label="Rental for payment controls"]')?.value??null,charges:!!document.querySelector('[aria-label="Saved-card damage and late-fee controls"]'),text:document.querySelector('[data-testid="admin-account-payments"]')?.textContent??'',chargeQueries:window.__queryCalls.filter(call=>call.ref==='securityChargeState.list').length}))()`);
    assert.match(staleProfileBilling.name,/Riley Chen/,'The profile identity switches immediately');
    assert.equal(staleProfileBilling.selector,null,'Previous-account rental is not selected while Riley detail is still stale');
    assert.equal(staleProfileBilling.charges,false,'Previous-account saved-card payment content is removed during the delayed detail response');
    assert.equal(staleProfileBilling.claims,false,'The account switch collapses Billing before its stale detail query can render payment controls');
    assert.equal(staleProfileBilling.text,'','No prior-account payment text remains visible beneath the newly selected profile');
    assert.equal(staleProfileBilling.chargeQueries,previousAccountChargeQueryCount,'No new saved-card query is issued for the old rental under Riley');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-account-section-verification"]')`),false,'A stale verification queue cannot show another account’s case');
    await client.evaluate(`window.__detailOverride=null;const billing=document.querySelector('[data-testid="admin-account-section-billing"]');if(billing.getAttribute('aria-pressed')!=='true')billing.click()`);await wait(180);
    const loadedProfileBilling=await client.evaluate(`(()=>({name:document.querySelector('[data-testid="admin-profile-name"]')?.textContent,selected:document.querySelector('[aria-label="Rental for payment controls"]')?.value??null,options:[...(document.querySelector('[aria-label="Rental for payment controls"]')?.options??[])].map(option=>({text:option.textContent,title:option.title})),charges:!!document.querySelector('[aria-label="Saved-card damage and late-fee controls"]'),rileyQuery:window.__queryCalls.some(call=>call.ref==='securityChargeState.list'&&call.args.bookingId==='booking-riley')}))()`);
    assert.match(loadedProfileBilling.name,/Riley Chen/,'The resolved detail remains bound to Riley');
    assert.equal(loadedProfileBilling.selected,'booking-riley','Card claims select Riley’s own rental after delayed detail arrives');
    assert.match(loadedProfileBilling.options[0].title,/Riley private fixture rental/,'The rental picker lists only Riley’s rental');
    assert.equal(loadedProfileBilling.charges,true,'Saved-card controls mount for Riley’s resolved rental');
    assert.equal(loadedProfileBilling.rileyQuery,true,'The payment data request is scoped to Riley’s rental');
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').click()`);await wait(80);
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-membership-panel"]')?.textContent??''`),/Recent changes|Jordan private history/,'A stale access-history response cannot appear on the new profile');
    await client.evaluate(`window.__reviewOverride=null;window.__historyOverride=null`);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake')).click()`);await wait(100);
    await client.evaluate(`(()=>{const billing=document.querySelector('[data-testid="admin-account-section-billing"]');if(billing.getAttribute('aria-pressed')!=='true')billing.click()})()`);await wait(150);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental for payment controls"]')?.value`),'','Switching back clears the former account’s rental choice');
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-invoices"]').click()`);await wait(150);
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-invoices"]').click()`);await wait(150);
    const invoiceListState=await client.evaluate(`(()=>{const content=document.querySelector('#customer-action-content'),section=document.querySelector('[aria-label="Rental invoice library"]');return{panel:!!section,text:content?.innerText.slice(-900)??'',heading:section?.querySelector('h2')?.textContent,description:section?.querySelector('h2 + p')?.textContent,documentColumn:section?.querySelector('thead th')?.textContent,compact:section?.dataset.compact==='true',subscriptionCreditPanels:content?.querySelectorAll('[data-testid="membership-invoice-recovery"]').length??0,rentalInvoiceLibraries:content?.querySelectorAll('[aria-label="Rental invoice library"]').length??0,documentWidth:document.documentElement.scrollWidth,viewportWidth:innerWidth,queries:window.__queryCalls.filter(call=>call.ref.includes('Invoice')||call.ref.includes('invoice')||call.ref==='bookings.adminInvoicePage'),errors:window.__errors}})()`);
    assert(invoiceListState.panel&&invoiceListState.text.includes('Rental receipt'),`The real invoice library loads a synthetic rental receipt through Billing → Invoices: ${JSON.stringify(invoiceListState)}`);
    assert.equal(invoiceListState.heading,'Rental receipts','The compact invoice tab is clearly separate from subscription invoice recovery');
    assert.equal(invoiceListState.description,'Read-only · paid rentals and settlements.','The rental receipt library is visibly distinguished from editable wallet and subscription-credit actions');
    assert.equal(invoiceListState.documentColumn,'Document','Receipts and return settlements share a clear document label');
    assert.equal(invoiceListState.compact,true,'A selected customer uses the compact invoice-library layout');
    assert.deepEqual({subscriptionCreditPanels:invoiceListState.subscriptionCreditPanels,rentalInvoiceLibraries:invoiceListState.rentalInvoiceLibraries},{subscriptionCreditPanels:1,rentalInvoiceLibraries:1},'Invoices shows one subscription-credit recovery panel and one distinct rental receipt library');
    assert(invoiceListState.documentWidth<=invoiceListState.viewportWidth,`The customer invoice view has no horizontal page overflow: ${JSON.stringify(invoiceListState)}`);
    const compactInvoiceScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-invoice-list-desktop.png',Buffer.from(compactInvoiceScreenshot.data,'base64'));
    assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='bookings.adminInvoicePage'&&call.args.accountId==='account-jordan'&&call.args.token==='synthetic-admin')`),true,'The invoice list query is scoped to the selected account and admin token');
    await client.evaluate(`document.querySelector('[aria-label="Rental invoice library"] tbody button').click()`);await wait(100);
    assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='bookings.invoiceData'&&call.args.bookingId==='booking-camera'&&call.args.token==='synthetic-admin')`),true,'Opening an invoice selects the correct rental detail query');
    await client.evaluate(`([...document.querySelectorAll('[aria-label="Selected rental document"] button')].find(button=>button.textContent.includes('Open PDF'))).click()`);await wait(120);
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Rental invoice library"] [role="alert"]')?.textContent??''`),/couldn.t open this pdf.*try again/i,'A failed invoice PDF request leaves a clear retry message');
    assert.equal(await client.evaluate(`window.__invoiceFetchCalls[0]?.url`),'/api/invoice/booking-camera','The invoice PDF request targets the selected rental');
    assert.equal(await client.evaluate(`window.__invoiceFetchCalls[0]?.authorization`),'Bearer synthetic-admin','The invoice PDF request carries the admin session');
    await client.evaluate(`document.querySelector('[aria-label="Selected rental document"] [data-testid="invoice-pdf-retry"]').click()`);await wait(150);
    assert.equal(await client.evaluate(`document.querySelector('dialog[open]')!==null`),true,'Retrying the invoice PDF opens the actual document preview');
    assert.equal(await client.evaluate(`document.querySelector('dialog[open] a[download]')?.getAttribute('download')?.endsWith('.pdf')`),true,'The successful preview offers the rental PDF download');
    assert.equal(await client.evaluate(`window.__invoiceFetchCalls.length`),2,'The retry makes one second request for the same selected rental');
    await client.evaluate(`([...document.querySelectorAll('dialog[open] button')].find(button=>button.textContent==='Close')).click()`);await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-credits"]').click()`);await wait(150);
    assert.deepEqual(await client.evaluate(`(()=>{const content=document.querySelector('#customer-action-content');return{creditPanels:content?.querySelectorAll('[aria-label="Account credit controls"]').length??0,creditHistories:content?.querySelectorAll('[aria-label="Credit history"]').length??0,subscriptionCreditPanels:content?.querySelectorAll('[data-testid="membership-invoice-recovery"]').length??0,rentalInvoiceLibraries:content?.querySelectorAll('[aria-label="Rental invoice library"]').length??0}})()`),{creditPanels:1,creditHistories:1,subscriptionCreditPanels:0,rentalInvoiceLibraries:0},'The desktop Credits view shows one direct-balance panel and one ledger, without invoice actions');
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-credits"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(50);const billingCreditsDesktop=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-billing-credits-desktop.png',Buffer.from(billingCreditsDesktop.data,'base64'));
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Account credit controls"] [data-testid="account-credit-submit"]')`),true,'The real credit grant panel mounts in Billing → Credits');
    const creditHeader=await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Account credit controls"]'),title=panel?.querySelector('h3'),caption=title?.nextElementSibling,available=panel?.querySelector('[aria-label="Available account credit"]');if(!panel||!title||!caption||!available)return null;const a=title.getBoundingClientRect(),b=caption.getBoundingClientRect(),c=available.getBoundingClientRect();return{title:title.textContent.trim(),caption:caption.textContent.trim(),titleFits:title.scrollWidth<=title.clientWidth,captionFits:caption.scrollWidth<=caption.clientWidth,overlap:!(a.right<=c.left||a.bottom<=c.top||a.top>=c.bottom)||!(b.right<=c.left||b.bottom<=c.top||b.top>=c.bottom)}})()`);
    assert.deepEqual(creditHeader,{title:'Account credit',caption:'New credit · expires in 1 year',titleFits:true,captionFits:true,overlap:false},`The credit tile identifies the expiry of newly issued credit without wrapping into the balance: ${JSON.stringify(creditHeader)}`);
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Available account credit"]')?.textContent??''`),/£12\.00/,'The admin sees the available account-credit balance in the credit panel');
    assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='accountCredits.grantStatus'&&call.args.accountId==='account-jordan'&&call.args.token==='synthetic-admin')`),true,'Credit grant status is scoped to the selected account');
    assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='accountCredits.history'&&call.args.accountId==='account-jordan')`),true,'The mounted credit history is scoped to the selected account');
    await client.evaluate(`(()=>{const set=(selector,value)=>{const field=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}));};set('[aria-label="Credit amount"]','12.5');set('[aria-label="Credit note"]','Synthetic Billing credit');window.__creditFail=true;})()`);await wait(50);
    await client.evaluate(`document.querySelector('[aria-label="Account credit controls"] [data-testid="account-credit-submit"]').click()`);await wait(120);
    const billingCreditFirst=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='accountCredits.grantAdmin').at(-1)?.args`);
    assert(billingCreditFirst,'The Billing credit control calls the account credit mutation');
    assert.deepEqual({accountId:billingCreditFirst.accountId,amount:billingCreditFirst.amount,reason:billingCreditFirst.reason,expectedRevision:billingCreditFirst.expectedRevision},{accountId:'account-jordan',amount:12.5,reason:'Synthetic Billing credit',expectedRevision:0},'The credit grant submits the selected account, exact amount and reason');
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Account credit controls"] button[data-testid="account-credit-submit"]')?.textContent??''`),/Retry adding £12\.50 credit/,'An uncertain grant stays available for same-request recovery');
    const billingCreditRequestId=billingCreditFirst.requestId;
    await client.evaluate(`window.__creditFail=false;document.querySelector('[aria-label="Account credit controls"] [data-testid="account-credit-submit"]').click()`);await wait(150);
    const billingCreditCalls=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='accountCredits.grantAdmin').map(call=>call.args)`);
    assert.equal(billingCreditCalls.length,2,'Credit retry submits exactly one follow-up mutation');
    assert.equal(billingCreditCalls[1].requestId,billingCreditRequestId,'The Billing credit retry reuses the same idempotency request ID');
    assert.equal(await client.evaluate(`sessionStorage.getItem('dbc-credit-request:account-jordan')`),null,'A confirmed Billing credit clears its pending retry record');
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Account credit controls"] [role="status"]')?.textContent??''`),/£12\.50 added/,'The successful credit mutation renders its confirmed amount');
    await client.evaluate(`document.querySelector('[data-testid="admin-billing-view-payments"]').click()`);await wait(150);
    const paymentRentalSelect='[data-testid="admin-account-payments"] select[aria-label="Rental for payment controls"]';
    assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(paymentRentalSelect)})?.value`),'','Saved-card controls require a choice when several rentals are available');
    await client.evaluate(`(()=>{const select=document.querySelector(${JSON.stringify(paymentRentalSelect)});Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(120);
    assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(paymentRentalSelect)})?.value`),'booking-camera','An explicit choice opens that rental’s controls');
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Customer card claims"] [aria-label="Saved-card damage and late-fee controls"]')`),true,'The real saved-card payment panel mounts inside Billing → Card claims');
    assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='securityChargeState.list'&&call.args.bookingId==='booking-camera'&&call.args.admin===true&&call.args.token==='synthetic-admin')`),true,'Saved-card state is queried for the current payment rental');
    await client.evaluate(`(()=>{const select=document.querySelector(${JSON.stringify(paymentRentalSelect)});Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(120);
    assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='securityChargeState.list'&&call.args.bookingId==='booking-legacy'&&call.args.admin===true)`),true,'The payment rental selector retargets saved-card state to the selected legacy rental');
    assert.equal(await client.evaluate(`(()=>[...document.querySelectorAll('[aria-label="Customer card claims"] details > summary')].some(summary=>summary.textContent.includes('Start a damage or late-fee claim')))()`),true,'The returned rental exposes the saved-card claim assessment form alongside the policy disclosure');
    await client.evaluate(`(()=>{const section=document.querySelector('[aria-label="Customer card claims"]'),summary=[...section.querySelectorAll('details > summary')].find(node=>node.textContent.includes('Start a damage or late-fee claim'));summary.click();const form=section.querySelector('details form'),amount=form.querySelector('input[type="number"]'),reason=form.querySelector('textarea'),ownerCode=form.querySelector('input[type="password"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(amount,'23.45');amount.dispatchEvent(new Event('input',{bubbles:true}));Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Synthetic inspected damage evidence with fair repair calculation.');reason.dispatchEvent(new Event('input',{bubbles:true}));Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(ownerCode,'${'c'.repeat(64)}');ownerCode.dispatchEvent(new Event('input',{bubbles:true}));form.querySelector('input[type="checkbox"]').click();form.requestSubmit();})()`);await wait(160);
    const claimCall=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='securityCharges.submitClaim').at(-1)`);
    assert(claimCall,'The saved-card assessment invokes the synthetic claim action');
    assert.deepEqual({bookingId:claimCall.args.bookingId,kind:claimCall.args.kind,claimBasis:claimCall.args.claimBasis,amount:claimCall.args.amount,reason:claimCall.args.reason,token:claimCall.args.token,ownerClaimToken:claimCall.args.ownerClaimToken,confirmed:claimCall.args.confirmed},{bookingId:'booking-legacy',kind:'damage',claimBasis:'severe_cosmetic_damage',amount:23.45,reason:'Synthetic inspected damage evidence with fair repair calculation.',token:'synthetic-admin',ownerClaimToken:'c'.repeat(64),confirmed:true},'The claim includes the selected rental, evidence, owner credential, and server confirmation');
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Customer card claims"]')?.textContent??''`),/Stripe is still confirming the payment.*do not start a new claim/i,'An uncertain claim explains how to check the existing payment');
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Customer card claims"] article')?.textContent??''`),/Check or retry the same £23\.45 payment.*may retry the original card payment.*Check payment status/i,'The retry and read-only status check explain their distinct effects');
    await client.evaluate(`([...document.querySelectorAll('[aria-label="Customer card claims"] article button')].find(button=>button.textContent==='Check payment status')).click()`);await wait(120);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.filter(item=>item.ref==='securityCharges.refresh').at(-1);return call?{id:call.args.id,token:call.args.token,admin:call.args.admin}:null})()`),{id:'security-charge-synthetic-legacy',token:'synthetic-admin',admin:true},'Reconcile targets the saved-card claim row for the selected rental');
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Customer card claims"]')?.textContent??''`),/Bank status: paid/i,'The panel renders the synthetic reconciled bank result');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[aria-label="Customer card claims"]')?.textContent??''`),/Stripe is still confirming the payment/i,'A resolved paid result removes the stale uncertainty warning for that claim');
    assert.equal(await client.evaluate(` [...document.querySelectorAll('[aria-label="Customer card claims"] article button')].some(button=>button.textContent.trim()==='Check payment status')`),false,'A bank status check is hidden once the claim is already paid');
    assert.deepEqual(await client.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Customer card claims"]');const routes=[...panel.querySelectorAll('article details')].filter(details=>details.querySelector('summary')?.textContent.trim()==='Refund this card payment');return{routes:routes.length,actions:routes.reduce((count,details)=>count+details.querySelectorAll('button').length,0)}})()`),{routes:1,actions:1},'A paid claim exposes exactly one refund/reconciliation action path');
    await client.evaluate(`(()=>{const summary=[...document.querySelectorAll('[aria-label="Customer card claims"] article details > summary')].find(node=>node.textContent.trim()==='Refund this card payment');summary?.click();summary?.scrollIntoView({block:'center',behavior:'instant'});})()`); await wait(40);
    const paidClaimImage=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-billing-paid-claim-desktop.png',Buffer.from(paidClaimImage.data,'base64'));
    assert.deepEqual(await client.evaluate('window.__errors'),[],'The real Billing child fixture completes without browser errors');
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/?documents=1` });
    for (let attempt = 0; attempt < 100 && !await client.evaluate('[...document.querySelectorAll("button")].some(button=>button.textContent.trim()==="Clear old hold")'); attempt++) await wait(100);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Full verification retention history review"]')`),false,'Normal known retention does not clutter the page with evidence-repair controls');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Clear old hold').click()`); await wait(50);
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='verificationArchive.retentionHold')`),false,'Opening the hold review does not release documents');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="retained-documents-page"]').textContent`),/Open insurance claim.*no longer changes retention/s,'The panel explains that legacy standalone holds no longer extend retention');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Clear legacy hold').scrollIntoView({block:'center',behavior:'instant'})`);await wait(100);
    const holdScreenshot=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync('/tmp/dbc-retention-hold-review.png',Buffer.from(holdScreenshot.data,'base64'));
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Clear legacy hold').click()`); await wait(50);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.find(item=>item.ref==='verificationArchive.retentionHold');return call?{reason:call.args.reason,expectedReason:call.args.expectedReason,expectedRevision:call.args.expectedRevision,confirmed:call.args.confirmed}:null})()`),{reason:'',expectedReason:'Open insurance claim',expectedRevision:7,confirmed:true},'Legacy hold cleanup submits only the exact current version');
    await client.cmd("Page.navigate", {url:`http://127.0.0.1:${server.address().port}/?documents=1&retention-review=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.querySelector('[data-testid="retained-documents-page"]')?.textContent.includes('Retention needs review')`);attempt++)await wait(100);
    const reviewText=await client.evaluate(`document.querySelector('[data-testid="retained-documents-page"]').textContent`);assert.match(reviewText,/Retention needs review/);assert.match(reviewText,/Review until/);assert.match(reviewText,/Retention review required/);assert.match(reviewText,/copies available until/);assert.match(reviewText,/Case history/);assert.match(reviewText,/linked-booking-fixture/);assert.match(reviewText,/case-fixture/);assert.match(reviewText,/Missing or invalid/);assert.match(reviewText,/deleted if unresolved/);assert.doesNotMatch(reviewText,/Paused for review/);assert.doesNotMatch(reviewText,/Retention ended/,'Protected documents must not be mislabeled as expired');
    await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"] details > summary').click()`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="case-closure-evidence"]')?.open`),false,'Case diagnostics do not clutter the review');
    await client.evaluate(`document.querySelector('[data-testid="case-closure-evidence"] summary').click()`);
    await client.evaluate(`document.querySelector('[data-testid="case-closure-evidence"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(100);
    const retentionReviewScreenshot=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync('/tmp/dbc-retention-chronology-review.png',Buffer.from(retentionReviewScreenshot.data,'base64'));
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='View linked rental').click()`);assert.equal(await client.evaluate(`window.__investigateRental`),'linked-booking-fixture','Review opens the actual linked case rental, not the archive source rental');
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Document retention hold"]')`),false,'Chronology review does not expose an unlinked manual document hold');
    await client.evaluate(`(()=>{const input=[...document.querySelectorAll('label')].find(label=>label.textContent.includes('Review reason'))?.querySelector('input');if(!input)throw Error('Missing admin full-history review reason');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Reconcile the exact rental and case history');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(50);
    await client.evaluate(`window.__failRetentionAction='verificationRetentionReview.start';[...document.querySelectorAll('button')].find(button=>button.textContent==='Scan full history').click()`);await wait(80);
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"] [role="alert"]')?.textContent??''`),/Could not start the scan/,'A failed scan is visible and retryable');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Scan full history').click()`);await wait(80);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Full verification retention history review"] [role="alert"]')`),false,'Retry clears the old scan error');
    const scanCall=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='verificationRetentionReview.start').at(-1)`);
    assert.deepEqual(scanCall&&{archiveId:scanCall.args.archiveId,accountId:scanCall.args.accountId,reason:scanCall.args.reason,token:scanCall.args.token},{archiveId:'archive-fixture',accountId:'account-jordan',reason:'Reconcile the exact rental and case history',token:'synthetic-admin'},'Admin history scan targets the selected private archive and account with an audit reason');
    await client.cmd("Page.navigate", {url:`http://127.0.0.1:${server.address().port}/?documents=1&retention-link=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[aria-label="Replacement rental"]')`);attempt++)await wait(100);
    await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"] details > summary').click()`);
    await client.evaluate(`(()=>{const select=document.querySelector('[aria-label="Replacement rental"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-match');select.dispatchEvent(new Event('change',{bubbles:true}));const input=[...document.querySelectorAll('label')].find(label=>label.textContent.includes('Why is this the correct link'))?.querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Didit session matches the saved archive');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(50);
    await client.evaluate(`window.__failRetentionAction='verificationRetentionReview.repairLink';[...document.querySelectorAll('button')].find(button=>button.textContent==='Link and rescan').click()`);await wait(80);
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"] [role="alert"]')?.textContent??''`),/Could not link this rental/,'A failed link is visible and retryable');
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Link and rescan').click()`);await wait(80);
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Full verification retention history review"] [role="alert"]')`),false,'Retry clears the old link error');
    const linkCall=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='verificationRetentionReview.repairLink').at(-1)`);
    assert.deepEqual(linkCall&&{archiveId:linkCall.args.archiveId,generation:linkCall.args.generation,missingBookingId:linkCall.args.missingBookingId,replacementBookingId:linkCall.args.replacementBookingId,reason:linkCall.args.reason},{archiveId:'archive-fixture',generation:7,missingBookingId:'bookings-missing',replacementBookingId:'booking-match',reason:'Didit session matches the saved archive'},'Admin repair links only the exact selected rental and restarts full reconciliation');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?documents=1&retention-closures=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.textContent.includes('Case close date')`);attempt++)await wait(100);
    const readinessCopy=await client.evaluate(`document.querySelector('[aria-label="Customer document readiness"]')?.textContent??''`);
    assert.match(readinessCopy,/check the status above for any deletion deadline/i,'Retention guidance refers to the actual status instead of denying a possible review deadline');
    assert.doesNotMatch(readinessCopy,/missing closure dates.*do not start a deletion countdown/i,'Generic guidance cannot contradict a bounded review deadline');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"] > details')?.open`),false,'Recovery tools start collapsed');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"] [data-state]')?.dataset.state`),'attention','Unresolved dates use the attention state');
    assert.ok(await client.evaluate(`(()=>{const badge=document.querySelector('[aria-label="Full verification retention history review"] [data-state]');const style=getComputedStyle(badge);const luminance=color=>{const channels=color.match(/[0-9]+/g).slice(0,3).map(Number).map(value=>{value/=255;return value<=.04045?value/12.92:((value+.055)/1.055)**2.4});return .2126*channels[0]+.7152*channels[1]+.0722*channels[2]};const first=luminance(style.color),second=luminance(style.backgroundColor);return (Math.max(first,second)+.05)/(Math.min(first,second)+.05)})()`)>=4.5,'Attention badge text has sufficient contrast');
    for(const width of [320,1280]){await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"]').scrollIntoView({block:'start',behavior:'instant'})`);await wait(100);const shot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-retention-collapsed-'+width+'.png',Buffer.from(shot.data,'base64'));}
    await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"] > details > summary').focus()`);
    assert.equal(await client.evaluate(`document.activeElement===document.querySelector('[aria-label="Full verification retention history review"] > details > summary')`),true,'Retention review summary receives keyboard focus');
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13});
    await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"] > details')?.open`),true,'Recovery tools open on request');
    assert.equal(await client.evaluate(`([...document.querySelectorAll('strong')].find(node=>node.textContent==='Rental close date').closest('details')).open`),false,'Individual recovery tasks start collapsed');
    await client.evaluate(`([...document.querySelectorAll('strong')].find(node=>node.textContent==='Rental close date').closest('summary')).focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',text:' ',unmodifiedText:' ',windowsVirtualKeyCode:32});
    await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
    assert.equal(await client.evaluate(`([...document.querySelectorAll('strong')].find(node=>node.textContent==='Rental close date').closest('details')).open`),true,'Recovery tasks open on request');
    assert.ok(await client.evaluate(`(()=>{const task=[...document.querySelectorAll('strong')].find(node=>node.textContent==='Rental close date').closest('details');return task.querySelector('label').getBoundingClientRect().top-task.querySelector('summary').getBoundingClientRect().bottom})()`)>=6,'Focused recovery controls leave space before the first field');
    const caseTask = `[...document.querySelectorAll('strong')].find(node=>node.textContent==='Case close date').closest('details')`;
    const saveCase = `[...(${caseTask}).querySelectorAll('button')].find(button=>button.textContent==='Save case date')`;
    assert.equal(await client.evaluate(`[...document.querySelectorAll('summary')].some(node=>node.textContent.includes('Case dates need investigation'))`),false,'The case evidence disclosure replaces the separate diagnostic for the same case');
    await client.evaluate(`(${caseTask}).querySelector('summary').focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13});
    await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    assert.equal(await client.evaluate(`(${caseTask}).open`),true,'Case evidence opens with the keyboard');
    assert.deepEqual(await client.evaluate(`[...(${caseTask}).querySelectorAll('dd')].map(node=>node.textContent)`),['booking-match','case-fixture','2023-11-14 22:13:20 UTC','Missing or invalid'],'The exact case, rental and recorded dates appear with the correction fields');
    assert.ok(await client.evaluate(`(()=>{const rows=[...(${caseTask}).querySelectorAll('dl > div')];return rows.length===4&&rows.every(row=>!!row.querySelector('dt')&&!!row.querySelector('dd'))})()`),'Case facts keep all four semantic label/value pairs');
    assert.deepEqual(await client.evaluate(`[...document.querySelectorAll('[aria-label="Full verification retention history review"] button')].map(button=>button.textContent).filter(label=>label.startsWith('Save ')).sort()`),['Save case date','Save rental date'],'Each evidence operation has a distinct save label');
    await client.evaluate(`[...(${caseTask}).querySelectorAll('button')].find(button=>button.textContent==='View linked rental').click()`);
    assert.equal(await client.evaluate('window.__investigateRental'),'booking-match','Case evidence links the exact rental from the diagnostic');
    await client.evaluate(`(()=>{const task=[...document.querySelectorAll('strong')].find(node=>node.textContent==='Rental close date').closest('details');const select=task.querySelector('select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-match');select.dispatchEvent(new Event('change',{bubbles:true}));const time=task.querySelector('[aria-label="Rental returned at local time"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(time,'2029-12-01T12:00');time.dispatchEvent(new Event('input',{bubbles:true}));const evidence=task.querySelector('[aria-label="Rental closure evidence checked"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(evidence,'Rental return record verified');evidence.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(80);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Case closed at local time"]').value`),'','Rental evidence cannot populate the separate case closure form');
    assert.equal(await client.evaluate(`(${saveCase}).disabled`),true,'Case evidence remains required independently');
    await client.evaluate(`(()=>{const task=[...document.querySelectorAll('strong')].find(node=>node.textContent==='Rental close date').closest('details');const select=task.querySelector('select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(80);
    assert.deepEqual(await client.evaluate(`(()=>{const task=[...document.querySelectorAll('strong')].find(node=>node.textContent==='Rental close date').closest('details');return [task.querySelector('[aria-label="Rental returned at local time"]').value,task.querySelector('[aria-label="Rental closure evidence checked"]').value]})()`),['',''],'Changing the selected rental clears its timestamp and evidence');
    await client.evaluate(`(()=>{const inputs=(${caseTask}).querySelectorAll('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(inputs[0],'2029-12-02T12:00');inputs[0].dispatchEvent(new Event('input',{bubbles:true}));Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(inputs[1],'Case closure record verified');inputs[1].dispatchEvent(new Event('input',{bubbles:true}));(${saveCase}).click();})()`);await wait(80);
    const caseClosureCall=await client.evaluate(`window.__mutationCalls.find(call=>call.ref==='verificationRetentionReview.recordMissingCaseClosure')`);
    assert.deepEqual(caseClosureCall&&{token:caseClosureCall.args.token,archiveId:caseClosureCall.args.archiveId,generation:caseClosureCall.args.generation,caseId:caseClosureCall.args.caseId,reason:caseClosureCall.args.reason},{token:'synthetic-admin',archiveId:'archive-fixture',generation:7,caseId:'case-fixture',reason:'Case closure record verified'},'Case evidence targets the selected archive, case and scan generation');
    for (const width of [320,390,768,1024,1280,1440]) {
      await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"]').scrollIntoView({block:'start',behavior:'instant'})`);
      await wait(100);
      const shot=await client.cmd('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(`/tmp/dbc-retention-closures-${width}.png`,Buffer.from(shot.data,'base64'));
    }
    await client.cmd("Page.navigate", {url:`http://127.0.0.1:${server.address().port}/?credit=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="account-credit-submit"]')`);attempt++)await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Account credit controls"] details')?.open`),false,'Credit history starts collapsed so the direct issue action stays visible');
    await client.evaluate(`document.querySelector('[aria-label="Account credit controls"] details summary').click()`);await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Account credit controls"] details')?.open`),true,'Credit history and receipts remain accessible');
    assert.equal(await client.evaluate(`document.body.textContent.split('Booking adjustment').length-1`),1,'An issued credit appears once, not in duplicate history panels');
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Credit history"] li').length`),1,'The credit ledger contains a single history row');
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Credit history"] li button').length`),1,'The history row retains its downloadable receipt');
    await client.evaluate(`(()=>{window.__creditFail=true;const input=document.querySelector('[aria-label="Credit note"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Private fixture reason');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await wait(50);
    await client.evaluate(`document.querySelector('[data-testid="account-credit-submit"]').click()`);await wait(150);
    const firstCredit=await client.evaluate(`window.__mutationCalls.find(call=>call.ref==='accountCredits.grantAdmin')?.args`);assert(firstCredit,'The direct issue action reaches the account-credit mutation');
    assert.equal(firstCredit.confirmed,undefined,'Issuing account balance does not require a second approval confirmation');
    assert.equal(firstCredit.expectedRevision,0,'The account credit revision fences stale tabs without requiring approval');
    assert.equal(await client.evaluate(`sessionStorage.getItem('dbc-credit-request:account-jordan').includes('Private fixture reason')`),false,'Browser recovery storage never contains the free-text note');
    assert.equal(await client.evaluate(`JSON.parse(sessionStorage.getItem('dbc-credit-request:account-jordan')).amount`),'10','The saved request keeps only the amount and retry identity');
    await client.cmd("Page.reload");for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.textContent.includes('Request saved')`);attempt++)await wait(100);
    const creditScreenshot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-credit-recovery-mobile.png',Buffer.from(creditScreenshot.data,'base64'));
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Credit note"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Different note');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-testid="account-credit-submit"]').click()})()`);await wait(150);
    assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='accountCredits.grantAdmin').length`),0,'A changed note cannot submit a second grant');
    await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Credit note"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Private fixture reason');input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-testid="account-credit-submit"]').click()})()`);await wait(150);
    assert.equal(await client.evaluate(`window.__mutationCalls.find(call=>call.ref==='accountCredits.grantAdmin')?.args.requestId`),firstCredit.requestId,'Reload recovery retries the identical request ID');
    assert.equal(await client.evaluate(`sessionStorage.getItem('dbc-credit-request:account-jordan')`),null,'A confirmed result clears the pending request');
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true });
    await client.cmd("Page.navigate", {url:"http://127.0.0.1:" + server.address().port + "/?renter=2"});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-conversation-scope]")');attempt++)await wait(50);
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'),false,'A renter message alone never shows the invitation');
    await client.cmd("Page.navigate", {url:"http://127.0.0.1:" + server.address().port + "/?renter=2&reply=1&notifications-active=1"});await wait(500);
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'),false,'An already active device is not asked again');
    await client.cmd("Page.navigate", {url:"http://127.0.0.1:" + server.address().port + "/?renter=2&reply=1&notifications-unavailable=1"});await wait(500);
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'),false,'An unsupported or unconfigured notification service does not show an unusable enable invitation');
    await client.cmd("Page.navigate", {url:"http://127.0.0.1:" + server.address().port + "/?renter=2&reply=1&oldanchor=1&stale=1"});
    for(let attempt=0;attempt<100&&!await client.evaluate(`location.search.includes('stale=1')&&!!document.querySelector('[aria-label="Chat notifications"]')`);attempt++)await wait(50);
    assert.equal(await client.evaluate('document.querySelectorAll("[aria-label=\'Chat notifications\']").length'),1,'A confirmed older answer permits one standalone banner without treating the new question as answered');
    await client.cmd("Page.navigate", {url:"http://127.0.0.1:" + server.address().port + "/?renter=2&reply=1&oldanchor=1"});
    for(let attempt=0;attempt<100&&!await client.evaluate(`location.search==='?renter=2&reply=1&oldanchor=1'&&!!document.querySelector('[aria-label="Chat notifications"]')`);attempt++)await wait(50);
    assert.equal(await client.evaluate('document.querySelectorAll("[aria-label=\'Chat notifications\']").length'),1,'The old-answer banner is never duplicated');
    assert.notEqual(await client.evaluate('document.querySelector("[data-message-id=gaffer-first-answer]")?.nextElementSibling?.getAttribute("aria-label")'),'Chat notifications','The banner does not misrepresent a later proactive message as the original answer');
    fs.writeFileSync('/tmp/dbc-chat-alert-fallback-mobile.png',Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    await client.cmd("Page.navigate", {url:"http://127.0.0.1:" + server.address().port + "/?renter=2&reply=1"});
    for(let attempt=0;attempt<100&&!await client.evaluate(`location.search==='?renter=2&reply=1'&&document.querySelector('[data-message-id=gaffer-first-answer]')?.nextElementSibling?.getAttribute('aria-label')==='Chat notifications'`);attempt++)await wait(50);
    assert.equal(await client.evaluate('document.querySelector("[data-message-id=gaffer-first-answer]")?.nextElementSibling?.getAttribute("aria-label")'),'Chat notifications','The card follows the first actual Gaffer answer');
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=rental-gaffer-gear-help]")'),true,'Renters can open the live gear assistant from their rental chat');
    await client.evaluate('window.__gafferPrompt="";window.addEventListener("dbc:open-gaffer-chat",event=>window.__gafferPrompt=event.detail?.prompt||"");document.querySelector("[data-testid=rental-gaffer-gear-help]").click()'); await wait(50);
    assert.match(await client.evaluate('window.__gafferPrompt'),/live item cards.*quote.*availability check/i,'The rental shortcut routes into the full live recommendation, quote and availability flow');
    assert.match(await client.evaluate('window.__gafferPrompt'),/Don.t change a booking; a basket is not a reservation/i,'The assistant shortcut preserves booking and stock safety');
    assert.equal(await client.evaluate('window.__gafferPrompt.length<=320'),true,'The prefilled prompt fits the global assistant input limit');
    assert.equal(await client.evaluate('(()=>{const box=document.querySelector("[aria-label=\'Chat notifications\']").getBoundingClientRect();return box.left>=0&&box.right<=innerWidth})()'),true,'The card fits on a phone');
    fs.writeFileSync('/tmp/dbc-chat-alert-card-mobile.png',Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false }); await wait(100);
    assert.equal(await client.evaluate('(()=>{const box=document.querySelector("[aria-label=\'Chat notifications\']").getBoundingClientRect();return box.left>=0&&box.right<=innerWidth})()'),true,'The card fits on desktop');
    fs.writeFileSync('/tmp/dbc-chat-alert-card-desktop.png',Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    const notificationGuidance = await client.evaluate("document.body.innerText.includes('Turn on chat alerts to get replies here. Installing the app is optional.')");
    assert.equal(notificationGuidance,true,'The concise desktop prompt explains where its setup action leads');
    await client.evaluate('window.__alertOpened=0;window.addEventListener("dbc:open-renter-notifications",()=>window.__alertOpened++);[...document.querySelectorAll("[aria-label=\'Chat notifications\'] button")].find(button=>button.textContent==="Set up chat alerts").click()'); await wait(100);
    assert.equal(await client.evaluate('window.__alertOpened'),1,'Open setup dispatches the event consumed by the renter notification settings panel');
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'),true,'Opening setup does not dismiss the invitation before notifications are enabled');
    await client.cmd("Page.reload",{});await wait(500);for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")');attempt++)await wait(50);
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'),true,'Closing setup without enabling notifications leaves the invitation available');
    await client.evaluate('[...document.querySelectorAll("[aria-label=\'Chat notifications\'] button")].find(button=>button.textContent==="Not now").click()');
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'),false,'Choosing Not now dismisses the invitation');
    await client.cmd("Page.reload",{});await wait(500);
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'),false,'The invitation does not reappear after a choice');
    await client.evaluate('localStorage.removeItem("dbc_chat_notification_offer:fixture-renter-account")');
    await client.cmd("Page.reload",{});await wait(500);for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")');attempt++)await wait(50);
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'),true,'A fresh invitation can be shown before permission is active');
    await client.evaluate('window.dispatchEvent(new CustomEvent("dbc:renter-notification-status",{detail:{accountId:"other-account",status:"active"}}))');await wait(100);
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'),true,'Another account’s active status cannot suppress this account’s invitation');
    await client.evaluate('window.dispatchEvent(new CustomEvent("dbc:renter-notification-status",{detail:{accountId:"fixture-renter-account",status:"active"}}))');await wait(100);
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'),false,'The invitation disappears once notification permission is active');
    await client.evaluate('localStorage.setItem("dbc_chat_notification_offer:fixture-renter-account","dismissed")');
    await client.cmd("Page.navigate", {url:"http://127.0.0.1:" + server.address().port + "/?renter=2&reply=1&other=1"});await wait(500);
    assert.equal(await client.evaluate('!!document.querySelector("[aria-label=\'Chat notifications\']")'),false,'The same account is not asked again in another conversation');
    await client.cmd("Page.navigate", {url:"http://127.0.0.1:" + server.address().port + "/?renter=1"});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#renter-chat [data-conversation-scope]")');attempt++)await wait(50);
    await wait(500);
    const renterChatLayout=await client.evaluate(`(()=>{const chat=document.querySelector('#renter-chat'),pane=chat?.querySelector('[data-conversation-scope]'),messages=pane?.querySelector('[aria-label="Rental conversation"]'),composer=pane?.querySelector('[data-testid="renter-chat-composer"]'),chatBox=chat?.getBoundingClientRect(),paneBox=pane?.getBoundingClientRect(),messagesBox=messages?.getBoundingClientRect(),composerBox=composer?.getBoundingClientRect();return chatBox&&paneBox&&messagesBox&&composerBox?{viewport:innerHeight,chatBottom:chatBox.bottom,paneBottom:innerHeight-paneBox.bottom,messagesHeight:messagesBox.height,composerBottom:innerHeight-composerBox.bottom,withTools:pane.classList.contains('withTools')}:null})()`);
    assert(renterChatLayout && !renterChatLayout.withTools, 'The general renter support thread exercises the no-tools layout');
    assert(Math.abs(renterChatLayout.chatBottom-renterChatLayout.viewport)<2 && renterChatLayout.paneBottom>=10 && renterChatLayout.paneBottom<=14, 'The renter chat fills the viewport with only its intentional inner gutter');
    assert(renterChatLayout.messagesHeight>300 && renterChatLayout.composerBottom>=10 && renterChatLayout.composerBottom<=14, 'The message history expands and the composer stays at the bottom');
    fs.writeFileSync('/tmp/dbc-renter-chat-fill-desktop.png',Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", {width:390,height:844,deviceScaleFactor:1,mobile:true});
    await client.cmd("Page.navigate", {url:"http://127.0.0.1:" + server.address().port + "/?renter=1"});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#renter-chat [data-conversation-scope]")');attempt++)await wait(50);
    await wait(500);
    const renterMobileLayout=await client.evaluate(`(()=>{const pane=document.querySelector('#renter-chat [data-conversation-scope]'),composer=pane?.querySelector('[data-testid="renter-chat-composer"]'),messages=pane?.querySelector('[aria-label="Rental conversation"]'),paneBox=pane?.getBoundingClientRect(),composerBox=composer?.getBoundingClientRect(),messagesBox=messages?.getBoundingClientRect();return paneBox&&composerBox&&messagesBox?{viewport:innerHeight,scrollHeight:document.documentElement.scrollHeight,paneBottom:innerHeight-paneBox.bottom,composerTop:composerBox.top,composerBottom:composerBox.bottom,messagesHeight:messagesBox.height}:null})()`);
    assert(renterMobileLayout && renterMobileLayout.scrollHeight<=renterMobileLayout.viewport && renterMobileLayout.paneBottom>=0 && renterMobileLayout.paneBottom<=2, 'The renter support workspace fills the phone without page overflow');
    assert(renterMobileLayout.composerTop<renterMobileLayout.viewport && renterMobileLayout.composerBottom<=renterMobileLayout.viewport && renterMobileLayout.messagesHeight>300, 'The phone shows an anchored composer and an expanded scrollable message area');
    assert.equal(await client.evaluate(`!!document.querySelector('#renter-chat [data-renter-support="true"] button[aria-label="Notification settings"]')`),true,'The compact mobile alerts control stays accessible by name');
    fs.writeFileSync('/tmp/dbc-renter-chat-fill-mobile.png',Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride",{width:768,height:844,deviceScaleFactor:1,mobile:true});
    await client.cmd("Page.navigate",{url:"http://127.0.0.1:"+server.address().port+"/?renter=1"});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#renter-chat [data-conversation-scope]")');attempt++)await wait(50);
    await wait(500);
    const renterTabletLayout=await client.evaluate(`(()=>{const pane=document.querySelector('#renter-chat [data-conversation-scope]'),composer=pane?.querySelector('[data-testid="renter-chat-composer"]'),messages=pane?.querySelector('[aria-label="Rental conversation"]'),composerBox=composer?.getBoundingClientRect(),messagesBox=messages?.getBoundingClientRect();return composerBox&&messagesBox?{viewport:innerHeight,scrollHeight:document.documentElement.scrollHeight,composerTop:composerBox.top,composerBottom:composerBox.bottom,messagesHeight:messagesBox.height}:null})()`);
    assert(renterTabletLayout&&renterTabletLayout.composerTop<renterTabletLayout.viewport&&renterTabletLayout.composerBottom<=renterTabletLayout.viewport&&renterTabletLayout.messagesHeight>=200,`The tablet chat keeps its composer visible while the message history scrolls: ${JSON.stringify(renterTabletLayout)}`);
    fs.writeFileSync('/tmp/dbc-renter-chat-fill-tablet.png',Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false});
    assert.equal(await client.evaluate(`!!localStorage.getItem('dbc-refund-attempt:booking-legacy')`),true,'The earlier simulated pending refund retains its browser recovery marker');
    await client.evaluate(`localStorage.removeItem('dbc-refund-attempt:booking-legacy')`);
    for(const [refundCase,expectedStatus,expectedKind,expectedVisible,expectedEnabled] of [['active','active','no_refund',true,true],['credit','confirmed','store_credit',true,true],['conflict','active','no_refund',true,false],['returned','returned','full_refund',false,false]]){
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?refund-case=${refundCase}`});
      for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=admin-account-row]")');attempt++)await wait(50);
      await client.evaluate('document.querySelector("[data-testid=admin-account-row]").click()');await wait(100);
      await client.evaluate('document.querySelector("[data-testid=admin-account-section-rentals]").click()');await wait(50);
      if(await client.evaluate('document.querySelector("[data-testid=admin-rental-view-actions]")?.getAttribute("aria-pressed")!=="true"'))await client.evaluate('document.querySelector("[data-testid=admin-rental-view-actions]").click()');
      await wait(100);
      await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(100);
      await client.evaluate(`(()=>{const group=document.querySelector('[data-testid="rental-action-group-payment"]');if(group&&!group.open)group.querySelector('summary')?.click()})()`);
      if(refundCase==='active'){
        const desktopAdjustment=await client.evaluate(`(()=>{const tools=document.querySelector('[data-testid="owner-rental-tools"]'),group=tools?.querySelector('[data-testid="rental-action-group-payment"]'),price=group?.querySelector('[data-testid="rental-price-adjustment-tools"]'),refund=tools?.querySelector('[data-testid="rental-action-refund"]'),label=node=>node?.querySelector(':scope > summary')?.innerText.replace(/[＋+]/g,'').replace(/\\s+/g,' ').trim()??'';return{width:innerWidth,label:label(group),refundGrouped:refund?.closest('[data-testid="rental-action-group-payment"]')===group,priceGrouped:price?.parentElement?.closest('[data-testid="rental-action-group-payment"]')===group,priceLabel:label(price),standalonePrice:!!tools?.querySelector(':scope > [data-testid="rental-price-adjustment-tools"]'),scrollWidth:document.documentElement.scrollWidth}})()`);
        assert(desktopAdjustment.width>=1280&&desktopAdjustment.label==='£ Adjust rental payment'&&desktopAdjustment.refundGrouped&&desktopAdjustment.priceGrouped&&desktopAdjustment.priceLabel==='Change rental total'&&!desktopAdjustment.standalonePrice&&desktopAdjustment.scrollWidth<=desktopAdjustment.width,`Desktop payment and total-price actions share one clear entrypoint: ${JSON.stringify(desktopAdjustment)}`);
      }
      const refundControl=await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="owner-rental-tools"] [data-testid="rental-action-refund"]');return{visible:!!button&&button.getClientRects().length>0,disabled:button?.disabled??null,status:window.__lastRentalDetails?.status,cancellationKind:window.__lastRentalDetails?.cancellationKind}})()`);
      if(refundCase==='active'){
        await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]');rail.scrollTop=rail.scrollHeight})()`);await wait(100);
        fs.writeFileSync('/tmp/dbc-admin-refund-active.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      assert.equal(refundControl.status,expectedStatus,`The ${refundCase} refund fixture reaches the expected booking status`);
      assert.equal(refundControl.cancellationKind,expectedKind,`The ${refundCase} refund fixture uses the expected cancellation window`);
      assert.equal(refundControl.visible,expectedVisible,`${expectedStatus} rental refund entry follows the backend-supported status policy, independent of cancellation timing`);
      if(!expectedVisible)continue;
      assert.equal(refundControl.disabled,!expectedEnabled,`Refund entry remains disabled during an active ${refundCase} operation`);
      if(!expectedEnabled)continue;
    }
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?refund-case=active`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=admin-account-row]")');attempt++)await wait(50);
    await client.evaluate('document.querySelector("[data-testid=admin-account-row]").click()');await wait(100);
    await client.evaluate(`(()=>{const button=[...document.querySelectorAll('button')].find(item=>item.textContent.trim()==='Profile');if(button)button.click()})()`);await wait(100);
    await client.evaluate('document.querySelector("[data-testid=admin-account-section-rentals]").click()');await wait(50);
    if(await client.evaluate('document.querySelector("[data-testid=admin-rental-view-actions]")?.getAttribute("aria-pressed")!=="true"'))await client.evaluate('document.querySelector("[data-testid=admin-rental-view-actions]").click()');
    await wait(100);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');if(select){Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}));}})()`);await wait(100);
    const managedMobileKit=await client.evaluate(`(()=>{const tools=document.querySelector('[data-testid="owner-rental-tools"]'),strip=tools?.querySelector('[aria-label="Booked equipment images"]'),summary=tools?.querySelector('[data-testid="admin-handover-summary"]');return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,images:[...(strip?.querySelectorAll('img')??[])].map(image=>({alt:image.alt,src:image.getAttribute('src')})),handover:summary?.textContent??'',stripWidth:strip?.scrollWidth??0,stripClientWidth:strip?.clientWidth??0}})()`);
    assert(managedMobileKit.width===390&&managedMobileKit.scrollWidth<=managedMobileKit.width&&managedMobileKit.images.length===2&&managedMobileKit.images.every(image=>image.src?.startsWith('/fixtures/listing-photos/')),`The mobile Manage rental view keeps a real photo for every selected listing without horizontal page overflow: ${JSON.stringify(managedMobileKit)}`);
    assert.match(managedMobileKit.handover,/In-person collection/,'The mobile Manage rental view keeps the correct pickup method visible beside the listing photos');
    await client.evaluate(`document.querySelector('[data-testid="admin-handover-summary"]')?.scrollIntoView({block:'start',behavior:'instant'})`);await wait(50);
    fs.writeFileSync('/tmp/dbc-admin-managed-rental-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=compact-rental-action-groups]")');attempt++)await wait(50);
    await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]');if(rail)rail.scrollTop=rail.scrollHeight;const summary=document.querySelector('[data-testid="rental-action-group-payment"] summary');if(summary)summary.click()})()`);await wait(100);
    const adminRentalMobile=await client.evaluate(`(()=>{const groups=document.querySelector('[data-testid="compact-rental-action-groups"]'),box=groups?.getBoundingClientRect(),refund=document.querySelector('[data-testid="rental-action-refund"]'),tools=document.querySelector('[data-testid="owner-rental-tools"]'),payment=tools?.querySelector('[data-testid="rental-action-group-payment"]'),price=payment?.querySelector('[data-testid="rental-price-adjustment-tools"]'),label=node=>node?.querySelector(':scope > summary')?.innerText.replace(/[＋+]/g,'').replace(/\\s+/g,' ').trim()??'';return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,groupWidth:box?.width??0,groupCount:groups?.querySelectorAll(':scope > details').length??0,reviewRequestCount:tools?.querySelectorAll('[data-testid="admin-review-request"]').length??0,refundVisible:!!refund&&refund.getClientRects().length>0,paymentLabel:label(payment),refundGrouped:refund?.closest('[data-testid="rental-action-group-payment"]')===payment,priceGrouped:price?.parentElement?.closest('[data-testid="rental-action-group-payment"]')===payment,priceLabel:label(price),standalonePrice:!!tools?.querySelector(':scope > [data-testid="rental-price-adjustment-tools"]'),railText:document.querySelector('[data-testid="admin-account-action-rail"]')?.innerText.slice(-300)??null}})()`);
    fs.writeFileSync('/tmp/dbc-admin-rental-actions-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert(adminRentalMobile&&adminRentalMobile.scrollWidth<=adminRentalMobile.width&&adminRentalMobile.groupWidth>0&&adminRentalMobile.groupCount===3&&adminRentalMobile.refundVisible,`Compact account rental controls fit the phone viewport and expand cleanly: ${JSON.stringify(adminRentalMobile)}`);
    assert(adminRentalMobile.paymentLabel==='£ Adjust rental payment'&&adminRentalMobile.refundGrouped&&adminRentalMobile.priceGrouped&&adminRentalMobile.priceLabel==='Change rental total'&&!adminRentalMobile.standalonePrice,'The mobile account view keeps item refunds/credit and rental-total adjustment together without duplicating the price panel');
    assert.equal(adminRentalMobile.reviewRequestCount,1,'One selected rental shows one review-request control');
    await client.cmd('Emulation.setDeviceMetricsOverride',{width:1500,height:900,deviceScaleFactor:1,mobile:false});
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?approved-requests=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=admin-account-row]")');attempt++)await wait(50);
    await client.evaluate('document.querySelector("[data-testid=admin-account-row]").click()');await wait(100);
    await client.evaluate('document.querySelector("[data-testid=admin-account-section-rentals]").click()');await wait(50);
    if(await client.evaluate('document.querySelector("[data-testid=admin-rental-view-actions]")?.getAttribute("aria-pressed")!=="true"'))await client.evaluate('document.querySelector("[data-testid=admin-rental-view-actions]").click()');
    await wait(100);
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=owner-rental-tools] [data-testid=rental-action-reschedule]")===false&&!!document.querySelector("[data-testid=owner-rental-tools] article")');attempt++)await wait(50);
    const approvedDateControls=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="owner-rental-tools"]'),text=panel?.textContent??'',cancel=panel?.querySelector('[data-testid="rental-action-cancel"]');return{reschedule:!!panel?.querySelector('[data-testid="rental-action-reschedule"]'),cancel:!!cancel,cancelDisabled:cancel?.disabled??false,apply:text.includes('Review requested rental dates')}})()`);
    assert.deepEqual(approvedDateControls,{reschedule:false,cancel:true,cancelDisabled:true,apply:true},'An approved date request keeps its apply path, hides the duplicate date action, and shows cancellation as blocked until the open request is resolved');
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(150);
    const approvedCancelControls=await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="owner-rental-tools"]'),text=panel?.textContent??'';return{reschedule:!!panel?.querySelector('[data-testid="rental-action-reschedule"]'),cancel:!!panel?.querySelector('[data-testid="rental-action-cancel"]'),apply:text.includes('Review and process cancellation')}})()`);
    assert.deepEqual(approvedCancelControls,{reschedule:false,cancel:false,apply:true},'An approved cancellation keeps its process path and blocks conflicting direct rental actions until cancellation settles');
    await client.evaluate(`history.replaceState(null,'','/?operator-extension-dedupe=1');window.__renderOperatorInbox()`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('#operator-root [data-testid="rental-extension-panel"]')`);attempt++)await wait(50);
    const operatorExtensionDedupe=await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),history=root?.querySelector('[aria-label="Review customer requests"]'),rows=[...(history?.querySelectorAll('article')??[])],panel=root?.querySelector('[data-testid="rental-extension-panel"]'),status=panel?.querySelector('[data-testid="extension-request-status"]');return{ready:!!root?.querySelector('[data-conversation-scope]'),historyCount:rows.length,historyText:history?.textContent??'',activeDetailInHistory:history?.textContent.includes('Active extension should appear only in its dedicated panel.')??false,olderExtensionCount:rows.filter(row=>row.textContent.includes('Older declined extension remains in history.')).length,olderDateCount:rows.filter(row=>row.textContent.includes('Older date change remains in history.')).length,activePanelCount:root?.querySelectorAll('[data-testid="extension-request-status"]').length??0,activeLabel:status?.textContent??'',reviewButton:!!panel?.querySelector('[data-testid="extension-review"]'),errors:window.__errors}})()`);
    assert(operatorExtensionDedupe.ready&&operatorExtensionDedupe.activePanelCount===1&&operatorExtensionDedupe.reviewButton,`The RentalInbox's dedicated extension panel owns the one active request: ${JSON.stringify(operatorExtensionDedupe)}`);
    assert.equal(operatorExtensionDedupe.activeDetailInHistory,false,'The active extension is not repeated in RentalInbox generic request history');
    assert.equal(operatorExtensionDedupe.olderExtensionCount,1,'An older declined extension remains visible in RentalInbox request history');
    assert.equal(operatorExtensionDedupe.olderDateCount,1,'Other older request history remains visible beside the extension');
    assert.match(operatorExtensionDedupe.activeLabel,/Awaiting team approval/,'The active extension stays visible in the dedicated decision panel');
    assert.deepEqual(operatorExtensionDedupe.errors,[],'The selected RentalInbox extension review renders without browser errors');
    const operatorRentalContext=await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),kit=root?.querySelector('[data-testid="rental-items-in-chat"]'),tools=root?.querySelector('[data-testid="inbox-manage-rental"]');return{chatKit:!!kit,chatItems:kit?.querySelectorAll('[data-rental-item-title]').length??0,chatImages:[...(kit?.querySelectorAll('img')??[])].map(image=>({src:image.currentSrc||image.src,complete:image.complete,width:image.naturalWidth})),duplicateKitContext:!!tools?.querySelector('[aria-label="Booked equipment and handover"]'),managerContext:!!tools?.querySelector('[aria-label="Rental fulfilment details"]')}})()`);
    assert(operatorRentalContext.chatKit&&operatorRentalContext.chatItems>0,`The selected booking kit stays visible in the chat: ${JSON.stringify(operatorRentalContext)}`);
    assert.equal(operatorRentalContext.duplicateKitContext,false,'The operations drawer does not repeat the equipment, dates, renter and verification already shown in the chat');
    assert.equal(operatorRentalContext.managerContext,false,'The operations drawer does not repeat handover facts already shown in the chat');
    const operatorPriceControls=await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),panels=[...root.querySelectorAll('aside[aria-label="Rental price"]')],form=panels[0],button=[...(form?.querySelectorAll('button')??[])].find(node=>node.textContent==='Review price change'),tools=form?.closest('[data-testid="rental-price-adjustment-tools"]');return{count:panels.length,heading:tools?.querySelector('summary')?.textContent,withinPaymentGroup:!!tools?.closest('[data-testid="inbox-manage-rental"] [data-testid="rental-action-group-payment"]'),input:!!form?.querySelector('input[aria-label="New rental total"]'),reviewDisabled:button?.disabled??null}})()`);
    assert.deepEqual(operatorPriceControls,{count:1,heading:'Change rental total',withinPaymentGroup:true,input:true,reviewDisabled:true},'The inbox has one guarded price panel under Adjust rental payment');
    assert.equal(await client.evaluate(`!!document.querySelector('#operator-root [aria-label="Private Gaffer assistant"]')`),true,'Private Gaffer appears for the linked admin rental');
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='adminGaffer.answer')`),false,'Private Gaffer does not run without an explicit question');
    const beforePriceLookup=await client.evaluate('window.__mutationCalls.length');
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'request an additional rental payment');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
    await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-price-adjustment"]').click()`);await wait(150);
    for(let attempt=0;attempt<80&&!await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),target=root.querySelector('[data-testid="rental-price-adjustment-tools"]');return target?.open&&target.querySelector('summary')===document.activeElement;})()`);attempt++)await wait(50);
    const dedicatedPriceDisclosure=await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),target=root.querySelector('[data-testid="rental-price-adjustment-tools"]'),summary=target?.querySelector('summary'),active=document.activeElement,box=summary?.getBoundingClientRect(),style=summary?getComputedStyle(summary):null;return{open:!!target?.open,focused:summary===active,manageOpen:!!root.querySelector('[data-testid="inbox-manage-rental"]')?.open,activeTag:active?.tagName??null,activeTestId:active?.getAttribute('data-testid')??null,activeText:active?.textContent?.trim().slice(0,80)??null,summaryTabIndex:summary?.tabIndex??null,summaryDisplay:style?.display??null,summaryVisibility:style?.visibility??null,summaryAriaHidden:summary?.closest('[aria-hidden="true"]')?.tagName??null,summaryBox:box?{x:box.x,y:box.y,width:box.width,height:box.height}:null}})()`);
    assert.deepEqual({open:dedicatedPriceDisclosure.open,focused:dedicatedPriceDisclosure.focused,manageOpen:dedicatedPriceDisclosure.manageOpen},{open:true,focused:true,manageOpen:true},`The inbox opens the containing rental panel and focuses the one price-control disclosure: ${JSON.stringify(dedicatedPriceDisclosure)}`);
    assert.equal(await client.evaluate(`window.__mutationCalls.slice(${beforePriceLookup}).filter(call=>call.ref!=='rentalChat.markRead').length`),0,'Opening the price form does not propose a new price or trigger a financial action');
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'extend rental');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
    await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-extension"]').click()`);await wait(150);
    for(let attempt=0;attempt<80&&!await client.evaluate(`document.activeElement?.dataset.testid==='rental-extension-panel'`);attempt++)await wait(50);
    assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),'rental-extension-panel','Inbox extension search opens and focuses the actual sibling extension panel');
    assert.equal(await client.evaluate(`document.querySelector('#operator-root [data-testid="rental-extension-panel"]')?.closest('details')?.open`),true,'The extension disclosure is expanded');
    await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),existing=root.querySelector('[data-testid="admin-review-request"]');if(existing)existing.removeAttribute('data-testid');const parent=root.querySelector('[data-testid="inbox-manage-rental"]');const wrapper=document.createElement('details');wrapper.innerHTML='<summary>Nested group</summary><details data-testid="admin-review-request"><summary>Review invitation</summary><button>Send invitation</button></details>';parent.appendChild(wrapper);window.__reviewShortcutClicks=0;wrapper.querySelector('button').addEventListener('click',()=>window.__reviewShortcutClicks++);})()`);
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'send review');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
    await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-review-request"]').click()`);
    for(let attempt=0;attempt<40&&!await client.evaluate(`(()=>{const target=document.querySelector('#operator-root [data-testid="admin-review-request"]');return !!target?.open&&!!target.parentElement.open&&document.activeElement===target.querySelector('summary')})()`);attempt++)await wait(50);
    const reviewShortcut=await client.evaluate(`(()=>{const target=document.querySelector('#operator-root [data-testid="admin-review-request"]');return{targetOpen:target.open,parentOpen:target.parentElement.open,focus:document.activeElement===target.querySelector('summary'),activeTag:document.activeElement?.tagName??null,activeTestId:document.activeElement?.getAttribute('data-testid')??null,sent:window.__reviewShortcutClicks}})()`);
    assert.deepEqual({targetOpen:reviewShortcut.targetOpen,parentOpen:reviewShortcut.parentOpen,focus:reviewShortcut.focus,sent:reviewShortcut.sent},{targetOpen:true,parentOpen:true,focus:true,sent:0},`Inbox search expands all nested groups and focuses the review summary without sending: ${JSON.stringify(reviewShortcut)}`);
    await client.evaluate(`(()=>{const group=document.querySelector('#operator-root [data-testid="inbox-manage-rental"]');const actual=group.querySelector('[data-testid="rental-action-pickup"]');if(actual)actual.removeAttribute('data-testid');const button=document.createElement('button');button.dataset.testid='rental-action-pickup';button.textContent='Synthetic pickup';button.addEventListener('click',()=>window.__syntheticPickupClicks=(window.__syntheticPickupClicks||0)+1);group.appendChild(button);window.__syntheticPickupClicks=0;})()`);
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'mark picked up');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
    await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-record-pickup"]').click()`);await wait(120);
    await waitForBrowserState(()=>client.evaluate(`document.activeElement?.dataset.testid==='rental-action-pickup'`),Boolean,'pickup focus after the controls drawer opens');
    assert.equal(await client.evaluate(`window.__syntheticPickupClicks`),0,'Inbox search focuses pickup without clicking it');
    assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),'rental-action-pickup','Inbox search focuses the pickup control');
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [aria-label="Question for Gaffer"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'mark picked up');input.dispatchEvent(new Event('input',{bubbles:true}));input.closest('form').requestSubmit();})()`);await wait(120);
    await client.evaluate(`Array.from(document.querySelectorAll('#operator-root button')).find(button=>button.textContent==='Open Mark picked up').click()`);await wait(120);
    assert.equal(await client.evaluate(`window.__syntheticPickupClicks`),0,'Gaffer navigation focuses pickup without recording pickup');
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='bookings.setStatus')`),false,'Neither navigation path changes booking status');
    const inboxCallsBefore=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='checkout.refundRental').length`);
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'refund');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
    await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-refund"]').click()`);await wait(120);
    assert.equal(await client.evaluate(`!![...document.querySelectorAll('#operator-root h4')].find(node=>node.textContent.trim()==='Refund rental charge')`),true,'The full inbox opens the existing guarded rental refund form');
    await client.evaluate(`(()=>{const root=document.querySelector('#operator-root');const amount=root.querySelector('input[placeholder="Blank = full amount"]'),reason=root.querySelector('[data-testid="rental-operation-reason"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(amount,'12');amount.dispatchEvent(new Event('input',{bubbles:true}));Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Test refund reason');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(50);
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();input.click();})()`);await wait(40);
    await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-refund"]').click()`);await wait(100);
    assert.deepEqual(await client.evaluate(`(()=>{const root=document.querySelector('#operator-root');return [root.querySelector('input[placeholder="Blank = full amount"]')?.value,root.querySelector('[data-testid="rental-operation-reason"]')?.value]})()`),['12','Test refund reason'],'Reopening the refund shortcut preserves the draft');
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [aria-label="Question for Gaffer"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'refund');input.dispatchEvent(new Event('input',{bubbles:true}));input.closest('form').requestSubmit();})()`);await wait(100);
    await client.evaluate(`Array.from(document.querySelectorAll('#operator-root button')).find(button=>button.textContent==='Open Refund rental').click()`);await wait(100);
    assert.deepEqual(await client.evaluate(`(()=>{const root=document.querySelector('#operator-root');return [root.querySelector('input[placeholder="Blank = full amount"]')?.value,root.querySelector('[data-testid="rental-operation-reason"]')?.value]})()`),['12','Test refund reason'],'Gaffer also preserves the refund draft');
    assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='checkout.refundRental').length`),inboxCallsBefore,'The full-inbox shortcut never submits a refund');
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'credit');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
    await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-credits"]').click()`);await wait(50);
    assert.deepEqual(await client.evaluate(`window.__accountControlTarget`),{accountId:'account-jordan',email:'jordan@example.invalid',bookingId:'booking-camera',controlId:'credits'},'Account controls navigate with the exact selected account and rental');
    await client.evaluate(`window.__renderFocusedAccount(window.__accountControlTarget)`);
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('#focused-account-root [data-testid="admin-billing-view-credits"][aria-pressed="true"]')`);attempt++)await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('#focused-account-root [data-testid="admin-billing-view-credits"][aria-pressed="true"]')`),true,'The destination opens the requested account control');
    assert.match(await client.evaluate(`document.querySelector('#focused-account-root [data-testid="admin-chat-profile-name"]')?.textContent??''`),/Jordan Blake/,'The destination remains scoped to the selected customer');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?no-review=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=admin-account-row]")');attempt++)await wait(50);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake')).click()`);
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=admin-account-profile-sections]")');attempt++)await wait(50);
    const noReviewTabState=await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]');return{verificationTab:!!document.querySelector('[data-testid="admin-verification-review-action"]'),rentalsLabel:rail?.querySelector('[data-testid="admin-account-section-rentals"]')?.textContent??'',rentalCount:document.querySelectorAll('[data-testid="admin-rental-history-row"]').length}})()`);
    assert.equal(noReviewTabState.verificationTab,false,`Routine bookings do not create a blinking manual-review tab: ${JSON.stringify(noReviewTabState)}`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-verification-review-count"]')`),false,'Resolved Didit cases do not leave a stale review count');
    const adminNoReviewScreenshot = await client.cmd('Page.captureScreenshot',{format:'png'}); fs.writeFileSync('/tmp/dbc-admin-no-review.png',Buffer.from(adminNoReviewScreenshot.data,'base64'));
    assert.match(noReviewTabState.rentalsLabel,/Rentals\s*·\s*4/,'Rentals stay accessible in the rental section when no Didit case needs review');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?access-check=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=admin-account-row]")');attempt++)await wait(50);
    await wait(120);
    const manualVsEarned=await client.evaluate(`(()=>{const row=[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(item=>item.textContent.includes('Jordan Blake'));return{label:row?.textContent??'',earned:row?.dataset.earnedEncore??null,visualTier:row?.className??'',header:document.querySelector('[data-conversation-scope] header')?.textContent??''}})()`);
    assert.equal(manualVsEarned.earned,'1',`The synthetic member keeps its distinct earned level: ${JSON.stringify(manualVsEarned)}`);
    assert.match(manualVsEarned.visualTier,/subscriber/,'The initial directory response preserves the paid-plan visual tier without waiting for operational metrics');
    assert.match(manualVsEarned.label,/Earned Encore I · Override Encore II/,'The admin directory explicitly distinguishes earned progress from the manually assigned level');
    assert.match(manualVsEarned.header,/Encore II/,'The selected renter header shows the effective assigned tier while earned progress stays separately identified');
    await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]').click()`);await wait(70);
    for(const selector of ['[data-testid="admin-account-level"]','[data-testid="admin-account-encore-level"]'])assert.equal(await client.evaluate(`document.querySelector('${selector}')?.value`),selector.includes('encore')?'2':'pro',`The clear fixture starts with the expected manual value in ${selector}`);
    await client.evaluate(`(()=>{for(const selector of ['[data-testid="admin-account-level"]','[data-testid="admin-account-encore-level"]']){const select=document.querySelector(selector);Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'automatic');select.dispatchEvent(new Event('change',{bubbles:true}));}const reason=document.querySelector('[data-testid="admin-account-access-reason"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(reason,'Restore automatic access');reason.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-save-access"]').disabled`),false,'Returning both manual controls to Automatic enables a reasoned clear');
    await client.evaluate(`document.querySelector('[data-testid="admin-account-save-access"]').click()`);await wait(80);
    assert.deepEqual(await client.evaluate(`(()=>{const call=window.__mutationCalls.find(item=>item.ref==='accountAdmin.setRentalAccess');return call?{accountId:call.args.accountId,level:call.args.level,expectedLevel:call.args.expectedLevel,encoreLevel:call.args.encoreLevel,expectedEncoreLevel:call.args.expectedEncoreLevel,reason:call.args.reason}:null})()`),{accountId:'account-jordan',level:'automatic',expectedLevel:'pro',encoreLevel:'automatic',expectedEncoreLevel:2,reason:'Restore automatic access'},'Clearing the manual membership and Encore overrides submits one optimistic, audited mutation');
    assert.equal(await client.evaluate(`[...document.querySelectorAll('[role="status"]')].some(element=>element.textContent==='Rental tier and Encore saved.')`),true,'A successful clear receives the same concise confirmation as a save');
    await checkOwnerConversationHeader();
    await checkOwnerKitModal();
    await checkChatEmojiOverlay();
    await checkEmbeddedDocumentsFocus();
    await checkRetentionHistoryInAccountRail();
    await checkAdminControlCatalogue();
    console.log("PASS AccountAdmin and renter conversation UI: synthetic listing images, responsive chat, admin controls, and chat-only error recovery.");
  } finally {
    if (client) { client.close(); try { await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`); } catch {} }
    if (chrome && chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await exited; }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await wait(300); await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
