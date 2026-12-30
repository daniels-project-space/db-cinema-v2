const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const esbuild = require("esbuild");
const postcss = require("postcss");
const tailwindcss = require("@tailwindcss/postcss");

const root = path.resolve(__dirname, "..");
const entry = path.join(root, "src/components/admin/RentalInbox.tsx");
const membershipBrowser = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", membershipBrowser.slice(0, membershipBrowser.indexOf("const { ConvexHttpClient }")) + ";return connect;")(require);
const wait = delay => new Promise(resolve => setTimeout(resolve, delay));
let gmailReadinessFixture = false;
let gmailReceiverFixture = false;
let gmailReadinessMissing = false;

// Every renter/email below is a synthetic browser fixture. This test never
// connects to Convex, Gmail, Didit, Stripe, or a real conversation.
const fixtureModule = `
import React from "react";
const now = Date.UTC(2026, 11, 13, 12);
const email = {_id:"fixture-email-1",name:"Riley Chen",email:"riley@example.invalid",subject:"Pickup time question",lastText:"Can I collect the kit at 10?",lastAt:now-60000,updatedAt:now-60000,unreadOwner:1,status:"open",accountId:"fixture-account-1"};
const directRentalEmail = {_id:"fixture-email-rental-1",name:"Jordan Blake",email:"jordan@example.invalid",subject:"DB Cinema Rentals · DBC-BOOKING-1",lastText:"Your pickup details. Copy to riley@example.invalid.",lastAt:now,updatedAt:now,unreadOwner:2,status:"open",accountId:"fixture-account-2",bookingId:"fixture-booking-1",rentalConversation:{accountId:"fixture-account-2",bookingId:"fixture-booking-1"}};
const emailData = {authorized:true,unread:1,replyConfigured:true,replySetupStatus:"ready",outboundSenderAddress:null,outboundTransport:null,replyToAddress:"info@dbcinemarentals.com",inboundForwardingAddress:null};
const rental = {_id:"fixture-booking-1",name:"Jordan Blake",guestEmail:"old-checkout@example.invalid",verifiedRenterEmail:"jordan@example.invalid",accountId:"fixture-account-2",items:[{title:"Sony FX3 camera",qty:1}],lastMessage:"Can you confirm the pickup time?",unreadOwner:2,updatedAt:now,status:"confirmed",start:now,end:now+86400000,total:20000};
const support = {_id:"fixture-account-support",name:"Riley Chen",guestEmail:"riley@example.invalid",accountId:"fixture-account-support",items:[],lastMessage:"Can I collect the kit at 10?",unreadOwner:1,updatedAt:now-30000,status:"support",start:0,end:0,total:0};
const message = {_id:"fixture-message-1",direction:"in",text:"Can I collect the kit at 10?\u005cn"+ "LongKitReference".repeat(18),at:now-60000,state:"received",subject:"Pickup time question"};
const outboundEmailFixture = [
  {_id:"fixture-email-failed",direction:"out",text:"Could not send this reply.",at:1e20,state:"failed"},
  {_id:"fixture-email-sent",direction:"out",text:"Reply accepted by Gmail.",at:now,state:"sent",transport:"gmail",providerThreadId:"gmail-fixture-thread"},
  {_id:"fixture-email-review",direction:"in",text:"Please can I speak to a person?",at:now,state:"handoff"},
];
const refundAlert = {_id:"fixture-refund-alert",kind:"checkout_failure",title:"Unmatched Stripe refund",body:"Refund re_fixture · Payment pi_fixture"};
const guestClaimAlert = {_id:"fixture-guest-claim",kind:"verification_failure",title:"Guest rentals need linking",body:"Retry from the customer profile.",accountId:"fixture-account-1",renterName:"Jordan",accountControlTarget:{accountId:"fixture-account-1",email:"jordan@example.invalid",controlId:"guest-rental-linking"}};
const diditReviewAlert = {_id:"fixture-didit-review",kind:"verification_failure",title:"Didit review needed",body:"Review the provider case.",accountId:"fixture-account-2",bookingId:"fixture-booking-1",renterName:"Jordan",accountControlTarget:{accountId:"fixture-account-2",email:"jordan@example.invalid",bookingId:"fixture-booking-1",controlId:"verification"}};
const depositReviewAlert = {_id:"fixture-deposit-review",kind:"deposit_refund_failure",title:"Deposit refund needs attention",body:"Review the refund in Stripe.",bookingId:"fixture-booking-2",renterName:"Jordan",rentalControlTarget:{bookingId:"fixture-booking-2",action:"deposit-refund-status"}};
const capturedReviewAlert = {_id:"fixture-captured-review",kind:"deposit_refund_failure",title:"Captured card refund failed",body:"Review the captured payment.",bookingId:"fixture-booking-3",renterName:"Jordan",rentalControlTarget:{bookingId:"fixture-booking-3",action:"captured-refund-status"}};
const managerSyncAlert = {_id:"fixture-manager-sync",kind:"checkout_failure",title:"Rental Manager sync needs attention",body:"Review the current sync.",bookingId:"fixture-booking-4",renterName:"Jordan",rentalControlTarget:{bookingId:"fixture-booking-4",action:"manager-sync"}};
const paidStockAlert = {_id:"fixture-paid-stock",kind:"checkout_failure",title:"Paid rental needs stock review",body:"Review the current reservation.",bookingId:"fixture-booking-5",renterName:"Jordan",rentalControlTarget:{bookingId:"fixture-booking-5",action:"stock-review"}};
const resolvedAlert = {_id:"fixture-gaffer-resolved",kind:"gaffer_handled",title:"Gaffer answered",body:"Gaffer replied to a renter.",bookingId:"fixture-booking-1",renterName:"Jordan",conversationSummary:{question:"Can I collect the kit at 10?",answer:"Yes. Collection is scheduled for 10:00."}};
const requestAlert = {_id:"fixture-request-review",kind:"renter_message",title:"Rental request · Time change",body:"Return requested at 18:00 London time.",bookingId:"fixture-booking-1",renterName:"Jordan",requestMessageId:"fixture-timing-request-message"};
const routineAlert = {...requestAlert,_id:"fixture-routine-reply",title:"New rental message",requestMessageId:undefined};
const emailAlert = {_id:"fixture-email-alert",kind:"email_failure",title:"Email needs checking",body:"Check the affected email.",emailThreadId:"fixture-email-1",eventKey:"owner-email-delivery-failed:fixture-older-alert-message"};
const api = new Proxy({}, {get:(_target,area)=>new Proxy({}, {get:(_nested,name)=>String(area)+"."+String(name)})});
const emptyPage = {results:[],status:"Exhausted",loadMore:()=>{}};
export function useQuery(query, args) {
  if ((query === "rentalChat.getConversation" || query === "rentalChat.getGeneralConversation") && args !== "skip") {
    if (window.__rentalReadError === (args.bookingId ?? args.accountId)) throw Error("Synthetic rental conversation error");
    return query === "rentalChat.getConversation" ? rental : support;
  }
  if (query === "emailInbox.adminThread" && args !== "skip") {
    if (args.historyCursor && window.__previousEmailPageStalled) return new Promise(resolve => { window.__finishPreviousEmailPage = () => resolve(emailThreadData(args)); });
    if (window.__threadReadError === args.threadId) throw Error("Synthetic thread read error");
    return emailThreadData(args);
  }
  if (query === "adminNotifications.priorityUnread") {
    if(window.__reviewReadFails && !args?.readAttempt) throw Error("Synthetic review queue read failure");
    return window.__showGuestClaimAlert ? [guestClaimAlert,diditReviewAlert,depositReviewAlert,capturedReviewAlert,managerSyncAlert,paidStockAlert] : window.__showRefundAlert ? [refundAlert] : window.__showRequestReviewAlert ? [requestAlert,routineAlert] : window.__showResolvedAlert ? [window.__missingAlertName ? {...resolvedAlert,renterName:undefined} : resolvedAlert] : window.__emailReviewAlert ? [emailAlert] : [];
  }
  if (query === "restrictedIdentityAlerts.attention" || query === "restrictedIdentityAlerts.recheckAttention") return [];
  if (query === "gmailConnection.inboundTriage") {
    if (window.__failInboundTriage || (args.cursor && window.__failLaterTriage)) throw Error("Synthetic Gmail incoming triage error");
    if (args.cursor && window.__stallLaterTriage) {
      window.__triageReadAttempts ??= [];
      window.__triageReadAttempts.push({cursor:args.cursor,attempt:args.readAttempt ?? 0});
      if ((args.readAttempt ?? 0) <= window.__stallLaterTriage) return undefined;
    }
    return {authorized:true,mailbox:"info@dbcinemarentals.com",items:window.__showGmailTriage&&(!window.__emptyTriagePage||args.cursor)?[{messageId:"fixture-mail",threadId:"fixture-thread",reason:"invalid_sender",createdAt:now}]:[],nextCursor:window.__emptyTriagePage&&!args.cursor?"fixture-older":undefined};
  }
  if (query === "gmailConnection.sentTriage") {
    if (window.__stallSentTriage && !args.readAttempt) return undefined;
    return {authorized:true,mailbox:"info@dbcinemarentals.com",items:[]};
  }
  return undefined;
}
function emailThreadData(args) {
  const original = args.threadId===directRentalEmail._id ? directRentalEmail : email;
  const thread = window.__longEmailDetails ? {
    ...original,
    subject: "Pickup time question — " + "Long production reference ".repeat(18),
    name: "Riley Chen " + "Production ".repeat(12),
    email: "riley+" + "long-reference".repeat(4) + "@example.invalid",
  } : original;
  if (args.historyCursor) return {authorized:true,thread,messages:[{...message,_id:"fixture-earlier-email",text:"An earlier email",at:now-100}],historyCursor:null};
  if (window.__longEmailThread && thread === email) {
    const messages = Array.from({length:28}, (_, i) => ({...message,_id:"long-thread-"+i,text:"Thread message "+(i+1),at:now+i}));
    if (window.__newEmailInThread) messages.push({...message,_id:"long-thread-new",text:"A new email just arrived",at:now+28});
    return {authorized:true,replyConfigured:true,replySetupStatus:"ready",thread,messages,rentalConversation:null,historyCursor:"fixture-earlier-email-page"};
  }
  if (window.__replyStatusRecheck && args.readAttempt) window.__replyCheckArgs=args;
  return {authorized:true,replyConfigured:true,replySetupStatus:"ready",thread,messages:window.__emailStatusFixture?[message,...outboundEmailFixture]:[message],highlightedMessage:args.highlightMessageId==='fixture-older-alert-message'&&!window.__missingAlertMessage ? {...message,_id:'fixture-older-alert-message',direction:'out',text:'Original reply that bounced',state:'sent',at:10}:null,rentalConversation:thread.rentalConversation??null,rentalNavigation:thread.rentalConversation??null,replyDeliveryStatus:window.__replyStatusRecheck&&(!args.readAttempt||window.__keepReplyPaused)?"uncertain":null};
}
const convex = { query: async (ref, args) => useQuery(ref, args) };
export function useConvex() { return convex; }
export function useOptionalConvexQuery(query, args) {
  if (["gmailConnection.inboundTriage", "gmailConnection.sentTriage", "adminNotifications.priorityUnread",
    "restrictedIdentityAlerts.attention", "restrictedIdentityAlerts.recheckAttention"].includes(query) && args !== "skip") {
    try { return {data:useQuery(query,args),failed:false}; }
    catch { return {data:undefined,failed:true}; }
  }
  if ((query === "rentalChat.getConversation" || query === "rentalChat.getGeneralConversation") && args !== "skip") return window.__rentalReadError === (args.bookingId ?? args.accountId)
    ? {data:undefined,failed:true} : {data:query === "rentalChat.getConversation" ? rental : support,failed:false};
  if (query === "emailInbox.adminThread" && args !== "skip") {
    if (window.__stallReplyCheck && args.readAttempt) return {data:undefined,failed:false};
    if (window.__threadReadStalled === args.threadId) {
      window.__stalledThreadAttempt ??= args.readAttempt ?? 0;
      if (window.__stalledThreadAttempt === (args.readAttempt ?? 0)) return {data:undefined,failed:false};
    }
    return window.__threadReadError === args.threadId ? {data:undefined,failed:true} : {data:emailThreadData(args),failed:false};
  }
  if (query === "emailInbox.adminRentalEmailThread" && args !== "skip") return window.__rentalEmailLookupError ? {data:undefined,failed:true} : {data:!window.__missingRentalEmail && args.bookingId === directRentalEmail.bookingId && args.email === directRentalEmail.email ? directRentalEmail : null,failed:false};
  if (query === "emailInbox.adminInboxStatus") return window.__failEmailSummary ? {data:undefined,failed:true} : {data:emailData,failed:false};
  if (query === "gmailConnection.status" && args !== "skip") {
    if (window.__stallGmailStatus) {
      window.__gmailStatusAttempt = args.readAttempt ?? 0;
      if (window.__gmailStatusAttempt <= window.__stallGmailStatus) return {data:undefined,failed:false};
    }
    return {data:{authorized:true,connected:!window.__gmailDisconnected,email:"info@dbcinemarentals.com",inboundSyncConfigured:!window.__gmailInboundDisabled,inboundWorkerConfigured:!window.__gmailWorkerMissing,senderAliasVerified:true,oauthConfigured:true,lastSyncAt:123,lastCompletedInboundSyncAt:window.__gmailVerifiedSyncAt,outboundConfigured:!window.__gmailOutboundDisabled,gmailSendReady:!window.__gmailOutboundDisabled&&!window.__gmailOutboundMissing,...(window.__gmailSyncError?{lastSyncError:window.__gmailSyncError}:{})},failed:false};
  }
  if (query === "rentalChat.unreadBreakdown") return {data:{rentals:2,general:1},failed:false};
  return {data:undefined,failed:false};
}
export function usePaginatedQuery(query, args) {
  if (query === "rentalChat.searchOwnerMessageHistory" && args !== "skip") {
    if (window.__failHistorySearch) throw Error("Synthetic message history search error");
    return {results:[{id:"fixture-history-hit",accountId:"fixture-account-2",bookingId:"fixture-booking-1",name:"Jordan Blake",snippet:"Confirmed for your shoot",at:now}],status:"Exhausted",loadMore:()=>{}};
  }
  if (query === "emailInbox.adminInboxPage") return window.__loadEmailPage ? {results:[],status:"LoadingFirstPage",loadMore:()=>{}} : {results:args.email ? [email,directRentalEmail].filter(thread=>thread.email===args.email) : window.__revealDirectEmail?[email,directRentalEmail]:[email],status:"Exhausted",loadMore:()=>{}};
  if (query === "rentalChat.adminPage") return {results:[rental],status:"Exhausted",loadMore:()=>{}};
  if (query === "rentalChat.generalOwnerPage") return {results:[support],status:window.__olderSupportChats?"CanLoadMore":"Exhausted",loadMore:()=>{(window.__loadedSupportPages??=[]).push("older")}};
  return emptyPage;
}
export function usePaginatedQuery_experimental({query,args}) {
  try {
    const page=usePaginatedQuery(query,args);
    const loading=page.status==="LoadingFirstPage"||page.status==="LoadingMore";
    return {data:page.results,status:loading?"pending":"success",canLoadMore:page.status==="CanLoadMore",loadMore:page.loadMore};
  } catch(error) {
    return {data:[],status:"error",canLoadMore:false,loadMore:()=>{},error};
  }
}
export function useMutation(query){return React.useCallback(async(args)=>{(window.__mutationCalls??=[]).push({ref:String(query),args});if(query==="adminNotifications.acknowledge"&&window.__stallAlertAck===args.id)return new Promise(resolve=>{window.__finishStalledAlertAck=resolve});if(query==="adminNotifications.acknowledge"&&window.__failedAck===args.id)throw Error("Synthetic alert acknowledgement failure");if(query==="emailInbox.markRead"&&window.__stalledEmailMarkRead===args.threadId)return new Promise(resolve=>{window.__finishEmailRead=()=>resolve({ok:true,stale:true})});return {ok:true,stale:false}},[query])}
export function useAction(query){return async(args)=>query==="emailInbox.sendOwnerReply"?new Promise(resolve=>(window.__emailReplies??=[]).push({args,resolve})):({ok:true,alreadySent:false,query})}
export { api };
export const formatGbp = value => "£"+(Number(value||0)/100).toFixed(2);
export const CONTACT_EMAIL = "info@dbcinemarentals.com";
export const emailDeliveryStatusLabel = value => String(value||"Status unavailable");
export const RentalKit = () => null;
export const CompactRentalImages = () => null;
export const RentalOrderTools = ({bookingId,equipmentEnquiry,compactControls,showPriceTools}) => <div data-testid="owner-rental-tools" data-active-control={equipmentEnquiry ? "rental-action-add-item" : undefined}>
  {equipmentEnquiry && <p data-testid="fixture-requested-gear">{bookingId} · {equipmentEnquiry.messageId}</p>}
  <button type="button" data-testid="rental-action-return" disabled={Boolean(equipmentEnquiry)} onClick={event=>{window.__returnDraft=event.currentTarget.dataset.returnDraft||null}}>Mark returned</button>
  <button type="button" data-testid="rental-action-late-offer" onClick={event=>{window.__lateDraft=event.currentTarget.dataset.lateOfferDraft||null}}>Late offer</button>
  <button type="button" data-testid="rental-action-cancel" onClick={event=>{window.__cancellationDraft=event.currentTarget.dataset.cancellationDraft||null}}>Cancel rental</button>
  <details data-testid="rental-swap-panel" ref={node=>{if(node&&!node.dataset.fixtureListener){node.dataset.fixtureListener="1";node.addEventListener("admin-gaffer-removal-draft",event=>{window.__removalDraft=event.detail})}}}><summary>Change equipment</summary></details>
  {compactControls && <details data-testid="rental-action-group-payment"><summary>Adjust rental payment</summary>
    {showPriceTools && <details data-testid="rental-price-adjustment-tools"><summary>Change rental total</summary><input aria-label="New rental total" /></details>}
  </details>}
</div>;
export const RestrictedIdentityAlertFailures = () => null;
export const OrphanPriceRefunds = ({focus}) => focus ? React.createElement("section", {"data-testid":"mock-refund-destination"}, focus.refundId + " " + focus.paymentIntentId) : null;
export const PossibleRestrictedIdentityMatch = () => null;
export const AccountDocuments = () => <div data-testid="embedded-verification-archive">Private account archive</div>;
export const AccountControlSearch = ({notice}) => notice ? <p role="status">{notice}</p> : null;
export const accountControls = [{id:"add-item",section:"rentals",view:"actions",selector:"rental-action-add-item"},{id:"documents",section:"documents"}];
export { findRentalControlTarget, focusOpenedRentalControl, openRentalAdditionDraft, openRentalLateOfferDraft, openRentalRemovalDraft, openRentalCancellationDraft, openRentalReturnDraft, openRentalRefundDraft, unavailableRentalControlMessage } from "./src/components/admin/accountControlSearch";
export const AdminGaffer = ({onOpenControl}) => <><button type="button" data-testid="mock-gaffer-draft-late" onClick={()=>onOpenControl({id:"late",section:"rentals",view:"actions",selector:"rental-action-late-offer",lateOfferDraft:{days:2,returnDate:"2030-01-03",returnTime:"10:00"}})}>Draft late</button><button type="button" data-testid="mock-gaffer-draft-cancel" onClick={()=>onOpenControl({id:"cancel",section:"rentals",view:"actions",selector:"rental-action-cancel",cancellationDraft:{choice:"refund",reason:"Customer requested"}})}>Draft cancel</button><button type="button" data-testid="mock-gaffer-draft-removal" onClick={()=>onOpenControl({id:"swap",section:"rentals",view:"actions",selector:"rental-swap-panel",removalDraft:{index:0,identity:"fixture-camera",title:"Camera"}})}>Draft removal</button><button type="button" data-testid="mock-gaffer-open-credit" onClick={()=>onOpenControl({id:"credits",section:"billing",view:"credits"})}>Open account credit</button><button type="button" data-testid="mock-gaffer-open-extension" onClick={()=>onOpenControl({id:"extension",section:"rentals",view:"actions",selector:"rental-extension-panel",focusOnly:true})}>Open extension requests</button><button type="button" data-testid="mock-gaffer-draft-return" onClick={()=>onOpenControl({id:"return",section:"rentals",view:"actions",selector:"rental-action-return",returnDraft:{sendReviewRequest:false}})}>Draft return</button><button type="button" data-testid="mock-gaffer-open-return" onClick={()=>onOpenControl({id:"return",section:"rentals",view:"actions",selector:"rental-action-return"})}>Open return form</button><button type="button" data-testid="mock-gaffer-open-missing" onClick={()=>onOpenControl({id:"pickup-correction",label:"Pickup correction",section:"rentals",view:"actions",selector:"rental-action-pickup-correction"})}>Open pickup correction</button><button type="button" data-testid="mock-gaffer-open-rental-price" onClick={()=>onOpenControl({id:"price-adjustment",label:"Change rental total",section:"rentals",view:"actions",selector:"rental-price-adjustment-tools",focusOnly:true})}>Open rental price</button></>;
export const AdminDroneLicence = () => null;
export function RentalConversation(props) {
  const [toolsOpen,setToolsOpen]=React.useState(false);
  if (!props.onOpenRentalEmailThread) return null;
  return <>
    {props.historyTarget && <span data-testid="mock-request-history-target">{props.historyTarget.id}</span>}
    <button type="button" data-testid="mock-open-rental-email" onClick={()=>{window.__revealDirectEmail=innerWidth!==390;props.onOpenRentalEmailThread("jordan@example.invalid", String(props.bookingId));}}>Open matching email thread</button>
    <button type="button" data-testid="mock-review-equipment" onClick={()=>props.onReviewEquipmentEnquiry("fixture-gear-enquiry")}>Review requested gear</button>
    <button type="button" aria-controls="fixture-rental-tools" onClick={()=>setToolsOpen(true)}>Rental controls</button>
    <div id="fixture-rental-tools" aria-label="Rental management controls" aria-hidden={!toolsOpen} hidden={!toolsOpen}>{props.tools}{props.showSeparateAdminPriceTools !== false && <details data-testid="rental-price-adjustment-tools"><summary>Rental price</summary></details>}<details><summary>Extension requests</summary><section tabIndex={-1} data-testid="rental-extension-panel">Review requested rental extension</section></details></div>
  </>;
}
export const createClientRequestId = () => crypto.randomUUID();
export const ADMIN_NOTIFICATION_CATEGORIES = ["Messages","Verification","Bookings & payments"];
export { isReviewQueueAlert, returnRefundAlertTarget, emailAlertMessageId } from "./shared/adminNotificationPresentation.ts";
export function categoryAlertGroups(values,category){return values.filter(alert=>category===(["gaffer_handled","renter_message"].includes(alert.kind)?"Messages":"Bookings & payments")).map(alert=>({alert,ids:window.__groupAlert && alert._id===resolvedAlert._id?[alert._id,"fixture-related-alert"]:[alert._id]}))}
export function emailAlertReadiness(pending,emailStage,selectedThreadId,result){if(!emailStage||selectedThreadId!==pending.threadId)return "cancelled";if(result===undefined)return "waiting";if(!result.authorized||!result.thread)return "unavailable";return result.thread._id===pending.threadId?"ready":"waiting";}
export function hideIdentityFailureDuplicates(values){return values}
export function unmatchedRefundAlertTarget(alert){return alert._id===refundAlert._id ? {refundId:"re_fixture",paymentIntentId:"pi_fixture"} : null}
export function visibleAdminAlertCount(values){return values.length}
export function rmv2SyncIncidentGroup(){return null}
export function isAggregateCheckoutFailure(){return false}
export function rentalStageLabel(value){return String(value&&typeof value==="object"?(value.status??"Rental"):(value||"Rental"))}
export function rentalHandoverLabel(){return "Trafalgar Square"}
export function rentalTitle(value){return String(value||"Rental")}
export function rentalDate(){return "13–14 Dec 2026"}
export const RENTAL_STAGES = [];
export const RENTAL_STAGE_LABELS = {};
`;

