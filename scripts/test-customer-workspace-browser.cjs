const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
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
assert.match(accountPageSource, /api\.accounts\.myBookingsPage,\s*account\.token && \["rentals", "calendar", "invoices"\]\.includes\(tab\)\s*\?\s*\{ token: account\.token \}\s*:\s*"skip"/, "Rental history is not fetched in the independent messages tab");
assert.match(accountPageSource, /api\.rentalChat\.unreadTotals,\s*account\.token\s*\?\s*\{ token: account\.token \}\s*:\s*"skip"/, "The account sidebar badge remains current on the messages tab");
assert.doesNotMatch(accountPageSource, /<RenterChat bookings=/, "The renter chat does not receive the unrelated booking-history result");
assert.doesNotMatch(renterChatSource, /bookings\??:/, "The renter chat has no unused booking-history dependency");
assert.match(checkoutPageSource, /<span>\{currentQuote\.reductionLabel \?\? "Rental discount"\}<\/span>/, "Checkout displays the authoritative selected benefit label returned with its quote");
assert.match(cartPageSource, /label=\{quote\.reductionLabel \?\? "Rental discount"\}/, "The cart summary displays the same authoritative selected benefit label");
const rentalConversationSource = fs.readFileSync(path.join(root, "src/components/rentals/RentalConversation.tsx"), "utf8");
assert.match(rentalConversationSource, /Turn on chat alerts to get replies here\. Installing the app is optional\./, "Android and other browsers are not told installation is required for push");
assert.match(rentalConversationSource, /&& !installed \? "ios" : "browser"/, "An iPhone already opened from its Home Screen is not asked to install again");
assert.doesNotMatch(rentalConversationSource, /Android: Chrome ⋮ → Install app/, "The invitation does not misstate Android push requirements");


const cameraListingPhoto = "/fixture-fx3.webp";
const syntheticAvatarSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><defs><linearGradient id="bg" x2="0" y2="1"><stop stop-color="#42616a"/><stop offset="1" stop-color="#263c42"/></linearGradient></defs><rect width="80" height="80" fill="url(#bg)"/><path d="M10 80c3-18 14-27 30-27s27 9 30 27" fill="#b77c5d"/><path d="M25 35c0-16 7-24 16-24s16 8 16 24v9c-3 10-9 16-16 16s-13-6-16-16z" fill="#d9ad8c"/><path d="M24 32c0-17 7-25 18-25 12 0 18 9 16 27l-4-7c-6 1-13-1-21-6-1 7-4 11-9 14z" fill="#292627"/><path d="M32 39h2m12 0h2" stroke="#483731" stroke-width="2" stroke-linecap="round"/><path d="M35 47c3 2 7 2 10 0" fill="none" stroke="#9b5f50" stroke-width="1.5" stroke-linecap="round"/></svg>');
const lensListingPhoto = "/fixture-2470.webp";
const accounts = [
  { id: "account-jordan", email: "jordan@example.invalid", name: "Jordan Blake", tier: "pro", override: "automatic", encoreOverride: "3", accessRevision: 7, encoreLevel: 3, earnedEncoreLevel: 3, blocked: false, blockedReason: "", hasSubscription: true, subscriptionTier: "pro", verified: true, verifiedUntil: Date.UTC(2030, 1, 1), avatarUrl: "/synthetic-avatar.svg", visualTier: "subscriber" },
  { id: "account-riley", email: "riley@example.invalid", name: "Riley Chen", tier: "standard", override: "automatic", encoreOverride: "automatic", encoreLevel: 2, earnedEncoreLevel: 2, blocked: false, blockedReason: "", hasSubscription: false, subscriptionTier: null, verified: false, avatarUrl: null, visualTier: "encore2" },
  { id: "account-casey", email: "casey@example.invalid", name: "Casey Morgan", tier: "standard", override: "automatic", encoreOverride: "automatic", encoreLevel: 1, earnedEncoreLevel: 1, blocked: false, blockedReason: "", hasSubscription: false, subscriptionTier: null, verified: true, verifiedUntil: Date.UTC(2030, 1, 1), avatarUrl: null, visualTier: "encore1" },
  { id: "account-taylor", email: "taylor@example.invalid", name: "Taylor Reed", tier: "standard", override: "automatic", encoreOverride: "automatic", encoreLevel: null, earnedEncoreLevel: null, blocked: false, blockedReason: "", hasSubscription: false, subscriptionTier: null, verified: false, avatarUrl: null, visualTier: "guest" },
  { id: "account-alex", email: "alex@example.invalid", name: "Alex Park", tier: "standard", override: "automatic", encoreOverride: "automatic", encoreLevel: 0, earnedEncoreLevel: 0, blocked: false, blockedReason: "", hasSubscription: false, subscriptionTier: null, verified: true, verifiedUntil: Date.UTC(2030, 1, 1), avatarUrl: null, visualTier: "guest" },
];
const rentals = [
  { id: "booking-camera", status: "confirmed", total: 180, title: "Sony FX3 camera", start: Date.UTC(2030, 0, 2), end: Date.UTC(2030, 0, 4), imageSources: [cameraListingPhoto], quantity: 3, items: [{title:"Sony FX3 camera",qty:1,heroImage:cameraListingPhoto,imageSources:[]},{title:"Sony 24–70mm lens",qty:2,imageSources:[lensListingPhoto]}] },
  { id: "booking-lens", status: "returned", total: 80, title: "Sony 24–70mm lens", start: Date.UTC(2029, 11, 20), end: Date.UTC(2029, 11, 22), imageSources: [lensListingPhoto], quantity: 1, items: [{title:"Sony 24–70mm lens",qty:1,heroImage:lensListingPhoto,imageSources:[lensListingPhoto]}] },
  { id: "booking-review", status: "pending_verification", idVerifyStatus: "manual_review", verificationProvider: "didit", total: 45, title: "Verification case", start: Date.UTC(2030, 0, 5), end: Date.UTC(2030, 0, 6), imageSources: [cameraListingPhoto], quantity: 1 },
  { id: "booking-legacy", status: "confirmed", total: 90, title: "Sony 24–70mm lens", start: Date.UTC(2029, 10, 2), end: Date.UTC(2029, 10, 4), imageSources: [lensListingPhoto], quantity: 1 },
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
import {RentalConversation} from './src/components/rentals/RentalConversation';
import {AccountProvider} from './src/components/account/AccountProvider';
import {CartProvider} from './src/components/cart/CartProvider';
import rentalConversationStyles from './src/components/rentals/RentalConversation.module.css';
import {RenterChat} from './src/components/RenterChat';
import {RenterRentalTools} from './src/components/rentals/RenterRentalTools';
window.__mutationCalls=[]; window.__queryCalls=[]; window.__lastDirectoryArgs=null; window.__lastSearchArgs=null; window.addEventListener('dbc:request-renter-notification-status',()=>window.dispatchEvent(new CustomEvent('dbc:renter-notification-status',{detail:{accountId:'fixture-renter-account',status:location.search.includes('notifications-active=1')?'active':location.search.includes('notifications-unavailable=1')?'unavailable':'inactive'}})));
window.__archives=location.search.includes('retention-review=1')||location.search.includes('retention-link=1')?[{_id:'archive-fixture',bookingId:'booking-fixture',status:'complete',source:'didit',retention:location.search.includes('retention-link=1')?{viewable:false,needsReview:true,expiresAt:null,activeRentals:0,openCases:0,status:'unknown-closure',reviewWindowEligible:false,reviewReason:'A linked rental record is missing'}:{viewable:true,needsReview:true,expiresAt:Date.now()+90*86400000,activeRentals:0,openCases:0,status:'unknown-closure',reviewWindowEligible:true,reviewStartedAt:Date.now(),reviewDetails:{kind:'case-chronology',bookingId:'linked-booking-fixture',caseId:'case-fixture',openedAt:1700000000000,closedAt:null}},retentionReview:location.search.includes('retention-link=1')?{state:'needs_link',generation:7,missingBookingId:'bookings-missing',linkedRentals:1,casesScanned:0}:undefined,documents:[{id:'document-fixture',kind:'id_front',contentType:'image/jpeg',size:2048,savedAt:Date.now(),available:false}],copiesReady:false,readProofExpiresAt:null}]:[{_id:'archive-fixture',bookingId:'booking-fixture',status:'complete',source:'didit',retentionHoldReason:'Open insurance claim',retentionHoldRevision:7,retention:{viewable:true,expiresAt:Date.now()+30*86400000,activeRentals:0,openCases:0,status:'expires',permanent:false},documents:[],copiesReady:false,readProofExpiresAt:null}];
if(location.search.includes('retention-closures=1'))window.__archives=[{_id:'archive-fixture',bookingId:'booking-fixture',status:'complete',source:'didit',retention:{viewable:true,needsReview:true,expiresAt:null,activeRentals:0,openCases:0,status:'unknown-closure',missingRentalClosure:true,invalidCaseClosure:true,reviewDetails:{kind:'case-chronology',bookingId:'booking-match',caseId:'case-fixture',openedAt:1700000000000,closedAt:null}},retentionReview:{state:'complete',generation:7,linkedRentals:1,casesScanned:1},documents:[],copiesReady:false,readProofExpiresAt:null}];
const renter = location.search.includes('renter=');
window.__renderHandoverWorkspace=()=>{
  const host=document.createElement('div');
  host.id='handover-workspace-root';
  host.style.cssText='position:fixed;inset:0;z-index:10000;overflow:auto;background:#111';
  document.body.appendChild(host);
  createRoot(host).render(<AccountProvider><CartProvider><RentalWorkspace token="synthetic-admin" bookingId="booking-camera" onClose={()=>{}} onChat={()=>{}}/></CartProvider></AccountProvider>);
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
      focusEmail={emailFocus?'linked@example.invalid':null} focusEmailRevision={revision}
      focusRevision={1} onOpenAccountControl={target=>window.__accountControlTarget=target}
    />;
    operatorRoot.render(<AccountProvider><CartProvider>
      {window.__inboxFitFixture ? <ManagementShell role="admin" title="Messages" name="DB Cinema team" active="inbox" nav={[{key:"accounts",label:"Customers",icon:"people"},{key:"inbox",label:"Messages",icon:"chat"}]} onNavigate={()=>{}} actions={<><OwnerNotificationBell token="synthetic-admin"/><a href="/admin/reviews" className="rounded-lg border border-white/15 px-3 py-2 text-[10px] text-white/65">Review queue</a><button type="button" className="rounded-lg border border-white/15 px-3 py-2 text-[10px] text-white/65">Lock</button></>}>{inbox}</ManagementShell> : inbox}
    </CartProvider></AccountProvider>);
  };
  render(emailFocus?1:0);
  if(emailFocus)window.__openFocusedInboxEmailAgain=()=>render(2);
};
window.__renderEmailGuard=()=>{const host=document.createElement('div');host.id='email-guard-root';host.style.cssText='position:fixed;inset:0;z-index:10000;overflow:auto;background:#111';document.body.appendChild(host);createRoot(host).render(<AccountProvider><CartProvider><RentalConversation token="synthetic-admin" accountId="account-jordan" admin title="Email conversation" stage="Support"/></CartProvider></AccountProvider>);};
window.__renderFocusedAccount=target=>{const host=document.createElement('div');host.id='focused-account-root';host.style.cssText='position:fixed;inset:0;z-index:10001;overflow:auto;background:#111';document.body.appendChild(host);createRoot(host).render(<AccountProvider><CartProvider><AccountAdmin token="synthetic-admin" initialControlFocus={target}/></CartProvider></AccountProvider>);};
    createRoot(document.getElementById('root')).render(<AccountProvider><CartProvider>{location.search.includes('credit=1') ? <RealCreditPanel token="synthetic-admin" accountId="account-jordan"/> : location.search.includes('documents=1') ? <RealDocuments token="synthetic-admin" accountId="account-jordan" onRental={id=>window.__investigateRental=id}/> : renter ? <ManagementShell role="renter" title="Messages" name="Jordan Blake" active="chat" nav={[{key:'rentals',label:'My rentals'},{key:'chat',label:'Messages'}]} onNavigate={key=>window.__navigation=key}>{location.search.includes('extension=1') ? <div className={rentalConversationStyles.renterInbox}><RentalConversation token="synthetic-renter" bookingId="booking-camera" title="Sony FX3 camera" stage="confirmed" renterWorkspace bookingSummary={{dates:'2 Jan 2030 – 4 Jan 2030',count:2,items:[{title:'Sony FX3 camera',qty:1,imageSources:[${JSON.stringify(cameraListingPhoto)}]},{title:'Sony 24–70mm lens',qty:2,imageSources:[${JSON.stringify(lensListingPhoto)}]}]}} tools={<RenterRentalTools token="synthetic-renter" bookingId="booking-camera" embeddedInDialog />} /></div> : location.search.includes('renter=2') ? <RentalConversation token="synthetic-renter" title="Account support" stage="Support" renterWorkspace workspaceIdentity={{name:'Private customer',privatePortrait:<span data-private-portrait/>}} onStar={()=>{}} /> : <div id="renter-chat" className="tab-in mt-6"><RenterChat focusBookingId="general"/></div>}</ManagementShell> : <ManagementShell role="admin" title="Customers & members" name="DB Cinema team" active="accounts" nav={[{key:'overview',label:'Dashboard',icon:'dashboard'},{key:'bookings',label:'Rentals',icon:'rentals'},{key:'accounts',label:'Customers & members',icon:'people'},{key:'inbox',label:'Messages',icon:'messages'}]} onNavigate={key=>window.__navigation=key} actions={<><button aria-label="Notifications">◌</button><button>Lock</button></>}><AccountAdmin token="synthetic-admin" onRental={id=>window.__investigateRental=id} onConversation={(accountId,bookingId)=>window.__openedFullInbox={accountId,bookingId}}/></ManagementShell>}</CartProvider></AccountProvider>);
