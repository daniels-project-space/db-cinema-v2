const { launchHeadlessChrome } = require("./lib/headlessChrome.cjs");
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),esbuild=require('esbuild');
const membershipSource=fs.readFileSync(path.join(__dirname,'test-membership-browser.cjs'),'utf8'),connect=new Function('require',membershipSource.slice(0,membershipSource.indexOf('const { ConvexHttpClient'))+';return connect;')(require),wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const checkoutSource=fs.readFileSync(path.join(__dirname,'../src/app/checkout/page.tsx'),'utf8');
const siteHeaderSource=fs.readFileSync(path.join(__dirname,'../src/components/SiteHeader.tsx'),'utf8');
assert.match(checkoutSource,/id="co-billing-postcode"[\s\S]*?required/,'Details captures one required postcode');
assert.match(checkoutSource,/<DeliveryPostcodeSelector\b/,'Fulfilment renders the dedicated delivery postcode selector');
assert.match(checkoutSource,/data-testid="checkout-delivery-auto-preview"[\s\S]*One-way delivery[\s\S]*Delivery \+ collection/,'Fulfilment presents one-way and round-trip fares as an optional upsell');
assert.match(siteHeaderSource,/if \(pathname === "\/checkout"\) \{\s*return <CheckoutHeader/,'Checkout uses its dedicated header');
const rentalHarness=require('./lib/rentalTestHarness.cjs'),inventoryUnit=rentalHarness.put('inventory_units',{active:true,quantityOwned:1}),shortNoticeListing=rentalHarness.put('listings',{title:'Short-notice rental fixture',active:true,stockMappingStatus:'complete',pricing:{daily:100},depositAmount:0,components:[{inventoryUnitId:inventoryUnit._id,qty:1}]}),catalogApi=rentalHarness.load('convex/catalog.ts'),checkoutApi=rentalHarness.load('convex/checkout.ts'),agreementBundleRuntime=rentalHarness.load('src/lib/checkoutAgreementBundle.server.ts');
const currentCheckoutLegalVersion=rentalHarness.load('src/lib/legal.ts').IMMEDIATE_CLAIM_LEGAL_VERSION;
assert.match(currentCheckoutLegalVersion,/^\d{4}-\d{2}-v\d+$/,'The visual fixture uses the current versioned checkout agreement');
const membershipVisualListings = Object.fromEntries([
  ['plus', shortNoticeListing],
  ...[['pro', 220], ['studio', 350]].map(([tier, daily]) => [
    tier, rentalHarness.put('listings', {...Object.fromEntries(Object.entries(shortNoticeListing).filter(([key])=>!key.startsWith('_'))), pricing:{daily}}),
  ]),
]);
if (process.env.DBC_SUBSCRIBE_VISUAL_ONLY === '1' || process.env.DBC_DELIVERY_DETAILS_PREVIEW_ONLY === '1') {
  process.env.INVOICE_SECRET = 'fixture-checkout-visual-key-0000000000';
}
const quoteContext={db:rentalHarness.db,runQuery:async(reference,args)=>{if(reference==='settings.get')return {rentalCheckoutEnabled:true};if(reference==='accounts._byEmail'||reference==='accounts._byToken')return null;if(reference==='catalog.repriceLines')return catalogApi.repriceLines.handler(quoteContext,args);throw Error(`Unexpected quote query ${reference}`)},runAction:async(reference,{postcode,groups,deliveryLegs})=>{
  if(reference!=='delivery.quote')throw Error(`Unexpected quote action ${reference}`);
  const oneWayFee=postcode.replace(/\s/g,'').toUpperCase()==='EC1A1BB'?14:6;
  const roundTripFee=oneWayFee*2;
  const fee=deliveryLegs==='one_way'?oneWayFee:roundTripFee;
  return {ok:true,isLondon:true,fee:fee*groups.length,groups:groups.map(({start,end})=>({start,end,fee,oneWay:oneWayFee,oneWayFee,roundTripFee,vehicle:'car',vehicleLabel:'car',km:2,load:1}))};
}};
const londonDate=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(value),todayLondon=londonDate(new Date()),tomorrowDate=new Date(`${todayLondon}T12:00:00Z`);tomorrowDate.setUTCDate(tomorrowDate.getUTCDate()+1);const tomorrowLondon=londonDate(tomorrowDate);
let quoteChain=Promise.resolve();
function authoritativeQuote(args){const next=quoteChain.then(async()=>{const originalNow=Date.now;try{Date.now=()=>Date.parse(`${todayLondon}T08:00:00Z`);const result=await checkoutApi.priceQuote.handler(quoteContext,args);return{...result,combinedTotalDue:result.combinedTotalDue??result.totalDue,items:result.items??[],savedCardLimit:50,replacementValue:800,securityPolicyVersion:'setup-intent-v1',depositAmount:0,depositHoldAmount:0,cancellationProtectionEnabled:result.cancellationProtectionEnabled??false,cancellationProtectionFee:result.cancellationProtectionFee??0,quotedDeliveryFee:result.quotedDeliveryFee??0,deliveryGroups:result.deliveryGroups??[],recommendations:result.recommendations??[]}}finally{Date.now=originalNow}});quoteChain=next.catch(()=>{});return next}
const mockModules={
 "@/components/icons":`export const IconLock=()=> <span aria-hidden="true">▣</span>;export const IconCheck=()=> <span aria-hidden="true">✓</span>;export const IconTruck=()=> <span aria-hidden="true">↗</span>;export const IconPin=()=> <span aria-hidden="true">⌖</span>;export const IconArrowRight=()=> <span aria-hidden="true">→</span>;export const IconX=()=> <span aria-hidden="true">×</span>;`,
 "@/components/SmartImage":`export function SmartImage({src,alt,...props}){return <img src={src} alt={alt} {...props}/>}`,
 "@/components/SiteHeader":`import {CheckoutHeader} from './src/components/CheckoutHeader';export function SiteHeader({checkoutProgress}){return <CheckoutHeader progress={checkoutProgress}/>}`,
 "@/components/CheckoutLoopBanner":`export function CheckoutLoopBanner(){return <div className="h-1 bg-accent-400/30" aria-hidden="true"/>}`,
 "@/components/plans/CartPlanning":`export function BasketRecoveryStatus(){return null}`,
 "@/components/cart/CheckoutStatus":`import {IMMEDIATE_CLAIM_LEGAL_VERSION} from '@actual/legal';export {CancellationProtectionSummary,CheckoutPauseNotice,CHECKOUT_PAUSED_MESSAGE} from '@actual/checkout-status';export function useCheckoutStatus(){return{settings:window.__query('settings.get',{}),enabled:!window.__checkoutPaused&&!new URLSearchParams(location.search).has('paused'),loading:false,cancellationProtection:true,cancellationPolicyVersion:IMMEDIATE_CLAIM_LEGAL_VERSION}}`,
 "@/components/cart/CheckoutCode":`export function CheckoutCode(){return null}`,
 "@/components/cart/useBasketPrice":`export function useBasketPrice(enabled=true){window.__basketPriceEnabled=enabled;return{loading:false,quote:window.__basketQuote??null,recommendations:window.__basketQuote?.recommendations??[],unavailableListingIndices:[]}}`,
 "@/components/cart/CartItemDates":`export function CartItemDates(){return null}`,
 "@/components/cart/useCartStockCheck":`import {useState} from 'react';export function useCartStockCheck(items){const [recovered,setRecovered]=useState(false);const unavailable=new URLSearchParams(location.search).has('unavailable')&&!recovered;const availability=Object.fromEntries(items.map(i=>[i.listingId,{ok:!unavailable}]));return{ready:!unavailable,checking:false,error:null,needsTimes:items.some(i=>!i.pickupTime||!i.returnTime),invalidTimeOrder:false,availability,lineAvailability:items.map(()=>({ok:!unavailable})),unavailableItems:[],recheck:async()=>{if(window.__recoverOriginalStock){window.__originalStockRechecks=(window.__originalStockRechecks||0)+1;setRecovered(true)}}}}`,
 "@/components/account/AccountProvider":`export function useAccount(){if(window.__accountOverride)return window.__accountOverride;const state=new URLSearchParams(location.search).get('account'),signedIn=state==='existing',ownedPhoto=new URLSearchParams(location.search).has('owned-photo');return{token:signedIn||state==='pending'?'fixture-account-token':null,me:signedIn?{_id:'fixture-account',email:'renter@example.invalid',name:'Checkout Renter',phone:'+447700900123',address:'London SW1A 1AA',avatarUrl:ownedPhoto?'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 48 48%22%3E%3Crect width=%2248%22 height=%2248%22 fill=%22%236c8a83%22/%3E%3Ccircle cx=%2224%22 cy=%2218%22 r=%229%22 fill=%22%23e7c1a0%22/%3E%3Cpath d=%22M6 48c2-12 9-18 18-18s16 6 18 18%22 fill=%22%23232323%22/%3E%3C/svg%3E':null,canReuseCheckoutPhoto:ownedPhoto,idVerified:false,membershipActive:false}:null,loading:false}}`,
 "@/components/account/useFreshVerification":`export function useFreshVerification(){return false}`,
 "@/lib/legal":`import {AGREEMENTS as actual,LEGAL_VERSION,IMMEDIATE_CLAIM_LEGAL_VERSION} from '@actual/legal';export {COMPANY_CANCELLATION_GUARANTEE_LEGAL_VERSIONS,IMMEDIATE_CLAIM_LEGAL_VERSION} from '@actual/legal';export const AGREEMENTS=actual;export function agreementsForSecurityPolicy(){return actual.map(doc=>({...doc,version:doc.version===LEGAL_VERSION?IMMEDIATE_CLAIM_LEGAL_VERSION:doc.version}))}`,
 "../../../shared/rentalAgreement":`export const DELIVERY_TERMS_VERSION='delivery-v1';export const DELIVERY_ACCEPTANCE_TEXT='I accept the quoted delivery and collection terms for this address.'`,
 "../../../shared/rentalDeliveryQuote":`export function deliveryQuoteTerms(base,legs){return base+' '+(legs==='one_way'?'This quote covers delivery to your address only. Return the equipment at the agreed time in Trafalgar Square. We will share the exact meeting point after payment, verification and booking confirmation.':'This quote covers courier delivery to your address and courier collection at the agreed return time.')}`,
 "@/lib/pricing":`export function formatGbp(value){return new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(Number(value)||0)};export function depositFor(){return 50};export function depositChargeFor(){return 0};export function smallDamageHold(){return 0}`,
 "@/lib/checkoutDraft":`export function checkoutPaymentItems(items,timestamp){return items.map(item=>({listingId:item.listingId,title:item.title,start:timestamp(item.start),end:timestamp(item.end),qty:1,total:item.total,deposit:item.deposit,offerType:item.offerType,pickupTime:item.pickupTime,returnTime:item.returnTime}))};export function browserCheckoutStorage(){return new URLSearchParams(location.search).has('three-step')?window.sessionStorage:(process.env.NEXT_PUBLIC_CHECKOUT_PROFILE_PHOTO_REQUIRED==='true'||new URLSearchParams(location.search).has('stale-code'))?window.localStorage:{getItem(){return null},setItem(){},removeItem(){}}};export function readCheckoutDraft(storage,scope,terms){(window.__draftScopes??=[]).push(scope);if(!new URLSearchParams(location.search).has('three-step'))return null;try{const raw=storage?.getItem('dbc_checkout_draft_v1:'+scope);if(!raw||raw.length>20000)return null;const value=JSON.parse(raw);return value?.version===1&&value.terms===terms&&value.fields&&typeof value.fields==='object'?value.fields:null}catch{return null}};export function saveCheckoutDraft(storage,scope,terms,fields){if(!new URLSearchParams(location.search).has('three-step'))return;try{storage?.setItem('dbc_checkout_draft_v1:'+scope,JSON.stringify({version:1,savedAt:Date.now(),terms,fields}))}catch{}}`,
 "@/components/checkout/NextAvailableRentalOptions":`export function NextAvailableRentalOptions(){return null}`,
 "@/components/cart/ReplacementSets":`export function ReplacementSets({item,onReviewComponent,onSourceRecovered}){return <div data-testid="replacement-group"><span data-testid="fixture-replacement-title">{item.title}</span>{onSourceRecovered&&<button type="button" data-testid="fixture-original-stock-recovered" onClick={onSourceRecovered}>Confirm stock recovery</button>}{onReviewComponent&&<button type="button" data-testid="fixture-review-kit" onClick={()=>onReviewComponent(item.key,"fixture-option")}>Review kit quote</button>}</div>}`,
 "@/lib/dates":`export function dayMs(value){return Date.parse(value+'T00:00:00.000Z')};export function rentalDayMs(value){return Date.parse(value.slice(0,10)+'T00:00:00.000Z')};export function daysInclusive(a,b){return Math.round((dayMs(b)-dayMs(a))/86400000)+1};export function addDaysIso(value,days){const date=new Date(dayMs(value)+days*86400000);return date.toISOString().slice(0,10)}`,
 "../../../shared/rentalAgreementRelease":`export const RENTAL_DRAFT_RELEASE_READY=true`,
 "@/lib/checkoutStartResult":`export function checkoutStartDestination(result){return result.url}`,
 "@/lib/site":`export const HOURS_SENTENCE='09:00–22:00, every day';export const PICKUP_SLOTS=['09:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00','19:00','20:00','21:00','22:00']`,
 "@/components/account/useCreditBalance":`export function useCreditBalance(){return window.__checkoutCreditBalance??null}`,
 "../../../shared/rentalSecurity":`export const ASSESSMENT_SECURITY_POLICY_VERSION='assessment-v1';export const SECURITY_POLICY_VERSION='setup-intent-v1';export const SETUP_INTENT_SECURITY_POLICY_VERSION=SECURITY_POLICY_VERSION;export const IMMEDIATE_CLAIM_SECURITY_POLICY_VERSION='claim-v1';export const REFUNDABLE_DEPOSIT_POLICY_VERSION='deposit-v1';export function hasCashDepositPolicy(){return false};export function isCardHoldSecurityPolicy(){return false};export function isSetupIntentSecurityPolicy(version){return version===SECURITY_POLICY_VERSION};export function isImmediateClaimSecurityPolicy(){return true};export function savedCardChargeLimit(){return 50};export function immediateClaimSecurityLimit(){return 50};export function setupIntentSecurityLimit(){return 50}`,
 "../../../shared/membershipSelection":`export function accountPricingContext(){return{}};export function shouldResetMembershipPreference(){return false};export function membershipOfferContext(){return'fixture'};export function membershipRecommendationPreview(){return[]}`,
 "@/lib/session":`export function getSessionId(){return'synthetic-session'};export function getCheckoutRecoverySessionId(){return'synthetic-checkout-session'}`,
 "next/link":`export default function Link({href,children,...props}){return <a href={href} {...props}>{children}</a>}`,
 "@/components/cart/CartProvider":`import React from 'react';const cameraImage='/fixture/sony-fx3-16-35mm-kit.jpg';const lensImage='/fixture/sony-24-70mm-lens.jpg';const item={key:'fixture-camera',listingId:'listing-camera',slug:'sony-fx3-camera',title:'Sony FX3 cinema camera',heroImage:cameraImage,start:'2030-11-06',end:'2030-11-07',days:2,perDay:100,total:200,deposit:50};const lens={key:'fixture-lens',listingId:'listing-lens',slug:'sony-24-70-lens',title:'Sony 24–70mm cinema lens',heroImage:lensImage,start:item.start,end:item.end,days:2,perDay:35,total:70,deposit:0};const fixture={key:'short-notice-line',listingId:window.__fixtureListingId,slug:'short-notice-rental-fixture',title:'Short-notice rental fixture',heroImage:cameraImage,days:1,perDay:100,total:100,deposit:0,pickupTime:'10:00',returnTime:'12:00'};const scenario=window.__checkoutFixtureScenario;let promo=new URLSearchParams(location.search).get('stale-code');let lines=scenario? [{...fixture,start:scenario==='same-day'?window.__todayLondon:window.__tomorrowLondon,end:scenario==='same-day'?window.__todayLondon:window.__tomorrowLondon}]:[{...item},{...lens}];window.__cartLines=lines;let listeners=new Set();const notify=()=>{window.__cartLines=lines;listeners.forEach(listener=>listener())};export function useCart(){React.useSyncExternalStore(listener=>{listeners.add(listener);return()=>listeners.delete(listener)},()=>lines,()=>lines);const subtotal=lines.reduce((sum,line)=>sum+line.total,0);return{items:lines,subtotal,eligibleSubtotal:subtotal,checkoutScope:window.__accountOverride?.token&&!window.__accountOverride?.me?null:window.__accountOverride?.me?'account:'+window.__accountOverride.me._id:new URLSearchParams(location.search).get('account')==='existing'?'account:fixture-account':new URLSearchParams(location.search).get('account')==='pending'?null:'guest',membership:null,setMembership(){},promo,async setPromoAsync(code){window.__promoWrites=(window.__promoWrites??0)+1;if(window.__failPromoRemove)throw Error('fixture write failed');promo=code;lines=[...lines];notify()},isOpen:true,close(){},remove(key){lines=lines.filter(line=>line.key!==key);notify()},async removeAsync(key){lines=lines.filter(line=>line.key!==key);notify()},clear(){lines=[];notify()},async updateDatesAsync(key,start,end,total,pickupTime,returnTime){lines=lines.map(line=>line.key===key?{...line,start,end,total,pickupTime,returnTime}:line);notify()},async updateAllTimesAsync(pickupTime,returnTime,totals){lines=lines.map((line,index)=>({...line,pickupTime,returnTime,total:totals[index]}));notify()}}}`
};
mockModules["next/navigation"] = "export function useRouter(){return{push(path){window.location.assign(path)},replace(path){window.location.replace(path)}}}";
mockModules["@/components/icons"] += "export const IconSpark=()=>null,IconPlus=()=>null;";
mockModules["@/lib/pricing"] += "export const formatRate=formatGbp;";
mockModules["@/components/plans/CartPlanning"] += "export function CartPlanning(){return null}";
mockModules["@/components/cart/CartProvider"] = mockModules["@/components/cart/CartProvider"]
  .replace("membership:null,setMembership(){}", "membership:window.__membershipSelection??null,setMembership(value){window.__membershipSelection=value;lines=[...lines];notify()}");
mockModules["@/components/cart/CartProvider"] = mockModules["@/components/cart/CartProvider"].replace("return{items:lines", "return{hydrated:true,checkoutBasketIsCurrent:()=>true,items:lines");
mockModules["@/components/cart/CartProvider"] = mockModules["@/components/cart/CartProvider"].replace("export function useCart()", "window.__setCartFixture=next=>{lines=next;notify()};export function useCart()");
mockModules["@/components/cart/CartProvider"] = mockModules["@/components/cart/CartProvider"]
  .replace("import React from 'react';", "import React from 'react';import{assertReplacementSnapshot}from './shared/cartReplacementSet';")
  .replace("window.__cartLines=lines;let listeners=", "if(new URLSearchParams(location.search).has('three-step'))try{const saved=JSON.parse(sessionStorage.getItem('dbc_fixture_cart')||'null');if(Array.isArray(saved))lines=saved}catch{};window.__cartLines=lines;let listeners=")
  .replace("async removeAsync(key)", "async removeManyAsync(keys,expected,isCurrent){const scope=window.__accountOverride?.me?'account:'+window.__accountOverride.me._id:new URLSearchParams(location.search).get('account')==='existing'?'account:fixture-account':'guest';if(expected.scope!==scope||isCurrent&&!isCurrent())throw Error('wrong fixture scope');assertReplacementSnapshot(lines,expected.basket);if(window.__failRemoval)throw Error('fixture write failed');window.__removedAccessoryKeys=keys;lines=lines.filter(line=>!keys.includes(line.key));notify()},async removeAsync(key)");
if (process.env.DBC_CHECKOUT_PROMO_STATUS_ONLY === '1') delete mockModules['@/components/cart/CheckoutCode'];
const bundleEntry=`import React from 'react';import{createRoot}from'react-dom/client';import CheckoutPage from './src/app/checkout/page';import CartPage from './src/app/cart/page';import{CartDrawer}from './src/components/cart/CartDrawer';import{CartStockNotice}from './src/components/cart/CartStockNotice';const fixtureAction=window.__action;
if(location.search.includes('quote-hung')){const nativeTimeout=window.setTimeout.bind(window);window.setTimeout=(fn,ms,...args)=>nativeTimeout(fn,ms===45000?700:ms,...args);}
window.__action=ref=>async args=>{if(ref==='checkout.priceQuote'&&location.search.includes('quote-gate-paused')){if(!window.__fixtureGateReopened)throw {data:{code:'CHECKOUT_PAUSED',message:'fixture private status'}};await new Promise(resolve=>window.__releaseFixtureGate=resolve);if(!window.__fixtureGateHealthy)throw Error('Connection lost while action was in flight')}if(ref==='checkout.priceQuote'&&location.search.includes('quote-hung')&&!window.__quoteTimedOut){window.__quoteTimedOut=true;await new Promise(resolve=>window.__releaseExpiredPrice=resolve);return {combinedTotalDue:9999}}if(ref==='checkout.priceQuote'&&location.search.includes('quote-timeout')&&!window.__quoteTimedOut){window.__quoteTimedOut=true;const failure=Error('[CONVEX A(checkout:priceQuote)] [Request ID: fixture-id] Server Error\\nUncaught Error: Function execution timed out (maximum duration: 1s)\\n\\n  Called by client');if(location.search.includes('structured'))failure.data={message:failure.message};throw failure}if(ref==='checkout.priceQuote'&&args.promoCode&&new URLSearchParams(location.search).has('stale-code')&&!location.search.includes('promo-preview-failed')){window.__actions.push({ref,args});throw {data:{code:'CHECKOUT_PROMO_UNAVAILABLE',message:'fixture private eligibility reason'}}}if(ref==='checkout.deliveryBenefitPreview'&&location.search.includes('benefit')){const tier=window.__accountOverride?.me?.membershipTier;if(args.deliveryPostcode==='SW1A1AA'&&!tier)await new Promise(resolve=>setTimeout(resolve,900));return location.search.includes('zero')?{oneWay:0,roundTrip:0}:tier==='pro'?{oneWay:3,roundTrip:6}:args.deliveryPostcode==='SW1A1AA'?{oneWay:4,roundTrip:8}:{oneWay:5,roundTrip:10}}if(ref==='rentalRequests.requestAdditionReview'){window.__actions.push({ref,args});if(window.__failEquipmentEnquiry){window.__failEquipmentEnquiry=false;throw Error('fixture acknowledgement lost')}if(window.__waitEquipmentEnquiry)await new Promise(resolve=>{window.__finishEquipmentEnquiry=resolve});return {messageId:'fixture-equipment-message'}}const result=await fixtureAction(ref)(args);if(ref==='delivery.quote'){if(window.__deliveryDelay)await new Promise(resolve=>setTimeout(resolve,window.__deliveryDelay));const fee=args.deliveryLegs==='one_way'?6:12;return{...result,...(location.search.includes('benefit')?{previewProof:'fixture-proof'}:{}),fee,groups:result.groups.map(group=>({...group,fee}))}}return result};const fixtureQuery=window.__query;window.__query=(ref,args)=>{
  if(ref==='promo.validate'&&args!=='skip'&&location.search.includes('promo-preview-failed'))return Error('Private coupon lookup failure');
  if(ref!=='rentalRequests.checkoutOverlap')return fixtureQuery(ref,args);
  if(args==='skip')return undefined;
  (window.__overlapQueries??=[]).push(args);
  if(new URLSearchParams(location.search).get('overlap')!=='fixture')return undefined;
  if(window.__overlapReadError)return new Error('fixture overlap read failed');
  if(window.__overlapLoading)return undefined;
  if(args.token!=='fixture-account-token')return {rentals:[]};
  return {rentals:window.__overlapOverride??[
    {bookingId:'fixture-pending-rental',status:'pending_verification',start:Date.UTC(2030,10,6),end:Date.UTC(2030,10,8),enquiryLineIndexes:[1]},
    {bookingId:'fixture-active-rental',status:'active',start:Date.UTC(2030,10,5),end:Date.UTC(2030,10,7),enquiryLineIndexes:[0,1]}
  ]};
};createRoot(document.getElementById('root')).render(location.pathname==='/stock-notice'?<main className="p-4"><CartStockNotice error={true} checking={false} onRetry={()=>window.__stockRetry=(window.__stockRetry||0)+1}/></main>:location.pathname==='/cart'?<CartDrawer/>:location.pathname==='/basket-page'?<CartPage/>:<CheckoutPage/>);`;
 const quote=args=>{const items=(args.items??[]).map(item=>({...item,total:item.total,dailyRate:item.listingId==='listing-camera'?100:35}));const fee=args.fulfilment==='delivery'?(args.deliveryLegs==='one_way'?6:12):0;return{quoteProof:args.fulfilment==='delivery'&&!args.address?undefined:'synthetic-quote-proof',quoteSemantic:JSON.stringify(args),items,subtotal:items.reduce((sum,item)=>sum+item.total,0),totalReduction:0,membershipSignupOfferSaving:0,membershipFee:0,combinedTotalDue:items.reduce((sum,item)=>sum+item.total,0)+fee,availableAccountCredit:0,creditApplied:0,membershipCreditApplied:0,refundCreditApplied:0,earnedCreditApplied:0,depositAmount:0,depositHoldAmount:0,savedCardLimit:50,replacementValue:800,securityPolicyVersion:'setup-intent-v1',cancellationProtectionEnabled:false,cancellationProtectionFee:0,quotedDeliveryFee:fee,deliveryGroups:fee?[{start:Date.UTC(2030,10,6),end:Date.UTC(2030,10,7),fee}]:[],recommendations:[]}};
(async()=>{
 const root=path.resolve(__dirname,'..');let actionCalls=[];
 const plugin={name:'checkout-fixtures',setup(build){
  build.onResolve({filter:/^@actual\/checkout-status$/},()=>({path:path.join(root,'src/components/cart/CheckoutStatus.tsx')}));
  build.onResolve({filter:/^@actual\/legal$/},()=>({path:path.join(root,'src/lib/legal.ts')}));
  build.onResolve({filter:/^\.\/CartProvider$/},()=>({path:'@/components/cart/CartProvider',namespace:'fixture'}));
  build.onResolve({filter:/^\.\/CartItemDates$/},()=>({path:'@/components/cart/CartItemDates',namespace:'fixture'}));
  build.onResolve({filter:/^\.\/checkoutDraft$/},args=>args.importer.endsWith('/useBoundCheckoutPayment.ts')?{path:'@/lib/checkoutDraft',namespace:'fixture'}:undefined);
  if (process.env.DBC_BASKET_PRICE_RETRY_ONLY === '1' || process.env.DBC_BASKET_PAUSE_RETRY_ONLY === '1') {
    build.onResolve({filter:/^@\/components\/cart\/useBasketPrice$/},()=>({path:path.join(root,'src/components/cart/useBasketPrice.ts')}));
    build.onResolve({filter:/^\.\.\/account\/AccountProvider$/},()=>({path:'@/components/account/AccountProvider',namespace:'fixture'}));
  } else {
    build.onResolve({filter:/^\.\/useBasketPrice$/},()=>({path:'@/components/cart/useBasketPrice',namespace:'fixture'}));
  }
  if (process.env.DBC_CHECKOUT_STATUS_RETRY_ONLY === '1') {
    build.onResolve({filter:/^@\/components\/cart\/CheckoutStatus$/},()=>({path:path.join(root,'src/components/cart/CheckoutStatus.tsx')}));
  } else {
    build.onResolve({filter:/^\.\/CheckoutStatus$/},()=>({path:'@/components/cart/CheckoutStatus',namespace:'fixture'}));
  }
  build.onResolve({filter:/^\.\/account\/AccountProvider$/},()=>({path:'@/components/account/AccountProvider',namespace:'fixture'}));
  build.onResolve({filter:/^convex\/server$/},()=>({path:'convex-server',namespace:'fixture'}));
  build.onLoad({filter:/^convex-server$/,namespace:'fixture'},()=>({loader:'js',contents:'export const getFunctionName = ref => ref;'}));
  build.onResolve({filter:/^convex\/react$/},()=>({path:'convex-react',namespace:'fixture'}));
  build.onLoad({filter:/^convex-react$/,namespace:'fixture'},()=>({loader:'js',resolveDir:root,contents:`import {useCallback} from 'react';export const useQuery=(ref,args)=>{const result=window.__query(ref,args);if(result instanceof Error)throw result;return result};export const useQueries=requests=>Object.fromEntries(Object.entries(requests).map(([key,{query,args}])=>[key,window.__query(query,args)]));export const useAction=ref=>useCallback(args=>ref==='sync.refreshCartStock'?Promise.resolve({checkedAt:Date.now(),lines:args.items.map(()=>({ok:true}))}):ref==='sync.refreshCartDurationStock'&&!window.__sharedRefreshes?Promise.resolve({checkedAt:Date.now(),available:true,otherUnconfirmedIndices:[]}):window.__action(ref)(args),[ref]);export const useMutation=ref=>window.__action(ref);export const useConvex=()=>({query:async()=>null});`}));
  build.onResolve({filter:/^@cvx\/_generated\/api$/},()=>({path:'generated-api',namespace:'fixture'}));
  build.onLoad({filter:/^generated-api$/,namespace:'fixture'},()=>({loader:'js',contents:`export const api=new Proxy({}, {get:(_,namespace)=>new Proxy({}, {get:(_,name)=>String(namespace)+'.'+String(name)})});`}));
  build.onResolve({filter:/^next\/link$/},()=>({path:'next-link',namespace:'fixture'}));
  build.onLoad({filter:/^next-link$/,namespace:'fixture'},()=>({loader:'jsx',resolveDir:root,contents:mockModules['next/link']}));
  for(const [specifier,contents] of Object.entries(mockModules))build.onResolve({filter:new RegExp('^'+specifier.replace(/[.*+?^${}()|[\\]\\\\]/g,'\\$&')+'$')},()=>({path:specifier,namespace:'fixture'})),build.onLoad({filter:new RegExp('^'+specifier.replace(/[.*+?^${}()|[\\]\\\\]/g,'\\$&')+'$'),namespace:'fixture'},()=>({loader:'jsx',resolveDir:root,contents}));
 }};
 const bundle=await esbuild.build({stdin:{contents:bundleEntry,resolveDir:root,loader:'tsx'},bundle:true,write:false,outdir:'/fixture',platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NEXT_PUBLIC_CONVEX_URL':JSON.stringify('https://fixture.convex.cloud'),'process.env.NEXT_PUBLIC_CONVEX_SITE_URL':JSON.stringify('https://photos.fixture.invalid'),'process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_REVIEW':JSON.stringify(process.env.DBC_REPLACEMENT_DELIVERY_REVIEW_ONLY === '1' ? 'true' : 'false'),'process.env.NEXT_PUBLIC_COMPONENT_REPLACEMENT_CHECKOUT_EXPERIMENT':JSON.stringify('false'),'process.env.NEXT_PUBLIC_CHECKOUT_PROFILE_PHOTO_REQUIRED':JSON.stringify(process.env.DBC_TEST_PHOTO_FLAG==='true'?'true':'false'),'process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID':JSON.stringify(''),'process.env.NEXT_PUBLIC_GA_DEBUG':JSON.stringify('false')},loader:{'.module.css':'local-css'},plugins:[plugin]});
 const cssFile=bundle.outputFiles.find(file=>file.path.endsWith('.css'));assert(cssFile,'Time picker CSS module must be bundled');const jsFile=bundle.outputFiles.find(file=>file.path.endsWith('.js'));assert(jsFile,'Checkout fixture JS must be bundled');
 const globalCss=await require('postcss')([require('@tailwindcss/postcss')()]).process(fs.readFileSync(path.join(root,'src/app/globals.css'),'utf8'),{from:path.join(root,'src/app/globals.css')});
 const checkoutPhotoSetting=process.env.DBC_TEST_PHOTO_SETTING==='unset'?'undefined':JSON.stringify(process.env.DBC_TEST_PHOTO_FLAG==='true');const server=http.createServer(async(req,res)=>{if(req.url==='/images/membership-cinema-iris.webp'){res.setHeader('content-type','image/webp');return res.end(fs.readFileSync(path.join(root,'public/images/membership-cinema-iris.webp')))}if(req.url==='/fixture/sony-24-70mm-lens.jpg'||req.url==='/fixture/sony-fx3-16-35mm-kit.jpg'){res.setHeader('content-type','image/jpeg');return res.end(fs.readFileSync(path.join(__dirname,'fixtures/listing-photos',path.basename(req.url))))}if(req.url==='/bundle.js'){res.setHeader('content-type','text/javascript');return res.end(jsFile.text)}if(/^\/fonts\/[a-zA-Z0-9._-]+\.woff2$/.test(req.url)){const file=path.join(root,'public',req.url);if(fs.existsSync(file)){res.setHeader('content-type','font/woff2');return res.end(fs.readFileSync(file))}res.statusCode=404;return res.end()}if(req.url==='/style.css'){res.setHeader('content-type','text/css');return res.end(fs.readFileSync(path.join(root,'src/app/fonts.css'),'utf8')+'\n'+globalCss.css+'\n'+cssFile.text)}if(req.url==='/api/price-quote'&&req.method==='POST'){let raw='';for await(const chunk of req)raw+=chunk;try{const result=await authoritativeQuote(JSON.parse(raw));res.setHeader('content-type','application/json');return res.end(JSON.stringify(result))}catch(error){res.statusCode=400;res.setHeader('content-type','application/json');return res.end(JSON.stringify({error:error.message}))}}const requestUrl=new URL(req.url,'http://fixture.local');if(process.env.DBC_DELIVERY_DETAILS_PREVIEW_ONLY==='1'&&requestUrl.pathname==='/api/checkout-delivery-addresses'){const postcode=requestUrl.searchParams.get('postcode');res.setHeader('content-type','application/json');return res.end(JSON.stringify({provider:'openstreetmap',addresses:[`1 Fixture Street, London ${postcode}`]}))}const scenario=requestUrl.searchParams.get('scenario'),date=scenario==='same-day'?todayLondon:tomorrowLondon;const fixtureListing=membershipVisualListings[requestUrl.searchParams.get('membership-visual')]??shortNoticeListing;let basketQuote=null;if(scenario){basketQuote=await authoritativeQuote({items:[{listingId:fixtureListing._id,title:fixtureListing.title,start:Date.parse(`${date}T00:00:00Z`),end:Date.parse(`${date}T00:00:00Z`),qty:1,total:100,deposit:0,pickupTime:'10:00',returnTime:'12:00'}],customerEmail:'',fulfilment:'pickup'})}res.setHeader('content-type','text/html');res.end(`<!doctype html><html class="instrument_serif_267e791-module__2oylma__variable inter_c15e96cb-module__0bjUvq__variable space_grotesk_ae996ff-module__aaa-HW__variable"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><body class="font-sans"><div id="root"></div><script>window.__checkoutFixtureScenario=${JSON.stringify(scenario)};window.__todayLondon=${JSON.stringify(todayLondon)};window.__tomorrowLondon=${JSON.stringify(tomorrowLondon)};window.__basketQuote=${JSON.stringify(basketQuote)};window.__fixtureListingId=${JSON.stringify(fixtureListing._id)};window.__actions=[];window.__query=(ref,args)=>ref==='settings.get'&&${process.env.DBC_CHECKOUT_STATUS_RETRY_ONLY === '1'}&&!args?.readAttempt?(location.search.includes('silent-settings')?undefined:Error('private settings fault')):ref==='settings.get'?{rentalCheckoutEnabled:true,checkoutEnabled:true,checkoutProfilePhotoRequired:${checkoutPhotoSetting},setupIntentSecurityEnabled:true,cardHoldSecurityEnabled:false,assessmentSecurityEnabled:false,refundableDepositEnabled:false,cancellationProtectionEnabled:false,deliveryTimedTripPricing:location.search.includes("timed-delivery")}:ref==='availability.forCheckoutTimeSlots'?{stockStatus:'fresh',pickupSlots:['10:00'],returnSlots:['12:00'],pickupBoundarySlots:['10:00'],returnBoundarySlots:['12:00'],validPairs:[{pickupTime:'10:00',returnTime:'12:00'}]}:ref==='availability.forTimeSlots'?{available:true,pickupSlots:['09:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00','19:00','20:00','21:00','22:00'],returnSlots:['09:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00','19:00','20:00','21:00','22:00'],validPairs:[]}:undefined;window.__action=ref=>async args=>{window.__actions.push({ref,args});if(ref==='checkout.priceQuote'){if(window.__checkoutFixtureScenario)return fetch('/api/price-quote',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(args)}).then(async response=>{if(!response.ok)throw Error((await response.json()).error);window.__serverQuote=await response.json();return window.__serverQuote});return new Promise(resolve=>setTimeout(()=>resolve((${quote.toString()})(args)),800))}if(ref==='delivery.quote'){const fee=args.deliveryLegs==='one_way'?6:12;return{ok:true,fee,quotedPostcode:'SW1A1AA',groups:[{start:Date.UTC(2030,10,6),end:Date.UTC(2030,10,7),fee,oneWay:6,oneWayFee:6,roundTripFee:12,vehicleLabel:'car',km:2}]}};if(ref==='checkout.start')return{url:'https://payments.fixture.invalid'};return null}</script><script src="/bundle.js"></script>`)});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-checkout-visual-')),chromePath=process.env.DBC_CHROME_PATH||process.env.CHROME_BIN||(['/usr/bin/google-chrome','/opt/google/chrome/chrome','/snap/bin/chromium'].find(candidate=>fs.existsSync(candidate))??'chromium'),chrome=(global.__dbcLaunch0 = await launchHeadlessChrome({ userDataDir: profile, binary: chromePath })).chrome;let browser,chromeError=null,chromeOutput='';for(const stream of [chrome.stdout,chrome.stderr])if(stream)stream.on('data',chunk=>{chromeOutput=(chromeOutput+chunk.toString()).slice(-8000)});chrome.once('error',error=>{chromeError=error});
 const output=process.env.DBC_CHECKOUT_VISUAL_OUTPUT||'/tmp/dbc-checkout-visual';fs.mkdirSync(output,{recursive:true});
 try {
  let port;
  for (let attempt = 0; attempt < 100; attempt++) {
    let filePort;
    try {
      filePort = global.__dbcLaunch0.port;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const announcedPort = chromeOutput.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//)?.[1];
    const candidate = Number(announcedPort || filePort);
    if (Number.isInteger(candidate) && candidate > 0 && candidate <= 65535) {
      port = candidate;
      break;
    }
    if (chrome.exitCode !== null || chrome.signalCode !== null || chromeError) break;
    await wait(100);
  }
  assert(port,`Browser did not expose a DevTools port (${chromePath}; exit=${chrome.exitCode}; signal=${chrome.signalCode}; spawnError=${chromeError?.message||'none'}). ${chromeOutput}`);process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;browser=await connect();await browser.cmd('Page.enable');await browser.cmd('Runtime.enable');browser.on(message=>{if(message.method==='Runtime.exceptionThrown')console.error(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text)});if(process.env.DBC_TEST_PHOTO_FLAG==='true'){const {checkoutPaymentFingerprint}=rentalHarness.load('src/lib/checkoutResume.ts');const fingerprint=checkoutPaymentFingerprint([{key:'short-notice-line',listingId:shortNoticeListing._id,start:tomorrowLondon,end:tomorrowLondon,pickupTime:'10:00',returnTime:'12:00'}],null,null,'guest');await browser.cmd('Page.addScriptToEvaluateOnNewDocument',{source:`if(!sessionStorage.getItem('seed-payment-once')){sessionStorage.setItem('seed-payment-once','1');localStorage.setItem('dbc_checkout_payment_v1',JSON.stringify({sessionId:'cs_fixture_previous',basket:${JSON.stringify(fingerprint)},savedAt:Date.now()}))}`})}await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}${process.env.DBC_TEST_PHOTO_FLAG==='true'?'/?scenario=tomorrow':'/?address-lookup'}`});
  async function until(expression,label){
    let lastError;
    for(let attempt=0;attempt<80;attempt++){
      try {
        if(await browser.evaluate(expression))return;
        lastError=undefined;
      } catch(error) {
        const message=String(error?.message||error);
        if(!/Cannot read properties of null|context.*destroyed|cannot find context|target navigated|Execution context/i.test(message)) throw error;
        lastError=error;
      }
      await wait(100);
    }
    throw Error(lastError?`${label} (${lastError.message})`:label);
  }
  if (process.env.DBC_CHECKOUT_PROGRESS_VISUAL_ONLY === '1') {
    for (const width of [320,390,768,1024,1280,1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo&three-step=1`});
      await until(`!!document.querySelector('[data-testid="checkout-progress-01"]')`,'Progress renders');
      await wait(350);
      const state=await browser.evaluate(`(()=>{const root=document.querySelector('[data-testid="checkout-progress"]'),rail=root.getBoundingClientRect(),brand=document.querySelector('[data-testid="checkout-brand"]').getBoundingClientRect(),labels=[...root.querySelectorAll('li')].map(li=>{const label=li.lastElementChild.lastElementChild,r=label.getBoundingClientRect();return {text:label.textContent,width:r.width,height:r.height,visibility:getComputedStyle(label).visibility}});return {labels,scroll:document.documentElement.scrollWidth,viewport:document.documentElement.clientWidth,centre:(rail.left+rail.right)/2,belowBrand:rail.top>=brand.bottom-1}})()`);
      assert(state.scroll<=width,`No horizontal overflow at ${width}px`);
      if(width>=1120) {
        const aligned=await browser.evaluate(`(()=>{const brand=document.querySelector('[data-testid="checkout-brand"]').getBoundingClientRect(),rail=document.querySelector('[data-testid="checkout-progress"]').getBoundingClientRect();return rail.left>=brand.right+16&&Math.abs((rail.top+rail.bottom-brand.top-brand.bottom)/2)<=3})()`);
        assert(aligned,`Desktop progress aligns beside the brand at ${width}px`);
      } else assert(Math.abs(state.centre-state.viewport/2)<=2 && state.belowBrand,`Progress is centered below the brand at ${width}px: ${JSON.stringify(state)}`);
      assert.deepEqual(state.labels.map(label=>label.text),['Details','Fulfilment','Agreements']);
      assert(state.labels.every(label=>width>=1120?label.width<=1&&label.height<=1:label.width>30&&label.height>10&&label.visibility==='visible'),`Step labels follow the reference at ${width}px: ${JSON.stringify(state)}`);
      fs.writeFileSync(`/tmp/dbc-checkout-progress-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    console.log('PASS checkout step labels visible and no overflow at 320/390/768/1024/1280/1440px.');
    return;
  }
  if (process.env.DBC_CHECKOUT_PROMO_STATUS_ONLY === '1') {
    for (const [pathname,width] of [['/checkout',320],['/basket-page',1440]]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}${pathname}?stale-code=FIXTURE&promo-preview-failed=1&account=existing&owned-photo`});
      const summary=pathname==='/checkout'?'checkout-summary':'basket-summary';
      await until(`!!document.querySelector('[data-testid="${summary}"]')`,'A failed promo preview keeps the booking page visible');
      const notice=`document.querySelector('[data-testid="promo-preview-failed"]')`;
      await until(`!!${notice}`,'A failed promo preview gives a short explanation');
      if(pathname==='/checkout') {
        await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,pickupTime:'10:00',returnTime:'12:00'})))`);
        for(const step of ['01','02']) {
          const button=`document.querySelector('[data-testid="checkout-step-continue-${step}"]')`;
          await until(`${button}?.disabled===false`,`The optional preview failure keeps checkout stage ${step} available`);
          await browser.evaluate(`${button}.click()`);
        }
        await browser.evaluate(`${notice}.closest('details').open=true`);
      }
      assert.equal(await browser.evaluate(`document.body.innerText.includes('Private coupon lookup failure')`),false);
      assert.equal(await browser.evaluate(`document.documentElement.scrollWidth<=innerWidth`),true,'The fallback fits the viewport');
      await until(`${notice}.getBoundingClientRect().height>0`,'The fallback is visible when the code controls are open');
      if(pathname==='/checkout') assert(await browser.evaluate(`document.getElementById('checkout-code').clientWidth>=180`),'The saved code remains readable at phone width');
      await browser.evaluate(`${notice}.scrollIntoView({block:'center',behavior:'instant'})`);
      const frame=await browser.cmd('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(path.join(output,`promo-preview-recovery-${width}.png`),Buffer.from(frame.data,'base64'));
      if(pathname==='/checkout') await until(`document.querySelector('[data-testid="checkout-due"]').textContent==='£270.00'`,'The authoritative checkout quote still loads');
      await browser.evaluate(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.trim().toLowerCase()===${JSON.stringify(pathname==='/checkout'?'remove code':'remove')}).click()`);
      await until(`!${notice} && window.__promoWrites===1`,'The renter can remove the saved code explicitly');
    }
    console.log('PASS failed optional promo validation keeps basket and checkout usable.');
    return;
  }
  if (process.env.DBC_CHECKOUT_SUMMARY_MONEY_ONLY === '1') {
    await until(`!!document.querySelector('[data-testid="checkout-summary-item"]')`, 'Order summary item appears');
    await browser.evaluate(`(() => {
      const fixtureAction = window.__action;
      window.__action = ref => async args => {
        const quote = await fixtureAction(ref)(args);
        if (ref === 'checkout.priceQuote') {
          quote.items[0].accessoryOffer = { originalTotal: 12560.50 };
          quote.totalReduction = 1000;
          quote.reductionLabel = 'Production equipment and accessory rental discount';
          quote.combinedTotalDue -= 1000;
        }
        return quote;
      };
      const current = window.__cartLines;
      window.__setCartFixture([
        { ...current[0], title: 'Sony PXW-FX9 full-frame documentary kit with Canon CN-E cinema lenses', total: 11560.50 },
        current[1],
      ]);
    })()`);
    await until(`document.querySelector('[data-testid="checkout-itemized-subtotal"]')?.textContent.includes('£12,560.50')`, 'Original discounted price appears');
    for (const width of [320, 390, 768, 1024, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height: 900, mobile: width < 768, deviceScaleFactor: 1 });
      await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      const geometry = await browser.evaluate(`(() => {
        const card = document.querySelectorAll('[data-testid="checkout-summary-item"]')[0];
        const summary = card.closest('[data-testid="checkout-summary"]');
        const boundary = card.getBoundingClientRect();
        const values = [...card.querySelectorAll('span')].filter(node => node.children.length === 0 && node.textContent.startsWith('£')).map(node => {
          const text = document.createRange();
          text.selectNodeContents(node);
          const box = text.getBoundingClientRect();
          return { value: node.textContent, left: box.left, right: box.right, lines: text.getClientRects().length };
        });
        const dates = summary.querySelector('[data-testid="checkout-summary-dates"] span') ?? card.querySelector('p:not([data-testid])');
        const dateText = document.createRange();
        dateText.selectNodeContents(dates);
        const discountRow = [...summary.querySelectorAll('div')].find(row => row.firstElementChild?.textContent === 'Production equipment and accessory rental discount');
        const discount = discountRow?.lastElementChild;
        const discountRange = document.createRange();
        if (discount) discountRange.selectNodeContents(discount);
        return { discount: discount?.textContent, discountLines: discountRange.getClientRects().length, discountRight: discount?.getBoundingClientRect().right, itemCount: summary.querySelectorAll('[data-testid="checkout-summary-item"]').length, boundary: boundary.toJSON(), documentWidth: document.documentElement.scrollWidth, summaryWidth: summary.getBoundingClientRect().right, values, date: dates.textContent, dateLines: dateText.getClientRects().length };
      })()`);
      assert.equal(geometry.values.length, 2, 'The crossed-out and current prices remain visible');
      assert.equal(geometry.itemCount, 2, 'Each item has its own listing row');
      assert.equal(geometry.discount, '−£1,000.00');
      assert(geometry.discountLines === 1 && geometry.discountRight < geometry.summaryWidth, 'The long discount label leaves room for the unbroken amount');
      assert(geometry.documentWidth <= width && geometry.summaryWidth <= width &&
        geometry.values.every(value => value.left > geometry.boundary.left && value.right < geometry.boundary.right && value.lines === 1),
        `Both prices fit inside the listing card at ${width}px: ${JSON.stringify(geometry)}`);
      assert.match(geometry.date, /^6\s*[–-]\s*7 Nov 2030$/);
      assert.equal(geometry.dateLines, 1, `Same-month dates fit on one line at ${width}px`);
      fs.writeFileSync(path.join(output, `checkout-summary-money-${width}.png`), Buffer.from((await browser.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    console.log('PASS checkout summary names, dates, discount, and item prices fit from 320px to 1440px.');
    return;
  }
  if (process.env.DBC_CHECKOUT_SHARED_TIME_RETRY_ONLY === '1' || process.env.DBC_CHECKOUT_INDIVIDUAL_STOCK_RETRY_ONLY === '1') {
    const shared = process.env.DBC_CHECKOUT_INDIVIDUAL_STOCK_RETRY_ONLY !== '1';
    const slotQuery = shared ? 'availability.forCheckoutTimeSlots' : 'availability.forTimeSlots';
    const retryLabel = shared ? 'Retry shared times' : 'Retry times';
    for (const width of [320, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo`});
      const detailsNext = `document.querySelector('[data-testid="checkout-step-continue-01"]')`;
      await until(`${detailsNext}?.disabled===false`, 'Details ready for the scheduling step');
      await browser.evaluate(`(() => {
        const query = window.__query;
        const action = window.__action;
        window.__checkedSharedTimes = false;
        window.__sharedRefreshes = [];
        window.__query = (ref, args) => ref === ${JSON.stringify(slotQuery)}
          ? {...query(ref,args),stockStatus:window.__checkedSharedTimes && args.readAttempt ? 'fresh' : 'refresh_required'}
          : query(ref,args);
        window.__action = ref => ref === 'sync.refreshCartDurationStock' ? args => new Promise(resolve => {
          window.__sharedRefreshes.push({args,resolve});
        }) : action(ref);
        ${detailsNext}.click();
      })()`);
      if (!shared) {
        await until(`document.querySelector('[data-testid="checkout-shared-times"]')?.checked === true`, 'Shared scheduling is initially selected');
        await browser.evaluate(`document.querySelector('[data-testid="checkout-shared-times"]').click()`);
      }
      const retry = `[...document.querySelectorAll('button')].find(el=>el.textContent===${JSON.stringify(retryLabel)})`;
      await until(`!!(${retry})`, 'Time-slot stock needs a refresh');
      await browser.evaluate(`(() => {const button=(${retry});button.click();button.click()})()`);
      await until(`window.__sharedRefreshes.length===1`, 'The original basket refresh is in flight');
      await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,end:'2030-11-08'})))`);
      await until(`!!(${retry}) && !(${retry}).disabled`, 'A new basket can retry time slots independently');
      await browser.evaluate(`(${retry}).click()`);
      await until(`window.__sharedRefreshes.length===2`, 'The new basket refresh starts without waiting for the old request');
      assert.notEqual(await browser.evaluate(`window.__sharedRefreshes[0].args.items[0].end`), await browser.evaluate(`window.__sharedRefreshes[1].args.items[0].end`));
      await browser.evaluate(`window.__sharedRefreshes[0].resolve({available:true})`);
      const checking = `[...document.querySelectorAll('button')].find(el=>el.textContent==='Checking stock…')`;
      assert(await browser.evaluate(`!!(${checking}) && (${checking}).disabled`), 'The old response does not clear the new recovery state');
      await browser.evaluate(`(${checking}).scrollIntoView({block:'center',behavior:'instant'})`);
      fs.writeFileSync(path.join(output, `checkout-${shared ? 'shared' : 'individual'}-stock-retry-${width}.png`), Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await browser.evaluate(`window.__checkedSharedTimes=true;window.__sharedRefreshes[1].resolve({available:true})`);
      await until(`[...document.querySelectorAll('[data-checkout-item-times] [role="combobox"]')].some(control=>!control.disabled)`, 'The current basket recovery restores time controls');
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`), true, 'Stock recovery alone does not bypass checkout payment requirements');
    }
    console.log(`PASS ${shared ? 'shared' : 'individual'} checkout time retries are scoped to the current basket at 320px and 1440px.`);
    return;
  }
  if (process.env.DBC_CHECKOUT_TIME_RETRY_ONLY === '1') {
    await browser.cmd('Page.addScriptToEvaluateOnNewDocument', {source: `
      const originalSetTimeout = window.setTimeout;
      window.setTimeout = (callback, delay, ...args) =>
        originalSetTimeout(callback, delay === 20000 ? 500 : delay, ...args);
      Object.defineProperty(window, '__query', {
        set(query) {
          this.__slotFixtureQuery = (ref, args) => {
            if (ref !== 'availability.forTimeSlots') return query(ref, args);
            if (!args?.readAttempt) return undefined;
            return {...query(ref, args), stockStatus: 'fresh'};
          };
        },
        get() { return this.__slotFixtureQuery; },
      });
    `});
    for (const width of [320, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo`});
      const detailsNext = `document.querySelector('[data-testid="checkout-step-continue-01"]')`;
      await until(`${detailsNext}?.disabled===false`, 'Details ready for the scheduling step');
      await browser.evaluate(`${detailsNext}.click()`);
      await until(`!!document.querySelector('[data-testid="checkout-shared-times"]')`, 'Scheduling opens');
      await browser.evaluate(`document.querySelector('[data-testid="checkout-shared-times"]').click()`);
      const timeControls = `[...document.querySelectorAll('[data-checkout-item-times] [role="combobox"]')]`;
      const retry = `[...document.querySelectorAll('button')].find(el=>el.textContent==='Retry times')`;
      await until(`!!(${retry})`, 'Silent individual availability read offers retry');
      assert.equal(await browser.evaluate(`${timeControls}.length>0 && ${timeControls}.every(el=>el.disabled)`), true, 'Unknown stock keeps time choices disabled');
      await browser.evaluate(`(${retry}).scrollIntoView({block:'center',behavior:'instant'})`);
      fs.writeFileSync(path.join(output, `checkout-individual-time-retry-${width}.png`), Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await browser.evaluate(`(${retry}).click()`);
      await until(`${timeControls}.some(el=>!el.disabled)`, 'Retry restores time choices');
      await browser.evaluate(`${timeControls}.find(el=>!el.disabled).click()`);
      await until(`!!document.querySelector('[role="listbox"]')`, 'Recovered picker opens its time list');
      assert.equal(await browser.evaluate(`window.__actions.some(call=>call.ref==='sync.refreshCartDurationStock')`), false, 'A stalled subscription retries the read without triggering a stock refresh');
    }
    console.log('PASS individual checkout time reads recover in place on mobile and desktop.');
    return;
  }
  if (process.env.DBC_CHECKOUT_STATUS_RETRY_ONLY === '1') {
    await browser.cmd('Page.addScriptToEvaluateOnNewDocument', {source: `
      const originalSetTimeout = window.setTimeout;
      window.setTimeout = (callback, delay, ...args) =>
        originalSetTimeout(callback, delay === 20000 ? 500 : delay, ...args);
    `});
    for (const [pathname,width,extra] of [['/basket-page',320,''],['/cart',390,''],['/basket-page',390,'&silent-settings'],['/cart',320,'&silent-settings'],['/checkout',390,''],['/checkout',320,'&silent-settings']]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:true});
      await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}${pathname}?scenario=tomorrow${extra}`});
      await until(`[...document.querySelectorAll('button')].some(el=>el.textContent==='Retry checkout status')`, 'Basket remains usable when settings read fails');
      assert.equal(await browser.evaluate(`document.body.innerText.includes('private settings fault')`),false);
      await browser.evaluate(`[...document.querySelectorAll('button')].find(el=>el.textContent==='Retry checkout status').click()`);
      await until(`!document.querySelector('[data-testid="checkout-paused-notice"]') && ${pathname==='/checkout' ? `!!document.querySelector('[data-testid="checkout-summary"]') && window.__cartLines.length===1` : `document.body.innerText.includes('£100.00')`}`, 'One retry restores checkout status and the saved basket');
    }
    console.log('PASS checkout settings failures preserve the basket and retry in-place on the page and drawer.');
    return;
  }
  if (process.env.DBC_CHECKOUT_ACCOUNT_EMAIL_ONLY === '1') {
    for (const width of [320,1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo`});
      const email=`document.getElementById('co-email')`;
      const next=`document.querySelector('[data-testid="checkout-step-continue-01"]')`;
      await until(`${next}?.disabled===false`,'The account details are initially ready');
      await browser.evaluate(`(() => {
        const input=${email};
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'another@example.invalid');
        input.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      assert.equal(await browser.evaluate(`${next}.disabled`),true,'A different email cannot advance an account checkout that would reject it');
      assert.equal(await browser.evaluate(`${email}.getAttribute('aria-invalid')`),'true');
      const restore=`document.querySelector('[data-testid="checkout-use-account-email"]')`;
      await until(`!!${restore}`,'The account email can be restored in place');
      await browser.evaluate(`${restore}.scrollIntoView({block:'center',behavior:'instant'})`);
      fs.writeFileSync(path.join(output,`checkout-account-email-recovery-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      await browser.evaluate(`${restore}.click()`);
      await until(`${next}.disabled===false && ${email}.value==='renter@example.invalid'`,'The account email restores the current checkout details');
      assert.equal(await browser.evaluate(`document.activeElement?.id`),'co-email','Restoring the email gives focus back to its input');
    }
    console.log('PASS signed-in checkout catches a mismatched email in Details and restores the account email.');
    return;
  }
  if (process.env.DBC_CHECKOUT_CREDIT_FOCUS_ONLY === '1') {
    for (const paymentReady of [undefined, true, false]) {
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?scenario=tomorrow&account=existing&owned-photo`});
      const begin = `document.querySelector('[data-testid="checkout-step-continue-01"]')`;
      await until(`${begin}?.disabled===false`,'Details are ready');
      await browser.evaluate(`(() => {
        const previous = window.__action;
        const read = window.__query;
        window.__checkoutFixtureScenario = null;
        window.__query = (ref, args) => ref === 'settings.get'
          ? {...read(ref, args), rentalPaymentReady: ${JSON.stringify(paymentReady)}} : read(ref, args);
        window.__checkoutCreditBalance={accountId:'fixture-account',status:'available',available:500};
        window.__action = ref => ref === 'checkout.priceQuote' ? async args => {
          const quote=await previous(ref)(args);
          if(args.useAccountCredit) await new Promise(resolve=>window.__releaseCreditQuote=resolve);
          const applied=args.useAccountCredit?quote.combinedTotalDue:0;
          return {...quote,availableAccountCredit:500,creditApplied:applied,refundCreditApplied:applied,
            combinedTotalDue:quote.combinedTotalDue-applied};
        } : previous(ref);
        ${begin}.click();
      })()`);
      const credit=`document.querySelector('[data-testid="checkout-use-credit"]')`;
      await until(`!!${credit}`,'Credit option is shown with the authoritative amount');
      await browser.evaluate(`${credit}.focus();${credit}.click()`);
      await until(`typeof window.__releaseCreditQuote==='function'`,'Selected credit triggers a new quote');
      assert.equal(await browser.evaluate(`${credit}?.checked && document.activeElement===${credit}`),true,'Applying account credit keeps its option selected and focused while the quote updates');
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-calculation"]').textContent.includes('Refund credit')`),false,'Pending credit is not shown as applied');
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'The pending quote cannot proceed to payment');
      await browser.evaluate('window.__releaseCreditQuote()');
      await until(`${credit}?.checked && document.querySelector('[data-testid="checkout-calculation"]').textContent.includes('Refund credit')`,'The confirmed quote reflects the selected credit');
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-mobile-due"]').textContent`),'£0.00');
      const fulfilment = `document.querySelector('[data-testid="checkout-step-continue-02"]')`;
      await until(`${fulfilment}?.disabled===false`,'Known rental times allow continuing');
      await browser.evaluate(`${fulfilment}.click()`);
      const agree = `document.querySelector('[data-testid="rental-agreement-checkbox"]')`;
      await until(`${agree}?.disabled===false`,'The confirmed quote still supports review and signature');
      await browser.evaluate(`(() => {
        ${agree}.click();
        const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');
        if(lt&&!lt.checked&&!lt.disabled)lt.click();
        const signature=document.getElementById('co-sig');
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(signature,'Checkout Renter');
        signature.dispatchEvent(new Event('input',{bubbles:true}));
      })()`);
      const pay = `document.querySelector('[data-testid="checkout-pay-button"]')`;
      if (paymentReady === false) {
        assert.equal(await browser.evaluate(`${pay}.disabled`),true,'A fully credited rental still requires a usable saved-card provider');
        assert.match(await browser.evaluate(`document.getElementById('checkout-payment-unavailable').textContent`),/Secure payment is temporarily unavailable/);
        assert.equal(await browser.evaluate(`document.querySelector('#checkout-payment-unavailable a').getAttribute('href')`),'/contact');
        await browser.evaluate(`${pay}.click()`);
        assert.equal(await browser.evaluate(`window.__actions.filter(entry=>entry.ref==='checkout.start').length`),0);
      } else {
        try {
          await until(`${pay}?.disabled===false && ${pay}.querySelector('span:last-child').textContent.trim()==='Save card to book'`, 'Ready and legacy settings allow the card setup action after the renter signs');
        } catch (error) {
          console.error(await browser.evaluate(`document.body.innerText`));
          throw error;
        }
      }
      await browser.evaluate(`${credit}.click()`);
      await until(`Number(document.querySelector('[data-testid="checkout-mobile-due"]').textContent.replace(/[£,]/g,''))>0 && document.querySelector('[data-testid="checkout-pay-button"] span:last-child')?.textContent.trim()===${JSON.stringify(paymentReady === false ? 'Checkout temporarily paused' : 'Pay now')}`,'Removing credit restores the positive quote without bypassing the payment gate');
    }
    console.log('PASS checkout preserves account credit, signed card setup and legacy compatibility, and blocks payment while the provider status is unavailable.');
    return;
  }
  if (process.env.DBC_BASKET_SAME_DAY_ONLY === '1') {
    for (const [pathname, width] of [['/basket-page', 320], ['/cart', 390], ['/basket-page', 1440]]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:width<600});
      for (const scenario of ['same-day', 'tomorrow']) {
        await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}${pathname}?scenario=${scenario}`});
        const total = scenario === 'same-day' ? '£110.00' : '£100.00';
        await until(`!!window.__basketQuote && document.body.innerText.includes(${JSON.stringify(total)})`, 'Basket shows the authoritative total');
        const rows = await browser.evaluate(`[...document.querySelectorAll('span')].filter(el=>el.textContent==='Same-day charge (10%)').map(el=>el.parentElement.textContent)`);
        assert.deepEqual(rows, scenario === 'same-day' ? ['Same-day charge (10%)£10.00'] : []);
        const subtotal = await browser.evaluate(`[...document.querySelectorAll('span')].find(el=>el.textContent==='Rental subtotal')?.parentElement.textContent`);
        assert.equal(subtotal, 'Rental subtotal£100.00', 'Basket surfaces show the equipment subtotal before adjustments');
        assert(await browser.evaluate(`[...document.querySelectorAll('span')].some(el=>el.textContent==='Estimated basket total')`), 'Both basket views identify the pre-checkout amount as an estimate');
        assert.doesNotMatch(await browser.evaluate("document.body.innerText"), /delivery and saved-card permission|date-based estimate|future-claim ceiling/i, 'Basket keeps the estimate concise and leaves saved-card terms to checkout');
        assert.equal(await browser.evaluate('document.documentElement.scrollWidth <= innerWidth'), true);
      }
    }
    await browser.cmd('Page.addScriptToEvaluateOnNewDocument', {source: `Object.defineProperty(window,'__basketQuote',{set(quote){this.creditedQuote=quote && {...quote,creditApplied:20,membershipCreditApplied:5,combinedTotalDue:80};},get(){return this.creditedQuote;}})`});
    for (const pathname of ['/basket-page', '/cart']) {
      await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}${pathname}?scenario=tomorrow`});
      await until(`document.body.innerText.includes('£80.00')`, 'Credit-adjusted basket displays its quote total');
      const credit = await browser.evaluate(`[...document.querySelectorAll('span')].find(el=>el.textContent==='Account credit')?.parentElement.textContent`);
      assert.equal(credit, 'Account credit-£15.00', 'Account credit excludes separately itemized subscription credit');
    }
    console.log('PASS basket page and drawer explain the same-day fee and display the authoritative total.');
    return;
  }
  if (process.env.DBC_BASKET_PAYMENT_STATUS_ONLY === '1') {
    const { checkoutPaymentFingerprint } = rentalHarness.load('src/lib/checkoutResume.ts');
    const url = `http://127.0.0.1:${server.address().port}/basket-page?three-step&scenario=tomorrow`;
    const statusPath = '/checkout/success?session_id=cs_fixture_basket';
    await browser.cmd('Page.navigate', {url});
    await until(`!!document.querySelector('[data-testid="basket-due"]')`, 'Basket loads');
    const items = await browser.evaluate('window.__cartLines');
    const binding = {sessionId:'cs_fixture_basket',basket:checkoutPaymentFingerprint(items,null,null,'guest'),savedAt:Date.now()};
    await browser.evaluate(`sessionStorage.setItem('dbc_checkout_payment_v1',${JSON.stringify(JSON.stringify(binding))})`);
    await browser.cmd('Page.navigate', {url});
    const link = `a[href="${statusPath}"]`;
    await until(`!!document.querySelector(${JSON.stringify(link)})`, 'Returning to basket exposes existing payment status');
    await browser.cmd('Emulation.setDeviceMetricsOverride', {width:320,height:844,deviceScaleFactor:1,mobile:true});
    const mobileLink = `[data-testid="mobile-checkout-dock"] ${link}`;
    await until(`!!document.querySelector(${JSON.stringify(mobileLink)})?.getClientRects().length`, 'Mobile basket dock exposes the payment status');
    const screenshot = await browser.cmd('Page.captureScreenshot', {format:'png'});
    fs.writeFileSync(path.join(output,'basket-existing-payment-320.png'), Buffer.from(screenshot.data,'base64'));
    await browser.cmd('Page.navigate', {url:url.replace('/basket-page?', '/cart?')});
    await until(`!!document.querySelector(${JSON.stringify(link)})?.getClientRects().length`, 'The open basket drawer exposes the same payment status');
    const drawerScreenshot = await browser.cmd('Page.captureScreenshot', {format:'png'});
    fs.writeFileSync(path.join(output,'drawer-existing-payment-320.png'), Buffer.from(drawerScreenshot.data,'base64'));
    await browser.evaluate(`window.fixtureRealNow=Date.now;const expiredAt=Date.now()+86400001;Date.now=()=>expiredAt;document.dispatchEvent(new Event('visibilitychange'))`);
    await until(`!document.querySelector(${JSON.stringify(link)})`, 'A long-suspended drawer drops an expired browser payment reference on wake');
    await browser.evaluate(`Date.now=window.fixtureRealNow;document.dispatchEvent(new Event('visibilitychange'))`);
    await until(`!!document.querySelector(${JSON.stringify(link)})`, 'The same basket still resolves a valid payment reference');
    await browser.evaluate(`sessionStorage.removeItem('dbc_checkout_payment_v1');window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))`);
    await until(`!document.querySelector(${JSON.stringify(link)}) && document.body.innerText.includes('Proceed to Checkout')`, 'After expiry the drawer returns to its normal action');
    await browser.cmd('Page.navigate', {url});
    await until(`!document.querySelector(${JSON.stringify(link)}) && document.body?.innerText.includes('Secure checkout')`, 'After expiry the basket restores its normal checkout action');
    const checkoutUrl = url.replace('/basket-page?', '/checkout?');
    await browser.cmd('Page.navigate', {url:checkoutUrl});
    await until(`!!document.querySelector('[data-testid="checkout-summary"]')`, 'Checkout is ready');
    const checkoutItems = await browser.evaluate('window.__cartLines');
    const expiring = {sessionId:binding.sessionId,basket:checkoutPaymentFingerprint(checkoutItems,null,null,'guest'),savedAt:Date.now()-86400000+2000};
    await browser.evaluate(`sessionStorage.setItem('dbc_checkout_payment_v1',${JSON.stringify(JSON.stringify(expiring))}); window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}))`);
    const checkoutLink = `[data-testid="checkout-existing-payment"] ${link}`;
    await until(`!!document.querySelector(${JSON.stringify(checkoutLink)})`, 'Checkout shows the bound payment before its local reference expires');
    await until(`!document.querySelector(${JSON.stringify(checkoutLink)})`, 'Checkout refreshes the expired local reference without a navigation or visibility change');
    assert.equal(await browser.evaluate(`window.__actions.some(action=>action.ref==='checkout.start')`),false);
    console.log('PASS basket payment status recovery and expiry.');
    return;
  }
  if (process.env.DBC_REPLACEMENT_DELIVERY_REVIEW_ONLY === '1') {
    await browser.cmd('Emulation.setDeviceMetricsOverride', {width:390,height:860,deviceScaleFactor:1,mobile:true});
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?scenario=tomorrow&account=existing&owned-photo&unavailable`});
    await until(`document.querySelector('[data-testid="checkout-step-continue-01"]')?.disabled===false`,'Details are ready');
    await browser.evaluate(`(() => {
      const normalAction=window.__action;
      window.__action=ref=>ref==='delivery.quote'
        ?async()=>({ok:false,reason:'The original kit cannot be quoted'})
        :ref==='delivery.quoteReplacement'
          ?async args=>{window.replacementFareInput=args;return normalAction('delivery.quote')({...args,groups:args.items.map(item=>({start:item.start,end:item.end,listingIds:[item.listingId]}))})}
          :normalAction(ref);
      document.querySelector('[data-testid="checkout-step-continue-01"]').click();
    })()`);
    await until(`!!document.querySelector('[data-testid="fulfilment-delivery"]')?.getClientRects().length`,'Fulfilment is visible');
    await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').click()`);
    await until(`!!document.getElementById('co-delivery-address') && !!document.querySelector('[data-testid="replacement-group"]')`,'Delivery address and replacement panel are shown');
    await browser.evaluate(`(() => {
      const address=document.getElementById('co-delivery-address');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(address,'SW1A 1AA');
      address.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await until(`!document.querySelector('[data-testid="fixture-review-kit"]')`,'An incomplete delivery address cannot open the kit review');
    await browser.evaluate(`(() => {
      const address=document.getElementById('co-delivery-address');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(address,'123 Fixture Street, London SW1A 1AA');
      address.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await until(`!!document.querySelector('[data-testid="fixture-review-kit"]')`,'Kit review is available without the original delivery fare');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').disabled`),true,'The original delivery step remains incomplete');
    await browser.evaluate(`(() => {const button=document.querySelector('[data-testid="fixture-review-kit"]');button.focus();button.click()})()`);
    await until(`document.activeElement?.id==='checkout-kit-change-quote' && document.activeElement.innerText.includes('Review your kit change')`,'Focus moves to the rendered quote review');
    await until(`window.replacementFareInput?.items[0]?.componentReplacementOptionId==='fixture-option'`,'Delivery is requoted using the selected component');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`),false,'The new fare requires fresh consent');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Opening a review never authorizes payment');
    await browser.evaluate(`[...document.querySelectorAll('#checkout-kit-change-quote button')].find(button=>button.textContent==='Decline').click()`);
    await until(`!document.getElementById('checkout-kit-change-quote')&&document.activeElement?.dataset.testid==='fixture-review-kit'`,'Declining returns focus to the same replacement suggestion');
    await browser.evaluate(`window.__recoverOriginalStock=true;document.querySelector('[data-testid="fixture-original-stock-recovered"]').click()`);
    await until(`window.__originalStockRechecks===1&&!document.querySelector('[data-testid="replacement-group"]')`,'The checkout rechecks the full basket exactly once and clears the stale replacement panel after the original stock recovers');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Stock recovery does not authorise payment');
    console.log('PASS delivery kit-change review opens and receives focus before the original kit can obtain a fare, while payment stays blocked.');
    return;
  }
  if (process.env.DBC_DELIVERY_PAUSE_ONLY === '1') {
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo`});
    await until(`document.querySelector('[data-testid="checkout-step-continue-01"]')?.disabled===false`,'Details are ready');
    const setPostcode=`value=>{const el=document.querySelector('#co-billing-postcode');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}))}`;
    await browser.evaluate(`(()=>{const original=window.__action;window.__action=ref=>ref==='delivery.quote'?async args=>{window.__deliveryCalls=(window.__deliveryCalls??0)+1;await new Promise(resolve=>window.__releaseDeliveryQuote=resolve);return original(ref)(args)}:original(ref);document.querySelector('[data-testid="checkout-step-continue-01"]').click()})()`);
    await until(`typeof window.__releaseDeliveryQuote==='function'`,'Delivery estimate is in flight');
    await browser.evaluate(`window.__checkoutPaused=true;(${setPostcode})('SW1A 2AA')`);
    await until(`!!document.querySelector('[data-testid="checkout-paused-notice"]')`,'Checkout reflects the pause');
    await browser.evaluate(`window.__releaseDeliveryQuote()`);
    await wait(450);
    assert.equal(await browser.evaluate(`window.__deliveryCalls`),1,'Paused checkout cannot start another estimate');
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`),false,'A paused checkout cannot present an offer');
    await browser.evaluate(`window.__checkoutPaused=false;(${setPostcode})('SW1A 1AA')`);
    await until(`window.__deliveryCalls===2`,'Resumed checkout requests a fresh estimate');
    await browser.evaluate(`window.__releaseDeliveryQuote()`);
    await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£6.00')`,'Both delivery options are available again');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').getAttribute('aria-pressed')`),'true');
    await browser.evaluate(`window.realDeliveryTimeout=window.setTimeout;window.setTimeout=(fn,ms,...args)=>window.realDeliveryTimeout(fn,ms===20000?140:ms,...args);(${setPostcode})('SW1A 2AA')`);
    await until(`window.__deliveryCalls===3&&document.body.innerText.includes('We couldn’t check delivery prices. Please try again.')`,'A hung delivery estimate restores retry');
    await browser.evaluate(`window.setTimeout=window.realDeliveryTimeout;window.oldDeliveryRelease=window.__releaseDeliveryQuote;[...document.querySelectorAll('button')].find(button=>button.textContent==='Try again'&&button.parentElement.textContent.includes('delivery prices')).click()`);
    await until(`window.__deliveryCalls===4`,'Retry issues a new quote for the same postcode');
    await browser.evaluate(`window.oldDeliveryRelease();window.__releaseDeliveryQuote()`);
    await until(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'Late result does not prevent the new delivery offer');
    console.log('PASS checkout delivery pause: no estimates while paused; fresh optional fare after resume.');
    return;
  }
  if (process.env.DBC_DELIVERY_MEMBER_RECOVERY_ONLY === '1') {
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo&benefit=1`});
    const preview=`document.querySelector('[data-testid="checkout-details-delivery-preview"]')`;
    const retry=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry member prices')`;
    await until(`${preview}?.innerText.includes('£4.00')`,'Initial member prices load');
    await browser.evaluate(`(()=>{
      const previous=window.__action;window.__memberAttempt=0;window.__realTimeout=window.setTimeout;
      window.setTimeout=(fn,ms,...args)=>window.__realTimeout(fn,ms===20000?150:ms,...args);
      window.__action=ref=>async args=>{
        if(ref==='checkout.deliveryBenefitPreview'){
          window.__memberAttempt++;
          if(window.__memberAttempt===1)throw Error('Fixture member pricing failure');
          if(window.__memberAttempt===2)return new Promise(resolve=>window.__releaseOldMember=resolve);
        }
        return previous(ref)(args);
      };
      const input=document.getElementById('co-billing-postcode');
      const address=document.getElementById('co-billing-address');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(address,'1 Fixture Street, London SW1A 2AA');
      address.dispatchEvent(new Event('input',{bubbles:true}));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'SW1A 2AA');
      input.dispatchEvent(new Event('input',{bubbles:true}));
    })()`);
    await until(`!!(${retry})`,'A failed member preview has an actionable retry');
    assert.match(await browser.evaluate(`${preview}.innerText`),/before savings/);
    assert.deepEqual(await browser.evaluate(`[...${preview}.querySelectorAll('dd')].map(n=>n.firstChild.textContent)`),['£6.00','£12.00']);
    await browser.evaluate(`(${retry}).click()`);
    await until(`window.__memberAttempt===2&&!!(${retry})`,'A hung member preview times out and can be retried');
    await browser.evaluate(`(${retry}).click()`);
    await until(`${preview}?.innerText.includes('£5.00')`,'Retry restores personalised prices');
    await browser.evaluate(`window.__releaseOldMember({oneWay:99,roundTrip:198});window.setTimeout=window.__realTimeout`);
    await wait(250);
    assert.deepEqual(await browser.evaluate(`[...${preview}.querySelectorAll('dd')].map(n=>n.firstChild.textContent)`),['£5.00','£10.00'],'An expired member response cannot overwrite the recovered prices');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await until(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'Fulfilment retains the personalised offer');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').getAttribute('aria-pressed')`),'true');
    console.log('PASS checkout member delivery recovery: failures, timeout, retry, stale result and unselected fulfilment.');
    return;
  }
  if (process.env.DBC_DELIVERY_DETAILS_PREVIEW_ONLY === '1') {
    for (const width of [320, 390, 768, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:width===1440?1058:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?scenario=tomorrow&account=existing&owned-photo`});
      const preview = `document.querySelector('[data-testid="checkout-details-delivery-preview"]')`;
      if (width === 320) {
        await until(`!!${preview}`,'Initial delivery estimate is ready');
        await browser.evaluate(`(() => {
          const original = window.__action;
          let failOnce = true;
          window.__action = ref => async args => {
            if (ref === 'delivery.quote' && failOnce) { failOnce = false; throw Error('Fixture delivery outage'); }
            return original(ref)(args);
          };
          const postcode = document.getElementById('co-billing-postcode');
          const address = document.getElementById('co-billing-address');
          const prototype = address.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(prototype,'value').set.call(address,'1 Fixture Street, London');
          address.dispatchEvent(new Event('input',{bubbles:true}));
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(postcode,'SW1A 0AA');
          postcode.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
        const retry = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry estimate')`;
        await until(`!!(${retry})`,'Details offers a retry after a delivery price failure');
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]')?.disabled`),false);
        await browser.evaluate(`(${retry}).click()`);
      }
      await until(`!!${preview}`,'Both delivery estimates are available while Details is open');
      assert.deepEqual(await browser.evaluate(`[...${preview}.querySelectorAll('dd')].map(node=>node.firstChild.textContent)`),['£6.00','£12.00']);
      assert.deepEqual(await browser.evaluate(`[...${preview}.querySelectorAll('button')].map(button=>[button.dataset.testid,button.getAttribute('aria-pressed')])`),[['checkout-details-delivery-one_way','false'],['checkout-details-delivery-round_trip','false']],'The optional choices start unselected');
      const optionLayout = await browser.evaluate(`(()=>{const panel=${preview},rows=[...panel.querySelectorAll('dl > div')],boxes=rows.map(row=>row.getBoundingClientRect());return {width:panel.clientWidth,icons:rows.every(row=>!!row.querySelector('dt svg')),touch:rows.every(row=>row.querySelector('button').getBoundingClientRect().height>=44),sameRow:Math.abs(boxes[0].top-boxes[1].top)<2,overflow:panel.scrollWidth>panel.clientWidth+1}})()`);
      assert(optionLayout.icons && optionLayout.touch && !optionLayout.overflow, `Delivery option glyphs and hit areas fit at ${width}px`);
      assert.equal(optionLayout.sameRow, optionLayout.width >= 420, `Delivery options adapt to their panel at ${width}px`);
      assert.equal(await browser.evaluate(`document.documentElement.scrollWidth<=document.documentElement.clientWidth`),true);
      await browser.evaluate(`${preview}.scrollIntoView({block:'center',behavior:'instant'})`);
      fs.writeFileSync(path.join(output,`checkout-details-delivery-preview-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      if (width === 1440) {
        await browser.evaluate(`document.querySelector('[data-testid="checkout-details-delivery-one_way"]').click()`);
        await until(`document.querySelector('[data-testid="delivery-legs-one_way"]')?.getAttribute('aria-pressed')==='true'`,'Explicitly choosing the one-way estimate opens fulfilment with that option');
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]')?.getAttribute('aria-pressed')`),'true');
        await browser.evaluate(`document.querySelector('[data-testid="checkout-step-back-02"]').click()`);
        await until(`document.querySelector('[data-testid="checkout-details-delivery-one_way"]')?.getAttribute('aria-pressed')==='true'`,'The selected option remains clear on returning to Details');
        continue;
      }
      await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
      await until(`document.querySelector('[data-testid="fulfilment-pickup"]')?.getAttribute('aria-pressed')==='true'`,'Collection is still selected');
      assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`),true);
      if (width === 390) {
        await browser.evaluate(`(() => {
          const original = window.__action;
          window.__action = ref => ref === 'delivery.quote' ? async args => {
            const result = await original(ref)(args);
            return args.postcode.replaceAll(' ', '').toUpperCase() === 'EC1A1BB' ? {
              ...result, fee: args.deliveryLegs === 'one_way' ? 14 : 28, groups: result.groups.map(group => ({...group, fee: args.deliveryLegs === 'one_way' ? 14 : 28, oneWayFee: 14, roundTripFee: 28}))
            } : result;
          } : original(ref);
          document.querySelector('[data-testid="fulfilment-delivery"]').click();
        })()`);
        await until(`!!document.getElementById('co-change-delivery-postcode')`,'Shipping postcode can be edited');
        await browser.evaluate(`(() => {
          document.getElementById('co-change-delivery-postcode').click();
        })()`);
        await until(`!!document.getElementById('co-delivery-postcode')`,'Shipping postcode editor opens');
        await browser.evaluate(`(() => {
          const postcode = document.getElementById('co-delivery-postcode');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(postcode,'EC1A 1BB');
          postcode.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
        await until(`document.querySelector('[data-testid="delivery-legs-round_trip"]')?.innerText.includes('£28.00')`,'Shipping postcode has a distinct fare');
        await browser.evaluate(`(() => {
          const field = document.getElementById('co-delivery-address');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, '1 Fixture Street, London EC1A 1BB');
          field.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
        const terms = `document.querySelector('[data-testid="checkout-delivery-terms"]')`;
        await until(`${terms}?.disabled === false`,'The separate shipping quote allows delivery terms to be accepted');
        await browser.evaluate(`${terms}.click();window.__billingComparisonStart=window.__actions.length;document.querySelector('[data-testid="checkout-step-back-02"]').click()`);
        await until(`${preview}?.textContent.includes('£12.00')`,'Details estimates the billing postcode while delivery remains selected');
        assert.deepEqual(await browser.evaluate(`[...(${preview}).querySelectorAll('dd')].map(node=>node.firstChild.textContent)`),['£6.00','£12.00']);
        assert.match(await browser.evaluate(`${preview}.textContent`),/SW1A 1AA/);
        assert.equal(await browser.evaluate(`window.__actions.slice(window.__billingComparisonStart).some(action=>action.ref==='checkout.priceQuote'&&action.args.fulfilment==='delivery'&&action.args.deliveryFee===12)`),false,'The billing estimate never becomes the payable delivery fee');
        await browser.evaluate(`${preview}.scrollIntoView({block:'center',behavior:'instant'});window.scrollBy({top:-90,behavior:'instant'})`);
        fs.writeFileSync(path.join(output,'checkout-billing-preview-with-delivery-390.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
        await until(`document.querySelector('[data-testid="delivery-legs-round_trip"]')?.innerText.includes('£28.00')`,'Fulfilment restores the shipping quote after comparing billing estimates');
        assert.equal(await browser.evaluate(`${terms}.checked`),true,'Comparing billing estimates does not revoke valid terms for the unchanged shipping route');
        await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').click()`);
        await until(`document.querySelector('[data-testid="checkout-delivery-preview-round_trip"]')?.innerText.includes('£28.00')`,'Optional Fulfilment fare still reflects the chosen shipping postcode');
        await browser.evaluate(`document.querySelector('[data-testid="checkout-step-back-02"]').click()`);
        await until(`${preview}?.textContent.includes('£12.00')`,'Details estimates use the billing postcode after returning from Fulfilment');
        assert.deepEqual(await browser.evaluate(`[...(${preview}).querySelectorAll('dd')].map(node=>node.firstChild.textContent)`),['£6.00','£12.00']);
        assert.match(await browser.evaluate(`${preview}.textContent`),/SW1A 1AA/);
        await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
        await until(`document.querySelector('[data-testid="checkout-delivery-preview-round_trip"]')?.innerText.includes('£28.00')`,'Returning to Fulfilment restores the distinct shipping fare');
        assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]').innerText`),/Delivery to EC1A 1BB/);
        assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').getAttribute('aria-pressed')`),'true');
      }
      const fulfilment = await browser.evaluate(`(() => {
        const cards = ['pickup','delivery'].map(kind => document.querySelector('[data-testid="fulfilment-'+kind+'"]'));
        const [pickup, delivery] = cards.map(card => card.getBoundingClientRect());
        const estimates = ['one_way','round_trip'].map(leg => document.querySelector('[data-testid="checkout-delivery-preview-'+leg+'"]'));
        const [one, both] = estimates.map(estimate => estimate.getBoundingClientRect());
        return { stacked: delivery.top >= pickup.bottom && Math.abs(pickup.left-delivery.left)<1,
          compact: pickup.height <= 65 && delivery.height <= 65,
          estimatesStacked: both.top >= one.bottom - 1 && Math.abs(one.left-both.left)<1,
          fits: [...cards,...estimates].every(card => card.clientWidth >= card.scrollWidth - 1) };
      })()`);
      assert.equal(fulfilment.fits,true,`Fulfilment choices stay legible at ${width}px`);
      assert(fulfilment.stacked&&fulfilment.estimatesStacked,`Pickup, Delivery and optional route estimates stack at ${width}px: ${JSON.stringify(fulfilment)}`);
      if(width>=1024) assert(fulfilment.compact,`Desktop pickup and delivery rows retain the compact reference proportions: ${JSON.stringify(fulfilment)}`);
      if (width===1440 || width===390) {
        await until(`document.querySelector('[data-testid="checkout-calculation"]')?.dataset.quoteCurrent === 'true'`,'The reference-height capture has a signed rental quote');
        assert(await browser.evaluate(`document.body.innerText.includes('1 rental day · Each started 24 hours')`), 'The same-day 10:00–12:00 schedule is described as one rental day');
        await until(`Number(getComputedStyle(document.querySelector('[data-testid="checkout-step-heading-02"]').closest('section')).opacity) > .99`,'The Fulfilment panel has finished its entrance');
        await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]').scrollIntoView({block:'center',behavior:'instant'})`);
        await until(`(()=>{const panel=document.querySelector('[data-testid="checkout-step-heading-02"]')?.closest('section'),preview=document.querySelector('[data-testid="checkout-delivery-auto-preview"]');if(!panel||!preview||panel.hidden)return false;const rect=preview.getBoundingClientRect(),style=getComputedStyle(panel);return Number(style.opacity)>.99&&style.visibility==='visible'&&rect.width>0&&rect.height>0&&rect.left<innerWidth&&rect.right>0&&rect.top<innerHeight&&rect.bottom>0})()`, `The ${width}px delivery preview is settled and in view`);
        fs.writeFileSync(path.join(output,`checkout-settled-delivery-preview-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await browser.evaluate('window.scrollTo(0,0)');
        fs.writeFileSync(path.join(output,`checkout-fulfilment-reference-height-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-preview-one_way"]').click()`);
        await until(`document.querySelector('[data-testid="delivery-legs-one_way"]')?.getAttribute('aria-pressed')==='true'`,'An optional one-way estimate selects exactly that route');
        assert.equal(await browser.evaluate(`document.activeElement?.id`),'co-delivery-legs-one_way','The optional estimate hands keyboard focus to the selected route');
        await until(`document.querySelector('[data-testid="delivery-legs-one_way"] strong')?.textContent === '${width===390?'£14.00':'£6.00'}'`,'The accepted route re-quotes at the selected delivery postcode');
        const order=await browser.evaluate(`(()=>{
          const postcode=document.querySelector('[data-testid="checkout-delivery-postcode-source"],[data-testid="checkout-delivery-postcode-editor"]');
          const legs=document.querySelector('[role="group"][aria-label="Delivery option"]');
          const address=document.getElementById('co-delivery-address');
          return !!(postcode.compareDocumentPosition(legs)&Node.DOCUMENT_POSITION_FOLLOWING)&&!!(legs.compareDocumentPosition(address)&Node.DOCUMENT_POSITION_FOLLOWING);
        })()`);
        assert(order,'Renter can review the postcode, then delivery leg options, then the delivery address');
        await browser.evaluate(`(() => {
          const field = document.getElementById('co-delivery-address');
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, '1 Fixture Street, London ${width===390?'EC1A 1BB':'SW1A 1AA'}');
          field.dispatchEvent(new Event('input',{bubbles:true}));
        })()`);
        try {
          await until(`document.querySelector('[data-testid="checkout-delivery-quote"]')?.dataset.legs === 'one_way' && document.querySelector('[data-testid="checkout-calculation"]')?.dataset.quoteCurrent === 'true'`,'The selected route has a current courier estimate and signed rental quote');
        } catch (error) {
          const status = await browser.evaluate(`(() => ({
            alerts: [...document.querySelectorAll('[role="alert"]')].map(node=>node.innerText),
            summary: document.querySelector('[data-testid="checkout-calculation"]')?.innerText,
            quoteInput: window.__actions.filter(action=>action.ref==='checkout.priceQuote').at(-1)?.args
          }))()`);
          throw Error(`${error.message}: ${JSON.stringify(status)}`);
        }
        await until(`[...document.querySelectorAll('select option')].some(option=>option.value.includes('1 Fixture Street'))`,'The synthetic address catalogue is ready');
        await browser.evaluate('window.scrollTo(0,0)');
        fs.writeFileSync(path.join(output,`checkout-fulfilment-delivery-selected-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      }
    }
    console.log('PASS Details previews both delivery fares without selecting delivery at 320, 390, 768 and 1440px.');
    return;
  }
  if (process.env.DBC_DELIVERY_POSTCODE_KEYBOARD_ONLY === '1') {
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?scenario=tomorrow&account=existing&owned-photo`});
    const begin = `document.querySelector('[data-testid="checkout-step-continue-01"]')`;
    await until(`${begin}?.disabled===false`,'Details are ready');
    await browser.evaluate(`(() => {
      const previous=window.fetch.bind(window);
      window.postcodeRequests=[];
      window.fetch=(url,options)=>{
        if(!String(url).startsWith('https://api.postcodes.io/postcodes?')) return previous(url,options);
        window.postcodeRequests.push(new URL(url).searchParams.get('q'));
        if(window.postcodeRequests.length===1) return Promise.resolve(new Response('',{status:503}));
        return Promise.resolve(new Response(JSON.stringify({result:['sw1a1aa','SW1A 1AA','Invalid value','SW1A 0AA','SW1A 2AA','SW1A 3AA','SW1A 4AA','SW1A 5AA'].map(postcode=>({postcode}))})));
      };
      ${begin}.click();
    })()`);
    await until(`!!document.querySelector('[data-testid="fulfilment-delivery"]')`,'Fulfilment options are visible');
    await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').click()`);
    await until(`!!document.getElementById('co-change-delivery-postcode')`,'Delivery postcode can be edited');
    await browser.evaluate(`document.getElementById('co-change-delivery-postcode').click()`);
    await until(`!!document.getElementById('co-delivery-postcode')`,'Delivery postcode editor opens');
    const fillPostcode = value => browser.evaluate(`(() => {
      const input=document.getElementById('co-delivery-postcode');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(value)});
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.scrollIntoView({block:'center',behavior:'instant'});
      input.focus({preventScroll:true});
    })()`);
    await fillPostcode('99 High St');
    await wait(450);
    assert.deepEqual(await browser.evaluate('window.postcodeRequests'), [], 'Pasted address text never goes to the postcode service');
    await fillPostcode('sw1a');
    const retryPostcode = `[...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='Retry postcode suggestions')`;
    await until(`!!(${retryPostcode})`,'An unavailable suggestion service offers a retry');
    await browser.evaluate(`(${retryPostcode}).focus()`);
    await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32,nativeVirtualKeyCode:32});
    await browser.cmd('Input.dispatchKeyEvent',{type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32,nativeVirtualKeyCode:32});
    await until(`window.postcodeRequests.length===2`, 'Retry reads the same edited postcode twice');
    await until(`document.querySelectorAll('#co-delivery-postcode-options [role="option"]').length===6`,'The postcode combobox shows six normalized and unique suggestions');
    assert.deepEqual(await browser.evaluate('window.postcodeRequests'), ['SW1A','SW1A']);
    assert.equal(await browser.evaluate(`document.activeElement?.id`),'co-delivery-postcode','Retry keeps the original query and returns focus to the combobox');
    const activeOption = `(() => {
      const input=document.getElementById('co-delivery-postcode'), list=document.getElementById('co-delivery-postcode-options');
      const active=document.getElementById(input.getAttribute('aria-activedescendant'));
      const option=active?.getBoundingClientRect(), viewport=list?.getBoundingClientRect();
      return {id:active?.id, fits:!!option&&option.top>=viewport.top&&option.bottom<=viewport.bottom, focused:document.activeElement===input};
    })()`;
    await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowUp',code:'ArrowUp'});
    await until(`${activeOption}.id==='co-delivery-postcode-option-5'`,'Arrow up selects the last postcode');
    assert.deepEqual(await browser.evaluate(activeOption),{id:'co-delivery-postcode-option-5',fits:true,focused:true},'The keyboard-selected postcode scrolls into view while focus stays on the input');
    await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown'});
    await until(`${activeOption}.id==='co-delivery-postcode-option-0'`,'Arrow down wraps to the first postcode');
    assert.deepEqual(await browser.evaluate(activeOption),{id:'co-delivery-postcode-option-0',fits:true,focused:true});
    await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter'});
    assert.equal(await browser.evaluate(`document.getElementById('co-delivery-postcode').value`),'SW1A 1AA');
    console.log('PASS delivery postcode keyboard focus keeps the active option visible in both directions.');
    return;
  }
  if (process.env.DBC_DELIVERY_TIMED_RECOVERY_ONLY === '1') {
    for (const width of [320, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', {width, height: 900, deviceScaleFactor: 1, mobile: width < 600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?scenario=tomorrow&account=existing&owned-photo&timed-delivery`});
      const begin = `document.querySelector('[data-testid="checkout-step-continue-01"]')`;
      await until(`${begin}?.disabled===false`,'Details are ready');
      await browser.evaluate(`(() => {
        const previous = window.__action;
        window.__timedQuoteCalls=0;
        window.__action = ref => ref === 'delivery.quote' ? async args => {
          window.__timedQuoteCalls++;
          if (window.__failOptionalDeliveryPreview) throw new Error('Temporary courier outage');
          if (window.__holdOneWayDelivery && args.deliveryLegs === 'one_way') {
            await new Promise(resolve => { window.__releaseOneWayDelivery = resolve; });
          }
          const quote=await previous(ref)(args);
          return {...quote,pricingVersion:window.__timedQuoteRecovered?'timed-trips-v1':undefined};
        } : previous(ref);
        ${begin}.click();
      })()`);
      await until(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'Pickup shows the optional delivery estimate before it is selected');
      const previewCalls = await browser.evaluate('window.__timedQuoteCalls');
      await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').click()`);
      const retry = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Try again'&&button.closest('[data-testid="checkout-delivery-quote-recovery"]'))`;
      await until(`!!(${retry})`,'An estimate for scheduled items fails closed with a visible way to refresh the timed fare');
      assert.equal(await browser.evaluate('window.__timedQuoteCalls'),previewCalls+1,'Selecting delivery replaces the cached pickup estimate with a new courier read');
      const positions=await browser.evaluate(`(() => {
        const one=document.querySelector('[data-testid="delivery-legs-one_way"]').getBoundingClientRect();
        const both=document.querySelector('[data-testid="delivery-legs-round_trip"]').getBoundingClientRect();
        return { stacked: both.top>=one.bottom, paired: Math.abs(both.top-one.top)<1 && both.left>=one.right };
      })()`);
      assert.deepEqual(positions,{stacked:true,paired:false},`Delivery choices stay readable in the summary column at ${width}px`);
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').disabled`),true);
      assert.match(await browser.evaluate(`document.querySelector('#co-delivery-address-help')?.textContent`),/matches the selected delivery postcode/);
      assert.equal(await browser.evaluate(`(() => {
        const button = (${retry});
        const box = button.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
      })()`),true,`Delivery recovery fits at ${width}px`);
      await browser.evaluate(`(${retry}).scrollIntoView({block:'center',behavior:'instant'})`);
      const stalledDelivery = await browser.cmd('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(path.join(output,`delivery-timed-recovery-${width}.png`),Buffer.from(stalledDelivery.data,'base64'));
      await browser.evaluate(`window.__timedQuoteRecovered=true;(${retry}).click()`);
      await until(`!document.querySelector('[data-testid="checkout-delivery-terms"]').disabled`,'A verified timed fare restores delivery terms');
      await browser.evaluate(`(() => {
        window.__holdOneWayDelivery=true;
        document.querySelector('[data-testid="delivery-legs-one_way"]').click();
      })()`);
      await until('!!window.__releaseOneWayDelivery','The one-way quote is still in flight');
      await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-round_trip"]').click()`);
      await until(`document.querySelector('[data-testid="checkout-delivery-quote"]')?.dataset.legs==='round_trip'`,'Round-trip pricing returns before the old one-way quote');
      await browser.evaluate('window.__holdOneWayDelivery=false;window.__releaseOneWayDelivery()');
      const currentDelivery = `document.querySelector('[data-testid="checkout-delivery-quote"]')?.dataset.legs`;
      assert.equal(await browser.evaluate(currentDelivery), 'round_trip', 'The late one-way result cannot replace the selected quote');
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`),false,'Changing legs requires fresh delivery consent');

      await browser.evaluate(`(() => {
        window.__failOptionalDeliveryPreview=true;
        document.querySelector('[data-testid="fulfilment-pickup"]').click();
      })()`);
      await until(`!!document.querySelector('[data-testid="checkout-delivery-preview-one_way"]')`,'Pickup shows the previous valid estimate');
      await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-preview-one_way"]').click()`);
      await until(`!!(${retry})`,'A courier outage can leave a failed quote for the originally selected legs');
      await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').click()`);
      const failedPreviewCalls = await browser.evaluate('window.__timedQuoteCalls');
      await browser.evaluate(`window.__failOptionalDeliveryPreview=false;document.querySelector('[data-testid="fulfilment-delivery"]').click()`);
      await until(`${currentDelivery}==='one_way'`,'Selecting delivery again replaces the failed preview with a fresh quote');
      assert.equal(await browser.evaluate('window.__timedQuoteCalls'),failedPreviewCalls+1);
    }
    console.log('PASS delivery checkout recovers when timing information is missing from a courier quote at 320px and 1440px.');
    return;
  }
  if (process.env.DBC_BASKET_PAUSE_RETRY_ONLY === '1') {
    for (const [pathname,width] of [['/basket-page',390],['/cart',1280]]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}${pathname}?quote-gate-paused&scenario=tomorrow`});
      const retry=`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry checkout status')`;
      await until(`!!(${retry})`,'The basket shows the authoritative pause');
      await browser.evaluate(`window.__fixtureGateReopened=true;(${retry}).click()`);
      await until(`!!window.__releaseFixtureGate && document.querySelector('[data-testid="checkout-paused-notice"]')?.innerText.includes('Rechecking') && !(${retry})`,'The retry stays in progress without a second retry control');
      await browser.evaluate(`window.__releaseFixtureGate()`);
      await until(`!!(${retry})`,'The same pause becomes retryable after a lost response');
      await browser.evaluate(`window.__fixtureGateHealthy=true;window.__releaseFixtureGate=null;(${retry}).click()`);
      await until(`!!window.__releaseFixtureGate`,'The basket requests a fresh quote');
      await browser.evaluate(`window.__releaseFixtureGate()`);
      await until(`!document.querySelector('[data-testid="checkout-paused-notice"]') && document.body.innerText.includes('£100.00')`,'A successful quote restores the basket estimate');
    }
    console.log('PASS page and drawer keep the last basket pause through an ambiguous response and restore a current quote.');
    return;
  }
  if (process.env.DBC_BASKET_PRICE_RETRY_ONLY === '1') {
    for (const [pathname, width] of [['/basket-page', 320], ['/cart', 390], ['/basket-page', 1440]]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}${pathname}?quote-hung&scenario=tomorrow`});
      await until(`[...document.querySelectorAll('button')].some(el=>el.textContent==='Retry basket price')`, 'Failed basket quote exposes a retry');
      assert.equal(await browser.evaluate(`document.body.innerText.includes('fixture-id')`), false, 'The backend request ID stays out of the basket');
      await browser.evaluate(`window.__releaseExpiredPrice()`);
      assert.equal(await browser.evaluate(`document.body.innerText.includes('9,999')`),false,'A late quotation cannot replace the retry state');
      await browser.evaluate(`[...document.querySelectorAll('button')].find(el=>el.textContent==='Retry basket price').click()`);
      try {
        await until(`window.__quoteTimedOut && window.__actions.filter(call=>call.ref==='checkout.priceQuote').length===1 && document.body.innerText.includes('£100.00') && !document.body.innerText.includes('Price unavailable') && !document.body.innerText.includes('Calculating…') && !document.body.innerText.includes('Retry basket price')`, 'A single retry restores the basket estimate');
      } catch (error) {
        console.error(pathname, width, await browser.evaluate(`({quoteRequests:window.__actions.filter(call=>call.ref==='checkout.priceQuote').length,text:document.body.innerText.slice(-700)})`));
        throw error;
      }
    }
    console.log('PASS basket page and drawer recover a failed price without changing the basket.');
    return;
  }
  if (process.env.DBC_CHECKOUT_PROFILE_READ_ONLY === '1') {
    for (const width of [320, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', {width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/checkout?scenario=tomorrow&account=existing&owned-photo`});
      await until(`!!document.getElementById('co-email')`, 'The actual checkout details load');
      await browser.evaluate(`(()=>{
        const account={token:'fixture-account-token',me:{_id:'fixture-account',email:'renter@example.invalid',name:'Checkout Renter',phone:'+447700900123',address:'London SW1A 1AA',canReuseCheckoutPhoto:true},loading:false};
        window.__accountOverride={token:account.token,me:null,loading:true,profileReadFailed:true,retryProfileRead(){window.__profileRetries=(window.__profileRetries??0)+1;window.__accountOverride=account;window.__setCartFixture([...window.__cartLines]);}};
        window.__setCartFixture([...window.__cartLines]);
      })()`);
      await until(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Retry account')`, 'Checkout offers to retry the unavailable profile');
      assert(await browser.evaluate(`!document.querySelector('[data-testid="checkout-pay-button"]')`), 'Checkout cannot pay while signed-in identity is unresolved');
      assert(await browser.evaluate(`!document.querySelector('#co-email')&&!document.body.innerText.includes('renter@example.invalid')`),'Checkout hides the previous account fields while the signed-in identity is unknown');
      assert.equal(await browser.evaluate(`document.documentElement.scrollWidth`),width,'The profile retry fits the checkout viewport');
      const screenshot=await browser.cmd('Page.captureScreenshot',{format:'png'});
      fs.writeFileSync(path.join(output,`checkout-account-read-recovery-${width}.png`),Buffer.from(screenshot.data,'base64'));
      await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry account').click()`);
      await until(`window.__profileRetries===1&&document.getElementById('co-email')?.value==='renter@example.invalid'`, 'One retry restores the exact renter');
      assert(await browser.evaluate(`window.__cartLines.some(item=>item.title==='Short-notice rental fixture')`), 'Profile recovery keeps the basket');
    }
    console.log('PASS checkout account profile recovery keeps payment disabled until the same renter returns at 320px and 1440px.');
    return;
  }
  if (process.env.DBC_CHECKOUT_QUOTE_GATE_ONLY === '1') {
    await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/checkout?quote-gate-paused`});
    await until(`!!document.getElementById('co-email')`, 'Checkout details are shown');
    await browser.evaluate(`(()=>{const input=document.getElementById('co-email');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'quote-fixture@example.invalid');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    const retry = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry checkout status')`;
    try {
      await until(`!!(${retry})`, 'A paused authoritative quote offers status recovery even when settings say checkout is enabled');
    } catch (error) {
      console.error(await browser.evaluate(`({actions:window.__actions?.map(x=>x.ref),status:document.body.innerText.slice(-1200),notice:document.querySelector('[data-testid="checkout-paused-notice"]')?.innerText})`));
      throw error;
    }
    assert(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`));
    assert(!await browser.evaluate(`document.body.innerText.includes('fixture private status')`));
    await browser.evaluate(`window.__fixtureGateReopened=true;(${retry}).click()`);
    await until(`!!window.__releaseFixtureGate && document.querySelector('[data-testid="checkout-paused-notice"]')?.innerText.includes('Rechecking')`, 'The paused notice stays present until the quote returns');
    assert(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled && !(${retry})`));
    await browser.evaluate(`window.__releaseFixtureGate()`);
    await until(`!!(${retry})`, 'An ambiguous retry still leaves checkout paused and retryable');
    await browser.evaluate(`window.__fixtureGateHealthy=true;window.__releaseFixtureGate=null;(${retry}).click()`);
    await until(`!!window.__releaseFixtureGate`,'The second retry requests the current quote');
    await browser.evaluate(`window.__releaseFixtureGate()`);
    await until(`document.querySelector('[data-testid="checkout-calculation"]')?.dataset.quoteCurrent==='true' && !document.querySelector('[data-testid="checkout-paused-notice"]')`, 'A fresh quote reopens checkout');
    assert.equal(await browser.evaluate(`document.getElementById('co-email').value`),'quote-fixture@example.invalid');
    console.log('PASS checkout retries an authoritative pause and preserves renter details.');
    return;
  }
  if (process.env.DBC_CHECKOUT_QUOTE_TIMEOUT_ONLY === '1') {
    for (const structured of [false, true]) {
      await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}/checkout?quote-timeout${structured ? "&structured" : ""}`});
      await until(`[...document.querySelectorAll('[role="alert"]')].some(el=>el.textContent==='Could not calculate this rental total.')`, 'Failed quotes show recovery copy');
      assert.equal(await browser.evaluate(`document.body.innerText.includes('fixture-id')`), false, 'Request details stay out of checkout');
      assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`), true, 'An unpriced rental cannot proceed to payment');
      await browser.evaluate(`[...document.querySelectorAll('button')].find(el=>el.textContent==='Retry rental price').click()`);
      await until(`document.querySelector('[data-testid="checkout-calculation"]')?.dataset.quoteCurrent==='true'`, 'Retry restores the current quote');
    }
    console.log('PASS checkout quote timeout: renter-facing error, payment gate, and successful retry.');
    return;
  }
  if (process.env.DBC_SUBSCRIBE_VISUAL_ONLY === '1') {
    for (const [pathname, layout] of [['/', 'checkout'], ['/basket-page', 'basket'], ['/cart', 'basket-drawer']]) {
      for (const [tier, width] of ['plus', 'pro', 'studio'].flatMap(tier => [320, 390, 768, 1440].map(width => [tier, width]))) {
        await browser.cmd('Emulation.setDeviceMetricsOverride', {width, height: 980, deviceScaleFactor: 1, mobile: width < 600});
        const pageState = layout === 'checkout' ? '&account=existing&owned-photo' : '';
        await browser.cmd('Page.navigate', {url:`http://127.0.0.1:${server.address().port}${pathname}?scenario=tomorrow&membership-visual=${tier}${pageState}`});
        if (layout === 'checkout') {
          for (const step of ['01', '02']) {
            const button = `document.querySelector('[data-testid="checkout-step-continue-${step}"]')`;
            try {
              await until(`${button}?.disabled === false`, `Checkout step ${step} is ready`);
            } catch (error) {
              const details = await browser.evaluate(`({visible:document.querySelector('main')?.innerText.slice(0,1200), url:location.href})`);
              throw new Error(`${tier} at ${width}px: ${error.message} ${JSON.stringify(details)}`);
            }
            await browser.evaluate(`${button}.click()`);
          }
        }
        await until(`!!document.querySelector('[data-testid="membership-upsell"] input[type="checkbox"]')?.getClientRects().length`, `Subscription card is visible in ${layout}`);
        if (layout === 'checkout') {
          await until(`document.querySelector('[data-testid="checkout-calculation"]')?.dataset.quoteCurrent === 'true'`, 'Checkout displays an authoritative price beside the offer');
        }
        const design = tier === 'plus' ? 'gold' : 'aperture';
        await until(`document.querySelector('[data-testid="membership-upsell"]')?.dataset.membershipDesign === '${design}'`, `Correct design for ${tier} in ${layout}`);
        const benefitLabels = await browser.evaluate(`[...document.querySelectorAll('[data-testid="membership-pitch-benefits"] li')].map(item => item.innerText.trim().replace(/\\s+/g, ' '))`);
        assert.equal(new Set(benefitLabels).size, 4, `Four distinct visible ${tier} benefits in ${layout} at ${width}px`);
        if (tier === 'plus') {
          assert(benefitLabels.includes('£15 Film Fund entry'));
          assert(!benefitLabels.some(label => /Weekend deals/.test(label)));
        } else {
          assert(benefitLabels.includes('Weekend deals · save up to £100'));
          assert(benefitLabels.includes('Film Fund entry included when open'));
          assert(benefitLabels.includes(tier === 'pro' ? '30% off future delivery' : 'One London delivery included monthly'));
        }
        if (design === 'aperture') {
          await until(`document.querySelector('.membership-iris-blade-rotation')?.getAttribute('href') === '/images/membership-cinema-iris.webp'`, 'The higher-tier card displays the approved iris artwork');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-iris-blade-rotation')).animationName`), 'membership-iris-turn', 'The iris blades rotate slowly within their mask');
          assert.ok(await browser.evaluate(`(() => {
            const image = document.querySelector('.membership-iris-blade-rotation');
            const mask = image?.parentElement?.getAttribute('mask');
            const svg = image?.closest('svg');
            return !!svg && !!mask && !!svg.querySelector('mask') &&
              svg.querySelector('mask').id === mask.slice(5, -1) &&
              getComputedStyle(image).transformOrigin !== '0px 0px';
          })()`), 'Blade animation is scoped to the circular mask');
          assert(await browser.evaluate(`(() => {
            const image = new Image();
            image.src = '/images/membership-cinema-iris.webp';
            return image.decode().then(() => image.naturalWidth > 0);
          })()`), 'The approved iris artwork decodes');
        }
        const motionSource = design === 'gold' ? '.membership-orb-trail' : '.membership-iris-glint';
        assert.notEqual(await browser.evaluate(`getComputedStyle(document.querySelector('${motionSource}')).animationName`), 'none');
        const hasOrbParticles = await browser.evaluate(`!!document.querySelector('.membership-orb-particles')`);
        assert.equal(hasOrbParticles, design === 'gold', 'Both basket and checkout use the animated gold artwork');
        if (hasOrbParticles) {
          assert.ok(await browser.evaluate(`(() => {
            const trails = document.querySelector('.membership-gold-elliptic-trails');
            return trails?.getAttribute('aria-hidden') === 'true'
              && getComputedStyle(trails).pointerEvents === 'none'
              && ['::before', '::after'].every(layer =>
                getComputedStyle(trails, layer).animationName === 'membership-gold-elliptic-drift');
          })()`), 'Both gold trails drift behind the savings figure');
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-gold-spill'), layer).animationName === 'membership-gold-spill-drift')`));
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-orb-particles'), layer).animationName === 'membership-orb-crossing')`));
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-orb-spark-orbits'), layer).animationName === 'membership-orb-drift')`));
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-constellation'), '::before').animationName`), 'membership-constellation-twinkle');
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-gold-hero-dust'), layer).animationName === 'membership-gold-dust-pass')`));
          assert.notEqual(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-particles')).animationName`), 'none');
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-gold-near-field'), layer).animationName === 'membership-gold-spray')`));
          assert.ok(await browser.evaluate(`(() => {
            const embers = document.querySelector('.membership-gold-near-field');
            const motion = embers?.getAnimations().find(animation => animation.animationName === 'membership-gold-near-drift');
            if (!motion || embers.getAttribute('aria-hidden') !== 'true' || getComputedStyle(embers).pointerEvents !== 'none') return false;
            motion.pause();
            motion.currentTime = 0;
            const start = getComputedStyle(embers).transform;
            motion.currentTime = 7000;
            const end = getComputedStyle(embers).transform;
            motion.play();
            return start !== end;
          })()`), 'Gold foreground embers drift without intercepting checkout controls');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-corona'), '::before').animationName`), 'membership-corona-breathe');
          assert.notEqual(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-embers')).animationName`), 'none');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-diffraction')).animationName`), 'membership-orb-turn');
          assert.ok(await browser.evaluate(`['.membership-orb-halo', '.membership-orb-lens-scatter', '.membership-orb-caustics', '.membership-orb-flare', '.membership-orb-ribbons', '.membership-gold-dust', '.membership-gold-streaks', '.membership-gold-bokeh', '.membership-gold-particle-wake', '.membership-gold-starfield', '.membership-orb-comets', '.membership-orb-sparkstream'].every(selector =>
            getComputedStyle(document.querySelector(selector)).animationName !== 'none')`));
          assert.ok(await browser.evaluate(`document.querySelectorAll('.membership-orb-particles i').length >= 60`));
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-spark-fan'), '::before').animationName`), 'membership-spark-fan-breathe');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-filaments'), '::before').animationName`), 'membership-orb-filament');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-foreground')).animationName`), 'membership-orb-foreground');
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-orb-foreground'), layer).animationName === 'membership-orb-dust-arc')`));
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-star-glints'), '::before').animationName`), 'membership-orb-glint');
          assert.deepEqual(await browser.evaluate(`['::before','::after'].map(pseudo =>
            getComputedStyle(document.querySelector('.membership-orb-comet-tracks'), pseudo).animationName)`),
          ['membership-orb-comet-pass', 'membership-orb-comet-return']);
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-satellite')).animationName`), 'membership-orb-turn');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-particles i:last-child')).animationName`), 'membership-gold-mote');
          assert.ok(await browser.evaluate(`document.querySelectorAll('.membership-orb-ejecta > span').length >= 20`));
          assert.ok(await browser.evaluate(`[...document.querySelectorAll('.membership-orb-ejecta > span')]
            .some(ember => getComputedStyle(ember, '::before').animationName === 'membership-ember-eject')`));
          assert.notEqual(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-gold-atmosphere'), '::before').animationName`), 'none');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-gold-light-trails'), '::before').animationName`), 'membership-gold-trails');
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-gold-spark-shower'), layer).animationName === 'membership-spark-shower')`));
        }
        await browser.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        if (design === 'aperture') assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-iris-blade-rotation')).animationName`), 'none', 'Reduced motion stops the blades');
        if (hasOrbParticles) assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
          getComputedStyle(document.querySelector('.membership-orb-particles'), layer).animationName === 'none')`));
        assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('${motionSource}')).animationName`), 'none');
        await browser.cmd('Emulation.setEmulatedMedia',{features:[]});
        if (hasOrbParticles) {
          await browser.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-gold-elliptic-trails'), layer).animationName === 'none')`));
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-gold-spill'), layer).animationName === 'none')`));
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-orb-spark-orbits'), layer).animationName === 'none')`));
          assert.ok(await browser.evaluate(`[null, '::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-orb-constellation'), layer).animationName === 'none')`));
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-gold-hero-dust'), layer).animationName === 'none')`));
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-corona'), '::before').animationName`), 'none');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-particles')).animationName`), 'none');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-gold-near-field')).animationName`), 'none');
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-gold-near-field'), layer).animationName === 'none')`));
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-embers')).animationName`), 'none');
          assert.ok(await browser.evaluate(`[null, '::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-orb-diffraction'), layer).animationName === 'none')`));
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-sparkstream')).animationName`), 'none');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-spark-fan'), '::before').animationName`), 'none');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-filaments'), '::before').animationName`), 'none');
          assert.ok(await browser.evaluate(`[null, '::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-orb-foreground'), layer).animationName === 'none')`));
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-star-glints'), '::before').animationName`), 'none');
          assert.ok(await browser.evaluate(`['::before','::after'].every(pseudo =>
            getComputedStyle(document.querySelector('.membership-orb-comet-tracks'), pseudo).animationName === 'none')`));
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-orb-satellite')).animationName`), 'none');
          assert.ok(await browser.evaluate(`['.membership-orb-halo', '.membership-orb-lens-scatter', '.membership-orb-caustics', '.membership-orb-flare', '.membership-orb-ribbons', '.membership-gold-dust', '.membership-gold-streaks', '.membership-gold-bokeh', '.membership-gold-particle-wake', '.membership-gold-starfield', '.membership-orb-comets'].every(selector =>
            getComputedStyle(document.querySelector(selector)).animationName === 'none')`));
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-gold-atmosphere'), '::after').animationName`), 'none');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-gold-light-cone')).animationName`), 'none');
          assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('.membership-gold-light-trails'), '::before').animationName`), 'none');
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-gold-ember-ribbon'), layer).animationName === 'none')`));
          assert.ok(await browser.evaluate(`['::before', '::after'].every(layer =>
            getComputedStyle(document.querySelector('.membership-gold-spark-shower'), layer).animationName === 'none')`));
          assert.equal(await browser.evaluate(`[...document.querySelectorAll('.membership-orb-particles i')].every(spark => getComputedStyle(spark).animationName === 'none')`), true);
          assert.ok(await browser.evaluate(`[...document.querySelectorAll('.membership-orb-ejecta > span')]
            .every(ember => getComputedStyle(ember, '::before').animationName === 'none')`));
          await browser.cmd('Emulation.setEmulatedMedia',{features:[]});
        }
        const valid = await browser.evaluate(`(() => {
          const card = document.querySelector('[data-testid="membership-upsell"]');
          card.scrollIntoView({block: 'center', behavior:'instant'});
          const bounds = card.getBoundingClientRect();
          const amountElement = card.querySelector('.membership-savings-amount');
          if (!/^£[0-9,]+[.][0-9]{2}$/.test(amountElement.textContent)) return false;
          const pounds = amountElement.querySelector('[data-money-part="integer"]');
          const pence = amountElement.querySelector('[data-money-part="fraction"]');
          const symbol = amountElement.querySelector('[data-money-part="currency"]');
          if (!pounds || !pence || !symbol
            || parseFloat(getComputedStyle(pence).fontSize) >= parseFloat(getComputedStyle(pounds).fontSize)
            || parseFloat(getComputedStyle(symbol).fontSize) >= parseFloat(getComputedStyle(pence).fontSize)) return false;
          if (parseFloat(getComputedStyle(pence).fontSize) / parseFloat(getComputedStyle(pounds).fontSize) < .9) return false;
          if (!/^£[0-9]/.test(card.querySelector('.membership-offer-benefits li strong')?.textContent ?? '')) return false;
          if (card.dataset.membershipDesign === 'gold') {
            const price = card.querySelector('.membership-offer-title strong').getBoundingClientRect();
            const amount = amountElement.getBoundingClientRect();
            const orb = amountElement.parentElement.getBoundingClientRect();
            const priceOverlapsOrb = price.right > orb.left && price.left < orb.right
              && price.bottom > orb.top && price.top < orb.bottom;
            if (priceOverlapsOrb || amount.left < orb.left || amount.right > orb.right || Math.abs((amount.left + amount.right) - (orb.left + orb.right)) > 2) return false;
            if (card.dataset.membershipPlacement === 'checkout') {
              if (amount.left - orb.left < 10 || orb.right - amount.right < 10) return false;
              const monthlyCaption = card.querySelector('.membership-offer-title > span').getBoundingClientRect();
              if (price.right >= monthlyCaption.left || monthlyCaption.top >= price.bottom) return false;
              const content = card.querySelector('.membership-offer-main').getBoundingClientRect();
              if (innerWidth <= 390) {
                if (price.bottom > orb.top || Math.abs((content.left + content.right) - (orb.left + orb.right)) > 2) return false;
                const tierLabel = card.querySelector('.membership-tier-kicker').getBoundingClientRect();
                if (Math.abs(tierLabel.left - price.left) > 2 || tierLabel.bottom >= price.top) return false;
              } else if (monthlyCaption.right >= orb.left) return false;
              const credit = card.querySelector('.membership-offer-benefits li strong');
              const caption = credit.nextElementSibling;
              if (!caption || !caption.getClientRects().length || credit.getBoundingClientRect().width <= 0) return false;
              const creditNumber = credit.getBoundingClientRect();
              const creditCaption = caption.getBoundingClientRect();
              const sharesRow = Math.abs(creditNumber.top - creditCaption.top) < creditNumber.height / 2;
              if (sharesRow && creditCaption.left - creditNumber.right < 3) return false;
            }
          }
          if (card.dataset.membershipDesign === 'aperture') {
            const heading = card.querySelector('.membership-offer-title').getBoundingClientRect();
            const amount = card.querySelector('.membership-savings-amount').getBoundingClientRect();
            if (Math.abs(heading.left - amount.left) > 2) return false;
            const secondary = [...card.querySelectorAll('.membership-offer-secondary')];
            if (secondary.length !== 2 || !secondary.every(item => {
              const icon = item.querySelector('[data-subscription-symbol]').getBoundingClientRect();
              const label = item.lastElementChild.getBoundingClientRect();
              return icon.width > 0 && icon.right < label.left && label.height < 50;
            })) return false;
          }
          return bounds.left >= 0 && bounds.right <= innerWidth && card.scrollWidth <= card.clientWidth + 1
            && card.querySelectorAll('.membership-offer-benefits li').length === 4
            && [...card.querySelectorAll('a[href]')].some(link => new URL(link.href).pathname === '/legal/membership')
            && [...card.querySelectorAll('.membership-offer-title, .membership-offer-benefits li, .membership-offer-join')]
              .every(el => el.scrollWidth <= el.clientWidth + 1)
            && document.documentElement.scrollWidth <= innerWidth;
        })()`);
        if (!valid) {
          const measurements = await browser.evaluate(`[...document.querySelectorAll('[data-testid="membership-upsell"], .membership-offer-title, .membership-offer-title strong, .membership-offer-saving, .membership-savings-amount, .membership-offer-benefits li, .membership-offer-join')].map(element => ({
            name: element.className || element.tagName,
            box: element.getBoundingClientRect().toJSON(),
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
          }))`);
          assert.fail(`Subscription card exceeds layout bounds in ${layout} at ${width}px: ${JSON.stringify(measurements)}`);
        }
        if (hasOrbParticles) {
          assert.ok(await browser.evaluate(`(() => {
            const ribbon = document.querySelector('.membership-gold-ember-ribbon');
            const orb = document.querySelector('.membership-offer-saving');
            const amount = orb.querySelector('.membership-savings-amount');
            const original = [...amount.childNodes];
            const animation = getComputedStyle(ribbon, '::before').animationName;
            try {
              orb.dataset.wideAmount = 'true';
              amount.textContent = '£999.90';
              const {left, right} = amount.getBoundingClientRect();
              const frame = orb.getBoundingClientRect();
              return animation === 'membership-gold-ember-stream'
                && left > frame.left + 5 && right < frame.right - 5
                && Math.abs((left + right) - (frame.left + frame.right)) <= 2;
            } finally {
              amount.replaceChildren(...original);
              delete orb.dataset.wideAmount;
            }
          })()`), `Gold orb sparks animate and a three-digit saving fits at ${width}px`);
        }
        if (width === 320) {
          const largeSavingsFit = await browser.evaluate(`(() => {
            const amount = document.querySelector('.membership-savings-amount');
            const saving = amount.parentElement;
            const initial = [...amount.childNodes];
            const wide = saving.getAttribute('data-wide-amount');
            const long = saving.getAttribute('data-long-amount');
            try {
              return ['1,234', '12,345', '123,456'].every(value => {
                amount.textContent = '£' + value + '.90';
                saving.dataset.wideAmount = 'true';
                saving.toggleAttribute('data-long-amount', value.replaceAll(',', '').length >= 5);
                const text = amount.getBoundingClientRect();
                const parent = saving.getBoundingClientRect();
                return text.left >= parent.left && text.right <= parent.right
                  && amount.scrollWidth <= amount.clientWidth + 1
                  && document.documentElement.scrollWidth <= innerWidth;
              });
            } finally {
              amount.replaceChildren(...initial);
              if (wide === null) saving.removeAttribute('data-wide-amount');
              else saving.setAttribute('data-wide-amount', wide);
              if (long === null) saving.removeAttribute('data-long-amount');
              else saving.setAttribute('data-long-amount', long);
            }
          })()`);
          assert(largeSavingsFit, `Grouped savings amounts fit the ${tier} card in ${layout} at 320px`);
        }
        await wait(240);
        const screenshot = await browser.cmd('Page.captureScreenshot', {format:'png'});
        fs.writeFileSync(path.join(output, `subscribe-${layout}-${tier}-${width}.png`), Buffer.from(screenshot.data,'base64'));
        const checkbox = `document.querySelector('[data-testid="membership-upsell"] input[type="checkbox"]')`;
        assert.equal(await browser.evaluate(`${checkbox}.checked`), false, 'Membership starts unselected');
        if (tier === 'plus' && layout === 'checkout' && width === 768) {
          const point = await browser.evaluate(`(() => {
            const action = document.querySelector('.membership-offer-cta');
            action.scrollIntoView({block:'center', behavior:'instant'});
            const bounds = action.getBoundingClientRect();
            return {x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2};
          })()`);
          await browser.cmd('Input.dispatchMouseEvent', {type:'mousePressed', button:'left', clickCount:1, ...point});
          await browser.cmd('Input.dispatchMouseEvent', {type:'mouseReleased', button:'left', clickCount:1, ...point});
        } else {
          await browser.evaluate(`${checkbox}.click()`);
        }
        await until(`${checkbox}?.checked === true`, `Explicit consent selects membership in ${layout}`);
        if (layout === 'checkout') {
          await browser.evaluate(`${checkbox}.click()`);
          await until(`!!document.querySelector('[data-testid="membership-remove-dialog"]')`, 'Checkout shows the existing removal choice');
          await browser.evaluate(`document.querySelector('[data-testid="confirm-remove-membership"]').click()`);
        } else {
          await browser.evaluate(`${checkbox}.click()`);
        }
        await until(`${checkbox}?.checked === false`, `Membership can be removed in ${layout}`);
      }
    }
    return;
  }
  if (process.env.DBC_CHECKOUT_OVERLAP_ONLY === '1') {
    await browser.cmd('Page.addScriptToEvaluateOnNewDocument', {source: `
      const originalSetTimeout = window.setTimeout;
      window.setTimeout = (callback, delay, ...args) =>
        originalSetTimeout(callback, delay === 20000 ? 600 : delay, ...args);
    `});
    const target = `http://127.0.0.1:${server.address().port}/`;
    for (const account of ['', 'pending']) {
      await browser.cmd('Page.navigate', {url:`${target}?overlap=fixture&account=${account}`});
      await until(`!!document.querySelector('[data-testid="checkout-summary"]')`, 'Checkout has loaded');
      assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-overlap"]')`), false, 'Guest and unconfirmed sessions do not expose rentals');
      assert.equal(await browser.evaluate(`window.__overlapQueries?.length ?? 0`), 0, 'No overlap lookup runs without a verified signed-in account');
    }
    await browser.cmd('Page.navigate', {url:`${target}?overlap=fixture&account=existing`});
    await until(`!!document.querySelector('[data-testid="checkout-overlap"]')`, 'Signed-in checkout shows overlapping rentals');
    await browser.evaluate(`window.__overlapReadError=true;window.__setCartFixture([...window.__cartLines])`);
    await until(`!!document.querySelector('[data-testid="checkout-overlap-recovery"]')`, 'A failed overlap check stays within its own area');
    assert(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-summary"]')`), 'Checkout survives an optional overlap error');
    const beforeRetry = await browser.evaluate(`window.__overlapQueries.length`);
    await browser.evaluate(`window.__overlapReadError=false;document.querySelector('[data-testid="checkout-overlap-retry"]').click()`);
    await until(`window.__overlapQueries.length>${beforeRetry}&&!!document.querySelector('[data-testid="checkout-overlap"]')`, 'Retry restores existing rental options');

    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,pickupTime:undefined,returnTime:undefined})))`);
    await until(`!!document.querySelector('[data-testid="checkout-overlap"]')`, 'Dates alone qualify before pickup or return times are set');
    const overlapQuery = await browser.evaluate(`window.__overlapQueries.at(-1)`);
    assert.deepEqual(Object.keys(overlapQuery).sort(), ['lines','readAttempt','token']);
    assert.equal(overlapQuery.readAttempt, 1, 'An explicit retry uses a distinct lookup');
    assert(overlapQuery.lines.length > 0 && overlapQuery.lines.every(line => Object.keys(line).sort().join(',') === 'end,start'
      && Number.isSafeInteger(line.start) && Number.isSafeInteger(line.end)), 'Overlap lookup sends calendar dates without clocks or customer details');
    const links = await browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="checkout-overlap"] a')).map(link=>({path:link.getAttribute('href'),label:link.textContent.replace(/→$/, '').trim()}))`);
    assert.deepEqual(links, [
      {path:'/account?rental=fixture-pending-rental#chat',label:'Open existing rental'},
      {path:'/account?rental=fixture-active-rental#chat',label:'Open existing rental'},
    ]);
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-overlap"]').innerText`), /verification pending/i);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').getAttribute('aria-describedby')`), 'checkout-overlap-title');
    for (const width of [320, 390, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', {width,height:width<768?844:980,deviceScaleFactor:1,mobile:width<768});
      await browser.evaluate(`document.querySelector('[data-testid="checkout-overlap"]').scrollIntoView({block:'center',behavior:'instant'})`);
      await wait(100);
      assert(await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="checkout-overlap"]');return getComputedStyle(card).borderRadius!=='0px'&&card.scrollWidth<=card.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth})()`), `The styled callout fits at ${width}px`);
      if (width === 320) assert(await browser.evaluate(`(() => {const due=document.querySelector('[data-testid="checkout-due"]');if(due?.textContent!=='Calculating…')return true;const range=document.createRange();range.selectNodeContents(due);const lines=new Set([...range.getClientRects()].filter(rect=>rect.width>0).map(rect=>Math.round(rect.top)));return lines.size===1})()`), 'The total status does not split a word above the callout on short phones');
      fs.writeFileSync(path.join(output,`checkout-overlapping-rentals-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    const pendingEnquiry = `document.querySelectorAll('[data-testid="checkout-enquiry-open"]')[0]`;
    const enquiryCalls = `window.__actions.filter(call=>call.ref==='rentalRequests.requestAdditionReview').map(call=>call.args)`;
    await browser.evaluate(`${pendingEnquiry}.click()`);
    await until(`!!document.querySelector('[data-testid="checkout-enquiry-send"]')`, 'Pending rental opens a gear enquiry');
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-enquiry-send"]').parentElement.parentElement.innerText`), /Sony 24–70mm cinema lens/);
    assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="checkout-enquiry-send"]').parentElement.parentElement.innerText`), /Sony FX3/);
    assert.equal(await browser.evaluate(`${enquiryCalls}.length`), 0, 'Opening a draft sends nothing');
    for (const width of [320, 390, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', {width,height:width<768?844:980,deviceScaleFactor:1,mobile:width<768});
      await browser.evaluate(`document.querySelector('[data-testid="checkout-enquiry-send"]').scrollIntoView({block:'center',behavior:'instant'})`);
      await wait(100);
      assert(await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="checkout-overlap"]');return card.scrollWidth<=card.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth})()`), `Enquiry draft fits at ${width}px`);
      fs.writeFileSync(path.join(output,`checkout-equipment-enquiry-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await browser.evaluate(`window.__failEquipmentEnquiry=true;document.querySelector('[data-testid="checkout-enquiry-send"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-enquiry-send"]').textContent.includes('Try sending again')`, 'Lost acknowledgement offers retry');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-enquiry-send"]').click()`);
    await until(`!!document.querySelector('[data-testid="checkout-enquiry-sent"]')`, 'Receipt confirms the enquiry');
    const sent = await browser.evaluate(enquiryCalls);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[0], sent[1], 'A retry sends the same enquiry ID and exact rows');
    assert.equal(sent[1].bookingId, 'fixture-pending-rental');
    assert.equal(sent[1].lines.length, 1);
    assert.equal(sent[1].lines[0].listingId, 'listing-lens');
    assert.equal(await browser.evaluate(`document.activeElement.getAttribute('href')`), '/account?rental=fixture-pending-rental#chat');
    await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-enquiry-open"]')[1].click()`);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-enquiry-send"]').disabled`),true,'Multiple overlapping rows need an exact gear selection');
    const activeChoices = `document.getElementById('checkout-enquiry-fixture-active-rental').querySelectorAll('input[type="checkbox"]')`;
    assert.equal(await browser.evaluate(`${activeChoices}.length`),2);
    await browser.evaluate(`${activeChoices}[1].click()`);
    await browser.evaluate(`window.__waitEquipmentEnquiry=true;document.querySelectorAll('[data-testid="checkout-enquiry-send"]')[0].click()`);
    await until(`!!window.__finishEquipmentEnquiry`, 'The second rental enquiry is in flight');
    const selected = (await browser.evaluate(enquiryCalls)).at(-1);
    assert.equal(selected.bookingId,'fixture-active-rental');
    assert.deepEqual(selected.lines,sent[1].lines,'Only the checked lens is sent against the selected active rental');
    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,end:'2030-11-08'})))`);
    await until(`!document.querySelector('[data-testid="checkout-enquiry-send"]')`, 'A cart change clears open drafts');
    await browser.evaluate(`window.__finishEquipmentEnquiry();window.__waitEquipmentEnquiry=false`);
    await wait(100);
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-enquiry-sent"]')`),false,'A late receipt cannot appear under a changed basket');
    assert.equal(await browser.evaluate(`window.__cartLines.length`),2,'Enquiring leaves the renter’s basket intact');
    assert.equal(await browser.evaluate(`window.__actions.some(call=>call.ref==='checkout.start')`),false,'Enquiries never start checkout payment');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-overlap-separate"]').click()`);
    await until(`!!document.querySelector('[data-testid="checkout-overlap-separate-confirmed"]')`,'The explicit choice is acknowledged');
    assert.notEqual(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').getAttribute('aria-describedby')`), 'checkout-overlap-title', 'Choosing a separate booking clears the overlap hold');
    assert.equal(await browser.evaluate(`window.__actions.some(call=>call.ref==='checkout.start')`), false, 'Selecting an option does not create a checkout or collect payment');
    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,end:'2030-11-09'})))`);
    await until(`!!document.querySelector('[data-testid="checkout-overlap-separate"]')`, 'Changed cart dates need a fresh decision');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-overlap-separate"]').click()`);
    await browser.evaluate(`window.__overlapOverride=[{bookingId:'fixture-other-owned-rental',status:'confirmed',start:Date.UTC(2030,10,6),end:Date.UTC(2030,10,9)}];window.__setCartFixture([...window.__cartLines])`);
    await until(`!!document.querySelector('[data-testid="checkout-overlap-separate"]')`, 'A different candidate set needs a fresh decision');
    await browser.evaluate(`window.__overlapLoading=true;window.__setCartFixture([...window.__cartLines])`);
    await until(`!document.querySelector('[data-testid="checkout-overlap"]')`, 'An unresolved query does not guess an overlap');
    assert.notEqual(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').getAttribute('aria-describedby')`), 'checkout-overlap-title', 'An unresolved lookup adds no payment hold');
    await until(`!!document.querySelector('[data-testid="checkout-overlap-retry"]')`, 'A silent advisory lookup has a retry');
    await browser.evaluate(`window.__overlapLoading=false;document.querySelector('[data-testid="checkout-overlap-retry"]').click()`);
    await until(`window.__overlapQueries.at(-1)?.readAttempt===2 && !!document.querySelector('[data-testid="checkout-overlap"]')`, 'Retry restores existing rentals after a silent lookup');
    await browser.evaluate(`window.__overlapLoading=false;window.__accountOverride={token:'separate-account-token',me:{_id:'separate-account',email:'another-renter@example.invalid'},loading:false};window.__setCartFixture([...window.__cartLines])`);
    await until(`window.__overlapQueries.at(-1)?.token==='separate-account-token'`,'An account switch scopes the lookup to the new session');
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-overlap"]')`), false, "A new account does not inherit the previous renter's card");
    console.log("PASS styled checkout overlap at 320px, 390px and 1440px: owned rental links, guest/session privacy, date-only lookup and separate choice reset. Synthetic browser only; no payment.");
    return;
  }
  if (process.env.DBC_CHECKOUT_SUMMARY_TIMES_ONLY === '1') {
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo`});
    await until(`!!document.querySelector('[data-testid="checkout-summary-item"]')`,'Summary is visible');
    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map((line,index)=>({...line,pickupTime:index?'11:00':'10:00',returnTime:index?'13:00':'12:00'})))`);
    const times=`[...document.querySelectorAll('[data-testid="checkout-summary-times"]')]`;
    await until(`${times}.length===2`,'Both summary rows display handover times');
    for (const width of [320,390,768,1024,1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});
      const rows=await browser.evaluate(`(${times}).map(node=>{const box=node.getBoundingClientRect(),row=node.closest('[data-testid="checkout-summary-item"]').getBoundingClientRect();return{text:node.textContent,left:box.left,right:box.right,rowLeft:row.left,rowRight:row.right,parts:[...node.children].map(part=>{const range=document.createRange();range.selectNodeContents(part);const rects=[...range.getClientRects()];return {text:part.textContent,oneLine:rects.length>0&&rects.every(rect=>Math.abs(rect.top-rects[0].top)<1),left:part.getBoundingClientRect().left,right:part.getBoundingClientRect().right}})}})`);
      assert.deepEqual(rows.map(row=>row.text),['10:00 → 12:00 · London time','11:00 → 13:00 · London time']);
      assert(rows.every(row=>row.left>=row.rowLeft-1&&row.right<=row.rowRight+1),`Summary times fit ${width}px`);
      assert(rows.every(row=>row.parts.length===2&&row.parts.every(part=>part.oneLine&&part.left>=row.rowLeft-1&&part.right<=row.rowRight+1)),`Time and London time stay together and fit at ${width}px: ${JSON.stringify(rows)}`);
      if(width===320){await browser.evaluate(`document.querySelector('[data-testid="checkout-summary-item"]').scrollIntoView({block:'center',behavior:'instant'})`);await new Promise(resolve=>setTimeout(resolve,100));const shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-summary-times-320.png'),Buffer.from(shot.data,'base64'));}
    }
    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,pickupTime:undefined})))`);
    await until(`${times}.length===0`,'Incomplete times are removed from the summary');
    console.log('PASS checkout summary displays distinct London handover times without clipping at five widths.');
    return;
  }
  if (process.env.DBC_CHECKOUT_PHOTO_PREVIEW_ONLY === '1') {
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout`});
    await until(`!!document.getElementById('co-checkout-photo')`,'Guest photo input is available');
    await browser.evaluate(`(()=>{const create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);window.__photoUrls=[];window.__revoked=[];URL.createObjectURL=file=>{const url=create(file);window.__photoUrls.push(url);return url};URL.revokeObjectURL=url=>{window.__revoked.push(url);revoke(url)};window.__pickPhoto=()=>{const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['fixture'],'photo.png',{type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))};window.__pickPhoto()})()`);
    const preview=`document.querySelector('[data-testid="checkout-photo-preview"]')`;
    await until(`!!${preview}?.querySelector('img')`,'Selected photo preview appears');
    assert.equal(await browser.evaluate(`${preview}.querySelector('img').alt`),'Selected profile photo');
    await browser.evaluate(`${preview}.querySelector('button').click()`);
    await until(`!${preview} && window.__revoked.includes(window.__photoUrls[0])`,'Removing clears the preview and releases its local URL');
    assert.equal(await browser.evaluate(`document.getElementById('co-checkout-photo').value`),'','File input resets for the same file');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'A removed photo cannot complete guest details');
    await browser.evaluate(`window.__pickPhoto()`);
    await until(`!!${preview}?.querySelector('img')`,'The same file can be selected again');
    console.log('PASS guest checkout photo preview, removal, local URL cleanup and reselection.');
    return;
  }
  if (process.env.DBC_CHECKOUT_BILLING_DELIVERY_ONLY === '1') {
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo`});
    const next1=`document.querySelector('[data-testid="checkout-step-continue-01"]')`;
    await until(`${next1}?.disabled===false`,'Account details are ready');
    await browser.evaluate(`(()=>{const set=(id,value)=>{const field=document.getElementById(id),proto=field instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(field,value);field.dispatchEvent(new Event('input',{bubbles:true}))};set('co-billing-address','10 Downing Street, London');set('co-billing-postcode','SW1A 2AA');window.__setCartFixture(window.__cartLines.map(line=>({...line,pickupTime:'10:00',returnTime:'12:00'})))})()`);
    await until(`${next1}?.disabled===false`,'Updated billing details are ready');
    await browser.evaluate(`${next1}.click()`);
    const pickup=`document.querySelector('[data-testid="fulfilment-pickup"]')`, delivery=`document.querySelector('[data-testid="fulfilment-delivery"]')`;
    await until(`!!${delivery}`,'Fulfilment is open');
    assert.equal(await browser.evaluate(`${pickup}.getAttribute('aria-pressed')`),'true','Delivery is not selected automatically');
    await browser.evaluate(`${delivery}.click()`);
    const useBilling=`document.querySelector('[data-testid="checkout-use-billing-address"]')`;
    await until(`!!${useBilling}`,'Billing address can be used for delivery');
    await browser.evaluate(`${useBilling}.click()`);
    await until(`document.getElementById('co-delivery-address')?.value.includes('10 Downing Street') && document.querySelector('[data-testid="checkout-delivery-postcode-source"]')?.innerText.includes('SW1A 2AA')`,'Billing address and postcode are copied together');
    assert.equal(await browser.evaluate(`document.activeElement.id`),'co-delivery-address','The copied address can be edited');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`),false,'Delivery terms require fresh consent');
    console.log('PASS checkout reuses billing address and postcode for delivery without accepting terms.');
    return;
  }
  if (process.env.DBC_CHECKOUT_REMOVE_UNAVAILABLE_ONLY === '1') {
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo`});
    await until(`document.querySelector('[data-testid="checkout-step-continue-01"]')?.disabled===false`,'Details are ready');
    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map((line,index)=>({...line,marketingOnly:index===0,pickupTime:'10:00',returnTime:'12:00'})));document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    const remove=`document.querySelector('[data-testid="checkout-remove-unavailable"]')`;
    await until(`!!${remove}`,'Unavailable item offers removal');
    assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-remove-unavailable"]').length`),1);
    await browser.evaluate(`window.__failRemoval=true;${remove}.click()`);
    await until(`document.body.innerText.includes('Couldn’t confirm the removal')`,'Failed removal is explained');
    assert.equal(await browser.evaluate(`window.__cartLines.length`),2,'Failed removal leaves the basket intact');
    await browser.evaluate(`window.__failRemoval=false;${remove}.click()`);
    await until(`window.__cartLines.length===1 && !${remove}`,'Only the unavailable item is removed');
    assert.equal(await browser.evaluate(`window.__cartLines[0].listingId`),'listing-lens');
    assert.deepEqual(await browser.evaluate(`window.__removedAccessoryKeys`),['fixture-camera']);
    console.log('PASS checkout removes only the unavailable item, with a safe retry after failure.');
    return;
  }
  if (process.env.DBC_CHECKOUT_PHOTO_CONSENT_ONLY === '1') {
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout`});
    await until(`!!document.getElementById('co-checkout-photo')`,'Guest photo is required');
    await browser.evaluate(`(()=>{
      for(const [id,value] of [['co-email','renter@example.invalid'],['co-name','Test Renter'],['co-phone','07123456789'],['co-billing-address','123 Fixture Street, London'],['co-billing-postcode','SW1A 1AA']]){
        const input=document.getElementById(id),proto=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));
      }
      window.__selectPhoto=name=>{const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['fixture'],name,{type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))};
      window.__selectPhoto('first.png');
    })()`);
    await until(`document.querySelector('[data-testid="checkout-step-continue-01"]')?.disabled===false`,'Details are ready');
    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,pickupTime:'10:00',returnTime:'12:00'})));document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-step-continue-02"]')?.disabled===false`,'Fulfilment is ready');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').click()`);
    const agree=`document.querySelector('[data-testid="rental-agreement-checkbox"]')`;
    await until(`${agree}?.disabled===false`,'Agreements are ready');
    await browser.evaluate(`(()=>{${agree}.click();const field=document.getElementById('co-sig');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'Test Renter');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`,'Initial photo is signed');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-01"]').click();window.__selectPhoto('replacement.png')`);
    await until(`document.getElementById('co-sig').value===''&&!${agree}.checked`,'Replacing the photo clears consent and signature');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Replacement cannot use the old signature');
    await browser.evaluate(`(()=>{${agree}.click();const field=document.getElementById('co-sig');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'Test Renter');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`,'Fresh photo consent enables payment');
    console.log('PASS checkout photo replacement requires fresh consent and signature.');
    return;
  }
  if (process.env.DBC_CHECKOUT_CONSENT_WITHDRAWAL_ONLY === '1') {
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo`});
    await until(`document.querySelector('[data-testid="checkout-step-continue-01"]')?.disabled===false`,'Details are ready');
    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,pickupTime:'10:00',returnTime:'12:00'})));document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-step-continue-02"]')?.disabled===false`,'Fulfilment is ready');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').click()`);
    const agree=`document.querySelector('[data-testid="rental-agreement-checkbox"]')`;
    await until(`${agree}?.disabled===false`,'Agreements are ready');
    await browser.evaluate(`(()=>{${agree}.click();const field=document.getElementById('co-sig');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'Checkout Renter');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`,'A signed agreement enables payment');
    await browser.evaluate(`${agree}.click()`);
    await until(`document.getElementById('co-sig').value===''`,'Withdrawing consent clears the signature');
    await browser.evaluate(`${agree}.click()`);
    await until(`${agree}?.checked===true`,'Consent can be given again');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Signing again is required');
    await browser.evaluate(`(()=>{const field=document.getElementById('co-sig');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'Checkout Renter');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await until(`document.querySelector('[data-testid="checkout-pay-button"]')?.disabled===false`,'Fresh signature enables payment');
    console.log('PASS checkout agreement withdrawal requires a fresh signature.');
    return;
  }
  if (process.env.DBC_CHECKOUT_STEP_FOCUS_ONLY === '1') {
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo&three-step=1`});
    await until(`document.querySelector('[data-testid="checkout-step-continue-01"]')?.disabled===false`,'Details are ready');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-step-back-02"]')?.getClientRects().length>0`,'Fulfilment is open');
    for (const width of [320, 390, 768, 1024, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:720,deviceScaleFactor:1,mobile:width<768});
      await browser.evaluate(`window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'});document.querySelector('[data-testid="checkout-step-back-02"]').click()`);
      await until(`document.activeElement?.dataset.testid==='checkout-step-heading-01'`,'Back focuses Details');
      await wait(650);
      const position = async (step) => browser.evaluate(`(()=>{const heading=document.querySelector('[data-testid="checkout-step-heading-${step}"]'),brand=document.querySelector('[data-testid="checkout-brand"]'),header=document.querySelector('[data-testid="checkout-site-header"]'),box=heading.getBoundingClientRect(),bar=(${width}>=1024?header:brand.parentElement).getBoundingClientRect();return {focused:document.activeElement===heading,top:box.top,bottom:box.bottom,barBottom:bar.bottom,viewport:innerHeight}})()`);
      const details = await position('01');
      assert(details.focused&&details.top>=details.barBottom&&details.bottom<details.viewport&&details.top-details.barBottom<65,`Returning to Details reveals its heading below the sticky header at ${width}px: ${JSON.stringify(details)}`);
      await browser.evaluate(`window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'});document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
      await until(`document.activeElement?.dataset.testid==='checkout-step-heading-02'`,'Continue focuses Fulfilment');
      await wait(650);
      const fulfilment = await position('02');
      assert(fulfilment.focused&&fulfilment.top>=fulfilment.barBottom&&fulfilment.bottom<fulfilment.viewport&&fulfilment.top-fulfilment.barBottom<65,`Continuing reveals Fulfilment below the sticky header at ${width}px: ${JSON.stringify(fulfilment)}`);
    }
    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,pickupTime:'10:00',returnTime:'12:00'})))`);
    // Each active step has a distinct decorative symbol and a continuing
    // inner animation, including on narrow screens with the Gaffer button.
    for (const width of [320, 390, 768, 1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<768});
      for (const step of ['01','02','03']) {
        await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-${step}"]').click()`);
        await until(`document.querySelector('[data-testid="checkout-progress-${step}"]')?.closest('li').getAttribute('aria-current')==='step'`, 'The glyph step opens');
        const glyph=await browser.evaluate(`(()=>{const glyph=document.querySelector('[data-testid="checkout-step-glyph-${step}"]'),box=glyph.getBoundingClientRect(),header=glyph.closest('header').getBoundingClientRect(),orbit=glyph.querySelector('g'),help=glyph.closest('header').querySelector('[data-testid="checkout-gaffer-help"]'),helpBox=help?.getBoundingClientRect();return {hidden:glyph.getAttribute('aria-hidden'),focusable:glyph.getAttribute('focusable'),left:box.left,right:box.right,width:box.width,headerLeft:header.left,headerRight:header.right,helpRight:helpBox?.width?helpBox.right:null,orbit:getComputedStyle(orbit).animationName,iterations:getComputedStyle(orbit).animationIterationCount,children:glyph.querySelectorAll('path,circle').length}})()`);
        assert(glyph.hidden==='true'&&glyph.focusable==='false'&&glyph.width>=24&&glyph.left>=glyph.headerLeft&&glyph.right<=glyph.headerRight+1&&(!glyph.helpRight||glyph.helpRight<=glyph.left+1)&&glyph.orbit!=='none'&&glyph.iterations==='infinite'&&glyph.children>=5,
          `The ${step} glyph is decorative, loops and fits at ${width}px: ${JSON.stringify(glyph)}`);
        if (width===320 || width===1440) {
          await browser.evaluate(`document.querySelector('[data-testid="checkout-step-heading-${step}"]').scrollIntoView({block:'start',behavior:'instant'})`);
          await until(`Number(getComputedStyle(document.querySelector('[data-testid="checkout-step-heading-${step}"]').closest('section')).opacity)===1`, 'The checkout panel is settled for capture');
          fs.writeFileSync(path.join(output,`checkout-glyph-${step}-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
        }
      }
    }
    await browser.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    for (const step of ['01','02','03']) {
      await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-${step}"]').click()`);
      await until(`document.querySelector('[data-testid="checkout-progress-${step}"]')?.closest('li').getAttribute('aria-current')==='step'`, 'Reduced-motion step opens');
      assert.equal(await browser.evaluate(`(()=>{const glyph=document.querySelector('[data-testid="checkout-step-glyph-${step}"]');return [glyph,...glyph.querySelectorAll('*')].every(node=>getComputedStyle(node).animationName==='none')})()`),true,`Reduced motion disables all ${step} glyph animation`);
    }
    await browser.cmd('Emulation.setEmulatedMedia',{features:[]});
    console.log('PASS checkout step navigation keeps focused headings visible below the sticky header at five widths.');
    return;
  }
  if (process.env.DBC_TEST_CHECKOUT_STEPS === '1') {
    const target = `http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo&three-step=1`;
    const visualWidths=[320,360,390,430,768,1024,1280,1440];
    await browser.cmd('Page.navigate',{url:target});
    await until(`!!document.querySelector('[data-testid="checkout-step-continue-01"]')`,'Details step renders for the checkout regression');
    await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'An account with an on-file photo can continue without another upload');
    assert.equal(await browser.evaluate(`document.querySelector('label[for="co-name"]')?.textContent.trim()`),'Full name *','The billing-name field uses the concise render label');
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-profile-photo"]')?.innerText??''`),/For ID at collection\.[\s\S]*Privacy notice/i,'Checkout keeps photo-use details in the linked privacy notice and uses concise field copy');
    for (const width of visualWidths) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});
      await browser.evaluate(`window.scrollTo({top:0,behavior:'instant'});document.documentElement.scrollTop=0;document.body.scrollTop=0`);
      await wait(600);
      const brand=await browser.evaluate(`(()=>{const header=document.querySelector('[data-testid="checkout-site-header"]'),link=header?.querySelector('[data-testid="checkout-brand"]'),box=link?.getBoundingClientRect(),nav=header?.querySelector('[data-testid="checkout-desktop-navigation"]'),breadcrumb=header?.querySelector('[data-testid="checkout-breadcrumb-row"]');return{visible:!!link&&link.getClientRects().length>0,label:link?.textContent.trim(),left:box?.left??null,center:box?(box.left+box.right)/2:null,viewport:document.documentElement.clientWidth,navigationVisible:!!nav&&nav.getClientRects().length>0,navigationText:nav?.innerText??'',breadcrumbVisible:!!breadcrumb&&breadcrumb.getClientRects().length>0,breadcrumbText:breadcrumb?.innerText.trim()??''}})()`);
      assert(brand.visible&&brand.label==='DB Cinema Rentals',`Checkout keeps its brand masthead visible at ${width}px: ${JSON.stringify(brand)}`);
      assert(!brand.navigationVisible&&!brand.breadcrumbVisible&&(width>=1024?brand.left>=0&&brand.center<brand.viewport/2:Math.abs(brand.center-brand.viewport/2)<=1),`Checkout keeps a focused brand without redundant navigation at ${width}px: ${JSON.stringify(brand)}`);
      if(width===1440) {
        const screenshot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
        fs.writeFileSync(path.join(output,'checkout-real-header-1440.png'),Buffer.from(screenshot.data,'base64'));
      }
      const headingStyle=await browser.evaluate(`(()=>{const heading=document.querySelector('[data-testid="checkout-step-heading-01"]'),style=getComputedStyle(heading);return {family:style.fontFamily,weight:Number(style.fontWeight),size:parseFloat(style.fontSize)}})()`);
      assert(width>=1120
        ? /Instrument Serif|Georgia|Times New Roman/i.test(headingStyle.family)&&headingStyle.weight===500&&headingStyle.size>=32
        : !/Georgia|Instrument Serif|Times New Roman/i.test(headingStyle.family)&&headingStyle.weight>=600&&headingStyle.size>=24,
      `Checkout headings use the responsive reference treatment at ${width}px: ${JSON.stringify(headingStyle)}`);
      const stepperGeometry=await browser.evaluate(`(()=>{
        const progress=document.querySelector('[data-testid="checkout-progress"]');
        const markerBoxes=[...progress.querySelectorAll('button > [aria-hidden="true"]')].map(marker=>marker.getBoundingClientRect());
        const brandBox=document.querySelector('[data-testid="checkout-brand"]').getBoundingClientRect();
        const headerBox=document.querySelector('[data-testid="checkout-site-header"]').getBoundingClientRect();
        const centres=markerBoxes.map(box=>box.left+box.width/2);
        const active=progress.querySelector('[aria-current="step"]');
        return {count:document.querySelectorAll('[data-testid="checkout-progress"]').length,
          widths:markerBoxes.map(box=>box.width),centre:centres[1],viewport:document.documentElement.clientWidth,
          span:centres[2]-centres[0],spacing:Math.abs(centres[1]-centres[0]-(centres[2]-centres[1])),
          belowBrand:markerBoxes[0].top>=brandBox.bottom,
          brandLeft:brandBox.left,brandBottom:brandBox.bottom,brandTop:brandBox.top,progressRight:markerBoxes[2].right,progressTop:markerBoxes[0].top,
          sharesBrand:markerBoxes[0].top>=brandBox.top&&markerBoxes[0].bottom<=brandBox.bottom,
          brandRight:brandBox.right,progressLeft:markerBoxes[0].left,headerRight:headerBox.right,
          activeRail:getComputedStyle(active,'::after').backgroundImage};
      })()`);
      assert.equal(stepperGeometry.count,1,'Checkout exposes just one progress navigation');
      assert(stepperGeometry.widths.every(size=>width>=1024&&width<1120?size>=38&&size<=42:size>=30&&size<=34)&&stepperGeometry.spacing<=1&&(width>=1120?stepperGeometry.sharesBrand&&stepperGeometry.progressLeft>stepperGeometry.brandRight&&stepperGeometry.progressRight<=stepperGeometry.headerRight:Math.abs(stepperGeometry.centre-stepperGeometry.viewport/2)<=1),`Progress uses evenly spaced compact markers at ${width}px: ${JSON.stringify(stepperGeometry)}`);
      assert(stepperGeometry.activeRail.includes('linear-gradient'),'The current step starts a partially filled rail');
      assert((width>=1120 ? !stepperGeometry.belowBrand&&stepperGeometry.span>=130&&stepperGeometry.span<=180 : stepperGeometry.belowBrand&&(width>=1024 ? stepperGeometry.span>=350 : stepperGeometry.span>=175&&stepperGeometry.span<=190)),`Progress matches the responsive header at ${width}px: ${JSON.stringify(stepperGeometry)}`);
      const progress=await browser.evaluate(`(()=>{const root=document.querySelector('[data-testid="checkout-progress"]'),buttons=[...root.querySelectorAll('button')],labels=buttons.map(button=>{const label=button.querySelector('span:last-child'),box=label.getBoundingClientRect();return{text:label.textContent.trim(),width:box.width,left:box.left,right:box.right}}),section=document.querySelector('[data-testid="checkout-step-heading-01"]')?.closest('section'),card=section?.getBoundingClientRect(),controls=[...(section?.querySelectorAll('button,input,textarea')??[])].filter(node=>node.getClientRects().length).map(node=>{const box=node.getBoundingClientRect();return{tag:node.tagName,text:(node.innerText||node.getAttribute('aria-label')||node.placeholder||'').trim().slice(0,40),left:box.left,right:box.right,width:box.width,clientWidth:node.clientWidth,scrollWidth:node.scrollWidth}});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,labels,card:card&&{left:card.left,right:card.right,width:card.width},controls}})()`);
      assert(progress.scrollWidth<=width&&progress.labels.map(label=>label.text).join('|')==='Details|Fulfilment|Agreements'&&progress.labels.every(label=>width>=1120?label.width<=1:label.width>1&&label.left>=0&&label.right<=width),`Stage labels remain accessible and follow the responsive layout at ${width}px: ${JSON.stringify(progress)}`);
      assert(progress.card&&progress.card.left>=0&&progress.card.right<=width,`Details card stays within ${width}px: ${JSON.stringify(progress.card)}`);
      assert(progress.controls.every(control=>control.left>=-1&&control.right<=width+1&&control.width>0&&control.scrollWidth<=control.clientWidth+2),`Details inputs and buttons stay inside the viewport without horizontal clipping at ${width}px: ${JSON.stringify(progress.controls)}`);
      const continueLabel=await browser.evaluate(`(()=>{const button=document.querySelector('[data-testid="checkout-step-continue-01"]'),full=document.querySelector('[data-testid="checkout-step-continue-full-01"]'),compact=document.querySelector('[data-testid="checkout-step-continue-compact-01"]'),visible=node=>getComputedStyle(node).display!=='none';return{visible:visible(compact)?compact.textContent.trim():full.textContent.trim(),fullVisible:visible(full),compactVisible:visible(compact),accessible:button.getAttribute('aria-label'),buttonWidth:button.clientWidth,buttonScrollWidth:button.scrollWidth}})()`);
      assert.equal(continueLabel.visible,width<=430?'Continue':'Continue to fulfilment',`Details footer uses a readable label at ${width}px: ${JSON.stringify(continueLabel)}`);
      assert.equal(continueLabel.fullVisible,width>430,`Details footer shows only the intended label at ${width}px: ${JSON.stringify(continueLabel)}`);
      assert.equal(continueLabel.compactVisible,width<=430,`Details footer shows the compact label only on narrow screens at ${width}px`);
      assert.equal(continueLabel.accessible,'Continue to fulfilment',`Details footer retains its full accessible action name at ${width}px`);
      assert(continueLabel.buttonScrollWidth<=continueLabel.buttonWidth+2,`Details footer label fits its button at ${width}px: ${JSON.stringify(continueLabel)}`);
      if (width >= 1024) {
        const detailsGrid = await browser.evaluate(`(() => {
          const fields = ['co-email', 'co-name', 'co-phone'].map(id => document.getElementById(id).getBoundingClientRect());
          const action = document.querySelector('[data-testid="checkout-step-continue-01"]');
          const row = action.parentElement.getBoundingClientRect();
          const next = action.getBoundingClientRect();
          return {
            stacked: fields.every((field, index) => !index ||
              field.top > fields[index - 1].bottom && Math.abs(field.left - fields[0].left) < 1 && Math.abs(field.width - fields[0].width) < 1),
            rightAligned: Math.abs(next.right - row.right) < 1 && next.width <= row.width * .5,
          };
        })()`);
        assert.deepEqual(detailsGrid, {stacked: true, rightAligned: true}, `Desktop Details follows the reference field and action placement at ${width}px`);
      }
      if(width>=1120){const density=await browser.evaluate(`(()=>{const cta=document.querySelector('[data-testid="checkout-step-continue-01"]'),fields=[...document.querySelectorAll('#checkout-step-01 [class*="detailsField"]')].map(node=>node.getBoundingClientRect().height),box=cta.getBoundingClientRect();return{height:innerHeight,ctaBottom:box.bottom,ctaHeight:box.height,fieldHeights:fields}})()`);assert(density.ctaBottom<=1000&&density.ctaHeight>=48&&density.fieldHeights.length>=5&&density.fieldHeights.every(height=>height>=44),`Desktop Details keeps its action within a short scroll at 900px without reducing field targets: ${JSON.stringify(density)}`)}
      if(width<640){const photo=await browser.evaluate(`(()=>{const section=document.querySelector('[data-testid="checkout-profile-photo"]');return{height:section.getBoundingClientRect().height,overflow:section.scrollWidth-section.clientWidth,actions:[...section.querySelectorAll('button')].map(node=>({name:node.getAttribute('aria-label')??node.textContent.trim(),height:node.getBoundingClientRect().height}))}})()`);assert(photo.height<=108&&photo.overflow<=0&&photo.actions.length===2&&photo.actions.every(action=>action.height>=44),`Details keeps the saved photo in a compact block with one replacement action and one removal action at ${width}px: ${JSON.stringify(photo)}`);assert.deepEqual(photo.actions.map(action=>action.name),['Change profile photo','Remove profile photo']);}
      fs.writeFileSync(path.join(output,`checkout-step-01-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    for (const height of [640,844]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height,deviceScaleFactor:1,mobile:true});
      await browser.evaluate(`window.scrollTo({top:0,behavior:'instant'});document.documentElement.scrollTop=0;document.body.scrollTop=0`);
      await wait(100);
      const actions=await browser.evaluate(`(()=>{const row=document.querySelector('[data-testid="checkout-step-continue-01"]').parentElement,back=document.querySelector('[data-testid="checkout-step-back-01"]'),next=document.querySelector('[data-testid="checkout-step-continue-01"]'),postcode=document.querySelector('#co-billing-postcode'),rect=node=>{const b=node.getBoundingClientRect();return{top:b.top,bottom:b.bottom,height:b.height,left:b.left,right:b.right}};return{viewport:innerHeight,row:rect(row),back:rect(back),next:rect(next),postcode:rect(postcode)}})()`);
      assert(actions.row.top>=0&&actions.row.bottom<=height&&actions.back.top>=0&&actions.back.bottom<=height&&actions.next.top>=0&&actions.next.bottom<=height&&actions.back.height>=44&&actions.next.height>=44,`Mobile Details keeps both action controls fully visible at 320×${height}: ${JSON.stringify(actions)}`);
      assert(actions.postcode.top>=0&&actions.postcode.bottom<=actions.row.top,`Mobile Details keeps the required postcode field fully above the fixed actions at 320×${height}: ${JSON.stringify(actions)}`);
      fs.writeFileSync(path.join(output,`checkout-step-01-320x${height}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:900,deviceScaleFactor:1,mobile:true});
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-progress-02"]')?.closest('li').getAttribute('aria-current')==='step'`,'Continue opens Fulfilment');
    await until(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'The optional delivery fare preview loads in Fulfilment');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]')?.getAttribute('aria-pressed')`),'true','Trafalgar Square pickup is the default selection');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]')?.getAttribute('aria-pressed')`),'false','Delivery remains an optional upsell');
    assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('[data-testid="checkout-delivery-auto-preview"] button')].map(button=>button.querySelector('span:not([aria-hidden]) > span')?.textContent.trim())`),['One-way delivery','Delivery + collection'],'The postcode already in Details prices both optional delivery legs');
    assert.equal(await browser.evaluate(`document.querySelectorAll('[data-checkout-item-times]').length`),2,'Fulfilment contains a schedule control for each listing');
    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map((line,index)=>({...line,pickupTime:index?'11:00':'10:00',returnTime:index?'13:00':'12:00'})))`);
    await browser.evaluate(`document.querySelector('[data-testid="checkout-shared-times"]').click()`);
    assert.deepEqual(await browser.evaluate(`window.__cartLines.map(line=>({pickup:line.pickupTime,return:line.returnTime}))`),[{pickup:'10:00',return:'12:00'},{pickup:'11:00',return:'13:00'}],'Each listing keeps its exact pickup and return time separately');
    await until(`!document.querySelector('[data-testid="checkout-step-continue-02"]').disabled`,'Individual item times unlock the next step');
    await wait(700);
    for(const width of visualWidths){
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});
      await browser.evaluate(`window.scrollTo({top:0,behavior:'instant'});document.documentElement.scrollTop=0;document.body.scrollTop=0`);
      await wait(600);
      const fulfilment=await browser.evaluate(`(()=>{const section=document.querySelector('[data-testid="checkout-step-heading-02"]')?.closest('section'),card=section?.getBoundingClientRect(),controls=[...(section?.querySelectorAll('button,input,textarea,select')??[])].filter(node=>node.getClientRects().length).map(node=>{const box=node.getBoundingClientRect();return{tag:node.tagName,text:(node.innerText||node.getAttribute('aria-label')||node.placeholder||'').trim().slice(0,48),left:box.left,right:box.right,width:box.width,clientWidth:node.clientWidth,scrollWidth:node.scrollWidth}});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,card:card&&{left:card.left,right:card.right,width:card.width},controls}})()`);
      const choices=await browser.evaluate(`(()=>{const pickup=document.querySelector('[data-testid="fulfilment-pickup"]'),delivery=document.querySelector('[data-testid="fulfilment-delivery"]'),rect=node=>{const r=node.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width}};return [rect(pickup),rect(delivery)]})()`);
      assert(choices[0].bottom<=choices[1].top&&Math.abs(choices[0].left-choices[1].left)<=1&&Math.abs(choices[0].width-choices[1].width)<=1,`Pickup and delivery follow the full-width stacked reference at ${width}px: ${JSON.stringify(choices)}`);
      assert(fulfilment.scrollWidth<=width&&fulfilment.card&&fulfilment.card.left>=0&&fulfilment.card.right<=width,`Fulfilment card stays within ${width}px: ${JSON.stringify(fulfilment)}`);
      assert(fulfilment.controls.every(control=>control.left>=-1&&control.right<=width+1&&control.width>0&&control.scrollWidth<=control.clientWidth+2),`Fulfilment choices and schedule controls stay inside the viewport without horizontal clipping at ${width}px: ${JSON.stringify(fulfilment.controls)}`);
      const schedules=await browser.evaluate(`(()=>{
        const heading=document.getElementById('checkout-schedule-heading');
        const items=[...heading.closest('section').querySelectorAll('[data-checkout-item-times]')];
        return {heading:heading.getBoundingClientRect().bottom,switchHeight:document.querySelector('[data-testid="checkout-shared-times"]').closest('label').getBoundingClientRect().height,
          rows:items.map(item=>{
            const toggle=item.querySelector('button[aria-expanded]');
            const price=item.parentElement.querySelector('[data-testid="cart-duration-control"]');
            const time=toggle.getBoundingClientRect(),amount=price.getBoundingClientRect();
            return {horizontal:time.right<=amount.left+1&&time.top<amount.bottom&&amount.top<time.bottom,
              hasCompactAlternative:!!item.parentElement.querySelector('[data-testid^="cart-duration-"]:not([data-testid="cart-duration-control"]),[data-testid="checkout-item-replacements"]')};
          })};
      })()`);
      if(width>=640) assert(schedules.rows.every(row=>row.horizontal||row.hasCompactAlternative),`Collapsed schedules and their prices share a row at ${width}px: ${JSON.stringify(schedules)}`);
      else assert(schedules.switchHeight<=58&&schedules.heading<900-80,`The compact optional controls leave the rental schedule heading visible in the 900px viewport at ${width}px: ${JSON.stringify(schedules)}`);
      const continueLabel=await browser.evaluate(`(()=>{const button=document.querySelector('[data-testid="checkout-step-continue-02"]'),full=document.querySelector('[data-testid="checkout-step-continue-full-02"]'),compact=document.querySelector('[data-testid="checkout-step-continue-compact-02"]'),visible=node=>getComputedStyle(node).display!=='none';return{visible:visible(compact)?compact.textContent.trim():full.textContent.trim(),fullVisible:visible(full),compactVisible:visible(compact),accessible:button.getAttribute('aria-label'),buttonWidth:button.clientWidth,buttonScrollWidth:button.scrollWidth}})()`);
      assert.equal(continueLabel.visible,width<=430?'Continue':'Continue to agreements',`Fulfilment footer uses a readable label at ${width}px: ${JSON.stringify(continueLabel)}`);
      assert.equal(continueLabel.fullVisible,width>430,`Fulfilment footer shows only the intended label at ${width}px: ${JSON.stringify(continueLabel)}`);
      assert.equal(continueLabel.compactVisible,width<=430,`Fulfilment footer shows the compact label only on narrow screens at ${width}px`);
      assert.equal(continueLabel.accessible,'Continue to agreements',`Fulfilment footer retains its full accessible action name at ${width}px`);
      assert(continueLabel.buttonScrollWidth<=continueLabel.buttonWidth+2,`Fulfilment footer label fits its button at ${width}px: ${JSON.stringify(continueLabel)}`);
      if(width===1440){
        const summary=await browser.evaluate(`(()=>{const grid=document.querySelector('[data-testid="checkout-layout"]'),step=document.querySelector('[data-testid="checkout-step-heading-02"]')?.closest('section')?.getBoundingClientRect(),aside=document.querySelector('[data-testid="checkout-summary"]'),box=aside?.getBoundingClientRect();return{columns:getComputedStyle(grid).gridTemplateColumns.split(/\\s+/).length,display:aside&&getComputedStyle(aside).display,box:box&&{left:box.left,right:box.right,top:box.top,bottom:box.bottom,width:box.width,height:box.height},step:step&&{left:step.left,right:step.right,width:step.width}}})()`);
        assert.equal(summary.columns,2,'Desktop Fulfilment uses a two-column layout');
        assert(summary.display!=='none'&&summary.box?.width>0&&summary.box?.height>0,`Desktop Fulfilment keeps the order summary rendered: ${JSON.stringify(summary)}`);
        assert(summary.step&&summary.box.left>=summary.step.right&&summary.box.right<=width&&summary.box.top<900,`Desktop Fulfilment shows the order summary beside the form within the viewport: ${JSON.stringify(summary)}`);
        const summaryShare=summary.box.width/(summary.box.width+summary.step.width);
        assert(summaryShare>=0.34&&summaryShare<=0.37,`Desktop order summary keeps the reference-sized column proportion: ${JSON.stringify({summaryShare,summary})}`);
        await browser.evaluate(`window.scrollTo({top:500,behavior:'instant'})`);await wait(100);const sticky=await browser.evaluate(`(()=>{const summary=document.querySelector('[data-testid="checkout-summary"]'),box=summary.getBoundingClientRect();return{position:getComputedStyle(summary).position,top:box.top,scrollY}})()`);assert.equal(sticky.position,'sticky','The desktop order summary is sticky when its fulfilment column needs scrolling');assert(sticky.top>=Math.min(32,summary.box.top)&&sticky.top<=Math.max(102,summary.box.top-sticky.scrollY+1)&&sticky.top<900,`Fulfilment keeps the order summary visible, accounting for a short scroll before the sticky inset is reached: ${JSON.stringify(sticky)}`);await browser.evaluate(`window.scrollTo({top:0,behavior:'instant'})`);
      }
      if(width>=1120){
        const density=await browser.evaluate(`(()=>{
          const section=document.querySelector('[data-testid="checkout-step-heading-02"]').closest('section'),
            cta=section.querySelector('[data-testid="checkout-step-continue-02"]'),
            cards=[...section.querySelectorAll('[class*="scheduleItem"]')],
            rect=node=>{const box=node.getBoundingClientRect();return {top:box.top,bottom:box.bottom,left:box.left,right:box.right,height:box.height}},
            offers=[...section.querySelectorAll('[data-testid="cart-duration-preview"]')].map(node=>({
              ...rect(node),title:node.querySelector('[data-testid="cart-duration-offer-title"]')?.textContent,
              actions:[...node.querySelectorAll('button')].map(rect),overflow:node.scrollWidth-node.clientWidth
            }));
          return {height:innerHeight,cta:rect(cta),rows:cards.map(rect),offers,
            hasUnavailable:!!section.querySelector('[data-checkout-item-times] [role="status"] a'),
            expanded:section.querySelectorAll('[data-checkout-item-times] > button[aria-expanded="true"]').length};
        })()`);
        assert(density.rows.length===2&&density.cta.height>=48&&density.expanded===0,
          `Desktop Fulfilment keeps two schedule editors collapsed with a usable Continue action: ${JSON.stringify(density)}`);
        assert(density.rows[0].bottom<=density.rows[1].top&&density.rows[1].bottom<=density.cta.top,
          `Rental rows and the action remain in document order without overlap: ${JSON.stringify(density)}`);
        for(const offer of density.offers) {
          assert(offer.title&&offer.overflow<=1&&offer.actions.length>0&&offer.actions.every(action=>action.height>=44&&action.left>=offer.left-1&&action.right<=offer.right+1&&action.bottom<=offer.bottom+1),
            `Automatic duration offers retain their text and reachable controls: ${JSON.stringify(offer)}`);
        }
        // Automatic, authoritative offers and unavailable-item recovery add
        // real content. Their presence can legitimately require vertical
        // scrolling. The compact baseline still fits without either.
        if(density.hasUnavailable||density.offers.length){
          await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').scrollIntoView({block:'end',behavior:'instant'})`);
          const reached=await browser.evaluate(`(()=>{const r=document.querySelector('[data-testid="checkout-step-continue-02"]').getBoundingClientRect(),h=document.querySelector('[data-testid="checkout-site-header"]').getBoundingClientRect();return{top:r.top,bottom:r.bottom,height:innerHeight,headerBottom:h.bottom}})()`);
          assert(reached.top>=reached.headerBottom&&reached.bottom<=reached.height+1,
            `Continue remains reachable after offers or recovery: ${JSON.stringify(reached)}`);
          await browser.evaluate(`window.scrollTo({top:0,behavior:'instant'})`);
        } else {
          assert(density.rows.every(row=>row.bottom<=density.height)&&density.cta.bottom<=density.height,
            `Compact Fulfilment keeps rental rows and Continue within the viewport: ${JSON.stringify(density)}`);
        }
      }
      fs.writeFileSync(path.join(output,`checkout-step-02-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-back-02"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-progress-01"]')?.closest('li').getAttribute('aria-current')==='step'`,'Back returns to Details');
    assert.equal(await browser.evaluate(`document.getElementById('co-email')?.value`),'renter@example.invalid','Back preserves the renter email');
    assert.equal(await browser.evaluate(`document.getElementById('co-phone')?.value`),'+447700900123','Back preserves the renter phone');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-progress-02"]')?.closest('li').getAttribute('aria-current')==='step'`,'Continue reopens the existing Fulfilment state');
    await until(`JSON.parse(sessionStorage.getItem('dbc_checkout_draft_v1:account:fixture-account')||'{}').fields?.stage==='02'`,'The current stage is persisted with the account checkout draft');
    await browser.evaluate(`sessionStorage.setItem('dbc_fixture_cart',JSON.stringify(window.__cartLines))`);
    await browser.cmd('Page.reload',{ignoreCache:true});
    await until(`document.querySelector('[data-testid="checkout-progress-02"]')?.closest('li').getAttribute('aria-current')==='step'`,'A reload resumes at the saved Fulfilment step');
    assert.equal(await browser.evaluate(`document.getElementById('co-email')?.value`),'renter@example.invalid','Reload restores checkout contact details');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]')?.getAttribute('aria-pressed')`),'true','Reload keeps the selected pickup option');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-progress-03"]')?.closest('li').getAttribute('aria-current')==='step'`,'Continue opens Agreements');
    await until(`document.querySelector('[data-testid="checkout-step-heading-03"]')?.closest('section').hidden===false&&document.querySelector('[data-testid="rental-consent"]')?.getBoundingClientRect().height>0`,'Agreements content is visible after the stage transition');
    await wait(750);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.checked`),false,'The renter must explicitly accept the agreement in the final step');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]')?.textContent.trim().endsWith('Pay now')`),true,'The card-only checkout action uses the clear render label');
    for (const width of visualWidths) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});
      await browser.evaluate(`window.scrollTo({top:0,behavior:'instant'});document.documentElement.scrollTop=0;document.body.scrollTop=0`);
      await wait(600);
      const layout=await browser.evaluate(`(()=>{const progress=document.querySelector('[data-testid="checkout-progress"]'),grid=document.querySelector('[data-testid="checkout-layout"]'),actions=document.querySelector('[data-testid="checkout-step-actions-03"]'),box=actions?.getBoundingClientRect(),pay=[...actions.querySelectorAll('[data-testid="checkout-pay-button"],[data-testid="checkout-mobile-agreement-action"]')].find(button=>button.getClientRects().length),back=document.querySelector('[data-testid="checkout-summary-back-03"]');return{width:innerWidth,scrollY,scrollWidth:document.documentElement.scrollWidth,columns:getComputedStyle(grid).gridTemplateColumns.split(/\\s+/).length,progress:progress.getBoundingClientRect().toJSON(),heading:document.querySelector('[data-testid="checkout-step-heading-03"]').getBoundingClientRect().toJSON(),actions:actions&&{position:getComputedStyle(actions).position,top:box.top,bottom:box.bottom,height:box.height,left:box.left,right:box.right},pay:pay?.getBoundingClientRect().toJSON(),back:back?.getBoundingClientRect().toJSON()}})()`);
      assert.equal(layout.scrollY,0,`The Agreements screenshot starts at the top after checkout navigation at ${width}px`);
      assert(layout.scrollWidth<=width&&layout.heading.left>=0&&layout.heading.right<=width,`Agreements fits the ${width}px viewport: ${JSON.stringify(layout)}`);
      assert.equal(layout.columns,width>=1024?2:1,`The order summary moves beside the checkout form once the viewport has room at ${width}px`);
      if(width<640)assert(layout.actions?.position==='fixed'&&layout.actions.top>=0&&layout.actions.bottom<=900&&layout.back?.height>=48&&layout.pay?.height>=48&&layout.back.top>=0&&layout.pay.right<=width,`Mobile Agreements keeps one clear Back/Pay action bar available without clipping at ${width}px: ${JSON.stringify(layout)}`);
      else assert(layout.actions?.position!=='fixed',`Desktop and tablet Agreements keep payment actions with the order summary at ${width}px`);
      if(width===1024) assert(layout.pay?.height>=48&&layout.pay.bottom<=900,`The two-listing summary keeps the full Pay button visible at 1024×900: ${JSON.stringify(layout.pay)}`);
      if(width<640){const stickyTotal=await browser.evaluate(`(()=>{const row=document.querySelector('[data-testid="checkout-mobile-total"]'),amount=document.querySelector('[data-testid="checkout-mobile-due"]'),summary=document.querySelector('[data-testid="checkout-due"]');return{visible:!!row&&row.getClientRects().length>0,label:row?.querySelector('span')?.textContent.trim(),amount:amount?.textContent.trim(),summary:summary?.textContent.trim()}})()`);assert(stickyTotal.visible&&stickyTotal.label==='Total due'&&stickyTotal.amount===stickyTotal.summary,`Mobile Agreements repeats the quoted total beside the fixed payment action at ${width}px: ${JSON.stringify(stickyTotal)}`)}
      const groups=await browser.evaluate("(()=>({count:document.querySelectorAll('nav[aria-label=\"Rental agreements\"] a[data-testid=\"checkout-agreement-bundle-link\"]').length,disclosures:document.querySelectorAll('nav[aria-label=\"Rental agreements\"] details').length,labels:[...document.querySelectorAll('nav[aria-label=\"Rental agreements\"] a[data-testid=\"checkout-agreement-bundle-link\"] [data-testid=\"checkout-agreement-title\"]')].map(node=>node.innerText.replace(/\\s+/g,' ').trim()),titlesFit:[...document.querySelectorAll('nav[aria-label=\"Rental agreements\"] a[data-testid=\"checkout-agreement-bundle-link\"] [data-testid=\"checkout-agreement-title\"]')].every(node=>{const range=document.createRange();range.selectNodeContents(node);return range.getClientRects().length<=2}),documents:[...document.querySelectorAll('nav[aria-label=\"Rental agreements\"] a[data-testid=\"checkout-agreement-bundle-link\"]')].flatMap(link=>{const url=new URL(link.href,location.origin);return(url.searchParams.get('documents')||'').split(',').map(entry=>entry.slice(0,entry.lastIndexOf('@')))})}))()");
      assert.equal(groups.count,4,'Checkout presents exactly four linked agreement bundles');
      const agreementPositions = await browser.evaluate(`Array.from(document.querySelectorAll('nav[aria-label="Rental agreements"] a'), link => {
        const {left, top} = link.getBoundingClientRect();
        return {left, top};
      })`);
      const agreementRows = new Set(agreementPositions.map(({top}) => Math.round(top))).size;
      const agreementPanelWidth = await browser.evaluate(`document.querySelector('[data-testid="rental-consent"]').clientWidth`);
      assert.equal(agreementRows, width >= 1024 && agreementPanelWidth >= 580 ? 4 : agreementPanelWidth >= 460 ? 2 : 4, `Agreement links follow the reference layout at ${width}px (${agreementPanelWidth}px panel)`);
      if (width >= 1024) {
        const referenceType = await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid="checkout-step-heading-03"]')).fontFamily`);
        assert.match(referenceType, /Instrument|Georgia|serif/i, `Desktop agreement heading uses the reference display face at ${width}px`);
      }
      if (width < 640) {
        const documentList = await browser.evaluate(`(()=>{const list=document.querySelector('nav[aria-label="Rental agreements"]');return{height:list.getBoundingClientRect().height,rows:[...list.querySelectorAll('a')].map(link=>link.getBoundingClientRect().height)}})()`);
        assert(documentList.height <= 190 && documentList.rows.every(height => height >= 44),`Agreement links fit a single compact document panel while retaining touch targets at ${width}px: ${JSON.stringify(documentList)}`);
      }
      assert.equal(groups.disclosures,0,'Agreement links are visible without extra disclosure controls');
      assert.deepEqual(groups.labels,['Rental terms','Cancellation & refunds','Saved card & return claims','Privacy & account terms'],'Agreement links use concise, clear labels');
      const equipmentAgreement=await browser.evaluate(`(()=>{const link=document.querySelector('a[data-testid="checkout-agreement-bundle-link"][data-agreement-group="equipment"]'),url=link&&new URL(link.href,location.origin);return link&&url?{group:link.dataset.agreementGroup,path:url.pathname,serialized:url.searchParams.get('documents'),rel:link.rel}:null})()`);
      assert(equipmentAgreement?.serialized?.includes('deposit-agreement@'),`Saved-card limits remain in the return-claims document bundle at ${width}px`);
      assert(groups.titlesFit,`Agreement link labels fit within two lines at ${width}px`);
      assert.equal(new Set(groups.documents).size,9,`All nine accepted document IDs remain linked at ${width}px`);
      const savedCardLink=await browser.evaluate("(()=>{const link=document.querySelector('a[data-testid=\"checkout-agreement-bundle-link\"][data-agreement-group=\"equipment\"]'),label=link?.querySelector('[data-testid=\"checkout-agreement-title\"]'),range=document.createRange();if(!link||!label)return null;range.selectNodeContents(label);const box=link.getBoundingClientRect(),url=new URL(link.href,location.origin);return{visible:label.textContent.trim(),accessible:link.getAttribute('aria-label'),href:url.pathname,group:url.searchParams.get('group'),serialized:url.searchParams.get('documents'),rel:link.rel,labelLines:range.getClientRects().length,height:box.height,left:box.left,right:box.right}})()");
      assert(savedCardLink,`Saved-card terms are visible in the visible agreement list at ${width}px`);
      assert.equal(savedCardLink.visible,'Saved card & return claims','The bundle link displays its concise agreement title');
      assert.equal(savedCardLink.accessible,`${savedCardLink.visible} (opens in a new tab)`,'The link announces its visible title and that it opens in another tab');
      assert(savedCardLink.href==='/legal/checkout'&&savedCardLink.group==='equipment'&&savedCardLink.serialized.includes('deposit-agreement@')&&savedCardLink.rel.includes('noopener'),`The compact label opens the full versioned claims document bundle safely at ${width}px: ${JSON.stringify(savedCardLink)}`);
      assert(savedCardLink.labelLines<=2&&savedCardLink.height>=40&&savedCardLink.left>=-1&&savedCardLink.right<=width+1,`The saved-card link title stays readable, and stays in bounds at ${width}px: ${JSON.stringify(savedCardLink)}`);
      fs.writeFileSync(path.join(output,`checkout-step-03-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
      if(width<768){
        await browser.evaluate(`window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})`);
        await wait(100);
        const tail=await browser.evaluate(`(()=>{const actions=document.querySelector('[data-testid="checkout-step-actions-03"]'),pageBottom=Math.max(document.documentElement.scrollHeight,document.body.scrollHeight);return{pageBottom,scrollY,innerHeight,actionPosition:getComputedStyle(actions).position,actionBottom:actions.getBoundingClientRect().bottom,remaining:pageBottom-scrollY-innerHeight}})()`);
        assert(tail.actionPosition==='fixed'&&tail.actionBottom<=tail.innerHeight&&tail.remaining<=1,`Mobile checkout ends at the final agreement with its payment action visible and no blank scroll tail at ${width}px: ${JSON.stringify(tail)}`);
        fs.writeFileSync(path.join(output,`checkout-step-03-bottom-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
      }
    }
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:640,deviceScaleFactor:1,mobile:true});
    await browser.evaluate(`window.scrollTo({top:0,behavior:'instant'});document.documentElement.scrollTop=0;document.body.scrollTop=0`);
    const shortMobileBar=await browser.evaluate(`(()=>{const bar=document.querySelector('[data-testid="checkout-step-actions-03"]'),box=bar?.getBoundingClientRect(),buttons=[...(bar?.querySelectorAll('button')??[])].filter(button=>button.getClientRects().length).map(button=>{const rect=button.getBoundingClientRect();return{height:rect.height,top:rect.top,bottom:rect.bottom}});return{width:document.documentElement.scrollWidth,position:bar&&getComputedStyle(bar).position,top:box?.top,bottom:box?.bottom,buttons,totalVisible:document.querySelector('[data-testid="checkout-mobile-total"]')?.getClientRects().length>0}})()`);
    assert(shortMobileBar.width<=320&&shortMobileBar.position==='fixed'&&shortMobileBar.top>=0&&shortMobileBar.bottom<=640&&shortMobileBar.totalVisible&&shortMobileBar.buttons.length===2&&shortMobileBar.buttons.every(button=>button.height>=48&&button.top>=0&&button.bottom<=640),`Short mobile Agreements keeps its quoted total and both actions visible at 320×640: ${JSON.stringify(shortMobileBar)}`);
    fs.writeFileSync(path.join(output,'checkout-step-03-320x640.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    const agreementNext = `document.querySelector('[data-testid="checkout-mobile-agreement-action"]')`;
    assert.match(await browser.evaluate(`${agreementNext}.textContent`),/Review and agree/);
    await browser.evaluate(`${agreementNext}.click()`);
    assert.equal(await browser.evaluate(`document.activeElement.id`),'co-rental-agreement');
    await browser.evaluate(`document.activeElement.click()`);
    await until(`${agreementNext}?.textContent.includes('Sign to continue')`,'The footer moves to the signature after acceptance');
    await browser.evaluate(`${agreementNext}.click()`);
    assert.equal(await browser.evaluate(`document.activeElement.id`),'co-sig');
    assert.equal(await browser.evaluate(`window.__actions.filter(call=>call.ref==='checkout.start').length`),0,'Guidance does not submit payment');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-01"]').click()`);
    await until(`document.querySelector('[data-testid="checkout-progress-01"]')?.closest('li').getAttribute('aria-current')==='step'`,'The renter can return to Details to check their address');
    await browser.cmd('Page.navigate',{url:target+'&resume-after-back=1'});
    await until(`location.search.includes('resume-after-back') && !!document.querySelector('[data-testid="checkout-progress-03"]')`,'The checkout opens again from saved state');
    await until(`document.querySelector('[data-testid="checkout-progress-03"]')?.closest('li').getAttribute('aria-current')==='step'`,'The checkout resumes at the furthest completed stage after the renter looked back at an earlier step');
    const checkoutEpoch = await browser.evaluate('performance.timeOrigin');
    await browser.evaluate(`sessionStorage.setItem('dbc_fixture_cart',JSON.stringify(window.__cartLines.map(line=>({...line,returnTime:undefined}))))`);
    await browser.cmd('Page.reload');
    await until(`performance.timeOrigin!==${checkoutEpoch} && document.querySelector('[data-testid="checkout-progress-02"]')?.closest('li').getAttribute('aria-current')==='step'`,'Resume returns to Fulfilment when the required schedule is no longer complete');
    assert.equal(await browser.evaluate(`window.__actions.filter(call=>call.ref==='checkout.start').length`),0,'The visual flow does not submit a payment');
    console.log('PASS three-step checkout: mobile labels, desktop/mobile layout, back/next, preserved data, pickup default and optional postcode-based delivery. No payment submitted.');
    return;
  }
  if(process.env.DBC_TEST_PHOTO_SETTING==='unset'){
    await until(`!!document.getElementById('co-checkout-photo')`,'Unset settings still show the mandatory photo control');
    assert.equal(await browser.evaluate(`typeof window.__query('settings.get').checkoutProfilePhotoRequired`),'undefined','Regression fixture omits the public photo setting');
    assert.equal(await browser.evaluate(`document.getElementById('co-checkout-photo').required`),true,'A missing public setting cannot make a new renter photo optional');
    for(const width of [320,390,768,1440]){
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:width>=768?1000:844,deviceScaleFactor:1,mobile:width<768});
      await browser.evaluate(`(()=>{const tile=document.querySelector('[data-testid="checkout-photo-upload-tile"]');tile?.scrollIntoView({block:'center',behavior:'instant'})})()`);
      await until(`Math.abs(document.querySelector('[data-testid="checkout-photo-upload-tile"]').getBoundingClientRect().width-document.querySelector('[data-testid="checkout-photo-upload-tile"]').offsetWidth)<1`,'The checkout stage finishes its entrance animation');
      const photoTile=await browser.evaluate(`(()=>{const input=document.getElementById('co-checkout-photo'),tile=document.querySelector('[data-testid="checkout-photo-upload-tile"]'),box=tile.getBoundingClientRect(),inputBox=input.getBoundingClientRect(),style=getComputedStyle(tile);return{left:box.left,right:box.right,width:innerWidth,tileWidth:box.width,height:box.height,inputCoversInterior:Math.abs(inputBox.width-tile.clientWidth)<1&&Math.abs(inputBox.height-tile.clientHeight)<1&&Math.abs(inputBox.left-box.left-parseFloat(style.borderLeftWidth))<1&&Math.abs(inputBox.top-box.top-parseFloat(style.borderTopWidth))<1,label:document.querySelector('label[for="co-checkout-photo"]')?.textContent.trim(),action:tile.querySelector('[data-testid="checkout-photo-upload-action"]')?.textContent.trim()}})()`);
      const accountLayout=await browser.evaluate(`(()=>{
        const note=document.querySelector('[data-testid="checkout-account-benefits"]');
        const noteBox=note.getBoundingClientRect();
        const photoBox=document.querySelector('[data-testid="checkout-photo-upload-tile"]').getBoundingClientRect();
        const billingBox=document.getElementById('co-billing-postcode').closest('fieldset').getBoundingClientRect();
        return {photoAfterBilling:photoBox.top>=billingBox.bottom,noteAfterPhoto:noteBox.top>=photoBox.bottom,aligned:Math.abs(noteBox.left-photoBox.left)<1&&Math.abs(noteBox.right-photoBox.right)<1&&Math.abs(photoBox.width-billingBox.width)<1,hasOverflow:note.scrollWidth>note.clientWidth};
      })()`);
      assert.equal(photoTile.action,'Choose photo',`Photo upload control shows a clear action at ${width}px`);
      assert(photoTile.left>=0&&photoTile.right<=width&&photoTile.height>=44&&photoTile.inputCoversInterior,`Required photo upload tile is a large, contained control at ${width}px: ${JSON.stringify(photoTile)}`);
      assert(photoTile.height<=96&&(width>=768||photoTile.tileWidth>=width-34),`Required photo upload fits one compact tile at ${width}px: ${JSON.stringify(photoTile)}`);
      assert.deepEqual(accountLayout,{photoAfterBilling:true,noteAfterPhoto:true,aligned:true,hasOverflow:false},`Billing, profile photo and account setup are ordered and aligned at ${width}px`);
      assert.equal(photoTile.label,'Profile photo *',`Required photo upload is clearly labelled at ${width}px`);
      fs.writeFileSync(path.join(output,`checkout-required-photo-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
    }
    await browser.evaluate(`(()=>{for(const [id,value] of [['co-email','unset@example.invalid'],['co-name','Unset Setting Renter'],['co-phone','07123456789'],['co-billing-address','123 Fixture Street, London SW1A 1AA'],['co-billing-postcode','SW1A 1AA']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'Valid guest details without a photo remain blocked when the setting is unset');
    assert.match(await browser.evaluate(`document.getElementById('checkout-step-guidance-01')?.textContent??''`),/profile photo/i,'The blocked action explains that the missing profile photo is required');
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
    fs.writeFileSync(path.join(output,'checkout-photo-setting-unset-390.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await browser.evaluate(`(()=>{const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['fixture-photo'],'profile.png',{type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'A valid uploaded photo clears the unset-setting block');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?account=existing&owned-photo`});
    await until(`!!document.querySelector('[data-testid="checkout-profile-photo"]')`,'A verified account with an owned avatar reuses its profile photo');
    assert.equal(await browser.evaluate(`!!document.getElementById('co-checkout-photo')`),false,'An account-owned profile photo avoids a duplicate upload');
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-profile-photo"]').innerText`),/on file/i,'The account-owned photo is labelled as already on file');
    console.log('PASS unset photo setting regression: new renters must upload before continuing; owned account photos are reused.');return;
  }

  if(process.env.DBC_TEST_PHOTO_FLAG==='true'){
    await until(`!!document.getElementById('co-checkout-photo')`,'Mandatory profile photo control renders');
    assert.equal(await browser.evaluate(`document.getElementById('co-checkout-photo').required`),true,'A guest cannot pay until the required profile photo is uploaded');
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-account-benefits"]').textContent`),/create your account automatically.*verify your email/i,'Guest checkout creates the account automatically from the entered details');
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-contact-row"] input[type="password"], [data-testid="checkout-contact-row"] input[name*="account"]')`),false,'Guest checkout has no separate account-creation form');
    for(const width of [390,1440]){
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});
      await browser.evaluate(`window.scrollTo(0,0)`);
      await wait(100);
      const contactLayout=await browser.evaluate(`(()=>{const row=document.querySelector('[data-testid="checkout-contact-row"]'),fields=[...row.children].filter(field=>field.querySelector('input')),boxes=fields.map(field=>{const r=field.getBoundingClientRect(),label=field.querySelector('label').getBoundingClientRect(),input=field.querySelector('input').getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,labelLeft:label.left,labelBottom:label.bottom,inputLeft:input.left,inputTop:input.top}});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,boxes}})()`);
      assert.equal(contactLayout.boxes.length,3,`All contact fields remain present at ${width}px`);
      assert(contactLayout.scrollWidth<=width&&contactLayout.boxes.every((box,index,all)=>index===0||box.top>=all[index-1].bottom-1),`Email, name and phone stack cleanly at ${width}px: ${JSON.stringify(contactLayout)}`);
      assert(contactLayout.boxes.every(box=>Math.abs(box.labelLeft-box.inputLeft)<1&&box.labelBottom<=box.inputTop+2),`Contact labels sit above values at ${width}px: ${JSON.stringify(contactLayout)}`);
      if(width>=1024) assert(contactLayout.boxes.every(box=>Math.abs(box.left-contactLayout.boxes[0].left)<1&&Math.abs(box.right-contactLayout.boxes[0].right)<1),`Desktop contact fields align to one column at ${width}px`);
      fs.writeFileSync(path.join(output,`checkout-details-reference-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
    }
    await until(`!!document.querySelector('a[href="/checkout/success?session_id=cs_fixture_previous"]')`,'An existing matching payment remains checkable without a photo');
    await browser.evaluate(`window.__checkoutFixtureScenario=null`);
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
    await browser.evaluate(`document.querySelector('a[href="/checkout/success?session_id=cs_fixture_previous"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(300);
    fs.writeFileSync(path.join(output,'checkout-existing-payment-recovery-320.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await browser.evaluate(`document.querySelector('a[href="/checkout/success?session_id=cs_fixture_previous"]').click()`);
    await until(`location.pathname==='/checkout/success'&&new URLSearchParams(location.search).get('session_id')==='cs_fixture_previous'`,'Recovery link navigates to the existing payment status route');
    await browser.evaluate(`localStorage.removeItem('dbc_checkout_payment_v1');sessionStorage.removeItem('dbc_checkout_payment_v1')`);
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/?scenario=tomorrow`});
    await until(`!!document.getElementById('co-checkout-photo')`,'Checkout returns after checking an existing payment');
    await browser.evaluate(`window.__checkoutFixtureScenario=null`);
    await browser.evaluate(`(()=>{for(const [id,value] of [['co-email','renter@example.invalid'],['co-name','Test Renter'],['co-phone','07123456789'],['co-billing-address','123 Fixture Street, London'],['co-billing-postcode','SW1A 1AA']]){const input=document.getElementById(id),prototype=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'Missing profile photo prevents advancing');
    await browser.evaluate(`(()=>{window.__originalBitmap=window.createImageBitmap;window.createImageBitmap=()=>new Promise(resolve=>{window.__finishPhonePhoto=async()=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;resolve(await window.__originalBitmap(canvas))}});const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['phone'], 'portrait.heic', {type:'image/heic'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.body.innerText.includes('Preparing your photo')`,'Phone photo conversion is shown and checkout remains blocked');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true);
    await browser.evaluate(`(()=>{const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['replacement'], 'replacement.png', {type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}));window.__finishPhonePhoto();window.createImageBitmap=window.__originalBitmap})()`);
    await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'A replacement selection is not blocked by the previous conversion');
    await wait(150);
    assert.equal(await browser.evaluate(`document.getElementById('co-checkout-photo').files[0].name`),'replacement.png','A late conversion cannot replace the newer selection');
    await browser.evaluate(`(()=>{window.createImageBitmap=async()=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;return window.__originalBitmap(canvas)};const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['phone'], 'portrait.heic', {type:'image/heic'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'A supported phone photo is converted for checkout');
    await browser.evaluate(`window.createImageBitmap=window.__originalBitmap`);
    await browser.evaluate(`(()=>{window.createImageBitmap=async()=>{throw Error('unsupported')};const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['not-an-image'], 'bad.heic', {type:'image/heic'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.body.innerText.includes('This browser could not prepare that photo.')`,'Unsupported phone photos give an actionable error');
    assert.equal(await browser.evaluate(`document.getElementById('co-checkout-photo')?.getAttribute('aria-invalid')`),'true','Assistive technology can identify the invalid photo field');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'An unreadable phone photo cannot pass checkout');
    await browser.evaluate(`window.createImageBitmap=window.__originalBitmap`);
    await browser.evaluate(`(()=>{window.createImageBitmap=async()=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;return window.__originalBitmap(canvas)};const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['fixture'], 'portrait.heic', {type:'image/heic'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'A converted selected phone photo allows the next checkout step');
    assert.equal(await browser.evaluate(`document.getElementById('co-checkout-photo')?.getAttribute('aria-invalid')`),'false','A valid replacement clears the invalid photo state');
    await browser.evaluate(`window.createImageBitmap=window.__originalBitmap`);
    for (const stage of ['01', '02']) {
      await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-${stage}"]')?.click()`);
      await until(`document.querySelector('[data-testid="checkout-progress-${stage}"]').closest('li').getAttribute('aria-current')==='step'`, 'Earlier checkout stage opens');
      const payment = await browser.evaluate(`(() => {
        const button = document.querySelector('[data-testid="checkout-pay-button"]');
        const summary = document.querySelector('[data-testid="checkout-summary"]');
        return { buttonVisible: button.getClientRects().length > 0, disabled: button.disabled, text: summary.innerText };
      })()`);
      assert.equal(payment.buttonVisible, false, 'Payment appears only on Agreements');
      assert.equal(payment.disabled, true, 'An earlier checkout stage cannot submit payment');
      assert.doesNotMatch(payment.text, /Secured by Stripe/i);
      assert.match(payment.text, /Total due/i, 'The estimate stays visible in earlier checkout stages');
    }
    await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-01"]').click()`);
    const photoControl = await browser.evaluate(`(()=>{const input=document.getElementById('co-checkout-photo'),tile=document.querySelector('[data-testid="checkout-photo-upload-tile"]'),box=tile.getBoundingClientRect(),inputBox=input.getBoundingClientRect();input.focus();return {left:box.left,right:box.right,viewport:innerWidth,height:box.height,inputCoversTile:Math.abs(inputBox.width-tile.clientWidth)<1&&Math.abs(inputBox.height-tile.clientHeight)<1,label:document.querySelector('label[for="co-checkout-photo"]')?.textContent.trim(),focused:document.activeElement===input}})()`);
    assert(photoControl.left>=0 && photoControl.right<=photoControl.viewport,'Required photo tile fits the narrow checkout');
    assert(photoControl.height>=44 && photoControl.inputCoversTile && photoControl.focused,'The whole photo tile is a large, keyboard-focusable upload target');
    assert.equal(photoControl.label,'Profile photo *','The required photo is clearly labelled');
    await browser.evaluate(`document.getElementById('co-checkout-photo').scrollIntoView({block:'center',behavior:'instant'})`);await wait(300);
    fs.writeFileSync(path.join(output,'checkout-required-photo-320.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    await browser.evaluate(`(()=>{const original=window.__action;window.__photoStarts=[];window.__action=ref=>ref==='checkout.start'?async args=>{window.__photoStarts.push(args);throw Error('fixture: payment not sent')}:original(ref);const fetchOriginal=window.fetch;window.__photoUploads=0;window.__photoBodyTypes=[];window.__photoEndpoints=[];window.fetch=(url,options)=>String(url).includes('/checkout-profile-photo')?(window.__photoUploads++,window.__photoBodyTypes.push(options.body.type),window.__photoEndpoints.push(String(url)),window.__deferPhoto?new Promise(resolve=>window.__resolvePhoto=()=>resolve(new Response(JSON.stringify({capability:'b'.repeat(43)}),{status:200,headers:{'Content-Type':'application/json'}}))):Promise.resolve(new Response(JSON.stringify({capability:'a'.repeat(43)}),{status:200,headers:{'Content-Type':'application/json'}}))):fetchOriginal(url,options)})()`);
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await until(`!document.querySelector('[data-testid="checkout-step-continue-02"]').disabled`,'Existing valid rental times allow fulfilment');
    assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid="checkout-agreement-options"]')).display`),'none','Agreement options remain hidden during fulfilment');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').click()`);
    assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid="checkout-agreement-options"]')).display`),'flex','Agreement options appear before payment');
    try { await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`,'Quote enables agreement'); }
    catch (error) { console.error(await browser.evaluate(`document.body.innerText`)); throw error; }
    await browser.evaluate(`(()=>{document.querySelector('[data-testid="rental-agreement-checkbox"]').click();const input=document.getElementById('co-sig');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Test Renter');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await browser.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    try { await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`,'Photo, times and agreement allow payment'); }
    catch (error) { console.error(await browser.evaluate(`document.body.innerText`)); throw error; }
    await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`window.__photoStarts.length===1`,'Checkout receives the staged capability');
    assert.equal(await browser.evaluate(`window.__photoBodyTypes[0]`),'image/png','Checkout uploads the converted phone image, not the original HEIC container');
    assert.equal(await browser.evaluate(`window.__photoStarts[0].checkoutPhotoCapability`),'a'.repeat(43));
    assert.equal(await browser.evaluate(`window.__photoEndpoints[0]`),'https://photos.fixture.invalid/checkout-profile-photo');
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`,'A failed payment attempt can be retried');
    assert.equal(await browser.evaluate(`(()=>{
      const button = document.querySelector('[data-testid="checkout-pay-button"]');
      const error = document.getElementById('checkout-payment-error');
      return error?.getAttribute('role') === 'alert' && button.getAttribute('aria-describedby')?.split(' ').includes(error.id);
    })()`),true,'Returning to Pay now after a failure exposes the current error to assistive technology');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`window.__photoStarts.length===2`,'The checkout can retry without a new upload');
    assert.equal(await browser.evaluate(`window.__photoUploads`),1,'An identical retry keeps the same staged photo');
    assert.equal(await browser.evaluate(`window.__photoStarts[1].checkoutPhotoCapability`),'a'.repeat(43));
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`,'Second failed attempt finishes');
    await browser.evaluate(`localStorage.setItem('dbc_acct','newer-account-token');document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`document.body.innerText.includes('Your sign-in changed. Review checkout before paying.')`,'A sign-in change blocks the old checkout before the tab sees the storage event');
    assert.equal(await browser.evaluate(`window.__photoStarts.length`),2,'The old account scope cannot start payment');
    await browser.evaluate(`localStorage.removeItem('dbc_acct')`);
    await browser.evaluate(`(() => {
      const originalAction = window.__action;
      window.__action = ref => ref === 'checkout.start' ? async () => {
        window.__action = originalAction;
        return new Promise(resolve => window.__finishStalePayment = () => resolve({sessionId:'cs_stale_account',url:'/fixture-old-payment'}));
      } : originalAction(ref);
      document.querySelector('[data-testid="checkout-pay-button"]').click();
    })()`);
    await until(`typeof window.__finishStalePayment === 'function'`,'The old checkout request reaches the synthetic payment provider');
    await browser.evaluate(`localStorage.setItem('dbc_acct','newer-account-token');window.__finishStalePayment()`);
    await until(`document.getElementById('checkout-payment-error')?.textContent.includes('Your sign-in changed') && !document.querySelector('[data-testid="checkout-pay-button"]').disabled`,'Late payment response cannot redirect the new account');
    assert.equal(await browser.evaluate(`localStorage.getItem('dbc_checkout_payment_v1') ?? sessionStorage.getItem('dbc_checkout_payment_v1')`),null,'No checkout payment is bound to the browser after the account changes');
    await browser.evaluate(`localStorage.removeItem('dbc_acct')`);
    await browser.evaluate(`(() => {
      const previousFetch = window.fetch;
      window.fetch = (url, options) => {
        if (!String(url).includes('/checkout-profile-photo')) return previousFetch(url, options);
        window.fetch = previousFetch;
        return Promise.resolve(new Response('{}', { status: 400 }));
      };
      const input = document.getElementById('co-checkout-photo'), files = new DataTransfer();
      files.items.add(new File(['unreadable'], 'unreadable.png', { type: 'image/png' }));
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`, 'Replacement photo is ready');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await until(`!document.querySelector('[data-testid="checkout-step-continue-02"]').disabled`, 'Fulfilment is ready again');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').click()`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`, 'Review the updated agreement');
    await browser.evaluate(`(()=>{const agree=document.querySelector('[data-testid="rental-agreement-checkbox"]');if(!agree.checked)agree.click();const input=document.getElementById('co-sig');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Test Renter');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await browser.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`, 'Checkout is ready to submit the replacement photo');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`document.getElementById('co-checkout-photo')?.getClientRects().length > 0 && document.getElementById('co-checkout-photo-error')?.textContent.includes('Choose a different')`, 'A rejected upload returns to the required photo field');
    await until(`document.activeElement?.id === 'co-checkout-photo' && document.activeElement.getBoundingClientRect().bottom < innerHeight - 70`, 'Recovery brings the photo field into focus and above the mobile footer without manual scrolling');
    for (const width of [320, 390, 768]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride', { width, height: 844, mobile: width < 768, deviceScaleFactor: 1 });
      await browser.evaluate(`document.getElementById('co-checkout-photo').scrollIntoView({ block: 'center', behavior: 'instant' })`);
      const error = await browser.evaluate(`(() => {
        const field = document.getElementById('co-checkout-photo');
        const message = document.getElementById('co-checkout-photo-error');
        const box = message.getBoundingClientRect();
        return { role: message.getAttribute('role'), describedBy: field.getAttribute('aria-describedby').split(' ').includes(message.id), fits: box.top > 40 && box.bottom < innerHeight - 70 && box.left >= 0 && box.right <= innerWidth };
      })()`);
      assert.deepEqual(error, { role: 'alert', describedBy: true, fits: true }, `The photo recovery message fits and is associated with its input at ${width}px`);
      fs.writeFileSync(path.join(output, `checkout-photo-recovery-${width}.png`), Buffer.from((await browser.cmd('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    }
    await browser.cmd('Emulation.setDeviceMetricsOverride', { width: 320, height: 844, mobile: true, deviceScaleFactor: 1 });
    assert.equal(await browser.evaluate(`document.getElementById('co-checkout-photo').files.length`),0,'The rejected photo is cleared');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'Checkout cannot advance with a rejected photo');
    assert.equal(await browser.evaluate(`window.__photoStarts.length`),2,'A rejected photo never starts another payment');
    await browser.evaluate(`(() => {
      const input = document.getElementById('co-checkout-photo'), files = new DataTransfer();
      files.items.add(new File(['replacement'], 'new.png', { type: 'image/png' }));
      input.files = files.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'The replacement makes Details valid');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
    await until(`!document.querySelector('[data-testid="checkout-step-continue-02"]').disabled`,'The previously selected rental times are retained');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').click()`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`,'Replacement photo allows the renter to review agreements again');
    await browser.evaluate(`(() => {
      const agree = document.querySelector('[data-testid="rental-agreement-checkbox"]'), signature = document.getElementById('co-sig');
      if (!agree.checked) agree.click();
      if (!signature.value) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(signature, 'Test Renter');
        signature.dispatchEvent(new Event('input', { bubbles: true }));
      }
    })()`);
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`,'Replacement photo re-enables checkout after the existing requirements are met');
    await browser.evaluate(`(()=>{window.__deferPhoto=true;const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['next'], 'new.png', {type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
    await until(`document.getElementById('co-sig').value===''`, 'Replacing the photo invalidates the signed checkout context');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),true,'Unchanged legal terms retain consent across photo selection');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'A different photo cannot use the previous signature');
    await browser.evaluate(`(()=>{const agree=document.querySelector('[data-testid="rental-agreement-checkbox"]');if(!agree.checked)agree.click();const field=document.getElementById('co-sig');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field,'Test Renter');field.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await browser.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`, 'Fresh photo consent and signature enable payment');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    await until(`typeof window.__resolvePhoto==='function'`,'Replacement photo upload begins');
    await browser.evaluate(`(()=>{const input=document.getElementById('co-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Changed Renter');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await until(`document.getElementById('co-name')?.value==='Changed Renter'`,'The changed name reaches checkout');
    await browser.evaluate('window.__resolvePhoto()');
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').textContent.includes('Preparing')`,'Checkout finishes discarding the stale photo response');
    assert.equal(await browser.evaluate(`window.__photoStarts.length`),2,'No payment starts with a stale agreement after details change during upload');
    await browser.evaluate(`(()=>{window.__deferPhoto=false;const original=window.__action;window.__action=ref=>ref==='checkout.start'?async args=>{window.__deliveryPayment=args;throw Object.assign(Error('Server Error'),{data:{code:'DELIVERY_QUOTE_CHANGED',message:'Your delivery quote has changed. Please refresh it before paying.'}})}:original(ref);[...document.querySelectorAll('[data-testid="checkout-step-back-03"],[data-testid="checkout-summary-back-03"]')].find(button=>button.getClientRects().length).click()})()`);
    await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').click()`);
    await until(`!!document.getElementById('co-delivery-address')`,'Delivery address field appears');
    await browser.evaluate(`(()=>{const address=document.getElementById('co-delivery-address');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(address,'123 Fixture Street, London');address.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await until(`!!document.querySelector('[data-testid="checkout-delivery-quote"]')&&document.querySelector('[data-testid="checkout-delivery-terms"]')?.disabled===false`,'Delivery is quoted with the full address before accepting its terms');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').click()`);
    await until(`!document.querySelector('[data-testid="checkout-step-continue-02"]').disabled`,'Delivery details are complete');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').click()`);
    await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`,'Updated delivery price enables agreement');
    await browser.evaluate(`(()=>{document.querySelector('[data-testid="rental-agreement-checkbox"]').click();const input=document.getElementById('co-sig');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Changed Renter');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    await browser.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
    await until(`!document.querySelector('[data-testid="checkout-pay-button"]').disabled`,'Signed delivery quote can be submitted');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').click()`);
    try { await until(`document.querySelector('[data-testid="checkout-delivery-terms"]')?.checked===false`,'A price change during payment submission clears delivery consent'); }
    catch (error) { console.error(await browser.evaluate(`document.body.innerText`)); throw error; }
    assert.equal(await browser.evaluate(`window.__deliveryPayment?.address`),'123 Fixture Street, London, SW1A 1AA','Payment uses the same canonical delivery address as the signed quote');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'A changed delivery price cannot retain the signed payment attempt');
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing`});
    await until(`!!document.getElementById('co-checkout-photo')`,'A signed-in account without an owned photo is asked for one');
    assert.equal(await browser.evaluate(`document.getElementById('co-checkout-photo').required`),true,'A renter without an owned profile photo must upload one before continuing');
    assert.equal(await browser.evaluate(`document.getElementById('co-checkout-photo-help')?.textContent.trim()`),'Used to identify you at collection.','Details explains the purpose of the photo with concise field copy');
    assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-photo-consent"]')?.textContent??''`),/my profile and in chat after email verification/i,'Agreements retains explicit consent for the photo uses after verification');
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-account-benefits"]')`),false,'Signed-in accounts do not see guest account setup copy');
    assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-profile-photo"]')`),false,'The optional account photo uploader does not duplicate the required checkout upload');
    await browser.evaluate(`(()=>{window.__originalBitmap=window.createImageBitmap;window.createImageBitmap=()=>new Promise(resolve=>window.__finishScopedPhoto=async()=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;resolve(await window.__originalBitmap(canvas))});const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['phone'],'portrait.heic',{type:'image/heic'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);await until(`!!window.__finishScopedPhoto`,'The first account photo conversion is pending');await browser.evaluate(`(()=>{window.__accountOverride={token:'second-account-token',me:{_id:'second-account',email:'second@example.invalid',name:'Second Renter',phone:'+447700900123',address:'London SW1A 1AA',avatarUrl:null,idVerified:false,membershipActive:false},loading:false};const input=document.getElementById('co-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Trigger scope change');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await until(`document.getElementById('co-email').value==='second@example.invalid'`,'The second account is loaded');await browser.evaluate(`window.__finishScopedPhoto();window.createImageBitmap=window.__originalBitmap`);await wait(300);assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'A previous account photo conversion cannot satisfy the new account photo requirement');
    await browser.evaluate(`(()=>{delete window.__finishScopedPhoto;window.createImageBitmap=()=>new Promise(resolve=>window.__finishScopedPhoto=async()=>{const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;resolve(await window.__originalBitmap(canvas))});const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['phone'],'portrait.heic',{type:'image/heic'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);await until(`!!window.__finishScopedPhoto`,'The photo conversion is pending for the second email');await browser.evaluate(`(()=>{const input=document.getElementById('co-email');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'changed@example.invalid');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await browser.evaluate(`window.__finishScopedPhoto();window.createImageBitmap=window.__originalBitmap`);await wait(300);assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'A photo selected for a different email cannot satisfy checkout after the email changes');
    console.log('PASS checkout required photo: actual checkout blocks missing photo and sends a stable staged capability across retries.');return;
  }
  await until(`!!document.querySelector('[data-testid="checkout-pay-button"]')`,'Checkout page renders');await until(`!!document.querySelector('[data-testid="checkout-security-quote-status"]')`,'Security quote loading state renders');const initialSecurity=await browser.evaluate(`document.querySelector('[data-testid="refundable-security"]').innerText`);assert.match(initialSecurity,/Updating price…/i,'Initial security state identifies the pending price');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-security-quote-status"]')?.getAttribute('role')`),'status','Price updates are announced to assistive technology');assert.doesNotMatch(initialSecurity,/QUOTE UPDATING|Calculating security terms/i,'The former security jargon is absent');assert.doesNotMatch(initialSecurity,/£0\.00|Previous refundable deposit|Previous card authorisation/i,'Initial quote does not show misleading zero-valued previous security amounts');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Payment stays disabled while the first security quote loads');await until(`document.querySelector('[data-testid="checkout-due"]')?.textContent.includes('270')`,'Synthetic price quote loads');await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').scrollIntoView({block:'center',behavior:'instant'})`);await until(`(()=>{const img=document.querySelectorAll('[data-testid="checkout-summary-item"] img')[1];return img?.naturalWidth>0&&img.currentSrc.endsWith('/fixture/sony-24-70mm-lens.jpg')})()`,'The real 24–70mm listing photo loads separately from the camera photo');assert.notEqual(await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-summary-item"] img')[0].currentSrc`),await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-summary-item"] img')[1].currentSrc`),'Each checkout item shows its own listing image');
  const breakdown = await browser.evaluate(`(() => {
    const row = document.querySelector('[data-testid="checkout-free-cancellation"]');
    const link = row.querySelector('a');
    link.focus();
    return {
      inCalculation: !!row.closest('[data-testid="checkout-calculation"]'),
      directlyBeforeTotal: row.parentElement.lastElementChild === row && !!row.parentElement.nextElementSibling?.querySelector('[data-testid="checkout-due"]'),
      count: document.querySelectorAll('[data-testid="checkout-itemized-subtotal"] > li').length,
      label: [...link.querySelectorAll('span, strong')].map(element => element.innerText).join(' '),
      height: link.getBoundingClientRect().height,
      focusable: document.activeElement === link,
      href: link.getAttribute('href'),
      stockWidget: !!document.querySelector('[data-testid="cart-stock-check"]'),
      glyph: document.querySelector('[data-testid="checkout-money-glyph"]').getAttribute('aria-hidden'),
    };
  })()`);
  assert.deepEqual(breakdown,{inCalculation:true,directlyBeforeTotal:true,count:2,label:'Cancellation protection Free',height:44,focusable:true,href:`/legal/cancellation?version=${currentCheckoutLegalVersion}`,stockWidget:false,glyph:'true'});
  assert.deepEqual(await browser.evaluate(`['01','02','03'].map(n=>document.querySelector('[data-testid="checkout-step-heading-'+n+'"]')?.closest('section').hidden)`),[false,true,true],'Checkout starts with details only');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-account-benefits"]')?.textContent`),/we create your account automatically.*verify your email/i,'Checkout clearly explains automatic renter-account creation from the supplied details');
  assert.deepEqual(await browser.evaluate(`['01','02','03'].map(n=>document.querySelector('[data-testid="checkout-progress-'+n+'"] [aria-hidden="true"]')?.textContent)`),['1','2','3'],'The checkout progress circles show concise step numbers');
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  const mobileProgressSpacing = await browser.evaluate(`(()=>{
    const progress=document.querySelector('[data-testid="checkout-progress"]').getBoundingClientRect();
    const help=document.querySelector('[data-testid="checkout-gaffer-help"]');
    const helpBox=help.getBoundingClientRect();
    const heading=document.querySelector('[data-testid="checkout-step-heading-01"]');
    const header=heading.closest('header');
    const details=heading.closest('section').getBoundingClientRect();
    return {gapToDetails:details.top-progress.bottom,helpHeight:helpBox.height,helpFits:helpBox.left>=0&&helpBox.right<=innerWidth,inHeading:help.closest('header')===header,noExtraRow:help.parentElement===header};
  })()`);
  assert(mobileProgressSpacing.helpFits&&mobileProgressSpacing.helpHeight>=44&&mobileProgressSpacing.inHeading&&mobileProgressSpacing.noExtraRow&&mobileProgressSpacing.gapToDetails>=8&&mobileProgressSpacing.gapToDetails<=28,`The mobile Gaffer action sits in the Details heading and leaves no standalone action row: ${JSON.stringify(mobileProgressSpacing)}`);
  assert.equal(await browser.evaluate(`(()=>{
    const help=document.querySelector('[data-testid="checkout-gaffer-help"]');
    let keepsFocus=false;
    window.addEventListener("dbc:open-gaffer-chat",event=>{keepsFocus=event.detail?.returnFocus===help},{once:true});
    help.focus();
    help.click();
    return keepsFocus;
  })()`),true,'The real checkout help button hands Gaffer its focus-return target');
  for (const width of [320,390]) {
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:true});
    const mobileSteps=await browser.evaluate(`(()=>{const root=document.querySelector('[data-testid="checkout-progress"]'),buttons=[...root.querySelectorAll('button')],labels=buttons.map(button=>{const text=button.querySelector('span:last-child'),circle=button.querySelector('[aria-hidden="true"]'),labelBox=text.getBoundingClientRect(),circleBox=circle.getBoundingClientRect();return{name:button.getAttribute('aria-label'),text:text.textContent.trim(),labelWidth:labelBox.width,labelTop:labelBox.top,circleBottom:circleBox.bottom,left:labelBox.left,right:labelBox.right}});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,labels}})()`);
    assert(mobileSteps.scrollWidth<=width&&mobileSteps.labels.every((label,index)=>label.labelWidth>1&&label.right<=width&&label.left>=0&&label.labelTop>=label.circleBottom-1&&label.text===['Details','Fulfilment','Agreements'][index]),`Mobile checkout keeps each named step visible beneath its progress marker at ${width}px: ${JSON.stringify(mobileSteps)}`);
    const compactHelp=await browser.evaluate(`(()=>{const button=document.querySelector('[data-testid="checkout-gaffer-help"]'),box=button.getBoundingClientRect(),section=button.closest('section'),glyph=section?.querySelector('[data-testid="checkout-step-glyph-01"]');return{height:box.height,width:box.width,right:box.right,insideHeading:button.closest('header')===section?.querySelector('header'),profileGlyphDisplay:getComputedStyle(glyph).display,scrollWidth:document.documentElement.scrollWidth}})()`);
    assert(compactHelp.height>=44&&compactHelp.width>=44&&compactHelp.right<=width&&compactHelp.insideHeading&&compactHelp.profileGlyphDisplay!=='none'&&compactHelp.scrollWidth<=width,`The compact Gaffer action and decorative account glyph fit at ${width}px: ${JSON.stringify(compactHelp)}`);
  }
  for (const width of [768,1440]) {
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:false});
    const wideDetails=await browser.evaluate(`(()=>({help:getComputedStyle(document.querySelector('[data-testid="checkout-gaffer-help"]')).display,glyph:getComputedStyle(document.querySelector('[data-testid="checkout-step-glyph-01"]')).display}))()`);
    assert.notEqual(wideDetails.help,'none',`The in-flow help action remains accessible on tablet and desktop checkout at ${width}px`);
    assert.notEqual(wideDetails.glyph,'none',`The decorative Details glyph remains on the wider layout at ${width}px`);
  }
  assert.equal(await browser.evaluate(`(()=>{const button=document.querySelector('[data-testid="checkout-progress-01"]'),label=button.querySelector('span:last-child'),box=label.getBoundingClientRect();return button.getAttribute('aria-label')==='Go to Details'&&label.textContent.trim()==='Details'&&box.width<=1&&button.getBoundingClientRect().width>=44})()`),true,'The compact desktop header retains an accessible step name and usable target');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-summary-fulfilment"]')?.textContent||''`),/Fulfilment.*Pick up in Trafalgar Square/i,'The order summary clearly names the selected collection location');
  const summaryImage=await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="checkout-summary-item"]'),image=card?.querySelector('img'),photo=image?.getBoundingClientRect(),bounds=card?.getBoundingClientRect();return{width:photo?.width,inside:!!photo&&!!bounds&&photo.left>=bounds.left&&photo.right<=bounds.right,cardFits:card?.scrollWidth<=card?.clientWidth+1}})()`);
  assert(summaryImage.width>=120&&summaryImage.inside&&summaryImage.cardFits,`Desktop summary photos have the prominence of the reference without overflowing: ${JSON.stringify(summaryImage)}`);
  for(const width of [320,390,1440]){
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});
    const layout=await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="checkout-summary-item"]'),image=card.querySelector('img'),title=card.querySelector('div > div > span'),original=title.textContent;title.textContent='LongProfessionalCinemaCameraKitWithExtremelyLongUnbrokenListingName';const result={page:document.documentElement.scrollWidth,card:card.scrollWidth,cardWidth:card.clientWidth,image:image.getBoundingClientRect().toJSON(),title:title.getBoundingClientRect().toJSON()};title.textContent=original;return result})()`);
    assert(layout.page<=width&&layout.card<=layout.cardWidth+1&&layout.image.right<=layout.title.left+1,`A long listing title and its photo remain contained at ${width}px: ${JSON.stringify(layout)}`);
    const totalLayout=await browser.evaluate(`(()=>{const value=document.querySelector('[data-testid="checkout-due"]'),row=value.parentElement,label=row.firstElementChild,box=row.getBoundingClientRect(),left=label.getBoundingClientRect(),right=value.getBoundingClientRect();return {contained:left.left>=box.left&&right.right<=box.right,distinct:left.right<=right.left,amount:value.textContent}})()`);
    assert(totalLayout.contained&&totalLayout.distinct&&totalLayout.amount.includes('270'),`The quoted total remains readable without overlap at ${width}px: ${JSON.stringify(totalLayout)}`);
    const summaryClip=await browser.evaluate(`(() => {
      const card=document.querySelector('[data-testid="checkout-summary"]');
      const box=card.getBoundingClientRect();
      return {x:Math.floor(box.left+scrollX),y:Math.floor(box.top+scrollY),width:Math.ceil(box.width),height:Math.ceil(box.height),scale:1};
    })()`);
    const summaryShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:summaryClip});
    fs.writeFileSync(path.join(output,`checkout-itemized-summary-${width}.png`),Buffer.from(summaryShot.data,'base64'));

  }
  assert.deepEqual(await browser.evaluate(`['01','02','03'].map(n=>document.querySelector('[data-testid="checkout-step-heading-'+n+'"]').closest('section').hidden)`),[false,true,true],'Only the current checkout screen is visible');
  assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid="checkout-agreement-options"]')).display`),'none','Agreement-only options do not clutter the details screen');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').textContent`),/Continue to fulfilment/i,'The first action names the next step');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-back-01"]').getAttribute('href')`),'/cart','The first step has a real link back to the basket');
  for(const width of [390,1440]){
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});
    await browser.evaluate(`window.scrollTo(0,0)`);
    await wait(100);
    const contactLayout=await browser.evaluate(`(()=>{const row=document.querySelector('[data-testid="checkout-contact-row"]'),fields=[...row.children].filter(field=>field.querySelector('input')),boxes=fields.map(field=>{const r=field.getBoundingClientRect(),label=field.querySelector('label').getBoundingClientRect(),input=field.querySelector('input').getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,labelLeft:label.left,labelBottom:label.bottom,inputLeft:input.left,inputTop:input.top}});return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,boxes}})()`);
    assert.equal(contactLayout.boxes.length,3,`All contact fields remain present at ${width}px`);
    const [emailBox, nameBox, phoneBox] = contactLayout.boxes;
    assert(contactLayout.scrollWidth<=width && nameBox.top>=emailBox.bottom-1 && phoneBox.top>=nameBox.bottom-1,
      `Email, name and phone stack cleanly at ${width}px: ${JSON.stringify(contactLayout)}`);
    assert(contactLayout.boxes.every(box=>Math.abs(box.labelLeft-box.inputLeft)<1&&box.labelBottom<=box.inputTop+2),`Contact labels sit above values in each glass field at ${width}px: ${JSON.stringify(contactLayout)}`);
    assert(contactLayout.boxes.every(box=>Math.abs(box.left-emailBox.left)<1&&Math.abs(box.right-emailBox.right)<1),`Contact fields align to one column at ${width}px`);
    const screenshot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(output,`checkout-details-reference-${width}.png`),Buffer.from(screenshot.data,'base64'));
  }
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
  await wait(900);
  const detailsNavigation=await browser.evaluate(`(()=>{const back=document.querySelector('[data-testid="checkout-step-back-01"]').getBoundingClientRect(),next=document.querySelector('[data-testid="checkout-step-continue-01"]').getBoundingClientRect();return{back:back.toJSON(),next:next.toJSON(),overflow:document.documentElement.scrollWidth>innerWidth}})()`);
  assert(!detailsNavigation.overflow&&detailsNavigation.back.height>=44&&detailsNavigation.next.height>=44&&detailsNavigation.back.right<=detailsNavigation.next.left&&detailsNavigation.next.right<=320,`Basket and continue actions fit without overlap on mobile: ${JSON.stringify(detailsNavigation)}`);
  await browser.evaluate(`document.querySelector('[data-testid="checkout-step-back-01"]').scrollIntoView({block:'center',behavior:'instant'})`);
  fs.writeFileSync(path.join(output,'checkout-details-navigation-320.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  assert.deepEqual(await browser.evaluate(`(()=>({name:document.querySelector('#co-name').autocomplete,phoneType:document.querySelector('#co-phone').type,phoneAutocomplete:document.querySelector('#co-phone').autocomplete}))()`),{name:'name',phoneType:'tel',phoneAutocomplete:'tel'},'Checkout supports mobile phone keyboards and contact autofill');
  assert.deepEqual(await browser.evaluate(`['co-email','co-name','co-phone','co-billing-address','co-billing-postcode'].map(id=>document.getElementById(id).required)`),[true,true,true,true,true],'Contact, billing address and postcode are required');
  assert.deepEqual(await browser.evaluate(`['01','02','03'].map(step=>{const heading=document.querySelector('[data-testid="checkout-step-heading-'+step+'"]');return [heading.tagName,heading.getAttribute('tabindex'),heading.closest('section').getAttribute('aria-labelledby')===heading.id]})`),[['H2','-1',true],['H2','-1',true],['H2','-1',true]],'Each screen is named by a heading that receives navigation focus without adding a redundant tab stop');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-account-benefits"]').textContent`),/create your account automatically.*verify your email to chat with us and request changes/i,'Guest checkout creates the renter account automatically from checkout details');
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-contact-row"] input[type="password"], [data-testid="checkout-contact-row"] input[name*="account"]')`),false,'Guest checkout does not require a separate account creation step');
  assert.equal(await browser.evaluate(`document.getElementById('co-phone').placeholder`),'e.g. +44 7700 900123','The phone field shows a clear example rather than a purpose in place of a format');
  assert.deepEqual(await browser.evaluate(`['co-billing-address','co-billing-postcode'].map(id=>document.getElementById(id).autocomplete)`),['billing street-address','billing postal-code'],'Billing and delivery estimates use distinct address autofill contexts');
  for(const width of [320,390]){await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:true});const sizes=await browser.evaluate(`['co-email','co-name','co-phone','co-billing-address','co-billing-postcode','co-sig'].map(id=>parseFloat(getComputedStyle(document.getElementById(id)).fontSize))`);assert(sizes.every(size=>size>=16),`Mobile checkout text fields avoid automatic focus zoom at ${width}px: ${sizes}`);const help=await browser.evaluate(`(()=>{const node=document.querySelector('[data-testid="checkout-billing-help"]'),style=getComputedStyle(node),box=node.getBoundingClientRect();return {size:parseFloat(style.fontSize),color:style.color,left:box.left,right:box.right}})()`);assert(help.size>=12&&help.left>=0&&help.right<=width&&help.color.includes('0.7'),`Billing guidance stays readable and contained at ${width}px: ${JSON.stringify(help)}`)}
  for(const width of [320,390,768,1440]){
   await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<768});
   await wait(100);
   const heading=await browser.evaluate(`(()=>{const button=document.querySelector('[data-testid="checkout-step-heading-01"]').closest('header'),label=button.querySelector('div.min-w-0'),glyph=button.querySelector('[data-testid="checkout-step-glyph-01"]'),help=button.querySelector('[data-testid="checkout-gaffer-help"]');const b=button.getBoundingClientRect(),l=label.getBoundingClientRect(),g=glyph.getBoundingClientRect(),h=help?.getBoundingClientRect();return {viewport:innerWidth,pageWidth:document.documentElement.scrollWidth,buttonLeft:b.left,buttonRight:b.right,labelLeft:l.left,labelRight:l.right,glyphLeft:g.left,glyphRight:g.right,labelWidth:l.width,glyphWidth:g.width,glyphDisplay:getComputedStyle(glyph).display,helpLeft:h?.left,helpRight:h?.right,helpHeight:h?.height}})()`);
   const mobileHeading=width<640;
   assert(heading.pageWidth<=width&&heading.buttonLeft>=-1&&heading.buttonRight<=width+1&&heading.labelWidth>0&&heading.labelLeft>=heading.buttonLeft-1&&heading.labelRight<=heading.glyphLeft+1&&heading.glyphWidth>0&&heading.glyphDisplay!=='none'&&heading.glyphRight<=width+1&&(!mobileHeading||heading.helpHeight>=44&&heading.helpLeft>=heading.labelRight-1&&heading.helpRight<=heading.glyphLeft+1),`Checkout Details heading keeps the decorative glyph and Gaffer action separate within ${width}px: ${JSON.stringify(heading)}`);
  }
  await browser.cmd('Emulation.clearDeviceMetricsOverride');
  assert.deepEqual(await browser.evaluate(`(()=>{const address=document.getElementById('co-billing-address'),postcode=document.getElementById('co-billing-postcode'),group=address.closest('fieldset');return{legend:group?.querySelector('legend')?.textContent,shared:postcode.closest('fieldset')===group,label:document.querySelector('label[for="co-billing-address"]')?.textContent}})()`),{legend:'Billing address',shared:true,label:'Address *'},'Billing fields form one clearly labelled accessible group');
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  const compactAddress=await browser.evaluate(`(()=>{const address=document.getElementById('co-billing-address'),phone=document.getElementById('co-phone');return{rows:address.rows,addressHeight:address.parentElement.getBoundingClientRect().height,phoneHeight:phone.parentElement.getBoundingClientRect().height,addressInput:address.getBoundingClientRect().height,phoneInput:phone.getBoundingClientRect().height,lineHeight:getComputedStyle(address).lineHeight}})()`);
  assert(compactAddress.rows===1&&compactAddress.addressHeight<=compactAddress.phoneHeight+2,`An empty billing address uses the reference's compact field height: ${JSON.stringify(compactAddress)}`);
  const addressGrowth=await browser.evaluate(`(()=>{const input=document.getElementById('co-billing-address');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'123 Fixture Street\\nLondon\\nSW1A 1AA');input.dispatchEvent(new Event('input',{bubbles:true}));return{client:input.clientHeight,scroll:input.scrollHeight}})()`);
  assert(addressGrowth.scroll<=addressGrowth.client+1,`A multiline billing address remains fully readable: ${JSON.stringify(addressGrowth)}`);
  assert.equal(await browser.evaluate(`!!document.getElementById('co-delivery-preview-heading')`),false,'Details do not duplicate delivery options');
  assert.deepEqual(await browser.evaluate(`['02','03'].map(n=>document.querySelector('[data-testid="checkout-progress-'+n+'"]').disabled)`),[true,true],'Incomplete details cannot be bypassed through progress navigation');
  assert.equal(await browser.evaluate(`(()=>{const glyph=document.querySelector('[data-testid="checkout-step-glyph-01"]');return glyph?.getAttribute('aria-hidden')==='true'&&getComputedStyle(glyph).animationName!=='none'})()`),true,'The active details glyph animates decoratively');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'Details must be completed before continuing');
  const disabledContrast=await browser.evaluate(`(()=>{const button=document.querySelector('[data-testid="checkout-step-continue-01"]'),style=getComputedStyle(button),rgb=value=>value.match(/[\\d.]+/g).slice(0,3).map(Number),luminance=value=>rgb(value).map(channel=>channel/255).map(channel=>channel<=.04045?channel/12.92:((channel+.055)/1.055)**2.4).reduce((sum,channel,index)=>sum+channel*[.2126,.7152,.0722][index],0),foreground=luminance(style.color),background=luminance(style.backgroundColor);return {ratio:(Math.max(foreground,background)+.05)/(Math.min(foreground,background)+.05),opacity:Number(style.opacity),color:style.color,background:style.backgroundColor}})()`);
  assert(disabledContrast.ratio>=4.5&&disabledContrast.opacity===1,`Disabled checkout action remains legible: ${JSON.stringify(disabledContrast)}`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-progress"] [aria-current="step"]')?.textContent.includes('Details')`),true,'Progress initially identifies the details step');
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-progress"] [aria-current="step"]').length`),1,'Only one checkout step is current');
  await browser.evaluate(`document.documentElement.style.setProperty('--font-inter','"Checkout Fixture Sans", sans-serif')`);
  assert.match(await browser.evaluate(`getComputedStyle(document.querySelector('label[for="co-email"]')).fontFamily`),/Checkout Fixture Sans/,'Checkout details labels use the readable sans font instead of the HUD mono font');
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-email','renter@example.invalid extra'],['co-name','Test Renter'],['co-billing-address','123 Fixture Street, London SW1A 1AA']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'Malformed email cannot complete checkout details');
  assert.equal(await browser.evaluate(`document.getElementById('co-email').getAttribute('aria-invalid')`),'true','Invalid email is announced to assistive technology');
  assert.match(await browser.evaluate(`document.getElementById('co-email-error')?.textContent`),/one valid email/i);
  await browser.evaluate(`(()=>{const input=document.getElementById('co-email');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'renter@example.invalid');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'A missing phone cannot complete checkout details');
  await browser.evaluate(`(()=>{const input=document.getElementById('co-phone');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'12');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'An invalid phone cannot complete checkout details');
  assert.equal(await browser.evaluate(`document.getElementById('co-phone').getAttribute('aria-invalid')`),'true','Invalid phone is announced to assistive technology');
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-account-setup"]')`),false,'Checkout does not offer a duplicate optional account setup flow');
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-email','renter@example.invalid'],['co-name','Test Renter'],['co-phone','07123456789'],['co-billing-address','123 Fixture Street, London SW1A 1AA'],['co-billing-postcode','SW1A 1AA']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'Complete contact details without a profile photo remain blocked even when the setting says false');
  assert.match(await browser.evaluate(`document.getElementById('checkout-step-guidance-01')?.textContent??''`),/profile photo/i,'The missing-photo requirement explains why continuation is blocked');
  await browser.evaluate(`(()=>{const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['fixture-photo'],'profile.png',{type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'A valid profile photo completes checkout details');
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-billing-address','12 Example Street, Berlin'],['co-billing-postcode','10115']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'A non-UK billing postal code does not block collection');
  assert.equal(await browser.evaluate(`!!document.getElementById('co-delivery-preview-heading')`),false,'A non-UK billing code does not show a delivery quote on details');
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-billing-address','1 High St'],['co-billing-postcode','SW1A 1AA']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'A short street address and separate postcode complete the billing address');
  await browser.evaluate(`(()=>{const original=window.__action;window.__action=ref=>ref==='sync.refreshCartStock'?async args=>({checkedAt:Date.now(),lines:args.items.map(()=>({ok:true}))}):original(ref);document.querySelector('[data-testid="checkout-step-continue-01"]').click()})()`);
  await until(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'Delivery prices load automatically on fulfilment');
  await until(`!document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Add one rental day"]').disabled`,'A current authoritative quote enables duration changes');
  await browser.evaluate(`document.querySelector('[data-testid="cart-duration-control"] button[aria-label^="Add one rental day"]').click()`);
  await until(`window.__actions.some(call=>call.ref==='checkout.priceQuote'&&call.args.customerEmail==='renter@example.invalid'&&call.args.items.some(item=>item.end===Date.parse('2030-11-08T00:00:00Z')))`,'Duration offer requests a price using the corrected guest email');
  assert.deepEqual(await browser.evaluate(`(()=>{const quote=window.__actions.filter(call=>call.ref==='delivery.quote').at(-1);return quote.args.groups.map(group=>group.listingIds)})()`),[['listing-camera','listing-lens']],'Items in the same rental period are quoted together, not as separate deliveries');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').getAttribute('aria-pressed')`),'true','An estimate never selects delivery automatically');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]').innerText`),/One-way delivery[\s\S]*£6\.00[\s\S]*Delivery \+ collection[\s\S]*£12\.00/);
  await browser.evaluate(`(()=>{window.__realDeliveryClock=Date.now;Date.now=()=>window.__realDeliveryClock()+61000;const input=document.getElementById('co-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Test Renter Updated');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'An expired estimate disappears even if the expiry timer was delayed');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').getAttribute('aria-pressed')`),'true','Expiry does not select delivery');
  await browser.evaluate(`(()=>{Date.now=window.__realDeliveryClock;const input=document.getElementById('co-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Test Renter');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'The preview remains usable after restoring the test clock');
  for(const width of [390,1440]){
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
    await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]').scrollIntoView({block:'center',behavior:'instant'})`);
    await until(`(()=>{const panel=document.querySelector('[data-testid="checkout-step-heading-02"]')?.closest('section');const preview=document.querySelector('[data-testid="checkout-delivery-auto-preview"]');if(!panel||!preview||panel.hidden)return false;const rect=preview.getBoundingClientRect(),style=getComputedStyle(panel);return Number(style.opacity)>.99&&style.visibility==='visible'&&rect.width>0&&rect.height>0&&rect.left<innerWidth&&rect.right>0&&rect.top<innerHeight&&rect.bottom>0})()`, `The ${width}px delivery preview is settled and in view`);
    fs.writeFileSync(path.join(output,`checkout-auto-delivery-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  }
  await browser.evaluate(`(()=>{const original=window.__action;window.__savedDeliveryAction=original;window.__action=ref=>ref==='delivery.quote'?async args=>{if(args.postcode.replace(/\\s/g,'').toUpperCase()==='EC1A1BB')await new Promise(resolve=>setTimeout(resolve,1400));const result=await original(ref)(args);const fee=args.postcode.replace(/\\s/g,'').toUpperCase()==='EC1A1BB'?66:7;return {...result,fee:fee*2,groups:result.groups.map(group=>({...group,fee:fee*2,oneWayFee:fee,roundTripFee:fee*2}))}}:original(ref);for(const [id,value] of [['co-billing-address','10 Fixture Street, London'],['co-billing-postcode','EC1A 1BB']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  await until(`document.body.innerText.includes('Checking delivery prices')`,'Old postcode quote starts');
  await browser.evaluate(`(()=>{const input=document.getElementById('co-billing-postcode');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'WC2N 5EJ');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£7.00')`,'New postcode quote wins');
  await wait(1600);
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]').innerText`),/£7\.00[\s\S]*£14\.00/,'A late response for an older postcode cannot replace the current estimate');
  await browser.evaluate(`(()=>{const original=window.__savedDeliveryAction;let first=true;window.__action=ref=>ref==='delivery.quote'?async args=>{if(first){first=false;await new Promise(resolve=>window.__releaseOldDelivery=resolve);const result=await original(ref)(args);return {...result,fee:198,groups:result.groups.map(group=>({...group,fee:198,oneWayFee:99,roundTripFee:198}))}}return original(ref)(args)}:original(ref);const input=document.getElementById('co-billing-postcode');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'EC1A 1BB');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`typeof window.__releaseOldDelivery==='function'`,'First A quote is in flight');
  await browser.evaluate(`(()=>{const input=document.getElementById('co-billing-postcode'),set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(input,'WC2N 5EJ');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await wait(80);
  await browser.evaluate(`(()=>{const input=document.getElementById('co-billing-postcode'),set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;set.call(input,'EC1A 1BB');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await wait(80);
  await browser.evaluate(`window.__releaseOldDelivery()`);
  await wait(80);
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText||''`),/£99\.00/,'An A→B→A postcode change cannot revive the first A response');
  await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£6.00')`,'Returning to A starts a fresh quote');
  await browser.evaluate(`(()=>{window.__action=window.__savedDeliveryAction;const input=document.getElementById('co-billing-postcode');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'SW1A 1AA');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£6.00')`,'The restored postcode obtains a fresh estimate');
  await browser.evaluate(`(()=>{window.__originalCartFixture=window.__cartLines.map(line=>({...line}));const original=window.__action;window.__dateAction=original;let first=true;window.__action=ref=>ref==='delivery.quote'?async args=>{if(first){first=false;await new Promise(resolve=>window.__releaseOldDatesQuote=resolve);const result=await original(ref)(args);return {...result,fee:198,groups:result.groups.map(group=>({...group,fee:198,oneWayFee:99,roundTripFee:198}))}}return original(ref)(args)}:original(ref);window.__setCartFixture(window.__originalCartFixture.map(line=>({...line,end:'2030-11-08'})))})()`);
  await until(`typeof window.__releaseOldDatesQuote==='function'`,'First date quote is in flight');
  await browser.evaluate(`window.__setCartFixture(window.__originalCartFixture.map(line=>({...line,end:'2030-11-09'})))`);
  await wait(80);
  await browser.evaluate(`window.__setCartFixture(window.__originalCartFixture.map(line=>({...line,end:'2030-11-08'})))`);
  await wait(80);
  await browser.evaluate(`window.__releaseOldDatesQuote()`);
  await wait(80);
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText||''`),/£99\.00/,'Returning to rental dates cannot revive their first quote');
  await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£6.00')`,'Returning to rental dates obtains a fresh quote');
  await browser.evaluate(`(()=>{window.__action=window.__dateAction;window.__setCartFixture(window.__originalCartFixture)})()`);
  await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£6.00')`,'Original dates obtain a fresh quote');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-step-back-02"]').click()`);
  await browser.evaluate(`(()=>{const input=document.getElementById('co-billing-address');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'A postcode alone cannot replace the billing address');
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-billing-address','SW1A 1AA / SW1A1AA'],['co-billing-postcode','SW1A 1AA']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'Repeating the postcode cannot satisfy the billing address');
  assert.match(await browser.evaluate(`document.getElementById('checkout-step-guidance-01')?.textContent??''`),/full billing address/i,'Billing guidance identifies the missing address');
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-billing-address','1 High St SW1A 1AA'],['co-billing-postcode','EC1A 1BB']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'Conflicting billing postcodes still block continuation');
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-billing-address','123 Fixture Street, London'],['co-billing-postcode','1']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`),true,'One-character billing postcode cannot pass the details step');
  assert.match(await browser.evaluate(`document.getElementById('checkout-step-guidance-01')?.textContent??''`),/valid billing postcode/i,'Invalid postcode guidance explains what to fix');
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-billing-address','123 Fixture Street, London SW1A 1AA'],['co-billing-postcode','SW1A 1AA']]){const input=document.getElementById(id),prototype=input.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  assert.equal(await browser.evaluate(`!!document.getElementById('co-delivery-preview-heading')`),false,'Delivery options appear only on fulfilment');
  await browser.evaluate(`(()=>{const phone=document.getElementById('co-phone');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(phone,'12');phone.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'Invalid contact details prevent advancing');
  assert.match(await browser.evaluate(`document.getElementById('checkout-step-guidance-01')?.textContent??''`),/valid phone number/i,'The disabled Continue button explains the invalid phone');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').getAttribute('aria-describedby')`),'checkout-step-guidance-01','The explanation is linked to the blocked action');
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await browser.evaluate(`document.getElementById('checkout-step-guidance-01').scrollIntoView({block:'center',behavior:'instant'})`);
  fs.writeFileSync(path.join(output,'checkout-details-guidance-390.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await browser.evaluate(`(()=>{const phone=document.getElementById('co-phone');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(phone,'07123456789');phone.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'Corrected details unlock the next step');
  assert.equal(await browser.evaluate(`!!document.getElementById('checkout-step-guidance-01')`),false,'Resolved guidance disappears when details are valid');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
  await until(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'Fulfilment offers both estimates');
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-delivery-postcode-editor"]')`),false,'Pickup does not repeat the postcode already entered in Details');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]')?.getAttribute('aria-pressed')`),'true','Pickup remains selected by default');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]')?.getAttribute('aria-pressed')`),'false','Delivery stays optional until selected');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-optional-label"]')?.textContent.trim()`),'Delivery options (optional)','Both estimates are explicitly presented as an optional upsell');
  assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('[data-testid="checkout-delivery-auto-preview"] button')].map(button=>button.querySelector('span:not([aria-hidden]) > span')?.textContent.trim())`),['One-way delivery','Delivery + collection'],'Both one-way and round-trip estimates remain visible');
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:1440,height:1100,deviceScaleFactor:1,mobile:false});
  await browser.evaluate(`window.scrollTo(0,0)`);
  await wait(250);
  fs.writeFileSync(path.join(output,'checkout-pickup-default-with-delivery-upsell-1440.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await browser.evaluate(`window.scrollTo(0,0)`);
  await wait(250);
  fs.writeFileSync(path.join(output,'checkout-pickup-default-with-delivery-upsell-390.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false})).data,'base64'));
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"] button').click()`);
  await until(`document.querySelector('[data-testid="delivery-legs-one_way"]')?.getAttribute('aria-pressed')==='true'`,'Selecting one-way estimate chooses delivery');
  await until(`document.activeElement?.dataset.testid==='delivery-legs-one_way'`,'Focus follows the selected delivery option after its preview disappears');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-postcode-source"]')?.textContent??''`),/SW1A 1AA/,'Delivery reuses the postcode from Details for its quote');
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-delivery-postcode-editor"]')`),false,'Delivery does not ask for a second postcode unless the renter chooses to change it');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-postcode-source"] button').click()`);
  assert.equal(await browser.evaluate(`document.querySelector('#co-delivery-postcode')?.value`),'SW1A 1AA','The optional delivery-postcode editor starts with the saved Details postcode');
  await until(`document.activeElement?.id==='co-delivery-postcode'`,'Changing the delivery postcode moves focus to the new input');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-use-billing-postcode"]').click()`);
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-delivery-postcode-editor"]')`),false,'The renter can return to the Details postcode without losing checkout state');
  await until(`document.activeElement?.id==='co-change-delivery-postcode'`,'Returning to the Details postcode moves focus back to its edit button');
  await browser.evaluate(`(()=>{const original=window.__action;window.__legAction=original;let first=true;window.__action=ref=>ref==='delivery.quote'?async args=>{if(first){first=false;await new Promise(resolve=>window.__releaseOldLegQuote=resolve);const result=await original(ref)(args);return {...result,fee:198,groups:result.groups.map(group=>({...group,fee:198,oneWayFee:99,roundTripFee:198}))}}return original(ref)(args)}:original(ref);document.querySelector('[data-testid="delivery-legs-round_trip"]').click()})()`);
  await until(`typeof window.__releaseOldLegQuote==='function'`,'First round-trip quote is in flight');
  await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-one_way"]').click()`);
  await wait(80);
  await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-round_trip"]').click()`);
  await wait(80);
  await browser.evaluate(`window.__releaseOldLegQuote()`);
  await wait(80);
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-round_trip"]')?.innerText||''`),/£198\.00/,'Returning to a delivery leg cannot revive the first quote');
  await until(`document.querySelector('[data-testid="delivery-legs-round_trip"]')?.innerText.includes('£12.00')`,'Returning to round trip obtains a fresh quote');
  await browser.evaluate(`window.__action=window.__legAction`);
  await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-round_trip"]').click();document.querySelector('[data-testid="fulfilment-pickup"]').click();document.querySelector('[data-testid="checkout-progress-01"]').click()`);
  await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
  assert.deepEqual(await browser.evaluate(`['01','02','03'].map(n=>document.querySelector('[data-testid="checkout-step-heading-'+n+'"]')?.closest('section').hidden)`),[true,false,true],'Continuing opens fulfilment and collapses details');
  await until(`document.activeElement?.getAttribute('data-testid')==='checkout-step-heading-02'`,'Keyboard focus follows the new checkout screen');
  assert.deepEqual(await browser.evaluate(`['01','02','03'].map(n=>document.querySelector('[data-testid="checkout-step-heading-'+n+'"]').closest('section').hidden)`),[true,false,true],'Fulfilment replaces the details screen');
  assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid="checkout-agreement-options"]')).display`),'none','Agreement-only options do not clutter fulfilment');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-step-back-02"]').click()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-heading-01"]').closest('section').hidden`),false,'Back returns to details');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').click()`);
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-back-02"]').textContent`),/Back to details/i,'The back action names its destination');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-heading-02"]').closest('section').hidden`),false,'Progress navigation returns to fulfilment when details are complete');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-progress"] [aria-current="step"]')?.textContent.includes('Fulfilment')`),true,'Progress follows the active fulfilment step');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-heading-02"]').closest('header').textContent`),/Choose how and when to receive your rental/,'Fulfilment uses the concise reference subtitle');
  assert.match(await browser.evaluate(`document.querySelector('#checkout-schedule-heading').parentElement.textContent`),/Pickup, return & delivery: 09:00–22:00, every day · London time/,'Operating hours and time zone remain visible beside the schedule');
  await until(`!!document.querySelector('[data-testid="checkout-free-cancellation"]')`,'The quote settles after details change');
  assert.deepEqual(await browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="checkout-item-thumbnail"] img')).map(image=>image.getAttribute('src'))`),['/fixture/sony-fx3-16-35mm-kit.jpg','/fixture/sony-24-70mm-lens.jpg'],'Each checkout line uses its own fixture listing photo');
  assert.equal(await browser.evaluate(`(()=>{const thumbnail=document.querySelector('[data-testid="checkout-item-thumbnail"]'),wrapper=document.createElement('div'),fallback=document.createElement('div'),label=document.createElement('span');wrapper.className='relative h-full w-full';fallback.setAttribute('role','img');fallback.setAttribute('aria-label','Sony FX3 — photo unavailable');fallback.className='absolute inset-0 flex items-center justify-center px-2 text-center text-[10px]';label.textContent='Listing photo unavailable';fallback.append(label);wrapper.append(fallback);thumbnail.append(wrapper);const style=getComputedStyle(fallback),pseudo=getComputedStyle(fallback,'::after'),fits=fallback.scrollWidth<=fallback.clientWidth+1&&fallback.scrollHeight<=fallback.clientHeight+1;const result=parseFloat(style.fontSize)>=9&&pseudo.content==='"No photo"'&&fallback.getAttribute('aria-label').includes('photo unavailable')&&fits;wrapper.remove();return result})()`),true,'The accessible missing-photo fallback is readable and fits the compact thumbnail');
  const scheduleDisclosure=await browser.evaluate(`(() => {
    const row = document.querySelector('[data-checkout-item-times]');
    const button = row.querySelector(':scope > button');
    const card = row.parentElement;
    const style = getComputedStyle(button);
    const rect = button.getBoundingClientRect();
    const cardRect = card.getBoundingClientRect();
    const result = {
      background: style.backgroundImage,
      border: style.borderTopColor,
      outerBorder: parseFloat(getComputedStyle(card).borderTopWidth),
      height: rect.height,
      fillsCard: cardRect.width - rect.width < 24,
    };
    button.focus({preventScroll:true});
    return {...result, focused:document.activeElement===button};
  })()`);
  assert(scheduleDisclosure.background==='none'&&scheduleDisclosure.border==='rgba(0, 0, 0, 0)'&&scheduleDisclosure.outerBorder>0&&scheduleDisclosure.height>=44&&scheduleDisclosure.fillsCard&&scheduleDisclosure.focused,
    `A single item card contains a full-width keyboard and touch control: ${JSON.stringify(scheduleDisclosure)}`);
  await until(`(()=>{const img=document.querySelector('[data-testid="checkout-item-thumbnail"] img');return img?.complete&&img.naturalWidth>0})()`,'Real Sony FX3 catalogue photo loads into the checkout row');
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-calculation"] [data-testid="checkout-free-cancellation"]')`),true,'Free cancellation protection stays in the calculation');
  assert.doesNotMatch(await browser.evaluate(`document.body.innerText`),/Exact pickup and return times are set at checkout/i,'Checkout does not repeat the pre-checkout timing instruction');
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-checkout-item-times] [role="combobox"]').length`),2,'A shared checkout schedule shows one pickup and one return control for the whole kit');assert.equal(await browser.evaluate(`document.querySelector('input[type="checkbox"]')?.checked`),true,'Checkout defaults to one shared time for the full kit');await until(`document.querySelector('[data-checkout-item-times] > button')?.getAttribute('aria-expanded')==='true'`,'Checkout expands the first missing pickup/return time row');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Payment is gated until details, item times, terms and signature are complete');assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').innerText`),/no security deposit or card hold/i,'Saved-card terms are disclosed in the agreement only');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="saved-card-consent-text"]').innerText`),'I agree to all terms and conditions above. I have read them.','One short checkbox accepts the linked agreement set');const equipmentBundleHref=await browser.evaluate(`document.querySelector('a[data-testid="checkout-agreement-bundle-link"][data-agreement-group="equipment"]')?.href`);const equipmentBundleSerialized=equipmentBundleHref?new URL(equipmentBundleHref).searchParams.get('documents'):'';const equipmentBundle=agreementBundleRuntime.loadCheckoutAgreementBundle('equipment',equipmentBundleSerialized||'');const linkedSavedCardDoc=equipmentBundle?.documents.find(document=>document.kind==='deposit-agreement')?.document;assert(linkedSavedCardDoc&&linkedSavedCardDoc.title&&linkedSavedCardDoc.sections.length>0,'The linked saved-card agreement contains its detailed versioned document');assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="claim-consent-details"]')`),false,'There is no separate claims disclosure outside the linked agreement');
  const fulfilment=await browser.evaluate(`(()=>{const pickup=document.querySelector('[data-testid="fulfilment-pickup"]'),delivery=document.querySelector('[data-testid="fulfilment-delivery"]');return{pickup:pickup?{label:pickup.getAttribute('aria-label'),pressed:pickup.getAttribute('aria-pressed'),text:pickup.innerText}:null,delivery:delivery?{label:delivery.getAttribute('aria-label'),pressed:delivery.getAttribute('aria-pressed'),text:delivery.innerText}:null}})()`);assert(fulfilment.pickup&&fulfilment.pickup.label==='Pick up in Trafalgar Square'&&fulfilment.pickup.text.toLowerCase().includes('in trafalgar square')&&fulfilment.pickup.pressed==='true','Pickup choice clearly identifies Trafalgar Square and exposes selected state');assert(fulfilment.delivery&&fulfilment.delivery.label==='Delivery, quoted by distance'&&fulfilment.delivery.text.includes('Delivery'),'Delivery remains a distinct, accessible choice');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-shared-times"]').getAttribute('role')`),'switch','Shared scheduling exposes an accessible switch');
  await browser.evaluate(`(()=>{const query=window.__query;window.__query=(ref,args)=>{const result=query(ref,args);return ref==='availability.forTimeSlots'&&result?{...result,stockStatus:'fresh'}:result}})()`);
  await browser.evaluate(`document.querySelector('[data-testid="checkout-shared-times"]').click()`);
  await until(`!document.querySelector('[data-testid="checkout-shared-times"]').checked`,'The shared schedule can be switched off');
  await browser.evaluate(`document.querySelector('[data-checkout-item-times] [role="combobox"]').click()`);
  await until(`!!document.querySelector('[role="listbox"]')`,'Individual pickup options open for an untimed basket');
  await browser.evaluate(`Array.from(document.querySelectorAll('[role="option"]')).find(option=>option.textContent.trim()==='10:00')?.click()`);
  await until(`window.__cartLines[0].pickupTime==='10:00'&&!window.__cartLines[0].returnTime`,'A first individual time remains editable');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').disabled`),true,'Partial individual times cannot advance to agreements');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Partial individual times cannot submit payment');
  assert.equal(await browser.evaluate(`window.__actions.some(call=>call.ref==='checkout.start')`),false,'No checkout session starts for a partial time selection');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-shared-times"]').click()`);
  await until(`document.querySelector('[data-testid="checkout-shared-times"]').checked`,'The shared schedule can be switched back on');
  for(const width of [320,390,768,1440]){
   await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<768});
   const schedule=await browser.evaluate(`(()=>{const heading=document.querySelector('#checkout-schedule-heading'),section=heading.closest('section'),items=[...section.querySelectorAll('[data-checkout-item-times]')],rect=section.getBoundingClientRect();return{label:heading.textContent,items:items.length,eachGrouped:items.every(item=>item.parentElement.querySelector('[data-checkout-item-times]')&&item.parentElement.children.length===2),left:rect.left,right:rect.right,pageWidth:document.documentElement.scrollWidth}})()`);
   assert.equal(schedule.label,'Your rental schedule');assert.equal(schedule.items,2);assert(schedule.eachGrouped,`Each item keeps its schedule and price in the same visual card at ${width}px`);assert(schedule.left>=-1&&schedule.right<=width+1&&schedule.pageWidth<=width,`Rental schedule stays inside ${width}px: ${JSON.stringify(schedule)}`);
   const schedulePrices=await browser.evaluate(`Array.from(document.querySelector('#checkout-schedule-heading').closest('section').querySelectorAll('[data-testid="cart-item-price"]')).map(node=>getComputedStyle(node).color)`);
   assert.deepEqual(schedulePrices,['rgb(241, 208, 163)','rgb(241, 208, 163)'],`Checkout schedule prices use the warm gold treatment at ${width}px`);
   const timeLabels=await browser.evaluate(`Array.from(document.querySelectorAll('[data-checkout-item-times] label[id$="-label"]')).map(label=>({text:label.textContent,height:label.getBoundingClientRect().height,lineHeight:parseFloat(getComputedStyle(label).lineHeight),width:label.clientWidth,scrollWidth:label.scrollWidth}))`);
   assert(timeLabels.length===2&&timeLabels.every(label=>label.height<=label.lineHeight+1&&label.scrollWidth<=label.width),`Time labels remain legible on one line at ${width}px: ${JSON.stringify(timeLabels)}`);
   const timeValues=await browser.evaluate(`Array.from(document.querySelectorAll('[data-checkout-item-times] [role="combobox"] span[id$="-value"]')).map(value=>({height:value.getBoundingClientRect().height,lineHeight:parseFloat(getComputedStyle(value).lineHeight)}))`);
   assert(timeValues.length===2&&timeValues.every(value=>value.height<=22),`Time selections stay on one line at ${width}px: ${JSON.stringify(timeValues)}`);
  }
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
  const timeText=await browser.evaluate(`Array.from(document.querySelectorAll('[data-checkout-item-times] [role="combobox"] span[id$="-value"]')).map(element=>({visible:element.scrollWidth<=element.clientWidth,text:element.textContent}))`);
  assert(timeText.length===2&&timeText.every(value=>value.visible),`Time selections remain readable within grouped cards at 320px: ${JSON.stringify(timeText)}`);
  for(const width of [320,390,430,768]){await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<768});await wait(100);const choiceLayout=await browser.evaluate(`(()=>{const a=document.querySelector('[data-testid="fulfilment-pickup"]')?.getBoundingClientRect(),b=document.querySelector('[data-testid="fulfilment-delivery"]')?.getBoundingClientRect();if(!a||!b)return null;return{a:{left:a.left,right:a.right,top:a.top,bottom:a.bottom},b:{left:b.left,right:b.right,top:b.top,bottom:b.bottom}}})()`);assert(choiceLayout,'Both fulfilment choices render at each viewport');assert(!(Math.min(choiceLayout.a.right,choiceLayout.b.right)>Math.max(choiceLayout.a.left,choiceLayout.b.left)&&Math.min(choiceLayout.a.bottom,choiceLayout.b.bottom)>Math.max(choiceLayout.a.top,choiceLayout.b.top)),`Pickup and delivery labels do not overlap at ${width}px`);const geometry=await browser.evaluate(`(()=>{const nodes=[...document.querySelectorAll('main, [data-testid="checkout-summary"], section.spot, input, textarea, button')].filter(e=>e.getBoundingClientRect().width>0);return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,outside:nodes.filter(e=>{const r=e.getBoundingClientRect();return r.left < -1 || r.right > innerWidth+1}).map(e=>({tag:e.tagName,text:e.innerText?.slice(0,35),left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right})).slice(0,8)}})()`);assert.equal(geometry.scrollWidth<=width,true,`Checkout has no horizontal page overflow at ${width}px: ${JSON.stringify(geometry)}`);assert.deepEqual(geometry.outside,[],`Checkout controls stay inside the phone width at ${width}px`);const shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,`checkout-${width}-pickup.png`),Buffer.from(shot.data,'base64'));}
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});await wait(80);await browser.evaluate(`document.querySelector('[data-checkout-item-times]')?.scrollIntoView({block:'center',behavior:'instant'})`);const timeButtons=await browser.evaluate(`Array.from(document.querySelectorAll('[data-checkout-item-times] [role="combobox"]')).map(e=>({label:e.getAttribute('aria-labelledby'),disabled:e.disabled}))`);assert.equal(timeButtons.length,2,'The shared schedule has one pickup and one return control for the full kit');assert(timeButtons.every(x=>!x.disabled),'Synthetic shared stock enables the exact time pickers');const timeLayout=await browser.evaluate(`(()=>{const els=[...document.querySelectorAll('[data-checkout-item-times], [data-testid="checkout-item-thumbnail"], [data-checkout-item-times] [role="combobox"]')],rs=els.map(e=>e.getBoundingClientRect());return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,boxes:rs.map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom}))}})()`);assert.equal(timeLayout.scrollWidth<=320,true,`Pickup/return time controls do not overflow at 320px: ${JSON.stringify(timeLayout)}`);assert(timeLayout.boxes.every(r=>r.left>=-1&&r.right<=321),`Pickup/return time controls and photos stay within 320px: ${JSON.stringify(timeLayout)}`);let shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-320-pickup-times.png'),Buffer.from(shot.data,'base64'));await browser.evaluate(`document.querySelector('[data-checkout-item-times] [role="combobox"]').click()`);await until(`!!document.querySelector('[role="listbox"]')`,'Time list opens');const menu=await browser.evaluate(`(()=>{const r=document.querySelector('[role="listbox"]').parentElement.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:innerWidth,height:innerHeight}})()`);assert(menu.left>=0&&menu.right<=menu.width&&menu.top>=0&&menu.bottom<=menu.height,`Time picker stays within the phone viewport: ${JSON.stringify(menu)}`);shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-320-time-picker.png'),Buffer.from(shot.data,'base64'));await browser.evaluate(`document.querySelector('[role="option"]:not([aria-disabled="true"])')?.click()`);await until(`window.__cartLines.every(line=>line.pickupTime==='10:00'&&line.returnTime==='12:00')`,'Choosing one pickup clock saves the shared pickup and return across all basket items');const sharedTimes=await browser.evaluate(`window.__cartLines.map(line=>({pickup:line.pickupTime,return:line.returnTime}))`);assert.deepEqual(sharedTimes,[{pickup:'10:00',return:'12:00'},{pickup:'10:00',return:'12:00'}],'The shared stock-backed time choice updates every line together');assert.equal(await browser.evaluate(`window.__actions.some(call=>call.ref==='checkout.priceQuote'&&call.args.items.every(line=>line.pickupTime==='10:00'&&line.returnTime==='12:00'))`),true,'The shared selection is repriced as one complete basket before saving');
  await browser.evaluate(`(()=>{const query=window.__query;window.__savedQuery=query;window.__query=(ref,args)=>{const result=query(ref,args);return ref==='availability.forCheckoutTimeSlots'?{...result,pickupSlots:['10:00','11:00'],pickupBoundarySlots:['10:00','11:00'],validPairs:[{pickupTime:'10:00',returnTime:'12:00'},{pickupTime:'11:00',returnTime:'12:00'}]}:result};const address=document.getElementById('co-billing-address');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(address,'123 Fixture Street, London');address.dispatchEvent(new Event('input',{bubbles:true}));const input=document.getElementById('co-billing-postcode');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'SW1A 2AA');input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await browser.evaluate(`document.querySelector('[data-checkout-item-times] > button[aria-expanded="false"]')?.click()`);
  await until(`!!document.querySelector('[data-checkout-item-times] [role="combobox"]')`,'A renter can reopen a completed schedule to edit its times');
  await browser.evaluate(`document.querySelector('[data-checkout-item-times] [role="combobox"]').click()`);
  const touchNavigation = await browser.evaluate(`(()=>{const trigger=document.querySelector('[data-checkout-item-times] [role="combobox"]'),option=[...document.querySelectorAll('[role="option"]:not([aria-disabled="true"])')].at(-1),before=trigger.getAttribute('aria-activedescendant');option.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'touch'}));return{before,target:option.id}})()`);
  await wait(100);
  touchNavigation.after=await browser.evaluate(`document.querySelector('[data-checkout-item-times] [role="combobox"]').getAttribute('aria-activedescendant')`);
  assert.notEqual(touchNavigation.before,touchNavigation.target,'Touch navigation test uses a different available time');
  assert.equal(touchNavigation.after,touchNavigation.before,'Scrolling with touch does not move the active time or fight the scroll position');
  await browser.evaluate(`document.getElementById(${JSON.stringify(touchNavigation.target)}).dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse'}))`);
  await until(`document.querySelector('[data-checkout-item-times] [role="combobox"]').getAttribute('aria-activedescendant')===${JSON.stringify(touchNavigation.target)}`,'Mouse hover still highlights the time');
  await browser.evaluate(`window.__query=window.__savedQuery`);
  await browser.evaluate(`document.querySelector('[data-checkout-item-times] [role="combobox"]').click()`);
  await browser.evaluate(`(()=>{const query=window.__query;window.__query=(ref,args)=>{const result=query(ref,args);return ref==='availability.forTimeSlots'?{...result,stockStatus:'fresh'}:result};document.querySelector('input[type="checkbox"]').click()})()`);
  await until(`!!document.querySelector('[data-checkout-item-times] [role="combobox"]')`, 'Individual item time controls render');
  assert.equal(await browser.evaluate(`Array.from(document.querySelectorAll('[data-checkout-item-times] [role="combobox"]')).every(control=>!control.disabled)`),true,'Fresh individual-item stock enables both time pickers');
  await browser.evaluate(`document.querySelector('[data-checkout-item-times] [role="combobox"]').click()`);
  await until(`!!document.querySelector('[role="listbox"]')`,'Individual pickup picker opens');
  for(const width of [320,390,1440]){
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<768});await wait(150);
    const choices=await browser.evaluate(`Array.from(document.querySelectorAll('[role="listbox"] [role="option"]')).map(option=>{const rect=option.getBoundingClientRect();return{height:rect.height,width:rect.width,left:rect.left,right:rect.right}})`);
    assert(choices.length>0&&choices.every(choice=>choice.height>=44&&choice.width>=44&&choice.left>=0&&choice.right<=width),`Time options have usable touch targets at ${width}px: ${JSON.stringify(choices)}`);
    fs.writeFileSync(path.join(output,`checkout-time-options-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  }
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
  const previousQuotes=await browser.evaluate(`window.__actions.filter(call=>call.ref==='checkout.priceQuote').length`);
  await browser.evaluate(`Array.from(document.querySelectorAll('[role="option"]')).find(option=>option.textContent.trim()==='09:00')?.click()`);
  await until(`window.__actions.filter(call=>call.ref==='checkout.priceQuote').length>${previousQuotes}`,'Individual time selection requests a fresh basket quote');
  await until(`Array.from(document.querySelectorAll('[data-checkout-item-times] [role="combobox"]')).every(control=>!control.disabled)`,'Individual price update completes');
  assert.deepEqual(await browser.evaluate(`window.__cartLines.map(line=>line.pickupTime)`),['09:00','10:00'],'Individual mode preserves the other item time');
  await browser.evaluate(`document.querySelector('input[type="checkbox"]').click()`);
  await until(`!!document.querySelector('[data-testid="checkout-shared-times-mismatch"]')`,'Shared mode explains the existing time mismatch');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').disabled`),true,'Shared mode cannot continue with different saved times');
  assert.deepEqual(await browser.evaluate(`window.__cartLines.map(line=>line.pickupTime)`),['09:00','10:00'],'Enabling shared mode never silently changes the basket');
  await browser.evaluate(`document.querySelector('[data-checkout-item-times] > button[aria-expanded="false"]')?.click()`);
  await until(`!!document.querySelector('[data-checkout-item-times] [role="combobox"]')`,'A renter can reopen a completed schedule to edit shared times');
  await browser.evaluate(`document.querySelector('[data-checkout-item-times] [role="combobox"]').click()`);
  await until(`!!document.querySelector('[role="listbox"]')`,'The shared time picker opens');
  await browser.evaluate(`Array.from(document.querySelectorAll('[role="option"]')).find(option=>option.textContent.trim()==='10:00')?.click()`);
  await until(`window.__cartLines.every(line=>line.pickupTime==='10:00')`,'Explicit shared selection updates both item times');
  await until(`!document.querySelector('[data-testid="checkout-step-continue-02"]').disabled`,'Valid shared times enable the next step');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-01"]').click()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').closest('li').hasAttribute('data-complete')`),false,'A future step is not shown as completed while reviewing details');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-02"] [aria-hidden="true"]').textContent`),'2','Future fulfilment keeps its step number');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').click()`);
  await browser.evaluate(`document.querySelector('[data-checkout-item-times] > button[aria-expanded="false"]')?.click()`);
  await until(`!!document.querySelector('[data-checkout-item-times] [aria-live="polite"]')`,'A renter can reopen the schedule details after returning to fulfilment');
  assert.match(await browser.evaluate(`document.querySelector('[data-checkout-item-times] [aria-live="polite"]')?.innerText`),/2 rental days · Each started 24 hours adds a day\. Your total updates with your times\./,'The selected duration explains the extra-day boundary and live price update concisely');
  assert.equal(await browser.evaluate(`(()=>{const glyph=document.querySelector('[data-testid="checkout-step-glyph-02"]');return glyph?.getAttribute('aria-hidden')==='true'&&getComputedStyle(glyph).animationName!=='none'})()`),true,'The active fulfilment glyph animates decoratively');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').click()`);
  assert.deepEqual(await browser.evaluate(`['01','02','03'].map(n=>document.querySelector('[data-testid="checkout-step-heading-'+n+'"]').closest('section').hidden)`),[true,true,false],'Valid fulfilment advances to the agreement');
  assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid="checkout-agreement-options"]')).display`),'flex','Cancellation details and membership options appear in agreements');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-progress"] [aria-current="step"]')?.textContent.includes('Agreements')`),true,'Progress follows the active agreement step');
  assert.match(await browser.evaluate(`getComputedStyle(document.querySelector('label[for="co-sig"]')).fontFamily`),/Checkout Fixture Sans/,'The signature label uses the same readable sans font as the details screen');
  assert.equal(await browser.evaluate(`(()=>{const glyph=document.querySelector('[data-testid="checkout-step-glyph-03"]');return glyph?.getAttribute('aria-hidden')==='true'&&getComputedStyle(glyph).animationName!=='none'})()`),true,'The active agreement glyph animates decoratively');
  await browser.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  assert.equal(await browser.evaluate(`getComputedStyle(document.querySelector('[data-testid="checkout-step-glyph-03"]')).animationName`),'none','Reduced motion disables the agreement glyph animation');
  await browser.cmd('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});
  await until(`document.querySelector('[data-testid="rental-agreement-checkbox"]')?.disabled===false`,'Current quote enables consent');
  if (process.env.DBC_CHECKOUT_AGREEMENT_SUMMARY_ONLY === '1') {
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo&three-step=1`});
    await until(`!!document.querySelector('[data-testid="checkout-step-continue-01"]')`,'Checkout loads');
    await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,pickupTime:'10:00',returnTime:'12:00'})))`);
    for (const step of ['01','02']) {
      const button=`document.querySelector('[data-testid="checkout-step-continue-${step}"]')`;
      await until(`${button}?.disabled===false`,`Step ${step} ready`);
      await browser.evaluate(`${button}.click()`);
    }
    await until(`document.querySelector('[data-testid="checkout-progress-03"]')?.closest('li')?.getAttribute('aria-current')==='step'`,'Agreements open');
    for (const width of [320,390,768,1024,1280,1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      const state=await browser.evaluate(`(()=>{const summary=document.querySelector('[data-testid="checkout-summary"]'),items=[...summary.querySelectorAll('[data-testid="checkout-summary-item"]')],fulfil=summary.querySelector('[data-testid="checkout-summary-fulfilment"]');return {scroll:document.documentElement.scrollWidth,items:items.map(item=>({text:item.innerText,box:item.getBoundingClientRect().toJSON(),rate:!!item.querySelector('[data-testid="checkout-summary-daily-rate"]')})),order:!!(items.at(-1).compareDocumentPosition(fulfil)&Node.DOCUMENT_POSITION_FOLLOWING),shared:!!summary.querySelector('[data-testid="checkout-summary-dates"]')}})()`);
      assert(state.scroll<=width && state.order && !state.shared && state.items.length===2, `Item-first agreement summary at ${width}: ${JSON.stringify(state)}`);
      assert(state.items.every(item=>/6.*7 Nov 2030/.test(item.text)&&!item.rate&&item.box.left>=0&&item.box.right<=width),`Dates and prices fit at ${width}: ${JSON.stringify(state)}`);
      await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').scrollIntoView({block:'center',behavior:'instant'})`);
      fs.writeFileSync(`/tmp/dbc-checkout-agreement-summary-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    console.log('PASS agreement summary lists item dates before fulfilment at six widths.');
    return;
  }
  if (process.env.DBC_CHECKOUT_AGREEMENT_GRID_ONLY === '1') {
    for (const width of [320,390,600,768,1024,1280,1440]) {
      await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
      await browser.evaluate(`document.querySelector('nav[aria-label="Rental agreements"]').scrollIntoView({block:'center',behavior:'instant'})`);
      await wait(100);
      const state=await browser.evaluate(`(()=>{const nav=document.querySelector('nav[aria-label="Rental agreements"]'),box=nav.getBoundingClientRect(),links=[...nav.querySelectorAll('a')].map(link=>{const r=link.getBoundingClientRect(),label=link.querySelector('span'),range=document.createRange();range.selectNodeContents(label);return {left:r.left,right:r.right,top:r.top,height:r.height,labels:[...range.getClientRects()].map(t=>({left:t.left,right:t.right}))}});return{scroll:document.documentElement.scrollWidth,formWidth:nav.parentElement.clientWidth,box:box.toJSON(),links}})()`);
      assert(state.scroll<=width && state.links.length===4 && state.links.every(link=>link.height>=44&&link.left>=state.box.left-1&&link.right<=state.box.right+1&&link.labels.every(label=>label.left>=link.left&&label.right<=link.right)),`Agreement links fit at ${width}: ${JSON.stringify(state)}`);
      const tops=[...new Set(state.links.map(link=>Math.round(link.top)))];
      const expectedRows=width>=1024&&state.formWidth>=580?4:state.formWidth>=460?2:4;
      assert.equal(tops.length,expectedRows,`Agreement rows respond to form width at ${width}: ${JSON.stringify(state)}`);
      fs.writeFileSync(`/tmp/dbc-checkout-agreement-grid-${width}.png`,Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
    }
    console.log('PASS responsive agreement rows at seven widths.');
    return;
  }
  assert.match(await browser.evaluate(`document.getElementById('checkout-step-guidance-03')?.textContent??''`),/agreement to the rental terms[\s\S]*full name as a signature/i,'The agreement screen explains both missing consent and signature');
  await browser.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').click()`);
  await browser.evaluate(`(()=>{const a=document.querySelector('[data-testid="rental-agreement-checkbox"]');const lt=document.querySelector('[data-testid="loss-theft-authorisation-checkbox"]');if(a&&a.checked&&lt&&!lt.checked)lt.click()})()`);
  assert.match(await browser.evaluate(`document.getElementById('checkout-step-guidance-03')?.textContent??''`),/full name as a signature/i,'Accepting the terms leaves only the signature instruction');
  assert.doesNotMatch(await browser.evaluate(`document.getElementById('checkout-step-guidance-03')?.textContent??''`),/agreement to the rental terms/i,'Accepted terms are no longer reported as missing');
  for(const width of [320,390,1280]){
   await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:844,deviceScaleFactor:1,mobile:width<768});
   await browser.evaluate(`(()=>{const input=document.getElementById('co-sig');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
   await until(`!!document.getElementById('checkout-step-guidance-03')`,'Signature guidance appears when the field is empty');
   await browser.evaluate(`document.getElementById('checkout-step-guidance-03').scrollIntoView({block:'center',behavior:'instant'})`);
   const agreementAction = await browser.evaluate(`(()=>{
     const guidance=document.getElementById('checkout-step-guidance-03');
     const pay=document.querySelector('[data-testid="checkout-pay-button"]');
     const recovery=document.querySelector('[data-testid="checkout-mobile-agreement-action"]');
     const action=recovery?.getClientRects().length?recovery:pay;
     const g=guidance.getBoundingClientRect(),a=action.getBoundingClientRect();
     const actionLabel=[...action.childNodes].filter(node=>node.nodeType===Node.TEXT_NODE||node.nodeType===Node.ELEMENT_NODE&&node.getAttribute('aria-hidden')!=='true').map(node=>node.textContent).join('').trim();
     return {payDisabled:pay.disabled,payVisible:!!pay.getClientRects().length,recoveryVisible:action===recovery,
       actionLabel,linked:action.getAttribute('aria-describedby')?.split(' ').includes(guidance.id),
       fits:g.bottom<=a.top&&g.top>=0&&a.bottom<=innerHeight&&a.height>=44};
   })()`);
   assert.deepEqual(agreementAction,{payDisabled:true,payVisible:width>=640,recoveryVisible:width<640,actionLabel:width<640?'Sign to continue':'Pay now',linked:true,fits:true},`Agreement guidance and the correct action fit without overlap at ${width}px`);
   fs.writeFileSync(path.join(output,`checkout-agreement-guidance-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
   if (width < 640) {
    await browser.evaluate(`document.querySelector('[data-testid="checkout-mobile-agreement-action"]').click()`);
    await until(`document.activeElement?.id==='co-sig'`,'The mobile recovery action focuses the signature');
   } else {
    await browser.evaluate(`(()=>{const input=document.getElementById('co-sig');input.focus();input.scrollIntoView({block:'center',behavior:'instant'})})()`);
   }
   const signatureFocus=await browser.evaluate(`(() => {
     const input = document.getElementById('co-sig');
     const style = getComputedStyle(input);
     return {background:style.backgroundColor,border:getComputedStyle(input.parentElement).borderColor,focused:document.activeElement===input};
   })()`);
   assert.deepEqual(signatureFocus,{background:'rgba(0, 0, 0, 0)',border:'rgb(234, 194, 147)',focused:true},`The focused signature stays transparent and has a visible line at ${width}px`);
   for(const character of 'Test Renter'){
    await browser.cmd('Input.insertText',{text:character});
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),true,`Each signature keystroke preserves acceptance at ${width}px`);
   }
   await wait(300);
   assert.equal(await browser.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked&&document.getElementById('co-sig').value==='Test Renter'`),true,`The signed agreement remains accepted at ${width}px`);
   assert.equal(await browser.evaluate(`!!document.getElementById('checkout-step-guidance-03')`),false,`Completed agreement no longer shows missing-step guidance at ${width}px`);
   await until(`(()=>{const pay=document.querySelector('[data-testid="checkout-pay-button"]');return !pay.disabled&&pay.getClientRects().length>0&&!document.querySelector('[data-testid="checkout-mobile-agreement-action"]')})()`,`Signing and accepting the terms makes Pay available at ${width}px`);
   if (width < 768) {
    const paymentNavigation = await browser.evaluate(`(() => {
      const shown = selector => [...document.querySelectorAll(selector)].filter(element => element.getClientRects().length);
      const back = shown('[data-testid="checkout-summary-back-03"]');
      const pay = shown('[data-testid="checkout-pay-button"]');
      const backRect = back[0]?.getBoundingClientRect();
      const payRect = pay[0]?.getBoundingClientRect();
      const actions = document.querySelector('[data-testid="checkout-step-actions-03"]');
      const actionsRect = actions?.getBoundingClientRect();
      const summaryBottom = document.querySelector('[data-testid="checkout-calculation"]').getBoundingClientRect().bottom;
      return {
        back:back.length, backLabel:back[0]?.textContent.trim(), backAccessibleLabel:back[0]?.getAttribute('aria-label'), pay:pay.length, backTop:backRect?.top, payTop:payRect?.top,
        backWidth:backRect?.width, backHeight:backRect?.height, payWidth:payRect?.width, payHeight:payRect?.height,
        backRight:backRect?.right, payLeft:payRect?.left, payRight:payRect?.right, summaryBottom,
        actionPosition:actions&&getComputedStyle(actions).position, actionTop:actionsRect?.top,
        actionBottom:actionsRect?.bottom, viewportHeight:innerHeight,
      };
    })()`);
    assert(paymentNavigation.back === 1 && paymentNavigation.backLabel === 'Back' && paymentNavigation.backAccessibleLabel === 'Back to fulfilment' && paymentNavigation.pay === 1 &&
      paymentNavigation.actionPosition === 'fixed' && paymentNavigation.actionTop >= 0 && paymentNavigation.actionBottom <= paymentNavigation.viewportHeight &&
      paymentNavigation.backTop >= paymentNavigation.actionTop && paymentNavigation.backTop + paymentNavigation.backHeight <= paymentNavigation.actionBottom &&
      paymentNavigation.payTop >= paymentNavigation.actionTop && paymentNavigation.payTop + paymentNavigation.payHeight <= paymentNavigation.actionBottom &&
      Math.abs(paymentNavigation.backTop - paymentNavigation.payTop) < 1 &&
      paymentNavigation.backWidth >= 44 && paymentNavigation.backHeight >= 44 &&
      paymentNavigation.payWidth >= 44 && paymentNavigation.payHeight >= 44 &&
      paymentNavigation.backRight <= paymentNavigation.payLeft && paymentNavigation.payRight <= width,
      `The fixed mobile Back/Pay footer stays visible and in-bounds with separate touch targets at ${width}px: ${JSON.stringify(paymentNavigation)}`);
    const mobileFooterShot = await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
    fs.writeFileSync(path.join(output,`checkout-payment-footer-${width}.png`),Buffer.from(mobileFooterShot.data,'base64'));
    const starts = await browser.evaluate(`window.__actions.filter(call=>call.ref==='checkout.start').length`);
    await browser.evaluate(`(() => {
      const back = [...document.querySelectorAll('[data-testid="checkout-summary-back-03"]')].find(button => button.getClientRects().length);
      back.focus();
      back.click();
    })()`);
    await until(`document.activeElement?.dataset.testid==='checkout-step-heading-02'`,'Going back moves focus to the fulfilment heading');
    assert.equal(await browser.evaluate(`window.__actions.filter(call=>call.ref==='checkout.start').length`),starts,'Back never starts a payment');
    await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').click()`);
    await until(`document.activeElement?.dataset.testid==='checkout-step-heading-03'`,'Revisiting Agreements restores its focus');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked&&document.getElementById('co-sig').value==='Test Renter'`),true,'Going back and revisiting an unchanged order preserves consent and signature');
   }
   const signatureShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
   fs.writeFileSync(path.join(output,`checkout-signature-${width}.png`),Buffer.from(signatureShot.data,'base64'));
   await browser.evaluate(`document.querySelector('[aria-label="Clear signature"]').click()`);
   await until(`document.getElementById('co-sig').value===''`,'Signature clears');
   assert.equal(await browser.evaluate(`document.activeElement.id==='co-sig'&&document.querySelector('[data-testid="rental-agreement-checkbox"]').checked`),true,`Clearing focuses the visible signature and preserves consent at ${width}px`);
   await browser.cmd('Input.insertText',{text:'Test Renter'});
  }
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
  await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-01"]').click()`);
  assert.equal(await browser.evaluate(`document.getElementById('co-name').value`),'Test Renter','Earlier details remain editable and are preserved');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="rental-agreement-checkbox"]').checked&&document.getElementById('co-sig').value==='Test Renter'`),true,'Reopening steps preserves current consent and signature');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-01"]').click()`);
  await browser.evaluate(`(()=>{const input=document.getElementById('co-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Updated Renter');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`document.getElementById('co-sig').value===''`,'Editing signed details invalidates the signature');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-03"]').click()`);
  await wait(700);
  const agreementGroups=await browser.evaluate("(()=>[...document.querySelectorAll('nav[aria-label=\"Rental agreements\"] a[data-testid=\"checkout-agreement-bundle-link\"]')].map(link=>({id:link.dataset.agreementGroup,label:link.querySelector('[data-testid=\"checkout-agreement-title\"]')?.innerText.replace(/\\s+/g,' ').trim()})))()");
  assert.deepEqual(agreementGroups.map(group=>group.id),['rental','cancellation','equipment','account'],'The checkout consolidates the agreements into four clear agreement links in renter-friendly order');
  const equipmentBundleHrefFinal=await browser.evaluate(`document.querySelector('a[data-testid="checkout-agreement-bundle-link"][data-agreement-group="equipment"]')?.href`);const equipmentBundleSerializedFinal=equipmentBundleHrefFinal?new URL(equipmentBundleHrefFinal).searchParams.get('documents'):'';const equipmentBundleFinal=agreementBundleRuntime.loadCheckoutAgreementBundle('equipment',equipmentBundleSerializedFinal||'');assert(equipmentBundleFinal?.documents.some(document=>document.kind==='deposit-agreement'),'Saved-card limits remain accessible from Saved card & return claims');
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="rental-agreement-checkbox"]').length`),1,'Checkout retains one agreement checkbox');
  const bundleLinks=await browser.evaluate(`(()=>[...document.querySelectorAll('nav[aria-label="Rental agreements"] a[data-testid="checkout-agreement-bundle-link"]')].map(link=>{const url=new URL(link.href,location.origin);return{group:link.dataset.agreementGroup,height:link.getBoundingClientRect().height,path:url.pathname,serialized:url.searchParams.get('documents'),rel:link.rel}}))()`);
  assert.equal(bundleLinks.length,4,'The checkout has no more than four linked agreement bundles');
  assert.deepEqual(bundleLinks.map(link=>link.group),['rental','cancellation','equipment','account'],'Each visible agreement links to its full document bundle');
  const resolvedBundles=bundleLinks.map(link=>agreementBundleRuntime.loadCheckoutAgreementBundle(link.group,link.serialized));
  assert(resolvedBundles.every(Boolean),'Every checkout agreement link resolves to its exact full documents');
  const acceptedDocuments=resolvedBundles.flatMap(bundle=>bundle.documents);
  assert.equal(acceptedDocuments.length,9,'All nine accepted documents remain accessible through the four links');
  assert.equal(new Set(acceptedDocuments.map(document=>document.kind)).size,9,'Every accepted document kind remains distinct and signed');
  assert(acceptedDocuments.every(document=>document.document.title&&document.document.sections.length>0), 'Every bundled document exposes its complete versioned text');
  assert(bundleLinks.every(link=>link.height>=40&&link.path==='/legal/checkout'&&link.rel.includes('noopener')),`Versioned agreement bundles stay accessible and easy to tap: ${JSON.stringify(bundleLinks)}`);
  await browser.evaluate(`document.querySelector('[data-testid="saved-card-consent-text"]')?.scrollIntoView({block:'center',behavior:'instant'})`);await wait(100);assert.equal(await browser.evaluate(`document.querySelector('[data-testid="saved-card-consent-text"]').innerText`),'I agree to all terms and conditions above. I have read them.','Visible consent is one concise sentence');assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="claim-consent-details"]')`),false,'Detailed claim safeguards live in the linked saved-card agreement, not a second disclosure');const agreementLayout=await browser.evaluate(`(()=>{const els=[...document.querySelectorAll('[data-testid="saved-card-consent-text"], [data-testid="checkout-pay-button"]')],rs=els.map(e=>e.getBoundingClientRect());return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,boxes:rs.map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom}))}})()`);assert(agreementLayout.scrollWidth<=320,`Agreement/payment area has no horizontal overflow at 320px: ${JSON.stringify(agreementLayout)}`);assert(agreementLayout.boxes.every(r=>r.width===0||(r.left>=-1&&r.right<=321)),`Agreement and payment controls remain within 320px: ${JSON.stringify(agreementLayout)}`);shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-320-agreements.png'),Buffer.from(shot.data,'base64'));
  await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]')?.scrollIntoView({block:'center',behavior:'instant'})`);await wait(50);const summaryText=await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').innerText`);assert.match(summaryText,/ORDER SUMMARY[\s\S]*Sony FX3 cinema camera[\s\S]*Total due[\s\S]*270/i,'Visible mobile summary keeps rental, total and payment action together: '+summaryText);assert.doesNotMatch(summaryText,/No security deposit or card hold|Credit pays the eligible balance/,'Summary omits duplicate credit and card disclosures');assert.doesNotMatch(summaryText,/Future-claim limit|claim is handled|itemised invoice and evidence before a claim/i,'The order summary avoids repeating detailed claim terms');assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="claim-consent-details"]')`),false,'There is no duplicated claim-disclosure tile in the order summary');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Payment stays disabled until required details and consent are complete');const payLayout=await browser.evaluate(`(()=>{const els=[...document.querySelectorAll('[data-testid="checkout-summary"], [data-testid="checkout-due"], [data-testid="checkout-pay-button"]')],rs=els.map(e=>e.getBoundingClientRect());return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,boxes:rs.map(r=>({left:r.left,right:r.right,top:r.top,bottom:r.bottom}))}})()`);assert.equal(payLayout.scrollWidth<=320,true,`Summary and pay control fit at 320px: ${JSON.stringify(payLayout)}`);assert(payLayout.boxes.every(r=>r.width===0||(r.left>=-1&&r.right<=321)),`Summary and payment control stay within 320px: ${JSON.stringify(payLayout)}`);shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-320-payment-summary.png'),Buffer.from(shot.data,'base64'));
  await browser.evaluate(`document.querySelector('[data-testid="checkout-progress-02"]').click()`);
  await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]')?.click()`);
  await until(`!!document.querySelector('[data-testid="checkout-delivery-postcode-source"]')`,'Delivery reuses the Details postcode by default');
  const deliveryPostcodeValues = await browser.evaluate(`(()=>({source:(document.querySelector('[data-testid="checkout-delivery-postcode-source"] strong')?.textContent??'').replace(/\\s/g,'').toUpperCase(),details:(document.getElementById('co-billing-postcode')?.value??'').replace(/\\s/g,'').toUpperCase()}))()`);
  assert(deliveryPostcodeValues.details.length>0&&deliveryPostcodeValues.source===deliveryPostcodeValues.details,`The delivery quote uses the saved Details postcode: ${JSON.stringify(deliveryPostcodeValues)}`);
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-delivery-postcode-editor"]')`),false,'The delivery step does not repeat the postcode field by default');
  assert.deepEqual(await browser.evaluate(`['co-delivery-address'].map(id=>document.getElementById(id).autocomplete)`),['shipping street-address'],'The delivery address remains in the shipping autofill context');
  await until(`document.querySelector('[data-testid="checkout-delivery-quote"]')?.dataset.legs==='round_trip'`,'The selected delivery uses the quote from Details');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Delivery remains blocked until address and delivery terms are accepted');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-postcode-source"] button').click()`);
  assert.deepEqual(await browser.evaluate(`(()=>{const input=document.getElementById('co-delivery-postcode');return {prefilled:input.value.replaceAll(' ','').toUpperCase()===document.getElementById('co-billing-postcode').value.replaceAll(' ','').toUpperCase(),autocomplete:input.autocomplete,role:input.getAttribute('role')}})()`),{prefilled:true,autocomplete:'shipping postal-code',role:'combobox'},'An explicitly changed delivery postcode starts with the Details postcode');
  const originalBillingPostcode=await browser.evaluate(`document.getElementById('co-billing-postcode').value`);
  await browser.evaluate(`(()=>{
    const fetchPrevious=window.fetch.bind(window);
    window.fetch=(url,options)=>String(url).startsWith('https://api.postcodes.io/postcodes?')
      ? new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{window.__postcodeRequestAborted=true;reject(options.signal.reason)},{once:true}))
      : fetchPrevious(url,options);
    const input=document.getElementById('co-delivery-postcode');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'NW1');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await until(`window.__postcodeRequestAborted && document.getElementById('co-delivery-postcode-help')?.textContent.includes('Enter the full postcode to continue')`,'An unresponsive suggestion lookup is aborted and leaves the full postcode usable');
  await browser.evaluate(`(()=>{
    const fetchPrevious=window.fetch.bind(window);
    window.fetch=(url,options)=>String(url).startsWith('https://api.postcodes.io/postcodes?')
      ? Promise.resolve(new Response(JSON.stringify({result:[{postcode:'SW1A 1AA'}]})))
      : fetchPrevious(url,options);
    const input=document.getElementById('co-delivery-postcode');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'SW1A');
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.focus();
  })()`);
  await until(`document.querySelector('#co-delivery-postcode-options [role="option"]')?.innerText==='SW1A 1AA'`,'Matching delivery postcodes appear as the renter types');
  await browser.evaluate(`document.getElementById('co-delivery-postcode').blur()`);
  assert.equal(await browser.evaluate(`!!document.getElementById('co-delivery-postcode-options')`),false,'Leaving the postcode field closes its floating suggestions');
  await browser.evaluate(`document.getElementById('co-delivery-postcode').focus()`);
  await until(`!!document.getElementById('co-delivery-postcode-options')`,'Returning to the postcode field restores the current suggestions');
  await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape'});
  await until(`!document.getElementById('co-delivery-postcode-options')`,'Escape closes suggestions without changing the postcode');
  await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'ArrowDown',code:'ArrowDown'});
  await until(`document.getElementById('co-delivery-postcode')?.getAttribute('aria-activedescendant')==='co-delivery-postcode-option-0'`,'Arrow navigation reopens and selects postcode suggestions');
  await browser.cmd('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter'});
  await until(`document.getElementById('co-delivery-postcode').value==='SW1A 1AA'&&!document.getElementById('co-delivery-postcode-options')`,'Keyboard selection fills and closes postcode suggestions');
  await browser.evaluate(`(() => {
    const input=document.getElementById('co-delivery-postcode');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'SW1A');
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.scrollIntoView({block:'center',behavior:'instant'});
    input.focus({preventScroll:true});
  })()`);
  await until(`!!document.querySelector('#co-delivery-postcode-options button')`,'The postcode can be edited again');
  const postcodeOption = await browser.evaluate(`(() => {
    const bounds=document.querySelector('#co-delivery-postcode-options button').getBoundingClientRect();
    return {x:Math.round(bounds.left+bounds.width/2),y:Math.round(bounds.top+bounds.height/2)};
  })()`);
  await browser.cmd('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[postcodeOption]});
  await browser.cmd('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await until(`document.getElementById('co-delivery-postcode').value==='SW1A 1AA'&&!document.getElementById('co-delivery-postcode-options')`,'A phone tap still selects the option and closes the suggestions');
  assert.equal(await browser.evaluate(`document.getElementById('co-billing-postcode').value`),originalBillingPostcode,'Selecting a delivery postcode preserves the billing postcode');
  await until(`document.querySelector('[data-testid="checkout-delivery-quote"]')?.dataset.postcode==='SW1A1AA'`,'The selected delivery postcode refreshes the quote');
  await browser.evaluate(`(()=>{const input=document.querySelector('#co-delivery-address');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'SW1A     1AA');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`document.getElementById('co-delivery-address-error')?.textContent.includes('full delivery address')`,'A postcode alone is identified as an incomplete address, not a mismatching postcode');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').disabled`),true,'Even a padded postcode cannot enable delivery terms');
  await until(`document.querySelector('[data-testid="checkout-summary"]')?.textContent.includes('Add your delivery address to continue.')`,'An unsigned delivery estimate explains the next step');
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').textContent`),/can’t secure this quote/i,'An estimate without an address is not a security failure');
  assert.deepEqual(await browser.evaluate(`(()=>{const field=document.getElementById('co-delivery-address');return {required:field.required,invalid:field.getAttribute('aria-invalid'),describedby:field.getAttribute('aria-describedby')}})()`),{required:true,invalid:'true',describedby:'co-delivery-address-error'},'The explanation is linked to the required delivery address');
  await browser.evaluate(`document.getElementById('co-delivery-address-error').scrollIntoView({block:'center',behavior:'instant'})`);
  fs.writeFileSync(path.join(output,'checkout-delivery-address-error-320.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await browser.evaluate(`(()=>{const input=document.querySelector('#co-delivery-address');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'123 Fixture Street SW1A 1AA and SE1 1AA');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`document.body.innerText.includes('Use one postcode matching your delivery quote')`,'A delivery address containing two different postcodes is rejected');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-02"]').disabled`),true,'An ambiguous delivery address cannot complete fulfilment');
  await browser.evaluate(`(()=>{const input=document.querySelector('#co-delivery-address');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'123 Fixture Street, London');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`document.getElementById('co-delivery-address')?.getAttribute('aria-invalid')==='false'&&!document.querySelector('[data-testid="checkout-delivery-terms"]')?.disabled`,'A complete matching address refreshes the quote before terms acceptance');
  await until(`window.__actions.some(call=>call.ref==='checkout.priceQuote'&&call.args.address==='123 Fixture Street, London, SW1A 1AA')`,'The address sent to pricing includes the selected postcode without retyping');
  assert.match(await browser.evaluate(`document.getElementById('co-delivery-address-help')?.textContent`),/use the delivery postcode selected above/i);
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').click()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`),true,'The matching address can accept delivery terms');
  const fillDeliveryAddress=async address=>browser.evaluate(`(()=>{
    const input=document.getElementById('co-delivery-address');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(address)});
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  const fillDeliveryPostcode=async postcode=>browser.evaluate(`(()=>{
    const input=document.getElementById('co-delivery-postcode');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,${JSON.stringify(postcode)});
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  const fixtureAddress='Flat 4, 25 Fixture Road, London, SW1A 1AA';
  await browser.evaluate(`(()=>{
    const fetchPrevious=window.fetch.bind(window);
    window.__addressLookups=[];
    window.fetch=(url,options)=>{
      if(!String(url).startsWith('/api/checkout-delivery-addresses?')) return fetchPrevious(url,options);
      const postcode=new URL(url,location.origin).searchParams.get('postcode');
      window.__addressLookups.push(postcode);
      if(postcode==='E1 1AA') return new Promise(resolve=>{
        options.signal.addEventListener('abort',()=>{window.__oldLookupAborted=true},{once:true});
        window.__resolveOldAddressLookup=()=>resolve(new Response(JSON.stringify({addresses:['Old address, E1 1AA']})));
      });
      if(postcode==='SW1A 1AA'&&window.__addressLookups.filter(value=>value===postcode).length===1) return new Promise(resolve=>{
        options.signal.addEventListener('abort',()=>{window.__lookupDeadlineAborted=true},{once:true});
        window.__resolveTimedOutLookup=()=>resolve(new Response(JSON.stringify({addresses:['Stale address, SW1A 1AA']})));
      });
      const address=postcode==='SE1 1AA'?'Flat 4, 25 Fixture Road, London, SE1 1AA':${JSON.stringify(fixtureAddress)};
      const attempts=window.__addressLookups.filter(value=>value===postcode).length;
      if(postcode==='SW1A 1AA'&&attempts===2) return Promise.resolve(new Response(JSON.stringify({addresses:['Foreign address, E1 1AA'],provider:'openstreetmap'})));
      return Promise.resolve(new Response(JSON.stringify({addresses:[address,address],provider:postcode==='SE1 1AA'?'addressconnect':'openstreetmap'})));
    };
  })()`);
  await fillDeliveryPostcode('SW1A');
  await wait(550);
  assert.deepEqual(await browser.evaluate('window.__addressLookups'),[],'An incomplete postcode does not call the address route');
  await fillDeliveryPostcode('SE1 1AA');
  await fillDeliveryPostcode('E1 1AA');
  await until(`typeof window.__resolveOldAddressLookup==='function'`,'A complete postcode automatically starts the address lookup');
  assert.deepEqual(await browser.evaluate('window.__addressLookups'),['E1 1AA'],'Typing through another postcode only queries the settled value');
  await browser.evaluate(`window.originalAddressTimeout=window.setTimeout;window.setTimeout=(fn,ms,...args)=>window.originalAddressTimeout(fn,ms===10000?140:ms,...args)`);
  await fillDeliveryPostcode('sw1a1aa');
  await until(`window.__oldLookupAborted&&window.__lookupDeadlineAborted&&document.body.innerText.includes('Address lookup is unavailable')`,'Editing aborts the old lookup and a stalled new lookup leaves manual entry available');
  await browser.evaluate(`window.setTimeout=window.originalAddressTimeout`);
  await fillDeliveryPostcode('SW1A 1AA');
  await wait(550);
  assert.deepEqual(await browser.evaluate('window.__addressLookups'),['E1 1AA','SW1A 1AA'],'Formatting changes and provider errors do not automatically retry the same postcode');
  await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Retry address lookup').click()`);
  await until(`window.__addressLookups.filter(value=>value==='SW1A 1AA').length===2&&document.body.innerText.includes('Address lookup is unavailable')`,'An unrelated postcode response keeps manual entry and retry available');
  assert.equal(await browser.evaluate(`!!document.getElementById('co-delivery-address-choice')`),false);
  await browser.evaluate(`(() => {
    const retry = [...document.querySelectorAll('button')].find(button=>button.textContent==='Retry address lookup');
    retry.focus();
    retry.click();
  })()`);
  await until(`document.getElementById('co-delivery-address-choice')?.options.length===2`,'The address list shows a response for the quoted postcode');
  await until(`document.activeElement?.id==='co-delivery-address-choice'`,'Successful focused retry moves keyboard focus to the address choices');
  await browser.evaluate('window.__resolveOldAddressLookup();window.__resolveTimedOutLookup()');
  await wait(100);
  assert.deepEqual(await browser.evaluate(`[...document.getElementById('co-delivery-address-choice').options].map(option=>option.value)`),['',fixtureAddress],'Late results cannot overwrite suggestions for the current postcode');
  if (process.env.DBC_DELIVERY_ADDRESS_RECOVERY_ONLY === "1") {
    await fillDeliveryPostcode('SE1 1AA');
    await browser.evaluate(`document.getElementById('co-delivery-address').focus()`);
    await until(`document.getElementById('co-delivery-address-choice')?.options[1]?.value.endsWith('SE1 1AA')`,'Automatic suggestions load for the new postcode');
    assert.equal(await browser.evaluate(`document.activeElement?.id`),'co-delivery-address','Automatic suggestions never interrupt manual address entry');
    await fillDeliveryAddress('123 Fixture Street, London SW1A 1AA');
    const acceptAddressPostcode = `[...document.querySelectorAll('button')].find(button=>button.textContent==='Use SW1A 1AA for delivery')`;
    await until(`!!(${acceptAddressPostcode})`,'An address postcode conflict offers an explicit correction');
    await browser.evaluate(`(${acceptAddressPostcode}).focus();(${acceptAddressPostcode}).click()`);
    await until(`document.getElementById('co-delivery-postcode').value==='SW1A 1AA'&&!document.querySelector('[data-testid="checkout-delivery-terms"]').disabled`,'The accepted correction refreshes the quote before terms');
    assert.equal(await browser.evaluate(`document.activeElement?.id`), 'co-delivery-address', 'The address retains focus when the correction button disappears');
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`), false, 'A corrected postcode requires fresh consent');
    console.log("PASS checkout address lookup timeout, manual entry, retry and keyboard focus.");
    return;
  }
  assert.deepEqual(await browser.evaluate('window.__addressLookups'),['E1 1AA','SW1A 1AA','SW1A 1AA','SW1A 1AA'],'Each of the two explicit retries looks up the current postcode once');
  assert.equal(await browser.evaluate(`document.getElementById('co-delivery-address').value`),'123 Fixture Street, London','Loading suggestions preserves the typed address');
  assert.deepEqual(await browser.evaluate(`[...document.querySelectorAll('#co-delivery-address-manual + p a')].map(link=>[link.textContent,link.getAttribute('href')])`),[
    ['© OpenStreetMap contributors','https://www.openstreetmap.org/copyright'],
    ['Address data and licence','/data/checkout-addresses/README.txt'],
  ],'Mapped addresses link to the dataset licence and OpenStreetMap attribution');
  assert.match(await browser.evaluate(`document.getElementById('co-delivery-address-manual').textContent`),/mapped addresses only.*enter it below/s,'Mapped results explain incomplete coverage and retain manual entry');
  await browser.evaluate(`document.getElementById('co-delivery-address-choice').scrollIntoView({block:'center',behavior:'instant'})`);
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth'),true,'Address suggestions fit at 320px');
  fs.writeFileSync(path.join(output,'checkout-320-address-selector.png'),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  await browser.evaluate(`(()=>{
    const select=document.getElementById('co-delivery-address-choice');
    select.value=${JSON.stringify(fixtureAddress)};
    select.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await until(`document.getElementById('co-delivery-address')?.value===${JSON.stringify(fixtureAddress)}&&!document.querySelector('[data-testid="checkout-delivery-terms"]').checked`,'Selecting a premises fills the delivery address and clears old consent');
  await until(`window.__actions.some(call=>call.ref==='checkout.priceQuote'&&call.args.address===${JSON.stringify(fixtureAddress)})`,'Pricing receives the exact selected address');
  assert.equal(await browser.evaluate(`document.getElementById('co-billing-postcode').value`),originalBillingPostcode,'Selecting premises leaves billing untouched');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').click()`);
  await fillDeliveryAddress('123 Fixture Street, London SE1 1AA');
  await until(`document.getElementById('co-delivery-address').getAttribute('aria-invalid')==='true'&&!document.querySelector('[data-testid="checkout-delivery-terms"]').checked&&document.querySelector('[data-testid="checkout-delivery-terms"]').disabled&&document.querySelector('[data-testid="checkout-step-continue-02"]').disabled&&document.querySelector('[data-testid="checkout-pay-button"]').disabled`,'A conflicting postcode clears consent and blocks checkout');
  await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Use SE1 1AA for delivery').click()`);
  await until(`document.getElementById('co-delivery-postcode').value==='SE1 1AA'&&document.querySelector('[data-testid="checkout-delivery-quote"]')?.dataset.postcode==='SE11AA'&&!document.querySelector('[data-testid="checkout-delivery-terms"]').disabled`,'The postcode from the pasted address can be explicitly used for a fresh quote');
  await until(`document.querySelector('#co-delivery-address-manual + p a')?.textContent==='AddressConnect'`,'Other providers keep their existing attribution');
  assert.equal(await browser.evaluate(`!!document.querySelector('a[href="/data/checkout-addresses/README.txt"]')`),false,'The open dataset notice only appears with mapped results');
  assert.equal(await browser.evaluate(`document.getElementById('co-billing-postcode').value`),originalBillingPostcode,'The delivery address suggestion does not change billing');
  await fillDeliveryAddress('123 Fixture Street, London SW1A 1AA');
  await browser.evaluate(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Use SW1A 1AA for delivery').click()`);
  await until(`document.getElementById('co-delivery-address').getAttribute('aria-invalid')==='false'&&document.querySelector('[data-testid="checkout-delivery-terms"]').disabled===false&&!document.querySelector('[data-testid="checkout-delivery-terms"]').checked`,'Correcting the address enables fresh consent');
  const deliveryShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-320-delivery.png'),Buffer.from(deliveryShot.data,'base64'));
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]')?.click()`);assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]')?.checked`),true,'The renter can explicitly accept the round-trip delivery quote');assert.match(await browser.evaluate(`document.body.innerText`),/Delivery \+ collection[\s\S]*£12\.00/,'The round-trip delivery quote shows its full amount before payment');await browser.evaluate(`window.__deliveryDelay=500;document.querySelector('[data-testid="delivery-legs-one_way"]')?.click()`);await until(`[...document.querySelectorAll('[role="status"]')].some(status=>status.innerText.includes('Checking delivery prices'))`,'Recalculating the delivery leg announces its progress');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Payment remains blocked while delivery is recalculated');await until(`window.__actions.some(call=>call.ref==='delivery.quote'&&call.args.deliveryLegs==='one_way')`,'Changing to one-way delivery requests a leg-specific server quote');await until(`document.querySelector('[data-testid="delivery-legs-one_way"]')?.getAttribute('aria-pressed')==='true'`,'One-way delivery selector shows the selected state');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]')?.checked`),false,'Changing delivery legs clears the previous terms acceptance');await until(`document.querySelector('[data-testid="checkout-delivery-quote"]')?.dataset.legs==='one_way'&&document.body.innerText.includes('Trafalgar Square')&&!document.body.innerText.includes('Waterstones')&&!document.body.innerText.includes('WC2N 5EJ')`,'The one-way quote shows its general area without disclosing the gated meeting point');await until(`window.__actions.some(call=>call.ref==='checkout.priceQuote'&&call.args.deliveryLegs==='one_way')`,'Authoritative rental pricing is recalculated for the selected one-way leg');assert.match(await browser.evaluate(`document.body.innerText`),/One-way delivery[\s\S]*£6\.00/,'The one-way quote shows only its delivery leg before payment');assert.equal(await browser.evaluate(`(document.querySelector('[data-testid="delivery-legs-one_way"]').innerText.match(/£6\\.00/g)||[]).length`),1,'A single rental period shows the delivery price once in the option');assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-quote"]').innerText`),/£/,'The confirmation does not repeat the optional fare');await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-round_trip"]')?.click()`);await until(`document.querySelector('[data-testid="delivery-legs-round_trip"]')?.getAttribute('aria-pressed')==='true'`,'Renter can switch back to round-trip delivery');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]')?.checked`),false,'Switching back also clears delivery terms acceptance');await until(`document.querySelector('[data-testid="checkout-delivery-quote"]')?.dataset.legs==='round_trip'`,'The round-trip quote is shown again after switching modes');assert.match(await browser.evaluate(`document.body.innerText`),/Delivery \+ collection[\s\S]*£12\.00/,'Switching back restores the round-trip amount');await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-one_way"]')?.scrollIntoView({block:'center',behavior:'instant'})`);shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-320-delivery-one-way.png'),Buffer.from(shot.data,'base64'));
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').click()`);
  await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').click()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`),true,'Reselecting the same fulfilment method keeps existing consent');
  await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-round_trip"]').click()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`),true,'Reselecting the same delivery leg preserves consent');
  await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-one_way"]').click()`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`),false,'Changing delivery leg clears consent');
  await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-round_trip"]').click()`);
  await until(`document.querySelector('[data-testid="checkout-delivery-quote"]')?.dataset.legs==='round_trip'`,'The round-trip quote returns');
  await browser.evaluate(`document.querySelector('[data-testid="fulfilment-pickup"]').click()`);
  await until(`document.querySelector('[data-testid="fulfilment-pickup"]').getAttribute('aria-pressed')==='true'`,'Pickup selection replaces delivery');
  await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').click()`);
  await until(`document.querySelector('[data-testid="checkout-delivery-quote"]')?.dataset.legs==='round_trip'`,'Returning to delivery refreshes the quote');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`),false,'Switching to pickup and back requires fresh delivery consent');
  await until(`document.querySelector('[data-testid="checkout-summary"]').innerText.includes('Delivery & collection ·')`,'The authoritative round-trip summary labels the collection leg');
  await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-one_way"]').click()`);
  await until(`document.querySelector('[data-testid="checkout-summary"]').innerText.includes('One-way delivery ·')`,'The authoritative one-way summary labels delivery without promising collection');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-summary-fulfilment"]').textContent`),/One-way delivery.*return in Trafalgar Square/i,'The summary updates to the correct one-way fulfilment');
  await until(`!document.querySelector('[data-testid="checkout-summary"]').innerText.includes('Calculating')`,'The one-way authoritative quote settles');
  assert.equal(await browser.evaluate(`window.__actions.filter(call=>call.ref==='checkout.priceQuote'&&call.args.deliveryLegs==='one_way').at(-1)?.args.deliveryFee`),6,'The authoritative quote is bound to the one-way price shown when delivery terms are accepted');
  await browser.evaluate(`(()=>{document.querySelector('[data-testid="checkout-delivery-terms"]').click();const previous=window.__action;let rejectOnce=true;window.__action=ref=>ref==='checkout.priceQuote'?async args=>{if(args.fulfilment==='delivery'&&rejectOnce){rejectOnce=false;throw Object.assign(Error('Server Error'),{data:{code:'DELIVERY_QUOTE_CHANGED',message:'Your delivery quote has changed. Please refresh it before paying.'}})}return previous(ref)(args)}:previous(ref);window.__previousQuoteAction=previous;const input=document.getElementById('co-email');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'updated@example.invalid');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`document.querySelector('[data-testid="checkout-delivery-terms"]')?.checked===false`,'A server-side delivery price change invalidates previously accepted delivery terms');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Payment stays disabled until the updated delivery quote is accepted');
  await browser.evaluate(`window.__action=window.__previousQuoteAction`);
  await until(`!!document.querySelector('[data-testid="checkout-delivery-quote"]')`,'Stale delivery fee refreshes the quote');
  await browser.evaluate(`(()=>{const previous=window.__action;window.__action=ref=>ref==='checkout.priceQuote'?async args=>{if(args.fulfilment==='delivery')throw Object.assign(Error('Server Error'),{data:{code:'DELIVERY_QUOTE_UNAVAILABLE',message:"We couldn't find that postcode"}});return previous(ref)(args)}:previous(ref);window.__previousQuoteAction=previous;const input=document.getElementById('co-email');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'retry-delivery@example.invalid');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await until(`[...document.querySelectorAll('[role="alert"]')].some(alert=>alert.textContent.includes("We couldn't find that postcode"))`,'The authoritative postcode error is displayed in the delivery panel');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-security-quote-status"]').textContent`),'Price unavailable','A failed quote stops showing a loading state');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-due"]').textContent`),'—','A failed estimate leaves the total blank until it can be calculated');
  await browser.evaluate(`(()=>{window.__action=window.__previousQuoteAction;[...document.querySelectorAll('[role="alert"] button')].find(button=>button.textContent.trim()==='Try again').click()})()`);
  await until(`!!document.querySelector('[data-testid="checkout-delivery-quote"]')`,'The renter can retry a failed delivery price check');
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').innerText`),/Delivery & collection ·/,'One-way delivery does not advertise a collection in the order summary');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').scrollIntoView({block:'start',behavior:'instant'})`);
  await until(`(()=>{const rect=document.querySelector('[data-testid="checkout-summary"]').getBoundingClientRect();return rect.top>=-1&&rect.top<innerHeight})()`,'The order summary is visible before capturing its screenshot');
  await wait(250);
  shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-320-one-way-summary.png'),Buffer.from(shot.data,'base64'));
  await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-round_trip"]').click()`);
  await until(`document.querySelector('[data-testid="checkout-summary"]').innerText.includes('Delivery & collection ·')`,'Switching back restores the round-trip order summary');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-summary-fulfilment"]').textContent`),/Delivery \+ collection/i,'The summary updates to delivery and collection');
  assert.equal(await browser.evaluate(`document.querySelector('a[href="/legal/delivery-disclaimer?version=delivery-v1"]')?.textContent.trim()`),'delivery terms','The acceptance links to the complete versioned delivery terms');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]')?.getAttribute('aria-label')`),'I accept the delivery terms','The checkbox names the complete agreement for assistive technology');
  const consentTargets=await browser.evaluate(`(()=>{const checkbox=document.querySelector('[data-testid="checkout-delivery-terms"]'),link=document.querySelector('a[href="/legal/delivery-disclaimer?version=delivery-v1"]');return{label:checkbox.closest('label').getBoundingClientRect().height,link:link.getBoundingClientRect().height,checked:checkbox.checked}})()`);
  assert(consentTargets.label>=44&&consentTargets.link>=44,`Delivery consent and its terms link remain easy to tap: ${JSON.stringify(consentTargets)}`);
  assert.equal(await browser.evaluate(`Boolean(document.getElementById('co-delivery-postcode').compareDocumentPosition(document.querySelector('[role="group"][aria-label="Delivery option"]')) & Node.DOCUMENT_POSITION_FOLLOWING)`),true,'Review the delivery postcode before choosing a delivery route');
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-quote"]').innerText`),/Delivery \+ collection|One-way delivery|£/i,'The confirmation does not repeat the selected delivery option or quoted fare');
  for(const width of [320,390,639,640,767,768,1023,1024,1280,1440]){
   await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<640});
   await wait(100);
   const box=await browser.evaluate(`(()=>{const r=document.querySelector('[data-testid="checkout-step-heading-02"]').closest('section').getBoundingClientRect();return{x:Math.max(0,Math.floor(r.left+scrollX)),y:Math.max(0,Math.floor(r.top+scrollY)),width:Math.ceil(r.width),height:Math.ceil(r.height),pageWidth:document.documentElement.scrollWidth,viewport:innerWidth}})()`);
   assert(box.pageWidth<=box.viewport,`Fulfilment panel fits at ${width}px`);
   const help=await browser.evaluate(`(()=>{const node=document.querySelector('[data-testid="checkout-delivery-postcode-help"]'),style=getComputedStyle(node),box=node.getBoundingClientRect();return {size:parseFloat(style.fontSize),color:style.color,left:box.left,right:box.right}})()`);
   assert(help.size>=12&&help.left>=0&&help.right<=width&&help.color.includes('0.7'),`Postcode guidance stays readable and contained at ${width}px: ${JSON.stringify(help)}`);
   const navigation=await browser.evaluate(`(()=>{const buttons=['02'].flatMap(n=>['back','continue'].map(action=>document.querySelector('[data-testid="checkout-step-'+action+'-'+n+'"]')));return buttons.map(button=>{const box=button.getBoundingClientRect(),range=document.createRange();range.selectNodeContents(button);const content=range.getBoundingClientRect(),icon=button.querySelector('svg')?.getBoundingClientRect();return {contained:content.left>=box.left-1&&content.right<=box.right+1&&(!icon||icon.left>=box.left-1&&icon.right<=box.right+1),width:box.width,contentWidth:content.width}})})()`);
   assert(navigation.every(button=>button.contained),`Checkout navigation text and icons fit at ${width}px: ${JSON.stringify(navigation)}`);
   const choices=await browser.evaluate(`(()=>{const one=document.querySelector('[data-testid="delivery-legs-one_way"]').getBoundingClientRect(),both=document.querySelector('[data-testid="delivery-legs-round_trip"]').getBoundingClientRect();return{one:{left:one.left,right:one.right,top:one.top,bottom:one.bottom},both:{left:both.left,right:both.right,top:both.top,bottom:both.bottom},label:document.querySelector('label[for="co-delivery-address"]')?.innerText}})()`);
   assert.equal(choices.label,'Delivery address *','The delivery address retains a visible label after entry');
   assert(choices.both.top>=choices.one.bottom && Math.abs(choices.both.left-choices.one.left)<1 && Math.abs(choices.both.right-choices.one.right)<1,`Delivery options stack at equal widths at ${width}px: ${JSON.stringify(choices)}`);
   const optionText=await browser.evaluate(`(()=>[...document.querySelectorAll('[data-testid^="delivery-legs-"]')].map(button=>{const content=button.lastElementChild,label=content.firstElementChild,title=label.firstElementChild,detail=label.lastElementChild,price=content.querySelector('strong'),labelBox=label.getBoundingClientRect(),priceBox=price?.getBoundingClientRect(),buttonBox=button.getBoundingClientRect();return{titleSize:parseFloat(getComputedStyle(title).fontSize),detailSize:parseFloat(getComputedStyle(detail).fontSize),contained:labelBox.left>=buttonBox.left&&labelBox.right<=buttonBox.right&&labelBox.bottom<=buttonBox.bottom,priceSeparate:!priceBox||priceBox.left>=labelBox.right||priceBox.top>=labelBox.bottom}}))()`);
   assert(optionText.every(option=>option.titleSize>=15&&option.detailSize>=13&&option.contained&&option.priceSeparate),`Delivery option text is readable and stays clear of its price at ${width}px: ${JSON.stringify(optionText)}`);
   assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="cart-duration-control"] [role="alert"]').length`),0,'An unavailable automatic optional offer does not suggest the existing booking failed');
   const panel=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:box.x,y:box.y,width:box.width,height:box.height,scale:1}});fs.writeFileSync(path.join(output,`checkout-fulfilment-panel-${width}.png`),Buffer.from(panel.data,'base64'));
  }
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-profile-photo-after-account"]')`),false,'The obsolete optional account-photo flow is absent');
  await browser.evaluate(`window.__accountOverride=undefined`);await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo`});await until(`!!document.querySelector('[data-testid="checkout-profile-photo"] input[type="file"]')`,'An authenticated renter with an owned avatar can replace the profile photo on file');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-profile-photo"] input[type="file"]').accept`),'image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif,.heic,.heif,.avif','Checkout uses the private account photo uploader and its supported image file types');assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-profile-photo"]').innerText`),/For ID at collection\.[\s\S]*Privacy notice/i,'Checkout keeps photo-use details in the linked privacy notice and uses concise field copy beside the on-file photo');assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-profile-photo"] img[alt="Profile"]')?.complete&&document.querySelector('[data-testid="checkout-profile-photo"] img[alt="Profile"]').naturalWidth>0`),true,'The existing-account fixture visibly loads an owned profile photo instead of a misleading initials fallback');
  for(const width of [320,390,768,1440]){await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});await wait(100);const photoLayout=await browser.evaluate(`(()=>{const section=document.querySelector('[data-testid="checkout-profile-photo"]'),row=section?.querySelector('.flex.items-center.gap-4'),r=row?.getBoundingClientRect();return{width:innerWidth,scrollWidth:document.documentElement.scrollWidth,left:r?.left,right:r?.right}})()`);assert(photoLayout.width===width&&photoLayout.scrollWidth<=width&&photoLayout.left>=-1&&photoLayout.right<=width+1,`Authenticated photo control fits without horizontal overflow at ${width}px: ${JSON.stringify(photoLayout)}`);await browser.evaluate(`document.querySelector('[data-testid="checkout-profile-photo"]')?.scrollIntoView({block:'center',behavior:'instant'})`);shot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,`checkout-profile-photo-${width}.png`),Buffer.from(shot.data,'base64'))}
  const currency=value=>new Intl.NumberFormat('en-GB',{style:'currency',currency:'GBP'}).format(Number(value)||0);
  for(const scenario of ['same-day','tomorrow'])for(const width of [320,1440]){
   await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<600});
   await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?scenario=${scenario}`});
   await until(`!!document.querySelector('[data-testid="checkout-summary"]')`,'Scenario checkout page renders');await until(`!!window.__serverQuote&&document.querySelector('[data-testid="checkout-due"]')?.innerText.includes(${JSON.stringify(currency(scenario==='same-day'?110:100))})`,'Checkout displays the server quote total');
   assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-itemized-subtotal"] > li').length`),1,'A one-item basket includes the listing in the subtotal');
   const checkoutDisclosure=await browser.evaluate(`(()=>{const summary=document.querySelector('[data-testid="checkout-summary"]'),fee=[...summary.querySelectorAll('*')].find(node=>node.children.length===0&&node.textContent.includes('Same-day charge'));return{summary:summary.innerText,fee:fee?.parentElement?.innerText??'',quote:window.__serverQuote,width:innerWidth,scrollWidth:document.documentElement.scrollWidth}})()`);
   assert.equal(checkoutDisclosure.width,width);assert.equal(checkoutDisclosure.quote.sameDayFee,scenario==='same-day'?10:0,`${scenario} fee is from the authoritative quote handler`);assert.equal(checkoutDisclosure.quote.combinedTotalDue,scenario==='same-day'?110:100,`${scenario} total is from the authoritative quote handler`);assert.doesNotMatch(checkoutDisclosure.summary,/QUOTE UPDATING|Security terms are updating/,'Fixture resolves its authoritative security quote instead of showing a stale calculating state');assert.equal(await browser.evaluate(`(()=>{const guarantee=document.querySelector('[data-testid="checkout-free-cancellation"]');return guarantee.parentElement.matches('[data-testid="checkout-calculation"]')&&guarantee.parentElement.lastElementChild===guarantee&&!!guarantee.parentElement.nextElementSibling?.querySelector('[data-testid="checkout-due"]')})()`),true,'Cancellation protection is a line in the price calculation on mobile and desktop');
   if(scenario==='same-day'){assert.match(checkoutDisclosure.summary,/Same-day charge \(10%\)/,'Checkout clearly labels the fee');assert(checkoutDisclosure.fee.includes(currency(checkoutDisclosure.quote.sameDayFee)),'Checkout fee amount matches the server quote');assert(checkoutDisclosure.summary.includes(currency(checkoutDisclosure.quote.combinedTotalDue)),'Checkout total includes the fee exactly once')}else assert.doesNotMatch(checkoutDisclosure.summary,/Same-day charge/,'Tomorrow checkout does not show the fee');
   assert(checkoutDisclosure.scrollWidth<=width,`Checkout has no horizontal overflow at ${width}px`);await browser.evaluate(`document.querySelector('[data-testid="checkout-summary"]').scrollIntoView({block:'center',behavior:'instant'})`);await wait(100);const summaryClip=await browser.evaluate(`(()=>{const card=document.querySelector('[data-testid="checkout-summary"]'),fee=[...card.querySelectorAll('*')].find(node=>node.children.length===0&&node.textContent.includes('Same-day charge')),total=document.querySelector('[data-testid="checkout-due"]'),r=card.getBoundingClientRect(),f=fee?.parentElement?.getBoundingClientRect(),t=total?.getBoundingClientRect();return{x:Math.max(0,Math.floor(r.left+scrollX)),y:Math.max(0,Math.floor(r.top+scrollY)),width:Math.ceil(r.width),height:Math.ceil(r.height),feeVisible:!fee||!!f&&f.top>=r.top&&f.bottom<=r.bottom,totalVisible:!!t&&t.top>=r.top&&t.bottom<=r.bottom}})()`);assert(summaryClip.feeVisible&&summaryClip.totalVisible,'Focused checkout summary clip contains both its same-day fee and total');const checkoutShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:summaryClip.x,y:summaryClip.y,width:summaryClip.width,height:summaryClip.height,scale:1}});fs.writeFileSync(path.join(output,`checkout-same-day-fee-${scenario}-${width}.png`),Buffer.from(checkoutShot.data,'base64'));
   await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/cart?scenario=${scenario}`});try{await until(`!!document.querySelector('aside[aria-hidden="false"]')`,'Open renter basket drawer renders')}catch(error){throw Error(`${error.message}: ${await browser.evaluate('document.body.innerText')}`)}await wait(600);const cartDisclosure=await browser.evaluate(`(()=>({text:document.body.innerText,quote:window.__basketQuote,width:innerWidth,scrollWidth:document.documentElement.scrollWidth}))()`);assert.equal(cartDisclosure.quote.sameDayFee,scenario==='same-day'?10:0,`${scenario} basket carries the authoritative server quote`);assert(cartDisclosure.text.includes('Short-notice rental fixture'),'Basket item remains visible above its quote');assert.equal(await browser.evaluate(`(()=>{const protection=document.querySelector('[data-testid="basket-drawer-free-cancellation"]');return protection?.nextElementSibling?.textContent.includes('Estimated basket total')&&protection.querySelector('a')?.getAttribute('href')==='/legal/cancellation?version=${currentCheckoutLegalVersion}'})()`),true,'Basket drawer places the terms as the final line directly above its estimated total');if(scenario==='same-day'){assert.match(cartDisclosure.text,/Same-day charge/,'Basket drawer clearly labels the fee');assert(cartDisclosure.text.includes(currency(cartDisclosure.quote.sameDayFee)),'Basket fee amount matches the quote');assert(cartDisclosure.text.includes(currency(cartDisclosure.quote.combinedTotalDue)),'Basket total includes the fee exactly once')}else assert.doesNotMatch(cartDisclosure.text,/Same-day charge/,'Tomorrow basket does not show a fee');assert(cartDisclosure.scrollWidth<=width,`Basket drawer has no horizontal overflow at ${width}px`);const cartShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,`cart-same-day-fee-${scenario}-${width}.png`),Buffer.from(cartShot.data,'base64'));
  }
  await browser.cmd('Emulation.setDeviceMetricsOverride',{width:320,height:844,deviceScaleFactor:1,mobile:true});
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?unavailable=1`});
  await until(`document.querySelectorAll('[data-testid="replacement-group"]').length===2`,'Each unavailable listing gets a replacement panel');
  assert.deepEqual(await browser.evaluate(`Array.from(document.querySelectorAll('[data-testid="replacement-group"] [data-testid="fixture-replacement-title"]'),node=>node.textContent)`),['Sony FX3 cinema camera','Sony 24–70mm cinema lens'],'Distinct unavailable items each expose their alternatives');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-due"]').textContent`),'—','Known unavailable items cannot show an indefinite calculating total');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-security-quote-status"]').textContent`),/review the unavailable items/i);
  assert.match(await browser.evaluate(`document.body.innerText`),/Replacement suggestions appear under the affected item above\./i,'Checkout points renters to item-specific replacement suggestions without rebuilding the basket');
  assert.doesNotMatch(await browser.evaluate(`document.body.innerText`),/Review your basket and switch to an available alternative/i,'Checkout does not require a separate basket visit to replace unavailable items');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Unavailable items remain blocked from checkout');
  assert.equal(await browser.evaluate(`document.documentElement.scrollWidth<=innerWidth`),true,'Multiple replacement panels fit the mobile viewport');
  await browser.evaluate(`document.querySelector('#checkout-unavailable-alternatives').scrollIntoView({block:'center',behavior:'instant'})`);
  const replacementShot=await browser.cmd('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});fs.writeFileSync(path.join(output,'checkout-multiple-unavailable-320.png'),Buffer.from(replacementShot.data,'base64'));
  await browser.evaluate(`(()=>{for(const [id,value] of [['co-email','renter@example.invalid'],['co-name','Test Renter'],['co-phone','07123456789'],['co-billing-address','10 Downing Street, London'],['co-billing-postcode','SW1A 2AA']]){const input=document.getElementById(id),prototype=input instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}))}})()`);
  await browser.evaluate(`(()=>{const input=document.getElementById('co-checkout-photo'),files=new DataTransfer();files.items.add(new File(['fixture-photo'],'profile.png',{type:'image/png'}));input.files=files.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await until(`!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'Valid details and a profile photo allow the renter to review unavailable items');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
  await until(`document.querySelectorAll('[data-checkout-item-times] [role="status"] a').length===2`,'Each unavailable rental exposes its own alternatives');
  for(const width of [320,390,1440]){
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});await wait(100);
    const controls=await browser.evaluate(`(()=>[...document.querySelectorAll('[data-checkout-item-times] [role="status"] a')].map(node=>{node.scrollIntoView({block:'center',behavior:'instant'});const box=node.getBoundingClientRect();return {text:node.textContent,height:box.height,left:box.left,right:box.right,top:box.top,bottom:box.bottom,viewportHeight:innerHeight}}))()`);
    assert(controls.length===2&&controls.every(control=>control.height>=44&&control.left>=0&&control.right<=width&&control.top>=0&&control.bottom<=control.viewportHeight),`Each unavailable item has one touch-sized, visible options link at ${width}px: ${JSON.stringify(controls)}`);
    await browser.evaluate(`document.querySelector('[data-checkout-item-times] [role="status"]').scrollIntoView({block:'center',behavior:'instant'})`);
    await wait(700);
    fs.writeFileSync(path.join(output,`checkout-unavailable-actions-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  }
  await browser.evaluate(`document.querySelector('[data-checkout-item-times] [role="status"] a').click()`);
  await until(`location.hash==='#checkout-alternatives-0'`,'The unavailable item action jumps to its in-place replacement choices');
  assert.equal(await browser.evaluate(`window.__cartLines.length`),2,'Viewing replacements does not remove or rebuild any basket line');
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-itemized-subtotal"] > li').length`),2,'The rundown itemizes each line of a multi-item basket');
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-item-replacements"]').length`),2,'Each unavailable item keeps its own replacement choices on checkout');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Unavailable items remain blocked until a valid time or replacement is selected');
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/stock-notice`});
  await until(`!!document.querySelector('[data-testid="cart-stock-check"] button')`,'Stock error exposes retry');
  for(const width of [320,390,1440]){
    await browser.cmd('Emulation.setDeviceMetricsOverride',{width,height:900,deviceScaleFactor:1,mobile:width<768});await wait(100);
    const box=await browser.evaluate(`document.querySelector('[data-testid="cart-stock-check"] button').getBoundingClientRect().toJSON()`);
    assert(box.height>=44&&box.left>=0&&box.right<=width,`Stock retry is touch-sized and contained at ${width}px`);
    fs.writeFileSync(path.join(output,`checkout-stock-retry-${width}.png`),Buffer.from((await browser.cmd('Page.captureScreenshot',{format:'png'})).data,'base64'));
  }
  await browser.evaluate(`document.querySelector('[data-testid="cart-stock-check"] button').click()`);
  assert.equal(await browser.evaluate(`window.__stockRetry`),1,'Stock retry invokes its real callback');
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing`});
  await until(`!!document.querySelector('[data-testid="checkout-step-heading-01"]')`,'Signed-in checkout loads');
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-account-benefits"]')`),false,'Signed-in accounts do not see guest account setup copy');
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=pending`});await until(`!!document.querySelector('[data-testid="checkout-step-heading-01"]')`,'Checkout loads while the account is unresolved');await wait(300);assert.deepEqual(await browser.evaluate(`window.__draftScopes||[]`),[],'an unresolved authenticated account must not read the guest checkout draft');assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-account-benefits"]')`),false,'an unresolved account is not told a guest account will be created');
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo&benefit=1`});await until(`!!document.querySelector('[data-testid="checkout-step-continue-01"]')&&!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'Member checkout details are ready');await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);await until(`!!document.querySelector('[data-testid="checkout-delivery-auto-preview"]')`,'Member sees delivery estimates');await browser.evaluate(`(()=>{const input=document.querySelector('#co-billing-postcode');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'SW1A 2AA');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£5.00')`,'Member benefit preview follows the updated postcode');await wait(1000);assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]').innerText`),/£5\.00[\s\S]*£10\.00/,'an older member preview cannot overwrite a newer postcode');
  await browser.evaluate(`(()=>{const input=document.querySelector('#co-billing-postcode');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'SW1A 1AA');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await wait(500);await browser.evaluate(`(()=>{window.__accountOverride={token:'fixture-account-token',me:{_id:'fixture-account',email:'renter@example.invalid',name:'Checkout Renter',phone:'+447700900123',address:'London SW1A 1AA',membershipTier:'pro',membershipActive:true,canReuseCheckoutPhoto:true},loading:false};const input=document.querySelector('#co-name');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Checkout Renter Updated');input.dispatchEvent(new Event('input',{bubbles:true}))})()`);await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£3.00')`,'Changed membership obtains a fresh estimate');await wait(1000);assert.match(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]').innerText`),/£3\.00[\s\S]*£6\.00/,'the prior membership result cannot overwrite the newer estimate');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"] button').click()`);
  await until(`document.querySelector('[data-testid="delivery-legs-one_way"]')?.innerText.includes('£3.00') && document.querySelector('[data-testid="delivery-legs-round_trip"]')?.innerText.includes('£6.00')`,'Delivery choices reflect the current member estimate');
  assert.match(await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-one_way"]').innerText`),/Your estimate|Estimate before item times/,'Personalised delivery is labelled as an estimate without promising a discount');
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo&benefit=1&zero=1`});
  await until(`!!document.querySelector('[data-testid="checkout-step-continue-01"]')&&!document.querySelector('[data-testid="checkout-step-continue-01"]').disabled`,'Free delivery fixture loads');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-step-continue-01"]').click()`);
  await until(`document.querySelector('[data-testid="checkout-delivery-auto-preview"]')?.innerText.includes('£0.00')`,'Zero-value personalised estimate loads');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-auto-preview"] button').click()`);
  await until(`document.querySelector('[data-testid="delivery-legs-one_way"]')?.innerText.includes('£0.00') && document.querySelector('[data-testid="delivery-legs-round_trip"]')?.innerText.includes('£0.00')`,'Both delivery choices retain a zero-value estimate');
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?account=existing&owned-photo&timed-delivery`});
  await until(`document.querySelector('[data-testid="checkout-step-continue-01"]')?.disabled===false`,'Timed delivery fixture loads');
  await browser.evaluate(`(()=>{
    const previous=window.__action;
    window.__timedRequests=[];
    window.__action=ref=>async args=>{
      if(ref==='delivery.quote'){
        const clocks=args.groups.flatMap(group=>group.itemClocks??[]);
        window.__timedRequests.push(args);
        const held=clocks[1]?.returnTime==='14:00';
        if(held)await new Promise(resolve=>window.__releaseOldTimedDelivery=resolve);
        const result=await previous(ref)(args);
        const known=clocks.length>0&&clocks.every(clock=>clock.pickupTime&&clock.returnTime);
        const fee=held?198:clocks[1]?.returnTime==='15:00'?16:12;
        return {...result,fee,pricingVersion:known?'timed-trips-v1':undefined,groups:result.groups.map(group=>({...group,fee,oneWayFee:6,roundTripFee:fee}))};
      }
      const result=await previous(ref)(args);
      if(ref==='checkout.priceQuote'&&args.fulfilment==='delivery'&&args.deliveryPricingVersion&&args.deliveryFee!==undefined){
        const hasSchedule=args.items.every(item=>item.pickupTime&&item.returnTime);
        return {...result,quoteProof:hasSchedule?result.quoteProof:undefined,quotedDeliveryFee:args.deliveryFee,deliveryFee:args.deliveryFee,combinedTotalDue:result.combinedTotalDue-result.quotedDeliveryFee+args.deliveryFee};
      }
      return result;
    };
    document.querySelector('[data-testid="checkout-step-continue-01"]').click();
  })()`);
  await browser.evaluate(`document.querySelector('[data-testid="fulfilment-delivery"]').click()`);
  await until(`!!document.getElementById('co-delivery-address')`,'Timed delivery address editor is visible');
  await browser.evaluate(`(()=>{
    const address=document.getElementById('co-delivery-address');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(address,'123 Fixture Street, London');
    address.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await until(`document.querySelector('[data-testid="delivery-legs-round_trip"]')?.innerText.includes('Estimate before item times')`,'The provisional delivery amount is labelled on the option itself');
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-quote"]').innerText`),/£/,'The confirmation does not repeat the estimate displayed in the delivery options');
  await until(`document.querySelector('[data-testid="checkout-delivery-estimate-times"]')?.textContent.includes('Choose your pickup and return times')`,'A matching delivery address with incomplete times shows the next step');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-due"]').parentElement.innerText.includes('Estimated total')`),true,'An unsigned delivery estimate is labelled as an estimate');
  assert.equal(await browser.evaluate(`document.body.innerText.includes('We can’t secure this quote right now')`),false,'A missing delivery time does not look like a security failure');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').disabled`),true,'A matching delivery address alone cannot accept an estimate');
  await browser.evaluate(`window.__setCartFixture(window.__cartLines.map(line=>({...line,pickupTime:'10:00',returnTime:'12:00'})))`);
  await until(`document.querySelector('[data-testid="checkout-delivery-postcode-help"]')?.innerText.includes('share a trip charge') && !document.querySelector('[data-testid="checkout-delivery-terms"]').disabled`,'Selected clocks produce timed trip pricing and unlock delivery terms');
  await until(`document.querySelector('[data-testid="checkout-due"]').parentElement.innerText.includes('Total due') && !document.querySelector('[data-testid="checkout-delivery-estimate-times"]')`,'The signed timed quote replaces the estimate and its guidance');
  assert.deepEqual(await browser.evaluate(`window.__timedRequests.at(-1)?.groups[0].itemClocks`),[{pickupTime:'10:00',returnTime:'12:00'},{pickupTime:'10:00',returnTime:'12:00'}],'The public delivery quote receives the exact clock pairs in listing order');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').click();window.__setCartFixture(window.__cartLines.map((line,index)=>index?{...line,returnTime:'14:00'}:line))`);
  await until(`window.__releaseOldTimedDelivery && document.querySelector('[data-testid="checkout-delivery-terms"]').disabled && !document.querySelector('[data-testid="checkout-delivery-terms"]').checked`,'A return clock change on one item removes the old quote and delivery acceptance');
  await browser.evaluate(`window.__setCartFixture(window.__cartLines.map((line,index)=>index?{...line,returnTime:'15:00'}:line))`);
  await until(`document.querySelector('[data-testid="delivery-legs-round_trip"]')?.innerText.includes('£16.00')`,'The current timed fare appears on the selected delivery option');
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-round_trip"]').innerText`),/Estimate before item times/,'A complete schedule removes the provisional label');
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-quote"]').innerText`),/£/,'The confirmation does not repeat the selected delivery price');
  await browser.evaluate(`window.__releaseOldTimedDelivery()`);
  await wait(350);
  assert.doesNotMatch(await browser.evaluate(`document.querySelector('[data-testid="delivery-legs-round_trip"]').innerText`),/£198\.00/,'The older timed delivery reply cannot replace the new fare');
  await until(`window.__actions.some(call=>call.ref==='checkout.priceQuote'&&call.args.deliveryPricingVersion==='timed-trips-v1'&&call.args.deliveryFee===16)`,'Authoritative pricing receives the same current timed version and fare');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-delivery-terms"]').checked`),false,'The new timed fare needs fresh acceptance');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'A schedule change cannot leave payment enabled');
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?accessory-recovery`});
  await until(`document.querySelector('[data-testid="checkout-due"]')?.textContent==='£270.00'`,'Regular gear has a quote before the stale offer fixture is inserted');
  await browser.evaluate(`(()=>{
    const previous=window.__action;
    window.__action=ref=>async args=>{
      const index=args.items?.findIndex(line=>line.offerType==='checkout-accessory-v1');
      if(ref==='checkout.priceQuote'&&index>=0)throw Object.assign(Error('Server Error'),{data:{code:'ACCESSORY_OFFER_CHANGED',message:'A selected accessory no longer matches the equipment or rental times.',lineIndices:[index]}});
      return previous(ref)(args);
    };
    const [camera,lens]=window.__cartLines;
    window.__setCartFixture([camera,{...camera,key:'stale-accessory',listingId:'listing-accessory',title:'FX3 cage',offerType:'checkout-accessory-v1',total:18},lens]);
  })()`);
  await until(`document.querySelector('[data-testid="checkout-accessory-recovery"]')?.innerText.includes('FX3 cage')`,'The failed quote offers to remove only the affected accessory');
  assert.equal(await browser.evaluate(`window.__cartLines.length`),3,'The typed quote error leaves the basket in place until the renter acts');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true,'Stale accessory pricing cannot unlock payment');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-accessory-recovery"] button').click()`);
  await until(`!document.querySelector('[data-testid="checkout-accessory-recovery"]')&&document.querySelector('[data-testid="checkout-due"]')?.textContent==='£270.00'`,'Removing the accessory obtains a fresh quote for the remaining equipment');
  assert.deepEqual(await browser.evaluate('window.__removedAccessoryKeys'),['stale-accessory']);
  assert.deepEqual(await browser.evaluate('window.__cartLines.map(line=>line.key)'),['fixture-camera','fixture-lens']);
  for(const code of ['DB10OFF','DBC-UNKNOWN']){
    await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?stale-code=${code}`});
    await until(`!!document.querySelector('[data-testid="checkout-promo-recovery"]')`,'An invalid saved code provides recovery before Agreements');
    assert.equal(await browser.evaluate(`document.getElementById('checkout-step-03').hidden`),true);
    assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-pay-button"]').disabled`),true);
    await until(`document.querySelector('[data-testid="checkout-promo-recovery"] p[role="alert"]')?.textContent==='This code can’t be applied to this checkout.'`,'Checkout announces the generic code error once the quote settles');
    assert.equal(await browser.evaluate(`document.body.innerText.includes('fixture private eligibility reason')`),false);
    assert.equal(await browser.evaluate(`window.__promoWrites??0`),0,'The renter must explicitly remove the saved code');
    await browser.evaluate(`window.__failPromoRemove=true;document.querySelector('[data-testid="checkout-promo-recovery"] button').click()`);
    await until(`document.querySelector('[data-testid="checkout-promo-recovery"]')?.innerText.includes('Couldn’t confirm the code removal')`,'Failed removal preserves the saved code and shows retry guidance');
    await browser.evaluate(`window.__failPromoRemove=false;document.querySelector('[data-testid="checkout-promo-recovery"] button').click()`);
    await until(`!document.querySelector('[data-testid="checkout-promo-recovery"]')&&document.querySelector('[data-testid="checkout-due"]').textContent.includes('£270.00')`,'Explicit removal obtains a fresh price without the stale code');
    assert.equal(await browser.evaluate(`window.__actions.some(action=>action.ref==='checkout.start')`),false,'Removing a code does not start payment');
  }
  const {checkoutPaymentFingerprint}=rentalHarness.load('src/lib/checkoutResume.ts');
  const staleBasket=await browser.evaluate('window.__cartLines');
  const savedPayment={sessionId:'cs_fixture_stale_code',basket:checkoutPaymentFingerprint(staleBasket,null,'DB10OFF','guest'),savedAt:Date.now()};
  await browser.evaluate(`localStorage.setItem('dbc_checkout_payment_v1',${JSON.stringify(JSON.stringify(savedPayment))})`);
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?stale-code=DB10OFF`});
  await until(`!!document.querySelector('[data-testid="checkout-promo-recovery"] a[href="/checkout/success?session_id=cs_fixture_stale_code"]')`,'An already bound payment routes to existing payment status');
  assert.equal(await browser.evaluate(`!!document.querySelector('[data-testid="checkout-promo-recovery"] button')`),false,'A saved payment is checked before a new code-free checkout can be started');
  await browser.evaluate(`window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))`);
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-promo-recovery"] a')?.getAttribute('href')`),'/checkout/success?session_id=cs_fixture_stale_code','Restoring checkout preserves an unresolved payment');
  await browser.evaluate(`localStorage.removeItem('dbc_checkout_payment_v1');window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))`);
  await until(`document.querySelector('[data-testid="checkout-promo-recovery"] button')?.textContent==='Remove code'`,'Checkout restored from history re-reads the payment reference cleared by the expiry screen');
  await browser.evaluate(`document.querySelector('[data-testid="checkout-promo-recovery"] button').click()`);
  await until(`!document.querySelector('[data-testid="checkout-promo-recovery"]')&&document.querySelector('[data-testid="checkout-due"]').textContent.includes('£270.00')`,'Removing the code after the old payment expires refreshes the quote');
  assert.equal(await browser.evaluate(`window.__actions.some(action=>action.ref==='checkout.start')`),false);
  const normalBasket = await browser.evaluate('window.__cartLines');
  const regularPayment = {sessionId:'cs_fixture_regular',basket:checkoutPaymentFingerprint(normalBasket,null,null,'guest'),savedAt:Date.now()};
  await browser.evaluate(`localStorage.setItem('dbc_checkout_payment_v1',${JSON.stringify(JSON.stringify(regularPayment))}); window.dispatchEvent(new PageTransitionEvent('pageshow', {persisted:true}))`);
  await until(`document.querySelector('[data-testid="checkout-existing-payment"] a')?.getAttribute('href')==='/checkout/success?session_id=cs_fixture_regular'`,'Checking a saved payment is available in the summary even without a stale promo or a photo field');
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-existing-payment"] a[href="/checkout/success?session_id=cs_fixture_regular"]').length`),1);
  assert.equal(await browser.evaluate(`document.querySelectorAll('[data-testid="checkout-existing-payment-details"][href="/checkout/success?session_id=cs_fixture_regular"]').length`),1,'An invalid phone also exposes the same bound payment in Details');
  await browser.evaluate(`sessionStorage.setItem('dbc_checkout_payment_v1',${JSON.stringify(JSON.stringify(regularPayment))})`);
  await browser.cmd('Page.navigate',{url:`http://127.0.0.1:${server.address().port}/checkout?paused&three-step=1`});
  await until(`!!document.querySelector('[data-testid="checkout-summary"]')&&document.querySelector('[data-testid="checkout-due"]')?.textContent==='Checkout paused'`,'Paused checkout displays an honest non-calculating total state');
  await until(`document.querySelectorAll('[data-testid="checkout-existing-payment"] a[href="/checkout/success?session_id=cs_fixture_regular"]').length===1`,'Paused checkout still offers the exact outstanding payment status');
  await wait(400);
  assert.equal(await browser.evaluate(`window.__basketPriceEnabled`),false,'Paused checkout disables the membership preview quote hook');
  assert.equal(await browser.evaluate(`window.__actions.some(action=>action.ref==='checkout.priceQuote')`),false,'Paused checkout does not request an authoritative price quote');
  assert.equal(await browser.evaluate(`document.body.innerText.includes('Calculating…')`),false,'Paused checkout does not leave renters waiting on an impossible total');
  assert.equal(await browser.evaluate(`document.querySelector('[data-testid="checkout-security-quote-status"]')?.innerText`),'Checkout paused','A paused checkout shows a concise status');
  console.log('PASS synthetic checkout browser: checkout displays authoritative pricing when enabled, and makes no price quote calls while paused.');console.log(`Screenshots: ${output}`);
 }finally{
   // A Chrome keep-alive socket can outlive the last navigation. Stop the
   // browser before waiting for the fixture server, and bound CDP cleanup.
   if(browser){
     browser.close();
     await fetch(`${process.env.DBC_CDP_URL||'http://localhost:9224'}/json/close/${browser.tabId}`,{signal:AbortSignal.timeout(1500)}).catch(()=>{});
   }
   if(chrome.exitCode===null&&chrome.signalCode===null){
     const done=new Promise(resolve=>chrome.once('close',resolve));
     chrome.kill();
     await Promise.race([done,wait(3000)]);
   }
   server.closeAllConnections();
   await new Promise(resolve=>server.close(resolve));
   await fs.promises.rm(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 }
})().catch(error=>{console.error(error.stack);process.exitCode=1});