const mocks = {
  name: "admin-inbox-browser-fixtures",
  setup(build) {
    build.onResolve({ filter: /^@\/lib\/withActionDeadline$/ }, () => ({ path: path.join(root, "src/lib/withActionDeadline.ts") }));
    build.onResolve({ filter: /^@\/lib\/useChatReadTimeout$/ }, () => ({ path: path.join(root, "src/lib/useChatReadTimeout.ts") }));
    build.onResolve({ filter: /^@\/lib\/usePageVisible$/ }, () => ({ path: path.join(root, "src/lib/usePageVisible.ts") }));
    build.onResolve({ filter: /^@\/lib\/useChatVisualViewport$/ }, () => ({ path: path.join(root, "src/lib/useChatVisualViewport.ts") }));
    build.onResolve({ filter: /^\.\/src\/components\/admin\/accountControlSearch$/ }, () => ({ path: path.join(root, "src/components/admin/accountControlSearch.ts") }));
    build.onResolve({ filter: /^\.\/accountControlSearch$/ }, () => ({ path: path.join(root, "src/components/admin/accountControlSearch.ts") }));
    build.onResolve({ filter: /^\.\/rentalWindow$/ }, () => ({ path: path.join(root, "shared/rentalWindow.ts") }));
    build.onResolve({ filter: /^\.\.\/\.\.\/\.\.\/shared\/adminGaffer(?:Addition|LateOffer|Removal|Return|Cancellation)Draft$/ }, args => ({ path: path.join(root, "shared", path.basename(args.path) + ".ts") }));
    build.onResolve({ filter: /^\.\.\/\.\.\/\.\.\/shared\/adminGafferRefundDraft$/ }, () => ({ path: path.join(root, "shared/adminGafferRefundDraft.ts") }));
    build.onResolve({ filter: /^\.\/shared\/adminNotificationPresentation\.ts$/ }, () => ({ path: path.join(root, "shared/adminNotificationPresentation.ts") }));
    build.onResolve({ filter: /.*/ }, args => {
      if (path.isAbsolute(args.path) || args.importer.includes(`${path.sep}node_modules${path.sep}`) || args.path.startsWith("react") || args.path.endsWith(".module.css") || args.path.endsWith("/ownerConversationRoute")) return null;
      return { path: args.path, namespace: "inbox-fixture" };
    });
    build.onLoad({ filter: /.*/, namespace: "inbox-fixture" }, () => ({ contents: fixtureModule, loader: "tsx", resolveDir: root }));
  },
};

