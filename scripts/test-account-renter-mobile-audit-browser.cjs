const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const membershipSource = fs.readFileSync(path.join(__dirname, "test-membership-browser.cjs"), "utf8");
const connect = new Function("require", membershipSource.slice(0, membershipSource.indexOf("const { ConvexHttpClient")) + ";return connect;")(require);

// All account identity, booking records and listing images in this browser
// fixture are generated locally. No Convex client or production data is used.
const day = 86_400_000;
const now = Date.now();
const londonDay = Math.floor(now / day) * day;
const photo = label => label === "CAMERA" ? "/arri-deconstruct-poster.jpg" : `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="#6a6258"/><stop offset="1" stop-color="#171b1d"/></linearGradient></defs><rect width="320" height="220" fill="url(#g)"/><rect x="53" y="67" width="214" height="96" rx="17" fill="#101214" stroke="#d4aa7a" stroke-width="4"/><circle cx="160" cy="115" r="40" fill="#20282c" stroke="#c3a582" stroke-width="7"/><circle cx="160" cy="115" r="18" fill="#091014" stroke="#52636b" stroke-width="4"/><text x="160" y="198" text-anchor="middle" fill="#f3dfc8" font-family="Arial" font-size="14">${label}</text></svg>`)}`;

const listings = [
  ["ARRI Alexa Mini LF cinema camera with production accessories", "CAMERA"],
  ["Sony 24–70mm f/2.8 G Master lens", "LENS"],
  ["Aputure LS 600x Pro daylight LED kit", "LIGHT"],
  ["Sennheiser MKH 416 shotgun microphone kit", "AUDIO"],
];
function booking(id, status, offset, titleSet = listings.slice(0, 2)) {
  const start = londonDay + offset * day;
  const end = start + day;
  const lineItems = titleSet.map(([title, label], index) => ({
    listingId: `synthetic-listing-${index}-${label.toLowerCase()}`,
    title,
    start,
    end,
    qty: index === 0 ? 1 : 2,
    lineTotal: 80 + index * 25,
    slug: null,
    heroImage: photo(label),
    imageSources: [],
    category: label.toLowerCase(),
  }));
  return {
    _id: `synthetic-rental-${id}-20261112`, status, lineItems,
    total: lineItems.reduce((sum, item) => sum + item.lineTotal, 0),
    subtotal: lineItems.reduce((sum, item) => sum + item.lineTotal, 0),
    discount: 0, creditApplied: 0, deliveryFee: 0, depositAmount: 0,
    depositHoldAmount: 0, securityPolicyVersion: "", currency: "GBP",
    fulfilment: "pickup", address: null, pickupTime: "10:00", returnTime: "16:00",
    idVerifyStatus: "approved", reviewed: status === "returned", firstSlug: null,
    start, end, at: start, accountId: "synthetic-account-20261112",
    hasReturnStatement: false,
  };
}
const fixtureBookings = [
  booking("active", "active", -1, listings),
  booking("upcoming", "confirmed", 4, listings.slice(0, 2)),
  booking("pending", "pending_payment", 10, listings.slice(0, 1)),
  booking("past", "returned", -80, listings.slice(1, 3)),
];
fixtureBookings[0].lineItems[0].title += " | tags: cinema camera";
fixtureBookings[0].securityPolicyVersion = "2026-11-setup-intent-v1";
fixtureBookings[0].savedCardLimit = 200;
fixtureBookings[1].idVerifyStatus = "requires_input";
const accountFixture = {
  _id: "synthetic-account-20261112",
  name: "Alex Morgan",
  email: "alex.morgan@example.invalid",
  phone: "+44 7700 900123",
  // Synthetic renter-owned profile data. Booking pickup addresses are separate and hidden until handover is approved.
  address: "Synthetic renter home · 14 Example Street, London E1 1AA",
  avatarUrl: "/crew/headshots/alex.jpg",
  marketingEmails: false,
  membershipActive: true,
  membershipTier: "pro",
  idVerified: true,
  storeCredit: 12.5,
  loyaltyEligible: false,
  loyaltyCompleted: 2,
  loyaltyLevel: 1,
  loyaltyPercent: 4,
  favorites: ["synthetic-favorite-20261112"],
};
const favoriteListing = { _id: "synthetic-favorite-20261112", slug: "sony-24-70-g-master", title: "Sony 24-70mm f/2.8 G Master lens" };

const stubs = `
import React from 'react';
const key = (ns, name) => String(ns)+'.'+String(name);
export const api = new Proxy({}, {get:(_,ns)=>new Proxy({}, {get:(_,name)=>key(ns,name)})});
export const IconMenu=({className,...props})=>React.createElement('svg',{viewBox:'0 0 24 24',className,'aria-hidden':true,...props},React.createElement('path',{d:'M3 6h18M3 12h18M3 18h18',fill:'none',stroke:'currentColor',strokeWidth:'1.5'}));
export const getRenterNotificationStatus=()=>"unavailable";
export const getAppleNotificationDevice=()=>({ios:false,tooOld:false});
export const notificationDeniedHelp=()=>"Allow notifications in your device settings.";
export function dismissChatNotificationOffer(){}
export function clearChatNotificationOfferDismissal(){}
const storedPlan=JSON.parse(sessionStorage.getItem('synthetic-saved-shoot-list')||'null');
const fixtureDay=new Date(Date.now()+4*86400000).toISOString().slice(0,10);
export const dayMs=value=>Date.parse(value+'T00:00:00Z');
export const useRouter=()=>({push:url=>location.assign(url),replace:url=>location.replace(url)});
export function useCart(){
 const [items,setItems]=React.useState([{listingId:'synthetic-favorite-20261112',start:fixtureDay,end:fixtureDay}]);
 React.useEffect(()=>{window.__setKitTestBasket=setItems},[]);
 return {items,replaceAsync:async(lines,options)=>{(window.__kitBasketWrites??=[]).push({lines,expectedBasket:options.expectedBasket});await new Promise(resolve=>window.__releaseKitBasketWrite=resolve);if(!options.isCurrent())throw Error('Basket request expired');window.__appliedKit=lines}};
}
export const BasketRecoveryConsent=()=>null;
export const PayerLinkButton=()=>null;
export const RentalExtensionPanel=()=>null;
export const ForgotEssentialsStrip=()=>null;
export const ProductionBillingSummary=()=>null;
export const RebookLastKit=()=>null;
export const AccountHubTabs=()=>null;
export const MyShootKits=()=>null;
export const ProductionBillingFields=()=>null;
export const RenterOnboardingCard=()=>null;
export const hubFromSearch=()=>null;
export const accountFunnelTarget=()=>({});
export const useAccountFunnelReturn=()=>{};
export const useConvex=()=>({query:async()=>null});export function useQuery(ref,args){if(args==='skip')return undefined;const name=String(ref);if(name==='kitPlans.preview'&&location.search.includes('kit-book-fixture'))return {lines:[{listingId:'fixture-listing',title:'Fixture listing',start:fixtureDay,end:fixtureDay,days:1,qty:1,total:20}],available:true,subtotal:20};if(name==='kitPlans.source'&&location.search.includes('kit-book-fixture'))return {title:'Fixture repeat kit',start:Date.parse(fixtureDay),end:Date.parse(fixtureDay),lines:[{listingId:'fixture-listing',qty:1}],items:[{listingId:'fixture-listing',title:'Fixture listing',qty:1}]};if(name==='kitPlans.source'&&location.search.includes('kit-edit-fixture'))return {title:args.readAttempt?'Latest saved kit':'Saved kit before editing',editVersion:args.readAttempt?1235:1234,lines:[{listingId:'fixture-listing',qty:1}],items:[{listingId:'fixture-listing',title:'Fixture listing',qty:1}]};if(name==='kitPlans.source'&&location.search.includes('kit-save-fixture'))return {title:'Fixture first kit',lines:[{listingId:'fixture-listing',qty:1}],items:[{listingId:'fixture-listing',title:'Fixture listing',qty:1}]};if(name==='waitlist.mine'&&location.search.includes('alert-cancel-fixture'))return [{_id:'fixture-alert',listingTitle:'Fixture camera alert',slug:'camera',start:Date.UTC(2030,0,1),end:Date.UTC(2030,0,2),notified:false}];if(name==='waitlist.mine'&&location.search.includes('shoot-lists-read-fixture')&&!args.readAttempt){if(location.search.includes('alert-error'))throw Error('Private availability read error');return undefined;}if(name==='kitPlans.list'&&location.search.includes('list-silent')&&!args.readAttempt)return undefined;if(name==='kitPlans.list')return args.token==='synthetic-account-token'&&storedPlan?[storedPlan]:[];if(name==='kitPlans.source')return args.token==='synthetic-account-token'&&args.planId===storedPlan?._id?storedPlan:null;if(name==='kitPlans.preview'){if(location.search.includes('plan-preview-stall')&&!args.readAttempt)return undefined;if(location.search.includes('plan-preview-stall'))return{lines:[],available:false,issue:'This kit is unavailable on those dates.',subtotal:0};return undefined;}if(name.includes('getConversation')){if(!args.conversationReadAttempt&&window.__notificationReadFailure==='throw')throw Error('Private notification lookup fault');if(!args.conversationReadAttempt&&window.__notificationReadFailure==='silent')return undefined;window.__notificationConversationCheck=args;return window.__syntheticBookings.find(booking=>booking._id===args.bookingId)||null;}if(name.includes('unreadTotals'))return 2;if(name.includes('referrals.mine'))return{code:location.search.includes('missing-referral-code=1')?null:'ALEXFILM10',reward:null,rewardUsed:false,rewardGranted:false,waiting:false};if(name.includes('listingsByIds'))return window.__syntheticListings;return[]}
export function useAction(ref){return async args=>{if(String(ref)==='checkout.billingPortal'){(window.__portalCalls??=[]).push(args);return new Promise(resolve=>{(window.__portalReceipts??=[]).push(resolve)})}if(String(ref).includes('changePassword')){window.__passwordChange=args;window.__passwordChangeCount=(window.__passwordChangeCount||0)+1;if(window.__deferPasswordChange)await new Promise(resolve=>{window.__resolvePasswordChange=resolve})}return {ok:true}}}
export function useMutation(ref){return async(args)=>{if(String(ref)==='kitPlans.share'&&location.search.includes('share-timeout-fixture')){(window.__shareWrites??=[]).push(args);return await new Promise(resolve=>window.__finishShare=resolve)}if(String(ref)==='waitlist.cancel'){(window.__cancelAlertWrites??=[]).push(args);return await new Promise(resolve=>window.__finishAlertCancellation=resolve)}if(String(ref)==='kitPlans.save'&&location.search.includes('kit-edit-fixture')){window.__kitEdit=args;throw Error('This shoot list changed in another window. Open the saved version before making more changes.')}if(String(ref)==='kitPlans.save'&&(location.search.includes('kit-save-fixture')||location.search.includes('basket-save-fixture'))){(window.__kitSaveWrites??=[]).push(args);return await new Promise(resolve=>window.__finishKitSave=resolve)}if(String(ref)==='kitPlans.save'){const id='synthetic-owned-shoot-list';sessionStorage.setItem('synthetic-saved-shoot-list',JSON.stringify({...args,_id:id,items:[{listingId:args.lines[0].listingId,title:'Sony 24–70mm GM lens',qty:1,heroImage:'/arri-deconstruct-poster.jpg'}]}));return id}if(String(ref)==='referrals.ensureMine'){window.__referralEnsureCalls=(window.__referralEnsureCalls||0)+1;if(location.search.includes('missing-referral-code=1')&&window.__referralEnsureCalls===1)throw new Error('Synthetic referral code allocation failed');window.__syntheticReferralCode='ALEXFILM10';return window.__syntheticReferralCode}if(String(ref).includes('removeFavorites')){window.__syntheticAccount={...window.__syntheticAccount,favorites:window.__syntheticAccount.favorites.filter(id=>!args.listingIds.includes(id))};window.dispatchEvent(new Event('synthetic-account-update'))}if(String(ref).includes('deleteAccount')){window.__deleteAccountCount=(window.__deleteAccountCount||0)+1;if(window.__deferDeleteAccount)await new Promise(resolve=>{window.__resolveDeleteAccount=resolve})}return {ok:true}}}
export function usePaginatedQuery(ref,args){if(String(ref)==='accountCredits.history'&&location.search.includes('credit-receipt-read=')){
  window.__creditReceiptRead=args;
  const fault=new URLSearchParams(location.search).get('credit-receipt-read');
  if(!args.readAttempt&&fault==='error')throw Error('Private credit receipt query error');
  if(!args.readAttempt&&fault==='silent')return {status:'LoadingFirstPage',results:[],loadMore:()=>{}};
  if(!args.readAttempt&&fault==='older')return {status:'LoadingMore',results:[{id:'sample-credit',amount:1250,remaining:12.50,reason:'Refund credit',createdAt:Date.UTC(2026,1,1),expiresAt:Date.UTC(2030,1,1),status:'active'}],loadMore:()=>{}};
}if(String(ref)==='accounts.myBookingsPage'&&args!=='skip'&&/rental-history-(silent|error)/.test(location.search)){window.__historyReadAttempt=args.readAttempt;if(!args.readAttempt&&location.search.includes('rental-history-error'))throw Error('Synthetic rental history failure');if(!args.readAttempt)return {status:'LoadingMore',results:window.__syntheticBookings.slice(0,1),loadMore:()=>{}}}return {status:'Exhausted',results:String(ref)==='accountCredits.history'?[{id:'sample-credit',amount:1250,remaining:12.50,reason:'Refund credit',createdAt:Date.UTC(2026,1,1),expiresAt:Date.UTC(2030,1,1),status:'active'}]:window.__syntheticBookings,loadMore:()=>{}}}
export function useOptionalConvexQuery(ref,args){
  if(String(ref)==='accountCredits.balance'&&args!=='skip'){
    if(location.search.includes('credit-read-fixture')){
      window.__creditReadArgs=args;
      if(args.refreshAt===undefined)return {data:undefined,failed:!location.search.includes('silent')};
    }
    return {data:window.__syntheticCreditBalance,failed:false};
  }
  if(String(ref)==='kitPlans.source'&&args!=='skip'&&location.search.includes('kit-source-fixture')){
    window.__kitSourceRead=args;
    if(!args.readAttempt)return {data:undefined,failed:!!args.bookingId};
    return {data:{_id:'saved-plan',title:args.bookingId?'Repeat rental fixture':'Shared rental fixture',items:[],lines:[]},failed:false};
  }
  if(String(ref)==='waitlist.mine'&&args!=='skip'&&location.search.includes('shoot-lists-read-fixture'))window.__listAlertAttempt=args.readAttempt;
  if(String(ref).startsWith('checkoutRecovery.resume')&&args!=='skip'&&location.search.includes('recovery-link-fixture')){
    window.__recoveryRead={ref,...args};
    if(!args.readAttempt&&location.search.includes('read-error'))return {data:undefined,failed:true};
    if(!args.readAttempt)return {data:undefined,failed:false};
    return {data:String(ref)==='checkoutRecovery.resumeGuest'?{title:'Confirm basket reminders',confirmationRequired:true}:null,failed:false};
  }
  if(String(ref)==='catalog.allBasic'&&location.search.includes('plan-preview-stall'))return {data:undefined,failed:true};
  if(String(ref).includes('listingsByIds')&&args!=='skip'&&location.search.includes('favourites-read-error')&&!args.readAttempt)return {data:undefined,failed:true};
  if(String(ref).includes('listingsByIds')&&args!=='skip')window.__favouriteReadAttempt=args.readAttempt;
  if(String(ref).includes('listingsByIds')&&args!=='skip'&&location.search.includes('favourites-read-silent')&&!args.readAttempt)return {data:undefined,failed:false};
  try{return {data:useQuery(ref,args),failed:false};}catch{return {data:undefined,failed:true};}
}
export function useAccount(){const [me,setMe]=React.useState(window.__syntheticAccount);React.useEffect(()=>{const update=()=>setMe(window.__syntheticAccount);window.addEventListener('synthetic-account-update',update);return()=>window.removeEventListener('synthetic-account-update',update)},[]);const signedOut=sessionStorage.getItem('synthetic-signed-out')==='1';return {loading:false,me:signedOut?null:me,token:signedOut?null:(window.__syntheticToken||'synthetic-account-token'),signOut:async()=>{window.__signOutCount=(window.__signOutCount||0)+1},updateProfile:async patch=>{window.__profilePatch=patch;(window.__profileWrites??=[]).push(patch);if(window.__deferProfileSave)await new Promise((resolve,reject)=>{window.__resolveProfileSave=resolve;window.__rejectProfileSave=reject})},toggleFavorite:async()=>{}}}
function subscribeToFixtureNavigation(update){window.addEventListener('fixture-next-navigation',update);return()=>window.removeEventListener('fixture-next-navigation',update)}
function readFixtureSearch(){return window.location.search}
export function useSearchParams(){return new URLSearchParams(React.useSyncExternalStore(subscribeToFixtureNavigation,readFixtureSearch,readFixtureSearch))}
export function Link({href='#',children,...props}){return React.createElement('a',{href,...props},children)}
export default Link;
export function SmartImage({src,fallbackSources,alt='',className='',...props}){return React.createElement('img',{src:src||fallbackSources?.[0]||'',alt,className,...props})}
export function groupOf(b){switch(b.status){case 'pending_payment':return 'pending';case 'active':return 'active';case 'confirmed':case 'pending_verification':return 'upcoming';default:return 'past'}}
export const GROUP_ORDER=['pending','active','upcoming','past'];
export const GROUP_META={pending:{label:'Needs payment',blurb:'Finish checkout'},active:{label:'Out now',blurb:'Currently with you'},upcoming:{label:'Upcoming',blurb:'Reserved rentals'},past:{label:'History',blurb:'Completed rentals'}};
export function groupRentalKit(items){const groups=new Map();for(const item of items||[]){const key=JSON.stringify([item.listingId??item.title,item.start,item.end,item.pickupTime??null,item.returnTime??null]),prior=groups.get(key);if(prior){prior.qty=(prior.qty??1)+(item.qty??1);if(item.lineTotal!=null)prior.lineTotal=(prior.lineTotal??0)+item.lineTotal;prior.imageSources=[...new Set([...(prior.imageSources??[]),...(item.imageSources??[])])]}else groups.set(key,{...item,qty:item.qty??1})}return[...groups.values()]}
export function uniqueKitPhotos(items){const seen=new Set();return items.filter(item=>{const key=JSON.stringify([item.listingId??item.title,item.start,item.end,item.pickupTime??null,item.returnTime??null]);if(seen.has(key))return false;seen.add(key);return true})}
export function groupRentalKitPhotos(items){const photos=new Map();for(const item of groupRentalKit(items)){const key=item.listingId??item.title,prior=photos.get(key);if(!prior){photos.set(key,{...item});continue}prior.qty=Math.max(prior.qty??1,item.qty??1);if(item.lineTotal!=null)prior.lineTotal=(prior.lineTotal??0)+item.lineTotal;prior.heroImage??=item.heroImage;prior.imageSources=[...new Set([...(prior.imageSources??[]),...(item.imageSources??[])])]}return[...photos.values()]}
export function londonStartOfDay(value){const d=new Date(value);const local=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);return Date.parse(local+'T00:00:00Z')}
export function fmtDate(value){return new Date(value).toLocaleDateString('en-GB',{timeZone:'Europe/London',weekday:'short',day:'numeric',month:'short'})}
export function fmtRange(a,b){return fmtDate(a)+' → '+fmtDate(b)}
export function rentalTitle(value){return value?.split(' | tags:')[0]||'Rental kit'}
export function formatGbp(value){return '£'+Number(value||0).toFixed(2)}
export function rentalDays(a,b){return Math.max(1,Math.round((b-a)/86400000)+1)}
export function countdown(){return '1 day'}
export function statusMeta(status){return {label:status==='active'?'Out now':status==='pending_payment'?'Payment pending':status==='confirmed'?'Payment received':'Completed',pill:'bg-white/10 text-white',dot:'bg-white/50'}}
export function rentalStageLabel(booking){return booking.idVerifyStatus==='requires_input'?'Documents needed':booking.idVerifyStatus==='approved'?'Verification approved':statusMeta(booking.status).label}
export function bookingSteps(){return {cancelled:false,steps:[{label:'Booked',state:'done'},{label:'Verified',state:'done'},{label:'Pickup',state:'current'},{label:'Return',state:'todo'}]}}
export function calendarLineTime(item,rental){return (item===undefined?rental:item)||'time not recorded'}
export function calendarMonth(bookings,year,month){const map=new Map();for(const rental of bookings||[]){for(const line of rental.lineItems||[]){const first=new Date(line.start),last=new Date(line.end);for(let t=Date.UTC(first.getUTCFullYear(),first.getUTCMonth(),first.getUTCDate());t<=Date.UTC(last.getUTCFullYear(),last.getUTCMonth(),last.getUTCDate());t+=86400000){const d=new Date(t);if(d.getUTCFullYear()!==year||d.getUTCMonth()!==month)continue;const bucket=map.get(t)||[];if(!bucket.some(row=>row.rental._id===rental._id))bucket.push({rental,lines:rental.lineItems,pickups:rental.lineItems,returns:rental.lineItems});map.set(t,bucket)}}}return map}
export function rentalClockLabel(value){return value||'not set'}
export function isCardHoldSecurityPolicy(){return false}
export function isSetupIntentSecurityPolicy(){return false}
export function legalVersionForPolicy(){return 'synthetic-terms-v1'}
export const CURRENT_PRIVACY_NOTICE_VERSION='synthetic-privacy-v1';
export function accountAccessDestination(bookingId,section){return '/account?rental='+encodeURIComponent(bookingId)+'#'+section}
export function accountResetDestination(){return '/account'}
export async function waitForActiveNotificationWorker(){return null}
export function readPushService(request){return request}
export async function prepareNotificationSubscription(){return null}
export function reserveNotificationOperation(){return null}
export async function runNotificationOperation(){return null}
export const ACCOUNT_AUTH_MESSAGES={SIGNUP_TERMS_UPDATED:'Synthetic policy changed'};
export function accountAuthErrorMessage(_error,fallback){return fallback}
export const REVIEW_PRIZE_GBP=100, TIERS=[], tierByKey=()=>({name:'Pro'});
export const CheckoutResumeControl=()=>null;
export async function fetchRentalDocument(url,token){window.__rentalDownloads??=[];window.__rentalDownloads.push({url,token});return new Blob(['Synthetic invoice'],{type:'application/pdf'})}
export const AccountCreditReceipts=()=>null,ReferralPanel=()=>React.createElement('section',{ 'data-testid':'renter-referral-tile', 'aria-label':'Referral reward' },'Referral reward'),EncoreCrest=()=>null,GoogleSignIn=()=>null,GearCard=({listing})=>React.createElement('a',{href:'/gear/'+listing.slug,'data-testid':'synthetic-favorite-card'},listing.title),ChatAvatar=({photo,name})=>React.createElement('span',{className:'synthetic-avatar',role:'img','aria-label':name||'Profile'},React.createElement('img',{src:photo,alt:''})),RenterChat=({focusBookingId,focusRevision})=>React.createElement('div',{'data-testid':'synthetic-chat','data-focus':focusBookingId||'','data-focus-revision':focusRevision}),MembershipPlanCard=({onSelect,disabled,label})=>location.search.includes('billing-fixture=')?React.createElement('button',{type:'button',onClick:onSelect,disabled},label):null,AccentPicker=()=>null,CollectiveProfile=()=>null,CreatorProgramCard=()=>null,RenterNotificationBell=()=>React.createElement('button',{type:'button','data-testid':'renter-notification-toggle','aria-label':'Rental notifications'},'Alerts'),GuestChatHandoff=()=>null,GuestRentalRecovery=()=>null,ShootLists=()=>null,InvoiceLibrary=()=>null,PrivatePortraitPreference=()=>null,SiteHeader=()=>React.createElement('header',null,'DB Cinema');
export const RentalAdditionApproval=()=>null,VerificationLink=()=>null,BookingReview=({bookingId,inline})=>{const [draft,setDraft]=React.useState('');return React.createElement('div',{'data-testid':'synthetic-review','data-booking':bookingId,'data-inline':String(inline)},'Review rental',React.createElement('input',{'aria-label':'Synthetic review draft',value:draft,onChange:event=>setDraft(event.target.value)}))},StatusPill=({status})=>React.createElement('span',{className:'synthetic-status','data-testid':'synthetic-booking-status'},status.replaceAll('_',' ')),CancelButton=()=>null,BookingProgress=()=>null,PickupHold=()=>null,HoldRenewal=()=>null,LateFeeApproval=()=>null,AuthenticatedBookingDownload=({label})=>React.createElement('button',{type:'button'},label);
`;

const actual = {
  shell: path.join(root, "src/components/management/ManagementShell.tsx"),
  frame: path.join(root, "src/components/account/AccountFrame.tsx"),
  overview: path.join(root, "src/components/account/RenterOverview.tsx"),
  calendar: path.join(root, "src/components/account/RentalCalendar.tsx"),
  tile: path.join(root, "src/components/account/BookingTile.tsx"),
  status: path.join(root, "src/components/account/StatusPill.tsx"),
  avatarUpload: path.join(root, "src/components/account/AvatarUpload.tsx"),
  referral: path.join(root, "src/components/account/ReferralPanel.tsx"),
  notificationBell: path.join(root, "src/components/account/RenterNotificationBell.tsx"),
  creditReceipts: path.join(root, "src/components/account/AccountCreditReceipts.tsx"),
  rentalKit: path.join(root, "src/components/rentals/RentalKit.tsx"),
  chatIdentity: path.join(root, "src/components/rentals/ChatIdentity.tsx"),
};
const actualAliases = new Map([
  ["@/components/management/ManagementShell", actual.shell],
  ["@/components/account/AccountFrame", actual.frame],
  ["@/components/account/RenterOverview", actual.overview],
  ["@/components/account/RentalCalendar", actual.calendar],
  ["@/components/account/BookingTile", actual.tile],
  ["@/components/account/StatusPill", actual.status],
  ["@/components/account/AvatarUpload", actual.avatarUpload],
  ["@/components/AccentPicker", path.join(root, "src/components/AccentPicker.tsx")],
  ["@/components/icons", path.join(root, "src/components/icons.tsx")],
  ["@/components/account/useRecoverablePhoto", path.join(root, "src/components/account/useRecoverablePhoto.ts")],
  ["@/components/account/ReferralPanel", actual.referral],
  ["@/components/account/RenterNotificationBell", actual.notificationBell],
  ["@/components/account/AccountCreditReceipts", actual.creditReceipts],
  ["@/components/account/AccountProfileReadRecovery", path.join(root,"src/components/account/AccountProfileReadRecovery.tsx")],
  ["@/components/account/useCreditBalance", path.join(root,"src/components/account/useCreditBalance.ts")],
  ["@/components/rentals/RentalKit", actual.rentalKit],
  ["@/components/rentals/ChatIdentity", actual.chatIdentity],
  ["@/components/plans/KitPlanner", path.join(root,"src/components/plans/KitPlanner.tsx")],
  ["@/components/plans/RecoveryBasket", path.join(root,"src/components/plans/RecoveryBasket.tsx")],
  ["@/components/plans/ShootLists", path.join(root,"src/components/plans/ShootLists.tsx")],
]);
const plugin = {
  name: "synthetic-signed-in-account-mobile-audit",
  setup(build) {
    build.onResolve({filter:/^@\/components\//}, args => {
      const real=actualAliases.get(args.path);
      return real ? {path:real} : {path:"stubs",namespace:"synthetic"};
    });
    build.onResolve({filter:/^@\/lib\//},args=>["@/lib/clientRequestId", "@/lib/bookingDisplay", "@/lib/pricing", "@/lib/chatSwitchGuard", "@/lib/chatNotificationOffer", "@/lib/chatImageCopy", "@/lib/convexHttpSite", "@/lib/profilePhoto", "@/lib/siteNavigation", "@/lib/accountSignInRecoveryCopy", "@/lib/rentalCalendar", "@/lib/renterFacingError", "@/lib/unpaidCancellationReceipt", "@/lib/useChatReadTimeout", "@/lib/withActionDeadline"].includes(args.path) ? {path:path.join(root,"src/lib",`${args.path.split("/").pop()}.ts`)} : {path:"stubs",namespace:"synthetic"});
    build.onResolve({filter:/^\.\.\/\.\.\/(?:\.\.\/)?shared\/(londonTime|accountAccess|chatAttachmentPolicy|cartReplacementSet|kitCart|pickupLocation|rentalPricing|rentalHandover|rentalSecurity|rentalWindow|renterRentalActionGate|verificationProgress)$/},args=>({path:path.join(root,"shared",`${args.path.split("/").pop()}.ts`)}));
    build.onResolve({filter:/^@cvx\/_generated\/|^convex\/react$|^convex-helpers\/react$|^next\/link$|^next\/image$|^next\/navigation$|^\.\.\/\.\.\/shared\/|^\.\.\/\.\.\/\.\.\/shared\//},()=>({path:"stubs",namespace:"synthetic"}));
    build.onLoad({filter:/^stubs$/,namespace:"synthetic"},()=>({loader:"jsx",resolveDir:root,contents:stubs}));
  },
};

(async()=>{
  const savedPlansOnly=process.env.DBC_SAVED_SHOOT_LISTS_ONLY==='1';
  const recoveryLinkOnly=process.env.DBC_BASKET_RECOVERY_LINK_ONLY==='1';
  const shootListReadOnly=process.env.DBC_SHOOT_LIST_READ_ONLY==='1';
  const kitSourceOnly=process.env.DBC_KIT_SOURCE_READ_ONLY==='1';
  const alertCancelOnly=process.env.DBC_AVAILABILITY_ALERT_CANCEL_ONLY==='1';
  const shareTimeoutOnly=process.env.DBC_SAVED_LIST_SHARE_TIMEOUT_ONLY==='1';
  const kitSaveOnly=process.env.DBC_KIT_CREATE_RECEIPT_ONLY==='1';
  const kitEditOnly=process.env.DBC_KIT_EDIT_VERSION_ONLY==='1';
  const basketSaveOnly=process.env.DBC_BASKET_KIT_SAVE_RECEIPT_ONLY==='1';
  const kitBookOnly=process.env.DBC_KIT_BOOK_TIMEOUT_ONLY==='1';
  const planFixture=kitBookOnly||kitEditOnly||basketSaveOnly||kitSaveOnly||savedPlansOnly||recoveryLinkOnly||shootListReadOnly||kitSourceOnly||alertCancelOnly||shareTimeoutOnly?`import PlanPage from './src/app/plan/page';import{CartPlanning}from'./src/components/plans/CartPlanning';import{KitPlanner}from'@/components/plans/KitPlanner';` : "";
  const route=planFixture?`location.pathname==='/plan'?<PlanPage/>:location.pathname==='/cart'?<CartPlanning/>:location.pathname==='/kit/fixture-shared'?<KitPlanner shareKey="fixture-shared"/>:<AccountPage/>` : `<AccountPage/>`;
  const bundle=await esbuild.build({
    stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import AccountPage from './src/app/account/page';${planFixture}createRoot(document.getElementById('root')).render(${route});`,resolveDir:root,loader:"tsx"},
    bundle:true,write:false,outdir:"/fixture",platform:"browser",format:"iife",jsx:"automatic",tsconfig:path.join(root,"tsconfig.json"),plugins:[plugin],
    define:{"process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID":'"synthetic-client-id"',"process.env.NEXT_PUBLIC_CONVEX_SITE_URL":JSON.stringify(""),"process.env.NEXT_PUBLIC_CONVEX_URL":'"https://synthetic.invalid"'},
  });
  const js=bundle.outputFiles.find(file=>file.path.endsWith(".js"))?.text;
  const moduleCss=bundle.outputFiles.filter(file=>file.path.endsWith(".css")).map(file=>file.text).join("\n");
  assert(js,"The local account fixture bundles");
  const globalCss=await require("postcss")([require("@tailwindcss/postcss")({base:root})]).process(fs.readFileSync(path.join(root,"src/app/globals.css"),"utf8"),{from:path.join(root,"src/app/globals.css")});
  const server=http.createServer((req,res)=>{
    if(req.url==="/bundle.js"){res.setHeader("Content-Type","application/javascript; charset=utf-8");return res.end(js)}
    if(req.url==="/site-fonts.css"){res.setHeader("Content-Type","text/css; charset=utf-8");return res.end(fs.readFileSync(path.join(root,"src/app/fonts.css")))}
    if(req.url==="/fixture-worker.js"){res.setHeader("Content-Type","application/javascript");return res.end(`self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()));self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));self.addEventListener('message',event=>event.source?.postMessage(event.data,event.ports));`)}
    const pathname=new URL(req.url,"http://fixture.local").pathname;
    const asset=path.resolve(root,"public",`.${decodeURIComponent(pathname)}`);
    if(asset.startsWith(`${path.resolve(root,"public")}${path.sep}`)&&fs.existsSync(asset)&&fs.statSync(asset).isFile()){
      const contentType={".jpg":"image/jpeg",".jpeg":"image/jpeg",".png":"image/png",".webp":"image/webp",".svg":"image/svg+xml",".mp4":"video/mp4",".woff2":"font/woff2"}[path.extname(asset).toLowerCase()]??"application/octet-stream";
      res.setHeader("Content-Type",contentType);return res.end(fs.readFileSync(asset));
    }
    res.setHeader("Content-Type","text/html; charset=utf-8");
    const account = req.url.includes("long-profile=1")
      ? { ...accountFixture, name: "Alexandria-Montgomery-Filmmaker-Wellington", email: "alexandria-montgomery-filmmaker@example.invalid" }
      : req.url.includes("broken-avatar=1") ? { ...accountFixture, avatarUrl: "/missing-avatar.jpg" } : accountFixture;
    res.end(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>${globalCss.css}\n${moduleCss}\nhtml,body,#root{min-height:100%;margin:0;background:#090909;color:#f5f1eb;font-family:Arial,sans-serif}button,input,textarea{font:inherit}img{max-width:100%}</style></head><body><script>window.__syntheticAccount=${JSON.stringify(account)};window.__syntheticCreditBalance={accountId:${JSON.stringify(accountFixture._id)},status:'available',available:7.25,nextExpiry:null};window.__syntheticBookings=${JSON.stringify(fixtureBookings)};window.__syntheticListings=${JSON.stringify([favoriteListing])}</script><div id="root"></div><script src="/bundle.js"></script></body></html>`);
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),"dbc-account-renter-mobile-"));
  const chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: "/opt/google/chrome/chrome" })).chrome;
  let browser;
  try{
    let port;
    for (let attempt = 0; attempt < 100; attempt++) {
      try {
        const reported = Number(global.__dbcLaunch0.port);
        if (Number.isInteger(reported) && reported > 0 && reported <= 65535) {
          port = reported;
          break;
        }
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      await wait(100);
    }
    assert(port,"Synthetic Chrome starts");
    process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;
    browser=await connect();
    await browser.cmd("Page.enable");await browser.cmd("Runtime.enable");
    const origin=`http://127.0.0.1:${server.address().port}`;
    const out="/tmp/dbc-account-renter-mobile-audit";fs.mkdirSync(out,{recursive:true});
    await browser.cmd("Page.navigate",{url:origin});
    const until=async(expression,label)=>{for(let i=0;i<100;i++){if(await browser.evaluate(expression))return;await wait(50)}throw Error(`Timed out: ${label}`)};
    await until(`!!document.querySelector('[data-management-role="renter"] [data-testid="renter-overview"]')`,"signed-in synthetic renter dashboard renders");
    if(process.env.DBC_FAVOURITES_SHORTCUT_ONLY==='1'){
      for(const width of [320,390,768,1280]){
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd('Page.navigate',{url:`${origin}/account?shortcut-width=${width}#rentals`});
        await until(`!!document.querySelector('[data-testid="renter-favourites-shortcut"]')`,`saved favourites shortcut renders at ${width}px`);
        const shortcut=`document.querySelector('[data-testid="renter-favourites-shortcut"]')`;
        assert.equal(await browser.evaluate(`${shortcut}.getAttribute('href')`),'#favorites');
        await browser.evaluate(`${shortcut}.click()`);
        await until(`location.hash==='#favorites'&&document.activeElement===document.querySelector('[data-testid="renter-favourites"] h2')`,`shortcut focuses saved favourites at ${width}px`);
        await browser.evaluate(`window.scrollTo({top:0,behavior:'instant'});${shortcut}.focus({preventScroll:true})`);
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
        await until(`document.activeElement===document.querySelector('[data-testid="renter-favourites"] h2')`,`repeat keyboard activation focuses favourites at ${width}px`);
        assert.equal(await browser.evaluate(`document.documentElement.scrollWidth<=innerWidth`),true,`shortcut does not create horizontal overflow at ${width}px`);
      }
      console.log('PASS saved favourites shortcut focuses its existing destination on first and repeated activation.');return;
    }
    if (process.env.DBC_PROFILE_LONG_IDENTITY_ONLY === "1") {
      for (const width of [320,390,768,1440]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
        await browser.cmd("Page.navigate",{url:`${origin}/account?long-profile=1#profile`});
        await until(`!!document.querySelector('.account-profile-pill')`,"Long profile identity rendered");
        await wait(100);
        const layout=await browser.evaluate(`(()=>{const identity=document.querySelector('.account-profile-pill');const name=identity.querySelector('h1'),email=identity.querySelector('h1 + p > span:first-child');const i=identity.getBoundingClientRect();return {width:document.documentElement.scrollWidth,identityRight:i.right,labels:[name,email].map(e=>{const r=e.getBoundingClientRect();return {text:e.textContent,width:e.clientWidth,scrollWidth:e.scrollWidth,right:r.right,bottom:r.bottom}})}})()`);
        fs.writeFileSync(`/tmp/dbc-long-profile-${width}.png`,Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,'base64'));
        assert(layout.width<=width&&layout.labels.every(label=>label.scrollWidth<=label.width+1&&label.right<=layout.identityRight+1),`${width}px profile identity remains readable and inside its card: ${JSON.stringify(layout)}`);
      }
      console.log('PASS full profile identity remains visible on phone, tablet and desktop.');return;
    }
    if (process.env.DBC_PROFILE_IMAGE_ONLY === "1") {
      for (const width of [320,390,768,1440]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
        for (const broken of [false,true]) {
          await browser.cmd("Page.navigate",{url:`${origin}/account?${broken?"broken-avatar=1":"valid-avatar=1"}#profile`});
          const wrap='[data-testid="account-header-avatar-wrap"]';
          await until(broken ? `!!document.querySelector('${wrap} span')&&!document.querySelector('${wrap} img')` :
            `document.querySelector('${wrap} img')?.naturalWidth>0&&getComputedStyle(document.querySelector('${wrap} img')).opacity==='1'`,"Avatar resolves or shows initials");
          const point=await browser.evaluate(`(()=>{const r=document.querySelector('${wrap}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
          await browser.cmd("Input.dispatchMouseEvent",{type:"mouseMoved",...point});
          assert(await browser.evaluate(`(()=>{const wrap=document.querySelector('${wrap}'),r=wrap.getBoundingClientRect(),child=wrap.querySelector('img,span');return r.width>0&&r.height>0&&!!child&&getComputedStyle(child).opacity==='1'&&getComputedStyle(wrap).overflow==='hidden'})()`),"Hover keeps the avatar or fallback visible");
          if(width===390&&!broken)fs.writeFileSync("/tmp/dbc-profile-avatar-hover-390.png",Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        }
      }
      console.log("PASS profile header image loading, hover and broken-image fallback at 320/390/768/1440px.");
      return;
    }
    async function checkProfileAvatarMenu(width) {
      const profileAvatar=`document.querySelector('[data-testid="account-profile-avatar"]')`;
      const startScroll=await browser.evaluate("window.scrollY");
      await browser.evaluate(`${profileAvatar}?.focus()`);
      await browser.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",windowsVirtualKeyCode:13,text:"\r"});
      await browser.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
      await until(`document.querySelectorAll('#renter-profile-menu').length===1&&${profileAvatar}?.getAttribute('aria-controls')==='renter-profile-menu'&&document.querySelector('#renter-profile-menu')?.contains(document.activeElement)`,`Profile photo opens and focuses the shared account menu at ${width}px`);
      assert(await browser.evaluate(`!!document.querySelector('#renter-profile-menu [data-testid="account-profile-menu-messages"]')&&!!document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]')`),`The shared menu preserves Messages and Profile settings at ${width}px`);
      if(width===390||width===1440){
        const profileMenuShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});
        fs.writeFileSync(path.join(out,`account-profile-photo-menu-${width}.png`),Buffer.from(profileMenuShot.data,"base64"));
      }
      await browser.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
      await browser.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
      await until(`!${profileAvatar}?.hasAttribute('aria-controls')&&document.activeElement===${profileAvatar}`,`Escape closes the menu and restores focus to the profile photo at ${width}px`);
      const avatarPoint=await browser.evaluate(`(()=>{const rect=${profileAvatar}.getBoundingClientRect();return{x:rect.left+rect.width/2,y:rect.top+rect.height/2}})()`);
      await browser.cmd("Input.dispatchMouseEvent",{type:"mousePressed",...avatarPoint,button:"left",clickCount:1});
      await browser.cmd("Input.dispatchMouseEvent",{type:"mouseReleased",...avatarPoint,button:"left",clickCount:1});
      await until(`${profileAvatar}?.getAttribute('aria-expanded')==='true'`,`The profile photo opens the menu by pointer at ${width}px`);
      const fieldPoint=await browser.evaluate(`(()=>{const field=document.querySelector('[aria-label="Profile details"] [aria-label="Name"]');field.scrollIntoView({block:'end'});const rect=field.getBoundingClientRect();return{x:rect.left+rect.width/2,y:rect.top+rect.height/2}})()`);
      await browser.cmd("Input.dispatchMouseEvent",{type:"mousePressed",...fieldPoint,button:"left",clickCount:1});
      await browser.cmd("Input.dispatchMouseEvent",{type:"mouseReleased",...fieldPoint,button:"left",clickCount:1});
      await until(`${profileAvatar}?.getAttribute('aria-expanded')==='false'`,`Outside pointer dismisses the shared menu at ${width}px`);
      await browser.evaluate(`window.scrollTo({top:${startScroll},behavior:"instant"})`);
    }
    if (process.env.DBC_PROFILE_AVATAR_MENU_ONLY === '1') {
      for (const width of [320,390,430,768,1024,1440]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
        await browser.cmd("Page.navigate",{url:`${origin}/account#profile`});
        await until(`!!document.querySelector('[data-testid="account-profile-avatar"]')`,`Profile loads at ${width}px`);
        await checkProfileAvatarMenu(width);
      }
      console.log("PASS profile photo opens the same account menu and Escape restores focus at 320, 390, 430, 768, 1024 and 1440 px.");
      return;
    }
    if (process.env.DBC_ACCENT_PICKER_ONLY === '1') {
      for (const [width,height] of [[320,440],[390,680],[1280,800]]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd("Page.navigate",{url:`${origin}/account?accent-picker=${width}#profile`});
        const orange=`document.querySelector('[aria-label="Orange accent"]')`;
        const electric=`document.querySelector('[aria-label="Electric accent"]')`;
        await until(`location.search.includes('=${width}')&&!!(${orange})`,"Accent controls render");
        await wait(250);
        await browser.evaluate(`{localStorage.removeItem('dbc-accent');const item=${orange};item.click();(item.closest('label')??item).scrollIntoView({block:'center',behavior:'instant'});item.focus({preventScroll:true})}`);
        await browser.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"ArrowRight",code:"ArrowRight",windowsVirtualKeyCode:39});
        await browser.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"ArrowRight",code:"ArrowRight",windowsVirtualKeyCode:39});
        const state=await browser.evaluate(`({selected:document.documentElement.dataset.accent??'orange',stored:localStorage.getItem('dbc-accent'),focused:document.activeElement?.getAttribute('aria-label'),overflow:document.documentElement.scrollWidth>innerWidth})`);
        fs.writeFileSync(path.join(out,`profile-accent-keyboard-${width}.png`),Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert.deepEqual(state,{selected:"electric",stored:"electric",focused:"Electric accent",overflow:false},`Arrow navigation selects and applies the next accent at ${width}px`);
        await browser.cmd("Page.reload");
        await until(`(${electric})?.checked===true`,"Reload restores the selected accent radio");
        await browser.evaluate(`(${electric}).focus()`);
        await browser.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"ArrowLeft",code:"ArrowLeft",windowsVirtualKeyCode:37});
        await browser.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"ArrowLeft",code:"ArrowLeft",windowsVirtualKeyCode:37});
        assert(await browser.evaluate(`(${orange}).checked&&localStorage.getItem('dbc-accent')===null&&!document.documentElement.dataset.accent`),"Returning to the default clears the stored override");
      }
      console.log("PASS renter Appearance uses native radio keyboard selection and retains the selected accent at 320px, 390px and 1280px.");
      return;
    }
    if (process.env.DBC_PROFILE_PHOTO_TARGETS_ONLY === '1') {
      for (const [width,height] of [[320,440],[390,680],[768,800]]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd("Page.navigate",{url:`${origin}/account?profile-photo-targets=${width}#profile`});
        const form=`document.querySelector('[aria-label="Profile details"]')`;
        await until(`location.search.includes('=${width}')&&!!(${form})?.querySelector('[aria-label="Change profile photo"]')`,"Profile photo controls render");
        await wait(250);
        const targets=await browser.evaluate(`(()=>{
          const section=${form};
          const change=[...section.querySelectorAll('button')].find(item=>item.textContent.trim()==='Change photo');
          const remove=[...section.querySelectorAll('button')].find(item=>item.textContent.trim()==='Remove');
          change.scrollIntoView({block:'center',behavior:'instant'});
          const bounds=element=>element.getBoundingClientRect().toJSON();
          return {change:bounds(change),remove:bounds(remove),overflow:document.documentElement.scrollWidth>innerWidth};
        })()`);
        fs.writeFileSync(path.join(out,`profile-photo-targets-${width}.png`),Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert(!targets.overflow&&[targets.change,targets.remove].every(rect=>rect.width>=44&&rect.height>=44&&rect.left>=0&&rect.right<=width),`Photo actions have full-sized touch targets at ${width}px: ${JSON.stringify(targets)}`);
        assert(targets.change.right<=targets.remove.left||targets.change.bottom<=targets.remove.top,`Photo actions remain separate at ${width}px`);
      }
      console.log("PASS renter photo controls have distinct 44px touch targets at 320px, 390px and 768px.");
      return;
    }
    if (process.env.DBC_PROFILE_SAVE_FOCUS_ONLY === '1') {
      for (const [width,height] of [[320,440],[390,680],[1280,800]]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd("Page.navigate",{url:`${origin}/account?profile-save-fixture=${width}#profile`});
        const form=`document.querySelector('[aria-label="Profile details"]')`;
        const submit=`(${form})?.querySelector('button[type="submit"]')`;
        await until(`location.search.includes('=${width}')&&!!(${submit})`,"Profile form renders");
        await wait(250);
        await browser.evaluate(`{window.__deferProfileSave=true;window.__profileWrites=[];(${submit}).scrollIntoView({block:'center',behavior:'instant'});(${submit}).focus({preventScroll:true})}`);
        async function enterSave() {
          await browser.cmd("Input.dispatchKeyEvent",{type:"keyDown",key:"Enter",code:"Enter",text:"\r",windowsVirtualKeyCode:13});
          await browser.cmd("Input.dispatchKeyEvent",{type:"keyUp",key:"Enter",code:"Enter",windowsVirtualKeyCode:13});
        }
        await enterSave();
        await until(`(${submit}).textContent.trim()==='Saving…'`,"Deferred profile save starts");
        assert.equal(await browser.evaluate('window.__profileWrites.length'),1,`The first Enter sends one profile write at ${width}px`);
        fs.writeFileSync(path.join(out,`profile-save-focus-${width}.png`),Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
        assert.equal(await browser.evaluate(`document.activeElement===(${submit})`),true,`Profile Save holds keyboard focus while its request is pending at ${width}px`);
        assert.equal(await browser.evaluate(`(${submit}).getAttribute('aria-disabled')`),"true","The pending submit is exposed as disabled");
        await enterSave();
        assert.equal(await browser.evaluate('window.__profileWrites.length'),1,`A second Enter does not send a duplicate profile write at ${width}px`);
        await browser.evaluate('window.__resolveProfileSave()');
        await until(`(${submit}).textContent.trim()==='Saved'`,"Deferred profile save completes");
        assert.equal(await browser.evaluate(`document.activeElement===(${submit})`),true,"Profile Save retains keyboard focus after success");
      }
      console.log("PASS profile save keeps keyboard focus and avoids duplicate writes at 320px, 390px and 1280px.");
      return;
    }
    if (process.env.DBC_PROFILE_SAVE_TIMEOUT_ONLY === '1') {
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?300:ms,...args);`});
      await browser.cmd('Page.navigate',{url:`${origin}/account?profile-save-fixture=1#profile`});
      const form=`document.querySelector('[aria-label="Profile details"]')`;
      const button=`(${form})?.querySelector('button[type="submit"]')`;
      await until(`!!(${button})`,'Profile form renders');
      await browser.evaluate(`(()=>{const input=(${form}).querySelector('[aria-label="Phone"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'07700123999');input.dispatchEvent(new Event('input',{bubbles:true}));window.__deferProfileSave=true;})()`);
      await browser.evaluate(`(()=>{const btn=${button};btn.click();btn.form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))})()`);
      await until(`(${form})?.querySelector('[role="alert"]')?.textContent.includes('draft is still here')`,'The stalled response restores the save form');
      assert.equal(await browser.evaluate('window.__profileWrites.length'),1);
      assert.equal(await browser.evaluate('window.__profileWrites[0].phone'),'07700123999');
      assert.equal(await browser.evaluate('window.__profileWrites[0].expectedRevision'),0);
      await browser.evaluate(`window.__resolveProfileSave()`);
      await until(`(${button})?.textContent.trim()==='Saved'`,'A late receipt confirms the unchanged draft');
      assert.equal(await browser.evaluate(`!!(${form})?.querySelector('[role="alert"]')`),false);
      console.log('PASS profile save timeout preserves its draft and accepts a late confirmation once.');
      return;
    }
    if (process.env.DBC_RENTER_BILLING_PORTAL_ONLY === '1') {
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?300:ms,...args);`});
      for (const [width, active] of [[320,true],[1440,false]]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd('Page.navigate',{url:`${origin}/account?billing-fixture=${width}#profile`});
        const summary=`document.querySelector('[data-testid="profile-membership-settings"] summary')`;
        await until(`!!(${summary})`,'Profile membership settings render');
        if (!active) await browser.evaluate(`window.__syntheticAccount={...window.__syntheticAccount,membershipActive:false,membershipHasBillingSubscription:true};window.dispatchEvent(new Event('synthetic-account-update'))`);
        await browser.evaluate(`(${summary}).click()`);
        const label=active?'Membership settings / cancel':'Manage / cancel paid subscription';
        const button=`[...document.querySelectorAll('[data-testid="profile-membership-settings"] button')].find(button=>button.textContent===${JSON.stringify(label)})`;
        await until(`!!(${button})`,'The linked billing action is available');
        await browser.evaluate(`(()=>{const button=${button};button.click();button.click()})()`);
        await until(`window.__portalCalls?.length===1`,'Only the first click opens a session');
        await until(`!!(${button})&&document.querySelector('[data-testid="profile-membership-settings"] [role="alert"]')?.textContent.includes('try again')`,'Timeout restores the action and announces recovery');
        await browser.evaluate(`(${button}).click()`);
        await until(`window.__portalCalls.length===2`,'Retry requests one new session');
        assert.deepEqual(await browser.evaluate('window.__portalCalls[1]'),await browser.evaluate('window.__portalCalls[0]'));
        await browser.evaluate(`window.__portalReceipts[0]({url:'/wrong-billing-session'})`);
        assert.match(await browser.evaluate('location.pathname'),/^\/account$/);
        await browser.evaluate(`window.__portalReceipts[1]({url:'/billing-session-verified'})`);
        await until(`location.pathname==='/billing-session-verified'`,'Only the current billing receipt navigates');
      }
      console.log('PASS renter billing recovery and stale session fencing at 320 and 1440 px.');
      return;
    }
    if(kitSourceOnly){
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?150:ms,...args);`});
      for (const [width,share] of [[320,true],[1280,false]]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:share});
        await browser.cmd('Page.navigate',{url:`${origin}${share?'/kit/fixture-shared?':'/plan?booking=fixture-owned-rental&'}kit-source-fixture=1`});
        const retry=`document.querySelector('[data-testid="retry-kit-details"]')`;
        await until(`!!${retry}`,'A silent shared kit or failed repeat-booking read has retry');
        assert(await browser.evaluate(`document.documentElement.scrollWidth<=innerWidth`),'The kit recovery fits the viewport');
        fs.writeFileSync(path.join(out,`kit-source-retry-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await browser.evaluate(`${retry}.click()`);
        await until(`document.querySelector('h1')?.textContent===${JSON.stringify(share?'Shared rental fixture':'Repeat rental fixture')}`,'Retry loads the intended kit');
        assert.deepEqual(await browser.evaluate(`window.__kitSourceRead`),share?{shareKey:'fixture-shared',readAttempt:1}:{token:'synthetic-account-token',bookingId:'fixture-owned-rental',readAttempt:1});
      }
      console.log('PASS shared and repeat-rental links recover their exact kit.');
      return;
    }
    if(basketSaveOnly){
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?200:ms,...args);`});
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:true});
      await browser.cmd('Page.navigate',{url:`${origin}/cart?basket-save-fixture=1`});
      const button=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Save shoot list')`;
      await until(`!!(${button})`,'The basket quick-save control is available');
      await browser.evaluate(`(()=>{const button=${button};button.click();button.click()})()`);
      await until(`window.__kitSaveWrites?.length===1`,'A double click submits one save');
      await until(`document.querySelector('[role=alert]')?.innerText.includes('same kit')&&!(${button}).disabled`,'The quick-save error offers a safe retry');
      assert.equal(await browser.evaluate(`!!document.querySelector('[role=status] a')`),false);
      await browser.evaluate(`(${button}).click()`);
      await until(`window.__kitSaveWrites.length===2`,'A fresh click retries the same creation');
      assert.deepEqual(await browser.evaluate('window.__kitSaveWrites[0]'),await browser.evaluate('window.__kitSaveWrites[1]'));
      await browser.evaluate(`window.__finishKitSave('already-saved-kit')`);
      await until(`document.querySelector('[role=status]')?.innerText.includes('Shoot list saved')`,'Only the acknowledged save links to Shoot lists');
      console.log('PASS basket save keeps one kit and restores its acknowledged link.');
      return;
    }
    if(kitBookOnly){
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?200:ms,...args);`});
      await browser.cmd('Page.navigate',{url:`${origin}/kit/fixture-shared?kit-book-fixture=1`});
      const button=label=>`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()===${JSON.stringify(label)})`;
      await until(`!!(${button('Use this kit')})&&!(${button('Use this kit')}).disabled`,'The kit has a valid preview');
      await browser.evaluate(`(${button('Use this kit')}).click()`);
      await browser.evaluate(`window.__setKitTestBasket([{listingId:'changed-basket',start:'2030-01-01',end:'2030-01-02'}])`);
      await browser.evaluate(`(${button('Replace basket & continue')}).click()`);
      assert.equal(await browser.evaluate('window.__kitBasketWrites'),undefined,'The new basket requires fresh confirmation');
      await browser.evaluate(`(${button('Replace basket & continue')}).click()`);
      await until(`(${button('Checking basket…')})?.disabled`,'A delayed update shows checking and cannot be repeated');
      assert.equal(await browser.evaluate('window.__kitBasketWrites.length'),1);
      assert.match(await browser.evaluate('window.__kitBasketWrites[0].expectedBasket'),/changed-basket/);
      await browser.evaluate('window.__releaseKitBasketWrite()');
      await until(`document.body.innerText.includes('Couldn’t confirm this kit')`,'An undispatched old update returns control when it settles');
      assert.equal(await browser.evaluate('window.__appliedKit'),undefined);
      assert.match(await browser.evaluate('location.pathname'),/fixture-shared/);
      console.log('PASS kit replacement is tied to basket confirmation and its live deadline.');
      return;
    }
    if(kitEditOnly){
      await browser.cmd('Page.navigate',{url:`${origin}/plan?plan=fixture-edit&kit-edit-fixture=1`});
      const button=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Save list')`;
      await until(`!!(${button})&&!(${button}).disabled`,'The owned saved kit can be edited');
      await browser.evaluate(`(()=>{const input=document.querySelector('[aria-label="Shoot list title"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'My draft');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
      await browser.evaluate(`(${button}).click()`);
      await until(`document.body.innerText.includes('changed in another window')`,'A conflicting edit shows recovery wording');
      const edit=await browser.evaluate('window.__kitEdit');
      assert.equal(edit.expectedEditVersion,1234);
      assert.equal(edit.title,'My draft');
      assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Shoot list title"]').value`),'My draft');
      const reload=`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Load latest saved list')`;
      assert.equal(await browser.evaluate(`(${button}).disabled`),true,'A stale draft cannot save again against the old version');
      await browser.evaluate(`window.confirm=()=>false;(${reload}).click()`);
      assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Shoot list title"]').value`),'My draft');
      await browser.evaluate(`window.confirm=()=>true;(${reload}).click()`);
      await until(`document.querySelector('[aria-label="Shoot list title"]')?.value==='Latest saved kit'`,'Explicit confirmation reloads the latest saved list');
      await until(`!!(${button})&&!(${button}).disabled`,'The latest revision can be edited');
      console.log('PASS kit editor preserves a conflicting draft and explicitly reloads the current saved version.');
      return;
    }
    if(kitSaveOnly){
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?200:ms,...args);`});
      await browser.cmd('Page.navigate',{url:`${origin}/kit/fixture-shared?kit-save-fixture=1`});
      const button=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Save list')`;
      await until(`!!(${button})&&!(${button}).disabled`,'The shared kit can be copied to the renter account');
      await browser.evaluate(`(()=>{const button=${button};button.click();button.click()})()`);
      await until(`window.__kitSaveWrites?.length===1`,'Only one create is submitted by a double click');
      await until(`document.body.innerText.includes('Your draft is still here')&&!(${button}).disabled`,'The original draft is available after timeout');
      await browser.evaluate(`window.__finishKitSave('fixture-created-kit');(${button}).click()`);
      await until(`window.__kitSaveWrites.length===2`,'A renter retry sends the same creation');
      assert.deepEqual(await browser.evaluate('window.__kitSaveWrites[0]'),await browser.evaluate('window.__kitSaveWrites[1]'));
      assert.match(await browser.evaluate('window.__kitSaveWrites[1].createRequestId'),/^[a-zA-Z0-9_-]{16,80}$/);
      console.log('PASS kit editor keeps its original collapsed creation retry.');
      return;
    }
    if(shareTimeoutOnly){
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?200:ms,...args);`});
      await browser.evaluate(`sessionStorage.setItem('synthetic-saved-shoot-list',JSON.stringify({_id:'saved-plan',title:'Saved rental fixture',items:[],lines:[]}))`);
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:true});
      await browser.cmd('Page.navigate',{url:`${origin}/plan?view=saved&share-timeout-fixture=1`});
      const button=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Create share link')`;
      await until(`!!(${button})`,'The private saved list offers a share action');
      await browser.evaluate(`(()=>{const button=${button};button.click();button.click()})()`);
      await until(`(${button})?.disabled&&window.__shareWrites.length===1`,'A double click opens one saved-list write');
      await until(`!(${button})?.disabled&&document.body.innerText.includes('Couldn’t confirm the sharing change')`,'Sharing can recover after a stalled response');
      await browser.evaluate(`window.__finishShare('fixture-original-link');(${button}).click()`);
      await until(`window.__shareWrites.length===2`,'A fresh click retries the same share operation');
      assert.deepEqual(await browser.evaluate('window.__shareWrites[0]'),await browser.evaluate('window.__shareWrites[1]'));
      console.log('PASS saved shoot list sharing timeout and explicit replay.');
      return;
    }
    if(alertCancelOnly){
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===45000?200:ms,...args);`});
      for(const width of [320,1280]){
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd('Page.navigate',{url:`${origin}/plan?view=saved&alert-cancel-fixture=1`});
        const button=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Cancel alert')`;
        await until(`!!(${button})`,'The active alert has a cancel action');
        assert(await browser.evaluate(`(${button}).getBoundingClientRect().height>=44`));
        await browser.evaluate(`(()=>{const button=${button};button.click();button.click()})()`);
        await until(`document.body.innerText.includes('Couldn’t confirm cancellation')`,'The stalled action can be retried');
        assert.deepEqual(await browser.evaluate('window.__cancelAlertWrites'),[{token:'synthetic-account-token',id:'fixture-alert'}]);
        await browser.evaluate('window.__finishAlertCancellation()');
        await until(`!(${button})&&document.body.innerText.includes('Cancelled')&&!document.body.innerText.includes('Couldn’t confirm cancellation')`,'The original late receipt confirms only the alert');
      }
      console.log('PASS saved availability alert cancellation recovers at 320 and 1280 px.');
      return;
    }
    if(shootListReadOnly){
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?150:ms,...args);`});
      await browser.evaluate(`sessionStorage.setItem('synthetic-saved-shoot-list',JSON.stringify({_id:'saved-plan',title:'Saved rental fixture',items:[],lines:[]}))`);
      for (const [width,mode] of [[320,'alert-error'],[1280,'list-silent']]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd('Page.navigate',{url:`${origin}/plan?view=saved&shoot-lists-read-fixture=1&${mode}=1`});
        const alerts=`document.querySelector('[data-testid="retry-shoot-list-alerts"]')`;
        await until(`!!${alerts}`,'Availability lookup failure has its own recovery');
        if(mode==='list-silent'){
          const lists=`document.querySelector('[data-testid="retry-shoot-lists"]')`;
          await until(`!!${lists}`,'A silent list read has its own recovery');
          await browser.evaluate(`${lists}.click()`);
        }
        await until(`!!document.querySelector('a[href="/plan?plan=saved-plan"]')`,'The private saved kit can still be opened');
        assert(await browser.evaluate(`!!${alerts}&&document.documentElement.scrollWidth<=innerWidth`),'The saved kit stays visible alongside the alert recovery');
        assert.equal(await browser.evaluate(`document.body.innerText.includes('Private availability read error')`),false);
        fs.writeFileSync(path.join(out,`shoot-lists-read-retry-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await browser.evaluate(`${alerts}.click()`);
        await until(`window.__listAlertAttempt===1&&document.body.innerText.includes('No alerts yet.')`,'The alert retry reads the current alert list');
      }
      console.log('PASS saved shoot lists and availability alerts recover independently.');
      return;
    }
    if(recoveryLinkOnly){
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.search.includes('recovery-link-fixture')){const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?150:ms,...args);if(location.hash.includes('guest='))sessionStorage.setItem('synthetic-signed-out','1');}`});
      for (const [width,guest] of [[320,true],[1280,false]]) {
        if(!guest) await browser.evaluate(`sessionStorage.removeItem('synthetic-signed-out')`);
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:guest});
        await browser.cmd('Page.navigate',{url:`${origin}/plan?recovery=fixture-recovery&recovery-link-fixture=1${guest?'#guest=fixture-link-token':'&read-error=1'}`});
        const retry=`document.querySelector('[data-testid="retry-saved-basket"]')`;
        await until(`!!${retry}`,'A silent or failed saved-basket read exposes retry');
        assert.equal(await browser.evaluate(`window.__recoveryRead.ref`),guest?'checkoutRecovery.resumeGuest':'checkoutRecovery.resume');
        assert.equal(await browser.evaluate(`document.documentElement.scrollWidth<=innerWidth`),true);
        fs.writeFileSync(path.join(out,`saved-basket-retry-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await browser.evaluate(`${retry}.click()`);
        await until(`document.body.innerText.includes(${JSON.stringify(guest?'Confirm your email':'This saved basket is no longer available')})`,'The fresh read resolves the correct saved-basket state');
        assert.deepEqual(await browser.evaluate(`window.__recoveryRead`),{ref:guest?'checkoutRecovery.resumeGuest':'checkoutRecovery.resume',id:'fixture-recovery',token:guest?'fixture-link-token':'synthetic-account-token',readAttempt:1});
      }
      console.log('PASS guest and account basket recovery retry the exact scoped request.');
      return;
    }
    if (process.env.DBC_CREDIT_RECEIPTS_RECOVERY_ONLY === '1') {
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?150:ms,...args);`});
      for (const [width, fault] of [[320,'error'],[768,'silent'],[1440,'older']]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd('Page.navigate',{url:`${origin}/account?credit-receipt-read=${fault}#credit-history`});
        const section = "document.querySelector('[data-credit-receipts]')";
        const retry = `[...${section}.querySelectorAll('button')].find(button=>button.textContent==='Retry credit receipts')`;
        await until(`!!${section} && !!(${retry})`,'Credit history stays local and offers a retry');
        const layout = await browser.evaluate(`(() => {
          const section = ${section}, retry = ${retry};
          retry.scrollIntoView({block:'center',behavior:'instant'});
          const bounds = retry.getBoundingClientRect();
          return {
            fits: bounds.left>=0 && bounds.right<=innerWidth && bounds.height>=44,
            invoiceScreen: !!document.querySelector('[data-management-screen="invoices"]'),
            receipts: section.querySelectorAll('li').length,
            emptyCopy: section.innerText.includes('No credits issued yet')
          };
        })()`);
        assert.deepEqual(layout,{fits:true,invoiceScreen:true,receipts:fault==='older'?1:0,emptyCopy:false});
        fs.writeFileSync(path.join(out,`credit-receipts-recovery-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await browser.evaluate(`(${retry}).focus()`);
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:String.fromCharCode(13)});
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
        await until(`${section}.querySelectorAll('li').length===1 && !(${retry}) && document.activeElement===${section}`,'Credit history recovers and retains focus');
        assert.deepEqual(await browser.evaluate(`window.__creditReceiptRead`),{token:'synthetic-account-token',readAttempt:1});
      }
      console.log('PASS credit receipts recover from rejected, silent and older-page reads at 320, 768 and 1440px.');
      return;
    }
    if (process.env.DBC_ACCOUNT_CREDIT_RECOVERY_ONLY === '1') {
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?150:ms,...args);`});
      for (const width of [320, 768, 1440]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd('Page.navigate',{url:`${origin}/account?credit-read-fixture=${width===768?'error':'silent'}#credits`});
        const tile = "document.getElementById('credits')";
        const button = `${tile}?.querySelector('button')`;
        await until(`${button}?.textContent==='Retry balance'`,'Failed credit read shows a recovery action');
        assert.deepEqual(await browser.evaluate(`(() => {
          const tile = ${tile}, button = ${button};
          tile.scrollIntoView({block:'center',behavior:'instant'});
          const bounds = button.getBoundingClientRect();
          return {
            caption: document.getElementById('account-credit-balance').textContent,
            shortcut: document.querySelector('[data-testid="account-credit-shortcut"]').textContent,
            fits: bounds.left>=0 && bounds.right<=innerWidth && bounds.height>=44,
            rentals: !!document.querySelector('[data-testid="renter-overview"]')
          };
        })()`),{caption:'Unavailable',shortcut:'£—',fits:true,rentals:true});
        const shot = await browser.cmd('Page.captureScreenshot',{format:'png'});
        fs.writeFileSync(path.join(out,`credit-recovery-${width}.png`),Buffer.from(shot.data,'base64'));
        await browser.evaluate(`${button}.focus()`);
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
        await until(`document.getElementById('account-credit-balance').textContent==='£7.25'&&document.activeElement===${tile}`,'Credit recovers and focus returns to its tile');
        assert.equal(await browser.evaluate(`window.__creditReadArgs.token`),'synthetic-account-token');
        assert(await browser.evaluate(`window.__creditReadArgs.refreshAt>0`));
      }
      console.log('PASS renter credit error and timeout recovery with keyboard at 320, 768 and 1440px.');
      return;
    }
    if (process.env.DBC_FAVOURITES_RECOVERY_ONLY === '1') {
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?150:ms,...args);`});
      for (const width of [320, 768, 1440]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd('Page.navigate',{url:`${origin}/account?favourites-read-${width===768?'error':'silent'}=1&width=${width}#favorites`});
        const section = `document.querySelector('[data-testid="renter-favourites"]')`;
        await until(`${section}?.querySelector('button')?.textContent === 'Retry favourites'`,'Failed saved-gear read exposes a retry');
        const before = await browser.evaluate(`(() => {
          const section = ${section};
          const retry = section.querySelector('button');
          section.scrollIntoView({block:'center',behavior:'instant'});
          const bounds = section.getBoundingClientRect();
          retry.focus();
          return {
            copy: section.querySelector('[role="status"]').textContent,
            fits: bounds.left >= 0 && bounds.right <= innerWidth && retry.getBoundingClientRect().height >= 44,
            saved: window.__syntheticAccount.favorites.length,
            rentals: !!document.querySelector('[data-testid="renter-overview"]')
          };
        })()`);
        assert.deepEqual(before,{copy:'Couldn’t load your favourites. Your saved items are still here.',fits:true,saved:1,rentals:true});
        if (width !== 768) {
          const shot = await browser.cmd('Page.captureScreenshot',{format:'png'});
          fs.writeFileSync(path.join(out,`favourites-recovery-${width}.png`),Buffer.from(shot.data,'base64'));
        }
        assert.equal(await browser.evaluate(`(() => {
          const retry = ${section}.querySelector('button');
          retry.focus();
          return document.activeElement === retry;
        })()`),true);
        await browser.evaluate(`${section}.querySelector('button').click()`);
        await until(`window.__favouriteReadAttempt===1`,'Retry requests a fresh saved-gear read');
        await until(`!!(${section}?.querySelector('[data-testid="synthetic-favorite-card"]'))`,'Retry restores the existing saved gear');
        assert.equal(await browser.evaluate(`document.activeElement===${section}.querySelector('h2')&&window.__syntheticAccount.favorites.length===1`),true);
      }
      console.log('PASS saved-gear lookup errors, silent-read timeout, retry focus and account isolation at 320, 768 and 1440 px.');
      return;
    }
    if (process.env.DBC_RENTER_CALENDAR_LONG_TITLE_ONLY === '1') {
      const originDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const dayInMonth = Date.parse(originDay.slice(0, 8) + '15T00:00:00Z');
      const title = 'SonyPXWFX9DocumentaryProductionAndCinemaCameraKitWithExtendedCinemaLensPackageAccessories';
      const rental = booking('calendar-long-title', 'confirmed', 0, [[title, 'CAMERA']]);
      rental.lineItems[0] = { ...rental.lineItems[0], start: dayInMonth, end: dayInMonth };
      const review = booking('calendar-verification', 'pending_verification', 0, [['Pending camera', 'CAMERA']]);
      review.lineItems[0] = { ...review.lineItems[0], start: dayInMonth + 86400000, end: dayInMonth + 86400000 };
      const cancelled = booking('calendar-cancelled', 'cancelled', 0, [['Cancelled camera', 'CAMERA']]);
      cancelled.lineItems[0] = { ...cancelled.lineItems[0], start: dayInMonth + 172800000, end: dayInMonth + 172800000 };
      for (const width of [320, 768]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height: 900, mobile: width === 320, deviceScaleFactor: 1 });
        await browser.cmd('Page.navigate', { url: `${origin}/account?calendar-width=${width}#calendar` });
        await until(`!!document.querySelector('[data-calendar-grid]')`, 'Calendar opens');
        await browser.evaluate(`window.__syntheticBookings=${JSON.stringify([rental, review, cancelled])};window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
        await until(`!!document.querySelector('[data-calendar-grid] button[aria-label^="15 "][aria-label*="1 rentals"]')`, 'The booked date appears in the calendar');
        const calendarState = await browser.evaluate(`(() => {
          const grid = document.querySelector('[data-calendar-grid]');
          const day = number => grid.querySelector('button[aria-label^="' + number + ' "]');
          const pending = day(16);
          pending.click();
          return pending.className.includes('bg-amber');
        })()`);
        assert(calendarState, 'Verification pending uses the pending colour');
        await until(`document.querySelector('[data-calendar-grid]').parentElement.textContent.includes('Requested return') && document.querySelector('[data-calendar-grid] button[aria-label^="16 "]').getAttribute('aria-pressed') === 'true'`, 'Calendar distinguishes requested timing and marks the selected date');
        await browser.evaluate(`document.querySelector('[data-calendar-grid] button[aria-label^="17 "]').click()`);
        await until(`document.querySelector('[data-calendar-grid]').parentElement.textContent.includes('Cancelled camera')`, 'Cancelled rental remains visible in calendar history');
        assert.equal(await browser.evaluate(`document.querySelector('[data-calendar-grid]').parentElement.textContent.includes('Return · Cancelled camera')`), false, 'A cancelled rental does not advertise an upcoming handover');
        await browser.evaluate(`document.querySelector('[data-calendar-grid] button[aria-label^="15 "]')?.click()`);
        await until(`document.querySelector('[data-calendar-grid]').parentElement.textContent.includes(${JSON.stringify(title)})`, 'The selected date shows the scoped long listing title');
        const layout = await browser.evaluate(`(() => {
          const calendar = document.querySelector('[data-calendar-grid]').parentElement;
          const nodes = [...calendar.querySelectorAll('div')].filter(node => node.childElementCount === 0 && node.textContent.includes(${JSON.stringify(title)}));
          const textEnds = nodes.map(node => {
            const text = document.createRange();
            text.selectNodeContents(node);
            return text.getBoundingClientRect().right;
          });
          calendar.querySelector('[aria-label="Booked listing photos"]').scrollIntoView({ block: 'center', behavior: 'instant' });
          const action = [...calendar.querySelectorAll('button')].find(button => button.textContent.includes('Open rental conversation'));
          return { width: document.documentElement.scrollWidth, right: calendar.getBoundingClientRect().right,
            textEnds, labels: nodes.map(node => node.textContent), chatHeight: action?.getBoundingClientRect().height };
        })()`);
        const shot = await browser.cmd('Page.captureScreenshot', { format: 'png' });
        fs.writeFileSync(path.join(out, `calendar-long-title-${width}.png`), Buffer.from(shot.data, 'base64'));
        assert(layout.textEnds.length === 3 && layout.chatHeight >= 44, 'Selected date shows the full item, collection, return and a touch-sized chat action');
        assert(layout.width <= width && layout.textEnds.every(right => right <= layout.right), `Calendar details text stays inside at ${width}px: ${JSON.stringify(layout)}`);
        await browser.evaluate(`[...document.querySelector('[data-calendar-grid]').parentElement.querySelectorAll('button')].find(button => button.textContent.includes('Open rental conversation')).click()`);
        await until(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus === ${JSON.stringify(rental._id)}`, 'Calendar action opens the selected booking conversation');
      }
      console.log('PASS renter calendar long listing title and date actions fit at 320px and 768px.');
      return;
    }
    if (process.env.DBC_PROFILE_CONTACT_KEYBOARD_ONLY === "1") {
      for (const width of [320, 390, 768]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride", { width, height: 440, deviceScaleFactor: 1, mobile: true });
        await browser.cmd("Emulation.setTouchEmulationEnabled", { enabled: true });
        await browser.cmd("Page.navigate", { url: `${origin}/account?profile-width=${width}#profile` });
        await until(`!!document.querySelector('[aria-label="Profile details"] [aria-label="Name"]')`, "Profile contact controls appear");
        const draftName = "Alexandra Elizabeth Montgomery-Worthington Smith";
        const draftAddress = "Apartment 22, The North-West Building\n12 Long Street, London, SW1A 1AA";
        const controls = await browser.evaluate(`(() => {
          const section = document.querySelector('[aria-label="Profile details"]');
          const name = section.querySelector('[aria-label="Name"]');
          const phone = section.querySelector('[aria-label="Phone"]');
          const address = section.querySelector('[aria-label="Default delivery address"]');
          const save = [...section.querySelectorAll('button')].find(button => ['Save changes','Saved'].includes(button.textContent.trim()));
          for (const [field, prototype, value] of [[name, HTMLInputElement.prototype, ${JSON.stringify(draftName)}], [address, HTMLTextAreaElement.prototype, ${JSON.stringify(draftAddress)}]]) {
            Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, value);
            field.dispatchEvent(new Event('input', { bubbles: true }));
          }
          name.focus();
          save.scrollIntoView({ block: 'end', behavior: 'instant' });
          window.scrollBy({ top: 16, behavior: 'instant' });
          return {
            documentWidth: document.documentElement.scrollWidth,
            fieldSize: getComputedStyle(name).fontSize,
            nameBounds: name.getBoundingClientRect().toJSON(),
            phoneBounds: phone.getBoundingClientRect().toJSON(),
            addressFits: address.scrollHeight <= address.clientHeight + 1,
            saveBounds: save.getBoundingClientRect().toJSON(),
          };
        })()`);
        assert(controls.documentWidth <= width && controls.fieldSize === "16px" && controls.nameBounds.height >= 44 && controls.saveBounds.height >= 44 && controls.saveBounds.bottom <= 440,
          `Profile contact controls fit a short touch viewport at ${width}px: ${JSON.stringify(controls)}`);
        assert(controls.nameBounds.right <= controls.phoneBounds.left || controls.nameBounds.bottom <= controls.phoneBounds.top,
          `Name and phone fields do not overlap at ${width}px`);
        assert(controls.addressFits, `A two-line delivery address fits when its text wraps at ${width}px`);
        const shot = await browser.cmd("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
        fs.writeFileSync(path.join(out, `profile-contact-keyboard-${width}.png`), Buffer.from(shot.data, "base64"));
        await browser.cmd("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
        await browser.cmd("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
        await until(`window.__profilePatch?.name===${JSON.stringify(draftName)}`, `Enter submits the profile at ${width}px`);
        assert.equal(await browser.evaluate("window.__profilePatch.address"), draftAddress, "Profile save preserves the multiline delivery address");
      }
      console.log("PASS profile contact controls, short touch viewport and keyboard submit at 320px, 390px and 768px.");
      return;
    }
    const renterNavigation=await browser.evaluate(`([...document.querySelectorAll('#renter-account-navigation button')].map(button=>button.textContent.trim()))`);
    assert(renterNavigation.includes("Profile"),`Profile remains a first-class account sidebar destination: ${JSON.stringify(renterNavigation)}`);
    assert(!renterNavigation.some(label=>/favourites|favorites/i.test(label)),`Favourites stays in My Rentals instead of duplicating the sidebar destination: ${JSON.stringify(renterNavigation)}`);
    const renterBoundary=await browser.evaluate(`(()=>{const shell=document.querySelector('[data-management-role="renter"]');return{renterNavigation:!!shell?.querySelector('#renter-account-navigation'),adminNavigation:!!shell?.querySelector('#management-navigation'),adminLinks:[...shell?.querySelectorAll('a[href^="/admin"]')??[]].length,adminActions:[...shell?.querySelectorAll('[data-admin-only], [data-testid*="admin-"], button[aria-label*="admin" i]')??[]].length}})()`);
    assert.deepEqual(renterBoundary,{renterNavigation:true,adminNavigation:false,adminLinks:0,adminActions:0},`Signed-in renter UI exposes only renter navigation and no admin controls: ${JSON.stringify(renterBoundary)}`);
    async function checkNotificationHandoff() {
      await browser.evaluate(`window.dispatchEvent(new CustomEvent('dbc:open-rental-chat',{detail:{bookingId:'synthetic-rental-upcoming-20261112'}}))`);
      await until(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus==='synthetic-rental-upcoming-20261112'`,"An explicit rental chat target replaces general support");
      assert.equal(await browser.evaluate(`new URL(location.href).searchParams.get('rental')`),'synthetic-rental-upcoming-20261112',"The conversation URL matches the selected rental");
      assert.equal(await browser.evaluate(`new URL(location.href).searchParams.has('conversation')`),false,"The general-support target is cleared");
      await browser.evaluate(`window.__uploadGuard=event=>{if(event.detail.attachmentsOnly)event.detail.blocked=true};window.addEventListener('dbc:check-unsaved-chat',window.__uploadGuard);window.__safeChatUrl=location.href;window.dispatchEvent(new CustomEvent('dbc:open-rental-chat',{detail:{bookingId:'general'}}))`);
      await wait(100);
      assert.equal(await browser.evaluate(`location.href`),await browser.evaluate(`window.__safeChatUrl`),'A programmatic switch cannot change the account URL during an upload');
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus`),'synthetic-rental-upcoming-20261112','A programmatic switch cannot change the active chat during an upload');
      await browser.evaluate(`document.querySelector('[data-testid="account-credit-shortcut"]').click()`);
      assert.equal(await browser.evaluate(`location.href===window.__safeChatUrl&&document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus==='synthetic-rental-upcoming-20261112'`),true,'The account credit shortcut cannot interrupt the active upload');
      await browser.evaluate(`location.hash='#profile'`);
      await until(`location.href===window.__safeChatUrl`,'A hash navigation that would leave a pending upload restores the active chat URL');
      assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="synthetic-chat"]')`),true,'Hash navigation does not unmount the pending conversation');
      await browser.evaluate(`window.removeEventListener('dbc:check-unsaved-chat',window.__uploadGuard)`);
      await browser.evaluate(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{data:{type:'dbc:open-renter-conversation',url:location.origin+'/account?conversation=general#chat'}}))`);await wait(100);
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus`),'synthetic-rental-upcoming-20261112',"A message without the controlling worker as sender is ignored");
      await browser.evaluate(`navigator.serviceWorker.register('/fixture-worker.js')`);await until(`!!navigator.serviceWorker.controller`,"The isolated fixture worker controls the account");
      const handoffAck = await browser.evaluate(`new Promise(resolve=>{const channel=new MessageChannel();channel.port1.onmessage=event=>resolve(event.data);navigator.serviceWorker.controller.postMessage({type:'dbc:queue-renter-conversation',url:location.origin+'/account?conversation=general#chat'},[channel.port2]);setTimeout(()=>resolve(null),1500)})`);
      assert.equal(handoffAck?.queued,true,"The controlled account acknowledges a notification only after queueing it");
      await until(`!!document.querySelector('[aria-label="New chat notification"]')`,"A notification queues a switch in an already-mounted account");
      for (const width of [320, 1440]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:false});
        const notice = await browser.evaluate(`(()=>{const banner=document.querySelector('[aria-label="New chat notification"]');return { height:banner.getBoundingClientRect().height, overflow:banner.scrollWidth-banner.clientWidth, buttonHeights:[...banner.querySelectorAll('button')].map(button=>button.getBoundingClientRect().height) }})()`);
        assert.ok(notice.height <= 104 && notice.overflow <= 0 && notice.buttonHeights.every(height => height >= 44),`The notification banner stays compact and usable at ${width}px: ${JSON.stringify(notice)}`);
      }
      fs.writeFileSync('/tmp/dbc-account-notification-handoff.png', Buffer.from((await browser.cmd('Page.captureScreenshot', {format:'png'})).data,'base64'));
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus`),'synthetic-rental-upcoming-20261112',"The current conversation remains open until the renter chooses to switch");
      await browser.evaluate(`window.__unsavedGuard=event=>{event.detail.blocked=true};window.addEventListener('dbc:check-unsaved-chat',window.__unsavedGuard);window.confirm=()=>true;[...document.querySelectorAll('[aria-label="New chat notification"] button')].find(button=>button.textContent==='Open chat').click()`);
      await until(`document.querySelector('[aria-label="New chat notification"]')?.textContent.includes('Finish or clear')`,"Unsent work blocks the notification switch");
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus`),'synthetic-rental-upcoming-20261112',"An unsent draft or attachment cannot be switched away from");
      await browser.evaluate(`window.removeEventListener('dbc:check-unsaved-chat',window.__unsavedGuard)`);
      await browser.evaluate(`window.confirm=()=>true;window.__uploadGuard=event=>{if(event.detail.attachmentsOnly)event.detail.blocked=true};window.addEventListener('dbc:check-unsaved-chat',window.__uploadGuard);[...document.querySelectorAll('[aria-label="New chat notification"] button')].find(button=>button.textContent==='Open chat').click()`);
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus`),'synthetic-rental-upcoming-20261112',"A refusal from the conversation switch guard preserves the current chat");
      assert.equal(await browser.evaluate(`!!document.querySelector('[aria-label="New chat notification"]')`),true,"A refused switch keeps the requested target available");
      await browser.evaluate(`window.__redundantConfirms=0;window.confirm=()=>{window.__redundantConfirms++;return false};window.removeEventListener('dbc:check-unsaved-chat',window.__uploadGuard);[...document.querySelectorAll('[aria-label="New chat notification"] button')].find(button=>button.textContent==='Open chat').click()`);
      await until(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus==='general'`,"One explicit Open chat click opens the requested support chat");
      assert.equal(await browser.evaluate(`window.__redundantConfirms`),0,"The notification button does not require a second browser confirmation");
      for (const [failure, width] of [["throw", 320], ["silent", 1440]]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<600});
        await browser.evaluate(`window.__notificationReadFailure=${JSON.stringify(failure)};
          window.__notificationReadTimer=window.setTimeout;
          window.setTimeout=(fn,ms,...args)=>window.__notificationReadTimer(fn,ms===15000?150:ms,...args);
          navigator.serviceWorker.controller.postMessage({type:'dbc:queue-renter-conversation',url:location.origin+'/account?rental=synthetic-rental-upcoming-20261112#chat'});`);
        const banner = `document.querySelector('[aria-label="New chat notification"]')`;
        await until(`${banner}?.textContent.includes('We couldn’t check this chat.')`,`A ${failure} ownership lookup keeps recovery in the banner`);
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus`),'general');
        assert.doesNotMatch(await browser.evaluate('document.body.innerText'), /Private notification lookup fault/);
        assert(await browser.evaluate(`[...${banner}.querySelectorAll('button')].every(button=>button.getBoundingClientRect().height>=44)&&${banner}.scrollWidth<=${banner}.clientWidth`));
        fs.writeFileSync(path.join(out,`notification-lookup-retry-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await browser.evaluate(`{const retry=[...${banner}.querySelectorAll('button')].find(button=>button.textContent==='Try again');retry.focus();retry.click()}`);
        await until(`[...${banner}.querySelectorAll('button')].some(button=>button.textContent==='Open chat'&&button.getAttribute('aria-disabled')==='false')`,'The same notification can open after lookup retry');
        assert.equal(await browser.evaluate(`document.activeElement?.textContent`),'Open chat',"The retry keeps keyboard focus on the recovered action");
        assert.deepEqual(await browser.evaluate('window.__notificationConversationCheck'),{token:'synthetic-account-token',bookingId:'synthetic-rental-upcoming-20261112',conversationReadAttempt:1});
        await browser.evaluate(`[...${banner}.querySelectorAll('button')].find(button=>button.textContent==='Dismiss').click();
          window.__notificationReadFailure=undefined;window.setTimeout=window.__notificationReadTimer;`);
      }
      await browser.evaluate(`navigator.serviceWorker.controller.postMessage({type:'dbc:queue-renter-conversation',url:location.origin+'/account?rental=synthetic-rental-upcoming-20261112#chat'});navigator.serviceWorker.controller.postMessage({type:'dbc:queue-renter-conversation',url:location.origin+'/account?rental=foreign-rental#chat'})`);
      await until(`!!document.querySelector('[aria-label="New chat notification"] button[aria-disabled="false"]')`,"The owned rental notification is available to open");
      await browser.evaluate(`[...document.querySelectorAll('[aria-label="New chat notification"] button')].find(button=>button.textContent==='Open chat').click()`);
      await until(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus==='synthetic-rental-upcoming-20261112'`,"The first queued rental opens");
      await until(`document.querySelector('[aria-label="New chat notification"]')?.textContent.includes('isn’t available to this account')`,"A second, unowned target remains queued without exposing its details");
      assert.equal(await browser.evaluate(`[...document.querySelectorAll('[aria-label="New chat notification"] button')].find(button=>button.textContent==='Open chat').getAttribute('aria-disabled')`),'true',"An unowned rental cannot be opened from the notification banner");
      await browser.evaluate(`[...document.querySelectorAll('[aria-label="New chat notification"] button')].find(button=>button.textContent==='Dismiss').click()`);
      const firstRentalFocusRevision = Number(await browser.evaluate(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focusRevision`));
      await browser.evaluate(`navigator.serviceWorker.controller.postMessage({type:'dbc:queue-renter-conversation',url:location.origin+'/account?rental=synthetic-rental-upcoming-20261112#chat'})`);
      await until(`!![...document.querySelectorAll('[aria-label="New chat notification"] button')].find(button=>button.textContent==='Open chat'&&button.getAttribute('aria-disabled')==='false')`,"A later notification for the same rental is available to open");
      await browser.evaluate(`[...document.querySelectorAll('[aria-label="New chat notification"] button')].find(button=>button.textContent==='Open chat').click()`);
      await until(`Number(document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focusRevision)===${firstRentalFocusRevision + 1}`,"Accepting a later notification forwards a new focus revision even for the same booking");
      await browser.evaluate(`navigator.serviceWorker.controller.postMessage({type:'dbc:open-renter-conversation',url:'https://evil.invalid/account?rental=other#chat'})`);await wait(100);
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus`),'synthetic-rental-upcoming-20261112',"Cross-origin messages cannot redirect account navigation");
      await browser.cmd('Page.navigate',{url:`${origin}/account?conversation=general#chat`});
      await until(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus==='general'`,"The general-support notification setup URL selects support even with active rentals");
      assert.equal(await browser.evaluate(`([...document.querySelectorAll('[aria-label="Account navigation"] button')].find(button=>button.querySelector('span')?.textContent==='Messages')?.querySelector('b')?.textContent)`), '2', 'Unread messages in other conversations remain visible while chat is open');
      fs.writeFileSync(path.join(out,'unread-chat-navigation-1440.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await browser.cmd('Page.navigate',{url:`${origin}/account?rental=synthetic-rental-upcoming-20261112#chat`});
      await until(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus==='synthetic-rental-upcoming-20261112'`,"A rental notification setup URL selects its exact rental");
    }
    if (process.env.DBC_ACCOUNT_NOTIFICATION_HANDOFF_ONLY === '1') {
      await checkNotificationHandoff();
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.search.includes('setup-fixture=1')){
        const get=Storage.prototype.getItem, set=Storage.prototype.setItem;
        Storage.prototype.getItem=function(key){if(this===sessionStorage&&!key.startsWith('synthetic-'))throw new DOMException('Storage blocked','SecurityError');return get.call(this,key)};
        Storage.prototype.setItem=function(key,value){if(this===sessionStorage)throw new DOMException('Storage blocked','SecurityError');return set.call(this,key,value)};
        localStorage.setItem('dbc_chat_notification_offer:${accountFixture._id}','dismissed');
        window.__permissionRequests=0;
        Notification.requestPermission=async()=>{window.__permissionRequests++;return 'default'};
      }`});
      const rental = 'synthetic-rental-upcoming-20261112';
      const panel = '#renter-notification-settings';
      const focusedPanel = `document.activeElement?.id==='renter-notification-settings'`;
      const chatFocus = target => `document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus===${JSON.stringify(target)}`;
      for (const [width, target, scope] of [[320,rental,`rental=${rental}`],[768,'general','conversation=general'],[1280,rental,`rental=${rental}`]]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd('Page.navigate',{url:`${origin}/account?${scope}&setup-fixture=1&chatAlerts=setup#chat`});
        await until(`${chatFocus(target)}&&${focusedPanel}`,'A setup link selects the exact conversation and focuses the real panel');
        assert.equal(await browser.evaluate('location.search'),`?${scope}&setup-fixture=1`);
        assert.equal(await browser.evaluate('location.hash'),'#chat');
        assert.equal(await browser.evaluate('window.__permissionRequests'),0);
        const bounds=await browser.evaluate(`document.querySelector('${panel}').getBoundingClientRect().toJSON()`);
        assert(bounds.right<=width+1&&bounds.left>=0,JSON.stringify(bounds));
        fs.writeFileSync(path.join(out,`notification-setup-link-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      await browser.cmd('Page.navigate',{url:`${origin}/account?conversation=general&setup-fixture=1#chat`});
      await until(chatFocus('general'),'General conversation is open in the mounted workspace');
      const pushSetup = `history.pushState(history.state,'','/account?rental=${rental}&view=recent&setup-fixture=1&chatAlerts=setup#chat');window.dispatchEvent(new Event('fixture-next-navigation'))`;
      await browser.evaluate(`window.__originalBell=document.querySelector('[data-testid=renter-notification-toggle]');
        window.__safeAlertUrl=location.href;
        const replace=history.replaceState.bind(history);
        replace({__NA:true},'',location.href);
        history.replaceState=(state,title,url)=>{replace(state??history.state,title,url);if(!state?.__NA)window.dispatchEvent(new Event('fixture-next-navigation'))};
        window.__setupGuard=event=>{window.__setupChecks=(window.__setupChecks||0)+1;event.detail.blocked=true};
        window.addEventListener('dbc:check-unsaved-chat',window.__setupGuard);${pushSetup}`);
      await until(`window.__setupChecks>0&&location.href===window.__safeAlertUrl`,'A blocked mounted setup restores the existing conversation URL');
      assert.equal(await browser.evaluate(chatFocus('general')),true);
      assert.equal(await browser.evaluate(`!!document.querySelector('${panel}')`),false);
      await browser.evaluate(`window.removeEventListener('dbc:check-unsaved-chat',window.__setupGuard)`);
      await browser.evaluate(pushSetup);
      await until(`${chatFocus(rental)}&&${focusedPanel}`,'A same-mounted setup opens and focuses the bell after selecting the new rental');
      assert.equal(await browser.evaluate(`window.__originalBell===document.querySelector('[data-testid=renter-notification-toggle]')`),true);
      assert.equal(await browser.evaluate('location.search'),`?rental=${rental}&view=recent&setup-fixture=1`);
      assert.equal(await browser.evaluate('location.hash'),'#chat');
      assert.equal(await browser.evaluate('window.__permissionRequests'),0);
      await browser.evaluate(`document.querySelector('[aria-label="Close notification settings"]').click()`);
      await until(`!document.querySelector('${panel}')`,'The real notification panel closes');
      await browser.evaluate(pushSetup);
      await until(focusedPanel,'An identical setup link opens the panel again after its marker was consumed');
      assert.equal(await browser.evaluate('window.__permissionRequests'),0);
      for (const suffix of [`rental=${rental}&chatAlerts=setup#overview`, `rental=${rental}&chatAlerts=setup&chatAlerts=setup#chat`, `rental=${rental}&conversation=general&chatAlerts=setup#chat`]) {
        await browser.cmd('Page.navigate',{url:`${origin}/account?setup-fixture=1&${suffix}`});
        await until(`!!document.querySelector('[data-testid=renter-notification-toggle]')`,'The account mounted with malformed setup parameters');
        assert.equal(await browser.evaluate(`!!document.querySelector('${panel}')`),false);
        assert.equal(await browser.evaluate('window.__permissionRequests'),0);
      }
      console.log('PASS account chat notification setup and handoff, including same-mounted navigation, blocked storage, attachment guard and explicit permission.');
      return;
    }
    if(process.env.DBC_ACCOUNT_VIEWPORT_SCROLL_ONLY==='1') {
      for(const [width,height] of [[320,640],[390,844],[430,932],[768,900]]) {
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:width<768?3:1,mobile:width<768});
        for(const screen of ['rentals','profile']) {
          if(screen==='profile') {
            await browser.evaluate(`(()=>[...document.querySelectorAll('#renter-account-navigation button')].find(button=>button.textContent.trim()==='Profile')?.click())()`);
            await until(`document.querySelector('[data-management-role="renter"]')?.dataset.managementScreen==='profile'`,`Profile page renders for scroll audit at ${width}px`);
          } else if(await browser.evaluate(`document.querySelector('[data-management-role="renter"]')?.dataset.managementScreen!=='rentals'`)) {
            await browser.evaluate(`(()=>[...document.querySelectorAll('#renter-account-navigation button')].find(button=>button.textContent.trim()==='My rentals')?.click())()`);
            await until(`document.querySelector('[data-management-role="renter"]')?.dataset.managementScreen==='rentals'`,`My rentals page renders for scroll audit at ${width}px`);
          }
          await wait(900);
          await until(`document.fonts?.status==='loaded'&&[...document.querySelectorAll('#root img')].every(image=>image.complete)`,`Visible account media settles on ${screen} at ${width}px`);
          const sample=async cycle=>{
            await browser.evaluate(`window.scrollTo({top:0,left:0,behavior:'instant'})`);await wait(90);
            const top=await browser.evaluate(`(()=>({width:innerWidth,height:innerHeight,visual:visualViewport?.height,documentWidth:document.documentElement.scrollWidth,documentHeight:document.documentElement.scrollHeight,bodyHeight:document.body.scrollHeight,scrollY,rootBottom:document.querySelector('#root').getBoundingClientRect().bottom+scrollY,shellBottom:document.querySelector('[data-management-role="renter"]')?.getBoundingClientRect().bottom+scrollY}))()`);
            assert(top.documentWidth<=width,`Renter ${screen} remains within ${width}px: ${JSON.stringify(top)}`);
            await browser.evaluate(`window.scrollTo({top:document.documentElement.scrollHeight,left:0,behavior:'instant'})`);await wait(90);
            const bottom=await browser.evaluate(`(()=>{const root=document.querySelector('#root'),r=root.getBoundingClientRect(),shell=document.querySelector('[data-management-role="renter"]')?.getBoundingClientRect(),height=document.documentElement.scrollHeight;return{width:innerWidth,height:innerHeight,visual:visualViewport?.height,documentWidth:document.documentElement.scrollWidth,documentHeight:height,bodyHeight:document.body.scrollHeight,scrollY,rootBottom:r.bottom+scrollY,rootGap:height-(r.bottom+scrollY),shellBottom:shell?shell.bottom+scrollY:null,scrollers:[...document.querySelectorAll('body *')].filter(e=>{const s=getComputedStyle(e);return /(auto|scroll)/.test(s.overflowY)&&e.scrollHeight>e.clientHeight+30}).slice(0,5).map(e=>({tag:e.tagName,className:typeof e.className==='string'?e.className:'',scrollHeight:e.scrollHeight,clientHeight:e.clientHeight,overflowY:getComputedStyle(e).overflowY}))}})()`);
            assert(bottom.documentWidth<=width,`Renter ${screen} has no horizontal clipping at ${width}px: ${JSON.stringify(bottom)}`);
            assert(Math.abs(bottom.rootGap)<=2,`Renter ${screen} root reaches the true page bottom at ${width}px: ${JSON.stringify(bottom)}`);
            const collapsedHeight=Math.max(480,height-180);
            await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:collapsedHeight,deviceScaleFactor:width<768?3:1,mobile:width<768});await wait(80);
            await browser.evaluate(`window.scrollTo({top:document.documentElement.scrollHeight,left:0,behavior:'instant'})`);await wait(80);
            const collapsed=await browser.evaluate(`(()=>{const root=document.querySelector('#root'),r=root.getBoundingClientRect(),height=document.documentElement.scrollHeight;return{width:innerWidth,height:innerHeight,visual:visualViewport?.height,documentHeight:height,scrollY,rootBottom:r.bottom+scrollY,rootGap:height-(r.bottom+scrollY)}})()`);
            assert(Math.abs(collapsed.rootGap)<=2,`Renter ${screen} keeps the page bottom aligned after a mobile browser-toolbar viewport collapse at ${width}px: ${JSON.stringify(collapsed)}`);
            await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:width<768?3:1,mobile:width<768});await wait(80);
            await browser.evaluate(`window.scrollTo({top:document.documentElement.scrollHeight,left:0,behavior:'instant'})`);await wait(80);
            const expanded=await browser.evaluate(`(()=>{const root=document.querySelector('#root'),r=root.getBoundingClientRect(),height=document.documentElement.scrollHeight;return{width:innerWidth,height:innerHeight,visual:visualViewport?.height,documentHeight:height,scrollY,rootBottom:r.bottom+scrollY,rootGap:height-(r.bottom+scrollY)}})()`);
            assert(Math.abs(expanded.rootGap)<=2,`Renter ${screen} keeps the page bottom aligned after the mobile browser toolbar reappears at ${width}px: ${JSON.stringify(expanded)}`);
            console.log(`ACCOUNT_DYNAMIC_VIEWPORT ${JSON.stringify({screen,width,collapsed,expanded})}`);
            if(cycle===2){
              fs.writeFileSync(`/tmp/dbc-account-${screen}-scroll-bottom-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
            }
            await browser.evaluate(`window.scrollTo({top:0,left:0,behavior:'instant'})`);await wait(90);
            const returned=await browser.evaluate(`(()=>({scrollY,documentHeight:document.documentElement.scrollHeight,rootBottom:document.querySelector('#root').getBoundingClientRect().bottom+scrollY}))()`);
            assert(returned.scrollY<=1,`Renter ${screen} returns to top after scroll cycle ${cycle} at ${width}px: ${JSON.stringify(returned)}`);
            assert(Math.abs(returned.documentHeight-bottom.documentHeight)<=2,`Renter ${screen} height stays stable across scroll cycle ${cycle} at ${width}px: ${JSON.stringify({top,bottom,returned})}`);
            console.log(`ACCOUNT_SCROLL ${JSON.stringify({screen,width,cycle,top,bottom,returned})}`);
          };
          await sample(1);await sample(2);await sample(3);
        }
      }
      return;
    }
    assert(await browser.evaluate(`document.querySelector('[data-testid="renter-rental-history"]')?.textContent.includes('Sony 24–70mm')`),"Synthetic listing titles preserve their UTF-8 punctuation");
    if(process.env.DBC_RENTAL_HISTORY_RECOVERY_ONLY==='1'){
      await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?150:ms,...args);`});
      for(const width of [320,1440]){
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd("Page.navigate",{url:`${origin}/account?rental-history-silent=1&viewport=${width}#rentals`});
        const retry=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry rental history')`;
        try {
          await until(`!!(${retry})`,'An older rental history read that stalls offers a retry');
        } catch (error) {
          const state=await browser.evaluate(`({url:location.href,attempt:window.__historyReadAttempt,account:!!document.querySelector('[data-testid="renter-overview"]'),text:document.body.innerText.slice(0,600)})`);
          throw Error(error.message+' '+JSON.stringify(state));
        }
        assert(await browser.evaluate(`!!document.querySelector('[data-rental-featured]')`),'The already-loaded featured rental remains visible');
        await browser.evaluate(`(${retry}).click()`);
        await until(`window.__historyReadAttempt===1&&! (${retry})&&!!document.querySelector('[data-booking-id="synthetic-rental-past-20261112"]')`,'Retry reloads older rental rows');
      }
      await browser.cmd("Page.navigate",{url:`${origin}/account?rental-history-error=1#rentals`});
      await until(`document.body?.innerText.includes('Couldn’t load your rental history.')`,'An explicit rental-history failure remains inside its panel');
      assert(await browser.evaluate(`!!document.querySelector('[data-testid="renter-benefit-tiles"]')`),'The rest of the account survives the history error');
      await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry rental history').click()`);
      await until(`window.__historyReadAttempt===1&&!!document.querySelector('[data-booking-id="synthetic-rental-past-20261112"]')`,'The failed history panel recovers');
      console.log('PASS rental history recovers silent and thrown reads without losing account navigation.');return;
    }
    if(process.env.DBC_ARCHIVE_DISCLOSURES_ONLY==='1'){
      const active=fixtureBookings.find(entry=>entry.status==='active');
      const past=fixtureBookings.find(entry=>entry.status==='returned');
      const next=Array.from({length:5},(_,i)=>booking('series-next-'+i,'confirmed',14+i*10,listings.slice(0,1)));
      const previous=Array.from({length:5},(_,i)=>({...past,_id:'series-past-'+i}));
      await browser.evaluate(`window.__syntheticBookings=${JSON.stringify([active,...next,...previous])};window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
      for (const width of [320,1440]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:width<600});
        for (const name of ['upcoming rentals','past rentals']) {
          const button=`document.querySelector('[aria-label="View all ${name}"]')`;
          await until(`!!${button}`, 'Each archive has its own expansion control');
          await browser.evaluate(`${button}.click()`);
        }
        const tables=await browser.evaluate(`[...document.querySelectorAll('[data-testid="renter-rental-history"] button[aria-controls]')].filter(button=>button.getAttribute('aria-label')?.startsWith('Show fewer')).map(button=>({rows:document.getElementById(button.getAttribute('aria-controls')).tBodies[0].rows.length, expanded:button.getAttribute('aria-expanded')}))`);
        assert.deepEqual(tables,[{rows:5,expanded:'true'},{rows:5,expanded:'true'}],'Opening past rentals leaves upcoming rentals open');
        await browser.evaluate(`document.querySelector('[aria-label="Show fewer past rentals"]').click()`);
        assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Show fewer upcoming rentals"]').getAttribute('aria-expanded')`),'true');
        await browser.evaluate(`document.querySelector('[aria-label="Show fewer upcoming rentals"]').click()`);
        await until(`document.querySelectorAll('[aria-label^="View all"][aria-controls]').length===2`, 'Both archives can be collapsed independently');
      }
      console.log('PASS independent archive disclosure controls at 320px and 1440px.');return;
    }
    if(process.env.DBC_ARCHIVED_INVOICE_ONLY==='1'){
      const past=fixtureBookings.find(entry=>entry.status==='returned');
      const duplicate={...past,_id:'synthetic-rental-past-second-pdf02'};
      await browser.evaluate(`window.__syntheticBookings=${JSON.stringify([past,duplicate])};window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
      for (const width of [320,1440]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:width<600});
        for(const entry of [past,duplicate]){
          const button=`document.querySelector('[data-booking-id="${entry._id}"] button[aria-label^="Download invoice"]')`;
          await until(`!!${button}`,'Each rental has a separate invoice action');
          assert.equal(await browser.evaluate(`${button}.getAttribute('aria-label')`),`Download invoice for rental DBC-${entry._id.slice(-8).toUpperCase()}`);
          assert(await browser.evaluate(`(()=>{const row=document.querySelector('[data-booking-id="${entry._id}"]');return row.innerText.includes('DBC-${entry._id.slice(-8).toUpperCase()}')})()`),'The renter can visually distinguish this rental before downloading its invoice');
          assert(await browser.evaluate(`(()=>{const row=document.querySelector('[data-booking-id="${entry._id}"]');return [...row.querySelectorAll('[data-testid="rental-item-title"]')].every(title=>title.scrollHeight<=title.clientHeight+1&&title.scrollWidth<=title.clientWidth+1)})()`),'The equipment titles are not truncated in the rental history');
          assert.equal(await browser.evaluate(`${button}.textContent`),'Download PDF');
          assert(await browser.evaluate(`(() => {const node=${button},bounds=node.getBoundingClientRect();return bounds.left>=0&&bounds.right<=innerWidth&&bounds.height>=${width===320?44:36};})()`),'The PDF control is fully visible and touch-sized');
          if(entry===past){await browser.evaluate(`${button}.scrollIntoView({block:'center',behavior:'instant'})`);await wait(80);fs.writeFileSync(`/tmp/dbc-renter-invoice-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));}
          await browser.evaluate(`${button}.click()`);
          await until(`window.__rentalDownloads?.at(-1)?.url==='/api/invoice/${entry._id}'`,'The selected rental opens its own authenticated invoice');
        }
      }
      console.log('PASS archived invoices identify otherwise identical rentals and download the correct PDF at 320px and 1440px.');return;
    }
    if(process.env.DBC_REVIEW_LINK_FOCUS_ONLY==='1'){
      const bookingId = 'synthetic-rental-past-20261112';
      for (const width of [320, 1440]) {
        await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd("Emulation.setEmulatedMedia",{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        await browser.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/account?rental=${bookingId}&review=1#rental-review-${bookingId}`});
        await until(`document.activeElement?.id==="rental-review-${bookingId}"`,"The linked rental review receives keyboard focus");
        const target = await browser.evaluate(`(() => {
          const section=document.activeElement, details=section.closest('details'), bounds=section.getBoundingClientRect();
          return {open:details.open, label:section.getAttribute('aria-label'), fits:bounds.left>=0 && bounds.right<=innerWidth, width:bounds.width, available:section.parentElement.clientWidth};
        })()`);
        assert(target.open && target.label === 'Rental review' && target.fits && target.width >= target.available - 1);
      }
      console.log('PASS saved review links focus their exact rental and use the full row at 320px and 1440px.');return;
    }
    if(process.env.DBC_RENTAL_DETAILS_LINK_ONLY==='1'){
      for(const width of [390,1440]){
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<1024});
        await browser.cmd('Page.navigate',{url:`${origin}/account?rental=synthetic-rental-upcoming-20261112&view=rental`});
        await until(`!!document.querySelector('[data-testid="renter-overview"] article[data-rental-featured]')`,'Rental page is open');
        await until(`document.activeElement?.id==='rental-details-synthetic-rental-upcoming-20261112'`,'Selected rental receives keyboard focus after page render');
        const details=await browser.evaluate(`(() => {
          const selected=document.querySelector('[data-testid="renter-overview"] article[data-rental-featured]'),wrapper=selected?.parentElement;
          return {id:wrapper?.id,featured:document.querySelectorAll('article[data-rental-featured]').length,
            position:wrapper?.getBoundingClientRect().top,focused:document.activeElement===wrapper};
        })()`);
        assert.equal(details.id,'rental-details-synthetic-rental-upcoming-20261112','The exact selected rental receives the detailed card');
        assert.equal(details.featured,1);
        assert(details.focused&&details.position>=0&&details.position<900,`The selected rental is focused and visible: ${JSON.stringify(details)}`);
        fs.writeFileSync(`/tmp/dbc-renter-linked-details-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
      console.log('PASS renter account opens the requested rental details at 390px and 1440px.');return;
    }
    if(savedPlansOnly){
      const waitForDocument = async (check, label) => {
        for (let attempt = 0; attempt < 100; attempt++) {
          try {
            if (await browser.evaluate(`document.readyState !== 'loading' && (${check})`)) return;
          } catch (error) {
            if (!/^(?:Runtime\.evaluate failed: )?(?:Inspected target navigated or closed|Execution context was destroyed\.?|Cannot find context with specified id)(?: \([\s\S]*\))?$/.test(error.message)) throw error;
          }
          await wait(50);
        }
        throw Error(`Timed out: ${label}`);
      };
      const followDocumentLink = async (lookup) => {
        const found = await browser.evaluate(`(() => {
          const link = ${lookup};
          if (!link) return false;
          setTimeout(() => link.click(), 0);
          return true;
        })()`, { awaitPromise: false });
        assert(found, `The document link exists: ${lookup}`);
      };
      let historyPage=0;
      const readAccountLocation=()=>browser.evaluate(`({pathname:location.pathname,search:location.search,hash:location.hash,view:document.querySelector('[data-management-role="renter"]')?.dataset.managementScreen,chat:document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus??null})`);
      const openBareAccount=async()=>{
        const search=`?history-fixture=${++historyPage}`;
        await browser.cmd('Page.navigate',{url:`${origin}/account${search}`});
        await waitForDocument(`location.search===${JSON.stringify(search)}&&document.querySelector('[data-management-role="renter"]')?.dataset.managementScreen==='rentals'`,'A fresh account document starts at My Rentals');
        await browser.evaluate(`history.replaceState(history.state,'','/account')`);
      };
      const expectRentalBack=async()=>{
        await browser.evaluate('history.back()');
        await until(`!location.hash&&document.querySelector('[data-management-role="renter"]')?.dataset.managementScreen==='rentals'`,'Back restores My Rentals at the bare account URL');
        assert.deepEqual(await readAccountLocation(),{pathname:'/account',search:'',hash:'',view:'rentals',chat:null},'Back restores the original URL and removes the later conversation scope');
      };
      for(const width of [390,1440]){
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await openBareAccount();
        await browser.evaluate(`document.querySelector('[data-testid="account-profile-menu-trigger"]').click()`);
        await until(`!!document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]')`,'The top bar account menu opens');
        await browser.evaluate(`document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]').click()`);
        await until(`location.hash==='#profile'&&document.querySelector('[data-management-role="renter"]')?.dataset.managementScreen==='profile'`,'The top bar opens Profile');
        await expectRentalBack();
        await browser.evaluate('history.forward()');
        await until(`location.hash==='#profile'&&document.querySelector('[data-management-role="renter"]')?.dataset.managementScreen==='profile'`,'Forward restores Profile');
        await openBareAccount();
        await browser.evaluate(`[...document.querySelectorAll('[data-testid="renter-rental-shortcuts"] button')].find(button=>button.textContent.startsWith('Messages')).click()`);
        await until(`location.hash==='#chat'&&document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus`,'The actual rental shortcut opens its booking conversation');
        const chat=await readAccountLocation();
        assert.equal(chat.search,`?rental=${chat.chat}`,'The new history entry includes the selected rental');
        await expectRentalBack();
        await browser.evaluate('history.forward()');
        await until(`location.hash==='#chat'&&document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus===${JSON.stringify(chat.chat)}`,'Forward restores the same booking');
        assert.deepEqual(await readAccountLocation(),chat);
        await browser.evaluate(`window.__blockedBack=0;window.addEventListener('dbc:check-unsaved-chat',event=>{if(event.detail.attachmentsOnly)event.detail.blocked=true});window.addEventListener('dbc:chat-switch-blocked',()=>window.__blockedBack++);history.back()`);
        await until(`window.__blockedBack===1`,'Back during an upload still uses the attachment guard');
        assert.deepEqual(await readAccountLocation(),chat,'The blocked Back attempt keeps the current chat and URL');
        console.log(`PASS renter history at ${width}px: Profile, exact rental Messages, Back/Forward, and attachment guard.`);

        await browser.cmd('Page.navigate',{url:`${origin}/cart`});
        await waitForDocument(`location.pathname==='/cart'&&!!document.querySelector('input[aria-label="Shoot list name"]')`,'The actual basket save form renders');
        await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Save shoot list').click()`);
        await until(`!!document.querySelector('[role="status"] a')`,'Successful local save offers a destination');
        await followDocumentLink(`document.querySelector('[role="status"] a')`);
        await waitForDocument(`location.pathname==='/plan'&&[...document.querySelectorAll('h2')].some(heading=>heading.textContent==='My shoot kit')`,'The basket link opens the authenticated library with the saved private kit');
        const layout=await browser.evaluate(`(async()=>{
          const fontSheet=document.createElement('link');fontSheet.rel='stylesheet';fontSheet.href='/site-fonts.css';
          await new Promise((resolve,reject)=>{fontSheet.onload=resolve;fontSheet.onerror=reject;document.head.append(fontSheet)});
          const style=document.createElement('style');style.textContent=':root{--font-inter:Inter,sans-serif;--font-grotesk:"Space Grotesk",sans-serif}body{font-family:var(--font-inter)}';document.head.append(style);
          await Promise.all([document.fonts.load('14px Inter'),document.fonts.load('24px "Space Grotesk"')]);
          return {path:location.pathname,brand:document.querySelector('header')?.textContent,title:document.querySelector('h1')?.textContent,bodyFont:getComputedStyle(document.body).fontFamily,titleFont:getComputedStyle(document.querySelector('h1')).fontFamily,fonts:[...new Set([...document.fonts].filter(font=>font.status==='loaded').map(font=>font.family))],width:document.documentElement.scrollWidth};
        })()`);
        assert(layout.path==='/plan'&&layout.brand==='DB Cinema'&&layout.title==='Shoot lists'&&layout.bodyFont.includes('Inter')&&layout.titleFont.includes('Space Grotesk')&&layout.fonts.includes('Inter')&&layout.fonts.includes('Space Grotesk')&&layout.width===width,JSON.stringify(layout));
        fs.writeFileSync(`/tmp/dbc-26-saved-shoot-lists-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await followDocumentLink(`document.querySelector('a[href="/plan?plan=synthetic-owned-shoot-list"]')`);
        await waitForDocument(`document.querySelector('h1')?.textContent==='My shoot kit'`,'The actual editor opens the exact saved kit');
        await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(location.search.includes('plan-preview-stall')){const timer=window.setTimeout;window.setTimeout=(fn,ms,...args)=>timer(fn,ms===15000?150:ms,...args);}`});
        await browser.cmd('Page.navigate',{url:`${origin}/plan?plan=synthetic-owned-shoot-list&plan-preview-stall=1`});
        await waitForDocument(`document.querySelector('h1')?.textContent==='My shoot kit'&&!!document.querySelector('input[aria-label="Pickup date"]')?.value`,'The saved kit and its pickup date open before the quote');
        const selectedDate=await browser.evaluate(`document.querySelector('input[aria-label="Pickup date"]').value`);
        await waitForDocument(`!!document.querySelector('[data-testid="kit-preview-retry"]')`,'A silent shoot-list price check offers recovery');
        assert(await browser.evaluate(`document.querySelector('select[aria-label="Add gear to shoot list"]')?.disabled`),'An optional catalogue failure keeps the saved selection visible');
        assert(await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Use this kit')?.disabled`),'Unchecked stock cannot replace the basket');
        await browser.evaluate(`document.querySelector('[data-testid="kit-preview-retry"]').scrollIntoView({block:'center',behavior:'instant'})`);
        assert(await browser.evaluate(`document.documentElement.scrollWidth<=innerWidth`),'The quote recovery fits without horizontal scrolling');
        fs.writeFileSync(`/tmp/dbc-shoot-list-stock-retry-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await browser.evaluate(`document.querySelector('[data-testid="kit-preview-retry"]').click()`);
        await waitForDocument(`document.body.innerText.includes('This kit is unavailable on those dates.')`,'Retry gets a current reply for the saved dates');
        assert(selectedDate);
        assert.equal(await browser.evaluate(`document.querySelector('input[aria-label="Pickup date"]').value`),selectedDate,'Retry retains the dates');
        await followDocumentLink(`[...document.querySelectorAll('a')].find(link=>link.textContent.includes('← Shoot lists'))`);
        await waitForDocument(`location.search==='?view=saved'&&[...document.querySelectorAll('h2')].some(heading=>heading.textContent==='My shoot kit')`,'Returning from the editor restores the library');
        await browser.cmd('Page.navigate',{url:`${origin}/account#plans`});
        await waitForDocument(`location.pathname==='/plan'&&location.search==='?view=saved'`,'A retired account bookmark redirects to the private library');
        console.log(`PASS saved shoot list at ${width}px: basket save opens owned library, exact editor and old bookmark.`);
      }
      await browser.evaluate(`sessionStorage.setItem('synthetic-signed-out','1')`);
      await browser.cmd('Page.reload');
      await waitForDocument(`!!document.querySelector('a[href="/account#plans"]')`,'The signed-out library offers its matching sign-in return');
      assert(!await browser.evaluate(`document.body.innerText.includes('My shoot kit')`),'A signed-out library does not expose a saved title');
      return;
    }
    if(process.env.DBC_ACCOUNT_CREDIT_GUARD_ONLY==='1') {
      const testBooking='synthetic-rental-upcoming-20261112';
      const resumed=JSON.stringify(testBooking);
      const destination='[data-testid="account-credit-tile"]';
      const shortcut='[data-testid="account-credit-shortcut"]';
      for(const width of [320,1440]){
        await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
        await browser.cmd('Page.navigate',{url:`${origin}/account?rental=${testBooking}#chat`});
        await until(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus===${resumed}`,'Selected renter conversation opens');
        await browser.evaluate(`(()=>{window.__creditGuard=e=>{if(e.detail.attachmentsOnly)e.detail.blocked=true};window.addEventListener('dbc:check-unsaved-chat',window.__creditGuard);window.__creditGuards=0;window.addEventListener('dbc:chat-switch-blocked',()=>window.__creditGuards++);window.__creditSafeChatUrl=location.href;document.querySelector('${shortcut}').click()})()`);
        await wait(100);
        assert.deepEqual(await browser.evaluate(`(()=>({preserved:location.href===window.__creditSafeChatUrl,chat:document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus,blocked:window.__creditGuards,tile:!!document.querySelector('${destination}')}))()`),{preserved:true,chat:testBooking,blocked:1,tile:false},'The top-bar credit button cannot interrupt an in-progress rental chat upload');
        await browser.evaluate(`window.dispatchEvent(new Event('dbc:open-account-credit'))`);
        assert.equal(await browser.evaluate(`window.__creditGuards`),2,'The shared credit event uses the same upload guard');
        await browser.evaluate(`location.hash='credit-history'`);
        await until(`location.href===window.__creditSafeChatUrl`,'Visiting credit history during an upload restores the live chat URL');
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="synthetic-chat"]').dataset.focus`),testBooking,'The exact conversation stays mounted while a credit link is blocked');
        await browser.evaluate(`window.removeEventListener('dbc:check-unsaved-chat',window.__creditGuard);document.querySelector('${shortcut}').focus()`);
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'});
        await browser.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
        await until(`location.hash==='#credits'&&document.activeElement===document.querySelector('${destination}')`,'Keyboard opens Credit and moves focus to the tile once the chat can be closed');
        const credit=await browser.evaluate(`(()=>{const tile=document.querySelector('${destination}'),box=tile.getBoundingClientRect();return {balance:tile.querySelector('[data-testid="account-credit-balance"]')?.textContent,fits:box.left>=0&&box.right<=innerWidth,overflow:document.documentElement.scrollWidth>innerWidth};})()`);
        assert.deepEqual(credit,{balance:'£7.25',fits:true,overflow:false},'The credit destination presents the live balance in bounds');
        await wait(450);
        fs.writeFileSync(`/tmp/dbc-account-credit-navigation-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await browser.evaluate(`document.querySelector('${destination} a').click()`);
        await until(`location.hash==='#credit-history'&&document.activeElement===document.getElementById('credit-history')`,'Credit history remains reachable and focused');
        await browser.cmd('Page.reload');
        await until(`location.hash==='#credit-history'&&document.activeElement===document.getElementById('credit-history')`,'A hard reload restores the credit history destination');
      }
      console.log('PASS renter credit navigation uses the active chat upload guard at 320px and 1440px, preserves focus, and restores credit history after reload. Synthetic only.');return;
    }
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:768,height:844,deviceScaleFactor:1,mobile:false});
    await browser.cmd("Page.navigate",{url:`${origin}/account`});
    await until(`location.pathname==='/account'&&document.querySelector('[data-management-role="renter"]')?.dataset.managementScreen==='rentals'`,"real renter account component opens at the fixture account route");
    const navigationToggle = '[data-testid="management-navigation-toggle"]';
    await browser.evaluate(`document.querySelector('${navigationToggle}').click()`);
    await until(`!!document.querySelector('#renter-site-links-menu a')`,"desktop site navigation opens before the viewport changes");
    await browser.evaluate(`document.querySelector('#renter-site-links-menu a').focus()`);
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await until(`(()=>{const trigger=document.querySelector('${navigationToggle}');return innerWidth===390&&trigger?.getAttribute('aria-expanded')==='false'&&getComputedStyle(trigger).visibility==='visible'&&document.activeElement===trigger&&!document.querySelector('#renter-site-links-menu')})()`,"narrowing the viewport dismisses desktop navigation and restores focus to the visible mobile trigger");
    await browser.evaluate(`document.querySelector('${navigationToggle}').click()`);
    await until(`document.activeElement===document.querySelector('#management-navigation-dialog[aria-modal="true"] [aria-label="Close account menu"]')`,"the mobile trigger opens and focuses the account drawer");
    await browser.evaluate(`document.querySelector('#management-navigation-dialog nav a[href="/gear"]').focus()`);
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:768,height:844,deviceScaleFactor:1,mobile:false});
    await until(`(()=>{const trigger=document.querySelector('${navigationToggle}');return innerWidth===768&&trigger?.getAttribute('aria-expanded')==='false'&&document.activeElement===trigger&&!document.querySelector('#management-navigation-dialog[aria-modal]')&&!document.querySelector('header').parentElement.inert&&document.body.style.overflow!=='hidden'})()`,"widening the viewport dismisses the drawer, unlocks the page and restores focus to the desktop trigger");
    console.log("PASS account navigation closes and restores focus across the 768px and 390px breakpoints");
    await browser.cmd("Page.navigate",{url:`${origin}/account?tab=membership&conversation=general#chat`});
    await until(`location.hash==='#chat'&&!!document.querySelector('[data-management-role="renter"] #renter-chat')`,"explicit chat link takes precedence over a legacy profile tab");
    assert.equal(await browser.evaluate(`location.search`),"?conversation=general","legacy tab is removed without losing the conversation");
    await browser.cmd("Page.reload");
    await until(`location.hash==='#chat'&&!!document.querySelector('[data-management-role="renter"] #renter-chat')`,"chat remains selected after reload");
    await browser.cmd("Page.navigate",{url:`${origin}/account?tab=security`});
    await until(`location.hash==='#security'&&!!document.querySelector('[data-testid="profile-security-settings"]')?.open`,"legacy security link still opens its profile section");
    assert.equal(await browser.evaluate(`location.search`),"","translated legacy tab is removed");
    await browser.cmd("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
    const sectionScrolls=await browser.evaluate(`(async()=>{
      const original=Element.prototype.scrollIntoView;
      const calls=[];
      Element.prototype.scrollIntoView=function(options){if(['profile-membership','profile-security','favorites'].includes(this.id))calls.push([this.id,options.behavior]);return original.call(this,options)};
      try {
        for(const [hash,id] of [['membership','profile-membership'],['FAVOURITES','favorites'],['SECURITY','profile-security']]) {
          location.hash=hash;
          for(let index=0;index<60&&document.activeElement?.closest('#'+id)?.id!==id;index++) await new Promise(resolve=>requestAnimationFrame(resolve));
          if(document.activeElement?.closest('#'+id)?.id!==id) throw Error('Focus did not reach '+id);
        }
        return calls;
      } finally {Element.prototype.scrollIntoView=original}
    })()`);
    assert.deepEqual(sectionScrolls,[["profile-membership","instant"],["favorites","instant"],["profile-security","instant"]],"Account section links respect reduced motion and focus the correct existing controls");
    await browser.cmd("Emulation.setEmulatedMedia",{features:[]});
    await browser.cmd("Page.navigate",{url:origin});
    await until(`!!document.querySelector('[data-management-role="renter"] [data-testid="renter-overview"]')`,"renter dashboard returns after deep-link checks");
    await browser.cmd('Page.navigate',{url:`${origin}/account?missing-referral-code=1`});
    await wait(800);
    await until(`!!document.querySelector('[data-testid="retry-referral-code"]')&&window.__referralEnsureCalls>=1`,'A renter without a legacy referral code gets an automatic create attempt and a recoverable error');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="copy-referral-code"]')?.disabled`),true,'Referral copy stays disabled until code creation succeeds');
    await browser.evaluate(`document.querySelector('[data-testid="retry-referral-code"]').click()`);
    await until(`window.__referralEnsureCalls===2&&document.querySelector('[data-testid="copy-referral-code"]')?.disabled===false&&document.querySelector('[data-testid="copy-referral-code"]')?.textContent.includes('ALEXFILM10')`,'Retry creates and exposes a copyable invite code');
    fs.mkdirSync('/tmp/dbc-account-renter-mobile-audit',{recursive:true});
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
    fs.writeFileSync('/tmp/dbc-account-renter-mobile-audit/referral-code-recovered-320.png',Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await browser.cmd('Page.navigate',{url:`${origin}/account`});
    await until(`document.querySelector('[data-testid="copy-referral-code"]')?.disabled===false`,'Normal referral tile remains available after legacy-code recovery');
    await browser.evaluate(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('Clipboard denied')}}});document.querySelector('[data-testid="copy-referral-code"]').click()`);
    await until(`!!document.querySelector('[aria-label="Referral code for manual copy"]')`,"clipboard denial exposes a manual-copy option");
    assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Referral code for manual copy"]').value`),"ALEXFILM10","Manual copy shows the real referral code");
    await browser.evaluate(`document.querySelector('[aria-label="Referral code for manual copy"]').select()`);
    assert.equal(await browser.evaluate(`(()=>{const input=document.querySelector('[aria-label="Referral code for manual copy"]');return input.value.slice(input.selectionStart,input.selectionEnd)})()`),"ALEXFILM10","The full fallback code is selectable");
    await browser.evaluate(`Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async value=>{window.__copiedReferral=value}}});document.querySelector('[data-testid="copy-referral-code"]').click()`);
    await until(`window.__copiedReferral==='ALEXFILM10'&&!document.querySelector('[aria-label="Referral code for manual copy"]')`,"successful retry copies the code and clears the fallback");
    await until(`(()=>{const image=document.querySelector('[data-testid="account-header-avatar"]');return !!image&&image.complete&&image.naturalWidth>0})()`,"account-owned renter avatar loads in the header");
    for(const width of [320,390,430,768,1024,1440]){
      await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:844,deviceScaleFactor:1,mobile:width<768});await browser.evaluate(`window.scrollTo({top:0,behavior:'instant'})`);await wait(120);
      await until(`[...document.querySelectorAll('[data-testid="renter-overview"] img')].every(image=>image.complete&&image.naturalWidth>0)`,`rental images finish loading at ${width}px`);
      const baseline=await browser.evaluate(`(()=>{const shell=document.querySelector('[data-management-role="renter"]'),header=document.querySelector('[aria-label="Breadcrumb"]')?.parentElement,content=document.querySelector('[data-management-role="renter"] main'),overview=document.querySelector('[data-testid="renter-overview"]'),table=overview.querySelector('table'),archive=document.querySelector('[data-testid="renter-rental-history"]'),benefits=document.querySelector('[data-testid="renter-benefit-tiles"]'),credit=document.querySelector('[data-testid="account-credit-tile"]'),referral=document.querySelector('[data-testid="renter-referral-tile"]'),favourites=document.querySelector('[data-testid="renter-favourites"]'),toolbar=document.querySelector('[data-testid="renter-rental-shortcuts"]'),calendar=document.querySelector('[aria-label="Your rental calendar and messages"]'),visible=e=>!!e&&e.getBoundingClientRect().width>0,rect=e=>{const r=e.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}},children=[...header.children].filter(visible).map(e=>({label:e.getAttribute('aria-label')||e.innerText?.trim().slice(0,30),...rect(e)})),nav=[...document.querySelectorAll('[aria-label="Account navigation"] button')].map(e=>e.textContent.trim());return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,shell:rect(shell),sidePanelCount:shell.querySelectorAll(':scope > aside').length,header:rect(header),headerChildren:children,content:rect(content),overview:rect(overview),archive:rect(archive),benefits:rect(benefits),credit:rect(credit),referral:rect(referral),favourites:rect(favourites),toolbar:rect(toolbar),calendar:calendar?rect(calendar):null,nav,tables:[...overview.querySelectorAll('table')].map(table=>({box:rect(table),cells:[...table.querySelectorAll('tbody td')].map(rect)})),photos:[...overview.querySelectorAll('img')].map(img=>({alt:img.alt,src:img.getAttribute('src'),width:img.getBoundingClientRect().width,height:img.getBoundingClientRect().height,naturalWidth:img.naturalWidth,loaded:img.complete&&img.naturalWidth>0})),menuButton:rect(document.querySelector('[data-testid="management-navigation-toggle"]'))}})()`);
      assert(baseline.scrollWidth<=width,`Renter rentals page fits ${width}px with no horizontal page overflow: ${JSON.stringify(baseline)}`);
      const breadcrumb=await browser.evaluate(`(()=>{const nav=document.querySelector('[aria-label="Breadcrumb"]'),current=nav?.querySelector('[aria-current="page"]');return{visible:!!nav&&nav.getBoundingClientRect().width>0,current:current?.textContent?.trim(),currentFits:!!current&&current.scrollWidth<=current.clientWidth,navWidth:nav?.clientWidth,currentWidth:current?.clientWidth,currentScrollWidth:current?.scrollWidth}})()`);
      assert(breadcrumb.visible&&breadcrumb.currentFits,`The sticky account breadcrumb stays readable at ${width}px: ${JSON.stringify(breadcrumb)}`);
      assert(baseline.headerChildren.every((node,index,list)=>list.slice(index+1).every(other=>node.right<=other.left+1||other.right<=node.left+1||node.bottom<=other.top+1||other.bottom<=node.top+1)),`Header logo, breadcrumb and actions do not overlap at ${width}px: ${JSON.stringify(baseline.headerChildren)}`);
      for(const [name,box] of [["header",baseline.header],["content",baseline.content],["benefit tiles",baseline.benefits],["account credit",baseline.credit],["referral",baseline.referral],["rentals",baseline.overview],["history",baseline.archive],["favourites",baseline.favourites]])assert(box&&box.left>=-1&&box.right<=width+1,`${name} stays within ${width}px: ${JSON.stringify(box)}`);
      assert(!baseline.calendar,"The duplicate right-side rental calendar is removed from My rentals");
      assert.equal(baseline.sidePanelCount,1,"My rentals keeps its left navigation and has no unwanted right-side panel");
      assert(baseline.benefits.top<baseline.overview.top&&baseline.credit.top===baseline.benefits.top,"Credit, Encore and referral tiles appear above rentals");
      const benefitTiles=await browser.evaluate(`(()=>{const root=document.querySelector('[data-testid="renter-benefit-tiles"]'),cards=[...root.children].map(e=>({height:e.getBoundingClientRect().height,testId:e.getAttribute('data-testid')||e.querySelector('[data-testid]')?.getAttribute('data-testid')})),referral=root.querySelector('[data-testid="renter-referral-tile"]'),copy=referral?.querySelector('[data-testid="copy-referral-code"]'),encore=root.querySelector('[data-testid="account-encore-tile"]'),typeSize=selector=>Number.parseFloat(getComputedStyle(root.querySelector(selector)).fontSize);return{cards,referralHeight:referral?.getBoundingClientRect().height,referralCode:referral?.textContent?.includes('ALEXFILM10')&&!!copy&&!copy.disabled,referralSummary:referral?.querySelector('[data-testid="referral-benefit-summary"]')?.textContent?.trim(),referralTerms:referral?.querySelector('a[href="/legal/referrals"]')?.textContent?.trim(),creditTitle:root.querySelector('[data-testid="account-credit-tile"]')?.querySelector('p')?.textContent?.trim(),creditSummary:root.querySelector('[data-testid="account-credit-summary"]')?.textContent?.trim(),encoreProgress:encore?.querySelector('[data-testid="account-encore-progress"]')?.textContent?.trim(),encoreSummary:encore?.querySelector('[data-testid="account-encore-summary"]')?.textContent?.trim(),encoreAccessibleLabel:encore?.getAttribute('aria-label'),summarySizes:[typeSize('[data-testid="account-credit-summary"]'),typeSize('[data-testid="account-encore-summary"]'),typeSize('[data-testid="referral-benefit-summary"]')],loading:referral?.textContent?.includes('Creating code')}})()`);
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="account-credit-balance"]')?.textContent`),"£7.25",`The wallet tile shows the live, expiry-aware balance rather than the cached profile snapshot at ${width}px`);
      assert(benefitTiles.cards.length===3&&benefitTiles.cards.every(card=>card.height<=180)&&benefitTiles.referralHeight<=180,`Credit, Encore and referral remain compact tiles at ${width}px: ${JSON.stringify(benefitTiles)}`);
      assert(benefitTiles.creditTitle==="Account credit"&&benefitTiles.creditSummary.includes("Earned and refund credit can pay")&&benefitTiles.creditSummary.includes("after savings")&&benefitTiles.creditSummary.includes("Check each credit’s expiry")&&benefitTiles.encoreProgress==="2 / 3 reviewed rentals"&&benefitTiles.encoreAccessibleLabel.includes("Encore II")&&benefitTiles.encoreSummary.includes("10%")&&benefitTiles.referralSummary.includes("first rental")&&benefitTiles.referralSummary.includes("40% off your next")&&benefitTiles.referralSummary.includes("paid, verified")&&benefitTiles.referralTerms==="Referral terms ↗",`Reward tiles show concise, accurate credit, Encore and referral rules at ${width}px: ${JSON.stringify(benefitTiles)}`);
      assert(benefitTiles.summarySizes.every(size=>size>=11),`Reward guidance remains readable at ${width}px: ${JSON.stringify(benefitTiles.summarySizes)}`);
      assert(benefitTiles.referralCode&&!benefitTiles.loading,`The referral tile shows its loaded invite-code state at ${width}px: ${JSON.stringify(benefitTiles)}`);
      if(width===320){
        for(const [level,roman,percent] of [[1,'I',2],[2,'II',4],[3,'III',10]]){
          await browser.evaluate(`window.__syntheticAccount={...window.__syntheticAccount,loyaltyAdminAssigned:true,loyaltyLevel:${level},loyaltyPercent:${percent},loyaltyCompleted:0};window.dispatchEvent(new Event('synthetic-account-update'))`);
          await until(`document.querySelector('[data-testid="account-encore-tile"]')?.getAttribute('aria-label')?.includes('Encore ${roman} · assigned')`,'Assigned Encore tier is named');
          const assigned=await browser.evaluate(`document.querySelector('[data-testid="account-encore-tile"]').textContent`);
          assert(assigned.includes('Encore '+roman+' · assigned')&&assigned.includes(`${percent}% off`)&&assigned.includes('0 / 3 reviewed rentals'),`Assigned Encore ${roman} displays its benefits independently of earned progress`);
        }
        await browser.evaluate(`window.__syntheticAccount={...window.__syntheticAccount,loyaltyAdminAssigned:false,loyaltyLevel:1,loyaltyPercent:4,loyaltyCompleted:2};window.dispatchEvent(new Event('synthetic-account-update'))`);
        await until(`document.querySelector('[data-testid="account-encore-progress"]')?.textContent==='2 / 3 reviewed rentals'`,'Earned Encore fixture restored');
      }
      assert(baseline.favourites.top>baseline.overview.top,"Favourites remain at the bottom of My rentals");
      const favourite=await browser.evaluate(`(()=>{const section=document.querySelector('[data-testid="renter-favourites"]'),card=section?.querySelector('[data-testid="synthetic-favorite-card"]');return{sectionTitle:section?.querySelector('h2')?.textContent?.trim(),title:card?.textContent?.trim(),href:card?.getAttribute('href')}})()`);
      assert.deepEqual(favourite,{sectionTitle:"Favourites",title:"Sony 24-70mm f/2.8 G Master lens",href:"/gear/sony-24-70-g-master"},`Saved favorites render under My rentals at ${width}px: ${JSON.stringify(favourite)}`);
      if(width===320){
        await browser.evaluate(`window.__syntheticAccount={...window.__syntheticAccount,favorites:[${JSON.stringify(favoriteListing._id)},'stale-item']};window.dispatchEvent(new Event('synthetic-account-update'))`);
        await until(`document.querySelector('[data-testid="renter-favourites"]')?.textContent.includes('1 saved item is no longer available')`,'Unavailable items are shown alongside available favourites');
        await browser.evaluate(`document.querySelector('[data-testid="renter-favourites"] button').click()`);
        await until(`window.__syntheticAccount.favorites.length===1&&!document.querySelector('[data-testid="renter-favourites"] button')`,'Cleanup preserves available favourites');
        await browser.evaluate(`window.__syntheticListings=[];window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
        await until(`document.querySelector('[data-testid="renter-favourites"]')?.textContent.includes('no longer available to view')`,'Stale saved items show an informative empty state');
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-favourites"]')?.querySelector('span')?.textContent`),undefined,'Unavailable items do not inflate the visible favourites count');
        await browser.evaluate(`document.querySelector('[data-testid="renter-favourites"] button').click()`);
        await until(`document.querySelector('[data-testid="renter-favourites"]')?.textContent.includes('No favourites yet')`,'Unavailable favourites can be removed');
        await browser.evaluate(`window.__syntheticListings=[${JSON.stringify(favoriteListing)}];window.__syntheticAccount={...window.__syntheticAccount,favorites:[${JSON.stringify(favoriteListing._id)}]};window.dispatchEvent(new Event('synthetic-account-update'))`);
        await until(`!!document.querySelector('[data-testid="synthetic-favorite-card"]')`,'Available favourite returns after refreshing the fixture');
      }
      assert(baseline.toolbar.top>=baseline.benefits.bottom-1,"Rental shortcuts sit below the rewards row without overlapping it");
      const historyRow=await browser.evaluate(`(()=>{const row=document.querySelector('[data-testid="renter-rental-history"] tbody tr'),status=row?.querySelector('[data-label="Status"] span'),button=row?.querySelector('button');return {status:status?.textContent.trim(),ready:status?.dataset.ready,chatLabel:button?.getAttribute('aria-label'),visibleAction:button?.querySelector('small')?.textContent.trim()}})()`);
      assert.equal(historyRow.status,'Documents needed',`Upcoming rental shows the shared verification stage at ${width}px`);
      assert.equal(historyRow.ready,'false',`Verification requiring action does not use the ready colour at ${width}px`);
      assert.match(historyRow.chatLabel,/^Open chat about /,`Rental history makes the chat action clear at ${width}px`);
      assert.equal(historyRow.visibleAction,'Open rental chat →',`Rental chat action is visible at ${width}px`);
      assert(baseline.nav.includes("Profile")&&!baseline.nav.some(label=>/membership|security|shoot lists/i.test(label)),"Profile is a first-class account navigation destination; Membership and Security are consolidated inside it");
      assert(!baseline.nav.includes("Favourites"), "Favourites do not duplicate the saved-items section under My rentals");
      assert.equal(await browser.evaluate(`document.querySelector('[data-management-role="renter"]')?.getAttribute('data-management-role')`),"renter",`The customer workspace keeps renter-only presentation at ${width}px`);
      assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid^="admin-account-"],[data-testid^="admin-profile-"],[data-testid^="admin-verification-"]').length`),0,`Admin-only account controls stay out of the renter page at ${width}px`);
      assert(await browser.evaluate(`!!document.querySelector('[data-testid="renter-notification-toggle"]')`),"Notification control remains available in the account top bar");
      if(width===390||width===1440){
        await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]')?.click()`);
        await until(`document.querySelector('[data-testid="renter-notification-toggle"]')?.getAttribute('aria-expanded')==='true'&&!!document.querySelector('[aria-label="Rental notification settings"]')`,`The compact notification control opens its settings at ${width}px`);
        const notificationPanel=await browser.evaluate(`(()=>{const panel=document.querySelector('[aria-label="Rental notification settings"]'),box=panel?.getBoundingClientRect(),header=document.querySelector('[aria-label="Breadcrumb"]')?.closest('header')?.getBoundingClientRect();return{title:panel?.querySelector('h2')?.textContent?.trim(),left:box?.left,right:box?.right,top:box?.top,headerBottom:header?.bottom,width:box?.width,scrollWidth:document.documentElement.scrollWidth}})()`);
        assert.equal(notificationPanel.title,"Stay connected",`Notification settings use a clear labelled panel at ${width}px`);
        assert(notificationPanel.left>=0&&notificationPanel.right<=width&&notificationPanel.scrollWidth<=width,`Notification settings stay inside the viewport at ${width}px: ${JSON.stringify(notificationPanel)}`);
        assert(notificationPanel.top>=notificationPanel.headerBottom-1,`Notification settings do not cover the account header at ${width}px: ${JSON.stringify(notificationPanel)}`);
        const notificationShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`account-notification-panel-${width}.png`),Buffer.from(notificationShot.data,"base64"));
        await browser.evaluate(`document.querySelector('[aria-label="Close notification settings"]')?.click()`);
        await until(`document.querySelector('[data-testid="renter-notification-toggle"]')?.getAttribute('aria-expanded')==='false'&&document.activeElement===document.querySelector('[data-testid="renter-notification-toggle"]')`,`Closing notification settings returns focus to the compact toggle at ${width}px`);
      }
      assert(await browser.evaluate(`(()=>{const image=document.querySelector('[data-testid="account-profile-menu-trigger"] img');return !!image&&image.complete&&image.naturalWidth>0})()`),`The authenticated account photo appears in the profile shortcut at ${width}px`);
      assert(await browser.evaluate(`!document.body.innerText.toUpperCase().includes('FORM / SEVEN')`),`FORM 7 stays off authenticated account screens at ${width}px`);
      assert(await browser.evaluate(`!!document.querySelector('[aria-label="Breadcrumb"]')&&getComputedStyle(document.querySelector('[aria-label="Breadcrumb"]')?.closest('header')?.parentElement).position==='sticky'`),"The account breadcrumb remains in the sticky top bar");
      const shortcuts=await browser.evaluate(`(()=>{const root=document.querySelector('[data-testid="account-top-actions"]'),r=e=>{const b=e.getBoundingClientRect();return{left:b.left,right:b.right,top:b.top,bottom:b.bottom,width:b.width,height:b.height}},items=[...root.children].map(e=>({label:e.getAttribute('aria-label'),...r(e)})),credit=root.querySelector('[data-testid="account-credit-shortcut"]');return{items,gear:!!root.querySelector('[aria-label="Browse gear"]'),profile:!!document.querySelector('[data-testid="account-profile-menu-trigger"]'),profileDuplicate:!!root.querySelector('[aria-label="Open profile"]'),notifications:!!root.querySelector('[data-testid="renter-notification-toggle"]'),credit:credit?.textContent.trim(),creditLabel:credit?.getAttribute('aria-label')}})()`);
      assert(shortcuts.gear&&shortcuts.profile&&!shortcuts.profileDuplicate&&shortcuts.notifications&&shortcuts.credit===`£${(7.25).toFixed(2)}`&&shortcuts.creditLabel.includes("£7.25"),`Top bar keeps gear, profile, notifications, and live credit at ${width}px: ${JSON.stringify(shortcuts)}`);
      if(width===390){
        await browser.evaluate(`window.__syntheticCreditBalance={status:'unavailable'};window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
        await until(`document.querySelector('[data-testid="account-credit-shortcut"]')?.textContent==='£—'`,"The account credit shortcut shows an unavailable state");
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="account-credit-shortcut"]')?.getAttribute('aria-label')`),'Account credit unavailable','Screen readers do not announce unavailable credit as available');
        await browser.evaluate(`window.__syntheticCreditBalance={accountId:${JSON.stringify(accountFixture._id)},status:'available',available:7.25,nextExpiry:null};window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
        await until(`document.querySelector('[data-testid="account-credit-shortcut"]')?.textContent==='£7.25'`,"The account credit shortcut recovers after a refresh");
      }
      await browser.evaluate(`document.querySelector('[data-testid="account-profile-menu-trigger"]')?.click()`);
      await until(`document.querySelector('[data-testid="account-profile-menu-trigger"]')?.getAttribute('aria-expanded')==='true'&&!!document.querySelector('#renter-profile-menu [data-testid="account-menu-signout"]')`,`avatar menu opens with profile and sign-out actions at ${width}px`);
      const profileMenuDestinations=await browser.evaluate(`(()=>{const menu=document.querySelector('#renter-profile-menu');return{items:[...menu.querySelectorAll('[data-testid^="account-profile-menu"]')].map(item=>({id:item.getAttribute('data-testid'),label:item.getAttribute('data-testid')==='account-profile-menu-messages'?'Messages':item.textContent.trim(),href:item.getAttribute('href')||item.getAttribute('data-href')})),links:[...menu.querySelectorAll('a')].map(item=>item.getAttribute('href'))}})()`);
      assert.deepEqual(profileMenuDestinations.items.map(item=>item.label),['Messages','Profile settings','How it works','✦ Join the Creative Collective'],`Account profile menu keeps account controls concise, with membership consolidated under Profile settings at ${width}px: ${JSON.stringify(profileMenuDestinations)}`);
      assert.deepEqual(profileMenuDestinations.links,['/how-it-works','/join'],`The account menu avoids duplicating membership navigation already consolidated under Profile settings at ${width}px: ${JSON.stringify(profileMenuDestinations)}`);
      assert.equal(profileMenuDestinations.items[0].href,'/account#chat',`Messages retains the public destination while using account-local navigation at ${width}px`);
      if(width===390||width===1440){const shot=await browser.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(out,`account-avatar-menu-${width}.png`),Buffer.from(shot.data,"base64"));}
      assert(await browser.evaluate(`(()=>{const menu=document.querySelector('#renter-profile-menu'),profile=menu?.querySelector('[data-testid="account-profile-menu"]'),signout=menu?.querySelector('[data-testid="account-menu-signout"]');return !!profile&&!!signout&&profile.getBoundingClientRect().height>=44&&signout.getBoundingClientRect().height>=44})()`),`Profile and sign-out stay clear, reachable, and touch-sized at ${width}px`);
      if(width===390){
        const accountPath=await browser.evaluate(`location.pathname`);
        await browser.evaluate(`document.querySelector('[data-testid="account-profile-menu-messages"]')?.click()`);
        await until(`location.hash==='#chat'&&!!document.querySelector('[data-management-role="renter"][data-management-screen="messages"]')`,`Messages switches the account workspace without leaving the account route at ${width}px`);
        assert.equal(await browser.evaluate(`location.pathname`),accountPath,"Messages preserves the current account route");
        await browser.evaluate(`document.querySelector('[aria-label="Breadcrumb"] button')?.click()`);
        await until(`location.hash==='#rentals'&&!!document.querySelector('[data-management-role="renter"][data-management-screen="rentals"]')`,`The breadcrumb restores My rentals after opening Messages at ${width}px`);
        await browser.evaluate(`document.querySelector('[data-testid="account-profile-menu-trigger"]')?.click()`);
        await until(`!!document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]')`,`The profile menu reopens after returning from Messages at ${width}px`);
      }
      await browser.evaluate(`(()=>{document.querySelector('[data-testid="account-profile-menu"]')?.focus();document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))})()`);
      await until(`document.querySelector('[data-testid="account-profile-menu-trigger"]')?.getAttribute('aria-expanded')==='false'&&document.activeElement===document.querySelector('[data-testid="account-profile-menu-trigger"]')`,`Escape closes avatar menu and restores focus at ${width}px`);
      if(width===1440){
        await browser.evaluate(`document.querySelector('[data-testid="account-profile-menu-trigger"]')?.click()`);
        await until(`!!document.querySelector('#renter-profile-menu [data-testid="account-menu-signout"]')`,`sign-out remains in the avatar menu at ${width}px`);
        await browser.evaluate(`document.querySelector('#renter-profile-menu [data-testid="account-menu-signout"]')?.click()`);
        await until(`window.__signOutCount===1`,`avatar-menu sign-out invokes the account sign-out action`);
        await browser.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      }
      if(width>=641){
        await browser.evaluate(`document.querySelector('[data-testid="management-navigation-toggle"]')?.click()`);
        await until(`!!document.querySelector('#renter-site-links-menu')`,`desktop site-navigation menu opens at ${width}px`);
        if(width===1440){const shot=await browser.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(out,"account-site-links-1440.png"),Buffer.from(shot.data,"base64"));}
        const siteLinks=await browser.evaluate(`(()=>[...document.querySelectorAll('#renter-site-links-menu a')].map(link=>({label:link.textContent.trim(),href:link.getAttribute('href')})) )()`);
        assert.deepEqual(siteLinks.map(link=>link.href),["/gear","/#reviews","/membership","/how-it-works","/guides","/about","/join","/contact"],`Desktop site menu reuses all public destinations at ${width}px: ${JSON.stringify(siteLinks)}`);
        await browser.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
        await until(`!document.querySelector('#renter-site-links-menu')&&document.activeElement===document.querySelector('[data-testid="management-navigation-toggle"]')`,`Escape closes site menu and restores focus at ${width}px`);
      }
      if(width<=640) assert(shortcuts.items.filter(item=>item.width>0).every(item=>item.width>=44&&item.height>=44),`Mobile account shortcuts have usable touch targets at ${width}px: ${JSON.stringify(shortcuts.items)}`);
      if(width===320){
        await browser.evaluate(`window.__syntheticCreditBalance={...window.__syntheticCreditBalance,available:12345.67};window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
        await until(`document.querySelector('[data-testid="account-credit-shortcut"]')?.textContent==='£12,345.67'&&document.querySelector('[data-testid="account-credit-balance"]')?.textContent==='£12,345.67'`,"The account header and credit tile show the same grouped sterling balance");
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="account-credit-shortcut"]').getAttribute('aria-label')`),"Account credit £12,345.67 available");
        const largeBalance=await browser.evaluate(`(()=>{const shortcut=document.querySelector('[data-testid="account-credit-shortcut"]'),rect=shortcut.getBoundingClientRect();return{scrollWidth:document.documentElement.scrollWidth,textWidth:shortcut.scrollWidth,clientWidth:shortcut.clientWidth,left:rect.left,right:rect.right}})()`);
        assert(largeBalance.scrollWidth<=width&&largeBalance.textWidth<=largeBalance.clientWidth&&largeBalance.left>=0&&largeBalance.right<=width,`A larger credit balance remains readable without overflowing on mobile: ${JSON.stringify(largeBalance)}`);
        await browser.evaluate(`window.__syntheticCreditBalance={...window.__syntheticCreditBalance,available:7.25};window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
        await until(`document.querySelector('[data-testid="account-credit-shortcut"]')?.textContent==='£7.25'`,"The original fixture balance returns");
      }
      assert(shortcuts.items.every((item,index,list)=>item.left>=-1&&item.right<=width+1&&list.slice(index+1).every(other=>item.right<=other.left+1||other.right<=item.left+1)),`Top bar shortcuts fit without overlap at ${width}px: ${JSON.stringify(shortcuts.items)}`);
      await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]')?.click()`);
      await until(`document.querySelector('[data-testid="renter-notification-toggle"]')?.getAttribute('aria-expanded')==='true'&&!!document.querySelector('#renter-notification-settings')`,`notification toggle opens its account settings at ${width}px`);
      await until(`document.activeElement===document.querySelector('#renter-notification-settings')`,`Opening notification settings moves focus into the panel at ${width}px`);
      await browser.evaluate(`document.querySelector('#renter-notification-settings button[aria-label="Close notification settings"]')?.focus();window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
      await until(`!document.querySelector('#renter-notification-settings')&&document.activeElement===document.querySelector('[data-testid="renter-notification-toggle"]')`,`Escape closes notification settings and returns focus to the toggle at ${width}px`);
      await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]')?.click()`);
      await until(`!!document.querySelector('#renter-notification-settings')`,`Notification settings reopen at ${width}px`);
      await browser.evaluate(`document.querySelector('#renter-notification-settings button[aria-label="Close notification settings"]')?.click()`);
      await until(`!document.querySelector('#renter-notification-settings')&&document.activeElement===document.querySelector('[data-testid="renter-notification-toggle"]')`,`Close returns focus to the notification toggle at ${width}px`);
      await browser.evaluate(`document.querySelector('[data-testid="renter-notification-toggle"]').click()`);
      await until(`document.activeElement===document.querySelector('#renter-notification-settings')`,`Notification panel focus is restored on another opening at ${width}px`);
      await browser.evaluate(`(()=>{const gear=document.querySelector('[aria-label="Browse gear"]');gear.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));gear.focus()})()`);
      await until(`!document.querySelector('#renter-notification-settings')&&document.activeElement===document.querySelector('[aria-label="Browse gear"]')`,`An outside pointer dismisses alerts without taking focus from the selected control at ${width}px`);
      assert(baseline.headerChildren.every((node,index,list)=>list.slice(index+1).every(other=>node.right<=other.left+1||other.right<=node.left+1||node.bottom<=other.top+1||other.bottom<=node.top+1||node.width===0||other.width===0)),`Account header controls do not overlap at ${width}px: ${JSON.stringify(baseline.headerChildren)}`);
      assert(baseline.tables.every(table=>table.box.left>=-1&&table.box.right<=width+1&&table.cells.every(cell=>cell.left>=-1&&cell.right<=width+1)),`Rental history table cells stay inside the viewport at ${width}px: ${JSON.stringify(baseline.tables)}`);
      assert(baseline.photos.filter(image=>image.width>0).length>=3&&baseline.photos.filter(image=>image.width>0).every(image=>image.height>0&&image.loaded),`Synthetic rental images load at ${width}px: ${JSON.stringify(baseline.photos)}`);
      assert(baseline.photos.some(image=>image.alt.includes("ARRI Alexa Mini LF")&&image.src==="/arri-deconstruct-poster.jpg"&&image.loaded&&image.naturalWidth>0),`The camera listing uses its real local product photograph rather than a category illustration at ${width}px: ${JSON.stringify(baseline.photos)}`);
      if(width>=1100){const beforeHover=await browser.evaluate(`(()=>{const root=document.querySelector('[data-testid="renter-overview"]'),image=root?.querySelector('img'),card=image?.closest('article'),r=card?.getBoundingClientRect(),photo=image?.getBoundingClientRect();return{point:photo?{x:photo.x+photo.width/2,y:photo.y+photo.height/2}:null,card:r?{width:r.width,height:r.height}:null,src:image?.getAttribute('src'),className:image?.className,loaded:!!image&&image.complete&&image.naturalWidth>0}})()`);assert(beforeHover.point&&beforeHover.loaded,`Featured rental has a loaded real listing photo before hover: ${JSON.stringify({beforeHover,photos:baseline.photos})}`);await browser.cmd("Input.dispatchMouseEvent",{type:"mouseMoved",...beforeHover.point});await wait(180);const afterHover=await browser.evaluate(`(()=>{const image=document.querySelector('[data-testid="renter-overview"] img'),card=image?.closest('article'),r=card?.getBoundingClientRect(),photo=image?.getBoundingClientRect(),style=image&&getComputedStyle(image);return{card:r?{width:r.width,height:r.height}:null,photo:photo?{width:photo.width,height:photo.height}:null,loaded:!!image&&image.complete&&image.naturalWidth>0,opacity:style?.opacity,visibility:style?.visibility}})()`);assert(afterHover.loaded&&afterHover.photo.width>0&&afterHover.photo.height>0&&afterHover.opacity!=="0"&&afterHover.visibility==="visible"&&afterHover.card.width===beforeHover.card.width&&afterHover.card.height===beforeHover.card.height,`Hover keeps the real rental photo visible without jumping the tile layout: ${JSON.stringify({beforeHover,afterHover})}`);await browser.cmd("Input.dispatchMouseEvent",{type:"mouseMoved",x:1,y:1});}
      if(width>=1100){await until(`(()=>{const image=document.querySelector('img[src="/arri-deconstruct-poster.jpg"]');return !!image&&image.complete&&image.naturalWidth>0})()`,"real account sidebar brand image loads");assert(await browser.evaluate(`(()=>{const image=document.querySelector('img[src="/arri-deconstruct-poster.jpg"]');return !!image&&image.naturalWidth===1920&&image.naturalHeight===1080})()`),"The real management brand image loads from its existing public asset");}
      const rentalShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`account-rentals-${width}.png`),Buffer.from(rentalShot.data,"base64"));
      const rentalDetails=await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="renter-overview"] article[data-rental-featured]'),detail=[...card?.querySelectorAll('details')??[]].find(node=>node.querySelector('summary')?.textContent.includes('View rental details and options'));if(detail)detail.open=true;const text=card?.innerText??'',total=card?.querySelector('header > div:last-child > p')?.textContent?.trim()??'',security=(text.match(/Saved-card future-claim ceiling/g)??[]).length,logistics=card?.querySelector('[data-rental-layout] > div > p')?.textContent?.trim()??'';return{detail:!!detail,open:!!detail?.open,securityCopies:security,securityText:card?.querySelector('[data-rental-security]')?.innerText??'',policy:window.__syntheticBookings[0]?.securityPolicyVersion,featuredTitle:card?.querySelector('h2')?.textContent,total,totalCopies:total?text.split(total).length-1:0,logisticsRepeated:!!logistics&&!!detail?.innerText.includes(logistics),width:innerWidth,documentWidth:document.documentElement.scrollWidth,cardWidth:card?.clientWidth,cardScrollWidth:card?.scrollWidth,detailRect:detail?{left:detail.getBoundingClientRect().left,right:detail.getBoundingClientRect().right,width:detail.getBoundingClientRect().width}:null}})()`);
      assert(rentalDetails.detail&&rentalDetails.open,`The primary rental details can be opened at ${width}px: ${JSON.stringify(rentalDetails)}`);
      assert(await browser.evaluate(`(()=>{const title=document.querySelector('[data-testid="renter-overview"] article[data-rental-featured] h2');return !!title&&title.scrollHeight<=title.clientHeight+1&&title.scrollWidth<=title.clientWidth+1})()`),`The featured rental title is fully visible at ${width}px`);
      assert(rentalDetails.securityCopies===(rentalDetails.policy==="2026-11-setup-intent-v1"?0:1)&&rentalDetails.totalCopies===1&&!rentalDetails.logisticsRepeated,`Expanded rental details avoid repeating the saved-card ceiling, total, and handover summary at ${width}px: ${JSON.stringify(rentalDetails)}`);
      assert(rentalDetails.documentWidth<=width&&rentalDetails.cardScrollWidth<=rentalDetails.cardWidth+1&&rentalDetails.detailRect.left>=-1&&rentalDetails.detailRect.right<=width+1,`Expanded rental details remain inside the renter page at ${width}px: ${JSON.stringify(rentalDetails)}`);
      await browser.evaluate(`document.querySelector('[data-testid="renter-overview"] article[data-rental-featured] details:last-of-type')?.scrollIntoView({block:'center',behavior:'instant'})`);await wait(60);
      const expandedRentalShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`account-rental-details-${width}.png`),Buffer.from(expandedRentalShot.data,"base64"));
      await browser.evaluate(`window.scrollTo({top:0,left:0,behavior:'instant'})`);
      await browser.evaluate(`document.querySelector('[data-testid="renter-overview"] table')?.closest('section')?.parentElement?.scrollIntoView({block:'start',behavior:'instant'})`);await wait(100);
      const pinnedBar=await browser.evaluate(`(()=>{const bar=document.querySelector('[aria-label="Breadcrumb"]')?.parentElement,rect=bar?.getBoundingClientRect();return{scrollY,top:rect?.top,bottom:rect?.bottom,height:rect?.height}})()`);
      assert(pinnedBar.scrollY>0&&Math.abs(pinnedBar.top)<1&&pinnedBar.bottom>0,`Account top bar stays pinned and usable while scrolling at ${width}px: ${JSON.stringify(pinnedBar)}`);
      const historyGeometry=await browser.evaluate(`(()=>{const section=document.querySelector('[data-testid="renter-overview"] table')?.closest('section')?.parentElement,r=section.getBoundingClientRect(),rows=[...section.querySelectorAll('tbody tr')].map(row=>{const rowRect=row.getBoundingClientRect(),cells=[...row.querySelectorAll('td')].map(cell=>{const c=cell.getBoundingClientRect(),range=document.createRange(),title=cell.querySelector('[data-testid="rental-item-title"]');range.selectNodeContents(cell);const text=[...range.getClientRects()].map(x=>({left:x.left,right:x.right,top:x.top,bottom:x.bottom})),titleRect=title?.getBoundingClientRect(),titleClip=title?{left:titleRect.left,right:titleRect.right,top:titleRect.top,bottom:titleRect.bottom,height:titleRect.height,overflow:getComputedStyle(title).overflow,textOverflow:getComputedStyle(title).textOverflow,lineClamp:getComputedStyle(title).webkitLineClamp,scrollHeight:title.scrollHeight,clientHeight:title.clientHeight}:null;return{left:c.left,right:c.right,top:c.top,bottom:c.bottom,text,titleClip}});return{display:getComputedStyle(row).display,left:rowRect.left,right:rowRect.right,top:rowRect.top,bottom:rowRect.bottom,height:rowRect.height,cells}});return{top:r.top,bottom:r.bottom,width:r.width,rows,scrollWidth:document.documentElement.scrollWidth}})()`);
      assert(historyGeometry.scrollWidth<=width,`History view remains within ${width}px after scrolling`);
      const historyShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`account-history-${width}.png`),Buffer.from(historyShot.data,"base64"));
      const historyRowsFit=historyGeometry.rows.every(row=>{
        if(row.left< -1||row.right>width+1)return false;
        return row.cells.every(cell=>{
          if(cell.left<row.left-1||cell.right>row.right+1)return false;
          return cell.text.every(line=>{
            const inside=line.left>=cell.left-1&&line.right<=cell.right+1;
            const clippedTitle=cell.titleClip&&cell.titleClip.left>=cell.left-1&&cell.titleClip.right<=cell.right+1&&cell.titleClip.overflow==='hidden'&&cell.titleClip.textOverflow==='ellipsis';
            return inside||clippedTitle;
          });
        });
      });
      assert(historyRowsFit,`History rows and labels stay in their card/table bounds at ${width}px: ${JSON.stringify(historyGeometry)}`);
      if(width<900){
        const invoiceTargetHeights=await browser.evaluate(`[...document.querySelectorAll('[data-testid="renter-overview"] table tbody tr')].map(row=>row.querySelector('td:last-child button')?.getBoundingClientRect().height??0)`);
        assert(historyGeometry.rows.every((row,index)=>{
          const invoiceTargetHeight=invoiceTargetHeights[index];
          return row.display==='grid'&&(!invoiceTargetHeight || invoiceTargetHeight>=44);
        }),`Narrow history uses cards with usable invoice touch targets at ${width}px: ${JSON.stringify(historyGeometry.rows.map((row,index)=>({display:row.display,height:row.height,invoiceTargetHeight:invoiceTargetHeights[index]})))}`);
        assert(await browser.evaluate(`[...document.querySelectorAll('[data-testid="renter-rental-history"] [data-testid="rental-item-title"]')].every(title=>title.scrollHeight<=title.clientHeight+1&&title.scrollWidth<=title.clientWidth+1)`),`Narrow item titles remain fully visible at ${width}px`);
      }else assert(historyGeometry.rows.every(row=>row.display==='table-row'),`Tablet and desktop-width history preserves its table layout at ${width}px`);
      if(width<640){
        await browser.evaluate(`(()=>{window.__accountMenuOriginalOverflow=document.body.style.overflow;document.body.style.overflow='clip'})()`);
        await browser.evaluate(`(()=>{const toggle=document.querySelector('[data-testid="management-navigation-toggle"]');if(toggle?.getAttribute('aria-expanded')!=='true')toggle?.click()})()`);
        await until(`document.querySelector('[data-testid="management-navigation-toggle"]')?.getAttribute('aria-expanded')==='true'`,`mobile account menu opens at ${width}px`);
        await until(`document.activeElement===document.querySelector('[aria-label="Close account menu"]')`,`Mobile navigation moves focus into the account drawer at ${width}px`);
        const drawerSemantics=await browser.evaluate(`(()=>{const drawer=document.querySelector('#management-navigation-dialog'),toggle=document.querySelector('[data-testid="management-navigation-toggle"]'),header=toggle?.closest('header')?.parentElement,shell=document.querySelector('[data-management-role="renter"]'),workspace=shell?.querySelector('main')?.parentElement,backdrop=document.querySelector('[data-testid="management-menu-backdrop"]');return{role:drawer?.getAttribute('role'),modal:drawer?.getAttribute('aria-modal'),label:document.getElementById(drawer?.getAttribute('aria-labelledby'))?.textContent?.trim(),headerInert:header?.inert,headerHidden:header?.getAttribute('aria-hidden'),workspaceInert:workspace?.inert,workspaceHidden:workspace?.getAttribute('aria-hidden'),bodyOverflow:document.body.style.overflow,backdropVisible:!!backdrop&&backdrop.getBoundingClientRect().width>0}})()`);
        assert.deepEqual(drawerSemantics,{role:'dialog',modal:'true',label:'Account and site navigation',headerInert:true,headerHidden:'true',workspaceInert:true,workspaceHidden:'true',bodyOverflow:'hidden',backdropVisible:true},`Mobile account menu behaves as an accessible modal and locks page scroll at ${width}px: ${JSON.stringify(drawerSemantics)}`);
        if(width===390){const shot=await browser.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(out,"account-site-links-390.png"),Buffer.from(shot.data,"base64"));}
        const mobileLinks=await browser.evaluate(`(()=>[...document.querySelectorAll('[aria-label="Public site pages"] a')].map(link=>link.getAttribute('href')))()`);
        assert.deepEqual(mobileLinks,["/gear","/#reviews","/membership","/how-it-works","/guides","/about","/join","/contact"],`Mobile account menu includes the same public pages at ${width}px`);
        const wrapped=await browser.evaluate(`(()=>{const drawer=document.querySelector('aside'),close=drawer?.querySelector('[aria-label="Close account menu"]'),focusable=[...drawer.querySelectorAll('a[href],button:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(el=>el.getClientRects().length>0);close?.focus();document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true}));return focusable.at(-1)===document.activeElement})()`);
        assert(wrapped,`Shift+Tab wraps inside the open mobile navigation at ${width}px`);
        await browser.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
        await until(`document.querySelector('[data-testid="management-navigation-toggle"]')?.getAttribute('aria-expanded')==='false'&&document.activeElement===document.querySelector('[data-testid="management-navigation-toggle"]')`,`Escape closes mobile navigation and returns focus at ${width}px`);
        assert.equal(await browser.evaluate(`document.body.style.overflow`),'clip',`Closing the account drawer restores the page's prior scroll style at ${width}px`);
        await browser.evaluate(`document.body.style.overflow=window.__accountMenuOriginalOverflow`);
        await browser.evaluate(`document.querySelector('[data-testid="management-navigation-toggle"]')?.click()`);
        await until(`document.querySelector('[data-testid="management-navigation-toggle"]')?.getAttribute('aria-expanded')==='true'`,`account drawer reopens for account navigation at ${width}px`);
        await browser.evaluate(`document.querySelector('[aria-label="Close account menu"]')?.click()`);
        await until(`document.querySelector('[data-testid="management-navigation-toggle"]')?.getAttribute('aria-expanded')==='false'&&document.activeElement===document.querySelector('[data-testid="management-navigation-toggle"]')`,`The close button returns focus and dismisses the account drawer at ${width}px`);
      }
      const scrollBeforeProfile=await browser.evaluate(`window.scrollY`);
      assert(scrollBeforeProfile>0,`Profile navigation starts from a scrolled rental view at ${width}px`);
      await browser.evaluate(`document.querySelector('[data-testid="account-profile-menu-trigger"]')?.click()`);
      await until(`!!document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]')`,`avatar menu opens for Profile navigation at ${width}px`);
      await browser.evaluate(`document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]')?.click()`);
      await until(`!!(document.querySelector('[data-management-role="renter"][data-management-screen="profile"]')&&document.querySelector('.account-profile-pill')&&document.querySelector('input[aria-label="Name"]'))`,"profile tab renders");
      await browser.evaluate(`document.querySelector('[data-testid="account-profile-menu-trigger"]')?.click()`);
      await until(`!!document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]')`,`avatar menu exposes Profile settings from ${width}px account routes`);
      await browser.evaluate(`document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]')?.click()`);
      await until(`location.hash==='#profile'&&document.querySelector('[data-testid="account-profile-menu-trigger"]')?.getAttribute('aria-expanded')==='false'`,`Profile settings action preserves the account route at ${width}px`);
      await until(`window.scrollY===0`,`profile tab resets to the top of the account at ${width}px`);
      await checkProfileAvatarMenu(width);
      assert.equal(await browser.evaluate(`[...document.querySelectorAll('[data-management-role="renter"] main h1,[data-management-role="renter"] main h2')].filter(node=>node.textContent.trim()==='Profile').length`),1,"Profile screen has one clear page title, not a duplicate details heading");
      assert(await browser.evaluate(`!!document.querySelector('[data-testid="profile-membership-settings"]')&&!!document.querySelector('[data-testid="profile-security-settings"]')`),"Membership and security controls are consolidated into Profile");
      assert(await browser.evaluate(`['Name','Phone','Default delivery address'].every(name=>{const field=document.querySelector('[aria-label="Profile details"] [aria-label="'+name+'"]');return field?.labels?.length&&field.labels[0].firstChild?.textContent.trim()===name&&field.labels[0].getBoundingClientRect().height>field.getBoundingClientRect().height})`),"Filled profile fields retain visible, associated labels");
      const addressSources=await browser.evaluate(`(()=>{const profileValue=document.querySelector('[aria-label="Profile details"] [aria-label="Default delivery address"]')?.value;return{profileValue,accountValue:window.__syntheticAccount.address,bookingAddresses:window.__syntheticBookings.map(booking=>booking.address)}})()`);
      assert.equal(addressSources.profileValue,accountFixture.address,`The visible default delivery address comes from the renter-owned profile at ${width}px`);
      assert(/^Synthetic renter home/.test(addressSources.profileValue)&&!addressSources.profileValue.includes('Trafalgar Square')&&addressSources.bookingAddresses.every(value=>value!==addressSources.profileValue),`Profile fixture stays distinct from the pickup location and booking address at ${width}px: ${JSON.stringify(addressSources)}`);
      const contactDisplay=await browser.evaluate(`(()=>{const pill=document.querySelector('.account-profile-pill');return{email:[...pill.querySelectorAll('span')].some(node=>node.textContent.trim()===window.__syntheticAccount.email),name:document.querySelector('[aria-label="Profile details"] [aria-label="Name"]')?.value,phone:document.querySelector('[aria-label="Profile details"] [aria-label="Phone"]')?.value,address:document.querySelector('[aria-label="Profile details"] [aria-label="Default delivery address"]')?.value}})()`);
      assert.deepEqual(contactDisplay,{email:true,name:accountFixture.name,phone:accountFixture.phone,address:accountFixture.address},`Profile identity and contact fields display the renter-owned values at ${width}px`);
      if(width===320){
        const originalPhone=accountFixture.phone??"";
        await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label="Name"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Draft name');input.dispatchEvent(new Event('input',{bubbles:true}));window.__syntheticAccount={...window.__syntheticAccount,phone:'020 7000 0000',avatarUrl:'/updated-avatar.png'};window.dispatchEvent(new Event('synthetic-account-update'))})()`);
        await until(`document.querySelector('input[aria-label="Phone"]')?.value==='020 7000 0000'`,"unedited profile fields reflect account updates");
        assert.equal(await browser.evaluate(`document.querySelector('input[aria-label="Name"]')?.value`),"Draft name","An unrelated account update must not erase an unsaved profile edit");
        await browser.evaluate(`(()=>{window.__syntheticAccount={...window.__syntheticAccount,name:'Other customer',phone:${JSON.stringify(originalPhone)},_id:'other-synthetic-account'};window.dispatchEvent(new Event('synthetic-account-update'))})()`);
        await until(`document.querySelector('input[aria-label="Name"]')?.value==='Other customer'`,"switching accounts clears the previous account's draft");
        await browser.evaluate(`(()=>{window.__syntheticAccount=${JSON.stringify(accountFixture)};window.dispatchEvent(new Event('synthetic-account-update'))})()`);
        await until(`document.querySelector('input[aria-label="Name"]')?.value===${JSON.stringify(accountFixture.name??"")}`,"original fixture profile restored");
        await browser.evaluate(`(()=>{window.__deferProfileSave=true;const input=document.querySelector('input[aria-label="Name"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'First draft');input.dispatchEvent(new Event('input',{bubbles:true}));[...document.querySelectorAll('[aria-label="Profile details"] button')].find(button=>button.textContent.trim()==='Save changes').click()})()`);
        await until(`typeof window.__resolveProfileSave==='function'`,"profile save starts");
        assert.equal(await browser.evaluate(`window.__profilePatch.name`),"First draft","Only the submitted draft is sent");
        await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label="Name"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Later edit');input.dispatchEvent(new Event('input',{bubbles:true}));window.__resolveProfileSave();window.__deferProfileSave=false})()`);
        await until(`[...document.querySelectorAll('[aria-label="Profile details"] button')].some(button=>button.textContent.trim()==='Save changes'&&!button.disabled)`,"later edits are not labelled saved after an earlier request resolves");
        assert.equal(await browser.evaluate(`document.querySelector('input[aria-label="Name"]').value`),"Later edit","An edit made during saving remains visible and unsaved");
        await browser.evaluate(`[...document.querySelectorAll('[aria-label="Profile details"] button')].find(button=>button.textContent.trim()==='Save changes').click()`);
        await until(`[...document.querySelectorAll('[aria-label="Profile details"] button')].some(button=>button.textContent.trim()==='Saved')`,"current profile draft is acknowledged after saving");
        await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label="Name"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(accountFixture.name??"")});input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        assert(await browser.evaluate(`[...document.querySelectorAll('[aria-label="Profile details"] button')].some(button=>button.textContent.trim()==='Save changes')`),"Editing a saved profile clears the saved indicator");
        await browser.evaluate(`(()=>{window.__deferProfileSave=true;[...document.querySelectorAll('[aria-label="Profile details"] button')].find(button=>button.textContent.trim()==='Save changes').click()})()`);
        await until(`[...document.querySelectorAll('[aria-label="Profile details"] button')].some(button=>button.textContent.trim()==='Saving…')`,"profile retry starts");
        await browser.evaluate(`window.__rejectProfileSave(new Error('Please check your phone number'))`);
        await until(`document.querySelector('[aria-label="Profile details"] [role="alert"]')?.textContent.includes('Please check your phone number')`,"profile save failure is visible");
        await browser.evaluate(`(()=>{const input=document.querySelector('input[aria-label="Phone"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'+44 7700 900777');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        await until(`!document.querySelector('[aria-label="Profile details"] [role="alert"]')`,"editing a profile field clears the obsolete save error");
        await browser.evaluate(`(()=>{window.__deferProfileSave=true;[...document.querySelectorAll('[aria-label="Profile details"] button')].find(button=>button.textContent.trim()==='Save changes').click()})()`);
        await until(`[...document.querySelectorAll('[aria-label="Profile details"] button')].some(button=>button.textContent.trim()==='Saving…')`,"old account save is pending");
        await browser.evaluate(`(()=>{window.__oldProfileReject=window.__rejectProfileSave;window.__syntheticAccount={...window.__syntheticAccount,name:'Other customer',_id:'other-synthetic-account'};window.dispatchEvent(new Event('synthetic-account-update'))})()`);
        await until(`document.querySelector('input[aria-label="Name"]')?.value==='Other customer'&&[...document.querySelectorAll('[aria-label="Profile details"] button')].some(button=>button.textContent.trim()==='Save changes'&&!button.disabled)`,"new account can save while the old request is pending");
        await browser.evaluate(`[...document.querySelectorAll('[aria-label="Profile details"] button')].find(button=>button.textContent.trim()==='Save changes').click()`);
        await until(`window.__rejectProfileSave!==window.__oldProfileReject`,"new account save starts independently");
        await browser.evaluate(`window.__oldProfileReject(new Error('Previous customer error'))`);
        await wait(100);
        assert(await browser.evaluate(`!document.querySelector('[aria-label="Profile details"]')?.textContent.includes('Previous customer error')&&[...document.querySelectorAll('[aria-label="Profile details"] button')].some(button=>button.textContent.trim()==='Saving…'&&button.getAttribute('aria-disabled')==='true')`),"old-account failure neither exposes its error nor unlocks the new account's pending save");
        await browser.evaluate(`(()=>{window.__resolveProfileSave();window.__deferProfileSave=false})()`);
        await until(`[...document.querySelectorAll('[aria-label="Profile details"] button')].some(button=>button.textContent.trim()==='Saved')`,"new account save completes normally");
        await browser.evaluate(`(()=>{window.__syntheticAccount=${JSON.stringify(accountFixture)};window.dispatchEvent(new Event('synthetic-account-update'))})()`);
        await until(`document.querySelector('input[aria-label="Name"]')?.value===${JSON.stringify(accountFixture.name??"")}`,"fixture restored after account switch");
      }
      const profileSettingsOrder=await browser.evaluate(`(()=>{const root=document.querySelector('[data-management-role="renter"] .tab-in'),settings=root?.querySelector('[data-testid="profile-membership-security"]'),membership=settings?.querySelector('[data-testid="profile-membership-settings"]'),security=settings?.querySelector('[data-testid="profile-security-settings"]'),details=root?.querySelector('[aria-label="Profile details"]'),before=(first,last)=>!!first&&!!last&&Boolean(first.compareDocumentPosition(last)&Node.DOCUMENT_POSITION_FOLLOWING);return{settingsFirst:root?.firstElementChild===settings,membershipBeforeDetails:before(membership,details),securityBeforeDetails:before(security,details),membershipBeforeSecurity:before(membership,security)}})()`);
      assert(profileSettingsOrder.settingsFirst&&profileSettingsOrder.membershipBeforeDetails&&profileSettingsOrder.securityBeforeDetails&&profileSettingsOrder.membershipBeforeSecurity,`Membership and security are the first Profile controls, ahead of the longer profile form: ${JSON.stringify(profileSettingsOrder)}`);
      const membershipSummary=await browser.evaluate(`(()=>{const pill=document.querySelector('.account-profile-pill'),membership=document.querySelector('[data-testid="profile-membership-settings"]');return{profileTier:pill?.textContent.includes('Pro member'),summary:membership?.querySelector('summary')?.textContent.trim(),details:membership?.textContent.includes('Pro plan')}})()`);
      assert(membershipSummary.profileTier&&!membershipSummary.details&&!membershipSummary.summary.includes('Pro plan'),`Profile shows membership tier once and uses the Membership control for billing and benefits: ${JSON.stringify(membershipSummary)}`);
      await until(`(()=>{const image=document.querySelector('[aria-label="Change profile photo"] img');return !!image&&image.complete&&image.naturalWidth>0})()`,`account-owned profile photo loads at ${width}px`);
      const avatarBeforeHover=await browser.evaluate(`(()=>{const button=document.querySelector('[aria-label="Change profile photo"]'),image=button?.querySelector('img'),buttonRect=button?.getBoundingClientRect(),imageRect=image?.getBoundingClientRect();return{point:buttonRect?{x:buttonRect.x+buttonRect.width/2,y:buttonRect.y+buttonRect.height/2}:null,button:buttonRect?{width:buttonRect.width,height:buttonRect.height}:null,image:imageRect?{width:imageRect.width,height:imageRect.height}:null,loaded:!!image&&image.complete&&image.naturalWidth>0,src:image?.getAttribute('src')}})()`);
      assert(avatarBeforeHover.point&&avatarBeforeHover.loaded&&avatarBeforeHover.image.width>0&&avatarBeforeHover.image.height>0,`Account-owned profile photo has a real rendered image at ${width}px: ${JSON.stringify(avatarBeforeHover)}`);
      await browser.cmd("Input.dispatchMouseEvent",{type:"mouseMoved",...avatarBeforeHover.point});await wait(180);
      const avatarAfterHover=await browser.evaluate(`(()=>{const button=document.querySelector('[aria-label="Change profile photo"]'),image=button?.querySelector('img'),cue=button?.querySelector('[data-testid="profile-photo-hover-cue"]'),buttonRect=button?.getBoundingClientRect(),cueRect=cue?.getBoundingClientRect(),style=image&&getComputedStyle(image);return{loaded:!!image&&image.complete&&image.naturalWidth>0,visibility:style?.visibility,opacity:style?.opacity,button:buttonRect?{width:buttonRect.width,height:buttonRect.height}:null,cueAreaRatio:cueRect&&buttonRect?cueRect.width*cueRect.height/(buttonRect.width*buttonRect.height):1,cueDisplay:cue&&getComputedStyle(cue).display}})()`);
      assert(avatarAfterHover.loaded&&avatarAfterHover.visibility==="visible"&&avatarAfterHover.opacity!=="0"&&avatarAfterHover.cueDisplay!=="none"&&avatarAfterHover.cueAreaRatio<=.18&&avatarAfterHover.button.width===avatarBeforeHover.button.width&&avatarAfterHover.button.height===avatarBeforeHover.button.height,`Hover preserves the full photo and stable avatar geometry at ${width}px: ${JSON.stringify({avatarBeforeHover,avatarAfterHover})}`);
      if(width>=1100){const avatarShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`account-profile-avatar-hover-${width}.png`),Buffer.from(avatarShot.data,"base64"));}
      await browser.evaluate(`(()=>{const image=document.querySelector('[aria-label="Change profile photo"] img');if(image)image.src='/missing-profile-avatar.png'})()`);
      await until(`(()=>{const button=document.querySelector('[aria-label="Change profile photo"]');return !!button&&!button.querySelector('img')&&button.textContent.includes('AM')})()`, `Broken profile photo falls back to initials at ${width}px`);
      assert(await browser.evaluate(`(()=>{const button=document.querySelector('[aria-label="Change profile photo"]'),cue=button?.querySelector('[data-testid="profile-photo-hover-cue"]');return !!button&&!!cue&&getComputedStyle(cue).display!=='none'&&getComputedStyle(cue).visibility==='visible'})()`), `Broken image fallback keeps the photo-change affordance usable at ${width}px`);
      if(width===320||width===768||width===1440){const fallbackShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`account-profile-avatar-fallback-${width}.png`),Buffer.from(fallbackShot.data,"base64"));}
      await until(`(()=>{const image=document.querySelector('[aria-label="Change profile photo"] img');return !!image&&image.complete&&image.naturalWidth>0})()`, `Profile photo recovers after fallback at ${width}px`);
      await browser.cmd("Input.dispatchMouseEvent",{type:"mouseMoved",x:1,y:1});
      assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="profile-membership-settings"]').length`),1,"Membership has one Profile control, with no duplicate membership screen");
      assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="profile-security-settings"]').length`),1,"Security has one Profile control, with no duplicate security screen");
      assert.equal(await browser.evaluate(`document.querySelector('[data-management-role="renter"]')?.querySelectorAll(':scope > aside').length`),1,"Profile retains only its left navigation rail, with no extra right-side panel");
      assert.equal(await browser.evaluate(`/shot\s*lists/i.test(document.querySelector('[data-management-role="renter"]')?.innerText||'')`),false,"Shot Lists are removed from the renter account workspace");
      assert(await browser.evaluate(`![...document.querySelector('.account-profile-pill')?.querySelectorAll('span')??[]].some(node=>/£\\d+(?:\\.\\d+)? credit/i.test(node.textContent||''))`),"Available credit is shown once in My rentals, not repeated as a stale profile badge");
      await wait(80);
      const profileGeometry=await browser.evaluate(`(()=>{const header=document.querySelector('[aria-label="Breadcrumb"]')?.parentElement,content=document.querySelector('[data-management-role="renter"] main'),pill=document.querySelector('.account-profile-pill'),form=document.querySelector('.tab-in'),inputs=[...form.querySelectorAll('input,textarea,button')].filter(e=>e.getBoundingClientRect().width>0).map(e=>{const r=e.getBoundingClientRect();return{label:e.getAttribute('aria-label')||e.textContent.trim().slice(0,24),left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}}),visible=e=>!!e&&e.getBoundingClientRect().width>0,rect=e=>{const r=e.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}},children=[...header.children].filter(visible).map(e=>({label:e.getAttribute('aria-label')||e.innerText?.trim().slice(0,30),...rect(e)}));return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,header:rect(header),headerChildren:children,content:rect(content),pill:rect(pill),form:rect(form),sections:[...form.querySelectorAll(':scope > section')].map(rect),inputs}})()`);
      assert(profileGeometry.scrollWidth<=width,`Profile page fits ${width}px with no horizontal overflow: ${JSON.stringify(profileGeometry)}`);
      assert(profileGeometry.pill.top>=profileGeometry.header.bottom-1,`Profile identity starts below the sticky account header after tab navigation at ${width}px: ${JSON.stringify(profileGeometry)}`);
      for(const [name,box]of [["profile header",profileGeometry.header],["profile content",profileGeometry.content],["profile identity",profileGeometry.pill],["profile form",profileGeometry.form],...profileGeometry.sections.map((box,index)=>[`profile section ${index+1}`,box])])assert(box&&box.left>=-1&&box.right<=width+1,`${name} stays inside ${width}px: ${JSON.stringify(box)}`);
      assert(profileGeometry.headerChildren.every((node,index,list)=>list.slice(index+1).every(other=>node.right<=other.left+1||other.right<=node.left+1||node.bottom<=other.top+1||other.bottom<=node.top+1||node.width===0||other.width===0)),`Profile header controls do not overlap at ${width}px: ${JSON.stringify(profileGeometry.headerChildren)}`);
      assert(profileGeometry.inputs.every(input=>input.left>=-1&&input.right<=width+1&&input.width>0&&input.height>0),`Profile inputs and buttons remain fully visible at ${width}px: ${JSON.stringify(profileGeometry.inputs)}`);
      const profileShot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`account-profile-${width}.png`),Buffer.from(profileShot.data,"base64"));
      const profileNav=await browser.evaluate(`(()=>{const toggle=document.querySelector('[data-testid="management-navigation-toggle"]'),profile=document.querySelector('[data-testid="account-profile-menu-trigger"]'),nav=document.querySelector('[aria-label="Account navigation"]'),r=e=>{const box=e?.getBoundingClientRect();return box?{left:box.left,right:box.right,width:box.width,height:box.height}:null};return{toggle:r(toggle),profile:r(profile),profileVisible:!!profile&&r(profile).width>0,active:nav?.querySelector('[aria-current="page"]')?.textContent.trim(),labels:[...nav.querySelectorAll('button')].map(button=>button.textContent.trim()),scrollWidth:document.documentElement.scrollWidth}})()`);
      assert(profileNav.profileVisible&&profileNav.toggle?.width>=40&&profileNav.toggle.height>=40,`Profile keeps the account dropdown and a compact, usable hamburger at ${width}px: ${JSON.stringify(profileNav)}`);
      assert.equal(profileNav.active,"Profile",`Profile remains selected in the account page overview at ${width}px`);
      assert(!profileNav.labels.some(label=>/favourites|favorites|membership|security/i.test(label)),`Profile page overview avoids duplicate Favourites, Membership, and Security destinations at ${width}px: ${JSON.stringify(profileNav.labels)}`);
      if(width<641){
        await browser.evaluate(`document.querySelector('[data-testid="management-navigation-toggle"]')?.click()`);
        await until(`document.querySelector('[data-testid="management-navigation-toggle"]')?.getAttribute('aria-expanded')==='true'&&document.querySelector('#management-navigation-dialog [aria-current="page"]')?.textContent.trim()==='Profile'`,`Profile hamburger opens the account page overview at ${width}px`);
        const drawer=await browser.evaluate(`(()=>{const root=document.querySelector('#management-navigation-dialog'),r=root.getBoundingClientRect();return{left:r.left,right:r.right,width:r.width,height:r.height,viewportHeight:innerHeight,scrollHeight:root.scrollHeight,clientHeight:root.clientHeight,links:[...root.querySelectorAll('nav a')].map(link=>link.textContent.trim()),labels:[...root.querySelectorAll('#renter-account-navigation button')].map(button=>button.textContent.trim())}})()`);
        assert(drawer.left>=0&&drawer.right<=width&&drawer.width<=240&&drawer.height>=drawer.viewportHeight-120,`The mobile account overview stays compact and within ${width}px: ${JSON.stringify(drawer)}`);
        assert(drawer.labels.includes("Profile")&&drawer.labels.includes("My rentals")&&!drawer.labels.some(label=>/favourites|favorites|membership|security/i.test(label)),`The mobile page overview exposes account sections once at ${width}px: ${JSON.stringify(drawer.labels)}`);
        if(width===320||width===390){const shot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`profile-page-overview-${width}.png`),Buffer.from(shot.data,"base64"));}
        await browser.evaluate(`document.querySelector('[aria-label="Close account menu"]')?.click()`);
        await until(`document.querySelector('[data-testid="management-navigation-toggle"]')?.getAttribute('aria-expanded')==='false'&&document.activeElement===document.querySelector('[data-testid="management-navigation-toggle"]')`,`Profile overview closes and returns focus to its hamburger at ${width}px`);
      }else{
        await browser.evaluate(`document.querySelector('[data-testid="management-navigation-toggle"]')?.click()`);
        await until(`!!document.querySelector('#renter-site-links-menu')`,`The compact site menu opens from Profile at ${width}px`);
        const menu=await browser.evaluate(`(()=>{const root=document.querySelector('#renter-site-links-menu'),r=root.getBoundingClientRect();return{left:r.left,right:r.right,width:r.width,height:r.height,accountLinks:[...root.querySelectorAll('[aria-label="Account pages"] button')].map(button=>button.querySelector('span')?.textContent.trim()),siteLinks:[...root.querySelectorAll('[aria-label="Site pages"] a')].map(link=>link.textContent.trim())}})()`);
        assert(menu.left>=0&&menu.right<=width&&menu.width<=340&&menu.accountLinks.join('|')==='My rentals|Calendar|Messages|Invoices|Profile'&&!menu.accountLinks.some(label=>/favourites|favorites/i.test(label))&&menu.siteLinks.length===8,`The desktop hamburger shows all renter sections and public pages without a Favourites duplicate at ${width}px: ${JSON.stringify(menu)}`);
        if(width===768||width===1440){const shot=await browser.cmd("Page.captureScreenshot",{format:"png",captureBeyondViewport:false});fs.writeFileSync(path.join(out,`profile-site-overview-${width}.png`),Buffer.from(shot.data,"base64"));}
        await browser.evaluate(`document.querySelector('[data-testid="renter-site-menu-account-calendar"]')?.click()`);
        await until(`document.querySelector('[data-management-role="renter"]')?.getAttribute('data-management-screen')==='calendar'&&!document.querySelector('#renter-site-links-menu')`,`The desktop hamburger opens the renter calendar at ${width}px`);
        await browser.evaluate(`([...document.querySelectorAll('[aria-label="Account navigation"] button')].find(button=>button.textContent.trim()==='Profile'))?.click()`);
        await until(`document.querySelector('[data-management-role="renter"]')?.getAttribute('data-management-screen')==='profile'`,`The desktop account overview returns to Profile at ${width}px`);
        await browser.evaluate(`document.querySelector('[data-testid="management-navigation-toggle"]')?.click()`);
        await until(`!!document.querySelector('#renter-site-links-menu')`,`The desktop hamburger can reopen after account navigation at ${width}px`);
        await browser.evaluate(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
        await until(`!document.querySelector('#renter-site-links-menu')&&document.activeElement===document.querySelector('[data-testid="management-navigation-toggle"]')`,`The desktop hamburger menu closes accessibly at ${width}px`);
      }
      await browser.evaluate(`document.querySelector('[data-testid="profile-membership-settings"] summary')?.click()`);
      assert(await browser.evaluate(`document.querySelector('[data-testid="profile-membership-settings"]')?.open===true`),"Membership settings expand from Profile");
      await browser.evaluate(`document.querySelector('[data-testid="profile-security-settings"] summary')?.click()`);
      assert(await browser.evaluate(`document.querySelector('[data-testid="profile-security-settings"]')?.open===true`),"Security settings expand from Profile");
      if(width===390){
        await browser.evaluate(`(()=>{window.__syntheticAccount={...window.__syntheticAccount,hasPassword:false};window.dispatchEvent(new Event('synthetic-account-update'));const input=document.querySelector('input[placeholder="New password (8+ chars)"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'NewFixturePassword');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        await until(`[...document.querySelectorAll('[data-testid="profile-security-settings"] button')].some(button=>button.textContent.trim()==='Set password'&&!button.disabled)`,"Passwordless members can set a password");
        await browser.evaluate(`window.__deferPasswordChange=true;[...document.querySelectorAll('[data-testid="profile-security-settings"] button')].find(button=>button.textContent.trim()==='Set password').click()`);
        await until(`window.__passwordChange?.newPassword==='NewFixturePassword'`,"Setting a password invokes the account action");
        assert.equal(await browser.evaluate(`window.__passwordChange.oldPassword`),"","Passwordless members do not need a nonexistent current password");
        await until(`[...document.querySelectorAll('[data-testid="profile-security-settings"] button')].some(button=>button.textContent.trim()==='Saving…'&&button.disabled)`,"A pending password change displays a disabled progress button");
        await browser.evaluate(`[...document.querySelectorAll('[data-testid="profile-security-settings"] button')].find(button=>button.textContent.trim()==='Saving…').click()`);
        assert.equal(await browser.evaluate(`window.__passwordChangeCount`),1,"Repeated clicks cannot submit a second password change");
        assert(await browser.evaluate(`document.querySelector('input[aria-label="New password"]').disabled`),"The password cannot change while the request is pending");
        await browser.evaluate(`window.__deferPasswordChange=false;window.__resolvePasswordChange()`);
        await until(`document.querySelector('[data-testid="profile-security-settings"]').textContent.includes('Password changed')`,"The completed password change is acknowledged");
        await browser.evaluate(`(()=>{window.__syntheticAccount={...window.__syntheticAccount,hasPassword:true};window.dispatchEvent(new Event('synthetic-account-update'));const input=document.querySelector('input[placeholder="New password (8+ chars)"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'AnotherFixturePassword');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
        await until(`[...document.querySelectorAll('[data-testid="profile-security-settings"] button')].some(button=>button.textContent.trim()==='Change password'&&button.disabled)`,"Existing passwords still require the current password");
        await browser.evaluate(`window.__deferDeleteAccount=true;[...document.querySelectorAll('[data-testid="profile-security-settings"] button')].find(button=>button.textContent.trim()==='Delete my account').click()`);
        await until(`[...document.querySelectorAll('[data-testid="profile-security-settings"] button')].some(button=>button.textContent.trim()==='Yes, delete')`,"Account deletion requires confirmation");
        await browser.evaluate(`[...document.querySelectorAll('[data-testid="profile-security-settings"] button')].find(button=>button.textContent.trim()==='Yes, delete').click()`);
        await until(`[...document.querySelectorAll('[data-testid="profile-security-settings"] button')].some(button=>button.textContent.trim()==='Deleting…'&&button.disabled)`,"A pending deletion disables repeated confirmation");
        await browser.evaluate(`[...document.querySelectorAll('[data-testid="profile-security-settings"] button')].find(button=>button.textContent.trim()==='Deleting…').click()`);
        assert.equal(await browser.evaluate(`window.__deleteAccountCount`),1,"Repeated clicks cannot submit a second deletion");
        await browser.evaluate(`window.__syntheticToken='different-synthetic-token';window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
        await browser.evaluate(`window.__resolveDeleteAccount()`);
        await until(`[...document.querySelectorAll('[data-testid="profile-security-settings"] button')].some(button=>button.textContent.trim()==='Yes, delete'&&!button.disabled)`,"The completed deletion clears its pending state");
        assert.equal(await browser.evaluate(`window.__signOutCount||0`),0,"A completed deletion cannot sign out a different account session");
        await browser.evaluate(`window.__syntheticToken='synthetic-account-token';window.__deferDeleteAccount=false`);
        await browser.evaluate(`(()=>{window.__syntheticAccount=${JSON.stringify(accountFixture)};window.dispatchEvent(new Event('synthetic-account-update'))})()`);
      }
      await browser.evaluate(`document.querySelector('[data-testid="profile-security-settings"]')?.removeAttribute('open');history.replaceState(null,'',location.pathname);location.hash='security'`);
      await until(`document.querySelector('[data-testid="profile-security-settings"]')?.open===true`,"Legacy security links open the consolidated Profile settings");
      await browser.evaluate(`document.querySelector('[data-testid="account-credit-shortcut"]')?.click()`);
      await until(`document.querySelector('[data-management-role="renter"][data-management-screen="rentals"]')&&!!document.querySelector('#credits')`,"Top-bar credit shortcut opens My rentals");
      assert.equal(await browser.evaluate(`location.hash`),"#credits",`The credit shortcut keeps its deep link in sync at ${width}px`);
      await until(`(()=>{const tile=document.querySelector('#credits')?.getBoundingClientRect();return !!tile&&tile.top<innerHeight&&tile.bottom>0})()`,"Credit tile is brought into view from the top bar");
      await until(`document.activeElement===document.getElementById('credits')`,"The account credit shortcut focuses its destination");
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="account-credit-tile"] [data-testid="account-credit-balance"]')?.textContent`),"£7.25","The top-bar credit shortcut lands on the authoritative account balance tile");
      await browser.evaluate(`document.querySelector('[data-testid="account-profile-menu-trigger"]')?.click()`);
      await until(`!!document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]')`,`avatar menu opens from the credit destination at ${width}px`);
      await browser.evaluate(`document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]')?.click()`);
      await until(`!!document.querySelector('[data-management-role="renter"][data-management-screen="profile"]')`,"Profile navigation restores the profile section");
      assert.equal(await browser.evaluate(`location.hash`),"#profile",`The selected profile section is refreshable at ${width}px`);
      await browser.evaluate(`document.querySelector('[aria-label="Breadcrumb"] button')?.click()`);
      await until(`!!document.querySelector('[data-management-role="renter"][data-management-screen="rentals"]')`,"Account breadcrumb returns to My rentals");
      assert.equal(await browser.evaluate(`location.hash`),"#rentals",`The clickable Account breadcrumb clears stale profile links at ${width}px`);
      await browser.evaluate(`history.back()`);
      await until(`location.hash==='#profile'&&!!document.querySelector('[data-management-role="renter"][data-management-screen="profile"]')`,"Browser back restores the previous account section");
      await browser.evaluate(`history.forward()`);
      await until(`location.hash==='#rentals'&&!!document.querySelector('[data-management-role="renter"][data-management-screen="rentals"]')`,"Browser forward restores My rentals");
      if(width===1440){
        await browser.evaluate(`document.querySelector('[data-testid="account-header-avatar"]').src='/missing-account-avatar.png'`);
        await until(`!document.querySelector('[data-testid="account-header-avatar"]')`,"Broken account avatar falls back to initials");
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="account-header-avatar-wrap"]')?.textContent?.trim()`),"A","A failed profile image keeps a readable account identity");
      }
      console.log(`PASS synthetic renter account ${width}px: rentals/history/profile fit, no overlap or horizontal overflow`);
      if(width<640){
        await browser.evaluate(`document.querySelector('[data-testid="management-navigation-toggle"]')?.click()`);
        await until(`document.querySelector('[data-testid="management-navigation-toggle"]')?.getAttribute('aria-expanded')==='true'`,`account menu reopens at ${width}px`);
      }
      await browser.evaluate(`(()=>[...document.querySelectorAll('[aria-label="Account navigation"] button')].find(button=>button.innerText.trim()==='My rentals'))()?.click()`);
      await until(`!!document.querySelector('[data-testid="renter-overview"]')`,`rental view restored at ${width}px`);
      if(width<640) {
        await browser.evaluate(`(()=>{const toggle=document.querySelector('[data-testid="management-navigation-toggle"]');if(toggle?.getAttribute('aria-expanded')==='true')toggle.click()})()`);
        await until(`document.querySelector('[data-testid="management-navigation-toggle"]')?.getAttribute('aria-expanded')==='false'&&document.body.style.overflow!== 'hidden'`,`Account navigation is closed and page scrolling is restored before opening saved items at ${width}px`);
      }
      await browser.evaluate(`location.hash='#favorites'`);
      await until(`location.hash==='#favorites'&&document.activeElement===document.querySelector('[data-testid="renter-favourites"] h2')`,`The direct favourites link opens and focuses saved items at ${width}px`);
      assert.equal(await browser.evaluate(`document.querySelector('[aria-label="Account navigation"] [aria-current="page"]')?.innerText.trim()`),"My rentals",`Favourites remain grouped under My rentals at ${width}px`);
      assert(await browser.evaluate(`!!document.querySelector('[data-management-role="renter"][data-management-screen="rentals"]')`),`Favourites keeps the rentals layout at ${width}px`);
      if(width<640){
        await browser.evaluate(`(()=>{const toggle=document.querySelector('[data-testid="management-navigation-toggle"]');if(toggle?.getAttribute('aria-expanded')==='true')document.querySelector('[aria-label="Close account menu"]')?.click()})()`);
        await until(`document.querySelector('[data-testid="management-navigation-toggle"]')?.getAttribute('aria-expanded')==='false'`,`mobile account menu closes after deep-link check at ${width}px`);
      }
      await wait(650);
      const favoritePosition=await browser.evaluate(`(()=>{const box=document.querySelector('[data-testid="renter-favourites"] h2').getBoundingClientRect();return {top:box.top,bottom:box.bottom,height:innerHeight}})()`);
      assert(favoritePosition.top>=0&&favoritePosition.bottom<=favoritePosition.height,`Favourites heading is visible at ${width}px: ${JSON.stringify(favoritePosition)}`);
      if(width===390||width===1440){const shot=await browser.cmd("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(out,`favourites-navigation-${width}.png`),Buffer.from(shot.data,"base64"));}
      await browser.evaluate(`window.scrollTo({top:0,behavior:'instant'})`);
      await wait(80);
    }
    await browser.evaluate(`document.querySelector('[data-testid="account-credit-tile"] a')?.click()`);
    await until(`location.hash==='#credit-history'&&document.activeElement===document.getElementById('credit-history')`,"Credit history opens and receives focus rather than leaving the renter at the invoice heading");
    assert.equal(await browser.evaluate(`document.querySelector('#credit-history h3')?.textContent`), 'Credit history', 'The visible destination names the credit history rather than generic activity');
    await browser.cmd("Page.reload");
    await until(`location.hash==='#credit-history'&&document.activeElement===document.getElementById('credit-history')`,"A saved credit history link restores its destination after reload");
    await wait(650);
    assert(await browser.evaluate(`document.querySelector('[aria-label="Credit history"]')?.getBoundingClientRect().height>0`),"The actual credit history panel is rendered in the synthetic account");
    fs.writeFileSync(path.join(out,"credit-history-navigation-1440.png"),Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:320,height:844,deviceScaleFactor:1,mobile:true});
    const creditReceiptLayout=await browser.evaluate(`(()=>{
      const row=document.querySelector('[aria-label="Credit history"] li'),button=row.querySelector('button');
      row.scrollIntoView({block:'center',behavior:'instant'});
      return {text:row.innerText,row:row.getBoundingClientRect().toJSON(),button:button.getBoundingClientRect().toJSON(),scrollWidth:document.documentElement.scrollWidth};
    })()`);
    assert.match(creditReceiptLayout.text,/£1,250[.]00 issued[\s\S]*£12[.]50 unspent/);
    assert(creditReceiptLayout.scrollWidth<=320&&creditReceiptLayout.row.right<=320&&creditReceiptLayout.button.right<=320&&creditReceiptLayout.button.height>=44);
    fs.writeFileSync(path.join(out,"credit-history-navigation-320.png"),Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    await browser.cmd("Emulation.setDeviceMetricsOverride",{width:1440,height:844,deviceScaleFactor:1,mobile:false});
    await browser.evaluate(`window.scrollTo({top:0,behavior:'instant'})`);
    await wait(100);
    await browser.evaluate(`document.querySelector('[data-testid="account-profile-menu-trigger"]')?.click()`);
    await until(`!!document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]')`,`avatar menu opens before saved-favourites navigation`);
    await browser.evaluate(`document.querySelector('#renter-profile-menu [data-testid="account-profile-menu"]')?.click()`);
    await until(`location.hash==='#profile'&&!!document.querySelector('[data-management-screen="profile"]')`,"Profile opens before navigating to favourites");
    await browser.evaluate(`location.hash='favorites'`);
    await until(`location.hash==='#favorites'&&document.activeElement===document.querySelector('[data-testid="renter-favourites"] h2')`,"Favourites opens from another account section");
    await browser.cmd("Page.reload");
    await until(`location.hash==='#favorites'&&document.activeElement===document.querySelector('[data-testid="renter-favourites"] h2')`,"A saved favourites link restores and focuses the section after reload");
    await until(`document.querySelector('[aria-label="Account navigation"] [aria-current="page"]')?.textContent.trim()==='My rentals'`,"A restored favourites link stays grouped under My rentals");
    await browser.evaluate(`location.hash='security'`);
    await until(`document.querySelector('[data-testid="profile-security-settings"]')?.open`,"The security deep link opens its profile section");
    await until(`document.activeElement===document.querySelector('[data-testid="profile-security-settings"] summary')`,"The security deep link moves keyboard focus to its controls");
    await browser.evaluate(`location.hash='membership'`);
    await until(`document.querySelector('[data-testid="profile-membership-settings"]')?.open`,"The membership deep link opens its profile section");
    await until(`document.activeElement===document.querySelector('[data-testid="profile-membership-settings"] summary')`,"The membership deep link moves keyboard focus to its controls");
    await browser.evaluate(`location.hash='rentals'`);
    await until(`!!document.querySelector('[data-testid="renter-favourites"]')`,"Rentals opens for interrupted navigation test");
    const interruptedNavigation = await browser.evaluate(`(()=>{
      const originalFrame=window.requestAnimationFrame, originalScroll=Element.prototype.scrollIntoView, originalFocus=HTMLElement.prototype.focus;
      const frames=[]; let scrolls=0, focuses=0;
      window.requestAnimationFrame=callback=>(frames.push(callback),frames.length);
      Element.prototype.scrollIntoView=function(...args){if(this.id==='credits'||this.id==='favorites'||this.id==='credit-history')scrolls++;else return originalScroll.apply(this,args)};
      HTMLElement.prototype.focus=function(...args){if(this.closest?.('#favorites,#credits,#credit-history'))focuses++;else return originalFocus.apply(this,args)};
      for(const section of ['favorites','credits','credit-history']){
        history.replaceState(null,'','#'+section);window.dispatchEvent(new HashChangeEvent('hashchange'));
        history.replaceState(null,'','#rentals');window.dispatchEvent(new HashChangeEvent('hashchange'));
        while(frames.length)frames.shift()(performance.now());
      }
      window.requestAnimationFrame=originalFrame;Element.prototype.scrollIntoView=originalScroll;HTMLElement.prototype.focus=originalFocus;
      return {scrolls,focuses};
    })()`);
    assert.deepEqual(interruptedNavigation,{scrolls:0,focuses:0},"Interrupted benefit links do not scroll or steal focus after navigating away");
    const calendarDate=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'numeric'}).formatToParts(new Date());
    const calendarYear=Number(calendarDate.find(part=>part.type==='year').value),calendarMonth=Number(calendarDate.find(part=>part.type==='month').value);
    const calendarDay=Date.UTC(calendarYear,calendarMonth-1,15);
    const splitCalendar=booking('split-calendar','confirmed',0,listings.slice(0,2));
    splitCalendar.fulfilment='delivery';splitCalendar.pickupTime='10:00';splitCalendar.returnTime='18:00';
    splitCalendar.lineItems=splitCalendar.lineItems.map((item,index)=>({...item,start:calendarDay,end:calendarDay,pickupTime:index===0?'09:00':null,returnTime:index===0?'16:00':null}));
    await browser.evaluate(`window.__syntheticBookings=[${JSON.stringify(splitCalendar)}];window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'));location.hash='calendar'`);
    await until(`!!document.querySelector('[data-calendar-grid]')`,'Calendar opens');
    await browser.evaluate(`document.querySelector('[data-calendar-grid] button[aria-label^="15 "]').click()`);
    const splitCalendarText=await browser.evaluate(`document.querySelector('[data-calendar-grid]').parentElement.innerText`);
    assert(splitCalendarText.includes('Delivery · ARRI Alexa Mini LF cinema camera with production accessories · 09:00')
      && splitCalendarText.includes('Delivery · Sony 24–70mm f/2.8 G Master lens · time not recorded')
      && splitCalendarText.includes('Return method to confirm · ARRI Alexa Mini LF cinema camera with production accessories · 16:00')
      && splitCalendarText.includes('Return method to confirm · Sony 24–70mm f/2.8 G Master lens · time not recorded'),
    `Calendar preserves individual times and does not invent an unknown return method: ${splitCalendarText}`);
    const stockCalendar={...splitCalendar,status:'pending_verification',stockReviewPending:true,checkoutPaidAt:Date.now()-1000};
    await browser.evaluate(`window.__syntheticBookings=[${JSON.stringify(stockCalendar)}];window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
    await until(`document.querySelector('[data-calendar-grid]').parentElement.innerText.includes('Equipment reservation under review')`,'Paid stock-review dates explain the hold');
    assert.match(await browser.evaluate(`document.querySelector('[data-calendar-grid]').parentElement.innerText`),/Requested delivery.*09:00/i,'The proposed delivery window is still visible without implying a confirmed handover');
    await browser.evaluate(`window.__syntheticBookings=${JSON.stringify(fixtureBookings)};window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
    await browser.cmd("Page.navigate",{url:`http://127.0.0.1:${server.address().port}/account?rental=synthetic-rental-past-20261112&review=1#rental-review-synthetic-rental-past-20261112`});
    await until(`document.querySelector('[data-testid="synthetic-review"][data-inline="true"]')?.getBoundingClientRect().height>0`,"Review links expose the returned rental's review even when another rental is active");
    assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="synthetic-review"][data-booking="synthetic-rental-past-20261112"]').length`),1,"The target rental's review appears only once");
    const secondPast=booking('past-second','returned',-90,listings.slice(0,1));
    await browser.evaluate(`(()=>{const input=document.querySelector('[data-testid="synthetic-review"] input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'First rental draft');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="synthetic-review"] input').value`),"First rental draft","The first rental has a draft before switching");
    await browser.evaluate(`window.__syntheticBookings.push(${JSON.stringify(secondPast)});history.replaceState(null,'','/account?rental=synthetic-rental-past-second-20261112&review=1#rental-review-synthetic-rental-past-second-20261112');window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'))`);
    await until(`!!document.querySelector('[data-testid="synthetic-review"][data-booking="synthetic-rental-past-second-20261112"]')`,"Switching review links opens the selected rental");
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="synthetic-review"][data-booking="synthetic-rental-past-second-20261112"] input').value`),"","A different rental never inherits the previous review draft");
    assert(await browser.evaluate(`document.querySelector('[data-testid="renter-overview"] article[data-rental-featured] h2')?.textContent.includes('ARRI Alexa Mini LF')`),"The active rental remains visible beside the requested review without a duplicate kit gallery");
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="renter-overview"] article[data-rental-featured] .management-kit-image img')?.alt`),listings[0][0],"Featured listing image descriptions use the readable listing name");
    await browser.evaluate(`(()=>[...document.querySelectorAll('[data-testid="renter-overview"] button')].find(button=>button.textContent.includes('Contact the rental team')))()?.click()`);
    await until(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus==='general'`,"General support does not open the rental in a stale review link");
    assert.equal(await browser.evaluate(`new URL(location.href).searchParams.has('rental')`),false,"Opening general support removes the old rental target");
    await browser.evaluate(`location.hash='rentals'`);
    await until(`!!document.querySelector('[data-testid="renter-overview"]')`,"Return to rentals");
    await checkNotificationHandoff();
    const overlapping = [
      { ...booking("overlap-camera", "confirmed", 14, listings.slice(0, 1)), _id:"synthetic-rental-overlap-camera-fx3abc01", overlapDisplayEligible: true },
      { ...booking("overlap-light", "confirmed", 15, listings.slice(2)), _id:"synthetic-rental-overlap-light-lgtabc02", overlapDisplayEligible: true },
      booking("overlap-unqualified", "confirmed", 15, listings.slice(3)),
    ];
    await browser.evaluate(`window.__syntheticBookings=${JSON.stringify([...fixtureBookings, ...overlapping])};window.__syntheticAccount={...window.__syntheticAccount};window.dispatchEvent(new Event('synthetic-account-update'));location.hash='rentals'`);
    await until(`document.querySelectorAll('[data-overlap-rental]').length===2`, "Only the eligible paid pair is grouped under overlapping dates");
    for (const width of [320, 390, 768, 1440]) {
      await browser.cmd("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
      const rows = await browser.evaluate(`[...document.querySelectorAll('[data-overlap-rental]')].map(row=>{
        const chat=row.querySelector('button[aria-label^="Open chat about"]');
        const details=row.querySelector('a[aria-label^="View details for rental"]');
        const bounds=row.getBoundingClientRect();
        return {heading:row.querySelector('td:first-child > span')?.textContent??null,amount:row.querySelector('[data-label="Rental total"]').textContent,
          action:chat.getAttribute('aria-label'),details:details.getAttribute('href'),ref:details.getAttribute('aria-label'),invoice:row.querySelector('button[aria-label^="Download invoice"]')?.getAttribute('aria-label'),
          bounds:{left:bounds.left,right:bounds.right},actionsFit:[chat,details].every(action=>action.getBoundingClientRect().right<=bounds.right&&action.getBoundingClientRect().height>=(innerWidth<=900?44:36))};
      })`);
      assert.equal(rows[0].heading, "Overlapping dates · 2 separate rentals");
      assert.equal(rows[1].heading, null);
      assert.deepEqual(rows.map(row=>row.amount), ["£80.00","£185.00"]);
      assert.match(rows[0].action, /ARRI Alexa/);
      assert.match(rows[1].action, /Aputure/);
      assert.deepEqual(rows.map(row=>row.ref),["View details for rental DBC-FX3ABC01","View details for rental DBC-LGTABC02"]);
      assert.deepEqual(rows.map(row=>row.invoice),["Download invoice for rental DBC-FX3ABC01","Download invoice for rental DBC-LGTABC02"]);
      assert.deepEqual(rows.map(row=>new URL(row.details,'https://example.invalid').searchParams.get('rental')),overlapping.slice(0,2).map(row=>row._id));
      assert(rows.every(row=>row.bounds.left>=0 && row.bounds.right<=width), `Grouped rows fit at ${width}px`);
      assert(rows.every(row=>row.actionsFit),`Grouped rental actions fit and have comfortable targets at ${width}px`);
      await browser.evaluate(`document.querySelector('[data-overlap-first]').scrollIntoView({block:'center',behavior:'instant'})`);
      await until(`document.querySelector('[data-overlap-first]').getBoundingClientRect().top > 0 && document.querySelectorAll('[data-overlap-rental]')[1].getBoundingClientRect().bottom < innerHeight`, "Both grouped rentals are visible for review");
      fs.writeFileSync(path.join(out,`overlapping-rentals-${width}.png`),Buffer.from((await browser.cmd("Page.captureScreenshot",{format:"png"})).data,"base64"));
    }
    await browser.evaluate(`document.querySelector('button[aria-label="Download invoice for rental DBC-LGTABC02"]').click()`);
    await until(`window.__rentalDownloads?.at(-1)?.url==='/api/invoice/synthetic-rental-overlap-light-lgtabc02'`,"The second related rental uses its own authenticated invoice");
    await browser.evaluate(`document.querySelectorAll('[data-overlap-rental] button[aria-label^="Open chat about"]')[1].click()`);
    await until(`document.querySelector('[data-testid="synthetic-chat"]')?.dataset.focus==='synthetic-rental-overlap-light-lgtabc02'`,"The second related rental opens its own conversation");
    console.log(`Screenshots: ${out}`);
  }finally{
    if(browser){browser.close();await fetch(`${process.env.DBC_CDP_URL}/json/close/${browser.tabId}`).catch(()=>{})}
    if(chrome.exitCode===null){const done=new Promise(resolve=>chrome.once("exit",resolve));chrome.kill();await done}
    await new Promise(resolve=>server.close(resolve));await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
})().catch(error=>{console.error(error.stack??error);process.exitCode=1});