`;
const mocks = {
  name: "customer-workspace-synthetic-data",
  setup(build) {
    build.onResolve({ filter: /^(next\/(link|image|navigation)|convex\/react|@cvx\/_generated\/api|\.\/account\/AccountProvider|@\/components\/admin\/AccountCreditPanel|@\/components\/admin\/CustomerInvite|@\/components\/account\/BookingReview|\.\/(RentalAdditionApproval|SavedCardCharges|RentalVerificationSummary|RentalDeliveryQuoteApproval))$/ }, args => ({ path: args.path, namespace: "customer-fixture" }));
    build.onLoad({ filter: /.*/, namespace: "customer-fixture" }, args => {
      if (args.path === "next/link") return { loader: "jsx", resolveDir: root, contents: `import React from 'react'; export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}` };
      if (args.path === "next/navigation") return { loader: "js", contents: `export const usePathname=()=>location.pathname;export const useRouter=()=>({push:url=>location.assign(url),replace:url=>location.replace(url),refresh:()=>{}});export const useSearchParams=()=>new URLSearchParams(location.search);` };
      if (args.path === "next/image") return { loader: "jsx", resolveDir: root, contents: `import React from 'react';export default function Image(props){return <img {...props}/>} ` };
      if (args.path === "./account/AccountProvider") return { loader: "js", contents: `export const useAccount=()=>({token:'synthetic-renter'});` };
      if (args.path === "convex/react") return { loader: "jsx", resolveDir: root, contents: `
        const subscribeRentalContext=notify=>{
          window.addEventListener('fixture:resolve-rental-context',notify);
          return ()=>window.removeEventListener('fixture:resolve-rental-context',notify);
        };
        const rentalContextResolved=()=>!location.search.includes('delayed-rental-context=1')||window.__rentalContextResolved===true;
        export const useQueries=requests=>Object.fromEntries(Object.entries(requests).map(([key,{query,args}])=>{try{return [key,useQuery(query,args)]}catch(error){return [key,error]}}));
        export const useQuery=(ref,args)=>{
          if(args==='skip')return undefined;
          if(ref==='emailInbox.rentalOwnerEmailTarget'&&location.search.includes('owner-send-email=1')){
            window.__queryCalls.push({ref,args});
            return args.accountId==='account-jordan'&&args.bookingId==='booking-camera'?{email:'jordan@example.invalid'}:null;
          }
          if(ref==='rentalPriceState.preview')window.__queryCalls.push({ref,args});
          if(ref==='rentalChat.getSendAttempt'){
            if(window.__inboxFitFixture)window.__queryCalls.push({ref,args});
            return null;
          }
          if(ref==='adminNotifications.device'&&window.__inboxFitFixture)return {enabled:true,configured:false};
          if(ref==='restrictedIdentityAlerts.attention'&&window.__inboxFitFixture&&!window.__alertPaginationFixture)return Array.from({length:5},(_,i)=>({id:'job-'+i,bookingId:'booking-camera',attempts:i+1}));
          if(ref==='rentalChat.unreadBreakdown'&&window.__inboxChannelsFixture){window.__queryCalls.push({ref,args});return {rentals:2,general:1};}
          if(ref==='rentalChat.unreadTotals'&&window.__inboxChannelsFixture){window.__queryCalls.push({ref,args});return 3;}
          if(location.search.includes('inbox-aux-failure=1')&&!window.__auxiliaryRecovered&&[
            'emailInbox.adminInbox','gmailConnection.status','rentalChat.unreadBreakdown',
            'adminNotifications.priorityUnread','restrictedIdentityAlerts.attention','restrictedIdentityAlerts.recheckAttention',
          ].includes(ref))throw new Error('Synthetic optional inbox query failed');
          if(ref==='emailInbox.adminInbox'&&window.__inboxEmailThread)return {authorized:true,items:[window.__inboxEmailThread]};
          if(ref==='emailInbox.adminThread'&&window.__inboxEmailThread)return {authorized:true,thread:window.__inboxEmailThread,messages:[]};
          if(ref==='rentalChat.messages'&&location.search.includes('equipment-enquiry=1')&&args.bookingId==='booking-camera'){
            return {notificationScope:null,page:[{_id:'equipment-enquiry-fixture',sender:'renter',text:'Can I add two Sony 24–70mm lenses to my rental?',meta:{kind:'equipment_addition_enquiry',items:[['listing-lens',Date.UTC(2030,0,3),Date.UTC(2030,0,4)],['listing-lens',Date.UTC(2030,0,3),Date.UTC(2030,0,4)]]},at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',quickReplies:[]};
          }
          if(ref==='rentalChat.messages'&&location.search.includes('chat-message-error=1')&&(window.__chatMessageErrorAttempts??0)<2){window.__chatMessageErrorAttempts=(window.__chatMessageErrorAttempts??0)+1;throw Error('Synthetic chat query outage');}
          if(ref==='chatAttachments.availability')return true;
          if(ref==='catalog.adminListListings'&&location.search.includes('kit-modal=1'))return {page:[{_id:'listing-camera',title:'Sony FX3 camera',slug:'sony-fx3-camera',heroImage:${JSON.stringify(cameraListingPhoto)},bookable:true,displayOnly:false}],isDone:true,continueCursor:''};
          if(ref==='emailInbox.adminThread'&&location.search.includes('email-guard=')){const status=new URLSearchParams(location.search).get('email-guard');return status==='loading'?undefined:{authorized:true,replyDeliveryStatus:status==='ready'?null:status};}
          if(ref==='rentalChat.messages'&&location.search.includes('email-guard='))return {page:[{_id:'email-chat-fixture',sender:'renter',text:'Please help.',at:Date.now(),...(location.search.includes('cross-direct=1')?{}:{meta:{channel:'email',emailThreadId:'email-thread-fixture',emailMessageId:'email-message-fixture'}})}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:true,awaitingReply:false},quickReplies:location.search.includes('draft-suggestion=1')?[{label:'Confirm details',text:'I will check your rental details.'}]:[],renter:{name:'Jordan'}};
          if(ref==='privateVerificationPortrait.availability')return true;
          if(ref==='verificationArchive.accountDocuments')return location.search.includes('documents-focus=1')?(window.__documentArchives?.[args.accountId]??[]):window.__archives;
          if(ref==='verificationRetentionReview.candidates')return {candidates:[{bookingId:'booking-match',status:'returned',title:'Sony FX3 camera'}],more:false,cursor:null};
          if(ref==='verificationRetentionReview.missingClosures')return {rentals:[{bookingId:'booking-match',status:'returned',title:'Sony FX3 camera'}],more:false,cursor:null};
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
            return {_id:args.bookingId,number:'DBC-CAMERA',customerName:'Jordan Blake',email:'jordan@example.invalid',issuedAt:Date.UTC(2030,0,1),status:'confirmed',lineItems:[{title:'Sony FX3 camera',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),lineTotal:180}],subtotal:180,discount:0,creditApplied:0,membershipCreditApplied:0,deliveryFee:0,total:180,rentalRefunded:0,accountCreditIssued:0,depositAmount:0,depositRefundAmount:0,depositHoldAmount:0,depositHoldStatus:null};
          }
          if(ref==='securityChargeState.list'){
            window.__queryCalls.push({ref,args});
            const created=window.__chargeCreated?.bookingId===args.bookingId?[window.__chargeCreated]:[];
            return location.search.includes('billing-children=1')&&args.admin?{depositPaid:0,depositRetained:0,depositRefunded:0,remaining:100,limit:100,used:0,paid:0,reserved:0,cardStatus:'saved',damageAssessed:0,lateAssessed:0,returnedAt:Date.UTC(2030,0,4),securityPolicyVersion:'2026-11-immediate-claim-v2',rows:created}:null;
          }
          if(ref==='rentalExtensions.state'){
            window.__queryCalls.push({ref,args});
            const paidExtension=location.search.includes('paid-extension=1')&&!args.admin;
            const request=args.admin&&['booking-camera','booking-legacy'].includes(args.bookingId)?[{id:args.bookingId==='booking-legacy'?'extension-legacy':'extension-camera',decisionSnapshot:'fixture-extension-decision-snapshot',status:'pending',amount:24.68,cardDuePence:2468,creditAppliedPence:0,requestedReturnTime:'17:00',reason:'',items:[{lineIndex:0,title:args.bookingId==='booking-legacy'?'Legacy camera':'Sony FX3 camera',qty:1,end:Date.UTC(2030,0,5)}]}]:paidExtension?[{id:'extension-paid-fixture',status:'awaiting_payment',amount:24.68,requestedReturnTime:'17:00',approvedReturnTime:'17:00',extraDays:1,url:'https://checkout.stripe.com/c/pay/cs_test_synthetic',expiresAt:Date.UTC(2030,0,2)+(location.search.includes('expiry-boundary=1')?999:0),items:[{lineIndex:0,title:'Sony FX3 camera',qty:1,end:Date.UTC(2030,0,5)}]}]:[];
            return {serverNow:(window.__extensionServerNow??=Date.now()),status:'confirmed',actionReady:!location.search.includes('gated=1'),locked:false,pickupTime:'09:00',returnTime:'17:00',items:[{index:0,listingId:'listing-camera',slug:'sony-fx3',title:'Sony FX3 camera',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),returnTime:'17:00',imageSources:[${JSON.stringify(cameraListingPhoto)}]},{index:1,listingId:'listing-lens',slug:'sony-24-70',title:'Sony 24–70mm lens',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),returnTime:'17:00',imageSources:[${JSON.stringify(lensListingPhoto)}]}],requests:request,paymentsEnabled:true};
          }
          if(ref==='rentalExtensions.quote')return {available:true,partialAvailability:true,availableIndexes:[0],unavailableItems:[{lineIndex:1,title:'Sony 24–70mm lens',qty:1,reason:'Unavailable for the extra dates',stockBlocked:true}],items:[{lineIndex:0,listingId:'listing-camera',title:'Sony FX3 camera',qty:1,start:Date.UTC(2030,0,5),end:Date.UTC(2030,0,6),lineTotal:24.68}],priceDelta:24.68,baseLines:'fixture-base',benefitSaving:0,requestedReturnTime:args.requestedReturnTime};
          if(ref==='rentalExtensions.renterAlternatives')return {unavailableItems:[{index:1,alternatives:[{slug:'fx6-alt',title:'Sony FX6 camera',heroImage:${JSON.stringify(cameraListingPhoto)},imageSources:[],total:68}]}]};
          if(ref==='rentalOperations.details'){
            window.__queryCalls.push({ref,args});
            const refundCase=new URLSearchParams(location.search).get('refund-case');
            const refundFixture=args.bookingId==='booking-legacy'?refundCase:null;
            const booking={_id:args.bookingId,status:args.bookingId==='booking-review'?'pending_verification':refundFixture==='active'||refundFixture==='conflict'?'active':refundFixture==='returned'?'returned':'confirmed',lineItems:[{title:'Sony FX3 camera',listingId:'listing-camera',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),lineTotal:180}],rentalRefunds:args.bookingId==='booking-legacy'&&window.__pendingRefundReceipt?[window.__pendingRefundReceipt]:[],fulfilment:'pickup',guestName:'Jordan Blake',guestEmail:'jordan@example.invalid',idVerifyStatus:args.bookingId==='booking-review'?'manual_review':'verified',verificationProvider:'didit',verificationNote:args.bookingId==='booking-review'?'A required check did not pass.':undefined,diditSessionId:'synthetic-session',total:180,depositAmount:0,activeAdditionId:refundFixture==='conflict'?'addition-in-progress':undefined,cancellationKind:refundFixture==='credit'?'store_credit':refundFixture==='active'||refundFixture==='conflict'?'no_refund':'full_refund',stripePaymentIntentId:'pi_synthetic',controlsSnapshot:'synthetic-snapshot'};
            if(args.bookingId==='booking-legacy'&&location.search.includes('visual=1'))Object.assign(booking,{itemRefundSourceUncertain:true,itemPaymentLedgerVersion:1,itemPaymentLedger:[{listingId:'listing-camera',qty:1,sources:[{paymentIntentId:'pi_synthetic',amountPence:12000},{paymentIntentId:'pi_upgrade',amountPence:6000}]}],checkoutLineFunding:[{listingId:'listing-camera',qty:1,card:180}]});
            if(args.bookingId==='booking-camera'&&window.__deliveryUnverified)booking.idVerifyStatus='manual_review';
            if(location.search.includes('billing-children=1')&&['booking-camera','booking-lens','booking-legacy','booking-riley'].includes(args.bookingId))Object.assign(booking,{securityPolicyVersion:'2026-11-immediate-claim-v2',savedCardStatus:'saved',savedCardLimit:100,savedCardChargeReservedPence:0,savedCardChargePaidPence:0,actualReturnedAt:Date.UTC(2030,0,4)});
            if(args.bookingId==='booking-camera')booking.lineItems=[{title:'Sony FX3 camera',listingId:'listing-camera',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),lineTotal:180,heroImage:${JSON.stringify(cameraListingPhoto)},imageSources:[${JSON.stringify(cameraListingPhoto)}]},{title:'Sony 24–70mm lens',listingId:'listing-lens',qty:2,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),lineTotal:90,heroImage:${JSON.stringify(lensListingPhoto)},imageSources:[${JSON.stringify(lensListingPhoto)}]}]; window.__lastRentalDetails=booking;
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
          if(ref==='rentalAdditionState.enquiryDraft'&&location.search.includes('equipment-enquiry=1')){
            window.__queryCalls.push({ref,args});
            if(location.search.includes('enquiry-pending=1'))return {ready:false,items:[],reason:'Wait for Didit verification before sending a quote.'};
            return {ready:true,items:[{listingId:'listing-lens',qty:2,start:Date.UTC(2030,0,3),end:Date.UTC(2030,0,4),title:'Sony 24–70mm lens',imageSources:[${JSON.stringify(lensListingPhoto)}],availableToReview:true,pickupCovered:true,quoteStatus:null}]};
          }
          if(ref==='rentalAdditionState.preview'&&location.search.includes('equipment-enquiry=1')){
            window.__queryCalls.push({ref,args});
            return {ok:true,listingId:args.listingId,qty:args.qty,start:args.start,end:args.end,lineTotal:84,securityCharge:0,snapshot:'enquiry-booking-snapshot',quoteSnapshot:'enquiry-price-snapshot'};
          }
          if(ref==='rentalAdditionState.list')return window.__additionRecovery && args.bookingId==='booking-camera'?[{_id:'addition-recovery-fixture',bookingId:args.bookingId,title:'Sony lens',qty:1,lineTotal:20,securityCharge:0,status:'prepared',recoveryNeedsReview:true}]:[];
          if(ref==='rentalRequests.context'&&!useSyncExternalStore(subscribeRentalContext,rentalContextResolved))return undefined;
          if(ref==='rentalRequests.context')return {status:'confirmed',actionReady:!location.search.includes('gated=1'),canRequestKitChange:!location.search.includes('gated=1'),canRequestDelivery:!location.search.includes('gated=1'),canRequestRefund:!location.search.includes('gated=1'),canPrepareKitQuote:!location.search.includes('gated=1')&&!location.search.includes('kit-change-offline=1'),start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),items:[{index:0,title:'Sony FX3 camera',start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),qty:1,heroImage:${JSON.stringify(cameraListingPhoto)},imageSources:[${JSON.stringify(cameraListingPhoto)}]},{index:1,title:'Sony 24–70mm lens',start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),qty:1,heroImage:${JSON.stringify(lensListingPhoto)},imageSources:[${JSON.stringify(lensListingPhoto)}]}],cancellationKind:'full_refund',cancellationFullRefundDays:7,cancellationTermsVersion:'2026-11-v21',direct:true,selfService:true,locked:false};
          if(ref==='cancellationRecovery.renterStatus')return null;
          if(ref==='rentalOperations.renterReschedulePreview')return {ok:true,start:args.start,end:args.start+2*86400000,controlsSnapshot:'synthetic-snapshot'};
          if(ref==='accountCredits.adminHistory')return [{id:'credit-fixture',amount:5,reason:'Booking adjustment',createdAt:Date.UTC(2030,0,1),expiresAt:Date.UTC(2031,0,1)}];
          if(ref==='accountCredits.grantStatus'){window.__queryCalls.push({ref,args});return {revision:0,latest:null,receipt:null,availablePence:1200};}
          if(ref==='accountAdmin.detail'){
            const result=window.__detailOverride??window.__details[args.accountId]??null;
            if(result&&location.search.includes('no-review=1'))return {...result,rentals:(result.rentals??[]).map(rental=>({...rental,status:'confirmed',idVerifyStatus:'verified'}))};
            return result;
          }
          if(ref==='rentalSwapState.readiness')return true;
          if(ref==='membershipInvoiceReviews.adminList')return args.accountId==='account-jordan'?[{invoiceId:'in_synthetic',reason:'processing_error',createdAt:Date.UTC(2030,0,1),retry:{state:'available'}}]:[];
          if(ref==='membershipRefundJobs.adminList')return args.accountId==='account-jordan'?[{invoiceId:'in_synthetic',refundId:'re_synthetic',updatedAt:Date.UTC(2030,0,1)}]:[];
          if(ref==='accountAdmin.verificationReviews'){const rentals=(window.__details[args.accountId]?.rentals??[]).map(rental=>location.search.includes('no-review=1')?{...rental,idVerifyStatus:'verified'}:rental);return window.__reviewOverride??{accountId:args.accountId,items:rentals.filter(rental=>rental.verificationProvider==='didit'&&rental.idVerifyStatus==='manual_review'&&['pending_verification','confirmed','active'].includes(rental.status)),more:false};}
          if(ref==='accountAdmin.possibleRestrictedIdentityMatchesForAccount'){window.__queryCalls.push({ref,args});return args.accountId==='account-jordan'?{matches:[{id:'account-riley',name:'Riley Chen',email:'riley@example.invalid',blockedReason:'Prior issue',bookings:[{id:'booking-camera',title:'Sony FX3 camera',status:'confirmed',start:Date.UTC(2030,0,2)},{id:'booking-legacy',title:'Sony 24–70mm lens',status:'confirmed',start:Date.UTC(2029,10,2)}]}],more:false}:{matches:[],more:false};}
          if(ref==='accountAdmin.history')return window.__historyOverride??{accountId:args.accountId,items:[
            {_id:'access-history-fixture',kind:'encore_level',before:'1',after:'2',reason:'Fixture access update',at:Date.UTC(2030,0,2)},
            {_id:'credit-history-fixture',kind:'credit_grant',before:'',after:'GBP 5.00',reason:'Fixture credit issue',at:Date.UTC(2030,0,1)},
            {_id:'credit-receipt-history-fixture',kind:'credit_grant_acknowledged',before:'',after:'',reason:'Fixture receipt',at:Date.UTC(2030,0,1)},
          ]};
          if(ref==='accountAdmin.directoryMetrics')return location.search.includes('access-check=1')?undefined:args.accountIds.map(id=>({id,activeRentals:id==='account-jordan'?1:0,activeRentalsMore:false,credit:12,unreadMessages:id==='account-jordan'?3:id==='account-riley'?1:0,lastMessage:({'account-jordan':'Can you confirm the camera kit?','account-riley':"Thanks! I will extend the rental through Friday.",'account-casey':'Do you have a matte box in stock?','account-taylor':'Great — confirmed for pickup at 9 AM.','account-alex':'What are the rental options for the new camera body?'})[id]??null}));
          if(ref==='rentalChat.messages'&&location.search.includes('message-links=1'))return {notificationScope:'fixture-renter-account',page:[{_id:'chat-safe-links',sender:'bot',text:'Payment:\\nhttps://checkout.stripe.com/c/pay/cs_live_approved.\\nDidit: [Continue verification](https://verify.didit.me/session/demo)\\nMap: https://www.google.com/maps/place/Trafalgar+Square\\nUnsafe: javascript:alert(1) https://checkout.stripe.com.evil.example/pay\\nWrong Stripe route: https://checkout.stripe.com/account/session',at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan',phone:'+44 7700 900123',photo:null}};
          if(ref==='rentalChat.messages'&&location.search.includes('delivery-safe-message=1'))return {notificationScope:'fixture-renter-account',page:[{_id:'delivery-safe-message',sender:'system',text:'Open your delivery quote in this conversation to continue.',meta:{kind:'paylink',deliveryPaymentCard:true},at:Date.UTC(2029,11,28)},{_id:'unrelated-paylink',sender:'system',text:'Addition',meta:{kind:'paylink',url:'https://checkout.stripe.com/c/pay/cs_test_addition',amount:'12.00'},at:Date.UTC(2029,11,29)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false},quickReplies:[],renter:{name:'Jordan'}};
          if(ref==='rentalChat.messages'&&location.search.includes('paid-extension=1')){
            const paymentItem={lineIndex:0,title:'Sony FX3 camera',qty:1,end:Date.UTC(2030,0,5),imageSources:[${JSON.stringify(cameraListingPhoto)}]};
            return {notificationScope:'fixture-renter-account',page:[{_id:'extension-payment-message',sender:'system',text:'Extension approved · pay to confirm.',meta:{kind:'extension_payment',requestId:'extension-paid-fixture',url:'https://checkout.stripe.com/c/pay/cs_test_synthetic',amount:24.68,extraDays:1,returnTime:'17:00',items:[paymentItem]},at:Date.UTC(2029,11,29)},{_id:'message-booking-camera',sender:'renter',text:'Can you confirm the kit for my next shoot?',at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan',phone:'+44 7700 900123',photo:null}};
          }
          const requestCards=ref==='rentalChat.messages'&&args.bookingId&&location.search.includes('request-cards=1') ? [
            {kind:'dates'}, {kind:'items'}, {kind:'handover',handoverKind:'return'}, {kind:'cancel'}, {kind:'refund'}, {kind:'delivery'},
          ].map((renterAction,index)=>({_id:'request-'+renterAction.kind,bookingId:args.bookingId,sender:renterAction.kind==='delivery'?'owner':'bot',text:'Here are your rental options.',meta:{renterAction},at:Date.UTC(2029,11,28)+2000+index})) : [];
          if(ref==='rentalChat.messages'&&location.search.includes('extension=1')&&!location.search.includes('message-links=1')&&!location.search.includes('paid-extension=1')&&!location.search.includes('gated=1')){
            window.__extensionImageSources=[${JSON.stringify(cameraListingPhoto)},${JSON.stringify(lensListingPhoto)}];
            const fx3={index:0,lineIndex:0,listingId:'listing-camera',title:'Sony FX3 camera',qty:1,originalEnd:Date.UTC(2030,0,4),originalReturnTime:'17:00',proposedEnd:Date.UTC(2030,0,5),days:1,lineTotal:24.68,imageSources:[${JSON.stringify(cameraListingPhoto)}],availability:'available'};
            return {notificationScope:'fixture-renter-account',page:[...requestCards,{_id:'gaffer-extension',sender:'bot',text:'I checked the extra day. The FX3 is available; the lens stays on its original return time.',meta:{extensionOffer:{quoteStatus:'partial',extraDays:1,total:24.68,availableIndexes:[0],items:[fx3],unavailableItems:[{index:1,lineIndex:1,title:'Sony 24–70mm lens',qty:2,originalEnd:Date.UTC(2030,0,4),originalReturnTime:'17:00',reason:'Unavailable for the extra day',imageSources:[${JSON.stringify(lensListingPhoto)}]}]}},at:Date.UTC(2029,11,28)+1000},{_id:'message-booking-camera',sender:'renter',text:'Can you confirm the kit for my next shoot?',at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan',phone:'+44 7700 900123',photo:null}};
          }
          if(ref==='rentalChat.messages'&&location.search.includes('extension=1'))window.__extensionImageSources=[${JSON.stringify(cameraListingPhoto)}];
          if(ref==='rentalChat.messages'&&location.search.includes('reminder-fixture=1'))return {notificationScope:args.admin?null:'fixture-renter-account',page:[{_id:'reminder-pickup',sender:'system',text:'Reminder: your scheduled pickup is at 11:00 London time. Items: 1× Sony FX3 camera.',meta:{kind:'rental_chat_reminder',reminderKind:'pickup'},at:Date.UTC(2030,0,1)},{_id:'reminder-halfway',sender:'system',text:'You’re halfway through your scheduled rental period. How is everything going?',meta:{kind:'rental_chat_reminder',reminderKind:'halfway'},at:Date.UTC(2030,0,2)},{_id:'reminder-return',sender:'system',text:'Reminder: your scheduled return is at 18:00 London time. Items: 1× Sony FX3 camera.',meta:{kind:'rental_chat_reminder',reminderKind:'return'},at:Date.UTC(2030,0,3)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:false,awaitingReply:false},quickReplies:[],renter:{name:'Jordan'}};

          if(ref==='rentalChat.messages'&&location.search.includes('automated-messages=1')){
            window.__rentalTargets.push({accountId:args.accountId??null,bookingId:args.bookingId??null});
            return {notificationScope:args.admin?null:'fixture-renter-account',page:[
              {_id:'automated-pending-verification',accountId:args.accountId,bookingId:args.bookingId??null,sender:'system',text:'Your rental is paid, but verification is still pending. It is not confirmed yet.',meta:{kind:'booking_confirmation',bookingId:'booking-pending-synthetic',stage:'pending_verification'},at:Date.UTC(2029,11,28)-240000},
              {_id:'automated-booking-confirmed',accountId:args.accountId,bookingId:args.bookingId??null,sender:'system',text:'Your rental is confirmed. Collection: 2 Jan 2030 at 09:00 (London time). Location: Trafalgar Square. For help, call Leo on +44 7700 900123.',meta:{kind:'booking_confirmation',bookingId:'booking-synthetic',stage:'confirmed',items:[{title:'Sony FX3 camera',qty:1,heroImage:${JSON.stringify(cameraListingPhoto)},imageSources:[${JSON.stringify(cameraListingPhoto)}]}],itemCount:1},at:Date.UTC(2029,11,28)-180000},
              {_id:'automated-date-change',accountId:args.accountId,bookingId:args.bookingId??null,sender:'system',text:'The team approved your date-change request for arrangement. Your rental is unchanged until the team confirms the actual update and any settlement separately.',meta:{type:'rental_change_decision',requestKind:'dates',decision:'approved',outcome:'approved',changeRequestId:'change-synthetic-1'},at:Date.UTC(2029,11,28)-120000},
              {_id:'automated-refund-declined',accountId:args.accountId,bookingId:args.bookingId??null,sender:'system',text:'The team declined your refund request: This request is outside the accepted refund window. No refund was issued.',meta:{type:'rental_change_decision',requestKind:'refund',decision:'declined',outcome:'declined',changeRequestId:'change-synthetic-2'},at:Date.UTC(2029,11,28)-60000},
              {_id:'message-'+(args.bookingId??'support'),accountId:args.accountId,bookingId:args.bookingId??null,sender:'renter',text:'Can you confirm the kit for my next shoot?',at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',escalated:false,replyState:{awaitingTeam:true,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan',phone:'+44 7700 900123',photo:null}};
          }
          if(ref==='rentalChat.messages'&&args.bookingId==='booking-unlinked')return {page:[],isDone:true,continueCursor:'',quickReplies:[]};
          if(ref==='rentalChat.messages'){
            window.__rentalTargets.push({accountId:args.accountId??null,bookingId:args.bookingId??null});
            return {notificationScope:args.admin?null:"fixture-renter-account",notificationPromptMessageId:!args.admin&&location.search.includes('reply=1')?(location.search.includes('oldanchor=1')?'older-answer':location.search.includes('other=1')?'other-reply':'gaffer-first-answer'):null,page:[...requestCards,...(location.search.includes('catalogue=1')?[{_id:'gaffer-catalogue',sender:'bot',text:'Here is an FX3 option.',meta:{catalogueItems:[{title:'Sony FX3 camera',slug:'sony-fx3',category:'Cameras',daily:48,days:2,perDay:44,total:88,availability:'available',dates:'2030-01-02 → 2030-01-04',heroImage:${JSON.stringify(cameraListingPhoto)},imageSources:[${JSON.stringify(cameraListingPhoto)}]}]},at:Date.UTC(2029,11,28)+1000}]:[]),...(location.search.includes('handoff=1')?[{_id:'gaffer-offer',sender:'bot',text:'I can ask the team to help.',meta:{offerHuman:true},at:Date.UTC(2029,11,28)+2000}]:[]),...(location.search.includes('stale=1')?[{_id:'new-renter-message',sender:'renter',text:'Another question',at:Date.UTC(2029,11,28)+3000}]:[]),...(location.search.includes('reply=1')?[{_id:location.search.includes('other=1')?'other-reply':'gaffer-first-answer',sender:'bot',text:'Yes, I can help with that.',at:Date.UTC(2029,11,28)+1000}]:[]),...(location.search.includes('visual=1')&&args.admin?[{_id:'visual-renter-1',accountId:args.accountId,bookingId:args.bookingId??null,sender:'renter',text:'Could you confirm availability for the cine prime set this week?',at:Date.UTC(2029,11,28)-120000},{_id:'visual-owner-1',accountId:args.accountId,bookingId:args.bookingId??null,sender:'owner',text:'Yes, the set is available. Would you like me to reserve it for your upcoming shoot?',at:Date.UTC(2029,11,28)-60000}]:[]),{_id:'message-'+(args.bookingId??'support'),accountId:args.accountId,bookingId:args.bookingId??null,sender:'renter',text:'Can you confirm the kit for my next shoot?',at:Date.UTC(2029,11,28)}],isDone:true,continueCursor:'',escalated:location.search.includes('team=1'),replyState:{awaitingTeam:true,awaitingReply:false,renterAt:Date.UTC(2029,11,28)},quickReplies:[],renter:{name:'Jordan',phone:'+44 7700 900123',photo:null}};
          }
          if(ref==='privateVerificationPortrait.selected')return args.accountId==='account-casey'?{documentId:'synthetic-private-selfie'}:null;
          return undefined;
        };
        import {useState,useSyncExternalStore} from 'react';
        export const usePaginatedQuery=(ref,args)=>{
          const [messageSearchState,setMessageSearchState]=useState({key:'',page:0});
          if(ref==='adminNotifications.unreadPage'&&window.__alertPaginationFixture){
            const page=messageSearchState.page;
            const loading=messageSearchState.key==='alerts-loading';
            return {
              results:page===2?[{_id:'older-alert',kind:'renter_message',eventKey:'older-renter-message',title:'New rental message',body:'Older unread message fixture',bookingId:'booking-camera',accountId:'account-jordan',renterName:'Jordan',rentalStage:'confirmed'}]:[],
              status:loading?'LoadingMore':page===2?'Exhausted':'CanLoadMore',
              loadMore:count=>{
                window.__queryCalls.push({ref,args:{count}});
                setMessageSearchState({key:'alerts-loading',page});
                window.__completeInboxAlertPage=()=>setMessageSearchState({key:'alerts',page:page+1});
              }
            };
          }
          if(ref==='emailInbox.adminInboxPage'&&window.__inboxEmailThread)return {results:args==='skip'?[]:[window.__inboxEmailThread],status:window.__emailPageMore?'CanLoadMore':'Exhausted',loadMore:()=>{}};
          if(ref==='rentalChat.generalOwnerPage'&&window.__inboxChannelsFixture)return {results:[{_id:'account-jordan',accountId:'account-jordan',name:'Support fixture',status:'support',items:[],lastMessage:'General question',unreadOwner:1,updatedAt:Date.UTC(2029,11,28)}],status:'Exhausted',loadMore:()=>{}};
          if(ref==='rentalChat.minePage'&&args!=='skip'&&location.search.includes('chat-list-error=1')&&(window.__chatListErrorAttempts??0)<2){window.__chatListErrorAttempts=(window.__chatListErrorAttempts??0)+1;throw Error('Synthetic conversation list outage');}
          if(ref==='rentalChat.adminPage'&&args!=='skip'){
            const inboxFixture=window.__inboxChannelsFixture;
            if(inboxFixture)window.__queryCalls.push({ref,args});
            const camera={_id:'booking-camera',accountId:'account-jordan',guestEmail:'jordan@example.invalid',name:'Jordan Blake',status:'confirmed',updatedAt:Date.UTC(2029,11,28),start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),total:180,items:[{listingId:'listing-camera',title:'Sony FX3 camera',qty:1,imageSources:[${JSON.stringify(cameraListingPhoto)}]}],unreadOwner:inboxFixture?2:0};
            const lens={...camera,_id:'booking-lens',name:'Read rental fixture',unreadOwner:0};
            const unlinked={...camera,_id:'booking-unlinked',name:'Unlinked rental fixture',accountId:null,unreadOwner:0};
            return {results:inboxFixture&&args.stage!=='unread'?[camera,lens,...(window.__inboxFitFixture?[unlinked]:[])]:[camera],status:'Exhausted',loadMore:()=>{}};
          }
          if(ref==='accountAdmin.searchMessages'){
            window.__lastSearchArgs=args;
            const key=JSON.stringify(args),pageIndex=messageSearchState.key===key?messageSearchState.page:0;
            const pages=String(args?.search??'').toLocaleLowerCase('en-GB')==='older needle' ? [[{id:'account-jordan',email:'jordan@example.invalid',name:'Jordan Blake',tier:'pro',override:'automatic',encoreOverride:'3',encoreLevel:3,earnedEncoreLevel:3,blocked:false,blockedReason:'',hasSubscription:true,subscriptionTier:'pro',verified:true,verifiedUntil:Date.UTC(2030,1,1),avatarUrl:'/synthetic-avatar.svg',visualTier:'subscriber',matchedMessage:'Latest message contains older needle'}],[{id:'account-casey',email:'casey@example.invalid',name:'Casey Morgan',tier:'standard',override:'automatic',encoreOverride:'automatic',encoreLevel:1,earnedEncoreLevel:1,blocked:false,blockedReason:'',hasSubscription:false,subscriptionTier:null,verified:true,verifiedUntil:Date.UTC(2030,1,1),avatarUrl:null,visualTier:'encore1',matchedMessage:'Older message contains older needle'}]] : [];
            if (pages.length) pages[1].push({...pages[0][0],matchedMessage:'Earlier message contains older needle'});
            const current=Math.min(pageIndex,pages.length);
            return {results:pages.slice(0,current+1).flat(),status:current+1<pages.length?'CanLoadMore':'Exhausted',loadMore:()=>setMessageSearchState({key,page:Math.min(current+1,pages.length-1)})};
          }
          if(ref==='membershipInvoiceReviews.adminList'){
            window.__queryCalls.push({ref,args});
            return {results:args.accountId==='account-jordan'?[{invoiceId:'in_synthetic',reason:'processing_error',createdAt:Date.UTC(2030,0,1),retry:{state:'available'}}]:[],status:'Exhausted',loadMore:()=>{}};
          }
          if(ref==='bookings.adminInvoicePage'){
            window.__queryCalls.push({ref,args});
            return {results:args.accountId==='account-jordan'?[{_id:'booking-camera',at:Date.UTC(2030,0,1),status:'confirmed',total:180,guestEmail:'jordan@example.invalid',guestName:'Jordan Blake',hasPayment:true,lineItems:[{title:'Sony FX3 camera',qty:1,start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),lineTotal:180}]}]:[],status:'Exhausted',loadMore:()=>{}};
          }
          if(ref==='accountCredits.history'){window.__queryCalls.push({ref,args});return {results:[{id:'credit-fixture',amount:5,remaining:5,reason:'Booking adjustment',createdAt:Date.UTC(2030,0,1),expiresAt:Date.UTC(2031,0,1),status:'active'}],status:'Exhausted',loadMore:()=>{}};}
          if(ref==='rentalChat.minePage'&&args!=='skip')return {results:[
            {_id:'renter-camera',status:'confirmed',idVerifyStatus:'verified',paidConfirmedAt:Date.UTC(2029,11,28),verificationExpiresAt:Date.UTC(2030,1,1),start:Date.UTC(2030,0,2),end:Date.UTC(2030,0,4),handoverDetails:{phone:'+44 7933 019849',pickupAddress:'The Grand Building, Trafalgar Square, London WC2N 5EJ',returnAddress:'The Grand Building, Trafalgar Square, London WC2N 5EJ',pickupInstructions:'Please meet outside Waterstones at Trafalgar Square.',fulfilment:'pickup'},items:[{title:'Sony FX3 camera',imageSources:[${JSON.stringify(cameraListingPhoto)}]},{title:'Sony 24–70mm lens',imageSources:[${JSON.stringify(lensListingPhoto)}]}],unreadRenter:2},
            {_id:'renter-lens',status:'returned',start:Date.UTC(2029,11,20),end:Date.UTC(2029,11,22),items:[{title:'Sony 24–70mm lens',imageSources:[${JSON.stringify(lensListingPhoto)}]}],unreadRenter:0}
          ],status:'Exhausted',loadMore:()=>{}};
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
          if(args==='skip'||ref==='catalog.adminListListings'||ref==='rentalPriceState.adminHistory')return {results:[],status:'Exhausted',loadMore:()=>{}};
          window.__lastDirectoryArgs=args;const search=String(args?.search??'').toLocaleLowerCase('en-GB');const page=window.__accounts.filter(account=>!search||\`${'${account.name} ${account.email}'}\`.toLocaleLowerCase('en-GB').includes(search));return {results:page,status:'Exhausted',loadMore:()=>{}};
        };
        const mutate=ref=>async args=>{
          if(ref!=='chatAttachments.availability')window.__mutationCalls.push({ref,args});
          if(ref==='checkoutCarts.adminShare'&&location.search.includes('kit-modal=1'))return new Promise(resolve=>{window.__finishKitShare=()=>resolve({url:'/cart/quote/synthetic-kit',chatSent:true,emailSent:null})});
          if(window.__failRetentionAction===ref){window.__failRetentionAction=null;throw new Error('Synthetic provider failure');}
          if(ref==='emailInbox.sendChatOwnerReply'&&location.search.includes('cross-email=1')&&!args.separateFromChatRequestId)throw Object.assign(new Error('Cross-channel review'),{data:{code:'OWNER_CROSS_CHANNEL_REVIEW',channel:'chat',requestId:'chat-request-fixture'}});
          if(ref==='rentalChat.beginSendAttempt'&&location.search.includes('cross-direct=1')){if(!args.separateFromEmailMessageId)throw Object.assign(new Error('Cross-channel review'),{data:{code:'OWNER_CROSS_CHANNEL_REVIEW',channel:'email',messageId:'email-outbox-fixture'}});return {state:'pending',requestId:args.proposedRequestId};}
          if(ref==='checkout.registerRentalRefund')return {status:'prepared',amountPence:args.amountPence};
          if(ref==='emailInbox.sendChatOwnerReply'&&location.search.includes('email-duplicate=1'))return args.forceRepeat?{ok:true}:{ok:false,alreadySent:true};
          if(ref==='emailInbox.sendRentalOwnerEmail'&&location.search.includes('owner-send-email=1'))return {ok:true};
          if(ref==='caseIdentity.retryBackfill')return new Promise(resolve=>{window.__resolveCaseRetry=resolve});
          if(ref==='accountAdmin.setStarred'&&window.__deferStar)return new Promise((resolve,reject)=>{window.__rejectStar=reject});
          if(ref==='accountAdmin.addNote'&&window.__noteFail)throw Error('Simulated uncertain response');
          if(ref==='accountAdmin.addNote'&&window.__deferNote)return new Promise(resolve=>{window.__resolveNote=resolve});
          if(ref==='accountAdmin.setStarred'&&window.__failStar)throw Error('Simulated failure');
          if(ref==='didit.refreshProgress'&&window.__rejectDiditRefresh||ref==='accountCredits.grantAdmin'&&window.__creditFail)throw Error('Simulated uncertain response');
          if(ref==='adminGaffer.answer')return {answer:'Open the requested control.',controlIds:[args.question==='refund'?'refund':args.question==='request an additional rental payment'?'price-adjustment':'record-pickup'],checkedAt:Date.now()};
          if(ref==='securityCharges.submitClaim'&&location.search.includes('billing-children=1')){
            window.__chargeCreated={id:'security-charge-synthetic-legacy',bookingId:args.bookingId,kind:args.kind,claimBasis:args.claimBasis??null,amount:args.amount,reason:args.reason,state:'uncertain',paid:0,createdAt:Date.now(),noticeAt:Date.now(),collectAfter:Date.now()-1000,disputeReason:null,disputeResolution:null,disputeResolvedAt:null,refunded:0,refundStatus:null,refundReason:null,error:null};
            return {id:'security-charge-synthetic-legacy',status:'uncertain'};
          }
          if(ref==='rentalDelivery.createQuote'){
            const quote={_id:'delivery-quote-'+args.bookingId,bookingId:args.bookingId,deliveryLegs:args.deliveryLegs,amountPence:8750,status:'awaiting_acceptance'};
            window.__deliveryQuotes=[...(window.__deliveryQuotes??[]),quote];
            return {quoteId:quote._id,amountPence:quote.amountPence};
          }
          if(ref==='rentalRequests.submit'&&location.search.includes('request-retry=1'))return new Promise((resolve,reject)=>{
            window.__finishRentalRequest=failed=>failed?reject(Error('Failed to fetch')):resolve({ok:true,messageId:'requested-fixture'});
          });
          if(ref==='rentalDelivery.recoverQuotePayment')return {status:'needs_review'};
          if(ref==='rentalAdditions.start'&&location.search.includes('equipment-enquiry=1'))return {id:'prepared-enquiry-quote',awaitingAcceptance:true,url:''};
          if(ref==='rentalAdditions.recoverPayment')return {status:'needs_review'};
          if(ref==='securityCharges.refresh'){
            if(window.__chargeCreated)Object.assign(window.__chargeCreated,{state:'paid',paid:window.__chargeCreated.amount,refunded:0});
            return {status:'paid'};
          }
          return ref==='chatAttachments.availability'?true:ref==='checkout.adminBillingPortal'?{url:'https://billing.stripe.com/p/session/fixture'}:ref==='checkout.adminRefreshMembership'?{status:'active'}:ref==='checkout.adminRetryMembershipInvoice'?{state:'resolved'}:ref==='checkout.adminInspectMembershipInvoice'?{invoice:{id:'in_synthetic',status:'paid',billingReason:'subscription_cycle',amountPaidPence:4900,currency:'gbp',createdAt:Date.UTC(2030,0,1)},receipt:{hasHistoricalPrice:true,creditPence:4900,bonusPence:0,revokedPence:500,paidMembershipPence:4900,createdAt:Date.UTC(2030,0,1)}}:ref==='checkout.refundRental'?(()=>{window.__pendingRefundReceipt={requestId:args.requestId,status:'pending',amountPence:1500,reason:args.reason,refundReceipts:[{paymentIntentId:'pi_synthetic',amountPence:1500,attemptedAt:Date.now(),approvalRequestId:'apreq_synthetic',approvalUrl:'https://dashboard.stripe.com/settings/approvals/requests/apreq_synthetic',status:'awaiting_approval'}]};return {amount:15,status:'awaiting_approval',approvalUrl:window.__pendingRefundReceipt.refundReceipts[0].approvalUrl};})():ref==='didit.refreshProgress'?{status:'unchanged'}:ref==='accountCredits.grantAdmin'?{amount:args.amount,expiresAt:Date.UTC(2030,1,1)}:{ok:true};
        };
        const actionCache=new Map();
        export const useMutation=mutate,useAction=ref=>{if(!actionCache.has(ref))actionCache.set(ref,mutate(ref));return actionCache.get(ref)},useConvex=()=>({query:async()=>null});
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
    const files = { "/": ["text/html", html], "/style.css": ["text/css", css], "/bundle.js": ["text/javascript", script], "/synthetic-avatar.png": ["image/png", Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64")], "/db-cinema-aperture-blue.png": ["image/png", fs.readFileSync(path.join(root, "public/db-cinema-aperture-blue.png"))], "/arri-deconstruct-poster.jpg": ["image/jpeg", fs.readFileSync(path.join(root, "public/arri-deconstruct-poster.jpg"))], "/fixture-fx3.webp": ["image/webp", fs.readFileSync(path.join(root, "public/images/home/ready-to-shoot-kit-20261028.webp"))], "/fixture-2470.webp": ["image/webp", fs.readFileSync(path.join(root, "public/images/home/maintained-cinema-gear-20261028.webp"))] };
    files["/synthetic-avatar.svg"] = ["image/svg+xml", syntheticAvatarSvg];
    const item = files[new URL(request.url, "http://localhost").pathname]; response.writeHead(item ? 200 : 404, { "Content-Type": item?.[0] ?? "text/plain" }); response.end(item?.[1] ?? "Not found");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = path.join(directory, "chrome-profile");
  const debuggingPort = process.env.CHROME_DEBUG_PORT || "0";
  const attachedBrowser = !!process.env.DBC_CDP_URL;
  const chrome = attachedBrowser ? null : spawn(process.env.CHROME_BIN || "/opt/google/chrome/chrome", ["--headless=new", "--no-sandbox", "--disable-gpu", `--remote-debugging-port=${debuggingPort}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
  let client;
  try {
    let port = process.env.CHROME_DEBUG_PORT || (attachedBrowser ? new URL(process.env.DBC_CDP_URL).port : undefined); for (let attempt = 0; !port && attempt < 100; attempt++) { try { port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]; break; } catch { await wait(100); } }
    assert(port, "A headless Chrome endpoint is available for the isolated UI fixture"); if (!attachedBrowser) process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect(); await client.cmd("Page.enable"); await client.cmd("Runtime.enable");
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
      for (const width of [320, 390]) {
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: true });
        await client.evaluate('document.querySelector("[data-testid=gaffer-extension-card]")?.scrollIntoView({block:"center"})');
        const mobileOffer = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="gaffer-extension-card"]'),images=[...(card?.querySelectorAll('img')??[])],rect=card?.getBoundingClientRect();return{width:innerWidth,documentWidth:document.documentElement.scrollWidth,card:rect?.toJSON(),cardScrollWidth:card?.scrollWidth,cardClientWidth:card?.clientWidth,images:images.map(image=>({src:image.getAttribute('src'),loaded:image.complete&&image.naturalWidth>100&&image.naturalHeight>50})),copy:card?.innerText}})()`);
        assert(mobileOffer.documentWidth <= width && mobileOffer.card?.right <= width && mobileOffer.cardScrollWidth <= mobileOffer.cardClientWidth, `The Gaffer extension offer fits at ${width}px without horizontal overflow: ${JSON.stringify(mobileOffer)}`);
        assert.deepEqual(mobileOffer.images.map(image => image.src), [cameraListingPhoto, lensListingPhoto]);
        assert(mobileOffer.images.every(image => image.loaded), `Both photographic listing fixtures decode at ${width}px: ${JSON.stringify(mobileOffer.images)}`);
        assert.match(mobileOffer.copy, /£24\.68/);
        assert.match(mobileOffer.copy, /Return as planned · 4 Jan 2030 · 17:00/);
        assert.match(mobileOffer.copy, /Available when checked/);
        assert.match(mobileOffer.copy, /Choose extension dates/);
        fs.writeFileSync(`/tmp/dbc-renter-extension-offer-${width}.png`, Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
      }
      await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false });
    }
    if (process.env.DBC_RENTER_EXTENSION_PHOTOS_ONLY === "1") {
      await checkRenterExtensionPhotos();
      console.log("PASS Gaffer extension photos in actual renter chat at desktop and mobile widths.");
      return;
    }
    async function checkOwnerConversationHeader() {
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera'))`;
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
              route:location.pathname,hostname:location.hostname,brand:document.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent,
              font:getComputedStyle(heading).fontFamily,bodyFont:getComputedStyle(document.body).fontFamily,
              fontLoaded:[...document.fonts].some(face=>face.family==='Inter'&&face.status==='loaded'),
              width:document.documentElement.scrollWidth,headerHeight:bounds.height,nameParts,nameWidth:rect(heading).width,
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
          assert.equal(state.stacked, width < 600, `${surface} uses a second row only at the tested narrow widths`);
          if (width < 600) assert(state.targets.every(target => target.fit && target.width >= 44 && target.height >= 44), JSON.stringify(state.targets));
          assert.deepEqual([state.phoneHref, state.phoneCount, state.handoffCount], ["tel:+447700900123", 1, 1]);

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
          console.log(`PASS ${surface} ${width}px: ${state.headerHeight}px header, ${state.nameWidth}px name, intact words, one Call and Pause Gaffer, keyboard handoff.`);
        }
      }
    }
    if (process.env.DBC_OWNER_CHAT_HEADER_ONLY === "1") {
      await checkOwnerConversationHeader();
      return;
    }
    async function checkOwnerKitModal() {
      const trigger = '[data-testid="admin-build-checkout-cart"]';
      const panel = '[data-testid="admin-checkout-basket-dialog"]';
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera'))`;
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
          await client.evaluate(`document.querySelector('[aria-label="Add Sony FX3 camera to the kit"]').click()`);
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
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera'))`;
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
          assert.deepEqual(await state(),{open:false,active:"Send message",draft},"Tab dismisses the picker while preserving focus and draft");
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
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('[data-testid="admin-account-section-documents"]')?.getClientRects().length`),Boolean,"real profile Documents control");
        await client.evaluate(`(()=>{
          const button=document.querySelector('[data-testid="admin-account-section-documents"]');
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
    if (process.env.DBC_EMBEDDED_DOCUMENTS_FOCUS_ONLY === "1") {
      await checkEmbeddedDocumentsFocus();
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
        assert.match(await client.evaluate(`${panel}.innerText`),/2× Sony 24–70mm lens/);
        assert.match(await client.evaluate(`${panel}.innerText`),/3 Jan.*4 Jan/s);
        assert.match(await client.evaluate(`${panel}.innerText`),/£84.00/);
        assert.equal(await client.evaluate(`${panel}.querySelector('img')?.getAttribute('src')`),lensListingPhoto);
        assert(await client.evaluate(`${panel}.scrollWidth<=${panel}.clientWidth+1`),"Equipment quote fits the action rail");
        assert.equal(await client.evaluate(`${calls}.length`),0,"Review by itself sends no quote");
        await client.evaluate(`${panel}.scrollIntoView({block:'center',behavior:'instant'})`);
        const shot=await client.cmd("Page.captureScreenshot",{format:"png"});
        fs.writeFileSync(`/tmp/dbc-enquiry-handoff-${width}.png`,Buffer.from(shot.data,"base64"));
        if (width < 600) {
          await client.evaluate(tabs+'.find(e=>e.textContent.includes("Sony FX3")===false&&e.textContent.includes("lens")).click()');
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
      console.log("PASS staff enquiry browser: Customers and full Inbox, exact items/dates, listing photo, manual send, scope reset, pending Didit, renter cannot review admin quote. Synthetic checkout transport only.");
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
            addressCopies:workspace.innerText.split('1 Synthetic Street').length-1,
            settings:window.__queryCalls.some(entry=>entry.ref==='settings.adminGet'),
            width:workspace.getBoundingClientRect().right,
            mutations:window.__mutationCalls.map(call=>call.ref).filter(ref=>ref!=='rentalChat.markRead'),
          };
        })()`);
        assert.equal(view.count,1,'Workspace has one authoritative handover panel');
        assert.equal(view.addressCopies,1,'Delivery address occurs once in the workspace');
        assert.match(view.text,/SW1A 1AA/);
        for(const clock of ['10:00','12:30','17:00','18:00'])assert(view.text.includes(clock),`Renter-selected time ${clock} remains visible`);
        assert(view.text.includes(legs==='round_trip'?'Return collection: 4 Jan 2030 · 18:00':'Return: 4 Jan 2030 · 18:00'),`Each item names the correct return leg for ${legs}`);
        assert.equal(view.settings,legs==='one_way','Only an in-person leg reads the admin collection settings');
        assert.equal(view.text.includes('Synthetic collection depot'),false,'The business address cannot be shown as the pickup location');
        assert.equal(view.text.includes('The Grand Building'),legs==='one_way','One-way return uses the approved pickup point');
        assert.equal(view.text.includes('Waterstones'),legs==='one_way','The approved meeting instructions accompany an in-person return');
        assert(view.width<=width+1&&view.mutations.length===0,`Read-only handover fits ${width}px: ${JSON.stringify(view)}`);
        await client.evaluate(`document.querySelector('#handover-workspace-root [data-testid="admin-handover-summary"]').scrollIntoView({block:'center',behavior:'instant'})`);
        fs.writeFileSync(`/tmp/dbc-admin-workspace-handover-${width}.png`, Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS admin rental workspace shows a single handover panel with correct delivery legs and timelines at 320px and 1500px; synthetic data only.');
      return;
    }
    if (process.env.DBC_INBOX_EMAIL_FOCUS_ONLY === '1') {
      await client.cmd('Emulation.setDeviceMetricsOverride', {width:320,height:850,deviceScaleFactor:1,mobile:true});
      await client.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/`});
      await waitForBrowserState(() => client.evaluate('typeof window.__renderOperatorInbox'), state => state==='function', 'operator inbox fixture bootstrap');
      await client.evaluate(`window.__inboxEmailThread={_id:'linked-email',email:'linked@example.invalid',subject:'Email opened from Customers',lastText:'Synthetic thread',updatedAt:1700000000000,unreadOwner:0};window.__renderOperatorInbox(true)`);
      await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root h3')].some(heading=>heading.textContent==='Email opened from Customers')`),Boolean,'selected email thread');
      await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All emails')).click()`);
      await waitForBrowserState(() => client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]')?.dataset.conversationOpen`), state => state==='false','email directory stays open after pressing Back');
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Search email conversations"]')?.value`),'linked@example.invalid');
      await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'  LINKED@example.invalid  ');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]').textContent.includes('Email opened from Customers')`),true,'Email search ignores surrounding whitespace and case');
      await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'no-match');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      const emptyEmails=await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]').textContent`);
      assert.match(emptyEmails,/No matches in loaded emails/);assert.doesNotMatch(emptyEmails,/Load older emails to search further/,'Exhausted email results do not suggest an unavailable load action');
      await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'   ');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]').textContent.includes('Email opened from Customers')`),true,'Whitespace-only email search shows the directory');
      await client.evaluate(`(()=>{window.__inboxEmailThread={...window.__inboxEmailThread,rentalConversation:{accountId:'account-jordan',bookingId:'booking-camera'}};const input=document.querySelector('#operator-root [aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'  linked@example.invalid ');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.equal(await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]').textContent.includes('Email is in a rental conversation')`),true,'Trimmed search also finds linked rental emails');
      await client.evaluate(`(()=>{window.__inboxEmailThread={...window.__inboxEmailThread,rentalConversation:null};window.__emailPageMore=true;const input=document.querySelector('#operator-root [aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'no-match');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      assert.match(await client.evaluate(`document.querySelector('#operator-root [aria-label="Rental inbox navigation"]').textContent`),/Load older emails to search further/,'The older-page suggestion appears only when another page is available');
      await client.evaluate('window.__openFocusedInboxEmailAgain()');
      await waitForBrowserState(() => client.evaluate(`[...document.querySelectorAll('#operator-root h3')].some(heading=>heading.textContent==='Email opened from Customers')`),Boolean,'a new navigation opens that email again');
      console.log('PASS customer email deep link opens once and returns to the inbox on mobile; synthetic data only.');
      return;
    }
    if(process.env.DBC_INBOX_AUX_FAILURE_ONLY==='1'){
      await client.cmd("Emulation.setDeviceMetricsOverride",{width:1024,height:900,deviceScaleFactor:1,mobile:false});
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?inbox-aux-failure=1`});
      await waitForBrowserState(() => client.evaluate('typeof window.__renderOperatorInbox'), state => state==='function', 'operator inbox fixture bootstrap');
      await client.evaluate('window.__renderOperatorInbox()');
      const opened=await waitForBrowserState(
        () => client.evaluate(`!!document.querySelector('#operator-root [data-role="admin"] [data-message-id]')`),
        Boolean,'rental messages after optional inbox queries fail',
      );
      assert(opened,'Gmail, alert and unread failures do not replace rental messages');
      const fallback = '#operator-root [data-testid="admin-inbox-auxiliary"] [role="status"]';
      assert.match(await client.evaluate(`[...document.querySelectorAll(${JSON.stringify(fallback)})].map(node=>node.textContent).join(' ')`),/Inbox alerts unavailable/);
      await client.evaluate(`(()=>{window.__auxiliaryRecovered=true;[...document.querySelectorAll(${JSON.stringify(fallback)})].find(node=>node.textContent.includes('Inbox alerts')).querySelector('button').click();})()`);
      await waitForBrowserState(
        () => client.evaluate(`[...document.querySelectorAll(${JSON.stringify(fallback)})].every(node=>!node.textContent.includes('Inbox alerts'))`),
        Boolean,'inbox alerts retry after the query recovers',
      );
      await client.evaluate('window.__auxiliaryRecovered=false');
      await client.evaluate(`document.querySelectorAll('#operator-root [aria-label="Message channels"] button')[2].click()`);
      assert.match(await client.evaluate(`document.querySelector('#operator-root').innerText`),/Email status unavailable/);
      await client.evaluate(`document.querySelectorAll('#operator-root [aria-label="Message channels"] button')[0].click()`);
      assert(await client.evaluate(`!!document.querySelector('#operator-root [aria-label="Filter rentals"]')`));
      console.log('PASS admin inbox optional query errors preserve rental conversations and channel switching.');
      return;
    }
    if (process.env.DBC_INBOX_LAYOUT_FIT_ONLY === "1") {
      for (const width of [1440,390,320]) {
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
            sendBottom:root.querySelector('[aria-label="Send message"]').getBoundingClientRect().bottom
          };
        })()`);
        assert(selected.host==="127.0.0.1"&&selected.route==="/"&&selected.brand.includes("DB CINEMA")&&selected.shell==="messages"&&selected.font.includes("Inter")&&selected.fontLoaded,JSON.stringify(selected));
        assert(selected.width===width&&selected.scrollWidth===width&&selected.headerScrollWidth<=selected.headerWidth,
          `The owner header preserves its viewport width: ${JSON.stringify(selected)}`);
        const ownerControls = ["Enable phone alerts","Review queue","Lock"];
        const actionTops = [];
        for(const name of ownerControls) {
          const control=selected.controls.find(control=>control.name===name);
          assert(control&&control.left>=0&&control.right<=width,`${name} remains visible at ${width}px`);
          actionTops.push(control.top);
        }
        assert(Math.max(...actionTops)-Math.min(...actionTops)<3,"The three owner controls occupy a single action row");
        await client.evaluate(`document.querySelector('#operator-root header a[href="/admin/reviews"]').focus()`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        assert.equal(await client.evaluate("document.activeElement?.textContent.trim()"),"Lock","Tab reaches Lock after Review queue");
        if (width>=1151) assert(selected.sendBottom<=900,"Desktop Send stays visible below search and booking controls");
        fs.writeFileSync(`/tmp/dbc-owner-inbox-fit-selected-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        if (width<1151) {
          await client.evaluate(`document.querySelector('#operator-root textarea[placeholder="Message…"]').focus()`);
          assert(await client.evaluate(`(()=>{const box=document.querySelector('#operator-root [aria-label="Send message"]').getBoundingClientRect();return box.top>=0&&box.bottom<=innerHeight+1})()`),"Focusing the mobile composer brings Send into view");
        }
        await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All rental conversations')).click()`);
        await client.evaluate("document.querySelector('#operator-root').scrollTop=0");
        const directory=await client.evaluate(`(()=>{
          const root=document.querySelector('[aria-label="Rental inbox navigation"]'),
                list=root.querySelector('[class*="conversationList"]'),
                first=list.querySelector('[class*="directoryCardButton"]'),
                notices=root.querySelector('[data-testid="admin-inbox-auxiliary"]');
          return {height:list.clientHeight,firstBottom:first.getBoundingClientRect().bottom,noticesHeight:notices.clientHeight,noticeContents:notices.scrollHeight};
        })()`);
        assert(directory.height>=160&&directory.firstBottom<=900,JSON.stringify(directory));
        assert(directory.noticeContents>directory.noticesHeight,"Five identity notices exercise the independently scrolling notice rail");
        assert(await client.evaluate(`(()=>{
          const notices=document.querySelector('[data-testid="admin-inbox-auxiliary"]');
          const links=notices.querySelectorAll('[aria-label="Identity check delivery failures"] button');
          links[links.length-1].focus();
          return document.activeElement===links[links.length-1]&&notices.scrollTop>0;
        })()`),"Keyboard focus can reach the last verification retry inside the notice rail");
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
        console.log(`PASS owner Messages at ${width}px, ${directory.height}px directory, visible composer and keyboard access to notices.`);
      }
      for (const width of [390,1440]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?inbox-alert-cursor=1`});
        await waitForBrowserState(() => client.evaluate("typeof window.__renderOperatorInbox"),state=>state==="function","owner Messages alert entry");
        await client.evaluate("window.__inboxFitFixture=true;window.__inboxChannelsFixture=true;window.__alertPaginationFixture=true;window.__renderOperatorInbox()");
        await waitForBrowserState(() => client.evaluate(`!!document.querySelector('#operator-root [data-role="admin"] [data-message-id]')`),Boolean,"owner Messages rendered before opening alerts");
        await client.evaluate(`[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('All rental conversations')).click()`);
        const toggle = `[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent.includes('Needs your attention'))`;
        const loadOlder = `[...document.querySelectorAll('#operator-root button')].find(button=>button.textContent==='Load older alerts')`;
        assert(await client.evaluate(`!!(${toggle})`), `An empty filtered alert page still allows pagination at ${width}px`);
        assert(!await client.evaluate(`(${toggle}).textContent.includes('0 loaded')`),"No unread count is implied while the first visible alert is still ahead");
        await client.evaluate(`(${toggle}).focus()`);
        const enter = async () => {
          await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:"\r"});
          await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        };
        await enter();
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
          return {
            visible:region?.innerText.includes('Older unread message fixture'),
            loads:window.__queryCalls.filter(call=>call.ref==='adminNotifications.unreadPage').map(call=>call.args.count),
            acknowledgements:window.__mutationCalls.filter(call=>call.ref==='adminNotifications.acknowledge').length,
            exhausted:!(${loadOlder}),
          };
        })()`);
        assert.deepEqual(history,{visible:true,loads:[30,30],acknowledgements:0,exhausted:true},"Exactly two explicit bounded fetches reveal the older alert without acknowledging it");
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
        const lensChat=`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('70mm lens'))`;
        for (let attempt=0;attempt<80&&!await client.evaluate(`!!(${lensChat})`);attempt++) await wait(50);
        assert.deepEqual(await client.evaluate(`(()=>{const section=document.querySelector('[data-testid="admin-accounts"]');return{route:location.pathname,local:location.hostname,brand:document.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent?.trim().includes('DB'),font:!!section&&getComputedStyle(section).fontFamily.length>0}})()`),{route:'/',local:'127.0.0.1',brand:true,font:true});
        const selector='[aria-label="Rental for payment controls"]';
        const paymentPickerValue=()=>client.evaluate(`document.querySelector(${JSON.stringify(selector)})?.value ?? null`);
        const openCardClaims=async()=>{
          await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'saved card');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
          await client.evaluate(`document.querySelector('[data-testid="admin-control-payments"]').click()`);
        };
        await client.evaluate("window.__queryCalls=[]");
        await openCardClaims();
        await waitForBrowserState(paymentPickerValue,value=>value==="","Unscoped card claims rental picker");
        assert.equal(await client.evaluate("window.__queryCalls.filter(call=>call.ref==='securityChargeState.list').length"),0,'Opening claims from general support does not load an arbitrary rental');
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Saved-card damage and late-fee controls"]')`),false);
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
    if (process.env.DBC_EXTENSION_SHORTCUT_SCOPE === '1') {
      const selector = '[data-testid="rental-extension-panel"]';
      const shortcut = '[data-testid="admin-chat-extension-shortcut"]';
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera'))`;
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
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera'))`;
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
      const cameraChat = `[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera'))`;
      const composer = '[aria-label="Message"]';
      const emailControl = '[data-testid="admin-rental-send-email"]';
      const draft = 'Please call us about your rental.';
      const setDraft = () => client.evaluate(`(() => {
        const input = document.querySelector(${JSON.stringify(composer)});
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, ${JSON.stringify(draft)});
        input.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      for (const width of [320, 1440]) {
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<500});
        await client.cmd('Page.navigate',{url:`${base}?owner-send-email=1`});
        for (let attempt=0;attempt<80&&!await client.evaluate(`!!(${cameraChat})`);attempt++) await wait(50);
        if (width < 500) await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer workspace views"] button')].find(button=>button.textContent.startsWith('Chat')).click()`);
        await client.evaluate(`(${cameraChat}).click()`);
        for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(composer)})`);attempt++) await wait(50);
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(emailControl)})`),null,'Empty drafts have no extra send control.');
        await setDraft();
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
      }
      await client.cmd('Page.navigate',{url:`${base}?owner-send-email=1&renter=1&extension=1`});
      for (let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(composer)})`);attempt++) await wait(50);
      await setDraft();
      assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(emailControl)})`), null);
      assert.equal(await client.evaluate(`window.__queryCalls.some(call=>call.ref==='emailInbox.rentalOwnerEmailTarget')`), false, 'Renter chat never asks for the email destination.');
      console.log('PASS admin rental email composer at 320px and 1440px with no renter capability; synthetic provider only.');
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
      console.log('PASS admin search opens the current rental’s verification case.');return;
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
    if(process.env.DBC_SUGGESTED_DRAFT_ONLY==='1'){
      for(const width of [320,1280]){
        await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:800,deviceScaleFactor:1,mobile:width<500});
        await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?email-guard=ready&draft-suggestion=1`});
        for(let attempt=0;attempt<100&&!await client.evaluate('!!window.__renderEmailGuard');attempt++)await wait(50);
        await client.evaluate('window.__renderEmailGuard()');
        for(let attempt=0;attempt<100&&!await client.evaluate(`!![...document.querySelectorAll('#email-guard-root button')].find(button=>button.textContent==='Confirm details')`);attempt++)await wait(50);
        const setDraft=value=>client.evaluate(`(()=>{const input=document.querySelector('#email-guard-root textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(value)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await setDraft('Existing unsent message');await wait(40);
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
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?email-guard=${status}`});
      for(let attempt=0;attempt<100&&!await client.evaluate('!!window.__renderEmailGuard');attempt++)await wait(50);
      await client.evaluate('window.__renderEmailGuard()');
      for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#email-guard-root textarea[aria-label=Message]")');attempt++)await wait(50);
      await client.evaluate(`(()=>{const input=document.querySelector('#email-guard-root textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'A reply');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(50);
      const disabled=await client.evaluate(`document.querySelector('#email-guard-root button[aria-label="Send email reply"]').disabled`);
      assert.equal(disabled,status!=='ready',`Email reply button reflects ${status} delivery state`);
      await client.evaluate(`document.querySelector('#email-guard-root textarea[aria-label="Message"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}))`);await wait(70);
      const sends=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendChatOwnerReply').length`);
      assert.equal(sends,status==='ready'?1:0,`Enter respects the same ${status} email delivery gate as the button`);
      if(status==='uncertain'){
        await client.evaluate(`document.querySelector('#email-guard-root textarea[aria-label="Message"]').scrollIntoView({block:'end'})`);await wait(50);
        fs.writeFileSync('/tmp/dbc-email-reply-paused-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
    }
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?email-guard=ready&email-duplicate=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!window.__renderEmailGuard');attempt++)await wait(50);
    await client.evaluate('window.__renderEmailGuard()');
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#email-guard-root textarea[aria-label=Message]")');attempt++)await wait(50);
    await client.evaluate(`(()=>{const input=document.querySelector('#email-guard-root textarea[aria-label="Message"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'Repeat reply');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(50);
    await client.evaluate(`document.querySelector('#email-guard-root button[aria-label="Send email reply"]').click()`);await wait(100);
    assert.match(await client.evaluate(`document.querySelector('#email-guard-root [role="group"][aria-label="Repeat email confirmation"]').textContent`),/reply was accepted.*delivery is not confirmed/i);
    assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendChatOwnerReply').length`),1,'No repeat is sent without the explicit button');
    await client.evaluate(`document.querySelector('#email-guard-root [aria-label="Repeat email confirmation"] button').click()`);await wait(100);
    assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='emailInbox.sendChatOwnerReply').at(-1)?.args.forceRepeat`),true,'Repeat must be explicitly confirmed');
    for (const channel of ['email','direct']) {
      await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?email-guard=ready&cross-${channel}=1`});
      for(let attempt=0;attempt<100&&!await client.evaluate('!!window.__renderEmailGuard');attempt++)await wait(50);
      await client.evaluate('window.__renderEmailGuard()');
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
      await client.evaluate(`history.replaceState(null,'','/?operator-extension-dedupe=1');window.__renderOperatorInbox()`);
      for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('#operator-root [data-testid="inbox-manage-rental"]')`);attempt++)await wait(50);
      await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),existing=root.querySelector('[data-testid="admin-review-request"]');if(existing)existing.removeAttribute('data-testid');const parent=root.querySelector('[data-testid="inbox-manage-rental"]');const wrapper=document.createElement('details');wrapper.innerHTML='<summary>Nested group</summary><details data-testid="admin-review-request"><summary>Review invitation</summary><button>Send invitation</button></details>';parent.appendChild(wrapper);window.__reviewShortcutClicks=0;wrapper.querySelector('button').addEventListener('click',()=>window.__reviewShortcutClicks++);})()`);
      await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'send review');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
      await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-review-request"]').click()`);await wait(120);
      assert.deepEqual(await client.evaluate(`(()=>{const target=document.querySelector('#operator-root [data-testid="admin-review-request"]');return{targetOpen:target.open,parentOpen:target.parentElement.open,focus:document.activeElement===target.querySelector('summary'),sent:window.__reviewShortcutClicks}})()`),{targetOpen:true,parentOpen:true,focus:true,sent:0},'Inbox search expands all nested groups and focuses the review summary without sending');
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
      assert.match(restored.text,/couldn.t confirm the result/i,'Reopening preserves the uncertain response feedback');
      await submitDates(2);
      let calls=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalRequests.submit').map(call=>call.args)`);
      assert(calls[0].requestId,'The request has an idempotency key');
      assert.deepEqual(calls[1],calls[0],'The unchanged retry reuses the exact booking, key, date, and explanation');
      await client.evaluate('window.__finishRentalRequest(true)');
      for (let attempt=0;attempt<60&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(selector+' form[aria-busy=false]')})`);attempt++) await wait(50);
      await client.evaluate(`(()=>{
        const field=document.querySelector('[aria-label="Reschedule reason"]');
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value').set.call(field,'The producer changed the filming schedule');
        field.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      await submitDates(3);
      calls=await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==='rentalRequests.submit').map(call=>call.args)`);
      assert.notEqual(calls[2].requestId,calls[1].requestId,'A deliberately edited request receives a fresh identity');
      assert.equal(calls[2].bookingId,calls[1].bookingId,'Editing does not change the scoped booking');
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
      await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="account-email-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Riley');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(400);
      assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-chat-profile-name"]')?.textContent??''`),/Riley Chen/);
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
        const paneWidths = await client.evaluate(`(()=>{const width=selector=>document.querySelector(selector)?.getBoundingClientRect().width??0,root=document.querySelector('[data-testid="admin-customer-directory"]'),search=root?.querySelector('[data-testid="admin-directory-search"] input'),searchBox=root?.querySelector('[data-testid="admin-directory-search"]')?.getBoundingClientRect(),viewsBox=root?.querySelector('[aria-label="Conversation views"]')?.getBoundingClientRect(),filters=[...(root?.querySelectorAll('#admin-account-filter-fields > label > select')??[])],views=[...document.querySelectorAll('[aria-label="Conversation views"] button')],avatar=document.querySelector('[data-testid="admin-chat-avatar"]'),name=document.querySelector('[data-testid="admin-chat-profile-name"]'),badgeList=avatar?.parentElement?.lastElementChild?.lastElementChild,badges=[...(badgeList?.children??[])].map(node=>node.getBoundingClientRect()),tabs=document.querySelector('[data-testid="admin-customer-conversation-pane"] [class*="threadTabs"]'),tabButtons=[...(tabs?.querySelectorAll('button')??[])];return{directory:width('[data-testid="admin-customer-directory"]'),chat:width('[data-testid="admin-customer-conversation-pane"]'),profile:width('[data-testid="admin-account-action-rail"]'),search:search?.clientWidth??0,searchBox:searchBox?.width??0,viewsBox:viewsBox?.width??0,toolbarStacked:!!searchBox&&!!viewsBox&&searchBox.bottom<=viewsBox.top,filterWidths:filters.map(node=>node.getBoundingClientRect().width),viewLabelsFit:views.every(node=>node.scrollWidth<=node.clientWidth+1),nameHeight:name?.getBoundingClientRect().height??0,nameWhiteSpace:name?getComputedStyle(name).whiteSpace:'',badgeCount:badges.length,badgesOneLine:badges.length<2||badges.every(box=>Math.abs(box.top-badges[0].top)<1),tabsScrollbar:tabs?getComputedStyle(tabs).scrollbarWidth:'',tabsOverflowX:tabs?getComputedStyle(tabs).overflowX:'',tabsKeyboardReachable:tabButtons.length>0&&tabButtons.every(button=>button.tabIndex>=0),page:document.documentElement.scrollWidth,viewport:innerWidth}})()`);
        assert(paneWidths.chat >= paneWidths.directory * (width >= 1450 ? 1.1 : 1.5) && paneWidths.profile <= 350 && paneWidths.page <= paneWidths.viewport, `Standard desktop prioritizes the chat while keeping the account rail compact and avoiding horizontal overflow: ${JSON.stringify(paneWidths)}`);
        if (width === 1500) {
          assert(paneWidths.directory >= 400 && paneWidths.searchBox >= 150 && paneWidths.viewsBox >= 205 && !paneWidths.toolbarStacked && paneWidths.filterWidths.length >= 2 && paneWidths.filterWidths.every(value => value >= 140) && paneWidths.viewLabelsFit && paneWidths.nameHeight <= 24 && paneWidths.nameWhiteSpace === 'nowrap' && paneWidths.badgeCount === 2 && paneWidths.badgesOneLine && paneWidths.tabsScrollbar === 'none' && paneWidths.tabsOverflowX === 'auto' && paneWidths.tabsKeyboardReachable, `The 1500px directory and chat header remain compact and readable: ${JSON.stringify(paneWidths)}`);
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
      assert(subscriptionChip.text&&subscriptionChip.title.startsWith('Paid plan · '),`The single Membership entry shows a concise paid-plan status at ${width}px: ${JSON.stringify(subscriptionChip)}`);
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
    assert(/Pause Gaffer for the team|Resume Gaffer replies/.test(handoffMenu.button??''),JSON.stringify(handoffMenu));assert.match(handoffMenu.text,/Switching posts a status update, not a reply/);assert(handoffMenu.left>=0&&handoffMenu.right<=handoffMenu.width,JSON.stringify(handoffMenu));
    await client.evaluate(`document.querySelector('[aria-label="Conversation actions"]')?.click()`);
    const mobileWorkspaceSpacing = await client.evaluate(`(()=>{const element=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),header=document.querySelector('header [aria-label="DB Cinema Rentals home"]')?.closest('header')?.getBoundingClientRect(),pane=element?.getBoundingClientRect(),root=element?.parentElement,content=root?.closest('main');return {gap:pane&&header?pane.top-header.bottom:null,rootMargin:getComputedStyle(root).marginTop,contentPadding:getComputedStyle(content).paddingTop,rootTop:root?.getBoundingClientRect().top,paneTop:pane?.top,route:location.pathname,brand:document.querySelector('[aria-label="DB Cinema Rentals home"]')?.textContent,font:getComputedStyle(element).fontFamily}})()`);
    assert(mobileWorkspaceSpacing.brand?.includes('DB') && mobileWorkspaceSpacing.route === '/' && mobileWorkspaceSpacing.gap >= 0 && mobileWorkspaceSpacing.gap <= 12 && mobileWorkspaceSpacing.font, `The synthetic DB Cinema workspace keeps the chat near its header on a narrow phone: ${JSON.stringify(mobileWorkspaceSpacing)}`);
    fs.writeFileSync(`/tmp/dbc-customer-workspace-${process.env.DBC_VISUAL_TAG || "latest"}-320.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    if (process.env.DBC_VISUAL_ONLY === "1") {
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
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`document.querySelector('[data-testid="rental-items-in-chat"] img')?.naturalWidth > 0`); attempt++) await wait(100);
    const supportRentalImages = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-items-in-chat"]'),images=[...(card?.querySelectorAll('img')??[])],rect=card?.getBoundingClientRect();return{heading:card?.querySelector('strong')?.textContent,insideChat:!!card?.closest('.management-conversation-messages'),outsideHeader:!document.querySelector('.bookingStrip [data-rental-item-title]'),sources:images.map(image=>image.getAttribute('src')),alts:images.map(image=>image.alt),loaded:images.every(image=>image.naturalWidth>0),visible:!!rect&&rect.width>0&&rect.top>=0&&rect.bottom<=innerHeight}})()`);
    assert.equal(supportRentalImages.heading, 'Selected rental', 'Account support labels its rental context separately from a booking conversation');
    assert.equal(supportRentalImages.insideChat, true, 'The selected rental photos appear in the center support-chat timeline');
    assert.equal(supportRentalImages.outsideHeader, true, 'Selected rental photos are not repeated in the chat header');
    assert.deepEqual(supportRentalImages.sources,[cameraListingPhoto,lensListingPhoto], 'The support chat uses each real image for the selected booking');
    assert(supportRentalImages.loaded&&supportRentalImages.visible, `Selected booking photos load and remain visible in the support-chat viewport: ${JSON.stringify(supportRentalImages)}`);
    fs.writeFileSync('/tmp/dbc-customer-support-selected-rental.png',Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony 24–70mm lens'))?.click()`); await wait(100);
    const otherRentalImages = await client.evaluate(`(()=>({active:[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.getAttribute('aria-pressed')==='true')?.textContent,heading:document.querySelector('[data-testid="rental-items-in-chat"] strong')?.textContent,sources:[...document.querySelectorAll('[data-testid="rental-items-in-chat"] img')].map(image=>image.getAttribute('src'))}))()`);
    assert.match(otherRentalImages.active,/Sony 24–70mm lens/, 'The lens conversation is selected before checking its photo context');
    assert.deepEqual(otherRentalImages.sources,[lensListingPhoto], 'A different rental conversation receives only its own booking photo, never the selected rail rental images');
    await client.evaluate(`([...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera'))).click()`); await wait(100);
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`document.querySelector('[data-conversation-scope]')?.textContent.includes('Can you confirm the kit for my next shoot?')`); attempt++) await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.textContent.includes('Can you confirm the kit for my next shoot?')`), true, 'The selected conversation is populated before visual capture');
    for (let attempt = 0; attempt < 100 && !await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="rental-items-in-chat"] img')).length === 2 && Array.from(document.querySelectorAll('[data-testid="rental-items-in-chat"] img')).every(image=>image.complete&&image.naturalWidth>0)`); attempt++) await wait(100);
    const bookingImageLayout = await client.evaluate(`(()=>{const card=document.querySelector('[data-testid="rental-items-in-chat"]'),cardRect=card?.getBoundingClientRect(),items=[...(card?.querySelectorAll('[data-rental-item-title]')??[])],images=items.map(item=>item.querySelector('img'));return{count:items.length,titles:items.map(item=>item.textContent.trim()),insideChat:!!card?.closest('.management-conversation-messages'),outsideHeader:!document.querySelector('.bookingStrip [data-rental-item-title]'),noHorizontalOverflow:!!card&&card.scrollWidth<=card.clientWidth+1,cardHeight:cardRect?.height,alts:images.map(image=>image?.alt),sources:images.map(image=>image?.getAttribute('src')),fits:images.map(image=>image&&getComputedStyle(image).objectFit),photoWidths:images.map(image=>image?.getBoundingClientRect().width),widths:items.map(item=>item.getBoundingClientRect().width),positions:items.map(item=>{const rect=item.getBoundingClientRect();return{left:rect.left,top:rect.top}}),loaded:images.every(image=>image?.naturalWidth>0)}})()`);
    assert.equal(bookingImageLayout.count, 2, 'The active rental shows one photo for each distinct listing');
    assert.equal(bookingImageLayout.insideChat, true, 'Listing photos appear in the message timeline rather than as header icons');
    assert.equal(bookingImageLayout.outsideHeader, true, 'The booking header stays clear of miniature product pictures');
    assert(bookingImageLayout.alts.some(alt=>alt.includes('Sony FX3 camera'))&&bookingImageLayout.alts.some(alt=>alt.includes('Sony 24')&&alt.includes('70mm lens')), `The photos identify the actual camera and lens listings: ${JSON.stringify(bookingImageLayout)}`);
    assert(bookingImageLayout.titles.some(title=>title.includes('Sony 24–70mm lens')), `The original listing title keeps its proper 24–70mm typography: ${JSON.stringify(bookingImageLayout.titles)}`);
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
    assert.match(await client.evaluate('document.querySelector("[data-testid=admin-membership-summary]").getAttribute("aria-label")'),/Stripe subscription Active/i,'The Membership control exposes the distinct Stripe subscription status to screen readers');
    await client.evaluate('document.querySelector("[data-testid=admin-membership-summary]").click()'); await wait(80);
    assert.equal(await client.evaluate('document.querySelector("[data-testid=admin-subscription-summary]")?.textContent'),"Active",'Subscription status remains available in the single Membership entry');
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
    await client.evaluate(`(()=>{const input=document.querySelector('input[type=search]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'older needle');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(350);
    assert.equal(await client.evaluate('window.__lastSearchArgs?.search'), 'older needle', 'Chat phrase search reaches the paginated admin query');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]').length`), 1, 'The first matching chat page shows its account');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-account-row"]')?.textContent ?? ''`), /Latest message contains older needle/);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="load-older-chat-matches"]')`), true, 'The admin can request older indexed chat matches');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-customer-directory"]').textContent`), /limited; use a more specific search/i, 'The former truncation warning is gone');
    await client.evaluate(`document.querySelector('[data-testid="load-older-chat-matches"]').click()`); await wait(100);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]').length`), 2, 'Loading the next cursor reveals an account with an older message match');
    assert.match(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[0]?.textContent ?? ''`), /Latest message contains older needle/, 'Older matches must not replace the first matching preview for the same customer');
    assert.match(await client.evaluate(`document.querySelectorAll('[data-testid="admin-account-row"]')[1]?.textContent ?? ''`), /Older message contains older needle/);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="load-older-chat-matches"]')`), false, 'The load control disappears once the indexed search is exhausted');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-customer-directory"]').textContent`), /All matching chat messages searched/);
    await client.evaluate(`(()=>{const input=document.querySelector('input[type=search]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Jordan');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(350);
    const desktop = await client.evaluate(`(()=>{const box=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width}};return{directory:box(document.querySelector('[data-testid="admin-customer-directory"]')),conversation:box(document.querySelector('[data-testid="admin-customer-conversation-pane"]')),rail:box(document.querySelector('[data-testid="admin-account-action-rail"]')),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
    assert(desktop.directory.right <= desktop.conversation.left + 1 && desktop.conversation.right <= desktop.rail.left + 1, "Desktop columns stay ordered directory → chat → actions");
    assert(desktop.directory.width >= 220 && desktop.conversation.width >= 540 && desktop.rail.width >= 260 && !desktop.overflow, `The directory, roomy conversation, and compact profile rail stay usable without page overflow: ${JSON.stringify(desktop)}`);
    assert.equal(await client.evaluate(`getComputedStyle(document.querySelector('[data-testid="admin-profile-contact"]')).display`), "none", "The wide profile rail does not duplicate the renter identity and call control already shown in the chat header");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-account-action-rail"] button[aria-label="Close customer profile"]')`), true, "The compact profile rail keeps its close control");
    assert.equal(await client.evaluate('document.querySelector("[data-conversation-scope]")?.getAttribute("data-conversation-scope")'), "support:account-jordan", "The default thread is account-wide support");
    const identityQueryState = await client.evaluate(`(()=>({calls:window.__queryCalls.filter(call=>call.ref.includes('possibleRestrictedIdentityMatches')),accountIds:[...new Set(window.__queryCalls.filter(call=>call.ref==='accountAdmin.possibleRestrictedIdentityMatchesForAccount').map(call=>call.args.accountId))]}))()`);
    assert(identityQueryState.calls.length>0&&identityQueryState.calls.every(call=>call.ref==='accountAdmin.possibleRestrictedIdentityMatchesForAccount'&&!('bookingId' in call.args))&&identityQueryState.accountIds.includes('account-jordan'), `The profile uses one account-level query shape, not one query per booking, while support chat is selected: ${JSON.stringify(identityQueryState)}`);
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`!!document.querySelector('[data-testid="possible-restricted-identity-match"]')`); attempt++) await wait(100);
    const supportIdentityAlert = await client.evaluate(`(()=>({matches:document.querySelector('[data-testid="possible-restricted-identity-match"]')?.textContent??null,calls:window.__queryCalls.filter(call=>call.ref==='accountAdmin.possibleRestrictedIdentityMatchesForAccount'),support:document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope'),rentals:window.__details['account-jordan']?.rentals?.map(rental=>({id:rental.id,status:rental.status,start:rental.start}))}))()`);
    assert.match(supportIdentityAlert.matches ?? '', /riley@example\.invalid/, `A restricted-account match is visible while staff view account-wide support chat: ${JSON.stringify(supportIdentityAlert)}`);
    assert.match(supportIdentityAlert.matches ?? '', /Sony FX3 camera.*Sony 24–70mm lens/s, `The account alert includes context for multiple matched rentals: ${JSON.stringify(supportIdentityAlert)}`);
    assert(supportIdentityAlert.calls.some(call=>call.args.accountId==='account-jordan')&&supportIdentityAlert.calls.every(call=>!('bookingId' in call.args)), 'Rerenders keep the same account-level query shape instead of issuing per-booking reads');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter=1&chat-list-error=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=chat-load-error]")');attempt++)await wait(50);
    const renterListFailure=await client.evaluate('({fallback:!!document.querySelector("[data-testid=chat-load-error]"),attempts:window.__chatListErrorAttempts??0,errors:window.__errors})');
    assert.equal(renterListFailure.fallback,true,`A failed renter conversation list is contained in the chat area: ${JSON.stringify(renterListFailure)}`);
    fs.writeFileSync('/tmp/dbc-chat-error-fallback.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert.equal(await client.evaluate('document.body.textContent.includes("Messages")'),true,'A chat query failure does not replace the renter workspace');
    await client.evaluate('document.querySelector("[data-testid=chat-load-retry]").click()');
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("#renter-chat [data-conversation-scope]")');attempt++)await wait(50);
    assert.equal(await client.evaluate('!!document.querySelector("#renter-chat [data-conversation-scope]")'),true,'Retry remounts the conversation list after a transient query failure');
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?renter=2&chat-message-error=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=chat-load-error]")');attempt++)await wait(50);
    assert.equal(await client.evaluate('!!document.querySelector("[data-testid=chat-load-error]")'),true,'A failed message-history query is contained in its own conversation panel');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=chat-contact-fallback]")?.getAttribute("href")'),'/contact','The failure fallback keeps a working contact route beside retry');
    await client.evaluate('document.querySelector("[data-testid=chat-load-retry]").click()');
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-conversation-scope]")');attempt++)await wait(50);
    assert.equal(await client.evaluate('!!document.querySelector("[data-conversation-scope]")'),true,'Retry recovers the chat after a transient message query failure');
    if(process.env.CHAT_BOUNDARY_ONLY==='1'){console.log('PASS renter and message-history errors stay inside the chat and recover on retry.');return;}
    await client.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?visual=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=admin-account-action-rail]")');attempt++)await wait(50);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-account-action-rail"] button')].find(button=>button.textContent.trim().startsWith('Rentals')).click()`); await wait(100);
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Booked equipment"]')[0].children.length`), 2, 'Both booked items appear in the rental history');
    const rentalHistoryLayout = await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="admin-rental-history-row"]')].map(row=>{const box=el=>{const r=el.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}},photos=row.querySelector('[data-testid="admin-rental-history-images"]'),title=row.querySelector('[data-testid="admin-rental-history-title"]'),status=row.querySelector('[data-testid="admin-rental-history-status"]');return{row:box(row),photos:box(photos),title:box(title),status:box(status),imageCount:photos?.querySelectorAll('img').length??0,overflow:row.scrollWidth>row.clientWidth+1}}))()`);
    assert(rentalHistoryLayout.length > 0 && rentalHistoryLayout.every(row => row.imageCount > 0 && row.photos.bottom <= row.title.top && row.title.width >= 72 && row.title.right <= row.status.left + 1 && !row.overflow), `Rental history keeps real item photos above readable, non-overlapping title and status rows in the narrow profile rail: ${JSON.stringify(rentalHistoryLayout)}`);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Booked equipment"]')?.querySelectorAll('img.loaded').length`), 2, 'Both booked-item photos load in rental history');
    assert.match(await client.evaluate(`document.querySelectorAll('[aria-label="Booked equipment"]')[0].textContent`), /×2/, 'Repeated units are grouped with their actual quantity');
    const multiItemScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-admin-multi-item-rental.png", Buffer.from(multiItemScreenshot.data, "base64"));
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-verification-review-action"]')`),true,'Didit manual review remains visible while account support is selected');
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
    await client.evaluate(`(()=>{window.__mutationCalls=[];document.querySelector('[aria-label="Check Didit status"]').click()})()`);await wait(100);
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='didit.refreshProgress'&&call.args.bookingId==='booking-review'&&call.args.admin===true&&call.args.accountToken==='synthetic-admin')`),true,'The manual refresh checks the selected rental using the admin-scoped provider action');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental verification progress"]')?.textContent.includes('No change yet')`),true,'An unchanged or in-flight refresh does not claim a new provider decision');
    await client.evaluate(`window.__rejectDiditRefresh=true;document.querySelector('[aria-label="Check Didit status"]').click()`);await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Rental verification progress"]')?.textContent.includes('Simulated uncertain response')`),true,'An uncertain provider response is surfaced without claiming the decision was unchanged');
    await client.evaluate(`window.__rejectDiditRefresh=false`);
    await client.evaluate(`(()=>{window.__details['account-jordan'].rentals.find(r=>r.id==='booking-review').idVerifyStatus='processing';document.querySelector('[data-testid="admin-verification-review-action"]').click()})()`);await wait(100);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-verification-review-action"]')`),false,'A processing case without manual review does not show the manual-review-only control');
    await client.evaluate(`window.__details['account-jordan'].rentals.find(r=>r.id==='booking-review').idVerifyStatus='manual_review'`);
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera')).click()`); await wait(200);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-verification-review-action"]')`), true, 'A review remains visible when a different rental is selected');
    assert.equal(await client.evaluate('document.querySelector("[data-conversation-scope]")?.getAttribute("data-conversation-scope")'), "rental:booking-camera", "Selecting a rental thread keeps its own booking conversation");
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-current-rental-card"]')`), false, 'The side tile is hidden in a booking conversation because the center pane already shows its rental summary');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-items-in-chat"] [data-rental-item-title]').length`), 2, 'The active rental conversation displays every booked item photo');
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.textContent.includes('2 listings')`), true, 'The booking header counts distinct listings, not physical quantity');
    assert.match(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.textContent ?? ''`), /2 Jan 2030.*4 Jan 2030.*confirmed/, 'The center booking header already carries its date range and status');
    const rentalImagesScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-customer-rental-images.png", Buffer.from(rentalImagesScreenshot.data, "base64"));
    await wait(120);
    const rentalImageState = await client.evaluate(`Array.from(document.querySelectorAll('[data-testid="rental-items-in-chat"] img')).map(image => ({alt:image.alt,loaded:image.complete && image.naturalWidth > 0,src:image.currentSrc}))`);
    assert.deepEqual(rentalImageState.map(({alt,loaded}) => [alt.includes("camera") ? "camera" : alt.includes("lens") ? "lens" : alt,loaded]), [["camera",true],["lens",true]], "Each booked listing shows its own loaded product image");
    assert.equal(rentalImageState.some(image => image.src.includes("synthetic-avatar.svg")), false, "A renter portrait is never reused as an equipment thumbnail");
    assert.equal(await client.evaluate(`!!document.querySelector('.bookingStrip [data-rental-item-title]')`), false, "The rental header contains no repeated miniature product pictures");
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-summary"]')?.querySelectorAll('button').length`), 1, 'Account status is a read-only indicator; membership has one action');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-summary"] [role="status"]')?.textContent.includes('Active')`), false, 'Account status does not imply verification, subscription, or rental approval');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-summary"] [role="status"]')?.getAttribute('aria-label')`), 'Account status: unrestricted', 'The account status clearly describes sign-in and booking restriction state');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"] h3')?.textContent`), 'Possible identity match', 'The active rental uses the compact identity-match card');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"]')?.textContent ?? ''`), /compare manually; no auto-block/i, 'The short review card keeps the manual-only safety rule clear');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"]')?.querySelectorAll('button').length`), 1, 'A possible match exposes only one manual-compare action');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="open-matched-account-chat"]').length`), 1, 'The review card has one direct manual-compare action');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"]')?.textContent.includes('riley@example.invalid')`), true, 'Admins can inspect the restricted account and its reason');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="possible-restricted-identity-match"]')?.textContent ?? ''`), /Sony FX3 camera.*Sony 24–70mm lens/s, 'The alert identifies each affected booking');
    const identityMatchScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-identity-match-expanded.png", Buffer.from(identityMatchScreenshot.data, "base64"));
    await client.evaluate(`window.__mutationCalls=[];document.querySelector('[data-testid="open-matched-account-chat"]').click()`); await wait(350);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-account-row"][aria-current="true"]')?.textContent ?? ''`), /Riley Chen/, 'Compare account opens the matched customer profile for human review');
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='accountAdmin.setBlocked')`), false, 'Comparing a possible match never restricts the account automatically');
    await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-account-row"]')].find(row=>row.textContent.includes('Jordan Blake')).click()`); await wait(80);
    await client.evaluate(`(()=>{const support=[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support'));if(!support)throw Error('Support conversation is missing');support.click();const access=document.querySelector('[data-testid="admin-membership-summary"]');if(access?.getAttribute('aria-expanded')==='true')access.click();const review=document.querySelector('[data-testid="admin-verification-review-action"]');if(review?.getAttribute('aria-pressed')==='true')review.click();for(const section of document.querySelectorAll('[data-testid^="admin-account-section-"][aria-pressed="true"]'))section.click()})()`); await wait(120);
    const supportNextRental = await client.evaluate(`(()=>{const tile=document.querySelector('[data-testid="admin-current-rental-card"]');return{tile:tile?{title:tile.querySelector('header strong')?.textContent.trim(),status:tile.querySelector('[data-testid="admin-current-rental-status"]')?.textContent.trim(),images:[...tile.querySelectorAll('img')].map(image=>({alt:image.alt,loaded:image.complete&&image.naturalWidth>0})),dates:tile.querySelector('[data-testid="admin-current-rental-dates"]')?.textContent.trim()}:null,contextRentalId:document.querySelector('[data-testid="admin-account-profile-sections"]')?.dataset.contextRentalId,support:[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Account support'))?.getAttribute('aria-pressed'),sections:[...document.querySelectorAll('[data-testid^="admin-account-section-"]')].filter(button=>button.getAttribute('aria-pressed')==='true').map(button=>button.dataset.testid),membership:document.querySelector('[data-testid="admin-membership-summary"]')?.getAttribute('aria-expanded'),time:Date.now(),width:innerWidth,actionRail:document.querySelector('[data-testid="admin-account-action-rail"]')?.textContent.slice(0,500)}})()`);
    assert.equal(supportNextRental.tile?.title, 'Sony 24–70mm lens', `Support chat shows the nearest upcoming rental in the otherwise empty admin rail: ${JSON.stringify(supportNextRental)}`);
    assert.equal(supportNextRental.tile?.status, 'confirmed', `The support context uses the real rental status: ${JSON.stringify(supportNextRental)}`);
    assert.deepEqual(supportNextRental.tile?.images.map(({alt,loaded})=>[alt,loaded]), [['Sony 24–70mm lens',true]], 'The support context uses a loaded photo from the nearest upcoming rental');
    assert.match(supportNextRental.tile?.dates ?? '', /2 Nov 2029.*4 Nov 2029 · 1 item/, 'The support context shows the booked rental dates and count');
    assert.equal(supportNextRental.support, 'true', 'The tile stays attached to the selected general support conversation');
    const nextRentalScreenshot = await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-customer-next-rental-support.png',Buffer.from(nextRentalScreenshot.data,'base64'));
    await client.evaluate(`document.querySelector('[data-testid="admin-current-rental-manage"]').click()`); await wait(120);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-section-rentals"]')?.getAttribute('aria-pressed')`), 'true', `The contextual action opens the existing Rentals section: ${await client.evaluate(`JSON.stringify({errors:window.__errors,rail:document.querySelector('[data-testid="admin-account-action-rail"]')?.textContent.slice(-500),sections:[...document.querySelectorAll('[data-testid^="admin-account-section-"]')].map(button=>[button.dataset.testid,button.getAttribute('aria-pressed')])})`)}`);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-rental-view-actions"]')?.getAttribute('aria-pressed')`), 'true', 'The contextual action opens the existing Manage rental view');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-managed-rental-select"]')?.value`), 'booking-legacy', 'The contextual action targets the exact upcoming rental shown in the tile');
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
    await client.evaluate(`window.__details['account-jordan'].membershipStatus='trialing';window.__details['account-jordan'].trialEnd=Date.UTC(2030,0,8);document.querySelector('[data-testid="admin-membership-summary"]').click()`); await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary"]')?.getAttribute('aria-label')?.includes('Trial')`), true, 'The single Membership entry summarizes provider status for screen readers');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-membership-summary-value"]')?.textContent ?? ''`), /Trial/, 'The access value stays focused on rental tier and Encore');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-subscription-summary"]').length`), 1, 'Stripe status appears once as a chip inside the existing access entry');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-subscription-summary"]')?.textContent`), 'Trial', 'The collapsed account rail exposes the current subscription state');
    assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-account-summary"]').textContent`), /Membership/, 'Rental access and paid-plan status share one concise entry');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-membership-controls"] h3')?.textContent`), 'Rental access', 'The expanded controls name the actual rental and Encore access setting');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-membership-plan"]').length`),1,'The single subscription card is inside the Membership panel');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-membership-panel"] [data-testid="admin-membership-plan"]')`),true,'The Stripe plan has one home beside access and Encore controls');
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-membership-panel"] [data-testid="membership-invoice-recovery"]').length`),0,'The Membership panel stays focused on access and subscription controls');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-membership-panel"]')?.textContent ?? ''`), /Refund check|Refund reconciliation/, 'The membership panel does not repeat the separate rental refund controls');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-membership-plan"] h3')?.textContent`), 'Paid subscription', 'The recurring Stripe billing control is distinct from rental access tier');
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
    assert.match(membershipSummaryText, /Membership/, `The compact entry remains actionable: ${membershipSummaryText}`);
    assert.doesNotMatch(membershipSummaryText, /Pro|Encore III/, `The summary does not repeat the plan and Encore badges already shown in the chat header: ${membershipSummaryText}`);
    assert.match(membershipSummaryText, /Trial/, `The existing compact Membership entry shows the current Stripe status: ${membershipSummaryText}`);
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
    assert.match(recoverySummary,/Invoice credit/,'The compact recovery tile identifies invoice credit as distinct from the account wallet');
    const planCreditDesktop=await client.evaluate(`(()=>{const label=document.querySelector('[data-testid="membership-invoice-recovery"] summary .truncate.font-medium');return{text:label?.textContent.trim()??'',scrollWidth:label?.scrollWidth??0,clientWidth:label?.clientWidth??0}})()`);
    assert.equal(planCreditDesktop.text,'Invoice credit','The compact desktop rail identifies paid subscription-invoice recovery');
    assert(planCreditDesktop.scrollWidth<=planCreditDesktop.clientWidth,'The subscription-credit label is not truncated in the desktop rail');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"] summary')?.getAttribute('aria-label')`),'Subscription invoice credit recovery','Screen readers get the single purpose of the compact invoice tile');
    assert.match(recoverySummary,/1/,'The tile shows the number of items needing attention');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"] summary span[aria-label]')?.getAttribute('aria-label')`),'1 subscription credit invoice to review','The compact count keeps its full meaning for assistive technology');
    assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="membership-invoice-recovery"]')?.textContent ?? ''`),/Refund check|Refund reconciliation/,'Invoice credit recovery contains no rental-refund diagnostics');
    const recoveryGeometry = await client.evaluate(`(()=>{const panel=document.querySelector('[data-testid="admin-account-action-rail"]'),card=document.querySelector('[data-testid="membership-invoice-recovery"]'),button=card?.querySelector('button'),box=card?.getBoundingClientRect();return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,cardWidth:box?.width??0,buttonCount:card?.querySelectorAll('button').length??0,buttonText:button?.textContent.trim()??'',cardText:card?.innerText??'',rowLabel:card?.querySelector('article strong')?.textContent.trim()??'',panelScrollWidth:panel?.scrollWidth??0,clientWidth:panel?.clientWidth??0}})()`);
    assert(recoveryGeometry.scrollWidth<=recoveryGeometry.width&&recoveryGeometry.cardWidth>0,'Invoice recovery fits the desktop action rail');
    assert.equal(recoveryGeometry.buttonCount,1,'Each recoverable invoice has one clear action');
    assert.equal(recoveryGeometry.buttonText,'Retry invoice credit','The action identifies the paid-invoice credit being retried');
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
    assert(rentalSelector.text.length<=34&&rentalSelector.full.length>rentalSelector.text.length&&!rentalSelector.text.includes('…'), `The saved-card rental selector keeps a readable date and short title while preserving the full name: ${JSON.stringify(rentalSelector)}`);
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
    assert.equal(planCreditPhone.text,'Invoice credit','The compact phone rail identifies subscription-invoice recovery');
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
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-account-level-help"]')?.textContent`), 'No billing or deposit change.', 'The account access editor explains its scope without implying a Stripe change');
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
    assert.equal(extensionHistoryDeduplication.pendingLabel,'0 awaiting review','The hidden current extension does not leave a duplicate pending-review count in customer history');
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
    assert.deepEqual(rentalActionGroups.labels,['↗ Items & dates','↔ Pickup & return',rentalActionGroups.status==='active'?'£ Payments':'£ Cancellation & payments'],'Rental controls are grouped without implying that cancellation always includes a refund');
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
    const refundSubmission = await waitForBrowserState(
      () => client.evaluate(`(()=>{const calls=window.__mutationCalls;const registration=calls.find(item=>item.ref==='checkout.registerRentalRefund');const refund=calls.find(item=>item.ref==='checkout.refundRental');const link=document.querySelector('[data-testid=owner-rental-tools] [role=status] a');const form=document.querySelector('[data-testid="owner-rental-tools"] form');return{registrationRequestId:registration?.args.requestId??null,refund:refund?{bookingId:refund.args.bookingId,amountPence:refund.args.amountPence,reason:refund.args.reason,requestId:refund.args.requestId}:null,approvalLink:link?{text:link.textContent,href:link.href}:null,formValid:form?.checkValidity()??null,validationMessage:form?.querySelector(':invalid')?.validationMessage??null}})()`),
      state => !!state.registrationRequestId && !!state.refund && !!state.approvalLink,
      'the registered rental refund and Stripe approval link',
    );
    assert.deepEqual({bookingId:refundSubmission.refund.bookingId,amountPence:refundSubmission.refund.amountPence,reason:refundSubmission.refund.reason},{bookingId:'booking-legacy',amountPence:1500,reason:'Fixture refund reason'},'Refund controls target the selected rental with the confirmed amount and reason');
    assert.equal(refundSubmission.refund.requestId,refundSubmission.registrationRequestId,'Refund registration and execution reuse the same idempotency request');
    assert.deepEqual(refundSubmission.approvalLink,{text:'Review in Stripe',href:'https://dashboard.stripe.com/settings/approvals/requests/apreq_synthetic'},'A Stripe-required refund approval link is shown immediately and uses the provider dashboard URL');
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-camera');select.dispatchEvent(new Event('change',{bubbles:true}));})()`); await wait(80);
    const selectedRentalImages=await client.evaluate(`(()=>{const strip=document.querySelector('[data-testid="owner-rental-tools"] [aria-label="Booked equipment images"]');return{alts:[...(strip?.querySelectorAll('img')??[])].map(image=>image.alt),sources:[...(strip?.querySelectorAll('img')??[])].map(image=>image.getAttribute('src')),quantity:strip?.textContent??''}})()`);
    assert.deepEqual(selectedRentalImages.alts,['Sony FX3 camera','Sony 24–70mm lens'],'The selected booking shows a distinct real listing photo and accessible title for each booked item');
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
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera')).click()`); await wait(80);
    assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="rental-extension-panel"]').length`),1,'Opening a rental conversation while its rental actions rail is open does not duplicate the live extension form');
    const beforeControlSearch=await client.evaluate(`window.__mutationCalls.length`);
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));})()`); await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').getAttribute('role')`),'combobox');
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))`); await wait(30);
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))`); await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[role="listbox"] [aria-selected="true"]')?.dataset.testid`),'admin-control-dates','Arrow keys move the active command without running it');
    assert.equal(await client.evaluate(`[...document.querySelectorAll('[role="listbox"] [role="option"]')].every(option=>option.tabIndex===-1)`),true,'Combobox options do not trap keyboard users in additional tab stops');
    assert.equal(await client.evaluate(`(()=>{const option=document.querySelector('[role="listbox"] [role="option"]');return !option.dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}))})()`),true,'Pointer selection keeps keyboard focus on the combobox');
    await client.cmd('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});
    await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9}); await wait(30);
    assert.equal(await client.evaluate(`document.activeElement?.getAttribute('role')==='option'`),false,'Tab moves past the combobox rather than through its results');
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').focus()`); await wait(30);
    assert.equal(await client.evaluate(`window.__mutationCalls.length`),beforeControlSearch,'Navigating commands does not mutate a booking');
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').getAttribute('aria-expanded')`),'false','Escape closes the command list');
    await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').click()`); await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="admin-control-search"]').getAttribute('aria-expanded')`),'true','Clicking the still-focused field reopens the command list after Escape');
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'mark it as returned');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-record-return"]')`),true,'Natural wording finds the guarded return control');
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'no refund');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-refund"]')`),false,'A negated request must not suggest a refund');
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'customer has not received refund');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-refund"]')`),true,'A missing refund finds the refund control without triggering it');
    assert.equal(await client.evaluate(`window.__mutationCalls.length`),beforeControlSearch,'Searching never mutates a booking');
    await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]'); input.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'return money');input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(50);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-refund"]')`),true,'Synonyms locate the rental refund control');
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
    for (const [query, id, target] of [['courier quote','delivery','admin-delivery-panel'],['extend rental','extension','rental-extension-panel'],['item swap','swap','admin-equipment-change'],['request an additional rental payment','price-adjustment','rental-price-adjustment-tools'],['late fee','late-offer','admin-late-extension-open']]) {
      await client.evaluate(`(()=>{const input=document.querySelector('[data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(query)});input.dispatchEvent(new Event('input',{bubbles:true}));})()`); await wait(60);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="admin-control-${id}"]')`),true,`${query} finds its specific control`);
      await client.evaluate(`document.querySelector('[data-testid="admin-control-${id}"]').click()`); await wait(150);
      assert.equal(await client.evaluate(`(()=>{const target=document.querySelector('[data-testid="admin-account-action-rail"] [data-testid="${target}"]');return target instanceof HTMLDetailsElement ? target.querySelector('summary')===document.activeElement : target===document.activeElement})()`),id !== 'late-offer',`${query} targets the matching rental control in the admin rail`);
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
    await client.evaluate(`document.querySelector('[data-testid="admin-account-section-documents"]').click()`); await wait(100);
    const embeddedDocuments=await client.evaluate(`(()=>{const panel=document.querySelector('#customer-action-content [data-testid="retained-documents-page"]'),parentNav=document.querySelector('[data-testid="admin-account-profile-sections"]');return{panelVisible:!!panel&&panel.getBoundingClientRect().height>0,nestedNav:!!document.querySelector('#customer-action-content nav[aria-label="Customer profile sections"]'),nestedConversations:!![...document.querySelectorAll('#customer-action-content button')].find(button=>button.textContent.trim()==='Conversations'),nestedNotes:!![...document.querySelectorAll('#customer-action-content button')].find(button=>button.textContent.trim()==='Notes'),breadcrumb:!![...document.querySelectorAll('#customer-action-content *')].find(node=>node.children.length===0&&node.textContent.trim()==='Customers'),parentNavCount:document.querySelectorAll('[data-testid="admin-account-profile-sections"]').length,parentSections:['overview','rentals','documents','billing','safety'].map(key=>!!parentNav?.querySelector('[data-testid="admin-account-section-'+key+'"]'))}})()`);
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
    for (const width of [320, 390, 1280, 1500]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 }); await wait(100);
      const state = await client.evaluate(`(()=>({overflow:document.documentElement.scrollWidth>innerWidth,panes:[...document.querySelectorAll('[data-testid="admin-customer-conversation-pane"],[data-testid="admin-account-action-rail"]')].map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,width:r.width}})}))()`);
      assert(!state.overflow, `No horizontal overflow at ${width}px`);
      if (width === 320) {
        assert.equal(await client.evaluate(`(()=>{const header=document.querySelector('header');return [...header.querySelectorAll('a,button')].every(item=>{const rect=item.getBoundingClientRect();return rect.left>=0&&rect.right<=innerWidth})})()`), true, 'Header controls stay within the narrow viewport');
        await client.evaluate(`document.querySelector('button[aria-label="Toggle account menu"]').click()`);
        assert.equal(await client.evaluate(`document.querySelector('button[aria-label="Toggle account menu"]').getAttribute('aria-expanded')`), 'true', 'The mobile account menu opens');
        await client.evaluate(`document.querySelector('button[aria-label="Close account menu"]').click()`);
      }
      if (width >= 1500) assert(state.panes[0].right <= state.panes[1].left + 1, "Wide layout keeps the conversation before the action rail");
      if (width === 1500) {
        const chatWidth = await client.evaluate(`document.querySelector('[data-testid="admin-customer-conversation-pane"]').getBoundingClientRect().width`);
        const profileWidth = await client.evaluate(`document.querySelector('[data-testid="admin-account-action-rail"]').getBoundingClientRect().width`);
        assert(chatWidth >= 540 && profileWidth <= 300, `The 1500px workspace gives chat room and keeps account controls slim: ${JSON.stringify({chatWidth,profileWidth})}`);
      }
      assert.equal(await client.evaluate(`(()=>{const chat=document.querySelector('[data-testid="admin-customer-conversation-pane"]'),heading=chat?.querySelector('[data-testid="admin-chat-profile-name"]'),call=chat?.querySelector('header a[href^="tel:"]'),rail=document.querySelector('[data-testid="admin-account-action-rail"]'),railHeading=rail?.querySelector('[data-testid="admin-account-management-heading"]'),close=rail?.querySelector('[aria-label="Close customer profile"]');if(!chat||!heading||!call||!railHeading||!close)return false;const a=heading.getBoundingClientRect(),b=call.getBoundingClientRect(),c=railHeading.getBoundingClientRect(),d=close.getBoundingClientRect();return(a.right<=b.left||a.bottom<=b.top||a.top>=b.bottom)&&c.right<=d.left&&rail.querySelector('[data-testid="admin-profile-avatar"]')!==null&&rail.querySelector('[data-testid="admin-profile-call"]')!==null})()`),true,`The unique renter contact and compact tools title stay separated at ${width}px`);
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
    assert.deepEqual(rentalPhotoLoad.map(image=>image.src),[cameraListingPhoto,lensListingPhoto],'The message fixture uses real local listing photo paths rather than expired third-party URLs');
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
    assert(renderedMessageLinks.text.includes('Unsafe: Link unavailable'),'Unapproved schemes and spoofed origins collapse to one compact safe label');
    assert(renderedMessageLinks.text.includes('Wrong Stripe route: Link unavailable'),'Same-host Stripe URLs outside the generated Checkout Session path are hidden behind the safe label');
    assert(!renderedMessageLinks.text.includes('evil.example')&&!renderedMessageLinks.text.includes('/account/session'),'Unapproved raw destinations are not exposed in renter-visible conversation text');
    assert(!renderedMessageLinks.links.some(link=>/evil\.example|javascript:/i.test(link.href)),'Unsafe message text never becomes an active link');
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
    const renterColumns = await client.evaluate('(()=>{const pane=document.querySelector("[data-conversation-scope]"),style=getComputedStyle(pane);return{width:pane.getBoundingClientRect().width,display:style.display,hasDuplicateRail:!!pane.querySelector("aside")}})()');
    assert(renterColumns.width > 1000 && !renterColumns.hasDuplicateRail, `The renter conversation uses the full-width chat instead of a cramped duplicate rail: ${JSON.stringify(renterColumns)}`);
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
    for (let attempt = 0; attempt < 50 && !await client.evaluate('document.querySelector("[data-testid=extension-live-quote] img")?.naturalWidth > 0'); attempt++) await wait(100);
    assert.equal(await client.evaluate('document.querySelector("[data-testid=extension-live-quote] img")?.naturalWidth > 0'), true, `The live extension quote loads the listing image: ${await client.evaluate('JSON.stringify([...document.querySelectorAll("[data-testid=extension-live-quote] img")].map(image=>({src:image.src,alt:image.alt,complete:image.complete,width:image.naturalWidth})))')}`);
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
    assert.equal(await client.evaluate('!!document.querySelector("[data-message-id=request-dates] button")'), false, 'A saved action card cannot bypass the current paid Didit gate');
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
    assert(workspaceVisualLayout.directory.right<=workspaceVisualLayout.chat.left+1&&workspaceVisualLayout.chat.right<=workspaceVisualLayout.profile.left+1,`Directory, chat and profile rail remain distinct without overlap: ${JSON.stringify(workspaceVisualLayout)}`);
    assert(workspaceVisualLayout.chat.width>=workspaceVisualLayout.directory.width&&workspaceVisualLayout.profile.width<=320,`The reference-sized workspace gives the chat priority and keeps account controls compact: ${JSON.stringify(workspaceVisualLayout)}`);
    assert(workspaceVisualLayout.chat.bottom>=workspaceVisualLayout.viewportHeight-30&&workspaceVisualLayout.scrollWidth<=1440,`The chat uses the available desktop height without page overflow at 1440×900: ${JSON.stringify(workspaceVisualLayout)}`);
    assert.equal(workspaceVisualLayout.breadcrumb,true,'The page uses the clickable management breadcrumb instead of a second page heading');
    assert.equal(workspaceVisualLayout.brandLink,'/','The DB Cinema logo breadcrumb remains the route back to the website');
    assert.equal(workspaceVisualLayout.mainTitleCount,0,'The customer workspace does not repeat its title inside the main layout');
    assert.equal(workspaceVisualLayout.addCustomerButtons,0,'The redundant Add Customer action stays out of the cramped workspace header');
    const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-customer-workspace-desktop.png", Buffer.from(screenshot.data, "base64"));
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera')).click()`); await wait(200);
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
    assert.equal(await client.evaluate(`document.body.textContent.includes('Sony FX3 camera') && document.body.textContent.includes('Sony 24–70mm lens')`), true, 'The customer directory renders multiple synthetic rental conversations');
    assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Photo unavailable"]').length`), 0, 'The renter extension flow uses the available listing photos instead of symbol placeholders');
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Your conversations"] [aria-label="2 unread messages"]')?.textContent`), '2', 'Unread rental counts are labelled for assistive technology');
    for (const width of [320, 390, 768, 1023, 1100, 1500]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 }); await wait(100);
      assert.equal(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, `The renter workspace does not overflow at ${width}px`);
      assert.equal(await client.evaluate(`!![...document.querySelectorAll('button')].find(item=>item.textContent.includes('Request a human'))`), false, `No permanent human-request button appears at ${width}px`);
      if (width >= 768 && width <= 1023) {
        const cardWidth = await client.evaluate(`document.querySelector('[aria-label="Your conversations"] button').getBoundingClientRect().width`);
        assert(cardWidth >= 210 && cardWidth <= 230, `Tablet conversation cards remain compact at ${width}px: ${cardWidth}`);
        assert(await client.evaluate(`document.querySelector('[data-conversation-scope]').getBoundingClientRect().bottom >= innerHeight - 35`), `The customer chat uses the available tablet height at ${width}px`);
        assert(await client.evaluate(`document.querySelector('[data-conversation-scope] textarea').getBoundingClientRect().bottom <= innerHeight`), `The tablet composer stays visible at ${width}px`);
        if (width === 768) { const image = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-conversation-tablet.png", Buffer.from(image.data, "base64")); }
      }
      if (width === 390) { assert(await client.evaluate(`document.querySelector('[data-conversation-scope]').getBoundingClientRect().bottom >= innerHeight - 30`), 'The customer chat uses the available mobile height'); const image = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-conversation-mobile.png", Buffer.from(image.data, "base64")); }
      if (width === 1500) { const bounds = await client.evaluate(`(()=>{const chat=document.querySelector('[data-conversation-scope]'),parent=chat.parentElement;return {top:chat.getBoundingClientRect().top,bottom:chat.getBoundingClientRect().bottom,parentBottom:parent.getBoundingClientRect().bottom,viewport:innerHeight,border:getComputedStyle(chat).borderTopWidth}})()`); assert(bounds.bottom >= bounds.viewport - 30, `The renter chat uses the available height: ${JSON.stringify(bounds)}`); assert.equal(bounds.border,'1px','The customer chat has a framed workspace like the admin conversation'); }
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 390, height: 900, deviceScaleFactor: 1, mobile: true }); await wait(120);
    await client.evaluate(`document.querySelector('[data-conversation-scope]') && [...document.querySelectorAll('aside button')].find(button=>button.textContent.includes('Sony FX3 camera')).click()`);
    await wait(220);
    const selectedRentalMobile = await client.evaluate(`(()=>{const box=s=>{const e=document.querySelector(s);if(!e)return null;const r=e.getBoundingClientRect();return{top:r.top,bottom:r.bottom,height:r.height,left:r.left,right:r.right}};const directory=document.querySelector('[aria-label="Your conversations"]');return{overflow:document.documentElement.scrollWidth>innerWidth,directory:directory&&{scroll:directory.scrollWidth,client:directory.clientWidth,snap:getComputedStyle(directory).scrollSnapType},handover:box('[data-testid="renter-handover-details"]'),messages:box('[aria-label="Rental conversation"]'),composer:box('[data-testid="renter-chat-composer"]'),actions:box('[data-testid="renter-chat-controls"]'),address:!!document.querySelector('[data-testid="renter-handover-details"] strong'),phone:!!document.querySelector('[data-testid="renter-handover-details"] a[href^="tel:"]')}})()`);
    assert.equal(selectedRentalMobile.overflow, false, `Selected renter chat fits a 390px phone: ${JSON.stringify(selectedRentalMobile)}`);
    assert(selectedRentalMobile.handover && selectedRentalMobile.handover.height <= 100 && selectedRentalMobile.address && selectedRentalMobile.phone, `The gated pickup address and call action stay readable in a compact row: ${JSON.stringify(selectedRentalMobile)}`);
    assert(selectedRentalMobile.messages && selectedRentalMobile.messages.height >= 200, `Rental messages keep useful height on mobile: ${JSON.stringify(selectedRentalMobile)}`);
    assert(selectedRentalMobile.composer && selectedRentalMobile.composer.top >= 0 && selectedRentalMobile.composer.bottom <= 900, `The message composer remains docked inside the phone viewport: ${JSON.stringify(selectedRentalMobile)}`);
    const selectedRentalMobileScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-selected-mobile.png", Buffer.from(selectedRentalMobileScreenshot.data, "base64"));
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false }); await wait(150);
    assert.equal(await client.evaluate(`document.querySelector('[data-conversation-scope]')?.getAttribute('data-conversation-scope')`), 'rental:renter-camera', 'Selecting a rental opens that rental conversation');
    assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Rental management controls"], [aria-label="Conversation actions"], [aria-label="Star customer"]')`), false, 'The selected rental does not expose admin controls');
    assert.equal(await client.evaluate(`!!document.querySelector('[data-message-id="request-cancel"] button') && !document.querySelector('[data-testid="renter-chat-controls"]')`), true, 'Only the selected rental shows its saved chat action, with no permanent action menu');
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="renter-handover-details"] a[href^="tel:"]')?.getAttribute('href')`), 'tel:+447933019849', 'The verified, paid, confirmed booking shows Leo’s call action');
    assert(await client.evaluate(`document.querySelector('[data-conversation-scope]').getBoundingClientRect().bottom >= innerHeight - 30`), 'The selected rental chat also fills the available desktop height');
    const renterScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-conversation-desktop.png", Buffer.from(renterScreenshot.data, "base64"));
    for (const width of [320, 390, 1100, 1280, 1500]) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 }); await wait(100);
      assert.equal(await client.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true, `The selected rental has no horizontal overflow at ${width}px`);
      assert.equal(await client.evaluate(`(()=>{const input=document.querySelector('[data-conversation-scope] textarea');const rect=input.getBoundingClientRect();return rect.width>150&&rect.left>=0&&rect.right<=innerWidth})()`), true, `The selected rental composer remains usable at ${width}px`);
      if (width <= 390) assert.equal(await client.evaluate(`(()=>{const rect=document.querySelector('[data-testid="renter-chat-composer"]')?.getBoundingClientRect();return !!rect&&rect.top>=0&&rect.bottom<=innerHeight})()`), true, `The selected renter composer remains vertically visible at ${width}px`);
      if (width === 1280) assert.equal(await client.evaluate(`(()=>{const shell=document.querySelector('[data-management-role="renter"][data-management-screen="messages"]'),composer=shell?.querySelector('[data-testid="renter-chat-composer"]'),rect=composer?.getBoundingClientRect(),controls=[...(composer?.querySelectorAll('textarea,button')??[])].map(element=>element.getBoundingClientRect()).filter(box=>box.height>0);return !!rect&&rect.top>=0&&rect.bottom<=innerHeight+1&&controls.length>=3&&controls.every(box=>box.top>=0&&box.bottom<=innerHeight+1);})()`), true, 'The renter ManagementShell keeps the complete desktop composer and all controls visible at 1280×900');
      if (width === 390) { const mobileRentalScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-rental-mobile.png", Buffer.from(mobileRentalScreenshot.data, "base64")); }
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 320, height: 900, deviceScaleFactor: 1, mobile: true }); await wait(100);
    await client.evaluate(`document.querySelector('[data-message-id="request-cancel"] button').click()`); await wait(50);
    const cancellationText = await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"]')?.textContent ?? ''`);
    assert.equal(cancellationText.includes('More than 7 calendar days before first item starts') && cancellationText.includes('Original payment method') && cancellationText.includes('Used account credit is restored.') && cancellationText.includes('100% account credit') && cancellationText.includes('Valid for 365 days.'), true, `The current v21 signed cancellation terms show the exact full-refund window and settlement options: ${cancellationText}`);
    const cancellationControlLayout = await client.evaluate(`(()=>{const root=document.querySelector('[data-testid="renter-rental-tools"]'),form=root?.querySelector('form'),submit=form?.querySelector('button[type="submit"],button:not([type])');const r=submit?.getBoundingClientRect();return{overflow:document.documentElement.scrollWidth>innerWidth,form:form&&{top:form.getBoundingClientRect().top,bottom:form.getBoundingClientRect().bottom,scrollHeight:form.scrollHeight,clientHeight:form.clientHeight,overflowY:getComputedStyle(form).overflowY},submit:r&&{top:r.top,bottom:r.bottom,left:r.left,right:r.right},height:innerHeight}})()`);
    assert.equal(cancellationControlLayout.overflow, false, `The cancellation request stays within a 320px phone without horizontal overflow: ${JSON.stringify(cancellationControlLayout)}`);
    await client.evaluate(`document.querySelector('[data-testid="renter-rental-tools"] form button[type="submit"], [data-testid="renter-rental-tools"] form button:not([type])').scrollIntoView({block:'nearest',behavior:'instant'})`);
    const reachableCancellation = await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="renter-rental-tools"] form button[type="submit"], [data-testid="renter-rental-tools"] form button:not([type])'),rect=button.getBoundingClientRect(),scroller=document.querySelector('[aria-label="Rental conversation"]'),root=document.querySelector('[data-testid="renter-rental-tools"]'),scrollRect=scroller.getBoundingClientRect();return{visible:rect.top>=0&&rect.bottom<=innerHeight,button:{top:rect.top,bottom:rect.bottom},scroll:{top:scrollRect.top,bottom:scrollRect.bottom,scrollTop:scroller.scrollTop,scrollHeight:scroller.scrollHeight,clientHeight:scroller.clientHeight},actions:{top:root.getBoundingClientRect().top,bottom:root.getBoundingClientRect().bottom,open:root.open}}})()`);
    assert.equal(reachableCancellation.visible, true, `The cancellation action button can be brought into the 320px viewport: ${JSON.stringify({cancellationControlLayout,reachableCancellation})}`);
    const mobileCancellationScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-renter-cancellation-options-mobile-320.png", Buffer.from(mobileCancellationScreenshot.data, "base64"));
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
    for(let attempt=0;attempt<50&&!await client.evaluate(`document.querySelector('[data-testid="renter-chat-error"]')?.textContent.includes('TXT file up to 1 MB')`);attempt++)await wait(50);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="renter-chat-error"]')?.textContent`),/Choose a TXT file up to 1 MB/);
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
    for(let attempt=0;attempt<100&&!await client.evaluate(`[...document.querySelectorAll('aside button')].some(button=>button.textContent.includes('Sony FX3 camera'))`);attempt++)await wait(100);
    assert.equal(await client.evaluate(`[...document.querySelectorAll('aside button')].some(button=>button.textContent.includes('Sony FX3 camera'))`),true,'The renter rental selector is ready after reload');
    await client.evaluate(`[...document.querySelectorAll('aside button')].find(button=>button.textContent.includes('Sony FX3 camera')).click()`);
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
    await client.cmd("Emulation.setDeviceMetricsOverride", { width: 1500, height: 900, deviceScaleFactor: 1, mobile: false }); await wait(100);
    const desktopComposerBounds = await client.evaluate(`(()=>{const nodes=[...document.querySelectorAll('[data-testid="clean-copy-send"]')].concat(document.querySelector('[data-conversation-scope] textarea'));return {innerHeight,visualHeight:visualViewport?.height,scrollY,documentHeight:document.documentElement.scrollHeight,elements:nodes.map(node=>{const rect=node.getBoundingClientRect();return {top:rect.top,bottom:rect.bottom,height:rect.height}})}})()`);
    assert(desktopComposerBounds.elements.length === 2 && desktopComposerBounds.elements.every(rect=>rect.top>=0&&rect.bottom<=desktopComposerBounds.innerHeight), `The cleaned-copy choice and composer fit on desktop: ${JSON.stringify(desktopComposerBounds)}`);
    const cleanDesktopScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" }); fs.writeFileSync("/tmp/dbc-chat-clean-copy-desktop.png", Buffer.from(cleanDesktopScreenshot.data, "base64"));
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
    await client.evaluate(`[...document.querySelectorAll('[aria-label="Customer conversations"] button')].find(button=>button.textContent.includes('Sony FX3 camera')).click()`);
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
    assert.match(catalogueCopy, /Sony FX3 camera/);
    assert.match(catalogueCopy, /Open for dates/);
    assert.match(catalogueCopy, /£88.00/, 'The renter card shows the verified date-window quote and availability');
    assert.equal(await client.evaluate('document.querySelector("[data-testid=gaffer-catalogue-card-link]").getAttribute("href")'), '/gear/sony-fx3', 'The card links to the actual catalogue item');
    for (let attempt = 0; attempt < 50 && !await client.evaluate(`(()=>{const image=document.querySelector('[data-testid="gaffer-catalogue-card"] img');return Boolean(image?.complete&&image.naturalWidth>0)})()`); attempt++) await wait(100);
    assert.equal(await client.evaluate(`(()=>{const image=document.querySelector('[data-testid="gaffer-catalogue-card"] img');return Boolean(image?.complete&&image.naturalWidth>0&&image.alt==='Sony FX3 camera')})()`), true, 'A Gaffer catalogue suggestion displays the real listing photo, not a placeholder');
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
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Rental invoice library"] [role="alert"]')?.textContent??''`),/could not be opened.*retry/i,'A failed invoice PDF request leaves a clear retry message');
    assert.equal(await client.evaluate(`window.__invoiceFetchCalls[0]?.url`),'/api/invoice/booking-camera','The invoice PDF request targets the selected rental');
    assert.equal(await client.evaluate(`window.__invoiceFetchCalls[0]?.authorization`),'Bearer synthetic-admin','The invoice PDF request carries the admin session');
    await client.evaluate(`([...document.querySelectorAll('[aria-label="Selected rental document"] button')].find(button=>button.textContent.includes('Open PDF'))).click()`);await wait(150);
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
    const reviewText=await client.evaluate(`document.querySelector('[data-testid="retained-documents-page"]').textContent`);assert.match(reviewText,/Retention needs review/);assert.match(reviewText,/Review until/);assert.match(reviewText,/Retention review required/);assert.match(reviewText,/copies available until/);assert.match(reviewText,/Case dates need investigation/);assert.match(reviewText,/linked-booking-fixture/);assert.match(reviewText,/case-fixture/);assert.match(reviewText,/Missing or invalid/);assert.match(reviewText,/deleted if unresolved/);assert.doesNotMatch(reviewText,/Paused for review/);assert.doesNotMatch(reviewText,/Retention ended/,'Protected documents must not be mislabeled as expired');
    await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"] details > summary').click()`);
    assert.equal(await client.evaluate(`([...document.querySelectorAll('strong')].find(node=>node.textContent==='Case dates need investigation').closest('details')).open`),false,'Case diagnostics do not clutter the review');
    await client.evaluate(`([...document.querySelectorAll('strong')].find(node=>node.textContent==='Case dates need investigation').closest('summary')).click()`);
    await client.evaluate(`[...document.querySelectorAll('strong')].find(node=>node.textContent==='Case dates need investigation').scrollIntoView({block:'center',behavior:'instant'})`);await wait(100);
    const retentionReviewScreenshot=await client.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync('/tmp/dbc-retention-chronology-review.png',Buffer.from(retentionReviewScreenshot.data,'base64'));
    await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Open linked rental →').click()`);assert.equal(await client.evaluate(`window.__investigateRental`),'linked-booking-fixture','Review opens the actual linked case rental, not the archive source rental');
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
    for(let attempt=0;attempt<100&&!await client.evaluate(`document.body?.textContent.includes('Case closure evidence')`);attempt++)await wait(100);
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
    assert.equal(await client.evaluate(`([...document.querySelectorAll('strong')].find(node=>node.textContent==='Rental closure evidence').closest('details')).open`),false,'Individual recovery tasks start collapsed');
    await client.evaluate(`([...document.querySelectorAll('strong')].find(node=>node.textContent==='Rental closure evidence').closest('summary')).focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',text:' ',unmodifiedText:' ',windowsVirtualKeyCode:32});
    await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32});
    assert.equal(await client.evaluate(`([...document.querySelectorAll('strong')].find(node=>node.textContent==='Rental closure evidence').closest('details')).open`),true,'Recovery tasks open on request');
    assert.ok(await client.evaluate(`(()=>{const task=[...document.querySelectorAll('strong')].find(node=>node.textContent==='Rental closure evidence').closest('details');return task.querySelector('p').getBoundingClientRect().top-task.querySelector('summary').getBoundingClientRect().bottom})()`)>=6,'Focused recovery controls leave space before their explanatory text');
    const caseTask = `[...document.querySelectorAll('strong')].find(node=>node.textContent==='Case closure evidence').closest('details')`;
    const saveCase = `[...(${caseTask}).querySelectorAll('button')].find(button=>button.textContent==='Save case closure')`;
    assert.equal(await client.evaluate(`[...document.querySelectorAll('summary')].some(node=>node.textContent.includes('Case dates need investigation'))`),false,'The case evidence disclosure replaces the separate diagnostic for the same case');
    await client.evaluate(`(${caseTask}).querySelector('summary').focus()`);
    await client.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',unmodifiedText:'\r',windowsVirtualKeyCode:13});
    await client.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    assert.equal(await client.evaluate(`(${caseTask}).open`),true,'Case evidence opens with the keyboard');
    assert.deepEqual(await client.evaluate(`[...(${caseTask}).querySelectorAll('dd')].map(node=>node.textContent)`),['booking-match','case-fixture','2023-11-14 22:13:20 UTC','Missing or invalid'],'The exact case, rental and recorded dates appear with the correction fields');
    assert.ok(await client.evaluate(`(()=>{const label=(${caseTask}).querySelector('dt');return label.getBoundingClientRect().width<=5*parseFloat(getComputedStyle(label).fontSize)+1})()`),'Short labels leave room for timestamps in the case facts');
    assert.deepEqual(await client.evaluate(`[...document.querySelectorAll('[aria-label="Full verification retention history review"] button')].map(button=>button.textContent).filter(label=>label.startsWith('Save ')).sort()`),['Save case closure','Save rental closure'],'Each evidence operation has a distinct save label');
    await client.evaluate(`[...(${caseTask}).querySelectorAll('button')].find(button=>button.textContent==='Open linked rental →').click()`);
    assert.equal(await client.evaluate('window.__investigateRental'),'booking-match','Case evidence links the exact rental from the diagnostic');
    await client.evaluate(`(()=>{const label=[...document.querySelectorAll('label')].find(node=>node.textContent.includes('Rental missing a closure time'));const select=label.querySelector('select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-match');select.dispatchEvent(new Event('change',{bubbles:true}));const time=[...document.querySelectorAll('label')].find(node=>node.textContent.startsWith('Verified closure time')).querySelector('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(time,'2029-12-01T12:00');time.dispatchEvent(new Event('input',{bubbles:true}));const evidence=label.parentElement.querySelectorAll('input')[1];Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(evidence,'Rental return record verified');evidence.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(80);
    assert.equal(await client.evaluate(`([...document.querySelectorAll('label')].find(node=>node.textContent.startsWith('Verified case closure time')).querySelector('input')).value`),'','Rental evidence cannot populate the separate case closure form');
    assert.equal(await client.evaluate(`(${saveCase}).disabled`),true,'Case evidence remains required independently');
    await client.evaluate(`(()=>{const label=[...document.querySelectorAll('label')].find(node=>node.textContent.includes('Rental missing a closure time'));const select=label.querySelector('select');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);await wait(80);
    assert.deepEqual(await client.evaluate(`(()=>{const label=[...document.querySelectorAll('label')].find(node=>node.textContent.includes('Rental missing a closure time'));return [...label.parentElement.querySelectorAll('input')].map(input=>input.value);})()`),['',''],'Changing the selected rental clears its timestamp and evidence');
    await client.evaluate(`(()=>{const inputs=(${caseTask}).querySelectorAll('input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(inputs[0],'2029-12-02T12:00');inputs[0].dispatchEvent(new Event('input',{bubbles:true}));Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(inputs[1],'Case closure record verified');inputs[1].dispatchEvent(new Event('input',{bubbles:true}));(${saveCase}).click();})()`);await wait(80);
    const caseClosureCall=await client.evaluate(`window.__mutationCalls.find(call=>call.ref==='verificationRetentionReview.recordMissingCaseClosure')`);
    assert.deepEqual(caseClosureCall&&{token:caseClosureCall.args.token,archiveId:caseClosureCall.args.archiveId,generation:caseClosureCall.args.generation,caseId:caseClosureCall.args.caseId,reason:caseClosureCall.args.reason},{token:'synthetic-admin',archiveId:'archive-fixture',generation:7,caseId:'case-fixture',reason:'Case closure record verified'},'Case evidence targets the selected archive, case and scan generation');
    for(const width of [320,390,1280]){await client.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});await client.evaluate(`document.querySelector('[aria-label="Full verification retention history review"]').scrollIntoView({block:'start',behavior:'instant'})`);await wait(100);const shot=await client.cmd('Page.captureScreenshot',{format:'png'});fs.writeFileSync('/tmp/dbc-retention-closures-'+width+'.png',Buffer.from(shot.data,'base64'));}
    await client.cmd("Page.navigate", {url:`http://127.0.0.1:${server.address().port}/?credit=1`});
    for(let attempt=0;attempt<100&&!await client.evaluate(`!!document.querySelector('[data-testid="account-credit-submit"]')`);attempt++)await wait(100);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Account credit controls"] details')?.open`),false,'Credit history starts collapsed so the direct issue action stays visible');
    await client.evaluate(`document.querySelector('[aria-label="Account credit controls"] details summary').click()`);await wait(50);
    assert.equal(await client.evaluate(`document.querySelector('[aria-label="Account credit controls"] details')?.open`),true,'Credit history and receipts remain accessible');
    assert.equal(await client.evaluate(`document.body.textContent.split('Booking adjustment').length-1`),1,'An issued credit appears once, not in duplicate history panels');assert.equal(await client.evaluate(`document.querySelectorAll('[aria-label="Credit history"] article').length`),1,'The single credit ledger retains its downloadable receipt');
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
    await client.evaluate(`(()=>{const select=document.querySelector('[data-testid="admin-managed-rental-select"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(select,'booking-legacy');select.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    for(let attempt=0;attempt<100&&!await client.evaluate('!!document.querySelector("[data-testid=compact-rental-action-groups]")');attempt++)await wait(50);
    await client.evaluate(`(()=>{const rail=document.querySelector('[data-testid="admin-account-action-rail"]');if(rail)rail.scrollTop=rail.scrollHeight;const summary=document.querySelector('[data-testid="rental-action-group-payment"] summary');if(summary)summary.click()})()`);await wait(100);
    const adminRentalMobile=await client.evaluate(`(()=>{const groups=document.querySelector('[data-testid="compact-rental-action-groups"]'),box=groups?.getBoundingClientRect(),refund=document.querySelector('[data-testid="rental-action-refund"]'),tools=document.querySelector('[data-testid="owner-rental-tools"]');return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,groupWidth:box?.width??0,groupCount:groups?.querySelectorAll('details').length??0,reviewRequestCount:tools?.querySelectorAll('[data-testid="admin-review-request"]').length??0,refundVisible:!!refund&&refund.getClientRects().length>0,railText:document.querySelector('[data-testid="admin-account-action-rail"]')?.innerText.slice(-300)??null}})()`);
    fs.writeFileSync('/tmp/dbc-admin-rental-actions-mobile.png',Buffer.from((await client.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    assert(adminRentalMobile&&adminRentalMobile.scrollWidth<=adminRentalMobile.width&&adminRentalMobile.groupWidth>0&&adminRentalMobile.groupCount===3&&adminRentalMobile.refundVisible,`Compact account rental controls fit the phone viewport and expand cleanly: ${JSON.stringify(adminRentalMobile)}`);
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
    const operatorPriceControls=await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),panels=[...root.querySelectorAll('aside[aria-label="Rental price"]')],form=panels[0],button=[...(form?.querySelectorAll('button')??[])].find(node=>node.textContent==='Review price change');return{count:panels.length,dedicated:!!form?.closest('details')&&form.closest('details').querySelector('summary')?.textContent==='Rental price',nested:!!root.querySelector('[data-testid="inbox-manage-rental"] [data-testid="rental-price-adjustment-tools"]'),input:!!form?.querySelector('input[aria-label="New rental total"]'),reviewDisabled:button?.disabled??null}})()`);
    assert.deepEqual(operatorPriceControls,{count:1,dedicated:true,nested:false,input:true,reviewDisabled:true},'The real inbox keeps one dedicated guarded price panel and removes the duplicate inside rental management');
    assert.equal(await client.evaluate(`!!document.querySelector('#operator-root [aria-label="Private Gaffer assistant"]')`),true,'Private Gaffer appears for the linked admin rental');
    assert.equal(await client.evaluate(`window.__mutationCalls.some(call=>call.ref==='adminGaffer.answer')`),false,'Private Gaffer does not run without an explicit question');
    const beforePriceLookup=await client.evaluate('window.__mutationCalls.length');
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'request an additional rental payment');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
    await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-price-adjustment"]').click()`);await wait(150);
    assert.equal(await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),target=root.querySelector('[data-testid="rental-price-adjustment-tools"]');return target.open&&target.querySelector('summary')===document.activeElement&&!root.querySelector('[data-testid="inbox-manage-rental"]').open;})()`),true,'The inbox opens just the dedicated rental price disclosure');
    assert.equal(await client.evaluate(`window.__mutationCalls.slice(${beforePriceLookup}).filter(call=>call.ref!=='rentalChat.markRead').length`),0,'Opening the price form does not propose a new price or trigger a financial action');
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'extend rental');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
    await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-extension"]').click()`);await wait(150);
    assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),'rental-extension-panel','Inbox extension search opens and focuses the actual sibling extension panel');
    assert.equal(await client.evaluate(`document.querySelector('#operator-root [data-testid="rental-extension-panel"]')?.closest('details')?.open`),true,'The extension disclosure is expanded');
    await client.evaluate(`(()=>{const root=document.querySelector('#operator-root'),existing=root.querySelector('[data-testid="admin-review-request"]');if(existing)existing.removeAttribute('data-testid');const parent=root.querySelector('[data-testid="inbox-manage-rental"]');const wrapper=document.createElement('details');wrapper.innerHTML='<summary>Nested group</summary><details data-testid="admin-review-request"><summary>Review invitation</summary><button>Send invitation</button></details>';parent.appendChild(wrapper);window.__reviewShortcutClicks=0;wrapper.querySelector('button').addEventListener('click',()=>window.__reviewShortcutClicks++);})()`);
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'send review');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
    await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-review-request"]').click()`);await wait(120);
    assert.deepEqual(await client.evaluate(`(()=>{const target=document.querySelector('#operator-root [data-testid="admin-review-request"]');return{targetOpen:target.open,parentOpen:target.parentElement.open,focus:document.activeElement===target.querySelector('summary'),sent:window.__reviewShortcutClicks}})()`),{targetOpen:true,parentOpen:true,focus:true,sent:0},'Inbox search expands all nested groups and focuses the review summary without sending');
    await client.evaluate(`(()=>{const group=document.querySelector('#operator-root [data-testid="inbox-manage-rental"]');const actual=group.querySelector('[data-testid="rental-action-pickup"]');if(actual)actual.removeAttribute('data-testid');const button=document.createElement('button');button.dataset.testid='rental-action-pickup';button.textContent='Synthetic pickup';button.addEventListener('click',()=>window.__syntheticPickupClicks=(window.__syntheticPickupClicks||0)+1);group.appendChild(button);window.__syntheticPickupClicks=0;})()`);
    await client.evaluate(`(()=>{const input=document.querySelector('#operator-root [data-testid="admin-control-search"]');input.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'mark picked up');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);await wait(60);
    await client.evaluate(`document.querySelector('#operator-root [data-testid="admin-control-record-pickup"]').click()`);await wait(120);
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
    console.log("PASS AccountAdmin and renter conversation UI: synthetic listing images, responsive chat, admin controls, and chat-only error recovery.");
  } finally {
    if (client) { client.close(); try { await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`); } catch {} }
    if (chrome && chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await exited; }
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await wait(300); await fs.promises.rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