(async () => {
  const mountedBundle = await esbuild.build({
    stdin: { contents: `import React from "react"; import {createRoot} from "react-dom/client"; import {RentalInbox} from "${entry}"; import {parseOwnerConversationUrl} from "./shared/ownerConversationRoute"; const root=createRoot(document.getElementById("root"));window.openAccountRentalEmail=(token="synthetic-admin-token")=>root.render(React.createElement(RentalInbox,{token,focusEmail:"jordan@example.invalid",focusEmailBookingId:"fixture-booking-1",focusEmailRevision:1}));const route=parseOwnerConversationUrl(location.href,location.origin);root.render(React.createElement(RentalInbox,{token:"synthetic-admin-token",focusBookingId:route?.bookingId,focusRequestMessageId:route?.requestMessageId,focusAccountId:route?.accountId,focusEmailThreadId:route?.emailThreadId,focusEmailMessageId:route?.emailMessageId,initiallyOpenReviewQueue:new URLSearchParams(location.search).has("review"),onOpenAccountControl:target=>window.__accountControl=target,onOpenRentalControl:target=>window.__rentalControl=target}));`, resolveDir: root, loader: "tsx" },
    bundle: true, write: false, outdir: path.join(os.tmpdir(), "dbc-inbox-responsive-mount"), platform: "browser", format: "iife", jsx: "automatic", loader: { ".module.css": "local-css" }, plugins: [mocks],
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const renderedJs = mountedBundle.outputFiles.find(file => file.path.endsWith(".js"))?.text;
  const renderedCss = mountedBundle.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "";
  const globalCssSource = fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8");
  const globalCss = (await postcss([tailwindcss()]).process(globalCssSource, { from: path.join(root, "src/app/globals.css") })).css;
  assert(renderedJs, "esbuild produced a browser bundle that mounts the actual RentalInbox component");
  assert(renderedCss.length > 1000, "the actual inbox CSS module was bundled");
  const shellCss = `
    *{box-sizing:border-box}html,body{width:100%;height:100%;margin:0;background:#111;color:#eee;font:14px Arial,sans-serif}#root{height:100%;min-width:0}
    button,input,textarea,select{font:inherit;color:inherit}button{cursor:pointer}
    .site-head{position:fixed;z-index:5;inset:0 0 auto;height:61px;background:#080809;border-bottom:1px solid #ffffff18;padding:20px}.app{height:100%;padding-top:61px}.nav-rail{position:fixed;top:61px;bottom:0;left:0;width:236px;background:#101213;border-right:1px solid #ffffff12;padding:18px 10px}.nav-rail nav{display:grid;gap:6px}.nav-rail a{padding:10px 12px;border-radius:8px;color:#b9b9b4;text-decoration:none}.nav-rail a[aria-current=page]{background:#d7b49b22;color:#f1ddc6}.app-main{height:calc(100dvh - 61px);margin-left:236px;min-width:0}
    @media(max-width:1023px){.nav-rail{display:none}.app-main{margin-left:0}}
  `;
  const page = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${globalCss}</style><style>${shellCss}</style><style>${renderedCss}</style></head><body><header class="site-head">DB CINEMA / Management / Messages</header><div class="app"><aside class="nav-rail"><nav aria-label="Management navigation"><a href="#dashboard">Dashboard</a><a href="#rentals">Rentals</a><a href="#equipment">Equipment</a><a href="#customers">Customers</a><a href="#messages" aria-current="page">Messages</a></nav></aside><main id="root" class="app-main" data-management-screen="messages"></main></div><script>window.__scriptError=null;window.onerror=(message,source,line,column,error)=>{window.__scriptError=String(message)+" @ "+line+":"+column+" "+error?.stack}</script><script src="/bundle.js"></script></body></html>`;
  const server = http.createServer((request, response) => {
    const pathname = new URL(request.url, "http://localhost").pathname;
    if (pathname === "/api/admin/gmail/readiness") {
      if (gmailReadinessMissing) { response.writeHead(404, { "Content-Type": "text/html" }); response.end("<h1>Not found</h1>"); return; }
      response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      response.end(JSON.stringify({ ready: gmailReadinessFixture, inboundReceiverConfigured: gmailReceiverFixture }));
      return;
    }
    if (pathname === "/bundle.js") { response.writeHead(200, { "Content-Type": "text/javascript" }); response.end(renderedJs); return; }
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }); response.end(page);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "dbc-admin-inbox-react-"));
  const chrome = (global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  let client;
  try {
    let port;
    for (let attempt = 0; attempt < 100; attempt++) { try { port = global.__dbcLaunch0.port; break; } catch { await wait(100); } }
    assert(port, "Headless browser started");
    process.env.DBC_CDP_URL = `http://127.0.0.1:${port}`;
    client = await connect();
    await client.cmd("Page.enable");
    await client.cmd("Runtime.enable");
    const reviewDialog = 'dialog[data-testid="admin-review-queue-dialog"]:modal';
    const reviewDialogOpen = `!!document.querySelector(${JSON.stringify(reviewDialog)})`;
    const pressReviewEscape = async () => {
      await client.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await client.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      for (let attempt = 0; attempt < 30 && await client.evaluate(reviewDialogOpen); attempt++) await wait(30);
    };
    const keyboardOnly = process.env.DBC_ADMIN_INBOX_KEYBOARD_ONLY === "1";
    if (keyboardOnly) await client.cmd("Page.addScriptToEvaluateOnNewDocument",{source:`
      const viewport=new EventTarget();
      Object.assign(viewport,{height:844,offsetTop:0,scale:1});
      Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport});
    `});
    await client.cmd("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
    for (let attempt = 0; attempt < 80 && !await client.evaluate("!!document.querySelector('[aria-label=\"Message channels\"]')"); attempt++) await wait(100);
    const mounted = await client.evaluate("({found:!!document.querySelector('[aria-label=\"Message channels\"]'),body:document.body.innerText.slice(0,1200),root:document.getElementById('root')?.innerHTML.slice(0,500),error:window.__scriptError,resources:performance.getEntriesByType('resource').map(e=>e.name).filter(x=>x.includes('bundle'))})");
    assert(mounted.found, `actual RentalInbox mounted in the browser: ${JSON.stringify(mounted)}`);
    if (process.env.DBC_ADMIN_REVIEW_RECOVERY_FOCUS_ONLY === "1") {
      for (const [width,height] of [[320,420],[390,680],[768,760]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<768});
        for(const alerts of [false,true]) {
          await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?review-recovery=${width}-${alerts}`});
          const queue='[aria-label="Open review queue"]';
          const dialog='[data-testid="admin-review-queue-dialog"]';
          const retry=`[...document.querySelectorAll('${dialog} button')].find(item=>item.textContent==='Retry review items')`;
          const destination=alerts ? `${dialog} [aria-label="Messages"] button` : `${dialog} [tabindex="-1"][role="status"]`;
          for(let i=0;i<80&&!await client.evaluate(`location.search.includes('=${width}-${alerts}')&&!!document.querySelector(${JSON.stringify(queue)})`);i++)await wait(30);
          await client.evaluate(`{window.__reviewReadFails=true;document.querySelector(${JSON.stringify(queue)}).click()}`);
          for(let i=0;i<80&&!await client.evaluate(`!!(${retry})`);i++)await wait(30);
          await client.evaluate(`{window.__showResolvedAlert=${alerts};(${retry}).focus()}`);
          await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
          await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
          await wait(100);
          const state=await client.evaluate(`({focused:document.activeElement?.matches(${JSON.stringify(destination)}),inside:!!document.activeElement?.closest(${JSON.stringify(dialog)}),active:document.activeElement?.tagName})`);
          fs.writeFileSync(`/tmp/dbc-admin-review-read-${alerts?"items":"empty"}-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
          assert.deepEqual(state,{focused:true,inside:true,active:alerts?"BUTTON":"P"},`Retry moves keyboard focus to the ${alerts?"first recovered review item":"empty status"} at ${width}px`);
        }
      }
      console.log("PASS review item read recovery keeps keyboard focus inside the queue.");
      return;
    }
    if (process.env.DBC_ADMIN_REVIEW_ACK_FOCUS_ONLY === "1") {
      for (const [width,height] of [[320,420],[390,680],[768,760]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<768});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?review-ack=${width}`});
        const queue='[aria-label="Open review queue"]';
        const alert='[aria-label="Open alert and mark as read: Gaffer answered for Jordan"]';
        const retry='[data-testid="alert-open-status"] button';
        for(let i=0;i<80&&!await client.evaluate(`location.search.includes('=${width}')&&!!document.querySelector(${JSON.stringify(queue)})`);i++)await wait(30);
        await client.evaluate(`{window.__showResolvedAlert=true;window.__failedAck='fixture-gaffer-resolved';document.querySelector(${JSON.stringify(queue)}).click()}`);
        await client.evaluate(`document.querySelector(${JSON.stringify(alert)}).click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector(${JSON.stringify(retry)})`);i++)await wait(30);
        await client.evaluate(`{window.__failedAck=null;document.querySelector(${JSON.stringify(retry)}).focus()}`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        await wait(100);
        const result=await client.evaluate(`({focus:document.activeElement?.dataset.testid??document.activeElement?.tagName,cleared:!document.querySelector('[data-testid="alert-open-status"]'),acks:window.__mutationCalls.filter(call=>call.ref==='adminNotifications.acknowledge').map(call=>call.args.id)})`);
        fs.writeFileSync(`/tmp/dbc-admin-review-ack-focus-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert.deepEqual(result,{focus:"admin-inbox-conversation-pane",cleared:true,acks:["fixture-gaffer-resolved","fixture-gaffer-resolved"]},`Review recovery updates only the selected alert and sends focus back into the reader at ${width}px`);
      }
      console.log("PASS review alert retry preserves conversation keyboard focus.");
      return;
    }
    if (process.env.DBC_ADMIN_INBOX_HISTORY_FOCUS_ONLY === "1") {
      for (const [width, height] of [[320,420],[390,844],[1280,720]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<768});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});
        const search = `document.querySelector('[aria-label="Search rental conversations"]')`;
        const result = `document.querySelector('[aria-label="Website message history results"] button')`;
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!(${search})`);attempt++)await wait(40);
        await client.evaluate(`{const input=${search};Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Jordan');input.dispatchEvent(new Event('input',{bubbles:true}));}`);
        for(let attempt=0;attempt<80&&!await client.evaluate(`!!(${result})`);attempt++)await wait(40);
        await client.evaluate(`(${result}).focus()`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        await wait(100);
        const opened = await client.evaluate(`({
          target:document.querySelector('[data-testid="mock-request-history-target"]')?.innerText,
          focus:document.activeElement?.dataset.testid??document.activeElement?.tagName,
          documentWidth:document.documentElement.scrollWidth,
        })`);
        fs.writeFileSync(`/tmp/dbc-admin-inbox-history-focus-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert.deepEqual(opened,{target:"fixture-history-hit",focus:"admin-inbox-conversation-pane",documentWidth:width},`Search opens the exact message and moves focus into the reader at ${width}px`);
      }
      console.log("PASS inbox message history opens the exact message and focuses the reader at 320px, 390px and 1280px.");
      return;
    }
    if (process.env.DBC_ADMIN_INBOX_RETRY_FOCUS_ONLY === "1") {
      for (const [width, height] of [[320,420],[390,844],[768,640]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<768});
        for (const [channel, id, label] of [[1,"fixture-booking-1","All rental conversations"],[2,"fixture-account-support","All support chats"]]) {
          await client.evaluate(`window.__rentalReadError=${JSON.stringify(id)};document.querySelector('[aria-label="Message channels"] button:nth-child(${channel})').click()`);
          const row = `document.querySelector('[data-testid="admin-rental-conversation-row"]')`;
          const button = name => `[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(item=>item.innerText.trim()===${JSON.stringify(name)} || item.innerText.trim().endsWith(${JSON.stringify(name)}))`;
          const retry = button("Retry loading conversation");
          for(let attempt=0;attempt<80&&!await client.evaluate(`!!(${row})`);attempt++)await wait(40);
          await client.evaluate(`(${row}).click()`);
          for(let attempt=0;attempt<80&&!await client.evaluate(`!!(${retry})`);attempt++)await wait(40);
          for (const stillFailing of [true,false]) {
            await client.evaluate(`(${retry}).focus();window.__rentalReadError=${JSON.stringify(stillFailing?id:null)}`);
            await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
            await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
            await wait(100);
            fs.writeFileSync(`/tmp/dbc-admin-inbox-retry-focus-${channel}-${width}-${stillFailing?"failure":"success"}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
            const expected = stillFailing ? retry : `document.querySelector('[data-testid="admin-inbox-conversation-pane"]')`;
            assert.equal(await client.evaluate(`document.activeElement===(${expected})`),true,`Retry ${stillFailing?"keeps focus on the available retry":"focuses the recovered conversation"} at ${width}px`);
          }
          await client.evaluate(`(${button(label)}).click()`);
        }
      }
      console.log("PASS rental and support inbox recovery retains keyboard focus on retry and success at 320px, 390px and 768px.");
      return;
    }
    if (process.env.DBC_ADMIN_INBOX_RETURN_FOCUS_ONLY === "1") {
      for (const [width, height] of [[320,420],[390,844],[768,640]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<768});
        for (const [channel, name, backName] of [[1,"Jordan Blake","All rental conversations"],[2,"Riley Chen","All support chats"]]) {
          await client.evaluate(`document.querySelector('[aria-label="Message channels"] button:nth-child(${channel})').click()`);
          const row = `[...document.querySelectorAll('[data-testid="admin-rental-conversation-row"]')].find(button=>button.innerText.includes(${JSON.stringify(name)}))`;
          const back = `[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText.includes(${JSON.stringify(backName)}))`;
          for(let attempt=0;attempt<80&&!await client.evaluate(`!!(${row})`);attempt++)await wait(40);
          await client.evaluate(`(${row}).focus()`);
          await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
          await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
          for(let attempt=0;attempt<40&&!await client.evaluate(`document.activeElement?.dataset.testid==='admin-inbox-conversation-pane'`);attempt++)await wait(25);
          assert.equal(await client.evaluate(`document.activeElement?.dataset.testid`),"admin-inbox-conversation-pane",`Opening ${name}'s conversation moves focus into the reader at ${width}px`);
          await client.evaluate(`(${back}).focus()`);
          await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
          await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
          await wait(100);
          fs.writeFileSync(`/tmp/dbc-admin-inbox-return-focus-${channel}-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
          assert.equal(await client.evaluate(`document.activeElement===(${row})`),true,`Returning to the list restores focus to ${name}'s row at ${width}px`);
        }
      }
      console.log("PASS rental and support inbox rows restore keyboard focus at 320px, 390px and 768px.");
      return;
    }
    if (process.env.DBC_ADMIN_INBOX_ACCOUNT_ALERT_ONLY === "1") {
      for (const width of [320, 390, 768, 1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:width<768});
        await client.evaluate(`window.__showGuestClaimAlert=true;window.__mutationCalls=[];document.querySelector('[aria-haspopup="dialog"]').click()`);
        await client.evaluate(`document.querySelector('[aria-label="Open customer profile: Guest rentals need linking for Jordan"]').click()`);
        assert.deepEqual(await client.evaluate('window.__accountControl'),{accountId:"fixture-account-1",email:"jordan@example.invalid",controlId:"guest-rental-linking"},"The alert opens the exact customer recovery control");
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==="adminNotifications.acknowledge").length`),0,"Opening the customer profile does not dismiss an unresolved alert");
        assert.equal(await client.evaluate('!!document.querySelector("[data-testid=admin-review-queue-dialog]")'),false);
        await client.evaluate(`document.querySelector('[aria-haspopup="dialog"]').click()`);
        await client.evaluate(`document.querySelector('[aria-label="Open customer profile: Didit review needed for Jordan"]').click()`);
        assert.deepEqual(await client.evaluate('window.__accountControl'),{accountId:"fixture-account-2",email:"jordan@example.invalid",bookingId:"fixture-booking-1",controlId:"verification"},"The Didit alert opens the exact rental review control");
        await client.evaluate(`document.querySelector('[aria-haspopup="dialog"]').click()`);
        await client.evaluate(`document.querySelector('[aria-label="Open refund status: Deposit refund needs attention for Jordan"]').click()`);
        assert.deepEqual(await client.evaluate('window.__rentalControl'),{bookingId:"fixture-booking-2",action:"deposit-refund-status"},"A deposit alert opens refund status for the exact rental");
        await client.evaluate(`document.querySelector('[aria-haspopup="dialog"]').click()`);
        await client.evaluate(`document.querySelector('[aria-label="Open refund status: Captured card refund failed for Jordan"]').click()`);
        assert.deepEqual(await client.evaluate('window.__rentalControl'),{bookingId:"fixture-booking-3",action:"captured-refund-status"},"A captured refund alert opens its separate receipt panel");
        await client.evaluate(`document.querySelector('[aria-haspopup="dialog"]').click()`);
        await client.evaluate(`document.querySelector('[aria-label="Open sync status: Rental Manager sync needs attention for Jordan"]').click()`);
        assert.deepEqual(await client.evaluate('window.__rentalControl'),{bookingId:"fixture-booking-4",action:"manager-sync"},"A Manager alert opens the exact rental’s live sync control");
        await client.evaluate(`document.querySelector('[aria-haspopup="dialog"]').click()`);
        await client.evaluate(`document.querySelector('[aria-label="Open stock review: Paid rental needs stock review for Jordan"]').click()`);
        assert.deepEqual(await client.evaluate('window.__rentalControl'),{bookingId:"fixture-booking-5",action:"stock-review"});
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==="adminNotifications.acknowledge").length`),0,'Opening the unresolved stock review does not dismiss the alert');
      }
      await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/?review=1`});
      for (let attempt=0;attempt<80&&!await client.evaluate(reviewDialogOpen);attempt++) await wait(50);
      assert.equal(await client.evaluate(`document.activeElement?.closest(${JSON.stringify(reviewDialog)})?.dataset.testid`),"admin-review-queue-dialog","A dashboard-opened queue focuses inside its dialog");
      await client.evaluate(`document.querySelector('[aria-label="Close review queue"]').click()`);
      assert.equal(await client.evaluate('document.activeElement?.getAttribute("aria-haspopup")'),"dialog","Closing a dashboard-opened queue focuses the inbox trigger");
      console.log("PASS guest linking, Didit, return refunds and Manager sync alerts open exact controls at 320, 390, 768 and 1280px.");
      return;
    }
    if (process.env.DBC_ADMIN_EMAIL_STATUS_CHECK_ONLY === "1") {
      for (const width of [320,390,1280]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:width<768});
        await client.evaluate(`window.__replyStatusRecheck=true;document.querySelector('[aria-label="Message channels"] button:nth-child(3)').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.innerText.includes('Pickup time question'))`);i++)await wait(40);
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText.includes('Pickup time question')).click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.getElementById('email-owner-reply')`);i++)await wait(40);
        await client.evaluate(`(() => {
          const draft=document.getElementById('email-owner-reply');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(draft,'Draft for after the delivery check');
          draft.dispatchEvent(new Event('input',{bubbles:true}));
          draft.form.requestSubmit();
        })()`);
        assert.deepEqual(await client.evaluate(`(() => {
          const draft=document.getElementById('email-owner-reply');
          return {editable:!draft.disabled,sendDisabled:draft.form.querySelector('button[type="submit"]').disabled,calls:window.__emailReplies?.length??0};
        })()`),{editable:true,sendDisabled:true,calls:0});
        const check = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Refresh email status')`;
        await client.evaluate(`(${check}).scrollIntoView({block:'center',behavior:'instant'})`);
        fs.writeFileSync(`/tmp/dbc-email-status-check-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        if (width === 390) {
          await client.evaluate(`{
            const schedule=window.setTimeout;
            window.__restoreReplyCheckTimer=()=>{window.setTimeout=schedule};
            window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?250:delay,...args);
            window.__stallReplyCheck=true;
            window.__keepReplyPaused=true;
            const button=(${check});button.focus();button.click();
          }`);
          const retry = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry loading email')`;
          for(let i=0;i<60&&!await client.evaluate(`!!(${retry})`);i++) await wait(35);
          assert.match(await client.evaluate('document.activeElement?.textContent'),/Couldn’t load this email/);
          await client.evaluate(`{window.__stallReplyCheck=false;const button=(${retry});button.focus();button.click()}`);
          for(let i=0;i<60&&!await client.evaluate(`!!(${check})`);i++) await wait(35);
          assert.equal(await client.evaluate(`document.activeElement===(${check})`),true,'An unresolved refresh returns focus to the same status control');
          await client.evaluate('window.__keepReplyPaused=false;window.__restoreReplyCheckTimer()');
        }
        await client.evaluate(`{(${check}).focus();(${check}).click()}`);
        for(let i=0;i<80&&!await client.evaluate('!!window.__replyCheckArgs');i++)await wait(40);
        assert.equal(await client.evaluate('window.__replyCheckArgs.threadId'),'fixture-email-1');
        assert.deepEqual(await client.evaluate(`(() => {
          const draft=document.getElementById('email-owner-reply');
          return {draft:draft.value,focused:document.activeElement===draft,canSend:!draft.form.querySelector('button[type="submit"]').disabled,calls:window.__emailReplies?.length??0};
        })()`),{draft:'Draft for after the delivery check',focused:true,canSend:true,calls:0});
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Message channels"]')`);i++)await wait(40);
      }
      console.log("PASS email status refresh preserves the draft and makes no send at 320, 390 and 1280px.");
      return;
    }
    if (keyboardOnly) {
      for (const width of [320,390,768]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:true});
        await client.evaluate(`window.__longEmailThread=true;document.querySelector('[aria-label="Message channels"] button:nth-child(3)').click()`);
        for(let i=0;i<80&&!await client.evaluate(`!![...document.querySelectorAll('button')].find(button=>button.innerText.includes('Pickup time question'))`);i++)await wait(40);
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText.includes('Pickup time question')).click()`);
        for(let i=0;i<80&&!await client.evaluate(`!!document.getElementById('email-owner-reply')`);i++)await wait(40);
        const draft=Array(10).fill("Following up on this rental conversation.").join("\n");
        await client.evaluate(`(()=>{
          const field=document.getElementById('email-owner-reply');
          field.focus({preventScroll:true});
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(draft)});
          field.dispatchEvent(new Event('input',{bubbles:true}));
          visualViewport.height=480;visualViewport.dispatchEvent(new Event('resize'));
        })()`);
        await wait(100);
        const layout=await client.evaluate(`(()=>{
          const field=document.getElementById('email-owner-reply'),form=field.form,send=form.querySelector('button[type="submit"]');
          const log=document.querySelector('[aria-label="Email conversation"] [aria-live="polite"]'),box=node=>node?.getBoundingClientRect().toJSON();
          return {field:box(field),form:box(form),send:box(send),log:box(log),height:visualViewport.height,draft:field.value,width:document.documentElement.scrollWidth};
        })()`);
        fs.writeFileSync(`/tmp/dbc-admin-email-keyboard-fit-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(layout.form.bottom<=layout.height+1&&layout.send.bottom<=layout.form.bottom+1&&layout.log.height>=60&&layout.log.bottom<=layout.form.top+1&&layout.width<=width,`Admin email reader, draft and send stay visible at ${width}px: ${JSON.stringify({...layout,draft:undefined})}`);
        assert.equal(layout.draft,draft,"Keyboard resizing keeps the administrator's original draft");
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Message channels"]')`);i++)await wait(40);
      }
      console.log("PASS admin email keyboard viewport across phone and tablet.");
      return;
    }
    if (process.env.DBC_ADMIN_EMAIL_DETAILS_ONLY === "1") {
      for (const [width, height] of [[320,380],[390,420],[768,460],[1280,720]]) {
        await client.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<768});
        await client.evaluate(`window.__longEmailDetails=true;document.querySelector('[aria-label="Message channels"] button:nth-child(3)').click()`);
        const row=`[...document.querySelectorAll('button')].find(button=>button.innerText.includes('Pickup time question'))`;
        for(let i=0;i<80&&!await client.evaluate(`!!(${row})`);i++)await wait(40);
        await client.evaluate(`(${row}).click()`);
        const details=`document.querySelector('button[aria-label="Email details"]')`;
        for(let i=0;i<80&&!await client.evaluate(`!!(${details})`);i++)await wait(40);
        await client.evaluate(`(${details}).focus();(${details}).click()`);
        const modal=`document.querySelector('dialog[open][aria-labelledby="admin-email-details-title"]')`;
        const layout=await client.evaluate(`(()=>{
          const dialog=${modal},body=dialog.querySelector('[data-testid="email-details-scroll"]')||dialog;
          const [close, chat]=dialog.querySelectorAll('button');
          body.focus();
          const bodyFocused=document.activeElement===body;
          body.scrollTop=body.scrollHeight;
          const box=dialog.getBoundingClientRect(),closeBox=close.getBoundingClientRect();
          const chatBox=chat?.getBoundingClientRect();
          return {
            available:box.width>0&&box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight+1,
            closePinned:closeBox.top>=box.top&&closeBox.bottom<=box.bottom,
            closeTarget:closeBox.height,
            bodyFocused,
            scrollTop:body.scrollTop,
            fits:body.scrollWidth<=body.clientWidth,
            currentEmail:dialog.innerText.includes('@example.invalid'),
            chatPinned:!!chatBox&&chatBox.height>=44&&chatBox.top>=box.top&&chatBox.bottom<=box.bottom,
          };
        })()`);
        fs.writeFileSync(`/tmp/dbc-admin-email-details-${width}.png`,Buffer.from((await client.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(layout.available&&layout.closePinned&&layout.closeTarget>=44&&layout.fits&&layout.currentEmail&&layout.bodyFocused,`Long email details and Close stay within the viewport at ${width}×${height}: ${JSON.stringify(layout)}`);
        if(height<=500) assert(layout.chatPinned,`The short-window related chat action stays within the dialog at ${width}×${height}`);
        if(width<=390) assert(layout.scrollTop>0,`Long email metadata scrolls at ${width}×${height}`);
        await client.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
        await client.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
        assert(await client.evaluate(`!(${modal})&&document.activeElement===(${details})`),"Escape closes email details and restores focus");
        await client.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/`});
        for(let i=0;i<80&&!await client.evaluate(`!!document.querySelector('[aria-label="Message channels"]')`);i++)await wait(40);
      }
      console.log("PASS email details dialog fit, scroll and keyboard dismissal at 320, 390, 768 and 1280px.");
      return;
    }

    await client.cmd("Emulation.setTimezoneOverride", { timezoneId: "America/Los_Angeles" });
    const sizes = [
      { width: 320, height: 800, mobile: true },
      { width: 390, height: 844, mobile: true },
      { width: 768, height: 1024, mobile: true },
      { width: 1024, height: 900, mobile: false },
      { width: 1280, height: 900, mobile: false },
      { width: 1440, height: 1000, mobile: false },
    ];
    for (const { width, height, mobile } of sizes) {
      await client.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile });
      await wait(40);
      const shell = await client.evaluate(`(()=>{const main=document.querySelector('#root'),rail=document.querySelector('.nav-rail'),box=main.getBoundingClientRect();return {left:Math.round(box.left),right:Math.round(box.right),railDisplay:getComputedStyle(rail).display,railRight:Math.round(rail.getBoundingClientRect().right)}})()`);
      if (width >= 1024) assert(shell.left >= 235 && shell.railDisplay !== "none", `${width}px screenshot models the desktop navigation beside the inbox: ${JSON.stringify(shell)}`);
      else assert.equal(shell.left, 0, `${width}px inbox fills the viewport when the navigation rail is hidden`);
      if (width <= 390) {
        const overview = await client.evaluate(`(()=>{const root=document.querySelector('#messages'),heading=root.querySelector('h2'),queue=root.querySelector('[aria-label^="Open review queue"]'),sound=root.querySelector('[aria-label^="Turn chat sound"]'),h=heading.getBoundingClientRect(),q=queue.getBoundingClientRect(),s=sound.getBoundingClientRect(),o=root.firstElementChild.getBoundingClientRect();return {height:o.height,title:h.toJSON(),queue:q.toJSON(),sound:s.toJSON(),width:innerWidth}})()`);
        assert(overview.height <= 65 && overview.title.right <= overview.sound.left && overview.sound.right <= overview.queue.left && overview.queue.right <= width,
          `${width}px inbox actions fit in a single header row: ${JSON.stringify(overview)}`);
      }
      const channels = await client.evaluate(`(()=>{const tabs=[...document.querySelectorAll('[aria-label="Message channels"] button')];return {width:innerWidth,docWidth:document.documentElement.scrollWidth,names:tabs.map(x=>x.innerText.replace(/\\s+/g,' ').trim()),aria:tabs.map(x=>x.getAttribute('aria-label')),tabWidths:tabs.map(x=>Math.round(x.getBoundingClientRect().width)),tabOverflow:tabs.map(x=>x.scrollWidth>x.clientWidth),reviewInline:!!document.querySelector('[data-testid="admin-inbox-auxiliary"] [data-testid="admin-inbox-attention-summary"]')}})()`);
      assert.equal(channels.docWidth, width, `${width}px channel directory fits with no horizontal page overflow`);
      assert.deepEqual(channels.names.map(x=>x.replace(/\s+[0-9]+$/, "")), ["Rentals", "Support", "Email"], `${width}px exposes only the three communication channels`);
      assert.deepEqual(channels.aria, ["Rentals, 2 unread messages", "Support, 1 unread message", "Email, 1 unread message in recent threads"], `${width}px each channel exposes its unread summary accessibly`);
      assert(channels.tabWidths.every(value => value > 0), `${width}px channel buttons remain visible`);
      assert(channels.tabOverflow.every(value => !value), `${width}px channel labels and unread badges fit inside their buttons`);
      assert.equal(channels.reviewInline, false, `${width}px operational alerts are not embedded into the conversation list`);
      await client.evaluate(`window.__olderSupportChats=true;document.querySelector('[aria-label="Message channels"] button:nth-child(2)').click()`);
      await wait(40);
      const supportEmptyState = await client.evaluate(`document.querySelector('[data-testid="admin-inbox-conversation-pane"]')?.innerText || ""`);
      assert.match(supportEmptyState, /Choose a support conversation to start/, `${width}px the empty Support pane uses support wording rather than rental wording`);
      if (width >= 1024) {
        const emptyGeometry = await client.evaluate(`(()=>{const pane=document.querySelector('[data-testid="admin-inbox-conversation-pane"]'),empty=pane.firstElementChild,p=pane.getBoundingClientRect(),e=empty.getBoundingClientRect();return {paneHeight:p.height,emptyHeight:e.height,display:getComputedStyle(pane).display}})()`);
        assert(emptyGeometry.display === "flex" && emptyGeometry.emptyHeight >= emptyGeometry.paneHeight - 2 && emptyGeometry.emptyHeight > 200,
          `${width}px the empty reader fills the conversation workspace: ${JSON.stringify(emptyGeometry)}`);
      }
      const supportRows = await client.evaluate(`(()=>{const rows=[...document.querySelectorAll('[data-testid="admin-rental-conversation-row"]')];return {count:rows.length,text:rows.map(row=>row.innerText.replace(/\\s+/g,' ').trim()),docWidth:document.documentElement.scrollWidth}})()`);
      assert.equal(supportRows.count, 1, `${width}px the unread support summary lists its matching conversation`);
      assert.match(supportRows.text[0], /Riley Chen/);
      assert.match(supportRows.text[0], /Can I collect the kit at 10\?/);
      assert.match(supportRows.text[0], /Support/);
      assert.match(supportRows.text[0], /1/);
      assert.equal(supportRows.docWidth, width, `${width}px support row remains within the viewport`);
      const supportLoadLabel = await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText.includes('Load older'))?.innerText`);
      assert.equal(supportLoadLabel, "Load older support chats", `${width}px support pagination is labeled for the channel`);
      await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText==="Load older support chats").click();window.__olderSupportChats=false`);
      assert.equal(await client.evaluate('window.__loadedSupportPages?.at(-1)'), "older", "The support pagination control loads support chats");
      if (width === 390) {
        await client.evaluate(`window.__showRequestReviewAlert=true;document.querySelector('[aria-haspopup="dialog"]').click()`);
        const requestAction = '[aria-label="Open request in chat: Rental request · Time change for Jordan"]';
        assert(await client.evaluate(`!!document.querySelector(${JSON.stringify(requestAction)})`),"The renter’s timing request appears in the queue");
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(requestAction)}).innerText`),/Return requested at 18:00 London time/,"The queue shows the exact requested time");
        assert.equal(await client.evaluate(`!!document.querySelector('[aria-label="Open alert and mark as read: New rental message for Jordan"]')`),false,"An ordinary renter reply does not appear twice");
        const requestScreenshot = await client.cmd("Page.captureScreenshot", {format:"png"});
        fs.writeFileSync("/tmp/dbc-admin-inbox-390-rental-request-review.png", Buffer.from(requestScreenshot.data,"base64"));
        await client.evaluate(`document.querySelector(${JSON.stringify(requestAction)}).click();window.__showRequestReviewAlert=false`);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="mock-request-history-target"]')?.innerText`),"fixture-timing-request-message","The review action opens the exact request message");
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText.includes('All rental conversations')).click();document.querySelector('[aria-label="Message channels"] button:nth-child(2)').click()`);
        await client.evaluate(`document.querySelector('[data-testid="admin-rental-conversation-row"]').click()`);
        assert.equal(await client.evaluate("location.search + location.hash"), "?account=fixture-account-support#messages", "Opening support saves a reloadable conversation route");
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText.includes('All support chats')).click()`);
        assert.equal(await client.evaluate("location.search + location.hash"), "#messages", "Returning to the list removes the selected support thread from the URL");
      }
      const supportScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(`/tmp/dbc-admin-inbox-react-${width}-support.png`, Buffer.from(supportScreenshot.data, "base64"));
      await client.evaluate(`document.querySelector('[aria-label="Message channels"] button:first-child').click()`);
      await wait(40);
      const rentalRows = await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="admin-rental-conversation-row"]')].map(row=>row.innerText.replace(/\\s+/g,' ').trim()))()`);
      assert.equal(rentalRows.length, 1, `${width}px switching back to Rentals shows only the rental conversation`);
      assert.match(rentalRows[0], /Jordan Blake/);
      assert.doesNotMatch(rentalRows[0], /Riley Chen/);
      if (width === 390) {
        await client.evaluate(`window.__searchInput = (label,value)=>{const input=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));};window.__searchInput("Search rental conversations","Jordan");document.querySelector('[aria-label="Message channels"] button:nth-child(2)').click()`);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Search support conversations"]').value`),"","Support opens with its own search instead of inheriting the rental filter");
        assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-rental-conversation-row"]')?.innerText || ""`),/Riley Chen/,"A search in Rentals cannot hide Support chats");
        await client.evaluate(`window.__searchInput("Search support conversations","Riley");document.querySelector('[aria-label="Message channels"] button:last-child').click()`);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Search email conversations"]').value`),"","Email opens with its own search");
        await client.evaluate(`window.__searchInput("Search email conversations","Pickup");document.querySelector('[aria-label="Message channels"] button:first-child').click()`);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Search rental conversations"]').value`),"Jordan","Returning to Rentals restores its search");
        await client.evaluate(`document.querySelector('[aria-label="Message channels"] button:nth-child(2)').click()`);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Search support conversations"]').value`),"Riley","Returning to Support restores its search");
        await client.evaluate(`window.__searchInput("Search support conversations","");document.querySelector('[aria-label="Message channels"] button:last-child').click()`);
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Search email conversations"]').value`),"Pickup","Returning to Email restores its search");
        await client.evaluate(`window.__searchInput("Search email conversations","");document.querySelector('[aria-label="Message channels"] button:first-child').click()`);
        await client.evaluate(`window.__searchInput("Search rental conversations","")`);
        await client.evaluate(`window.__failHistorySearch=true;(()=>{const input=document.querySelector('[aria-label="Search rental conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,"Jordan");input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await wait(60);
        assert.match(await client.evaluate("document.body.innerText"), /Couldn’t search message history\./,"A failing search stays inside the inbox");
        assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-rental-conversation-row]").length'),1,"Local rental previews remain available when message history fails");
        await client.evaluate(`window.__failHistorySearch=false;[...document.querySelectorAll('button')].find(button=>button.innerText==="Retry search").click()`);
        await wait(60);
        assert.match(await client.evaluate("document.body.innerText"), /Confirmed for your shoot/,"Retry runs the same search");
        await client.evaluate(`document.querySelector('[aria-label="Website message history results"] button').click()`);
        await wait(40);
        assert.equal(await client.evaluate('document.querySelector("#messages").dataset.conversationOpen'),"true","Recovered results still open the selected conversation");
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText.includes('All rental conversations')).click()`);
        await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Search rental conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,"");input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await wait(40);
        await client.evaluate(`window.__rentalReadError="fixture-booking-1";document.querySelector('[data-testid="admin-rental-conversation-row"]').click()`);
        await wait(40);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-inbox-conversation-pane"] [role="alert"]')?.innerText || ""`),/couldn’t load this conversation/i,"A failed selected rental query stays inside the inbox");
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="mock-open-rental-email"]')`),false,"An unavailable rental does not expose actions from its cached preview");
        assert(await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].some(button=>button.innerText==="Retry loading conversation")`),"Admin can retry a rental read from the selected conversation");
        await client.evaluate(`window.__rentalReadError=null;[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText==="Retry loading conversation").click()`);
        await wait(40);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="mock-open-rental-email"]')`),true,"Retry reloads the same rental and its controls");
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText.includes('All rental conversations')).click()`);
        await wait(40);
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-rental-conversation-row"]').length`),1,"Admin can return to the rental list after a failed conversation");
      }
      if ([320, 390, 768, 1024, 1280, 1440].includes(width)) {
        const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(`/tmp/dbc-admin-inbox-react-${width}.png`, Buffer.from(screenshot.data, "base64"));
      }

      await client.evaluate('document.querySelector("[aria-haspopup=dialog]").focus()');
      await client.evaluate('document.querySelector("[aria-haspopup=dialog]").click()');
      for (let attempt = 0; attempt < 30 && !await client.evaluate(reviewDialogOpen); attempt++) await wait(30);
      assert(await client.evaluate(`(() => {
        const nav = document.querySelector('[aria-label="Rental inbox navigation"]');
        const thread = document.querySelector('[data-testid="admin-email-thread-row"]');
        const dialog = document.querySelector(${JSON.stringify(reviewDialog)});
        const outside = [nav?.querySelector('button'), thread, document.querySelector('[aria-haspopup=dialog]')].filter(Boolean);
        return !!dialog && outside.length > 0 && outside.every(control => {
          control.focus();
          return dialog.contains(document.activeElement);
        });
      })()`), 'The review queue makes the underlying threads and controls inert');
      const queue = await client.evaluate(`(()=>{const dialog=document.querySelector('[data-testid="admin-review-queue-dialog"]'),box=dialog?.getBoundingClientRect();return {exists:!!dialog,text:dialog?.innerText||'',box:box&&{left:box.left,right:box.right,top:box.top,bottom:box.bottom},docWidth:document.documentElement.scrollWidth,expanded:document.querySelector('[aria-haspopup="dialog"]')?.getAttribute('aria-expanded')}})()`);
      assert(queue.exists, `${width}px review queue dialog opens`);
      assert.equal(queue.docWidth, width, `${width}px review queue does not widen the page`);
      assert(queue.box.left >= 0 && queue.box.right <= width + 1 && queue.box.top >= 0 && queue.box.bottom <= height + 1, `${width}px review queue stays fully within the viewport`);
      assert.match(queue.text, /No current items need review/, `${width}px empty review queue reflects live empty state without old alert cards`);
      assert.equal(queue.expanded, "true");
      assert.equal(await client.evaluate(`document.activeElement?.closest(${JSON.stringify(reviewDialog)})?.dataset.testid`), "admin-review-queue-dialog", `${width}px opening the queue moves keyboard focus into the dialog`);
      // Native dialogs may cycle through browser chrome. No underlying page control can receive focus.
      for (const modifiers of [8, 0, 0]) {
        await client.cmd("Input.dispatchKeyEvent", {type:"keyDown",key:"Tab",code:"Tab",modifiers,windowsVirtualKeyCode:9});
        await client.cmd("Input.dispatchKeyEvent", {type:"keyUp",key:"Tab",code:"Tab",modifiers,windowsVirtualKeyCode:9});
        assert(await client.evaluate(`document.activeElement === document.body ||
          document.querySelector(${JSON.stringify(reviewDialog)})?.contains(document.activeElement)`),
        `${width}px modal keeps underlying page controls out of the keyboard focus order`);
      }
      await client.evaluate(`document.querySelector(${JSON.stringify(reviewDialog)}).querySelector('[aria-label="Close review queue"]').focus()`);
      const reviewScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(`/tmp/dbc-admin-inbox-react-${width}-review-queue.png`, Buffer.from(reviewScreenshot.data, "base64"));
      await pressReviewEscape();
      await wait(30);
      assert.equal(await client.evaluate('!!document.querySelector("[data-testid=admin-review-queue-dialog]")'), false, `${width}px Escape closes the review queue`);
      assert.equal(await client.evaluate('document.querySelector("[aria-haspopup=dialog]").getAttribute("aria-expanded")'), "false", `${width}px review queue restores its trigger state`);
      assert.equal(await client.evaluate('document.activeElement?.getAttribute("aria-haspopup")'), "dialog", `${width}px closing the queue restores focus to its trigger`);
      if (width === 768) {
        await client.evaluate(`window.__showResolvedAlert=true;window.__missingAlertName=true;document.querySelector('[aria-haspopup="dialog"]').click()`);
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[data-testid="admin-review-queue-dialog"]').innerText`), /undefined|null/, "Alerts without renter names do not show placeholder values");
        await client.evaluate(`window.__showResolvedAlert=false;window.__missingAlertName=false`);
        await pressReviewEscape();
        await client.evaluate(`window.__showResolvedAlert=true;document.querySelector('[aria-haspopup="dialog"]').click()`);
        const summary = await client.evaluate(`document.querySelector('[data-testid="admin-inbox-attention-summary"]')?.innerText || ""`);
        assert.match(summary, /Can I collect the kit at 10\?/,"Resolved Gaffer alerts include the renter’s question");
        assert.match(summary, /Yes\. Collection is scheduled for 10:00\./,"Resolved Gaffer alerts include the answer without opening the chat");
        await client.evaluate(`window.__showResolvedAlert=false`);
        await pressReviewEscape();
      }
      if (width === 390) {
        await client.evaluate(`window.__showRefundAlert=true;window.__mutationCalls=[];document.querySelector('[aria-haspopup="dialog"]').click()`);
        await client.evaluate(`document.querySelector('[aria-label="Open alert and mark as read: Unmatched Stripe refund"]').click()`);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-review-queue-dialog"] [data-testid="mock-refund-destination"]')?.innerText || ""`),/re_fixture pi_fixture/,"Opening an unmatched refund takes the admin to its references inside the queue");
        assert.equal(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==="adminNotifications.acknowledge"&&call.args.id==="fixture-refund-alert").length`),1,"Only the selected refund alert is marked read");
        await client.evaluate(`window.__showRefundAlert=false`);
        await pressReviewEscape();
        await client.evaluate(`window.__showResolvedAlert=true;window.__groupAlert=true;window.__stallAlertAck="fixture-gaffer-resolved";const originalTimeout=window.setTimeout;window.__restoreAlertTimer=()=>{window.setTimeout=originalTimeout};window.setTimeout=(run,delay,...args)=>originalTimeout(run,delay===45000?100:delay,...args);document.querySelector('[aria-haspopup="dialog"]').click()`);
        await client.evaluate(`document.querySelector('[aria-label="Open alert and mark as read: Gaffer answered for Jordan"]').click()`);
        const notice = '[data-testid="admin-inbox-conversation-pane"] [data-testid="alert-open-status"]';
        for (let attempt = 0; attempt < 30 && !await client.evaluate(`!!document.querySelector(${JSON.stringify(notice)})`); attempt++) await wait(30);
        assert.equal(await client.evaluate('document.activeElement?.dataset.testid'),"admin-inbox-conversation-pane","Opening a review alert moves keyboard focus to the new conversation");
        assert.match(await client.evaluate(`document.querySelector(${JSON.stringify(notice)})?.innerText || ""`),/notification could not be marked read/i,"Mobile reports a failed acknowledgement in the opened conversation");
        assert.deepEqual(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==="adminNotifications.acknowledge"&&call.args.id!=="fixture-refund-alert").map(call=>call.args)`),[{token:"synthetic-admin-token",id:"fixture-gaffer-resolved",relatedIds:["fixture-related-alert"]}],"The displayed alert group is acknowledged in one call");
        const retryAlert = `${notice} button`;
        assert.equal(await client.evaluate(`document.querySelector(${JSON.stringify(retryAlert)})?.innerText`),"Mark alert read","A failed acknowledgement can be retried from the conversation");
        await client.evaluate(`window.__stallAlertAck=null;window.__restoreAlertTimer();document.querySelector(${JSON.stringify(retryAlert)}).click()`);
        await wait(50);
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(notice)})`),false,"Successful retry clears the notice in place");
        assert.deepEqual(await client.evaluate(`window.__mutationCalls.filter(call=>call.ref==="adminNotifications.acknowledge"&&call.args.id==="fixture-gaffer-resolved").at(-1)?.args.relatedIds`),["fixture-related-alert"],"The retry acknowledges the original grouped references");
        await client.evaluate('window.__finishStalledAlertAck({ok:true})');
        assert.equal(await client.evaluate(`!!document.querySelector(${JSON.stringify(notice)})`),false,"A late acknowledgement cannot revive the cleared error");
        await client.evaluate(`window.__showResolvedAlert=false;window.__groupAlert=false;window.__failedAck=null;[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText.includes('All rental conversations')).click()`);
        await client.evaluate(`window.__showResolvedAlert=true;window.__rentalReadError="fixture-booking-1";window.__mutationCalls=[];document.querySelector('[aria-haspopup="dialog"]').click()`);
        await client.evaluate(`document.querySelector('[aria-label="Open alert and mark as read: Gaffer answered for Jordan"]').click()`);
        await wait(40);
        assert.equal(await client.evaluate('window.__mutationCalls.length'),0,"A failed rental read leaves its notification unread");
        await client.evaluate(`window.__rentalReadError=null;[...document.querySelectorAll('button')].find(button=>button.innerText==="Retry loading conversation").click()`);
        await wait(40);
        assert.deepEqual(await client.evaluate('window.__mutationCalls.filter(call=>call.ref==="adminNotifications.acknowledge").map(call=>call.args.id)'),["fixture-gaffer-resolved"],"Successful retry acknowledges the alert that opened this rental");
        await client.evaluate(`window.__showResolvedAlert=false;[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText.includes('All rental conversations')).click()`);
        await client.evaluate(`window.__emailReviewAlert=true;window.__threadReadError="fixture-email-1";window.__mutationCalls=[];document.querySelector('[aria-haspopup="dialog"]').click()`);
        await client.evaluate(`document.querySelector('[aria-label="Open alert and mark as read: Email needs checking"]').click()`);
        await wait(40);
        assert.equal(await client.evaluate('window.__mutationCalls.length'),0,"A failed selected email leaves the alert unread");
        await client.evaluate(`window.__threadReadError=null;[...document.querySelectorAll('button')].find(button=>button.innerText==="Retry loading email").click()`);
        await wait(40);
        assert.match(await client.evaluate('document.activeElement?.textContent ?? ""'),/Original reply that bounced/,'The exact older source is focused after an email alert opens');
        assert.deepEqual(await client.evaluate('window.__mutationCalls.filter(call=>call.ref==="adminNotifications.acknowledge").map(call=>call.args.id)'),["fixture-email-alert"],"Successful email retry acknowledges its original alert");
        assert.equal(await client.evaluate('window.__mutationCalls.some(call=>call.ref==="emailInbox.markRead")'),false,'Opening an older alerted email cannot acknowledge newer renter mail');
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText==="Go to latest email").click()`);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-email-message-id="fixture-older-alert-message"]')`),false,'Returning to the latest messages removes the separate older alert result');
        await client.evaluate(`window.__missingAlertMessage=true;window.__mutationCalls=[];document.querySelector('[aria-haspopup="dialog"]').click()`);
        await client.evaluate(`document.querySelector('[aria-label="Open alert and mark as read: Email needs checking"]').click()`);
        await wait(60);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="alert-open-status"]')?.innerText`),/email from this alert is unavailable.*remains unread/i);
        assert.equal(await client.evaluate('window.__mutationCalls.some(call=>call.ref==="adminNotifications.acknowledge")'),false,'A missing message never acknowledges its alert');
        assert(await client.evaluate(`[...document.querySelectorAll('button')].some(button=>button.innerText==="Open latest emails")`),"A missing email alert offers a one-tap route to the current thread");
        const missingEmailScreenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync("/tmp/dbc-admin-inbox-missing-email-source-390.png", Buffer.from(missingEmailScreenshot.data, "base64"));
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText==="Open latest emails").click()`);
        assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="alert-open-status"]')`),false,"Returning to the latest messages clears the unavailable-source notice");
        assert.equal(await client.evaluate("location.search + location.hash"),"?emailThread=fixture-email-1#messages","Leaving an unavailable source restores the ordinary thread URL");
        assert.equal(await client.evaluate('window.__mutationCalls.some(call=>call.ref==="adminNotifications.acknowledge")'),false,"Opening the live thread does not acknowledge the missing alert");
        await client.evaluate(`window.__missingAlertMessage=false`);
        await client.evaluate(`window.__emailReviewAlert=false;[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText.includes('All emails')).click();document.querySelector('[aria-label="Message channels"] button:first-child').click()`);
      }

      gmailReadinessFixture = false;
      if (width === 390) {
        await client.evaluate(`window.__failEmailSummary=true;document.querySelector('[aria-label="Message channels"] button:last-child').click()`);
        assert.match(await client.evaluate("document.body.innerText"), /Email status unavailable/,"Email health failure is shown");
        assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-email-thread-row"]')?.innerText??''`),/Riley Chen/,"A working email list remains available when the separate summary fails");
        await client.evaluate(`document.querySelector('[data-testid="admin-email-thread-row"]').click()`);
        assert.match(await client.evaluate(`document.querySelector('[aria-label="Email conversation"]')?.innerText??''`),/Can I collect the kit at 10/,"Email still opens directly from the independently authorized list");
        await client.evaluate(`window.__failEmailSummary=false;document.querySelector('[aria-label="Message channels"] button:first-child').click()`);
        await client.evaluate(`{
          const schedule=window.setTimeout;
          window.__restoreGmailStatusTimer=()=>{window.setTimeout=schedule};
          window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?250:delay,...args);
          window.__stallGmailStatus=1;
          window.__mutationCalls=[];
          document.querySelector('[aria-label="Message channels"] button:last-child').click();
        }`);
        const retryStatus = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry email status')`;
        for(let attempt=0;attempt<30&&!await client.evaluate(`!!(${retryStatus})`);attempt++) await wait(35);
        assert(await client.evaluate(`!!(${retryStatus})`),'A silent Gmail status read times out');
        await client.evaluate(`{const retry=(${retryStatus});retry.focus();retry.click()}`);
        assert.match(await client.evaluate('document.body.innerText'),/Checking email status/);
        for(let attempt=0;attempt<30&&!await client.evaluate(`!!(${retryStatus})`);attempt++) await wait(35);
        assert.equal(await client.evaluate('window.__gmailStatusAttempt'),1,'The first recovery reissues the status query only');
        assert.equal(await client.evaluate(`document.activeElement===(${retryStatus})`),true,'The retry retains keyboard focus after another stall');
        await client.evaluate(`(${retryStatus}).click()`);
        for(let attempt=0;attempt<30&&!await client.evaluate(`document.activeElement?.getAttribute('aria-label')==='Search email conversations'`);attempt++) await wait(35);
        assert.equal(await client.evaluate(`document.activeElement?.getAttribute('aria-label')`),'Search email conversations','Recovery restores focus to the email search');
        assert.equal(await client.evaluate('window.__gmailStatusAttempt'),2);
        assert.equal(await client.evaluate('window.__mutationCalls.length'),0,'Retrying connection status only reads');
        await client.evaluate(`window.__restoreGmailStatusTimer();window.__stallGmailStatus=0;document.querySelector('[aria-label="Message channels"] button:first-child').click()`);
        await client.evaluate(`window.__loadEmailPage=true;document.querySelector('[aria-label="Message channels"] button:last-child').click()`);
        assert.match(await client.evaluate("document.body.innerText"), /Loading emails/,"Email list announces a pending first page");
        assert.doesNotMatch(await client.evaluate("document.body.innerText"), /No email conversations found/,"Email list waits before announcing an empty result");
        await client.evaluate(`window.__loadEmailPage=false;document.querySelector('[aria-label="Message channels"] button:first-child').click()`);
      }
      await client.evaluate(`window.__revealDirectEmail=false;window.__gmailSyncError="Gmail API resource unavailable (404: mailbox profile). fixture-provider-detail";document.querySelector('[aria-label="Message channels"] button:last-child').click()`);
      for (let attempt = 0; attempt < 30 && !await client.evaluate("!!document.querySelector('[aria-label=\"Search email conversations\"]')"); attempt++) await wait(30);
      const emailRows = await client.evaluate(`(()=>{const buttons=[...document.querySelectorAll('[data-testid="admin-email-thread-row"]')];return {count:buttons.length,first:buttons[0]?.innerText||'',directory:document.querySelector('[aria-label="Rental inbox navigation"]')?.getBoundingClientRect().toJSON(),box:document.querySelector('[data-testid="admin-inbox-conversation-pane"]')?.getBoundingClientRect().toJSON(),docWidth:document.documentElement.scrollWidth,stage:document.querySelector('#root > section')?.dataset.stage,search:document.querySelector('[aria-label="Search email conversations"]')?.getAttribute('aria-label'),aux:document.querySelector('[data-testid="admin-inbox-auxiliary"]')?.innerText.slice(0,200)}})()`);
      console.log(`${width}px email columns`, JSON.stringify({directoryWidth:emailRows.directory?.width, readerWidth:emailRows.box?.width}));
      assert.equal(emailRows.count, 1, `${width}px email thread is listed: ${JSON.stringify(emailRows)}`);
      assert.equal(emailRows.docWidth, width, `${width}px email directory does not widen the page`);
      const emailRowLayout = await client.evaluate(`(() => {
        const row = document.querySelector('[data-testid="admin-email-thread-row"]');
        const sender = row.querySelector('[data-testid="admin-email-sender"]');
        const date = row.querySelector('time');
        const anchor = row.getBoundingClientRect();
        return {height:anchor.height, clipped:row.scrollWidth > row.clientWidth || date.getBoundingClientRect().right > anchor.right,
          sameLine:Math.abs(sender.getBoundingClientRect().top-date.getBoundingClientRect().top) < 10, text:row.innerText};
      })()`);
      assert(emailRowLayout.height <= 84 && emailRowLayout.sameLine && !emailRowLayout.clipped, `${width}px sender and time share one compact, unclipped row: ${JSON.stringify(emailRowLayout)}`);
      assert.doesNotMatch(emailRowLayout.text, /Email contact|Renter profile linked|Rental conversation linked/, `${width}px link metadata belongs in the email reader`);
      if (width === 1024) {
        assert(emailRows.directory.width >= 260, `1024px email directory gives sender and subject text enough room: ${JSON.stringify(emailRows)}`);
        assert(emailRows.box.width >= 480, `1024px email reader remains the dominant pane after widening the directory: ${JSON.stringify(emailRows)}`);
      }
      assert(!/^Email\\s/i.test(emailRows.first), `${width}px email rows do not repeat the active channel badge`);
      const reviewTrigger = await client.evaluate(`(()=>{const button=document.querySelector('[data-testid="admin-inbox-auxiliary"] [aria-haspopup="dialog"]');return {exists:!!button,label:button?.getAttribute('aria-label'),text:button?.innerText}})()`);
      assert.equal(reviewTrigger.label, "Open review queue; action needed", `${width}px email sync trouble is signaled once in the review-queue entry point`);
      if (width === 390) await client.evaluate('window.__failInboundTriage=true;window.__showGmailTriage=true');
      await client.evaluate(`document.querySelector('[data-testid="admin-inbox-auxiliary"] [aria-haspopup="dialog"]').click()`);
      for (let attempt = 0; attempt < 30 && !await client.evaluate('!!document.querySelector("[data-testid=admin-review-queue-dialog]")'); attempt++) await wait(30);
      if (width === 390) {
        assert.match(await client.evaluate('document.querySelector("[data-testid=admin-review-queue-dialog]")?.innerText || ""'),/Incoming email review unavailable/,"A failing Gmail triage read leaves the review queue open");
        assert.equal(await client.evaluate('document.querySelectorAll("[data-testid=admin-email-thread-row]").length'),1,"The email directory remains mounted while triage is unavailable");
        await client.evaluate('window.__failInboundTriage=false;[...document.querySelectorAll("[data-testid=admin-review-queue-dialog] button")].find(button=>button.innerText==="Retry").click()');
        assert.match(await client.evaluate('document.querySelector("[data-testid=admin-review-queue-dialog]").innerText'),/Incoming emails to review/,"Retry restores the incoming review queue");
        await client.evaluate(`window.__emptyTriagePage=true`);
        await pressReviewEscape();
        await client.evaluate(`document.querySelector('[aria-haspopup="dialog"]').click()`);
        assert.match(await client.evaluate('document.querySelector("[data-testid=admin-review-queue-dialog]").innerText'), /Incoming emails to review/, "An empty page with a continuation remains reachable");
        await client.evaluate(`(()=>{const panel=[...document.querySelectorAll('details')].find(node=>node.querySelector('summary')?.innerText.includes('Incoming emails to review'));panel.open=true;window.__failLaterTriage=true;[...panel.querySelectorAll('button')].find(button=>button.innerText==="Next").click()})()`);
        await client.evaluate(`window.__failLaterTriage=false;[...document.querySelectorAll('[data-testid="admin-review-queue-dialog"] button')].find(button=>button.innerText==="Retry").click()`);
        assert.match(await client.evaluate('document.querySelector("[data-testid=admin-review-queue-dialog]").innerText'),/Sender needs checking/,"Retry restores the same later page instead of returning to page one");
        await client.evaluate(`{
          const schedule=window.setTimeout;
          window.__restoreTriageTimer=()=>{window.setTimeout=schedule};
          window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?250:delay,...args);
          window.__stallLaterTriage=2;
          window.__stallSentTriage=true;
          window.__triageReadAttempts=[];
          window.__mutationCalls=[];
        }`);
        await pressReviewEscape();
        assert.equal(await client.evaluate('!!document.querySelector("[data-testid=admin-review-queue-dialog]")'),false);
        await client.evaluate(`{
          document.querySelector('[aria-haspopup="dialog"]').click();
        }`);
        await client.evaluate(`{
          const panel=[...document.querySelectorAll('details')].find(node=>node.querySelector('summary')?.innerText.includes('Incoming emails to review'));
          panel.open=true;
          [...panel.querySelectorAll('button')].find(button=>button.innerText==="Next").click();
        }`);
        const inboundRetry = `document.querySelector('button[aria-label="Retry incoming email review"]')`;
        const sentRetry = `document.querySelector('button[aria-label="Retry sent email review"]')`;
        for(let attempt=0;attempt<30&&!await client.evaluate(`!!${inboundRetry} && !!${sentRetry}`);attempt++) await wait(35);
        assert(await client.evaluate(`!!${inboundRetry} && !!${sentRetry}`),'Both silent review reads time out independently');
        await client.evaluate(`${sentRetry}.click();${inboundRetry}.focus();${inboundRetry}.click()`);
        for(let attempt=0;attempt<30&&!await client.evaluate(`!!${inboundRetry}`);attempt++) await wait(35);
        assert.equal(await client.evaluate(`document.activeElement===${inboundRetry}`),true,'A second timeout leaves focus on the same retry');
        assert.equal(await client.evaluate(`!!${sentRetry}`),false,'The sent review recovers independently');
        await client.evaluate(`window.__stallLaterTriage=1;${inboundRetry}.click()`);
        assert.match(await client.evaluate('document.querySelector("[data-testid=admin-review-queue-dialog]").innerText'),/Sender needs checking/,"A successful retry displays the same page");
        assert.deepEqual(await client.evaluate(`[...new Set(window.__triageReadAttempts.map(read=>read.cursor))]`),['fixture-older']);
        assert.equal(await client.evaluate('window.__mutationCalls.length'),0,'No review, matching or email write occurs during recovery');
        await client.evaluate(`window.__restoreTriageTimer();window.__stallLaterTriage=0;window.__stallSentTriage=false`);
        await client.evaluate(`window.__emptyTriagePage=false;window.__showGmailTriage=false`);
        await pressReviewEscape();
        await client.evaluate(`document.querySelector('[aria-haspopup="dialog"]').click()`);
      }
      await client.evaluate(`document.querySelector('[aria-label="Close review queue"]').focus()`);
      const emailSettingsFocused = `document.activeElement?.matches('details[aria-label="Email routing status"] > summary')`;
      for (let attempt = 0; attempt < 30 && !await client.evaluate(emailSettingsFocused); attempt++) {
        await client.cmd("Input.dispatchKeyEvent", {type:"keyDown",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
        await client.cmd("Input.dispatchKeyEvent", {type:"keyUp",key:"Tab",code:"Tab",windowsVirtualKeyCode:9});
      }
      assert(await client.evaluate(emailSettingsFocused), `${width}px the collapsed email settings are reachable by keyboard`);
      await client.evaluate(`document.querySelector('details[aria-label="Email routing status"] > summary').click()`);
      const reconnectPanel = await client.evaluate(`(()=>{const dialog=document.querySelector('[data-testid="admin-review-queue-dialog"]'),button=dialog.querySelector('[data-testid="gmail-reconnect-button"]');return {buttons:[...dialog.querySelectorAll('button')].map(button=>button.innerText.trim()).filter(text=>text.includes('Reconnect Gmail')),disabled:button?.disabled,notice:dialog.innerText.includes('Use the reconnect action above.')}})()`);
      assert.equal(reconnectPanel.buttons.length, 1, `${width}px sync recovery has one reconnect control, not a duplicate: ${JSON.stringify(reconnectPanel)}`);
      assert.equal(reconnectPanel.disabled, true, `${width}px reconnect stays disabled while readiness is false`);
      assert(reconnectPanel.notice, `${width}px email settings point to the single active recovery action`);
      assert.doesNotMatch(await client.evaluate('document.querySelector("[data-testid=admin-review-queue-dialog]").innerText'), /fixture-provider-detail/, "Recovery guidance omits raw provider diagnostics");
      if (width === 390 || width === 1024 || width === 1280) {
        const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(`/tmp/dbc-admin-inbox-react-${width}-sync-recovery.png`, Buffer.from(screenshot.data, "base64"));
      }
      await pressReviewEscape();
      await wait(30);
      if (width >= 1024) assert(emailRows.box.width > width * 0.4, `${width}px email reader keeps the main workspace dominant`);

      gmailReadinessFixture = false;
      await client.evaluate(`(()=>{const summary=[...document.querySelectorAll('summary')].find(node=>node.innerText.includes('Business email settings'));if(summary?.parentElement?.open)summary.click();document.querySelector('[aria-label="Message channels"] button:nth-child(2)').click()})()`);
      await wait(35);
      gmailReadinessFixture = true;
      await client.evaluate(`document.querySelector('[aria-label="Message channels"] button:last-child').click()`);
      for (let attempt = 0; attempt < 40 && await client.evaluate('document.querySelector("[data-testid=gmail-reconnect-button]")?.disabled !== false'); attempt++) await wait(30);
      await client.evaluate(`document.querySelector('[data-testid="admin-inbox-auxiliary"] [aria-haspopup="dialog"]').click()`);
      for (let attempt = 0; attempt < 30 && !await client.evaluate('!!document.querySelector("[data-testid=admin-review-queue-dialog]")'); attempt++) await wait(30);
      await client.evaluate(`(()=>{const summary=[...document.querySelectorAll('[data-testid="admin-review-queue-dialog"] summary')].find(node=>node.innerText.includes('Business email settings'));summary?.click()})()`);
      assert.equal(await client.evaluate('document.querySelector("[data-testid=gmail-reconnect-button]")?.disabled'), false, `${width}px Gmail reconnect is enabled only after setup readiness returns true`);
      if (width === 390) {
        await client.evaluate(`(() => {
          const schedule=window.setTimeout, fetch=window.fetch.bind(window);
          window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?250:delay,...args);
          window.fetch=(url,options)=>{
            if(url==="/api/admin/gmail/readiness"&&window.__stallGmailSetup){
              window.__stallGmailSetup=false;
              return new Promise((resolve,reject)=>options.signal.addEventListener("abort",()=>{window.__abortedGmailSetup=true;reject(options.signal.reason)},{once:true}));
            }
            return fetch(url,options);
          };
          window.__stallGmailSetup=true;
        })()`);
        const status = `document.querySelector('details[aria-label="Email routing status"] > summary')?.innerText`;
        assert.match(await client.evaluate(status), /Sync needs attention/);
        const openSettings = async () => {
          await client.evaluate(`document.querySelector('[data-testid="admin-inbox-auxiliary"] [aria-haspopup="dialog"]').click()`);
          for (let attempt = 0; attempt < 30 && !await client.evaluate(status); attempt++) await wait(30);
        };
        const resetSettings = async (browserState, receiver) => {
          gmailReceiverFixture = receiver;
          await pressReviewEscape();
          await client.evaluate(`${browserState};document.querySelector('[aria-label="Message channels"] button:nth-child(2)').click()`);
          await wait(35);
          await client.evaluate(`document.querySelector('[aria-label="Message channels"] button:last-child').click()`);
          await openSettings();
        };
        await resetSettings('window.__gmailSyncError=null', true);
        await client.evaluate(`document.querySelector('details[aria-label="Email routing status"] > summary').click()`);
        const retrySetup = `[...document.querySelectorAll('details[aria-label="Email routing status"] button')].find(button=>button.innerText==="Retry setup check")`;
        for (let attempt = 0; attempt < 30 && !await client.evaluate(`Boolean(${retrySetup})`); attempt++) await wait(30);
        assert.equal(await client.evaluate('Boolean(window.__abortedGmailSetup)'), true, "timed-out readiness aborts the pending request");
        assert.match(await client.evaluate('document.querySelector("[data-testid=email-mailbox-connection]").innerText'), /Couldn’t check Gmail setup/);
        assert.equal(await client.evaluate('document.querySelector("[data-testid=gmail-connect-button]").disabled'), true);
        const readyRoute = await client.evaluate('location.href');
        await client.evaluate(`(${retrySetup}).click()`);
        for (let attempt = 0; attempt < 30 && !/Sync configured/.test(await client.evaluate(status) ?? ""); attempt++) await wait(30);
        assert.match(await client.evaluate(status), /Sync configured/);
        assert.equal(await client.evaluate('document.querySelector("[data-testid=gmail-connect-button]").disabled'), false);
        assert.equal(await client.evaluate('location.href'), readyRoute, "retry keeps the current inbox route open");
        const sendStatus = `document.querySelector('[data-testid="gmail-send-readiness"]')?.textContent.trim()`;
        assert.equal(await client.evaluate(sendStatus), "Gmail sending configured");
        await resetSettings('window.__gmailOutboundDisabled=true', true);
        assert.equal(await client.evaluate(sendStatus), "Gmail sending is off", "Inbound sync and a verified alias do not imply outbound sending is enabled");
        await resetSettings('window.__gmailOutboundDisabled=false;window.__gmailOutboundMissing=true', true);
        assert.equal(await client.evaluate(sendStatus), "Gmail sending needs setup", "A verified alias alone does not establish sending readiness");
        await resetSettings('window.__gmailOutboundMissing=false', true);
        await resetSettings('window.__gmailDisconnected=true', true);
        assert.match(await client.evaluate(status), /Gmail disconnected/, "feature flags do not imply a connected inbox");
        await resetSettings('window.__gmailDisconnected=false;window.__gmailWorkerMissing=true', true);
        assert.match(await client.evaluate(status), /Sync needs setup/, "the receiver cannot replace a missing worker");
        await resetSettings('window.__gmailWorkerMissing=false', false);
        for (let attempt = 0; attempt < 30 && !/Sync needs setup/.test(await client.evaluate(status) ?? ""); attempt++) await wait(30);
        assert.match(await client.evaluate(status), /Sync needs setup/, "the worker flag does not imply the separate website receiver is enabled");
        await resetSettings('window.__gmailWorkerMissing=false', true);
        for (let attempt = 0; attempt < 30 && !/Sync configured/.test(await client.evaluate(status) ?? ""); attempt++) await wait(30);
        assert.match(await client.evaluate(status), /Sync configured/);
        await resetSettings('window.__gmailSyncError="Gmail API request failed (429) fixture-provider-detail"', true);
        let gmailDialog = await client.evaluate('document.querySelector("[data-testid=admin-review-queue-dialog]")?.innerText');
        assert.match(gmailDialog, /Incoming Gmail is delayed[\s\S]*retry automatically/);
        assert.doesNotMatch(gmailDialog, /fixture-provider-detail/);
        assert.equal(await client.evaluate('Boolean(document.querySelector("[data-testid=gmail-reconnect-button]"))'), false, "A temporary backoff has no reconnect shortcut");
        assert.doesNotMatch(gmailDialog, /Last completed inbox sync/, "An old attempt is not shown as a completed sync");
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="gmail-sync-open-inbox"]')?.href`),
          "https://mail.google.com/mail/?authuser=info%40dbcinemarentals.com#inbox", "Staff can work directly from Gmail while sync retries");
        await resetSettings('window.__gmailVerifiedSyncAt=1796073000000;window.__gmailSyncError="Gmail API resource unavailable (404: message list). fixture-provider-detail"', true);
        gmailDialog = await client.evaluate('document.querySelector("[data-testid=admin-review-queue-dialog]")?.innerText');
        assert.match(gmailDialog, /Gmail message listing unavailable/);
        assert.match(gmailDialog, /Last completed inbox sync/);
        assert.equal(await client.evaluate(`document.querySelector('[data-testid="gmail-sync-completed-at"]')?.dateTime`),
          "2026-11-30T21:10:00.000Z");
        assert.doesNotMatch(gmailDialog, /fixture-provider-detail/);
        await resetSettings('window.__gmailSyncError="History checkpoint expired; historical recovery is required."', true);
        gmailDialog = await client.evaluate('document.querySelector("[data-testid=admin-review-queue-dialog]")?.innerText');
        assert.match(gmailDialog, /Gmail history needs recovery/);
        assert.doesNotMatch(gmailDialog, /Incoming Gmail is delayed/);
        assert.equal(await client.evaluate('Boolean(document.querySelector("[data-testid=gmail-reconnect-button]"))'), false, "An expired history checkpoint does not ask staff to reconnect");
        gmailReadinessMissing = true;
        await resetSettings('window.__gmailInboundDisabled=true;window.__gmailSyncError="Gmail API resource unavailable (404: mailbox profile). fixture-provider-detail"', false);
        assert.match(await client.evaluate(status), /Inbound sync off/, "A stored provider error does not take priority over disabled inbound sync");
        await client.evaluate(`document.querySelector('details[aria-label="Email routing status"] > summary').click()`);
        const missingCheck = `document.querySelector('[data-testid="email-mailbox-connection"]')?.innerText`;
        for (let attempt = 0; attempt < 30 && !/missing the Gmail setup check/.test(await client.evaluate(missingCheck) ?? ""); attempt++) await wait(30);
        const missingText = await client.evaluate(missingCheck);
        assert.match(missingText, /This site version is missing the Gmail setup check/);
        assert.match(missingText, /Incoming Gmail sync is off/);
        assert.doesNotMatch(missingText, /Retry setup check|fixture-provider-detail/);
        assert.equal(await client.evaluate('Boolean(document.querySelector("[data-testid=gmail-reconnect-button]"))'), false);
        assert.equal(await client.evaluate(`[...document.querySelectorAll('[data-testid="email-mailbox-connection"] a')].find(link=>link.textContent==="Open Gmail inbox")?.href`),
          "https://mail.google.com/mail/?authuser=info%40dbcinemarentals.com#inbox");
        gmailReadinessMissing = false;
        await resetSettings('window.__gmailInboundDisabled=false', false);
        await resetSettings('window.__gmailSyncError="Gmail API resource unavailable (404: mailbox profile). fixture-provider-detail"', false);
      }
      await pressReviewEscape();
      await wait(30);
      if (width === 390 || width === 1024 || width === 1280) {
        const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(`/tmp/dbc-admin-inbox-react-${width}-email-list.png`, Buffer.from(screenshot.data, "base64"));
      }
      await client.evaluate(`(() => {
        window.__mutationCalls=[];
        window.__emailStatusFixture=${width === 390};
        window.__stalledEmailMarkRead=${width === 390 ? '"fixture-email-1"' : 'null'};
        if(window.__stalledEmailMarkRead) {
          const schedule=window.setTimeout;
          window.setTimeout=(run,delay,...args)=>schedule(run,delay===45000?150:delay,...args);
        }
        document.querySelector('[data-testid="admin-email-thread-row"]').click();
      })()`);
      for (let attempt = 0; attempt < 30 && !await client.evaluate("!!document.querySelector('section[aria-label=\"Email conversation\"]')"); attempt++) await wait(30);
      for (let attempt = 0; attempt < 30 && !await client.evaluate('window.__mutationCalls?.some(call=>call.ref==="emailInbox.markRead"&&call.args.threadId==="fixture-email-1")'); attempt++) await wait(30);
      const reader = await client.evaluate(`(()=>{const root=document.querySelector('#messages'),overview=root?.firstElementChild,pane=document.querySelector('[data-testid="admin-inbox-conversation-pane"]'),thread=document.querySelector('section[aria-label="Email conversation"]'),send=thread?.querySelector('button[type="submit"]'),chat=[...thread?.querySelectorAll('button')||[]].find(b=>/Open renter chat|Open rental conversation/.test(b.innerText));return {docWidth:document.documentElement.scrollWidth,conversationOpen:root?.dataset.conversationOpen,overviewDisplay:overview&&getComputedStyle(overview).display,overviewHeight:overview?.getBoundingClientRect().height,paneDisplay:getComputedStyle(pane).display,paneWidth:pane.getBoundingClientRect().width,thread:!!thread,send:!!send,chat:!!chat,visibleMessage:thread?.innerText.includes('Can I collect the kit at 10?'),back:[...document.querySelectorAll('button')].some(b=>b.innerText.includes('All emails')&&getComputedStyle(b).display!=='none')}})()`);
      assert.equal(reader.docWidth, width, `${width}px selected email has no horizontal clipping`);
      assert(reader.thread && reader.send && reader.chat && reader.visibleMessage, `${width}px email read/reply and renter-chat actions stay available`);
      assert.match(await client.evaluate(`document.querySelector('[aria-label="Email conversation"] article time')?.textContent ?? ''`), /11:59/, "Email times use London time even when the device is elsewhere");
      const emailHeader = await client.evaluate(`(()=>{const header=document.querySelector('[aria-label="Email conversation"] header'),badge=[...header.querySelectorAll('div')].find(el=>el.children.length===1&&el.textContent.trim()==='✉ Email');return {badgeVisible:!!badge&&badge.getClientRects().length>0,headerWidth:header.clientWidth,scrollWidth:header.scrollWidth}})()`);
      assert.equal(emailHeader.badgeVisible, false, `${width}px the email reader avoids a redundant channel badge`);
      assert(emailHeader.scrollWidth <= emailHeader.headerWidth + 1, `${width}px email header has no horizontal clipping: ${JSON.stringify(emailHeader)}`);
      const emailMessageLayout = await client.evaluate(`(()=>{const thread=document.querySelector('[aria-label="Email conversation"]'),message=thread.querySelector('article'),send=thread.querySelector('button[type="submit"]');return {subjectMentions:thread.innerText.split('Pickup time question').length-1,messageFits:message.scrollWidth<=message.clientWidth,sendHeight:send.getBoundingClientRect().height}})()`);
      assert.equal(emailMessageLayout.subjectMentions, 1, `${width}px reader shows the thread subject once`);
      assert(emailMessageLayout.messageFits, `${width}px long unbroken references wrap within the message`);
      assert(emailMessageLayout.sendHeight >= 44, `${width}px email reply has a touch-sized send action: ${JSON.stringify(emailMessageLayout)}`);
      assert.equal(await client.evaluate('window.__mutationCalls?.filter(call=>call.ref==="emailInbox.markRead"&&call.args.threadId==="fixture-email-1").length'), 1, `${width}px opening an unread email acknowledges that exact thread once`);
      assert.equal(await client.evaluate("location.search + location.hash"), "?emailThread=fixture-email-1#messages", "Opening an email saves the exact thread route");
      if (width === 390) {
        await wait(250);
        const statusLabels = await client.evaluate(`[...document.querySelectorAll('[aria-label="Email conversation"] article')].slice(1).map(article=>article.innerText)`);
        assert.match(statusLabels[0],/Email not sent/, "A failed outgoing email clearly identifies an unsent reply");
        assert.match(statusLabels[0],/Time unavailable/, "An invalid stored timestamp does not crash the inbox");
        assert.match(statusLabels[1],/Accepted by Gmail · delivery unconfirmed/, "A Gmail send receipt does not imply delivery");
        assert.match(statusLabels[2],/Needs a team reply/, "Inbound handoff is labeled in plain language");
        assert(await client.evaluate(`[...document.querySelectorAll('[aria-label="Email conversation"] header button')].some(button=>button.innerText==="Mark as read")`),"A failed read marker exposes a separate retry next to the email details");
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[aria-label="Email conversation"] form').innerText`),/unread marker/,"Read failure does not appear as a reply error");
        await client.evaluate(`window.__stalledEmailMarkRead=null;window.__finishEmailRead();[...document.querySelectorAll('[aria-label="Email conversation"] header button')].find(button=>button.innerText==="Mark as read").click()`);
        await wait(40);
        assert.equal(await client.evaluate('window.__mutationCalls.filter(call=>call.ref==="emailInbox.markRead"&&call.args.threadId==="fixture-email-1").length'),2,"Retry only marks the exact selected email as read");
        assert.doesNotMatch(await client.evaluate(`document.querySelector('[aria-label="Email conversation"] header').innerText`),/Couldn’t mark as read/,"Successful retry clears the notice");
      }
      if (mobile) assert(reader.back, `${width}px selected email keeps a visible route back to the list`);
      if (mobile) assert.equal(reader.overviewDisplay, "none", `${width}px selected email gives its viewport height to the conversation and reply composer: ${JSON.stringify(reader)}`);
      if (width === 390 || width === 1024 || width === 1280) {
        const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(`/tmp/dbc-admin-inbox-react-${width}-email-selected.png`, Buffer.from(screenshot.data, "base64"));
      }
      if (width === 390) {
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText.includes('All emails')).click()`);
        await wait(40);
        await client.evaluate(`(() => {
          const schedule=window.setTimeout;
          window.setTimeout=(run,delay,...args)=>schedule(run,delay===15000?150:delay,...args);
          window.__threadReadStalled="fixture-email-1";
          window.__mutationCalls=[];
          document.querySelector('[data-testid="admin-email-thread-row"]').click();
        })()`);
        await wait(250);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-inbox-conversation-pane"] [role="alert"]')?.innerText || ""`),/couldn’t load this email/i, "The inbox remains mounted and explains the failed thread");
        fs.writeFileSync("/tmp/dbc-admin-inbox-email-read-retry-390.png", Buffer.from((await client.cmd("Page.captureScreenshot", { format: "png" })).data, "base64"));
        assert.equal(await client.evaluate('window.__mutationCalls.length'),0,'An unread marker cannot be cleared when the thread failed to open');
        await client.evaluate(`(() => {
          const retry = [...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText==="Retry loading email");
          retry.focus();
          retry.click();
        })()`);
        await wait(40);
        assert.match(await client.evaluate(`document.querySelector('[aria-label="Email conversation"]')?.innerText || ""`),/Riley Chen/,"Retry reloads the same email without leaving it");
        assert.equal(await client.evaluate(`document.activeElement===document.querySelector('[aria-label="Email conversation"] h3')`),true,"The recovered email heading receives focus after a keyboard retry");
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText.includes('All emails')).click()`);
        await wait(40);
        assert.equal(await client.evaluate(`document.querySelectorAll('[data-testid="admin-email-thread-row"]').length`),1,"Admin can return to the inbox and try again");
        await client.evaluate(`window.__longEmailThread=true;document.querySelector('[data-testid="admin-email-thread-row"]').click()`);
        await wait(60);
        const emailLog = 'document.querySelector("[aria-label=\\\"Email conversation\\\"] article")?.parentElement';
        assert(await client.evaluate(`(()=>{const log=${emailLog};return log && log.scrollHeight-log.scrollTop-log.clientHeight<2 && log.lastElementChild.innerText.includes("Thread message 28")})()`),"Opening a long email thread shows its latest reply above the composer");
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height: 480, deviceScaleFactor: 1, mobile: true });
        await client.evaluate(`document.querySelector('#email-owner-reply').style.height='440px'`);
        await wait(60);
        const compactEmail = await client.evaluate(`(()=>{const log=${emailLog},send=document.querySelector('#email-owner-reply').form.querySelector('button[type="submit"]');return {history:log.clientHeight,sendBottom:send.getBoundingClientRect().bottom,viewport:innerHeight}})()`);
        assert(compactEmail.history >= 48 && compactEmail.sendBottom <= compactEmail.viewport, `An enlarged reply on a short screen leaves the conversation and Send action visible: ${JSON.stringify(compactEmail)}`);
        await client.evaluate(`document.querySelector('#email-owner-reply').style.removeProperty('height')`);
        await client.cmd("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: true });
        await client.evaluate(`(${emailLog}).scrollTop=12;(${emailLog}).dispatchEvent(new Event('scroll'));window.__newEmailInThread=true`);
        await client.evaluate(`(()=>{const draft=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(draft,"Working draft");draft.dispatchEvent(new Event("input",{bubbles:true}));})()`);
        await wait(50);
        assert(await client.evaluate(`(()=>{const log=${emailLog};return log?.scrollTop===12 && log.lastElementChild.innerText.includes("A new email just arrived")})()`),"A new email does not pull the reader away from older messages");
        await client.evaluate(`(() => {
          const schedule=window.setTimeout;
          window.setTimeout=(run,delay,...args)=>schedule(run,delay===45000||delay===15000?150:delay,...args);
          window.__previousEmailPageStalled=true;
          document.querySelector('[data-testid="load-older-emails"]').click();
        })()`);
        await wait(250);
        assert.match(await client.evaluate(`document.querySelector('[data-testid="load-older-emails"]').innerText`),/Retry loading earlier emails/);
        await client.evaluate(`window.__previousEmailPageStalled=false;window.__finishPreviousEmailPage();`);
        assert.doesNotMatch(await client.evaluate(`(${emailLog}).innerText`),/An earlier email/);
        await client.evaluate(`document.querySelector('[data-testid="load-older-emails"]').click()`);
        await wait(60);
        assert.match(await client.evaluate(`(${emailLog}).innerText`),/An earlier email/);
        assert.equal(await client.evaluate(`document.querySelector('#email-owner-reply').value`),"Working draft","History recovery preserves the reply draft");
        await client.evaluate(`(()=>{const draft=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(draft,"");draft.dispatchEvent(new Event("input",{bubbles:true}));window.__longEmailThread=false;window.__newEmailInThread=false;[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText.includes('All emails')).click()})()`);
      }
      await client.evaluate(`document.querySelector('[aria-label="Message channels"] button:first-child').click()`);
      await wait(40);
      const rentalRow = await client.evaluate(`(()=>[...document.querySelectorAll('[data-testid="admin-rental-conversation-row"]')].map(node=>node.innerText).join(" | "))()`);
      if (!rentalRow) {
        const rowSummary = await client.evaluate(`(()=>({labels:[...document.querySelectorAll('button')].map(node=>node.innerText).filter(Boolean).slice(0,30),body:document.body.innerText.slice(-1000)}))()`);
        throw new Error(`Synthetic rental row missing: ${JSON.stringify(rowSummary)}`);
      }
      await client.evaluate(`(()=>{const row=[...document.querySelectorAll('[data-testid="admin-rental-conversation-row"]')].find(node=>node.innerText.includes("Jordan Blake"));row?.click()})()`);
      await wait(40);
      assert.equal(await client.evaluate('!!document.querySelector("[data-testid=mock-open-rental-email]")'), true, `${width}px selected rental composer exposes the mocked email-thread check action`);
      await client.evaluate('document.querySelector("[data-testid=mock-gaffer-open-credit]").click()');
      assert.deepEqual(await client.evaluate('window.__accountControl'),{accountId:"fixture-account-2",bookingId:"fixture-booking-1",email:"jordan@example.invalid",controlId:"credits"},"The account control uses the renter’s verified account email, including when checkout used an older address");
      await client.evaluate(`document.querySelector('[aria-controls="fixture-rental-tools"]').click()`);
      assert.equal(await client.evaluate(`!!document.querySelector('[data-testid="embedded-verification-archive"]')`), false, `${width}px Messages does not load a duplicate private account archive`);
      await client.evaluate(`document.querySelector('[data-testid="admin-inbox-open-documents"]').click()`);
      assert.deepEqual(await client.evaluate('window.__accountControl'),{accountId:"fixture-account-2",bookingId:"fixture-booking-1",email:"jordan@example.invalid",controlId:"documents"},`${width}px the only verification-document entry routes to the selected Customers profile`);
      if (width === 390) {
        await client.evaluate('document.querySelector("[data-testid=mock-gaffer-open-extension]").click()');
        await wait(50);
        assert.equal(await client.evaluate('document.activeElement?.dataset.testid'), "rental-extension-panel", "Gaffer opens the exact extension control in the mobile rental drawer");
        assert.equal(await client.evaluate('document.querySelector("[data-testid=rental-extension-panel]").parentElement.open'), true, "The extension control’s collapsed section expands");
        assert.equal(await client.evaluate('document.querySelector("[data-testid=inbox-manage-rental]").open'), false, "Opening extensions does not expand unrelated rental actions");
        await client.evaluate('document.querySelector("[data-testid=mock-review-equipment]").click()');
        await wait(50);
        assert.equal(await client.evaluate('document.querySelector("#fixture-rental-tools").hidden'), false, "Review requested gear opens the mobile rental controls drawer");
        assert.equal(await client.evaluate('document.querySelector("[data-testid=inbox-manage-rental]").open'), true, "Review requested gear expands rental management");
        assert.match(await client.evaluate('document.querySelector("[data-testid=fixture-requested-gear]")?.innerText || ""'),/fixture-booking-1 · fixture-gear-enquiry/,"The drawer receives the exact booking and requested gear message");
        await client.evaluate('document.querySelector("[data-testid=mock-gaffer-open-return]").click()');
        await wait(50);
        assert.match(await client.evaluate('document.body.innerText'), /Finish or close the current rental form first/, "A shortcut to a disabled action explains the open form conflict immediately");
        assert.equal(await client.evaluate('Boolean(document.querySelector("[data-testid=fixture-requested-gear]"))'), true, "The existing form stays open");
        await client.evaluate(`(() => {
          const original = window.setTimeout;
          window.setTimeout = (action, delay, ...args) => original(action, delay === 5000 ? 50 : delay, ...args);
          document.querySelector("[data-testid=mock-gaffer-open-missing]").click();
          original(() => {window.setTimeout = original;}, 150);
        })()`);
        for (let attempt = 0; attempt < 20 && !await client.evaluate('document.body.innerText.includes("“Pickup correction” is unavailable")'); attempt++) await wait(30);
        assert.match(await client.evaluate('document.body.innerText'), /“Pickup correction” is unavailable for this rental/, "The notice names the missing control");
      }
      await client.evaluate('document.querySelector("[data-testid=mock-gaffer-draft-return]").click()');
      await wait(50);
      assert.deepEqual(await client.evaluate('JSON.parse(window.__returnDraft || "null")'), {sendReviewRequest:false}, "Inbox passes the return draft to the selected rental form");
      for (const [kind, expected] of [["late",{days:2,returnDate:"2030-01-03",returnTime:"10:00"}],["cancel",{choice:"refund",reason:"Customer requested"}],["removal",{index:0,identity:"fixture-camera",title:"Camera"}]]) {
        await client.evaluate(`document.querySelector('[data-testid="mock-gaffer-draft-${kind}"]').click()`);
        await wait(50);
        const value = await client.evaluate(`window.__${kind === "cancel" ? "cancellation" : kind}Draft`);
        assert.deepEqual(typeof value === "string" ? JSON.parse(value) : value, expected, `Inbox passes the ${kind} draft to the selected rental form`);
      }
      const beforePriceShortcut = await client.evaluate('window.__mutationCalls?.length ?? 0');
      await client.evaluate('document.querySelector("[data-testid=mock-gaffer-open-rental-price]").click()');
      await wait(50);
      assert.deepEqual(await client.evaluate(`(() => {
        const price = document.querySelector('[data-testid="rental-price-adjustment-tools"]');
        const group = price?.closest('[data-testid="rental-action-group-payment"]');
        return {count:document.querySelectorAll('[data-testid="rental-price-adjustment-tools"]').length, priceOpen:price?.open, groupOpen:group?.open, focused:document.activeElement === price?.querySelector("summary"), inputVisible:!!price?.querySelector('input')?.getClientRects().length};
      })()`), {count:1,priceOpen:true,groupOpen:true,focused:true,inputVisible:true}, `${width}px the price shortcut reveals and focuses the only price form inside the rental payments group`);
      assert.equal(await client.evaluate('window.__mutationCalls?.length ?? 0'), beforePriceShortcut, "Opening the price form cannot write to a rental");
      await client.evaluate('document.querySelector("[data-testid=mock-open-rental-email]").click()');
      for (let attempt = 0; attempt < 30 && !await client.evaluate('document.querySelector("[data-testid=admin-email-thread-row][aria-current=true]")?.innerText.includes("Jordan Blake")'); attempt++) await wait(30);
      const openedRentalEmail = await client.evaluate(`(()=>({stage:document.querySelector('#root > section')?.dataset.stage,selected:[...document.querySelectorAll('[data-testid="admin-email-thread-row"]')].find(node=>node.getAttribute('aria-current')==='true')?.innerText||'',reader:document.querySelector('section[aria-label="Email conversation"]')?.innerText||''}))()`);
      assert.equal(openedRentalEmail.stage, "emails", `${width}px exact email-thread check navigates to the email inbox`);
      assert.match(openedRentalEmail.selected, /Jordan Blake/, `${width}px exact renter email thread is selected rather than redirected to the renter chat`);
      assert.match(openedRentalEmail.reader, /Open rental conversation/, `${width}px the selected thread exposes its linked rental email content for delivery verification`);
      const emailReadBadges = await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-email-thread-row"]')].map(row=>({name:row.querySelector('[data-testid="admin-email-sender"]')?.innerText,badge:row.querySelector('[data-testid="admin-email-unread"]')?.getAttribute('aria-label')}))`);
      assert.equal(emailReadBadges.find(row=>row.name==="Jordan Blake")?.badge,undefined,"Mirrored rental email does not show a second unread badge");
      if (width !== 390) {
        assert.equal(emailReadBadges[0].name,"Riley Chen","The unread standalone email stays above the mirrored rental email");
        assert.equal(emailReadBadges[0].badge,"1 unread email message","The standalone email badge explicitly labels its unread count");
      }
      assert.equal(await client.evaluate("location.search + location.hash"), "?emailThread=fixture-email-rental-1#messages", "Opening the rental’s matching email saves its email route");
      if (width === 1024) {
        await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,"riley@example.invalid");input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        const searchNames = await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-email-sender"]')].map(node=>node.innerText)`);
        assert.deepEqual(searchNames, ["Riley Chen"], "A pinned rental email that merely mentions an address is excluded from an exact email search");
        await client.evaluate(`(()=>{const input=document.querySelector('[aria-label="Search email conversations"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,"");input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      }
      if (width === 390) {
        await client.evaluate(`window.__rentalEmailLookupError=true;document.querySelector('[aria-label="Message channels"] button:first-child').click()`);
        await wait(40);
        await client.evaluate(`document.querySelector('[data-testid="admin-rental-conversation-row"]').click()`);
        await wait(40);
        await client.evaluate(`document.querySelector('[data-testid="mock-open-rental-email"]').click()`);
        await wait(40);
        const exactEmailRetry = () => client.evaluate(`[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].some(button=>button.innerText==="Retry finding rental email")`);
        assert(await exactEmailRetry(),"A failed exact rental-email lookup offers an in-place retry");
        await client.evaluate(`window.__rentalEmailLookupError=false;[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText==="Retry finding rental email").click()`);
        await wait(40);
        assert.equal(await client.evaluate("location.search + location.hash"), "?emailThread=fixture-email-rental-1#messages", "Retry opens the exact rental email");
        await client.evaluate(`window.__missingRentalEmail=true;document.querySelector('[aria-label="Message channels"] button:first-child').click()`);
        await wait(40);
        await client.evaluate(`document.querySelector('[data-testid="admin-rental-conversation-row"]').click()`);
        await wait(40);
        await client.evaluate(`document.querySelector('[data-testid="mock-open-rental-email"]').click()`);
        await wait(40);
        const missing = await client.evaluate(`(()=>{const pane=document.querySelector('[data-testid="admin-inbox-conversation-pane"]');return {visible:pane.getClientRects().length>0,text:pane.innerText,back:[...pane.querySelectorAll('button')].some(button=>button.innerText.includes('All emails')&&button.getClientRects().length>0)}})()`);
        assert(missing.visible, 'Mobile exposes the exact rental-email lookup result');
        assert.match(missing.text, /No linked rental email found/);
        assert(missing.back, 'Mobile offers a clear route back to the email list after lookup failure');
        assert(await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].some(button=>button.innerText==="Search for renter email")`),"The missing-link state offers a prefilled search");
        await client.evaluate(`window.__missingRentalEmail=false;[...document.querySelectorAll('[data-testid="admin-inbox-conversation-pane"] button')].find(button=>button.innerText==="Search for renter email").click()`);
        await wait(40);
        assert.equal(await client.evaluate(`document.querySelector('#messages').dataset.conversationOpen`), "false");
        assert.equal(await client.evaluate(`document.querySelector('[aria-label="Search email conversations"]').value`),"jordan@example.invalid","The email directory opens with the exact renter’s address already entered");
        assert.match(await client.evaluate(`document.querySelector('[data-testid="admin-email-thread-row"]')?.innerText || ""`),/Jordan Blake/,"Exact email search finds the thread independently of the recent inbox page");
        await client.evaluate(`window.__searchInput("Search email conversations","")`);
      }
      if (width === 1280) {
        const draftText = "Jordan, your collection is at 10.";
        const leaveWarning = `!window.dispatchEvent(new Event('beforeunload',{cancelable:true}))`;
        await client.evaluate(`(()=>{const draft=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(draft,${JSON.stringify(draftText)});draft.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        assert.equal(await client.evaluate(leaveWarning),true,"The browser can warn about a draft before reloading");
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-email-thread-row"]')].find(row=>row.innerText.includes('Riley Chen')).click()`);
        assert.equal(await client.evaluate("document.querySelector('#email-owner-reply').value"), "", "An unsent rental email never carries into another renter’s reply");
        assert.equal(await client.evaluate(leaveWarning),true,"A draft in a different thread still protects against reloading");
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-email-thread-row"]')].find(row=>row.innerText.includes('Jordan Blake')).click()`);
        assert.equal(await client.evaluate("document.querySelector('#email-owner-reply').value"), draftText, "Returning to the thread restores its own draft");
        await client.evaluate(`document.querySelector('[aria-label="Message channels"] button:nth-child(2)').click()`);
        await wait(35);
        await client.evaluate(`document.querySelector('[aria-label="Message channels"] button:last-child').click()`);
        await wait(35);
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-email-thread-row"]')].find(row=>row.innerText.includes('Jordan Blake')).click()`);
        assert.equal(await client.evaluate("document.querySelector('#email-owner-reply').value"), draftText, "Switching channels keeps the original email draft");
        await client.evaluate(`(()=>{const form=document.querySelector('#email-owner-reply').form;form.requestSubmit();form.requestSubmit()})()`);
        assert.equal(await client.evaluate("window.__emailReplies.length"), 1, "Rapid submit sends just one request");
        assert.equal(await client.evaluate("window.__emailReplies[0].args.threadId"), "fixture-email-rental-1");
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-email-thread-row"]')].find(row=>row.innerText.includes('Riley Chen')).click();window.__emailReplies[0].resolve({ok:false,alreadySent:true})`);
        await wait(30);
        assert.doesNotMatch(await client.evaluate("document.querySelector('[aria-label=\"Email conversation\"]').innerText"), /Send the same reply again/, "Another thread’s pending send never adds a confirmation to the visible composer");
        await client.evaluate(`[...document.querySelectorAll('[data-testid="admin-email-thread-row"]')].find(row=>row.innerText.includes('Jordan Blake')).click()`);
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText==="Send the same reply again").click()`);
        assert(await client.evaluate('window.__emailReplies[1].args.forceRepeat'),"The explicitly confirmed repeat is sent as such");
        assert.notEqual(await client.evaluate('window.__emailReplies[1].args.replyId'),await client.evaluate('window.__emailReplies[0].args.replyId'),"An explicitly new repeat uses its own request ID");
        await client.evaluate('window.__emailReplies[1].resolve({ok:false,uncertain:true})');
        await wait(30);
        await client.evaluate(`[...document.querySelectorAll('button')].find(button=>button.innerText==="Send the same reply again").click()`);
        assert.equal(await client.evaluate('window.__emailReplies[2].args.replyId'),await client.evaluate('window.__emailReplies[1].args.replyId'),"Retrying an uncertain repeat reuses the repeat request ID");
        await client.evaluate(`(()=>{const draft=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(draft,"New draft while the earlier send runs.");draft.dispatchEvent(new Event('input',{bubbles:true}));window.__emailReplies[2].resolve({ok:false,uncertain:true});})()`);
        await wait(30);
        assert.equal(await client.evaluate("document.querySelector('#email-owner-reply').value"),"New draft while the earlier send runs.","The latest draft survives the earlier send response");
        assert.doesNotMatch(await client.evaluate("document.querySelector('#email-owner-reply').form.innerText"),/The email reply could not be sent/,"An old reply failure does not read as a failure of a new unsent draft");
        assert.match(await client.evaluate("document.querySelector('#email-owner-reply').form.innerText"),/The earlier email may have reached the renter/,"An uncertain response remains distinct from a definite failure after the draft changes");
        await client.evaluate(`document.querySelector('#email-owner-reply').form.requestSubmit();window.__emailReplies[3].resolve({ok:true})`);
        await wait(40);
        assert.match(await client.evaluate("document.querySelector('#email-owner-reply').form.innerText"),/Email accepted by provider/,"The composer confirms a successful send while the thread timeline catches up");
        assert.equal(await client.evaluate("document.querySelector('#email-owner-reply').value"),"","A confirmed send clears only the submitted draft");
        assert.equal(await client.evaluate(leaveWarning),false,"After confirmed delivery acceptance and a cleared draft the unload warning is removed");
        await client.evaluate(`(()=>{const draft=document.querySelector('#email-owner-reply');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(draft,${JSON.stringify(draftText)});draft.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        assert.doesNotMatch(await client.evaluate("document.querySelector('#email-owner-reply').form.innerText"),/Email accepted by provider/,"The receipt does not appear to apply to the next draft");
        await client.evaluate(`(() => {
          const originalSetTimeout = window.setTimeout;
          window.setTimeout = (callback, delay, ...args) =>
            originalSetTimeout(callback, delay === 45_000 ? 50 : delay, ...args);
          document.querySelector('#email-owner-reply').form.requestSubmit();
          window.setTimeout = originalSetTimeout;
        })()`);
        await wait(100);
        assert.match(await client.evaluate("document.querySelector('#email-owner-reply').form.innerText"),/Retry this draft to check the same send/,"A silent send returns control and explains that retry checks the same attempt");
        assert.equal(await client.evaluate("document.querySelector('#email-owner-reply').value"),draftText,"A send deadline keeps the draft");
        await client.evaluate(`document.querySelector('#email-owner-reply').form.requestSubmit()`);
        assert.deepEqual(await client.evaluate("window.__emailReplies[5].args"),await client.evaluate("window.__emailReplies[4].args"),"A deadline retry sends the exact same request ID, recipient thread and text");
        await client.evaluate(`window.__emailReplies[4].resolve({ok:true})`);
        await wait(30);
        assert.equal(await client.evaluate("document.querySelector('#email-owner-reply').value"),draftText,"A late acknowledgement from the expired browser wait cannot clear the draft");
        await client.evaluate(`window.__emailReplies[5].resolve({ok:true})`);
        await wait(30);
        assert.equal(await client.evaluate("document.querySelector('#email-owner-reply').value"),"","Only the current retry acknowledgement clears the draft");
        await client.evaluate(`(() => {
          const draft = document.querySelector('#email-owner-reply');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(draft, ${JSON.stringify(draftText)});
          draft.dispatchEvent(new Event('input', { bubbles: true }));
        })()`);
      }
      if (width === 390 || width === 1280) {
        const screenshot = await client.cmd("Page.captureScreenshot", { format: "png" });
        fs.writeFileSync(`/tmp/dbc-admin-inbox-react-${width}-rental-email-check.png`, Buffer.from(screenshot.data, "base64"));
      }
      await client.evaluate(`document.querySelector('[aria-label="Message channels"] button:first-child').click()`);
      console.log(`PASS actual RentalInbox ${width}px responsive email flow`);
    }
    await client.cmd("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:true });
    await client.evaluate("window.__revealDirectEmail=false;window.openAccountRentalEmail()");
    for(let attempt=0;attempt<30&&!await client.evaluate(`document.querySelector('[aria-label="Email conversation"]')?.innerText.includes('Jordan Blake')`);attempt++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Email conversation"]')?.innerText || ""`),/Jordan Blake.*Open rental conversation/s,"The account workspace opens the exact rental email even when the inbox page omits it");
    assert.equal(await client.evaluate("document.querySelector('#email-owner-reply').value"), "Jordan, your collection is at 10.", "The same workspace remembers the unsent draft");
    await client.evaluate('window.openAccountRentalEmail("another-admin-token")');
    for(let attempt=0;attempt<30&&!await client.evaluate(`!!document.querySelector('#email-owner-reply') && document.querySelector('#email-owner-reply').value === ""`);attempt++)await wait(30);
    assert.equal(await client.evaluate("document.querySelector('#email-owner-reply').value"), "", "Drafts and retry state stay private to their admin session");
    await client.cmd("Page.reload");
    for(let attempt=0;attempt<50&&!await client.evaluate(`document.querySelector('[aria-label="Email conversation"]')?.innerText.includes('Jordan Blake')`);attempt++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('[aria-label="Email conversation"]')?.innerText || ""`),/Jordan Blake.*Open rental conversation/s,"Refreshing restores the exact rental email from its URL");
    const requestUrl = new URL("/admin?rental=fixture-booking-1&message=fixture-timing-request-message#messages", await client.evaluate("location.origin"));
    await client.cmd("Page.navigate", {url:requestUrl.href});
    for(let attempt=0;attempt<50&&!await client.evaluate(`!!document.querySelector('[data-testid="mock-request-history-target"]')`);attempt++)await wait(30);
    assert.equal(await client.evaluate(`document.querySelector('[data-testid="mock-request-history-target"]')?.innerText`),"fixture-timing-request-message","A notification URL opens its exact rental message after a cold navigation");
    const emailAlertUrl=new URL("/admin?emailThread=fixture-email-1&message=fixture-older-alert-message#messages",requestUrl.origin);
    await client.cmd("Page.navigate",{url:emailAlertUrl.href});
    for(let attempt=0;attempt<80&&!await client.evaluate(`document.activeElement?.dataset.emailMessageId==='fixture-older-alert-message'`);attempt++)await wait(30);
    assert.equal(await client.evaluate(`document.activeElement?.dataset.emailMessageId`),"fixture-older-alert-message","A notification URL opens the exact older email after a cold navigation");
    assert.equal(await client.evaluate('window.__mutationCalls?.some(call=>call.ref==="adminNotifications.acknowledge"||call.ref==="emailInbox.markRead")??false'),false,"Opening a message-only URL does not acknowledge the alert or newer inbox mail");
    await client.cmd("Page.reload");
    for(let attempt=0;attempt<80&&!await client.evaluate(`document.activeElement?.dataset.emailMessageId==='fixture-older-alert-message'`);attempt++)await wait(30);
    assert.equal(await client.evaluate(`document.activeElement?.dataset.emailMessageId`),"fixture-older-alert-message","Refreshing restores the exact older email");
    await client.evaluate(`document.querySelector('[data-email-thread-id="fixture-email-1"]').click()`);
    assert.equal(await client.evaluate(`!!document.querySelector('[data-email-message-id="fixture-older-alert-message"]')`),false,"Selecting the same email in the directory leaves its historical alert view");
    assert.equal(await client.evaluate("location.search + location.hash"),"?emailThread=fixture-email-1#messages","Directory selection restores the ordinary thread URL");
    emailAlertUrl.searchParams.set("message", "fixture-unavailable-message");
    await client.cmd("Page.navigate",{url:emailAlertUrl.href});
    for(let attempt=0;attempt<80&&!await client.evaluate(`!!document.querySelector('[data-testid="alert-open-status"]')`);attempt++)await wait(30);
    assert.match(await client.evaluate(`document.querySelector('[data-testid="alert-open-status"]')?.innerText`),/The linked email is unavailable/i);
    await client.evaluate(`[...document.querySelectorAll('[data-testid="alert-open-status"] button')].find(button=>button.innerText==="Open latest emails").click()`);
    assert.equal(await client.evaluate("location.search + location.hash"),"?emailThread=fixture-email-1#messages","An unavailable direct link opens its current thread on request");
    assert.equal(await client.evaluate('window.__mutationCalls.some(call=>call.ref==="adminNotifications.acknowledge")'),false,"Opening the thread from an unavailable direct link does not acknowledge an alert");
    console.log("PASS browser fixture used synthetic inbox data only; no provider or live account was accessed.");
  } finally {
    if (client) { client.close(); await fetch(`${process.env.DBC_CDP_URL}/json/close/${client.tabId}`).catch(() => {}); }
    if (chrome.exitCode === null) { const exited = new Promise(resolve => chrome.once("exit", resolve)); chrome.kill(); await exited; }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await fs.promises.rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
